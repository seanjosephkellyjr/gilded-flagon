/**
 * The Gilded Flagon - panel.
 * Sandboxed page: no network of its own. All data goes through the service.
 * ?demo=1 runs the real engine in-page with a mock village, for screenshots.
 */
import { connectHost } from "@openchamber/sdk";
import {
  applyHostReady, mountBadge, mountBanner, mountButton, mountEmpty,
  mountProgress, mountTabs, mountText, mountTextField,
} from "@openchamber/sdk/ui";
import {
  applyAction, createState, eraEligible, festivalTarget, fmt, K, patrons,
  prestigeGate, prestigeReady, renownGain, relicCost, relicLevel, shopAffordable,
  staffCost, tapValue, tipRate, totalCps, upgradeCost,
  type GameState,
} from "../shared/engine";
import { journalDefs } from "../shared/journal";
import {
  ACHIEVEMENTS, ERAS, EVENTS, GEM_ITEMS, RELICS, STAFF, UPGRADES,
} from "../data/tavern";
import { tick as tickState } from "../shared/engine";

const host = connectHost();
const DEMO = new URLSearchParams(location.search).has("demo");
const root = document.querySelector<HTMLElement>("#root")!;

interface VillageView {
  fetchedAt: number; offline: boolean; note: string; dryRun: boolean; repo: string;
  login: string;
  taverns: Array<{
    login: string; name: string; era: string; wealth: number; mood: number;
    staff: Record<string, number>; decor: Record<string, boolean>; lastSeen: number;
    rank: number; tipAmount: number; you: boolean;
  }>;
  festival: { weekStart: number; target: number; total: number; me: number } | null;
  pending: number;
}

interface AppState {
  state: GameState;
  now: number;
  village: VillageView | null;
  tab: string;
  prestigeEra: string | null;
  shopDot: boolean;
}

const app: AppState = {
  state: createState(0),
  now: Date.now(),
  village: null,
  tab: "tavern",
  prestigeEra: null,
  shopDot: false,
};

// ---------------------------------------------------------------- calls ----

async function call<T>(path: string, body?: unknown): Promise<T> {
  if (DEMO) return demoCall(path, body) as T;
  const r = await host.serviceRequest({
    method: "POST", path, body: body === undefined ? "{}" : JSON.stringify(body),
  });
  if (r.status < 200 || r.status >= 300) throw new Error(`service ${r.status}`);
  return JSON.parse(r.body) as T;
}

// --- demo mode: real engine, fake village, no service --------------------
let demoState = createState(Date.now());
function demoVillage(): VillageView {
  const wk = festivalWeekNow();
  return {
    fetchedAt: Date.now(), offline: false, note: "", dryRun: true, repo: "demo/village",
    login: "keeper_demo",
    taverns: [
      { login: "bob", name: "Bob's Brew Haven", era: "capital", wealth: 9_400_000, mood: 88, staff: { barkeep: 40, cook: 12 }, decor: { tapestry: true }, lastSeen: Date.now() - 3_600_000, rank: 0, tipAmount: 0, you: false },
      { login: "mallory", name: "The Ruby Tankard", era: "port", wealth: 410_000, mood: 72, staff: { barkeep: 20 }, decor: {}, lastSeen: Date.now() - 7_200_000, rank: 0, tipAmount: 0, you: false },
      { login: "keeper_demo", name: "The Gilded Flagon", era: demoState.era, wealth: Math.round(demoState.coins), mood: Math.round(effMood(demoState)), staff: { barkeep: 4 }, decor: {}, lastSeen: Date.now(), rank: 0, tipAmount: 0, you: true },
    ],
    festival: {
      weekStart: K.week0Ms + wk * K.weekMs,
      // A young village's weekly goal: readable numbers, not the engine's
      // compounding target (astronomic by the current week).
      target: 91_485,
      total: 56_725,
      me: Math.round(demoState.counts.festivals),
    },
    pending: demoState.village.queue.length,
  };
}
function festivalWeekNow(): number {
  return Math.max(0, Math.round((Date.now() - K.week0Ms) / K.weekMs));
}
function effMood(s: GameState): number {
  return Math.min(100, Math.max(0, s.mood));
}

async function demoCall(path: string, body?: unknown): Promise<unknown> {
  const now = Date.now();
  const b = (body ?? {}) as { action?: { type: string; [k: string]: unknown }; repo?: string; tavernName?: string };
  if (path === "/state") {
    const r = tickState(demoState, now, { online: true });
    demoState = r.state;
    return { state: demoState, now, welcome: null, village: demoVillage() };
  }
  if (path === "/action") {
    const a = b.action!;
    if (a.type === "welcomeAck") return { state: demoState, result: { ok: true } };
    const r = applyAction(demoState, now, a as never);
    demoState = r.state;
    if (a.type === "sendTip" && demoState.village.queue.length) {
      // pretend the road was quick in the demo
      demoState = { ...demoState, village: { ...demoState.village, queue: [] } };
    }
    return { state: demoState, result: r.result };
  }
  if (path === "/village") return demoVillage();
  if (path === "/settings") {
    const r = applyAction(demoState, now, { type: "setSettings", repo: b.repo, tavernName: b.tavernName });
    demoState = r.state;
    return { ok: r.result.ok, settings: demoState.settings };
  }
  if (path === "/wipe") {
    demoState = { ...createState(now), settings: demoState.settings };
    return { ok: true };
  }
  return {};
}

// -------------------------------------------------------------- layout -----

const el = (tag: string, cls?: string, parent?: HTMLElement): HTMLElement => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  (parent ?? root).appendChild(node);
  return node;
};

