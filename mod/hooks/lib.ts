import type { Questlog, Step, StepCheck, StepStatus } from '../types'
import { CLOSE_EXT, EVIDENCE_MAX, closeHolds, evidenceOf, stepKey, type Close, type CloseStep } from './close'
export { CLOSE_EXT, type Close, type CloseStep }
export { CLI_FILE, CLI_PATH_FILE, SCAN_CACHE_FILE, WORKTREES_DIR, cliPathOf } from './worktree-cli'

export const EMPTY: Questlog = { repo: '', branch: '', slug: '', plan: '', topic: '', steps: [], updatedAt: 0 }

export const stage = (steps: readonly Step[]) => ({
  done: steps.filter(s => s.status === 'done').length,
  total: steps.length,
  now: steps.find(s => s.status === 'now')?.text ?? '',
})

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`

export const whereLabel = (c: Questlog) =>
  c.slug || (c.branch && c.branch !== 'main' && c.branch !== 'master' ? c.branch : '')

// 3/7 plan · branch-or-slug, capped; the plan gives way first. Stage leads because
// the tab cuts at ~22 characters; the repo is left out (Peacock tells workspaces apart)
// and stands in only when there is no plan. A session tag leads ("[7b19a4] "), so it survives
// the tab cut; with a tag and nothing else to say, the tag alone is the title
export const title = (c: Questlog, max = 60, tag = ''): string => {
  if (tag) {
    if (!c.plan && !c.topic) return `[${tag}]`
    const lead = `[${tag}] `
    return `${lead}${title(c, max - lead.length)}`
  }
  const { done, total } = stage(c.steps)
  const head = total > 0 ? `${done}/${total} ` : ''
  const label = c.plan || c.topic || c.repo
  const where = whereLabel(c)
  const tail = where ? ` · ${where}` : ''
  const room = max - head.length - tail.length
  if (room < 8) return cut(`${head}${label}`, max)
  return `${head}${cut(label, room)}${tail}`
}

// The tab title is a rename of the session: the plan, else the first real prompt. It is sent
// only when it differs from the last one shown, so a name set by hand survives later prompts,
// and the bare repo name never stands in (it would label every plan-less tab the same)
export const sessionTitleOf = (c: Questlog, previous: string | undefined, tag = '', max = 60) => {
  if (!c.plan && !c.topic && !tag) return undefined
  const next = title(c, max, tag)
  return next && next !== previous ? next : undefined
}

// First 6 characters of the session UUID: what the title, the row and who-owns can all show
export const tagOf = (sessionId: string) => sessionId.replace(/-/g, '').slice(0, 6).toLowerCase()

// session_tag option: 'clash' tags a title only when another live session already has it,
// 'always' tags every title, 'never' tags none. Anything else reads as the default, 'clash'
export type TagMode = 'clash' | 'always' | 'never'
export const tagModeOf = (value: unknown): TagMode => (value === 'always' || value === 'never' ? value : 'clash')

const CLASH_MS = 7 * 24 * 60 * 60 * 1000
const bare = (text: string) => text.replace(/^\[[0-9a-f]{6}\] ?/, '').trim()

// The tag this session's title carries, or '' for none. In 'clash' mode a tag is added only
// when another live row already shows the same title, and a session keeps its tag while its name
// (plan or topic) is the one it was tagged under, so a title never flaps. A new name is judged
// afresh: two resumed sessions share a first prompt, then each sets its own plan. The footer
// matches tab labels to row titles; the tag is what keeps two sessions with one title apart
export const tagToShow = (
  mode: TagMode, tag: string, previous: string | undefined, c: Questlog, rows: readonly Row[], selfId: string, nowMs: number, max = 60,
): string => {
  if (!tag || mode === 'never') return ''
  if (mode === 'always') return tag
  const name = c.plan || c.topic
  if (!name) return ''
  if (previous?.startsWith(`[${tag}]`) && c.taggedName === name) return tag
  const mine = title(c, max)
  const taken = rows.some(r => r.id !== selfId && !r.ended && nowMs - r.updatedAt < CLASH_MS && !!r.title && bare(r.title) === mine)
  return taken ? tag : ''
}

export const detailText = (c: Questlog) => {
  const { done, total, now } = stage(c.steps)
  const lines = [
    [c.repo || '?', whereLabel(c) || c.branch].filter(Boolean).join(' · '),
    c.plan || c.topic || 'No plan reported yet',
  ]
  if (total > 0) lines.push(`${bar(done, total)} ${done}/${total}`)
  if (now) lines.push(`▶ Now: ${now}`)
  for (const s of c.steps) if (s.status === 'done') lines.push(`✓ ${s.text}`)
  for (const s of c.steps) if (s.status === 'todo') lines.push(`○ ${s.text}`)
  return lines.join('\n')
}

export const statusText = (c: Questlog) => {
  const { done, total, now } = stage(c.steps)
  if (total === 0) return undefined
  return now ? `${done}/${total} · Now: ${cut(now, 50)}` : `${done}/${total}`
}

export const bar = (done: number, total: number, width = 12) => {
  const filled = total === 0 ? 0 : Math.round((done / total) * width)
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

// A check is one path, read for existence only, so it is kept as {exists} or {gone} with nothing else: never a command
const checkFromInput = (v: unknown): StepCheck | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const keys = Object.keys(v)
  if (keys.length !== 1 || (keys[0] !== 'exists' && keys[0] !== 'gone')) return undefined
  const path = (v as Record<string, unknown>)[keys[0]]
  if (typeof path !== 'string') return undefined
  const clean = path.trim()
  if (!clean || clean.length > 400 || /[\r\n]/.test(clean)) return undefined
  return keys[0] === 'exists' ? { exists: clean } : { gone: clean }
}

// A link is one http or https address with no spaces: the panel opens it in the browser, so nothing else gets through
export const LINK = /^https?:\/\/[^\s"'<>]+$/i
export const linkFromInput = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const clean = v.trim()
  return clean.length <= 400 && LINK.test(clean) ? clean : undefined
}

// One step is under way at a time: the first marked now, the one the panel already showed, and later ones wait as todo
const oneNow = (steps: readonly Step[]): Step[] => {
  const first = steps.findIndex(s => s.status === 'now')
  return steps.map((s, i) => (s.status === 'now' && i !== first ? { ...s, status: 'todo' } : s))
}

/** What the model is told when it marked several steps now, so the next report is right; '' when it did not. */
export const extraNowNote = (input: unknown, kept: readonly Step[]) => {
  const marked = Array.isArray(input) ? input.filter((s: any) => s && typeof s.text === 'string' && s.status === 'now').length : 0
  return marked > 1 ? `Only one step can be now: kept "${stage(kept).now}", the other ${marked - 1} set to todo. Send the list again if that is wrong.` : ''
}

// The tool's `steps` input as clean Steps: text capped, bad status falls to todo, detail kept only when it says something
export const stepsFromInput = (input: unknown): Step[] =>
  oneNow(Array.isArray(input)
    ? input
        .filter((s: any) => s && typeof s.text === 'string')
        .map((s: any): Step => {
          const step: Step = {
            text: String(s.text).slice(0, 120),
            status: (['done', 'now', 'todo'].includes(s.status) ? s.status : 'todo') as StepStatus,
          }
          const detail = typeof s.detail === 'string' ? s.detail.trim().slice(0, 400) : ''
          const check = checkFromInput(s.check)
          const link = linkFromInput(s.link)
          return { ...step, ...(detail ? { detail } : {}), ...(check ? { check } : {}), ...(link ? { link } : {}) }
        })
    : [])

export const newlyDone =(before: readonly Step[], after: readonly Step[]) =>
  after.filter(s => s.status === 'done' && !before.some(b => b.text === s.text && b.status === 'done'))

// A prompt only counts as a topic when it says something: "go" does not
// Injected blocks (<system-reminder>, <browser_instruction>) are not what the person typed
export const topicOf = (prompt: string) => {
  const typed = prompt
    .replace(/<([a-z][\w-]*)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[a-z][\w-]*>[\s\S]*$/i, '')
  const line = typed.trim().split(/\r?\n/)[0] ?? ''
  // cornerman's relay prompt (clear-resume before its rename) opens every resumed session: it names no task and every resumed tab would share it
  if (/^continue from the (cornerman|clear-resume) handover\b/i.test(line)) return ''
  return line.split(/\s+/).filter(Boolean).length >= 4 ? cut(line, 48) : ''
}

export const headingOf = (markdown: string) => {
  const m = /^#\s+(.+)$/m.exec(markdown)
  return m?.[1]?.trim() ?? ''
}

const base = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

export const whereFromGit = (toplevel: string, commonDir: string) => {
  const repoRoot = commonDir.replace(/[\\/]+\.git[\\/]*$/, '')
  const repo = base(repoRoot) || base(toplevel)
  const top = base(toplevel)
  const slug = top && top !== repo ? (top.startsWith(`${repo}-`) ? top.slice(repo.length + 1) : top) : ''
  return { repo, slug }
}

export const claudeDirOf = (path: string) => /^(.*?[\\/]\.claude)[\\/]/.exec(path)?.[1] ?? ''

// A mod installed from its own repo has no .claude in its path: fall back to the config dir, then home
export const claudeDir = (root: string, configDir?: string, home?: string) =>
  configDir || claudeDirOf(root) || (home ? `${home}/.claude` : '')

export const NOTE_FILE = 'restart-note.md'

// This mod's name and data folder before 1.0.0; read once to carry the old data across
export const OLD_DATA_DIR = 'session-compass'
export const MIGRATED_MARKER = '.migrated-from-session-compass'

/** The old files to copy: rows, the dismissed list and the note, never one the new folder already has. */
export const filesToMigrate = (oldNames: readonly string[], newNames: readonly string[]) =>
  oldNames.filter(n => (n.endsWith('.json') || n === NOTE_FILE) && !newNames.includes(n))

/** What a fresh session is told about the restart note; empty when there is no note. */
export const noteContext = (text: string, path: string) => {
  const note = text.trim()
  if (!note) return ''
  return [
    `Restart note (the person's reminder of where to start after restarting their sessions; file ${path}):`,
    note,
    'Tell the person this note in the first line of your first reply, before anything else.',
    'Edit the file only when they ask: add a line when they say "add a restart note", remove a line when they say that item is done.',
  ].join('\n')
}

