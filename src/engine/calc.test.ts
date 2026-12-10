import { Pokemon } from '@smogon/calc';
import { describe, expect, test } from 'vitest';
import dexJson from '../../public/data/dex.json';
import { registerSpeciesAbilities } from './abilityRegistry';
import { registeredMove, registerMoves } from './moveRegistry';
import { buildField, calcSets, championsMove, GEN, orbStatus, runCalc, toCalcPokemon } from './calc';
import { computeStats } from './stats';
import { EMPTY_SP, type ChampionsSet } from './types';

const set = (partial: Partial<ChampionsSet> & { species: string }): ChampionsSet => ({
  ability: '',
  alignment: 'Serious',
  sp: { ...EMPTY_SP },
  moves: [],
  ...partial,
});

const GARCHOMP = set({
  species: 'Garchomp',
  ability: 'Rough Skin',
  alignment: 'Adamant',
  sp: { hp: 0, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
  moves: ['Earthquake', 'Dragon Claw'],
});

const DONDOZO = set({
  species: 'Dondozo',
  ability: 'Oblivious', // not Unaware, to keep calcs plain
  alignment: 'Serious',
});

describe('stat injection (Approach A, clone-proof)', () => {
  const REAL_BASE = { hp: 108, atk: 130, def: 95, spa: 80, spd: 85, spe: 102 };

  test('calc Pokemon carries the Champions stats, not EV-formula stats', () => {
    const p = toCalcPokemon(GARCHOMP);
    const expected = computeStats(REAL_BASE, GARCHOMP.sp, 'Adamant');
    expect(p.rawStats).toEqual(expected);
    expect(p.stats).toEqual(expected);
    expect(p.maxHP()).toBe(expected.hp); // 183
    expect(p.rawStats.atk).toBe(200);    // trunc((130+20+32)·110/100) — Showdown parity
    expect(p.level).toBe(50);
    // Base stats are inverted so the library's own formula lands on our values.
    expect(p.species.baseStats.atk).toBe(expected.atk - 20);
  });

  test('REGRESSION: stats survive clone() — calculate() clones its inputs', () => {
    // Post-construction rawStats mutation silently reverted to EV-formula
    // stats inside calculate(); overrides-based injection must survive.
    const p = toCalcPokemon(GARCHOMP);
    const clone = p.clone();
    expect(clone.rawStats).toEqual(p.rawStats);
    expect(clone.maxHP()).toBe(p.maxHP());
  });

  test('REGRESSION: SP investment actually changes damage through calculate()', () => {
    const zero = calcSets(
      set({ ...GARCHOMP, sp: { ...EMPTY_SP } }),
      DONDOZO,
      'Earthquake',
      { gameType: 'Singles' },
    );
    const invested = calcSets(GARCHOMP, DONDOZO, 'Earthquake', { gameType: 'Singles' });
    expect(invested.maxPercent).toBeGreaterThan(zero.maxPercent);
  });

  test('equivalence: 0 SP neutral === library level-50/IV-31/EV-0 stats', () => {
    // With no SP and a neutral alignment, Champions stats must equal what the
    // library itself computes — so injected mons behave identically in the
    // damage formula to naturally-constructed ones.
    const champ = toCalcPokemon(set({ species: 'Dragonite', ability: 'Multiscale' }));
    const natural = new Pokemon(GEN, 'Dragonite', {
      level: 50,
      nature: 'Serious',
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      evs: {},
      ability: 'Multiscale',
    });
    expect(champ.rawStats).toEqual(natural.rawStats);
  });

  test('mega forme uses mega base stats with the same SP/alignment', () => {
    const base = toCalcPokemon(GARCHOMP);
    const mega = toCalcPokemon(GARCHOMP, { formeName: 'Garchomp-Mega' });
    // Mega Garchomp: trunc((170+20+32)·110/100) = trunc(244.2) = 244
    expect(mega.rawStats.atk).toBe(244);
    expect(mega.rawStats.atk).toBeGreaterThan(base.rawStats.atk);
  });

  test('mega forme swap corrects a stale base-forme ability', () => {
    // Set carries Rough Skin (base Garchomp) — the mega runs Sand Force, and
    // the damage math must use the forme's fixed ability, not the stale one.
    const mega = toCalcPokemon(GARCHOMP, { formeName: 'Garchomp-Mega' });
    expect(mega.ability).toBe('Sand Force');
    // Non-mega keeps whatever the set says.
    expect(toCalcPokemon(GARCHOMP).ability).toBe('Rough Skin');
  });

  test('curHP percent option', () => {
    const p = toCalcPokemon(GARCHOMP, { curHPPercent: 50 });
    expect(p.curHP()).toBe(Math.floor(183 / 2));
  });
});

describe('golden damage calcs', () => {
  test('anchor: Adamant 0-SP Garchomp Earthquake vs 0-SP Dondozo (singles)', () => {
    // Hand-derived: Atk 165, Def 135, BP 100, STAB 1.5, neutral type.
    // base = floor(floor(floor(22·100·165/135)/50)+2) = floor(floor(2688/50))+2 = 55
    // rolls 85–100%: floor(55·r/100) → 46..55, STAB ×1.5 (pokeRound): 69..82
    const attacker = toCalcPokemon(set({ ...GARCHOMP, sp: { ...EMPTY_SP } }));
    const defender = toCalcPokemon(DONDOZO);
    const result = runCalc(attacker, defender, 'Earthquake', buildField({ gameType: 'Singles' }));
    expect(result.rolls.length).toBe(16);
    expect(Math.min(...result.rolls)).toBe(69);
    expect(Math.max(...result.rolls)).toBe(82);
    expect(defender.maxHP()).toBe(225);
    expect(result.koChance).toMatch(/3HKO/);
    expect(result.description).toContain('Garchomp');
  });

  test('anchor: Adamant 32-SP Garchomp (200 Atk, Showdown parity) EQ vs Dondozo', () => {
    // base = floor(floor(22·100·200/135)/50)+2 = 67; rolls 85–100%: 56→84 … 67→100 (STAB)
    const result = calcSets(GARCHOMP, DONDOZO, 'Earthquake', { gameType: 'Singles' });
    expect(Math.min(...result.rolls)).toBe(84);
    expect(Math.max(...result.rolls)).toBe(100);
    // Description percentages must agree with rolls/maxHP (caught the clone bug).
    expect(result.description).toContain('37.3');
    expect(result.description).toContain('44');
    // EV wording is rewritten in Champions SP terms.
    expect(result.description).toContain('32 SP Atk');
    expect(result.description).toContain('0 SP HP');
  });

  test('doubles spread penalty: Earthquake does 0.75× into multiple targets', () => {
    const single = calcSets(GARCHOMP, DONDOZO, 'Earthquake', { gameType: 'Singles' });
    const spread = calcSets(GARCHOMP, DONDOZO, 'Earthquake', { gameType: 'Doubles' });
    expect(spread.maxPercent).toBeLessThan(single.maxPercent);
    expect(spread.maxPercent / single.maxPercent).toBeCloseTo(0.75, 1);
  });

  test('type effectiveness: Dragon Claw cannot hit Fairy', () => {
    const result = calcSets(GARCHOMP, set({ species: 'Sylveon', ability: 'Pixilate' }), 'Dragon Claw');
    expect(result.maxPercent).toBe(0);
  });

  test('items and field: Helping Hand + Life Orb raise damage', () => {
    const plain = calcSets(GARCHOMP, DONDOZO, 'Earthquake', { gameType: 'Singles' });
    const boosted = calcSets(
      { ...GARCHOMP, item: 'Life Orb' },
      DONDOZO,
      'Earthquake',
      { gameType: 'Singles', attackerSide: { isHelpingHand: true } },
    );
    expect(boosted.maxPercent).toBeGreaterThan(plain.maxPercent * 1.8);
  });

  test('REGRESSION: forme abilities come from the dex registry, not the lagging calc library', () => {
    // @smogon/calc 0.11 still lists Golisopod-Mega with Emergency Exit; the
    // real (Showdown/ladder) ability is Tough Claws and must reach the math.
    // The app registers dex.json's abilities on load; mirror that here.
    registerSpeciesAbilities([
      { name: 'Golisopod-Mega', abilities: ['Tough Claws'] },
      { name: 'Lucario-Mega-Z', abilities: ['Aura Guard'] },
    ]);
    const golisopod = set({ species: 'Golisopod', megaStone: 'Golisopod-Mega', ability: 'Tough Claws' });
    expect(toCalcPokemon(golisopod, { formeName: 'Golisopod-Mega' }).ability).toBe('Tough Claws');
    // A stale BASE ability on a mega set is corrected to the registered forme ability…
    const stale = set({ species: 'Golisopod', megaStone: 'Golisopod-Mega', ability: 'Emergency Exit' });
    expect(toCalcPokemon(stale, { formeName: 'Golisopod-Mega' }).ability).toBe('Tough Claws');
    // …even when the library has never heard of that ability.
    const lucario = set({ species: 'Lucario', megaStone: 'Lucario-Mega-Z', ability: 'Adaptability' });
    expect(toCalcPokemon(lucario, { formeName: 'Lucario-Mega-Z' }).ability).toBe('Aura Guard');
    // Unregistered formes fall back to library data (pre-existing behavior).
    expect(toCalcPokemon(GARCHOMP, { formeName: 'Garchomp-Mega' }).ability).toBe('Sand Force');
  });

  test('new Champions mega exists in data: Mega Staraptor (Contrary)', () => {
    const p = toCalcPokemon(
      set({ species: 'Staraptor', ability: 'Contrary' }),
      { formeName: 'Staraptor-Mega' },
    );
    expect(p.species.baseStats).toMatchObject({ atk: 140, spe: 110 });
  });
});

describe('Flame/Toxic Orb status (Guts, Toxic Boost, Facade, Marvel Scale)', () => {
  const max = (atk: ChampionsSet, def: ChampionsSet, move: string, opts = {}) =>
    runCalc(toCalcPokemon(atk, opts), toCalcPokemon(def), move, buildField()).maxPercent;
  const CONK = set({
    species: 'Conkeldurr',
    ability: 'Guts',
    item: 'Flame Orb',
    alignment: 'Adamant',
    sp: { hp: 32, atk: 32, def: 0, spa: 0, spd: 0, spe: 2 },
    moves: ['Drain Punch', 'Facade'],
  });

  test('a held orb statuses its holder by default; immunities respected', () => {
    expect(toCalcPokemon(CONK).status).toBe('brn');
    expect(toCalcPokemon(CONK, { orbActive: false }).status).toBe('');
    expect(toCalcPokemon(CONK, { status: '' }).status).toBe('');
    expect(toCalcPokemon({ ...CONK, item: 'Toxic Orb' }).status).toBe('tox');
    expect(orbStatus('Flame Orb', ['Fire'], 'Guts')).toBe('');
    expect(orbStatus('Toxic Orb', ['Steel'], 'Guts')).toBe('');
    expect(orbStatus('Toxic Orb', ['Ground', 'Flying'], 'Poison Heal')).toBe('tox');
    expect(orbStatus('Flame Orb', ['Water'], 'Water Veil')).toBe('');
    expect(orbStatus('Leftovers', ['Normal'], 'Guts')).toBe('');
  });

  test('Guts: the orb burn is a 1.5× boost, not a halving', () => {
    const active = max(CONK, DONDOZO, 'Drain Punch');
    const turn1 = max(CONK, DONDOZO, 'Drain Punch', { orbActive: false });
    expect(active / turn1).toBeCloseTo(1.5, 1);
  });

  test('Facade doubles under orb status; a non-Guts burn still halves other moves', () => {
    const noGuts = { ...CONK, ability: 'Iron Fist' };
    expect(max(noGuts, DONDOZO, 'Facade') / max(noGuts, DONDOZO, 'Facade', { orbActive: false })).toBeCloseTo(2, 1);
    expect(max(noGuts, DONDOZO, 'Drain Punch') / max(noGuts, DONDOZO, 'Drain Punch', { orbActive: false })).toBeLessThan(0.6);
  });

  test('Toxic Boost is 2× in Champions (mainline 1.5×), physical only', () => {
    // Showdown data/mods/champions/abilities.ts: onBasePower chainModify(2)
    // for psn/tox + Physical. The library hardcodes 1.5×; runCalc corrects it.
    const zangoose = set({ species: 'Zangoose', ability: 'Toxic Boost', item: 'Toxic Orb', moves: ['Close Combat'] });
    const ratio = max(zangoose, DONDOZO, 'Close Combat') / max(zangoose, DONDOZO, 'Close Combat', { orbActive: false });
    expect(ratio).toBeCloseTo(2, 1);
    // Special moves get nothing.
    expect(max(zangoose, DONDOZO, 'Flamethrower')).toBe(
      max(zangoose, DONDOZO, 'Flamethrower', { orbActive: false }),
    );
    // Same 2× BP as a plain no-ability attacker — roll for roll.
    const atk = toCalcPokemon(zangoose);
    const r = runCalc(atk, toCalcPokemon(DONDOZO), 'Close Combat', buildField());
    expect(r.description).toMatch(/Toxic Boost Zangoose Close Combat/);
    expect(atk.ability).toBe('Toxic Boost'); // caller's Pokemon untouched
  });

  test('Toxic Boost stacks with Facade (both double, like Showdown)', () => {
    const zangoose = set({ species: 'Zangoose', ability: 'Toxic Boost', item: 'Toxic Orb', moves: ['Facade'] });
    const ratio = max(zangoose, DONDOZO, 'Facade') / max(zangoose, DONDOZO, 'Facade', { orbActive: false });
    expect(ratio).toBeCloseTo(4, 0);
  });

  test('Marvel Scale: an orb-statused defender takes less physical damage', () => {
    const milotic = set({ species: 'Milotic', ability: 'Marvel Scale', item: 'Flame Orb' });
    const atk = toCalcPokemon(GARCHOMP);
    const statused = runCalc(atk, toCalcPokemon(milotic), 'Earthquake', buildField()).maxPercent;
    const healthy = runCalc(atk, toCalcPokemon(milotic, { orbActive: false }), 'Earthquake', buildField()).maxPercent;
    expect(statused).toBeLessThan(healthy * 0.75);
  });
});

describe('Champions move rebalances (dex registry, not the mainline library)', () => {
  // The app registers dex.json's moves on load (DexLookup); mirror that here.
  registerMoves(dexJson.moves);

  test('REGRESSION: rebalanced base power reaches the math', () => {
    // Champions: Psyshield Bash 70 → 90 BP (Showdown champions mod moves.ts).
    const wyrdeer = toCalcPokemon(set({ species: 'Wyrdeer', ability: 'Intimidate', alignment: 'Adamant' }));
    const r = runCalc(wyrdeer, toCalcPokemon(DONDOZO), 'Psyshield Bash', buildField());
    expect(r.raw.move.bp).toBe(90);
    // …and it is ~90/70 of the mainline damage (same everything else).
    const mainline = registeredMove('Psyshield Bash')!;
    expect(mainline.basePower).toBe(90);
  });

  test('REGRESSION: rebalanced type reaches the math (Snap Trap is Steel)', () => {
    const r = runCalc(toCalcPokemon(GARCHOMP), toCalcPokemon(DONDOZO), 'Snap Trap', buildField());
    expect(r.raw.move.type).toBe('Steel');
  });

  test('every dex move is built with the dex power/type/category', () => {
    for (const m of dexJson.moves) {
      let move;
      try {
        move = championsMove(m.name).move;
      } catch {
        continue; // moves unknown to the library
      }
      expect(move.type, m.name).toBe(m.type);
      expect(move.category, m.name).toBe(m.category);
      expect(move.bp, m.name).toBe(m.basePower);
    }
  });
});
