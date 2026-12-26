import {
  CLUB_COLORS_20,
  MAX_CLUBS,
  MAX_MEMBERS_PER_CLUB,
  getColorRingForRank,
  getLockedColorForRank,
} from './defaults'
import { SeededRng } from './rng'
import type {
  ClubConfig,
  FullConfigBundle,
  MemberConfig,
  MemberRole,
  PowerDistributionPreset,
  RankedClub,
  RankedMember,
} from './types'

/** Determines a member's top-5 role badge based on 1-based rank within their club */
export function getRoleForClubRank(rankInClub: number): MemberRole {
  if (rankInClub === 1 || rankInClub === 2) return 'hunter'
  if (rankInClub === 3 || rankInClub === 4) return 'breaker'
  if (rankInClub === 5) return 'bulwark'
  return 'normal'
}

/**
 * Default serum allocation by within-club power rank (for 40-member club):
 * - Rank 1: 30, Rank 2: 26, Rank 3: 22, ..., Rank 8..20: 2 (step -4 down to 2)
 * - Rank 21..30: 1 each
 * - Lowest 10 players (Rank 31..40): 0
 */
export function getDefaultSerumsForClubRank(
  rankInClub: number,
  totalMembers = MAX_MEMBERS_PER_CLUB,
): number {
  if (totalMembers > 30 && rankInClub > totalMembers - 10) return 0
  if (rankInClub > 30) return 0
  if (rankInClub >= 21) return 1
  return Math.max(2, 30 - (rankInClub - 1) * 4)
}

/** Sorts members descending by basePower and assigns 1-based rank, roles, effective serums, and deployment status */
export function rankClubMembers(
  members: readonly MemberConfig[],
  options?: Pick<ClubConfig, 'deployCount' | 'customDeployedMemberIds' | 'roleAssignments'>,
): RankedMember[] {
  const indexed = members.map((member, idx) => ({ member, idx }))
  indexed.sort((a, b) => {
    if (b.member.basePower !== a.member.basePower) {
      return b.member.basePower - a.member.basePower
    }
    return a.idx - b.idx
  })
  const total = indexed.length

  const hasCustomDeploy = Array.isArray(options?.customDeployedMemberIds)
  const customDeploySet = hasCustomDeploy
    ? new Set(options!.customDeployedMemberIds!)
    : null
  const effectiveDeployLimit =
    typeof options?.deployCount === 'number' && Number.isFinite(options.deployCount)
      ? Math.max(0, Math.min(total, Math.floor(options.deployCount)))
      : total

  const hasCustomRoles = options?.roleAssignments !== undefined
  const roleCounts: Record<'hunter' | 'breaker' | 'bulwark', number> = {
    hunter: 0,
    breaker: 0,
    bulwark: 0,
  }
  const roleCaps: Record<'hunter' | 'breaker' | 'bulwark', number> = {
    hunter: 2,
    breaker: 2,
    bulwark: 1,
  }

  return indexed.map(({ member }, i) => {
    const rankInClub = i + 1
    const serums =
      typeof member.serums === 'number' && Number.isFinite(member.serums)
        ? Math.max(0, Math.floor(member.serums))
        : getDefaultSerumsForClubRank(rankInClub, total)

    let role: MemberRole
    if (hasCustomRoles) {
      const assigned = options!.roleAssignments![member.id]
      if (assigned && roleCounts[assigned] < roleCaps[assigned]) {
        role = assigned
        roleCounts[assigned] += 1
      } else {
        role = 'normal'
      }
    } else {
      role = getRoleForClubRank(rankInClub)
    }

    const deployed = customDeploySet
      ? customDeploySet.has(member.id)
      : rankInClub <= effectiveDeployLimit

    return {
      member,
      rankInClub,
      role,
      serums,
      deployed,
    }
  })
}

