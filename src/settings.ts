import { askDefaults, askModels, type AskSettings } from './ask/protocol.js';
import { plannerDefaults, type PlannerSettings } from './stock/planner.js';
import { salesTargetDefaults, type SalesTargetSettings } from './sales-target.js';
import { defaultCorporationTaxPercent } from './after-tax.js';
import { adRulesDefaults, type AdRules } from './meta-adsets/settings.js';
import { appConfig } from './config.js';
import { invalidateMetaCampaigns } from './ad-spend/campaign-cache.js';
import type { Database } from './db.js';
import type { OverheadItem } from './overheads.js';
import { sourceDefinitions } from './sources.js';
import { snapshotSkus } from './series-pace/store.js';
import { originalSeries, originalSeriesProduct, originalSeriesSku, seriesMarket, seriesMarkets, type Series } from './series-pace/series.js';
import { isSeriesDate, seriesPaceDates } from './series-pace/dates.js';
import type { InboundStock } from './shopify/stock-gap.js';
import { tickerEventKey, tickerKinds, type KeyDate } from './ticker/model.js';
import {ISSUE_REASONS, ISSUE_TAG_LIMIT, ISSUE_TAG_TEXT_LIMIT, type IssueTagRule} from './issues/taxonomy.js';

export const SETTINGS_KEY_NAMES = Object.freeze(sourceDefinitions.flatMap((source) => [...source.requiredKeys]));
type KeyName = (typeof SETTINGS_KEY_NAMES)[number];

export interface SupplierLeadTime {
  supplier: string;
  days: number | null;
  ukDays?: number;
  usDays?: number;
}

export interface Settings extends PlannerSettings, AskSettings, SalesTargetSettings {
  adRules: AdRules;
  goalOrdersPerDay: number;
  goalNetMarginPercent: number;
  overheads: OverheadItem[];
  cppUkBreakEvenGbp: number;
  cppUkTargetGbp: number;
  cppUsBreakEvenGbp: number;
  cppUsTargetGbp: number;
  paymentFeePercent: number | null;
  corporationTaxPercent: number;
  startingCogs: { sku: string; unitCostGbp: number | null }[];
  jjGbpPerUsd: number;
  flatFulfilmentUkGbp: number | null;
  flatFulfilmentUsGbp: number | null;
  dispatchCutoffUk: string;
  dispatchCutoffUs: string;
  supplierLeadTimes: SupplierLeadTime[];
  inboundStock: InboundStock[];
  keyDates: KeyDate[];
  safetyWeeks: number;
  seasonalMultiplier: number | null;
  markersPerKit: number | null;
  pencilsPerKit: number | null;
  series: Series[];
  metaAdAccountId: string;
  creativeDefaultWindow: '24h' | '3d' | '7d';
  creativeSpendFloorGbp: number;
  creativePurchaseMinimum: number;
  creativeFadeFrequency: number;
  creativeFadeCtrDropPercent: number;
  creativeWeeklyTarget: number;
  creativeHitWinnerSpendGbp: number;
  creativeHitKilledSpendGbp: number;
  creativeHitKilledTargetMultiplier: number;
  creativeLiftMinimumGroups: number;
  creativeLiftMinimumSpendGbp: number;
  creativeMediaCapMb: number;
  creativeScanModel: string;
  creativeScanInputPrice: number;
  creativeScanOutputPrice: number;
  creativeScanCapGbp: number;
  creativeFreelancerInitial: string;
  freelancerLabel: string;
  googleCustomerId: string;
  googleLoginCustomerId: string;
  tiktokAdvertiserId: string;
  metaSources: { source: string }[];
  ourActors: { actorId: string }[];
  metaOwners: { campaignId: string; owner: 'ours' | 'freelancer'; test?: boolean }[];
  expectedGoogleCampaigns: { campaignId: string }[];
  googleNetworkSpendFloorGbp: number;
  googleNetworkRoasFloor: number;
  googleContentShareMaxPct: number;
  googleContentSpendFloorGbp: number;
  googleNoSaleSpendFloorGbp: number;
  googleBreakEvenReturnUk: number;
  googleBreakEvenReturnUs: number;
  googleContactName: string;
  mailchimpPlanLimit: number | null;
  mailchimpBillingDay: number | null;
  gorgiasHandoverViewId: string;
  gorgiasHandoverTag: string;
  gorgiasHandoverWaitHours: number;
  gorgiasIssueTags: IssueTagRule[];
  blendedMetaTripwireGbp: number;
  creatorRules: {
    assetCapGbp: number;
    minimumUsageMonths: number;
    pushPriceBeforeExtendingUsage: boolean;
    acceptOpeningOffer: boolean;
    briefPaymentPercent: number;
    deliveryPaymentPercent: number;
    offerCreatorLink: boolean;
    useAffiliateWording: boolean;
  };
  waitingContacts: { business: string; role: string }[];
  waitingOnDays: number;
  deadlines: { label: string; date: string }[];
  keyExpiryDates: { keyName: KeyName; expiresOn: string }[];
  morningSummaryEnabled: boolean;
  alertQuietHours: { start: string; end: string };
  morningOpensFirst: boolean;
  brand: 'one-of-one';
}

export interface SettingsSnapshot { version: number; values: Settings }
export interface SettingsSaveResult extends SettingsSnapshot { changedFields: string[] }

export class SettingsValidationError extends Error {
  readonly statusCode = 400;
  constructor(readonly fields: string[] = []) { super('Check the highlighted settings.'); }
}

export class SettingsConflictError extends Error {
  readonly statusCode = 409;
  constructor() { super('Settings changed on another device. Reload before saving.'); }
}

