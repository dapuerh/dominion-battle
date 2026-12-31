import { describe, expect, it } from 'vitest'
import {
  COLOR_RING_META,
  NO_OWNED_ROUTE_ERROR,
  SimulationEngine,
  areClubsAllied,
  buildMatchAnalyticsReport,
  canClubAttackClub,
  createDefaultMapTiles,
  createDefaultRules,
  exportAnalyticsReportToCsv,
  findBuildingGraphRoute,
  generateClubsPreset,
  getDefaultSerumsForClubRank,
  getPairwiseRelation,
  randomizeClubsMemberPower,
} from '../index'
import { localizeText } from '../../utils/i18n'

/** Helper for test setups: claims an unbroken chain of buildings from `clubId`'s homeHall to `targetBuildingId`. */
function claimConnectedRoute(
  engine: SimulationEngine,
  clubId: string,
  targetBuildingId: string,
  avoidIds?: ReadonlySet<string>,
): string[] {
  const club = engine.clubs[clubId]
  const queue: string[] = [club.homeHallId]
  const prev = new Map<string, string | null>([[club.homeHallId, null]])
  let head = 0
  while (head < queue.length) {
    const curr = queue[head++]
    if (curr === targetBuildingId) break
    for (const nb of engine.graph.neighborsById[curr] ?? []) {
      if (prev.has(nb)) continue
      if (avoidIds?.has(nb)) continue
      const b = engine.buildings[nb]
      if (!b) continue
      if (b.type === 'club_hall' && b.homeClubId !== clubId) continue
      prev.set(nb, curr)
      queue.push(nb)
    }
  }
  const route: string[] = []
  if (prev.has(targetBuildingId)) {
    let cur: string | null | undefined = targetBuildingId
    while (cur) {
      route.push(cur)
      cur = prev.get(cur)
    }
    route.reverse()
  } else {
    route.push(...findBuildingGraphRoute(engine.graph, club.homeHallId, targetBuildingId))
  }
  for (const bId of route) {
    const b = engine.buildings[bId]
    if (!b) continue
    if (b.ownerClubId && b.ownerClubId !== clubId && engine.clubs[b.ownerClubId]) {
      engine.clubs[b.ownerClubId].ownedBuildingIds.delete(bId)
    }
    b.ownerClubId = clubId
    club.ownedBuildingIds.add(bId)
  }
  return route
}