const shell = el("div", "gf-root");
const sign = el("div", "gf-sign", shell);
const statsBox = el("div", "gf-stats", shell);
const eventBox = el("div", "gf-events", shell);
const hero = el("div", "gf-hero", shell);
const canvas = el("canvas", "gf-scene", hero) as HTMLCanvasElement;
el("i", "gf-crest", hero);
el("i", "gf-candle gf-candle-l", hero);
el("i", "gf-candle gf-candle-r", hero);
for (const c of ["tl", "tr", "bl", "br"]) el("i", `gf-lion gf-lion-${c}`, hero);
const tabsBox = el("div", "gf-tabs", shell);
const contentBox = el("div", "gf-body", shell);
for (const c of ["tl", "tr", "bl", "br"]) el("i", `gf-filigree gf-filigree-${c}`, contentBox);
el("i", "gf-barrel gf-barrel-l", shell);
el("i", "gf-barrel gf-barrel-r", shell);
const modalBox = el("div", "gf-modal", shell);
modalBox.style.display = "none";
const toastBox = el("div", "gf-toast", shell);
toastBox.style.display = "none";
// Phone bottom furniture: bunting over the festival road, lanterns at the ends.
el("i", "gf-bunting", shell);
el("i", "gf-lantern gf-lantern-l", shell);
el("i", "gf-lantern gf-lantern-r", shell);

let toastTimer = 0;
function toast(msg: string): void {
  toastBox.textContent = msg;
  toastBox.style.display = "block";
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toastBox.style.display = "none"; }, 2600);
}

async function doAction(action: Record<string, unknown>): Promise<{ ok: boolean; msg?: string; [k: string]: unknown }> {
  const r = await call<{ state: GameState; result: { ok: boolean; msg?: string } }>("/action", { action });
  app.state = r.state;
  app.now = Date.now();
  if (r.result.msg) toast(r.result.msg);
  renderTab();
  renderStats();
  return r.result;
}

async function refresh(first = false): Promise<void> {
  const r = await call<{ state: GameState; now: number; welcome: { at: number; secs: number; coins: number; note?: string } | null; village: VillageView }>("/state");
  app.state = r.state;
  app.now = r.now;
  app.village = r.village;
  renderStats();
  renderEvent();
  renderTabIfChanged();
  if (first && r.welcome && (r.welcome.coins > 0 || r.welcome.note)) showWelcome(r.welcome);
}

function showWelcome(w: { secs: number; coins: number; note?: string }): void {
  modalBox.style.display = "flex";
  modalBox.innerHTML = "";
  const card = el("div", "gf-modal-card", modalBox);
  mountText(card, { text: "## Welcome back, keeper!" });
  const h = Math.floor(w.secs / 3600);
  const m = Math.floor((w.secs % 3600) / 60);
  if (w.coins > 0) {
    mountText(card, {
      text: `Your staff earned **${fmt(w.coins)} coins** over ${h > 0 ? `${h}h ` : ""}${m}m while you were away.`,
    });
  }
  if (w.note) mountText(card, { text: `🕯️ ${w.note}` });
  mountButton(card, {
    label: "Count the coin",
    variant: "default",
    onClick: () => {
      modalBox.style.display = "none";
      void call("/action", { action: { type: "welcomeAck" } });
    },
  });
}

// ----------------------------------------------------------------- loop ----

let lastPoll = 0;
let lastDraw = 0;
let running = false;

function loop(ts: number): void {
  if (!running) return;
  if (document.hidden) return;
  if (ts - lastPoll > 1000) {
    lastPoll = ts;
    void refresh().catch(() => { /* service asleep; retry next beat */ });
  }
  if (ts - lastDraw > 33) {
    lastDraw = ts;
    drawScene();
  }
  requestAnimationFrame(loop);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    void refresh().catch(() => undefined);
    requestAnimationFrame(loop);
  }
});

// ------------------------------------------------------------ renderers ----

function renderStats(): void {
  statsBox.innerHTML = "";
  const s = app.state;
  sign.textContent = s.settings.tavernName || "The Gilded Flagon";
  const era = ERAS.find((e) => e.id === s.era) ?? ERAS[0]!;
  stat(fmt(s.coins), `${fmt(totalCps(s, app.now))}/s · ${era.name}`, "icon.coin3");
  stat(`${Math.round(effMood(s))}%`, `${patrons(s)} patrons`, "icon.heart");
  stat(`${s.gems}`, "gems", "icon.gem");
  stat(fmt(s.renown), `renown · ch. ${s.chapters + 1}`, "icon.crown");
  // The shop tab glows its dot only when the dot state changes.
  if (shopAffordable(s) !== app.shopDot) renderTabs();
}

function stat(v: string, k: string, icon: string): void {
  const box = el("div", "gf-stat", statsBox);
  const line = el("div", "gf-stat-line", box);
  paintSprite(el("i", "gf-ico", line), icon, 1);
  el("div", "gf-stat-v", line).textContent = v;
  const label = el("div", "gf-stat-k", box);
  label.textContent = k;
  // Phone plaques truncate the label; the title carries the full text.
  label.title = `${v} — ${k}`;
  if (k.includes("ch. ")) box.classList.add("gf-stat-lv");
}

function renderEvent(): void {
  eventBox.innerHTML = "";
  const s = app.state;
  const live = s.buffs.filter((b) => b.until > app.now);
  if (live.length > 0) {
    const b = live[0]!;
    const mins = Math.max(0, Math.ceil((b.until - app.now) / 60000));
    const row = el("div", "gf-row", eventBox);
    const main = el("div", "gf-row-main", row);
    el("div", "gf-row-title", main).textContent = b.label;
    el("div", "gf-row-desc", main).textContent =
      b.kind === "mult" ? `×${b.value} income · ${mins}m left` : `+${b.value} mood · ${mins}m left`;
  }
  if (s.flagon.active) {
    const row = el("div", "gf-row", eventBox);
    const main = el("div", "gf-row-main", row);
    el("div", "gf-row-title", main).textContent = "The Golden Flagon drifts by!";
    el("div", "gf-row-desc", main).textContent = "Tap it in the scene, keeper.";
  }
  if (s.pendingEvent) {
    const ev = EVENTS.find((e) => e.id === s.pendingEvent!.id);
    if (ev && ev.kind === "choice" && ev.choices) {
      mountBanner(eventBox, {
        tone: "warning",
        title: ev.name,
        body: ev.text,
        action: {
          label: ev.choices![0]!.label,
          onClick: () => void doAction({ type: "resolveEvent", choice: ev.choices![0]!.id }),
        },
      });
      const side = ev.choices.slice(1);
      for (const c of side) {
        mountButton(eventBox, {
          label: c.label,
          variant: "secondary",
          onClick: () => void doAction({ type: "resolveEvent", choice: c.id }),
        });
      }
    } else if (ev) {
      mountBanner(eventBox, { tone: "info", title: ev.name, body: ev.text });
    }
  }
}

