import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react'
import { parseMultiClubCsv } from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { readFileAsText } from '../../utils/io'
import { fetchCsvPresetList, fetchCsvPresetText } from '../../utils/csvPresets'
import type { CsvPresetEntry } from '../../utils/csvPresets'
import { useT } from '../../utils/useT'

interface CsvPresetModalProps {
  open: boolean
  onClose: () => void
  onLoaded: (msg: string) => void
  onInvalidFile: (filename?: string) => void
}

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function CsvPresetModal({
  open,
  onClose,
  onLoaded,
  onInvalidFile,
}: CsvPresetModalProps) {
  const { t } = useT()
  const batchImportClubsCsv = useConfigStore((s) => s.batchImportClubsCsv)

  const [files, setFiles] = useState<CsvPresetEntry[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [loadingFile, setLoadingFile] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [loadedFilename, setLoadedFilename] = useState<string | null>(null)
  const localFileInputRef = useRef<HTMLInputElement>(null)

  const refreshList = useCallback(async () => {
    setLoadingList(true)
    setListError(null)
    const res = await fetchCsvPresetList()
    if (res.ok) {
      setFiles(res.files)
    } else {
      setFiles([])
      setListError(res.error ?? '無法讀取 csv 資料夾')
    }
    setLoadingList(false)
  }, [])

  useEffect(() => {
    if (open) {
      void refreshList()
    }
  }, [open, refreshList])

  if (!open) return null

  const applyCsvText = (text: string, filename: string): boolean => {
    const parsed = parseMultiClubCsv(text)
    if (parsed.clubsByName.size === 0) {
      onInvalidFile(filename)
      return false
    }
    const res = batchImportClubsCsv(parsed.clubsByName, 'replace')
    const overflowNote =
      parsed.ignoredOverflowCount > 0
        ? `（已無視超過 40 人上限共 ${parsed.ignoredOverflowCount} 筆）`
        : ''
    setLoadedFilename(filename)
    onLoaded(
      `${t('成功匯入 CSV：')}${filename}（${t('更新')} ${res.updatedClubs} ${t('組社團、共')} ${res.totalMembers} ${t('人')}）${t(overflowNote)}`,
    )
    onClose()
    return true
  }

  const handleLoadFromFolder = async (entry: CsvPresetEntry) => {
    setLoadingFile(entry.filename)
    const fetched = await fetchCsvPresetText(entry.filename)
    setLoadingFile(null)
    if (!fetched.ok) {
      onInvalidFile(entry.filename)
      return
    }
    applyCsvText(fetched.text, entry.filename)
  }

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await readFileAsText(file)
      if (!text.trim()) {
        onInvalidFile(file.name)
        return
      }
      applyCsvText(text, file.name)
    } catch {
      onInvalidFile(file.name)
    }
  }

  return (
    <div
      id="csv-preset-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('匯入 CSV 參數庫（csv 資料夾）')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-4.5 w-4.5 text-[#8ee6a8]" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {t('社團 CSV 參數庫（csv/）')}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t('可即時匯入 csv 資料夾內的檔案，或從本機選擇 .csv 檔案（社團名稱、成員名稱、基礎戰力、血清數量）')}
              </p>
            </div>
          </div>
          <button
            id="btn-close-csv-modal"
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label={t('關閉')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {t('csv 資料夾內已有參數檔')}（{files.length}）
            </span>
            <div className="flex items-center gap-2">
              <button
                id="btn-refresh-csv-list"
                type="button"
                onClick={() => void refreshList()}
                disabled={loadingList}
                className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                <span>{t('即時重新整理')}</span>
              </button>

              <input
                ref={localFileInputRef}
                type="file"
                accept=".csv,text/csv,.txt"
                className="hidden"
                onChange={handleLocalFileChange}
              />
              <button
                id="btn-upload-local-csv"
                type="button"
                onClick={() => localFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-md border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.14)] px-2.5 py-1 text-xs font-medium text-[#8ee6a8] hover:bg-[rgba(88,169,116,0.24)] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{t('從本機選擇 .csv')}</span>
              </button>
            </div>
          </div>

          {listError ? (
            <div className="rounded-lg border border-[rgba(217,91,83,0.4)] bg-[#281717] px-4 py-3 text-xs text-[#f3a39e]">
              {t('無法讀取 csv 資料夾清單：')}
              {listError}
            </div>
          ) : loadingList && files.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t('正在掃描 csv 資料夾…')}
            </div>
          ) : files.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-default)] py-8 text-center text-xs text-[var(--text-muted)]">
              {t('csv 資料夾目前沒有參數檔，請將 .csv 檔案放入 csv 資料夾後按「即時重新整理」。')}
            </div>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {files.map((entry) => {
                const isBusy = loadingFile === entry.filename
                const isLoaded = loadedFilename === entry.filename
                return (
                  <div
                    key={entry.filename}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 hover:border-[var(--border-default)] transition-colors"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileSpreadsheet className="h-4.5 w-4.5 shrink-0 text-[#8ee6a8]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {t(entry.title)}
                          </span>
                          {isLoaded && (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] font-num">
                          <span className="truncate">csv/{entry.filename}</span>
                          {entry.size ? <span>· {formatFileSize(entry.size)}</span> : null}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      data-csv-file={entry.filename}
                      disabled={isBusy}
                      onClick={() => void handleLoadFromFolder(entry)}
                      className="shrink-0 rounded-md bg-[#2e7d47] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#389455] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {isBusy ? t('匯入中…') : t('匯入套用')}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