/** The worktree line is never longer than this, whatever the CLI printed. */
export const WORKTREE_LINE_MAX = 200

/** What a session is told about the worktrees of its repo: three lines, or '' when the CLI said nothing. */
export const worktreeContext = (stdout: string) => {
  const line = (stdout.split(/\r?\n/)[0] ?? '').trim()
  if (!line) return ''
  return [
    cut(line, WORKTREE_LINE_MAX),
    'This line comes from the last Questlog worktree scan. It is information only.',
    'Never remove or prune a worktree because of it: removing a worktree is the person\'s click in the Questlog panel.',
  ].join('\n')
}

export type Row = {
  id: string
  repo: string
  where: string
  plan: string
  done: number
  total: number
  now: string
  updatedAt: number
  // When the row was first written, for the retention ledger; rows written before it lack it
  startedAt?: number
  // What a close is held against; rows written before it lack it
  reportedAt?: number
  ended?: boolean
  // Read by the VS Code sidebar; rows written before 0.2.0 lack them
  steps?: Step[]
  branch?: string
  cwd?: string
  title?: string
  inTurn?: boolean
  // /clear moved this session's process to another session ID
  continuedIn?: string
  // The session this one took over from at /clear, so a tab still tagged with that session finds this row
  continuedFrom?: string
  // How the session was started (originOf); a tab and a terminal have neither
  headless?: boolean
  nested?: boolean
}

