import { describe, expect, it } from 'vitest'
import {
  COLOR_RING_META,
  axialToPixel,
  buildBuildingAdjacencyGraph,
  buildTileLookup,
  createDefaultMapTiles,
  findShortestPath,
  generateClubsPreset,
  getReachableBuildingTargets,
  hexDistance,
  pixelToAxial,
  runMatchmaking,
} from '../index'

describe('Stage 2 Hex Map, Pathfinding & Matchmaking Engine', () => {
  it('reconstructs DominionMap8K with 783 tiles, 125 buildings, 20 club halls, and 100% building connectivity', () => {
    const tiles = createDefaultMapTiles()
    expect(tiles).toHaveLength(783)

    const buildings = tiles.filter((t) => t.building)
    expect(buildings).toHaveLength(125)

    const halls = buildings.filter((t) => t.building?.type === 'club_hall')
    expect(halls).toHaveLength(20)

    const valhalla = tiles.find((t) => t.q === 0 && t.r === 0)
    expect(valhalla?.building?.type).toBe('valhalla')
    expect(valhalla?.building?.name).toBe('英靈殿')

    // Every single building must be reachable from Valhalla via passable plain tiles
    const lookup = buildTileLookup(tiles)
    for (const b of buildings) {
      const res = findShortestPath(lookup, { q: 0, r: 0 }, { q: b.q, r: b.r }, 25)
      expect(res, `Expected ${b.building?.name} to be reachable`).not.toBeNull()
      expect(res!.travelSeconds).toBe(res!.steps * 25)
      // Verify path never crosses water or forest
      for (const step of res!.path) {
        const stepTile = lookup.get(`${step.q},${step.r}`)
        expect(stepTile?.terrain).toBe('plain')
      }
    }
  })

  it('round-trips axial <-> pixel coordinates accurately', () => {
    const coords = [
      { q: 0, r: 0 },
      { q: -15, r: 5 },
      { q: 19, r: -10 },
      { q: -10, r: 20 },
      { q: 5, r: -18 },
    ]
    for (const c of coords) {
      const pt = axialToPixel(c.q, c.r, 28, 0.92)
      const back = pixelToAxial(pt.x, pt.y, 28, 0.92)
      expect(back).toEqual(c)
    }
    expect(hexDistance({ q: 0, r: 0 }, { q: 3, r: -3 })).toBe(3)
  })

  it('builds building road adjacency graph and enforces connected-territory movement rules', () => {
    const tiles = createDefaultMapTiles()
    const graph = buildBuildingAdjacencyGraph(tiles)

    // Valhalla should have surrounding regional clocktower neighbors
    const valhallaAdj = graph.neighborsById['b_0_0']
    expect(valhallaAdj.length).toBeGreaterThanOrEqual(4)
    expect(graph.edges.length).toBeGreaterThan(150)

    // Connected territory test:
    const hallId = tiles.find((t) => t.building?.name === '西北區社團大廳3')!.building!.id
    const owned = new Set([hallId])
    // Standing in own hall -> can move to adjacent buildings
    const fromOwned = getReachableBuildingTargets(hallId, owned, graph)
    expect(fromOwned.size).toBeGreaterThan(0)

    // Standing in a non-owned adjacent building -> can ONLY return to owned buildings
    const enemyAdjId = Array.from(fromOwned)[0]
    const fromEnemy = getReachableBuildingTargets(enemyAdjId, owned, graph)
    expect(Array.from(fromEnemy)).toEqual([hallId])
  })

  it('strictly places all 20 clubs into their designated color rings in order (1 vs 2, 3..16, 17..20)', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('superpower', 20260401, 40)
    const result = runMatchmaking(clubs, tiles, 'hex')

    expect(result.warnings).toHaveLength(0)
    expect(result.assignments).toHaveLength(20)
    // 1 step (1 vs 2) + 14 steps (3..16) + 4 steps (17..20) = 19 total steps
    expect(result.steps).toHaveLength(19)
    expect(result.steps[0].phase).toBe('pair_1_2')
    expect(result.steps[1].phase).toBe('triple_3_16')
    expect(result.steps[15].phase).toBe('final_17_20')

    // Verify zero duplicate halls & exact color ring compliance
    const usedHalls = new Set<string>()
    for (const a of result.assignments) {
      expect(usedHalls.has(a.hall.buildingId)).toBe(false)
      usedHalls.add(a.hall.buildingId)
      expect(COLOR_RING_META[a.ring].ranks).toContain(a.rank)
      expect(COLOR_RING_META[a.ring].halls).toContain(a.hall.name)
    }

    // Verify path-distance mode also succeeds cleanly
    const pathResult = runMatchmaking(clubs, tiles, 'path')
    expect(pathResult.assignments).toHaveLength(20)
    expect(pathResult.warnings).toHaveLength(0)
  })
})
