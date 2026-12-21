import { classify, formatClock, formatCountdown, splitTemperature } from '/shared/time.js';

const grid = document.getElementById('grid');
const availableRow = document.getElementById('available');
const clockEl = document.getElementById('clock');
const linkEl = document.getElementById('link-state');
const countsEl = document.getElementById('counts');
const soundChip = document.getElementById('sound-chip');

let offset = 0;
let board = null;
let signature = '';
let countKey = '';
let audioCtx = null;
let unlocked = false;
let alarmOn = false;
let alarmTimer = null;
let online = false;

function now() {
  return Date.now() + offset;
}

function setLink(text, kind) {
  const trouble = kind === 'bad';
  linkEl.hidden = !trouble;
  linkEl.textContent = trouble ? text : '';
  linkEl.className = `link-state${kind ? ` ${kind}` : ''}`;
}

function ensureAudio() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return null;
  if (!audioCtx) audioCtx = new Context();
  return audioCtx;
}

function playChime(level = 0.22) {
  const ctx = audioCtx;
  if (!ctx || ctx.state !== 'running') return;
  const start = ctx.currentTime;
  [784, 988, 1318].forEach((freq, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const at = start + index * 0.15;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.42);
  });
}

let soundOn = false;
let soundStarted = false;

function paintSound() {
  soundChip.textContent = soundOn ? 'Sound: On' : 'Sound: Off - Tap to unmute';
  soundChip.classList.toggle('on', soundOn);
  soundChip.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  // Hide the full-screen "Tap to enable sound" prompt once sound has been turned on.
  document.body.classList.toggle('sound-on', soundOn || soundStarted);
  unlocked = soundOn;
}

// Must run synchronously inside the tap/click handler so mobile browsers allow audio.
function primeAudio() {
  const ctx = ensureAudio();
  if (!ctx) return null;
  try {
    const resumed = ctx.resume();
    if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
  } catch {
    /* resume can throw on very old browsers */
  }
  try {
    // Playing a tiny silent buffer inside the gesture unlocks audio on iPhone/iPad Safari.
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    /* ignore */
  }
  return ctx;
}

function turnSoundOn() {
  const ctx = primeAudio();
  if (!ctx) {
    soundChip.textContent = 'No audio';
    return;
  }
  let tries = 0;
  const settle = () => {
    if (soundOn) return;
    if (ctx.state === 'running') {
      soundOn = true;
      soundStarted = true;
      paintSound();
      playChime(0.18);
      syncAlarm();
      return;
    }
    tries += 1;
    if (tries < 12) setTimeout(settle, 60);
  };
  settle();
}

function turnSoundOff() {
  soundOn = false;
  paintSound();
  syncAlarm();
}

function toggleSound() {
  if (soundOn) turnSoundOff();
  else turnSoundOn();
}

function anyDone() {
  if (!board) return false;
  const warningMs = board.warningMinutes * 60000;
  const current = now();
  return board.ovens.some((oven) => oven.batches.some((batch) => classify(current, batch.endsAt, warningMs) === 'done'));
}

