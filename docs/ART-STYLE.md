# The Gilded Flagon — Art Style Guide (v1)

One source of truth for every pixel in the tavern. The lead judges cohesion
against this file; the contact sheet (`assets/contact-sheet.png`) shows the kit
as built.

## Look

16-bit era pixel art (SNES tavern, not 8-bit). Crisp, hard-edged pixels with
**zero anti-aliasing** and no soft gradients — shading is flat 2–3 tone
stepping. A single warm light source from the upper left (hearth glow). Thin
1px dark-brown outlines (`#241A12`) on characters, icons and decor silhouettes
so they read on any background. Cozy, warm, and a wink of humor: everyone in
the tavern looks like they are having a good time.

## Palette (hex)

Core tavern warm set — the kit is built from roughly these, plus small era tints:

| Token | Hex | Use |
| --- | --- | --- |
| key-magenta | `#FF00FF` | generation chroma key ONLY — never inside art |
| outline | `#241A12` | 1px outlines, eyes, dark crevices |
| oak-dark | `#4A3118` | wood shadow, beams |
| oak | `#6B4A2B` | wood body, barrels, frames |
| oak-light | `#8F6A3F` | wood highlight |
| parchment | `#F2E3C2` | parchment, aprons, cream cloth |
| parchment-dark | `#E0C9A0` | parchment shadow |
| amber | `#E8A33D` | the house gold, ale, candle wax |
| gold-bright | `#FFD86B` | coin/flagon highlight, gems |
| gold-deep | `#B87A2A` | gold shadow, bronze |
| ember | `#D96C2C` | fire, embers, banners |
| ember-deep | `#A64B1E` | fire shadow, rust |
| pine-dark | `#2E4034` | deep green, foliage shadow |
| pine | `#4A6B4F` | green clothing, leaves |
| candle | `#FFE9A8` | flame, glows, sparks |
| flagon-red | `#B33A3A` | hearts, banners, tomatoes |
| night-indigo | `#26324B` | night sky, cool shadows |
| moon-silver | `#C9D6E8` | moonlight, steel, ghost |
| stone | `#7A7466` | walls, road, masonry |
| stone-dark | `#4F4A40` | stone shadow |
| skin-1 | `#E8B98A` | skin tone |
| skin-2 | `#C68B59` | skin tone |
| skin-3 | `#8A5A34` | skin tone |
| violet | `#6B4FA6` | bard/royal accents (never magenta) |

Rules: ≤7 colors per small sprite; skin tones vary across staff/patrons;
magenta and pink clothing are banned (chroma-key safety); violet is the only
"cool purple".

## Generation + post rules

- Sheets are generated on flat solid `#FF00FF`, no shadows/lines/text on the
  background.
- `scripts/build-assets.mjs` strips magenta (with tolerance), trims each cell
  to its content box, nearest-neighbor downscales to exact target pixels, and
  writes true-alpha PNGs. Nothing enters the manifest that is not pixel-exact.
- Frames are stacked **vertically** in every strip (`h = frameH × frames`).
- Output is always the exact target size; the panel draws unscaled (`imageRendering:
  pixelated`, integer zoom).

## Per-group specs

| Group | Targets | Notes |
| --- | --- | --- |
| `bg.era.*` | 320×180, 7 files | one cozy tavern scene per era, interior+window or exterior, full alpha off, warm light upper-left, era-tinted |
| `facade.stage1..5` | 96×96 | the SAME tavern growing: lean lean-to → timber house → two-story + sign → market-town hall → gilded flagship; shared footprint, growth reads left-to-right |
| `staff.*` | 16×24, 2-frame idle, ×10 | full body, feet on baseline, frames differ by a 1px bob / blink / arm swing, fps 2, anchor [0.5,1] |
| `patron.*` | 16×24, 2-frame idle, ×12 | same rig as staff, silhouettes readable at 100% zoom, fps 2, anchor [0.5,1] |
| `icon.*` | 16×16, ×23 | single object, centered, 1px outline, strong silhouette, anchor [0.5,0.5] |
| `fx.*` | 16×16, 4-frame, ×5 | sparkle, coin-burst, heart-float, zzz, smoke; fps 6, anchor [0.5,0.5] |
| `dec.*` | 16×16, ×10 | placeable decor, bottom-anchored props, anchor [0.5,1] |
| `ui.*` | parchment 48×48, oak-frame 48×48 (9-slice sources), button 64×20 normal+pressed, ribbon 96×24, bars 96×16 wood+gold | flat oak+parchment, gold corner studs on frames |
| `golden.flagon` / `golden.shimmer` | 16×16 + 4-frame 16×16 | the star of the show: gleaming tankard, sparkle sweep, fps 6 |

All atlas coordinates and frame metadata live in `assets/asset-manifest.json`
(`format: 1, px: 16`) — the panel never hardcodes pixel positions.
