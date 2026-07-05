/* ============================================================
 * parts-db.js — knowledge base for component types and power
 * rails. Given a reference designator (R12, U5) or a net name
 * (PP3V3_S5, VCORE) it returns what the part is, how to test
 * it, and the reading it should give on a healthy board.
 * ============================================================ */

const PartsDB = (() => {

  /* ---- component types by reference-designator prefix ---- */
  const REFDES_TYPES = [
    { rx: /^P?R(?![NPV])[A-Z]*\d/i, label: "R, PR", kind: "Resistor",
      does: "Restricts how much current can flow. Used to set signal levels (pull-ups/downs), divide voltages, limit LED/base current, and sense current.",
      test: "Measure resistance (Ω mode) — ideally with one side lifted. Compare against the marked value or schematic value.",
      good: "Within ±5% of marked value. Small current-sense resistors read near 0 Ω by design.",
      fail: "Open (OL) after overheating, or drifted high. Resistors rarely short." },
    { rx: /^(P?C(?![NOR])|EC)[A-Z]*\d/i, label: "C, PC, EC", kind: "Capacitor",
      does: "Stores a small reservoir of charge. Smooths power rails, absorbs voltage spikes when chips suddenly draw current, and filters noise. Without them, rails sag and processors crash or reset.",
      test: "Diode mode across the cap (board unpowered, discharged). A short (0.000–0.005 V both ways) means the cap or anything on its rail is shorted.",
      good: "Diode mode: rises/charges, no dead short. In-circuit reading is dominated by the rail it sits on.",
      fail: "Ceramic caps fail SHORT (very common cause of dead rails). Electrolytics dry out — bulged top = replace." },
    { rx: /^(P?L(?!ED)|FL)[A-Z]*\d/i, label: "L, PL, FL", kind: "Inductor / Coil",
      does: "Resists changes in current. The key energy-storage part of every buck/boost converter: it turns the converter's fast on/off pulses into smooth DC. Every major rail on a modern board is made through a coil.",
      test: "Resistance across the two pads: should be ≈0 Ω (continuity). Coils are the best injection/measure points for buck converter rails.",
      good: "≈0–1 Ω across the coil. Voltage on it when powered = the rail's output voltage.",
      fail: "Rarely fails itself; used as a test point. No voltage on coil = converter not switching." },
    { rx: /^(P?FB|EMI|BLM)[A-Z]*\d/i, label: "FB, PFB, EMI", kind: "Ferrite bead / filter",
      does: "Passes DC freely but blocks high-frequency noise. Placed in series with power lines and cables so switching noise can't ride into sensitive circuits (or out as radio interference).",
      test: "Continuity across it — it is a resistor at DC.",
      good: "≈0 Ω. Same voltage on both sides when powered.",
      fail: "Fails OPEN after overcurrent — a blown filter often means the line behind it shorted." },
    { rx: /^P?Q[A-Z]*\d/i, label: "Q, PQ", kind: "Transistor / MOSFET",
      does: "An electrically-controlled switch (or amplifier): a small voltage on the gate turns a big current path on or off. Boards use them to switch power rails, drive converters, and protect against reverse/over-voltage.",
      test: "Diode mode: gate–source and gate–drain should NOT be a short. Drain–source shows one body-diode drop (≈0.4–0.6 V) in one direction only.",
      good: "No pin-to-pin short. Gate is high impedance.",
      fail: "MOSFETs fail SHORTED drain-to-source (passes input voltage through — dangerous) or with a leaky gate." },
    { rx: /^(P?D(?!IMM)|CR|LED)[A-Z]*\d/i, label: "D, PD, CR, LED", kind: "Diode",
      does: "A one-way valve for current. Used to rectify (boost converters), steer power between battery/adapter, clamp voltage spikes (TVS/zener), and protect data lines from static (ESD).",
      test: "Diode mode: ≈0.2–0.35 V (Schottky) or ≈0.5–0.7 V (silicon) forward, OL reverse. Zeners conduct reverse at their zener voltage.",
      good: "Clear forward drop one way, blocking the other way.",
      fail: "Short both ways (most common) or open. Shorted TVS/ESD diodes kill data lines and charge ports." },
    { rx: /^P?F(?![BLA])[A-Z]*\d/i, label: "F, PF", kind: "Fuse",
      does: "A sacrificial weak link: melts open when too much current flows, cutting power before traces burn or the battery is endangered. It protects the board by dying first.",
      test: "Continuity / resistance across it.",
      good: "≈0 Ω. Same voltage both sides when powered.",
      fail: "Open. IMPORTANT: find out WHY it blew (usually a shorted MOSFET or cap downstream) before replacing." },
    { rx: /^(P?U|IC)[A-Z]*\d/i, label: "U, PU, IC", kind: "Integrated circuit",
      does: "A complete circuit in one chip — regulator, controller, amplifier, memory, or processor. The passive parts around it exist to feed it clean power and connect its signals.",
      test: "Check every power pin has its expected rail voltage; check enable (EN) pins are pulled high; diode-mode compare pins against a known-good board.",
      good: "All supply pins at spec, no pin diode-reading of 0.000 V (short) or OL where a reading is expected.",
      fail: "Runs hot / draws current when idle, missing output rail, or physically cracked. PMICs and charging ICs are frequent failures." },
    { rx: /^(J[A-Z]*|CN|CON|P)\d/i, label: "J, CN, P", kind: "Connector",
      does: "The board's doorway to something off-board: battery, display, buttons, ports, antennas. Every signal and power line to that module funnels through these pins.",
      test: "Visual inspection for bent/corroded pins; continuity from pin to its first component.",
      good: "Clean pins, solid continuity, no liquid residue.",
      fail: "Corrosion after liquid damage, torn pads, cracked solder joints from flexing." },
    { rx: /^[XY][A-Z]*\d/i, label: "Y, X, XTAL", kind: "Crystal / Oscillator",
      does: "The heartbeat of the system: vibrates at an exact frequency to give processors and radios their sense of time. No clock, no code execution — a dead crystal is a dead board.",
      test: "Needs an oscilloscope to verify oscillation. With a multimeter you can only confirm it isn't shorted.",
      good: "Clock present at expected frequency (32.768 kHz RTC, 24/25 MHz system).",
      fail: "No clock = CPU never starts. Cracks from board flex/drops." },
    { rx: /^(SW[A-Z]*|S)\d/i, label: "SW, S", kind: "Switch / Button",
      does: "Lets a human interrupt or connect a signal — power, volume, reset. Usually just shorts its signal to ground when pressed; the chip watching that line does the rest.",
      test: "Continuity closed vs open while pressing.",
      good: "0 Ω pressed, OL released.",
      fail: "Stuck closed (device boot-loops) or open (button dead)." },
    { rx: /^(T|TR)\d/i, label: "T, TR", kind: "Transformer / coil pack",
      does: "Transfers power between two electrically isolated windings and changes voltage in the process. Provides safety isolation in supplies and drives things like CCFL/LED backlights.",
      test: "Winding continuity on each side; no primary-to-secondary continuity.",
      good: "Low resistance per winding.",
      fail: "Open winding, shorted turns (runs hot, whines)." },
    { rx: /^(BT|BAT)[A-Z]*\d/i, label: "BT, BAT", kind: "Battery / RTC cell",
      does: "Keeps something alive when main power is gone — the RTC coin cell preserves the clock and firmware settings; the main battery powers everything else.",
      test: "Voltage across terminals.",
      good: "CR2032 ≈3.0 V (replace below 2.6 V). Li-ion cell 3.0–4.35 V.",
      fail: "Dead RTC cell → lost BIOS settings/clock. Li-ion below 2.5 V may refuse to charge." },
    { rx: /^TP[A-Z]*\d/i, label: "TP", kind: "Test point",
      does: "A deliberate bare pad the factory (and you) can probe. It exists purely to make measuring this net easy — use it.",
      test: "Measure directly — that's what it's for. Check the schematic for the expected value.",
      good: "Matches the labeled rail/signal.", fail: "—" },
    { rx: /^(RN|RP)[A-Z]*\d/i, label: "RN, RP", kind: "Resistor network",
      does: "Several matched resistors in one package — typically pull-ups or series terminators for a group of data lines that must behave identically.",
      test: "Resistance between corresponding pins.",
      good: "Each element matches the marked value.",
      fail: "One element open — data/address line errors." },
    { rx: /^(VR|RV)[A-Z]*\d/i, label: "VR, RV", kind: "Varistor / regulator",
      does: "A voltage bodyguard: nearly invisible at normal voltage, it clamps hard when a surge arrives, dumping the spike to ground before it reaches the electronics.",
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

  /* ---- role inference: what THIS part does, judged by what it
   *      actually connects to on the loaded board ---- */

  const N = {
    gnd:    n => /GND|VSS|^0V$|AGND|DGND|PGND/i.test(n),
    power:  n => /^\+|VCC|VDD|PP\d|PP_|\d+V\d*|V\d+P?\d*$|VBAT|VBUS|VIN|B\+|ALW|PPBUS|MAIN/i.test(n) && !/EN$|_EN|SENSE|ISEN|CLK|SDA|SCL/i.test(n),
    sw:     n => /(^|_)SW\d*(_|$)|SW_|_LX|^LX|PHASE/i.test(n),
    enable: n => /_EN$|^EN_|ENABLE|_ON$|PON_/i.test(n),
    i2c:    n => /SDA|SCL|I2C|SMB/i.test(n),
    usb:    n => /USB.*[DPN]|D\+|D-|_DP|_DN|_DM|SSTX|SSRX/i.test(n),
    cc:     n => /(^|_)CC[12](_|$)/i.test(n),
    sense:  n => /SENSE|ISEN|ISUM|CSP|CSN|_SNS|RTN_SEN|VSEN/i.test(n),
    clock:  n => /CLK|XTAL|OSC|32K|24M|25M|MHZ/i.test(n),
    button: n => /BTN|PWR_?SW|VOL_|KEY/i.test(n),
    charge: n => /CHG|CHARG|ACIN|BATLOW|ACOK|PROCHOT/i.test(n),
    batt:   n => /VBAT|BATT|B\+/i.test(n),
    vbus:   n => /VBUS|VIN|DCIN|19V|20V|ADP/i.test(n),
    disp:   n => /LCD|MIPI|EDP|LVDS|DISP|PANEL|LCM/i.test(n),
    bl:     n => /BL_|BACKLIGHT|LED_A|VLED|LED\+/i.test(n),
    mem:    n => /DDR|DQS?\d|VDDQ|SODIMM|DIMM|MEM_/i.test(n),
    store:  n => /NAND|EMMC|SSD|SATA|NVME|FLASH/i.test(n),
    audio:  n => /SPK|SPKR|AUD|HDA_|MIC|HP[LR_]/i.test(n),
    lan:    n => /LAN|MDI|ETH|RJ45/i.test(n),
    fb:     n => /(^|_)FB(_|\d|$)|FDBK|VFB/i.test(n),
  };

  function describeRole(part) {
    const nets = [...new Set(part.pins.map(p => p.net).filter(Boolean))];
    if (!nets.length) return null;
    const has = k => nets.some(n => N[k](n));
    const get = k => nets.find(n => N[k](n));
    const powerNets = nets.filter(n => N.power(n) && !N.gnd(n));
    const rail = powerNets[0];
    const type = identifyPart(part.ref);
    const kind = type ? type.kind : "";
    const val = (part.value || "").toUpperCase();

    /* ---- passives ---- */
    if (kind === "Resistor" || kind === "Resistor network") {
      if (has("sense"))
        return { role: "Current-sense resistor", why: `Its tiny, precise resistance converts current into a millivolt signal (${get("sense")}) that a controller measures. Needed so the board can regulate charge current and shut down on overcurrent.` };
      if (/^0R?0*$|^0Ω/.test(val) || val === "0")
        return { role: "Zero-ohm link / configuration jumper", why: "Acts as a wire the factory can place or omit to route power or select options. Also a handy point to isolate a circuit branch when hunting shorts." };
      if (has("i2c") && rail)
        return { role: `I²C pull-up to ${rail}`, why: `I²C chips can only pull the bus low; this resistor pulls ${nets.find(n => N.i2c(n))} back up to ${rail}. Without it the bus floats and every chip on it goes silent.` };
      if (rail && nets.some(n => !N.power(n) && !N.gnd(n)))
        return { role: `Pull-up to ${rail}`, why: `Holds ${nets.find(n => !N.power(n) && !N.gnd(n)) || "the signal"} at a defined idle level so it isn't left floating. Floating control lines cause random behavior.` };
      if (has("gnd") && nets.some(n => !N.gnd(n)))
        return { role: "Pull-down / bias resistor", why: `Keeps ${nets.find(n => !N.gnd(n))} at a safe default (0 V) until something actively drives it.` };
      return { role: "Series / divider resistor", why: "Sets a current or voltage level between its two nets — often dampening a fast signal or scaling a voltage for an ADC or feedback pin." };
    }

    if (kind === "Capacitor") {
      if (has("gnd") && rail)
        return { role: `Decoupling capacitor for ${rail}`, why: `Sits between ${rail} and ground as a local energy reservoir: when a chip suddenly draws current, this cap supplies it instantly and keeps the rail steady. Boards need dozens of these — and a single one failing SHORT drags the whole ${rail} rail down (classic dead-board cause).` };
      if (has("clock"))
        return { role: "Crystal load capacitor", why: "Tunes the crystal to oscillate at exactly the right frequency. Wrong/damaged load caps make clocks run off-frequency or not start." };
      return { role: "Coupling / filter capacitor", why: "Passes AC signal while blocking DC between its two nets — typically audio coupling or supply filtering." };
    }

    if (kind === "Inductor / Coil") {
      if (has("sw") && rail)
        return { role: `Buck-converter output coil for ${rail}`, why: `The regulator chops its input into fast pulses on ${get("sw")}; this coil averages them into the smooth ${rail} rail. It's also your best measuring point: voltage here = the rail's output. No voltage while running = the converter isn't switching.` };
      if (rail && powerNets.length >= 2)
        return { role: `Power filter between ${powerNets[0]} and ${powerNets[1]}`, why: "Passes the DC current while keeping converter switching noise from travelling between the two rails." };
      return { role: "Filter / energy-storage coil", why: "Smooths pulsed current into steady current — part of a converter or an input filter." };
    }

    if (kind === "Ferrite bead / filter")
      return { role: rail ? `Noise filter feeding ${rail}` : "Noise filter", why: `Lets DC through but blocks high-frequency hash so the circuit behind it gets clean power. If it fails OPEN, everything behind it goes dead — check continuity across it first.` };

    /* ---- semiconductors ---- */
    if (kind === "Transistor / MOSFET") {
      if (has("enable") && rail)
        return { role: `Load switch for ${rail}`, why: `An enable signal (${get("enable")}) on its gate turns the ${rail} power path on/off so the system can power that section only when needed. Shorted = section always on (drains battery); open = section can't power up.` };
      if (has("sw"))
        return { role: "Converter power stage FET", why: `Chops the input voltage on ${get("sw")} thousands of times a second — the muscle of a buck converter. These fail SHORT and pass input voltage straight through, so check drain-source with diode mode.` };
      if (has("charge") || (has("vbus") && has("batt")))
        return { role: "Charge-path / isolation MOSFET", why: "Connects or isolates the charger and battery paths under control of the charging IC. A shorted one can back-feed or overcharge; an open one means 'plugged in, not charging'." };
      return { role: "Signal/power switch", why: "Switches whatever is on its drain under control of its gate signal — level shifting, reset logic, or powering a small load." };
    }

    if (kind === "Diode") {
      if (has("cc") || has("usb"))
        return { role: "ESD protection diode", why: `Sits on the ${get("cc") || get("usb")} line and shunts static discharge (a doorknob-zap is thousands of volts) to ground before it reaches the controller chip. They die shorted — killing the line they protect — and are a top suspect for dead USB/charge ports.` };
      if (has("vbus") || has("batt"))
        return { role: "TVS surge protector", why: `Clamps voltage spikes on ${get("vbus") || get("batt")} from bad chargers or hot-plugging. Fails short by design when overwhelmed — a 0.000 diode reading here is why the device won't charge, and replacing it often fixes the port.` };
      if (has("sw") || has("bl"))
        return { role: "Boost rectifier diode", why: `One-way valve on the boost converter: lets each energy pulse from the coil flow into the output and stops it flowing back. Dead diode = no boosted rail (commonly: no backlight).` };
      return { role: "Steering / clamp diode", why: "Forces current to flow the intended way between its two nets — power-source selection or protecting a pin from going out of range." };
    }

    if (kind === "Fuse")
      return { role: rail ? `Overcurrent fuse in the ${rail} path` : "Overcurrent fuse", why: `Everything downstream of it on ${rail || "this line"} is unpowered if it opens. It only blows for a reason — find the short before fitting a new one.` };

    if (kind === "Crystal / Oscillator")
      return { role: /32/.test(val + nets.join()) ? "Real-time / sleep clock (32.768 kHz)" : "System clock source", why: "Generates the timing reference the connected chip needs to run at all. A cracked crystal (common after drops) means that chip never wakes — no error, just silence." };

    if (kind === "Connector") {
      const target = has("batt") ? "the battery" : has("disp") ? "the display" : has("usb") || has("cc") ? "the USB port/cable" : has("audio") ? "the speaker/audio" : has("button") ? "the buttons" : has("lan") ? "the network jack" : "an off-board module";
      return { role: `Connector to ${target}`, why: `All power/signals for ${target} pass through these pins — inspect for bent pins, corrosion, and torn pads before blaming the silicon behind it.` };
    }

    if (kind === "Switch / Button")
      return { role: "User button", why: `Shorts ${nets.find(n => !N.gnd(n)) || "its signal"} to ground when pressed; the EC/PMIC watching that line reacts. Stuck closed = boot loops / won't power off.` };

    /* ---- ICs: vote on connected net families ---- */
    if (kind === "Integrated circuit") {
      const score = k => nets.filter(n => N[k](n)).length;
      const swCount = score("sw");
      if (score("charge") >= 2 || (has("vbus") && has("batt") && has("i2c")))
        return { role: "Battery charging controller", why: `Manages power flow between charger input and battery — negotiates input current, controls the charge FETs, and reports over I²C (${nets.find(n => N.i2c(n)) || "SMBus"}). If it dies: no charging, or no power path at all. One of the most-replaced chips in board repair.` };
      if (swCount >= 2 && rail)
        return { role: "Voltage regulator / PMIC", why: `Converts its input power into ${powerNets.slice(0, 3).join(", ")}${powerNets.length > 3 ? "…" : ""} via the switching nodes (${nets.filter(n => N.sw(n)).slice(0, 2).join(", ")}). Every chip fed by those rails depends on it — a dead regulator takes its whole domain down with it.` };
      if (swCount >= 1 && has("fb"))
        return { role: "Switching regulator", why: `Generates a rail through its coil and checks the result on its feedback pin. No switching = check its input voltage and enable first, then the IC itself.` };
      if (has("bl"))
        return { role: "Backlight driver", why: "Boosts battery voltage up to the ~16–25 V the LED string needs and regulates its current for brightness. Screen readable only under a flashlight? This chain is the suspect." };
      if (has("disp"))
        return { role: "Display power / interface IC", why: "Generates the panel's bias rails and/or buffers the high-speed video lanes to the screen. Between the SoC and the glass, this is the checkpoint." };
      if (score("usb") >= 1 && (has("cc") || has("vbus")))
        return { role: "USB / USB-C port controller", why: "Detects what's plugged in, negotiates power roles on the CC pins, and routes the data lanes. Dead one = port charges but no data, one-orientation-only, or fully dead." };
      if (score("mem") >= 2)
        return { role: "Memory / memory power IC", why: "Works the DDR interface or generates its precision rails (VDDQ/VTT). Memory training fails without it — no POST with RAM error." };
      if (score("store") >= 1)
        return { role: "Storage (NAND/SSD interface)", why: "Holds or accesses the firmware and OS. If it can't be read, the device boot-loops even though all power rails are perfect." };
      if (score("audio") >= 1)
        return { role: "Audio amplifier / codec", why: "Converts digital audio to speaker/headphone signals. Dies from liquid or shorted speakers; can also drag its I²C/I²S bus down and cause boot issues." };
      if (score("lan") >= 1)
        return { role: "Network PHY/controller", why: "Drives the physical network signals. Frequently damaged by surges arriving via the cable." };
      if (has("i2c") && has("button"))
        return { role: "Embedded controller / system management", why: "The always-on little brain: watches the power button, sequences the rails, talks to the battery. If it isn't happy, nothing turns on." };
      if (nets.length >= 30)
        return { role: "Main processor / SoC / chipset", why: `Touches ${nets.length} nets — the hub everything else serves. Diagnose it LAST: verify all its supply rails, clocks, and reset first, because a 'dead CPU' is usually a missing rail.` };
      if (rail && has("gnd") && nets.length <= 4)
        return { role: `Small regulator/monitor on ${rail}`, why: "A local LDO, voltage supervisor, or sensor: makes or watches a small rail for the circuit next to it." };
      return { role: "Support / logic IC", why: "Processes the signals on its connected nets. Check its power pins first — most 'dead chips' are just unfed chips." };
    }

    return null;
  }

  function identifyNet(net) {
    if (!net) return null;
    for (const r of RAIL_PATTERNS) if (r.rx.test(net)) return r;
    return null;
  }

  return { identifyPart, identifyNet, describeRole, REFDES_TYPES, RAIL_PATTERNS };
})();
