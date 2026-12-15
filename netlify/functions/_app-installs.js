import { getStore } from '@netlify/blobs'
import { getStudentPushRecord } from './_push-subscriptions.js'

const STORE_NAME = 'resident-app-installs'

const store = () => getStore({ name: STORE_NAME, consistency: 'strong' })
const safeStudentKey = (studentId) => Buffer.from(studentId).toString('base64url')
const installKey = (studentId) => `install/${safeStudentKey(studentId)}`

export const normalizeInstallPlatform = (value) => {
  if (value === 'ios' || value === 'android' || value === 'desktop') {
    return value
  }
  return 'desktop'
}

export const normalizeInstallSource = (value) => (
  value === 'appinstalled' ? 'appinstalled' : 'standalone'
)

export const recordResidentAppInstall = async (studentId, { platform, source } = {}) => {
  const key = installKey(studentId)
  const installs = store()
  const now = Date.now()
  const record = {
    studentId,
    platform: normalizeInstallPlatform(platform),
    source: normalizeInstallSource(source),
    installedAt: now,
  }
  await installs.setJSON(key, record, { onlyIfNew: true })
}

export const getInstalledAppResidents = async () => {
  const registry = store()
  const keys = []
  for await (const page of registry.list({ prefix: 'install/', paginate: true })) {
    keys.push(...page.blobs.map(({ key }) => key))
  }

  const installs = []

  for (let index = 0; index < keys.length; index += 8) {
    const batch = await Promise.all(keys.slice(index, index + 8).map(async (key) => {
      const record = await registry.get(key, { type: 'json' })
      if (!record?.studentId) return null
      const pushRecord = await getStudentPushRecord(record.studentId)

      return {
        studentId: record.studentId,
        platform: normalizeInstallPlatform(record.platform),
        installedAt: typeof record.installedAt === 'number'
          ? record.installedAt
          : (typeof record.lastSeenAt === 'number' ? record.lastSeenAt : 0),
        pushEnabled: Boolean(Array.isArray(pushRecord?.subscriptions) && pushRecord.subscriptions.length > 0),
      }
    }))
    installs.push(...batch.filter(Boolean))
  }

  return installs
}
