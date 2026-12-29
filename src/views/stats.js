import { esc, head, header, footer } from './layout.js'
import { WINDOWS_DAYS } from '../stats.js'

// /stats: the usage counts of src/stats.js for the team, behind STATS_TOKEN
// (index.js). A page of its own, not part of the site: no site nav, only the
// brand's link home and the footer. Without `stats` it is the page a browser
// shows when the login prompt is cancelled. Finnish, with the English in
// translations.json; the labels are built into the rows at run time, so
// test/stats.test.js checks that each one is in the dictionary.

export const STATS_LABELS = {
  users: 'Käyttäjät',
  registered: 'rekisteröityneet',
  active: 'aktiiviset (kirjautuneet tai rekisteröityneet)',
  withKoskiImport: 'tuoneet Koski-tietonsa',
  withSavedCredentials: 'tallentaneet todisteita',
  withCollections: 'luoneet kokoelmia',
  withShareLinks: 'luoneet jakolinkkejä',
  passkeys: 'Pääsyavaimet',
  savedCredentials: 'Tallennetut todisteet',
  collections: 'Kokoelmat',
  nonEmpty: 'joissa on todisteita',
  shareLinks: 'Jakolinkit',
  toCollection: 'kokoelmaan',
  toCredential: 'yhteen todisteeseen',
  total: 'yhteensä',
  ...Object.fromEntries(WINDOWS_DAYS.map((d) => [`last${d}d`, `viimeiset ${d} päivää`])),
}

const COLUMNS = ['total', ...WINDOWS_DAYS.map((d) => `last${d}d`)]

function rows(stats) {
  const { users, savedCredentials, collections, shareLinks } = stats
  return [
    { key: 'users', heading: true },
    { key: 'registered', sub: true, ...users.registered },
    { key: 'active', sub: true, ...users.active },
    { key: 'withKoskiImport', sub: true, total: users.withKoskiImport },
    { key: 'withSavedCredentials', sub: true, total: users.withSavedCredentials },
    { key: 'withCollections', sub: true, total: users.withCollections },
    { key: 'withShareLinks', sub: true, total: users.withShareLinks },
    { key: 'passkeys', total: stats.passkeys.total },
    { key: 'savedCredentials', ...savedCredentials },
    { key: 'collections', total: collections.total },
    { key: 'nonEmpty', sub: true, total: collections.nonEmpty },
    { key: 'shareLinks', ...shareLinks },
    { key: 'toCollection', sub: true, total: shareLinks.toCollection },
    { key: 'toCredential', sub: true, total: shareLinks.toCredential },
  ]
}

function table(stats) {
  const label = (key) => `<span lang="fi">${esc(STATS_LABELS[key])}</span>`
  return `<table class="stats-table">
    <thead><tr><td></td>${COLUMNS.map((c) => `<th scope="col">${label(c)}</th>`).join('')}</tr></thead>
    <tbody>
${rows(stats)
  .map((r) =>
    r.heading
      ? `      <tr class="stats-group"><th scope="rowgroup" colspan="${COLUMNS.length + 1}">${label(r.key)}</th></tr>`
      : `      <tr${r.sub ? ' class="stats-sub"' : ''}><th scope="row">${label(r.key)}</th>${COLUMNS.map((c) => `<td>${r[c] ?? ''}</td>`).join('')}</tr>`
  )
  .join('\n')}
    </tbody>
  </table>`
}

export function statsPage(stats = null) {
  const body = stats
    ? `${table(stats)}
  <p class="stats-note"><span lang="fi">Luvut kertovat, mitä tietokannassa on nyt. Tili, jota ei ole käytetty kuuteen kuukauteen, poistetaan kaikkine tietoineen.</span> <time datetime="${esc(stats.generatedAt)}">${esc(stats.generatedAt.slice(0, 16).replace('T', ' '))} UTC</time></p>`
    : `<p lang="fi">Tilastot näkyvät vain tilastojen tunnuksella.</p>`
  return `<!doctype html>
<html lang="fi">
<head>
${head('<title lang="fi">Käyttötilastot – Opintotodiste</title>\n<meta name="robots" content="noindex">', ['policy', 'stats'])}
</head>
<body class="page-stats">
${header({ auth: false, nav: false })}

<main class="policy">
  <h1 lang="fi">Käyttötilastot</h1>
  ${body}
</main>
${footer()}
</body>
</html>`
}
