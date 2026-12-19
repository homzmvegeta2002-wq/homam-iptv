// Brand header (Phase 12): HOMAM IPTV PRO lockup + optional page title.
// Text-only DOM construction; the logo is a local SVG asset loaded
// through <img> (no HTML injection, no external requests).

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {{title?:string, subtitle?:string, actions?:HTMLElement[]}} [options]
 */
export function createBrandHeader({ title = null, subtitle = null, actions = [] } = {}) {
  const root = el('header', 'brand-header');

  const identity = el('div', 'brand-identity');
  const logo = el('img', 'brand-logo');
  logo.src = 'assets/brand/logo-compact.svg';
  logo.alt = 'HOMAM IPTV';
  logo.width = 168;
  logo.height = 67;
  const badge = el('span', 'brand-pro-badge', 'PRO');
  const logoWrap = el('div', 'brand-logo-wrap');
  logoWrap.append(logo, badge);
  identity.append(logoWrap);

  if (title) {
    const textBlock = el('div', 'brand-title-block');
    textBlock.append(el('h1', 'brand-title', title));
    if (subtitle) textBlock.append(el('p', 'brand-subtitle', subtitle));
    identity.append(textBlock);
  }

  root.append(identity);
  if (actions.length > 0) {
    const actionWrap = el('div', 'brand-header-actions');
    for (const action of actions) actionWrap.append(action);
    root.append(actionWrap);
  }
  return root;
}
