// localStorage that never throws (private mode, quota, blocked storage).
const PREFIX = 'adda:';
const mem = new Map();

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null) return mem.has(key) ? mem.get(key) : fallback;
    return JSON.parse(raw);
  } catch {
    return mem.has(key) ? mem.get(key) : fallback;
  }
}

export function save(key, value) {
  mem.set(key, value);
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* memory only */ }
}

export function remove(key) {
  mem.delete(key);
  try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}

// Per-game namespaced storage handed to games as ctx.store
export function gameStore(gameId) {
  return {
    get: (k, f) => load(`g:${gameId}:${k}`, f),
    set: (k, v) => save(`g:${gameId}:${k}`, v),
  };
}

// App settings
const DEFAULTS = { sound: true, haptics: true, volume: 0.8 };
export function settings() { return { ...DEFAULTS, ...load('settings', {}) }; }
export function setSetting(k, v) { save('settings', { ...settings(), [k]: v }); }
