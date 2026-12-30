import { mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import * as vscode from "vscode";
import { decodeCache, encodeCache, parseAgents, sameLive, type LiveState } from "./live";
import { carryHosts, claimHolds, claimWindow, dropWindow, parentsOf, readClaims, WINDOWS_DIR, type WindowClaim } from "./windows";
import { MIGRATED_KEY, migrateSettings, OLD_SECTION } from "./migrate";
import { buildModel, monthPlanSteps, parseMessage, placeOf, worktreeRowsOf, type Section, type WebMessage } from "./model";
import { DISMISSED_FILE, LedgerReader, LIVE_CACHE_FILE, readText, Refresher } from "./refresh";
import type { StatEntry } from "../../mod/hooks/stats.ts";
import { pageHtml } from "./webview";
import { defaultScanPath, scanReader, writeScan, writeWhole, type ScanFile } from "./worktrees/scan";
import { claimPathFor, parallelOf, perRepoSecondsOf, scanDue, scanMinutesOf } from "./worktrees/due";
import { dropClaim, readClaim, takeClaim } from "./worktrees/claim";
import { refreshScan } from "./worktrees/refresh";
import { questlogDir } from "./worktrees/sources";
import { cliPathFileIn, cliPathText } from "../../mod/hooks/worktree-cli.ts";
import { realRun } from "./worktrees/run";
import { realListServers } from "./worktrees/servers-real";
import { isLinked } from "./worktrees/listing";
import { isOfferedByScan, isOpenableByScan, withoutWorktrees } from "./worktrees/view";
import { BUSY_TEXT, inUseReason, makeRemover, realExists, realLinkFs, removeCommandOf, removedPaths, reportText, resultText, wantsRescan, type BatchReport, type Busy, type FlowResult } from "./worktrees/close";
import { walkSize } from "./worktrees/size";
import {
  COPY_RESUME_COMMAND, DEFAULT_RESUME, isOfferedByPlans, OPEN_WORKTREE_COMMAND, openSlices, planOnlyRepos, plansForRepo, planSummary, resumeFromArg,
  sliceDescription, sliceLabel, worktreeFromArg, type ParentPlan, type Slice, type SliceState,
} from "./plans";
import {
  bar, COPY_ID_COMMAND, copyIdLink, description, groupByRepo, inOpenFolder, isInWorkspace, isStale, NOTE_FILE, PANE_COMMAND, paneLink, paneOpenOf, planOf,
  canResume, CLOSE_EXT, closeByHand, dismissedFrom, handCloseBlocked, hasWorkLeft, isSessionTab, resumeCommandOf, rowForTab, rowForWorkspace, sessionTagOf, type Close, type CloseStep, type Dismissed,
  sessionIdFromArg, statusText, stepsOf, visibleRows, accountedSteps, doneOf, nowOf, type AccountedStep, type Group, type Row,
} from "./rows";

const VIEW = "questlog.sessions";
// Ages in the tree and staleness tick on with no file change
const TICK_MS = 30_000;
// Every this many ticks (5 minutes) the rows folder is rescanned, in case the watcher missed a change
const RESCAN_TICKS = 10;
// `claude agents --json` starts a process: ask at most every questlog.agentViewSeconds, never faster than this
const MIN_LIVE_S = 5;
// An unfocused window keeps showing a shared answer up to this many intervals old
const STALE_LIVE_TICKS = 6;

/** Same folder the mod writes to: CLAUDE_CONFIG_DIR, else ~/.claude. */
const rowsDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "questlog");

const closePath = (id: string) => join(rowsDir(), `${id}${CLOSE_EXT}`);

// The rows folder, held in memory; extension writes say which file they touched, so the next refresh sees them at once
const refresher = new Refresher(rowsDir, (e) => void vscode.window.showWarningMessage(`Questlog could not close that card: ${e instanceof Error ? e.message : String(e)}`));

