import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Compass,
  ListChecks,
  Play,
  Table2,
} from 'lucide-react'
import {
  COLOR_RING_META,
  runMatchmaking,
} from '../../engine'
import type { ColorRing, MatchmakingResult } from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { HexMapCanvas } from '../../renderer/HexMapCanvas'
import type { DistanceLinkOverlay } from '../../renderer/HexMapCanvas'
import { formatNumber } from '../../utils/io'
import { ColorRingPill } from './RoleBadge'

interface MatchmakingTabProps {
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}

export function MatchmakingTab({ onNotify }: MatchmakingTabProps) {
  const clubs = useConfigStore((s) => s.clubs)
  const mapTiles = useConfigStore((s) => s.mapTiles)
  const distanceMode = useConfigStore((s) => s.rules.matchmakingDistanceMode)
  const randomizeClubHallPlacement = useConfigStore((s) => s.rules.randomizeClubHallPlacement)
  const rngSeed = useConfigStore((s) => s.rules.rngSeed)
  const updateRules = useConfigStore((s) => s.updateRules)

  const [runNonce, setRunNonce] = useState(0)
  const [rightTab, setRightTab] = useState<'logs' | 'summary'>('logs')
  const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(0)
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({ 0: true })
  const [focusCoord, setFocusCoord] = useState<{ q: number; r: number; nonce: number } | null>(null)

  const result: MatchmakingResult = useMemo(
    () =>
      runMatchmaking(clubs, mapTiles, distanceMode, {
        randomizeWithinRings: Boolean(randomizeClubHallPlacement),
        rngSeed,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clubs, mapTiles, distanceMode, randomizeClubHallPlacement, rngSeed, runNonce],
  )

  const handleRunAlgorithm = () => {
    setRunNonce((n) => n + 1)
    setSelectedStepIdx(0)
    setExpandedSteps({ 0: true })
    onNotify(
      `已完成 20 社團四色圈匹配落位（${distanceMode === 'hex' ? 'Cube 六角距離' : 'A* 實際步數'}，共 ${result.steps.length} 步推演）`,
      'ok',
    )
  }

  // Build distance comparison lines on the map for the currently selected log step
  const distanceLinks: DistanceLinkOverlay[] = useMemo(() => {
    if (selectedStepIdx === null) return []
    const step = result.steps[selectedStepIdx]
    if (!step) return []
    const byRank = new Map(result.assignments.map((a) => [a.rank, a]))
    const links: DistanceLinkOverlay[] = []

    if (step.phase === 'pair_1_2') {
      const a1 = byRank.get(1)
      const a2 = byRank.get(2)
      if (a1 && a2) {
        const chosen = step.candidates[0]
        links.push({
          from: { q: a1.hall.q, r: a1.hall.r },
          to: { q: a2.hall.q, r: a2.hall.r },
          color: '#e5ae4d',
          label: `#1 ↔ #2 距離 ${chosen?.distPrev ?? ''}`,
        })
      }
    } else if (step.phase === 'triple_3_16') {
      const [rPrev, rCurr, rNext] = step.targetRanks
      const aPrev = byRank.get(rPrev)
      const aCurr = byRank.get(rCurr)
      const aNext = byRank.get(rNext)
      const chosen = step.candidates[0]
      if (aPrev && aCurr) {
        links.push({
          from: { q: aPrev.hall.q, r: aPrev.hall.r },
          to: { q: aCurr.hall.q, r: aCurr.hall.r },
          color: '#e5ae4d',
          label: `#${rPrev} ↔ #${rCurr} (${chosen?.distPrev ?? ''})`,
        })
      }
      if (aCurr && aNext) {
        links.push({
          from: { q: aCurr.hall.q, r: aCurr.hall.r },
          to: { q: aNext.hall.q, r: aNext.hall.r },
          color: '#5ab4e6',
          label: `#${rCurr} ↔ #${rNext}`,
          dashed: true,
        })
      }
    } else if (step.phase === 'final_17_20') {
      const rCurr = step.targetRanks[0]
      const aPrev = byRank.get(rCurr - 1)
      const aCurr = byRank.get(rCurr)
      if (aPrev && aCurr) {
        links.push({
          from: { q: aPrev.hall.q, r: aPrev.hall.r },
          to: { q: aCurr.hall.q, r: aCurr.hall.r },
          color: '#4fd1a5',
          label: `#${rCurr - 1} ↔ #${rCurr}`,
          dashed: true,
        })
      }
    }
    return links
  }, [result, selectedStepIdx])

  const selectedStepHallCoord = useMemo(() => {
    if (selectedStepIdx === null) return null
    const step = result.steps[selectedStepIdx]
    if (!step) return null
    const rankToFocus = step.phase === 'triple_3_16' ? step.targetRanks[1] : step.targetRanks[0]
    const a = result.assignments.find((x) => x.rank === rankToFocus)
    return a ? { q: a.hall.q, r: a.hall.r } : null
  }, [result, selectedStepIdx])

  const toggleExpand = (idx: number) => {
    setExpandedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            id="btn-run-matchmaking"
            type="button"
            onClick={handleRunAlgorithm}
            className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-3.5 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] transition-colors cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>執行社團匹配落位演算法</span>
          </button>

          <div className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => updateRules({ matchmakingDistanceMode: 'hex' })}
              className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                distanceMode === 'hex'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Cube 六角距離
            </button>
            <button
              type="button"
              onClick={() => updateRules({ matchmakingDistanceMode: 'path' })}
              className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                distanceMode === 'path'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              A* 平地步數
            </button>
          </div>
        </div>

        {/* Four Ring Legend */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(['red', 'lightblue', 'mint', 'yellow'] as ColorRing[]).map((ring) => {
            const m = COLOR_RING_META[ring]
            return (
              <span
                key={ring}
                className="inline-flex items-center gap-1.5 rounded bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: m.color }}
                />
                <strong style={{ color: m.color }}>{m.label}</strong>
                <span className="font-num text-[var(--text-muted)]">
                  ({m.ranks.join(',')})
                </span>
              </span>
            )
          })}
        </div>
      </div>

      {/* Main Split: Map on Left, Step Log / Table on Right */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12">
        <div className="relative min-h-[380px] lg:col-span-7 xl:col-span-8 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)]">
          <HexMapCanvas
            tiles={mapTiles}
            hallAssignments={result.assignmentByHallId}
            showHallRings
            showLabels
            distanceLinks={distanceLinks}
            selectedCoord={selectedStepHallCoord}
            focusCoord={focusCoord}
            onTileClick={(tile) => {
              if (!tile.building) return
              const a = result.assignmentByHallId[tile.building.id]
              if (a) {
                const idx = result.steps.findIndex((s) =>
                  s.chosenHallNames.includes(a.hall.name),
                )
                if (idx >= 0) {
                  setRightTab('logs')
                  setSelectedStepIdx(idx)
                  setExpandedSteps((prev) => ({ ...prev, [idx]: true }))
                }
              }
            }}
          />
        </div>

        {/* Right Panel: Step-by-Step Calculation Log & 20-Club Summary */}
        <aside className="flex min-h-0 flex-col bg-[var(--bg-surface)] lg:col-span-5 xl:col-span-4">
          <div className="flex items-center border-b border-[var(--border-subtle)] px-3 pt-2">
            <button
              id="mm-tab-logs"
              type="button"
              onClick={() => setRightTab('logs')}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold cursor-pointer ${
                rightTab === 'logs'
                  ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>逐步權重日誌 ({result.steps.length})</span>
            </button>
            <button
              id="mm-tab-summary"
              type="button"
              onClick={() => setRightTab('summary')}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold cursor-pointer ${
                rightTab === 'summary'
                  ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>20 社團落位總表</span>
            </button>
          </div>

          {result.warnings.length > 0 && (
            <div className="border-b border-[var(--border-subtle)] bg-[rgba(216,155,60,0.12)] px-4 py-2 text-[11px] text-[var(--status-warn)]">
              {result.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {rightTab === 'logs' ? (
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
              {result.steps.map((step, idx) => {
                const isSelected = selectedStepIdx === idx
                const isExpanded = Boolean(expandedSteps[idx])
                return (
                  <div
                    key={step.stepNumber}
                    className={`transition-colors ${
                      isSelected ? 'bg-[var(--bg-elevated)]/85' : 'hover:bg-[var(--bg-hover)]/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStepIdx(idx)
                        toggleExpand(idx)
                      }}
                      className="w-full px-4 py-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 text-[var(--accent-gold)] shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                          )}
                          <span className="font-num text-[11px] text-[var(--text-muted)]">
                            #{step.stepNumber}
                          </span>
                          <span className="truncate text-xs font-bold text-[var(--text-primary)]">
                            {step.title}
                          </span>
                        </div>
                        <span className="shrink-0 rounded bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-gold)]">
                          {step.chosenHallNames.join(' / ')}
                        </span>
                      </div>
                      <p className="mt-1 pl-5 text-[11px] text-[var(--text-muted)]">
                        {step.powerDetails}
                      </p>
                      <p className="mt-1 pl-5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {step.summary}
                      </p>
                    </button>

                    {isExpanded && step.candidates.length > 0 && (
                      <div className="mx-4 mb-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          <span>候選大廳評估依據</span>
                          <span>距離 / 誤差分數</span>
                        </div>
                        <div className="space-y-1">
                          {step.candidates.map((cand, ci) => (
                            <div
                              key={ci}
                              className={`flex items-center justify-between rounded px-2 py-1 text-[11px] ${
                                cand.chosen
                                  ? 'bg-[var(--accent-gold-soft)] text-[var(--text-primary)] font-semibold'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              <span className="truncate">
                                {cand.chosen ? '★ ' : ''}
                                {cand.hallName}
                                {cand.secondaryHallName ? ` ↔ ${cand.secondaryHallName}` : ''}
                              </span>
                              <span className="font-num shrink-0 ml-2">
                                d={cand.distPrev}
                                {cand.distNext !== undefined ? ` / d'=${cand.distNext}` : ''} ·
                                誤差 {cand.scoreError.toFixed(3)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
              {result.assignments.map((a) => (
                <button
                  key={a.clubId}
                  type="button"
                  onClick={() => {
                    setFocusCoord({ q: a.hall.q, r: a.hall.r, nonce: Date.now() })
                    const idx = result.steps.findIndex((s) =>
                      s.chosenHallNames.includes(a.hall.name),
                    )
                    if (idx >= 0) setSelectedStepIdx(idx)
                  }}
                  className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 font-num text-xs font-bold text-[var(--accent-gold)] shrink-0">
                      #{a.rank}
                    </span>
                    <span
                      className="h-3 w-3 rounded-xs shrink-0"
                      style={{ backgroundColor: a.clubColor }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {a.clubName}
                      </div>
                      <div className="font-num text-[11px] text-[var(--text-muted)]">
                        總戰力 {formatNumber(a.totalPower)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <ColorRingPill ring={a.ring} compact />
                    <span className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                      <Compass className="h-3 w-3 text-[var(--text-muted)]" />
                      {a.hall.name}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
