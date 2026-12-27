import { calcEffectivePower, lookupPvpWinChance } from './combat'
import {
  areClubsAllied,
  getClubRelationToFocus,
  getPairwiseRelation,
} from './diplomacy'
import type { DiplomacyConfig } from './diplomacy'
import type { BuildingAdjacencyGraph } from './pathfinding'
import { getConnectedOwnedBuildings, getReachableBuildingTargets } from './pathfinding'
import type { SeededRng } from './rng'
import type {
  BuildingType,
  GameCommand,
  GameRulesConfig,
  MemberRole,
  TacticalOrderKind,
  UnitTacticalOrder,
  YieldedBuildingOrder,
} from './types'

export interface AiUnitView {
  id: string
  clubId: string
  role: MemberRole
  rankInClub: number
  basePower: number
  stamina: number
  feathers: number
  serums: number
  freeRespawnsUsed: number
  serumsUsed: number
  status: 'idle' | 'moving' | 'in_pvp' | 'sieging' | 'dead'
  currentBuildingId: string
  lastOwnedBuildingId: string
  moveRemainingSeconds: number
  moveTotalSeconds: number
  targetBuildingId: string | null
  respawnRemainingSeconds: number
  serumRevivePending?: boolean
  inHomeBreakout: boolean
}

export interface AiBuildingView {
  id: string
  type: BuildingType
  ownerClubId: string | null
  homeClubId: string | null
  hp: number
  maxHp: number
  points: number
  q: number
  r: number
}

export interface AiClubView {
  id: string
  eliminated: boolean
  homeHallId: string
  ownedBuildingIds: ReadonlySet<string>
  hasStrategicBuff: boolean
  totalPower: number
}

export interface AiContext {
  elapsedSeconds: number
  phase2Active: boolean
  rules: GameRulesConfig
  graph: BuildingAdjacencyGraph
  buildings: Record<string, AiBuildingView>
  clubs: Record<string, AiClubView>
  unitsByBuilding: Record<string, AiUnitView[]>
  /** Units currently moving toward each buildingId */
  inboundUnitsByBuilding: Record<string, AiUnitView[]>
  diplomacy?: DiplomacyConfig | null
  valhallaId: string
  valhallaDistById: Record<string, number>
  /** Precomputed BFS building-hop distances from every building to each club's homeHallId */
  clubHallDistById: Record<string, Record<string, number>>
  /** Ordered non-ally (hostile/neutral) club IDs for focusClub AI priority attack */
  focusAttackPriorityClubIds: readonly string[]
  clubFrontDorms: Record<string, ReadonlySet<string>>
  /** Per-club shortest building-graph route from homeHall to Valhalla */
  clubValhallaRouteIds: Record<string, ReadonlySet<string>>
  hostileValhallaCorridorIds: ReadonlySet<string>
  coalitionValhallaCorridorIds: ReadonlySet<string>
  /** Active yield/cede directives: `fromClubId` evacuates & stays out while `toClubId` attacks to capture */
  yieldedBuildings: ReadonlyMap<string, YieldedBuildingOrder>
  /** Active Valhalla route directive per club (min_buildings or min_hp; followed by 75% of AI units until Valhalla captured) */
  valhallaShortestRouteByClub: Record<
    string,
    {
      routeIds: ReadonlySet<string>
      nextFrontierIds: ReadonlySet<string>
      distToValhalla?: Record<string, number>
    }
  >
  /** Explicit per-unit tactical follow directives (single role or 75% concentrated attack/defense) */
  unitTacticalOrders: ReadonlyMap<string, UnitTacticalOrder>
  /** Active concentrated attack/defense directive per club */
  concentratedOrderByClub?: ReadonlyMap<string, { kind: TacticalOrderKind; targetBuildingId: string }>
  /** Enemy/neutral Club Halls yielded to Focus Club under [集中進攻]; Ally AI must never return to attack them */
  clubHallYieldedToFocus?: ReadonlySet<string>
  /** Precomputed shortest building route plans keyed by `${clubId}:${targetBuildingId}` */
  tacticalRouteByKey: Record<
    string,
    {
      routeIds: ReadonlySet<string>
      nextFrontierIds: ReadonlySet<string>
      distToTarget: Record<string, number>
    }
  >
  rng: SeededRng
}

function getBestRetreatTarget(unit: AiUnitView, club: AiClubView, ctx: AiContext): string {
  const isYieldedAway = (bId: string) => ctx.yieldedBuildings.get(bId)?.fromClubId === club.id
  if (
    unit.lastOwnedBuildingId &&
    unit.lastOwnedBuildingId !== unit.currentBuildingId &&
    club.ownedBuildingIds.has(unit.lastOwnedBuildingId) &&
    !isYieldedAway(unit.lastOwnedBuildingId)
  ) {
    return unit.lastOwnedBuildingId
  }
  const currB = ctx.buildings[unit.currentBuildingId]
  if (currB) {
    let bestId = club.homeHallId
    let bestD = Infinity
    for (const ownedId of club.ownedBuildingIds) {
      if (ownedId === unit.currentBuildingId || isYieldedAway(ownedId)) continue
      const ob = ctx.buildings[ownedId]
      if (!ob) continue
      const d = Math.max(
        Math.abs(currB.q - ob.q),
        Math.abs(currB.r - ob.r),
        Math.abs(-currB.q - currB.r - (-ob.q - ob.r)),
      )
      if (d < bestD) {
        bestD = d
        bestId = ownedId
      }
    }
    return bestId
  }
  return club.homeHallId
}

/** Focus club (我方) garrisons at most 0~1 AI player on buildings adjacent to Ally-owned buildings */
const FOCUS_ALLY_BORDER_MAX_GARRISON = 1
const ALLY_BORDER_MAX_GARRISON = 3

function isHomeHallUnderAttack(club: AiClubView, ctx: AiContext): boolean {
  const homeHall = ctx.buildings[club.homeHallId]
  if (!homeHall || homeHall.ownerClubId !== club.id) return false
  if (homeHall.hp < homeHall.maxHp) return true
  for (const u of ctx.unitsByBuilding[club.homeHallId] ?? []) {
    if (u.status !== 'dead' && !areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
      return true
    }
  }
  for (const u of ctx.inboundUnitsByBuilding[club.homeHallId] ?? []) {
    if (u.status !== 'dead' && !areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
      return true
    }
  }
  return false
}

/**
 * Returns true if `currentBuildingId` is surrounded by non-owned buildings
 * (either every adjacent building is non-owned, or the owned-building path back to homeHall is severed).
 */
function isSurroundedByNonOwnedBuildings(
  currentBuildingId: string,
  club: AiClubView,
  graph: BuildingAdjacencyGraph,
): boolean {
  if (currentBuildingId === club.homeHallId) return false
  const currNeighbors = graph.neighborsById[currentBuildingId] ?? []
  if (
    currNeighbors.length > 0 &&
    currNeighbors.every((nbId) => !club.ownedBuildingIds.has(nbId))
  ) {
    return true
  }

  if (!club.ownedBuildingIds.has(club.homeHallId)) return true
  const visited = new Set<string>([club.homeHallId])
  const queue: string[] = [club.homeHallId]
  let head = 0
  while (head < queue.length) {
    const curr = queue[head++]
    if (curr === currentBuildingId) return false
    for (const nb of graph.neighborsById[curr] ?? []) {
      if (visited.has(nb) || !club.ownedBuildingIds.has(nb)) continue
      if (nb === currentBuildingId) return false
      visited.add(nb)
      queue.push(nb)
    }
  }

  if (!club.ownedBuildingIds.has(currentBuildingId)) {
    for (const nb of currNeighbors) {
      if (visited.has(nb)) return false
    }
  }
  return true
}

function hasAllyOwnedNeighbor(
  buildingId: string,
  clubId: string,
  ctx: AiContext,
): boolean {
  const nbs = ctx.graph.neighborsById[buildingId] ?? []
  for (const nbId of nbs) {
    const nb = ctx.buildings[nbId]
    if (
      nb?.ownerClubId &&
      nb.ownerClubId !== clubId &&
      areClubsAllied(clubId, nb.ownerClubId, ctx.diplomacy)
    ) {
      return true
    }
  }
  return false
}

function countClubUnitsAtOrHeadingTo(
  buildingId: string,
  clubId: string,
  ctx: AiContext,
): number {
  let count = 0
  for (const u of ctx.unitsByBuilding[buildingId] ?? []) {
    if (u.status !== 'dead' && u.status !== 'moving' && u.clubId === clubId) count++
  }
  for (const u of ctx.inboundUnitsByBuilding[buildingId] ?? []) {
    if (u.status === 'moving' && u.clubId === clubId) count++
  }
  return count
}

/**
 * Finds a directly adjacent building owned by `club` (not yielded away) to retreat to.
 * Prefers `lastOwnedBuildingId`, then connected-to-spawn buildings closest to `homeHallId`.
 * Returns null if there is NO adjacent own building around `unit.currentBuildingId`.
 */
