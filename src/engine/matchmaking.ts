import { COLOR_RING_META, getColorRingForRank } from './defaults'
import { hexDistance } from './hexMath'
import { buildTileLookup, findShortestPath } from './pathfinding'
import { rankAllClubs } from './clubs'
import { SeededRng } from './rng'
import type {
  ClubConfig,
  ColorRing,
  HexTileConfig,
  MatchmakingDistanceMode,
  RankedClub,
} from './types'

export interface MatchmakingOptions {
  /** When true, randomly assigns each club to a hall strictly within its designated color ring (skipping power-gap distance rules) */
  randomizeWithinRings?: boolean
  /** Deterministic seed used when randomizeWithinRings is true */
  rngSeed?: number
}

export interface HallNode {
  buildingId: string
  name: string
  q: number
  r: number
  ring: ColorRing
}

export interface HallAssignment {
  clubId: string
  clubName: string
  clubColor: string
  rank: number // 1..20
  totalPower: number
  ring: ColorRing
  hall: HallNode
}

export interface MatchmakingCandidateLog {
  hallName: string
  secondaryHallName?: string
  distPrev: number
  distNext?: number
  targetRatioPrev: number
  targetRatioNext?: number
  scoreError: number
  chosen: boolean
}

export interface MatchmakingStepLog {
  stepNumber: number
  phase: 'pair_1_2' | 'triple_3_16' | 'final_17_20' | 'random_within_rings'
  title: string
  targetRanks: number[]
  summary: string
  powerDetails: string
  chosenHallNames: string[]
  candidates: MatchmakingCandidateLog[]
}

export interface MatchmakingResult {
  distanceMode: MatchmakingDistanceMode
  assignments: HallAssignment[]
  assignmentByHallId: Record<string, HallAssignment>
  assignmentByClubId: Record<string, HallAssignment>
  steps: MatchmakingStepLog[]
  warnings: string[]
}

const ALL_RINGS: ColorRing[] = ['red', 'lightblue', 'mint', 'yellow']

/**
 * Extracts the 20 Club Halls grouped by ColorRing from map tiles.
 * Falls back gracefully to HALL_RING metadata or round-robin assignment if user edited hall names.
 */
export function extractRingHalls(tiles: readonly HexTileConfig[]): {
  hallsByRing: Record<ColorRing, HallNode[]>
  allHalls: HallNode[]
  warnings: string[]
} {
  const warnings: string[] = []
  const hallsByRing: Record<ColorRing, HallNode[]> = {
    red: [],
    lightblue: [],
    mint: [],
    yellow: [],
  }

  const hallNameToRing = new Map<string, ColorRing>()
  for (const ring of ALL_RINGS) {
    for (const hName of COLOR_RING_META[ring].halls) {
      hallNameToRing.set(hName, ring)
    }
  }

  const unassigned: HexTileConfig[] = []
  for (const tile of tiles) {
    if (tile.building?.type !== 'club_hall') continue
    const explicitRing = tile.building.hallRing ?? hallNameToRing.get(tile.building.name)
    if (explicitRing && hallsByRing[explicitRing].length < 5) {
      hallsByRing[explicitRing].push({
        buildingId: tile.building.id,
        name: tile.building.name,
        q: tile.q,
        r: tile.r,
        ring: explicitRing,
      })
    } else {
      unassigned.push(tile)
    }
  }

  // Assign any custom-named club halls to rings with < 5 halls
  for (const tile of unassigned) {
    const targetRing = ALL_RINGS.find((r) => hallsByRing[r].length < 5)
    if (!targetRing) break
    warnings.push(`自訂社團大廳「${tile.building!.name}」已自動歸入${COLOR_RING_META[targetRing].label}`)
    hallsByRing[targetRing].push({
      buildingId: tile.building!.id,
      name: tile.building!.name,
      q: tile.q,
      r: tile.r,
      ring: targetRing,
    })
  }

  // Deterministic ordering within each ring
  for (const ring of ALL_RINGS) {
    hallsByRing[ring].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
    if (hallsByRing[ring].length < 5) {
      warnings.push(`${COLOR_RING_META[ring].label} 目前僅有 ${hallsByRing[ring].length} 座社團大廳（規格需 5 座）`)
    }
  }

  const allHalls = ALL_RINGS.flatMap((r) => hallsByRing[r])
  return { hallsByRing, allHalls, warnings }
}

