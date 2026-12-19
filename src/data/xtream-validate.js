// Pure validation/normalization for the Xtream login form.
// No network, no DOM — fully unit-tested with plain objects.
//
// Server URL handling: users type this on a TV with an on-screen
// keyboard, so we are forgiving about a missing scheme or a pasted
// trailing "player_api.php", but strict about anything that would
// smuggle credentials into the URL or produce an ambiguous target.
// The returned canonical value has no trailing slash, no query, no
// fragment, and no embedded username/password.

const MAX_FIELD_LENGTH = 512;

function fail(errorCode, message) {
  return { ok: false, errorCode, message };
}

export function normalizeServerUrl(input) {
  if (typeof input !== 'string' || input.trim().length === 0) {
    return fail('REQUIRED', 'Enter your server URL.');
  }
  const trimmed = input.trim();
  if (/\s/.test(trimmed)) {
    return fail('INVALID', 'Server URL must not contain spaces.');
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;

  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return fail('INVALID', 'Server URL is not valid. Check the address and port.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('INVALID', 'Server URL must start with http:// or https://');
  }
  if (url.username !== '' || url.password !== '') {
    return fail(
      'INVALID',
      'Do not put a username or password in the server URL — use the separate fields below.',
    );
  }
  if (url.search !== '' || url.hash !== '') {
    return fail('INVALID', 'Server URL must not include a query or fragment.');
  }
  if (url.hostname === '') {
    return fail('INVALID', 'Server URL is missing a host name.');
  }

  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/player_api\.php$/i, '').replace(/\/+$/, '');
  return { ok: true, value: `${url.origin}${path}` };
}

/**
 * @param {{serverUrl?:string,username?:string,password?:string}} input raw form values
 * @returns {{ok:boolean, errors:object, value:object|null}}
 *   `value` (normalized, password preserved verbatim) is present only when ok.
 */
export function validateLoginInput(input = {}) {
  const errors = {};

  const server = normalizeServerUrl(input.serverUrl);
  if (!server.ok) errors.serverUrl = server.message;

  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (username.length === 0) errors.username = 'Enter your username.';
  else if (username.length > MAX_FIELD_LENGTH) errors.username = 'Username is too long.';
  else if (/\s/.test(username)) errors.username = 'Username must not contain spaces.';

  // Password is intentionally NOT trimmed: a trailing space the user
  // typed is part of what they typed. The server is the arbiter.
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length === 0) errors.password = 'Enter your password.';
  else if (password.length > MAX_FIELD_LENGTH) errors.password = 'Password is too long.';

  if (Object.keys(errors).length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: {},
    value: { serverUrl: server.value, username, password },
  };
}
