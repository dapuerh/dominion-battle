import type { BuildingAdjacencyGraph } from './pathfinding'
import type { SeededRng } from './rng'
import type { DiplomacyRelation } from './types'

export interface DiplomacyConfig {
  /** The club selected by the user (in either Single-Player or AI Spectate mode) */
  focusClubId: string | null
  /** Relation of every other club relative to focusClubId (default: 'neutral') */
  relations: Record<string, DiplomacyRelation>
  /**
   * Ordered list of non-ally (hostile / neutral) club IDs to prioritize attacking.
   * - Focus club rank 1..4: manually configured by user in Setup Wizard Step 4.
   * - Focus club rank 5..20: automatically randomized by the engine.
   */
  attackPriorityClubIds?: string[]
}

export function getClubRelationToFocus(
  clubId: string,
  diplomacy?: DiplomacyConfig | null,
): DiplomacyRelation | 'self' {
  if (!diplomacy?.focusClubId) return 'neutral'
  if (clubId === diplomacy.focusClubId) return 'self'
  return diplomacy.relations[clubId] ?? 'neutral'
}

/**
 * Pairwise diplomatic relationship between any two clubs:
 * - Same club -> 'ally'
 * - Focus club & its Allies form a mutual Allied Coalition ('ally') -> attack Hostile & Neutral only
 * - Hostile clubs form a mutual Hostile Coalition ('ally') -> attack Focus club, Allies & Neutral (NOT each other)
 * - Neutral clubs treat EVERY other club as 'neutral' -> attack Focus club, Allies, Neutral & Hostile
 */
export function getPairwiseRelation(
  clubA: string,
  clubB: string,
  diplomacy?: DiplomacyConfig | null,
): DiplomacyRelation {
  if (clubA === clubB) return 'ally'
  if (!diplomacy?.focusClubId) return 'neutral'

  const relA = getClubRelationToFocus(clubA, diplomacy)
  const relB = getClubRelationToFocus(clubB, diplomacy)

  const aCoalition = relA === 'self' || relA === 'ally'
  const bCoalition = relB === 'self' || relB === 'ally'

  if (aCoalition && bCoalition) return 'ally'
  if (relA === 'hostile' && relB === 'hostile') return 'ally'
  if ((aCoalition && relB === 'hostile') || (bCoalition && relA === 'hostile')) {
    return 'hostile'
  }
  return 'neutral'
}

export function areClubsAllied(
  clubA: string,
  clubB: string,
  diplomacy?: DiplomacyConfig | null,
): boolean {
  return getPairwiseRelation(clubA, clubB, diplomacy) === 'ally'
}

/**
 * Returns true iff `attackerClubId` is permitted to attack buildings/units of `defenderClubId`:
 * - 本社團 -> 中立、敵對
 * - 盟友   -> 敵對、中立
 * - 敵對   -> 本社團、盟友、中立
 * - 中立   -> 本社團、盟友、中立、敵對
 */
export function canClubAttackClub(
  attackerClubId: string,
  defenderClubId: string,
  diplomacy?: DiplomacyConfig | null,
): boolean {
  if (attackerClubId === defenderClubId) return false
  return !areClubsAllied(attackerClubId, defenderClubId, diplomacy)
}

/**
 * Builds the effective ordered list of non-ally (hostile/neutral) target club IDs for `focusClubId`.
 * - If `useManualOrder` is true and `customOrder` has entries, preserves user order (appending any new non-ally clubs).
 * - Otherwise (e.g. rank 5..20 clubs), shuffles all non-ally clubs deterministically with `rng`.
 */
