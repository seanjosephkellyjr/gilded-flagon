// Economy tests: cost curve, offline accrual + cap, income math, renown, dailies, taps/tips.
import { describe, expect, test } from "bun:test";
import {
  type GameState, createState, migrate, tick, applyAction, staffCost, upgradeCost,
  baseCps, incomeMult, moodMult, effectiveMood, offlineCapHours, renownGain, patrons,
  tapValue, fmt, STAFF, UPGRADES, STATE_SCHEMA,
} from "../shared/engine.ts";

const T0 = 1_770_000_000_000; // fixed "now" for tests

function fixedRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function setup(mk: (s: GameState) => GameState = (s) => s): GameState {
  let s = createState(T0);
  s = mk(s);
  return s;
}

describe("staff cost curve (1.18^owned)", () => {
  const barkeep = STAFF[0]!;
  test("first hire costs base", () => {
    expect(staffCost(barkeep, 0, 1)).toBe(20);
  });
  test("n-th hire is ceil(base * 1.18^n)", () => {
    // 20 * 1.18^5 = 45.76 -> 46
    expect(staffCost(barkeep, 5, 1)).toBe(46);
    // 20 * 1.18^10 = 104.68 -> 105
    expect(staffCost(barkeep, 10, 1)).toBe(105);
  });
  test("bulk buy sums each level", () => {
    // 3 barkeeps from 0: 20 + 24 + 28 = 72
    expect(staffCost(barkeep, 0, 3)).toBe(20 + 24 + 28);
  });
  test("growth ratio ~1.18 across 100 hires", () => {
    const a = staffCost(barkeep, 99, 1);
    const b = staffCost(barkeep, 100, 1);
    expect(b / a).toBeCloseTo(1.18, 1);
  });
  test("upgrade cost = base * growth^level", () => {
    const hearth = UPGRADES[0]!;
    expect(upgradeCost(hearth, 0)).toBe(500);
    expect(upgradeCost(hearth, 3)).toBe(Math.ceil(500 * 64));
  });
});

describe("income math", () => {
  test("base cps is sum of staff cps", () => {
    const s = setup((s) => { s.staff = { barkeep: 10 }; return s; });
    expect(baseCps(s)).toBe(10);
  });
  test("mood multiplier: 100->1.0, 50->0.75, 0->0.5", () => {
    expect(moodMult(100)).toBeCloseTo(1.0);
    expect(moodMult(50)).toBeCloseTo(0.75);
    expect(moodMult(0)).toBeCloseTo(0.5);
  });
  test("branch upgrades double only their named staff", () => {
    let s = setup((s) => { s.staff = { barkeep: 10, brewer: 1 }; s.mood = 100; s.coins = 20_000; return s; });
    expect(baseCps(s)).toBe(130); // 10 barkeeps + 1 brewer, no branch multipliers
    s = applyAction(s, T0, { type: "buyUpgrade", id: "kegs" }).state;
    expect(baseCps(s)).toBe(250); // brewer x2; barkeeps untouched
    expect(incomeMult(s, T0)).toBeCloseTo(1);
  });
  test("mood/patron upgrades no longer multiply income", () => {
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; s.coins = 20_000; return s; });
    expect(incomeMult(s, T0)).toBeCloseTo(1);
    s = applyAction(s, T0, { type: "buyUpgrade", id: "hearth" }).state;
    expect(incomeMult(s, T0)).toBeCloseTo(1); // mood effects only, no income multiplier
    s = applyAction(s, T0, { type: "buyUpgrade", id: "tables" }).state;
    expect(incomeMult(s, T0)).toBeCloseTo(1);
    expect(patrons(s)).toBe(2 + 1 + 1); // tables add a seat
  });
  test("full income = cps * branchMult * moodMult", () => {
    const s = setup((s) => { s.staff = { cook: 2 }; s.mood = 100; s.upgrades = { kitchen: 1 }; return s; });
    // 2 cooks = 50 cps, kitchen x2 = 100, mood 100 => x1
    expect(baseCps(s) * incomeMult(s, T0)).toBeCloseTo(100);
    const r = tick(s, T0 + 10_000, { online: true, rng: fixedRng(1) });
    expect(r.state.coins - s.coins).toBeCloseTo(100 * 10, 0);
  });
  test("Legacies relic adds +25% income per level and is unbounded", () => {
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; s.renown = 2000; return s; });
    s = applyAction(s, T0, { type: "buyRelic", id: "legacies" }).state; // 100 renown
    expect(s.legacies).toBe(1);
    expect(incomeMult(s, T0)).toBeCloseTo(1.25);
    s = applyAction(s, T0, { type: "buyRelic", id: "legacies" }).state; // 1000 renown
    expect(s.legacies).toBe(2);
    expect(incomeMult(s, T0)).toBeCloseTo(1.5);
    const poor = applyAction(s, T0, { type: "buyRelic", id: "legacies" }); // next costs 10000
    expect(poor.result.ok).toBe(false);
  });
  test("event buff doubles income while active", () => {
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; return s; });
    s.buffs.push({ id: "fest", kind: "mult", value: 2, until: T0 + 60_000, label: "Market Festival" });
    const r = tick(s, T0 + 10_000, { online: true, rng: fixedRng(1) });
    expect(r.state.coins - s.coins).toBeCloseTo(20 * 10, 0);
  });
});

