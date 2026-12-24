import { defineConfig, devices } from '@playwright/test';
import { config, exigirHost } from './scripts/comun.mjs';

const { portalUrl } = config();
if (!portalUrl) throw new Error('Define portalUrl en config/qa.config.json');
exigirHost(portalUrl);

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  workers: 1, // los flujos crean datos: en paralelo podrían pisarse los datos
  retries: 0, // un reintento automático escondería fallas intermitentes
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/playwright.json' }]],
  use: { baseURL: portalUrl, locale: 'es', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'movil', use: { ...devices['Pixel 7'], channel: 'msedge' } },
  ],
});
