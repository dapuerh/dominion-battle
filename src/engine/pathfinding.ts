import { hexDistance, hexKey, hexNeighbors } from './hexMath'
import type { AxialCoord } from './hexMath'
import type { HexTileConfig } from './types'

export interface PathResult {
  path: AxialCoord[]
  /** Number of hex steps traversed (path.length - 1) */
  steps: number
  /** Total travel time in seconds = steps * moveSecondsPerHex */
  travelSeconds: number
}

export interface BuildingEdge {
  fromBuildingId: string
  toBuildingId: string
  fromCoord: AxialCoord
  toCoord: AxialCoord
  /** Shortest plain-road step count between the two buildings without crossing another building */
  steps: number
}

export interface BuildingAdjacencyGraph {
  /** Map from buildingId -> list of directly adjacent buildingIds */
  neighborsById: Record<string, string[]>
  /** Undirected list of unique building-to-building road edges for rendering & inspection */
  edges: BuildingEdge[]
  /** Lookup from buildingId -> tile */
  buildingTiles: Record<string, HexTileConfig>
}

export function buildTileLookup(tiles: readonly HexTileConfig[]): Map<string, HexTileConfig> {
  const map = new Map<string, HexTileConfig>()
  for (const t of tiles) {
    map.set(hexKey(t.q, t.r), t)
  }
  return map
}

export function isTilePassable(tile: HexTileConfig | undefined): boolean {
  if (!tile) return false
  // Building tiles are always passable; otherwise only 'plain' is passable (water/forest blocked)
  return tile.terrain === 'plain' || Boolean(tile.building)
}

/**
 * Identifies the central Valhalla tile (if present) and its 6 surrounding non-building plain hexes.
 * Rules: Other clubs may NOT traverse Valhalla's 6 outer plain hexes to pass between other buildings
 * unless they have captured Valhalla first; only the club owning Valhalla may transit through them.
 */
export function getValhallaCoreHexKeys(
  tileLookup: Map<string, HexTileConfig>,
): {
  valhallaTile: HexTileConfig | null
  outerHexKeys: Set<string>
  coreHexKeys: Set<string>
} {
  let valhallaTile: HexTileConfig | null = null
  for (const t of tileLookup.values()) {
    if (t.building?.type === 'valhalla') {
      valhallaTile = t
      break
    }
  }

  const outerHexKeys = new Set<string>()
  const coreHexKeys = new Set<string>()
  if (valhallaTile) {
    coreHexKeys.add(hexKey(valhallaTile.q, valhallaTile.r))
    for (const nb of hexNeighbors(valhallaTile.q, valhallaTile.r)) {
      const k = hexKey(nb.q, nb.r)
      const nbTile = tileLookup.get(k)
      if (nbTile && nbTile.terrain === 'plain' && !nbTile.building) {
        outerHexKeys.add(k)
        coreHexKeys.add(k)
      }
    }
  }

  return { valhallaTile, outerHexKeys, coreHexKeys }
}

/**
 * A* shortest-path search on flat-top hex grid.
 * Traverses only passable plain/building hexes; water, forest, and any `blockedHexKeys` are impassable.
 */
