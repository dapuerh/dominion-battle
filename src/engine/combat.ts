import type { SeededRng } from './rng'
import type { GameRulesConfig, MemberRole, PvpWinRateTier } from './types'

/** Real-time effective power = basePower * (stamina / initialStamina) */
export function calcEffectivePower(
  basePower: number,
  stamina: number,
  initialStamina = 100,
): number {
  const denom = Math.max(1, initialStamina)
  return basePower * (Math.max(1, stamina) / denom)
}

/**
 * Looks up win probability for Unit A against Unit B using the spec gap ratio:
 * gap = |A - B| / max(A, B).
 * Stronger side gets tier.winChance; weaker side gets (1 - tier.winChance).
 */
export function lookupPvpWinChance(
  powerA: number,
  powerB: number,
  table: readonly PvpWinRateTier[],
): number {
  const maxP = Math.max(powerA, powerB)
  if (maxP <= 0 || Math.abs(powerA - powerB) < 1e-9) {
    return 0.5
  }
  const gap = Math.abs(powerA - powerB) / maxP

  let strongerChance = 0.5
  for (const tier of table) {
    const geMin = gap >= tier.minGapRatio - 1e-9
    const ltMax = tier.maxGapRatio === null ? true : gap < tier.maxGapRatio - 1e-9
    if (geMin && ltMax) {
      strongerChance = tier.winChance
      break
    }
  }
  // Fallback if gap exceeds all finite tiers
  if (table.length > 0 && gap >= table[table.length - 1].minGapRatio - 1e-9) {
    strongerChance = table[table.length - 1].winChance
  }

  return powerA >= powerB ? strongerChance : 1 - strongerChance
}

export interface PvpOutcome {
  winnerId: string
  loserId: string
  powerA: number
  powerB: number
  winChanceA: number
}

export function resolvePvpDuel(
  unitA: { id: string; basePower: number; stamina: number },
  unitB: { id: string; basePower: number; stamina: number },
  rules: GameRulesConfig,
  rng: SeededRng,
): PvpOutcome {
  const powerA = calcEffectivePower(unitA.basePower, unitA.stamina, rules.initialStamina)
  const powerB = calcEffectivePower(unitB.basePower, unitB.stamina, rules.initialStamina)
  const winChanceA = lookupPvpWinChance(powerA, powerB, rules.pvpWinRateTable)
  const aWins = rng.next() < winChanceA

  return {
    winnerId: aWins ? unitA.id : unitB.id,
    loserId: aWins ? unitB.id : unitA.id,
    powerA,
    powerB,
    winChanceA,
  }
}

export interface SiegeDamageOutcome {
  damage: number
  triggeredStrategicBonus: boolean
}

/**
 * Calculates single-hit siege damage:
 * base (1) + breaker bonus (+1 for rank 3-4) + strategic bonus (50% +1 after 10:00 if club owns >=1 Strategic Center).
 * Max possible per spec defaults = 3 damage.
 */
export function calcSiegeDamage(
  role: MemberRole,
  strategicBuffActive: boolean,
  rules: GameRulesConfig,
  rng: SeededRng,
): SiegeDamageOutcome {
  let damage = rules.siegeBaseDamage
  if (role === 'breaker') {
    damage += rules.siegeBreakerBonusDamage
  }
  let triggeredStrategicBonus = false
  if (strategicBuffActive && rng.next() < rules.strategicBonusChance) {
    damage += rules.strategicBonusDamage
    triggeredStrategicBonus = true
  }
  return { damage, triggeredStrategicBonus }
}

export interface FeatherApplyResult {
  canUse: boolean
  reason?: string
  nextRemainingSeconds: number
  reductionRate: number
}

/**
 * Computes feather acceleration strictly enforcing:
 * - Disabled when remainingSeconds < featherDisableUnderSeconds (default 9s)
 * - Normal members: 50% reduction; Hunters (rank 1-2): 75% reduction
 * - Supports both 'remaining_percent' (default) and 'total_percent' formulas.
 */
export function applyFeatherToMove(
  remainingSeconds: number,
  totalMoveSeconds: number,
  role: MemberRole,
  rules: GameRulesConfig,
): FeatherApplyResult {
  const reductionRate =
    role === 'hunter' ? rules.featherHunterReduction : rules.featherNormalReduction

  if (remainingSeconds < rules.featherDisableUnderSeconds) {
    return {
      canUse: false,
      reason: `剩餘移動時間低於 ${rules.featherDisableUnderSeconds} 秒，禁用羽毛`,
      nextRemainingSeconds: remainingSeconds,
      reductionRate,
    }
  }

  let nextRemaining: number
  if (rules.featherFormula === 'total_percent') {
    nextRemaining = Math.max(0, remainingSeconds - totalMoveSeconds * reductionRate)
  } else {
    nextRemaining = remainingSeconds * (1 - reductionRate)
  }

  return {
    canUse: true,
    nextRemainingSeconds: Math.max(0, Number(nextRemaining.toFixed(2))),
    reductionRate,
  }
}

/** Applies stamina cost respecting the configured floor (default 1) */
export function deductStamina(currentStamina: number, cost: number, minStamina = 1): number {
  return Math.max(minStamina, currentStamina - cost)
}
