/**
 * OpenAI-compatible client for local models (MUSE or Ollama).
 *
 * Requests go to the page's own origin under /api/muse or /api/ollama, and the Vite dev
 * server proxies them to the Mac's local model servers (see vite.config.ts).
 */

export type Provider = 'ollama' | 'muse'

export interface ProviderInfo {
  id: Provider
  label: string
  basePath: string
}

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  muse: { id: 'muse', label: 'MUSE', basePath: '/api/muse' },
  ollama: { id: 'ollama', label: 'Ollama', basePath: '/api/ollama' },
}

export const PROVIDER_ORDER: Provider[] = ['muse', 'ollama']

export function isProvider(value: unknown): value is Provider {
  return value === 'ollama' || value === 'muse'
}

export type ChatRole = 'system' | 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

export type LocalAiErrorKind = 'network' | 'http' | 'timeout' | 'aborted' | 'parse' | 'empty'

export class LocalAiError extends Error {
  readonly kind: LocalAiErrorKind
  readonly status?: number

  constructor(kind: LocalAiErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'LocalAiError'
    this.kind = kind
    this.status = status
  }
}

/** Short, user-facing description of any error thrown by this module (or anything else). */
export function describeAiError(error: unknown): string {
  if (error instanceof LocalAiError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}

const DEFAULT_TIMEOUT_MS = 120_000

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
}

async function requestJson<T>(provider: Provider, path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options
  const info = PROVIDERS[provider]
  const controller = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onExternalAbort = () => controller.abort()
  signal?.addEventListener('abort', onExternalAbort, { once: true })

  let response: Response
  try {
    response = await fetch(`${info.basePath}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new LocalAiError('timeout', `${info.label} did not answer within ${Math.round(timeoutMs / 1000)} s.`)
    }
    if (signal?.aborted) {
      throw new LocalAiError('aborted', 'Request cancelled.')
    }
    throw new LocalAiError(
      'network',
      `Could not reach the ${info.label} proxy (${describeAiError(error)}). Is "npm run dev" still running?`,
    )
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onExternalAbort)
  }

  const text = await response.text()
  if (!response.ok) {
    throw new LocalAiError('http', `${info.label} returned HTTP ${response.status}: ${extractErrorMessage(text)}`, response.status)
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new LocalAiError('parse', `${info.label} sent a response that is not JSON: ${truncate(text, 120)}`)
  }
}

function extractErrorMessage(body: string): string {
  if (!body.trim()) return 'empty response'
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown; detail?: unknown }
    const err = parsed.error
    if (typeof err === 'string') return err
    if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
      return (err as { message: string }).message
    }
    if (typeof parsed.message === 'string') return parsed.message
    if (typeof parsed.detail === 'string') return parsed.detail
  } catch {
    // not JSON, fall through
  }
  return truncate(body, 160)
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

interface ModelsResponse {
  data?: Array<{ id?: string }>
  models?: Array<{ name?: string; model?: string }>
}

/** Lists models via the OpenAI-compatible GET /models endpoint. */
export async function listModels(provider: Provider, signal?: AbortSignal): Promise<string[]> {
  const result = await requestJson<ModelsResponse>(provider, '/models', { timeoutMs: 10_000, signal })
  const ids = new Set<string>()
  for (const entry of result.data ?? []) if (entry.id) ids.add(entry.id)
  for (const entry of result.models ?? []) {
    const name = entry.name ?? entry.model
    if (name) ids.add(name)
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

export interface ConnectionReport {
  ok: boolean
  latencyMs: number
  models: string[]
  modelAvailable: boolean
  message: string
}

/** Checks that the proxy and model server answer, and whether `model` is installed. */
export async function testConnection(provider: Provider, model: string): Promise<ConnectionReport> {
  const label = PROVIDERS[provider].label
  const started = performance.now()
  try {
    const models = await listModels(provider)
    const latencyMs = Math.round(performance.now() - started)
    const modelAvailable = models.length === 0 || models.some((m) => matchesModel(m, model))
    let message: string
    if (models.length === 0) {
      message = `${label} is reachable (${latencyMs} ms) but listed no models.`
    } else if (modelAvailable) {
      message = `${label} is reachable (${latencyMs} ms). Model "${model}" is ready.`
    } else {
      message = `${label} is reachable (${latencyMs} ms), but "${model}" was not found. Pick one of: ${models.slice(0, 6).join(', ')}`
    }
    return { ok: modelAvailable, latencyMs, models, modelAvailable, message }
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      models: [],
      modelAvailable: false,
      message: describeAiError(error),
    }
  }
}

/** Ollama lists "llama3.2:latest" while users usually type "llama3.2". */
function matchesModel(listed: string, wanted: string): boolean {
  const a = listed.trim().toLowerCase()
  const b = wanted.trim().toLowerCase()
  return a === b || a === `${b}:latest` || a.split('/').pop() === b
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null }; text?: string }>
}

export interface ChatOptions {
  provider: Provider
  model: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

/** POST /chat/completions and return the assistant text with any <think> block removed. */
export async function chatCompletion({
  provider,
  model,
  messages,
  temperature = 0.4,
  maxTokens = 600,
  signal,
}: ChatOptions): Promise<string> {
  if (!model.trim()) {
    throw new LocalAiError('http', `No model selected for ${PROVIDERS[provider].label}. Set one in Settings.`)
  }
  const result = await requestJson<ChatCompletionResponse>(provider, '/chat/completions', {
    method: 'POST',
    body: { model: model.trim(), messages, temperature, max_tokens: maxTokens, stream: false },
    signal,
  })
  const choice = result.choices?.[0]
  const raw = choice?.message?.content ?? choice?.text ?? ''
  const content = stripReasoning(raw).trim()
  if (!content) {
    throw new LocalAiError('empty', `${PROVIDERS[provider].label} returned an empty answer. Try a different model.`)
  }
  return content
}

/** Removes reasoning traces that some local models (DeepSeek-R1, Qwen3…) put in the content. */
export function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '')
}
