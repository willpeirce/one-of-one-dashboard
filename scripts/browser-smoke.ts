import { checkAsk } from './browser-ask.js';
import { checkStockPlanner } from './browser-stock.js';
import { checkMetaAttribution } from './browser-meta-attribution.js';
import { checkHourly } from './browser-hourly.js';
import { checkSalesRoad } from './browser-sales-road.js';
import {checkAdSets} from './browser-adsets.js';
import { checkScorecard } from './browser-scorecard.js';
import { checkHandoverBase } from './browser-handover-base.js';
import { checkHandoverGorgias } from './browser-handover-gorgias.js';
import { checkWaitingOn } from './browser-waiting-on.js';
import { checkIssues } from './browser-issues.js';
import { checkMorningHandover } from './morning-handover-browser-check.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { addDays, rangeLabel } from '../src/hero-range.js';
import type { Detail, DashboardSnapshot as FullDashboardSnapshot } from '../src/dashboard-types.js';
import { formatMetricNumber, formatPounds } from '../src/money.js';
import { applySpend } from '../src/ad-spend/metrics.js';
import { afterTaxMetric } from '../src/after-tax.js';
import type { SpendFacts } from '../src/ad-spend/store.js';
import { defaultSettings, type SettingsSnapshot } from '../src/settings.js';
import { calculateSeriesPace, paceDate, paceNumber } from '../src/series-pace/model.js';
import type { SeriesPaceMarketView } from '../src/series-pace/presentation.js';
import { checkHomeCompact } from './home-compact-browser-check.js';
import { checkKits } from './browser-kits.js';
import { checkKitsPage } from './browser-kits-page.js';
import { checkHomeChapters, checkFulfilmentChapter } from './chapter-browser-check.js';
import { checkDrops } from './browser-drops.js';
import { checkMarketHero, installMarketUpdateHook } from './browser-market.js';
import { checkGrossHistoryProgress } from './browser-gross-history.js';
import { metricSign } from '../src/metric-sign.js';
import { checkCreatives } from './browser-creatives.js';
import { checkCreativeLazyAds } from './browser-creatives-lazy.js';
import { checkCreativeSettings } from './browser-creative-settings.js';
import { checkActorSettings } from './browser-actor-settings.js';
import { checkGoogleWidgets } from './browser-google.js';
import { checkMailchimpWidgets } from './browser-mailchimp.js';
import { checkInboundSettings } from './browser-inbound-settings.js';
import { checkTicker } from './ticker-browser-check.js';
import { checkMorning } from './morning-browser-check.js';
import { checkGoogleJunk } from './browser-google-junk.js';
import { checkHQ } from './browser-hq.js';
import { checkPush } from './browser-push.js';

let step = 'read test configuration';

const periods = ['today', 'yday', '7d', '30d'] as const;
const viewports = [{ width: 390, height: 844 }, { width: 1280, height: 960 }];
type Period = typeof periods[number];
interface HeroMetric {
  n?: number;
  unavailable?: boolean;
  unavailableLabel?: string;
  t?: string;
  pre?: string;
  suf?: string;
  dp?: number;
  ss?: string;
  s?: string;
  d?: Detail;
  mode?: 'sample' | 'live';
}
interface HeroPeriod {
  from: string;
  to: string;
  short: string;
  spark: number[];
  eyebrow: string;
  [key: string]: HeroMetric | string | number[];
}
interface DashboardSnapshot {
  hero: Record<Period, HeroPeriod>;
  bounds: { min: string; max: string; today: string };
  shopify?: { checks: Array<{ id: string; status: string }> };
}

// Legacy detail checks intentionally open the sample collection before exercising its dials.
// The compact Home budget fixture uses a separate page with the default closed collections.
async function showSampleDials(page: Page): Promise<void> {
  await page.locator('#dials details.sample-dials').evaluateAll(rows => rows.forEach(row => { (row as HTMLDetailsElement).open = true; }));
}

async function showAccountMenu(page: Page): Promise<void> {
  const menu = page.locator('#account-menu');
  if (await menu.count() && await menu.getAttribute('open') === null) await page.locator('#account-menu > summary').click();
}

async function hideAccountMenu(page: Page): Promise<void> {
  const menu = page.locator('#account-menu');
  if (await menu.count() && await menu.getAttribute('open') !== null) await page.locator('#account-menu > summary').click();
}

async function dashboardSnapshot(context: BrowserContext): Promise<DashboardSnapshot> {
  const response = await context.request.get('/api/dashboard');
  assert.equal(response.status(), 200);
  return await response.json() as DashboardSnapshot;
}

// Legacy scenarios edit the compatibility All fields; keep its carried view identical.
function withAllMarketFixture<T>(fixture: T): T {
  for (const hero of Object.values((fixture as unknown as FullDashboardSnapshot).hero)) {
    if (hero.markets) {
      const all = { ...hero };
      delete all.markets;
      hero.markets.all = all;
    }
  }
  return fixture;
}

async function assertHeroModel(page: Page, metrics: HeroPeriod): Promise<void> {
  const expected: Record<string, string> = {};
  for (const key of ['net', 'orders', 'aov', 'cac', 'cr', 'spend', 'roas', 'margin', 'contribution', 'profit', 'afterTax', 'ukcpo', 'uscpo']) {
    const metric = metrics[key];
    assert.ok(metric && typeof metric !== 'string' && !Array.isArray(metric));
    if (typeof metric.n === 'number') {
      expected[key] = metric.unavailable ? metric.unavailableLabel ?? 'No data' : formatMetricNumber(metric.n, metric);
    } else {
      assert.equal(typeof metric.t, 'string');
      expected[key] = metric.t!;
    }
  }
  await page.waitForFunction((values) => Object.entries(values).every(([key, value]) => {
    const tile = document.querySelector(`[data-k="${key}"]`);
    const actual = tile?.querySelector('.sv, .well svg text')?.textContent;
    return actual?.trim() === value;
  }), expected);
  assert.equal(await page.locator('#eyebrow').textContent(), metrics.eyebrow);
  for (const key of ['t0267', 't0270']) assert.ok((await page.locator(`[data-sample-text="${key}"]`).textContent())?.startsWith(`${rangeLabel(metrics.from, metrics.to)} · Shopify `));
  for (const key of Object.keys(expected)) {
    assert.equal(await page.locator(`[data-k="${key}"]`).count(), 1);
  }
  const margin = metrics.margin as HeroMetric, profit = metrics.profit as HeroMetric, net = metrics.net as HeroMetric;
  if (!margin.unavailable) assert.equal(profit.unavailable, false, 'A measured margin requires a measured profit numerator');
  assert.equal(profit.ss, margin.ss);
  if (!margin.unavailable && net.n && typeof margin.n === 'number' && typeof profit.n === 'number') {
    assert.ok(Math.abs(profit.n - net.n * margin.n / 100) < 1e-8, 'Profit must equal the margin numerator in every preset and picked range');
  }
  assert.equal(await page.locator('#hero [data-k="profit"] .spark').count(), 0);
  const bars = await page.locator('#hero .spark svg rect').evaluateAll((elements) => elements.map((element) => ({
    width: Number(element.getAttribute('width')), height: Number(element.getAttribute('height')),
  })));
  assert.equal(bars.length, metrics.spark.length);
  assert.ok(bars.every((bar) => bar.width > 0 && bar.height > 0), 'Every date-range spark bar must remain visible');
  const high = Math.max(1, ...metrics.spark);
  for (const [index, bar] of bars.entries()) assert.ok(Math.abs(bar.height - Math.max(3, 34 * metrics.spark[index]! / high)) <= 0.011);
}

async function assertHeroLayout(page: Page): Promise<void> {
  const tiles = await page.locator('#hero .hero-grid > .tile[data-k], #hero .profit-pair > button').evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return { key: element.getAttribute('data-k'), x: box.left, y: box.top, right: box.right, bottom: box.bottom };
  }));
  assert.equal(tiles.length, 11, 'Eight hero cards, the Contribution/Net profit pair and After tax');
  assert.equal(tiles[8]!.key, 'contribution');
  assert.equal(tiles[9]!.key, 'profit');
  // After tax is the bottom line: a full-width row under the pair, never a lone half-width card.
  const [contribution, profit, afterTax] = tiles.slice(8);
  assert.equal(afterTax!.key, 'afterTax');
  assert.ok(afterTax!.y >= Math.max(contribution!.bottom, profit!.bottom), 'After tax sits below Contribution and Net profit');
  assert.ok(Math.abs(afterTax!.x - contribution!.x) <= 1 && Math.abs(afterTax!.right - profit!.right) <= 1, 'After tax spans the pair');
  const columns = await page.locator('#hero .hero-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  assert.equal(columns, page.viewportSize()!.width <= 760 ? 2 : 4);
  assert.equal(await page.locator('#hero [data-k="profit"]').isVisible(), true, 'Net profit remains visible with its own sheet');
  for (const tile of tiles.filter(tile => tile.key !== 'afterTax')) {
    const row = tiles.filter(other => other.y <= tile.y + 1 && other.bottom > tile.y + 1);
    assert.ok(row.length >= 2, `Hero ${tile.key} must not sit alone on a row`);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

async function checkGreetingRollover(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  try {
    // At 10:59 UTC this invented BST date is 11:59 in London.
    await page.clock.install({ time: new Date('2026-10-09T10:58:59Z') });
    await page.clock.pauseAt(new Date('2026-10-09T10:59:00Z'));
    await page.goto('/');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    assert.equal(await page.locator('#greeting').innerText(), 'Morning, Will.');
    await page.clock.runFor(60_000);
    assert.equal(await page.locator('#greeting').innerText(), 'Afternoon, Will.');
  } finally { await page.close(); }
}

async function simulateTopInset(page: Page, pixels: number): Promise<void> {
  // Replace env() in the served CSS, including sticky top, so the test catches an
  // offset header that fails to reserve its inset in the document's flow.
  await page.route('**/assets/*.css', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/env\(\s*safe-area-inset-top\s*,\s*0px\s*\)/g, `${pixels}px`);
    await route.fulfill({ response, body });
  });
}

async function checkSafeAreaNavigation(context: BrowserContext): Promise<void> {
  const scope = step;
  for (const inset of [0, 47]) {
    const page = await context.newPage();
    try {
      if (inset) await simulateTopInset(page, inset);
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        for (const path of ['/', '/settings', '/sources', '/audit', '/fulfilment']) {
          step = `${scope}: ${path} at ${viewport.width}px with ${inset}px top inset`;
          await page.goto(path);
          if (path === '/') await page.locator('html[data-dashboard-ready="true"]').waitFor();
          await page.evaluate(() => window.scrollTo(0, 0));
          assert.match(await page.locator('meta[name="viewport"]').getAttribute('content') ?? '', /viewport-fit=cover/);
          const layout = await page.evaluate((home) => {
            const header = document.querySelector<HTMLElement>('header.top');
            const nav = header?.querySelector<HTMLElement>('.hin');
            const first = document.querySelector<HTMLElement>(home ? '#period' : 'main h1');
            if (!header || !nav || !first) throw new Error('Signed-in navigation layout missing');
            const style = getComputedStyle(header);
            return { top: header.getBoundingClientRect().top, bottom: header.getBoundingClientRect().bottom,
              navTop: nav.getBoundingClientRect().top, firstTop: first.getBoundingClientRect().top,
              sticky: style.position, stickyTop: style.top, paddingTop: parseFloat(style.paddingTop),
              sideways: document.documentElement.scrollWidth > innerWidth, scroll: window.scrollY };
          }, path === '/');
          assert.equal(layout.scroll, 0);
          assert.equal(layout.sticky, 'sticky');
          assert.equal(layout.stickyTop, '0px');
          assert.equal(layout.top, 0, 'The bar must fill the status-bar strip from the top of the viewport');
          assert.equal(layout.paddingTop, inset);
          assert.ok(layout.navTop >= inset, 'Navigation content must sit below the status-bar strip');
          assert.ok(layout.firstTop >= layout.bottom - 0.5, 'Main content must start below the sticky bar at scroll zero');
          assert.equal(layout.sideways, false);
          if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({
            path: `${process.env.PULSE_SCREENSHOT_DIR}/nav-${path.slice(1) || 'home'}-${viewport.width}-inset-${inset}.png`,
          });
        }
      }
    } finally { await page.close(); }
  }
}

async function checkNegativeProfit(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  try {
    const fixture = await dashboardSnapshot(context);
    for (const period of periods) {
      const profit = fixture.hero[period].profit as HeroMetric;
      profit.n = -10;
      profit.unavailable = false;
      profit.pre = '£';
      profit.dp = 2;
      profit.d = { ...profit.d!, extra: [...(profit.d?.extra?.filter(([label]) => label !== 'Net profit') ?? []), ['Net profit', formatPounds(-10)]] };
      (fixture.hero[period] as Record<string, unknown>).afterTax = afterTaxMetric(profit as never, 25);
      const contribution = fixture.hero[period].contribution as HeroMetric;
      contribution.n = -5;
      contribution.unavailable = false;
      contribution.ss = 'Unknown percentage of net sales\nEstimate';
      contribution.d!.extra = contribution.d!.extra!.map(([label, value]) => [label, label === 'Contribution' ? '-£5.00' : label === 'Contribution an order' ? 'Unknown' : value]);
    }
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: withAllMarketFixture(fixture) }));
    await page.route('**/api/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(withAllMarketFixture(fixture))}\n\n` }));
    await page.goto('/');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const profit = page.locator('#hero [data-k="profit"]');
      assert.equal(await profit.locator('.sv').innerText(), '-£10.00');
      assert.equal(await profit.getAttribute('data-sign'), 'negative');
      assert.match(await profit.evaluate(el => getComputedStyle(el).backgroundImage), /255, 96, 115, 0.18/);
      assert.equal(await page.getByRole('button', { name: /Net profit.*-£10\.00/ }).count(), 1);
      await profit.click();
      assert.equal(await page.locator('#sh-extra dd').last().innerText(), '-£10.00');
      assert.doesNotMatch(await page.locator('#sh-extra').innerText(), /£-/);
      await page.locator('#sh-x').click();
      const contribution = page.locator('#hero [data-k="contribution"]');
      assert.equal(await contribution.locator('.sv').innerText(), '-£5.00');
      assert.equal(await contribution.getAttribute('data-sign'), 'negative');
      assert.match(await contribution.locator('.ss').innerText(), /^Unknown percentage of net sales/);
      assert.equal(await contribution.getAttribute('data-state'), 'est');
      await contribution.click();
      assert.equal(await page.locator('#sh-title').innerText(), 'Contribution');
      assert.equal(await page.locator('#sh-extra dt:text-is("Contribution") + dd').innerText(), '-£5.00');
      assert.equal(await page.locator('#sh-extra dd').last().innerText(), 'Unknown');
      await page.locator('#sh-x').click();
      // A loss pays no corporation tax: After tax shows the same loss, with its own sheet.
      const afterTax = page.locator('#hero [data-k="afterTax"]');
      assert.equal(await afterTax.locator('.sv').innerText(), '-£10.00');
      assert.equal(await afterTax.getAttribute('data-sign'), 'negative');
      assert.match(await afterTax.locator('.ss').innerText(), /^No tax on a loss/);
      await afterTax.click();
      assert.equal(await page.locator('#sh-title').innerText(), 'After tax');
      assert.equal(await page.locator('#sh-extra dt:text-is("Corporation tax at 25%") + dd').innerText(), 'None on a loss');
      assert.equal(await page.locator('#sh-extra dd').last().innerText(), '-£10.00');
      await page.locator('#sh-x').click();
    }
  } finally { await page.close(); }
}

