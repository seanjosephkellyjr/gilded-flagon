// Village sync: the ONLY networked part of the game.
// Pure-ish: all I/O goes through injected deps so tests can fake GitHub and
// simulate a dead network. The service supplies the real gh/fetch implementations.
// Every step is best-effort: failures degrade to the local cache, never throw.
import { K } from "../data/tavern.ts";
import {
  applyAction, applyGifts, applyTips, buildSummary, festivalTarget, festivalWeekIndex,
  markFlushed, mergeFestival, safeNum,
  type FestivalDoc, type GameState, type GiftFile, type TipFile,
} from "./engine.ts";

export interface VillageDeps {
  /** GET a JSON URL. Must time out quickly (<=5s). Throws on any failure. */
  fetchJson(url: string): Promise<unknown>;
  /** Run `gh api ...` with these args, parse JSON. Throws on failure (incl. 404). */
  ghJson(args: string[]): Promise<unknown>;
  log(msg: string): void;
}

export interface TavernSummary {
  v: number; login: string; name: string; era: string; wealth: number; mood: number;
  staff: Record<string, number>; decor: Record<string, boolean>; lastSeen: number;
}

export interface VillageCache {
  fetchedAt: number;
  repo: string;
  offline: boolean;
  note: string;
  taverns: TavernSummary[];
  festival: FestivalDoc | null;
  festivalWeek: number;
  publishedAt: number;
}

/**
 * A ledger operation the sync applied to its snapshot, replayable on the live
 * state so actions taken during the (async) sync are never lost.
 */
export type ReapplyOp = (s: GameState) => GameState;

export interface SyncResult {
  state: GameState;
  cache: VillageCache;
  flushed: string[];
  collectedGifts: number;
  collectedTips: number;
  published: boolean;
  reapply: ReapplyOp[];
}

export function emptyCache(repo: string): VillageCache {
  return {
    fetchedAt: 0, repo, offline: true, note: "", taverns: [],
    festival: null, festivalWeek: 0, publishedAt: 0,
  };
}

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
const unb64 = (s: string): string => Buffer.from(s, "base64").toString("utf8");

function isNotFound(e: unknown): boolean {
  const err = e as { status?: number; message?: string };
  return err?.status === 404 || /404|not found/i.test(String(err?.message ?? e));
}

interface DirEntry { name: string; download_url?: string; sha?: string }

async function listDir(deps: VillageDeps, repo: string, dir: string): Promise<DirEntry[]> {
  try {
    const r = await deps.fetchJson(`https://api.github.com/repos/${repo}/contents/${dir}`);
    if (!Array.isArray(r)) return [];
    return r as DirEntry[];
  } catch (e) {
    if (isNotFound(e)) return []; // missing directory = empty inbox / no taverns yet
    throw e;
  }
}

async function readRaw(deps: VillageDeps, entry: DirEntry): Promise<unknown> {
  if (!entry.download_url) throw new Error("no download_url");
  return deps.fetchJson(entry.download_url);
}

