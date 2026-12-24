import { useRef } from 'react'
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  Hexagon,
  Home,
  Play,
  Settings2,
  Upload,
} from 'lucide-react'
import { useConfigStore } from '../../store/useConfigStore'
import { downloadJsonFile, readFileAsText } from '../../utils/io'
import { useT } from '../../utils/useT'
import type { AppMode } from '../../engine'

interface TopNavBarProps {
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenJsonPresets: () => void
  onImportCsv: () => void
  onInvalidParamFile: (filename?: string) => void
}

const MODE_OPTIONS: { id: AppMode; label: string; icon: typeof Settings2 }[] = [
  { id: 'home', label: '主界面', icon: Home },
  { id: 'admin', label: '後台編輯器', icon: Settings2 },
  { id: 'spectate', label: 'AI 觀戰', icon: Play },
]

export function TopNavBar({
  onNotify,
  onOpenJsonPresets,
  onImportCsv,
  onInvalidParamFile,
}: TopNavBarProps) {
  const { t, language } = useT()
  const appMode = useConfigStore((s) => s.appMode)
  const setAppMode = useConfigStore((s) => s.setAppMode)
  const setLanguage = useConfigStore((s) => s.setLanguage)
  const lastSavedAt = useConfigStore((s) => s.lastSavedAt)
  const exportConfigBundle = useConfigStore((s) => s.exportConfigBundle)
  const importConfigBundle = useConfigStore((s) => s.importConfigBundle)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const savedTimeLabel = (() => {
    try {
      const d = new Date(lastSavedAt)
      return d.toLocaleTimeString('zh-TW', { hour12: false })
    } catch {
      return '--:--:--'
    }
  })()

  const handleExportJson = () => {
    const bundle = exportConfigBundle()
    const stamp = new Date().toISOString().slice(0, 10)
    downloadJsonFile(`hex-dominion-config-${stamp}.json`, bundle)
    onNotify(t('已匯出完整 JSON 配置檔（可放入 json 資料夾重複讀取）'), 'ok')
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await readFileAsText(file)
      if (!text.trim()) {
        onInvalidParamFile(file.name)
        return
      }
      const parsed: unknown = JSON.parse(text)
      const result = importConfigBundle(parsed)
      if (result.ok) {
        onNotify(`${t('成功匯入配置檔：')}${file.name}`, 'ok')
      } else {
        onInvalidParamFile(file.name)
      }
    } catch {
      onInvalidParamFile(file.name)
    }
  }

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setAppMode('home')}
          className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
          title={t('返回遊戲主界面')}
        >
          <Hexagon className="h-5 w-5" strokeWidth={2.2} />
        </button>
        <div>
          <h1 className="text-base font-bold tracking-tight text-[var(--text-primary)] leading-tight">
            {t('權柄之戰 模擬器')}
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            {t('20 社團・800 人即時戰局模擬與後台系統')}
          </p>
        </div>
      </div>

      {/* Mode Switcher */}
      <nav
        aria-label={t('主模式切換')}
        className="flex items-center gap-1 rounded-lg bg-[var(--bg-canvas)] p-1 border border-[var(--border-subtle)]"
      >
        {MODE_OPTIONS.map((item) => {
          const Icon = item.icon
          const active = appMode === item.id
          return (
            <button
              key={item.id}
              id={`mode-btn-${item.id}`}
              type="button"
              onClick={() => setAppMode(item.id)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t(item.label)}</span>
            </button>
          )
        })}
      </nav>

      {/* Language Toggle + Auto-save + Global JSON Import/Export */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5 text-xs">
          <Globe className="ml-1 mr-0.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            id="nav-lang-tw"
            type="button"
            onClick={() => setLanguage('zh-TW')}
            className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
              language === 'zh-TW'
                ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            繁
          </button>
          <button
            id="nav-lang-cn"
            type="button"
            onClick={() => setLanguage('zh-CN')}
            className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
              language === 'zh-CN'
                ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)] font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            简
          </button>
        </div>

        <div
          className="hidden 2xl:flex items-center gap-1.5 text-xs text-[var(--text-muted)] mx-1"
          title={t('所有變更會自動儲存在瀏覽器 localStorage')}
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-ok)]" />
          <span>{t('自動存檔')}</span>
          <span className="font-num">{savedTimeLabel}</span>
        </div>

        <button
          id="btn-nav-load-json"
          type="button"
          onClick={onOpenJsonPresets}
          className="flex items-center gap-1.5 rounded-md border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
          title={t('即時讀取 json 資料夾內的對局參數')}
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('參數庫')}</span>
        </button>

        <button
          id="btn-nav-import-csv"
          type="button"
          onClick={onImportCsv}
          className="flex items-center gap-1.5 rounded-md border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.14)] px-2.5 py-1.5 text-xs font-medium text-[#8ee6a8] hover:bg-[rgba(88,169,116,0.24)] transition-colors cursor-pointer"
          title={t('匯入 CSV 檔案（社團名稱、成員名稱、基礎戰力、血清數量）')}
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('匯入 CSV')}</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportFile}
        />
        <button
          id="btn-import-json"
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span className="hidden sm:inline">{t('匯入 JSON')}</span>
        </button>
        <button
          id="btn-export-json"
          type="button"
          onClick={handleExportJson}
          className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-2.5 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('匯出 JSON')}</span>
        </button>
      </div>
    </header>
  )
}
