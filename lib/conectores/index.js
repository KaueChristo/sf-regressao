/**
 * Registro central multiplataforma de conectores de demanda.
 * Suporta: arquivo local (.txt/.md/.json), Jira, Flosum (org ou package.xml),
 * HTTP/REST genérico (GitHub Issues, Azure DevOps, Linear, ServiceNow, etc.) e texto inline.
 *
 * Para plugar uma nova plataforma, crie um módulo com { nome, aceita(entrada), ler(entrada) }
 * e adicione na lista CONECTORES abaixo.
 */
import * as arquivo from './arquivo.js';
import * as flosum from './flosum.js';
import * as jira from './jira.js';
import * as httpGenerico from './http-generico.js';

// Ordem importa para detecção automática: XML/Flosum antes de arquivo genérico, Jira antes de HTTP genérico.
const CONECTORES = [flosum, arquivo, jira, httpGenerico];

export function listarConectores() {
  return CONECTORES.map((c) => c.nome);
}

export async function lerDemanda({ fonte, entrada }) {
  if (!entrada) {
    return null;
  }

  if (fonte === 'texto') {
    return {
      fonte: 'texto',
      origem: 'inline',
      id: arquivo.sanitizarId(entrada.slice(0, 40)),
      titulo: entrada.split(/\r?\n/)[0].trim(),
      descricao: entrada,
      criterios: [],
      metadados: {},
      bruto: entrada,
    };
  }

  let conector;
  if (fonte && fonte !== 'auto') {
    conector = CONECTORES.find((c) => c.nome === fonte);
    if (!conector) {
      throw new Error(`Conector "${fonte}" não suportado. Disponíveis: ${listarConectores().join(', ')}, texto`);
    }
  } else {
    conector = CONECTORES.find((c) => c.aceita(entrada));
    if (!conector) {
      throw new Error(
        `Não foi possível detectar o tipo de conexão para "${entrada}". Informe --fonte (${listarConectores().join(' | ')} | texto).`
      );
    }
  }

  return await conector.ler(entrada);
}
