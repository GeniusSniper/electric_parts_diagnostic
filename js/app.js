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

  /* ---------------- file loading ---------------- */
  async function handleBuffer(name, buf) {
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
  }

  async function handleFiles(files) {
    for (const file of files) await handleBuffer(file.name, await file.arrayBuffer());
  }

  document.getElementById("file-input").addEventListener("change", e => {
    if (e.target.files.length) handleFiles([...e.target.files]);
    e.target.value = "";
  });

  document.getElementById("demo-btn").addEventListener("click", () => {
    showTab("board");
    BoardViewer.load(DemoBoard.build());
  });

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
    `<tr><td>${esc(String(t.rx).replace(/^\/\^?\(?/, "").replace(/\)?\\d\/i$/, "").replace(/\|/g, ", "))}</td>
      <td>${esc(t.kind)}</td><td>${esc(t.test)}</td><td>${esc(t.good)}</td><td>${esc(t.fail)}</td></tr>`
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
      <tr><th>Prefix</th><th>Component</th><th>How to test</th><th>Good reading</th><th>Typical failure</th></tr>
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
  const loadSrc = new URLSearchParams(location.search).get("load");
  if (loadSrc) {
    fetch(loadSrc)
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); })
      .then(buf => handleBuffer(decodeURIComponent(loadSrc.split("/").pop().split("?")[0]), buf))
      .catch(e => alert("Could not fetch " + loadSrc + ": " + e.message));
  } else if (window.innerWidth > 700) {
    BoardViewer.load(DemoBoard.build());
  }
})();