/** Computes total power, global rank (1..20), locked rank color, color ring, and member roles for all clubs */
export function rankAllClubs(clubs: readonly ClubConfig[]): RankedClub[] {
  const withTotals = clubs.map((club, idx) => {
    const rankedMembers = rankClubMembers(club.members, {
      deployCount: club.deployCount,
      customDeployedMemberIds: club.customDeployedMemberIds,
      roleAssignments: club.roleAssignments,
    })
    const totalPower = club.members.reduce((sum, m) => sum + Math.max(0, m.basePower), 0)
    const deployedPower = rankedMembers.reduce(
      (sum, rm) => (rm.deployed ? sum + Math.max(0, rm.member.basePower) : sum),
      0,
    )
    const memberCount = club.members.length
    const deployedCount = rankedMembers.filter((rm) => rm.deployed).length
    const avgPower = memberCount > 0 ? Math.round(totalPower / memberCount) : 0
    return { club, idx, totalPower, deployedPower, avgPower, memberCount, deployedCount, rankedMembers }
  })

  withTotals.sort((a, b) => {
    if (b.totalPower !== a.totalPower) {
      return b.totalPower - a.totalPower
    }
    return a.idx - b.idx
  })

  return withTotals.map((item, i) => {
    const rank = i + 1
    const lockedColor = getLockedColorForRank(rank)
    return {
      club: { ...item.club, color: lockedColor },
      rank,
      totalPower: item.totalPower,
      deployedPower: item.deployedPower,
      avgPower: item.avgPower,
      memberCount: item.memberCount,
      deployedCount: item.deployedCount,
      ring: getColorRingForRank(rank),
      rankedMembers: item.rankedMembers,
    }
  })
}

/** Synchronizes every club's stored color field to the locked color corresponding to its power rank */
export function applyLockedRankColors(clubs: readonly ClubConfig[]): ClubConfig[] {
  const ranked = rankAllClubs(clubs)
  const colorById = new Map<string, string>()
  for (const rc of ranked) {
    colorById.set(rc.club.id, rc.club.color)
  }
  return clubs.map((c, idx) => ({
    ...c,
    color: colorById.get(c.id) ?? getLockedColorForRank(idx + 1),
  }))
}

/** Scales every member's basePower in a club by a percentage delta (e.g. +10 or -10) */
export function scaleClubPower(club: ClubConfig, percentDelta: number): ClubConfig {
  const factor = Math.max(0.01, 1 + percentDelta / 100)
  return {
    ...club,
    members: club.members.map((m) => ({
      ...m,
      basePower: Math.max(1, Math.round(m.basePower * factor)),
    })),
  }
}

/**
 * Refreshes every member's basePower across all 20 clubs using a fresh seed,
 * shuffling the club strength tiers so club power rankings and 4-ring matchmaking
 * placements are genuinely re-shuffled while preserving club/member identities.
 */
export function randomizeClubsMemberPower(
  clubs: readonly ClubConfig[],
  seed: number,
): ClubConfig[] {
  const rng = new SeededRng(seed)
  const tierSlots = rng.shuffle(clubs.map((_, i) => i))

  const nextClubs = clubs.map((club, idx) => {
    const slot = tierSlots[idx] ?? idx
    const t = clubs.length > 1 ? slot / (clubs.length - 1) : 0
    const clubAvgBase = 15200 - t * 9600 + rng.nextFloat(-550, 550)
    const memberOrder = rng.shuffle(club.members.map((_, mi) => mi))
    const rankPosByIndex = new Map<number, number>()
    memberOrder.forEach((origIdx, pos) => rankPosByIndex.set(origIdx, pos))

    const members: MemberConfig[] = club.members.map((m, mi) => {
      const pos = rankPosByIndex.get(mi) ?? mi
      let multiplier: number
      if (pos < 2) {
        multiplier = rng.nextFloat(1.32, 1.54)
      } else if (pos < 4) {
        multiplier = rng.nextFloat(1.18, 1.31)
      } else if (pos === 4) {
        multiplier = rng.nextFloat(1.1, 1.17)
      } else {
        multiplier = Math.max(0.55, Math.min(1.09, rng.nextGaussian(0.92, 0.13)))
      }
      return {
        ...m,
        basePower: Math.max(100, Math.round(clubAvgBase * multiplier)),
      }
    })

    return {
      ...club,
      members,
    }
  })

  return applyLockedRankColors(nextClubs)
}

