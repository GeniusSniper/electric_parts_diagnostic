# ⚡ Electric Parts Diagnostic

A browser-based diagnostic workbench for PC motherboards and phone logic boards.
Load a schematic or board file, click any part to see **what it connects to** and the
**reading it should give on a healthy board**, then follow **guided diagnostic flows**
to find the fault.

**Live site:** https://geniussniper.github.io/electric_parts_diagnostic/

Everything runs 100% client-side — your files are parsed in the browser and never uploaded.

## Features

- **Board Viewer** — pan/zoom rendering of the PCB with every part and pin.
  Click a part or pin to see:
  - what kind of component it is and how to test it with a multimeter
  - every net it touches and every other part on those nets (clickable)
  - the expected voltage and diode-mode reading for recognized power rails
    (VCORE, PP1V8, VBUS, VBATT, backlight anode, …)
- **Schematic PDF Viewer** — open a schematic PDF, search any reference designator
  or net name across all pages, jump to matches with on-page highlighting.
- **Diagnostics** — step-by-step decision trees with real measurement points:
  - Desktop won't power on · No display / no POST · Finding a short on any rail
  - Laptop dead / not charging
  - Phone won't turn on · Phone not charging · Display dark / backlight out
  - USB port not working
- **Reference** — tables of power-rail specs and component testing methods.
- **Built-in demos** — a small demo phone board loads instantly on startup, and a real
  Dell Alienware Area-51M (LA-G881P) motherboard boardview + its 99-page schematic are one
  click away in the Demos menu, so the site is fully explorable with no files of your own.

## Supported file formats

| Format | Extension | Notes |
|---|---|---|
| Eagle board | `.brd` (XML) | parts, pads, nets, outline |
| KiCad PCB | `.kicad_pcb` | footprints, pads, nets, edge cuts (KiCad ≤9 and 10 output) |
| GENCAD 1.4 | `.cad` | full parts/pins/nets — the format many repair boardviews ship in |
| Boardview (repair) | `.brd`, `.bdv` | ASCII `BRDOUT/NETS/PARTS/PINS` format, incl. the obfuscated binary variant |
| Schematic PDF | `.pdf` | rendered with PDF.js (vendored); wheel-zoom at cursor, drag-pan, cross-page search with match navigation |

**Cadence Allegro binary `.brd`** files (common for leaked laptop boards) are detected and
reported with a conversion path: KiCad 10+ imports them (`kicad-cli pcb import --format auto`),
then load the resulting `.kicad_pcb` here.

A small demo phone board loads on startup so the page is instantly interactive. The
**Demos menu** additionally offers a real board: the **Dell Alienware Area-51M (LA-G881P)**
motherboard boardview (2,742 parts, 2,047 nets), its 99-page searchable schematic, and
TOP/BOTTOM component-placement PDFs (all in `examples/`).
URL parameters work too: `?load=<file-url>&q=<search>`.

## Run locally

No build step. Serve the folder with any static server:

```bash
python -m http.server 8000
# or: npx serve
```

then open http://localhost:8000. (Opening `index.html` directly via `file://` also works
for everything except PDF.js worker loading in some browsers.)

## Deploying

Pushing to `main` triggers `.github/workflows/pages.yml`, which publishes the repo root
to GitHub Pages automatically.

## Safety

This is a study/repair aid, not a service manual. Never work on mains-side circuits or
open power supplies unless qualified; disconnect batteries before removing connectors;
current-limit any voltage injection.
