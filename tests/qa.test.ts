// QA suite (runtime QA after Sean's 5h session): local-day daily claims, clock
// rollback, corrupt-save rescue, big-number formatting, and the lost-write fix
// (actions made while a village sync is in flight must survive it).
import { spawn } from "node:child_process";
import httpReq from "node:http";
import { describe, expect, test } from "bun:test";
import {
  createState, applyAction, tick, fmt, rescueCorruptState, festivalWeekIndex,
  mergeFestival, safeNum, applyGifts, applyTips, type GameState, type FestivalDoc,
} from "../shared/engine.ts";
import { syncVillage, type VillageDeps, emptyCache } from "../shared/village.ts";
import { K } from "../data/tavern.ts";

const T0 = 1_770_000_000_000;
const rng = () => 0.5;
const localDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("daily claim (BUG#1: UTC day key)", () => {
  test("lastClaimDay is the LOCAL calendar day, not the UTC day", () => {
    // Late-evening claim: in the western hemisphere the UTC day is already
    // tomorrow, which is exactly how Sean's 19:01 local claim stamped 12-23.
    const t = new Date(T0);
    t.setHours(23, 30, 0, 0);
    const r = applyAction(createState(t.getTime()), t.getTime(), { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.daily.lastClaimDay).toBe(localDay(t.getTime()));
    const offsetMin = -new Date(T0).getTimezoneOffset();
    if (offsetMin < -120) {
      // Where UTC is ahead of local, prove it differs from the ISO key.
      expect(r.state.daily.lastClaimDay).not.toBe(new Date(t.getTime()).toISOString().slice(0, 10));
    }
  });

  test("same local day refuses a second claim; next local day streaks 2; a gap resets", () => {
    const d1 = new Date(T0); d1.setHours(12, 0, 0, 0);
    let s = applyAction(createState(d1.getTime()), d1.getTime(), { type: "claimDaily" }).state;
    let r = applyAction(s, d1.getTime() + 3_600_000, { type: "claimDaily" });
    expect(r.result.ok).toBe(false);
    const d2 = new Date(d1); d2.setDate(d2.getDate() + 1); d2.setHours(9, 0, 0, 0);
    r = applyAction(s, d2.getTime(), { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.daily.streak).toBe(2);
    s = r.state;
    const d5 = new Date(d1); d5.setDate(d5.getDate() + 4); d5.setHours(9, 0, 0, 0);
    r = applyAction(s, d5.getTime(), { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.daily.streak).toBe(1);
    expect(r.state.counts.streakMax).toBe(2);
  });

  test("claims on both sides of the US DST fall-back keep the streak", () => {
    // 2026-11-01 02:00 is fall-back in US Central. Noon-based yesterday must
    // not be confused by the repeated hour.
    const a = new Date(2026, 10, 1, 1, 30, 0).getTime();
    const b = new Date(2026, 10, 2, 12, 0, 0).getTime();
    let s = applyAction(createState(a), a, { type: "claimDaily" }).state;
    const r = applyAction(s, b, { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.daily.streak).toBe(2);
  });
});

describe("clock and corruption resilience", () => {
  test("clock rollback: tick with now < lastTick never mints or removes coins", () => {
    let s = createState(T0);
    s = { ...s, coins: 1000, lifetime: 1000, staff: { barkeep: 5 } };
    s = tick(s, T0 + 60_000, { online: true, rng }).state;
    const before = s.coins;
    const t = tick(s, T0 - 500_000, { online: true, rng });
    expect(t.state.coins).toBe(before);
    expect(Number.isFinite(t.state.coins)).toBe(true);
  });

  test("rescueCorruptState: fresh ledger with a journal note for the player", () => {
    const s = rescueCorruptState(T0);
    expect(s.lifetime).toBe(0);
    expect(s.coins).toBe(0);
    expect(s.journal.length).toBeGreaterThanOrEqual(1);
    expect(s.journal.some((j) => j.text.includes("ledger"))).toBe(true);
  });

  test("fmt: no NaN/Infinity at 1e21+ and beyond the unit table", () => {
    expect(fmt(1e21)).toBe("1.00Sx");
    expect(fmt(1e36)).toBe("1000.00De");
    expect(fmt(5e37)).toBe("50000.00De");
    expect(fmt(Number.POSITIVE_INFINITY)).toBe("∞");
    expect(fmt(0)).toBe("0");
    expect(fmt(999.7)).toBe("999");
    expect(fmt(1000)).toBe("1.00K");
  });

  test("double Collect cannot pay out twice", () => {
    let s = createState(T0);
    s = { ...s, tipPool: 57.9 };
    const a = applyAction(s, T0, { type: "collectTips" });
    expect(a.result.ok).toBe(true);
    const b = applyAction(a.state, T0, { type: "collectTips" });
    expect(b.result.ok).toBe(true);
    expect(b.state.coins).toBe(a.state.coins); // second collect gains 0
    expect(b.state.tipPool).toBe(0);
  });
});

// ---------- fake GitHub (same shape as offline.test.ts) ----------

interface FakeRepo {
  files: Map<string, string>;
  shas: Map<string, string>;
  writes: string[];
  deletes: string[];
}
function fakeRepo(): FakeRepo {
  return { files: new Map(), shas: new Map(), writes: [], deletes: [] };
}
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const unb64 = (s: string) => Buffer.from(s, "base64").toString("utf8");

function fakeDeps(repo: string, fr: FakeRepo): VillageDeps {
  const apiBase = `https://api.github.com/repos/${repo}/contents/`;
  const rawBase = `https://raw.githubusercontent.com/${repo}/main/`;
  return {
    async fetchJson(url: string) {
      let path = "";
      if (url.startsWith(apiBase)) path = url.slice(apiBase.length);
      else if (url.startsWith(rawBase)) path = url.slice(rawBase.length);
      else throw new Error(`unexpected url ${url}`);
      if (url.startsWith(apiBase)) {
        const prefix = path.endsWith("/") ? path : path + "/";
        const kids = [...fr.files.keys()].filter((p) => p.startsWith(prefix)).map((p) => {
          const name = p.slice(prefix.length);
          if (name.includes("/")) return null;
          return { name, download_url: `${rawBase}${p}`, sha: fr.shas.get(p) ?? "s" };
        }).filter(Boolean);
        if (!kids.length && fr.files.has(path)) return JSON.parse(fr.files.get(path) as string);
        if (!kids.length) throw Object.assign(new Error("404"), { status: 404 });
        return kids;
      }
      if (!fr.files.has(path)) throw Object.assign(new Error("404"), { status: 404 });
      return JSON.parse(fr.files.get(path) as string);
    },
    async ghJson(args: string[]) {
      if (args[0] !== "api") throw new Error("bad gh args");
      const rel = String(args[1]).replace(`repos/${repo}/contents/`, "");
      const isPut = args.includes("-X") && args[args.indexOf("-X") + 1] === "PUT";
      const isDelete = args.includes("-X") && args[args.indexOf("-X") + 1] === "DELETE";
      if (isDelete) {
        if (!fr.files.has(rel)) throw Object.assign(new Error("404"), { status: 404 });
        fr.files.delete(rel); fr.deletes.push(rel);
        return { commit: {} };
      }
      if (isPut) {
        const contentArg = args.find((a) => a.startsWith("content="));
        if (!contentArg) throw new Error("no content");
        fr.files.set(rel, unb64(contentArg.slice("content=".length)));
        fr.shas.set(rel, `sha-${fr.writes.length}`);
        fr.writes.push(rel);
        return { content: { sha: fr.shas.get(rel) } };
      }
      if (!fr.files.has(rel)) throw Object.assign(new Error("404"), { status: 404 });
      return { sha: fr.shas.get(rel) ?? "s0", content: b64(fr.files.get(rel) as string) };
    },
    log: () => {},
  };
}

function gated(deps: VillageDeps, gate: Promise<void>): VillageDeps {
  let armed = false;
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (!armed) { armed = true; await gate; }
    return fn();
  };
  return {
    log: deps.log,
    fetchJson: (u) => wrap(() => deps.fetchJson(u)),
    ghJson: (a) => wrap(() => deps.ghJson(a)),
  };
}

const loginAs = (s: GameState, login: string): GameState =>
  ({ ...s, village: { ...s.village, login } });

describe("BUG#3: actions during an in-flight sync must not be lost", () => {
  test("a hire made while sync is in flight survives the sync reapply", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    let openGate!: () => void;
    const gate = new Promise<void>((res) => { openGate = res; });
    const deps = gated(fakeDeps(repo, fr), gate);

    const snap = loginAs({ ...createState(T0), coins: 1000 }, "me");
    const p = syncVillage(snap, emptyCache(repo), deps, T0 + 1000);
    await Promise.resolve(); // let the sync reach the gate

    // Player hires while the sync's GitHub calls are in flight:
    const live = applyAction(snap, T0 + 1500, { type: "hire", id: "barkeep", count: 1 }).state;
    openGate();
    const res = await p;

    expect(res.published).toBe(true);
    expect(res.state.staff.barkeep ?? 0).toBe(0); // snapshot never saw the hire
    // The service applies the reapply ops to the LIVE state:
    let cur = live;
    for (const op of res.reapply) cur = op(cur);
    expect(cur.staff.barkeep).toBe(1);
    expect(cur.counts.published).toBe(res.state.counts.published);
    expect(cur.coins).toBe(live.coins);
  });

  test("a tip queued during the sync stays queued; the sync's flush replay is safe", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    let openGate!: () => void;
    const gate = new Promise<void>((res) => { openGate = res; });
    const deps = gated(fakeDeps(repo, fr), gate);

    let snap = loginAs({ ...createState(T0), coins: 100_000 }, "me");
    snap = applyAction(snap, T0 + 900, { type: "sendTip", login: "bob" }).state; // queued pre-sync
    const p = syncVillage(snap, emptyCache(repo), deps, T0 + 1000);
    await Promise.resolve();

    // Player tips carol while the sync is in flight:
    const live = applyAction(snap, T0 + 1500, { type: "sendTip", login: "carol" }).state;
    openGate();
    const res = await p;

    expect(res.flushed.length).toBe(1); // only bob's tip flushed
    let cur = live;
    for (const op of res.reapply) cur = op(cur);
    expect(cur.village.queue.length).toBe(1);
    expect(cur.village.queue[0]!.login).toBe("carol");
  });

  test("festival rollover: an old-week doc is replaced when a contribution flushes", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    fr.files.set("village/world/festival.json", JSON.stringify({
      weekStart: K.week0Ms, target: 100_000, contributions: { mallory: 99_000 },
    }));
    const deps = fakeDeps(repo, fr);
    const wk = festivalWeekIndex(T0);
    expect(K.week0Ms).not.toBe(0);
    const now = K.week0Ms + wk * K.weekMs + K.weekMs / 2;
    let s = loginAs({ ...createState(now), coins: 100_000 }, "me");
    s = applyAction(s, now, { type: "contributeFestival", coins: 500 }).state;
    const res = await syncVillage(s, emptyCache(repo), deps, now);
    const doc = JSON.parse(fr.files.get("village/world/festival.json") as string) as
      { weekStart: number; target: number; contributions: Record<string, number> };
    expect(doc.weekStart).toBe(K.week0Ms + wk * K.weekMs);
    expect(doc.contributions).toEqual({ me: 500 }); // old week's totals rolled over
    expect(res.cache.festival?.contributions.mallory).toBeUndefined();
  });

  test("ale gift: recipient collects once, file deleted, second sync collects nothing", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    fr.files.set("village/gifts/bob/ale-1.json", JSON.stringify({ from: "alice", name: "Alice's Ale", ts: T0 }));
    const deps = fakeDeps(repo, fr);
    const s = loginAs(createState(T0 + 5000), "bob");
    const res = await syncVillage(s, emptyCache(repo), deps, T0 + 5000);
    expect(res.collectedGifts).toBe(1);
    expect(res.state.buffs.some((b) => b.kind === "mult" && b.value === 2)).toBe(true);
    expect(fr.files.has("village/gifts/bob/ale-1.json")).toBe(false);
    const res2 = await syncVillage(res.state, res.cache, deps, T0 + 6000);
    expect(res2.collectedGifts).toBe(0);
    expect(Object.keys(res2.state.village.giftIds).length)
      .toBe(Object.keys(res.state.village.giftIds).length);
  });
});

