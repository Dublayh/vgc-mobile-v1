/**
 * Compares our damage engine with Pokémon Showdown's real simulator (its
 * `champions` mod) on random legal matchups.
 *
 *   git clone --depth 1 https://github.com/smogon/pokemon-showdown <dir>
 *   (cd <dir> && npm install --ignore-scripts && node build)
 *   PS_DIR=<dir> npx tsx scripts/verify-damage.ts --fuzz 30 [seed]   # seconds; prints mismatches
 *   PS_DIR=<dir> npx tsx scripts/verify-damage.ts --write            # rebuild the test fixture
 *
 * Rebuild the fixture after REFRESH_MODS changes any move, ability or stat:
 * its numbers come from Showdown, never from us, so the test stays independent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { DexLookup, type DexSpecies } from '../src/data/dex';
import { formeSet } from '../src/data/formes';
import { runCase, type DamageCase } from '../src/engine/fixtures/damageCase';
import type { ChampionsSet, SPSpread } from '../src/engine/types';

if (!process.env.PS_DIR) throw new Error('Set PS_DIR to a built pokemon-showdown checkout (see the header).');
/* eslint-disable @typescript-eslint/no-explicit-any -- the simulator is untyped here and we stub its RNG */
const { Battle, Dex } = createRequire(import.meta.url)(join(resolve(process.env.PS_DIR), 'dist/sim')) as any;
const champions = Dex.mod('champions');

const ROOT = join(import.meta.dirname, '..');
const json = (p: string) => JSON.parse(readFileSync(join(ROOT, 'public/data', p), 'utf8'));
const lookup = new DexLookup(json('dex.json'), json(`regulations/${json('meta.json').currentRegulation}.json`));

let seed = 1;
/** mulberry32 — seeded, so any run can be repeated. */
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];

/** Results that hinge on battle history or the opponent's choice, not on the matchup. */
const SKIP_MOVES = new Set([
  'snore', 'lastresort', 'belch', 'futuresight', 'sheercold', 'fissure', 'guillotine', 'horndrill', 'counter',
  'mirrorcoat', 'metalburst', 'comeuppance', 'beatup', 'upperhand', 'focuspunch', 'spitup',
]);
/** Copy the opponent on entry. */
const SKIP_ABILITIES = new Set(['Trace', 'Imposter']);

const pool = lookup.species.filter((s) => !s.abilities.some((a) => SKIP_ABILITIES.has(a)));
const byAbility = new Map<string, DexSpecies[]>();
const byMove = new Map<string, DexSpecies[]>();
const add = (m: Map<string, DexSpecies[]>, k: string, s: DexSpecies) => m.set(k, [...(m.get(k) ?? []), s]);
for (const s of pool) {
  for (const a of s.abilities) add(byAbility, a, s);
  for (const id of s.learnset) {
    if (lookup.getMove(id)!.category !== 'Status' && !SKIP_MOVES.has(id)) add(byMove, id, s);
  }
}
const items = lookup.items.filter((i) => lookup.stoneFormes(i).length === 0).map((i) => i.name);

interface Want { move?: string; attackerAbility?: string; defenderAbility?: string; attackerItem?: string; defenderItem?: string; weather?: DamageCase['weather']; terrain?: DamageCase['terrain']; gameType?: DamageCase['gameType'] }