async function checkGroupedDisplay(context: BrowserContext): Promise<void> {
  const scope = step;
  const page = await context.newPage();
  try {
    const response = await context.request.get('/api/dashboard');
    assert.equal(response.status(), 200);
    const fixture = await response.json() as FullDashboardSnapshot;
    for (const period of periods) {
      Object.assign(fixture.hero[period].net, { n: 1234567.89, unavailable: false, pre: '£', dp: 2 });
      Object.assign(fixture.hero[period].orders, { n: 1560, unavailable: false, dp: 0 });
    }
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: withAllMarketFixture(fixture) }));
    await page.route('**/api/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(withAllMarketFixture(fixture))}\n\n` }));
    const cases = [
      { meta: { live: true, status: 'live', fetchedAt: '2026-09-30T11:00:00Z' },
        google: { live: true, status: 'stale · last fetched 09:00', fetchedAt: '2026-09-30T08:00:00Z' }, labels: ['Live', 'Stale'] },
      { meta: { live: true, status: 'source unavailable', fetchedAt: '2026-09-30T08:00:00Z' },
        google: { live: false, status: 'waiting for keys', fetchedAt: null }, labels: ['Unavailable', 'Waiting for keys'] },
      { meta: { live: true, status: 'first sync pending', fetchedAt: null },
        google: { live: true, status: 'live', fetchedAt: '2026-09-30T11:00:00Z' }, labels: ['No data yet', 'Live'] },
    ];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const [index, sample] of cases.entries()) {
        step = `${scope}: grouped figures and radar ${sample.labels.join('/')} at ${viewport.width}px`;
        fixture.adSources = [{ source: 'meta', ...sample.meta }, { source: 'google-ads', ...sample.google }];
        await page.goto('/');
        await page.locator('html[data-dashboard-ready="true"]').waitFor();
        const money = page.locator('#hero [data-k="net"]');
        assert.equal(await money.locator('.sv').innerText(), '£1,234,567.89');
        assert.equal(await page.locator('#hero [data-k="orders"] .sv').innerText(), '1,560');
        const fits = await money.evaluate(element => {
          const figure = element.querySelector('.sv')!;
          const range = document.createRange();range.selectNodeContents(figure);
          const text = range.getBoundingClientRect(), box = element.getBoundingClientRect();
          return text.left >= box.left && text.right <= box.right && text.bottom <= box.bottom;
        });
        assert.equal(fits, true, 'The full grouped decimal figure must fit inside the phone tile');
        assert.equal(await page.locator('#radar').count(), 0);
        const drops = await page.locator('#drops').innerText();
        if (index === 0) assert.match(drops, /Google/);
        if (index === 1) assert.match(drops, /Meta/);
        if (index === 2) assert.doesNotMatch(drops, /Meta|Google/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/grouped-money-radar-${viewport.width}-${index}.png` });
      }
    }
  } finally { await page.close(); }
}

async function checkReviews(context: BrowserContext): Promise<void> {
  const scope = step;
  const page = await context.newPage();
  try {
    const response = await context.request.get('/api/dashboard');
    assert.equal(response.status(), 200);
    const fixture = await response.json() as FullDashboardSnapshot;
    assert.ok(fixture.reviews);
    const sample = structuredClone(fixture.reviews);
    const ranked = [...sample.rows].sort((a, b) => Number(b.rating <= 3) - Number(a.rating <= 3) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
    assert.equal(sample.mode, 'sample');
    assert.equal(sample.rows.length, 3);
    assert.equal(sample.publishEnabled, false);
    assert.ok(sample.rows[0]!.rating <= 3, 'Low-star reviews come before newer high-star reviews');
    assert.ok(sample.rows.slice(1).every(review => review.rating > 3));
    assert.ok(sample.rows.every(review => !review.published && !review.hidden));
    assert.doesNotMatch(JSON.stringify(sample.rows), /"reviewer"|"email"\s*:|"ip_address"|"name"\s*:/i);
    assert.equal(sample.rows.at(-1)!.flagged,true);
    assert.equal(sample.rows.at(-1)!.source,'email');
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: withAllMarketFixture(fixture) }));
    await page.route('**/api/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(withAllMarketFixture(fixture))}\n\n` }));
    for (const viewport of viewports) {
      step = `${scope}: sample review panel and greeting at ${viewport.width}px`;
      fixture.reviews = structuredClone(sample);
      // Invented, explicitly excluded identity metadata must never reach the UI.
      Object.assign(fixture.reviews.rows[0]!, { reviewer: { name: 'Invented browser private reviewer', email: 'invented-browser-private@example.invalid' } });
      await page.setViewportSize(viewport);
      await page.goto('/');
      await page.locator('html[data-dashboard-ready="true"]').waitFor();
      const rows = page.locator('#reviews .rv[data-review-id]');
      assert.equal(await rows.count(), 3);
      assert.deepEqual(await rows.evaluateAll(elements => elements.map(element => element.getAttribute('data-review-id'))), ranked.map(review => review.id));
      assert.match(await page.locator('#hero .review-flag').innerText(), /3.*sample.*reviews/is);
      assert.equal(await page.locator('#hero .review-flag').getAttribute('aria-label'), '3 sample reviews, 1 needs reading first');
      assert.match(await page.locator('#reviews').innerText(), /sample/i);
      assert.doesNotMatch(await page.locator('#reviews').innerText(), /Flagged by Judge.me|Email request|Verified buyer|photos?/);
      const drops = await page.locator('#drops').innerText();
      await page.locator('#hero .review-flag').click();
      await page.locator('#reviews').scrollIntoViewIfNeeded();
      assert.equal(await rows.first().isVisible(), true);
      assert.match(await rows.first().innerText(), /Read first/i);
      assert.equal(await page.locator('#reviews [data-unbuilt]').count(), 0);
      assert.doesNotMatch(await page.locator('#reviews').innerHTML(), /Invented browser private reviewer|invented-browser-private@example\.invalid/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/reviews-panel-${viewport.width}.png` });
      for (const [index, review] of ranked.entries()) {
        step = `${scope}: review sheet ${index + 1} at ${viewport.width}px`;
        const row = page.locator(`#reviews button[data-review-open="${review.id}"]`);
        const folded = row.locator('xpath=ancestor::details[1]');
        if (await folded.count() && await folded.getAttribute('open') === null) await folded.locator('summary').first().click();
        await row.click();
        assert.equal(await page.locator('#sheet').isVisible(), true);
        assert.equal(await page.locator('#sh-extra .review-body').innerText(), review.body);
        assert.match(await page.locator('#sheet').innerText(), /sample data/i);
        if (review.flagged) assert.match(await page.locator('#sh-extra').innerText(), /Flagged by Judge.me/);
        else assert.doesNotMatch(await page.locator('#sh-extra').innerText(), /Flagged by Judge.me/);
        if (review.source === 'email') assert.match(await page.locator('#sh-extra').innerText(), /Email request/);
        if (review.verifiedBuyer) assert.match(await page.locator('#sh-extra').innerText(), /Verified buyer/i);
        if (review.photoCount) assert.match(await page.locator('#sh-extra').innerText(), new RegExp(`${review.photoCount} ${review.photoCount === 1 ? 'photo' : 'photos'}`));
        const links = page.locator('#sh-extra [data-review-link]');
        assert.equal(await links.first().innerText(), review.rating <= 3 ? 'Read in Judge.me' : 'Open in Judge.me');
        assert.ok(await links.count() >= 1);
        for (const link of await links.all()) {
          const href = await link.getAttribute('href');
          assert.ok(href && new URL(href).protocol === 'https:');
          assert.equal(href, 'https://app.judge.me/index', 'Review links open the Judge.me reviews dashboard');
          assert.equal(await link.getAttribute('target'), '_blank');
          assert.match(await link.getAttribute('rel') ?? '', /noopener/);
          assert.match(await link.getAttribute('rel') ?? '', /noreferrer/);
        }
        assert.equal(await page.locator('#review-publish').count(), 0);
        assert.equal(await page.locator('#sh-extra [data-review-dismiss]').count(), 1, 'The review sheet offers Dismiss');
        assert.doesNotMatch(await page.locator('#sheet').innerHTML(), /Invented browser private reviewer|invented-browser-private@example\.invalid/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(await page.locator('#sheet').evaluate(element => element.scrollWidth <= element.clientWidth), true);
        if (index === 0 && process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/reviews-sheet-${viewport.width}.png` });
        await page.locator('#sh-x').click();
      }
      step = `${scope}: unread review notice without changing drops at ${viewport.width}px`;
      fixture.reviews = { ...sample, unreadCount: 1 };
      await page.reload();
      await page.locator('html[data-dashboard-ready="true"]').waitFor();
      const notice = page.locator('#reviews [data-review-notice]');
      assert.equal(await notice.count(), 1);
      assert.equal(await notice.innerText(), '1 reviews could not be read');
      assert.equal(await rows.count(), sample.rows.length, 'Readable reviews remain visible');
      assert.equal(await page.locator('#drops').innerText(), drops);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      fixture.reviews.rows = [];
      await page.reload();
      await page.locator('html[data-dashboard-ready="true"]').waitFor();
      assert.equal(await notice.count(), 1);
      assert.doesNotMatch(await page.locator('#reviews').innerText(), /All caught up/);
      step = `${scope}: all caught up without changing drops at ${viewport.width}px`;
      fixture.reviews = { ...sample, mode: 'live', rows: [], status: 'live', unreadCount: 0 };
      await page.reload();
      await page.locator('html[data-dashboard-ready="true"]').waitFor();
      assert.equal(await notice.count(), 0, 'The next clean poll clears the notice');
      assert.equal(await rows.count(), 0);
      assert.equal(await page.locator('#hero .review-flag').isVisible(), false);
      assert.match(await page.locator('#rvcount').innerText(), /All caught up/);
      assert.equal(await page.locator('#drops').innerText(), drops);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
  } finally { await page.close(); }
}

async function checkSeriesPace(context: BrowserContext): Promise<void> {
  const scope = step;
  const page = await context.newPage();
  try {
    const response = await context.request.get('/api/dashboard');
    assert.equal(response.status(), 200);
    const fixture = await response.json() as FullDashboardSnapshot;
    const widget = fixture.widgets.w017;
    assert.ok(widget?.kind === 'series-pace');
    assert.equal(widget.mode, 'sample');
    await page.goto('/');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    await page.locator('#tabs [data-tab="ads"]').click();
    await showSampleDials(page);
    for (const viewport of viewports) {
      step = `${scope}: sample card and market sheets at ${viewport.width}px`;
      await page.setViewportSize(viewport);
      const card = page.locator('[data-model-id="w017"]');
      assert.equal(await card.locator('h3').innerText(), 'Kits · sell-out pace');
      assert.equal(await card.evaluate(element => element.closest('#stock-chapter') !== null), true, 'The pace card sits in the Stock chapter');
      assert.match(await card.innerText(), /sample data/i);
      assert.equal(await card.locator(':scope > .sample-label').count(), 1);
      assert.equal(await card.locator('[data-series-market] .well svg').count(), 2);
      assert.doesNotMatch(await card.innerText(), /Our spend vs plan/);
      const layout = await card.evaluate(element => {
        const box = element.getBoundingClientRect(), outer = element.closest('.stock-card')!.getBoundingClientRect();
        return { width: box.width, outer: outer.width, sideways: document.documentElement.scrollWidth > innerWidth };
      });
      if (viewport.width === 390) assert.ok(layout.outer - layout.width <= 40, 'The pace card fills the Stock card on a phone');
      assert.equal(layout.sideways, false);
      for (let index = 18; index <= 24; index += 1) assert.equal(await page.locator(`#p-ads [data-model-id="w0${index}"]`).count(), 1);
      assert.ok(await page.locator('#p-ads').getByText('Google spend vs plan', { exact: true }).count() > 0);
      for (const market of ['UK', 'US'] as const) {
        const model: SeriesPaceMarketView = widget.value.markets[market];
        const dial = card.locator(`[data-series-market="${market}"]`);
        assert.equal(await dial.getAttribute('data-state'), market === 'UK' ? 'good' : 'warn');
        assert.match(await dial.innerText(), market === 'UK' ? /1,850 kits left/ : /2,400 kits left/);
        assert.ok((await dial.innerText()).includes(model.correction));
        await dial.click();
        assert.match(await page.locator('#sh-extra').innerText(), market === 'UK' ? /last 3 days: 15\.3 a day.*↑/ : /last 3 days: 15\.0 a day.*↓/);
        assert.equal(await page.locator('#sh-title').innerText(), `Series 1 sell-out pace · ${market}`);
        assert.match(await page.locator('#sh-src').innerText(), /sample data/i);
        assert.deepEqual(await page.locator('.pace-days tbody tr td:first-of-type').allTextContents(), model.days.map(day => String(day.sold)));
        assert.equal(await page.locator('.pace-days tbody tr').count(), 7);
        assert.deepEqual(await page.locator('.pace-days tbody tr td:last-child').allTextContents(), Array(7).fill('ShopifyQL'));
        assert.match(await page.locator('#sh-rule').innerText(), /complete UK days/i);
        assert.match(await page.locator('.series-pace-sheet').innerText(), /No stock snapshots yet/);
        assert.ok((await page.locator('.series-pace-sheet').innerText()).includes(paceDate(model.landingDate)));
        assert.match(await page.locator('[data-series-date-in-force]').innerText(), /landing date/);
        for (const selector of ['#series-target-date', '#series-target-form button[type="submit"]', '[data-series-use-landing]']) {
          assert.equal(await page.locator(selector).isDisabled(), true);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/series-pace-sheet-${market}-${viewport.width}.png` });
        await page.locator('#sh-x').click();
      }
      if (process.env.PULSE_SCREENSHOT_DIR) {
        await card.evaluate(element => window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY
          - document.querySelector('header')!.getBoundingClientRect().height - 12));
        await card.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/series-pace-card-${viewport.width}.png` });
      }
    }

    // All figures remain invented. Only this widget's mode is switched so the
    // real authenticated Settings save can be exercised from its sheet.
    widget.mode = 'live';
    // A second invented UK example lands exactly on the inclusive +5-day green boundary.
    widget.value.markets.UK.stock = 115;
    widget.value.markets.UK.days = widget.value.markets.UK.days.map((day, index) => ({ ...day, sold: [-3, 1, 1, 1, 1, 3, 3][index]! }));
    for (const market of ['UK', 'US'] as const) {
      const model = widget.value.markets[market];
      model.days[0] = { ...model.days[0]!, sold: -3, source: 'shopifyql' };
      model.days[1] = { ...model.days[1]!, source: 'snapshot' };
      model.snapshots = [{ day: model.days[0]!.day, takenAt: `${model.days[0]!.day}T03:15:00Z`, late: true },
        ...model.days.slice(1, 3).map(day => ({ day: day.day, takenAt: `${day.day}T00:05:00+01:00`, late: false }))];
    }
    const currentFixture = async () => {
      const settings = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
      for (const market of ['UK', 'US'] as const) {
        const model = widget.value.markets[market];
        const override = settings.values.series[0]![market === 'UK' ? 'UKTargetDate' : 'USTargetDate'];
        widget.value.markets[market] = { ...model, ...calculateSeriesPace({ ...model, targetDate: override || model.landingDate }), targetOverride: override || null };
      }
      return fixture;
    };
    await page.route('**/api/dashboard', async route => route.fulfill({ status: 200, json: await currentFixture() }));
    await page.route('**/api/events', async route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(await currentFixture())}\n\n` }));
    await page.reload();
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-model-id="w017"]')?.getAttribute('data-mode') === 'live');
    await page.locator('#tabs [data-tab="ads"]').click();
    await showSampleDials(page);
    const boundary = page.locator('[data-model-id="w017"] [data-series-market="UK"]');
    assert.equal(await boundary.getAttribute('data-state'), 'good');
    assert.equal(await boundary.locator('.well svg text').first().textContent(), '+5.0d');
    assert.equal(await boundary.locator('.well svg path[stroke-opacity="1"]').getAttribute('stroke'), 'var(--good)');
    for (const [index, market] of (['UK', 'US'] as const).entries()) {
      step = `${scope}: ${market} signed daily facts, target save and clear`;
      await page.setViewportSize(viewports[index]!);
      const dial = page.locator(`[data-model-id="w017"] [data-series-market="${market}"]`);
      await dial.click();
      assert.equal(await page.locator('.pace-days tbody tr td:first-of-type').first().innerText(), '-3');
      assert.equal(await page.locator('.pace-days tbody tr td:last-child').first().innerText(), 'ShopifyQL');
      assert.equal(await page.locator('.pace-days tbody tr td:last-child').nth(1).innerText(), 'Snapshot');
      assert.match(await page.locator('.pace-snapshots').innerText(), /UK · late/);
      assert.match(await page.locator('.pace-snapshots').innerText(), /UK · on time/);
      assert.match(await page.locator('.pace-snapshots').innerText(), /\d{2}:\d{2}/);
      assert.equal(await page.locator('#series-target-date').isDisabled(), false);
      const before = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
      const key = market === 'UK' ? 'UKTargetDate' : 'USTargetDate';
      const target = addDays(widget.value.markets[market].today, 45);
      await page.locator('#series-target-date').fill(target);
      const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
      await page.locator('#series-target-form button[type="submit"]').click();
      assert.equal((await saved).status(), 200);
      await page.waitForFunction(day => document.querySelector('[data-series-date-in-force]')?.textContent?.includes(day), paceDate(target));
      assert.match(await page.locator('[data-series-date-in-force]').innerText(), /your date/);
      const after = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
      assert.equal(after.version, before.version + 1);
      assert.deepEqual(after.values, { ...before.values, series: [{ ...before.values.series[0]!, [key]: target }] }, 'The sheet changes only its market target through the normal Settings save');
      await page.locator('#sh-x').click();
      assert.ok((await dial.innerText()).includes(`${paceNumber(widget.value.markets[market].stock! / 45)} needed`));
      assert.match(await dial.innerText(), /your date/);
      await dial.click();
      const cleared = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
      await page.locator('[data-series-use-landing]').click();
      assert.equal((await cleared).status(), 200);
      await page.waitForFunction(() => document.querySelector('[data-series-date-in-force]')?.textContent?.includes('landing date'));
      assert.equal(await page.locator('#series-target-date').inputValue(), '');
      const final = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
      assert.equal(final.version, after.version + 1);
      assert.deepEqual(final.values, before.values);
      await page.locator('#sh-x').click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    for (const draftMarket of ['US', 'UK'] as const) {
      step = `${scope}: delayed UK save preserves a newer ${draftMarket} draft`;
      const submitted = addDays(widget.value.markets.UK.today, 45);
      const draft = addDays(widget.value.markets[draftMarket].today, 55);
      let captured!: () => void, release!: () => void, held = false;
      const pending = new Promise<void>(resolve => { captured = resolve; });
      const allowed = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/settings', async route => {
        if (route.request().method() === 'POST' && !held) { held = true; captured(); await allowed; }
        await route.fallback();
      });
      try {
        await page.locator('[data-model-id="w017"] [data-series-market="UK"]').click();
        await page.locator('#series-target-date').fill(submitted);
        const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
        await page.locator('#series-target-form button[type="submit"]').click();
        await pending;
        await page.locator('#sh-x').click();
        await page.locator(`[data-model-id="w017"] [data-series-market="${draftMarket}"]`).click();
        await page.locator('#series-target-date').fill(draft);
        const draftStatus = await page.locator('#series-target-status').innerText();
        release();
        assert.equal((await saved).status(), 200);
        await page.waitForFunction(date => document.querySelector('[data-model-id="w017"] [data-series-market="UK"]')?.textContent?.includes(date), paceDate(submitted));
        const stored = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
        assert.equal(stored.values.series[0]!.UKTargetDate, submitted);
        assert.equal(await page.locator('#sh-title').innerText(), `Series 1 sell-out pace · ${draftMarket}`);
        assert.equal(await page.locator('#series-target-date').inputValue(), draft);
        assert.equal(await page.locator('#series-target-status').innerText(), draftStatus,
          'Completion of an earlier save must not claim a newer draft was saved');
        await page.locator('#sh-x').click();
        await page.locator('[data-model-id="w017"] [data-series-market="UK"]').click();
        const cleared = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
        await page.locator('[data-series-use-landing]').click();
        assert.equal((await cleared).status(), 200);
        await page.waitForFunction(() => document.querySelector('[data-series-date-in-force]')?.textContent?.includes('landing date'));
        await page.locator('#sh-x').click();
      } finally { release(); await page.unroute('**/api/settings'); }
    }
    await page.goto('/audit');
    for (const key of ['UKTargetDate', 'USTargetDate']) assert.ok((await page.locator('#audit-log').innerText()).includes(`series.0.${key}`));
  } finally { await page.close(); }
}

async function checkSeriesPaceSettings(page: Page, context: BrowserContext): Promise<void> {
  const scope = step;
  const before = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
  const dashboardBefore = await (await context.request.get('/api/dashboard')).json() as FullDashboardSnapshot;
  const keys = ['UKOrderDate', 'USOrderDate', 'UKLandingOffsetDays', 'USLandingOffsetDays', 'UKTargetDate', 'USTargetDate'] as const;
  const input = (key: typeof keys[number]) => page.locator(`[data-setting-path="series.0.${key}"]`);
  const openGroup = async () => {
    const summary = page.locator('summary').filter({ hasText: 'Series sell-out pace' });
    if (await summary.locator('..').getAttribute('open') === null) await summary.click();
  };
  const save = async () => {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
    await page.locator('#settings-save').click();
    assert.equal((await response).status(), 200);
    await page.waitForFunction(() => document.querySelector('#settings-message')?.textContent === 'Settings saved.');
  };
  await openGroup();
  for (const key of keys) assert.equal(await input(key).inputValue(), String(before.values.series[0]![key]));
  for (const key of ['UKOrderDate', 'USOrderDate', 'UKTargetDate', 'USTargetDate'] as const) assert.equal(await input(key).getAttribute('type'), 'date');
  for (const key of ['UKLandingOffsetDays', 'USLandingOffsetDays'] as const) {
    assert.equal(await input(key).getAttribute('min'), '0');
    assert.equal(await input(key).getAttribute('max'), '365');
    assert.equal(await input(key).getAttribute('step'), '1');
  }
  await input('UKOrderDate').fill('2027-01-05');
  await input('USOrderDate').fill('2027-01-05');
  await input('UKLandingOffsetDays').fill('20');
  await input('USLandingOffsetDays').fill('30');
  await input('UKTargetDate').fill('2027-02-18');
  await input('USTargetDate').fill('');
  for (const viewport of viewports) {
    step = `${scope}: derived landing and target dates at ${viewport.width}px`;
    await page.setViewportSize(viewport);
    assert.equal(await page.locator('[data-series-pace-dates="UK"]').innerText(), 'Landing date: 25 Jan 2027 · Target date: 18 Feb 2027 (your date)');
    assert.equal(await page.locator('[data-series-pace-dates="US"]').innerText(), 'Landing date: 4 Feb 2027 · Target date: 4 Feb 2027 (landing date)');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await save();
  const after = await (await context.request.get('/api/settings')).json() as SettingsSnapshot;
  assert.equal(after.version, before.version + 1);
  assert.deepEqual(after.values, { ...before.values, series: [{ ...before.values.series[0]!, UKOrderDate: '2027-01-05', USOrderDate: '2027-01-05', UKLandingOffsetDays: 20,
    USLandingOffsetDays: 30, UKTargetDate: '2027-02-18', USTargetDate: '' }] });
  const dashboardAfter = await (await context.request.get('/api/dashboard')).json() as FullDashboardSnapshot;
  assert.deepEqual(dashboardAfter.widgets.w017, dashboardBefore.widgets.w017, 'Invented sample pace remains independent of saved Settings');
  await page.reload();
  await openGroup();
  assert.equal(await input('UKTargetDate').inputValue(), '2027-02-18');
  assert.match(await page.locator('[data-series-pace-dates="UK"]').innerText(), /18 Feb 2027 \(your date\)/);
  for (const key of keys) await input(key).fill(String(before.values.series[0]![key]));
  await save();
  assert.deepEqual((await (await context.request.get('/api/settings')).json() as SettingsSnapshot).values, before.values);
}

async function checkSeriesPaceWaiting(context: BrowserContext): Promise<void> {
  const scope = step;
  const page = await context.newPage();
  try {
    const response = await context.request.get('/api/dashboard');
    assert.equal(response.status(), 200);
    const fixture = await response.json() as FullDashboardSnapshot;
    const widget = fixture.widgets.w017;
    assert.ok(widget?.kind === 'series-pace');
    const original = structuredClone(widget.value.markets.UK);
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: withAllMarketFixture(fixture) }));
    await page.route('**/api/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(withAllMarketFixture(fixture))}\n\n` }));
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const sample of [
        { input: { stock: 100, days: [] }, state: 'info', reason: 'Waiting for the first complete day', pointer: false },
        { input: { stock: null, days: original.days }, state: 'info', reason: 'Waiting for current stock', pointer: false },
        { input: { stock: 100, days: [{ day: addDays(original.today, -1), sold: 0, source: 'shopifyql' as const }] }, state: 'warn', reason: 'TOO SLOW', pointer: true },
      ]) {
        step = `${scope}: ${sample.reason} at ${viewport.width}px`;
        widget.value.markets.UK = { ...original, ...calculateSeriesPace({ ...original, ...sample.input }) };
        await page.goto('/');
        await page.locator('html[data-dashboard-ready="true"]').waitFor();
        await page.locator('#tabs [data-tab="ads"]').click();
        await showSampleDials(page);
        const dial = page.locator('[data-model-id="w017"] [data-series-market="UK"]');
        assert.equal(await dial.getAttribute('data-state'), sample.state);
        assert.equal(await dial.locator('.ds').innerText(), sample.reason);
        assert.equal(await dial.locator('.well circle').count(), sample.pointer ? 1 : 0);
        if (sample.pointer) {
          assert.equal(widget.value.markets.UK.needle, -90);
          assert.match(await dial.innerText(), /no sell-out at this pace/i);
        } else {
          assert.equal(widget.value.markets.UK.needle, null);
          assert.equal(await dial.locator('.well svg text').first().textContent(), '—');
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (!sample.pointer && process.env.PULSE_SCREENSHOT_DIR) await dial.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/series-waiting-${sample.input.stock === null ? 'stock' : 'days'}-${viewport.width}.png` });
      }
    }
  } finally { await page.close(); }
}

async function checkPartialAdSpend(context: BrowserContext): Promise<void> {
  const scope = step;
  const page = await context.newPage();
  try {
    const response = await context.request.get('/api/dashboard');
    assert.equal(response.status(), 200);
    const fixture = await response.json() as FullDashboardSnapshot;
    for (const period of periods) {
      step = `${scope}: calculate ${period} warning fixture`;
      const hero = fixture.hero[period];
      // Invented connected-source failure on a labelled sample dashboard. Use
      // the real calculation so a missing production warning fails this check.
      const spend: SpendFacts = {
        mode: 'live', rows: [], days: [],
        sources: [
          { source: 'meta', live: true, ready: false, status: 'source unavailable', fetchedAt: null, failures: 2 },
          { source: 'google-ads', live: true, ready: true, status: 'live', fetchedAt: '2026-09-30T11:00:00Z', failures: 0 },
          { source: 'tiktok', live: false, ready: false, status: 'waiting for keys', fetchedAt: null, failures: 0 },
        ],
      };
      for (let day = hero.from; day <= hero.to; day = addDays(day, 1)) {
        spend.days.push({ source: 'google-ads', day });
        spend.rows.push({ source: 'google-ads', accountId: '80000001', campaignId: '80000002',
          campaignName: 'Invented browser guard fixture', adSetId: null, adSetName: null,
          market: 'uk', owner: 'ours', day, amount: '3.00', currency: 'GBP' });
      }
      applySpend(hero, [], defaultSettings(), fixture.bounds.today, {
        spend, costs: [], estimates: [], now: new Date('2026-09-30T11:00:00Z'),
      });
      for (const key of ['spend', 'margin', 'profit', 'roas', 'ukcpo', 'uscpo'] as const) hero[key].mode = 'sample';
      assert.equal(hero.spend.state, 'warn');
      assert.match(hero.spend.ss.split('\n')[0]!, /^Meta missing · total excludes Meta(?: · so far)?$/);
      for (const key of ['margin', 'profit', 'roas'] as const) {
        assert.equal(hero[key].state, 'warn');
        assert.match(hero[key].ss, /Excludes Meta spend/);
      }
    }
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: withAllMarketFixture(fixture) }));
    await page.route('**/api/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: `retry: 60000\nevent: dashboard\ndata: ${JSON.stringify(withAllMarketFixture(fixture))}\n\n` }));
    for (const viewport of viewports) {
      step = `${scope}: source warning at ${viewport.width}px`;
      await page.setViewportSize(viewport);
      await page.goto('/');
      await page.locator('html[data-dashboard-ready="true"]').waitFor();
      await showSampleDials(page);
      await page.locator('#hero [data-k="spend"][data-state="warn"]').waitFor();
      assert.equal(await page.locator('#hourly-orders').isVisible(), true);
      assert.equal(await page.locator('#hero .greet h1').isVisible(), true);
      assert.equal(await page.locator('#hero .four [data-k="spend"]').evaluate(el => getComputedStyle(el).order), '-1');
      await page.evaluate(() => window.scrollTo(0, 0));
      if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({
        path: `${process.env.PULSE_SCREENSHOT_DIR}/ad-spend-partial-${viewport.width}.png`,
      });
      const spend = page.locator('#hero [data-k="spend"]');
      assert.equal(await spend.getAttribute('data-state'), 'warn');
      assert.equal(await spend.locator('.chip.warn').count(), 1);
      assert.match((await spend.locator('.ss').innerText()).split('\n')[0]!, /^Meta missing · total excludes Meta(?: · so far)?$/);
      await spend.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const bounds = await spend.evaluate(element => {
        const box = element.getBoundingClientRect();
        const subtitle = element.querySelector('.ss')!;
        const warning = subtitle.textContent!.split('\n')[0]!;
        const range = document.createRange();
        range.setStart(subtitle.firstChild!, 0);
        range.setEnd(subtitle.firstChild!, warning.length);
        const lines = Array.from(range.getClientRects(), line => ({ left: line.left, right: line.right, bottom: line.bottom }));
        const colour = document.createElement('span');
        colour.style.color = 'var(--warn)';
        document.body.append(colour);
        const amber = getComputedStyle(colour).color;
        colour.remove();
        const firstRow = Array.from(element.parentElement!.children).every(tile => tile.getBoundingClientRect().top >= box.top);
        return { firstRow, left: box.left, right: box.right, top: box.top, bottom: box.bottom, lines,
          amber, border: getComputedStyle(element).borderTopColor, height: innerHeight,
          sideways: document.documentElement.scrollWidth > innerWidth,
          subtitleOverflow: subtitle.scrollWidth > subtitle.clientWidth };
      });
      step = `${scope}: amber border at ${viewport.width}px`;
      assert.equal(bounds.border, bounds.amber, 'Partial spend has an amber tile border');
      step = `${scope}: first tile with visible warning at ${viewport.width}px (${Math.round(bounds.top)}–${Math.round(bounds.bottom)})`;
      assert.equal(bounds.firstRow, true, 'Partial spend occupies the first grid row while the greeting stays visible');
      assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height, 'The warning tile fits in the viewport when scrolled into view');
      step = `${scope}: wrapped warning at ${viewport.width}px`;
      assert.ok(bounds.lines.length > 0);
      assert.ok(bounds.lines.every(line => line.left >= bounds.left && line.right <= bounds.right && line.bottom <= bounds.height),
        'Every wrapped line of the source warning must fit inside the tile and visible viewport');
      if (viewport.width === 390) assert.ok(bounds.lines.length > 1, 'The phone source warning wraps within its tile');
      assert.equal(bounds.sideways, false);
      assert.equal(bounds.subtitleOverflow, false);
      step = `${scope}: dependent tiles at ${viewport.width}px`;
      const contribution = page.locator('#hero [data-k="contribution"]');
      assert.equal(await contribution.getAttribute('data-state'), 'est');
      assert.equal(await contribution.locator('.chip.warn').count(), 0);
      assert.doesNotMatch(await contribution.locator('.ss').innerText(), /Excludes|total may be low|stale|missing/i);
      assert.notEqual(await contribution.evaluate(element => getComputedStyle(element).borderTopColor), bounds.amber);
      for (const key of ['margin', 'profit', 'cac', 'roas', 'ukcpo', 'uscpo']) {
        const tile = page.locator(`[data-k="${key}"]`);
        assert.equal(await tile.getAttribute('data-state'), 'warn');
        assert.equal(await tile.locator('.chip.good').count(), 0);
        assert.match(await tile.locator('.ss, .ds').innerText(), /Excludes Meta spend/);
      }
    }
  } finally { await page.close(); }
}

async function checkCampaignOwners(page: Page, context: BrowserContext, dashboard: Page): Promise<void> {
  const scope = step;
  const rows = page.locator('[data-meta-campaign]');
  assert.equal(await rows.count(), 4);
  assert.equal(await page.locator('[data-campaign-new]').count(), 1);
  assert.equal(await page.locator('[data-settings-list="metaOwners"]').count(), 0);
  assert.equal(await page.locator('input[name^="metaOwners."], input[name*="campaignId"]').count(), 0);
  const unconfirmed = rows.filter({ has: page.locator('[data-campaign-new]') });
  const campaignId = await unconfirmed.getAttribute('data-meta-campaign');
  assert.ok(campaignId);
  const campaign = page.locator(`[data-meta-campaign="${campaignId}"]`);
  assert.equal(await campaign.locator('[data-campaign-owner]').inputValue(), 'ours');
  const dates = await rows.locator('time').evaluateAll(elements => elements.map(element => element.getAttribute('datetime')));
  assert.equal(dates.length, 4);
  assert.ok(dates.every(date => date && Number.isFinite(Date.parse(date))));
  assert.ok(Date.parse(dates[0]!) >= Date.parse(dates[1]!), 'Active campaigns are newest first');
  assert.equal(await page.locator('.setting-campaign-inactive > summary').innerText(), 'Show 1 inactive');
  assert.equal(await page.locator('.setting-campaign-inactive').getAttribute('open'), null);
  await page.locator('.setting-campaign-inactive > summary').click();
  assert.match(await page.locator('.setting-campaign-inactive [data-meta-campaign]').innerText(), /paused · Created.*sample data/is);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const campaignSync = page.locator('[data-campaign-sync]');
    assert.match(await campaignSync.innerText(), /^Campaigns updated .+/);
    assert.equal(await campaignSync.isVisible(), true);
    const syncBox = await campaignSync.boundingBox(), campaignBox = await rows.first().boundingBox();
    assert.ok(syncBox && campaignBox && syncBox.y + syncBox.height <= campaignBox.y,
      'Campaign sync state must appear above the campaign list');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    for (const row of await rows.all()) {
      assert.equal(await row.locator('h4').isVisible(), true);
      assert.equal(await row.locator('[data-campaign-owner]').isVisible(), true);
      assert.equal(await row.locator('[data-save-campaign]').isVisible(), true);
    }
    if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/meta-campaign-settings-${viewport.width}.png` });
  }
  const readSettings = async () => await (await context.request.get('/api/settings')).json() as {
    values: { blendedMetaTripwireGbp: number; metaOwners: Array<{ campaignId: string; owner: string; test?: boolean }> };
  };
  const save = async (selector: string, message: string) => {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
    await page.locator(selector).click();
    assert.equal((await response).status(), 200);
    await page.waitForFunction(expected => document.querySelector('#settings-message')?.textContent === expected, message);
  };
  step = `${scope}: general Settings save does not confirm a campaign`;
  await save('#settings-save', 'Settings saved.');
  assert.equal(await campaign.locator('[data-campaign-new]').count(), 1);
  assert.equal((await readSettings()).values.metaOwners.some(rule => rule.campaignId === campaignId), false);
  const original = (await readSettings()).values.blendedMetaTripwireGbp;
  const changed = original === 29 ? 30 : 29;
  const costSection = page.locator('summary').filter({ hasText: 'Ad rules' });
  await costSection.click();
  const tripwire = page.locator('input[name="blendedMetaTripwireGbp"]');
  await tripwire.fill(String(changed));
  step = `${scope}: unchanged owner confirmation preserves other unsaved edits`;
  await save(`[data-meta-campaign="${campaignId}"] [data-save-campaign]`, 'Campaign owner saved. Your other edits are still here.');
  assert.equal(await campaign.locator('[data-campaign-new]').count(), 0);
  assert.equal(await tripwire.inputValue(), String(changed));
  assert.equal((await readSettings()).values.blendedMetaTripwireGbp, original);
  assert.equal((await readSettings()).values.metaOwners.find(rule => rule.campaignId === campaignId)?.owner, 'ours');
  await dashboard.waitForFunction(() => document.querySelector('#settings-count')?.hasAttribute('hidden'));
  await save('#settings-save', 'Settings saved.');
  assert.equal((await readSettings()).values.blendedMetaTripwireGbp, changed);
  await tripwire.fill(String(original));
  await save('#settings-save', 'Settings saved.');
  step = `${scope}: owner dropdown edits require their own Save and persist after reload`;
  await campaign.locator('[data-campaign-owner]').selectOption('freelancer');
  await save('#settings-save', 'Settings saved. Save each changed campaign owner.');
  assert.equal(await campaign.locator('[data-campaign-owner]').inputValue(), 'freelancer');
  assert.equal((await readSettings()).values.metaOwners.find(rule => rule.campaignId === campaignId)?.owner, 'ours');
  await save(`[data-meta-campaign="${campaignId}"] [data-save-campaign]`, 'Campaign owner saved.');
  await page.reload();
  await page.locator('summary').filter({ hasText: 'Ad spend' }).click();
  assert.equal(await campaign.locator('[data-campaign-owner]').inputValue(), 'freelancer');
  assert.equal(await page.locator('[data-campaign-new]').count(), 0);
  await campaign.locator('[data-campaign-owner]').selectOption('ours');
  await save(`[data-meta-campaign="${campaignId}"] [data-save-campaign]`, 'Campaign owner saved.');
  assert.equal((await readSettings()).values.metaOwners.find(rule => rule.campaignId === campaignId)?.owner, 'ours');
  await campaign.locator('[data-campaign-test]').check();
  await save(`[data-meta-campaign="${campaignId}"] [data-save-campaign]`, 'Campaign owner saved.');
  assert.equal((await readSettings()).values.metaOwners.find(rule => rule.campaignId === campaignId)?.test,true);
  await page.reload();await page.locator('summary').filter({hasText:'Ad spend'}).click();
  assert.equal(await campaign.locator('[data-campaign-test]').isChecked(),true);
  await campaign.locator('[data-campaign-owner]').selectOption('freelancer');
  assert.equal(await campaign.locator('[data-campaign-test]').isChecked(),false);
  assert.equal(await campaign.locator('[data-campaign-test]').isDisabled(),true);
  await campaign.locator('[data-campaign-owner]').selectOption('ours');
  await save(`[data-meta-campaign="${campaignId}"] [data-save-campaign]`, 'Campaign owner saved.');
}

