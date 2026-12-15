// Adapted from Ticker D1 quotas. Only Cloudflare supplies the client IP.
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const STORAGE_RETRY_SECONDS = 60

function unavailable(now = Date.now()) {
  return Response.json(
    {
      code: 'RATE_LIMIT_UNAVAILABLE',
      error: "This demo's usage protection is temporarily unavailable. Please try again shortly.",
      retryAfter: STORAGE_RETRY_SECONDS,
      resetAt: new Date(now + STORAGE_RETRY_SECONDS * 1_000).toISOString(),
    },
    {
      status: 503,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(STORAGE_RETRY_SECONDS),
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

function limited(resetAt, now) {
  const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1_000))
  const unit = retryAfter < 60 ? 'second' : retryAfter < 3_600 ? 'minute' : 'hour'
  const amount = Math.ceil(retryAfter / (unit === 'second' ? 1 : unit === 'minute' ? 60 : 3_600))
  return Response.json(
    {
      code: 'RATE_LIMIT_EXCEEDED',
      error: `You've reached this demo's usage limit for your network. Please try again in ${amount} ${unit}${amount === 1 ? '' : 's'}.`,
      retryAfter,
      resetAt: new Date(resetAt).toISOString(),
    },
    {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(retryAfter),
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

/** One transaction reserves both quotas, so concurrent requests cannot overspend either window. */
export async function enforceIpRateLimitWithDb(db, request, bucket, policy, now = Date.now()) {
  try {
    const ip = request.headers.get('CF-Connecting-IP')
    if (
      !db ||
      !ip ||
      !/^[a-z\d][a-z\d:_-]{0,63}$/i.test(bucket) ||
      !Number.isSafeInteger(now) ||
      now < 0 ||
      !Number.isSafeInteger(policy.minute) ||
      policy.minute < 1 ||
      (policy.day !== undefined && (!Number.isSafeInteger(policy.day) || policy.day < 1))
    ) {
      return unavailable()
    }

    // Store neither the IP nor its forwarding headers. Bucket is included to isolate route quotas.
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([ip, bucket])),
    )
    const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const minuteWindow = Math.floor(now / MINUTE_MS) * MINUTE_MS
    const dayWindow = Math.floor(now / DAY_MS) * DAY_MS
    const dayLimit = policy.day ?? Number.MAX_SAFE_INTEGER

    const results = await db.batch([
      // The expiry index bounds both the scan and deletion work per request.
      db
        .prepare(
          `DELETE FROM demo_ip_rate_limits WHERE key IN (
        SELECT key FROM demo_ip_rate_limits WHERE expires_at <= ? ORDER BY expires_at LIMIT 100
      )`,
        )
        .bind(now),
      db
        .prepare(
          `INSERT INTO demo_ip_rate_limits
        (key, minute_window, minute_count, day_window, day_count, expires_at)
        VALUES (?, ?, 1, ?, 1, ?)
        ON CONFLICT(key) DO UPDATE SET
          minute_count = CASE WHEN excluded.minute_window > minute_window THEN 1 ELSE minute_count + 1 END,
          minute_window = MAX(minute_window, excluded.minute_window),
          day_count = CASE WHEN excluded.day_window > day_window THEN 1 ELSE day_count + 1 END,
          day_window = MAX(day_window, excluded.day_window),
          expires_at = MAX(expires_at, excluded.expires_at)
        WHERE (minute_window < excluded.minute_window OR minute_count < ?)
          AND (day_window < excluded.day_window OR day_count < ?)
        RETURNING key`,
        )
        .bind(key, minuteWindow, dayWindow, dayWindow + DAY_MS, policy.minute, dayLimit),
      // batch() executes transactionally on the primary: do not make a separate replica-prone read.
      db
        .prepare(
          `SELECT minute_window, minute_count, day_window, day_count
        FROM demo_ip_rate_limits WHERE key = ?`,
        )
        .bind(key),
    ])

    if (results.some((result) => !result.success)) return unavailable(now)
    if (results[1].results.length === 1) return null
    const row = results[2].results[0]
    if (!row) return unavailable(now)
    const exhaustedUntil = [
      row.minute_count >= policy.minute && row.minute_window >= minuteWindow
        ? row.minute_window + MINUTE_MS
        : 0,
      policy.day !== undefined && row.day_count >= policy.day && row.day_window >= dayWindow
        ? row.day_window + DAY_MS
        : 0,
    ]
    const resetAt = Math.max(...exhaustedUntil)
    return resetAt > now ? limited(resetAt, now) : unavailable(now)
  } catch {
    // Never expose database errors, IPs, or credentials, and never call a paid API without a reservation.
    return unavailable()
  }
}

export function reserve(db, request) {
  return enforceIpRateLimitWithDb(db, request, 'news', { minute: 6, day: 24 })
}
