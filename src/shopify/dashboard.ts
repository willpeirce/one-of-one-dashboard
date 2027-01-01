import { originalSeriesKey, originalSeriesProductId, originalSeriesSku, seriesMarket, seriesMarkets } from '../series-pace/series.js';
import { attributionDial } from '../ad-spend/attribution.js';
import { googleRisks, metaRisks } from '../ad-spend/risks.js';
import { spendNeeds, type AdHeroInputs } from '../ad-spend/metrics.js';
import type { Database } from '../db.js';
import { addDays, ukToday } from '../hero-range.js';
import { salesRoad } from './sales-road.js';
import type { DashboardSnapshot, Detail, DialModel, Period, State } from '../dashboard-types.js';
import type { Settings } from '../settings.js';
import type { SourceHealth } from '../sources.js';
import { appConfig } from '../config.js';
import { greetingAt } from '../greeting.js';
import { calculateSeriesPace } from '../series-pace/model.js';
import { seriesPaceDates } from '../series-pace/dates.js';
import { readSeriesPaceFacts, retiredSeriesInMarket } from '../series-pace/store.js';
import { sampleSeriesPaceCard, type SeriesPaceEntry } from '../series-pace/presentation.js';
import { formatNumber, formatMetricNumber, formatPounds } from '../money.js';
import { dailyRows, dataset, emailFlow, isLastVisitEmail, isRefill, isUpgrade, isKit, orderNet, ratio, shopifyHero, stockCover, type Facts, type StockCover } from './metrics.js';
import { blankObservation, evaluateWatchdogs, type AdsCheckContext, type Check, type Observation } from './watchdogs.js';
import { isFreeOrder } from './model.js';
import { emailCoverageKnown } from './email-coverage.js';
import { calculateStockGaps, stockGapNeeds } from './stock-gap.js';
import type { GoogleFlagDetail } from '../google-ads/model.js';

