/**
 * Auditor de Schema & Layout (entrada do Agente Refatorador / Auto-Adaptador).
 *
 * Compara a org Salesforce ATUAL (Describe REST + UI API Layout Create + Tooling Validation Rules)
 * contra:
 *   1) Os testes existentes na pasta tests/ (.spec.js — campos de API, rótulos de tela e mensagens de erro usados)
 *   2) Um snapshot anterior salvo em .sf-schema-snapshot.json (se existir)
 *
 * Gera contextos/diff-auditoria.txt apontando:
 *   - Campos/regras usados pelos testes que SUMIRAM da org ou do layout (quebra!)
 *   - Campos NOVOS no layout/org ou obrigatórios novos que ainda NÃO estão cobertos nos testes
 *   - Alterações de picklists, Record Types e Validation Rules desde o último snapshot
 *
 * Uso:
 *   npm run auditar
 *   npm run auditar -- --objetos Carro__c,Ordem_de_Servico__c
 *   npm run auditar -- --salvar-snapshot
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerOrg } from '../lib/org.js';
import { consultarOrg, consultarObjeto } from '../lib/consulta-sf.js';

try { process.loadEnvFile?.(); } catch {}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESTS_DIR = path.join(ROOT, 'tests');
const CONTEXTOS_DIR = path.join(ROOT, 'contextos');
const SNAPSHOT_FILE = path.join(ROOT, '.sf-schema-snapshot.json');
const API = process.env.SF_API_VERSION || 'v62.0';

function parseArgs(argv) {
  const opts = { objetos: [], salvarSnapshot: false, saida: path.join(CONTEXTOS_DIR, 'diff-auditoria.txt') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--objetos' || a === '-o') {
      opts.objetos.push(...(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    } else if (a === '--salvar-snapshot') {
      opts.salvarSnapshot = true;
    } else if (a === '--saida' || a === '-s') {
      opts.saida = path.resolve(argv[++i] || opts.saida);
    }
  }
  return opts;
}

function listarSpecs(dir) {
  if (!fs.existsSync(dir)) return [];
  const lista = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) lista.push(...listarSpecs(full));
    else if (item.name.endsWith('.spec.js')) lista.push(full);
  }
  return lista;
}

/** Extrai objetos, campos de API, rótulos de tela e mensagens de Validation Rule referenciados nos specs. */
function analisarSpecs(arquivos) {
  const porObjeto = new Map();
  const garantir = (obj) => {
    if (!porObjeto.has(obj)) {
      porObjeto.set(obj, { arquivos: new Set(), camposApi: new Set(), rotulosTela: new Set(), errosEsperados: new Set() });
    }
    return porObjeto.get(obj);
  };

  for (const arq of arquivos) {
    const rel = path.relative(ROOT, arq);
    const codigo = fs.readFileSync(arq, 'utf8');

    // Objetos mencionados em abrirNovo / sf.criar / sf.buscar
    const objetosNoArquivo = new Set();
    for (const m of codigo.matchAll(/(?:abrirNovo\([^,]+,|sf\.(?:criar|buscar|atualizar)\()\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      objetosNoArquivo.add(m[1]);
      garantir(m[1]).arquivos.add(rel);
    }

    // Campos de API usados em sf.criar('Obj', { Campo__c: ... }) e sf.buscar('Obj', id, ['Campo__c', ...])
    for (const m of codigo.matchAll(/sf\.criar\(\s*['"]([A-Za-z0-9_]+)['"]\s*,\s*\{([\s\S]*?)\}\s*\)/g)) {
      const info = garantir(m[1]);
      for (const k of m[2].matchAll(/\b([A-Za-z][A-Za-z0-9_]*)\s*:/g)) {
        info.camposApi.add(k[1]);
      }
    }
    for (const m of codigo.matchAll(/sf\.buscar\(\s*['"]([A-Za-z0-9_]+)['"]\s*,[^,]+,\s*\[([\s\S]*?)\]\s*\)/g)) {
      const info = garantir(m[1]);
      for (const k of m[2].matchAll(/['"]([A-Za-z][A-Za-z0-9_]*)['"]/g)) {
        info.camposApi.add(k[1]);
      }
    }

    // Blocos por objeto usando abrirNovo(page, 'Obj') até o próximo abrirNovo ou fim de teste
    const blocos = codigo.split(/ui\.abrirNovo\(/);
    for (let i = 1; i < blocos.length; i++) {
      const objMatch = blocos[i].match(/^[^,]+,\s*['"]([A-Za-z0-9_]+)['"]/);
      if (!objMatch) continue;
      const info = garantir(objMatch[1]);
      const trecho = blocos[i].split(/\btest\(/)[0];

      for (const m of trecho.matchAll(/ui\.(?:preencherTexto|preencherLookup|selecionarPicklist|preencherData)\([^,]+,\s*['"]([^'"]+)['"]/g)) {
        info.rotulosTela.add(m[1]);
      }
      for (const m of trecho.matchAll(/ui\.salvarEsperandoErro\([^,]+,\s*['"]([^'"]+)['"]/g)) {
        info.errosEsperados.add(m[1]);
      }
    }

    // Se só há 1 objeto principal no arquivo, captura também helpers que usam constantes (ex.: R.nome)
    if (objetosNoArquivo.size === 1) {
      const [unico] = objetosNoArquivo;
      const info = garantir(unico);
      for (const m of codigo.matchAll(/ui\.salvarEsperandoErro\([^,]+,\s*['"]([^'"]+)['"]/g)) {
        info.errosEsperados.add(m[1]);
      }
    }
  }

  return porObjeto;
}

/** Consulta os campos realmente visíveis no Page Layout de criação (UI API). */
async function consultarLayoutCreate(objeto) {
  const { instanceUrl, accessToken } = lerOrg();
  const res = await fetch(`${instanceUrl}/services/data/${API}/ui-api/layout/${encodeURIComponent(objeto)}?mode=Create`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const json = await res.json();
  const campos = [];
  for (const sec of json.sections || []) {
    for (const row of sec.layoutRows || []) {
      for (const item of row.layoutItems || []) {
        const apis = (item.layoutComponents || []).map((c) => c.apiName).filter(Boolean);
        if (apis.length === 0) continue;
        campos.push({
          rotulo: item.label || apis[0],
          apis,
          obrigatorioLayout: Boolean(item.required),
        });
      }
    }
  }
  return campos;
}

function compararComSnapshot(atual, anterior) {
  if (!anterior) return [];
  const diffs = [];

  const apisAtuais = new Set(atual.layoutCreate.flatMap((c) => c.apis));
  const apisAntigas = new Set((anterior.layoutCreate || []).flatMap((c) => c.apis));

  for (const a of apisAtuais) {
    if (!apisAntigas.has(a)) {
      const item = atual.layoutCreate.find((c) => c.apis.includes(a));
      diffs.push(`[NOVO NO LAYOUT] "${item?.rotulo || a}" (${a})${item?.obrigatorioLayout ? ' [OBRIGATÓRIO]' : ''}`);
    }
  }
  for (const a of apisAntigas) {
    if (!apisAtuais.has(a)) {
      const item = (anterior.layoutCreate || []).find((c) => c.apis.includes(a));
      diffs.push(`[REMOVIDO DO LAYOUT] "${item?.rotulo || a}" (${a})`);
    }
  }

  const vrAtuais = new Map(atual.validationRules.map((v) => [v.nome, v.mensagem]));
  const vrAntigas = new Map((anterior.validationRules || []).map((v) => [v.nome, v.mensagem]));
  for (const [nome, msg] of vrAtuais) {
    if (!vrAntigas.has(nome)) diffs.push(`[NOVA VALIDATION RULE] ${nome}: "${msg}"`);
    else if (vrAntigas.get(nome) !== msg) diffs.push(`[VALIDATION RULE ALTERADA] ${nome}: "${vrAntigas.get(nome)}" -> "${msg}"`);
  }
  for (const [nome] of vrAntigas) {
    if (!vrAtuais.has(nome)) diffs.push(`[VALIDATION RULE REMOVIDA/INATIVA] ${nome}`);
  }

  const rtAtuais = new Set(atual.recordTypes.map((r) => r.developerName));
  const rtAntigos = new Set((anterior.recordTypes || []).map((r) => r.developerName));
  for (const r of rtAtuais) if (!rtAntigos.has(r)) diffs.push(`[NOVO RECORD TYPE] ${r}`);
  for (const r of rtAntigos) if (!rtAtuais.has(r)) diffs.push(`[RECORD TYPE REMOVIDO] ${r}`);

  return diffs;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const specs = listarSpecs(TESTS_DIR);
  const usoSpecs = analisarSpecs(specs);

  const objetosAlvo = new Set(opts.objetos.length ? opts.objetos : [...usoSpecs.keys()]);
  const org = await consultarOrg();
  console.log(`[auditar] Org: ${org.username} (${org.organizationType}, ${org.language}/${org.locale})`);

  let snapshotAnterior = {};
  if (fs.existsSync(SNAPSHOT_FILE)) {
    try { snapshotAnterior = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')); } catch {}
  }

  const snapshotAtual = { geradoEm: new Date().toISOString(), org: org.instanceUrl, objetos: {} };
  const linhas = [];
  linhas.push('====================================================================');
  linhas.push('AUDITORIA DE SCHEMA & LAYOUT — ENTRADA PARA O AGENTE REFATORADOR');
  linhas.push('====================================================================');
  linhas.push(`Gerado em: ${snapshotAtual.geradoEm}`);
  linhas.push(`Org: ${org.username} (${org.organizationType}) | Idioma: ${org.language} | Locale: ${org.locale}`);
  linhas.push(`Snapshot anterior encontrado: ${fs.existsSync(SNAPSHOT_FILE) ? 'sim' : 'não (use --salvar-snapshot após estabilizar)'}`);

  let totalQuebras = 0;
  let totalNovidades = 0;

  for (const obj of objetosAlvo) {
    console.log(`[auditar] Inspecionando ${obj} (Describe + UI Layout + Validation Rules)...`);
    const uso = usoSpecs.get(obj) || { arquivos: new Set(), camposApi: new Set(), rotulosTela: new Set(), errosEsperados: new Set() };

    let meta;
    try {
      meta = await consultarObjeto(obj);
    } catch (e) {
      totalQuebras++;
      linhas.push(`\n### Objeto: ${obj}`);
      linhas.push(`[QUEBRA CRÍTICA] Objeto inacessível ou removido na org: ${e.message}`);
      continue;
    }

    const layoutCreate = (await consultarLayoutCreate(obj)) || [];
    const todosCamposApi = new Set([
      ...meta.obrigatorios.map((f) => f.api),
      ...meta.picklists.map((f) => f.api),
      ...meta.lookups.map((f) => f.api),
      ...meta.editaveis.map((f) => f.api),
      'Id', 'Name', 'OwnerId',
    ]);
    // Inclui também campos presentes no layout (garante que campos além dos 25 editáveis sejam reconhecidos)
    for (const c of layoutCreate) for (const a of c.apis) todosCamposApi.add(a);

    const rotulosNoLayout = new Set(layoutCreate.map((c) => c.rotulo.toLowerCase()));
    const apisNoLayout = new Set(layoutCreate.flatMap((c) => c.apis));

    const quebras = [];
    const novidades = [];

    // 1. Campos de API usados nos testes que sumiram da org/FLS
    for (const campo of uso.camposApi) {
      if (!todosCamposApi.has(campo)) {
        quebras.push(`Campo API "${campo}" usado nos testes NÃO existe ou está sem permissão FLS em ${obj}`);
      }
    }

    // 2. Rótulos preenchidos nos testes que sumiram do Page Layout Create
    if (layoutCreate.length > 0) {
      for (const rotulo of uso.rotulosTela) {
        if (!rotulosNoLayout.has(rotulo.toLowerCase())) {
          quebras.push(`Rótulo de tela "${rotulo}" usado nos testes NÃO aparece no layout Create de ${obj}`);
        }
      }
    }

    // 3. Mensagens de Validation Rule esperadas nos testes que sumiram/mudaram
    const msgsVr = meta.validationRules.map((v) => v.mensagem);
    for (const msg of uso.errosEsperados) {
      if (!msgsVr.some((m) => m.includes(msg))) {
        quebras.push(`Mensagem de Validation Rule esperada "${msg}" não encontrada entre as regras ativas de ${obj}`);
      }
    }

    // 4. Campos no layout Create que ainda não são cobertos pelos testes (especialmente obrigatórios!)
    const rotulosTestadosLower = new Set([...uso.rotulosTela].map((r) => r.toLowerCase()));
    for (const item of layoutCreate) {
      if (item.apis.every((a) => a === 'OwnerId')) continue;
      const cobertoPorApi = item.apis.some((a) => uso.camposApi.has(a));
      const cobertoPorTela = rotulosTestadosLower.has(item.rotulo.toLowerCase());
      if (!cobertoPorApi && !cobertoPorTela) {
        novidades.push(
          `${item.obrigatorioLayout ? '[OBRIGATÓRIO SEM COBERTURA] ' : '[CAMPO NO LAYOUT SEM TESTE] '}"${item.rotulo}" (${item.apis.join(', ')})`
        );
      }
    }

    // 5. Validation Rules ativas sem teste negativo
    for (const vr of meta.validationRules) {
      const testada = [...uso.errosEsperados].some((e) => vr.mensagem.includes(e));
      if (!testada) {
        novidades.push(`[VALIDATION RULE SEM TESTE] ${vr.nome} (campo: ${vr.campo}): "${vr.mensagem}"`);
      }
    }

    const dadosObjeto = {
      layoutCreate,
      obrigatorios: meta.obrigatorios,
      picklists: meta.picklists,
      recordTypes: meta.recordTypes,
      validationRules: meta.validationRules,
    };
    snapshotAtual.objetos[obj] = dadosObjeto;
    const diffsSnapshot = compararComSnapshot(dadosObjeto, snapshotAnterior.objetos?.[obj]);

    totalQuebras += quebras.length;
    totalNovidades += novidades.length;

    linhas.push(`\n### Objeto: ${obj} (${meta.rotulo})`);
    linhas.push(`Testes que usam este objeto: ${[...uso.arquivos].join(', ') || '(nenhum)'}`);
    linhas.push(`Campos atuais no Layout Create (${layoutCreate.length}): ${layoutCreate.map((c) => `${c.rotulo}${c.obrigatorioLayout ? '*' : ''} [${c.apis.join(',')}]`).join(' | ') || '(indisponível)'}`);

    if (quebras.length) {
      linhas.push('QUEBRAS / DIVERGÊNCIAS DETECTADAS (atenção — pode ser regressão OU remoção intencional!):');
      for (const q of quebras) linhas.push(`  - [QUEBRA] ${q}`);
    } else {
      linhas.push('Quebras detectadas: nenhuma');
    }

    if (diffsSnapshot.length) {
      linhas.push('Mudanças desde o último snapshot:');
      for (const d of diffsSnapshot) linhas.push(`  - ${d}`);
    }

    if (novidades.length) {
      linhas.push('Campos / regras da org ainda não cobertos nos testes:');
      for (const n of novidades) linhas.push(`  - ${n}`);
    }
  }

  linhas.push('\n## RESUMO');
  linhas.push(`Total de quebras/divergências: ${totalQuebras}`);
  linhas.push(`Total de itens sem cobertura/novos: ${totalNovidades}`);
  linhas.push('\n## REGRA DE OURO PARA O AGENTE REFATORADOR');
  linhas.push('- Se a mudança é INTENCIONAL (confirmada pelo usuário ou pela demanda): refatore o teste, rode no Playwright até passar e rode `npm run auditar -- --salvar-snapshot`.');
  linhas.push('- Se a mudança NÃO era esperada (ex.: campo sumiu sem aviso): NÃO adapte o teste — reporte como REGRESSÃO REAL para corrigir na org/branch!');

  fs.mkdirSync(path.dirname(opts.saida), { recursive: true });
  fs.writeFileSync(opts.saida, linhas.join('\n') + '\n', 'utf8');
  console.log(`[auditar] Relatório salvo em: ${opts.saida}`);

  if (opts.salvarSnapshot) {
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshotAtual, null, 2), 'utf8');
    console.log(`[auditar] Snapshot atualizado em: ${SNAPSHOT_FILE}`);
  }
}

main().catch((e) => {
  console.error(`[auditar] Erro: ${e.message}`);
  process.exit(1);
});
