import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import mkcert from 'vite-plugin-mkcert'
import { existsSync } from 'node:fs'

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
 * Piano relay: the browser tab that has the piano connected (the Mac) sends every note to
 * the dev server over Vite's existing websocket, and the server forwards it to every other
 * open KeyQuest page (the headset). Nothing extra to install; works only with `npm run dev`.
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

export default defineConfig(({ mode }) => {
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
    plugins: [react(), mkcert(localMkcert ? { mkcertPath: localMkcert } : {}), pianoRelay()],
    resolve: { dedupe: ['three', 'react', 'react-dom'] },
    // Pre-bundle the 3D/XR libraries at startup, so opening mixed reality the first time
    // doesn't make the dev server reload the page.
    optimizeDeps: {
      include: ['three', '@react-three/fiber', '@react-three/drei', '@react-three/xr', 'iwer', '@iwer/devui', '@iwer/sem'],
    },
    build: { chunkSizeWarningLimit: 2500 },
    define: {
      __AI_PROXY_TARGETS__: JSON.stringify({ muse: museUrl, ollama: ollamaUrl }),
    },
    // host: true makes the dev server reachable from the headset at https://<Mac IP>:5174
    server: { host: true, port: 5174, strictPort: true, open: true, proxy },
    preview: { host: true, port: 5174, strictPort: true, proxy },
  }
})
