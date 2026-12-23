import { describe, expect, test } from "bun:test";
// F4 renown shop: the pure math behind the era picker, the Legacies row and
// the tab dot. The panel renders these helpers; the engine enforces them.
import {
  createState, eraEligible, prestigeGate, prestigeReady, renownGain,
  relicCost, relicLevel, shopAffordable,
} from "../shared/engine.ts";
import { ERAS, RELICS } from "../data/tavern.ts";

const T0 = 1_770_000_000_000;
const era = (id: string) => ERAS.find((e) => e.id === id)!;
const relic = (id: string) => RELICS.find((r) => r.id === id)!;

describe("prestige gate", () => {
  test("floor of ten renown for a fresh tavern", () => {
    const s = createState(T0);
    expect(prestigeGate(s)).toBe(10);
  });
  test("share of renown takes over once it beats the floor", () => {
    const s = createState(T0);
    s.renown = 30;
    expect(prestigeGate(s)).toBe(15); // 30 * 0.5
    s.renown = 12;
    expect(prestigeGate(s)).toBe(10); // 6 < floor
  });
  test("ready when the chapter's gain meets the gate", () => {
    const s = createState(T0);
    s.chapterLifetime = 100e6; // √100 = 10 renown
    expect(renownGain(s)).toBe(10);
    expect(prestigeReady(s)).toBe(true);
    s.chapterLifetime = 99e6; // √99 floors to 9
    expect(prestigeReady(s)).toBe(false);
  });
});

describe("era picker eligibility", () => {
  test("threshold is met with equality", () => {
    const s = createState(T0);
    s.renown = 40;
    expect(eraEligible(s, era("market"), 10)).toBe(true); // 40+10 = 50
    expect(eraEligible(s, era("capital"), 10)).toBe(false); // 50 < 250
  });
  test("the current era is never a choice, even when met", () => {
    const s = createState(T0);
    s.era = "market";
    s.renown = 500;
    expect(eraEligible(s, era("market"), 10)).toBe(false);
    expect(eraEligible(s, era("capital"), 10)).toBe(true);
  });
  test("default gain is the chapter's own renown gain", () => {
    const s = createState(T0);
    s.chapterLifetime = 250e6; // gain = 15
    s.renown = 35;
    expect(eraEligible(s, era("market"))).toBe(true); // 35+15 = 50
    s.chapterLifetime = 249e6; // gain = 15 (√249 ≈ 15.8)
    expect(eraEligible(s, era("capital"))).toBe(false);
  });
});

describe("relic levels as the shop shows them", () => {
  test("Legacies reads the state field, not the relic map", () => {
    const s = createState(T0);
    s.legacies = 2;
    s.relics.legacies = 5; // decoy: the shop must ignore this
    expect(relicLevel(s, relic("legacies"))).toBe(2);
  });
  test("ordinary relics read the relic map", () => {
    const s = createState(T0);
    s.relics.abacus = 3;
    expect(relicLevel(s, relic("abacus"))).toBe(3);
    expect(relicLevel(s, relic("ledger"))).toBe(0);
  });
  test("Legacies cost is 100 · 10^level", () => {
    expect(relicCost(relic("legacies"), 0)).toBe(100);
    expect(relicCost(relic("legacies"), 2)).toBe(10_000);
  });
});

describe("shop dot (anything affordable)", () => {
  test("nothing affordable below the cheapest relic", () => {
    const s = createState(T0);
    s.renown = 1; // cheapest is the Abacus at 2
    expect(shopAffordable(s)).toBe(false);
    s.renown = 2;
    expect(shopAffordable(s)).toBe(true);
  });
  test("spent renown does not count", () => {
    const s = createState(T0);
    s.renown = 9;
    s.renownSpent = 8; // 1 left
    expect(shopAffordable(s)).toBe(false);
  });
  test("mastered relics drop out; Legacies carry the dot", () => {
    const s = createState(T0);
    for (const r of RELICS) if (r.id !== "legacies") s.relics[r.id] = r.max;
    s.renown = 50; // cheapest open row: Legacies at 100
    expect(shopAffordable(s)).toBe(false);
    s.renown = 100;
    expect(shopAffordable(s)).toBe(true);
  });
});
