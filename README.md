# Champions Team Builder

A free, installable PWA for building and analyzing teams for Pokémon Champions ranked
(currently Reg M-D), with accurate damage calcs using the Champions Stat Point (SP) system.
No backend, no runtime AI — everything runs client-side against static data bundles.

Full project plan: `champions-teambuilder-plan.md` (domain model, data pipeline, milestones).

## Status

- ✅ **M1 — Engine core**: Champions stat formula, SP validation, `@smogon/calc` wrapper
  (Approach A: raw-stat injection), speed tiers, SP optimizers, data pipeline.
- ✅ **Design system**: "championship stat-sheet" — see `docs/design-system.md`; living
  gallery behind the `UI` header toggle.
- ✅ **Roster intelligence**: advanced dex search (ability — mega-aware — plus
  "learns ALL of these moves" and multi-type AND filters, freely combinable with
  live match count) and the **OHKO sweep** on every dex/usage detail page: calc
  the whole regulation (all formes at 32 SP +nature, best learnset move) against
  one defender, grouped into OHKOs and 85–99% near-misses, each row deep-linking
  into Calc (`src/features/analysis/ohkoSweep.ts`, tested).
- ✅ **M2 — Team builder MVP**: dex browser (search/type/mega filters, learnsets),
  team CRUD in IndexedDB, SetEditor (forme toggle, alignment matrix, move/item pickers
  with item-clause greying, 66-SP allocator with hold-to-repeat steppers + presets),
  ambient legality (species/item clause, learnset, mega, SP), Showdown paste
  import/export (EV↔SP translation), bundled offline sprites, hash deep links.
- ✅ **M3 — Damage calc UI**: attacker/defender picked from saved team slots OR the
  whole dex — dex picks auto-seed the mon's most common ladder set (spread, item,
  ability, moves) and are fully editable in place (meta-spread chips, alignment,
  SP allocator, item, ability; dex attackers can test any learnset move),
  per-move damage rows (range, KO chance, best-move highlight), expandable detail
  (rolls, SP-worded calc description, copy-to-clipboard), field conditions
  (doubles/singles, weather, terrain, screens, Helping Hand, Friend Guard, crit),
  boost stages + burn, swap button. Calc feature is code-split (lazy chunk).
- ✅ **M4a — Meta intelligence (foundation)**: Smogon usage pipeline
  (`npm run data:usage` — real Champions Reg M-B ladder stats, ~1.76M battles,
  natively SP-scaled spreads), Meta tab with usage browser (moves/items/abilities/
  spreads/teammates per mon), L50 speed-tier ladder covering the WHOLE
  regulation (every forme's max — or min, for Trick Room — plus common ladder
  spreads; All/Meta scope, name filter, Tailwind modes, team highlighted;
  plus a two-mon Compare panel: min/common/max side by side with exact
  "N SP +Spe / M SP neutral to outspeed" crossover numbers),
  threat audit (meta mon's most common set vs. every
  team slot: damage both ways, speed order, safe/shaky/loses verdicts), and
  one-tap "meta spreads" suggestions in the SetEditor.
- ✅ **M4b — Threat Advisor + Team Completer**: CounterFinder (top-80 meta sets
  audited vs. any threat, ranked with evidence + their full meta set shown,
  one-tap "Verify in calc" deep link), field-aware audits (Trick Room /
  My Tailwind / Their Tailwind toggles auto-defaulted from the team's detected
  archetype — acting order, verdicts and counter ranking all respect them),
  "Calc vs ›" jump buttons on every mon detail (dex, usage, threat header),
  Threats tab defaults to a "Worst matchups" ranking (top-50 meta sets audited
  vs. every team slot, loses/shaky/safe pills weighted by usage, tap → full
  audit) with "Browse by usage" as the secondary view; usage browser has search,
  quick spread-switch chips (top 5 ladder spreads) on dex-sourced calc mons,
  and a top-10 whole-learnset damage sweep in the Damage panel, Team Completer in the TeamEditor (archetype detection, teammate
  co-occurrence, coverage-gap patching, clause-friction flags, iterative
  add-and-re-rank), 18×18 type chart in the engine, and "Ask Claude" AdviceExport
  (clipboard prompts for threat matchups and team completion — never an API call).
  **Completer v2**: usage pipeline now stores TRUE move frequency and teammate
  co-occurrence (chaos counts ÷ weighted set count — the old share-of-sum
  numbers were 4–5× too small); suggestions are scored by fit (co-occurrence
  from either mon's list, meta-weighted coverage, role gaps — Fake Out /
  speed control / redirection / Intimidate — weather/terrain setter conflicts,
  archetype, clause frictions) × a usage prior that is flat above 8%, one row
  per species, then calc-audited against the team's 10 worst matchups
  ("beats X, Y · loses to Z", chunked with a progress bar) and backed by a
  "Proven with this core" panel listing tournament top cuts that contain every
  locked slot (tap a partner to add its published set). **Cover these**: pick
  up to six meta mons the remaining slots must handle — suggestions are then
  audited against those picks (wider 60-candidate net), ranked by how many
  they beat, with a per-pick safe/shaky/loses badge on every row; the picks
  go into the "Ask Claude" prompt too. `completer.test.ts` pins the ranking
  rules. SetEditor: **Use most common set** applies the active forme's top
  ladder ability/item/alignment/SP/moves in one tap.
  **Condensing pass**: one sweep engine + result list behind both OHKO sweeps
  (`useOhkoSweep`/`SweepResults` — the dex sweep now uses the same usage-seeded
  defender, item included, as Calc › Sweep), shared set-editing fields between
  the SetEditor and the calc scratch editor (`teams/fields.tsx`), one
  usage-ranked `SpeciesSearch`, `Chip`/`Segmented` primitives replacing eleven
  hand-rolled toggle styles, `data/formes.ts` as the single forme → base
  resolver, calc field/combatant setup in one place, and the nested calc
  (`#calc/sweep`), threat-browse and dex-forme screens moved into the nav store
  so the back button sees them. The alignment picker now follows external
  spread changes (meta spread chips, imports).
