import { verifyResidentIdentity } from './_reminder-preferences.js'
import { recordResidentAppInstall } from './_app-installs.js'

const reply = (status, body) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' },
})

export default async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' })

  try {
    const payload = await request.json()
    const student = await verifyResidentIdentity(payload)
    if (!student) return reply(403, { error: 'Please sign in again to record app installation.' })

    await recordResidentAppInstall(student.id, {
      platform: payload.platform,
      source: payload.source,
    })

    return reply(200, { ok: true })
  } catch (error) {
    console.error('resident-app-install failed', error)
    return reply(500, { error: 'Could not record app installation.' })
  }
}
