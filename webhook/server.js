/**
 * Servidor que o Flosum chama depois do deploy. Sem dependências externas.
 *
 * POST /run?token=...                       roda @smoke e responde no fim (200 passou / 500 falhou)
 * POST /run?token=...&modo=async&callback=URL  responde 202 na hora e envia o resultado para a URL depois
 *      &grep=@smoke (padrão) | &grep=todos | &grep=<tag ou título>
 * GET  /runs/<id>/html/index.html           relatório da execução
 * GET  /runs?token=...                      últimas execuções
 * GET  /health                              status
 *
 * Também roda a suíte completa todo dia no horário NIGHTLY_TIME.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile?.(); } catch {}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = path.join(ROOT, 'runs');
const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.WEBHOOK_TOKEN || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const NOTIFY_URL = process.env.NOTIFY_WEBHOOK_URL || '';
const NOTIFY_ON = process.env.NOTIFY_ON || 'falha'; // falha | sempre
const NIGHTLY_TIME = process.env.NIGHTLY_TIME ?? '02:00'; // vazio desliga
const NIGHTLY_GREP = process.env.NIGHTLY_GREP || '';
const KEEP_RUNS = Number(process.env.KEEP_RUNS || 30);

if (TOKEN.length < 16) {
  console.error('Defina WEBHOOK_TOKEN com pelo menos 16 caracteres.');
  process.exit(1);
}
fs.mkdirSync(RUNS, { recursive: true });

let emExecucao = null;

// ---------- execução ----------

function executar(cmd, args, env, log) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      shell: process.platform === 'win32',
    });
    p.stdout.on('data', (d) => { log.write(d); process.stdout.write(d); });
    p.stderr.on('data', (d) => { log.write(d); process.stderr.write(d); });
    p.on('close', (code) => resolve(code ?? 1));
    p.on('error', (e) => { log.write(String(e)); resolve(1); });
  });
}

function lerResultado(dir) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
    const falhas = [];
    const percorrer = (suite, trilha) => {
      for (const spec of suite.specs || []) {
        if (spec.tests?.some((t) => t.status === 'unexpected')) falhas.push([...trilha, spec.title].filter(Boolean).join(' › '));
      }
      for (const s of suite.suites || []) percorrer(s, [...trilha, s.title]);
    };
    (r.suites || []).forEach((s) => percorrer(s, []));
    const st = r.stats || {};
    return { passaram: st.expected ?? 0, falharam: st.unexpected ?? 0, instaveis: st.flaky ?? 0, pulados: st.skipped ?? 0, falhas };
  } catch {
    return { passaram: 0, falharam: 0, instaveis: 0, pulados: 0, falhas: ['Sem resultados: erro antes dos testes (veja log.txt)'] };
  }
}

async function rodar({ grep, origem }) {
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(RUNS, id);
  fs.mkdirSync(dir, { recursive: true });
  const log = fs.createWriteStream(path.join(dir, 'log.txt'));
  const inicio = Date.now();
  emExecucao = { id, origem, grep: grep || 'todos', inicio: new Date().toISOString() };

  try {
    const args = ['playwright', 'test'];
    if (grep) args.push('--grep', grep);
    const code = await executar('npx', args, { RUN_DIR: dir, CI: '1' }, log);
    await executar('node', ['scripts/cleanup.js'], {}, log);

    const resultado = lerResultado(dir);
    if (code !== 0 && resultado.falhas.length === 0) {
      resultado.falhas.push('Erro antes ou fora dos testes (login, sandbox, configuração): veja o log');
    }
    const resumo = {
      id, origem,
      grep: grep || 'todos',
      passou: code === 0,
      ...resultado,
      duracaoSeg: Math.round((Date.now() - inicio) / 1000),
      relatorio: `${PUBLIC_URL}/runs/${id}/html/index.html`,
      log: `${PUBLIC_URL}/runs/${id}/log.txt`,
    };
    fs.writeFileSync(path.join(dir, 'resumo.json'), JSON.stringify(resumo, null, 2));
    podar();
    await notificar(resumo);
    return resumo;
  } finally {
    log.end();
    emExecucao = null;
  }
}

function podar() {
  const dirs = fs.readdirSync(RUNS).sort();
  for (const d of dirs.slice(0, Math.max(0, dirs.length - KEEP_RUNS))) {
    fs.rmSync(path.join(RUNS, d), { recursive: true, force: true });
  }
}

async function postarJson(url, corpo) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    if (!res.ok) console.warn(`[post] ${url} → ${res.status}`);
  } catch (e) {
    console.warn(`[post] ${url}: ${e.message}`);
  }
}

async function notificar(r) {
  if (!NOTIFY_URL || (NOTIFY_ON === 'falha' && r.passou)) return;
  const linhas = [
    `${r.passou ? '[OK]' : '[FALHOU]'} Regressão Salesforce (${r.origem}, ${r.grep})`,
    `${r.passaram} passaram, ${r.falharam} falharam, ${r.instaveis} instáveis, ${r.duracaoSeg}s`,
    ...r.falhas.slice(0, 10).map((f) => `- ${f}`),
    `Relatório: ${r.relatorio}`,
  ];
  await postarJson(NOTIFY_URL, { text: linhas.join('\n') });
}

// ---------- HTTP ----------

function tokenOk(req, url) {
  const recebido = url.searchParams.get('token') || req.headers['x-token'] || '';
  const a = Buffer.from(String(recebido));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function json(res, status, corpo) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(corpo, null, 2));
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.svg': 'image/svg+xml',
};

function servirArquivo(res, relativo) {
  const alvo = path.resolve(RUNS, relativo);
  if (!alvo.startsWith(RUNS + path.sep) || !fs.existsSync(alvo) || !fs.statSync(alvo).isFile()) {
    return json(res, 404, { erro: 'não encontrado' });
  }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(alvo)] || 'application/octet-stream' });
  fs.createReadStream(alvo).pipe(res);
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');

  if (req.method === 'GET' && url.pathname === '/health') {
    return json(res, 200, { ok: true, emExecucao });
  }

  if (req.method === 'GET' && url.pathname.startsWith('/runs/')) {
    return servirArquivo(res, decodeURIComponent(url.pathname.slice('/runs/'.length)));
  }

  if (req.method === 'GET' && url.pathname === '/runs') {
    if (!tokenOk(req, url)) return json(res, 401, { erro: 'token inválido' });
    const lista = fs.readdirSync(RUNS).sort().reverse().slice(0, 20).map((d) => {
      try { return JSON.parse(fs.readFileSync(path.join(RUNS, d, 'resumo.json'), 'utf8')); }
      catch { return { id: d, status: 'em execução ou incompleto' }; }
    });
    return json(res, 200, lista);
  }

  if (req.method === 'POST' && url.pathname === '/run') {
    if (!tokenOk(req, url)) return json(res, 401, { erro: 'token inválido' });
    if (emExecucao) return json(res, 409, { erro: 'já existe uma execução em andamento', emExecucao });

    const g = url.searchParams.get('grep') ?? '@smoke';
    const grep = g === 'todos' ? '' : g;
    const origem = url.searchParams.get('origem') || 'flosum';

    if (url.searchParams.get('modo') === 'async') {
      const callback = url.searchParams.get('callback');
      json(res, 202, { mensagem: 'execução iniciada', acompanhar: `${PUBLIC_URL}/health` });
      const r = await rodar({ grep, origem });
      if (callback) await postarJson(callback, r);
      return;
    }

    const r = await rodar({ grep, origem });
    return json(res, r.passou ? 200 : 500, r);
  }

  json(res, 404, { erro: 'rota não encontrada' });
});

// ---------- execução noturna ----------

let ultimaNoturna = '';
if (NIGHTLY_TIME) {
  setInterval(async () => {
    const agora = new Date();
    const hhmm = agora.toTimeString().slice(0, 5);
    const hoje = agora.toDateString();
    if (hhmm !== NIGHTLY_TIME || ultimaNoturna === hoje || emExecucao) return;
    ultimaNoturna = hoje;
    console.log('[noturna] iniciando suíte completa');
    await rodar({ grep: NIGHTLY_GREP, origem: 'noturna' });
  }, 30_000);
}

servidor.listen(PORT, () => {
  console.log(`[server] ouvindo na porta ${PORT} | relatórios em ${PUBLIC_URL}/runs/`);
  console.log(`[server] execução noturna: ${NIGHTLY_TIME || 'desligada'}`);
});