function findAdjacentOwnRetreatTarget(
  unit: AiUnitView,
  club: AiClubView,
  ctx: AiContext,
  connectedFromSpawn: ReadonlySet<string>,
): string | null {
  const neighbors = ctx.graph.neighborsById[unit.currentBuildingId] ?? []
  const adjOwn = neighbors.filter(
    (id) =>
      id !== unit.currentBuildingId &&
      club.ownedBuildingIds.has(id) &&
      ctx.yieldedBuildings.get(id)?.fromClubId !== club.id,
  )
  if (adjOwn.length === 0) return null

  const hallDistMap = ctx.clubHallDistById[club.id] ?? {}
  if (unit.lastOwnedBuildingId && adjOwn.includes(unit.lastOwnedBuildingId)) {
    return unit.lastOwnedBuildingId
  }

  let bestId = adjOwn[0]
  let bestScore = Infinity
  for (const id of adjOwn) {
    const connectedPenalty = connectedFromSpawn.has(id) ? 0 : 100
    const dist = hallDistMap[id] ?? 99
    const score = connectedPenalty + dist
    if (score < bestScore) {
      bestScore = score
      bestId = id
    }
  }
  return bestId
}

/**
 * Returns true iff `unit` is an Ally AI player at an enemy/neutral Club Hall where Focus Club
 * has an active [集中進攻] directive AND Focus Club's member count AND total real-time effective
 * power at that Club Hall BOTH exceed the Ally AI's member count and total real-time effective power.
 */
function isClubHallConcentratedAllyOutnumbered(
  unit: AiUnitView,
  currentB: AiBuildingView,
  ctx: AiContext,
): boolean {
  if (currentB.type !== 'club_hall') return false
  const focusClubId = ctx.diplomacy?.focusClubId
  if (!focusClubId || unit.clubId === focusClubId) return false
  if (!areClubsAllied(unit.clubId, focusClubId, ctx.diplomacy)) return false

  const conc = ctx.concentratedOrderByClub?.get(focusClubId)
  if (!conc || conc.kind !== 'attack' || conc.targetBuildingId !== currentB.id) {
    return false
  }

  const presentHere = ctx.unitsByBuilding[currentB.id] ?? []
  let focusCount = 0
  let focusEffPower = 0
  let allyCount = 0
  let allyEffPower = 0

  for (const u of presentHere) {
    if (u.status === 'dead' || u.status === 'moving') continue
    const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
    if (u.clubId === focusClubId) {
      focusCount++
      focusEffPower += ep
    } else if (areClubsAllied(u.clubId, focusClubId, ctx.diplomacy)) {
      allyCount++
      allyEffPower += ep
    }
  }

  return focusCount > allyCount && focusEffPower > allyEffPower
}

/**
 * Finds the best retreat building owned by `club` that is still connected to `club.homeHallId`
 * and legally reachable from `unit.currentBuildingId` (skipping buildings yielded away by `club`),
 * strictly preferring the direction toward `club.homeHallId` (previous own occupied building).
 */
function findConnectedOwnRetreatTarget(
  unit: AiUnitView,
  club: AiClubView,
  ctx: AiContext,
  connectedFromSpawn: ReadonlySet<string>,
): string | null {
  const reachable = getReachableBuildingTargets(
    unit.currentBuildingId,
    club.ownedBuildingIds,
    ctx.graph,
    club.homeHallId,
  )
  const validOwn = Array.from(reachable).filter(
    (id) =>
      id !== unit.currentBuildingId &&
      club.ownedBuildingIds.has(id) &&
      connectedFromSpawn.has(id) &&
      ctx.yieldedBuildings.get(id)?.fromClubId !== club.id,
  )
  if (validOwn.length === 0) return null

  const directNeighbors = new Set(ctx.graph.neighborsById[unit.currentBuildingId] ?? [])
  const hallDistMap = ctx.clubHallDistById[club.id] ?? {}
  const currHallDist = hallDistMap[unit.currentBuildingId] ?? 99

  // Priority 1: `lastOwnedBuildingId` if directly adjacent (or connected) and in the direction of homeHall!
  if (
    unit.lastOwnedBuildingId &&
    validOwn.includes(unit.lastOwnedBuildingId) &&
    directNeighbors.has(unit.lastOwnedBuildingId) &&
    (hallDistMap[unit.lastOwnedBuildingId] ?? 99) <= currHallDist
  ) {
    return unit.lastOwnedBuildingId
  }

  // Priority 2: Directly adjacent connected-own building strictly closer to homeHallId
  let bestId = validOwn[0]
  let bestScore = Infinity
  for (const id of validOwn) {
    const isDirect = directNeighbors.has(id) ? 0 : 200
    const distToHall = hallDistMap[id] ?? 50
    const movesAwayPenalty = distToHall > currHallDist ? 80 : distToHall === currHallDist ? 20 : 0
    const prevBonus = id === unit.lastOwnedBuildingId ? -2 : 0
    const s = isDirect + movesAwayPenalty + distToHall + prevBonus
    if (s < bestScore) {
      bestScore = s
      bestId = id
    }
  }
  return bestId
}

/**
 * Computes the next step for ANY cut-off AI unit whose road back to `club.homeHallId` is severed,
 * fighting through buildings toward `connectedFromSpawn` until reconnected to its own Club Spawn.
 * Prefers breaking through non-Ally buildings first, falling back to crossing Allied buildings
 * (without ever initiating PvP against Allied players) if all roads are blocked by Allies.
 * Returns `'SIEGE_HERE'` if the unit should stay and siege its current non-owned building,
 * a target `buildingId` to move to, or `null` if no path exists.
 */
function findBestBreakoutMoveTowardHomeHall(
  unit: AiUnitView,
  club: AiClubView,
  ctx: AiContext,
  connectedFromSpawn: ReadonlySet<string>,
): string | 'SIEGE_HERE' | null {
  if (connectedFromSpawn.size === 0) return null
  const currB = ctx.buildings[unit.currentBuildingId]
  if (!currB) return null

  const atOwn = club.ownedBuildingIds.has(unit.currentBuildingId)
  if (!atOwn) {
    const currYield = ctx.yieldedBuildings.get(currB.id)
    const isYieldedToMe = Boolean(
      currYield && currYield.toClubId === club.id && currB.ownerClubId === currYield.fromClubId,
    )
    const isProtectedHall =
      currB.type === 'club_hall' &&
      currB.ownerClubId !== null &&
      !ctx.phase2Active &&
      !isYieldedToMe
    const isNonYieldedAllyHall = Boolean(
      currB.type === 'club_hall' &&
        currB.ownerClubId &&
        currB.ownerClubId !== club.id &&
        areClubsAllied(club.id, currB.ownerClubId, ctx.diplomacy) &&
        !isYieldedToMe,
    )
    if (!isProtectedHall && !isNonYieldedAllyHall) {
      return 'SIEGE_HERE'
    }
    // Stuck on a protected or non-yielded Ally Club Hall -> step onto nearest non-protected neighbor toward homeHall
    const hallDistMap = ctx.clubHallDistById[club.id] ?? {}
    let bestNb: string | null = null
    let bestDist = Infinity
    for (const nb of ctx.graph.neighborsById[unit.currentBuildingId] ?? []) {
      const nbB = ctx.buildings[nb]
      if (!nbB) continue
      const nbYield = ctx.yieldedBuildings.get(nbB.id)
      const nbYieldedToMe = Boolean(
        nbYield && nbYield.toClubId === club.id && nbB.ownerClubId === nbYield.fromClubId,
      )
      if (
        !ctx.phase2Active &&
        nbB.type === 'club_hall' &&
        nbB.ownerClubId &&
        nbB.ownerClubId !== club.id &&
        !nbYieldedToMe
      ) {
        continue
      }
      if (
        nbB.type === 'club_hall' &&
        nbB.ownerClubId &&
        nbB.ownerClubId !== club.id &&
        areClubsAllied(club.id, nbB.ownerClubId, ctx.diplomacy) &&
        !nbYieldedToMe
      ) {
        continue
      }
      const d = hallDistMap[nb] ?? 99
      if (d < bestDist) {
        bestDist = d
        bestNb = nb
      }
    }
    return bestNb
  }

  // Isolated own building / island -> multi-source BFS from localOwned toward connectedFromSpawn
  const localOwned = getConnectedOwnedBuildings(
    unit.currentBuildingId,
    club.ownedBuildingIds,
    ctx.graph,
  )

  const runBfs = (avoidOtherHalls: boolean): string | null => {
    const dist = new Map<string, number>()
    const firstStep = new Map<string, string>()
    const queue: string[] = []

    for (const ownId of localOwned) {
      dist.set(ownId, 0)
      queue.push(ownId)
    }

    let head = 0
    while (head < queue.length) {
      const curr = queue[head++]
      const d = dist.get(curr)!

      for (const nb of ctx.graph.neighborsById[curr] ?? []) {
        if (dist.has(nb)) continue
        const nbB = ctx.buildings[nb]
        if (!nbB) continue

        if (
          !ctx.phase2Active &&
          nbB.type === 'club_hall' &&
          nbB.ownerClubId &&
          nbB.ownerClubId !== club.id
        ) {
          continue
        }
        if (
          avoidOtherHalls &&
          nb !== club.homeHallId &&
          nbB.type === 'club_hall' &&
          nbB.ownerClubId &&
          nbB.ownerClubId !== club.id
        ) {
          continue
        }

        const nextStep = d === 0 ? nb : firstStep.get(curr)!
        if (connectedFromSpawn.has(nb)) {
          return nextStep
        }
        dist.set(nb, d + 1)
        firstStep.set(nb, nextStep)
        queue.push(nb)
      }
    }
    return null
  }

  return runBfs(true) ?? runBfs(false)
}

