import { describe, expect, test } from "bun:test";
// OFFLINE-FIRST requirement (Sean): every gameplay path computes from local state
// + timestamps; the network is village-only, fire-and-forget, and queued locally.
import {
  createState, applyAction, tick, fmt, mergeFestival, renownGain, festivalWeekIndex,
  type GameState,
} from "../shared/engine.ts";
import { syncVillage, type VillageDeps, type VillageCache, emptyCache } from "../shared/village.ts";
import { K } from "../data/tavern.ts";

const T0 = 1_770_000_000_000;

function fixedRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const failingDeps: VillageDeps = {
  fetchJson: async () => { throw new Error("network is down"); },
  ghJson: async () => { throw new Error("gh is down"); },
  log: () => {},
};

describe("offline-first gameplay (network dead)", () => {
  test("full gameplay sequence works with fetch/gh failing; village actions queue as pending", () => {
    const rng = fixedRng(42);
    let s = createState(T0, rng);
    s = { ...s, coins: 500_000, lifetime: 500_000, chapterLifetime: 200_000_000 };
    s = { ...s, village: { ...s.village, login: "seanjosephkellyjr" } };

    // Core loop, zero network:
    let r = applyAction(s, T0, { type: "hire", id: "barkeep", count: 10 });
    expect(r.result.ok).toBe(true); s = r.state;
    r = applyAction(s, T0, { type: "buyUpgrade", id: "hearth" });
    expect(r.result.ok).toBe(true); s = r.state;
    const beforeTick = s.coins;
    const t1 = tick(s, T0 + 60_000, { online: true, rng });
    s = t1.state;
    expect(s.coins).toBeGreaterThan(beforeTick); // 60s of online income, no timers
    r = applyAction(s, T0 + 60_000, { type: "tap" });
    expect(r.result.ok).toBe(true); s = r.state;
    expect(s.coins).toBeGreaterThan(t1.state.coins);
    expect(s.tipPool).toBeGreaterThan(0);
    r = applyAction(s, T0 + 60_000, { type: "collectTips" });
    expect(r.result.ok).toBe(true);
    expect(r.state.tipPool).toBe(0);
    s = r.state;
    r = applyAction(s, T0 + 60_000, { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.gems).toBeGreaterThan(0);
    expect(renownGain(s)).toBe(14);
    r = applyAction(s, T0 + 60_000, { type: "prestige", era: "crossroads" });
    expect(r.result.ok).toBe(true);
    s = r.state;
    expect(s.renown).toBe(14);

    // Village actions succeed locally with NO network and queue as pending:
    s = { ...s, coins: 1_000_000, chapterLifetime: 0 };
    r = applyAction(s, T0 + 61_000, { type: "sendTip", login: "bob" });
    expect(r.result.ok).toBe(true); s = r.state;
    const tipId = String(r.result.amount !== undefined ? (r.result as unknown as { id: string }).id : "");
    expect(tipId).toBeTruthy();
    r = applyAction(s, T0 + 62_000, { type: "sendAle", login: "bob" });
    expect(r.result.ok).toBe(true); s = r.state;
    r = applyAction(s, T0 + 63_000, { type: "contributeFestival", coins: 1_000 });
    expect(r.result.ok).toBe(true); s = r.state;
    const coinsAfterQueue = s.coins;
    expect(s.village.queue.length).toBe(3);
    expect(s.village.queue.map((e) => e.kind).join(",")).toBe("tip,ale,festival");

    // Sync against a dead network: no crash, nothing lost, queue intact.
    return syncVillage(s, emptyCache(s.settings.repo), failingDeps, T0 + 64_000).then((res) => {
      expect(res.state.village.queue.length).toBe(3);
      expect(res.state.coins).toBe(coinsAfterQueue);
      expect(res.cache.offline).toBe(true);
      expect(res.cache.note.length).toBeGreaterThan(0);
      expect(res.cache.taverns.length).toBe(0);
      expect(res.flushed.length).toBe(0);
      expect(res.published).toBe(false);
      // Earnings keep working offline right after a failed sync:
      const hired = applyAction(res.state, T0 + 122_000, { type: "hire", id: "barkeep", count: 1 });
      expect(hired.result.ok).toBe(true);
      const t2 = tick(hired.state, T0 + 124_000, { online: true, rng });
      expect(t2.state.coins).toBeGreaterThan(hired.state.coins);
    });
  });
});

// ---------- fake GitHub for the flush test ----------

interface FakeRepo {
  files: Map<string, string>; // path -> raw JSON text
  shas: Map<string, string>;
  writes: string[]; // paths written, in order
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
        // directory listing: any stored child paths under path/
        const prefix = path.endsWith("/") ? path : path + "/";
        const kids = [...fr.files.keys()].filter((p) => p.startsWith(prefix)).map((p) => {
          const name = p.slice(prefix.length);
          if (name.includes("/")) return null;
          return { name, download_url: `${rawBase}${p}`, sha: fr.shas.get(p) ?? "s" };
        }).filter(Boolean);
        if (!kids.length && fr.files.has(path)) {
          return JSON.parse(fr.files.get(path) as string);
        }
        if (!kids.length) throw Object.assign(new Error("404"), { status: 404 });
        return kids;
      }
      if (!fr.files.has(path)) throw Object.assign(new Error("404"), { status: 404 });
      return JSON.parse(fr.files.get(path) as string);
    },
    async ghJson(args: string[]) {
      // args: ["api", "repos/<repo>/contents/<path>", ...opts]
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
      // GET metadata for sha
      if (!fr.files.has(rel)) throw Object.assign(new Error("404"), { status: 404 });
      return { sha: fr.shas.get(rel) ?? "s0", content: b64(fr.files.get(rel) as string) };
    },
    log: () => {},
  };
}