- ✅ **M5 — PWA polish**: URL team sharing (team → deflate → base64url fragment,
  `#share/<blob>` preview + save flow, no server), Optimizer panel in Calc
  ("min SP to survive their best move" / "min Spe SP to outspeed", exact search,
  one-tap apply), install prompt, configurable base path, GitHub Actions
  workflows (deploy on push + monthly Smogon data cron — activate by pushing
  this repo to GitHub and enabling Pages).
- ✅ **M6 — Regulation swap proven, then done for real**: multi-regulation
  pipeline swaps the whole app (header, dex roster, legality, meta) with zero
  code changes. **Reg M-D is live and current** (2026-12-02 → 2027-03-03,
  Season M-9 onward): real roster in `scripts/regulation-source/m-d.ts` from
  Showdown's champions mod (M-C is now that mod + a banlist, which IS the diff)
  cross-checked on Serebii — a strict superset of M-C: +24 species, the first
  sub-legendaries (Latias, Latios, Heatran, all six Regis, Cobalion/Terrakion/
  Virizion) plus Porygon-Z, Flygon, Dondozo, Tatsugiri ×3 formes, Greninja-Bond,
  ...; +4 mega lines (Latias, Latios, Heatran → Water Compaction, Tatsugiri →
  new ability **Special Order**, one Tatsugirinite for all three formes); +8
  items (Choice Band/Specs, Assault Vest, Weakness Policy, Flame/Toxic Orb,
  Mirror Herb, Adrenaline Orb), banned retroactively in M-B/M-C.
  Until Smogon publishes M-D's first ladder month (2026-12 stats, ~Jan 3),
  `useUsage()` serves the final M-C month (2026-11, doubles + singles) flagged
  via `staleRegulation` and bannered in the Meta tab; the monthly data cron
  picks up real M-D stats automatically once they exist. Tournament teams are
  already M-D (opening-day events, matched by name until Limitless tags them).
  Previous: Reg M-C (2026-09-09 → 12-02) added 25 species, Salamence/Golisopod/
  Baxcalibur megas and the **Mega-Z formes** (Absol-/Garchomp-/Lucario-Mega-Z).

- ✅ **Tournament teams (ProvenTeams)**: Meta → Tourney lists recent high-placing
  Champions tournament teams from the Limitless public API (documented, keyless —
  `npm run data:tournaments` refreshes; 8 events × top 8 with full sets). Every
  placement expands to its full teamlist and imports one-tap into your teams
  (megas inferred from held stones; SP spreads aren't published, so fill those
  in the editor).

- ✅ **Post-plan additions**: Calc › **Who can OHKO?** screen — pick up to 4 targets
  (usage-seeded meta spreads) and sweep the regulation for attackers that OHKO
  ALL of them (or ANY, toggleable), ranked by weakest/best matchup, with
  attacker filters (type combo + ability) applied pre-sweep for instant filtered
  runs, per-target move cells verifiable in the Matchup calc; type coverage matrix on the TeamEditor ("Coverage"
  toggle — per-type best offensive multiplier + weak/resist blocks, stacked
  weaknesses tinted); app-wide **2v2/1v1 mode** (header chip, persisted) driving
  every calc/audit/sweep gameType — AND the usage source: Singles mode serves
  the real singles ranked ladder (`gen9championsbssreg<x>`, own trends; doubles
  fallback with a label when a regulation lacks it; tournament teams remain
  doubles events); SP formula CONFIRMED IN-GAME (Adamant 32-SP
  Garchomp = 200 Atk, matching Showdown parity); tournament imports carry
  published alignments; usage browser shows month-over-month trends (▲▼ rank
  movement, "new" entrants, prior-month line in detail — snapshot embedded by
  the usage pipeline); calc "Combo" panel: add a partner attacker and get exact
  combined-damage KO odds over all 16×16 roll pairs.

