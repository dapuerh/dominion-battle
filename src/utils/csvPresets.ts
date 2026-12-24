/**
 * Real-time loader for club parameter CSV files stored in the `csv/` folder.
 * Works both in Vite dev (live filesystem scan) and production static builds (bundled `csv/index.json`).
 */

import { INVALID_PARAM_FILE_MESSAGE } from './jsonPresets'

export interface CsvPresetEntry {
  filename: string
  title: string
  size?: number
  updatedAt?: string
}

function getCsvBaseUrl(): string {
  const base = import.meta.env.BASE_URL || './'
  return base.endsWith('/') ? `${base}csv/` : `${base}/csv/`
}

export async function fetchCsvPresetList(): Promise<{
  ok: boolean
  files: CsvPresetEntry[]
  error?: string
}> {
  try {
    const url = `${getCsvBaseUrl()}index.json?t=${Date.now()}`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) {
      return { ok: false, files: [], error: `HTTP ${res.status}` }
    }
    const payload = (await res.json()) as { files?: unknown }
    if (!payload || !Array.isArray(payload.files)) {
      return { ok: false, files: [], error: '無效的 CSV 清單索引' }
    }
    const files: CsvPresetEntry[] = payload.files
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).filename === 'string',
      )
      .map((item) => ({
        filename: String(item.filename),
        title:
          typeof item.title === 'string' && item.title.trim()
            ? item.title.trim()
            : String(item.filename).replace(/\.csv$/i, ''),
        size: typeof item.size === 'number' ? item.size : undefined,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      }))
    return { ok: true, files }
  } catch (err) {
    return {
      ok: false,
      files: [],
      error: err instanceof Error ? err.message : '無法讀取 csv 資料夾',
    }
  }
}

export async function fetchCsvPresetText(
  filename: string,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const url = `${getCsvBaseUrl()}${encodeURIComponent(filename)}?t=${Date.now()}`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) {
      return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
    }
    const text = await res.text()
    if (!text.trim()) {
      return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
    }
    return { ok: true, text }
  } catch {
    return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
  }
}
