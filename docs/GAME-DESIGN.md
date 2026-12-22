# The Gilded Flagon — Game Design (v1)

> Cozy, warm, lightly humorous medieval tavern-keeping **idle game**, distributed as an
> OpenChamber extension. Goal: become the greatest, wealthiest tavern keeper in all of
> existence. You play it *while working* — close OpenChamber, come back hours or days
> later, and your tavern kept earning without you.

All game numbers live in one data file (`data/tavern.ts`). Staff names are flavor; the
engine reads the data. Nothing in the engine hardcodes a coin value.

---

## 1. Core loop: coins per second

Income per second comes from three sources:

```
cps = staffIncome × moodMult × upgradeMults × renownMult × eraBonus × eventMults × giftMult
```

- **Staff** produce base coins/second (see table).
- **Active taps** — the player taps the tavern scene; patrons tip. Each tip pops a
  floating `+N` text. Tap value scales with your tavern (`tapBase + cps × tapCpsShare`).
- **The Golden Flagon** — a golden sprite that drifts across the panel every 30–90
  minutes (more often with renown). Tapping it pays a **coin bounty** (a chunk of
  current income) or starts a **2× frenzy** for 5 minutes, chosen at random.

### Staff

Cost of the *n-th* hire: `baseCost × 1.15^owned` (rounded up).

| # | Staff         | Base cps | Base cost |
|---|---------------|----------|-----------|
| 1 | Barkeep       | 1/s      | 15        |
| 2 | Serving Wench | 5/s      | 100       |
| 3 | Cook          | 25/s     | 1,100     |
| 4 | Brewer        | 120/s    | 12,000    |
| 5 | Bard          | 600/s    | 130,000   |
| 6 | Stable Hand   | 3,000/s  | 1.4M      |
| 7 | Chambermaid   | 15,000/s | 20M       |
| 8 | Jester        | 90,000/s | 330M      |
| 9 | Master Chef   | 550,000/s| 5.1B      |
| 10| Alchemist     | 3.2M/s   | 75B       |

### Upgrades

Each upgrade level **multiplies all income by ×2**. Cost = `baseCost × costGrowth^level`.
Some levels also do side effects noted below.

| Upgrade        | Base cost | Notes                                   |
|----------------|-----------|-----------------------------------------|
| Hearth         | 500       | Warmth: +3% Mood per level              |
| Tables         | 2,500     | More seats: +1 patron slot per level    |
| Kegs           | 12,000    | Ale reserves                            |
| Sign           | 60,000    | Draw a crowd: +1 tip value per level    |
| Kitchen        | 300,000   | Hot plates                              |
| Bard's Circle  | 1.5M      | +2% Mood per level                      |
| Guest Rooms    | 8M        | +1h offline cap per level (max +8h)     |
| Wine Cellar    | 40M       | Fine vintages                           |
| Secret Stash   | 200M      | +2% gem find chance per level           |
| Decor          | 50,000    | Garlands, rushes, stained glass: +5% Mood per level |

