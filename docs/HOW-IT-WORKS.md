# How Questlog works

Every setting, file and command. The README has the short version: [README](../README.md).

Questlog is two parts. The **mod** (a Claude Code plugin, in `mod/`) gives Claude a `questlog` tool, sets the tab title, shows a status line, toasts each finished step, adds `/sessions`, `/questlog` and `/questlog-stats`, and deletes old rows. The **VS Code extension** (in `extension/`) adds the sidebar and the status bar item.

## How it works

1. The mod tells Claude to call `questlog` when a task has 3 or more steps, when a step starts or finishes, and when the plan changes. A call carries a 3 to 6 word plan name and the whole step list, each step marked `done`, `now` or `todo`.
2. Each call updates the tab title, the status line, and the session's JSON file.
3. The extension watches that folder and shows each session as a card in the Sessions view.

## Settings

Mod options:

| Option | Default | What it does |
|---|---|---|
| `status_line` | `true` | Show the stage and plan in the status line above the prompt |
| `session_tag` | `clash` | Session ID in the tab title: `clash` (only when another live session has the same title), `always` or `never` |

Extension settings:

| Setting | Default | What it does |
|---|---|---|
| `questlog.useAgentView` | `true` | Ask `claude agents --json` which sessions are running |
| `questlog.agentViewSeconds` | `10` | How often to ask, in seconds. Minimum 5 |
| `questlog.registryPath` | empty | Worktree registry the parent plans are read from. Empty means `workspaces/registry.json` in the Claude config folder |
| `questlog.resumeCommand` | `git worktree add ../{slug} -b {slug}` | Command copied when you click a plan slice that has no worktree yet. `{slug}` becomes the slice's slug |
| `questlog.worktrees.enabled` | `true` | Show the Worktrees section. Off hides it and stops this window from scanning |
| `questlog.month.enabled` | `true` | Show the This month section |
| `questlog.worktrees.scanMinutes` | `15` | How often to read every worktree again, in minutes. Minimum 5. Refresh scans straight away |
| `questlog.worktrees.parallel` | `1` | How many worktrees of one repo are read at once |
| `questlog.worktrees.perRepoSeconds` | `20` | Time limit for reading one repo, in seconds. Minimum 1 |
| `questlog.worktrees.removeCommand` | empty | The command that removes a worktree. Empty: unlink a linked `node_modules`, run `git worktree remove <path>`, then delete the local branch if nothing on it is missing from its upstream or its pull request. A command of your own may use `{slug}` and `{path}`, and the branch is then left alone |

## Slash commands

| Command | What it does |
|---|---|
| `/sessions` | List every live Claude session: repo, branch, plan, stage, now |
| `/questlog` | Print the plan, stage, done, now and todo of this session |
| `/questlog-stats` | This month: sessions, how they ended, steps done, by repo |

## Data

One JSON file per session in `~/.claude/questlog/` (or `$CLAUDE_CONFIG_DIR/questlog/`).

| Session | Quiet for | Shown as | Dropped after |
|---|---|---|---|
| Finished, or no plan steps yet | 6 hours | idle | 24 hours |
| Plan steps left | 6 hours | unfinished (amber, "unfinished 3d") | 7 days |
| Tab closed with steps left | at once | one collapsed line per repo | 24 hours |

A close lives in `<session id>.close` beside the row.

Old rows are deleted. Once a day, at the start of a session, the mod deletes each row and its `.close` when the session last updated 7 days ago (finished, closed, or no plan steps) or 30 days ago (steps left). First it writes one line about the row to `ledger/YYYY-MM.jsonl` in the same folder: plan, steps done of total, repo, first and last update, how it ended, and the steps with their notes and links. `/questlog-stats` reads the ledger. Nothing else in the folder is deleted.

Hidden sessions live in `dismissed.json` in the same folder. Sessions continued with /clear, finished sessions in closed tabs, and sessions that never got a message or a plan are hidden.

Each open VS Code window holds one small file, `windows/<number>.json`, naming its process. The next window takes the lowest free number, and a closed window's number is free again.

## Window numbers

VS Code gives its windows no number, so Questlog does. With two or more open, the status bar shows this window's number, such as W2, and each card shows the number of the window its session is in. A reloaded window gets its number back.

A session is placed by its parent process, so no number shows for a Claude session in a terminal. A session with no window of its own is marked "headless": a background job, or a one-off `claude -p` run. A one-off run started from inside a Claude tab is marked only while it runs.

## What it reads and sends

Reads and writes `~/.claude/questlog/`, and deletes rows in it past the times above. Runs `git` in the session's directory to find the repo and branch. The extension also runs `claude agents --json` and reads the worktree registry if one exists. The Worktrees section runs `git` in each worktree of the repo and reads each worktree's folder to get its size. It reads the worktree registry and PortPilot's files if they exist. To tell which window a session is in, it looks up the parent process of each running session. To see if a branch's pull request is merged it runs `gh pr list`. This asks GitHub and is the only network request. At session start the mod runs the extension's worktree script with `node` to add one line about the repo's worktrees. Turn it off with `worktree_line`. A worktree is removed only when you click Remove worktree and confirm. Removing runs `git worktree remove`, and deletes the local branch only when nothing on it is missing from its upstream or its pull request.

## Moving from Session Compass

On first run, Questlog copies your `~/.claude/session-compass` data and `sessionCompass.*` settings across once, so existing sessions keep their plans. The old folder stays in place. Mod options are not copied, so set `status_line` and `session_tag` again if you changed them. Then remove the old plugin and extension.

## Session IDs in tab titles

Every Claude Code session has an ID. Questlog uses the first six characters, like `e708ab`, to keep tabs and sessions matched.

**Why it is there.** The footer finds your session by matching the tab's label to the title Questlog saved for it. If two sessions share a title, the footer can show the wrong one's plan. A short ID in the title tells them apart. It also helps when you are chasing a runaway process and need to match a tab to a session ID.

**When it shows.** By default, only on a clash: when another live session already has the same title, the later one is tagged, like `[e708ab] 3/5 Add checkout flow`. Otherwise titles are left alone. A session that has the tag keeps it.

**The setting.** With `session_tag` set to `never`, two sessions with the same title can share a footer.

**Where else to find it.** The full ID is in a session's details tab, in the footer hover card, and behind the card's Copy button. Each card also shows the six characters; click them to copy the full ID.

## Parent plans

If a worktree registry exists (`workspaces/registry.json` in the same Claude folder, or the `questlog.registryPath` setting), the sidebar shows each parent plan above the sessions of its repo: entries that share a `plan`, ordered by `wave`. A plan shows while it has two or more slices, at least one still open, and one touched in the last 14 days or with a worktree on disk. A repo with a plan but no live session gets a group of its own, so the plan stays reachable.

Each open slice is one of: working (worktree on disk), blocked, due (its `gate_date` has passed), held (a `gate_reason` with no date or a date ahead, or a `depends_on` slug still open), or ready. Done slices are counted in the plan's summary, not listed. Open a slice and press **Copy resume** to copy its resume action: the worktree path for a working slice, else `questlog.resumeCommand` with `{slug}` filled in. A working slice also has **Open worktree**, which opens its folder in a new window. The extension only reads the registry; it never writes it.

## Restart note

If `restart-note.md` exists in the same folder, a freshly started session (not one continued by `/clear` or a compact) is told its contents and mentions it in the first reply. The sidebar shows it at the top.
