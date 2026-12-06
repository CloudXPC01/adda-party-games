// Every folder in src/games/ with a manifest.js is a game. Drop a folder in, it appears.
// See docs/ADDING-A-GAME.md
const mods = import.meta.glob('./*/manifest.js', { eager: true });

export const GAMES = Object.values(mods)
  .map((m) => m.default)
  .filter(Boolean)
  .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));

export const getGame = (id) => GAMES.find((g) => g.id === id) || null;

export const SHELVES = [
  { id: 'all', label: 'All' },
  { id: 'party', label: 'Party' },
  { id: 'online', label: 'Own phones' },
  { id: 'duo', label: '2 players' },
  { id: 'solo', label: 'Solo' },
  { id: 'tool', label: 'Tools' },
];

export function onShelf(game, shelf) {
  if (shelf === 'all') return true;
  if (shelf === 'online') return game.modes.includes('online');
  return (game.shelves || []).includes(shelf);
}

export function playersLabel(g) {
  const { min, max } = g.players;
  if (min === max) return min === 1 ? 'Solo' : `${min} players`;
  return `${min}–${max}`;
}
