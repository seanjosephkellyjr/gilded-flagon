// The Gilded Flagon — all game numbers in one data file. The engine reads this.
// Names are flavor; nothing gameplay-relevant is hardcoded elsewhere.

export type StaffDef = {
  id: string;
  name: string;
  cps: number;
  baseCost: number;
  desc: string;
};

export type UpgradeDef = {
  id: string;
  name: string;
  baseCost: number;
  growth: number; // cost = baseCost * growth^level
  max: number;
  desc: string;
  moodPerLevel?: number; // mood points granted on purchase
  patronPerLevel?: number;
  offlineCapPerLevel?: number; // hours
  tipPerLevel?: number; // flat tap-value bonus
  gemFindPerLevel?: number; // fraction
  appliesTo?: string[]; // staff ids this upgrade doubles (×2 per level, branch-only)
};

export type EraDef = {
  id: string;
  name: string;
  renown: number; // unlock threshold (lifetime renown)
  desc: string;
  palette: { wall: string; floor: string; trim: string; sky: string; accent: string };
  bonus: { coins?: number; staff?: Record<string, number> };
};

export type RelicDef = {
  id: string;
  name: string;
  desc: string;
  baseCost: number; // renown
  growth: number;
  max: number;
};

export type GemItemDef = {
  id: string;
  name: string;
  desc: string;
  gem: number;
  kind: "boost" | "decor";
  boost?: "frenzy15" | "fillTips" | "mood15";
  moodBonus?: number; // decor: mood on purchase
};

export type QuestDef = { id: string; name: string; desc: string; gem: number };
export type AchievementDef = { id: string; name: string; desc: string; gem: number };

export type EventDef = {
  id: string;
  name: string;
  text: string;
  kind: "auto" | "choice";
  choices?: { id: string; label: string }[];
};

export const K = {
  costGrowth: 1.18, // staff cost = baseCost * 1.18^owned
  offlineCapHours: 8,
  moodDriftPerHour: 1, // toward 50
  moodFloor: 50, // drift target
  moodMultBase: 0.5, // mult = 0.5 + mood/200
  tapBase: 1,
  tapCpsShare: 0.05, // tap also pays 5% of one second of cps
  tapCapShare: 0.1, // a tap never pays more than 10% of the cheapest next purchase
  eventBountyCapShare: 0.25, // event bounties capped at 25% of the cheapest next purchase
  prestigeGateMinGain: 10, // a new chapter must bring at least this much Renown...
  prestigeGateShare: 0.5, // ...or at least 50% of Renown already held
  tipRatePerPatron: 0.2, // passive tip pool per second per patron
  tipOfflineShare: 0.5,
  eventMinMin: 20,
  eventMaxMin: 60,
  flagonMinMin: 30,
  flagonMaxMin: 90,
  flagonLifeSec: 90,
  flagonBountySec: 180, // bounty = this many seconds of cps, min 25
  frenzySec: 300,
  festivalBaseTarget: 100000,
  festivalGrowth: 1.5, // per week
  week0Ms: 1736121600000, // 2025-01-06T00:00:00Z — festival week 0 (a Monday)
  weekMs: 7 * 86_400_000,
  festivalGemReward: 25,
  festivalFrenzySec: 600,
  tipGiveBase: 50, // tip = max(base, 0.5% of wealth)
  tipGiveShare: 0.005,
  tipGiverMood: 2, // +2% mood for an hour (buff)
  aleFrenzySec: 300,
  dailyGemBase: 2,
  dailyGemStreakStep: 1,
  chestDay: 7,
  chestGems: 25,
  chestCoinSecs: 600, // chest coin = 10 minutes of income
  villageCacheMs: 15 * 60 * 1000,
  defaultRepo: "seanjosephkellyjr/gilded-flagon",
  summaryV: 1,
};

export const STAFF: StaffDef[] = [
  { id: "barkeep", name: "Barkeep", cps: 1, baseCost: 20, desc: "Pours. Nods knowingly." },
  { id: "wench", name: "Serving Wench", cps: 5, baseCost: 100, desc: "Two mugs per hand, a joke for each." },
  { id: "cook", name: "Cook", cps: 25, baseCost: 1100, desc: "The stew has a secret. It is butter." },
  { id: "brewer", name: "Brewer", cps: 120, baseCost: 12000, desc: "Ferments legends." },
  { id: "bard", name: "Bard", cps: 600, baseCost: 130000, desc: "Sings of your ale. Sings of YOUR ale." },
  { id: "stable", name: "Stable Hand", cps: 3000, baseCost: 1.4e6, desc: "Every destrier gets a bed." },
  { id: "chambermaid", name: "Chambermaid", cps: 15000, baseCost: 2e7, desc: "Turns down 200 rooms before dawn." },
  { id: "jester", name: "Jester", cps: 90000, baseCost: 3.3e8, desc: "Knock knock. Whose coin is that?" },
  { id: "chef", name: "Master Chef", cps: 550000, baseCost: 5.1e9, desc: "A soufflé that defies physics." },
  { id: "alchemist", name: "Alchemist", cps: 3.2e6, baseCost: 75e9, desc: "Transmutes hops into gold. Allegedly." },
];

