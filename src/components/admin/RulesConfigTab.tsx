import { Dices, Minus, Plus, RotateCcw } from 'lucide-react'
import {
  MATCH_DURATION_STEP_SECONDS,
  MAX_MATCH_DURATION_SECONDS,
  MIN_MATCH_DURATION_SECONDS,
  clampMatchDurationSeconds,
  computeSafePeriodSeconds,
  type BuildingType,
} from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'

interface RulesConfigTabProps {
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}

const BUILDING_ORDER: BuildingType[] = [
  'valhalla',
  'club_hall',
  'strategic',
  'fortress',
  'clocktower',
  'dorm',
]

function NumberField({
  id,
  label,
  hint,
  value,
  unit,
  min = 0,
  max,
  step = 1,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  value: number
  unit?: string
  min?: number
  max?: number
  step?: number
  onChange: (val: number) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 border-b border-[var(--border-subtle)] last:border-b-0">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-xs font-medium text-[var(--text-primary)]">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{hint}</p>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isFinite(v)) onChange(v)
          }}
          className="w-24 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1 text-right font-num text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
        />
        {unit && <span className="w-8 text-[11px] text-[var(--text-muted)]">{unit}</span>}
      </div>
    </div>
  )
}

export function RulesConfigTab({ onNotify }: RulesConfigTabProps) {
  const rules = useConfigStore((s) => s.rules)
  const updateRules = useConfigStore((s) => s.updateRules)
  const updateBuildingSpec = useConfigStore((s) => s.updateBuildingSpec)
  const updatePvpTier = useConfigStore((s) => s.updatePvpTier)
  const resetRules = useConfigStore((s) => s.resetRules)

  const handleReset = () => {
    resetRules()
    onNotify('已將所有全域規則參數還原為規格書預設值', 'ok')
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              全域規則與平衡參數微調
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              所有預設值均嚴格對齊規格書；開賽前可任意調整並搭配鎖定隨機種子（Seed）重跑對照平衡差異。
            </p>
          </div>
          <button
            id="btn-reset-rules"
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>還原規格預設值</span>
          </button>
        </div>

        {/* 2-Column Parameter Sections */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Match & Movement */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] mb-2">
              賽制時長、移動與確定性種子
            </h3>
            {(() => {
              const totalSec = clampMatchDurationSeconds(rules.matchDurationSeconds)
              const safeSec = computeSafePeriodSeconds(totalSec)
              const meleeSec = totalSec - safeSec
              const formatSpan = (sec: number): string => {
                const mins = Math.floor(sec / 60)
                const rem = sec % 60
                if (mins >= 60) {
                  const h = Math.floor(mins / 60)
                  const m = mins % 60
                  if (rem === 0) {
                    return m === 0 ? `${h} 小時（${mins} 分鐘）` : `${h} 小時 ${m} 分鐘（${mins} 分鐘）`
                  }
                  return `${h} 小時 ${m} 分 ${rem} 秒`
                }
                return rem === 0 ? `${mins} 分鐘` : `${mins} 分 ${rem} 秒`
              }
              const applyTotal = (nextSec: number) => {
                const clamped = clampMatchDurationSeconds(nextSec)
                updateRules({
                  matchDurationSeconds: clamped,
                  phase2UnlockSeconds: computeSafePeriodSeconds(clamped),
                })
              }
              return (
                <div className="py-2.5 border-b border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        比賽總時長
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        預設 30 分鐘；每次加減 10 分鐘（最短 30 分鐘，最長 3 小時）
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        id="btn-duration-minus-10"
                        type="button"
                        disabled={totalSec <= MIN_MATCH_DURATION_SECONDS}
                        onClick={() => applyTotal(totalSec - MATCH_DURATION_STEP_SECONDS)}
                        className="flex items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-gold)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Minus className="h-3 w-3" />
                        <span>10 分鐘</span>
                      </button>
                      <span
                        id="rule-match-duration-display"
                        className="min-w-[110px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1 text-center font-num text-xs font-bold text-[var(--accent-gold)]"
                      >
                        {formatSpan(totalSec)}
                      </span>
                      <button
                        id="btn-duration-plus-10"
                        type="button"
                        disabled={totalSec >= MAX_MATCH_DURATION_SECONDS}
                        onClick={() => applyTotal(totalSec + MATCH_DURATION_STEP_SECONDS)}
                        className="flex items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-gold)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        <span>10 分鐘</span>
                      </button>
                    </div>
                  </div>

                  {/* Fixed 1:2 ratio breakdown for [安全期] and [混戰期] */}
                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">
                        階段時間比例（固定 1 : 2）
                      </span>
                      <span className="font-num text-[var(--text-secondary)]">
                        安全期 1/3 · 混戰期 2/3
                      </span>
                    </div>
                    <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div className="h-full w-1/3 bg-[#6ec6e6]" />
                      <div className="h-full w-2/3 bg-[#dc654f]" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span id="rule-safe-period-display" className="text-[#6ec6e6] font-medium">
                        安全期：{formatSpan(safeSec)}（社團大廳受保護）
                      </span>
                      <span id="rule-melee-period-display" className="text-[#f3a39e] font-medium">
                        混戰期：{formatSpan(meleeSec)}（解鎖社團大廳）
                      </span>
                    </div>
                  </div>
                </div>
              )
            })()}
            <NumberField
              id="rule-move-seconds"
              label="平地每格移動耗時"
              hint="A* 最短路徑每格平地預設 25 秒"
              value={rules.moveSecondsPerHex}
              unit="秒"
              min={1}
              onChange={(v) => updateRules({ moveSecondsPerHex: Math.max(1, v) })}
            />

            {/* Matchmaking distance mode */}
            <div className="flex items-center justify-between gap-4 py-2.5 border-b border-[var(--border-subtle)]">
              <div>
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  匹配落位距離基準
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  計算 20 座社團大廳兩兩距離的方式
                </p>
              </div>
              <select
                value={rules.matchmakingDistanceMode}
                onChange={(e) =>
                  updateRules({ matchmakingDistanceMode: e.target.value as 'hex' | 'path' })
                }
                className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
              >
                <option value="hex">六角格直線距離 (Cube)</option>
                <option value="path">A* 實際平地步數</option>
              </select>
            </div>

            {/* Deterministic RNG Seed */}
            <div className="flex items-center justify-between gap-4 pt-2.5">
              <div>
                <label htmlFor="rule-rng-seed" className="block text-xs font-medium text-[var(--text-primary)]">
                  確定性隨機種子（Seeded RNG）
                </label>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  鎖定相同種子可在微調參數後重現完全一致的隨機事件
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="rule-rng-seed"
                  type="number"
                  min={1}
                  value={rules.rngSeed}
                  onChange={(e) =>
                    updateRules({ rngSeed: Math.max(1, Math.floor(Number(e.target.value) || 1)) })
                  }
                  className="w-28 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1 text-right font-num text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                />
                <button
                  type="button"
                  title="隨機新種子"
                  onClick={() =>
                    updateRules({ rngSeed: Math.floor(Math.random() * 89999999) + 10000000 })
                  }
                  className="rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Dices className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </section>

          {/* Feathers & Respawn */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] mb-2">
              羽毛道具與復活機制
            </h3>
            <NumberField
              id="rule-initial-feathers"
              label="開局預設羽毛數"
              value={rules.initialFeathers}
              unit="個"
              min={0}
              step={10}
              onChange={(v) => updateRules({ initialFeathers: Math.max(0, Math.round(v)) })}
            />
            <NumberField
              id="rule-feather-normal"
              label="一般成員羽毛縮短比例"
              hint="預設 50%"
              value={Math.round(rules.featherNormalReduction * 100)}
              unit="%"
              min={5}
              max={95}
              step={5}
              onChange={(v) =>
                updateRules({ featherNormalReduction: Math.min(0.95, Math.max(0.05, v / 100)) })
              }
            />
            <NumberField
              id="rule-feather-hunter"
              label="獵影（第 1–2 名）羽毛縮短比例"
              hint="預設 75%"
              value={Math.round(rules.featherHunterReduction * 100)}
              unit="%"
              min={5}
              max={95}
              step={5}
              onChange={(v) =>
                updateRules({ featherHunterReduction: Math.min(0.95, Math.max(0.05, v / 100)) })
              }
            />
            <NumberField
              id="rule-feather-cutoff"
              label="禁用羽毛剩餘時間門檻"
              hint="移動剩餘時間低於此秒數不可使用（預設 9 秒）"
              value={rules.featherDisableUnderSeconds}
              unit="秒"
              min={0}
              onChange={(v) => updateRules({ featherDisableUnderSeconds: Math.max(0, v) })}
            />

            {/* Feather formula selector */}
            <div className="flex items-center justify-between gap-4 py-2.5 border-b border-[var(--border-subtle)]">
              <div>
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  羽毛加速計算公式
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  切換依當下剩餘時間縮短或扣除總移動時間比例
                </p>
              </div>
              <select
                id="rule-feather-formula"
                value={rules.featherFormula}
                onChange={(e) =>
                  updateRules({
                    featherFormula: e.target.value as 'remaining_percent' | 'total_percent',
                  })
                }
                className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
              >
                <option value="remaining_percent">剩餘時間 × (1 - 比例)</option>
                <option value="total_percent">剩餘時間 − 總時間 × 比例</option>
              </select>
            </div>

            <NumberField
              id="rule-respawn-sec"
              label="陣亡後 [重生] 技能等待時間"
              hint="預設 45 秒；陣亡後需等待 45 秒才可使用 [重生] 技能復活，使用 [血清] 等待 2 秒後即可復活"
              value={rules.freeRespawnSeconds}
              unit="秒"
              min={1}
              onChange={(v) => updateRules({ freeRespawnSeconds: Math.max(1, v) })}
            />
            <NumberField
              id="rule-respawn-limit"
              label="免費 [重生] 技能次數上限"
              hint="每位玩家預設免費擁有 5 次 [重生] 技能"
              value={rules.freeRespawnLimit}
              unit="次"
              min={0}
              onChange={(v) => updateRules({ freeRespawnLimit: Math.max(0, Math.round(v)) })}
            />
          </section>

          {/* Stamina, PvP & Siege */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] mb-2">
              精力值、PvP 與攻城數值
            </h3>
            <NumberField
              id="rule-init-stamina"
              label="初始精力／最低下限"
              hint="實時戰力 = 基礎戰力 × (精力 / 100)，最低保留 1 點"
              value={rules.initialStamina}
              unit="點"
              min={10}
              onChange={(v) => updateRules({ initialStamina: Math.max(10, Math.round(v)) })}
            />
            <NumberField
              id="rule-pvp-sec"
              label="標準 PvP 對戰耗時"
              hint="鐵壁（第 5 名）首次 PvP 延長至 10 秒"
              value={rules.pvpDurationSeconds}
              unit="秒"
              min={1}
              onChange={(v) => updateRules({ pvpDurationSeconds: Math.max(1, v) })}
            />
            <NumberField
              id="rule-pvp-stamina"
              label="每次 PvP 精力消耗"
              value={rules.pvpStaminaCost}
              unit="點"
              min={0}
              onChange={(v) => updateRules({ pvpStaminaCost: Math.max(0, v) })}
            />
            <NumberField
              id="rule-siege-sec"
              label="每次攻城耗時"
              value={rules.siegeDurationSeconds}
              unit="秒"
              min={1}
              onChange={(v) => updateRules({ siegeDurationSeconds: Math.max(1, v) })}
            />
            <NumberField
              id="rule-siege-stamina"
              label="每次攻城精力消耗"
              value={rules.siegeStaminaCost}
              unit="點"
              min={0}
              onChange={(v) => updateRules({ siegeStaminaCost: Math.max(0, v) })}
            />
            <NumberField
              id="rule-breaker-dmg"
              label="破陣（第 3–4 名）額外攻城傷害"
              hint="基礎 1 傷 + 破陣 + 戰略部增傷（單次最高可達 3 傷）"
              value={rules.siegeBreakerBonusDamage}
              unit="傷"
              min={0}
              onChange={(v) => updateRules({ siegeBreakerBonusDamage: Math.max(0, Math.round(v)) })}
            />
            <NumberField
              id="rule-strategic-chance"
              label="戰略部（混戰期）額外 +1 傷機率"
              value={Math.round(rules.strategicBonusChance * 100)}
              unit="%"
              min={0}
              max={100}
              step={5}
              onChange={(v) =>
                updateRules({ strategicBonusChance: Math.min(1, Math.max(0, v / 100)) })
              }
            />
          </section>

          {/* Personal Score & PvP Win Rate Table */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] mb-2">
                PvP 實時戰力差距勝率對照表
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mb-3">
                差距比例 = |A − B| / max(A, B)，以下為戰力較高一方的勝率：
              </p>

              <div className="space-y-2">
                {rules.pvpWinRateTable.map((tier) => {
                  const pct = Math.round(tier.winChance * 100)
                  return (
                    <div
                      key={tier.id}
                      className="flex items-center gap-3 rounded-md bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                    >
                      <span className="w-36 shrink-0 font-medium text-[var(--text-secondary)]">
                        {tier.label}
                      </span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent-gold)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          min={50}
                          max={100}
                          step={1}
                          value={pct}
                          onChange={(e) => {
                            const v = Math.min(100, Math.max(50, Number(e.target.value) || 50))
                            updatePvpTier(tier.id, { winChance: v / 100 })
                          }}
                          className="w-16 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-0.5 text-right font-num text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                        />
                        <span className="font-num text-[11px] text-[var(--text-muted)]">%</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                個人排行榜積分規則
              </h4>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { key: 'personalScoreKill' as const, label: '擊敗玩家' },
                  { key: 'personalScoreDeath' as const, label: '被擊敗' },
                  { key: 'personalScoreSiege' as const, label: '攻城 1 次' },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="rounded-md bg-[var(--bg-canvas)] px-2.5 py-2 flex items-center justify-between"
                  >
                    <span className="text-[11px] text-[var(--text-secondary)]">{item.label}</span>
                    <input
                      type="number"
                      min={0}
                      value={rules[item.key]}
                      onChange={(e) =>
                        updateRules({ [item.key]: Math.max(0, Math.round(Number(e.target.value) || 0)) })
                      }
                      className="w-12 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 py-0.5 text-right font-num text-xs font-semibold text-[var(--accent-gold)]"
                    />
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Building Specs Table */}
        <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)] mb-3">
            建築物血量 (HP) 與佔領積分規格
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-default)] text-[11px] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">建築物類型</th>
                  <th className="py-2 px-3 font-medium w-32 text-right">血量 (HP)</th>
                  <th className="py-2 px-3 font-medium w-32 text-right">佔領積分</th>
                  <th className="py-2 pl-4 font-medium">特殊規則說明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {BUILDING_ORDER.map((bType) => {
                  const spec = rules.buildings[bType]
                  return (
                    <tr key={bType} className="hover:bg-[var(--bg-hover)]/40">
                      <td className="py-2.5 pr-4 font-semibold text-[var(--text-primary)]">
                        {spec.label}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={1}
                          value={spec.hp}
                          onChange={(e) =>
                            updateBuildingSpec(bType, {
                              hp: Math.max(1, Math.round(Number(e.target.value) || 1)),
                            })
                          }
                          className="w-24 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1 text-right font-num text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          value={spec.points}
                          onChange={(e) =>
                            updateBuildingSpec(bType, {
                              points: Math.max(0, Math.round(Number(e.target.value) || 0)),
                            })
                          }
                          className="w-24 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1 text-right font-num text-xs font-semibold text-[var(--accent-gold)] focus:border-[var(--accent-gold)] focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 pl-4 text-[var(--text-secondary)]">
                        {spec.description}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}
