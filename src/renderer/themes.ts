import type { BuildingType, HexTileConfig, RegionId } from '../engine'

export const REGION_PLAIN_FILL: Record<RegionId, { fill: string; stroke: string }> = {
  center: { fill: '#887b4a', stroke: '#554d2d' },
  northwest: { fill: '#3f5f52', stroke: '#293e35' },
  north: { fill: '#496e46', stroke: '#2f482d' },
  northeast: { fill: '#5f6f59', stroke: '#3c4739' },
  southeast: { fill: '#7a6946', stroke: '#4d422c' },
  south: { fill: '#7f8a7c', stroke: '#50584e' },
  southwest: { fill: '#5f7744', stroke: '#3c4c2b' },
}

export const OBSTACLE_PALETTE = {
  water_blue: { fill: '#2c4c5d', ripple: '#436e82', stroke: '#1d3440' },
  water_dark: { fill: '#37323b', ripple: '#514957', stroke: '#242027' },
  forest_trees: { fill: '#324d27', canopy: '#4c7232', trunk: '#223319', stroke: '#1f3218' },
  hills: { fill: '#4c5e3a', crest: '#6a824e', stroke: '#303c24' },
  crags: { fill: '#584e42', rock: '#7d7263', stroke: '#373129' },
}

export function getTileFillStyle(tile: HexTileConfig): { fill: string; stroke: string } {
  if (tile.terrain === 'plain') {
    return REGION_PLAIN_FILL[tile.region] ?? REGION_PLAIN_FILL.north
  }
  if (tile.terrain === 'water') {
    const key = tile.obstacleStyle === 'water_dark' ? 'water_dark' : 'water_blue'
    return { fill: OBSTACLE_PALETTE[key].fill, stroke: OBSTACLE_PALETTE[key].stroke }
  }
  const fKey =
    tile.obstacleStyle === 'hills'
      ? 'hills'
      : tile.obstacleStyle === 'crags'
        ? 'crags'
        : 'forest_trees'
  return { fill: OBSTACLE_PALETTE[fKey].fill, stroke: OBSTACLE_PALETTE[fKey].stroke }
}