const DEFAULT_CLUB_TEMPLATES: readonly { name: string; desc: string }[] = [
  { name: '蒼穹騎士團', desc: '擅長閃電突襲與雙線壓迫的精銳戰團' },
  { name: '赤焰遠征軍', desc: '高爆發攻城編隊，專精破陣搶點' },
  { name: '白銀議會', desc: '紀律嚴明的陣地推進型社團' },
  { name: '玄鐵衛隊', desc: '以高精力輪替與死守大廳著稱' },
  { name: '拂曉先鋒', desc: '開局極速鋪地，搶佔戰略部核心' },
  { name: '霜狼聯盟', desc: '機動游擊部隊，擅長切斷敵方補給線' },
  { name: '金獅軍團', desc: '重視英靈殿正面決戰的傳統勁旅' },
  { name: '翡翠守望', desc: '穩紮穩打的資源與領地控管者' },
  { name: '烈日近衛', desc: '高戰集中火力突破防線的強攻派' },
  { name: '暮光游騎', desc: '善用羽毛奇襲與側翼牽制的奇兵' },
  { name: '怒濤艦隊', desc: '擅長圍點打援與中期節奏轉換' },
  { name: '磐石兄弟會', desc: '堅韌防守反擊，擅打後期消耗戰' },
  { name: '星火同盟', desc: '全員高出席率的人海壓制型社團' },
  { name: '黑曜戰盟', desc: '專注第 10 分鐘後斬首戰術的暗影部隊' },
  { name: '青嵐社', desc: '靈活應變的中堅勢力，擅長撿漏尾刀' },
  { name: '緋紅十字', desc: '敢於以弱博強的熱血決戰派' },
  { name: '北境長城', desc: '偏重邊境防禦與聯防協作的組織' },
  { name: '黃金羅盤', desc: '精密計算路徑與時間差的戰術學派' },
  { name: '荒原獵手', desc: '專精單點伏擊與高戰獵影運用' },
  { name: '黎明旅團', desc: '新銳挑戰者社團，潛力十足' },
]

const MEMBER_PREFIXES = [
  '凌風', '破曉', '霜刃', '赤霄', '玄影', '孤鴻', '烈陽', '滄海',
  '逐月', '驚雷', '墨羽', '青鋒', '鐵騎', '星河', '流火', '斷浪',
  '銀槍', '飛霜', '焚天', '夜梟', '龍吟', '蒼狼', '金甲', '碧落',
  '疾風', '碎星', '寒芒', '赤羽', '玄冥', '熾焰', '嵐影', '曜石',
]

const MEMBER_SUFFIXES = [
  '行者', '之刃', '戰將', '衛士', '射手', '騎士', '先鋒', '劍豪',
  '統帥', '斥候', '破軍', '守望', '狂獅', '飛鷹', '遊俠', '長風',
]

/**
 * Deterministically generates 20 clubs with configurable power gradient presets.
 * - balanced: all 20 clubs tightly clustered around ~10,000 avg power/member
 * - tiered: clear ladder from Tier 1 (~14,500) down to Tier 4 (~5,500)
 * - superpower: 2 mega-superpowers (~21,000), 4 contenders (~13,500), 14 mid/lower clubs (~7,000-10,000)
 */
