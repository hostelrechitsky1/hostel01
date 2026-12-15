import { getInstalledAppResidents } from './_app-installs.js'
import { getFirestoreDocument } from './_resident-firestore.js'

const reply = (status, body) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' },
})

export default async (request) => {
  if (request.method !== 'GET') return reply(405, { error: 'Method not allowed' })

  const token = request.headers.get('Authorization')?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1]
  const email = request.headers.get('X-Manager-Email')
  if (!token || !email || email.length > 254 || !/^[^\s/@]+@[^\s/@]+$/.test(email)) {
    return reply(401, { error: 'Verify with Google to see app downloads.' })
  }

  try {
    // Firestore checks the signed Google identity matches the document ID.
    const access = await getFirestoreDocument('bookingManagers', email, ['role'], { idToken: token })
    if (access?.fields?.role?.stringValue !== 'booking-manager') {
      return reply(403, { error: 'This account cannot see app downloads.' })
    }
    return reply(200, { installs: await getInstalledAppResidents() })
  } catch (error) {
    console.error('manager-app-installs failed', error)
    return reply(500, { error: 'Could not load app downloads.' })
  }
}