/** `headless`: no window or terminal of its own. `nested`: it may be one, and only its parent process can say. */
export type Origin = { headless?: true, nested?: true }

/**
 * How a session was started, from what its process was given. Measured on Claude Code 2.1.354: a background job says
 * it is interactive, with kind bg. A VS Code tab and `claude -p` both say they are not; -p sets the entrypoint to
 * sdk-cli, unless it was started from inside a tab, whose claude-vscode it keeps. That one carries the child marker,
 * and so does a tab in a window that a Claude session opened, so those two are left to the panel, which knows each
 * session's parent process.
 */
export const originOf = ({ isInteractive, entrypoint = '', kind = '', child = '' }: { isInteractive?: boolean, entrypoint?: string, kind?: string, child?: string }): Origin => {
  if (kind === 'bg' && entrypoint === 'cli') return { headless: true }
  if (isInteractive !== false) return {}
  if (entrypoint.startsWith('sdk-')) return { headless: true }
  return entrypoint === 'claude-vscode' && child ? { nested: true } : {}
}

export const STALE_MS = 6 * 60 * 60 * 1000

export const rowOf = (id: string, c: Questlog, ended = false, cwd = ''): Row => {
  const { done, total, now } = stage(c.steps)
  return {
    id, repo: c.repo, where: whereLabel(c), plan: c.plan || c.topic, done, total, now, updatedAt: c.updatedAt, ended,
    steps: c.steps, branch: c.branch, cwd, title: c.shownTitle ?? '', ...(c.reportedAt ? { reportedAt: c.reportedAt } : {}), ...(c.inTurn ? { inTurn: true } : {}), ...(c.continuedFrom ? { continuedFrom: c.continuedFrom } : {}),
  }
}

