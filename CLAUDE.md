# Champions Team Builder — project context

Pokémon Champions team builder PWA. **Read `champions-teambuilder-plan.md` first** —
it is the source of truth for the domain model, data pipeline, component architecture,
and milestones. `README.md` tracks current status and open TODOs.

## Non-negotiable domain rules (Champions ≠ mainline VGC)

- No IVs (always 31), no levels (always 50), no Tera.
- **SP system**: 66-point pool, max 32/stat. Formula VERIFIED against Showdown's
  champions mod (data/mods/champions/scripts.ts statModify): HP = base+SP+75;
  other = trunc((base+SP+20)·110|90/100) — SP added BEFORE the alignment
  multiplier (`sp-before-alignment`, the default; "1 SP = +1" holds only on
  neutral stats). Differentially tested: 0 mismatches over the full base×SP×nature
  space. `sp-after-alignment` kept behind `SPRoundingMode` if in-game ever differs.
- Alignments = natures (same ±10%, modeled as `AlignmentName` in `src/engine/types.ts`).
- Mega Evolution is core; `@pkmn/dex` 0.10.x already contains Champions megas
  (Staraptor-Mega, Raichu-Mega-X/Y, Sceptile-Mega, ...) — verified, no override layer needed.
  Reg M-C added **-Mega-Z formes** (Absol/Garchomp/Lucario-Mega-Z, own stones like
  "Garchompite Z"): any mega-forme regex must accept `(-[XYZ])?`, and
  build-regulation resolves the `-Mega-Z` suffix. Reg M-D added the first
  ONE-STONE-MANY-FORMES mega: Tatsugirinite → Tatsugiri-Curly/-Droopy/-Stretchy-Mega
  (Meowsticite was already M/F). dex.json items carry `megaFormesByBase` for
  those; always go through `lookup.stoneFormes(item)` / `stoneFor(forme)`,
  never `item.megaForme` alone (it's only the first entry).
- $0 runtime: static hosting only, no backend, no runtime AI/API calls ever.

## Design system — read `docs/design-system.md` before writing any UI

"Championship stat-sheet": warm `ink-*` carbon neutrals (Tailwind default palette
is disabled), single `gold-*` accent, Barlow/Barlow Condensed + JetBrains Mono
(`stat-num` for all dynamic numbers), chamfered corners (`chamfer`/`chamfer-sm`),
type colors via `TypeBadge`. Build screens from the primitives in `src/app/ui/`
(`Chip`/`Segmented` for every toggle, sub-tab and enum field; `useCopy` for
clipboard + "copied" feedback; `pct`/`spreadLabel` in `format.ts`) and keep
the `DesignGallery` in sync when adding primitives. Never reintroduce the
generic look (slate + blue accent + rounded-2xl + emoji icons). Shared
feature-level pieces: set-editing fields in `src/features/teams/fields.tsx`
(used by SetEditor AND the calc scratch editor), `SpeciesSearch` for any
usage-ranked species list, `seedSelection` (calc/jumpToCalc.ts) as the one
way a dex species becomes a calc participant, `SplitPane` + `useDesktop`
(`src/app/ui/`) for desktop list + detail layouts (≥1024px; phone markup is the
baseline and must not change when desktop does), `data/formes.ts` for forme →
base resolution, and `useOhkoSweep` + `SweepResults` behind both OHKO sweeps.

## Conventions

- Damage calcs go through `src/engine/calc.ts` (Approach A: Champions stats from
  `stats.ts`, injected via `overrides.baseStats` INVERSION — nonHP base = final−20,
  HP base = final−75 at L50/IV31/EV0/neutral). Never mutate `Pokemon.rawStats`
  post-construction: `calculate()` clones its inputs and recomputes stats, so only
  constructor `overrides` survive (regression-tested in calc.test.ts). Never
  construct `@smogon/calc` Pokemon with EVs directly. Champions changes some
  existing abilities (Showdown `data/mods/champions/abilities.ts`; the library
  only knows mainline): damage-relevant ones are corrected in `runCalc`
  (Toxic Boost = 2×, not 1.5×) and their dex text in build-dex's
  `CHAMPIONS_ABILITY_DESCS`. A held Flame/Toxic Orb statuses its holder by
  default (`orbStatus`, immunities respected; `orbActive: false` = turn 1).
  Champions also REBALANCES moves (champions mod moves.ts: Psyshield Bash 90 BP,
  Snap Trap Steel, Rock Slide 95%…): build-dex writes them into dex.json, and the
  calc takes power/type/category from that same data via `engine/moveRegistry.ts`
  (registered by `DexLookup`) — always build calc Moves with `championsMove()`,
  never `new Move()` directly, or the library's mainline numbers leak back in.
- Rules `@smogon/calc` lacks or gets wrong live in `engine/championsRules.ts`,
  applied only by `runCalc`. `DamageResult.rolls` SUMS all hits of a multi-hit
  move (`hitRolls` = per hit; use `damageOdds()` for KO odds). Never rank or
  filter moves by raw `basePower` (per hit, and 0 for Low Kick etc.): use
  `nominalPower()` from `data/movePower.ts`. 1v1 audits take weather, terrain
  and Speed from `engine/autoField.ts`. Species stats, weights and abilities
  reach the engine through `engine/speciesRegistry.ts`.
- Damage is checked against Showdown's real simulator:
  `engine/showdownDamage.test.ts` runs ~1,150 fixture matchups. After changing a
  calc rule or refreshing mod data, run `scripts/verify-damage.ts --fuzz` (setup in
  its header), then `--write` to rebuild the fixture. A rule that needs two things
  to line up also needs an entry in the script's `COMBOS`.
- Regulation/dex data is generated, never hand-edited: edit
  `scripts/regulation-source/*.ts`, then `npm run data:all` → `public/data/*.json`.
- `@pkmn/dex` is a SNAPSHOT that lags Showdown's live data: new formes can
  ship with placeholder abilities (0.10.11 had Golisopod-Mega = Emergency Exit,
  the -Mega-Z trio copying their -Mega sibling, Baxcalibur-Mega with two
  abilities) and brand-new abilities (Aura Guard) missing entirely. build-dex
  applies `scripts/vendor/ps-pokedex-overrides.json` — a diff of Showdown's
  `data/pokedex.ts`/`abilities.ts` vs. the package for the roster, regenerated
  by `REFRESH_MODS=1` — and fails if any ladder-observed ability (≥2%) is
  missing from a forme. `@smogon/calc`'s forme data lags the same way, so
  `toCalcPokemon` only "corrects" an ability that is a genuine BASE-forme
  ability; anything else on the set is trusted (regression-tested).
- Learnsets = Showdown's champions mod `learnsets.ts` ALONE, vendored at
  `scripts/vendor/champions-learnsets.ts` (refresh: `REFRESH_MODS=1 npm run
  data:dex`). It is each species' COMPLETE list, not a diff: merging in mainline
  learnsets added 1,752 illegal moves. Formes without an entry use their base
  species. Minus the mod's moves.ts "Past" list
  (vendored `champions-moves.ts`: ~190 mainline moves are gone — Tera Blast, Doom
  Desire, Fleur Cannon… — never assume a gen-9 move exists here). Items likewise: the Champions
  pool is `champions-items.ts` verdicts over gen-9 ("Past" = not in game — many
  mainline staples like Covert Cloak, Clear Amulet, Safety Goggles, Eviolite are
  NOT in Champions; Scarf/Life Orb are). The pool is GLOBAL (latest reg): items
  a newer reg unlocked go in older regs' `bannedItems` (Choice Band/Specs,
  Assault Vest, Weakness Policy, Flame/Toxic Orb, Mirror Herb, Adrenaline Orb
  arrived in M-D and are banned in m-b/m-c; the item picker hides banned
  items). Never assume a mainline item exists here. Megas MUST hold their stone
  (ladder-verified: mega formes show 100% stone usage) — the builder locks the
  item slot for mega sets and legality enforces it (`mega-item`). build-dex cross-checks every
  ladder-observed usage move against the learnsets and fails if any is missing —
  that failure means the vendored file is stale or a forme's learnset source is
  wrong (megas resolve to base species; Floette-Mega → Floette-Eternal).
