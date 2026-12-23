// The Gilded Flagon — pure game engine. Timestamps in, new state out. No timers, no I/O.
// The service (authoritative) and the panel demo mode both run this same code.
import {
  STAFF, UPGRADES, ERAS, RELICS, GEM_ITEMS, QUESTS, ACHIEVEMENTS, EVENTS, EVENT_WEIGHTS, K,
  type StaffDef, type UpgradeDef,
} from "../data/tavern.ts";
import { questDone, achievementDone } from "./journal.ts";

export { STAFF, UPGRADES, ERAS, RELICS, GEM_ITEMS, QUESTS, ACHIEVEMENTS, EVENTS, EVENT_WEIGHTS, K };

export const STATE_SCHEMA = 3;

/** A village write recorded locally, flushed on the next successful sync. */
export interface VillageQueueEntry {
  id: string; // file key: "<login>-<ts>"
  kind: "tip" | "ale" | "festival";
  login?: string; // destination tavern (not for festival)
  coins: number;
  ts: number;
}

export type Buff = { id: string; kind: "mult" | "mood"; value: number; until: number; label: string };

export type Counts = {
  taps: number; events: number; flagonTaps: number; visits: number;
  giftsCollected: number; tipsSent: number; alesSent: number;
  festivals: number; festivalsDone: number; streakMax: number;
  decorBuys: number; published: number;
};

export type GameState = {
  schema: number;
  coins: number; lifetime: number; chapterLifetime: number;
  gems: number; renown: number; renownSpent: number; chapters: number;
  staff: Record<string, number>;
  upgrades: Record<string, number>;
  relics: Record<string, number>;
  legacies: number; // repeatable renown sink (Legacies relic), survives prestige
  decor: Record<string, boolean>;
  mood: number;
  era: string;
  lastTick: number;
  tipPool: number;
  buffs: Buff[];
  event: { nextAt: number };
  pendingEvent: { id: string; at: number } | null;
  flagon: { nextAt: number; active: boolean; expiresAt: number };
  daily: { lastClaimDay: string; streak: number };
  doneQuests: Record<string, boolean>;
  doneAch: Record<string, boolean>;
  festivalRewards: Record<string, boolean>;
  journal: { t: number; text: string; kind: string }[];
  counts: Counts;
  village: {
    login: string;
    seen: Record<string, boolean>;
    giftIds: Record<string, boolean>;
    tipIds: Record<string, boolean>;
    queue: VillageQueueEntry[];
  };
  settings: { repo: string; tavernName: string };
};

export type Action =
  | { type: "hire"; id: string; count?: number }
  | { type: "buyUpgrade"; id: string }
  | { type: "buyRelic"; id: string }
  | { type: "buyGem"; id: string }
  | { type: "tap" }
  | { type: "collectTips" }
  | { type: "prestige"; era: string }
  | { type: "claimDaily" }
  | { type: "resolveEvent"; choice: string }
  | { type: "tapFlagon"; rng?: () => number }
  | { type: "contributeFestival"; coins: number; rng?: () => number }
  | { type: "festivalReward"; week: number }
  | { type: "sendTip"; login: string }
  | { type: "sendAle"; login: string }
  | { type: "visit"; login: string }
  | { type: "published" }
  | { type: "setLogin"; login: string }
  | { type: "setSettings"; repo?: string; tavernName?: string };

export type ActionResult = { ok: boolean; msg?: string; [k: string]: unknown };
export type Rng = () => number;

const clone = (s: GameState): GameState => JSON.parse(JSON.stringify(s));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const randBetween = (rng: Rng, lo: number, hi: number) => lo + rng() * (hi - lo);
// GitHub file keys are single path segments. Village logins arrive from peers and
// from POSTs, so they must never carry separators or dots.
const LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;
const isLogin = (v: unknown): v is string => typeof v === "string" && LOGIN_RE.test(v);
// Same-millisecond actions must not collide on a file key.
let queueSeq = 0;
const queueKey = (login: string, now: number) => `${login}-${now}-${(queueSeq++).toString(36)}`;
// Local calendar day (players live in time zones, not UTC).
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// A remote-supplied value must never poison the ledger: finite, non-negative, else 0.
export const safeNum = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) && x >= 0 ? x : 0;
};

