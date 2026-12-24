import { useMemo, useState } from 'react'
import { Dices, FileSpreadsheet, Sparkles, X } from 'lucide-react'
import {
  MAX_MEMBERS_PER_CLUB,
  parseMultiClubCsv,
  parseSingleClubCsv,
} from '../../engine'
import type { PowerDistributionPreset } from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'

interface GeneratorModalProps {
  open: boolean
  onClose: () => void
  onGenerated: (msg: string) => void
}

const PRESET_OPTIONS: {
  id: PowerDistributionPreset
  title: string
  desc: string
  rangeHint: string
}[] = [
  {
    id: 'balanced',
    title: '平均分布',
    desc: '20 個社團實力接近，適合測試純戰術路線與外交圍攻平衡。',
    rangeHint: '人均戰力 ~9,600 – 10,800',
  },
  {
    id: 'tiered',
    title: '階梯分布',
    desc: '由強至弱呈均勻階梯遞減，標準賽季分級情境。',
    rangeHint: '人均戰力 ~5,500 – 15,000',
  },
  {
    id: 'superpower',
    title: '超級強權分布',
    desc: '2 組頂尖霸主領跑、4 組勁旅緊追、其餘中下游競爭，考驗四色圈隔離演算法。',
    rangeHint: '頂尖 ~21,500 / 中下游 ~7,000',
  },
]

export function GeneratorModal({ open, onClose, onGenerated }: GeneratorModalProps) {
  const currentSeed = useConfigStore((s) => s.rules.rngSeed)
  const regenerateAllClubs = useConfigStore((s) => s.regenerateAllClubs)

  const [preset, setPreset] = useState<PowerDistributionPreset>('tiered')
  const [membersPerClub, setMembersPerClub] = useState<number>(MAX_MEMBERS_PER_CLUB)
  const [seed, setSeed] = useState<number>(currentSeed)

  if (!open) return null

  const handleConfirm = () => {
    const safeSeed = Number.isFinite(seed) && seed > 0 ? Math.floor(seed) : 20260401
    regenerateAllClubs(preset, safeSeed, membersPerClub)
    const presetLabel = PRESET_OPTIONS.find((p) => p.id === preset)?.title ?? preset
    onGenerated(
      `已生成 20 社團 × ${membersPerClub} 人（共 ${20 * membersPerClub} 人，${presetLabel}，Seed ${safeSeed}）`,
    )
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gen-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--accent-gold)]" />
            <h2 id="gen-modal-title" className="text-sm font-bold text-[var(--text-primary)]">
              一鍵隨機生成 20 社團與成員
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Distribution Gradient */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
              戰力梯度模型
            </label>
            <div className="space-y-2">
              {PRESET_OPTIONS.map((opt) => {
                const selected = preset === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPreset(opt.id)}
                    className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-default)]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {opt.title}
                      </span>
                      <span className="font-num text-[11px] text-[var(--text-muted)]">
                        {opt.rangeHint}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{opt.desc}</p>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Members per club & Seed */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="gen-members-count"
                className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                <span className="whitespace-nowrap">每社團人數</span>
                <span className="font-num whitespace-nowrap text-[var(--accent-gold)]">
                  {membersPerClub} 人（共 {membersPerClub * 20} 人）
                </span>
              </label>
              <input
                id="gen-members-count"
                type="range"
                min={5}
                max={MAX_MEMBERS_PER_CLUB}
                value={membersPerClub}
                onChange={(e) => setMembersPerClub(Number(e.target.value))}
                className="w-full accent-[var(--accent-gold)]"
              />
            </div>

            <div>
              <label
                htmlFor="gen-seed-input"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                隨機種子（Seed）
              </label>
              <div className="flex gap-1.5">
                <input
                  id="gen-seed-input"
                  type="number"
                  min={1}
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value))}
                  className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-num text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                />
                <button
                  type="button"
                  title="隨機產生新種子"
                  onClick={() => setSeed(Math.floor(Math.random() * 89999999) + 10000000)}
                  className="flex items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Dices className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border-default)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            取消
          </button>
          <button
            id="btn-confirm-generate"
            type="button"
            onClick={handleConfirm}
            className="rounded-md bg-[var(--accent-gold)] px-4 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] cursor-pointer"
          >
            套用並重新生成
          </button>
        </div>
      </div>
    </div>
  )
}

interface CsvImportModalProps {
  open: boolean
  initialScope: 'single' | 'multi'
  selectedClubId: string
  selectedClubName: string
  onClose: () => void
  onImported: (msg: string) => void
}