- Rosters in `scripts/regulation-source/` are REAL (m-b, m-c, m-d all extracted from
  Showdown's champions mod formats-data and cross-checked against Serebii; the
  `champions` mod always IS the current regulation. Old regs are frozen EITHER
  into suffixed mods like `championsregmb`, OR — as M-C was at the M-D rollover —
  kept on the `champions` mod with a `banlist` in config/formats.ts, in which
  case that banlist is exactly the old→new diff). Drop battle-only formes
  (Castform-Sunny, Aegislash-Blade) the mod lists. Current reg = m-d
  (`DEFAULT_REGULATION` in regulation-source/index.ts). `REG=m-c npm run
  data:usage` / `data:tournaments` refresh a non-current reg's bundle (e.g. the
  fallback). Tournament import skips events whose NAME names a different reg
  or that start after the reg ended — organizers keep the old Limitless tag
  for days after a rollover. A brand-new regulation
  has no ladder stats until Smogon publishes its first month: meta.json carries
  `previousRegulation`, `useUsage()` falls back to that reg's bundle and sets
  `lookup.staleRegulation` (the Meta tab banners it), and build-dex cross-checks
  against the fallback bundle.
- TypeScript 7 (native): no `baseUrl` in tsconfig; use relative `paths`.
- Tests: `npm test` (Vitest, node env). The golden calc suite in
  `src/engine/calc.test.ts` is the engine acceptance gate — extend it with any
  externally-verified calc values you obtain.