// Keep the seen-id ledgers from growing forever: drop the oldest entries.
function pruneIds(map: Record<string, boolean>): void {
  const ks = Object.keys(map);
  if (ks.length > 500) for (const k of ks.slice(0, ks.length - 500)) delete map[k];
}
// Calendar day before t, computed at local noon so DST shifts cannot skip it.
const dayKeyYesterday = (t: number) => {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - 1);
  return dayKey(d.getTime());
};

export function fmt(n: number): string {
  if (Number.isNaN(n)) return "0";
  if (!isFinite(n)) return "∞";
  const neg = n < 0 ? "-" : "";
  n = Math.abs(n);
  if (n < 1000) return neg + String(Math.floor(n));
  const units = ["K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "De"];
  let tier = Math.floor(Math.log10(n) / 3);
  tier = Math.min(tier, units.length);
  const scaled = n / Math.pow(1000, tier);
  return neg + scaled.toFixed(2) + units[tier - 1];
}

// ---------- queries ----------

export const staffById = (id: string) => STAFF.find((s) => s.id === id);
export const upgradeById = (id: string) => UPGRADES.find((u) => u.id === id);
export const relicById = (id: string) => RELICS.find((r) => r.id === id);
export const gemItemById = (id: string) => GEM_ITEMS.find((g) => g.id === id);
export const eraById = (id: string) => ERAS.find((e) => e.id === id) ?? ERAS[0];

export function staffCost(def: StaffDef, owned: number, count = 1): number {
  let total = 0;
  for (let i = 0; i < count; i++) total += Math.ceil(def.baseCost * Math.pow(K.costGrowth, owned + i));
  return total;
}

export function upgradeCost(def: UpgradeDef, level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}

export function relicCost(def: (typeof RELICS)[number], level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}

export const moodMult = (mood: number) => K.moodMultBase + clamp(mood, 0, 100) / 200;

export function effectiveMood(s: GameState, now: number): number {
  let m = s.mood;
  for (const b of s.buffs) if (b.kind === "mood" && b.until > now) m += b.value;
  return clamp(m, 0, 100);
}

export function baseCps(s: GameState): number {
  let cps = 0;
  for (const def of STAFF) cps += (s.staff[def.id] ?? 0) * def.cps * branchMult(s, def.id);
  return cps;
}

/** An upgrade multiplies ONLY the staff branches named in its `appliesTo` list. */
export function branchMult(s: GameState, staffId: string): number {
  let m = 1;
  for (const def of UPGRADES) {
    if (def.appliesTo?.includes(staffId)) m *= Math.pow(2, s.upgrades[def.id] ?? 0);
  }
  return m;
}

export function buffMult(s: GameState, now: number): number {
  let m = 1;
  for (const b of s.buffs) if (b.kind === "mult" && b.until > now) m *= b.value;
  return m;
}

export function incomeMult(s: GameState, now: number): number {
  return (1 + 0.1 * (s.relics.abacus ?? 0)) * (1 + 0.25 * (s.legacies ?? 0)) * buffMult(s, now) * moodMult(effectiveMood(s, now));
}

export const totalCps = (s: GameState, now: number) => baseCps(s) * incomeMult(s, now);

export function offlineCapHours(s: GameState): number {
  const guestrooms = (UPGRADES.find((u) => u.id === "guestrooms")!.offlineCapPerLevel ?? 1) * (s.upgrades.guestrooms ?? 0);
  return K.offlineCapHours + guestrooms + 4 * (s.relics.ledger ?? 0);
}

export function staffTiers(s: GameState): number {
  return STAFF.filter((st) => (s.staff[st.id] ?? 0) > 0).length;
}

export function patrons(s: GameState): number {
  return 2 + (s.upgrades.tables ?? 0) * (UPGRADES.find((u) => u.id === "tables")!.patronPerLevel ?? 1)
    + staffTiers(s) + 2 * (s.relics.crier ?? 0);
}

export function tipRate(s: GameState): number {
  return patrons(s) * K.tipRatePerPatron;
}

/** Cost of the cheapest thing the player could buy next (staff unit or upgrade level). */
export function cheapestPurchaseCost(s: GameState): number {
  let best = Number.POSITIVE_INFINITY;
  for (const def of STAFF) best = Math.min(best, staffCost(def, s.staff[def.id] ?? 0, 1));
  for (const def of UPGRADES) {
    const lvl = s.upgrades[def.id] ?? 0;
    if (lvl < def.max) best = Math.min(best, upgradeCost(def, lvl));
  }
  return best;
}

export function tapValue(s: GameState, now: number): number {
  const sign = UPGRADES.find((u) => u.id === "sign")!;
  const lvl = s.upgrades.sign ?? 0;
  const raw = (K.tapBase + lvl * (sign.tipPerLevel ?? 1)) * Math.pow(2, lvl) + totalCps(s, now) * K.tapCpsShare;
  const cap = K.tapCapShare * cheapestPurchaseCost(s);
  return Math.min(raw, cap);
}

export const renownGain = (s: GameState) => Math.floor(Math.sqrt(s.chapterLifetime / 1e6));

/** Renown this chapter must bring before a new one may begin. */
export const prestigeGate = (s: GameState) =>
  Math.max(K.prestigeGateMinGain, Math.floor(s.renown * K.prestigeGateShare));

/** A new chapter may begin once this chapter's gain meets the gate. */
export const prestigeReady = (s: GameState) => renownGain(s) >= prestigeGate(s);

/** Era picker rule: an era is a choice when the bar is met with this
 * chapter's gain, and it is not the era the tavern already stands in. */
export function eraEligible(
  s: GameState, era: (typeof ERAS)[number], gain = renownGain(s),
): boolean {
  return era.id !== s.era && s.renown + gain >= era.renown;
}

/** Relic level as the shop shows it: Legacies lives on the state, unbounded. */
export const relicLevel = (s: GameState, def: (typeof RELICS)[number]) =>
  def.id === "legacies" ? (s.legacies ?? 0) : (s.relics[def.id] ?? 0);

/** True when some relic (incl. Legacies) can be bought with unspent renown. */
export function shopAffordable(s: GameState): boolean {
  const spend = s.renown - s.renownSpent;
  return RELICS.some((r) => {
    const lvl = relicLevel(s, r);
    return lvl < r.max && spend >= relicCost(r, lvl);
  });
}

export const fmtTipAmount = (s: GameState) => Math.max(K.tipGiveBase, Math.round(s.coins * K.tipGiveShare));

/**
 * Fresh state for a save file that could not be parsed. Carries a journal note
 * so the player learns what happened instead of silently losing their tavern.
 * (The service keeps a `.corrupt-*.json` copy of the broken file on disk.)
 */
export function rescueCorruptState(now: number): GameState {
  const s = createState(now);
  pushJournal(s, now, "🕯️ The old ledger was found in tatters and could not be read. A fresh one was begun — the ruined page was set aside in the cellar.", "system");
  return s;
}

// ---------- festival & village (pure parts) ----------

export const festivalWeekIndex = (t: number) => Math.max(0, Math.floor((t - K.week0Ms) / K.weekMs));

export function festivalTarget(week: number): number {
  return Math.round(K.festivalBaseTarget * Math.pow(K.festivalGrowth, week));
}

export type FestivalDoc = { v: number; weekStart: number; target: number; contributions: Record<string, number> };

export function mergeFestival(doc: FestivalDoc, login: string, coins: number): FestivalDoc {
  return {
    ...doc,
    target: safeNum(doc.target),
    ...(() => {
      // Remote contributions are untrusted: sanitize every stored value on merge.
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(doc.contributions ?? {})) clean[k] = safeNum(v);
      clean[login] = Math.round(((clean[login] ?? 0) + safeNum(coins)) * 100) / 100;
      return { contributions: clean };
    })(),
  };
}