export function buildEffectiveAttackPriorityOrder(
  focusClubId: string,
  allClubIds: readonly string[],
  relations: Record<string, DiplomacyRelation>,
  useManualOrder: boolean,
  customOrder: readonly string[] | undefined,
  rng: SeededRng,
): string[] {
  const validTargets = allClubIds.filter((id) => {
    if (id === focusClubId) return false
    const rel = relations[id] ?? 'neutral'
    return rel !== 'ally'
  })
  if (validTargets.length === 0) return []

  if (!useManualOrder) {
    return rng.shuffle(validTargets)
  }

  const validSet = new Set(validTargets)
  const result: string[] = []
  const seen = new Set<string>()
  if (customOrder && customOrder.length > 0) {
    for (const id of customOrder) {
      if (validSet.has(id) && !seen.has(id)) {
        seen.add(id)
        result.push(id)
      }
    }
  }
  // Append any remaining non-ally clubs: hostile first, then neutral
  const remaining = validTargets.filter((id) => !seen.has(id))
  remaining.sort((a, b) => {
    const ra = (relations[a] ?? 'neutral') === 'hostile' ? 0 : 1
    const rb = (relations[b] ?? 'neutral') === 'hostile' ? 0 : 1
    return ra - rb
  })
  return [...result, ...remaining]
}

/**
 * Computes BFS building-hop distance from every building to `targetBuildingId`.
 */
export function computeBuildingHopDistances(
  graph: BuildingAdjacencyGraph,
  targetBuildingId: string,
): Record<string, number> {
  const dist: Record<string, number> = {}
  if (!graph.buildingTiles[targetBuildingId]) return dist

  dist[targetBuildingId] = 0
  const queue: string[] = [targetBuildingId]
  let head = 0
  while (head < queue.length) {
    const curr = queue[head++]
    const d = dist[curr]
    for (const nb of graph.neighborsById[curr] ?? []) {
      if (dist[nb] === undefined) {
        dist[nb] = d + 1
        queue.push(nb)
      }
    }
  }
  return dist
}

/**
 * Computes BFS building-hop distance from every building to the central Valhalla ('valhalla').
 */
export function computeValhallaDistances(
  graph: BuildingAdjacencyGraph,
  valhallaId: string,
): Record<string, number> {
  return computeBuildingHopDistances(graph, valhallaId)
}

/**
 * Computes the shortest building-graph path from `startBuildingId` to `targetBuildingId`.
 * Used to identify hostile clubs' corridors toward Valhalla so allies can intercept them.
 */
export function findBuildingGraphRoute(
  graph: BuildingAdjacencyGraph,
  startBuildingId: string,
  targetBuildingId: string,
): string[] {
  if (startBuildingId === targetBuildingId) return [startBuildingId]
  if (!graph.buildingTiles[startBuildingId] || !graph.buildingTiles[targetBuildingId]) {
    return []
  }

  const visited = new Set<string>([startBuildingId])
  const parent = new Map<string, string>()
  const queue: string[] = [startBuildingId]
  let head = 0

  while (head < queue.length) {
    const curr = queue[head++]
    if (curr === targetBuildingId) {
      const path: string[] = []
      let node: string | undefined = targetBuildingId
      while (node) {
        path.push(node)
        node = parent.get(node)
      }
      path.reverse()
      return path
    }
    for (const nb of graph.neighborsById[curr] ?? []) {
      if (!visited.has(nb)) {
        visited.add(nb)
        parent.set(nb, curr)
        queue.push(nb)
      }
    }
  }
  return []
}

/**
 * Finds the nearest N dormitories to a club's home hall on the building graph.
 * Used for the Ally AI rule: "通常只佔社團大廳的前兩個宿舍".
 */
export function findNearestDormsToHall(
  graph: BuildingAdjacencyGraph,
  hallId: string,
  count = 2,
): Set<string> {
  const result = new Set<string>()
  if (!graph.buildingTiles[hallId]) return result

  const visited = new Set<string>([hallId])
  const queue: string[] = [hallId]
  let head = 0

  while (head < queue.length && result.size < count) {
    const curr = queue[head++]
    for (const nb of graph.neighborsById[curr] ?? []) {
      if (visited.has(nb)) continue
      visited.add(nb)
      const tile = graph.buildingTiles[nb]
      if (tile?.building?.type === 'dorm') {
        result.add(nb)
        if (result.size >= count) break
      }
      queue.push(nb)
    }
  }
  return result
}
