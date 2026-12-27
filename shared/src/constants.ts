import type { ShipTemplate } from './types/common.js';
import type {
  AbilityId,
  AbilityTier,
  ArenaThemeId,
  BattleRoyaleDensity,
  CommanderAbilityMetadata,
  CommanderId,
  CommanderMetadata,
  CommanderModeId,
  GameModeConfig,
  GameModeId,
  TeamId
} from './types/extensions.js';

export const ROOM_CODE_LENGTH = 4;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Short, easy-to-remember maritime words without ambiguous characters (no O or I).
 * Combined with two digits from 2-9 (no 0 or 1), e.g. KURS-42, WAVE-29, HELM-73.
 */
export const LOBBY_PASSWORD_WORDS: readonly string[] = [
  'KURS',
  'WAVE',
  'HELM',
  'KEEL',
  'MAST',
  'DECK',
  'REEF',
  'GALE',
  'HULL',
  'CREW',
  'WAKE',
  'CAPE',
  'GULF',
  'SURGE',
  'STERN',
  'FLARE',
  'RADAR',
  'NAVAL',
  'FLEET',
  'CREST',
  'TACK',
  'YACHT',
  'BARK',
  'JADE'
] as const;

export const LOBBY_PASSWORD_DIGITS = '23456789';

export function generateReadableLobbyPassword(rng: () => number = Math.random): string {
  const wordIdx = Math.floor(rng() * LOBBY_PASSWORD_WORDS.length);
  const word = LOBBY_PASSWORD_WORDS[wordIdx] ?? 'KURS';
  const d1 = LOBBY_PASSWORD_DIGITS[Math.floor(rng() * LOBBY_PASSWORD_DIGITS.length)] ?? '4';
  const d2 = LOBBY_PASSWORD_DIGITS[Math.floor(rng() * LOBBY_PASSWORD_DIGITS.length)] ?? '2';
  return `${word}-${d1}${d2}`;
}

export const MAX_SPECTATORS_PER_ROOM = 8;
export const SHARED_ARENA_BOARD_ID = 'arena';

export const MIN_BOARD_SIZE = 8;
export const MAX_BOARD_SIZE = 30;
export const CUSTOM_BOARD_SIZES = [10, 12, 14, 18, 22, 26, 30] as const;
export const BATTLE_ROYALE_DENSITIES: readonly BattleRoyaleDensity[] = ['compact', 'spacious'] as const;
export const DEFAULT_BATTLE_ROYALE_DENSITY: BattleRoyaleDensity = 'compact';
export const BATTLE_ROYALE_BOARD_SIZES = [18, 20, 22, 24, 26, 30] as const;
export const TURN_TIMER_PRESETS = [0, 20, 30, 45, 60, 90] as const;

/**
 * Computes the dynamic Battle Royale arena size based on active player count and chosen density:
 * - 3 players: compact 18x18 | spacious 22x22
 * - 4 players: compact 20x20 | spacious 26x26
 * - 5-6 players: compact 24x24 | spacious 30x30
 */
export function computeBattleRoyaleBoardSize(
  playerCount: number,
  density: BattleRoyaleDensity = DEFAULT_BATTLE_ROYALE_DENSITY
): number {
  const clampedPlayers = Math.max(3, Math.min(6, Math.round(playerCount)));
  if (clampedPlayers <= 3) {
    return density === 'spacious' ? 22 : 18;
  }
  if (clampedPlayers === 4) {
    return density === 'spacious' ? 26 : 20;
  }
  return density === 'spacious' ? 30 : 24;
}

export const ARENA_THEME_IDS: readonly ArenaThemeId[] = [
  'ocean',
  'caribbean',
  'arctic',
  'sunset'
] as const;
export const DEFAULT_ARENA_THEME: ArenaThemeId = 'ocean';

export const TEAM_IDS: readonly TeamId[] = ['alpha', 'bravo'] as const;
export const TEAM_LABELS: Record<TeamId, string> = {
  alpha: 'Flotte Alpha',
  bravo: 'Flotte Bravo'
};