// ---- reviewer round (release-101) ----

test("an hour of 5s online ticks lets events fire and the flagon spawn", () => {
  let s = createState(T0);
  let firedEvent = false, spawnedFlagon = false;
  for (let t = T0 + 5000; t <= T0 + 7200_000; t += 5000) {
    const r = tick(s, t, { online: true, rng: mulberry(7) });
    s = r.state;
    if (r.eventFired) firedEvent = true;
    if (r.flagonSpawned) spawnedFlagon = true;
  }
  expect(firedEvent).toBe(true);
  expect(spawnedFlagon).toBe(true);
});

test("online 5s ticks never push the event/flagon timers ahead", () => {
  let s = createState(T0);
  let prevEvent = s.event.nextAt, prevFlagon = s.flagon.nextAt;
  let prevActive = s.flagon.active;
  for (let t = T0 + 5000; t <= T0 + 1800_000; t += 5000) {
    const r = tick(s, t, { online: true, rng: mulberry(3) });
    s = r.state;
    // Firing (or the flagon expiring) legitimately schedules the NEXT timer ahead.
    // The bug was pushing timers ahead on every poll WITHOUT firing anything.
    if (!r.eventFired && s.event.nextAt > t) expect(s.event.nextAt).toBeLessThanOrEqual(prevEvent);
    if (!r.flagonSpawned && s.flagon.active === prevActive && s.flagon.nextAt > t)
      expect(s.flagon.nextAt).toBeLessThanOrEqual(prevFlagon);
    prevEvent = s.event.nextAt; prevFlagon = s.flagon.nextAt; prevActive = s.flagon.active;
  }
});

