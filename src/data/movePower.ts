/**
 * Rough power for RANKING moves before the real calc runs. Raw `basePower` is
 * per hit for multi-hit moves and 0 for moves whose power is computed in
 * battle (Low Kick, Gyro Ball…), so filtering or sorting on it hides them.
 */
import type { DexMove } from './dex';

/** Damaging moves with 0 listed base power, at a typical-to-good value. */
const VARIABLE_POWER: Record<string, number> = {
  lowkick: 100, grassknot: 100, heavyslam: 100, heatcrash: 100,
  gyroball: 100, electroball: 80, hardpress: 100, crushgrip: 120,
  superfang: 80, seismictoss: 60, nightshade: 60, finalgambit: 100,
  fling: 30, flail: 20, reversal: 20,
};

/** 0 = a status move, or one with no meaningful direct damage (Counter, OHKO moves…). */
export function nominalPower(m: DexMove): number {
  if (m.category === 'Status') return 0;
  if (m.id === 'tripleaxel') return 120; // 20 + 40 + 60
  const bp = m.basePower || (VARIABLE_POWER[m.id] ?? 0);
  const hits = Array.isArray(m.multihit) ? m.multihit[0] + 1 : (m.multihit ?? 1);
  return bp * hits;
}
