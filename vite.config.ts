import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

interface JsonPresetManifestEntry {
  filename: string
  title: string
  exportedAt?: string
  size: number
  updatedAt: string
}

function scanJsonPresets(jsonDir: string): JsonPresetManifestEntry[] {
  if (!fs.existsSync(jsonDir)) {
    fs.mkdirSync(jsonDir, { recursive: true })
  }
  const entries = fs
    .readdirSync(jsonDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json') && d.name !== 'index.json')
    .sort((a, b) => a.name.localeCompare(b.name))

  return entries.map((d) => {
    const fullPath = path.join(jsonDir, d.name)
    const stat = fs.statSync(fullPath)
    let title = d.name.replace(/\.json$/i, '')
    let exportedAt: string | undefined
    try {
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Record<string, unknown>
      if (typeof parsed?.title === 'string' && parsed.title.trim()) {
        title = parsed.title.trim()
      }
      if (typeof parsed?.exportedAt === 'string' && parsed.exportedAt.trim()) {
        exportedAt = parsed.exportedAt.trim()
      }
    } catch {
      // Keep broken/corrupted files listed so selecting them triggers the validation alert
    }
    return {
      filename: d.name,
      title,
      exportedAt,
      size: stat.size,
      updatedAt: stat.mtime.toISOString(),
    }
  })
}

interface CsvPresetManifestEntry {
  filename: string
  title: string
  size: number
  updatedAt: string
}

function scanCsvPresets(csvDir: string): CsvPresetManifestEntry[] {
  if (!fs.existsSync(csvDir)) {
    fs.mkdirSync(csvDir, { recursive: true })
  }
  const entries = fs
    .readdirSync(csvDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.csv'))
    .sort((a, b) => a.name.localeCompare(b.name))

  return entries.map((d) => {
    const fullPath = path.join(csvDir, d.name)
    const stat = fs.statSync(fullPath)
    return {
      filename: d.name,
      title: d.name.replace(/\.csv$/i, ''),
      size: stat.size,
      updatedAt: stat.mtime.toISOString(),
    }
  })
}

function jsonPresetsPlugin(): Plugin {
  let rootDir = process.cwd()
  let outDir = 'dist'

  return {
    name: 'hex-dominion-json-presets',
    configResolved(config) {
      rootDir = config.root
      outDir = config.build.outDir
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? ''

        if (rawUrl.startsWith('/json/')) {
          const jsonDir = path.resolve(rootDir, 'json')
          const rel = decodeURIComponent(rawUrl.slice('/json/'.length))

          if (rel === 'index.json') {
            const files = scanJsonPresets(jsonDir)
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(JSON.stringify({ files }, null, 2))
            return
          }

          if (!rel || rel.includes('/') || rel.includes('\\') || !rel.toLowerCase().endsWith('.json')) {
            res.statusCode = 404
            res.end('Not found')
            return
          }

          const filePath = path.resolve(jsonDir, rel)
          if (!filePath.startsWith(jsonDir + path.sep) || !fs.existsSync(filePath)) {
            res.statusCode = 404
            res.end('Not found')
            return
          }

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(fs.readFileSync(filePath))
          return
        }

        if (rawUrl.startsWith('/csv/')) {
          const csvDir = path.resolve(rootDir, 'csv')
          const rel = decodeURIComponent(rawUrl.slice('/csv/'.length))

          if (rel === 'index.json') {
            const files = scanCsvPresets(csvDir)
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(JSON.stringify({ files }, null, 2))
            return
          }

          if (!rel || rel.includes('/') || rel.includes('\\') || !rel.toLowerCase().endsWith('.csv')) {
            res.statusCode = 404
            res.end('Not found')
            return
          }

          const filePath = path.resolve(csvDir, rel)
          if (!filePath.startsWith(csvDir + path.sep) || !fs.existsSync(filePath)) {
            res.statusCode = 404
            res.end('Not found')
            return
          }

          res.statusCode = 200
          res.setHeader('Content-Type', 'text/csv; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(fs.readFileSync(filePath))
          return
        }

        return next()
      })
    },
    writeBundle() {
      const jsonDir = path.resolve(rootDir, 'json')
      const distJsonDir = path.resolve(rootDir, outDir, 'json')
      fs.mkdirSync(distJsonDir, { recursive: true })

      const jsonFiles = scanJsonPresets(jsonDir)
      for (const entry of jsonFiles) {
        fs.copyFileSync(path.join(jsonDir, entry.filename), path.join(distJsonDir, entry.filename))
      }
      fs.writeFileSync(
        path.join(distJsonDir, 'index.json'),
        JSON.stringify({ files: jsonFiles }, null, 2) + '\n',
        'utf-8',
      )

      const csvDir = path.resolve(rootDir, 'csv')
      const distCsvDir = path.resolve(rootDir, outDir, 'csv')
      fs.mkdirSync(distCsvDir, { recursive: true })

      const csvFiles = scanCsvPresets(csvDir)
      for (const entry of csvFiles) {
        fs.copyFileSync(path.join(csvDir, entry.filename), path.join(distCsvDir, entry.filename))
      }
      fs.writeFileSync(
        path.join(distCsvDir, 'index.json'),
        JSON.stringify({ files: csvFiles }, null, 2) + '\n',
        'utf-8',
      )
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), jsonPresetsPlugin()],
})