/**
 * Returns true iff `buildingId` (non-homeHall) borders Allied buildings and EVERY non-owned neighbor
 * is owned by an Ally (not yielded to `club.id`), leaving the Ally AI walled in by Ally non-aggression.
 */
function isBoxedInByAllies(
  buildingId: string,
  club: AiClubView,
  ctx: AiContext,
): boolean {
  if (buildingId === club.homeHallId) return false
  const nbs = ctx.graph.neighborsById[buildingId] ?? []
  if (nbs.length === 0) return false
  let hasAllyNb = false
  for (const nbId of nbs) {
    if (club.ownedBuildingIds.has(nbId)) continue
    const nb = ctx.buildings[nbId]
    if (!nb?.ownerClubId) return false // Unclaimed neighbor is attackable!
    if (!areClubsAllied(club.id, nb.ownerClubId, ctx.diplomacy)) return false // Enemy/Neutral neighbor is attackable!
    const y = ctx.yieldedBuildings.get(nbId)
    if (y && y.toClubId === club.id && nb.ownerClubId === y.fromClubId) return false // Yielded building is attackable!
    hasAllyNb = true
  }
  return hasAllyNb
}

/**
 * Computes tactical commands for a single AI unit:
 * 1. Emergency Club Hall Defense:
 *    - Whenever our Club Hall is under attack, AI players automatically return to defend it.
 *    - If surrounded/cut off by non-owned buildings (and idle), trigger MANUAL_RESPAWN and revive at homeHall.
 * 2. Ally-Border Garrison Cap:
 *    - Owned buildings adjacent to Ally-owned buildings never garrison more than 3 AI players (0~3).
 * 3. Priority Attack Order (Default):
 *    - Tier 1 (Simultaneous): Advance toward Valhalla AND capture unclaimed (neutral) buildings in parallel.
 *    - Tier 2: Attack buildings already captured by non-ally clubs.
 *    - Tier 3: Attack non-ally Club Halls (after 10:00).
 * 4. Defeat-Aware Tactical Retreat & Re-Engage + High-Rank Priority Defense + Diplomacy rules.
 */
