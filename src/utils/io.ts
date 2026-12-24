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

export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('zh-TW')
}
