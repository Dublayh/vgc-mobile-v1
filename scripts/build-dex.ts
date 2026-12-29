/**
 * Emits public/data/dex.json: a trimmed dex (species, learnsets, moves, items,
 * abilities) covering only the current regulation's roster, so the app ships a
 * small data bundle instead of the full Showdown dex.
 *
 * Run build-regulation.ts first (npm run data:all does both in order).
 */
import { Dex } from '@pkmn/dex';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DATA_DIR = join(import.meta.dirname, '..', 'public', 'data');
const VENDOR_DIR = join(import.meta.dirname, 'vendor');

const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Showdown's data/mods/champions/learnsets.ts holds each species' COMPLETE
 * Champions move list — it replaces the mainline learnset, it is not a diff.
 * (Merging in @pkmn/dex learnsets added 1,752 illegal moves from older gens:
 * Toxic Garchomp, Knock Off Incineroar…) Used alone it matches Showdown's
 * TeamValidator exactly. @pkmn/dex does not bundle mods, so the file is
 * vendored; refresh with REFRESH_MODS=1.
 */
const MOD_LEARNSETS_URL =
  'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/learnsets.ts';

async function loadModLearnsets(): Promise<Map<string, string[]>> {
  const vendored = join(VENDOR_DIR, 'champions-learnsets.ts');
  if (process.env.REFRESH_MODS) {
    const res = await fetch(MOD_LEARNSETS_URL);
    if (!res.ok) {
      console.error(`✗ failed to refresh champions learnsets (${res.status})`);
      process.exit(1);
    }
    writeFileSync(vendored, await res.text());
    console.log('↻ refreshed vendor/champions-learnsets.ts');
  }
  let src = readFileSync(vendored, 'utf8');
  src = src.slice(src.indexOf('= {') + 2);
  const table = new Function('return ' + src.trim().replace(/;\s*$/, ''))() as Record<
    string,
    { learnset?: Record<string, string[]> }
  >;
  const map = new Map<string, string[]>();
  for (const [id, entry] of Object.entries(table)) {
    if (entry.learnset) map.set(id, Object.keys(entry.learnset));
  }
  return map;
}

const modLearnsets = await loadModLearnsets();

/**
 * Champions removes most mainline items (Choice Specs, Assault Vest, Covert
 * Cloak, …) and re-enables mega stones. Showdown encodes this in
 * data/mods/champions/items.ts as per-item isNonstandard diffs:
 *   "Past" = not in Champions · null = re-enabled · absent = inherit gen 9.
 */
const MOD_ITEMS_URL =
  'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/items.ts';

async function loadModItems(): Promise<Map<string, string | null>> {
  const vendored = join(VENDOR_DIR, 'champions-items.ts');
  if (process.env.REFRESH_MODS) {
    const res = await fetch(MOD_ITEMS_URL);
    if (!res.ok) {
      console.error(`✗ failed to refresh champions items (${res.status})`);
      process.exit(1);
    }
    writeFileSync(vendored, await res.text());
    console.log('↻ refreshed vendor/champions-items.ts');
  }
  // The mod file contains TS casts in handlers — import it (tsx transpiles);
  // dynamic specifier keeps it out of the tsc project (vendor/ is excluded).
  const mod = (await import(new URL('./vendor/champions-items.ts', import.meta.url).href)) as {
    Items: Record<string, { isNonstandard?: string | null }>;
  };
  return new Map(
    Object.entries(mod.Items).map(([id, e]) => [id, e.isNonstandard ?? null]),
  );
}

const modItems = await loadModItems();

/**
 * Champions also drops ~190 mainline moves (Tera Blast / Tera Starstorm —
 * no Terastallization — plus Doom Desire, Fleur Cannon, Chloroblast, …),
 * re-enables a few, and REBALANCES others (Psyshield Bash 90 BP, Rock Slide
 * 95% acc, Snap Trap Steel-type, Moonblast 10% drop…). Showdown encodes it
 * all in data/mods/champions/moves.ts as per-move diffs over gen 9:
 *   isNonstandard "Past" = not in Champions · null = re-enabled ·
 *   basePower/accuracy/type/… = Champions values, applied to dex.json — which
 *   the calc engine reads too (src/engine/moveRegistry.ts), so the dex, the
 *   calc and every analysis agree.
 * Fetched when missing or with REFRESH_MODS=1.
 */