function writeClose(id: string, close: Close) {
  try {
    writeFileSync(closePath(id), JSON.stringify(close));
    refresher.changed(`${id}${CLOSE_EXT}`);
  } catch (e) {
    void vscode.window.showWarningMessage(`Questlog could not close that card: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// One flag per session; the mod polls it and opens or closes its Questlog pane
const paneFlag = (id: string) => join(rowsDir(), "panes", `${id}.json`);

function isPaneOpen(id: string) {
  try {
    return paneOpenOf(readFileSync(paneFlag(id), "utf8"));
  } catch {
    return false;
  }
}

function setPaneOpen(id: string, open: boolean) {
  mkdirSync(join(rowsDir(), "panes"), { recursive: true });
  writeFileSync(paneFlag(id), JSON.stringify({ open }));
}

const dismissedPath = () => join(rowsDir(), DISMISSED_FILE);

function readDismissed() {
  try {
    return dismissedFrom(readFileSync(dismissedPath(), "utf8"));
  } catch {
    return {};
  }
}

/** Adds one hidden session, drops entries for sessions that no longer have a row, and swaps the file in whole so a crash or a second window never leaves half a file. */
function saveDismissed(id: string, updatedAt: number, liveIds: readonly string[]) {
  const live = new Set(liveIds);
  const next = Object.fromEntries(Object.entries({ ...readDismissed(), [id]: updatedAt }).filter(([k]) => live.has(k)));
  const tmp = `${dismissedPath()}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, dismissedPath());
    refresher.changed(DISMISSED_FILE);
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // the warning below says what went wrong
    }
    void vscode.window.showWarningMessage(`Questlog could not hide that session: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const liveCachePath = () => join(rowsDir(), LIVE_CACHE_FILE);

/** Swapped in whole, like the dismissed file, so a second window never reads half of it. */
async function writeLiveCache(live: Map<string, LiveState> | undefined) {
  try {
    await writeWhole(liveCachePath(), encodeCache(Date.now(), live));
  } catch {
    // no cache: the next window to ask just asks for itself
  }
}

// The worktree scan cache and the claim a scanning window leaves beside it, both in questlog/worktrees/
const scanCachePath = () => defaultScanPath();
const scanClaimPath = () => claimPathFor(scanCachePath());
// The cache can run to hundreds of kilobytes: the reader parses it again only when the file changes. All async.
const readScanFile = scanReader();
const readScanClaim = () => readClaim(scanClaimPath());
// Put down, then read back: only the window whose claim is still on disk scans
const writeScanClaim = () => takeClaim(scanClaimPath(), process.pid, Date.now());
const dropScanClaim = () => dropClaim(scanClaimPath(), process.pid);

const windowsDir = () => join(rowsDir(), WINDOWS_DIR);
/** Where this window's number is kept across a reload, per workspace. */
const WINDOW_KEY = "questlog.windowNumber";
// How often, and how many times, a reloading window waits for its old extension host to give the number back
const WINDOW_WAIT_MS = 500;
const WINDOW_WAITS = 6;
// A process whose parent could not be read is asked about this many times, never on every poll
const MAX_HOST_ASKS = 2;

const placeText = ({ window, headless }: { window?: number; headless?: true }) => (headless ? "headless" : window ? `window ${window}` : "");

const notePath = () => join(rowsDir(), NOTE_FILE);

const folders = () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);

const expandHome = (p: string) => (p.startsWith("~/") || p === "~" ? join(homedir(), p.slice(1)) : p);

/** A checkbox under Settings in the panel. With worktrees off, none is read or shown. */
const sectionOn = (section: Section) => vscode.workspace.getConfiguration("questlog").get<boolean>(`${section}.enabled`, true);
const worktreesOn = () => sectionOn("worktrees");

/** The worktree registry: the setting, else workspaces/registry.json beside the session rows. */
const registryPath = () => {
  const set = vscode.workspace.getConfiguration("questlog").get<string>("registryPath")?.trim();
  return set ? expandHome(set) : join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "workspaces", "registry.json");
};

const STEP_MARK: Record<AccountedStep["status"], string> = {
  done: "$(pass-filled)",
  now: "$(arrow-right)",
  todo: "$(circle-large-outline)",
  "not needed": "$(close)",
};
const MAX_TOOLTIP_STEPS = 25;
const SHOW_DETAILS_COMMAND = "questlog.showDetails";
const DETAILS_VIEW_TYPE = "questlog.details";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Read-only page for one session, drawn in VS Code's own colours. */
function detailsHtml(r: Row, now: number, place: string) {
  const mark: Record<AccountedStep["status"], string> = { done: "&#10003;", now: "&#8594;", todo: "&#9675;", "not needed": "&#10005;" };
  // The same accounted view the card draws, so a closed step reads closed here too
  const steps = accountedSteps(r)
    .map((s) => `<li class="${s.status.replace(" ", "-")}"><span class="m">${mark[s.status]}</span><span>${esc(s.text)}${s.detail ? `<span class="d">${esc(s.detail)}</span>` : ""}</span></li>`)
    .join("");
  const where = [r.repo, r.where || r.branch, place].filter(Boolean).join(" · ");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:16px 20px;line-height:1.5}
h1{font-size:1.4em;margin:0 0 4px}
.meta{color:var(--vscode-descriptionForeground);margin:0 0 14px}
code{font-family:var(--vscode-editor-font-family)}
ul{list-style:none;padding:0;margin:12px 0 0}
li{padding:4px 0;display:flex;gap:10px}
.m{width:1.2em;text-align:center;flex:none}
li.done,li.not-needed{color:var(--vscode-descriptionForeground)}
li.now{font-weight:600;color:var(--vscode-textLink-foreground)}
.d{display:block;font-weight:400;color:var(--vscode-descriptionForeground);margin-top:2px}
</style></head><body>
<h1>${esc(planOf(r))}</h1>
<p class="meta">${r.total > 0 ? `${doneOf(r)}/${r.total} done` : "no steps yet"}${isStale(r, now) ? " · idle" : ""}${r.closed ? `<br>Closed by ${esc(r.closed.by.slice(0, 6))}${r.closed.byPlan ? ` ${esc(r.closed.byPlan)}` : ""}${r.closed.evidence ? `: ${esc(r.closed.evidence)}` : ""}` : ""}<br>${esc(where)}<br><code>${esc(r.cwd || "")}</code><br>Session <code>${esc(r.id)}</code> · updated ${esc(new Date(r.updatedAt).toLocaleTimeString())}</p>
<ul>${steps}</ul>
</body></html>`;
}

function tooltip(r: Row, now: number, scope: string, paneOpen: boolean, place: string) {
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**${planOf(r)}**${scope ? ` · ${scope}` : ""}\n\n`);
  const done = doneOf(r);
  if (r.total > 0) md.appendMarkdown(`\`${bar(done, r.total)}\` ${done}/${r.total}\n\n`);
  // The same accounted view the card draws: a closed step reads closed here too
  const steps = accountedSteps(r);
  // The arrow row marks the current step; "Now" is only spoken when the list cut hides it
  const current = nowOf(r);
  if (current && !steps.slice(0, MAX_TOOLTIP_STEPS).some((s) => s.status === "now")) md.appendMarkdown(`Now: ${current}\n\n`);
  steps.slice(0, MAX_TOOLTIP_STEPS).forEach((s, i) => {
    md.appendMarkdown(`${STEP_MARK[s.status]} `);
    md.appendText(s.text);
    md.appendMarkdown(i === Math.min(steps.length, MAX_TOOLTIP_STEPS) - 1 ? "\n\n" : "  \n");
  });
  if (steps.length > MAX_TOOLTIP_STEPS) md.appendMarkdown(`and ${steps.length - MAX_TOOLTIP_STEPS} more\n\n`);
  const where = [r.repo, r.where || r.branch, place].filter(Boolean).join(" · ");
  if (where) md.appendMarkdown(`${where}\n\n`);
  if (r.cwd) md.appendMarkdown(`\`${r.cwd}\`\n\n`);
  md.appendMarkdown(`Session \`${r.id}\` [Copy](${copyIdLink(r.id)}) · [${paneOpen ? "Hide panel" : "Show panel"}](${paneLink(r.id)})\n\n`);
  md.isTrusted = { enabledCommands: [COPY_ID_COMMAND, PANE_COMMAND] };
  md.appendMarkdown(`Updated ${new Date(r.updatedAt).toLocaleTimeString()}${isStale(r, now) ? " (idle)" : ""}`);
  return md;
}