// The Close shape, its evidence join and the rule for when it holds live in shared/close.ts
// A close says of every open step that it is finished or not needed, and why, so no card closes on one line about part of the work.
// Steps are matched by their text as the card shows it; a row from before step lists has nothing to account for
export const accountSteps = (row: Row, input: unknown): { steps: CloseStep[] } | { error: string } => {
  const open = (row.steps ?? []).filter(s => s.status !== 'done')
  if (open.length === 0) return { steps: [] }
  const given = Array.isArray(input) ? input : []
  const steps: CloseStep[] = []
  const missing: string[] = []
  for (const s of open) {
    const g: any = given.find((x: any) => x && typeof x.text === 'string' && stepKey(x.text) === stepKey(s.text))
    const outcome = g?.outcome === 'finished' || g?.outcome === 'not needed' ? g.outcome : undefined
    const why = typeof g?.why === 'string' ? g.why.trim().slice(0, EVIDENCE_MAX) : ''
    if (!outcome || !why) missing.push(s.text)
    else steps.push({ text: s.text, outcome, why })
  }
  return missing.length > 0
    ? { error: `Nothing closed. Say of each of these steps whether it is finished or not needed, and why:\n${missing.map(t => `- ${t}`).join('\n')}` }
    : { steps }
}

const flatId = (id: string) => id.replace(/-/g, '').toLowerCase()

// A session that /clear carried on is not a card of its own: the panel shows the one that took its steps over
const openCards = (rows: readonly Row[], selfId: string, repo: string) =>
  rows.filter(r => r.id && r.id !== selfId && r.repo === repo && r.total > 0 && r.done < r.total && !(r.ended && r.continuedIn))
    .sort((a, b) => b.updatedAt - a.updatedAt)

// Only by session ID or its 6 character tag, never by plan name: two sessions can share a plan, and a guess closes the wrong card.
// Only in this session's own repo, which also limits how far a wrong or hostile close reaches
export const pickCard = (rows: readonly Row[], selfId: string, repo: string, session: string): { row: Row } | { error: string } => {
  const want = flatId(session.trim())
  const open = openCards(rows, selfId, repo)
  const list = open.slice(0, 20).map(r => `${tagOf(r.id)} ${r.plan || '(no plan)'} ${r.done}/${r.total}`).join('\n')
  const choices = list ? `Cards with steps left in ${repo || 'this repo'}:\n${list}` : `No other card in ${repo || 'this repo'} has steps left.`
  if (want.length < 6) return { error: `Nothing closed. Name a card by session ID or 6 character tag.\n${choices}` }
  if (flatId(selfId).startsWith(want)) return { error: 'Nothing closed. That is this session: report your own steps with questlog.' }
  const hits = open.filter(r => flatId(r.id).startsWith(want))
  if (hits.length !== 1) return { error: `Nothing closed. ${session.trim()} fits ${hits.length} cards.\n${choices}` }
  return { row: hits[0] }
}

