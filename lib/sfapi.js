/**
 * Massa de dados pela API REST (rápido e estável). A tela só testa o fluxo que interessa.
 */
import { lerOrg } from './org.js';

const API = process.env.SF_API_VERSION || 'v62.0';
export const PREFIXO = 'REG-AUTO';

/** Nome único e fácil de limpar: "REG-AUTO Conta 20261215-111530-482" */
export function nomeTeste(tipo) {
  const t = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
  return `${PREFIXO} ${tipo} ${t.slice(0, 8)}-${t.slice(8, 14)}-${t.slice(14)}`;
}

async function chamar(metodo, caminho, corpo) {
  const { instanceUrl, accessToken } = lerOrg();
  const res = await fetch(`${instanceUrl}/services/data/${API}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${metodo} ${caminho} → ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

export async function criar(objeto, dados) {
  return (await chamar('POST', `/sobjects/${objeto}`, dados)).id;
}

export function buscar(objeto, id, campos) {
  return chamar('GET', `/sobjects/${objeto}/${id}?fields=${campos.join(',')}`);
}

export function atualizar(objeto, id, dados) {
  return chamar('PATCH', `/sobjects/${objeto}/${id}`, dados);
}

export function excluir(objeto, id) {
  return chamar('DELETE', `/sobjects/${objeto}/${id}`);
}

export async function consultar(soql) {
  return (await chamar('GET', `/query?q=${encodeURIComponent(soql)}`)).records;
}