const MOD_MOVES_URL =
  'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/moves.ts';

type ModMove = Record<string, unknown> & { isNonstandard?: string | null };

async function loadModMoves(): Promise<Map<string, ModMove>> {
  const vendored = join(VENDOR_DIR, 'champions-moves.ts');
  if (process.env.REFRESH_MODS || !existsSync(vendored)) {
    const res = await fetch(MOD_MOVES_URL);
    if (!res.ok) {
      console.error(`✗ failed to refresh champions moves (${res.status})`);
      process.exit(1);
    }
    writeFileSync(vendored, await res.text());
    console.log('↻ refreshed vendor/champions-moves.ts');
  }
  const mod = (await import(new URL('./vendor/champions-moves.ts', import.meta.url).href)) as {
    Moves: Record<string, ModMove>;
  };
  return new Map(Object.entries(mod.Moves));
}

const modMoveEntries = await loadModMoves();
/** move id → isNonstandard verdict, for moves the mod gives one */
const modMoves = new Map(
  [...modMoveEntries]
    .filter(([, e]) => 'isNonstandard' in e)
    .map(([id, e]) => [id, e.isNonstandard ?? null] as const),
);
/** In Champions? The mod's verdict wins; otherwise gen-9 legality. */
const moveInChampions = (moveId: string): boolean => {
  const move = Dex.moves.get(moveId);
  if (!move.exists) return false;
  const verdict = modMoves.get(move.id);
  if (verdict !== undefined) return verdict !== 'Past';
  return !move.isNonstandard;
};

/**
 * @pkmn/dex is a periodic snapshot of Showdown's data and lags the live
 * repo: the Reg M-C formes (Golisopod-Mega, Baxcalibur-Mega, the -Mega-Z
 * trio) shipped in 0.10.11 with placeholder abilities copied from their base
 * or -Mega sibling, and Lucario-Mega-Z's "Aura Guard" doesn't exist in the
 * package at all. Showdown's data/pokedex.ts + data/abilities.ts are the
 * authority, so REFRESH_MODS=1 diffs them against the package for the
 * current roster and vendors ONLY the differences (a few hundred bytes),
 * which every build then applies. The ladder cross-check below catches any
 * ability the vendored diff still misses.
 */
const PS_POKEDEX_URL =
  'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/pokedex.ts';
const PS_ABILITIES_URL =
  'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/abilities.ts';

/**
 * Showdown ships brand-new ("Future") abilities with a handler but no text
 * yet; the description is read off the handler and kept here until upstream
 * adds one (the refresh prefers upstream's shortDesc when present).
 */
const NEW_ABILITY_DESCS: Record<string, string> = {
  auraguard: 'This Pokemon takes half damage from contact moves.',
  // Mega Tatsugiri (Reg M-D) — Showdown data/text/abilities.ts.
  specialorder: "On switch-in, this Pokemon's Sp. Atk is raised by 1 stage.",
};

interface SpeciesOverride {
  types?: string[];
  baseStats?: Record<string, number>;
  abilities?: string[];
  weightkg?: number;
}
interface SpeciesOverrides {
  source: string;
  generatedAt: string;
  species: Record<string, SpeciesOverride>;
  /** abilities unknown to @pkmn/dex: id → { name, shortDesc } */
  abilities: Record<string, { name: string; shortDesc: string }>;
}

