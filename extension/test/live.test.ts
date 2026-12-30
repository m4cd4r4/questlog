import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, dirname } from "node:path";
import { decodeCache, encodeCache, parseAgents, sameLive, type LiveState } from "../src/live.ts";
import { LIVE_CACHE_FILE } from "../src/refresh.ts";
import { CLAIM_FILE, claimPathFor } from "../src/worktrees/due.ts";
import { defaultScanPath, SCAN_CACHE_FILE } from "../src/worktrees/scan.ts";

test("parseAgents maps live sessions by id and keeps why one is waiting", () => {
  const live = parseAgents(JSON.stringify([
    { pid: 1, cwd: "c", kind: "interactive", sessionId: "a", name: "A", status: "busy" },
    { pid: 2, cwd: "c", kind: "interactive", sessionId: "b", status: "waiting", waitingFor: "input needed" },
  ]));
  assert.deepEqual([...live!], [["a", { status: "busy", waitingFor: undefined, pid: 1 }], ["b", { status: "waiting", waitingFor: "input needed", pid: 2 }]]);
});

test("parseAgents skips a finished background job, which has a state but no status", () => {
  const live = parseAgents(JSON.stringify([{ kind: "background", id: "x", sessionId: "a", state: "done" }]));
  assert.equal(live!.size, 0);
});

test("a running background job is marked, and the mark, process and window process survive the shared cache", () => {
  const live = parseAgents(JSON.stringify([{ pid: 7, kind: "background", sessionId: "j", status: "busy" }, { pid: 8, kind: "interactive", sessionId: "t", status: "idle" }]))!;
  assert.equal(live.get("j")!.background, true);
  assert.equal("background" in live.get("t")!, false);
  live.get("t")!.host = 80;
  const back = decodeCache(encodeCache(1000, live), 1001, 10_000)!.live!;
  assert.deepEqual([back.get("j")!.background, back.get("t")!.pid, back.get("t")!.host], [true, 8, 80]);
});

test("a cache with a bad process number keeps the session without it", () => {
  const live = decodeCache(JSON.stringify({ at: 1000, live: [["a", { status: "busy", pid: "8; x", host: -1 }]] }), 1001, 10_000)!.live!;
  assert.deepEqual(live.get("a"), { status: "busy", waitingFor: undefined });
});

test("a session that is placed in a window draws anew; a changed process alone does not", () => {
  const a: LiveState = { status: "busy", pid: 1 };
  assert.equal(sameLive(a, { ...a, pid: 2 }), true);
  assert.equal(sameLive(a, { ...a, host: 11 }), false);
  assert.equal(sameLive(a, { ...a, background: true }), false);
});

test("parseAgents returns undefined for anything that is not a list, so the file view stands alone", () => {
  assert.equal(parseAgents(""), undefined);
  assert.equal(parseAgents("Error: not signed in"), undefined);
  assert.equal(parseAgents("{}"), undefined);
  assert.equal(parseAgents("[null, 3, {}]")!.size, 0);
});

test("the shared cache round-trips and is only good while it is younger than the interval", () => {
  const live = new Map([["b", { status: "waiting" as const, waitingFor: "input needed" }]]);
  const text = encodeCache(1000, live);
  assert.deepEqual([...decodeCache(text, 1000 + 9_999, 10_000)!.live!], [...live]);
  assert.equal(decodeCache(text, 1000 + 10_000, 10_000), undefined);
});

test("a failed read is cached too, so no window retries sooner than the interval", () => {
  assert.deepEqual(decodeCache(encodeCache(1000, undefined), 2000, 10_000), { live: undefined });
});

test("a damaged or future-dated cache is ignored", () => {
  assert.equal(decodeCache("", 0, 10_000), undefined);
  assert.equal(decodeCache("[]", 0, 10_000), undefined);
  assert.equal(decodeCache(encodeCache(900_000, new Map()), 1000, 10_000), undefined);
});

test("the live cache, the worktree scan cache and the scan claim are three different files, none a session row", () => {
  const scan = defaultScanPath({ CLAUDE_CONFIG_DIR: "/work/config" }, "/work/home");
  const names = [LIVE_CACHE_FILE, basename(scan), basename(claimPathFor(scan))];
  assert.deepEqual(names, [LIVE_CACHE_FILE, SCAN_CACHE_FILE, CLAIM_FILE]);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 3);
  for (const n of names) assert.equal(n.endsWith(".json"), false, n);
  // The scan cache and the claim sit in their own subfolder, never beside the session rows
  assert.equal(basename(dirname(scan)), "worktrees");
  assert.equal(dirname(claimPathFor(scan)), dirname(scan));
});