export function findShortestPath(
  tileLookup: Map<string, HexTileConfig>,
  start: AxialCoord,
  goal: AxialCoord,
  moveSecondsPerHex = 25,
  blockedHexKeys?: ReadonlySet<string>,
): PathResult | null {
  const startKey = hexKey(start.q, start.r)
  const goalKey = hexKey(goal.q, goal.r)

  if (!isTilePassable(tileLookup.get(startKey)) || !isTilePassable(tileLookup.get(goalKey))) {
    return null
  }
  if (startKey === goalKey) {
    return { path: [{ q: start.q, r: start.r }], steps: 0, travelSeconds: 0 }
  }

  const openSet = new Set<string>([startKey])
  const cameFrom = new Map<string, string>()
  const gScore = new Map<string, number>([[startKey, 0]])
  const fScore = new Map<string, number>([[startKey, hexDistance(start, goal)]])
  const coordByKey = new Map<string, AxialCoord>([
    [startKey, start],
    [goalKey, goal],
  ])

  while (openSet.size > 0) {
    // Pick node in openSet with lowest fScore (deterministic tie-break by key)
    let currentKey = ''
    let bestF = Infinity
    for (const k of openSet) {
      const f = fScore.get(k) ?? Infinity
      if (f < bestF || (f === bestF && k < currentKey)) {
        bestF = f
        currentKey = k
      }
    }

    if (currentKey === goalKey) {
      const reversed: AxialCoord[] = []
      let curr: string | undefined = goalKey
      while (curr) {
        const c = coordByKey.get(curr)!
        reversed.push({ q: c.q, r: c.r })
        curr = cameFrom.get(curr)
      }
      reversed.reverse()
      const steps = reversed.length - 1
      return {
        path: reversed,
        steps,
        travelSeconds: steps * moveSecondsPerHex,
      }
    }

    openSet.delete(currentKey)
    const currCoord = coordByKey.get(currentKey)!
    const currG = gScore.get(currentKey) ?? Infinity

    for (const nb of hexNeighbors(currCoord.q, currCoord.r)) {
      const nbKey = hexKey(nb.q, nb.r)
      if (blockedHexKeys && nbKey !== goalKey && blockedHexKeys.has(nbKey)) continue
      const nbTile = tileLookup.get(nbKey)
      if (!isTilePassable(nbTile)) continue

      const tentativeG = currG + 1
      if (tentativeG < (gScore.get(nbKey) ?? Infinity)) {
        cameFrom.set(nbKey, currentKey)
        gScore.set(nbKey, tentativeG)
        fScore.set(nbKey, tentativeG + hexDistance(nb, goal))
        coordByKey.set(nbKey, nb)
        openSet.add(nbKey)
      }
    }
  }

  return null
}

/**
 * Computes direct building-to-building road adjacency:
 * Two buildings A and B are adjacent iff there exists a passable plain path
 * from A to B that does not pass through any other building OR skirt across
 * Valhalla's 6 surrounding plain hexes (which require owning Valhalla to transit).
 */
export function buildBuildingAdjacencyGraph(
  tiles: readonly HexTileConfig[],
): BuildingAdjacencyGraph {
  const tileLookup = buildTileLookup(tiles)
  const { valhallaTile, outerHexKeys: valhallaOuterKeys } = getValhallaCoreHexKeys(tileLookup)
  const valhallaId = valhallaTile?.building?.id ?? null

  const buildingTiles: Record<string, HexTileConfig> = {}
  const neighborsById: Record<string, string[]> = {}
  const edgeMap = new Map<string, BuildingEdge>()

  for (const t of tiles) {
    if (t.building) {
      buildingTiles[t.building.id] = t
      neighborsById[t.building.id] = []
    }
  }

  const allBuildings = Object.values(buildingTiles)

  for (const startTile of allBuildings) {
    const startId = startTile.building!.id
    const startKey = hexKey(startTile.q, startTile.r)
    const visited = new Set<string>([startKey])
    const queue: { q: number; r: number; dist: number }[] = [
      { q: startTile.q, r: startTile.r, dist: 0 },
    ]
    const foundNeighbors = new Map<string, { tile: HexTileConfig; dist: number }>()

    let head = 0
    while (head < queue.length) {
      const curr = queue[head++]
      for (const nb of hexNeighbors(curr.q, curr.r)) {
        const nbKey = hexKey(nb.q, nb.r)
        if (visited.has(nbKey)) continue
        const nbTile = tileLookup.get(nbKey)
        if (!isTilePassable(nbTile)) continue

        visited.add(nbKey)
        const nextDist = curr.dist + 1

        if (nbTile!.building && nbTile!.building.id !== startId) {
          const targetId = nbTile!.building.id
          if (!foundNeighbors.has(targetId)) {
            foundNeighbors.set(targetId, { tile: nbTile!, dist: nextDist })
          }
          // Do NOT expand through another building!
        } else if (startId !== valhallaId && valhallaTile && valhallaId && valhallaOuterKeys.has(nbKey)) {
          // Stepping onto Valhalla's 6 surrounding plain hexes connects ONLY to Valhalla itself:
          // do NOT skirt across those 6 hexes into other spokes/buildings without owning Valhalla!
          const distToValhalla = nextDist + 1
          const existing = foundNeighbors.get(valhallaId)
          if (!existing || distToValhalla < existing.dist) {
            foundNeighbors.set(valhallaId, { tile: valhallaTile, dist: distToValhalla })
          }
        } else {
          queue.push({ q: nb.q, r: nb.r, dist: nextDist })
        }
      }
    }

    const sortedNeighborIds = Array.from(foundNeighbors.keys()).sort()
    neighborsById[startId] = sortedNeighborIds

    for (const [targetId, info] of foundNeighbors.entries()) {
      const pairKey = startId < targetId ? `${startId}|${targetId}` : `${targetId}|${startId}`
      const existing = edgeMap.get(pairKey)
      if (!existing || info.dist < existing.steps) {
        edgeMap.set(pairKey, {
          fromBuildingId: startId,
          toBuildingId: targetId,
          fromCoord: { q: startTile.q, r: startTile.r },
          toCoord: { q: info.tile.q, r: info.tile.r },
          steps: info.dist,
        })
      }
    }
  }

  return {
    neighborsById,
    edges: Array.from(edgeMap.values()),
    buildingTiles,
  }
}

