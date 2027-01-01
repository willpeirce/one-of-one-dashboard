import { addDays, ukToday, type DailyMetrics } from '../hero-range.js';
import type { SalesRoad, SalesTargetSettings } from '../sales-target.js';
import { dailyRows, dataset, type Facts } from './metrics.js';

/**
 * The saved monthly targets beside Shopify net sales for the same UK days as the Net sales tile.
 * Store-wide: the period and market switches never change it.
 */
export function salesRoad(facts: Facts, settings: SalesTargetSettings, today: string, preparedRows?: DailyMetrics[]): SalesRoad {
  const year = settings.salesTargetYear, start = `${year}-01-01`;
  const empty = (): number[] => Array<number>(12).fill(0);
  const poll = facts.jobs.find(job => job.name === 'poll')?.last_success_at;
  // A day counts as finished only once a poll has succeeded after its midnight, so a stalled
  // connection never reads as a run of days without sales.
  const polledDay = poll ? ukToday(new Date(poll)) : '';
  const through = addDays(polledDay && polledDay < today ? polledDay : today, -1);
  const road: SalesRoad = { mode: facts.mode, status: 'ready', year, today, through, targets: [...settings.salesTargets],
    finished: empty(), soFar: empty(), averageOrder: null };
  if (!settings.salesTargets.some(target => target > 0)) return { ...road, status: 'unset' };
  if (!today.startsWith(`${year}-`)) return { ...road, status: 'year' };
  const data = dataset(facts, today);
  if (!data.ready || !poll) return { ...road, status: 'loading' };
  const rows = new Map((preparedRows ?? dailyRows(facts, today)).map(row => [row.date, row]));
  const olderDays = new Set(facts.records.filter(row => row.kind === 'sales').map(row => row.data.day));
  const finished = empty(), soFar = empty();
  for (let day = start; day <= today; day = addDays(day, 1)) {
    const row = rows.get(day);
    if (!row || day < data.from && !olderDays.has(day)) return { ...road, status: 'loading' };
    const month = Number(day.slice(5, 7)) - 1, pence = Math.round(row.net * 100);
    soFar[month]! += pence;
    if (day <= through) finished[month]! += pence;
  }
  let net = 0, orders = 0;
  for (let back = 0; back < 7; back++) {
    const row = rows.get(addDays(through, -back));
    if (row?.countsKnown) { net += row.net; orders += row.o; }
  }
  return { ...road, finished: finished.map(pence => pence / 100), soFar: soFar.map(pence => pence / 100),
    averageOrder: orders > 0 && net > 0 ? net / orders : null };
}
