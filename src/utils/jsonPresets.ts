/**
 * Real-time loader for club match parameter JSON files stored in the `json/` folder.
 * Works both in Vite dev (live filesystem scan) and production static builds (bundled `json/index.json`).
 */

export const INVALID_PARAM_FILE_MESSAGE = '此文件無法打開，請檢查文件是否參數錯誤或損毀。'

export interface JsonPresetEntry {
  filename: string
  title: string
  exportedAt?: string
  size?: number
  updatedAt?: string
}

function getJsonBaseUrl(): string {
  const base = import.meta.env.BASE_URL || './'
  return base.endsWith('/') ? `${base}json/` : `${base}/json/`
}

export async function fetchJsonPresetList(): Promise<{
  ok: boolean
  files: JsonPresetEntry[]
  error?: string
}> {
  try {
    const url = `${getJsonBaseUrl()}index.json?t=${Date.now()}`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) {
      return { ok: false, files: [], error: `HTTP ${res.status}` }
    }
    const payload = (await res.json()) as { files?: unknown }
    if (!payload || !Array.isArray(payload.files)) {
      return { ok: false, files: [], error: '無效的參數清單索引' }
    }
    const files: JsonPresetEntry[] = payload.files
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && typeof (item as Record<string, unknown>).filename === 'string',
      )
      .map((item) => ({
        filename: String(item.filename),
        title:
          typeof item.title === 'string' && item.title.trim()
            ? item.title.trim()
            : String(item.filename).replace(/\.json$/i, ''),
        exportedAt: typeof item.exportedAt === 'string' ? item.exportedAt : undefined,
        size: typeof item.size === 'number' ? item.size : undefined,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      }))
    return { ok: true, files }
  } catch (err) {
    return {
      ok: false,
      files: [],
      error: err instanceof Error ? err.message : '無法讀取 json 資料夾',
    }
  }
}

export async function fetchJsonPresetData(
  filename: string,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const url = `${getJsonBaseUrl()}${encodeURIComponent(filename)}?t=${Date.now()}`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) {
      return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
    }
    const text = await res.text()
    if (!text.trim()) {
      return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
    }
    const data: unknown = JSON.parse(text)
    return { ok: true, data }
  } catch {
    return { ok: false, error: INVALID_PARAM_FILE_MESSAGE }
  }
}