async function loadSpeciesOverrides(rosterNames: string[]): Promise<SpeciesOverrides> {
  const vendored = join(VENDOR_DIR, 'ps-pokedex-overrides.json');
  if (process.env.REFRESH_MODS) {
    const [dexRes, abRes] = await Promise.all([fetch(PS_POKEDEX_URL), fetch(PS_ABILITIES_URL)]);
    if (!dexRes.ok || !abRes.ok) {
      console.error(`✗ failed to refresh Showdown pokedex/abilities (${dexRes.status}/${abRes.status})`);
      process.exit(1);
    }
    let src = await dexRes.text();
    src = src.slice(src.indexOf('= {') + 2);
    const table = new Function('return ' + src.trim().replace(/;\s*$/, ''))() as Record<
      string,
      { types: string[]; baseStats: Record<string, number>; abilities: Record<string, string>; weightkg: number }
    >;
    const abilitiesSrc = await abRes.text();
    const out: SpeciesOverrides = {
      source: PS_POKEDEX_URL,
      generatedAt: new Date().toISOString(),
      species: {},
      abilities: {},
    };
    for (const name of rosterNames) {
      const s = Dex.species.get(name);
      const p = table[toId(name)];
      if (!s.exists || !p) continue;
      const ov: SpeciesOverride = {};
      if (JSON.stringify(s.types) !== JSON.stringify(p.types)) ov.types = p.types;
      if (JSON.stringify(s.baseStats) !== JSON.stringify(p.baseStats)) ov.baseStats = p.baseStats;
      const mine = Object.values(s.abilities).filter(Boolean);
      const theirs = Object.values(p.abilities).filter(Boolean);
      if (JSON.stringify(mine) !== JSON.stringify(theirs)) ov.abilities = theirs;
      if (s.weightkg !== p.weightkg) ov.weightkg = p.weightkg;
      if (Object.keys(ov).length) out.species[s.id] = ov;
      for (const ab of theirs) {
        if (Dex.abilities.get(ab).exists) continue;
        const id = toId(ab);
        const block = abilitiesSrc.slice(abilitiesSrc.indexOf(`\n\t${id}: {`));
        const shortDesc =
          block.match(/shortDesc:\s*"([^"]*)"/)?.[1] ??
          block.match(/\bdesc:\s*"([^"]*)"/)?.[1] ??
          NEW_ABILITY_DESCS[id] ??
          '';
        if (!shortDesc) console.warn(`  ⚠ no description for new ability "${ab}" — add it to NEW_ABILITY_DESCS`);
        out.abilities[id] = { name: ab, shortDesc };
      }
    }
    writeFileSync(vendored, JSON.stringify(out, null, 2) + '\n');
    console.log(
      `↻ refreshed vendor/ps-pokedex-overrides.json (${Object.keys(out.species).length} species, ${Object.keys(out.abilities).length} abilities differ from @pkmn/dex)`,
    );
  }
  try {
    return JSON.parse(readFileSync(vendored, 'utf8')) as SpeciesOverrides;
  } catch {
    console.warn('  ⚠ no vendor/ps-pokedex-overrides.json — run REFRESH_MODS=1 once');
    return { source: '', generatedAt: '', species: {}, abilities: {} };
  }
}

const meta = JSON.parse(readFileSync(join(DATA_DIR, 'meta.json'), 'utf8'));
const reg = JSON.parse(
  readFileSync(join(DATA_DIR, 'regulations', `${meta.currentRegulation}.json`), 'utf8'),
);

const speciesNames: string[] = [
  ...reg.allowedSpecies,
  ...Object.values(reg.megaFormes as Record<string, string[]>).flat(),
];

// Megas resolve learnsets against their base species — unless that base is not
// itself roster-legal, in which case use the roster's forme of it (e.g.
// Floette-Mega → Floette-Eternal because plain Floette is illegal). The
// allowed-set guard keeps Raichu-Mega resolving to Raichu, not Raichu-Alola.
const allowedIds = new Set((reg.allowedSpecies as string[]).map(toId));
const rosterByBase = new Map<string, string>();
for (const name of reg.allowedSpecies as string[]) {
  const sp = Dex.species.get(name);
  if (sp.exists && !rosterByBase.has(toId(sp.baseSpecies || sp.name))) {
    rosterByBase.set(toId(sp.baseSpecies || sp.name), name);
  }
}

const overrides = await loadSpeciesOverrides(speciesNames);

const usedMoves = new Set<string>();
const usedAbilities = new Set<string>();

