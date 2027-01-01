import { formatNumber, formatPounds } from './money.js';

/** The year's net sales target, one figure a month. Zero means the month has not been set. */
export interface SalesTargetSettings {
  salesTargetYear: number;
  salesTargets: number[];
}

// This repository is public: real targets are entered in Settings and never written here.
export const salesTargetDefaults = (): SalesTargetSettings => ({ salesTargetYear: 2027, salesTargets: Array<number>(12).fill(0) });

export interface SalesRoad {
  mode: 'sample' | 'live';
  /** unset: no targets saved. year: the saved year is not this one. loading: sales history has a gap. */
  status: 'ready' | 'unset' | 'year' | 'loading';
  year: number;
  /** The UK day on screen, and the last finished UK day a successful order poll covers. */
  today: string;
  through: string;
  targets: number[];
  /** Shopify net sales in pounds by month: finished days only, then everything so far. */
  finished: number[];
  soFar: number[];
  /** Net sales per order over the seven finished days to `through`; null with no orders. */
  averageOrder: number | null;
}

export type RoadState = 'start' | 'ahead' | 'track' | 'behind';
/** Under the line by no more than this share still reads as on track. */
export const onTrackShare = 0.05;

export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

export function roadModel(road: SalesRoad) {
  const { year, targets } = road;
  const month = Number(road.today.slice(5, 7)) - 1;
  const started = road.through >= `${year}-01-01`;
  const lastMonth = started ? Number(road.through.slice(5, 7)) - 1 : -1;
  const finishedDays = (index: number): number => index < lastMonth ? daysInMonth(year, index) : index === lastMonth ? Number(road.through.slice(8)) : 0;
  const line = sum(targets.map((target, index) => target * finishedDays(index) / daysInMonth(year, index)));
  const actual = sum(road.finished), target = targets[month]!;
  const need = Math.max(0, (target - road.finished[month]!) / (daysInMonth(year, month) - finishedDays(month)));
  const state: RoadState = !started ? 'start' : actual >= line ? 'ahead' : actual >= line * (1 - onTrackShare) ? 'track' : 'behind';
  return {
    month, state, line, actual, target, need, gap: actual - line,
    total: sum(targets), soFar: sum(road.soFar), monthSoFar: road.soFar[month]!,
    needOrders: need > 0 && road.averageOrder ? Math.max(1, Math.round(need / road.averageOrder)) : null,
    /** Where the month's bar should have reached by the last finished day. */
    monthShare: finishedDays(month) / daysInMonth(year, month),
  };
}

/** Short money for the panel: £740, £32.5k, £415k, £1.28M. */
export function shortPounds(value: number): string {
  const size = Math.abs(value);
  const [scaled, places, suffix] = size >= 999_500 ? [value / 1_000_000, 2, 'M'] : size >= 99_950 ? [value / 1000, 0, 'k']
    : size >= 9_999.5 ? [value / 1000, 1, 'k'] : [value, 0, ''];
  const number = formatNumber(Number(scaled.toFixed(places)));
  return number.startsWith('-') ? `-£${number.slice(1)}${suffix}` : `£${number}${suffix}`;
}
export const wholePounds = (value: number): string => formatPounds(value, number => formatNumber(Math.round(number), 0));

export const salesTargetTotal = (targets: readonly number[]): string => `Year total: ${formatPounds(sum(targets))}`;

/** Invented figures for sample mode, on a fixed day, never tied to the saved targets. */
export function sampleSalesRoad(): SalesRoad {
  const targets = [40, 45, 60, 70, 80, 90, 100, 110, 125, 140, 180, 160].map(thousands => thousands * 1000);
  const finished = [41_200, 42_900, 37_350, ...Array<number>(9).fill(0)];
  return { mode: 'sample', status: 'ready', year: 2027, today: '2027-03-22', through: '2027-03-21', targets, finished,
    soFar: finished.map((value, index) => index === 2 ? value + 640 : value), averageOrder: 48 };
}