test("logins with path syntax are rejected before queueing", () => {
  const s0 = createState(T0);
  s0.coins = 1e9;
  s0.village.login = "me";
  for (const bad of ["../x", "a/b", "..", "a\\b", "x".repeat(40), ".", "a b"]) {
    for (const type of ["sendTip", "sendAle", "visit", "setLogin"] as const) {
      const r = applyAction(s0, T0 + 1000, { type, login: bad } as never);
      expect(r.result.ok, `${type} ${bad}`).toBe(false);
    }
    expect(s0.village.queue.length).toBe(0);
  }
  const good = applyAction(s0, T0 + 1000, { type: "sendTip", login: "ok-name-1" });
  expect(good.result.ok).toBe(true);
});

test("same-millisecond village actions get unique queue ids", () => {
  let s = createState(T0);
  s.coins = 1e9; s.village.login = "me";
  for (let i = 0; i < 5; i++) {
    const r = applyAction(s, T0, { type: "sendTip", login: "peer" });
    expect(r.result.ok).toBe(true);
    s = r.state;
  }
  const ids = s.village.queue.map((q) => q.id);
  expect(new Set(ids).size).toBe(5);
});

test("fmt(NaN) shows 0, fmt(Infinity) still shows the infinity symbol", () => {
  expect(fmt(Number.NaN)).toBe("0");
  expect(fmt(Number.POSITIVE_INFINITY)).toBe("∞");
});

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
test("remote numeric poisoning cannot corrupt the ledger", async () => {
  const repo = "me/flagon";
  const fr = fakeRepo();
  const tip = (id: string, coins: unknown) =>
    fr.files.set(`village/tips/me/${id}.json`, JSON.stringify({ id, from: "pal", name: "Pal", coins }));
  tip("t1", "999999999");
  tip("t2", "nope");
  tip("t3", null);
  const s = { ...loginAs(createState(T0), "me"), settings: { ...createState(T0).settings, repo } };
  const r = await syncVillage(s, emptyCache(repo), fakeDeps(repo, fr), T0 + 60_000);
  // the numeric string coerces to a number; the junk adds exactly zero
  expect(r.state.coins).toBe(s.coins + 999999999);
  expect(r.state.lifetime).toBe(s.lifetime + 999999999);
  expect(Number.isFinite(r.state.coins)).toBe(true);
});