// The evidence line is the steps' reasons; a row with no step list keeps the one line the closer gave
export const closeOf = (row: Row, byId: string, c: Questlog, steps: readonly CloseStep[], evidence: string, nowMs: number): Close => ({
  by: byId, byPlan: cut(c.plan || c.topic || c.repo, 80),
  evidence: steps.length > 0 ? evidenceOf(steps) : evidence.trim().slice(0, EVIDENCE_MAX),
  at: nowMs, rowReportedAt: row.reportedAt ?? row.updatedAt, ...(steps.length > 0 ? { steps: [...steps] } : {}),
})

export const isClosed = (r: Row, closes: ReadonlyMap<string, Close>) => closeHolds(closes.get(r.id), r)

// Whether a report restates the plan and steps as they already stand: the texts, statuses, details and checks, in order
export const sameReport = (a: Pick<Questlog, 'plan' | 'steps'>, b: Pick<Questlog, 'plan' | 'steps'>) =>
  a.plan === b.plan && a.steps.length === b.steps.length &&
  a.steps.every((s, i) => JSON.stringify([s.text, s.status, s.detail ?? '', s.check ?? null, s.link ?? '']) === JSON.stringify([b.steps[i].text, b.steps[i].status, b.steps[i].detail ?? '', b.steps[i].check ?? null, b.steps[i].link ?? '']))

// Tools that only look: a turn made of these cannot have moved a step, so it owes no report.
// Everything else (Write, Edit, Bash, agents, MCP tools that act) counts; questlog's own tools are the report
const LOOK_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'TodoRead', 'ListAgents', 'ReadNotifications', 'NotebookRead', 'AskUserQuestion'])
export const movesWork = (tool: string) => !LOOK_ONLY.has(tool) && !/questlog/.test(tool)

// What stops a turn that ran tools after its last report, so the card's count is current. Once per stop:
// stop_hook_active is the model answering this, and a plan with nothing left has nothing to correct
export const turnEndNudge = (steps: readonly Step[], toolsSinceReport: number, stopHookActive: boolean) =>
  !stopHookActive && toolsSinceReport > 0 && steps.some(s => s.status !== 'done')
    ? 'Questlog: tools that change things ran since your last report. Call questlog once with the plan and the whole step list as they stand now, marking everything that is finished as done, then stop. No narration.'
    : ''

const isEmpty = (c: Questlog) => !c.plan && !c.topic && c.steps.length === 0

// A reopened session starts with an empty questlog; its saved row still knows the plan.
// A row's plan may only be the first prompt, so it counts as a plan only when it has steps.
// The title last sent is NOT taken back: the host restores the tab with whatever label it had
// (the first prompt, or the tag of a session /clear replaced), so the first prompt after a
// restart sends the plan title again. A tab name set by hand is overwritten on restart; ruled
// the lesser cost (#16).
export const restoreFrom = (c: Questlog, saved: Row): Questlog => {
  if (!isEmpty(c) || !saved.plan) return c
  const steps = saved.steps ?? []
  return {
    ...c,
    branch: c.branch || saved.branch || '',
    shownTitle: undefined,
    reportedAt: saved.reportedAt ?? saved.updatedAt,
    ...(steps.length > 0 ? { plan: saved.plan, steps } : { topic: saved.plan }),
  }
}

// A plan worth carrying across /clear: it has steps and some are left. A finished one stays where it ended.
const hasStepsLeft = (r: Row) => (r.steps?.length ?? 0) > 0 && r.done < r.total