describe("offline accrual (timestamps, not timers)", () => {
  const rich = (s: GameState) => { s.staff = { barkeep: 10 }; s.mood = 100; return s; };

  test("10 barkeeps at full mood earn 10/s for 1h offline", () => {
    const s = setup(rich);
    const r = tick(s, T0 + 3_600_000, { online: false });
    expect(r.coinsEarned).toBeCloseTo(36_000, 0);
  });
  test("default 8h cap: 10h away pays 8h", () => {
    const s = setup(rich);
    const r = tick(s, T0 + 10 * 3_600_000, { online: false });
    expect(r.offlineSecs).toBe(8 * 3600);
    expect(r.coinsEarned).toBeCloseTo(8 * 3600 * 10, 0);
  });
  test("Guest Rooms +2h and Offline Ledger +4h extend cap to 14h", () => {
    let s = setup(rich);
    s = applyAction(s, T0, { type: "hire", id: "barkeep", count: 200 }).state; // funds for below
    s.coins = 1e15;
    s = applyAction(s, T0, { type: "buyUpgrade", id: "guestrooms" }).state;
    s = applyAction(s, T0, { type: "buyUpgrade", id: "guestrooms" }).state;
    s.renown = 50;
    s = applyAction(s, T0, { type: "buyRelic", id: "ledger" }).state;
    expect(offlineCapHours(s)).toBe(8 + 2 + 4);
    const r = tick(s, s.lastTick + 14 * 3_600_000, { online: false });
    expect(r.offlineSecs).toBe(14 * 3600);
  });
  test("mood drifts toward 50 at 1pt/hour offline", () => {
    const s = setup((s) => { s.staff = { barkeep: 1 }; s.mood = 100; return s; });
    const r = tick(s, T0 + 10 * 3_600_000, { online: false });
    expect(r.state.mood).toBeCloseTo(90, 0);
  });
  test("welcome-back breakdown reported by tick", () => {
    const s = setup(rich);
    const r = tick(s, T0 + 7_200_000, { online: true, rng: fixedRng(2) });
    expect(r.offlineSecs).toBeGreaterThan(7199);
    expect(r.coinsEarned).toBeGreaterThan(70_000);
  });
});

