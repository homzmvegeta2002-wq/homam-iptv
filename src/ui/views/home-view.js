// Phase 1 home view: a foundation/diagnostics launcher ONLY.
// It is not the future consumer home screen (that arrives with the
// catalog in Phase 3). Its job is to prove, on the real TV, that
// launch, D-pad focus, Magic Remote pointer, and Back all work.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function tile({ action, title, body, autofocus = false }) {
  const node = el('button', 'tile');
  node.type = 'button';
  node.dataset.focusable = '';
  node.dataset.action = action;
  if (autofocus) node.dataset.autofocus = '';
  node.append(el('span', 'tile__title', title), el('span', 'tile__body', body));
  return node;
}

export function createHomeView(ctx) {
  const root = el('section', 'view view--home');
  root.append(
    el('h1', 'view__heading', 'HOMAM IPTV — Phase 1 Foundation'),
    el(
      'p',
      'view__subheading',
      'webOS 23 (2023) target · native HTML5 video (untested until Phase 4) · no Xtream login yet',
    ),
  );

  const grid = el('div', 'tile-grid');
  grid.append(
    tile({
      action: 'go-platform',
      title: 'Platform Diagnostics',
      body: 'Model, webOS platform version, viewport, Luna result, video capability probe',
      autofocus: true,
    }),
    tile({
      action: 'go-keyboard',
      title: 'Keyboard Test',
      body: 'On-screen keyboard via D-pad and Magic Remote (test field only — no credentials)',
    }),
  );
  root.append(grid);
  root.append(
    el(
      'p',
      'view__hint',
      'Use arrow keys or the Magic Remote pointer · Enter / click to select · Back (remote) returns here',
    ),
  );

  return {
    el: root,
    mount() {
      ctx.focusManager.refresh();
    },
    unmount() {},
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'go-platform') ctx.navigate('platform');
      else if (action === 'go-keyboard') ctx.navigate('keyboard');
    },
  };
}