- ✅ **Draft league (Draft tab)**: rosters are PICKS ONLY (up to 10, megas as their
  own forme; add from the dex or paste a list / Showdown paste — base + own stone =
  the mega). Sets are never entered: **Plan bring** builds every set per matchup
  (`draftPipeline.ts`): ladder standard set (generated from the learnset when a mon
  has no ladder data) → first-pass audit + bring odds for BOTH sides → each side's
  sets optimized vs. the other's likely bring (`setOptimizer.ts`: attacking moves
  re-picked from the learnset via `moveTuning.ts` — utility/priority/speed control/
  situational/drain attacks kept, costly moves discounted, delayed hits never; the
  spread adjusted from the ladder spread to hit benchmarks — Speed creep to move
  before a likely foe, bulk to survive its best hit, offense for the next KO tier
  (attackers only), never trading away the speed tier) → re-audited → plan. Every
  change lists its gains AND costs vs. the ladder set. Planning (`benchPlan.ts`)
  scores all 210 six-of-ten sheets per side (graded answer depth, pressure, roles,
  ladder teammate synergy, meta strength, one usable mega) into softmax bring odds;
  your best 6 is ranked against theirs. In/Out locks re-plan (their locks also
  re-optimize); "Optimized / Ladder standard" toggle; matchup grid deep-links into
  Calc; "Copy paste" / "Save as team" export the 6 with their optimized sets.
  **Support and speed** (`support.ts` rules + `gamePlan.ts`): grid verdicts are a
  damage race where turn order decides even trades (`raceVerdict`, draft only; the
  Threats tab keeps the engine's audit verdict), shown per speed field (neutral,
  either Tailwind, Trick Room). Setters score in the bring odds for what the field
  changes in this pairing, less when the other side can stop them. Panels: how to
  play the six (field, leads, back, what can stop it), their support with your
  answers (priority, immunities and turn order checked), and one-tap tech swaps.
  **Team weather**: one matrix per weather either roster can set (damage and Swift
  Swim-style Speed), feeding bring odds, lines and a weather picker on the grid; a
  mon with the Speed ability is tuned in its own team's weather. **Spread moves**
  earn what they do to the second foe when sets are tuned (`TUNE.collateral`,
  `spreadSticky`) and when six are picked (`spreadScore`).
  **Priority**: the race compares the bracket of the move that finishes the KO
  before Speed (`finisher`), so Grassy Glide or Aqua Jet beats Tailwind and Trick
  Room; Sucker Punch counts as close at best, turn-1 moves only on turn 1.
  **Team terrain** gets matrices like weather (power, Grassy Glide priority,
  Psychic Terrain blocking priority, Surge Surfer). Sets are tuned with a
  teammate's terrain weighted by that teammate's bring odds, which can suggest
  Expanding Force, Rising Voltage or Grassy Glide. `attackPriority`
  (championsRules.ts) also lets Armor Tail and Psychic Terrain block raised
  priority in every calc. Not modeled: Protect turns, Grassy Terrain healing, a
  partner's Armor Tail. Weather and terrain can be picked together on the grid
  (`matchupMatrixNow` re-audits with both up).
  `?seed` adds demo rosters (`#draft/demo-opponent/plan`).
- ✅ **Build to beat** (Teams → Build to beat, `#teams/build`): pick up to six Pokémon
  that give you trouble, plus up to four you want to use and any you don't, and get three different
  doubles teams. Teams are scored whole: the best pair of leads per target and a
  backup pair, who moves first, Fake Out, redirection, Tailwind / Trick Room,
  Intimidate, stopping the target's own support, shared weaknesses, the wider meta
  and how often the mons are really used together. Each target gets a plan in words;
  one tap saves the team. Any legal Pokémon works,
  even with no ladder data (it gets a suggested set, labelled as one). Spreads are tuned to the targets when it is a clear win
  (outspeed, survive a hit, reach a KO), with the gain, the cost and the usual spread
  shown. Estimates, not win rates: Protect, switching and the
  target's real partner aren't modeled.
