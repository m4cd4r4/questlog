import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveState } from "../src/live.ts";
import { carryHosts, claimHolds, claimWindow, dropWindow, parentsOf, parseParents, readClaims, windowOf } from "../src/windows.ts";

const NOW = 1_800_000_000_000;
const BOOT = NOW - 3_600_000;
const withDir = async (f: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "questlog-windows-"));
  try { await f(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
/** Claims as if only these processes were running. */
const at = (...running: number[]) => ({ now: NOW, bootAt: BOOT, runs: (pid: number) => running.includes(pid) });

test("windows take the lowest free number, and a window that asks again keeps its own", () => withDir(async (dir) => {
  const o = at(11, 22, 33);
  assert.equal(await claimWindow(dir, 11, o), 1);
  assert.equal(await claimWindow(dir, 22, o), 2);
  assert.equal(await claimWindow(dir, 11, o), 1);
  dropWindow(dir, 1);
  assert.equal(await claimWindow(dir, 33, o), 1);
  assert.deepEqual((await readClaims(dir)).map((c) => [c.n, c.pid]), [[1, 33], [2, 22]]);
}));

test("windows opening at the same moment get different numbers", () => withDir(async (dir) => {
  const pids = [11, 12, 13, 14, 15, 16];
  const got = await Promise.all(pids.map((pid) => claimWindow(dir, pid, at(...pids))));
  assert.deepEqual([...got].sort(), [1, 2, 3, 4, 5, 6]);
}));

test("a crashed window's number is free again, and so is one from before a restart whose process ID is back in use", () => withDir(async (dir) => {
  writeFileSync(join(dir, "1.json"), JSON.stringify({ pid: 11, at: NOW - 1000 }));
  writeFileSync(join(dir, "2.json"), JSON.stringify({ pid: 22, at: BOOT - 600_000 }));
  assert.equal(await claimWindow(dir, 33, at(22, 33)), 1);
  assert.equal(await claimWindow(dir, 44, at(22, 33, 44)), 2);
}));

test("a reloaded window takes its old number back once its old process has gone, and waits while it has not", () => withDir(async (dir) => {
  await claimWindow(dir, 11, at(11));
  await claimWindow(dir, 22, at(11, 22));
  assert.equal(await claimWindow(dir, 23, { ...at(11, 22, 23), preferred: 2, onlyPreferred: true }), undefined);
  assert.equal(await claimWindow(dir, 23, { ...at(11, 23), preferred: 2, onlyPreferred: true }), 2);
  assert.equal(await claimWindow(dir, 44, { ...at(11, 23, 44), preferred: 2 }), 3);
}));

test("a half-written claim is left alone for a minute, then taken; other files are not claims", () => withDir(async (dir) => {
  const path = join(dir, "1.json");
  writeFileSync(path, "{");
  writeFileSync(join(dir, "note.txt"), "x");
  utimesSync(path, NOW / 1000, NOW / 1000);
  assert.equal(await claimWindow(dir, 11, at(11)), 2);
  utimesSync(path, NOW / 1000 - 120, NOW / 1000 - 120);
  assert.equal(await claimWindow(dir, 22, at(11, 22)), 1);
  assert.deepEqual(readdirSync(dir).sort(), ["1.json", "2.json", "note.txt"]);
}));

test("the running process holds its own claim, by the real process list and boot time", () => {
  assert.equal(claimHolds({ n: 1, pid: process.pid, at: Date.now() }), true);
});

const live = (o: Partial<LiveState>): LiveState => ({ status: "busy", ...o });

test("a session is in the window whose process started it; one in a terminal is in none", () => {
  const claims = [{ n: 1, pid: 11, at: NOW }, { n: 3, pid: 33, at: NOW }];
  assert.equal(windowOf(live({ host: 33 }), claims), 3);
  assert.equal(windowOf(live({ host: 99 }), claims), undefined);
  assert.equal(windowOf(live({}), claims), undefined);
  assert.equal(windowOf(undefined, claims), undefined);
});

test("each process is looked up once: again when it changes, never for a background job", () => {
  const prev = new Map([["a", live({ pid: 1, host: 11 })], ["b", live({ pid: 2, host: 11 })]]);
  const next = new Map([["a", live({ pid: 1 })], ["b", live({ pid: 5 })], ["c", live({ pid: 6 })], ["job", live({ pid: 7, background: true })], ["d", live({})]]);
  assert.deepEqual(carryHosts(next, prev), [5, 6]);
  assert.equal(next.get("a")!.host, 11);
  assert.equal(next.get("b")!.host, undefined);
});

test("parents are read from either program's output, and a failed run gives none", async () => {
  assert.deepEqual([...parseParents("10 1\r\n  20   2 \nnoise\n\n30 x\n")], [[10, 1], [20, 2]]);
  const calls: string[][] = [];
  const run = (async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return { code: 0, stdout: "10 1\n", stderr: "" }; }) as never;
  assert.deepEqual([...await parentsOf(run, [10], "linux")], [[10, 1]]);
  assert.equal(calls[0][0], "ps");
  await parentsOf(run, [10, 20], "win32");
  assert.match(calls[1].join(" "), /ProcessId=10 or ProcessId=20/);
  assert.equal((await parentsOf(run, [], "linux")).size, 0);
  assert.equal(calls.length, 2, "nothing to look up runs nothing");
  const failed = (async () => ({ code: 1, stdout: "", stderr: "no" })) as never;
  assert.equal((await parentsOf(failed, [10], "linux")).size, 0);
});
