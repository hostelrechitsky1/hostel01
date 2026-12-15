import { getStore } from '@netlify/blobs'
import { createECDH } from 'node:crypto'

const STORE_NAME = 'resident-push-subscriptions'
const MAX_SUBSCRIPTIONS_PER_STUDENT = 5
const MAX_ENDPOINT_LENGTH = 2000
const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com'])
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']
const BASE64URL = /^[A-Za-z0-9_-]+$/

const readEnv = (name) => (globalThis.Netlify?.env?.get?.(name) ?? process.env[name] ?? '').trim()

const store = () => getStore({ name: STORE_NAME, consistency: 'strong' })
const safeStudentKey = (studentId) => Buffer.from(studentId).toString('base64url')
const studentKey = (studentId) => `student/${safeStudentKey(studentId)}`
const normalizeLanguage = (language) => (language === 'ru' ? 'ru' : 'en')

export const getVapidConfig = () => ({
  publicKey: readEnv('VAPID_PUBLIC_KEY'),
  privateKey: readEnv('VAPID_PRIVATE_KEY'),
  subject: readEnv('VAPID_SUBJECT') || 'mailto:admin@hostelone.app',
})

export const getVapidPublicKey = () => getVapidConfig().publicKey

const isBase64Key = (value, length) => (
  value.length === Math.ceil(length * 4 / 3) && BASE64URL.test(value) && Buffer.from(value, 'base64url').length === length
)

export const isPushConfigured = () => {
  const { publicKey, privateKey, subject } = getVapidConfig()
  if (!isBase64Key(privateKey, 32) || !isBase64Key(publicKey, 65) || !/^(mailto:|https:\/\/).+/.test(subject)) return false
  try {
    const sender = createECDH('prime256v1')
    sender.setPrivateKey(privateKey, 'base64url')
    return sender.getPublicKey('base64url') === publicKey
  } catch {
    return false
  }
}

export const normalizePushEndpoint = (raw) => {
  const endpoint = typeof raw === 'string' ? raw.trim() : ''
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return null
  try {
    const url = new URL(endpoint)
    const supportedHost = PUSH_HOSTS.has(url.hostname) || PUSH_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))
    return url.protocol === 'https:' && supportedHost && !url.port && !url.username && !url.password && !url.hash
      ? url.toString()
      : null
  } catch {
    return null
  }
}

export const validatePushSubscription = (raw) => {
  if (!raw || typeof raw !== 'object') return null
  const endpoint = normalizePushEndpoint(raw.endpoint)
  if (!endpoint) return null

  const keys = raw.keys
  if (!keys || typeof keys !== 'object') return null
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : ''
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : ''
  if (!isBase64Key(p256dh, 65) || Buffer.from(p256dh, 'base64url')[0] !== 4 || !isBase64Key(auth, 16)) return null

  return {
    endpoint,
    expirationTime: null,
    keys: { p256dh, auth },
  }
}

export const getStudentPushRecord = async (studentId) => (
  store().get(studentKey(studentId), { type: 'json' })
)

export const getStudentPushStatus = async (studentId, endpoint) => {
  const configured = isPushConfigured()
  const vapidPublicKey = configured ? getVapidPublicKey() : ''
  const record = await getStudentPushRecord(studentId)
  const subscriptions = Array.isArray(record?.subscriptions) ? record.subscriptions : []
  const normalizedEndpoint = normalizePushEndpoint(endpoint)
  const deviceSubscribed = normalizedEndpoint
    ? subscriptions.some((item) => item?.endpoint === normalizedEndpoint)
    : false

  return {
    configured,
    vapidPublicKey,
    enabled: subscriptions.length > 0,
    deviceSubscribed,
    deviceCount: subscriptions.length,
  }
}

const editStudentSubscriptions = async (studentId, edit, language) => {
  const registry = store()
  const key = studentKey(studentId)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await registry.getWithMetadata(key, { type: 'json' })
    if (current && !current.etag) throw new Error('Missing push subscription revision')
    const existing = Array.isArray(current?.data?.subscriptions) ? current.data.subscriptions : []
    const subscriptions = edit(existing)
    if (subscriptions === existing) return existing
    const result = await registry.setJSON(key, {
      studentId,
      language: normalizeLanguage(language ?? current?.data?.language),
      subscriptions,
      updatedAt: Date.now(),
    }, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true })
    if (result.modified) return subscriptions
  }
  throw new Error('Could not update push subscriptions. Try again.')
}

export const upsertStudentPushSubscription = async (studentId, rawSubscription, language = 'en') => {
  const normalized = validatePushSubscription(rawSubscription)
  if (!normalized) return null
  const entry = { ...normalized, language: normalizeLanguage(language), updatedAt: Date.now() }
  return editStudentSubscriptions(studentId, (existing) => [
    entry, ...existing.filter((item) => item?.endpoint && item.endpoint !== normalized.endpoint),
  ].slice(0, MAX_SUBSCRIPTIONS_PER_STUDENT), language)
}

export const pruneExpiredPushEndpoints = async (studentId, expiredEndpoints) => {
  if (expiredEndpoints.length === 0) return
  const excluded = new Set(expiredEndpoints)
  await editStudentSubscriptions(studentId, (existing) => {
    const remaining = existing.filter((item) => item?.endpoint && !excluded.has(item.endpoint))
    return remaining.length === existing.length ? existing : remaining
  })
}

export const removeStudentPushSubscription = async (studentId, endpoint) => {
  const normalized = normalizePushEndpoint(endpoint)
  if (normalized) await pruneExpiredPushEndpoints(studentId, [normalized])
}

export const listAllPushSubscriptions = async () => {
  const keys = []
  for await (const page of store().list({ prefix: 'student/', paginate: true })) {
    page.blobs.forEach((blob) => keys.push(blob.key))
  }

  const dedupedByEndpoint = new Map()
  for (let index = 0; index < keys.length; index += 8) {
    const records = await Promise.all(
      keys.slice(index, index + 8).map((key) => store().get(key, { type: 'json' }))
    )

    for (const record of records) {
      if (!record || !Array.isArray(record.subscriptions)) continue
      const recordLanguage = normalizeLanguage(record.language)
      for (const subscription of record.subscriptions) {
        const normalized = validatePushSubscription(subscription)
        if (!normalized) continue
        if (!dedupedByEndpoint.has(normalized.endpoint)) {
          dedupedByEndpoint.set(normalized.endpoint, {
            studentId: record.studentId,
            endpoint: normalized.endpoint,
            subscription: normalized,
            language: normalizeLanguage(subscription.language ?? recordLanguage),
          })
        }
      }
    }
  }

  return [...dedupedByEndpoint.values()]
}
