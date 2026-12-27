/**
 * Core domain types for the 20-Club Hex Territory War engine.
 * Strictly pure TypeScript — zero React or browser DOM dependencies
 * so the entire `src/engine/` directory can be moved to a backend server.
 */

export type MemberRole = 'hunter' | 'breaker' | 'bulwark' | 'normal'

export interface MemberConfig {
  id: string
  name: string
  basePower: number
  /** Optional custom serum count edited in Admin Editor; when omitted, follows rank-based default (30,26,22..2,1,0) */
  serums?: number
}

export interface RankedMember {
  member: MemberConfig
  rankInClub: number
  role: MemberRole
  /** Effective initial serum count (custom override if set, otherwise rank-based default) */
  serums: number
  /** Whether this member is scheduled to deploy into battle */
  deployed: boolean
}

export type ColorRing = 'red' | 'lightblue' | 'mint' | 'yellow'

export interface ClubConfig {
  id: string
  name: string
  color: string
  description: string
  members: MemberConfig[]
  /** Expected number of deployed members (default 40 / members.length; picks top-N by basePower unless customDeployedMemberIds is set) */
  deployCount?: number
  /** Explicit deployed member IDs when customized via [指定成員上陣]; null/undefined uses top deployCount by basePower */
  customDeployedMemberIds?: string[] | null
  /** Optional manual overrides for [獵影] (cap 2), [破陣] (cap 2), [鐵壁] (cap 1); undefined uses top-5 by basePower */
  roleAssignments?: Record<string, Exclude<MemberRole, 'normal'>>
}

export interface RankedClub {
  club: ClubConfig
  rank: number // 1..20
  totalPower: number
  /** Sum of basePower of currently deployed members (shown as 社團臨時戰力 in Admin Editor only) */
  deployedPower: number
  avgPower: number
  memberCount: number
  deployedCount: number
  ring: ColorRing
  rankedMembers: RankedMember[]
}

export type TerrainType = 'plain' | 'water' | 'forest'

export type RegionId =
  | 'center'
  | 'north'
  | 'northeast'
  | 'southeast'
  | 'south'
  | 'southwest'
  | 'northwest'

export type BuildingType =
  | 'valhalla'
  | 'club_hall'
  | 'strategic'
  | 'fortress'
  | 'clocktower'
  | 'dorm'

export interface BuildingSpec {
  type: BuildingType
  label: string
  hp: number
  points: number
  description: string
}

export interface HexBuildingConfig {
  id: string
  type: BuildingType
  name: string
  /** Optional assigned ring for the 20 club halls */
  hallRing?: ColorRing
}

export interface HexTileConfig {
  q: number
  r: number
  terrain: TerrainType
  region: RegionId
  /** Optional subtle biome variant for rendering fidelity */
  obstacleStyle?: 'water_blue' | 'water_dark' | 'forest_trees' | 'hills' | 'crags'
  building?: HexBuildingConfig
}

export interface PvpWinRateTier {
  id: string
  /** Inclusive lower bound of |A - B| / max(A, B), e.g., 0.05 for 5% */
  minGapRatio: number
  /** Exclusive upper bound (null means infinity) */
  maxGapRatio: number | null
  /** Win probability for the stronger unit (0.5 .. 1.0) */
  winChance: number
  label: string
}

export type FeatherFormula = 'remaining_percent' | 'total_percent'

export type MatchmakingDistanceMode = 'hex' | 'path'

export interface GameRulesConfig {
  matchDurationSeconds: number
  phase2UnlockSeconds: number
  moveSecondsPerHex: number

  initialFeathers: number
  featherNormalReduction: number
  featherHunterReduction: number
  featherDisableUnderSeconds: number
  featherFormula: FeatherFormula

  initialStamina: number
  minStamina: number

  pvpDurationSeconds: number
  pvpBulwarkFirstDurationSeconds: number
  pvpStaminaCost: number
  pvpWinRateTable: PvpWinRateTier[]

  siegeDurationSeconds: number
  siegeStaminaCost: number
  siegeBaseDamage: number
  siegeBreakerBonusDamage: number
  strategicBonusChance: number
  strategicBonusDamage: number

  freeRespawnSeconds: number
  freeRespawnLimit: number

  personalScoreKill: number
  personalScoreDeath: number
  personalScoreSiege: number

  buildings: Record<BuildingType, BuildingSpec>
  matchmakingDistanceMode: MatchmakingDistanceMode
  /** When true, randomly shuffles Club Hall placements strictly within each of the 4 color rings (skipping power-gap distance weighting) */
  randomizeClubHallPlacement?: boolean
  rngSeed: number
}

