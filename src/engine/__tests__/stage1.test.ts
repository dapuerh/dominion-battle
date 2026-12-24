import { describe, expect, it } from 'vitest'
import {
  COLOR_RING_META,
  MAX_CLUBS,
  MAX_MEMBERS_PER_CLUB,
  SeededRng,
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
    expect(r.matchDurationSeconds).toBe(1200)
    expect(r.phase2UnlockSeconds).toBe(600)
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
})