function randomCase(want: Want): DamageCase | null {
  const mega = (s: DexSpecies) => !!s.baseSpecies;
  const from = (list: DexSpecies[], item?: string) => {
    const ok = item ? list.filter((s) => !mega(s)) : list;
    return ok.length ? pick(ok) : null;
  };
  const a = from(
    pool.filter((s) =>
      (!want.move || s.learnset.includes(want.move)) && (!want.attackerAbility || s.abilities.includes(want.attackerAbility))),
    want.attackerItem,
  );
  const d = from(want.defenderAbility ? byAbility.get(want.defenderAbility)! : pool, want.defenderItem);
  if (!a || !d) return null;
  const move = want.move ?? pick(a.learnset.filter((m) => byMove.has(m)).concat(''));
  if (!move) return null;
  const build = (s: DexSpecies, ability?: string, item?: string): ChampionsSet => {
    const held = mega(s) ? lookup.stoneFor(s.name)?.name : (item ?? (rnd() < 0.4 ? pick(items) : undefined));
    return formeSet(s, lookup, {
      ability: ability ?? pick(s.abilities),
      alignment: pick(['Adamant', 'Modest', 'Serious', 'Bold', 'Careful'] as const),
      sp: { hp: pick([0, 2, 32]), atk: pick([0, 32]), def: pick([0, 20]), spa: pick([0, 32]), spd: pick([0, 17]), spe: pick([0, 32]) },
      ...(held ? { item: held } : {}),
    });
  };
  const stage = () => (rnd() < 0.15 ? pick([-2, -1, 1, 2]) : 0);
  const boosts = { atk: stage(), spa: stage() };
  const defBoosts = { def: stage(), spd: stage() };
  const attacker = build(a, want.attackerAbility, want.attackerItem);
  // The simulator drops a fainting user's Unaware mid-move; we don't copy that quirk.
  if (attacker.ability === 'Unaware' && lookup.getMove(move)!.drawback === 'self-KO') return null;
  return {
    attacker,
    defender: build(d, want.defenderAbility, want.defenderItem),
    move: lookup.getMove(move)!.name,
    gameType: want.gameType ?? pick(['Doubles', 'Singles'] as const),
    ...(rnd() < 0.3 ? { weather: pick(['Sun', 'Rain', 'Sand', 'Snow'] as const) } : {}),
    ...(rnd() < 0.2 ? { terrain: pick(['Electric', 'Grassy', 'Psychic'] as const) } : {}),
    ...(boosts.atk || boosts.spa ? { attackerBoosts: boosts } : {}),
    ...(defBoosts.def || defBoosts.spd ? { defenderBoosts: defBoosts } : {}),
    ...(rnd() < 0.15 ? { crit: true } : {}),
    ...(rnd() < 0.1 ? { helpingHand: true } : {}),
    ...(rnd() < 0.15 ? { screen: pick(['Reflect', 'Light Screen', 'Aurora Veil'] as const) } : {}),
    ...(want.weather ? { weather: want.weather } : {}),
    ...(want.terrain ? { terrain: want.terrain } : {}),
  };
}

const WEATHER_ID: Record<string, string> = { Sun: 'sunnyday', Rain: 'raindance', Sand: 'sandstorm', Snow: 'snowscape' };
const TERRAIN_ID: Record<string, string> = { Electric: 'electricterrain', Grassy: 'grassyterrain', Psychic: 'psychicterrain' };
const ORBS: Record<string, string> = { 'Flame Orb': 'brn', 'Toxic Orb': 'tox' };