export type PowerDistributionPreset = 'balanced' | 'tiered' | 'superpower'

export interface FullConfigBundle {
  schemaVersion: 1
  title?: string
  exportedAt: string
  clubs: ClubConfig[]
  rules: GameRulesConfig
  mapTiles?: HexTileConfig[]
}

export type Language = 'zh-TW' | 'zh-CN'

export type DiplomacyRelation = 'ally' | 'neutral' | 'hostile'

export type AppMode = 'home' | 'setup' | 'admin' | 'spectate' | 'play'

export type SimulationMode = 'single' | 'ally_coalition'

export type AdminTab = 'clubs' | 'matchmaking' | 'map' | 'rules'

/** Active yield/cede directive where `fromClubId` evacuates so `toClubId` can normally attack and capture `buildingId` */
export interface YieldedBuildingOrder {
  buildingId: string
  fromClubId: string
  toClubId: string
}

export type TacticalOrderKind = 'attack' | 'defense'
export type TacticalOrderRole = 'hunter' | 'breaker' | 'bulwark' | 'member' | 'concentrated'

export interface UnitTacticalOrder {
  kind: TacticalOrderKind
  targetBuildingId: string
  roleBucket: 'hunter' | 'breaker' | 'bulwark' | 'member'
  concentrated: boolean
  /** True when explicitly assigned via [指定成員進攻]/[指定成員駐守]; unaffected by mass directives */
  manualSpecific?: boolean
}

export interface BuildingTacticalOrderSummary {
  kind: TacticalOrderKind
  targetBuildingId: string
  hunterAssigned: number
  hunterCap: number
  breakerAssigned: number
  breakerCap: number
  bulwarkAssigned: number
  bulwarkCap: number
  memberAssigned: number
  memberCap: number
  totalAssigned: number
  concentratedActive: boolean
  concentratedTargetCount: number
  remainingRouteHops: number
  /** True when attacking this target is blocked because the road from Club Spawn is not completely owned / cut off */
  attackRouteBlocked: boolean
}

export interface HomeHallAttackAlert {
  hallId: string
  hallName: string
  hp: number
  maxHp: number
  presentEnemyCount: number
  inboundEnemyCount: number
  attackers: {
    clubId: string
    clubName: string
    clubColor: string
    count: number
  }[]
}

export interface ClubMemberTacticalRosterItem {
  unitId: string
  name: string
  role: MemberRole
  rankInClub: number
  basePower: number
  effectivePower: number
  stamina: number
  maxStamina: number
  serums: number
  freeRespawnsUsed: number
  freeRespawnLimit: number
  respawnRemainingSeconds: number
  status: 'idle' | 'moving' | 'in_pvp' | 'sieging' | 'dead'
  currentBuildingId: string
  currentBuildingName: string
  assignedOrder: {
    kind: TacticalOrderKind
    targetBuildingId: string
    targetBuildingName: string
  } | null
}

export type ValhallaRouteMode = 'min_buildings' | 'min_hp'

/** Command protocol for simulation & future multiplayer server */
export type GameCommand =
  | { type: 'MOVE_UNIT'; unitId: string; targetBuildingId: string }
  | { type: 'USE_FEATHER'; unitId: string }
  | { type: 'USE_SERUM'; unitId: string }
  | { type: 'USE_RESPAWN_SKILL'; unitId: string }
  | { type: 'MANUAL_RESPAWN'; unitId: string }
  | { type: 'REQUEST_ALLY_YIELD'; requesterClubId: string; buildingId: string }
  | {
      type: 'CEDE_BUILDING_TO_ALLY'
      ownerClubId: string
      buildingId: string
      targetAllyClubId: string
    }
  | {
      type: 'SET_VALHALLA_SHORTEST_ROUTE'
      clubId: string
      enabled: boolean
      mode?: ValhallaRouteMode
    }
  | {
      type: 'ISSUE_TACTICAL_ORDER'
      clubId: string
      buildingId: string
      kind: TacticalOrderKind
      role: TacticalOrderRole
    }
  | {
      type: 'ASSIGN_UNIT_TACTICAL_ORDER'
      clubId: string
      unitId: string
      buildingId: string
      kind: TacticalOrderKind
    }
  | {
      type: 'CLEAR_UNIT_TACTICAL_ORDER'
      clubId: string
      unitId: string
    }
  | {
      type: 'CLEAR_TACTICAL_ORDERS'
      clubId: string
      buildingId?: string
    }
