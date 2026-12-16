import { test, expect } from '@playwright/test';
import * as sf from '../../lib/sfapi.js';
import * as ui from '../../lib/lightning.js';

// Gerado a partir de contextos/oficina-os-fluxo.txt (metadados reais da org)
test.describe('App Oficina', () => {
  const criados = [];
  let cliente;
  let carroApoio;

  test.beforeAll(async () => {
    cliente = { nome: sf.nomeTeste('Cliente') };
    cliente.id = await sf.criar('Account', { Name: cliente.nome });
    criados.push(['Account', cliente.id]);

    carroApoio = { placa: sf.nomeTeste('CAR') };
    carroApoio.id = await sf.criar('Carro__c', {
      Name: carroApoio.placa,
      Cliente__c: cliente.id,
      Marca__c: 'Honda',
      Modelo__c: 'Civic',
      Ano__c: 2023,
      Quilometragem__c: 28000,
    });
    criados.push(['Carro__c', carroApoio.id]);
  });

  test.afterAll(async () => {
    for (const [objeto, id] of criados.reverse()) {
      await sf.excluir(objeto, id).catch(() => {});
    }
  });

  test('cadastrar Carro vinculado a Cliente e conferir na API @smoke', async ({ page }) => {
    const placa = sf.nomeTeste('PLT');
    let carroId;

    await test.step('preencher e salvar novo Carro', async () => {
      const modal = await ui.abrirNovo(page, 'Carro__c');
      await ui.preencherTexto(modal, 'Placa', placa);
      await ui.preencherLookup(modal, 'Cliente', cliente.nome);
      await ui.selecionarPicklist(modal, 'Marca', 'Toyota');
      await ui.preencherTexto(modal, 'Modelo', 'Corolla');
      await ui.preencherTexto(modal, 'Ano', '2024');
      await ui.preencherTexto(modal, 'Quilometragem', '35000');
      await ui.salvar(modal);
      carroId = await ui.idDoRegistro(page);
      criados.push(['Carro__c', carroId]);
    });

    await test.step('validar dados gravados via API', async () => {
      const carro = await sf.buscar('Carro__c', carroId, ['Name', 'Cliente__c', 'Marca__c', 'Modelo__c', 'Ano__c', 'Quilometragem__c']);
      expect(carro.Name).toBe(placa);
      expect(carro.Cliente__c).toBe(cliente.id);
      expect(carro.Marca__c).toBe('Toyota');
      expect(carro.Modelo__c).toBe('Corolla');
      expect(carro.Ano__c).toBe(2024);
      expect(carro.Quilometragem__c).toBe(35000);
    });
  });

  test('bloquear Carro com Ano inválido (Validation Rule Ano_Valido)', async ({ page }) => {
    const modal = await ui.abrirNovo(page, 'Carro__c');
    await ui.preencherTexto(modal, 'Placa', sf.nomeTeste('ERR'));
    await ui.selecionarPicklist(modal, 'Marca', 'Fiat');
    await ui.preencherTexto(modal, 'Modelo', 'Uno');
    await ui.preencherTexto(modal, 'Ano', '1900');
    await ui.salvarEsperandoErro(modal, 'Informe um ano válido entre 1950 e 2030.');
  });

  test('abrir Ordem de Serviço, lançar Item da OS e conferir na API @smoke', async ({ page }) => {
    let osId;
    let itemId;

    await test.step('criar Ordem de Serviço pelo Lightning', async () => {
      const modal = await ui.abrirNovo(page, 'Ordem_de_Servico__c');
      await ui.preencherLookup(modal, 'Carro', carroApoio.placa);
      await ui.preencherLookup(modal, 'Cliente', cliente.nome);
      await ui.selecionarPicklist(modal, 'Status', 'Em Execução');
      await ui.selecionarPicklist(modal, 'Tipo de Serviço', 'Revisão');
      await ui.preencherTexto(modal, 'Valor Total', '850');
      await ui.preencherData(modal, 'Data Prevista', ui.hojeMais(7));
      await ui.preencherTexto(modal, 'Descrição do Problema', 'Revisão dos 30.000 km com troca de filtros.');
      await ui.salvar(modal);
      osId = await ui.idDoRegistro(page);
      criados.push(['Ordem_de_Servico__c', osId]);
    });

    await test.step('conferir Ordem de Serviço e criar Item da OS via API', async () => {
      const os = await sf.buscar('Ordem_de_Servico__c', osId, ['Name', 'Carro__c', 'Cliente__c', 'Status__c', 'Tipo_Servico__c', 'Valor_Total__c']);
      expect(os.Name).toMatch(/^OS-\d{4}$/);
      expect(os.Carro__c).toBe(carroApoio.id);
      expect(os.Cliente__c).toBe(cliente.id);
      expect(os.Status__c).toBe('Em Execução');
      expect(os.Tipo_Servico__c).toBe('Revisão');
      expect(os.Valor_Total__c).toBe(850);

      itemId = await sf.criar('Item_OS__c', {
        Name: sf.nomeTeste('Filtro de Óleo'),
        Ordem_de_Servico__c: osId,
        Tipo__c: 'Peça',
        Quantidade__c: 1,
        Valor_Unitario__c: 120,
      });
      criados.push(['Item_OS__c', itemId]);

      const item = await sf.buscar('Item_OS__c', itemId, ['Ordem_de_Servico__c', 'Tipo__c', 'Quantidade__c', 'Valor_Unitario__c']);
      expect(item.Ordem_de_Servico__c).toBe(osId);
      expect(item.Tipo__c).toBe('Peça');
      expect(item.Valor_Unitario__c).toBe(120);
    });
  });

  test('bloquear OS Concluída sem Valor Total (Validation Rule Valor_Obrigatorio_Concluida)', async ({ page }) => {
    const modal = await ui.abrirNovo(page, 'Ordem_de_Servico__c');
    await ui.preencherLookup(modal, 'Carro', carroApoio.placa);
    await ui.selecionarPicklist(modal, 'Status', 'Concluída');
    await ui.selecionarPicklist(modal, 'Tipo de Serviço', 'Freios');
    await ui.salvarEsperandoErro(modal, 'Para concluir a Ordem de Serviço, informe um Valor Total maior que zero.');
  });
});
