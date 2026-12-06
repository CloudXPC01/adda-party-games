# Adding a game to Adda

Every folder in `src/games/<id>/` with a `manifest.js` is a game. The home board, filters, intro screen,
player picker, options, rules, rooms and leave-confirmation are all automatic. You write only the game.

Reference implementation: `src/games/finger-picker/` (small, complete).

## Files

```
src/games/<id>/
  manifest.js    metadata (loaded eagerly, keep it tiny, no imports)
  game.js        export function mount(root, ctx) -> cleanup()   (lazy loaded)
  style.css      imported by game.js; prefix every class with a short game prefix (e.g. .td-)
  data.js        prompts / decks / questions (imported by game.js)
  engine.js      pure rules (no DOM) when the game has real rules; engine.test.js beside it (vitest)
```

## manifest.js

```js
export default {
  id: 'truth-or-dare',                 // = folder name
  name: 'Truth or Dare',
  tagline: '4 heat levels. No repeats tonight.',   // <= 60 chars, shows on the sticker
  color: 'pink',        // sun | pink | sky | lime | tang | cobalt | lilac | white  (meaning, see DESIGN.md)
  shape: 'rect',        // rect | pill | tab   (sticker silhouette on the board)
  order: 20,            // position on the home board
  players: { min: 2, max: 12 },
  needsNames: true,     // one-phone mode shows the roster picker; false = no names needed
  modes: ['local'],     // 'local' (one phone) and/or 'online' (own phones, room)
  shelves: ['party'],   // any of: party, duo, solo, tool
  rules: ['Step one.', 'Step two.', 'Step three.'],   // 3-5 short sentences
  options: [            // optional; rendered as choice stickers on the intro screen
    { id: 'heat', label: 'Heat', default: 2, choices: [{ value: 1, label: 'Chill' }, { value: 2, label: 'Warm' }] },
    // multi: true -> value is an array.   when: ({mode, options}) => bool  -> show conditionally
  ],
  customCards: { kinds: [{ id: 'truth', label: 'Truth' }, { id: 'dare', label: 'Dare' }], placeholder: { truth: 'What is…' } }, // optional
  sfx: ['flip', 'pop'],  // preloaded when the game opens
  load: () => import('./game.js'),
};
```

## mount(root, ctx)

`root` is an empty `<section class="screen">` filling the phone. Append a top bar and a body:

```js
root.append(ctx.topbar('Truth or Dare', { sub: 'Round 2' }), h('div.stage', ...));
```

- `div.stage` = a non-scrolling, full-height game area (flex column, gap 12, safe-area padding).
- `div.scroll` = a scrolling area if the content can be long.
- Return a cleanup function that stops timers, animation frames, listeners, WebGL renderers.

### ctx

| field | what |
|---|---|
| `players` | `[{id, name, color}]` in play order (one-phone: the people picked; online: everyone in the room). Empty when `needsNames: false`. |
| `options` | chosen option values, keyed by option id |
| `mode` | `'local'` or `'online'` |
| `room`, `me`, `isHost`, `runHost(engine)` | online only, see below |
| `h` | DOM helper: `h('div.stk.c-sun', { onclick, style: {'--r':'2deg'} }, 'text', child)` |
| `ui` | `button, roundButton, topbar, playerChip, tape, choices, toast, sheet, confirm, passPhone, countIn, paper, rulesCard, fmtTime` (src/core/ui.js) |
| `sound.play(name, {volume, rate, loop, vary})` | real recorded SFX, returns `{stop()}` |
| `haptic(kind)` | `tap, select, success, fail, heavy, boom, tick` (Android only; no-op on iPhone) |
| `celebrate({count})` | three.js sticker-burst celebration + win sound |
| `store.get(k, fallback) / store.set(k, v)` | per-game saved data (best scores, used prompts) |
| `customCards` | `[{id, kind, text}]` the user's own cards for this game |
| `topbar(title, {sub, right})` | standard bar with a close button that confirms before leaving |
| `exit()` | leave without asking (e.g. after "Done" on the results screen) |

### Sounds available (`public/sfx/*.mp3`)
tap, sticker, peel, flip, deal, shuffle, pop, correct, wrong, tick, boom, whoosh, win, buzzer, marker, puck, wall, block, spin, join.
There is no fuse sound: build the bomb tension with `tick` at an increasing rate.

### Secrets on one phone
Before showing anything one player must not see, call `await ctx.ui.passPhone(player)`. It blacks the screen
and waits for that player to tap "I'm Riya, show me". After they look, show a "Done, hide it" button.

## Online (own phones)

The host's phone runs the rules. Write a pure engine:

```js
const engine = {
  init(players, options) { return fullState; },
  reduce(state, action) { /* action = {from, type, payload, at}; return NEW state, never mutate */ },
  publicView(state) { return whatEveryoneSees; },
  privateView(state, playerId) { return whatOnlyThisPlayerSees; }, // their hand / role / word
  tick(state, now) { return state; },  // optional, every 250 ms (timers, bots)
};
```

In mount:

```js
let stopHost = null;
if (ctx.isHost) stopHost = ctx.runHost(engine);
const off1 = ctx.room.onState((pub) => render(pub));     // everyone
const off2 = ctx.room.onPriv((mine) => renderMine(mine));  // only mine
button.onclick = () => ctx.room.send('play', { cardId });
return () => { stopHost?.(); off1(); off2(); };
```

Rules: `onState` can fire with `null` first (state not written yet), so render a "Dealing…" state. Never trust
the client: the engine validates every action (`from` is the sender's id). Keep state JSON-only (no Map/Set,
no undefined; Firebase drops empty arrays and objects, so treat missing arrays as `[]`).
Use the same engine for one-phone play by calling `reduce` locally.

Test online play without Firebase: open the app in two browser tabs, open a room in one and join with the
code in the other (local test mode connects tabs on one device).

## Must-haves (checked before merge)

1. Works at 320x568 up to 430x932, portrait. Nothing clipped, nothing overlapping, no horizontal scroll.
   Long names (16 chars) and long prompts wrap; they never get cut off.
2. Every button does something visible. Disabled states look disabled.
3. Tap targets at least 44x44. No text below 12px.
4. Touch: use pointer events; add `touch-action: none` only on surfaces you drag on. No hover-only features.
5. iPhone: `DeviceOrientationEvent.requestPermission()` must be called from a tap. No vibration on iOS: never make it the only feedback.
6. Timers use timestamps (`performance.now()`), not counting intervals, so a sleeping tab doesn't break them.
7. Cleanup stops everything (timers, rAF, listeners, audio loops, WebGL `renderer.dispose()`).
8. A results screen at the end with "Play again" (sun) and "Done" (`ctx.exit`).
9. `npm run build` passes. Engines have vitest tests (`npm test`).