export const MIRAGE_MAX_RELOCATE_DISTANCE = 2;
export const MIRAGE_PHANTOM_RELOCATE_DISTANCE = 5;
export const MIRAGE_MAX_ACTIVE_DECOYS = 2;
export const AEGIS_JAMMING_RADIUS = 2;
export const AEGIS_MINE_ENERGY_DRAIN = 30;
export const AEGIS_EMP_ENERGY_DRAIN = 20;
export const AEGIS_CLUSTER_EMP_DRAIN = 25;
export const VALKYRIE_SONAR_RADIUS = 1; // 3x3 sector around center
export const VALKYRIE_ORBITAL_RADIUS = 2; // 5x5 sector around center

export const MAP_PING_TTL_MS = 4500;
export const MAP_PING_COOLDOWN_MS = 1500;

export const CHAT_MAX_LENGTH = 240;
export const CHAT_HISTORY_LIMIT = 60;
export const CHAT_RATE_LIMIT_MS = 500;

export const BOT_TURN_SWITCH_MIN_MS = 5800;
export const BOT_TURN_SWITCH_MAX_MS = 6400;
export const BOT_THINK_MIN_MS = 1800;
export const BOT_THINK_MAX_MS = 2500;
export const BOT_ABILITY_EXTRA_MIN_MS = 350;
export const BOT_ABILITY_EXTRA_MAX_MS = 700;
export const BOT_POST_ABILITY_MIN_MS = 600;
export const BOT_POST_ABILITY_MAX_MS = 950;

export const GERMAN_BOT_NAMES: readonly string[] = [
  'Jonas',
  'Leon',
  'Finn',
  'Paul',
  'Felix',
  'Tim',
  'Niklas',
  'Tobias',
  'Moritz',
  'Fabian',
  'Philipp',
  'Erik',
  'Ben',
  'Noah',
  'David',
  'Anna',
  'Laura',
  'Lea',
  'Hannah',
  'Lena',
  'Sarah',
  'Lisa',
  'Sophie',
  'Marie',
  'Clara',
  'Emma',
  'Mia',
  'Nina',
  'Katharina',
  'Jana'
] as const;

export const STANDARD_FLEET: ShipTemplate[] = [
  { id: 'carrier', shipClass: 'CVN', name: 'Flugzeugträger', length: 5, isFlagship: true },
  { id: 'battleship', shipClass: 'BB', name: 'Schlachtschiff', length: 4 },
  { id: 'cruiser', shipClass: 'CG', name: 'Kreuzer', length: 3 },
  { id: 'submarine', shipClass: 'SSN', name: 'Jagd-U-Boot', length: 3 },
  { id: 'destroyer', shipClass: 'DDG', name: 'Zerstörer', length: 2 }
];

/**
 * Balanced 2D ship shape fleets per commander (every fleet has 5 ships & exactly 17 hit points,
 * matching STANDARD_FLEET's 5+4+3+3+2 = 17).
 */