function buildHallDistanceMatrix(
  allHalls: readonly HallNode[],
  tiles: readonly HexTileConfig[],
  mode: MatchmakingDistanceMode,
): Map<string, number> {
  const distMap = new Map<string, number>()
  const tileLookup = mode === 'path' ? buildTileLookup(tiles) : null

  for (let i = 0; i < allHalls.length; i++) {
    const a = allHalls[i]
    distMap.set(`${a.buildingId}|${a.buildingId}`, 0)
    for (let j = i + 1; j < allHalls.length; j++) {
      const b = allHalls[j]
      let d = hexDistance(a, b)
      if (mode === 'path' && tileLookup) {
        const res = findShortestPath(tileLookup, a, b, 1)
        if (res) d = res.steps
      }
      distMap.set(`${a.buildingId}|${b.buildingId}`, d)
      distMap.set(`${b.buildingId}|${a.buildingId}`, d)
    }
  }
  return distMap
}

function getDist(distMap: Map<string, number>, a: HallNode, b: HallNode): number {
  return distMap.get(`${a.buildingId}|${b.buildingId}`) ?? hexDistance(a, b)
}

function normalizeValue(val: number, min: number, max: number): number {
  if (max <= min) return 0.5
  return (val - min) / (max - min)
}

/**
 * Runs the strict 20-club Four-Ring Matchmaking & Hall Placement Algorithm (Section III.5):
 * 1. Compare Rank 1 vs Rank 2 -> pick optimal pair across Red & LightBlue rings.
 * 2. For n = 3..16 -> compare Rank (n-1) vs Rank n vs Rank (n+1) -> pick optimal empty hall in Ring(n).
 * 3. For n = 17..20 -> fill the final remaining empty hall in each club's respective ring.
 */
