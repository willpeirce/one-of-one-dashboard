import { sharedSeriesSkuWarning } from './series-pace/series.js';
import { seriesPaceDates } from './series-pace/dates.js';
import { paceDate } from './series-pace/model.js';
import { ukToday } from './hero-range.js';
import { formatNumber, formatPounds } from './money.js';
import { salesTargetTotal } from './sales-target.js';
import { monthlyOverheadTotal, type OverheadItem } from './overheads.js';
import { installPullToRefresh, reloadPageForRefresh } from './pull-refresh.js';
import { inboundProductWarning } from './shopify/stock-gap.js';
import { initializePushDevice } from './push/browser.js';

type SettingInput = HTMLInputElement | HTMLSelectElement;
type JsonObject = { [key: string]: unknown };

function enhanceMonthInputs(root: HTMLElement | DocumentFragment): void {
  root.querySelectorAll<HTMLInputElement>('[data-month-input]').forEach((input) => {
    const probe = document.createElement('input');
    probe.type = 'month';
    probe.value = 'not-a-month';
    if (probe.type !== 'month' || probe.value !== '') {
      input.type = 'text';
      input.placeholder = 'YYYY-MM';
      input.pattern = '[0-9]{4}-(0[1-9]|1[0-2])';
      input.maxLength = 7;
    }
  });
}

function inputValue(input: SettingInput): string | number | boolean | null {
  if (input instanceof HTMLInputElement && input.type === 'checkbox') return input.checked;
  if (input.dataset.nullable === 'true' && input.value === '') return null;
  if (input instanceof HTMLInputElement && input.type === 'number') return input.valueAsNumber;
  return input.value;
}

function setPath(target: JsonObject, path: string, value: unknown): void {
  const keys = path.split('.');
  let object = target;
  for (const key of keys.slice(0, -1)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    object[key] ??= {};
    object = object[key] as JsonObject;
  }
  const last = keys.at(-1);
  if (last && last !== '__proto__' && last !== 'constructor' && last !== 'prototype') object[last] = value;
}

function getPath(target: JsonObject, path: string): unknown {
  let value: unknown = target;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as JsonObject)[key];
  }
  return value;
}

function reveal(input: HTMLElement): void {
  let ancestor = input.parentElement;
  while (ancestor) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
    ancestor = ancestor.parentElement;
  }
}