export const UPGRADES: UpgradeDef[] = [
  { id: "hearth", name: "Hearth", baseCost: 500, growth: 4, max: 10, desc: "+3 Mood per level. A warm room spends freely.", moodPerLevel: 3 },
  { id: "tables", name: "Tables", baseCost: 2500, growth: 4, max: 10, desc: "+1 patron seat per level — more tips.", patronPerLevel: 1 },
  { id: "kegs", name: "Kegs", baseCost: 12000, growth: 4, max: 10, desc: "×2 Brewer income per level. Ale reserves for days.", appliesTo: ["brewer"] },
  { id: "sign", name: "Sign", baseCost: 60000, growth: 4, max: 10, desc: "×2 wave tips per level, +1 flat tip.", tipPerLevel: 1 },
  { id: "kitchen", name: "Kitchen", baseCost: 300000, growth: 4, max: 10, desc: "×2 Cook and Master Chef income per level.", appliesTo: ["cook", "chef"] },
  { id: "bardcircle", name: "Bard's Circle", baseCost: 1.5e6, growth: 4, max: 10, desc: "×2 Bard income per level, +2 Mood.", moodPerLevel: 2, appliesTo: ["bard"] },
  { id: "guestrooms", name: "Guest Rooms", baseCost: 8e6, growth: 4, max: 8, desc: "+1h offline cap per level.", offlineCapPerLevel: 1 },
  { id: "cellar", name: "Wine Cellar", baseCost: 4e7, growth: 4, max: 10, desc: "×2 Alchemist income per level. The vintage is you.", appliesTo: ["alchemist"] },
  { id: "stash", name: "Secret Stash", baseCost: 2e8, growth: 4, max: 10, desc: "+2% gem find per level.", gemFindPerLevel: 0.02 },
  { id: "decor", name: "Decor", baseCost: 50000, growth: 4, max: 10, desc: "+5 Mood per level.", moodPerLevel: 5 },
];

export const ERAS: EraDef[] = [
  { id: "crossroads", name: "Crossroads Inn", renown: 0, desc: "A muddy lane, a warm door.", palette: { wall: "#6b4a2f", floor: "#4a3520", trim: "#8a6a3f", sky: "#7a5a38", accent: "#e8c87a" }, bonus: {} },
  { id: "market", name: "Market Town", renown: 50, desc: "Stalls bellow, coins jingle.", palette: { wall: "#7a5533", floor: "#57402a", trim: "#a8823f", sky: "#8a6a45", accent: "#f0d080" }, bonus: { coins: 1000 } },
  { id: "capital", name: "Royal Capital", renown: 250, desc: "The King's own palate, at your bar.", palette: { wall: "#5a4670", floor: "#3e3050", trim: "#b090d0", sky: "#4a3a66", accent: "#ffd970" }, bonus: { staff: { barkeep: 10 } } },
  { id: "port", name: "Port City", renown: 1000, desc: "Salt air, tall ships, deep pockets.", palette: { wall: "#2f5a5a", floor: "#24403f", trim: "#7ab0a0", sky: "#3a6a72", accent: "#ffd07a" }, bonus: { coins: 25000, staff: { barkeep: 5 } } },
  { id: "mountain", name: "Mountain Pass", renown: 4000, desc: "Winds howl. The hearth does not care.", palette: { wall: "#4a4a55", floor: "#33333d", trim: "#8a8a99", sky: "#5a6472", accent: "#a8d8e8" }, bonus: { staff: { wench: 5 } } },
  { id: "elven", name: "Elven Wood", renown: 15000, desc: "Lanterns in the leaves. Wine in leaves.", palette: { wall: "#2f4a35", floor: "#233a28", trim: "#7ac090", sky: "#1f3a2e", accent: "#c8f0a0" }, bonus: { coins: 1e6 } },
  { id: "dragon", name: "Dragon Roost", renown: 60000, desc: "The last tavern at the edge of the sky.", palette: { wall: "#5a2f2f", floor: "#3d2222", trim: "#d08a50", sky: "#42202a", accent: "#ff9a4a" }, bonus: { coins: 1e7, staff: { barkeep: 10 } } },
];

