/**
 * Conector para arquivos locais (.txt, .md, .json).
 * Funciona sem credenciais externas — ideal para testes locais ou demandas exportadas.
 */
import fs from 'node:fs';
import path from 'node:path';

export const nome = 'arquivo';

export function aceita(entrada) {
  if (!entrada) return false;
  return fs.existsSync(entrada) || /\.(txt|md|json|csv)$/i.test(entrada);
}

export async function ler(caminho) {
  const absoluto = path.resolve(caminho);
  if (!fs.existsSync(absoluto)) {
    throw new Error(`Arquivo de demanda não encontrado: ${absoluto}`);
  }
  const conteudo = fs.readFileSync(absoluto, 'utf8').trim();
  const base = path.basename(absoluto, path.extname(absoluto));

  if (absoluto.toLowerCase().endsWith('.json')) {
    const dado = JSON.parse(conteudo);
    return {
      fonte: 'arquivo',
      origem: absoluto,
      id: sanitizarId(dado.id || dado.key || base),
      titulo: dado.titulo || dado.title || dado.summary || base,
      descricao: dado.descricao || dado.description || conteudo,
      criterios: Array.isArray(dado.criterios) ? dado.criterios : [],
      metadados: dado.metadados || {},
      bruto: conteudo,
    };
  }

  const linhas = conteudo.split(/\r?\n/);
  const primeiraLinha = (linhas.find((l) => l.trim()) || base).replace(/^#+\s*/, '').trim();

  return {
    fonte: 'arquivo',
    origem: absoluto,
    id: sanitizarId(base),
    titulo: primeiraLinha,
    descricao: conteudo,
    criterios: extrairCriterios(linhas),
    metadados: {},
    bruto: conteudo,
  };
}

function extrairCriterios(linhas) {
  const criterios = [];
  let emSecao = false;
  for (const linha of linhas) {
    const t = linha.trim();
    if (/^(#{1,3}\s*)?(crit[eé]rios|cen[aá]rios|acceptance|passos|fluxo)/i.test(t)) {
      emSecao = true;
      continue;
    }
    if (emSecao && /^#{1,3}\s+/.test(t)) {
      emSecao = false;
      continue;
    }
    if (emSecao && /^([-*]|\d+[.)])\s+/.test(t)) {
      criterios.push(t.replace(/^([-*]|\d+[.)])\s+/, '').trim());
    }
  }
  return criterios;
}

export function sanitizarId(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'demanda';
}
