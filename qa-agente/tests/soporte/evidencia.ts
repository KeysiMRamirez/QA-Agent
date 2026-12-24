import type { Locator, Page, TestInfo } from '@playwright/test';

/** Guarda una captura con nombre fijo en test-results/evidencia. "ocultar" tapa datos personales. */
export async function evidencia(page: Page, info: TestInfo, casoId: string, paso: string, ocultar: Locator[] = []) {
  const archivo = `test-results/evidencia/${casoId}_${paso}_${info.project.name}.png`;
  await page.screenshot({ path: archivo, fullPage: true, mask: ocultar });
  await info.attach(`${casoId} ${paso}`, { path: archivo, contentType: 'image/png' });
  return archivo;
}
