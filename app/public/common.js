export async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    const error = new Error('Can’t reach the cure board. Check that this device is on the plant network.');
    error.status = 0;
    throw error;
  }
  if (response.status === 204) return null;
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    if (
      response.status === 401
      && !String(path).startsWith('/api/login')
      && document.getElementById('shell')
      && !document.getElementById('shell').hidden
    ) {
      location.reload();
    }
    throw error;
  }
  return data;
}

export function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'disabled') {
      node.disabled = Boolean(value);
      continue;
    }
    if (key === 'value' && 'value' in node) {
      node.value = value == null ? '' : String(value);
      continue;
    }
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset' && value && typeof value === 'object') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value === true ? '' : String(value));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let bannerTimer = 0;

export function setBanner(message, kind = '') {
  const banner = document.getElementById('banner');
  if (!banner) return;
  window.clearTimeout(bannerTimer);
  banner.hidden = !message;
  banner.className = `banner${kind ? ` ${kind}` : ''}`;
  banner.textContent = message || '';
  if (message && kind === 'ok') {
    bannerTimer = window.setTimeout(() => {
      banner.hidden = true;
    }, 2200);
  }
}

function pinForm() {
  const error = h('p', { class: 'banner bad', hidden: true });
  const input = h('input', {
    type: 'password',
    inputmode: 'text',
    autocomplete: 'current-password',
    maxlength: '64',
    required: true,
    'aria-label': 'Shared PIN',
  });
  const form = h('form', { class: 'pin-card' }, [
    h('p', { class: 'eyebrow' }, 'PacSci EMC'),
    h('h1', {}, 'Oven Cure Board'),
    h('p', { class: 'lede' }, 'Enter the shared PIN to start cures, edit ovens, or open the log. The TV board stays open without it.'),
    error,
    h('label', {}, [h('span', {}, 'Shared PIN'), input]),
    h('button', { class: 'btn-primary', type: 'submit' }, 'Unlock'),
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    try {
      await api('/api/login', { method: 'POST', body: { pin: input.value } });
      form.dispatchEvent(new Event('unlocked'));
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
      input.select();
    }
  });
  return form;
}

export async function openApp() {
  const pinHost = document.getElementById('pin');
  const shell = document.getElementById('shell');
  const showShell = () => {
    pinHost.hidden = true;
    pinHost.replaceChildren();
    shell.hidden = false;
  };
  let session = await api('/api/session');
  if (!session.authenticated) {
    shell.hidden = true;
    pinHost.hidden = false;
    const form = pinForm();
    pinHost.replaceChildren(form);
    await new Promise((resolve) => form.addEventListener('unlocked', resolve, { once: true }));
    session = await api('/api/session');
    showShell();
  } else {
    showShell();
  }
  const lock = document.getElementById('lock');
  if (lock) {
    lock.hidden = !session.pinRequired;
    lock.addEventListener('click', async () => {
      await api('/api/logout', { method: 'POST' });
      location.reload();
    });
  }
  return session;
}

export function watchUpdates(onChange) {
  let source = null;
  try {
    source = new EventSource('/api/events');
    source.onmessage = () => onChange();
  } catch {
    source = null;
  }
  const timer = setInterval(onChange, 8000);
  return () => {
    source?.close();
    clearInterval(timer);
  };
}

export function field(label, input) {
  return h('label', {}, [h('span', {}, label), input]);
}
