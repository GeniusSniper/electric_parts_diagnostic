/* ============================================================
 * pdf-viewer.js — schematic PDF viewing + text search using
 * PDF.js (CDN). Search finds every page mentioning a refdes or
 * net name and highlights the matches on the page.
 * ============================================================ */

const PdfViewer = (() => {
  const canvas = document.getElementById("pdf-canvas");
  const ctx = canvas.getContext("2d");
  const hlLayer = document.getElementById("pdf-highlights");
  const pageLabel = document.getElementById("pdf-page-label");
  const sidebar = document.getElementById("pdf-sidebar");
  const emptyEl = document.getElementById("pdf-empty");

  let pdf = null;
  let pageNum = 1;
  let zoom = 1.2;
  let currentQuery = "";
  let renderTask = null;

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }

  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  async function load(arrayBuffer, name) {
    if (!window.pdfjsLib) {
      sidebar.innerHTML = `<div class="sidebar-placeholder">PDF.js failed to load (offline?). Reload the page with internet access.</div>`;
      return;
    }
    pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    pageNum = 1;
    emptyEl.classList.add("hidden");
    sidebar.innerHTML = `<div class="sidebar-placeholder"><b>${esc(name)}</b> — ${pdf.numPages} pages loaded.<br><br>
      Search for a reference designator (Q1, U7) or a net/rail name (PP1V8, VCORE) to find it across all pages.</div>`;
    await renderPage();
  }

  async function renderPage() {
    if (!pdf) return;
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: zoom });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    if (renderTask) { try { renderTask.cancel(); } catch (_) {} }
    renderTask = page.render({ canvasContext: ctx, viewport });
    try { await renderTask.promise; } catch (e) { if (e && e.name === "RenderingCancelledException") return; }
    pageLabel.textContent = `${pageNum} / ${pdf.numPages}`;
    await drawHighlights(page, viewport);
  }

  async function drawHighlights(page, viewport) {
    hlLayer.innerHTML = "";
    if (!currentQuery) return;
    const q = currentQuery.toUpperCase();
    const tc = await page.getTextContent();
    for (const item of tc.items) {
      if (!item.str || !item.str.toUpperCase().includes(q)) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const h = Math.hypot(tx[2], tx[3]);
      const div = document.createElement("div");
      div.className = "pdf-hl";
      div.style.left = tx[4] + "px";
      div.style.top = (tx[5] - h) + "px";
      div.style.width = Math.max(item.width * viewport.scale, 8) + "px";
      div.style.height = (h * 1.15) + "px";
      hlLayer.appendChild(div);
    }
  }

  async function search(query) {
    if (!pdf || !query) return;
    currentQuery = query;
    const q = query.toUpperCase();
    sidebar.innerHTML = `<div class="sidebar-placeholder">Searching ${pdf.numPages} pages…</div>`;
    const results = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      const hits = [];
      for (const item of tc.items) {
        if (item.str && item.str.toUpperCase().includes(q)) hits.push(item.str.trim());
      }
      if (hits.length) results.push({ page: n, hits: [...new Set(hits)].slice(0, 6), count: hits.length });
    }

    let html = `<div class="sb-section"><h3>“${esc(query)}” — ${results.reduce((s, r) => s + r.count, 0)} match(es) on ${results.length} page(s)</h3>`;
    if (!results.length) html += `<div class="sidebar-placeholder">No matches. Schematic PDFs with vector text search best; scanned images have no searchable text.</div>`;
    for (const r of results) {
      const snip = r.hits.map(h => esc(h).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), m => `<mark>${m}</mark>`)).join(" · ");
      html += `<div class="sb-card pdf-result" data-page="${r.page}">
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
      el.addEventListener("click", async () => {
        pageNum = +el.dataset.page;
        await renderPage();
      }));
    await renderPage();
  }

  /* ---------------- controls ---------------- */
  document.getElementById("pdf-prev").addEventListener("click", async () => {
    if (pdf && pageNum > 1) { pageNum--; await renderPage(); }
  });
  document.getElementById("pdf-next").addEventListener("click", async () => {
    if (pdf && pageNum < pdf.numPages) { pageNum++; await renderPage(); }
  });
  document.getElementById("pdf-zoom-in").addEventListener("click", async () => {
    zoom = Math.min(zoom * 1.25, 6); await renderPage();
  });
  document.getElementById("pdf-zoom-out").addEventListener("click", async () => {
    zoom = Math.max(zoom / 1.25, 0.3); await renderPage();
  });
  const input = document.getElementById("pdf-search");
  document.getElementById("pdf-search-btn").addEventListener("click", () => search(input.value.trim()));
  input.addEventListener("keydown", e => { if (e.key === "Enter") search(input.value.trim()); });

  return { load, search, hasPdf: () => !!pdf };
})();
