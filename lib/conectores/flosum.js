/**
 * Conector para Flosum (esteira Salesforce nativa) e manifestos package.xml.
 *
 * Modos suportados:
 *  1) Manifesto local (package.xml ou arquivo .xml): extrai componentes e objetos Salesforce impactados.
 *  2) Branch/Patch direto na org Flosum via Salesforce CLI (`FLOSUM_ORG` ou `SF_ORG`):
 *     consulta Flosum__Branch__c e Flosum__Component__c para descobrir tudo que foi alterado no deploy.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { sanitizarId } from './arquivo.js';

export const nome = 'flosum';

export function aceita(entrada) {
  if (!entrada) return false;
  const s = String(entrada).trim();
  return /^flosum:/i.test(s) || /\.xml$/i.test(s);
}

function extrairObjetosDeComponentes(componentes) {
  const objetos = new Set();
  for (const c of componentes) {
    const tipo = (c.tipo || '').toLowerCase();
    const membro = c.nome || '';
    if (tipo === 'customobject' && membro && membro !== '*') {
      objetos.add(membro);
    } else if (['customfield', 'validationrule', 'recordtype', 'compactlayout', 'listview', 'weblink', 'businessprocess'].includes(tipo)) {
      const obj = membro.split('.')[0];
      if (obj) objetos.add(obj);
    } else if (tipo === 'layout') {
      const obj = membro.split('-')[0];
      if (obj) objetos.add(obj);
    } else if (/([A-Za-z][A-Za-z0-9_]*__c)\b/.test(membro)) {
      objetos.add(membro.match(/([A-Za-z][A-Za-z0-9_]*__c)\b/)[1]);
    }
  }
  return [...objetos];
}

function lerPackageXml(caminho) {
  const absoluto = path.resolve(caminho);
  if (!fs.existsSync(absoluto)) {
    throw new Error(`Manifesto XML não encontrado: ${absoluto}`);
  }
  const xml = fs.readFileSync(absoluto, 'utf8');
  const componentes = [];

  for (const bloco of xml.matchAll(/<types>([\s\S]*?)<\/types>/gi)) {
    const interno = bloco[1];
    const tipoMatch = interno.match(/<name>\s*([^<]+?)\s*<\/name>/i);
    const tipo = tipoMatch ? tipoMatch[1].trim() : 'Desconhecido';
    for (const m of interno.matchAll(/<members>\s*([^<]+?)\s*<\/members>/gi)) {
      componentes.push({ tipo, nome: m[1].trim() });
    }
  }

  const base = path.basename(absoluto, path.extname(absoluto));
  const linhas = componentes.map((c) => `- [${c.tipo}] ${c.nome}`);
  const objetosRelacionados = extrairObjetosDeComponentes(componentes);

  return {
    fonte: 'flosum',
    origem: absoluto,
    id: sanitizarId(`flosum-${base}`),
    titulo: `Manifesto Flosum / Salesforce (${base})`,
    descricao: linhas.length
      ? `Componentes no manifesto (${componentes.length}):\n${linhas.join('\n')}`
      : xml,
    criterios: objetosRelacionados.map((o) => `Validar fluxo de regressão no objeto ${o}`),
    objetosRelacionados,
    metadados: {
      modo: 'manifesto-xml',
      totalComponentes: componentes.length,
      objetosImpactados: objetosRelacionados,
    },
    bruto: xml,
  };
}

function queryFlosumOrg(orgAlias, soql) {
  const cmd = `sf data query --target-org "${orgAlias}" --query "${soql.replace(/"/g, '\\"')}" --json`;
  const saida = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const json = JSON.parse(saida);
  if (json.status !== 0) throw new Error(json.message || 'Falha na consulta SOQL do Flosum');
  return json.result?.records || [];
}

function lerBranchFlosum(referencia) {
  const orgAlias = process.env.FLOSUM_ORG || process.env.SF_ORG || 'qa';
  const nomeBranch = referencia.replace(/^flosum:/i, '').trim();
  const escaped = nomeBranch.replace(/'/g, "\\'");

  let branches;
  try {
    branches = queryFlosumOrg(
      orgAlias,
      `SELECT Id, Name, Flosum__Branch_Name__c, Flosum__Description__c FROM Flosum__Branch__c WHERE Flosum__Branch_Name__c = '${escaped}' OR Name = '${escaped}' LIMIT 1`
    );
  } catch (e) {
    throw new Error(
      `Não foi possível consultar Flosum__Branch__c na org "${orgAlias}". Configure FLOSUM_ORG no .env apontando para a org onde o Flosum está instalado ou passe um arquivo package.xml.\nDetalhe: ${e.message}`
    );
  }

  if (!branches.length) {
    throw new Error(`Branch Flosum "${nomeBranch}" não encontrada na org "${orgAlias}".`);
  }
  const branch = branches[0];

  let comps = [];
  try {
    comps = queryFlosumOrg(
      orgAlias,
      `SELECT Flosum__Component_Name__c, Flosum__Component_Type__c, Flosum__Version__c FROM Flosum__Component__c WHERE Flosum__Branch__c = '${branch.Id}' ORDER BY Flosum__Component_Type__c LIMIT 500`
    );
  } catch {
    comps = [];
  }

  const componentes = comps.map((c) => ({
    tipo: c.Flosum__Component_Type__c || 'Component',
    nome: c.Flosum__Component_Name__c || '',
  }));
  const objetosRelacionados = extrairObjetosDeComponentes(componentes);
  const listaTexto = componentes.map((c) => `- [${c.tipo}] ${c.nome}`).join('\n');

  const descricao = [
    branch.Flosum__Description__c ? `Descrição da branch:\n${branch.Flosum__Description__c}\n` : '',
    `Componentes na branch (${componentes.length}):`,
    listaTexto || '(nenhum componente retornado)',
  ].filter(Boolean).join('\n');

  return {
    fonte: 'flosum',
    origem: `${orgAlias}:${branch.Flosum__Branch_Name__c || branch.Name}`,
    id: sanitizarId(`flosum-${branch.Flosum__Branch_Name__c || branch.Name}`),
    titulo: `[Flosum] Branch ${branch.Flosum__Branch_Name__c || branch.Name}`,
    descricao,
    criterios: objetosRelacionados.map((o) => `Validar regressão no objeto ${o} impactado pela branch`),
    objetosRelacionados,
    metadados: {
      modo: 'flosum-org',
      orgFlosum: orgAlias,
      branchId: branch.Id,
      totalComponentes: componentes.length,
      objetosImpactados: objetosRelacionados,
    },
    bruto: descricao,
  };
}

export async function ler(entrada) {
  const s = String(entrada).trim();
  if (/\.xml$/i.test(s) || fs.existsSync(s)) {
    return lerPackageXml(s);
  }
  return lerBranchFlosum(s);
}