describe("prestige & renown", () => {
  test("renown gain = floor(sqrt(lifetimeThisChapter / 1e6))", () => {
    const s = setup((s) => { s.chapterLifetime = 10.49e6; return s; });
    expect(renownGain(s)).toBe(3);
    s.chapterLifetime = 0.99e6;
    expect(renownGain(s)).toBe(0);
    s.chapterLifetime = 1e6;
    expect(renownGain(s)).toBe(1);
  });
  test("prestige grants renown and resets the chapter, keeping gems/relics/journal", () => {
    let s = setup((s) => { s.staff = { barkeep: 5 }; s.coins = 200e6; s.chapterLifetime = 200e6; s.gems = 9; return s; });
    const r = applyAction(s, T0, { type: "prestige", era: "crossroads" });
    expect(r.result.ok).toBe(true);
    expect(r.state.renown).toBe(14); // floor(sqrt(200)) = 14, passes the gate (>= 10)
    expect(r.state.coins).toBe(0);
    expect(r.state.chapterLifetime).toBe(0);
    expect(r.state.staff.barkeep ?? 0).toBe(0);
    expect(r.state.gems).toBeGreaterThanOrEqual(9); // kept, and the purchase scan may pay more
    expect(r.state.chapters).toBe(1);
  });
  test("prestige with gain 0 is refused", () => {
    const s = setup();
    const r = applyAction(s, T0, { type: "prestige", era: "crossroads" });
    expect(r.result.ok).toBe(false);
  });
  test("prestige gate: gain must be at least max(10, 50% of renown)", () => {
    // gain = floor(sqrt(100)) = 10, gate = max(10, floor(100*0.5)) = 50 -> refused
    const s = setup((s) => { s.chapterLifetime = 100e6; s.renown = 100; return s; });
    const r = applyAction(s, T0, { type: "prestige", era: "crossroads" });
    expect(r.result.ok).toBe(false);
    expect(r.result.msg).toContain("at least 50");
  });
  test("era unlock by renown grants its start bonus on prestige", () => {
    let s = setup((s) => { s.chapterLifetime = 300e9; s.renown = 250; return s; }); // gain 547 >= gate 125
    const r = applyAction(s, T0, { type: "prestige", era: "capital" });
    expect(r.state.era).toBe("capital");
    expect(r.state.staff.barkeep).toBe(10); // Royal Capital bonus
  });
});

describe("dailies", () => {
  test("claim pays gems, streak grows on consecutive days", () => {
    let s = setup();
    let r = applyAction(s, T0, { type: "claimDaily" });
    expect(r.result.ok).toBe(true);
    expect(r.state.gems).toBe(2); // dailyGemBase
    expect(r.state.daily.streak).toBe(1);
    s = r.state;
    r = applyAction(s, T0 + 86_400_000, { type: "claimDaily" });
    expect(r.state.daily.streak).toBe(2);
    expect(r.state.gems).toBe(2 + 3); // 2 + (2+1)
    s = r.state;
    r = applyAction(s, T0 + 86_400_000, { type: "claimDaily" });
    expect(r.result.ok).toBe(false); // same day twice
  });
  test("missed day resets streak", () => {
    let s = setup();
    s = applyAction(s, T0, { type: "claimDaily" }).state;
    s = applyAction(s, T0 + 86_400_000, { type: "claimDaily" }).state;
    const r = applyAction(s, T0 + 3 * 86_400_000, { type: "claimDaily" });
    expect(r.state.daily.streak).toBe(1);
  });
  test("day-7 chest pays 25 gems + coin sack", () => {
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; return s; });
    for (let d = 0; d < 7; d++) s = applyAction(s, T0 + d * 86_400_000, { type: "claimDaily" }).state;
    expect(s.daily.streak).toBe(7);
    expect(s.gems).toBeGreaterThanOrEqual(2 + 3 + 4 + 5 + 6 + 7 + 8 + 25);
    expect(s.coins).toBeGreaterThan(0); // chest coin sack on day 7
  });
});