export const COMMANDER_FLEETS: Record<CommanderId, ShipTemplate[]> = {
  // Ironclad: Armored L-Battlecruiser (5, Flagship) + 2x2 Fortress (4) + 3 + 3 + 2 = 17
  ironclad: [
    {
      id: 'ironclad_l_cruiser',
      shipClass: 'BB',
      name: 'Gepanzerter L-Kreuzer',
      length: 5,
      isFlagship: true,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 3, dy: 0 },
        { dx: 0, dy: 1 }
      ]
    },
    {
      id: 'ironclad_fortress',
      shipClass: 'CVN',
      name: '2×2-Festungsschiff',
      length: 4,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 0, dy: 1 },
        { dx: 1, dy: 1 }
      ]
    },
    { id: 'cruiser', shipClass: 'CG', name: 'Begleitkreuzer', length: 3 },
    { id: 'submarine', shipClass: 'SSN', name: 'Jagd-U-Boot', length: 3 },
    { id: 'destroyer', shipClass: 'DDG', name: 'Zerstörer', length: 2 }
  ],

  // Valkyrie: T-Recon Carrier (5, Flagship) + narrow fast ships (4 + 3 + 3 + 2) = 17
  valkyrie: [
    {
      id: 'valkyrie_t_carrier',
      shipClass: 'CVN',
      name: 'T-Aufklärungsträger',
      length: 5,
      isFlagship: true,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 1, dy: 1 },
        { dx: 1, dy: 2 }
      ]
    },
    { id: 'battleship', shipClass: 'BB', name: 'Abfangkreuzer', length: 4 },
    { id: 'cruiser', shipClass: 'CG', name: 'Aufklärer', length: 3 },
    { id: 'submarine', shipClass: 'SSN', name: 'Jagd-U-Boot', length: 3 },
    { id: 'destroyer', shipClass: 'DDG', name: 'Schnellboot', length: 2 }
  ],

  // Kraken: Plus/Cross Flagship (5, Flagship) + Z-Corsair (4) + 3 + 3 + 2 = 17
  kraken: [
    {
      id: 'kraken_cross_flagship',
      shipClass: 'CVN',
      name: 'Kreuz-Flaggschiff',
      length: 5,
      isFlagship: true,
      cells: [
        { dx: 1, dy: 0 },
        { dx: 0, dy: 1 },
        { dx: 1, dy: 1 },
        { dx: 2, dy: 1 },
        { dx: 1, dy: 2 }
      ]
    },
    {
      id: 'kraken_z_corsair',
      shipClass: 'BB',
      name: 'Z-Korsarenschiff',
      length: 4,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 1, dy: 1 },
        { dx: 2, dy: 1 }
      ]
    },
    { id: 'cruiser', shipClass: 'CG', name: 'Kaperfregatte', length: 3 },
    { id: 'submarine', shipClass: 'SSN', name: 'Korsaren-U-Boot', length: 3 },
    { id: 'destroyer', shipClass: 'DDG', name: 'Kanonenboot', length: 2 }
  ],

  // Mirage: S-Stealth Carrier (5, Flagship) + L-Stealth Cruiser (4) + L-Drone (3) + 3 + 2 = 17
  mirage: [
    {
      id: 'mirage_s_carrier',
      shipClass: 'CVN',
      name: 'S-Stealth-Träger',
      length: 5,
      isFlagship: true,
      cells: [
        { dx: 1, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 1, dy: 1 },
        { dx: 0, dy: 2 },
        { dx: 1, dy: 2 }
      ]
    },
    {
      id: 'mirage_l_cruiser',
      shipClass: 'BB',
      name: 'L-Stealth-Kreuzer',
      length: 4,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 0, dy: 1 }
      ]
    },
    {
      id: 'mirage_angle_drone',
      shipClass: 'CG',
      name: 'Winkel-Tarnschiff',
      length: 3,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 0, dy: 1 }
      ]
    },
    { id: 'submarine', shipClass: 'SSN', name: 'Tarn-U-Boot', length: 3 },
    { id: 'destroyer', shipClass: 'DDG', name: 'Schattenboot', length: 2 }
  ],

  // Aegis: U-Command Ship (5, Flagship) + Angle Escort (4) + Angle Corvette (3) + 3 + 2 = 17
  aegis: [
    {
      id: 'aegis_u_command',
      shipClass: 'CVN',
      name: 'U-Kommandoschiff',
      length: 5,
      isFlagship: true,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 0, dy: 1 },
        { dx: 1, dy: 1 },
        { dx: 2, dy: 1 }
      ]
    },
    {
      id: 'aegis_angle_escort',
      shipClass: 'BB',
      name: 'Winkel-Eskorte',
      length: 4,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 2, dy: 0 },
        { dx: 2, dy: 1 }
      ]
    },
    {
      id: 'aegis_angle_corvette',
      shipClass: 'CG',
      name: 'Winkel-Korvette',
      length: 3,
      cells: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 0, dy: 1 }
      ]
    },
    { id: 'submarine', shipClass: 'SSN', name: 'ECM-U-Boot', length: 3 },
    { id: 'destroyer', shipClass: 'DDG', name: 'Patrouillenboot', length: 2 }
  ]
};

export function getFleetForPlayer(
  config: Pick<GameModeConfig, 'fleet' | 'commanderShapesEnabled'>,
  commanderId?: CommanderId | null
): ShipTemplate[] {
  if (config.commanderShapesEnabled && commanderId && commanderId in COMMANDER_FLEETS) {
    return COMMANDER_FLEETS[commanderId].map((tmpl) => ({
      ...tmpl,
      ...(tmpl.cells ? { cells: tmpl.cells.map((c) => ({ ...c })) } : {})
    }));
  }
  return config.fleet.map((tmpl) => ({
    ...tmpl,
    ...(tmpl.cells ? { cells: tmpl.cells.map((c) => ({ ...c })) } : {})
  }));
}

