# Jarvitsu · Move Study 3D (prototype)

Static, self-contained web prototype that plays GrappleMap technique transitions as stylised 3D
mannequins with step cues locked to the animation clock.

    cd web-prototype && python3 -m http.server 8377   # then open http://localhost:8377

Deploy by serving this folder as-is (no build step, no network requests at runtime; Three.js is vendored
in `vendor/`). Only `index.html`, `styles.css`, `app.js`, `stage.js`, `data/`, `vendor/`, `assets/` are needed
at runtime; `tools/` is offline tooling.

## Files

| Path | What |
| --- | --- |
| `index.html`, `styles.css` | Layout (mobile-first, desktop two-column from 900 px) |
| `app.js` | Playback clock, Catmull-Rom sampling, scrubber, cue sync |
| `stage.js` | Three.js scene: mannequins, mat, lights, camera presets |
| `data/moves.js` | Generated keyframes + cues (do not edit; regenerate) |
| `tools/gm-decode.mjs` | JS port of the GrappleMap.txt parser (`src/persistence.cpp`, `src/positions.cpp`) |
| `tools/moves.config.mjs` | Which transitions make up each move, and the cue text / keyframe ranges |
| `tools/build-data.mjs` | Chains transitions and writes `data/moves.js`; with `--app <igm-combined>` also the Jarvitsu app's per-move JSON (`public/gm3d/<id>.json`) and its index (`web/gm3d/index.ts`, `skeleton.js`) |
| `tools/verify.mjs` | Decoder sanity checks (round trip, limb lengths, mat contact) and the per-move gate: finite coords, seam < 10 mm, limb deviation < 6 cm, white starts on top, cues inside the clip; `--app <dir>` also checks the exported files are current |
| `tools/build-combos.mjs` | Combo / counter / hidden-bridge links for the catalog: graph search (0-2 transitions, attacker tracked) plus pose similarity over all 601 positions (yaw + mat translation + mirror / player swap alignment). Writes `<app>/public/gm3d/combos.json`; run automatically by `build-data.mjs --app` |
| `tools/explore.mjs`, `near.mjs`, `analyze.mjs` | Search the graph / inspect contacts per keyframe |
| `tools/shots.mjs`, `sheet.py` | Headless-Chromium screenshots and contact sheets |
| `tools/test-ui.mjs` | In-browser checks: cue / marker / scrubber lockstep, cue tap, scrub, views, zoom, no external requests |

    node tools/verify.mjs          # decoder checks
    node tools/explore.mjs kimura  # find positions / transitions by regex
    node tools/build-data.mjs      # regenerate data/moves.js
    # whole Jarvitsu catalog, one command (build + export + verify):
    node tools/build-data.mjs --app /workspace/igm-combined && node tools/verify.mjs --app /workspace/igm-combined
    # browser tools need playwright-core installed somewhere outside the repo and a server on :8377
    NODE_PATH=/path/to/node_modules node tools/test-ui.mjs

## How sync works

One float `t` (keyframe units) is the only clock. Every animation frame, `draw()` derives the pose, the
scrubber position, the passed markers, the active cue and that cue's progress line from `t`. Cue ranges are
keyframe indices from `tools/moves.config.mjs`, so a cue boundary is always exactly a GrappleMap keyframe.

## Data

Animation data comes from `GrappleMap.txt` (public domain, Eelis/GrappleMap). Coordinates are metres, y up,
mat at y = 0, 23 joints per player. Three.js is MIT (`vendor/THREE-LICENSE`).
