// Vibration works on Android browsers. iOS Safari has no vibration API, so this is a silent no-op there.
import { settings } from './store.js';

const PATTERNS = {
  tap: 8,
  select: 14,
  success: [18, 40, 28],
  fail: [60, 40, 60],
  heavy: 45,
  boom: [120, 60, 200],
  tick: 6,
};

export function haptic(kind = 'tap') {
  if (!settings().haptics) return;
  try { navigator.vibrate?.(PATTERNS[kind] ?? kind); } catch { /* ignore */ }
}
