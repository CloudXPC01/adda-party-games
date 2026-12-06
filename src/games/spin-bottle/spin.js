// Pure maths for Spin the Bottle: angles, friction, flick velocity, ring layout. No DOM.
// Angle convention: radians, 0 = pointing straight up on screen, increasing clockwise.
export const TAU = Math.PI * 2;
export const TILT = (18 * Math.PI) / 180; // camera tilt from straight-down
export const KY = Math.cos(TILT); // vertical squash of the board plane on screen

export const FRICTION = 1.2; // 1/s, exponential decay of angular speed
export const STOP_OMEGA = 0.06; // rad/s: below this the bottle is at rest
export const MIN_FLICK = 5; // rad/s: slower swipes are just a nudge
export const MIN_SPIN = 15;
export const MAX_SPIN = 40;

export const norm = (a) => ((a % TAU) + TAU) % TAU;
/** Smallest signed difference, in [-PI, PI). */
export const wrapPi = (d) => norm(d + Math.PI) - Math.PI;
/** Angle at which player i of n sits (clockwise from the top). */
export const slotAngle = (i, n) => (i * TAU) / n;

/** Which player does the neck point at: the nearest slot. Always an integer in [0, n). */
export function pickIndex(angle, n) {
  const sector = TAU / n;
  return Math.floor(norm(angle) / sector + 0.5) % n;
}

/** Exact exponential-friction step for any dt (so a slept tab cannot break it). */
export function stepSpin(omega, dt, k = FRICTION) {
  const decay = Math.exp(-k * dt);
  return { dAngle: (omega * (1 - decay)) / k, omega: omega * decay };
}

/** How many sector boundaries (halfway between two names) were crossed going oldA -> newA. */
export function crossings(oldA, newA, n) {
  const sector = TAU / n;
  return Math.abs(Math.floor(newA / sector + 0.5) - Math.floor(oldA / sector + 0.5));
}

/** Angular velocity (rad/s) of a swipe from {t (ms), a (unwrapped rad)} samples; 0 if the finger rested before release. */
export function flickVelocity(samples, nowMs, windowMs = 110, staleMs = 90) {
  if (!samples || samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (nowMs - last.t > staleMs) return 0;
  let first = last;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t > windowMs) break;
    first = samples[i];
  }
  const dt = last.t - first.t;
  if (dt < 8) return 0;
  return ((last.a - first.a) / dt) * 1000;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** Launch speed from a flick; rnd in [0,1) jitters it so a swipe is never exactly repeatable. */
export function launchSpeed(flickOmega, rnd) {
  const sign = flickOmega < 0 ? -1 : 1;
  return sign * clamp(Math.abs(flickOmega) * (0.9 + 0.25 * rnd), MIN_SPIN, MAX_SPIN);
}
/** Launch speed for the Spin button from two random numbers in [0,1). */
export function buttonSpeed(r1, r2) {
  return (r1 < 0.5 ? -1 : 1) * (22 + r2 * 16);
}

/**
 * Where the n name stickers go in a W x H arena (centre = bottle). Few players get name pills,
 * many get initials circles. Returns pixel offsets from the arena centre, the box size and the
 * bottle scale (ppu = pixels per 3D unit; the bottle half length is 0.75 units).
 */
export function ringLayout(W, H, n, ky = KY) {
  const pad = 4;
  const pill = n <= 5;
  let boxW, boxH, rx;
  if (pill) {
    boxW = Math.min(96, Math.floor(W * 0.33));
    boxH = 46;
    rx = Math.min(W / 2 - boxW / 2 - pad, (H / 2 - boxH / 2 - pad) / ky);
  } else {
    let s = 46;
    for (let k = 0; k < 3; k++) {
      rx = Math.min(W / 2 - s / 2 - pad, (H / 2 - s / 2 - pad) / ky);
      // boxes are axis-aligned squares: neighbours must clear each other in x or in y
      let sep = Infinity;
      for (let i = 0; i < n; i++) {
        const a1 = slotAngle(i, n), a2 = slotAngle(i + 1, n);
        sep = Math.min(sep, Math.max(Math.abs(rx * (Math.sin(a1) - Math.sin(a2))), Math.abs(rx * ky * (Math.cos(a1) - Math.cos(a2)))));
      }
      s = Math.max(30, Math.min(46, Math.floor(sep) - 2));
    }
    boxW = boxH = s;
    rx = Math.min(W / 2 - s / 2 - pad, (H / 2 - s / 2 - pad) / ky);
  }
  rx = Math.max(rx, 40);
  const ry = rx * ky;
  const slots = [];
  let reach = Infinity;
  for (let i = 0; i < n; i++) {
    const a = slotAngle(i, n);
    const x = rx * Math.sin(a), y = -ry * Math.cos(a);
    slots.push({ x, y, a });
    const d = Math.hypot(x, y) || 1;
    const boxRad = (boxW / 2) * Math.abs(x / d) + (boxH / 2) * Math.abs(y / d);
    reach = Math.min(reach, d - boxRad);
  }
  const ppu = clamp((reach - 8) / 0.75, 40, 200);
  return { pill, boxW, boxH, rx, ry, slots, ppu };
}
