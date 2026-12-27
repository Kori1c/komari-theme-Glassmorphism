import type { Plugin } from 'vite'
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { Agent as HttpAgent } from 'node:http'
import { Agent as HttpsAgent } from 'node:https'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

import vueDevTools from 'vite-plugin-vue-devtools'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const archiver = require('archiver')

interface ThemeManifest {
  preview?: unknown
  version?: unknown
}

const themeJsonPath = resolve(__dirname, 'komari-theme.json')
const devApiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:25774'
const devApiIsHttps = devApiTarget.startsWith('https:')
const devProxyAgent = devApiIsHttps
  ? new HttpsAgent({ keepAlive: true, maxSockets: 8 })
  : new HttpAgent({ keepAlive: true, maxSockets: 8 })

function komariDevProxy(ws = false) {
  return {
    target: devApiTarget,
    changeOrigin: true,
    secure: devApiIsHttps,
    agent: devProxyAgent,
    timeout: 60_000,
    proxyTimeout: 60_000,
    headers: { Origin: devApiTarget },
    rewriteWsOrigin: true,
    ...(ws ? { ws: true } : {}),
  }
}

function disableKomariPwaInDev(): Plugin {
  return {
    name: 'disable-komari-pwa-in-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0]
        if (path !== '/registerSW.js') {
          next()
          return
        }

        res.setHeader('Content-Type', 'application/javascript')
        res.end('/* theme dev: do not install Komari admin service worker */')
      })
    },
  }
}

function readThemeManifest(): ThemeManifest {
  if (!existsSync(themeJsonPath))
    throw new Error('komari-theme.json not found')

  return JSON.parse(readFileSync(themeJsonPath, 'utf-8')) as ThemeManifest
}

function getThemeVersion(): string {
  const version = readThemeManifest().version

  if (typeof version !== 'string' || !version.trim())
    throw new TypeError('komari-theme.json does not contain a top-level string version field')

  return version.trim()
}

function getCommitHash(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim()
  }
  catch {
    return 'unknown'
  }
}

/**
 * Vite 插件：构建后打包 Komari 主题 Zip
 * theme.zip
 * ├── komari-theme.json
 * ├── preview.png
 * └── dist/
 */
function komariThemeZip(): Plugin {
  return {
    name: 'komari-theme-zip',
    apply: 'build',
    closeBundle: async () => {
      const commitHash = getCommitHash()
      const zipFileName = `komari-theme-Glassmorphism-build-${commitHash}.zip`
      const distDir = resolve(__dirname, 'dist')
      const previewPath = resolve(__dirname, 'docs/preview.png')
      const outputPath = resolve(__dirname, zipFileName)
      const themeManifest = readThemeManifest()
      const manifestPreviewName = typeof themeManifest.preview === 'string' && themeManifest.preview.trim()
        ? themeManifest.preview.trim()
        : 'preview.png'

      if (!existsSync(distDir)) {
        console.log('[komari-theme-zip] dist directory not found, skipping zip creation')
        return
      }

      const output = fs.createWriteStream(outputPath)
      const archive = archiver('zip', { zlib: { level: 9 } })

      return new Promise((resolve, reject) => {
        output.on('close', () => {
          const sizeMB = (archive.pointer() / 1024 / 1024).toFixed(2)
          console.log(`[komari-theme-zip] Created ${zipFileName} (${sizeMB} MB)`)
          resolve(undefined)
        })

        archive.on('error', (err: Error) => {
          console.error('[komari-theme-zip] Error:', err)
          reject(err)
        })

        archive.pipe(output)

        archive.file(themeJsonPath, { name: 'komari-theme.json' })

        if (existsSync(previewPath)) {
          archive.file(previewPath, { name: 'preview.png' })
          if (manifestPreviewName !== 'preview.png') {
            archive.file(previewPath, { name: manifestPreviewName })
          }
        }

        // Komari 1.5+ always serves /admin and /terminal from its built-in
        // frontend. Do not ship the legacy embedded admin bridge: otherwise
        // direct /admin-app access or stale links can reopen the old console.
        archive.glob('**/*', {
          cwd: distDir,
          ignore: ['admin-app/**'],
        }, { prefix: 'dist' })

        archive.finalize()
      })
    },
  }
}

const ICON_NAME_REGEX = /["'`]((?:carbon|icon-park-outline|lucide|simple-icons|tabler):[a-z0-9-]+)["'`]/g
const SOURCE_FILE_REGEX = /\.(?:vue|ts|js)$/
const VIRTUAL_ICONIFY_ID = 'virtual:iconify-bundle'
const RESOLVED_VIRTUAL_ICONIFY_ID = `\0${VIRTUAL_ICONIFY_ID}`

interface IconifyAlias {
  parent: string
  [key: string]: unknown
}

interface IconifySetJson {
  prefix: string
  width?: number
  height?: number
  left?: number
  top?: number
  icons?: Record<string, unknown>
  aliases?: Record<string, IconifyAlias>
}

function collectIconNames(dir: string, target: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      collectIconNames(fullPath, target)
      continue
    }
    if (!SOURCE_FILE_REGEX.test(entry.name))
      continue

    const content = readFileSync(fullPath, 'utf-8')
    ICON_NAME_REGEX.lastIndex = 0
    let match = ICON_NAME_REGEX.exec(content)
    while (match) {
      if (match[1])
        target.add(match[1])
      match = ICON_NAME_REGEX.exec(content)
    }
  }
}