test("festival merge sanitizes remote contribution values and target", () => {
  const doc = {
    v: 1, weekStart: 1, target: "999999999",
    contributions: { mallory: "500", bot: { evil: true }, alice: 100 },
  } as unknown as FestivalDoc;
  const out = mergeFestival(doc, "me", 50);
  expect(out.contributions.mallory).toBe(500);
  expect(out.contributions.bot).toBe(0);
  expect(out.contributions.alice).toBe(100);
  expect(out.contributions.me).toBe(50);
  expect(Number.isFinite(out.target)).toBe(true);
});

test("peer summary numerics are coerced, never trusted raw", async () => {
  const repo = "me/flagon";
  const fr = fakeRepo();
  fr.files.set("village/taverns/zed.json", JSON.stringify({
    v: 1, name: "Zed", era: "crossroads", wealth: "999999999", mood: "900",
    staff: "50", decor: [], lastSeen: "tomorrow",
  }));
  const base = createState(T0);
  const r = await syncVillage({ ...base, settings: { ...base.settings, repo } }, emptyCache(repo), fakeDeps(repo, fr), T0 + 60_000);
  const zed = r.cache.taverns.find((t) => t.login === "zed");
  expect(zed).toBeTruthy();
  expect(zed!.wealth).toBe(999999999);
  expect(typeof zed!.wealth).toBe("number");
  expect(zed!.mood).toBeLessThanOrEqual(100);
  expect(zed!.lastSeen).toBe(0);
});

