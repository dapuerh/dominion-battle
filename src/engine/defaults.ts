import type {
  BuildingSpec,
  BuildingType,
  ColorRing,
  GameRulesConfig,
  MemberRole,
  PvpWinRateTier,
} from './types'

export const MAX_CLUBS = 20
export const MAX_MEMBERS_PER_CLUB = 40

export const DEFAULT_BUILDING_SPECS: Record<BuildingType, BuildingSpec> = {
  valhalla: {
    type: 'valhalla',
    label: '英靈殿',
    hp: 180,
    points: 15,
    description: '地圖中央核心據點，最高佔領積分',
  },
  club_hall: {
    type: 'club_hall',
    label: '社團大廳',
    hp: 150,
    points: 3,
    description: '各社團出生點；安全期受保護、混戰期解鎖，出生點被任何社團佔領即一律淘汰',
  },
  strategic: {
    type: 'strategic',
    label: '戰略部',
    hp: 120,
    points: 7,
    description: '混戰期解鎖後：佔領方攻打建築時有 50% 機率額外 +1 傷害',
  },
  fortress: {
    type: 'fortress',
    label: '磐石館',
    hp: 120,
    points: 2,
    description: '區域高耐久防禦要塞',
  },
  clocktower: {
    type: 'clocktower',
    label: '鐘樓',
    hp: 60,
    points: 3,
    description: '區域交通樞紐據點',
  },
  dorm: {
    type: 'dorm',
    label: '宿舍',
    hp: 35,
    points: 1,
    description: '基礎領地建築，快速鋪地擴張',
  },
}

/** Match duration bounds & step (30m .. 3h in 10m steps; 安全期:混戰期 = 1:2) */
export const MIN_MATCH_DURATION_SECONDS = 1800 // 30 分鐘
export const MAX_MATCH_DURATION_SECONDS = 10800 // 3 小時（180 分鐘）
export const MATCH_DURATION_STEP_SECONDS = 600 // 10 分鐘

export function clampMatchDurationSeconds(totalSeconds: number): number {
  const clamped = Math.min(
    MAX_MATCH_DURATION_SECONDS,
    Math.max(MIN_MATCH_DURATION_SECONDS, totalSeconds),
  )
  return (
    Math.round(clamped / MATCH_DURATION_STEP_SECONDS) * MATCH_DURATION_STEP_SECONDS
  )
}

/** Returns [安全期] duration in seconds using strict 1:2 ratio (1/3 of total time) */
export function computeSafePeriodSeconds(totalSeconds: number): number {
  return Math.round(totalSeconds / 3)
}

export const DEFAULT_PVP_WIN_RATE_TABLE: PvpWinRateTier[] = [
  { id: 'tier-0', minGapRatio: 0, maxGapRatio: 0.05, winChance: 0.5, label: '相同或 < 5%' },
  { id: 'tier-1', minGapRatio: 0.05, maxGapRatio: 0.1, winChance: 0.6, label: '5% ~ 10%（含 5%）' },
  { id: 'tier-2', minGapRatio: 0.1, maxGapRatio: 0.25, winChance: 0.7, label: '10% ~ 25%（含 10%）' },
  { id: 'tier-3', minGapRatio: 0.25, maxGapRatio: 0.4, winChance: 0.8, label: '25% ~ 40%（含 25%）' },
  { id: 'tier-4', minGapRatio: 0.4, maxGapRatio: 0.55, winChance: 0.95, label: '40% ~ 55%（含 40%）' },
  { id: 'tier-5', minGapRatio: 0.55, maxGapRatio: null, winChance: 1.0, label: '≥ 55%' },
]

export function createDefaultRules(): GameRulesConfig {
  return {
    matchDurationSeconds: 1800,
    phase2UnlockSeconds: 600,
    moveSecondsPerHex: 25,

    initialFeathers: 300,
    featherNormalReduction: 0.5,
    featherHunterReduction: 0.75,
    featherDisableUnderSeconds: 9,
    featherFormula: 'remaining_percent',

    initialStamina: 100,
    minStamina: 1,

    pvpDurationSeconds: 5,
    pvpBulwarkFirstDurationSeconds: 10,
    pvpStaminaCost: 5,
    pvpWinRateTable: DEFAULT_PVP_WIN_RATE_TABLE.map((t) => ({ ...t })),

    siegeDurationSeconds: 3,
    siegeStaminaCost: 1,
    siegeBaseDamage: 1,
    siegeBreakerBonusDamage: 1,
    strategicBonusChance: 0.5,
    strategicBonusDamage: 1,

    freeRespawnSeconds: 45,
    freeRespawnLimit: 5,

    personalScoreKill: 10,
    personalScoreDeath: 2,
    personalScoreSiege: 1,

    buildings: {
      valhalla: { ...DEFAULT_BUILDING_SPECS.valhalla },
      club_hall: { ...DEFAULT_BUILDING_SPECS.club_hall },
      strategic: { ...DEFAULT_BUILDING_SPECS.strategic },
      fortress: { ...DEFAULT_BUILDING_SPECS.fortress },
      clocktower: { ...DEFAULT_BUILDING_SPECS.clocktower },
      dorm: { ...DEFAULT_BUILDING_SPECS.dorm },
    },
    matchmakingDistanceMode: 'hex',
    randomizeClubHallPlacement: false,
    rngSeed: 20260401,
  }
}

