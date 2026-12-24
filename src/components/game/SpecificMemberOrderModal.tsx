import { AlertTriangle, Shield, Swords, Users, X } from 'lucide-react'
import { ROLE_META } from '../../engine'
import type { ClubMemberTacticalRosterItem, TacticalOrderKind } from '../../engine'
import { formatNumber } from '../../utils/io'
import { useT } from '../../utils/useT'

interface SpecificMemberOrderModalProps {
  open: boolean
  kind: TacticalOrderKind
  clubName: string
  buildingId: string
  buildingName: string
  attackRouteBlocked: boolean
  roster: ClubMemberTacticalRosterItem[]
  onAssignMember: (unitId: string) => void
  onClearMemberOrder: (unitId: string) => void
  onClose: () => void
}

const STATUS_LABEL: Record<ClubMemberTacticalRosterItem['status'], string> = {
  idle: '待命',
  moving: '移動中',
  in_pvp: 'PvP中',
  sieging: '攻城中',
  dead: '陣亡中',
}

const ROLE_COLOR: Record<ClubMemberTacticalRosterItem['role'], string> = {
  hunter: '#f07b6e',
  breaker: '#f5b841',
  bulwark: '#77c7e8',
  normal: '#9fa5ac',
}

export function SpecificMemberOrderModal({
  open,
  kind,
  clubName,
  buildingId,
  buildingName,
  attackRouteBlocked,
  roster,
  onAssignMember,
  onClearMemberOrder,
  onClose,
}: SpecificMemberOrderModalProps) {
  const { t } = useT()
  if (!open) return null

  const isAttack = kind === 'attack'
  const actionLabel = isAttack ? t('進攻') : t('駐守')
  const titleText = isAttack ? t('指定成員進攻') : t('指定成員駐守')
  const assignedToThisCount = roster.filter(
    (m) => m.assignedOrder?.kind === kind && m.assignedOrder?.targetBuildingId === buildingId,
  ).length

  return (
    <div
      id="specific-member-order-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`${titleText} ${t(buildingName)}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[#14191d] text-[#ece8df] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#101417] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                isAttack
                  ? 'bg-[rgba(233,87,67,0.18)] text-[#ff9385]'
                  : 'bg-[rgba(90,179,148,0.18)] text-[#7ae09c]'
              }`}
            >
              {isAttack ? <Swords className="h-4.5 w-4.5" /> : <Shield className="h-4.5 w-4.5" />}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white">
                {titleText} — {t(buildingName)}
              </h2>
              <p className="text-[11px] text-[#9fa5ac]">
                {t(clubName)} · {t('依基礎戰力由高至低排序')}（{t('共')} {roster.length} {t('人')}，
                {t('已指派至此目標')} {assignedToThisCount} {t('人')}）
              </p>
            </div>
          </div>

          <button
            id="btn-close-specific-member-modal"
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#8c949c] hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label={t('關閉')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Route blocked alert if attack route is cut off */}
        {isAttack && attackRouteBlocked && (
          <div
            id="specific-member-route-blocked"
            className="mx-5 mt-3 flex items-start gap-2 rounded-lg border border-[rgba(255,99,99,0.55)] bg-[rgba(180,30,30,0.22)] px-3 py-2 text-xs font-semibold text-[#fecaca]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#fde047]" />
            <span>{t('沒有路線到達此建築物, 請先佔領其中路線的建築物')}</span>
          </div>
        )}

        {/* Member Power List (sorted by basePower descending) */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/8 px-5 py-2">
          {roster.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-xs text-[#8c949c]">
              <Users className="mb-2 h-6 w-6 opacity-60" />
              <span>{t('目前沒有可指派的社團成員')}</span>
            </div>
          ) : (
            roster.map((member) => {
              const staminaPct = Math.max(
                0,
                Math.min(100, (member.stamina / Math.max(1, member.maxStamina)) * 100),
              )
              const roleMeta = ROLE_META[member.role]
              const ord = member.assignedOrder
              const isAssignedHere = Boolean(
                ord && ord.kind === kind && ord.targetBuildingId === buildingId,
              )
              const assignedStatusText = ord
                ? ord.kind === 'attack'
                  ? `${t('已在')}${t(ord.targetBuildingName)}${t('進攻中')}`
                  : `${t('已在')}${t(ord.targetBuildingName)}${t('駐防中')}`
                : null

              return (
                <div
                  key={member.unitId}
                  data-member-row={member.unitId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs hover:bg-white/[0.025] transition-colors"
                >
                  {/* Left: Rank + Name + Role + Power + Location + Stamina */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-num w-7 text-[11px] font-semibold text-[#8c949c]">
                        #{member.rankInClub}
                      </span>
                      <span className="font-bold text-[#f4f1ea]">{t(member.name)}</span>
                      {member.role !== 'normal' && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                          style={{
                            color: ROLE_COLOR[member.role],
                            backgroundColor: `${ROLE_COLOR[member.role]}22`,
                            border: `1px solid ${ROLE_COLOR[member.role]}55`,
                          }}
                        >
                          {t(roleMeta.label)}
                        </span>
                      )}
                      <span className="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-[#b4bcc4]">
                        {member.status === 'dead'
                          ? member.respawnRemainingSeconds > 0
                            ? `${t('陣亡中')}（${t('重生等待')} ${Math.ceil(member.respawnRemainingSeconds)}s）`
                            : `${t('陣亡中')}（${t('重生已用盡')}）`
                          : `${t(STATUS_LABEL[member.status])} · ${t(member.currentBuildingName)}`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-7 text-[11px]">
                      <span className="text-[#cfd4d8]">
                        {t('基礎戰力')}:{' '}
                        <strong className="font-num text-[#eccd14]">
                          {t(formatNumber(member.basePower))}
                        </strong>
                      </span>
                      <span className="text-[#9fa5ac]">
                        {t('實時戰力')}:{' '}
                        <strong className="font-num text-[#e6e3db]">
                          {t(formatNumber(member.effectivePower))}
                        </strong>
                      </span>
                      <div className="relative h-3.5 w-28 overflow-hidden rounded-[2px] bg-[#1e2428] border border-white/10">
                        <div
                          className="h-full bg-[#2e7d47]"
                          style={{ width: `${staminaPct}%` }}
                        />
                        <span className="absolute inset-y-0 left-1.5 flex items-center font-num text-[9.5px] font-semibold text-[#d7f5de]">
                          {t('精力')}: {member.stamina}
                        </span>
                      </div>
                      <span className="text-[#9fa5ac]">
                        {t('重生')}:{' '}
                        <strong className="font-num text-[#e6e3db]">
                          {Math.max(0, member.freeRespawnLimit - member.freeRespawnsUsed)}/
                          {member.freeRespawnLimit}
                        </strong>
                      </span>
                      <span className="text-[#9fa5ac]">
                        {t('血清')}:{' '}
                        <strong className="font-num text-[#7ae09c]">{member.serums}</strong>
                      </span>
                    </div>
                  </div>

                  {/* Right: Active assignment status badge + [進攻] / [駐守] button */}
                  <div className="flex shrink-0 items-center gap-2">
                    {assignedStatusText && (
                      <span
                        data-member-status={member.unitId}
                        className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                          ord?.kind === 'attack'
                            ? 'border-[rgba(233,87,67,0.5)] bg-[rgba(233,87,67,0.16)] text-[#ffb0a4]'
                            : 'border-[rgba(90,179,148,0.5)] bg-[rgba(90,179,148,0.16)] text-[#9ae6c5]'
                        }`}
                      >
                        {assignedStatusText}
                      </span>
                    )}

                    {isAssignedHere ? (
                      <button
                        type="button"
                        data-clear-member-btn={member.unitId}
                        onClick={() => onClearMemberOrder(member.unitId)}
                        className="rounded-md border border-white/15 bg-[#20262b] px-2.5 py-1.5 text-xs font-medium text-[#cfd4d8] hover:bg-[#2c343b] hover:text-white cursor-pointer"
                      >
                        {t('取消')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-assign-member-btn={member.unitId}
                        disabled={isAttack && attackRouteBlocked}
                        onClick={() => onAssignMember(member.unitId)}
                        className={`rounded-md px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isAttack
                            ? 'bg-[#c44d28] text-white hover:bg-[#d95830]'
                            : 'bg-[#2e7d47] text-white hover:bg-[#379455]'
                        }`}
                      >
                        {actionLabel}
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
