import { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronsUp,
  Crosshair,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  Handshake,
  Play,
  ShieldAlert,
  Shuffle,
  Swords,
  Users,
} from 'lucide-react'
import { hexDistance, rankAllClubs, runMatchmaking } from '../../engine'
import type { DiplomacyRelation } from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { formatNumber } from '../../utils/io'
import { useT } from '../../utils/useT'
import { RoleBadge } from '../admin/RoleBadge'

interface GameSetupWizardProps {
  onOpenCsvPresets: () => void
  onImportCsvFile: () => void
}

export function GameSetupWizard({ onOpenCsvPresets, onImportCsvFile }: GameSetupWizardProps) {
  const { t, language } = useT()
  const clubs = useConfigStore((s) => s.clubs)
  const mapTiles = useConfigStore((s) => s.mapTiles)
  const rules = useConfigStore((s) => s.rules)
  const playerControlClubId = useConfigStore((s) => s.playerControlClubId)
  const playerControlMemberId = useConfigStore((s) => s.playerControlMemberId)
  const diplomacy = useConfigStore((s) => s.diplomacy)
  const attackPriorityClubIds = useConfigStore((s) => s.attackPriorityClubIds)
  const simulationMode = useConfigStore((s) => s.simulationMode)

  const setLanguage = useConfigStore((s) => s.setLanguage)
  const setAppMode = useConfigStore((s) => s.setAppMode)
  const setSimulationMode = useConfigStore((s) => s.setSimulationMode)
  const updateRules = useConfigStore((s) => s.updateRules)
  const setPlayerControlTarget = useConfigStore((s) => s.setPlayerControlTarget)
  const setPrimaryCoalitionClub = useConfigStore((s) => s.setPrimaryCoalitionClub)
  const setClubDiplomacy = useConfigStore((s) => s.setClubDiplomacy)
  const setDiplomacyBatch = useConfigStore((s) => s.setDiplomacyBatch)
  const resetDiplomacy = useConfigStore((s) => s.resetDiplomacy)
  const setAttackPriorityClubIds = useConfigStore((s) => s.setAttackPriorityClubIds)

  const [step, setStep] = useState<1 | 2 | 3>(1)

  const rankedClubs = useMemo(() => rankAllClubs(clubs), [clubs])
  const matchmaking = useMemo(
    () =>
      runMatchmaking(clubs, mapTiles, rules.matchmakingDistanceMode, {
        randomizeWithinRings: Boolean(rules.randomizeClubHallPlacement),
        rngSeed: rules.rngSeed,
      }),
    [clubs, mapTiles, rules.matchmakingDistanceMode, rules.randomizeClubHallPlacement, rules.rngSeed],
  )

  const selectedClub =
    rankedClubs.find((rc) => rc.club.id === playerControlClubId) ?? rankedClubs[0]
  const selectedMember =
    selectedClub?.rankedMembers.find((rm) => rm.member.id === playerControlMemberId) ??
    selectedClub?.rankedMembers[0]

  // Top 4 clubs (rank 1..4) configure AI priority attack order manually; rank 5..20 auto-randomize
  const isTop4Club = Boolean(selectedClub && selectedClub.rank <= 4)
  const maxStep: 2 | 3 = isTop4Club ? 3 : 2
  const activeStep: 1 | 2 | 3 = step > maxStep ? maxStep : step

  const myHall = selectedClub
    ? matchmaking.assignmentByClubId[selectedClub.club.id]?.hall
    : undefined

  // Other 19 clubs with distance from my Club Hall
  const other19Clubs = useMemo(() => {
    if (!selectedClub) return []
    return rankedClubs
      .filter((rc) => rc.club.id !== selectedClub.club.id)
      .map((rc) => {
        const hall = matchmaking.assignmentByClubId[rc.club.id]?.hall
        const dist =
          myHall && hall ? hexDistance({ q: myHall.q, r: myHall.r }, { q: hall.q, r: hall.r }) : 0
        const relation: DiplomacyRelation = diplomacy[rc.club.id] ?? 'neutral'
        return { rc, hall, dist, relation }
      })
  }, [rankedClubs, selectedClub, matchmaking, myHall, diplomacy])

  // Controlled allied coalition clubs (Primary club + all clubs set as 'ally')
  const coalitionClubs = useMemo(() => {
    if (!selectedClub) return []
    const allies = other19Clubs.filter((item) => item.relation === 'ally').map((item) => item.rc)
    return [selectedClub, ...allies]
  }, [selectedClub, other19Clubs])

  const isAllyCoalitionMode = simulationMode === 'ally_coalition'
  const isCoalitionValid = !isAllyCoalitionMode || coalitionClubs.length >= 2

  const handleToggleCoalitionClub = (rc: (typeof rankedClubs)[number]) => {
    if (!selectedClub) return
    if (rc.club.id === selectedClub.club.id) {
      // Unchecking the primary club is allowed only if another coalition club exists to take over primary
      const fallback = coalitionClubs.find((c) => c.club.id !== selectedClub.club.id)
      if (!fallback) return
      setPlayerControlTarget(fallback.club.id, fallback.rankedMembers[0]?.member.id ?? '')
      setClubDiplomacy(rc.club.id, 'neutral')
      return
    }
    const currentRel = diplomacy[rc.club.id] ?? 'neutral'
    setClubDiplomacy(rc.club.id, currentRel === 'ally' ? 'neutral' : 'ally')
  }

  // Non-ally (hostile & neutral) clubs ordered by configured attack priority
  const priorityTargets = useMemo(() => {
    const nonAllies = other19Clubs.filter((item) => item.relation !== 'ally')
    const byId = new Map(nonAllies.map((item) => [item.rc.club.id, item]))
    const ordered: typeof nonAllies = []
    const seen = new Set<string>()

    for (const id of attackPriorityClubIds) {
      const item = byId.get(id)
      if (item && !seen.has(id)) {
        seen.add(id)
        ordered.push(item)
      }
    }

    const remaining = nonAllies
      .filter((item) => !seen.has(item.rc.club.id))
      .sort((a, b) => {
        const ra = a.relation === 'hostile' ? 0 : 1
        const rb = b.relation === 'hostile' ? 0 : 1
        if (ra !== rb) return ra - rb
        return a.rc.rank - b.rc.rank
      })

    return [...ordered, ...remaining]
  }, [other19Clubs, attackPriorityClubIds])

  const movePriorityItem = (index: number, nextIndex: number) => {
    if (nextIndex < 0 || nextIndex >= priorityTargets.length || index === nextIndex) return
    const ids = priorityTargets.map((item) => item.rc.club.id)
    const [picked] = ids.splice(index, 1)
    ids.splice(nextIndex, 0, picked)
    setAttackPriorityClubIds(ids)
  }

  const sortPriorityTargets = (mode: 'hostile_first' | 'nearest' | 'power_desc' | 'random') => {
    const list = [...priorityTargets]
    if (mode === 'hostile_first') {
      list.sort((a, b) => {
        const ra = a.relation === 'hostile' ? 0 : 1
        const rb = b.relation === 'hostile' ? 0 : 1
        if (ra !== rb) return ra - rb
        return a.rc.rank - b.rc.rank
      })
    } else if (mode === 'nearest') {
      list.sort((a, b) => a.dist - b.dist || a.rc.rank - b.rc.rank)
    } else if (mode === 'power_desc') {
      list.sort((a, b) => a.rc.rank - b.rc.rank)
    } else {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const tmp = list[i]
        list[i] = list[j]
        list[j] = tmp
      }
    }
    setAttackPriorityClubIds(list.map((item) => item.rc.club.id))
  }

  const dipCounts = useMemo(() => {
    let ally = 0
    let neutral = 0
    let hostile = 0
    for (const item of other19Clubs) {
      if (item.relation === 'ally') ally++
      else if (item.relation === 'hostile') hostile++
      else neutral++
    }
    return { ally, neutral, hostile }
  }, [other19Clubs])

  const applyQuickDiplomacy = (preset: 'all_neutral' | 'ally_nearest_3' | 'coalition_vs_top' | 'all_hostile') => {
    if (preset === 'all_neutral') {
      resetDiplomacy()
      return
    }
    const next: Record<string, DiplomacyRelation> = {}
    if (preset === 'all_hostile') {
      for (const item of other19Clubs) next[item.rc.club.id] = 'hostile'
    } else if (preset === 'ally_nearest_3') {
      const sorted = [...other19Clubs].sort((a, b) => a.dist - b.dist)
      sorted.forEach((item, idx) => {
        next[item.rc.club.id] = idx < 3 ? 'ally' : 'neutral'
      })
    } else if (preset === 'coalition_vs_top') {
      other19Clubs.forEach((item, idx) => {
        if (idx < 3) next[item.rc.club.id] = 'hostile'
        else if (idx < 7) next[item.rc.club.id] = 'ally'
        else next[item.rc.club.id] = 'neutral'
      })
    }
    setDiplomacyBatch(next)
  }

  const handleLaunch = () => {
    if (!isCoalitionValid) return
    if (selectedClub && selectedMember) {
      setPlayerControlTarget(selectedClub.club.id, selectedMember.member.id)
      if (isTop4Club) {
        setAttackPriorityClubIds(priorityTargets.map((item) => item.rc.club.id))
      } else {
        setAttackPriorityClubIds([])
      }
    }
    setAppMode('spectate')
  }

  const STEPS: { num: 1 | 2 | 3; label: string }[] = isTop4Club
    ? [
        { num: 1, label: isAllyCoalitionMode ? t('1. 模擬模式與盟友聯軍') : t('1. 選擇社團與視角') },
        { num: 2, label: t('2. 19 社團外交設定') },
        { num: 3, label: t('3. AI 優先進攻次序') },
      ]
    : [
        { num: 1, label: isAllyCoalitionMode ? t('1. 模擬模式與盟友聯軍') : t('1. 選擇社團與視角') },
        { num: 2, label: t('2. 19 社團外交設定') },
      ]

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Wizard Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-3.5">
        <div className="flex items-center gap-3">
          <button
            id="btn-setup-back-home"
            type="button"
            onClick={() => setAppMode('home')}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t('主界面')}</span>
          </button>
          <h1 className="text-sm font-bold text-[var(--text-primary)]">
            {t('戰前準備設定')}
          </h1>
          <button
            id="btn-setup-csv-presets"
            type="button"
            onClick={onOpenCsvPresets}
            className="flex items-center gap-1.5 rounded-md border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{t('CSV 參數庫')}</span>
          </button>
          <button
            id="btn-setup-import-csv"
            type="button"
            onClick={onImportCsvFile}
            className="flex items-center gap-1.5 rounded-md border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.14)] px-2.5 py-1.5 text-xs font-medium text-[#8ee6a8] hover:bg-[rgba(88,169,116,0.24)] transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{t('匯入 CSV')}</span>
          </button>
          <div className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs">
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t('社團位置隨機分配')}
            </span>
            <button
              id="btn-setup-random-hall-on"
              type="button"
              onClick={() => {
                let nextSeed = Math.floor(Math.random() * 89999999) + 10000000
                if (nextSeed === rules.rngSeed) nextSeed += 7919
                updateRules({ randomizeClubHallPlacement: true, rngSeed: nextSeed })
              }}
              className={`rounded px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${
                rules.randomizeClubHallPlacement
                  ? 'bg-[var(--accent-gold)] text-[#12100c]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('開啟')}
            </button>
            <button
              id="btn-setup-random-hall-off"
              type="button"
              onClick={() => updateRules({ randomizeClubHallPlacement: false })}
              className={`rounded px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${
                !rules.randomizeClubHallPlacement
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('關閉')}
            </button>
          </div>
        </div>

        {/* Dynamic 3-Step or 4-Step Indicator */}
        <nav className="flex flex-wrap items-center gap-1.5 text-xs">
          {STEPS.map((s) => {
            const active = activeStep === s.num
            const done = activeStep > s.num
            const disabledTab = s.num > 1 && !isCoalitionValid
            return (
              <button
                key={s.num}
                id={`setup-step-tab-${s.num}`}
                type="button"
                disabled={disabledTab}
                onClick={() => {
                  if (!disabledTab) setStep(s.num)
                }}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] border border-[rgba(214,164,75,0.4)]'
                    : done
                      ? 'bg-[var(--bg-elevated)] text-[var(--status-ok)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {done && <Check className="h-3.5 w-3.5" />}
                <span>{s.label}</span>
              </button>
            )
          })}
        </nav>

        {/* Language Toggle */}
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-xs">
          <Globe className="ml-1 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            type="button"
            onClick={() => setLanguage('zh-TW')}
            className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
              language === 'zh-TW'
                ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] font-semibold'
                : 'text-[var(--text-muted)]'
            }`}
          >
            繁
          </button>
          <button
            type="button"
            onClick={() => setLanguage('zh-CN')}
            className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
              language === 'zh-CN'
                ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] font-semibold'
                : 'text-[var(--text-muted)]'
            }`}
          >
            简
          </button>
        </div>
      </header>

      {/* Wizard Step Content */}
      <main className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl">
          {/* STEP 1: Simulation Mode + Select Club(s) & AI Spectate POV */}
          {activeStep === 1 && selectedClub && (
            <div className="space-y-4">
              {/* Simulation Mode Selector: 單一社團模擬 vs 盟友社團模擬 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  id="btn-sim-mode-single"
                  type="button"
                  onClick={() => setSimulationMode('single')}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
                    !isAllyCoalitionMode
                      ? 'border-[rgba(214,164,75,0.7)] bg-[var(--accent-gold-soft)] shadow-sm'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]/40'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                      <Users className="h-4 w-4 text-[var(--accent-gold)]" />
                      <span>{t('單一社團模擬')}</span>
                    </span>
                    {!isAllyCoalitionMode && (
                      <span className="rounded bg-[var(--accent-gold)] px-1.5 py-0.5 text-[10px] font-bold text-[#12100c]">
                        {t('已選擇')}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {t('選定 1 個本家社團與觀戰視角，對局內手動指揮本家社團；盟友由 AI 自動協同。')}
                  </p>
                </button>

                <button
                  id="btn-sim-mode-ally"
                  type="button"
                  onClick={() => setSimulationMode('ally_coalition')}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
                    isAllyCoalitionMode
                      ? 'border-[rgba(88,169,116,0.75)] bg-[rgba(88,169,116,0.14)] shadow-sm'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]/40'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                      <Handshake className="h-4 w-4 text-[var(--status-ok)]" />
                      <span>{t('盟友社團模擬')}</span>
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        isAllyCoalitionMode
                          ? 'bg-[var(--status-ok)] text-[#0f1612]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {isAllyCoalitionMode
                        ? `${t('已選')} ${coalitionClubs.length} ${t('社團')}`
                        : t('最少 2 個社團')}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {t('勾選最少 2 個盟友社團組成聯軍；對局內可隨時切換並人手控制所有盟友社團指令（含盟友間互相讓出建築物與社團大廳）。')}
                  </p>
                </button>
              </div>

              {isAllyCoalitionMode && !isCoalitionValid && (
                <div
                  id="coalition-min-warning"
                  className="flex items-center gap-2 rounded-lg border border-[rgba(217,91,83,0.5)] bg-[rgba(217,91,83,0.14)] px-3.5 py-2 text-xs font-semibold text-[#f7a8a2]"
                >
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    {t('盟友社團模擬模式最少需要設定 2 個社團（請在下方再勾選至少 1 個盟友社團）。')}
                  </span>
                </div>
              )}

              <div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {isAllyCoalitionMode
                    ? t('勾選盟友聯軍社團與初始觀戰視角（最少 2 個社團）')
                    : t('選擇觀戰的社團與玩家視角（全 AI 觀戰模擬）')}
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {isAllyCoalitionMode
                    ? t('勾選的社團彼此自動結為盟友，對局中皆可手動下達戰術與讓地指令；預設 AI 盟友仍絕不主動互佔建築物。')
                    : isTop4Club
                      ? t('您選擇了戰力前 4 名社團，設定結盟關係後可進一步指定 AI 優先攻擊敵對／中立社團的次序')
                      : t('下一步將設定其餘 19 個社團的結盟關係（戰力第 5 名起由系統自動隨機設定優先進攻次序）')}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* 20 Clubs Picker */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden lg:col-span-6">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                      {isAllyCoalitionMode
                        ? `${t('勾選聯軍社團')}（${coalitionClubs.length}/20，${t('最少 2 個')}）`
                        : t('選擇社團（共 20 組）')}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {t('依總戰力排序')}
                    </span>
                  </div>
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {rankedClubs.map((rc) => {
                      const isPrimary = rc.club.id === selectedClub.club.id
                      const isAllySelected =
                        isPrimary || (diplomacy[rc.club.id] ?? 'neutral') === 'ally'
                      const active = isAllyCoalitionMode ? isAllySelected : isPrimary
                      const hall = matchmaking.assignmentByClubId[rc.club.id]?.hall
                      return (
                        <div
                          key={rc.club.id}
                          onClick={() => {
                            if (isAllyCoalitionMode) {
                              handleToggleCoalitionClub(rc)
                            } else {
                              setPlayerControlTarget(
                                rc.club.id,
                                rc.rankedMembers[0]?.member.id ?? '',
                              )
                            }
                          }}
                          data-coalition-club={rc.club.id}
                          className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                            active
                              ? isAllyCoalitionMode
                                ? 'bg-[rgba(88,169,116,0.14)]'
                                : 'bg-[var(--accent-gold-soft)]'
                              : 'hover:bg-[var(--bg-hover)]/50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isAllyCoalitionMode && (
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  isAllySelected
                                    ? 'border-[var(--status-ok)] bg-[rgba(88,169,116,0.28)] text-[#8ee6a8]'
                                    : 'border-[var(--border-default)] bg-[var(--bg-canvas)]'
                                }`}
                              >
                                {isAllySelected && <Check className="h-3 w-3" />}
                              </span>
                            )}
                            <span className="w-6 font-num text-xs font-bold text-[var(--accent-gold)] shrink-0">
                              #{rc.rank}
                            </span>
                            <span
                              className="h-3 w-3 rounded-xs shrink-0"
                              style={{ backgroundColor: rc.club.color }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                                  {t(rc.club.name)}
                                </span>
                                {isAllyCoalitionMode && isPrimary && (
                                  <span className="rounded bg-[var(--accent-gold-soft)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--accent-gold)] shrink-0">
                                    {t('主視角')}
                                  </span>
                                )}
                                {isAllyCoalitionMode && !isPrimary && isAllySelected && (
                                  <span className="rounded bg-[rgba(88,169,116,0.22)] px-1.5 py-0.5 text-[9px] font-bold text-[#8ee6a8] shrink-0">
                                    {t('盟友可控')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {hall ? t(hall.name) : ''}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isAllyCoalitionMode && isAllySelected && !isPrimary && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setPrimaryCoalitionClub(
                                    rc.club.id,
                                    rc.rankedMembers[0]?.member.id ?? '',
                                  )
                                }}
                                className="rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-gold)] hover:text-[var(--accent-gold)] cursor-pointer"
                              >
                                {t('設為主視角')}
                              </button>
                            )}
                            <span className="font-num text-xs font-semibold text-[var(--text-secondary)] w-16 text-right">
                              {formatNumber(rc.totalPower)}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* 40 Members Picker */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden lg:col-span-6">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <span>
                      {t(selectedClub.club.name)} —{' '}
                      {t('選擇觀戰玩家')}
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      {selectedClub.memberCount} {t('人')}
                    </span>
                  </div>
                  {isAllyCoalitionMode && coalitionClubs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-3 py-2 text-[11px]">
                      <span className="text-[var(--text-muted)] shrink-0">
                        {t('已選盟友聯軍')}：
                      </span>
                      {coalitionClubs.map((c) => {
                        const isCur = c.club.id === selectedClub.club.id
                        return (
                          <button
                            key={c.club.id}
                            type="button"
                            onClick={() =>
                              setPrimaryCoalitionClub(
                                c.club.id,
                                c.rankedMembers[0]?.member.id ?? '',
                              )
                            }
                            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                              isCur
                                ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                                : 'border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-xs shrink-0"
                              style={{ backgroundColor: c.club.color }}
                            />
                            <span>#{c.rank} {t(c.club.name)}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {selectedClub.rankedMembers.map((rm) => {
                      const active = rm.member.id === selectedMember?.member.id
                      return (
                        <button
                          key={rm.member.id}
                          type="button"
                          onClick={() =>
                            setPlayerControlTarget(selectedClub.club.id, rm.member.id)
                          }
                          className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-gold-soft)]'
                              : 'hover:bg-[var(--bg-hover)]/50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-7 font-num text-xs text-[var(--text-muted)]">
                              #{rm.rankInClub}
                            </span>
                            <RoleBadge role={rm.role} />
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {t(rm.member.name)}
                            </span>
                          </div>
                          <span className="font-num text-xs font-semibold text-[var(--accent-gold)] shrink-0">
                            {formatNumber(rm.member.basePower)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Diplomacy Settings for the other 19 Clubs */}
          {activeStep === 2 && selectedClub && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[var(--text-primary)]">
                    {t('設定其餘 19 個社團的結盟狀態')}
                  </h2>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {t('本方社團：')}
                    <strong style={{ color: selectedClub.club.color }} className="mx-1">
                      #{selectedClub.rank} {t(selectedClub.club.name)}
                    </strong>
                    {myHall ? `（${t(myHall.name)}）` : ''} ·{' '}
                    {t('盟友')} <strong className="font-num text-[var(--status-ok)]">{dipCounts.ally}</strong> /{' '}
                    {t('中立')} <strong className="font-num text-[var(--text-primary)]">{dipCounts.neutral}</strong> /{' '}
                    {t('敵對')} <strong className="font-num text-[var(--status-danger)]">{dipCounts.hostile}</strong>
                  </p>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => applyQuickDiplomacy('all_neutral')}
                    className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('全部中立')}
                  </button>
                  <button
                    id="btn-dip-ally-nearest"
                    type="button"
                    onClick={() => applyQuickDiplomacy('ally_nearest_3')}
                    className="rounded border border-[rgba(88,169,116,0.4)] bg-[rgba(88,169,116,0.12)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-ok)] hover:bg-[rgba(88,169,116,0.2)] cursor-pointer"
                  >
                    {t('鄰近 3 社團結盟')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickDiplomacy('coalition_vs_top')}
                    className="rounded border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-gold)] cursor-pointer"
                  >
                    {t('合縱抗強權')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickDiplomacy('all_hostile')}
                    className="rounded border border-[rgba(217,91,83,0.4)] bg-[rgba(217,91,83,0.12)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-danger)] cursor-pointer"
                  >
                    {t('全部敵對')}
                  </button>
                </div>
              </div>

              {/* Top-4 Manual vs Rank-5+ Auto-Random Notice */}
              <div
                id="setup-priority-rule-banner"
                className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs ${
                  isTop4Club
                    ? 'border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                <Crosshair className="h-4 w-4 shrink-0" />
                <span>
                  {isTop4Club
                    ? t(`本方社團戰力排名第 #${selectedClub.rank} 名（前 4 名）：完成外交設定後，點擊「下一步」自訂 AI 優先進攻敵對／中立社團次序。`)
                    : t(`本方社團戰力排名第 #${selectedClub.rank} 名（第 5 名起）：進入戰局時將由系統自動隨機設定 AI 優先攻擊敵對／中立社團的次序。`)}
                </span>
              </div>

              {/* Diplomacy Rules Reference Strip */}
              <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-[11px] md:grid-cols-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[var(--status-ok)]">
                    <Handshake className="h-3.5 w-3.5" />
                    <span>{t('盟友')}</span>
                  </div>
                  <p className="leading-relaxed text-[var(--text-secondary)]">
                    {t('會攻擊敵對與中立社團的建築物；絕不與本社團或其他盟友互相攻打。我方可對鄰近盟友建築按「請求佔領」，盟友撤退後由我方正常攻打奪取，亦可讓出相鄰建築予盟友攻佔。')}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t('中立（預設）')}</span>
                  </div>
                  <p className="leading-relaxed text-[var(--text-secondary)]">
                    {t('不結盟，會攻擊本社團、盟友、其他中立及敵對社團的建築物；默認優先進攻英靈殿，同時搶奪未佔領與敵方據點。')}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[var(--status-danger)]">
                    <Swords className="h-3.5 w-3.5" />
                    <span>{t('敵對')}</span>
                  </div>
                  <p className="leading-relaxed text-[var(--text-secondary)]">
                    {t('會攻擊本社團、盟友與中立社團的建築物（敵對社團之間互不攻打），積極擴張並優先圍攻我方及盟友領地與社團大廳。')}
                  </p>
                </div>
              </div>

              {/* 19-Club Diplomacy Table */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                <div className="max-h-[340px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                  {other19Clubs.map(({ rc, hall, dist, relation }) => (
                    <div
                      key={rc.club.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--bg-hover)]/35"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 font-num font-bold text-[var(--text-muted)]">
                          #{rc.rank}
                        </span>
                        <span
                          className="h-3 w-3 rounded-xs shrink-0"
                          style={{ backgroundColor: rc.club.color }}
                        />
                        <span className="font-semibold text-[var(--text-primary)]">
                          {t(rc.club.name)}
                        </span>
                        <span className="font-num text-[11px] text-[var(--text-muted)]">
                          {formatNumber(rc.totalPower)}
                        </span>
                        {hall && (
                          <span className="hidden sm:inline text-[11px] text-[var(--text-muted)]">
                            · {t(hall.name)}（{t('距離')} {dist}）
                          </span>
                        )}
                      </div>

                      {/* 3-way Diplomacy Toggle */}
                      <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5">
                        {(
                          [
                            { id: 'ally' as const, label: t('盟友'), activeCls: 'bg-[rgba(88,169,116,0.22)] text-[var(--status-ok)]' },
                            { id: 'neutral' as const, label: t('中立'), activeCls: 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' },
                            { id: 'hostile' as const, label: t('敵對'), activeCls: 'bg-[rgba(217,91,83,0.22)] text-[var(--status-danger)]' },
                          ]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setClubDiplomacy(rc.club.id, opt.id)}
                            className={`rounded px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                              relation === opt.id
                                ? opt.activeCls
                                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: AI Priority Attack Target Order (Exclusively for Top 4 Power Clubs) */}
          {activeStep === 3 && selectedClub && isTop4Club && (
            <div id="setup-step-4-priority" className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Crosshair className="h-5 w-5 text-[var(--accent-gold)]" />
                    <span>{t('設定 AI 優先攻擊敵對／中立社團次序')}</span>
                  </h2>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {t('本方戰力前 4 強社團：')}
                    <strong style={{ color: selectedClub.club.color }} className="mx-1">
                      #{selectedClub.rank} {t(selectedClub.club.name)}
                    </strong>
                    · {t('AI 玩家將優先向排在最前的社團方向前進（若英靈殿未被佔領，會先奪下英靈殿再向該社團方向推進）；目標淘汰後自動依序切換下一個。')}
                  </p>
                </div>

                {/* Quick Priority Sorting Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    id="btn-priority-sort-hostile"
                    type="button"
                    onClick={() => sortPriorityTargets('hostile_first')}
                    className="rounded border border-[rgba(217,91,83,0.4)] bg-[rgba(217,91,83,0.12)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-danger)] hover:bg-[rgba(217,91,83,0.2)] cursor-pointer"
                  >
                    {t('敵對優先')}
                  </button>
                  <button
                    id="btn-priority-sort-nearest"
                    type="button"
                    onClick={() => sortPriorityTargets('nearest')}
                    className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('距離由近到遠')}
                  </button>
                  <button
                    id="btn-priority-sort-power"
                    type="button"
                    onClick={() => sortPriorityTargets('power_desc')}
                    className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('戰力由高到低')}
                  </button>
                  <button
                    id="btn-priority-sort-random"
                    type="button"
                    onClick={() => sortPriorityTargets('random')}
                    className="flex items-center gap-1 rounded border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-gold)] cursor-pointer"
                  >
                    <Shuffle className="h-3 w-3" />
                    <span>{t('隨機排序')}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                {priorityTargets.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                    {t('目前已與全部 19 個社團結盟，無敵對或中立社團可設定進攻次序。')}
                  </div>
                ) : (
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {priorityTargets.map(({ rc, hall, dist, relation }, idx) => {
                      const isPrimary = idx === 0
                      return (
                        <div
                          key={rc.club.id}
                          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                            isPrimary
                              ? 'bg-[var(--accent-gold-soft)]'
                              : 'hover:bg-[var(--bg-hover)]/35'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`inline-flex h-6 min-w-[2.2rem] items-center justify-center rounded px-1.5 font-num text-[11px] font-bold ${
                                isPrimary
                                  ? 'bg-[var(--accent-gold)] text-[#12100c]'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                              }`}
                            >
                              #{idx + 1}
                            </span>
                            <span
                              className="h-3 w-3 rounded-xs shrink-0"
                              style={{ backgroundColor: rc.club.color }}
                            />
                            <span className="font-semibold text-[var(--text-primary)]">
                              {t(rc.club.name)}
                            </span>
                            {isPrimary && (
                              <span className="rounded bg-[rgba(217,91,83,0.22)] px-1.5 py-0.5 text-[10px] font-bold text-[#f3938b]">
                                {t('首要進攻目標')}
                              </span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                relation === 'hostile'
                                  ? 'bg-[rgba(217,91,83,0.18)] text-[var(--status-danger)]'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {relation === 'hostile' ? t('敵對') : t('中立')}
                            </span>
                            <span className="font-num text-[11px] text-[var(--text-muted)]">
                              {t('戰力')} #{rc.rank} ({formatNumber(rc.totalPower)})
                            </span>
                            {hall && (
                              <span className="hidden md:inline text-[11px] text-[var(--text-muted)]">
                                · {t(hall.name)}（{t('距離')} {dist}）
                              </span>
                            )}
                          </div>

                          {/* Reorder Buttons */}
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              title={t('設為第 1 優先目標')}
                              onClick={() => movePriorityItem(idx, 0)}
                              className="flex items-center gap-0.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-gold)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <ChevronsUp className="h-3.5 w-3.5" />
                              <span>{t('置頂')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === 0}
                              title={t('上移一位')}
                              onClick={() => movePriorityItem(idx, idx - 1)}
                              className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === priorityTargets.length - 1}
                              title={t('下移一位')}
                              onClick={() => movePriorityItem(idx, idx + 1)}
                              className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Wizard Action Bar */}
      <footer className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-3.5">
        <button
          type="button"
          onClick={() => {
            if (activeStep === 1) setAppMode('home')
            else setStep((activeStep - 1) as 1 | 2 | 3)
          }}
          className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{activeStep === 1 ? t('返回主界面') : t('上一步')}</span>
        </button>

        <div className="flex items-center gap-3">
          {!isCoalitionValid && (
            <span className="text-xs font-semibold text-[#f7a8a2]">
              {t('盟友社團模擬模式最少需要設定 2 個社團')}
            </span>
          )}
          {activeStep < maxStep ? (
            <button
              id="btn-setup-next"
              type="button"
              disabled={!isCoalitionValid}
              onClick={() => setStep((activeStep + 1) as 1 | 2 | 3)}
              className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-6 py-2 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>{t('下一步')}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              id="btn-enter-battle"
              type="button"
              disabled={!isCoalitionValid}
              onClick={handleLaunch}
              className="flex items-center gap-2 rounded-md bg-[var(--accent-gold)] px-7 py-2 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>
                {isAllyCoalitionMode ? t('進入盟友社團模擬') : t('進入 AI 觀戰視角')}
              </span>
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}