describe('Stage 4 Map Fix, Diplomacy, Valhalla-First & Analytics', () => {
  it('places 西北區鐘樓4 at (-3, -1) and dark water at (-3, 1)', () => {
    const tiles = createDefaultMapTiles()
    const movedTile = tiles.find((t) => t.q === -3 && t.r === -1)
    const oldTile = tiles.find((t) => t.q === -3 && t.r === 1)

    expect(movedTile?.terrain).toBe('plain')
    expect(movedTile?.building?.type).toBe('clocktower')
    expect(movedTile?.building?.name).toBe('西北區鐘樓4')

    expect(oldTile?.terrain).toBe('water')
    expect(oldTile?.building).toBeUndefined()
  })

  it('prevents friendly-fire PvP/siege between Allies and executes REQUEST_ALLY_YIELD retreat cleanly', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 555, 6)
    const rules = createDefaultRules()

    const myClubId = clubs[0].id
    const allyClubId = clubs[1].id
    const hostileClubId = clubs[2].id
    const diplomacy = {
      focusClubId: myClubId,
      relations: {
        [allyClubId]: 'ally' as const,
        [hostileClubId]: 'hostile' as const,
      },
    }

    expect(areClubsAllied(myClubId, allyClubId, diplomacy)).toBe(true)
    expect(getPairwiseRelation(allyClubId, hostileClubId, diplomacy)).toBe('hostile')

    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy,
    })

    // Give allyClub an adjacent dorm and garrison 2 ally units + 1 focusClub unit inside it
    const allyHallId = engine.clubs[allyClubId].homeHallId
    const allyAdjDormId = engine.graph.neighborsById[allyHallId][0]
    const dorm = engine.buildings[allyAdjDormId]
    dorm.ownerClubId = allyClubId
    engine.clubs[allyClubId].ownedBuildingIds.add(allyAdjDormId)
    engine.clubs[allyClubId].score += dorm.points

    // Non-adjacent Ally building cannot be requested to yield!
    expect(engine.canRequestAllyYield(myClubId, allyAdjDormId)).toBe(false)
    expect(
      engine.dispatchCommand({
        type: 'REQUEST_ALLY_YIELD',
        requesterClubId: myClubId,
        buildingId: allyAdjDormId,
      }).ok,
    ).toBe(false)

    // Give myClub a connected owned territory reaching myBorderId (adjacent to allyAdjDormId)
    const myBorderId = engine.graph.neighborsById[allyAdjDormId].find((id) => id !== allyHallId)!
    claimConnectedRoute(engine, myClubId, myBorderId, new Set([allyAdjDormId]))

    const allyUnits = Object.values(engine.units)
      .filter((u) => u.clubId === allyClubId)
      .slice(0, 2)
    for (const au of allyUnits) {
      au.currentBuildingId = allyAdjDormId
      au.status = 'idle'
    }

    const myUnits = Object.values(engine.units).filter((u) => u.clubId === myClubId)
    const myUnit = myUnits[0]
    myUnit.currentBuildingId = allyAdjDormId
    myUnit.status = 'idle'

    // Step 10 ticks -> NO PvP between allies, NO siege on ally building!
    engine.stepTicks(10)
    expect(Object.keys(engine.duels)).toHaveLength(0)
    expect(dorm.hp).toBe(dorm.maxHp)
    expect(myUnit.status).toBe('idle')

    // Strict Ally Non-Aggression: standing in adjacent myBorderId, myClub STILL cannot directly attack allyAdjDormId or allyHallId!
    const myAttacker = myUnits[1]
    myAttacker.currentBuildingId = myBorderId
    myAttacker.status = 'idle'
    expect(engine.getLegalMoveTargetsForUnit(myAttacker.id).has(allyAdjDormId)).toBe(false)
    expect(
      engine.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: myAttacker.id,
        targetBuildingId: allyAdjDormId,
      }).ok,
    ).toBe(false)
    expect(
      engine.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: myAttacker.id,
        targetBuildingId: allyHallId,
      }).ok,
    ).toBe(false)

    // Focus club (我方) garrisons ONLY 0 or 1 AI player on buildings adjacent to Ally-owned buildings!
    for (const u of myUnits.slice(1, 6)) {
      u.currentBuildingId = myBorderId
      u.lastOwnedBuildingId = engine.clubs[myClubId].homeHallId
      u.status = 'idle'
    }
    engine.aiEnabled = true
    engine.stepTicks(10)
    const remainingAtMyBorder = myUnits.filter(
      (u) => u.status !== 'moving' && u.status !== 'dead' && u.currentBuildingId === myBorderId,
    )
    expect(remainingAtMyBorder.length).toBeLessThanOrEqual(1)

    // Now test [請求] 佔領 on adjacent Ally building: Ally retreats & myClub AI immediately marches to attack it!
    engine.aiEnabled = false
    for (const au of allyUnits) {
      au.currentBuildingId = allyAdjDormId
      au.status = 'idle'
      au.targetBuildingId = null
    }
    for (const u of myUnits.slice(1, 5)) {
      u.currentBuildingId = myBorderId
      u.status = 'idle'
      u.targetBuildingId = null
    }
    expect(engine.canRequestAllyYield(myClubId, allyAdjDormId)).toBe(true)
    const hpBeforeYield = dorm.hp
    const yieldRes = engine.dispatchCommand({
      type: 'REQUEST_ALLY_YIELD',
      requesterClubId: myClubId,
      buildingId: allyAdjDormId,
    })
    expect(yieldRes.ok).toBe(true)
    // Ownership and HP MUST remain unchanged!
    expect(dorm.ownerClubId).toBe(allyClubId)
    expect(dorm.hp).toBe(hpBeforeYield)

    // Both ally units must immediately retreat toward their rear building (homeHall)
    for (const au of allyUnits) {
      expect(au.status).toBe('moving')
      expect(au.targetBuildingId).toBe(allyHallId)
    }

    // Focus club's AI teammates must immediately march to attack allyAdjDormId!
    const marchingToYielded = myUnits.filter(
      (u) => u.status === 'moving' && u.targetBuildingId === allyAdjDormId,
    )
    expect(marchingToYielded.length).toBeGreaterThanOrEqual(1)

    // Attacking teammates appear in attackQueue (not defenseQueue)
    const qAfterYield = engine.getBuildingQueues(allyAdjDormId, myClubId)
    expect(qAfterYield.attackQueue.length).toBeGreaterThanOrEqual(1)

    // Focus club players must normally siege the building down to 0 HP to capture ownership!
    const sieger = myUnits[0]
    sieger.currentBuildingId = allyAdjDormId
    sieger.status = 'idle'
    sieger.targetBuildingId = null
    sieger.siegeTimer = 0
    dorm.hp = 2
    engine.stepTicks(16) // 1 strike (3s) -> HP decreases normally, still ally-owned (unless breaker deals 2)
    if (dorm.ownerClubId === allyClubId) {
      expect(dorm.hp).toBeLessThan(2)
      engine.stepTicks(20) // Finish sieging down to 0 HP
    }
    expect(dorm.ownerClubId).toBe(myClubId)
    expect(dorm.hp).toBe(dorm.maxHp)
    expect(engine.getYieldedBuildingOrder(allyAdjDormId)).toBeNull()
  })

  it('builds complete MatchAnalyticsReport and exports clean CSV without reward mail text', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 10)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: true,
      diplomacy: {
        focusClubId: clubs[0].id,
        relations: { [clubs[1].id]: 'ally', [clubs[2].id]: 'hostile' },
      },
    })
    engine.stepTicks(300) // 60 seconds of combat

    const report = buildMatchAnalyticsReport(engine)
    expect(report.clubRankings).toHaveLength(20)
    expect(report.playerRankings).toHaveLength(200)
    expect(report.seed).toBe(20260401)
    expect(report.averageAliveStamina).toBeGreaterThan(0)

    const csv = exportAnalyticsReportToCsv(report)
    expect(csv).toContain('英靈殿易手次數')
    expect(csv).toContain('全場平均精力值')
    expect(csv).toContain('全場羽毛總消耗')
    expect(csv).toContain('全場血清總消耗')
    expect(csv).not.toContain('郵件')
  })

  it('translates Traditional Chinese UI & map terms cleanly into Simplified Chinese', () => {
    expect(localizeText('六角格領地爭奪戰', 'zh-CN')).toBe('六角格领地争夺战')
    expect(localizeText('英靈殿', 'zh-CN')).toBe('英灵殿')
    expect(localizeText('西北區鐘樓4', 'zh-CN')).toBe('西北区钟楼4')
    expect(localizeText('後台編輯器', 'zh-CN')).toBe('后台编辑器')
    expect(localizeText('盟友 / 中立 / 敵對', 'zh-CN')).toBe('盟友 / 中立 / 敌对')
    expect(localizeText('進攻隊列', 'zh-CN')).toBe('进攻队列')
    expect(localizeText('英靈殿', 'zh-TW')).toBe('英靈殿')
  })

  it('strictly locks all 20 club colors by total power rank (#1..#20) and returns Attack/Defense/Combat queues', () => {
    const expectedHexes = [
      '#E95743', '#77B7D1', '#86E38A', '#ECCD14', '#C98EC6',
      '#D67573', '#5AB394', '#E89307', '#A3C1CF', '#E3ADB5',
      '#72E610', '#BBA082', '#14E6EC', '#EC1282', '#A1B29C',
      '#ECEA10', '#780078', '#0B6C6B', '#C1A27F', '#15E57A',
    ]
    const clubs = generateClubsPreset('tiered', 20260401, 10)
    // Attempt to tamper with club colors before ranking
    clubs[0].color = '#000000'
    clubs[19].color = '#FFFFFF'

    const tiles = createDefaultMapTiles()
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    // Verify all 20 clubs received their exact immutable rank color
    expect(engine.clubOrder).toHaveLength(20)
    for (let i = 0; i < 20; i++) {
      const c = engine.clubs[engine.clubOrder[i]]
      expect(c.rank).toBe(i + 1)
      expect(c.color).toBe(expectedHexes[i])
    }

    // Verify getBuildingQueues puts home garrison into defenseQueue
    const club1 = engine.clubs[engine.clubOrder[0]]
    const queues = engine.getBuildingQueues(club1.homeHallId, club1.id)
    expect(queues.defenseQueue).toHaveLength(10)
    expect(queues.attackQueue).toHaveLength(0)
    expect(queues.combatQueue).toHaveLength(0)
    expect(queues.defenseQueue[0].relationToFocus).toBe('same_club')
  })

  it('colors connecting plain roads and Valhalla 6 outer plains with capturing club color, and retreats outmatched AI to lastOwnedBuildingId', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 10)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    const club1 = engine.clubs[engine.clubOrder[0]] // #E95743
    const club2 = engine.clubs[engine.clubOrder[1]]
    const adjDormId = engine.graph.neighborsById[club1.homeHallId][0]

    // Initially Valhalla is uncaptured -> 6 outer plains not colored
    const snapBefore = engine.getRenderSnapshot()
    expect(snapBefore.buildings['b_0_0'].ownerColor).toBeNull()
    expect(snapBefore.tileOwnerColors['1,0']).toBeUndefined()

    // Capture adjacent dorm -> connecting road hexes turn #E95743
    const dorm = engine.buildings[adjDormId]
    dorm.ownerClubId = club1.id
    club1.ownedBuildingIds.add(adjDormId)

    // Capture Valhalla -> Valhalla + all 6 surrounding plain hexes turn #E95743!
    const valhalla = engine.buildings['b_0_0']
    valhalla.ownerClubId = club1.id
    club1.ownedBuildingIds.add('b_0_0')

    const snapAfter = engine.getRenderSnapshot()
    expect(snapAfter.buildings['b_0_0'].ownerColor).toBe('#E95743')
    for (const k of ['1,0', '1,-1', '0,-1', '-1,0', '-1,1', '0,1']) {
      expect(snapAfter.tileOwnerColors[k]).toBe('#E95743')
    }
    // Road hexes between club1 hall and adjDormId should also be colored #E95743
    const roadPath = engine.getCachedPath(club1.homeHallId, adjDormId)!
    expect(roadPath.path.length).toBeGreaterThanOrEqual(3)
    const midStep = roadPath.path[1]
    expect(snapAfter.tileOwnerColors[`${midStep.q},${midStep.r}`]).toBe('#E95743')

    // Defeat-aware AI retreat test:
    // Place a single weak unit from club2 at an unowned building where 3 strong club1 units are inbound
    const unownedTarget = engine.graph.neighborsById[club2.homeHallId][0]
    const weakUnit = Object.values(engine.units).find((u) => u.clubId === club2.id)!
    weakUnit.currentBuildingId = unownedTarget
    weakUnit.lastOwnedBuildingId = club2.homeHallId
    weakUnit.status = 'sieging'
    weakUnit.stamina = 30
    weakUnit.basePower = 2000

    const strongAttackers = Object.values(engine.units)
      .filter((u) => u.clubId === club1.id)
      .slice(0, 3)
    for (const sa of strongAttackers) {
      sa.status = 'moving'
      sa.targetBuildingId = unownedTarget
      sa.moveRemainingSeconds = 20
      sa.moveTotalSeconds = 50
      sa.basePower = 20000
    }

    // Enable AI and advance 10 ticks (1 full AI cycle) -> weakUnit must retreat to club2.homeHallId!
    engine.aiEnabled = true
    engine.stepTicks(10)
    expect(weakUnit.status).toBe('moving')
    expect(weakUnit.targetBuildingId).toBe(club2.homeHallId)
  })

  it('blocks non-owners (including allies) from transiting Valhalla 6 outer plain hexes between other buildings, allowing only the Valhalla owner', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 6)
    const rules = createDefaultRules()
    const club1Id = clubs[0].id
    const allyClubId = clubs[1].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: club1Id,
        relations: { [allyClubId]: 'ally' },
      },
    })

    const nwTower = 'b_-3_-1' // 西北區鐘樓4
    const seTower = 'b_3_1' // 東南區鐘樓1
    const swTower = 'b_-4_3' // 西南區鐘樓3
    const valhallaId = 'b_0_0'
    const valhallaCoreKeys = new Set(['0,0', '1,0', '1,-1', '0,-1', '-1,0', '-1,1', '0,1'])

    // 1. Adjacency graph: nwTower connects to Valhalla, NOT directly to the other 5 inner clocktowers
    expect(engine.graph.neighborsById[valhallaId]).toHaveLength(6)
    expect(engine.graph.neighborsById[nwTower]).toContain(valhallaId)
    expect(engine.graph.neighborsById[nwTower]).not.toContain(seTower)
    expect(engine.graph.neighborsById[nwTower]).not.toContain(swTower)

    // 2. Club1 owns connected route from homeHall to nwTower (NOT Valhalla): can attack Valhalla, CANNOT jump to seTower/swTower across the 6 outer hexes!
    claimConnectedRoute(engine, club1Id, nwTower, new Set([valhallaId, seTower, swTower]))
    const u1 = Object.values(engine.units).find((u) => u.clubId === club1Id)!
    u1.currentBuildingId = nwTower
    u1.status = 'idle'

    const legalBefore = engine.getLegalMoveTargetsForUnit(u1.id)
    expect(legalBefore.has(valhallaId)).toBe(true)
    expect(legalBefore.has(seTower)).toBe(false)
    expect(legalBefore.has(swTower)).toBe(false)

    const blockedMove = engine.dispatchCommand({
      type: 'MOVE_UNIT',
      unitId: u1.id,
      targetBuildingId: seTower,
    })
    expect(blockedMove.ok).toBe(false)
    expect(blockedMove.reason).toContain('英靈殿')

    // 3. Even if Club1 owns a connected outer ring reaching BOTH nwTower and seTower without owning Valhalla, path MUST NOT cross Valhalla's 6 outer plain hexes!
    claimConnectedRoute(engine, club1Id, seTower, new Set([valhallaId]))
    const nonOwnerPath = engine.getCachedPath(nwTower, seTower, club1Id)!
    expect(nonOwnerPath).not.toBeNull()
    for (const step of nonOwnerPath.path) {
      expect(valhallaCoreKeys.has(`${step.q},${step.r}`)).toBe(false)
    }

    // 4. Once Club1 captures Valhalla, ONLY Club1 may transit through Valhalla's 6 outer plain hexes and reach all 6 inner clocktowers!
    engine.buildings[valhallaId].ownerClubId = club1Id
    engine.clubs[club1Id].ownedBuildingIds.add(valhallaId)

    const legalAfter = engine.getLegalMoveTargetsForUnit(u1.id)
    expect(legalAfter.has(swTower)).toBe(true)
    expect(legalAfter.has(seTower)).toBe(true)

    const ownerPath = engine.getCachedPath(nwTower, seTower, club1Id)!
    expect(ownerPath).not.toBeNull()
    expect(ownerPath.steps).toBeLessThan(nonOwnerPath.steps)
    expect(ownerPath.path.some((step) => valhallaCoreKeys.has(`${step.q},${step.r}`))).toBe(true)

    // 5. Even an Ally of Club1 does NOT own Valhalla, so Ally STILL cannot pass through Valhalla's 6 outer plain hexes!
    const allyPath = engine.getCachedPath(nwTower, seTower, allyClubId)
    expect(allyPath).toBeNull()
  })

  it('caps AI garrison at <= 3 on buildings bordering Allies and automatically returns/respawns AI to defend Club Hall under attack', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 10)
    const rules = createDefaultRules()
    const focusClubId = clubs[0].id
    const allyClubId = clubs[1].id
    const enemyClubId = clubs[2].id

    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId,
        relations: {
          [allyClubId]: 'ally',
          [enemyClubId]: 'hostile',
        },
      },
    })

    // --- Part A: Ally-border garrison cap (<= 3, or 0) ---
    const allyHallId = engine.clubs[allyClubId].homeHallId
    const allyDormId = engine.graph.neighborsById[allyHallId][0]
    const borderNeighborId = engine.graph.neighborsById[allyDormId].find((id) => id !== allyHallId)!

    // Ally owns allyDormId; Focus Club (an Ally!) owns borderNeighborId right next to it
    engine.buildings[allyDormId].ownerClubId = allyClubId
    engine.clubs[allyClubId].ownedBuildingIds.add(allyDormId)
    engine.buildings[borderNeighborId].ownerClubId = focusClubId
    engine.clubs[focusClubId].ownedBuildingIds.add(borderNeighborId)

    // Stack 7 idle Ally AI units inside allyDormId (which borders Ally-owned borderNeighborId)
    const allyUnits = Object.values(engine.units).filter((u) => u.clubId === allyClubId)
    for (const u of allyUnits.slice(0, 7)) {
      u.currentBuildingId = allyDormId
      u.lastOwnedBuildingId = allyHallId
      u.status = 'idle'
    }
    // Keep remaining 3 at allyHallId
    for (const u of allyUnits.slice(7)) {
      u.currentBuildingId = allyHallId
      u.status = 'idle'
    }

    // Run 1 full AI evaluation cycle (10 ticks) -> surplus AI units above 3 must move off allyDormId!
    engine.aiEnabled = true
    engine.stepTicks(10)
    const stillStationedAtAllyBorder = allyUnits.filter(
      (u) => u.status !== 'moving' && u.status !== 'dead' && u.currentBuildingId === allyDormId,
    )
    expect(stillStationedAtAllyBorder.length).toBeLessThanOrEqual(3)

    // --- Part B: Club Hall under attack -> connected AI marches home, surrounded AI triggers MANUAL_RESPAWN & revives at Hall! ---
    const engine2 = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId,
        relations: { [enemyClubId]: 'hostile' },
      },
    })
    engine2.phase2Active = true

    const hallId = engine2.clubs[focusClubId].homeHallId
    const hallNeighbors = engine2.graph.neighborsById[hallId]
    const connectedDormId = hallNeighbors[0]
    // Give focusClub connectedDormId so unitA has an unbroken owned path to homeHall
    engine2.buildings[connectedDormId].ownerClubId = focusClubId
    engine2.clubs[focusClubId].ownedBuildingIds.add(connectedDormId)

    // Pick a far isolated building for unitB whose neighbors are all NOT owned by focusClub (surrounded!)
    const isolatedBuildingId = engine2.buildingOrder.find((bId) => {
      if (bId === hallId || bId === connectedDormId) return false
      const nbs = engine2.graph.neighborsById[bId] ?? []
      return nbs.length > 0 && nbs.every((nb) => nb !== hallId && nb !== connectedDormId)
    })!
    engine2.buildings[isolatedBuildingId].ownerClubId = focusClubId
    engine2.clubs[focusClubId].ownedBuildingIds.add(isolatedBuildingId)

    const focusUnits = Object.values(engine2.units).filter((u) => u.clubId === focusClubId)
    const connectedUnit = focusUnits[0]
    const surroundedUnit = focusUnits[1]
    connectedUnit.currentBuildingId = connectedDormId
    connectedUnit.status = 'idle'
    surroundedUnit.currentBuildingId = isolatedBuildingId
    surroundedUnit.status = 'idle'
    // Keep other focus units parked at hall
    for (const u of focusUnits.slice(2)) {
      u.currentBuildingId = hallId
      u.status = 'idle'
    }

    // Place an attacking enemy inside focusClub's Club Hall & damage the Hall slightly
    const attacker = Object.values(engine2.units).find((u) => u.clubId === enemyClubId)!
    attacker.currentBuildingId = hallId
    attacker.status = 'idle'
    engine2.buildings[hallId].hp = engine2.buildings[hallId].maxHp - 5

    // Step 10 ticks (1 full AI cycle):
    // 1. connectedUnit must march directly back to hallId
    // 2. surroundedUnit must trigger MANUAL_RESPAWN (dead, or already revived via serum at hallId!)
    engine2.aiEnabled = true
    engine2.stepTicks(10)

    const connectedAfter = engine2.units[connectedUnit.id]
    const surroundedAfter = engine2.units[surroundedUnit.id]

    expect(
      (connectedAfter.status === 'moving' && connectedAfter.targetBuildingId === hallId) ||
        connectedAfter.currentBuildingId === hallId,
    ).toBe(true)

    const surroundedRespawnedOrRevived =
      surroundedAfter.status === 'dead' ||
      (surroundedAfter.currentBuildingId === hallId && surroundedAfter.serumsUsed > 0)
    expect(surroundedRespawnedOrRevived).toBe(true)

    // After another 40 ticks, surroundedUnit (via serum or respawn) should revive at hallId to defend!
    engine2.stepTicks(40)
    const surroundedFinal = engine2.units[surroundedUnit.id]
    expect(
      surroundedFinal.currentBuildingId === hallId ||
        surroundedFinal.serumsUsed > 0 ||
        surroundedFinal.status === 'dead',
    ).toBe(true)
  })

  it('preserves ownership and HP when a captured building is unmanned, refills to full HP when broken by another club, and exposes HP/empty queues for uncaptured buildings', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 6)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    const clubA = engine.clubs[engine.clubOrder[0]]
    const clubB = engine.clubs[engine.clubOrder[1]]

    // Pick a Strategic/Fortress building (120 HP) to verify [120/120] and unmanned persistence
    const targetB = Object.values(engine.buildings).find((b) => b.type === 'strategic')!
    expect(targetB.maxHp).toBe(120)
    expect(targetB.ownerClubId).toBeNull()

    // Uncaptured building snapshot & empty queues
    const snapNeutral = engine.getRenderSnapshot()
    expect(snapNeutral.buildings[targetB.id].hp).toBe(120)
    expect(snapNeutral.buildings[targetB.id].maxHp).toBe(120)
    const neutralQueues = engine.getBuildingQueues(targetB.id, clubA.id)
    expect(neutralQueues.attackQueue).toHaveLength(0)
    expect(neutralQueues.defenseQueue).toHaveLength(0)
    expect(neutralQueues.combatQueue).toHaveLength(0)

    // Club A captures targetB, then leaves it completely unmanned with partial damage (82/120)
    targetB.ownerClubId = clubA.id
    clubA.ownedBuildingIds.add(targetB.id)
    targetB.hp = 82

    // Advance 50 ticks (10 seconds) with ZERO units stationed inside targetB
    engine.stepTicks(50)
    expect(targetB.ownerClubId).toBe(clubA.id)
    expect(targetB.hp).toBe(82)

    // Now Club B sends an attacker to break the remaining 2 HP -> switches to Club B & refills to 120/120!
    targetB.hp = 2
    const attackerB = Object.values(engine.units).find((u) => u.clubId === clubB.id)!
    attackerB.currentBuildingId = targetB.id
    attackerB.status = 'idle'

    // Step 40 ticks (8 seconds -> 2 siege hits @ 3s each)
    engine.stepTicks(40)
    expect(targetB.ownerClubId).toBe(clubB.id)
    expect(targetB.hp).toBe(120)
    expect(clubA.ownedBuildingIds.has(targetB.id)).toBe(false)
    expect(clubB.ownedBuildingIds.has(targetB.id)).toBe(true)
  })

  it('enforces default serum ladder (30..2, 1, 0), editable serums, top-6 immediate serum revive, AI always-feather, and live power/seed matchmaking refresh', () => {
    // 1. Exact default serum curve for a 40-member club
    expect(getDefaultSerumsForClubRank(1, 40)).toBe(30)
    expect(getDefaultSerumsForClubRank(2, 40)).toBe(26)
    expect(getDefaultSerumsForClubRank(3, 40)).toBe(22)
    expect(getDefaultSerumsForClubRank(4, 40)).toBe(18)
    expect(getDefaultSerumsForClubRank(5, 40)).toBe(14)
    expect(getDefaultSerumsForClubRank(6, 40)).toBe(10)
    expect(getDefaultSerumsForClubRank(7, 40)).toBe(6)
    expect(getDefaultSerumsForClubRank(8, 40)).toBe(2)
    expect(getDefaultSerumsForClubRank(20, 40)).toBe(2)
    expect(getDefaultSerumsForClubRank(21, 40)).toBe(1)
    expect(getDefaultSerumsForClubRank(30, 40)).toBe(1)
    expect(getDefaultSerumsForClubRank(31, 40)).toBe(0)
    expect(getDefaultSerumsForClubRank(40, 40)).toBe(0)

    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 40)
    // Custom admin serum override on member[0]
    clubs[0].members[0].serums = 12
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    // Verify custom override honored
    const customUnit = engine.units[clubs[0].members[0].id]
    expect(customUnit.serums).toBe(12)

    // Verify Club 2's 40 units follow exact ladder (rank 1 = 30, rank 6 = 10, rank 25 = 1, rank 35 = 0)
    const c2Units = Object.values(engine.units)
      .filter((u) => u.clubId === clubs[1].id)
      .sort((a, b) => a.rankInClub - b.rankInClub)
    expect(c2Units[0].serums).toBe(30)
    expect(c2Units[1].serums).toBe(26)
    expect(c2Units[2].serums).toBe(22)
    expect(c2Units[5].serums).toBe(10)
    expect(c2Units[7].serums).toBe(2)
    expect(c2Units[24].serums).toBe(1)
    expect(c2Units[34].serums).toBe(0)

    // Bottom-10 player with 0 serums cannot use serum
    const rank35 = c2Units[34]
    rank35.status = 'dead'
    rank35.respawnRemainingSeconds = 45
    expect(engine.dispatchCommand({ type: 'USE_SERUM', unitId: rank35.id }).ok).toBe(false)

    // 2. Top-6 AI players immediately use serum upon death; all moving AI players always use feathers until <9s or depleted
    const rank6 = c2Units[5]
    rank6.status = 'dead'
    rank6.respawnRemainingSeconds = 45
    const rank15 = c2Units[14]
    const adjTarget = engine.graph.neighborsById[engine.clubs[clubs[1].id].homeHallId][0]
    engine.dispatchCommand({ type: 'MOVE_UNIT', unitId: rank15.id, targetBuildingId: adjTarget })
    const initialMoveSec = rank15.moveRemainingSeconds
    expect(initialMoveSec).toBeGreaterThanOrEqual(25)

    engine.aiEnabled = true
    engine.stepTicks(20) // 1 full AI cycle to trigger [血清] + 2s serum revive wait

    // Rank 6 MUST have revived with serum after the 2-second wait!
    const rank6After = engine.units[rank6.id]
    expect(rank6After.status).not.toBe('dead')
    expect(rank6After.serumsUsed).toBe(1)
    expect(rank6After.serums).toBe(9)

    // Rank 15 MUST have automatically used a feather while moving!
    const rank15After = engine.units[rank15.id]
    expect(rank15After.feathersUsed).toBeGreaterThanOrEqual(1)

    // 3. Refresh club powers & seed -> rankings/halls re-matched strictly obeying 4-color rings
    const refreshedClubs = randomizeClubsMemberPower(clubs, 88887777)
    const refreshedEngine = new SimulationEngine(
      refreshedClubs,
      tiles,
      { ...rules, rngSeed: 88887777 },
      { aiEnabled: false },
    )
    expect(refreshedEngine.matchmaking.warnings).toHaveLength(0)
    expect(refreshedEngine.matchmaking.assignments).toHaveLength(20)
    for (const a of refreshedEngine.matchmaking.assignments) {
      expect(COLOR_RING_META[a.ring].ranks).toContain(a.rank)
      expect(COLOR_RING_META[a.ring].halls).toContain(a.hall.name)
    }
    // Verify powers & hall assignments genuinely refreshed
    const oldHalls = engine.matchmaking.assignments.map((a) => `${a.clubId}:${a.hall.buildingId}`).sort()
    const newHalls = refreshedEngine.matchmaking.assignments.map((a) => `${a.clubId}:${a.hall.buildingId}`).sort()
    expect(newHalls).not.toEqual(oldHalls)
  })

  it('honors manual priority target order for Top-4 clubs, auto-randomizes for Rank-5+ clubs, captures Valhalla first when uncaptured, and advances toward priority target club after Valhalla capture', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 10)
    const rules = createDefaultRules()

    // 1. Top-4 club (Rank #1) with explicit manual priority order + 1 Ally excluded
    const rank1ClubId = clubs[0].id
    const allyClubId = clubs[1].id
    const targetFirstId = clubs[9].id // Rank #10 neutral/hostile club
    const targetSecondId = clubs[4].id

    const engineTop4 = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: rank1ClubId,
        relations: {
          [allyClubId]: 'ally',
          [targetFirstId]: 'hostile',
        },
        attackPriorityClubIds: [allyClubId, targetFirstId, targetSecondId],
      },
    })

    expect(engineTop4.focusAttackPriorityAutoRandomized).toBe(false)
    // Ally must be filtered out, so targetFirstId is #1 and targetSecondId is #2
    expect(engineTop4.focusAttackPriorityClubIds[0]).toBe(targetFirstId)
    expect(engineTop4.focusAttackPriorityClubIds[1]).toBe(targetSecondId)
    expect(engineTop4.focusAttackPriorityClubIds).not.toContain(allyClubId)
    expect(engineTop4.getActivePriorityTargetClubId()).toBe(targetFirstId)

    // If #1 priority target is eliminated, active target automatically advances to #2!
    engineTop4.clubs[targetFirstId].eliminated = true
    expect(engineTop4.getActivePriorityTargetClubId()).toBe(targetSecondId)
    engineTop4.clubs[targetFirstId].eliminated = false

    // 2. Rank-5+ club (Rank #6) automatically randomizes priority order (ignoring manual order & excluding allies)
    const rank6ClubId = clubs[5].id
    const engineRank6 = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: rank6ClubId,
        relations: { [allyClubId]: 'ally' },
        attackPriorityClubIds: [targetFirstId, targetSecondId],
      },
    })
    expect(engineRank6.focusAttackPriorityAutoRandomized).toBe(true)
    expect(engineRank6.focusAttackPriorityClubIds).toHaveLength(18) // 19 others minus 1 ally
    expect(engineRank6.focusAttackPriorityClubIds).not.toContain(allyClubId)
    expect(engineRank6.focusAttackPriorityClubIds).not.toContain(rank6ClubId)

    // 3. Behavioral AI test:
    // Part A — When Valhalla is UNCAPTURED and our unit sits at an adjacent clocktower (b_-3_-1),
    // AI MUST prioritize attacking Valhalla (b_0_0) first!
    const valhallaId = 'b_0_0'
    const nwTower = 'b_-3_-1'
    claimConnectedRoute(engineTop4, rank1ClubId, nwTower, new Set([valhallaId]))
    const testUnits = Object.values(engineTop4.units).filter((u) => u.clubId === rank1ClubId)
    for (const u of testUnits) {
      u.currentBuildingId = nwTower
      u.lastOwnedBuildingId = nwTower
      u.status = 'idle'
    }
    engineTop4.aiEnabled = true
    engineTop4.stepTicks(10)
    const marchingToValhalla = testUnits.filter(
      (u) => engineTop4.units[u.id].targetBuildingId === valhallaId,
    )
    expect(marchingToValhalla.length).toBeGreaterThanOrEqual(5)

    // Part B — Once Valhalla IS captured by rank1Club, units inside Valhalla (which touches all 6 inner clocktowers)
    // MUST preferentially advance down the spoke closest to `targetFirstId`!
    const engineAfterVal = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: rank1ClubId,
        relations: { [targetFirstId]: 'hostile' },
        attackPriorityClubIds: [targetFirstId],
      },
    })
    claimConnectedRoute(engineAfterVal, rank1ClubId, valhallaId)

    // Find which of Valhalla's 6 adjacent inner clocktowers has the strictly smallest hop distance to targetFirstId's hall
    const distToTarget = engineAfterVal.clubHallDistById[targetFirstId]
    const valhallaNbs = engineAfterVal.graph.neighborsById[valhallaId]
    let minSpokeDist = Infinity
    for (const nb of valhallaNbs) {
      if ((distToTarget[nb] ?? 99) < minSpokeDist) minSpokeDist = distToTarget[nb]
    }
    const bestSpokes = new Set(valhallaNbs.filter((nb) => (distToTarget[nb] ?? 99) === minSpokeDist))

    const valUnits = Object.values(engineAfterVal.units).filter((u) => u.clubId === rank1ClubId)
    for (const u of valUnits) {
      u.currentBuildingId = valhallaId
      u.lastOwnedBuildingId = valhallaId
      u.status = 'idle'
    }
    engineAfterVal.aiEnabled = true
    engineAfterVal.stepTicks(10)

    const marchingTowardBestSpoke = valUnits.filter((u) => {
      const tid = engineAfterVal.units[u.id].targetBuildingId
      return Boolean(tid && bestSpokes.has(tid))
    })
    expect(marchingTowardBestSpoke.length).toBeGreaterThanOrEqual(6)
  })

  it('executes SET_VALHALLA_SHORTEST_ROUTE with 75% AI compliance and auto-resets to normal upon capturing Valhalla', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 16)
    const rules = createDefaultRules()

    const focusClubId = clubs[0].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId,
        relations: {},
      },
    })

    expect(engine.isValhallaShortestRouteActive(focusClubId)).toBe(false)

    // Give focusClub an intermediate owned building so there are BOTH shortest-route frontier targets AND off-route side targets
    const initialPlan = engine.computeShortestValhallaRoutePlan(focusClubId)
    expect(initialPlan.remainingHops).toBeGreaterThanOrEqual(2)
    expect(initialPlan.nextFrontierIds.size).toBeGreaterThanOrEqual(1)

    // Activate [優先以最少建築物路線進攻英靈殿]
    const enableRes = engine.dispatchCommand({
      type: 'SET_VALHALLA_SHORTEST_ROUTE',
      clubId: focusClubId,
      enabled: true,
    })
    expect(enableRes.ok).toBe(true)
    expect(engine.isValhallaShortestRouteActive(focusClubId)).toBe(true)

    // Run AI for 10 ticks -> 75% of AI units (rankInClub % 4 !== 0 => 12 out of 16) must follow shortest route!
    engine.aiEnabled = true
    engine.stepTicks(10)

    const clubUnits = Object.values(engine.units).filter((u) => u.clubId === focusClubId)
    const rushUnits = clubUnits.filter((u) => u.rankInClub % 4 !== 0)
    const normalUnits = clubUnits.filter((u) => u.rankInClub % 4 === 0)
    expect(rushUnits).toHaveLength(12) // exact 75% of 16
    expect(normalUnits).toHaveLength(4) // exact 25% of 16

    const rushOnShortestRoute = rushUnits.filter((u) => {
      const tid = engine.units[u.id].targetBuildingId
      return Boolean(tid && (initialPlan.nextFrontierIds.has(tid) || initialPlan.routeIds.has(tid)))
    })
    expect(rushOnShortestRoute.length).toBe(12)

    // Now simulate focusClub capturing Valhalla via siege -> directive must automatically deactivate and restore normal AI!
    engine.aiEnabled = false
    const valhalla = engine.buildings[engine.valhallaId]
    valhalla.ownerClubId = null
    valhalla.hp = 1
    const capturer = clubUnits[0]
    capturer.currentBuildingId = valhalla.id
    capturer.status = 'idle'
    capturer.targetBuildingId = null
    capturer.siegeTimer = 0

    // Step enough ticks for 1 siege strike (3s = 15 ticks)
    engine.stepTicks(20)

    expect(valhalla.ownerClubId).toBe(focusClubId)
    expect(engine.isValhallaShortestRouteActive(focusClubId)).toBe(false)
    expect(
      engine.events.some(
        (ev) => ev.kind === 'valhalla' && ev.message.includes('已自動解除並回復正常作戰'),
      ),
    ).toBe(true)

    // Re-enabling while Valhalla is already owned must be rejected cleanly
    const retryRes = engine.dispatchCommand({
      type: 'SET_VALHALLA_SHORTEST_ROUTE',
      clubId: focusClubId,
      enabled: true,
    })
    expect(retryRes.ok).toBe(false)
  })

  it('executes CEDE_BUILDING_TO_ALLY (all own units evacuate, ownership/HP intact, adjacent Ally sieges to capture) and exposes Club Hall relation tags', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 777, 8)
    const rules = createDefaultRules()

    const myClubId = clubs[0].id
    const allyClubId = clubs[1].id
    const hostileClubId = clubs[2].id
    const neutralClubId = clubs[3].id
    const controlledId = clubs[0].members[0].id

    const engine = new SimulationEngine(clubs, tiles, rules, {
      controlledUnitId: controlledId,
      aiEnabled: false,
      diplomacy: {
        focusClubId: myClubId,
        relations: {
          [allyClubId]: 'ally',
          [hostileClubId]: 'hostile',
          [neutralClubId]: 'neutral',
        },
      },
    })

    // 1. Verify Club Hall top relation tags ([本社團] / [盟友] / [中立] / [敵對]) in render snapshot
    const snap = engine.getRenderSnapshot(controlledId)
    expect(snap.buildings[engine.clubs[myClubId].homeHallId].hallRelationToFocus).toBe('self')
    expect(snap.buildings[engine.clubs[allyClubId].homeHallId].hallRelationToFocus).toBe('ally')
    expect(snap.buildings[engine.clubs[hostileClubId].homeHallId].hallRelationToFocus).toBe('hostile')
    expect(snap.buildings[engine.clubs[neutralClubId].homeHallId].hallRelationToFocus).toBe('neutral')

    // 2. Give allyClub an adjacent dorm & myClub an adjacent border building next to it
    const allyHallId = engine.clubs[allyClubId].homeHallId
    const allyDormId = engine.graph.neighborsById[allyHallId][0]
    engine.buildings[allyDormId].ownerClubId = allyClubId
    engine.clubs[allyClubId].ownedBuildingIds.add(allyDormId)

    const myBorderId = engine.graph.neighborsById[allyDormId].find((id) => id !== allyHallId)!
    const myBorder = engine.buildings[myBorderId]
    claimConnectedRoute(engine, myClubId, myBorderId, new Set([allyDormId]))

    // Cannot cede our own Club Hall
    expect(engine.getAdjacentAllyClubsForCede(myClubId, engine.clubs[myClubId].homeHallId)).toHaveLength(0)

    // Adjacent Ally is eligible to receive myBorderId
    const eligible = engine.getAdjacentAllyClubsForCede(myClubId, myBorderId)
    expect(eligible.map((c) => c.id)).toContain(allyClubId)

    // Station ALL myClub units (including controlled unit!) inside myBorderId
    const myUnits = Object.values(engine.units).filter((u) => u.clubId === myClubId)
    for (const u of myUnits) {
      u.currentBuildingId = myBorderId
      u.status = 'idle'
      u.targetBuildingId = null
    }
    const allyUnits = Object.values(engine.units).filter((u) => u.clubId === allyClubId)
    for (const au of allyUnits) {
      au.currentBuildingId = allyDormId
      au.status = 'idle'
      au.targetBuildingId = null
    }

    const hpBeforeCede = myBorder.hp
    const cedeRes = engine.dispatchCommand({
      type: 'CEDE_BUILDING_TO_ALLY',
      ownerClubId: myClubId,
      buildingId: myBorderId,
      targetAllyClubId: allyClubId,
    })
    expect(cedeRes.ok).toBe(true)

    // Ownership and HP MUST stay unchanged!
    expect(myBorder.ownerClubId).toBe(myClubId)
    expect(myBorder.hp).toBe(hpBeforeCede)

    // ALL our club members (including controlled unit!) must immediately evacuate myBorderId!
    for (const u of myUnits) {
      expect(u.status).toBe('moving')
      expect(u.targetBuildingId).not.toBe(myBorderId)
    }

    // Adjacent Ally must immediately dispatch troops to attack myBorderId!
    const marchingAllies = allyUnits.filter(
      (au) => au.status === 'moving' && au.targetBuildingId === myBorderId,
    )
    expect(marchingAllies.length).toBeGreaterThanOrEqual(1)

    // Ally troops must normally siege myBorderId down to 0 HP to capture ownership!
    const allySieger = allyUnits[0]
    allySieger.currentBuildingId = myBorderId
    allySieger.status = 'idle'
    allySieger.targetBuildingId = null
    allySieger.siegeTimer = 0
    myBorder.hp = 2
    engine.stepTicks(16)
    if (myBorder.ownerClubId === myClubId) {
      expect(myBorder.hp).toBeLessThan(2)
      engine.stepTicks(20)
    }
    expect(myBorder.ownerClubId).toBe(allyClubId)
    expect(myBorder.hp).toBe(myBorder.maxHp)
    expect(engine.getYieldedBuildingOrder(myBorderId)).toBeNull()
  })

  it('executes precision & 75% concentrated attack/defense orders with role caps, shortest-route advance to enemy Club Hall, superseding, and Home Hall attack alerts', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 20)
    const rules = createDefaultRules()

    const myClubId = clubs[0].id
    const allyClubId = clubs[1].id
    const hostileClubId = clubs[2].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: myClubId,
        relations: {
          [allyClubId]: 'ally',
          [hostileClubId]: 'hostile',
        },
      },
    })

    const myHallId = engine.clubs[myClubId].homeHallId
    const allyHallId = engine.clubs[allyClubId].homeHallId
    const hostileHallId = engine.clubs[hostileClubId].homeHallId

    // Cannot issue attack orders on Ally Club Hall, CAN issue on Hostile Club Hall
    expect(engine.canIssueAttackOrder(myClubId, allyHallId)).toBe(false)
    expect(engine.canIssueAttackOrder(myClubId, hostileHallId)).toBe(true)
    expect(engine.canIssueDefenseOrder(myClubId, myHallId)).toBe(true)

    // Compute shortest route from our Club Hall to distant Hostile Club Hall (no direct road!)
    const routePlan = engine.computeShortestRoutePlanToTarget(myClubId, hostileHallId)
    expect(routePlan.remainingHops).toBeGreaterThanOrEqual(2)
    expect(routePlan.nextFrontierIds.size).toBeGreaterThanOrEqual(1)

    // 1. Precision single-role attack orders + caps (2 hunters, 2 breakers, 1 bulwark, members)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'hunter',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'hunter',
      }).ok,
    ).toBe(true)
    // 3rd hunter MUST fail (cap 2)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'hunter',
      }).ok,
    ).toBe(false)

    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'breaker',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'breaker',
      }).ok,
    ).toBe(true)
    // 3rd breaker MUST fail (cap 2)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'breaker',
      }).ok,
    ).toBe(false)

    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'bulwark',
      }).ok,
    ).toBe(true)
    // 2nd bulwark MUST fail (cap 1)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'bulwark',
      }).ok,
    ).toBe(false)

    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: myClubId,
        buildingId: hostileHallId,
        kind: 'attack',
        role: 'member',
      }).ok,
    ).toBe(true)

    const atkSummary = engine.getBuildingTacticalOrderSummary(myClubId, hostileHallId, 'attack')
    expect(atkSummary.hunterAssigned).toBe(2)
    expect(atkSummary.breakerAssigned).toBe(2)
    expect(atkSummary.bulwarkAssigned).toBe(1)
    expect(atkSummary.memberAssigned).toBe(1)
    expect(atkSummary.totalAssigned).toBe(6)

    // All 6 assigned units must automatically march along the shortest building route toward hostileHallId!
    const myUnits = Object.values(engine.units).filter((u) => u.clubId === myClubId)
    const assignedMovingAlongRoute = myUnits.filter(
      (u) =>
        engine.unitTacticalOrders.has(u.id) &&
        u.status === 'moving' &&
        u.targetBuildingId &&
        routePlan.nextFrontierIds.has(u.targetBuildingId),
    )
    expect(assignedMovingAlongRoute).toHaveLength(6)

    // 2. Concentrated Attack (75% AI = 15 of 20, including BOTH hunters & BOTH breakers) supersedes prior Valhalla rush!
    engine.valhallaShortestRouteOrderClubIds.add(myClubId)
    const concAtkRes = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: hostileHallId,
      kind: 'attack',
      role: 'concentrated',
    })
    expect(concAtkRes.ok).toBe(true)
    expect(engine.isValhallaShortestRouteActive(myClubId)).toBe(false)

    const concAtkSummary = engine.getBuildingTacticalOrderSummary(myClubId, hostileHallId, 'attack')
    expect(concAtkSummary.concentratedActive).toBe(true)
    expect(concAtkSummary.totalAssigned).toBeGreaterThanOrEqual(15)
    expect(concAtkSummary.hunterAssigned).toBe(2) // includes BOTH hunters
    expect(concAtkSummary.breakerAssigned).toBe(2) // includes BOTH breakers

    // 3. Concentrated Defense on our Club Hall preserves the 5 Hunter/Breaker/Bulwark orders while returning remaining eligible AI home!
    const adjDormId = engine.graph.neighborsById[myHallId][0]
    engine.buildings[adjDormId].ownerClubId = myClubId
    engine.clubs[myClubId].ownedBuildingIds.add(adjDormId)
    for (const u of myUnits) {
      u.currentBuildingId = adjDormId
      u.status = 'idle'
      u.targetBuildingId = null
    }

    const concDefRes = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: myHallId,
      kind: 'defense',
      role: 'concentrated',
    })
    expect(concDefRes.ok).toBe(true)
    // Preserved 5 role-assigned units (2 hunters, 2 breakers, 1 bulwark) remain on hostileHallId!
    expect(engine.getBuildingTacticalOrderSummary(myClubId, hostileHallId, 'attack').totalAssigned).toBe(5)

    const concDefSummary = engine.getBuildingTacticalOrderSummary(myClubId, myHallId, 'defense')
    expect(concDefSummary.concentratedActive).toBe(true)
    expect(concDefSummary.totalAssigned).toBe(15)

    const returningHome = myUnits.filter(
      (u) => u.status === 'moving' && u.targetBuildingId === myHallId,
    )
    expect(returningHome).toHaveLength(15)

    // 4. Home Club Hall Under-Attack Alert!
    expect(engine.getFocusHallAlert()).toBeNull()
    expect(engine.getRenderSnapshot().homeHallAlert).toBeNull()

    const enemyUnit = Object.values(engine.units).find((u) => u.clubId === hostileClubId)!
    enemyUnit.currentBuildingId = myHallId
    enemyUnit.status = 'idle'
    engine.stepTicks(1)

    const alert = engine.getFocusHallAlert()
    expect(alert).not.toBeNull()
    expect(alert?.hallId).toBe(myHallId)
    expect(alert?.presentEnemyCount).toBe(1)
    expect(alert?.attackers[0]?.clubId).toBe(hostileClubId)

    const snapWithAlert = engine.getRenderSnapshot()
    expect(snapWithAlert.homeHallAlert?.hallId).toBe(myHallId)
    expect(snapWithAlert.buildings[myHallId].isFocusHallUnderAttack).toBe(true)
    expect(
      engine.events.some(
        (ev) => ev.buildingId === myHallId && ev.message.includes('警示！我方社團大廳'),
      ),
    ).toBe(true)
  })

  it('requires every intermediate building & plain from Club Spawn to target to be owned by our club and displays exact error when cut off', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 12)
    const rules = createDefaultRules()

    const myClubId = clubs[0].id
    const hostileClubId = clubs[1].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: myClubId,
        relations: { [hostileClubId]: 'hostile' },
      },
    })

    const myHallId = engine.clubs[myClubId].homeHallId
    const myUnits = Object.values(engine.units).filter((u) => u.clubId === myClubId)

    // Pick a 3-hop chain from myHall: myHall -> bridge -> outpost -> enemyTarget (where bridge is NOT directly adjacent to enemyTarget)
    const bridgeId = engine.graph.neighborsById[myHallId][0]
    const hallNbs = new Set(engine.graph.neighborsById[myHallId])
    const outpostId = engine.graph.neighborsById[bridgeId].find(
      (id) => id !== myHallId && !hallNbs.has(id) && engine.buildings[id]?.type !== 'club_hall',
    )!
    const bridgeNbs = new Set(engine.graph.neighborsById[bridgeId])
    const enemyTargetId = engine.graph.neighborsById[outpostId].find(
      (id) =>
        id !== bridgeId &&
        id !== myHallId &&
        !hallNbs.has(id) &&
        !bridgeNbs.has(id) &&
        engine.buildings[id]?.type !== 'club_hall',
    )!

    // Give enemyTarget to hostileClub, and connect myHall -> bridge -> outpost for myClub
    engine.buildings[enemyTargetId].ownerClubId = hostileClubId
    engine.clubs[hostileClubId].ownedBuildingIds.add(enemyTargetId)

    for (const id of [bridgeId, outpostId]) {
      engine.buildings[id].ownerClubId = myClubId
      engine.clubs[myClubId].ownedBuildingIds.add(id)
    }

    // 1. With unbroken own-territory road (myHall -> bridge -> outpost -> enemyTarget), attack succeeds!
    expect(engine.hasConnectedOwnRouteFromSpawnToTarget(myClubId, enemyTargetId)).toBe(true)
    expect(engine.isAttackRouteBlocked(myClubId, enemyTargetId)).toBe(false)

    const validPath = engine.getCachedPath(myHallId, enemyTargetId, myClubId)
    expect(validPath).not.toBeNull()
    // Verify EVERY intermediate building tile along validPath is owned by myClub!
    for (let i = 1; i < validPath!.path.length - 1; i++) {
      const step = validPath!.path[i]
      const tile = engine.tileLookup.get(`${step.q},${step.r}`)
      if (tile?.building) {
        expect(engine.buildings[tile.building.id].ownerClubId).toBe(myClubId)
      }
    }

    const okOrder = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: enemyTargetId,
      kind: 'attack',
      role: 'hunter',
    })
    expect(okOrder.ok).toBe(true)

    // 2. Hostile club cuts off the road by capturing `bridgeId`!
    engine.clubs[myClubId].ownedBuildingIds.delete(bridgeId)
    engine.buildings[bridgeId].ownerClubId = hostileClubId
    engine.clubs[hostileClubId].ownedBuildingIds.add(bridgeId)

    // Reset a test unit at myHall
    const u = myUnits[0]
    u.currentBuildingId = myHallId
    u.status = 'idle'
    u.targetBuildingId = null

    // Route from spawn to enemyTarget is now CUT OFF!
    expect(engine.hasConnectedOwnRouteFromSpawnToTarget(myClubId, enemyTargetId)).toBe(false)
    expect(engine.isAttackRouteBlocked(myClubId, enemyTargetId)).toBe(true)
    expect(engine.getCachedPath(myHallId, outpostId, myClubId)).toBeNull()
    expect(engine.getCachedPath(myHallId, enemyTargetId, myClubId)).toBeNull()

    const summaryBlocked = engine.getBuildingTacticalOrderSummary(myClubId, enemyTargetId, 'attack')
    expect(summaryBlocked.attackRouteBlocked).toBe(true)

    // Manual MOVE_UNIT attack MUST fail with exact error message
    const moveRes = engine.dispatchCommand({
      type: 'MOVE_UNIT',
      unitId: u.id,
      targetBuildingId: enemyTargetId,
    })
    expect(moveRes.ok).toBe(false)
    expect(moveRes.reason).toBe(NO_OWNED_ROUTE_ERROR)
    expect(moveRes.reason).toBe('沒有路線到達此建築物, 請先佔領其中路線的建築物')

    // Tactical attack commands ([1位獵影進攻] & [集中進攻]) MUST fail with exact error message
    const hunterRes = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: enemyTargetId,
      kind: 'attack',
      role: 'hunter',
    })
    expect(hunterRes.ok).toBe(false)
    expect(hunterRes.reason).toBe('沒有路線到達此建築物, 請先佔領其中路線的建築物')

    const concRes = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: enemyTargetId,
      kind: 'attack',
      role: 'concentrated',
    })
    expect(concRes.ok).toBe(false)
    expect(concRes.reason).toBe('沒有路線到達此建築物, 請先佔領其中路線的建築物')

    // 3. Attacking `bridgeId` (the enemy building cutting the road right next to myHall) STILL succeeds!
    const bridgeAtkRes = engine.dispatchCommand({
      type: 'ISSUE_TACTICAL_ORDER',
      clubId: myClubId,
      buildingId: bridgeId,
      kind: 'attack',
      role: 'concentrated',
    })
    expect(bridgeAtkRes.ok).toBe(true)
  })

  it('enforces exact 4x4 diplomacy attack matrix (Ally/Hostile/Neutral/Self) and fixes (5, -17) North Zone hills below 北區社團大廳2', () => {
    // 1. Verify (5, -17) directly below 北區社團大廳2 (5, -18) is now North Zone hills
    const tiles = createDefaultMapTiles()
    const hillTile = tiles.find((t) => t.q === 5 && t.r === -17)
    expect(hillTile).toBeDefined()
    expect(hillTile?.terrain).toBe('forest')
    expect(hillTile?.region).toBe('north')
    expect(hillTile?.obstacleStyle).toBe('hills')
    expect(hillTile?.building).toBeUndefined()

    // 2. Verify exact 4x4 diplomacy attack matrix:
    // 本社團 -> 中立、敵對 (not 盟友)
    // 盟友   -> 敵對、中立 (not 本社團, not 盟友)
    // 敵對   -> 本社團、盟友、中立 (not 敵對)
    // 中立   -> 本社團、盟友、中立、敵對
    const clubs = generateClubsPreset('balanced', 909, 8)
    const rules = createDefaultRules()
    const selfId = clubs[0].id
    const ally1Id = clubs[1].id
    const ally2Id = clubs[2].id
    const hostile1Id = clubs[3].id
    const hostile2Id = clubs[4].id
    const neutral1Id = clubs[5].id
    const neutral2Id = clubs[6].id

    const diplomacy = {
      focusClubId: selfId,
      relations: {
        [ally1Id]: 'ally' as const,
        [ally2Id]: 'ally' as const,
        [hostile1Id]: 'hostile' as const,
        [hostile2Id]: 'hostile' as const,
        [neutral1Id]: 'neutral' as const,
        [neutral2Id]: 'neutral' as const,
      },
    }

    // 本社團
    expect(canClubAttackClub(selfId, ally1Id, diplomacy)).toBe(false)
    expect(canClubAttackClub(selfId, neutral1Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(selfId, hostile1Id, diplomacy)).toBe(true)

    // 盟友
    expect(canClubAttackClub(ally1Id, selfId, diplomacy)).toBe(false)
    expect(canClubAttackClub(ally1Id, ally2Id, diplomacy)).toBe(false)
    expect(canClubAttackClub(ally1Id, neutral1Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(ally1Id, hostile1Id, diplomacy)).toBe(true)

    // 敵對 (mutually non-aggressive with other 敵對; attacks 本社團, 盟友, 中立!)
    expect(canClubAttackClub(hostile1Id, selfId, diplomacy)).toBe(true)
    expect(canClubAttackClub(hostile1Id, ally1Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(hostile1Id, neutral1Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(hostile1Id, hostile2Id, diplomacy)).toBe(false)

    // 中立 (attacks everyone!)
    expect(canClubAttackClub(neutral1Id, selfId, diplomacy)).toBe(true)
    expect(canClubAttackClub(neutral1Id, ally1Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(neutral1Id, neutral2Id, diplomacy)).toBe(true)
    expect(canClubAttackClub(neutral1Id, hostile1Id, diplomacy)).toBe(true)

    // 3. Engine runtime verification:
    // (a) 北區社團大廳2 connects cleanly to 北區宿舍8 & 北區宿舍10 without crossing (5, -17)
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    expect(engine.graph.neighborsById['b_5_-18']).toContain('b_4_-15')
    expect(engine.graph.neighborsById['b_5_-18']).toContain('b_6_-16')
    const hallToDorm8 = engine.getCachedPath('b_5_-18', 'b_4_-15')!
    expect(hallToDorm8.path.some((p) => p.q === 5 && p.r === -17)).toBe(false)

    // (b) Two Hostile clubs do NOT PvP or siege each other's buildings!
    const h2Hall = engine.clubs[hostile2Id].homeHallId
    const h2Dorm = engine.graph.neighborsById[h2Hall][0]
    engine.buildings[h2Dorm].ownerClubId = hostile2Id
    engine.clubs[hostile2Id].ownedBuildingIds.add(h2Dorm)
    const h1Unit = Object.values(engine.units).find((u) => u.clubId === hostile1Id)!
    const h2Unit = Object.values(engine.units).find((u) => u.clubId === hostile2Id)!
    h1Unit.currentBuildingId = h2Dorm
    h1Unit.status = 'idle'
    h2Unit.currentBuildingId = h2Dorm
    h2Unit.status = 'idle'
    engine.stepTicks(10)
    expect(Object.keys(engine.duels)).toHaveLength(0)
    expect(engine.buildings[h2Dorm].hp).toBe(engine.buildings[h2Dorm].maxHp)

    // (c) Ally AI actively marches to attack an adjacent Neutral-owned building!
    const a1Hall = engine.clubs[ally1Id].homeHallId
    const adjDormForAlly = engine.graph.neighborsById[a1Hall][0]
    engine.buildings[adjDormForAlly].ownerClubId = neutral1Id
    engine.clubs[neutral1Id].ownedBuildingIds.add(adjDormForAlly)
    engine.aiEnabled = true
    engine.stepTicks(15)
    const allyUnitsAttackingNeutral = Object.values(engine.units).filter(
      (u) =>
        u.clubId === ally1Id &&
        (u.targetBuildingId === adjDormForAlly || u.currentBuildingId === adjDormForAlly),
    )
    expect(allyUnitsAttackingNeutral.length).toBeGreaterThanOrEqual(1)
  })

  it('computes lowest-total-HP Valhalla route (min_hp), switches cleanly with min_buildings, guides 75% AI, and auto-resets on capture', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 777, 16)
    const rules = createDefaultRules()
    const focusClubId = clubs[0].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: { focusClubId, relations: {} },
    })

    // Initially inactive
    expect(engine.getValhallaRouteMode(focusClubId)).toBeNull()
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_buildings')).toBe(false)
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_hp')).toBe(false)

    // Compare min_buildings vs min_hp plans for every club on the real map:
    // min_hp total HP must always be <= min_buildings route HP, and strictly lower when a lower-HP detour exists!
    const homeHallId = engine.clubs[focusClubId].homeHallId
    const minBuildingPlan = engine.computeShortestValhallaRoutePlan(focusClubId)
    const minHpPlan = engine.computeLowestHpValhallaRoutePlan(focusClubId)
    expect(minBuildingPlan.remainingHops).toBeGreaterThanOrEqual(2)
    expect(minHpPlan.remainingHops).toBeGreaterThanOrEqual(2)
    expect(minHpPlan.totalRemainingHp).toBeGreaterThan(180)
    expect(minHpPlan.nextFrontierIds.size).toBeGreaterThanOrEqual(1)

    // Force a clear contrast between the two front neighbors of homeHallId:
    // Make one neighbor a high-HP wall (999 HP) and ensure min_hp strictly avoids it!
    const hallNeighbors = engine.graph.neighborsById[homeHallId] ?? []
    expect(hallNeighbors.length).toBeGreaterThanOrEqual(2)
    const heavyNeighbor = hallNeighbors[0]
    engine.buildings[heavyNeighbor].hp = 999
    engine.buildings[heavyNeighbor].maxHp = 999
    const avoidedPlan = engine.computeLowestHpValhallaRoutePlan(focusClubId)
    expect(avoidedPlan.nextFrontierIds.has(heavyNeighbor)).toBe(false)
    expect(avoidedPlan.nextFrontierIds.size).toBeGreaterThanOrEqual(1)

    // Activate 'min_buildings' first, then switch directly to 'min_hp' (mutually exclusive)
    const resMinB = engine.dispatchCommand({
      type: 'SET_VALHALLA_SHORTEST_ROUTE',
      clubId: focusClubId,
      enabled: true,
      mode: 'min_buildings',
    })
    expect(resMinB.ok).toBe(true)
    expect(engine.getValhallaRouteMode(focusClubId)).toBe('min_buildings')
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_buildings')).toBe(true)
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_hp')).toBe(false)

    const resMinHp = engine.dispatchCommand({
      type: 'SET_VALHALLA_SHORTEST_ROUTE',
      clubId: focusClubId,
      enabled: true,
      mode: 'min_hp',
    })
    expect(resMinHp.ok).toBe(true)
    expect(engine.getValhallaRouteMode(focusClubId)).toBe('min_hp')
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_hp')).toBe(true)
    expect(engine.isValhallaShortestRouteActive(focusClubId, 'min_buildings')).toBe(false)

    // Enable AI and step: 75% AI units (rank % 4 !== 0) march onto min_hp frontier (NOT heavyNeighbor!)
    engine.aiEnabled = true
    engine.stepTicks(15)
    const rushingUnits = Object.values(engine.units).filter(
      (u) => u.clubId === focusClubId && u.rankInClub % 4 !== 0 && u.targetBuildingId !== null,
    )
    expect(rushingUnits.length).toBeGreaterThanOrEqual(6)
    expect(rushingUnits.every((u) => avoidedPlan.nextFrontierIds.has(u.targetBuildingId!))).toBe(
      true,
    )
    expect(rushingUnits.some((u) => u.targetBuildingId === heavyNeighbor)).toBe(false)

    // Capturing Valhalla automatically resets min_hp directive back to null
    engine.aiEnabled = false
    const valhalla = engine.buildings[engine.valhallaId]
    valhalla.hp = 1
    const aceUnit = Object.values(engine.units).find((u) => u.clubId === focusClubId)!
    aceUnit.currentBuildingId = engine.valhallaId
    aceUnit.targetBuildingId = null
    aceUnit.status = 'idle'
    aceUnit.siegeTimer = 0
    engine.stepTicks(25)

    expect(valhalla.ownerClubId).toBe(focusClubId)
    expect(engine.getValhallaRouteMode(focusClubId)).toBeNull()
    expect(engine.isValhallaShortestRouteActive(focusClubId)).toBe(false)

    // Verify exact Simplified Chinese localization of both renamed button titles
    expect(localizeText('以建築物總血量最低的路線進攻英靈殿', 'zh-CN')).toBe(
      '以建筑物总血量最低的路线进攻英灵殿',
    )
    expect(localizeText('以建築物總量最少的路線進攻英靈殿', 'zh-CN')).toBe(
      '以建筑物总量最少的路线进攻英灵殿',
    )
  })

  it('retreats Ally AI from Focus/Ally buildings, triggers MANUAL_RESPAWN when cut off or boxed in by Allies, and breaks out toward spawn without PvP vs Allies when 0 serums & 0 free respawns remain', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 20261223, 12)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const ally1Id = clubs[1].id
    const ally2Id = clubs[2].id

    const diplomacy = {
      focusClubId: focusId,
      relations: {
        [ally1Id]: 'ally' as const,
        [ally2Id]: 'ally' as const,
      },
    }

    // --- Scenario 1: Ally AI inside Focus Club or another Ally's building retreats to its own owned building ---
    const engine1 = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const a1Hall = engine1.clubs[ally1Id].homeHallId
    const a1OwnedDorm = engine1.graph.neighborsById[a1Hall][0]
    engine1.buildings[a1OwnedDorm].ownerClubId = ally1Id
    engine1.clubs[ally1Id].ownedBuildingIds.add(a1OwnedDorm)

    const focusBuildingNextToA1 = engine1.graph.neighborsById[a1OwnedDorm].find(
      (id) => id !== a1Hall && engine1.buildings[id].type !== 'club_hall',
    )!
    engine1.buildings[focusBuildingNextToA1].ownerClubId = focusId
    engine1.clubs[focusId].ownedBuildingIds.add(focusBuildingNextToA1)

    const ally2BuildingNextToA1 = engine1.graph.neighborsById[a1Hall].find(
      (id) => id !== a1OwnedDorm && id !== focusBuildingNextToA1,
    )!
    engine1.buildings[ally2BuildingNextToA1].ownerClubId = ally2Id
    engine1.clubs[ally2Id].ownedBuildingIds.add(ally2BuildingNextToA1)

    const a1Units = Object.values(engine1.units).filter((u) => u.clubId === ally1Id)
    const uInFocus = a1Units[0]
    const uInAlly2 = a1Units[1]
    uInFocus.currentBuildingId = focusBuildingNextToA1
    uInFocus.lastOwnedBuildingId = a1OwnedDorm
    uInFocus.status = 'idle'
    uInAlly2.currentBuildingId = ally2BuildingNextToA1
    uInAlly2.lastOwnedBuildingId = a1Hall
    uInAlly2.status = 'idle'

    engine1.aiEnabled = true
    engine1.stepTicks(12)
    // Both Ally units must retreat to Ally1's own owned buildings!
    const destFocus = uInFocus.targetBuildingId ?? uInFocus.currentBuildingId
    const destAlly2 = uInAlly2.targetBuildingId ?? uInAlly2.currentBuildingId
    expect(engine1.clubs[ally1Id].ownedBuildingIds.has(destFocus)).toBe(true)
    expect(engine1.clubs[ally1Id].ownedBuildingIds.has(destAlly2)).toBe(true)
    expect(engine1.buildings[focusBuildingNextToA1].hp).toBe(
      engine1.buildings[focusBuildingNextToA1].maxHp,
    )

    // --- Scenario 2: Ally AI inside Focus/Ally building with no road to own buildings:
    //     stamina < 40 & revives left -> [重生]; stamina >= 40 -> ignores rules & sieges toward spawn ---
    const engine2 = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const a1Hall2 = engine2.clubs[ally1Id].homeHallId
    const farFocusBuilding = engine2.buildingOrder.find((bId) => {
      const b = engine2.buildings[bId]
      if (b.type === 'club_hall' || bId === a1Hall2) return false
      return !(engine2.graph.neighborsById[bId] ?? []).includes(a1Hall2)
    })!
    engine2.buildings[farFocusBuilding].ownerClubId = focusId
    engine2.clubs[focusId].ownedBuildingIds.add(farFocusBuilding)

    const strandedUnit = Object.values(engine2.units).find(
      (u) => u.clubId === ally1Id && u.rankInClub >= 7,
    )!
    strandedUnit.currentBuildingId = farFocusBuilding
    strandedUnit.status = 'idle'
    strandedUnit.stamina = 35 // < 40 stamina with free respawns left -> uses [重生]!
    strandedUnit.serums = 0
    strandedUnit.freeRespawnsUsed = 0

    // Second Ally unit in same cut-off Ally building with stamina 55 (>= 40) -> ignores rules & sieges!
    const highStamStranded = Object.values(engine2.units).find(
      (u) => u.clubId === ally1Id && u.rankInClub >= 8 && u.id !== strandedUnit.id,
    )!
    highStamStranded.currentBuildingId = farFocusBuilding
    highStamStranded.status = 'idle'
    highStamStranded.stamina = 55
    highStamStranded.serums = 0
    highStamStranded.freeRespawnsUsed = 0

    engine2.aiEnabled = true
    engine2.stepTicks(15)
    expect(strandedUnit.status).toBe('dead')
    expect(strandedUnit.respawnRemainingSeconds).toBeGreaterThan(0)
    // High-stamina (>=40) stranded Ally ignores non-aggression and damages the Ally building toward spawn!
    expect(highStamStranded.status).not.toBe('dead')
    expect(engine2.buildings[farFocusBuilding].hp).toBeLessThan(
      engine2.buildings[farFocusBuilding].maxHp,
    )
    // Advance through 45s free respawn countdown -> revives cleanly at Ally1's Club Hall!
    engine2.aiEnabled = false
    engine2.stepTicks(230)
    expect(strandedUnit.status).toBe('idle')
    expect(strandedUnit.currentBuildingId).toBe(a1Hall2)
    expect(strandedUnit.freeRespawnsUsed).toBe(1)

    // --- Scenario 3: Road cut off AND 0 serums & 0 free respawns -> Breakout toward homeHall without PvP vs Allies ---
    const engine3 = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const a1Hall3 = engine3.clubs[ally1Id].homeHallId
    const bridgeId = engine3.graph.neighborsById[a1Hall3].find(
      (id) => engine3.buildings[id].type !== 'club_hall',
    )!
    const isolatedOwnId = engine3.graph.neighborsById[bridgeId].find(
      (id) =>
        id !== a1Hall3 &&
        engine3.buildings[id].type !== 'club_hall' &&
        !(engine3.graph.neighborsById[id] ?? []).includes(a1Hall3),
    )!

    // Ally1 owns isolatedOwnId, Focus Club owns bridgeId (severing isolatedOwnId from a1Hall3!)
    engine3.buildings[isolatedOwnId].ownerClubId = ally1Id
    engine3.clubs[ally1Id].ownedBuildingIds.add(isolatedOwnId)
    engine3.buildings[bridgeId].ownerClubId = focusId
    engine3.clubs[focusId].ownedBuildingIds.add(bridgeId)
    engine3.buildings[bridgeId].hp = 4 // Low HP so breakout capture finishes rapidly in test

    // Put a Focus Club defender inside bridgeId to verify Ally breakout NEVER attacks Focus Club AI players!
    const focusGarrison = Object.values(engine3.units).find((u) => u.clubId === focusId)!
    focusGarrison.currentBuildingId = bridgeId
    focusGarrison.status = 'idle'

    const breakoutUnit = Object.values(engine3.units).find((u) => u.clubId === ally1Id)!
    breakoutUnit.currentBuildingId = isolatedOwnId
    breakoutUnit.status = 'idle'
    breakoutUnit.serums = 0
    breakoutUnit.freeRespawnsUsed = rules.freeRespawnLimit // 0 free respawns & 0 serums!

    expect(engine3.isUnitInHomeBreakoutMode(breakoutUnit)).toBe(true)

    // Step AI -> breakoutUnit marches into bridgeId (Focus Club's building)
    engine3.aiEnabled = true
    engine3.stepTicks(12)
    expect(
      breakoutUnit.targetBuildingId === bridgeId || breakoutUnit.currentBuildingId === bridgeId,
    ).toBe(true)

    // Teleport arrival at bridgeId and run combat ticks with Focus garrison still present!
    engine3.aiEnabled = false
    breakoutUnit.currentBuildingId = bridgeId
    breakoutUnit.targetBuildingId = null
    breakoutUnit.status = 'idle'
    breakoutUnit.siegeTimer = 0
    focusGarrison.currentBuildingId = bridgeId
    focusGarrison.status = 'idle'

    engine3.stepTicks(80) // 16s: plenty to deal 4 siege damage
    // Must NEVER initiate PvP against Focus Club AI player!
    expect(Object.keys(engine3.duels)).toHaveLength(0)
    expect(focusGarrison.deaths).toBe(0)
    // Must have broken through & captured bridgeId, reconnecting to a1Hall3!
    expect(engine3.buildings[bridgeId].ownerClubId).toBe(ally1Id)
    // Once reconnected to homeHall, breakout mode immediately deactivates!
    expect(engine3.isUnitInHomeBreakoutMode(breakoutUnit)).toBe(false)

    // --- Scenario 4: Ally AI boxed in / stuck by Allied buildings -> ALWAYS uses [重生] ---
    const engine4 = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const a1Hall4 = engine4.clubs[ally1Id].homeHallId
    const boxedDorm = engine4.graph.neighborsById[a1Hall4][0]
    engine4.buildings[boxedDorm].ownerClubId = ally1Id
    engine4.clubs[ally1Id].ownedBuildingIds.add(boxedDorm)
    // Surround BOTH boxedDorm AND a1Hall4 with Allied (Focus/Ally2) buildings so Ally1 has zero attackable targets!
    for (const nb of engine4.graph.neighborsById[boxedDorm] ?? []) {
      if (nb !== a1Hall4) {
        engine4.buildings[nb].ownerClubId = focusId
        engine4.clubs[focusId].ownedBuildingIds.add(nb)
      }
    }
    for (const nb of engine4.graph.neighborsById[a1Hall4] ?? []) {
      if (nb !== boxedDorm) {
        engine4.buildings[nb].ownerClubId = ally2Id
        engine4.clubs[ally2Id].ownedBuildingIds.add(nb)
      }
    }
    // Keep 1 unit at boxedDorm (below garrison cap, so only boxed-in stuck rule triggers) and pack rest at hall
    const a1Units4 = Object.values(engine4.units).filter((u) => u.clubId === ally1Id)
    const boxedUnit = a1Units4[a1Units4.length - 1]
    boxedUnit.currentBuildingId = boxedDorm
    boxedUnit.status = 'idle'
    boxedUnit.serums = 0
    boxedUnit.freeRespawnsUsed = 0
    for (const other of a1Units4.slice(0, -1)) {
      other.currentBuildingId = a1Hall4
      other.status = 'idle'
    }

    engine4.aiEnabled = true
    engine4.stepTicks(15)
    // Must NOT stay stuck at boxedDorm -> triggers [重生] (MANUAL_RESPAWN)!
    expect(boxedUnit.status).toBe('dead')
    expect(boxedUnit.respawnRemainingSeconds).toBeGreaterThan(0)
  })

  it('breaks out toward own Club Spawn for ALL cut-off AI clubs (unless manually defending or low-stamina <65 respawn) and retreats toward spawn when enemy power gap > 40%', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 20261224, 12)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const neutralId = clubs[3].id
    const hostileId = clubs[4].id
    const diplomacy = {
      focusClubId: focusId,
      relations: {
        [neutralId]: 'neutral' as const,
        [hostileId]: 'hostile' as const,
      },
    }

    // --- Part A: Universal Cut-Off Road Breakout (Neutral AI with full 100 stamina & plenty of revives) ---
    const engineA = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const nHall = engineA.clubs[neutralId].homeHallId
    const nBridge = engineA.graph.neighborsById[nHall].find(
      (id) => engineA.buildings[id].type !== 'club_hall',
    )!
    const nIsolated = engineA.graph.neighborsById[nBridge].find(
      (id) =>
        id !== nHall &&
        engineA.buildings[id].type !== 'club_hall' &&
        !(engineA.graph.neighborsById[id] ?? []).includes(nHall),
    )!

    engineA.buildings[nIsolated].ownerClubId = neutralId
    engineA.clubs[neutralId].ownedBuildingIds.add(nIsolated)
    engineA.buildings[nBridge].ownerClubId = hostileId
    engineA.clubs[hostileId].ownedBuildingIds.add(nBridge)
    engineA.buildings[nBridge].hp = 3

    const nUnits = Object.values(engineA.units).filter((u) => u.clubId === neutralId)
    const cutOffNeutralUnit = nUnits[0]
    cutOffNeutralUnit.currentBuildingId = nIsolated
    cutOffNeutralUnit.status = 'idle'
    cutOffNeutralUnit.stamina = 100
    cutOffNeutralUnit.serums = 10
    cutOffNeutralUnit.freeRespawnsUsed = 0

    // High-stamina cut-off Neutral AI MUST break out toward nHall (NOT sit stuck and NOT waste respawn)!
    expect(engineA.isUnitInHomeBreakoutMode(cutOffNeutralUnit)).toBe(true)
    engineA.aiEnabled = true
    engineA.stepTicks(12)
    expect(cutOffNeutralUnit.status).not.toBe('dead')
    expect(
      cutOffNeutralUnit.targetBuildingId === nBridge ||
        cutOffNeutralUnit.currentBuildingId === nBridge,
    ).toBe(true)

    // Finish capturing nBridge -> immediately reconnects to nHall and exits breakout mode!
    engineA.aiEnabled = false
    cutOffNeutralUnit.currentBuildingId = nBridge
    cutOffNeutralUnit.targetBuildingId = null
    cutOffNeutralUnit.status = 'idle'
    cutOffNeutralUnit.siegeTimer = 0
    engineA.stepTicks(60)
    expect(engineA.buildings[nBridge].ownerClubId).toBe(neutralId)
    expect(engineA.isUnitInHomeBreakoutMode(cutOffNeutralUnit)).toBe(false)

    // --- Part B: Minority low-stamina (<65) cut-off respawn vs Manual Defense Garrison Hold ---
    const engineB = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const fHall = engineB.clubs[focusId].homeHallId
    const fBridge = engineB.graph.neighborsById[fHall].find(
      (id) => engineB.buildings[id].type !== 'club_hall',
    )!
    const fIsolated = engineB.graph.neighborsById[fBridge].find(
      (id) =>
        id !== fHall &&
        engineB.buildings[id].type !== 'club_hall' &&
        !(engineB.graph.neighborsById[id] ?? []).includes(fHall),
    )!
    engineB.buildings[fIsolated].ownerClubId = focusId
    engineB.clubs[focusId].ownedBuildingIds.add(fIsolated)
    engineB.buildings[fBridge].ownerClubId = hostileId
    engineB.clubs[hostileId].ownedBuildingIds.add(fBridge)

    const fUnits = Object.values(engineB.units).filter((u) => u.clubId === focusId)
    const manualDefUnit = fUnits[0] // Rank 1 Hunter
    const lowStamCutOffUnit = fUnits[6] // Rank 7 Normal
    manualDefUnit.currentBuildingId = fIsolated
    manualDefUnit.status = 'idle'
    manualDefUnit.stamina = 100
    lowStamCutOffUnit.currentBuildingId = fIsolated
    lowStamCutOffUnit.status = 'idle'
    lowStamCutOffUnit.stamina = 55 // < 65 with revives remaining!
    lowStamCutOffUnit.serums = 0
    lowStamCutOffUnit.freeRespawnsUsed = 0

    // Assign manual defense order on fIsolated for manualDefUnit
    engineB.unitTacticalOrders.set(manualDefUnit.id, {
      kind: 'defense',
      targetBuildingId: fIsolated,
      roleBucket: 'hunter',
      concentrated: false,
    })

    // Manual defender MUST NOT enter breakout mode and stays holding fIsolated!
    expect(engineB.isUnitInHomeBreakoutMode(manualDefUnit)).toBe(false)
    engineB.aiEnabled = true
    engineB.stepTicks(12)
    expect(manualDefUnit.currentBuildingId).toBe(fIsolated)
    expect(manualDefUnit.status).not.toBe('dead')
    expect(manualDefUnit.targetBuildingId).toBeNull()
    // Low-stamina (<65) cut-off unit without manual defense uses [重生]!
    expect(lowStamCutOffUnit.status).toBe('dead')

    // --- Part C: >40% Effective Power Gap Retreat Toward Own Club Spawn (Open Road & Cut-Off Road) ---
    const engineC = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const cHall = engineC.clubs[neutralId].homeHallId
    const cStep1 = engineC.graph.neighborsById[cHall].find(
      (id) => engineC.buildings[id].type !== 'club_hall',
    )!
    const cStep2 = engineC.graph.neighborsById[cStep1].find(
      (id) =>
        id !== cHall &&
        engineC.buildings[id].type !== 'club_hall' &&
        !(engineC.graph.neighborsById[id] ?? []).includes(cHall),
    )!
    // Connect cHall -> cStep1 -> cStep2 for neutralId
    engineC.buildings[cStep1].ownerClubId = neutralId
    engineC.clubs[neutralId].ownedBuildingIds.add(cStep1)
    engineC.buildings[cStep2].ownerClubId = neutralId
    engineC.clubs[neutralId].ownedBuildingIds.add(cStep2)

    const weakAi = Object.values(engineC.units).find((u) => u.clubId === neutralId)!
    const titanEnemy = Object.values(engineC.units).find((u) => u.clubId === hostileId)!
    weakAi.basePower = 4000
    weakAi.stamina = 100
    weakAi.currentBuildingId = cStep2
    weakAi.lastOwnedBuildingId = cStep1
    weakAi.status = 'idle'

    // Titan enemy (12,000 vs 4,000 => 66.7% gap > 40%) is inbound to cStep2!
    titanEnemy.basePower = 12000
    titanEnemy.stamina = 100
    titanEnemy.status = 'moving'
    titanEnemy.targetBuildingId = cStep2
    titanEnemy.moveRemainingSeconds = 20
    titanEnemy.moveTotalSeconds = 20

    engineC.aiEnabled = true
    engineC.stepTicks(12)
    // Weak AI MUST retreat in the direction of cHall to previous own occupied building `cStep1`!
    const retreatDest = weakAi.targetBuildingId ?? weakAi.currentBuildingId
    expect(retreatDest).toBe(cStep1)

    // Sub-case C2: Same >40% power gap, but ALL roads back to cHall are cut off (cStep1 captured by hostile)!
    engineC.aiEnabled = false
    engineC.clubs[neutralId].ownedBuildingIds.delete(cStep1)
    engineC.buildings[cStep1].ownerClubId = hostileId
    engineC.clubs[hostileId].ownedBuildingIds.add(cStep1)
    weakAi.currentBuildingId = cStep2
    weakAi.targetBuildingId = null
    weakAi.status = 'idle'
    weakAi.stamina = 100
    titanEnemy.status = 'moving'
    titanEnemy.targetBuildingId = cStep2
    titanEnemy.moveRemainingSeconds = 20

    engineC.aiEnabled = true
    engineC.stepTicks(12)
    // With ALL roads cut off, weak AI breaks out toward cHall by attacking cStep1!
    const breakoutDest = weakAi.targetBuildingId ?? weakAi.currentBuildingId
    expect(breakoutDest).toBe(cStep1)
  })

  it('marks (-4,10) & (0,12) impassable and supports unclaimed attack + specific member attack/garrison orders', () => {
    const tiles = createDefaultMapTiles()
    const tileA = tiles.find((t) => t.q === -4 && t.r === 10)
    const tileB = tiles.find((t) => t.q === 0 && t.r === 12)
    expect(tileA).toMatchObject({ terrain: 'forest', region: 'south', obstacleStyle: 'crags' })
    expect(tileB).toMatchObject({ terrain: 'forest', region: 'south', obstacleStyle: 'crags' })

    const clubs = generateClubsPreset('tiered', 20260401, 40)
    const rules = createDefaultRules()
    const myClubId = clubs[0].id
    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: { focusClubId: myClubId, relations: {} },
    })

    const myHallId = engine.clubs[myClubId].homeHallId
    const adjUnclaimedId = (engine.graph.neighborsById[myHallId] ?? []).find(
      (id) => engine.buildings[id]?.ownerClubId === null,
    )
    expect(adjUnclaimedId).toBeDefined()

    // Unclaimed building adjacent to our building is attackable and not route-blocked
    expect(engine.canIssueAttackOrder(myClubId, adjUnclaimedId!)).toBe(true)
    expect(engine.isAttackRouteBlocked(myClubId, adjUnclaimedId!)).toBe(false)

    // Roster is sorted by basePower descending (all 40 members)
    const rosterBefore = engine.getClubMemberTacticalRoster(myClubId)
    expect(rosterBefore.length).toBe(40)
    for (let i = 1; i < rosterBefore.length; i++) {
      expect(rosterBefore[i - 1].basePower).toBeGreaterThanOrEqual(rosterBefore[i].basePower)
    }

    // Assign specific Hunter (#1) to attack unclaimed adjacent building & specific Normal member (#6) to garrison own Club Hall
    const topHunter = rosterBefore[0]
    const sixthMember = rosterBefore[5]
    const atkRes = engine.dispatchCommand({
      type: 'ASSIGN_UNIT_TACTICAL_ORDER',
      clubId: myClubId,
      unitId: topHunter.unitId,
      buildingId: adjUnclaimedId!,
      kind: 'attack',
    })
    expect(atkRes.ok).toBe(true)

    const defRes = engine.dispatchCommand({
      type: 'ASSIGN_UNIT_TACTICAL_ORDER',
      clubId: myClubId,
      unitId: sixthMember.unitId,
      buildingId: myHallId,
      kind: 'defense',
    })
    expect(defRes.ok).toBe(true)

    const rosterAfter = engine.getClubMemberTacticalRoster(myClubId)
    const hunterRow = rosterAfter.find((m) => m.unitId === topHunter.unitId)
    const defRow = rosterAfter.find((m) => m.unitId === sixthMember.unitId)
    expect(hunterRow?.assignedOrder).toEqual({
      kind: 'attack',
      targetBuildingId: adjUnclaimedId,
      targetBuildingName: engine.buildings[adjUnclaimedId!].name,
    })
    expect(defRow?.assignedOrder).toEqual({
      kind: 'defense',
      targetBuildingId: myHallId,
      targetBuildingName: engine.buildings[myHallId].name,
    })

    // Summary counters reflect role-specific assignments & remaining normal member cap (35)
    const atkSummary = engine.getBuildingTacticalOrderSummary(myClubId, adjUnclaimedId!, 'attack')
    expect(atkSummary.hunterAssigned).toBe(1)
    expect(atkSummary.hunterCap).toBe(2)
    expect(atkSummary.memberCap).toBe(35)

    const defSummary = engine.getBuildingTacticalOrderSummary(myClubId, myHallId, 'defense')
    expect(defSummary.memberAssigned).toBe(1)
    expect(defSummary.memberCap).toBe(35)

    // Building queue entries expose manualOrderKind ('attack' -> 指定進攻中, 'defense' -> 指定駐守中)
    const atkQueues = engine.getBuildingQueues(adjUnclaimedId!, myClubId)
    expect(
      atkQueues.attackQueue.find((e) => e.unitId === topHunter.unitId)?.manualOrderKind,
    ).toBe('attack')
    const defQueues = engine.getBuildingQueues(myHallId, myClubId)
    expect(
      defQueues.defenseQueue.find((e) => e.unitId === sixthMember.unitId)?.manualOrderKind,
    ).toBe('defense')

    // Clearing individual unit order works cleanly
    const clearRes = engine.dispatchCommand({
      type: 'CLEAR_UNIT_TACTICAL_ORDER',
      clubId: myClubId,
      unitId: topHunter.unitId,
    })
    expect(clearRes.ok).toBe(true)
    const rosterCleared = engine.getClubMemberTacticalRoster(myClubId)
    expect(rosterCleared.find((m) => m.unitId === topHunter.unitId)?.assignedOrder).toBeNull()
  })

  it('retreats attacking AI when encountering >30% stronger Neutral/Hostile AI if road home exists, or keeps attacking when no road exists', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 404, 6)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const hostileId = clubs[1].id
    const diplomacy = {
      focusClubId: focusId,
      relations: { [hostileId]: 'hostile' as const },
    }

    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const fHall = engine.clubs[focusId].homeHallId
    const targetB = engine.graph.neighborsById[fHall].find(
      (id) => engine.buildings[id].type !== 'club_hall',
    )!
    engine.buildings[targetB].ownerClubId = hostileId
    engine.clubs[hostileId].ownedBuildingIds.add(targetB)

    // Sub-case A: Attacking AI has adjacent own building (fHall) & meets >30% stronger enemy (13,500 vs 10,000) -> retreats to fHall!
    const attacker = Object.values(engine.units).find((u) => u.clubId === focusId)!
    const strongerEnemy = Object.values(engine.units).find((u) => u.clubId === hostileId)!
    attacker.currentBuildingId = targetB
    attacker.lastOwnedBuildingId = fHall
    attacker.basePower = 10000
    attacker.stamina = 100
    attacker.status = 'idle'

    strongerEnemy.currentBuildingId = targetB
    strongerEnemy.basePower = 13500 // +35% > 30%
    strongerEnemy.stamina = 100
    strongerEnemy.status = 'idle'

    engine.aiEnabled = true
    engine.stepTicks(10)
    expect(
      attacker.targetBuildingId === fHall || attacker.currentBuildingId === fHall,
    ).toBe(true)

    // Sub-case B: Attacking AI has NO adjacent own building around targetB2 -> stays and continues attacking!
    const engine2 = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const farB = engine2.buildingOrder.find(
      (id) =>
        engine2.buildings[id].type !== 'club_hall' &&
        !(engine2.graph.neighborsById[id] ?? []).includes(engine2.clubs[focusId].homeHallId) &&
        id !== engine2.clubs[focusId].homeHallId,
    )!
    engine2.buildings[farB].ownerClubId = hostileId
    engine2.clubs[hostileId].ownedBuildingIds.add(farB)

    const trappedAttacker = Object.values(engine2.units).find((u) => u.clubId === focusId)!
    const farEnemy = Object.values(engine2.units).find((u) => u.clubId === hostileId)!
    trappedAttacker.currentBuildingId = farB
    trappedAttacker.basePower = 10000
    trappedAttacker.stamina = 100
    trappedAttacker.status = 'idle'

    farEnemy.currentBuildingId = farB
    farEnemy.basePower = 13500
    farEnemy.stamina = 100
    farEnemy.status = 'idle'

    engine2.aiEnabled = true
    engine2.stepTicks(10)
    // Must stay at farB (either in_pvp / dead from fighting / idle at farB) and NOT retreat elsewhere
    expect(trappedAttacker.currentBuildingId).toBe(farB)
    expect(trappedAttacker.targetBuildingId).toBeNull()
  })

  it('handles Club Hall [集中進攻] Ally AI override: retreat if road exists, [重生] if trapped with charges, else fight Neutral/Hostile first then Allies', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 505, 6)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const allyId = clubs[1].id
    const hostileId = clubs[2].id
    const diplomacy = {
      focusClubId: focusId,
      relations: {
        [allyId]: 'ally' as const,
        [hostileId]: 'hostile' as const,
      },
    }

    // Helper to build a Phase-2 engine with Focus Club issuing [集中進攻] on hostile's Club Hall
    const makeHallScenario = () => {
      const eng = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
      eng.elapsedSeconds = 610
      eng.phase2Active = true
      const targetHallId = eng.clubs[hostileId].homeHallId
      // Move all hostile units away from targetHallId initially
      for (const u of Object.values(eng.units)) {
        if (u.clubId === hostileId) {
          u.status = 'dead'
          u.respawnRemainingSeconds = 0
          u.freeRespawnsUsed = rules.freeRespawnLimit
          u.serums = 0
        }
      }
      // Set Focus Club [集中進攻] on targetHallId directly
      eng.concentratedOrderByClub.set(focusId, {
        kind: 'attack',
        targetBuildingId: targetHallId,
      })
      // Put 3 Focus units (total 30,000) inside targetHallId following [集中進攻]
      const fUnits = Object.values(eng.units).filter((u) => u.clubId === focusId)
      for (let i = 0; i < 3; i++) {
        const u = fUnits[i]
        u.currentBuildingId = targetHallId
        u.status = 'idle'
        u.basePower = 10000
        u.stamina = 100
        eng.unitTacticalOrders.set(u.id, {
          kind: 'attack',
          targetBuildingId: targetHallId,
          roleBucket: u.role === 'normal' ? 'member' : u.role,
          concentrated: true,
        })
      }
      const aUnits = Object.values(eng.units).filter((u) => u.clubId === allyId)
      const hUnits = Object.values(eng.units).filter((u) => u.clubId === hostileId)
      return { eng, targetHallId, fUnits, aUnits, hUnits }
    }

    // Sub-case A: Ally AI has an adjacent own building -> retreats to own building!
    {
      const { eng, targetHallId, aUnits } = makeHallScenario()
      const adjB = eng.graph.neighborsById[targetHallId].find(
        (id) => eng.buildings[id].type !== 'club_hall',
      )!
      eng.buildings[adjB].ownerClubId = allyId
      eng.clubs[allyId].ownedBuildingIds.add(adjB)

      const allyUnit = aUnits[0]
      allyUnit.currentBuildingId = targetHallId
      allyUnit.lastOwnedBuildingId = adjB
      allyUnit.basePower = 8000
      allyUnit.stamina = 100
      allyUnit.status = 'idle'

      eng.aiEnabled = true
      eng.stepTicks(10)
      expect(
        allyUnit.targetBuildingId === adjB || allyUnit.currentBuildingId === adjB,
      ).toBe(true)
      expect(eng.clubHallYieldedToFocus.has(targetHallId)).toBe(true)

      // Once arrived at adjB, stepping further AI ticks must NEVER send allyUnit back to targetHallId!
      allyUnit.currentBuildingId = adjB
      allyUnit.targetBuildingId = null
      allyUnit.status = 'idle'
      eng.stepTicks(20)
      expect(allyUnit.targetBuildingId).not.toBe(targetHallId)
      expect(allyUnit.currentBuildingId).not.toBe(targetHallId)
    }

    // Sub-case B: Ally AI has NO adjacent own building & still has [重生] left -> uses [重生] (dead)!
    {
      const { eng, targetHallId, aUnits } = makeHallScenario()
      const allyUnit = aUnits[0]
      allyUnit.currentBuildingId = targetHallId
      allyUnit.basePower = 8000
      allyUnit.stamina = 100
      allyUnit.status = 'idle'
      allyUnit.serums = 0
      allyUnit.freeRespawnsUsed = 0

      eng.aiEnabled = true
      eng.stepTicks(10)
      expect(allyUnit.status).toBe('dead')
      expect(allyUnit.respawnRemainingSeconds).toBeGreaterThan(0)
    }

    // Sub-case C1: Trapped Ally AI with [重生] exhausted & Neutral/Hostile present -> fights Neutral/Hostile first!
    {
      const { eng, targetHallId, aUnits, hUnits } = makeHallScenario()
      const allyUnit = aUnits[0]
      allyUnit.currentBuildingId = targetHallId
      allyUnit.basePower = 8000
      allyUnit.stamina = 100
      allyUnit.status = 'idle'
      allyUnit.serums = 0
      allyUnit.freeRespawnsUsed = rules.freeRespawnLimit // Exhausted!

      const hostileUnit = hUnits[0]
      hostileUnit.currentBuildingId = targetHallId
      hostileUnit.status = 'idle'
      hostileUnit.basePower = 9000
      hostileUnit.stamina = 100

      eng.stepOneTick()
      // Only Neutral/Hostile PvP should occur (no Ally-vs-Focus duel while Hostile is present!)
      const activeDuels = Object.values(eng.duels)
      expect(activeDuels.length).toBeGreaterThan(0)
      for (const d of activeDuels) {
        const clubA = eng.units[d.unitAId].clubId
        const clubB = eng.units[d.unitBId].clubId
        expect(clubA === hostileId || clubB === hostileId).toBe(true)
      }
    }

    // Sub-case C2: Trapped Ally AI with [重生] exhausted & NO Neutral/Hostile present -> fights Allied (Focus) member!
    {
      const { eng, targetHallId, aUnits } = makeHallScenario()
      const allyUnit = aUnits[0]
      allyUnit.currentBuildingId = targetHallId
      allyUnit.basePower = 8000
      allyUnit.stamina = 100
      allyUnit.status = 'idle'
      allyUnit.serums = 0
      allyUnit.freeRespawnsUsed = rules.freeRespawnLimit // Exhausted!

      eng.stepOneTick()
      expect(allyUnit.status).toBe('in_pvp')
      expect(allyUnit.duelId).not.toBeNull()
      const duel = eng.duels[allyUnit.duelId!]
      const opponentId = duel.unitAId === allyUnit.id ? duel.unitBId : duel.unitAId
      expect(eng.units[opponentId].clubId).toBe(focusId)
    }
  })

  it('keeps manually assigned specific members immune to [集中進攻], [集中回防], and both Valhalla route directives', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 606, 12)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const hostileId = clubs[1].id
    const diplomacy = {
      focusClubId: focusId,
      relations: { [hostileId]: 'hostile' as const },
    }

    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false, diplomacy })
    const myHallId = engine.clubs[focusId].homeHallId
    const adjTargets = engine.graph.neighborsById[myHallId].filter(
      (id) => engine.buildings[id].type !== 'club_hall',
    )
    expect(adjTargets.length).toBeGreaterThanOrEqual(2)
    const manualAtkTarget = adjTargets[0]
    const otherAtkTarget = adjTargets[1]

    const roster = engine.getClubMemberTacticalRoster(focusId)
    const pinnedAttacker = roster[5] // Normal member via [指定成員進攻]
    const pinnedDefender = roster[6] // Normal member via [指定成員駐守]

    // Manually assign specific attack & defense orders + role orders ([獵影進攻], [破陣進攻], [鐵壁駐守])
    expect(
      engine.dispatchCommand({
        type: 'ASSIGN_UNIT_TACTICAL_ORDER',
        clubId: focusId,
        unitId: pinnedAttacker.unitId,
        buildingId: manualAtkTarget,
        kind: 'attack',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ASSIGN_UNIT_TACTICAL_ORDER',
        clubId: focusId,
        unitId: pinnedDefender.unitId,
        buildingId: myHallId,
        kind: 'defense',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusId,
        buildingId: manualAtkTarget,
        kind: 'attack',
        role: 'hunter',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusId,
        buildingId: manualAtkTarget,
        kind: 'attack',
        role: 'breaker',
      }).ok,
    ).toBe(true)
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusId,
        buildingId: myHallId,
        kind: 'defense',
        role: 'bulwark',
      }).ok,
    ).toBe(true)

    const hunterId = Array.from(engine.unitTacticalOrders.entries()).find(
      ([, o]) => o.roleBucket === 'hunter',
    )![0]
    const breakerId = Array.from(engine.unitTacticalOrders.entries()).find(
      ([, o]) => o.roleBucket === 'breaker',
    )![0]
    const bulwarkId = Array.from(engine.unitTacticalOrders.entries()).find(
      ([, o]) => o.roleBucket === 'bulwark',
    )![0]

    const assertPinnedIntact = () => {
      const atkOrd = engine.unitTacticalOrders.get(pinnedAttacker.unitId)
      const defOrd = engine.unitTacticalOrders.get(pinnedDefender.unitId)
      const hOrd = engine.unitTacticalOrders.get(hunterId)
      const brOrd = engine.unitTacticalOrders.get(breakerId)
      const bwOrd = engine.unitTacticalOrders.get(bulwarkId)
      expect(atkOrd?.manualSpecific).toBe(true)
      expect(atkOrd?.kind).toBe('attack')
      expect(atkOrd?.targetBuildingId).toBe(manualAtkTarget)
      expect(defOrd?.manualSpecific).toBe(true)
      expect(defOrd?.kind).toBe('defense')
      expect(defOrd?.targetBuildingId).toBe(myHallId)
      expect(hOrd?.manualSpecific).toBe(true)
      expect(hOrd?.targetBuildingId).toBe(manualAtkTarget)
      expect(brOrd?.manualSpecific).toBe(true)
      expect(brOrd?.targetBuildingId).toBe(manualAtkTarget)
      expect(bwOrd?.manualSpecific).toBe(true)
      expect(bwOrd?.targetBuildingId).toBe(myHallId)
    }

    assertPinnedIntact()

    // 1. [集中進攻] on another building -> pinned members remain completely untouched!
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusId,
        buildingId: otherAtkTarget,
        kind: 'attack',
        role: 'concentrated',
      }).ok,
    ).toBe(true)
    assertPinnedIntact()

    // 2. [集中回防] on myHallId -> pinned attacker & defender remain completely untouched!
    expect(
      engine.dispatchCommand({
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusId,
        buildingId: myHallId,
        kind: 'defense',
        role: 'concentrated',
      }).ok,
    ).toBe(true)
    assertPinnedIntact()

    // 3. [以建築物總量最少的路線進攻英靈殿] -> pinned members remain completely untouched!
    expect(
      engine.dispatchCommand({
        type: 'SET_VALHALLA_SHORTEST_ROUTE',
        clubId: focusId,
        enabled: true,
        mode: 'min_buildings',
      }).ok,
    ).toBe(true)
    assertPinnedIntact()

    // 4. [以建築物總血量最低的路線進攻英靈殿] -> pinned members remain completely untouched!
    expect(
      engine.dispatchCommand({
        type: 'SET_VALHALLA_SHORTEST_ROUTE',
        clubId: focusId,
        enabled: true,
        mode: 'min_hp',
      }).ok,
    ).toBe(true)
    assertPinnedIntact()
  })

  it('prioritizes PvP against Neutral/Hostile enemies for Tier 1 (最優先級) and Tier 2 (次優先級) tactical orders without retreating', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 707, 12)
    const rules = createDefaultRules()
    const focusId = clubs[0].id
    const hostileId = clubs[1].id
    const diplomacy = {
      focusClubId: focusId,
      relations: { [hostileId]: 'hostile' as const },
    }

    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: true, diplomacy })
    const fHall = engine.clubs[focusId].homeHallId
    const targetB = engine.graph.neighborsById[fHall].find(
      (id) => engine.buildings[id].type !== 'club_hall',
    )!
    engine.buildings[targetB].ownerClubId = hostileId
    engine.clubs[hostileId].ownedBuildingIds.add(targetB)

    const fUnits = Object.values(engine.units).filter((u) => u.clubId === focusId)
    const tier1Unit = fUnits[0] // Hunter #1 -> Tier 1 ([獵影進攻])
    const tier2Unit = fUnits[5] // Normal -> Tier 2 ([集中進攻])
    const normalUnit = fUnits[6] // Normal -> no directive

    // Assign Tier 1 & Tier 2 orders on targetB
    engine.unitTacticalOrders.set(tier1Unit.id, {
      kind: 'attack',
      targetBuildingId: targetB,
      roleBucket: 'hunter',
      concentrated: false,
      manualSpecific: true,
    })
    engine.unitTacticalOrders.set(tier2Unit.id, {
      kind: 'attack',
      targetBuildingId: targetB,
      roleBucket: 'member',
      concentrated: true,
    })

    // Place all 3 Focus units + 1 much stronger (>30%) Hostile unit in targetB
    for (const u of [tier1Unit, tier2Unit, normalUnit]) {
      u.currentBuildingId = targetB
      u.lastOwnedBuildingId = fHall
      u.basePower = 10000
      u.stamina = 100
      u.status = 'idle'
    }
    const strongEnemy = Object.values(engine.units).find((u) => u.clubId === hostileId)!
    strongEnemy.currentBuildingId = targetB
    strongEnemy.basePower = 15000 // +50% > 30% stronger!
    strongEnemy.stamina = 100
    strongEnemy.status = 'idle'

    // Step 1 tick:
    // - normalUnit retreats to fHall (>30% stronger enemy)
    // - tier1Unit & tier2Unit do NOT retreat
    // - tier1Unit (最優先級) engages strongEnemy in PvP FIRST!
    engine.stepOneTick()
    expect(normalUnit.status).toBe('moving')
    expect(normalUnit.targetBuildingId).toBe(fHall)
    expect(tier1Unit.status).toBe('in_pvp')
    expect(tier2Unit.status).not.toBe('moving')
    expect(tier2Unit.currentBuildingId).toBe(targetB)
  })

  it('enforces unconditional home-hall elimination (even owning other buildings/halls), allows ceding Club Halls (including spawn hall) to Allies, preserves default Ally AI non-aggression, and supports multi-ally manual commands', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 20261227, 8)
    const rules = createDefaultRules()

    const allyAId = clubs[0].id
    const allyBId = clubs[1].id
    const thirdClubId = clubs[2].id

    const engine = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: allyAId,
        relations: {
          [allyBId]: 'ally',
          [thirdClubId]: 'neutral',
        },
      },
    })

    const hallAId = engine.clubs[allyAId].homeHallId
    const hallBId = engine.clubs[allyBId].homeHallId
    const hallCId = engine.clubs[thirdClubId].homeHallId

    // Give Ally A multiple extra buildings + even another captured Club Hall (hallCId)!
    const hallANeighbor0 = engine.graph.neighborsById[hallAId][0]
    const hallANeighbor1 = engine.graph.neighborsById[hallAId][1] ?? hallANeighbor0
    engine.buildings[hallANeighbor1].ownerClubId = allyAId
    engine.clubs[allyAId].ownedBuildingIds.add(hallANeighbor1)
    engine.buildings[hallCId].ownerClubId = allyAId
    engine.clubs[allyAId].ownedBuildingIds.add(hallCId)
    engine.clubs[thirdClubId].eliminated = true

    // Give Ally B ownership of hallANeighbor0 (directly adjacent to Ally A's own spawn hallAId!)
    engine.buildings[hallANeighbor0].ownerClubId = allyBId
    engine.clubs[allyBId].ownedBuildingIds.add(hallANeighbor0)

    // 1. Default Ally AI non-aggression: without explicit cede/yield, Ally B CANNOT move onto or siege Ally A's spawn hall!
    const allyBUnits = Object.values(engine.units).filter((u) => u.clubId === allyBId)
    for (const u of allyBUnits) {
      u.currentBuildingId = hallANeighbor0
      u.status = 'idle'
    }
    expect(engine.getLegalMoveTargetsForUnit(allyBUnits[0].id).has(hallAId)).toBe(false)
    expect(
      engine.dispatchCommand({
        type: 'MOVE_UNIT',
        unitId: allyBUnits[0].id,
        targetBuildingId: hallAId,
      }).ok,
    ).toBe(false)

    // 2. Multi-ally manual commands: Ally B can independently toggle Valhalla route AND cede its building to Ally A!
    expect(
      engine.dispatchCommand({
        type: 'SET_VALHALLA_SHORTEST_ROUTE',
        clubId: allyBId,
        enabled: true,
        mode: 'min_buildings',
      }).ok,
    ).toBe(true)
    expect(engine.getValhallaRouteMode(allyBId)).toBe('min_buildings')
    expect(engine.getValhallaRouteMode(allyAId)).toBeNull()

    // Ally B can see Ally A as eligible to receive hallANeighbor0 (adjacent to Ally A's hallAId)
    expect(engine.getAdjacentAllyClubsForCede(allyBId, hallANeighbor0).map((c) => c.id)).toContain(
      allyAId,
    )

    // 3. Club Hall (including own spawn hall!) can now be ceded to an adjacent Ally via [讓盟友佔領此建築物]
    const eligibleForHallA = engine.getAdjacentAllyClubsForCede(allyAId, hallAId)
    expect(eligibleForHallA.map((c) => c.id)).toContain(allyBId)

    // Put Ally A's units inside hallAId, then cede hallAId to Ally B (even during Safe Period!)
    const allyAUnits = Object.values(engine.units).filter((u) => u.clubId === allyAId)
    for (const u of allyAUnits) {
      u.currentBuildingId = hallAId
      u.status = 'idle'
    }
    const hallAHpBefore = engine.buildings[hallAId].hp
    const cedeHallRes = engine.dispatchCommand({
      type: 'CEDE_BUILDING_TO_ALLY',
      ownerClubId: allyAId,
      buildingId: hallAId,
      targetAllyClubId: allyBId,
    })
    expect(cedeHallRes.ok).toBe(true)
    expect(engine.buildings[hallAId].ownerClubId).toBe(allyAId)
    expect(engine.buildings[hallAId].hp).toBe(hallAHpBefore)

    // Ally B must immediately dispatch troops to attack the ceded spawn hall!
    expect(
      allyBUnits.some((u) => u.status === 'moving' && u.targetBuildingId === hallAId),
    ).toBe(true)

    // Place Ally B sieger at hallAId with low HP and step ticks until captured
    const sieger = allyBUnits[0]
    sieger.currentBuildingId = hallAId
    sieger.status = 'idle'
    sieger.targetBuildingId = null
    sieger.siegeTimer = 0
    engine.buildings[hallAId].hp = 1
    engine.stepTicks(20)

    // 4. Unconditional Home Hall Elimination:
    // Even though Ally A owned extra building (hallANeighbor1) AND another Club Hall (hallCId),
    // and was captured by an ALLY (Ally B), Ally A is IMMEDIATELY eliminated and loses all territory!
    expect(engine.buildings[hallAId].ownerClubId).toBe(allyBId)
    expect(engine.clubs[allyAId].eliminated).toBe(true)
    expect(engine.clubs[allyAId].ownedBuildingIds.size).toBe(0)
    expect(engine.buildings[hallCId].ownerClubId).toBeNull()
    expect(engine.clubs[allyBId].eliminated).toBe(false)
    expect(engine.buildings[hallBId].ownerClubId).toBe(allyBId)
  })

  it('auto-yields blocking buildings from weaker Ally (lower top-5 combined basePower) to stronger Ally ONLY along Valhalla road or road to attack Neutral/Hostile clubs', () => {
    const tiles = createDefaultMapTiles()
    const baseClubs = generateClubsPreset('balanced', 20261230, 15)
    const rules = createDefaultRules()

    // Make Club A have strictly HIGHER top-5 combined basePower than Club B,
    // even though Club B has higher top-10 AND higher 15-member total basePower!
    const strongAllyId = baseClubs[0].id
    const weakAllyId = baseClubs[1].id
    const enemyClubId = baseClubs[2].id
    const clubs = baseClubs.map((c) => {
      if (c.id === strongAllyId) {
        return {
          ...c,
          members: c.members.map((m, idx) => ({
            ...m,
            basePower: idx < 5 ? 50000 : 100, // top-5 = 250,000; top-10 = 250,500; total = 251,000
          })),
        }
      }
      if (c.id === weakAllyId) {
        return {
          ...c,
          members: c.members.map((m, idx) => ({
            ...m,
            basePower: idx < 5 ? 40000 : 35000, // top-5 = 200,000 (< 250,000); top-10 = 375,000; total = 550,000!
          })),
        }
      }
      return c
    })

    // --- Scenario A: Road to Valhalla ---
    const engineA = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: strongAllyId,
        relations: {
          [weakAllyId]: 'ally',
          [enemyClubId]: 'hostile',
        },
      },
    })

    expect(engineA.clubs[strongAllyId].top5BasePower).toBe(250000)
    expect(engineA.clubs[weakAllyId].top5BasePower).toBe(200000)
    expect(engineA.clubs[weakAllyId].totalBasePower).toBeGreaterThan(
      engineA.clubs[strongAllyId].totalBasePower,
    )

    // Find the shortest path from strongAlly's homeHallId to Valhalla
    const strongHallId = engineA.clubs[strongAllyId].homeHallId
    const valhallaRoute = findBuildingGraphRoute(engineA.graph, strongHallId, engineA.valhallaId)
    expect(valhallaRoute.length).toBeGreaterThanOrEqual(3)

    // Put weakAlly on ALL immediate neighbors of strongHallId so strongAlly's road to Valhalla is blocked by weakAlly!
    const strongHallNeighbors = engineA.graph.neighborsById[strongHallId] ?? []
    expect(strongHallNeighbors.length).toBeGreaterThanOrEqual(1)
    for (const nbId of strongHallNeighbors) {
      if (engineA.buildings[nbId].type === 'club_hall') continue
      engineA.buildings[nbId].ownerClubId = weakAllyId
      engineA.clubs[weakAllyId].ownedBuildingIds.add(nbId)
    }
    const blockingStep = valhallaRoute[1]
    expect(engineA.buildings[blockingStep].ownerClubId).toBe(weakAllyId)

    // Station weakAlly units inside blockingStep and strongAlly units at strongHallId
    const weakUnitsA = Object.values(engineA.units).filter((u) => u.clubId === weakAllyId)
    for (const u of weakUnitsA) {
      u.currentBuildingId = blockingStep
      u.status = 'idle'
    }
    const strongUnitsA = Object.values(engineA.units).filter((u) => u.clubId === strongAllyId)
    for (const u of strongUnitsA) {
      u.currentBuildingId = strongHallId
      u.status = 'idle'
    }

    // Stronger top-10 ally NEVER auto-yields to weaker top-10 ally!
    expect(engineA.findAutoAllyCorridorYieldForClub(weakAllyId)).toBeNull()

    // Weaker top-10 ally automatically yields the Valhalla-corridor building to stronger top-10 ally!
    const candidateValhalla = engineA.findAutoAllyCorridorYieldForClub(strongAllyId)
    expect(candidateValhalla).not.toBeNull()
    expect(candidateValhalla!.fromClubId).toBe(weakAllyId)
    expect(candidateValhalla!.reasonLabel).toBe('英靈殿')

    const yieldedNow = engineA.evaluateAutoAllyCorridorYields()
    expect(yieldedNow).toBeGreaterThanOrEqual(1)
    const yieldedOrder = engineA.getYieldedBuildingOrder(candidateValhalla!.buildingId)
    expect(yieldedOrder).toEqual({
      buildingId: candidateValhalla!.buildingId,
      fromClubId: weakAllyId,
      toClubId: strongAllyId,
    })
    // Ownership & HP remain intact while stronger Ally dispatches troops to capture it
    expect(engineA.buildings[candidateValhalla!.buildingId].ownerClubId).toBe(weakAllyId)
    expect(
      strongUnitsA.some(
        (u) => u.status === 'moving' && u.targetBuildingId === candidateValhalla!.buildingId,
      ),
    ).toBe(true)

    // --- Scenario B: Road needed to open access to Neutral/Hostile club (Valhalla already Ally-owned) ---
    const engineB = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: strongAllyId,
        relations: {
          [weakAllyId]: 'ally',
          [enemyClubId]: 'hostile',
        },
      },
    })
    // Give Valhalla to weakAlly so Corridor 1 (Valhalla) is NOT active!
    engineB.buildings[engineB.valhallaId].ownerClubId = weakAllyId
    engineB.clubs[weakAllyId].ownedBuildingIds.add(engineB.valhallaId)

    // Surround strongAlly's homeHallId with weakAlly buildings, and put enemyClub right outside one of them!
    const strongHallB = engineB.clubs[strongAllyId].homeHallId
    const nbsB = (engineB.graph.neighborsById[strongHallB] ?? []).filter(
      (id) => engineB.buildings[id].type !== 'club_hall',
    )
    for (const nbId of nbsB) {
      engineB.buildings[nbId].ownerClubId = weakAllyId
      engineB.clubs[weakAllyId].ownedBuildingIds.add(nbId)
    }
    const bridgeId = nbsB[0]
    const beyondBridge = (engineB.graph.neighborsById[bridgeId] ?? []).find(
      (id) =>
        id !== strongHallB &&
        !nbsB.includes(id) &&
        engineB.buildings[id].type !== 'club_hall' &&
        id !== engineB.valhallaId,
    )!
    engineB.buildings[beyondBridge].ownerClubId = enemyClubId
    engineB.clubs[enemyClubId].ownedBuildingIds.add(beyondBridge)

    // Corridor 2 triggers: weakAlly yields bridgeId so strongAlly can open a road to attack enemyClub!
    const candidateEnemy = engineB.findAutoAllyCorridorYieldForClub(strongAllyId)
    expect(candidateEnemy).not.toBeNull()
    expect(candidateEnemy!.fromClubId).toBe(weakAllyId)
    expect(nbsB).toContain(candidateEnemy!.buildingId)
    expect(engineB.buildings[candidateEnemy!.buildingId].type).not.toBe('club_hall')

    // --- Scenario C: Non-corridor side building & Club Hall are NEVER auto-yielded ---
    const engineC = new SimulationEngine(clubs, tiles, rules, {
      aiEnabled: false,
      diplomacy: {
        focusClubId: strongAllyId,
        relations: {
          [weakAllyId]: 'ally',
          [enemyClubId]: 'hostile',
        },
      },
    })
    // Give strongAlly Valhalla AND a direct enemy neighbor so no corridor is blocked
    engineC.buildings[engineC.valhallaId].ownerClubId = strongAllyId
    engineC.clubs[strongAllyId].ownedBuildingIds.add(engineC.valhallaId)
    const strongHallC = engineC.clubs[strongAllyId].homeHallId
    const cNbs = (engineC.graph.neighborsById[strongHallC] ?? []).filter(
      (id) => engineC.buildings[id].type !== 'club_hall',
    )
    engineC.buildings[cNbs[0]].ownerClubId = enemyClubId
    engineC.clubs[enemyClubId].ownedBuildingIds.add(cNbs[0])
    if (cNbs[1]) {
      engineC.buildings[cNbs[1]].ownerClubId = weakAllyId
      engineC.clubs[weakAllyId].ownedBuildingIds.add(cNbs[1])
    }
    // Since strongAlly already owns Valhalla AND directly borders enemyClub, weakAlly's side building is NOT auto-yielded!
    expect(engineC.findAutoAllyCorridorYieldForClub(strongAllyId)).toBeNull()
  })
})





