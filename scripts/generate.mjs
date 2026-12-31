// Renders the profile cards in assets/ from live GitHub data. No dependencies.
// GITHUB_TOKEN sees public repos only. Set METRICS_TOKEN (a personal token with
// read access to your repos) to count private repos in the language card too.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const LOGIN = process.env.PROFILE_LOGIN || 'milankatira'
const includePrivate = Boolean(process.env.METRICS_TOKEN)
const TOKEN = process.env.METRICS_TOKEN || process.env.GITHUB_TOKEN
if (!TOKEN) throw new Error('Set GITHUB_TOKEN or METRICS_TOKEN')

const root = new URL('..', import.meta.url)

// ---------- data ----------
async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${TOKEN}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  })
  const body = await res.json()
  if (!res.ok || body.errors) throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body)}`)
  return body.data
}

async function fetchContributions() {
  const { user } = await gql(
    `query($login:String!){user(login:$login){
      publicRepos:repositories(privacy:PUBLIC,ownerAffiliations:OWNER){totalCount}
      contributionsCollection{totalCommitContributions restrictedContributionsCount
        contributionCalendar{totalContributions weeks{contributionDays{date weekday contributionCount}}}}}}`,
    { login: LOGIN },
  )
  return user
}

async function fetchLanguages() {
  const totals = new Map()
  let after = null
  do {
    const { user } = await gql(
      `query($login:String!,$after:String,$privacy:RepositoryPrivacy){user(login:$login){
        repositories(first:50,after:$after,ownerAffiliations:OWNER,isFork:false,privacy:$privacy){
          pageInfo{hasNextPage endCursor}
          nodes{languages(first:50){edges{size node{name color}}}}}}}`,
      { login: LOGIN, after, privacy: includePrivate ? null : 'PUBLIC' },
    )
    for (const repo of user.repositories.nodes)
      for (const { size, node } of repo.languages.edges) {
        const entry = totals.get(node.name) ?? { name: node.name, color: node.color ?? '#8b8b93', size: 0 }
        entry.size += size
        totals.set(node.name, entry)
      }
    const { hasNextPage, endCursor } = user.repositories.pageInfo
    after = hasNextPage ? endCursor : null
  } while (after)
  const list = [...totals.values()].sort((a, b) => b.size - a.size)
  const sum = list.reduce((n, l) => n + l.size, 0) || 1
  return list.map((l) => ({ ...l, share: l.size / sum }))
}

function streaks(days) {
  let longest = 0
  let run = 0
  for (const d of days) {
    run = d.contributionCount > 0 ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  // A quiet today does not break the streak until the day is over.
  let i = days.length - 1
  if (days[i]?.contributionCount === 0) i--
  let current = 0
  while (i >= 0 && days[i].contributionCount > 0) { current++; i-- }
  return { longest, current }
}

// ---------- drawing ----------
const font = (file) => readFileSync(new URL(`scripts/fonts/${file}`, root)).toString('base64')
const FONTS = [
  ['Inter', 400, 'inter-400.woff2'],
  ['Inter', 600, 'inter-600.woff2'],
  ['JetBrains Mono', 400, 'jetbrains-mono-400.woff2'],
].map(([family, weight, file]) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${font(file)}) format('woff2')}`).join('')

const ACCENT = '#8b7cf6'
const LEVELS = ['#15131c', '#251b3b', '#3d2768', '#6543ad', '#8c64e6', '#c5b1ff']
const lighten = (hex) => '#' + hex.slice(1).match(/../g).map((p) => Math.round(parseInt(p, 16) * 0.78 + 255 * 0.22).toString(16).padStart(2, '0')).join('')
const fmt = (n) => n.toLocaleString('en-US')
const r = (n) => Math.round(n * 100) / 100
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