interface DexSpecies {
  id: string;
  name: string;
  num: number;
  types: string[];
  baseStats: Record<string, number>;
  abilities: string[];
  weightkg: number;
  baseSpecies?: string; // set for mega formes
  learnset: string[];   // move ids; megas share their base forme's learnset
  spriteId: string;     // Showdown sprite filename stem, e.g. "ninetales-alola"
}

async function buildSpecies(name: string): Promise<DexSpecies> {
  const s = Dex.species.get(name);
  if (!s.exists) throw new Error(`Unknown species "${name}"`);

  // Some Champions megas (Meowstic-M-Mega/-F-Mega) lack the isMega flag but
  // carry "Mega" in their forme name — treat those as megas too.
  const isMega = !!s.isMega || /(^|-)Mega(-[XYZ])?$/.test(s.forme ?? '');

  // Megas learn what their base forme learns — using the roster-legal forme
  // of that base only when the base itself is illegal (Floette-Eternal case).
  const learnsetSource = isMega
    ? allowedIds.has(toId(s.baseSpecies))
      ? s.baseSpecies
      : (rosterByBase.get(toId(s.baseSpecies)) ?? s.baseSpecies)
    : s.name;
  // Formes without their own entry (Gourgeist sizes, Squawkabilly colors,
  // Tatsugiri-Droopy…) learn what their base species learns.
  const learnset = [
    ...new Set(
      (
        modLearnsets.get(toId(learnsetSource)) ??
        modLearnsets.get(toId(s.name)) ??
        modLearnsets.get(toId(s.baseSpecies)) ??
        []
      )
        .filter(moveInChampions)
        .map((id) => Dex.moves.get(id).id as string),
    ),
  ];
  if (learnset.length === 0) throw new Error(`${s.name} has no learnset — REFRESH_MODS=1?`);
  for (const m of learnset) usedMoves.add(m);

  // Showdown-live corrections over the @pkmn/dex snapshot (see loadSpeciesOverrides).
  const ov = overrides.species[s.id] ?? {};
  const abilities = ov.abilities ?? (Object.values(s.abilities).filter(Boolean) as string[]);
  for (const a of abilities) usedAbilities.add(a);

  return {
    id: s.id,
    name: s.name,
    num: s.num,
    types: [...(ov.types ?? s.types)],
    baseStats: { ...(ov.baseStats ?? s.baseStats) },
    abilities,
    weightkg: ov.weightkg ?? s.weightkg,
    ...(isMega ? { baseSpecies: s.baseSpecies } : {}),
    learnset,
    spriteId:
      s.name === s.baseSpecies ? toId(s.name) : `${toId(s.baseSpecies)}-${toId(s.forme)}`,
  };
}

const species = await Promise.all(speciesNames.map(buildSpecies));

/** Practicality tag for moves you "could but wouldn't" click (OHKO sweep UX). */
function moveDrawback(id: string): string | undefined {
  const m = Dex.moves.get(id);
  if (m.flags.recharge) return 'recharge';
  if (m.flags.charge) return 'charge turn';
  if (m.selfdestruct) return 'self-KO';
  if (id === 'focuspunch' || id === 'shelltrap') return 'interruptible';
  if (id === 'dreameater' || id === 'lastresort' || id === 'belch') return 'conditional';
  return undefined;
}

/**
 * The mod carries no description text: keep mainline's, but fix secondary
 * chances it changed (Moonblast 30% → 10%) and drop removed effects
 * (Freeze-Dry no longer freezes).
 */
function championsShortDesc(mainline: string, base: { secondary?: unknown }, mod: ModMove): string {
  if (!('secondary' in mod)) return mainline;
  const next = mod.secondary as { chance?: number } | undefined;
  const prev = base.secondary as { chance?: number } | null | undefined;
  if (!next) {
    return mainline
      .split(/(?<=\.)\s+/)
      .filter((s) => !/% chance/.test(s))
      .join(' ');
  }
  if (prev?.chance && next.chance && prev.chance !== next.chance) {
    return mainline.replace(`${prev.chance}% chance`, `${next.chance}% chance`);
  }
  return mainline;
}