async function assertHero(page: Page, snapshot: DashboardSnapshot, period: Period): Promise<void> {
  await assertHeroModel(page, snapshot.hero[period]);
  assert.equal(await page.locator(`#period [data-period="${period}"]`).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#picklbl').textContent(), 'Dates');
  for (const key of ['margin', 'contribution', 'profit', 'afterTax'] as const) {
    const metric = snapshot.hero[period][key] as HeroMetric;
    assert.equal(await page.locator(`#hero [data-k="${key}"]`).getAttribute('data-sign'), metricSign({ n: metric.n ?? NaN, unavailable: metric.unavailable }));
  }
}

async function assertDarkAppearance(page: Page, logo = false): Promise<string> {
  assert.equal(await page.locator('#theme-toggle').count(), 0);
  assert.equal(await page.locator('meta[name="color-scheme"]').getAttribute('content'), 'dark');
  const appearance = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
    const sky = document.querySelector('.sky');
    return { scheme: root.colorScheme, background: body.backgroundColor, text: body.color,
      sky: sky ? getComputedStyle(sky).backgroundImage : null };
  });
  assert.equal(appearance.scheme, 'dark');
  if (logo) {
    const images = page.locator('header img[src="/assets/logo.png"]');
    assert.equal(await images.count(), 1);
    const image = await images.evaluate((element) => ({
      loaded: (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0,
      filter: getComputedStyle(element).filter,
    }));
    assert.equal(image.loaded, true);
    assert.match(image.filter, /^brightness\(0\) invert\(1\)/);
    return JSON.stringify({ ...appearance, logoFilter: image.filter });
  }
  return JSON.stringify(appearance);
}