export function CsvImportModal({
  open,
  initialScope,
  selectedClubId,
  selectedClubName,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const replaceClubMembers = useConfigStore((s) => s.replaceClubMembers)
  const batchImportClubsCsv = useConfigStore((s) => s.batchImportClubsCsv)

  const [scope, setScope] = useState<'single' | 'multi'>(initialScope)
  const [mergeMode, setMergeMode] = useState<'replace' | 'append'>('replace')
  const [rawText, setRawText] = useState('')

  const singlePreview = useMemo(() => {
    if (scope !== 'single' || !rawText.trim()) return null
    return parseSingleClubCsv(rawText, selectedClubId)
  }, [scope, rawText, selectedClubId])

  const multiPreview = useMemo(() => {
    if (scope !== 'multi' || !rawText.trim()) return null
    return parseMultiClubCsv(rawText)
  }, [scope, rawText])

  if (!open) return null

  const canImport =
    scope === 'single'
      ? (singlePreview?.members.length ?? 0) > 0
      : (multiPreview?.clubsByName.size ?? 0) > 0

  const handleImport = () => {
    if (scope === 'single' && singlePreview && singlePreview.members.length > 0) {
      if (mergeMode === 'replace') {
        replaceClubMembers(selectedClubId, singlePreview.members)
      } else {
        const existing =
          useConfigStore.getState().clubs.find((c) => c.id === selectedClubId)?.members ?? []
        replaceClubMembers(selectedClubId, [...existing, ...singlePreview.members])
      }
      onImported(`已匯入 ${singlePreview.members.length} 名成員至「${selectedClubName}」`)
      setRawText('')
      onClose()
      return
    }

    if (scope === 'multi' && multiPreview && multiPreview.clubsByName.size > 0) {
      const res = batchImportClubsCsv(multiPreview.clubsByName, mergeMode)
      onImported(`已批次更新 ${res.updatedClubs} 個社團，共匯入 ${res.totalMembers} 名成員`)
      setRawText('')
      onClose()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-modal-title"
    >
      <div className="w-full max-w-2xl rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-[var(--accent-gold)]" />
            <h2 id="csv-modal-title" className="text-sm font-bold text-[var(--text-primary)]">
              批次貼上 CSV／文字資料匯入
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Scope & Mode controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setScope('single')}
                className={`rounded px-3 py-1 font-medium cursor-pointer ${
                  scope === 'single'
                    ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                單社團（{selectedClubName}）
              </button>
              <button
                type="button"
                onClick={() => setScope('multi')}
                className={`rounded px-3 py-1 font-medium cursor-pointer ${
                  scope === 'multi'
                    ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                全社團批次（3 欄格式）
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="csvMergeMode"
                  checked={mergeMode === 'replace'}
                  onChange={() => setMergeMode('replace')}
                  className="accent-[var(--accent-gold)]"
                />
                覆蓋既有成員
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="csvMergeMode"
                  checked={mergeMode === 'append'}
                  onChange={() => setMergeMode('append')}
                  className="accent-[var(--accent-gold)]"
                />
                附加至現有名單
              </label>
            </div>
          </div>

          <p className="text-xs text-[var(--text-muted)]">
            {scope === 'single'
              ? '每行一筆，支援逗號、Tab 或空格分隔，格式：「玩家名稱, 基礎戰力」（例如：凌風劍豪, 18500）'
              : '每行一筆，支援逗號或 Tab 分隔，格式：「社團名稱, 玩家名稱, 基礎戰力」（若社團名稱符合現有社團將直接寫入，否則依序填入）'}
          </p>

          <textarea
            id="csv-paste-textarea"
            rows={8}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={
              scope === 'single'
                ? '玩家名稱, 基礎戰力\n凌風戰將, 19200\n破曉之刃, 17850\n玄影衛士, 15400'
                : '社團名稱, 玩家名稱, 基礎戰力\n蒼穹騎士團, 凌風戰將, 19200\n赤焰遠征軍, 破曉之刃, 18400'
            }
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-num text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-gold)] focus:outline-none"
          />

          {/* Parse preview */}
          {(singlePreview || multiPreview) && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
              {scope === 'single' && singlePreview && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">
                    成功解析{' '}
                    <strong className="font-num text-[var(--status-ok)]">
                      {singlePreview.members.length}
                    </strong>{' '}
                    筆有效成員
                  </span>
                  {singlePreview.skippedLines > 0 && (
                    <span className="text-[var(--status-warn)]">
                      略過 {singlePreview.skippedLines} 行
                    </span>
                  )}
                </div>
              )}
              {scope === 'multi' && multiPreview && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">
                    識別{' '}
                    <strong className="font-num text-[var(--status-ok)]">
                      {multiPreview.clubsByName.size}
                    </strong>{' '}
                    組社團，共{' '}
                    <strong className="font-num text-[var(--status-ok)]">
                      {Array.from(multiPreview.clubsByName.values()).reduce(
                        (s, arr) => s + arr.length,
                        0,
                      )}
                    </strong>{' '}
                    筆成員
                  </span>
                  {multiPreview.skippedLines > 0 && (
                    <span className="text-[var(--status-warn)]">
                      略過 {multiPreview.skippedLines} 行
                    </span>
                  )}
                </div>
              )}
              {((scope === 'single' && singlePreview?.warnings.length) ||
                (scope === 'multi' && multiPreview?.warnings.length)) ? (
                <ul className="mt-1.5 max-h-20 overflow-y-auto space-y-0.5 text-[11px] text-[var(--status-warn)]">
                  {(scope === 'single' ? singlePreview!.warnings : multiPreview!.warnings)
                    .slice(0, 5)
                    .map((w, idx) => (
                      <li key={idx}>• {w}</li>
                    ))}
                </ul>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border-default)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            取消
          </button>
          <button
            id="btn-confirm-csv-import"
            type="button"
            disabled={!canImport}
            onClick={handleImport}
            className="rounded-md bg-[var(--accent-gold)] px-4 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            確認匯入
          </button>
        </div>
      </div>
    </div>
  )
}