/** Effects the mod changed in ways championsShortDesc can't derive. */
const CHAMPIONS_MOVE_DESCS: Record<string, string> = {
  makeitrain: "Lowers the user's Sp. Atk by 2. Hits foe(s).",
  saltcure: 'Deals 1/16 max HP each turn; 1/8 on Steel, Water.',
  toxicthread: "Lowers the target's Speed by 2 and poisons it.",
};

const rebalanced: string[] = [];
const moves = [...usedMoves].sort().map((id) => {
  const m = Dex.moves.get(id);
  const drawback = moveDrawback(id);
  const mod = modMoveEntries.get(m.id) ?? {};
  const pick = <T,>(key: string, base: T): T => (key in mod ? (mod[key] as T) : base);
  const accuracy = pick<number | true>('accuracy', m.accuracy);
  const entry = {
    id: m.id,
    name: m.name,
    type: pick<string>('type', m.type),
    category: pick<string>('category', m.category),
    basePower: pick<number>('basePower', m.basePower),
    accuracy: accuracy === true ? null : accuracy,
    priority: pick<number>('priority', m.priority),
    target: pick<string>('target', m.target),
    shortDesc: CHAMPIONS_MOVE_DESCS[m.id] ?? championsShortDesc(m.shortDesc, m, mod),
    ...(drawback ? { drawback } : {}),
    ...(m.multihit ? { multihit: m.multihit } : {}),
    ...(m.category !== 'Status' && (m.critRatio ?? 1) > 1 ? { critRatio: m.critRatio } : {}),
    // Flags the mod changed (Dragon/Shadow Claw are slicing here, Double
    // Shock is a punch) and removed secondaries (Freeze-Dry) — the calc
    // library only knows mainline's.
    ...('flags' in mod ? { flags: Object.keys(mod.flags as object) } : {}),
    ...('secondary' in mod && !mod.secondary ? { noSecondary: true } : {}),
  };
  if (
    entry.basePower !== m.basePower ||
    entry.type !== m.type ||
    entry.category !== m.category ||
    entry.accuracy !== (m.accuracy === true ? null : m.accuracy) ||
    entry.shortDesc !== m.shortDesc
  )
    rebalanced.push(m.id);
  return entry;
});
console.log(`  Champions rebalances applied to ${rebalanced.length} moves: ${rebalanced.join(', ')}`);

/**
 * Existing abilities whose Champions behavior differs from mainline (Showdown
 * data/mods/champions/abilities.ts) — @pkmn/dex text describes mainline.
 * Damage-relevant ones must also be handled in src/engine/calc.ts.
 */
const CHAMPIONS_ABILITY_DESCS: Record<string, string> = {
  toxicboost: 'While this Pokemon is poisoned, its physical attacks have 2x power.',
  healer: '50% chance each ally has its status cured at the end of each turn.',
  unseenfist: "This Pokemon's contact moves ignore a target's protection and deal 1/4 the usual damage.",
  runaway: 'This Pokemon cannot be prevented from switching out.',
};

const abilities = [...usedAbilities].sort().map((name) => {
  const a = Dex.abilities.get(name);
  if (a.exists) {
    return { id: a.id, name: a.name, shortDesc: CHAMPIONS_ABILITY_DESCS[a.id] ?? a.shortDesc };
  }
  const vendored = overrides.abilities[toId(name)];
  if (!vendored) throw new Error(`Ability "${name}" unknown to @pkmn/dex and not vendored — REFRESH_MODS=1`);
  return { id: toId(name), name: vendored.name, shortDesc: vendored.shortDesc };
});

