/**
 * Guardrail automático de segurança, escopo de agentes e boas práticas de testes.
 * Rode localmente ou na CI com: npm run validar-escopo
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const erros = [];
const avisos = [];

function listarArquivos(dir, extensoes) {
  if (!fs.existsSync(dir)) return [];
  const res = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.auth', 'results', 'runs', 'secrets', 'contextos'].includes(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) res.push(...listarArquivos(full, extensoes));
    else if (!extensoes || extensoes.some((e) => item.name.endsWith(e))) res.push(full);
  }
  return res;
}

// 1. Trava anti-produção em lib/org.js
const orgJs = fs.readFileSync(path.join(ROOT, 'lib', 'org.js'), 'utf8');
if (!orgJs.includes('IsSandbox') || !orgJs.includes('Execução bloqueada por segurança')) {
  erros.push('lib/org.js: trava anti-produção (IsSandbox) ausente ou modificada.');
}

// 2. .gitignore protegendo segredos e artefatos locais
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
for (const obrigatorio of ['.env', '.auth/', 'secrets/', 'contextos/', 'node_modules/', '.sf-schema-snapshot.json']) {
  if (!gitignore.split(/\r?\n/).some((l) => l.trim() === obrigatorio)) {
    erros.push(`.gitignore: falta ignorar "${obrigatorio}".`);
  }
}

// 3. Escopo (allowed-tools) declarado em todas as skills de agente
const skills = ['consulta-demanda', 'criar-teste-regressao', 'refatorar-teste-regressao'];
for (const s of skills) {
  const arq = path.join(ROOT, '.agents', 'skills', s, 'SKILL.md');
  if (!fs.existsSync(arq)) {
    erros.push(`Skill ausente: .agents/skills/${s}/SKILL.md`);
    continue;
  }
  const conteudo = fs.readFileSync(arq, 'utf8');
  if (!/^allowed-tools:/m.test(conteudo)) {
    erros.push(`.agents/skills/${s}/SKILL.md: falta declaração "allowed-tools:" no frontmatter.`);
  }
}

// 4. Varredura de segredos hardcoded nos arquivos versionáveis
const padroesSegredo = [
  { nome: 'Chave privada PEM', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { nome: 'Token GitHub (ghp_/github_pat_)', regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { nome: 'Token Atlassian/Jira (ATATT)', regex: /\bATATT[A-Za-z0-9_\-=]{20,}\b/ },
  { nome: 'Session/Access Token Salesforce', regex: /\b00D[A-Za-z0-9]{12,15}![A-Za-z0-9._]{30,}\b/ },
];

for (const arq of listarArquivos(ROOT, ['.js', '.mjs', '.json', '.md', '.txt', '.yml', '.yaml', '.sh'])) {
  const rel = path.relative(ROOT, arq);
  if (rel === 'scripts\\validar-escopo.js' || rel === 'scripts/validar-escopo.js') continue;
  const conteudo = fs.readFileSync(arq, 'utf8');
  for (const p of padroesSegredo) {
    if (p.regex.test(conteudo)) {
      erros.push(`${rel}: possível segredo exposto (${p.nome}).`);
    }
  }
}

// 5. Boas práticas nos testes Playwright
for (const spec of listarArquivos(path.join(ROOT, 'tests'), ['.spec.js'])) {
  const rel = path.relative(ROOT, spec);
  const codigo = fs.readFileSync(spec, 'utf8');

  if (/\bwaitForTimeout\s*\(/.test(codigo)) {
    erros.push(`${rel}: proibido usar waitForTimeout — use helpers de lib/lightning.js ou expect(...).toBeVisible().`);
  }
  if (/combobox-(?:input|button)-\d+|#input-\d+/.test(codigo)) {
    erros.push(`${rel}: seletor frágil por ID dinâmico do Lightning detectado — use rótulo/papel.`);
  }
  if (/\bsf\.criar\s*\(/.test(codigo)) {
    if (!/\bafterAll\s*\(/.test(codigo)) {
      erros.push(`${rel}: cria massa via sf.criar() mas não possui afterAll() de limpeza.`);
    }
    if (!/\bsf\.nomeTeste\s*\(/.test(codigo)) {
      avisos.push(`${rel}: usa sf.criar() sem sf.nomeTeste() — garanta prefixo REG-AUTO para o cleanup.`);
    }
  }
}

if (avisos.length) {
  console.log('Avisos:');
  for (const a of avisos) console.log(`  [AVISO] ${a}`);
}

if (erros.length) {
  console.error('\nFalhas de escopo/segurança encontradas:');
  for (const e of erros) console.error(`  [ERRO] ${e}`);
  process.exit(1);
}

console.log('[OK] Guardrail de escopo, segurança e boas práticas validado com sucesso (0 erros).');
