import { expect, type Page } from '@playwright/test';

export async function expectNoOverflowAt125PercentText(page: Page) {
  const textScale = await page.addStyleTag({
    content: 'html { font-size: 125% !important; }',
  });
  try {
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(0);
  } finally {
    await textScale.evaluate((style) => style.remove());
  }
}