async function rangeModel(context: BrowserContext, from: string, to: string): Promise<HeroPeriod> {
  const response = await context.request.get(`/api/hero?from=${from}&to=${to}`);
  assert.equal(response.status(), 200);
  const model = await response.json() as HeroPeriod;
  assert.equal(model.from, from);
  assert.equal(model.to, to);
  return model;
}

async function selectCalendarDay(page: Page, date: string): Promise<void> {
  const day = page.locator(`#pkcal [data-date="${date}"]`);
  for (let moves = 0; !await day.count() && moves < 18; moves += 1) {
    const first = await page.locator('#pkcal [data-date]').first().getAttribute('data-date');
    assert.ok(first);
    const direction = date < first ? '-1' : '1';
    const navigation = page.locator(`#picker [data-nav="${direction}"]`);
    assert.equal(await navigation.isEnabled(), true);
    await navigation.click();
  }
  assert.equal(await day.isEnabled(), true);
  await day.click();
}

async function applyCalendarRange(page: Page, from: string, to: string): Promise<void> {
  await page.locator('#pickbtn').click();
  await selectCalendarDay(page, from);
  if (to !== from) await selectCalendarDay(page, to);
  const [first, last] = [from, to].sort() as [string, string];
  const formatDate = (date: string): string => `${Number(date.slice(-2))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]}`;
  const rangeLabel = first === last ? formatDate(first) : first.slice(0, 7) === last.slice(0, 7)
    ? `${Number(first.slice(-2))}–${formatDate(last)}` : `${formatDate(first)}–${formatDate(last)}`;
  const days = (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1;
  const name = `Show ${rangeLabel}${days > 1 ? ` · ${days} days` : ''}`;
  assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1);
  await page.getByRole('button', { name, exact: true }).click();
  await page.locator('#picker').waitFor({ state: 'hidden' });
}

