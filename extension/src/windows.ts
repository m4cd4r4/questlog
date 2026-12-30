// Which VS Code window a session runs in. No vscode import, so node --test runs it directly.
//
// VS Code gives a window no number, so each window claims one: a file questlog/windows/<n>.json naming its extension
// host's process. A Claude tab is a child process of that host, so a session's parent process says which window it is
// in. Nothing is asked of the session, so a tab VS Code restored before this extension started is placed too.
import { rmSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import type { LiveState } from "./live.ts";
import type { Run } from "./worktrees/run.ts";

export const WINDOWS_DIR = "windows";

/** `pid` is the window's extension host; 0 for a file that could not be read, which another window may be writing. */
export type WindowClaim = { n: number; pid: number; at: number };

const fileOf = (dir: string, n: number) => join(dir, `${n}.json`);
/** A file with no readable pid counts as being written for this long. */
const WRITING_MS = 60_000;
/** Slack on the boot time, which is worked out from the uptime. */
const BOOT_SLACK_MS = 60_000;

const pidRuns = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // Not allowed to signal it: it is there
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Whether a claim's window is still open. One from before the last boot is not, though its pid may be in use again. */
export const claimHolds = (c: WindowClaim, now = Date.now(), runs: (pid: number) => boolean = pidRuns, bootAt = now - uptime() * 1000) =>
  c.pid === 0 ? now - c.at < WRITING_MS : c.at >= bootAt - BOOT_SLACK_MS && runs(c.pid);

/** Every claim on disk, lowest number first; the closed windows' too. */
export const readClaims = async (dir: string): Promise<WindowClaim[]> => {
  const names = await readdir(dir).catch(() => [] as string[]);
  const found = await Promise.all(names.map(async (name): Promise<WindowClaim | undefined> => {
    const n = Number(/^([1-9]\d{0,3})\.json$/.exec(name)?.[1]);
    if (!n) return undefined;
    const path = fileOf(dir, n);
    try {
      const v = JSON.parse(await readFile(path, "utf8")) as Partial<WindowClaim> | null;
      if (v && Number.isInteger(v.pid) && typeof v.at === "number") return { n, pid: v.pid!, at: v.at };
    } catch {
      // half-written or damaged: its age says which
    }
    return stat(path).then((s) => ({ n, pid: 0, at: s.mtimeMs }), () => undefined);
  }));
  return found.filter((c): c is WindowClaim => !!c).sort((a, b) => a.n - b.n);
};

export type ClaimOptions = {
  /** The number this window had before a reload; taken again when it is free. */
  preferred?: number;
  /** Take the preferred number or none: a reloading window's old host may still hold it for a moment. */
  onlyPreferred?: boolean;
  now?: number;
  runs?: (pid: number) => boolean;
  bootAt?: number;
};

/**
 * This window's number: the one it already holds, else the preferred one, else the lowest free. The file is created
 * exclusively, so two windows opening together get different numbers. Both may clear the same closed window's file,
 * and the second can then remove the first's new claim: the host calls this again on its tick, and the loser moves on.
 */
export const claimWindow = async (dir: string, pid: number, { preferred, onlyPreferred = false, now = Date.now(), runs, bootAt }: ClaimOptions = {}): Promise<number | undefined> => {
  await mkdir(dir, { recursive: true });
  const claims = await readClaims(dir);
  const mine = claims.find((c) => c.pid === pid && claimHolds(c, now, runs, bootAt));
  if (mine) return mine.n;
  const held = new Set(claims.filter((c) => claimHolds(c, now, runs, bootAt)).map((c) => c.n));
  const closed = new Set(claims.filter((c) => !held.has(c.n)).map((c) => c.n));
  const lowest = Array.from({ length: claims.length + 20 }, (_, i) => i + 1);
  for (const n of [...(preferred ? [preferred] : []), ...(onlyPreferred ? [] : lowest)]) {
    if (held.has(n)) continue;
    try {
      if (closed.has(n)) await rm(fileOf(dir, n), { force: true });
      await writeFile(fileOf(dir, n), JSON.stringify({ pid, at: now }), { flag: "wx" });
      return n;
    } catch (e) {
      // Another window took it first
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  return undefined;
};

/** Gives the number back. Sync: it runs while the extension host shuts down. */
export const dropWindow = (dir: string, n: number) => {
  try {
    rmSync(fileOf(dir, n), { force: true });
  } catch {
    // the next window to look sees that its process is gone
  }
};

/** The number of the window a running session is in; undefined for one in a terminal, or not placed yet. */
export const windowOf = (lv: LiveState | undefined, claims: readonly WindowClaim[]) =>
  lv?.host ? claims.find((c) => c.pid === lv.host)?.n : undefined;

const isPid = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

/**
 * Carries each session's parent process over from the last answer (a process never changes parent) and returns the
 * processes still to look up. A background job is in no window, so it is never looked up.
 */
export const carryHosts = (next: ReadonlyMap<string, LiveState>, prev: ReadonlyMap<string, LiveState> | undefined): number[] => {
  const missing: number[] = [];
  for (const [id, s] of next) {
    if (s.background || !isPid(s.pid)) continue;
    const old = prev?.get(id);
    if (old?.host && old.pid === s.pid) s.host = old.host;
    else missing.push(s.pid);
  }
  return missing;
};

/** "<pid> <parent pid>" per line, from either program. */
export const parseParents = (text: string): Map<number, number> => {
  const out = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), Number(m[2]));
  }
  return out;
};

/** The parent of each process, in one call. Empty when the program could not be run. */
export const parentsOf = async (run: Run, pids: readonly number[], platform: string = process.platform): Promise<Map<number, number>> => {
  const list = pids.filter(isPid);
  if (list.length === 0) return new Map();
  const opts = { cwd: tmpdir(), timeoutMs: 8000 };
  const r = platform === "win32"
    ? await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Get-CimInstance Win32_Process -Filter '${list.map((p) => `ProcessId=${p}`).join(" or ")}' -Property ProcessId,ParentProcessId | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }`], opts)
    : await run("ps", ["-o", "pid=,ppid=", "-p", list.join(",")], opts);
  return parseParents(r.stdout);
};
