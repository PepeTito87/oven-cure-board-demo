import { api, field, h, openApp, setBanner, watchUpdates } from '/common.js';
import {
  classify,
  formatClock,
  formatCountdown,
  formatDuration,
  formatHoursMinutes,
  splitDuration,
  splitTemperature,
} from '/shared/time.js';

const app = document.getElementById('app');
let workspace = null;
let offset = 0;
let selectedOven = null;
let editingId = null;
let signature = '';
let refreshing = false;
let logTab = 'today';
let historyDay = '';
let historyRows = [];
let historyTotal = 0;
let historyLoading = false;
const HISTORY_PAGE = 100;

const mp = h('input', { id: 'mp', maxlength: '40', autocomplete: 'off', required: true, placeholder: 'Scan or type', 'aria-label': 'MP number' });
const lot = h('input', { id: 'lot', maxlength: '40', autocomplete: 'off', placeholder: 'Scan or type, optional' });
const initials = h('input', {
  id: 'initials',
  maxlength: '8',
  autocapitalize: 'characters',
  placeholder: 'Optional',
  value: sessionStorage.getItem('ocb-initials') || '',
});
const hours = h('input', { id: 'hours', inputmode: 'numeric', value: '0', 'aria-label': 'Hours' });
const minutes = h('input', { id: 'minutes', inputmode: 'numeric', value: '0', 'aria-label': 'Minutes' });
const due = h('p', { id: 'due-preview', class: 'due' }, '');
const timeBox = h('div', { id: 'time-box', class: 'pair' });
const ovenHost = h('div', { id: 'ovens', class: 'oven-grid' });
const chipHost = h('div', { id: 'presets-quick', class: 'chips' });
const activeHost = h('div', { id: 'active' });
const logBody = h('tbody', { id: 'log-body' });
const logHead = h('thead', { id: 'log-head' });
const logTools = h('div', { class: 'log-tools', hidden: true });
const logMore = h('button', { type: 'button', class: 'log-more', hidden: true }, 'Load more');
const historyDate = h('input', { type: 'date', id: 'log-day', 'aria-label': 'History date' });
const exportLink = h('a', { class: 'log-action', href: '/api/history.csv' }, 'Export CSV');
const presetHost = h('div', { id: 'preset-list' });
const startBtn = h('button', { id: 'start', class: 'btn-primary', type: 'submit' }, 'START');

function currentMinutes() {
  return (Number(hours.value) || 0) * 60 + (Number(minutes.value) || 0);
}

function paintDue() {
  const total = currentMinutes();
  const matched = Boolean(matchPreset(mp.value));
  timeBox.classList.toggle('time-set', matched && total >= 1);
  if (total < 1) {
    due.textContent = '';
    return;
  }
  due.textContent = `Done ${formatClock(Date.now() + offset + total * 60000)}`;
}

function step(input, direction, min, max) {
  const next = Math.min(max, Math.max(min, (Number(input.value) || 0) + direction));
  input.value = String(next);
  input.dispatchEvent(new Event('input'));
}

function stepper(input, min, max, lessLabel, moreLabel) {
  return h('div', { class: 'stepper' }, [
    h('button', { type: 'button', 'aria-label': lessLabel, onClick: () => step(input, -1, min, max) }, '−'),
    input,
    h('button', { type: 'button', 'aria-label': moreLabel, onClick: () => step(input, 1, min, max) }, '+'),
  ]);
}

function matchPreset(value) {
  const key = String(value || '').trim().toLowerCase();
  if (!key || !workspace) return null;
  return workspace.presets.find((preset) => preset.mpNumber.toLowerCase() === key) || null;
}

function applyPreset(preset, focus = 'mp') {
  editingId = preset.id;
  mp.value = preset.mpNumber;
  const parts = splitDuration(preset.durationMs);
  hours.value = String(parts.hours);
  minutes.value = String(parts.minutes);
  paintDue();
  paintPresets();
  if (focus === 'lot') lot.focus();
  else mp.focus();
}

const OVEN_COLOR_COUNT = 8;

