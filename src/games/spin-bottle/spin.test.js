import { describe, it, expect } from 'vitest';
import { TAU, KY, norm, wrapPi, slotAngle, pickIndex, stepSpin, crossings, flickVelocity, launchSpeed, buttonSpeed, ringLayout, FRICTION, MIN_SPIN, MAX_SPIN } from './spin.js';

describe('pickIndex', () => {
  for (let n = 2; n <= 12; n++) {
    it(`n=${n}: pointing exactly at each sticker picks it`, () => {
      for (let i = 0; i < n; i++) expect(pickIndex(slotAngle(i, n), n)).toBe(i);
    });
    it(`n=${n}: anywhere within half a sector picks the nearest`, () => {
      const sector = TAU / n;
      for (let i = 0; i < n; i++) {
        for (const off of [-0.49, -0.25, 0.25, 0.49]) expect(pickIndex(slotAngle(i, n) + off * sector, n)).toBe(i);
      }
    });
    it(`n=${n}: handles negative and many-turn angles, wraps at the top`, () => {
      const sector = TAU / n;
      expect(pickIndex(-0.1 * sector, n)).toBe(0);
      expect(pickIndex(TAU - 0.1 * sector, n)).toBe(0);
      expect(pickIndex(100 * TAU + slotAngle(1, n), n)).toBe(1 % n);
      expect(pickIndex(-3 * TAU + slotAngle(n - 1, n), n)).toBe(n - 1);
    });
    it(`n=${n}: every index is reachable and the result stays in range`, () => {
      const seen = new Set();
      for (let k = 0; k < 2000; k++) {
        const r = pickIndex((k / 2000) * TAU * 7 - 5, n);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThan(n);
        seen.add(r);
      }
      expect(seen.size).toBe(n);
    });
  }
});

describe('angles', () => {
  it('norm and wrapPi', () => {
    expect(norm(-0.5)).toBeCloseTo(TAU - 0.5);
    expect(wrapPi(TAU + 0.2)).toBeCloseTo(0.2);
    expect(wrapPi(-TAU - 0.2)).toBeCloseTo(-0.2);
    expect(wrapPi(3.5)).toBeCloseTo(3.5 - TAU);
  });
  it('crossings counts sector boundaries', () => {
    const n = 4, sector = TAU / n;
    expect(crossings(0, 0.4 * sector, n)).toBe(0);
    expect(crossings(0.4 * sector, 0.6 * sector, n)).toBe(1);
    expect(crossings(0, 3 * sector, n)).toBe(3);
    expect(crossings(3 * sector, 0, n)).toBe(3);
  });
});

describe('physics', () => {
  it('exponential friction: total travel is omega/k regardless of step size', () => {
    for (const dt of [1 / 240, 1 / 60, 1 / 10, 0.5]) {
      let w = 30, a = 0;
      for (let t = 0; t < 30; t += dt) { const s = stepSpin(w, dt); a += s.dAngle; w = s.omega; }
      expect(a).toBeCloseTo(30 / FRICTION, 3);
    }
  });
  it('one huge step equals many small steps', () => {
    const one = stepSpin(25, 3);
    let w = 25, a = 0;
    for (let i = 0; i < 300; i++) { const s = stepSpin(w, 0.01); a += s.dAngle; w = s.omega; }
    expect(one.dAngle).toBeCloseTo(a, 6);
    expect(one.omega).toBeCloseTo(w, 6);
  });
});

describe('flick', () => {
  it('measures angular velocity from recent samples', () => {
    const s = [{ t: 0, a: 0 }, { t: 50, a: 0.5 }, { t: 100, a: 1 }];
    expect(flickVelocity(s, 105)).toBeCloseTo(10, 5);
    expect(flickVelocity(s.map((x) => ({ t: x.t, a: -x.a })), 105)).toBeCloseTo(-10, 5);
  });
  it('is zero when the finger rested before release, or with too few samples', () => {
    expect(flickVelocity([{ t: 0, a: 0 }, { t: 100, a: 1 }], 400)).toBe(0);
    expect(flickVelocity([{ t: 0, a: 0 }], 10)).toBe(0);
    expect(flickVelocity([], 10)).toBe(0);
  });
  it('ignores samples older than the window', () => {
    const s = [{ t: 0, a: 0 }, { t: 300, a: 5 }, { t: 350, a: 5.5 }];
    expect(flickVelocity(s, 355)).toBeCloseTo(10, 5);
  });
  it('launch speeds are clamped and keep direction', () => {
    expect(launchSpeed(6, 0)).toBe(MIN_SPIN);
    expect(launchSpeed(-6, 0.5)).toBe(-MIN_SPIN);
    expect(launchSpeed(500, 0.9)).toBe(MAX_SPIN);
    for (let i = 0; i < 20; i++) {
      const v = Math.abs(buttonSpeed(Math.random(), Math.random()));
      expect(v).toBeGreaterThanOrEqual(22);
      expect(v).toBeLessThanOrEqual(38);
    }
  });
});

describe('ringLayout', () => {
  const sizes = [[288, 280], [288, 330], [320, 400], [398, 700], [360, 520]];
  for (const [W, H] of sizes) {
    for (let n = 2; n <= 12; n++) {
      it(`${W}x${H} n=${n}: nothing clipped, nothing overlapping`, () => {
        const L = ringLayout(W, H, n);
        expect(L.slots).toHaveLength(n);
        for (const s of L.slots) {
          expect(s.x - L.boxW / 2).toBeGreaterThanOrEqual(-W / 2);
          expect(s.x + L.boxW / 2).toBeLessThanOrEqual(W / 2);
          expect(s.y - L.boxH / 2).toBeGreaterThanOrEqual(-H / 2);
          expect(s.y + L.boxH / 2).toBeLessThanOrEqual(H / 2);
        }
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const dx = Math.abs(L.slots[i].x - L.slots[j].x), dy = Math.abs(L.slots[i].y - L.slots[j].y);
            expect(dx >= L.boxW || dy >= L.boxH).toBe(true);
          }
        }
        expect(L.boxW * 0.4).toBeGreaterThanOrEqual(12); // initials stay at least 12px
        expect(L.ppu).toBeGreaterThan(0);
        expect(L.ry).toBeCloseTo(L.rx * KY);
      });
    }
  }
});
