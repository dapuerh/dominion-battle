import { useMemo } from 'react'
import { FileSpreadsheet, FolderOpen, Globe, Hexagon, Play, Settings2, Shield, Swords, Users } from 'lucide-react'
import { useConfigStore } from '../../store/useConfigStore'
import { HexMapCanvas } from '../../renderer/HexMapCanvas'
import { useT } from '../../utils/useT'

interface HomeScreenProps {
  onOpenCsvPresets: () => void
  onImportCsvFile: () => void
}

export function HomeScreen({ onOpenCsvPresets, onImportCsvFile }: HomeScreenProps) {
  const { t, language } = useT()
  const clubs = useConfigStore((s) => s.clubs)
  const mapTiles = useConfigStore((s) => s.mapTiles)
  const rules = useConfigStore((s) => s.rules)
  const setLanguage = useConfigStore((s) => s.setLanguage)
  const setAppMode = useConfigStore((s) => s.setAppMode)

  const totalMembers = useMemo(
    () => clubs.reduce((s, c) => s + c.members.length, 0),
    [clubs],
  )
  const totalBuildings = useMemo(
    () => mapTiles.filter((tile) => Boolean(tile.building)).length,
    [mapTiles],
  )

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#0e1115] text-[var(--text-primary)]">
      {/* Subtle Live Hex Map Backdrop */}
      <div className="pointer-events-none absolute inset-0 opacity-35">
        <HexMapCanvas tiles={mapTiles} showLabels={false} showHallRings />
      </div>
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at center, rgba(16, 18, 21, 0.58) 0%, rgba(12, 14, 18, 0.94) 72%)',
        }}
      />

      {/* Top Bar: Language Toggle */}
      <header className="relative z-10 flex items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
          <Hexagon className="h-4 w-4 text-[var(--accent-gold)]" />
          <span className="font-semibold tracking-wide text-[var(--text-primary)]">
            {t('權柄之戰 模擬器')}
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/90 p-1 backdrop-blur-xs">
          <Globe className="ml-1.5 mr-1 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            id="btn-lang-tw"
            type="button"
            onClick={() => setLanguage('zh-TW')}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              language === 'zh-TW'
                ? 'bg-[var(--accent-gold)] text-[#12100c] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            繁體中文
          </button>
          <button
            id="btn-lang-cn"
            type="button"
            onClick={() => setLanguage('zh-CN')}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              language === 'zh-CN'
                ? 'bg-[var(--accent-gold)] text-[#12100c] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            简体中文
          </button>
        </div>
      </header>

      {/* Center Hero Panel */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="w-full max-w-xl rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)]/90 px-8 py-10 shadow-2xl backdrop-blur-md">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] border border-[rgba(214,164,75,0.3)]">
            <Hexagon className="h-8 w-8" strokeWidth={2} />
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            {t('權柄之戰 模擬器')}
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            {t('20 組社團・最高 800 人即時領地攻防與外交結盟模擬系統')}
          </p>

          {/* Primary & Secondary CTAs */}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <button
              id="btn-start-game"
              type="button"
              onClick={() => setAppMode('setup')}
              className="flex items-center justify-center gap-2 rounded-lg bg-[var(--accent-gold)] px-8 py-3 text-sm font-bold text-[#12100c] hover:bg-[var(--accent-gold-hover)] transition-colors cursor-pointer shadow-lg"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>{t('開始模擬')}</span>
            </button>

            <button
              id="btn-open-admin"
              type="button"
              onClick={() => setAppMode('admin')}
              className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-elevated)] px-6 py-3 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <Settings2 className="h-4 w-4 text-[var(--text-secondary)]" />
              <span>{t('後台編輯器')}</span>
            </button>

            <button
              id="btn-home-csv-presets"
              type="button"
              onClick={onOpenCsvPresets}
              className="flex items-center justify-center gap-2 rounded-lg border border-[rgba(214,164,75,0.4)] bg-[var(--accent-gold-soft)] px-5 py-3 text-sm font-semibold text-[var(--accent-gold)] hover:bg-[rgba(214,164,75,0.22)] transition-colors cursor-pointer"
            >
              <FolderOpen className="h-4 w-4" />
              <span>{t('CSV 參數庫')}</span>
            </button>

            <button
              id="btn-home-import-csv"
              type="button"
              onClick={onImportCsvFile}
              className="flex items-center justify-center gap-2 rounded-lg border border-[rgba(88,169,116,0.45)] bg-[rgba(88,169,116,0.14)] px-5 py-3 text-sm font-semibold text-[#8ee6a8] hover:bg-[rgba(88,169,116,0.24)] transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>{t('匯入 CSV')}</span>
            </button>
          </div>

          {/* Concise Live Config Summary */}
          <div className="mt-8 grid grid-cols-3 gap-3 border-t border-[var(--border-subtle)] pt-6 text-xs">
            <div className="flex flex-col items-center gap-1">
              <Users className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-num font-bold text-[var(--text-primary)]">
                20 / {totalMembers}
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {t('參戰社團／成員')}
              </span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <Shield className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-num font-bold text-[var(--text-primary)]">
                {totalBuildings}
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {t('戰略建築據點')}
              </span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <Swords className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-num font-bold text-[var(--text-primary)]">
                {t('優先英靈殿')}
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Seed {rules.rngSeed}
              </span>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
