import { askModels } from './ask/protocol.js';
import { seriesPaceDates } from './series-pace/dates.js';
import { paceDate } from './series-pace/model.js';
import { seriesMarkets, sharedSeriesSkuWarning } from './series-pace/series.js';
import { tickerHead, tickerHtml } from './ticker/view.js';
import { SETTINGS_KEY_NAMES, type SettingsSnapshot, type Settings } from './settings.js';
import type { ShopifyCost } from './shopify/costs.js';
import { ukToday } from './hero-range.js';
import { monthlyOverheadTotal } from './overheads.js';
import type { MetaCampaignView } from './ad-spend/model.js';
import type { CampaignSyncState } from './ad-spend/campaign-cache.js';
import { campaignSyncText } from './ad-spend/campaign-status.js';
import { formatNumber, formatPounds } from './money.js';
import { monthNames, salesTargetTotal } from './sales-target.js';
import { creativeFeatureFlags } from './creatives/config.js';
import type { ActorChoices } from './meta-adsets/activity.js';
import { appConfig } from './config.js';
import { inboundProductWarning } from './shopify/stock-gap.js';
import { pushDeviceHtml } from './push/view.js';
import {ISSUE_REASONS, ISSUE_TAG_LIMIT, ISSUE_TAG_TEXT_LIMIT} from './issues/taxonomy.js';

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'time' | 'date' | 'month' | 'checkbox';
  nullable?: boolean;
  optional?: boolean;
  integer?: boolean;
  step?: string;
  min?: number;
  max?: number;
  maxlength?: number;
  hint?: string;
  options?: readonly { value: string; label: string }[];
  list?: string;
};

