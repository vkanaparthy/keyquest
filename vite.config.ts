import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import mkcert from 'vite-plugin-mkcert'
import { appendFileSync, existsSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The browser never calls the model servers directly. It calls /api/muse or /api/ollama on
 * the Vite dev server, which forwards to the local OpenAI-compatible endpoints. This avoids
 * CORS problems and keeps the model URLs out of the browser bundle.
 *
 * HTTPS (via mkcert) is needed because the Quest headset only allows mixed reality and
 * Web MIDI on secure pages. On the Mac, https://localhost:5174 is trusted automatically.
 */
function aiProxy(prefix: string, upstream: string): ProxyOptions {
  const url = new URL(upstream)
  const basePath = url.pathname.replace(/\/+$/, '')
  return {
    target: url.origin,
    changeOrigin: true,
    timeout: 180_000,
    proxyTimeout: 180_000,
    rewrite: (path) => basePath + path.slice(prefix.length),
    configure: (proxy) => {
      proxy.on('proxyReq', (proxyReq) => {
        // Ollama rejects unknown browser origins with HTTP 403; requests now come from Vite.
        proxyReq.removeHeader('origin')
        proxyReq.removeHeader('referer')
      })
      proxy.on('error', (err, _req, res) => {
        const target = `${url.origin}${basePath}`
        console.error(`[ai-proxy] ${prefix} -> ${target} failed: ${err.message}`)
        if (res && 'writeHead' in res && !res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: { message: `Could not reach ${target} (${err.message}). Is the model server running?` } }))
        }
      })
    },
  }
}

/**
 * Piano relay (DEVELOPMENT ONLY): the browser tab that has the piano connected (e.g. a Mac)
 * sends every note to the dev server over Vite's existing websocket, and the server forwards
 * it to every other open KeyQuest page (the headset). Works only with `npm run dev`; the
 * shipped app reads the piano directly over Web MIDI on the headset (USB-C).
 */
function pianoRelay(): Plugin {
  return {
    name: 'keyquest-piano-relay',
    apply: 'serve',
    configureServer(server) {
      const broadcastPeers = () => server.ws.send('keyquest:peers', { count: server.ws.clients.size })
      server.ws.on('connection', (socket) => {
        setTimeout(broadcastPeers, 100)
        socket.on('close', () => setTimeout(broadcastPeers, 100))
      })
      server.ws.on('keyquest:hello', () => broadcastPeers())
      server.ws.on('keyquest:midi', (data, sender) => {
        for (const client of server.ws.clients) {
          if (client !== sender) client.send('keyquest:midi', data)
        }
      })
    },
  }
}

/**
 * Headset log (DEVELOPMENT ONLY): saves the overlay-steadiness numbers the headset sends while in
 * mixed reality (see src/mr/headsetDiag.ts) to headset.log, which git ignores.
 */
function headsetLog(): Plugin {
  return {
    name: 'keyquest-headset-log',
    apply: 'serve',
    configureServer(server) {
      const file = resolve(server.config.root, 'headset.log')
      server.ws.on('keyquest:diag', (data) => {
        const line = JSON.stringify(data)
        if (!line || line.length > 1000) return
        if (existsSync(file) && statSync(file).size > 1_000_000) writeFileSync(file, '')
        appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
      })
    },
  }
}

/**
 * Offline support for the production build: emits /sw.js, a small service worker that
 * precaches the app shell and every built JS/CSS file, then serves them cache-first. Pages
 * load network-first (so updates arrive) and fall back to the cached page offline.
 * The Quest emulator (iwer, desktop testing only) is left out of the precache. Build only:
 * `npm run dev` never registers a service worker.
 */
const PUBLIC_PRECACHE = ['manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']

function offlineServiceWorker(): Plugin {
  let base = '/'
  return {
    name: 'keyquest-offline-sw',
    apply: 'build',
    configResolved(config) {
      base = config.base.endsWith('/') ? config.base : `${config.base}/`
    },
    generateBundle(_options, bundle) {
      const files = new Set<string>(PUBLIC_PRECACHE)
      for (const item of Object.values(bundle)) {
        if (item.fileName.endsWith('.map')) continue
        if (item.type === 'chunk' && item.moduleIds.some((id) => /[\\/]node_modules[\\/](iwer|@iwer)[\\/]/.test(id))) continue
        files.add(item.fileName)
      }
      // The page is cached as the site root: hosts such as Cloudflare Pages redirect /index.html
      // to /, and browsers refuse a redirected response when it answers a page load.
      const precache = [base, ...[...files].sort().map((f) => base + f)]
      let hash = 0
      for (const ch of precache.join('|')) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0
      const cacheName = `keyquest-${(hash >>> 0).toString(36)}`
      const source = `// Generated by vite.config.ts (offlineServiceWorker). Do not edit.
const CACHE = ${JSON.stringify(cacheName)}
const INDEX = ${JSON.stringify(base)}
const ASSETS = ${JSON.stringify(base + 'assets/')}
const PRECACHE = ${JSON.stringify(precache)}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('keyquest-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) return

  if (request.mode === 'navigate') {
    // Network first so a new release shows up; the cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(INDEX, copy))
          }
          return response
        })
        .catch(() => caches.match(INDEX)),
    )
    return
  }

  // Hashed build files never change: cache first, and keep anything new under /assets/.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request).then((response) => {
          if (response.ok && url.pathname.startsWith(ASSETS)) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})
`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const museUrl = env.MUSE_URL || 'http://127.0.0.1:8000/v1'
  const ollamaUrl = env.OLLAMA_URL || 'http://127.0.0.1:11434/v1'
  // Prefer a Homebrew mkcert (brew install mkcert); otherwise the plugin downloads one.
  const localMkcert = env.MKCERT_PATH || ['/opt/homebrew/bin/mkcert', '/usr/local/bin/mkcert'].find((p) => existsSync(p))
  const proxy = {
    '/api/muse': aiProxy('/api/muse', museUrl),
    '/api/ollama': aiProxy('/api/ollama', ollamaUrl),
  }

  return {
    plugins: [react(), mkcert(localMkcert ? { mkcertPath: localMkcert } : {}), pianoRelay(), headsetLog(), offlineServiceWorker()],
    resolve: { dedupe: ['three', 'react', 'react-dom'] },
    // Pre-bundle the 3D/XR libraries at startup, so opening mixed reality the first time
    // doesn't make the dev server reload the page.
    optimizeDeps: {
      include: ['three', '@react-three/fiber', '@react-three/drei', '@react-three/xr', 'iwer', '@iwer/devui', '@iwer/sem'],
    },
    build: { chunkSizeWarningLimit: 2500 },
    define: {
      __AI_PROXY_TARGETS__: JSON.stringify(command === 'serve' ? { muse: museUrl, ollama: ollamaUrl } : { muse: '', ollama: '' }),
    },
    // host: true makes the dev server reachable from the headset at https://<Mac IP>:5174
    server: { host: true, port: 5174, strictPort: true, open: true, proxy },
    preview: { host: true, port: 5174, strictPort: true },
  }
})