function renderTabs(): void {
  tabsBox.innerHTML = "";
  const dot = shopAffordable(app.state);
  app.shopDot = dot;
  mountTabs(tabsBox, {
    items: [
      { id: "tavern", label: "Tavern" },
      { id: "staff", label: "Staff" },
      { id: "upgrades", label: "Upgrades" },
      { id: "renown", label: dot ? "Renown •" : "Renown" },
      { id: "journal", label: "Journal" },
      { id: "village", label: "Village" },
      { id: "chronicles", label: "Chronicles" },
    ],
    activeId: app.tab,
    onChange: (id) => { app.tab = id; app.prestigeEra = null; renderTabs(); renderTab(); },
  });
  paintTabIcons();
}

/* Tab icons from the kit sheet (mockup: every tab carries its sigil). */
const TAB_ICONS: Record<string, string> = {
  Tavern: "icon.ale", Staff: "icon.heart", Upgrades: "icon.hammer",
  Journal: "icon.scroll", Village: "icon.crown", Chronicles: "icon.banner",
  Renown: "icon.star",
};
function paintTabIcons(): void {
  for (const b of Array.from(tabsBox.querySelectorAll("button"))) {
    if (b.querySelector(".gf-tab-ico")) continue;
    const name = TAB_ICONS[(b.textContent ?? "").trim()];
    if (!name) continue;
    const ico = document.createElement("i");
    ico.className = "gf-tab-ico";
    b.insertBefore(ico, b.firstChild);
    paintSprite(ico, name, 2);
  }
}

// A full rebuild every poll destroys input focus and churns the DOM. Rebuild
// the tab only when what it shows has changed, and never while the player is
// typing in it (deferred to the next beat).
let lastRenderSig = "";
function renderTabIfChanged(): void {
  const s = app.state;
  if (!s) return;
  const v = app.village;
  const sig = app.tab === "village"
    // tipAmount/pending shift with idle coin ticks: key on what the board shows
    ? `v|${v ? `${v.fetchedAt}|${v.offline}|${v.taverns.map((t) => `${t.login}:${t.wealth}:${t.rank}`).join(",")}|${v.festival ? v.festival.total : -1}` : "none"}|${s.village.queue.length}|${JSON.stringify(s.settings)}`
    : `${app.tab}|${JSON.stringify(s)}|${v?.fetchedAt ?? 0}`;
  if (sig === lastRenderSig) return;
  const ae = document.activeElement;
  if (ae && contentBox.contains(ae)
    && (ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement || ae instanceof HTMLSelectElement)) return;
  lastRenderSig = sig;
  renderTab();
}

function renderTab(): void {
  // Clear the sheet but keep the filigree corners (parchment-edge art).
  contentBox.querySelectorAll(":scope > :not(.gf-filigree)").forEach((n) => n.remove());
  if (app.tab === "tavern") renderTavern();
  else if (app.tab === "staff") renderStaff();
  else if (app.tab === "upgrades") renderUpgrades();
  else if (app.tab === "renown") renderRenown();
  else if (app.tab === "journal") renderJournal();
  else if (app.tab === "village") renderVillage();
  else renderChronicles();
  festivalFooter();
}

/** Festival ribbon + village gauge, pinned to the foot of every tab (mockup). */
function festivalFooter(): void {
  const s = app.state;
  const f = app.village?.festival;
  // The village's own goal is authoritative; the engine's weekly target is a
  // fallback only when the village call has not answered.
  const target = f ? f.target : festivalTarget(festivalWeekNow());
  const total = f ? f.total : 0;
  const me = f ? f.me : Math.round(s.counts.festivals);
  const box = el("div", "gf-festival", contentBox);
  el("div", "gf-hint gf-ribbon", box).textContent = "Village Festival";
  // Goals compound weekly, so raw totals run huge; lead with the percent and
  // use the engine's own suffix formatter (same one the coin plaque uses).
  const pct = Math.min(100, Math.round((total / Math.max(1, target)) * 100));
  mountProgress(box, {
    value: pct,
    label: `${pct}% of goal (${fmt(total)} of ${fmt(target)}) — your share ${fmt(me)}`,
  });
}

function row(parent: HTMLElement, title: string, desc: string): { main: HTMLElement; side: HTMLElement } {
  const r = el("div", "gf-row", parent);
  const main = el("div", "gf-row-main", r);
  el("div", "gf-row-title", main).textContent = title;
  el("div", "gf-row-desc", main).textContent = desc;
  const side = el("div", "gf-row-side", r);
  return { main, side };
}

/** "Lv n" pill hung on a row's title; a level of zero adds nothing. */
function lvBadge(main: HTMLElement, text: string): void {
  if (text === "0") return;
  const title = main.querySelector<HTMLElement>(".gf-row-title");
  if (!title) return;
  el("span", "gf-lv", title).textContent = text;
}

/** Paint an element with one manifest sprite, `scale`x nearest-neighbor. */
function paintSprite(node: HTMLElement, name: string, scale: number): void {
  const paint = (): boolean => {
    const a = assets[spriteKey(name)];
    const img = a ? images[a.file] : undefined;
    if (!a || !img || !img.complete || img.naturalWidth === 0) return false;
    node.style.backgroundImage = `url(./assets/${a.file})`;
    node.style.backgroundPosition = `${-a.x * scale}px ${-a.y * scale}px`;
    node.style.backgroundSize = `${img.naturalWidth * scale}px auto`;
    return true;
  };
  if (!paint()) window.setTimeout(paint, 400);
}

