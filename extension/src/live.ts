// What `claude agents --json` says about running sessions. Pure, so node --test runs it directly.
// The command lists every live Claude Code process on this machine, VS Code sessions included.

export type LiveStatus = "busy" | "idle" | "waiting";

export type LiveState = {
  status: LiveStatus;
  /** Why it waits: "permission prompt", "input needed", ... */
  waitingFor?: string;
  /** A background job: it runs in no window. */
  background?: true;
  pid?: number;
  /** The process that started it: for a Claude tab, its window's extension host (windows.ts). */
  host?: number;
};

const STATUSES: readonly string[] = ["busy", "idle", "waiting"];

const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined);
const stateOf = (s: { status?: unknown; waitingFor?: unknown; pid?: unknown; host?: unknown }, background: boolean): LiveState => {
  const pid = num(s.pid), host = num(s.host);
  return {
    status: s.status as LiveStatus, waitingFor: typeof s.waitingFor === "string" ? s.waitingFor : undefined,
    ...(background ? { background: true as const } : {}), ...(pid ? { pid } : {}), ...(host ? { host } : {}),
  };
};

/** Whether two answers draw the same. */
export const sameLive = (a: LiveState | undefined, b: LiveState | undefined) =>
  a?.status === b?.status && a?.waitingFor === b?.waitingFor && a?.background === b?.background && a?.host === b?.host;

/** What the windows share: one result per interval, written by whichever window asked last. `live` is absent when the command failed. */
export type LiveCache = { at: number; live?: Array<[string, LiveState]> };

export const encodeCache = (at: number, live: ReadonlyMap<string, LiveState> | undefined): string =>
  JSON.stringify({ at, ...(live ? { live: [...live] } : {}) } satisfies LiveCache);

/** A cache newer than `maxAgeMs`, else undefined. A failed read is a cache too: `live` is undefined inside it, so no window retries sooner than the interval. */
export const decodeCache = (text: string, now: number, maxAgeMs: number): { live: Map<string, LiveState> | undefined } | undefined => {
  let v: Partial<LiveCache> | null;
  try {
    v = JSON.parse(text) as Partial<LiveCache> | null;
  } catch {
    return undefined;
  }
  if (!v || typeof v.at !== "number" || now - v.at >= maxAgeMs || v.at > now + 5000) return undefined;
  if (!Array.isArray(v.live)) return { live: undefined };
  const live = new Map<string, LiveState>();
  for (const e of v.live) {
    const [id, s] = (Array.isArray(e) ? e : []) as [unknown, Partial<LiveState> | undefined];
    if (typeof id === "string" && s && STATUSES.includes(s.status as string)) live.set(id, stateOf(s, s.background === true));
  }
  return { live };
};

/** Session id to live state. Undefined when the output is not a session list, so the caller keeps its file-based view. */
export const parseAgents = (text: string): Map<string, LiveState> | undefined => {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(v)) return undefined;
  const live = new Map<string, LiveState>();
  for (const s of v as Array<Record<string, unknown> | null>) {
    if (!s || typeof s.sessionId !== "string") continue;
    // `status` is only present while the process is alive; a finished background job has only `state`
    if (typeof s.status !== "string" || !STATUSES.includes(s.status)) continue;
    live.set(s.sessionId, stateOf({ status: s.status, waitingFor: s.waitingFor, pid: s.pid }, s.kind === "background"));
  }
  return live;
};
