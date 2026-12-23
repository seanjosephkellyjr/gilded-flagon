// service/main.ts
import http from "node:http";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = new WeakMap;
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== undefined)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1000));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 60000;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 30000;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_IDLE_MS = 10 * 60000;
class ServiceHostError extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
}
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== undefined)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === undefined ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark }),
    providerAccounts: {
      list: () => call("providerAccounts.list", {}).then(({ providers }) => providers),
      activate: (input) => call("providerAccounts.activate", input)
    }
  };
};
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/file-editor.js
var patternExpressions = new Map;
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 60000;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "knowledge",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
  "session-lifecycle",
  "item",
  "resolve",
  "action",
  "service-event",
  "status-control-event",
  "popover-closed",
  "file-open",
  "file-snapshot",
  "file-saved",
  "generate-late",
  "microphone-audio",
  "microphone-ended"
]);
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 60000;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 60000;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var QUOTA_PROVIDER_IDLE_MS = 10 * 60000;
// ../gilded-flagon/node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// data/tavern.ts
var K = {
  costGrowth: 1.18,
  offlineCapHours: 8,
  moodDriftPerHour: 1,
  moodFloor: 50,
  moodMultBase: 0.5,
  tapBase: 1,
  tapCpsShare: 0.05,
  tapCapShare: 0.1,
  eventBountyCapShare: 0.25,
  prestigeGateMinGain: 10,
  prestigeGateShare: 0.5,
  tipRatePerPatron: 0.2,
  tipOfflineShare: 0.5,
  eventMinMin: 20,
  eventMaxMin: 60,
  flagonMinMin: 30,
  flagonMaxMin: 90,
  flagonLifeSec: 90,
  flagonBountySec: 180,
  frenzySec: 300,
  festivalBaseTarget: 1e5,
  festivalGrowth: 1.5,
  week0Ms: 1736121600000,
  weekMs: 7 * 86400000,
  festivalGemReward: 25,
  festivalFrenzySec: 600,
  tipGiveBase: 50,
  tipGiveShare: 0.005,
  tipGiverMood: 2,
  aleFrenzySec: 300,
  dailyGemBase: 2,
  dailyGemStreakStep: 1,
  chestDay: 7,
  chestGems: 25,
  chestCoinSecs: 600,
  villageCacheMs: 15 * 60 * 1000,
  defaultRepo: "seanjosephkellyjr/gilded-flagon",
  summaryV: 1
};
var STAFF = [
  { id: "barkeep", name: "Barkeep", cps: 1, baseCost: 20, desc: "Pours. Nods knowingly." },
  { id: "wench", name: "Serving Wench", cps: 5, baseCost: 100, desc: "Two mugs per hand, a joke for each." },
  { id: "cook", name: "Cook", cps: 25, baseCost: 1100, desc: "The stew has a secret. It is butter." },
  { id: "brewer", name: "Brewer", cps: 120, baseCost: 12000, desc: "Ferments legends." },
  { id: "bard", name: "Bard", cps: 600, baseCost: 130000, desc: "Sings of your ale. Sings of YOUR ale." },
  { id: "stable", name: "Stable Hand", cps: 3000, baseCost: 1400000, desc: "Every destrier gets a bed." },
  { id: "chambermaid", name: "Chambermaid", cps: 15000, baseCost: 20000000, desc: "Turns down 200 rooms before dawn." },
  { id: "jester", name: "Jester", cps: 90000, baseCost: 330000000, desc: "Knock knock. Whose coin is that?" },
  { id: "chef", name: "Master Chef", cps: 550000, baseCost: 5100000000, desc: "A soufflé that defies physics." },
  { id: "alchemist", name: "Alchemist", cps: 3200000, baseCost: 75000000000, desc: "Transmutes hops into gold. Allegedly." }
];
var UPGRADES = [
  { id: "hearth", name: "Hearth", baseCost: 500, growth: 4, max: 10, desc: "+3 Mood per level. A warm room spends freely.", moodPerLevel: 3 },
  { id: "tables", name: "Tables", baseCost: 2500, growth: 4, max: 10, desc: "+1 patron seat per level — more tips.", patronPerLevel: 1 },
  { id: "kegs", name: "Kegs", baseCost: 12000, growth: 4, max: 10, desc: "×2 Brewer income per level. Ale reserves for days.", appliesTo: ["brewer"] },
  { id: "sign", name: "Sign", baseCost: 60000, growth: 4, max: 10, desc: "×2 wave tips per level, +1 flat tip.", tipPerLevel: 1 },
  { id: "kitchen", name: "Kitchen", baseCost: 300000, growth: 4, max: 10, desc: "×2 Cook and Master Chef income per level.", appliesTo: ["cook", "chef"] },
  { id: "bardcircle", name: "Bard's Circle", baseCost: 1500000, growth: 4, max: 10, desc: "×2 Bard income per level, +2 Mood.", moodPerLevel: 2, appliesTo: ["bard"] },
  { id: "guestrooms", name: "Guest Rooms", baseCost: 8000000, growth: 4, max: 8, desc: "+1h offline cap per level.", offlineCapPerLevel: 1 },
  { id: "cellar", name: "Wine Cellar", baseCost: 40000000, growth: 4, max: 10, desc: "×2 Alchemist income per level. The vintage is you.", appliesTo: ["alchemist"] },
  { id: "stash", name: "Secret Stash", baseCost: 200000000, growth: 4, max: 10, desc: "+2% gem find per level.", gemFindPerLevel: 0.02 },
  { id: "decor", name: "Decor", baseCost: 50000, growth: 4, max: 10, desc: "+5 Mood per level.", moodPerLevel: 5 }
];
var ERAS = [
  { id: "crossroads", name: "Crossroads Inn", renown: 0, desc: "A muddy lane, a warm door.", palette: { wall: "#6b4a2f", floor: "#4a3520", trim: "#8a6a3f", sky: "#7a5a38", accent: "#e8c87a" }, bonus: {} },
  { id: "market", name: "Market Town", renown: 50, desc: "Stalls bellow, coins jingle.", palette: { wall: "#7a5533", floor: "#57402a", trim: "#a8823f", sky: "#8a6a45", accent: "#f0d080" }, bonus: { coins: 1000 } },
  { id: "capital", name: "Royal Capital", renown: 250, desc: "The King's own palate, at your bar.", palette: { wall: "#5a4670", floor: "#3e3050", trim: "#b090d0", sky: "#4a3a66", accent: "#ffd970" }, bonus: { staff: { barkeep: 10 } } },
  { id: "port", name: "Port City", renown: 1000, desc: "Salt air, tall ships, deep pockets.", palette: { wall: "#2f5a5a", floor: "#24403f", trim: "#7ab0a0", sky: "#3a6a72", accent: "#ffd07a" }, bonus: { coins: 25000, staff: { barkeep: 5 } } },
  { id: "mountain", name: "Mountain Pass", renown: 4000, desc: "Winds howl. The hearth does not care.", palette: { wall: "#4a4a55", floor: "#33333d", trim: "#8a8a99", sky: "#5a6472", accent: "#a8d8e8" }, bonus: { staff: { wench: 5 } } },
  { id: "elven", name: "Elven Wood", renown: 15000, desc: "Lanterns in the leaves. Wine in leaves.", palette: { wall: "#2f4a35", floor: "#233a28", trim: "#7ac090", sky: "#1f3a2e", accent: "#c8f0a0" }, bonus: { coins: 1e6 } },
  { id: "dragon", name: "Dragon Roost", renown: 60000, desc: "The last tavern at the edge of the sky.", palette: { wall: "#5a2f2f", floor: "#3d2222", trim: "#d08a50", sky: "#42202a", accent: "#ff9a4a" }, bonus: { coins: 1e7, staff: { barkeep: 10 } } }
];
var RELICS = [
  { id: "abacus", name: "Abacus of Ambition", desc: "+10% all income, forever, per level.", baseCost: 2, growth: 1.6, max: 25 },
  { id: "ledger", name: "Offline Ledger", desc: "+4h offline earnings cap per level.", baseCost: 10, growth: 2.5, max: 2 },
  { id: "whisperer", name: "Flagon Whisperer", desc: "Golden Flagon visits 15% sooner per level.", baseCost: 8, growth: 2, max: 5 },
  { id: "prospector", name: "Prospector's Eye", desc: "+5% gem find chance per level.", baseCost: 6, growth: 1.8, max: 10 },
  { id: "crier", name: "Town Crier", desc: "+2 patrons per level.", baseCost: 4, growth: 1.7, max: 10 },
  { id: "legacies", name: "Legacies", desc: "+25% all income, forever, per level.", baseCost: 100, growth: 10, max: Number.POSITIVE_INFINITY }
];
var GEM_ITEMS = [
  { id: "frenzy15", name: "Frenzied Hour (short)", desc: "2× income for 15 minutes.", gem: 5, kind: "boost", boost: "frenzy15" },
  { id: "filltips", name: "Tip Jar Heist", desc: "Instantly fill the tip pool with 10 minutes of tips.", gem: 4, kind: "boost", boost: "fillTips" },
  { id: "perfume", name: "Rosewater Perfume", desc: "+15 Mood at once.", gem: 3, kind: "boost", boost: "mood15" },
  { id: "tapestry", name: "Tapestries", desc: "Hangs glory on the walls. +5 Mood.", gem: 8, kind: "decor", moodBonus: 5 },
  { id: "fountain", name: "Courtyard Fountain", desc: "Trickling water, zen patrons. +5 Mood.", gem: 15, kind: "decor", moodBonus: 5 },
  { id: "statue", name: "Golden Flagon Statue", desc: "It winks at you. +5 Mood.", gem: 40, kind: "decor", moodBonus: 5 }
];
var QUESTS = [
  { id: "q_first_coin", name: "First Coin", desc: "Earn your very first coin.", gem: 1 },
  { id: "q_first_hire", name: "Hired Help", desc: "Hire your first staff member.", gem: 2 },
  { id: "q_tap_10", name: "Jolly Tipster", desc: "Tap the tavern 10 times.", gem: 2 },
  { id: "q_barkeep_5", name: "Full Bar", desc: "Hire 5 Barkeeps.", gem: 3 },
  { id: "q_first_upgrade", name: "Home Improvements", desc: "Buy your first upgrade.", gem: 3 },
  { id: "q_coins_1k", name: "A Thousand Tales", desc: "Earn 1,000 coins.", gem: 3 },
  { id: "q_wench", name: "Two Hands Full", desc: "Hire a Serving Wench.", gem: 3 },
  { id: "q_mood_80", name: "The Coziest Room", desc: "Reach 80% Mood.", gem: 5 },
  { id: "q_tap_100", name: "Finger Workout", desc: "Tap the tavern 100 times.", gem: 5 },
  { id: "q_staff_25", name: "A Full House", desc: "Own 25 staff in total.", gem: 8 },
  { id: "q_coins_100k", name: "Coin of the Realm", desc: "Earn 100,000 coins.", gem: 8 },
  { id: "q_cook", name: "The Smell of Greatness", desc: "Hire a Cook.", gem: 8 },
  { id: "q_event", name: "Something Happens", desc: "Live through a random event.", gem: 5 },
  { id: "q_tip_neighbor", name: "Good Neighbour", desc: "Leave a tip at another tavern.", gem: 5 },
  { id: "q_send_ale", name: "Cheers, Neighbor", desc: "Send an ale to a neighbour.", gem: 5 },
  { id: "q_decor_3", name: "Interior Decorator", desc: "Reach Decor level 3.", gem: 10 },
  { id: "q_coins_10m", name: "The Local Tycoon", desc: "Earn 10 million coins.", gem: 15 },
  { id: "q_brewer", name: "The Brew Master", desc: "Hire a Brewer.", gem: 15 },
  { id: "q_first_prestige", name: "A New Chapter", desc: "Begin your first New Chapter.", gem: 20 },
  { id: "q_renown_10", name: "Name Known in Three Villages", desc: "Reach 10 Renown.", gem: 20 }
];
var ACHIEVEMENTS = [
  { id: "a_first_barkeep", name: "Behind the Bar", desc: "Hire a Barkeep.", gem: 1 },
  { id: "a_first_wench", name: "Two Hands Full", desc: "Hire a Serving Wench.", gem: 1 },
  { id: "a_first_cook", name: "Chef's Kiss", desc: "Hire a Cook.", gem: 2 },
  { id: "a_first_brewer", name: "The Brew Master", desc: "Hire a Brewer.", gem: 2 },
  { id: "a_first_bard", name: "For A Thousand Years", desc: "Hire a Bard.", gem: 3 },
  { id: "a_first_stable", name: "Hooves at the Door", desc: "Hire a Stable Hand.", gem: 3 },
  { id: "a_first_chambermaid", name: "Five-Star Sleep", desc: "Hire a Chambermaid.", gem: 4 },
  { id: "a_first_jester", name: "The King's Favourite", desc: "Hire a Jester.", gem: 5 },
  { id: "a_first_chef", name: "A Full Kitchen", desc: "Hire a Master Chef.", gem: 6 },
  { id: "a_first_alchemist", name: "Liquid Gold", desc: "Hire an Alchemist.", gem: 8 },
  { id: "a_barkeep_25", name: "Barkeep Army", desc: "Own 25 Barkeeps.", gem: 5 },
  { id: "a_wench_25", name: "A Small Horde of Mugs", desc: "Own 25 Serving Wench.", gem: 8 },
  { id: "a_cook_25", name: "The Cooks' Guild", desc: "Own 25 Cooks.", gem: 12 },
  { id: "a_brewer_25", name: "River of Ale", desc: "Own 25 Brewers.", gem: 18 },
  { id: "a_bard_25", name: "The Lute Chorus", desc: "Own 25 Bards.", gem: 25 },
  { id: "a_staff_100", name: "A Small Town", desc: "Own 100 staff in total.", gem: 30 },
  { id: "a_tap_100", name: "Sore Finger", desc: "Tap the tavern 100 times.", gem: 3 },
  { id: "a_tap_1k", name: "Patron Magnet", desc: "Tap the tavern 1,000 times.", gem: 10 },
  { id: "a_tap_10k", name: "Tap Legend", desc: "Tap the tavern 10,000 times.", gem: 40 },
  { id: "a_tap_100k", name: "The Prophecy", desc: "Tap the tavern 100,000 times.", gem: 150 },
  { id: "a_wealth_1k", name: "Comfortable", desc: "Earn 1,000 lifetime coins.", gem: 2 },
  { id: "a_wealth_1m", name: "Well Kept", desc: "Earn 1M lifetime coins.", gem: 10 },
  { id: "a_wealth_1b", name: "The Merchant Prince", desc: "Earn 1B lifetime coins.", gem: 50 },
  { id: "a_wealth_1t", name: "Rolling In It", desc: "Earn 1T lifetime coins.", gem: 200 },
  { id: "a_wealth_1qa", name: "Of All Existence", desc: "Earn 1Qa lifetime coins.", gem: 1000 },
  { id: "a_first_upgrade", name: "Nailed It", desc: "Buy your first upgrade.", gem: 2 },
  { id: "a_upgrade_5", name: "Serial Improver", desc: "Reach level 5 on any upgrade.", gem: 10 },
  { id: "a_upgrade_10", name: "Perfectionist", desc: "Max out any upgrade.", gem: 30 },
  { id: "a_upgrade_all", name: "Every Corner", desc: "Own a level in all ten upgrades.", gem: 60 },
  { id: "a_upgrade_50", name: "The Renovation Saga", desc: "Own 50 upgrade levels in total.", gem: 80 },
  { id: "a_mood_90", name: "Radiant Hearth", desc: "Reach 90% Mood.", gem: 10 },
  { id: "a_mood_100", name: "Peak Cosiness", desc: "Reach 100% Mood.", gem: 25 },
  { id: "a_event_1", name: "A Story For The Bards", desc: "See your first event.", gem: 3 },
  { id: "a_event_10", name: "Eventful", desc: "See 10 events.", gem: 15 },
  { id: "a_event_25", name: "Village Legend", desc: "See 25 events.", gem: 40 },
  { id: "a_flagon_1", name: "Golden Touch", desc: "Tap the Golden Flagon.", gem: 5 },
  { id: "a_flagon_10", name: "Flagon Friend", desc: "Tap the Golden Flagon 10 times.", gem: 20 },
  { id: "a_flagon_50", name: "It Likes You", desc: "Tap the Golden Flagon 50 times.", gem: 80 },
  { id: "a_prestige_1", name: "Chapter Two", desc: "Begin a New Chapter.", gem: 15 },
  { id: "a_prestige_5", name: "Serial Founder", desc: "Begin 5 New Chapters.", gem: 60 },
  { id: "a_prestige_25", name: "The Bookshelf", desc: "Begin 25 New Chapters.", gem: 300 },
  { id: "a_renown_10", name: "Known In Three Villages", desc: "Reach 10 Renown.", gem: 5 },
  { id: "a_renown_50", name: "Name In The Market", desc: "Reach 50 Renown.", gem: 15 },
  { id: "a_renown_250", name: "Courtly", desc: "Reach 250 Renown.", gem: 40 },
  { id: "a_renown_1000", name: "Famous On The Coast", desc: "Reach 1,000 Renown.", gem: 100 },
  { id: "a_renown_4000", name: "Peak Hospitality", desc: "Reach 4,000 Renown.", gem: 250 },
  { id: "a_renown_15000", name: "Older Than Trees", desc: "Reach 15,000 Renown.", gem: 600 },
  { id: "a_renown_60000", name: "Dragon-Approved", desc: "Reach 60,000 Renown.", gem: 1500 },
  { id: "a_era_2", name: "Market Days", desc: "Unlock the Market Town era.", gem: 10 },
  { id: "a_era_4", name: "Salt And Coin", desc: "Unlock the Port City era.", gem: 50 },
  { id: "a_era_7", name: "The Roost", desc: "Unlock the Dragon Roost era.", gem: 1000 },
  { id: "a_village_publish", name: "Open House", desc: "Publish your tavern to the village.", gem: 5 },
  { id: "a_village_tip", name: "Good Neighbour", desc: "Leave a tip at another tavern.", gem: 5 },
  { id: "a_village_ale", name: "Cheers", desc: "Send an ale to a neighbour.", gem: 5 },
  { id: "a_village_gift", name: "Surprise!", desc: "Collect an ale gift.", gem: 5 },
  { id: "a_village_visit", name: "Sightseer", desc: "Visit 5 taverns.", gem: 10 },
  { id: "a_festival_join", name: "One Of Us", desc: "Contribute to a Village Festival.", gem: 10 },
  { id: "a_festival_done", name: "Festival Hero", desc: "See a Village Festival goal met.", gem: 50 },
  { id: "a_streak_3", name: "Three Days Running", desc: "Return-reward streak of 3 days.", gem: 8 },
  { id: "a_streak_7", name: "A Full Week", desc: "Return-reward streak of 7 days.", gem: 25 },
  { id: "a_streak_30", name: "The Regular", desc: "Return-reward streak of 30 days.", gem: 100 },
  { id: "a_gems_10", name: "Pocket Change", desc: "Hold 10 gems.", gem: 1 },
  { id: "a_gems_100", name: "Gem Hoard", desc: "Hold 100 gems.", gem: 20 },
  { id: "a_gems_1000", name: "The Coffers", desc: "Hold 1,000 gems.", gem: 200 },
  { id: "a_decor_buy", name: "Tasteful", desc: "Buy a decoration with gems.", gem: 5 },
  { id: "a_all_staff", name: "The Complete Roster", desc: "Own at least one of every staff type.", gem: 100 }
];
var EVENTS = [
  { id: "festival", name: "Market Festival!", text: "The market square overflows with people. Your casks weep ale.", kind: "auto" },
  {
    id: "rowdy",
    name: "Rowdy Night",
    kind: "choice",
    text: "A band of merry mercenaries has invaded. Their tabs, or your peace?",
    choices: [
      { id: "pour", label: "Pour freely (2× income 30 min, −10 Mood)" },
      { id: "cut", label: "Cut them off (+5 Mood)" }
    ]
  },
  {
    id: "envoy",
    name: "The King's Envoy",
    kind: "choice",
    text: "The King's Envoy demands a toast in the royal name. The purse is heavy; the politics, heavier.",
    choices: [
      { id: "toast", label: "Toast the King (big coin)" },
      { id: "refuse", label: "Politely refuse (+15 Mood)" }
    ]
  },
  {
    id: "rats",
    name: "Rat Proliferation",
    kind: "choice",
    text: "The rats have formed a union. Hire rat-catchers?",
    choices: [
      { id: "pay_small", label: "Pay the cheap crew (coin; risk −20 Mood)" },
      { id: "pay_big", label: "Pay the guild (more coin, +5 Mood)" }
    ]
  },
  { id: "minstrel", name: "Wandering Minstrel", text: "A minstrel sings of your ale until dawn. Everyone is delighted, including the minstrel.", kind: "auto" }
];
var EVENT_WEIGHTS = {
  festival: 3,
  rowdy: 2,
  envoy: 2,
  rats: 2,
  minstrel: 3
};

