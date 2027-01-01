import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { dashboardPage } from '../src/dashboard-view.js';
import { addDays } from '../src/hero-range.js';
import { getSampleDashboard } from '../src/sample-dashboard.js';
import { salesRoadHtml, salesRoadSheetHtml } from '../src/sales-road-view.js';
import { roadModel, salesTargetDefaults, sampleSalesRoad, shortPounds, type SalesRoad } from '../src/sales-target.js';
import { defaultSettings, readSettings, saveSettings, SettingsValidationError, validateSettings } from '../src/settings.js';
import { settingsPage } from '../src/settings-view.js';
import { applyShopifyDashboard } from '../src/shopify/dashboard.js';
import { shopifyHero, type Facts } from '../src/shopify/metrics.js';
import { cleanOrder, type Order } from '../src/shopify/model.js';
import { fixture } from '../src/shopify/sample.js';
import { salesRoad } from '../src/shopify/sales-road.js';
import { createTestDatabase } from './helpers/database.js';

// Every target and sale here is invented. Dates sit in a year the business has no plan for.
const year = 2031;
const targets = [3100, 2800, 6200, 6000, 6200, 6000, 6200, 6200, 6000, 6200, 9000, 9300];
const zeros = (): number[] => Array<number>(12).fill(0);
function road(today: string, through: string, finished: number[], now = 0, extra: Partial<SalesRoad> = {}): SalesRoad {
  const month = Number(today.slice(5, 7)) - 1, done = [...finished, ...zeros()].slice(0, 12);
  return { mode: 'live', status: 'ready', year, today, through, targets, finished: done,
    soFar: done.map((value, index) => index === month ? value + now : value), averageOrder: 50, ...extra };
}
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the line counts finished days only, so a part day never reads as behind', () => {
  const first = roadModel(road('2031-01-01', '2030-12-31', [], 20));
  assert.equal(first.state, 'start'); assert.equal(first.line, 0); assert.equal(first.need, 100); assert.equal(first.needOrders, 2);
  // Ten days at £100 a day is the line; today's £5 changes what is in, never the judgement.
  for (const now of [0, 5, 5000]) {
    const model = roadModel(road('2031-01-11', '2031-01-10', [1000], now));
    assert.equal(model.line, 1000); assert.equal(model.state, 'ahead'); assert.equal(model.gap, 0); assert.equal(model.soFar, 1000 + now);
  }
});

test('on track reaches exactly five percent under the line, and behind starts below it', () => {
  const state = (done: number) => roadModel(road('2031-01-11', '2031-01-10', [done])).state;
  assert.deepEqual([1000.01, 1000, 999.99, 950, 949.99, 0].map(state), ['ahead', 'ahead', 'track', 'track', 'behind', 'behind']);
});

test('finished months count whole, the current month is spread over its own days and the rest is ignored', () => {
  const model = roadModel(road('2031-03-11', '2031-03-10', [3000, 3000, 1000]));
  assert.equal(Math.round(model.line), 3100 + 2800 + 2000);
  assert.equal(model.actual, 7000); assert.equal(model.total, targets.reduce((sum, value) => sum + value, 0));
  assert.equal(Math.round(model.need * 100) / 100, Math.round(5200 / 21 * 100) / 100);
  const newMonth = roadModel(road('2031-02-01', '2031-01-31', [3100]));
  assert.equal(newMonth.line, 3100); assert.equal(newMonth.monthShare, 0); assert.equal(newMonth.need, 100);
  const leap = roadModel({ ...road('2032-02-15', '2032-02-14', [3100, 1400]), year: 2032 });
  assert.equal(Math.round(leap.line * 100) / 100, Math.round((3100 + 2800 * 14 / 29) * 100) / 100);
});

test('a met month and a month without a target never ask for more sales', () => {
  const met = road('2031-01-11', '2031-01-10', [4000]);
  assert.equal(roadModel(met).need, 0); assert.equal(roadModel(met).needOrders, null);
  assert.match(text(salesRoadHtml(met)), /January’s target is in/);
  const blank = road('2031-01-11', '2031-01-10', [400], 0, { targets: [0, ...targets.slice(1)] });
  const html = salesRoadHtml(blank);
  assert.match(text(html), /£400, no target set/); assert.doesNotMatch(html, /Needs|NaN|Infinity/);
  assert.doesNotMatch(salesRoadSheetHtml(blank), /NaN|Infinity/);
});

