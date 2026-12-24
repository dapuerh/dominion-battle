/** Browser file download & upload helpers (UI layer only) */

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function downloadJsonFile(filename: string, data: unknown): void {
  const pretty = JSON.stringify(data, null, 2)
  downloadTextFile(filename, pretty, 'application/json;charset=utf-8')
}

export function downloadCsvFile(filename: string, csvText: string): void {
  // Prepend UTF-8 BOM so Excel opens Traditional Chinese characters cleanly
  downloadTextFile(filename, '\uFEFF' + csvText, 'text/csv;charset=utf-8')
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('讀取檔案失敗'))
    reader.readAsText(file, 'utf-8')
  })
}

/**
 * Formats numbers for display.
 * For large combat power values:
 * - Exact 0.1億 multiples >= 1億 (e.g. 11,000,000,000 => "110億", 10,450,000,000 => "104.5億")
 * - Other values >= 100,000 (e.g. 1,100,250,000 => "110025萬", 500,000 => "50萬")
 * - Smaller values (< 100,000) use standard locale grouping (e.g. "22,217")
 */
export function formatNumber(n: number): string {
  const rounded = Math.round(n)
  const abs = Math.abs(rounded)
  if (abs >= 100_000_000 && abs % 10_000_000 === 0) {
    return `${rounded / 100_000_000}億`
  }
  if (abs >= 100_000) {
    if (abs % 10_000 === 0) {
      return `${rounded / 10_000}萬`
    }
    return `${parseFloat((rounded / 10_000).toFixed(2))}萬`
  }
  return rounded.toLocaleString('zh-TW')
}

/**
 * Formats club total base power strictly in 億 (100,000,000) units
 * for Club Spawn map banners and Admin Editor club lists.
 */
export function formatClubPowerYi(n: number): string {
  const safe = Math.max(0, Math.round(n))
  if (safe === 0) return '0億'
  const yi = safe / 100_000_000
  if (yi >= 0.01) {
    return `${parseFloat(yi.toFixed(2))}億`
  }
  return `${parseFloat(yi.toFixed(4))}億`
}
