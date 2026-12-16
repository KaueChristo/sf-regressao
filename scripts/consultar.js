/**
 * Agente de Consulta (CLI): lê uma demanda de qualquer conector (arquivo .txt/.md/.json,
 * Jira ou texto inline) + consulta os metadados reais da org Salesforce conectada e salva
 * um dossiê estruturado em contextos/<id>.txt para o Agente Criador de Testes usar.
 *
 * Exemplos:
 *   npm run consultar -- --arquivo demandas/exemplo-contato.txt
 *   npm run consultar -- --jira PROJ-123 --objetos Opportunity,Account
 *   npm run consultar -- --entrada demandas/exemplo-contato.txt --objetos Contact,Account
 *   npm run consultar -- --objetos Opportunity --saida contextos/org-opportunity.txt
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerDemanda, listarConectores } from '../lib/conectores/index.js';
import { sanitizarId } from '../lib/conectores/arquivo.js';
import { consultarOrg, consultarObjeto, inferirObjetos, listarObjetosCustomizados } from '../lib/consulta-sf.js';

try { process.loadEnvFile?.(); } catch {}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTEXTOS_DIR = path.join(ROOT, 'contextos');

function parseArgs(argv) {
  const opts = { fonte: 'auto', entrada: '', objetos: [], saida: '', semSf: false, listarCustom: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--arquivo' || a === '-a') { opts.fonte = 'arquivo'; opts.entrada = argv[++i] || ''; }
    else if (a === '--jira' || a === '-j') { opts.fonte = 'jira'; opts.entrada = argv[++i] || ''; }
    else if (a === '--flosum') { opts.fonte = 'flosum'; opts.entrada = argv[++i] || ''; }
    else if (a === '--url' || a === '-u') { opts.fonte = 'http'; opts.entrada = argv[++i] || ''; }
    else if (a === '--texto' || a === '-t') { opts.fonte = 'texto'; opts.entrada = argv[++i] || ''; }
    else if (a === '--fonte' || a === '-f') { opts.fonte = argv[++i] || 'auto'; }
    else if (a === '--entrada' || a === '-e') { opts.entrada = argv[++i] || ''; }
    else if (a === '--objetos' || a === '-o') {
      opts.objetos.push(...(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    }
    else if (a === '--saida' || a === '-s') { opts.saida = argv[++i] || ''; }
    else if (a === '--sem-sf') { opts.semSf = true; }
    else if (a === '--listar-custom') { opts.listarCustom = true; }
    else if (a === '--help' || a === '-h') { imprimirAjuda(); process.exit(0); }
    else if (!a.startsWith('-') && !opts.entrada) { opts.entrada = a; }
  }
  return opts;
}

function imprimirAjuda() {
  console.log(`Uso: node scripts/consultar.js [opções]

Opções:
  --arquivo, -a <caminho>   Lê demanda de arquivo local (.txt, .md, .json, .csv)
  --jira, -j <KEY|URL>      Lê issue do Jira (Cloud v3 ou Server/DC v2)
  --flosum <branch|xml>     Lê branch na org Flosum (FLOSUM_ORG) ou manifesto package.xml
  --url, -u <https://...>   Lê demanda de qualquer API REST (GitHub, Azure DevOps, Linear, etc.)
  --texto, -t "<texto>"     Usa texto inline como demanda
  --entrada, -e <valor>     Detecta conector automaticamente (${listarConectores().join(', ')})
  --fonte, -f <conector>    Força conector (auto | ${listarConectores().join(' | ')} | texto)
  --objetos, -o <lista>     Objetos Salesforce separados por vírgula (ex.: Account,Contact,MeuObj__c)
  --saida, -s <caminho>     Caminho do arquivo .txt de saída (padrão: contextos/<id>.txt)
  --listar-custom           Inclui lista de objetos customizados (__c) da org
  --sem-sf                  Pula consulta na org Salesforce (lê só a demanda)`);
}

function formatarObjeto(o) {
  const linhas = [];
  linhas.push(`### Objeto: ${o.api} (Rótulo: "${o.rotulo}" | Plural: "${o.rotuloPlural}")`);
  linhas.push(`Permissões: criar=${o.criavel} | editar=${o.editavel} | excluir=${o.excluivel} | registros na org=${o.totalRegistros ?? 'n/d'}`);

  if (o.recordTypes.length) {
    linhas.push('Record Types ativos:');
    for (const rt of o.recordTypes) {
      linhas.push(`  - ${rt.nome} (DeveloperName: ${rt.developerName}${rt.padrao ? ', PADRÃO' : ''})`);
    }
  } else {
    linhas.push('Record Types ativos: nenhum (usa Master)');
  }

  linhas.push('Campos obrigatórios na criação:');
  if (o.obrigatorios.length) {
    for (const f of o.obrigatorios) {
      linhas.push(`  - "${f.rotulo}" [api: ${f.api}, tipo: ${f.tipo}]`);
    }
  } else {
    linhas.push('  - (nenhum obrigatório sem default)');
  }

  if (o.lookups.length) {
    linhas.push('Campos Lookup / Relacionamento:');
    for (const f of o.lookups) {
      linhas.push(`  - "${f.rotulo}" [api: ${f.api} -> ${f.referencia.join(', ')}${f.obrigatorio ? ', OBRIGATÓRIO' : ''}]`);
    }
  }

  if (o.picklists.length) {
    linhas.push('Picklists (rótulo na tela + valores ativos):');
    for (const f of o.picklists) {
      const vals = f.valores.slice(0, 15).join(' | ');
      const extra = f.valores.length > 15 ? ` ... (+${f.valores.length - 15})` : '';
      linhas.push(`  - "${f.rotulo}" [api: ${f.api}${f.obrigatorio ? ', OBRIGATÓRIO' : ''}]: ${vals}${extra}`);
    }
  }

  if (o.editaveis.length) {
    linhas.push('Outros campos editáveis (amostra):');
    for (const f of o.editaveis) {
      linhas.push(`  - "${f.rotulo}" [api: ${f.api}, tipo: ${f.tipo}]`);
    }
  }

  if (o.validationRules.length) {
    linhas.push('Validation Rules ativas:');
    for (const vr of o.validationRules) {
      linhas.push(`  - ${vr.nome} (campo: ${vr.campo}): "${vr.mensagem}"`);
    }
  } else if (o.validationRulesNota) {
    linhas.push(`Validation Rules: ${o.validationRulesNota}`);
  } else {
    linhas.push('Validation Rules ativas: nenhuma');
  }

  return linhas.join('\n');
}

function montarDossie({ demanda, org, objetosInfo, errosObjetos, objetosCustom }) {
  const agora = new Date().toISOString();
  const partes = [];

  partes.push('====================================================================');
  partes.push('DOSSIÊ DE CONSULTA — SF-REGRESSAO (ENTRADA PARA CRIAÇÃO DE TESTES)');
  partes.push('====================================================================');
  partes.push(`Gerado em: ${agora}`);

  partes.push('\n## 1. DEMANDA / REQUISITO');
  if (demanda) {
    partes.push(`Fonte: ${demanda.fonte}`);
    partes.push(`Origem: ${demanda.origem}`);
    partes.push(`ID: ${demanda.id}`);
    partes.push(`Título: ${demanda.titulo}`);
    const metaKeys = Object.keys(demanda.metadados || {}).filter((k) => {
      const v = demanda.metadados[k];
      return Array.isArray(v) ? v.length > 0 : Boolean(v);
    });
    if (metaKeys.length) {
      partes.push('Metadados da fonte:');
      for (const k of metaKeys) {
        const v = demanda.metadados[k];
        partes.push(`  - ${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      }
    }
    if (demanda.criterios?.length) {
      partes.push('\nCritérios / Cenários identificados:');
      demanda.criterios.forEach((c, idx) => partes.push(`  ${idx + 1}. ${c}`));
    }
    partes.push('\nConteúdo completo da demanda:');
    partes.push('--------------------------------------------------------------------');
    partes.push(demanda.descricao);
    partes.push('--------------------------------------------------------------------');
  } else {
    partes.push('(Consulta direta da org sem demanda externa informada)');
  }

  partes.push('\n## 2. ORG SALESFORCE CONSULTADA');
  if (org) {
    const sfLang = org.language.startsWith('pt') ? 'pt' : 'en';
    const sfLocale = org.locale.replace('_', '-');
    partes.push(`Alias: ${org.alias}`);
    partes.push(`Org: ${org.orgName} (${org.organizationType} | IsSandbox=${org.isSandbox})`);
    partes.push(`URL: ${org.instanceUrl}`);
    partes.push(`Usuário: ${org.username} (${org.userFullName} | Profile: ${org.profile})`);
    partes.push(`Idioma/Localidade: LanguageLocaleKey=${org.language} | LocaleSidKey=${org.locale}`);
    partes.push(`Configuração recomendada no teste: SF_LANG=${sfLang} | SF_LOCALE=${sfLocale}`);
  } else {
    partes.push('(Consulta na org ignorada via --sem-sf ou indisponível)');
  }

  partes.push('\n## 3. METADADOS REAIS DOS OBJETOS');
  if (objetosInfo.length) {
    for (const o of objetosInfo) {
      partes.push('');
      partes.push(formatarObjeto(o));
    }
  } else {
    partes.push('(Nenhum objeto consultado — passe --objetos Account,Opportunity ou cite objetos na demanda)');
  }

  if (errosObjetos.length) {
    partes.push('\nAvisos ao consultar objetos:');
    for (const e of errosObjetos) partes.push(`  - ${e}`);
  }

  if (objetosCustom?.length) {
    partes.push('\n## 4. OBJETOS CUSTOMIZADOS (__c) DISPONÍVEIS NA ORG');
    for (const c of objetosCustom) partes.push(`  - ${c}`);
  }

  partes.push('\n## INSTRUÇÕES PARA O AGENTE CRIADOR DE TESTES');
  partes.push('- Usar os rótulos EXATOS da seção 3 conforme o idioma da org acima.');
  partes.push('- Criar massa de apoio via lib/sfapi.js (prefixo REG-AUTO) e limpar no afterAll.');
  partes.push('- Validar resultados finais pela API (sf.buscar / sf.consultar) usando nomes de API.');
  partes.push('- Usar helpers de lib/lightning.js (sem waitForTimeout, sem seletores por ID dinâmico).');
  partes.push('- Executar o teste criado com Playwright na org conectada até passar.');

  return partes.join('\n') + '\n';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.entrada && opts.objetos.length === 0 && !opts.listarCustom) {
    imprimirAjuda();
    process.exit(1);
  }

  const demanda = await lerDemanda({ fonte: opts.fonte, entrada: opts.entrada });
  if (demanda) {
    console.log(`[consulta] Demanda lida (${demanda.fonte}): ${demanda.titulo}`);
  }

  const objetosAlvo = new Set(opts.objetos);
  if (demanda) {
    for (const rel of demanda.objetosRelacionados || []) {
      objetosAlvo.add(rel);
    }
    for (const inferido of inferirObjetos(`${demanda.titulo}\n${demanda.descricao}`)) {
      objetosAlvo.add(inferido);
    }
  }

  let org = null;
  const objetosInfo = [];
  const errosObjetos = [];
  let objetosCustom = [];

  if (!opts.semSf) {
    org = await consultarOrg();
    console.log(`[consulta] Org conectada: ${org.username} (${org.organizationType}, ${org.language}/${org.locale})`);

    for (const obj of objetosAlvo) {
      try {
        console.log(`[consulta] Inspecionando objeto ${obj}...`);
        objetosInfo.push(await consultarObjeto(obj));
      } catch (e) {
        errosObjetos.push(`${obj}: ${e.message}`);
      }
    }

    if (opts.listarCustom) {
      objetosCustom = await listarObjetosCustomizados();
    }
  }

  const idBase = demanda?.id || sanitizarId(opts.objetos.join('-') || 'org-consulta');
  const arquivoSaida = opts.saida
    ? path.resolve(opts.saida)
    : path.join(CONTEXTOS_DIR, `${idBase}.txt`);

  fs.mkdirSync(path.dirname(arquivoSaida), { recursive: true });
  const dossie = montarDossie({ demanda, org, objetosInfo, errosObjetos, objetosCustom });
  fs.writeFileSync(arquivoSaida, dossie, 'utf8');

  console.log(`[consulta] Contexto salvo em: ${arquivoSaida}`);
}

main().catch((e) => {
  console.error(`[consulta] Erro: ${e.message}`);
  process.exit(1);
});