- ✅ **Champions move data everywhere**: build-dex applies Showdown's champions mod
  `moves.ts` (vendored `scripts/vendor/champions-moves.ts`): ~190 removed moves
  (Tera Blast…) dropped from learnsets, and rebalanced power/accuracy/type/effect
  chance written into dex.json. The calc reads power/type/category from that same
  data (`engine/moveRegistry.ts` → `championsMove()` in calc.ts), so the dex, the
  calc and every analysis agree (calc.test.ts checks every move).

Monthly data refresh (manual until CI exists): `npm run data:usage` (env
`MONTH=YYYY-MM` to pin a month; fails loudly if Smogon hasn't published; keeps
the replaced month embedded for trends) and `npm run data:tournaments` for
fresh tournament results.

### Dev utilities

- `node scripts/shoot.mjs <url> <out.png> [--full]` — screenshot the running dev app
  via system Edge (playwright-core, no browser download). Page console errors are printed.
- UI smoke tests (all exit non-zero on page errors; pass an `<out.png>` path):
  `smoke-newteam.mjs` (team creation flow), `smoke-calc.mjs` (calc incl. dex
  sourcing + scratch edits), `smoke-meta.mjs` (usage/speed/threats),
  `smoke-advisor.mjs` (counters, deep link, completer loop),
  `smoke-share.mjs` (share URL round trip), `smoke-tourney.mjs` (tournament
  list → import → editor, mega-from-stone inference), `smoke-multisweep.mjs`
  (Calc › Who can OHKO?: multi-target intersection + cell verify),
  `smoke-build.mjs` (Build to beat: pick, build, save, back button).
- Append `?seed` to any dev URL to (re)create the demo team, then deep-link:
  `/?seed#teams/demo-team` (team editor) · `/?seed#teams/demo-team/0` (set editor) ·
  `#dex/garchomp` (dex detail).

## Commands

```bash
npm run dev          # dev server
npm test             # engine test suite (M1 acceptance gate)
npm run build        # typecheck + production build (PWA)
npm run data:all     # regenerate public/data/*.json from scripts/regulation-source/
```

## Architecture (implemented so far)

```
scripts/
  regulation-source/m-*.ts   real Reg M-B/M-C rosters (frozen); m-d.ts is current
  build-regulation.ts        → public/data/regulations/m-*.json + meta.json
  build-dex.ts               → public/data/dex.json (trimmed to reg roster)
src/engine/
  types.ts      ChampionsSet / SPSpread / Alignments (natures) / Regulation
  stats.ts      Champions stat formula (level 50, IV 31, 1 SP = +1 final stat),
                SP validation (pool 66, max 32/stat), EV↔SP interop
  calc.ts       @smogon/calc wrapper — computes Champions stats and injects them
                into Pokemon.rawStats/stats, bypassing the library's EV math
  speed.ts      L50 speed tiers with Tailwind/Scarf/paralysis/stage modifiers
  optimizer.ts  exact brute-force SP searches (survive X / reach speed / damage curve)
src/app/        app shell, bottom tab nav (Teams · Calc · Dex · Meta)
src/data/       static-data loading hooks (useMeta so far)
src/storage/    Dexie (IndexedDB) schema for saved teams
```

## Key findings during M1

- **`@pkmn/dex` already ships Champions data** — new megas like Staraptor-Mega
  (Contrary), Raichu-Mega-X/Y and Sceptile-Mega resolve with correct stats and
  abilities, so no custom data-override layer is needed for them.
- **SP rounding order (plan §7.1) — still needs in-game verification.** The engine
  defaults to `sp-after-alignment` ("1 SP = exactly +1 final stat", community
  consensus). Every stat/calc/optimizer function accepts an `SPRoundingMode` so the
  alternative (`sp-before-alignment`, EV-style) can be validated against in-game
  screenshots / Game8 values and switched globally if consensus is wrong.

## Open TODOs before M1 sign-off

1. ~~Replace the starter roster~~ — RESOLVED: real rosters for M-B, M-C and M-D are in
   `scripts/regulation-source/`, extracted from Showdown's champions mod.
2. ~~Verify the SP rounding mode~~ — RESOLVED: engine matches Showdown's champions
   mod formula exactly (SP added before the alignment multiplier; differential
   test = 0 mismatches). Note: "Export for calc sites" still loses 1 point on
   32-SP stats (mainline EVs cap at 252 = +31) — inherent to EV interop, compare
   against Champions-aware calcs for exact numbers.
3. Add golden calcs cross-checked against the NCP VGC damage calculator.

---

*Fan project — not affiliated with Nintendo, The Pokémon Company, or Game Freak.*
