import { test, expect } from '@playwright/test';
import * as ui from '../../lib/lightning.js';

test('home do Lightning carrega @smoke', async ({ page }) => {
  await page.goto(ui.urlLightning('/lightning/page/home'));
  await expect(page.locator('.slds-global-header').first()).toBeVisible();
});

test('lista de oportunidades carrega @smoke', async ({ page }) => {
  await page.goto(ui.urlLightning('/lightning/o/Opportunity/list'));
  await ui.aguardar(page);
  const tabelaOuVazio = page
    .getByRole('grid')
    .or(page.getByRole('heading', { name: /Nothing to see here|Nada para ver aqui|No items to display|Nenhum item/i }));
  await expect(tabelaOuVazio.first()).toBeVisible();
});
