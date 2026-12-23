/**
 * The Gilded Flagon - local service.
 * Owns the save file, the game clock, the village sync and the Work Status rows.
 * OFFLINE-FIRST: gameplay never touches the network. Village sync is
 * fire-and-forget, serves from a local cache, and queues outbound actions.
 */
import http from "node:http";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createServiceHost } from "@openchamber/sdk";
import {
  applyAction, createState, migrate, tick,
  type GameState,
} from "../shared/engine";
import { rescueCorruptState } from "../shared/engine";
import {
  emptyCache, syncVillage, type SyncResult, type TavernSummary,
  type VillageCache, type VillageDeps,
} from "../shared/village";
import { buildStatusRows, type WelcomeBack } from "../shared/status";

const execFileP = promisify(execFile);

const DATA_DIR = path.join(os.homedir(), ".openchamber-extensions", "gilded-flagon");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const CACHE_FILE = path.join(DATA_DIR, "village-cache.json");
const WELCOME_FILE = path.join(DATA_DIR, "welcome.json");
const DRY_RUN = process.env.OPENCHAMBER_TAVERN_VILLAGE_DRY_RUN === "1";

interface WelcomeRecord { at: number; secs: number; coins: number; note?: string }

let state: GameState = loadState();
let cache: VillageCache = emptyCache(state.settings.repo);
let welcome: WelcomeRecord | null = loadWelcome();
let lastSyncAt = 0;
let lastTouchAt = Date.now();
let syncing: Promise<SyncResult> | null = null;
let lastSaveAt = 0;
let villageLastSyncAt = 0;

function atomicWrite(file: string, data: string): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function loadState(): GameState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    const migrated = migrate(raw, Date.now());
    if (JSON.stringify(migrated) !== JSON.stringify(raw)) saveState(migrated);
    return migrated;
  } catch {
    const now = Date.now();
    // Keep the ruined page: set it aside before starting a fresh ledger,
    // and tell the keeper on their next visit.
    try {
      fs.renameSync(STATE_FILE, `${STATE_FILE.replace(/\.json$/, "")}.corrupt-${now}.json`);
    } catch { /* best effort */ }
    const fresh = rescueCorruptState(now);
    saveState(fresh);
    saveWelcome({ at: now, secs: 0, coins: 0, note: "An unreadable ledger was found and set aside in the cellar. A fresh one was begun." });
    return fresh;
  }
}

function saveState(s: GameState): void {
  state = s;
  lastSaveAt = Date.now();
  try { atomicWrite(STATE_FILE, JSON.stringify(s)); } catch (e) { console.error("state save failed", e); }
}

function loadWelcome(): WelcomeRecord | null {
  try { return JSON.parse(fs.readFileSync(WELCOME_FILE, "utf8")); } catch { return null; }
}

function saveWelcome(w: WelcomeRecord | null): void {
  welcome = w;
  try {
    if (w) atomicWrite(WELCOME_FILE, JSON.stringify(w));
    else fs.rmSync(WELCOME_FILE, { force: true });
  } catch { /* best effort */ }
}

// Cached login so the panel boot path never blocks on gh.
let loginPromise: Promise<string> | null = null;
function ensureLogin(): string {
  if (state.village.login) return state.village.login;
  if (!loginPromise) {
    loginPromise = ghJson(["api", "user", "--jq", ".login"])
      .then((r) => {
        const login = typeof r === "string" ? r.trim() : "";
        if (login) saveState(applyAction(state, Date.now(), { type: "setLogin", login }).state);
        return login;
      })
      .catch(() => "");
  }
  return "";
}

async function ghJson(args: string[]): Promise<unknown> {
  const { stdout } = await execFileP("gh", args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024 });
  const text = stdout.trim();
  try { return JSON.parse(text); } catch { return text; }
}

