import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Crosshair,
  Dices,
  Eye,
  FastForward,
  Feather,
  Flame,
  Gamepad2,
  Handshake,
  HeartPulse,
  Pause,
  Play,
  RotateCcw,
  Route,
  Shield,
  Skull,
  Swords,
  Trophy,
  Zap,
} from 'lucide-react'
import {
  SIM_TICK_SECONDS,
  SimulationEngine,
  areClubsAllied,
  buildMatchAnalyticsReport,
  calcEffectivePower,
  getClubRelationToFocus,
  rankAllClubs,
} from '../../engine'
import type {
  AxialCoord,
  BattleEventKind,
  BattleRenderSnapshot,
  GameCommand,
  HexTileConfig,
  MatchAnalyticsReport,
  TacticalOrderKind,
  TacticalOrderRole,
  ValhallaRouteMode,
} from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { HexMapCanvas } from '../../renderer/HexMapCanvas'
import { formatNumber } from '../../utils/io'
import { useT } from '../../utils/useT'
import { RoleBadge } from '../admin/RoleBadge'
import { BuildingTacticalPanel } from './BuildingTacticalPanel'
import { SettlementModal } from './SettlementModal'
import { SpecificMemberOrderModal } from './SpecificMemberOrderModal'

interface BattleArenaProps {
  mode: 'spectate' | 'play'
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onPortraitCompactChange?: (active: boolean) => void
}

const SPEED_OPTIONS = [1, 2, 5, 10] as const

function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec))
  if (s >= 3600) {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const r = s % 60
    return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  }
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

const STATUS_LABELS: Record<string, { text: string; color: string }> = {
  idle: { text: '待命駐守', color: 'var(--status-ok)' },
  moving: { text: '行軍移動中', color: 'var(--accent-gold)' },
  in_pvp: { text: 'PvP 對戰中', color: 'var(--status-danger)' },
  sieging: { text: '攻城守衛中', color: '#e68a3e' },
  dead: { text: '陣亡待復活', color: 'var(--text-muted)' },
}

