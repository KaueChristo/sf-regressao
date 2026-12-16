/**
 * Consulta metadados reais da org Salesforce autenticada (REST + Tooling API).
 * Funciona em qualquer org (Trailhead, Sandbox, Scratch Org) respeitando a trava de lib/org.js.
 */
import { conectar, lerOrg } from './org.js';

const API = process.env.SF_API_VERSION || 'v62.0';

async function getSf(caminho) {
  const { instanceUrl, accessToken } = lerOrg();
  const res = await fetch(`${instanceUrl}/services/data/${API}${caminho}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`GET ${caminho} → ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

/** Retorna dados gerais da org e idioma/localidade do usuário autenticado. */
export async function consultarOrg() {
  const dados = conectar();
  const orgRes = await getSf(`/query?q=${encodeURIComponent('SELECT Name, IsSandbox, OrganizationType FROM Organization LIMIT 1')}`);
  const userRes = await getSf(
    `/query?q=${encodeURIComponent(`SELECT Username, Name, LanguageLocaleKey, LocaleSidKey, Profile.Name FROM User WHERE Username = '${dados.username.replace(/'/g, "\\'")}' LIMIT 1`)}`
  );

  const org = orgRes.records?.[0] || {};
  const user = userRes.records?.[0] || {};
  return {
    alias: dados.alias,
    instanceUrl: dados.instanceUrl,
    orgName: org.Name || '',
    organizationType: org.OrganizationType || '',
    isSandbox: Boolean(org.IsSandbox),
    username: dados.username,
    userFullName: user.Name || '',
    profile: user.Profile?.Name || '',
    language: user.LanguageLocaleKey || '',
    locale: user.LocaleSidKey || '',
  };
}

/**
 * Infere objetos Salesforce citados em um texto livre (pt/en + objetos customizados *__c).
 */
export function inferirObjetos(texto) {
  if (!texto) return [];
  const encontrados = new Set();
  const mapa = [
    ['Account', /\b(account|accounts|conta|contas)\b/i],
    ['Contact', /\b(contact|contacts|contato|contatos)\b/i],
    ['Opportunity', /\b(opportunity|opportunities|oportunidade|oportunidades|opp)\b/i],
    ['Lead', /\b(lead|leads)\b/i],
    ['Case', /\b(case|cases|caso|casos|chamado|chamados)\b/i],
    ['Task', /\b(task|tasks|tarefa|tarefas)\b/i],
    ['Campaign', /\b(campaign|campaigns|campanha|campanhas)\b/i],
    ['Product2', /\b(product2|produto|produtos)\b/i],
    ['Order', /\b(order|orders|pedido|pedidos)\b/i],
    ['Contract', /\b(contract|contracts|contrato|contratos)\b/i],
    ['Asset', /\b(asset|assets|ativo|ativos)\b/i],
    ['Quote', /\b(quote|quotes|cotacao|cotação|cotações)\b/i],
  ];

  for (const [obj, regex] of mapa) {
    if (regex.test(texto)) encontrados.add(obj);
  }
  for (const match of texto.matchAll(/\b([A-Za-z][A-Za-z0-9_]*__c)\b/g)) {
    encontrados.add(match[1]);
  }
  return [...encontrados];
}

/** Consulta describe, record types, validation rules e contagem de um SObject. */
export async function consultarObjeto(objeto) {
  const desc = await getSf(`/sobjects/${encodeURIComponent(objeto)}/describe`);

  const obrigatorios = [];
  const picklists = [];
  const lookups = [];
  const editaveis = [];

  for (const f of desc.fields || []) {
    if (!f.createable && !f.updateable) continue;
    const resumo = {
      api: f.name,
      rotulo: f.label,
      tipo: f.type,
      obrigatorio: Boolean(f.createable && !f.nillable && !f.defaultedOnCreate),
    };

    if (resumo.obrigatorio) obrigatorios.push(resumo);
    if (f.type === 'picklist' || f.type === 'multipicklist') {
      const ativos = (f.picklistValues || [])
        .filter((v) => v.active)
        .map((v) => (v.label === v.value ? v.value : `${v.label} (api: ${v.value})`));
      picklists.push({ ...resumo, valores: ativos });
    }
    if (f.type === 'reference' && (f.referenceTo || []).length > 0 && f.name !== 'OwnerId') {
      lookups.push({ ...resumo, referencia: f.referenceTo });
    }
    if (!resumo.obrigatorio && f.type !== 'picklist' && f.type !== 'multipicklist' && f.type !== 'reference') {
      editaveis.push(resumo);
    }
  }

  const recordTypes = (desc.recordTypeInfos || [])
    .filter((rt) => rt.active && !rt.master)
    .map((rt) => ({
      nome: rt.name,
      developerName: rt.developerName,
      padrao: Boolean(rt.defaultRecordTypeMapping),
    }));

  let validationRules = [];
  let validationRulesNota = '';
  try {
    const soql = `SELECT ValidationName, ErrorMessage, ErrorDisplayField FROM ValidationRule WHERE EntityDefinition.QualifiedApiName = '${objeto.replace(/'/g, "\\'")}' AND Active = true`;
    const vr = await getSf(`/tooling/query?q=${encodeURIComponent(soql)}`);
    validationRules = (vr.records || []).map((r) => ({
      nome: r.ValidationName,
      campo: r.ErrorDisplayField || '(topo)',
      mensagem: r.ErrorMessage,
    }));
  } catch (e) {
    validationRulesNota = `Não foi possível consultar Validation Rules via Tooling API (${e.message.slice(0, 120)})`;
  }

  let totalRegistros = null;
  try {
    const cnt = await getSf(`/query?q=${encodeURIComponent(`SELECT COUNT() FROM ${objeto}`)}`);
    totalRegistros = cnt.totalSize ?? null;
  } catch {
    totalRegistros = null;
  }

  return {
    api: desc.name,
    rotulo: desc.label,
    rotuloPlural: desc.labelPlural,
    criavel: desc.createable,
    editavel: desc.updateable,
    excluivel: desc.deletable,
    totalRegistros,
    recordTypes,
    obrigatorios,
    picklists,
    lookups,
    editaveis: editaveis.slice(0, 25),
    validationRules,
    validationRulesNota,
  };
}

/** Lista objetos customizados (__c) da org para descoberta rápida. */
export async function listarObjetosCustomizados() {
  const global = await getSf('/sobjects');
  return (global.sobjects || [])
    .filter((s) => s.custom && s.createable && !s.name.endsWith('__mdt') && !s.name.endsWith('__e'))
    .map((s) => `${s.name} (${s.label})`);
}