// Color follows the oven's place in the full oven list, so the Station and TV board match.
function ovenColorClass(ovenOrId) {
  const id = typeof ovenOrId === 'string' ? ovenOrId : ovenOrId && ovenOrId.id;
  const all = (workspace && workspace.ovens) || [];
  const enabled = all.filter((oven) => oven.enabled);
  const list = enabled.length ? enabled : all;
  let index = list.findIndex((oven) => oven.id === id);
  if (index < 0 && typeof ovenOrId !== 'string' && ovenOrId) {
    index = list.findIndex((oven) => oven.name === ovenOrId.name);
  }
  if (index < 0 && ovenOrId && ovenOrId.ovenName) {
    index = list.findIndex((oven) => oven.name === ovenOrId.ovenName);
  }
  if (index < 0) {
    const name = typeof ovenOrId === 'string' ? '' : (ovenOrId && (ovenOrId.name || ovenOrId.ovenName));
    index = all.findIndex((oven) => oven.id === id || (name && oven.name === name));
  }
  return 'oven-color-' + ((index < 0 ? 0 : index) % OVEN_COLOR_COUNT);
}

function ovenDot() {
  return h('span', { class: 'oven-dot', 'aria-hidden': 'true' });
}

function enabledOvens() {
  return (workspace?.ovens || []).filter((oven) => oven.enabled);
}

function ovenStatus(oven) {
  if (oven.id === selectedOven) return 'Selected';
  return oven.partCount ? String(oven.partCount) : '';
}

function selectOven(id) {
  selectedOven = id;
  paintOvens();
  paintActive();
  mp.focus();
}

function paintOvens() {
  const enabled = enabledOvens();
  if (!enabled.some((oven) => oven.id === selectedOven)) selectedOven = enabled[0]?.id || null;
  ovenHost.replaceChildren();
  if (!enabled.length) {
    ovenHost.append(h('p', { class: 'muted' }, 'No ovens yet.'));
    ovenHost.append(addOvenButton());
    return;
  }
  enabled.forEach((oven, index) => {
    ovenHost.append(h('button', {
      type: 'button',
      class: `oven-pick ${ovenColorClass(oven)}${oven.id === selectedOven ? ' selected' : ''}`,
      'aria-pressed': oven.id === selectedOven ? 'true' : 'false',
      onClick: () => selectOven(oven.id),
    }, [
      index < 9 ? h('span', { class: 'oven-key' }, String(index + 1)) : null,
      h('span', { class: 'oven-name' }, [ovenDot(), oven.name]),
      h('span', { class: 'oven-temp' }, oven.tempLabel || 'No temperature label'),
      h('span', { class: 'oven-state' }, ovenStatus(oven)),
    ]));
  });
  ovenHost.append(addOvenButton());
}

function addOvenButton() {
  return h('button', {
    type: 'button',
    id: 'add-oven',
    class: 'oven-pick add-oven',
    onClick: openAddOven,
  }, '+ Add oven');
}

function paintChips() {
  chipHost.replaceChildren();
  for (const preset of workspace.presets) {
    chipHost.append(h('button', {
      type: 'button',
      class: `chip${preset.id === editingId ? ' current' : ''}`,
      onClick: () => applyPreset(preset),
    }, `${preset.mpNumber} · ${formatDuration(preset.durationMs)}`));
  }
}