describe("taps and tips", () => {
  test("tap pays tapBase + 5% of a second of cps, Sign doubles wave tips", () => {
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; s.coins = 100_000; return s; });
    // cps = 10 -> raw tap = 1 + 0.5 = 1.5, under the cap (0.1 * cheapest purchase 100 = 10)
    let r = applyAction(s, T0, { type: "tap" });
    expect(r.state.coins - s.coins).toBeCloseTo(1.5, 2);
    s = r.state;
    s = applyAction(s, T0, { type: "buyUpgrade", id: "sign" }).state;
    r = applyAction(s, T0, { type: "tap" });
    expect(tapValue(s, T0)).toBeCloseTo(4.5, 2); // (1 base + 1 tip) * 2 + 5% of cps (10/s, sign no longer doubles income)
    expect(r.state.counts.taps).toBe(2);
  });
  test("tap value is capped at 10% of the cheapest next purchase", () => {
    const s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; s.upgrades = { sign: 10 }; return s; });
    // raw = (1 + 10) * 2^10 + 0.05*10 = 11264.5, cap = 0.1 * 100 (next wench) = 10
    expect(tapValue(s, T0)).toBeCloseTo(10, 2);
    expect(tapValue(setup(), T0)).toBeCloseTo(1, 2); // fresh save: raw 1 < cap 2
  });
  test("tip pool accrues per patron and collects to coins", () => {
    const s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; return s; });
    expect(patrons(s)).toBe(3); // 2 + tables(0) + staff tiers(1)
    const r = tick(s, T0 + 60_000, { online: true, rng: fixedRng(3) });
    expect(r.state.tipPool).toBeCloseTo(3 * 0.2 * 60, 0);
    const c = applyAction(r.state, T0 + 60_000, { type: "collectTips" });
    expect(c.state.tipPool).toBe(0);
    expect(c.state.coins).toBeGreaterThan(r.state.coins);
  });
  test("Town Crier relic adds patrons", () => {
    let s = setup((s) => { s.renown = 10; return s; });
    s = applyAction(s, T0, { type: "buyRelic", id: "crier" }).state;
    expect(patrons(s)).toBe(2 + 0 + 0 + 2);
  });
});

describe("events (online only)", () => {
  test("event fires when nextEventAt passes while online; income unaffected offline", () => {
    const rng = fixedRng(42);
    let s = setup((s) => { s.event.nextAt = T0 - 1; return s; });
    const r = tick(s, T0 + 1000, { online: true, rng });
    expect(r.state.counts.events).toBe(1);
    expect(r.state.event.nextAt).toBeGreaterThan(T0 + 19 * 60_000);
    expect(r.state.event.nextAt).toBeLessThan(T0 + 61 * 60_000);
    // auto events apply a buff; choice events set pendingEvent — exactly one:
    const buffed = r.state.buffs.length > s.buffs.length;
    const pending = r.state.pendingEvent !== null;
    expect(buffed !== pending).toBe(true);
  });
  test("offline time does not fire events", () => {
    let s = setup((s) => { s.event.nextAt = T0 - 6 * 3_600_000; return s; });
    const r = tick(s, T0, { online: false });
    expect(r.state.counts.events).toBe(0);
    expect(r.state.pendingEvent).toBe(null);
  });
  test("choice event resolves both ways", () => {
    let s = setup((s) => { s.pendingEvent = { id: "envoy", at: T0 }; s.staff = { barkeep: 10 }; s.mood = 50; return s; });
    const toast = applyAction(s, T0, { type: "resolveEvent", choice: "toast" });
    expect(toast.result.ok).toBe(true);
    expect(toast.state.coins).toBeGreaterThan(s.coins);
    expect(toast.state.pendingEvent).toBe(null);
    const refuse = applyAction(s, T0, { type: "resolveEvent", choice: "refuse" });
    expect(refuse.state.pendingEvent).toBe(null);
    expect(refuse.state.mood).toBeCloseTo(65, 0); // +15
  });
});

describe("golden flagon", () => {
  test("spawns online when scheduled, expires and reschedules", () => {
    const rng = fixedRng(7);
    let s = setup((s) => { s.flagon.nextAt = T0 - 1; return s; });
    const r = tick(s, T0 + 1000, { online: true, rng });
    expect(r.state.flagon.active).toBe(true);
    const expired = tick(r.state, T0 + 1000 + 91_000, { online: true, rng });
    expect(expired.state.flagon.active).toBe(false);
    expect(expired.state.flagon.nextAt).toBeGreaterThan(T0 + 25 * 60_000);
  });
  test("tapping pays bounty or frenzy and counts", () => {
    const rng = fixedRng(9);
    let s = setup((s) => { s.staff = { barkeep: 10 }; s.mood = 100; s.flagon.active = true; s.flagon.expiresAt = T0 + 60_000; return s; });
    const r = applyAction(s, T0, { type: "tapFlagon", rng: fixedRng(5) });
    expect(r.state.flagon.active).toBe(false);
    expect(r.state.counts.flagonTaps).toBe(1);
    const paid = r.state.coins > s.coins;
    const frenzy = r.state.buffs.some((b) => b.kind === "mult" && b.value === 2);
    expect(paid || frenzy).toBe(true);
  });
});

