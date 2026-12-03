/**
 * Regulation M-D roster for Pokémon Champions ranked battles.
 *
 * Sources (retrieved 2026-12-02):
 * - Pokémon Showdown champions mod (authoritative, machine-readable):
 *   https://github.com/smogon/pokemon-showdown/blob/master/data/mods/champions/formats-data.ts
 *   (species with a tier other than "Illegal" and no isNonstandard flag).
 *   Unlike the M-B → M-C rollover, M-C was NOT frozen into its own mod: both
 *   "[Gen 9 Champions] VGC 2026 Reg M-D" and "... Reg M-C" in config/formats.ts
 *   use the `champions` mod, and M-C is expressed as M-D plus a banlist. That
 *   banlist IS the M-C → M-D diff.
 * - Cross-checked against Serebii's Regulation M-D page (dates, all 24 newly
 *   usable species incl. Greninja (Battle Bond), the 3 Tatsugiri formes, the
 *   4 new mega lines and the 8 newly added items match the banlist exactly):
 *   https://www.serebii.net/pokemonchampions/rankedbattle/regulationm-d.shtml
 *
 * Changes over Reg M-C (strict superset — nothing was cut):
 * - +24 species, the first sub-legendaries: Latias, Latios, Heatran,
 *   Regirock/Regice/Registeel/Regigigas/Regieleki/Regidrago, Cobalion,
 *   Terrakion, Virizion, plus Porygon-Z, Grumpig, Flygon, Zangoose, Seviper,
 *   Kecleon, Cryogonal, Greninja-Bond, Dondozo, Tatsugiri (all 3 formes),
 *   Flamigo, Grafaiai.
 * - +4 mega lines: Latias, Latios, Heatran, Tatsugiri (one stone,
 *   Tatsugirinite, resolving per forme to Tatsugiri-Curly/-Droopy/-Stretchy-Mega).
 * - +8 items: Choice Band, Choice Specs, Assault Vest, Weakness Policy,
 *   Flame Orb, Toxic Orb, Mirror Herb, Adrenaline Orb (+ the 4 new stones).
 *   The item pool is global (vendor/champions-items.ts), so M-B/M-C list
 *   these in their own bannedItems.
 *
 * Notes:
 * - The mod now also marks Toxtricity-Low-Key and the Squawkabilly plumages
 *   legal (they were Illegal at M-C launch); they're included here.
 * - In-battle formes the mod lists (Castform-Sunny/-Rainy/-Snowy,
 *   Aegislash-Blade) are dropped — they aren't team-buildable.
 * - Meowstic-F inherits legality from the base `meowstic` entry in the mod and
 *   is listed explicitly, as in M-B/M-C.
 * - dateRange per Serebii: 2026-12-02 → 2027-03-03 (Seasons M-9 onward).
 * - Regenerate downstream JSON with `npm run data:all`.
 */