export function generateClubsPreset(
  preset: PowerDistributionPreset,
  seed: number,
  membersPerClub: number = MAX_MEMBERS_PER_CLUB,
): ClubConfig[] {
  const rng = new SeededRng(seed)
  const count = Math.max(1, Math.min(MAX_MEMBERS_PER_CLUB, Math.floor(membersPerClub)))
  const clubs: ClubConfig[] = []

  for (let c = 0; c < MAX_CLUBS; c++) {
    const tpl = DEFAULT_CLUB_TEMPLATES[c]
    let clubAvgBase: number

    if (preset === 'balanced') {
      // Narrow spread: ~9,600 .. 10,800 per member
      clubAvgBase = 10200 + rng.nextFloat(-600, 600)
    } else if (preset === 'tiered') {
      // Smooth staircase from 15,000 down to 5,500
      const t = c / (MAX_CLUBS - 1)
      clubAvgBase = 15000 - t * 9500 + rng.nextFloat(-350, 350)
    } else {
      // Superpower distribution: 2 titans, 4 strong, 8 mid, 6 developing
      if (c < 2) {
        clubAvgBase = 21500 - c * 1200 + rng.nextFloat(-400, 400)
      } else if (c < 6) {
        clubAvgBase = 14200 - (c - 2) * 650 + rng.nextFloat(-350, 350)
      } else if (c < 14) {
        clubAvgBase = 10400 - (c - 6) * 350 + rng.nextFloat(-300, 300)
      } else {
        clubAvgBase = 7400 - (c - 14) * 300 + rng.nextFloat(-250, 250)
      }
    }

    const members: MemberConfig[] = []
    for (let m = 0; m < count; m++) {
      // Within-club power curve: top 5 aces naturally stand out, rest follow smooth bell curve
      let multiplier: number
      if (m < 2) {
        // Hunters (top 2)
        multiplier = rng.nextFloat(1.32, 1.52)
      } else if (m < 4) {
        // Breakers (rank 3-4)
        multiplier = rng.nextFloat(1.18, 1.31)
      } else if (m === 4) {
        // Bulwark (rank 5)
        multiplier = rng.nextFloat(1.1, 1.17)
      } else {
        multiplier = Math.max(0.55, Math.min(1.09, rng.nextGaussian(0.92, 0.12)))
      }

      const basePower = Math.max(100, Math.round(clubAvgBase * multiplier))
      const prefix = MEMBER_PREFIXES[(c * 7 + m * 3) % MEMBER_PREFIXES.length]
      const suffix = MEMBER_SUFFIXES[(c * 5 + m) % MEMBER_SUFFIXES.length]
      const serial = String(m + 1).padStart(2, '0')

      members.push({
        id: `c${c + 1}-m${m + 1}`,
        name: `${prefix}${suffix}${serial}`,
        basePower,
      })
    }

    clubs.push({
      id: `club-${c + 1}`,
      name: tpl.name,
      color: CLUB_COLORS_20[c % CLUB_COLORS_20.length],
      description: tpl.desc,
      members,
    })
  }

  return applyLockedRankColors(clubs)
}

export interface CsvParseResult {
  members: MemberConfig[]
  skippedLines: number
  warnings: string[]
}

/**
 * Parses a combat power string into an integer.
 * Supports plain numbers (with optional commas/spaces) as well as Traditional/Simplified Chinese units:
 * - "110億" / "110亿" => 11,000,000,000
 * - "110025萬" / "110025万" => 1,100,250,000
 * - "11億25萬" => 1,100,250,000
 */
export function parsePowerValue(raw: string): number {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/[,\s_]/g, '').trim()
  if (!cleaned) return NaN

  // Combined "X億Y萬" / "X亿Y万"
  const comboMatch = cleaned.match(/^([0-9]+(?:\.[0-9]+)?)[億亿]([0-9]+(?:\.[0-9]+)?)[萬万]?$/)
  if (comboMatch) {
    const yi = Number(comboMatch[1])
    const wan = Number(comboMatch[2])
    if (Number.isFinite(yi) && Number.isFinite(wan)) {
      return Math.round(yi * 100_000_000 + wan * 10_000)
    }
  }

  // Pure "X億" / "X亿"
  const yiMatch = cleaned.match(/^([0-9]+(?:\.[0-9]+)?)[億亿]$/)
  if (yiMatch) {
    const val = Number(yiMatch[1])
    return Number.isFinite(val) ? Math.round(val * 100_000_000) : NaN
  }

  // Pure "X萬" / "X万"
  const wanMatch = cleaned.match(/^([0-9]+(?:\.[0-9]+)?)[萬万]$/)
  if (wanMatch) {
    const val = Number(wanMatch[1])
    return Number.isFinite(val) ? Math.round(val * 10_000) : NaN
  }

  const num = Number(cleaned)
  return Number.isFinite(num) ? Math.round(num) : NaN
}

/** Splits a single CSV/TSV line respecting double-quoted fields, commas, Chinese commas, and tabs */
function splitCsvRow(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
      continue
    }
    if (!inQuotes && (ch === ',' || ch === '\t' || ch === '，')) {
      result.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  result.push(current.trim())
  return result
}