test('short money keeps three figures and never rounds up to a thousand thousands', () => {
  assert.deepEqual([0, 20.4, 740, 9_999.4, 9_999.5, 12_345, 99_949, 99_950, 415_000, 999_499, 999_500, 1_284_000, 7_000_000, -12_345].map(shortPounds),
    ['£0', '£20', '£740', '£9,999', '£10k', '£12.3k', '£99.9k', '£100k', '£415k', '£999k', '£1M', '£1.28M', '£7M', '-£12.3k']);
});

test('the panel says its state in words and names the last finished day when sales are not fresh', () => {
  const behind = salesRoadHtml(road('2031-01-11', '2031-01-10', [600], 25));
  assert.match(text(behind), /Road to £73.2k △ Behind £400 behind £600 by last night, should be £1,000 January £625 of £3,100 Needs £119 a day , about 2 orders should be J F M/);
  assert.match(behind, /class="chip warn"/); assert.doesNotMatch(behind, /alarm/);
  assert.match(behind, /aria-label="Road to £73.2k. Behind. £400 behind. £600 by last night, should be £1,000. January: £625 of £3,100. Needs £119 a day, about 2 orders. Open month by month."/);
  assert.match(text(salesRoadHtml(road('2031-01-11', '2031-01-08', [900]))), /✓ Ahead £100 ahead £900 by the end of Wed 8 Jan, should be £800/);
  assert.match(text(salesRoadHtml(road('2031-01-01', '2030-12-31', [], 20))), /· Day 1 £20 of £100 Ahead or behind starts tomorrow/);
  assert.match(text(salesRoadHtml(road('2031-01-02', '2030-12-31', [], 20))), /· Starting £20 of £100 Ahead or behind starts once a day has finished/);
  const march = salesRoadHtml(road('2031-03-11', '2031-03-10', [3100, 2799, 1000]));
  assert.equal((march.match(/class="hit"/g) ?? []).length, 1); assert.equal((march.match(/class="miss"/g) ?? []).length, 1);
});

test('without a usable year the panel explains itself and shows no figure', () => {
  for (const [status, words, tag] of [['unset', /Add 2031’s monthly targets in Settings/, 'a'], ['year', /The saved targets are for 2031/, 'a'], ['loading', /Waiting for the full sales history/, 'div']] as const) {
    const html = salesRoadHtml(road('2031-01-11', '2031-01-10', [600], 0, { status }));
    assert.match(html, words); assert.ok(html.startsWith(`<${tag} `)); assert.doesNotMatch(html, /£|<button/);
  }
  assert.equal(salesRoadHtml(undefined), '');
});

test('the sheet lists every month and carries the rule and source', () => {
  const html = salesRoadSheetHtml(road('2031-03-11', '2031-03-10', [3100, 2799, 1000], 50));
  assert.equal((html.match(/<th scope="row">/g) ?? []).length, 12);
  const rows = text(html);
  assert.match(rows, /January £3,100 £3,100 £100 ✓ Hit £3,100/); assert.match(rows, /February £2,800 £5,900 £100 △ Missed £2,799/);
  assert.match(rows, /March £6,200 £12.1k £200 £1,050/); assert.match(rows, /April £6,000 £18.1k £200 –/);
  assert.match(rows, /finished UK days only/); assert.match(rows, /Shopify net sales · live/); assert.doesNotMatch(rows, /Sample data/);
  assert.match(salesRoadSheetHtml(sampleSalesRoad()), /Sample data[\s\S]*Shopify net sales · sample data/);
});

const now = new Date('2031-02-03T10:00:00Z');
const today = '2031-02-03';
const values = { ...defaultSettings(), salesTargetYear: year, salesTargets: targets };
/** One paid order a day from Christmas, at £100 of net sales, from the shared invented order. */
async function facts(options: { polled?: Date | null; ready?: boolean; from?: string; older?: string[]; perDay?: (day: string) => number } = {}): Promise<Facts> {
  const shape = cleanOrder((await fixture('order')).data.order) as Order, from = options.from ?? '2030-12-25', records: Facts['records'] = [];
  for (let day = from; day <= today; day = addDays(day, 1)) for (let index = 0; index < (options.perDay?.(day) ?? 1); index++) {
    records.push({ kind: 'order', data: { ...shape, id: `${shape.id}-${day}-${index}`, day, createdAt: `${day}T08:00:00Z`, paidAt: `${day}T08:00:00Z`, itemsAfterDiscountsPence: 10000, refunds: [] }, fetched_at: now });
  }
  for (const day of options.older ?? []) records.push({ kind: 'sales', data: { day, netSalesPence: 20000 }, fetched_at: now });
  return { mode: 'live', sample: false, counts: {}, pendingWebhooks: 0, failedWebhooks: [], notices: [], geoNotice: null, noticeDetails: [],
    jobs: ['backfill', 'poll', 'sessions', 'inventory', 'reconcile', 'subscriptions'].map(name => ({ name, failures: 0,
      state: name === 'backfill' ? { from, ordersDone: options.ready ?? true, ...(options.older ? { historyDone: true, olderFrom: options.older[0] } : { allOrders: true }) } : {},
      last_success_at: name === 'poll' ? options.polled === undefined ? now : options.polled : now })), records };
}