function syncAlarm() {
  const shouldRing = anyDone() && unlocked;
  if (shouldRing && !alarmOn) {
    alarmOn = true;
    playChime();
    alarmTimer = setInterval(() => {
      if (anyDone() && unlocked) playChime();
      else syncAlarm();
    }, 4000);
  } else if (!shouldRing && alarmOn) {
    alarmOn = false;
    clearInterval(alarmTimer);
    alarmTimer = null;
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const OVEN_COLOR_COUNT = 8;

function ovenColorIndex(oven) {
  const index = board && board.ovens ? board.ovens.findIndex((item) => item.id === oven.id) : -1;
  return (index < 0 ? 0 : index) % OVEN_COLOR_COUNT;
}

function buildOvenBox(oven) {
  const box = el('article', 'oven-board oven-color-' + ovenColorIndex(oven));
  box.dataset.oven = oven.id;
  const temp = splitTemperature(oven.tempLabel);
  const head = el('header', 'oven-board-head');
  const titles = el('div');
  const title = el('h2', 'oven-title');
  title.append(el('span', 'oven-dot'), document.createTextNode(oven.name));
  titles.append(title);
  const tempLine = el('p', 'temp', temp.celsius || 'No temp');
  if (temp.fahrenheit) tempLine.append(el('small', '', ` ${temp.fahrenheit}`));
  titles.append(tempLine);
  head.append(titles, el('p', 'pill', oven.batches.length ? `${oven.batches.length}` : 'Empty'));
  box.append(head);
  if (!oven.batches.length) {
    box.classList.add('is-empty');
    box.append(el('p', 'empty-line', 'Empty'));
    return box;
  }
  const list = el('div', 'oven-parts');
  for (const batch of oven.batches) {
    const row = el('div', 'part-row');
    row.dataset.batch = batch.id;
    const mp = el('p', 'mp', batch.mpNumber);
    mp.title = batch.mpNumber;
    const count = el('p', 'count', '--:--:--');
    const due = el('p', 'due-line', `Done ${formatClock(batch.endsAt)}`);
    row.append(mp, count, due);
    list.append(row);
  }
  box.append(list);
  return box;
}

function renderStructure() {
  const next = JSON.stringify({
    warning: board.warningMinutes,
    url: board.operatorUrl,
    network: board.network,
    ovens: board.ovens.map((oven) => [
      oven.id,
      oven.name,
      oven.tempLabel,
      oven.batches.map((batch) => [
        batch.id,
        batch.mpNumber,
        batch.lotNumber,
        batch.initials,
        batch.durationMs,
        batch.startedAt,
      ]),
    ]),
  });
  if (next === signature) return;
  signature = next;
  countKey = '';
  grid.replaceChildren();
  availableRow.replaceChildren();
  let partCount = 0;
  for (const oven of board.ovens) {
    partCount += oven.batches.length;
    grid.append(buildOvenBox(oven));
  }
  const idle = partCount === 0;
  grid.classList.toggle('idle', idle || !board.ovens.length);
  if (!board.ovens.length) grid.append(el('p', 'empty', 'No ovens'));
  requestAnimationFrame(() => {
    fit();
    requestAnimationFrame(() => fit());
  });
}

function fit() {
  if (grid.classList.contains('idle')) return;
  const cards = grid.querySelectorAll('.oven-board').length;
  if (!cards) return;
  const styles = getComputedStyle(grid);
  const gap = Number.parseFloat(styles.rowGap) || 12;
  const padX = (Number.parseFloat(styles.paddingLeft) || 0) + (Number.parseFloat(styles.paddingRight) || 0);
  const padY = (Number.parseFloat(styles.paddingTop) || 0) + (Number.parseFloat(styles.paddingBottom) || 0);
  const width = grid.clientWidth - padX;
  const height = grid.clientHeight - padY;
  let best = null;
  for (let cols = 1; cols <= cards; cols += 1) {
    const rows = Math.ceil(cards / cols);
    const cardW = (width - gap * (cols - 1)) / cols;
    const cardH = (height - gap * (rows - 1)) / rows;
    if (cardW <= 40 || cardH <= 40) continue;
    const ratio = cardW / cardH;
    let penalty = 1;
    if (ratio > 2.5) penalty = 0.7;
    if (ratio < 0.62) penalty = 0.75;
    const score = Math.min(cardW / 1.3, cardH) * penalty;
    if (!best || score > best.score) best = { cols, rows, score };
  }
  if (!best) return;
  grid.style.gridTemplateColumns = `repeat(${best.cols}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `repeat(${best.rows}, minmax(0, 1fr))`;
  const sample = grid.querySelector('.oven-board');
  if (!sample) return;
  const partRows = Math.max(1, sample.querySelectorAll('.part-row').length);
  const size = Math.min(sample.clientHeight / partRows, sample.clientWidth);
  const root = document.documentElement.style;
  root.setProperty('--count-size', `${Math.max(28, Math.min(size * 0.32, 120))}px`);
  root.setProperty('--mp-size', `${Math.max(16, Math.min(size * 0.12, 64))}px`);
  root.setProperty('--name-size', `${Math.max(14, Math.min(size * 0.07, 36))}px`);
  root.setProperty('--meta-size', `${Math.max(12, Math.min(size * 0.048, 24))}px`);
  root.setProperty('--label-size', `${Math.max(11, Math.min(size * 0.04, 18))}px`);
}

function paintCounts(active, done, available) {
  const key = `${active}|${done}|${available}`;
  if (key === countKey) return;
  countKey = key;
  countsEl.replaceChildren();
  const items = [
    ['Active', active, ''],
    ['Done', done, done ? 'hot' : ''],
    ['Available', available, ''],
  ];
  for (const [label, value, kind] of items) {
    const chip = el('div', `chip${kind ? ` ${kind}` : ''}`);
    chip.append(document.createTextNode(label), el('strong', '', String(value)));
    countsEl.append(chip);
  }
}

function tick() {
  const current = new Date();
  clockEl.textContent = current.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  if (!board) return;
  const at = now();
  const warningMs = board.warningMinutes * 60000;
  let active = 0;
  let done = 0;
  let available = 0;
  for (const oven of board.ovens) {
    if (!oven.batches.length) {
      available += 1;
      continue;
    }
    for (const batch of oven.batches) {
      const state = classify(at, batch.endsAt, warningMs);
      if (state === 'done') done += 1;
      else active += 1;
      const card = grid.querySelector(`[data-batch="${batch.id}"]`);
      if (!card) continue;
      card.classList.remove('curing', 'soon', 'done');
      card.classList.add(state);
      const count = card.querySelector('.count');
      if (count) count.textContent = formatCountdown(batch.endsAt - at);
    }
  }
  paintCounts(active, done, available);
  syncAlarm();
}

async function refresh() {
  try {
    const response = await fetch('/api/board', { cache: 'no-store' });
    if (!response.ok) throw new Error('Board request failed');
    board = await response.json();
    offset = board.serverNow - Date.now();
    online = true;
    setLink('Live', 'live');
    renderStructure();
    tick();
  } catch {
    online = false;
    setLink('Offline', 'bad');
  }
}

document.getElementById('sound-gate').addEventListener('click', () => { if (!soundOn) turnSoundOn(); });
soundChip.addEventListener('click', () => { toggleSound(); });

refresh();
setInterval(refresh, 8000);
setInterval(tick, 250);
const source = new EventSource('/api/events');
source.onopen = () => { if (online) setLink('Live', 'live'); };
source.onmessage = () => { refresh(); };
source.onerror = () => setLink('Reconnecting', 'bad');
new ResizeObserver(() => fit()).observe(grid);
window.addEventListener('resize', () => fit());

paintSound();
