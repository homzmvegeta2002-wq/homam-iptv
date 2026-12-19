// Artwork component with safe fallback (Phase 3).
//
// One <img> over a fallback panel showing initials derived from the
// title. The image URL is assigned via the `src` *property* (never
// HTML), was already validated as http(s) during normalization, and
// failures (missing/invalid/slow art is indistinguishable here — on
// error we hide the img) simply leave the fallback visible. Exactly
// one pair of listeners per component instance; set() reuses the
// same nodes, which is what makes the virtual grid's recycled cells
// cheap.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function initialsFor(title) {
  const words = String(title ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w));
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

/**
 * @param {object} [options]
 * @param {string} [options.className] extra class on the wrapper
 */
export function createArtwork(options = {}) {
  const root = el('div', `artwork${options.className ? ` ${options.className}` : ''}`);
  const fallback = el('div', 'artwork__fallback', '?');
  const img = el('img', 'artwork__img');
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('error', () => img.classList.add('is-hidden'));
  img.addEventListener('load', () => img.classList.remove('is-hidden'));
  root.append(fallback, img);

  let currentUrl = null;

  return {
    el: root,
    /** @param {string|null} url validated artwork URL or null @param {string} title for initials/alt */
    set(url, title) {
      fallback.textContent = initialsFor(title);
      img.alt = typeof title === 'string' ? title : '';
      if (url === currentUrl) return;
      currentUrl = url;
      if (url) {
        img.classList.remove('is-hidden');
        img.src = url;
      } else {
        img.classList.add('is-hidden');
        img.removeAttribute('src');
      }
    },
  };
}
