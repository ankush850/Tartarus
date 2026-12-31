const storageKey = 'tartarus:rate-limit';

export function retrySeconds(header, fallback) {
  for (const value of [header, fallback]) {
    const seconds = Number(value);
    if (Number.isSafeInteger(seconds) && seconds > 0) return seconds;
  }
  return 30;
}

export function rememberLimit(scope, limit, seconds, returnTo) {
  const state = { scope, limit, until: Date.now() + seconds * 1000, returnTo };
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Router state still works when session storage is blocked.
  }
  return state;
}

export function storedLimit() {
  try {
    const state = JSON.parse(sessionStorage.getItem(storageKey));
    if (state?.until > Date.now()) return state;
    sessionStorage.removeItem(storageKey);
  } catch {
    // Storage may be unavailable.
  }
  return null;
}
