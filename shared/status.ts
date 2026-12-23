// Work Status rows. Built PURELY from local state + the last village cache:
// GET /status never touches the network, so it answers in milliseconds.
import { K, EVENTS } from "../data/tavern.ts";
import {
  effectiveMood, fmt, patrons, totalCps,
  type GameState,
} from "./engine.ts";
import type { VillageCache } from "./village.ts";

export interface WelcomeBack { at: number; secs: number; coins: number; note?: string }

export interface StatusButton {
  kind: "button"; id: string; label: string; variant?: "primary" | "outline" | "danger";
}
export interface StatusLine {
  kind: "line"; id: string; label: string; dot?: string; value?: string;
  content?: { kind: "bar"; value: number }; actions?: StatusButton[];
}
export interface StatusNote { kind: "note"; id: string; text: string; tone?: string }
export type StatusRow = StatusLine | StatusNote;

function minsLeft(until: number, now: number): string {
  const m = Math.max(0, Math.ceil((until - now) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

export function buildStatusRows(
  state: GameState, cache: VillageCache | null, now: number,
  opts: { welcome?: WelcomeBack | null } = {},
): { rows: StatusRow[] } {
  const rows: StatusRow[] = [];
  const cps = totalCps(state, now);
  const mood = Math.round(effectiveMood(state, now));

  rows.push({
    kind: "line", id: "coins", label: "Coins", dot: "success",
    value: `${fmt(state.coins)} · ${fmt(cps)}/s`,
    content: { kind: "bar", value: cps > 0 ? Math.min(100, (state.tipPool / (cps * 30 + 1)) * 100) : 0 },
    actions: [
      { kind: "button", id: "collectTips", label: "Collect tips", variant: "primary" },
      { kind: "button", id: "open", label: "Open", variant: "outline" },
    ],
  });
  rows.push({
    kind: "line", id: "mood", label: "Mood", dot: mood >= 70 ? "success" : mood >= 40 ? "warning" : "error",
    value: `${mood}% · ${patrons(state)} patrons`,
    content: { kind: "bar", value: mood },
  });

  const buffs = state.buffs.filter((b) => b.until > now).slice(0, 3);
  for (const b of buffs) {
    rows.push({
      kind: "line", id: `buff-${b.id}`, label: b.label, dot: "info", value: minsLeft(b.until, now),
    });
  }
  if (buffs.length > 3) {
    rows.push({ kind: "note", id: "buff-more", text: `+${buffs.length - 3} more good things happening.`, tone: "muted" });
  }

  if (state.flagon.active) {
    rows.push({
      kind: "line", id: "flagon", label: "Golden Flagon!", dot: "success",
      value: "floating through — catch it!",
      actions: [{ kind: "button", id: "open", label: "Open", variant: "primary" }],
    });
  }

  if (state.pendingEvent) {
    const ev = EVENTS.find((e) => e.id === state.pendingEvent?.id);
    rows.push({ kind: "note", id: "event", text: `${ev?.name ?? "A commotion!"} — choose in the tavern.`, tone: "warning" });
  }

  if (opts.welcome && now - opts.welcome.at < 10 * 60_000) {
    const w = opts.welcome;
    const hrs = Math.floor(w.secs / 3600);
    const mins = Math.floor((w.secs % 3600) / 60);
    rows.push({
      kind: "note", id: "welcome", tone: "info",
      text: w.note
        ? `🕯️ ${w.note}`
        : `Welcome back, keeper! Your staff earned ${fmt(w.coins)} coins over ${hrs > 0 ? `${hrs}h ` : ""}${mins}m.`,
    });
  }

  if (cache?.festival) {
    const total = Object.values(cache.festival.contributions ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const pct = cache.festival.target > 0 ? Math.min(100, (total / cache.festival.target) * 100) : 0;
    rows.push({
      kind: "line", id: "festival", label: "Village Festival", dot: pct >= 100 ? "success" : "info",
      value: `${Math.floor(pct)}% of ${fmt(cache.festival.target)}`,
      content: { kind: "bar", value: pct },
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

export const STATUS_CACHE_MS = K.villageCacheMs;
