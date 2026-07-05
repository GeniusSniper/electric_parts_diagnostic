/* ============================================================
 * board-viewer.js — canvas renderer + interaction for the
 * unified board model. Click a part/pin to see everything it
 * connects to and the reading each net should give.
 * ============================================================ */

const BoardViewer = (() => {
  const canvas = document.getElementById("board-canvas");
  const ctx = canvas.getContext("2d");
  const sidebar = document.getElementById("board-sidebar");
  const statusEl = document.getElementById("board-status");
  const emptyEl = document.getElementById("board-empty");
  const sideSelect = document.getElementById("side-select");

  let board = null;
  let netIndex = new Map();      // net -> [{part, pin}]
  let view = { x: 0, y: 0, scale: 8 };   // world->screen: sx = (wx-x)*scale
  let selPart = null, selNet = null;
  let sideFilter = "both";
  let hover = null;

  /* ---------------- model helpers ---------------- */

  function load(b) {
    board = b;
    selPart = null; selNet = null;
    netIndex = new Map();
    for (const part of b.parts) {
      for (const pin of part.pins) {
        if (!pin.net) continue;
        if (!netIndex.has(pin.net)) netIndex.set(pin.net, []);
        netIndex.get(pin.net).push({ part, pin });
      }
    }
    emptyEl.classList.add("hidden");
    const nPins = b.parts.reduce((s, p) => s + p.pins.length, 0);
    statusEl.textContent = `${b.format} · ${b.name} — ${b.parts.length} parts, ${netIndex.size} nets, ${nPins} pins`;
    fit();
    renderSidebarIdle();
  }

  function bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const acc = (x, y) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    for (const s of board.outline) { acc(s.x1, s.y1); acc(s.x2, s.y2); }
    for (const p of board.parts) for (const pin of p.pins) acc(pin.x, pin.y);
    if (minX === Infinity) { minX = 0; minY = 0; maxX = 100; maxY = 100; }
    return { minX, minY, maxX, maxY };
  }

  function fit() {
    if (!board) return;
    resizeCanvas();
    const b = bounds();
    const w = b.maxX - b.minX || 1, h = b.maxY - b.minY || 1;
    view.scale = Math.min(canvas.width / w, canvas.height / h) * 0.9;
    view.x = b.minX - (canvas.width / view.scale - w) / 2;
    view.y = b.minY - (canvas.height / view.scale - h) / 2;
    draw();
  }

  const toScreen = (wx, wy) => [(wx - view.x) * view.scale, canvas.height - (wy - view.y) * view.scale];
  const toWorld = (sx, sy) => [sx / view.scale + view.x, (canvas.height - sy) / view.scale + view.y];

  function resizeCanvas() {
    const r = canvas.getBoundingClientRect();
    if (r.width && r.height) { canvas.width = r.width; canvas.height = r.height; }
  }

  const visible = part => sideFilter === "both" || part.side === sideFilter;

  /* ---------------- drawing ---------------- */

  function partBox(part) {
    let minX = part.x, minY = part.y, maxX = part.x, maxY = part.y;
    for (const pin of part.pins) {
      if (pin.x < minX) minX = pin.x; if (pin.x > maxX) maxX = pin.x;
      if (pin.y < minY) minY = pin.y; if (pin.y > maxY) maxY = pin.y;
    }
    const pad = 0.35;
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }

  function draw() {
    if (!board) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // outline
    ctx.strokeStyle = "#3d5a80";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const s of board.outline) {
      const [x1, y1] = toScreen(s.x1, s.y1), [x2, y2] = toScreen(s.x2, s.y2);
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.stroke();

    const showLabels = view.scale > 6;

    // parts
    for (const part of board.parts) {
      if (!visible(part)) continue;
      const bb = partBox(part);
      const [x1, y1] = toScreen(bb.minX, bb.maxY);
      const [x2, y2] = toScreen(bb.maxX, bb.minY);
      const isSel = part === selPart;
      const onSelNet = selNet && part.pins.some(p => p.net === selNet);

      ctx.fillStyle = part.side === "bottom" ? "rgba(90,110,140,.18)" : "rgba(120,144,178,.22)";
      if (onSelNet && !isSel) ctx.fillStyle = "rgba(255,92,138,.25)";
      if (isSel) ctx.fillStyle = "rgba(255,180,84,.35)";
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.strokeStyle = isSel ? "#ffb454" : onSelNet ? "#ff5c8a" : part === hover ? "#4da3ff" : "rgba(120,144,178,.5)";
      ctx.lineWidth = isSel || onSelNet ? 2 : 1;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

      // pins
      const pr = Math.max(1.5, view.scale * 0.16);
      for (const pin of part.pins) {
        const [px, py] = toScreen(pin.x, pin.y);
        const onNet = selNet && pin.net === selNet;
        ctx.fillStyle = onNet ? "#ff5c8a" : pin.net ? "#4da3ff" : "#54606e";
        ctx.beginPath();
        ctx.arc(px, py, onNet ? pr * 1.5 : pr, 0, Math.PI * 2);
        ctx.fill();
      }

      if (showLabels) {
        ctx.fillStyle = isSel ? "#ffb454" : "#c6d0da";
        ctx.font = `${Math.max(9, Math.min(13, view.scale * 0.9))}px "Segoe UI", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(part.ref, (x1 + x2) / 2, y1 - 3);
      }
    }

    // rat lines for selected net
    if (selNet && netIndex.has(selNet)) {
      const ends = netIndex.get(selNet).filter(e => visible(e.part));
      if (ends.length > 1) {
        let cx = 0, cy = 0;
        for (const e of ends) { cx += e.pin.x; cy += e.pin.y; }
        cx /= ends.length; cy /= ends.length;
        const [scx, scy] = toScreen(cx, cy);
        ctx.strokeStyle = "rgba(255,92,138,.55)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (const e of ends) {
          const [px, py] = toScreen(e.pin.x, e.pin.y);
          ctx.moveTo(scx, scy); ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  /* ---------------- hit testing ---------------- */

  function hitTest(sx, sy) {
    if (!board) return null;
    const [wx, wy] = toWorld(sx, sy);
    // nearest pin first
    let bestPin = null, bestD = (12 / view.scale) ** 2;
    for (const part of board.parts) {
      if (!visible(part)) continue;
      for (const pin of part.pins) {
        const d = (pin.x - wx) ** 2 + (pin.y - wy) ** 2;
        if (d < bestD) { bestD = d; bestPin = { part, pin }; }
      }
    }
    if (bestPin) return bestPin;
    // else part body (smallest box wins so tiny parts are clickable)
    let bestPart = null, bestArea = Infinity;
    for (const part of board.parts) {
      if (!visible(part)) continue;
      const bb = partBox(part);
      if (wx >= bb.minX && wx <= bb.maxX && wy >= bb.minY && wy <= bb.maxY) {
        const area = (bb.maxX - bb.minX) * (bb.maxY - bb.minY);
        if (area < bestArea) { bestArea = area; bestPart = part; }
      }
    }
    return bestPart ? { part: bestPart, pin: null } : null;
  }

  /* ---------------- sidebar ---------------- */

  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function railSpecHtml(net) {
    const rail = PartsDB.identifyNet(net);
    if (!rail) return `<span class="rail-unknown">no spec match</span>`;
    return `<span class="rail-spec" title="${esc(rail.note)}">${esc(rail.name)} · ${esc(rail.v)}</span>`;
  }

  function renderSidebarIdle() {
    sidebar.innerHTML = `<div class="sidebar-placeholder">
      Click a part or pin on the board to see its connections and expected readings.<br><br>
      <b>Tips</b><br>• Scroll to zoom, drag to pan.<br>
      • Use the search box to jump to a part (U1) or a net (PP1V8).<br>
      • Clicking a pin also highlights its whole net in pink.</div>`;
  }

  function renderPart(part, focusPin) {
    const type = PartsDB.identifyPart(part.ref);
    let html = `
      <div class="sb-part-head">
        <span class="sb-ref">${esc(part.ref)}</span>
        <span class="sb-kind">${type ? esc(type.kind) : "Component"}</span>
        <span class="badge">${esc(part.side)} side</span>
      </div>
      <div class="sb-value">${esc(part.value || "")} ${part.package ? `<span class="badge">${esc(part.package)}</span>` : ""}</div>`;

    const role = PartsDB.describeRole(part);
    if (role || (type && type.does)) {
      html += `<div class="sb-section"><h3>What it does &amp; why it's needed</h3><div class="sb-card sb-role">`;
      if (role) html += `<div class="sb-role-title">${esc(role.role)}</div><div>${esc(role.why)}</div>`;
      if (type && type.does) html += `<div class="sb-role-generic">${esc(type.does)}</div>`;
      html += `</div></div>`;
    }

    if (type) {
      html += `<div class="sb-section"><h3>How to test</h3>
        <div class="sb-card"><b>Method:</b> ${esc(type.test)}<br>
        <b>Good reading:</b> ${esc(type.good)}<br>
        <b>Common failure:</b> ${esc(type.fail)}</div></div>`;
    }

    html += `<div class="sb-section"><h3>Pins &amp; connections (${part.pins.length})</h3>
      <table class="pin-table"><tr><th>Pin</th><th>Net</th><th>Expected</th></tr>`;
    for (const pin of part.pins) {
      const hot = focusPin && pin === focusPin;
      html += `<tr${hot ? ' style="background:rgba(255,92,138,.12)"' : ""}>
        <td>${esc(pin.name)}</td>
        <td>${pin.net ? `<a class="net-link" data-net="${esc(pin.net)}">${esc(pin.net)}</a>` : "<span class='rail-unknown'>n/c</span>"}</td>
        <td>${pin.net ? railSpecHtml(pin.net) : ""}</td></tr>`;
    }
    html += `</table></div>`;

    // connected parts via selected net
    if (selNet) {
      const rail = PartsDB.identifyNet(selNet);
      const others = (netIndex.get(selNet) || []).filter(e => e.part !== part);
      const byPart = new Map();
      for (const e of others) {
        if (!byPart.has(e.part)) byPart.set(e.part, []);
        byPart.get(e.part).push(e.pin.name);
      }
      html += `<div class="sb-section"><h3>Net: ${esc(selNet)}</h3><div class="sb-card">`;
      if (rail) html += `<b>${esc(rail.name)}</b> — expect <b>${esc(rail.v)}</b><br>
        Diode-mode (to GND, power off): ${esc(rail.diode)}<br>
        <span style="color:var(--text-dim)">${esc(rail.note)}</span><br><br>`;
      html += byPart.size
        ? `Also connected to:<br>` + [...byPart.entries()].map(([p, pins]) =>
            `<a class="part-link" data-part="${esc(p.ref)}">${esc(p.ref)}</a> <span style="color:var(--text-dim)">(pin ${esc(pins.join(", "))})</span>`
          ).join(" · ")
        : `<span style="color:var(--text-dim)">No other parts on this net in the file.</span>`;
      html += `</div></div>`;
    }

    sidebar.innerHTML = html;
    sidebar.querySelectorAll(".net-link").forEach(a =>
      a.addEventListener("click", () => selectNet(a.dataset.net, part)));
    sidebar.querySelectorAll(".part-link").forEach(a =>
      a.addEventListener("click", () => {
        const p = board.parts.find(x => x.ref === a.dataset.part);
        if (p) { selectPart(p, null); zoomTo(p); }
      }));
  }

  /* ---------------- selection API ---------------- */

  function selectPart(part, pin) {
    selPart = part;
    selNet = pin && pin.net ? pin.net : selNet && part.pins.some(p => p.net === selNet) ? selNet : null;
    if (!pin && !selNet) {
      const first = part.pins.find(p => p.net && !/GND/i.test(p.net)) || part.pins.find(p => p.net);
      selNet = first ? first.net : null;
    }
    renderPart(part, pin);
    draw();
  }

  function selectNet(net, keepPart) {
    selNet = net;
    if (keepPart) selPart = keepPart;
    if (selPart) renderPart(selPart, null);
    draw();
  }

  function zoomTo(part) {
    const bb = partBox(part);
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
    // zoom (unit-agnostic) until the part spans ~15% of the view
    const size = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY, 1e-6);
    const desired = Math.min(canvas.width, canvas.height) * 0.15 / size;
    if (desired > view.scale) view.scale = desired;
    view.x = cx - canvas.width / view.scale / 2;
    view.y = cy - canvas.height / view.scale / 2;
    draw();
  }

  /* ---------------- events ---------------- */

  let dragging = false, lastX = 0, lastY = 0, moved = 0;

  canvas.addEventListener("mousedown", e => {
    dragging = true; moved = 0; lastX = e.offsetX; lastY = e.offsetY;
    canvas.classList.add("dragging");
  });
  window.addEventListener("mouseup", () => { dragging = false; canvas.classList.remove("dragging"); });
  canvas.addEventListener("mousemove", e => {
    if (dragging) {
      const dx = e.offsetX - lastX, dy = e.offsetY - lastY;
      moved += Math.abs(dx) + Math.abs(dy);
      view.x -= dx / view.scale;
      view.y += dy / view.scale;
      lastX = e.offsetX; lastY = e.offsetY;
      draw();
    } else if (board) {
      const hit = hitTest(e.offsetX, e.offsetY);
      const h = hit ? hit.part : null;
      if (h !== hover) { hover = h; draw(); }
      canvas.style.cursor = h ? "pointer" : "grab";
    }
  });
  canvas.addEventListener("click", e => {
    if (moved > 5 || !board) return;
    const hit = hitTest(e.offsetX, e.offsetY);
    if (hit) selectPart(hit.part, hit.pin);
    else { selPart = null; selNet = null; renderSidebarIdle(); draw(); }
  });
  canvas.addEventListener("wheel", e => {
    if (!board) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const [wx, wy] = toWorld(e.offsetX, e.offsetY);
    view.scale *= factor;
    view.x = wx - e.offsetX / view.scale;
    view.y = wy - (canvas.height - e.offsetY) / view.scale;
    draw();
  }, { passive: false });

  window.addEventListener("resize", () => { resizeCanvas(); draw(); });
  document.getElementById("fit-btn").addEventListener("click", fit);
  sideSelect.addEventListener("change", () => { sideFilter = sideSelect.value; draw(); });

  /* ---------------- search ---------------- */

  const searchInput = document.getElementById("board-search");
  const dropdown = document.getElementById("board-search-results");

  function runSearch(q) {
    if (!board || !q) { dropdown.classList.remove("open"); return; }
    q = q.toUpperCase();
    const results = [];
    for (const p of board.parts) {
      if (p.ref.toUpperCase().includes(q) || (p.value || "").toUpperCase().includes(q))
        results.push({ kind: "part", label: p.ref + (p.value ? " — " + p.value : ""), part: p });
      if (results.length > 30) break;
    }
    for (const net of netIndex.keys()) {
      if (net.toUpperCase().includes(q)) results.push({ kind: "net", label: net, net });
      if (results.length > 50) break;
    }
    if (!results.length) { dropdown.classList.remove("open"); return; }
    dropdown.innerHTML = results.slice(0, 40).map((r, i) =>
      `<div class="sr-item" data-i="${i}"><span class="sr-kind">${r.kind}</span>${esc(r.label)}</div>`).join("");
    dropdown.classList.add("open");
    dropdown.querySelectorAll(".sr-item").forEach(el =>
      el.addEventListener("mousedown", () => {
        const r = results[+el.dataset.i];
        dropdown.classList.remove("open");
        searchInput.value = "";
        if (r.kind === "part") { selectPart(r.part, null); zoomTo(r.part); }
        else {
          selNet = r.net;
          const first = (netIndex.get(r.net) || [])[0];
          if (first) { selectPart(first.part, first.pin); zoomTo(first.part); }
          else draw();
        }
      }));
  }

  searchInput.addEventListener("input", () => runSearch(searchInput.value.trim()));
  searchInput.addEventListener("blur", () => setTimeout(() => dropdown.classList.remove("open"), 150));

  function selectByRef(ref) {
    if (!board) return false;
    const p = board.parts.find(x => x.ref.toUpperCase() === String(ref).toUpperCase());
    if (!p) return false;
    selectPart(p, null);
    zoomTo(p);
    return true;
  }

  return { load, fit, selectByRef, hasBoard: () => !!board };
})();
