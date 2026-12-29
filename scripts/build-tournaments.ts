/**
 * Emits public/data/tournaments/<regulation>.json: recent high-placing Pokémon
 * Champions tournament teams from the Limitless tournament platform's public
 * JSON API (no key required; https://docs.limitlesstcg.com/developer.html).
 *
 * Endpoints used:
 *   GET https://play.limitlesstcg.com/api/tournaments?game=VGC&format=<REG>&limit=50&page=N
 *   GET https://play.limitlesstcg.com/api/tournaments/<id>/standings
 *
 * - Regulation comes from public/data/meta.json → currentRegulation. We list
 *   every VGC event since it started and keep those tagged with its Limitless
 *   format id ("M-D") OR naming it in the title: organizers keep the old tag
 *   (or CUSTOM) for weeks after a rollover, big events included.
 * - Keeps MAX_EVENTS completed events with open teamlists: first the
 *   MAX_MAJORS biggest of the WHOLE regulation with ≥ MAJOR_PLAYERS players
 *   (the single biggest if none is that large), then the most recent ones with
 *   ≥ MIN_PLAYERS. Top TOP_CUT placings each.
 * - Official events (Regionals, Internationals) are not on this platform.
 * - Species/items/abilities/moves are normalized through @pkmn/dex. Teams with
 *   an unresolvable species are dropped (logged). Items/abilities/moves that
 *   the dex doesn't know keep the source's name (logged) — Champions has a few
 *   stones the dex spells differently (see ITEM_ALIASES).
 * - Fails loudly (exit 1) if the API is unreachable or no qualifying events
 *   exist — never writes an empty or stale file.
 */
import { Dex, toID } from '@pkmn/dex';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAJOR_PLAYERS } from '../src/data/tournaments';

const DATA_DIR = join(import.meta.dirname, '..', 'public', 'data');
const API_BASE = 'https://play.limitlesstcg.com/api';
const MAX_EVENTS = 16;
/** slots reserved for the regulation's biggest events, however old */
const MAX_MAJORS = 4;
/** smaller recent events are noise (used only when nothing else exists) */
const MIN_PLAYERS = 16;
const TOP_CUT = 8;
/** 50 events each; a safety stop, paging normally ends at the regulation start */
const MAX_PAGES = 60;
/** Themed brackets that carry a regulation's name but not its metagame. */
const SIDE_FORMAT = /\bUU\b|\bsingle type\b|\bmonotype\b|\bmega evolutions only\b|\bdraft\b/i;
const FETCH_DELAY_MS = 300;

// Limitless spellings → @pkmn/dex names (keyed by toID of the source name).
const ITEM_ALIASES: Record<string, string> = {
  staraptorite: 'Staraptite',
  king: "King's Rock", // Limitless truncates at the apostrophe
};
const SPECIES_ALIASES: Record<string, string> = {
  eternalflowerfloette: 'Floette-Eternal',
  floette: 'Floette-Eternal', // the only Floette in Champions
  tatsugiricurlyform: 'Tatsugiri',
  tatsugiridroopyform: 'Tatsugiri-Droopy',
  tatsugiristretchyform: 'Tatsugiri-Stretchy',
  // Limitless sometimes spells appliance Rotoms game-style ("Wash Rotom").
  heatrotom: 'Rotom-Heat',
  washrotom: 'Rotom-Wash',
  frostrotom: 'Rotom-Frost',
  fanrotom: 'Rotom-Fan',
  mowrotom: 'Rotom-Mow',
};
// Placeholder strings organizers type into the item field for "nothing held".
const NO_ITEM = new Set(['noitem', 'none', 'nothing']);
const ABILITY_ALIASES: Record<string, string> = {
  lightingrod: 'Lightning Rod',
};
// Decklists are sometimes hand-entered by organizers — catch common typos.
const MOVE_ALIASES: Record<string, string> = {
  mysticfire: 'Mystical Fire',
};

interface TournamentData {
  generatedAt: string;
  source: string;
  sourceUrl: string;
  synthetic?: boolean; // NEVER set by this script
  events: TournamentEvent[];
}

interface TournamentEvent {
  id: string;
  name: string;
  date: string;
  format: string;
  playerCount?: number;
  url?: string;
  placements: TournamentTeam[];
}

interface TournamentTeam {
  place: number;
  player: string;
  paste?: string;
  mons: {
    species: string;
    item?: string;
    ability?: string;
    moves?: string[];
    /** Champions alignment (the API's "nature") when published */
    alignment?: string;
  }[];
}

interface ApiTournament {
  id: string;
  game: string;
  format: string;
  name: string;
  date: string;
  players: number;
  organizerId: number;
}

interface ApiStandingMon {
  id: string;
  name: string;
  item?: string | null;
  ability?: string | null;
  attacks?: string[] | null;
  nature?: string | null;
}