export function buildSummary(s: GameState, name: string, now: number) {
  const staff: Record<string, number> = {};
  for (const def of STAFF) if ((s.staff[def.id] ?? 0) > 0) staff[def.id] = s.staff[def.id]!;
  return {
    v: K.summaryV, name, era: s.era, wealth: Math.floor(s.coins),
    mood: Math.round(s.mood), staff, decor: { ...s.decor }, lastSeen: now,
  };
}

export type GiftFile = { id: string; from: string; name: string; ts: number };

export function applyGifts(s: GameState, gifts: GiftFile[], now: number): { state: GameState; collected: GiftFile[] } {
  const st = clone(s);
  const collected: GiftFile[] = [];
  for (const g of gifts) {
    if (st.village.giftIds[g.id]) continue;
    st.village.giftIds[g.id] = true;
    st.buffs.push({ id: "ale-" + g.id, kind: "mult", value: 2, until: now + K.aleFrenzySec * 1000, label: `Ale from ${g.from}` });
    st.counts.giftsCollected += 1;
    pushJournal(st, now, `🍺 ${g.name} (${g.from}) sent you an ale! 2× income for ${K.aleFrenzySec / 60} min.`, "gift");
    collected.push(g);
  }
  pruneIds(st.village.giftIds);
  return { state: scanJournal(st, now), collected };
}