export function BattleArena({ mode, onNotify, onPortraitCompactChange }: BattleArenaProps) {
  const { t } = useT()
  const clubs = useConfigStore((s) => s.clubs)
  const mapTiles = useConfigStore((s) => s.mapTiles)
  const rules = useConfigStore((s) => s.rules)
  const diplomacy = useConfigStore((s) => s.diplomacy)
  const attackPriorityClubIds = useConfigStore((s) => s.attackPriorityClubIds)
  const updateRules = useConfigStore((s) => s.updateRules)
  const setAppMode = useConfigStore((s) => s.setAppMode)
  const playerControlClubId = useConfigStore((s) => s.playerControlClubId)
  const playerControlMemberId = useConfigStore((s) => s.playerControlMemberId)
  const simulationMode = useConfigStore((s) => s.simulationMode)

  const rankedClubs = useMemo(() => rankAllClubs(clubs), [clubs])

  // Home Club & Original Member chosen in [1. 選擇社團與視角] — never mutated by spectate dropdowns!
  const homeClubObj =
    rankedClubs.find((rc) => rc.club.id === playerControlClubId) ?? rankedClubs[0]
  const initialMemberId =
    homeClubObj?.rankedMembers.find((rm) => rm.member.id === playerControlMemberId)
      ?.member.id ??
    homeClubObj?.rankedMembers[0]?.member.id ??
    null

  // In 盟友社團模擬 mode, user manually commands ALL allied coalition clubs (Primary + all 'ally' clubs)
  const controlledClubIds = useMemo(() => {
    if (!homeClubObj) return []
    if (simulationMode !== 'ally_coalition') return [homeClubObj.club.id]
    const ids = [homeClubObj.club.id]
    for (const rc of rankedClubs) {
      if (rc.club.id !== homeClubObj.club.id && diplomacy[rc.club.id] === 'ally') {
        ids.push(rc.club.id)
      }
    }
    return ids
  }, [homeClubObj, simulationMode, rankedClubs, diplomacy])

  const [activeCommandClubId, setActiveCommandClubId] = useState<string>(
    () => homeClubObj?.club.id ?? '',
  )

  // Live Spectate POV Club & Member (can switch freely during simulation without resetting the match!)
  const [viewClubId, setViewClubId] = useState<string>(() => homeClubObj?.club.id ?? '')
  const [viewUnitId, setViewUnitId] = useState<string>(() => initialMemberId ?? '')
  const [followMemberCamera, setFollowMemberCamera] = useState<boolean>(false)
  const lastTrackedCoordRef = useRef<{ q: number; r: number } | null>(null)

  useEffect(() => {
    if (homeClubObj) {
      setViewClubId(homeClubObj.club.id)
      setActiveCommandClubId(homeClubObj.club.id)
    }
    if (initialMemberId) setViewUnitId(initialMemberId)
    setFollowMemberCamera(false)
    lastTrackedCoordRef.current = null
  }, [homeClubObj?.club.id, initialMemberId, simulationMode])

  const effectiveCommandClubId = controlledClubIds.includes(activeCommandClubId)
    ? activeCommandClubId
    : homeClubObj?.club.id ?? ''

  const selectedClubObj =
    rankedClubs.find((rc) => rc.club.id === viewClubId) ?? homeClubObj
  const activeFocusUnitId =
    selectedClubObj?.rankedMembers.find((rm) => rm.member.id === viewUnitId)
      ?.member.id ??
    selectedClubObj?.rankedMembers[0]?.member.id ??
    null

  const diplomacyConfig = useMemo(
    () => ({
      focusClubId: homeClubObj?.club.id ?? null,
      relations: diplomacy,
      attackPriorityClubIds:
        homeClubObj && homeClubObj.rank <= 4 ? attackPriorityClubIds : undefined,
    }),
    [homeClubObj, diplomacy, attackPriorityClubIds],
  )

  const engineRef = useRef<SimulationEngine | null>(null)
  const [simVersion, setSimVersion] = useState(0)
  const [running, setRunning] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1)
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('b_0_0')
  const [buildingPanelOpen, setBuildingPanelOpen] = useState(false)
  const [isPortrait, setIsPortrait] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(orientation: portrait), (max-width: 1023px)').matches
      : false,
  )
  const [focusCoord, setFocusCoord] = useState<{ q: number; r: number; nonce: number } | null>(null)
  const [showAdjacency, setShowAdjacency] = useState(false)
  const [eventFilter, setEventFilter] = useState<'all' | BattleEventKind>('all')
  const [settlementOpen, setSettlementOpen] = useState(false)
  const [settlementReport, setSettlementReport] = useState<MatchAnalyticsReport | null>(null)
  const [specificMemberModal, setSpecificMemberModal] = useState<{
    open: boolean
    kind: TacticalOrderKind
    buildingId: string
  } | null>(null)
  const [dismissedDeathKey, setDismissedDeathKey] = useState<string | null>(null)
  const [isMapInteracting, setIsMapInteracting] = useState(false)
  const [portraitCompactActive, setPortraitCompactActive] = useState(false)

  const isPortraitCompact = isPortrait && portraitCompactActive

  useEffect(() => {
    onPortraitCompactChange?.(isPortraitCompact)
    return () => {
      onPortraitCompactChange?.(false)
    }
  }, [isPortraitCompact, onPortraitCompactChange])

  useEffect(() => {
    const mq = window.matchMedia('(orientation: portrait), (max-width: 1023px)')
    const onChange = () => setIsPortrait(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resetSimulation = useCallback(
    (autoStart = false) => {
      const eng = new SimulationEngine(clubs, mapTiles, rules, {
        controlledUnitId: mode === 'play' ? initialMemberId : null,
        aiEnabled: true,
        diplomacy: diplomacyConfig,
      })
      engineRef.current = eng
      setRunning(autoStart)
      setSettlementOpen(false)
      setSettlementReport(null)
      setDismissedDeathKey(null)
      setFollowMemberCamera(false)
      lastTrackedCoordRef.current = null
      if (homeClubObj) setViewClubId(homeClubObj.club.id)
      if (initialMemberId) setViewUnitId(initialMemberId)
      setSimVersion((v) => v + 1)

      if (initialMemberId) {
        const u = eng.units[initialMemberId]
        const hall = u ? eng.buildings[u.currentBuildingId] : undefined
        if (hall) {
          setSelectedBuildingId(hall.id)
          setFocusCoord({ q: hall.q, r: hall.r, nonce: Date.now() })
        }
      }
    },
    [clubs, mapTiles, rules, mode, homeClubObj, initialMemberId, diplomacyConfig],
  )

  useEffect(() => {
    resetSimulation(false)
  }, [
    clubs,
    mapTiles,
    rules.rngSeed,
    rules.matchmakingDistanceMode,
    rules.randomizeClubHallPlacement,
    diplomacyConfig,
  ]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync controlledUnitId when toggling between play & spectate
  useEffect(() => {
    const eng = engineRef.current
    if (!eng) return
    eng.setControlledUnit(mode === 'play' ? initialMemberId : null)
    setSimVersion((v) => v + 1)
  }, [mode, initialMemberId])

  // Live camera follow while tracking a selected member's movement
  useEffect(() => {
    if (!followMemberCamera || isMapInteracting) return
    const eng = engineRef.current
    if (!eng || !activeFocusUnitId) return
    const u = eng.units[activeFocusUnitId]
    if (!u) return
    let targetCoord: { q: number; r: number } | null = null
    if (u.status === 'moving' && u.movePath.length > 0) {
      const progress =
        u.moveTotalSeconds > 0
          ? Math.max(0, Math.min(1, 1 - u.moveRemainingSeconds / u.moveTotalSeconds))
          : 0
      const idx = Math.min(u.movePath.length - 1, Math.floor(progress * u.movePath.length))
      targetCoord = { q: u.movePath[idx].q, r: u.movePath[idx].r }
    } else {
      const b = eng.buildings[u.currentBuildingId]
      if (b) targetCoord = { q: b.q, r: b.r }
    }
    if (!targetCoord) return
    const prev = lastTrackedCoordRef.current
    if (!prev || prev.q !== targetCoord.q || prev.r !== targetCoord.r) {
      lastTrackedCoordRef.current = targetCoord
      setFocusCoord({ q: targetCoord.q, r: targetCoord.r, nonce: Date.now() })
    }
  }, [followMemberCamera, isMapInteracting, simVersion, activeFocusUnitId])

  const triggerMatchSettlement = useCallback(
    (eng: SimulationEngine) => {
      const rep = buildMatchAnalyticsReport(eng)
      setSettlementReport(rep)
      setSettlementOpen(true)
      onNotify(t('戰局結束！已生成社團與個人雙排行榜及平衡分析報表。'), 'ok')
    },
    [onNotify, t],
  )

  // Real-time Fixed-Timestep Simulation Loop
  useEffect(() => {
    if (!running) return
    let rafId = 0
    let lastTime = performance.now()
    let accumulator = 0

    const frame = (now: number) => {
      const eng = engineRef.current
      if (!eng || eng.finished) {
        setRunning(false)
        setSimVersion((v) => v + 1)
        return
      }
      const realDelta = Math.min(0.1, (now - lastTime) / 1000)
      lastTime = now
      accumulator += realDelta * speed

      let stepped = false
      const maxTicksPerFrame = 20
      let count = 0
      while (accumulator >= SIM_TICK_SECONDS && count < maxTicksPerFrame && !eng.finished) {
        eng.stepOneTick()
        accumulator -= SIM_TICK_SECONDS
        count++
        stepped = true
      }

      if (stepped) {
        setSimVersion((v) => v + 1)
      }
      if (eng.finished) {
        setRunning(false)
        triggerMatchSettlement(eng)
        return
      }
      rafId = requestAnimationFrame(frame)
    }

    rafId = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(rafId)
  }, [running, speed, triggerMatchSettlement])

  const handleFastForwardToEnd = () => {
    const eng = engineRef.current
    setPortraitCompactActive(false)
    if (!eng || eng.finished) return
    setRunning(false)
    const remainingTicks = Math.ceil(
      (rules.matchDurationSeconds - eng.elapsedSeconds) / SIM_TICK_SECONDS,
    ) + 5
    eng.stepTicks(remainingTicks)
    setSimVersion((v) => v + 1)
    if (eng.finished) {
      triggerMatchSettlement(eng)
    }
  }

  const engine = engineRef.current

  const controlledClubsList = useMemo(() => {
    if (!engine) return []
    return controlledClubIds
      .map((id) => engine.clubs[id])
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        eliminated: c.eliminated,
      }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, controlledClubIds, simVersion])

  // Auto-fallback if currently commanded coalition club gets eliminated
  const resolvedCommandClubId = useMemo(() => {
    if (!engine) return effectiveCommandClubId
    const cur = engine.clubs[effectiveCommandClubId]
    if (cur && !cur.eliminated) return cur.id
    const firstAlive = controlledClubIds.find((id) => engine.clubs[id] && !engine.clubs[id].eliminated)
    return firstAlive ?? effectiveCommandClubId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, effectiveCommandClubId, controlledClubIds, simVersion])

  const snapshot: BattleRenderSnapshot | null = useMemo(() => {
    if (!engine) return null
    return engine.getRenderSnapshot(activeFocusUnitId, resolvedCommandClubId || null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, simVersion, activeFocusUnitId, resolvedCommandClubId])

  const liveClubStandings = useMemo(() => {
    if (!engine) return []
    return engine.clubOrder
      .map((id) => engine.clubs[id])
      .sort((a, b) => {
        if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1
        if (b.score !== a.score) return b.score - a.score
        return b.totalKills - a.totalKills
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, simVersion])

  const focusUnit =
    engine && activeFocusUnitId ? engine.units[activeFocusUnitId] ?? null : null
  const focusClub =
    engine && resolvedCommandClubId ? engine.clubs[resolvedCommandClubId] ?? null : null
  const focusActiveDuel =
    engine && focusUnit?.duelId ? engine.duels[focusUnit.duelId] ?? null : null

  const selectedBuilding =
    engine && selectedBuildingId ? engine.buildings[selectedBuildingId] ?? null : null
  const selectedBuildingVis =
    snapshot && selectedBuildingId ? snapshot.buildings[selectedBuildingId] ?? null : null

  const sendPlayerCommand = (cmd: GameCommand, successMsg?: string) => {
    const eng = engineRef.current
    if (!eng) return
    const res = eng.dispatchCommand(cmd)
    if (!res.ok) {
      onNotify(t(res.reason ?? '無法執行指令'), 'error')
      return
    }
    setSimVersion((v) => v + 1)
    if (successMsg) onNotify(t(successMsg), 'ok')
  }

  const selectedBuildingQueues = useMemo(() => {
    if (!engine || !selectedBuildingId) return null
    return engine.getBuildingQueues(selectedBuildingId, resolvedCommandClubId || null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, selectedBuildingId, resolvedCommandClubId, simVersion])

  const travelSecondsToSelected = useMemo(() => {
    if (!engine || !focusUnit || !selectedBuildingId) return null
    if (focusUnit.currentBuildingId === selectedBuildingId) return 0
    const path = engine.getCachedPath(focusUnit.currentBuildingId, selectedBuildingId, focusUnit.clubId)
    return path ? path.travelSeconds : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusUnit, selectedBuildingId, simVersion])

  const handleSelectCommandClub = (clubId: string, panToHall = false) => {
    if (!controlledClubIds.includes(clubId)) return
    setActiveCommandClubId(clubId)
    if (panToHall) {
      const target = rankedClubs.find((rc) => rc.club.id === clubId)
      const firstMemberId = target?.rankedMembers[0]?.member.id ?? ''
      setViewClubId(clubId)
      setViewUnitId(firstMemberId)
      setFollowMemberCamera(false)
      lastTrackedCoordRef.current = null
      const hallId = engineRef.current?.clubs[clubId]?.homeHallId
      const hall = hallId ? engineRef.current?.buildings[hallId] : undefined
      if (hall) {
        setSelectedBuildingId(hall.id)
        setFocusCoord({ q: hall.q, r: hall.r, nonce: Date.now() })
      }
    }
  }

  const handleMapTileClick = (tile: HexTileConfig) => {
    if (!tile.building || !engine) return
    const bId = tile.building.id
    const b = engine.buildings[bId]
    // In Ally Coalition mode, clicking a building owned by one of our controlled allies automatically
    // switches command focus to that owning ally so its cede/defense commands are immediately ready!
    if (
      simulationMode === 'ally_coalition' &&
      b?.ownerClubId &&
      controlledClubIds.includes(b.ownerClubId) &&
      !engine.clubs[b.ownerClubId]?.eliminated
    ) {
      setActiveCommandClubId(b.ownerClubId)
    }
    setSelectedBuildingId(bId)
    // Clicking ANY building (captured or uncaptured) opens the Tactical Building Panel (right in landscape, bottom in portrait)
    setBuildingPanelOpen(true)
  }

  const focusCameraOnUnitNow = (unitId: string | null) => {
    const eng = engineRef.current
    if (!eng || !unitId) return
    const u = eng.units[unitId]
    if (!u) return
    let targetCoord: { q: number; r: number } | null = null
    if (u.status === 'moving' && u.movePath.length > 0) {
      const progress =
        u.moveTotalSeconds > 0
          ? Math.max(0, Math.min(1, 1 - u.moveRemainingSeconds / u.moveTotalSeconds))
          : 0
      const idx = Math.min(u.movePath.length - 1, Math.floor(progress * u.movePath.length))
      targetCoord = { q: u.movePath[idx].q, r: u.movePath[idx].r }
    } else {
      const b = eng.buildings[u.currentBuildingId]
      if (b) targetCoord = { q: b.q, r: b.r }
    }
    if (targetCoord) {
      lastTrackedCoordRef.current = targetCoord
      setFocusCoord({ q: targetCoord.q, r: targetCoord.r, nonce: Date.now() })
    }
  }

  const handleFocusUnitCamera = () => {
    if (!activeFocusUnitId) return
    setFollowMemberCamera(true)
    focusCameraOnUnitNow(activeFocusUnitId)
  }

  const handleReturnToOriginalMember = () => {
    if (!homeClubObj || !initialMemberId) return
    setViewClubId(homeClubObj.club.id)
    setViewUnitId(initialMemberId)
    setFollowMemberCamera(true)
    lastTrackedCoordRef.current = null
    focusCameraOnUnitNow(initialMemberId)
    const origName = engineRef.current?.units[initialMemberId]?.name
    if (origName) {
      onNotify(`${t('已返回原追蹤成員：')}${t(origName)}`, 'ok')
    }
  }

  const reachableTargetList = useMemo(() => {
    if (mode !== 'play' || !engine || !focusUnit || !snapshot) return []
    const list = Array.from(snapshot.controlledReachableTargets)
      .map((bId) => {
        const b = engine.buildings[bId]
        const path = engine.getCachedPath(focusUnit.currentBuildingId, bId, focusUnit.clubId)
        return b && path ? { building: b, steps: path.steps, seconds: path.travelSeconds } : null
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
    list.sort((a, b) => a.steps - b.steps)
    return list.slice(0, 10)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, engine, focusUnit, snapshot, simVersion])

  const focusPathHighlight: AxialCoord[] | undefined =
    focusUnit?.status === 'moving' && focusUnit.movePath.length > 0
      ? focusUnit.movePath
      : undefined

  // Check if selected building is an ADJACENT non-hall Ally-owned building so user can press [請求佔領]!
  const canRequestAllyYield = Boolean(
    engine &&
      focusClub &&
      selectedBuilding &&
      engine.canRequestAllyYield(focusClub.id, selectedBuilding.id),
  )

  // Check if selected building is an owned non-hall building bordering an Ally so user can press [讓盟友佔領此建築物]!
  const cedeEligibleAllies = useMemo(() => {
    if (!engine || !focusClub || !selectedBuilding) return []
    return engine.getAdjacentAllyClubsForCede(focusClub.id, selectedBuilding.id).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusClub, selectedBuilding, simVersion])

  const activeYieldInfo = useMemo(() => {
    if (!engine || !selectedBuilding) return null
    const order = engine.getYieldedBuildingOrder(selectedBuilding.id)
    if (!order) return null
    return {
      fromClubId: order.fromClubId,
      toClubId: order.toClubId,
      fromClubName: engine.clubs[order.fromClubId]?.name ?? '',
      toClubName: engine.clubs[order.toClubId]?.name ?? '',
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, selectedBuilding, simVersion])

  const handleCedeBuildingToAlly = (allyClubId: string) => {
    if (!focusClub || !selectedBuilding || !engine) return
    const allyName = engine.clubs[allyClubId]?.name ?? '盟友'
    sendPlayerCommand(
      {
        type: 'CEDE_BUILDING_TO_ALLY',
        ownerClubId: focusClub.id,
        buildingId: selectedBuilding.id,
        targetAllyClubId: allyClubId,
      },
      `已下達「讓盟友佔領此建築物」：我方全員離開「${selectedBuilding.name}」（歸屬與血量不變），鄰近盟友「${allyName}」將正常攻打奪取`,
    )
  }

  const valhallaRouteMode: ValhallaRouteMode | null =
    engine && focusClub ? engine.getValhallaRouteMode(focusClub.id) : null
  const focusClubOwnsValhalla = Boolean(
    engine && focusClub && engine.buildings[engine.valhallaId]?.ownerClubId === focusClub.id,
  )
  const valhallaShortestRemainingHops = useMemo(() => {
    if (!engine || !focusClub || focusClubOwnsValhalla) return 0
    return engine.computeShortestValhallaRoutePlan(focusClub.id).remainingHops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusClub, focusClubOwnsValhalla, simVersion])
  const valhallaLowestHpSummary = useMemo(() => {
    if (!engine || !focusClub || focusClubOwnsValhalla) {
      return { remainingHops: 0, totalRemainingHp: 0 }
    }
    const plan = engine.computeLowestHpValhallaRoutePlan(focusClub.id)
    return { remainingHops: plan.remainingHops, totalRemainingHp: plan.totalRemainingHp }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusClub, focusClubOwnsValhalla, simVersion])

  const handleToggleValhallaRouteMode = (mode: ValhallaRouteMode) => {
    if (!focusClub || focusClub.eliminated) return
    const nextEnabled = valhallaRouteMode !== mode
    const label =
      mode === 'min_hp'
        ? '以建築物總血量最低的路線進攻英靈殿'
        : '以建築物總量最少的路線進攻英靈殿'
    sendPlayerCommand(
      {
        type: 'SET_VALHALLA_SHORTEST_ROUTE',
        clubId: focusClub.id,
        enabled: nextEnabled,
        mode,
      },
      nextEnabled
        ? `已啟動「${label}」（75% AI 跟隨，佔領英靈殿後自動回復正常）`
        : `已取消「${label}」，AI 已回復正常`,
    )
  }

  const canIssueAttackOrder = Boolean(
    engine && focusClub && selectedBuilding && engine.canIssueAttackOrder(focusClub.id, selectedBuilding.id),
  )
  const canIssueDefenseOrder = Boolean(
    engine && focusClub && selectedBuilding && engine.canIssueDefenseOrder(focusClub.id, selectedBuilding.id),
  )
  const buildingUnderEnemyThreat = Boolean(
    engine &&
      focusClub &&
      selectedBuilding &&
      canIssueDefenseOrder &&
      engine.isBuildingUnderEnemyThreat(focusClub.id, selectedBuilding.id),
  )
  const tacticalOrderSummary = useMemo(() => {
    if (!engine || !focusClub || !selectedBuilding) return null
    if (canIssueAttackOrder) {
      return engine.getBuildingTacticalOrderSummary(focusClub.id, selectedBuilding.id, 'attack')
    }
    if (canIssueDefenseOrder) {
      return engine.getBuildingTacticalOrderSummary(focusClub.id, selectedBuilding.id, 'defense')
    }
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusClub, selectedBuilding, canIssueAttackOrder, canIssueDefenseOrder, simVersion])

  const handleIssueTacticalOrder = (
    kind: TacticalOrderKind,
    role: TacticalOrderRole,
    overrideBuildingId?: string,
  ) => {
    if (!focusClub || focusClub.eliminated || !engine) return
    const targetBId = overrideBuildingId ?? selectedBuilding?.id
    if (!targetBId) return
    const targetB = engine.buildings[targetBId]
    if (!targetB) return
    const actionLabel = kind === 'attack' ? '進攻' : role === 'concentrated' ? '回防' : '駐守'
    const roleLabel =
      role === 'hunter'
        ? '獵影'
        : role === 'breaker'
          ? '破陣'
          : role === 'bulwark'
            ? '鐵壁'
            : role === 'member'
              ? '成員'
              : '集中'
    sendPlayerCommand(
      {
        type: 'ISSUE_TACTICAL_ORDER',
        clubId: focusClub.id,
        buildingId: targetBId,
        kind,
        role,
      },
      role === 'concentrated'
        ? `已下達「集中${actionLabel}」「${targetB.name}」（75% AI 含雙獵影與雙破陣跟隨，先前跟隨指令已失效）`
        : `已下達「${roleLabel}${actionLabel}」「${targetB.name}」`,
    )
  }

  const handleClearTacticalOrders = () => {
    if (!focusClub || !selectedBuilding) return
    sendPlayerCommand(
      {
        type: 'CLEAR_TACTICAL_ORDERS',
        clubId: focusClub.id,
        buildingId: selectedBuilding.id,
      },
      `已解除對「${selectedBuilding.name}」的跟隨指令`,
    )
  }

  const specificMemberRoster = useMemo(() => {
    if (!engine || !focusClub || !specificMemberModal?.open) return []
    return engine.getClubMemberTacticalRoster(focusClub.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, focusClub, specificMemberModal, simVersion])

  const handleOpenSpecificMemberPicker = (kind: TacticalOrderKind) => {
    if (!selectedBuilding) return
    setSpecificMemberModal({
      open: true,
      kind,
      buildingId: selectedBuilding.id,
    })
  }

  const handleAssignSpecificMember = (unitId: string) => {
    if (!engine || !focusClub || !specificMemberModal) return
    const targetB = engine.buildings[specificMemberModal.buildingId]
    const targetU = engine.units[unitId]
    if (!targetB || !targetU) return
    const actionLabel = specificMemberModal.kind === 'attack' ? '進攻' : '駐守'
    sendPlayerCommand(
      {
        type: 'ASSIGN_UNIT_TACTICAL_ORDER',
        clubId: focusClub.id,
        unitId,
        buildingId: targetB.id,
        kind: specificMemberModal.kind,
      },
      `已指定「${targetU.name}」前往${actionLabel}「${targetB.name}」`,
    )
  }

  const handleClearSpecificMemberOrder = (unitId: string) => {
    if (!engine || !focusClub) return
    const targetU = engine.units[unitId]
    sendPlayerCommand(
      {
        type: 'CLEAR_UNIT_TACTICAL_ORDER',
        clubId: focusClub.id,
        unitId,
      },
      targetU ? `已解除「${targetU.name}」的指定指令` : '已解除成員指定指令',
    )
  }

  // Trigger urgent toast warning when our Club Hall transitions into under-attack state
  const homeHallAlert = snapshot?.homeHallAlert ?? null
  const prevHomeHallAlertRef = useRef(false)
  useEffect(() => {
    const active = Boolean(homeHallAlert)
    if (active && !prevHomeHallAlertRef.current && homeHallAlert) {
      const attackerNames =
        homeHallAlert.attackers.length > 0
          ? homeHallAlert.attackers.map((a) => `「${t(a.clubName)}」`).join('、')
          : t('敵方社團')
      onNotify(
        t(
          `警示！我方社團大廳「${homeHallAlert.hallName}」正遭遇${attackerNames}進攻！（血量 ${homeHallAlert.hp}/${homeHallAlert.maxHp}）`,
        ),
        'error',
      )
    }
    prevHomeHallAlertRef.current = active
  }, [homeHallAlert, onNotify, t])

  const canUseFeather = Boolean(
    mode === 'play' &&
      focusUnit &&
      focusUnit.status === 'moving' &&
      focusUnit.feathers > 0 &&
      focusUnit.featherCooldownRemaining <= 0 &&
      focusUnit.moveRemainingSeconds >= rules.featherDisableUnderSeconds,
  )
  const featherDisabledReason = !focusUnit
    ? ''
    : focusUnit.status !== 'moving'
      ? t('僅行軍時可用')
      : focusUnit.feathers <= 0
        ? t('羽毛已耗盡')
        : focusUnit.featherCooldownRemaining > 0
          ? t(`冷卻中（${Math.ceil(focusUnit.featherCooldownRemaining)}秒）`)
          : focusUnit.moveRemainingSeconds < rules.featherDisableUnderSeconds
            ? t(`低於 ${rules.featherDisableUnderSeconds} 秒禁用`)
            : ''

  const canManualRespawn = Boolean(
    mode === 'play' &&
      focusUnit &&
      focusClub &&
      !focusClub.eliminated &&
      focusUnit.status === 'idle',
  )
  const respawnDisabledReason = !focusUnit
    ? ''
    : focusUnit.status === 'moving'
      ? t('移動中禁用')
      : focusUnit.status === 'in_pvp' || focusUnit.status === 'sieging'
        ? t('戰鬥中禁用')
        : focusUnit.status === 'dead'
          ? t('已陣亡')
          : ''

  const canUseSerum = Boolean(
    mode === 'play' &&
      focusUnit &&
      focusClub &&
      !focusClub.eliminated &&
      focusUnit.status === 'dead' &&
      focusUnit.serums > 0,
  )

  const filteredEvents = useMemo(() => {
    const all = engine?.events ?? []
    if (eventFilter === 'all') return all.slice(0, 40)
    return all.filter((e) => e.kind === eventFilter).slice(0, 40)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, simVersion, eventFilter])

  const elapsedPct = engine
    ? Math.min(100, (engine.elapsedSeconds / Math.max(1, rules.matchDurationSeconds)) * 100)
    : 0
  const phase2Pct = Math.min(
    100,
    (rules.phase2UnlockSeconds / Math.max(1, rules.matchDurationSeconds)) * 100,
  )

  return (
    <div
      id="battle-arena-root"
      className="flex h-full min-h-0 flex-col select-none no-touch-select"
      onContextMenu={(e) => {
        if (
          !(
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement ||
            e.target instanceof HTMLSelectElement
          )
        ) {
          e.preventDefault()
        }
      }}
    >
      {/* Top Battle Command & Playback HUD */}
      {isPortraitCompact ? (
        <div
          id="battle-portrait-compact-hud"
          className="flex flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
        >
          {/* Row 1: Play/Pause icon + Reset icon + Speed selector + Fast-Forward icon */}
          <div className="flex items-center gap-2">
            <button
              id="btn-sim-play-pause"
              type="button"
              disabled={engine?.finished}
              title={running ? t('暫停戰局') : t('開始模擬')}
              onClick={() => setRunning((r) => !r)}
              className={`flex h-8 w-10 items-center justify-center rounded-md transition-colors cursor-pointer disabled:opacity-40 ${
                running
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] border border-[rgba(214,164,75,0.45)]'
                  : 'bg-[var(--accent-gold)] text-[#12100c] hover:bg-[var(--accent-gold-hover)]'
              }`}
            >
              {running ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
            </button>

            <button
              id="btn-sim-reset"
              type="button"
              title={t('重置戰局')}
              onClick={() => resetSimulation(false)}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5 text-xs">
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp}
                  id={`btn-speed-${sp}x`}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className={`rounded px-2 py-1 font-num text-xs font-semibold cursor-pointer ${
                    speed === sp
                      ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>

            {!engine?.finished ? (
              <button
                id="btn-fast-forward"
                type="button"
                title={t('快轉結算並恢復完整介面')}
                onClick={handleFastForwardToEnd}
                className="flex h-8 w-9 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent-gold)] cursor-pointer"
              >
                <FastForward className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                id="btn-open-settlement"
                type="button"
                onClick={() => {
                  setPortraitCompactActive(false)
                  if (engine) {
                    setSettlementReport(buildMatchAnalyticsReport(engine))
                    setSettlementOpen(true)
                  }
                }}
                className="flex h-8 items-center gap-1 rounded-md bg-[var(--accent-gold)] px-2.5 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] cursor-pointer"
              >
                <Trophy className="h-3.5 w-3.5" />
                <span>{t('結算')}</span>
              </button>
            )}
          </div>

          {/* Row 2: Countdown + Phase Bar + 連地路線 + 外交設定 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span
                id="hud-countdown"
                className="font-num text-base font-bold tracking-tight text-[var(--text-primary)] shrink-0"
              >
                {formatClock(engine?.remainingSeconds ?? rules.matchDurationSeconds)}
              </span>
              <div className="min-w-0 flex-1 max-w-[140px]">
                <div className="truncate text-[10px] mb-1">
                  <span
                    className={`font-semibold ${
                      engine?.phase2Active ? 'text-[var(--status-danger)]' : 'text-[#6ec6e6]'
                    }`}
                  >
                    {engine?.finished
                      ? t('比賽已結束')
                      : engine?.phase2Active
                        ? t('混戰期・大廳解鎖')
                        : t('安全期・大廳不可攻打')}
                  </span>
                </div>
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                  <div
                    className="h-full transition-all duration-150"
                    style={{
                      width: `${elapsedPct}%`,
                      backgroundColor: engine?.phase2Active ? '#dc654f' : '#d6a44b',
                    }}
                  />
                  <span
                    className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                    style={{ left: `${phase2Pct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs">
              <label className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAdjacency}
                  onChange={(e) => setShowAdjacency(e.target.checked)}
                  className="accent-[var(--accent-gold)]"
                />
                <span>{t('連地路線')}</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setPortraitCompactActive(false)
                  setAppMode('setup')
                }}
                className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-gold)] cursor-pointer"
              >
                <Handshake className="h-3.5 w-3.5" />
                <span>{t('外交設定')}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              id="btn-sim-play-pause"
              type="button"
              disabled={engine?.finished}
              onClick={() => {
                const nextRunning = !running
                setRunning(nextRunning)
                if (isPortrait && nextRunning) {
                  setPortraitCompactActive(true)
                }
              }}
              className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                running
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] border border-[rgba(214,164,75,0.45)]'
                  : 'bg-[var(--accent-gold)] text-[#12100c] hover:bg-[var(--accent-gold-hover)]'
              }`}
            >
              {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              <span>
                {running
                  ? t('暫停戰局')
                  : engine && engine.elapsedSeconds > 0
                    ? t('繼續戰局')
                    : t('開始模擬')}
              </span>
            </button>

          <button
            id="btn-sim-reset"
            type="button"
            onClick={() => {
              resetSimulation(false)
              onNotify(t(`已重置戰局（Seed ${rules.rngSeed}）`), 'ok')
            }}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('重置')}</span>
          </button>

          {/* Club Hall Random Placement Toggle ([社團位置隨機分配] [開啟] [關閉]) */}
          <div
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs"
            title={t('開啟時不套用戰力差距離規則，僅嚴格依四色圈於各色圈內隨機分配大廳位置；關閉時套用常規規則')}
          >
            <span className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
              {t('社團位置隨機分配')}
            </span>
            <button
              id="btn-random-hall-on"
              type="button"
              onClick={() => {
                setRunning(false)
                let nextSeed = Math.floor(Math.random() * 89999999) + 10000000
                if (nextSeed === rules.rngSeed) nextSeed += 7919
                updateRules({ randomizeClubHallPlacement: true, rngSeed: nextSeed })
                onNotify(
                  t(`已開啟「社團位置隨機分配」（嚴格依四色圈內隨機落位，Seed ${nextSeed}）`),
                  'ok',
                )
              }}
              className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                rules.randomizeClubHallPlacement
                  ? 'bg-[var(--accent-gold)] text-[#12100c]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('開啟')}
            </button>
            <button
              id="btn-random-hall-off"
              type="button"
              onClick={() => {
                setRunning(false)
                updateRules({ randomizeClubHallPlacement: false })
                onNotify(t('已關閉「社團位置隨機分配」，恢復套用常規戰力差距離落位規則'), 'ok')
              }}
              className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                !rules.randomizeClubHallPlacement
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] border border-[rgba(214,164,75,0.4)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('關閉')}
            </button>
          </div>

          {/* Speed Selector */}
          <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5 text-xs">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                id={`btn-speed-${sp}x`}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`rounded px-2.5 py-1 font-num text-xs font-semibold cursor-pointer ${
                  speed === sp
                    ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>

          {/* Fast-forward to Settlement (ideal for rapid balance testing) */}
          {!engine?.finished ? (
            <button
              id="btn-fast-forward"
              type="button"
              title={t('一鍵快轉至結算以檢視平衡數據')}
              onClick={handleFastForwardToEnd}
              className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent-gold)] cursor-pointer"
            >
              <FastForward className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('快轉結算')}</span>
            </button>
          ) : (
            <button
              id="btn-open-settlement"
              type="button"
              onClick={() => {
                if (engine) {
                  setSettlementReport(buildMatchAnalyticsReport(engine))
                  setSettlementOpen(true)
                }
              }}
              className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-3 py-1.5 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] cursor-pointer"
            >
              <Trophy className="h-3.5 w-3.5" />
              <span>{t('檢視結算排行榜')}</span>
            </button>
          )}

          {/* Seeded RNG Lock */}
          <div className="hidden lg:flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs">
            <span className="text-[11px] text-[var(--text-muted)]">Seed</span>
            <input
              id="arena-seed-input"
              type="number"
              min={1}
              value={rules.rngSeed}
              onChange={(e) => {
                const next = Math.max(1, Math.floor(Number(e.target.value) || 1))
                updateRules({ rngSeed: next })
              }}
              className="w-20 bg-transparent font-num text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
            />
            <button
              type="button"
              title={t('隨機新種子')}
              onClick={() => {
                const next = Math.floor(Math.random() * 89999999) + 10000000
                updateRules({ rngSeed: next })
              }}
              className="text-[var(--text-muted)] hover:text-[var(--accent-gold)] cursor-pointer"
            >
              <Dices className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Center Countdown & 10:00 Phase Bar */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <span
              id="hud-countdown"
              className="font-num text-lg font-bold tracking-tight text-[var(--text-primary)]"
            >
              {formatClock(engine?.remainingSeconds ?? rules.matchDurationSeconds)}
            </span>
            <div className="w-36 sm:w-44">
              <div className="flex items-center justify-between text-[10px] mb-1">
                <span
                  className={`font-semibold ${
                    engine?.phase2Active ? 'text-[var(--status-danger)]' : 'text-[#6ec6e6]'
                  }`}
                >
                  {engine?.finished
                    ? t('比賽已結束')
                    : engine?.phase2Active
                      ? t('混戰期・大廳解鎖 & 戰略部+傷')
                      : t('安全期・大廳不可攻打')}
                </span>
              </div>
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                <div
                  className="h-full transition-all duration-150"
                  style={{
                    width: `${elapsedPct}%`,
                    backgroundColor: engine?.phase2Active ? '#dc654f' : '#d6a44b',
                  }}
                />
                <span
                  className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                  style={{ left: `${phase2Pct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="hidden xl:flex items-center gap-3 border-l border-[var(--border-subtle)] pl-3 text-[11px] font-num text-[var(--text-secondary)]">
            <span>
              {t('行軍')} {snapshot?.movingUnits.length ?? 0}
            </span>
            <span>PvP {engine?.totalPvpResolved ?? 0}</span>
            <span>
              {t('攻城')} {engine?.totalSiegeHits ?? 0}
            </span>
          </div>
        </div>

        {/* Right Controls: Diplomacy shortcut & Layer toggle */}
        <div className="flex items-center gap-2.5 text-xs">
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={showAdjacency}
              onChange={(e) => setShowAdjacency(e.target.checked)}
              className="accent-[var(--accent-gold)]"
            />
            <span>{t('連地路線')}</span>
          </label>
          <button
            type="button"
            onClick={() => setAppMode('setup')}
            className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-gold)] cursor-pointer"
          >
            <Handshake className="h-3.5 w-3.5" />
            <span>{t('外交設定')}</span>
          </button>
        </div>
      </div>
      )}

      {/* Urgent Warning Banner when Our Club Hall is Under Attack */}
      {homeHallAlert && focusClub && (
        <div
          id="alert-home-hall-under-attack"
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(255,75,75,0.75)] bg-gradient-to-r from-[#5c1212] via-[#7f1d1d] to-[#5c1212] px-5 py-2 text-xs text-white shadow-lg"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 animate-pulse text-[#fde047]" />
            <span className="font-bold tracking-wide">
              {t('警示！我方社團大廳遭遇進攻：')}
              {t(homeHallAlert.hallName)}
            </span>
            <span className="rounded bg-black/35 px-1.5 py-0.5 font-num text-[11px] font-semibold text-[#fecaca]">
              HP {homeHallAlert.hp}/{homeHallAlert.maxHp}
            </span>
            {homeHallAlert.attackers.length > 0 && (
              <span className="truncate text-[11px] text-[#ffe4e6]">
                {t('進攻社團：')}
                {homeHallAlert.attackers
                  .map((a) => `${t(a.clubName)}(${a.count})`)
                  .join('、')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              id="btn-alert-locate-hall"
              type="button"
              onClick={() => {
                const h = engine?.buildings[homeHallAlert.hallId]
                if (h) {
                  setSelectedBuildingId(h.id)
                  setFocusCoord({ q: h.q, r: h.r, nonce: Date.now() })
                  setBuildingPanelOpen(true)
                }
              }}
              className="rounded border border-white/30 bg-black/30 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-black/50 cursor-pointer"
            >
              {t('定位大廳並調度回防')}
            </button>
            <button
              id="btn-alert-concentrated-defend"
              type="button"
              onClick={() => handleIssueTacticalOrder('defense', 'concentrated', homeHallAlert.hallId)}
              className="rounded border border-[#fde047] bg-[#eab308] px-2.5 py-1 text-[11px] font-bold text-[#1a1204] hover:bg-[#facc15] cursor-pointer"
            >
              {t('集中回防 (75% AI)')}
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Column Tactical Arena (flex column in portrait so map stays strict 1:1 square) */}
      <div
        className={
          isPortrait
            ? 'flex flex-1 min-h-0 flex-col overflow-hidden'
            : 'grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12'
        }
      >
        {/* Left Sidebar: Live 20-Club Standings with Diplomacy Badges */}
        <aside className="hidden lg:flex min-h-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)] lg:col-span-3 xl:col-span-2">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5 text-xs">
            <span className="font-bold text-[var(--text-primary)]">{t('即時社團積分')}</span>
            <span className="font-num text-[11px] text-[var(--text-muted)]">
              {t('存活')} {liveClubStandings.filter((c) => !c.eliminated).length}/20
            </span>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {liveClubStandings.map((club, idx) => {
              const hall = engine?.buildings[club.homeHallId]
              const hallHpPct = hall ? Math.round((hall.hp / Math.max(1, hall.maxHp)) * 100) : 0
              const rel = getClubRelationToFocus(club.id, diplomacyConfig)
              return (
                <button
                  key={club.id}
                  type="button"
                  onClick={() => {
                    if (hall) {
                      setSelectedBuildingId(hall.id)
                      setFocusCoord({ q: hall.q, r: hall.r, nonce: Date.now() })
                      setBuildingPanelOpen(true)
                    }
                  }}
                  className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                    club.eliminated
                      ? 'opacity-45 bg-[var(--bg-canvas)]'
                      : rel === 'self'
                        ? 'bg-[var(--accent-gold-soft)]'
                        : 'hover:bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-5 font-num text-[11px] font-bold text-[var(--text-muted)] shrink-0">
                        #{idx + 1}
                      </span>
                      <span
                        className="h-2.5 w-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: club.color }}
                      />
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {t(club.name)}
                      </span>
                      {rel === 'ally' && (
                        <span className="rounded bg-[rgba(88,169,116,0.2)] px-1 text-[9px] font-bold text-[var(--status-ok)] shrink-0">
                          {t('盟')}
                        </span>
                      )}
                      {rel === 'hostile' && (
                        <span className="rounded bg-[rgba(217,91,83,0.2)] px-1 text-[9px] font-bold text-[var(--status-danger)] shrink-0">
                          {t('敵')}
                        </span>
                      )}
                    </div>
                    <span className="font-num text-xs font-bold text-[var(--accent-gold)] shrink-0">
                      {club.eliminated ? t('淘汰') : `${club.score}${t('分')}`}
                    </span>
                  </div>
                  {!club.eliminated && (
                    <div className="mt-1 flex items-center justify-between pl-6 text-[10px] text-[var(--text-muted)] font-num">
                      <span>
                        {t('據點')} {club.ownedBuildingIds.size}
                      </span>
                      {club.strategicCount > 0 && (
                        <span className="text-[#5fc4e6] font-semibold">{t('戰略+')}</span>
                      )}
                      <span>
                        {t('大廳')} {hallHpPct}%
                      </span>
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        </aside>

        {/* Center: Live HTML5 Canvas 2D Map (fixed 1:1 square in portrait mode!) */}
        <div
          className={`relative flex flex-col border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] ${
            isPortrait
              ? buildingPanelOpen
                ? 'flex-1 min-h-0'
                : 'shrink-0'
              : 'min-h-0 lg:col-span-5 xl:col-span-7'
          }`}
        >
          <div
            id="battle-map-viewport"
            className={
              isPortrait
                ? 'relative aspect-square w-full shrink-0 touch-none'
                : 'relative flex-1 min-h-[260px] touch-none'
            }
          >
            <HexMapCanvas
              tiles={mapTiles}
              adjacencyEdges={engine?.graph.edges}
              showAdjacencyEdges={showAdjacency}
              showLabels
              battleSnapshot={snapshot}
              highlightPath={focusPathHighlight}
              selectedCoord={
                selectedBuilding ? { q: selectedBuilding.q, r: selectedBuilding.r } : null
              }
              focusCoord={focusCoord}
              onTileClick={handleMapTileClick}
              onTouchInteractChange={(active) => {
                setIsMapInteracting(active)
                if (active) setFollowMemberCamera(false)
              }}
            />
          </div>

          {/* Portrait Mode: Dock Tactical Building Panel directly at the BOTTOM of the 1:1 game viewport */}
          {isPortrait &&
            buildingPanelOpen &&
            selectedBuilding &&
            selectedBuildingQueues && (
              <div
                className={`flex-1 min-h-[220px] w-full border-t border-[var(--border-default)] ${
                  isMapInteracting ? 'overflow-hidden touch-none' : 'overflow-y-auto overscroll-contain'
                }`}
              >
                <BuildingTacticalPanel
                  mode={mode}
                  building={selectedBuilding}
                  ownerClub={
                    selectedBuilding.ownerClubId
                      ? engine?.clubs[selectedBuilding.ownerClubId] ?? null
                      : null
                  }
                  queues={selectedBuildingQueues}
                  focusUnit={focusUnit}
                  focusClub={focusClub}
                  controlledClubs={controlledClubsList}
                  onSelectCommandClub={(cId) => handleSelectCommandClub(cId, false)}
                  rules={rules}
                  isReachableTarget={Boolean(
                    snapshot?.controlledReachableTargets.has(selectedBuilding.id),
                  )}
                  travelSecondsToBuilding={travelSecondsToSelected}
                  canRequestAllyYield={canRequestAllyYield}
                  cedeEligibleAllies={cedeEligibleAllies}
                  activeYieldInfo={activeYieldInfo}
                  canIssueAttackOrder={canIssueAttackOrder}
                  canIssueDefenseOrder={canIssueDefenseOrder}
                  buildingUnderEnemyThreat={buildingUnderEnemyThreat}
                  tacticalOrderSummary={tacticalOrderSummary}
                  canUseFeather={canUseFeather}
                  canUseSerum={canUseSerum}
                  valhallaRouteMode={valhallaRouteMode}
                  focusClubOwnsValhalla={focusClubOwnsValhalla}
                  valhallaShortestRemainingHops={valhallaShortestRemainingHops}
                  valhallaLowestHpSummary={valhallaLowestHpSummary}
                  onToggleValhallaRouteMode={handleToggleValhallaRouteMode}
                  onClose={() => setBuildingPanelOpen(false)}
                  onSendLocationPing={() => {
                    setFocusCoord({
                      q: selectedBuilding.q,
                      r: selectedBuilding.r,
                      nonce: Date.now(),
                    })
                    onNotify(
                      t(`已發送定位：${selectedBuilding.name} (${selectedBuilding.q}, ${selectedBuilding.r})`),
                      'ok',
                    )
                  }}
                  onMarchToBuilding={() => {
                    if (!focusUnit) return
                    sendPlayerCommand(
                      {
                        type: 'MOVE_UNIT',
                        unitId: focusUnit.id,
                        targetBuildingId: selectedBuilding.id,
                      },
                      `已下令前往「${selectedBuilding.name}」`,
                    )
                  }}
                  onUseFeather={() => {
                    if (!focusUnit) return
                    sendPlayerCommand(
                      { type: 'USE_FEATHER', unitId: focusUnit.id },
                      `已使用羽毛加速（剩餘 ${focusUnit.feathers - 1} 個）`,
                    )
                  }}
                  onUseSerum={() => {
                    if (!focusUnit) return
                    sendPlayerCommand(
                      { type: 'USE_SERUM', unitId: focusUnit.id },
                      '已使用 [血清]，復活讀條 2 秒中！',
                    )
                  }}
                  onRequestAllyYield={() => {
                    if (!focusClub) return
                    sendPlayerCommand(
                      {
                        type: 'REQUEST_ALLY_YIELD',
                        requesterClubId: focusClub.id,
                        buildingId: selectedBuilding.id,
                      },
                      `盟友已撤退，建築歸屬與血量不變，本家部隊正正常攻打奪取「${selectedBuilding.name}」`,
                    )
                  }}
                  onCedeBuildingToAlly={handleCedeBuildingToAlly}
                  onIssueTacticalOrder={(kind, role) => handleIssueTacticalOrder(kind, role)}
                  onOpenSpecificMemberPicker={handleOpenSpecificMemberPicker}
                  onClearTacticalOrders={handleClearTacticalOrders}
                />
              </div>
            )}
        </div>

        {/* Right Panel / Portrait Info Panel: Scrollable vertically (locks only while actively touching/pinching the map) */}
        <aside
          id="battle-right-aside"
          className={`${
            isPortrait && buildingPanelOpen ? 'hidden' : 'flex'
          } ${isPortrait ? 'flex-1' : ''} min-h-0 flex-col bg-[var(--bg-surface)] lg:col-span-4 xl:col-span-3 divide-y divide-[var(--border-subtle)] ${
            isMapInteracting
              ? 'overflow-hidden touch-none'
              : 'overflow-y-auto overscroll-contain'
          }`}
        >
          {!isPortrait &&
          buildingPanelOpen &&
          selectedBuilding &&
          selectedBuildingQueues ? (
            <BuildingTacticalPanel
              mode={mode}
              building={selectedBuilding}
              ownerClub={
                selectedBuilding.ownerClubId
                  ? engine?.clubs[selectedBuilding.ownerClubId] ?? null
                  : null
              }
              queues={selectedBuildingQueues}
              focusUnit={focusUnit}
              focusClub={focusClub}
              controlledClubs={controlledClubsList}
              onSelectCommandClub={(cId) => handleSelectCommandClub(cId, false)}
              rules={rules}
              isReachableTarget={Boolean(
                snapshot?.controlledReachableTargets.has(selectedBuilding.id),
              )}
              travelSecondsToBuilding={travelSecondsToSelected}
              canRequestAllyYield={canRequestAllyYield}
              cedeEligibleAllies={cedeEligibleAllies}
              activeYieldInfo={activeYieldInfo}
              canIssueAttackOrder={canIssueAttackOrder}
              canIssueDefenseOrder={canIssueDefenseOrder}
              buildingUnderEnemyThreat={buildingUnderEnemyThreat}
              tacticalOrderSummary={tacticalOrderSummary}
              canUseFeather={canUseFeather}
              canUseSerum={canUseSerum}
              valhallaRouteMode={valhallaRouteMode}
              focusClubOwnsValhalla={focusClubOwnsValhalla}
              valhallaShortestRemainingHops={valhallaShortestRemainingHops}
              valhallaLowestHpSummary={valhallaLowestHpSummary}
              onToggleValhallaRouteMode={handleToggleValhallaRouteMode}
              onClose={() => setBuildingPanelOpen(false)}
              onSendLocationPing={() => {
                setFocusCoord({
                  q: selectedBuilding.q,
                  r: selectedBuilding.r,
                  nonce: Date.now(),
                })
                onNotify(
                  t(`已發送定位：${selectedBuilding.name} (${selectedBuilding.q}, ${selectedBuilding.r})`),
                  'ok',
                )
              }}
              onMarchToBuilding={() => {
                if (!focusUnit) return
                sendPlayerCommand(
                  {
                    type: 'MOVE_UNIT',
                    unitId: focusUnit.id,
                    targetBuildingId: selectedBuilding.id,
                  },
                  `已下令前往「${selectedBuilding.name}」`,
                )
              }}
              onUseFeather={() => {
                if (!focusUnit) return
                sendPlayerCommand(
                  { type: 'USE_FEATHER', unitId: focusUnit.id },
                  `已使用羽毛加速（剩餘 ${focusUnit.feathers - 1} 個）`,
                )
              }}
              onUseSerum={() => {
                if (!focusUnit) return
                sendPlayerCommand(
                  { type: 'USE_SERUM', unitId: focusUnit.id },
                  '已注射血清，立即滿精力復活！',
                )
              }}
              onRequestAllyYield={() => {
                if (!focusClub) return
                sendPlayerCommand(
                  {
                    type: 'REQUEST_ALLY_YIELD',
                    requesterClubId: focusClub.id,
                    buildingId: selectedBuilding.id,
                  },
                  `盟友已撤退，建築歸屬與血量不變，本家部隊正正常攻打奪取「${selectedBuilding.name}」`,
                )
              }}
              onCedeBuildingToAlly={handleCedeBuildingToAlly}
              onIssueTacticalOrder={(kind, role) => handleIssueTacticalOrder(kind, role)}
              onOpenSpecificMemberPicker={handleOpenSpecificMemberPicker}
              onClearTacticalOrders={handleClearTacticalOrders}
            />
          ) : (
            <>
          {/* 1. Player Control Console OR AI Spectate Player POV Card */}
          <section className="p-4 space-y-3 bg-[var(--bg-elevated)]/40">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-bold text-[var(--accent-gold)]">
                {mode === 'play' ? (
                  <Gamepad2 className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                <span>
                  {mode === 'play' ? t('單人操控指揮台') : t('AI 觀戰・社團玩家視角')}
                </span>
              </h2>
              <button
                type="button"
                onClick={handleFocusUnitCamera}
                className="flex items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Crosshair className="h-3 w-3" />
                <span>{t('定位視角')}</span>
              </button>
            </div>

            {/* Club & Member Selector (switches camera to Club Spawn / tracks Member without resetting simulation!) */}
            <div className="grid grid-cols-1 gap-2">
              <select
                id="play-select-club"
                value={selectedClubObj?.club.id ?? ''}
                onChange={(e) => {
                  const cId = e.target.value
                  const target = rankedClubs.find((rc) => rc.club.id === cId)
                  const firstMemberId = target?.rankedMembers[0]?.member.id ?? ''
                  setViewClubId(cId)
                  setViewUnitId(firstMemberId)
                  if (controlledClubIds.includes(cId)) {
                    setActiveCommandClubId(cId)
                  }
                  setFollowMemberCamera(false)
                  lastTrackedCoordRef.current = null
                  const eng = engineRef.current
                  const hallId = eng?.clubs[cId]?.homeHallId
                  const hall = hallId ? eng?.buildings[hallId] : undefined
                  if (hall) {
                    setSelectedBuildingId(hall.id)
                    setFocusCoord({ q: hall.q, r: hall.r, nonce: Date.now() })
                  }
                }}
                aria-label={t('選擇社團')}
                className="w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
              >
                {rankedClubs.map((rc) => (
                  <option key={rc.club.id} value={rc.club.id}>
                    #{rc.rank} {t(rc.club.name)}
                  </option>
                ))}
              </select>
              <select
                id="play-select-member"
                value={activeFocusUnitId ?? ''}
                onChange={(e) => {
                  const mId = e.target.value
                  setViewUnitId(mId)
                  setFollowMemberCamera(true)
                  lastTrackedCoordRef.current = null
                  focusCameraOnUnitNow(mId)
                }}
                aria-label={t('選擇玩家角色')}
                className="w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
              >
                {selectedClubObj?.rankedMembers.map((rm) => (
                  <option key={rm.member.id} value={rm.member.id}>
                    #{rm.rankInClub} {t(rm.member.name)}（{t('戰力')}{' '}
                    {formatNumber(rm.member.basePower)}）
                  </option>
                ))}
              </select>

              <button
                id="btn-return-original-member"
                type="button"
                onClick={handleReturnToOriginalMember}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>
                  {t('返回原追蹤成員')}
                  {initialMemberId && engine?.units[initialMemberId]
                    ? `（${t(engine.units[initialMemberId].name)}）`
                    : ''}
                </span>
              </button>
            </div>

            {/* Active AI Priority Attack Target Readout */}
            {engine && (() => {
              const targetClubId = engine.getActivePriorityTargetClubId()
              const targetClub = targetClubId ? engine.clubs[targetClubId] : null
              if (!targetClub) return null
              const valhallaUncaptured = !engine.buildings[engine.valhallaId]?.ownerClubId
              return (
                <div
                  id="hud-active-priority-target"
                  className="flex items-center justify-between gap-2 rounded-md border border-[rgba(217,91,83,0.3)] bg-[rgba(217,91,83,0.08)] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[var(--status-danger)] font-semibold shrink-0">
                      {t('AI 優先進攻')}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: targetClub.color }}
                    />
                    <span className="truncate font-bold text-[var(--text-primary)]">
                      #{targetClub.rank} {t(targetClub.name)}
                    </span>
                  </div>
                  <span className="shrink-0 text-[10px] text-[var(--accent-gold)]">
                    {valhallaUncaptured
                      ? t('先佔英靈殿')
                      : engine.focusAttackPriorityAutoRandomized
                        ? t('自動隨機')
                        : t('全力推進')}
                  </span>
                </div>
              )
            })()}

            {/* Ally Coalition Manual Command Switcher (盟友社團模擬) */}
            {controlledClubsList.length > 1 && (
              <div
                id="coalition-command-switcher"
                className="rounded-lg border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.08)] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1 font-bold text-[#8ee6a8]">
                    <Handshake className="h-3.5 w-3.5" />
                    <span>{t('盟友社團指揮切換')}</span>
                  </span>
                  {focusClub && (
                    <span className="truncate font-semibold text-[var(--accent-gold)] max-w-[120px]">
                      {t(focusClub.name)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {controlledClubsList.map((c) => {
                    const active = focusClub?.id === c.id
                    return (
                      <button
                        key={c.id}
                        type="button"
                        data-sidebar-cmd-club={c.id}
                        disabled={c.eliminated}
                        onClick={() => handleSelectCommandClub(c.id, true)}
                        className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                          active
                            ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: c.color }}
                        />
                        <span className="truncate max-w-[110px]">{t(c.name)}</span>
                        {c.eliminated && (
                          <span className="text-[10px] text-[var(--status-danger)]">
                            ({t('淘汰')})
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Home Club Tactical Directives: Min-Building & Lowest-HP Valhalla Rush (75% AI) */}
            {focusClub && !focusClub.eliminated && (
              <div className="space-y-1.5">
                <button
                  id="btn-valhalla-shortest-route"
                  type="button"
                  disabled={focusClubOwnsValhalla}
                  onClick={() => handleToggleValhallaRouteMode('min_buildings')}
                  className={`flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    focusClubOwnsValhalla
                      ? 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      : valhallaRouteMode === 'min_buildings'
                        ? 'border-[rgba(236,205,20,0.75)] bg-[rgba(236,205,20,0.18)] text-[#fde68a] hover:bg-[rgba(236,205,20,0.26)]'
                        : 'border-[rgba(214,164,75,0.45)] bg-[rgba(214,164,75,0.1)] text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.2)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 leading-snug">
                    <Route className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('以建築物總量最少的路線進攻英靈殿')}</span>
                  </span>
                  <span className="self-end rounded px-1.5 py-0.5 text-[10px] font-semibold bg-black/25">
                    {focusClubOwnsValhalla
                      ? t('已佔領・回復正常')
                      : valhallaRouteMode === 'min_buildings'
                        ? t(`執行中 75% AI（剩 ${valhallaShortestRemainingHops} 座）`)
                        : t(`未啟用・剩 ${valhallaShortestRemainingHops} 座`)}
                  </span>
                </button>

                <button
                  id="btn-valhalla-lowest-hp-route"
                  type="button"
                  disabled={focusClubOwnsValhalla}
                  onClick={() => handleToggleValhallaRouteMode('min_hp')}
                  className={`flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    focusClubOwnsValhalla
                      ? 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      : valhallaRouteMode === 'min_hp'
                        ? 'border-[rgba(134,227,138,0.75)] bg-[rgba(134,227,138,0.18)] text-[#bbf7d0] hover:bg-[rgba(134,227,138,0.26)]'
                        : 'border-[rgba(90,179,148,0.5)] bg-[rgba(90,179,148,0.1)] text-[#9ae6c5] hover:bg-[rgba(90,179,148,0.2)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 leading-snug">
                    <HeartPulse className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('以建築物總血量最低的路線進攻英靈殿')}</span>
                  </span>
                  <span className="self-end rounded px-1.5 py-0.5 text-[10px] font-semibold bg-black/25">
                    {focusClubOwnsValhalla
                      ? t('已佔領・回復正常')
                      : valhallaRouteMode === 'min_hp'
                        ? t(`執行中 75% AI（${valhallaLowestHpSummary.totalRemainingHp} HP／剩 ${valhallaLowestHpSummary.remainingHops} 座）`)
                        : t(`未啟用・總血量 ${valhallaLowestHpSummary.totalRemainingHp} HP`)}
                  </span>
                </button>
              </div>
            )}

            {/* Live Character Telemetry */}
            {focusUnit && focusClub && (
              <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: focusClub.color }}
                    />
                    <span className="truncate font-bold text-[var(--text-primary)]">
                      {t(focusUnit.name)}
                    </span>
                    <RoleBadge role={focusUnit.role} />
                  </div>
                  <span
                    className="text-[11px] font-semibold shrink-0"
                    style={{ color: STATUS_LABELS[focusUnit.status]?.color }}
                  >
                    {focusClub.eliminated
                      ? t('社團已淘汰')
                      : t(STATUS_LABELS[focusUnit.status]?.text ?? '')}
                  </span>
                </div>

                {/* Stamina & Effective Power Bar */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[var(--text-muted)]">
                      {t('精力')}{' '}
                      <strong className="font-num text-[var(--text-primary)]">
                        {focusUnit.stamina}
                      </strong>
                      /{rules.initialStamina}
                    </span>
                    <span className="font-num text-[var(--accent-gold)] font-semibold">
                      {t('實時戰力')}{' '}
                      {formatNumber(
                        calcEffectivePower(
                          focusUnit.basePower,
                          focusUnit.stamina,
                          rules.initialStamina,
                        ),
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${(focusUnit.stamina / Math.max(1, rules.initialStamina)) * 100}%`,
                        backgroundColor:
                          focusUnit.stamina > 50
                            ? '#58a974'
                            : focusUnit.stamina > 20
                              ? '#e5ae4d'
                              : '#dc654f',
                      }}
                    />
                  </div>
                </div>

                {focusUnit.status === 'moving' && focusUnit.targetBuildingId && (
                  <div className="rounded bg-[var(--bg-surface)] px-2.5 py-2 text-[11px] flex items-center justify-between">
                    <span className="text-[var(--text-secondary)]">
                      {t('前往')} {t(engine?.buildings[focusUnit.targetBuildingId]?.name ?? '')}
                    </span>
                    <span className="font-num font-bold text-[var(--accent-gold)]">
                      {t('剩餘')} {focusUnit.moveRemainingSeconds.toFixed(1)}s
                    </span>
                  </div>
                )}

                {focusUnit.status === 'in_pvp' && focusActiveDuel && (
                  <div className="rounded bg-[rgba(217,91,83,0.14)] px-2.5 py-2 text-[11px] text-[#f3a39e] flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Swords className="h-3.5 w-3.5" />
                      {t('PvP 交戰')}
                      {focusActiveDuel.ironWallTriggered ? t('（鐵壁 10s）') : ''}
                    </span>
                    <span className="font-num font-bold">
                      {focusActiveDuel.remainingSeconds.toFixed(1)}s
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between rounded bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px]">
                  <span className="text-[var(--text-secondary)]">
                    {t('重生技能')}{' '}
                    <strong className="font-num text-[var(--text-primary)]">
                      {Math.max(0, rules.freeRespawnLimit - focusUnit.freeRespawnsUsed)}/
                      {rules.freeRespawnLimit}
                    </strong>
                    <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                      ({t('陣亡後等')} {rules.freeRespawnSeconds}s)
                    </span>
                  </span>
                  <span
                    className="text-[var(--text-secondary)]"
                    title={t('使用道具 [血清] 後，等待 2 秒後即可復活')}
                  >
                    {t('血清')}{' '}
                    <strong className="font-num text-[var(--status-ok)]">
                      {focusUnit.serums}
                    </strong>
                  </span>
                </div>

                {focusUnit.status === 'dead' && !focusClub.eliminated && (
                  <div className="rounded bg-[var(--bg-surface)] px-2.5 py-2 text-[11px] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--text-secondary)]">
                        {focusUnit.serumRevivePending
                          ? t('使用 [血清] 復活讀條中')
                          : focusUnit.respawnRemainingSeconds > 0
                            ? `${t('陣亡等待 [重生] 技能')}（${t('剩餘')} ${Math.max(0, rules.freeRespawnLimit - focusUnit.freeRespawnsUsed)}/${rules.freeRespawnLimit}）`
                            : `${t('[重生] 技能次數已耗盡')} (0/${rules.freeRespawnLimit})`}
                      </span>
                      {focusUnit.respawnRemainingSeconds > 0 && (
                        <span className="font-num font-bold text-[var(--accent-gold)]">
                          {focusUnit.respawnRemainingSeconds.toFixed(1)}s
                        </span>
                      )}
                    </div>
                    {focusUnit.serumRevivePending && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)] border border-[rgba(88,169,116,0.35)]">
                        <div
                          className="h-full bg-[var(--status-ok)] transition-all duration-150"
                          style={{
                            width: `${Math.max(0, Math.min(100, ((2 - focusUnit.respawnRemainingSeconds) / 2) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                    {focusUnit.serums > 0 && !focusUnit.serumRevivePending && (
                      <button
                        id="btn-spectate-instant-serum"
                        type="button"
                        onClick={() =>
                          sendPlayerCommand(
                            { type: 'USE_SERUM', unitId: focusUnit.id },
                            `已使用 [血清]，復活讀條 2 秒中（剩餘 ${Math.max(0, focusUnit.serums - 1)} 支）`,
                          )
                        }
                        className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.16)] px-2 py-1 text-[11px] font-semibold text-[var(--status-ok)] hover:bg-[rgba(88,169,116,0.26)] cursor-pointer"
                      >
                        <HeartPulse className="h-3.5 w-3.5" />
                        <span>
                          {t('使用 [血清] 復活')}（{t('2s 讀條')} · {t('剩餘')} {focusUnit.serums}）
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {/* Action Buttons (Only interactive in Play Mode) */}
                {mode === 'play' && (
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                    <button
                      id="btn-player-feather"
                      type="button"
                      disabled={!canUseFeather}
                      title={featherDisabledReason || t('消耗 1 羽毛縮短行軍時間')}
                      onClick={() =>
                        sendPlayerCommand(
                          { type: 'USE_FEATHER', unitId: focusUnit.id },
                          `已使用羽毛加速（剩餘 ${focusUnit.feathers - 1} 個）`,
                        )
                      }
                      className="flex flex-col items-center justify-center rounded border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-1.5 py-1.5 text-[11px] font-semibold text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Feather className="h-3.5 w-3.5 mb-0.5" />
                      <span>
                        {focusUnit.featherCooldownRemaining > 0
                          ? `${t('羽毛')} (${Math.ceil(focusUnit.featherCooldownRemaining)}s)`
                          : `${t('羽毛')} (${focusUnit.feathers})`}
                      </span>
                    </button>

                    <button
                      id="btn-player-serum"
                      type="button"
                      disabled={!canUseSerum}
                      title={
                        canUseSerum
                          ? t(`消耗 1 支血清立即在大廳復活（剩餘 ${focusUnit.serums} / 已用 ${focusUnit.serumsUsed}）`)
                          : focusUnit.serums <= 0
                            ? t('血清已耗盡')
                            : t('僅陣亡時可用')
                      }
                      onClick={() =>
                        sendPlayerCommand(
                          { type: 'USE_SERUM', unitId: focusUnit.id },
                          `已注射血清，立即滿精力復活！（剩餘 ${Math.max(0, focusUnit.serums - 1)} 支）`,
                        )
                      }
                      className="flex flex-col items-center justify-center rounded border border-[rgba(88,169,116,0.4)] bg-[rgba(88,169,116,0.14)] px-1.5 py-1.5 text-[11px] font-semibold text-[var(--status-ok)] hover:bg-[rgba(88,169,116,0.24)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <HeartPulse className="h-3.5 w-3.5 mb-0.5" />
                      <span>
                        {t('血清')} ({focusUnit.serums})
                      </span>
                    </button>

                    <button
                      id="btn-player-respawn"
                      type="button"
                      disabled={!canManualRespawn}
                      title={respawnDisabledReason || t('手動進入陣亡狀態以返回大廳重置精力')}
                      onClick={() =>
                        sendPlayerCommand(
                          { type: 'MANUAL_RESPAWN', unitId: focusUnit.id },
                          '已觸發手動重生，進入復活倒數。',
                        )
                      }
                      className="flex flex-col items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Skull className="h-3.5 w-3.5 mb-0.5" />
                      <span>{t('手動重生')}</span>
                    </button>
                  </div>
                )}

                {/* Personal Stats */}
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 font-num text-[11px] text-[var(--text-muted)]">
                  <span>
                    {t('個人分')}{' '}
                    <strong className="text-[var(--accent-gold)]">{focusUnit.personalScore}</strong>
                  </span>
                  <span>
                    {t('擊殺')} {focusUnit.kills}
                  </span>
                  <span>
                    {t('陣亡')} {focusUnit.deaths}
                  </span>
                  <span>
                    {t('攻城')} {focusUnit.siegeHits}
                  </span>
                </div>

                {/* Quick Clickable Reachable Targets (Play mode) */}
                {mode === 'play' &&
                  (focusUnit.status === 'idle' || focusUnit.status === 'sieging') &&
                  reachableTargetList.length > 0 && (
                    <div className="border-t border-[var(--border-subtle)] pt-2">
                      <div className="text-[10px] font-semibold text-[var(--text-muted)] mb-1.5">
                        {t('可直達建築（點地圖綠圈或下方按鈕出兵）')}
                      </div>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                        {reachableTargetList.map(({ building, steps, seconds }) => {
                          const isAllyHeld =
                            building.ownerClubId &&
                            building.ownerClubId !== focusClub.id &&
                            areClubsAllied(focusClub.id, building.ownerClubId, diplomacyConfig)
                          return (
                            <button
                              key={building.id}
                              type="button"
                              onClick={() =>
                                sendPlayerCommand(
                                  {
                                    type: 'MOVE_UNIT',
                                    unitId: focusUnit.id,
                                    targetBuildingId: building.id,
                                  },
                                  `出發前往「${building.name}」（${steps} 格 / ${seconds} 秒）`,
                                )
                              }
                              className={`rounded border px-2 py-0.5 text-[10px] cursor-pointer ${
                                isAllyHeld
                                  ? 'border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.1)] text-[var(--status-ok)]'
                                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {isAllyHeld ? `[${t('盟')}] ` : ''}
                              {t(building.name)}{' '}
                              <span className="font-num text-[var(--text-muted)]">{seconds}s</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
              </div>
            )}
          </section>

          {/* 2. Selected Building Inspector (with Ally Yield Request button!) */}
          {selectedBuilding && selectedBuildingVis && (
            <section className="p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {t(selectedBuilding.name)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {t(rules.buildings[selectedBuilding.type].label)} · {t('佔領積分')} +
                    {selectedBuilding.points}
                  </div>
                </div>
                {selectedBuildingVis.isProtectedHall ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[rgba(90,180,230,0.16)] px-2 py-0.5 text-[10px] font-semibold text-[#6ec6e6]">
                    <Shield className="h-3 w-3" />
                    {t('安全期')}
                  </span>
                ) : selectedBuildingVis.hasActivePvp ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[rgba(220,101,79,0.2)] px-2 py-0.5 text-[10px] font-semibold text-[#f3a39e]">
                    <Flame className="h-3 w-3" />
                    {t('激戰中')}
                  </span>
                ) : selectedBuildingVis.hasActiveSiege ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-gold-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold)]">
                    <Zap className="h-3 w-3" />
                    {t('攻城中')}
                  </span>
                ) : null}
              </div>

              <div className="rounded bg-[var(--bg-canvas)] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-muted)]">{t('目前佔領方')}</span>
                  {selectedBuilding.ownerClubId && engine?.clubs[selectedBuilding.ownerClubId] ? (
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <span
                        className="h-2.5 w-2.5 rounded-xs"
                        style={{
                          backgroundColor: engine.clubs[selectedBuilding.ownerClubId].color,
                        }}
                      />
                      {t(engine.clubs[selectedBuilding.ownerClubId].name)}
                    </span>
                  ) : (
                    <span className="text-[var(--text-muted)]">{t('中立守衛')}</span>
                  )}
                </div>

                <div>
                  <div className="flex justify-between font-num text-[11px] mb-1">
                    <span className="text-[var(--text-muted)]">{t('建築耐久 HP')}</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {selectedBuilding.hp} / {selectedBuilding.maxHp}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${(selectedBuilding.hp / Math.max(1, selectedBuilding.maxHp)) * 100}%`,
                        backgroundColor:
                          selectedBuilding.hp > selectedBuilding.maxHp * 0.5
                            ? '#58a974'
                            : '#dc654f',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Explicit [請求] 佔領 Action for adjacent Ally building */}
              {canRequestAllyYield && focusClub && (
                <button
                  id="btn-request-ally-yield"
                  type="button"
                  onClick={() =>
                    sendPlayerCommand(
                      {
                        type: 'REQUEST_ALLY_YIELD',
                        requesterClubId: focusClub.id,
                        buildingId: selectedBuilding.id,
                      },
                      `已發出「請求佔領」，盟友自動撤退，我方 AI 出兵攻打「${selectedBuilding.name}」！`,
                    )
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.14)] px-3 py-1.5 text-xs font-semibold text-[var(--status-ok)] hover:bg-[rgba(88,169,116,0.24)] cursor-pointer"
                >
                  <Handshake className="h-3.5 w-3.5" />
                  <span>{t('請求佔領（盟友自動撤退・我方 AI 攻打）')}</span>
                </button>
              )}

              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                  {t('駐守單位')}（{t('共')} {selectedBuildingVis.occupantCount} {t('人')}）
                </div>
                {selectedBuildingVis.clubOccupants.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">{t('目前無任何社團駐軍')}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedBuildingVis.clubOccupants.map((co) => (
                      <span
                        key={co.clubId}
                        className="inline-flex items-center gap-1.5 rounded bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] border border-[var(--border-subtle)]"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: co.color }}
                        />
                        <span className="text-[var(--text-primary)]">
                          {t(engine?.clubs[co.clubId]?.name ?? '')}
                        </span>
                        <span className="font-num font-bold text-[var(--accent-gold)]">
                          {co.count}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 3. Filterable Live Battle Log Feed */}
          <section className="flex-1 p-4 space-y-2 min-h-[170px]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {t('即時戰報')}
              </h3>
              <div className="flex items-center gap-1 text-[10px]">
                {(
                  [
                    { id: 'all' as const, label: t('全部') },
                    { id: 'valhalla' as const, label: t('英靈殿') },
                    { id: 'diplomacy' as const, label: t('外交') },
                    { id: 'elimination' as const, label: t('淘汰') },
                    { id: 'pvp' as const, label: 'PvP' },
                  ]
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setEventFilter(chip.id)}
                    className={`rounded px-1.5 py-0.5 cursor-pointer ${
                      eventFilter === chip.id
                        ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              {filteredEvents.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-[var(--text-muted)]">
                  {t('尚無此分類戰報')}
                </p>
              ) : (
                filteredEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className={`rounded px-2.5 py-1.5 text-[11px] leading-relaxed ${
                      ev.kind === 'phase' || ev.kind === 'valhalla'
                        ? 'bg-[var(--accent-gold-soft)] text-[var(--text-primary)] border border-[rgba(214,164,75,0.3)]'
                        : ev.kind === 'elimination'
                          ? 'bg-[rgba(217,91,83,0.14)] text-[#f3a39e] border border-[rgba(217,91,83,0.3)]'
                          : ev.kind === 'diplomacy'
                            ? 'bg-[rgba(88,169,116,0.14)] text-[#9be0b2] border border-[rgba(88,169,116,0.3)]'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <span className="font-num text-[10px] text-[var(--text-muted)] mr-1.5">
                      {formatClock(rules.matchDurationSeconds - ev.timeSeconds)}
                    </span>
                    <span>{t(ev.message)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
            </>
          )}
        </aside>
      </div>

      {/* Specific Member Attack / Garrison Selection Modal */}
      {specificMemberModal && focusClub && engine?.buildings[specificMemberModal.buildingId] && (
        <SpecificMemberOrderModal
          open={specificMemberModal.open}
          kind={specificMemberModal.kind}
          clubName={focusClub.name}
          buildingId={specificMemberModal.buildingId}
          buildingName={engine.buildings[specificMemberModal.buildingId].name}
          attackRouteBlocked={
            specificMemberModal.kind === 'attack'
              ? engine.isAttackRouteBlocked(focusClub.id, specificMemberModal.buildingId)
              : false
          }
          roster={specificMemberRoster}
          onAssignMember={handleAssignSpecificMember}
          onClearMemberOrder={handleClearSpecificMemberOrder}
          onClose={() => setSpecificMemberModal(null)}
        />
      )}

      {/* Spectated Player Death & Serum Confirmation / 2-Second Progress Bar Modal */}
      {focusUnit &&
        focusClub &&
        !focusClub.eliminated &&
        focusUnit.status === 'dead' &&
        (focusUnit.serumRevivePending ||
          dismissedDeathKey !== `${focusUnit.id}:${focusUnit.deaths}`) && (() => {
          const remainingFree = Math.max(0, rules.freeRespawnLimit - focusUnit.freeRespawnsUsed)
          const waitSecs = Math.ceil(focusUnit.respawnRemainingSeconds)
          const serumPct = Math.max(
            0,
            Math.min(100, ((2 - focusUnit.respawnRemainingSeconds) / 2) * 100),
          )
          const deathKey = `${focusUnit.id}:${focusUnit.deaths}`

          return (
            <div
              id="spectate-death-serum-modal"
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            >
              <div className="w-full max-w-md rounded-2xl border border-[var(--border-default)] bg-[#14191d] p-5 text-[#ece8df] shadow-2xl space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[rgba(233,87,67,0.18)] text-[#ff9385]">
                    {focusUnit.serumRevivePending ? (
                      <HeartPulse className="h-5 w-5 text-[#7ae09c]" />
                    ) : (
                      <Skull className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white">
                      {focusUnit.serumRevivePending
                        ? t('血清復活讀條中')
                        : `${t(focusUnit.name)} — ${t('已陣亡')}`}
                    </h3>
                    <p className="text-[11px] text-[#9fa5ac]">
                      {t(focusClub.name)} · {t('剩餘血清')} {focusUnit.serums}
                    </p>
                  </div>
                </div>

                {focusUnit.serumRevivePending ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#cfd4d8]">{t('正在注射 [血清]，2 秒後復活...')}</span>
                      <span className="font-num font-bold text-[#7ae09c]">
                        {focusUnit.respawnRemainingSeconds.toFixed(1)}s
                      </span>
                    </div>
                    <div className="h-3 w-full overflow-hidden rounded-full bg-[#1e2428] border border-[rgba(88,169,116,0.45)]">
                      <div
                        className="h-full bg-gradient-to-r from-[#2e7d47] to-[#58c47c] transition-all duration-150"
                        style={{ width: `${serumPct}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-sm leading-relaxed text-[#ece8df]">
                      {remainingFree > 0
                        ? t(
                            `你已陣亡，等待${waitSecs}秒後可重生 (重生剩餘次數:${remainingFree}/${rules.freeRespawnLimit})。是否使用血清?`,
                          )
                        : t(
                            `你已陣亡，免費重生次數已用盡 (重生剩餘次數:0/${rules.freeRespawnLimit})。是否使用血清?`,
                          )}
                    </p>
                    <div className="flex items-center justify-end gap-2.5 pt-1">
                      <button
                        id="btn-death-modal-no"
                        type="button"
                        onClick={() => setDismissedDeathKey(deathKey)}
                        className="rounded-lg border border-white/15 bg-[#20262b] px-4 py-2 text-xs font-semibold text-[#cfd4d8] hover:bg-[#2c343b] hover:text-white cursor-pointer"
                      >
                        {t('否')}
                      </button>
                      <button
                        id="btn-death-modal-yes"
                        type="button"
                        disabled={focusUnit.serums <= 0}
                        onClick={() =>
                          sendPlayerCommand(
                            { type: 'USE_SERUM', unitId: focusUnit.id },
                            `已使用 [血清]，復活讀條 2 秒中（剩餘 ${Math.max(0, focusUnit.serums - 1)} 支）`,
                          )
                        }
                        className="rounded-lg bg-[#2e7d47] px-5 py-2 text-xs font-bold text-white hover:bg-[#389455] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {t('是')}（{t('血清')} {focusUnit.serums}）
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )
        })()}

      {/* Dual Leaderboard & Balance Analytics Settlement Modal (No Reward Mail) */}
      <SettlementModal
        open={settlementOpen}
        report={settlementReport}
        onClose={() => setSettlementOpen(false)}
        onReplaySameSeed={() => resetSimulation(true)}
        onBackToSetup={() => {
          setSettlementOpen(false)
          setAppMode('setup')
        }}
        onNotify={onNotify}
      />
    </div>
  )
}