export function decideAiCommandForUnit(
  unit: AiUnitView,
  ctx: AiContext,
): GameCommand | null {
  const club = ctx.clubs[unit.clubId]
  if (!club || club.eliminated) return null

  const relToFocus = getClubRelationToFocus(club.id, ctx.diplomacy)
  const isAllyClub = relToFocus === 'ally'
  const isHostileClub = relToFocus === 'hostile'
  const isFocusClub = relToFocus === 'self'
  const frontDorms = ctx.clubFrontDorms[club.id] ?? new Set<string>()
  const myValhallaRoute = ctx.clubValhallaRouteIds[club.id] ?? new Set<string>()
  const myEffPower = calcEffectivePower(unit.basePower, unit.stamina, ctx.rules.initialStamina)
  const hallUnderAttack = isHomeHallUnderAttack(club, ctx)

  // 1. Dead unit: Serum decision
  // Rule: Top 6 highest-power players immediately use serum upon death (while serums > 0);
  // other players decide situationally based on hall threat, Valhalla contest, and remaining free respawns.
  if (unit.status === 'dead') {
    if (unit.serumRevivePending) return null
    if (unit.serums <= 0) return null

    // Top 6 highest-power players revive immediately using serum!
    if (unit.rankInClub <= 6) {
      return { type: 'USE_SERUM', unitId: unit.id }
    }

    const outOfFree = unit.freeRespawnsUsed >= ctx.rules.freeRespawnLimit
    const isMidHigh = unit.rankInClub <= 15

    if (hallUnderAttack) {
      // Emergency hall defense: if free respawn exhausted, revive immediately; otherwise high chance
      if (unit.respawnRemainingSeconds <= 0) {
        return { type: 'USE_SERUM', unitId: unit.id }
      }
      if (ctx.rng.next() < (isMidHigh ? 0.72 : 0.45)) {
        return { type: 'USE_SERUM', unitId: unit.id }
      }
    }

    // Check if our Valhalla is under attack
    const valhalla = Object.values(ctx.buildings).find((b) => b.type === 'valhalla')
    const valhallaThreatened =
      valhalla &&
      valhalla.ownerClubId === club.id &&
      (valhalla.hp < valhalla.maxHp * 0.9 ||
        (ctx.unitsByBuilding[valhalla.id] ?? []).some(
          (u) => u.status !== 'dead' && !areClubsAllied(u.clubId, club.id, ctx.diplomacy),
        ))
    if (valhallaThreatened && ctx.rng.next() < (isMidHigh ? 0.5 : 0.25)) {
      return { type: 'USE_SERUM', unitId: unit.id }
    }

    if (outOfFree && unit.respawnRemainingSeconds <= 0) {
      if (ctx.rng.next() < (isAllyClub ? 0.9 : isMidHigh ? 0.65 : 0.4)) {
        return { type: 'USE_SERUM', unitId: unit.id }
      }
    } else if (outOfFree && ctx.rng.next() < (isMidHigh ? 0.42 : 0.22)) {
      return { type: 'USE_SERUM', unitId: unit.id }
    }
    if (
      ctx.phase2Active &&
      isMidHigh &&
      unit.respawnRemainingSeconds > 25 &&
      ctx.rng.next() < 0.16
    ) {
      return { type: 'USE_SERUM', unitId: unit.id }
    }
    return null
  }

  // 2. Moving unit: By default, ALL AI players use feathers to accelerate until feathers run out
  // (respecting the < 9s feather disable rule)
  if (unit.status === 'moving') {
    if (
      unit.feathers > 0 &&
      unit.moveRemainingSeconds >= ctx.rules.featherDisableUnderSeconds
    ) {
      return { type: 'USE_FEATHER', unitId: unit.id }
    }
    return null
  }

  // 3. Cannot issue orders during active PvP duel
  if (unit.status === 'in_pvp') {
    return null
  }

  const currentB = ctx.buildings[unit.currentBuildingId]
  if (!currentB) return null
  const atOwnBuilding = club.ownedBuildingIds.has(unit.currentBuildingId)

  // ===== EMERGENCY CLUB HALL DEFENSE =====
  // When our Club Hall is under attack:
  // - AI already inside homeHall stays to defend!
  // - AI outside homeHall automatically returns to defend homeHall;
  //   if surrounded/cut off by non-owned buildings (and idle), trigger MANUAL_RESPAWN to revive at homeHall!
  if (hallUnderAttack) {
    if (unit.currentBuildingId === club.homeHallId) {
      return null
    }
    const surrounded = isSurroundedByNonOwnedBuildings(
      unit.currentBuildingId,
      club,
      ctx.graph,
    )
    if (surrounded && unit.status === 'idle') {
      return { type: 'MANUAL_RESPAWN', unitId: unit.id }
    }
    return {
      type: 'MOVE_UNIT',
      unitId: unit.id,
      targetBuildingId: club.homeHallId,
    }
  }

  // ===== EVACUATE YIELDED / CEDED BUILDING =====
  // If this club yielded/ceded `currentB` to an Ally, evacuate immediately so the Ally can attack cleanly!
  if (atOwnBuilding && ctx.yieldedBuildings.get(currentB.id)?.fromClubId === club.id) {
    const retreatId = getBestRetreatTarget(unit, club, ctx)
    if (retreatId && retreatId !== currentB.id) {
      return {
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: retreatId,
      }
    }
  }

  // ===== TACTICAL DIRECTIVE PRIORITY TIERS =====
  // Tier 1 (最優先級): [獵影/破陣/鐵壁/指定成員 進攻/駐守] (tacticalOrder.manualSpecific === true)
  // Tier 2 (次優先級): [集中進攻/集中回防] & [以建築物總量最少/總血量最低路線進攻英靈殿]
  // Both Tier 1 & Tier 2 members prioritize engaging Neutral/Hostile enemies inside the building rather than retreating!
  const tacticalOrder = ctx.unitTacticalOrders.get(unit.id)
  const valhallaRushPlan = ctx.valhallaShortestRouteByClub[club.id] ?? null
  const hasTier1Order = Boolean(tacticalOrder?.manualSpecific)
  const followsValhallaRush = Boolean(
    valhallaRushPlan && !hasTier1Order && unit.rankInClub % 4 !== 0,
  )
  const hasTier2Order = Boolean(
    !hasTier1Order && (tacticalOrder?.concentrated || followsValhallaRush),
  )
  const hasPriorityTacticalDirective = hasTier1Order || hasTier2Order
  const isManuallyDefendingHere = Boolean(
    tacticalOrder &&
      tacticalOrder.kind === 'defense' &&
      tacticalOrder.targetBuildingId === unit.currentBuildingId &&
      atOwnBuilding,
  )
  const connectedFromSpawn = getConnectedOwnedBuildings(
    club.homeHallId,
    club.ownedBuildingIds,
    ctx.graph,
  )
  const canRespawn =
    unit.serums > 0 || unit.freeRespawnsUsed < ctx.rules.freeRespawnLimit
  const atConnectedOwn = atOwnBuilding && connectedFromSpawn.has(unit.currentBuildingId)
  const cutOffFromSpawn = Boolean(
    unit.currentBuildingId !== club.homeHallId &&
      connectedFromSpawn.size > 0 &&
      (atOwnBuilding
        ? !connectedFromSpawn.has(unit.currentBuildingId)
        : !(ctx.graph.neighborsById[unit.currentBuildingId] ?? []).some((nb) =>
            connectedFromSpawn.has(nb),
          )),
  )
  const inActiveBreakout = Boolean(
    !isManuallyDefendingHere &&
      unit.currentBuildingId !== club.homeHallId &&
      !atConnectedOwn &&
      (unit.inHomeBreakout || cutOffFromSpawn),
  )
  const shouldUseLowStaminaRespawn =
    unit.stamina < 65 && canRespawn && unit.status === 'idle'

  // (0) Club Hall [集中進攻] Ally AI Override:
  // When Focus Club has active [集中進攻] on a Club Hall AND Focus Club's member count + total
  // real-time effective power at that Club Hall exceed the Ally AI's count + total real-time power:
  // - Retreat to an adjacent own building if a road exists.
  // - If no road around to return: use [重生] skill if free charges remain;
  //   if [重生] charges are exhausted, stay at that Club Hall (PvP pairs Neutral/Hostile first, else Allies).
  if (
    isClubHallConcentratedAllyOutnumbered(unit, currentB, ctx) ||
    (isAllyClub && currentB.type === 'club_hall' && ctx.clubHallYieldedToFocus?.has(currentB.id))
  ) {
    const adjOwnRetreatId = findAdjacentOwnRetreatTarget(unit, club, ctx, connectedFromSpawn)
    if (adjOwnRetreatId) {
      return {
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: adjOwnRetreatId,
      }
    }
    if (unit.freeRespawnsUsed < ctx.rules.freeRespawnLimit) {
      return { type: 'MANUAL_RESPAWN', unitId: unit.id }
    }
    // [重生] exhausted -> stay at this Club Hall to fight (Neutral/Hostile first, else Allies)
    return null
  }

  // (1) Power-Gap Retreat (skipped for Tier 1 / Tier 2 priority-ordered units so they fight Neutral/Hostile enemies!):
  // (1a) When attacking a non-owned building or Club Hall (!atOwnBuilding):
  //      If encountering a Neutral/Hostile AI with real-time power > 30% higher than ours,
  //      automatically retreat to an adjacent own building; if no road around to return, continue attacking!
  // (1b) When standing at an own building (atOwnBuilding):
  //      Keep >40% power-gap retreat toward own Club Spawn (or cut-off breakout).
  if (
    !hasPriorityTacticalDirective &&
    !isManuallyDefendingHere &&
    unit.currentBuildingId !== club.homeHallId
  ) {
    const presentHere = ctx.unitsByBuilding[currentB.id] ?? []
    const inboundHere = ctx.inboundUnitsByBuilding[currentB.id] ?? []
    let strongestPresentEnemyPower = 0
    let strongestEnemyPower = 0
    for (const u of presentHere) {
      if (u.status === 'dead' || areClubsAllied(u.clubId, club.id, ctx.diplomacy)) continue
      const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
      if (ep > strongestPresentEnemyPower) strongestPresentEnemyPower = ep
      if (ep > strongestEnemyPower) strongestEnemyPower = ep
    }
    for (const u of inboundHere) {
      if (u.status === 'dead' || areClubsAllied(u.clubId, club.id, ctx.diplomacy)) continue
      const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
      if (ep > strongestEnemyPower) strongestEnemyPower = ep
    }

    if (!atOwnBuilding) {
      if (strongestPresentEnemyPower > myEffPower * 1.3) {
        const adjOwnRetreatId = findAdjacentOwnRetreatTarget(
          unit,
          club,
          ctx,
          connectedFromSpawn,
        )
        if (adjOwnRetreatId) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: adjOwnRetreatId,
          }
        }
        // No road around to return -> continue attacking this building or Club Hall!
        return null
      }
    } else {
      const powerGapRatio =
        strongestEnemyPower > myEffPower && strongestEnemyPower > 0
          ? (strongestEnemyPower - myEffPower) / strongestEnemyPower
          : 0

      if (powerGapRatio > 0.4) {
        const retreatToHomeId = findConnectedOwnRetreatTarget(
          unit,
          club,
          ctx,
          connectedFromSpawn,
        )
        if (retreatToHomeId) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: retreatToHomeId,
          }
        }
        // All roads back to own Club Spawn are cut off -> minority stamina < 65 respawn, else breakout!
        if (shouldUseLowStaminaRespawn) {
          return { type: 'MANUAL_RESPAWN', unitId: unit.id }
        }
        const breakoutStep = findBestBreakoutMoveTowardHomeHall(
          unit,
          club,
          ctx,
          connectedFromSpawn,
        )
        if (breakoutStep === 'SIEGE_HERE') {
          return null
        }
        if (breakoutStep) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: breakoutStep,
          }
        }
      }
    }
  }

  // (2) Ally / Focus AI standing inside another Allied club's building (NOT yielded to us):
  //     - If adjacent to any of our own occupied buildings -> ALWAYS retreat back to our own building.
  //     - If NO road around this Allied building leads to our own buildings:
  //       - If stamina < 40 AND has revives/serums remaining -> use [重生] (MANUAL_RESPAWN).
  //       - Otherwise -> ignore non-aggression rules and capture Ally/Neutral/Hostile buildings toward own Club Spawn!
  if (unit.currentBuildingId !== club.homeHallId) {
    const currentYield = ctx.yieldedBuildings.get(currentB.id)
    const isCurrentYieldedToMe = Boolean(
      currentYield &&
        currentYield.toClubId === club.id &&
        currentB.ownerClubId === currentYield.fromClubId,
    )
    const isAtOtherAlliedBuilding = Boolean(
      !atOwnBuilding &&
        currentB.ownerClubId &&
        currentB.ownerClubId !== club.id &&
        areClubsAllied(club.id, currentB.ownerClubId, ctx.diplomacy) &&
        !isCurrentYieldedToMe,
    )

    if (isAtOtherAlliedBuilding) {
      // Priority 1: If not already in latched home-reconnection breakout, retreat to an adjacent own occupied building
      if (!unit.inHomeBreakout) {
        const ownRetreatId = findConnectedOwnRetreatTarget(
          unit,
          club,
          ctx,
          connectedFromSpawn,
        )
        if (ownRetreatId) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: ownRetreatId,
          }
        }
        const hallDistMap = ctx.clubHallDistById[club.id] ?? {}
        const directOwnNeighbors = (ctx.graph.neighborsById[currentB.id] ?? [])
          .filter(
            (nbId) =>
              club.ownedBuildingIds.has(nbId) &&
              ctx.yieldedBuildings.get(nbId)?.fromClubId !== club.id,
          )
          .sort((a, b) => (hallDistMap[a] ?? 99) - (hallDistMap[b] ?? 99))
        if (directOwnNeighbors.length > 0) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: directOwnNeighbors[0],
          }
        }
      }

      // Priority 2: No road around this Ally building to our own buildings -> stamina < 40 & revives left => [重生]
      if (unit.stamina < 40 && canRespawn && unit.status === 'idle') {
        return { type: 'MANUAL_RESPAWN', unitId: unit.id }
      }

      // Priority 3: Ignore rules and capture Ally / Neutral / Hostile buildings toward own Club Spawn!
      const breakoutStep = findBestBreakoutMoveTowardHomeHall(
        unit,
        club,
        ctx,
        connectedFromSpawn,
      )
      if (breakoutStep === 'SIEGE_HERE') {
        return null
      }
      if (breakoutStep) {
        return {
          type: 'MOVE_UNIT',
          unitId: unit.id,
          targetBuildingId: breakoutStep,
        }
      }
      return null
    }
  }

  // (3) ALL AI Players with cut-off road to own Club Spawn (unless manually assigned to defend currentB):
  //     - Minority case: stamina < 65 AND has serum or free respawn charges -> use [重生] (MANUAL_RESPAWN).
  //     - Primary rule: attack buildings toward own Club Spawn until reconnected to homeHall!
  if (inActiveBreakout) {
    if (shouldUseLowStaminaRespawn) {
      return { type: 'MANUAL_RESPAWN', unitId: unit.id }
    }
    const breakoutStep = findBestBreakoutMoveTowardHomeHall(
      unit,
      club,
      ctx,
      connectedFromSpawn,
    )
    if (breakoutStep === 'SIEGE_HERE') {
      return null
    }
    if (breakoutStep) {
      return {
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: breakoutStep,
      }
    }
  }

  // ===== EXPLICIT TACTICAL FOLLOW DIRECTIVES ([獵影/破陣/鐵壁/成員/集中 進攻/回防]) =====
  if (tacticalOrder) {
    const targetB = ctx.buildings[tacticalOrder.targetBuildingId]
    if (targetB) {
      if (tacticalOrder.kind === 'defense') {
        // Already at the designated defense building -> STAY and hold the line!
        if (unit.currentBuildingId === targetB.id) {
          return null
        }
        // Only defend if our club still owns the building
        if (club.ownedBuildingIds.has(targetB.id)) {
          const defReachable = getReachableBuildingTargets(
            unit.currentBuildingId,
            club.ownedBuildingIds,
            ctx.graph,
            club.homeHallId,
          )
          if (defReachable.has(targetB.id)) {
            return {
              type: 'MOVE_UNIT',
              unitId: unit.id,
              targetBuildingId: targetB.id,
            }
          }
          // Cut off from homeHall -> manual respawn to revive inside homeHall!
          if (
            targetB.id === club.homeHallId &&
            unit.status === 'idle' &&
            isSurroundedByNonOwnedBuildings(unit.currentBuildingId, club, ctx.graph)
          ) {
            return { type: 'MANUAL_RESPAWN', unitId: unit.id }
          }
          // Otherwise retreat back to owned territory so next step reaches targetB
          const retreatId = getBestRetreatTarget(unit, club, ctx)
          if (retreatId && retreatId !== unit.currentBuildingId && defReachable.has(retreatId)) {
            return {
              type: 'MOVE_UNIT',
              unitId: unit.id,
              targetBuildingId: retreatId,
            }
          }
          return null
        }
      } else {
        // tacticalOrder.kind === 'attack'
        const isProtectedTargetHall =
          targetB.type === 'club_hall' &&
          targetB.ownerClubId !== null &&
          targetB.ownerClubId !== club.id &&
          !ctx.phase2Active

        // Already inside target building -> stay & fight/siege (unless pre-10:00 protected hall)
        if (unit.currentBuildingId === targetB.id) {
          if (isProtectedTargetHall) {
            const retreatId = getBestRetreatTarget(unit, club, ctx)
            if (retreatId && retreatId !== unit.currentBuildingId) {
              return { type: 'MOVE_UNIT', unitId: unit.id, targetBuildingId: retreatId }
            }
          }
          return null
        }

        // If currently sieging a building ON our shortest route toward targetB, let it finish!
        const routePlan = ctx.tacticalRouteByKey[`${club.id}:${targetB.id}`]
        if (
          unit.status === 'sieging' &&
          !atOwnBuilding &&
          routePlan &&
          (routePlan.nextFrontierIds.has(unit.currentBuildingId) ||
            routePlan.routeIds.has(unit.currentBuildingId))
        ) {
          return null
        }

        const atkReachable = getReachableBuildingTargets(
          unit.currentBuildingId,
          club.ownedBuildingIds,
          ctx.graph,
          club.homeHallId,
        )

        // Direct attack when target building is legally reachable right now!
        const targetOwnerRel = targetB.ownerClubId
          ? getPairwiseRelation(club.id, targetB.ownerClubId, ctx.diplomacy)
          : 'neutral'
        const targetYieldedToMe = Boolean(
          ctx.yieldedBuildings.get(targetB.id)?.toClubId === club.id &&
            targetB.ownerClubId === ctx.yieldedBuildings.get(targetB.id)?.fromClubId,
        )
        const canDirectlyAttackTarget =
          atkReachable.has(targetB.id) &&
          !isProtectedTargetHall &&
          targetB.ownerClubId !== club.id &&
          (targetOwnerRel !== 'ally' || targetYieldedToMe)

        if (canDirectlyAttackTarget) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: targetB.id,
          }
        }

        // Otherwise automatically advance along the shortest building route toward targetB (including enemy Club Halls!)
        if (routePlan && atkReachable.size > 0) {
          const currDistToTarget = routePlan.distToTarget[unit.currentBuildingId] ?? 99
          let bestRouteTarget: string | null = null
          let bestRouteScore = -Infinity

          for (const candId of atkReachable) {
            const cb = ctx.buildings[candId]
            if (!cb) continue
            if (
              cb.type === 'club_hall' &&
              cb.ownerClubId &&
              cb.ownerClubId !== club.id &&
              !ctx.phase2Active
            ) {
              continue
            }
            const cRel = cb.ownerClubId
              ? getPairwiseRelation(club.id, cb.ownerClubId, ctx.diplomacy)
              : 'neutral'
            const cYieldedToMe = Boolean(
              ctx.yieldedBuildings.get(cb.id)?.toClubId === club.id &&
                cb.ownerClubId === ctx.yieldedBuildings.get(cb.id)?.fromClubId,
            )
            if (cb.ownerClubId && cb.ownerClubId !== club.id && cRel === 'ally' && !cYieldedToMe) {
              continue
            }
            if (ctx.yieldedBuildings.get(cb.id)?.fromClubId === club.id) continue

            const isOwnedCand = cb.ownerClubId === club.id
            const isNextFrontier = routePlan.nextFrontierIds.has(candId)
            const onRoute = routePlan.routeIds.has(candId)
            const candDist = routePlan.distToTarget[candId] ?? 99

            let rScore = -200
            if (candId === targetB.id) {
              rScore = 600
            } else if (isNextFrontier && !isOwnedCand) {
              rScore = 520
            } else if (!isOwnedCand && onRoute) {
              rScore = 360 - candDist * 8
            } else if (isOwnedCand && onRoute && candDist < currDistToTarget) {
              rScore = 220 + (currDistToTarget - candDist) * 20
            } else if (isOwnedCand && candDist < currDistToTarget) {
              rScore = 110 + (currDistToTarget - candDist) * 12
            } else if (!atOwnBuilding && isOwnedCand) {
              // Step back onto owned territory to get onto the shortest route
              rScore = 60 - candDist * 4
            }

            const approxSteps = Math.max(
              Math.abs(currentB.q - cb.q),
              Math.abs(currentB.r - cb.r),
              Math.abs(-currentB.q - currentB.r - (-cb.q - cb.r)),
            )
            rScore -= approxSteps * 2
            rScore += ctx.rng.nextFloat(-2, 2)

            if (rScore > bestRouteScore) {
              bestRouteScore = rScore
              bestRouteTarget = candId
            }
          }

          if (bestRouteTarget && bestRouteScore > 0) {
            return {
              type: 'MOVE_UNIT',
              unitId: unit.id,
              targetBuildingId: bestRouteTarget,
            }
          }
          // If already standing at the doorstep of a pre-10:00 protected target Club Hall, hold position ready!
          if (isProtectedTargetHall && atOwnBuilding && currDistToTarget <= 1) {
            return null
          }
        }
      }
    }
  }

  // ===== TACTICAL DEFEAT-AWARE RETREAT CHECK =====
  // Applies to both `idle` and `sieging` units inside a non-owned building!
  if (!atOwnBuilding) {
    // Always retreat if stuck at a protected enemy Club Hall before 10:00
    if (currentB.type === 'club_hall' && currentB.ownerClubId !== null && !ctx.phase2Active) {
      return {
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: getBestRetreatTarget(unit, club, ctx),
      }
    }

    const presentHere = ctx.unitsByBuilding[currentB.id] ?? []
    const inboundHere = ctx.inboundUnitsByBuilding[currentB.id] ?? []

    let friendlyPower = 0
    let enemyPower = 0
    let strongestEnemyPower = 0
    let enemyCount = 0

    for (const u of presentHere) {
      if (u.status === 'dead') continue
      const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
      if (areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
        friendlyPower += ep
      } else {
        enemyPower += ep
        enemyCount++
        if (ep > strongestEnemyPower) strongestEnemyPower = ep
      }
    }
    for (const u of inboundHere) {
      if (u.status === 'dead') continue
      const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
      if (areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
        friendlyPower += ep * 0.85
      } else {
        enemyPower += ep * 0.9
        enemyCount++
        if (ep > strongestEnemyPower) strongestEnemyPower = ep
      }
    }

    if (!hasPriorityTacticalDirective && enemyCount > 0) {
      const winChance = lookupPvpWinChance(myEffPower, strongestEnemyPower, ctx.rules.pvpWinRateTable)
      const clearlyOutmatched =
        friendlyPower < enemyPower * 0.78 ||
        (winChance < 0.4 && friendlyPower < enemyPower * 1.05) ||
        (unit.stamina <= 30 && winChance < 0.5)

      if (clearlyOutmatched) {
        const retreatId =
          findConnectedOwnRetreatTarget(unit, club, ctx, connectedFromSpawn) ??
          getBestRetreatTarget(unit, club, ctx)
        if (retreatId && retreatId !== unit.currentBuildingId) {
          return {
            type: 'MOVE_UNIT',
            unitId: unit.id,
            targetBuildingId: retreatId,
          }
        }
      }
    }

    // If actively sieging and NOT outmatched, keep sieging without interruption!
    if (unit.status === 'sieging') {
      return null
    }
  } else if (unit.status === 'sieging') {
    return null
  }

  // 4. Low-stamina manual respawn refresh when safe in an owned rear building
  if (
    !hasPriorityTacticalDirective &&
    atOwnBuilding &&
    unit.stamina <= 22 &&
    unit.freeRespawnsUsed < ctx.rules.freeRespawnLimit &&
    unit.currentBuildingId !== club.homeHallId &&
    ctx.rng.next() < 0.25
  ) {
    return { type: 'MANUAL_RESPAWN', unitId: unit.id }
  }

  // ===== HIGH-RANK ACE PRIORITY DEFENSE =====
  // When owned buildings are attacked or have hostile/neutral enemies inbound,
  // dispatch stronger (higher-ranked) AI players first:
  // Priority: 1) Valhalla > 2) Front 2 Dorms of Club Hall (& Club Hall) > 3) Club's Valhalla Route > 4) Other
  // (Units executing the 75% Valhalla shortest-route rush stay laser-focused on Valhalla instead of side defense!)
  let bestDefenseTarget: string | null = null
  let bestDefensePriority = 0

  if (!followsValhallaRush) {
    for (const ownedId of club.ownedBuildingIds) {
      if (ownedId === unit.currentBuildingId) continue
      // Never defend a building we explicitly yielded/ceded to an Ally!
      if (ctx.yieldedBuildings.get(ownedId)?.fromClubId === club.id) continue
      const ob = ctx.buildings[ownedId]
      if (!ob) continue

      const present = ctx.unitsByBuilding[ownedId] ?? []
      const inbound = ctx.inboundUnitsByBuilding[ownedId] ?? []

      let enemyThreatPower = 0
      let enemyThreatCount = 0
      let friendlyDefPower = 0
      let friendlyDefCount = 0

      for (const u of present) {
        if (u.status === 'dead') continue
        const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
        if (areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
          friendlyDefPower += ep
          friendlyDefCount++
        } else {
          enemyThreatPower += ep
          enemyThreatCount++
        }
      }
      for (const u of inbound) {
        if (u.status === 'dead') continue
        const ep = calcEffectivePower(u.basePower, u.stamina, ctx.rules.initialStamina)
        if (areClubsAllied(u.clubId, club.id, ctx.diplomacy)) {
          friendlyDefPower += ep * 0.9
          friendlyDefCount++
        } else {
          enemyThreatPower += ep * 0.95
          enemyThreatCount++
        }
      }

      const isDamaged = ob.hp < ob.maxHp * 0.95
      if (enemyThreatCount === 0 && !isDamaged) continue

      // Already well-defended? Don't over-commit defenders
      if (friendlyDefPower >= enemyThreatPower * 1.35 && friendlyDefCount >= enemyThreatCount + 2) {
        continue
      }

      let tierPriority = 0
      if (ob.type === 'valhalla') {
        tierPriority = 320 // Tier 1: 英靈殿優先
      } else if (ob.id === club.homeHallId && ctx.phase2Active) {
        tierPriority = 260 // Own Club Hall after 10:00
      } else if (frontDorms.has(ob.id)) {
        tierPriority = 230 // Tier 2: 社團大廳前的兩個宿舍
      } else if (myValhallaRoute.has(ob.id)) {
        tierPriority = 190 // Tier 3: 有機會被截斷英靈殿進攻路線的建築
      } else if (ob.type === 'strategic') {
        tierPriority = 140
      } else {
        tierPriority = 90
      }

      if (tierPriority > bestDefensePriority) {
        bestDefensePriority = tierPriority
        bestDefenseTarget = ownedId
      }
    }
  }

  if (bestDefenseTarget && bestDefensePriority > 0) {
    // High-power players (rank 1..14) strongly prioritize responding to defense calls!
    const isHighRankDefender = unit.rankInClub <= 14
    const respondChance =
      bestDefensePriority >= 230
        ? isHighRankDefender
          ? 0.88
          : 0.35
        : bestDefensePriority >= 180
          ? isHighRankDefender
            ? 0.72
            : 0.22
          : isHighRankDefender
            ? 0.45
            : 0.1

    if (ctx.rng.next() < respondChance) {
      return {
        type: 'MOVE_UNIT',
        unitId: unit.id,
        targetBuildingId: bestDefenseTarget,
      }
    }
  }

  // ===== LEGAL TARGET EVALUATION =====
  const reachable = getReachableBuildingTargets(
    unit.currentBuildingId,
    club.ownedBuildingIds,
    ctx.graph,
    club.homeHallId,
  )
  if (reachable.size === 0) {
    if (!isManuallyDefendingHere && unit.currentBuildingId !== club.homeHallId) {
      if (shouldUseLowStaminaRespawn) {
        return { type: 'MANUAL_RESPAWN', unitId: unit.id }
      }
      const breakoutStep = findBestBreakoutMoveTowardHomeHall(
        unit,
        club,
        ctx,
        connectedFromSpawn,
      )
      if (breakoutStep && breakoutStep !== 'SIEGE_HERE') {
        return {
          type: 'MOVE_UNIT',
          unitId: unit.id,
          targetBuildingId: breakoutStep,
        }
      }
      if (
        isAllyClub &&
        unit.status === 'idle' &&
        canRespawn &&
        hasAllyOwnedNeighbor(currentB.id, club.id, ctx)
      ) {
        return { type: 'MANUAL_RESPAWN', unitId: unit.id }
      }
    }
    return null
  }

  const currValhallaHops = ctx.valhallaDistById[currentB.id] ?? 99
  let clubMinValhallaHops = 99
  for (const ownId of club.ownedBuildingIds) {
    const h = ctx.valhallaDistById[ownId] ?? 99
    if (h < clubMinValhallaHops) clubMinValhallaHops = h
  }

  // Resolve Focus Club's active priority target club (first non-eliminated non-ally club in priority list)
  // Rule: AI advances toward this target club's direction; if Valhalla is uncaptured, capture Valhalla first, then advance!
  const valhallaB = ctx.buildings[ctx.valhallaId]
  const valhallaUncaptured = Boolean(valhallaB && valhallaB.ownerClubId === null)
  let primaryTargetClubId: string | null = null
  const priorityRankByClubId = new Map<string, number>()

  if (isFocusClub && ctx.focusAttackPriorityClubIds.length > 0) {
    let activeRank = 0
    for (const cId of ctx.focusAttackPriorityClubIds) {
      const tc = ctx.clubs[cId]
      if (!tc || tc.eliminated || tc.id === club.id) continue
      if (areClubsAllied(club.id, tc.id, ctx.diplomacy)) continue
      if (primaryTargetClubId === null) {
        primaryTargetClubId = tc.id
      }
      priorityRankByClubId.set(tc.id, activeRank++)
    }
  }

  const primaryTargetDistMap = primaryTargetClubId
    ? ctx.clubHallDistById[primaryTargetClubId] ?? null
    : null
  const currTargetClubHops = primaryTargetDistMap
    ? primaryTargetDistMap[currentB.id] ?? 99
    : 99
  let clubMinTargetClubHops = 99
  if (primaryTargetDistMap) {
    for (const ownId of club.ownedBuildingIds) {
      const h = primaryTargetDistMap[ownId] ?? 99
      if (h < clubMinTargetClubHops) clubMinTargetClubHops = h
    }
  }
  const activeDirectionalPush = Boolean(
    isFocusClub && primaryTargetClubId && primaryTargetDistMap && !valhallaUncaptured,
  )

  let allyFrontDormsOwned = 0
  if (isAllyClub) {
    for (const dId of frontDorms) {
      if (club.ownedBuildingIds.has(dId)) allyFrontDormsOwned++
    }
  }

  // Split squad role cleanly: odd-ranked & top aces spearhead Valhalla while even-ranked sweep unclaimed neutral buildings simultaneously!
  const prefersValhallaSpearhead = unit.rankInClub <= 8 || unit.rankInClub % 2 === 1

  // Rule: Owned buildings adjacent to Ally-owned buildings (with no active enemy threat):
  // - Focus Club (我方): garrison ONLY 0 or 1 AI player!
  // - Other Allied clubs: garrison at most 3 AI players (0~3).
  const maxAllyBorderGarrison = isFocusClub
    ? FOCUS_ALLY_BORDER_MAX_GARRISON
    : ALLY_BORDER_MAX_GARRISON

  const currHasEnemy =
    (ctx.unitsByBuilding[currentB.id] ?? []).some(
      (u) => u.status !== 'dead' && !areClubsAllied(u.clubId, club.id, ctx.diplomacy),
    ) ||
    (ctx.inboundUnitsByBuilding[currentB.id] ?? []).some(
      (u) => u.status !== 'dead' && !areClubsAllied(u.clubId, club.id, ctx.diplomacy),
    )
  const currBordersAlly =
    atOwnBuilding && !currHasEnemy && hasAllyOwnedNeighbor(currentB.id, club.id, ctx)
  const currOwnCount = currBordersAlly
    ? countClubUnitsAtOrHeadingTo(currentB.id, club.id, ctx)
    : 0
  const surplusAtAllyBorder =
    currBordersAlly &&
    currentB.id !== club.homeHallId &&
    currOwnCount > maxAllyBorderGarrison

  let bestTargetId: string | null = null
  let bestScore = -Infinity

  const candidates = Array.from(reachable).filter(
    (id) => !(isAllyClub && ctx.clubHallYieldedToFocus?.has(id)),
  )
  // Always ensure Valhalla shortest-route frontier buildings AND buildings yielded to this club are included in samplePool!
  const yieldedToMeIds = candidates.filter((id) => {
    const yo = ctx.yieldedBuildings.get(id)
    return Boolean(yo && yo.toClubId === club.id && ctx.buildings[id]?.ownerClubId === yo.fromClubId)
  })
  let samplePool: string[]
  if (candidates.length <= 20) {
    samplePool = candidates
  } else if (followsValhallaRush && valhallaRushPlan) {
    const mustInclude = candidates.filter(
      (id) =>
        id === ctx.valhallaId ||
        valhallaRushPlan.nextFrontierIds.has(id) ||
        valhallaRushPlan.routeIds.has(id) ||
        yieldedToMeIds.includes(id),
    )
    const rest = candidates.filter((id) => !mustInclude.includes(id))
    samplePool = [...mustInclude, ...ctx.rng.shuffle(rest)].slice(0, 22)
  } else if (yieldedToMeIds.length > 0) {
    const rest = candidates.filter((id) => !yieldedToMeIds.includes(id))
    samplePool = [...yieldedToMeIds, ...ctx.rng.shuffle(rest)].slice(0, 20)
  } else {
    samplePool = ctx.rng.shuffle(candidates).slice(0, 20)
  }

  for (const targetId of samplePool) {
    const b = ctx.buildings[targetId]
    if (!b) continue

    // Pre-10:00 Club Hall protection
    if (
      b.type === 'club_hall' &&
      b.ownerClubId &&
      b.ownerClubId !== club.id &&
      !ctx.phase2Active
    ) {
      continue
    }

    const isOwned = b.ownerClubId === club.id
    const isNeutral = b.ownerClubId === null
    const ownerRel = b.ownerClubId
      ? getPairwiseRelation(club.id, b.ownerClubId, ctx.diplomacy)
      : 'neutral'

    const yieldOrder = ctx.yieldedBuildings.get(b.id)
    const isYieldedAwayByMe = Boolean(yieldOrder && yieldOrder.fromClubId === club.id)
    const isYieldedToMe = Boolean(
      yieldOrder && yieldOrder.toClubId === club.id && b.ownerClubId === yieldOrder.fromClubId,
    )

    // Never march back into a building we explicitly yielded/ceded away to an Ally!
    if (isYieldedAwayByMe) {
      continue
    }

    // Allies NEVER attack allied buildings or allied Club Halls UNLESS explicitly yielded/ceded to this club!
    if (!isOwned && !isNeutral && ownerRel === 'ally' && !isYieldedToMe) {
      continue
    }

    const approxSteps = Math.max(
      Math.abs(currentB.q - b.q),
      Math.abs(currentB.r - b.r),
      Math.abs(-currentB.q - currentB.r - (-b.q - b.r)),
    )
    if (approxSteps <= 0) continue

    const occupants = ctx.unitsByBuilding[targetId] ?? []
    const inbound = ctx.inboundUnitsByBuilding[targetId] ?? []
    let friendlyCount = 0
    let friendlyPower = 0
    let enemyCount = 0
    let enemyPower = 0
    let strongestEnemyPower = 0

    for (const occ of occupants) {
      if (occ.status === 'dead') continue
      const ep = calcEffectivePower(occ.basePower, occ.stamina, ctx.rules.initialStamina)
      if (areClubsAllied(occ.clubId, club.id, ctx.diplomacy)) {
        friendlyCount++
        friendlyPower += ep
      } else {
        enemyCount++
        enemyPower += ep
        if (ep > strongestEnemyPower) strongestEnemyPower = ep
      }
    }
    for (const inc of inbound) {
      if (inc.status === 'dead') continue
      const ep = calcEffectivePower(inc.basePower, inc.stamina, ctx.rules.initialStamina)
      if (areClubsAllied(inc.clubId, club.id, ctx.diplomacy)) {
        friendlyCount++
        friendlyPower += ep * 0.9
      } else {
        enemyCount++
        enemyPower += ep * 0.9
        if (ep > strongestEnemyPower) strongestEnemyPower = ep
      }
    }

    // "待時機成熟時, 會再次進攻建築物" — avoid suiciding alone into a vastly superior enemy garrison!
    if (!isOwned && enemyCount > 0) {
      const combinedFriendly = friendlyPower + myEffPower
      const winChance = lookupPvpWinChance(myEffPower, strongestEnemyPower, ctx.rules.pvpWinRateTable)
      if (combinedFriendly < enemyPower * 0.68 && winChance < 0.45) {
        continue
      }
    }

    const targetValhallaHops = ctx.valhallaDistById[b.id] ?? 99
    const targetClubHops = primaryTargetDistMap ? primaryTargetDistMap[b.id] ?? 99 : 99
    let score = 0

    // ===== Valhalla Route Directives ([以建築物總量最少] / [以建築物總血量最低]) — 75% AI LASER-FOCUSED SPEARHEAD =====
    if (followsValhallaRush && valhallaRushPlan) {
      const onRoute = valhallaRushPlan.routeIds.has(b.id)
      const isNextFrontier = valhallaRushPlan.nextFrontierIds.has(b.id)
      const planDistMap = valhallaRushPlan.distToValhalla
      const currPlanDist = planDistMap ? (planDistMap[currentB.id] ?? Infinity) : currValhallaHops
      const targetPlanDist = planDistMap ? (planDistMap[b.id] ?? Infinity) : targetValhallaHops

      if (b.id === ctx.valhallaId) {
        score += 540
      } else if (isNextFrontier && !isOwned) {
        score += 470
      } else if (isOwned && onRoute && targetPlanDist < currPlanDist) {
        const progressGain = planDistMap
          ? Math.min(80, Math.max(18, (currPlanDist - targetPlanDist) * 0.4))
          : (currValhallaHops - targetValhallaHops) * 26
        score += 200 + progressGain - friendlyCount * 0.6
      } else if (!isOwned && onRoute) {
        score += 320
      } else {
        score -= 150
      }

      if (enemyCount > 0 && friendlyPower + myEffPower >= enemyPower) {
        score += 18
      }
      score -= approxSteps * (unit.role === 'hunter' ? 1.5 : 2.5)
      score += ctx.rng.nextFloat(-3, 3)

      if (score > bestScore) {
        bestScore = score
        bestTargetId = targetId
      }
      continue
    }

    if (isOwned) {
      const targetBordersAlly = hasAllyOwnedNeighbor(b.id, club.id, ctx)
      const targetSafe = enemyCount === 0 && b.hp >= b.maxHp * 0.95
      const ownAtTarget = targetBordersAlly
        ? countClubUnitsAtOrHeadingTo(b.id, club.id, ctx)
        : friendlyCount

      // Hard cap: Focus Club (我方) garrisons at most 0~1 AI player on safe buildings bordering an Ally (other allies max 3)
      if (targetBordersAlly && targetSafe && ownAtTarget >= maxAllyBorderGarrison) {
        continue
      }

      if (enemyCount > 0 || b.hp < b.maxHp * 0.85) {
        score += 56 + b.points * 4 - friendlyCount * 3
      } else if (targetBordersAlly && targetSafe) {
        // Ally-bordered safe building: avoid wasting garrison units (0~1 for focusClub, 0~3 for allies)
        if (
          !isFocusClub &&
          !isAllyClub &&
          targetValhallaHops < currValhallaHops &&
          targetValhallaHops <= clubMinValhallaHops + 1
        ) {
          score += 22 + (currValhallaHops - targetValhallaHops) * 10 - ownAtTarget * 8
        } else {
          score -= 36
        }
      } else if (isAllyClub) {
        if (b.id === club.homeHallId && unit.currentBuildingId !== club.homeHallId) {
          if (surplusAtAllyBorder) {
            score += 22
          } else if (friendlyCount < 12) {
            score += 6
          } else {
            score -= 30
          }
        } else {
          score -= 30
        }
      } else if (activeDirectionalPush) {
        // Once Valhalla is captured, stage forward directly toward the primary priority target club!
        if (targetClubHops < currTargetClubHops && targetClubHops <= clubMinTargetClubHops + 1) {
          score += 48 + (currTargetClubHops - targetClubHops) * 16 - friendlyCount * 1.2
        } else if (surplusAtAllyBorder && b.id === club.homeHallId) {
          score += 18
        } else {
          score -= 32
        }
      } else {
        // Stage forward to spearhead toward Valhalla
        if (targetValhallaHops < currValhallaHops && targetValhallaHops <= clubMinValhallaHops + 1) {
          score += 40 + (currValhallaHops - targetValhallaHops) * 14 - friendlyCount * 1.2
        } else if (surplusAtAllyBorder && b.id === club.homeHallId) {
          score += 18
        } else {
          score -= 32
        }
      }
    } else if (isAllyClub) {
      // ===== ALLY DIPLOMACY RULES =====
      // Allies attack Hostile AND Neutral clubs' buildings (never 本社團 or other Allies unless explicitly ceded!).
      if (isYieldedToMe) {
        score += 420
      } else {
        const isFrontDorm = frontDorms.has(b.id)
        const isHostileOwner = ownerRel === 'hostile'
        const isNeutralClubOwner = b.ownerClubId !== null && ownerRel === 'neutral'
        const onHostileValhallaRoute =
          isHostileOwner && ctx.hostileValhallaCorridorIds.has(b.id)

        if (onHostileValhallaRoute) {
          score += 135 + b.points * 3
        } else if (isHostileOwner) {
          score += (isFrontDorm ? 112 : 88) + b.points * 3
        } else if (isNeutralClubOwner) {
          // Allies actively attack Neutral clubs' buildings too!
          score += (b.type === 'valhalla' ? 120 : isFrontDorm ? 105 : 80) + b.points * 3
        } else if (isFrontDorm && isNeutral) {
          score += 95
        } else if (isNeutral) {
          if (b.type === 'valhalla') {
            score += 120
          } else if (allyFrontDormsOwned < frontDorms.size) {
            score += 24
          } else if (ctx.hostileValhallaCorridorIds.has(b.id)) {
            score += 82
          } else if (club.ownedBuildingIds.size <= 5) {
            score += 36
          } else {
            score += 16
          }
        } else {
          score -= 24
        }
      }
    } else {
      // ===== DEFAULT / NEUTRAL / HOSTILE / FOCUS-TEAMMATE 3-TIER ATTACK PRIORITY =====
      // Supreme priority: building explicitly yielded by an Ally via [請求佔領]!
      if (isYieldedToMe) {
        score += 420
      }

      // TIER 1 (Simultaneous): Valhalla + Unclaimed (Neutral) Buildings
      // TIER 2: Already Captured Non-Hall Buildings
      // TIER 3: Non-Ally Club Halls (after 10:00)
      score += b.points * 3.2

      if (b.type === 'valhalla') {
        // Top priority: storm Valhalla! (Especially supreme when uncaptured!)
        score += valhallaUncaptured ? 255 : 210
      } else if (isNeutral) {
        // Simultaneous Tier 1: Unclaimed neutral buildings!
        const advancesToValhalla = targetValhallaHops < clubMinValhallaHops
        if (advancesToValhalla && (!activeDirectionalPush || valhallaUncaptured)) {
          // Both unclaimed AND pushes directly toward Valhalla -> supreme priority!
          score += prefersValhallaSpearhead ? 165 : 138
        } else {
          // Neutral expansion in parallel with Valhalla push
          score += prefersValhallaSpearhead ? 105 : 132
        }
        if (b.type === 'strategic') score += 26
        else if (b.type === 'clocktower') score += 14
      } else if (b.type !== 'club_hall') {
        // Tier 2: Already captured non-hall building
        score += 68
        if (targetValhallaHops < clubMinValhallaHops && !activeDirectionalPush) {
          score += 48 + (clubMinValhallaHops - targetValhallaHops) * 10
        }
        if (b.type === 'strategic' && !club.hasStrategicBuff) {
          score += 34
        }
      } else {
        // Tier 3: Non-ally Club Hall (after 10:00)
        score += 42 + (1 - b.hp / Math.max(1, b.maxHp)) * 45
      }

      // ===== FOCUS CLUB PRIORITY TARGET DIRECTIONAL ADVANCE =====
      // While Valhalla is uncaptured: prioritize Valhalla first, with a mild directional lean toward primary target.
      // Once Valhalla is captured: strongly spearhead toward the #1 active priority target club's direction!
      if (isFocusClub && primaryTargetClubId && primaryTargetDistMap) {
        const ownerPriorityIdx =
          b.ownerClubId !== null ? priorityRankByClubId.get(b.ownerClubId) : undefined

        if (valhallaUncaptured) {
          // Capture Valhalla first, slight tie-break lean toward priority target direction
          if (targetClubHops < clubMinTargetClubHops) {
            score += 16
          }
          if (b.ownerClubId === primaryTargetClubId) {
            score += 24
          }
        } else {
          // Valhalla has been captured -> push strongly toward primaryTargetClubId's direction!
          if (targetClubHops < clubMinTargetClubHops) {
            score += 155 + (clubMinTargetClubHops - targetClubHops) * 28
          } else if (targetClubHops === clubMinTargetClubHops) {
            score += 38
          }

          if (b.ownerClubId === primaryTargetClubId) {
            score += b.type === 'club_hall' ? 220 : 175
          } else if (ownerPriorityIdx !== undefined) {
            score += Math.max(8, 64 - ownerPriorityIdx * 6)
          }
        }
      }

      // Hostile diplomacy modifiers (Opposite of Ally)
      if (isHostileClub && ownerRel === 'hostile') {
        score += 42
        if (ctx.coalitionValhallaCorridorIds.has(b.id)) score += 38
        if (b.type === 'club_hall' && ctx.phase2Active) score += 48
      }
      if (isFocusClub && ownerRel === 'hostile') {
        score += 22
      }

      // Bonus for finishing off damaged buildings
      if (b.hp < b.maxHp) {
        score += (1 - b.hp / Math.max(1, b.maxHp)) * 22
      }

      // Role bonuses
      if (
        unit.role === 'breaker' &&
        (b.type === 'valhalla' || b.type === 'strategic' || b.type === 'fortress' || b.type === 'club_hall')
      ) {
        score += 18
      }
      if (
        unit.role === 'hunter' &&
        (b.type === 'valhalla' || b.type === 'strategic' || isNeutral)
      ) {
        score += 14
      }
    }

    const desiredCap =
      b.type === 'valhalla' || b.type === 'club_hall'
        ? 22
        : b.type === 'strategic'
          ? 10
          : 7
    if (friendlyCount >= desiredCap) {
      score -= (friendlyCount - desiredCap + 1) * 8
    }

    if (enemyCount > 0 && friendlyPower + myEffPower >= enemyPower) {
      // Timing is ripe -> reinforce & win!
      score += 14
    }

    score -= approxSteps * (unit.role === 'hunter' ? 1.8 : 3.2)
    score += ctx.rng.nextFloat(-5, 5)

    if (score > bestScore) {
      bestScore = score
      bestTargetId = targetId
    }
  }

  const minMoveScore = surplusAtAllyBorder ? -4 : 4
  if (!bestTargetId || bestScore < minMoveScore) {
    // Rule: Ally AI stuck in a building because Allies do not attack each other's buildings -> ALWAYS use [重生]!
    if (
      isAllyClub &&
      !isManuallyDefendingHere &&
      unit.currentBuildingId !== club.homeHallId &&
      unit.status === 'idle' &&
      !currHasEnemy &&
      isBoxedInByAllies(currentB.id, club, ctx)
    ) {
      if (canRespawn) {
        return { type: 'MANUAL_RESPAWN', unitId: unit.id }
      }
      if (reachable.has(club.homeHallId)) {
        return {
          type: 'MOVE_UNIT',
          unitId: unit.id,
          targetBuildingId: club.homeHallId,
        }
      }
    }
    return null
  }

  return {
    type: 'MOVE_UNIT',
    unitId: unit.id,
    targetBuildingId: bestTargetId,
  }
}