function paintActive() {
  activeHost.replaceChildren();
  const warningMs = workspace.warningMinutes * 60000;
  const at = Date.now() + offset;
  const byOven = new Map();
  for (const batch of workspace.active) {
    const list = byOven.get(batch.ovenId) || [];
    list.push(batch);
    byOven.set(batch.ovenId, list);
  }
  for (const oven of enabledOvens()) {
    const items = (byOven.get(oven.id) || []).slice().sort((a, b) => {
      const rank = (batch) => (classify(at, batch.endsAt, warningMs) === 'done' ? 0 : 1);
      return rank(a) - rank(b) || a.endsAt - b.endsAt;
    });
    const temp = splitTemperature(oven.tempLabel);
    const head = h('button', {
      type: 'button',
      class: 'oven-box-head',
      onClick: () => selectOven(oven.id),
    }, [
      h('span', { class: 'oven-box-name' }, [ovenDot(), oven.name]),
      h('span', { class: 'oven-box-temp' }, [
        temp.celsius || 'No temp',
        temp.fahrenheit ? h('small', {}, temp.fahrenheit) : null,
      ]),
      h('span', { class: 'oven-box-count' }, String(items.length)),
    ]);
    const body = h('div', { class: 'oven-box-items' });
    if (!items.length) {
      body.append(h('p', { class: 'muted empty-line' }, 'Empty'));
    } else {
      for (const batch of items) {
        const state = classify(at, batch.endsAt, warningMs);
        const button = h('button', {
          type: 'button',
          class: `btn clear${state === 'done' ? ' good' : ''}`,
          onClick: () => confirmClear(batch, button),
        }, state === 'done' ? 'DONE - REMOVE' : 'Remove');
        body.append(h('article', {
          class: 'job',
          dataset: { ends: String(batch.endsAt), id: batch.id, state },
        }, [
          h('div', { class: 'job-line' }, [
            h('span', { class: 'mp' }, batch.mpNumber),
            h('span', { class: 'job-lot' }, batch.lotNumber || '—'),
            h('span', { class: 'remain' }, formatCountdown(batch.endsAt - at)),
          ]),
          button,
        ]));
      }
    }
    activeHost.append(h('section', {
      class: `oven-box ${ovenColorClass(oven)}${oven.id === selectedOven ? ' selected' : ''}`,
    }, [head, body]));
  }
}

async function confirmClear(batch, button) {
  const done = button.closest('.job')?.dataset.state === 'done';
  if (!done && button.dataset.armed !== '1') {
    button.dataset.armed = '1';
    button.textContent = 'Confirm remove';
    setTimeout(() => {
      if (!button.isConnected) return;
      button.dataset.armed = '';
      const state = button.closest('.job')?.dataset.state;
      button.textContent = state === 'done' ? 'DONE - REMOVE' : 'Remove';
    }, 4000);
    return;
  }
  button.disabled = true;
  try {
    await api(`/api/batches/${batch.id}/clear`, { method: 'POST' });
    setBanner('Removed', 'ok');
    await refresh();
    mp.focus();
  } catch (error) {
    button.disabled = false;
    setBanner(error.message, 'bad');
  }
}

function paintPresets() {
  presetHost.replaceChildren();
  for (const preset of workspace.presets) {
    presetHost.append(h('div', { class: 'preset' }, [
      h('span', {}, `${preset.mpNumber} · ${formatDuration(preset.durationMs)}`),
      h('button', { type: 'button', class: 'btn danger', onClick: () => removePreset(preset) }, 'Delete'),
    ]));
  }
}

async function removePreset(preset) {
  try {
    await api(`/api/presets/${preset.id}`, { method: 'DELETE' });
    if (editingId === preset.id) editingId = null;
    setBanner(`Removed preset ${preset.mpNumber}.`, 'ok');
    await refresh();
  } catch (error) {
    setBanner(error.message, 'bad');
  }
}

function formatLogDate(epochMs) {
  const date = new Date(epochMs);
  const month = date.toLocaleString(undefined, { month: 'short' });
  if (date.getFullYear() === new Date().getFullYear()) return `${month} ${date.getDate()}`;
  return `${month} ${date.getDate()}, ${date.getFullYear()}`;
}

function logCells(entry, withDate) {
  return [
    withDate ? h('td', {}, formatLogDate(entry.clearedAt)) : null,
    h('td', {}, [h('span', { class: 'oven-dot ' + ovenColorClass({ id: entry.ovenId, name: entry.ovenName }), 'aria-hidden': 'true' }), entry.ovenName]),
    h('td', {}, entry.mpNumber),
    h('td', {}, entry.lotNumber || ''),
    h('td', {}, entry.initials || ''),
    h('td', {}, formatClock(entry.startedAt)),
    h('td', {}, formatHoursMinutes(entry.durationMs)),
    h('td', {}, formatClock(entry.clearedAt)),
    h('td', {}, entry.statusLabel),
  ];
}

