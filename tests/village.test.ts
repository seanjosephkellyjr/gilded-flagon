// Village tests: festival merge, gift collect idempotency, summary shape, tips.
import { describe, expect, test } from "bun:test";
import {
  createState, applyGifts, mergeFestival, festivalTarget, festivalWeekIndex,
  buildSummary, applyTips, fmtTipAmount, K, applyAction,
} from "../shared/engine.ts";

const T0 = 1_770_000_000_000;

function fixedRng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

describe("festival", () => {
  test("target auto-scales per week", () => {
    expect(festivalTarget(0)).toBe(100_000);
    expect(festivalTarget(1)).toBe(150_000);
    expect(festivalTarget(3)).toBe(337_500);
  });
  test("week index from time", () => {
    const w0 = K.week0Ms;
    expect(festivalWeekIndex(w0)).toBe(0);
    expect(festivalWeekIndex(w0 + 7 * 86_400_000)).toBe(1);
    expect(festivalWeekIndex(w0 + 6.9 * 86_400_000)).toBe(0);
  });
  test("merge adds contributions, keeps others, read-modify-write safe", () => {
    const doc = { v: 1, weekStart: 0, target: 1000, contributions: { alice: 100 } };
    const merged = mergeFestival(doc, "bob", 50);
    expect(merged.contributions).toEqual({ alice: 100, bob: 50 });
    const merged2 = mergeFestival(merged, "alice", 25);
    expect(merged2.contributions.alice).toBe(125);
    expect(merged2.target).toBe(1000);
    expect(merged2.weekStart).toBe(0);
    expect(doc.contributions.alice).toBe(100); // input not mutated
  });
  test("merging my own contribution adds to my prior total", () => {
    const doc = { v: 1, weekStart: 0, target: 1000, contributions: { me: 10 } };
    expect(mergeFestival(doc, "me", 10).contributions.me).toBe(20);
  });
  test("festival reward granted once per week when goal met", () => {
    let s = createState(T0);
    s.gems = 0;
    const week = festivalWeekIndex(T0);
    const r = applyActionReward(s, T0, week);
    expect(r.state.gems).toBeGreaterThanOrEqual(K.festivalGemReward);
    expect(r.state.buffs.some((b) => b.kind === "mult" && b.value === 2)).toBe(true);
    expect(r.state.counts.festivalsDone).toBe(1);
    const again = applyActionReward(r.state, T0, week);
    expect(again.state.gems).toBe(r.state.gems); // idempotent per week
    expect(again.state.counts.festivalsDone).toBe(1);
  });
});

function applyActionReward(s: ReturnType<typeof createState>, now: number, week: number) {
  return applyAction(s, now, { type: "festivalReward", week });
}

describe("gifts (ale) and tips", () => {
  test("collecting an ale gift gives 5-min 2x and records the id", () => {
    const s = createState(T0);
    const r = applyGifts(s, [{ id: "g1", from: "bob", name: "Bob's Tavern", ts: 1 }], T0);
    expect(r.collected.map((g) => g.id)).toEqual(["g1"]);
    expect(r.state.buffs.some((b) => b.kind === "mult" && b.value === 2 && b.label.includes("bob"))).toBe(true);
    expect(r.state.counts.giftsCollected).toBe(1);
    expect(r.state.doneAch.a_village_gift).toBe(true);
  });
  test("collect is idempotent: same gift id twice collects once", () => {
    const s = createState(T0);
    const gifts = [{ id: "g1", from: "bob", name: "Bob", ts: 1 }];
    const first = applyGifts(s, gifts, T0);
    const second = applyGifts(first.state, gifts, T0);
    expect(second.collected).toEqual([]);
    expect(second.state.buffs.length).toBe(first.state.buffs.length);
    expect(second.state.counts.giftsCollected).toBe(1);
  });
  test("tips land as coins, idempotent, giver achievement on send", () => {
    let s = createState(T0);
    s.coins = 100_000;
    const send = applyAction(s, T0, { type: "sendTip", login: "bob" });
    expect(send.result.ok).toBe(true);
    expect(send.state.coins).toBeLessThan(100_000);
    expect(send.state.doneAch.a_village_tip).toBe(true);
    // tip amount = max(50, 0.5% wealth)
    expect(fmtTipAmount(s)).toBe(500);
    const r = applyTips(s, [{ id: "t1", from: "alice", name: "Alice", coins: 60 }], T0);
    expect(r.state.coins).toBe(100_060);
    const again = applyTips(r.state, [{ id: "t1", from: "alice", name: "Alice", coins: 60 }], T0);
    expect(again.state.coins).toBe(100_060);
    expect(again.collected).toEqual([]);
  });
  test("sending an ale counts and is recorded", () => {
    const s = createState(T0);
    const r = applyAction(s, T0, { type: "sendAle", login: "bob" });
    expect(r.result.ok).toBe(true);
    expect(r.state.counts.alesSent).toBe(1);
    expect(r.state.doneAch.a_village_ale).toBe(true);
  });
});

describe("village summary", () => {
  test("summary has the spec shape", () => {
    let s = createState(T0);
    s.staff = { barkeep: 3, cook: 1 };
    s.coins = 5000;
    s.era = "market";
    s.decor = { tapestry: true };
    const sum = buildSummary(s, "The Rusty Mug", T0);
    expect(sum).toEqual({
      v: 1,
      name: "The Rusty Mug",
      era: "market",
      wealth: 5000,
      mood: 50,
      staff: { barkeep: 3, cook: 1 },
      decor: { tapestry: true },
      lastSeen: T0,
    });
  });
});

describe("village actions in engine", () => {
  test("contribute deducts coins and counts; over-balance refused", () => {
    let s = createState(T0);
    s.coins = 1000;
    const ok = applyAction(s, T0, { type: "contributeFestival", coins: 400, rng: fixedRng(1) });
    expect(ok.result.ok).toBe(true);
    expect(ok.state.coins).toBe(600);
    expect(ok.state.counts.festivals).toBe(1);
    const rich = applyAction(ok.state, T0, { type: "contributeFestival", coins: 5000, rng: fixedRng(1) });
    expect(rich.result.ok).toBe(false);
  });
  test("visits counted", () => {
    let s = createState(T0);
    s = applyAction(s, T0, { type: "visit", login: "bob" }).state;
    expect(s.counts.visits).toBe(1);
    expect(s.village.seen["bob"]).toBe(true);
  });
});