- Type effectiveness: `src/engine/typechart.ts` (tested) — never hand-roll
  matchups. Counter ranking: `src/engine/counters.ts`; coverage/completer
  analysis: `src/features/analysis/` (pure + tested). AdviceExport
  (`analysis/adviceExport.ts`) is the ONLY AI touchpoint — clipboard prompts,
  never an API call (plan §5).
- Tournament teams: schema in `src/data/tournaments.ts`; produced by
  `scripts/build-tournaments.ts` from the Limitless public API (documented,
  keyless — never scrape HTML sources; name-alias maps at the top of the
  script handle Limitless↔dex naming quirks and organizer typos). Megas arrive
  as base species + stone item; the importer infers the forme from the stone.
  Events count if tagged with the reg's format id OR naming it (organizers keep
  the old tag for weeks). 4 of the 16 slots go to the reg's biggest events with
  ≥ `MAJOR_PLAYERS` players, the rest to the newest. Official Regionals and
  Internationals aren't on this API. Refreshed weekly by `tournaments-refresh.yml`;
  bot pushes don't trigger workflows, so refresh jobs start the deploy themselves.
- Usage stats: schema pinned in `src/data/usage.ts`; produced by
  `scripts/build-usage.ts` from Smogon chaos JSON (format
  `gen9championsvgc2026regmb-<rating>`; Champions spreads are natively
  SP-scaled). Chaos `Moves`/`Teammates` are RAW weighted counts, not shares:
  the pipeline divides them by the mon's weighted set count (= sum of its
  Items map), so `moves[i][1]` = fraction of sets carrying the move and
  `teammates[i][1]` = fraction of that mon's teams carrying the partner —
  never renormalize them to their own sum (that shrank them 4–5×).
  Consumers use `useUsage()` and MUST degrade gracefully when it
  returns null. Threat auditing: `src/engine/threat.ts` (pure, tested) +
  `usageMonToSet` in `src/features/meta/threatSet.ts`; team-wide "worst
  matchups" ranking is `src/features/analysis/worstThreats.ts` (shared by
  the Threats tab and the Team Completer).
- While the ladder bundle is stale, `withTournamentMons` (`meta/tournamentUsage.ts`)
  adds mons only seen on tournament teams to the Speed and Threats pool, marked
  `UsageMon.tournament`: their `usage` is a share of those teams and their SP
  spread is a GUESS, so label both. The Completer uses the same merged pool
  (doubles only); without the partner shares taken from those teams the new mons
  never reached its top 8. The Usage tab and advice prompts' meta summary use the plain ladder.
- Team Completer (`src/features/analysis/completer.ts`, tested): fit score
  (co-occurrence from either mon's teammate list, meta-weighted coverage,
  role gaps, archetype, clause frictions) × a usage prior that is FLAT at
  ≥8% usage — its only job is to keep fringe picks out, synergy decides
  among proven ones. `auditSuggestion` then re-scores the shortlist with
  real `auditMatchup` calcs vs. the team's worst threats. `splitClashes` moves
  picks that fight the locked core (opposing weather/terrain, a THIRD mega) to
  their own section. A second mega is normal: 86 of 127 M-D tournament teams
  bring two, none three. A saved mega may carry its base forme's ability, so
  weather checks read both. Judge scoring changes by hiding one member of each
  tournament team and checking it still ranks top 8 (2026-12: 72%). Keep all pure;
  the UI chunks them. `provenTeams.ts` matches tournament placements that
  contain the locked core.
