// Heads Up: phone on forehead. Tilt down = correct, tilt up = pass. Tap zones always work.
import { shuffle, clear } from '../../core/dom.js';
import { DECKS } from './data.js';
import './style.css';

const DOWN_DEG = -32;   // screen faces the floor by this much past calibration = correct
const UP_DEG = 32;      // screen faces the ceiling = pass
const REARM_DEG = 14;   // must come back near neutral before the next tilt counts

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const deck = DECKS.find((d) => d.id === options.deck) || DECKS[0];
  const roundSec = Number(options.time) || 60;
  let controls = options.controls === 'tap' ? 'tap' : 'tilt';

  let alive = true;
  let phase = 'ready'; // ready | counting | play | results
  let overlay = null;
  let raf = 0;
  let queue = [];
  let results = [];
  let endAt = 0;
  let lastSecond = -1;
  let sensorSeen = false;
  let latestUp = 0;      // vertical component of the screen normal: cos(beta)*cos(gamma)
  let samples = [];
  let baseline = 0;
  let armed = true;
  let lastAction = 0;
  let wake = null;
  let orientationOn = false;
  let permissionNeeded = typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  let permissionGranted = !permissionNeeded;
  let ro = null;

  const body = h('div.scroll.hu-ready');
  root.append(ctx.topbar('Heads Up', { sub: deck.label }), body);

  // ---------- sensors ----------
  function onOrient(e) {
    if (e.beta == null || e.gamma == null) return;
    sensorSeen = true;
    const b = (e.beta * Math.PI) / 180;
    const g = (e.gamma * Math.PI) / 180;
    // z axis of the device (out of the screen) in world "up". Works in any screen rotation.
    latestUp = Math.max(-1, Math.min(1, Math.cos(b) * Math.cos(g)));
    samples.push(latestUp);
    if (samples.length > 8) samples.shift();
    if (phase === 'play' && controls === 'tilt') checkTilt();
  }
  const deg = (v) => (Math.asin(Math.max(-1, Math.min(1, v))) * 180) / Math.PI;
  function checkTilt() {
    const d = deg(latestUp) - deg(baseline);
    if (!armed) { if (Math.abs(d) < REARM_DEG) armed = true; return; }
    if (performance.now() - lastAction < 600) return;
    if (d <= DOWN_DEG) { armed = false; answer(true); }
    else if (d >= UP_DEG) { armed = false; answer(false); }
  }
  function startSensors() {
    if (orientationOn) return;
    window.addEventListener('deviceorientation', onOrient);
    orientationOn = true;
  }
  async function askPermission() {
    if (!permissionNeeded) { permissionGranted = true; return true; }
    try {
      const r = await DeviceOrientationEvent.requestPermission();
      permissionGranted = r === 'granted';
    } catch { permissionGranted = false; }
    return permissionGranted;
  }

  async function lockWake() {
    try {
      if (navigator.wakeLock && !wake && document.visibilityState === 'visible') {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener?.('release', () => { wake = null; });
      }
    } catch { wake = null; }
  }
  function unlockWake() { try { wake?.release?.(); } catch { /* ignore */ } wake = null; }
  function onVisible() { if (alive && phase === 'play' && document.visibilityState === 'visible') lockWake(); }
  document.addEventListener('visibilitychange', onVisible);

  // ---------- ready screen ----------
  function readyView() {
    phase = 'ready';
    clear(body);
    const allowBtn = ui.button('Allow tilt', async () => {
      const ok = await askPermission();
      if (ok) { startSensors(); ui.toast('Tilt allowed', { color: 'lime' }); allowBtn.hidden = true; }
      else { ui.toast('Tilt blocked. Using taps.', { color: 'pink' }); controls = 'tap'; paintControls(); }
    }, { color: 'sky', block: true });
    allowBtn.hidden = !(controls === 'tilt' && permissionNeeded && !permissionGranted);

    const ctlWrap = h('div');
    function paintControls() {
      clear(ctlWrap);
      ctlWrap.append(ui.choices([{ value: 'tilt', label: 'Tilt' }, { value: 'tap', label: 'Tap' }], controls, (v) => {
        controls = v;
        allowBtn.hidden = !(controls === 'tilt' && permissionNeeded && !permissionGranted);
        tip.textContent = tipText();
      }));
    }
    const tipText = () => (controls === 'tilt'
      ? 'Tilt DOWN = got it. Tilt UP = pass. The big left and right halves of the screen also work as buttons.'
      : 'Tap the RIGHT half = got it. Tap the LEFT half = pass.');
    const tip = h('p.hu-tip', tipText());

    body.append(
      h('div.paper.hu-card',
        h('div.label', 'Deck'),
        h('div.hu-deck.print', deck.label),
        h('div.hu-meta', h('span.pill', `${roundSec} seconds`), h('span.pill', `${deck.words.length} words`)),
        h('ol.hu-steps',
          h('li', 'Turn the phone sideways (landscape).'),
          h('li', 'Hold it on your forehead, screen facing your friends.'),
          h('li', 'Keep it straight when the count ends. That is your zero.'))),
      h('div.hu-ctl', h('div.label.on-kraft', 'Controls'), ctlWrap, tip),
      allowBtn,
      ui.button('Start', startRound, { color: 'sun', size: 'xl', block: true, sfx: 'pop' }),
    );
    paintControls();
  }

  async function startRound() {
    if (phase !== 'ready') return;
    phase = 'counting';
    if (controls === 'tilt') {
      if (permissionNeeded && !permissionGranted) {
        const ok = await askPermission(); // runs from the Start tap
        if (!ok) { controls = 'tap'; ui.toast('Tilt not allowed. Using taps.', { color: 'pink' }); }
      }
      if (controls === 'tilt') startSensors();
    }
    await lockWake();
    queue = shuffle(deck.words);
    results = [];
    samples = []; sensorSeen = false;
    await ui.countIn(3, { go: 'Go!' });
    if (!alive) return;
    if (controls === 'tilt') {
      if (!sensorSeen) { controls = 'tap'; ui.toast('No tilt sensor found. Using taps.', { color: 'sky' }); }
      else baseline = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : latestUp;
    }
    armed = true; lastAction = performance.now();
    playView();
  }

  // ---------- play ----------
  let wordEl, wordBox, timeEl, barEl, countEl, flashEl;
  function playView() {
    phase = 'play';
    const left = h('button.hu-zone.hu-zone--pass', { type: 'button', 'aria-label': 'Pass', onclick: () => answer(false) }, h('span.hu-zone__tag.print', 'Pass'));
    const right = h('button.hu-zone.hu-zone--ok', { type: 'button', 'aria-label': 'Correct', onclick: () => answer(true) }, h('span.hu-zone__tag.print', 'Got it'));
    wordEl = h('div.hu-word.print');
    wordBox = h('div.hu-wordbox', wordEl);
    timeEl = h('div.hu-time.print');
    barEl = h('div.hu-bar__fill');
    countEl = h('div.hu-count.pill', '0 got');
    flashEl = h('div.hu-flash');
    const quit = ui.roundButton('close', async () => {
      if (await ui.confirm('End this round?', null, { yes: 'End round', danger: true })) finish(false);
    }, { label: 'End round', color: 'white' });
    quit.classList.add('hu-quit');
    overlay = h('div.hu-play',
      h('div.hu-zones', left, right),
      flashEl,
      h('div.hu-hud', quit, timeEl, countEl),
      h('div.hu-bar', barEl),
      wordBox,
      h('div.hu-hint', controls === 'tilt' ? 'Tilt down: got it. Tilt up: pass.' : 'Tap right: got it. Tap left: pass.'),
    );
    document.body.append(overlay);
    ro = new ResizeObserver(() => fitWord());
    ro.observe(wordBox);
    nextWord(false);
    endAt = performance.now() + roundSec * 1000;
    lastSecond = -1;
    tickLoop();
  }

  function nextWord(animate = true) {
    if (!queue.length) queue = shuffle(deck.words);
    current = queue.pop();
    wordEl.textContent = current;
    wordEl.style.fontSize = '';
    if (animate) wordEl.animate([{ transform: 'scale(.7) rotate(-3deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.6,.5,1)' });
    fitWord();
  }
  let current = '';

  // largest font size that fits the box, by binary search
  function fitWord() {
    if (!wordEl || !wordBox) return;
    const W = wordBox.clientWidth, H = wordBox.clientHeight;
    if (!W || !H) return;
    let lo = 14, hi = Math.min(180, H, W * 0.9);
    const fits = (px) => { wordEl.style.fontSize = `${px}px`; return wordEl.scrollWidth <= W + 1 && wordEl.scrollHeight <= H + 1; };
    if (fits(hi)) return;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    wordEl.style.fontSize = `${lo}px`;
  }

  function answer(got) {
    if (phase !== 'play') return;
    lastAction = performance.now();
    results.push({ word: current, got });
    countEl.textContent = `${results.filter((r) => r.got).length} got`;
    flashEl.className = `hu-flash ${got ? 'hu-flash--ok' : 'hu-flash--pass'}`;
    void flashEl.offsetWidth;
    flashEl.classList.add('hu-flash--go');
    if (got) { sound.play('correct', { volume: 0.9 }); haptic('success'); }
    else { sound.play('whoosh', { volume: 0.7 }); haptic('tap'); }
    nextWord();
  }

  function tickLoop() {
    if (!alive || phase !== 'play') return;
    const remain = Math.max(0, endAt - performance.now());
    const sec = Math.ceil(remain / 1000);
    timeEl.textContent = ui.fmtTime(sec);
    barEl.style.transform = `scaleX(${remain / (roundSec * 1000)})`;
    if (sec !== lastSecond) {
      lastSecond = sec;
      if (sec <= 10 && sec > 0) { overlay.classList.add('hu-play--low'); sound.play('tick', { volume: 0.6 }); }
    }
    if (remain <= 0) { finish(true); return; }
    raf = requestAnimationFrame(tickLoop);
  }

  function finish(timeUp) {
    if (phase !== 'play') return;
    phase = 'results';
    cancelAnimationFrame(raf);
    ro?.disconnect(); ro = null;
    unlockWake();
    if (timeUp) { sound.play('buzzer', { volume: 0.9 }); haptic('heavy'); }
    overlay?.remove(); overlay = null;
    resultsView();
  }

  function resultsView() {
    clear(body);
    const got = results.filter((r) => r.got).length;
    body.append(
      h('div.hu-res-top',
        ui.tape(`${got} correct`, { size: 'clamp(1.5rem, 8vw, 2.2rem)', rotate: -2 }),
        h('div.hu-res-sub', `${results.length} words seen, ${results.length - got} passed`)),
      h('div.hu-list', results.length
        ? results.map((r) => h('div.stk.hu-item', { class: r.got ? 'c-lime hu-item--got' : 'c-paper hu-item--pass', style: { '--r': '0deg' } },
          h('span.hu-item__mark.print', r.got ? '✓' : '✕'),
          h('span.hu-item__word', r.word)))
        : h('p.on-kraft', 'No words this round.')),
      ui.button('Play again', () => readyView(), { color: 'sun', size: 'xl', block: true }),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }),
    );
    if (got >= 8) ctx.celebrate({ count: 60 });
  }

  readyView();

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    ro?.disconnect();
    window.removeEventListener('deviceorientation', onOrient);
    document.removeEventListener('visibilitychange', onVisible);
    unlockWake();
    overlay?.remove();
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