// shared/journal.ts
var staffTotal = (s) => Object.values(s.staff).reduce((a, b) => a + b, 0);
var upgradeLevels = (s) => Object.values(s.upgrades).reduce((a, b) => a + b, 0);
var staffTiers = (s) => STAFF.filter((st) => (s.staff[st.id] ?? 0) > 0).length;
var erasUnlocked = (s) => ERAS.filter((e) => s.renown >= e.renown).length;
function questDone(s, id) {
  switch (id) {
    case "q_first_coin":
      return s.lifetime >= 1;
    case "q_first_hire":
      return staffTotal(s) >= 1;
    case "q_tap_10":
      return s.counts.taps >= 10;
    case "q_barkeep_5":
      return (s.staff.barkeep ?? 0) >= 5;
    case "q_first_upgrade":
      return upgradeLevels(s) >= 1;
    case "q_coins_1k":
      return s.lifetime >= 1000;
    case "q_wench":
      return (s.staff.wench ?? 0) >= 1;
    case "q_mood_80":
      return s.mood >= 80;
    case "q_tap_100":
      return s.counts.taps >= 100;
    case "q_staff_25":
      return staffTotal(s) >= 25;
    case "q_coins_100k":
      return s.lifetime >= 1e5;
    case "q_cook":
      return (s.staff.cook ?? 0) >= 1;
    case "q_event":
      return s.counts.events >= 1;
    case "q_tip_neighbor":
      return s.counts.tipsSent >= 1;
    case "q_send_ale":
      return s.counts.alesSent >= 1;
    case "q_decor_3":
      return (s.upgrades.decor ?? 0) >= 3;
    case "q_coins_10m":
      return s.lifetime >= 1e7;
    case "q_brewer":
      return (s.staff.brewer ?? 0) >= 1;
    case "q_first_prestige":
      return s.chapters >= 1;
    case "q_renown_10":
      return s.renown >= 10;
    default:
      return false;
  }
}
var FIRST_HIRE_ACH = {
  barkeep: "a_first_barkeep",
  wench: "a_first_wench",
  cook: "a_first_cook",
  brewer: "a_first_brewer",
  bard: "a_first_bard",
  stable: "a_first_stable",
  chambermaid: "a_first_chambermaid",
  jester: "a_first_jester",
  chef: "a_first_chef",
  alchemist: "a_first_alchemist"
};
function achievementDone(s, id) {
  const hireKey = Object.keys(FIRST_HIRE_ACH).find((k) => FIRST_HIRE_ACH[k] === id);
  if (hireKey)
    return (s.staff[hireKey] ?? 0) >= 1;
  switch (id) {
    case "a_barkeep_25":
      return (s.staff.barkeep ?? 0) >= 25;
    case "a_wench_25":
      return (s.staff.wench ?? 0) >= 25;
    case "a_cook_25":
      return (s.staff.cook ?? 0) >= 25;
    case "a_brewer_25":
      return (s.staff.brewer ?? 0) >= 25;
    case "a_bard_25":
      return (s.staff.bard ?? 0) >= 25;
    case "a_staff_100":
      return staffTotal(s) >= 100;
    case "a_tap_100":
      return s.counts.taps >= 100;
    case "a_tap_1k":
      return s.counts.taps >= 1000;
    case "a_tap_10k":
      return s.counts.taps >= 1e4;
    case "a_tap_100k":
      return s.counts.taps >= 1e5;
    case "a_wealth_1k":
      return s.lifetime >= 1000;
    case "a_wealth_1m":
      return s.lifetime >= 1e6;
    case "a_wealth_1b":
      return s.lifetime >= 1e9;
    case "a_wealth_1t":
      return s.lifetime >= 1000000000000;
    case "a_wealth_1qa":
      return s.lifetime >= 1000000000000000;
    case "a_first_upgrade":
      return upgradeLevels(s) >= 1;
    case "a_upgrade_5":
      return Object.values(s.upgrades).some((l) => l >= 5);
    case "a_upgrade_10":
      return Object.values(s.upgrades).some((l) => l >= 10);
    case "a_upgrade_all":
      return Object.keys(s.upgrades).length >= 10 && Object.values(s.upgrades).every((l) => l >= 1);
    case "a_upgrade_50":
      return upgradeLevels(s) >= 50;
    case "a_mood_90":
      return s.mood >= 90;
    case "a_mood_100":
      return s.mood >= 100;
    case "a_event_1":
      return s.counts.events >= 1;
    case "a_event_10":
      return s.counts.events >= 10;
    case "a_event_25":
      return s.counts.events >= 25;
    case "a_flagon_1":
      return s.counts.flagonTaps >= 1;
    case "a_flagon_10":
      return s.counts.flagonTaps >= 10;
    case "a_flagon_50":
      return s.counts.flagonTaps >= 50;
    case "a_prestige_1":
      return s.chapters >= 1;
    case "a_prestige_5":
      return s.chapters >= 5;
    case "a_prestige_25":
      return s.chapters >= 25;
    case "a_renown_10":
      return s.renown >= 10;
    case "a_renown_50":
      return s.renown >= 50;
    case "a_renown_250":
      return s.renown >= 250;
    case "a_renown_1000":
      return s.renown >= 1000;
    case "a_renown_4000":
      return s.renown >= 4000;
    case "a_renown_15000":
      return s.renown >= 15000;
    case "a_renown_60000":
      return s.renown >= 60000;
    case "a_era_2":
      return erasUnlocked(s) >= 2;
    case "a_era_4":
      return erasUnlocked(s) >= 4;
    case "a_era_7":
      return erasUnlocked(s) >= 7;
    case "a_village_publish":
      return s.counts.published >= 1;
    case "a_village_tip":
      return s.counts.tipsSent >= 1;
    case "a_village_ale":
      return s.counts.alesSent >= 1;
    case "a_village_gift":
      return s.counts.giftsCollected >= 1;
    case "a_village_visit":
      return s.counts.visits >= 5;
    case "a_festival_join":
      return s.counts.festivals >= 1;
    case "a_festival_done":
      return s.counts.festivalsDone >= 1;
    case "a_streak_3":
      return s.counts.streakMax >= 3;
    case "a_streak_7":
      return s.counts.streakMax >= 7;
    case "a_streak_30":
      return s.counts.streakMax >= 30;
    case "a_gems_10":
      return s.gems >= 10;
    case "a_gems_100":
      return s.gems >= 100;
    case "a_gems_1000":
      return s.gems >= 1000;
    case "a_decor_buy":
      return s.counts.decorBuys >= 1;
    case "a_all_staff":
      return staffTiers(s) >= STAFF.length;
    default:
      return false;
  }
}