export type TipFile = { id: string; from: string; name: string; coins: number };

export function applyTips(s: GameState, tips: TipFile[], now: number): { state: GameState; collected: TipFile[] } {
  const st = clone(s);
  const collected: TipFile[] = [];
  for (const t of tips) {
    if (st.village.tipIds[t.id]) continue;
    st.village.tipIds[t.id] = true;
    const tipCoins = safeNum(t.coins);
    st.coins += tipCoins; st.lifetime += tipCoins; st.chapterLifetime += tipCoins;
    pushJournal(st, now, `💰 ${t.name} (${t.from}) left a tip of ${fmt(tipCoins)} coins at your bar.`, "tip");
    collected.push(t);
  }
  pruneIds(st.village.tipIds);
  return { state: scanJournal(st, now), collected };
}

/** Remove flushed village-queue entries by id (pure). */
export function markFlushed(s: GameState, ids: string[]): GameState {
  const st = clone(s);
  const drop = new Set(ids);
  st.village.queue = st.village.queue.filter((e) => !drop.has(e.id));
  return st;
}

export function pendingVillageCount(s: GameState): number {
  return s.village.queue.length;
}

// ---------- state ----------

export function createState(now: number, rng: Rng = Math.random): GameState {
  const rand = (lo: number, hi: number) => randBetween(rng, lo, hi);
  return {
    schema: STATE_SCHEMA,
    coins: 0, lifetime: 0, chapterLifetime: 0,
    gems: 0, renown: 0, renownSpent: 0, chapters: 0,
    staff: {}, upgrades: {}, relics: {}, legacies: 0, decor: {},
    mood: 50, era: "crossroads",
    lastTick: now, tipPool: 0, buffs: [],
    event: { nextAt: now + rand(K.eventMinMin, K.eventMaxMin) * 60_000 },
    pendingEvent: null,
    flagon: { nextAt: now + rand(K.flagonMinMin, K.flagonMaxMin) * 60_000, active: false, expiresAt: 0 },
    daily: { lastClaimDay: "", streak: 0 },
    doneQuests: {}, doneAch: {}, festivalRewards: {},
    journal: [],
    counts: { taps: 0, events: 0, flagonTaps: 0, visits: 0, giftsCollected: 0, tipsSent: 0, alesSent: 0, festivals: 0, festivalsDone: 0, streakMax: 0, decorBuys: 0, published: 0 },
    village: { login: "", seen: {}, giftIds: {}, tipIds: {}, queue: [] },
    settings: { repo: K.defaultRepo, tavernName: "" },
  };
}

// migrate: schema 0 (legacy/partial) -> 1. Never mutates the input.
export function migrate(raw: unknown, now: number): GameState {
  if (!raw || typeof raw !== "object") return createState(now);
  const base = createState(now);
  const r = raw as Record<string, unknown>;
  const out = clone(base);
  const keys = ["coins", "lifetime", "chapterLifetime", "gems", "renown", "renownSpent", "chapters",
    "staff", "upgrades", "relics", "legacies", "decor", "mood", "era", "lastTick", "tipPool", "buffs", "event",
    "pendingEvent", "flagon", "daily", "doneQuests", "doneAch", "festivalRewards", "journal",
    "counts", "village", "settings"] as const;
  for (const k of keys) {
    const v = r[k];
    if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  }
  if (typeof r.lastTick !== "number" || !isFinite(r.lastTick as number)) out.lastTick = now;
  if (typeof out.legacies !== "number" || !isFinite(out.legacies) || out.legacies < 0) out.legacies = 0;
  out.schema = STATE_SCHEMA;
  out.settings = { ...base.settings, ...(out.settings ?? {}) };
  out.counts = { ...base.counts, ...(out.counts ?? {}) };
  out.village = { ...base.village, ...(out.village ?? {}) };
  if (!Array.isArray(out.village.queue)) out.village.queue = [];
  return out;
}

// ---------- tick ----------

export type TickResult = {
  state: GameState;
  coinsEarned: number;
  offlineSecs: number; // >0 when the player was away (welcome-back breakdown)
  eventFired?: string;
  flagonSpawned?: boolean;
};

