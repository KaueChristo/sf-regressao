/**
 * Conector HTTP/REST genérico para qualquer plataforma externa:
 * GitHub Issues, Azure DevOps, Linear, ServiceNow, ClickUp, Trello ou API própria.
 *
 * Variáveis de ambiente opcionais:
 *   HTTP_CONECTOR_TOKEN   Token Bearer (ou Basic se começar com "Basic ")
 *   HTTP_CONECTOR_HEADER  Nome do header de autenticação (padrão: Authorization)
 *   GITHUB_TOKEN          Usado automaticamente para URLs da API do GitHub
 *   ADO_PAT               Usado automaticamente para URLs do Azure DevOps (dev.azure.com)
 */
import { sanitizarId } from './arquivo.js';

export const nome = 'http';

export function aceita(entrada) {
  return /^https?:\/\//i.test(String(entrada || '').trim());
}

function montarHeaders(url) {
  const headers = { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' };

  if (process.env.HTTP_CONECTOR_TOKEN) {
    const h = process.env.HTTP_CONECTOR_HEADER || 'Authorization';
    const v = process.env.HTTP_CONECTOR_TOKEN;
    headers[h] = /^(Bearer|Basic)\s+/i.test(v) ? v : `Bearer ${v}`;
    return headers;
  }

  if (/api\.github\.com/i.test(url) && process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  } else if (/dev\.azure\.com/i.test(url) && process.env.ADO_PAT) {
    headers.Authorization = `Basic ${Buffer.from(`:${process.env.ADO_PAT}`).toString('base64')}`;
  }
  return headers;
}

function normalizarUrl(url) {
  // Converte URL web de issue do GitHub para API REST automaticamente
  const gh = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/i);
  if (gh) {
    return `https://api.github.com/repos/${gh[1]}/${gh[2]}/issues/${gh[3]}`;
  }
  return url;
}

function limparHtml(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function ler(entrada) {
  const urlOriginal = String(entrada).trim();
  const urlApi = normalizarUrl(urlOriginal);
  const res = await fetch(urlApi, { headers: montarHeaders(urlApi) });
  if (!res.ok) {
    const corpo = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ao consultar ${urlApi}: ${corpo.slice(0, 300)}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const texto = (await res.text()).trim();
    const primeira = (texto.split(/\r?\n/).find((l) => l.trim()) || 'demanda-http').slice(0, 80);
    return {
      fonte: 'http',
      origem: urlOriginal,
      id: sanitizarId(new URL(urlOriginal).pathname.split('/').filter(Boolean).pop() || 'http'),
      titulo: primeira,
      descricao: texto,
      criterios: [],
      metadados: { urlApi },
      bruto: texto,
    };
  }

  const dado = await res.json();

  // Azure DevOps Work Item
  if (dado.fields && dado.fields['System.Title']) {
    const f = dado.fields;
    const desc = limparHtml(f['System.Description']);
    const ac = limparHtml(f['Microsoft.VSTS.Common.AcceptanceCriteria']);
    const completo = [desc, ac ? `\n--- Critérios de Aceite ---\n${ac}` : ''].filter(Boolean).join('\n');
    return {
      fonte: 'http',
      origem: urlOriginal,
      id: sanitizarId(`ado-${dado.id}`),
      titulo: `[ADO-${dado.id}] ${f['System.Title']}`,
      descricao: completo || '(sem descrição)',
      criterios: ac ? ac.split(/\r?\n/).filter(Boolean) : [],
      metadados: {
        plataforma: 'azure-devops',
        id: dado.id,
        tipo: f['System.WorkItemType'] || '',
        estado: f['System.State'] || '',
      },
      bruto: completo,
    };
  }

  // GitHub Issue ou JSON genérico
  const titulo = dado.title || dado.summary || dado.name || dado.titulo || urlOriginal;
  const descricao = dado.body || dado.description || dado.descricao || JSON.stringify(dado, null, 2);
  const idBruto = dado.number ? `issue-${dado.number}` : (dado.key || dado.id || 'http');

  return {
    fonte: 'http',
    origem: urlOriginal,
    id: sanitizarId(String(idBruto)),
    titulo: String(titulo),
    descricao: String(descricao),
    criterios: Array.isArray(dado.criterios) ? dado.criterios : [],
    metadados: {
      urlApi,
      estado: dado.state || dado.status || '',
      labels: Array.isArray(dado.labels) ? dado.labels.map((l) => (typeof l === 'string' ? l : l.name)) : [],
    },
    bruto: String(descricao),
  };
}