test('live sales fill each UK month to the penny, and only finished days count towards the line', async () => {
  const read = salesRoad(await facts(), values, today);
  assert.equal(read.status, 'ready'); assert.equal(read.through, '2031-02-02');
  assert.deepEqual(read.finished.slice(0, 3), [3100, 200, 0]); assert.deepEqual(read.soFar.slice(0, 3), [3100, 300, 0]);
  assert.equal(read.averageOrder, 100);
  assert.equal(roadModel(read).state, 'ahead'); assert.equal(Math.round(roadModel(read).line), 3300);
});

test('the tracker adds up to the Net sales tile for the same days', async () => {
  const data = await facts({ perDay: day => Number(day.slice(8)) % 3 });
  const read = salesRoad(data, values, today), hero = shopifyHero(data, today, '2031-01-01', today, values);
  assert.equal(read.soFar.reduce((sum, value) => sum + value, 0), hero.net.n);
});

test('a refund comes off the month it was made in', async () => {
  const data = await facts(), sale = data.records.find(row => row.kind === 'order' && (row.data as Order).day === '2031-01-05')!.data as Order;
  sale.refunds = [{ ...sale.refunds[0], createdAt: '2031-02-02T09:00:00Z', itemsPence: 2500 } as Order['refunds'][number]];
  const read = salesRoad(data, values, today);
  assert.deepEqual(read.finished.slice(0, 2), [3100, 175]);
});

test('a stalled connection holds the judgement at the last day it covered', async () => {
  const read = salesRoad(await facts({ polled: new Date('2031-01-20T23:30:00Z'), perDay: day => day > '2031-01-19' ? 0 : 1 }), values, today);
  assert.equal(read.through, '2031-01-19'); assert.equal(roadModel(read).state, 'ahead');
  // 23:30 UTC in summer is already the next UK day.
  const summer = salesRoad({ ...(await facts({ polled: new Date('2031-06-10T23:30:00Z') })) }, values, '2031-06-20');
  assert.equal(summer.through, '2031-06-10');
});

test('missing history, a first poll still to come and another year give no reading', async () => {
  const status = (data: Facts, settings = values, day = today) => salesRoad(data, settings, day).status;
  assert.equal(status(await facts({ ready: false })), 'loading');
  assert.equal(status(await facts({ polled: null })), 'loading');
  assert.equal(status(await facts({ from: '2031-01-10' })), 'loading', 'The year starts before the history does');
  const older = Array.from({ length: 12 }, (_, index) => addDays('2030-12-29', index));
  const joined = salesRoad(await facts({ from: '2031-01-10', older }), values, today);
  assert.equal(joined.status, 'ready'); assert.equal(joined.finished[0], 9 * 200 + 22 * 100, 'Older daily totals join the detailed orders');
  assert.equal(status(await facts({ from: '2031-01-10', older: older.filter(day => day !== '2031-01-04') })), 'loading', 'One unknown day is not a zero');
  assert.equal(status(await facts(), { ...values, salesTargetYear: year + 1 }), 'year');
  assert.equal(status(await facts(), { ...values, ...salesTargetDefaults() }), 'unset');
});