**Mood (0–100%)** multiplies income (`0.5 + mood/200`, so 100% mood = ×1.0, 0% = ×0.5).
Mood is raised by decor, upgrades (Hearth, Bard's Circle), events, gifting, ale, and
tips sent to neighbours; it drifts slowly down (−1 pt per hour) toward 50% so the
player keeps tending it. Patrons visibly sit and drink in the scene: patron count =
2 + Tables + staff tiers owned (capped by seats).

## 2. Offline earnings

The engine computes income from **timestamps, never timers** — the service process is
asleep most of the time and that is fine.

- Staff keep earning while the app is closed, capped at **8 hours** (extendable:
  Guest Rooms +1h/level, renown-shop `Offline Ledger` +4h).
- Returning opens a **“Welcome back, keeper!”** modal with the earnings breakdown:
  time away, coins earned, gifts received, event that happened, dailies.
- Mood keeps drifting offline. Taps and events do not fire offline (the Golden Flagon
  never visits an empty room).

## 3. Random events (while the app is open)

Every **20–60 min** (random) one fires; a toast appears, choice events pause for a click:

| Event              | Effect                                                            |
|--------------------|-------------------------------------------------------------------|
| Market Festival    | 2× income for 10 minutes                                          |
| Rowdy Night        | **Choice:** let them drink (2× for 30 min, −10 mood) / cut them off (+5 mood, no bonus) |
| King's Envoy       | **Choice:** toast the King (+big coin) / refuse (+15 mood)        |
| Rat Proliferation  | Spend coin to hire rat-catchers (choice: pay small / pay big; small risks −20 mood) |
| Wandering Minstrel | Free mood boost (+20)                                             |

## 4. Dailies, Journal, Gems

- **Return-reward streak**: returning on a new day pays a gem bonus that grows with the
  streak; day 7 pays a **chest** (25 gems + a coin sack). Missing a day resets the streak.
- **Journal**: ~20 quests (guided first-hour goals: “hire 5 Barkeeps”, “reach 1K coins”
  …) and ~60 achievements (hiring, upgrading, tapping, events, prestige, village) all
  paying **Gems**.
- **Gems** are earned, **never bought**. The gem shop sells cosmetic decorations and
  timed boosts (15-min 2×, instant tip-pool fill, mood perfume).

## 5. Prestige — “Begin a New Chapter”

Reset the chapter's coins, staff and upgrades in exchange for:

```
renown = floor( sqrt( lifetimeCoinsThisChapter / 1_000_000 ) )
```

**Renown shop** (permanent, spend renown): +% all income (+10%/level), offline-cap
extend, Golden Flagon frequency +, gem find +, patrons +.

**Eras** unlock at renown thresholds and **re-theme the tavern** (new palette + start
bonus of coins/staff each):

| Era            | Renown | Start bonus                  |
|----------------|--------|------------------------------|
| Crossroads Inn | 0      | —                            |
| Market Town    | 50     | 1,000 coins                  |
| Royal Capital  | 250    | 10 Barkeeps                  |
| Port City      | 1,000  | 25,000 coins + 5 Barkeeps    |
| Mountain Pass  | 4,000  | 5 Serving Wench              |
| Elven Wood     | 15,000 | 1M coins                     |
| Dragon Roost   | 60,000 | 10M coins + 10 Barkeeps      |

## 6. The Village (multiplayer, no server)

Players share a village through this game's **public GitHub repo** — no server, no
database. (The repo ships seeded; see README.)

- Player id = their GitHub login (`gh api user`, cached in state). Tavern display name
  set in the panel.
- **Publish** `village/taverns/<login>.json` via `gh api contents` PUT (GET current sha
  first, else create). Summary: `{v,name,era,wealth,mood,staff:{counts},decor,lastSeen}`.
- **Pull** (no auth needed): `GET /repos/<repo>/contents/village/taverns` + each raw
  file. Cached 15 min; degrades gracefully when offline (stale cache + note).
- **Features**
  - **Leaderboard** by wealth.
  - **Visit** — render their tavern scene read-only from their summary (staff counts,
    era, decor).
  - **Leave a tip** — small coin; recipient gets the coin bonus, giver gets +2% mood
    for an hour.
  - **Send an Ale** — recipient gets a 5-minute 2×; written to
    `village/gifts/<login>/<from>-<ts>.json`, collected **and deleted** on their next
    sync (collect is idempotent — the gift id list in state guards re-collection).
  - **Village Festival** — weekly shared goal in `village/world/festival.json`
    `{weekStart, target, contributions:{login:coins}}`. Target auto-scales per week;
    when the goal is met, everyone is rewarded (gems + a 10-min 2×). Contributions
    merge read-modify-write, best-effort.
- Repo default: `seanjosephkellyjr/gilded-flagon`, overridable in settings (stored in
  state). No write access ⇒ **read-only village** with a friendly note.
- Dev/tests: `OPENCHAMBER_TAVERN_VILLAGE_DRY_RUN=1` logs pushes instead of performing
  them.

## 7. Technical shape (summary — see code for detail)

- **Service** (`service/main.js`): node http on 127.0.0.1 + bearer token, `/health`,
  permissions `exec ["git","gh"]`, `keepRunning:false`, no schedule. Income computed
  from timestamps at every read/tick. State in `~/.openchamber-extensions/gilded-flagon/*.json`,
  atomic writes (tmp+rename), schema version + migration hook. Routes:
  `/health /status /state /action /village /settings`.
- **Status section**: ≤16 app-drawn rows — coins +/s (bar), mood & patrons, active
  event/buffs, festival progress, buttons *Collect tips* / *Open*.
- **Panel** (`panel/index.html`): canvas pixel scene (`image-rendering: pixelated`),
  one RAF loop paused when hidden, `drawImage` from preloaded sheets, no libraries
  beyond the SDK. Tabs: Tavern / Staff / Upgrades / Journal / Village / Chronicles.
  Touch-friendly (44px targets, works at 360px and at rail width). Theme: parchment +
  oak, host theme vars where sensible. `?demo=1` runs fully against an in-page mock.
- **Sprites**: `panel/assets/asset-manifest.json` `{format:1,px:16,assets:[{name,file,
  x,y,w,h,frames,frameW,frameH,fps,anchor}]}`. Missing assets draw procedural colored
  placeholders (rect + label) so the game is fully playable with no art.
