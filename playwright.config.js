import { defineConfig } from '@playwright/test';

try { process.loadEnvFile?.(); } catch {}

// Cada execução do servidor grava em runs/<id>; localmente, em results/
const out = process.env.RUN_DIR || 'results';
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './tests',
  globalSetup: './scripts/global-setup.js',
  timeout: 90_000,              // Lightning é lento: 90s por teste
  expect: { timeout: 15_000 },
  retries: isCI ? 1 : 0,        // 1 nova tentativa na esteira, para evitar falso negativo
  workers: isCI ? 2 : 1,        // mais que 4 esbarra em limites da org
  reporter: [
    ['list'],
    ['html', { outputFolder: `${out}/html`, open: 'never' }],
    ['junit', { outputFile: `${out}/junit.xml` }],
    ['json', { outputFile: `${out}/results.json` }],
  ],
  outputDir: `${out}/artifacts`,
  use: {
    storageState: '.auth/state.json', // sessão criada no global-setup
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: process.env.SF_LOCALE || 'pt-BR',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
});
