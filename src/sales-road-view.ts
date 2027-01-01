import { formatNumber } from './money.js';
import { daysInMonth, monthNames, onTrackShare, roadModel, shortPounds, wholePounds, type RoadState, type SalesRoad } from './sales-target.js';

const percent = (share: number): string => `${Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10}%`;
const share = (value: number, target: number): number => target > 0 ? value / target : 0;
const sampleLabel = '<span class="sample-label">Sample data</span>';

function dayLabel(day: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00Z`)).replace(',', '');
}
function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
const chips: Record<RoadState, [string, string]> = {
  start: ['sofar', '· Day 1'], ahead: ['good', '✓ Ahead'], track: ['good', '✓ On track'], behind: ['warn', '△ Behind'],
};
export const roadTitle = (road: SalesRoad): string => `Road to ${shortPounds(roadModel(road).total)}`;

/** Why there is no reading, in words, when the tracker cannot judge the year. */
function notice(road: SalesRoad): { text: string; settings: boolean } {
  if (road.status === 'unset') return { text: `Add ${road.year}’s monthly targets in Settings to track the year here.`, settings: true };
  if (road.status === 'year') return { text: `The saved targets are for ${road.year}. Update them in Settings.`, settings: true };
  return { text: 'Waiting for the full sales history before judging the year.', settings: false };
}

/** The Home panel: money ahead of or behind the year's line, then this month and the twelve months. */
export function salesRoadHtml(road: SalesRoad | undefined): string {
  if (!road) return '';
  if (road.status !== 'ready') {
    const { text, settings } = notice(road), body = `<span class="road-name">Sales target</span><span class="road-sub">${text}</span>`;
    return settings ? `<a class="road road-note" href="/settings">${body}</a>` : `<div class="road road-note">${body}</div>`;
  }
  const model = roadModel(road), { month, state } = model, target = road.targets[month]!;
  const [tone, chip] = state === 'start' && road.today !== `${road.year}-01-01` ? ['sofar', '· Starting'] : chips[state];
  const by = road.through === dayBefore(road.today) ? 'by last night' : `by the end of ${dayLabel(road.through)}`;
  const big = state === 'start' ? [wholePounds(model.soFar), `of ${wholePounds(target / daysInMonth(road.year, month))}`]
    : [shortPounds(Math.abs(model.gap)), model.gap < 0 ? 'behind' : 'ahead'];
  const sub = state === 'start' ? `Ahead or behind starts ${road.today === `${road.year}-01-01` ? 'tomorrow' : 'once a day has finished'}`
    : `${shortPounds(model.actual)} ${by}, should be ${shortPounds(model.line)}`;
  const monthLine = target > 0 ? `${shortPounds(model.monthSoFar)} of ${shortPounds(target)}` : `${shortPounds(model.monthSoFar)}, no target set`;
  const need = target <= 0 ? '' : model.need > 0
    ? `Needs <b>${wholePounds(model.need)} a day</b>${model.needOrders === null ? '' : `, about ${formatNumber(model.needOrders)} ${model.needOrders === 1 ? 'order' : 'orders'}`}`
    : `<b>${monthNames[month]}’s target is in</b>`;
  const slots = monthNames.map((name, index) => {
    const kind = index < month ? road.soFar[index]! >= road.targets[index]! ? 'hit' : 'miss' : index === month ? 'now' : '';
    return `<span${kind ? ` class="${kind}"` : ''}><em><i style="width:${index > month ? '0%' : percent(share(road.soFar[index]!, road.targets[index]!))}"></i></em>${name[0]}</span>`;
  }).join('');
  const plain = (html: string): string => html.replace(/<[^>]+>/g, '');
  const label = `${roadTitle(road)}${road.mode === 'sample' ? ', sample data' : ''}. ${chip.slice(2)}. ${big.join(' ')}. ${sub}. ${monthNames[month]}: ${monthLine}. ${plain(need)}${need ? '. ' : ''}Open month by month.`;
  return `<button type="button" class="road" data-road-state="${state}" data-mode="${road.mode}" aria-haspopup="dialog" aria-label="${label}">`
    + `<span class="road-main"><span class="road-head"><span class="road-name">${roadTitle(road)}</span><span class="chip ${tone}">${chip}</span>${road.mode === 'sample' ? sampleLabel : ''}</span>`
    + `<span class="road-big">${big[0]} <small>${big[1]}</small></span><span class="road-sub">${sub}</span></span>`
    + `<span class="road-bars"><span class="road-month"><b>${monthNames[month]}</b><span>${monthLine}</span></span>`
    + `<span class="road-bar"><i style="width:${percent(share(model.monthSoFar, target))}"></i>${model.monthShare > 0 && target > 0 ? `<u style="left:${percent(model.monthShare)}"></u>` : ''}</span>`
    + `<span class="road-need"><span>${need}</span>${model.monthShare > 0 && target > 0 ? '<span class="road-mark"><i></i>should be</span>' : ''}</span>`
    + `<span class="road-year">${slots}</span></span></button>`;
}

/** The month-by-month sheet behind the panel: figures, chart, table, then the line, the rule and the source. */
export function salesRoadSheetHtml(road: SalesRoad): string {
  const model = roadModel(road), { month } = model;
  const top = Math.max(...road.targets, ...road.soFar, 1);
  const began = (index: number): boolean => index <= month;
  const columns = monthNames.map((name, index) => {
    const target = road.targets[index]!, actual = road.soFar[index]!;
    return `<span class="road-col${index === month ? ' now' : ''}"><span class="road-plot"><i class="road-target" style="height:${percent(target / top)}"></i>`
      + `${began(index) ? `<i class="road-actual" style="height:${percent(actual / top)}"></i>` : ''}</span>${name.slice(0, 1)}<span class="road-rest">${name.slice(1, 3)}</span>`
      + `<span class="road-tip"><b>${name}</b>Target ${shortPounds(target)}${began(index) ? ` · in ${shortPounds(actual)}` : ''}</span></span>`;
  }).join('');
  let running = 0;
  const rows = monthNames.map((name, index) => {
    const target = road.targets[index]!, actual = road.soFar[index]!;
    running += target;
    const mark = index >= month || target <= 0 ? '' : actual >= target ? '<span class="road-hit">✓ Hit</span> ' : '<span class="road-miss">△ Missed</span> ';
    return `<tr${index === month ? ' class="now"' : ''}><th scope="row">${name}</th><td>${shortPounds(target)}</td><td>${shortPounds(running)}</td><td>${wholePounds(target / daysInMonth(road.year, index))}</td><td>${began(index) ? `${mark}${shortPounds(actual)}` : '–'}</td></tr>`;
  }).join('');
  const monthTarget = road.targets[month]!;
  return `<div class="road-sheet">${road.mode === 'sample' ? sampleLabel : ''}
    <div class="road-stats"><div><b>${shortPounds(model.soFar)}</b>In so far</div><div><b>${shortPounds(model.line)}</b>Should be by ${dayLabel(road.through)}</div><div><b>${monthTarget > 0 ? wholePounds(model.need) : '–'}</b>Needs a day in ${monthNames[month]}</div></div>
    <div class="road-chart-head"><b>Net sales by month</b><span class="road-key"><i class="road-target"></i>Target<i class="road-actual"></i>In so far</span></div>
    <div class="road-chart" role="img" aria-label="Net sales against target by month, ${road.year}. The figures are in the table below.">${columns}</div>
    <div class="road-table"><table><thead><tr><th scope="col">Month</th><th scope="col">Target</th><th scope="col">Running total</th><th scope="col">£ a day</th><th scope="col">In so far</th></tr></thead><tbody>${rows}</tbody></table></div>
    <dl class="road-notes"><dt>The line</dt><dd>The monthly targets in <a href="/settings">Settings</a>. Each month is spread evenly over its days.</dd>
    <dt>The rule</dt><dd>Judged on finished UK days only, so a quiet morning never reads as behind. Ahead is on or over the line. On track is up to ${formatNumber(onTrackShare * 100)}% under it. Behind is more than that.${model.needOrders === null ? '' : ' Orders a day use the average order of the last 7 finished days.'}</dd>
    <dt>Source</dt><dd>Shopify net sales · ${road.mode === 'sample' ? 'sample data' : 'live'}. After discounts and refunds, without VAT or postage: the same figure as the Net sales tile. All markets, whatever the period or market switch says.</dd></dl></div>`;
}
