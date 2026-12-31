import { decideAiCommandForUnit } from './ai'
import type { AiBuildingView, AiClubView, AiUnitView } from './ai'
import { rankAllClubs } from './clubs'
import {
  applyFeatherToMove,
  calcEffectivePower,
  calcSiegeDamage,
  deductStamina,
  resolvePvpDuel,
} from './combat'
import {
  areClubsAllied,
  buildEffectiveAttackPriorityOrder,
  computeBuildingHopDistances,
  computeValhallaDistances,
  findBuildingGraphRoute,
  findNearestDormsToHall,
  getClubRelationToFocus,
} from './diplomacy'
import type { DiplomacyConfig } from './diplomacy'
import { hexKey } from './hexMath'
import type { AxialCoord } from './hexMath'
import { runMatchmaking } from './matchmaking'
import type { MatchmakingResult } from './matchmaking'
import {
  buildBuildingAdjacencyGraph,
  buildTileLookup,
  findShortestPath,
  getConnectedOwnedBuildings,
  getReachableBuildingTargets,
  getValhallaCoreHexKeys,
} from './pathfinding'
import type { BuildingAdjacencyGraph, PathResult } from './pathfinding'
import { SeededRng } from './rng'
import type {
  BuildingTacticalOrderSummary,
  BuildingType,
  ClubConfig,
  ClubMemberTacticalRosterItem,
  GameCommand,
  GameRulesConfig,
  HexTileConfig,
  HomeHallAttackAlert,
  MemberRole,
  TacticalOrderKind,
  TacticalOrderRole,
  UnitTacticalOrder,
  ValhallaRouteMode,
  YieldedBuildingOrder,
} from './types'

export const SIM_TICK_SECONDS = 0.2
export const NO_OWNED_ROUTE_ERROR = '沒有路線到達此建築物, 請先佔領其中路線的建築物'

export type UnitStatus = 'idle' | 'moving' | 'in_pvp' | 'sieging' | 'dead'

export interface UnitRuntimeState {
  id: string
  clubId: string
  name: string
  role: MemberRole
  rankInClub: number
  basePower: number
  stamina: number
  feathers: number
  feathersUsed: number
  /** Remaining cooldown in seconds before [羽毛] can be used again (3s per use) */
  featherCooldownRemaining: number
  serums: number
  serumsUsed: number
  freeRespawnsUsed: number
  ironWallAvailable: boolean
  status: UnitStatus
  currentBuildingId: string
  /** Last owned building visited by this unit, used for tactical retreat when outmatched */
  lastOwnedBuildingId: string
  movePath: AxialCoord[]
  moveTotalSeconds: number
  moveRemainingSeconds: number
  targetBuildingId: string | null
  duelId: string | null
  siegeTimer: number
  respawnRemainingSeconds: number
  /** True after [血清] is used while waiting 2 seconds to revive (does not consume free [重生] charges) */
  serumRevivePending: boolean
  kills: number
  winStreak: number
  deaths: number
  siegeHits: number
  personalScore: number
  /** Active while a zero-revive Ally AI fights through buildings back to its Club Spawn until reconnected */
  inHomeBreakout: boolean
}

export interface BuildingQueueEntry {
  unitId: string
  name: string
  clubId: string
  clubName: string
  clubColor: string
  role: MemberRole
  basePower: number
  effectivePower: number
  stamina: number
  maxStamina: number
  status: UnitStatus
  remainingSeconds: number
  relationToFocus: 'same_club' | 'ally' | 'neutral' | 'hostile'
  manualOrderKind?: TacticalOrderKind | null
}

export interface BuildingQueuesSnapshot {
  buildingId: string
  attackQueue: BuildingQueueEntry[]
  defenseQueue: BuildingQueueEntry[]
  combatQueue: BuildingQueueEntry[]
}

export interface BuildingRuntimeState {
  id: string
  type: BuildingType
  name: string
  q: number
  r: number
  ownerClubId: string | null
  homeClubId: string | null
  hp: number
  maxHp: number
  points: number
  lastFlashAt: number
  lastFlashKind: 'pvp' | 'siege' | 'capture' | null
}

export interface ClubRuntimeState {
  id: string
  name: string
  color: string
  rank: number
  totalBasePower: number
  /** Combined basePower of the club's top 10 members (used for Ally auto-corridor yield priority) */
  top10BasePower: number
  homeHallId: string
  score: number
  eliminated: boolean
  eliminatedAt: number | null
  ownedBuildingIds: Set<string>
  strategicCount: number
  totalKills: number
  totalDeaths: number
  totalSiegeHits: number
  totalFeathersUsed: number
  totalSerumsUsed: number
}

export interface PvpDuelState {
  id: string
  buildingId: string
  unitAId: string
  unitBId: string
  remainingSeconds: number
  totalSeconds: number
  ironWallTriggered: boolean
}

export type BattleEventKind =
  | 'phase'
  | 'capture'
  | 'valhalla'
  | 'elimination'
  | 'diplomacy'
  | 'pvp'
  | 'system'

export interface BattleEvent {
  id: number
  timeSeconds: number
  kind: BattleEventKind
  message: string
  clubColor?: string
  buildingId?: string
}

export interface CommandResult {
  ok: boolean
  reason?: string
}

export interface MovingUnitVisual {
  unitId: string
  clubId: string
  clubColor: string
  role: MemberRole
  isControlled: boolean
  from: AxialCoord
  to: AxialCoord
  t: number
}

export interface BuildingVisualState {
  id: string
  q: number
  r: number
  ownerClubId: string | null
  ownerColor: string | null
  hp: number
  maxHp: number
  occupantCount: number
  clubOccupants: { clubId: string; color: string; count: number }[]
  hasActivePvp: boolean
  hasActiveSiege: boolean
  flashAge: number
  flashKind: 'pvp' | 'siege' | 'capture' | null
  isProtectedHall: boolean
  containsControlledUnit: boolean
  /** Diplomatic relation tag for Club Halls relative to focusClub: [本社團] / [盟友] / [中立] / [敵對] */
  hallRelationToFocus?: 'self' | 'ally' | 'neutral' | 'hostile'
  /** Club name & total BASE power (not effective power) shown above Club Spawn buildings */
  hallClubName?: string
  hallClubTotalBasePower?: number
  hallClubColor?: string
  /** True when this building is the focusClub's own Club Hall and is currently under enemy attack */
  isFocusHallUnderAttack?: boolean
}

export interface BattleRenderSnapshot {
  elapsedSeconds: number
  phase2Active: boolean
  buildings: Record<string, BuildingVisualState>
  /** Hex key ("q,r") -> club hex color for captured buildings, connecting plain roads, and Valhalla's 6 outer plains */
  tileOwnerColors: Record<string, string>
  movingUnits: MovingUnitVisual[]
  controlledUnitId: string | null
  controlledReachableTargets: Set<string>
  /** Active warning payload whenever the focusClub's own Club Hall is under enemy attack */
  homeHallAlert: HomeHallAttackAlert | null
}

export interface SimulationOptions {
  controlledUnitId?: string | null
  aiEnabled?: boolean
  diplomacy?: DiplomacyConfig | null
}

/**
 * Pure TypeScript, zero-DOM deterministic simulation engine for the 20-Club Hex Territory War.
 * Fixed timestep (0.2s) + SeededRng guarantees bit-for-bit reproducible runs at any playback speed.
 */
export class SimulationEngine {
  readonly rules: GameRulesConfig
  readonly mapTiles: readonly HexTileConfig[]
  readonly tileLookup: Map<string, HexTileConfig>
  readonly graph: BuildingAdjacencyGraph
  readonly matchmaking: MatchmakingResult
  readonly rng: SeededRng
  readonly diplomacy: DiplomacyConfig | null

  tickCount = 0
  elapsedSeconds = 0
  phase2Active = false
  finished = false
  finishReason: 'time_up' | 'last_club_standing' | null = null

  controlledUnitId: string | null
  aiEnabled: boolean

  clubs: Record<string, ClubRuntimeState> = {}
  clubOrder: string[] = []
  buildings: Record<string, BuildingRuntimeState> = {}
  buildingOrder: string[] = []
  units: Record<string, UnitRuntimeState> = {}
  unitOrder: string[] = []
  duels: Record<string, PvpDuelState> = {}

  events: BattleEvent[] = []
  private nextEventId = 1
  private nextDuelSeq = 1
  private pathCache = new Map<string, PathResult | null>()

  // Precomputed strategic topology for Valhalla-first, Defense, Priority Target & Diplomacy AI
  readonly valhallaId: string
  readonly valhallaDistById: Record<string, number>
  readonly clubHallDistById: Record<string, Record<string, number>> = {}
  focusAttackPriorityClubIds: string[] = []
  focusAttackPriorityAutoRandomized = false
  readonly clubFrontDorms: Record<string, Set<string>> = {}
  readonly clubValhallaRouteIds: Record<string, Set<string>> = {}
  readonly hostileValhallaCorridorIds = new Set<string>()
  readonly coalitionValhallaCorridorIds = new Set<string>()
  /** Active yield/cede orders: `fromClubId` evacuates (ownership & HP intact) so `toClubId` can normally attack & capture */
  readonly yieldedBuildings = new Map<string, YieldedBuildingOrder>()
  /** Clubs with an active Valhalla route tactical order (75% AI follow until Valhalla captured) */
  readonly valhallaShortestRouteOrderClubIds = new Set<string>()
  /** Selected Valhalla route mode per club ('min_buildings' | 'min_hp') */
  readonly valhallaRouteModeByClub = new Map<string, ValhallaRouteMode>()
  /** Explicit per-unit tactical follow directives (single role or 75% concentrated attack/defense) */
  readonly unitTacticalOrders = new Map<string, UnitTacticalOrder>()
  /** Tracks which building currently holds an active 75% [集中進攻] / [集中回防] directive per club */
  readonly concentratedOrderByClub = new Map<
    string,
    { kind: TacticalOrderKind; targetBuildingId: string }
  >()
  /** Enemy/neutral Club Halls yielded by Allies to Focus Club under [集中進攻]; Allies never return to attack them */
  readonly clubHallYieldedToFocus = new Set<string>()
  private focusHallAlertActive = false
  private lastFocusHallAlertLogAt = -999

  // Precomputed road hex keys & direct plain-road paths for each adjacent building edge + Valhalla's 6 surrounding plain hexes
  private edgeRoadHexes: { fromId: string; toId: string; hexKeys: string[] }[] = []
  private directEdgePathMap = new Map<string, AxialCoord[]>()
  private edgeStepCountMap = new Map<string, number>()
  private valhallaOuterHexKeys: string[] = []
  private valhallaCoreHexKeySet = new Set<string>()

  // Telemetry counters for balance reports
  valhallaCaptures = 0
  totalPvpResolved = 0
  totalSiegeHits = 0
  totalBuildingCaptures = 0
  private staminaSumSamples = 0
  private staminaCountSamples = 0

  constructor(
    clubsConfig: readonly ClubConfig[],
    mapTiles: readonly HexTileConfig[],
    rules: GameRulesConfig,
    options: SimulationOptions = {},
  ) {
    this.rules = rules
    this.mapTiles = mapTiles
    this.tileLookup = buildTileLookup(mapTiles)
    this.graph = buildBuildingAdjacencyGraph(mapTiles)
    this.matchmaking = runMatchmaking(clubsConfig, mapTiles, rules.matchmakingDistanceMode, {
      randomizeWithinRings: Boolean(rules.randomizeClubHallPlacement),
      rngSeed: rules.rngSeed,
    })
    this.rng = new SeededRng(rules.rngSeed)
    this.controlledUnitId = options.controlledUnitId ?? null
    this.aiEnabled = options.aiEnabled ?? true
    this.diplomacy = options.diplomacy ?? null

    const { valhallaTile, outerHexKeys, coreHexKeys } = getValhallaCoreHexKeys(this.tileLookup)
    this.valhallaId = valhallaTile?.building?.id ?? 'b_0_0'
    this.valhallaDistById = computeValhallaDistances(this.graph, this.valhallaId)
    this.valhallaOuterHexKeys = Array.from(outerHexKeys)
    this.valhallaCoreHexKeySet = coreHexKeys

    this.initializeWorld(clubsConfig)
    this.precomputeStrategicTopology()
    this.precomputeEdgeRoadHexes()
  }

  private initializeWorld(clubsConfig: readonly ClubConfig[]): void {
    for (const tile of this.mapTiles) {
      if (!tile.building) continue
      const spec = this.rules.buildings[tile.building.type]
      const bState: BuildingRuntimeState = {
        id: tile.building.id,
        type: tile.building.type,
        name: tile.building.name,
        q: tile.q,
        r: tile.r,
        ownerClubId: null,
        homeClubId: null,
        hp: spec.hp,
        maxHp: spec.hp,
        points: spec.points,
        lastFlashAt: -99,
        lastFlashKind: null,
      }
      this.buildings[bState.id] = bState
      this.buildingOrder.push(bState.id)
    }

    const rankedClubs = rankAllClubs(clubsConfig)
    for (const rc of rankedClubs) {
      const assignment = this.matchmaking.assignmentByClubId[rc.club.id]
      const homeHallId = assignment?.hall.buildingId ?? ''
      const top10BasePower = rc.rankedMembers
        .slice(0, 10)
        .reduce((sum, rm) => sum + Math.max(0, rm.member.basePower), 0)
      const clubState: ClubRuntimeState = {
        id: rc.club.id,
        name: rc.club.name,
        color: rc.club.color,
        rank: rc.rank,
        totalBasePower: rc.totalPower,
        top10BasePower,
        homeHallId,
        score: 0,
        eliminated: false,
        eliminatedAt: null,
        ownedBuildingIds: new Set<string>(),
        strategicCount: 0,
        totalKills: 0,
        totalDeaths: 0,
        totalSiegeHits: 0,
        totalFeathersUsed: 0,
        totalSerumsUsed: 0,
      }

      if (homeHallId && this.buildings[homeHallId]) {
        const hall = this.buildings[homeHallId]
        hall.ownerClubId = clubState.id
        hall.homeClubId = clubState.id
        clubState.ownedBuildingIds.add(homeHallId)
        clubState.score += hall.points
      }

      this.clubs[clubState.id] = clubState
      this.clubOrder.push(clubState.id)

      for (const rm of rc.rankedMembers) {
        if (!rm.deployed) continue
        const unit: UnitRuntimeState = {
          id: rm.member.id,
          clubId: clubState.id,
          name: rm.member.name,
          role: rm.role,
          rankInClub: rm.rankInClub,
          basePower: rm.member.basePower,
          stamina: this.rules.initialStamina,
          feathers: this.rules.initialFeathers,
          feathersUsed: 0,
          featherCooldownRemaining: 0,
          serums: rm.serums,
          serumsUsed: 0,
          freeRespawnsUsed: 0,
          ironWallAvailable: rm.role === 'bulwark',
          status: 'idle',
          currentBuildingId: homeHallId,
          lastOwnedBuildingId: homeHallId,
          movePath: [],
          moveTotalSeconds: 0,
          moveRemainingSeconds: 0,
          targetBuildingId: null,
          duelId: null,
          siegeTimer: 0,
          respawnRemainingSeconds: 0,
          serumRevivePending: false,
          kills: 0,
          winStreak: 0,
          deaths: 0,
          siegeHits: 0,
          personalScore: 0,
          inHomeBreakout: false,
        }
        this.units[unit.id] = unit
        this.unitOrder.push(unit.id)
      }
    }

    this.pushEvent(
      'system',
      `戰局開始！20 組社團共 ${this.unitOrder.length} 名成員完成集結（默認進攻英靈殿與未佔領建築，安全期內社團大廳受保護）。`,
    )
  }

  private precomputeStrategicTopology(): void {
    for (const cId of this.clubOrder) {
      const c = this.clubs[cId]
      if (!c.homeHallId) continue
      this.clubFrontDorms[cId] = findNearestDormsToHall(this.graph, c.homeHallId, 2)
      this.clubHallDistById[cId] = computeBuildingHopDistances(this.graph, c.homeHallId)

      const route = findBuildingGraphRoute(this.graph, c.homeHallId, this.valhallaId)
      const routeSet = new Set<string>()
      for (const bId of route) {
        if (bId !== c.homeHallId) routeSet.add(bId)
      }
      this.clubValhallaRouteIds[cId] = routeSet

      const rel = getClubRelationToFocus(cId, this.diplomacy)
      if (rel === 'hostile') {
        for (const bId of routeSet) this.hostileValhallaCorridorIds.add(bId)
      } else if (rel === 'self' || rel === 'ally') {
        for (const bId of routeSet) this.coalitionValhallaCorridorIds.add(bId)
      }
    }

    // Build focus club's AI attack priority order:
    // - Top 4 clubs (rank 1..4): use user-configured order (or hostile-first fallback)
    // - Rank 5..20 clubs: automatically randomize order among non-ally (hostile/neutral) clubs
    this.focusAttackPriorityClubIds = []
    this.focusAttackPriorityAutoRandomized = false
    if (this.diplomacy?.focusClubId) {
      const focusClub = this.clubs[this.diplomacy.focusClubId]
      if (focusClub) {
        const isTop4 = focusClub.rank <= 4
        this.focusAttackPriorityAutoRandomized = !isTop4
        const priorityRng = new SeededRng((this.rules.rngSeed ^ 0x5f3759df) >>> 0)
        this.focusAttackPriorityClubIds = buildEffectiveAttackPriorityOrder(
          focusClub.id,
          this.clubOrder,
          this.diplomacy.relations,
          isTop4,
          this.diplomacy.attackPriorityClubIds,
          priorityRng,
        )
        if (this.focusAttackPriorityClubIds.length > 0) {
          const topNames = this.focusAttackPriorityClubIds
            .slice(0, 3)
            .map((id, i) => `#${i + 1} ${this.clubs[id]?.name ?? id}`)
            .join(' → ')
          this.pushEvent(
            'diplomacy',
            `[戰術目標] 「${focusClub.name}」AI 優先進攻次序${!isTop4 ? '（系統自動隨機）' : ''}：${topNames}（若英靈殿未被佔領，將先奪英靈殿再往該社團推進）。`,
            focusClub.color,
          )
        }
      }
    }
  }

  /** Returns the highest-priority non-eliminated non-ally club ID currently targeted by the focus club's AI */
  getActivePriorityTargetClubId(): string | null {
    const focusId = this.diplomacy?.focusClubId
    if (!focusId) return null
    for (const targetId of this.focusAttackPriorityClubIds) {
      const c = this.clubs[targetId]
      if (!c || c.eliminated || c.id === focusId) continue
      if (areClubsAllied(focusId, c.id, this.diplomacy)) continue
      return c.id
    }
    return null
  }