describe("village queue flush", () => {
  test("flush after restore-of-network applies queued contributions exactly once", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    const wk = festivalWeekIndex(T0);
    fr.files.set("village/world/festival.json", JSON.stringify({
      weekStart: K.week0Ms + wk * K.weekMs, target: 100000,
      contributions: { mallory: 700 },
    }));
    fr.files.set("village/taverns/bob.json", JSON.stringify({
      v: 1, name: "Bob's Bar", era: "market", wealth: 9000, mood: 60,
      staff: { barkeep: 2 }, decor: {}, lastSeen: T0,
    }));
    const deps = fakeDeps(repo, fr);
    const rng = fixedRng(7);
    let s = createState(T0, rng);
    s = { ...s, coins: 100_000, settings: { ...s.settings, repo, tavernName: "The Rusty Mug" } };
    s = { ...s, village: { ...s.village, login: "seanjosephkellyjr" } };

    // Queue three writes while offline.
    let r = applyAction(s, T0, { type: "sendTip", login: "bob" });
    s = r.state;
    const tipId = (r.result as { id?: string }).id as string;
    r = applyAction(s, T0 + 1, { type: "sendAle", login: "alice" });
    s = r.state;
    r = applyAction(s, T0 + 2, { type: "contributeFestival", coins: 500 });
    s = r.state;
    expect(s.village.queue.length).toBe(3);

    // First sync with the working fake: everything flushes.
    let res = await syncVillage(s, emptyCache(repo), deps, T0 + 3000);
    expect(res.flushed.sort().join(",")).toBe(s.village.queue.map((e) => e.id).sort().join(","));
    expect(res.state.village.queue.length).toBe(0);
    expect(res.published).toBe(true);
    expect(res.cache.offline).toBe(false);

    // The tip landed in bob's inbox, the ale in alice's gift inbox.
    const tipFiles = [...fr.files.keys()].filter((p) => p.startsWith("village/tips/bob/"));
    const aleFiles = [...fr.files.keys()].filter((p) => p.startsWith("village/gifts/alice/"));
    expect(tipFiles.length).toBe(1);
    expect(aleFiles.length).toBe(1);
    const tipDoc = JSON.parse(fr.files.get(tipFiles[0]!) as string);
    expect(tipDoc.from).toBe("seanjosephkellyjr");
    expect(tipDoc.coins).toBeGreaterThan(0);
    const aleDoc = JSON.parse(fr.files.get(aleFiles[0]!) as string);
    expect(aleDoc.from).toBe("seanjosephkellyjr");

    // The festival merge preserved existing contributions and added ours once.
    const festPath = "village/world/festival.json";
    expect(fr.files.has(festPath)).toBe(true);
    const fest = JSON.parse(fr.files.get(festPath) as string);
    expect(fest.contributions["seanjosephkellyjr"]).toBe(500);
    expect(fest.contributions["mallory"]).toBe(700); // pre-existing doc seeded below

    // My tavern summary is published.
    expect(fr.files.has("village/taverns/seanjosephkellyjr.json")).toBe(true);

    // Second sync with the SAME state (queue already emptied): nothing re-applied.
    const writesBefore = fr.writes.length;
    const res2 = await syncVillage(res.state, res.cache, deps, T0 + 9000);
    expect(res2.flushed.length).toBe(0);
    const fest2 = JSON.parse(fr.files.get(festPath) as string);
    expect(fest2.contributions["seanjosephkellyjr"]).toBe(500);
    expect(res2.state.gems).toBe(res.state.gems);
    // taverns listing was pulled on the second sync (bob visible)
    expect(res2.cache.taverns.some((t) => t.login === "bob")).toBe(true);
    void writesBefore;
  });

  test("festival merge keeps other contributors when flushing", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    const wk = festivalWeekIndex(T0);
    fr.files.set("village/world/festival.json", JSON.stringify({
      weekStart: K.week0Ms + wk * K.weekMs, target: 337500,
      contributions: { mallory: 700, "seanjosephkellyjr": 100 },
    }));
    const deps = fakeDeps(repo, fr);
    const base = mergeFestival({ v: 1, weekStart: 0, target: 0, contributions: {} }, "x", 1);
    void base;
    const s0 = createState(T0, fixedRng(9));
    const s = {
      ...s0,
      coins: 1000,
      settings: { ...s0.settings, repo },
      village: { ...s0.village, login: "seanjosephkellyjr", queue: [{ id: "festival-1", kind: "festival" as const, coins: 40, ts: T0 }] },
    };
    const res = await syncVillage(s, emptyCache(repo), deps, T0 + 10);
    const fest = JSON.parse(fr.files.get("village/world/festival.json") as string);
    expect(fest.contributions["seanjosephkellyjr"]).toBe(140);
    expect(fest.contributions.mallory).toBe(700);
    expect(fest.target).toBe(337500);
    expect(fest.weekStart).toBe(K.week0Ms + wk * K.weekMs);
    expect(res.state.village.queue.length).toBe(0);
  });

  test("gift collection on sync is applied and files deleted; idempotent", async () => {
    const repo = "seanjosephkellyjr/gilded-flagon";
    const fr = fakeRepo();
    const me = "seanjosephkellyjr";
    fr.files.set(`village/gifts/${me}/bob-123.json`, JSON.stringify({ from: "bob", name: "Bob's Bar", ts: 123 }));
    fr.files.set(`village/tips/${me}/carol-9.json`, JSON.stringify({ from: "carol", name: "Carol's Cup", coins: 250, ts: 9 }));
    const deps = fakeDeps(repo, fr);
    const s0 = createState(T0, fixedRng(11));
    const s = { ...s0, village: { ...s0.village, login: me }, settings: { ...s0.settings, repo, tavernName: "Mine" } };

    const res = await syncVillage(s, emptyCache(repo), deps, T0 + 10);
    expect(res.collectedGifts).toBe(1);
    expect(res.collectedTips).toBe(1);
    expect(res.state.coins).toBe(s.coins + 250);
    expect(res.state.buffs.some((b) => b.kind === "mult" && b.value === 2)).toBe(true);
    expect(fr.deletes.some((p) => p.includes("bob-123.json"))).toBe(true);
    expect(fr.deletes.some((p) => p.includes("carol-9.json"))).toBe(true);

    // Files are gone from the repo; a re-sync collects nothing again.
    const res2 = await syncVillage(res.state, res.cache, deps, T0 + 20);
    expect(res2.collectedGifts).toBe(0);
    expect(res2.collectedTips).toBe(0);
    expect(res2.state.coins).toBe(res.state.coins);
    expect(res2.state.gems).toBe(res.state.gems);
  });
});