const deps: VillageDeps = {
  fetchJson: async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.json();
  },
  ghJson: async (args) => {
    if (DRY_RUN && args[0] === "api" && args.includes("-X")) {
      const method = args[args.indexOf("-X") + 1];
      if (method === "PUT" || method === "DELETE") {
        console.log(`[dry-run] gh ${args.slice(0, 3).join(" ")} ...`);
        return { dryRun: true, sha: "dry-run-sha", content: { sha: "dry-run-sha" } };
      }
    }
    return ghJson(args);
  },
  log: (msg) => console.log(`[village] ${msg}`),
};

// --- OFFLINE-FIRST sync scheduler: never on a request path, never blocks. ---
function syncNeeded(now: number): boolean {
  if (!state.village.login) return false;
  if (state.village.queue.length > 0) return true;
  if (state.counts.published === 0) return true;
  return now - lastSyncAt >= (cache.offline ? 60_000 : 15 * 60_000);
}

function runSync(): Promise<SyncResult> {
  if (syncing) return syncing;
  lastSyncAt = Date.now();
  villageLastSyncAt = lastSyncAt;
  syncing = syncVillage(state, cache, deps, Date.now())
    .then((r) => {
      cache = r.cache;
      // Actions taken while the sync was in flight must survive: replay the
      // sync's ledger ops on the live state, not the snapshot it started from.
      let live = state;
      for (const op of r.reapply) live = op(live);
      saveState(live);
      try { atomicWrite(CACHE_FILE, JSON.stringify(r.cache)); } catch { /* best effort */ }
      return r;
    })
    .catch((e) => {
      // Belt over the belt: syncVillage never throws.
      cache = { ...cache, offline: true, note: "The village is quiet (offline)." };
      console.error("sync crashed", e);
      return { state, cache, flushed: [], collectedGifts: 0, collectedTips: 0, published: false, reapply: [] };
    })
    .finally(() => { syncing = null; });
  return syncing;
}

function maybeSync(): void {
  const now = Date.now();
  if (now - lastTouchAt > 20 * 60_000) return; // taverns sleep with their keeper
  if (!syncNeeded(now)) return;
  void runSync();
}

/** Income accrual: timestamps, not timers. Called at start and on every request. */
function advanceClock(): void {
  const now = Date.now();
  const was = tick(state, now, { online: true });
  if (was.coinsEarned > 0 && was.offlineSecs > 60) {
    saveWelcome({ at: now, secs: was.offlineSecs, coins: was.coinsEarned });
  }
  // Income is recomputed from timestamps, so a skipped poll save loses nothing.
  // Idle polls write at most every 30s; the welcome transition always writes.
  if (was.state !== state && (was.offlineSecs > 60 || now - lastSaveAt >= 30_000)) saveState(was.state);
}

// --- HTTP surface (bearer-auth, 127.0.0.1) ---
const host = createServiceHost({ env: process.env });
void host; // no session control needed; service answers requests only

function villageView(s: GameState): Record<string, unknown> {
  const taverns = [...cache.taverns].sort((a, b) => b.wealth - a.wealth).map((t) => ({
    ...t,
    rank: 0,
    tipAmount: Math.max(50, Math.round(s.coins * 0.005)),
    you: t.login === s.village.login,
  }));
  taverns.forEach((t, i) => { t.rank = i + 1; });
  const festival = cache.festival ? {
    weekStart: cache.festival.weekStart,
    target: cache.festival.target,
    total: Object.values(cache.festival.contributions).reduce((a, b) => a + b, 0),
    me: s.village.login ? (cache.festival.contributions[s.village.login] ?? 0) : 0,
    contributed: s.counts.festivals > 0,
  } : null;
  return {
    fetchedAt: cache.fetchedAt,
    offline: cache.offline,
    note: cache.note,
    dryRun: DRY_RUN,
    repo: cache.repo,
    login: s.village.login,
    taverns,
    festival,
    pending: s.village.queue.length,
    visits: s.village.seen,
  };
}

