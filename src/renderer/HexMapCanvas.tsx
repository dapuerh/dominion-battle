import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LocateFixed, Minus, Plus } from 'lucide-react'
import {
  COLOR_RING_META,
  axialToPixel,
  hexCorners,
  hexKey,
  pixelToAxial,
} from '../engine'
import type {
  AxialCoord,
  BattleRenderSnapshot,
  BuildingEdge,
  HallAssignment,
  HexTileConfig,
} from '../engine'
import { drawBuildingIcon, drawTerrainDetail, getTileFillStyle } from './themes'
import { formatClubPowerYi } from '../utils/io'
import { useT } from '../utils/useT'

export interface DistanceLinkOverlay {
  from: AxialCoord
  to: AxialCoord
  color: string
  label?: string
  dashed?: boolean
}

export interface HexMapCanvasProps {
  tiles: readonly HexTileConfig[]
  adjacencyEdges?: readonly BuildingEdge[]
  showAdjacencyEdges?: boolean
  showLabels?: boolean
  showCoords?: boolean
  highlightPath?: readonly AxialCoord[]
  hallAssignments?: Record<string, HallAssignment>
  showHallRings?: boolean
  distanceLinks?: readonly DistanceLinkOverlay[]
  buildingOwnerColors?: Record<string, string>
  /** Live battle render snapshot for Stage 3 Spectate & Player Control modes */
  battleSnapshot?: BattleRenderSnapshot | null
  selectedCoord?: AxialCoord | null
  focusCoord?: { q: number; r: number; nonce: number } | null
  paintDragActive?: boolean
  onTileClick?: (tile: HexTileConfig) => void
  onTilePaint?: (tile: HexTileConfig) => void
  onHoverChange?: (tile: HexTileConfig | null) => void
  /** Notifies parent while user is touching/dragging/pinching the map so side scrollbars can lock */
  onTouchInteractChange?: (active: boolean) => void
  className?: string
}

const HEX_SIZE = 28
const ASPECT_Y = 0.92

function hashJitter(id: string): { ox: number; oy: number } {
  let h = 0
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0
  }
  const a = ((h & 0xff) / 255 - 0.5) * 9
  const b = (((h >> 8) & 0xff) / 255 - 0.5) * 9
  return { ox: a, oy: b }
}