export const ROLE_META: Record<
  MemberRole,
  { label: string; shortDesc: string; rankHint: string }
> = {
  hunter: {
    label: '獵影',
    shortDesc: '消耗 1 羽毛移動時間縮短 75%',
    rankHint: '社團第 1–2 名',
  },
  breaker: {
    label: '破陣',
    shortDesc: '攻城傷害 +1（可與戰略部疊加至 3）',
    rankHint: '社團第 3–4 名',
  },
  bulwark: {
    label: '鐵壁',
    shortDesc: '首次 PvP 延長至 10 秒（復活重置）',
    rankHint: '社團第 5 名',
  },
  normal: {
    label: '常規',
    shortDesc: '標準作戰單位',
    rankHint: '社團第 6 名起',
  },
}

export interface ColorRingMeta {
  id: ColorRing
  label: string
  color: string
  ranks: number[]
  halls: string[]
}

export const COLOR_RING_META: Record<ColorRing, ColorRingMeta> = {
  red: {
    id: 'red',
    label: '紅圈',
    color: '#e05a52',
    ranks: [1, 5, 9, 13, 17],
    halls: [
      '西北區社團大廳1',
      '西北區社團大廳2',
      '西北區社團大廳3',
      '西北區社團大廳4',
      '北區社團大廳1',
    ],
  },
  lightblue: {
    id: 'lightblue',
    label: '淺藍圈',
    color: '#5ab4e6',
    ranks: [2, 6, 10, 14, 18],
    halls: [
      '西南區社團大廳1',
      '西南區社團大廳2',
      '西南區社團大廳3',
      '南區社團大廳1',
      '南區社團大廳2',
    ],
  },
  mint: {
    id: 'mint',
    label: '薄荷綠圈',
    color: '#4fd1a5',
    ranks: [3, 7, 11, 15, 19],
    halls: [
      '東北區社團大廳1',
      '東南區社團大廳1',
      '東南區社團大廳2',
      '東南區社團大廳3',
      '南區社團大廳3',
    ],
  },
  yellow: {
    id: 'yellow',
    label: '黃圈',
    color: '#e6c24c',
    ranks: [4, 8, 12, 16, 20],
    halls: [
      '北區社團大廳2',
      '北區社團大廳3',
      '北區社團大廳4',
      '東北區社團大廳2',
      '東北區社團大廳3',
    ],
  },
}

/** Exact rank (1..20) -> ColorRing mapping per Section III.5 */
export function getColorRingForRank(rank: number): ColorRing {
  const mod = ((rank - 1) % 4 + 4) % 4
  if (mod === 0) return 'red'
  if (mod === 1) return 'lightblue'
  if (mod === 2) return 'mint'
  return 'yellow'
}

/**
 * Locked 20-club color palette strictly bound to Total Power Rank (#1..#20).
 * Immutable across both frontend and backend editors.
 */
export const CLUB_COLORS_20: readonly string[] = [
  '#E95743', // 1. 珊瑚紅 / 番茄紅 (Coral Red)
  '#77B7D1', // 2. 天藍色 (Sky Blue)
  '#86E38A', // 3. 淺綠色 / 嫩綠色 (Light Green)
  '#ECCD14', // 4. 金黃色 (Golden Yellow)
  '#C98EC6', // 5. 淡紫色 / 丁香紫 (Lilac)
  '#D67573', // 6. 乾燥玫瑰紅 (Dusty Rose)
  '#5AB394', // 7. 海綠色 / 藍綠色 (Medium Sea Green)
  '#E89307', // 8. 橘黃色 / 琥珀橙 (Orange / Amber)
  '#A3C1CF', // 9. 霧霾藍 / 灰藍色 (Powder Blue)
  '#E3ADB5', // 10. 淺粉紅 / 櫻花粉 (Pastel Pink)
  '#72E610', // 11. 萊姆綠 / 亮草綠 (Lime Green)
  '#BBA082', // 12. 卡其棕 / 淺棕色 (Tan / Khaki)
  '#14E6EC', // 13. 青色 / 亮水藍 (Cyan / Aqua)
  '#EC1282', // 14. 桃紅色 / 洋紅色 (Hot Pink / Magenta)
  '#A1B29C', // 15. 鼠尾草綠 / 灰綠色 (Sage Green)
  '#ECEA10', // 16. 檸檬黃 / 亮黃色 (Lemon Yellow)
  '#780078', // 17. 深紫色 (Dark Purple)
  '#0B6C6B', // 18. 深青色 / 墨綠藍 (Dark Teal)
  '#C1A27F', // 19. 駝色 / 暖淺棕 (Warm Tan / Camel)
  '#15E57A', // 20. 春綠色 / 亮薄荷綠 (Spring Green)
]

export const CLUB_COLOR_NAMES_20: readonly string[] = [
  '珊瑚紅',
  '天藍色',
  '淺綠色',
  '金黃色',
  '淡紫色',
  '乾燥玫瑰紅',
  '海綠色',
  '橘黃色',
  '霧霾藍',
  '淺粉紅',
  '萊姆綠',
  '卡其棕',
  '青色',
  '桃紅色',
  '鼠尾草綠',
  '檸檬黃',
  '深紫色',
  '深青色',
  '駝色',
  '春綠色',
]

export function getLockedColorForRank(rank: number): string {
  const idx = Math.max(0, Math.min(CLUB_COLORS_20.length - 1, rank - 1))
  return CLUB_COLORS_20[idx]
}
