import { api, h, openApp, setBanner, watchUpdates } from '/common.js';
import { formatDateTime, formatDuration, formatSpan } from '/shared/time.js';

const app = document.getElementById('app');
const list = h('div', { id: 'history-list' });
const summary = h('p', { class: 'muted' }, 'Loading the log…');

function statusLine(entry) {
  if (entry.clearedAt < entry.endsAt) {
    return h('p', { class: 'early' }, `Cleared early, ${formatSpan(entry.endsAt - entry.clearedAt)} left`);
  }
  if (entry.overdueMs >= 15000) return h('p', { class: 'over' }, `Overdue ${formatSpan(entry.overdueMs)}`);
  return h('p', {}, 'Cleared on time');
}

function paint(data) {
  const noun = data.total === 1 ? 'batch' : 'batches';
  summary.textContent = data.total
    ? `${data.total} ${noun} in the log. Times below use this device’s clock. The CSV is UTC.`
    : 'No completed batches yet. They show up here after someone removes them from the board.';
  list.replaceChildren();
  for (const entry of data.entries) {
    const bits = [entry.ovenName, entry.tempLabel, entry.lotNumber ? `Lot ${entry.lotNumber}` : '', entry.initials]
      .filter(Boolean)
      .join(' · ');
    list.append(h('article', { class: 'hist' }, [
      h('h3', {}, entry.mpNumber),
      h('p', {}, bits),
      h('p', { class: 'muted' }, `Started ${formatDateTime(entry.startedAt)} · Cure ${formatDuration(entry.durationMs)} · Due ${formatDateTime(entry.endsAt)}`),
      h('p', { class: 'muted' }, `Cleared ${formatDateTime(entry.clearedAt)}`),
      statusLine(entry),
    ]));
  }
  if (data.total > data.entries.length) {
    list.append(h('p', { class: 'muted' }, 'Showing the latest 300. Export CSV for the full log.'));
  }
}

async function refresh() {
  try {
    paint(await api('/api/history'));
  } catch (error) {
    if (error.status !== 401) setBanner(error.message, 'bad');
  }
}

app.append(
  h('section', { class: 'panel' }, [
    h('div', { class: 'job-top' }, [
      h('h2', {}, 'Cleared batches'),
      h('a', { class: 'btn export', href: '/api/history.csv' }, 'Export CSV'),
    ]),
    summary,
    list,
  ]),
);

await openApp();
await refresh();
watchUpdates(() => { refresh(); });
