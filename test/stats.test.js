import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test, { after, before, describe } from 'node:test'
import { promisify } from 'node:util'
import pg from 'pg'

import { cleanEnv, databaseUrl, postgresUnavailable } from './helpers/app.js'
import { collectStats, formatStats } from '../src/stats.js'

const skipReason = await postgresUnavailable()
const needsPostgres = skipReason ? { skip: skipReason } : {}

// The other test files sign users up in the same database while this one runs,
// so the counts are taken from a schema of this file's own.
describe('npm run stats', needsPostgres, () => {
  const schema = `stats_test_${randomBytes(4).toString('hex')}`
  let url
  let pool
  let stats

  before(async () => {
    const admin = new pg.Client({ connectionString: databaseUrl() })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()

    const u = new URL(databaseUrl())
    u.searchParams.set('options', `-c search_path=${schema}`)
    url = u.toString()
    pool = new pg.Pool({ connectionString: url })
    await pool.query(await readFile(new URL('../src/schema.sql', import.meta.url), 'utf8'))
    await seed()
    stats = await collectStats(pool)
  })

  after(async () => {
    await pool?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await pool?.end()
  })

  const ago = (days) => `now() - make_interval(days => ${days})`

  async function user(createdDaysAgo, passkeys = []) {
    const { rows } = await pool.query(
      `INSERT INTO users (display_name, webauthn_user_id, created_at) VALUES ('x', $1, ${ago(createdDaysAgo)}) RETURNING id`,
      [randomBytes(16)]
    )
    for (const [created, lastUsed] of passkeys) {
      await pool.query(
        `INSERT INTO passkey_credentials (credential_id, user_id, public_key, created_at, last_used_at)
         VALUES ($1, $2, '\\x00', ${ago(created)}, ${lastUsed === null ? 'NULL' : ago(lastUsed)})`,
        [randomBytes(8).toString('hex'), rows[0].id]
      )
    }
    return rows[0].id
  }

  async function insert(sql, params) {
    return (await pool.query(sql, params)).rows[0]?.id
  }

  // [created, lastUsed] days ago per passkey; null = never used.
  async function seed() {
    const a = await user(60, [[60, 3]])
    const b = await user(20, [[20, null]])
    const c = await user(2, [[2, 1]])
    await user(100) // no passkey left: active as of its own creation
    await user(50, [[50, 40], [45, 10]]) // the later sign-in counts

    for (const owner of [a, c]) {
      await pool.query(`INSERT INTO koski_imports (owner_id, koski_url, data) VALUES ($1, 'https://example.test', '{}')`, [owner])
    }
    const saved = `INSERT INTO saved_credentials (owner_id, credential, added_at) VALUES ($1, '{}', %) RETURNING id`
    const a1 = await insert(saved.replace('%', ago(40)), [a])
    const a2 = await insert(saved.replace('%', ago(20)), [a])
    const c1 = await insert(saved.replace('%', ago(1)), [c])

    const collection = `INSERT INTO collections (owner_id, name) VALUES ($1, 'x') RETURNING id`
    const full = await insert(collection, [a])
    await insert(collection, [a])
    await insert(collection, [b])
    await pool.query('INSERT INTO collection_items (collection_id, credential_id) VALUES ($1, $2)', [full, a1])

    const link = (target, days) =>
      `INSERT INTO share_links (token, label, ${target}, created_at) VALUES ($1, 'x', $2, ${ago(days)})`
    await pool.query(link('collection_id', 3), [randomBytes(8).toString('hex'), full])
    await pool.query(link('credential_id', 15), [randomBytes(8).toString('hex'), c1])
    await pool.query(link('credential_id', 60), [randomBytes(8).toString('hex'), a2])
  }

  test('counts users, by registration and by last activity', () => {
    assert.deepEqual(stats.users, {
      registered: { total: 5, last7d: 1, last30d: 2 },
      active: { last7d: 2, last30d: 4 },
      withKoskiImport: 2,
      withSavedCredentials: 2,
      withCollections: 2,
      withShareLinks: 2,
    })
    assert.deepEqual(stats.passkeys, { total: 5 })
  })

  test('counts saved credentials, collections and share links', () => {
    assert.deepEqual(stats.savedCredentials, { total: 3, last7d: 1, last30d: 2 })
    assert.deepEqual(stats.collections, { total: 3, nonEmpty: 1 })
    assert.deepEqual(stats.shareLinks, { total: 3, last7d: 1, last30d: 2, toCollection: 1, toCredential: 2 })
  })

  test('prints a table with the totals and the windows', () => {
    const text = formatStats(stats)
    assert.match(text, /^Usage statistics at \d{4}-\d\d-\d\dT/)
    assert.match(text, /^\s+total\s+last 7 d\s+last 30 d$/m)
    assert.match(text, /^ {2}registered\s+5\s+1\s+2$/m)
    assert.match(text, /^ {2}active \(signed in or registered\)\s+2\s+4$/m)
    assert.match(text, /^Share links\s+3\s+1\s+2$/m)
    assert.match(text, /^ {2}to one credential\s+2$/m)
  })

  test('the script prints the same counts, as JSON with --json', async () => {
    const run = (args) =>
      promisify(execFile)(process.execPath, ['scripts/stats.js', ...args], {
        cwd: new URL('../', import.meta.url),
        env: { ...cleanEnv(), DATABASE_URL: url },
      })
    const json = JSON.parse((await run(['--json'])).stdout)
    assert.deepEqual({ ...json, generatedAt: undefined }, { ...stats, generatedAt: undefined })
    assert.match((await run([])).stdout, /^ {2}registered\s+5\s+1\s+2$/m)
  })
})