/**
 * Parses pasted or uploaded CSV / TSV / plain text lines into MemberConfig records for a single club.
 * Supported row formats (optional 3rd column for serums):
 *   - "成員名稱, 基礎戰力, 血清數量"
 *   - "玩家名稱, 110億, 10"
 *   - "玩家名稱\t110025萬"
 *   - "玩家名稱 12500"
 */
export function parseSingleClubCsv(rawText: string, clubId: string): CsvParseResult {
  const cleanedText = rawText.replace(/^\uFEFF/, '')
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  const members: MemberConfig[] = []
  const warnings: string[] = []
  let skippedLines = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let parts = splitCsvRow(line).filter((p, idx) => idx < 3 || p.length > 0)
    if (parts.length < 2) {
      const wsMatch = line.match(/^(.+?)\s+([0-9]+(?:\.[0-9]+)?(?:[億亿萬万])?)(?:\s+([0-9]+))?$/)
      if (wsMatch) {
        parts = wsMatch[3] !== undefined
          ? [wsMatch[1].trim(), wsMatch[2].trim(), wsMatch[3].trim()]
          : [wsMatch[1].trim(), wsMatch[2].trim()]
      }
    }

    if (parts.length < 2) {
      skippedLines++
      warnings.push(`第 ${i + 1} 行格式無法解析：「${line}」`)
      continue
    }

    const name = parts[0]
    const parsedPower = parsePowerValue(parts[1])

    // Silently skip obvious header rows (Traditional or Simplified)
    if (!Number.isFinite(parsedPower) || parsedPower <= 0) {
      if (i === 0 && /戰力|战力|power|名稱|名称|name|成員|成员/i.test(line)) {
        continue
      }
      skippedLines++
      warnings.push(`第 ${i + 1} 行戰力數值無效：「${parts[1]}」`)
      continue
    }

    // Ignore 41st+ members for the club
    if (members.length >= MAX_MEMBERS_PER_CLUB) {
      continue
    }

    let serums: number | undefined
    if (parts[2] !== undefined && parts[2].trim() !== '') {
      const parsedSerums = Number(parts[2].replace(/[,\s_]/g, ''))
      if (Number.isFinite(parsedSerums) && parsedSerums >= 0) {
        serums = Math.floor(parsedSerums)
      }
    }

    members.push({
      id: `${clubId}-imp-${Date.now()}-${i}`,
      name: name.slice(0, 32),
      basePower: Math.max(1, parsedPower),
      ...(serums !== undefined ? { serums } : {}),
    })
  }

  return {
    members,
    skippedLines,
    warnings,
  }
}

export interface MultiClubCsvResult {
  clubsByName: Map<string, MemberConfig[]>
  skippedLines: number
  ignoredOverflowCount: number
  warnings: string[]
}

/**
 * Parses 4-column (or 3-column) CSV for batch importing across clubs:
 * "社團名稱, 成員名稱, 基礎戰力, 血清數量"
 * - Supports Traditional & Simplified Chinese headers and values.
 * - Supports Chinese combat power units (e.g. "110億" => 11,000,000,000; "110025萬" => 1,100,250,000).
 * - If a club has < 40 rows, only those members are kept (remaining slots stay empty).
 * - If a club has > 40 rows, entries from the 41st member onward are ignored.
 */
