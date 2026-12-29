// Usage counts for `npm run stats` (scripts/stats.js) and GET /stats (index.js,
// behind STATS_TOKEN). Counts only, never who:
// nothing here returns an id, a name or a credential. Everything is read from
// the tables the service already keeps, so the numbers are a snapshot of what
// exists now; accounts unused for UNUSED_ACCOUNT_MONTHS are deleted with all
// they own (src/retention.js) and drop out of every count.

import { createHash, timingSafeEqual } from 'node:crypto'

import { UNUSED_ACCOUNT_MONTHS } from './retention.js'

/**
 * Whether an Authorization header carries `token`: `Bearer <token>`, or Basic
 * with the token as the password and any user name, so that a browser can ask
 * for it with its own login prompt. Compared as hashes in constant time.
 */
export function statsAuthorized(authorization, token) {
  if (!token) return false
  const match = /^(Bearer|Basic) +(\S+)$/i.exec(authorization ?? '')
  if (!match) return false
  let given = match[2]
  if (match[1].toLowerCase() === 'basic') {
    const decoded = Buffer.from(given, 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    if (colon < 0) return false
    given = decoded.slice(colon + 1)
  }
  const digest = (value) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(given), digest(token))
}

export const WINDOWS_DAYS = [7, 30]

// The same notion of activity as the retention sweep: the latest sign-in on
// any of the account's passkeys, or the passkey's registration if it was never
// used, or the account's own creation if no passkey is left.
const LAST_ACTIVE = `COALESCE(
  (SELECT max(COALESCE(p.last_used_at, p.created_at)) FROM passkey_credentials p WHERE p.user_id = u.id),
  u.created_at
)`

function within(column, days) {
  return `count(*) FILTER (WHERE ${column} >= now() - make_interval(days => ${Number(days)}))::int`
}

/** Columns `<name>Total`, and `<name>Last<d>d` for each window, counting rows by `column`. */
function totalAndWindows(name, column) {
  return [`count(*)::int AS "${name}Total"`, ...WINDOWS_DAYS.map((d) => `${within(column, d)} AS "${name}Last${d}d"`)]
}

function windows(row, name) {
  return Object.fromEntries(WINDOWS_DAYS.map((d) => [`last${d}d`, row[`${name}Last${d}d`]]))
}

/**
 * Reads the counts in one read-only snapshot, so they agree with each other
 * even while the service is in use.
 */
export async function collectStats(pool) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const one = async (sql) => (await client.query(sql)).rows[0]

    const { now } = await one('SELECT now() AS now')
    const users = await one(`
      SELECT ${totalAndWindows('registered', 'created_at').join(', ')},
             ${WINDOWS_DAYS.map((d) => `${within('last_active', d)} AS "activeLast${d}d"`).join(', ')}
        FROM (SELECT u.created_at, ${LAST_ACTIVE} AS last_active FROM users u) AS u`)
    const owners = await one(`
      SELECT (SELECT count(*) FROM koski_imports)::int AS "withKoskiImport",
             (SELECT count(DISTINCT owner_id) FROM saved_credentials)::int AS "withSavedCredentials",
             (SELECT count(DISTINCT owner_id) FROM collections)::int AS "withCollections",
             (SELECT count(DISTINCT COALESCE(c.owner_id, s.owner_id))
                FROM share_links l
                LEFT JOIN collections c ON c.id = l.collection_id
                LEFT JOIN saved_credentials s ON s.id = l.credential_id)::int AS "withShareLinks"`)
    const passkeys = await one('SELECT count(*)::int AS total FROM passkey_credentials')
    const saved = await one(`SELECT ${totalAndWindows('saved', 'added_at').join(', ')} FROM saved_credentials`)
    const collections = await one(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM collection_items i WHERE i.collection_id = c.id))::int AS "nonEmpty"
        FROM collections c`)
    const links = await one(`
      SELECT ${totalAndWindows('links', 'created_at').join(', ')},
             count(collection_id)::int AS "toCollection",
             count(credential_id)::int AS "toCredential"
        FROM share_links`)

    await client.query('COMMIT')
    return {
      generatedAt: now.toISOString(),
      users: {
        registered: { total: users.registeredTotal, ...windows(users, 'registered') },
        active: windows(users, 'active'),
        ...owners,
      },
      passkeys: { total: passkeys.total },
      savedCredentials: { total: saved.savedTotal, ...windows(saved, 'saved') },
      collections: { total: collections.total, nonEmpty: collections.nonEmpty },
      shareLinks: {
        total: links.linksTotal,
        ...windows(links, 'links'),
        toCollection: links.toCollection,
        toCredential: links.toCredential,
      },
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** The counts as a plain-text table for a terminal. */
export function formatStats(stats) {
  const { users, savedCredentials, collections, shareLinks } = stats
  const rows = [
    { label: 'Users' },
    { label: '  registered', ...users.registered },
    { label: '  active (signed in or registered)', ...users.active },
    { label: '  with a Koski import', total: users.withKoskiImport },
    { label: '  with saved credentials', total: users.withSavedCredentials },
    { label: '  with collections', total: users.withCollections },
    { label: '  with share links', total: users.withShareLinks },
    { label: 'Passkeys', total: stats.passkeys.total },
    { label: 'Saved credentials', ...savedCredentials },
    { label: 'Collections', total: collections.total },
    { label: '  not empty', total: collections.nonEmpty },
    { label: 'Share links', ...shareLinks },
    { label: '  to a collection', total: shareLinks.toCollection },
    { label: '  to one credential', total: shareLinks.toCredential },
  ]
  const keys = ['total', ...WINDOWS_DAYS.map((d) => `last${d}d`)]
  const table = [
    ['', 'total', ...WINDOWS_DAYS.map((d) => `last ${d} d`)],
    ...rows.map((r) => [r.label, ...keys.map((k) => String(r[k] ?? ''))]),
  ]
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)))
  const line = (r) => r.map((c, i) => (i === 0 ? c.padEnd(widths[0]) : c.padStart(widths[i]))).join('  ').trimEnd()
  return [
    `Usage statistics at ${stats.generatedAt}`,
    `What the database holds now: accounts unused for ${UNUSED_ACCOUNT_MONTHS} months are deleted with everything they own.`,
    '',
    ...table.map(line),
    '',
  ].join('\n')
}