- Team preview helper (`src/features/preview/`): my saved six vs. the six on
  the opponent's preview screen → 4 to bring (3 in singles) and leads, reusing
  the draft engine (`planBring(…, { size, temperature })`, `gameLines`) with real sets on my
  side and the most common sets on theirs. Preview shows base species, so
  `likelyForme` assumes the most used mega and the UI lets the user change it.
  Only ONE mon Mega Evolves per battle: `megaViews` scores every choice (the
  other stone holders in base forme, `withoutMega`) and `megaLines` keeps the
  best; use them instead of `gameLines` for anything shown to the user.
  Their pick odds are a heuristic, never checked against recorded games.
- Build to beat (`src/features/build/`): full teams of six designed for a list of
  targets, which are SEPARATE ladder threats, not one opposing team. `pairPlay.ts`
  plays any two of mine vs. one target for three turns (Fake Out, redirection,
  Tailwind / Trick Room, Icy Wind, Helping Hand, Intimidate both ways), so
  support is worth what it does in that matchup, never a flat bonus. The target's
  unknown partner is steady damage (`PARTNER`) and each action spent on the
  target costs (`EFFORT`): without both, any two mons "beat" everything and
  every team scores the same. `buildToBeat.ts` searches WHOLE teams (beam +
  swaps); final teams are re-checked with settled items, then spreads are tuned:
  candidates come from the draft's `spreadCandidates`, but are chosen by team score
  plus the mon's own matchups, and only as a clear win (`worthIt`: nothing lost on
  any target). Loosening that rule made teams worse; as is it is about break-even on
  `planPreview` (27 better / 20 worse / 57 same vs. teams with the targets), so
  treat it as polish for named benchmarks. EVERY legal mon can be a target, a
  pick or a suggestion: `resolveSet` (`suggestedSet.ts`) uses the ladder set or
  works one out from stats and learnset (`generated`, always label it), and
  `legalFormes` feeds the pickers; never list only `usage.mons` there. Unproven
  mons still carry the usage prior, except formes the ladder is too old to know
  (`useNewFormes`). Tests that run a whole build need a long timeout: CI is
  several times slower and a timeout there blocks the deploy. Doubles only. Judge
  scoring changes with `planPreview` against real tournament teams that carry
  the targets (2026-12: better than a random tournament team ~90% of the time),
  AND read the teams: that number missed Final Gambit counting as a free KO.
- App-wide game mode: `src/app/settings.ts` (`useSettings().gameMode`,
  persisted). ANY new damage-calc consumer must pass it as `gameType`
  (spread penalties differ); combined-damage/partner UI is doubles-only.
  `useUsage()` is mode-aware: Singles serves `usage/<reg>-singles.json`
  (format `gen9championsbssreg<x>`; built best-effort by data:usage), falling
  back to doubles — check `isSinglesData(lookup)`. Tournament data is
  doubles-only.
- Navigation is hash-based via the zustand store in `src/app/store.ts`
  (`#teams/<id>/<slot>`, `#teams/<id>/preview`, `#teams/build`, `#calc[/sweep]`, `#dex/<speciesId>[/<forme>]`,
  `#meta/<segment>/<mon>`, `#meta/threats/browse`, `#meta/speed/ladder`, `#draft/<id>/plan[/lines|speed|matchups]` = phone tabs
  of the bring planner, desktop shows all of them at once) — no router library;
  extend the store, don't add one. The Meta tab's team selection
  (`metaTeamId`) also lives there so Speed and Threats agree. Forward navigation PUSHES
  history (browser/phone back pops one nested level; popstate re-parses) —
  any NEW nested screen must live in this store, not component-local state,
  or the back button won't see it.
- Legality: build the context once via `lookup.legalityContext()` and call
  `setViolations`/`teamViolations` (`src/engine/legality.ts`); render results as
  ambient red badges, never modals.
- To visually verify UI work: `npm run dev`, then
  `node scripts/shoot.mjs "http://localhost:5173/?seed#teams/demo-team" out.png --full`
  (drives system Edge via playwright-core and prints page console errors —
  plain `msedge --headless --screenshot` renders but IndexedDB screens stay blank).
  `?seed` recreates the demo team (`src/dev/seed.ts`), id `demo-team`.
