import assert from 'node:assert/strict';
import type { BrowserContext, Page } from 'playwright';
import type { DashboardSnapshot } from '../src/dashboard-types.js';
import type { SalesRoad } from '../src/sales-target.js';

/** Invented targets and sales, long enough to fill every line of the panel. */
const finished = [1_003_500, 998_000, 1_204_000, 1_150_000, 1_300_500, 1_262_000, 1_310_000, 1_295_000, 1_333_000, 1_410_000, 1_388_000, 310_000];
const road: SalesRoad = { mode: 'live', status: 'ready', year: 2031, today: '2031-12-18', through: '2031-12-17', averageOrder: 48,
  targets: [1_000_000, 1_000_000, 1_200_000, 1_200_000, 1_300_000, 1_300_000, 1_300_000, 1_300_000, 1_350_000, 1_400_000, 1_600_000, 1_650_000],
  finished, soFar: finished.map((value, month) => month === 11 ? value + 12_345 : value) };

async function open(page: Page, fixture: DashboardSnapshot): Promise<void> {
  await page.unrouteAll({ behavior: 'wait' });
  await page.route('**/api/dashboard', route => route.fulfill({ json: fixture }));
  await page.route('**/api/events', route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 600000\nevent: dashboard\ndata: ${JSON.stringify(fixture)}\n\n` }));
  await page.goto('/'); await page.locator('html[data-dashboard-ready=true]').waitFor();
}

export async function checkSalesRoad(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  try {
    const fixture = await (await context.request.get('/api/dashboard')).json() as DashboardSnapshot;
    assert.equal(fixture.road?.mode, 'sample');
    const panel = page.locator('#sales-road');
    for (const width of [360, 390, 900, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, fixture);
      await page.locator('#sales-road .sample-label').waitFor();
      await open(page, { ...fixture, road });
      await page.locator('#sales-road [data-mode=live]').waitFor();
      assert.equal(await panel.locator('.sample-label').count(), 0);
      assert.match(await panel.innerText(), /Road to £15.6M\s+△ Behind/);
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        clipped: Array.from(document.querySelectorAll<HTMLElement>('#sales-road .road, #sales-road .road-big, .hero-hello')).some(element => element.scrollWidth > element.clientWidth + 1),
        need: document.querySelector('#sales-road .road-need')!.getBoundingClientRect().height,
        sentence: document.querySelector('#sales-road .road-need>span')!.getBoundingClientRect().height,
        top: document.querySelector('.hero-grid')!.getBoundingClientRect().top + scrollY,
        chart: document.querySelector('#hourly-orders')!.parentElement!.id,
      }));
      assert.equal(layout.overflow, false, `${width}px page overflow`); assert.equal(layout.clipped, false, `${width}px panel text is cut`);
      assert.equal(layout.need, 18); assert.equal(layout.sentence, 18, `${width}px: the needs line stays on one row`);
      assert.equal(layout.chart, width <= 760 ? 'hourly-below' : '', 'Orders by hour sits under the tiles on a phone only');
      // Home's own fold budgets, held by the longest figures the panel can carry.
      if (width === 390 || width === 1280) assert.ok(layout.top <= (width === 390 ? 500 : 410), `${width}px hero-grid top ${layout.top}`);
      const before = await panel.innerText();
      await page.locator('#market [data-market=us]').click(); await page.locator('#period [data-period="7d"]').click();
      assert.equal(await panel.innerText(), before, 'The year ignores the market and period switches');
      await page.locator('#sales-road button').focus(); await page.keyboard.press('Enter');
      const sheet = page.locator('#sheet');
      assert.equal(await sheet.isVisible(), true); assert.equal(await page.locator('#sh-title').innerText(), 'Road to £15.6M');
      assert.equal(await sheet.locator('.road-table tbody tr').count(), 12);
      assert.equal(await sheet.locator('.sheet').evaluate(element => element.scrollWidth <= element.clientWidth), true);
      await page.keyboard.press('Escape');
      assert.equal(await sheet.isVisible(), false);
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('#sales-road')), true, 'Closing returns to the panel');
    }
    await page.setViewportSize({ width: 700, height: 900 });
    await page.locator('#hourly-below #hourly-orders .hourly-plot').waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('.greet #hourly-orders .hourly-plot').waitFor();
    await page.waitForFunction(() => { const host = document.querySelector('#hourly-orders')!; return Number(host.querySelector('.hourly-plot svg')?.getAttribute('viewBox')?.split(' ')[2]) === host.clientWidth; });

    await open(page, { ...fixture, road: { ...road, status: 'unset' } });
    await page.locator('#sales-road a[href="/settings"]').waitFor();
    assert.equal(await panel.locator('button').count(), 0);
    await page.unrouteAll({ behavior: 'wait' });

    await page.goto('/settings');
    const january = page.locator('[data-setting-path="salesTargets.0"]'), total = page.locator('[data-sales-target-total]');
    const original = await january.inputValue();
    await january.fill('1234.5');
    assert.equal(await total.innerText(), 'Year total: £1,234.50');
    const save = async () => { const saved = page.waitForResponse(response => response.url().endsWith('/api/settings') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Save settings', exact: true }).click(); assert.equal((await saved).status(), 200); };
    await save(); await page.reload();
    assert.equal(await january.inputValue(), '1234.5'); assert.equal(await total.innerText(), 'Year total: £1,234.50');
    await january.fill(original); await save();
    console.log('Sales target checks passed: four widths, fold budgets with long figures, switches, sheet and focus, phone chart move and saved targets.');
  } finally { await page.close(); }
}
