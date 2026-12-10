/** Dev fixture: visit any URL with ?seed to (re)create a demo team with a
 *  known id, so editor screens are directly reachable for testing/screenshots:
 *  /?seed#teams/demo-team · /?seed#teams/demo-team/0
 */
import { EMPTY_SP, type Team } from '../engine/types';
import { db } from '../storage/db';

export async function seedDemoTeam(): Promise<void> {
  const demo: Team = {
    id: 'demo-team',
    name: 'Sand core',
    regulation: 'm-b',
    format: 'doubles',
    sets: [
      // Items must exist in Champions (mainline staples like Clear Amulet,
      // Assault Vest and Covert Cloak don't — see vendor/champions-items.ts).
      {
        species: 'Garchomp',
        megaStone: 'Garchomp-Mega',
        ability: 'Rough Skin',
        item: 'Garchompite', // megas must hold their stone

        alignment: 'Jolly',
        sp: { ...EMPTY_SP, hp: 2, atk: 32, spe: 32 },
        moves: ['Earthquake', 'Dragon Claw', 'Swords Dance', 'Protect'],
      },
      {
        species: 'Tyranitar',
        ability: 'Sand Stream',
        item: 'Leftovers',
        alignment: 'Adamant',
        sp: { ...EMPTY_SP, hp: 32, atk: 32, spd: 2 },
        moves: ['Rock Slide', 'Knock Off', 'Low Kick', 'Ice Punch'],
      },
      {
        species: 'Excadrill',
        ability: 'Sand Rush',
        item: 'Life Orb',
        alignment: 'Adamant',
        sp: { ...EMPTY_SP, atk: 32, spe: 32, hp: 2 },
        moves: ['Iron Head', 'High Horsepower', 'Rock Slide', 'Protect'],
      },
      {
        species: 'Whimsicott',
        ability: 'Prankster',
        item: 'Focus Sash',
        alignment: 'Timid',
        sp: { ...EMPTY_SP, hp: 32, spe: 32, def: 2 },
        moves: ['Tailwind', 'Encore', 'Moonblast', 'Helping Hand'],
      },
    ],
  };
  await db.teams.put(demo);
}

/**
 * Dev fixture: two snake-drafted demo rosters (top 20 of the previous reg's
 * ladder, picks only) so the draft screens are reachable directly:
 *   /?seed#draft · /?seed#draft/demo-opponent/plan
 */
export async function seedDemoRosters(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  const get = async (path: string) => (await fetch(`${base}data/${path}`)).json();
  const meta = await get('meta.json');
  const usage = (await get(`usage/${meta.previousRegulation ?? meta.currentRegulation}.json`)) as {
    mons: { name: string }[];
  };
  const mine: string[] = [];
  const theirs: string[] = [];
  usage.mons.slice(0, 20).forEach((mon, i) => (i % 4 === 0 || i % 4 === 3 ? mine : theirs).push(mon.name));
  const createdAt = Date.now();
  await db.rosters.bulkPut([
    { id: 'demo-mine', name: 'My roster', owner: 'me', picks: mine, createdAt },
    { id: 'demo-opponent', name: 'Rival coach', owner: 'opponent', picks: theirs, createdAt },
  ]);
}
