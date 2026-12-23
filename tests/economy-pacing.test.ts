// Pacing guard for the fresh-save greedy player (the save-file-exploiter profile).
// A bot that taps 5x/minute and always buys the cheapest available staff unit or
// upgrade must stay on the intended curve: ~an hour to a million, never the
// 2.8e28-in-9-minutes cascade of the old global x2-per-upgrade-level economy.
import { test, expect } from "bun:test";
import {
  type GameState,
  createState,
  tick,
  applyAction,
  staffCost,
  upgradeCost,
  totalCps,
  STAFF,
  UPGRADES,
} from "../shared/engine.ts";

const T0 = 1_770_000_000_000;
const HOUR = 3_600_000;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const upgradeLevels = (s: GameState) =>
  UPGRADES.reduce((sum, u) => sum + (s.upgrades[u.id] ?? 0), 0);

type SimEvent = { t: number; staffCount: number; upgradeLevels: number; cps: number };

/** Greedy bot: taps 0.2/s, buys the cheapest affordable purchase every second. */
function runGreedy(seconds: number) {
  const rng = mulberry32(12345);
  let s = createState(T0, rng);
  let now = T0;
  let firstStaffAt = -1;
  let at1e6At = -1;
  const milestones: SimEvent[] = [];

  for (let sec = 0; sec < seconds; sec++) {
    now += 1_000;
    // Tap every 5th second (0.2 taps/s), then spend greedily.
    if (sec % 5 === 0) s = applyAction(s, now, { type: "tap" }).state;
    for (;;) {
      let best: { kind: "staff" | "upgrade"; id: string; cost: number } | null = null;
      for (const def of STAFF) {
        const cost = staffCost(def, s.staff[def.id] ?? 0, 1);
        if (cost <= s.coins && (!best || cost < best.cost)) best = { kind: "staff", id: def.id, cost };
      }
      for (const def of UPGRADES) {
        const lvl = s.upgrades[def.id] ?? 0;
        if (lvl >= def.max) continue;
        const cost = upgradeCost(def, lvl);
        if (cost <= s.coins && (!best || cost < best.cost)) best = { kind: "upgrade", id: def.id, cost };
      }
      if (!best) break;
      const r = applyAction(s, now, best.kind === "staff" ? { type: "hire", id: best.id, count: 1 } : { type: "buyUpgrade", id: best.id });
      if (!r.result.ok) break;
      s = r.state;
      if (best.kind === "staff" && firstStaffAt < 0) firstStaffAt = sec + 1;
    }
    s = tick(s, now, { online: true, rng }).state;
    if (at1e6At < 0 && s.chapterLifetime >= 1e6) at1e6At = sec + 1;
    milestones.push({ t: sec + 1, staffCount: Object.values(s.staff).reduce((a, b) => a + b, 0), upgradeLevels: upgradeLevels(s), cps: totalCps(s, now) });
  }
  return { state: s, firstStaffAt, at1e6At, milestones };
}

const HOUR_SECONDS = 3600;

test("greedy fresh-save pacing stays on the designed curve", () => {
  const { state, firstStaffAt, at1e6At, milestones } = runGreedy(HOUR_SECONDS);
  const at = (t: number) => milestones[Math.min(t, milestones.length) - 1]!;

  // First hire only from taps: the tap cap keeps it past the first minute.
  expect(firstStaffAt).toBeGreaterThanOrEqual(60);

  // A million lifetime coins lands between 30 and 60 minutes.
  expect(at1e6At).toBeGreaterThan(30 * 60);
  expect(at1e6At).toBeLessThanOrEqual(HOUR_SECONDS);

  // One hour in: below a billion lifetime and a sane upgrade count.
  expect(state.chapterLifetime).toBeLessThan(1e9);
  expect(upgradeLevels(state)).toBeLessThanOrEqual(30);

  // Income grew steadily across the hour (no 4-second cascade plateau).
  expect(at(3600).cps).toBeGreaterThan(at(300).cps);
});