export const REGULATION_M_D = {
  id: 'm-d',
  label: 'Regulation M-D',
  dateRange: ['2026-12-02', '2027-03-03'] as [string, string],
  clauses: ['species', 'item'],
  bannedItems: [] as string[],

  // Species names as Showdown recognizes them (290 species).
  allowedSpecies: [
    'Venusaur', 'Charizard', 'Blastoise', 'Beedrill', 'Pidgeot', 'Arbok', 'Pikachu', 'Raichu',
    'Raichu-Alola', 'Clefable', 'Ninetales', 'Ninetales-Alola', 'Wigglytuff', 'Vileplume',
    'Persian', 'Persian-Alola', 'Perrserker', 'Arcanine', 'Arcanine-Hisui', 'Politoed',
    'Alakazam', 'Machamp', 'Victreebel', 'Slowbro', 'Slowbro-Galar', 'Slowking',
    'Slowking-Galar', 'Farfetch’d', 'Sirfetch’d', 'Gengar', 'Steelix', 'Rhyperior',
    'Kangaskhan', 'Starmie', 'Mr. Mime', 'Mr. Rime', 'Scizor', 'Kleavor', 'Pinsir', 'Tauros',
    'Tauros-Paldea-Combat', 'Tauros-Paldea-Blaze', 'Tauros-Paldea-Aqua', 'Gyarados', 'Ditto',
    'Vaporeon', 'Jolteon', 'Flareon', 'Espeon', 'Umbreon', 'Leafeon', 'Glaceon', 'Sylveon',
    'Porygon-Z', 'Aerodactyl', 'Snorlax', 'Dragonite', 'Meganium', 'Typhlosion',
    'Typhlosion-Hisui', 'Feraligatr', 'Ariados', 'Ampharos', 'Azumarill', 'Farigiraf',
    'Forretress', 'Gliscor', 'Qwilfish', 'Overqwil', 'Heracross', 'Weavile', 'Sneasler',
    'Mamoswine', 'Skarmory', 'Houndoom', 'Wyrdeer', 'Tyranitar', 'Sceptile', 'Blaziken',
    'Swampert', 'Pelipper', 'Gardevoir', 'Gallade', 'Sableye', 'Mawile', 'Aggron', 'Medicham',
    'Manectric', 'Roserade', 'Swalot', 'Sharpedo', 'Camerupt', 'Torkoal', 'Grumpig', 'Flygon',
    'Altaria', 'Zangoose', 'Seviper', 'Milotic', 'Castform', 'Kecleon', 'Banette', 'Chimecho',
    'Absol', 'Glalie', 'Froslass', 'Salamence', 'Metagross', 'Regirock', 'Regice', 'Registeel',
    'Latias', 'Latios', 'Torterra', 'Infernape', 'Empoleon', 'Staraptor', 'Luxray', 'Rampardos',
    'Bastiodon', 'Lopunny', 'Spiritomb', 'Garchomp', 'Lucario', 'Hippowdon', 'Toxicroak',
    'Abomasnow', 'Rotom', 'Rotom-Heat', 'Rotom-Wash', 'Rotom-Frost', 'Rotom-Fan', 'Rotom-Mow',
    'Heatran', 'Regigigas', 'Serperior', 'Emboar', 'Samurott', 'Samurott-Hisui', 'Watchog',
    'Liepard', 'Simisage', 'Simisear', 'Simipour', 'Musharna', 'Excadrill', 'Audino',
    'Conkeldurr', 'Scolipede', 'Whimsicott', 'Basculegion', 'Basculegion-F', 'Krookodile',
    'Scrafty', 'Cofagrigus', 'Runerigus', 'Garbodor', 'Zoroark', 'Zoroark-Hisui', 'Reuniclus',
    'Vanilluxe', 'Emolga', 'Eelektross', 'Chandelure', 'Beartic', 'Cryogonal', 'Stunfisk',
    'Stunfisk-Galar', 'Golurk', 'Hydreigon', 'Volcarona', 'Cobalion', 'Terrakion', 'Virizion',
    'Chesnaught', 'Delphox', 'Greninja', 'Greninja-Bond', 'Diggersby', 'Talonflame', 'Vivillon',
    'Pyroar', 'Floette-Eternal', 'Florges', 'Gogoat', 'Pangoro', 'Furfrou', 'Meowstic',
    'Meowstic-F', 'Aegislash', 'Aromatisse', 'Slurpuff', 'Malamar', 'Barbaracle', 'Dragalge',
    'Clawitzer', 'Heliolisk', 'Tyrantrum', 'Aurorus', 'Hawlucha', 'Dedenne', 'Goodra',
    'Goodra-Hisui', 'Klefki', 'Trevenant', 'Gourgeist', 'Gourgeist-Small', 'Gourgeist-Large',
    'Gourgeist-Super', 'Avalugg', 'Avalugg-Hisui', 'Noivern', 'Decidueye', 'Decidueye-Hisui',
    'Incineroar', 'Primarina', 'Toucannon', 'Crabominable', 'Lycanroc', 'Lycanroc-Midnight',
    'Lycanroc-Dusk', 'Toxapex', 'Mudsdale', 'Araquanid', 'Salazzle', 'Tsareena', 'Oranguru',
    'Passimian', 'Golisopod', 'Mimikyu', 'Drampa', 'Kommo-o', 'Rillaboom', 'Cinderace',
    'Inteleon', 'Corviknight', 'Thievul', 'Flapple', 'Appletun', 'Sandaconda', 'Toxtricity',
    'Toxtricity-Low-Key', 'Grapploct', 'Polteageist', 'Hatterene', 'Grimmsnarl', 'Alcremie',
    'Falinks', 'Pincurchin', 'Indeedee', 'Indeedee-F', 'Morpeko', 'Dragapult', 'Regieleki',
    'Regidrago', 'Meowscarada', 'Skeledirge', 'Quaquaval', 'Houndstone', 'Espathra', 'Dondozo',
    'Palafin', 'Arboliva', 'Scovillain', 'Bellibolt', 'Orthworm', 'Maushold', 'Baxcalibur',
    'Tatsugiri', 'Tatsugiri-Droopy', 'Tatsugiri-Stretchy', 'Pawmot', 'Squawkabilly',
    'Squawkabilly-Blue', 'Squawkabilly-Yellow', 'Squawkabilly-White', 'Flamigo', 'Garganacl',
    'Glimmora', 'Grafaiai', 'Mabosstiff', 'Gholdengo', 'Tinkaton', 'Armarouge', 'Ceruledge',
    'Kingambit', 'Annihilape', 'Sinistcha', 'Archaludon', 'Hydrapple',
  ],

  // Species allowed to mega evolve (83 entries = M-C's 77 + Latias, Latios,
  // Heatran, and Tatsugiri listed per forme: plain "Tatsugiri" resolves to
  // Tatsugiri-Curly-Mega, the other two to their own -Mega formes).
  allowedMegas: [
    'Venusaur', 'Charizard', 'Blastoise', 'Beedrill', 'Pidgeot', 'Raichu', 'Clefable',
    'Alakazam', 'Victreebel', 'Slowbro', 'Gengar', 'Steelix', 'Kangaskhan', 'Starmie',
    'Scizor', 'Pinsir', 'Gyarados', 'Aerodactyl', 'Dragonite', 'Meganium', 'Feraligatr',
    'Ampharos', 'Heracross', 'Skarmory', 'Houndoom', 'Tyranitar', 'Sceptile', 'Blaziken',
    'Swampert', 'Gardevoir', 'Gallade', 'Sableye', 'Mawile', 'Aggron', 'Medicham', 'Manectric',
    'Sharpedo', 'Camerupt', 'Altaria', 'Banette', 'Chimecho', 'Absol', 'Glalie', 'Froslass',
    'Salamence', 'Metagross', 'Latias', 'Latios', 'Staraptor', 'Lopunny', 'Garchomp',
    'Lucario', 'Abomasnow', 'Heatran', 'Emboar', 'Excadrill', 'Audino', 'Scolipede', 'Scrafty',
    'Eelektross', 'Chandelure', 'Golurk', 'Chesnaught', 'Delphox', 'Greninja', 'Pyroar',
    'Floette-Eternal', 'Meowstic', 'Meowstic-F', 'Malamar', 'Barbaracle', 'Dragalge',
    'Hawlucha', 'Crabominable', 'Golisopod', 'Drampa', 'Falinks', 'Scovillain', 'Baxcalibur',
    'Tatsugiri', 'Tatsugiri-Droopy', 'Tatsugiri-Stretchy', 'Glimmora',
  ],
};