// shared/engine.ts
var STATE_SCHEMA = 3;
var clone = (s) => JSON.parse(JSON.stringify(s));
var clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
var randBetween = (rng, lo, hi) => lo + rng() * (hi - lo);
var LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;
var isLogin = (v) => typeof v === "string" && LOGIN_RE.test(v);
var queueSeq = 0;
var queueKey = (login, now) => `${login}-${now}-${(queueSeq++).toString(36)}`;
var dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
var safeNum = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x >= 0 ? x : 0;
};
function pruneIds(map) {
  const ks = Object.keys(map);
  if (ks.length > 500)
    for (const k of ks.slice(0, ks.length - 500))
      delete map[k];
}
var dayKeyYesterday = (t) => {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - 1);
  return dayKey(d.getTime());
};
function fmt(n) {
  if (Number.isNaN(n))
    return "0";
  if (!isFinite(n))
    return "∞";
  const neg = n < 0 ? "-" : "";
  n = Math.abs(n);
  if (n < 1000)
    return neg + String(Math.floor(n));
  const units = ["K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "De"];
  let tier = Math.floor(Math.log10(n) / 3);
  tier = Math.min(tier, units.length);
  const scaled = n / Math.pow(1000, tier);
  return neg + scaled.toFixed(2) + units[tier - 1];
}
var staffById = (id) => STAFF.find((s) => s.id === id);
var upgradeById = (id) => UPGRADES.find((u) => u.id === id);
var relicById = (id) => RELICS.find((r) => r.id === id);
var gemItemById = (id) => GEM_ITEMS.find((g) => g.id === id);
var eraById = (id) => ERAS.find((e) => e.id === id) ?? ERAS[0];
function staffCost(def, owned, count = 1) {
  let total = 0;
  for (let i = 0;i < count; i++)
    total += Math.ceil(def.baseCost * Math.pow(K.costGrowth, owned + i));
  return total;
}
function upgradeCost(def, level) {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}
function relicCost(def, level) {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}
var moodMult = (mood) => K.moodMultBase + clamp(mood, 0, 100) / 200;
function effectiveMood(s, now) {
  let m = s.mood;
  for (const b of s.buffs)
    if (b.kind === "mood" && b.until > now)
      m += b.value;
  return clamp(m, 0, 100);
}
function baseCps(s) {
  let cps = 0;
  for (const def of STAFF)
    cps += (s.staff[def.id] ?? 0) * def.cps * branchMult(s, def.id);
  return cps;
}
function branchMult(s, staffId) {
  let m = 1;
  for (const def of UPGRADES) {
    if (def.appliesTo?.includes(staffId))
      m *= Math.pow(2, s.upgrades[def.id] ?? 0);
  }
  return m;
}
function buffMult(s, now) {
  let m = 1;
  for (const b of s.buffs)
    if (b.kind === "mult" && b.until > now)
      m *= b.value;
  return m;
}
function incomeMult(s, now) {
  return (1 + 0.1 * (s.relics.abacus ?? 0)) * (1 + 0.25 * (s.legacies ?? 0)) * buffMult(s, now) * moodMult(effectiveMood(s, now));
}
var totalCps = (s, now) => baseCps(s) * incomeMult(s, now);
function offlineCapHours(s) {
  const guestrooms = (UPGRADES.find((u) => u.id === "guestrooms").offlineCapPerLevel ?? 1) * (s.upgrades.guestrooms ?? 0);
  return K.offlineCapHours + guestrooms + 4 * (s.relics.ledger ?? 0);
}
function staffTiers2(s) {
  return STAFF.filter((st) => (s.staff[st.id] ?? 0) > 0).length;
}
function patrons(s) {
  return 2 + (s.upgrades.tables ?? 0) * (UPGRADES.find((u) => u.id === "tables").patronPerLevel ?? 1) + staffTiers2(s) + 2 * (s.relics.crier ?? 0);
}
function tipRate(s) {
  return patrons(s) * K.tipRatePerPatron;
}
function cheapestPurchaseCost(s) {
  let best = Number.POSITIVE_INFINITY;
  for (const def of STAFF)
    best = Math.min(best, staffCost(def, s.staff[def.id] ?? 0, 1));
  for (const def of UPGRADES) {
    const lvl = s.upgrades[def.id] ?? 0;
    if (lvl < def.max)
      best = Math.min(best, upgradeCost(def, lvl));
  }
  return best;
}
function tapValue(s, now) {
  const sign = UPGRADES.find((u) => u.id === "sign");
  const lvl = s.upgrades.sign ?? 0;
  const raw = (K.tapBase + lvl * (sign.tipPerLevel ?? 1)) * Math.pow(2, lvl) + totalCps(s, now) * K.tapCpsShare;
  const cap = K.tapCapShare * cheapestPurchaseCost(s);
  return Math.min(raw, cap);
}
var renownGain = (s) => Math.floor(Math.sqrt(s.chapterLifetime / 1e6));
var fmtTipAmount = (s) => Math.max(K.tipGiveBase, Math.round(s.coins * K.tipGiveShare));
function rescueCorruptState(now) {
  const s = createState(now);
  pushJournal(s, now, "\uD83D\uDD6F️ The old ledger was found in tatters and could not be read. A fresh one was begun — the ruined page was set aside in the cellar.", "system");
  return s;
}
var festivalWeekIndex = (t) => Math.max(0, Math.floor((t - K.week0Ms) / K.weekMs));
function festivalTarget(week) {
  return Math.round(K.festivalBaseTarget * Math.pow(K.festivalGrowth, week));
}
function mergeFestival(doc, login, coins) {
  return {
    ...doc,
    target: safeNum(doc.target),
    ...(() => {
      const clean = {};
      for (const [k, v] of Object.entries(doc.contributions ?? {}))
        clean[k] = safeNum(v);
      clean[login] = Math.round(((clean[login] ?? 0) + safeNum(coins)) * 100) / 100;
      return { contributions: clean };
    })()
  };
}
function buildSummary(s, name, now) {
  const staff = {};
  for (const def of STAFF)
    if ((s.staff[def.id] ?? 0) > 0)
      staff[def.id] = s.staff[def.id];
  return {
    v: K.summaryV,
    name,
    era: s.era,
    wealth: Math.floor(s.coins),
    mood: Math.round(s.mood),
    staff,
    decor: { ...s.decor },
    lastSeen: now
  };
}
function applyGifts(s, gifts, now) {
  const st = clone(s);
  const collected = [];
  for (const g of gifts) {
    if (st.village.giftIds[g.id])
      continue;
    st.village.giftIds[g.id] = true;
    st.buffs.push({ id: "ale-" + g.id, kind: "mult", value: 2, until: now + K.aleFrenzySec * 1000, label: `Ale from ${g.from}` });
    st.counts.giftsCollected += 1;
    pushJournal(st, now, `\uD83C\uDF7A ${g.name} (${g.from}) sent you an ale! 2× income for ${K.aleFrenzySec / 60} min.`, "gift");
    collected.push(g);
  }
  pruneIds(st.village.giftIds);
  return { state: scanJournal(st, now), collected };
}
function applyTips(s, tips, now) {
  const st = clone(s);
  const collected = [];
  for (const t of tips) {
    if (st.village.tipIds[t.id])
      continue;
    st.village.tipIds[t.id] = true;
    const tipCoins = safeNum(t.coins);
    st.coins += tipCoins;
    st.lifetime += tipCoins;
    st.chapterLifetime += tipCoins;
    pushJournal(st, now, `\uD83D\uDCB0 ${t.name} (${t.from}) left a tip of ${fmt(tipCoins)} coins at your bar.`, "tip");
    collected.push(t);
  }
  pruneIds(st.village.tipIds);
  return { state: scanJournal(st, now), collected };
}
function markFlushed(s, ids) {
  const st = clone(s);
  const drop = new Set(ids);
  st.village.queue = st.village.queue.filter((e) => !drop.has(e.id));
  return st;
}
function createState(now, rng = Math.random) {
  const rand = (lo, hi) => randBetween(rng, lo, hi);
  return {
    schema: STATE_SCHEMA,
    coins: 0,
    lifetime: 0,
    chapterLifetime: 0,
    gems: 0,
    renown: 0,
    renownSpent: 0,
    chapters: 0,
    staff: {},
    upgrades: {},
    relics: {},
    legacies: 0,
    decor: {},
    mood: 50,
    era: "crossroads",
    lastTick: now,
    tipPool: 0,
    buffs: [],
    event: { nextAt: now + rand(K.eventMinMin, K.eventMaxMin) * 60000 },
    pendingEvent: null,
    flagon: { nextAt: now + rand(K.flagonMinMin, K.flagonMaxMin) * 60000, active: false, expiresAt: 0 },
    daily: { lastClaimDay: "", streak: 0 },
    doneQuests: {},
    doneAch: {},
    festivalRewards: {},
    journal: [],
    counts: { taps: 0, events: 0, flagonTaps: 0, visits: 0, giftsCollected: 0, tipsSent: 0, alesSent: 0, festivals: 0, festivalsDone: 0, streakMax: 0, decorBuys: 0, published: 0 },
    village: { login: "", seen: {}, giftIds: {}, tipIds: {}, queue: [] },
    settings: { repo: K.defaultRepo, tavernName: "" }
  };
}
function migrate(raw, now) {
  if (!raw || typeof raw !== "object")
    return createState(now);
  const base = createState(now);
  const r = raw;
  const out = clone(base);
  const keys = [
    "coins",
    "lifetime",
    "chapterLifetime",
    "gems",
    "renown",
    "renownSpent",
    "chapters",
    "staff",
    "upgrades",
    "relics",
    "legacies",
    "decor",
    "mood",
    "era",
    "lastTick",
    "tipPool",
    "buffs",
    "event",
    "pendingEvent",
    "flagon",
    "daily",
    "doneQuests",
    "doneAch",
    "festivalRewards",
    "journal",
    "counts",
    "village",
    "settings"
  ];
  for (const k of keys) {
    const v = r[k];
    if (v !== undefined && v !== null)
      out[k] = v;
  }
  if (typeof r.lastTick !== "number" || !isFinite(r.lastTick))
    out.lastTick = now;
  if (typeof out.legacies !== "number" || !isFinite(out.legacies) || out.legacies < 0)
    out.legacies = 0;
  out.schema = STATE_SCHEMA;
  out.settings = { ...base.settings, ...out.settings ?? {} };
  out.counts = { ...base.counts, ...out.counts ?? {} };
  out.village = { ...base.village, ...out.village ?? {} };
  if (!Array.isArray(out.village.queue))
    out.village.queue = [];
  return out;
}
function tick(state, now, opts) {
  const rng = opts.rng ?? Math.random;
  const s = clone(state);
  const dt = Math.max(0, (now - s.lastTick) / 1000);
  const capSecs = offlineCapHours(s) * 3600;
  const away = !opts.online || dt > 60;
  const incomeSecs = Math.min(dt, capSecs);
  const cps = totalCps(s, s.lastTick);
  const coinsEarned = cps * incomeSecs;
  s.coins += coinsEarned;
  s.lifetime += coinsEarned;
  s.chapterLifetime += coinsEarned;
  s.tipPool += tipRate(s) * incomeSecs * (away ? K.tipOfflineShare : 1);
  if (dt > 0) {
    const drift = dt / 3600 * K.moodDriftPerHour;
    s.mood = s.mood > K.moodFloor ? Math.max(K.moodFloor, s.mood - drift) : Math.min(K.moodFloor, s.mood + drift);
  }
  s.buffs = s.buffs.filter((b) => b.until > now);
  s.lastTick = now;
  let eventFired;
  let flagonSpawned = false;
  if (!away) {
    if (!s.pendingEvent && now >= s.event.nextAt) {
      eventFired = fireEvent(s, now, rng);
    }
    if (s.event.nextAt <= now)
      s.event.nextAt = now + 60000;
    if (s.flagon.active && now > s.flagon.expiresAt) {
      s.flagon.active = false;
      s.flagon.nextAt = now + flagonGap(rng, s);
    } else if (!s.flagon.active && now >= s.flagon.nextAt) {
      s.flagon.active = true;
      s.flagon.expiresAt = now + K.flagonLifeSec * 1000;
      flagonSpawned = true;
    }
  } else {
    s.flagon.active = false;
    s.flagon.nextAt = now + flagonGap(rng, s);
    s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60000;
  }
  return { state: scanJournal(s, now), coinsEarned, offlineSecs: away ? incomeSecs : 0, eventFired, flagonSpawned };
}
function flagonGap(rng, s) {
  const speedup = Math.pow(0.85, s.relics.whisperer ?? 0);
  return randBetween(rng, K.flagonMinMin, K.flagonMaxMin) * 60000 * speedup;
}
function pickEvent(rng) {
  const entries = EVENTS.map((e) => [e.id, EVENT_WEIGHTS[e.id] ?? 1]);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let roll = rng() * total;
  for (const [id, w] of entries) {
    roll -= w;
    if (roll <= 0)
      return id;
  }
  return entries[0]?.[0] ?? "";
}
function fireEvent(s, now, rng) {
  const id = pickEvent(rng);
  s.counts.events += 1;
  switch (id) {
    case "festival":
      s.buffs.push({ id: "ev-festival-" + now, kind: "mult", value: 2, until: now + 10 * 60000, label: "Market Festival 2×" });
      pushJournal(s, now, "\uD83C\uDFAA Market Festival! The square overflows — 2× income for 10 minutes.", "event");
      break;
    case "minstrel":
      s.mood = clamp(s.mood + 20, 0, 100);
      pushJournal(s, now, "\uD83C\uDFB6 A wandering minstrel sings of your ale. +20 Mood.", "event");
      break;
    default:
      s.pendingEvent = { id, at: now };
      break;
  }
  s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60000;
  return id;
}
function pushJournal(s, now, text, kind) {
  s.journal.unshift({ t: now, text, kind });
  if (s.journal.length > 200)
    s.journal.length = 200;
}
function scanJournal(s, now) {
  for (const q of QUESTS) {
    if (!s.doneQuests[q.id] && questDone(s, q.id)) {
      s.doneQuests[q.id] = true;
      s.gems += q.gem;
      pushJournal(s, now, `\uD83D\uDCDC Quest complete: ${q.name} (+${q.gem} gems)`, "quest");
    }
  }
  for (const a of ACHIEVEMENTS) {
    if (!s.doneAch[a.id] && achievementDone(s, a.id)) {
      s.doneAch[a.id] = true;
      s.gems += a.gem;
      pushJournal(s, now, `\uD83C\uDFC5 Achievement: ${a.name} (+${a.gem} gems)`, "ach");
    }
  }
  return s;
}
function applyAction(state, now, action) {
  const s = clone(state);
  const rng = action.rng ?? Math.random;
  const ok = (extra) => ({ state: scanJournal(s, now), result: { ok: true, ...extra } });
  const fail = (msg) => ({ state: clone(state), result: { ok: false, msg } });
  const spend = (coins) => {
    if (s.coins < coins)
      return false;
    s.coins -= coins;
    return true;
  };
  const addMood = (v) => {
    s.mood = clamp(s.mood + v, 0, 100);
  };
  s.buffs = s.buffs.filter((b) => b.until > now);
  switch (action.type) {
    case "hire": {
      const def = staffById(action.id);
      if (!def)
        return fail("No such staff.");
      const count = Math.max(1, Math.floor(action.count ?? 1));
      const cost = staffCost(def, s.staff[def.id] ?? 0, count);
      if (!spend(cost))
        return fail("Not enough coins.");
      s.staff[def.id] = (s.staff[def.id] ?? 0) + count;
      return ok({ cost });
    }
    case "buyUpgrade": {
      const def = upgradeById(action.id);
      if (!def)
        return fail("No such upgrade.");
      const level = s.upgrades[def.id] ?? 0;
      if (level >= def.max)
        return fail("Fully upgraded.");
      if (!spend(upgradeCost(def, level)))
        return fail("Not enough coins.");
      s.upgrades[def.id] = level + 1;
      if (def.moodPerLevel)
        addMood(def.moodPerLevel);
      return ok();
    }
    case "buyRelic": {
      const def = relicById(action.id);
      if (!def)
        return fail("No such relic.");
      const level = def.id === "legacies" ? s.legacies ?? 0 : s.relics[def.id] ?? 0;
      if (level >= def.max)
        return fail("Fully upgraded.");
      const cost = relicCost(def, level);
      if (s.renown - s.renownSpent < cost)
        return fail("Not enough Renown.");
      s.renownSpent += cost;
      if (def.id === "legacies")
        s.legacies = level + 1;
      else
        s.relics[def.id] = level + 1;
      pushJournal(s, now, `⚒️ Renown shop: ${def.name} level ${level + 1}.`, "relic");
      return ok();
    }
    case "buyGem": {
      const def = gemItemById(action.id);
      if (!def)
        return fail("No such item.");
      if (def.kind === "decor" && s.decor[def.id])
        return fail("You already own that.");
      if (s.gems < def.gem)
        return fail("Not enough gems.");
      s.gems -= def.gem;
      if (def.kind === "decor") {
        s.decor[def.id] = true;
        s.counts.decorBuys += 1;
        if (def.moodBonus)
          addMood(def.moodBonus);
        pushJournal(s, now, `\uD83E\uDE9E You hang up the ${def.name}. The regulars approve.`, "decor");
      } else {
        switch (def.boost) {
          case "frenzy15":
            s.buffs.push({ id: "gem-frenzy-" + now, kind: "mult", value: 2, until: now + 15 * 60000, label: "Frenzied Hour 2×" });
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
      s.coins += gain;
      s.lifetime += gain;
      s.chapterLifetime += gain;
      s.counts.taps += 1;
      return ok({ gain });
    }
    case "collectTips": {
      const gain = Math.floor(s.tipPool);
      s.coins += gain;
      s.lifetime += gain;
      s.chapterLifetime += gain;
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
      if (!era || s.renown + gain < era.renown)
        return fail("That era is not unlocked.");
      s.renown += gain;
      s.chapters += 1;
      s.coins = 0;
      s.chapterLifetime = 0;
      s.staff = {};
      s.upgrades = {};
      s.mood = 50;
      s.tipPool = 0;
      s.buffs = [];
      s.pendingEvent = null;
      s.era = era.id;
      s.event.nextAt = now + randBetween(rng, K.eventMinMin, K.eventMaxMin) * 60000;
      s.flagon = { nextAt: now + flagonGap(rng, s), active: false, expiresAt: 0 };
      if (era.bonus.coins) {
        s.coins += era.bonus.coins;
        s.lifetime += era.bonus.coins;
      }
      if (era.bonus.staff)
        for (const [id, n] of Object.entries(era.bonus.staff))
          s.staff[id] = (s.staff[id] ?? 0) + n;
      pushJournal(s, now, `\uD83D\uDCD6 Chapter ${s.chapters} begins in the ${era.name}. +${gain} Renown.`, "chapter");
      return ok({ gain, era: era.id });
    }
    case "claimDaily": {
      const today = dayKey(now);
      if (s.daily.lastClaimDay && s.daily.lastClaimDay >= today)
        return fail("The steward has already paid you today.");
      const yesterday = dayKeyYesterday(now);
      s.daily.streak = s.daily.lastClaimDay === yesterday ? s.daily.streak + 1 : 1;
      s.daily.lastClaimDay = today;
      s.counts.streakMax = Math.max(s.counts.streakMax, s.daily.streak);
      let gems = K.dailyGemBase + (s.daily.streak - 1) * K.dailyGemStreakStep;
      let sack = 0;
      if (s.daily.streak % K.chestDay === 0) {
        gems += K.chestGems;
        sack = Math.max(25, Math.round(totalCps(s, now) * K.chestCoinSecs));
        s.coins += sack;
        s.lifetime += sack;
        s.chapterLifetime += sack;
        pushJournal(s, now, `\uD83C\uDF81 Day-${s.daily.streak} chest! +${K.chestGems} gems and a coin sack (${fmt(sack)}).`, "daily");
      }
      s.gems += gems;
      pushJournal(s, now, `\uD83C\uDF05 Daily return reward: +${gems} gems (streak ${s.daily.streak}).`, "daily");
      return ok({ gems, streak: s.daily.streak, sack });
    }
    case "resolveEvent": {
      if (!s.pendingEvent)
        return fail("Nothing to decide.");
      const ev = EVENTS.find((e) => e.id === s.pendingEvent.id);
      if (!ev) {
        s.pendingEvent = null;
        return fail("The moment has passed.");
      }
      const choice = action.choice;
      const cps = totalCps(s, now);
      switch (`${ev.id}:${choice}`) {
        case "envoy:toast": {
          const bounty = Math.min(Math.max(50, Math.round(cps * 600)), Math.max(1, Math.round(K.eventBountyCapShare * cheapestPurchaseCost(s))));
          s.coins += bounty;
          s.lifetime += bounty;
          s.chapterLifetime += bounty;
          pushJournal(s, now, `\uD83D\uDC51 You toasted the King. The Envoy's purse opens: +${fmt(bounty)} coins.`, "event");
          break;
        }
        case "envoy:refuse":
          addMood(15);
          pushJournal(s, now, "\uD83D\uDC51 You politely declined the King's toast. The regulars adore your nerve. +15 Mood.", "event");
          break;
        case "rowdy:pour":
          s.buffs.push({ id: "ev-rowdy-" + now, kind: "mult", value: 2, until: now + 30 * 60000, label: "Rowdy Night 2×" });
          addMood(-10);
          pushJournal(s, now, "\uD83C\uDF7B You poured freely. The mercenaries spend like sailors. 2× for 30 min, −10 Mood.", "event");
          break;
        case "rowdy:cut":
          addMood(5);
          pushJournal(s, now, "\uD83D\uDED1 You cut the mercenaries off. A peaceful night. +5 Mood.", "event");
          break;
        case "rats:pay_small": {
          const cost = Math.min(s.coins, Math.round(cps * 180) + 25);
          spend(cost);
          if (rng() < 0.5) {
            addMood(-20);
            pushJournal(s, now, `\uD83D\uDC00 The cheap rat-catchers fled. ${fmt(cost)} coins poorer, −20 Mood.`, "event");
          } else
            pushJournal(s, now, `\uD83D\uDC00 The cheap crew caught most of the rats. ${fmt(cost)} coins.`, "event");
          break;
        }
        case "rats:pay_big": {
          const cost = Math.min(s.coins, Math.round(cps * 360) + 50);
          spend(cost);
          addMood(5);
          pushJournal(s, now, `\uD83D\uDC00 The rat-catchers' guild made it quick and dignified. ${fmt(cost)} coins, +5 Mood.`, "event");
          break;
        }
        default:
          return fail("That choice makes no sense.");
      }
      s.pendingEvent = null;
      return ok();
    }
    case "tapFlagon": {
      if (!s.flagon.active)
        return fail("The Golden Flagon is not in the room.");
      s.flagon.active = false;
      s.flagon.nextAt = now + flagonGap(rng, s);
      s.counts.flagonTaps += 1;
      if (rng() < 0.5) {
        const bounty = Math.max(25, Math.round(totalCps(s, now) * K.flagonBountySec));
        s.coins += bounty;
        s.lifetime += bounty;
        s.chapterLifetime += bounty;
        pushJournal(s, now, `\uD83C\uDFC6 You caught the Golden Flagon! A bounty of ${fmt(bounty)} coins.`, "flagon");
        return ok({ bounty });
      }
      s.buffs.push({ id: "flagon-frenzy-" + now, kind: "mult", value: 2, until: now + K.frenzySec * 1000, label: "Flagon Frenzy 2×" });
      pushJournal(s, now, "\uD83C\uDFC6 You caught the Golden Flagon! Frenzy: 2× income for 5 minutes.", "flagon");
      return ok({ frenzy: true });
    }
    case "contributeFestival": {
      const coins = Math.floor(action.coins);
      if (coins <= 0)
        return fail("Give the festival something to celebrate.");
      if (!spend(coins))
        return fail("Not enough coins.");
      s.counts.festivals += 1;
      s.village.queue.push({ id: queueKey("festival", now), kind: "festival", coins, ts: now });
      pushJournal(s, now, `\uD83C\uDF87 You gave ${fmt(coins)} coins to the Village Festival.`, "festival");
      return ok({ coins });
    }
    case "festivalReward": {
      const week = String(action.week);
      if (s.festivalRewards[week])
        return ok({ rewarded: false });
      s.festivalRewards[week] = true;
      s.gems += K.festivalGemReward;
      s.counts.festivalsDone += 1;
      s.buffs.push({ id: "fest-done-" + week, kind: "mult", value: 2, until: now + K.festivalFrenzySec * 1000, label: "Festival Celebration 2×" });
      pushJournal(s, now, `\uD83C\uDF86 The Village Festival goal was met! +${K.festivalGemReward} gems and a village-wide 2× for ${K.festivalFrenzySec / 60} min.`, "festival");
      return ok({ rewarded: true });
    }
    case "sendTip": {
      if (!isLogin(action.login))
        return fail("No tavern to tip.");
      const amount = fmtTipAmount(s);
      if (!spend(amount))
        return fail("Not enough coins to tip.");
      s.counts.tipsSent += 1;
      s.buffs.push({ id: "tip-sent-" + now, kind: "mood", value: K.tipGiverMood, until: now + 3600000, label: "Good-deed glow +2%" });
      const id = queueKey(s.village.login, now);
      s.village.queue.push({ id, kind: "tip", login: action.login, coins: amount, ts: now });
      pushJournal(s, now, `\uD83D\uDC8C You left ${fmt(amount)} coins at ${action.login}'s bar. Warmth follows you home.`, "village");
      return ok({ amount, id });
    }
    case "sendAle": {
      if (!isLogin(action.login))
        return fail("No tavern to send to.");
      s.counts.alesSent += 1;
      const id = queueKey(s.village.login, now);
      s.village.queue.push({ id, kind: "ale", login: action.login, coins: 0, ts: now });
      pushJournal(s, now, `\uD83C\uDF7A You sent an ale to ${action.login}. May it land warm.`, "village");
      return ok({ id });
    }
    case "visit": {
      if (!isLogin(action.login))
        return fail("No tavern to visit.");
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
      if (login && !isLogin(login))
        return fail("Letters, numbers and dashes only, up to 39.");
      s.village.login = login;
      return ok();
    }
    case "setSettings": {
      if (typeof action.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(action.repo.trim()))
        s.settings.repo = action.repo.trim();
      if (typeof action.tavernName === "string")
        s.settings.tavernName = action.tavernName.trim().slice(0, 40);
      return ok();
    }
    default:
      return fail("Unknown action.");
  }
}

// shared/village.ts
function emptyCache(repo) {
  return {
    fetchedAt: 0,
    repo,
    offline: true,
    note: "",
    taverns: [],
    festival: null,
    festivalWeek: 0,
    publishedAt: 0
  };
}
var b64 = (s) => Buffer.from(s, "utf8").toString("base64");
var unb64 = (s) => Buffer.from(s, "base64").toString("utf8");
function isNotFound(e) {
  const err = e;
  return err?.status === 404 || /404|not found/i.test(String(err?.message ?? e));
}
async function listDir(deps, repo, dir) {
  try {
    const r = await deps.fetchJson(`https://api.github.com/repos/${repo}/contents/${dir}`);
    if (!Array.isArray(r))
      return [];
    return r;
  } catch (e) {
    if (isNotFound(e))
      return [];
    throw e;
  }
}
async function readRaw(deps, entry) {
  if (!entry.download_url)
    throw new Error("no download_url");
  return deps.fetchJson(entry.download_url);
}
async function fetchFile(deps, repo, path) {
  try {
    const r = await deps.fetchJson(`https://api.github.com/repos/${repo}/contents/${path}`);
    if (r && typeof r === "object" && typeof r.content === "string" && r.encoding === "base64") {
      return JSON.parse(unb64(r.content));
    }
    return r ?? null;
  } catch (e) {
    if (isNotFound(e))
      return null;
    throw e;
  }
}
async function putFile(deps, repo, path, doc, msg) {
  let sha;
  try {
    const meta = await deps.ghJson(["api", `repos/${repo}/contents/${path}`]);
    sha = meta?.sha;
  } catch (e) {
    if (!isNotFound(e))
      throw e;
  }
  const args = [
    "api",
    `repos/${repo}/contents/${path}`,
    "-X",
    "PUT",
    "-f",
    `message=${msg}`,
    "-f",
    `content=${b64(JSON.stringify(doc))}`
  ];
  if (sha)
    args.push("-f", `sha=${sha}`);
  await deps.ghJson(args);
}
async function deleteFile(deps, repo, path, sha) {
  await deps.ghJson([
    "api",
    `repos/${repo}/contents/${path}`,
    "-X",
    "DELETE",
    "-f",
    "message=collected by tavern keeper",
    "-f",
    `sha=${sha}`
  ]);
}
function festivalWeekStart(week) {
  return K.week0Ms + week * K.weekMs;
}
async function mergeFestivalAndPut(deps, repo, now, me, coins) {
  const week = festivalWeekIndex(now);
  let doc = await fetchFile(deps, repo, "village/world/festival.json");
  if (!doc || doc.weekStart !== festivalWeekStart(week)) {
    doc = { v: 1, weekStart: festivalWeekStart(week), target: festivalTarget(week), contributions: {} };
  }
  const merged = mergeFestival(doc, me, coins);
  await putFile(deps, repo, "village/world/festival.json", merged, `festival +${coins} from ${me}`);
  return merged;
}
async function syncVillage(state, cache, deps, now) {
  let s = state;
  const reapply = [];
  const repo = s.settings.repo;
  const me = s.village.login;
  let offline = false;
  const notes = [];
  let taverns = [];
  let festival = null;
  let collectedGifts = 0;
  let collectedTips = 0;
  const flushed = [];
  let published = false;
  const week = festivalWeekIndex(now);
  try {
    const list = await listDir(deps, repo, "village/taverns");
    for (const entry of list.slice(0, 60)) {
      try {
        const raw = await readRaw(deps, entry);
        if (raw && typeof raw === "object") {
          const login = entry.name.replace(/\.json$/, "");
          taverns.push({
            ...raw,
            login,
            wealth: safeNum(raw.wealth),
            mood: Math.min(100, safeNum(raw.mood)),
            staff: Object.fromEntries(Object.entries(raw.staff ?? {}).map(([k, v]) => [k, safeNum(v)])),
            lastSeen: safeNum(raw.lastSeen)
          });
        }
      } catch (e) {
        deps.log(`village: skip ${entry.name}: ${String(e)}`);
      }
    }
    festival = await fetchFile(deps, repo, "village/world/festival.json");
  } catch (e) {
    offline = true;
    notes.push("No connection — showing the village as it last appeared.");
    deps.log(`village pull failed: ${String(e)}`);
  }
  if (me && !offline) {
    for (const [dir, kind] of [["gifts", "gift"], ["tips", "tip"]]) {
      try {
        const list = await listDir(deps, repo, `village/${dir}/${me}`);
        const docs = [];
        const byId = new Map;
        for (const entry of list.slice(0, 40)) {
          try {
            const raw = await readRaw(deps, entry);
            if (!raw || typeof raw !== "object")
              continue;
            const id = entry.name.replace(/\.json$/, "");
            docs.push({ ...raw, id });
            byId.set(id, entry);
          } catch {}
        }
        if (kind === "gift") {
          const r = applyGifts(s, docs, now);
          s = r.state;
          collectedGifts = r.collected.length;
          if (r.collected.length)
            reapply.push((cur) => applyGifts(cur, docs, now).state);
          for (const g of r.collected) {
            const entry = byId.get(g.id);
            if (entry?.sha) {
              try {
                await deleteFile(deps, repo, `village/${dir}/${me}/${entry.name}`, entry.sha);
              } catch (e) {
                deps.log(`village: delete failed: ${String(e)}`);
              }
            }
          }
        } else {
          const r = applyTips(s, docs, now);
          s = r.state;
          collectedTips = r.collected.length;
          if (r.collected.length)
            reapply.push((cur) => applyTips(cur, docs, now).state);
          for (const t of r.collected) {
            const entry = byId.get(t.id);
            if (entry?.sha) {
              try {
                await deleteFile(deps, repo, `village/${dir}/${me}/${entry.name}`, entry.sha);
              } catch (e) {
                deps.log(`village: delete failed: ${String(e)}`);
              }
            }
          }
        }
      } catch (e) {
        if (!isNotFound(e)) {
          offline = true;
          notes.push("The village post is unreachable.");
        }
      }
    }
  }
  if (me && s.village.queue.length) {
    const name = s.settings.tavernName || me;
    for (const entry of [...s.village.queue]) {
      try {
        if (entry.kind === "tip" && entry.login) {
          await putFile(deps, repo, `village/tips/${entry.login}/${entry.id}.json`, { from: me, name, coins: entry.coins, ts: entry.ts }, `tip from ${me}`);
        } else if (entry.kind === "ale" && entry.login) {
          await putFile(deps, repo, `village/gifts/${entry.login}/${entry.id}.json`, { from: me, name, ts: entry.ts }, `ale from ${me}`);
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
  if (festival) {
    const total = Object.values(festival.contributions ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    if (festival.weekStart === festivalWeekStart(week) && total >= festival.target) {
      s = applyAction(s, now, { type: "festivalReward", week }).state;
      reapply.push((cur) => applyAction(cur, now, { type: "festivalReward", week }).state);
    }
  }
  if (me && !offline) {
    try {
      await putFile(deps, repo, `village/taverns/${me}.json`, buildSummary(s, s.settings.tavernName || me, now), `tavern update: ${me}`);
      published = true;
      s = applyAction(s, now, { type: "published" }).state;
      reapply.push((cur) => applyAction(cur, now, { type: "published" }).state);
    } catch (e) {
      notes.push("Cannot publish your tavern (no write access?) — village stays read-only.");
      deps.log(`village publish failed: ${String(e)}`);
    }
  }
  const out = {
    fetchedAt: now,
    repo,
    offline,
    note: notes.join(" "),
    taverns,
    festival,
    festivalWeek: week,
    publishedAt: published ? now : cache.publishedAt
  };
  return { state: s, cache: out, flushed, collectedGifts, collectedTips, published, reapply };
}

// shared/status.ts
function minsLeft(until, now) {
  const m = Math.max(0, Math.ceil((until - now) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
function buildStatusRows(state, cache, now, opts = {}) {
  const rows = [];
  const cps = totalCps(state, now);
  const mood = Math.round(effectiveMood(state, now));
  rows.push({
    kind: "line",
    id: "coins",
    label: "Coins",
    dot: "success",
    value: `${fmt(state.coins)} · ${fmt(cps)}/s`,
    content: { kind: "bar", value: cps > 0 ? Math.min(100, state.tipPool / (cps * 30 + 1) * 100) : 0 },
    actions: [
      { kind: "button", id: "collectTips", label: "Collect tips", variant: "primary" },
      { kind: "button", id: "open", label: "Open", variant: "outline" }
    ]
  });
  rows.push({
    kind: "line",
    id: "mood",
    label: "Mood",
    dot: mood >= 70 ? "success" : mood >= 40 ? "warning" : "error",
    value: `${mood}% · ${patrons(state)} patrons`,
    content: { kind: "bar", value: mood }
  });
  const buffs = state.buffs.filter((b) => b.until > now).slice(0, 3);
  for (const b of buffs) {
    rows.push({
      kind: "line",
      id: `buff-${b.id}`,
      label: b.label,
      dot: "info",
      value: minsLeft(b.until, now)
    });
  }
  if (buffs.length > 3) {
    rows.push({ kind: "note", id: "buff-more", text: `+${buffs.length - 3} more good things happening.`, tone: "muted" });
  }
  if (state.flagon.active) {
    rows.push({
      kind: "line",
      id: "flagon",
      label: "Golden Flagon!",
      dot: "success",
      value: "floating through — catch it!",
      actions: [{ kind: "button", id: "open", label: "Open", variant: "primary" }]
    });
  }
  if (state.pendingEvent) {
    const ev = EVENTS.find((e) => e.id === state.pendingEvent?.id);
    rows.push({ kind: "note", id: "event", text: `${ev?.name ?? "A commotion!"} — choose in the tavern.`, tone: "warning" });
  }
  if (opts.welcome && now - opts.welcome.at < 10 * 60000) {
    const w = opts.welcome;
    const hrs = Math.floor(w.secs / 3600);
    const mins = Math.floor(w.secs % 3600 / 60);
    rows.push({
      kind: "note",
      id: "welcome",
      tone: "info",
      text: w.note ? `\uD83D\uDD6F️ ${w.note}` : `Welcome back, keeper! Your staff earned ${fmt(w.coins)} coins over ${hrs > 0 ? `${hrs}h ` : ""}${mins}m.`
    });
  }
  if (cache?.festival) {
    const total = Object.values(cache.festival.contributions ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const pct = cache.festival.target > 0 ? Math.min(100, total / cache.festival.target * 100) : 0;
    rows.push({
      kind: "line",
      id: "festival",
      label: "Village Festival",
      dot: pct >= 100 ? "success" : "info",
      value: `${Math.floor(pct)}% of ${fmt(cache.festival.target)}`,
      content: { kind: "bar", value: pct }
    });
  }
  const pending = state.village.queue.length;
  if (pending > 0) {
    rows.push({ kind: "note", id: "queue", tone: "muted", text: `${pending} village post${pending > 1 ? "s" : ""} waiting for a connection.` });
  }
  if (cache && cache.offline && cache.fetchedAt === 0) {
    rows.push({ kind: "note", id: "village", tone: "muted", text: "The village is offline. The tavern keeps brewing regardless." });
  }
  return { rows: rows.slice(0, 16) };
}
var STATUS_CACHE_MS = K.villageCacheMs;

// service/main.ts
var execFileP = promisify(execFile);
var DATA_DIR = path.join(os.homedir(), ".openchamber-extensions", "gilded-flagon");
var STATE_FILE = path.join(DATA_DIR, "state.json");
var CACHE_FILE = path.join(DATA_DIR, "village-cache.json");
var WELCOME_FILE = path.join(DATA_DIR, "welcome.json");
var DRY_RUN = process.env.OPENCHAMBER_TAVERN_VILLAGE_DRY_RUN === "1";
var state = loadState();
var cache = emptyCache(state.settings.repo);
var welcome = loadWelcome();
var lastSyncAt = 0;
var lastTouchAt = Date.now();
var syncing = null;
var lastSaveAt = 0;
var villageLastSyncAt = 0;
function atomicWrite(file, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    const migrated = migrate(raw, Date.now());
    if (JSON.stringify(migrated) !== JSON.stringify(raw))
      saveState(migrated);
    return migrated;
  } catch {
    const now = Date.now();
    try {
      fs.renameSync(STATE_FILE, `${STATE_FILE.replace(/\.json$/, "")}.corrupt-${now}.json`);
    } catch {}
    const fresh = rescueCorruptState(now);
    saveState(fresh);
    saveWelcome({ at: now, secs: 0, coins: 0, note: "An unreadable ledger was found and set aside in the cellar. A fresh one was begun." });
    return fresh;
  }
}
function saveState(s) {
  state = s;
  lastSaveAt = Date.now();
  try {
    atomicWrite(STATE_FILE, JSON.stringify(s));
  } catch (e) {
    console.error("state save failed", e);
  }
}
function loadWelcome() {
  try {
    return JSON.parse(fs.readFileSync(WELCOME_FILE, "utf8"));
  } catch {
    return null;
  }
}
function saveWelcome(w) {
  welcome = w;
  try {
    if (w)
      atomicWrite(WELCOME_FILE, JSON.stringify(w));
    else
      fs.rmSync(WELCOME_FILE, { force: true });
  } catch {}
}
var loginPromise = null;
function ensureLogin() {
  if (state.village.login)
    return state.village.login;
  if (!loginPromise) {
    loginPromise = ghJson(["api", "user", "--jq", ".login"]).then((r) => {
      const login = typeof r === "string" ? r.trim() : "";
      if (login)
        saveState(applyAction(state, Date.now(), { type: "setLogin", login }).state);
      return login;
    }).catch(() => "");
  }
  return "";
}
async function ghJson(args) {
  const { stdout } = await execFileP("gh", args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024 });
  const text = stdout.trim();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
var deps = {
  fetchJson: async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok)
      throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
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
  log: (msg) => console.log(`[village] ${msg}`)
};
function syncNeeded(now) {
  if (!state.village.login)
    return false;
  if (state.village.queue.length > 0)
    return true;
  if (state.counts.published === 0)
    return true;
  return now - lastSyncAt >= (cache.offline ? 60000 : 15 * 60000);
}
function runSync() {
  if (syncing)
    return syncing;
  lastSyncAt = Date.now();
  villageLastSyncAt = lastSyncAt;
  syncing = syncVillage(state, cache, deps, Date.now()).then((r) => {
    cache = r.cache;
    let live = state;
    for (const op of r.reapply)
      live = op(live);
    saveState(live);
    try {
      atomicWrite(CACHE_FILE, JSON.stringify(r.cache));
    } catch {}
    return r;
  }).catch((e) => {
    cache = { ...cache, offline: true, note: "The village is quiet (offline)." };
    console.error("sync crashed", e);
    return { state, cache, flushed: [], collectedGifts: 0, collectedTips: 0, published: false, reapply: [] };
  }).finally(() => {
    syncing = null;
  });
  return syncing;
}
function maybeSync() {
  const now = Date.now();
  if (now - lastTouchAt > 20 * 60000)
    return;
  if (!syncNeeded(now))
    return;
  runSync();
}
function advanceClock() {
  const now = Date.now();
  const was = tick(state, now, { online: true });
  if (was.coinsEarned > 0 && was.offlineSecs > 60) {
    saveWelcome({ at: now, secs: was.offlineSecs, coins: was.coinsEarned });
  }
  if (was.state !== state && (was.offlineSecs > 60 || now - lastSaveAt >= 30000))
    saveState(was.state);
}
var host = createServiceHost({ env: process.env });
function villageView(s) {
  const taverns = [...cache.taverns].sort((a, b) => b.wealth - a.wealth).map((t) => ({
    ...t,
    rank: 0,
    tipAmount: Math.max(50, Math.round(s.coins * 0.005)),
    you: t.login === s.village.login
  }));
  taverns.forEach((t, i) => {
    t.rank = i + 1;
  });
  const festival = cache.festival ? {
    weekStart: cache.festival.weekStart,
    target: cache.festival.target,
    total: Object.values(cache.festival.contributions).reduce((a, b) => a + b, 0),
    me: s.village.login ? cache.festival.contributions[s.village.login] ?? 0 : 0,
    contributed: s.counts.festivals > 0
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
    visits: s.village.seen
  };
}
function route(pathname, body) {
  const now = Date.now();
  lastTouchAt = now;
  if (pathname === "/health")
    return { ok: true };
  if (pathname === "/status") {
    advanceClock();
    const w = welcome && now - welcome.at < 600000 ? { at: welcome.at, secs: welcome.secs, coins: welcome.coins, note: welcome.note } : null;
    return buildStatusRows(state, cache, now, { welcome: w });
  }
  if (pathname === "/state") {
    const online = tick(state, now, { online: true });
    if (online.state !== state)
      saveState(online.state);
    if (online.offlineSecs > 60 && online.coinsEarned > 0) {
      saveWelcome({ at: now, secs: online.offlineSecs, coins: online.coinsEarned });
    }
    ensureLogin();
    maybeSync();
    return {
      state,
      now,
      welcome: welcome && now - welcome.at < 120000 ? welcome : null,
      login: state.village.login,
      village: villageView(state)
    };
  }
  if (pathname === "/action") {
    const b = body ?? {};
    if (!b.action || typeof b.action !== "object")
      return { result: { ok: false, msg: "Bad request" } };
    const action = b.action;
    if (action.type === "welcomeAck") {
      saveWelcome(null);
      return { state, result: { ok: true } };
    }
    advanceClock();
    const r = applyAction(state, Date.now(), action);
    if (r.state !== state)
      saveState(r.state);
    if (r.result.ok) {
      if (["sendTip", "sendAle", "contributeFestival", "published", "setLogin"].includes(action.type ?? ""))
        runSync();
      else
        maybeSync();
    }
    return { state, result: r.result };
  }
  if (pathname === "/village") {
    if (now - villageLastSyncAt >= 30000)
      runSync();
    return villageView(state);
  }
  if (pathname === "/settings") {
    const b = body ?? {};
    const r = applyAction(state, Date.now(), {
      type: "setSettings",
      repo: b.repo,
      tavernName: b.tavernName
    });
    if (r.state !== state)
      saveState(r.state);
    return { ok: r.result.ok, msg: r.result.msg, settings: state.settings };
  }
  if (pathname === "/wipe") {
    const fresh = createState(Date.now());
    saveState({
      ...fresh,
      settings: state.settings,
      village: { ...fresh.village, login: state.village.login }
    });
    saveWelcome(null);
    return { ok: true };
  }
  return null;
}
var token = process.env.OPENCHAMBER_SERVICE_TOKEN;
http.createServer((req, res) => {
  req.on("error", () => {
    try {
      res.destroy();
    } catch {}
  });
  if (!token || req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(401).end();
    return;
  }
  const pathname = new URL(req.url ?? "/", "http://x").pathname;
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > 1048576) {
    res.writeHead(413).end();
    req.destroy();
    return;
  }
  let raw = "";
  let bytes = 0;
  req.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes > 1048576) {
      res.writeHead(413).end();
      req.destroy();
      return;
    }
    raw += chunk;
  });
  req.on("end", () => {
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {}
    let answer;
    try {
      answer = route(pathname, body);
    } catch (e) {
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
setInterval(maybeSync, 30000).unref();