export function tick(state: GameState, now: number, opts: { online: boolean; rng?: Rng }): TickResult {
  const rng = opts.rng ?? Math.random;
  const s = clone(state);
  const dt = Math.max(0, (now - s.lastTick) / 1000);
  const capSecs = offlineCapHours(s) * 3600;
  const away = !opts.online || dt > 60;
  const incomeSecs = Math.min(dt, capSecs);
  const cps = totalCps(s, s.lastTick); // rate at the moment of departure
  const coinsEarned = cps * incomeSecs;
  s.coins += coinsEarned; s.lifetime += coinsEarned; s.chapterLifetime += coinsEarned;
  s.tipPool += tipRate(s) * incomeSecs * (away ? K.tipOfflineShare : 1);
  // mood drifts toward its floor at 1 pt/hour over the full elapsed time
  if (dt > 0) {
    const drift = dt / 3600 * K.moodDriftPerHour;
    s.mood = s.mood > K.moodFloor ? Math.max(K.moodFloor, s.mood - drift)
      : Math.min(K.moodFloor, s.mood + drift);
  }
  s.buffs = s.buffs.filter((b) => b.until > now);
  s.lastTick = now;
  let eventFired: string | undefined;
  let flagonSpawned = false;
  if (!away) {
    if (!s.pendingEvent && now >= s.event.nextAt) {
      eventFired = fireEvent(s, now, rng);
    }
    // Only a PAST due time is rescheduled (pending choice, unset timer).
    // Clamping toward now+60s on every poll would defer the event forever.
    if (s.event.nextAt <= now) s.event.nextAt = now + 60_000;
    // golden flagon
    if (s.flagon.active && now > s.flagon.expiresAt) {
      s.flagon.active = false;
      s.flagon.nextAt = now + flagonGap(rng, s);
    } else if (!s.flagon.active && now >= s.flagon.nextAt) {
      s.flagon.active = true;
      s.flagon.expiresAt = now + K.flagonLifeSec * 1000;
      flagonSpawned = true;
    }
  } else {
    // the flagon never visits an empty room; events do not fire offline
    s.flagon.active = false;
    s.flagon.nextAt = now + flagonGap(rng, s);
    s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60_000;
  }
  return { state: scanJournal(s, now), coinsEarned, offlineSecs: away ? incomeSecs : 0, eventFired, flagonSpawned };
}

function flagonGap(rng: Rng, s: GameState): number {
  const speedup = Math.pow(0.85, s.relics.whisperer ?? 0);
  return randBetween(rng, K.flagonMinMin, K.flagonMaxMin) * 60_000 * speedup;
}

function pickEvent(rng: Rng): string {
  const entries = EVENTS.map((e) => [e.id, EVENT_WEIGHTS[e.id] ?? 1] as const);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let roll = rng() * total;
  for (const [id, w] of entries) { roll -= w; if (roll <= 0) return id; }
  return entries[0]?.[0] ?? "";
}

function fireEvent(s: GameState, now: number, rng: Rng): string {
  const id = pickEvent(rng);
  s.counts.events += 1;
  switch (id) {
    case "festival":
      s.buffs.push({ id: "ev-festival-" + now, kind: "mult", value: 2, until: now + 10 * 60_000, label: "Market Festival 2×" });
      pushJournal(s, now, "🎪 Market Festival! The square overflows — 2× income for 10 minutes.", "event");
      break;
    case "minstrel":
      s.mood = clamp(s.mood + 20, 0, 100);
      pushJournal(s, now, "🎶 A wandering minstrel sings of your ale. +20 Mood.", "event");
      break;
    default:
      s.pendingEvent = { id, at: now };
      break;
  }
  s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60_000;
  return id;
}

function pushJournal(s: GameState, now: number, text: string, kind: string) {
  s.journal.unshift({ t: now, text, kind });
  if (s.journal.length > 200) s.journal.length = 200;
}

function scanJournal(s: GameState, now: number): GameState {
  for (const q of QUESTS) {
    if (!s.doneQuests[q.id] && questDone(s, q.id)) {
      s.doneQuests[q.id] = true;
      s.gems += q.gem;
      pushJournal(s, now, `📜 Quest complete: ${q.name} (+${q.gem} gems)`, "quest");
    }
  }
  for (const a of ACHIEVEMENTS) {
    if (!s.doneAch[a.id] && achievementDone(s, a.id)) {
      s.doneAch[a.id] = true;
      s.gems += a.gem;
      pushJournal(s, now, `🏅 Achievement: ${a.name} (+${a.gem} gems)`, "ach");
    }
  }
  return s;
}

