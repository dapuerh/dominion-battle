import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  MousePointerClick,
  Paintbrush,
  RotateCcw,
  Route,
  Save,
} from 'lucide-react'
import {
  COLOR_RING_META,
  REGION_LABELS,
  buildBuildingAdjacencyGraph,
  buildTileLookup,
  findShortestPath,
  hexKey,
} from '../../engine'
import type {
  AxialCoord,
  BuildingType,
  ColorRing,
  HexTileConfig,
  RegionId,
  TerrainType,
} from '../../engine'
import { useConfigStore } from '../../store/useConfigStore'
import { HexMapCanvas } from '../../renderer/HexMapCanvas'

interface MapEditorTabProps {
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}

type EditorTool = 'inspect' | 'brush' | 'path_test'

const TERRAIN_OPTIONS: { id: TerrainType; label: string; color: string }[] = [
  { id: 'plain', label: '平地（可通行）', color: '#496e46' },
  { id: 'water', label: '水域（障礙）', color: '#2c4c5d' },
  { id: 'forest', label: '森林（障礙）', color: '#324d27' },
]

const BUILDING_OPTIONS: { id: BuildingType | 'none'; label: string }[] = [
  { id: 'none', label: '無建築' },
  { id: 'valhalla', label: '英靈殿 (180 HP / +15)' },
  { id: 'club_hall', label: '社團大廳 (150 HP / +3)' },
  { id: 'strategic', label: '戰略部 (120 HP / +7)' },
  { id: 'fortress', label: '磐石館 (120 HP / +2)' },
  { id: 'clocktower', label: '鐘樓 (60 HP / +3)' },
  { id: 'dorm', label: '宿舍 (35 HP / +1)' },
]

const REGION_OPTIONS: RegionId[] = [
  'center',
  'north',
  'northeast',
  'southeast',
  'south',
  'southwest',
  'northwest',
]