  private precomputeEdgeRoadHexes(): void {
    this.edgeRoadHexes = []
    this.directEdgePathMap.clear()
    this.edgeStepCountMap.clear()

    const allBuildingHexKeys = new Set<string>()
    for (const bId of this.buildingOrder) {
      const b = this.buildings[bId]
      if (b) allBuildingHexKeys.add(hexKey(b.q, b.r))
    }

    for (const edge of this.graph.edges) {
      const fromKey = hexKey(edge.fromCoord.q, edge.fromCoord.r)
      const toKey = hexKey(edge.toCoord.q, edge.toCoord.r)
      const blocked = new Set<string>(allBuildingHexKeys)
      blocked.delete(fromKey)
      blocked.delete(toKey)
      if (edge.fromBuildingId !== this.valhallaId && edge.toBuildingId !== this.valhallaId) {
        for (const vk of this.valhallaOuterHexKeys) {
          blocked.add(vk)
        }
      }

      const pathRes = findShortestPath(this.tileLookup, edge.fromCoord, edge.toCoord, 1, blocked)
      if (!pathRes) continue

      const forwardKey = `${edge.fromBuildingId}>${edge.toBuildingId}`
      const reverseKey = `${edge.toBuildingId}>${edge.fromBuildingId}`
      this.directEdgePathMap.set(forwardKey, pathRes.path)
      this.directEdgePathMap.set(reverseKey, [...pathRes.path].reverse())
      this.edgeStepCountMap.set(forwardKey, pathRes.steps)
      this.edgeStepCountMap.set(reverseKey, pathRes.steps)

      if (pathRes.path.length <= 2) continue
      // Strictly intermediate plain road hexes between the two buildings
      const midKeys: string[] = []
      for (let i = 1; i < pathRes.path.length - 1; i++) {
        const step = pathRes.path[i]
        const k = hexKey(step.q, step.r)
        const tile = this.tileLookup.get(k)
        if (tile && !tile.building) {
          midKeys.push(k)
        }
      }
      if (midKeys.length > 0) {
        this.edgeRoadHexes.push({
          fromId: edge.fromBuildingId,
          toId: edge.toBuildingId,
          hexKeys: midKeys,
        })
      }
    }
  }

  get remainingSeconds(): number {
    return Math.max(0, Number((this.rules.matchDurationSeconds - this.elapsedSeconds).toFixed(1)))
  }

  get averageAliveStamina(): number {
    if (this.staminaCountSamples === 0) return this.rules.initialStamina
    return Number((this.staminaSumSamples / this.staminaCountSamples).toFixed(1))
  }

  setControlledUnit(unitId: string | null): void {
    this.controlledUnitId = unitId
  }

  /**
   * Only the club that currently owns Valhalla may pass through Valhalla and its
   * 6 surrounding plain hexes to reach other buildings.
   */
  canClubTransitValhalla(clubId?: string | null): boolean {
    if (!clubId) return false
    const valhalla = this.buildings[this.valhallaId]
    return Boolean(valhalla && valhalla.ownerClubId === clubId)
  }

  /**
   * Returns all buildings owned by `clubId` that form an unbroken chain of own-occupied buildings
   * & plain roads connected to the club's spawn (`homeHallId`).
   */
  getConnectedOwnedBuildingsFromHall(clubId?: string | null): Set<string> {
    if (!clubId) return new Set()
    const club = this.clubs[clubId]
    if (!club || club.eliminated) return new Set()
    return getConnectedOwnedBuildings(club.homeHallId, club.ownedBuildingIds, this.graph)
  }

  /**
   * Returns true iff there is an unbroken road of own-occupied buildings & plain hexes
   * from `clubId`'s spawn (`homeHallId`) directly to `targetBuildingId` (or to an adjacent building of `targetBuildingId`).
   */
  hasConnectedOwnRouteFromSpawnToTarget(clubId: string, targetBuildingId: string): boolean {
    const connected = this.getConnectedOwnedBuildingsFromHall(clubId)
    if (connected.size === 0) return false
    if (connected.has(targetBuildingId)) return true
    const adj = this.graph.neighborsById[targetBuildingId] ?? []
    return adj.some((nbId) => connected.has(nbId))
  }

  /**
   * Returns true iff issuing an attack order from `clubId` onto `targetBuildingId` is blocked
   * because the road from Club Spawn (`homeHallId`) to `targetBuildingId` is cut off or missing owned buildings:
   * - For any non-hall target building: ALWAYS blocked unless `hasConnectedOwnRouteFromSpawnToTarget` is true.
   * - For an enemy Club Hall: blocked if a previously adjacent owned outpost was cut off from `homeHallId`,
   *   or if no legal shortest route exists from `connectedOwnedFromSpawn`.
   */
  isAttackRouteBlocked(clubId: string, targetBuildingId: string): boolean {
    const club = this.clubs[clubId]
    const b = this.buildings[targetBuildingId]
    if (!club || club.eliminated || !b) return true
    if (this.hasConnectedOwnRouteFromSpawnToTarget(clubId, targetBuildingId)) {
      return false
    }
    if (b.type !== 'club_hall') {
      return true
    }
    const connected = this.getConnectedOwnedBuildingsFromHall(clubId)
    const adj = this.graph.neighborsById[targetBuildingId] ?? []
    const hasCutOffOwnedNeighbor = adj.some(
      (nbId) => club.ownedBuildingIds.has(nbId) && !connected.has(nbId),
    )
    if (hasCutOffOwnedNeighbor) {
      return true
    }
    const plan = this.computeShortestRoutePlanToTarget(clubId, targetBuildingId)
    return plan.remainingHops <= 0 || plan.nextFrontierIds.size === 0
  }

  /**
   * Computes the shortest physical hex path from `fromBuildingId` to `toBuildingId`:
   * - When `clubId` is provided: STRICTLY traverses ONLY intermediate buildings and connecting plain roads
   *   currently owned by `clubId` (units NEVER pass through unowned/enemy buildings or plains!).
   * - When `clubId` is omitted: falls back to geometric hex A* (used only for generic map queries).
   */
  getCachedPath(
    fromBuildingId: string,
    toBuildingId: string,
    clubId?: string | null,
  ): PathResult | null {
    const fromB = this.buildings[fromBuildingId]
    const toB = this.buildings[toBuildingId]
    if (!fromB || !toB) return null
    if (fromBuildingId === toBuildingId) {
      return { path: [{ q: fromB.q, r: fromB.r }], steps: 0, travelSeconds: 0 }
    }

    if (clubId && this.clubs[clubId]) {
      const club = this.clubs[clubId]
      // Direct edge fast path (1 building hop — no intermediate building crossed!)
      const directKey = `${fromBuildingId}>${toBuildingId}`
      const directCoords = this.directEdgePathMap.get(directKey)
      if (directCoords) {
        const steps = directCoords.length - 1
        return {
          path: directCoords,
          steps,
          travelSeconds: steps * this.rules.moveSecondsPerHex,
        }
      }

      // Multi-hop Dijkstra on the building graph: EVERY intermediate building MUST belong to `clubId`!
      const dist = new Map<string, number>([[fromBuildingId, 0]])
      const prev = new Map<string, string>()
      const visited = new Set<string>()
      const frontier = new Set<string>([fromBuildingId])

      while (frontier.size > 0) {
        let curr = ''
        let bestD = Infinity
        for (const node of frontier) {
          const d = dist.get(node) ?? Infinity
          if (d < bestD || (d === bestD && node < curr)) {
            bestD = d
            curr = node
          }
        }
        frontier.delete(curr)
        if (visited.has(curr)) continue
        visited.add(curr)

        if (curr === toBuildingId) {
          const chain: string[] = []
          let p: string | undefined = toBuildingId
          while (p) {
            chain.push(p)
            p = prev.get(p)
          }
          chain.reverse()

          const fullPath: AxialCoord[] = []
          for (let i = 0; i < chain.length - 1; i++) {
            const seg = this.directEdgePathMap.get(`${chain[i]}>${chain[i + 1]}`)
            if (!seg || seg.length === 0) return null
            if (i === 0) {
              for (const c of seg) fullPath.push(c)
            } else {
              for (let j = 1; j < seg.length; j++) fullPath.push(seg[j])
            }
          }
          const steps = Math.max(0, fullPath.length - 1)
          return {
            path: fullPath,
            steps,
            travelSeconds: steps * this.rules.moveSecondsPerHex,
          }
        }

        // Only expand from `fromBuildingId` OR buildings strictly owned by `clubId`
        if (curr !== fromBuildingId && !club.ownedBuildingIds.has(curr)) continue

        for (const nb of this.graph.neighborsById[curr] ?? []) {
          if (visited.has(nb)) continue
          // Intermediate nodes MUST be owned by `clubId`; final node `toBuildingId` is allowed as destination
          if (nb !== toBuildingId && !club.ownedBuildingIds.has(nb)) continue
          const stepCost = this.edgeStepCountMap.get(`${curr}>${nb}`)
          if (stepCost === undefined) continue

          const nextD = bestD + stepCost
          if (nextD < (dist.get(nb) ?? Infinity)) {
            dist.set(nb, nextD)
            prev.set(nb, curr)
            frontier.add(nb)
          }
        }
      }

      // No unbroken own-territory path exists!
      return null
    }

    const canTransitValhallaCore =
      fromBuildingId === this.valhallaId ||
      toBuildingId === this.valhallaId ||
      this.canClubTransitValhalla(clubId)
    const modePrefix = canTransitValhallaCore ? 'open' : 'blocked'

    const forwardKey = `${modePrefix}:${fromBuildingId}>${toBuildingId}`
    if (this.pathCache.has(forwardKey)) {
      return this.pathCache.get(forwardKey) ?? null
    }
    const reverseKey = `${modePrefix}:${toBuildingId}>${fromBuildingId}`
    if (this.pathCache.has(reverseKey)) {
      const rev = this.pathCache.get(reverseKey)
      if (!rev) {
        this.pathCache.set(forwardKey, null)
        return null
      }
      const flipped: PathResult = {
        path: [...rev.path].reverse(),
        steps: rev.steps,
        travelSeconds: rev.travelSeconds,
      }
      this.pathCache.set(forwardKey, flipped)
      return flipped
    }
    const res = findShortestPath(
      this.tileLookup,
      { q: fromB.q, r: fromB.r },
      { q: toB.q, r: toB.r },
      this.rules.moveSecondsPerHex,
      canTransitValhallaCore ? undefined : this.valhallaCoreHexKeySet,
    )
    this.pathCache.set(forwardKey, res)
    return res
  }

  /**
   * Returns the active Valhalla route directive mode for `clubId` ('min_buildings' | 'min_hp'),
   * or null if no Valhalla route directive is active or the club already owns Valhalla.
   */
  getValhallaRouteMode(clubId?: string | null): ValhallaRouteMode | null {
    if (!clubId) return null
    if (!this.valhallaShortestRouteOrderClubIds.has(clubId)) return null
    const valhalla = this.buildings[this.valhallaId]
    if (!valhalla || valhalla.ownerClubId === clubId) return null
    return this.valhallaRouteModeByClub.get(clubId) ?? 'min_buildings'
  }

  /**
   * Returns true if `clubId` currently has a Valhalla route tactical command active
   * (optionally filtered to a specific `mode`: 'min_buildings' | 'min_hp')
   * and has not yet captured Valhalla.
   */
  isValhallaShortestRouteActive(
    clubId?: string | null,
    mode?: ValhallaRouteMode,
  ): boolean {
    const activeMode = this.getValhallaRouteMode(clubId)
    if (!activeMode) return false
    return mode ? activeMode === mode : true
  }

  /**
   * Computes the minimum-building-count route from `clubId`'s connected owned territory (from `homeHallId`)
   * to `targetBuildingId`, avoiding Allied buildings (unless yielded) and other pre-10:00 protected Club Halls.
   */
  computeShortestRoutePlanToTarget(
    clubId: string,
    targetBuildingId: string,
  ): {
    routeIds: Set<string>
    nextFrontierIds: Set<string>
    remainingHops: number
    distToTarget: Record<string, number>
  } {
    const routeIds = new Set<string>()
    const nextFrontierIds = new Set<string>()
    const distToTarget = computeBuildingHopDistances(this.graph, targetBuildingId)
    const club = this.clubs[clubId]
    if (!club || club.eliminated || !this.buildings[targetBuildingId]) {
      return { routeIds, nextFrontierIds, remainingHops: 0, distToTarget }
    }
    if (this.buildings[targetBuildingId]?.ownerClubId === clubId) {
      return { routeIds, nextFrontierIds, remainingHops: 0, distToTarget }
    }

    const connectedFromSpawn = this.getConnectedOwnedBuildingsFromHall(clubId)
    if (connectedFromSpawn.size === 0) {
      return { routeIds, nextFrontierIds, remainingHops: 0, distToTarget }
    }

    const runMultiSourceBfs = (avoidAllies: boolean): number => {
      const dist = new Map<string, number>()
      const parents = new Map<string, string[]>()
      const queue: string[] = []

      for (const ownId of connectedFromSpawn) {
        dist.set(ownId, 0)
        queue.push(ownId)
      }

      let head = 0
      let targetDist = Infinity

      while (head < queue.length) {
        const curr = queue[head++]
        const d = dist.get(curr)!
        if (d >= targetDist) continue

        for (const nb of this.graph.neighborsById[curr] ?? []) {
          const nbB = this.buildings[nb]
          if (!nbB) continue

          // Skip OTHER protected enemy Club Halls before 10:00 (allow terminating at targetBuildingId itself!)
          if (
            nb !== targetBuildingId &&
            !this.phase2Active &&
            nbB.type === 'club_hall' &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId
          ) {
            continue
          }
          // Skip Ally-owned buildings when possible (Allies never attack each other, unless explicitly yielded!)
          if (
            avoidAllies &&
            nb !== targetBuildingId &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId &&
            areClubsAllied(clubId, nbB.ownerClubId, this.diplomacy) &&
            !this.isYieldedToClub(nb, clubId)
          ) {
            continue
          }

          const nextD = d + 1
          const prevD = dist.get(nb)
          if (prevD === undefined) {
            dist.set(nb, nextD)
            parents.set(nb, [curr])
            if (nb === targetBuildingId) {
              targetDist = nextD
            } else {
              queue.push(nb)
            }
          } else if (prevD === nextD) {
            parents.get(nb)!.push(curr)
          }
        }
      }

      if (!Number.isFinite(targetDist)) return -1

      // Backtrack all shortest-hop paths from targetBuildingId to owned territory
      const backQueue: string[] = [targetBuildingId]
      routeIds.add(targetBuildingId)
      let bHead = 0
      while (bHead < backQueue.length) {
        const node = backQueue[bHead++]
        const nodeDist = dist.get(node) ?? 0
        if (nodeDist === 1) {
          nextFrontierIds.add(node)
        }
        for (const p of parents.get(node) ?? []) {
          if (!routeIds.has(p)) {
            routeIds.add(p)
            backQueue.push(p)
          }
        }
      }
      return targetDist
    }

    let hops = runMultiSourceBfs(true)
    if (hops < 0) {
      hops = runMultiSourceBfs(false)
    }
    return {
      routeIds,
      nextFrontierIds,
      remainingHops: Math.max(0, hops),
      distToTarget,
    }
  }

  /**
   * Computes the minimum-building-count route from `clubId`'s currently owned buildings to Valhalla.
   */
  computeShortestValhallaRoutePlan(clubId: string): {
    routeIds: Set<string>
    nextFrontierIds: Set<string>
    remainingHops: number
  } {
    const plan = this.computeShortestRoutePlanToTarget(clubId, this.valhallaId)
    return {
      routeIds: plan.routeIds,
      nextFrontierIds: plan.nextFrontierIds,
      remainingHops: plan.remainingHops,
    }
  }

