import { useEffect, useMemo, useState } from 'react'
import {
  Download,
  FileSpreadsheet,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react'
import {
  CLUB_COLOR_NAMES_20,
  COLOR_RING_META,
  MAX_MEMBERS_PER_CLUB,
  exportClubsToCsv,
  parsePowerValue,
  rankAllClubs,
} from '../../engine'
import type { ColorRing, RankedMember } from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { downloadCsvFile, formatClubPowerYi, formatNumber } from '../../utils/io'
import { useT } from '../../utils/useT'
import { CsvImportModal, GeneratorModal } from './ClubModals'
import { ColorRingPill, RoleBadge } from './RoleBadge'

interface ClubEditorTabProps {
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}

/**
 * Isolated row component with draft input states so editing basePower commits
 * on blur/Enter instead of jumping the row mid-keystroke during auto-sorting.
 */
function MemberRow({
  item,
  clubId,
  clubTotalPower,
  onUpdate,
  onDelete,
}: {
  item: RankedMember
  clubId: string
  clubTotalPower: number
  onUpdate: (
    clubId: string,
    memberId: string,
    patch: { name?: string; basePower?: number; serums?: number },
  ) => void
  onDelete: (clubId: string, memberId: string) => void
}) {
  const { t } = useT()
  const { member, rankInClub, role, serums } = item
  const [nameDraft, setNameDraft] = useState(() => t(member.name))
  const [powerDraft, setPowerDraft] = useState(() => t(formatNumber(member.basePower)))
  const [serumDraft, setSerumDraft] = useState(String(serums))

  useEffect(() => {
    setNameDraft(t(member.name))
  }, [member.name, t])

  useEffect(() => {
    setPowerDraft(t(formatNumber(member.basePower)))
  }, [member.basePower, t])

  useEffect(() => {
    setSerumDraft(String(serums))
  }, [serums])

  const commitName = () => {
    const trimmed = nameDraft.trim()
    if (trimmed && trimmed !== t(member.name)) {
      onUpdate(clubId, member.id, { name: trimmed })
    } else {
      setNameDraft(t(member.name))
    }
  }

  const commitPower = () => {
    const parsed = parsePowerValue(powerDraft)
    if (Number.isFinite(parsed) && parsed > 0) {
      if (parsed !== member.basePower) {
        onUpdate(clubId, member.id, { basePower: parsed })
      } else {
        setPowerDraft(t(formatNumber(member.basePower)))
      }
    } else {
      setPowerDraft(t(formatNumber(member.basePower)))
    }
  }

  const commitSerums = () => {
    const parsed = Math.floor(Number(serumDraft))
    if (Number.isFinite(parsed) && parsed >= 0) {
      if (parsed !== serums || member.serums !== parsed) {
        onUpdate(clubId, member.id, { serums: parsed })
      }
    } else {
      setSerumDraft(String(serums))
    }
  }

  const sharePct = clubTotalPower > 0 ? ((member.basePower / clubTotalPower) * 100).toFixed(1) : '0.0'
  const isTop5 = rankInClub <= 5
  const hasCustomSerum = member.serums !== undefined

  return (
    <tr
      className={`border-b border-[var(--border-subtle)] transition-colors hover:bg-[var(--bg-hover)]/60 ${
        isTop5 ? 'bg-[var(--bg-elevated)]/40' : ''
      }`}
    >
      <td className="py-2 pl-3 pr-2 font-num text-xs text-[var(--text-muted)] w-12">
        #{rankInClub}
      </td>
      <td className="py-2 px-2 w-24">
        <RoleBadge role={role} />
      </td>
      <td className="py-1.5 px-2">
        <input
          type="text"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          aria-label={`成員 ${rankInClub} 名稱`}
          className="w-full rounded bg-transparent px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-input)] focus:bg-[var(--bg-input)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-gold)]"
        />
      </td>
      <td className="py-1.5 px-2 w-32">
        <input
          type="text"
          value={powerDraft}
          onChange={(e) => setPowerDraft(e.target.value)}
          onBlur={commitPower}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          aria-label={`成員 ${rankInClub} 基礎戰力`}
          className="w-full rounded bg-[var(--bg-input)]/70 px-2.5 py-1 text-right font-num text-xs font-semibold text-[var(--text-primary)] border border-transparent hover:border-[var(--border-default)] focus:border-[var(--accent-gold)] focus:outline-none"
        />
      </td>
      <td className="py-1.5 px-2 w-24">
        <input
          type="number"
          min={0}
          step={1}
          value={serumDraft}
          onChange={(e) => setSerumDraft(e.target.value)}
          onBlur={commitSerums}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          title={
            hasCustomSerum
              ? '已自訂血清數量（可於上方還原預設曲線）'
              : rankInClub <= 6
                ? '預設值（戰力頭 6 名陣亡後會立刻使用血清復活）'
                : '預設值（依社團內戰力順位分配，可直接輸入編輯）'
          }
          aria-label={`成員 ${rankInClub} 血清數量`}
          className={`w-full rounded px-2 py-1 text-right font-num text-xs font-semibold focus:border-[var(--accent-gold)] focus:outline-none border ${
            hasCustomSerum
              ? 'bg-[rgba(88,169,116,0.16)] border-[rgba(88,169,116,0.55)] text-[#8ee6a8]'
              : 'bg-[var(--bg-input)]/70 border-transparent text-[var(--status-ok)] hover:border-[var(--border-default)]'
          }`}
        />
      </td>
      <td className="py-2 px-2 text-right font-num text-xs text-[var(--text-muted)] w-16">
        {sharePct}%
      </td>
      <td className="py-2 pl-2 pr-3 text-right w-12">
        <button
          type="button"
          title="移除此成員"
          onClick={() => onDelete(clubId, member.id)}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[rgba(217,91,83,0.15)] hover:text-[var(--status-danger)] transition-colors cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  )
}

export function ClubEditorTab({ onNotify }: ClubEditorTabProps) {
  const { t } = useT()
  const clubs = useConfigStore((s) => s.clubs)
  const selectedClubId = useConfigStore((s) => s.selectedClubId)
  const setSelectedClubId = useConfigStore((s) => s.setSelectedClubId)
  const updateClubMeta = useConfigStore((s) => s.updateClubMeta)
  const addMember = useConfigStore((s) => s.addMember)
  const updateMember = useConfigStore((s) => s.updateMember)
  const resetClubSerums = useConfigStore((s) => s.resetClubSerums)
  const deleteMember = useConfigStore((s) => s.deleteMember)
  const scaleClub = useConfigStore((s) => s.scaleClub)

  const [searchQuery, setSearchQuery] = useState('')
  const [ringFilter, setRingFilter] = useState<ColorRing | 'all'>('all')
  const [newMemberName, setNewMemberName] = useState('')
  const [newMemberPower, setNewMemberPower] = useState('10000')
  const [customScalePct, setCustomScalePct] = useState('15')
  const [memberSearch, setMemberSearch] = useState('')

  const [genOpen, setGenOpen] = useState(false)
  const [csvModal, setCsvModal] = useState<{ open: boolean; scope: 'single' | 'multi' }>({
    open: false,
    scope: 'single',
  })

  const rankedClubs = useMemo(() => rankAllClubs(clubs), [clubs])
  const maxClubPower = rankedClubs[0]?.totalPower || 1
  const minClubPower = rankedClubs[rankedClubs.length - 1]?.totalPower || 1
  const totalPlayers = useMemo(
    () => clubs.reduce((sum, c) => sum + c.members.length, 0),
    [clubs],
  )
  const grandTotalPower = useMemo(
    () => rankedClubs.reduce((sum, rc) => sum + rc.totalPower, 0),
    [rankedClubs],
  )

  const filteredRankedClubs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return rankedClubs.filter((rc) => {
      if (ringFilter !== 'all' && rc.ring !== ringFilter) return false
      if (q && !rc.club.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [rankedClubs, searchQuery, ringFilter])

  const selectedRanked =
    rankedClubs.find((rc) => rc.club.id === selectedClubId) ?? rankedClubs[0]

  const filteredMembers = useMemo(() => {
    if (!selectedRanked) return []
    const q = memberSearch.trim().toLowerCase()
    if (!q) return selectedRanked.rankedMembers
    return selectedRanked.rankedMembers.filter((rm) =>
      rm.member.name.toLowerCase().includes(q),
    )
  }, [selectedRanked, memberSearch])

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedRanked) return
    const powerNum = Number(newMemberPower)
    if (!Number.isFinite(powerNum) || powerNum <= 0) {
      onNotify('請輸入大於 0 的基礎戰力值', 'error')
      return
    }
    const ok = addMember(selectedRanked.club.id, newMemberName, powerNum)
    if (!ok) {
      onNotify(`「${selectedRanked.club.name}」已達 ${MAX_MEMBERS_PER_CLUB} 人上限`, 'error')
      return
    }
    setNewMemberName('')
    onNotify(`已新增成員至「${selectedRanked.club.name}」`, 'ok')
  }

  const handleScale = (pct: number) => {
    if (!selectedRanked || !Number.isFinite(pct) || pct === 0) return
    scaleClub(selectedRanked.club.id, pct)
    const sign = pct > 0 ? '+' : ''
    onNotify(`「${selectedRanked.club.name}」全員基礎戰力已調整 ${sign}${pct}%`, 'ok')
  }

  const handleExportCsv = () => {
    const csv = exportClubsToCsv(clubs)
    const stamp = new Date().toISOString().slice(0, 10)
    downloadCsvFile(`hex-dominion-clubs-${stamp}.csv`, csv)
    onNotify('已匯出 20 社團完整 CSV 戰力名單', 'ok')
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Compact Command Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">總參賽規模</span>
            <span className="font-num font-semibold text-[var(--text-primary)]">
              20 社團 · {totalPlayers} / 800 人
            </span>
          </div>
          <span className="text-[var(--border-strong)]">|</span>
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">全服總戰力</span>
            <span className="font-num font-semibold text-[var(--accent-gold)]">
              {formatNumber(grandTotalPower)}
            </span>
          </div>
          <span className="text-[var(--border-strong)]">|</span>
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">首尾戰力比</span>
            <span className="font-num font-semibold text-[var(--text-primary)]">
              {(maxClubPower / Math.max(1, minClubPower)).toFixed(2)}x
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-open-generator"
            type="button"
            onClick={() => setGenOpen(true)}
            className="flex items-center gap-1.5 rounded-md border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>一鍵隨機生成</span>
          </button>
          <button
            id="btn-open-multi-csv"
            type="button"
            onClick={() => setCsvModal({ open: true, scope: 'multi' })}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>批次匯入 CSV</span>
          </button>
          <button
            id="btn-export-csv"
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>匯出 CSV</span>
          </button>
        </div>
      </div>

      {/* Main Master-Detail Split */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12">
        {/* Left Pane: 20 Clubs Total Power Ranking */}
        <aside className="flex min-h-0 flex-col border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)] lg:col-span-5 xl:col-span-4">
          <div className="space-y-2 border-b border-[var(--border-subtle)] p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                id="club-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋社團名稱..."
                className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-gold)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setRingFilter('all')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                  ringFilter === 'all'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                全部 (20)
              </button>
              {(['red', 'lightblue', 'mint', 'yellow'] as ColorRing[]).map((ring) => {
                const meta = COLOR_RING_META[ring]
                const active = ringFilter === ring
                return (
                  <button
                    key={ring}
                    type="button"
                    onClick={() => setRingFilter(ring)}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    {meta.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {filteredRankedClubs.map((rc) => {
              const isSelected = rc.club.id === selectedRanked?.club.id
              const barWidth = Math.max(4, Math.round((rc.totalPower / maxClubPower) * 100))
              return (
                <button
                  key={rc.club.id}
                  type="button"
                  onClick={() => setSelectedClubId(rc.club.id)}
                  className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-elevated)]'
                      : 'hover:bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-6 font-num text-xs font-bold shrink-0 ${
                          rc.rank <= 4
                            ? 'text-[var(--accent-gold)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        #{rc.rank}
                      </span>
                      <span
                        className="h-3 w-3 rounded-xs shrink-0"
                        style={{ backgroundColor: rc.club.color }}
                      />
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {t(rc.club.name)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <ColorRingPill ring={rc.ring} compact />
                      <span className="font-num text-xs font-semibold text-[var(--text-primary)] w-24 text-right">
                        {t(formatClubPowerYi(rc.totalPower))}
                      </span>
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center gap-2.5 pl-8">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${barWidth}%`,
                          backgroundColor: rc.club.color,
                          opacity: isSelected ? 0.95 : 0.65,
                        }}
                      />
                    </div>
                    <span className="font-num text-[11px] text-[var(--text-muted)] shrink-0">
                      {rc.memberCount}/40人
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Right Pane: Selected Club Profile & 40-Member Management */}
        {selectedRanked && (
          <section className="flex min-h-0 flex-col bg-[var(--bg-surface)] lg:col-span-7 xl:col-span-8">
            {/* Club Profile Header */}
            <div className="border-b border-[var(--border-subtle)] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex-1 min-w-[260px] space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded bg-[var(--bg-canvas)] px-2 py-0.5 font-num text-xs font-bold text-[var(--accent-gold)] border border-[var(--border-subtle)]">
                      總戰力第 {selectedRanked.rank} 名
                    </span>
                    <ColorRingPill ring={selectedRanked.ring} />
                    <span className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
                      <Users className="h-3.5 w-3.5" />
                      <span className="font-num">
                        {selectedRanked.memberCount} / {MAX_MEMBERS_PER_CLUB}
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div
                      id="locked-club-color-swatch"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-default)]"
                      style={{ backgroundColor: selectedRanked.club.color }}
                      title={`第 ${selectedRanked.rank} 名固定代表色（${CLUB_COLOR_NAMES_20[selectedRanked.rank - 1] ?? ''} ${selectedRanked.club.color}，前台與後台均鎖定不可變更）`}
                    >
                      <Lock className="h-3.5 w-3.5 text-black/60 drop-shadow-xs" />
                    </div>
                    <input
                      id="selected-club-name"
                      type="text"
                      value={selectedRanked.club.name}
                      onChange={(e) =>
                        updateClubMeta(selectedRanked.club.id, { name: e.target.value })
                      }
                      aria-label="社團名稱"
                      className="flex-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 text-sm font-bold text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                    />
                  </div>

                  <input
                    id="selected-club-desc"
                    type="text"
                    value={selectedRanked.club.description}
                    onChange={(e) =>
                      updateClubMeta(selectedRanked.club.id, { description: e.target.value })
                    }
                    placeholder="輸入社團簡介或戰術定位..."
                    aria-label="社團簡介"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]/70 px-3 py-1.5 text-xs text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-gold)] focus:text-[var(--text-primary)] focus:outline-none"
                  />

                  {/* Locked Rank Color Readout (Immutable) */}
                  <div className="flex items-center gap-2 pt-0.5 text-[11px] text-[var(--text-muted)]">
                    <Lock className="h-3 w-3 text-[var(--accent-gold)]" />
                    <span>
                      戰力排名第 {selectedRanked.rank} 名固定配色：
                      <strong className="ml-1 text-[var(--text-primary)]">
                        {CLUB_COLOR_NAMES_20[selectedRanked.rank - 1] ?? ''}
                      </strong>{' '}
                      <span className="font-num text-[var(--text-secondary)]">
                        ({selectedRanked.club.color})
                      </span>
                      ・已鎖定不可變更
                    </span>
                  </div>
                </div>

                {/* Power Summary & Quick Scaling */}
                <div className="flex flex-col items-end gap-2.5 shrink-0">
                  <div className="text-right">
                    <div className="text-[11px] text-[var(--text-muted)]">{t('社團總戰力')}</div>
                    <div className="font-num text-2xl font-bold text-[var(--accent-gold)] leading-tight">
                      {t(formatClubPowerYi(selectedRanked.totalPower))}
                    </div>
                    <div className="font-num text-xs text-[var(--text-secondary)]">
                      {t('人均')} {t(formatNumber(selectedRanked.avgPower))}
                    </div>
                  </div>

                  {/* Club Power Scaling Bar */}
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    <button
                      id="btn-scale-down-10"
                      type="button"
                      onClick={() => handleScale(-10)}
                      className="flex items-center gap-0.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 font-num text-[11px] text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <TrendingDown className="h-3 w-3" />
                      -10%
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScale(-5)}
                      className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 font-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      -5%
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScale(5)}
                      className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 font-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      +5%
                    </button>
                    <button
                      id="btn-scale-up-10"
                      type="button"
                      onClick={() => handleScale(10)}
                      className="flex items-center gap-0.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 font-num text-[11px] text-[var(--status-ok)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <TrendingUp className="h-3 w-3" />
                      +10%
                    </button>
                    <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-input)] overflow-hidden ml-1">
                      <input
                        type="number"
                        value={customScalePct}
                        onChange={(e) => setCustomScalePct(e.target.value)}
                        aria-label="自訂縮放百分比"
                        className="w-12 bg-transparent px-1.5 py-1 text-right font-num text-[11px] text-[var(--text-primary)] focus:outline-none"
                      />
                      <span className="pr-1 font-num text-[11px] text-[var(--text-muted)]">%</span>
                      <button
                        type="button"
                        onClick={() => handleScale(Number(customScalePct))}
                        className="bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        縮放
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Top-5 Badge Legend + Add Member Form */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-[var(--text-muted)]">前 5 名自動職責：</span>
                  <span className="flex items-center gap-1.5">
                    <RoleBadge role="hunter" />
                    <span className="text-[11px] text-[var(--text-secondary)]">#1–2 羽毛 -75%</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <RoleBadge role="breaker" />
                    <span className="text-[11px] text-[var(--text-secondary)]">#3–4 攻城 +1 傷</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <RoleBadge role="bulwark" />
                    <span className="text-[11px] text-[var(--text-secondary)]">#5 首戰 PvP 10s</span>
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    id="btn-reset-club-serums"
                    type="button"
                    onClick={() => {
                      resetClubSerums(selectedRanked.club.id)
                      onNotify('已還原此社團預設血清分配（#1:30 → #8~20:2 → #21~30:1 → 末10:0）', 'ok')
                    }}
                    className="text-xs font-medium text-[var(--status-ok)] hover:underline cursor-pointer"
                  >
                    還原預設血清
                  </button>
                  <button
                    id="btn-single-club-csv"
                    type="button"
                    onClick={() => setCsvModal({ open: true, scope: 'single' })}
                    className="text-xs font-medium text-[var(--accent-gold)] hover:underline cursor-pointer"
                  >
                    貼上此社團 CSV 名單
                  </button>
                </div>
              </div>

              {/* Add Member + Filter Row */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <form onSubmit={handleAddMember} className="flex flex-wrap items-center gap-2">
                  <input
                    id="add-member-name"
                    type="text"
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    placeholder="新成員名稱"
                    disabled={selectedRanked.memberCount >= MAX_MEMBERS_PER_CLUB}
                    className="w-40 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-gold)] focus:outline-none disabled:opacity-45"
                  />
                  <input
                    id="add-member-power"
                    type="number"
                    min={1}
                    value={newMemberPower}
                    onChange={(e) => setNewMemberPower(e.target.value)}
                    placeholder="基礎戰力"
                    disabled={selectedRanked.memberCount >= MAX_MEMBERS_PER_CLUB}
                    className="w-28 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-right font-num text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none disabled:opacity-45"
                  />
                  <button
                    id="btn-add-member"
                    type="submit"
                    disabled={selectedRanked.memberCount >= MAX_MEMBERS_PER_CLUB}
                    className="flex items-center gap-1 rounded-md bg-[var(--accent-gold)] px-3 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>
                      {selectedRanked.memberCount >= MAX_MEMBERS_PER_CLUB
                        ? '已滿 40 人'
                        : '新增成員'}
                    </span>
                  </button>
                </form>

                <div className="relative w-48">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="篩選成員..."
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-gold)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Auto-sorted Member Table */}
            <div className="flex-1 overflow-y-auto">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)] text-[11px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-default)]">
                  <tr>
                    <th className="py-2 pl-3 pr-2 font-medium w-12">順位</th>
                    <th className="py-2 px-2 font-medium w-24">專屬職責</th>
                    <th className="py-2 px-2 font-medium">玩家名稱（點擊即時編輯）</th>
                    <th className="py-2 px-2 text-right font-medium w-32">
                      基礎戰力
                    </th>
                    <th className="py-2 px-2 text-right font-medium w-24">
                      血清（可編輯）
                    </th>
                    <th className="py-2 px-2 text-right font-medium w-16">佔比</th>
                    <th className="py-2 pl-2 pr-3 text-right font-medium w-12">刪除</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 text-center text-xs text-[var(--text-muted)]"
                      >
                        目前無符合條件的成員資料
                      </td>
                    </tr>
                  ) : (
                    filteredMembers.map((rm) => (
                      <MemberRow
                        key={rm.member.id}
                        item={rm}
                        clubId={selectedRanked.club.id}
                        clubTotalPower={selectedRanked.totalPower}
                        onUpdate={updateMember}
                        onDelete={(cId, mId) => {
                          deleteMember(cId, mId)
                          onNotify('已移除該名成員並重新計算順位', 'ok')
                        }}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {/* Modals */}
      <GeneratorModal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        onGenerated={(msg) => onNotify(msg, 'ok')}
      />
      {selectedRanked && (
        <CsvImportModal
          open={csvModal.open}
          initialScope={csvModal.scope}
          selectedClubId={selectedRanked.club.id}
          selectedClubName={selectedRanked.club.name}
          onClose={() => setCsvModal((s) => ({ ...s, open: false }))}
          onImported={(msg) => onNotify(msg, 'ok')}
        />
      )}
    </div>
  )
}
