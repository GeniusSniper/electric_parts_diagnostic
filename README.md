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
- **Demo board** — a built-in sample phone logic board so you can explore with no files.

## Supported file formats

| Format | Extension | Notes |
|---|---|---|
| Eagle board | `.brd` (XML) | parts, pads, nets, outline |
| KiCad PCB | `.kicad_pcb` | footprints, pads, nets, edge cuts |
| Boardview (repair) | `.brd`, `.bdv` | ASCII `BRDOUT/NETS/PARTS/PINS` format, incl. the obfuscated binary variant |
| Schematic PDF | `.pdf` | rendered with PDF.js; text search needs vector (non-scanned) PDFs |

Binary CAD formats (Allegro/OrCAD `.brd`, Gerbers) are proprietary/unsupported — export
to one of the formats above (OpenBoardView-compatible files work).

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