/**
 * After /clear (a relay included) the new session takes on the plan and steps of the session it continues, as a
 * restart already does (restoreFrom). Before this the new session was told it was a new task and wrote a new plan
 * name: measured over one month, 285 of 320 cleared sessions were followed by a renamed plan, 272 of them on the
 * same branch, so one piece of work read as many unfinished ones.
 */
export const carryFrom = (c: Questlog, old: Row): Questlog => (hasStepsLeft(old) ? restoreFrom(c, old) : c)

/** What the continuing session is told: the plan it carries and where each step stands. '' when nothing is carried. */
export const carryContext = (old: Row) => {
  if (!hasStepsLeft(old)) return ''
  return [
    `This session continues the Questlog plan "${old.plan}" from the session before /clear. Its steps are already on this session's card:`,
    ...(old.steps ?? []).map(s => `- ${s.status}: ${s.text}`),
    'Keep this plan name. Your first `questlog` call resends this plan with its steps brought up to date: the done ones stay done, and steps are added, reworded or dropped where the handover says so.',
    'Give a new plan name only when the person asks for a different task.',
  ].join('\n')
}

// The row to put on disk: an empty questlog must not replace a row that holds a plan, nor one that never saved
// (updatedAt 0) a row that has a date. `origin` is how this process was started, so a headless session reopened in a
// tab drops the old answer; left out (the mod was loaded after the start), the row keeps what it says
export const rowToWrite = (existing: Row | undefined, id: string, c: Questlog, ended: boolean, cwd: string, origin?: Origin): Row => {
  const wipes = isEmpty(c) && existing && (existing.plan || (existing.steps?.length ?? 0) > 0 || !c.updatedAt)
  // A restart empties the questlog, and the session this one continues is only on the row by then: it never changes
  const continuedFrom = c.continuedFrom ?? existing?.continuedFrom
  const { headless: _h, nested: _n, ...body } = wipes ? { ...existing, ended } : rowOf(id, c, ended, cwd)
  const from = origin ?? existing
  const row: Row = {
    ...body, ...(continuedFrom ? { continuedFrom } : {}),
    ...(from?.headless ? { headless: true } : {}), ...(from?.nested ? { nested: true } : {}),
  }
  // The first write stamps it; a row from before startedAt existed keeps saying nothing rather than a wrong date
  const startedAt = existing ? existing.startedAt : c.updatedAt || undefined
  return startedAt === undefined ? row : { ...row, startedAt }
}

export const sessionsReport = (rows: readonly Row[], selfId: string, nowMs: number) => {
  const live = rows.filter(r => !r.ended && nowMs - r.updatedAt < STALE_MS)
  if (live.length === 0) return 'No live sessions recorded.'
  const ago = (ms: number) => {
    const m = Math.max(0, Math.round(ms / 60000))
    return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`
  }
  const byRepo = new Map<string, Row[]>()
  for (const r of live) byRepo.set(r.repo || '?', [...(byRepo.get(r.repo || '?') ?? []), r])
  const lines: string[] = []
  for (const [repo, list] of [...byRepo].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(repo)
    for (const r of [...list].sort((a, b) => b.updatedAt - a.updatedAt)) {
      const parts = [r.where || 'main', r.plan || '(no plan yet)']
      if (r.total > 0) parts.push(`${r.done}/${r.total}`)
      if (r.now) parts.push(`now: ${r.now}`)
      parts.push(ago(nowMs - r.updatedAt))
      lines.push(`  ${r.id === selfId ? '▶' : ' '} ${parts.join(' · ')}`)
    }
  }
  return lines.join('\n')
}

/** How often a session reads its pane flag, which the extension's hover card writes. */
export const PANE_POLL_MS = 2000

/** Whether the pane flag file asks for the pane; no file or a bad one is off. */
export const paneOpenOf = (text: string) => {
  try { return (JSON.parse(text) as { open?: unknown })?.open === true } catch { return false }
}