  /**
   * Computes the lowest-total-HP building route from `clubId`'s connected owned territory
   * (from `homeHallId`) to Valhalla, minimizing sum of building HP along the way
   * (tie-breaking by fewer building hops), avoiding Allied buildings & pre-10:00 protected Club Halls.
   */
  computeLowestHpValhallaRoutePlan(clubId: string): {
    routeIds: Set<string>
    nextFrontierIds: Set<string>
    remainingHops: number
    totalRemainingHp: number
    distToValhalla: Record<string, number>
  } {
    const routeIds = new Set<string>()
    const nextFrontierIds = new Set<string>()
    const distToValhalla: Record<string, number> = {}
    const club = this.clubs[clubId]
    const valhalla = this.buildings[this.valhallaId]
    if (!club || club.eliminated || !valhalla || valhalla.ownerClubId === clubId) {
      return { routeIds, nextFrontierIds, remainingHops: 0, totalRemainingHp: 0, distToValhalla }
    }

    const connectedFromSpawn = this.getConnectedOwnedBuildingsFromHall(clubId)
    if (connectedFromSpawn.size === 0) {
      return { routeIds, nextFrontierIds, remainingHops: 0, totalRemainingHp: 0, distToValhalla }
    }

    const runMultiSourceDijkstra = (
      avoidAllies: boolean,
    ): { totalHp: number; hops: number } | null => {
      const bestHp = new Map<string, number>()
      const bestHops = new Map<string, number>()
      const parents = new Map<string, string[]>()
      const open = new Set<string>()
      const settled = new Set<string>()

      for (const ownId of connectedFromSpawn) {
        bestHp.set(ownId, 0)
        bestHops.set(ownId, 0)
        open.add(ownId)
      }

      while (open.size > 0) {
        let curr: string | null = null
        let currHp = Infinity
        let currHops = Infinity
        for (const id of open) {
          const hp = bestHp.get(id) ?? Infinity
          const hops = bestHops.get(id) ?? Infinity
          if (hp < currHp || (hp === currHp && hops < currHops)) {
            curr = id
            currHp = hp
            currHops = hops
          }
        }
        if (!curr) break
        open.delete(curr)
        settled.add(curr)

        const targetHp = bestHp.get(this.valhallaId)
        if (targetHp !== undefined && currHp > targetHp) {
          break
        }
        if (curr === this.valhallaId) {
          continue
        }

        for (const nb of this.graph.neighborsById[curr] ?? []) {
          if (settled.has(nb)) continue
          const nbB = this.buildings[nb]
          if (!nbB) continue

          // Skip pre-10:00 protected enemy Club Halls
          if (
            nb !== this.valhallaId &&
            !this.phase2Active &&
            nbB.type === 'club_hall' &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId
          ) {
            continue
          }
          // Skip Ally-owned buildings when possible (unless explicitly yielded to us)
          if (
            avoidAllies &&
            nb !== this.valhallaId &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId &&
            areClubsAllied(clubId, nbB.ownerClubId, this.diplomacy) &&
            !this.isYieldedToClub(nb, clubId)
          ) {
            continue
          }

          const isAlreadyOwned = nbB.ownerClubId === clubId
          const edgeHp = isAlreadyOwned ? 0 : Math.max(1, nbB.hp)
          const edgeHops = isAlreadyOwned ? 0 : 1
          const nextHp = currHp + edgeHp
          const nextHops = currHops + edgeHops
          const prevHp = bestHp.get(nb)
          const prevHops = bestHops.get(nb) ?? Infinity

          if (prevHp === undefined || nextHp < prevHp || (nextHp === prevHp && nextHops < prevHops)) {
            bestHp.set(nb, nextHp)
            bestHops.set(nb, nextHops)
            parents.set(nb, [curr])
            open.add(nb)
          } else if (nextHp === prevHp && nextHops === prevHops) {
            const pList = parents.get(nb)
            if (pList && !pList.includes(curr)) {
              pList.push(curr)
            }
          }
        }
      }

      const finalHp = bestHp.get(this.valhallaId)
      const finalHops = bestHops.get(this.valhallaId)
      if (finalHp === undefined || finalHops === undefined) return null

      // Backtrack all lowest-HP paths from Valhalla back to connected owned territory
      const backQueue: string[] = [this.valhallaId]
      routeIds.add(this.valhallaId)
      let bHead = 0
      while (bHead < backQueue.length) {
        const node = backQueue[bHead++]
        for (const p of parents.get(node) ?? []) {
          if (connectedFromSpawn.has(p) && !connectedFromSpawn.has(node)) {
            nextFrontierIds.add(node)
          }
          if (!routeIds.has(p)) {
            routeIds.add(p)
            backQueue.push(p)
          }
        }
      }

      // Compute reverse HP-weighted distance from Valhalla so owned buildings on the route
      // stage forward cleanly toward nextFrontierIds (tiny 0.01 hop tie-break across owned buildings).
      const revOpen = new Set<string>([this.valhallaId])
      const revSettled = new Set<string>()
      distToValhalla[this.valhallaId] = 0
      while (revOpen.size > 0) {
        let u: string | null = null
        let uDist = Infinity
        for (const id of revOpen) {
          const d = distToValhalla[id] ?? Infinity
          if (d < uDist) {
            u = id
            uDist = d
          }
        }
        if (!u) break
        revOpen.delete(u)
        revSettled.add(u)

        const uB = this.buildings[u]
        const stepCost = !uB || uB.ownerClubId === clubId ? 0.01 : Math.max(1, uB.hp)

        for (const nb of this.graph.neighborsById[u] ?? []) {
          if (revSettled.has(nb)) continue
          const nbB = this.buildings[nb]
          if (!nbB) continue
          if (
            nb !== this.valhallaId &&
            !this.phase2Active &&
            nbB.type === 'club_hall' &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId
          ) {
            continue
          }
          if (
            avoidAllies &&
            nb !== this.valhallaId &&
            nbB.ownerClubId &&
            nbB.ownerClubId !== clubId &&
            areClubsAllied(clubId, nbB.ownerClubId, this.diplomacy) &&
            !this.isYieldedToClub(nb, clubId)
          ) {
            continue
          }
          const cand = uDist + stepCost
          if (distToValhalla[nb] === undefined || cand < distToValhalla[nb]) {
            distToValhalla[nb] = cand
            revOpen.add(nb)
          }
        }
      }

      return { totalHp: finalHp, hops: finalHops }
    }

    let result = runMultiSourceDijkstra(true)
    if (!result) {
      routeIds.clear()
      nextFrontierIds.clear()
      for (const k of Object.keys(distToValhalla)) delete distToValhalla[k]
      result = runMultiSourceDijkstra(false)
    }

    return {
      routeIds,
      nextFrontierIds,
      remainingHops: result ? result.hops : 0,
      totalRemainingHp: result ? result.totalHp : 0,
      distToValhalla,
    }
  }

  /**
   * Dispatches to the club's active Valhalla route planner ('min_hp' or 'min_buildings').
   */
  computeActiveValhallaRoutePlan(clubId: string): {
    mode: ValhallaRouteMode
    routeIds: Set<string>
    nextFrontierIds: Set<string>
    remainingHops: number
    totalRemainingHp?: number
    distToValhalla?: Record<string, number>
  } {
    const mode = this.getValhallaRouteMode(clubId) ?? 'min_buildings'
    if (mode === 'min_hp') {
      const plan = this.computeLowestHpValhallaRoutePlan(clubId)
      return { mode, ...plan }
    }
    const plan = this.computeShortestValhallaRoutePlan(clubId)
    return { mode, ...plan }
  }

  /**
   * Returns true iff `clubId` may issue attack tactical orders on `buildingId`
   * (any unclaimed building, or any building / Club Hall held by a Neutral or Hostile club).
   */
  canIssueAttackOrder(clubId: string, buildingId: string): boolean {
    const club = this.clubs[clubId]
    const b = this.buildings[buildingId]
    if (!club || club.eliminated || !b) return false
    if (b.ownerClubId === clubId) return false
    if (b.ownerClubId) {
      return !areClubsAllied(clubId, b.ownerClubId, this.diplomacy)
    }
    if (b.type === 'club_hall' && b.homeClubId && b.homeClubId !== clubId) {
      return !areClubsAllied(clubId, b.homeClubId, this.diplomacy)
    }
    // Unclaimed non-hall building (dorm / clocktower / fortress / strategic / valhalla)
    if (b.type !== 'club_hall') {
      return true
    }
    return false
  }

  /**
   * Returns true iff `clubId` may issue [1位獵影回防] / [1位破陣回防] / [鐵壁回防] / [1位成員回防] / [集中回防]
   * on `buildingId` (any building currently owned by `clubId`, including its Club Hall).
   */
  canIssueDefenseOrder(clubId: string, buildingId: string): boolean {
    const club = this.clubs[clubId]
    const b = this.buildings[buildingId]
    if (!club || club.eliminated || !b) return false
    return b.ownerClubId === clubId
  }