export function MapEditorTab({ onNotify }: MapEditorTabProps) {
  const mapTiles = useConfigStore((s) => s.mapTiles)
  const rules = useConfigStore((s) => s.rules)
  const hasSavedDefault = useConfigStore((s) => Boolean(s.savedDefaultMapTiles))
  const updateMapTile = useConfigStore((s) => s.updateMapTile)
  const saveCurrentMapAsDefault = useConfigStore((s) => s.saveCurrentMapAsDefault)
  const loadSavedDefaultMap = useConfigStore((s) => s.loadSavedDefaultMap)
  const resetMapToFactory = useConfigStore((s) => s.resetMapToFactory)

  const [tool, setTool] = useState<EditorTool>('inspect')
  const [brushTerrain, setBrushTerrain] = useState<TerrainType>('plain')
  const [selectedCoord, setSelectedCoord] = useState<AxialCoord | null>({ q: 0, r: 0 })

  // Layer toggles
  const [showAdjacency, setShowAdjacency] = useState(false)
  const [showLabels, setShowLabels] = useState(true)
  const [showCoords, setShowCoords] = useState(false)

  // A* pathfinder test state
  const [pathStart, setPathStart] = useState<AxialCoord | null>(null)
  const [pathEnd, setPathEnd] = useState<AxialCoord | null>(null)

  const tileLookup = useMemo(() => buildTileLookup(mapTiles), [mapTiles])
  const adjacencyGraph = useMemo(() => buildBuildingAdjacencyGraph(mapTiles), [mapTiles])

  const selectedTile = selectedCoord
    ? tileLookup.get(hexKey(selectedCoord.q, selectedCoord.r)) ?? null
    : null

  const pathResult = useMemo(() => {
    if (tool !== 'path_test' || !pathStart || !pathEnd) return null
    return findShortestPath(tileLookup, pathStart, pathEnd, rules.moveSecondsPerHex)
  }, [tool, pathStart, pathEnd, tileLookup, rules.moveSecondsPerHex])

  // Live map integrity stats (tile breakdown + building connectivity check from Valhalla)
  const mapStats = useMemo(() => {
    let plain = 0
    let water = 0
    let forest = 0
    let halls = 0
    let buildings = 0
    let valhallaCoord: AxialCoord | null = null

    for (const t of mapTiles) {
      if (t.terrain === 'plain') plain++
      else if (t.terrain === 'water') water++
      else forest++
      if (t.building) {
        buildings++
        if (t.building.type === 'club_hall') halls++
        if (t.building.type === 'valhalla') valhallaCoord = { q: t.q, r: t.r }
      }
    }

    // Quick connectivity check from Valhalla across building graph
    let unreachableBuildings = 0
    if (valhallaCoord) {
      const startTile = tileLookup.get(hexKey(valhallaCoord.q, valhallaCoord.r))
      if (startTile?.building) {
        const visited = new Set<string>([startTile.building.id])
        const queue = [startTile.building.id]
        while (queue.length > 0) {
          const curr = queue.shift()!
          for (const nb of adjacencyGraph.neighborsById[curr] ?? []) {
            if (!visited.has(nb)) {
              visited.add(nb)
              queue.push(nb)
            }
          }
        }
        unreachableBuildings = Math.max(0, buildings - visited.size)
      }
    }

    return {
      total: mapTiles.length,
      plain,
      water,
      forest,
      buildings,
      halls,
      unreachableBuildings,
    }
  }, [mapTiles, tileLookup, adjacencyGraph])

  const applyTerrainBrush = (tile: HexTileConfig) => {
    updateMapTile(tile.q, tile.r, (prev) => {
      // If painting obstacle onto a tile with a building, keep building only if plain
      if (brushTerrain !== 'plain') {
        return {
          ...prev,
          terrain: brushTerrain,
          obstacleStyle: brushTerrain === 'water' ? 'water_blue' : 'forest_trees',
          building: undefined,
        }
      }
      return {
        ...prev,
        terrain: 'plain',
        obstacleStyle: undefined,
      }
    })
  }

  const handleTileClick = (tile: HexTileConfig) => {
    if (tool === 'inspect') {
      setSelectedCoord({ q: tile.q, r: tile.r })
      return
    }
    if (tool === 'path_test') {
      if (!pathStart || (pathStart && pathEnd)) {
        setPathStart({ q: tile.q, r: tile.r })
        setPathEnd(null)
      } else {
        setPathEnd({ q: tile.q, r: tile.r })
      }
      setSelectedCoord({ q: tile.q, r: tile.r })
    }
  }

  const handleBuildingTypeChange = (nextType: BuildingType | 'none') => {
    if (!selectedTile) return
    updateMapTile(selectedTile.q, selectedTile.r, (prev) => {
      if (nextType === 'none') {
        return { ...prev, building: undefined }
      }
      const defaultName =
        prev.building?.name ||
        `${REGION_LABELS[prev.region]}${rules.buildings[nextType].label}`
      return {
        ...prev,
        terrain: 'plain',
        obstacleStyle: undefined,
        building: {
          id: prev.building?.id ?? `b_${prev.q}_${prev.r}`,
          type: nextType,
          name: defaultName,
          ...(nextType === 'club_hall'
            ? { hallRing: prev.building?.hallRing ?? 'red' }
            : {}),
        },
      }
    })
  }

  const adjacentBuildingNames = useMemo(() => {
    if (!selectedTile?.building) return []
    const ids = adjacencyGraph.neighborsById[selectedTile.building.id] ?? []
    return ids
      .map((id) => adjacencyGraph.buildingTiles[id]?.building?.name)
      .filter((x): x is string => Boolean(x))
  }, [selectedTile, adjacencyGraph])

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Map Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Tool Mode Selector */}
          <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-0.5 text-xs">
            <button
              id="map-tool-inspect"
              type="button"
              onClick={() => setTool('inspect')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium cursor-pointer ${
                tool === 'inspect'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <MousePointerClick className="h-3.5 w-3.5" />
              <span>點選編輯</span>
            </button>
            <button
              id="map-tool-brush"
              type="button"
              onClick={() => setTool('brush')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium cursor-pointer ${
                tool === 'brush'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Paintbrush className="h-3.5 w-3.5" />
              <span>地形筆刷</span>
            </button>
            <button
              id="map-tool-path"
              type="button"
              onClick={() => {
                setTool('path_test')
                setPathStart(null)
                setPathEnd(null)
              }}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium cursor-pointer ${
                tool === 'path_test'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Route className="h-3.5 w-3.5" />
              <span>A* 尋路測試</span>
            </button>
          </div>

          {tool === 'brush' && (
            <div className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px]">
              {TERRAIN_OPTIONS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBrushTerrain(t.id)}
                  className={`flex items-center gap-1.5 rounded px-2 py-0.5 font-medium cursor-pointer ${
                    brushTerrain === t.id
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-[var(--accent-gold)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-xs"
                    style={{ backgroundColor: t.color }}
                  />
                  {t.label.split('（')[0]}
                </button>
              ))}
              <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                （左鍵塗刷／右鍵拖曳平移）
              </span>
            </div>
          )}

          {/* Layer Toggles */}
          <div className="flex items-center gap-3 pl-2 text-xs text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showAdjacency}
                onChange={(e) => setShowAdjacency(e.target.checked)}
                className="accent-[var(--accent-gold)]"
              />
              <span>連地路線</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showLabels}
                onChange={(e) => setShowLabels(e.target.checked)}
                className="accent-[var(--accent-gold)]"
              />
              <span>建築名稱</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showCoords}
                onChange={(e) => setShowCoords(e.target.checked)}
                className="accent-[var(--accent-gold)]"
              />
              <span>座標</span>
            </label>
          </div>
        </div>

        {/* Save / Load / Reset Map Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-save-default-map"
            type="button"
            onClick={() => {
              saveCurrentMapAsDefault()
              onNotify('已將目前地圖存為您的自訂預設地圖', 'ok')
            }}
            className="flex items-center gap-1.5 rounded-md bg-[var(--accent-gold)] px-3 py-1.5 text-xs font-semibold text-[#12100c] hover:bg-[var(--accent-gold-hover)] cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>存為預設地圖</span>
          </button>
          {hasSavedDefault && (
            <button
              type="button"
              onClick={() => {
                loadSavedDefaultMap()
                onNotify('已載入自訂預設地圖', 'ok')
              }}
              className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>載入預設</span>
            </button>
          )}
          <button
            id="btn-reset-factory-map"
            type="button"
            onClick={() => {
              resetMapToFactory()
              onNotify('已還原 DominionMap8K 出廠預設地圖（783 格 / 125 座建築）', 'ok')
            }}
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>還原出廠地圖</span>
          </button>
        </div>
      </div>

      {/* Main Split: Interactive Canvas + Inspector */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12">
        <div className="relative min-h-[380px] lg:col-span-8 xl:col-span-9 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)]">
          <HexMapCanvas
            tiles={mapTiles}
            adjacencyEdges={adjacencyGraph.edges}
            showAdjacencyEdges={showAdjacency}
            showLabels={showLabels}
            showCoords={showCoords}
            showHallRings
            highlightPath={pathResult?.path}
            selectedCoord={selectedCoord}
            paintDragActive={tool === 'brush'}
            onTileClick={handleTileClick}
            onTilePaint={applyTerrainBrush}
          />
        </div>

        {/* Right Inspector Panel */}
        <aside className="flex min-h-0 flex-col overflow-y-auto bg-[var(--bg-surface)] p-4 space-y-5 lg:col-span-4 xl:col-span-3">
          {/* A* Pathfinder Readout when active */}
          {tool === 'path_test' && (
            <section className="rounded-lg border border-[rgba(214,164,75,0.35)] bg-[var(--accent-gold-soft)] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[var(--accent-gold)]">A* 尋路實測面板</h3>
                {(pathStart || pathEnd) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPathStart(null)
                      setPathEnd(null)
                    }}
                    className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    清除
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {!pathStart
                  ? '請在地圖上點選「起點」平地或建築格。'
                  : !pathEnd
                    ? `起點 (${pathStart.q}, ${pathStart.r}) 已選取，請點選「終點」六角格。`
                    : pathResult
                      ? `最短路徑共 ${pathResult.steps} 格平地，行軍耗時 ${pathResult.travelSeconds} 秒。`
                      : '起點與終點之間被水域／森林阻隔，無法抵達！'}
              </p>
              {pathResult && pathResult.steps > 0 && (
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-num">
                  <div className="rounded bg-[var(--bg-canvas)] px-2.5 py-1.5">
                    <div className="text-[10px] text-[var(--text-muted)]">一般羽毛 (-50%)</div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {Math.round(pathResult.travelSeconds * (1 - rules.featherNormalReduction))} 秒
                    </div>
                  </div>
                  <div className="rounded bg-[var(--bg-canvas)] px-2.5 py-1.5">
                    <div className="text-[10px] text-[var(--text-muted)]">獵影羽毛 (-75%)</div>
                    <div className="font-semibold text-[var(--accent-gold)]">
                      {Math.round(pathResult.travelSeconds * (1 - rules.featherHunterReduction))} 秒
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Selected Hex Property Editor */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                六角格屬性編輯
              </h3>
              {selectedTile && (
                <span className="font-num text-xs text-[var(--text-muted)]">
                  q={selectedTile.q}, r={selectedTile.r}
                </span>
              )}
            </div>

            {!selectedTile ? (
              <p className="text-xs text-[var(--text-muted)]">
                請點選地圖上任意六角格檢視或編輯。
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                {/* Terrain */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    地形類型
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TERRAIN_OPTIONS.map((opt) => {
                      const active = selectedTile.terrain === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateMapTile(selectedTile.q, selectedTile.r, (prev) => ({
                              ...prev,
                              terrain: opt.id,
                              obstacleStyle:
                                opt.id === 'plain'
                                  ? undefined
                                  : opt.id === 'water'
                                    ? 'water_blue'
                                    : 'forest_trees',
                              building: opt.id === 'plain' ? prev.building : undefined,
                            }))
                          }
                          className={`rounded border px-2 py-1.5 text-[11px] font-medium cursor-pointer ${
                            active
                              ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.label.split('（')[0]}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Region */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    所屬區域（地貌配色）
                  </label>
                  <select
                    value={selectedTile.region}
                    onChange={(e) =>
                      updateMapTile(selectedTile.q, selectedTile.r, (prev) => ({
                        ...prev,
                        region: e.target.value as RegionId,
                      }))
                    }
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                  >
                    {REGION_OPTIONS.map((reg) => (
                      <option key={reg} value={reg}>
                        {REGION_LABELS[reg]}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Building Type */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    建築類型
                  </label>
                  <select
                    id="map-inspector-building-type"
                    value={selectedTile.building?.type ?? 'none'}
                    onChange={(e) =>
                      handleBuildingTypeChange(e.target.value as BuildingType | 'none')
                    }
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                  >
                    {BUILDING_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Building Name & Hall Ring */}
                {selectedTile.building && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        建築名稱
                      </label>
                      <input
                        id="map-inspector-building-name"
                        type="text"
                        value={selectedTile.building.name}
                        onChange={(e) =>
                          updateMapTile(selectedTile.q, selectedTile.r, (prev) =>
                            prev.building
                              ? {
                                  ...prev,
                                  building: { ...prev.building, name: e.target.value },
                                }
                              : prev,
                          )
                        }
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-gold)] focus:outline-none"
                      />
                    </div>

                    {selectedTile.building.type === 'club_hall' && (
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          所屬匹配色圈
                        </label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['red', 'lightblue', 'mint', 'yellow'] as ColorRing[]).map((ring) => {
                            const m = COLOR_RING_META[ring]
                            const active = selectedTile.building?.hallRing === ring
                            return (
                              <button
                                key={ring}
                                type="button"
                                onClick={() =>
                                  updateMapTile(selectedTile.q, selectedTile.r, (prev) =>
                                    prev.building
                                      ? {
                                          ...prev,
                                          building: { ...prev.building, hallRing: ring },
                                        }
                                      : prev,
                                  )
                                }
                                className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] cursor-pointer ${
                                  active
                                    ? 'border-[var(--accent-gold)] bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                                }`}
                              >
                                <span
                                  className="h-2.5 w-2.5 rounded-full"
                                  style={{ backgroundColor: m.color }}
                                />
                                {m.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Connected Adjacent Buildings */}
                    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-1.5">
                        連地相鄰建築（{adjacentBuildingNames.length} 座）
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {adjacentBuildingNames.length === 0 ? (
                          <span className="text-[11px] text-[var(--status-warn)]">
                            無連通相鄰建築
                          </span>
                        ) : (
                          adjacentBuildingNames.map((n) => (
                            <span
                              key={n}
                              className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                            >
                              {n}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>

          {/* Live Map Topology & Integrity Stats */}
          <section className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4 text-xs">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              全圖拓樸檢測
            </h3>
            <div className="grid grid-cols-2 gap-2 font-num text-[11px]">
              <div className="rounded bg-[var(--bg-canvas)] px-2.5 py-2">
                <div className="text-[var(--text-muted)]">總六角格</div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {mapStats.total}
                </div>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] px-2.5 py-2">
                <div className="text-[var(--text-muted)]">建築 / 大廳</div>
                <div className="text-sm font-bold text-[var(--accent-gold)]">
                  {mapStats.buildings} / {mapStats.halls}
                </div>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] px-2.5 py-1.5 col-span-2 flex justify-between text-[var(--text-secondary)]">
                <span>平地 {mapStats.plain}</span>
                <span>水域 {mapStats.water}</span>
                <span>森林 {mapStats.forest}</span>
              </div>
            </div>

            {mapStats.unreachableBuildings === 0 && mapStats.halls === 20 ? (
              <div className="flex items-center gap-2 rounded-md border border-[rgba(88,169,116,0.35)] bg-[rgba(88,169,116,0.1)] px-3 py-2 text-[11px] text-[var(--status-ok)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>全圖 100% 連通，20 座社團大廳齊備</span>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-md border border-[rgba(216,155,60,0.4)] bg-[rgba(216,155,60,0.12)] px-3 py-2 text-[11px] text-[var(--status-warn)]">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  {mapStats.unreachableBuildings > 0 && (
                    <div>警告：有 {mapStats.unreachableBuildings} 座建築與英靈殿斷開連通！</div>
                  )}
                  {mapStats.halls !== 20 && (
                    <div>注意：社團大廳目前為 {mapStats.halls} 座（標準賽制需 20 座）。</div>
                  )}
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
