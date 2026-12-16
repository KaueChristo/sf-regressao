/**
 * Apaga os registros de teste que sobraram (nome começando com REG-AUTO).
 * Ordem importa: filhos antes dos pais. Inclua aqui os objetos que seus testes criam.
 */
import { conectar } from '../lib/org.js';
import { consultar, excluir, PREFIXO } from '../lib/sfapi.js';

try { process.loadEnvFile?.(); } catch {}

const CONSULTAS = [
  { objeto: 'Item_OS__c', where: `Name LIKE '${PREFIXO}%' OR Ordem_de_Servico__r.Carro__r.Name LIKE '${PREFIXO}%'` },
  { objeto: 'Ordem_de_Servico__c', where: `Carro__r.Name LIKE '${PREFIXO}%'` },
  { objeto: 'Carro__c', where: `Name LIKE '${PREFIXO}%'` },
  { objeto: 'Opportunity', where: `Name LIKE '${PREFIXO}%'` },
  { objeto: 'Contact', where: `LastName LIKE '${PREFIXO}%'` },
  { objeto: 'Account', where: `Name LIKE '${PREFIXO}%'` },
];

conectar();
let total = 0;
for (const { objeto, where } of CONSULTAS) {
  let registros = [];
  try {
    registros = await consultar(`SELECT Id FROM ${objeto} WHERE ${where} LIMIT 500`);
  } catch {
    continue; // objeto pode não existir em outra org
  }
  for (const { Id } of registros) {
    await excluir(objeto, Id).then(() => total++).catch((e) => console.warn(`[cleanup] ${objeto} ${Id}: ${e.message}`));
  }
}
console.log(`[cleanup] ${total} registro(s) de teste apagado(s)`);
