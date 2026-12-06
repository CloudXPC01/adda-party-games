# Adda: party games

Ad-free party games for a group of friends. An installable web app (PWA) for Android and iPhone that works
offline. One-phone games need no internet; own-phone games use rooms with a 4-letter code.

**▶ Play it: [adda-party-3bfad.web.app](https://adda-party-3bfad.web.app)** (open on your phone, then *Add to Home Screen* or *Install app*)

<p align="center">
  <img src="docs/screenshots/home.png" width="200" alt="Home board with game stickers">
  <img src="docs/screenshots/truth-or-dare.png" width="200" alt="Truth or Dare">
  <img src="docs/screenshots/spin-the-bottle.png" width="200" alt="Spin the Bottle">
  <img src="docs/screenshots/overload.png" width="200" alt="Overload card game">
</p>
<p align="center">
  <img src="docs/screenshots/would-you-rather.png" width="200" alt="Would You Rather">
  <img src="docs/screenshots/mafia-setup.png" width="200" alt="Mafia Narrator setup">
  <img src="docs/screenshots/room.png" width="200" alt="Own-phone room with code and QR">
</p>

**23 games**, 14 of them playable on everyone's own phone:

| Party | Own phones | Two players & tools |
|---|---|---|
| Truth or Dare, Heads Up, Antakshari, Pass the Bomb, Spin the Bottle | Overload, Most Likely To, Would You Rather, Never Have I Ever, Don't Say It, Two Truths & a Lie, Hot Seat, Drawing Telephone, Imposter, Mafia Narrator, Bluff Club, Quiz Battle, Mind Reader, Dots & Boxes | Air Hockey, Reaction Duel, Stack Tower, Finger Picker |

Built with Vite, plain JavaScript and three.js. No framework, no ads, no tracking.

## Run it
Needs [Node.js](https://nodejs.org) 20 or newer.
```bash
npm install
npm run dev          # http://127.0.0.1:5530
npm run dev:lan      # also reachable from phones on the same Wi-Fi at http://<your-PC-IP>:5530
npm test             # game rule tests
npm run build        # production build in dist/
```
Phones need HTTPS for install, motion sensors and the service worker, so test real installs on a hosted link.

## Online rooms (optional)
Without setup, rooms run in test mode and only connect browser tabs on one device; open
`http://127.0.0.1:5530/?localdb` in several tabs to try them. To play across phones, create a free Firebase
project and put its config in `.env.local` (copy `.env.example`). Step by step: [docs/SETUP-ONLINE.md](docs/SETUP-ONLINE.md).

## Folders
```
src/core/         shell: DOM helper, router, UI kit, sound, haptics, celebrate (three.js), 3D logo, rooms
src/core/net/     room.js (rooms API), host-loop.js (host runs the rules), db-local.js (test mode), db-firebase.js
src/screens/      home, game intro, play, players, rooms, my cards, settings
src/games/<id>/   one folder per game (manifest.js + game.js + style.css + data/engine)
src/styles/       tokens.css (design tokens and their meaning), base, components, screens
public/sfx/       sound effects (see CREDITS.md)
docs/             DESIGN.md, ADDING-A-GAME.md, SETUP-ONLINE.md
```

## Add or change a game
Read [docs/ADDING-A-GAME.md](docs/ADDING-A-GAME.md). A new folder in `src/games/` with a `manifest.js` shows up
on the home board automatically. `src/games/finger-picker/` is the smallest complete example.

## Sound
Only three sound effects ship in this repository (licensed from Mixkit). The rest are left out because their
licences could not be confirmed; the app simply stays quiet at those moments. See
[public/sfx/CREDITS.md](public/sfx/CREDITS.md) to add your own.

## Licence
Code: MIT, see [LICENSE](LICENSE). Fonts are under the SIL Open Font License (via Fontsource). Sound effects
keep their own licences (public/sfx/CREDITS.md).