export function HexMapCanvas({
  tiles,
  adjacencyEdges,
  showAdjacencyEdges = false,
  showLabels = true,
  showCoords = false,
  highlightPath,
  hallAssignments,
  showHallRings = false,
  distanceLinks,
  buildingOwnerColors,
  battleSnapshot,
  selectedCoord,
  focusCoord,
  paintDragActive = false,
  onTileClick,
  onTilePaint,
  onHoverChange,
  onTouchInteractChange,
  className = '',
}: HexMapCanvasProps) {
  const { t } = useT()
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const [viewport, setViewport] = useState({ width: 800, height: 600 })
  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 0.72 })
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)

  const dragRef = useRef<{
    active: boolean
    mode: 'pan' | 'paint'
    startX: number
    startY: number
    camX: number
    camY: number
    moved: boolean
    lastPaintedKey: string | null
  }>({
    active: false,
    mode: 'pan',
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
    moved: false,
    lastPaintedKey: null,
  })

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{
    active: boolean
    startDist: number
    startMidX: number
    startMidY: number
    startZoom: number
    startCamX: number
    startCamY: number
  } | null>(null)

  useEffect(() => {
    return () => {
      onTouchInteractChange?.(false)
    }
  }, [onTouchInteractChange])

  const tileLookup = useMemo(() => {
    const map = new Map<string, HexTileConfig>()
    for (const t of tiles) {
      map.set(hexKey(t.q, t.r), t)
    }
    return map
  }, [tiles])

  const worldBounds = useMemo(() => {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const t of tiles) {
      const p = axialToPixel(t.q, t.r, HEX_SIZE, ASPECT_Y)
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    if (!Number.isFinite(minX)) {
      return { cx: 0, cy: 0, w: 1200, h: 1000 }
    }
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      w: maxX - minX + HEX_SIZE * 5,
      h: maxY - minY + HEX_SIZE * 5,
    }
  }, [tiles])

  const fitToView = useCallback(
    (w = viewport.width, h = viewport.height) => {
      if (w <= 0 || h <= 0) return
      const zoomX = w / worldBounds.w
      const zoomY = h / worldBounds.h
      const zoom = Math.min(1.4, Math.max(0.32, Math.min(zoomX, zoomY) * 0.94))
      setCamera({ x: worldBounds.cx, y: worldBounds.cy, zoom })
    },
    [viewport.width, viewport.height, worldBounds],
  )

  const initializedRef = useRef(false)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      const w = Math.max(100, Math.floor(rect.width))
      const h = Math.max(100, Math.floor(rect.height))
      setViewport({ width: w, height: h })
      if (!initializedRef.current) {
        initializedRef.current = true
        const zoom = Math.min(
          1.4,
          Math.max(0.32, Math.min(w / worldBounds.w, h / worldBounds.h) * 0.94),
        )
        setCamera({ x: worldBounds.cx, y: worldBounds.cy, zoom })
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [worldBounds])

  useEffect(() => {
    if (!focusCoord) return
    const pt = axialToPixel(focusCoord.q, focusCoord.r, HEX_SIZE, ASPECT_Y)
    setCamera((c) => ({
      x: pt.x,
      y: pt.y,
      zoom: Math.max(c.zoom, 0.95),
    }))
  }, [focusCoord])

  const clientToTile = useCallback(
    (clientX: number, clientY: number): HexTileConfig | null => {
      const canvas = canvasRef.current
      if (!canvas) return null
      const rect = canvas.getBoundingClientRect()
      const sx = clientX - rect.left
      const sy = clientY - rect.top
      const wx = (sx - viewport.width / 2) / camera.zoom + camera.x
      const wy = (sy - viewport.height / 2) / camera.zoom + camera.y
      const axial = pixelToAxial(wx, wy, HEX_SIZE, ASPECT_Y)
      return tileLookup.get(hexKey(axial.q, axial.r)) ?? null
    },
    [camera, viewport.width, viewport.height, tileLookup],
  )

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      e.preventDefault()
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top

      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14
      setCamera((prev) => {
        const nextZoom = Math.min(2.8, Math.max(0.28, prev.zoom * factor))
        const wx = (sx - viewport.width / 2) / prev.zoom + prev.x
        const wy = (sy - viewport.height / 2) / prev.zoom + prev.y
        const nextX = wx - (sx - viewport.width / 2) / nextZoom
        const nextY = wy - (sy - viewport.height / 2) / nextZoom
        return { x: nextX, y: nextY, zoom: nextZoom }
      })
    },
    [viewport.width, viewport.height],
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    onTouchInteractChange?.(true)

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values())
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
      const midX = (pts[0].x + pts[1].x) / 2
      const midY = (pts[0].y + pts[1].y) / 2
      pinchRef.current = {
        active: true,
        startDist: dist,
        startMidX: midX,
        startMidY: midY,
        startZoom: camera.zoom,
        startCamX: camera.x,
        startCamY: camera.y,
      }
      dragRef.current.active = false
      dragRef.current.moved = true
      return
    }

    if (activePointersRef.current.size > 2) return

    const isPanButton =
      e.pointerType === 'touch' || e.button === 1 || e.button === 2 || !paintDragActive
    dragRef.current = {
      active: true,
      mode: isPanButton ? 'pan' : 'paint',
      startX: e.clientX,
      startY: e.clientY,
      camX: camera.x,
      camY: camera.y,
      moved: false,
      lastPaintedKey: null,
    }
    if (!isPanButton && onTilePaint) {
      const tile = clientToTile(e.clientX, e.clientY)
      if (tile) {
        dragRef.current.lastPaintedKey = hexKey(tile.q, tile.r)
        onTilePaint(tile)
      }
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    // Two-finger pinch-to-zoom & pan on touchscreens
    if (activePointersRef.current.size >= 2 && pinchRef.current?.active) {
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const pts = Array.from(activePointersRef.current.values())
      const curDist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
      const curMidX = (pts[0].x + pts[1].x) / 2
      const curMidY = (pts[0].y + pts[1].y) / 2

      const p = pinchRef.current
      const nextZoom = Math.min(2.8, Math.max(0.28, p.startZoom * (curDist / p.startDist)))
      const startSx = p.startMidX - rect.left
      const startSy = p.startMidY - rect.top
      const curSx = curMidX - rect.left
      const curSy = curMidY - rect.top

      const worldX = (startSx - viewport.width / 2) / p.startZoom + p.startCamX
      const worldY = (startSy - viewport.height / 2) / p.startZoom + p.startCamY
      const nextX = worldX - (curSx - viewport.width / 2) / nextZoom
      const nextY = worldY - (curSy - viewport.height / 2) / nextZoom

      setCamera({ x: nextX, y: nextY, zoom: nextZoom })
      return
    }

    if (e.pointerType !== 'touch') {
      const tile = clientToTile(e.clientX, e.clientY)
      const nextKey = tile ? hexKey(tile.q, tile.r) : null
      if (nextKey !== hoveredKey) {
        setHoveredKey(nextKey)
        onHoverChange?.(tile)
      }
    }

    if (!dragRef.current.active) return

    if (dragRef.current.mode === 'paint') {
      const tile = clientToTile(e.clientX, e.clientY)
      if (tile && onTilePaint) {
        const k = hexKey(tile.q, tile.r)
        if (k !== dragRef.current.lastPaintedKey) {
          dragRef.current.lastPaintedKey = k
          onTilePaint(tile)
        }
      }
      return
    }

    const dx = e.clientX - dragRef.current.startX
    const dy = e.clientY - dragRef.current.startY
    if (Math.hypot(dx, dy) > 4) {
      dragRef.current.moved = true
    }
    setCamera((prev) => ({
      ...prev,
      x: dragRef.current.camX - dx / prev.zoom,
      y: dragRef.current.camY - dy / prev.zoom,
    }))
  }

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    activePointersRef.current.delete(e.pointerId)

    if (pinchRef.current?.active) {
      if (activePointersRef.current.size < 2) {
        pinchRef.current = null
        if (activePointersRef.current.size === 1) {
          const remaining = Array.from(activePointersRef.current.values())[0]
          dragRef.current = {
            active: true,
            mode: 'pan',
            startX: remaining.x,
            startY: remaining.y,
            camX: camera.x,
            camY: camera.y,
            moved: true,
            lastPaintedKey: null,
          }
        }
      }
    } else if (
      !cancelled &&
      dragRef.current.active &&
      dragRef.current.mode === 'pan' &&
      !dragRef.current.moved
    ) {
      const tile = clientToTile(e.clientX, e.clientY)
      if (tile) {
        onTileClick?.(tile)
      }
    }

    if (activePointersRef.current.size === 0) {
      dragRef.current.active = false
      pinchRef.current = null
      onTouchInteractChange?.(false)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishPointer(e, false)
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishPointer(e, true)
  }

  // Main Canvas 2D Paint Routine
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.floor(viewport.width * dpr)
    canvas.height = Math.floor(viewport.height * dpr)

    ctx.save()
    ctx.scale(dpr, dpr)

    ctx.fillStyle = '#0e1115'
    ctx.fillRect(0, 0, viewport.width, viewport.height)

    ctx.translate(viewport.width / 2, viewport.height / 2)
    ctx.scale(camera.zoom, camera.zoom)
    ctx.translate(-camera.x, -camera.y)

    const pad = HEX_SIZE * 4
    const viewMinX = camera.x - viewport.width / (2 * camera.zoom) - pad
    const viewMaxX = camera.x + viewport.width / (2 * camera.zoom) + pad
    const viewMinY = camera.y - viewport.height / (2 * camera.zoom) - pad
    const viewMaxY = camera.y + viewport.height / (2 * camera.zoom) + pad

    const visibleTiles: { tile: HexTileConfig; x: number; y: number }[] = []

    // Pass 1: Hex terrain + territory ownership tint
    for (const tile of tiles) {
      const pt = axialToPixel(tile.q, tile.r, HEX_SIZE, ASPECT_Y)
      if (pt.x < viewMinX || pt.x > viewMaxX || pt.y < viewMinY || pt.y > viewMaxY) {
        continue
      }
      visibleTiles.push({ tile, x: pt.x, y: pt.y })

      const corners = hexCorners(pt.x, pt.y, HEX_SIZE - 0.6, ASPECT_Y)
      const { fill, stroke } = getTileFillStyle(tile)

      ctx.beginPath()
      ctx.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i < 6; i++) ctx.lineTo(corners[i].x, corners[i].y)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()

      // Live territory coloring: captured buildings, connecting road plains, and Valhalla's 6 outer plains!
      const tileOwnerColor = battleSnapshot?.tileOwnerColors[hexKey(tile.q, tile.r)]
      if (tileOwnerColor) {
        ctx.save()
        ctx.globalAlpha = tile.building ? 0.62 : 0.72
        ctx.fillStyle = tileOwnerColor
        ctx.fill()
        ctx.restore()
      }

      ctx.strokeStyle = tileOwnerColor ? 'rgba(14, 17, 21, 0.72)' : stroke
      ctx.lineWidth = tileOwnerColor ? 1.5 : 1.15
      ctx.stroke()

      if (camera.zoom >= 0.4) {
        drawTerrainDetail(ctx, tile, pt.x, pt.y, HEX_SIZE)
      }
    }

    // Pass 2: Optional Building Adjacency Road Links
    if (showAdjacencyEdges && adjacencyEdges) {
      ctx.save()
      ctx.strokeStyle = 'rgba(236, 232, 223, 0.22)'
      ctx.lineWidth = Math.max(1.2, 1.5 / Math.sqrt(camera.zoom))
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      for (const edge of adjacencyEdges) {
        const a = axialToPixel(edge.fromCoord.q, edge.fromCoord.r, HEX_SIZE, ASPECT_Y)
        const b = axialToPixel(edge.toCoord.q, edge.toCoord.r, HEX_SIZE, ASPECT_Y)
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
      }
      ctx.stroke()
      ctx.restore()
    }

    // Pass 3: Optional A* Path Highlight
    if (highlightPath && highlightPath.length > 0) {
      ctx.save()
      for (let i = 0; i < highlightPath.length; i++) {
        const c = highlightPath[i]
        const pt = axialToPixel(c.q, c.r, HEX_SIZE, ASPECT_Y)
        const corners = hexCorners(pt.x, pt.y, HEX_SIZE - 1.5, ASPECT_Y)
        ctx.beginPath()
        ctx.moveTo(corners[0].x, corners[0].y)
        for (let j = 1; j < 6; j++) ctx.lineTo(corners[j].x, corners[j].y)
        ctx.closePath()
        ctx.fillStyle =
          i === 0
            ? 'rgba(88, 169, 116, 0.38)'
            : i === highlightPath.length - 1
              ? 'rgba(229, 174, 77, 0.42)'
              : 'rgba(229, 174, 77, 0.22)'
        ctx.fill()
      }
      ctx.strokeStyle = '#f2c35b'
      ctx.lineWidth = Math.max(3, 3.2 / Math.sqrt(camera.zoom))
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      highlightPath.forEach((c, i) => {
        const pt = axialToPixel(c.q, c.r, HEX_SIZE, ASPECT_Y)
        if (i === 0) ctx.moveTo(pt.x, pt.y)
        else ctx.lineTo(pt.x, pt.y)
      })
      ctx.stroke()
      ctx.restore()
    }

    // Pass 4: Optional Matchmaking Distance Links
    if (distanceLinks && distanceLinks.length > 0) {
      ctx.save()
      for (const link of distanceLinks) {
        const a = axialToPixel(link.from.q, link.from.r, HEX_SIZE, ASPECT_Y)
        const b = axialToPixel(link.to.q, link.to.r, HEX_SIZE, ASPECT_Y)
        ctx.strokeStyle = link.color
        ctx.lineWidth = Math.max(2.6, 2.8 / Math.sqrt(camera.zoom))
        ctx.setLineDash(link.dashed ? [8, 6] : [])
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()

        if (link.label) {
          const localizedLinkLabel = t(link.label)
          const mx = (a.x + b.x) / 2
          const my = (a.y + b.y) / 2
          ctx.setLineDash([])
          ctx.font = '700 12px "JetBrains Mono", monospace'
          const tw = ctx.measureText(localizedLinkLabel).width
          ctx.fillStyle = 'rgba(16, 18, 21, 0.9)'
          ctx.fillRect(mx - tw / 2 - 6, my - 10, tw + 12, 20)
          ctx.strokeStyle = link.color
          ctx.lineWidth = 1.2
          ctx.strokeRect(mx - tw / 2 - 6, my - 10, tw + 12, 20)
          ctx.fillStyle = '#ece8df'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(localizedLinkLabel, mx, my)
        }
      }
      ctx.restore()
    }

    // Pass 5: Buildings, Reachable Target Rings, Combat FX, Garrison Badges & HP Bars
    const pulse = battleSnapshot ? (Math.sin(battleSnapshot.elapsedSeconds * 5) + 1) * 0.5 : 0
    for (const { tile, x, y } of visibleTiles) {
      if (!tile.building) continue
      const b = tile.building
      const assigned = hallAssignments?.[b.id]
      const bVis = battleSnapshot?.buildings[b.id]
      const ownerColor = bVis?.ownerColor ?? buildingOwnerColors?.[b.id]

      // Reachable move target highlight in Player Control mode
      if (battleSnapshot?.controlledReachableTargets.has(b.id)) {
        ctx.save()
        ctx.strokeStyle = '#6fe29c'
        ctx.lineWidth = 2.6
        ctx.setLineDash([5, 4])
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * (0.9 + pulse * 0.08), 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // 4-Color Ring Halo for Club Halls
      if (showHallRings && b.type === 'club_hall' && b.hallRing) {
        const ringColor = COLOR_RING_META[b.hallRing].color
        ctx.save()
        ctx.strokeStyle = ringColor
        ctx.lineWidth = 3.0
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 0.92, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = `${ringColor}22`
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 0.88, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Club Hall pre-10:00 protection shield ring
      if (bVis?.isProtectedHall) {
        ctx.save()
        ctx.strokeStyle = 'rgba(130, 210, 240, 0.55)'
        ctx.lineWidth = 2.0
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 0.82, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // Capture shockwave animation
      if (bVis && bVis.flashKind === 'capture' && bVis.flashAge >= 0 && bVis.flashAge < 1.8) {
        const k = bVis.flashAge / 1.8
        ctx.save()
        ctx.strokeStyle = bVis.ownerColor ?? '#f6d57a'
        ctx.globalAlpha = Math.max(0, 1 - k)
        ctx.lineWidth = 3.5 * (1 - k * 0.6)
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * (0.7 + k * 1.1), 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // Emergency pulsing red alarm ring when our own Club Hall is under enemy attack!
      if (bVis?.isFocusHallUnderAttack) {
        ctx.save()
        ctx.strokeStyle = '#ff3b30'
        ctx.lineWidth = 3.6
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * (1.06 + pulse * 0.28), 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = `rgba(255, 59, 48, ${0.14 + pulse * 0.16})`
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 1.05, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Active PvP clash ring
      if (bVis?.hasActivePvp) {
        ctx.save()
        ctx.strokeStyle = '#ff6454'
        ctx.lineWidth = 2.8
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * (0.78 + pulse * 0.16), 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      } else if (bVis?.hasActiveSiege) {
        ctx.save()
        ctx.strokeStyle = '#f2b84b'
        ctx.lineWidth = 2.4
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * (0.76 + pulse * 0.12), 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // Subtle contrast backing disc behind captured buildings so club-colored icon stays crisp over club-colored hex
      if (battleSnapshot && ownerColor) {
        ctx.save()
        ctx.fillStyle = 'rgba(12, 15, 19, 0.58)'
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 0.56, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      const resolvedBuildingColor = battleSnapshot
        ? ownerColor ?? '#F4F6F8' // Uncaptured buildings render crisp white; captured render club color
        : assigned?.clubColor ?? ownerColor ?? undefined

      drawBuildingIcon(
        ctx,
        b.type,
        x,
        y,
        HEX_SIZE,
        resolvedBuildingColor,
      )

      // Garrison unit counter badge inside building
      if (bVis && bVis.occupantCount > 0) {
        const primaryColor = bVis.clubOccupants[0]?.color ?? '#ffffff'
        const contested = bVis.clubOccupants.length >= 2
        const badgeX = x + HEX_SIZE * 0.52
        const badgeY = y - HEX_SIZE * 0.44
        ctx.save()
        ctx.beginPath()
        ctx.arc(badgeX, badgeY, 9.5, 0, Math.PI * 2)
        ctx.fillStyle = contested ? '#b82e25' : 'rgba(15, 18, 22, 0.92)'
        ctx.fill()
        ctx.strokeStyle = contested ? '#ffd26a' : primaryColor
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.font = '700 9.5px "JetBrains Mono", monospace'
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(bVis.occupantCount), badgeX, badgeY + 0.5)
        ctx.restore()
      }

      // Club Hall Top Info: [本社團]/[盟友]/[中立]/[敵對] + Club Name & Total Base Power (in 億)
      const hasHallClubBanner = Boolean(
        battleSnapshot && b.type === 'club_hall' && bVis?.hallClubName,
      )
      const hasHallRelationTag = Boolean(
        battleSnapshot && b.type === 'club_hall' && bVis?.hallRelationToFocus,
      )
      const hallBannerBaseBottom = y - HEX_SIZE * 1.24
      if (hasHallClubBanner && bVis?.hallClubName) {
        const clubNameText = t(bVis.hallClubName)
        const powerText = t(formatClubPowerYi(bVis.hallClubTotalBasePower ?? 0))
        const bannerText = `${clubNameText} ${powerText}`
        ctx.save()
        ctx.font = '700 10px "Noto Sans TC", sans-serif'
        const tw = ctx.measureText(bannerText).width
        const bw = tw + 12
        const bh = 16
        const bx = x - bw / 2
        const by = hallBannerBaseBottom - bh
        ctx.fillStyle = 'rgba(14, 17, 21, 0.93)'
        ctx.beginPath()
        ctx.roundRect(bx, by, bw, bh, 4)
        ctx.fill()
        ctx.strokeStyle = bVis.hallClubColor ?? bVis.ownerColor ?? '#94a3b8'
        ctx.lineWidth = 1.4
        ctx.stroke()

        // Draw Club Name in crisp off-white and 億 power in gold
        const nameWidth = ctx.measureText(clubNameText).width
        const spaceWidth = ctx.measureText(' ').width
        const startX = x - tw / 2
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = '#f3efe6'
        ctx.fillText(clubNameText, startX, by + bh / 2 + 0.5)
        ctx.fillStyle = '#fde047'
        ctx.fillText(powerText, startX + nameWidth + spaceWidth, by + bh / 2 + 0.5)
        ctx.restore()
      }

      if (hasHallRelationTag && bVis?.hallRelationToFocus) {
        const relStyle =
          bVis.hallRelationToFocus === 'self'
            ? { label: t('[本社團]'), fg: '#fde047', border: '#eab308', bg: 'rgba(28, 22, 6, 0.94)' }
            : bVis.hallRelationToFocus === 'ally'
              ? { label: t('[盟友]'), fg: '#6ee7b7', border: '#22c55e', bg: 'rgba(6, 28, 16, 0.94)' }
              : bVis.hallRelationToFocus === 'hostile'
                ? { label: t('[敵對]'), fg: '#fca5a5', border: '#ef4444', bg: 'rgba(38, 10, 10, 0.94)' }
                : { label: t('[中立]'), fg: '#cbd5e1', border: '#94a3b8', bg: 'rgba(18, 22, 28, 0.92)' }
        ctx.save()
        ctx.font = '700 10px "Noto Sans TC", sans-serif'
        const tw = ctx.measureText(relStyle.label).width
        const bw = tw + 10
        const bh = 16
        const bx = x - bw / 2
        const by = hasHallClubBanner
          ? hallBannerBaseBottom - 16 - 3 - bh
          : hallBannerBaseBottom - bh
        ctx.fillStyle = relStyle.bg
        ctx.beginPath()
        ctx.roundRect(bx, by, bw, bh, 4)
        ctx.fill()
        ctx.strokeStyle = relStyle.border
        ctx.lineWidth = 1.4
        ctx.stroke()
        ctx.fillStyle = relStyle.fg
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(relStyle.label, x, by + bh / 2 + 0.5)
        ctx.restore()
      }

      // Highlight human-controlled unit inside a building
      if (bVis?.containsControlledUnit) {
        ctx.save()
        ctx.strokeStyle = '#ffe066'
        ctx.lineWidth = 3.2
        ctx.beginPath()
        ctx.arc(x, y, HEX_SIZE * 1.05, 0, Math.PI * 2)
        ctx.stroke()

        const tag = t('★ 我方角色')
        ctx.font = '700 10.5px "Noto Sans TC", sans-serif'
        const tw = ctx.measureText(tag).width
        const tagY =
          hasHallRelationTag && hasHallClubBanner
            ? hallBannerBaseBottom - 16 - 3 - 16 - 3 - 17
            : hasHallRelationTag || hasHallClubBanner
              ? hallBannerBaseBottom - 16 - 3 - 17
              : hallBannerBaseBottom - 17
        ctx.fillStyle = 'rgba(20, 16, 8, 0.94)'
        ctx.beginPath()
        ctx.roundRect(x - tw / 2 - 6, tagY, tw + 12, 17, 4)
        ctx.fill()
        ctx.strokeStyle = '#ffe066'
        ctx.lineWidth = 1.4
        ctx.stroke()
        ctx.fillStyle = '#ffe066'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(tag, x, tagY + 8.5)
        ctx.restore()
      }

      // Matchmaking assigned rank badge above hall (when not in live battle)
      if (assigned && !battleSnapshot) {
        const badgeText = `#${assigned.rank} ${t(assigned.clubName)}`
        ctx.save()
        ctx.font = '700 11px "Noto Sans TC", sans-serif'
        const tw = ctx.measureText(badgeText).width
        const bw = tw + 12
        const bh = 18
        const bx = x - bw / 2
        const by = y - HEX_SIZE * 1.38
        ctx.fillStyle = 'rgba(14, 17, 21, 0.92)'
        ctx.beginPath()
        ctx.roundRect(bx, by, bw, bh, 4)
        ctx.fill()
        ctx.strokeStyle = assigned.clubColor
        ctx.lineWidth = 1.6
        ctx.stroke()
        ctx.fillStyle = '#f3efe6'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(badgeText, x, by + bh / 2)
        ctx.restore()
      }
    }

    // Pass 6: Live Moving Units (up to 800 marching dots interpolated smoothly along A* paths!)
    if (battleSnapshot && battleSnapshot.movingUnits.length > 0) {
      ctx.save()
      let controlledMoving: { x: number; y: number; color: string } | null = null

      for (const mu of battleSnapshot.movingUnits) {
        const p1 = axialToPixel(mu.from.q, mu.from.r, HEX_SIZE, ASPECT_Y)
        const p2 = axialToPixel(mu.to.q, mu.to.r, HEX_SIZE, ASPECT_Y)
        const jitter = mu.isControlled ? { ox: 0, oy: 0 } : hashJitter(mu.unitId)
        const ux = p1.x + (p2.x - p1.x) * mu.t + jitter.ox
        const uy = p1.y + (p2.y - p1.y) * mu.t + jitter.oy

        if (ux < viewMinX || ux > viewMaxX || uy < viewMinY || uy > viewMaxY) continue

        if (mu.isControlled) {
          controlledMoving = { x: ux, y: uy, color: mu.clubColor }
          continue
        }

        const rad = mu.role !== 'normal' ? 4.3 : 3.2
        ctx.beginPath()
        ctx.arc(ux, uy, rad, 0, Math.PI * 2)
        ctx.fillStyle = mu.clubColor
        ctx.fill()
        ctx.strokeStyle = mu.role !== 'normal' ? '#f6d57a' : '#0f1216'
        ctx.lineWidth = mu.role !== 'normal' ? 1.4 : 0.9
        ctx.stroke()
      }

      if (controlledMoving) {
        const { x, y, color } = controlledMoving
        ctx.beginPath()
        ctx.arc(x, y, 8.5, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 224, 102, 0.28)'
        ctx.fill()
        ctx.beginPath()
        ctx.arc(x, y, 5.8, 0, Math.PI * 2)
        ctx.fillStyle = color
        ctx.fill()
        ctx.strokeStyle = '#ffe066'
        ctx.lineWidth = 2.4
        ctx.stroke()
      }
      ctx.restore()
    }

    // Pass 7: Smart LOD Building Labels, Always-On Building HP Bars + Numeric HP (e.g. 120/120) & Optional Coords
    if (showLabels || battleSnapshot) {
      ctx.save()
      for (const { tile, x, y } of visibleTiles) {
        if (!tile.building) continue
        const bt = tile.building.type
        const isMajor = bt === 'valhalla' || bt === 'club_hall'
        const isMid = bt === 'strategic' || bt === 'fortress'
        const showName =
          showLabels &&
          (isMajor || (isMid && camera.zoom >= 0.48) || camera.zoom >= 0.72)

        const fontSize = isMajor ? 11.5 : 10
        const ty = y + HEX_SIZE * 0.48

        if (showName) {
          ctx.textAlign = 'center'
          ctx.textBaseline = 'top'
          ctx.font = `${isMajor ? '700' : '500'} ${fontSize}px "Noto Sans TC", sans-serif`
          const label = t(tile.building.name)
          ctx.lineWidth = 3
          ctx.strokeStyle = 'rgba(12, 14, 18, 0.92)'
          ctx.strokeText(label, x, ty)
          ctx.fillStyle = bt === 'valhalla' ? '#f6d57a' : '#ebe7de'
          ctx.fillText(label, x, ty)
        }

        // Always render HP bar & numeric value (e.g. 120/120) for EVERY building in battle mode
        const bVis = battleSnapshot?.buildings[tile.building.id]
        if (bVis) {
          const bw = isMajor ? 50 : 44
          const bh = 10.5
          const bx = x - bw / 2
          const by = showName ? ty + fontSize + 2.5 : y + HEX_SIZE * 0.54
          const ratio = Math.max(0, Math.min(1, bVis.hp / Math.max(1, bVis.maxHp)))

          // Track background
          ctx.fillStyle = 'rgba(11, 14, 18, 0.92)'
          ctx.beginPath()
          ctx.roundRect(bx, by, bw, bh, 2.5)
          ctx.fill()

          // Filled HP portion
          if (ratio > 0) {
            ctx.fillStyle =
              ratio > 0.5 ? '#2f8f54' : ratio > 0.25 ? '#d99b26' : '#d94841'
            ctx.beginPath()
            ctx.roundRect(bx + 1, by + 1, Math.max(2, (bw - 2) * ratio), bh - 2, 1.5)
            ctx.fill()
          }

          // Border
          ctx.strokeStyle = bVis.hasActivePvp
            ? '#ff6454'
            : bVis.hasActiveSiege
              ? '#f2b84b'
              : 'rgba(255, 255, 255, 0.26)'
          ctx.lineWidth = 0.9
          ctx.beginPath()
          ctx.roundRect(bx, by, bw, bh, 2.5)
          ctx.stroke()

          // Numeric HP text (e.g. 120/120)
          const hpText = `${bVis.hp}/${bVis.maxHp}`
          ctx.font = '700 8.5px "JetBrains Mono", monospace'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineWidth = 2.2
          ctx.strokeStyle = 'rgba(8, 10, 14, 0.9)'
          ctx.strokeText(hpText, x, by + bh / 2 + 0.4)
          ctx.fillStyle = '#f5faf6'
          ctx.fillText(hpText, x, by + bh / 2 + 0.4)
        }
      }
      ctx.restore()
    }

    if (showCoords && camera.zoom >= 0.85) {
      ctx.save()
      ctx.font = '500 9px "JetBrains Mono", monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = 'rgba(236, 232, 223, 0.55)'
      for (const { tile, x, y } of visibleTiles) {
        if (tile.building) continue
        ctx.fillText(`${tile.q},${tile.r}`, x, y)
      }
      ctx.restore()
    }

    // Pass 8: Selected & Hovered Hex Outlines
    const drawHighlightHex = (coord: AxialCoord, stroke: string, width: number) => {
      const pt = axialToPixel(coord.q, coord.r, HEX_SIZE, ASPECT_Y)
      const corners = hexCorners(pt.x, pt.y, HEX_SIZE - 0.5, ASPECT_Y)
      ctx.beginPath()
      ctx.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i < 6; i++) ctx.lineTo(corners[i].x, corners[i].y)
      ctx.closePath()
      ctx.strokeStyle = stroke
      ctx.lineWidth = width
      ctx.stroke()
    }

    if (hoveredKey) {
      const ht = tileLookup.get(hoveredKey)
      if (ht) drawHighlightHex(ht, 'rgba(255, 255, 255, 0.75)', 2.2)
    }
    if (selectedCoord) {
      drawHighlightHex(selectedCoord, '#e5ae4d', 3.2)
    }

    ctx.restore()
  }, [
    tiles,
    viewport,
    camera,
    hoveredKey,
    selectedCoord,
    tileLookup,
    adjacencyEdges,
    showAdjacencyEdges,
    showLabels,
    showCoords,
    highlightPath,
    hallAssignments,
    showHallRings,
    distanceLinks,
    buildingOwnerColors,
    battleSnapshot,
    t,
  ])

  const hoveredTile = hoveredKey ? tileLookup.get(hoveredKey) : null
  const hoveredVis = hoveredTile?.building
    ? battleSnapshot?.buildings[hoveredTile.building.id]
    : undefined

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-[#0e1115] select-none no-touch-select touch-none ${className}`}
    >
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => {
          if (activePointersRef.current.size === 0) {
            dragRef.current.active = false
            onTouchInteractChange?.(false)
          }
          setHoveredKey(null)
          onHoverChange?.(null)
        }}
        onContextMenu={(e) => e.preventDefault()}
        className={`block h-full w-full touch-none ${
          paintDragActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Zoom & Reset Controls */}
      <div className="absolute bottom-4 left-4 flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/92 p-1 shadow-lg backdrop-blur-xs">
        <button
          type="button"
          title={t('放大')}
          onClick={() =>
            setCamera((c) => ({ ...c, zoom: Math.min(2.8, c.zoom * 1.2) }))
          }
          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="w-11 text-center font-num text-[11px] text-[var(--text-secondary)]">
          {Math.round(camera.zoom * 100)}%
        </span>
        <button
          type="button"
          title={t('縮小')}
          onClick={() =>
            setCamera((c) => ({ ...c, zoom: Math.max(0.28, c.zoom / 1.2) }))
          }
          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
        <button
          type="button"
          title={t('重置視角至全圖')}
          onClick={() => fitToView()}
          className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <LocateFixed className="h-3.5 w-3.5" />
          <span>{t('全圖')}</span>
        </button>
      </div>

      {/* Hover Status Chip */}
      {hoveredTile && (
        <div className="pointer-events-none absolute top-3 left-3 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)]/92 px-3 py-1.5 text-xs shadow-lg backdrop-blur-xs">
          <div className="flex items-center gap-2">
            <span className="font-num text-[11px] text-[var(--text-muted)]">
              ({hoveredTile.q}, {hoveredTile.r})
            </span>
            <span className="font-semibold text-[var(--text-primary)]">
              {hoveredTile.building
                ? t(hoveredTile.building.name)
                : hoveredTile.terrain === 'plain'
                  ? t('平地（可通行・25s）')
                  : hoveredTile.terrain === 'water'
                    ? t('水域（不可通行）')
                    : t('森林／崎嶇（不可通行）')}
            </span>
            {hoveredVis && (
              <span className="font-num text-[11px] text-[var(--accent-gold)]">
                HP {hoveredVis.hp}/{hoveredVis.maxHp} · {t('駐軍')} {hoveredVis.occupantCount}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
