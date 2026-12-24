import { getClubRelationToFocus } from './diplomacy'
import type { SimulationEngine } from './simulation'
import type { DiplomacyRelation, MemberRole } from './types'

export interface ClubAnalyticsRow {
  rank: number
  clubId: string
  name: string
  color: string
  diplomacy: DiplomacyRelation | 'self'
  score: number
  heldBuildings: number
  eliminated: boolean
  survivalSeconds: number
  totalKills: number
  totalDeaths: number
  totalSiegeHits: number
  totalFeathersUsed: number
  totalSerumsUsed: number
}

export interface PlayerAnalyticsRow {
  rank: number
  unitId: string
  name: string
  clubId: string
  clubName: string
  clubColor: string
  role: MemberRole
  basePower: number
  personalScore: number
  kills: number
  deaths: number
  siegeHits: number
  feathersUsed: number
  serumsUsed: number
  freeRespawnsUsed: number
  finalStamina: number
}

export interface MatchAnalyticsReport {
  generatedAt: string
  seed: number
  matchDurationSeconds: number
  elapsedSeconds: number
  finishReason: 'time_up' | 'last_club_standing' | 'in_progress'
  survivingClubCount: number
  eliminatedClubCount: number
  valhallaCaptures: number
  averageAliveStamina: number
  totalPvpResolved: number
  totalSiegeHits: number
  totalBuildingCaptures: number
  totalFeathersUsed: number
  totalSerumsUsed: number
  clubRankings: ClubAnalyticsRow[]
  playerRankings: PlayerAnalyticsRow[]
}

/** Builds a complete balance & leaderboard analytics snapshot from a SimulationEngine */
export function buildMatchAnalyticsReport(engine: SimulationEngine): MatchAnalyticsReport {
  const clubRowsRaw = engine.clubOrder.map((id) => {
    const c = engine.clubs[id]
    return {
      clubId: c.id,
      name: c.name,
      color: c.color,
      diplomacy: getClubRelationToFocus(c.id, engine.diplomacy),
      score: c.score,
      heldBuildings: c.ownedBuildingIds.size,
      eliminated: c.eliminated,
      survivalSeconds: c.eliminated && c.eliminatedAt !== null
        ? Math.round(c.eliminatedAt)
        : Math.round(engine.elapsedSeconds),
      totalKills: c.totalKills,
      totalDeaths: c.totalDeaths,
      totalSiegeHits: c.totalSiegeHits,
      totalFeathersUsed: c.totalFeathersUsed,
      totalSerumsUsed: c.totalSerumsUsed,
    }
  })

  clubRowsRaw.sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1
    if (b.score !== a.score) return b.score - a.score
    if (b.survivalSeconds !== a.survivalSeconds) return b.survivalSeconds - a.survivalSeconds
    return b.totalKills - a.totalKills
  })

  const clubRankings: ClubAnalyticsRow[] = clubRowsRaw.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }))

  const playerRowsRaw = engine.unitOrder.map((id) => {
    const u = engine.units[id]
    const c = engine.clubs[u.clubId]
    return {
      unitId: u.id,
      name: u.name,
      clubId: u.clubId,
      clubName: c?.name ?? '',
      clubColor: c?.color ?? '#888888',
      role: u.role,
      basePower: u.basePower,
      personalScore: u.personalScore,
      kills: u.kills,
      deaths: u.deaths,
      siegeHits: u.siegeHits,
      feathersUsed: u.feathersUsed,
      serumsUsed: u.serumsUsed,
      freeRespawnsUsed: u.freeRespawnsUsed,
      finalStamina: u.stamina,
    }
  })

  playerRowsRaw.sort((a, b) => {
    if (b.personalScore !== a.personalScore) return b.personalScore - a.personalScore
    if (b.kills !== a.kills) return b.kills - a.kills
    return b.siegeHits - a.siegeHits
  })

  const playerRankings: PlayerAnalyticsRow[] = playerRowsRaw.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }))

  const totalFeathersUsed = clubRankings.reduce((s, c) => s + c.totalFeathersUsed, 0)
  const totalSerumsUsed = clubRankings.reduce((s, c) => s + c.totalSerumsUsed, 0)
  const survivingClubCount = clubRankings.filter((c) => !c.eliminated).length

  return {
    generatedAt: new Date().toISOString(),
    seed: engine.rules.rngSeed,
    matchDurationSeconds: engine.rules.matchDurationSeconds,
    elapsedSeconds: Math.round(engine.elapsedSeconds),
    finishReason: engine.finishReason ?? 'in_progress',
    survivingClubCount,
    eliminatedClubCount: clubRankings.length - survivingClubCount,
    valhallaCaptures: engine.valhallaCaptures,
    averageAliveStamina: engine.averageAliveStamina,
    totalPvpResolved: engine.totalPvpResolved,
    totalSiegeHits: engine.totalSiegeHits,
    totalBuildingCaptures: engine.totalBuildingCaptures,
    totalFeathersUsed,
    totalSerumsUsed,
    clubRankings,
    playerRankings,
  }
}

