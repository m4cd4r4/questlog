<a href="https://marketplace.visualstudio.com/items?itemName=macdara.questlog"><img alt="VS Code extension" src="https://img.shields.io/badge/VS%20Code-extension-262626?style=flat-square&labelColor=0a0a0a"></a> <a href="#install"><img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-262626?style=flat-square&labelColor=0a0a0a"></a> <a href="https://open-vsx.org/extension/macdara/questlog"><img alt="Open VSX" src="https://img.shields.io/badge/Open%20VSX-Cursor%2C%20VSCodium-262626?style=flat-square&labelColor=0a0a0a"></a> <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-262626?style=flat-square&labelColor=0a0a0a"></a>

[Product page](https://macdaraomurchu.com/products/questlog/) · [Install](#install) · [How it works](#how-it-works) · [Features](#features) · [Changelog](CHANGELOG.md)

With several Claude Code sessions open, every tab looks the same. You can't tell which one is doing what, or which one has stopped to wait for you.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/img/hero-narrow-dark.png">
  <source media="(max-width: 600px)" srcset="docs/img/hero-narrow-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/hero-dark.png">
  <img src="docs/img/hero-light.png" width="100%" alt="A drawn VS Code window with the Questlog sidebar open. It counts 3 sessions: 1 here, 1 needs you, 1 unfinished, above the All, Active and Unfinished filters. Under demo-shop, Checkout flow for cart, marked 1, is at 3 of 5 in this tab, now on Add tests, run npm test. Rate limit the login route, marked 2, has a red dot and the line Needs you: permission prompt. Under docs-site, Move docs to Astro is unfinished 3d, with a play button marked 3 and the tooltip Reopen session. In the status bar, the Questlog item reads 3/5 Checkout flow for cart, Add tests, run npm test, and its hover card lists the five steps, demo-shop on feat/checkout, the folder, and the session ID with Copy and Show panel links.">
</picture>

1. **Plan: see what each session is doing.** Claude reports its plan and ticks off each step, so every session gets a card with the plan, the step it is on and how far it has got.
2. **Needs you: spot the session that is waiting.** A session stopped on a permission prompt gets a red dot and the reason, so you know why nothing has moved.
3. **Pick up: carry on where you stopped.** A session you leave unfinished stays for up to 7 days. Click play and it reopens in a Claude tab with its plan.
4. **This month: look back at what you did.** Every plan of the month, repo by repo, with its steps, notes and pull request links. `/questlog-stats` prints the same in the terminal.

## Install

Mod (in your terminal):

```
claude plugin marketplace add m4cd4r4/questlog
claude plugin install questlog@questlog
```

Extension: search "Questlog" in VS Code, or

```
code --install-extension macdara.questlog
```

It is also on [Open VSX](https://open-vsx.org/extension/macdara/questlog) for VSCodium and Cursor.

<details>
<summary>Uninstall</summary>

```
claude plugin uninstall questlog@questlog
claude plugin marketplace remove questlog
code --uninstall-extension macdara.questlog
```

Then delete `~/.claude/questlog/` if you don't want the session files.

</details>

## How it works

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/img/how-it-works-narrow-dark.png">
  <source media="(max-width: 600px)" srcset="docs/img/how-it-works-narrow.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/how-it-works-dark.png">
  <img src="docs/img/how-it-works.png" width="100%" alt="A diagram titled Every session writes its plan to one folder, and one panel reads them all. On the left, a card for each Claude Code session; on the right, a card for the Questlog sidebar. Four rows join them, each with an arrow in its own colour and a pill saying when it acts. 1, Plan, clay, as each step starts or ends: the questlog tool, where Claude sends the plan and steps, feeds plan, step, progress, shown as Checkout flow for cart. 2, Needs you, red, while it waits: claude agents --json says a session is waiting, and the sidebar shows Needs you: permission prompt. 3, Pick up, amber, when you click play: the arrow points back, from an unfinished session with a play button to a Claude tab where the session opens again. 4, This month, purple, once a day: the mod moves old rows to the ledger, read by This month and /questlog-stats. Below, dashed clay arrows run from the session card into the store, ~/.claude/questlog/, one file per session, labelled the mod writes, and from the store up to the sidebar, labelled the extension reads.">
</picture>

The mod gives Claude a `questlog` tool and keeps each session's plan in one file in `~/.claude/questlog/`. The extension reads every file, asks Claude Code which sessions are waiting, and draws the panel. Every setting, file and command: [How it works](docs/HOW-IT-WORKS.md).

## Watch a plan run

Start a new Claude Code session and give it a task with 3 or more steps, such as "Add a checkout flow with tests and a README note". A card shows up in the Questlog sidebar with the plan and ticks off each step. A quick question won't make a card.

**1. Prompt**

<img src="docs/img/intro-1.webp" alt="VS Code with an empty Claude Code chat. The prompt box, outlined in yellow, reads: Add a checkout flow to the cart: shipping, a checkout form, tests and a README note." width="900">

**2. Plan**

<img src="docs/img/intro-2.webp" alt="The prompt has been sent. Outlined: the line Questlog updated: Checkout flow for cart 0/5, and the status bar item reading 0/5 Checkout flow for cart, Explore cart code." width="900">

**3. Progress**

<img src="docs/img/intro-3.webp" alt="The Questlog sidebar is open, outlined: Checkout flow for cart at 3 of 5, three steps ticked, Add tests, run npm test in progress, Add README note still to do." width="900">

**4. Done**

<img src="docs/img/intro-4.webp" alt="The sidebar, outlined, shows all five steps ticked at 5 of 5, and the status bar item, outlined, reads 5/5 Checkout flow for cart." width="900">

## Features

### Plan

<img src="docs/img/hover-after.webp" alt="The bottom-left corner of VS Code with the hover card open above the Questlog item: Checkout flow for cart at 3 of 5, the five steps, demo-shop on feat/checkout, the folder, and the session ID with Copy and Show panel links." width="700">

- Every live session in one sidebar, grouped by repo.
- Each card shows the plan, a progress bar and the step it is on.
- A summary strip counts sessions here, running, needing you, unfinished and idle.
- All, Active and Unfinished filters.
- With two or more VS Code windows open, each card shows its window's number, such as W2. The same number is in that window's status bar.
- Each card shows the session's short ID. Click it to copy the full one.
- A background job or a one-off `claude -p` run is marked "headless": it has no window to look for.
- The status bar shows the stage of the session in the active tab.
- Hovering a session lists every step. Clicking a step shows its detail.
- Hover the Questlog item in the status bar to see every step, the repo and branch, the folder, and the session ID with a Copy link.
- Each session has a details tab.
- Hover a card and click x to hide it. It comes back if the session updates.
- The sidebar uses your VS Code theme colours, so it follows dark, light and high contrast.

### Needs you

<img src="docs/img/spot.webp" alt="The Questlog sidebar: 3 sessions, the bar split blue, red and yellow for here 1, needs you 1, unfinished 1. Under demo-shop, Add checkout flow has a red dot and the line Needs you: permission prompt." width="700">

- A session waiting on you gets a red card with the reason, for example a permission prompt.
- A session whose Claude process has ended shows as unfinished straight away.
- A session with plan steps left that goes quiet shows as unfinished (amber, "unfinished 3d").
- A session cut off partway through a turn says "interrupted 3h".
- A card closes only when every step it still has open is accounted for: finished, or not needed with a reason.
- Another session can close a card that way (`questlog_close`). You can too: hover the card and click Close. The card names who closed it and each reason, and comes back if its own session reports again. Undo close takes it back.
- A step can name a path that proves it done, such as a build output or a removed worktree. Once its session is gone, the card closes itself when every open step checks out ("Closed by check").

### Pick up

<img src="docs/img/pickup.webp" alt="An unfinished session, Add checkout flow at 2 of 5. Below, the same row on hover shows its buttons, and the pointer on the play button shows the tooltip Reopen session." width="700">

- Unfinished sessions get a play button. One click reopens them in a Claude tab.
- If the session's folder isn't open in this window, it copies the resume command instead.
- A session active in the last 15 minutes asks first, in case it is running in another window.
- Unfinished sessions stay for 7 days. A reopened session gets its plan back.
- After `/clear` the new session keeps the plan it was working on: same plan name, same steps, the done ones still ticked. A finished plan is not carried, and a different task gets its own name.
- Parent plans: with a worktree registry, the sidebar shows each plan above the sessions of its repo.
- Restart note: a freshly started session is told the contents of `restart-note.md`, and the sidebar shows it at the top.

### This month and the terminal

- The tab title shows the stage and plan.
- A status line above the prompt shows the same. You can turn it off.
- Each finished step shows a toast.
- `/sessions` lists every live session.
- `/questlog` prints the plan, stage, done, now and todo of the current session.
- `/questlog-stats` prints this month: sessions, how they ended, steps done, by repo. The sidebar shows the same under "This month". Click a repo to see its plans, newest first, finished or not, and click a plan to see its steps and notes.
- A session with no steps is not counted, and a plan continued by `/clear` is counted once.
- A step can carry a link, such as its pull request. The step shows an Open link button, on the card and under "This month".
- A short session ID joins the tab title when two sessions share a title.

## Works in

| Where | What you get |
|---|---|
| Claude Code in a terminal | The mod alone: tab title, status line, toasts, `/sessions`, `/questlog`, `/questlog-stats` |
| VS Code | The extension adds the sidebar, status bar item and reopen |
| Cursor, VSCodium | The extension is on Open VSX. Untested |
| claude.ai/code on the web, desktop app, JetBrains | Untested |
| claude.ai chat | No |

The mod works without the extension. The extension shows nothing without the mod.

## Why not Claude Code's own session list?

Claude Code can already list your running sessions and tell you if one is waiting (`claude agents`). Questlog adds what each one is doing: its plan, the step it's on, and how far it has got.

## More

[How it works](docs/HOW-IT-WORKS.md): settings, slash commands, data, what it reads and sends, moving from Session Compass, session IDs, parent plans and the restart note. [Changelog](CHANGELOG.md). [Product page](https://macdaraomurchu.com/products/questlog/).

<sub>Develop: `cd extension && npm install && npm test && npm run package` · MIT, see [LICENSE](LICENSE)</sub>