interface ApiStanding {
  player: string;
  name: string;
  country?: string | null;
  placing: number | null;
  decklist?: ApiStandingMon[] | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

const warned = new Set<string>();
function warnOnce(msg: string): void {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn(`  ${msg}`);
}

function normItem(raw: string): string {
  const alias = ITEM_ALIASES[toID(raw)];
  const item = Dex.items.get(alias ?? raw);
  if (item.exists) return item.name;
  warnOnce(`Unknown item "${raw}" — keeping source spelling`);
  return raw;
}

function normAbility(raw: string): string {
  const ability = Dex.abilities.get(ABILITY_ALIASES[toID(raw)] ?? raw);
  if (ability.exists) return ability.name;
  warnOnce(`Unknown ability "${raw}" — keeping source spelling`);
  return raw;
}

function normMove(raw: string): string {
  const move = Dex.moves.get(MOVE_ALIASES[toID(raw)] ?? raw);
  if (move.exists) return move.name;
  warnOnce(`Unknown move "${raw}" — keeping source spelling`);
  return raw;
}

const learnsets = new Map<string, string[]>(
  (
    JSON.parse(readFileSync(join(DATA_DIR, 'dex.json'), 'utf8')) as {
      species: { name: string; learnset: string[] }[];
    }
  ).species.map((s) => [s.name, s.learnset]),
);

/**
 * Limitless lists both genders under one name ("Indeedee"), but their movepools
 * differ: Follow Me means Indeedee-F. Take the female forme when it can learn
 * more of the listed moves; equal means unknown, so keep the source's name.
 */
function genderForme(species: string, moves: string[] = []): string {
  const female = `${species}-F`;
  const known = (name: string) =>
    moves.filter((m) => learnsets.get(name)?.includes(toID(m))).length;
  return learnsets.has(female) && known(female) > known(species) ? female : species;
}

/** Normalize one standings row into a TournamentTeam, or null if it can't ship. */
function toTeam(row: ApiStanding, eventName: string): TournamentTeam | null {
  if (typeof row.placing !== 'number' || !Array.isArray(row.decklist)) return null;
  if (row.decklist.length === 0 || row.decklist.length > 6) return null;

  const mons: TournamentTeam['mons'] = [];
  for (const raw of row.decklist) {
    const sourceName = raw.name ?? raw.id;
    const species = Dex.species.get(SPECIES_ALIASES[toID(sourceName)] ?? sourceName);
    if (!species.exists) {
      console.warn(
        `  Dropping ${row.name}'s team in "${eventName}": unresolved species "${raw.name ?? raw.id}"`,
      );
      return null;
    }
    const mon: TournamentTeam['mons'][number] = { species: species.name };
    if (raw.item && !NO_ITEM.has(toID(raw.item))) mon.item = normItem(raw.item);
    if (raw.ability) mon.ability = normAbility(raw.ability);
    if (raw.nature) {
      const nature = Dex.natures.get(raw.nature);
      if (nature.exists) mon.alignment = nature.name;
      else warnOnce(`Unknown nature "${raw.nature}" — dropping`);
    }
    if (Array.isArray(raw.attacks) && raw.attacks.length > 0) {
      mon.moves = raw.attacks.map(normMove);
    }
    mon.species = genderForme(mon.species, mon.moves);
    mons.push(mon);
  }

  return { place: row.placing, player: row.name || row.player, mons };
}

async function main(): Promise<void> {
  const meta = JSON.parse(readFileSync(join(DATA_DIR, 'meta.json'), 'utf8'));
  // REG overrides the target — e.g. REG=m-c refreshes the previous reg's
  // bundle, which the app serves until the new reg has its own data.
  const regulation: string = process.env.REG ?? meta.currentRegulation; // e.g. "m-b"
  const formatId = regulation.toUpperCase(); // Limitless format id, e.g. "M-B"
  // Regulation start date gates the name-matched rollover fallback below.
  const [regStart, regEnd]: [string, string] = JSON.parse(
    readFileSync(join(DATA_DIR, 'regulations', `${regulation}.json`), 'utf8'),
  ).dateRange;
  const regLetter = regulation.split('-')[1].toLowerCase();

  // Organizers keep the old format tag for a while after a rollover (the
  // first M-D events were tagged M-C), so the tag alone can't be trusted:
  // drop events whose name names a DIFFERENT regulation ("(Reg M-D)",
  // "REG MD", "- M-D") or that start after this regulation ended.
  // "𝗠-𝐃 𝗧𝗼𝘂𝗿" → "M-D Tour": organizers love styled Unicode letters.
  const plain = (name: string) => name.normalize('NFKC');
  const namedRegs = (name: string): string[] =>
    [...name.matchAll(/(?:\breg\.?\s*m[\s./-]?|(?:^|[^a-z0-9])m[-/])([a-z])(?![a-z0-9])/gi)].map(
      (m) => m[1].toLowerCase(),
    );
  const belongsElsewhere = (t: ApiTournament): string | null => {
    if (t.date.slice(0, 10) > regEnd) return `dated after ${formatId} ended (${regEnd})`;
    const regs = namedRegs(plain(t.name));
    if (regs.length > 0 && !regs.includes(regLetter)) {
      return `name says Reg M-${regs[0].toUpperCase()}`;
    }
    return null;
  };

  const events: TournamentEvent[] = [];
  let teamsDropped = 0;

  // Fetch one event's standings and push it if it's finished with published
  // teamlists.
  const processEvent = async (t: ApiTournament): Promise<void> => {
    await sleep(FETCH_DELAY_MS);

    let standings: ApiStanding[];
    try {
      standings = await fetchJson<ApiStanding[]>(`${API_BASE}/tournaments/${t.id}/standings`);
    } catch (err) {
      console.warn(`  Skipping "${t.name}": ${(err as Error).message}`);
      return;
    }

    // Completed events have numeric final placings; in-progress ones are null.
    const finished = standings.filter((s) => typeof s.placing === 'number');
    if (finished.length === 0) {
      console.log(`  Skipping "${t.name}" (${t.date}): not finished yet`);
      return;
    }

    const topCut = finished
      .sort((a, b) => (a.placing as number) - (b.placing as number))
      .filter((s) => (s.placing as number) <= TOP_CUT);

    const placements: TournamentTeam[] = [];
    for (const row of topCut) {
      const team = toTeam(row, t.name);
      if (team) placements.push(team);
      else if (typeof row.placing === 'number' && Array.isArray(row.decklist)) teamsDropped++;
    }
    if (placements.length === 0) {
      console.log(`  Skipping "${t.name}" (${t.date}): no published teamlists in the top ${TOP_CUT}`);
      return;
    }

    events.push({
      id: t.id,
      name: t.name,
      date: t.date,
      format: `Reg ${formatId}`,
      playerCount: t.players,
      url: `https://play.limitlesstcg.com/tournament/${t.id}`,
      placements,
    });
    console.log(
      `Kept "${t.name}" (${t.date.slice(0, 10)}, ${t.players} players, ${placements.length} teams)`,
    );
  };

  // List everything since the regulation started, newest first.
  const candidates: ApiTournament[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await fetchJson<ApiTournament[]>(
      `${API_BASE}/tournaments?game=VGC&limit=50&page=${page}`,
    );
    for (const t of list) {
      if (t.date.slice(0, 10) < regStart || SIDE_FORMAT.test(plain(t.name))) continue;
      if (t.format !== formatId && !namedRegs(plain(t.name)).includes(regLetter)) continue;
      const elsewhere = belongsElsewhere(t);
      if (elsewhere) console.log(`  Skipping "${t.name}" (${t.date.slice(0, 10)}): ${elsewhere}`);
      else if (!candidates.some((c) => c.id === t.id)) candidates.push(t); // pages can shift
    }
    if (list.length < 50 || list.every((t) => t.date.slice(0, 10) < regStart)) break;
    await sleep(FETCH_DELAY_MS);
  }
  console.log(`${candidates.length} ${formatId} events since ${regStart}`);

  // Biggest first until the major slots are full. An event can still drop out
  // (unfinished, no teamlists), so keep going down the list.
  const bySize = [...candidates].sort((a, b) => b.players - a.players);
  const tried = new Set<string>();
  for (const t of bySize) {
    if (events.length >= MAX_MAJORS) break;
    if (t.players < MAJOR_PLAYERS && events.length > 0) break;
    tried.add(t.id);
    await processEvent(t);
  }
  const recent = [...candidates].sort((a, b) => b.date.localeCompare(a.date));
  for (const minPlayers of [MIN_PLAYERS, 0]) {
    if (minPlayers === 0 && events.length > 0) break;
    for (const t of recent) {
      if (events.length >= MAX_EVENTS) break;
      if (tried.has(t.id) || t.players < minPlayers) continue;
      tried.add(t.id);
      await processEvent(t);
    }
  }

  if (events.length === 0) {
    console.error(
      `No completed ${formatId} events with published teamlists found on Limitless — refusing to write.`,
    );
    process.exit(1);
  }

  events.sort((a, b) => b.date.localeCompare(a.date));

  const out: TournamentData = {
    generatedAt: new Date().toISOString(),
    source: 'play.limitlesstcg.com',
    sourceUrl: `https://play.limitlesstcg.com/tournaments/completed?game=VGC&format=${encodeURIComponent(formatId)}`,
    events,
  };

  const outDir = join(DATA_DIR, 'tournaments');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${regulation}.json`);
  const json = JSON.stringify(out, null, 2);
  writeFileSync(outPath, json);

  const teamCount = events.reduce((n, e) => n + e.placements.length, 0);
  if (teamsDropped > 0) console.log(`Dropped ${teamsDropped} team(s) during normalization.`);
  console.log(
    `Wrote ${outPath} (${events.length} events, ${teamCount} teams, ${(json.length / 1024).toFixed(1)} KB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
