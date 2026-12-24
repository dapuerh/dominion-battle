import { COLOR_RING_META, ROLE_META } from '../../engine'
import type { ColorRing, MemberRole } from '../../engine'
import { useT } from '../../utils/useT'

export function RoleBadge({ role }: { role: MemberRole }) {
  const { t } = useT()
  if (role === 'normal') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-xs text-[var(--text-muted)]">
        —
      </span>
    )
  }

  const meta = ROLE_META[role]
  const styleMap: Record<Exclude<MemberRole, 'normal'>, string> = {
    hunter: 'bg-[var(--role-hunter-bg)] text-[var(--role-hunter)] border border-[rgba(229,174,77,0.3)]',
    breaker: 'bg-[var(--role-breaker-bg)] text-[var(--role-breaker)] border border-[rgba(220,101,79,0.3)]',
    bulwark: 'bg-[var(--role-bulwark-bg)] text-[var(--role-bulwark)] border border-[rgba(76,168,189,0.3)]',
  }

  return (
    <span
      title={t(`${meta.label}（${meta.rankHint}）：${meta.shortDesc}`)}
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold tracking-wide ${styleMap[role]}`}
    >
      {t(meta.label)}
    </span>
  )
}

export function ColorRingPill({ ring, compact = false }: { ring: ColorRing; compact?: boolean }) {
  const { t } = useT()
  const meta = COLOR_RING_META[ring]
  const rawLabel = compact ? meta.label.replace('圈', '') : meta.label
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium"
      style={{
        backgroundColor: `${meta.color}1a`,
        color: meta.color,
        border: `1px solid ${meta.color}40`,
      }}
    >
      <span
        className="h-2 w-2 rounded-full shrink-0"
        style={{ backgroundColor: meta.color }}
      />
      {t(rawLabel)}
    </span>
  )
}
