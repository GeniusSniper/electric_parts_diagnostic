/* ============================================================
 * pdf-viewer.js — schematic PDF viewing + text search using
 * PDF.js (CDN). Wheel-zoom at the cursor, drag to pan, and
 * search that locates every match across pages: click a result
 * (or use ◀ ▶ match navigation) to jump to the page and scroll
 * the highlighted hit into view.
 * ============================================================ */

const PdfViewer = (() => {
  const canvas = document.getElementById("pdf-canvas");
  const ctx = canvas.getContext("2d");
  const scrollBox = document.getElementById("pdf-scroll");
  const hlLayer = document.getElementById("pdf-highlights");
  const pageLabel = document.getElementById("pdf-page-label");
  const sidebar = document.getElementById("pdf-sidebar");
  const emptyEl = document.getElementById("pdf-empty");

  let pdf = null;
  let pageNum = 1;
  let zoom = 1.2;
  let renderedZoom = 1.2;   // zoom the canvas bitmap was last rendered at
  let zoomTimer = null;
  let currentQuery = "";
  let renderTask = null;
  let matches = [];        // [{page, local}] every match in document order
  let matchPos = -1;       // index into matches[]

  // if pdf.worker.min.js was included as a <script>, pdf.js uses it on the
  // main thread ("fake worker"); otherwise spawn the real worker
  if (window.pdfjsLib && !window.pdfjsWorker) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      new URL("js/vendor/pdf.worker.min.js", location.href).href;
  }

  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  async function load(arrayBuffer, name) {
    if (!window.pdfjsLib) {
      sidebar.innerHTML = `<div class="sidebar-placeholder">PDF.js failed to load (offline?). Reload the page with internet access.</div>`;
      return;
    }
    pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    pageNum = 1;
    zoom = 1.2; renderedZoom = 1.2;
    clearTimeout(zoomTimer);
    matches = []; matchPos = -1; currentQuery = "";
    emptyEl.classList.add("hidden");
    sidebar.innerHTML = `<div class="sidebar-placeholder"><b>${esc(name)}</b> — ${pdf.numPages} pages loaded.<br><br>
      Search for a reference designator (Q1, U7) or a net/rail name (PP1V8, VCORE) to find it across all pages.<br><br>
      <b>Tips</b><br>• Scroll wheel zooms at the cursor, drag to pan.<br>• Click a search result to jump straight to it.</div>`;
    await renderPage();
  }

  async function renderPage() {
    if (!pdf) return;
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: zoom });
    // render off-screen, then swap in one step — the visible page never blanks
    const off = document.createElement("canvas");
    off.width = viewport.width;
    off.height = viewport.height;
    if (renderTask) { try { renderTask.cancel(); } catch (_) {} }
    renderTask = page.render({ canvasContext: off.getContext("2d"), viewport });
    try { await renderTask.promise; } catch (e) { if (e && e.name === "RenderingCancelledException") return; }
    canvas.width = off.width;
    canvas.height = off.height;
    ctx.drawImage(off, 0, 0);
    canvas.style.width = "";
    canvas.style.height = "";
    hlLayer.style.transform = "";
    renderedZoom = zoom;
    updateLabel();
    await drawHighlights(page, viewport);
  }

  function updateLabel() {
    let m = "";
    if (matches.length) m = ` · match ${matchPos + 1}/${matches.length}`;
    pageLabel.textContent = `${pageNum} / ${pdf ? pdf.numPages : "–"}${m}`;
  }

  async function drawHighlights(page, viewport) {
    hlLayer.innerHTML = "";
    if (!currentQuery) return;
    const q = currentQuery.toUpperCase();
    const tc = await page.getTextContent();
    let local = 0;
    for (const item of tc.items) {
      if (!item.str || !item.str.toUpperCase().includes(q)) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const h = Math.hypot(tx[2], tx[3]);
      const div = document.createElement("div");
      div.className = "pdf-hl";
      div.dataset.local = local++;
      div.style.left = tx[4] + "px";
      div.style.top = (tx[5] - h) + "px";
      div.style.width = Math.max(item.width * viewport.scale, 8) + "px";
      div.style.height = (h * 1.15) + "px";
      hlLayer.appendChild(div);
    }
    // if the active match is on this page, mark and reveal it
    if (matchPos >= 0 && matches[matchPos] && matches[matchPos].page === pageNum) {
      const el = hlLayer.querySelector(`[data-local="${matches[matchPos].local}"]`);
      if (el) {
        el.classList.add("active");
        scrollToHighlight(el);
      }
    }
  }

  function scrollToHighlight(el) {
    const left = parseFloat(el.style.left), top = parseFloat(el.style.top);
    scrollBox.scrollTo({
      left: left - scrollBox.clientWidth / 2,
      top: top - scrollBox.clientHeight / 2,
      behavior: "smooth",
    });
  }

  async function goToMatch(pos) {
    if (!matches.length) return;
    matchPos = (pos + matches.length) % matches.length;
    const m = matches[matchPos];
    pageNum = m.page;
    await renderPage();   // drawHighlights reveals + scrolls to the active match
  }

  async function search(query) {
    if (!pdf || !query) return;
    currentQuery = query;
    matches = []; matchPos = -1;
    const q = query.toUpperCase();
    sidebar.innerHTML = `<div class="sidebar-placeholder">Searching ${pdf.numPages} pages…</div>`;
    const results = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      const hits = [];
      let local = 0;
      for (const item of tc.items) {
        if (item.str && item.str.toUpperCase().includes(q)) {
          hits.push(item.str.trim());
          matches.push({ page: n, local: local++ });
        }
      }
      if (hits.length) results.push({ page: n, first: matches.length - hits.length, hits: [...new Set(hits)].slice(0, 6), count: hits.length });
    }

    let html = `<div class="sb-section"><h3>“${esc(query)}” — ${matches.length} match(es) on ${results.length} page(s)</h3>`;
    if (!results.length) html += `<div class="sidebar-placeholder">No matches. Schematic PDFs with vector text search best; scanned images have no searchable text.</div>`;
    for (const r of results) {
      const rxq = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const snip = r.hits.map(h => esc(h).replace(new RegExp(rxq, "gi"), m => `<mark>${m}</mark>`)).join(" · ");
      html += `<div class="sb-card pdf-result" data-first="${r.first}">
        <span class="pr-page">Page ${r.page}</span> — ${r.count} hit(s)
        <div class="pr-snippet">${snip}</div></div>`;
    }
    html += `</div>`;

    // net/rail info for the query, if we recognize it
    const rail = PartsDB.identifyNet(query);
    const type = PartsDB.identifyPart(query);
    if (rail) html = `<div class="sb-card"><b>${esc(rail.name)}</b> — expect <b>${esc(rail.v)}</b><br>
      Diode mode: ${esc(rail.diode)}<br><span style="color:var(--text-dim)">${esc(rail.note)}</span></div>` + html;
    else if (type) html = `<div class="sb-card"><b>${esc(type.kind)}</b><br>${esc(type.test)}</div>` + html;

    sidebar.innerHTML = html;
    sidebar.querySelectorAll(".pdf-result").forEach(el =>
      el.addEventListener("click", () => goToMatch(+el.dataset.first)));

    if (matches.length) await goToMatch(0);
    else await renderPage();
  }

  /* ---------------- zoom & pan ---------------- */

  // instant, flash-free zoom: scale the existing bitmap with CSS right away,
  // then re-render sharply once the user pauses (debounced)
  function zoomAt(factor, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    // content-relative anchor point (0..1) under the cursor
    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    zoom = Math.min(8, Math.max(0.25, zoom * factor));
    const f = zoom / renderedZoom;
    canvas.style.width = canvas.width * f + "px";
    canvas.style.height = canvas.height * f + "px";
    hlLayer.style.transformOrigin = "0 0";
    hlLayer.style.transform = `scale(${f})`;
    const nrect = canvas.getBoundingClientRect();
    scrollBox.scrollLeft += (u * nrect.width + nrect.left) - clientX;
    scrollBox.scrollTop += (v * nrect.height + nrect.top) - clientY;
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(renderPage, 200);
  }

  scrollBox.addEventListener("wheel", e => {
    if (!pdf) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false });

  let panning = false, panX = 0, panY = 0;
  scrollBox.addEventListener("mousedown", e => {
    if (!pdf || e.button !== 0) return;
    panning = true; panX = e.clientX; panY = e.clientY;
    scrollBox.style.cursor = "grabbing";
    e.preventDefault();
  });
  window.addEventListener("mousemove", e => {
    if (!panning) return;
    scrollBox.scrollLeft -= e.clientX - panX;
    scrollBox.scrollTop -= e.clientY - panY;
    panX = e.clientX; panY = e.clientY;
  });
  window.addEventListener("mouseup", () => {
    panning = false;
    scrollBox.style.cursor = "";
  });

  /* ---------------- controls ---------------- */
  document.getElementById("pdf-prev").addEventListener("click", async () => {
    if (!pdf) return;
    if (matches.length) await goToMatch(matchPos - 1);
    else if (pageNum > 1) { pageNum--; await renderPage(); }
  });
  document.getElementById("pdf-next").addEventListener("click", async () => {
    if (!pdf) return;
    if (matches.length) await goToMatch(matchPos + 1);
    else if (pageNum < pdf.numPages) { pageNum++; await renderPage(); }
  });
  document.getElementById("pdf-page-prev").addEventListener("click", async () => {
    if (pdf && pageNum > 1) { pageNum--; await renderPage(); }
  });
  document.getElementById("pdf-page-next").addEventListener("click", async () => {
    if (pdf && pageNum < pdf.numPages) { pageNum++; await renderPage(); }
  });
  document.getElementById("pdf-zoom-in").addEventListener("click", () => {
    const r = scrollBox.getBoundingClientRect();
    zoomAt(1.25, r.left + r.width / 2, r.top + r.height / 2);
  });
  document.getElementById("pdf-zoom-out").addEventListener("click", () => {
    const r = scrollBox.getBoundingClientRect();
    zoomAt(1 / 1.25, r.left + r.width / 2, r.top + r.height / 2);
  });
  const input = document.getElementById("pdf-search");
  document.getElementById("pdf-search-btn").addEventListener("click", () => search(input.value.trim()));
  input.addEventListener("keydown", e => { if (e.key === "Enter") search(input.value.trim()); });

  return { load, search, hasPdf: () => !!pdf };
})();