export function creativeSettingsDefaults() {
  return {
    creativeDefaultWindow: '3d' as const,
    creativeSpendFloorGbp: 50,
    creativePurchaseMinimum: 2,
    creativeFadeFrequency: 3,
    creativeFadeCtrDropPercent: 40,
    creativeWeeklyTarget: 7,
    creativeHitWinnerSpendGbp: 100,
    creativeHitKilledSpendGbp: 75,
    creativeHitKilledTargetMultiplier: 1.5,
    creativeLiftMinimumGroups: 3,
    creativeLiftMinimumSpendGbp: 150,
    creativeMediaCapMb: 300,
    creativeScanModel: 'claude-haiku-5-5',
    // Pricing is deliberately unconfigured: the scan workflow is deferred.
    creativeScanInputPrice: 0,
    creativeScanOutputPrice: 0,
    creativeScanCapGbp: 1,
    creativeFreelancerInitial: 'F',
  };
}

export function defaultSettings(): Settings {
  return {
    adRules: adRulesDefaults(),
    goalOrdersPerDay: 100,
    goalNetMarginPercent: 20,
    overheads: [],
    cppUkBreakEvenGbp: 20,
    cppUkTargetGbp: 15.78,
    cppUsBreakEvenGbp: 25,
    cppUsTargetGbp: 19.30,
    paymentFeePercent: null,
    corporationTaxPercent: defaultCorporationTaxPercent,
    startingCogs: appConfig.shopify.stockProducts.flatMap((product) => 'sku' in product ? [{ sku: product.sku, unitCostGbp: null }] : []),
    jjGbpPerUsd: 0.754,
    flatFulfilmentUkGbp: null,
    flatFulfilmentUsGbp: null,
    dispatchCutoffUk: appConfig.fulfilment.uk.dispatchCutoff,
    dispatchCutoffUs: appConfig.fulfilment.us.dispatchCutoff,
    supplierLeadTimes: [
      { supplier: 'Invented Cinder', days: 26 }, { supplier: 'Invented Fold', days: 9 },
      { supplier: 'Invented Inks', days: null }, { supplier: 'Invented Transit', days: null },
    ],
    inboundStock: [],
    keyDates: [],
    safetyWeeks: 3,
    seasonalMultiplier: null,
    markersPerKit: null,
    pencilsPerKit: null,
    ...plannerDefaults(),
    ...salesTargetDefaults(),
    ...askDefaults(),
    series: [originalSeries()],
    ...creativeSettingsDefaults(),
    freelancerLabel: 'Freelancer',
    metaAdAccountId: '', googleCustomerId: '', googleLoginCustomerId: '', tiktokAdvertiserId: '',
    metaSources: ['facebook','fb','instagram','ig','meta','an','msg'].map(source=>({source})), ourActors: [], metaOwners: [], expectedGoogleCampaigns: [],
    // Invented starting rules; live values are set after review.
    googleNetworkSpendFloorGbp: 40, googleNetworkRoasFloor: 1.2,
    googleContentShareMaxPct: 2, googleContentSpendFloorGbp: 5, googleNoSaleSpendFloorGbp: 25,
    googleBreakEvenReturnUk: 0, googleBreakEvenReturnUs: 0, googleContactName: '',
    mailchimpPlanLimit: null, mailchimpBillingDay: null,
    gorgiasHandoverViewId: '', gorgiasHandoverTag: 'ai_handover', gorgiasHandoverWaitHours: 12,
    gorgiasIssueTags: [],
    blendedMetaTripwireGbp: 28,
    creatorRules: {
      assetCapGbp: 200, minimumUsageMonths: 3, pushPriceBeforeExtendingUsage: true,
      acceptOpeningOffer: false, briefPaymentPercent: 50, deliveryPaymentPercent: 50,
      offerCreatorLink: true, useAffiliateWording: false,
    },
    waitingContacts: [], waitingOnDays: 7, deadlines: [], keyExpiryDates: [],
    morningSummaryEnabled: false, alertQuietHours: {start: '22:00', end: '07:00'}, morningOpensFirst: false, brand: appConfig.brand,
  };
}

function invalid(field: string): never { throw new SettingsValidationError(field ? [field] : []); }

function object(value: unknown, allowed: readonly string[], field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(field);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return invalid(field);
  const keys = Object.keys(value);
  if (keys.length !== allowed.length || keys.some((key) => !allowed.includes(key))) return invalid(field);
  return value as Record<string, unknown>;
}

function number(value: unknown, field: string, max: number, nullable = false, integer = false, min = 0): number | null {
  if (nullable && value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max
    || (integer ? !Number.isInteger(value) : Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)) return invalid(field);
  return value;
}

function requiredNumber(value: unknown, field: string, max: number, integer = false, min = 0): number {
  return number(value, field, max, false, integer, min)!;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') return invalid(field);
  return value;
}

function choice<const T extends readonly string[]>(value: unknown, field: string, choices: T): T[number] {
  if (typeof value !== 'string' || !choices.includes(value)) return invalid(field);
  return value as T[number];
}

function text(value: unknown, field: string, max = 100): string {
  if (typeof value !== 'string' || value !== value.trim() || value.length > max
    || !/^[\p{L}\p{N}][\p{L}\p{N} _.,&'’()+/\-]*$/u.test(value)
    || /[A-Za-z0-9_+\/-]{24,}/.test(value)
    || /(?:sk|pk)[_-](?:live|test|ant)|github_pat_|gh[pousr]_|shpat_/i.test(value)) return invalid(field);
  return value;
}

function scanModel(value: unknown): string {
  // Model identifiers only: no URLs, whitespace or credential-like strings.
  if (typeof value !== 'string' || !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 80) return invalid('creativeScanModel');
  return value;
}

function businessText(value: unknown, field: string): string {
  const result = text(value, field, 80);
  if (/\+?\d[\d ()-]{7,}\d/.test(result)) return invalid(field);
  return result;
}

function date(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return invalid(field);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return invalid(field);
  return value;
}

function optionalMonth(value: unknown, field: string): string {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)) return invalid(field);
  return value;
}

function seriesDate(value: unknown, field: string, optional = false): string {
  if (optional && value === '') return '';
  if (!isSeriesDate(value)) return invalid(field);
  return value;
}

function cutoff(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return invalid(field);
  return value;
}

function list<T>(value: unknown, field: string, parse: (row: unknown, path: string) => T, identity: (row: T) => string, maxItems = 50): T[] {
  if (!Array.isArray(value) || value.length > maxItems) return invalid(field);
  const rows = value.map((row, index) => parse(row, `${field}.${index}`));
  const names = rows.map((row) => identity(row).toLowerCase());
  if (new Set(names).size !== names.length) return invalid(field);
  return rows;
}

