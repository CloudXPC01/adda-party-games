# Adda design system: "Sticker Bomb"

The app is the lid of a friend's laptop. The **kraft board** is the shared table. Every game, button and
player is a **die-cut sticker** stuck on it (white 4px border, slight tilt, drop shadow). People write
their names on **masking tape** in **marker**. Things you read (prompts, rules, questions) are printed on
**paper cards**. Tokens: `src/styles/tokens.css`. Components: `src/styles/components.css`, `src/core/ui.js`.

## Colour = meaning (use it the same way in every game)

| token | means | use for |
|---|---|---|
| `--sun` | GO | the one main action on a screen, points, "your turn" |
| `--pink` | HEAT | dares, danger, penalties, the bomb, knock-outs, wrong |
| `--sky` | CALM | truths, safe or secondary actions, info |
| `--lime` | RIGHT | correct, success, done |
| `--tang` | MAKE | creative games (drawing, stories) |
| `--cobalt` | ONLINE | rooms, codes, own-phone games (white text on it) |
| `--lilac` | MIND | guessing / mind games |
| `--paper` | READ | prompt cards, rules, questions |
| `--ink` | PRINT | text, outlines, the pass-the-phone curtain |
| `--kraft` | TABLE | background only, never an action. Text on kraft uses `--kraft-ink`. |

Sticker colour classes: `.c-sun .c-pink .c-sky .c-lime .c-tang .c-cobalt .c-lilac .c-paper .c-white .c-ink`.
Player colours come from the roster (`player.color`); render players with `ui.playerChip(p, size)`.

## Type = who made it

- **Dela Gothic One** (`--f-print`, `.print`): printed on the sticker. Titles, buttons, big numbers, the word on a card.
- **Bricolage Grotesque** (`--f-read`): the small print. Body, labels (`.label`), hints.
- **Permanent Marker** (`--f-hand`, `.marker`): written by a person. Player names, turn banners ("Riya’s turn"), notes. Never for buttons or long text.
- Scale: `--t-xs` 12, `--t-sm` 14, `--t-md` 16, `--t-lg` 20, `--t-xl` 26, `--t-2xl` 34, `--t-3xl` 44. Use `.bigword` for one huge word (clamps to the screen width).

## Objects

- `.stk` sticker: set `--c` colour and `--r` tilt (keep within -4..4deg; 0 for long text). Add `.press` to make it tappable. `.stk--slap` animates it onto the board (overshoot); `.stk--peel` removes it.
- Buttons: `ui.button(label, onClick, { color, size: 'sm'|'xl', block, iconName, sub })`. One sun button per screen. Min height 54 (44 for sm).
- `.paper` card for reading; `.paper--lined` for notes/rules.
- `ui.tape(text)` masking tape label in marker. Use for section labels and turn banners.
- `.pill` small ink chip (counts, tags).
- `ui.sheet(title, content)` bottom sheet; `ui.confirm()`; `ui.toast()`.
- `.curtain` / `ui.passPhone(player)` for secrets.

## Motion

- Stickers slap on (`--ease-slap`, overshoot) and peel off (`--ease-peel`). Cards flip. Nothing fades in from nowhere.
- One big moment per screen at most. Respect `prefers-reduced-motion` (base.css already shortens animations).
- 3D (three.js) is for real objects: the bomb, the tower, the bottle, the celebration. Never for flat UI. Lazy-import `three` inside the game so the home screen stays light. Cap pixel ratio at 2, dispose on cleanup, and handle resize.

## Sound

Real recorded SFX only (`public/sfx`). Pair every important moment with a sound and a haptic. Keep taps quiet (volume 0.4-0.7).

## Layout rules

- Phone portrait first. Side gutter comes from `.stage` / `.scroll` padding (safe-area aware). Don't add your own outer padding.
- Use flex/grid with `gap`. `min-width: 0` on grid/flex children that hold text. `overflow-wrap: anywhere` on user text.
- Big centred content goes in a flex column with `justify-content: center`; fixed controls go at the bottom of `.stage`.
- Size game canvases from their container (ResizeObserver), never from `window.innerHeight`.