/** Total damage in the real simulator at one roll (0 = max … 15 = min). */
function simulate(c: DamageCase, roll: number, hits: number): { damage: number; maxHP: number } {
  const mon = (s: ChampionsSet, moves: string[]) => ({
    name: 'x', species: s.megaStone ?? s.species, ability: s.ability, item: s.item ?? '', moves, nature: s.alignment, level: 50,
    evs: { ...s.sp } satisfies SPSpread, ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
  });
  const bystander = { ...mon({ species: 'Snorlax', ability: 'No Ability', alignment: 'Serious', sp: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, moves: [] }, ['splash']) };
  const doubles = c.gameType === 'Doubles';
  const team = (m: object) => (doubles ? [m, bystander] : [m]);
  const b = new Battle({
    formatid: doubles ? 'gen9championsdoublescustomgame' : 'gen9championscustomgame',
    seed: [1, 2, 3, 4],
    p1: { name: 'a', team: team(mon(c.attacker, [c.move])) },
    p2: { name: 'b', team: team(mon(c.defender, ['splash'])) },
  });
  if (b.requestState === 'teampreview') b.makeChoices();
  const [A] = b.p1.active;
  const [D] = b.p2.active;
  const move = champions.moves.get(c.move);

  // Undo switch-in effects (Intimidate, Drought…): the case states the field itself.
  b.field.clearWeather();
  b.field.clearTerrain();
  if (D.ability === 'disguise') D.ability = 'noability';
  for (const p of [A, D]) {
    for (const k in p.boosts) p.boosts[k] = 0;
    p.gender = '';
    p.newlySwitched = false;
    p.item = champions.items.get((p === A ? c.attacker : c.defender).item ?? '').id; // Intimidate used up a White Herb
    p.statsLoweredThisTurn = false;
  }
  // The RNG: moves hit, chance effects don't happen, crits only when asked.
  let critCheck = false;
  b.randomChance = (n: number, d: number) => d === 100 || n >= d || (d === 2 && move.id === 'shellsidearm') || // a tie: physical, like the library
     (critCheck && n === 1 && !!c.crit);
  const random = b.random.bind(b);
  b.random = (m?: number, n?: number) => (m === 100 && n === undefined ? 99 : random(m, n));
  b.sample = (list: unknown[]) => (list.length === 20 ? hits : list[0]);
  b.randomizer = (x: number) => b.trunc(b.trunc(x * (100 - roll)) / 100);

  if (c.weather) b.field.setWeather(WEATHER_ID[c.weather], A);
  if (c.terrain) b.field.setTerrain(TERRAIN_ID[c.terrain], A);
  for (const p of [A, D]) if (ORBS[p.getItem().name]) p.setStatus(ORBS[p.getItem().name], p);
  for (const [p, boosts] of [[A, c.attackerBoosts], [D, c.defenderBoosts]] as const) {
    for (const [k, v] of Object.entries(boosts ?? {})) p.boosts[k] += v;
  }
  // Download reads the foe's boosted stats; bystanders don't exist for our 1v1 calc.
  for (const [p, foe] of [[A, D], [D, A]]) {
    if (p.ability === 'download') p.boosts[foe.getStat('def', false, true) >= foe.getStat('spd', false, true) ? 'spa' : 'atk'] += 1;
  }
  if (['electroshot', 'meteorbeam'].includes(move.id)) A.boosts.spa += 1; // charge-turn boost
  if (move.flags.charge) A.addVolatile(move.id);
  if (c.helpingHand) A.addVolatile('helpinghand', b.p1.active[1] ?? A);
  if (c.screen) D.side.addSideCondition(champions.moves.get(c.screen).sideCondition, D);
  A.activeMoveActions = 1;
  for (const p of [A, D]) p.hp = p.maxhp;

  let damage = 0;
  const getDamage = b.actions.getDamage.bind(b.actions);
  b.actions.getDamage = (source: any, target: any, m: any, quiet: any) => {
    critCheck = true;
    const dealt = getDamage(source, target, m, quiet);
    critCheck = false;
    A.hp = A.maxhp; // Rocky Helmet must not cut a multi-hit short
    if (target !== D || typeof dealt !== 'number') return dealt;
    damage += dealt;
    return D.hp > 1 ? Math.min(dealt, D.hp - 1) : 0; // keep it alive for the next hit
  };
  // The defender "still has to move" exactly when we're faster (Payback, Analytic).
  const first = A.getStat('spe') > D.getStat('spe') || ['suckerpunch', 'thunderclap'].includes(move.id);
  b.queue.clear();
  b.queue.willMove = () => (first ? { choice: 'move', move: champions.moves.get('tackle'), moveid: 'tackle', pokemon: D } : null);
  // The queue normally settles priority (Grassy Glide, Gale Wings) before a move runs; blockers read it off the move.
  const active = champions.getActiveMove(move.name);
  const natural = b.singleEvent('ModifyPriority', active, null, A, null, null, active.priority);
  active.priority = b.runEvent('ModifyPriority', A, null, active, natural);
  b.actions.useMove(active, A, { target: D });
  return { damage, maxHP: D.maxhp };
}

function expected(c: DamageCase): { min: number; max: number } {
  const hits = lookup.getMove(c.move)!.multihit;
  const n = Array.isArray(hits) ? (c.attacker.ability === 'Skill Link' ? hits[1] : hits[0] + 1) : (hits ?? 1);
  return { min: simulate(c, 15, n).damage, max: simulate(c, 0, n).damage };
}

