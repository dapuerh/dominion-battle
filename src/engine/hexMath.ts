/**
 * Flat-top Hexagonal Grid Math (Axial & Cube Coordinates).
 * Pure TypeScript — zero DOM dependencies.
 */

export interface AxialCoord {
  q: number
  r: number
}

export interface CubeCoord {
  q: number
  r: number
  s: number
}

export interface Point2D {
  x: number
  y: number
}

export const HEX_DIRECTIONS: readonly AxialCoord[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
]

export function hexKey(q: number, r: number): string {
  return `${q},${r}`
}

export function parseHexKey(key: string): AxialCoord {
  const [qs, rs] = key.split(',')
  return { q: Number(qs), r: Number(rs) }
}

export function axialToCube(q: number, r: number): CubeCoord {
  return { q, r, s: -q - r }
}

export function hexDistance(a: AxialCoord, b: AxialCoord): number {
  const dq = a.q - b.q
  const dr = a.r - b.r
  const ds = -a.q - a.r - (-b.q - b.r)
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds))
}

export function hexNeighbors(q: number, r: number): AxialCoord[] {
  return HEX_DIRECTIONS.map((d) => ({ q: q + d.q, r: r + d.r }))
}

const SQRT3 = Math.sqrt(3)

/**
 * Converts flat-top axial (q, r) to 2D world coordinates.
 * Optional aspectY (< 1) gives a subtle 2.5D board foreshortening matching DominionMap8K.png.
 */
export function axialToPixel(
  q: number,
  r: number,
  size: number,
  aspectY = 0.94,
): Point2D {
  const x = size * 1.5 * q
  const y = size * SQRT3 * (r + q / 2) * aspectY
  return { x, y }
}

/** Rounds fractional axial coordinates to the nearest integer hex via cube rounding */
export function axialRound(fq: number, fr: number): AxialCoord {
  const fs = -fq - fr
  let rq = Math.round(fq)
  let rr = Math.round(fr)
  const rs = Math.round(fs)

  const qDiff = Math.abs(rq - fq)
  const rDiff = Math.abs(rr - fr)
  const sDiff = Math.abs(rs - fs)

  if (qDiff > rDiff && qDiff > sDiff) {
    rq = -rr - rs
  } else if (rDiff > sDiff) {
    rr = -rq - rs
  }
  return { q: rq === 0 ? 0 : rq, r: rr === 0 ? 0 : rr }
}

/** Inverse of axialToPixel: converts world (x, y) to exact flat-top axial hex coordinate */
export function pixelToAxial(
  x: number,
  y: number,
  size: number,
  aspectY = 0.94,
): AxialCoord {
  const unscaledY = y / aspectY
  const fq = ((2 / 3) * x) / size
  const fr = ((-1 / 3) * x + (SQRT3 / 3) * unscaledY) / size
  return axialRound(fq, fr)
}

/** Computes the 6 vertices of a flat-top hexagon centered at (cx, cy) */
export function hexCorners(
  cx: number,
  cy: number,
  size: number,
  aspectY = 0.94,
): Point2D[] {
  const pts: Point2D[] = []
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i
    pts.push({
      x: cx + size * Math.cos(angle),
      y: cy + size * Math.sin(angle) * aspectY,
    })
  }
  return pts
}