  /**
   * Returns true iff `buildingId` (owned by `clubId`) currently has enemy units present, inbound, or HP damage.
   */
  isBuildingUnderEnemyThreat(clubId: string, buildingId: string): boolean {
    const b = this.buildings[buildingId]
    if (!b || b.ownerClubId !== clubId) return false
    if (b.hp < b.maxHp) return true
    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      if (u.status === 'dead') continue
      if (areClubsAllied(u.clubId, clubId, this.diplomacy)) continue
      if (u.status !== 'moving' && u.currentBuildingId === buildingId) return true
      if (u.status === 'moving' && u.targetBuildingId === buildingId) return true
    }
    return false
  }

  /**
   * Returns live enemy attack alert details for the focus club's own Club Hall, or null when safe.
   */
  getFocusHallAlert(focusClubId?: string | null): HomeHallAttackAlert | null {
    const refClubId = focusClubId ?? this.diplomacy?.focusClubId ?? null
    if (!refClubId) return null
    const club = this.clubs[refClubId]
    if (!club || club.eliminated) return null
    const hall = this.buildings[club.homeHallId]
    if (!hall || hall.ownerClubId !== club.id) return null

    let presentEnemyCount = 0
    let inboundEnemyCount = 0
    const countByClub = new Map<string, number>()

    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      if (u.status === 'dead') continue
      if (areClubsAllied(u.clubId, club.id, this.diplomacy)) continue
      if (u.status !== 'moving' && u.currentBuildingId === hall.id) {
        presentEnemyCount++
        countByClub.set(u.clubId, (countByClub.get(u.clubId) ?? 0) + 1)
      } else if (u.status === 'moving' && u.targetBuildingId === hall.id) {
        inboundEnemyCount++
        countByClub.set(u.clubId, (countByClub.get(u.clubId) ?? 0) + 1)
      }
    }

    if (presentEnemyCount === 0 && inboundEnemyCount === 0 && hall.hp >= hall.maxHp) {
      return null
    }

    const attackers = Array.from(countByClub.entries())
      .map(([cId, count]) => ({
        clubId: cId,
        clubName: this.clubs[cId]?.name ?? cId,
        clubColor: this.clubs[cId]?.color ?? '#ef4444',
        count,
      }))
      .sort((a, b) => b.count - a.count)

    return {
      hallId: hall.id,
      hallName: hall.name,
      hp: hall.hp,
      maxHp: hall.maxHp,
      presentEnemyCount,
      inboundEnemyCount,
      attackers,
    }
  }

  /**
   * Computes current assigned counts & caps for attack/defense tactical buttons on `buildingId`.
   */
  getBuildingTacticalOrderSummary(
    clubId: string,
    buildingId: string,
    kind: TacticalOrderKind,
  ): BuildingTacticalOrderSummary {
    const aiUnits = this.unitOrder
      .map((id) => this.units[id])
      .filter((u) => u.clubId === clubId && u.id !== this.controlledUnitId)

    const hunters = aiUnits.filter((u) => u.role === 'hunter')
    const breakers = aiUnits.filter((u) => u.role === 'breaker')
    const bulwarks = aiUnits.filter((u) => u.role === 'bulwark')
    const normals = aiUnits.filter((u) => u.role === 'normal')

    let hunterAssigned = 0
    let breakerAssigned = 0
    let bulwarkAssigned = 0
    let memberAssigned = 0

    for (const u of aiUnits) {
      const ord = this.unitTacticalOrders.get(u.id)
      if (!ord || ord.kind !== kind || ord.targetBuildingId !== buildingId) continue
      if (ord.roleBucket === 'hunter') hunterAssigned++
      else if (ord.roleBucket === 'breaker') breakerAssigned++
      else if (ord.roleBucket === 'bulwark') bulwarkAssigned++
      else memberAssigned++
    }

    const conc = this.concentratedOrderByClub.get(clubId)
    const concentratedActive = Boolean(
      conc && conc.kind === kind && conc.targetBuildingId === buildingId,
    )
    const concentratedTargetCount = Math.max(1, Math.round(aiUnits.length * 0.75))
    const remainingRouteHops =
      kind === 'attack'
        ? this.computeShortestRoutePlanToTarget(clubId, buildingId).remainingHops
        : 0
    const attackRouteBlocked =
      kind === 'attack' ? this.isAttackRouteBlocked(clubId, buildingId) : false

    return {
      kind,
      targetBuildingId: buildingId,
      hunterAssigned,
      hunterCap: Math.min(2, hunters.length),
      breakerAssigned,
      breakerCap: Math.min(2, breakers.length),
      bulwarkAssigned,
      bulwarkCap: Math.min(1, bulwarks.length),
      memberAssigned,
      memberCap: normals.length,
      totalAssigned: hunterAssigned + breakerAssigned + bulwarkAssigned + memberAssigned,
      concentratedActive,
      concentratedTargetCount,
      remainingRouteHops,
      attackRouteBlocked,
    }
  }

  /**
   * Returns all club members sorted by `basePower` descending, along with their current
   * effective power, stamina, location, and any active attack/garrison tactical order.
   */
  getClubMemberTacticalRoster(clubId: string): ClubMemberTacticalRosterItem[] {
    const items: ClubMemberTacticalRosterItem[] = []
    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      if (!u || u.clubId !== clubId || u.id === this.controlledUnitId) continue
      const currB = this.buildings[u.currentBuildingId]
      const ord = this.unitTacticalOrders.get(u.id)
      const ordTargetB = ord ? this.buildings[ord.targetBuildingId] : undefined
      items.push({
        unitId: u.id,
        name: u.name,
        role: u.role,
        rankInClub: u.rankInClub,
        basePower: u.basePower,
        effectivePower: Math.round(
          calcEffectivePower(u.basePower, u.stamina, this.rules.initialStamina),
        ),
        stamina: u.stamina,
        maxStamina: this.rules.initialStamina,
        serums: u.serums,
        freeRespawnsUsed: u.freeRespawnsUsed,
        freeRespawnLimit: this.rules.freeRespawnLimit,
        respawnRemainingSeconds: u.respawnRemainingSeconds,
        status: u.status,
        currentBuildingId: u.currentBuildingId,
        currentBuildingName: currB?.name ?? u.currentBuildingId,
        assignedOrder:
          ord && ordTargetB
            ? {
                kind: ord.kind,
                targetBuildingId: ord.targetBuildingId,
                targetBuildingName: ordTargetB.name,
              }
            : null,
      })
    }
    items.sort((a, b) => {
      if (b.basePower !== a.basePower) return b.basePower - a.basePower
      return a.rankInClub - b.rankInClub
    })
    return items
  }

  /** Clears tactical follow orders for `clubId` (optionally scoped to a single `buildingId` and/or `kind`). */
  clearClubTacticalOrders(
    clubId: string,
    buildingId?: string,
    kind?: TacticalOrderKind,
    preserveManualSpecific = false,
  ): void {
    for (const [uId, ord] of Array.from(this.unitTacticalOrders.entries())) {
      const u = this.units[uId]
      if (!u || u.clubId !== clubId) continue
      if (preserveManualSpecific && ord.manualSpecific) continue
      if (buildingId && ord.targetBuildingId !== buildingId) continue
      if (kind && ord.kind !== kind) continue
      this.unitTacticalOrders.delete(uId)
    }
    const conc = this.concentratedOrderByClub.get(clubId)
    if (
      conc &&
      (!buildingId || conc.targetBuildingId === buildingId) &&
      (!kind || conc.kind === kind)
    ) {
      this.concentratedOrderByClub.delete(clubId)
    }
  }

  /** Returns true iff `buildingId` is currently yielded/ceded by its owner specifically to `clubId`. */
  isYieldedToClub(buildingId: string, clubId: string): boolean {
    const order = this.yieldedBuildings.get(buildingId)
    if (!order || order.toClubId !== clubId) return false
    const b = this.buildings[buildingId]
    return Boolean(b && b.ownerClubId === order.fromClubId)
  }

  /** Returns true iff `clubId` has explicitly yielded/ceded `buildingId` to an Ally and still owns it. */
  isYieldedFromClub(buildingId: string, clubId: string): boolean {
    const order = this.yieldedBuildings.get(buildingId)
    if (!order || order.fromClubId !== clubId) return false
    const b = this.buildings[buildingId]
    return Boolean(b && b.ownerClubId === clubId)
  }

  /** Returns the active YieldedBuildingOrder if still valid (building still belongs to `fromClubId`). */
  getYieldedBuildingOrder(buildingId: string): YieldedBuildingOrder | null {
    const order = this.yieldedBuildings.get(buildingId)
    if (!order) return null
    const b = this.buildings[buildingId]
    if (!b || b.ownerClubId !== order.fromClubId) return null
    return order
  }

  /**
   * Returns true iff `requesterClubId` may press [請求佔領] on `buildingId`:
   * - `buildingId` is currently owned by a different Allied club
   * - `buildingId` is NOT a Club Hall (預設禁止攻打盟友社團大廳)
   * - `buildingId` is adjacent on the building road graph to at least one building owned by `requesterClubId`
   * - Not already yielded to `requesterClubId`
   */
  canRequestAllyYield(requesterClubId: string, buildingId: string): boolean {
    const building = this.buildings[buildingId]
    const requester = this.clubs[requesterClubId]
    if (!building || !requester || requester.eliminated) return false
    if (!building.ownerClubId || building.ownerClubId === requesterClubId) return false
    if (!areClubsAllied(requesterClubId, building.ownerClubId, this.diplomacy)) return false
    if (this.isYieldedToClub(buildingId, requesterClubId)) return false
    const adjIds = this.graph.neighborsById[building.id] ?? []
    return adjIds.some((nbId) => requester.ownedBuildingIds.has(nbId))
  }

  /**
   * Returns all adjacent non-eliminated Allied clubs that may receive `buildingId`
   * via [讓盟友佔領此建築物] (including Club Halls and own spawn hall; once a club's spawn hall
   * is captured by ANY club, that club is immediately eliminated).
   */
  getAdjacentAllyClubsForCede(ownerClubId: string, buildingId: string): ClubRuntimeState[] {
    const building = this.buildings[buildingId]
    const owner = this.clubs[ownerClubId]
    if (!building || !owner || owner.eliminated) return []
    if (building.ownerClubId !== ownerClubId) return []
    if (this.isYieldedFromClub(buildingId, ownerClubId)) return []

    const adjIds = this.graph.neighborsById[building.id] ?? []
    const allyIds = new Set<string>()
    for (const nbId of adjIds) {
      const nb = this.buildings[nbId]
      if (!nb?.ownerClubId || nb.ownerClubId === ownerClubId) continue
      const allyClub = this.clubs[nb.ownerClubId]
      if (!allyClub || allyClub.eliminated) continue
      if (areClubsAllied(ownerClubId, allyClub.id, this.diplomacy)) {
        allyIds.add(allyClub.id)
      }
    }
    return Array.from(allyIds)
      .map((id) => this.clubs[id])
      .filter((c): c is ClubRuntimeState => Boolean(c))
      .sort((a, b) => a.rank - b.rank)
  }

  /**
   * Returns true iff `unit` is an AI player whose road back to its own Club Spawn (`homeHallId`)
   * has been cut off (and is NOT manually assigned to garrison its current building).
   * In this state, the AI fights back toward its Club Spawn until reconnected to `homeHallId`
   * (NEVER initiating PvP against Focus Club or other Allied AI players).
   */
  isUnitInHomeBreakoutMode(unit: UnitRuntimeState): boolean {
    if (unit.id === this.controlledUnitId) {
      unit.inHomeBreakout = false
      return false
    }
    const club = this.clubs[unit.clubId]
    if (!club || club.eliminated) {
      unit.inHomeBreakout = false
      return false
    }
    if (!club.homeHallId || this.buildings[club.homeHallId]?.ownerClubId !== club.id) {
      unit.inHomeBreakout = false
      return false
    }
    if (unit.currentBuildingId === club.homeHallId) {
      unit.inHomeBreakout = false
      return false
    }

    // Respect explicit manual defense garrison orders ("如無手動安排AI玩家駐守特定建築物")
    const manualOrder = this.unitTacticalOrders.get(unit.id)
    if (
      manualOrder &&
      manualOrder.kind === 'defense' &&
      manualOrder.targetBuildingId === unit.currentBuildingId &&
      club.ownedBuildingIds.has(unit.currentBuildingId)
    ) {
      unit.inHomeBreakout = false
      return false
    }

    const connectedFromSpawn = this.getConnectedOwnedBuildingsFromHall(club.id)
    // Reconnected to own Club Spawn network -> immediately exit breakout mode!
    if (
      club.ownedBuildingIds.has(unit.currentBuildingId) &&
      connectedFromSpawn.has(unit.currentBuildingId)
    ) {
      unit.inHomeBreakout = false
      return false
    }

    // Stay in breakout mode while finishing siege of the bridging building(s) back to spawn
    if (unit.inHomeBreakout) {
      return true
    }

    const currentB = this.buildings[unit.currentBuildingId]
    const isAtOtherAlliedBuilding = Boolean(
      currentB &&
        currentB.ownerClubId &&
        currentB.ownerClubId !== club.id &&
        areClubsAllied(club.id, currentB.ownerClubId, this.diplomacy) &&
        !this.isYieldedToClub(currentB.id, club.id),
    )

    // If standing in another Ally's building that borders one of our own buildings (not actively breaking out),
    // default to retreating to our adjacent own building rather than sieging the Ally building.
    if (isAtOtherAlliedBuilding) {
      const hasAdjacentOwnBuilding = (this.graph.neighborsById[unit.currentBuildingId] ?? []).some(
        (nbId) => club.ownedBuildingIds.has(nbId) && !this.isYieldedFromClub(nbId, club.id),
      )
      if (hasAdjacentOwnBuilding) {
        unit.inHomeBreakout = false
        return false
      }
    }

    // Minority case: low stamina with serum or free respawns remaining -> prefer [重生] instead of breakout siege!
    // When stranded in another Ally's building with no road to own buildings: threshold is stamina < 40;
    // for general cut-off AI elsewhere: threshold is stamina < 65.
    const canRespawn =
      unit.serums > 0 || unit.freeRespawnsUsed < this.rules.freeRespawnLimit
    const lowStaminaRespawnThreshold = isAtOtherAlliedBuilding ? 40 : 65
    if (unit.stamina < lowStaminaRespawnThreshold && canRespawn) {
      return false
    }

    const isCutOff = isAtOtherAlliedBuilding
      ? true
      : club.ownedBuildingIds.has(unit.currentBuildingId)
        ? !connectedFromSpawn.has(unit.currentBuildingId)
        : !(this.graph.neighborsById[unit.currentBuildingId] ?? []).some((nbId) =>
            connectedFromSpawn.has(nbId),
          )
    if (isCutOff) {
      unit.inHomeBreakout = true
      return true
    }
    return false
  }

  /**
   * Returns true iff `unit` is allowed to siege `building` right now.
   * Respects pre-10:00 Club Hall protection and Ally non-aggression, with exceptions for:
   * - explicitly yielded/ceded buildings (`isYieldedToClub`), and
   * - Ally AI home-reconnection breakout mode (`isUnitInHomeBreakoutMode`, 0 serums & 0 free respawns cut off from spawn).
   */
  private canUnitSiegeBuilding(
    unit: UnitRuntimeState,
    building: BuildingRuntimeState,
  ): boolean {
    const club = this.clubs[unit.clubId]
    if (!club || club.eliminated) return false
    if (building.ownerClubId === club.id) return false
    const yieldedToMe = this.isYieldedToClub(building.id, club.id)
    // Safe Period Club Hall protection (bypassed ONLY when explicitly yielded/ceded to this Ally)
    if (
      building.type === 'club_hall' &&
      building.ownerClubId !== null &&
      !this.phase2Active &&
      !yieldedToMe
    ) {
      return false
    }
    if (!building.ownerClubId) return true
    if (!areClubsAllied(club.id, building.ownerClubId, this.diplomacy)) return true
    if (yieldedToMe) return true
    // Default AI Allies NEVER siege an Ally's Club Hall unless explicitly yielded/ceded!
    if (building.type === 'club_hall') return false
    if (this.isUnitInHomeBreakoutMode(unit)) return true
    return false
  }

  getLegalMoveTargetsForUnit(unitId: string): Set<string> {
    const unit = this.units[unitId]
    if (!unit) return new Set()
    const club = this.clubs[unit.clubId]
    if (!club || club.eliminated) return new Set()
    if (unit.status !== 'idle' && unit.status !== 'sieging') return new Set()

    const inBreakout = this.isUnitInHomeBreakoutMode(unit)
    const raw = getReachableBuildingTargets(
      unit.currentBuildingId,
      club.ownedBuildingIds,
      this.graph,
      club.homeHallId,
    )

    if (inBreakout) {
      if (club.ownedBuildingIds.has(unit.currentBuildingId)) {
        const localOwned = getConnectedOwnedBuildings(
          unit.currentBuildingId,
          club.ownedBuildingIds,
          this.graph,
        )
        for (const ownedId of localOwned) {
          if (ownedId !== unit.currentBuildingId) raw.add(ownedId)
          for (const nb of this.graph.neighborsById[ownedId] ?? []) {
            if (nb !== unit.currentBuildingId) raw.add(nb)
          }
        }
      } else {
        for (const nb of this.graph.neighborsById[unit.currentBuildingId] ?? []) {
          if (nb !== unit.currentBuildingId) raw.add(nb)
        }
      }
    }

    for (const id of Array.from(raw)) {
      const b = this.buildings[id]
      if (!b) continue
      const yieldedToMe = this.isYieldedToClub(id, club.id)
      // Safe Period Club Hall protection (bypassed ONLY when explicitly yielded/ceded to this Ally)
      if (
        !this.phase2Active &&
        b.type === 'club_hall' &&
        b.ownerClubId &&
        b.ownerClubId !== club.id &&
        !yieldedToMe
      ) {
        raw.delete(id)
        continue
      }
      // Strict Ally Non-Aggression: Allies NEVER attack each other's buildings or Club Halls
      // EXCEPT when explicitly yielded/ceded OR (for non-hall buildings) in Ally home-reconnection breakout mode!
      if (
        b.ownerClubId &&
        b.ownerClubId !== club.id &&
        areClubsAllied(club.id, b.ownerClubId, this.diplomacy) &&
        !yieldedToMe &&
        (!inBreakout || b.type === 'club_hall')
      ) {
        raw.delete(id)
      }
    }
    return raw
  }

  /**
   * Unified command dispatcher used by BOTH human players and AI.
   */
  dispatchCommand(cmd: GameCommand): CommandResult {
    if (this.finished) {
      return { ok: false, reason: '比賽已結束' }
    }

    // Diplomacy Yield Request: Ask an adjacent Ally to retreat (ownership & HP stay intact; we attack normally)
    if (cmd.type === 'REQUEST_ALLY_YIELD') {
      return this.handleAllyYieldRequest(cmd.requesterClubId, cmd.buildingId)
    }

    // Diplomacy Cede to Ally: Evacuate all our units from our building (ownership & HP intact) so adjacent Ally attacks & captures
    if (cmd.type === 'CEDE_BUILDING_TO_ALLY') {
      return this.handleCedeBuildingToAlly(cmd.ownerClubId, cmd.buildingId, cmd.targetAllyClubId)
    }

    // Club Tactical Commands: [以建築物總量最少的路線進攻英靈殿] / [以建築物總血量最低的路線進攻英靈殿]
    if (cmd.type === 'SET_VALHALLA_SHORTEST_ROUTE') {
      const club = this.clubs[cmd.clubId]
      if (!club || club.eliminated) return { ok: false, reason: '社團無效或已淘汰' }
      const mode: ValhallaRouteMode = cmd.mode ?? 'min_buildings'
      const modeTitle =
        mode === 'min_hp'
          ? '以建築物總血量最低的路線進攻英靈殿'
          : '以建築物總量最少的路線進攻英靈殿'

      if (cmd.enabled) {
        if (this.buildings[this.valhallaId]?.ownerClubId === cmd.clubId) {
          this.valhallaShortestRouteOrderClubIds.delete(cmd.clubId)
          this.valhallaRouteModeByClub.delete(cmd.clubId)
          return { ok: false, reason: '本社團已佔領英靈殿，無須啟用此指令' }
        }
        // Supersede any prior tactical follow orders or other Valhalla route mode
        this.clearClubTacticalOrders(cmd.clubId, undefined, undefined, true)
        this.valhallaShortestRouteOrderClubIds.add(cmd.clubId)
        this.valhallaRouteModeByClub.set(cmd.clubId, mode)

        if (mode === 'min_hp') {
          const plan = this.computeLowestHpValhallaRoutePlan(cmd.clubId)
          this.pushEvent(
            'phase',
            `[戰術指令] 「${club.name}」啟動「${modeTitle}」（75% AI 沿總血量最低 ${plan.totalRemainingHp} HP／${plan.remainingHops} 座建築路線強攻，佔領英靈殿後自動回復正常）！`,
            club.color,
            this.valhallaId,
          )
        } else {
          const plan = this.computeShortestValhallaRoutePlan(cmd.clubId)
          this.pushEvent(
            'phase',
            `[戰術指令] 「${club.name}」啟動「${modeTitle}」（75% AI 沿最少 ${plan.remainingHops} 座建築路線強攻，佔領英靈殿後自動回復正常）！`,
            club.color,
            this.valhallaId,
          )
        }
      } else {
        const currentMode = this.valhallaRouteModeByClub.get(cmd.clubId) ?? 'min_buildings'
        if (!cmd.mode || currentMode === cmd.mode) {
          this.valhallaShortestRouteOrderClubIds.delete(cmd.clubId)
          this.valhallaRouteModeByClub.delete(cmd.clubId)
          this.pushEvent(
            'system',
            `[戰術指令] 「${club.name}」取消「${modeTitle}」，AI 回復正常作戰。`,
            club.color,
          )
        }
      }
      return { ok: true }
    }

    // Precision & Concentrated Tactical Orders ([獵影/破陣/鐵壁/成員/集中] 進攻/駐守)
    if (cmd.type === 'ISSUE_TACTICAL_ORDER') {
      return this.handleIssueTacticalOrder(cmd.clubId, cmd.buildingId, cmd.kind, cmd.role)
    }

    if (cmd.type === 'ASSIGN_UNIT_TACTICAL_ORDER') {
      return this.handleAssignUnitTacticalOrder(cmd.clubId, cmd.unitId, cmd.buildingId, cmd.kind)
    }

    if (cmd.type === 'CLEAR_UNIT_TACTICAL_ORDER') {
      const club = this.clubs[cmd.clubId]
      const targetUnit = this.units[cmd.unitId]
      if (!club || club.eliminated || !targetUnit || targetUnit.clubId !== cmd.clubId) {
        return { ok: false, reason: '社團或成員無效' }
      }
      this.unitTacticalOrders.delete(cmd.unitId)
      this.pushEvent(
        'system',
        `[戰術指令] 「${club.name}」已解除「${targetUnit.name}」的指定指令，回復正常作戰。`,
        club.color,
      )
      return { ok: true }
    }

    if (cmd.type === 'CLEAR_TACTICAL_ORDERS') {
      const club = this.clubs[cmd.clubId]
      if (!club || club.eliminated) return { ok: false, reason: '社團無效或已淘汰' }
      this.clearClubTacticalOrders(cmd.clubId, cmd.buildingId)
      const bName = cmd.buildingId ? this.buildings[cmd.buildingId]?.name : null
      this.pushEvent(
        'system',
        `[戰術指令] 「${club.name}」已解除${bName ? `對「${bName}」的` : '全部'}跟隨指令，AI 回復正常作戰。`,
        club.color,
        cmd.buildingId,
      )
      return { ok: true }
    }

    const unit = this.units[cmd.unitId]
    if (!unit) return { ok: false, reason: '找不到指定單位' }
    const club = this.clubs[unit.clubId]
    if (!club || club.eliminated) return { ok: false, reason: '所屬社團已被淘汰' }

    if (cmd.type === 'MOVE_UNIT') {
      if (unit.status === 'dead') return { ok: false, reason: '陣亡中無法移動' }
      if (unit.status === 'moving') return { ok: false, reason: '已在移動中' }
      if (unit.status === 'in_pvp') return { ok: false, reason: 'PvP 戰鬥中無法移動' }

      const targetB = this.buildings[cmd.targetBuildingId]
      if (!targetB) return { ok: false, reason: '目標建築不存在' }
      if (cmd.targetBuildingId === unit.currentBuildingId) {
        return { ok: false, reason: '已位於目標建築內' }
      }

      const yieldedToMe = this.isYieldedToClub(targetB.id, club.id)
      if (
        !this.phase2Active &&
        targetB.type === 'club_hall' &&
        targetB.ownerClubId &&
        targetB.ownerClubId !== club.id &&
        !yieldedToMe
      ) {
        return { ok: false, reason: '安全期內不可攻擊其他社團大廳' }
      }

      const inBreakout = this.isUnitInHomeBreakoutMode(unit)
      if (
        targetB.ownerClubId &&
        targetB.ownerClubId !== club.id &&
        areClubsAllied(club.id, targetB.ownerClubId, this.diplomacy) &&
        !yieldedToMe &&
        (!inBreakout || targetB.type === 'club_hall')
      ) {
        if (targetB.type === 'club_hall') {
          return { ok: false, reason: '預設禁止攻打盟友社團大廳（需由盟友讓出或請求佔領）' }
        }
        return {
          ok: false,
          reason: '盟友絕不互相攻打對方建築，請先對鄰近盟友建築按下「請求佔領」',
        }
      }

      const legal = this.getLegalMoveTargetsForUnit(unit.id)
      if (!legal.has(cmd.targetBuildingId)) {
        const valhallaNbs = this.graph.neighborsById[this.valhallaId] ?? []
        if (
          !this.canClubTransitValhalla(club.id) &&
          valhallaNbs.includes(unit.currentBuildingId) &&
          valhallaNbs.includes(cmd.targetBuildingId)
        ) {
          return {
            ok: false,
            reason: '必須先佔領英靈殿，方能經英靈殿外六塊平地通過至其他建築',
          }
        }
        if (club.ownedBuildingIds.has(unit.currentBuildingId)) {
          return { ok: false, reason: NO_OWNED_ROUTE_ERROR }
        }
        return {
          ok: false,
          reason: '位於非本方建築時，僅可移動返回相鄰的本方已佔領建築',
        }
      }

      const path = this.getCachedPath(unit.currentBuildingId, cmd.targetBuildingId, club.id)
      if (!path || path.steps <= 0) {
        return { ok: false, reason: NO_OWNED_ROUTE_ERROR }
      }

      if (club.ownedBuildingIds.has(unit.currentBuildingId)) {
        unit.lastOwnedBuildingId = unit.currentBuildingId
      }

      unit.status = 'moving'
      unit.siegeTimer = 0
      unit.movePath = path.path
      unit.moveTotalSeconds = path.travelSeconds
      unit.moveRemainingSeconds = path.travelSeconds
      unit.targetBuildingId = cmd.targetBuildingId
      return { ok: true }
    }

    if (cmd.type === 'USE_FEATHER') {
      if (unit.status !== 'moving') return { ok: false, reason: '僅於移動中可使用羽毛' }
      if (unit.feathers <= 0) return { ok: false, reason: '羽毛數量不足' }
      if (unit.featherCooldownRemaining > 0) {
        return {
          ok: false,
          reason: `羽毛冷卻中（剩餘 ${Math.ceil(unit.featherCooldownRemaining)} 秒）`,
        }
      }

      const res = applyFeatherToMove(
        unit.moveRemainingSeconds,
        unit.moveTotalSeconds,
        unit.role,
        this.rules,
      )
      if (!res.canUse) {
        return { ok: false, reason: res.reason }
      }

      unit.feathers -= 1
      unit.feathersUsed += 1
      unit.featherCooldownRemaining = 3
      club.totalFeathersUsed += 1
      unit.moveRemainingSeconds = res.nextRemainingSeconds
      return { ok: true }
    }

    if (cmd.type === 'USE_SERUM') {
      if (unit.status !== 'dead') return { ok: false, reason: '僅於陣亡狀態可使用血清復活' }
      if (unit.serumRevivePending) return { ok: false, reason: '已使用血清，正在等待 2 秒復活中' }
      if (unit.serums <= 0) return { ok: false, reason: '血清數量不足' }
      if (!club.homeHallId || this.buildings[club.homeHallId]?.ownerClubId !== club.id) {
        return { ok: false, reason: '社團大廳已失守，無法復活' }
      }

      // [血清] revives after waiting 2 seconds without consuming free [重生] charges
      unit.serums -= 1
      unit.serumsUsed += 1
      club.totalSerumsUsed += 1
      unit.serumRevivePending = true
      unit.respawnRemainingSeconds = 2
      return { ok: true }
    }

    if (cmd.type === 'USE_RESPAWN_SKILL') {
      if (unit.status !== 'dead') return { ok: false, reason: '僅於陣亡狀態可使用重生技能' }
      if (unit.freeRespawnsUsed >= this.rules.freeRespawnLimit) {
        return {
          ok: false,
          reason: `免費重生技能次數已用完 (0/${this.rules.freeRespawnLimit})`,
        }
      }
      if (unit.respawnRemainingSeconds > 0) {
        return {
          ok: false,
          reason: `陣亡後需等待 ${Math.ceil(unit.respawnRemainingSeconds)} 秒才可使用重生技能（使用血清可立刻復活）`,
        }
      }
      if (!club.homeHallId || this.buildings[club.homeHallId]?.ownerClubId !== club.id) {
        return { ok: false, reason: '社團大廳已失守，無法復活' }
      }

      unit.freeRespawnsUsed += 1
      this.respawnUnitAtHall(unit, club)
      return { ok: true }
    }

    if (cmd.type === 'MANUAL_RESPAWN') {
      if (unit.status === 'moving') {
        return { ok: false, reason: '移動中禁用手動重生' }
      }
      if (unit.status === 'in_pvp' || unit.status === 'sieging') {
        return { ok: false, reason: '戰鬥中禁用手動重生' }
      }
      if (unit.status === 'dead') {
        return { ok: false, reason: '目前已處於陣亡狀態' }
      }
      if (unit.freeRespawnsUsed >= this.rules.freeRespawnLimit && unit.serums <= 0) {
        return { ok: false, reason: '免費重生技能次數與血清均已耗盡，無法重生' }
      }

      this.enterDeadState(unit)
      return { ok: true }
    }

    return { ok: false, reason: '未知指令' }
  }

  /**
   * Finds the best rear/adjacent owned building (excluding `fromBuildingId`) for `club` to retreat to.
   */
  private findBestRearRetreatBuilding(club: ClubRuntimeState, fromBuildingId: string): string {
    const adjIds = this.graph.neighborsById[fromBuildingId] ?? []
    const hallB = this.buildings[club.homeHallId]
    let retreatId = fromBuildingId === club.homeHallId ? '' : club.homeHallId
    let bestHallDist = Infinity

    for (const candidateId of adjIds) {
      if (candidateId === fromBuildingId || !club.ownedBuildingIds.has(candidateId)) continue
      if (this.isYieldedFromClub(candidateId, club.id)) continue
      const cb = this.buildings[candidateId]
      if (!cb || !hallB) continue
      const d = Math.max(
        Math.abs(cb.q - hallB.q),
        Math.abs(cb.r - hallB.r),
        Math.abs(-cb.q - cb.r - (-hallB.q - hallB.r)),
      )
      if (d < bestHallDist) {
        bestHallDist = d
        retreatId = candidateId
      }
    }
    return retreatId
  }

  /**
   * Evacuates all units of `club` stationed inside (or currently moving toward) `buildingId`
   * back to `retreatId`. When `includeControlled` is true, also evacuates the human-controlled unit.
   */
  private evacuateClubFromBuilding(
    club: ClubRuntimeState,
    buildingId: string,
    retreatId: string,
    includeControlled: boolean,
  ): number {
    const retreatPath =
      retreatId && retreatId !== buildingId
        ? this.getCachedPath(buildingId, retreatId, club.id)
        : null
    let evacuatedCount = 0

    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      if (u.clubId !== club.id || u.status === 'dead') continue
      if (!includeControlled && u.id === this.controlledUnitId) continue

      if (
        u.currentBuildingId === buildingId &&
        (u.status === 'idle' || u.status === 'sieging')
      ) {
        if (retreatPath && retreatPath.steps > 0 && retreatId) {
          u.status = 'moving'
          u.siegeTimer = 0
          u.movePath = retreatPath.path
          u.moveTotalSeconds = retreatPath.travelSeconds
          u.moveRemainingSeconds = retreatPath.travelSeconds
          u.targetBuildingId = retreatId
          evacuatedCount++
        }
      } else if (u.status === 'moving' && u.targetBuildingId === buildingId && retreatId) {
        // Redirect inbound units heading into the yielded building back toward `retreatId`
        const redirectPath = this.getCachedPath(u.currentBuildingId, retreatId, club.id)
        if (redirectPath && redirectPath.steps > 0) {
          u.movePath = redirectPath.path
          u.moveTotalSeconds = redirectPath.travelSeconds
          u.moveRemainingSeconds = redirectPath.travelSeconds
          u.targetBuildingId = retreatId
          evacuatedCount++
        } else if (u.currentBuildingId === retreatId) {
          u.status = 'idle'
          u.movePath = []
          u.moveTotalSeconds = 0
          u.moveRemainingSeconds = 0
          u.targetBuildingId = null
          evacuatedCount++
        }
      }
    }
    return evacuatedCount
  }

  /**
   * Executes [請求佔領] (Ally Yield & Retreat):
   * - Requires `buildingId` to be a non-hall Ally-owned building adjacent to `requesterClubId`'s owned territory.
   * - Retreats all Ally units out of `buildingId`, while KEEPING building ownership and HP completely UNCHANGED!
   * - Records a yield order so `requesterClubId` (human & AI) can legally march in and normally siege/capture it.
   * - Immediately dispatches nearby idle AI teammates of `requesterClubId` to march in and attack the building.
   */
  private handleAllyYieldRequest(requesterClubId: string, buildingId: string): CommandResult {
    const building = this.buildings[buildingId]
    const requester = this.clubs[requesterClubId]
    if (!building || !requester || requester.eliminated) {
      return { ok: false, reason: '目標無效' }
    }
    if (!building.ownerClubId || building.ownerClubId === requesterClubId) {
      return { ok: false, reason: '該建築目前非盟友佔領' }
    }
    if (!areClubsAllied(requesterClubId, building.ownerClubId, this.diplomacy)) {
      return { ok: false, reason: '該建築佔領方並非盟友' }
    }
    if (this.isYieldedToClub(building.id, requesterClubId)) {
      return { ok: false, reason: '盟友已撤退，我方部隊正在攻打奪取中' }
    }

    const adjIds = this.graph.neighborsById[building.id] ?? []
    const isAdjacentToRequester = adjIds.some((nbId) => requester.ownedBuildingIds.has(nbId))
    if (!isAdjacentToRequester) {
      return { ok: false, reason: '僅能對與本方領地相鄰的盟友建築按下請求佔領' }
    }

    const allyClub = this.clubs[building.ownerClubId]
    if (!allyClub || allyClub.eliminated) return { ok: false, reason: '盟友社團已淘汰' }

    const retreatId = this.findBestRearRetreatBuilding(allyClub, building.id)

    // Keep building ownership AND HP unchanged! Only retreat the Ally's garrison & authorize our normal attack/siege.
    const retreatedCount = this.evacuateClubFromBuilding(allyClub, building.id, retreatId, false)

    this.yieldedBuildings.set(building.id, {
      buildingId: building.id,
      fromClubId: allyClub.id,
      toClubId: requesterClubId,
    })

    // Immediately dispatch up to 4 nearest idle AI teammates of requesterClub to attack & siege this building normally!
    const eligibleAi = this.unitOrder
      .map((id) => this.units[id])
      .filter(
        (u) =>
          u.clubId === requesterClubId &&
          u.id !== this.controlledUnitId &&
          u.status === 'idle' &&
          requester.ownedBuildingIds.has(u.currentBuildingId),
      )
      .sort((a, b) => {
        const ba = this.buildings[a.currentBuildingId]
        const bb = this.buildings[b.currentBuildingId]
        const da = ba
          ? Math.max(
              Math.abs(ba.q - building.q),
              Math.abs(ba.r - building.r),
              Math.abs(-ba.q - ba.r - (-building.q - building.r)),
            )
          : 999
        const db = bb
          ? Math.max(
              Math.abs(bb.q - building.q),
              Math.abs(bb.r - building.r),
              Math.abs(-bb.q - bb.r - (-building.q - building.r)),
            )
          : 999
        return da - db
      })

    let dispatchedCount = 0
    for (const u of eligibleAi) {
      if (dispatchedCount >= 4) break
      const res = this.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: u.id,
        targetBuildingId: building.id,
      })
      if (res.ok) dispatchedCount++
    }

    const retreatName = this.buildings[retreatId]?.name ?? '社團大廳'
    this.pushEvent(
      'diplomacy',
      `[請求佔領] 「${allyClub.name}」應「${requester.name}」請求撤離 ${building.name}${retreatedCount > 0 ? `（${retreatedCount} 名盟友撤退至 ${retreatName}）` : ''}，建築歸屬與血量維持不變（${building.hp}/${building.maxHp}）；${dispatchedCount > 0 ? `我方 ${dispatchedCount} 名 AI 部隊已出兵正常攻打奪取` : '本家社團玩家可前往正常攻打奪取'}。`,
      requester.color,
      building.id,
    )
    return { ok: true }
  }

  /**
   * Executes [讓盟友佔領此建築物] (Cede Building to Adjacent Ally):
   * - Requires `buildingId` to be a non-hall building owned by `ownerClubId` and adjacent to `targetAllyClubId`'s owned building.
   * - Evacuates ALL members of `ownerClubId` out of `buildingId` (including the human-controlled player if inside).
   * - Keeps building ownership and HP completely UNCHANGED!
   * - Authorizes and dispatches the adjacent Ally's troops to normally attack and siege `buildingId` until captured.
   */
  private handleCedeBuildingToAlly(
    ownerClubId: string,
    buildingId: string,
    targetAllyClubId: string,
  ): CommandResult {
    const building = this.buildings[buildingId]
    const ownerClub = this.clubs[ownerClubId]
    const allyClub = this.clubs[targetAllyClubId]
    if (!building || !ownerClub || ownerClub.eliminated) {
      return { ok: false, reason: '目標無效' }
    }
    if (!allyClub || allyClub.eliminated || allyClub.id === ownerClubId) {
      return { ok: false, reason: '目標盟友社團無效' }
    }
    if (building.ownerClubId !== ownerClubId) {
      return { ok: false, reason: '該建築目前並非我方佔領' }
    }
    if (!areClubsAllied(ownerClubId, targetAllyClubId, this.diplomacy)) {
      return { ok: false, reason: '目標社團並非盟友' }
    }
    if (this.isYieldedFromClub(building.id, ownerClubId)) {
      return { ok: false, reason: '已下達讓出指令，我方已全員撤離，等待盟友攻打奪取' }
    }

    const adjIds = this.graph.neighborsById[building.id] ?? []
    const isAdjacentToAlly = adjIds.some((nbId) => allyClub.ownedBuildingIds.has(nbId))
    if (!isAdjacentToAlly) {
      return { ok: false, reason: '該建築旁並無該盟友的相鄰佔地' }
    }

    const retreatId = this.findBestRearRetreatBuilding(ownerClub, building.id)

    // Keep ownership AND HP unchanged! Evacuate ALL members of ownerClub (including controlled unit!) out of this building.
    const evacuatedCount = this.evacuateClubFromBuilding(ownerClub, building.id, retreatId, true)

    this.yieldedBuildings.set(building.id, {
      buildingId: building.id,
      fromClubId: ownerClubId,
      toClubId: targetAllyClubId,
    })

    // Immediately dispatch up to 6 nearest idle AI members of the adjacent Ally to attack & siege this building normally!
    const eligibleAllyAi = this.unitOrder
      .map((id) => this.units[id])
      .filter(
        (u) =>
          u.clubId === targetAllyClubId &&
          u.id !== this.controlledUnitId &&
          u.status === 'idle' &&
          allyClub.ownedBuildingIds.has(u.currentBuildingId),
      )
      .sort((a, b) => {
        const ba = this.buildings[a.currentBuildingId]
        const bb = this.buildings[b.currentBuildingId]
        const da = ba
          ? Math.max(
              Math.abs(ba.q - building.q),
              Math.abs(ba.r - building.r),
              Math.abs(-ba.q - ba.r - (-building.q - building.r)),
            )
          : 999
        const db = bb
          ? Math.max(
              Math.abs(bb.q - building.q),
              Math.abs(bb.r - building.r),
              Math.abs(-bb.q - bb.r - (-building.q - building.r)),
            )
          : 999
        return da - db
      })

    let dispatchedCount = 0
    for (const u of eligibleAllyAi) {
      if (dispatchedCount >= 6) break
      const res = this.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: u.id,
        targetBuildingId: building.id,
      })
      if (res.ok) dispatchedCount++
    }

    const retreatName = this.buildings[retreatId]?.name ?? '社團大廳'
    this.pushEvent(
      'diplomacy',
      `[讓盟友佔領] 「${ownerClub.name}」讓出 ${building.name} 予盟友「${allyClub.name}」${evacuatedCount > 0 ? `，我方 ${evacuatedCount} 名成員全員撤離至 ${retreatName}` : '，我方成員全員離開'}（歸屬與血量維持 ${building.hp}/${building.maxHp}）；${dispatchedCount > 0 ? `盟友已派出 ${dispatchedCount} 名部隊正常攻打奪取` : '鄰近盟友部隊將前往正常攻打奪取'}。`,
      allyClub.color,
      building.id,
    )
    return { ok: true }
  }

  /**
   * Unweighted building-graph BFS from `startIds` (dist 0) to any building in `targetIds`.
   * Returns `{ dist, firstStepId, targetId }` where `firstStepId` is the first step outside `startIds`.
   */
  private bfsFromSetToTargets(
    startIds: ReadonlySet<string>,
    targetIds: ReadonlySet<string>,
    canTraverseIntermediate: (buildingId: string) => boolean,
  ): { dist: number; firstStepId: string; targetId: string } | null {
    if (startIds.size === 0 || targetIds.size === 0) return null
    for (const sId of startIds) {
      if (targetIds.has(sId)) {
        return { dist: 0, firstStepId: sId, targetId: sId }
      }
    }

    const visited = new Set<string>(startIds)
    const queue: { id: string; dist: number; firstStepId: string }[] = []

    for (const sId of startIds) {
      for (const nb of this.graph.neighborsById[sId] ?? []) {
        if (visited.has(nb)) continue
        if (targetIds.has(nb)) {
          return { dist: 1, firstStepId: nb, targetId: nb }
        }
        if (!canTraverseIntermediate(nb)) continue
        visited.add(nb)
        queue.push({ id: nb, dist: 1, firstStepId: nb })
      }
    }

    let head = 0
    while (head < queue.length) {
      const curr = queue[head++]
      for (const nb of this.graph.neighborsById[curr.id] ?? []) {
        if (visited.has(nb)) continue
        if (targetIds.has(nb)) {
          return { dist: curr.dist + 1, firstStepId: curr.firstStepId, targetId: nb }
        }
        if (!canTraverseIntermediate(nb)) continue
        visited.add(nb)
        queue.push({ id: nb, dist: curr.dist + 1, firstStepId: curr.firstStepId })
      }
    }
    return null
  }

  private hasActiveDefenseOrderOnBuilding(clubId: string, buildingId: string): boolean {
    for (const [uId, order] of this.unitTacticalOrders.entries()) {
      if (order.kind === 'defense' && order.targetBuildingId === buildingId) {
        if (this.units[uId]?.clubId === clubId) return true
      }
    }
    return false
  }

  /**
   * Checks whether a weaker Allied club (strictly lower top-10 combined basePower) owns a non-hall
   * building directly bordering `strongClubId`'s connected territory that blocks:
   *  1) the road to Valhalla (`前往英靈殿的路`), OR
   *  2) a road needed to open access to attack Neutral / Hostile clubs (`前往中立/敵對社團攻擊的路`).
   */
  findAutoAllyCorridorYieldForClub(
    strongClubId: string,
  ): { buildingId: string; fromClubId: string; reasonLabel: string } | null {
    const strongClub = this.clubs[strongClubId]
    if (!strongClub || strongClub.eliminated) return null

    const connectedStrong = this.getConnectedOwnedBuildingsFromHall(strongClubId)
    if (connectedStrong.size === 0) return null

    const isWeakerAllyCorridorBuilding = (bId: string): boolean => {
      const b = this.buildings[bId]
      if (!b || !b.ownerClubId || b.ownerClubId === strongClubId) return false
      if (b.type === 'club_hall' || b.type === 'valhalla') return false
      const owner = this.clubs[b.ownerClubId]
      if (!owner || owner.eliminated) return false
      if (!areClubsAllied(strongClubId, owner.id, this.diplomacy)) return false
      return strongClub.top10BasePower > owner.top10BasePower
    }

    const canTraverseNoAllies = (bId: string): boolean => {
      const b = this.buildings[bId]
      if (!b) return false
      if (b.type === 'club_hall' && b.ownerClubId !== strongClubId) return false
      if (b.id === this.valhallaId && b.ownerClubId !== strongClubId) return false
      if (b.ownerClubId && b.ownerClubId !== strongClubId) {
        if (areClubsAllied(strongClubId, b.ownerClubId, this.diplomacy)) {
          return this.isYieldedToClub(bId, strongClubId)
        }
      }
      return true
    }

    const canTraverseWithWeakerAllies = (bId: string): boolean => {
      if (canTraverseNoAllies(bId)) return true
      return isWeakerAllyCorridorBuilding(bId)
    }

    const checkCorridor = (
      targetIds: ReadonlySet<string>,
      reasonLabel: string,
    ): { buildingId: string; fromClubId: string; reasonLabel: string } | null => {
      if (targetIds.size === 0) return null
      const noAlly = this.bfsFromSetToTargets(connectedStrong, targetIds, canTraverseNoAllies)
      const withWeak = this.bfsFromSetToTargets(
        connectedStrong,
        targetIds,
        canTraverseWithWeakerAllies,
      )
      if (!withWeak) return null
      const distNoAlly = noAlly ? noAlly.dist : Infinity
      // Only yield when traversing through a weaker Ally is strictly shorter (or the only path)
      if (withWeak.dist >= distNoAlly) return null

      const stepId = withWeak.firstStepId
      if (!isWeakerAllyCorridorBuilding(stepId)) return null
      if (this.yieldedBuildings.has(stepId)) return null

      const weakClubId = this.buildings[stepId]?.ownerClubId
      if (!weakClubId) return null

      // Respect explicit manual defense orders placed on this building
      if (this.hasActiveDefenseOrderOnBuilding(weakClubId, stepId)) return null

      // Yield at most 1 active corridor building at a time per (weakClub -> strongClub) pair
      for (const order of this.yieldedBuildings.values()) {
        if (order.fromClubId === weakClubId && order.toClubId === strongClubId) {
          return null
        }
      }

      return { buildingId: stepId, fromClubId: weakClubId, reasonLabel }
    }

    // Corridor 1: Road to Valhalla (when Valhalla is not already held by self or an Ally)
    const valhallaB = this.buildings[this.valhallaId]
    if (
      valhallaB &&
      (!valhallaB.ownerClubId || !areClubsAllied(strongClubId, valhallaB.ownerClubId, this.diplomacy))
    ) {
      const valhallaHit = checkCorridor(new Set([this.valhallaId]), '英靈殿')
      if (valhallaHit) return valhallaHit
    }

    // Corridor 2a: Road to active tactical attack order target (Neutral / Hostile)
    const attackOrderTargets = new Set<string>()
    for (const [uId, order] of this.unitTacticalOrders.entries()) {
      if (order.kind !== 'attack') continue
      if (this.units[uId]?.clubId !== strongClubId) continue
      const tb = this.buildings[order.targetBuildingId]
      if (
        tb &&
        tb.ownerClubId &&
        !areClubsAllied(strongClubId, tb.ownerClubId, this.diplomacy)
      ) {
        attackOrderTargets.add(tb.id)
      }
    }
    if (attackOrderTargets.size > 0) {
      const hit = checkCorridor(attackOrderTargets, '中立／敵對目標')
      if (hit) return hit
    }

    // Corridor 2b: Road to active priority Neutral/Hostile club (for focus club)
    if (this.diplomacy?.focusClubId === strongClubId) {
      const prioClubId = this.getActivePriorityTargetClubId()
      if (prioClubId) {
        const prioClub = this.clubs[prioClubId]
        if (prioClub && !prioClub.eliminated && !areClubsAllied(strongClubId, prioClubId, this.diplomacy)) {
          const prioTargets = new Set<string>()
          for (const bId of prioClub.ownedBuildingIds) {
            const b = this.buildings[bId]
            if (!b) continue
            if (!this.phase2Active && b.type === 'club_hall') continue
            prioTargets.add(bId)
          }
          if (prioTargets.size === 0 && prioClub.homeHallId && this.buildings[prioClub.homeHallId]?.ownerClubId === prioClubId) {
            prioTargets.add(prioClub.homeHallId)
          }
          const hit = checkCorridor(prioTargets, `進攻「${prioClub.name}」`)
          if (hit) return hit
        }
      }
    }

    // Corridor 2c: Road needed to open access to Neutral / Hostile clubs in general
    const enemyNonHallTargets = new Set<string>()
    const enemyHallTargets = new Set<string>()
    for (const bId of this.buildingOrder) {
      const b = this.buildings[bId]
      if (!b || !b.ownerClubId || b.ownerClubId === strongClubId) continue
      if (areClubsAllied(strongClubId, b.ownerClubId, this.diplomacy)) continue
      if (b.type === 'club_hall') {
        enemyHallTargets.add(bId)
      } else {
        enemyNonHallTargets.add(bId)
      }
    }
    const enemyTargets =
      enemyNonHallTargets.size > 0
        ? new Set<string>([
            ...enemyNonHallTargets,
            ...(this.phase2Active ? enemyHallTargets : []),
          ])
        : enemyHallTargets
    const enemyHit = checkCorridor(enemyTargets, '中立／敵對社團')
    if (enemyHit) return enemyHit

    return null
  }

  /**
   * Evaluates all active clubs (highest top-10 combined basePower first) and automatically triggers
   * Ally corridor yielding from weaker Allies (lower top-10 combined basePower) to stronger Allies
   * ONLY along roads to Valhalla or roads needed to reach Neutral/Hostile clubs.
   */
  evaluateAutoAllyCorridorYields(): number {
    if (!this.diplomacy?.focusClubId) return 0

    const sortedStrongFirst = this.clubOrder
      .map((id) => this.clubs[id])
      .filter((c) => c && !c.eliminated)
      .sort((a, b) => b.top10BasePower - a.top10BasePower || a.rank - b.rank)

    let yieldedCount = 0
    for (const strongClub of sortedStrongFirst) {
      const candidate = this.findAutoAllyCorridorYieldForClub(strongClub.id)
      if (!candidate) continue

      const weakClub = this.clubs[candidate.fromClubId]
      const building = this.buildings[candidate.buildingId]
      if (!weakClub || !building) continue

      const retreatId = this.findBestRearRetreatBuilding(weakClub, building.id)
      const evacuatedCount = this.evacuateClubFromBuilding(weakClub, building.id, retreatId, false)

      this.yieldedBuildings.set(building.id, {
        buildingId: building.id,
        fromClubId: weakClub.id,
        toClubId: strongClub.id,
      })

      // Dispatch nearby idle AI units of the stronger Ally to take the yielded corridor building
      const eligibleStrongAi = this.unitOrder
        .map((id) => this.units[id])
        .filter(
          (u) =>
            u.clubId === strongClub.id &&
            u.id !== this.controlledUnitId &&
            u.status === 'idle' &&
            strongClub.ownedBuildingIds.has(u.currentBuildingId),
        )
        .sort((a, b) => {
          const ba = this.buildings[a.currentBuildingId]
          const bb = this.buildings[b.currentBuildingId]
          const da = ba
            ? Math.max(
                Math.abs(ba.q - building.q),
                Math.abs(ba.r - building.r),
                Math.abs(-ba.q - ba.r - (-building.q - building.r)),
              )
            : 999
          const db = bb
            ? Math.max(
                Math.abs(bb.q - building.q),
                Math.abs(bb.r - building.r),
                Math.abs(-bb.q - bb.r - (-building.q - building.r)),
              )
            : 999
          return da - db
        })

      let dispatchedCount = 0
      for (const u of eligibleStrongAi) {
        if (dispatchedCount >= 6) break
        const res = this.dispatchCommand({
          type: 'MOVE_UNIT',
          unitId: u.id,
          targetBuildingId: building.id,
        })
        if (res.ok) dispatchedCount++
      }

      this.pushEvent(
        'diplomacy',
        `[盟友自動讓路] 「${weakClub.name}」自動讓出 ${building.name} 予前10戰力較高盟友「${strongClub.name}」開路前往${candidate.reasonLabel}${evacuatedCount > 0 ? `（${evacuatedCount} 名成員撤離）` : ''}${dispatchedCount > 0 ? `，高戰盟友已派出 ${dispatchedCount} 名部隊正常攻打接管` : ''}。`,
        strongClub.color,
        building.id,
      )
      yieldedCount++
    }
    return yieldedCount
  }

  /**
   * Immediately attempts to start marching an idle/off-target AI unit according to its assigned tactical order.
   */
  private tryImmediateDispatchForOrder(
    unit: UnitRuntimeState,
    order: UnitTacticalOrder,
    routePlan?: {
      routeIds: Set<string>
      nextFrontierIds: Set<string>
      distToTarget: Record<string, number>
    },
  ): boolean {
    if (unit.id === this.controlledUnitId) return false
    if (unit.status !== 'idle' && unit.status !== 'sieging') return false
    if (unit.currentBuildingId === order.targetBuildingId) return false

    const club = this.clubs[unit.clubId]
    if (!club || club.eliminated) return false

    const legal = this.getLegalMoveTargetsForUnit(unit.id)
    if (legal.has(order.targetBuildingId)) {
      return this.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: order.targetBuildingId,
      }).ok
    }

    if (order.kind === 'attack' && routePlan) {
      // Pick the nearest legal frontier building on the shortest building route toward targetBuildingId
      let bestStep: string | null = null
      let bestPriority = -Infinity
      const currDist = routePlan.distToTarget[unit.currentBuildingId] ?? 99
      for (const candId of legal) {
        if (this.isYieldedFromClub(candId, club.id)) continue
        const isOwned = club.ownedBuildingIds.has(candId)
        const candDist = routePlan.distToTarget[candId] ?? 99
        let score = -100
        if (routePlan.nextFrontierIds.has(candId) && !isOwned) {
          score = 500 - candDist
        } else if (routePlan.routeIds.has(candId) && !isOwned) {
          score = 350 - candDist
        } else if (isOwned && routePlan.routeIds.has(candId) && candDist < currDist) {
          score = 220 + (currDist - candDist) * 10
        } else if (isOwned && candDist < currDist) {
          score = 120 + (currDist - candDist) * 10
        }
        if (score > bestPriority) {
          bestPriority = score
          bestStep = candId
        }
      }
      if (bestStep && bestPriority > 0) {
        return this.dispatchCommand({
          type: 'MOVE_UNIT',
          unitId: unit.id,
          targetBuildingId: bestStep,
        }).ok
      }
    } else if (order.kind === 'defense') {
      // If currently outside owned territory, step back onto nearest owned building first
      if (!club.ownedBuildingIds.has(unit.currentBuildingId)) {
        const retreatId = this.findBestRearRetreatBuilding(club, unit.currentBuildingId)
        if (retreatId && legal.has(retreatId)) {
          return this.dispatchCommand({
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: retreatId,
          }).ok
        }
      }
    }

    return false
  }

  /**
   * Executes precision & concentrated tactical orders:
   * - Attack (on Neutral/Hostile building or Club Hall):
   *   [1位獵影進攻] (cap 2), [1位破陣進攻] (cap 2), [鐵壁進攻] (cap 1), [1位成員進攻] (up to cap),
   *   [集中進攻] (75% AI including both hunters & both breakers; supersedes any prior follow directive).
   *   If no direct adjacent road exists to the target building/Club Hall, AI automatically advances along
   *   the shortest building-count route toward it!
   * - Defense (on our own building, including Club Hall):
   *   [1位獵影回防] (cap 2), [1位破陣回防] (cap 2), [鐵壁回防] (cap 1), [1位成員回防] (up to cap),
   *   [集中回防] (75% AI including both hunters & both breakers; supersedes any prior follow directive).
   */
  private handleIssueTacticalOrder(
    clubId: string,
    buildingId: string,
    kind: TacticalOrderKind,
    role: TacticalOrderRole,
  ): CommandResult {
    const club = this.clubs[clubId]
    const building = this.buildings[buildingId]
    if (!club || club.eliminated || !building) {
      return { ok: false, reason: '目標社團或建築無效' }
    }

    if (kind === 'attack' && !this.canIssueAttackOrder(clubId, buildingId)) {
      return { ok: false, reason: '僅可對中立或敵對社團的建築物／社團大廳下達進攻指令' }
    }
    if (kind === 'attack' && this.isAttackRouteBlocked(clubId, buildingId)) {
      return { ok: false, reason: NO_OWNED_ROUTE_ERROR }
    }
    if (kind === 'defense' && !this.canIssueDefenseOrder(clubId, buildingId)) {
      return { ok: false, reason: '僅可對我方已佔領的建築物／社團大廳下達回防指令' }
    }

    const aiUnits = this.unitOrder
      .map((id) => this.units[id])
      .filter((u) => u.clubId === clubId && u.id !== this.controlledUnitId)
      .sort((a, b) => a.rankInClub - b.rankInClub)

    if (aiUnits.length === 0) {
      return { ok: false, reason: '本社團無可調度的 AI 成員' }
    }

    const routePlan =
      kind === 'attack' ? this.computeShortestRoutePlanToTarget(clubId, buildingId) : undefined
    const actionLabel = kind === 'attack' ? '進攻' : '回防'

    if (role === 'concentrated') {
      // Supersede prior non-manual tactical follow directives, preserving manually assigned specific members!
      this.clearClubTacticalOrders(clubId, undefined, undefined, true)
      this.valhallaShortestRouteOrderClubIds.delete(clubId)
      this.valhallaRouteModeByClub.delete(clubId)

      const eligibleAiUnits = aiUnits.filter(
        (u) => !this.unitTacticalOrders.get(u.id)?.manualSpecific,
      )
      const targetCount = Math.min(
        eligibleAiUnits.length,
        Math.max(1, Math.round(aiUnits.length * 0.75)),
      )
      const hunters = eligibleAiUnits.filter((u) => u.role === 'hunter')
      const breakers = eligibleAiUnits.filter((u) => u.role === 'breaker')
      const bulwarks = eligibleAiUnits.filter((u) => u.role === 'bulwark')
      const normals = eligibleAiUnits.filter((u) => u.role === 'normal')

      const selected: UnitRuntimeState[] = []
      const pickedIds = new Set<string>()
      const pick = (u: UnitRuntimeState) => {
        if (selected.length >= targetCount || pickedIds.has(u.id)) return
        pickedIds.add(u.id)
        selected.push(u)
      }

      // Guarantee BOTH hunters and BOTH breakers (if not manually assigned) are included in the 75% squad!
      for (const h of hunters.slice(0, 2)) pick(h)
      for (const br of breakers.slice(0, 2)) pick(br)
      for (const bw of bulwarks.slice(0, 1)) pick(bw)
      for (const nm of normals) pick(nm)
      // Fallback if club has extra non-normal slots
      for (const u of eligibleAiUnits) pick(u)

      let dispatched = 0
      for (const u of selected) {
        const order: UnitTacticalOrder = {
          kind,
          targetBuildingId: buildingId,
          roleBucket: u.role === 'normal' ? 'member' : u.role,
          concentrated: true,
        }
        this.unitTacticalOrders.set(u.id, order)
        if (this.tryImmediateDispatchForOrder(u, order, routePlan)) {
          dispatched++
        }
      }

      this.concentratedOrderByClub.set(clubId, { kind, targetBuildingId: buildingId })

      const routeHint =
        kind === 'attack' && routePlan && routePlan.remainingHops > 1
          ? `，沿最短 ${routePlan.remainingHops} 座建築路線推進`
          : ''
      this.pushEvent(
        'phase',
        `[集中${actionLabel}] 「${club.name}」下達集中${actionLabel}「${building.name}」（75% AI 共 ${selected.length} 人含雙獵影與雙破陣跟隨${routeHint}，先前跟隨指令已失效；立即出動 ${dispatched} 人）！`,
        club.color,
        building.id,
      )
      return { ok: true }
    }

    // Single-unit role dispatch: hunter (cap 2), breaker (cap 2), bulwark (cap 1), member (cap normals.length)
    const targetRole: MemberRole = role === 'member' ? 'normal' : role
    const rolePool = aiUnits.filter((u) => u.role === targetRole)
    const cap =
      role === 'hunter'
        ? Math.min(2, rolePool.length)
        : role === 'breaker'
          ? Math.min(2, rolePool.length)
          : role === 'bulwark'
            ? Math.min(1, rolePool.length)
            : rolePool.length

    if (cap === 0) {
      const roleName =
        role === 'hunter'
          ? '獵影'
          : role === 'breaker'
            ? '破陣'
            : role === 'bulwark'
              ? '鐵壁'
              : '普通成員'
      return { ok: false, reason: `本社團無可指派的${roleName}` }
    }

    const alreadyOnThisTarget = rolePool.filter((u) => {
      const ord = this.unitTacticalOrders.get(u.id)
      return Boolean(ord && ord.kind === kind && ord.targetBuildingId === buildingId)
    })

    if (alreadyOnThisTarget.length >= cap) {
      const roleName =
        role === 'hunter'
          ? '獵影'
          : role === 'breaker'
            ? '破陣'
            : role === 'bulwark'
              ? '鐵壁'
              : '成員'
      return { ok: false, reason: `${roleName}${actionLabel}已達上限（${alreadyOnThisTarget.length}/${cap}）` }
    }

    // Pick best eligible candidate not yet assigned to this exact (kind, buildingId):
    // Prefer units with NO existing tactical order -> idle -> closest hex distance to building -> stronger rank
    const eligible = rolePool
      .filter((u) => {
        const ord = this.unitTacticalOrders.get(u.id)
        return !(ord && ord.kind === kind && ord.targetBuildingId === buildingId)
      })
      .sort((a, b) => {
        const aHasOrd = this.unitTacticalOrders.has(a.id) ? 1 : 0
        const bHasOrd = this.unitTacticalOrders.has(b.id) ? 1 : 0
        if (aHasOrd !== bHasOrd) return aHasOrd - bHasOrd

        const aIdle = a.status === 'idle' ? 0 : a.status === 'dead' ? 2 : 1
        const bIdle = b.status === 'idle' ? 0 : b.status === 'dead' ? 2 : 1
        if (aIdle !== bIdle) return aIdle - bIdle

        const ba = this.buildings[a.currentBuildingId]
        const bb = this.buildings[b.currentBuildingId]
        const da = ba
          ? Math.max(
              Math.abs(ba.q - building.q),
              Math.abs(ba.r - building.r),
              Math.abs(-ba.q - ba.r - (-building.q - building.r)),
            )
          : 999
        const db = bb
          ? Math.max(
              Math.abs(bb.q - building.q),
              Math.abs(bb.r - building.r),
              Math.abs(-bb.q - bb.r - (-building.q - building.r)),
            )
          : 999
        if (da !== db) return da - db
        return a.rankInClub - b.rankInClub
      })

    const chosen = eligible[0]
    if (!chosen) {
      return { ok: false, reason: '已達上限' }
    }

    const order: UnitTacticalOrder = {
      kind,
      targetBuildingId: buildingId,
      roleBucket: role,
      concentrated: false,
      manualSpecific: role === 'hunter' || role === 'breaker' || role === 'bulwark',
    }
    this.unitTacticalOrders.set(chosen.id, order)
    this.tryImmediateDispatchForOrder(chosen, order, routePlan)

    const roleName =
      role === 'hunter'
        ? '獵影'
        : role === 'breaker'
          ? '破陣'
          : role === 'bulwark'
            ? '鐵壁'
            : '成員'
    const nextCount = alreadyOnThisTarget.length + 1
    const routeHint =
      kind === 'attack' && routePlan && routePlan.remainingHops > 1
        ? `（自動沿最短 ${routePlan.remainingHops} 座建築路線推進）`
        : ''
    this.pushEvent(
      'system',
      `[戰術指派] 「${club.name}」指派 ${roleName}「${chosen.name}」${actionLabel}「${building.name}」（${nextCount}/${cap}）${routeHint}`,
      club.color,
      building.id,
    )
    return { ok: true }
  }

  /**
   * Assigns a specific club member (`unitId`) to attack or garrison (`defense`) `buildingId`.
   */
  private handleAssignUnitTacticalOrder(
    clubId: string,
    unitId: string,
    buildingId: string,
    kind: TacticalOrderKind,
  ): CommandResult {
    const club = this.clubs[clubId]
    const building = this.buildings[buildingId]
    const unit = this.units[unitId]
    if (!club || club.eliminated || !building || !unit || unit.clubId !== clubId) {
      return { ok: false, reason: '目標社團、成員或建築無效' }
    }
    if (unit.id === this.controlledUnitId) {
      return { ok: false, reason: '該成員目前由玩家手動控制' }
    }

    if (kind === 'attack' && !this.canIssueAttackOrder(clubId, buildingId)) {
      return { ok: false, reason: '僅可對無人佔領、中立或敵對社團的建築物下達進攻指令' }
    }
    if (kind === 'attack' && this.isAttackRouteBlocked(clubId, buildingId)) {
      return { ok: false, reason: NO_OWNED_ROUTE_ERROR }
    }
    if (kind === 'defense' && !this.canIssueDefenseOrder(clubId, buildingId)) {
      return { ok: false, reason: '僅可對我方已佔領的建築物下達駐守指令' }
    }

    const routePlan =
      kind === 'attack' ? this.computeShortestRoutePlanToTarget(clubId, buildingId) : undefined
    const roleBucket: UnitTacticalOrder['roleBucket'] =
      unit.role === 'normal' ? 'member' : unit.role
    const order: UnitTacticalOrder = {
      kind,
      targetBuildingId: buildingId,
      roleBucket,
      concentrated: false,
      manualSpecific: true,
    }

    this.unitTacticalOrders.set(unit.id, order)
    this.tryImmediateDispatchForOrder(unit, order, routePlan)

    const actionLabel = kind === 'attack' ? '進攻' : '駐守'
    const routeHint =
      kind === 'attack' && routePlan && routePlan.remainingHops > 1
        ? `（自動沿最短 ${routePlan.remainingHops} 座建築路線推進）`
        : ''
    this.pushEvent(
      'system',
      `[指定${actionLabel}] 「${club.name}」指定成員「${unit.name}」前往${actionLabel}「${building.name}」${routeHint}`,
      club.color,
      building.id,
    )
    return { ok: true }
  }

  stepTicks(ticks: number): void {
    for (let i = 0; i < ticks; i++) {
      if (this.finished) break
      this.stepOneTick()
    }
  }

  stepOneTick(): void {
    if (this.finished) return

    const dt = SIM_TICK_SECONDS
    this.tickCount += 1
    this.elapsedSeconds = Number((this.tickCount * dt).toFixed(2))

    if (!this.phase2Active && this.elapsedSeconds >= this.rules.phase2UnlockSeconds) {
      this.phase2Active = true
      this.pushEvent(
        'phase',
        '安全期結束，進入「混戰期」！社團大廳解除保護，同時啟用「戰略部」50% 額外 +1 攻城傷害！',
      )
    }

    const unitsByBuilding: Record<string, UnitRuntimeState[]> = {}
    const inboundUnitsByBuilding: Record<string, UnitRuntimeState[]> = {}
    for (const bId of this.buildingOrder) {
      unitsByBuilding[bId] = []
      inboundUnitsByBuilding[bId] = []
    }

    for (const uId of this.unitOrder) {
      const unit = this.units[uId]
      const club = this.clubs[unit.clubId]
      if (!club || club.eliminated) continue

      if (unit.featherCooldownRemaining > 0) {
        unit.featherCooldownRemaining = Math.max(
          0,
          Number((unit.featherCooldownRemaining - dt).toFixed(2)),
        )
      }

      if (unit.status === 'dead') {
        if (unit.respawnRemainingSeconds > 0) {
          unit.respawnRemainingSeconds = Math.max(
            0,
            Number((unit.respawnRemainingSeconds - dt).toFixed(2)),
          )
          if (unit.respawnRemainingSeconds <= 0) {
            if (unit.serumRevivePending) {
              this.respawnUnitAtHall(unit, club)
            } else if (unit.freeRespawnsUsed < this.rules.freeRespawnLimit) {
              unit.freeRespawnsUsed += 1
              this.respawnUnitAtHall(unit, club)
            }
          }
        }
      } else if (unit.status === 'moving') {
        unit.moveRemainingSeconds = Math.max(
          0,
          Number((unit.moveRemainingSeconds - dt).toFixed(2)),
        )
        if (unit.moveRemainingSeconds <= 0 && unit.targetBuildingId) {
          unit.currentBuildingId = unit.targetBuildingId
          if (club.ownedBuildingIds.has(unit.currentBuildingId)) {
            unit.lastOwnedBuildingId = unit.currentBuildingId
          }
          unit.targetBuildingId = null
          unit.movePath = []
          unit.moveTotalSeconds = 0
          unit.status = 'idle'
        } else if (unit.targetBuildingId) {
          inboundUnitsByBuilding[unit.targetBuildingId]?.push(unit)
        }
      }

      if (unit.status !== 'dead' && unit.status !== 'moving') {
        unitsByBuilding[unit.currentBuildingId]?.push(unit)
      }
    }

    if (this.aiEnabled) {
      if (this.tickCount % 10 === 0) {
        this.evaluateAutoAllyCorridorYields()
      }
      this.runAiSlice(unitsByBuilding, inboundUnitsByBuilding)
    }

    this.resolveActiveDuels(dt)
    this.resolveBuildingCombat(unitsByBuilding, dt)

    if (this.tickCount % 25 === 0) {
      for (const uId of this.unitOrder) {
        const u = this.units[uId]
        const c = this.clubs[u.clubId]
        if (c && !c.eliminated && u.status !== 'dead') {
          this.staminaSumSamples += u.stamina
          this.staminaCountSamples += 1
        }
      }
    }

    // Check if focus Club's own Club Hall is under enemy attack -> emit urgent alert event!
    const focusHallAlert = this.getFocusHallAlert()
    if (focusHallAlert) {
      if (
        !this.focusHallAlertActive ||
        this.elapsedSeconds - this.lastFocusHallAlertLogAt >= 20
      ) {
        const attackerLabel =
          focusHallAlert.attackers.length > 0
            ? focusHallAlert.attackers.map((a) => `「${a.clubName}」`).join('、')
            : '敵方社團'
        this.pushEvent(
          'elimination',
          `🚨 警示！我方社團大廳「${focusHallAlert.hallName}」正遭遇${attackerLabel}進攻（血量 ${focusHallAlert.hp}/${focusHallAlert.maxHp}）！`,
          '#ef4444',
          focusHallAlert.hallId,
        )
        this.lastFocusHallAlertLogAt = this.elapsedSeconds
      }
      this.focusHallAlertActive = true
    } else {
      this.focusHallAlertActive = false
    }

    const activeClubs = this.clubOrder.filter((id) => !this.clubs[id].eliminated)
    if (activeClubs.length <= 1) {
      this.finished = true
      this.finishReason = 'last_club_standing'
      const survivor = activeClubs[0] ? this.clubs[activeClubs[0]] : null
      this.pushEvent(
        'system',
        survivor
          ? `戰局提前結束！僅剩「${survivor.name}」存活稱霸全圖！`
          : '戰局結束！',
        survivor?.color,
      )
    } else if (this.elapsedSeconds >= this.rules.matchDurationSeconds) {
      this.finished = true
      this.finishReason = 'time_up'
      this.pushEvent(
        'system',
        `${Math.round(this.rules.matchDurationSeconds / 60)} 分鐘倒數結束！領地爭奪戰正式進入結算。`,
      )
    }
  }

  private runAiSlice(
    unitsByBuilding: Record<string, UnitRuntimeState[]>,
    inboundUnitsByBuilding: Record<string, UnitRuntimeState[]>,
  ): void {
    const slice = this.tickCount % 10
    const aiClubs: Record<string, AiClubView> = {}
    for (const cId of this.clubOrder) {
      const c = this.clubs[cId]
      aiClubs[cId] = {
        id: c.id,
        eliminated: c.eliminated,
        homeHallId: c.homeHallId,
        ownedBuildingIds: c.ownedBuildingIds,
        hasStrategicBuff: c.strategicCount > 0,
        totalPower: c.totalBasePower,
      }
    }

    const valhallaShortestRouteByClub: Record<
      string,
      {
        routeIds: ReadonlySet<string>
        nextFrontierIds: ReadonlySet<string>
        distToValhalla?: Record<string, number>
      }
    > = {}
    for (const cId of this.valhallaShortestRouteOrderClubIds) {
      if (this.isValhallaShortestRouteActive(cId)) {
        const plan = this.computeActiveValhallaRoutePlan(cId)
        valhallaShortestRouteByClub[cId] = {
          routeIds: plan.routeIds,
          nextFrontierIds: plan.nextFrontierIds,
          distToValhalla: plan.distToValhalla,
        }
      }
    }

    const tacticalRouteByKey: Record<
      string,
      {
        routeIds: ReadonlySet<string>
        nextFrontierIds: ReadonlySet<string>
        distToTarget: Record<string, number>
      }
    > = {}
    for (const [uId, ord] of this.unitTacticalOrders.entries()) {
      if (ord.kind !== 'attack') continue
      const u = this.units[uId]
      if (!u) continue
      const key = `${u.clubId}:${ord.targetBuildingId}`
      if (!tacticalRouteByKey[key]) {
        const plan = this.computeShortestRoutePlanToTarget(u.clubId, ord.targetBuildingId)
        tacticalRouteByKey[key] = {
          routeIds: plan.routeIds,
          nextFrontierIds: plan.nextFrontierIds,
          distToTarget: plan.distToTarget,
        }
      }
    }

    // Latch Club Hall Ally yield if Focus Club [集中進攻] outnumbers & outpowers Allies at that Club Hall
    const focusClubId = this.diplomacy?.focusClubId ?? null
    const focusConc = focusClubId ? this.concentratedOrderByClub.get(focusClubId) : undefined
    if (focusClubId && focusConc && focusConc.kind === 'attack') {
      const targetHall = this.buildings[focusConc.targetBuildingId]
      if (targetHall && targetHall.type === 'club_hall') {
        const occ = unitsByBuilding[targetHall.id] ?? []
        let fCount = 0
        let fPower = 0
        let aCount = 0
        let aPower = 0
        for (const u of occ) {
          if (u.status === 'dead' || u.status === 'moving') continue
          const ep = calcEffectivePower(u.basePower, u.stamina, this.rules.initialStamina)
          if (u.clubId === focusClubId) {
            fCount++
            fPower += ep
          } else if (areClubsAllied(u.clubId, focusClubId, this.diplomacy)) {
            aCount++
            aPower += ep
          }
        }
        if (aCount > 0 && fCount > aCount && fPower > aPower) {
          this.clubHallYieldedToFocus.add(targetHall.id)
        }
      }
    }

    const ctx = {
      elapsedSeconds: this.elapsedSeconds,
      phase2Active: this.phase2Active,
      rules: this.rules,
      graph: this.graph,
      buildings: this.buildings as Record<string, AiBuildingView>,
      clubs: aiClubs,
      unitsByBuilding: unitsByBuilding as Record<string, AiUnitView[]>,
      inboundUnitsByBuilding: inboundUnitsByBuilding as Record<string, AiUnitView[]>,
      diplomacy: this.diplomacy,
      valhallaId: this.valhallaId,
      valhallaDistById: this.valhallaDistById,
      clubHallDistById: this.clubHallDistById,
      focusAttackPriorityClubIds: this.focusAttackPriorityClubIds,
      clubFrontDorms: this.clubFrontDorms,
      clubValhallaRouteIds: this.clubValhallaRouteIds,
      hostileValhallaCorridorIds: this.hostileValhallaCorridorIds,
      coalitionValhallaCorridorIds: this.coalitionValhallaCorridorIds,
      yieldedBuildings: this.yieldedBuildings,
      valhallaShortestRouteByClub,
      unitTacticalOrders: this.unitTacticalOrders,
      concentratedOrderByClub: this.concentratedOrderByClub,
      clubHallYieldedToFocus: this.clubHallYieldedToFocus,
      tacticalRouteByKey,
      rng: this.rng,
    }

    for (let i = slice; i < this.unitOrder.length; i += 10) {
      const uId = this.unitOrder[i]
      if (uId === this.controlledUnitId) continue
      const unit = this.units[uId]
      const cmd = decideAiCommandForUnit(unit, ctx)
      if (cmd) {
        this.dispatchCommand(cmd)
      }
    }
  }

  private resolveActiveDuels(dt: number): void {
    const duelIds = Object.keys(this.duels)
    for (const duelId of duelIds) {
      const duel = this.duels[duelId]
      if (!duel) continue

      const unitA = this.units[duel.unitAId]
      const unitB = this.units[duel.unitBId]
      if (
        !unitA ||
        !unitB ||
        unitA.status !== 'in_pvp' ||
        unitB.status !== 'in_pvp' ||
        this.clubs[unitA.clubId]?.eliminated ||
        this.clubs[unitB.clubId]?.eliminated
      ) {
        if (unitA && unitA.duelId === duelId) {
          unitA.duelId = null
          if (unitA.status === 'in_pvp') unitA.status = 'idle'
        }
        if (unitB && unitB.duelId === duelId) {
          unitB.duelId = null
          if (unitB.status === 'in_pvp') unitB.status = 'idle'
        }
        delete this.duels[duelId]
        continue
      }

      duel.remainingSeconds = Math.max(0, Number((duel.remainingSeconds - dt).toFixed(2)))
      if (duel.remainingSeconds > 0) continue

      const outcome = resolvePvpDuel(unitA, unitB, this.rules, this.rng)
      const winner = this.units[outcome.winnerId]
      const loser = this.units[outcome.loserId]
      const winnerClub = this.clubs[winner.clubId]
      const loserClub = this.clubs[loser.clubId]

      winner.stamina = deductStamina(winner.stamina, this.rules.pvpStaminaCost, this.rules.minStamina)
      loser.stamina = deductStamina(loser.stamina, this.rules.pvpStaminaCost, this.rules.minStamina)

      winner.kills += 1
      winner.winStreak += 1
      winner.personalScore += this.rules.personalScoreKill
      winner.duelId = null
      winner.status = 'idle'
      winnerClub.totalKills += 1

      loser.deaths += 1
      loser.winStreak = 0
      loser.personalScore += this.rules.personalScoreDeath
      loser.duelId = null
      loserClub.totalDeaths += 1
      this.enterDeadState(loser)

      this.totalPvpResolved += 1
      const b = this.buildings[duel.buildingId]
      if (b) {
        b.lastFlashAt = this.elapsedSeconds
        b.lastFlashKind = 'pvp'
      }

      if (
        winner.id === this.controlledUnitId ||
        loser.id === this.controlledUnitId ||
        (b?.type === 'valhalla' && winner.role !== 'normal')
      ) {
        this.pushEvent(
          'pvp',
          `[${b?.name ?? ''}] ${winnerClub.name}·${winner.name} 擊敗 ${loserClub.name}·${loser.name}（實時戰力 ${Math.round(outcome.powerA)} vs ${Math.round(outcome.powerB)}）`,
          winnerClub.color,
          b?.id,
        )
      }

      delete this.duels[duelId]
    }
  }

  private resolveBuildingCombat(
    unitsByBuilding: Record<string, UnitRuntimeState[]>,
    dt: number,
  ): void {
    for (const bId of this.buildingOrder) {
      const building = this.buildings[bId]
      const occupants = unitsByBuilding[bId]
      if (!occupants || occupants.length === 0) continue

      // Check if ANY two present units belong to non-allied (hostile/neutral) clubs
      const clubsPresent = Array.from(
        new Set(
          occupants
            .filter((u) => u.status !== 'dead' && u.status !== 'moving')
            .map((u) => u.clubId),
        ),
      )

      // Check Club Hall [集中進攻] Ally AI override:
      // If Focus Club has active [集中進攻] on this Club Hall AND Focus count & total real-time power
      // exceed Ally AI count & total real-time power here:
      // - Trapped Ally AI (no adjacent own building) with [重生] left stops sieging so AI can [重生].
      // - Trapped Ally AI with [重生] exhausted stays and fights Neutral/Hostile first, else Allies!
      const trappedExhaustedAllyIds = new Set<string>()
      const trappedRespawnAllyIds = new Set<string>()
      const focusClubId = this.diplomacy?.focusClubId ?? null
      const focusConc = focusClubId ? this.concentratedOrderByClub.get(focusClubId) : undefined
      if (
        building.type === 'club_hall' &&
        focusClubId &&
        focusConc &&
        focusConc.kind === 'attack' &&
        focusConc.targetBuildingId === bId
      ) {
        let focusCount = 0
        let focusEffPower = 0
        let allyCount = 0
        let allyEffPower = 0
        for (const u of occupants) {
          if (u.status === 'dead' || u.status === 'moving') continue
          const ep = calcEffectivePower(u.basePower, u.stamina, this.rules.initialStamina)
          if (u.clubId === focusClubId) {
            focusCount++
            focusEffPower += ep
          } else if (areClubsAllied(u.clubId, focusClubId, this.diplomacy)) {
            allyCount++
            allyEffPower += ep
          }
        }
        if (allyCount > 0 && focusCount > allyCount && focusEffPower > allyEffPower) {
          this.clubHallYieldedToFocus.add(bId)
          const adjNeighbors = this.graph.neighborsById[bId] ?? []
          for (const u of occupants) {
            if (u.status === 'dead' || u.status === 'moving') continue
            if (u.clubId === focusClubId || !areClubsAllied(u.clubId, focusClubId, this.diplomacy)) {
              continue
            }
            const uClub = this.clubs[u.clubId]
            if (!uClub) continue
            const hasAdjOwn = adjNeighbors.some(
              (nb) => uClub.ownedBuildingIds.has(nb) && !this.isYieldedFromClub(nb, uClub.id),
            )
            if (!hasAdjOwn) {
              if (u.freeRespawnsUsed < this.rules.freeRespawnLimit) {
                // Ensure AI can execute [重生] (MANUAL_RESPAWN) cleanly instead of being locked in siege
                trappedRespawnAllyIds.add(u.id)
                if (u.status === 'sieging') {
                  u.status = 'idle'
                  u.siegeTimer = 0
                }
              } else {
                trappedExhaustedAllyIds.add(u.id)
              }
            }
          }
        }
      }

      let hasNonAlliedPair = false
      for (let i = 0; i < clubsPresent.length && !hasNonAlliedPair; i++) {
        for (let j = i + 1; j < clubsPresent.length; j++) {
          if (!areClubsAllied(clubsPresent[i], clubsPresent[j], this.diplomacy)) {
            hasNonAlliedPair = true
            break
          }
        }
      }

      const hasTrappedAllyFallbackPvp =
        !hasNonAlliedPair &&
        trappedExhaustedAllyIds.size > 0 &&
        clubsPresent.length >= 2

      if (hasNonAlliedPair || hasTrappedAllyFallbackPvp) {
        // Immediate >30% power-gap retreat check for attacking AI units (!atOwnBuilding)
        // before PvP locks them in, so 10-slice AI timing never prevents the retreat rule!
        // Tier 1 ([獵影/破陣/鐵壁/指定成員]) and Tier 2 ([集中進攻/回防] / 英靈殿路線) units
        // do NOT retreat — they prioritize fighting Neutral/Hostile enemies inside the building!
        const getOrderPriority = (u: UnitRuntimeState): 0 | 1 | 2 => {
          const ord = this.unitTacticalOrders.get(u.id)
          if (ord?.manualSpecific) return 2 // Tier 1 (最優先級)
          if (
            ord?.concentrated ||
            (this.isValhallaShortestRouteActive(u.clubId) && u.rankInClub % 4 !== 0)
          ) {
            return 1 // Tier 2 (次優先級)
          }
          return 0
        }

        if (this.aiEnabled && hasNonAlliedPair) {
          const adjNeighbors = this.graph.neighborsById[bId] ?? []
          for (const u of occupants) {
            if (u.id === this.controlledUnitId) continue
            if (u.status !== 'idle' && u.status !== 'sieging') continue
            // Priority-ordered units fight Neutral/Hostile enemies instead of retreating
            if (getOrderPriority(u) > 0) continue
            const uClub = this.clubs[u.clubId]
            if (!uClub || uClub.eliminated) continue
            // Only applies when attacking a non-owned building or Club Hall (!atOwnBuilding)
            if (uClub.ownedBuildingIds.has(bId)) continue

            const myEp = calcEffectivePower(u.basePower, u.stamina, this.rules.initialStamina)
            let strongestEnemyEp = 0
            for (const other of occupants) {
              if (other.status === 'dead' || other.status === 'moving') continue
              if (areClubsAllied(u.clubId, other.clubId, this.diplomacy)) continue
              const ep = calcEffectivePower(
                other.basePower,
                other.stamina,
                this.rules.initialStamina,
              )
              if (ep > strongestEnemyEp) strongestEnemyEp = ep
            }

            if (strongestEnemyEp > myEp * 1.3) {
              const adjOwn = adjNeighbors.filter(
                (nb) =>
                  nb !== bId &&
                  uClub.ownedBuildingIds.has(nb) &&
                  !this.isYieldedFromClub(nb, uClub.id),
              )
              if (adjOwn.length > 0) {
                const retreatId =
                  u.lastOwnedBuildingId && adjOwn.includes(u.lastOwnedBuildingId)
                    ? u.lastOwnedBuildingId
                    : adjOwn[0]
                this.dispatchCommand({
                  type: 'MOVE_UNIT',
                  unitId: u.id,
                  targetBuildingId: retreatId,
                })
              }
            }
          }
        }

        // PvP takes strict priority over Siege
        const freeForPvp: UnitRuntimeState[] = []
        for (const u of occupants) {
          if (u.status === 'sieging') {
            u.status = 'idle'
            u.siegeTimer = 0
          }
          if (u.status === 'idle') {
            freeForPvp.push(u)
          }
        }

        if (freeForPvp.length >= 2) {
          const shuffled = this.rng.shuffle(freeForPvp)
          // Prioritize Tier 1 (2) -> Tier 2 (1) -> Normal (0) units into Neutral/Hostile PvP first!
          if (hasNonAlliedPair) {
            shuffled.sort((a, b) => getOrderPriority(b) - getOrderPriority(a))
          }
          const used = new Set<string>()
          for (let i = 0; i < shuffled.length; i++) {
            const a = shuffled[i]
            if (used.has(a.id)) continue
            for (let j = i + 1; j < shuffled.length; j++) {
              const b = shuffled[j]
              if (used.has(b.id)) continue
              if (a.clubId === b.clubId) continue

              if (hasNonAlliedPair) {
                // Priority 1: Always pair Neutral/Hostile enemies first!
                if (areClubsAllied(a.clubId, b.clubId, this.diplomacy)) continue
              } else {
                // Priority 2 (no Neutral/Hostile present): Trapped exhausted Ally fights other Allies!
                if (!trappedExhaustedAllyIds.has(a.id) && !trappedExhaustedAllyIds.has(b.id)) {
                  continue
                }
              }

              used.add(a.id)
              used.add(b.id)
              const ironWall = a.ironWallAvailable || b.ironWallAvailable
              if (a.ironWallAvailable) a.ironWallAvailable = false
              if (b.ironWallAvailable) b.ironWallAvailable = false

              const duration = ironWall
                ? this.rules.pvpBulwarkFirstDurationSeconds
                : this.rules.pvpDurationSeconds
              const duelId = `d_${this.nextDuelSeq++}`
              this.duels[duelId] = {
                id: duelId,
                buildingId: bId,
                unitAId: a.id,
                unitBId: b.id,
                remainingSeconds: duration,
                totalSeconds: duration,
                ironWallTriggered: ironWall,
              }
              a.status = 'in_pvp'
              a.duelId = duelId
              b.status = 'in_pvp'
              b.duelId = duelId
              break
            }
          }
        }
        continue
      }

      // No hostile units present -> check if siege is permitted
      if (clubsPresent.length === 0) continue

      // Never siege a building owned by self OR an Ally UNLESS explicitly yielded/ceded
      // OR the unit is an Ally AI in home-reconnection breakout mode (0 serums & 0 free respawns cut off from spawn)!
      const canAnyPresentUnitSiege = occupants.some(
        (u) =>
          u.status !== 'dead' &&
          u.status !== 'moving' &&
          this.canUnitSiegeBuilding(u, building),
      )
      if (!canAnyPresentUnitSiege) {
        for (const u of occupants) {
          if (u.status === 'sieging') {
            u.status = 'idle'
            u.siegeTimer = 0
          }
        }
        continue
      }

      for (const u of occupants) {
        const club = this.clubs[u.clubId]
        if (!club || club.eliminated) continue
        if (trappedRespawnAllyIds.has(u.id) || !this.canUnitSiegeBuilding(u, building)) {
          if (u.status === 'sieging') {
            u.status = 'idle'
            u.siegeTimer = 0
          }
          continue
        }

        if (u.status === 'idle') {
          u.status = 'sieging'
          u.siegeTimer = this.rules.siegeDurationSeconds
        }
        if (u.status !== 'sieging') continue

        u.siegeTimer = Math.max(0, Number((u.siegeTimer - dt).toFixed(2)))
        if (u.siegeTimer > 0) continue

        const strategicBuffActive = this.phase2Active && club.strategicCount > 0
        u.stamina = deductStamina(u.stamina, this.rules.siegeStaminaCost, this.rules.minStamina)
        u.siegeHits += 1
        u.personalScore += this.rules.personalScoreSiege
        club.totalSiegeHits += 1
        this.totalSiegeHits += 1

        const { damage } = calcSiegeDamage(u.role, strategicBuffActive, this.rules, this.rng)
        building.hp = Math.max(0, building.hp - damage)
        building.lastFlashAt = this.elapsedSeconds
        building.lastFlashKind = 'siege'

        if (building.hp <= 0) {
          this.handleBuildingCapture(building, club, u)
          for (const occ of occupants) {
            if (occ.status === 'sieging') {
              occ.status = 'idle'
              occ.siegeTimer = 0
            }
          }
          break
        } else {
          u.siegeTimer = this.rules.siegeDurationSeconds
        }
      }
    }
  }

  private handleBuildingCapture(
    building: BuildingRuntimeState,
    capturingClub: ClubRuntimeState,
    lastHitter: UnitRuntimeState,
  ): void {
    const prevOwnerId = building.ownerClubId

    if (prevOwnerId && this.clubs[prevOwnerId]) {
      const prevClub = this.clubs[prevOwnerId]
      prevClub.ownedBuildingIds.delete(building.id)
      prevClub.score = Math.max(0, prevClub.score - building.points)
      if (building.type === 'strategic') {
        prevClub.strategicCount = Math.max(0, prevClub.strategicCount - 1)
      }
    }

    building.ownerClubId = capturingClub.id
    building.hp = building.maxHp
    building.lastFlashAt = this.elapsedSeconds
    building.lastFlashKind = 'capture'
    this.yieldedBuildings.delete(building.id)
    // Auto-clear completed attack orders of capturingClub on this building, and lost defense orders of prevOwner
    this.clearClubTacticalOrders(capturingClub.id, building.id, 'attack')
    if (prevOwnerId) {
      this.clearClubTacticalOrders(prevOwnerId, building.id, 'defense')
    }
    capturingClub.ownedBuildingIds.add(building.id)
    capturingClub.score += building.points
    if (building.type === 'strategic') {
      capturingClub.strategicCount += 1
    }
    this.totalBuildingCaptures += 1

    if (building.type === 'valhalla') {
      this.valhallaCaptures += 1
      const activeMode = this.valhallaRouteModeByClub.get(capturingClub.id) ?? 'min_buildings'
      const hadShortestRouteOrder = this.valhallaShortestRouteOrderClubIds.delete(capturingClub.id)
      this.valhallaRouteModeByClub.delete(capturingClub.id)
      const resetLabel =
        activeMode === 'min_hp'
          ? '以建築物總血量最低的路線進攻英靈殿'
          : '以建築物總量最少的路線進攻英靈殿'
      this.pushEvent(
        'valhalla',
        `英靈殿易手！「${capturingClub.name}」由 ${lastHitter.name} 尾刀奪下英靈殿（+15 積分）${hadShortestRouteOrder ? `，「${resetLabel}」指令已自動解除並回復正常作戰` : ''}！`,
        capturingClub.color,
        building.id,
      )
    } else if (building.type === 'strategic') {
      this.pushEvent(
        'capture',
        `「${capturingClub.name}」佔領 ${building.name}（+7 積分${this.phase2Active ? '，增傷已啟動' : ''}）`,
        capturingClub.color,
        building.id,
      )
    }

    if (
      building.type === 'club_hall' &&
      building.homeClubId &&
      building.homeClubId !== capturingClub.id
    ) {
      const fallenClub = this.clubs[building.homeClubId]
      if (fallenClub && !fallenClub.eliminated) {
        this.eliminateClub(fallenClub, capturingClub, building)
      }
    }
  }

  private eliminateClub(
    fallenClub: ClubRuntimeState,
    conqueror: ClubRuntimeState,
    hall: BuildingRuntimeState,
  ): void {
    fallenClub.eliminated = true
    fallenClub.eliminatedAt = this.elapsedSeconds

    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      if (u.clubId !== fallenClub.id) continue
      if (u.duelId && this.duels[u.duelId]) {
        const d = this.duels[u.duelId]
        const otherId = d.unitAId === u.id ? d.unitBId : d.unitAId
        const other = this.units[otherId]
        if (other && other.duelId === d.id) {
          other.duelId = null
          if (other.status === 'in_pvp') other.status = 'idle'
        }
        delete this.duels[u.duelId]
      }
      u.duelId = null
      u.status = 'dead'
      u.respawnRemainingSeconds = 0
      u.movePath = []
      u.targetBuildingId = null
      u.siegeTimer = 0
    }

    for (const bId of Array.from(fallenClub.ownedBuildingIds)) {
      const b = this.buildings[bId]
      if (!b) continue
      b.ownerClubId = null
      b.hp = b.maxHp
    }
    fallenClub.ownedBuildingIds.clear()
    fallenClub.strategicCount = 0
    fallenClub.score = 0
    this.clearClubTacticalOrders(fallenClub.id)
    this.valhallaShortestRouteOrderClubIds.delete(fallenClub.id)
    this.valhallaRouteModeByClub.delete(fallenClub.id)
    for (const [yBId, order] of Array.from(this.yieldedBuildings.entries())) {
      if (order.fromClubId === fallenClub.id || order.toClubId === fallenClub.id) {
        this.yieldedBuildings.delete(yBId)
      }
    }

    const relTag = areClubsAllied(fallenClub.id, conqueror.id, this.diplomacy)
      ? '（盟友接管）'
      : ''
    this.pushEvent(
      'elimination',
      `社團淘汰！「${conqueror.name}」佔領社團出生點 ${hall.name}${relTag}，「${fallenClub.name}」全軍撤離淘汰！`,
      conqueror.color,
      hall.id,
    )
  }

  private enterDeadState(unit: UnitRuntimeState): void {
    unit.status = 'dead'
    unit.winStreak = 0
    unit.duelId = null
    unit.siegeTimer = 0
    unit.movePath = []
    unit.targetBuildingId = null
    unit.moveRemainingSeconds = 0
    unit.moveTotalSeconds = 0
    unit.inHomeBreakout = false
    unit.serumRevivePending = false

    if (unit.freeRespawnsUsed < this.rules.freeRespawnLimit) {
      unit.respawnRemainingSeconds = this.rules.freeRespawnSeconds
    } else {
      unit.respawnRemainingSeconds = 0
    }
  }

  /**
   * Computes live Attack / Defense / Combat queues for a selected building,
   * matching the tactical building detail panel (進攻隊列 / 防守隊列 / 戰鬥隊列).
   */
  getBuildingQueues(buildingId: string, focusClubId?: string | null): BuildingQueuesSnapshot {
    const attackQueue: BuildingQueueEntry[] = []
    const defenseQueue: BuildingQueueEntry[] = []
    const combatQueue: BuildingQueueEntry[] = []

    const building = this.buildings[buildingId]
    if (!building) {
      return { buildingId, attackQueue, defenseQueue, combatQueue }
    }

    const refClubId = focusClubId ?? this.diplomacy?.focusClubId ?? null

    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      const club = this.clubs[u.clubId]
      if (!club || club.eliminated || u.status === 'dead') continue

      const isMovingHere = u.status === 'moving' && u.targetBuildingId === buildingId
      const isPresentHere = u.status !== 'moving' && u.currentBuildingId === buildingId
      if (!isMovingHere && !isPresentHere) continue

      let relationToFocus: BuildingQueueEntry['relationToFocus'] = 'neutral'
      if (refClubId) {
        if (u.clubId === refClubId) {
          relationToFocus = 'same_club'
        } else {
          const rel = getClubRelationToFocus(u.clubId, this.diplomacy)
          relationToFocus =
            rel === 'self' || rel === 'ally'
              ? 'ally'
              : rel === 'hostile'
                ? 'hostile'
                : 'neutral'
        }
      }

      const duel = u.duelId ? this.duels[u.duelId] : null
      const remainingSeconds =
        u.status === 'moving'
          ? u.moveRemainingSeconds
          : u.status === 'in_pvp' && duel
            ? duel.remainingSeconds
            : u.status === 'sieging'
              ? u.siegeTimer
              : 0

      const unitOrder = this.unitTacticalOrders.get(u.id)
      const entry: BuildingQueueEntry = {
        unitId: u.id,
        name: u.name,
        clubId: club.id,
        clubName: club.name,
        clubColor: club.color,
        role: u.role,
        basePower: u.basePower,
        effectivePower: Math.round(
          calcEffectivePower(u.basePower, u.stamina, this.rules.initialStamina),
        ),
        stamina: u.stamina,
        maxStamina: this.rules.initialStamina,
        status: u.status,
        remainingSeconds,
        relationToFocus,
        manualOrderKind: unitOrder ? unitOrder.kind : null,
      }

      if (u.status === 'in_pvp') {
        combatQueue.push(entry)
      } else {
        const isDefender =
          Boolean(building.ownerClubId) &&
          areClubsAllied(u.clubId, building.ownerClubId!, this.diplomacy) &&
          !this.isYieldedToClub(building.id, u.clubId)
        if (isDefender) {
          defenseQueue.push(entry)
        } else {
          attackQueue.push(entry)
        }
      }
    }

    const byPowerDesc = (a: BuildingQueueEntry, b: BuildingQueueEntry) =>
      b.effectivePower - a.effectivePower
    attackQueue.sort(byPowerDesc)
    defenseQueue.sort(byPowerDesc)
    combatQueue.sort(byPowerDesc)

    return { buildingId, attackQueue, defenseQueue, combatQueue }
  }

  private respawnUnitAtHall(unit: UnitRuntimeState, club: ClubRuntimeState): void {
    unit.status = 'idle'
    unit.currentBuildingId = club.homeHallId
    unit.lastOwnedBuildingId = club.homeHallId
    unit.stamina = this.rules.initialStamina
    unit.ironWallAvailable = unit.role === 'bulwark'
    unit.respawnRemainingSeconds = 0
    unit.serumRevivePending = false
    unit.siegeTimer = 0
    unit.duelId = null
  }

  private pushEvent(
    kind: BattleEventKind,
    message: string,
    clubColor?: string,
    buildingId?: string,
  ): void {
    this.events.unshift({
      id: this.nextEventId++,
      timeSeconds: this.elapsedSeconds,
      kind,
      message,
      clubColor,
      buildingId,
    })
    if (this.events.length > 300) {
      this.events.length = 300
    }
  }

  /** Builds a compact snapshot for 60fps Canvas rendering (also supports highlighting spectated unit!) */
  getRenderSnapshot(
    highlightUnitId?: string | null,
    perspectiveClubId?: string | null,
  ): BattleRenderSnapshot {
    const focusUnitId = highlightUnitId ?? this.controlledUnitId
    const focusClubId =
      perspectiveClubId ??
      this.diplomacy?.focusClubId ??
      (focusUnitId ? this.units[focusUnitId]?.clubId ?? null : null)
    const homeHallAlert = this.getFocusHallAlert(focusClubId)
    const buildingsOut: Record<string, BuildingVisualState> = {}
    const clubCountsByB: Record<string, Map<string, number>> = {}
    const pvpByB = new Set<string>()
    const siegeByB = new Set<string>()
    let focusBuildingId: string | null = null

    for (const d of Object.values(this.duels)) {
      pvpByB.add(d.buildingId)
    }

    const movingUnits: MovingUnitVisual[] = []

    for (const uId of this.unitOrder) {
      const u = this.units[uId]
      const club = this.clubs[u.clubId]
      if (!club || club.eliminated || u.status === 'dead') continue

      if (u.status === 'moving' && u.movePath.length >= 2) {
        const total = Math.max(0.01, u.moveTotalSeconds)
        const progress = Math.min(1, Math.max(0, 1 - u.moveRemainingSeconds / total))
        const segCount = u.movePath.length - 1
        const scaled = progress * segCount
        const segIdx = Math.min(segCount - 1, Math.floor(scaled))
        const segT = scaled - segIdx
        movingUnits.push({
          unitId: u.id,
          clubId: u.clubId,
          clubColor: club.color,
          role: u.role,
          isControlled: u.id === focusUnitId,
          from: u.movePath[segIdx],
          to: u.movePath[segIdx + 1],
          t: segT,
        })
      } else {
        if (u.id === focusUnitId) {
          focusBuildingId = u.currentBuildingId
        }
        if (u.status === 'sieging') {
          siegeByB.add(u.currentBuildingId)
        }
        let m = clubCountsByB[u.currentBuildingId]
        if (!m) {
          m = new Map<string, number>()
          clubCountsByB[u.currentBuildingId] = m
        }
        m.set(u.clubId, (m.get(u.clubId) ?? 0) + 1)
      }
    }

    const tileOwnerColors: Record<string, string> = {}

    for (const bId of this.buildingOrder) {
      const b = this.buildings[bId]
      const occMap = clubCountsByB[bId]
      const clubOccupants: { clubId: string; color: string; count: number }[] = []
      let occupantCount = 0
      if (occMap) {
        for (const [cId, count] of occMap.entries()) {
          occupantCount += count
          clubOccupants.push({
            clubId: cId,
            color: this.clubs[cId]?.color ?? '#ffffff',
            count,
          })
        }
        clubOccupants.sort((a, x) => x.count - a.count)
      }

      const ownerColor = b.ownerClubId ? this.clubs[b.ownerClubId]?.color ?? null : null
      if (ownerColor) {
        tileOwnerColors[hexKey(b.q, b.r)] = ownerColor
      }

      let hallRelationToFocus: BuildingVisualState['hallRelationToFocus']
      let hallClubName: string | undefined
      let hallClubTotalBasePower: number | undefined
      let hallClubColor: string | undefined
      if (b.type === 'club_hall') {
        const hallClubId = b.ownerClubId ?? b.homeClubId
        if (hallClubId) {
          const hallClub = this.clubs[hallClubId]
          if (hallClub) {
            hallClubName = hallClub.name
            hallClubTotalBasePower = hallClub.totalBasePower
            hallClubColor = hallClub.color
          }
          if (focusClubId && hallClubId === focusClubId) {
            hallRelationToFocus = 'self'
          } else if (this.diplomacy) {
            const rel = getClubRelationToFocus(hallClubId, this.diplomacy)
            hallRelationToFocus = rel === 'self' && focusClubId && hallClubId !== focusClubId ? 'ally' : rel
          } else {
            hallRelationToFocus = 'neutral'
          }
        }
      }

      buildingsOut[bId] = {
        id: b.id,
        q: b.q,
        r: b.r,
        ownerClubId: b.ownerClubId,
        ownerColor,
        hp: b.hp,
        maxHp: b.maxHp,
        occupantCount,
        clubOccupants,
        hasActivePvp: pvpByB.has(bId),
        hasActiveSiege: siegeByB.has(bId),
        flashAge: this.elapsedSeconds - b.lastFlashAt,
        flashKind: b.lastFlashKind,
        isProtectedHall:
          !this.phase2Active && b.type === 'club_hall' && b.ownerClubId !== null,
        containsControlledUnit: focusBuildingId === bId,
        hallRelationToFocus,
        hallClubName,
        hallClubTotalBasePower,
        hallClubColor,
        isFocusHallUnderAttack: Boolean(homeHallAlert && b.id === homeHallAlert.hallId),
      }
    }

    // Color connecting road plain hexes when both endpoint buildings belong to the same capturing club
    for (const edge of this.edgeRoadHexes) {
      const ownerA = this.buildings[edge.fromId]?.ownerClubId
      if (!ownerA) continue
      const ownerB = this.buildings[edge.toId]?.ownerClubId
      if (ownerA === ownerB) {
        const col = this.clubs[ownerA]?.color
        if (col) {
          for (const hk of edge.hexKeys) {
            tileOwnerColors[hk] = col
          }
        }
      }
    }

    // When Valhalla is captured, also convert all 6 surrounding plain hexes to the capturing club's color!
    const valhallaOwner = this.buildings[this.valhallaId]?.ownerClubId
    if (valhallaOwner) {
      const valCol = this.clubs[valhallaOwner]?.color
      if (valCol) {
        for (const hk of this.valhallaOuterHexKeys) {
          tileOwnerColors[hk] = valCol
        }
      }
    }

    const controlledReachableTargets = this.controlledUnitId
      ? this.getLegalMoveTargetsForUnit(this.controlledUnitId)
      : new Set<string>()

    return {
      elapsedSeconds: this.elapsedSeconds,
      phase2Active: this.phase2Active,
      buildings: buildingsOut,
      tileOwnerColors,
      movingUnits,
      controlledUnitId: focusUnitId,
      controlledReachableTargets,
      homeHallAlert,
    }
  }
}

export { calcEffectivePower }
