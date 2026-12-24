// npm run stats [-- --json]: prints usage counts for the database DATABASE_URL
// points at (from the environment or .env, as for `npm start`). Read-only; see
// src/stats.js for what is counted.
import 'dotenv/config'

import { pool } from '../src/db.js'
import { collectStats, formatStats } from '../src/stats.js'

try {
  const stats = await collectStats(pool)
  process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(stats, null, 2)}\n` : formatStats(stats))
} finally {
  await pool.end()
}