// The Champions item pool: mod verdict first, gen-9 standard status otherwise.
const items = Dex.items
  .all()
  .filter((i) => {
    if (i.isPokeball || reg.bannedItems.includes(i.name)) return false;
    const verdict = modItems.get(i.id);
    if (verdict !== undefined) return verdict !== 'Past';
    return !i.isNonstandard;
  })
  .map((i) => {
    // @pkmn/dex models mega stones as { [baseSpecies]: megaForme }. Almost
    // every stone has one entry; Tatsugirinite (Reg M-D) has one per forme
    // (Tatsugiri → -Curly-Mega, Tatsugiri-Droopy → -Droopy-Mega, ...), so the
    // full map ships too whenever there's more than one.
    const stoneMap = i.megaStone as Record<string, string> | undefined;
    const megaEvolves = stoneMap ? Object.keys(stoneMap)[0] : undefined;
    return {
      id: i.id,
      name: i.name,
      shortDesc: i.shortDesc || i.desc,
      ...(megaEvolves ? { megaEvolves, megaForme: stoneMap![megaEvolves] } : {}),
      ...(stoneMap && Object.keys(stoneMap).length > 1 ? { megaFormesByBase: stoneMap } : {}),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const out = {
  regulation: reg.id,
  generatedAt: new Date().toISOString(),
  species,
  moves,
  abilities,
  items,
};

writeFileSync(join(DATA_DIR, 'dex.json'), JSON.stringify(out));
const kb = (JSON.stringify(out).length / 1024).toFixed(0);
console.log(
  `✓ dex.json — ${species.length} species, ${moves.length} moves, ` +
    `${abilities.length} abilities, ${items.length} items (${kb} KB raw)`,
);

// Validation: every move observed on the real ladder must be in our learnsets.
// A miss means the vendored champions mod file is stale (REFRESH_MODS=1) or a
// forme resolves its learnset against the wrong source.
try {
  // Prefer the current regulation's bundle; a fresh regulation has none until
  // Smogon publishes, so fall back to the previous reg's (the app serves that
  // same bundle meanwhile, and its moves/items must still all resolve).
  let usage: { mons?: { name: string; moves: [string, number][]; items: [string, number][] }[] };
  try {
    usage = JSON.parse(
      readFileSync(join(DATA_DIR, 'usage', `${meta.currentRegulation}.json`), 'utf8'),
    );
  } catch {
    usage = JSON.parse(
      readFileSync(join(DATA_DIR, 'usage', `${meta.previousRegulation}.json`), 'utf8'),
    );
    console.log(`  (cross-checking against previous reg "${meta.previousRegulation}" usage)`);
  }
  const byId = new Map(species.map((s) => [toId(s.name), s]));
  let misses = 0;
  for (const mon of usage.mons ?? []) {
    const sp = byId.get(toId(mon.name));
    if (!sp) continue;
    const ls = new Set(sp.learnset);
    for (const [move] of mon.moves as [string, number][]) {
      if (!ls.has(toId(move))) {
        misses++;
        console.error(`  ✗ usage move missing from learnset: ${mon.name} → ${move}`);
      }
    }
  }
  // Same guarantee for items: everything the ladder holds must be in our pool.
  const itemNames = new Set<string>(items.map((i) => i.name));
  const missingItems = new Set<string>();
  for (const mon of usage.mons ?? []) {
    for (const [item] of mon.items as [string, number][]) {
      if (item !== 'Nothing' && !itemNames.has(item)) missingItems.add(item);
    }
  }
  for (const item of missingItems) {
    misses++;
    console.error(`  ✗ ladder-observed item missing from pool: ${item}`);
  }
  // And abilities: a ladder-observed ability (≥2% of sets) our dex doesn't
  // list for that forme means the @pkmn/dex snapshot is stale for it.
  for (const mon of usage.mons ?? []) {
    const sp = byId.get(toId(mon.name));
    if (!sp) continue;
    for (const [ability, share] of (mon as { abilities?: [string, number][] }).abilities ?? []) {
      if (share >= 0.02 && !sp.abilities.includes(ability)) {
        misses++;
        console.error(`  ✗ ladder ability not in dex: ${mon.name} → ${ability} (have ${sp.abilities.join('/')})`);
      }
    }
  }
  if (misses > 0) {
    console.error(`✗ ${misses} ladder-observed entries missing — try REFRESH_MODS=1 npm run data:dex`);
    process.exit(1);
  }
  console.log('✓ all ladder-observed moves, items + abilities present');
} catch {
  console.warn('  ⚠ no usage bundle — skipped learnset cross-check');
}