function accountId(value: unknown, field: string, google = false): string {
  if (typeof value !== 'string') return invalid(field);
  const id = google ? value.replaceAll('-', '').trim() : value.trim();
  if (id !== '' && !/^\d{1,24}$/.test(id)) return invalid(field);
  if (google && id !== '' && id.length !== 10) return invalid(field);
  return id;
}

function parseSeries(value: unknown): Series[] {
  const rows = list(value, 'series', (row, path) => {
    if (!row || typeof row !== 'object') return invalid(path);
    const allowed = Object.keys(originalSeries()).filter(key => !key.endsWith('TargetDate') || Object.hasOwn(row, key));
    const input = object(row, Object.hasOwn(row, 'productId') ? [...allowed, 'productId'] : allowed, path);
    const identifier = (key: 'key' | 'sku', pattern: RegExp): string => {
      const value = input[key];
      if (typeof value !== 'string' || !pattern.test(value)) return invalid(`${path}.${key}`);
      return value;
    };
    const result = {
      key: identifier('key', /^[a-z0-9][a-z0-9-]{0,19}$/),
      name: businessText(input.name, `${path}.name`),
      sku: identifier('sku', /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/),
    } as Series;
    if (Object.hasOwn(input, 'productId') && input.productId !== '') {
      if (typeof input.productId !== 'string' || !/^\d+$/.test(input.productId)) invalid(`${path}.productId`);
      if (result.sku === originalSeriesSku && input.productId !== originalSeriesProduct.id) invalid(`${path}.productId`);
      result.productId = input.productId;
    }
    for (const market of seriesMarkets) {
      const field = (suffix: string) => `${path}.${market}${suffix}`;
      result[`${market}LaunchDate`] = seriesDate(input[`${market}LaunchDate`], field('LaunchDate'));
      result[`${market}OrderDate`] = seriesDate(input[`${market}OrderDate`], field('OrderDate'));
      result[`${market}LandingOffsetDays`] = requiredNumber(input[`${market}LandingOffsetDays`], field('LandingOffsetDays'), 365, true);
      const target = `${market}TargetDate` as const;
      result[target] = seriesDate(Object.hasOwn(input, target) ? input[target] : '', field('TargetDate'), true);
      const dates = seriesMarket(result, market);
      if (!seriesPaceDates(dates.orderDate, dates.landingOffsetDays, dates.targetDate)) invalid(field('OrderDate'));
    }
    return result;
  }, row => row.key, 6);
  if (new Set(rows.map(row => row.sku.toLowerCase())).size !== rows.length) invalid('series');
  return rows;
}

