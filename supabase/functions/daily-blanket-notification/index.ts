// supabase/functions/daily-blanket-notification/index.ts
// Sends daily summaries, blanket change alerts and severe weather alerts.
// Run it HOURLY: each user's local time decides what they are due.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { forecastParams, parseForecast } from '../_shared/forecast.js'
import { planNotifications } from '../_shared/notifications.js'
import { settingsFromDb, horseFromDb, blanketFromDb, linerFromDb } from '../_shared/caseConversion.js'

const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID')!
const ONESIGNAL_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CRON_SECRET = Deno.env.get('CRON_SECRET')

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

async function fetchWeather(lat: number, lng: number) {
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${forecastParams(lat, lng)}`)
  if (!response.ok) throw new Error(`Open-Meteo API error: ${response.status}`)
  return parseForecast(await response.json())
}

async function loadRows(table: string, userId: string) {
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .eq('user_id', userId)
    .order(table === 'notification_state' ? 'key' : 'created_at')
  if (error) throw error
  return data
}

// Returns whether OneSignal accepted it for at least one device
async function sendPush(userId: string, push: { title: string; body: string; tag: string }) {
  const response = await fetch('https://onesignal.com/api/v1/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Basic ${ONESIGNAL_API_KEY}`
    },
    body: JSON.stringify({
      app_id: ONESIGNAL_APP_ID,
      include_aliases: { external_id: [userId] },
      target_channel: 'push',
      headings: { en: push.title },
      contents: { en: push.body },
      web_push_topic: push.tag
    })
  })
  const result = await response.json()
  // OneSignal answers 200 with an empty id when the user has no subscribed device
  if (!response.ok || !result.id) {
    console.error(`Push not sent to ${userId}:`, JSON.stringify(result))
    return false
  }
  return true
}

Deno.serve(async (req) => {
  const authHeader = req.headers.get('Authorization')
  if (authHeader !== `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` &&
      !(CRON_SECRET && authHeader === `Bearer ${CRON_SECRET}`)) {
    return new Response('Unauthorized', { status: 401 })
  }

  const { data: users, error: usersError } = await supabase
    .from('user_settings')
    .select('*')
    .or('notifications_daily_summary.eq.true,notifications_blanket_change.eq.true,notifications_severe_weather.eq.true')
    .not('location_lat', 'is', null)
    .not('location_lng', 'is', null)

  if (usersError) {
    console.error('Job failed:', usersError)
    return Response.json({ success: false, error: usersError.message }, { status: 500 })
  }

  let sent = 0
  let notSent = 0
  let errors = 0

  for (const row of users) {
    const userId = row.user_id
    try {
      const [weather, horses, blankets, liners, stateRows] = await Promise.all([
        fetchWeather(row.location_lat, row.location_lng),
        loadRows('horses', userId),
        loadRows('blankets', userId),
        loadRows('liners', userId),
        loadRows('notification_state', userId)
      ])
      if (horses.length === 0) continue

      const now = Date.now()
      const { pushes, clear } = planNotifications(
        {
          settings: settingsFromDb(row),
          horses: horses.map(horseFromDb),
          blankets: blankets.map(blanketFromDb),
          liners: liners.map(linerFromDb)
        },
        weather,
        new Map(stateRows.map((s) => [s.key, { value: s.value, sentAt: Date.parse(s.sent_at) }])),
        now
      )

      if (clear.length > 0) {
        const { error } = await supabase
          .from('notification_state').delete().eq('user_id', userId).in('key', clear)
        if (error) throw error
      }

      for (const push of pushes) {
        if (!await sendPush(userId, push)) {
          notSent++
          continue
        }
        sent++
        const { error } = await supabase.from('notification_state').upsert(
          push.state.map((s: { key: string; value: string }) => ({
            ...s, user_id: userId, sent_at: new Date(now).toISOString()
          }))
        )
        if (error) throw error
      }
    } catch (err) {
      console.error(`Error processing user ${userId}:`, err)
      errors++
    }
  }

  return Response.json({ success: errors === 0, users: users.length, sent, notSent, errors })
})
