import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  FolderOpen,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react'
import { useConfigStore } from '../../store/useConfigStore'
import { readFileAsText } from '../../utils/io'
import {
  INVALID_PARAM_FILE_MESSAGE,
  fetchJsonPresetData,
  fetchJsonPresetList,
} from '../../utils/jsonPresets'
import type { JsonPresetEntry } from '../../utils/jsonPresets'
import { useT } from '../../utils/useT'

interface JsonPresetModalProps {
  open: boolean
  onClose: () => void
  onLoaded: (filename: string) => void
  onInvalidFile: (filename?: string) => void
}

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function JsonPresetModal({
  open,
  onClose,
  onLoaded,
  onInvalidFile,
}: JsonPresetModalProps) {
  const { t } = useT()
  const importConfigBundle = useConfigStore((s) => s.importConfigBundle)

  const [files, setFiles] = useState<JsonPresetEntry[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [loadingFile, setLoadingFile] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [loadedFilename, setLoadedFilename] = useState<string | null>(null)
  const localFileInputRef = useRef<HTMLInputElement>(null)

  const refreshList = useCallback(async () => {
    setLoadingList(true)
    setListError(null)
    const res = await fetchJsonPresetList()
    if (res.ok) {
      setFiles(res.files)
    } else {
      setFiles([])
      setListError(res.error ?? '無法讀取 json 資料夾')
    }
    setLoadingList(false)
  }, [])

  useEffect(() => {
    if (open) {
      void refreshList()
    }
  }, [open, refreshList])

  if (!open) return null

  const handleLoadFromFolder = async (entry: JsonPresetEntry) => {
    setLoadingFile(entry.filename)
    const fetched = await fetchJsonPresetData(entry.filename)
    if (!fetched.ok) {
      setLoadingFile(null)
      onInvalidFile(entry.filename)
      return
    }
    const result = importConfigBundle(fetched.data)
    setLoadingFile(null)
    if (!result.ok) {
      onInvalidFile(entry.filename)
      return
    }
    setLoadedFilename(entry.filename)
    onLoaded(entry.filename)
    onClose()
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
      const parsed: unknown = JSON.parse(text)
      const result = importConfigBundle(parsed)
      if (!result.ok) {
        onInvalidFile(file.name)
        return
      }
      setLoadedFilename(file.name)
      onLoaded(file.name)
      onClose()
    } catch {
      onInvalidFile(file.name)
    }
  }

  return (
    <div
      id="json-preset-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('讀取社團對局參數（json 資料夾）')}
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
            <FolderOpen className="h-4.5 w-4.5 text-[var(--accent-gold)]" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {t('社團對局參數庫（json/）')}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t('所有對局參數檔案保存在 json 資料夾內，可在此即時讀取套用')}
              </p>
            </div>
          </div>
          <button
            id="btn-close-json-modal"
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
              {t('json 資料夾內已有參數檔')}（{files.length}）
            </span>
            <div className="flex items-center gap-2">
              <button
                id="btn-refresh-json-list"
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
                accept=".json,application/json"
                className="hidden"
                onChange={handleLocalFileChange}
              />
              <button
                id="btn-upload-local-json"
                type="button"
                onClick={() => localFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                <span>{t('從本機選擇檔案')}</span>
              </button>
            </div>
          </div>

          {listError ? (
            <div className="rounded-lg border border-[rgba(217,91,83,0.4)] bg-[#281717] px-4 py-3 text-xs text-[#f3a39e]">
              {t('無法讀取 json 資料夾清單：')}
              {listError}
            </div>
          ) : loadingList && files.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t('正在掃描 json 資料夾…')}
            </div>
          ) : files.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-default)] py-8 text-center text-xs text-[var(--text-muted)]">
              {t('json 資料夾目前沒有參數檔，請將 .json 參數檔放入 json 資料夾後按「即時重新整理」。')}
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
                      <FileJson className="h-4.5 w-4.5 shrink-0 text-[var(--accent-gold)]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {entry.title}
                          </span>
                          {isLoaded && (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] font-num">
                          <span className="truncate">json/{entry.filename}</span>
                          {entry.size ? <span>· {formatFileSize(entry.size)}</span> : null}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      data-json-file={entry.filename}
                      disabled={isBusy}
                      onClick={() => void handleLoadFromFolder(entry)}
                      className="shrink-0 rounded-md bg-[var(--accent-gold)] px-3 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {isBusy ? t('讀取中…') : t('讀取套用')}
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

interface ParamFileErrorModalProps {
  open: boolean
  filename?: string | null
  onClose: () => void
}

export function ParamFileErrorModal({ open, filename, onClose }: ParamFileErrorModalProps) {
  const { t } = useT()
  if (!open) return null

  return (
    <div
      id="param-file-error-modal"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="param-file-error-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[rgba(217,91,83,0.55)] bg-[var(--bg-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[rgba(217,91,83,0.16)] text-[#f07b74]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="param-file-error-title"
              className="text-sm font-bold text-[var(--text-primary)]"
            >
              {t('參數檔案開啟失敗')}
            </h3>
            <p
              id="param-file-error-message"
              className="mt-2 text-sm leading-relaxed text-[#f3a39e]"
            >
              {t(INVALID_PARAM_FILE_MESSAGE)}
            </p>
            {filename ? (
              <p className="mt-2 truncate text-xs text-[var(--text-muted)] font-num">
                {filename}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            id="btn-confirm-param-error"
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--accent-gold)] px-5 py-2 text-xs font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] transition-colors cursor-pointer"
          >
            {t('確定')}
          </button>
        </div>
      </div>
    </div>
  )
}