function validatedSettings(input: unknown, legacyOverhead = false): Settings {
  const defaults = defaultSettings();
  const value = object(input, Object.keys(defaults), '');
  const rules = object(value.creatorRules, Object.keys(defaults.creatorRules), 'creatorRules');
  const ad = object(value.adRules, Object.keys(adRulesDefaults()), 'adRules');
  const quiet = object(value.alertQuietHours, ['start', 'end'], 'alertQuietHours');
  const parseMarket = (market: 'uk' | 'us') => {
    const p = `adRules.${market}`, r = object(ad[market], Object.keys(adRulesDefaults()[market]), p);
    const overrideGbp = number(r.overrideGbp, `${p}.overrideGbp`, 100_000, true, false, 0.01);
    const overrideUntil = r.overrideUntil === '' ? '' : date(r.overrideUntil, `${p}.overrideUntil`);
    if ((overrideGbp === null) !== (overrideUntil === '')) invalid(`${p}.overrideUntil`);
    return {overrideGbp,overrideUntil,
      killBar:requiredNumber(r.killBar, `${p}.killBar`, 10, false, 1),
      slippingBar:requiredNumber(r.slippingBar, `${p}.slippingBar`, 10, false, 1),
      atcBarGbp:requiredNumber(r.atcBarGbp, `${p}.atcBarGbp`, 100_000, false, 0.01),
      upliftPercent:requiredNumber(r.upliftPercent, `${p}.upliftPercent`, 1000)};
  };
  const settings: Settings = {
    adRules: {uk:parseMarket('uk'),us:parseMarket('us'),
      killFloorGbp:requiredNumber(ad.killFloorGbp,'adRules.killFloorGbp',100_000,false,0.01),
      flatJudgeGbp:requiredNumber(ad.flatJudgeGbp,'adRules.flatJudgeGbp',100_000,false,0.01),
      slippingFloorGbp:requiredNumber(ad.slippingFloorGbp,'adRules.slippingFloorGbp',100_000,false,0.01),
      freelancerTriggerGbp:requiredNumber(ad.freelancerTriggerGbp,'adRules.freelancerTriggerGbp',100_000,false,0.01),
      testShareCapPercent:requiredNumber(ad.testShareCapPercent,'adRules.testShareCapPercent',100)},
    goalOrdersPerDay: requiredNumber(value.goalOrdersPerDay, 'goalOrdersPerDay', 100_000, true, 1),
    goalNetMarginPercent: requiredNumber(value.goalNetMarginPercent, 'goalNetMarginPercent', 100),
    overheads: list(value.overheads, 'overheads', (row, path) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return invalid(path);
      const source = object(row, Object.keys(row), path);
      const parsed = object({ startMonth: '', endMonth: '', ...source }, ['name', 'monthlyGbp', 'startMonth', 'endMonth'], path);
      if (typeof parsed.name !== 'string') return invalid(`${path}.name`);
      const name = parsed.name.trim();
      if (name.length < 1 || name.length > 60) return invalid(`${path}.name`);
      const startMonth = optionalMonth(parsed.startMonth, `${path}.startMonth`);
      const endMonth = optionalMonth(parsed.endMonth, `${path}.endMonth`);
      if (startMonth && endMonth && endMonth < startMonth) return invalid(`${path}.endMonth`);
      return { name, monthlyGbp: requiredNumber(parsed.monthlyGbp, `${path}.monthlyGbp`, legacyOverhead ? 10_000_000 : 1_000_000), startMonth, endMonth };
    }, (row) => row.name),
    cppUkBreakEvenGbp: requiredNumber(value.cppUkBreakEvenGbp, 'cppUkBreakEvenGbp', 100_000),
    cppUkTargetGbp: requiredNumber(value.cppUkTargetGbp, 'cppUkTargetGbp', 100_000),
    cppUsBreakEvenGbp: requiredNumber(value.cppUsBreakEvenGbp, 'cppUsBreakEvenGbp', 100_000),
    cppUsTargetGbp: requiredNumber(value.cppUsTargetGbp, 'cppUsTargetGbp', 100_000),
    paymentFeePercent: number(value.paymentFeePercent, 'paymentFeePercent', 100, true),
    corporationTaxPercent: requiredNumber(value.corporationTaxPercent, 'corporationTaxPercent', 100),
    startingCogs: list(value.startingCogs, 'startingCogs', (row, path) => {
      const parsed = object(row, ['sku', 'unitCostGbp'], path);
      return { sku: text(parsed.sku, `${path}.sku`, 64), unitCostGbp: number(parsed.unitCostGbp, `${path}.unitCostGbp`, 100_000, true) };
    }, (row) => row.sku),
    jjGbpPerUsd: (() => { const rate = value.jjGbpPerUsd; if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > 100 || Math.abs(rate * 1e6 - Math.round(rate * 1e6)) > 1e-6) return invalid('jjGbpPerUsd'); return rate; })(),
    flatFulfilmentUkGbp: number(value.flatFulfilmentUkGbp, 'flatFulfilmentUkGbp', 100_000, true),
    flatFulfilmentUsGbp: number(value.flatFulfilmentUsGbp, 'flatFulfilmentUsGbp', 100_000, true),
    dispatchCutoffUk: cutoff(value.dispatchCutoffUk, 'dispatchCutoffUk'),
    dispatchCutoffUs: cutoff(value.dispatchCutoffUs, 'dispatchCutoffUs'),
    supplierLeadTimes: list(value.supplierLeadTimes, 'supplierLeadTimes', (row, path) => {
      if (!row || typeof row !== 'object') return invalid(path);
      const overrides = (['ukDays', 'usDays'] as const).filter(key => Object.hasOwn(row, key));
      const parsed = object(row, ['supplier', 'days', ...overrides], path);
      const result: SupplierLeadTime = {
        supplier: businessText(parsed.supplier, `${path}.supplier`),
        days: number(parsed.days, `${path}.days`, 730, true, true),
      };
      for (const key of overrides) {
        if (parsed[key] !== null) result[key] = requiredNumber(parsed[key], `${path}.${key}`, 730, true);
      }
      return result;
    }, (row) => row.supplier),
    inboundStock: list(value.inboundStock, 'inboundStock', (row, path) => {
      const parsed = object(row, ['product', 'market', 'quantity', 'expectedDate'], path);
      return { product: text(parsed.product, `${path}.product`), market: choice(parsed.market, `${path}.market`, ['uk', 'us'] as const),
        quantity: requiredNumber(parsed.quantity, `${path}.quantity`, 1_000_000, true, 1), expectedDate: seriesDate(parsed.expectedDate, `${path}.expectedDate`) };
    }, (row) => `${row.product}:${row.market}:${row.expectedDate}`),
    keyDates: list(value.keyDates, 'keyDates', (row, path) => {
      const parsed = object(row, ['name', 'date', 'note', 'kind'], path);
      return { name: text(parsed.name, `${path}.name`), date: seriesDate(parsed.date, `${path}.date`),
        note: parsed.note === '' ? '' : text(parsed.note, `${path}.note`, 240), kind: choice(parsed.kind, `${path}.kind`, tickerKinds) };
    }, tickerEventKey),
    safetyWeeks: requiredNumber(value.safetyWeeks, 'safetyWeeks', 104),
    seasonalMultiplier: number(value.seasonalMultiplier, 'seasonalMultiplier', 100, true, false, 0.01),
    markersPerKit: number(value.markersPerKit, 'markersPerKit', 1_000, true, true),
    pencilsPerKit: number(value.pencilsPerKit, 'pencilsPerKit', 1_000, true, true),
    seasonalMultipliers: Array.isArray(value.seasonalMultipliers) && value.seasonalMultipliers.length === 12
      ? Array.from(value.seasonalMultipliers, (factor, month) => {
        if (typeof factor !== 'number' || !Number.isFinite(factor) || factor < 0.2 || factor > 5) invalid(`seasonalMultipliers.${month}`);
        return factor;
      })
      : invalid('seasonalMultipliers'),
    reorderSafetyWeeks: requiredNumber(value.reorderSafetyWeeks, 'reorderSafetyWeeks', 104),
    productSuppliers: list(value.productSuppliers, 'productSuppliers', (row, path) => {
      const parsed = object(row, ['product', 'supplier'], path);
      return { product: text(parsed.product, `${path}.product`), supplier: businessText(parsed.supplier, `${path}.supplier`) };
    }, row => row.product.toLowerCase()),
    salesTargetYear: requiredNumber(value.salesTargetYear, 'salesTargetYear', 2100, true, 2026),
    salesTargets: Array.isArray(value.salesTargets) && value.salesTargets.length === 12
      ? Array.from(value.salesTargets, (target, month) => requiredNumber(target, `salesTargets.${month}`, 100_000_000))
      : invalid('salesTargets'),
    askModel: choice(value.askModel, 'askModel', askModels),
    askDailyCapGbp: requiredNumber(value.askDailyCapGbp, 'askDailyCapGbp', 100),
    series: parseSeries(value.series),
    metaAdAccountId: accountId(value.metaAdAccountId, 'metaAdAccountId'),
    creativeDefaultWindow: choice(value.creativeDefaultWindow, 'creativeDefaultWindow', ['24h', '3d', '7d'] as const),
    creativeSpendFloorGbp: requiredNumber(value.creativeSpendFloorGbp, 'creativeSpendFloorGbp', 100_000),
    creativePurchaseMinimum: requiredNumber(value.creativePurchaseMinimum, 'creativePurchaseMinimum', 100_000, true, 1),
    creativeFadeFrequency: requiredNumber(value.creativeFadeFrequency, 'creativeFadeFrequency', 100, false, 0.01),
    creativeFadeCtrDropPercent: requiredNumber(value.creativeFadeCtrDropPercent, 'creativeFadeCtrDropPercent', 100, false, 0.01),
    creativeWeeklyTarget: requiredNumber(value.creativeWeeklyTarget, 'creativeWeeklyTarget', 1_000, true, 1),
    creativeHitWinnerSpendGbp: requiredNumber(value.creativeHitWinnerSpendGbp, 'creativeHitWinnerSpendGbp', 100_000, false, 0.01),
    creativeHitKilledSpendGbp: requiredNumber(value.creativeHitKilledSpendGbp, 'creativeHitKilledSpendGbp', 100_000, false, 0.01),
    creativeHitKilledTargetMultiplier: requiredNumber(value.creativeHitKilledTargetMultiplier, 'creativeHitKilledTargetMultiplier', 100, false, 1),
    creativeLiftMinimumGroups: requiredNumber(value.creativeLiftMinimumGroups, 'creativeLiftMinimumGroups', 1_000, true, 1),
    creativeLiftMinimumSpendGbp: requiredNumber(value.creativeLiftMinimumSpendGbp, 'creativeLiftMinimumSpendGbp', 100_000, false, 0.01),
    creativeMediaCapMb: requiredNumber(value.creativeMediaCapMb, 'creativeMediaCapMb', 10_000, true, 1),
    creativeScanModel: scanModel(value.creativeScanModel),
    creativeScanInputPrice: requiredNumber(value.creativeScanInputPrice, 'creativeScanInputPrice', 10_000),
    creativeScanOutputPrice: requiredNumber(value.creativeScanOutputPrice, 'creativeScanOutputPrice', 10_000),
    creativeScanCapGbp: requiredNumber(value.creativeScanCapGbp, 'creativeScanCapGbp', 1_000),
    creativeFreelancerInitial: (() => {
      if (typeof value.creativeFreelancerInitial !== 'string' || !/^[A-Za-z]$/.test(value.creativeFreelancerInitial)) return invalid('creativeFreelancerInitial');
      return value.creativeFreelancerInitial.toUpperCase();
    })(),
    freelancerLabel: (() => {
      if (typeof value.freelancerLabel !== 'string') return invalid('freelancerLabel');
      const label = value.freelancerLabel.trim();
      if (!label) return defaults.freelancerLabel;
      if (!/^[\p{L}\p{Nd} '’-]{1,24}$/u.test(label)) return invalid('freelancerLabel');
      return label;
    })(),
    googleCustomerId: accountId(value.googleCustomerId, 'googleCustomerId', true),
    googleLoginCustomerId: accountId(value.googleLoginCustomerId, 'googleLoginCustomerId', true),
    googleNetworkSpendFloorGbp: requiredNumber(value.googleNetworkSpendFloorGbp, 'googleNetworkSpendFloorGbp', 100_000),
    googleNetworkRoasFloor: requiredNumber(value.googleNetworkRoasFloor, 'googleNetworkRoasFloor', 1_000),
    googleContentShareMaxPct: requiredNumber(value.googleContentShareMaxPct, 'googleContentShareMaxPct', 100),
    googleContentSpendFloorGbp: requiredNumber(value.googleContentSpendFloorGbp, 'googleContentSpendFloorGbp', Number.MAX_SAFE_INTEGER),
    googleNoSaleSpendFloorGbp: requiredNumber(value.googleNoSaleSpendFloorGbp, 'googleNoSaleSpendFloorGbp', Number.MAX_SAFE_INTEGER),
    googleBreakEvenReturnUk: requiredNumber(value.googleBreakEvenReturnUk, 'googleBreakEvenReturnUk', 20),
    googleBreakEvenReturnUs: requiredNumber(value.googleBreakEvenReturnUs, 'googleBreakEvenReturnUs', 20),
    googleContactName: (() => {
      if (typeof value.googleContactName !== 'string') return invalid('googleContactName');
      const name = value.googleContactName.trim();
      return name === '' ? '' : text(name, 'googleContactName', 40);
    })(),
    tiktokAdvertiserId: accountId(value.tiktokAdvertiserId, 'tiktokAdvertiserId'),
    metaSources: list(value.metaSources, 'metaSources', (row,path) => {
      const parsed=object(row,['source'],path);
      return {source:text(parsed.source,`${path}.source`,60).toLowerCase()};
    },row=>row.source),
    ourActors: list(value.ourActors, 'ourActors', (row, path) => {
      const parsed = object(row, ['actorId'], path);
      const actorId = accountId(parsed.actorId, `${path}.actorId`);
      if (!actorId) return invalid(`${path}.actorId`);
      return { actorId };
    }, row => row.actorId),
    metaOwners: list(value.metaOwners, 'metaOwners', (row, path) => {
      const hasTest = !!row && typeof row === 'object' && Object.hasOwn(row, 'test');
      const parsed = object(row, hasTest ? ['campaignId', 'owner', 'test'] : ['campaignId', 'owner'], path);
      const test = hasTest ? bool(parsed.test, `${path}.test`) : undefined;
      if (test && parsed.owner !== 'ours') invalid(`${path}.test`);
      if (typeof parsed.campaignId !== 'string' || !/^\d{1,24}$/.test(parsed.campaignId)) return invalid(`${path}.campaignId`);
      return { campaignId: parsed.campaignId, owner: choice(parsed.owner, `${path}.owner`, ['ours', 'freelancer'] as const), ...(test === undefined ? {} : { test }) };
    }, (row) => row.campaignId, 10_000),
    expectedGoogleCampaigns: list(value.expectedGoogleCampaigns, 'expectedGoogleCampaigns', (row, path) => {
      const parsed = object(row, ['campaignId'], path);
      const campaignId = accountId(parsed.campaignId, `${path}.campaignId`);
      if (!campaignId) return invalid(`${path}.campaignId`);
      return { campaignId };
    }, (row) => row.campaignId),
    mailchimpPlanLimit: number(value.mailchimpPlanLimit, 'mailchimpPlanLimit', Number.MAX_SAFE_INTEGER, true, true, 1),
    mailchimpBillingDay: number(value.mailchimpBillingDay, 'mailchimpBillingDay', 31, true, true, 1),
    gorgiasHandoverViewId: (() => {
      if (typeof value.gorgiasHandoverViewId !== 'string') return invalid('gorgiasHandoverViewId');
      const id = value.gorgiasHandoverViewId.trim();
      return id === '' || /^[1-9]\d{0,24}$/.test(id) ? id : invalid('gorgiasHandoverViewId');
    })(),
    gorgiasHandoverTag: (() => {
      if (typeof value.gorgiasHandoverTag !== 'string') return invalid('gorgiasHandoverTag');
      const tag = value.gorgiasHandoverTag.trim();
      return tag.length > 0 && tag.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(tag) ? tag : invalid('gorgiasHandoverTag');
    })(),
    gorgiasHandoverWaitHours: (() => {
      const hours = value.gorgiasHandoverWaitHours;
      return typeof hours === 'number' && Number.isFinite(hours) && hours >= 1 && hours <= 720
        ? hours : invalid('gorgiasHandoverWaitHours');
    })(),
    gorgiasIssueTags: list(value.gorgiasIssueTags, 'gorgiasIssueTags', (row, path) => {
      const parsed = object(row, ['tag', 'reason'], path);
      if (typeof parsed.tag !== 'string') return invalid(`${path}.tag`);
      const tag = parsed.tag.trim();
      if (!tag || tag.length > ISSUE_TAG_TEXT_LIMIT || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(tag))
        return invalid(`${path}.tag`);
      return {tag, reason: choice(parsed.reason, `${path}.reason`, ISSUE_REASONS)};
    }, row => row.tag, ISSUE_TAG_LIMIT),
    blendedMetaTripwireGbp: requiredNumber(value.blendedMetaTripwireGbp, 'blendedMetaTripwireGbp', 100_000, false, 0.01),
    creatorRules: {
      assetCapGbp: requiredNumber(rules.assetCapGbp, 'creatorRules.assetCapGbp', 100_000),
      minimumUsageMonths: requiredNumber(rules.minimumUsageMonths, 'creatorRules.minimumUsageMonths', 120, true),
      pushPriceBeforeExtendingUsage: bool(rules.pushPriceBeforeExtendingUsage, 'creatorRules.pushPriceBeforeExtendingUsage'),
      acceptOpeningOffer: bool(rules.acceptOpeningOffer, 'creatorRules.acceptOpeningOffer'),
      briefPaymentPercent: requiredNumber(rules.briefPaymentPercent, 'creatorRules.briefPaymentPercent', 100),
      deliveryPaymentPercent: requiredNumber(rules.deliveryPaymentPercent, 'creatorRules.deliveryPaymentPercent', 100),
      offerCreatorLink: bool(rules.offerCreatorLink, 'creatorRules.offerCreatorLink'),
      useAffiliateWording: bool(rules.useAffiliateWording, 'creatorRules.useAffiliateWording'),
    },
    waitingContacts: list(value.waitingContacts, 'waitingContacts', (row, path) => {
      const parsed = object(row, ['business', 'role'], path);
      return { business: businessText(parsed.business, `${path}.business`), role: businessText(parsed.role, `${path}.role`) };
    }, (row) => `${row.business}/${row.role}`),
    waitingOnDays: requiredNumber(value.waitingOnDays, 'waitingOnDays', 365, true, 1),
    deadlines: list(value.deadlines, 'deadlines', (row, path) => {
      const parsed = object(row, ['label', 'date'], path);
      return { label: text(parsed.label, `${path}.label`), date: date(parsed.date, `${path}.date`) };
    }, (row) => row.label),
    keyExpiryDates: list(value.keyExpiryDates, 'keyExpiryDates', (row, path) => {
      const parsed = object(row, ['keyName', 'expiresOn'], path);
      return { keyName: choice(parsed.keyName, `${path}.keyName`, SETTINGS_KEY_NAMES), expiresOn: date(parsed.expiresOn, `${path}.expiresOn`) };
    }, (row) => row.keyName),
    morningSummaryEnabled: bool(value.morningSummaryEnabled, 'morningSummaryEnabled'),
    alertQuietHours: {start: cutoff(quiet.start, 'alertQuietHours.start'), end: cutoff(quiet.end, 'alertQuietHours.end')},
    morningOpensFirst: bool(value.morningOpensFirst, 'morningOpensFirst'),
    brand: choice(value.brand, 'brand', ['one-of-one'] as const),
  };
  settings.productSuppliers.forEach((row, index) => {
    if (!settings.supplierLeadTimes.some(lead => lead.supplier === row.supplier)) invalid(`productSuppliers.${index}.supplier`);
  });
  if (settings.cppUkTargetGbp > settings.cppUkBreakEvenGbp) invalid('cppUkTargetGbp');
  if (settings.cppUsTargetGbp > settings.cppUsBreakEvenGbp) invalid('cppUsTargetGbp');
  if (Math.abs(settings.creatorRules.briefPaymentPercent + settings.creatorRules.deliveryPaymentPercent - 100) > 0.000001) {
    throw new SettingsValidationError(['creatorRules.briefPaymentPercent', 'creatorRules.deliveryPaymentPercent']);
  }
  return settings;
}