export interface DashboardNeed {
  id: string; state: State; title: string; why: string; link: string;
  source: 'shopify' | 'j-and-j' | 'meta' | 'google-ads' | 'mailchimp' | 'tiktok' | 'pulse' | 'gorgias' | 'github-hq';
  sourceMode?: 'sample' | 'live';
  /** A combined local rule certifies its own read rather than borrowing one source's health. */
  readScope?: 'needs:issues';
  figure?: { value: string; label: string };
  googleFlag?: GoogleFlagDetail;
}
export interface ShopifyDashboard {
  mode: 'sample' | 'live'; checks: Check[]; stock: StockCover[];
  needs: DashboardNeed[];
  live: { lastOrder: string; dispatch: string; carts: string };
  detail: Record<string, Detail>;
}
export async function readWatchdogContext(db: Database, facts: Facts) {
  const [observations, holidays] = await Promise.all([
    db.query<{ data: Observation }>('SELECT data FROM pulse.shopify_watchdog_state WHERE mode = $1', [facts.mode]),
    db.query<{ warehouse: string; day: string }>('SELECT warehouse, day::text AS day FROM pulse.bank_holidays'),
  ]);
  return { observation: observations.rows[0]?.data ?? blankObservation(), holidays: holidays.rows };
}
export async function applyShopifyDashboard(snapshot: DashboardSnapshot, db: Database, facts: Facts, settings: Settings, health: SourceHealth[], now: Date, adInputs?:AdHeroInputs, greetingNow: Date = new Date(), adsCheck?: AdsCheckContext): Promise<DashboardSnapshot> {
  const today = ukToday(now), data = dataset(facts, today);
  snapshot.adSources = adInputs?.spend.sources.map(({ source, live, status, fetchedAt, stale, failures }) => ({ source, live, status, fetchedAt, stale, failures }));
  const context = await readWatchdogContext(db, facts);
  const checks = evaluateWatchdogs(facts, now, settings, context.observation, context.holidays, health, adsCheck);
  const stock = stockCover(facts, today, settings);
  const preparedRows = dailyRows(facts, today);
  // Sample mode keeps its own invented year: the saved targets are never set beside sample sales.
  if (facts.mode === 'live') snapshot.road = salesRoad(facts, settings, today, preparedRows);
  const ranges: Record<Period, [string, string, string]> = {
    today: [today, today, 'today so far'], yday: [addDays(today, -1), addDays(today, -1), 'yesterday'],
    '7d': [addDays(today, -7), addDays(today, -1), 'last 7 days'], '30d': [addDays(today, -30), addDays(today, -1), 'last 30 days'],
  };
  // The unstarted live backfill still renders all four periods as unavailable.
  for (const [key, [from, to, name]] of Object.entries(ranges)) {
    if (from >= data.min) snapshot.hero[key as Period] = shopifyHero(facts, today, from, to, settings, name, preparedRows, adInputs, now);
    else {
      const hero = shopifyHero(facts, today, today, today, settings, name, preparedRows, adInputs, now);
      hero.from = from; hero.to = to; hero.short = name; hero.eyebrow = `${from}–${to} · history unavailable`;
      for (const view of [hero, ...Object.values(hero.markets ?? {})]) {
      view.grossUnavailable = true; view.from = from; view.to = to; view.short = name; view.eyebrow = `${view.market === 'all' ? '' : `${view.market?.toUpperCase()} · `}${from}–${to} · history unavailable`;
      view.net.d.extra = view.net.d.extra?.map(([label, value]) => [label,
        label === 'Total sales (incl. shipping and tax)' ? 'Unavailable; history unavailable for this range' : value]);
      for (const metric of [view.net, view.orders, view.aov, view.cac, view.cr, view.spend, view.roas, view.margin, view.contribution, view.profit, view.afterTax]) { metric.unavailable = true; metric.ss = 'History unavailable for this range'; }
      for(const dial of [view.ukcpo,view.uscpo]){dial.t='—';dial.s='History unavailable for this range';}
      }
      snapshot.hero[key as Period] = hero;
    }
  }
  snapshot.asOf = today; snapshot.bounds = { min: data.min, max: today, today };
  snapshot.textValues.t0026 = { source: ['shopify'], mode: facts.mode, value: new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now) + ' UK' };
  const initial = snapshot.hero.today;
  for (const [key, rawKey, displayKey, subKey] of [['net','t0001','t0038','t0039'],['orders','t0003','t0042','t0043'],['cr','t0004','t0046','t0047'],['spend','t0005','t0050','t0051'],['roas','t0006','t0054','t0055'],['margin','t0007','t0058','t0059']] as const) {
    const metric = initial[key];
    const display = metric.unavailable ? metric.unavailableLabel ?? 'No data' : formatMetricNumber(metric.n, metric);
    for (const [k, value] of [[rawKey,String(metric.n)],[displayKey,display],[subKey,metric.ss]]) snapshot.textValues[k!] = { source: metric.source, mode: metric.mode, value: value! };
  }
  for (const [key, value] of [['t0032',initial.eyebrow],['t0033',greetingAt(greetingNow)],['t0002',initial.spark.join(',')]]) snapshot.textValues[key!] = { source: ['shopify'], mode: facts.mode, value: value! };
  snapshot.widgets.w001 = { source: initial.ukcpo.source, mode: initial.ukcpo.mode, kind: 'dial', value: initial.ukcpo };
  snapshot.widgets.w002 = { source: initial.uscpo.source, mode: initial.uscpo.mode, kind: 'dial', value: initial.uscpo };
  let pace = sampleSeriesPaceCard(appConfig.shopify.sampleNow);
  if (facts.mode === 'live') {
    const entries: (SeriesPaceEntry & { launchDate: string })[] = [];
    for (const series of settings.series) {
      if (seriesMarkets.every(market => seriesMarket(series, market).launchDate > today)) continue;
      const paceFacts = await readSeriesPaceFacts(db, now, series.sku, series.productId);
      for (const market of seriesMarkets) {
        const { orderDate, landingOffsetDays, targetDate, launchDate } = seriesMarket(series, market);
        if (launchDate > today) continue;
        const facts = paceFacts[market];
        if (retiredSeriesInMarket(facts, launchDate, today)) continue;
        const dates = seriesPaceDates(orderDate, landingOffsetDays, targetDate)!;
        const named = settings.series.length > 1 || series.key !== originalSeriesKey || series.sku !== originalSeriesSku || series.name !== 'Series 1';
        entries.push({ market, launchDate, model: {
          ...calculateSeriesPace({ today, targetDate: dates.targetDate, stock: facts.stock, days: facts.days.filter(row => row.day >= launchDate) }),
          ...(named ? { seriesKey: series.key, seriesName: series.name } : {}),
          ...(named ? { sku: series.sku } : {}),
          landingDate: dates.landingDate, orderDate, landingOffsetDays, targetOverride: targetDate || null,
          snapshots: facts.snapshots.filter(row => row.day >= launchDate && row.day >= addDays(today, -7)),
        } });
      }
    }
    if (entries.length === 2 && entries[0]?.market === 'UK' && entries[1]?.market === 'US' && entries.every(row => !row.model.seriesKey)) {
      pace = { markets: { UK: entries[0].model, US: entries[1].model } };
    } else {
      entries.sort((a, b) => b.launchDate.localeCompare(a.launchDate));
      // Legacy clients expect the market map. Live rendering uses entries when present.
      const marketViews = Object.fromEntries(seriesMarkets.flatMap(market => {
        const first = entries.find(row => row.market === market);
        return first ? [[market, first.model]] : [];
      })) as typeof pace.markets;
      pace = { markets: marketViews, entries: entries.map(({ market, model }) => ({ market, model })) };
    }
  }
  snapshot.widgets.w017 = { source: ['shopify'], mode: facts.mode, kind: 'series-pace', value: pace };
  if(facts.mode==='live'&&adInputs?.spend.sources.some(s=>s.source==='meta'&&s.live)) {
    const markets=Object.fromEntries((['all','uk','us'] as const).map(m=>[m,attributionDial(adInputs.spend,data.orders,settings,today,m,data.ready&&data.from<=addDays(today,-14))])) as Record<'all'|'uk'|'us',DialModel>;
    snapshot.widgets.w019={kind:'dial',source:['meta','shopify'],mode:'live',value:markets.all,markets};
  }
  const stamp = facts.mode === 'sample' ? 'Shopify sample data' : 'Shopify live';
  const poll = facts.jobs.find(j => j.name === 'poll');
  const freshness = poll?.last_success_at ? `Last worked at ${new Date(poll.last_success_at).toISOString()}` : 'First sync pending';
  const stale = !poll?.last_success_at || now.getTime() - new Date(poll.last_success_at).getTime() > 900_000 || poll.failures >= 2;
  const detail = (why: string, rule: string, extra?: [string, string][]): Detail => ({ why, rule, src: `${stamp} · ${freshness}`, extra });
  const dial = (key: string, label: string, value: number | null, suffix: string, rule: string, why: string, max = 100, zones: DialModel['z'] = [[0, 100, 'info']]) => {
    snapshot.widgets[key] = { source: ['shopify'], mode: facts.mode, kind: 'dial', value: {
      v: value ?? 0, min: 0, max, t: value === null ? 'No data' : `${formatNumber(value, 1)}${suffix}`, l: label,
      s: value === null ? 'Unknown' : stamp, z: zones, cap: stale || value === null ? 'info' : undefined,
      d: detail(why, rule),
    } };
  };
  const session = data.sessions.find(s => s.day === today);
  const percentage = (n: number, d: number): number | null => ratio(n, d) === null ? null : n / d * 100;
  dial('w029', 'Conversion · UK', session?.marketReliable ? percentage(data.orders.filter(o => o.day === today && o.market === 'UK' && !isFreeOrder(o)).length, session.uk) : null, '%', 'Orders ÷ sessions, today so far; free orders are left out and guarded market data stays unknown.', 'Country guard: 22–23 September and Missouri >10% mark market conversion unknown.');
  dial('w030', 'Conversion · US', session?.marketReliable ? percentage(data.orders.filter(o => o.day === today && o.market === 'US' && !isFreeOrder(o)).length, session.us) : null, '%', 'Orders ÷ sessions, today so far; free orders are left out and guarded market data stays unknown.', 'Store-wide conversion remains available independently of the market guard.');
  const weekFrom = addDays(today, -6);
  const weekly = data.orders.filter(o => o.day >= weekFrom);
  const net = data.orders.reduce((n, o) => n + orderNet(o, weekFrom, today), 0);
  const refundPence = data.orders.reduce((n, o) => n + o.refunds.filter(r => ukToday(new Date(r.createdAt)) >= weekFrom && ukToday(new Date(r.createdAt)) <= today).reduce((sum, r) => sum + r.itemsPence, 0), 0);
  dial('w031', 'Refunds 7d', data.ready && data.from <= weekFrom ? percentage(refundPence, net) : null, '%', 'Net item refunds ÷ net sales, 7 UK dates including today so far; over 3% trips.', 'Refund event date, excluding item tax and shipping.', 10, [[0, 3, 'good'], [3, 10, 'warn']]);
  dial('w033', 'Missouri share', session ? percentage(session.missouri, session.us) : null, '%', 'Over 10% marks market conversion unreliable.', 'Clean US sessions only; the precise phantom pattern is excluded.', 100, [[0, 10, 'good'], [10, 100, 'warn']]);
  dial('w034', 'Upgrade rate', data.ready ? percentage(weekly.filter(isUpgrade).length, weekly.filter(order => isKit(order, facts.mode === 'live' ? settings.series.map(series => series.sku) : undefined)).length) : null, '%', 'Orders containing Starter, Ultimate or Duo ÷ kit orders. TikTok duplicate kit orders count.', 'Last seven UK dates, today so far; tier comes from ordered products, never components.');
  // The prototype site ping is not an ingested Shopify metric.
  dial('w032', 'Site response', null, 'ms', 'Storefront probe deferred.', 'No storefront response measurement has been built.');
  const refill = data.orders.filter(isRefill), refillSince = refill.filter(o => o.day >= '2026-09-11');
  const weekEmail = weekly.filter(o => isLastVisitEmail(o) && !isFreeOrder(o));
  const emailNet = data.orders.filter(isLastVisitEmail).reduce((n, o) => n + orderNet(o, weekFrom, today), 0) / 100;
  const emailPartial = weekFrom < '2026-09-27';
  const emailReady = data.ready && data.from <= weekFrom && emailCoverageKnown(facts, weekFrom, today, today, now);
  snapshot.textValues.t0268 = { source: ['shopify'], mode: facts.mode, value: 'Email sales · Shopify' };
  const baseline = weekly.filter(o => !o.lastVisit?.fbclid && !o.lastVisit?.gclid && !o.lastVisit?.ttclid && !['cpc', 'paid', 'paid_social'].includes(String(o.lastVisit?.medium)));
  const stats: [string, string, string, string, Detail][] = [
    ['w035', 't0260', 't0261', formatNumber(baseline.length), detail(`${formatNumber(baseline.length)} of ${formatNumber(weekly.length)} orders have no last-visit paid signal.`, 'No fbclid/gclid/ttclid and medium not cpc/paid/paid_social; 7 UK dates, today so far.')],
    ['w036', 't0263', 't0264', checks.find(c => c.id === 'webhooks')!.status, detail(checks.find(c => c.id === 'webhooks')!.why, 'Hourly owned-subscription check, five-minute overlap polling backstop.')],
    ['w037', 't0266', 't0267', formatNumber(refillSince.length), detail(`${formatNumber(refillSince.length)} refill orders since 11 Sep 2026 (${data.from > '2026-09-11' ? 'partial order history' : 'covered'}).`, 'SKU REFILL; email credit from D30 campaign or REFILLSHIP only. Sent/opened figures await Mailchimp.', [['D30 email', formatNumber(refillSince.filter(o => emailFlow(o)?.startsWith('D30 refill')).length)], ['Site / other', formatNumber(refillSince.filter(o => !emailFlow(o)?.startsWith('D30 refill')).length)], ['Funnel', 'Starts at attributed orders; sends/clicks not available. Early: first 4 weeks from 25 Sep 2026; the sends threshold awaits stage 4.']])],
    ['w039', 't0269', 't0270', emailPartial && !weekEmail.length ? 'Partial' : !emailReady ? 'Unavailable' : formatPounds(emailNet), detail(`${emailPartial && !weekEmail.length ? 'Email attribution partial; no recorded email orders' : !emailReady ? 'Email sales unavailable; order history incomplete' : `${formatNumber(weekEmail.length)} last-visit email orders; ${formatPounds(emailNet)} net sales`} in 7 UK dates. ${emailPartial ? 'Attribution partial before 27 Sep 2026.' : ''}`, 'Shopify view in GBP: only last-visit UTM medium=email. Discount codes or the shop referrer alone never count as email attribution. Mailchimp’s own count and dollar revenue are separate.', appConfig.mailchimp.flows.filter(f => f.status === 'live').map(f => [f.name, emailReady ? `${formatNumber(weekEmail.filter(o => emailFlow(o) === f.name).length)} Shopify orders · sends and Mailchimp credit unavailable` : 'Shopify order history incomplete; Mailchimp credit unavailable']))],
  ];
  for (const [key, valueKey, subKey, value, d] of stats) {
    snapshot.widgets[key] = { source: ['shopify'], mode: facts.mode, kind: 'detail', value: d };
    snapshot.textValues[valueKey] = { source: ['shopify'], mode: facts.mode, value };
    snapshot.textValues[subKey] = { source: ['shopify'], mode: facts.mode, value: stamp + (key === 'w039' ? ` · GBP${emailPartial ? ' · attribution partial' : ''}` : '') };
  }
  const stockGaps = calculateStockGaps(stock, settings.inboundStock, settings.supplierLeadTimes, today);
  const stockDetails: [string, string][] = stock.map((s, index) => {
    const arrival = stockGaps[index]!.nextArrival;
    return [s.name, `Available ${s.available === null ? 'unknown' : formatNumber(s.available)} · cover ${s.cover === null ? 'unknown' : formatNumber(Math.floor(s.cover)) + ' days'} · ${s.basis} · ${arrival ? `next arrival ${arrival.date}, ${formatNumber(arrival.quantity)} units` : 'no arrival listed'}`];
  });
  const inbound = settings.inboundStock.filter(row => row.expectedDate >= today)
    .sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.product.localeCompare(b.product) || a.market.localeCompare(b.market));
  stockDetails.push(['Upcoming inbound', inbound.length ? 'Confirmed arrivals from Settings. Pack rows are listed but cannot raise a gap until packs have a cover.' : 'No arrival listed.']);
  for (const row of inbound) stockDetails.push([`${row.product} · ${row.market.toUpperCase()}`, `${formatNumber(row.quantity)} units · expected ${row.expectedDate}`]);
  for (const [key, productId, location] of [['w046', originalSeriesProductId, appConfig.shopify.locations.us.id], ['w047', originalSeriesProductId, appConfig.shopify.locations.uk.id], ['w048', 'gid://shopify/Product/10892913574222', appConfig.shopify.locations.us.id]] as const) {
    const row = stock.find(s => s.productId === productId && s.locationId === location && !s.kit)
      ?? (productId === originalSeriesProductId ? stock.find(s => s.locationId === location && s.kit) : undefined)
      ?? { name: 'Kit stock', available: null, cover: null, runOut: null, basis: 'No active series stock in this market.' };
    snapshot.widgets[key] = { source: ['shopify'], mode: facts.mode, kind: 'ring', value: { v: row.cover ?? 0, max: 180,
      t: row.cover === null ? 'No data' : `${formatNumber(Math.floor(row.cover))} d`, l: row.name, s: row.cover === null ? `Available ${row.available === null ? 'unknown' : formatNumber(row.available)} · cover unknown` : `Run-out ${row.runOut}`,
      state: row.cover === null || (facts.jobs.find(j => j.name === 'inventory')?.failures ?? 0) >= 2 || !facts.jobs.find(j => j.name === 'inventory')?.last_success_at || now.getTime() - new Date(facts.jobs.find(j => j.name === 'inventory')!.last_success_at!).getTime() > 900_000 ? 'info' : row.cover < 21 ? 'alarm' : row.cover < 60 ? 'warn' : 'good',
      d: detail(row.basis, 'Kits: available ÷ 60-day warehouse rate × seasonal multiplier. Accessories: attach rate × kits remaining; no guessed daily cover.', stockDetails) } };
  }
  const last = data.orders.filter(o => o.paidAt).sort((a, b) => b.paidAt!.localeCompare(a.paidAt!))[0];
  const detailData = {
    checkout: detail(session ? `${formatNumber(session.sessions)} sessions → ${formatNumber(session.carts)} carts → ${formatNumber(session.checkouts)} checkout starts → ${formatNumber(session.completed)} completed. Today so far.` : 'Today’s sessions are unavailable.', 'Completed session checkouts ÷ session checkouts started, by market. Geo guards preserve store-wide totals.', session ? [['UK', session.marketReliable ? `${formatNumber(session.ukCheckouts)} started · ${formatNumber(session.ukCompleted)} completed · ${session.ukCheckouts ? formatNumber(percentage(session.ukCompleted, session.ukCheckouts)!, 1) : 'unknown'}%` : 'Unknown · geo guard'], ['US', session.marketReliable ? `${formatNumber(session.usCheckouts)} started · ${formatNumber(session.usCompleted)} completed · ${session.usCheckouts ? formatNumber(percentage(session.usCompleted, session.usCheckouts)!, 1) : 'unknown'}%` : 'Unknown · geo guard']] : []),
    stock: detail('Available stock, cover and run-out by configured product and warehouse.', 'TikTok duplicate stock excluded. Missing rate/multiplier or stock stays unknown. Never plan J&J transfers.', stockDetails),
  };
  const needs: DashboardNeed[] = checks.filter(c => c.status === 'tripped').map(c => ({ id: c.id, source: c.id === 'self' || c.id === 'ads_check' ? 'pulse' : 'shopify', state: (c.id === 'self' || c.id === 'webhooks' ? 'alarm' : 'warn') as State, title: c.name, why: c.why, link: c.link }));
  for (const row of stock) if (row.cover !== null && row.cover < 60) needs.push({ source: 'shopify', id: `stock:${row.productId}:${row.locationId}`, state: row.cover < 21 ? 'alarm' : 'warn', title: row.name, why: `${formatNumber(Math.floor(row.cover))} days of cover; run-out ${row.runOut}. Series 1 kits are not restocked.`, link: `https://admin.shopify.com/store/${appConfig.shopify.storeDomain.split('.')[0]}/products/${row.productId.split('/').at(-1)}` });
  for (const row of stock) if (row.available !== null && row.required !== null && row.available < row.required) needs.push({ source: 'shopify', id: `attach:${row.productId}:${row.locationId}`, state: 'warn', title: row.name, why: `${formatNumber(row.available)} available; ${formatNumber(Math.ceil(row.required))} needed at the measured attach rate for remaining kits. Source-owned stock only; TikTok gift stock awaits its source.`, link: `https://admin.shopify.com/store/${appConfig.shopify.storeDomain.split('.')[0]}/products/${row.productId.split('/').at(-1)}` });
  for (const n of facts.noticeDetails) if (['reports_unavailable', 'address_unavailable'].includes(n.kind)) needs.push({ source: 'shopify', id: n.source_id, state: 'warn', title: n.kind === 'reports_unavailable' ? 'Shopify reports unavailable' : 'Address access unavailable', why: n.kind === 'reports_unavailable' ? 'ShopifyQL was denied. Sessions may be daily routine data or unavailable; older order detail needs read_all_orders. Check granted Level 2 access.' : 'Order markets use currency/warehouse fallback. Check the app’s address permission; no personal address is stored.', link: `https://admin.shopify.com/store/${appConfig.shopify.storeDomain.split('.')[0]}/settings/apps` });
  needs.push(...stockGapNeeds(stock, settings.inboundStock, settings.supplierLeadTimes, today, facts.mode));
  if(adInputs)needs.push(...spendNeeds(adInputs.spend,settings,today,now),...metaRisks(adInputs.spend,preparedRows,adInputs.activity??[],settings,today),
    ...(facts.mode === 'live' && adInputs.google ? googleRisks(adInputs.google,settings,ukToday(adInputs.googleNow ?? now),adInputs.spend) : []));
  needs.sort((a, b) => Number(b.state === 'alarm') - Number(a.state === 'alarm'));
  // Direct Judge.me and advertising examples remain explicitly separate until their parts land.
  snapshot.banner = `${stamp}. Ad spend uses separately labelled source connections; reviews and other stages: sample data; fulfilment uses separately labelled J&J uploads.`;
  snapshot.shopify = { mode: facts.mode, checks, stock, needs, detail: detailData,
    live: { lastOrder: last ? `${Math.max(0, Math.floor((now.getTime() - Date.parse(last.paidAt!)) / 60_000))} min` : 'Unknown', dispatch: checks.find(c => c.id === 'dispatch')!.why, carts: 'Open carts unavailable · session funnel is not a live cart count' } };
  return snapshot;
}