export const RELICS: RelicDef[] = [
  { id: "abacus", name: "Abacus of Ambition", desc: "+10% all income, forever, per level.", baseCost: 2, growth: 1.6, max: 25 },
  { id: "ledger", name: "Offline Ledger", desc: "+4h offline earnings cap per level.", baseCost: 10, growth: 2.5, max: 2 },
  { id: "whisperer", name: "Flagon Whisperer", desc: "Golden Flagon visits 15% sooner per level.", baseCost: 8, growth: 2, max: 5 },
  { id: "prospector", name: "Prospector's Eye", desc: "+5% gem find chance per level.", baseCost: 6, growth: 1.8, max: 10 },
  { id: "crier", name: "Town Crier", desc: "+2 patrons per level.", baseCost: 4, growth: 1.7, max: 10 },
  { id: "legacies", name: "Legacies", desc: "+25% all income, forever, per level.", baseCost: 100, growth: 10, max: Number.POSITIVE_INFINITY },
];

export const GEM_ITEMS: GemItemDef[] = [
  { id: "frenzy15", name: "Frenzied Hour (short)", desc: "2× income for 15 minutes.", gem: 5, kind: "boost", boost: "frenzy15" },
  { id: "filltips", name: "Tip Jar Heist", desc: "Instantly fill the tip pool with 10 minutes of tips.", gem: 4, kind: "boost", boost: "fillTips" },
  { id: "perfume", name: "Rosewater Perfume", desc: "+15 Mood at once.", gem: 3, kind: "boost", boost: "mood15" },
  { id: "tapestry", name: "Tapestries", desc: "Hangs glory on the walls. +5 Mood.", gem: 8, kind: "decor", moodBonus: 5 },
  { id: "fountain", name: "Courtyard Fountain", desc: "Trickling water, zen patrons. +5 Mood.", gem: 15, kind: "decor", moodBonus: 5 },
  { id: "statue", name: "Golden Flagon Statue", desc: "It winks at you. +5 Mood.", gem: 40, kind: "decor", moodBonus: 5 },
];

export const QUESTS: QuestDef[] = [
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
  { id: "q_renown_10", name: "Name Known in Three Villages", desc: "Reach 10 Renown.", gem: 20 },
];