function field(definition: Field, value: unknown, prefix = ''): string {
  const path = prefix ? `${prefix}.${definition.key}` : definition.key;
  const id = `setting-${path.replaceAll('.', '-')}`;
  const type = definition.type ?? 'text';
  const hint = definition.hint ? `<small id="${id}-help">${escapeHtml(definition.hint)}</small>` : '';
  const describedBy = definition.hint ? ` aria-describedby="${id}-help"` : '';
  const attributes = `id="${id}" name="${path}" data-setting-path="${path}"${describedBy}${definition.list ? ` list="${escapeHtml(definition.list)}"` : ''}`;
  if (type === 'checkbox') {
    return `<div class="setting-field setting-check"><label for="${id}"><input ${attributes} type="checkbox"${value === true ? ' checked' : ''}><span>${escapeHtml(definition.label)}</span></label>${hint}</div>`;
  }
  const input = definition.options
    ? `<select ${attributes}>${definition.options.map((option) => `<option value="${escapeHtml(option.value)}"${option.value === value ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select>`
    : `<input ${attributes} type="${type}" value="${escapeHtml(value === null || value === undefined ? '' : String(value))}"${definition.nullable ? ' data-nullable="true" placeholder="Not set"' : definition.optional ? '' : ' required'}${type === 'number' ? ` min="${definition.min ?? 0}" step="${definition.step ?? (definition.integer ? '1' : '0.01')}"${definition.max === undefined ? '' : ` max="${definition.max}"`}` : ''}${type === 'text' ? ` maxlength="${definition.maxlength ?? 160}" autocomplete="off"` : ''}${type === 'month' ? ' data-month-input pattern="[0-9]{4}-(0[1-9]|1[0-2])" maxlength="7" placeholder="YYYY-MM" autocomplete="off"' : ''}>`;
  return `<div class="setting-field"><label for="${id}">${escapeHtml(definition.label)}</label>${input}${hint}</div>`;
}

function fields(definitions: readonly Field[], values: object, prefix = ''): string {
  return definitions.map((definition) => field(definition, (values as Record<string, unknown>)[definition.key], prefix)).join('');
}

function collection(key: string, label: string, definitions: readonly Field[], rows: readonly object[], note: string, costs?: Record<string, string>, options: { maxRows?: number; footer?: string; heading?: string; rowExtra?: (value: Record<string, unknown>) => string; rowHint?: (value: Record<string, unknown>) => string; reorder?: boolean; protectedSkus?: ReadonlySet<string> } = {}): string {
  const row = (value: Record<string, unknown>, index: number | string) => `<fieldset class="setting-row"><legend>${escapeHtml(label)} <span data-row-number>${typeof index === 'number' ? index + 1 : ''}</span></legend><div class="setting-row-fields">${fields(definitions, value, `${key}.${index}`)}${options.rowHint ? `<p class="setting-help setting-warning" data-row-hint${options.rowHint(value) ? '' : ' hidden'}>${escapeHtml(options.rowHint(value))}</p>` : ''}</div>${options.rowExtra?.(value) ?? ''}${costs ? `<p class="setting-help" data-shopify-cost>${escapeHtml(costs[String(value.sku)] ?? 'Not in Shopify')}</p>` : ''}<button class="btn setting-remove" type="button" data-remove-row${options.protectedSkus?.has(String(value.sku)) ? ' disabled title="This SKU has snapshots"' : ''} aria-label="Remove ${escapeHtml(label.toLowerCase())}">Remove</button>${options.reorder ? '<button class="btn" type="button" data-move-row="up">Move up</button><button class="btn" type="button" data-move-row="down">Move down</button>' : ''}</fieldset>`;
  return `<section class="setting-collection" data-settings-list="${key}"${options.protectedSkus ? ` data-protected-skus="${escapeHtml(JSON.stringify([...options.protectedSkus]))}"` : ''}${options.maxRows === undefined ? '' : ` data-list-max="${options.maxRows}"`} aria-labelledby="${key}-heading">
    <h3 id="${key}-heading">${escapeHtml(options.heading ?? label)} <span class="setting-count" data-list-count>${formatNumber(rows.length)}</span></h3>
    <p class="setting-help">${escapeHtml(note)}</p>
    <div data-list-rows${costs ? ` data-shopify-cost-map="${escapeHtml(JSON.stringify(costs))}"` : ''}>${rows.map((value, index) => row(value as Record<string, unknown>, index)).join('')}</div>
    <p class="setting-empty" data-list-empty${rows.length ? ' hidden' : ''}>None added yet.</p>
    <template data-list-template>${row({}, '__index__')}</template>
    <button class="btn setting-add" type="button" data-add-row${options.maxRows !== undefined && rows.length >= options.maxRows ? ' disabled' : ''}>Add ${escapeHtml(label.toLowerCase())}</button>
    ${options.footer ?? ''}
  </section>`;
}

function section(title: string, description: string, content: string, open = false): string {
  return `<details class="settings-section glass"${open ? ' open' : ''}><summary><span>${escapeHtml(title)}<small>${escapeHtml(description)}</small></span><span class="setting-chevron" aria-hidden="true">⌄</span></summary><div class="settings-section-body">${content}</div></details>`;
}

const number = (key: string, label: string, extra: Partial<Field> = {}): Field => ({ key, label, type: 'number', ...extra });
const checkbox = (key: string, label: string): Field => ({ key, label, type: 'checkbox' });

function campaignOwners(campaigns: readonly MetaCampaignView[], sync: CampaignSyncState, settings: Settings): string {
  const newest = [...campaigns].sort((a, b) => Date.parse(b.createdAt ?? b.firstSeen) - Date.parse(a.createdAt ?? a.firstSeen));
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' });
  const row = (campaign: MetaCampaignView) => {
    const id = `meta-owner-${campaign.id}`;
    const created = campaign.createdAt ? `<time datetime="${escapeHtml(campaign.createdAt)}">${escapeHtml(date.format(new Date(campaign.createdAt)))}</time>` : 'not provided';
    return `<div class="setting-campaign" data-meta-campaign="${escapeHtml(campaign.id)}" data-saved-owner="${campaign.owner}" data-confirmed="${campaign.confirmed}" data-saved-test="${!!settings.metaOwners.find(r => r.campaignId === campaign.id)?.test}">
      <div class="setting-campaign-detail"><h4>${escapeHtml(campaign.name)}</h4><p class="setting-help">${escapeHtml(campaign.status.replaceAll('_', ' ').toLowerCase())} · Created ${created} · ${campaign.mode === 'sample' ? 'sample data' : 'live'}</p>${campaign.confirmed ? '' : '<span class="setting-campaign-new" data-campaign-new>New, check owner</span>'}</div>
      <div class="setting-field"><label for="${escapeHtml(id)}">Owner</label><select id="${escapeHtml(id)}" data-campaign-owner aria-label="Owner for ${escapeHtml(campaign.name)}"><option value="ours"${campaign.owner === 'ours' ? ' selected' : ''}>Ours</option><option value="freelancer"${campaign.owner === 'freelancer' ? ' selected' : ''}>Freelancer</option></select></div>
      <label class="setting-check"><input type="checkbox" data-campaign-test${settings.metaOwners.find(r => r.campaignId === campaign.id)?.test ? ' checked' : ''}${campaign.owner !== 'ours' ? ' disabled' : ''}> Test campaign (ours only)</label>
      <button class="btn" type="button" data-save-campaign aria-label="Save owner for ${escapeHtml(campaign.name)}">Save</button>
    </div>`;
  };
  const active = newest.filter((campaign) => campaign.status === 'ACTIVE');
  const inactive = newest.filter((campaign) => campaign.status !== 'ACTIVE');
  return `<section class="setting-collection" aria-labelledby="metaOwners-heading"><h3 id="metaOwners-heading">Meta campaigns <span class="setting-count">${formatNumber(campaigns.length)}</span></h3><p class="setting-help" data-campaign-sync data-state="${sync.state}">${escapeHtml(campaignSyncText(sync))}</p><p class="setting-help">Campaigns appear automatically. New campaigns have no ad-set verdict until you save their owner. Save each row to confirm it; this saves a local rule and does not change Meta.</p><div class="setting-campaigns">${active.map(row).join('')}</div>${inactive.length ? `<details class="setting-campaign-inactive"><summary>Show ${formatNumber(inactive.length)} inactive</summary><div class="setting-campaigns">${inactive.map(row).join('')}</div></details>` : ''}</section>`;
}

function actorPicker(values: Settings, choices?: ActorChoices): string {
  const actors = choices?.actors ?? [];
  const hint = (value: Record<string, unknown>) => value.actorId && choices?.hasRead && !actors.some(actor => actor.id === value.actorId)
    ? '⚠ Not seen in the last 7 UK days. Check this actor ID.' : '';
  const footer = `<div data-actor-choices data-has-read="${!!choices?.hasRead}"><h4>Actors seen in the last 7 UK days</h4><p class="setting-help">${escapeHtml(choices?.line ?? 'Waiting for a live Meta activity read.')} ${choices?.hasRead ? 'Names come from Meta; only the actor ID is saved.' : 'Waiting for the first activity read to check actor IDs.'}</p><datalist id="recent-meta-actors">${actors.map(actor => `<option value="${escapeHtml(actor.id)}">${escapeHtml(actor.name)}</option>`).join('')}</datalist>${actors.length ? `<div class="setting-actors">${actors.map(actor => `<div class="setting-actor"><p>${escapeHtml(actor.name)}<small>${escapeHtml(actor.id)}</small></p><button class="btn setting-actor-pick" type="button" data-pick-actor="${escapeHtml(actor.id)}" aria-label="Use actor ${escapeHtml(actor.name)}">＋ Use actor</button></div>`).join('')}</div>` : '<p class="setting-help">No recent actors to choose from yet.</p>'}</div>`;
  return collection('ourActors', 'Our actors', [{ key: 'actorId', label: 'Actor ID', list: 'recent-meta-actors' }], values.ourActors, 'Choose a recent actor or enter an ID. An empty list treats every change as not ours. Choose Save settings to keep edits.', undefined, { footer, rowHint: hint });
}

export function settingsPage(snapshot: SettingsSnapshot, shopifyCosts: readonly ShopifyCost[] = [], mode: 'sample' | 'live' = 'sample', now = new Date(), metaCampaigns: readonly MetaCampaignView[] = [], campaignSync: CampaignSyncState = { state: 'pending', at: null }, creativeFlags = creativeFeatureFlags(), actorChoices?: ActorChoices, stockProductNames: readonly string[] = appConfig.shopify.stockProducts.map(product => product.name), protectedSkus: ReadonlySet<string> = new Set(), sharedSkus: readonly string[] = []): string {
  const values = snapshot.values;
  const costLabels: Record<string, string> = Object.create(null);
  for (const c of shopifyCosts) if (c.sku) {
    const seen = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(c.last_seen_at));
    const amount = c.amount_pence === null ? 'no cost set' : c.currency === 'GBP' ? formatPounds(Number(c.amount_pence) / 100) : `${c.currency} ${formatNumber(Number(c.amount_pence)/100, 2)}`;
    costLabels[c.sku] = `Shopify · ${mode === 'sample' ? 'sample data' : 'live'}: ${amount} · last seen ${seen}`;
  }
  const goals = section('Goals & overheads', 'The targets behind your business.', `<div class="settings-grid">${fields([
    number('goalOrdersPerDay', 'Order goal per day', { integer: true, min: 1 }),
    number('goalNetMarginPercent', 'Net margin goal (%)', { max: 100 }),
    number('paymentFeePercent', 'Payment fee rate (%)', { nullable: true, max: 100 }),
    number('corporationTaxPercent', 'Corporation tax rate (%)', { max: 100 }),
  ], values)}</div><h3>Sales target by month</h3><p class="setting-help">Net sales, after discounts and refunds, without VAT or postage. Home tracks the year against these.</p><div class="settings-grid">${fields([
    number('salesTargetYear', 'Target year', { integer: true, min: 2026, max: 2100 }),
  ], values)}${values.salesTargets.map((target, month) => field(number(String(month), `${monthNames[month]!} (£)`, { max: 100_000_000 }), target, 'salesTargets')).join('')}</div><p class="setting-overheads-total" data-sales-target-total>${salesTargetTotal(values.salesTargets)}</p>${collection('overheads', 'Overhead', [
    { key: 'name', label: 'Name', maxlength: 60 },
    number('monthlyGbp', 'Monthly amount (£)', { max: 1_000_000 }),
    { key: 'startMonth', label: 'Start month (optional)', type: 'month', optional: true },
    { key: 'endMonth', label: 'End month (optional)', type: 'month', optional: true },
  ], values.overheads, 'Add each fixed monthly cost as its own item, without VAT. Blank months apply to all months.', undefined, {
    heading: 'Overheads', maxRows: 50,
    footer: `<p class="setting-overheads-total" data-overheads-total>Total this month: ${formatPounds(monthlyOverheadTotal(values.overheads, ukToday(now).slice(0, 7)))}</p><p class="setting-help">Each item is spread evenly over the days of its month.</p>`,
  })}`, true);
  const advertising = section('Ad rules', 'Local rules: break-even, kill and step proposals. No automatic actions.', `<div class="settings-grid">${fields([
    number('cppUkBreakEvenGbp', 'UK break-even cost (£)'), number('cppUkTargetGbp', 'UK target cost (£)', { hint: 'At or below the UK break-even cost.' }),
    number('cppUsBreakEvenGbp', 'US break-even cost (£)'), number('cppUsTargetGbp', 'US target cost (£)', { hint: 'At or below the US break-even cost.' }),
    number('blendedMetaTripwireGbp', 'Blended Meta tripwire (£)', { min: 0.01 }),
  ], values)}</div>${(['uk','us'] as const).map(market => `<h3>${market.toUpperCase()} rules</h3><div class="settings-grid">${fields([
    number('overrideGbp', 'Dated break-even override (£)', {nullable:true,min:0.01}),
    {key:'overrideUntil',label:'Override until (UK day)',type:'date',optional:true},
    number('killBar','Kill bar × break-even',{min:1,max:10}),number('slippingBar','Slipping bar × break-even',{min:1,max:10}),
    number('atcBarGbp','Add-to-cart cost bar (£)',{min:0.01}),number('upliftPercent','Mon–Sat uplift (%)',{max:1000}),
  ],values.adRules[market],`adRules.${market}`)}</div><p class="setting-help" data-ad-override="${market}">${values.adRules[market].overrideUntil ? `${values.adRules[market].overrideUntil < ukToday(now) ? 'Expired' : 'override to'} ${values.adRules[market].overrideUntil}` : 'No dated override'}</p>`).join('')}
  <p class="setting-help">Daily budget is the Sunday base. Mon–Sat uses the market uplift. Spike dates are fixed in the rules.</p><div class="settings-grid">${fields([
    number('killFloorGbp','Kill window spend floor (£)',{min:0.01}),
    number('flatJudgeGbp','Flat test judgement spend (£)',{min:0.01,max:100_000}),
    number('slippingFloorGbp','Slipping window spend floor (£)',{min:0.01}),
    number('freelancerTriggerGbp','Freelancer purchase-cost trigger (£)',{min:0.01}),number('testShareCapPercent','Test share cap (%)',{max:100}),
  ],values.adRules,'adRules')}</div>`);
  const costs = section('Costs & dispatch', 'Shopify unit costs first; starting costs are the fallback.', `<div class="settings-grid">${fields([
    number('jjGbpPerUsd', 'J&J GBP per USD', { step: '0.000001', min: 0.000001, max: 100, hint: 'Check each invoice. New uploads retain this rate; earlier parcels keep theirs.' }),
    number('flatFulfilmentUkGbp', 'UK flat fulfilment cost (£)', { nullable: true }),
    number('flatFulfilmentUsGbp', 'US flat fulfilment cost (£)', { nullable: true }),
    { key: 'dispatchCutoffUk', label: 'Northampton dispatch cut-off', type: 'time', hint: 'Europe/London local time.' },
    { key: 'dispatchCutoffUs', label: 'Ohio dispatch cut-off', type: 'time', hint: 'America/New_York local time.' },
  ], values)}</div>${collection('startingCogs', 'SKU cost', [
    { key: 'sku', label: 'SKU' }, number('unitCostGbp', 'Starting unit cost (£)', { nullable: true }),
  ], values.startingCogs, "Shopify’s cost per item comes first. These rows are the fallback for a SKU with no Shopify cost. Blank means unknown, never zero.", costLabels)}`);
  const stock = section('Stock planning', 'Supplier timing and components per kit.', `<div class="settings-grid">${fields([
    number('reorderSafetyWeeks', 'Reorder planner safety (weeks)', { max: 104 }),
    number('safetyWeeks', 'Safety stock (weeks)'),
    number('seasonalMultiplier', 'Seasonal multiplier', { nullable: true, min: 0.01 }),
    number('markersPerKit', 'Markers per kit', { nullable: true, integer: true }),
    number('pencilsPerKit', 'Pencils per kit', { nullable: true, integer: true }),
  ], values)}</div><h3>Monthly reorder multipliers</h3><div class="settings-grid">${values.seasonalMultipliers.map((multiplier, index) => field(number(String(index),
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short' }).format(new Date(Date.UTC(2000, index, 1))), { min: 0.2, max: 5, step: 'any' }), multiplier, 'seasonalMultipliers')).join('')}</div>${collection('supplierLeadTimes', 'Supplier lead time', [
    { key: 'supplier', label: 'Supplier business' }, number('days', 'Days', { nullable: true, integer: true, max: 730 }),
    number('ukDays', 'UK days', { nullable: true, integer: true, max: 730 }),
    number('usDays', 'US days', { nullable: true, integer: true, max: 730 }),
  ], values.supplierLeadTimes, 'UK and US lead times apply to the stock planner. Blank uses Days. Home warns when cover falls below the shortest Days value and no arrival is listed. On Home, no arrival date is assumed.')}${collection('productSuppliers', 'Product supplier', [
    { key: 'product', label: 'Product or SKU', list: 'inbound-stock-products' },
    { key: 'supplier', label: 'Supplier business', list: 'stock-suppliers' },
  ], values.productSuppliers, 'Match each accessory to a business from Supplier lead time.', undefined, {
    footer: `<datalist id="stock-suppliers">${values.supplierLeadTimes.map(row => `<option value="${escapeHtml(row.supplier)}"></option>`).join('')}</datalist>`,
  })}${collection('inboundStock', 'Inbound stock', [
    { key: 'product', label: 'Product', list: 'inbound-stock-products', hint: 'Use the product name shown in Stock and cover.' },
    { key: 'market', label: 'Market', options: [{ value: 'uk', label: 'UK' }, { value: 'us', label: 'US' }] },
    number('quantity', 'Quantity', { integer: true, min: 1, max: 1_000_000 }),
    { key: 'expectedDate', label: 'Expected arrival (UK date)', type: 'date' },
  ], values.inboundStock, 'Confirmed arrivals by product and market; pack rows are listed but cannot raise a gap until packs have a cover. Dates before today no longer count as the next arrival. Saving changes only the local stock plan.', undefined, {
    rowHint: row => inboundProductWarning(row.product, stockProductNames),
    footer: `<datalist id="inbound-stock-products">${stockProductNames.map(product => `<option value="${escapeHtml(product)}"></option>`).join('')}</datalist>`,
  })}`);
  const seriesFields: Field[] = [
    { key: 'key', label: 'Series key', maxlength: 20, hint: 'Short lowercase slug, for example invented-2.' },
    { key: 'name', label: 'Display name', maxlength: 80 },
    { key: 'sku', label: 'Inventory SKU', maxlength: 64 },
    { key: 'productId', label: 'Shopify product ID', optional: true, hint: 'Digits only. Required if multiple products share the SKU.' },
    ...seriesMarkets.flatMap((market): Field[] => [
      { key: `${market}LaunchDate`, label: `${market} launch date`, type: 'date' },
      { key: `${market}OrderDate`, label: `${market} order date`, type: 'date' },
      number(`${market}LandingOffsetDays`, `${market} landing offset (days)`, { integer: true, min: 0, max: 365 }),
      { key: `${market}TargetDate`, label: `${market} target sell-out date (optional)`, type: 'date', optional: true, hint: 'Leave blank to use the landing date.' },
    ]),
  ];
  const pace = section('Series sell-out pace', 'Configure the stocked kit SKU and dates for each market.',
    collection('series', 'Series', seriesFields, values.series, 'A series appears in each market on its launch day. A series with snapshots keeps its key and SKU.', undefined,
      { maxRows: 6, reorder: true, protectedSkus, rowExtra: row => `<p class="setting-help setting-warning" data-shared-series-skus="${escapeHtml(JSON.stringify(sharedSkus))}"${!row.productId && sharedSkus.includes(String(row.sku)) ? '' : ' hidden'}>${!row.productId && sharedSkus.includes(String(row.sku)) ? escapeHtml(sharedSeriesSkuWarning(String(row.sku))) : ''}</p>` + seriesMarkets.map(market => {
        const dates = seriesPaceDates(String(row[`${market}OrderDate`] ?? ''), Number(row[`${market}LandingOffsetDays`]), String(row[`${market}TargetDate`] ?? ''));
        return `<p class="setting-help" data-series-pace-dates="${market}" aria-live="polite">${dates ? `Landing date: ${paceDate(dates.landingDate)} · Target date: ${paceDate(dates.targetDate)} (${dates.targetKind})` : ''}</p>`;
      }).join('') }));
  const ask = section('Ask', 'Model and daily spend limit.', `<div class="settings-grid">${fields([
    { key: 'askModel', label: 'Ask model', options: askModels.map(model => ({ value: model, label: model })) },
    number('askDailyCapGbp', 'Ask daily cap (£)', { max: 100 }),
  ], values)}</div>`);
  const creativeControls = `<section class="setting-collection" aria-labelledby="creative-settings-heading"><h3 id="creative-settings-heading">Meta creatives</h3><p class="setting-help">Rankings use Meta’s purchase claims. Targets are local rules; saving never changes an ad.</p><div class="settings-grid">${fields([
    { key: 'creativeDefaultWindow', label: 'Top creatives default window', options: [{ value: '24h', label: '24h' }, { value: '3d', label: '3 days' }, { value: '7d', label: '7 days' }], hint: '24h means the last complete UK day plus today so far.' },
    number('creativeSpendFloorGbp', 'Panel spend floor (£)', { max: 100_000 }),
    number('creativePurchaseMinimum', 'Panel purchase minimum', { integer: true, min: 1, max: 100_000 }),
    number('creativeFadeFrequency', 'Fade above frequency', { min: 0.01, max: 100 }),
    number('creativeFadeCtrDropPercent', 'Fade after click-through drop (%)', { min: 0.01, max: 100 }),
    number('creativeWeeklyTarget', 'New creatives weekly target', { integer: true, min: 1, max: 1_000 }),
    number('creativeHitWinnerSpendGbp', 'Hit rate winner minimum spend (£)', { min: 0.01, max: 100_000 }),
    number('creativeHitKilledSpendGbp', 'Hit rate killed minimum spend (£)', { min: 0.01, max: 100_000 }),
    number('creativeHitKilledTargetMultiplier', 'Hit rate killed target multiplier', { min: 1, max: 100 }),
    number('creativeMediaCapMb', 'Media storage cap (MB)', { integer: true, min: 1, max: 10_000 }),
    { key: 'creativeFreelancerInitial', label: 'Freelancer initial', maxlength: 1, hint: 'One letter for the owner mark on each picture.' },
    { key: 'freelancerLabel', label: 'Freelancer label', maxlength: 24, optional: true, hint: 'Shown beside our spend. Blank uses Freelancer.' },
  ], values)}</div><h3>Attribute lifts</h3><p class="setting-help">Compare tagged creatives of the same type. Each side must meet both minimums. A lift is a correlation, not a cause.</p><div class="settings-grid">${fields([
    number('creativeLiftMinimumGroups', 'Lift minimum groups per side', { integer: true, min: 1, max: 1_000 }),
    number('creativeLiftMinimumSpendGbp', 'Lift minimum spend per side (£)', { min: 0.01, max: 100_000 }),
  ], values)}</div><h3>Creative scan</h3><p class="setting-help">Prices are pounds per million tokens; zero means not configured. Check the model’s current prices and convert them to pounds before enabling the scan.</p><p class="setting-help" data-creative-scan-prices${values.creativeScanInputPrice > 0 && values.creativeScanOutputPrice > 0 ? ' hidden' : ''}>Set the scan prices in Settings</p><div class="settings-grid">${fields([
    { key: 'creativeScanModel', label: 'Scan model ID', maxlength: 80 },
    number('creativeScanInputPrice', 'Scan input price (£ per million tokens)', { max: 10_000 }),
    number('creativeScanOutputPrice', 'Scan output price (£ per million tokens)', { max: 10_000 }),
    number('creativeScanCapGbp', 'Scan daily spend cap (£)', { max: 1_000 }),
  ], values)}</div><dl class="setting-help" aria-label="Read-only creative flags"><dt>Creative scan flag</dt><dd data-creative-scan-flag>${creativeFlags.creativeScanEnabled ? 'On' : 'Off'}</dd><dt>Meta actions</dt><dd data-meta-actions-flag>${creativeFlags.metaActionsEnabled ? 'On · our ad sets only' : 'Off · no Meta actions allowed'}</dd></dl></section>`;
  const campaigns = section('Ad spend', 'Read-only spend connections and campaign ownership.', `<div class="settings-grid">${fields([
    {key:'metaAdAccountId',label:'Meta ad account ID',optional:true,hint:'Digits only, without act_. Blank waits for keys and account setup.'},
    {key:'googleCustomerId',label:'Google customer ID',optional:true,hint:'Dashes are removed when saved.'},
    {key:'googleLoginCustomerId',label:'Google login customer ID (manager, optional)',optional:true},
    number('googleNetworkSpendFloorGbp', 'Google network spend floor (£, 7 days)', { max: 100_000, hint: 'Each campaign and network slice must reach this spend before its ROAS is judged.' }),
    number('googleNetworkRoasFloor', 'Google network ROAS floor', { max: 1_000, hint: 'A qualifying slice below this return raises a Watch item. YouTube share alone is information.' }),
    number('googleContentShareMaxPct', 'Google Display / content share bar (%)', { max: 100, hint: 'Checks the last complete UK day and the last 7 complete UK days.' }),
    number('googleContentSpendFloorGbp', 'Google Display / content spend floor (£)', { hint: 'Content spend must reach this amount in the same window before its share raises a Watch item.' }),
    number('googleNoSaleSpendFloorGbp', 'Google no-sale spend floor (£, 7 days)', { hint: 'Flags a campaign at this spend with fewer than 0.01 conversions.' }),
    number('googleBreakEvenReturnUk', 'Google UK break-even return', { max: 20, hint: 'Zero keeps this market’s under-return check off.' }),
    number('googleBreakEvenReturnUs', 'Google US break-even return', { max: 20, hint: 'Zero keeps this market’s under-return check off.' }),
    { key: 'googleContactName', label: 'Google note contact (optional)', maxlength: 40, optional: true, hint: 'Names the copyable note on Morning. You send it yourself; the app sends nothing.' },
    {key:'tiktokAdvertiserId',label:'TikTok advertiser ID',optional:true},
  ], values)}</div>${campaignOwners(metaCampaigns, campaignSync, values)}${collection('metaSources', 'Meta sources', [{key:'source',label:'Last-visit source'}], values.metaSources, 'Matched case-insensitively alongside fbclid. Settle this list from the live Meta over-credit detail.')}${actorPicker(values, actorChoices)}${creativeControls}${collection('expectedGoogleCampaigns', 'Google campaign', [
    { key: 'campaignId', label: 'Campaign ID' },
  ], values.expectedGoogleCampaigns, 'Campaign IDs expected to report on complete days. This does not enable a campaign.')}`);
  const email = section('Email billing', 'Your Mailchimp plan and billing date. Leave either blank to keep the audience warning off.', `<div class="settings-grid">${fields([
    number('mailchimpPlanLimit', 'Mailchimp plan contact limit', { nullable: true, integer: true, min: 1, max: Number.MAX_SAFE_INTEGER, hint: 'Use the total-contact limit from your plan.' }),
    number('mailchimpBillingDay', 'Mailchimp billing day of month', { nullable: true, integer: true, min: 1, max: 31, hint: 'Days 29–31 use the last day in shorter months. A fresh audience above the limit raises a Watch item in the seven days before billing.' }),
  ], values)}</div>`);
  const handover = section('Customer service', 'Choose the handover queue to read from Gorgias.', `<div class="settings-grid">${fields([
    {key: 'gorgiasHandoverViewId', label: 'Gorgias handover view ID', optional: true, maxlength: 25, hint: 'Use the view ID from the probe. Leave blank to use the tag below.'},
    {key: 'gorgiasHandoverTag', label: 'Handover tag', maxlength: 80, hint: 'Used only when no view ID is set.'},
    number('gorgiasHandoverWaitHours', 'Reply decision after (hours)', {min: 1, max: 720, step: 'any'}),
  ], values)}</div>${collection('gorgiasIssueTags', 'Issue tag', [
    {key: 'tag', label: 'Gorgias tag', maxlength: ISSUE_TAG_TEXT_LIMIT},
    {key: 'reason', label: 'Issue reason', options: [{value: '', label: 'Choose a reason'},
      ...ISSUE_REASONS.map(value => ({value, label: value[0]!.toUpperCase() + value.slice(1)}))]},
  ], values.gorgiasIssueTags, 'Classify stored tickets by their existing tags. Matching ignores case; the first matching row wins. With no matching tag, Issues uses the stored subject. This never changes a tag in Gorgias.',
  undefined, {maxRows: ISSUE_TAG_LIMIT, heading: 'Issue tag map'})}`);
  const waiting = section('Waiting on others', 'Follow-ups from HQ and rows you add on Handover.', `<div class="settings-grid">${fields([
    number('waitingOnDays', 'Waiting warning after (UK days)', {min: 1, max: 365, integer: true}),
  ], values)}</div>`);
  const creators = section('Creator negotiation', 'Your rules for agreeing an asset and its usage.', `<div class="settings-grid">${fields([
    number('assetCapGbp', 'Maximum fee per asset (£)'),
    number('minimumUsageMonths', 'Minimum usage (months)', { integer: true }),
    number('briefPaymentPercent', 'Payment on brief (%)', { max: 100 }),
    number('deliveryPaymentPercent', 'Payment on delivery (%)', { max: 100 }),
  ], values.creatorRules, 'creatorRules')}</div><div class="settings-checks">${fields([
    checkbox('pushPriceBeforeExtendingUsage', 'Negotiate price before extending usage'),
    checkbox('acceptOpeningOffer', 'Accept the opening offer'),
    checkbox('offerCreatorLink', 'Offer to create the creator’s link'),
    checkbox('useAffiliateWording', 'Use the word “affiliate”'),
  ], values.creatorRules, 'creatorRules')}</div>`);
  const keyDates = section('Next up dates', 'Hard deadlines and launches.', collection('keyDates', 'Key date', [
    { key: 'name', label: 'Name', maxlength: 100 }, { key: 'date', label: 'Date', type: 'date' },
    { key: 'note', label: 'Note', optional: true, maxlength: 240 },
    { key: 'kind', label: 'Kind', options: [
      { value: 'flag', label: 'Flag' }, { value: 'spark', label: 'Launch' }, { value: 'box', label: 'Box' },
      { value: 'signpost', label: 'Decide' }, { value: 'truck', label: 'Arrival' }, { value: 'pen', label: 'Artwork' },
    ] },
  ], values.keyDates, 'Hard deadlines and launches only. Each shows in the Next up strip and in Coming up on Home.'), true)
    .replace('<details ', '<details id="keyDates" ');
  const dates = section('Contacts & dates', 'Waiting-on contacts, deadlines and key expiry dates.', `${collection('waitingContacts', 'Waiting-on contact', [
    { key: 'business', label: 'Business' }, { key: 'role', label: 'Role' },
  ], values.waitingContacts, 'Business names and roles only. Keep customer details, email addresses and phone numbers out of this list.')}${collection('deadlines', 'Deadline', [
    { key: 'label', label: 'What is due' }, { key: 'date', label: 'Due date', type: 'date' },
  ], values.deadlines, 'Your upcoming business dates.')}${collection('keyExpiryDates', 'Key expiry', [
    { key: 'keyName', label: 'Key name', options: SETTINGS_KEY_NAMES.map((key) => ({ value: key, label: key })) },
    { key: 'expiresOn', label: 'Expiry date', type: 'date' },
  ], values.keyExpiryDates, 'Dates only. Key values stay in hosting Secrets.')}`);
  const summaryControl = fields([
    { ...checkbox('morningSummaryEnabled', 'Enable the 08:00 UK summary'), hint: 'One morning summary for all devices with notifications enabled. Alerts below are saved for this device only.' },
  ], values);
  const preferences = section('Summary & brand', 'Summary and device alerts start switched off.', `<div class="settings-grid">${fields([
    { key: 'brand', label: 'Brand', options: [{ value: 'one-of-one', label: 'One of One' }], hint: 'Kinda Rare comes in a later stage.' },
    { ...checkbox('morningOpensFirst', 'Open Morning first each day'), hint: 'Your first Home visit each UK day opens Morning on this device.' },
  ], values)}</div>${pushDeviceHtml(summaryControl)}<div class="settings-grid">${fields([
    {key: 'start', label: 'Alert quiet hours start (UK)', type: 'time'},
    {key: 'end', label: 'Alert quiet hours end (UK)', type: 'time'},
  ], values.alertQuietHours, 'alertQuietHours')}</div><p class="setting-help">Trips wait until quiet hours end if the check is still tripped. Recoveries during quiet hours are dropped. Matching start and end times turn quiet hours off. The daily summary and manual test keep their own timing.</p>`);
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#5130c2">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <title>Settings · One of One Pulse</title>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="stylesheet" href="/assets/fonts.css">
  <link rel="stylesheet" href="/assets/dashboard.css">
  <link rel="stylesheet" href="/assets/settings.css">
  <script type="module" src="/assets/browser.js"></script>
  <script type="module" src="/assets/settings.js"></script>
${tickerHead()}</head>
<body class="settings-page">
  <div class="sky" aria-hidden="true"></div>
  <a class="settings-skip" href="#main">Skip to settings</a>
  <header class="top"><div class="hin settings-header">
    <a class="settings-wordmark" href="/" aria-label="One of One Pulse home"><img src="/assets/logo.png" width="55" height="34" alt="One of One"><span>Pulse</span></a>
    <nav class="settings-nav" aria-label="Main"><a class="btn" href="/morning">Morning</a><a class="btn" href="/">Dashboard</a><a class="btn" href="/audit">Audit log</a><button class="btn" id="sign-out" type="button" disabled>Sign out</button></nav>
  </div></header>${tickerHtml()}
  <main class="wrap settings-wrap" id="main">
    <div class="settings-intro"><p class="eyebrow">Your business, your rules</p><h1>Settings</h1><p>Real business settings, saved in Pulse. Dashboard figures remain labelled sample data while source feeds are being built.</p></div>
    <form id="settings-form" data-version="${snapshot.version}" method="post" action="/api/settings">
      <input type="hidden" id="saved-meta-owner-rules" value="${escapeHtml(JSON.stringify(values.metaOwners))}">
      <input type="hidden" id="saved-gorgias-issue-tags" value="${escapeHtml(JSON.stringify(values.gorgiasIssueTags))}">
      <fieldset id="settings-fields"><legend class="settings-sr-only">Business settings</legend>${goals}${advertising}${costs}${stock}${pace}${ask}${campaigns}${email}${handover}${waiting}${creators}${keyDates}${dates}${preferences}</fieldset>
      <div class="settings-savebar glass"><div><p id="settings-message" role="status" aria-live="polite">Choose Save settings for these fields, or Save beside a campaign owner.</p><p class="setting-help">Unknown costs can stay blank. Saving adds an audit entry.</p></div><button class="btn settings-save" id="settings-save" type="submit" disabled>Save settings</button></div>
    </form>
    <p id="auth-message" role="status" aria-live="polite"></p>
    <noscript><p>Enable JavaScript to save settings or sign out.</p></noscript>
  </main>
</body>
</html>`;
}