export function parseMultiClubCsv(rawText: string): MultiClubCsvResult {
  const cleanedText = rawText.replace(/^\uFEFF/, '')
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  const clubsByName = new Map<string, MemberConfig[]>()
  const warnings: string[] = []
  let skippedLines = 0
  let ignoredOverflowCount = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const parts = splitCsvRow(line)
    if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) {
      if (i === 0 && /社團|社团|club|戰力|战力|power|成員|成员/i.test(line)) continue
      skippedLines++
      warnings.push(`第 ${i + 1} 行欄位不足（需為：社團名稱, 成員名稱, 基礎戰力, 血清數量）`)
      continue
    }

    const [clubName, memberName, rawPower, rawSerums] = parts
    const power = parsePowerValue(rawPower)
    if (!Number.isFinite(power) || power <= 0) {
      if (i === 0 && /戰力|战力|power|基礎|基础/i.test(rawPower)) continue
      skippedLines++
      warnings.push(`第 ${i + 1} 行戰力數值無效：「${rawPower}」`)
      continue
    }

    const list = clubsByName.get(clubName) ?? []
    if (list.length >= MAX_MEMBERS_PER_CLUB) {
      // Directly ignore 41st+ members for the same club
      ignoredOverflowCount++
      continue
    }

    let serums: number | undefined
    if (rawSerums !== undefined && rawSerums.trim() !== '') {
      const parsedSerums = Number(rawSerums.replace(/[,\s_]/g, ''))
      if (Number.isFinite(parsedSerums) && parsedSerums >= 0) {
        serums = Math.floor(parsedSerums)
      }
    }

    list.push({
      id: `imp-${Date.now()}-${i}`,
      name: memberName.slice(0, 32),
      basePower: Math.max(1, power),
      ...(serums !== undefined ? { serums } : {}),
    })
    clubsByName.set(clubName, list)
  }

  return { clubsByName, skippedLines, ignoredOverflowCount, warnings }
}

/** Exports all 20 clubs & members as UTF-8 CSV (社團名稱,成員名稱,基礎戰力,血清數量) */
export function exportClubsToCsv(clubs: readonly ClubConfig[]): string {
  const rows = ['社團名稱,成員名稱,基礎戰力,血清數量']
  for (const club of clubs) {
    const ranked = rankClubMembers(club.members)
    for (const { member, serums } of ranked) {
      const safeClub = club.name.replace(/,/g, ' ')
      const safeMember = member.name.replace(/,/g, ' ')
      rows.push(`${safeClub},${safeMember},${member.basePower},${serums}`)
    }
  }
  return rows.join('\n')
}

const VALID_TERRAINS = new Set(['plain', 'water', 'forest'])
const VALID_REGIONS = new Set([
  'center',
  'north',
  'northeast',
  'southeast',
  'south',
  'southwest',
  'northwest',
])
const VALID_BUILDING_TYPES = new Set([
  'valhalla',
  'club_hall',
  'strategic',
  'fortress',
  'clocktower',
  'dorm',
])

