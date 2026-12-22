// Journal: quest/achievement predicates and the scan that pays gems once.
import { QUESTS, ACHIEVEMENTS, STAFF, ERAS, type QuestDef, type AchievementDef } from "../data/tavern.ts";
import type { GameState } from "./engine.ts";

const staffTotal = (s: GameState) => Object.values(s.staff).reduce((a, b) => a + b, 0);
const upgradeLevels = (s: GameState) => Object.values(s.upgrades).reduce((a, b) => a + b, 0);
const staffTiers = (s: GameState) => STAFF.filter((st) => (s.staff[st.id] ?? 0) > 0).length;
const erasUnlocked = (s: GameState) => ERAS.filter((e) => s.renown >= e.renown).length;

export function questDone(s: GameState, id: string): boolean {
  switch (id) {
    case "q_first_coin": return s.lifetime >= 1;
    case "q_first_hire": return staffTotal(s) >= 1;
    case "q_tap_10": return s.counts.taps >= 10;
    case "q_barkeep_5": return (s.staff.barkeep ?? 0) >= 5;
    case "q_first_upgrade": return upgradeLevels(s) >= 1;
    case "q_coins_1k": return s.lifetime >= 1e3;
    case "q_wench": return (s.staff.wench ?? 0) >= 1;
    case "q_mood_80": return s.mood >= 80;
    case "q_tap_100": return s.counts.taps >= 100;
    case "q_staff_25": return staffTotal(s) >= 25;
    case "q_coins_100k": return s.lifetime >= 1e5;
    case "q_cook": return (s.staff.cook ?? 0) >= 1;
    case "q_event": return s.counts.events >= 1;
    case "q_tip_neighbor": return s.counts.tipsSent >= 1;
    case "q_send_ale": return s.counts.alesSent >= 1;
    case "q_decor_3": return (s.upgrades.decor ?? 0) >= 3;
    case "q_coins_10m": return s.lifetime >= 1e7;
    case "q_brewer": return (s.staff.brewer ?? 0) >= 1;
    case "q_first_prestige": return s.chapters >= 1;
    case "q_renown_10": return s.renown >= 10;
    default: return false;
  }
}

const FIRST_HIRE_ACH: Record<string, string> = {
  barkeep: "a_first_barkeep", wench: "a_first_wench", cook: "a_first_cook",
  brewer: "a_first_brewer", bard: "a_first_bard", stable: "a_first_stable",
  chambermaid: "a_first_chambermaid", jester: "a_first_jester", chef: "a_first_chef",
  alchemist: "a_first_alchemist",
};

export function achievementDone(s: GameState, id: string): boolean {
  const hireKey = Object.keys(FIRST_HIRE_ACH).find((k) => FIRST_HIRE_ACH[k] === id);
  if (hireKey) return (s.staff[hireKey] ?? 0) >= 1;
  switch (id) {
    case "a_barkeep_25": return (s.staff.barkeep ?? 0) >= 25;
    case "a_wench_25": return (s.staff.wench ?? 0) >= 25;
    case "a_cook_25": return (s.staff.cook ?? 0) >= 25;
    case "a_brewer_25": return (s.staff.brewer ?? 0) >= 25;
    case "a_bard_25": return (s.staff.bard ?? 0) >= 25;
    case "a_staff_100": return staffTotal(s) >= 100;
    case "a_tap_100": return s.counts.taps >= 100;
    case "a_tap_1k": return s.counts.taps >= 1e3;
    case "a_tap_10k": return s.counts.taps >= 1e4;
    case "a_tap_100k": return s.counts.taps >= 1e5;
    case "a_wealth_1k": return s.lifetime >= 1e3;
    case "a_wealth_1m": return s.lifetime >= 1e6;
    case "a_wealth_1b": return s.lifetime >= 1e9;
    case "a_wealth_1t": return s.lifetime >= 1e12;
    case "a_wealth_1qa": return s.lifetime >= 1e15;
    case "a_first_upgrade": return upgradeLevels(s) >= 1;
    case "a_upgrade_5": return Object.values(s.upgrades).some((l) => l >= 5);
    case "a_upgrade_10": return Object.values(s.upgrades).some((l) => l >= 10);
    case "a_upgrade_all": return Object.keys(s.upgrades).length >= 10 && Object.values(s.upgrades).every((l) => l >= 1);
    case "a_upgrade_50": return upgradeLevels(s) >= 50;
    case "a_mood_90": return s.mood >= 90;
    case "a_mood_100": return s.mood >= 100;
    case "a_event_1": return s.counts.events >= 1;
    case "a_event_10": return s.counts.events >= 10;
    case "a_event_25": return s.counts.events >= 25;
    case "a_flagon_1": return s.counts.flagonTaps >= 1;
    case "a_flagon_10": return s.counts.flagonTaps >= 10;
    case "a_flagon_50": return s.counts.flagonTaps >= 50;
    case "a_prestige_1": return s.chapters >= 1;
    case "a_prestige_5": return s.chapters >= 5;
    case "a_prestige_25": return s.chapters >= 25;
    case "a_renown_10": return s.renown >= 10;
    case "a_renown_50": return s.renown >= 50;
    case "a_renown_250": return s.renown >= 250;
    case "a_renown_1000": return s.renown >= 1e3;
    case "a_renown_4000": return s.renown >= 4e3;
    case "a_renown_15000": return s.renown >= 1.5e4;
    case "a_renown_60000": return s.renown >= 6e4;
    case "a_era_2": return erasUnlocked(s) >= 2;
    case "a_era_4": return erasUnlocked(s) >= 4;
    case "a_era_7": return erasUnlocked(s) >= 7;
    case "a_village_publish": return s.counts.published >= 1;
    case "a_village_tip": return s.counts.tipsSent >= 1;
    case "a_village_ale": return s.counts.alesSent >= 1;
    case "a_village_gift": return s.counts.giftsCollected >= 1;
    case "a_village_visit": return s.counts.visits >= 5;
    case "a_festival_join": return s.counts.festivals >= 1;
    case "a_festival_done": return s.counts.festivalsDone >= 1;
    case "a_streak_3": return s.counts.streakMax >= 3;
    case "a_streak_7": return s.counts.streakMax >= 7;
    case "a_streak_30": return s.counts.streakMax >= 30;
    case "a_gems_10": return s.gems >= 10;
    case "a_gems_100": return s.gems >= 100;
    case "a_gems_1000": return s.gems >= 1e3;
    case "a_decor_buy": return s.counts.decorBuys >= 1;
    case "a_all_staff": return staffTiers(s) >= STAFF.length;
    default: return false;
  }
}

export function journalDefs(): { quests: QuestDef[]; achievements: AchievementDef[] } {
  return { quests: QUESTS, achievements: ACHIEVEMENTS };
}
