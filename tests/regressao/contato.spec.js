import { test, expect } from '@playwright/test';
import * as sf from '../../lib/sfapi.js';
import * as ui from '../../lib/lightning.js';

// Gerado a partir de contextos/exemplo-contato.txt
const R = {
  sobrenome: ['Sobrenome', 'Last Name'],
  conta: ['Nome da conta', 'Account Name'],
  email: ['Email', 'E-mail'],
  cargo: ['Cargo', 'Title'],
};

test.describe('Contato', () => {
  const criados = [];
  let conta;

  test.beforeAll(async () => {
    conta = { nome: sf.nomeTeste('Conta') };
    conta.id = await sf.criar('Account', { Name: conta.nome });
    criados.push(['Account', conta.id]);
  });

  test.afterAll(async () => {
    for (const [objeto, id] of criados.reverse()) {
      await sf.excluir(objeto, id).catch(() => {});
    }
  });

  test('criar Contato vinculado a Conta e conferir na API', async ({ page }) => {
    const sobrenome = sf.nomeTeste('Contato');
    const email = `reg.${Date.now()}@oficina-teste.example.com`;
    const cargo = 'Gerente de Frota';
    let id;

    await test.step('preencher e salvar Contato', async () => {
      const modal = await ui.abrirNovo(page, 'Contact');
      await ui.preencherTexto(modal, R.sobrenome, sobrenome);
      await ui.preencherLookup(modal, R.conta, conta.nome);
      await ui.preencherTexto(modal, R.email, email);
      await ui.preencherTexto(modal, R.cargo, cargo);
      await ui.salvar(modal);
      id = await ui.idDoRegistro(page);
      criados.push(['Contact', id]);
    });

    await test.step('conferir dados gravados via API', async () => {
      const contato = await sf.buscar('Contact', id, ['LastName', 'AccountId', 'Email', 'Title']);
      expect(contato.LastName).toBe(sobrenome);
      expect(contato.AccountId).toBe(conta.id);
      expect(contato.Email).toBe(email);
      expect(contato.Title).toBe(cargo);
    });
  });
});
