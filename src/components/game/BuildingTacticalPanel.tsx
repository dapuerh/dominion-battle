import { useState } from 'react'
import {
  AlertTriangle,
  Clock,
  Feather,
  Handshake,
  HeartPulse,
  MapPin,
  Navigation,
  Route,
  Shield,
  Swords,
  UserCheck,
  X,
} from 'lucide-react'
import { ROLE_META, calcEffectivePower } from '../../engine'
import type {
  BuildingQueueEntry,
  BuildingQueuesSnapshot,
  BuildingRuntimeState,
  BuildingTacticalOrderSummary,
  ClubRuntimeState,
  GameRulesConfig,
  TacticalOrderKind,
  TacticalOrderRole,
  UnitRuntimeState,
  ValhallaRouteMode,
} from '../../engine'
import { formatNumber } from '../../utils/io'
import { useT } from '../../utils/useT'

interface BuildingTacticalPanelProps {
  mode: 'play' | 'spectate'
  building: BuildingRuntimeState
  ownerClub: ClubRuntimeState | null
  queues: BuildingQueuesSnapshot
  focusUnit: UnitRuntimeState | null
  focusClub: ClubRuntimeState | null
  controlledClubs?: { id: string; name: string; color: string; eliminated: boolean }[]
  onSelectCommandClub?: (clubId: string) => void
  rules: GameRulesConfig
  isReachableTarget: boolean
  travelSecondsToBuilding: number | null
  canRequestAllyYield: boolean
  cedeEligibleAllies: { id: string; name: string; color: string }[]
  activeYieldInfo: {
    fromClubId: string
    toClubId: string
    fromClubName: string
    toClubName: string
  } | null
  canIssueAttackOrder: boolean
  canIssueDefenseOrder: boolean
  buildingUnderEnemyThreat: boolean
  tacticalOrderSummary: BuildingTacticalOrderSummary | null
  canUseFeather: boolean
  canUseSerum: boolean
  valhallaRouteMode: ValhallaRouteMode | null
  focusClubOwnsValhalla: boolean
  valhallaShortestRemainingHops: number
  valhallaLowestHpSummary: { remainingHops: number; totalRemainingHp: number }
  onToggleValhallaRouteMode: (mode: ValhallaRouteMode) => void
  onClose: () => void
  onSendLocationPing: () => void
  onMarchToBuilding: () => void
  onUseFeather: () => void
  onUseSerum: () => void
  onRequestAllyYield: () => void
  onCedeBuildingToAlly: (allyClubId: string) => void
  onIssueTacticalOrder: (kind: TacticalOrderKind, role: TacticalOrderRole) => void
  onOpenSpecificMemberPicker: (kind: TacticalOrderKind) => void
  onClearTacticalOrders: () => void
}

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.ceil(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function formatHhMmSs(sec: number): string {
  const s = Math.max(0, Math.ceil(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function QueueMemberRow({ entry }: { entry: BuildingQueueEntry }) {
  const { t } = useT()
  const staminaPct = Math.max(0, Math.min(100, (entry.stamina / Math.max(1, entry.maxStamina)) * 100))

  const relLabel =
    entry.relationToFocus === 'same_club'
      ? t('同社團')
      : entry.relationToFocus === 'ally'
        ? t('盟友')
        : entry.relationToFocus === 'hostile'
          ? t('敵對')
          : t('中立')

  const statusText =
    entry.manualOrderKind === 'attack'
      ? t('指定進攻中')
      : entry.manualOrderKind === 'defense'
        ? t('指定駐守中')
        : entry.status === 'moving'
          ? t('移動中')
          : entry.status === 'in_pvp'
            ? t('PvP中')
            : entry.status === 'sieging'
              ? t('攻城中')
              : t('駐守中')

  const statusColorClass =
    entry.manualOrderKind === 'attack'
      ? 'text-[#ff9385] font-semibold'
      : entry.manualOrderKind === 'defense'
        ? 'text-[#7ae09c] font-semibold'
        : 'text-[#c6cdd4]'

  const roleText = entry.role !== 'normal' ? t(ROLE_META[entry.role].label) : ''

  return (
    <div
      data-queue-member={entry.unitId}
      className="border-b border-white/8 px-3 py-2.5 text-xs hover:bg-white/[0.03] transition-colors"
    >
      <div className="flex items-stretch justify-between gap-2.5">
        {/* Left + Power (基礎戰力 / 實時戰力) + Stamina Bar */}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="truncate font-bold text-[#f2efe8]">{t(entry.name)}</span>
                {roleText && (
                  <span className="shrink-0 font-semibold text-[#e66c4c]">{roleText}</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#9fa5ac]">
                <span
                  className="h-2.5 w-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: entry.clubColor }}
                />
                <span className="truncate">[{t(entry.clubName)}]</span>
              </div>
            </div>

            <div className="shrink-0 grid grid-cols-[auto_auto] items-center gap-x-2.5 gap-y-0.5 text-right leading-tight">
              <span className="text-[10.5px] text-[#9fa5ac]">{t('基礎戰力')}</span>
              <span className="font-num text-xs font-bold text-[#ece8df]">
                {t(formatNumber(entry.basePower))}
              </span>
              <span className="text-[10.5px] text-[#9fa5ac]">{t('實時戰力')}</span>
              <span className="font-num text-xs font-bold text-[#ece8df]">
                {t(formatNumber(entry.effectivePower))}
              </span>
            </div>
          </div>

          {/* Inline Emerald Stamina Bar matching reference mockup */}
          <div className="relative h-4 w-full overflow-hidden rounded-[2px] bg-[#1e2428] border border-white/10">
            <div
              className="h-full bg-[#2e7d47] transition-all duration-200"
              style={{ width: `${staminaPct}%` }}
            />
            <span className="absolute inset-y-0 left-2 flex items-center font-num text-[10.5px] font-semibold text-[#d7f5de] drop-shadow-xs">
              {t('精力')}: {entry.stamina}
            </span>
          </div>
        </div>

        {/* Right: Same Club / Ally / Hostile + Status + MM:SS */}
        <div className="flex w-[4.75rem] shrink-0 flex-col items-end justify-between text-right text-[11px] leading-tight">
          <span
            className={`font-medium ${
              entry.relationToFocus === 'same_club'
                ? 'text-[#dce3e8]'
                : entry.relationToFocus === 'ally'
                  ? 'text-[#74d694]'
                  : entry.relationToFocus === 'hostile'
                    ? 'text-[#f07b6e]'
                    : 'text-[#a6adb5]'
            }`}
          >
            {relLabel}
          </span>
          <span data-queue-member-status={entry.unitId} className={statusColorClass}>
            {statusText}
          </span>
          <span className="font-num text-[#e6e3db] font-semibold mt-0.5">
            {formatMmSs(entry.remainingSeconds)}
          </span>
        </div>
      </div>
    </div>
  )
}

export function BuildingTacticalPanel({
  mode,
  building,
  ownerClub,
  queues,
  focusUnit,
  focusClub,
  controlledClubs,
  onSelectCommandClub,
  rules,
  isReachableTarget,
  travelSecondsToBuilding,
  canRequestAllyYield,
  cedeEligibleAllies,
  activeYieldInfo,
  canIssueAttackOrder,
  canIssueDefenseOrder,
  buildingUnderEnemyThreat,
  tacticalOrderSummary,
  canUseFeather,
  canUseSerum,
  valhallaRouteMode,
  focusClubOwnsValhalla,
  valhallaShortestRemainingHops,
  valhallaLowestHpSummary,
  onToggleValhallaRouteMode,
  onClose,
  onSendLocationPing,
  onMarchToBuilding,
  onUseFeather,
  onUseSerum,
  onRequestAllyYield,
  onCedeBuildingToAlly,
  onIssueTacticalOrder,
  onOpenSpecificMemberPicker,
  onClearTacticalOrders,
}: BuildingTacticalPanelProps) {
  const { t } = useT()
  const [activeQueue, setActiveQueue] = useState<'attack' | 'defense' | 'combat'>('attack')

  const hpPct = Math.max(0, Math.min(100, (building.hp / Math.max(1, building.maxHp)) * 100))
  const focusStaminaPct = focusUnit
    ? Math.max(0, Math.min(100, (focusUnit.stamina / Math.max(1, rules.initialStamina)) * 100))
    : 0
  const focusEffPower = focusUnit
    ? Math.round(calcEffectivePower(focusUnit.basePower, focusUnit.stamina, rules.initialStamina))
    : 0
  const remainingFreeRespawns = focusUnit
    ? Math.max(0, rules.freeRespawnLimit - focusUnit.freeRespawnsUsed)
    : rules.freeRespawnLimit

  const currentList =
    activeQueue === 'attack'
      ? queues.attackQueue
      : activeQueue === 'defense'
        ? queues.defenseQueue
        : queues.combatQueue

  // Determine bottom CTA state matching the reference mockup's terracotta action bar
  const bottomTimerSeconds =
    focusUnit?.status === 'moving'
      ? focusUnit.moveRemainingSeconds
      : focusUnit?.status === 'dead'
        ? focusUnit.respawnRemainingSeconds
        : travelSecondsToBuilding ?? 0

  return (
    <div
      id="building-tactical-panel"
      className="flex h-full w-full flex-col overflow-y-auto bg-[#14191d]/96 text-[#ece8df] shadow-2xl backdrop-blur-md"
    >
      {/* 1. Top Personal Status Header (積分 / 連勝 / 精力條 / 剩餘復活次數 / 戰力) */}
      {focusUnit && focusClub && (
        <div className="relative border-b border-white/12 bg-[#101417] px-3.5 py-2.5">
          <button
            id="btn-close-building-panel"
            type="button"
            onClick={onClose}
            title={t('關閉建築詳情')}
            className="absolute right-2 top-2 rounded p-1 text-[#878f96] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>

          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center gap-5 text-xs font-medium text-[#e5e1d8]">
                <span>
                  {t('積分')}: <strong className="font-num">{focusUnit.personalScore}</strong>
                </span>
                <span>
                  {t('連勝')}: <strong className="font-num">{focusUnit.winStreak}</strong>
                </span>
              </div>

              {/* Green Stamina Bar with inline 精力: XX */}
              <div className="relative h-4 w-full overflow-hidden rounded-[2px] bg-[#1e2428] border border-white/10">
                <div
                  className="h-full bg-[#2e7d47] transition-all duration-200"
                  style={{ width: `${focusStaminaPct}%` }}
                />
                <span className="absolute inset-y-0 left-2 flex items-center font-num text-[10.5px] font-semibold text-[#d7f5de]">
                  {t('精力')}: {focusUnit.stamina}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#cfd4d8]">
                <span>
                  {t('重生技能')}:{' '}
                  <strong className="font-num text-white">
                    {remainingFreeRespawns}/{rules.freeRespawnLimit}
                  </strong>
                  {focusUnit.status === 'dead' && focusUnit.respawnRemainingSeconds > 0 && (
                    <span className="ml-1 font-num text-[#eccd14]">
                      ({t('等待')} {focusUnit.respawnRemainingSeconds.toFixed(1)}s)
                    </span>
                  )}
                </span>
                <span title={t('使用道具 [血清] 後，等待 2 秒後即可復活')}>
                  {t('血清')}:{' '}
                  <strong className="font-num text-[#7ae09c]">{focusUnit.serums}</strong>
                </span>
              </div>
            </div>

            <div className="shrink-0 text-right pt-0.5">
              <div className="text-[11px] text-[#a6adb5]">{t('戰力')}</div>
              <div className="font-num text-sm font-bold text-[#f4f1ea] mt-0.5">
                {formatNumber(focusEffPower)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ally Coalition Command Switcher (shown in 盟友社團模擬 mode with >=2 controlled allies) */}
      {controlledClubs && controlledClubs.length > 1 && onSelectCommandClub && (
        <div
          id="panel-command-club-switcher"
          className="border-b border-white/12 bg-[#11181c] px-3.5 py-2 space-y-1.5"
        >
          <div className="flex items-center justify-between text-[10px] font-semibold text-[#8ee6a8]">
            <span>{t('盟友社團指揮切換（點選社團下達指令）')}</span>
            {focusClub && (
              <span className="text-[#eccd14] truncate max-w-[140px]">
                {t('指揮中')}：{t(focusClub.name)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {controlledClubs.map((c) => {
              const active = focusClub?.id === c.id
              return (
                <button
                  key={c.id}
                  type="button"
                  data-panel-cmd-club={c.id}
                  disabled={c.eliminated}
                  onClick={() => onSelectCommandClub(c.id)}
                  className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                    active
                      ? 'border-[#eccd14] bg-[rgba(236,205,20,0.18)] text-[#fde68a]'
                      : 'border-white/15 bg-white/5 text-[#cfd4d8] hover:border-white/35 hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-xs shrink-0"
                    style={{ backgroundColor: c.color }}
                  />
                  <span className="truncate max-w-[100px]">{t(c.name)}</span>
                  {c.eliminated && <span className="text-[#f3938b]">({t('淘汰')})</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* 2. Selected Building Header (名稱 + 發送定位 + 佔領提供積分 + 耐久血條) */}
      <div className="border-b border-white/12 bg-[#161c20] px-3.5 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-bold text-white">{t(building.name)}</h3>
              {ownerClub && (
                <span
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white/95"
                  style={{
                    backgroundColor: `${ownerClub.color}33`,
                    border: `1px solid ${ownerClub.color}99`,
                  }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: ownerClub.color }}
                  />
                  {t(ownerClub.name)}
                </span>
              )}
            </div>
          </div>

          <button
            id="btn-send-location-ping"
            type="button"
            onClick={onSendLocationPing}
            className="flex shrink-0 items-center gap-1.5 rounded bg-[#232a2f] border-b-2 border-[#d4573b] px-2.5 py-1 text-xs font-semibold text-[#f1ede4] hover:bg-[#2d363c] transition-colors cursor-pointer"
          >
            <MapPin className="h-3.5 w-3.5 text-[#f08365]" />
            <span>{t('發送定位')}</span>
          </button>
        </div>

        <div className="text-xs font-medium text-[#d8dce0]">
          {t('佔領提供積分')}:{' '}
          <strong className="font-num text-[#eccd14] text-sm">{building.points}</strong>
        </div>

        {/* Building HP Bar with inline 35/35 */}
        <div className="relative h-4 w-full overflow-hidden rounded-[2px] bg-[#1e2428] border border-white/10">
          <div
            className="h-full bg-[#2e7d47] transition-all duration-200"
            style={{ width: `${hpPct}%` }}
          />
          <span className="absolute inset-y-0 left-2 flex items-center font-num text-[10.5px] font-semibold text-[#e6faeb]">
            {building.hp}/{building.maxHp}
          </span>
        </div>

        {canRequestAllyYield && (
          <button
            id="btn-panel-ally-yield"
            type="button"
            onClick={onRequestAllyYield}
            className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(88,169,116,0.55)] bg-[rgba(88,169,116,0.18)] py-1.5 text-xs font-bold text-[#7ae09c] hover:bg-[rgba(88,169,116,0.28)] cursor-pointer"
          >
            <Handshake className="h-3.5 w-3.5 shrink-0" />
            <span>
              {building.type === 'club_hall' && building.homeClubId === building.ownerClubId
                ? t('請求佔領社團出生點大廳（佔領後該盟友將淘汰）')
                : t('請求佔領（盟友撤退・我方正常攻打奪取）')}
            </span>
          </button>
        )}

        {cedeEligibleAllies.length > 0 && (
          <div className="space-y-1.5">
            {cedeEligibleAllies.map((ally, idx) => {
              const isOwnSpawnHall =
                building.type === 'club_hall' && building.homeClubId === building.ownerClubId
              return (
                <button
                  key={ally.id}
                  id={idx === 0 ? 'btn-panel-cede-to-ally' : `btn-panel-cede-to-ally-${ally.id}`}
                  type="button"
                  onClick={() => onCedeBuildingToAlly(ally.id)}
                  className={`flex w-full items-center justify-center gap-1.5 rounded border px-2 py-1.5 text-xs font-bold cursor-pointer ${
                    isOwnSpawnHall
                      ? 'border-[rgba(220,101,79,0.65)] bg-[rgba(220,101,79,0.16)] text-[#f7a8a2] hover:bg-[rgba(220,101,79,0.26)]'
                      : 'border-[rgba(119,183,209,0.55)] bg-[rgba(119,183,209,0.16)] text-[#9be0fa] hover:bg-[rgba(119,183,209,0.26)]'
                  }`}
                >
                  <Handshake className="h-3.5 w-3.5 shrink-0" />
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: ally.color }}
                  />
                  <span className="truncate">
                    {isOwnSpawnHall
                      ? `${t('讓盟友佔領此社團大廳')}（${t(ally.name)}・${t('佔領後淘汰')}）`
                      : cedeEligibleAllies.length === 1
                        ? `${t('讓盟友佔領此建築物')}（${t(ally.name)}）`
                        : `${t('讓盟友佔領此建築物')} → ${t(ally.name)}`}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {activeYieldInfo && focusClub && (
          <div
            id="panel-active-yield-banner"
            className="rounded border border-[rgba(236,205,20,0.45)] bg-[rgba(236,205,20,0.12)] px-2.5 py-1.5 text-[11px] font-medium text-[#fde68a]"
          >
            {activeYieldInfo.toClubId === focusClub.id
              ? t(
                  `盟友「${activeYieldInfo.fromClubName}」已撤退（歸屬與血量不變），本家社團玩家可正常攻打奪取`,
                )
              : activeYieldInfo.fromClubId === focusClub.id
                ? t(
                    `我方成員已全員離開（歸屬與血量不變），盟友「${activeYieldInfo.toClubName}」正正常攻打奪取`,
                  )
                : t(
                    `「${activeYieldInfo.fromClubName}」已撤離，由「${activeYieldInfo.toClubName}」正常攻打奪取中`,
                  )}
          </div>
        )}

        {focusClub &&
          !focusClub.eliminated &&
          building.id === focusClub.homeHallId &&
          building.ownerClubId === focusClub.id && (
            <div className="space-y-1.5">
              <button
                id="btn-panel-valhalla-shortest-route"
                type="button"
                disabled={focusClubOwnsValhalla}
                onClick={() => onToggleValhallaRouteMode('min_buildings')}
                className={`flex w-full flex-col gap-1 rounded border px-2.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                  focusClubOwnsValhalla
                    ? 'border-white/15 bg-white/5 text-[#8c949c]'
                    : valhallaRouteMode === 'min_buildings'
                      ? 'border-[rgba(236,205,20,0.75)] bg-[rgba(236,205,20,0.2)] text-[#fde68a] hover:bg-[rgba(236,205,20,0.28)]'
                      : 'border-[rgba(214,164,75,0.45)] bg-[rgba(214,164,75,0.1)] text-[#f1d18a] hover:bg-[rgba(214,164,75,0.2)]'
                }`}
              >
                <span className="flex items-center gap-1.5 leading-snug">
                  <Route className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('以建築物總量最少的路線進攻英靈殿')}</span>
                </span>
                <span className="self-end rounded px-1.5 py-0.5 text-[10px] font-semibold bg-black/30">
                  {focusClubOwnsValhalla
                    ? t('已佔領・回復正常')
                    : valhallaRouteMode === 'min_buildings'
                      ? t(`執行中 75% AI（剩 ${valhallaShortestRemainingHops} 座）`)
                      : t(`未啟用・剩 ${valhallaShortestRemainingHops} 座`)}
                </span>
              </button>

              <button
                id="btn-panel-valhalla-lowest-hp-route"
                type="button"
                disabled={focusClubOwnsValhalla}
                onClick={() => onToggleValhallaRouteMode('min_hp')}
                className={`flex w-full flex-col gap-1 rounded border px-2.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                  focusClubOwnsValhalla
                    ? 'border-white/15 bg-white/5 text-[#8c949c]'
                    : valhallaRouteMode === 'min_hp'
                      ? 'border-[rgba(134,227,138,0.75)] bg-[rgba(134,227,138,0.2)] text-[#bbf7d0] hover:bg-[rgba(134,227,138,0.28)]'
                      : 'border-[rgba(90,179,148,0.5)] bg-[rgba(90,179,148,0.12)] text-[#9ae6c5] hover:bg-[rgba(90,179,148,0.22)]'
                }`}
              >
                <span className="flex items-center gap-1.5 leading-snug">
                  <HeartPulse className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('以建築物總血量最低的路線進攻英靈殿')}</span>
                </span>
                <span className="self-end rounded px-1.5 py-0.5 text-[10px] font-semibold bg-black/30">
                  {focusClubOwnsValhalla
                    ? t('已佔領・回復正常')
                    : valhallaRouteMode === 'min_hp'
                      ? t(`執行中 75% AI（${valhallaLowestHpSummary.totalRemainingHp} HP／剩 ${valhallaLowestHpSummary.remainingHops} 座）`)
                      : t(`未啟用・總血量 ${valhallaLowestHpSummary.totalRemainingHp} HP`)}
                </span>
              </button>
            </div>
          )}

        {/* Precision & Concentrated Attack Orders (for Neutral/Hostile Buildings & Club Halls) */}
        {canIssueAttackOrder && tacticalOrderSummary && tacticalOrderSummary.kind === 'attack' && (
          <div
            id="panel-tactical-attack-orders"
            className="rounded-md border border-[rgba(233,87,67,0.45)] bg-[rgba(233,87,67,0.08)] p-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1 font-bold text-[#ff9385]">
                <Swords className="h-3.5 w-3.5" />
                <span>{t('社團進攻指令')}</span>
                {tacticalOrderSummary.remainingRouteHops > 1 && (
                  <span className="rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-medium text-[#fde68a]">
                    {t(`最短 ${tacticalOrderSummary.remainingRouteHops} 座路線`)}
                  </span>
                )}
              </span>
              {tacticalOrderSummary.totalAssigned > 0 && (
                <button
                  id="btn-order-clear"
                  type="button"
                  onClick={onClearTacticalOrders}
                  className="rounded border border-white/15 bg-black/30 px-1.5 py-0.5 text-[10px] text-[#cfd4d8] hover:text-white cursor-pointer"
                >
                  {t('解除指令')}（{tacticalOrderSummary.totalAssigned}）
                </button>
              )}
            </div>

            {tacticalOrderSummary.attackRouteBlocked && (
              <div
                id="panel-attack-route-blocked-warning"
                className="flex items-start gap-1.5 rounded border border-[rgba(255,99,99,0.55)] bg-[rgba(180,30,30,0.22)] px-2 py-1.5 text-[11px] font-semibold text-[#fecaca]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#fde047]" />
                <span>{t('沒有路線到達此建築物, 請先佔領其中路線的建築物')}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                id="btn-order-attack-hunter"
                type="button"
                disabled={
                  tacticalOrderSummary.hunterCap === 0 ||
                  tacticalOrderSummary.hunterAssigned >= tacticalOrderSummary.hunterCap
                }
                onClick={() => onIssueTacticalOrder('attack', 'hunter')}
                className="flex items-center justify-between rounded border border-[rgba(233,87,67,0.4)] bg-[#231919] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#312020] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('獵影進攻')}</span>
                <span className="font-num text-[10px] text-[#ff9f92]">
                  ({tacticalOrderSummary.hunterAssigned}/{tacticalOrderSummary.hunterCap})
                </span>
              </button>
              <button
                id="btn-order-attack-breaker"
                type="button"
                disabled={
                  tacticalOrderSummary.breakerCap === 0 ||
                  tacticalOrderSummary.breakerAssigned >= tacticalOrderSummary.breakerCap
                }
                onClick={() => onIssueTacticalOrder('attack', 'breaker')}
                className="flex items-center justify-between rounded border border-[rgba(232,147,7,0.4)] bg-[#241e16] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#33291b] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('破陣進攻')}</span>
                <span className="font-num text-[10px] text-[#f5c063]">
                  ({tacticalOrderSummary.breakerAssigned}/{tacticalOrderSummary.breakerCap})
                </span>
              </button>
              <button
                id="btn-order-attack-bulwark"
                type="button"
                disabled={
                  tacticalOrderSummary.bulwarkCap === 0 ||
                  tacticalOrderSummary.bulwarkAssigned >= tacticalOrderSummary.bulwarkCap
                }
                onClick={() => onIssueTacticalOrder('attack', 'bulwark')}
                className="flex items-center justify-between rounded border border-[rgba(119,183,209,0.4)] bg-[#192226] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#212e34] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('鐵壁進攻')}</span>
                <span className="font-num text-[10px] text-[#8fd4ef]">
                  ({tacticalOrderSummary.bulwarkAssigned}/{tacticalOrderSummary.bulwarkCap})
                </span>
              </button>
              <button
                id="btn-order-attack-member"
                type="button"
                disabled={
                  tacticalOrderSummary.memberCap === 0 ||
                  tacticalOrderSummary.memberAssigned >= tacticalOrderSummary.memberCap
                }
                onClick={() => onIssueTacticalOrder('attack', 'member')}
                className="flex items-center justify-between rounded border border-white/15 bg-[#1d2226] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#283036] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('成員進攻')}</span>
                <span className="font-num text-[10px] text-[#c9d1d9]">
                  ({tacticalOrderSummary.memberAssigned}/{tacticalOrderSummary.memberCap})
                </span>
              </button>
            </div>

            <button
              id="btn-order-attack-specific"
              type="button"
              onClick={() => onOpenSpecificMemberPicker('attack')}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(233,87,67,0.55)] bg-[#2a1c1a] px-2.5 py-1.5 text-xs font-bold text-[#ffd8d1] hover:bg-[#3a2421] transition-colors cursor-pointer"
            >
              <UserCheck className="h-3.5 w-3.5 text-[#ff9385]" />
              <span>{t('指定成員進攻')}</span>
            </button>

            <button
              id="btn-order-attack-concentrated"
              type="button"
              onClick={() => onIssueTacticalOrder('attack', 'concentrated')}
              className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                tacticalOrderSummary.concentratedActive
                  ? 'border-[#ff7b6b] bg-[#b83226] text-white hover:bg-[#cc3b2e]'
                  : 'border-[rgba(233,87,67,0.65)] bg-[rgba(233,87,67,0.24)] text-[#ffd1ca] hover:bg-[rgba(233,87,67,0.34)]'
              }`}
            >
              <span>{t('集中進攻')}</span>
              <span className="font-num text-[10.5px]">
                {tacticalOrderSummary.concentratedActive
                  ? t(`執行中 ${tacticalOrderSummary.totalAssigned} 人 (75% AI)`)
                  : t(`75% AI・${tacticalOrderSummary.concentratedTargetCount} 人含雙獵影/雙破陣`)}
              </span>
            </button>
          </div>
        )}

        {/* Precision & Concentrated Garrison / Defense Orders (for Our Own Buildings including Club Hall) */}
        {canIssueDefenseOrder && tacticalOrderSummary && tacticalOrderSummary.kind === 'defense' && (
          <div
            id="panel-tactical-defense-orders"
            className={`rounded-md border p-2 space-y-1.5 ${
              buildingUnderEnemyThreat
                ? 'border-[rgba(255,82,82,0.75)] bg-[rgba(220,38,38,0.16)]'
                : 'border-[rgba(90,179,148,0.45)] bg-[rgba(90,179,148,0.08)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span
                className={`flex items-center gap-1 font-bold ${
                  buildingUnderEnemyThreat ? 'text-[#ff8585]' : 'text-[#7ae09c]'
                }`}
              >
                {buildingUnderEnemyThreat ? (
                  <AlertTriangle className="h-3.5 w-3.5 animate-pulse text-[#ff5252]" />
                ) : (
                  <Shield className="h-3.5 w-3.5" />
                )}
                <span>
                  {buildingUnderEnemyThreat ? t('遭遇敵方進攻・駐守回防指令') : t('社團駐守指令')}
                </span>
              </span>
              {tacticalOrderSummary.totalAssigned > 0 && (
                <button
                  id="btn-order-clear"
                  type="button"
                  onClick={onClearTacticalOrders}
                  className="rounded border border-white/15 bg-black/30 px-1.5 py-0.5 text-[10px] text-[#cfd4d8] hover:text-white cursor-pointer"
                >
                  {t('解除指令')}（{tacticalOrderSummary.totalAssigned}）
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                id="btn-order-defense-hunter"
                type="button"
                disabled={
                  tacticalOrderSummary.hunterCap === 0 ||
                  tacticalOrderSummary.hunterAssigned >= tacticalOrderSummary.hunterCap
                }
                onClick={() => onIssueTacticalOrder('defense', 'hunter')}
                className="flex items-center justify-between rounded border border-[rgba(90,179,148,0.4)] bg-[#17231f] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#1f302a] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('獵影駐守')}</span>
                <span className="font-num text-[10px] text-[#8be8b9]">
                  ({tacticalOrderSummary.hunterAssigned}/{tacticalOrderSummary.hunterCap})
                </span>
              </button>
              <button
                id="btn-order-defense-breaker"
                type="button"
                disabled={
                  tacticalOrderSummary.breakerCap === 0 ||
                  tacticalOrderSummary.breakerAssigned >= tacticalOrderSummary.breakerCap
                }
                onClick={() => onIssueTacticalOrder('defense', 'breaker')}
                className="flex items-center justify-between rounded border border-[rgba(232,147,7,0.4)] bg-[#241e16] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#33291b] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('破陣駐守')}</span>
                <span className="font-num text-[10px] text-[#f5c063]">
                  ({tacticalOrderSummary.breakerAssigned}/{tacticalOrderSummary.breakerCap})
                </span>
              </button>
              <button
                id="btn-order-defense-bulwark"
                type="button"
                disabled={
                  tacticalOrderSummary.bulwarkCap === 0 ||
                  tacticalOrderSummary.bulwarkAssigned >= tacticalOrderSummary.bulwarkCap
                }
                onClick={() => onIssueTacticalOrder('defense', 'bulwark')}
                className="flex items-center justify-between rounded border border-[rgba(119,183,209,0.4)] bg-[#192226] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#212e34] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('鐵壁駐守')}</span>
                <span className="font-num text-[10px] text-[#8fd4ef]">
                  ({tacticalOrderSummary.bulwarkAssigned}/{tacticalOrderSummary.bulwarkCap})
                </span>
              </button>
              <button
                id="btn-order-defense-member"
                type="button"
                disabled={
                  tacticalOrderSummary.memberCap === 0 ||
                  tacticalOrderSummary.memberAssigned >= tacticalOrderSummary.memberCap
                }
                onClick={() => onIssueTacticalOrder('defense', 'member')}
                className="flex items-center justify-between rounded border border-white/15 bg-[#1d2226] px-2 py-1.5 text-[11px] font-semibold text-[#f4ede4] hover:bg-[#283036] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>{t('成員駐守')}</span>
                <span className="font-num text-[10px] text-[#c9d1d9]">
                  ({tacticalOrderSummary.memberAssigned}/{tacticalOrderSummary.memberCap})
                </span>
              </button>
            </div>

            <button
              id="btn-order-defense-specific"
              type="button"
              onClick={() => onOpenSpecificMemberPicker('defense')}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(90,179,148,0.55)] bg-[#162621] px-2.5 py-1.5 text-xs font-bold text-[#c5f7df] hover:bg-[#1e352e] transition-colors cursor-pointer"
            >
              <UserCheck className="h-3.5 w-3.5 text-[#7ae09c]" />
              <span>{t('指定成員駐守')}</span>
            </button>

            <button
              id="btn-order-defense-concentrated"
              type="button"
              onClick={() => onIssueTacticalOrder('defense', 'concentrated')}
              className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                tacticalOrderSummary.concentratedActive
                  ? 'border-[#6ee7b7] bg-[#1e7a50] text-white hover:bg-[#259460]'
                  : buildingUnderEnemyThreat
                    ? 'border-[rgba(255,99,99,0.75)] bg-[rgba(220,38,38,0.34)] text-[#ffd6d6] hover:bg-[rgba(220,38,38,0.48)]'
                    : 'border-[rgba(90,179,148,0.6)] bg-[rgba(90,179,148,0.2)] text-[#b6f5d5] hover:bg-[rgba(90,179,148,0.3)]'
              }`}
            >
              <span>{t('集中回防')}</span>
              <span className="font-num text-[10.5px]">
                {tacticalOrderSummary.concentratedActive
                  ? t(`執行中 ${tacticalOrderSummary.totalAssigned} 人 (75% AI)`)
                  : t(`75% AI・${tacticalOrderSummary.concentratedTargetCount} 人含雙獵影/雙破陣`)}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* 3. Three Queue Tabs (進攻隊列 / 防守隊列 / 戰鬥隊列) */}
      <div className="grid grid-cols-3 border-b border-white/12 bg-[#1c2226] text-xs font-semibold">
        {(
          [
            { id: 'attack' as const, label: `${t('進攻隊列')}(${queues.attackQueue.length})` },
            { id: 'defense' as const, label: `${t('防守隊列')}(${queues.defenseQueue.length})` },
            { id: 'combat' as const, label: `${t('戰鬥隊列')}(${queues.combatQueue.length})` },
          ]
        ).map((tab) => {
          const active = activeQueue === tab.id
          return (
            <button
              key={tab.id}
              id={`queue-tab-${tab.id}`}
              type="button"
              onClick={() => setActiveQueue(tab.id)}
              className={`py-2 text-center transition-colors cursor-pointer ${
                active
                  ? 'bg-[#dedad0] text-[#14171a] font-bold'
                  : 'text-[#aeb5bc] hover:bg-white/5 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* 4. Scrollable Queue Member List */}
      <div className="flex-1 min-h-[200px] overflow-y-auto bg-[#12171b]">
        {currentList.length === 0 ? (
          <div className="flex h-32 items-center justify-center gap-2.5 text-sm font-medium tracking-wider text-[#8c949c]">
            <span className="text-[9px] text-[#666e76]">◆</span>
            <span>{t('空空如也')}</span>
            <span className="text-[9px] text-[#666e76]">◆</span>
          </div>
        ) : (
          currentList.map((entry) => <QueueMemberRow key={entry.unitId} entry={entry} />)
        )}
      </div>

      {/* 5. Bottom Terracotta Action Bar + Countdown Clock */}
      <div className="border-t border-white/12 bg-[#101417] p-2.5 space-y-1.5">
        {canRequestAllyYield ? (
          <button
            id="btn-panel-request-occupy"
            type="button"
            onClick={onRequestAllyYield}
            className="flex w-full items-center justify-center gap-2 rounded bg-[#2e7d47] py-2 text-xs font-bold text-white hover:bg-[#389455] transition-colors cursor-pointer"
          >
            <Handshake className="h-4 w-4" />
            <span>
              {t('請求佔領')} {t(building.name)}
            </span>
          </button>
        ) : mode === 'play' && focusUnit ? (
          focusUnit.status === 'moving' ? (
            <button
              id="btn-panel-feather"
              type="button"
              disabled={!canUseFeather}
              onClick={onUseFeather}
              className="flex w-full items-center justify-center gap-2 rounded bg-[#c44d28] py-2 text-xs font-bold text-white hover:bg-[#d65932] disabled:bg-[#5c362a] disabled:text-white/60 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Feather className="h-4 w-4" />
              <span>
                {canUseFeather
                  ? `${t('羽毛加速')}（${t('剩餘')} ${focusUnit.feathers}）`
                  : focusUnit.feathers <= 0
                    ? t('羽毛已耗盡')
                    : t(`低於 ${rules.featherDisableUnderSeconds} 秒禁用羽毛`)}
              </span>
            </button>
          ) : focusUnit.status === 'dead' ? (
            <button
              id="btn-panel-serum"
              type="button"
              disabled={!canUseSerum}
              onClick={onUseSerum}
              className="flex w-full items-center justify-center gap-2 rounded bg-[#2e7d47] py-2 text-xs font-bold text-white hover:bg-[#389455] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <HeartPulse className="h-4 w-4" />
              <span>
                {focusUnit.serums > 0
                  ? `${t('注射血清立即復活')}（${t('剩餘')} ${focusUnit.serums}）`
                  : t('血清已耗盡')}
              </span>
            </button>
          ) : isReachableTarget ? (
            <button
              id="btn-panel-march"
              type="button"
              onClick={onMarchToBuilding}
              className="flex w-full items-center justify-center gap-2 rounded bg-[#c44d28] py-2 text-xs font-bold text-white hover:bg-[#d65932] transition-colors cursor-pointer"
            >
              <Navigation className="h-4 w-4" />
              <span>
                {t('派兵前往')} {t(building.name)}
              </span>
            </button>
          ) : focusUnit.currentBuildingId === building.id ? (
            <div className="flex w-full items-center justify-center rounded bg-[#23292e] py-2 text-xs font-semibold text-[#9aa2aa]">
              {t('角色目前位於此建築內')}
            </div>
          ) : (
            <button
              id="btn-panel-march-blocked"
              type="button"
              onClick={onMarchToBuilding}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-[rgba(255,99,99,0.45)] bg-[#2b1a1a] px-2 py-2 text-[11px] font-semibold text-[#fca5a5] hover:bg-[#382020] cursor-pointer"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#fde047]" />
              <span>{t('沒有路線到達此建築物, 請先佔領其中路線的建築物')}</span>
            </button>
          )
        ) : (
          <div className="flex w-full items-center justify-center rounded bg-[#23292e] py-1.5 text-xs font-semibold text-[#cfd5db]">
            {t('AI 觀戰即時監控中')}
          </div>
        )}

        <div className="flex items-center justify-center gap-1.5 font-num text-xs text-[#d6dbd8]">
          <Clock className="h-3.5 w-3.5 text-[#9ca4ab]" />
          <span>{formatHhMmSs(bottomTimerSeconds)}</span>
        </div>
      </div>
    </div>
  )
}