export function validateSettings(input: unknown): Settings {
  return validatedSettings(input);
}

function changedFields(previous: unknown, next: unknown, path = ''): string[] {
  if (JSON.stringify(previous) === JSON.stringify(next)) return [];
  if (['series', 'productSuppliers'].includes(path) && Array.isArray(previous) && Array.isArray(next) && previous.length !== next.length) return [path];
  if (path === 'overheads' && Array.isArray(previous) && Array.isArray(next) && previous.length !== next.length) return [path];
  if ((previous && typeof previous === 'object') || (next && typeof next === 'object')) {
    const before = (previous ?? {}) as Record<string, unknown>;
    const after = (next ?? {}) as Record<string, unknown>;
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .flatMap((key) => changedFields(before[key], after[key], path ? `${path}.${key}` : key));
  }
  return [path];
}

const legacySeriesKeys = ['series1OrderDate', 'series1UkLandingOffsetDays', 'series1UsLandingOffsetDays', 'series1UkTargetDate', 'series1UsTargetDate'];
const mergeSeries = (row: { values: Settings; series: Series[] | null }): Settings => storedSettings(row.series === null ? row.values : { ...row.values, series: row.series });

function storedSettings(input: unknown): Settings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return validateSettings(input);
  const defaults = defaultSettings();
  // Older documents acquire new defaults on read without changing their
  // version or creating an audit entry; the next ordinary save persists them.
  const stored: Record<string, unknown> = {
    ...creativeSettingsDefaults(),
    ...plannerDefaults(),
    ...salesTargetDefaults(),
    ...askDefaults(),
    adRules: adRulesDefaults(),
    metaSources: defaults.metaSources,
    ourActors: defaults.ourActors,
    freelancerLabel: defaults.freelancerLabel,
    inboundStock: defaults.inboundStock,
    keyDates: defaults.keyDates,
    morningOpensFirst: defaults.morningOpensFirst,
    alertQuietHours: defaults.alertQuietHours,
    corporationTaxPercent: defaults.corporationTaxPercent,
    googleNetworkSpendFloorGbp: defaults.googleNetworkSpendFloorGbp,
    googleNetworkRoasFloor: defaults.googleNetworkRoasFloor,
    googleContentShareMaxPct: defaults.googleContentShareMaxPct,
    googleContentSpendFloorGbp: defaults.googleContentSpendFloorGbp,
    googleNoSaleSpendFloorGbp: defaults.googleNoSaleSpendFloorGbp,
    googleBreakEvenReturnUk: defaults.googleBreakEvenReturnUk,
    googleBreakEvenReturnUs: defaults.googleBreakEvenReturnUs,
    googleContactName: defaults.googleContactName,
    mailchimpPlanLimit: defaults.mailchimpPlanLimit,
    mailchimpBillingDay: defaults.mailchimpBillingDay,
    gorgiasHandoverViewId: defaults.gorgiasHandoverViewId,
    gorgiasHandoverTag: defaults.gorgiasHandoverTag,
    gorgiasHandoverWaitHours: defaults.gorgiasHandoverWaitHours,
    gorgiasIssueTags: defaults.gorgiasIssueTags,
    waitingOnDays: defaults.waitingOnDays,
    ...input as Record<string, unknown>,
  };
  if (!Object.hasOwn(stored, 'series')) stored.series = [originalSeries(stored)];
  for (const key of legacySeriesKeys) delete stored[key];
  if (stored.adRules && typeof stored.adRules === 'object' && !Array.isArray(stored.adRules)
    && [Object.prototype, null].includes(Object.getPrototypeOf(stored.adRules))
    && !Object.hasOwn(stored.adRules, 'flatJudgeGbp')) {
    stored.adRules = { ...stored.adRules, flatJudgeGbp: defaults.adRules.flatJudgeGbp };
  }
  if (!Object.hasOwn(stored, 'overheads') && !Object.hasOwn(stored, 'monthlyOverheadsGbp')) return validateSettings(stored);
  const { monthlyOverheadsGbp, ...values } = stored;
  const overheads = Object.hasOwn(stored, 'overheads') ? stored.overheads
    : typeof monthlyOverheadsGbp === 'number' && monthlyOverheadsGbp > 0
      ? [{ name: 'Overheads', monthlyGbp: monthlyOverheadsGbp, startMonth: '', endMonth: '' }] : [];
  const row = Array.isArray(overheads) && overheads.length === 1 ? overheads[0] as Record<string, unknown> | null : null;
  // The retired scalar allowed more than a new item. Preserve its exact converted
  // shape on reads; every save still uses the new item limit.
  const legacyOverhead = !!row && typeof row === 'object' && row.name === 'Overheads'
    && row.startMonth === '' && row.endMonth === '';
  return validatedSettings({ ...values, overheads }, legacyOverhead);
}

