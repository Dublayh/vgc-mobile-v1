// Build to beat: pick targets and a mon to use → build → save → back button.
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 414, height: 896 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text());
});

await page.goto('http://localhost:5173/#teams', { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /build to beat/i }).click();
for (const name of ['Incineroar', 'Whimsicott', 'Kingambit']) {
  await page.getByPlaceholder(/to beat/i).fill(name);
  await page.getByPlaceholder(/to beat/i).press('Enter');
}
// Kecleon has no ladder data: every legal mon must be pickable.
await page.getByRole('button', { name: /choose pok/i }).first().click();
await page.getByPlaceholder(/want on the team/i).fill('Kecleon');
await page.getByPlaceholder(/want on the team/i).press('Enter');
await page.getByRole('button', { name: /choose pok/i }).click();
await page.getByPlaceholder(/leave out/i).fill('Sneasler');
await page.getByPlaceholder(/leave out/i).press('Enter');
const t = Date.now();
await page.getByRole('button', { name: /build teams/i }).click();
await page.getByText('The team', { exact: true }).waitFor({ timeout: 30000 });
console.log(`built in ${Date.now() - t} ms`);
const plans = await page.getByText(/^vs /i).count();
const avoided = await page.locator('section', { hasText: 'Save as team' }).getByText('Sneasler', { exact: true }).count();
const kept = await page.getByText('your pick').count();
await page.screenshot({ path: process.argv[2] ?? 'build.png', fullPage: true });

await page.getByRole('button', { name: /save as team/i }).click();
await page.waitForFunction(() => /^#teams\/[0-9a-f-]{36}$/.test(location.hash));
await page.goBack();
const back = await page.getByText('The team', { exact: true }).waitFor({ timeout: 3000 }).then(() => true, () => false);

console.log('plans:', plans, '· kept:', kept, '· left-out mon on the team:', avoided, '· results still there after back:', back);
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exit(errors.length || plans !== 3 || kept !== 1 || avoided || !back ? 1 : 0);