function initializeSettings(form: HTMLFormElement): void {
  const save = document.querySelector<HTMLButtonElement>('#settings-save')!;
  const fieldset = document.querySelector<HTMLFieldSetElement>('#settings-fields')!;
  const message = document.querySelector<HTMLElement>('#settings-message')!;
  const lists = Array.from(form.querySelectorAll<HTMLElement>('[data-settings-list]'));
  const campaignRows = Array.from(form.querySelectorAll<HTMLElement>('[data-meta-campaign]'));
  const ownerRules = form.querySelector<HTMLInputElement>('#saved-meta-owner-rules')!;
  let savedMetaOwners = JSON.parse(ownerRules.value) as { campaignId: string; owner: 'ours' | 'freelancer'; test?: boolean }[];
  let savedValues: JsonObject;
  let pending = false;
  let dirty = false;
  let mainDirty = false;

  function updateDirty(): void {
    dirty = mainDirty || campaignRows.some((row) => row.querySelector<HTMLSelectElement>('[data-campaign-owner]')!.value !== row.dataset.savedOwner || String(row.querySelector<HTMLInputElement>('[data-campaign-test]')!.checked) !== row.dataset.savedTest);
  }
  function showOverheadsTotal(): void {
    const list = form.querySelector<HTMLElement>('[data-settings-list="overheads"]');
    const total = list?.querySelector<HTMLElement>('[data-overheads-total]');
    if (!list || !total) return;
    const items = Array.from(list.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row')).flatMap((row): OverheadItem[] => {
      const value = (key: string) => row.querySelector<HTMLInputElement>(`[data-setting-path$=".${key}"]`)?.value ?? '';
      const monthlyGbp = Number(value('monthlyGbp'));
      const startMonth = value('startMonth');
      const endMonth = value('endMonth');
      const monthIsValid = (month: string) => month === '' || /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month);
      if (!Number.isFinite(monthlyGbp) || monthlyGbp < 0 || monthlyGbp > 1_000_000 || !monthIsValid(startMonth) || !monthIsValid(endMonth)) return [];
      return [{ name: value('name'), monthlyGbp, startMonth, endMonth }];
    });
    total.textContent = `Total this month: ${formatPounds(monthlyOverheadTotal(items, ukToday().slice(0, 7)))}`;
  }

  function showSalesTargetTotal(): void {
    const total = form.querySelector<HTMLElement>('[data-sales-target-total]');
    if (!total) return;
    total.textContent = salesTargetTotal(Array.from(form.querySelectorAll<HTMLInputElement>('[data-setting-path^="salesTargets."]'),
      input => Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0));
  }

  function showShopifyCosts(): void {
    const list = form.querySelector<HTMLElement>('[data-shopify-cost-map]');
    if (!list) return;
    const labels = JSON.parse(list.dataset.shopifyCostMap!) as Record<string,string>;
    for (const row of Array.from(list.querySelectorAll<HTMLElement>('.setting-row'))) {
      const sku = row.querySelector<HTMLInputElement>('[data-setting-path$=".sku"]')?.value ?? '';
      const label = row.querySelector<HTMLElement>('[data-shopify-cost]');
      if (label) label.textContent = Object.hasOwn(labels, sku) ? labels[sku]! : 'Not in Shopify';
    }
  }

  function showActorWarnings(): void {
    const list = form.querySelector<HTMLElement>('[data-settings-list="ourActors"]');
    if (!list) return;
    const hasRead = list.querySelector<HTMLElement>('[data-actor-choices]')?.dataset.hasRead === 'true';
    const seen = new Set(Array.from(list.querySelectorAll<HTMLOptionElement>('datalist option')).map(option => option.value));
    for (const row of Array.from(list.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row'))) {
      const id = row.querySelector<HTMLInputElement>('[data-setting-path$=".actorId"]')!.value;
      const warning = row.querySelector<HTMLElement>('[data-row-hint]')!;
      warning.hidden = !id || !hasRead || seen.has(id);
      warning.textContent = warning.hidden ? '' : '⚠ Not seen in the last 7 UK days. Check this actor ID.';
    }
  }

  function showInboundWarnings(): void {
    const list = form.querySelector<HTMLElement>('[data-settings-list="inboundStock"]');
    if (!list) return;
    const products = Array.from(list.querySelectorAll<HTMLOptionElement>('#inbound-stock-products option'), option => option.value);
    for (const row of Array.from(list.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row'))) {
      const product = row.querySelector<HTMLInputElement>('[data-setting-path$=".product"]')!.value;
      const warning = row.querySelector<HTMLElement>('[data-row-hint]')!;
      warning.textContent = inboundProductWarning(product, products);
      warning.hidden = !warning.textContent;
    }
  }

  function showSeriesPaceDates(): void {
    const seriesList = form.querySelector<HTMLElement>('[data-settings-list="series"]');
    if (seriesList) {
      const protectedSkus = new Set<string>(JSON.parse(seriesList.dataset.protectedSkus ?? '[]'));
      for (const row of Array.from(seriesList.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row'))) {
        const sku = row.querySelector<HTMLInputElement>('[data-setting-path$=".sku"]')!;
        const locked = protectedSkus.has(sku.value);
        const warning = row.querySelector<HTMLElement>('[data-shared-series-skus]')!;
        const product = row.querySelector<HTMLInputElement>('[data-setting-path$=".productId"]')!;
        warning.hidden = !!product.value || !(JSON.parse(warning.dataset.sharedSeriesSkus!) as string[]).includes(sku.value);
        warning.textContent = warning.hidden ? '' : sharedSeriesSkuWarning(sku.value);
        for (const summary of Array.from(row.querySelectorAll<HTMLElement>('[data-series-pace-dates]'))) {
          const market = summary.dataset.seriesPaceDates!;
          const input = (field: string) => row.querySelector<HTMLInputElement>(`[data-setting-path$=".${market}${field}"]`)!;
          const dates = seriesPaceDates(input('OrderDate').value, input('LandingOffsetDays').valueAsNumber, input('TargetDate').value);
          summary.textContent = dates
            ? `Landing date: ${paceDate(dates.landingDate)} · Target date: ${paceDate(dates.targetDate)} (${dates.targetKind})`
            : 'Enter a valid order date, landing offset and optional target date to see the dates.';
        }
        sku.readOnly = locked;
        row.querySelector<HTMLInputElement>('[data-setting-path$=".key"]')!.readOnly = locked;
        row.querySelector<HTMLButtonElement>('[data-remove-row]')!.disabled = locked;
      }
    }
  }

  function markDirty(event?: Event): void {
    if (pending) return;
    if (!(event?.target instanceof Element && event.target.closest('[data-meta-campaign]'))) mainDirty = true;
    for (const row of campaignRows) {
      const tick=row.querySelector<HTMLInputElement>('[data-campaign-test]')!;
      tick.disabled=row.querySelector<HTMLSelectElement>('[data-campaign-owner]')!.value !== 'ours';
      if (tick.disabled) tick.checked=false;
    }
    updateDirty();
    showSeriesPaceDates();
    showShopifyCosts();
    showActorWarnings();
    showInboundWarnings();
    showOverheadsTotal();
    showSalesTargetTotal();
    message.textContent = dirty ? 'You have unsaved changes.' : 'All changes saved.';
    message.removeAttribute('data-error');
  }

  function numberRows(list: HTMLElement): void {
    const key = list.dataset.settingsList!;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row'));
    rows.forEach((row, index) => {
      row.querySelector('[data-row-number]')!.textContent = formatNumber(index + 1);
      row.querySelectorAll<SettingInput>('[data-setting-path]').forEach((input) => {
        const oldId = input.id;
        const leaf = input.dataset.settingPath!.split('.').at(-1)!;
        const path = `${key}.${index}.${leaf}`;
        input.name = path;
        input.dataset.settingPath = path;
        input.id = `setting-${path.replaceAll('.', '-')}`;
        row.querySelector<HTMLLabelElement>(`label[for="${oldId}"]`)?.setAttribute('for', input.id);
      });
      const up = row.querySelector<HTMLButtonElement>('[data-move-row="up"]');
      const down = row.querySelector<HTMLButtonElement>('[data-move-row="down"]');
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === rows.length - 1;
      enhanceMonthInputs(row);
    });
    list.querySelector('[data-list-count]')!.textContent = formatNumber(rows.length);
    list.querySelector<HTMLElement>('[data-list-empty]')!.hidden = rows.length > 0;
    const maxRows = list.dataset.listMax;
    if (maxRows) list.querySelector<HTMLButtonElement>('[data-add-row]')!.disabled = rows.length >= Number(maxRows);
  }

  function addRow(list: HTMLElement): boolean {
    const maxRows = list.dataset.listMax;
    if (maxRows && list.querySelector('[data-list-rows]')!.children.length >= Number(maxRows)) return false;
    const template = list.querySelector<HTMLTemplateElement>('[data-list-template]')!;
    list.querySelector('[data-list-rows]')!.append(template.content.cloneNode(true));
    numberRows(list);
    return true;
  }

  form.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const add = target.closest<HTMLButtonElement>('[data-add-row]');
    const move = target.closest<HTMLButtonElement>('[data-move-row]');
    const remove = target.closest<HTMLButtonElement>('[data-remove-row]');
    const campaignSave = target.closest<HTMLButtonElement>('[data-save-campaign]');
    const pickActor = target.closest<HTMLButtonElement>('[data-pick-actor]');
    if (pickActor) {
      if (pending) return;
      const list = pickActor.closest<HTMLElement>('[data-settings-list="ourActors"]')!;
      const id = pickActor.dataset.pickActor!;
      const inputs = Array.from(list.querySelectorAll<HTMLInputElement>('[data-list-rows] input[data-setting-path$=".actorId"]'));
      const existing = inputs.find(input => input.value === id);
      if (existing) { existing.focus(); return; }
      let input = inputs.find(input => !input.value);
      if (!input) {
        if (!addRow(list)) return;
        input = list.querySelector<HTMLInputElement>('[data-list-rows] > .setting-row:last-child input')!;
      }
      input.value = id;
      input.focus();
      markDirty();
    } else if (campaignSave) {
      if (pending) return;
      const row = campaignSave.closest<HTMLElement>('[data-meta-campaign]')!;
      const campaignId = row.dataset.metaCampaign!;
      const owner = row.querySelector<HTMLSelectElement>('[data-campaign-owner]')!.value;
      const values = structuredClone(savedValues);
      const owners = structuredClone(savedMetaOwners);
      const existing = owners.find((rule) => rule.campaignId === campaignId);
      if (owner !== 'ours' && owner !== 'freelancer') return;
      const test = owner === 'ours' && row.querySelector<HTMLInputElement>('[data-campaign-test]')!.checked;
      if (existing) { existing.owner = owner; existing.test = test; }
      else owners.push({ campaignId, owner, test });
      values.metaOwners = owners;
      saveValues(values, row);
    } else if (add) {
      const list = add.closest<HTMLElement>('[data-settings-list]')!;
      if (!addRow(list)) return;
      list.querySelector<HTMLElement>('[data-list-rows] > .setting-row:last-child input, [data-list-rows] > .setting-row:last-child select')?.focus();
      markDirty();
    } else if (move) {
      const list = move.closest<HTMLElement>('[data-settings-list]')!;
      const row = move.closest('.setting-row')!;
      const sibling = move.dataset.moveRow === 'up' ? row.previousElementSibling : row.nextElementSibling;
      if (!sibling) return;
      if (move.dataset.moveRow === 'up') sibling.before(row);
      else sibling.after(row);
      numberRows(list);
      move.focus();
      markDirty();
    } else if (remove) {
      const list = remove.closest<HTMLElement>('[data-settings-list]')!;
      remove.closest('.setting-row')!.remove();
      numberRows(list);
      list.querySelector<HTMLButtonElement>('[data-add-row]')!.focus();
      markDirty();
    }
  });
  form.addEventListener('input', (event) => {
    if (event.target instanceof HTMLElement) event.target.removeAttribute('aria-invalid');
    markDirty(event);
  });
  form.addEventListener('change', markDirty);
  form.addEventListener('invalid', (event) => {
    if (event.target instanceof HTMLElement) reveal(event.target);
  }, true);

  function readValues(): JsonObject {
    // Only each campaign's Save confirms its owner. Keep rules for missing campaigns too.
    // Retain a saved map when the optional Issues editor is absent after a feature rollback.
    const issueTags = form.querySelector<HTMLInputElement>('#saved-gorgias-issue-tags');
    const values: JsonObject = { seasonalMultipliers: [], salesTargets: [], metaOwners: structuredClone(savedMetaOwners),
      gorgiasIssueTags: JSON.parse(issueTags?.value ?? '[]') };
    form.querySelectorAll<SettingInput>('[data-setting-path]').forEach((input) => {
      if (!input.closest('[data-settings-list]')) setPath(values, input.dataset.settingPath!, inputValue(input));
    });
    lists.forEach((list) => {
      values[list.dataset.settingsList!] = Array.from(list.querySelectorAll<HTMLElement>('[data-list-rows] > .setting-row')).map((row) => {
        const value: JsonObject = {};
        row.querySelectorAll<SettingInput>('[data-setting-path]').forEach((input) => {
          value[input.dataset.settingPath!.split('.').at(-1)!] = inputValue(input);
        });
        return value;
      });
    });
    return values;
  }

  function showValues(values: JsonObject): void {
    const scanPrices = form.querySelector<HTMLElement>('[data-creative-scan-prices]');
    if (scanPrices) scanPrices.hidden = Number(values.creativeScanInputPrice) > 0 && Number(values.creativeScanOutputPrice) > 0;
    lists.forEach((list) => {
      const rows = values[list.dataset.settingsList!];
      if (!Array.isArray(rows)) return;
      list.querySelector('[data-list-rows]')!.replaceChildren();
      rows.forEach(() => addRow(list));
      numberRows(list);
    });
    form.querySelectorAll<SettingInput>('[data-setting-path]').forEach((input) => {
      const value = getPath(values, input.dataset.settingPath!);
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === true;
      else input.value = value === null || value === undefined ? '' : String(value);
    });
    for (const market of ['uk','us']) {
      const until=getPath(values,`adRules.${market}.overrideUntil`) as string;
      const notice=form.querySelector<HTMLElement>(`[data-ad-override="${market}"]`);
      if(notice) notice.textContent=until ? `${until < ukToday() ? 'Expired' : 'override to'} ${until}` : 'No dated override';
    }
    showSeriesPaceDates();
    showShopifyCosts();
    showActorWarnings();
    showInboundWarnings();
    showOverheadsTotal();
    showSalesTargetTotal();
  }

  function saveValues(values: JsonObject, campaign?: HTMLElement): void {
    if (pending) return;
    const version = Number(form.dataset.version);
    pending = true;
    save.disabled = true;
    fieldset.disabled = true;
    message.textContent = campaign ? 'Saving campaign owner…' : 'Saving settings…';
    message.removeAttribute('data-error');
    form.querySelectorAll('[aria-invalid]').forEach((input) => input.removeAttribute('aria-invalid'));
    void (async () => {
      try {
        const response = await fetch('/api/settings', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version, values }),
        });
        if (response.status === 401) {
          message.textContent = 'Your session has ended. Sign in again before saving.';
        } else if (response.status === 409) {
          message.textContent = 'Settings changed on another device. Your edits are still here. Reload this page to see the latest values before editing and saving again.';
        } else if (response.status === 400) {
          const result = await response.json() as { fields?: unknown };
          const paths = Array.isArray(result.fields) ? result.fields.filter((path): path is string => typeof path === 'string') : [];
          const invalid = Array.from(form.querySelectorAll<SettingInput>('[data-setting-path]')).filter((input) => paths.some((path) => input.dataset.settingPath === path || input.dataset.settingPath!.startsWith(`${path}.`)));
          invalid.forEach((input) => { input.setAttribute('aria-invalid', 'true'); reveal(input); });
          fieldset.disabled = false;
          invalid[0]?.focus();
          message.textContent = invalid.length
            ? 'Check the highlighted settings, then save again. Targets must be at or below break-even; payment shares must total 100%; dates and campaign mappings must be valid.'
            : 'Settings could not be validated. Check the form and try saving again.';
        } else if (!response.ok) {
          message.textContent = 'Settings could not be saved. Your edits are still here. Try again.';
        } else {
          const result = await response.json() as { version: number; values: JsonObject };
          form.dataset.version = String(result.version);
          savedValues = structuredClone(result.values);
          savedMetaOwners = structuredClone(result.values.metaOwners) as typeof savedMetaOwners;
          ownerRules.value = JSON.stringify(savedMetaOwners);
          const issueTags = form.querySelector<HTMLInputElement>('#saved-gorgias-issue-tags');
          if (issueTags) issueTags.value = JSON.stringify(result.values.gorgiasIssueTags ?? []);
          if (campaign) {
            const owner = savedMetaOwners.find((rule) => rule.campaignId === campaign.dataset.metaCampaign)!.owner;
            campaign.dataset.savedOwner = owner;
            campaign.dataset.savedTest = String(!!savedMetaOwners.find(rule => rule.campaignId === campaign.dataset.metaCampaign)?.test);
            campaign.dataset.confirmed = 'true';
            campaign.querySelector('[data-campaign-new]')?.remove();
          } else {
            showValues(result.values);
            mainDirty = false;
          }
          updateDirty();
          message.textContent = campaign
            ? dirty ? 'Campaign owner saved. Your other edits are still here.' : 'Campaign owner saved.'
            : dirty ? 'Settings saved. Save each changed campaign owner.' : 'Settings saved.';
          return;
        }
        message.dataset.error = 'true';
      } catch {
        message.textContent = 'Could not connect to Pulse. Your edits are still here. Try saving again.';
        message.dataset.error = 'true';
      } finally {
        pending = false;
        save.disabled = false;
        fieldset.disabled = false;
      }
    })();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    saveValues(readValues());
  });

  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
  });

  enhanceMonthInputs(form);
  lists.forEach((list) => {
    enhanceMonthInputs(list.querySelector<HTMLTemplateElement>('[data-list-template]')!.content);
    numberRows(list);
  });
  showOverheadsTotal();
  showSalesTargetTotal();
  showActorWarnings();
  showInboundWarnings();
  showSeriesPaceDates();
  savedValues = readValues();
  const canRefresh = () => dirty || pending ? 'Save or discard your changes first' : true;
  installPullToRefresh({
    status: message,
    refresh: (signal) => reloadPageForRefresh(signal, canRefresh),
    canRefresh,
  });
  save.disabled = false;
}

const settingsForm = document.querySelector<HTMLFormElement>('#settings-form');
if (settingsForm) { initializeSettings(settingsForm); initializePushDevice(); }
