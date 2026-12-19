// Boot view (Phase 2): entry point on every launch.
//
// Shows a minimal "connecting" screen while the session layer tries
// to restore a remembered sign-in (see xtream-session.js). Outcomes:
//   restored         -> replace with Dashboard
//   no stored entry  -> replace with Login (empty)
//   restore failed   -> replace with Login, fields prefilled in memory
//                       from the stored entry, error shown; the stored
//                       entry itself is kept or cleared by the session
//                       layer depending on the failure type.
// replace() (not push) keeps the stack depth at 1, so Back from
// Login/Dashboard reaches the platform exit hand-off, not this screen.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createBootView(ctx) {
  const root = el('section', 'view view--boot');
  root.append(
    el('h1', 'view__heading', 'HOMAM IPTV'),
    el('p', 'boot__status', 'Checking saved sign-in…'),
  );

  let aborted = false;

  return {
    el: root,
    mount() {
      aborted = false;
      ctx.focusManager.refresh();
      void (async () => {
        const result = await ctx.xtreamSession.restore();
        if (aborted) return;
        if (result.restored) {
          ctx.replace('dashboard');
        } else {
          ctx.replace('login', {
            initial: result.credentials ?? null,
            error: result.error?.message ?? null,
          });
        }
      })();
    },
    unmount() {
      aborted = true;
    },
    onActivate() {},
  };
}