test("gift and tip id history stays capped at 500 entries", () => {
  const base = loginAs(createState(T0), "me");
  const gifts = Array.from({ length: 505 }, (_, i) => ({ id: `ale-${i}`, from: "f", name: "F", ts: T0 }));
  const g = applyGifts(base, gifts, T0);
  const gk = Object.keys(g.state.village.giftIds);
  expect(gk.length).toBe(500);
  expect(g.state.village.giftIds["ale-504"]).toBe(true);
  expect(g.state.village.giftIds["ale-0"]).toBeUndefined();
  const tips = Array.from({ length: 505 }, (_, i) => ({ id: `tip-${i}`, from: "f", name: "F", coins: 1 }));
  const t = applyTips(base, tips, T0);
  const tk = Object.keys(t.state.village.tipIds);
  expect(tk.length).toBe(500);
  expect(t.state.village.tipIds["tip-504"]).toBe(true);
  expect(t.state.village.tipIds["tip-0"]).toBeUndefined();
});


const httpGet = (port: number, auth: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = httpReq.request(
      { host: "127.0.0.1", port, path: "/health", headers: { authorization: auth } },
      (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); },
    );
    req.on("error", reject);
    req.end();
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the tavern service survives aborted requests and refuses missing tokens", async () => {
  const homeEnv = {
    ...process.env,
    HOME: "/tmp/opencode/gf-qa-home",
    OPENCHAMBER_TAVERN_VILLAGE_DRY_RUN: "1",
    PATH: `${process.env.HOME}/.bun/bin:${process.env.PATH ?? ""}`,
  };
  // 1) With a token: abort a POST mid-body, the service must survive.
  const p1 = spawn("bun", ["service/main.js"], {
    cwd: process.cwd(),
    env: { ...homeEnv, OPENCHAMBER_SERVICE_TOKEN: "qa101", OPENCHAMBER_SERVICE_PORT: "8765" },
    stdio: "ignore",
  });
  try {
    let up = 0;
    for (let i = 0; i < 80 && !up; i++) { up = await httpGet(8765, "Bearer qa101").catch(() => 0); await sleep(250); }
    expect(up).toBe(200);
    await new Promise<void>((resolve) => {
      const req = httpReq.request(
        {
          host: "127.0.0.1", port: 8765, path: "/action", method: "POST",
          headers: { authorization: "Bearer qa101", "content-type": "application/json" },
        },
        (res) => { res.resume(); res.on("end", () => resolve()); },
      );
      req.on("error", () => resolve()); // our own aborted socket: expected
      req.write('{"action":{"type":"tap","x":1'); // half a body, then abort
      req.destroy();
    });
    expect(await httpGet(8765, "Bearer qa101")).toBe(200);
  } finally { p1.kill(); }

  // 2) Without the token env, the literal "Bearer undefined" must not pass.
  const p2 = spawn("bun", ["service/main.js"], {
    cwd: process.cwd(),
    env: { ...homeEnv, OPENCHAMBER_SERVICE_PORT: "8766", OPENCHAMBER_SERVICE_TOKEN: "" },
    stdio: "ignore",
  });
  try {
    let code = 0;
    for (let i = 0; i < 80 && !code; i++) { code = await httpGet(8766, "Bearer undefined").catch(() => 0); await sleep(250); }
    expect(code).toBe(401);
  } finally { p2.kill(); }
}, 60000);