export function getCommanderModeId(
  config: Pick<GameModeConfig, 'commanderAbilitiesEnabled' | 'commanderShapesEnabled'>
): CommanderModeId {
  if (config.commanderAbilitiesEnabled && config.commanderShapesEnabled) return 'full';
  if (config.commanderShapesEnabled) return 'shapes_only';
  if (config.commanderAbilitiesEnabled) return 'abilities_only';
  return 'none';
}

export function commanderModeToFlags(mode: CommanderModeId): {
  allowCommanders: boolean;
  commanderAbilitiesEnabled: boolean;
  commanderShapesEnabled: boolean;
} {
  switch (mode) {
    case 'none':
      return {
        allowCommanders: false,
        commanderAbilitiesEnabled: false,
        commanderShapesEnabled: false
      };
    case 'shapes_only':
      return {
        allowCommanders: true,
        commanderAbilitiesEnabled: false,
        commanderShapesEnabled: true
      };
    case 'abilities_only':
      return {
        allowCommanders: true,
        commanderAbilitiesEnabled: true,
        commanderShapesEnabled: false
      };
    case 'full':
      return {
        allowCommanders: true,
        commanderAbilitiesEnabled: true,
        commanderShapesEnabled: true
      };
  }
}

export const DEFAULT_CLASSIC_CONFIG: GameModeConfig = {
  modeId: 'classic_1v1',
  boardWidth: 10,
  boardHeight: 10,
  minPlayers: 2,
  maxPlayers: 2,
  teamsEnabled: false,
  sharedBoard: false,
  allowCommanders: true,
  commanderAbilitiesEnabled: true,
  commanderShapesEnabled: false,
  arenaTheme: DEFAULT_ARENA_THEME,
  allowSpectators: true,
  allowAdjacentShips: true,
  turnRule: 'streak_on_hit',
  turnTimerSeconds: 0,
  islandRatio: 0,
  minesEnabled: false,
  supplyCratesEnabled: false,
  storm: {
    enabled: false,
    shrinkEveryRounds: 0,
    damagePerTick: 0
  },
  fleet: STANDARD_FLEET
};

export const DEFAULT_TEAM_2V2_CONFIG: GameModeConfig = {
  modeId: 'team_2v2',
  boardWidth: 10,
  boardHeight: 10,
  minPlayers: 4,
  maxPlayers: 4,
  teamsEnabled: true,
  sharedBoard: false,
  allowCommanders: true,
  commanderAbilitiesEnabled: true,
  commanderShapesEnabled: false,
  arenaTheme: DEFAULT_ARENA_THEME,
  allowSpectators: true,
  allowAdjacentShips: true,
  turnRule: 'streak_on_hit',
  turnTimerSeconds: 45,
  islandRatio: 0.04,
  minesEnabled: false,
  supplyCratesEnabled: false,
  storm: {
    enabled: false,
    shrinkEveryRounds: 0,
    damagePerTick: 0
  },
  fleet: STANDARD_FLEET
};

export const DEFAULT_BATTLE_ROYALE_CONFIG: GameModeConfig = {
  modeId: 'battle_royale',
  boardWidth: 18,
  boardHeight: 18,
  minPlayers: 3,
  maxPlayers: 6,
  teamsEnabled: false,
  sharedBoard: true,
  allowCommanders: true,
  commanderAbilitiesEnabled: true,
  commanderShapesEnabled: false,
  arenaTheme: DEFAULT_ARENA_THEME,
  brDensity: DEFAULT_BATTLE_ROYALE_DENSITY,
  allowSpectators: true,
  allowAdjacentShips: true,
  turnRule: 'streak_on_hit',
  turnTimerSeconds: 30,
  islandRatio: 0.05,
  minesEnabled: true,
  supplyCratesEnabled: true,
  storm: {
    enabled: true,
    shrinkEveryRounds: 3,
    damagePerTick: 1,
    graceRounds: 3
  },
  fleet: STANDARD_FLEET
};

