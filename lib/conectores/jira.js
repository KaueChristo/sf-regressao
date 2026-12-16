/**
 * Conector para Jira Cloud (REST API v3) e Jira Server/Data Center (fallback v2).
 *
 * Variáveis de ambiente suportadas:
 *   JIRA_BASE_URL   Ex.: https://suaempresa.atlassian.net
 *   JIRA_EMAIL      E-mail da conta (Jira Cloud Basic Auth)
 *   JIRA_API_TOKEN  API Token (Jira Cloud)
 *   JIRA_PAT        Personal Access Token (alternativa Bearer para Jira Server/DC)
 */

export const nome = 'jira';

const PADRAO_KEY = /^[A-Z][A-Z0-9_]+-\d+$/i;

export function aceita(entrada) {
  if (!entrada) return false;
  const limpo = extrairKey(entrada);
  return PADRAO_KEY.test(limpo);
}

export function extrairKey(entrada) {
  const s = String(entrada).trim();
  const matchUrl = s.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i)
    || s.match(/[?&]selectedIssue=([A-Z][A-Z0-9_]+-\d+)/i);
  return (matchUrl ? matchUrl[1] : s).toUpperCase();
}

function authHeader() {
  if (process.env.JIRA_PAT) {
    return `Bearer ${process.env.JIRA_PAT}`;
  }
  const email = process.env.JIRA_EMAIL;
  const token = process.env.JIRA_API_TOKEN;
  if (!email || !token) {
    throw new Error(
      'Credenciais do Jira ausentes. Defina JIRA_BASE_URL + (JIRA_EMAIL e JIRA_API_TOKEN) ou JIRA_PAT no .env.'
    );
  }
  return `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
}

/** Converte Atlassian Document Format (ADF, Jira v3) para texto simples legível. */
function adfParaTexto(no) {
  if (!no) return '';
  if (typeof no === 'string') return no;
  if (Array.isArray(no)) return no.map(adfParaTexto).join('');
  switch (no.type) {
    case 'text':
      return no.text || '';
    case 'hardBreak':
      return '\n';
    case 'paragraph':
    case 'heading':
    case 'blockquote':
      return `${adfParaTexto(no.content)}\n`;
    case 'listItem':
      return `- ${adfParaTexto(no.content).trim()}\n`;
    case 'bulletList':
    case 'orderedList':
      return `${adfParaTexto(no.content)}\n`;
    case 'codeBlock':
      return `\`\`\`\n${adfParaTexto(no.content)}\n\`\`\`\n`;
    case 'mention':
      return no.attrs?.text || '';
    case 'inlineCard':
      return no.attrs?.url || '';
    default:
      return adfParaTexto(no.content);
  }
}

async function buscarIssue(baseUrl, key, headers) {
  for (const versao of ['3', '2']) {
    const url = `${baseUrl}/rest/api/${versao}/issue/${encodeURIComponent(key)}`;
    const res = await fetch(url, { headers });
    if (res.ok) return await res.json();
    if (res.status === 404 && versao === '3') continue;
    const corpo = await res.text().catch(() => '');
    throw new Error(`Jira API v${versao} retornou ${res.status} para ${key}: ${corpo.slice(0, 300)}`);
  }
  throw new Error(`Issue ${key} não encontrada no Jira.`);
}

export async function ler(entrada) {
  const baseUrl = (process.env.JIRA_BASE_URL || '').replace(/\/$/, '');
  if (!baseUrl) {
    throw new Error('Defina JIRA_BASE_URL no .env (ex.: https://suaempresa.atlassian.net).');
  }
  const key = extrairKey(entrada);
  const headers = {
    Authorization: authHeader(),
    Accept: 'application/json',
  };

  const issue = await buscarIssue(baseUrl, key, headers);
  const f = issue.fields || {};
  const descricao = adfParaTexto(f.description).trim();
  const comentarios = (f.comment?.comments || [])
    .slice(-5)
    .map((c) => `[${c.author?.displayName || 'autor'}] ${adfParaTexto(c.body).trim()}`)
    .filter(Boolean);

  const textoCompleto = [
    descricao,
    comentarios.length ? `\n--- Últimos comentários ---\n${comentarios.join('\n\n')}` : '',
  ].filter(Boolean).join('\n');

  return {
    fonte: 'jira',
    origem: `${baseUrl}/browse/${key}`,
    id: key.toLowerCase(),
    titulo: `[${key}] ${f.summary || key}`,
    descricao: textoCompleto || '(sem descrição)',
    criterios: [],
    metadados: {
      key,
      tipo: f.issuetype?.name || '',
      status: f.status?.name || '',
      prioridade: f.priority?.name || '',
      labels: f.labels || [],
      componentes: (f.components || []).map((c) => c.name),
    },
    bruto: textoCompleto,
  };
}