/** Draws subtle hand-crafted terrain details inside water / forest / hills / crags hexes */
export function drawTerrainDetail(
  ctx: CanvasRenderingContext2D,
  tile: HexTileConfig,
  cx: number,
  cy: number,
  size: number,
): void {
  if (tile.terrain === 'plain') return

  if (tile.terrain === 'water') {
    const pal =
      tile.obstacleStyle === 'water_dark'
        ? OBSTACLE_PALETTE.water_dark
        : OBSTACLE_PALETTE.water_blue
    ctx.strokeStyle = pal.ripple
    ctx.lineWidth = Math.max(1, size * 0.06)
    ctx.lineCap = 'round'
    const w = size * 0.34
    const yOff = size * 0.22
    ctx.beginPath()
    ctx.moveTo(cx - w, cy - yOff * 0.4)
    ctx.quadraticCurveTo(cx - w * 0.3, cy - yOff * 0.9, cx + w * 0.2, cy - yOff * 0.4)
    ctx.moveTo(cx - w * 0.2, cy + yOff * 0.7)
    ctx.quadraticCurveTo(cx + w * 0.4, cy + yOff * 0.2, cx + w, cy + yOff * 0.7)
    ctx.stroke()
    return
  }

  // Impassable forest / hills / crags
  const style = tile.obstacleStyle ?? 'forest_trees'
  if (style === 'hills') {
    ctx.fillStyle = OBSTACLE_PALETTE.hills.crest
    ctx.beginPath()
    ctx.arc(cx - size * 0.22, cy + size * 0.1, size * 0.28, Math.PI, 0)
    ctx.arc(cx + size * 0.2, cy + size * 0.16, size * 0.24, Math.PI, 0)
    ctx.fill()
  } else if (style === 'crags') {
    ctx.fillStyle = OBSTACLE_PALETTE.crags.rock
    ctx.beginPath()
    ctx.moveTo(cx - size * 0.36, cy + size * 0.24)
    ctx.lineTo(cx - size * 0.12, cy - size * 0.28)
    ctx.lineTo(cx + size * 0.12, cy + size * 0.24)
    ctx.closePath()
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(cx - size * 0.02, cy + size * 0.26)
    ctx.lineTo(cx + size * 0.24, cy - size * 0.18)
    ctx.lineTo(cx + size * 0.42, cy + size * 0.26)
    ctx.closePath()
    ctx.fill()
  } else {
    // Forest trees (3 crisp layered crowns)
    const r = size * 0.22
    const trees = [
      { x: cx - size * 0.22, y: cy + size * 0.08 },
      { x: cx + size * 0.22, y: cy + size * 0.08 },
      { x: cx, y: cy - size * 0.16 },
    ]
    for (const tr of trees) {
      ctx.fillStyle = OBSTACLE_PALETTE.forest_trees.trunk
      ctx.beginPath()
      ctx.arc(tr.x, tr.y + r * 0.28, r * 0.92, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = OBSTACLE_PALETTE.forest_trees.canopy
      ctx.beginPath()
      ctx.arc(tr.x, tr.y, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

/** Draws clean, readable vector architectural emblems for the 6 building types */
export function drawBuildingIcon(
  ctx: CanvasRenderingContext2D,
  type: BuildingType,
  cx: number,
  cy: number,
  size: number,
  accentColor?: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)

  if (type === 'valhalla') {
    // Central citadel: white when uncaptured, capturing club color when captured
    const r = size * 0.85
    const fillCol = accentColor ?? '#e5b84b'
    ctx.save()
    ctx.globalAlpha = 0.28
    ctx.fillStyle = fillCol
    ctx.beginPath()
    ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    ctx.fillStyle = fillCol
    ctx.strokeStyle = '#12151a'
    ctx.lineWidth = Math.max(1.8, size * 0.085)
    ctx.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI / 4) * i - Math.PI / 2
      const rad = i % 2 === 0 ? r * 0.9 : r * 0.56
      const x = Math.cos(a) * rad
      const y = Math.sin(a) * rad
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2)
    ctx.fill()
  } else if (type === 'club_hall') {
    // Fortress keep with banner color
    const s = size * 0.56
    ctx.fillStyle = accentColor ?? '#d9e3df'
    ctx.strokeStyle = '#12151a'
    ctx.lineWidth = Math.max(1.4, size * 0.07)
    // Castle silhouette
    ctx.beginPath()
    ctx.moveTo(-s, s * 0.65)
    ctx.lineTo(-s, -s * 0.45)
    ctx.lineTo(-s * 0.55, -s * 0.45)
    ctx.lineTo(-s * 0.55, -s * 0.15)
    ctx.lineTo(-s * 0.25, -s * 0.15)
    ctx.lineTo(-s * 0.25, -s * 0.72)
    ctx.lineTo(s * 0.25, -s * 0.72)
    ctx.lineTo(s * 0.25, -s * 0.15)
    ctx.lineTo(s * 0.55, -s * 0.15)
    ctx.lineTo(s * 0.55, -s * 0.45)
    ctx.lineTo(s, -s * 0.45)
    ctx.lineTo(s, s * 0.65)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  } else if (type === 'strategic') {
    // Strategic center diamond beacon
    const s = size * 0.54
    ctx.fillStyle = accentColor ?? '#5fc4e6'
    ctx.strokeStyle = '#111820'
    ctx.lineWidth = Math.max(1.3, size * 0.07)
    ctx.beginPath()
    ctx.moveTo(0, -s * 1.05)
    ctx.lineTo(s * 0.85, 0)
    ctx.lineTo(0, s * 0.9)
    ctx.lineTo(-s * 0.85, 0)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#e7f8ff'
    ctx.beginPath()
    ctx.arc(0, -s * 0.05, s * 0.26, 0, Math.PI * 2)
    ctx.fill()
  } else if (type === 'fortress') {
    // Bastion shield/citadel
    const s = size * 0.5
    ctx.fillStyle = accentColor ?? '#cfd9e0'
    ctx.strokeStyle = '#15191f'
    ctx.lineWidth = Math.max(1.3, size * 0.07)
    ctx.beginPath()
    ctx.moveTo(0, -s * 1.0)
    ctx.lineTo(s * 0.82, -s * 0.45)
    ctx.lineTo(s * 0.66, s * 0.55)
    ctx.lineTo(0, s * 0.95)
    ctx.lineTo(-s * 0.66, s * 0.55)
    ctx.lineTo(-s * 0.82, -s * 0.45)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  } else if (type === 'clocktower') {
    // Tall spire with clock dial
    const s = size * 0.44
    ctx.fillStyle = accentColor ?? '#e2b778'
    ctx.strokeStyle = '#1a1611'
    ctx.lineWidth = Math.max(1.1, size * 0.06)
    ctx.beginPath()
    ctx.moveTo(0, -s * 1.15)
    ctx.lineTo(s * 0.58, -s * 0.25)
    ctx.lineTo(s * 0.52, s * 0.85)
    ctx.lineTo(-s * 0.52, s * 0.85)
    ctx.lineTo(-s * 0.58, -s * 0.25)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#fff5dc'
    ctx.beginPath()
    ctx.arc(0, s * 0.1, s * 0.24, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // Dormitory compact roofed house
    const s = size * 0.36
    ctx.fillStyle = accentColor ?? '#d8c5a3'
    ctx.strokeStyle = '#1e1913'
    ctx.lineWidth = Math.max(1, size * 0.055)
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.95)
    ctx.lineTo(s * 0.92, -s * 0.12)
    ctx.lineTo(s * 0.72, -s * 0.12)
    ctx.lineTo(s * 0.72, s * 0.75)
    ctx.lineTo(-s * 0.72, s * 0.75)
    ctx.lineTo(-s * 0.72, -s * 0.12)
    ctx.lineTo(-s * 0.92, -s * 0.12)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }

  ctx.restore()
}