/** Portrait ring with the character sprite inside (mockup staff/leaderboard rows). */
function portraitRing(parent: HTMLElement, sprite: string, title: string): HTMLElement {
  const ring = el("span", "gf-portrait", parent);
  ring.title = title;
  paintSprite(el("i", "gf-portrait-face", ring), sprite, 4);
  return ring;
}

const bulkCost = (id: string, owned: number, count: number): number => {
  const def = STAFF.find((d) => d.id === id);
  if (!def) return Infinity;
  let sum = 0;
  for (let i = 0; i < count; i++) sum += staffCost(def, owned + i);
  return sum;
};

function renderTavern(): void {
  const s = app.state;
  const stack = el("div", "gf-stack", contentBox);

  const tap = row(stack, "Wave to the patrons", `+${fmt(tapValue(s, app.now))} per wave from tips`);
  mountButton(tap.side, { label: "Tap the bar!", variant: "default", onClick: () => void tapBar() });

  // Daily return reward
  const dnow = new Date();
  const dayKey = `${dnow.getFullYear()}-${String(dnow.getMonth() + 1).padStart(2, "0")}-${String(dnow.getDate()).padStart(2, "0")}`;
  const claimedToday = s.daily.lastClaimDay === dayKey;
  const nextDay = s.daily.lastClaimDay ? dayDiff(s.daily.lastClaimDay, dayKey) : 99;
  const streak = claimedToday ? s.daily.streak : (nextDay === 1 ? s.daily.streak + 1 : 1);
  const isChest = streak === K.chestDay;
  const dailyDesc = claimedToday
    ? "Come back tomorrow, keeper."
    : isChest
      ? `Day ${streak}: the weekly chest! ${K.chestGems} gems and a sack of coin.`
      : `Day ${streak} of the week: +${K.dailyGemBase + (streak - 1) * K.dailyGemStreakStep} gems.`;
  const daily = row(stack, "The day bell", dailyDesc);
  if (!claimedToday) {
    mountButton(daily.side, { label: isChest ? "Open chest" : "Ring it", variant: "default", onClick: () => void doAction({ type: "claimDaily" }) });
  } else {
    mountBadge(daily.side, { label: "rung", tone: "success" });
  }

  // Prestige: end this chapter and carry its renown into an era of your choosing
  const gain = renownGain(s);
  const prestige = row(stack, "Begin a New Chapter",
    `Trade this chapter's coin for +${gain} renown (this chapter earned ${fmt(s.chapterLifetime)}). Renown buys permanent relics and new eras.`);
  if (gain <= 0) {
    el("div", "gf-muted", prestige.side).textContent = "not yet";
  } else if (!prestigeReady(s)) {
    el("div", "gf-muted", prestige.side).textContent =
      `+${prestigeGate(s)} renown needed · this chapter brings +${gain}`;
  } else {
    // Era picker: every era within reach of renown + this chapter's gain.
    const pick = el("div", "gf-era-pick", stack);
    for (const e of ERAS) {
      if (e.id === s.era) continue;
      const open = eraEligible(s, e, gain);
      mountButton(pick, {
        label: open ? `${e.name} · ♛ ${fmt(e.renown)}` : `🔒 ${e.name} — needs ♛ ${fmt(e.renown)}`,
        variant: app.prestigeEra === e.id ? "default" : "outline",
        disabled: !open,
        onClick: () => {
          app.prestigeEra = e.id;
          renderTab();
          toast("Choose your next era, then tap Confirm to end the chapter.");
        },
      });
    }
    if (app.prestigeEra) {
      mountButton(prestige.side, {
        label: "Confirm!", variant: "default",
        onClick: () => {
          const era = app.prestigeEra;
          app.prestigeEra = null;
          void doAction({ type: "prestige", era });
        },
      });
    }
  }

  // Gem market
  mountSeparatorHere(stack, "Gem market");
  for (const g of GEM_ITEMS) {
    const owned = g.kind === "decor" && s.decor[g.id];
    const gr = row(stack, g.name + (owned ? " · in the tavern" : ""), g.desc);
    el("i", "gf-gem", gr.side).title = "Gems";
    if (owned) mountBadge(gr.side, { label: "placed", tone: "success" });
    else mountButton(gr.side, {
      label: `${g.gem} gems`, variant: "outline",
      disabled: s.gems < g.gem,
      onClick: () => void doAction({ type: "buyGem", id: g.id }),
    });
  }
}

function mountSeparatorHere(parent: HTMLElement, label: string, cls = "gf-hint"): void {
  const d = el("div", cls, parent);
  d.textContent = label;
}