async function assertCustomRange(page: Page, context: BrowserContext, from: string, to: string): Promise<HeroPeriod> {
  await page.locator('#picker').waitFor({ state: 'hidden' });
  const model = await rangeModel(context, from, to);
  await assertHeroModel(page, model);
  assert.equal(await page.locator('#pickbtn').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#picklbl').textContent(), model.short);
  return model;
}

async function checkDatePicker(page: Page, context: BrowserContext, snapshot: DashboardSnapshot, width: number): Promise<void> {
  const scope = step;
  step = `${scope}: keyboard and accessible names`;
  await page.locator('#period [data-period="today"]').click();
  await page.locator('#pickbtn').click();
  assert.equal(await page.locator('#pkcal .mon').count(), width <= 640 ? 1 : 2);
  assert.deepEqual(await page.locator('#pkcal .mon h4').allTextContents(), width <= 640 ? ['September 2026'] : ['August 2026', 'September 2026']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-date')), snapshot.bounds.today);
  assert.equal(await page.getByRole('button', { name: 'Wednesday, 30 September 2026, sample today', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Tuesday, 29 September 2026', exact: true }).count(), 1);
  // Arrow navigation changes focus, while Enter selects and Escape restores the trigger.
  for (const [key, expected] of [['ArrowLeft', '2026-09-29'], ['ArrowUp', '2026-09-22'], ['ArrowRight', '2026-09-23'], ['ArrowDown', '2026-09-30']]) {
    await page.keyboard.press(key!);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-date')), expected);
  }
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#pkcal [data-date="2026-09-29"]').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#picker').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'pickbtn');
  await assertHero(page, snapshot, 'today');

  step = `${scope}: one sample day`;
  await applyCalendarRange(page, '2026-09-24', '2026-09-24');
  await assertCustomRange(page, context, '2026-09-24', '2026-09-24');
  step = `${scope}: reversed range endpoints`;
  await applyCalendarRange(page, '2026-09-24', '2026-09-20');
  await assertCustomRange(page, context, '2026-09-20', '2026-09-24');
  for (const period of periods) {
    step = `${scope}: matching ${period} preset`;
    const model = snapshot.hero[period];
    await applyCalendarRange(page, model.from, model.to);
    await assertHero(page, snapshot, period);
  }

  await page.locator('#pickbtn').click();
  step = `${scope}: clear selection`;
  await page.locator('#pkclear').click();
  assert.equal(await page.locator('#pkgo').isDisabled(), true);
  assert.equal(await page.locator('#pkcal [aria-pressed="true"]').count(), 0);
  await page.locator('#pk-x').click();
  await assertHero(page, snapshot, '30d');
  const quickRanges = [
    ['14', '2026-09-16', '2026-09-29'], ['mtd', '2026-09-01', '2026-09-30'],
    ['lm', '2026-08-01', '2026-08-31'], ['ytd', '2026-01-01', '2026-09-30'],
  ];
  for (const [quick, from, to] of quickRanges) {
    step = `${scope}: quick range ${quick}`;
    await page.locator('#pickbtn').click();
    await page.locator(`#picker [data-q="${quick}"]`).click();
    await assertCustomRange(page, context, from!, to!);
  }
  await page.locator('#pickbtn').click();
  step = `${scope}: bounded calendar navigation`;
  const previous = page.locator('#picker [data-nav="-1"]');
  for (let moves = 0; await previous.isEnabled() && moves < 18; moves += 1) await previous.click();
  step = `${scope}: earliest month disabled`;
  assert.equal(await previous.isDisabled(), true);
  step = `${scope}: earliest day arrow clamp`;
  await page.locator(`#pkcal [data-date="${snapshot.bounds.min}"]`).focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-date')), snapshot.bounds.min);
  step = `${scope}: navigate to latest month`;
  const next = page.locator('#picker [data-nav="1"]');
  for (let moves = 0; await next.isEnabled() && moves < 18; moves += 1) await next.click();
  step = `${scope}: latest month disabled`;
  assert.equal(await next.isDisabled(), true);
  step = `${scope}: latest day arrow clamp`;
  await page.locator(`#pkcal [data-date="${snapshot.bounds.max}"]`).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-date')), snapshot.bounds.max);
  step = `${scope}: no enabled dates outside sample coverage`;
  const enabledDates = await page.locator('#pkcal [data-date]:enabled').evaluateAll((days) => days.map((day) => day.getAttribute('data-date')!));
  assert.ok(enabledDates.every((date) => date >= snapshot.bounds.min && date <= snapshot.bounds.max));
  await page.keyboard.press('Escape');
}

async function assertLocalFonts(page: Page): Promise<void> {
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const loaded: Array<{ family: string; status: string }> = [];
    document.fonts.forEach((font) => loaded.push({ family: font.family, status: font.status }));
    return loaded;
  });
  assert.ok(fonts.some((font) => font.family.includes('Outfit') && font.status === 'loaded'));
  assert.ok(fonts.some((font) => font.family.includes('Jakarta') && font.status === 'loaded'));
}

async function assertSampleTextStyles(page: Page): Promise<void> {
  const mismatches = await page.locator('[data-sample-text]').evaluateAll((wrappers) => wrappers.flatMap((wrapper) => {
    const parent = wrapper.parentElement;
    if (!parent) return ['Missing sample-text parent'];
    const actual = getComputedStyle(wrapper), expected = getComputedStyle(parent);
    return actual.fontSize === expected.fontSize && actual.color === expected.color
      ? [] : [`${wrapper.getAttribute('data-sample-text')}: ${actual.fontSize}/${actual.color} instead of ${expected.fontSize}/${expected.color}`];
  }));
  assert.deepEqual(mismatches, [], 'Sample-text wrappers must inherit their parent typography');
  const values = await page.locator('#stock-chapter .nums b > [data-sample-text]').evaluateAll((wrappers) => wrappers.map((wrapper) => getComputedStyle(wrapper).fontSize));
  assert.deepEqual(values, [], 'The six static sample decision cards and their figures are removed');
}

async function assertUnbuiltActions(page: Page): Promise<void> {
  const buttons = page.locator('button[data-unbuilt]');
  assert.equal(await page.locator('#stock-chapter button[data-unbuilt]').count(), 0);
  assert.equal(await page.locator('#tests button[data-unbuilt]').count(), 1);
  assert.equal(await page.locator('#review-publish').count(), 0);
  for (const button of await buttons.all()) {
    const label = await button.getAttribute('aria-label');
    assert.ok(label);
    assert.ok(label.endsWith(' · Not built yet'));
    assert.equal(await button.isDisabled(), true);
    assert.equal(await button.textContent(), label.replace(/ · Not built yet$/, ''));
    const note = button.locator('..').locator('.unbuilt-note');
    assert.equal(await note.textContent(), 'Not built yet');
    assert.equal(await note.isVisible(), await button.isVisible());
  }
}

async function checkManifest(page: Page, context: BrowserContext, origin: string): Promise<void> {
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  assert.ok(href);
  assert.equal(new URL(href, origin).origin, new URL(origin).origin);
  const response = await context.request.get(href);
  assert.equal(response.status(), 200);
  const manifest = await response.json() as { name: string; display: string; start_url: string; icons: Array<{ src: string; sizes: string }> };
  assert.match(manifest.name, /Pulse/);
  assert.equal(manifest.display, 'standalone');
  assert.equal(new URL(manifest.start_url, origin).origin, new URL(origin).origin);
  for (const size of ['192x192', '512x512']) {
    const icon = manifest.icons.find((entry) => entry.sizes.split(' ').includes(size));
    assert.ok(icon);
    assert.equal(new URL(icon.src, origin).origin, new URL(origin).origin);
    const iconResponse = await context.request.get(icon.src);
    assert.equal(iconResponse.status(), 200);
    assert.match(iconResponse.headers()['content-type'] ?? '', /^image\/png/);
  }
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  assert.ok(appleIcon);
  assert.equal(new URL(appleIcon, origin).origin, new URL(origin).origin);
  assert.equal((await context.request.get(appleIcon)).status(), 200);
}

async function pullGesture(page: Page, travel: number, selector = 'header', moved?: () => Promise<void>): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const point = await page.locator(selector).first().evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: Math.min(innerWidth - 10, Math.max(10, box.left + box.width / 2)), y: Math.max(10, box.top + 12) };
  });
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
    for (let distance = 10; distance < travel; distance += 20) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y + distance, id: 1 }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y + travel, id: 1 }] });
    await moved?.();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await touch.detach(); }
}