test('a live dashboard never shows the sample year, and sample mode never uses the saved targets', async t => {
  const db = await createTestDatabase(); t.after(() => db.close());
  assert.equal(getSampleDashboard().road!.mode, 'sample');
  const live = await applyShopifyDashboard(getSampleDashboard(), db, await facts(), values, [], now);
  assert.equal(live.road!.mode, 'live'); assert.deepEqual(live.road!.targets, targets);
  const panel = (html: string) => html.split('id="sales-road">')[1]!.split('<div class="hourly"')[0]!;
  assert.match(panel(dashboardPage(live)), /Road to £73.2k/); assert.doesNotMatch(panel(dashboardPage(live)), /Sample data/);
  const unset = await applyShopifyDashboard(getSampleDashboard(), db, await facts(), defaultSettings(), [], now);
  assert.equal(unset.road!.status, 'unset');
  const sample = await applyShopifyDashboard(getSampleDashboard(), db, { ...await facts(), mode: 'sample', sample: true }, values, [], now);
  assert.deepEqual(sample.road, sampleSalesRoad()); assert.match(panel(dashboardPage(sample)), /Sample data/);
});

test('no real target ships in the code: every month starts at zero', () => {
  assert.deepEqual(defaultSettings().salesTargets, zeros());
});

test('targets validate by month, render in Goals and total the year', () => {
  const defaults = defaultSettings();
  for (const salesTargets of [targets, zeros(), [0.01, ...targets.slice(1)]]) assert.deepEqual(validateSettings({ ...defaults, salesTargets }).salesTargets, salesTargets);
  for (const bad of [-1, 0.001, 100_000_001, NaN, null, '5', undefined]) {
    assert.throws(() => validateSettings({ ...defaults, salesTargets: [...targets.slice(0, 4), bad, ...targets.slice(5)] }),
      (error: unknown) => error instanceof SettingsValidationError && error.fields[0] === 'salesTargets.4');
  }
  for (const salesTargets of [targets.slice(1), [...targets, 1], null, {}]) assert.throws(() => validateSettings({ ...defaults, salesTargets }), SettingsValidationError);
  for (const salesTargetYear of [2025, 2101, 2031.5, '2031']) assert.throws(() => validateSettings({ ...defaults, salesTargetYear }), SettingsValidationError);
  const goals = settingsPage({ version: 0, values: { ...defaults, salesTargets: targets } }).split('Goals &amp; overheads')[1]!.split('</details>')[0]!;
  assert.equal((goals.match(/data-setting-path="salesTargets\.\d+"/g) ?? []).length, 12);
  assert.match(goals, /December \(£\)/); assert.match(goals, /data-sales-target-total>Year total: £73,200\.00</);
});

test('targets live outside the main settings document, fill older ones without writes and audit by month', async t => {
  const db = await createTestDatabase(); t.after(() => db.close());
  const before = await readSettings(db);
  const stored = async () => (await db.query<{ values: Record<string, unknown> }>('SELECT values FROM pulse.settings')).rows[0]!.values;
  assert.deepEqual(before.values.salesTargets, zeros());
  assert.equal((await db.query('SELECT 1 FROM pulse.sales_target_settings')).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM pulse.audit_log')).rowCount, 0);
  const saved = await saveSettings(db, { version: before.version, values: { ...before.values, salesTargetYear: year, salesTargets: targets } }, randomUUID());
  assert.deepEqual([...saved.changedFields].sort(), ['salesTargetYear', ...targets.map((_, month) => `salesTargets.${month}`)].sort());
  assert.deepEqual((await readSettings(db)).values, saved.values);
  // An earlier release rejects keys it does not know, so a revert must still be able to read this document.
  for (const key of ['salesTargetYear', 'salesTargets']) assert.ok(!Object.hasOwn(await stored(), key));
  const other = await saveSettings(db, { version: saved.version, values: { ...saved.values, goalOrdersPerDay: 101 } }, randomUUID());
  assert.deepEqual(other.changedFields, ['goalOrdersPerDay']); assert.deepEqual((await readSettings(db)).values.salesTargets, targets);
  const constraint = async () => (await db.query<{ definition: string }>(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid='pulse.settings_changes'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%goalOrdersPerDay%'`)).rows[0]!.definition;
  const definition = await constraint(), migration = await readFile(new URL('../migrations/081_sales_targets.sql', import.meta.url), 'utf8');
  await db.query(migration); await db.query(migration);
  assert.equal(await constraint(), definition); assert.equal((definition.match(/'salesTargets'/g) ?? []).length, 1);
  assert.deepEqual((await readSettings(db)).values.salesTargets, targets);
  assert.equal((await db.query("SELECT 1 FROM information_schema.table_privileges WHERE table_schema='pulse' AND table_name='sales_target_settings' AND grantee='PUBLIC'")).rowCount, 0);
  await db.query('DROP TABLE pulse.sales_target_settings');
  assert.deepEqual((await readSettings(db)).values.salesTargets, zeros(), 'Settings still load before the migration runs');
});
