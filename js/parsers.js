/* ============================================================
 * parsers.js — reads board files into one unified model:
 *   {
 *     format, name,
 *     outline: [{x1,y1,x2,y2}],           // board edge segments
 *     parts:   [{ref, value, package, side, x, y,
 *                 pins:[{name, x, y, net}]}]
 *   }
 * Supported:
 *   - Eagle .brd            (XML)
 *   - KiCad  .kicad_pcb     (s-expression)
 *   - Boardview .brd/.bdv   (ASCII BRDOUT/NETS/PARTS/PINS, incl.
 *                            the XOR-obfuscated binary variant)
 * ============================================================ */

const Parsers = (() => {

  /* ================= Eagle XML ================= */

  function parseEagle(text, name) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror") || !doc.querySelector("board")) return null;

    // package library: pkgKey -> [{name,x,y}]
    const packages = {};
    doc.querySelectorAll("libraries > library").forEach(lib => {
      const libName = lib.getAttribute("name") || "";
      lib.querySelectorAll("packages > package").forEach(pkg => {
        const pads = [];
        pkg.querySelectorAll(":scope > pad, :scope > smd").forEach(p => {
          pads.push({
            name: p.getAttribute("name") || "?",
            x: parseFloat(p.getAttribute("x") || 0),
            y: parseFloat(p.getAttribute("y") || 0),
          });
        });
        packages[libName + "/" + pkg.getAttribute("name")] = pads;
      });
    });

    // net lookup: "element|pad" -> net name
    const netOf = {};
    doc.querySelectorAll("signals > signal").forEach(sig => {
      const net = sig.getAttribute("name");
      sig.querySelectorAll("contactref").forEach(cr => {
        netOf[cr.getAttribute("element") + "|" + cr.getAttribute("pad")] = net;
      });
    });

    const parts = [];
    doc.querySelectorAll("elements > element").forEach(el => {
      const ref = el.getAttribute("name");
      const ex = parseFloat(el.getAttribute("x") || 0);
      const ey = parseFloat(el.getAttribute("y") || 0);
      const rot = el.getAttribute("rot") || "R0";
      const m = /^(M?)R(-?[\d.]+)/.exec(rot);
      const mirror = m ? m[1] === "M" : false;
      const angle = m ? (parseFloat(m[2]) * Math.PI) / 180 : 0;
      const pkgKey = (el.getAttribute("library") || "") + "/" + (el.getAttribute("package") || "");
      const pads = packages[pkgKey] || [];
      const pins = pads.map(p => {
        let px = mirror ? -p.x : p.x, py = p.y;
        const rx = px * Math.cos(angle) - py * Math.sin(angle);
        const ry = px * Math.sin(angle) + py * Math.cos(angle);
        return {
          name: p.name,
          x: ex + rx, y: ey + ry,
          net: netOf[ref + "|" + p.name] || null,
        };
      });
      parts.push({
        ref, value: el.getAttribute("value") || "",
        package: el.getAttribute("package") || "",
        side: mirror ? "bottom" : "top",
        x: ex, y: ey, pins,
      });
    });

    // board outline = wires on layer 20 in <plain>
    const outline = [];
    doc.querySelectorAll("plain > wire").forEach(w => {
      if (w.getAttribute("layer") === "20") {
        outline.push({
          x1: parseFloat(w.getAttribute("x1")), y1: parseFloat(w.getAttribute("y1")),
          x2: parseFloat(w.getAttribute("x2")), y2: parseFloat(w.getAttribute("y2")),
        });
      }
    });

    return { format: "Eagle BRD", name, outline, parts };
  }

  /* ================= KiCad s-expression ================= */

  function sexpParse(text) {
    const tokens = [];
    const rx = /"((?:[^"\\]|\\.)*)"|([^\s()]+)|(\()|(\))/g;
    let m;
    while ((m = rx.exec(text))) {
      if (m[1] !== undefined) tokens.push({ v: m[1].replace(/\\(.)/g, "$1") });
      else if (m[2] !== undefined) tokens.push({ v: m[2] });
      else if (m[3]) tokens.push("(");
      else tokens.push(")");
    }
    let i = 0;
    function walk() {
      const list = [];
      while (i < tokens.length) {
        const t = tokens[i++];
        if (t === "(") list.push(walk());
        else if (t === ")") return list;
        else list.push(t.v);
      }
      return list;
    }
    if (tokens[0] !== "(") return null;
    i = 1;
    return walk();
  }

  const kids = (node, tag) => node.filter(c => Array.isArray(c) && c[0] === tag);
  const kid = (node, tag) => node.find(c => Array.isArray(c) && c[0] === tag);

  function parseKicad(text, name) {
    const root = sexpParse(text);
    if (!root || root[0] !== "kicad_pcb") return null;

    const parts = [];
    const fps = [...kids(root, "footprint"), ...kids(root, "module")];
    for (const fp of fps) {
      const at = kid(fp, "at") || ["at", 0, 0];
      const fx = parseFloat(at[1]), fy = parseFloat(at[2]);
      const fRotDeg = at[3] !== undefined ? parseFloat(at[3]) : 0;
      const a = (fRotDeg * Math.PI) / 180;
      const layer = kid(fp, "layer");
      const side = layer && /^B/.test(layer[1]) ? "bottom" : "top";

      let ref = "?", value = "";
      const usable = v => typeof v === "string" && v && !v.includes("${");
      for (const ft of kids(fp, "fp_text")) {
        if (ft[1] === "reference" && usable(ft[2])) ref = ft[2];
        if (ft[1] === "value" && usable(ft[2])) value = ft[2];
      }
      for (const pr of kids(fp, "property")) {
        if (pr[1] === "Reference" && usable(pr[2])) ref = pr[2];
        if (pr[1] === "Value" && usable(pr[2])) value = pr[2];
        // Allegro imports carry the part value here
        if (pr[1] === "Component Value" && !value && usable(pr[2])) value = pr[2];
      }

      const pins = [];
      for (const pad of kids(fp, "pad")) {
        const pat = kid(pad, "at") || ["at", 0, 0];
        const px = parseFloat(pat[1]), py = parseFloat(pat[2]);
        // pad offsets rotate with the footprint (KiCad y-down coords)
        const ax = fx + px * Math.cos(a) + py * Math.sin(a);
        const ay = fy - px * Math.sin(a) + py * Math.cos(a);
        // (net 1 "GND") in KiCad ≤9 files, (net "GND") in KiCad 10 output
        const net = kid(pad, "net");
        const netName = net ? (net.length > 2 ? net[2] : net[1]) : null;
        pins.push({ name: String(pad[1]), x: ax, y: -ay, net: netName || null });
      }
      parts.push({ ref, value, package: String(fp[1] || ""), side, x: fx, y: -fy, pins });
    }

    // board edge
    const outline = [];
    const seg = (x1, y1, x2, y2) => outline.push({ x1: +x1, y1: -y1, x2: +x2, y2: -y2 });
    for (const g of [...kids(root, "gr_line"), ...kids(root, "gr_arc")]) {
      const layer = kid(g, "layer");
      if (!layer || layer[1] !== "Edge.Cuts") continue;
      const s = kid(g, "start"), e = kid(g, "end");
      if (s && e) seg(s[1], s[2], e[1], e[2]);
    }
    for (const g of kids(root, "gr_rect")) {
      const layer = kid(g, "layer");
      if (!layer || layer[1] !== "Edge.Cuts") continue;
      const s = kid(g, "start"), e = kid(g, "end");
      if (s && e) {
        seg(s[1], s[2], e[1], s[2]); seg(e[1], s[2], e[1], e[2]);
        seg(e[1], e[2], s[1], e[2]); seg(s[1], e[2], s[1], s[2]);
      }
    }
    for (const g of kids(root, "gr_circle")) {
      const layer = kid(g, "layer");
      if (!layer || layer[1] !== "Edge.Cuts") continue;
      const c = kid(g, "center"), e = kid(g, "end");
      if (!c || !e) continue;
      const r = Math.hypot(e[1] - c[1], e[2] - c[2]);
      const N = 32;
      for (let i = 0; i < N; i++) {
        const t1 = (i / N) * 2 * Math.PI, t2 = ((i + 1) / N) * 2 * Math.PI;
        seg(+c[1] + r * Math.cos(t1), +c[2] + r * Math.sin(t1),
            +c[1] + r * Math.cos(t2), +c[2] + r * Math.sin(t2));
      }
    }

    return { format: "KiCad PCB", name, outline, parts };
  }

  /* ================= GENCAD 1.4 (.cad) ================= */

  function parseGencad(text, name) {
    if (!/\$HEADER/.test(text.slice(0, 500)) && !/GENCAD/i.test(text.slice(0, 500))) return null;
    const lines = text.split(/\r?\n/);

    const outline = [];
    const shapes = {};          // shapeName -> [{name, x, y}]
    const comps = {};           // ref -> {shape, x, y, rot, side, device, mirror}
    const netOf = {};           // "ref|pin" -> net

    let section = null, curShape = null, curComp = null, curSignal = null;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line[0] === "$") {
        section = line.startsWith("$END") ? null : line.slice(1).split(/\s+/)[0];
        curShape = curComp = curSignal = null;
        continue;
      }
      const f = line.split(/\s+/);

      switch (section) {
        case "BOARD":
          if (f[0] === "LINE" && f.length >= 5)
            outline.push({ x1: +f[1], y1: +f[2], x2: +f[3], y2: +f[4] });
          break;

        case "SHAPES":
          if (f[0] === "SHAPE") { curShape = f[1]; shapes[curShape] = []; }
          else if (f[0] === "PIN" && curShape && f.length >= 5)
            shapes[curShape].push({ name: f[1], x: +f[3], y: +f[4] });
          break;

        case "COMPONENTS":
          if (f[0] === "COMPONENT") { curComp = f[1]; comps[curComp] = { x: 0, y: 0, rot: 0, side: "top", shape: null, device: "" }; }
          else if (curComp) {
            const c = comps[curComp];
            if (f[0] === "PLACE") { c.x = +f[1]; c.y = +f[2]; }
            else if (f[0] === "LAYER") c.side = /BOTTOM/i.test(f[1]) ? "bottom" : "top";
            else if (f[0] === "ROTATION") c.rot = +f[1] || 0;
            else if (f[0] === "SHAPE") { c.shape = f[1]; c.mirror = /MIRROR|FLIP/i.test(line); }
            else if (f[0] === "DEVICE") c.device = f.slice(1).join(" ").replace(/"/g, "");
          }
          break;

        case "SIGNALS":
          if (f[0] === "SIGNAL") curSignal = f[1] ? f[1].replace(/"/g, "") : null;
          else if (f[0] === "NODE" && curSignal && f.length >= 3)
            netOf[f[1] + "|" + f[2]] = curSignal;
          break;
      }
    }

    const refs = Object.keys(comps);
    if (!refs.length) return null;

    const parts = refs.map(ref => {
      const c = comps[ref];
      const a = (c.rot * Math.PI) / 180;
      const flip = c.side === "bottom" || c.mirror;
      const pads = shapes[c.shape] || [];
      const pins = pads.map(p => {
        let px = flip ? -p.x : p.x, py = p.y;
        const rx = px * Math.cos(a) - py * Math.sin(a);
        const ry = px * Math.sin(a) + py * Math.cos(a);
        return {
          name: p.name,
          x: c.x + rx, y: c.y + ry,
          net: netOf[ref + "|" + p.name] || null,
        };
      });
      // some exports list nets for pins the shape doesn't draw — add them at part origin
      for (const key of Object.keys(netOf)) {
        const [r, pin] = key.split("|");
        if (r === ref && !pins.some(p => p.name === pin))
          pins.push({ name: pin, x: c.x, y: c.y, net: netOf[key] });
      }
      return { ref, value: c.device, package: c.shape || "", side: c.side, x: c.x, y: c.y, pins };
    });

    return { format: "GENCAD", name, outline, parts };
  }

  /* ================= Boardview (repair .brd) ================= */

  // The classic binary variant XORs every byte; header 23 e2 63 28.
  function deobfuscateBrd(bytes) {
    const out = new Uint8Array(bytes.length - 4);
    for (let i = 4; i < bytes.length; i++) {
      const c = bytes[i];
      if (c === 0x0d || c === 0x0a || c === 0) out[i - 4] = c;
      else out[i - 4] = (~(((c >> 6) & 3) | (c << 2))) & 0xff;
    }
    return new TextDecoder("latin1").decode(out);
  }

  function parseBoardview(text, name) {
    // sections: BRDOUT: n w h / NETS: n / PARTS: n / PINS: n / NAILS: n
    if (!/BRDOUT\s*:/i.test(text) || !/PARTS\s*:/i.test(text)) return null;
    const lines = text.split(/\r?\n/).map(l => l.trim());
    let section = null, counts = {};
    const outlinePts = [], nets = [], rawParts = [], rawPins = [];

    for (const line of lines) {
      if (!line) continue;
      const sec = /^(BRDOUT|NETS|PARTS|PINS|NAILS)\s*:\s*(.*)$/i.exec(line);
      if (sec) {
        section = sec[1].toUpperCase();
        counts[section] = sec[2].trim().split(/\s+/).map(Number);
        continue;
      }
      const f = line.split(/\s+/);
      switch (section) {
        case "BRDOUT":
          if (f.length >= 2) outlinePts.push({ x: +f[0], y: +f[1] });
          break;
        case "NETS":
          if (f.length >= 2) nets[+f[0]] = f.slice(1).join(" ");
          break;
        case "PARTS":
          if (f.length >= 6) rawParts.push({
            ref: f[0], x1: +f[1], y1: +f[2], x2: +f[3], y2: +f[4],
            endPin: +f[5], side: +(f[6] || 1),
          });
          break;
        case "PINS":
          if (f.length >= 3) rawPins.push({ x: +f[0], y: +f[1], net: +f[2], side: +(f[3] || 1) });
          break;
      }
    }
    if (!rawParts.length) return null;

    const outline = [];
    for (let i = 0; i < outlinePts.length; i++) {
      const p = outlinePts[i], q = outlinePts[(i + 1) % outlinePts.length];
      outline.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
    }

    const parts = [];
    let pinCursor = 0;
    for (const rp of rawParts) {
      const pins = [];
      for (let i = pinCursor; i < rp.endPin && i < rawPins.length; i++) {
        const p = rawPins[i];
        pins.push({
          name: String(i - pinCursor + 1),
          x: p.x, y: p.y,
          net: nets[p.net] && nets[p.net] !== "UNCONNECTED" ? nets[p.net] : null,
        });
      }
      pinCursor = rp.endPin;
      parts.push({
        ref: rp.ref, value: "", package: "",
        side: rp.side === 2 ? "bottom" : "top",
        x: (rp.x1 + rp.x2) / 2, y: (rp.y1 + rp.y2) / 2,
        pins,
      });
    }
    return { format: "Boardview BRD", name, outline, parts };
  }

  /* ================= entry point ================= */

  function parse(fileName, arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    let text;

    if (bytes[0] === 0x23 && bytes[1] === 0xe2 && bytes[2] === 0x63 && bytes[3] === 0x28) {
      text = deobfuscateBrd(bytes); // obfuscated boardview
    } else {
      text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }

    // binary sniff (Allegro .brd etc.): high ratio of control chars
    const sample = text.slice(0, 4000);
    let ctrl = 0;
    for (const ch of sample) {
      const c = ch.charCodeAt(0);
      if (c < 9 || (c > 13 && c < 32) || c === 0xfffd) ctrl++;
    }
    const looksBinary = ctrl / Math.max(sample.length, 1) > 0.1;

    let board = null;
    if (!looksBinary) {
      if (/<eagle|<board/i.test(text.slice(0, 2000)) || /\.brd$|\.xml$/i.test(fileName))
        board = parseEagle(text, fileName);
      if (!board && (/\(kicad_pcb/.test(text.slice(0, 200)) || /\.kicad_pcb$/i.test(fileName)))
        board = parseKicad(text, fileName);
      if (!board && (/GENCAD/i.test(text.slice(0, 500)) || /\.cad$/i.test(fileName)))
        board = parseGencad(text, fileName);
      if (!board) board = parseBoardview(text, fileName);
      if (!board) board = parseEagle(text, fileName) || parseKicad(text, fileName) || parseGencad(text, fileName);
    }

    if (!board) {
      // Cadence Allegro binary databases carry an "allv<major>-<minor>" version marker
      const allegro = /allv(\d+)-(\d)/.exec(text.slice(0, 65536));
      if (allegro) {
        throw new Error(
          `"${fileName}" is a Cadence Allegro ${allegro[1]}.${allegro[2]} binary board database. ` +
          `This proprietary format can't be read directly, but KiCad 10+ imports Allegro .brd files ` +
          `(File → Import → Non-KiCad Board File): open it there, save as .kicad_pcb, then load that file here. ` +
          `FlexBV and Cadence's free Allegro Physical Viewer can also open it.`
        );
      }
      throw new Error(
        looksBinary
          ? `"${fileName}" looks like a binary CAD file. Binary formats are proprietary — export to ` +
            `Eagle XML, KiCad, or an ASCII boardview (many repair tools like OpenBoardView can convert), then load it here.`
          : `Could not recognize "${fileName}". Supported: Eagle .brd (XML), KiCad .kicad_pcb, GENCAD .cad, ASCII boardview .brd/.bdv.`
      );
    }
    return board;
  }

  return { parse };
})();