function iconifyLocalBundle(): Plugin {
  const srcDir = resolve(__dirname, 'src')
  const iconifyJsonDir = resolve(__dirname, 'node_modules/@iconify/json/json')

  return {
    name: 'iconify-local-bundle',
    resolveId(id) {
      if (id === VIRTUAL_ICONIFY_ID)
        return RESOLVED_VIRTUAL_ICONIFY_ID
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_ICONIFY_ID)
        return

      const usedIcons = new Set<string>()
      collectIconNames(srcDir, usedIcons)

      const byPrefix = new Map<string, string[]>()
      for (const icon of [...usedIcons].sort()) {
        const [prefix, name] = icon.split(':')
        if (!prefix || !name)
          continue
        const list = byPrefix.get(prefix)
        if (list)
          list.push(name)
        else
          byPrefix.set(prefix, [name])
      }

      const collections: Record<string, unknown>[] = []
      for (const [prefix, names] of byPrefix) {
        const jsonPath = resolve(iconifyJsonDir, `${prefix}.json`)
        if (!existsSync(jsonPath)) {
          console.warn(`[iconify-local-bundle] Missing icon set: ${prefix}`)
          continue
        }

        const data = JSON.parse(readFileSync(jsonPath, 'utf-8')) as IconifySetJson
        const icons: Record<string, unknown> = {}
        const aliases: Record<string, IconifyAlias> = {}

        for (const name of names) {
          if (data.icons && Object.hasOwn(data.icons, name)) {
            icons[name] = data.icons[name]
            continue
          }

          if (data.aliases && Object.hasOwn(data.aliases, name)) {
            let current: string | undefined = name
            const visited = new Set<string>()
            let resolved = false
            while (current && !visited.has(current)) {
              visited.add(current)
              if (data.icons && Object.hasOwn(data.icons, current)) {
                icons[current] = data.icons[current]
                resolved = true
                break
              }
              const alias: IconifyAlias | undefined = data.aliases[current]
              if (!alias)
                break
              aliases[current] = alias
              current = alias.parent
            }
            if (resolved)
              continue
          }

          console.warn(`[iconify-local-bundle] Missing icon: ${prefix}:${name}`)
        }

        collections.push({
          prefix: data.prefix,
          ...(data.width != null ? { width: data.width } : {}),
          ...(data.height != null ? { height: data.height } : {}),
          ...(data.left != null ? { left: data.left } : {}),
          ...(data.top != null ? { top: data.top } : {}),
          icons,
          ...(Object.keys(aliases).length > 0 ? { aliases } : {}),
        })
      }

      return `export const iconifyCollections = ${JSON.stringify(collections)}\n`
    },
  }
}

export default defineConfig({
  define: {
    __BUILD_VERSION__: JSON.stringify(getThemeVersion()),
    __BUILD_GIT_HASH__: JSON.stringify(getCommitHash()),
  },
  plugins: [
    vue(),
    vueDevTools(),
    tailwindcss(),
    iconifyLocalBundle(),
    disableKomariPwaInDev(),
    komariThemeZip(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': komariDevProxy(true),
      '/themes': komariDevProxy(),
      // Komari 1.5 admin HTML lives on /admin, but its JS/CSS are rooted at /assets.
      '/admin': komariDevProxy(true),
      '/terminal': komariDevProxy(true),
      '/assets': komariDevProxy(),
      '/manifest.webmanifest': komariDevProxy(),
    },
  },
  preview: {
    // Preview serves the built theme's own assets. Keep API/theme requests
    // available for local integration, but let SPA routes such as /admin
    // fall back to the built entry so the compatibility worker can redirect
    // them without requiring a running Komari backend.
    proxy: {
      '/api': komariDevProxy(true),
      '/themes': komariDevProxy(),
      '/manifest.webmanifest': komariDevProxy(),
    },
  },
  build: {
    target: ['es2018', 'safari15.4'],
    cssTarget: 'safari15.4',
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia'],
          'echarts': ['echarts', 'vue-echarts'],
          'globe': ['globe.gl', 'three'],
          'reka-ui': ['reka-ui'],
          'vueuse': ['@vueuse/core'],
          'v3-services': [
            './src/services/history.service.ts',
            './src/services/metrics.service.ts',
            './src/services/request.service.ts',
            './src/services/cache.service.ts',
            './src/utils/osImageHelper.ts',
            './src/utils/metricSeries.ts',
            './src/composables/useNodePingDisplay.ts',
          ],
        },
      },
    },
  },
})
