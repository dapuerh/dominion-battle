import { describe, expect, it } from 'vitest'
import {
  COLOR_RING_META,
  MAX_CLUBS,
  MAX_MEMBERS_PER_CLUB,
  SeededRng,
  clampMatchDurationSeconds,
  computeSafePeriodSeconds,
  createDefaultMapTiles,
  createDefaultRules,
  exportClubsToCsv,
  generateClubsPreset,
  getColorRingForRank,
  parseMultiClubCsv,
  parseSingleClubCsv,
  rankAllClubs,
  rankClubMembers,
  scaleClubPower,
  validateConfigBundle,
} from '../index'

describe('Stage 1 Core Engine', () => {
  it('SeededRng produces bit-for-bit identical sequences for the same seed', () => {
    const a = new SeededRng(424242)
    const b = new SeededRng(424242)
    for (let i = 0; i < 50; i++) {
      expect(a.next()).toBe(b.next())
    }
    const snap = a.getState()
    const restored = SeededRng.fromState(snap)
    for (let i = 0; i < 20; i++) {
      expect(a.next()).toBe(restored.next())
    }
  })

  it('assigns exact Top-5 roles (獵影 1-2, 破陣 3-4, 鐵壁 5, 常規 6+)', () => {
    const members = [
      { id: 'm1', name: 'A', basePower: 5000 },
      { id: 'm2', name: 'B', basePower: 18000 },
      { id: 'm3', name: 'C', basePower: 14000 },
      { id: 'm4', name: 'D', basePower: 16000 },
      { id: 'm5', name: 'E', basePower: 12000 },
      { id: 'm6', name: 'F', basePower: 10000 },
    ]
    const ranked = rankClubMembers(members)
    expect(ranked.map((r) => r.member.name)).toEqual(['B', 'D', 'C', 'E', 'F', 'A'])
    expect(ranked.map((r) => r.role)).toEqual([
      'hunter',
      'hunter',
      'breaker',
      'breaker',
      'bulwark',
      'normal',
    ])
  })

  it('maps ranks 1..20 to the exact 4 color rings per spec', () => {
    for (const [ring, meta] of Object.entries(COLOR_RING_META)) {
      for (const r of meta.ranks) {
        expect(getColorRingForRank(r)).toBe(ring)
      }
      expect(meta.halls).toHaveLength(5)
    }
  })

  it('generates 20 clubs × 40 members (800 total) deterministically across all 3 presets', () => {
    for (const preset of ['balanced', 'tiered', 'superpower'] as const) {
      const c1 = generateClubsPreset(preset, 20260401, 40)
      const c2 = generateClubsPreset(preset, 20260401, 40)
      expect(c1).toEqual(c2)
      expect(c1).toHaveLength(MAX_CLUBS)
      const totalPlayers = c1.reduce((acc, c) => acc + c.members.length, 0)
      expect(totalPlayers).toBe(MAX_CLUBS * MAX_MEMBERS_PER_CLUB)

      const ranked = rankAllClubs(c1)
      expect(ranked[0].rank).toBe(1)
      expect(ranked[19].rank).toBe(20)
      expect(ranked[0].totalPower).toBeGreaterThanOrEqual(ranked[19].totalPower)
    }

    // Superpower preset should have a significantly larger top-to-bottom spread than balanced
    const balancedRanked = rankAllClubs(generateClubsPreset('balanced', 99))
    const superRanked = rankAllClubs(generateClubsPreset('superpower', 99))
    const balRatio = balancedRanked[0].totalPower / balancedRanked[19].totalPower
    const supRatio = superRanked[0].totalPower / superRanked[19].totalPower
    expect(supRatio).toBeGreaterThan(balRatio * 1.8)
  })

  it('scales club power accurately and respects minimum 1', () => {
    const clubs = generateClubsPreset('balanced', 123, 5)
    const before = clubs[0].members.map((m) => m.basePower)
    const scaledUp = scaleClubPower(clubs[0], 10)
    expect(scaledUp.members[0].basePower).toBe(Math.round(before[0] * 1.1))
    const scaledDown = scaleClubPower(clubs[0], -10)
    expect(scaledDown.members[0].basePower).toBe(Math.round(before[0] * 0.9))
  })

  it('parses single-club & multi-club CSV and round-trips export/import', () => {
    const single = parseSingleClubCsv('名稱,戰力\n凌風,15000\n破曉\t12000\n玄影 9800', 'club-1')
    expect(single.members).toHaveLength(3)
    expect(single.members[0].basePower).toBe(15000)
    expect(single.members[2].name).toBe('玄影')

    const clubs = generateClubsPreset('tiered', 7, 10)
    const csv = exportClubsToCsv(clubs)
    const multi = parseMultiClubCsv(csv)
    expect(multi.clubsByName.size).toBe(20)
    expect(multi.clubsByName.get(clubs[0].name)).toHaveLength(10)

    const bundle = {
      schemaVersion: 1 as const,
      exportedAt: new Date().toISOString(),
      clubs,
      rules: createDefaultRules(),
    }
    const validation = validateConfigBundle(bundle)
    expect(validation.valid).toBe(true)
    expect(validation.bundle?.clubs).toHaveLength(20)
  })

  it('matches default game rules strictly to specification', () => {
    const r = createDefaultRules()
    expect(r.matchDurationSeconds).toBe(1800)
    expect(r.phase2UnlockSeconds).toBe(600)
    expect(clampMatchDurationSeconds(1200)).toBe(1800)
    expect(clampMatchDurationSeconds(12000)).toBe(10800)
    expect(computeSafePeriodSeconds(1800)).toBe(600)
    expect(computeSafePeriodSeconds(2400)).toBe(800)
    expect(computeSafePeriodSeconds(10800)).toBe(3600)
    expect(r.moveSecondsPerHex).toBe(25)
    expect(r.initialFeathers).toBe(300)
    expect(r.featherNormalReduction).toBe(0.5)
    expect(r.featherHunterReduction).toBe(0.75)
    expect(r.featherDisableUnderSeconds).toBe(9)
    expect(r.buildings.valhalla).toMatchObject({ hp: 180, points: 15 })
    expect(r.buildings.club_hall).toMatchObject({ hp: 150, points: 3 })
    expect(r.buildings.strategic).toMatchObject({ hp: 120, points: 7 })
    expect(r.buildings.fortress).toMatchObject({ hp: 120, points: 2 })
    expect(r.buildings.clocktower).toMatchObject({ hp: 60, points: 3 })
    expect(r.buildings.dorm).toMatchObject({ hp: 35, points: 1 })
    expect(r.freeRespawnSeconds).toBe(45)
    expect(r.freeRespawnLimit).toBe(5)
  })

  it('rejects malformed, missing-header, or corrupted JSON config bundles', () => {
    const validClubs = generateClubsPreset('tiered', 7, 10)
    const validRules = createDefaultRules()

    // Missing schemaVersion header
    expect(
      validateConfigBundle({
        exportedAt: new Date().toISOString(),
        clubs: validClubs,
        rules: validRules,
      }).valid,
    ).toBe(false)

    // Missing exportedAt header
    expect(
      validateConfigBundle({
        schemaVersion: 1,
        clubs: validClubs,
        rules: validRules,
      }).valid,
    ).toBe(false)

    // Corrupted member basePower
    const brokenClubs = validClubs.map((c, idx) =>
      idx === 0
        ? { ...c, members: [{ ...c.members[0], basePower: -100 }] }
        : c,
    )
    expect(
      validateConfigBundle({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        clubs: brokenClubs,
        rules: validRules,
      }).valid,
    ).toBe(false)

    // Missing rules.buildings
    expect(
      validateConfigBundle({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        clubs: validClubs,
        rules: { matchDurationSeconds: 1200 },
      }).valid,
    ).toBe(false)

    // Corrupted mapTiles entry
    expect(
      validateConfigBundle({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        clubs: validClubs,
        rules: validRules,
        mapTiles: [{ q: 'bad', r: 0, terrain: 'plain', region: 'center' }],
      }).valid,
    ).toBe(false)
  })

  it('imports 4-column CSV with 億/萬 power units, <40 empty slots, >40 ignore, and bidirectional Trad/Simp conversion', async () => {
    const { parsePowerValue } = await import('../clubs')
    const { formatClubPowerYi, formatNumber } = await import('../../utils/io')
    const { localizeText } = await import('../../utils/i18n')

    // 1. Power parsing & display formatting
    expect(parsePowerValue('110億')).toBe(11_000_000_000)
    expect(parsePowerValue('110亿')).toBe(11_000_000_000)
    expect(parsePowerValue('110025萬')).toBe(1_100_250_000)
    expect(parsePowerValue('110025万')).toBe(1_100_250_000)
    expect(formatNumber(11_000_000_000)).toBe('110億')
    expect(formatNumber(1_100_250_000)).toBe('110025萬')
    expect(formatClubPowerYi(11_000_000_000)).toBe('110億')
    expect(formatClubPowerYi(1_100_250_000)).toBe('11億')
    expect(formatClubPowerYi(12_150_000_000)).toBe('121.5億')
    expect(formatClubPowerYi(560_000)).toBe('0.0056億')

    // 2. Bidirectional Traditional <-> Simplified conversion
    expect(localizeText('苍穹骑士团', 'zh-TW')).toBe('蒼穹騎士團')
    expect(localizeText('凌风行者', 'zh-TW')).toBe('凌風行者')
    expect(localizeText('110亿', 'zh-TW')).toBe('110億')
    expect(localizeText('110025万', 'zh-TW')).toBe('110025萬')
    expect(localizeText('蒼穹騎士團', 'zh-CN')).toBe('苍穹骑士团')
    expect(localizeText('110億', 'zh-CN')).toBe('110亿')
    expect(localizeText('110025萬', 'zh-CN')).toBe('110025万')
    // Ensure exact error alert string is untouched in zh-TW
    expect(localizeText('此文件無法打開，請檢查文件是否參數錯誤或損毀。', 'zh-TW')).toBe(
      '此文件無法打開，請檢查文件是否參數錯誤或損毀。',
    )

    // 3. 4-column CSV: Club A has 3 members (< 40 -> leaves remaining 37 slots empty),
    //    Club B has 45 members (> 40 -> directly ignores 41st..45th rows)
    const rows = [
      '\uFEFF社团名称,成员名称,基础战力,血清数量',
      '苍穹骑士团,凌风战将,110亿,30',
      '苍穹骑士团,破晓之刃,110025万,26',
      '苍穹骑士团,玄影卫士,"15,400",0',
    ]
    for (let i = 1; i <= 45; i++) {
      rows.push(`赤焰遠征軍,遠征成員${i},${10000 + i * 100},${i % 5}`)
    }
    const res = parseMultiClubCsv(rows.join('\n'))
    expect(res.clubsByName.size).toBe(2)
    const clubA = res.clubsByName.get('苍穹骑士团')!
    const clubB = res.clubsByName.get('赤焰遠征軍')!
    expect(clubA).toHaveLength(3)
    expect(clubA[0]).toMatchObject({ name: '凌风战将', basePower: 11_000_000_000, serums: 30 })
    expect(clubA[1]).toMatchObject({ name: '破晓之刃', basePower: 1_100_250_000, serums: 26 })
    expect(clubA[2]).toMatchObject({ name: '玄影卫士', basePower: 15400, serums: 0 })
    expect(clubB).toHaveLength(40)
    expect(clubB[39].name).toBe('遠征成員40')
    expect(res.ignoredOverflowCount).toBe(5)
  })

  it('supports deployCount (benches lowest basePower members), customDeployedMemberIds, and custom Hunter/Breaker/Bulwark roleAssignments with strict caps', async () => {
    const { SimulationEngine } = await import('../simulation')
    const tiles = createDefaultMapTiles()
    const rules = createDefaultRules()
    const clubs = generateClubsPreset('balanced', 909, 40)

    // 1. Set Club #1 deployCount = 35 -> lowest 5 by basePower are NOT deployed, SimulationEngine spawns 35 units for Club #1
    const c1 = clubs[0]
    const rankedDefault = rankAllClubs(clubs).find((rc) => rc.club.id === c1.id)!
    const lowest5Ids = rankedDefault.rankedMembers.slice(35).map((rm) => rm.member.id)

    const clubs35 = clubs.map((c) => (c.id === c1.id ? { ...c, deployCount: 35 } : c))
    const ranked35 = rankAllClubs(clubs35).find((rc) => rc.club.id === c1.id)!
    const expectedTop35Power = rankedDefault.rankedMembers
      .slice(0, 35)
      .reduce((sum, rm) => sum + rm.member.basePower, 0)
    expect(ranked35.deployedCount).toBe(35)
    expect(ranked35.totalPower).toBe(rankedDefault.totalPower)
    expect(ranked35.deployedPower).toBe(expectedTop35Power)
    expect(ranked35.deployedPower).toBeLessThan(ranked35.totalPower)
    for (const id of lowest5Ids) {
      expect(ranked35.rankedMembers.find((rm) => rm.member.id === id)?.deployed).toBe(false)
    }

    const sim35 = new SimulationEngine(clubs35, tiles, rules, { aiEnabled: false })
    const c1Spawned = Object.values(sim35.units).filter((u) => u.clubId === c1.id)
    expect(c1Spawned).toHaveLength(35)
    expect(sim35.clubs[c1.id].totalBasePower).toBe(rankedDefault.totalPower)
    for (const id of lowest5Ids) {
      expect(sim35.units[id]).toBeUndefined()
    }

    // 2. Custom deployed member IDs -> only those specific members deploy; totalPower unchanged, deployedPower reflects picks
    const pick3Ids = [
      rankedDefault.rankedMembers[0].member.id,
      rankedDefault.rankedMembers[10].member.id,
      rankedDefault.rankedMembers[39].member.id,
    ]
    const expectedPick3Power =
      rankedDefault.rankedMembers[0].member.basePower +
      rankedDefault.rankedMembers[10].member.basePower +
      rankedDefault.rankedMembers[39].member.basePower
    const clubsCustomDeploy = clubs.map((c) =>
      c.id === c1.id
        ? { ...c, deployCount: 3, customDeployedMemberIds: pick3Ids }
        : c,
    )
    const rankedCustom = rankAllClubs(clubsCustomDeploy).find((rc) => rc.club.id === c1.id)!
    expect(rankedCustom.totalPower).toBe(rankedDefault.totalPower)
    expect(rankedCustom.deployedPower).toBe(expectedPick3Power)
    const simCustom = new SimulationEngine(clubsCustomDeploy, tiles, rules, { aiEnabled: false })
    const c1CustomSpawned = Object.values(simCustom.units).filter((u) => u.clubId === c1.id)
    expect(c1CustomSpawned.map((u) => u.id).sort()).toEqual([...pick3Ids].sort())
    expect(simCustom.clubs[c1.id].totalBasePower).toBe(rankedDefault.totalPower)

    // 3. Custom roleAssignments -> reassigns Hunter/Breaker/Bulwark to lower-ranked members while enforcing caps (2/2/1)
    const m6 = rankedDefault.rankedMembers[5].member.id
    const m7 = rankedDefault.rankedMembers[6].member.id
    const m8 = rankedDefault.rankedMembers[7].member.id
    const m9 = rankedDefault.rankedMembers[8].member.id
    const m10 = rankedDefault.rankedMembers[9].member.id
    const m11 = rankedDefault.rankedMembers[10].member.id
    const clubsCustomRoles = clubs.map((c) =>
      c.id === c1.id
        ? {
            ...c,
            roleAssignments: {
              [m6]: 'hunter' as const,
              [m7]: 'hunter' as const,
              [m8]: 'hunter' as const, // 3rd hunter exceeds cap 2 -> must be demoted to normal!
              [m9]: 'breaker' as const,
              [m10]: 'breaker' as const,
              [m11]: 'bulwark' as const,
            },
          }
        : c,
    )
    const rankedRoles = rankAllClubs(clubsCustomRoles).find((rc) => rc.club.id === c1.id)!
    const roleOf = (id: string) =>
      rankedRoles.rankedMembers.find((rm) => rm.member.id === id)?.role
    expect(roleOf(rankedDefault.rankedMembers[0].member.id)).toBe('normal')
    expect(roleOf(m6)).toBe('hunter')
    expect(roleOf(m7)).toBe('hunter')
    expect(roleOf(m8)).toBe('normal') // strictly capped at 2 hunters!
    expect(roleOf(m9)).toBe('breaker')
    expect(roleOf(m10)).toBe('breaker')
    expect(roleOf(m11)).toBe('bulwark')
  })
})