/** The Questlog view: a webview fed a pure view model; the page posts messages back. */
class QuestlogView implements vscode.WebviewViewProvider {
  rows: Row[] = [];
  note: string[] = [];
  plans: ParentPlan[] = [];
  ledger: readonly StatEntry[] = [];
  dismissed: Dismissed = {};
  /** The 6 character tags of the Claude tabs open in this window, and the folders it has open. */
  openTags: ReadonlySet<string> = new Set();
  folders: string[] = [];
  /** Running sessions per `claude agents --json`; undefined until read, or when the command is off or fails. */
  live: Map<string, LiveState> | undefined;
  /** The open VS Code windows and the number each one claimed. */
  windows: WindowClaim[] = [];
  /** The session whose tab last had focus in this window; sticky while a file has focus. */
  focusedId: string | undefined;
  /** The worktree scan cache as last read; the page may only open or copy a path it holds. */
  scan: ScanFile | undefined;
  /** This window has a worktree scan under way. */
  scanning = false;
  view: vscode.WebviewView | undefined;

  constructor(private readonly onMessage: (m: WebMessage) => void) {}

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    const nonce = randomBytes(16).toString("hex");
    view.webview.html = pageHtml(nonce, view.webview.cspSource);
    view.webview.onDidReceiveMessage((v: unknown) => {
      const m = parseMessage(v);
      if (m) this.onMessage(m);
    });
    // Showing the panel is when this window starts asking `claude agents` again
    view.onDidChangeVisibility(() => this.onVisible?.());
    view.onDidDispose(() => {
      if (this.view === view) this.view = undefined;
    });
  }

  onVisible: (() => void) | undefined;

  fire() {
    const model = buildModel({ rows: this.rows, plans: this.plans, note: this.note, now: Date.now(), focusedId: this.focusedId, dismissed: this.dismissed, openTags: this.openTags, folders: this.folders, live: this.live, windows: this.windows, ledger: this.ledger, scan: this.scan, scanning: this.scanning, worktreesOn: sectionOn("worktrees"), monthOn: sectionOn("month") });
    void this.view?.webview.postMessage({ type: "model", model });
  }
}

