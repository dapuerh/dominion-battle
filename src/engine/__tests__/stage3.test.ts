import { describe, expect, it } from 'vitest'
import {
  SIM_TICK_SECONDS,
  SeededRng,
  SimulationEngine,
  applyFeatherToMove,
  calcEffectivePower,
  calcSiegeDamage,
  createDefaultMapTiles,
  createDefaultRules,
  generateClubsPreset,
  lookupPvpWinChance,
} from '../index'

describe('Stage 3 Real-Time Combat & Simulation Engine', () => {
  it('enforces exact PvP win-rate gap tiers and effective power scaling', () => {
    const rules = createDefaultRules()
    expect(calcEffectivePower(10000, 100, 100)).toBe(10000)
    expect(calcEffectivePower(10000, 50, 100)).toBe(5000)
    expect(calcEffectivePower(10000, 1, 100)).toBe(100)

    const t = rules.pvpWinRateTable
    // Equal or <5% -> 50%
    expect(lookupPvpWinChance(1000, 1000, t)).toBe(0.5)
    expect(lookupPvpWinChance(1000, 960, t)).toBe(0.5)
    // 5%..10% (inclusive 5%) -> 60%
    expect(lookupPvpWinChance(1000, 950, t)).toBe(0.6)
    // 10%..25% -> 70%
    expect(lookupPvpWinChance(1000, 900, t)).toBe(0.7)
    // 25%..40% -> 80%
    expect(lookupPvpWinChance(1000, 750, t)).toBe(0.8)
    // 40%..55% -> 95%
    expect(lookupPvpWinChance(1000, 600, t)).toBe(0.95)
    // >= 55% -> 100%
    expect(lookupPvpWinChance(1000, 450, t)).toBe(1.0)
    // Weaker side gets complement
    expect(lookupPvpWinChance(750, 1000, t)).toBeCloseTo(0.2, 6)
  })

  it('enforces feather reduction rates (50% / Hunter 75%), <9s cutoff, and formula toggle', () => {
    const rules = createDefaultRules()
    // Disabled under 9s
    expect(applyFeatherToMove(8.8, 50, 'normal', rules).canUse).toBe(false)
    expect(applyFeatherToMove(8.9, 50, 'hunter', rules).canUse).toBe(false)

    // Allowed at 9.0s+
    const norm = applyFeatherToMove(40, 50, 'normal', rules)
    expect(norm.canUse).toBe(true)
    expect(norm.nextRemainingSeconds).toBe(20)

    const hunter = applyFeatherToMove(40, 50, 'hunter', rules)
    expect(hunter.canUse).toBe(true)
    expect(hunter.nextRemainingSeconds).toBe(10)

    // Total percent formula
    const rulesTotal = { ...rules, featherFormula: 'total_percent' as const }
    const normTotal = applyFeatherToMove(40, 50, 'normal', rulesTotal)
    expect(normTotal.nextRemainingSeconds).toBe(15) // 40 - 50*0.5 = 15
  })

  it('caps siege damage at 3 (base 1 + breaker 1 + strategic 1)', () => {
    const rules = createDefaultRules()
    const rng = new SeededRng(101)
    let saw2 = false
    let saw3 = false
    for (let i = 0; i < 60; i++) {
      const normalNoBuff = calcSiegeDamage('normal', false, rules, rng)
      expect(normalNoBuff.damage).toBe(1)

      const breakerWithBuff = calcSiegeDamage('breaker', true, rules, rng)
      expect(breakerWithBuff.damage).toBeGreaterThanOrEqual(2)
      expect(breakerWithBuff.damage).toBeLessThanOrEqual(3)
      if (breakerWithBuff.damage === 2) saw2 = true
      if (breakerWithBuff.damage === 3) saw3 = true
    }
    expect(saw2).toBe(true)
    expect(saw3).toBe(true)
  })

  it('enforces manual respawn restrictions, Iron Wall 10s first PvP + reset on respawn, and 5 free respawn cap', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 777, 6)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    // Find club 1's rank-5 Bulwark unit
    const club1Id = engine.clubOrder[0]
    const bulwark = Object.values(engine.units).find(
      (u) => u.clubId === club1Id && u.role === 'bulwark',
    )!
    expect(bulwark.ironWallAvailable).toBe(true)

    // Start moving -> MANUAL_RESPAWN must be rejected while moving!
    const targets = Array.from(engine.getLegalMoveTargetsForUnit(bulwark.id))
    expect(targets.length).toBeGreaterThan(0)
    const moveRes = engine.dispatchCommand({
      type: 'MOVE_UNIT',
      unitId: bulwark.id,
      targetBuildingId: targets[0],
    })
    expect(moveRes.ok).toBe(true)
    expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId: bulwark.id }).ok).toBe(false)

    // Advance until arrival, then test Iron Wall PvP against an enemy placed in same building
    while (bulwark.status === 'moving') {
      engine.stepOneTick()
    }
    const club2Id = engine.clubOrder[1]
    const enemy = Object.values(engine.units).find((u) => u.clubId === club2Id)!
    enemy.currentBuildingId = bulwark.currentBuildingId
    enemy.status = 'idle'
    bulwark.status = 'idle'

    const getBulwark = () => engine.units[bulwark.id]
    // Step 1 tick -> PvP duel starts with 10s Iron Wall duration!
    engine.stepOneTick()
    expect(getBulwark().status).toBe('in_pvp')
    const duel = engine.duels[getBulwark().duelId!]
    expect(duel.totalSeconds).toBe(10)
    expect(duel.ironWallTriggered).toBe(true)
    expect(getBulwark().ironWallAvailable).toBe(false)

    // Manual respawn must be rejected during PvP combat!
    expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId: bulwark.id }).ok).toBe(false)

    // Let duel finish, then revive via Serum if dead or manually respawn if alive -> Iron Wall must reset!
    while (getBulwark().status === 'in_pvp') {
      engine.stepOneTick()
    }
    if (getBulwark().status !== 'dead') {
      getBulwark().status = 'idle'
      expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId: bulwark.id }).ok).toBe(true)
    }
    expect(getBulwark().status).toBe('dead')
    expect(getBulwark().respawnRemainingSeconds).toBe(45)

    // Use serum -> waits 2 seconds, then revives with stamina 100 and Iron Wall reset
    expect(engine.dispatchCommand({ type: 'USE_SERUM', unitId: bulwark.id }).ok).toBe(true)
    expect(getBulwark().status).toBe('dead')
    expect(getBulwark().serumRevivePending).toBe(true)
    expect(getBulwark().respawnRemainingSeconds).toBe(2)
    engine.stepTicks(Math.round(2 / SIM_TICK_SECONDS))
    expect(getBulwark().status).toBe('idle')
    expect(getBulwark().stamina).toBe(100)
    expect(getBulwark().ironWallAvailable).toBe(true)
    expect(getBulwark().serumsUsed).toBe(1)
  })

  it('reproduces 100% identical full 30-minute (800-unit) simulations with the same Seeded RNG', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('tiered', 20260401, 40) // 800 units!
    const rules = createDefaultRules()

    const simA = new SimulationEngine(clubs, tiles, rules, { aiEnabled: true })
    const simB = new SimulationEngine(clubs, tiles, rules, { aiEnabled: true })

    const totalTicks = Math.round(rules.matchDurationSeconds / SIM_TICK_SECONDS)
    simA.stepTicks(totalTicks)
    simB.stepTicks(totalTicks)

    expect(simA.finished).toBe(true)
    expect(simB.finished).toBe(true)
    expect(simA.phase2Active).toBe(true)
    expect(simA.totalPvpResolved).toBeGreaterThan(100)
    expect(simA.totalSiegeHits).toBeGreaterThan(200)
    expect(simA.totalBuildingCaptures).toBeGreaterThan(30)

    // Bit-for-bit identical results across both runs
    expect(simA.totalPvpResolved).toBe(simB.totalPvpResolved)
    expect(simA.totalSiegeHits).toBe(simB.totalSiegeHits)
    expect(simA.totalBuildingCaptures).toBe(simB.totalBuildingCaptures)
    expect(simA.valhallaCaptures).toBe(simB.valhallaCaptures)

    const scoresA = simA.clubOrder.map((id) => ({
      id,
      score: simA.clubs[id].score,
      eliminated: simA.clubs[id].eliminated,
      kills: simA.clubs[id].totalKills,
    }))
    const scoresB = simB.clubOrder.map((id) => ({
      id,
      score: simB.clubs[id].score,
      eliminated: simB.clubs[id].eliminated,
      kills: simB.clubs[id].totalKills,
    }))
    expect(scoresA).toEqual(scoresB)
  }, 30000)

  it('enforces 5 free [重生] skills with 45s post-death wait, and instant [血清] revive without waiting 45s or consuming free charges', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 42, 6)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    const club1Id = engine.clubOrder[0]
    const unitId = Object.values(engine.units).find((u) => u.clubId === club1Id)!.id
    const getUnit = () => engine.units[unitId]
    const homeHallId = engine.clubs[club1Id].homeHallId

    // 1. Starts with 5 free [重生] charges and 45s post-death wait rule
    expect(rules.freeRespawnLimit).toBe(5)
    expect(rules.freeRespawnSeconds).toBe(45)
    expect(getUnit().freeRespawnsUsed).toBe(0)
    getUnit().serums = 2

    // 2. Die #1 -> must wait 45s before [重生] can revive; [血清] revives immediately without consuming free charge
    expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId }).ok).toBe(true)
    expect(getUnit().status).toBe('dead')
    expect(getUnit().respawnRemainingSeconds).toBe(45)

    // Cannot use [重生] skill while 45s wait is still active
    const earlyRespawn = engine.dispatchCommand({ type: 'USE_RESPAWN_SKILL', unitId })
    expect(earlyRespawn.ok).toBe(false)
    expect(earlyRespawn.reason).toContain('等待')

    // Use [血清] -> sets 2s revive countdown (cannot double-use serum while waiting), then revives at 2s without consuming free [重生] charges!
    expect(engine.dispatchCommand({ type: 'USE_SERUM', unitId }).ok).toBe(true)
    expect(getUnit().status).toBe('dead')
    expect(getUnit().serumRevivePending).toBe(true)
    expect(getUnit().respawnRemainingSeconds).toBe(2)
    expect(engine.dispatchCommand({ type: 'USE_SERUM', unitId }).ok).toBe(false)

    engine.stepTicks(Math.round(1.6 / SIM_TICK_SECONDS))
    expect(getUnit().status).toBe('dead')
    engine.stepTicks(Math.round(0.4 / SIM_TICK_SECONDS))
    expect(getUnit().status).toBe('idle')
    expect(getUnit().currentBuildingId).toBe(homeHallId)
    expect(getUnit().respawnRemainingSeconds).toBe(0)
    expect(getUnit().serumRevivePending).toBe(false)
    expect(getUnit().serums).toBe(1)
    expect(getUnit().freeRespawnsUsed).toBe(0)

    // 3. Use all 5 free [重生] skills, verifying 44s is still dead and 45s revives each time
    for (let i = 1; i <= 5; i++) {
      expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId }).ok).toBe(true)
      expect(getUnit().status).toBe('dead')
      expect(getUnit().respawnRemainingSeconds).toBe(45)

      engine.stepTicks(Math.round(44 / SIM_TICK_SECONDS))
      expect(getUnit().status).toBe('dead')
      expect(getUnit().respawnRemainingSeconds).toBe(1)
      expect(engine.dispatchCommand({ type: 'USE_RESPAWN_SKILL', unitId }).ok).toBe(false)

      engine.stepTicks(Math.round(1 / SIM_TICK_SECONDS))
      expect(getUnit().status).toBe('idle')
      expect(getUnit().currentBuildingId).toBe(homeHallId)
      expect(getUnit().freeRespawnsUsed).toBe(i)
    }

    // 4. After 5 free [重生] uses are exhausted, 6th death has NO 45s free respawn; only [血清] can revive (after 2s)
    expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId }).ok).toBe(true)
    expect(getUnit().status).toBe('dead')
    expect(getUnit().respawnRemainingSeconds).toBe(0)
    expect(engine.dispatchCommand({ type: 'USE_RESPAWN_SKILL', unitId }).ok).toBe(false)

    engine.stepTicks(Math.round(60 / SIM_TICK_SECONDS))
    expect(getUnit().status).toBe('dead')
    expect(getUnit().freeRespawnsUsed).toBe(5)

    // Still can revive with remaining [血清] after waiting 2 seconds
    expect(engine.dispatchCommand({ type: 'USE_SERUM', unitId }).ok).toBe(true)
    expect(getUnit().status).toBe('dead')
    expect(getUnit().respawnRemainingSeconds).toBe(2)
    engine.stepTicks(Math.round(2 / SIM_TICK_SECONDS))
    expect(getUnit().status).toBe('idle')
    expect(getUnit().serums).toBe(0)

    // With 0 free [重生] and 0 [血清], MANUAL_RESPAWN is rejected to prevent permadeath
    expect(engine.dispatchCommand({ type: 'MANUAL_RESPAWN', unitId }).ok).toBe(false)
  })

  it('enforces a 3-second cooldown after each [羽毛] speed-up use', () => {
    const tiles = createDefaultMapTiles()
    const clubs = generateClubsPreset('balanced', 777, 10)
    const rules = createDefaultRules()
    const engine = new SimulationEngine(clubs, tiles, rules, { aiEnabled: false })

    const clubId = engine.clubOrder[0]
    const unitId = engine.unitOrder.find((id) => engine.units[id].clubId === clubId)!
    const unit = engine.units[unitId]

    // Put unit in a long move so feather can be used multiple times
    unit.status = 'moving'
    unit.moveTotalSeconds = 120
    unit.moveRemainingSeconds = 120
    unit.targetBuildingId = engine.buildingOrder.find((bId) => bId !== unit.currentBuildingId)!

    const first = engine.dispatchCommand({ type: 'USE_FEATHER', unitId })
    expect(first.ok).toBe(true)
    expect(unit.featherCooldownRemaining).toBe(3)
    expect(unit.feathersUsed).toBe(1)

    // Immediate second use is blocked by 3s cooldown
    const blocked0 = engine.dispatchCommand({ type: 'USE_FEATHER', unitId })
    expect(blocked0.ok).toBe(false)
    expect(blocked0.reason).toContain('冷卻')

    // Still blocked after 2.5s
    engine.stepTicks(Math.round(2.5 / SIM_TICK_SECONDS))
    expect(unit.featherCooldownRemaining).toBeGreaterThan(0)
    expect(engine.dispatchCommand({ type: 'USE_FEATHER', unitId }).ok).toBe(false)

    // Succeeds once full 3.0s have elapsed
    engine.stepTicks(Math.round(0.5 / SIM_TICK_SECONDS))
    expect(unit.featherCooldownRemaining).toBe(0)
    const second = engine.dispatchCommand({ type: 'USE_FEATHER', unitId })
    expect(second.ok).toBe(true)
    expect(unit.feathersUsed).toBe(2)
    expect(unit.featherCooldownRemaining).toBe(3)
  })
})
