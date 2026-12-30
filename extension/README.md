# Questlog

A sidebar for the parallel Claude Code sessions you have running: which repo, which branch, what plan, which step.

Click the Questlog icon in the Activity Bar to open **Sessions**. Sessions are grouped by repo and shown as cards. Each shows its plan, a progress bar, and the step it is on, with a summary strip and All, Active and Unfinished filters above them. The status bar shows the stage of the session in the active tab.

## Pick up where you stopped

Sessions with plan steps left get a play button. One click reopens the session in a Claude tab.

![An unfinished session row with the play button that reopens it](https://raw.githubusercontent.com/m4cd4r4/questlog/main/extension/media/walkthrough/4-unfinished.png)

## This month

Under the sessions, **This month** counts the month's sessions: how many finished, how many were closed, how many are unfinished, and steps done. Click a repo to see its plans, newest first, and click a plan to see its steps and notes. A step with a link, such as its pull request, shows an Open link button.

## Needs the mod

This extension only reads what the **questlog mod** writes to `~/.claude/questlog/` (or `$CLAUDE_CONFIG_DIR/questlog/`). Without the mod the view is empty. Install the mod from your terminal:

```
claude plugin marketplace add m4cd4r4/questlog
claude plugin install questlog@questlog
```

## Details

- A session appears once Claude calls the `questlog` tool, which the mod adds and asks Claude to use for tasks of 3 or more steps.
- A finished session, or one with no plan steps yet, that goes quiet for 6 hours is marked idle and dropped after 24 hours. One with plan steps left that goes quiet shows as unfinished (amber) and stays for 7 days. Sessions continued with /clear, finished sessions in closed tabs, and sessions that never got a message or a plan are hidden.
- With two or more VS Code windows open, each card shows its window's number, such as W2, and each window shows its own number in the status bar. A session with no window, such as a background job, is marked "headless".
- Click the short ID on a card to copy the full session ID.
- Hover a card and click x to hide it. It comes back if the session updates.
- If `restart-note.md` exists in the same folder, it is shown at the top of the view.
- The **Refresh** button re-reads the folder.
- The Worktrees section runs `git` in each worktree and reads its folder to get its size. A worktree is removed only when you click Remove worktree and confirm. Removing runs `git worktree remove`, and deletes the local branch only when nothing on it is missing from its upstream or its pull request.
- One network request: `gh pr list`, to see if a branch's pull request is merged. Nothing else is sent.

Source and mod: [github.com/m4cd4r4/questlog](https://github.com/m4cd4r4/questlog). Licence: MIT.