export function activate(context: vscode.ExtensionContext) {
  if (!context.globalState.get(MIGRATED_KEY)) {
    void Promise.resolve(migrateSettings(vscode.workspace.getConfiguration(OLD_SECTION), vscode.workspace.getConfiguration("questlog")))
      .then(() => context.globalState.update(MIGRATED_KEY, true))
      .catch(() => undefined);
  }
  const tree = new QuestlogView((m) => {
    switch (m.type) {
      case "ready":
        update();
        break;
      case "refresh":
        update();
        void maybeScan(true);
        break;
      case "details":
        void vscode.commands.executeCommand(SHOW_DETAILS_COMMAND, m.id);
        break;
      case "copyId":
        void vscode.commands.executeCommand(COPY_ID_COMMAND, m.id);
        break;
      case "copySessionResume": {
        // The page only names a session; the host rebuilds the command from the row, so the page cannot choose the text
        const row = tree.rows.find((x) => x.id === m.id);
        // Same test the page's button used, re-run here: a row that does not offer the button is ignored
        const closed = !!row && (row.ended || (tree.live !== undefined && !tree.live.has(row.id)));
        const text = row && canResume(row, Date.now(), tree.openTags, tree.folders, closed) ? resumeCommandOf(row) : undefined;
        if (!row || !text) break;
        const copy = () => vscode.env.clipboard.writeText(text).then(() => vscode.window.setStatusBarMessage("Copied resume command: paste it in a terminal", 4000));
        // Reopen in a Claude tab when this window has the session's folder open; otherwise, or if the Claude extension has no such command, copy the command
        const here = row.cwd !== undefined && inOpenFolder(row.cwd, tree.folders);
        const go = () => (here ? Promise.resolve(vscode.commands.executeCommand("claude-vscode.editor.open", row.id)).catch(copy) : copy());
        // Questlog cannot see other windows or terminals: a session updated in the last 15 minutes may still be running there
        if (Date.now() - row.updatedAt < 15 * 60 * 1000) {
          void vscode.window
            .showWarningMessage("This session was active in the last 15 minutes and may be running in another window or a terminal.", "Open anyway", "Cancel")
            .then((pick) => { if (pick === "Open anyway") void go(); });
        } else void go();
        break;
      }
      case "dismiss": {
        const row = tree.rows.find((x) => x.id === m.id);
        if (row) {
          saveDismissed(row.id, row.updatedAt, tree.rows.map((x) => x.id));
          update();
        }
        break;
      }
      case "undoClose": {
        // Only a row this window read a close for, so the page cannot name a path
        const row = tree.rows.find((x) => x.id === m.id && x.closed);
        if (!row) break;
        // Whoever made it, a check would close the card again on the next tick: the close stays on disk, marked undone, until the session reports
        writeClose(row.id, { ...row.closed!, undone: true });
        update();
        break;
      }
      case "close":
        void closeFromPanel(m.id);
        break;
      case "pane":
        void vscode.commands.executeCommand(PANE_COMMAND, m.id);
        break;
      case "copyResume":
        if (isOfferedByPlans(tree.plans, "resume", m.text)) void vscode.commands.executeCommand(COPY_RESUME_COMMAND, m.text);
        break;
      case "openWorktree":
        // A path is opened only when the registry's plans or the last worktree scan offered it, and never for a folder that is gone
        if (isOfferedByPlans(tree.plans, "worktree", m.path) || isOpenableByScan(tree.scan, m.path)) void vscode.commands.executeCommand(OPEN_WORKTREE_COMMAND, m.path);
        break;
      case "copyPath":
        if (isOfferedByScan(tree.scan, m.path)) void vscode.env.clipboard.writeText(m.path).then(() => vscode.window.setStatusBarMessage(`Copied: ${m.path}`, 4000));
        break;
      case "worktreeRows": {
        // A block's rows past the first ten and its Closable ones, asked for when opened: too many to send with every model
        const rows = worktreeRowsOf(tree.scan, tree.plans, Date.now(), m.repoPath);
        if (rows) void tree.view?.webview.postMessage({ type: "worktreeRows", repoPath: m.repoPath, rows });
        break;
      }
      case "setSection":
        void setSection(m.section, m.on);
        break;
      case "closeWorktree":
        // The guard, the question, the fresh re-check and the removal are all in worktrees/close.ts; a path the last scan does not offer a removal for stops there
        void remover.one({ scan: tree.scan, path: m.path, command: removeCommand() }).then((r) => afterRemove(r, r.outcome === "busy" ? BUSY_TEXT : resultText(r), r.outcome === "removed" || r.outcome === "busy"));
        break;
      case "closeAllSafe":
        // The page names a repo only: the list is built from the last scan and shown in the confirmation
        void remover.allSafe({ scan: tree.scan, repoPath: m.repoPath, command: removeCommand() }).then((r) => afterRemove(r, r.outcome === "busy" ? BUSY_TEXT : reportText(r), r.outcome === "busy" || r.failed === undefined));
        break;
      case "openNote":
        void vscode.commands.executeCommand("vscode.open", vscode.Uri.file(notePath()));
        break;
      case "monthSteps":
        // One plan's steps, asked for when it is opened under "This month": they are too many to send with every model
        void tree.view?.webview.postMessage({ type: "monthSteps", id: m.id, steps: monthPlanSteps(tree.rows, tree.ledger ?? [], m.id) });
        break;
      case "openLink":
        // A step's link, written by a session: parseMessage let through only an http or https address
        void vscode.env.openExternal(vscode.Uri.parse(m.url, true));
        break;
    }
  });
  const viewReg = vscode.window.registerWebviewViewProvider(VIEW, tree);

  /** The person accounts for every open step, one at a time: finished, or not needed with a reason. Escape anywhere closes nothing. */
  async function closeFromPanel(id: string) {
    const row = tree.rows.find((x) => x.id === id);
    if (!row) return;
    if (row.closed) return void vscode.window.showInformationMessage(`Already closed by ${row.closed.by}. Undo that close first.`);
    if (!hasWorkLeft(row)) return;
    const steps: CloseStep[] = [];
    const title = `Close "${planOf(row)}"`;
    const open = stepsOf(row).filter((x) => x.status !== "done");
    // A row that counts steps it never listed has nothing to go through one by one: one reason for the lot
    if (open.length === 0) {
      const reason = await vscode.window.showInputBox({ title, prompt: "What proves the work is done", ignoreFocusOut: true, validateInput: (v) => (v.trim() ? undefined : "Give a reason") });
      if (reason === undefined) return;
      steps.push({ text: planOf(row), outcome: "finished", why: reason.trim() });
    }
    for (const s of open) {
      const pick = await vscode.window.showQuickPick(["Finished", "Not needed"], { title, placeHolder: s.text, ignoreFocusOut: true });
      if (!pick) return;
      let why = "";
      if (pick === "Not needed") {
        const reason = await vscode.window.showInputBox({ title, prompt: `Why "${s.text}" is not needed`, ignoreFocusOut: true, validateInput: (v) => (v.trim() ? undefined : "Give a reason") });
        if (reason === undefined) return;
        why = reason.trim();
      }
      steps.push({ text: s.text, outcome: pick === "Finished" ? "finished" : "not needed", why });
    }
    // The session may have reported, or another session closed the card, while the prompts were up: read the disk,
    // not tree.rows (the watcher may not have fired yet), so neither is overwritten without a word
    const fresh = await refresher.fresh(id);
    const blocked = handCloseBlocked(row, fresh.row, fresh.close);
    if (blocked) return void vscode.window.showInformationMessage(blocked);
    writeClose(row.id, closeByHand(row, steps, Date.now()));
    update();
  }

  const status = vscode.window.createStatusBarItem("questlog.status", vscode.StatusBarAlignment.Left, 50);
  status.name = "Questlog";

  let details: vscode.WebviewPanel | undefined;
  let detailsId = "";
  const drawDetails = () => {
    const row = tree.rows.find((x) => x.id === detailsId);
    if (details && row) details.webview.html = detailsHtml(row, Date.now(), placeText(placeOf(row, tree.live?.get(row.id), tree.windows)));
  };

  const log = vscode.window.createOutputChannel("Questlog");
  // Tells the mod where this extension's worktree script is, so a new session can get its worktree line.
  void writeWhole(cliPathFileIn(questlogDir()), cliPathText(context.extensionPath)).catch((e: unknown) => {
    log.appendLine(`${new Date().toISOString()} could not write the worktree CLI path: ${e instanceof Error ? e.message : String(e)}`);
  });
  // This window's own number, as the cards name it; shown once a second window is open
  const windowItem = vscode.window.createStatusBarItem("questlog.window", vscode.StatusBarAlignment.Left, 51);
  windowItem.name = "Questlog window number";
  windowItem.command = `${VIEW}.focus`;
  let windowNo: number | undefined;
  let claiming = false;
  let disposed = false;
  /** Takes a number, or checks that this window still holds its own. */
  const holdWindow = async () => {
    if (claiming || disposed) return;
    claiming = true;
    try {
      const preferred = windowNo ?? context.workspaceState.get<number>(WINDOW_KEY);
      let n = preferred ? await claimWindow(windowsDir(), process.pid, { preferred, onlyPreferred: true }) : undefined;
      for (let i = 0; preferred && !n && !windowNo && !disposed && i < WINDOW_WAITS; i++) {
        await new Promise((r) => setTimeout(r, WINDOW_WAIT_MS));
        n = await claimWindow(windowsDir(), process.pid, { preferred, onlyPreferred: true });
      }
      n ??= await claimWindow(windowsDir(), process.pid);
      // The window closed while this was asking: give the number back
      if (disposed) {
        if (n) dropWindow(windowsDir(), n);
        return;
      }
      if (n === windowNo) return;
      windowNo = n;
      void context.workspaceState.update(WINDOW_KEY, n);
      update();
    } catch (e) {
      log.appendLine(`${new Date().toISOString()} could not take a window number: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      claiming = false;
    }
  };
  // Removing a worktree: every decision is in worktrees/close.ts, where it is tested. Here it only gets VS Code's
  // confirmation, the real git, file system and server lister, and what this window knows about folders in use.
  const removeCommand = () => removeCommandOf(vscode.workspace.getConfiguration("questlog").get<unknown>("worktrees.removeCommand"));
  const remover = makeRemover({
    run: realRun,
    listServers: (known) => realListServers(realRun, known),
    exists: realExists,
    walk: (folder, onLink) => walkSize(folder, undefined, undefined, onLink),
    // From memory: the rows and the running sessions this window already holds, and the folders it has open
    inUse: (path) => inUseReason(path, { rows: tree.rows, live: tree.live, folders: folders(), now: Date.now() }),
    home: homedir(),
    fs: realLinkFs,
    confirm: ({ title, detail }) => Promise.resolve(vscode.window.showWarningMessage(title, { modal: true, detail }, "Remove")).then((pick) => pick === "Remove"),
  });
  // A scan that was under way while a folder was removed may write that worktree back: the next tick scans again
  let rescanWanted = false;
  /** After a removal or a batch: the removed folders leave the cache at once, the page is redrawn, and the person is told what happened. */
  const afterRemove = async (r: FlowResult | BatchReport | Busy, text: string, fine: boolean) => {
    const gone = removedPaths(r);
    if (gone.length > 0) {
      try {
        const scan = await readScanFile(scanCachePath());
        if (scan) await writeScan(scanCachePath(), withoutWorktrees(scan, gone));
      } catch (e) {
        log.appendLine(`${new Date().toISOString()} could not update the worktree cache after a removal: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (wantsRescan(r) || (gone.length > 0 && (tree.scanning || (await readScanClaim()) !== undefined))) rescanWanted = true;
    if (text) {
      log.appendLine(`${new Date().toISOString()} ${text}`);
      void (fine ? vscode.window.showInformationMessage(text) : vscode.window.showWarningMessage(text));
    }
    update();
  };

  let lastOutcome = "";
  let polling = false;
  /** Takes the answer. Off the refresh path, a change redraws. */
  const adopt = (next: Map<string, LiveState> | undefined, redraw = true) => {
    const same = (!next && !tree.live) || (next && tree.live && next.size === tree.live.size && [...next].every(([k, v]) => sameLive(v, tree.live!.get(k))));
    tree.live = next;
    if (!same && redraw) update();
  };
  const readLiveCache = async (maxAgeMs: number) => {
    const text = await readText(liveCachePath());
    return text === undefined ? undefined : decodeCache(text, Date.now(), maxAgeMs);
  };
  const hostAsks = new Map<number, number>();
  /** Finds the window host of each session it is not known for yet: one process call, and only when a session is new. */
  const placeSessions = async (next: Map<string, LiveState>) => {
    const pids = carryHosts(next, tree.live).filter((p) => (hostAsks.get(p) ?? 0) < MAX_HOST_ASKS);
    if (pids.length === 0) return;
    for (const p of pids) hostAsks.set(p, (hostAsks.get(p) ?? 0) + 1);
    const parents = await parentsOf(realRun, pids);
    for (const s of next.values()) if (s.pid && !s.host && parents.has(s.pid)) s.host = parents.get(s.pid);
  };
  // The command costs about half a CPU-second, so the windows share one answer per interval, and only a window showing the Questlog panel asks
  const pollLive = async (redraw = true) => {
    const cfg = vscode.workspace.getConfiguration("questlog");
    if (!cfg.get<boolean>("useAgentView", true)) {
      tree.live = undefined;
      return;
    }
    const gap = Math.max(MIN_LIVE_S, cfg.get<number>("agentViewSeconds", 10)) * 1000;
    const fresh = await readLiveCache(gap);
    if (fresh) return adopt(fresh.live, redraw);
    if (!tree.view?.visible) {
      // Nothing here to draw it on. Another window may be refreshing it; until it does, a short-lived answer beats none, and an old one is dropped
      return adopt((await readLiveCache(STALE_LIVE_TICKS * gap))?.live, redraw);
    }
    if (polling) return;
    polling = true;
    // Mark the cache fresh at once, carrying the old answer, so a second window with the panel open does not ask too
    await writeLiveCache((await readLiveCache(STALE_LIVE_TICKS * gap))?.live);
    // Fixed arguments, no user input; the shell is there because npm installs claude as claude.cmd on Windows
    const t0 = Date.now();
    execFile("claude", ["agents", "--json"], { timeout: 8000, windowsHide: true, shell: true, maxBuffer: 1 << 20 }, async (err, out) => {
      const next = err ? undefined : parseAgents(out);
      // One line per change of outcome, so a silent fall-back to the files is findable
      const outcome = err ? `failed: ${err.message.split("\n")[0]}` : next ? `ok, ${next.size} running` : "unreadable output";
      if (outcome !== lastOutcome) {
        log.appendLine(`${new Date().toISOString()} claude agents --json ${outcome} (${Date.now() - t0} ms)`);
        lastOutcome = outcome;
      }
      if (next) await placeSessions(next).catch(() => undefined);
      polling = false;
      void writeLiveCache(next);
      adopt(next);
    });
  };

  // The shown session's pane flag, read async after each draw; a toggle here sets it at once
  const paneOpen = new Map<string, boolean>();
  const readPane = async (id: string) => {
    const open = paneOpenOf((await readText(paneFlag(id))) ?? "");
    if (paneOpen.get(id) === open) return;
    paneOpen.set(id, open);
    draw();
  };

  /** Everything the host reads from disk, async; then one draw from memory. */
  const refreshOnce = async () => {
    await pollLive(false);
    const resumeCommand = vscode.workspace.getConfiguration("questlog").get<string>("resumeCommand")?.trim() || DEFAULT_RESUME;
    const snap = await refresher.refresh({ now: Date.now(), live: tree.live, registryPath: registryPath(), resumeCommand });
    tree.rows = snap.rows;
    tree.note = snap.note;
    tree.dismissed = snap.dismissed;
    tree.plans = snap.plans;
    tree.windows = (await readClaims(windowsDir())).filter((c) => claimHolds(c));
    // Off: no block is drawn and this window never scans; `questlog-wt scan` still writes the cache
    tree.scan = worktreesOn() ? await readScanFile(scanCachePath()) : undefined;
    draw();
  };

  // One refresh at a time; a call while one runs asks for one more after it, so no change is dropped
  let running: Promise<void> | undefined;
  let again = false;
  const update = () => {
    if (running) {
      again = true;
      return;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await refreshOnce();
        } catch (e) {
          log.appendLine(`${new Date().toISOString()} refresh failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      } while (again);
    })().finally(() => (running = undefined));
  };

  /** A panel checkbox. Written to the user's settings, so every window follows; a workspace that sets its own value keeps the say there. */
  const setSection = async (section: Section, on: boolean) => {
    const cfg = vscode.workspace.getConfiguration("questlog");
    const own = cfg.inspect<boolean>(`${section}.enabled`)?.workspaceValue !== undefined;
    try {
      await cfg.update(`${section}.enabled`, on, own ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
      // The settings change redraws every window's panel; worktrees turned on are also read now if a scan is due
      if (on && section === "worktrees") void maybeScan(false);
    } catch (e) {
      void vscode.window.showWarningMessage(`Questlog could not change the questlog.${section}.enabled setting: ${e instanceof Error ? e.message : String(e)}`);
      // The page has already moved its switch: put it back
      tree.fire();
    }
  };

  let lastScanOutcome = "";
  // When this window's last scan ended and whether it failed: a failing scan waits before it is tried again
  let lastScanAttemptAt: number | undefined;
  let lastScanFailed = false;
  // Set while the decision below reads the cache and the claim, so two calls in one window never both start a scan
  let deciding = false;
  /**
   * Starts a worktree scan when one is due: one per machine, only from a window showing the panel. The scan
   * runs as child processes and is never awaited by a refresh; when it ends the panel refreshes and reads the
   * cache again. `forced` (Refresh) skips the interval, never the running check or another window's fresh claim.
   */
  const maybeScan = async (forced: boolean) => {
    if (deciding || tree.scanning) return;
    deciding = true;
    let start = false;
    const cfg = vscode.workspace.getConfiguration("questlog");
    const cachePath = scanCachePath();
    try {
      // The scan takes its folders and registry entries from the refresher: let a refresh under way finish first
      if (running) await running;
      const [cache, claim] = await Promise.all([readScanFile(cachePath), readScanClaim()]);
      const { due } = scanDue({
        now: Date.now(),
        on: worktreesOn(),
        visible: tree.view?.visible === true,
        running: tree.scanning,
        forced: forced || rescanWanted,
        cacheScannedAt: cache?.scannedAt,
        claimAt: claim?.at,
        intervalMs: scanMinutesOf(cfg.get<number>("worktrees.scanMinutes")) * 60_000,
        lastAttemptAt: lastScanAttemptAt,
        lastFailed: lastScanFailed,
      });
      // The claim goes down before the first git call, so a second window with the panel open does not scan too
      start = due && (await writeScanClaim());
      if (start) {
        tree.scanning = true;
        rescanWanted = false;
      }
    } catch {
      start = false;
    } finally {
      deciding = false;
    }
    if (!start) return;
    tree.fire();
    const t0 = Date.now();
    const noted = (outcome: string, detail: string) => {
      // One line per change of outcome, so a scan that keeps failing is findable and a healthy one is quiet
      if (outcome === lastScanOutcome) return;
      log.appendLine(`${new Date().toISOString()} worktree scan ${detail} (${Date.now() - t0} ms)`);
      lastScanOutcome = outcome;
    };
    const { sessionCwds, entries } = refresher.scanInputs();
    try {
      const scan = await refreshScan({
        sessionCwds,
        entries,
        cachePath,
        run: realRun,
        listServers: (known) => realListServers(realRun, known),
        worktreeParallel: parallelOf(cfg.get<number>("worktrees.parallel")),
        perRepoMs: perRepoSecondsOf(cfg.get<number>("worktrees.perRepoSeconds")) * 1000,
      });
      const linked = scan.repos.reduce((n, r) => n + r.worktrees.filter(isLinked).length, 0);
      noted("ok", `ok, ${scan.repos.length} repos, ${linked} linked worktrees`);
      lastScanFailed = false;
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).split("\n")[0];
      noted(`failed: ${why}`, `failed: ${why}`);
      lastScanFailed = true;
    } finally {
      lastScanAttemptAt = Date.now();
      await dropScanClaim();
      tree.scanning = false;
      update();
    }
  };

  /** The panel, details page, badge and status bar, from what is in memory. Sync, and reads no file. */
  const draw = () => {
    drawDetails();
    tree.folders = folders();
    tree.openTags = new Set(vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => sessionTagOf(t.label))).filter((t): t is string => !!t));
    const now = Date.now();
    // A Claude tab's label is the title the mod set, which its row records. Questlog's own details page carries the plan
    // as its title too, so it is never read as the session's tab (it would mark the session "here" and silence Needs you).
    const active = vscode.window.tabGroups.activeTabGroup.activeTab;
    const isDetails = active?.input instanceof vscode.TabInputWebview && active.input.viewType.includes(DETAILS_VIEW_TYPE);
    const label = isDetails ? "" : active?.label ?? "";
    const headless = (r: Row) => !!placeOf(r, tree.live?.get(r.id), tree.windows).headless;
    const tab = rowForTab(tree.rows, label, now, headless);
    // A Claude tab with no row yet (no plan or message) is a session of its own: it must not inherit the last tab's focus
    const planless = !tab && isSessionTab(label);
    if (tab) tree.focusedId = tab.id;
    else if (planless) tree.focusedId = undefined;
    const focused = visibleRows(tree.rows, now, tree.dismissed).find((r) => r.id === tree.focusedId);
    const shown = focused ?? (planless ? undefined : rowForWorkspace(tree.rows, folders(), now, headless));
    tree.fire();
    const live = visibleRows(tree.rows, now, tree.dismissed).filter((r) => !isStale(r, now) && !r.ended && !r.closed);
    if (tree.view) tree.view.badge = live.length > 0 ? { value: live.length, tooltip: `${live.length} live session${live.length === 1 ? "" : "s"}` } : undefined;
    if (windowNo && tree.windows.length > 1) {
      windowItem.text = `$(window) W${windowNo}`;
      windowItem.tooltip = `This is window ${windowNo}. Questlog's cards name the window each session is open in.`;
      windowItem.show();
    } else {
      windowItem.hide();
    }
    if (shown) {
      status.text = `$(questlog-logo) ${statusText(shown)}`;
      status.tooltip = tooltip(shown, now, focused ? "this tab" : "this window", paneOpen.get(shown.id) ?? false, placeText(placeOf(shown, tree.live?.get(shown.id), tree.windows)));
      status.command = { title: "Show or hide the questlog panel", command: PANE_COMMAND, arguments: [shown.id] };
      status.show();
      void readPane(shown.id);
    } else {
      status.hide();
    }
  };

  // fs.watch fires several events per write; one refresh per burst
  let timer: NodeJS.Timeout | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(update, 150);
  };
  let watcher: FSWatcher | undefined;
  const startWatch = () => {
    if (watcher) return;
    try {
      // A watcher that names the file rereads only that file; one that cannot, or a new one that missed changes, rescans the folder
      watcher = watch(rowsDir(), (_event, name) => {
        refresher.changed(name);
        soon();
      });
      refresher.changed();
      watcher.on("error", () => {
        watcher?.close();
        watcher = undefined;
        refresher.changed();
      });
    } catch {
      // folder not made yet: the tick retries
    }
  };
  startWatch();
  // This month's ledger changes at most once a day (the mod's retention job): read on its own slow beat, never inside a refresh
  const ledgerReader = new LedgerReader(rowsDir);
  const readLedger = async () => {
    const next = await ledgerReader.read(Date.now());
    if (next === tree.ledger || (next.length === 0 && tree.ledger.length === 0)) return;
    tree.ledger = next;
    draw();
  };
  void readLedger();
  // Showing the panel also checks whether a worktree scan is due, so a first scan does not wait for the tick
  tree.onVisible = () => {
    update();
    void readLedger();
    void maybeScan(false);
  };
  let ticks = 0;
  const tick = setInterval(() => {
    startWatch();
    // fs.watch can drop events (a burst overflows its buffer, a network or WSL folder): a rescan now and then heals what it missed.
    // Files whose size and mtime have not moved are not read again, so this costs a readdir and a stat per file, async
    if (++ticks % RESCAN_TICKS === 0) {
      refresher.changed();
      void readLedger();
    }
    void holdWindow();
    update();
    void maybeScan(false);
  }, TICK_MS);
  // Cheap when the shared answer is still fresh; the interval setting decides how often it really asks
  const liveTick = setInterval(() => void pollLive(), MIN_LIVE_S * 1000);

  context.subscriptions.push(
    log,
    viewReg,
    status,
    windowItem,
    vscode.commands.registerCommand("questlog.refresh", () => {
      update();
      void maybeScan(true);
    }),
    vscode.commands.registerCommand(SHOW_DETAILS_COMMAND, (arg?: unknown) => {
      const id = sessionIdFromArg(arg);
      const row = tree.rows.find((x) => x.id === id);
      if (!row) return;
      detailsId = row.id;
      if (!details) {
        details = vscode.window.createWebviewPanel(DETAILS_VIEW_TYPE, "Session", { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {});
        details.onDidDispose(() => {
          details = undefined;
        });
        context.subscriptions.push(details);
      }
      details.title = planOf(row);
      details.reveal(vscode.ViewColumn.Beside, true);
      drawDetails();
    }),
    vscode.commands.registerCommand(COPY_ID_COMMAND, async (arg?: unknown) => {
      const id = sessionIdFromArg(arg);
      if (!id) return;
      await vscode.env.clipboard.writeText(id);
      vscode.window.setStatusBarMessage(`Copied session ID ${id}`, 3000);
    }),
    vscode.commands.registerCommand(PANE_COMMAND, (arg?: unknown) => {
      const id = sessionIdFromArg(arg);
      if (!id) return;
      const open = !isPaneOpen(id);
      setPaneOpen(id, open);
      paneOpen.set(id, open);
      vscode.window.setStatusBarMessage(open ? "Questlog panel on for this session" : "Questlog panel off for this session", 3000);
      update();
    }),
    vscode.commands.registerCommand(COPY_RESUME_COMMAND, async (arg?: unknown) => {
      const text = resumeFromArg(arg);
      if (!text) return;
      await vscode.env.clipboard.writeText(text);
      vscode.window.setStatusBarMessage(`Copied: ${text}`, 4000);
    }),
    vscode.commands.registerCommand(OPEN_WORKTREE_COMMAND, async (arg?: unknown) => {
      const path = worktreeFromArg(arg);
      if (path) await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(path), { forceNewWindow: true });
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("questlog")) update();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(update),
    // Fires on focus moves and on label changes, so a retitled tab is picked up too
    vscode.window.tabGroups.onDidChangeTabs(update),
    vscode.window.tabGroups.onDidChangeTabGroups(update),
    // A window closed mid-scan gives its claim back, so the next window does not wait ten minutes
    { dispose: () => { disposed = true; if (windowNo) dropWindow(windowsDir(), windowNo); clearInterval(tick); clearInterval(liveTick); clearTimeout(timer); watcher?.close(); if (tree.scanning) void dropScanClaim(); } },
  );
  void holdWindow();
  update();
}

export function deactivate() {}