/** Rules in championsRules.ts/calc.ts that need two or more things to line up. */
const COMBOS: Want[] = [
  { attackerAbility: 'Mold Breaker', defenderAbility: 'Aura Guard' },
  { move: 'grassyglide', terrain: 'Grassy' },
  { move: 'grassyglide', terrain: 'Grassy', defenderAbility: 'Armor Tail' },
  { move: 'grassyglide', defenderAbility: 'Armor Tail' },
  { attackerAbility: 'Gale Wings', move: 'bravebird', terrain: 'Psychic' },
  { attackerAbility: 'Gale Wings', move: 'bravebird', defenderAbility: 'Queenly Majesty' },
  { move: 'expandingforce', terrain: 'Psychic', gameType: 'Doubles' },
  { move: 'risingvoltage', terrain: 'Electric' },
  { move: 'terrainpulse', terrain: 'Grassy' },
  { attackerAbility: 'Parental Bond', defenderAbility: 'Mummy' },
  { attackerAbility: 'Parental Bond', move: 'assurance' },
  { attackerAbility: 'Parental Bond', move: 'dynamicpunch', defenderItem: 'Chople Berry' },
  { attackerAbility: 'Parental Bond', move: 'fling' },
  { attackerAbility: 'Mega Sol', weather: 'Rain', move: 'solarbeam' },
  { attackerAbility: 'Mega Sol', weather: 'Sand' },
  { attackerAbility: 'Mega Sol', weather: 'Snow' },
  { attackerAbility: 'Klutz', move: 'acrobatics', attackerItem: 'Life Orb' },
  { attackerAbility: 'Toxic Boost', attackerItem: 'Toxic Orb' },
  ...['fling', 'lowkick', 'flail'].map((move) => ({ attackerAbility: 'Toxic Boost', attackerItem: 'Toxic Orb', move })),
  { move: 'dualwingbeat', attackerItem: 'Rawst Berry', defenderAbility: 'Spicy Spray' },
  { attackerAbility: 'Sharpness', move: 'shadowclaw' },
  { attackerAbility: 'Iron Fist', move: 'doubleshock' },
  { attackerAbility: 'Leaf Guard', attackerItem: 'Toxic Orb', weather: 'Sun', move: 'facade' },
  { attackerAbility: 'Skill Link', move: 'bulletseed' },
  { attackerAbility: 'Super Luck', attackerItem: 'Scope Lens', move: 'nightslash' },
  { attackerItem: 'Leek', move: 'leafblade' },
  { move: 'dragondarts', gameType: 'Doubles' },
  { move: 'dragondarts', gameType: 'Singles' },
  { move: 'dualwingbeat', defenderAbility: 'Spicy Spray' },
  { move: 'explosion', defenderAbility: 'Damp' },
  ...(['Electric', 'Grassy', 'Psychic'] as const).flatMap((terrain) => [
    { attackerAbility: 'Mimicry', terrain }, { defenderAbility: 'Mimicry', terrain },
  ]),
  ...items.map((attackerItem) => ({ move: 'fling', attackerItem })),
];

if (process.argv[2] === '--fuzz') {
  const seconds = Number(process.argv[3] ?? 30);
  seed = Number(process.argv[4] ?? 1) * 7919;
  const moves = [...byMove.keys()];
  const abilities = [...byAbility.keys()];
  const distinct = new Set<string>();
  let n = 0;
  let wrong = 0;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; n++) {
    const want = [{ move: pick(moves) }, { attackerAbility: pick(abilities) }, { defenderAbility: pick(abilities) }, {}][n % 4];
    const c = randomCase(want);
    if (!c) continue;
    distinct.add(JSON.stringify(c));
    const sim = expected(c);
    const ours = runCase(c);
    if (ours.min === sim.min && ours.max === sim.max) continue;
    wrong++;
    const side = (s: ChampionsSet) => `${s.megaStone ?? s.species} (${s.ability}${s.item ? `, ${s.item}` : ''})`;
    const { attacker, defender, move, gameType, ...rest } = c;
    console.log(`ours ${ours.min}-${ours.max} sim ${sim.min}-${sim.max} | ${side(attacker)} ${move} > ${side(defender)} ${gameType} ${JSON.stringify(rest)}`);
  }
  console.log(`${n} matchups (${distinct.size} distinct), ${wrong} mismatches`);
} else if (process.argv[2] === '--write') {
  // At least one hit for every damaging move, ability (each side) and item (each side).
  const wants: Want[] = [
    ...[...byMove.keys()].map((move) => ({ move })),
    ...[...byAbility.keys()].flatMap((a) => [{ attackerAbility: a }, { defenderAbility: a }]),
    ...items.flatMap((i) => [{ attackerItem: i }, { defenderItem: i }]),
    ...COMBOS.flatMap((c) => (c.move === 'fling' ? [c] : [c, c, c, c])),
  ];
  const cases: (DamageCase & { min: number; max: number })[] = [];
  for (const want of wants) {
    let c: (DamageCase & { min: number; max: number }) | null = null;
    // Prefer a matchup that deals damage; immunities are fine as a last resort.
    for (let i = 0; i < 12 && !(c && c.max > 0); i++) {
      const next = randomCase(want);
      if (next) c = { ...next, ...expected(next) };
    }
    if (c) cases.push(c);
    else console.warn('no legal matchup for', want);
  }
  writeFileSync(
    join(ROOT, 'src/engine/fixtures/showdown-damage.json'),
    `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`,
  );
  console.log(`✓ wrote ${cases.length} cases`);
} else {
  console.error('usage: PS_DIR=<dir> npx tsx scripts/verify-damage.ts --fuzz <seconds> [seed] | --write');
  process.exit(1);
}
