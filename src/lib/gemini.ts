// ============================================================
// Klien Gemini bersama: retry otomatis saat model sibuk (503),
// fallback model, dan pesan error yang jelas (bukan selalu "API key").
// ============================================================

export interface GeminiPart {
  text?: string
  inlineData?: { mimeType: string; data: string }
}

export type GeminiErrorCode =
  | 'NO_KEY'
  | 'BAD_KEY'
  | 'QUOTA'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'BUSY'
  | 'UPSTREAM'

export class GeminiError extends Error {
  constructor(
    public code: GeminiErrorCode,
    message: string,
    public status: number
  ) {
    super(message)
    this.name = 'GeminiError'
  }
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

function modelList(): string[] {
  const primary = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim()
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  return Array.from(new Set([primary, ...fallbacks]))
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function classify(status: number, body: string): GeminiErrorCode {
  const text = body.toLowerCase()
  if (status === 401 || status === 403) return 'BAD_KEY'
  if (status === 400 && (text.includes('api_key') || text.includes('api key'))) return 'BAD_KEY'
  if (status === 429) return 'QUOTA'
  if (status === 404) return 'NOT_FOUND'
  if (status === 503) return 'BUSY'
  if (status === 400) return 'BAD_REQUEST'
  return 'UPSTREAM'
}

function friendlyMessage(code: GeminiErrorCode, status: number): string {
  switch (code) {
    case 'NO_KEY':
      return 'GEMINI_API_KEY belum diisi di server. Tambahkan di Environment Variables Vercel lalu redeploy.'
    case 'BAD_KEY':
      return 'API key Gemini tidak valid atau tidak punya akses. Periksa GEMINI_API_KEY di Vercel (harus kunci dari Google AI Studio).'
    case 'QUOTA':
      return 'Kuota Gemini habis atau terlalu sering dipakai. Coba lagi beberapa saat.'
    case 'NOT_FOUND':
      return `Model Gemini tidak ditemukan. Periksa GEMINI_MODEL di Vercel (default ${DEFAULT_GEMINI_MODEL}).`
    case 'BAD_REQUEST':
      return `Permintaan ditolak Gemini (kode ${status}). Coba kecilkan gambar lalu ulangi.`
    case 'BUSY':
      return 'Model AI sedang sibuk (kode 503). API key Anda tidak bermasalah — coba lagi beberapa saat.'
    default:
      return `Gemini tidak merespons (kode ${status}). Coba lagi beberapa saat.`
  }
}

async function callModel(
  model: string,
  apiKey: string,
  system: string,
  parts: GeminiPart[],
  timeoutMs: number
): Promise<{ text: string; model: string }> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }
  )

  const raw = await response.text()
  if (!response.ok) {
    const code = classify(response.status, raw)
    throw new GeminiError(code, friendlyMessage(code, response.status), response.status)
  }

  let completion: unknown
  try {
    completion = JSON.parse(raw)
  } catch {
    throw new GeminiError('UPSTREAM', 'Balasan Gemini bukan JSON yang valid.', 502)
  }

  const partsOut: Array<{ text?: string; thought?: boolean }> =
    (completion as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> })
      ?.candidates?.[0]?.content?.parts ?? []
  const text = partsOut
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')

  return { text, model }
}

/**
 * Kirim permintaan JSON ke Gemini dengan retry (3x per model) dan fallback model.
 * - 503/5xx/429 → dicoba ulang dengan jeda.
 * - 404 → lanjut ke model fallback.
 * - API key salah → langsung gagal dengan pesan yang jelas.
 */
export async function generateJson(
  system: string,
  parts: GeminiPart[],
  options: { timeoutMs?: number; maxAttempts?: number } = {}
): Promise<{ text: string; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    throw new GeminiError('NO_KEY', friendlyMessage('NO_KEY', 500), 500)
  }

  const timeoutMs = options.timeoutMs ?? 90_000
  const maxAttempts = options.maxAttempts ?? 3
  const models = modelList()
  let lastError: GeminiError | null = null

  for (const model of models) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await callModel(model, apiKey, system, parts, timeoutMs)
      } catch (error) {
        if (!(error instanceof GeminiError)) throw error
        if (error.code === 'BAD_KEY' || error.code === 'NO_KEY') throw error
        lastError = error
        if (error.code === 'NOT_FOUND') break // coba model fallback berikutnya
        if (attempt < maxAttempts) await sleep(700 * attempt)
      }
    }
  }

  throw lastError ?? new GeminiError('UPSTREAM', friendlyMessage('UPSTREAM', 502), 502)
}

/** Ambil objek JSON pertama dari teks AI (buang code fence / teks pengantar) */
export function extractJson(text: string): unknown | null {
  if (!text) return null
  let raw = text.trim()
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
}
