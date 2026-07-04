/* ============================================================
 * parts-db.js — knowledge base for component types and power
 * rails. Given a reference designator (R12, U5) or a net name
 * (PP3V3_S5, VCORE) it returns what the part is, how to test
 * it, and the reading it should give on a healthy board.
 * ============================================================ */

const PartsDB = (() => {

  /* ---- component types by reference-designator prefix ---- */
  const REFDES_TYPES = [
    { rx: /^R\d/i, kind: "Resistor",
      test: "Measure resistance (Ω mode) — ideally with one side lifted. Compare against the marked value or schematic value.",
      good: "Within ±5% of marked value. Small current-sense resistors read near 0 Ω by design.",
      fail: "Open (OL) after overheating, or drifted high. Resistors rarely short." },
    { rx: /^(C|EC)\d/i, kind: "Capacitor",
      test: "Diode mode across the cap (board unpowered, discharged). A short (0.000–0.005 V both ways) means the cap or anything on its rail is shorted.",
      good: "Diode mode: rises/charges, no dead short. In-circuit reading is dominated by the rail it sits on.",
      fail: "Ceramic caps fail SHORT (very common cause of dead rails). Electrolytics dry out — bulged top = replace." },
    { rx: /^(L|FL)\d/i, kind: "Inductor / Coil",
      test: "Resistance across the two pads: should be ≈0 Ω (continuity). Coils are the best injection/measure points for buck converter rails.",
      good: "≈0–1 Ω across the coil. Voltage on it when powered = the rail's output voltage.",
      fail: "Rarely fails itself; used as a test point. No voltage on coil = converter not switching." },
    { rx: /^(FB|EMI|BLM)\d/i, kind: "Ferrite bead / filter",
      test: "Continuity across it — it is a resistor at DC.",
      good: "≈0 Ω. Same voltage on both sides when powered.",
      fail: "Fails OPEN after overcurrent — a blown filter often means the line behind it shorted." },
    { rx: /^Q\d/i, kind: "Transistor / MOSFET",
      test: "Diode mode: gate–source and gate–drain should NOT be a short. Drain–source shows one body-diode drop (≈0.4–0.6 V) in one direction only.",
      good: "No pin-to-pin short. Gate is high impedance.",
      fail: "MOSFETs fail SHORTED drain-to-source (passes input voltage through — dangerous) or with a leaky gate." },
    { rx: /^(D|CR)\d/i, kind: "Diode",
      test: "Diode mode: ≈0.2–0.35 V (Schottky) or ≈0.5–0.7 V (silicon) forward, OL reverse. Zeners conduct reverse at their zener voltage.",
      good: "Clear forward drop one way, blocking the other way.",
      fail: "Short both ways (most common) or open. Shorted TVS/ESD diodes kill data lines and charge ports." },
    { rx: /^(F|PF)\d/i, kind: "Fuse",
      test: "Continuity / resistance across it.",
      good: "≈0 Ω. Same voltage both sides when powered.",
      fail: "Open. IMPORTANT: find out WHY it blew (usually a shorted MOSFET or cap downstream) before replacing." },
    { rx: /^(U|IC|PU)\d/i, kind: "Integrated circuit",
      test: "Check every power pin has its expected rail voltage; check enable (EN) pins are pulled high; diode-mode compare pins against a known-good board.",
      good: "All supply pins at spec, no pin diode-reading of 0.000 V (short) or OL where a reading is expected.",
      fail: "Runs hot / draws current when idle, missing output rail, or physically cracked. PMICs and charging ICs are frequent failures." },
    { rx: /^(J|CN|CON|P)\d/i, kind: "Connector",
      test: "Visual inspection for bent/corroded pins; continuity from pin to its first component.",
      good: "Clean pins, solid continuity, no liquid residue.",
      fail: "Corrosion after liquid damage, torn pads, cracked solder joints from flexing." },
    { rx: /^(Y|X|XTAL)\d/i, kind: "Crystal / Oscillator",
      test: "Needs an oscilloscope to verify oscillation. With a multimeter you can only confirm it isn't shorted.",
      good: "Clock present at expected frequency (32.768 kHz RTC, 24/25 MHz system).",
      fail: "No clock = CPU never starts. Cracks from board flex/drops." },
    { rx: /^(SW|S)\d/i, kind: "Switch / Button",
      test: "Continuity closed vs open while pressing.",
      good: "0 Ω pressed, OL released.",
      fail: "Stuck closed (device boot-loops) or open (button dead)." },
    { rx: /^(T|TR)\d/i, kind: "Transformer / coil pack",
      test: "Winding continuity on each side; no primary-to-secondary continuity.",
      good: "Low resistance per winding.",
      fail: "Open winding, shorted turns (runs hot, whines)." },
    { rx: /^(BT|BAT)\d/i, kind: "Battery / RTC cell",
      test: "Voltage across terminals.",
      good: "CR2032 ≈3.0 V (replace below 2.6 V). Li-ion cell 3.0–4.35 V.",
      fail: "Dead RTC cell → lost BIOS settings/clock. Li-ion below 2.5 V may refuse to charge." },
    { rx: /^(TP)\d/i, kind: "Test point",
      test: "Measure directly — that's what it's for. Check the schematic for the expected value.",
      good: "Matches the labeled rail/signal.", fail: "—" },
    { rx: /^(RN|RP)\d/i, kind: "Resistor network",
      test: "Resistance between corresponding pins.",
      good: "Each element matches the marked value.",
      fail: "One element open — data/address line errors." },
    { rx: /^(VR|RV)\d/i, kind: "Varistor / regulator",
      test: "Diode mode — should not be shorted.",
      good: "High resistance below clamp voltage.",
      fail: "MOVs fail short after surges (often visibly burnt)." },
  ];

  /* ---- power-rail recognition by net-name pattern ---- */
  /* Order matters: first match wins. */
  const RAIL_PATTERNS = [
    { rx: /GND|VSS|^0V?$|AGND|DGND|PGND/i, name: "Ground", v: "0 V",
      diode: "reference", note: "Reference for all measurements. Should be continuous across the board (≈0 Ω between any two ground points)." },

    /* --- adapter / battery inputs --- */
    { rx: /PPBUS|VBUS_MAIN|B\+|MAIN_POWER/i, name: "Main system bus", v: "7.6–13 V (device-specific)",
      diode: "0.25–0.45 V", note: "Always-present main bus (e.g. PPBUS_G3H on MacBooks ≈12.6 V). Missing = check battery/charger path; low diode reading = short." },
    { rx: /VIN|DCIN|ADP|ADAPTER|CHGIN|AC_?IN|19V|20V/i, name: "DC input / adapter", v: "19–20 V laptop · 5–20 V USB-PD",
      diode: "0.3–0.5 V", note: "First rail from the charge port. Present whenever the charger is plugged in, before anything else works." },
    { rx: /VBUS/i, name: "USB VBUS", v: "5 V (up to 20 V with USB-PD active)",
      diode: "0.3–0.5 V", note: "5 V from the USB port/charger. Shorted VBUS (0.000 diode) usually = failed TVS diode or charging IC." },
    { rx: /VBAT|VBATT|BATT?_?(PLUS|POS|\+)|PP_?BATT/i, name: "Battery rail", v: "3.0–4.4 V (1-cell Li-ion) · 7.4/11.1 V packs",
      diode: "0.25–0.45 V", note: "Direct battery voltage. Phone dead but VBAT present → look at PMIC. VBAT missing with good battery → battery FPC/fuse." },

    /* --- CPU / SoC core rails --- */
    { rx: /VCORE|VCC_?CORE|CPU_?VCC|VDD_?CPU|VDDCR/i, name: "CPU core", v: "0.6–1.35 V (load-dependent)",
      diode: "0.02–0.15 V (very low is NORMAL here)", note: "Generated by the multi-phase VRM next to the CPU. Only present momentarily/under power-on. A very low diode reading is normal — compare to a known-good, don't assume short." },
    { rx: /VCCSA|VCC_?SA/i, name: "CPU system agent", v: "≈1.05 V", diode: "0.1–0.3 V", note: "Intel system-agent rail. Required for memory controller / PCIe." },
    { rx: /VCCIO|VCC_?IO/i, name: "CPU I/O", v: "0.95–1.05 V", diode: "0.1–0.3 V", note: "Intel I/O rail; needed for POST." },
    { rx: /VCCST/i, name: "CPU sustain", v: "≈1.05 V", diode: "0.1–0.3 V", note: "Powers CPU standby logic; required before VCORE is enabled." },
    { rx: /VCCGT|GFX|VGPU|VDD_?GPU/i, name: "GPU / graphics core", v: "0.6–1.2 V", diode: "0.02–0.15 V", note: "Integrated or discrete GPU core. Same caveats as VCORE." },
    { rx: /VDD_?SOC|SOC/i, name: "SoC core", v: "0.7–1.1 V", diode: "0.05–0.2 V", note: "Main SoC rail on phones / AMD boards." },

    /* --- memory --- */
    { rx: /VDDQ|VMEM|VDD_?MEM|DDR_?V|VTT_?DDR|PP0V6_DDR/i, name: "Memory (DDR)", v: "DDR3 1.5 · DDR3L 1.35 · DDR4 1.2 · DDR5 1.1 V (VTT = half)",
      diode: "0.1–0.3 V", note: "RAM supply. Missing VDDQ = no POST with memory error beeps/LED." },
    { rx: /VPP/i, name: "DDR VPP", v: "2.5 V", diode: "0.2–0.4 V", note: "DDR4/5 activation supply." },

    /* --- standard logic rails --- */
    { rx: /5V|PP5V|VCC5|\b5V0\b/i, name: "5 V rail", v: "5.0 V ±5%",
      diode: "0.25–0.45 V", note: "USB ports, drives, legacy logic. '_S5'/'ALW' variants are alive in standby." },
    { rx: /3V3|3\.3V|PP3V3|VCC3|3VSB|\b3V0\b/i, name: "3.3 V rail", v: "3.3 V ±5%",
      diode: "0.25–0.45 V", note: "The most common logic rail — EC/SIO, BIOS flash, WiFi. 3VSB/S5 versions must be present with the board off but plugged in." },
    { rx: /1V8|1\.8V|PP1V8|VCC1V8|VDD18/i, name: "1.8 V rail", v: "1.8 V ±5%",
      diode: "0.2–0.4 V", note: "eMMC/NAND I/O, sensors, PCH. On phones: powers storage — no 1V8, no boot." },
    { rx: /1V2|1\.2V|PP1V2/i, name: "1.2 V rail", v: "1.2 V", diode: "0.1–0.3 V", note: "USB/Ethernet PHYs, memory I/O." },
    { rx: /1V5|1\.5V/i, name: "1.5 V rail", v: "1.5 V", diode: "0.1–0.3 V", note: "DDR3 memory, some PCH rails." },
    { rx: /1V05|1\.05V|PP1V05/i, name: "1.05 V rail", v: "1.05 V", diode: "0.1–0.3 V", note: "PCH core / CPU I/O on Intel platforms." },
    { rx: /0V6|VTT/i, name: "Termination rail", v: "half of VDDQ (0.55–0.75 V)", diode: "0.05–0.2 V", note: "DDR termination — tracks VDDQ/2." },

    /* --- phone-specific --- */
    { rx: /VDD_?MAIN|PP_?VDD_?MAIN/i, name: "Phone main rail", v: "3.0–4.4 V (battery-derived)",
      diode: "0.2–0.4 V", note: "iPhone-style main rail feeding all buck converters. Shorted VDD_MAIN = classic no-boot; isolate by pulling caps or thermal camera." },
    { rx: /BOOST|VDD_?BOOST/i, name: "Boost rail", v: "5–6 V typical", diode: "0.3–0.5 V", note: "Boosted above battery for camera/haptics/USB." },
    { rx: /LCM|VDDI|DISP|LCD/i, name: "Display rail", v: "1.8 V logic · ±5.5 V panel bias", diode: "0.3–0.6 V", note: "Display power. Missing after a drop → check display PMIC and connector." },
    { rx: /BL_|BACKLIGHT|LED_?A|VLED/i, name: "Backlight anode", v: "16–25 V when on",
      diode: "0.6–1.2 V (through LED string)", note: "Boosted LED supply. Dim/black image with visible content = backlight circuit (driver, coil, diode, or filter)." },
    { rx: /SPKR?_?V|VAMP|PA_?VDD/i, name: "Audio/PA supply", v: "battery or boosted 5–8 V", diode: "0.2–0.4 V", note: "Speaker amp supply." },

    /* --- signals worth recognizing --- */
    { rx: /PWR_?(BTN|SW|ON)|PWRBTN|PON_/i, name: "Power button signal", v: "3.3 V idle → 0 V pressed",
      diode: "0.4–0.7 V", note: "Active-low. Stuck at 0 V = shorted button/ESD diode → device won't stay off or won't turn on." },
    { rx: /PLTRST|RESET|RST|NRST/i, name: "Reset signal", v: "high (1.8/3.3 V) when running",
      diode: "0.4–0.7 V", note: "Held low = platform stuck in reset; check what drives it (EC/PCH/PMIC)." },
    { rx: /SLP_S[0-5]|SLP_SUS/i, name: "Sleep-state signal", v: "3.3 V when awake",
      diode: "0.4–0.7 V", note: "Intel power-sequencing outputs. SLP_S5→S4→S3 rise in order at power-on; the first one missing tells you where the sequence stalls." },
    { rx: /_EN$|^EN_|ENABLE|_ON$/i, name: "Enable signal", v: "logic high (1.8–5 V) when its rail should be on",
      diode: "0.4–0.7 V", note: "Regulator enable. Rail missing but EN high = regulator/inductor side fault. EN low = look upstream at the sequencer." },
    { rx: /PGOOD|PWRGD|POK|PG_/i, name: "Power-good signal", v: "logic high after rail stabilizes",
      diode: "0.4–0.7 V", note: "Low PGOOD blocks the next stage of the power sequence — find which rail failed to report." },
    { rx: /SDA|SCL|I2C/i, name: "I²C bus", v: "pulled up to 1.8/3.3 V, pulses during activity",
      diode: "0.4–0.7 V", note: "Stuck at 0 V = a device on the bus is shorted (often the one that's failing)." },
    { rx: /USB_?[DN]|D\+|D-|DP$|DN$|DM$/i, name: "USB data", v: "0–3.3 V signaling",
      diode: "0.4–0.7 V (both lines should match)", note: "D+ and D− should give IDENTICAL diode readings. One reading different/shorted = blown ESD diode or SoC USB PHY." },
    { rx: /CC1|CC2/i, name: "USB-C CC line", v: "0.2–1.7 V when cable attached",
      diode: "0.4–0.8 V (CC1 ≈ CC2)", note: "Detection/negotiation lines. Damaged CC = charges in one plug orientation only, or not at all." },
  ];

  function identifyPart(ref) {
    if (!ref) return null;
    for (const t of REFDES_TYPES) if (t.rx.test(ref)) return t;
    return null;
  }

  function identifyNet(net) {
    if (!net) return null;
    for (const r of RAIL_PATTERNS) if (r.rx.test(net)) return r;
    return null;
  }

  return { identifyPart, identifyNet, REFDES_TYPES, RAIL_PATTERNS };
})();