async function checkPullToRefresh(browser: Browser, signedIn: BrowserContext, origin: string): Promise<void> {
  const scope = step;
  step = `${scope}: load the standalone touch dashboard`;
  const mobile = await browser.newContext({ baseURL: origin, viewport: viewports[0], hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await mobile.addCookies(await signedIn.cookies());
  // Script text avoids TSX's generated function-name helpers in serialized callbacks.
  await mobile.addInitScript(`
    Object.defineProperty(navigator, 'standalone', { value: true });
    const NativeEventSource = window.EventSource;
    let latest;
    let connections = 0;
    class BrowserEventSource extends NativeEventSource {
      constructor(url, options) {
        super(url, options);
        latest = this;
        document.documentElement.dataset.browserEventConnections = String(++connections);
      }
    }
    window.EventSource = BrowserEventSource;
    document.addEventListener('browser-close-live-stream', () => {
      latest?.close();
      document.documentElement.dataset.browserStreamClosed = String(latest?.readyState === NativeEventSource.CLOSED);
    });
  `);
  const errors: string[] = [];
  let externalRequests = 0;
  mobile.on('page', opened => {
    opened.on('pageerror', () => errors.push('Unexpected standalone script error'));
    opened.on('console', message => {
      if (message.type() !== 'error') return;
      // This browser check deliberately returns one service failure below.
      if (['/api/dashboard', '/api/hero'].includes(new URL(message.location().url || origin, origin).pathname)
        && message.text().includes('503')) return;
      errors.push('Unexpected standalone console error');
    });
  });
  await mobile.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(origin).origin) {
      externalRequests += 1;
      await route.abort('blockedbyclient');
    } else await route.continue();
  });
  const page = await mobile.newPage();
  await simulateTopInset(page, 47);
  let fetches = 0, ranges = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/dashboard') fetches += 1;
    if (new URL(request.url()).pathname === '/api/hero') ranges += 1;
  });
  try {
    await page.goto('/');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    step = `${scope}: create the standalone indicator`;
    if (await page.locator('#pull-refresh').count() !== 1) {
      const diagnostic = await page.evaluate(() => ({
        standalone: (navigator as Navigator & { standalone?: boolean }).standalone === true,
        touchPoints: navigator.maxTouchPoints,
        mediaStandalone: matchMedia('(display-mode: standalone)').matches,
        coarsePointer: matchMedia('(pointer: coarse)').matches,
        indicatorCount: document.querySelectorAll('#pull-refresh').length,
        enabled: document.documentElement.classList.contains('pull-refresh-enabled'),
      }));
      console.error(`Standalone setup diagnostic: ${JSON.stringify(diagnostic)}`);
    }
    assert.equal(await page.locator('#pull-refresh').count(), 1);
    step = `${scope}: announce the standalone indicator accessibly`;
    assert.equal(await page.locator('#pull-refresh').getAttribute('aria-live'), 'polite');
    step = `${scope}: load standalone containment styles`;
    await page.waitForFunction(() => getComputedStyle(document.documentElement).overscrollBehaviorY === 'contain');
    const restingPeriod = await page.locator('#period').boundingBox();
    assert.ok(restingPeriod);
    assert.equal(await page.locator('#pull-refresh').isVisible(), false);

    step = `${scope}: short standalone pull does not fetch`;
    const beforeShort = fetches;
    await pullGesture(page, 35, 'header', async () => {
      assert.equal(await page.locator('#pull-refresh-label').innerText(), 'Pull to refresh');
      assert.equal(await page.locator('#pull-refresh').getAttribute('data-state'), 'pulling');
      const indicator = await page.locator('#pull-refresh').evaluate(element => {
        const style = getComputedStyle(element), header = document.querySelector('header.top');
        return { top: parseFloat(style.top), position: style.position,
          renderedTop: element.getBoundingClientRect().top, layer: Number(style.zIndex),
          headerLayer: header ? Number(getComputedStyle(header).zIndex) : 0 };
      });
      assert.equal(indicator.position, 'fixed');
      assert.equal(indicator.top, 55, 'The indicator starts just below the simulated status-bar strip');
      assert.ok(indicator.renderedTop >= 47);
      assert.ok(indicator.layer > indicator.headerLayer, 'The indicator must display above the nav');
      assert.deepEqual(await page.locator('#period').boundingBox(), restingPeriod, 'Pulling must not move the page');
    });
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    assert.equal(fetches, beforeShort);
    assert.deepEqual(await page.locator('#period').boundingBox(), restingPeriod, 'The hidden indicator reserves no space');

    step = `${scope}: full standalone pull keeps the selected preset`;
    await page.locator('#period [data-period="7d"]').click();
    const liveLabelSnapshot = await dashboardSnapshot(mobile);
    assert.ok(liveLabelSnapshot.shopify && liveLabelSnapshot.shopify.checks.length >= 2);
    liveLabelSnapshot.shopify.checks.forEach((check, index) => { check.status = index < 2 ? 'tripped' : 'pass'; });
    for (const period of periods) {
      liveLabelSnapshot.hero[period].net = { ...(liveLabelSnapshot.hero[period].net as HeroMetric), mode: 'live',
        d: { ...(liveLabelSnapshot.hero[period].net as HeroMetric).d!, src: 'Shopify' } };
    }
    let received!: () => void, release!: () => void;
    const refreshRequest = new Promise<void>(resolve => { received = resolve; });
    const responseAllowed = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/dashboard', async route => {
      received();
      await responseAllowed;
      await route.fulfill({ status: 200, json: liveLabelSnapshot });
    }, { times: 1 });
    const beforeFull = fetches;
    await pullGesture(page, 140, 'header', async () => {
      assert.equal(await page.locator('#pull-refresh-label').innerText(), 'Release to refresh');
      assert.equal(await page.locator('#pull-refresh').getAttribute('data-state'), 'ready');
    });
    await refreshRequest;
    assert.equal(await page.locator('#pull-refresh-label').innerText(), 'Refreshing');
    assert.equal(await page.locator('#pull-refresh').getAttribute('data-state'), 'refreshing');
    await pullGesture(page, 140);
    assert.equal(fetches, beforeFull + 1, 'An in-flight refresh must exclude another pull');
    release();
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => /^Updated \d{2}:\d{2}$/.test(document.querySelector('#update-status')?.textContent ?? ''));
    assert.equal(await page.locator('#period [data-period="7d"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#picklbl').innerText(), 'Dates');
    await showAccountMenu(page);
    assert.equal(await page.locator('#source-health-count').innerText(), '2');
    assert.equal(await page.locator('#source-health-count').isVisible(), true);
    await hideAccountMenu(page);
    assert.equal(await page.locator('.sample-banner, #shopify-checks').count(), 0);

    step = `${scope}: a live sheet cannot inherit the mixed snapshot sample label`;
    await page.locator('#hero [data-k="net"]').click();
    assert.match(await page.locator('#sh-src').innerText(), /live/);
    assert.doesNotMatch(await page.locator('#sh-src').innerText(), /sample data/i);
    const beforeSheetPull = fetches;
    await pullGesture(page, 140);
    assert.equal(fetches, beforeSheetPull, 'An open detail sheet excludes a pull');
    await page.locator('#sh-x').click();

    step = `${scope}: full standalone pull refetches and keeps picked dates`;
    await applyCalendarRange(page, '2026-09-20', '2026-09-24');
    const beforeRange = { fetches, ranges, label: await page.locator('#picklbl').innerText() };
    await pullGesture(page, 140);
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => /^Updated \d{2}:\d{2}$/.test(document.querySelector('#update-status')?.textContent ?? ''));
    assert.equal(fetches, beforeRange.fetches + 1);
    assert.equal(ranges, beforeRange.ranges + 1);
    assert.equal(await page.locator('#pickbtn').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#picklbl').innerText(), beforeRange.label);
    await assertCustomRange(page, mobile, '2026-09-20', '2026-09-24');

    step = `${scope}: a full pull reopens a closed live-updates stream`;
    const beforeStream = Number(await page.locator('html').getAttribute('data-browser-event-connections'));
    assert.ok(beforeStream > 0);
    await page.evaluate(() => document.dispatchEvent(new Event('browser-close-live-stream')));
    assert.equal(await page.locator('html').getAttribute('data-browser-stream-closed'), 'true');
    await pullGesture(page, 140);
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    assert.equal(Number(await page.locator('html').getAttribute('data-browser-event-connections')), beforeStream + 1);
    assert.equal(await page.locator('#picklbl').innerText(), beforeRange.label);

    step = `${scope}: pulls inside the date picker and a horizontal scroller do nothing`;
    await page.locator('#pickbtn').click();
    const beforeExcluded = fetches;
    await pullGesture(page, 140, '#picker');
    assert.equal(fetches, beforeExcluded);
    assert.equal(await page.locator('#picker').isVisible(), true);
    await page.locator('#pk-x').click();
    await page.evaluate(() => {
      const scroller = document.createElement('div');
      scroller.id = 'browser-horizontal-scroller';
      scroller.style.cssText = 'position:fixed;z-index:99;top:80px;left:20px;width:160px;height:45px;overflow-x:auto';
      scroller.innerHTML = '<div style="width:400px;height:40px">Invented horizontal browser fixture</div>';
      document.body.append(scroller);
    });
    await pullGesture(page, 140, '#browser-horizontal-scroller');
    assert.equal(fetches, beforeExcluded);
    await page.locator('#browser-horizontal-scroller').evaluate(element => element.remove());

    step = `${scope}: failed refresh preserves the visible last data`;
    const previousTiles = await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML));
    await page.route('**/api/dashboard', route => route.fulfill({ status: 503, json: { error: 'Invented browser refresh failure' } }), { times: 1 });
    await pullGesture(page, 140);
    await page.waitForFunction(() => document.querySelector('#update-status')?.textContent === 'Could not refresh, showing the last data');
    assert.deepEqual(await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML)), previousTiles);
    assert.equal(await page.locator('#picklbl').innerText(), beforeRange.label);

    step = `${scope}: a failed picked-range fetch commits neither half of a refresh`;
    const beforePartialFailure = { updated: await page.locator('html').getAttribute('data-updated-at'),
      tiles: await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML)) };
    const partialSnapshot = await dashboardSnapshot(mobile) as DashboardSnapshot & { generatedAt: string };
    partialSnapshot.generatedAt = new Date(Date.parse(partialSnapshot.generatedAt) + 1_000).toISOString();
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: partialSnapshot }), { times: 1 });
    await page.route('**/api/hero?**', route => route.fulfill({ status: 503, json: { error: 'Invented browser range failure' } }), { times: 1 });
    await pullGesture(page, 140);
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#update-status').innerText(), 'Could not refresh, showing the last data');
    assert.equal(await page.locator('html').getAttribute('data-updated-at'), beforePartialFailure.updated);
    assert.deepEqual(await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML)), beforePartialFailure.tiles);
    assert.equal(await page.locator('#picklbl').innerText(), beforeRange.label);

    step = `${scope}: timeout aborts refresh and a late decoded response cannot replace data`;
    await page.locator('#period [data-period="7d"]').click();
    const beforeTimeout = { updated: await page.locator('html').getAttribute('data-updated-at'),
      tiles: await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML)) };
    const lateSnapshot = await dashboardSnapshot(mobile) as DashboardSnapshot & { generatedAt: string };
    lateSnapshot.generatedAt = new Date(Date.parse(lateSnapshot.generatedAt) + 2_000).toISOString();
    for (const period of periods) (lateSnapshot.hero[period].net as HeroMetric).n! += 123;
    await page.route('**/api/dashboard', route => route.fulfill({ status: 200, json: lateSnapshot }), { times: 1 });
    // A decoded body can finish after cancellation; the dashboard must still check its signal before committing.
    await page.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = async (input, options) => {
        const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname;
        if (path !== '/api/dashboard') return originalFetch(input, options);
        window.fetch = originalFetch;
        options.signal.addEventListener('abort', () => { document.documentElement.dataset.browserRefreshAborted = 'true'; }, { once: true });
        const gate = new Promise(resolve => document.addEventListener('browser-release-late-body', resolve, { once: true }));
        const response = await originalFetch(input, options);
        const body = await response.json();
        Object.defineProperty(response, 'json', { value: async () => {
          document.documentElement.dataset.browserLateBodyWaiting = 'true';
          await gate;
          document.documentElement.dataset.browserLateBodyResolved = 'true';
          return body;
        }});
        return response;
      };
    })()`);
    await page.clock.install();
    await pullGesture(page, 140);
    await page.waitForFunction(() => document.documentElement.dataset.browserLateBodyWaiting === 'true');
    await page.clock.fastForward(10_250);
    await page.waitForFunction(() => document.querySelector('#update-status')?.textContent === 'Could not refresh, showing the last data');
    assert.equal(await page.locator('html').getAttribute('data-browser-refresh-aborted'), 'true');
    await page.evaluate(() => document.dispatchEvent(new Event('browser-release-late-body')));
    await page.waitForFunction(() => document.documentElement.dataset.browserLateBodyResolved === 'true');
    assert.equal(await page.locator('#update-status').innerText(), 'Could not refresh, showing the last data');
    assert.equal(await page.locator('html').getAttribute('data-updated-at'), beforeTimeout.updated);
    assert.deepEqual(await page.locator('#hero .tile[data-k]').evaluateAll(tiles => tiles.map(tile => tile.outerHTML)), beforeTimeout.tiles);
    assert.equal(await page.locator('#period [data-period="7d"]').getAttribute('aria-selected'), 'true');

    step = `${scope}: the shared standalone gesture is installed on every signed-in page`;
    for (const path of ['/fulfilment', '/audit', '/sources']) {
      await page.goto(path);
      await page.locator('#pull-refresh').waitFor({ state: 'attached' });
      assert.equal(await page.locator('#pull-refresh').count(), 1);
    }
    step = `${scope}: a Source health pull reloads and restores the UK update time`;
    await page.evaluate(() => { document.documentElement.dataset.browserRefreshMarker = 'before'; });
    await pullGesture(page, 140);
    await page.waitForFunction(() => !document.documentElement.dataset.browserRefreshMarker
      && /^Updated \d{2}:\d{2}$/.test(document.querySelector('#auth-message')?.textContent ?? ''));
    assert.equal(new URL(page.url()).pathname, '/sources');
    assert.equal(await page.locator('#source-health tbody tr').count(), 11);

    step = `${scope}: Settings edits made during a refresh also block reload`;
    await page.goto('/settings');
    await page.locator('#settings-form').waitFor();
    const input = page.locator('input[name="goalOrdersPerDay"]');
    const changedGoal = String(Number(await input.inputValue()) + 1);
    let navigations = 0, settingsReads = 0;
    page.on('framenavigated', () => { navigations += 1; });
    page.on('request', request => { if (new URL(request.url()).pathname === '/settings') settingsReads += 1; });
    let settingsRequested!: () => void, releaseSettings!: () => void;
    const settingsRefreshRequest = new Promise<void>(resolve => { settingsRequested = resolve; });
    const settingsResponseAllowed = new Promise<void>(resolve => { releaseSettings = resolve; });
    await page.route('**/settings', async route => {
      const response = await route.fetch();
      settingsRequested();
      await settingsResponseAllowed;
      await route.fulfill({ response });
    }, { times: 1 });
    await pullGesture(page, 140);
    await settingsRefreshRequest;
    await input.fill(changedGoal);
    releaseSettings();
    await page.waitForFunction(() => document.querySelector('#settings-message')?.textContent === 'Save or discard your changes first');
    await page.locator('#pull-refresh').waitFor({ state: 'hidden' });
    assert.equal(navigations, 0);
    assert.equal(await input.inputValue(), changedGoal);

    step = `${scope}: Settings existing unsaved edits block even the refresh read`;
    const beforeDirtyPull = settingsReads;
    await pullGesture(page, 140);
    await page.waitForFunction(() => document.querySelector('#settings-message')?.textContent === 'Save or discard your changes first');
    assert.equal(navigations, 0);
    assert.equal(settingsReads, beforeDirtyPull);
    assert.equal(await input.inputValue(), changedGoal);
    assert.equal(errors.length, 0);
    assert.equal(externalRequests, 0);
  } finally { await mobile.close(); }

  step = `${scope}: a normal touch browser tab has no pull indicator`;
  const tab = await browser.newContext({ baseURL: origin, viewport: viewports[0], hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    await tab.addCookies(await signedIn.cookies());
    const page = await tab.newPage();
    await page.goto('/');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    assert.equal(await page.locator('#pull-refresh').count(), 0);
    let fetches = 0;
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/dashboard') fetches += 1; });
    await pullGesture(page, 140);
    assert.equal(fetches, 0);
    assert.equal(await page.locator('#pull-refresh').count(), 0);
  } finally { await tab.close(); }
}

async function run(): Promise<void> {
  const origin = process.env.APP_ORIGIN;
  const setupPhrase = process.env.DASHBOARD_SETUP_CODE;
  if (!origin || !setupPhrase) {
    throw new Error('APP_ORIGIN and DASHBOARD_SETUP_CODE must be provided by the test runner');
  }

  step = 'launch Chromium';
  const browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
  });
  try {
    const context = await browser.newContext({ baseURL: origin, reducedMotion: 'reduce' });
    await installMarketUpdateHook(context);
    // Older builds saved this preference. It must no longer change any screen.
    await context.addInitScript(() => {
      if (location.protocol === 'http:' || location.protocol === 'https:') localStorage.setItem('pulse-theme', 'light');
    });
    const scriptErrors: string[] = [];
    const consoleErrors: string[] = [];
    let externalRequests = 0;
    let rejectingAuthentication = false;
    let loadedFonts = 0;
    let eventStreams = 0;
    context.on('page', (opened) => {
      opened.on('pageerror', (error) => {
        const frames = error.stack?.match(/\/assets\/[a-z-]+\.js:\d+:\d+/g) ?? [];
        scriptErrors.push(`Browser script error during ${step}${frames.length ? ` at ${frames.join(', ')}` : ''}`);
      });
      opened.on('console', (message) => {
        if (message.type() !== 'error') return;
        // The security checks below deliberately cause failed HTTP requests.
        const location = message.location().url;
        if (rejectingAuthentication && location && new URL(location, origin).pathname === '/auth/login/verify'
          && message.text().includes('400')) return;
        consoleErrors.push('Unexpected browser console error');
      });
    });
    context.on('response', (response) => {
      if (response.request().resourceType() === 'font' && response.ok()) loadedFonts += 1;
      if (new URL(response.url()).pathname === '/api/events' && response.ok()
        && response.headers()['content-type']?.startsWith('text/event-stream')) eventStreams += 1;
    });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(origin).origin) {
        externalRequests += 1;
        await route.abort('blockedbyclient');
      } else await route.continue();
    });
    const page = await context.newPage();
    let dashboardFetches = 0;
    let heroFetches = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/dashboard') dashboardFetches += 1;
      if (new URL(request.url()).pathname === '/api/hero') heroFetches += 1;
    });

    step = 'check public health and authentication gate';
    const health = await context.request.get('/health');
    assert.equal(health.status(), 200);
    const healthBody = await health.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(healthBody), ['status']);
    assert.equal(healthBody.status, 'ok');
    await page.goto('/');
    await page.waitForURL('**/login');
    assert.equal(await page.locator('#source-health').count(), 0);
    assert.equal(await page.locator('#hero').count(), 0);
    await page.goto('/sources');
    await page.waitForURL('**/login');
    await page.goto('/settings');
    await page.waitForURL('**/login');
    await page.goto('/scorecard');
    await page.waitForURL('**/login');
    assert.equal((await context.request.get('/api/dashboard')).status(), 401);
    assert.equal((await context.request.get('/api/settings')).status(), 401);
    assert.equal((await context.request.get('/api/hero?from=2026-09-20&to=2026-09-24')).status(), 401);
    let loginAppearance: string | undefined;
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const preference of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: preference });
        const appearance = await assertDarkAppearance(page);
        if (loginAppearance) assert.equal(appearance, loginAppearance);
        loginAppearance = appearance;
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
    }

    step = 'prepare a real virtual passkey';
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });

    step = 'register this device';
    await page.getByText('Add a device', { exact: true }).click();
    // evaluate avoids including a phrase in Playwright's locator call logs on failure.
    await page.evaluate((phrase) => {
      const input = document.querySelector<HTMLInputElement>('#setup-code');
      if (!input) throw new Error('Setup field missing');
      input.value = phrase;
    }, setupPhrase);
    await page.getByRole('button', { name: 'Add this device', exact: true }).click();
    await page.waitForURL(new URL('/', origin).href);
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    assert.equal(await page.locator('.sample-banner').count(), 0);
    assert.equal(await page.locator('#shopify-checks').count(), 0);
    assert.doesNotMatch(await page.locator('main').innerText(), /Shopify checks and sample previews are shown separately\./);
    const currentUkHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    const greeting = currentUkHour >= 5 && currentUkHour < 12 ? 'Morning' : currentUkHour >= 12 && currentUkHour < 18 ? 'Afternoon' : 'Evening';
    assert.equal(await page.locator('#greeting').innerText(), `${greeting}, Will.`);
    assert.doesNotMatch(await page.locator('main').innerText(), /Meta campaign not assigned/i);
    await showAccountMenu(page);
    assert.equal(await page.locator('#settings-count').innerText(), '1');
    await hideAccountMenu(page);
    const cookies = await context.cookies();
    const thirtyDaysFromNow = Date.now() / 1000 + 30 * 24 * 60 * 60;
    assert.ok(cookies.some((cookie) => cookie.httpOnly && cookie.sameSite === 'Strict'
      && Math.abs(cookie.expires - thirtyDaysFromNow) < 60));

    step = 'check dark-only dashboard at phone and desktop widths';
    const snapshot = await dashboardSnapshot(context);
    let dashboardAppearance: string | undefined;
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const preference of ['dark', 'light'] as const) {
        step = `check dashboard at ${viewport.width}px with ${preference} browser preference`;
        await page.emulateMedia({ colorScheme: preference, reducedMotion: 'reduce' });
        const appearance = await assertDarkAppearance(page, true);
        if (dashboardAppearance) assert.equal(appearance, dashboardAppearance);
        dashboardAppearance = appearance;
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/pulse-stage1b-${viewport.width}-${preference}.png` });
        await showAccountMenu(page);
        assert.equal(await page.locator('#hero').isVisible(), true);
        assert.equal(await page.getByRole('button', { name: 'Sign out', exact: true }).isVisible(), true);
        await hideAccountMenu(page);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await assertHeroLayout(page);
        await checkMarketHero(page, snapshot as unknown as FullDashboardSnapshot, viewport.width);
        await showSampleDials(page);
        await checkHomeChapters(page);
        if (process.env.PULSE_SCREENSHOT_DIR) await page.locator('#hero').screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/hero-profit-${viewport.width}-${preference}.png` });
        await assertLocalFonts(page);
        await assertSampleTextStyles(page);
        await assertUnbuiltActions(page);
        const order = await page.evaluate(() => {
          const reviews = document.querySelector('#reviews')!;
          const tests = document.querySelector('#tests')!;
          return Boolean(reviews.compareDocumentPosition(tests) & Node.DOCUMENT_POSITION_FOLLOWING)
            && reviews.getBoundingClientRect().bottom <= tests.getBoundingClientRect().top;
        });
        assert.equal(order, true);
        for (const period of periods) {
          step = `check ${period} metrics at ${viewport.width}px with ${preference} browser preference`;
          await page.locator(`#period [data-period="${period}"]`).click();
          await assertHero(page, snapshot, period);
        }
        step = `check sample ad spend and market cost per order at ${viewport.width}px`;
        await page.locator('#period [data-period="today"]').click();
        await assertHero(page,snapshot,'today');
        assert.equal((snapshot.hero.today.spend as HeroMetric).n, 652.60);
        step = 'check sample spend provenance';
        assert.match(await page.locator('#hero [data-k="spend"] .ss').innerText(), /Sample ad spend/);
        assert.equal(await page.locator('#hero [data-k="spend"]').getAttribute('data-source'), 'meta google-ads tiktok');
        await page.locator('#hero [data-k="spend"]').click();
        step = 'check ad spend detail split';
        const spendSheet = (await page.locator('#sheet').textContent()) ?? '';
        for (const split of ['Meta ours', 'Meta Freelancer', 'Google', 'TikTok', 'Unknown market']) assert.ok(spendSheet.includes(split));
        step = 'check hourly realignment in spend sheet';
        assert.match(spendSheet, /hours re-aligned to UK time/);
        step = 'check Google lag in spend sheet';
        assert.match(spendSheet, /Google can lag about 3 hours/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator('#sh-x').click();
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/ad-spend-${viewport.width}.png` });
        step = `check shipping income in margin detail at ${viewport.width}px`;
        await page.locator('#hero [data-k="margin"]').click();
        const marginRows = await page.locator('#sh-extra dt').allTextContents();
        const shippingIndex = marginRows.indexOf('Shipping charged');
        assert.ok(shippingIndex >= 0);
        assert.equal(marginRows[shippingIndex + 1], 'Fulfilment');
        assert.equal(await page.locator('#sh-extra dt:text-is("Shipping charged") + dd').innerText(),
          (snapshot.hero.today.margin as HeroMetric).d?.extra?.find(([key]) => key === 'Shipping charged')?.[1]);
        assert.match(await page.locator('#sh-why').innerText(), /shipping income.*fulfilment includes postage/i);
        assert.match(await page.locator('#sh-rule').innerText(), /shipping refunds are deducted net of tax on their refund UK day/);
        assert.doesNotMatch(await page.locator('#sh-rule').innerText(), /shipping refunds not yet deducted/);
        step = `check daily overhead shares in margin detail at ${viewport.width}px`;
        assert.ok(marginRows.includes('Overheads'));
        const overheads = page.locator('#sh-extra dt:text-is("Overheads") + dd');
        assert.equal(await overheads.innerText(),
          (snapshot.hero.today.margin as HeroMetric).d?.extra?.find(([key]) => key === 'Overheads')?.[1]);
        assert.match(await overheads.innerText(), /3 items, spread daily across each month/);
        for (const name of ['Software subscriptions', 'Accountant', 'Office rent']) {
          const item = page.locator(`#sh-extra dt:text-is("${name}") + dd`);
          assert.match(await item.innerText(), /^£\d+\.\d{2}$/);
          assert.equal(await item.innerText(),
            (snapshot.hero.today.margin as HeroMetric).d?.extra?.find(([key]) => key === name)?.[1]);
        }
        assert.match(await page.locator('#sh-why').innerText(), /after overheads/i);
        assert.match(await page.locator('#sh-src').innerText(), /sample data/i);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/margin-shipping-${viewport.width}.png` });
        const marginBreakdown = await page.locator('#sh-extra dt, #sh-extra dd').allTextContents();
        await page.locator('#sh-x').click();
        step = `check Net profit uses the margin breakdown at ${viewport.width}px`;
        await page.locator('#hero [data-k="profit"]').click();
        assert.equal(await page.locator('#sh-title').innerText(), 'Net profit');
        assert.deepEqual(await page.locator('#sh-extra dt, #sh-extra dd').allTextContents(), marginBreakdown);
        assert.equal(await page.locator('#sh-extra dt').last().textContent(), 'Net profit');
        assert.equal(await page.locator('#sh-extra dd').last().innerText(),
          (snapshot.hero.today.profit as HeroMetric).d?.extra?.at(-1)?.[1]);
        assert.match(await page.locator('#sh-extra dd').last().innerText(), /£/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator('#sh-x').click();
        step = `check date picker at ${viewport.width}px with ${preference} browser preference`;
        await page.locator('#hero [data-k="contribution"]').click();
        assert.equal(await page.locator('#sh-title').innerText(), 'Contribution');
        assert.deepEqual(await page.locator('#sh-extra dt').allTextContents(), ['Net sales', 'Shipping income net of tax', 'Shipping refunds', 'Landed cost', 'Fulfilment', 'Payment fees', 'Contribution', 'After ad spend', 'Contribution an order']);
        assert.deepEqual(await page.locator('#sh-extra dd').allTextContents(), (snapshot.hero.today.contribution as HeroMetric).d!.extra!.map(([, value]) => value));
        assert.match(await page.locator('#sh-src').innerText(), /sample data/i);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.PULSE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/contribution-sheet-${viewport.width}-${preference}.png` });
        await page.locator('#sh-x').click();
        await checkDatePicker(page, context, snapshot, viewport.width);
        step = `check browser errors after dates at ${viewport.width}px (${scriptErrors.length} script, ${consoleErrors.length} console, ${externalRequests} external)${scriptErrors[0] ? `: ${scriptErrors[0]}` : ''}`;
        assert.equal(scriptErrors.length, 0);
        assert.equal(consoleErrors.length, 0);
        assert.equal(externalRequests, 0);
      }
    }
    assert.ok(loadedFonts >= 2);
    step = 'ignore a custom-range response that arrives after Escape';
    await page.locator('#period [data-period="today"]').click();
    const delayedModel = await rangeModel(context, '2026-09-20', '2026-09-24');
    let captured!: () => void, release!: () => void, completed!: () => void;
    const capturedRequest = new Promise<void>((resolve) => { captured = resolve; });
    const releaseResponse = new Promise<void>((resolve) => { release = resolve; });
    const completedResponse = new Promise<void>((resolve) => { completed = resolve; });
    await page.route('**/api/hero?**', async (route) => {
      captured();
      await releaseResponse;
      try { await route.fulfill({ status: 200, json: delayedModel }); }
      finally { completed(); }
    }, { times: 1 });
    await page.locator('#pickbtn').click();
    await selectCalendarDay(page, '2026-09-20');
    await selectCalendarDay(page, '2026-09-24');
    await page.locator('#pkgo').click();
    await capturedRequest;
    await page.keyboard.press('Escape');
    release();
    await completedResponse;
    await assertHero(page, snapshot, 'today');
    assert.equal(await page.locator('#picker').isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'pickbtn');
    step = 'check a saved light preference cannot change the dark dashboard';
    await page.reload();
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    assert.equal(await assertDarkAppearance(page, true), dashboardAppearance);

    step = 'check navigation, dial decks, search and detail sheets';
    await page.locator('[data-go="tests"]').click();
    assert.equal(await page.locator('[data-go="tests"]').getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('#score,[data-st]').count(), 0, 'the Live / Wins / Coming up panel left Home on 12 Nov 2026');
    for (const deck of ['ads', 'store', 'growth', 'stock']) {
      await page.locator(`#tabs [data-tab="${deck}"]`).click();
      assert.equal(await page.locator(`#tabs [data-tab="${deck}"]`).getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator(`[data-panel="${deck}"]`).isVisible(), true);
      assert.ok(await page.locator(`[data-panel="${deck}"] .tile`).count() > 0);
    }
    await page.locator('#q').fill('Google');
    const searchResults = page.locator('[data-panel] .tile:visible');
    assert.ok(await searchResults.count() > 0);
    for (const result of await searchResults.all()) assert.match(await result.innerText(), /Google/i);
    await page.locator('#q').fill('a dial that does not exist');
    assert.equal(await page.locator('[data-panel] .tile:visible').count(), 0);
    await page.locator('#q').fill('');
    await page.locator('#hero [data-k="net"]').click();
    assert.equal(await page.locator('#sheet').isVisible(), true);
    for (const selector of ['#sh-title', '#sh-why', '#sh-rule', '#sh-src']) {
      assert.ok((await page.locator(selector).textContent())?.trim());
    }
    await page.locator('#sh-x').click();
    assert.equal(await page.locator('#sheet').isVisible(), false);

    step = 'check source mutations are unavailable';
    const mutations = page.locator('button[data-unbuilt], [data-act], [data-call]');
    assert.equal(await mutations.count(), 1, 'Only the disabled experiment Call remains after removing static sample decisions');
    for (const button of await mutations.all()) {
      assert.equal(await button.isDisabled(), true);
      assert.ok((await button.textContent())?.trim());
    }
    await assertUnbuiltActions(page);
    await page.locator('#tabs [data-tab="ads"]').click();
    await showSampleDials(page);
    await page.locator('#livesets').click();
    await assertSampleTextStyles(page);
    await assertUnbuiltActions(page);
    assert.equal(await page.locator('#sheet [data-unbuilt]').count(), 0);
    await page.locator('#sh-x').click();

    step = 'check Series 1 sell-out pace card, signed daily facts and editable target sheets';
    await checkSeriesPace(context);

    step = 'check unknown pace has a neutral reason and only measured zero pace pins left';
    await checkSeriesPaceWaiting(context);

    step = 'check sample reviews, low-star sheets, greeting and recovered empty state';
    await checkReviews(context);

    step = 'check measured health, drop line and weakest-gauge actions at phone and desktop widths';
    await checkDrops(context);
    await checkHourly(context);
    await checkSalesRoad(context);
    await checkMetaAttribution(context);

    step = 'check compact Home budgets and re-rendered actions on the dense fixture';
    await checkHomeCompact(context);
    step = 'check Kits cards, folded rows, sheet orders, sample boundaries and reduced motion';
    await checkKits(context);
    step = 'check the Kits page timeline, shared cards, suppliers and private navigation';
    await checkKitsPage(context);
    step = 'check Google tiles, independent live promotion and market choices';
    await checkGoogleWidgets(context);
    step = 'check separate Shopify and Mailchimp views, sample flow labels and audience promotion';
    await checkMailchimpWidgets(context);

    step = 'check creative pictures, playing media, windows and gallery filters at phone and desktop widths';
    await checkCreatives(context);
    step = 'check compact Library groups and bounded ad-page retry and selection races';
    await checkCreativeLazyAds(context);
    step = 'check ad-set decisions and Ads table in both widths and colour preferences';
    for(const viewport of viewports) for(const colorScheme of ['light','dark'] as const) {
      const adsPage=await context.newPage();await adsPage.setViewportSize(viewport);await adsPage.emulateMedia({colorScheme});
      await checkAdSets(adsPage,origin);await adsPage.close();
    }
    step = 'check monthly scorecard, source labels and market controls at phone and desktop widths';
    await checkScorecard(context);
    step = "stock planner and account navigation at phone and desktop widths";
    await checkStockPlanner(context);
    step = "Ask samples, sources and escaped answer at phone and desktop widths";
    await checkAsk(context);
    step = 'check the signed-in Handover shell at phone and desktop widths';
    await checkHandoverBase(context);
    step = 'check stored Customer service tickets, private fields and safe links on Handover';
    await checkHandoverGorgias(context);
    step = 'check Waiting on others local actions, manual drafts and safe refresh';
    await checkWaitingOn(context);
    step = 'check Issues reasons, private cases, stored pagination and sample boundaries';
    await checkIssues(context);
    step = 'check Morning Watch links to the page that holds each open need';
    await checkMorningHandover(context);
    step = 'check shared Next up strip, local persistence and accessible modal at phone and desktop widths';
    await checkTicker(context);

    step = 'check same-origin manifest and installation icons';
    await checkManifest(page, context, origin);

    step = 'check Settings persistence, audit and live dashboard update';
    await page.locator('#period [data-period="7d"]').click();
    await page.locator('#tabs [data-tab="stock"]').click();
    await showSampleDials(page);
    await hideAccountMenu(page);
    assert.ok(eventStreams > 0);
    const beforeUpdate = { url: page.url(), scroll: await page.evaluate(() => window.scrollY), fetches: dashboardFetches };
    step = 'check recent actor choices and local-only edits';
    await checkActorSettings(context);
    await checkInboundSettings(context);
    const settingsPage = await context.newPage();
    step = 'load the Settings form';
    await settingsPage.goto('/settings');
    await settingsPage.locator('#settings-form').waitFor();
    await settingsPage.setViewportSize(viewports[0]!);
    step = 'check sell-out Settings dates, persistence and sample independence';
    await checkSeriesPaceSettings(settingsPage, context);
    step = 'check creative Settings round-trips and read-only feature states';
    await checkCreativeSettings(settingsPage, context);
    await settingsPage.locator('summary').filter({ hasText: 'Ad spend' }).click();
    for (const name of ['metaAdAccountId', 'googleCustomerId', 'googleLoginCustomerId', 'tiktokAdvertiserId']) {
      assert.equal(await settingsPage.locator(`input[name="${name}"]`).inputValue(), '');
      assert.equal(await settingsPage.locator(`input[name="${name}"]`).getAttribute('required'), null);
    }
    step = 'check automatically listed campaigns and local owner confirmation';
    await checkCampaignOwners(settingsPage, context, page);
    assert.equal(await settingsPage.locator('[data-settings-list="expectedGoogleCampaigns"] .setting-row').count(), 0);
    step = 'add named overheads, remove one and retain correctly numbered month fields';
    const overheads = settingsPage.locator('[data-settings-list="overheads"]');
    assert.equal(await settingsPage.locator('input[name="monthlyOverheadsGbp"]').count(), 0);
    assert.equal(await overheads.locator('.setting-row').count(), 0);
    const currentMonth = await settingsPage.evaluate(() => {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
      return `${parts.find(part => part.type === 'year')!.value}-${parts.find(part => part.type === 'month')!.value}`;
    });
    await overheads.locator('[data-add-row]').click();
    await settingsPage.locator('input[name="overheads.0.name"]').fill('Browser sample removed');
    await settingsPage.locator('input[name="overheads.0.monthlyGbp"]').fill('12.34');
    const monthInput = settingsPage.locator('input[name="overheads.0.startMonth"]');
    assert.equal(await monthInput.getAttribute('type'), 'month');
    await monthInput.fill(currentMonth);
    await settingsPage.locator('input[name="overheads.0.endMonth"]').fill(currentMonth);
    assert.equal(await settingsPage.locator('[data-overheads-total]').innerText(), 'Total this month: £12.34');
    await overheads.locator('[data-add-row]').click();
    await settingsPage.locator('input[name="overheads.1.name"]').fill('Browser sample retained');
    await settingsPage.locator('input[name="overheads.1.monthlyGbp"]').fill('20.01');
    assert.equal(await settingsPage.locator('[data-overheads-total]').innerText(), 'Total this month: £32.35');
    await overheads.locator('.setting-row').first().locator('[data-remove-row]').click();
    assert.equal(await overheads.locator('.setting-row').count(), 1);
    assert.equal(await settingsPage.locator('input[name="overheads.0.name"]').inputValue(), 'Browser sample retained');
    assert.equal(await settingsPage.locator('input[name="overheads.0.startMonth"]').getAttribute('type'), 'month');
    assert.equal(await settingsPage.locator('input[name="overheads.1.name"]').count(), 0);
    assert.equal(await settingsPage.locator('[data-overheads-total]').innerText(), 'Total this month: £20.01');
    assert.match(await overheads.innerText(), /Each item is spread evenly over the days of its month\./);
    await settingsPage.locator('summary').filter({ hasText: 'Costs & dispatch' }).click();
    assert.match(await settingsPage.locator('[data-settings-list="startingCogs"]').innerText(), /Shopify · sample data: £3\.45/);
    assert.match(await settingsPage.locator('[data-settings-list="startingCogs"]').innerText(), /Shopify · sample data: no cost set · last seen/);
    assert.match(await settingsPage.locator('[data-settings-list="startingCogs"]').innerText(), /Not in Shopify/);
    assert.match(await settingsPage.locator('[data-settings-list="startingCogs"]').innerText(), /fallback/);
    assert.equal(await settingsPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    let settingsAppearance: string | undefined;
    for (const viewport of viewports) {
      await settingsPage.setViewportSize(viewport);
      for (const preference of ['dark', 'light'] as const) {
        await settingsPage.emulateMedia({ colorScheme: preference });
        const appearance = await assertDarkAppearance(settingsPage, true);
        if (settingsAppearance) assert.equal(appearance, settingsAppearance);
        settingsAppearance = appearance;
        assert.equal(await settingsPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
    }
    await settingsPage.locator('summary').filter({ hasText: 'Ad rules' }).click();
    const setting = settingsPage.locator('input[name="blendedMetaTripwireGbp"]');
    const initialBar = Number(await setting.inputValue());
    assert.ok(Number.isFinite(initialBar));
    const updatedBar = initialBar === 31 ? 32 : 31;
    await setting.fill(String(updatedBar));
    step = 'save the changed Settings tripwire';
    const settingsSaved = settingsPage.waitForResponse((response) => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'POST');
    await settingsPage.locator('#settings-save').click();
    assert.equal((await settingsSaved).status(), 200);
    step = 'apply the Settings tripwire to the existing dashboard over SSE';
    await page.waitForFunction((bar) => document.querySelector('[data-k="ukcpo"] .ds')?.textContent?.includes(`bar £${bar}`), updatedBar);
    assert.equal(page.url(), beforeUpdate.url);
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - beforeUpdate.scroll) <= 2);
    assert.equal(dashboardFetches, beforeUpdate.fetches);
    assert.equal(await page.locator('#period [data-period="7d"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#tabs [data-tab="stock"]').getAttribute('aria-selected'), 'true');
    assert.equal(await assertDarkAppearance(page, true), dashboardAppearance);
    await assertSampleTextStyles(page);
    await assertUnbuiltActions(page);
    step = 'check the saved Settings value persists in the API and form';
    const saved = await context.request.get('/api/settings');
    assert.equal(saved.status(), 200);
    const savedValues = (await saved.json() as { values: { blendedMetaTripwireGbp: number; overheads: Array<Record<string, unknown>> } }).values;
    assert.equal(savedValues.blendedMetaTripwireGbp, updatedBar);
    assert.deepEqual(savedValues.overheads, [{ name: 'Browser sample retained', monthlyGbp: 20.01, startMonth: '', endMonth: '' }]);
    await settingsPage.reload();
    assert.equal(await settingsPage.locator('input[name="blendedMetaTripwireGbp"]').inputValue(), String(updatedBar));
    assert.equal(await settingsPage.locator('input[name="overheads.0.name"]').inputValue(), 'Browser sample retained');
    assert.equal(await settingsPage.locator('input[name="overheads.0.monthlyGbp"]').inputValue(), '20.01');
    step = 'check the changed Settings field appears in the audit log';
    await settingsPage.goto('/audit');
    assert.match(await settingsPage.locator('#audit-log').innerText(), /blendedMetaTripwireGbp/);
    assert.match(await settingsPage.locator('#audit-log').innerText(), /overheads/);
    assert.match(await settingsPage.locator('#audit-log').innerText(), /metaOwners/);
    await settingsPage.close();

    step = 'check fulfilment costs at phone and desktop widths';
    const fulfilmentPage = await context.newPage();
    const inventedExport = await readFile(new URL('../test/fixtures/fulfilment/sample.csv', import.meta.url));
    for (const viewport of viewports) {
      await fulfilmentPage.setViewportSize(viewport);
      await fulfilmentPage.goto('/fulfilment');
      await checkFulfilmentChapter(fulfilmentPage);
      await fulfilmentPage.locator('#export-file').waitFor();
      step = `check fulfilment banner at ${viewport.width}px`;
      assert.match(await fulfilmentPage.locator('.sample-banner').innerText(), /Sample data/);
      step = `check fulfilment averages at ${viewport.width}px`;
      assert.match(await fulfilmentPage.locator('.fulfilment-glance').innerText(), /USD as exported/);
      step = `preview fulfilment CSV at ${viewport.width}px`;
      const before = await (await context.request.get('/api/fulfilment')).json() as { recent: unknown[]; lastUpload: { id: string } };
      await fulfilmentPage.locator('#export-file').setInputFiles({ name: 'invented.csv', mimeType: 'text/csv', buffer: inventedExport });
      await fulfilmentPage.locator('#confirm-upload').waitFor({ state: 'visible' });
      step = `check parsed fulfilment rows at ${viewport.width}px`;
      const fixtureDates = inventedExport.toString().trim().split('\n').slice(1).map(row=>row.split(',')[0]!.slice(0,10)).sort();
      assert.equal(await fulfilmentPage.locator('#coverage-copy').innerText(), `This is the complete export for ${fixtureDates[0]} to ${fixtureDates.at(-1)}, including days with no despatches.`);
      assert.equal(await fulfilmentPage.locator('#complete-period').isChecked(), false);
      assert.equal(await fulfilmentPage.locator('#upload-preview tbody tr').count(), 41);
      assert.match(await fulfilmentPage.locator('#upload-preview').innerText(), /Unmatched order numbers: 99999999/);
      assert.match(await fulfilmentPage.locator('#upload-preview').innerText(), /Unknown service/);
      assert.match(await fulfilmentPage.locator('#upload-preview').innerText(), /Rows left out, not saved: row 43 ABC000001 \(Returned before despatch\), not a Shopify order number/);
      assert.match(await fulfilmentPage.locator('#upload-status').innerText(), /Nothing saved/);
      const after = await (await context.request.get('/api/fulfilment')).json() as typeof before;
      assert.equal(after.lastUpload.id, before.lastUpload.id);
      step = `check fulfilment page width at ${viewport.width}px`;
      if (process.env.PULSE_SCREENSHOT_DIR) await fulfilmentPage.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/fulfilment-screen-${viewport.width}.png` });
      assert.equal(await fulfilmentPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.PULSE_SCREENSHOT_DIR) await fulfilmentPage.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/fulfilment-preview-${viewport.width}.png` });
      await fulfilmentPage.locator('#cancel-upload').click();
      assert.match(await fulfilmentPage.locator('#upload-status').innerText(), /Cancelled/);
      await fulfilmentPage.locator('#model-open').click();
      assert.equal(await fulfilmentPage.locator('#model-detail').isVisible(), true);
      assert.match(await fulfilmentPage.locator('#model-detail').innerText(), /Estimate replaced/);
      if (process.env.PULSE_SCREENSHOT_DIR) await fulfilmentPage.screenshot({ path: `${process.env.PULSE_SCREENSHOT_DIR}/fulfilment-detail-${viewport.width}.png` });
      await fulfilmentPage.locator('#model-close').click();
    }
    step = 'confirm an idempotent fulfilment re-upload in the browser';
    await fulfilmentPage.locator('#export-file').setInputFiles({ name: 'invented.csv', mimeType: 'text/csv', buffer: inventedExport });
    await fulfilmentPage.locator('#confirm-upload').waitFor({ state: 'visible' });
    await fulfilmentPage.locator('#confirm-upload').click();
    await fulfilmentPage.waitForFunction(() => document.querySelector('#upload-status')?.textContent?.includes('Saved 0 parcels; skipped 41 duplicates'));
    await fulfilmentPage.close();

    step = 'keep a custom date range unchanged during a Settings SSE update';
    await applyCalendarRange(page, '2026-09-20', '2026-09-24');
    const customModel = await assertCustomRange(page, context, '2026-09-20', '2026-09-24');
    const beforeCustomUpdate = {
      heroFetches, fetches: dashboardFetches, updated: await page.locator('html').getAttribute('data-updated-at'),
      tiles: await page.locator('#hero .tile[data-k]').evaluateAll((tiles) => tiles.map((tile) => tile.outerHTML)),
    };
    const currentSettings = await (await context.request.get('/api/settings')).json() as { version: number; values: Record<string, unknown> };
    currentSettings.values.blendedMetaTripwireGbp = updatedBar + 1;
    const update = await context.request.post('/api/settings', { headers: { Origin: origin }, data: currentSettings });
    assert.equal(update.status(), 200);
    await page.waitForFunction((previous) => document.documentElement.dataset.updatedAt !== previous, beforeCustomUpdate.updated);
    await assertHeroModel(page, customModel);
    assert.deepEqual(await page.locator('#hero .tile[data-k]').evaluateAll((tiles) => tiles.map((tile) => tile.outerHTML)), beforeCustomUpdate.tiles);
    assert.equal(heroFetches, beforeCustomUpdate.heroFetches, 'SSE must not fetch a custom range automatically');
    assert.equal(dashboardFetches, beforeCustomUpdate.fetches);
    assert.equal(await page.locator('#pickbtn').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#picklbl').textContent(), customModel.short);
    assert.equal(await page.locator('#tabs [data-tab="stock"]').getAttribute('aria-selected'), 'true');

    step = 'check authenticated source health remains available';
    await page.goto('/sources');
    await page.locator('#source-health tbody tr').last().waitFor();
    assert.equal(await page.locator('#source-health tbody tr').count(), 11);
    step = 'check gross-history progress beside unchanged Shopify Healthy at phone and desktop widths';
    await checkGrossHistoryProgress(context);
    step = 'check source and mode summary is the first Source health panel';
    assert.equal(await page.locator('main section').first().getAttribute('id'), 'source-summary');
    assert.match(await page.locator('#source-summary').innerText(), /Ad spend uses separately labelled source connections/);
    assert.match(await page.locator('#source-summary').innerText(), /sample data/i);
    const sourceChecks = (await dashboardSnapshot(context)).shopify!.checks;
    const watchdogPanel = page.locator('#shopify-watchdogs');
    step = 'check moved Source health watchdog list, passing count and time';
    assert.equal(await watchdogPanel.locator('li').count(), sourceChecks.length);
    assert.match(await watchdogPanel.innerText(), new RegExp(`${sourceChecks.filter(check => check.status === 'pass').length}.*${sourceChecks.length}.*passing`, 'i'));
    const checkedAt = await watchdogPanel.locator('time').getAttribute('datetime');
    assert.ok(checkedAt && Number.isFinite(Date.parse(checkedAt)));
    const metaRow = page.locator('#source-health tbody tr').filter({ has: page.locator('[data-campaign-sync]') });
    assert.equal(await metaRow.count(), 1, 'Meta retains one source row with its secondary campaign state');
    assert.match(await metaRow.locator('[data-campaign-sync]').innerText(), /^Campaigns updated .+/);

    step = 'check the nav clears content on every signed-in page with and without a safe-area inset';
    await checkSafeAreaNavigation(context);

    step = 'check a pound loss in the browser tile, accessible label and detail sheet';
    await checkNegativeProfit(context);

    step = 'check grouped money and counts fit their tiles and radar uses ad source states';
    await checkGroupedDisplay(context);

    step = 'check partial ad spend stays visible on every spend-dependent hero tile';
    await checkPartialAdSpend(context);

    step = 'check the UK greeting turns over while the sample dashboard stays open';
    await checkGreetingRollover(context);

    step = 'check home-screen pull to refresh with trusted touch input';
    await checkPullToRefresh(browser, context, origin);

    step = 'sign out and revoke the browser session';
    await showAccountMenu(page);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL('**/login');
    await page.goto('/audit');
    await page.waitForURL('**/login');

    step = 'sign in using the registered passkey';
    let validAssertion: { response: AuthenticationResponseJSON } | undefined;
    let challengeCookies = '';
    await page.route('**/auth/login/verify', async (route) => {
      validAssertion = route.request().postDataJSON() as { response: AuthenticationResponseJSON };
      challengeCookies = (await route.request().allHeaders()).cookie ?? '';
      await route.continue();
    });
    await page.getByRole('button', { name: 'Sign in with a passkey', exact: true }).click();
    await page.waitForURL(new URL('/', origin).href);
    await page.unroute('**/auth/login/verify');
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    await assertHero(page, await dashboardSnapshot(context), 'today');

    step = 'reject replay of a consumed authentication challenge';
    assert.ok(validAssertion && challengeCookies);
    const sessionBeforeReplay = (await context.cookies()).find((cookie) => cookie.name.endsWith('pulse_session'))?.value;
    assert.ok(sessionBeforeReplay);
    rejectingAuthentication = true;
    const replay = await context.request.post('/auth/login/verify', {
      headers: { Origin: origin, Cookie: challengeCookies }, data: validAssertion,
    });
    assert.equal(replay.status(), 400);
    assert.ok((await context.cookies()).find((cookie) => cookie.name.endsWith('pulse_session'))?.value === sessionBeforeReplay);
    await page.reload();
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    await assertHero(page, await dashboardSnapshot(context), 'today');
    rejectingAuthentication = false;

    step = 'check the audit trail';
    await showAccountMenu(page);
    await page.locator('#account-menu').getByRole('link', { name: 'Audit log', exact: true }).click();
    await page.locator('#audit-log').waitFor();
    assert.ok(await page.locator('#audit-log tbody tr').count() >= 3);
    const auditText = await page.locator('#audit-log').textContent();
    for (const event of ['device added', 'sign in', 'sign out']) {
      assert.ok(auditText?.includes(event));
    }

    step = 'prepare rejection checks while signed out';
    await showAccountMenu(page);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL('**/login');
    rejectingAuthentication = true;
    for (const attack of ['wrong origin', 'invalid signature'] as const) {
      step = `reject authentication with ${attack}`;
      await page.route('**/auth/login/verify', async (route) => {
        const body = route.request().postDataJSON() as { response: AuthenticationResponseJSON };
        const assertion = body.response.response;
        if (attack === 'wrong origin') {
          const clientData = JSON.parse(Buffer.from(assertion.clientDataJSON, 'base64url').toString('utf8')) as Record<string, unknown>;
          clientData.origin = 'https://unrelated.invalid';
          assertion.clientDataJSON = Buffer.from(JSON.stringify(clientData)).toString('base64url');
        } else {
          const signature = Buffer.from(assertion.signature, 'base64url');
          signature[signature.length - 1] = signature[signature.length - 1]! ^ 1;
          assertion.signature = signature.toString('base64url');
        }
        await route.continue({ postData: JSON.stringify(body) });
      });
      const rejected = page.waitForResponse((response) => new URL(response.url()).pathname === '/auth/login/verify');
      await page.getByRole('button', { name: 'Sign in with a passkey', exact: true }).click();
      assert.equal((await rejected).status(), 400);
      await page.waitForFunction(() => Boolean(document.querySelector('#auth-message')?.textContent));
      await page.unroute('**/auth/login/verify');
      assert.ok(!(await context.cookies()).some((cookie) => cookie.name.endsWith('pulse_session')));
      await page.goto('/');
      await page.waitForURL('**/login');
    }

    step = 'confirm valid sign-in still works after rejected assertions';
    await page.getByRole('button', { name: 'Sign in with a passkey', exact: true }).click();
    await page.waitForURL(new URL('/', origin).href);
    await page.locator('html[data-dashboard-ready="true"]').waitFor();
    await assertHero(page, await dashboardSnapshot(context), 'today');
    rejectingAuthentication = false;
    // Morning keeps its required audit entries, so run its many presses after the existing audit checks.
    step = 'check Morning cards, first-screen fit, local answers and the once-per-device daily redirect';
    await checkMorning(context);
    step = 'check Google junk Settings and the sample Morning note';
    await checkGoogleJunk(context);
    step = 'check the HQ brief and unchanged sample Tests chapter';
    await checkHQ(context);
    step = 'check root service worker, device notification controls and one encrypted test delivery';
    await checkPush(context);
    assert.equal(scriptErrors.length, 0);
    assert.equal(consoleErrors.length, 0);
    assert.equal(externalRequests, 0);
    await context.close();
    console.log('Browser checks passed: passkeys and replay/origin/signature rejection; all hero presets and custom dates, eight market-aware cards and the Contribution/Net profit pair, Total, AOV and CAC, chapter headers and measured-only radar actions, correctly signed pound losses and shared breakdown, bounded keyboard calendars, decks, search and details; Series 1 two-market pace card, signed daily sources and snapshot times, sample-disabled target controls, real Settings target save/clear and date previews; named overhead Settings and margin shares; automatic campaign list, sync state, local confirmation and owner changes; Settings persistence and SSE without replacing picked dates; safe-area nav clearance on every signed-in page with normal and simulated top insets; standalone touch refresh, menu counts, excluded controls, failure retention and unsaved edits; UK greeting rollover and moved source status; live sheet labels, audit, local fonts and PWA; dark-only phone/desktop with both browser preferences and no external requests.');
  } finally {
    await browser.close();
  }
}

run().catch((error: unknown) => {
  // Authentication exceptions must never print browser credentials or the setup phrase.
  console.error(`Browser checks failed during: ${step}.`);
  const frames = error instanceof Error ? error.stack?.match(/\/scripts\/[a-z-]+\.ts:\d+:\d+/g) ?? [] : [];
  if (frames.length) console.error(`Check location: ${frames.join(', ')}.`);
  process.exitCode = 1;
});