function card(w, h, label, body, extraCss = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<style>${FONTS}
text{font-family:'Inter',system-ui,sans-serif;fill:#fafafa}
.t{font-size:17px;font-weight:600}
.n{font-weight:600;letter-spacing:-.3px}
.m{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:1.4px;fill:#a1a09a}
.s{fill:#a8a7a1}
${extraCss}</style>
<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="15.5" fill="#0a0a0a" stroke="#262629"/>
${body}
</svg>
`
}

const stat = (x, y, value, label, size = 26, fill = '#fafafa') =>
  `<text class="n" x="${x}" y="${y}" font-size="${size}" style="fill:${fill}">${value}</text><text class="m" x="${x}" y="${y + (size > 26 ? 22 : 20)}">${label}</text>`

function overviewCard({ total, commits, priv, active, repos }) {
  const [cx, cy, rad] = [103, 132, 60]
  const share = total ? priv / total : 0
  const len = 2 * Math.PI * rad
  const dot = (color, radius, angle, secs) =>
    `<g class="o" style="animation-duration:${secs}s;transform-origin:${cx}px ${cy}px"><circle cx="${r(cx + radius * Math.cos(angle))}" cy="${r(cy + radius * Math.sin(angle))}" r="3.4" fill="${color}" filter="url(#d)"/></g>`
  return card(473, 266, `${fmt(total)} GitHub contributions in the last 12 months`, `
<defs><filter id="d" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
<text class="t" x="25" y="41">GitHub, last 12 months</text>
<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="#27272a" stroke-width="7"/>
${share > 0 ? `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="${ACCENT}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${r(len * share)} ${r(len)}" transform="rotate(-90 ${cx} ${cy})" filter="url(#g)"/>` : ''}
${dot('#f5b84b', 72, Math.PI, 40)}${dot('#34d399', 72, 2.2, 28)}${dot(ACCENT, 72, 0.6, 34)}
<text class="n" x="${cx}" y="132" font-size="26" text-anchor="middle">${fmt(total)}</text>
<text class="s" x="${cx}" y="152" font-size="12.5" text-anchor="middle">contributions</text>
${stat(207, 107, fmt(commits), 'PUBLIC COMMITS')}${stat(345, 107, fmt(priv), 'PRIVATE')}
${stat(207, 174, fmt(active), 'ACTIVE DAYS')}${stat(345, 174, fmt(repos), 'PUBLIC REPOS')}
<path d="M25 216H448" stroke="#262629"/>
<text class="m" x="25" y="243">RING: PRIVATE SHARE ${Math.round(share * 100)}%</text>`,
  `.o{animation:o linear infinite}@keyframes o{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.o{animation:none}}`)
}

function languagesCard(langs) {
  const gap = 1.5
  const shown = langs.filter((l) => l.share >= 0.001)
  const usable = 423 - gap * (shown.length - 1)
  const sum = shown.reduce((n, l) => n + l.share, 0) || 1
  let x = 25
  const bar = shown.map((l) => {
    const w = (usable * l.share) / sum
    const rect = `<rect x="${r(x)}" y="64" width="${r(w)}" height="8" fill="${l.color}"/>`
    x += w + gap
    return rect
  }).join('')
  const rows = langs.slice(0, 8).map((l, i) => {
    const left = i % 2 ? 244 : 25
    const y = 110 + Math.floor(i / 2) * 38
    return `<rect x="${left}" y="${y - 9}" width="8" height="8" fill="${l.color}"/><text x="${left + 17}" y="${y}" font-size="14.5" font-weight="600">${esc(l.name)}</text><text class="m" x="${left + 204}" y="${y}" text-anchor="end" style="font-size:13px;letter-spacing:0">${(l.share * 100).toFixed(1)}%</text><path d="M${left} ${y + 13.5}h204" stroke="#1f1f22"/>`
  }).join('\n')
  const scope = includePrivate ? 'all repos' : 'public repos'
  return card(473, 266, `Languages by code size: ${langs.slice(0, 8).map((l) => `${l.name} ${(l.share * 100).toFixed(1)}%`).join(', ')}`,
    `<text class="t" x="25" y="41">Languages by code size, ${scope}</text>\n${bar}\n${rows}`)
}

function contributionsCard({ weeks, total, thisWeek, best, longest, current }) {
  const X0 = 86, STEP = 15, W = 11.8, Y0 = 277, ROW = 3.7, SKEW = 1.8, TOP = 2.8, MAXH = 150
  // Power scale: keeps quiet days visible next to the best day.
  const height = (c) => (c ? Math.max(3, MAXH * (c / Math.max(best, 1)) ** 0.45) : 0)
  const level = (c) => {
    if (!c) return 0
    const h = height(c) / MAXH
    return h < 0.2 ? 1 : h < 0.32 ? 2 : h < 0.47 ? 3 : h < 0.68 ? 4 : 5
  }
  const at = (week, day) => [X0 + week * STEP + day * SKEW, Y0 + day * ROW]

  const floor = []
  const bars = []
  // Back row (Sunday) first, so nearer days paint over farther ones.
  for (let day = 0; day < 7; day++)
    weeks.forEach((week, w) => {
      const d = week.contributionDays.find((c) => c.weekday === day)
      if (!d) return
      const [x, y] = at(w, day)
      floor.push(`M${r(x)} ${r(y)}h${W}l${SKEW * 0.8} ${TOP}h-${W}z`)
      const h = height(d.contributionCount)
      if (!h) return
      const l = level(d.contributionCount)
      const fx = r(x + SKEW * 0.8), top = r(y + TOP - h)
      bars.push(`<path d="M${r(x)} ${r(top - TOP)}h${W}L${r(fx + W)} ${top}H${fx}z" fill="${lighten(LEVELS[l])}"/><rect x="${fx}" y="${top}" width="${W}" height="${r(h)}" fill="url(#f${l})"/>`)
    })

  const starts = []
  weeks.forEach((week, w) => {
    const month = week.contributionDays[0].date.slice(0, 7)
    if (starts.at(-1)?.month !== month) starts.push({ month, w })
  })
  const months = starts
    .filter((m, i) => (starts[i + 1]?.w ?? weeks.length) - m.w >= 3)
    .map(({ month, w }) => {
      const name = new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase()
      return `<text class="m" x="${r(X0 + w * STEP + 12)}" y="318" style="fill:#c9c8c2">${name}</text>`
    }).join('')

  const grid = [10, 100].filter((v) => v < best).map((v) => {
    const y = r(Y0 - height(v))
    return `<path d="M${X0 - 2} ${y}H${X0 + 53 * STEP}" stroke="#2a2a2e" stroke-dasharray="2 4"/><text class="m" x="${X0 - 8}" y="${y + 3.5}" text-anchor="end" style="font-size:10px;letter-spacing:0;fill:#8a8982">${v}</text>`
  }).join('')

  const defs = LEVELS.map((c, i) => `<linearGradient id="f${i}" x2="0" y2="1"><stop stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".62"/></linearGradient>`).join('')
  const swatches = LEVELS.map((c, i) => `<rect x="${802 + i * 15}" y="370" width="10" height="10" fill="${c}"/>`).join('')
  const days = (n) => `${n}<tspan dx="5" font-size="14" style="fill:#a8a7a1;letter-spacing:0">${n === 1 ? 'day' : 'days'}</tspan>`

  return card(972, 408, `${fmt(total)} contributions in the last 12 months, best day ${fmt(best)}, longest streak ${longest} days`, `
<defs>${defs}<radialGradient id="glow"><stop stop-color="${ACCENT}" stop-opacity=".16"/><stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/></radialGradient></defs>
<text class="t" x="50" y="47">Contributions, last 12 months</text>
${stat(571, 78, fmt(total), 'TOTAL', 30, ACCENT)}${stat(721, 78, fmt(thisWeek), 'THIS WEEK', 30)}${stat(853, 78, fmt(best), 'BEST DAY', 30)}
<ellipse cx="486" cy="304" rx="420" ry="24" fill="url(#glow)"/>
${grid}
<path d="${floor.join('')}" fill="${LEVELS[0]}"/>
${bars.join('\n')}
${months}
${stat(50, 357, days(longest), 'LONGEST STREAK', 30)}${stat(341, 357, days(current), 'CURRENT STREAK', 30)}
<text class="m" x="792" y="379" text-anchor="end">LESS</text>${swatches}<text class="m" x="896" y="379">MORE</text>`)
}

// ---------- main ----------
const [user, langs] = await Promise.all([fetchContributions(), fetchLanguages()])
const cc = user.contributionsCollection
const weeks = cc.contributionCalendar.weeks
const days = weeks.flatMap((w) => w.contributionDays)
const total = cc.contributionCalendar.totalContributions
const counts = days.map((d) => d.contributionCount)

const cards = {
  'overview.svg': overviewCard({
    total, commits: cc.totalCommitContributions, priv: cc.restrictedContributionsCount,
    active: counts.filter(Boolean).length, repos: user.publicRepos.totalCount,
  }),
  'languages.svg': languagesCard(langs),
  'contributions.svg': contributionsCard({
    weeks, total, best: Math.max(...counts),
    thisWeek: weeks.at(-1).contributionDays.reduce((n, d) => n + d.contributionCount, 0),
    ...streaks(days),
  }),
}
mkdirSync(new URL('assets/', root), { recursive: true })
for (const [name, svg] of Object.entries(cards)) writeFileSync(new URL(`assets/${name}`, root), svg)
console.log({ total, commits: cc.totalCommitContributions, private: cc.restrictedContributionsCount, ...streaks(days), top: langs.slice(0, 8).map((l) => `${l.name} ${(l.share * 100).toFixed(1)}%`) })
