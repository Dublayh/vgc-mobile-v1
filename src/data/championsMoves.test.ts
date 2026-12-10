/**
 * The dex bundle must only carry moves that exist in Champions: build-dex
 * applies Showdown's champions mod moves.ts verdicts ("Past" = removed).
 * No Terastallization in Champions → no Tera Blast / Tera Starstorm anywhere.
 */
import { describe, expect, it } from 'vitest';
import dexJson from '../../public/data/dex.json';

const REMOVED = ['terablast', 'terastarstorm', 'doomdesire', 'fleurcannon', 'chloroblast'];

describe('dex bundle move pool', () => {
  it('drops moves Champions removed', () => {
    const ids = new Set(dexJson.moves.map((m) => m.id));
    for (const id of REMOVED) expect(ids.has(id), id).toBe(false);
  });

  it('no species learns a removed move', () => {
    for (const s of dexJson.species) {
      for (const id of REMOVED) expect(s.learnset.includes(id), `${s.name} learns ${id}`).toBe(false);
    }
  });
});