function dayDiff(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

async function tapBar(): Promise<void> {
  const r = await call<{ state: GameState; result: { ok: boolean; coins?: number } }>("/action", { action: { type: "tap" } });
  app.state = r.state;
  const rect = canvas.getBoundingClientRect();
  pushFloat(`+${fmt(r.result.coins ?? 1)}`, rect.width * (0.3 + Math.random() * 0.4), rect.height * 0.55);
  renderTab();
  renderStats();
}

function renderStaff(): void {
  const s = app.state;
  const stack = el("div", "gf-stack", contentBox);
  STAFF.forEach((f, i) => {
    const owned = s.staff[f.id] ?? 0;
    const prev = i === 0 ? 1 : (s.staff[STAFF[i - 1]!.id] ?? 0);
    if (owned === 0 && prev === 0) {
      const r = row(stack, "???", "Hire someone above to fill the tavern.");
      mountBadge(r.side, { label: "locked", tone: "neutral" });
      return;
    }
    const r = row(stack, f.name, `${f.desc} · ${fmt(f.cps)}/s each`);
    const SPRITE_ID: Record<string, string> = { chef: "master-chef", stable: "stable-hand" };
    const ring = portraitRing(r.main.parentElement!, `staff_${SPRITE_ID[f.id] ?? f.id}`, f.name);
    r.main.parentElement!.insertBefore(ring, r.main);
    if (owned > 0) lvBadge(r.main, `Lv ${owned}`);
    const coin = el("img", "gf-coin") as HTMLImageElement;
    coin.src = "./assets/ui2/coin-stack.png";
    coin.alt = "";
    coin.title = "Costs gold";
    r.side.insertBefore(coin, r.side.firstChild);
    const cost1 = staffCost(f, owned);
    const cost10 = bulkCost(f.id, owned, 10);
    mountButton(r.side, {
      label: `Hire ${fmt(cost1)}`, variant: "default",
      disabled: s.coins < cost1,
      onClick: () => void doAction({ type: "hire", id: f.id, count: 1 }),
    });
    mountButton(r.side, {
      label: `×10 ${fmt(cost10)}`, variant: "outline",
      disabled: s.coins < cost10,
      onClick: () => void doAction({ type: "hire", id: f.id, count: 10 }),
    });
  });
}

function renderUpgrades(): void {
  const s = app.state;
  const stack = el("div", "gf-stack", contentBox);
  for (const u of UPGRADES) {
    const lvl = s.upgrades[u.id] ?? 0;
    const cost = upgradeCost(u, lvl);
    const r = row(stack, u.name, upgradeBlurb(u.id, u.desc));
    if (lvl > 0) lvBadge(r.main, `Lv ${lvl}/${u.max}`);
    if (lvl >= u.max) mountBadge(r.side, { label: "mastered", tone: "info" });
    else mountButton(r.side, {
      label: fmt(cost), variant: s.coins >= cost ? "default" : "outline",
      disabled: s.coins < cost,
      onClick: () => void doAction({ type: "buyUpgrade", id: u.id }),
    });
  }
}

function upgradeBlurb(id: string, desc: string): string {
  const extras: Record<string, string> = {
    hearth: " ×2 income per level.",
    tables: " ×2 income and +1 patron per level.",
    kegs: " ×2 income per level.",
    sign: " ×2 income and +1 tap tip per level.",
    kitchen: " ×2 income per level.",
    bardcircle: " ×2 income per level.",
    guestrooms: " ×2 income and +1h offline cap per level.",
    cellar: " ×2 income per level.",
    stash: " ×2 income per level.",
    decor: " ×2 income and +mood per level.",
  };
  return desc + (extras[id] ?? " ×2 income per level.");
}

// --- Renown shop: relics and Legacies, ledger-style rows -------------------

const RELIC_ICONS: Record<string, string> = {
  abacus: "🧮", ledger: "📜", whisperer: "🍺", prospector: "💎", crier: "📯", legacies: "👑",
};

function relicRow(parent: HTMLElement, s: GameState, def: (typeof RELICS)[number], spend: number): void {
  const lvl = relicLevel(s, def);
  const r = el("div", "gf-row", parent);
  el("div", "gf-relic-icon", r).textContent = RELIC_ICONS[def.id] ?? "⚱️";
  const main = el("div", "gf-row-main", r);
  const title = el("div", "gf-row-title", main);
  title.textContent = `${def.name} `;
  el("span", "gf-row-lvl", title).textContent =
    def.max === Infinity ? `Lv ${lvl}` : `Lv ${lvl}/${def.max}`;
  el("div", "gf-row-desc gf-flavor", main).textContent = def.desc;
  const side = el("div", "gf-row-side", r);
  if (lvl >= def.max) {
    mountBadge(side, { label: "mastered", tone: "info" });
    return;
  }
  const cost = relicCost(def, lvl);
  el("div", "gf-shop-cost", side).textContent = `♛ ${fmt(cost)}`;
  mountButton(side, {
    label: "Buy", variant: spend >= cost ? "default" : "outline",
    disabled: spend < cost,
    onClick: () => void doAction({ type: "buyRelic", id: def.id }),
  });
}

function renderRenown(): void {
  const s = app.state;
  const stack = el("div", "gf-stack", contentBox);
  const spend = s.renown - s.renownSpent;
  row(stack, `♛ ${fmt(spend)} renown to spend`, s.renownSpent > 0
    ? `${fmt(s.renown)} earned across all chapters · ${fmt(s.renownSpent)} already spent.`
    : "Renown is earned by beginning new chapters. It is spent here and keeps its worth forever.");
  const legacies = RELICS.find((r) => r.id === "legacies");
  if (legacies) relicRow(stack, s, legacies, spend);
  mountSeparatorHere(stack, "Relics");
  for (const def of RELICS) if (def.id !== "legacies") relicRow(stack, s, def, spend);
}

function renderJournal(): void {
  const s = app.state;
  const defs = journalDefs();
  const stack = el("div", "gf-stack", contentBox);
  mountSeparatorHere(stack, "Quests");
  for (const q of defs.quests) {
    const done = !!s.doneQuests[q.id];
    const r = row(stack, (done ? "✓ " : "") + q.name, q.desc);
    mountBadge(r.side, { label: done ? `${q.gem} gems` : `${q.gem} gems`, tone: done ? "success" : "neutral" });
  }
  mountSeparatorHere(stack, "Achievements");
  const doneCount = defs.achievements.filter((a) => s.doneAch[a.id]).length;
  el("div", "gf-muted", stack).textContent = `${doneCount} of ${defs.achievements.length} earned`;
  for (const a of defs.achievements) {
    const done = !!s.doneAch[a.id];
    const r = row(stack, (done ? "✓ " : "") + a.name, done ? a.desc : "???");
    mountBadge(r.side, { label: `${a.gem}`, tone: done ? "success" : "neutral" });
  }
}

function renderVillage(): void {
  const s = app.state;
  const v = app.village;
  const stack = el("div", "gf-stack", contentBox);
  if (!v) {
    mountEmpty(stack, { title: "The road is quiet", body: "The village board loads on the next beat." });
    return;
  }
  if (s.village.queue.length > 0) {
    mountBanner(stack, { tone: "info", title: `${s.village.queue.length} packet${s.village.queue.length > 1 ? "s" : ""} waiting for the road`, body: "Tips, ales and festival coin are packed. They go out the moment the road opens — the tavern keeps earning meanwhile." });
  }
  if (v.offline && v.fetchedAt === 0) {
    mountEmpty(stack, { title: "The village is offline", body: "Everything here works without the road: your tavern, coin and chronicles are local. The village board appears when a connection is there." });
  }

  if (v.festival) {
    // Ribbon + gauge render on every tab's foot (festivalFooter); here the
    // village keeps the coin-giving row.
    const r = row(stack, "Add coin to the goal", "Everyone is rewarded when the village reaches the target.");
    let amount = Math.max(100, Math.round(s.coins * 0.05));
    mountTextField(r.side, {
      label: "Coin", value: String(amount), placeholder: "amount",
      onChange: (val) => { amount = Number(val) || 0; },
    });
    mountButton(r.side, { label: "Give", variant: "default", onClick: () => void doAction({ type: "contributeFestival", coins: amount }) });
  }

  mountSeparatorHere(stack, "Leaderboard");
  if (v.taverns.length === 0 && !v.offline) {
    el("div", "gf-muted", stack).textContent = "No taverns on the board yet.";
  }
  for (const t of v.taverns) {
    const era = ERAS.find((e) => e.id === t.era)?.name ?? t.era;
    const r = row(stack, `#${t.rank} ${t.name}${t.you ? " (you)" : ""}`, `${era} · ${fmt(t.wealth)} coins · mood ${Math.round(t.mood)}% · seen ${ago(t.lastSeen)}`);
    let seed = 0;
    for (const ch of t.login) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const ring = portraitRing(r.main.parentElement!, `patron.${PATRON_KINDS[seed % PATRON_KINDS.length]}`, t.name);
    r.main.parentElement!.insertBefore(ring, r.main);
    if (!t.you) {
      mountButton(r.side, { label: "Visit", variant: "outline", onClick: () => void visitCard(t) });
      mountButton(r.side, { label: `Tip ${fmt(t.tipAmount)}`, variant: "outline", disabled: s.coins < t.tipAmount, onClick: () => void doAction({ type: "sendTip", login: t.login }).then((res) => { if (res.ok) toast("Tip packed for the road."); }) });
      mountButton(r.side, { label: "Send an ale", variant: "outline", onClick: () => void doAction({ type: "sendAle", login: t.login }).then((res) => { if (res.ok) toast("Ale packed for the road."); }) });
    }
  }

  mountSeparatorHere(stack, "Settings");
  let name = s.settings.tavernName;
  let repo = s.settings.repo;
  mountTextField(stack, { label: "Tavern name", value: name, onChange: (val) => { name = val; } });
  mountTextField(stack, { label: "Village repo (GitHub owner/name)", value: repo, mono: true, onChange: (val) => { repo = val; } });
  mountButton(stack, {
    label: "Save settings", variant: "default",
    onClick: () => void call("/settings", { tavernName: name, repo }).then(() => { toast("Settings saved."); void refresh(); }),
  });

  mountSeparatorHere(stack, "The last page");
  mountButton(stack, {
    label: "New Tavern", variant: "destructive",
    onClick: () => confirmWipe(),
  });
  el("div", "gf-muted", stack).textContent =
    "Burns the ledger and starts the tavern from nothing. Your tavern name and village login survive.";
}

function confirmWipe(): void {
  const s = app.state;
  const era = ERAS.find((e) => e.id === s.era) ?? ERAS[0]!;
  modalBox.style.display = "flex";
  modalBox.innerHTML = "";
  const card = el("div", "gf-modal-card", modalBox);
  mountText(card, {
    text: "## Burn the ledger?\n\n"
      + `A new tavern opens its doors at zero. You will lose:\n\n`
      + `- **${fmt(s.coins)} coins** and chapter ${s.chapters + 1}\n`
      + `- **♛ ${fmt(s.renown)} renown** and every relic level\n`
      + `- the **${era.name}**, all staff and all upgrades\n\n`
      + `Your tavern name and village login stay. This cannot be undone.`,
  });
  mountButton(card, {
    label: "Begin anew", variant: "destructive",
    onClick: () => {
      modalBox.style.display = "none";
      void call("/wipe")
        .then(() => { toast("A fresh ledger lies on the bar."); return refresh(true); })
        .catch(() => toast("The ink refused. Nothing was burned."));
    },
  });
  mountButton(card, {
    label: "Keep the ledger", variant: "secondary",
    onClick: () => { modalBox.style.display = "none"; },
  });
}

function visitCard(t: VillageView["taverns"][number]): void {
  contentBox.innerHTML = "";
  const stack = el("div", "gf-stack", contentBox);
  const era = ERAS.find((e) => e.id === t.era) ?? ERAS[0]!;
  // Peer names and staff ids are untrusted: plain text mounts, never Markdown.
  el("div", "gf-row-title", stack).textContent = `Visiting ${t.name}`;
  el("div", "gf-row-desc", stack).textContent = `An era of ${era.name.toLowerCase()}. Mood ${Math.round(t.mood)}%, wealth ${fmt(t.wealth)}.`;
  const staffNames = Object.entries(t.staff).map(([id, n]) => {
    const def = STAFF.find((x) => x.id === id);
    return `${n}× ${def?.name ?? id}`;
  });
  if (staffNames.length > 0) el("div", "gf-muted", stack).textContent = `Behind the bar: ${staffNames.join(", ")}.`;
  const decor = Object.keys(t.decor ?? {}).filter((k) => t.decor[k]);
  if (decor.length > 0) el("div", "gf-muted", stack).textContent = `You admire the ${decor.join(", ")}.`;
  mountText(stack, { text: "_You leave with a dry throat and a warm heart._" });
  mountButton(stack, { label: "Back to the village", variant: "default", onClick: () => { void doAction({ type: "visit", login: t.login }); app.tab = "village"; renderTabs(); renderTab(); } });
}

function renderChronicles(): void {
  const s = app.state;
  const stack = el("div", "gf-stack", contentBox);
  if (s.journal.length === 0) {
    mountEmpty(stack, { title: "The chronicles are blank", body: "Hire your first hand, weather an event, open a new chapter — the book will fill." });
    return;
  }
  for (const j of s.journal) {
    const r = row(stack, j.text, new Date(j.t).toLocaleString());
    const tone = j.kind === "gem" ? "success" : j.kind === "chapter" ? "info" : "neutral";
    mountBadge(r.side, { label: j.kind, tone });
  }
}

function ago(ts: number): string {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 90) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// ---------------------------------------------------------------- canvas ---

interface Float { text: string; x: number; y: number; born: number }
const floats: Float[] = [];
function pushFloat(text: string, x: number, y: number): void {
  floats.push({ text, x, y, born: performance.now() });
  if (floats.length > 24) floats.shift();
}

interface SheetAsset { name: string; file: string; x: number; y: number; w: number; h: number; frames: number; frameW: number; frameH: number; fps: number; anchor: [number, number] }
let assets: Record<string, SheetAsset> = {};
const images: Record<string, HTMLImageElement> = {};
let flagonPos = -40;
let lastFrameTs = 0;
let insetTop = 0;
let insetBottom = 0;

async function loadAssets(): Promise<void> {
  try {
    const res = await fetch("./assets/asset-manifest.json");
    if (!res.ok) return;
    const doc = await res.json() as { format: number; assets: SheetAsset[] };
    if (doc.format !== 1) return;
    for (const a of doc.assets) {
      assets[a.name] = a;
      if (!images[a.file]) {
        const img = new Image();
        img.src = `./assets/${a.file}`;
        images[a.file] = img;
      }
    }
  } catch { /* procedural placeholders only */ }
}

// Worker B's kit names sprites with dotted namespaces; map the scene's names.
function spriteKey(name: string): string {
  if (name.startsWith("staff_")) {
    const id = name.slice(6);
    if (id === "masterchef") return "staff.master-chef";
    if (id === "stablehand") return "staff.stable-hand";
    return `staff.${id}`;
  }
  const ALIAS: Record<string, string> = {
    bar: "ui.bar-wood",
    hearth: "dec.fireplace",
    sign: "dec.sign",
    tapestry: "dec.tapestry",
    flagon: "golden.flagon",
    table: "dec.barrel",
    patron: "patron.peasant",
    guestroom: "facade.stage2",
    fountain: "dec.fern",
    statue: "dec.lantern",
  };
  return ALIAS[name] ?? name;
}

/** 9-slice draw: corners stay square, edges stretch, center fills. s = corner slice. */
function drawNineSlice(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, s: number): void {
  const sw = img.naturalWidth, sh = img.naturalHeight;
  const cs = Math.max(1, Math.min(s, Math.floor(sw / 2), Math.floor(sh / 2)));
  const sx = [0, cs, sw - cs], sy = [0, cs, sh - cs];
  const sm = [cs, sw - cs * 2, cs], sn = [cs, sh - cs * 2, cs];
  const dmw = [cs, w - cs * 2, cs], dmh = [cs, h - cs * 2, cs];
  for (let r = 0; r < 3; r++) {
    const shr = sn[r]!, dhr = dmh[r]!;
    if (shr <= 0 || dhr <= 0) continue;
    for (let c = 0; c < 3; c++) {
      const swc = sm[c]!, dwc = dmw[c]!;
      if (swc <= 0 || dwc <= 0) continue;
      ctx.drawImage(img, sx[c]!, sy[r]!, swc, shr, x + (c === 0 ? 0 : c === 1 ? cs : w - cs), y + (r === 0 ? 0 : r === 1 ? cs : h - cs), dwc, dhr);
    }
  }
}

function drawSprite(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, scale: number, t: number, flip = false): void {
  const a = assets[spriteKey(name)];
  const img = a ? images[a.file] : undefined;
  if (!a || !img || !img.complete || img.naturalWidth === 0) {
    // procedural placeholder: hashed color box + label
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    const w = (a?.w ?? 16) * scale, h = (a?.h ?? 16) * scale;
    ctx.fillStyle = `hsl(${hue} 45% 45%)`;
    ctx.fillRect(x - w / 2, y - h, w, h);
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.font = `${Math.max(7, Math.round(7 * scale))}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText(name, x, y - h / 2);
    return;
  }
  const frame = a.fps > 0 && a.frames > 1 ? Math.floor((t / 1000) * a.fps) % a.frames : 0;
  const sx = a.x + frame * a.frameW;
  ctx.save();
  ctx.translate(x, y);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(img, sx, a.y, a.frameW, a.frameH, -(a.w / 2) * scale, -a.h * scale, a.w * scale, a.h * scale);
  ctx.restore();
}

const PATRON_KINDS = ["peasant", "dwarf", "elf", "merchant", "noble", "guard", "monk", "wizard"];
const ERA_BG: Record<string, string> = {
  crossroads: "bg.era.crossroads",
  market: "bg.era.market-town",
  capital: "bg.era.royal-capital",
  port: "bg.era.port-city",
  mountain: "bg.era.mountain-pass",
  elven: "bg.era.elven-wood",
  dragon: "bg.era.dragon-roost",
};

function drawScene(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(1, Math.round(rect.width)), H = Math.max(1, Math.round(rect.height));
  if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
    canvas.width = W * dpr;
    canvas.height = H * dpr;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;

  const s = app.state;
  const era = ERAS.find((e) => e.id === s.era) ?? ERAS[0]!;
  const t = performance.now();

  const bgDef = assets[ERA_BG[era.id] ?? ""];
  const bgImg = bgDef ? images[bgDef.file] : undefined;
  if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
    ctx.drawImage(bgImg, 0, 0, W, H);
  } else {
    ctx.fillStyle = era.palette.sky;
    ctx.fillRect(0, 0, W, H * 0.28);
    ctx.fillStyle = era.palette.wall;
    ctx.fillRect(0, H * 0.28, W, H * 0.42);
    ctx.fillStyle = era.palette.floor;
    ctx.fillRect(0, H * 0.70, W, H * 0.30);
    ctx.fillStyle = era.palette.trim;
    ctx.fillRect(0, H * 0.28, W, 3);
    for (let x = 8; x < W; x += 46) ctx.fillRect(x, H * 0.70, 2, H * 0.30);
  }

  const scale = Math.max(2, Math.min(5, Math.floor(W / 160)));
  // hearth
  const hearthOn = (s.upgrades.hearth ?? 0) > 0;
  if (hearthOn) {
    const fx = W * 0.12;
    ctx.fillStyle = `rgba(255,${150 + Math.floor(60 * Math.abs(Math.sin(t / 200)))},60,.5)`;
    ctx.fillRect(fx - 10 * scale, H * 0.60 - 10 * scale, 20 * scale, 10 * scale);
    drawSprite(ctx, "hearth", fx, H * 0.66, scale, t);
  }
  if ((s.upgrades.sign ?? 0) > 0) drawSprite(ctx, "sign", W * 0.88, H * 0.34, scale, t);
  if ((s.upgrades.guestrooms ?? 0) > 0) drawSprite(ctx, "guestroom", W * 0.72, H * 0.30, scale, t);
  if (s.decor.tapestry) drawSprite(ctx, "tapestry", W * 0.32, H * 0.42, scale, t);
  if (s.decor.fountain) drawSprite(ctx, "fountain", W * 0.58, H * 0.88, scale, t);
  if (s.decor.statue) drawSprite(ctx, "statue", W * 0.94, H * 0.86, scale, t);

  // bar + staff
  // Facade grows with chapters (prestige visual): facade.stage1..5, sized to ~55% of scene height
  const facadeKey = `facade.stage${Math.min(5, 1 + (app.state?.chapters ?? 0))}`;
  const facadeScale = Math.max(1, (H * 0.55) / 96);
  drawSprite(ctx, facadeKey, W * 0.5, H * 0.68, facadeScale, t);
  // Bar counter: flat wood slab + highlight + dark outline, drawn only once
  // there is a crew behind it - an empty counter reads as a broken brown strip.
  // Theme rule: framed art is never stretched and fills are flat.
  const staffShown = STAFF.filter((f) => (s.staff[f.id] ?? 0) > 0).slice(0, 6);
  if (staffShown.length > 0) {
    const barW = W * 0.62, barH = 26 * scale * 0.5;
    const barX = W * 0.5 - barW / 2, barY = H - barH - 2;
    ctx.fillStyle = "#5c3a1e";
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = "#8a5a2f";
    ctx.fillRect(barX, barY + 2, barW, Math.max(2, Math.round(barH * 0.14)));
    ctx.strokeStyle = "#2e1a0f";
    ctx.lineWidth = 2;
    ctx.strokeRect(barX + 1, barY + 1, barW - 2, barH - 2);
    staffShown.forEach((f, i) => {
      const x = W * (0.2 + i * 0.12);
      drawSprite(ctx, `staff_${f.id}`, x, barY - 2, scale, t + i * 400, i % 2 === 1);
    });
  }

  // patrons at tables
  const tables = s.upgrades.tables ?? 0;
  const seated = Math.min(2 + tables * 2, patrons(s));
  for (let i = 0; i < Math.min(seated, 10); i++) {
    const x = W * (0.15 + (i % 5) * 0.17);
    const y = H * (i < 5 ? 0.94 : 1.10);
    if (y > 1) continue;
    drawSprite(ctx, "table", x, y, scale, t);
    drawSprite(ctx, `patron.${PATRON_KINDS[i % PATRON_KINDS.length]}`, x + 4, y - 2, scale, t + i * 700);
  }

  // golden flagon drifts across the top (distance per elapsed time, not per frame)
  if (s.flagon.active) {
    const frameTs = performance.now();
    const fdt = Math.min(100, lastFrameTs ? frameTs - lastFrameTs : 16.7);
    lastFrameTs = frameTs;
    flagonPos += fdt * 0.084;
    if (flagonPos > W + 40) flagonPos = -40;
    const fyRaw = H * 0.18 + Math.sin(t / 400) * 6;
    const fy = Math.min(Math.max(fyRaw, 12 + insetTop), H - 12 - insetBottom);
    ctx.fillStyle = "rgba(255,215,90,.35)";
    ctx.beginPath();
    ctx.arc(flagonPos, fy, 16 * scale * 0.6, 0, Math.PI * 2);
    ctx.fill();
    drawSprite(ctx, "flagon", flagonPos, fy + 10, scale, t);
  } else {
    flagonPos = -40;
    lastFrameTs = 0;
  }

  // floating coin text
  ctx.textAlign = "center";
  ctx.font = `bold ${Math.round(12 * Math.min(2, scale / 2 + 1))}px monospace`;
  const now = performance.now();
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i]!;
    const age = (now - f.born) / 1200;
    if (age >= 1) { floats.splice(i, 1); continue; }
    ctx.globalAlpha = 1 - age;
    ctx.fillStyle = era.palette.accent;
    ctx.fillText(f.text, f.x, f.y - age * 40);
    ctx.globalAlpha = 1;
  }
}

canvas.addEventListener("pointerdown", (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const s = app.state;
  const scale = Math.max(2, Math.min(5, Math.floor(rect.width / 160)));
  if (s.flagon.active && Math.abs(x - flagonPos) < 24 * scale && y < rect.height * 0.45) {
    void doAction({ type: "tapFlagon" });
    return;
  }
  if (y > rect.height * 0.35) void tapBar();
});

// ------------------------------------------------------------------ boot ---

let ready = false;
function boot(ctx?: Parameters<Parameters<typeof host.onReady>[0]>[0] extends never ? never : any): void {
  if (ready) return;
  ready = true;
  running = true;
  if (ctx) {
    applyHostReady(ctx, document.documentElement);
    const dev = ctx?.device;
    insetTop = dev?.insets?.top ?? 0;
    insetBottom = Math.max(dev?.insets?.bottom ?? 0, dev?.keyboard ?? 0);
    const rootEl = document.querySelector<HTMLElement>(".gf-root");
    if (rootEl) rootEl.style.paddingBottom = `${Math.max(10, insetBottom)}px`;
  }
  renderTabs();
  renderStats();
  void loadAssets();
  void refresh(true).catch(() => {
    if (DEMO) return;
    mountEmpty(contentBox, { title: "The keeper is asleep", body: "The tavern service did not answer. Open the panel again to wake it." });
  });
  requestAnimationFrame(loop);
}
if (DEMO) boot();
host.onReady((ctx) => boot(ctx));