function route(pathname: string, body: unknown): unknown {
  const now = Date.now();
  lastTouchAt = now;
  if (pathname === "/health") return { ok: true };

  if (pathname === "/status") {
    advanceClock();
    const w: WelcomeBack | null = welcome && now - welcome.at < 600_000
      ? { at: welcome.at, secs: welcome.secs, coins: welcome.coins, note: welcome.note }
      : null;
    return buildStatusRows(state, cache, now, { welcome: w });
  }

  if (pathname === "/state") {
    const online = tick(state, now, { online: true });
    if (online.state !== state) saveState(online.state);
    if (online.offlineSecs > 60 && online.coinsEarned > 0) {
      saveWelcome({ at: now, secs: online.offlineSecs, coins: online.coinsEarned });
    }
    ensureLogin();
    maybeSync();
    return {
      state,
      now,
      welcome: welcome && now - welcome.at < 120_000 ? welcome : null,
      login: state.village.login,
      village: villageView(state),
    };
  }

  if (pathname === "/action") {
    const b = (body ?? {}) as { action?: unknown };
    if (!b.action || typeof b.action !== "object") return { result: { ok: false, msg: "Bad request" } };
    const action = b.action as { type?: string };
    if (action.type === "welcomeAck") {
      saveWelcome(null);
      return { state, result: { ok: true } };
    }
    advanceClock();
    const r = applyAction(state, Date.now(), action as Parameters<typeof applyAction>[2]);
    if (r.state !== state) saveState(r.state);
    if (r.result.ok) {
      if (["sendTip", "sendAle", "contributeFestival", "published", "setLogin"].includes(action.type ?? "")) void runSync();
      else maybeSync();
    }
    return { state, result: r.result };
  }

  if (pathname === "/village") {
    // Click-spam must not burn the unauthenticated GitHub pull limit: one
    // sync per 30s, and the cache answers in between.
    if (now - villageLastSyncAt >= 30_000) void runSync();
    return villageView(state);
  }

  if (pathname === "/settings") {
    const b = (body ?? {}) as { repo?: string; tavernName?: string };
    const r = applyAction(state, Date.now(), {
      type: "setSettings", repo: b.repo, tavernName: b.tavernName,
    });
    if (r.state !== state) saveState(r.state);
    return { ok: r.result.ok, msg: r.result.msg, settings: state.settings };
  }

  if (pathname === "/wipe") {
    // "New Tavern": the ledger burns, the keeper's name and login stay.
    const fresh = createState(Date.now());
    saveState({
      ...fresh,
      settings: state.settings,
      village: { ...fresh.village, login: state.village.login },
    });
    state = fresh;
    cache = emptyCache(fresh.settings.repo);
    saveWelcome(null);
    return { ok: true };
  }

  return null;
}

const token = process.env.OPENCHAMBER_SERVICE_TOKEN;

http.createServer((req, res) => {
  // A client aborting mid-request (routine panel reload) must not kill the tavern.
  req.on("error", () => { try { res.destroy(); } catch { /* already gone */ } });
  if (!token || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const pathname = new URL(req.url ?? "/", "http://x").pathname;
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > 1_048_576) { res.writeHead(413).end(); req.destroy(); return; }
  let raw = "";
  let bytes = 0;
  req.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes > 1_048_576) { res.writeHead(413).end(); req.destroy(); return; }
    raw += chunk;
  });
  req.on("end", () => {
    let body: unknown = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { /* empty body */ }
    let answer: unknown;
    try { answer = route(pathname, body); } catch (e) {
      console.error(pathname, e);
      res.writeHead(500, { "Content-Type": "application/json" }).end("{}");
      return;
    }
    if (answer === null || answer === undefined) {
      res.writeHead(404, { "Content-Type": "application/json" }).end("{}");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
  });
}).listen(Number(process.env.OPENCHAMBER_SERVICE_PORT), "127.0.0.1");

advanceClock();
ensureLogin();
maybeSync();
setInterval(maybeSync, 30_000).unref();