async function hasSeriesStorage(db: Database): Promise<boolean> {
  return (await db.query<{ present: boolean }>("SELECT to_regclass('pulse.configured_series') IS NOT NULL AS present")).rows[0]?.present === true;
}

async function hasPlannerStorage(db: Database): Promise<boolean> {
  return (await db.query<{ present: boolean }>("SELECT to_regclass('pulse.stock_planner_settings') IS NOT NULL AS present")).rows[0]?.present === true;
}

async function hasAskStorage(db: Database): Promise<boolean> {
  return (await db.query<{ present: boolean }>("SELECT to_regclass('pulse.ask_settings') IS NOT NULL AS present")).rows[0]?.present === true;
}

async function hasTargetStorage(db: Database): Promise<boolean> {
  return (await db.query<{ present: boolean }>("SELECT to_regclass('pulse.sales_target_settings') IS NOT NULL AS present")).rows[0]?.present === true;
}

async function ensureSettings(db: Database): Promise<void> {
  const { series: _series, seasonalMultipliers: _months, reorderSafetyWeeks: _weeks, productSuppliers: _suppliers, askModel: _model, askDailyCapGbp: _cap, salesTargetYear: _year, salesTargets: _targets, ...values } = defaultSettings();
  await db.query('INSERT INTO pulse.settings (values) VALUES ($1) ON CONFLICT (singleton) DO NOTHING', [JSON.stringify(values)]);
}

