/**
 * Deterministic Seeded PRNG (Mulberry32).
 * Pure TypeScript with zero platform dependencies so simulations reproduce
 * identically across browser sessions and future server-side runs.
 */

export class SeededRng {
  private state: number

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1
  }

  /** Returns current internal 32-bit state for snapshot/restore */
  getState(): number {
    return this.state >>> 0
  }

  /** Restores RNG from a saved 32-bit state */
  static fromState(state: number): SeededRng {
    const rng = new SeededRng(1)
    rng.state = state >>> 0
    return rng
  }

  /** Returns a float in [0, 1) */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Returns an integer in [min, max] inclusive */
  nextInt(min: number, max: number): number {
    const lo = Math.ceil(min)
    const hi = Math.floor(max)
    if (hi <= lo) return lo
    return lo + Math.floor(this.next() * (hi - lo + 1))
  }

  /** Returns a float in [min, max) */
  nextFloat(min: number, max: number): number {
    return min + this.next() * (max - min)
  }

  /** Approximate Gaussian random value via Box-Muller transform */
  nextGaussian(mean = 0, stdDev = 1): number {
    const u1 = Math.max(1e-7, this.next())
    const u2 = this.next()
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2)
    return mean + z0 * stdDev
  }

  /** Picks one element uniformly from a non-empty array */
  pick<T>(items: readonly T[]): T {
    return items[this.nextInt(0, items.length - 1)]
  }

  /** Returns a deterministically shuffled copy of the input array */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i)
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    return copy
  }
}

/** Deterministic FNV-1a hash from string to unsigned 32-bit integer seed */
export function hashStringToSeed(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}
