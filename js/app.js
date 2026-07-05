/* ============================================================
 * app.js — tab switching, file loading, drag & drop, and the
 * static Reference tab built from the PartsDB.
 * ============================================================ */

(() => {

  /* ---------------- tabs ---------------- */
  const tabs = document.querySelectorAll(".tab-btn");
  function showTab(name) {
    tabs.forEach(b => b.classList.toggle("active", b.dataset.tab === name));
    document.querySelectorAll(".tab").forEach(t =>
      t.classList.toggle("active", t.id === "tab-" + name));
    if (name === "board") BoardViewer.fit();
  }
  tabs.forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));

  /* ---------------- loading overlay ---------------- */
  const loadingEl = document.getElementById("loading-overlay");
  const loadingText = document.getElementById("loading-text");
  function showLoading(msg) {
    loadingText.textContent = msg;
    loadingEl.classList.add("active");
  }
  function hideLoading() { loadingEl.classList.remove("active"); }
  // let the browser paint the overlay before a long synchronous parse
  const paintFrame = () => new Promise(r => setTimeout(r, 40));
  const mb = n => (n / 1048576).toFixed(1);

  // fetch with download-progress reporting on the overlay
  async function fetchBuffer(url, label) {
    showLoading(`Downloading ${label}…`);
    const r = await fetch(url);
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (!r.body) return await r.arrayBuffer();
    const total = +r.headers.get("Content-Length") || 0;
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      showLoading(`Downloading ${label} — ${mb(got)}${total ? " / " + mb(total) : ""} MB`);
    }
    const buf = new Uint8Array(got);
    let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    return buf.buffer;
  }

  /* ---------------- file loading ---------------- */
  async function handleBuffer(name, buf) {
    showLoading(`Opening ${name} (${mb(buf.byteLength)} MB)…`);
    await paintFrame();
    try {
      if (/\.pdf$/i.test(name) || new Uint8Array(buf.slice(0, 4)).join(",") === "37,80,68,70") {
        showTab("pdf");
        try { await PdfViewer.load(buf, name); }
        catch (e) { alert("Could not open PDF: " + e.message); }
      } else {
        try {
          const board = Parsers.parse(name, buf);
          showTab("board");
          BoardViewer.load(board);
        } catch (e) {
          alert(e.message);
        }
      }
    } finally {
      hideLoading();
    }
  }

  async function handleFiles(files) {
    for (const file of files) {
      showLoading(`Reading ${file.name}…`);
      await paintFrame();
      try {
        const buf = await file.arrayBuffer();
        await handleBuffer(file.name, buf);
      } catch (e) {
        hideLoading();
        alert("Could not read " + file.name + ": " + e.message);
      }
    }
  }

  document.getElementById("file-input").addEventListener("change", e => {
    if (e.target.files.length) handleFiles([...e.target.files]);
    e.target.value = "";
  });

  /* ---------------- demo menu (Alienware Area-51M LA-G881P) ---------------- */
  // examples fetched once are kept in memory, so re-opening them is instant
  const exampleCache = new Map();

  async function getExample(url, name) {
    if (!exampleCache.has(url)) {
      exampleCache.set(url, await fetchBuffer(url, name));
    }
    // hand out a copy: PDF.js transfers (detaches) the buffer it receives,
    // which would otherwise destroy the cached original
    return exampleCache.get(url).slice(0);
  }

  // quietly prefetch the heavy demo files after startup so picking them
  // from the menu doesn't wait on a multi-MB download
  function prefetchExamples() {
    const targets = [
      "examples/alienware-area51m-la-g881p.cad",
      "examples/alienware-area51m-schematic.pdf",
    ];
    let chain = Promise.resolve();
    for (const url of targets) {
      chain = chain.then(() =>
        exampleCache.has(url)
          ? null
          : fetch(url)
              .then(r => { if (!r.ok) throw new Error(); return r.arrayBuffer(); })
              .then(buf => exampleCache.set(url, buf))
      ).catch(() => {});   // offline / file:// — menu falls back to on-click fetch
    }
  }

  async function loadExample(url) {
    if (url === "synthetic") {
      showTab("board");
      BoardViewer.load(DemoBoard.build());
      return;
    }
    const name = decodeURIComponent(url.split("/").pop());
    try {
      const buf = await getExample(url, name);
      await handleBuffer(name, buf);
    } catch (e) {
      hideLoading();
      alert("Could not load the demo file (" + e.message + "). Demo files need the site to be served over HTTP — they work on the deployed GitHub Pages site.");
    }
  }

  const demoMenu = document.getElementById("demo-menu");
  const demoMenuBtn = document.getElementById("demo-menu-btn");
  demoMenuBtn.addEventListener("click", e => {
    e.stopPropagation();
    demoMenu.classList.toggle("open");
  });
  window.addEventListener("click", () => demoMenu.classList.remove("open"));
  demoMenu.querySelectorAll("button").forEach(b =>
    b.addEventListener("click", () => {
      demoMenu.classList.remove("open");
      loadExample(b.dataset.demo);
    }));

  /* ---------------- drag & drop ---------------- */
  const overlay = document.getElementById("drop-overlay");
  let dragDepth = 0;
  window.addEventListener("dragenter", e => {
    e.preventDefault();
    if (++dragDepth === 1) overlay.classList.add("active");
  });
  window.addEventListener("dragleave", e => {
    e.preventDefault();
    if (--dragDepth <= 0) { dragDepth = 0; overlay.classList.remove("active"); }
  });
  window.addEventListener("dragover", e => e.preventDefault());
  window.addEventListener("drop", e => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove("active");
    if (e.dataTransfer.files.length) handleFiles([...e.dataTransfer.files]);
  });

  /* ---------------- reference tab ---------------- */
  const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const ref = document.getElementById("ref-content");

  const railRows = PartsDB.RAIL_PATTERNS.map(r =>
    `<tr><td>${esc(r.name)}</td><td>${esc(r.v)}</td><td>${esc(r.diode)}</td><td>${esc(r.note)}</td></tr>`).join("");

  const partRows = PartsDB.REFDES_TYPES.map(t =>
    `<tr><td>${esc(t.label || "")}</td>
      <td>${esc(t.kind)}</td><td>${esc(t.does || "")}</td><td>${esc(t.test)}</td><td>${esc(t.good)}</td><td>${esc(t.fail)}</td></tr>`
  ).join("");

  ref.innerHTML = `
    <h2>Multimeter ground rules</h2>
    <p class="ref-intro">
      <b>Voltage mode</b>: device powered, black probe on ground (shield/screw hole), red on the point — compare against the rail specs below.
      <b>Diode mode</b>: device OFF and capacitors discharged, red probe on ground, black on the net (repair convention) — near <b>0.000&nbsp;V means a short</b>,
      OL where a reading should exist means an open. Core CPU/GPU rails naturally read very low (0.02–0.15&nbsp;V) — always compare with a known-good board before condemning a part.
    </p>

    <h2>Power rails — expected readings</h2>
    <p class="ref-intro">These are the naming patterns the app recognizes in your board/PDF files. Names vary by vendor (PP3V3_S5, +3VSB, VCC3 are all "3.3 V rail").</p>
    <div class="ref-table-wrap"><table class="ref-table">
      <tr><th>Rail</th><th>Voltage (powered)</th><th>Diode mode (off)</th><th>Notes</th></tr>
      ${railRows}
    </table></div>

    <h2>Component testing by reference designator</h2>
    <p class="ref-intro">The letter prefix on a part (R12, Q3, U7…) tells you what it is and how to test it.</p>
    <div class="ref-table-wrap"><table class="ref-table">
      <tr><th>Prefix</th><th>Component</th><th>What it does</th><th>How to test</th><th>Good reading</th><th>Typical failure</th></tr>
      ${partRows}
    </table></div>

    <h2>Safety</h2>
    <p class="ref-intro">
      ⚠ Never open power supplies or work on mains-side circuits unless qualified — PSU primary caps hold lethal charge after unplugging.
      Disconnect batteries before removing/attaching connectors. When injecting voltage to find shorts, stay at or below the rail's normal
      voltage with a current limit set. This tool is a study/repair aid, not a substitute for the device's service manual.
    </p>`;

  /* boot: ?load=<url> fetches a board/PDF directly; otherwise show the
     demo board so the page isn't empty on first visit */
  const params = new URLSearchParams(location.search);
  const loadSrc = params.get("load");
  if (loadSrc) {
    const srcName = decodeURIComponent(loadSrc.split("/").pop().split("?")[0]);
    fetchBuffer(loadSrc, srcName)
      .then(async buf => {
        await handleBuffer(srcName, buf);
        const q = params.get("q");
        if (q && PdfViewer.hasPdf()) {
          document.getElementById("pdf-search").value = q;
          PdfViewer.search(q);
        } else if (q) {
          if (!BoardViewer.selectByRef(q)) {
            document.getElementById("board-search").value = q;
            document.getElementById("board-search").dispatchEvent(new Event("input"));
          }
        }
      })
      .catch(e => {
        hideLoading();
        alert("Could not fetch " + loadSrc + ": " + e.message);
      });
  } else if (window.innerWidth > 700) {
    // default demo: the small built-in phone board (loads instantly, works
    // offline); the real Alienware files stay available in the Demo menu
    BoardViewer.load(DemoBoard.build());
  }

  // start background prefetch once the page is idle
  if (location.protocol !== "file:") {
    setTimeout(prefetchExamples, 2500);
  }

  // app is initialized — fade out the startup splash
  const splash = document.getElementById("splash");
  if (splash) {
    splash.classList.add("done");
    setTimeout(() => splash.remove(), 500);
  }
})();
