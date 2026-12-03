import { describe, expect, test } from 'vitest';
import { DexLookup, type RegulationData } from '../../data/dex';
import { setViolations } from '../../engine/legality';
import { parsePaste } from '../import-export/showdown';
import { tournamentMonToSet } from './tournamentSets';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-d.json';

const lookup = new DexLookup(
  dexJson as unknown as ConstructorParameters<typeof DexLookup>[0],
  regJson as unknown as RegulationData,
);
const ctx = lookup.legalityContext();

// Tatsugirinite (Reg M-D) is one stone for three formes, and Meowsticite two —
// the first stones whose @pkmn/dex megaStone map has more than one entry.
describe('multi-forme mega stones', () => {
  test.each([
    ['Tatsugiri-Curly-Mega', 'Tatsugirinite'],
    ['Tatsugiri-Droopy-Mega', 'Tatsugirinite'],
    ['Tatsugiri-Stretchy-Mega', 'Tatsugirinite'],
    ['Meowstic-M-Mega', 'Meowsticite'],
    ['Meowstic-F-Mega', 'Meowsticite'],
    ['Heatran-Mega', 'Heatranite'],
  ])('%s holds %s', (forme, stone) => {
    expect(lookup.stoneFor(forme)?.name).toBe(stone);
  });

  test.each([
    ['Tatsugiri', 'Tatsugiri-Curly-Mega'],
    ['Tatsugiri-Droopy', 'Tatsugiri-Droopy-Mega'],
    ['Tatsugiri-Stretchy', 'Tatsugiri-Stretchy-Mega'],
    ['Meowstic-F', 'Meowstic-F-Mega'],
  ])('tournament %s @ stone infers %s and is legal', (species, forme) => {
    const item = lookup.stoneFor(forme)!.name;
    const set = tournamentMonToSet(
      { species, item, ability: 'Special Order', moves: ['Draco Meteor'] },
      lookup,
    )!;
    expect(set.species).toBe(species);
    expect(set.megaStone).toBe(forme);
    expect(set.item).toBe(item);
    const codes = setViolations(set, ctx).map((v) => v.code);
    expect(codes).not.toContain('mega-not-allowed');
    expect(codes).not.toContain('mega-item');
  });

  test('a mega forme holding the wrong stone is still flagged', () => {
    const set = tournamentMonToSet({ species: 'Tatsugiri-Droopy-Mega', item: 'Leftovers' }, lookup)!;
    expect(set.megaStone).toBe('Tatsugiri-Droopy-Mega');
    expect(setViolations({ ...set, item: 'Leftovers' }, ctx).map((v) => v.code)).toContain(
      'mega-item',
    );
  });

  test('pastes naming the default forme resolve to the roster base', () => {
    const [t, m] = parsePaste(
      'Tatsugiri-Curly-Mega @ Tatsugirinite\nAbility: Special Order\n- Draco Meteor\n\n' +
        'Meowstic-M-Mega @ Meowsticite\nAbility: Trace\n- Psychic',
    );
    expect([t.species, t.megaStone]).toEqual(['Tatsugiri', 'Tatsugiri-Curly-Mega']);
    expect([m.species, m.megaStone]).toEqual(['Meowstic', 'Meowstic-M-Mega']);
  });
});
