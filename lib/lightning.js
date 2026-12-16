/**
 * Helpers para os componentes do Lightning. Escritos uma vez, usados por todos os testes.
 *
 * Regras que deixam os testes estáveis:
 * - Localiza por rótulo/papel (getByLabel, getByRole), nunca por ID gerado.
 * - Espera spinner sumir e usa asserções com espera automática; nada de waitForTimeout.
 * - Rótulo pode ser string ou lista (['Fase', 'Stage']) para funcionar em pt e en.
 */
import { expect } from '@playwright/test';
import { lerOrg } from './org.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const opcoes = (r) => (Array.isArray(r) ? r : [r]).map(esc).join('|');

/** Rótulo exato, aceitando o "*" de campo obrigatório. */
const rotuloExato = (r) => new RegExp(`^\\*?\\s*(${opcoes(r)})$`, 'i');
/** Rótulo no início (combobox costuma incluir o valor atual no nome). */
const rotuloInicio = (r) => new RegExp(`^\\*?\\s*(${opcoes(r)})\\b`, 'i');

const BTN_SALVAR = /^(salvar|save)$/i;
const BTN_FASE_ATUAL = /marcar como (fase|estágio) atual|mark as current stage/i;
const TOAST_OK = '.slds-notify_toast.slds-theme_success, .forceToastMessage.slds-theme--success';
const ERROS = '.slds-notify_toast.slds-theme_error, records-record-edit-error, .forceFormPageError, .slds-has-error .slds-form-element__help';

export function urlLightning(caminho) {
  return lerOrg().lightningUrl + caminho;
}

/** Espera todos os spinners visíveis sumirem. */
export async function aguardar(page) {
  await expect(page.locator('lightning-spinner:visible, .slds-spinner_container:visible')).toHaveCount(0, { timeout: 30_000 });
}

/** Abre o formulário de novo registro e devolve o modal. */
export async function abrirNovo(page, objeto, { tipoRegistro } = {}) {
  await page.goto(urlLightning(`/lightning/o/${objeto}/new`));
  const modal = page.getByRole('dialog').last();
  await expect(modal).toBeVisible();
  if (tipoRegistro) {
    // Orgs com tipos de registro mostram uma tela de escolha antes do formulário
    await modal.getByLabel(tipoRegistro, { exact: true }).check();
    await modal.getByRole('button', { name: /^(avançar|próximo|next)$/i }).click();
  }
  await aguardar(page);
  return modal;
}

export async function abrirRegistro(page, objeto, id) {
  await page.goto(urlLightning(`/lightning/r/${objeto}/${id}/view`));
  await aguardar(page);
}

export async function preencherTexto(escopo, rotulo, valor) {
  await escopo.getByLabel(rotuloExato(rotulo)).first().fill(String(valor));
}

/** Data no formato da localidade do usuário de teste (SF_LOCALE, padrão pt-BR). */
export async function preencherData(escopo, rotulo, data) {
  const texto = data.toLocaleDateString(process.env.SF_LOCALE || 'pt-BR');
  await escopo.getByLabel(rotuloExato(rotulo)).first().fill(texto);
}

export function hojeMais(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d;
}

/** Lista de opções (lightning-combobox): clica e escolhe pelo texto exato (retentando se o dropdown fechar no re-render). */
export async function selecionarPicklist(escopo, rotulo, valor) {
  const combo = escopo.getByRole('combobox', { name: rotuloInicio(rotulo) }).first();
  const opcao = escopo.page().getByRole('option', { name: valor, exact: true }).filter({ visible: true }).first();
  await expect(async () => {
    await combo.click({ timeout: 3_000 });
    await expect(opcao).toBeVisible({ timeout: 3_000 });
    await opcao.click({ timeout: 3_000 });
  }).toPass({ intervals: [500, 1_000], timeout: 20_000 });
}

/** Campo de pesquisa (lookup): digita, espera os resultados (retentando se o índice de busca ainda estiver atualizando) e escolhe o registro. */
export async function preencherLookup(escopo, rotulo, valor) {
  const campo = escopo.getByRole('combobox', { name: rotuloInicio(rotulo) }).first();
  const opcao = escopo.page().getByRole('option')
    .filter({ visible: true })
    .filter({ hasText: valor })
    .filter({ hasNotText: /mostrar (todos os|mais) resultados|show (all|more) results/i })
    .first();

  await expect(async () => {
    await campo.click();
    await campo.fill('');
    await campo.fill(valor);
    await expect(opcao).toBeVisible({ timeout: 3_000 });
    await opcao.click({ timeout: 3_000 });
  }).toPass({ intervals: [1_000, 2_000, 3_000], timeout: 30_000 });
}

/** Espera o toast verde. Se aparecer erro, falha mostrando a mensagem da tela. */
export async function esperarSucesso(page) {
  const ok = page.locator(TOAST_OK).first();
  const erro = page.locator(ERROS).filter({ visible: true }).first();
  await expect(ok.or(erro)).toBeVisible({ timeout: 30_000 });
  if (await erro.isVisible()) {
    throw new Error(`Salesforce retornou erro: ${(await erro.innerText()).trim()}`);
  }
  return (await ok.innerText()).trim();
}

export async function salvar(escopo) {
  await escopo.getByRole('button', { name: BTN_SALVAR }).click();
  await esperarSucesso(escopo.page());
}

/** Tenta salvar esperando bloqueio (Validation Rule ou campo obrigatório) com o texto informado. */
export async function salvarEsperandoErro(escopo, trechoEsperado) {
  await escopo.getByRole('button', { name: BTN_SALVAR }).click();
  const erros = escopo.page().locator(ERROS).filter({ visible: true });
  await expect(erros.first()).toBeVisible({ timeout: 20_000 });
  if (trechoEsperado) {
    await expect(erros.filter({ hasText: trechoEsperado }).first()).toBeVisible({ timeout: 10_000 });
  }
}

/** Lê o ID do registro na URL depois de salvar (/lightning/r/[Objeto/]<id>/view). */
export async function idDoRegistro(page) {
  const padrao = /\/lightning\/r\/(?:[^/]+\/)?([a-zA-Z0-9]{15,18})\/view/;
  await expect(page).toHaveURL(padrao, { timeout: 30_000 });
  return page.url().match(padrao)[1];
}

/**
 * Avança a fase pelo Path (a barra de fases no topo do registro).
 * Fases fechadas (Fechado/ganho) abrem um modal próprio: trate no teste.
 */
export async function mudarFase(page, fase) {
  // Fecha toast anterior (ex.: registro recém-criado) para não confundir esperarSucesso
  for (const fechar of await page.locator(`${TOAST_OK} button`).all()) {
    if (await fechar.isVisible()) await fechar.click().catch(() => {});
  }
  await expect(page.locator(TOAST_OK)).toHaveCount(0, { timeout: 10_000 }).catch(() => {});
  await page.locator(`.slds-path__item a[title="${fase}"]`).first().click();
  await page.getByRole('button', { name: BTN_FASE_ATUAL }).click();
  await esperarSucesso(page);
  await expect(page.locator(`.slds-path__item.slds-is-current a[title="${fase}"]`).first()).toBeVisible({ timeout: 15_000 });
}
