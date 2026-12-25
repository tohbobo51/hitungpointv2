import { createHash, createPrivateKey, createPublicKey, createSign, randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getBinderPayConfig } from '@/lib/binderpay'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

const sha256Hex = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * Khusus OWNER. Menguji kredensial BinderPay tanpa membocorkan secret:
 * menampilkan public key turunan dari private key (aman dibagikan) dan mencoba beberapa
 * variasi tanda tangan pada endpoint baca (daftar payment link) agar terlihat mana yang diterima.
 */
export async function GET() {
  const me = await memberSession()
  if (me?.role !== 'OWNER') return NextResponse.json({ error: 'Khusus owner.' }, { status: 403 })

  let config
  try { config = getBinderPayConfig() } catch (error) {
    return NextResponse.json({ ok: false, problem: error instanceof Error ? error.message : 'Konfigurasi tidak lengkap.' })
  }

  let keyInfo: Record<string, unknown>
  try {
    const priv = createPrivateKey(config.privateKey)
    const pub = createPublicKey(priv)
    const details = pub.asymmetricKeyDetails
    keyInfo = {
      type: priv.asymmetricKeyType,
      modulusLength: details?.modulusLength,
      derivedPublicKeyPem: pub.export({ type: 'spki', format: 'pem' }).toString().trim().split('\n'),
      derivedPublicKeySha256: createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex'),
    }
  } catch (error) {
    return NextResponse.json({ ok: false, problem: 'BINDERPAY_PRIVATE_KEY tidak bisa dibaca sebagai private key PEM.', detail: error instanceof Error ? error.message : '' })
  }

  const base = '/v1.0/payment-links'
  const query = '?page=1&per_page=1'
  const now = new Date()
  const iso = now.toISOString()
  const timestamps: Record<string, string> = {
    'utc+00:00': iso.replace(/\.\d{3}Z$/, '+00:00'),
    'jakarta+07:00': new Date(now.getTime() + 7 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+07:00'),
    'zulu-ms': iso,
  }
  const variants: { name: string; ts: string; signPath: string; bodyForHash: string }[] = []
  for (const [tsName, ts] of Object.entries(timestamps)) {
    for (const [pathName, signPath] of [['path', base], ['path+query', base + query]] as const) {
      for (const [hashName, bodyForHash] of [['hash-empty', ''], ['hash-{}', '{}']] as const) {
        variants.push({ name: `${tsName} | ${pathName} | ${hashName}`, ts, signPath, bodyForHash })
      }
    }
  }

  const hosts = ['https://api.binderpay.id', 'https://api-sandbox.binderpay.id']
  const jobs = hosts.flatMap((host) => variants
    .filter((variant) => variant.name.startsWith('utc+00:00') && variant.name.includes('| path |'))
    .map((variant) => ({ host, variant })))
  const results = await Promise.all(jobs.map(async ({ host, variant }) => {
    try {
      const signer = createSign('RSA-SHA256')
      signer.update(`GET:${variant.signPath}:${sha256Hex(variant.bodyForHash)}:${variant.ts}`, 'utf8')
      signer.end()
      const response = await fetch(`${host}${base}${query}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'X-TIMESTAMP': variant.ts,
          'X-SIGNATURE': signer.sign(config.privateKey, 'base64'),
          'X-PARTNER-ID': config.partnerId,
          'X-EXTERNAL-ID': randomUUID(),
          'CHANNEL-ID': config.channelId,
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      })
      const body = await response.json().catch(() => null) as { responseCode?: string; responseMessage?: string } | null
      return { host, variant: variant.name, http: response.status, code: body?.responseCode ?? null, message: body?.responseMessage ?? null }
    } catch (error) {
      return { host, variant: variant.name, error: error instanceof Error ? error.message : 'gagal' }
    }
  }))

  return NextResponse.json({
    ok: true,
    apiBase: config.apiBase,
    partnerIdPreview: `${config.partnerId.slice(0, 2)}…(${config.partnerId.length} karakter)`,
    channelId: config.channelId,
    callbackPath: config.callbackPath,
    key: keyInfo,
    accepted: results.filter((r) => 'http' in r && r.http === 200).map((r) => `${r.host} | ${r.variant}`),
    results,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
