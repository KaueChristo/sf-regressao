import { test, expect } from '@playwright/test';
import * as sf from '../../lib/sfapi.js';
import * as ui from '../../lib/lightning.js';

// Rótulos da tela em pt e en. Ajuste ao que aparece na org de vocês.
const R = {
  nome: ['Nome da oportunidade', 'Opportunity Name'],
  conta: ['Nome da conta', 'Account Name'],
  fase: ['Fase', 'Stage'],
  fechamento: ['Data de fechamento', 'Close Date'],
};
// Valores de fase como aparecem na tela (dependem do idioma do usuário de teste)
const PT = (process.env.SF_LANG || 'pt') === 'pt';
const FASE_INICIAL = PT ? 'Prospecção' : 'Prospecting';
const FASE_SEGUINTE = PT ? 'Qualificação' : 'Qualification';

test.describe('Oportunidade', () => {
  const criados = []; // [objeto, id] para apagar no fim
  let conta;

  test.beforeAll(async () => {
    // Massa de apoio pela API: rápido e não depende da tela de Conta
    conta = { nome: sf.nomeTeste('Conta') };
    conta.id = await sf.criar('Account', { Name: conta.nome });
    criados.push(['Account', conta.id]);
  });

  test.afterAll(async () => {
    for (const [objeto, id] of criados.reverse()) await sf.excluir(objeto, id).catch(() => {});
  });

  test('criar oportunidade e avançar fase @smoke', async ({ page }) => {
    const nome = sf.nomeTeste('Opp');
    let id;

    await test.step('preencher e salvar', async () => {
      const modal = await ui.abrirNovo(page, 'Opportunity');
      await ui.preencherTexto(modal, R.nome, nome);
      await ui.preencherLookup(modal, R.conta, conta.nome);
      await ui.selecionarPicklist(modal, R.fase, FASE_INICIAL);
      await ui.preencherData(modal, R.fechamento, ui.hojeMais(30));
      await ui.salvar(modal);
      id = await ui.idDoRegistro(page);
      criados.push(['Opportunity', id]);
    });

    await test.step('conferir o que foi gravado (pela API)', async () => {
      const opp = await sf.buscar('Opportunity', id, ['Name', 'AccountId', 'StageName']);
      expect(opp.Name).toBe(nome);
      expect(opp.AccountId).toBe(conta.id);
      expect(opp.StageName).toBe('Prospecting'); // valor de API não muda com o idioma
    });

    await test.step('avançar fase pelo Path', async () => {
      await ui.aguardar(page);
      await ui.mudarFase(page, FASE_SEGUINTE);
      const opp = await sf.buscar('Opportunity', id, ['StageName']);
      expect(opp.StageName).toBe('Qualification');
    });
  });
});