export const DEFAULT_CUSTOM_CONFIG: GameModeConfig = {
  ...DEFAULT_CLASSIC_CONFIG,
  modeId: 'custom'
};

export const GAME_MODE_PRESETS: Record<GameModeId, GameModeConfig> = {
  classic_1v1: DEFAULT_CLASSIC_CONFIG,
  team_2v2: DEFAULT_TEAM_2V2_CONFIG,
  battle_royale: DEFAULT_BATTLE_ROYALE_CONFIG,
  custom: DEFAULT_CUSTOM_CONFIG
};

export const DEFAULT_COMMANDER_ID: CommanderId = 'ironclad';

export const COMMANDER_CATALOG: CommanderMetadata[] = [
  (() => {
    const abilities = [
      {
        id: 'armor_plate',
        tier: 1,
        name: 'Reaktiv-Panzerung',
        description:
          'Verpasst 1 intakten eigenen Schiffssegment eine Panzerplatte, die den nächsten gegnerischen Treffer abwehrt.',
        energyCost: 25,
        cooldownTurns: 1,
        targetPattern: 'own_intact_ship_cell',
        requiresTargetBoard: false
      },
      {
        id: 'emergency_repair',
        tier: 2,
        name: 'Notfall-Reparatur',
        description:
          'Heilt 1 beschädigtes Segment eines noch nicht versenkten eigenen Schiffs.',
        energyCost: 55,
        cooldownTurns: 2,
        targetPattern: 'own_damaged_cell',
        requiresTargetBoard: false
      },
      {
        id: 'fortress_overdrive',
        tier: 3,
        name: 'Festungs-Protokoll',
        description:
          'Heilt bis zu 2 beschädigte eigene Schiffssegmente gleichzeitig und aktiviert Flaggschiff-Schild sowie Reaktiv-Panzerung.',
        energyCost: 90,
        cooldownTurns: 4,
        targetPattern: 'self',
        requiresTargetBoard: false
      }
    ] as const satisfies readonly [
      CommanderAbilityMetadata,
      CommanderAbilityMetadata,
      CommanderAbilityMetadata
    ];
    return {
      id: 'ironclad' as const,
      name: 'Admiral „Ironclad“',
      roleTitle: 'Admiral',
      codename: 'IRONCLAD',
      accentColor: '#38bdf8',
      maxEnergy: 120,
      startingEnergy: 25,
      energyGainPerTurn: 15,
      energyGainPerHit: 20,
      hitEnergyMultiplier: 1.0,
      passiveName: 'Flaggschiff-Panzerung',
      passiveDescription:
        'Das Flaggschiff absorbiert den ersten gegnerischen Treffer ohne Schaden.',
      abilities,
      activeAbility: abilities[1],
      fleetSummary: 'L-Kreuzer (5) · 2×2-Festung (4) · 3 · 3 · 2'
    };
  })(),
  (() => {
    const abilities = [
      {
        id: 'recon_ping',
        tier: 1,
        name: '2×2-Aufklärungs-Ping',
        description:
          'Scannt einen kompakten 2×2-Sektor und meldet die genaue Anzahl ungetroffener Schiffssegmente.',
        energyCost: 25,
        cooldownTurns: 1,
        targetPattern: 'area_2x2',
        requiresTargetBoard: true
      },
      {
        id: 'sonar_sweep',
        tier: 2,
        name: '3×3-Sonar-Sweep',
        description:
          'Scannt einen 3×3-Sektor und meldet nur die Anzahl ungetroffener Schiffssegmente (Fog-of-War-sicher).',
        energyCost: 50,
        cooldownTurns: 2,
        targetPattern: 'area_3x3',
        requiresTargetBoard: true
      },
      {
        id: 'orbital_recon',
        tier: 3,
        name: 'Tiefen-Satellitenscan',
        description:
          'Scannt einen großen 5×5-Sektor, klärt bis zu 3 freie Wasserfelder auf und erzielt 1 Präzisions-Luftschlag auf ein geortetes Schiff.',
        energyCost: 90,
        cooldownTurns: 4,
        targetPattern: 'area_5x5',
        requiresTargetBoard: true
      }
    ] as const satisfies readonly [
      CommanderAbilityMetadata,
      CommanderAbilityMetadata,
      CommanderAbilityMetadata
    ];
    return {
      id: 'valkyrie' as const,
      name: 'Kapitänin „Valkyrie“',
      roleTitle: 'Kapitänin',
      codename: 'VALKYRIE',
      accentColor: '#22d3ee',
      maxEnergy: 120,
      startingEnergy: 25,
      energyGainPerTurn: 15,
      energyGainPerHit: 20,
      hitEnergyMultiplier: 1.0,
      passiveName: 'Trümmer-Aufklärung',
      passiveDescription:
        'Versenkte gegnerische Schiffe decken automatisch alle angrenzenden Nachbarfelder auf.',
      abilities,
      activeAbility: abilities[1],
      fleetSummary: 'T-Träger (5) · Schnelle Linienflotte (4 · 3 · 3 · 2)'
    };
  })(),
  (() => {
    const abilities = [
      {
        id: 'double_shot',
        tier: 1,
        name: 'Doppelschuss-Salve',
        description:
          'Feuert 2 präzise Granaten gleichzeitig auf benachbarte Zielfelder ab (mit R / Rechtsklick drehbar).',
        energyCost: 30,
        cooldownTurns: 1,
        targetPattern: 'line_2',
        requiresTargetBoard: true
      },
      {
        id: 'cross_salvo',
        tier: 2,
        name: 'Kreuz-Streusalve',
        description: 'Feuert eine 5-Felder-Kreuzsalve (Zentrum + 4 Nachbarn) auf das Zielfeld ab.',
        energyCost: 70,
        cooldownTurns: 3,
        targetPattern: 'cross_5',
        requiresTargetBoard: true
      },
      {
        id: 'broadside_barrage',
        tier: 3,
        name: '3×3-Breitseiten-Sperrfeuer',
        description:
          'Feuert ein verheerendes 3×3-Flächen-Sperrfeuer auf bis zu 9 unbeschossene Felder gleichzeitig ab.',
        energyCost: 100,
        cooldownTurns: 4,
        targetPattern: 'area_3x3_strike',
        requiresTargetBoard: true
      }
    ] as const satisfies readonly [
      CommanderAbilityMetadata,
      CommanderAbilityMetadata,
      CommanderAbilityMetadata
    ];
    return {
      id: 'kraken' as const,
      name: 'Korsar „Kraken“',
      roleTitle: 'Korsar',
      codename: 'KRAKEN',
      accentColor: '#f97316',
      maxEnergy: 120,
      startingEnergy: 20,
      energyGainPerTurn: 15,
      energyGainPerHit: 20,
      hitEnergyMultiplier: 1.2,
      passiveName: 'Plünderer-Impuls',
      passiveDescription: 'Erhält +20 % zusätzliche Energie bei jedem Schiffstreffer.',
      abilities,
      activeAbility: abilities[1],
      fleetSummary: 'Kreuz-Flaggschiff (5) · Z-Korsar (4) · 3 · 3 · 2'
    };
  })(),
  (() => {
    const abilities = [
      {
        id: 'deploy_decoy',
        tier: 1,
        name: 'Holo-Köderboje',
        description:
          'Setzt im laufenden Gefecht eine zusätzliche versteckte Köderboje auf ein freies eigenes Wasserfeld (max. 2 aktiv).',
        energyCost: 25,
        cooldownTurns: 1,
        targetPattern: 'own_empty_cell',
        requiresTargetBoard: false
      },
      {
        id: 'evasive_maneuver',
        tier: 2,
        name: 'Ausweichmanöver',
        description: 'Verschiebt ein unbeschädigtes eigenes Schiff um bis zu 2 Felder.',
        energyCost: 55,
        cooldownTurns: 3,
        targetPattern: 'relocate_ship',
        requiresTargetBoard: false
      },
      {
        id: 'phantom_shift',
        tier: 3,
        name: 'Phantom-Tarnmanöver',
        description:
          'Verlegt ein unbeschädigtes eigenes Schiff um bis zu 5 Felder und hinterlässt eine scharfe Köderboje an der alten Position.',
        energyCost: 85,
        cooldownTurns: 4,
        targetPattern: 'relocate_ship_far',
        requiresTargetBoard: false
      }
    ] as const satisfies readonly [
      CommanderAbilityMetadata,
      CommanderAbilityMetadata,
      CommanderAbilityMetadata
    ];
    return {
      id: 'mirage' as const,
      name: 'Ingenieurin „Mirage“',
      roleTitle: 'Ingenieurin',
      codename: 'MIRAGE',
      accentColor: '#c084fc',
      maxEnergy: 120,
      startingEnergy: 25,
      energyGainPerTurn: 15,
      energyGainPerHit: 20,
      hitEnergyMultiplier: 1.0,
      passiveName: 'Köderboje',
      passiveDescription:
        'Platziert 1 Köderboje in der Aufstellungsphase. Zeigt beim Gegner „Treffer“, zählt aber nicht als Schiff.',
      abilities,
      activeAbility: abilities[1],
      fleetSummary: 'S-Träger (5) · L-Kreuzer (4) · Winkel (3) · 3 · 2'
    };
  })(),
  (() => {
    const abilities = [
      {
        id: 'ecm_scramble',
        tier: 1,
        name: 'EMP-Störimpuls',
        description:
          'Entzieht gegnerischen Kommandanten 20 Energie und löscht die neueste feindliche Sonar-Aufklärung auf deinem Gebiet.',
        energyCost: 25,
        cooldownTurns: 1,
        targetPattern: 'self',
        requiresTargetBoard: false
      },
      {
        id: 'sea_mine',
        tier: 2,
        name: 'Versteckte Seemine',
        description:
          'Platziert eine versteckte Seemine auf einem freien eigenen Wasserfeld. Entzieht dem Gegner bei Auslösung Energie und Bonus-Zug.',
        energyCost: 45,
        cooldownTurns: 2,
        targetPattern: 'own_empty_cell',
        requiresTargetBoard: false
      },
      {
        id: 'minefield_cluster',
        tier: 3,
        name: 'Minenfeld-Cluster',
        description:
          'Legt bis zu 3 versteckte Seeminen gleichzeitig im Kreuzmuster und entzieht gegnerischen Kommandanten sofort 25 Energie.',
        energyCost: 90,
        cooldownTurns: 4,
        targetPattern: 'cross_mine_cluster',
        requiresTargetBoard: false
      }
    ] as const satisfies readonly [
      CommanderAbilityMetadata,
      CommanderAbilityMetadata,
      CommanderAbilityMetadata
    ];
    return {
      id: 'aegis' as const,
      name: 'Taktiker „Aegis“',
      roleTitle: 'Taktiker',
      codename: 'AEGIS',
      accentColor: '#34d399',
      maxEnergy: 120,
      startingEnergy: 25,
      energyGainPerTurn: 15,
      energyGainPerHit: 20,
      hitEnergyMultiplier: 1.0,
      passiveName: 'ECM-Störfeld',
      passiveDescription:
        'Stört gegnerische Sonar-Scans im Umkreis des eigenen Flaggschiffs, solange es intakt ist.',
      abilities,
      activeAbility: abilities[1],
      fleetSummary: 'U-Kommandoschiff (5) · Winkel (4 & 3) · 3 · 2'
    };
  })()
];

export const COMMANDER_BY_ID: Record<CommanderId, CommanderMetadata> = COMMANDER_CATALOG.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<CommanderId, CommanderMetadata>
);

/**
 * Resolves a commander's ability by explicit abilityId or tier (1 | 2 | 3).
 * Falls back cleanly to Tier 2 (`activeAbility`) when neither is provided.
 */
export function resolveCommanderAbility(
  commanderId: CommanderId,
  selector?: { tier?: AbilityTier; abilityId?: AbilityId }
): CommanderAbilityMetadata | null {
  const meta = COMMANDER_BY_ID[commanderId];
  if (!meta) return null;
  if (selector?.abilityId) {
    return meta.abilities.find((a) => a.id === selector.abilityId) ?? null;
  }
  if (selector?.tier !== undefined) {
    return meta.abilities.find((a) => a.tier === selector.tier) ?? null;
  }
  return meta.activeAbility;
}