/**
 * Computes the connected component of `ownedBuildingIds` reachable from `startBuildingId`
 * traversing ONLY buildings currently owned by the club.
 */
export function getConnectedOwnedBuildings(
  startBuildingId: string,
  ownedBuildingIds: ReadonlySet<string>,
  graph: BuildingAdjacencyGraph,
): Set<string> {
  const connected = new Set<string>()
  if (!ownedBuildingIds.has(startBuildingId)) return connected

  connected.add(startBuildingId)
  const queue: string[] = [startBuildingId]
  let head = 0
  while (head < queue.length) {
    const curr = queue[head++]
    for (const nb of graph.neighborsById[curr] ?? []) {
      if (connected.has(nb) || !ownedBuildingIds.has(nb)) continue
      connected.add(nb)
      queue.push(nb)
    }
  }
  return connected
}

/**
 * Validates the Connected Territory Movement Restriction (連地移動限制 & 道中本家佔領限制):
 * - Every intermediate building and connecting plain road traversed MUST be owned by this club (no hopping across gaps cut off by enemies!).
 * - If currently at an owned building -> may move to any owned building in the same connected owned component,
 *   OR attack any non-owned building directly adjacent to the connected owned component from `homeHallId` (when provided).
 * - If currently at a non-owned building -> may ONLY retreat back onto directly adjacent owned buildings
 *   (and owned buildings connected to them through own territory).
 */
export function getReachableBuildingTargets(
  currentBuildingId: string,
  ownedBuildingIds: ReadonlySet<string>,
  graph: BuildingAdjacencyGraph,
  homeHallId?: string,
): Set<string> {
  const targets = new Set<string>()
  const atOwnedBuilding = ownedBuildingIds.has(currentBuildingId)

  if (atOwnedBuilding) {
    const connectedFromCurr = getConnectedOwnedBuildings(
      currentBuildingId,
      ownedBuildingIds,
      graph,
    )
    for (const ownedId of connectedFromCurr) {
      if (ownedId !== currentBuildingId) {
        targets.add(ownedId)
      }
    }

    // Attacking non-owned buildings requires an unbroken own-territory road from Club Spawn (homeHallId)
    const connectedFromSpawn = homeHallId
      ? getConnectedOwnedBuildings(homeHallId, ownedBuildingIds, graph)
      : connectedFromCurr

    for (const ownedId of connectedFromCurr) {
      if (homeHallId && !connectedFromSpawn.has(ownedId)) continue
      const adj = graph.neighborsById[ownedId] ?? []
      for (const nbId of adj) {
        if (nbId !== currentBuildingId && !ownedBuildingIds.has(nbId)) {
          targets.add(nbId)
        }
      }
    }
  } else {
    // Standing in a non-owned building -> can only move back via directly adjacent owned neighbors
    const visitedOwned = new Set<string>()
    const queue: string[] = []
    for (const nbId of graph.neighborsById[currentBuildingId] ?? []) {
      if (ownedBuildingIds.has(nbId) && !visitedOwned.has(nbId)) {
        visitedOwned.add(nbId)
        queue.push(nbId)
      }
    }
    let head = 0
    while (head < queue.length) {
      const curr = queue[head++]
      targets.add(curr)
      for (const nb of graph.neighborsById[curr] ?? []) {
        if (ownedBuildingIds.has(nb) && !visitedOwned.has(nb)) {
          visitedOwned.add(nb)
          queue.push(nb)
        }
      }
    }
  }

  return targets
}
