// Xtream login view (Phase 2).
//
// TV-first credential entry: three focusable fields (Server URL,
// Username, Password) share one on-screen keyboard. Selecting a field
// loads its current value into the keyboard; typing edits that field.
// The password field is masked in display (`••••`) — the real value
// exists only in this view's in-memory model, is passed to the session
// layer on Connect, and is never logged or rendered as plain text.
// (Stored-entry prefill on failed auto-restore also lands here, masked.)
//
// Focus flow: field → keyboard keys → Done jumps to Connect; the
// Remember toggle and Clear are ordinary focusable buttons. All of it
// works with D-pad spatial navigation and Magic Remote pointer.

import { createOnScreenKeyboard } from '../components/on-screen-keyboard.js';
import { createBrandHeader } from '../components/brand-header.js';
import { validateLoginInput } from '../../data/xtream-validate.js';

/** Opt-in persistence: credentials are NOT remembered unless the user turns it on. */
export const INITIAL_REMEMBER_ME = false;

const FIELD_ORDER = ['serverUrl', 'username', 'password'];
const FIELD_LABELS = { serverUrl: 'Server URL', username: 'Username', password: 'Password' };
const FIELD_PLACEHOLDERS = {
  serverUrl: 'http://your-server:8080',
  username: 'Your username',
  password: 'Your password',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function asFieldString(value) {
  return typeof value === 'string' ? value : '';
}

export function createLoginView(ctx) {
  const initial = ctx.routeParams?.initial ?? null;
  const fields = {
    serverUrl: asFieldString(initial?.serverUrl),
    username: asFieldString(initial?.username),
    password: asFieldString(initial?.password),
  };
  let activeField = FIELD_ORDER.find((key) => fields[key] === '') ?? 'password';
  let remember = INITIAL_REMEMBER_ME;
  let connecting = false;
  let mounted = false;
  let keyboard = null;

  const root = el('section', 'view view--login');
  root.append(
    createBrandHeader({ title: 'Sign in', subtitle: 'HOMAM IPTV PRO' }),
    el('p', 'view__subheading', 'Enter your Xtream Codes server details. Nothing is saved unless you turn on Remember.'),
  );

  const fieldEls = {};
  const fieldsBox = el('div', 'login-fields');
  for (const key of FIELD_ORDER) {
    const btn = el('button', 'login-field');
    btn.type = 'button';
    btn.id = `login-field-${key}`;
    btn.dataset.focusable = '';
    btn.dataset.field = key;
    const valueEl = el('span', 'login-field__value', '');
    btn.append(el('span', 'login-field__label', FIELD_LABELS[key]), valueEl);
    fieldEls[key] = { btn, valueEl };
    fieldsBox.append(btn);
  }
  root.append(fieldsBox);

  const controls = el('div', 'login-controls');
  const connectBtn = el('button', 'login-btn login-btn--primary', 'Connect');
  connectBtn.type = 'button';
  connectBtn.id = 'login-connect';
  connectBtn.dataset.focusable = '';
  connectBtn.dataset.action = 'connect';
  const rememberBtn = el('button', 'login-btn', '');
  rememberBtn.type = 'button';
  rememberBtn.id = 'login-remember';
  rememberBtn.dataset.focusable = '';
  rememberBtn.dataset.action = 'toggle-remember';
  const clearBtn = el('button', 'login-btn', 'Clear');
  clearBtn.type = 'button';
  clearBtn.id = 'login-clear';
  clearBtn.dataset.focusable = '';
  clearBtn.dataset.action = 'clear';
  controls.append(connectBtn, rememberBtn, clearBtn);
  root.append(controls);

  const status = el('p', 'login-status', '');
  if (typeof ctx.routeParams?.error === 'string' && ctx.routeParams.error !== '') {
    status.textContent = ctx.routeParams.error;
    status.classList.add('is-error');
  }
  root.append(status);

  // Autofocus: first empty field, or Connect when arriving prefilled.
  const allFilled = FIELD_ORDER.every((key) => fields[key] !== '');
  if (allFilled) connectBtn.dataset.autofocus = '';
  else fieldEls[activeField].btn.dataset.autofocus = '';

  function refreshFields() {
    for (const key of FIELD_ORDER) {
      const { btn, valueEl } = fieldEls[key];
      btn.classList.toggle('is-active', key === activeField);
      const value = fields[key];
      if (value === '') {
        valueEl.textContent = FIELD_PLACEHOLDERS[key];
        valueEl.classList.add('is-placeholder');
      } else {
        valueEl.textContent = key === 'password' ? '•'.repeat(value.length) : value;
        valueEl.classList.remove('is-placeholder');
      }
    }
    rememberBtn.textContent = `Remember on this TV: ${remember ? 'On' : 'Off'}`;
  }

  function setStatus(text, isError) {
    status.textContent = text;
    status.classList.toggle('is-error', Boolean(isError));
  }

  function selectField(key) {
    activeField = key;
    keyboard?.setValue(fields[key]);
    refreshFields();
    const firstKey = keyboard?.el.querySelector('[data-key]');
    if (firstKey) ctx.focusManager.focusById(firstKey.id);
  }

  function firstFieldError(errors) {
    for (const key of FIELD_ORDER) {
      if (errors?.[key]) return { key, message: errors[key] };
    }
    return null;
  }

  async function connect() {
    if (connecting) return;
    const validation = validateLoginInput(fields);
    if (!validation.ok) {
      const first = firstFieldError(validation.errors);
      if (first) {
        setStatus(`${FIELD_LABELS[first.key]}: ${first.message}`, true);
        ctx.focusManager.focusById(`login-field-${first.key}`);
      }
      return;
    }
    connecting = true;
    setStatus('Connecting to your server…', false);
    try {
      await ctx.xtreamSession.connect({ ...fields }, { remember });
      if (!mounted) return; // navigated away mid-login: never replace from a dead view
      ctx.replace('dashboard');
    } catch (err) {
      if (!mounted) return;
      if (err.code === 'VALIDATION' && err.fieldErrors) {
        const first = firstFieldError(err.fieldErrors);
        setStatus(first ? `${FIELD_LABELS[first.key]}: ${first.message}` : err.message, true);
      } else {
        // Xtream/Auth errors are already written for this screen and
        // must never contain the request URL or credentials.
        setStatus(err.message || 'Sign-in failed. Please try again.', true);
      }
    } finally {
      connecting = false;
    }
  }

  refreshFields();

  return {
    el: root,
    mount() {
      mounted = true;
      keyboard = createOnScreenKeyboard({
        initialValue: fields[activeField],
        maxLength: 512,
        onChange(value) {
          fields[activeField] = value;
          refreshFields();
        },
        onDone() {
          ctx.focusManager.focusById('login-connect');
        },
        onRefocus(keyId) {
          ctx.focusManager.focusById(`osk-key-${keyId}`);
        },
      });
      root.append(keyboard.el);
      ctx.focusManager.refresh();
    },
    unmount() {
      mounted = false;
      keyboard?.el.remove();
      keyboard = null;
      // Hygiene: drop credential material from this view's memory.
      fields.serverUrl = '';
      fields.username = '';
      fields.password = '';
    },
    onActivate(targetEl) {
      if (connecting) return;
      const keyId = targetEl?.dataset?.key;
      if (keyId && keyboard) {
        keyboard.handleKey(keyId);
        return;
      }
      const field = targetEl?.dataset?.field;
      if (field && FIELD_ORDER.includes(field)) {
        selectField(field);
        return;
      }
      const action = targetEl?.dataset?.action;
      if (action === 'connect') void connect();
      else if (action === 'toggle-remember') {
        remember = !remember;
        refreshFields();
      } else if (action === 'clear') {
        fields.serverUrl = '';
        fields.username = '';
        fields.password = '';
        setStatus('', false);
        selectField('serverUrl');
      }
    },
  };
}