export function runMatchmaking(
  clubs: readonly ClubConfig[],
  tiles: readonly HexTileConfig[],
  distanceMode: MatchmakingDistanceMode = 'hex',
  options?: MatchmakingOptions,
): MatchmakingResult {
  const rankedClubs: RankedClub[] = rankAllClubs(clubs)
  const { hallsByRing, allHalls, warnings } = extractRingHalls(tiles)

  // Random-within-color-ring mode: strictly keep the 4 color rings by rank (1..20),
  // but shuffle hall assignments randomly inside each color ring (ignoring power-gap distance rules).
  if (options?.randomizeWithinRings) {
    const rng = new SeededRng(((options.rngSeed ?? 20260401) ^ 0x9e3779b9) >>> 0)
    const shuffledByRing: Record<ColorRing, HallNode[]> = {
      red: rng.shuffle(hallsByRing.red),
      lightblue: rng.shuffle(hallsByRing.lightblue),
      mint: rng.shuffle(hallsByRing.mint),
      yellow: rng.shuffle(hallsByRing.yellow),
    }
    const cursorByRing: Record<ColorRing, number> = {
      red: 0,
      lightblue: 0,
      mint: 0,
      yellow: 0,
    }
    const assignments: HallAssignment[] = []
    const assignmentByHallId: Record<string, HallAssignment> = {}
    const assignmentByClubId: Record<string, HallAssignment> = {}
    const steps: MatchmakingStepLog[] = []

    for (const rc of rankedClubs) {
      const ring = getColorRingForRank(rc.rank)
      const hall = shuffledByRing[ring][cursorByRing[ring]]
      if (!hall) continue
      cursorByRing[ring] += 1
      const assignment: HallAssignment = {
        clubId: rc.club.id,
        clubName: rc.club.name,
        clubColor: rc.club.color,
        rank: rc.rank,
        totalPower: rc.totalPower,
        ring,
        hall,
      }
      assignments.push(assignment)
      assignmentByHallId[hall.buildingId] = assignment
      assignmentByClubId[rc.club.id] = assignment
    }

    for (const ring of ALL_RINGS) {
      const ringAssignments = assignments.filter((a) => a.ring === ring)
      steps.push({
        stepNumber: steps.length + 1,
        phase: 'random_within_rings',
        title: `${COLOR_RING_META[ring].label} 隨機分配（嚴格依色圈）`,
        targetRanks: ringAssignments.map((a) => a.rank),
        powerDetails: ringAssignments
          .map((a) => `#${a.rank} ${a.clubName} → ${a.hall.name}`)
          .join('；'),
        summary: `已開啟社團位置隨機分配，不套用戰力差距離規則，僅於${COLOR_RING_META[ring].label}內隨機分配大廳。`,
        chosenHallNames: ringAssignments.map((a) => a.hall.name),
        candidates: ringAssignments.map((a) => ({
          hallName: a.hall.name,
          distPrev: 0,
          targetRatioPrev: 0,
          scoreError: 0,
          chosen: true,
        })),
      })
    }

    return {
      distanceMode,
      assignments,
      assignmentByHallId,
      assignmentByClubId,
      steps,
      warnings,
    }
  }

  const distMap = buildHallDistanceMatrix(allHalls, tiles, distanceMode)

  const remainingByRing: Record<ColorRing, HallNode[]> = {
    red: [...hallsByRing.red],
    lightblue: [...hallsByRing.lightblue],
    mint: [...hallsByRing.mint],
    yellow: [...hallsByRing.yellow],
  }

  const assignedByRank = new Map<number, HallAssignment>()
  const steps: MatchmakingStepLog[] = []

  // Reference power scale: largest adjacent/top-to-bottom gap for smooth [0, 1] normalization
  const topPower = rankedClubs[0]?.totalPower ?? 1
  const bottomPower = rankedClubs[rankedClubs.length - 1]?.totalPower ?? 0
  const globalSpan = Math.max(1, topPower - bottomPower)

  // Local adjacent gap max (used to normalize step-by-step power differences sensitively)
  let maxStepGap = 1
  for (let i = 0; i < rankedClubs.length - 1; i++) {
    const g = Math.abs(rankedClubs[i].totalPower - rankedClubs[i + 1].totalPower)
    if (g > maxStepGap) maxStepGap = g
  }
  // Blend global and local gap scale so both balanced and superpower presets yield meaningful [0..1] targets
  const powerGapNorm = (pA: number, pB: number): number => {
    const diff = Math.abs(pA - pB)
    const relativeToMax = diff / Math.max(1, Math.max(pA, pB))
    const relativeToStep = diff / Math.max(1, maxStepGap)
    const relativeToGlobal = diff / globalSpan
    // Smooth bounded ratio in [0, 1]: larger power gap -> closer to 1.0 (farther apart)
    return Math.min(1, Math.max(0, 0.5 * relativeToStep + 0.3 * relativeToMax * 2 + 0.2 * relativeToGlobal))
  }

  const commitAssignment = (rc: RankedClub, hall: HallNode) => {
    const assignment: HallAssignment = {
      clubId: rc.club.id,
      clubName: rc.club.name,
      clubColor: rc.club.color,
      rank: rc.rank,
      totalPower: rc.totalPower,
      ring: rc.ring,
      hall,
    }
    assignedByRank.set(rc.rank, assignment)
    remainingByRing[rc.ring] = remainingByRing[rc.ring].filter(
      (h) => h.buildingId !== hall.buildingId,
    )
  }

  // ===== Step 1: Rank 1 (Red) vs Rank 2 (LightBlue) =====
  if (rankedClubs.length >= 2 && remainingByRing.red.length > 0 && remainingByRing.lightblue.length > 0) {
    const r1 = rankedClubs[0]
    const r2 = rankedClubs[1]
    const gap12 = Math.abs(r1.totalPower - r2.totalPower)
    const gapPct12 = ((gap12 / Math.max(1, r1.totalPower)) * 100).toFixed(1)
    const targetNorm12 = powerGapNorm(r1.totalPower, r2.totalPower)

    const pairDists: { h1: HallNode; h2: HallNode; d: number }[] = []
    let minD = Infinity
    let maxD = -Infinity
    for (const h1 of remainingByRing.red) {
      for (const h2 of remainingByRing.lightblue) {
        const d = getDist(distMap, h1, h2)
        if (d < minD) minD = d
        if (d > maxD) maxD = d
        pairDists.push({ h1, h2, d })
      }
    }

    const scoredPairs = pairDists.map((p) => {
      const normD = normalizeValue(p.d, minD, maxD)
      const err = Math.abs(normD - targetNorm12)
      return { ...p, normD, err }
    })

    scoredPairs.sort((a, b) => {
      if (Math.abs(a.err - b.err) > 1e-6) return a.err - b.err
      // Tie-break: prefer larger distance when there is a power gap
      if (b.d !== a.d) return b.d - a.d
      return a.h1.name.localeCompare(b.h1.name, 'zh-Hant')
    })

    const winner = scoredPairs[0]
    commitAssignment(r1, winner.h1)
    commitAssignment(r2, winner.h2)

    steps.push({
      stepNumber: 1,
      phase: 'pair_1_2',
      title: '第 1 名 vs 第 2 名',
      targetRanks: [1, 2],
      powerDetails: `#1 ${r1.club.name} (${r1.totalPower.toLocaleString()}) vs #2 ${r2.club.name} (${r2.totalPower.toLocaleString()}) · 差距 ${gap12.toLocaleString()} (${gapPct12}%)`,
      summary: `目標距離權重 ${(targetNorm12 * 100).toFixed(1)}%（紅圈↔淺藍圈距離範圍 ${minD}–${maxD}），選定 ${winner.h1.name} 與 ${winner.h2.name}（距離 ${winner.d}）。`,
      chosenHallNames: [winner.h1.name, winner.h2.name],
      candidates: scoredPairs.slice(0, 6).map((p, idx) => ({
        hallName: p.h1.name,
        secondaryHallName: p.h2.name,
        distPrev: p.d,
        targetRatioPrev: targetNorm12,
        scoreError: Number(p.err.toFixed(4)),
        chosen: idx === 0,
      })),
    })
  }

  // ===== Step 2: n = 3..16 (Compare Rank n-1 vs Rank n vs Rank n+1) =====
  for (let n = 3; n <= 16; n++) {
    const rcPrev = rankedClubs[n - 2]
    const rcCurr = rankedClubs[n - 1]
    const rcNext = rankedClubs[n]
    if (!rcPrev || !rcCurr || !rcNext) continue

    const currRing = getColorRingForRank(n)
    const nextRing = getColorRingForRank(n + 1)
    const currAvail = remainingByRing[currRing]
    const nextAvail = remainingByRing[nextRing]
    const prevAssignment = assignedByRank.get(n - 1)

    if (!prevAssignment || currAvail.length === 0) continue

    const prevHall = prevAssignment.hall
    const gapPrev = Math.abs(rcPrev.totalPower - rcCurr.totalPower)
    const gapNext = Math.abs(rcCurr.totalPower - rcNext.totalPower)
    const targetPrevNorm = powerGapNorm(rcPrev.totalPower, rcCurr.totalPower)
    const targetNextNorm = powerGapNorm(rcCurr.totalPower, rcNext.totalPower)
    const desiredRelPrev = gapPrev + gapNext > 0 ? gapPrev / (gapPrev + gapNext) : 0.5

    // Distance range from prevHall to current available halls
    const prevDists = currAvail.map((h) => getDist(distMap, prevHall, h))
    const minPrevD = Math.min(...prevDists)
    const maxPrevD = Math.max(...prevDists)

    // Distance range between currAvail and nextAvail
    let minNextD = Infinity
    let maxNextD = -Infinity
    for (const h of currAvail) {
      for (const hn of nextAvail) {
        const d = getDist(distMap, h, hn)
        if (d < minNextD) minNextD = d
        if (d > maxNextD) maxNextD = d
      }
    }
    if (!Number.isFinite(minNextD)) {
      minNextD = 0
      maxNextD = 1
    }

    const scoredCandidates = currAvail.map((h) => {
      const dPrev = getDist(distMap, prevHall, h)
      const normPrev = normalizeValue(dPrev, minPrevD, maxPrevD)
      const errPrev = Math.abs(normPrev - targetPrevNorm)

      // Look ahead at best compatible empty slot for Rank (n+1)
      let bestNextErr = 0
      let bestNextDist = dPrev
      let bestNextHallName = ''
      if (nextAvail.length > 0) {
        bestNextErr = Infinity
        for (const hn of nextAvail) {
          const dn = getDist(distMap, h, hn)
          const normNext = normalizeValue(dn, minNextD, maxNextD)
          const e = Math.abs(normNext - targetNextNorm)
          if (e < bestNextErr) {
            bestNextErr = e
            bestNextDist = dn
            bestNextHallName = hn.name
          }
        }
      }

      const actualRelPrev =
        dPrev + bestNextDist > 0 ? dPrev / (dPrev + bestNextDist) : 0.5
      const relErr = Math.abs(actualRelPrev - desiredRelPrev)

      const scoreError = 0.5 * errPrev + 0.3 * bestNextErr + 0.2 * relErr
      return {
        hall: h,
        dPrev,
        bestNextDist,
        bestNextHallName,
        scoreError,
      }
    })

    scoredCandidates.sort((a, b) => {
      if (Math.abs(a.scoreError - b.scoreError) > 1e-6) return a.scoreError - b.scoreError
      if (b.dPrev !== a.dPrev) return b.dPrev - a.dPrev
      return a.hall.name.localeCompare(b.hall.name, 'zh-Hant')
    })

    const chosen = scoredCandidates[0]
    commitAssignment(rcCurr, chosen.hall)

    steps.push({
      stepNumber: steps.length + 1,
      phase: 'triple_3_16',
      title: `第 ${n - 1} vs ${n} vs ${n + 1} 名（安排第 ${n} 名）`,
      targetRanks: [n - 1, n, n + 1],
      powerDetails: `#${n - 1}→#${n} 差 ${gapPrev.toLocaleString()}｜#${n}→#${n + 1} 差 ${gapNext.toLocaleString()}（目標距離權重 ${(targetPrevNorm * 100).toFixed(0)}% / ${(targetNextNorm * 100).toFixed(0)}%）`,
      summary: `於${COLOR_RING_META[currRing].label}剩餘 ${currAvail.length} 空位中，為 #${n} ${rcCurr.club.name} 選定 ${chosen.hall.name}（距 #${n - 1} ${prevHall.name} = ${chosen.dPrev}，誤差 ${chosen.scoreError.toFixed(3)}）。`,
      chosenHallNames: [chosen.hall.name],
      candidates: scoredCandidates.map((c, idx) => ({
        hallName: c.hall.name,
        secondaryHallName: c.bestNextHallName || undefined,
        distPrev: c.dPrev,
        distNext: c.bestNextDist,
        targetRatioPrev: targetPrevNorm,
        targetRatioNext: targetNextNorm,
        scoreError: Number(c.scoreError.toFixed(4)),
        chosen: idx === 0,
      })),
    })
  }

  // ===== Step 3: n = 17..20 (Fill the final remaining empty hall of each color ring) =====
  for (let n = 17; n <= 20; n++) {
    const rc = rankedClubs[n - 1]
    if (!rc) continue
    const ring = getColorRingForRank(n)
    const avail = remainingByRing[ring]
    if (avail.length === 0) continue

    const lastHall = avail[0]
    const prevHall = assignedByRank.get(n - 1)?.hall
    const dPrev = prevHall ? getDist(distMap, prevHall, lastHall) : 0
    commitAssignment(rc, lastHall)

    steps.push({
      stepNumber: steps.length + 1,
      phase: 'final_17_20',
      title: `第 ${n} 名填入最終空位`,
      targetRanks: [n],
      powerDetails: `#${n} ${rc.club.name}（總戰力 ${rc.totalPower.toLocaleString()}）→ ${COLOR_RING_META[ring].label}最後空位`,
      summary: `直接分配至 ${lastHall.name}${prevHall ? `（距 #${n - 1} ${prevHall.name} = ${dPrev}）` : ''}。`,
      chosenHallNames: [lastHall.name],
      candidates: [
        {
          hallName: lastHall.name,
          distPrev: dPrev,
          targetRatioPrev: 0,
          scoreError: 0,
          chosen: true,
        },
      ],
    })
  }

  const assignments = Array.from(assignedByRank.values()).sort((a, b) => a.rank - b.rank)
  const assignmentByHallId: Record<string, HallAssignment> = {}
  const assignmentByClubId: Record<string, HallAssignment> = {}
  for (const a of assignments) {
    assignmentByHallId[a.hall.buildingId] = a
    assignmentByClubId[a.clubId] = a
  }

  return {
    distanceMode,
    assignments,
    assignmentByHallId,
    assignmentByClubId,
    steps,
    warnings,
  }
}
