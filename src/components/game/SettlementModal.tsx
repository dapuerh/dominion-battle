import { useMemo, useState } from 'react'
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Search,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import { exportAnalyticsReportToCsv } from '../../engine'
import type { MatchAnalyticsReport } from '../../engine'
import { downloadCsvFile, downloadJsonFile, formatNumber } from '../../utils/io'
import { localizeText } from '../../utils/i18n'
import { useT } from '../../utils/useT'
import { RoleBadge } from '../admin/RoleBadge'

interface SettlementModalProps {
  open: boolean
  report: MatchAnalyticsReport | null
  onClose: () => void
  onReplaySameSeed: () => void
  onBackToSetup: () => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function SettlementModal({
  open,
  report,
  onClose,
  onReplaySameSeed,
  onBackToSetup,
  onNotify,
}: SettlementModalProps) {
  const { t, language } = useT()
  const [tab, setTab] = useState<'clubs' | 'players'>('clubs')
  const [playerSearch, setPlayerSearch] = useState('')
  const [clubFilter, setClubFilter] = useState<string>('all')

  const filteredPlayers = useMemo(() => {
    if (!report) return []
    const q = playerSearch.trim().toLowerCase()
    return report.playerRankings.filter((p) => {
      if (clubFilter !== 'all' && p.clubId !== clubFilter) return false
      if (q && !t(p.name).toLowerCase().includes(q) && !t(p.clubName).toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [report, playerSearch, clubFilter, t])

  if (!open || !report) return null

  const champion = report.clubRankings[0]

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10)
    downloadJsonFile(`hex-dominion-report-seed-${report.seed}-${stamp}.json`, report)
    onNotify(t('已匯出戰局平衡分析摘要（JSON）'), 'ok')
  }

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10)
    const rawCsv = exportAnalyticsReportToCsv(report)
    const localizedCsv = localizeText(rawCsv, language)
    downloadCsvFile(`hex-dominion-report-seed-${report.seed}-${stamp}.csv`, localizedCsv)
    onNotify(t('已匯出戰局平衡分析摘要（CSV）'), 'ok')
  }

  return (
    <div
      id="settlement-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settlement-modal-title"
    >
      <div className="flex h-[100dvh] sm:h-auto sm:max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden sm:rounded-2xl border-0 sm:border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Compact Portrait Header (matches reference mockup) */}
        <div
          id="settlement-compact-header"
          className="flex sm:hidden items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 px-3 py-2.5 shrink-0"
        >
          <div className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
            {champion ? (
              <>
                {t('本場冠軍：')}
                <strong style={{ color: champion.color }} className="mx-1 font-bold">
                  {t(champion.name)}
                </strong>
                （<span className="font-num">{champion.score}</span>
                {t('分')}）
              </>
            ) : (
              t('權柄之戰 模擬器・結算')
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              id="btn-settlement-replay-compact"
              type="button"
              title={t('同種子重跑對局')}
              onClick={onReplaySameSeed}
              className="flex h-7 w-7 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-gold)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              id="btn-settlement-exit-compact"
              type="button"
              onClick={onClose}
              className="rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {t('退出')}
            </button>
          </div>
        </div>

        {/* Desktop Header */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="settlement-modal-title"
                className="text-base font-bold text-[var(--text-primary)]"
              >
                {t('權柄之戰 模擬器・戰局結算與平衡分析')}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {champion ? (
                  <>
                    {t('本場冠軍：')}
                    <strong style={{ color: champion.color }} className="mx-1">
                      {t(champion.name)}
                    </strong>
                    （<span className="font-num">{champion.score}</span> {t('分')}）·{' '}
                  </>
                ) : null}
                Seed <span className="font-num">{report.seed}</span> ·{' '}
                {t('耗時')} <span className="font-num">{formatDuration(report.elapsedSeconds)}</span>
              </p>
            </div>
          </div>

          <button
            id="btn-close-settlement"
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Balance Analytics KPI Bar (Desktop only so portrait stays clean like mockup) */}
        <div className="hidden sm:grid grid-cols-3 gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-6 py-3.5 lg:grid-cols-6 shrink-0">
          {[
            {
              label: t('存活社團'),
              value: `${report.survivingClubCount} / ${report.clubRankings.length}`,
              accent: 'text-[var(--status-ok)]',
            },
            {
              label: t('英靈殿易手'),
              value: `${report.valhallaCaptures} ${t('次')}`,
              accent: 'text-[var(--accent-gold)]',
            },
            {
              label: t('全場平均精力'),
              value: `${report.averageAliveStamina}`,
              accent: 'text-[var(--text-primary)]',
            },
            {
              label: t('PvP / 攻城'),
              value: `${formatNumber(report.totalPvpResolved)} / ${formatNumber(report.totalSiegeHits)}`,
              accent: 'text-[var(--text-primary)]',
            },
            {
              label: t('羽毛總消耗'),
              value: formatNumber(report.totalFeathersUsed),
              accent: 'text-[var(--accent-gold)]',
            },
            {
              label: t('血清總消耗'),
              value: formatNumber(report.totalSerumsUsed),
              accent: 'text-[#6ec6e6]',
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
            >
              <div className="text-[10px] text-[var(--text-muted)]">{kpi.label}</div>
              <div className={`mt-0.5 font-num text-sm font-bold ${kpi.accent}`}>
                {kpi.value}
              </div>
            </div>
          ))}
        </div>

        {/* Leaderboard Tabs + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 sm:px-6 pt-1.5 sm:pt-2.5 shrink-0">
          <div className="flex items-center gap-1">
            <button
              id="settlement-tab-clubs"
              type="button"
              onClick={() => setTab('clubs')}
              className={`flex items-center gap-1.5 border-b-2 px-3 sm:px-4 py-2 text-xs font-semibold cursor-pointer ${
                tab === 'clubs'
                  ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>{t('社團排行榜')} (20)</span>
            </button>
            <button
              id="settlement-tab-players"
              type="button"
              onClick={() => setTab('players')}
              className={`flex items-center gap-1.5 border-b-2 px-3 sm:px-4 py-2 text-xs font-semibold cursor-pointer ${
                tab === 'players'
                  ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>
                {t('個人排行榜')} ({report.playerRankings.length})
              </span>
            </button>
          </div>

          {tab === 'players' && (
            <div className="flex items-center gap-2 pb-2">
              <select
                value={clubFilter}
                onChange={(e) => setClubFilter(e.target.value)}
                className="rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{t('全部社團')}</option>
                {report.clubRankings.map((c) => (
                  <option key={c.clubId} value={c.clubId}>
                    {t(c.name)}
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder={t('搜尋玩家...')}
                  className="w-32 sm:w-36 rounded border border-[var(--border-default)] bg-[var(--bg-input)] py-1 pl-7 pr-2 text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>
          )}
        </div>

        {/* Table Content — Strictly NO horizontal scrollbar, smooth vertical scrollbar */}
        <div
          id="settlement-table-scroll"
          className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain px-1.5 sm:px-6 py-2 sm:py-3"
        >
          {tab === 'clubs' ? (
            <table className="w-full table-fixed border-collapse text-left text-[10px] sm:text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[10px] sm:text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                <tr>
                  <th className="py-1.5 px-0.5 sm:pr-2 w-[7%] sm:w-12">{t('排名')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 w-[17%] sm:w-auto">{t('社團名稱')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-center sm:text-left w-[8%] sm:w-16">
                    {t('外交')}
                  </th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[9%] sm:w-16">{t('總積分')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[7%] sm:w-14">{t('據點')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-center w-[15%] sm:w-24">
                    {t('存活狀態')}
                  </th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[9%] sm:w-16">{t('擊殺')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[10%] sm:w-16">{t('攻城')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[10%] sm:w-20">{t('羽毛')}</th>
                  <th className="py-1.5 px-0.5 sm:pl-2 text-right w-[8%] sm:w-16">{t('血清')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {report.clubRankings.map((c) => (
                  <tr
                    key={c.clubId}
                    className={`hover:bg-[var(--bg-hover)]/40 ${c.eliminated ? 'opacity-60' : ''}`}
                  >
                    <td className="py-2 px-0.5 sm:pr-2 font-num font-bold text-[var(--accent-gold)]">
                      #{c.rank}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2">
                      <div className="flex items-center gap-1 sm:gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-xs shrink-0"
                          style={{ backgroundColor: c.color }}
                        />
                        <span className="font-semibold text-[var(--text-primary)] leading-tight break-words">
                          {t(c.name)}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-center sm:text-left text-[10px] sm:text-[11px] leading-tight">
                      {c.diplomacy === 'self' ? (
                        <span className="text-[var(--accent-gold)] font-semibold">{t('本方')}</span>
                      ) : c.diplomacy === 'ally' ? (
                        <span className="text-[var(--status-ok)] font-semibold">{t('盟友')}</span>
                      ) : c.diplomacy === 'hostile' ? (
                        <span className="text-[var(--status-danger)] font-semibold">{t('敵對')}</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">{t('中立')}</span>
                      )}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num font-bold text-[var(--accent-gold)]">
                      {c.score}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {c.heldBuildings}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-center font-num text-[9.5px] sm:text-[11px] leading-tight">
                      {c.eliminated ? (
                        <span className="text-[var(--status-danger)]">
                          <span className="block sm:inline">{t('淘汰')}</span>{' '}
                          <span className="block sm:inline">({formatDuration(c.survivalSeconds)})</span>
                        </span>
                      ) : (
                        <span className="text-[var(--status-ok)]">
                          <span className="block sm:inline">{t('存活')}</span>{' '}
                          <span className="block sm:inline">({formatDuration(c.survivalSeconds)})</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {c.totalKills}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {c.totalSiegeHits}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {c.totalFeathersUsed}
                    </td>
                    <td className="py-2 px-0.5 sm:pl-2 text-right font-num text-[var(--text-secondary)]">
                      {c.totalSerumsUsed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-[10px] sm:text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[10px] sm:text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                <tr>
                  <th className="py-1.5 px-0.5 sm:pr-2 w-[9%] sm:w-14">{t('排名')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 w-[20%] sm:w-auto">{t('玩家名稱')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 w-[17%] sm:w-auto">{t('所屬社團')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 hidden sm:table-cell sm:w-20">{t('職責')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[12%] sm:w-20">
                    {t('個人積分')}
                  </th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[8%] sm:w-14">{t('擊殺')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[8%] sm:w-14">{t('陣亡')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[9%] sm:w-14">{t('攻城')}</th>
                  <th className="py-1.5 px-0.5 sm:px-2 text-right w-[9%] sm:w-14">{t('羽毛')}</th>
                  <th className="py-1.5 px-0.5 sm:pl-2 text-right w-[8%] sm:w-14">{t('血清')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredPlayers.slice(0, 200).map((p) => (
                  <tr key={p.unitId} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2 px-0.5 sm:pr-2 font-num font-bold text-[var(--text-muted)]">
                      #{p.rank}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 font-semibold text-[var(--text-primary)] truncate">
                      {t(p.name)}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2">
                      <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] max-w-full">
                        <span
                          className="h-2 w-2 sm:h-2.5 sm:w-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: p.clubColor }}
                        />
                        <span className="truncate">{t(p.clubName)}</span>
                      </span>
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 hidden sm:table-cell">
                      <RoleBadge role={p.role} />
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num font-bold text-[var(--accent-gold)]">
                      {p.personalScore}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--status-ok)]">
                      {p.kills}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-muted)]">
                      {p.deaths}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {p.siegeHits}
                    </td>
                    <td className="py-2 px-0.5 sm:px-2 text-right font-num text-[var(--text-secondary)]">
                      {p.feathersUsed}
                    </td>
                    <td className="py-2 px-0.5 sm:pl-2 text-right font-num text-[var(--text-secondary)]">
                      {p.serumsUsed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer: Balance Analytics Export & Replay Actions (Desktop only; portrait uses compact top bar) */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-6 py-3.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-export-analytics-json"
              type="button"
              onClick={handleExportJson}
              className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
              <span>{t('匯出平衡報表 (JSON)')}</span>
            </button>
            <button
              id="btn-export-analytics-csv"
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--status-ok)]" />
              <span>{t('匯出平衡報表 (CSV)')}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToSetup}
              className="rounded-md border border-[var(--border-default)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t('重新設定外交／角色')}
            </button>
            <button
              type="button"
              onClick={onReplaySameSeed}
              className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-4 py-1.5 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('同種子重跑對局')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