function setLogTab(tab) {
  logTab = tab;
  for (const button of document.querySelectorAll('.log-tab')) {
    const on = button.dataset.tab === tab;
    button.classList.toggle('selected', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  logTools.hidden = tab !== 'history';
  if (tab === 'history') loadHistory(true);
  else paintLog();
}

async function loadHistory(reset) {
  if (historyLoading) return;
  historyLoading = true;
  const offset = reset ? 0 : historyRows.length;
  const params = new URLSearchParams({
    limit: String(HISTORY_PAGE),
    offset: String(offset),
  });
  if (historyDay) params.set('day', historyDay);
  else params.set('scope', 'past');
  exportLink.href = historyDay
    ? `/api/history.csv?day=${encodeURIComponent(historyDay)}`
    : '/api/history.csv';
  try {
    const data = await api(`/api/history?${params}`);
    historyTotal = data.total;
    historyRows = reset ? data.entries : historyRows.concat(data.entries);
    if (logTab === 'history') paintLog();
  } catch (error) {
    if (error.status !== 401) setBanner(error.message, 'bad');
  } finally {
    historyLoading = false;
  }
}

function paintLog() {
  const history = logTab === 'history';
  const labels = history
    ? ['Date', 'Oven', 'MP #', 'Lot #', 'Initials', 'Start', 'Cure', 'Finished', 'Status']
    : ['Oven', 'MP #', 'Lot #', 'Initials', 'Start', 'Cure', 'Finished', 'Status'];
  logHead.replaceChildren(h('tr', {}, labels.map((label) => h('th', {}, label))));
  logBody.replaceChildren();
  const rows = history ? historyRows : (workspace?.log || []);
  logMore.hidden = !history || historyRows.length >= historyTotal;
  if (!rows.length) {
    logBody.append(h('tr', {}, [
      h('td', { colspan: String(labels.length), class: 'muted' }, history
        ? (historyDay ? 'None on that day' : 'No past days yet')
        : 'None today'),
    ]));
    logMore.hidden = true;
    return;
  }
  for (const entry of rows) {
    logBody.append(h('tr', { class: entry.status }, logCells(entry, history)));
  }
}

function paintAll() {
  paintOvens();
  paintChips();
  paintActive();
  paintPresets();
  paintLog();
  paintDue();
}

let queuedRefresh = false;

async function refresh() {
  if (refreshing) {
    queuedRefresh = true;
    return;
  }
  refreshing = true;
  try {
    const next = await api('/api/workspace');
    const nextSig = JSON.stringify({
      ovens: next.ovens,
      active: next.active.map((batch) => [batch.id, batch.ovenName, batch.mpNumber, batch.endsAt]),
      log: (next.log || []).map((entry) => [entry.id, entry.status, entry.clearedAt]),
      presets: next.presets,
      warning: next.warningMinutes,
    });
    workspace = next;
    offset = next.serverNow - Date.now();
    if (nextSig !== signature) {
      signature = nextSig;
      paintAll();
    }
  } catch (error) {
    if (error.status !== 401) setBanner(error.message, 'bad');
  } finally {
    refreshing = false;
    if (queuedRefresh) {
      queuedRefresh = false;
      refresh();
    }
  }
}

function durationBody() {
  return {
    mpNumber: mp.value.trim(),
    hours: Number(hours.value),
    minutes: Number(minutes.value),
  };
}

async function onStart(event) {
  event.preventDefault();
  if (!selectedOven) {
    setBanner('Choose an oven.', 'bad');
    return;
  }
  if (!mp.value.trim()) {
    setBanner('Enter the MP number.', 'bad');
    return;
  }
  if (currentMinutes() < 1) {
    setBanner('Enter a cure time of at least 1 minute.', 'bad');
    return;
  }
  startBtn.disabled = true;
  try {
    const batch = await api('/api/batches', {
      method: 'POST',
      body: {
        ovenId: selectedOven,
        lotNumber: lot.value.trim(),
        initials: initials.value.trim(),
        ...durationBody(),
      },
    });
    sessionStorage.setItem('ocb-initials', initials.value.trim());
    lot.value = '';
    mp.value = '';
    hours.value = '0';
    minutes.value = '0';
    editingId = null;
    paintDue();
    setBanner('Started', 'ok');
    signature = '';
    await refresh();
    mp.focus();
  } catch (error) {
    setBanner(error.message, 'bad');
  } finally {
    startBtn.disabled = false;
  }
}

async function onSavePreset() {
  if (!mp.value.trim() || currentMinutes() < 1) {
    setBanner('Enter an MP number and a cure time before saving a preset.', 'bad');
    return;
  }
  try {
    const body = durationBody();
    if (editingId) await api(`/api/presets/${editingId}`, { method: 'PATCH', body });
    else await api('/api/presets', { method: 'POST', body });
    setBanner('Saved', 'ok');
    editingId = null;
    signature = '';
    await refresh();
  } catch (error) {
    setBanner(error.message, 'bad');
  }
}

function tick() {
  if (!workspace) return;
  const at = Date.now() + offset;
  const warningMs = workspace.warningMinutes * 60000;
  for (const card of activeHost.querySelectorAll('.job')) {
    const ends = Number(card.dataset.ends);
    const state = classify(at, ends, warningMs);
    card.dataset.state = state;
    const remain = card.querySelector('.remain');
    if (remain) remain.textContent = formatCountdown(ends - at);
    const button = card.querySelector('.clear');
    if (button && button.dataset.armed !== '1') {
      button.textContent = state === 'done' ? 'DONE - REMOVE' : 'Remove';
      button.classList.toggle('good', state === 'done');
    }
  }
  paintDue();
}

function mount() {
  timeBox.append(
    field('Hours', stepper(hours, 0, 72, 'Fewer hours', 'More hours')),
    field('Minutes', stepper(minutes, 0, 59, 'Fewer minutes', 'More minutes')),
  );
  const form = h('form', { id: 'start-form', class: 'panel stack' }, [
    h('div', { class: 'step-label' }, [h('span', { class: 'num' }, '1'), 'Oven']),
    ovenHost,
    h('div', { class: 'step-label' }, [h('span', { class: 'num' }, '2'), 'MP #']),
    h('div', { class: 'pair' }, [
      mp,
      field('Lot # (optional)', lot),
    ]),
    chipHost,
    h('div', { class: 'step-label' }, [h('span', { class: 'num' }, '3'), 'Cure time']),
    timeBox,
    due,
    field('Initials (optional)', initials),
    startBtn,
    h('button', { id: 'save-preset', class: 'text-btn', type: 'button', onClick: onSavePreset }, 'Save time'),
  ]);
  form.addEventListener('submit', onStart);
  mp.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const preset = matchPreset(mp.value);
    if (preset) applyPreset(preset, 'lot');
    else lot.focus();
  });
  lot.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (currentMinutes() >= 1) form.requestSubmit();
    else hours.focus();
  });
  hours.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    minutes.focus();
  });
  for (const input of [hours, minutes]) {
    input.addEventListener('input', () => {
      const max = input === hours ? 72 : 59;
      const digits = input.value.replace(/\D/g, '').slice(0, 2);
      input.value = digits && Number(digits) > max ? String(max) : digits;
      paintDue();
    });
  }
  mp.addEventListener('input', () => {
    const preset = matchPreset(mp.value);
    if (preset) {
      const parts = splitDuration(preset.durationMs);
      hours.value = String(parts.hours);
      minutes.value = String(parts.minutes);
      editingId = preset.id;
    }
    paintDue();
  });
  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (!/^[1-9]$/.test(event.key)) return;
    const oven = enabledOvens()[Number(event.key) - 1];
    if (!oven) return;
    event.preventDefault();
    selectedOven = oven.id;
    paintOvens();
    mp.focus();
  });
  document.getElementById('preset-admin').append(
    h('p', { class: 'settings-label' }, 'Presets'),
    presetHost,
  );
  const logTable = h('table', { class: 'log-table' }, [logHead, logBody]);
  historyDate.addEventListener('change', () => {
    historyDay = historyDate.value;
    loadHistory(true);
  });
  logMore.addEventListener('click', () => loadHistory(false));
  logTools.append(
    historyDate,
    h('button', {
      type: 'button',
      class: 'log-action',
      onClick: () => {
        historyDay = '';
        historyDate.value = '';
        loadHistory(true);
      },
    }, 'All days'),
    exportLink,
  );
  app.append(h('div', { class: 'station-grid' }, [
    form,
    h('section', { class: 'panel oven-panel' }, [
      h('h2', {}, 'In the ovens'),
      activeHost,
    ]),
    h('section', { class: 'panel log-panel' }, [
      h('div', { class: 'log-head' }, [
        h('h2', {}, 'Log'),
        h('div', { class: 'log-tabs', role: 'tablist' }, [
          h('button', {
            type: 'button',
            class: 'log-tab selected',
            role: 'tab',
            dataset: { tab: 'today' },
            'aria-selected': 'true',
            onClick: () => setLogTab('today'),
          }, 'Today'),
          h('button', {
            type: 'button',
            class: 'log-tab',
            role: 'tab',
            dataset: { tab: 'history' },
            'aria-selected': 'false',
            onClick: () => setLogTab('history'),
          }, 'History'),
        ]),
        logTools,
      ]),
      h('div', { class: 'log-scroll' }, [logTable]),
      logMore,
    ]),
  ]));
  mountAddOven();
}

