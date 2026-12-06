// The local roster for one-phone games. Each player owns a sticker colour.
import { load, save } from './store.js';
import { uid } from './dom.js';

export const PLAYER_COLORS = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a', '#ff8a3d', '#c4b1ff', '#4fe0b5', '#ffffff', '#ffb3c7', '#2f5bff', '#e8e04a', '#9fe7ff'];
const DARK = new Set(['#2f5bff']);
export const isDark = (c) => DARK.has((c || '').toLowerCase());

export function roster() { return load('players', []); }
export function saveRoster(list) { save('players', list); }

export function nextColor(list = roster()) {
  const used = new Set(list.map((p) => p.color));
  return PLAYER_COLORS.find((c) => !used.has(c)) || PLAYER_COLORS[list.length % PLAYER_COLORS.length];
}

export function addPlayer(name) {
  const list = roster();
  const clean = String(name || '').trim().slice(0, 16);
  if (!clean) return null;
  const p = { id: uid(8), name: clean, color: nextColor(list) };
  list.push(p);
  saveRoster(list);
  return p;
}

export function removePlayer(id) { saveRoster(roster().filter((p) => p.id !== id)); }
export function renamePlayer(id, name) { saveRoster(roster().map((p) => (p.id === id ? { ...p, name: String(name).trim().slice(0, 16) || p.name } : p))); }
export function recolorPlayer(id, color) { saveRoster(roster().map((p) => (p.id === id ? { ...p, color } : p))); }

// Which roster players are "in" tonight (selection persists)
export function selectedIds() { return load('selectedPlayers', null); }
export function setSelectedIds(ids) { save('selectedPlayers', ids); }

// "Me" profile used for online rooms
export function me() {
  // dev only: a per-tab profile (sessionStorage 'adda:tabme') so several test tabs keep their own names
  if (import.meta.env.DEV) {
    try { const t = sessionStorage.getItem('adda:tabme'); if (t) return JSON.parse(t); } catch { /* ignore */ }
  }
  return load('me', null);
}
export function setMe(p) { save('me', p); }

export function initials(name) {
  // only words that start with a letter or digit count, so "Tofu (bot)" -> "T", not "T("
  const parts = String(name || '').trim().split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  if (!parts.length) return '?';
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 1);
  return s.toUpperCase();
}