export const ACHIEVEMENTS: AchievementDef[] = [
  // first hire of each staff type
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
  // staff volume
  { id: "a_barkeep_25", name: "Barkeep Army", desc: "Own 25 Barkeeps.", gem: 5 },
  { id: "a_wench_25", name: "A Small Horde of Mugs", desc: "Own 25 Serving Wench.", gem: 8 },
  { id: "a_cook_25", name: "The Cooks' Guild", desc: "Own 25 Cooks.", gem: 12 },
  { id: "a_brewer_25", name: "River of Ale", desc: "Own 25 Brewers.", gem: 18 },
  { id: "a_bard_25", name: "The Lute Chorus", desc: "Own 25 Bards.", gem: 25 },
  { id: "a_staff_100", name: "A Small Town", desc: "Own 100 staff in total.", gem: 30 },
  // taps
  { id: "a_tap_100", name: "Sore Finger", desc: "Tap the tavern 100 times.", gem: 3 },
  { id: "a_tap_1k", name: "Patron Magnet", desc: "Tap the tavern 1,000 times.", gem: 10 },
  { id: "a_tap_10k", name: "Tap Legend", desc: "Tap the tavern 10,000 times.", gem: 40 },
  { id: "a_tap_100k", name: "The Prophecy", desc: "Tap the tavern 100,000 times.", gem: 150 },
  // wealth
  { id: "a_wealth_1k", name: "Comfortable", desc: "Earn 1,000 lifetime coins.", gem: 2 },
  { id: "a_wealth_1m", name: "Well Kept", desc: "Earn 1M lifetime coins.", gem: 10 },
  { id: "a_wealth_1b", name: "The Merchant Prince", desc: "Earn 1B lifetime coins.", gem: 50 },
  { id: "a_wealth_1t", name: "Rolling In It", desc: "Earn 1T lifetime coins.", gem: 200 },
  { id: "a_wealth_1qa", name: "Of All Existence", desc: "Earn 1Qa lifetime coins.", gem: 1000 },
  // upgrades
  { id: "a_first_upgrade", name: "Nailed It", desc: "Buy your first upgrade.", gem: 2 },
  { id: "a_upgrade_5", name: "Serial Improver", desc: "Reach level 5 on any upgrade.", gem: 10 },
  { id: "a_upgrade_10", name: "Perfectionist", desc: "Max out any upgrade.", gem: 30 },
  { id: "a_upgrade_all", name: "Every Corner", desc: "Own a level in all ten upgrades.", gem: 60 },
  { id: "a_upgrade_50", name: "The Renovation Saga", desc: "Own 50 upgrade levels in total.", gem: 80 },
  // mood
  { id: "a_mood_90", name: "Radiant Hearth", desc: "Reach 90% Mood.", gem: 10 },
  { id: "a_mood_100", name: "Peak Cosiness", desc: "Reach 100% Mood.", gem: 25 },
  // events & flagon
  { id: "a_event_1", name: "A Story For The Bards", desc: "See your first event.", gem: 3 },
  { id: "a_event_10", name: "Eventful", desc: "See 10 events.", gem: 15 },
  { id: "a_event_25", name: "Village Legend", desc: "See 25 events.", gem: 40 },
  { id: "a_flagon_1", name: "Golden Touch", desc: "Tap the Golden Flagon.", gem: 5 },
  { id: "a_flagon_10", name: "Flagon Friend", desc: "Tap the Golden Flagon 10 times.", gem: 20 },
  { id: "a_flagon_50", name: "It Likes You", desc: "Tap the Golden Flagon 50 times.", gem: 80 },
  // prestige & renown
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
  // eras
  { id: "a_era_2", name: "Market Days", desc: "Unlock the Market Town era.", gem: 10 },
  { id: "a_era_4", name: "Salt And Coin", desc: "Unlock the Port City era.", gem: 50 },
  { id: "a_era_7", name: "The Roost", desc: "Unlock the Dragon Roost era.", gem: 1000 },
  // village
  { id: "a_village_publish", name: "Open House", desc: "Publish your tavern to the village.", gem: 5 },
  { id: "a_village_tip", name: "Good Neighbour", desc: "Leave a tip at another tavern.", gem: 5 },
  { id: "a_village_ale", name: "Cheers", desc: "Send an ale to a neighbour.", gem: 5 },
  { id: "a_village_gift", name: "Surprise!", desc: "Collect an ale gift.", gem: 5 },
  { id: "a_village_visit", name: "Sightseer", desc: "Visit 5 taverns.", gem: 10 },
  { id: "a_festival_join", name: "One Of Us", desc: "Contribute to a Village Festival.", gem: 10 },
  { id: "a_festival_done", name: "Festival Hero", desc: "See a Village Festival goal met.", gem: 50 },
  // dailies & gems
  { id: "a_streak_3", name: "Three Days Running", desc: "Return-reward streak of 3 days.", gem: 8 },
  { id: "a_streak_7", name: "A Full Week", desc: "Return-reward streak of 7 days.", gem: 25 },
  { id: "a_streak_30", name: "The Regular", desc: "Return-reward streak of 30 days.", gem: 100 },
  { id: "a_gems_10", name: "Pocket Change", desc: "Hold 10 gems.", gem: 1 },
  { id: "a_gems_100", name: "Gem Hoard", desc: "Hold 100 gems.", gem: 20 },
  { id: "a_gems_1000", name: "The Coffers", desc: "Hold 1,000 gems.", gem: 200 },
  { id: "a_decor_buy", name: "Tasteful", desc: "Buy a decoration with gems.", gem: 5 },
  { id: "a_all_staff", name: "The Complete Roster", desc: "Own at least one of every staff type.", gem: 100 },
];

export const EVENTS: EventDef[] = [
  { id: "festival", name: "Market Festival!", text: "The market square overflows with people. Your casks weep ale.", kind: "auto" },
  {
    id: "rowdy", name: "Rowdy Night", kind: "choice",
    text: "A band of merry mercenaries has invaded. Their tabs, or your peace?",
    choices: [
      { id: "pour", label: "Pour freely (2× income 30 min, −10 Mood)" },
      { id: "cut", label: "Cut them off (+5 Mood)" },
    ],
  },
  {
    id: "envoy", name: "The King's Envoy", kind: "choice",
    text: "The King's Envoy demands a toast in the royal name. The purse is heavy; the politics, heavier.",
    choices: [
      { id: "toast", label: "Toast the King (big coin)" },
      { id: "refuse", label: "Politely refuse (+15 Mood)" },
    ],
  },
  {
    id: "rats", name: "Rat Proliferation", kind: "choice",
    text: "The rats have formed a union. Hire rat-catchers?",
    choices: [
      { id: "pay_small", label: "Pay the cheap crew (coin; risk −20 Mood)" },
      { id: "pay_big", label: "Pay the guild (more coin, +5 Mood)" },
    ],
  },
  { id: "minstrel", name: "Wandering Minstrel", text: "A minstrel sings of your ale until dawn. Everyone is delighted, including the minstrel.", kind: "auto" },
];

export const EVENT_WEIGHTS: Record<string, number> = {
  festival: 3, rowdy: 2, envoy: 2, rats: 2, minstrel: 3,
};
