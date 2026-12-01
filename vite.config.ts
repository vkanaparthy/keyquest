import { defineConfig, loadEnv, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The browser never calls the model servers directly. It calls /api/muse or /api/ollama on
 * the Vite dev server, which forwards to the local OpenAI-compatible endpoints. This avoids
 * CORS problems and keeps the model URLs out of the browser bundle.
 *
 * Web MIDI needs a secure context; http://localhost already counts as one, so no HTTPS
 * certificate is needed.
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const museUrl = env.MUSE_URL || 'http://127.0.0.1:8000/v1'
  const ollamaUrl = env.OLLAMA_URL || 'http://127.0.0.1:11434/v1'
  const proxy = {
    '/api/muse': aiProxy('/api/muse', museUrl),
    '/api/ollama': aiProxy('/api/ollama', ollamaUrl),
  }

  return {
    plugins: [react()],
    define: {
      __AI_PROXY_TARGETS__: JSON.stringify({ muse: museUrl, ollama: ollamaUrl }),
    },
    server: { port: 5174, strictPort: true, open: true, proxy },
    preview: { port: 5174, strictPort: true, proxy },
  }
})