function mountAddOven() {
  const name = h('input', { id: 'new-oven-name', maxlength: '60', required: true, autocomplete: 'off' });
  const celsius = h('input', { id: 'new-oven-c', inputmode: 'decimal', required: true, autocomplete: 'off' });
  const fahrenheit = h('span', { id: 'new-oven-f', class: 'muted' }, '');
  const number = h('input', { id: 'new-oven-num', inputmode: 'numeric', autocomplete: 'off' });
  const error = h('p', { class: 'banner bad', hidden: true });
  celsius.addEventListener('input', () => {
    const value = Number(celsius.value);
    fahrenheit.textContent = Number.isFinite(value) && celsius.value.trim() !== ''
      ? `${Math.round((value * 9) / 5 + 32)}°F`
      : '';
  });
  const dialog = h('div', { id: 'add-oven-dialog', class: 'dialog', hidden: true }, [
    h('form', { class: 'dialog-card' }, [
      h('h2', {}, 'Add oven'),
      error,
      field('Name', name),
      h('label', {}, [h('span', {}, 'Temperature °C'), celsius, fahrenheit]),
      field('Oven # (optional)', number),
      h('div', { class: 'actions two' }, [
        h('button', { class: 'btn-primary', type: 'submit' }, 'Save'),
        h('button', { class: 'btn', type: 'button', onClick: closeAddOven }, 'Cancel'),
      ]),
    ]),
  ]);
  dialog.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    try {
      await api('/api/ovens', {
        method: 'POST',
        body: {
          name: name.value,
          temperatureC: celsius.value,
          ovenNumber: number.value,
        },
      });
      closeAddOven();
      setBanner('Oven added', 'ok');
      signature = '';
      await refresh();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
    }
  });
  document.body.append(dialog);
}

function openAddOven() {
  const dialog = document.getElementById('add-oven-dialog');
  dialog.hidden = false;
  document.getElementById('new-oven-name').focus();
}

function closeAddOven() {
  const dialog = document.getElementById('add-oven-dialog');
  dialog.hidden = true;
  dialog.querySelector('form').reset();
  document.getElementById('new-oven-f').textContent = '';
}

await openApp();
mount();
await refresh();
mp.focus();
watchUpdates(() => { refresh(); });
setInterval(tick, 250);
