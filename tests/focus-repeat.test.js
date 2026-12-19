import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFocusManager } from '../src/navigation/focus-manager.js';
import { shouldSuppressKeyRepeat, ACTIONS } from '../src/platform/keys.js';

// Minimal fake document sufficient for the REAL FocusManager:
// captures its listeners and supplies two elements with rects/classList.
// This tests manager behaviour (repeat guard, pointer activation),
// not browser rendering — labelled honestly as a fake-DOM seam test.

function fakeElement(id, left) {
  const classes = new Set();
  return {
    id,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    hasAttribute: () => false,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left, top: 0, right: left + 100, bottom: 50, width: 100, height: 50 }),
    scrollIntoView: () => {},
  };
}

function makeManager() {
  const els = [fakeElement('a', 0), fakeElement('b', 200)];
  const handlers = {};
  const doc = {
    addEventListener(type, fn) {
      handlers[type] = fn;
    },
    querySelectorAll: () => els,
    querySelector: () => null,
  };
  const activated = [];
  let backs = 0;
  const manager = createFocusManager({
    documentRef: doc,
    onActivate: (el) => activated.push(el.id),
    onBack: () => {
      backs += 1;
    },
  });
  manager.refresh();
  const key = (attrs) => handlers.keydown({ preventDefault() {}, ...attrs });
  return { manager, handlers, els, activated, key, backCount: () => backs };
}

test('shouldSuppressKeyRepeat: only activation actions, only when repeating', () => {
  assert.equal(shouldSuppressKeyRepeat({ repeat: true }, ACTIONS.ENTER), true);
  assert.equal(shouldSuppressKeyRepeat({ repeat: true }, ACTIONS.BACK), true);
  assert.equal(shouldSuppressKeyRepeat({ repeat: true }, ACTIONS.PLAY_PAUSE), true);
  assert.equal(shouldSuppressKeyRepeat({ repeat: true }, ACTIONS.RIGHT), false);
  assert.equal(shouldSuppressKeyRepeat({ repeat: false }, ACTIONS.ENTER), false);
  assert.equal(shouldSuppressKeyRepeat({}, ACTIONS.ENTER), false);
  assert.equal(shouldSuppressKeyRepeat(null, ACTIONS.ENTER), false);
});

test('held Enter activates once; a fresh press activates again (legitimate consecutive actions preserved)', () => {
  const { key, activated } = makeManager();
  key({ keyCode: 13, repeat: false });
  key({ keyCode: 13, repeat: true });
  key({ keyCode: 13, repeat: true });
  assert.deepEqual(activated, ['a']);
  key({ keyCode: 13, repeat: false });
  assert.deepEqual(activated, ['a', 'a']);
});

test('held Back does not pop repeatedly', () => {
  const { key, backCount } = makeManager();
  key({ keyCode: 461, repeat: true });
  assert.equal(backCount(), 0);
  key({ keyCode: 461, repeat: false });
  assert.equal(backCount(), 1);
});

test('arrow repeats still navigate (intentional hold-to-scroll preserved)', () => {
  const { manager, key } = makeManager();
  assert.equal(manager.getFocused().id, 'a');
  key({ keyCode: 39, repeat: true }); // Right held
  assert.equal(manager.getFocused().id, 'b');
});

test('pointer click activation is unaffected by the repeat guard', () => {
  const { handlers, els, activated } = makeManager();
  handlers.click({ target: { closest: () => els[1] } });
  assert.deepEqual(activated, ['b']);
});