export { scanJournal };

// ---------- actions ----------

export function applyAction(state: GameState, now: number, action: Action): { state: GameState; result: ActionResult } {
  const s = clone(state);
  const rng: Rng = ((action as { rng?: Rng }).rng) ?? Math.random;
  const ok = (extra?: Record<string, unknown>) => ({ state: scanJournal(s, now), result: { ok: true, ...extra } });
  const fail = (msg: string) => ({ state: clone(state), result: { ok: false, msg } });
  const spend = (coins: number): boolean => {
    if (s.coins < coins) return false;
    s.coins -= coins;
    return true;
  };
  const addMood = (v: number) => { s.mood = clamp(s.mood + v, 0, 100); };
  s.buffs = s.buffs.filter((b) => b.until > now);

  switch (action.type) {
    case "hire": {
      const def = staffById(action.id);
      if (!def) return fail("No such staff.");
      const count = Math.max(1, Math.floor(action.count ?? 1));
      const cost = staffCost(def, s.staff[def.id] ?? 0, count);
      if (!spend(cost)) return fail("Not enough coins.");
      s.staff[def.id] = (s.staff[def.id] ?? 0) + count;
      return ok({ cost });
    }
    case "buyUpgrade": {
      const def = upgradeById(action.id);
      if (!def) return fail("No such upgrade.");
      const level = s.upgrades[def.id] ?? 0;
      if (level >= def.max) return fail("Fully upgraded.");
      if (!spend(upgradeCost(def, level))) return fail("Not enough coins.");
      s.upgrades[def.id] = level + 1;
      if (def.moodPerLevel) addMood(def.moodPerLevel);
      return ok();
    }
    case "buyRelic": {
      const def = relicById(action.id);
      if (!def) return fail("No such relic.");
      // Legacies is a repeatable renown sink kept on the state itself (unbounded).
      const level = def.id === "legacies" ? (s.legacies ?? 0) : (s.relics[def.id] ?? 0);
      if (level >= def.max) return fail("Fully upgraded.");
      const cost = relicCost(def, level);
      if (s.renown - s.renownSpent < cost) return fail("Not enough Renown.");
      s.renownSpent += cost;
      if (def.id === "legacies") s.legacies = level + 1;
      else s.relics[def.id] = level + 1;
      pushJournal(s, now, `⚒️ Renown shop: ${def.name} level ${level + 1}.`, "relic");
      return ok();
    }
    case "buyGem": {
      const def = gemItemById(action.id);
      if (!def) return fail("No such item.");
      if (def.kind === "decor" && s.decor[def.id]) return fail("You already own that.");
      if (s.gems < def.gem) return fail("Not enough gems.");
      s.gems -= def.gem;
      if (def.kind === "decor") {
        s.decor[def.id] = true;
        s.counts.decorBuys += 1;
        if (def.moodBonus) addMood(def.moodBonus);
        pushJournal(s, now, `🪞 You hang up the ${def.name}. The regulars approve.`, "decor");
      } else {
        switch (def.boost) {
          case "frenzy15":
            s.buffs.push({ id: "gem-frenzy-" + now, kind: "mult", value: 2, until: now + 15 * 60_000, label: "Frenzied Hour 2×" });
            break;
          case "fillTips":
            s.tipPool += tipRate(s) * 600;
            break;
          case "mood15":
            addMood(15);
            break;
        }
      }
      return ok();
    }
    case "tap": {
      const gain = tapValue(s, now);
      s.coins += gain; s.lifetime += gain; s.chapterLifetime += gain;
      s.counts.taps += 1;
      return ok({ gain });
    }
    case "collectTips": {
      const gain = Math.floor(s.tipPool);
      s.coins += gain; s.lifetime += gain; s.chapterLifetime += gain;
      s.tipPool = 0;
      return ok({ gain });
    }
    case "prestige": {
      const gain = renownGain(s);
      const gate = Math.max(K.prestigeGateMinGain, Math.floor(s.renown * K.prestigeGateShare));
      if (gain < gate) {
        return fail(`A new chapter must bring at least ${gate} Renown — this one brings ${gain}. Grow the tavern first.`);
      }
      const era = eraById(action.era);
      if (!era || s.renown + gain < era.renown) return fail("That era is not unlocked.");
      s.renown += gain;
      s.chapters += 1;
      s.coins = 0; s.chapterLifetime = 0;
      s.staff = {}; s.upgrades = {}; s.mood = 50; s.tipPool = 0;
      s.buffs = []; s.pendingEvent = null;
      s.era = era.id;
      s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60_000;
      s.flagon = { nextAt: now + flagonGap(rng, s), active: false, expiresAt: 0 };
      if (era.bonus.coins) { s.coins += era.bonus.coins; s.lifetime += era.bonus.coins; }
      if (era.bonus.staff) for (const [id, n] of Object.entries(era.bonus.staff)) s.staff[id] = (s.staff[id] ?? 0) + n;
      pushJournal(s, now, `📖 Chapter ${s.chapters} begins in the ${era.name}. +${gain} Renown.`, "chapter");
      return ok({ gain, era: era.id });
    }
    case "claimDaily": {
      const today = dayKey(now);
      if (s.daily.lastClaimDay && s.daily.lastClaimDay >= today) return fail("The steward has already paid you today.");
      const yesterday = dayKeyYesterday(now);
      s.daily.streak = s.daily.lastClaimDay === yesterday ? s.daily.streak + 1 : 1;
      s.daily.lastClaimDay = today;
      s.counts.streakMax = Math.max(s.counts.streakMax, s.daily.streak);
      let gems = K.dailyGemBase + (s.daily.streak - 1) * K.dailyGemStreakStep;
      let sack = 0;
      if (s.daily.streak % K.chestDay === 0) {
        gems += K.chestGems;
        sack = Math.max(25, Math.round(totalCps(s, now) * K.chestCoinSecs));
        s.coins += sack; s.lifetime += sack; s.chapterLifetime += sack;
        pushJournal(s, now, `🎁 Day-${s.daily.streak} chest! +${K.chestGems} gems and a coin sack (${fmt(sack)}).`, "daily");
      }
      s.gems += gems;
      pushJournal(s, now, `🌅 Daily return reward: +${gems} gems (streak ${s.daily.streak}).`, "daily");
      return ok({ gems, streak: s.daily.streak, sack });
    }
    case "resolveEvent": {
      if (!s.pendingEvent) return fail("Nothing to decide.");
      const ev = EVENTS.find((e) => e.id === s.pendingEvent!.id);
      if (!ev) { s.pendingEvent = null; return fail("The moment has passed."); }
      const choice = action.choice;
      const cps = totalCps(s, now);
      switch (`${ev.id}:${choice}`) {
        case "envoy:toast": {
          const bounty = Math.min(
            Math.max(50, Math.round(cps * 600)),
            Math.max(1, Math.round(K.eventBountyCapShare * cheapestPurchaseCost(s))),
          );
          s.coins += bounty; s.lifetime += bounty; s.chapterLifetime += bounty;
          pushJournal(s, now, `👑 You toasted the King. The Envoy's purse opens: +${fmt(bounty)} coins.`, "event");
          break;
        }
        case "envoy:refuse":
          addMood(15);
          pushJournal(s, now, "👑 You politely declined the King's toast. The regulars adore your nerve. +15 Mood.", "event");
          break;
        case "rowdy:pour":
          s.buffs.push({ id: "ev-rowdy-" + now, kind: "mult", value: 2, until: now + 30 * 60_000, label: "Rowdy Night 2×" });
          addMood(-10);
          pushJournal(s, now, "🍻 You poured freely. The mercenaries spend like sailors. 2× for 30 min, −10 Mood.", "event");
          break;
        case "rowdy:cut":
          addMood(5);
          pushJournal(s, now, "🛑 You cut the mercenaries off. A peaceful night. +5 Mood.", "event");
          break;
        case "rats:pay_small": {
          const cost = Math.min(s.coins, Math.round(cps * 180) + 25);
          spend(cost);
          if (rng() < 0.5) { addMood(-20); pushJournal(s, now, `🐀 The cheap rat-catchers fled. ${fmt(cost)} coins poorer, −20 Mood.`, "event"); }
          else pushJournal(s, now, `🐀 The cheap crew caught most of the rats. ${fmt(cost)} coins.`, "event");
          break;
        }
        case "rats:pay_big": {
          const cost = Math.min(s.coins, Math.round(cps * 360) + 50);
          spend(cost);
          addMood(5);
          pushJournal(s, now, `🐀 The rat-catchers' guild made it quick and dignified. ${fmt(cost)} coins, +5 Mood.`, "event");
          break;
        }
        default:
          return fail("That choice makes no sense.");
      }
      s.pendingEvent = null;
      return ok();
    }
    case "tapFlagon": {
      if (!s.flagon.active) return fail("The Golden Flagon is not in the room.");
      s.flagon.active = false;
      s.flagon.nextAt = now + flagonGap(rng, s);
      s.counts.flagonTaps += 1;
      if (rng() < 0.5) {
        const bounty = Math.max(25, Math.round(totalCps(s, now) * K.flagonBountySec));
        s.coins += bounty; s.lifetime += bounty; s.chapterLifetime += bounty;
        pushJournal(s, now, `🏆 You caught the Golden Flagon! A bounty of ${fmt(bounty)} coins.`, "flagon");
        return ok({ bounty });
      }
      s.buffs.push({ id: "flagon-frenzy-" + now, kind: "mult", value: 2, until: now + K.frenzySec * 1000, label: "Flagon Frenzy 2×" });
      pushJournal(s, now, "🏆 You caught the Golden Flagon! Frenzy: 2× income for 5 minutes.", "flagon");
      return ok({ frenzy: true });
    }
    case "contributeFestival": {
      const coins = Math.floor(action.coins);
      if (coins <= 0) return fail("Give the festival something to celebrate.");
      if (!spend(coins)) return fail("Not enough coins.");
      s.counts.festivals += 1;
      s.village.queue.push({ id: queueKey("festival", now), kind: "festival", coins, ts: now });
      pushJournal(s, now, `🎇 You gave ${fmt(coins)} coins to the Village Festival.`, "festival");
      return ok({ coins });
    }
    case "festivalReward": {
      const week = String(action.week);
      if (s.festivalRewards[week]) return ok({ rewarded: false });
      s.festivalRewards[week] = true;
      s.gems += K.festivalGemReward;
      s.counts.festivalsDone += 1;
      s.buffs.push({ id: "fest-done-" + week, kind: "mult", value: 2, until: now + K.festivalFrenzySec * 1000, label: "Festival Celebration 2×" });
      pushJournal(s, now, `🎆 The Village Festival goal was met! +${K.festivalGemReward} gems and a village-wide 2× for ${K.festivalFrenzySec / 60} min.`, "festival");
      return ok({ rewarded: true });
    }
    case "sendTip": {
      if (!isLogin(action.login)) return fail("No tavern to tip.");
      const amount = fmtTipAmount(s);
      if (!spend(amount)) return fail("Not enough coins to tip.");
      s.counts.tipsSent += 1;
      s.buffs.push({ id: "tip-sent-" + now, kind: "mood", value: K.tipGiverMood, until: now + 3_600_000, label: "Good-deed glow +2%" });
      const id = queueKey(s.village.login, now);
      s.village.queue.push({ id, kind: "tip", login: action.login, coins: amount, ts: now });
      pushJournal(s, now, `💌 You left ${fmt(amount)} coins at ${action.login}'s bar. Warmth follows you home.`, "village");
      return ok({ amount, id });
    }
    case "sendAle": {
      if (!isLogin(action.login)) return fail("No tavern to send to.");
      s.counts.alesSent += 1;
      const id = queueKey(s.village.login, now);
      s.village.queue.push({ id, kind: "ale", login: action.login, coins: 0, ts: now });
      pushJournal(s, now, `🍺 You sent an ale to ${action.login}. May it land warm.`, "village");
      return ok({ id });
    }
    case "visit": {
      if (!isLogin(action.login)) return fail("No tavern to visit.");
      s.counts.visits += 1;
      s.village.seen[action.login] = true;
      return ok();
    }
    case "published": {
      s.counts.published += 1;
      return ok();
    }
    case "setLogin": {
      const login = String(action.login ?? "").trim();
      if (login && !isLogin(login)) return fail("Letters, numbers and dashes only, up to 39.");
      s.village.login = login;
      return ok();
    }
    case "setSettings": {
      if (typeof action.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(action.repo.trim())) s.settings.repo = action.repo.trim();
      if (typeof action.tavernName === "string") s.settings.tavernName = action.tavernName.trim().slice(0, 40);
      return ok();
    }
    default:
      return fail("Unknown action.");
  }
}