export async function readSettings(db: Database, options: { seed?: boolean } = {}): Promise<SettingsSnapshot> {
  if (options.seed !== false) await ensureSettings(db);
  type Row = { version: number; values: Settings; series: Series[] | null; planner: PlannerSettings | null; ask: AskSettings | null; targets: SalesTargetSettings | null };
  const select = (series: boolean, planner: boolean, ask: boolean, targets: boolean) => db.query<Row>(`
    SELECT settings.version, settings.values, ${series ? 'configured_series.series' : 'NULL'} AS series,
      ${planner ? 'stock_planner_settings.values' : 'NULL'} AS planner,
      ${ask ? 'ask_settings.values' : 'NULL'} AS ask,
      ${targets ? 'sales_target_settings.values' : 'NULL'} AS targets FROM pulse.settings
      ${series ? 'LEFT JOIN pulse.configured_series USING (singleton)' : ''}
      ${planner ? 'LEFT JOIN pulse.stock_planner_settings USING (singleton)' : ''}
      ${ask ? 'LEFT JOIN pulse.ask_settings USING (singleton)' : ''}
      ${targets ? 'LEFT JOIN pulse.sales_target_settings USING (singleton)' : ''} WHERE singleton = true`);
  let rows: Row[];
  try {
    ({ rows } = await select(true, true, true, true));
  } catch (error) {
    if ((error as { code?: string })?.code !== '42P01') throw error;
    ({ rows } = await select(await hasSeriesStorage(db), await hasPlannerStorage(db), await hasAskStorage(db), await hasTargetStorage(db)));
  }
  if (!rows[0] && options.seed === false) return { version: 0, values: defaultSettings() };
  if (!rows[0]) throw new Error('Settings are unavailable');
  return { version: rows[0].version, values: mergeSeries({ ...rows[0], values: { ...rows[0].values, ...rows[0].planner, ...rows[0].ask, ...rows[0].targets } }) };
}

