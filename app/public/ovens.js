import { api, field, h, openApp, setBanner, watchUpdates } from '/common.js';

const app = document.getElementById('app');
let workspace = null;
let signature = '';
let refreshing = false;
const list = h('div', { id: 'oven-list' });
const warning = h('input', { id: 'warning-minutes', inputmode: 'numeric', value: '10' });

function focusedInside(selector) {
  return Boolean(document.activeElement && document.activeElement.closest(selector));
}

let queuedRefresh = false;

async function refresh(force = false) {
  if (refreshing) {
    queuedRefresh = true;
    return;
  }
  if (!force && focusedInside('#oven-list, #warning-form')) return;
  refreshing = true;
  try {
    const next = await api('/api/workspace');
    const nextSig = JSON.stringify(next.ovens.map((oven) => [oven.id, oven.name, oven.tempLabel, oven.enabled, oven.partCount, oven.sortOrder]).concat(next.warningMinutes));
    workspace = next;
    if (nextSig !== signature) {
      signature = nextSig;
      warning.value = String(next.warningMinutes);
      paint();
    }
  } catch (error) {
    if (error.status !== 401) setBanner(error.message, 'bad');
  } finally {
    refreshing = false;
    if (queuedRefresh) {
      queuedRefresh = false;
      refresh(true);
    }
  }
}

function paint() {
  list.replaceChildren();
  workspace.ovens.forEach((oven, index) => {
    const name = h('input', { value: oven.name, maxlength: '60', required: true, 'aria-label': `Name for ${oven.name}` });
    const temp = h('input', { value: oven.tempLabel, maxlength: '40', 'aria-label': `Temperature label for ${oven.name}` });
    const form = h('form', { class: 'oven-card' }, [
      field('Name', name),
      field('Temperature label', temp),
      oven.partCount ? h('p', { class: 'muted' }, `${oven.partCount} ${oven.partCount === 1 ? 'part is' : 'parts are'} still cooking. Acknowledge them before disabling or deleting.`) : null,
      h('div', { class: 'button-row' }, [
        h('button', { class: 'btn', type: 'submit' }, 'Save'),
        h('button', { class: 'btn', type: 'button', disabled: index === 0, onClick: () => move(oven, 'up') }, 'Up'),
        h('button', {
          class: 'btn',
          type: 'button',
          disabled: index === workspace.ovens.length - 1,
          onClick: () => move(oven, 'down'),
        }, 'Down'),
        h('button', {
          class: 'btn',
          type: 'button',
          disabled: oven.busy && oven.enabled,
          onClick: () => setEnabled(oven, !oven.enabled),
        }, oven.enabled ? 'Disable' : 'Enable'),
        h('button', {
          class: 'btn danger',
          type: 'button',
          disabled: oven.busy,
          onClick: () => remove(oven),
        }, 'Remove'),
      ]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        await api(`/api/ovens/${oven.id}`, {
          method: 'PATCH',
          body: { name: name.value, tempLabel: temp.value },
        });
        setBanner(`Saved ${name.value}.`, 'ok');
        signature = '';
        await refresh(true);
      } catch (error) {
        setBanner(error.message, 'bad');
      }
    });
    list.append(form);
  });
}

async function move(oven, direction) {
  try {
    await api(`/api/ovens/${oven.id}/move`, { method: 'POST', body: { direction } });
    signature = '';
    await refresh(true);
  } catch (error) {
    setBanner(error.message, 'bad');
  }
}

async function setEnabled(oven, enabled) {
  try {
    await api(`/api/ovens/${oven.id}`, { method: 'PATCH', body: { enabled } });
    setBanner(enabled ? `${oven.name} is back on the board.` : `${oven.name} is hidden from the board.`, 'ok');
    signature = '';
    await refresh(true);
  } catch (error) {
    setBanner(error.message, 'bad');
  }
}

async function remove(oven) {
  const button = document.activeElement;
  if (button && button.dataset.armed !== '1') {
    button.dataset.armed = '1';
    button.textContent = 'Confirm remove';
    setTimeout(() => {
      if (!button.isConnected) return;
      button.dataset.armed = '';
      button.textContent = 'Remove';
    }, 4000);
    return;
  }
  try {
    await api(`/api/ovens/${oven.id}`, { method: 'DELETE' });
    setBanner(`Removed ${oven.name}. History for old batches is kept.`, 'ok');
    signature = '';
    await refresh(true);
  } catch (error) {
    setBanner(error.message, 'bad');
  }
}

const addName = h('input', { id: 'oven-name', maxlength: '60', required: true, placeholder: 'Oven 4 - Regular' });
const addTemp = h('input', { id: 'oven-temp', maxlength: '40', placeholder: '120°C' });
const addForm = h('form', { class: 'panel stack' }, [
  h('h2', {}, 'Add an oven'),
  field('Name', addName),
  field('Temperature label', addTemp),
  h('button', { id: 'add-oven', class: 'btn-primary', type: 'submit' }, 'Add oven'),
]);
addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/ovens', {
      method: 'POST',
      body: { name: addName.value, tempLabel: addTemp.value },
    });
    setBanner(`Added ${addName.value}.`, 'ok');
    addName.value = '';
    addTemp.value = '';
    signature = '';
    await refresh(true);
  } catch (error) {
    setBanner(error.message, 'bad');
  }
});

const warningForm = h('form', { id: 'warning-form', class: 'panel stack' }, [
  h('h2', {}, 'Almost done'),
  field('Turn a card yellow when this many minutes are left', warning),
  h('button', { class: 'btn', type: 'submit' }, 'Save warning window'),
]);
warningForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const saved = await api('/api/settings', {
      method: 'PATCH',
      body: { warningMinutes: Number(warning.value) },
    });
    setBanner(`Cards turn yellow in the last ${saved.warningMinutes} minutes.`, 'ok');
    signature = '';
    await refresh(true);
  } catch (error) {
    setBanner(error.message, 'bad');
  }
});

app.append(
  addForm,
  warningForm,
  h('section', { class: 'panel' }, [
    h('h2', {}, 'On the floor'),
    h('p', { class: 'muted' }, 'Order here is the order on the TV. Disabled ovens stay in this list and drop off the board.'),
    list,
  ]),
);

await openApp();
await refresh();
watchUpdates(() => { refresh(); });
