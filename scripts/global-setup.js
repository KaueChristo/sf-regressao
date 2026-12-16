/**
 * Roda UMA vez antes da suíte:
 * 1. Confere que a org é sandbox e grava o token (lib/org.js)
 * 2. Gera uma URL de entrada direta com `sf org open --url-only` (sem login nem MFA)
 * 3. Abre o navegador, entra no Lightning e salva a sessão em .auth/state.json
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import { conectar, sf, ORG_FILE } from '../lib/org.js';

export default async function globalSetup() {
  const org = conectar();
  console.log(`[setup] Org: ${org.username} (sandbox ok)`);

  const { url } = sf(['org', 'open', '--url-only', '--path', '/lightning/page/home']);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForURL(/\/lightning\//, { timeout: 60_000 });
    await page.locator('.slds-global-header').first().waitFor({ timeout: 60_000 });
  } catch (e) {
    await page.screenshot({ path: '.auth/falha-login.png' }).catch(() => {});
    throw new Error(`[setup] Não foi possível entrar no Lightning. Veja .auth/falha-login.png\n${e.message}`);
  }

  org.lightningUrl = new URL(page.url()).origin; // ex.: https://empresa--qa.sandbox.lightning.force.com
  fs.writeFileSync(ORG_FILE, JSON.stringify(org, null, 2));
  await page.context().storageState({ path: '.auth/state.json' });
  await browser.close();
  console.log(`[setup] Sessão salva (${org.lightningUrl})`);
}