describe("journal: quests, achievements, gems", () => {
  test("quests pay gems once when completed", () => {
    let s = setup((s) => { s.coins = 1000; return s; });
    // first coin + first hire quests
    s = applyAction(s, T0, { type: "hire", id: "barkeep", count: 1 }).state;
    s = tick(s, T0 + 2000, { online: true, rng: fixedRng(11) }).state;
    expect(s.doneQuests.q_first_coin).toBe(true);
    expect(s.doneQuests.q_first_hire).toBe(true);
    expect(s.gems).toBeGreaterThanOrEqual(3);
    const gemsBefore = s.gems;
    s = tick(s, T0 + 5000, { online: true, rng: fixedRng(12) }).state;
    expect(s.gems).toBe(gemsBefore); // no double payment
  });
  test("achievements: first hire roster + all-staff", () => {
    let s = setup((s) => { s.coins = 1e12; return s; });
    for (const st of STAFF) s = applyAction(s, T0, { type: "hire", id: st.id, count: 1 }).state;
    expect(s.doneAch.a_first_alchemist).toBe(true);
    expect(s.doneAch.a_all_staff).toBe(true);
  });
  test("gem shop: decor purchase costs gems, adds mood, unlocks achievement", () => {
    let s = setup((s) => { s.gems = 10; s.mood = 50; return s; });
    const r = applyAction(s, T0, { type: "buyGem", id: "tapestry" });
    expect(r.result.ok).toBe(true);
    expect(r.state.gems).toBe(7); // 10 - 8 + 5 (a_decor_buy pays on purchase scan)
    expect(r.state.mood).toBeCloseTo(55, 0);
    expect(r.state.decor.tapestry).toBe(true);
    expect(r.state.doneAch.a_decor_buy).toBe(true);
    const poor = applyAction(r.state, T0, { type: "buyGem", id: "statue" });
    expect(poor.result.ok).toBe(false); // 2 gems < 40
  });
});

describe("number formatting", () => {
  test("fmt formats K/M/B/T/Qa", () => {
    expect(fmt(999)).toBe("999");
    expect(fmt(1000)).toBe("1.00K");
    expect(fmt(1234567)).toBe("1.23M");
    expect(fmt(1.2e9)).toBe("1.20B");
    expect(fmt(1.2e12)).toBe("1.20T");
    expect(fmt(5e15)).toBe("5.00Qa");
  });
});

describe("migrations", () => {
  test("v0 (no schema) migrates to current with defaults", () => {
    const raw = { coins: 100, staff: { barkeep: 3 }, lastSeen: "yesterday" };
    const s = migrate(raw, T0);
    expect(s.schema).toBe(STATE_SCHEMA);
    expect(s.village.queue).toEqual([]);
    expect(s.coins).toBe(100);
    expect(s.staff.barkeep).toBe(3);
    expect(s.mood).toBe(50);
    expect(s.gems).toBe(0);
    expect(s.lastTick).toBe(T0);
    expect(s.counts.taps).toBe(0);
    expect((raw as any).schema).toBeUndefined(); // input not mutated
  });
  test("current schema round-trips untouched", () => {
    const s = createState(T0);
    const m = migrate(JSON.parse(JSON.stringify(s)), T0);
    expect(m).toEqual(s);
  });
  test("schema 2 save keeps its state and gains legacies", () => {
    const s = createState(T0);
    s.coins = 123;
    s.staff = { barkeep: 3 };
    s.renown = 7;
    const raw = JSON.parse(JSON.stringify(s));
    raw.schema = 2;
    delete raw.legacies; // schema-2 saves have no legacies field
    const m = migrate(raw, T0);
    expect(m.schema).toBe(STATE_SCHEMA);
    expect(m.legacies).toBe(0);
    expect(m.coins).toBe(123);
    expect(m.staff.barkeep).toBe(3);
    expect(m.renown).toBe(7);
  });
});