/** Formats MatchAnalyticsReport into a clean UTF-8 CSV for spreadsheet balance evaluation */
export function exportAnalyticsReportToCsv(report: MatchAnalyticsReport): string {
  const lines: string[] = []
  lines.push('=== 戰局平衡分析摘要 ===')
  lines.push(`隨機種子,${report.seed}`)
  lines.push(`對戰時長(秒),${report.elapsedSeconds}`)
  lines.push(`存活社團數,${report.survivingClubCount}`)
  lines.push(`淘汰社團數,${report.eliminatedClubCount}`)
  lines.push(`英靈殿易手次數,${report.valhallaCaptures}`)
  lines.push(`全場平均精力值,${report.averageAliveStamina}`)
  lines.push(`總PvP對戰場次,${report.totalPvpResolved}`)
  lines.push(`總攻城次數,${report.totalSiegeHits}`)
  lines.push(`全場羽毛總消耗,${report.totalFeathersUsed}`)
  lines.push(`全場血清總消耗,${report.totalSerumsUsed}`)
  lines.push('')
  lines.push('=== 社團排行與存活統計 ===')
  lines.push(
    '排名,社團名稱,外交陣營,總積分,持有據點,狀態,存活時間(秒),總擊殺,總陣亡,攻城次數,羽毛消耗,血清消耗',
  )
  for (const c of report.clubRankings) {
    const dipLabel =
      c.diplomacy === 'self'
        ? '本方'
        : c.diplomacy === 'ally'
          ? '盟友'
          : c.diplomacy === 'hostile'
            ? '敵對'
            : '中立'
    lines.push(
      [
        c.rank,
        c.name.replace(/,/g, ' '),
        dipLabel,
        c.score,
        c.heldBuildings,
        c.eliminated ? '已淘汰' : '存活',
        c.survivalSeconds,
        c.totalKills,
        c.totalDeaths,
        c.totalSiegeHits,
        c.totalFeathersUsed,
        c.totalSerumsUsed,
      ].join(','),
    )
  }
  lines.push('')
  lines.push('=== 個人積分排行榜 (前 100 名) ===')
  lines.push(
    '排名,玩家名稱,所屬社團,職責,基礎戰力,個人積分,擊殺,被擊敗,攻城次數,羽毛消耗,血清消耗',
  )
  for (const p of report.playerRankings.slice(0, 100)) {
    lines.push(
      [
        p.rank,
        p.name.replace(/,/g, ' '),
        p.clubName.replace(/,/g, ' '),
        p.role,
        p.basePower,
        p.personalScore,
        p.kills,
        p.deaths,
        p.siegeHits,
        p.feathersUsed,
        p.serumsUsed,
      ].join(','),
    )
  }
  return lines.join('\n')
}