/** Fetch one file through the contents API; understands base64 content. Null on 404. */
async function fetchFile<T>(deps: VillageDeps, repo: string, path: string): Promise<T | null> {
  try {
    const r = await deps.fetchJson(`https://api.github.com/repos/${repo}/contents/${path}`);
    if (r && typeof r === "object" && typeof (r as { content?: string }).content === "string"
      && (r as { encoding?: string }).encoding === "base64") {
      return JSON.parse(unb64((r as { content: string }).content)) as T;
    }
    return (r ?? null) as T | null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

async function putFile(deps: VillageDeps, repo: string, path: string, doc: unknown, msg: string): Promise<void> {
  let sha: string | undefined;
  try {
    const meta = await deps.ghJson(["api", `repos/${repo}/contents/${path}`]) as { sha?: string };
    sha = meta?.sha;
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
  const args = ["api", `repos/${repo}/contents/${path}`, "-X", "PUT",
    "-f", `message=${msg}`, "-f", `content=${b64(JSON.stringify(doc))}`];
  if (sha) args.push("-f", `sha=${sha}`);
  await deps.ghJson(args);
}

async function deleteFile(deps: VillageDeps, repo: string, path: string, sha: string): Promise<void> {
  await deps.ghJson(["api", `repos/${repo}/contents/${path}`, "-X", "DELETE",
    "-f", "message=collected by tavern keeper", "-f", `sha=${sha}`]);
}

function festivalWeekStart(week: number): number {
  return K.week0Ms + week * K.weekMs;
}

async function mergeFestivalAndPut(
  deps: VillageDeps, repo: string, now: number, me: string, coins: number,
): Promise<FestivalDoc> {
  const week = festivalWeekIndex(now);
  let doc = await fetchFile<FestivalDoc>(deps, repo, "village/world/festival.json");
  if (!doc || doc.weekStart !== festivalWeekStart(week)) {
    doc = { v: 1, weekStart: festivalWeekStart(week), target: festivalTarget(week), contributions: {} };
  }
  const merged = mergeFestival(doc, me, coins);
  await putFile(deps, repo, "village/world/festival.json", merged, `festival +${coins} from ${me}`);
  return merged;
}

/**
 * One village sync. Never throws. Order: pull public data -> collect inbox ->
 * flush queued writes -> publish own summary. Gameplay state mutations
 * (gifts/tips/rewards/flush bookkeeping) happen here and nowhere else on the
 * network path.
 */
export async function syncVillage(
  state: GameState, cache: VillageCache, deps: VillageDeps, now: number,
): Promise<SyncResult> {
  let s = state;
  const reapply: ReapplyOp[] = [];
  const repo = s.settings.repo;
  const me = s.village.login;
  let offline = false;
  const notes: string[] = [];
  let taverns: TavernSummary[] = [];
  let festival: FestivalDoc | null = null;
  let collectedGifts = 0;
  let collectedTips = 0;
  const flushed: string[] = [];
  let published = false;
  const week = festivalWeekIndex(now);

  // ---- pull public data (no auth needed) ----
  try {
    const list = await listDir(deps, repo, "village/taverns");
    for (const entry of list.slice(0, 60)) {
      try {
        const raw = await readRaw(deps, entry) as Record<string, unknown> | null;
        if (raw && typeof raw === "object") {
          const login = entry.name.replace(/\.json$/, "");
          // Peer summaries are untrusted JSON: coerce remote numerics.
          taverns.push({
            ...(raw as unknown as TavernSummary),
            login,
            wealth: safeNum(raw.wealth),
            mood: Math.min(100, safeNum(raw.mood)),
            staff: Object.fromEntries(
              Object.entries((raw.staff ?? {}) as Record<string, unknown>).map(([k, v]) => [k, safeNum(v)]),
            ),
            lastSeen: safeNum(raw.lastSeen),
          });
        }
      } catch (e) { deps.log(`village: skip ${entry.name}: ${String(e)}`); }
    }
    festival = await fetchFile<FestivalDoc>(deps, repo, "village/world/festival.json");
  } catch (e) {
    offline = true;
    notes.push("No connection — showing the village as it last appeared.");
    deps.log(`village pull failed: ${String(e)}`);
  }

  // ---- collect inboxes (gifts + tips addressed to me), delete after applying ----
  if (me && !offline) {
    for (const [dir, kind] of [["gifts", "gift"], ["tips", "tip"]] as const) {
      try {
        const list = await listDir(deps, repo, `village/${dir}/${me}`);
        const docs: (GiftFile & { id: string })[] = [];
        const byId = new Map<string, DirEntry>();
        for (const entry of list.slice(0, 40)) {
          try {
            const raw = await readRaw(deps, entry) as Record<string, unknown>;
            if (!raw || typeof raw !== "object") continue;
            const id = entry.name.replace(/\.json$/, "");
            docs.push({ ...(raw as object), id } as GiftFile & { id: string });
            byId.set(id, entry);
          } catch { /* skip broken file */ }
        }
        if (kind === "gift") {
          const r = applyGifts(s, docs, now);
          s = r.state;
          collectedGifts = r.collected.length;
          if (r.collected.length) reapply.push((cur) => applyGifts(cur, docs, now).state);
          for (const g of r.collected) {
            const entry = byId.get(g.id);
            if (entry?.sha) {
              try { await deleteFile(deps, repo, `village/${dir}/${me}/${entry.name}`, entry.sha); }
              catch (e) { deps.log(`village: delete failed: ${String(e)}`); }
            }
          }
        } else {
          const r = applyTips(s, docs as unknown as TipFile[], now);
          s = r.state;
          collectedTips = r.collected.length;
          if (r.collected.length) reapply.push((cur) => applyTips(cur, docs as unknown as TipFile[], now).state);
          for (const t of r.collected) {
            const entry = byId.get(t.id);
            if (entry?.sha) {
              try { await deleteFile(deps, repo, `village/${dir}/${me}/${entry.name}`, entry.sha); }
              catch (e) { deps.log(`village: delete failed: ${String(e)}`); }
            }
          }
        }
      } catch (e) {
        if (!isNotFound(e)) { offline = true; notes.push("The village post is unreachable."); }
      }
    }
  }

  // ---- flush queued outbound writes, in order, stop at first failure ----
  if (me && s.village.queue.length) {
    const name = s.settings.tavernName || me;
    for (const entry of [...s.village.queue]) {
      try {
        if (entry.kind === "tip" && entry.login) {
          await putFile(deps, repo, `village/tips/${entry.login}/${entry.id}.json`,
            { from: me, name, coins: entry.coins, ts: entry.ts }, `tip from ${me}`);
        } else if (entry.kind === "ale" && entry.login) {
          await putFile(deps, repo, `village/gifts/${entry.login}/${entry.id}.json`,
            { from: me, name, ts: entry.ts }, `ale from ${me}`);
        } else if (entry.kind === "festival") {
          festival = await mergeFestivalAndPut(deps, repo, now, me, entry.coins);
        } else {
          flushed.push(entry.id);
          continue;
        }
        flushed.push(entry.id);
      } catch (e) {
        offline = true;
        notes.push("Some village posts are waiting for a connection.");
        deps.log(`village flush stopped: ${String(e)}`);
        break;
      }
    }
    if (flushed.length) {
      s = markFlushed(s, flushed);
      reapply.push((cur) => markFlushed(cur, flushed));
    }
  }

  // ---- festival reward check (local idempotency via festivalRewards map) ----
  if (festival) {
    const total = Object.values(festival.contributions ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    if (festival.weekStart === festivalWeekStart(week) && total >= festival.target) {
      s = applyAction(s, now, { type: "festivalReward", week }).state;
      reapply.push((cur) => applyAction(cur, now, { type: "festivalReward", week }).state);
    }
  }

  // ---- publish my summary (write needs gh auth) ----
  if (me && !offline) {
    try {
      await putFile(deps, repo, `village/taverns/${me}.json`,
        buildSummary(s, s.settings.tavernName || me, now), `tavern update: ${me}`);
      published = true;
      s = applyAction(s, now, { type: "published" }).state;
      reapply.push((cur) => applyAction(cur, now, { type: "published" }).state);
    } catch (e) {
      notes.push("Cannot publish your tavern (no write access?) — village stays read-only.");
      deps.log(`village publish failed: ${String(e)}`);
    }
  }

  const out: VillageCache = {
    fetchedAt: now,
    repo,
    offline,
    note: notes.join(" "),
    taverns,
    festival,
    festivalWeek: week,
    publishedAt: published ? now : cache.publishedAt,
  };
  return { state: s, cache: out, flushed, collectedGifts, collectedTips, published, reapply };
}