/** Validates an imported FullConfigBundle JSON payload */
export function validateConfigBundle(raw: unknown): {
  valid: boolean
  bundle?: FullConfigBundle
  error?: string
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'JSON 根物件格式不正確' }
  }
  const obj = raw as Record<string, unknown>

  // Header / metadata validation
  if (obj.schemaVersion !== 1) {
    return { valid: false, error: '缺少或無效的檔案標頭 (schemaVersion)' }
  }
  if (typeof obj.exportedAt !== 'string' || !obj.exportedAt.trim()) {
    return { valid: false, error: '缺少檔案匯出時間標頭 (exportedAt)' }
  }
  if (obj.title !== undefined && typeof obj.title !== 'string') {
    return { valid: false, error: '檔案標題欄位 (title) 格式錯誤' }
  }

  // Clubs & members validation
  if (!Array.isArray(obj.clubs) || obj.clubs.length !== MAX_CLUBS) {
    return { valid: false, error: `社團數量必須恰好為 ${MAX_CLUBS} 組` }
  }

  // Rules validation
  if (!obj.rules || typeof obj.rules !== 'object' || Array.isArray(obj.rules)) {
    return { valid: false, error: '缺少全域規則設定 (rules)' }
  }
  const rulesObj = obj.rules as Record<string, unknown>
  const requiredPositiveRuleNumbers = [
    'matchDurationSeconds',
    'moveSecondsPerHex',
    'initialStamina',
    'freeRespawnSeconds',
  ] as const
  for (const key of requiredPositiveRuleNumbers) {
    const val = rulesObj[key]
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
      return { valid: false, error: `全域規則參數 ${key} 缺失或無效` }
    }
  }
  if (!rulesObj.buildings || typeof rulesObj.buildings !== 'object' || Array.isArray(rulesObj.buildings)) {
    return { valid: false, error: '缺少建築物規則設定 (rules.buildings)' }
  }

  const sanitizedClubs: ClubConfig[] = []
  for (let i = 0; i < obj.clubs.length; i++) {
    const c = obj.clubs[i] as Record<string, unknown>
    if (
      !c ||
      typeof c !== 'object' ||
      Array.isArray(c) ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      !Array.isArray(c.members) ||
      c.members.length === 0
    ) {
      return { valid: false, error: `第 ${i + 1} 個社團資料結構損毀` }
    }
    const members: MemberConfig[] = []
    const rawMembers = c.members.slice(0, MAX_MEMBERS_PER_CLUB)
    for (let idx = 0; idx < rawMembers.length; idx++) {
      const mo = rawMembers[idx] as Record<string, unknown>
      if (
        !mo ||
        typeof mo !== 'object' ||
        Array.isArray(mo) ||
        typeof mo.name !== 'string' ||
        !mo.name.trim() ||
        typeof mo.basePower !== 'number' ||
        !Number.isFinite(mo.basePower) ||
        mo.basePower <= 0
      ) {
        return { valid: false, error: `第 ${i + 1} 個社團的第 ${idx + 1} 位成員參數錯誤` }
      }
      if (mo.serums !== undefined && (typeof mo.serums !== 'number' || !Number.isFinite(mo.serums) || mo.serums < 0)) {
        return { valid: false, error: `第 ${i + 1} 個社團的第 ${idx + 1} 位成員血清參數錯誤` }
      }
      const parsedSerums =
        typeof mo.serums === 'number' && Number.isFinite(mo.serums)
          ? Math.max(0, Math.floor(mo.serums))
          : undefined
      members.push({
        id: typeof mo.id === 'string' && mo.id ? mo.id : `club-${i + 1}-m-${idx + 1}`,
        name: mo.name.trim(),
        basePower: Math.max(1, Math.round(mo.basePower)),
        ...(parsedSerums !== undefined ? { serums: parsedSerums } : {}),
      })
    }
    sanitizedClubs.push({
      id: typeof c.id === 'string' && c.id ? c.id : `club-${i + 1}`,
      name: c.name.trim(),
      color: typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color)
        ? c.color
        : CLUB_COLORS_20[i % CLUB_COLORS_20.length],
      description: typeof c.description === 'string' ? c.description : '',
      members,
    })
  }

  // Optional mapTiles validation
  if (obj.mapTiles !== undefined) {
    if (!Array.isArray(obj.mapTiles) || obj.mapTiles.length === 0) {
      return { valid: false, error: '地圖資料 (mapTiles) 格式錯誤或為空' }
    }
    for (let i = 0; i < obj.mapTiles.length; i++) {
      const tile = obj.mapTiles[i] as Record<string, unknown>
      if (
        !tile ||
        typeof tile !== 'object' ||
        Array.isArray(tile) ||
        typeof tile.q !== 'number' ||
        !Number.isInteger(tile.q) ||
        typeof tile.r !== 'number' ||
        !Number.isInteger(tile.r) ||
        typeof tile.terrain !== 'string' ||
        !VALID_TERRAINS.has(tile.terrain) ||
        typeof tile.region !== 'string' ||
        !VALID_REGIONS.has(tile.region)
      ) {
        return { valid: false, error: `地圖第 ${i + 1} 格參數錯誤或損毀` }
      }
      if (tile.building !== undefined) {
        const b = tile.building as Record<string, unknown>
        if (
          !b ||
          typeof b !== 'object' ||
          Array.isArray(b) ||
          typeof b.id !== 'string' ||
          !b.id.trim() ||
          typeof b.name !== 'string' ||
          !b.name.trim() ||
          typeof b.type !== 'string' ||
          !VALID_BUILDING_TYPES.has(b.type)
        ) {
          return { valid: false, error: `地圖第 ${i + 1} 格建築參數錯誤或損毀` }
        }
      }
    }
  }

  return {
    valid: true,
    bundle: {
      schemaVersion: 1,
      ...(typeof obj.title === 'string' && obj.title.trim() ? { title: obj.title.trim() } : {}),
      exportedAt: obj.exportedAt.trim(),
      clubs: applyLockedRankColors(sanitizedClubs),
      rules: obj.rules as FullConfigBundle['rules'],
      mapTiles: Array.isArray(obj.mapTiles)
        ? (obj.mapTiles as FullConfigBundle['mapTiles'])
        : undefined,
    },
  }
}
