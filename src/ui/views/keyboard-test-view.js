// Phase 1 keyboard test view.
//
// Hosts the on-screen keyboard against a throwaway TEST field. This is
// deliberately NOT a login form: there are no credential fields, no
// password handling, and nothing typed here is stored or sent anywhere.
// It exists to prove D-pad spatial navigation across a dense key grid,
// Magic Remote pointer entry, shift/symbols layouts, and Back/Done
// behaviour on the real 2023 remote before Phase 2 builds the real
// login form on top of the same component.

import { createOnScreenKeyboard } from '../components/on-screen-keyboard.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createKeyboardTestView(ctx) {
  const root = el('section', 'view view--keyboard');
  const heading = el('h1', 'view__heading', 'Keyboard Test');
  const fieldLabel = el('p', 'kbd-field__label', 'Test field (not a credential — nothing is saved or sent)');
  const field = el('div', 'kbd-field', '');
  field.id = 'kbd-test-field';
  const status = el('p', 'view__hint', 'Type with the D-pad or Magic Remote · Done submits to this screen only · Back returns without submitting');

  let keyboard = null;

  root.append(heading, fieldLabel, field, status);

  return {
    el: root,
    mount() {
      keyboard = createOnScreenKeyboard({
        initialValue: '',
        onChange(value) {
          field.textContent = value;
          field.classList.toggle('is-empty', value.length === 0);
        },
        onDone(value) {
          status.textContent = value.length > 0 ? `Done pressed. Field value: ${value}` : 'Done pressed with an empty field.';
        },
        onRefocus(keyId) {
          ctx.focusManager.focusById(`osk-key-${keyId}`);
        },
      });
      field.classList.add('is-empty');
      root.append(keyboard.el);
      const firstKey = keyboard.el.querySelector('[data-key="a"]');
      if (firstKey) firstKey.dataset.autofocus = '';
      ctx.focusManager.refresh();
    },
    unmount() {
      keyboard?.el.remove();
      keyboard = null;
      field.textContent = '';
    },
    onActivate(targetEl) {
      const keyId = targetEl?.dataset?.key;
      if (keyId && keyboard) keyboard.handleKey(keyId);
    },
  };
}
