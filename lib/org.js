/**
 * Conexão com a org via Salesforce CLI (sf).
 * - Confere que é SANDBOX (nunca roda em produção)
 * - Grava token e URLs em .auth/org.json para os testes e a limpeza usarem
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';

export const ORG = process.env.SF_ORG || 'qa';
export const ORG_FILE = new URL('../.auth/org.json', import.meta.url);

const aspas = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

/** Roda um comando `sf ... --json` e devolve o campo result. */
export function sf(args) {
  const cmd = ['sf', ...args, '--target-org', ORG, '--json'].map(aspas).join(' ');
  let saida;
  try {
    saida = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    saida = e.stdout || '';
    if (!saida.trim()) throw new Error(`Falha ao executar: ${cmd}\n${e.stderr || e.message}`);
  }
  const json = JSON.parse(saida);
  if (json.status !== 0) throw new Error(`sf ${args[0]} ${args[1] || ''}: ${json.message}`);
  return json.result;
}

export function lerOrg() {
  return JSON.parse(fs.readFileSync(ORG_FILE, 'utf8'));
}

/** Valida a org e grava .auth/org.json. Retorna os dados gravados. */
export function conectar() {
  const [org] = sf(['data', 'query', '--query', 'SELECT IsSandbox, OrganizationType, Name FROM Organization']).records;
  const permitida = org.IsSandbox || org.OrganizationType === 'Developer Edition';
  if (!permitida) {
    throw new Error(`A org "${ORG}" (${org.Name} — ${org.OrganizationType}) NÃO é sandbox nem Developer Edition. Execução bloqueada por segurança.`);
  }
  const info = sf(['org', 'display']);
  let accessToken = info.accessToken;
  if (!accessToken || accessToken.startsWith('[REDACTED]')) {
    accessToken = sf(['org', 'auth', 'show-access-token']).accessToken;
  }
  const dados = {
    alias: ORG,
    username: info.username,
    instanceUrl: info.instanceUrl,
    accessToken,
    lightningUrl: lerOrgSeguro()?.lightningUrl, // preenchido no global-setup
  };
  fs.mkdirSync(new URL('../.auth/', import.meta.url), { recursive: true });
  fs.writeFileSync(ORG_FILE, JSON.stringify(dados, null, 2));
  return dados;
}

function lerOrgSeguro() {
  try { return lerOrg(); } catch { return null; }
}
