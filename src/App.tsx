import { useCallback, useEffect, useRef, useState } from 'react'
import { Compass, Map as MapIcon, SlidersHorizontal, Users } from 'lucide-react'
import { parseMultiClubCsv } from './engine'
import type { AdminTab } from './engine'
import { useConfigStore } from './store/useConfigStore'
import { readFileAsText } from './utils/io'
import { useT } from './utils/useT'
import { TopNavBar } from './components/layout/TopNavBar'
import { ClubEditorTab } from './components/admin/ClubEditorTab'
import { MatchmakingTab } from './components/admin/MatchmakingTab'
import { MapEditorTab } from './components/admin/MapEditorTab'
import { RulesConfigTab } from './components/admin/RulesConfigTab'
import { HomeScreen } from './components/game/HomeScreen'
import { GameSetupWizard } from './components/game/GameSetupWizard'
import { BattleArena } from './components/game/BattleArena'
import { JsonPresetModal, ParamFileErrorModal } from './components/common/JsonPresetModal'
import { CsvPresetModal } from './components/common/CsvPresetModal'

const ADMIN_TABS: {
  id: AdminTab
  label: string
  icon: typeof Users
}[] = [
  { id: 'clubs', label: '20 社團與戰力編輯', icon: Users },
  { id: 'matchmaking', label: '匹配落位預覽', icon: Compass },
  { id: 'map', label: '六角格地圖編輯', icon: MapIcon },
  { id: 'rules', label: '全域規則參數', icon: SlidersHorizontal },
]

export default function App() {
  const { t } = useT()
  const appMode = useConfigStore((s) => s.appMode)
  const adminTab = useConfigStore((s) => s.adminTab)
  const setAdminTab = useConfigStore((s) => s.setAdminTab)
  const batchImportClubsCsv = useConfigStore((s) => s.batchImportClubsCsv)
  const csvFileInputRef = useRef<HTMLInputElement>(null)

  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null)
  const [jsonModalOpen, setJsonModalOpen] = useState(false)
  const [csvModalOpen, setCsvModalOpen] = useState(false)
  const [paramErrorFile, setParamErrorFile] = useState<{ open: boolean; filename?: string }>({
    open: false,
  })

  useEffect(() => {
    document.title = t('權柄之戰 模擬器')
  }, [t])

  const notify = useCallback((msg: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ msg, tone })
  }, [])

  const openJsonPresets = useCallback(() => {
    setJsonModalOpen(true)
  }, [])

  const openCsvImport = useCallback(() => {
    setCsvModalOpen(true)
  }, [])

  const showParamFileError = useCallback((filename?: string) => {
    setParamErrorFile({ open: true, filename })
  }, [])

  const handleGlobalCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await readFileAsText(file)
      if (!text.trim()) {
        showParamFileError(file.name)
        return
      }
      const parsed = parseMultiClubCsv(text)
      if (parsed.clubsByName.size === 0) {
        showParamFileError(file.name)
        return
      }
      const res = batchImportClubsCsv(parsed.clubsByName, 'replace')
      const overflowNote =
        parsed.ignoredOverflowCount > 0
          ? `（已無視超過 40 人上限共 ${parsed.ignoredOverflowCount} 筆）`
          : ''
      notify(
        `${t('成功匯入 CSV：')}${file.name}（${t('更新')} ${res.updatedClubs} ${t('組社團、共')} ${res.totalMembers} ${t('人')}）${t(overflowNote)}`,
        'ok',
      )
    } catch {
      showParamFileError(file.name)
    }
  }

  const handlePresetLoaded = useCallback(
    (filename: string) => {
      notify(`${t('成功讀取對局參數檔：')}${filename}`, 'ok')
    },
    [notify, t],
  )

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const globalOverlays = (
    <>
      <input
        ref={csvFileInputRef}
        id="global-csv-file-input"
        type="file"
        accept=".csv,text/csv,.txt"
        className="hidden"
        onChange={handleGlobalCsvFileChange}
      />
      <JsonPresetModal
        open={jsonModalOpen}
        onClose={() => setJsonModalOpen(false)}
        onLoaded={handlePresetLoaded}
        onInvalidFile={showParamFileError}
      />
      <CsvPresetModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        onLoaded={(msg) => notify(msg, 'ok')}
        onInvalidFile={showParamFileError}
      />
      <ParamFileErrorModal
        open={paramErrorFile.open}
        filename={paramErrorFile.filename}
        onClose={() => setParamErrorFile({ open: false })}
      />
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-xl ${
            toast.tone === 'error'
              ? 'border-[rgba(217,91,83,0.5)] bg-[#281717] text-[#f3a39e]'
              : 'border-[rgba(214,164,75,0.4)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
          }`}
        >
          {t(toast.msg)}
        </div>
      )}
    </>
  )

  const [portraitCompactMode, setPortraitCompactMode] = useState(false)

  // Dedicated full-screen Home Screen & Setup Wizard
  if (appMode === 'home') {
    return (
      <>
        <HomeScreen onOpenJsonPresets={openJsonPresets} onImportCsv={openCsvImport} />
        {globalOverlays}
      </>
    )
  }
  if (appMode === 'setup') {
    return (
      <>
        <GameSetupWizard onOpenJsonPresets={openJsonPresets} onImportCsv={openCsvImport} />
        {globalOverlays}
      </>
    )
  }

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {!(appMode !== 'admin' && portraitCompactMode) && (
        <TopNavBar
          onNotify={notify}
          onOpenJsonPresets={openJsonPresets}
          onImportCsv={openCsvImport}
          onInvalidParamFile={showParamFileError}
        />
      )}

      {appMode === 'admin' ? (
        <div className="flex flex-1 min-h-0 flex-col">
          <div
            role="tablist"
            aria-label={t('後台編輯器分頁')}
            className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5"
          >
            {ADMIN_TABS.map((tab) => {
              const Icon = tab.icon
              const active = adminTab === tab.id
              return (
                <button
                  key={tab.id}
                  id={`admin-tab-${tab.id}`}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setAdminTab(tab.id)}
                  className={`relative flex items-center gap-2 px-4 py-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'text-[var(--accent-gold)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t(tab.label)}</span>
                  {active && (
                    <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-[var(--accent-gold)]" />
                  )}
                </button>
              )
            })}
          </div>

          <main className="flex-1 min-h-0 overflow-hidden">
            {adminTab === 'clubs' && <ClubEditorTab onNotify={notify} />}
            {adminTab === 'matchmaking' && <MatchmakingTab onNotify={notify} />}
            {adminTab === 'map' && <MapEditorTab onNotify={notify} />}
            {adminTab === 'rules' && <RulesConfigTab onNotify={notify} />}
          </main>
        </div>
      ) : (
        <main className="flex-1 min-h-0 overflow-hidden">
          <BattleArena
            mode="spectate"
            onNotify={notify}
            onPortraitCompactChange={setPortraitCompactMode}
          />
        </main>
      )}

      {globalOverlays}
    </div>
  )
}
