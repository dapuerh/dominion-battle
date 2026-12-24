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
        if (!rawUrl.startsWith('/json/')) {
          return next()
        }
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

        // Prevent path traversal; only allow single-segment .json filenames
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
      })
    },
    writeBundle() {
      const jsonDir = path.resolve(rootDir, 'json')
      const distJsonDir = path.resolve(rootDir, outDir, 'json')
      fs.mkdirSync(distJsonDir, { recursive: true })

      const files = scanJsonPresets(jsonDir)
      for (const entry of files) {
        fs.copyFileSync(path.join(jsonDir, entry.filename), path.join(distJsonDir, entry.filename))
      }
      fs.writeFileSync(
        path.join(distJsonDir, 'index.json'),
        JSON.stringify({ files }, null, 2) + '\n',
        'utf-8',
      )
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), jsonPresetsPlugin()],
})