export async function saveSettings(db: Database, input: unknown, credentialId: string): Promise<SettingsSaveResult> {
  const request = object(input, ['version', 'values'], '');
  const version = requiredNumber(request.version, '', 2_147_483_646, true);
  const values = validateSettings(request.values);
  const saved = await db.transaction(async (transaction) => {
    await ensureSettings(transaction);
    const current = await transaction.query<{ version: number; values: Settings }>(
      'SELECT version, values FROM pulse.settings WHERE singleton = true FOR UPDATE',
    );
    const row = current.rows[0];
    if (!row) throw new Error('Settings are unavailable');
    if (row.version !== version) throw new SettingsConflictError();
    const configured = await hasSeriesStorage(transaction)
      ? (await transaction.query<{ series: Series[] }>('SELECT series FROM pulse.configured_series')).rows[0]?.series
      : undefined;
    const planner = await hasPlannerStorage(transaction)
      ? (await transaction.query<{ values: PlannerSettings }>('SELECT values FROM pulse.stock_planner_settings')).rows[0]?.values
      : undefined;
    const ask = await hasAskStorage(transaction)
      ? (await transaction.query<{ values: AskSettings }>('SELECT values FROM pulse.ask_settings')).rows[0]?.values
      : undefined;
    const targets = await hasTargetStorage(transaction)
      ? (await transaction.query<{ values: SalesTargetSettings }>('SELECT values FROM pulse.sales_target_settings')).rows[0]?.values
      : undefined;
    const previous = mergeSeries({ values: { ...row.values, ...planner, ...ask, ...targets }, series: configured ?? null });
    const deleted = previous.series.filter(series => !values.series.some(next => next.key === series.key && next.sku === series.sku));
    if (deleted.length) {
      const protectedSkus = await snapshotSkus(transaction);
      if (deleted.some(series => protectedSkus.has(series.sku))) invalid('series');
    }
    const fields = changedFields(previous, values);
    if (fields.length === 0) return { version, values, changedFields: [] };
    const { series, seasonalMultipliers, reorderSafetyWeeks, productSuppliers, askModel, askDailyCapGbp, salesTargetYear, salesTargets, ...base } = values;
    const legacy = Object.fromEntries(Object.entries(row.values).filter(([key]) => legacySeriesKeys.includes(key)));
    await transaction.query('UPDATE pulse.settings SET values = $1, version = version + 1, updated_at = now() WHERE singleton = true', [JSON.stringify({ ...base, ...legacy })]);
    if (fields.some(field => field === 'series' || field.startsWith('series.'))) {
      await transaction.query(`INSERT INTO pulse.configured_series (series) VALUES ($1)
        ON CONFLICT (singleton) DO UPDATE SET series = EXCLUDED.series`, [JSON.stringify(series)]);
    }
    if (fields.some(field => ['seasonalMultipliers', 'reorderSafetyWeeks', 'productSuppliers'].includes(field.split('.')[0]!))) {
      await transaction.query(`INSERT INTO pulse.stock_planner_settings (values) VALUES ($1)
        ON CONFLICT (singleton) DO UPDATE SET values = EXCLUDED.values`, [JSON.stringify({ seasonalMultipliers, reorderSafetyWeeks, productSuppliers })]);
    }
    if (fields.includes('askModel') || fields.includes('askDailyCapGbp')) {
      await transaction.query(`INSERT INTO pulse.ask_settings (values) VALUES ($1)
        ON CONFLICT (singleton) DO UPDATE SET values = EXCLUDED.values`, [JSON.stringify({ askModel, askDailyCapGbp })]);
    }
    if (fields.some(field => ['salesTargetYear', 'salesTargets'].includes(field.split('.')[0]!))) {
      await transaction.query(`INSERT INTO pulse.sales_target_settings (values) VALUES ($1)
        ON CONFLICT (singleton) DO UPDATE SET values = EXCLUDED.values`, [JSON.stringify({ salesTargetYear, salesTargets })]);
    }
    for (const field of fields) {
      await transaction.query(`
        WITH entry AS (
          INSERT INTO pulse.audit_log (event, credential_id) VALUES ('settings_changed', $1) RETURNING id
        )
        INSERT INTO pulse.settings_changes (audit_id, field) SELECT id, $2 FROM entry
      `, [credentialId, field]);
    }
    return { version: version + 1, values, changedFields: fields };
  });
  if (saved.changedFields.some((field) => field === 'metaOwners' || field.startsWith('metaOwners.')))
    invalidateMetaCampaigns(db);
  return saved;
}
