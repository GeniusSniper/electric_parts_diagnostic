/* ============================================================
 * diagnostics.js — guided fault-finding decision trees for PC
 * and phone boards, with a small wizard engine.
 * Each step: what to measure, where, and what the reading means.
 * ============================================================ */

const Diagnostics = (() => {

  const FLOWS = {

    /* ================= PC ================= */

    "pc-no-power": {
      group: "PC / Motherboard",
      title: "Desktop won't power on",
      desc: "No fans, no LEDs when pressing the power button.",
      warn: "Unplug AC before continuity checks. PSU capacitors hold charge — never open a PSU.",
      start: "psu",
      steps: {
        psu: {
          title: "1 · Verify the power supply",
          text: "Rule out the PSU before touching the board. Unplug the 24-pin from the motherboard.",
          measure: "<b>Paper-clip test:</b> short the green wire (PS_ON, pin 16) to any black wire (GND) on the 24-pin, then switch AC on. <b>Expected:</b> PSU fan spins and the yellow wires read <b>12 V</b>, red <b>5 V</b>, orange <b>3.3 V</b> to ground.",
          options: [
            { label: "PSU doesn't start or voltages are wrong", next: "psu-bad" },
            { label: "PSU is fine — all rails in spec", next: "standby" },
          ],
        },
        "psu-bad": { verdict: "fault", title: "Faulty power supply",
          text: "The PSU fails its own self-start, so the motherboard never gets a chance.",
          actions: ["Replace the PSU (match wattage and connectors).", "Also verify 12 V stays in spec under load — a PSU can pass unloaded and still fail under load.", "If a new PSU immediately dies: suspect a short on the motherboard — continue with the short-finding flow."] },
        standby: {
          title: "2 · Check 5 V standby on the board",
          text: "Reconnect the 24-pin, AC on, PC still 'off'. The board must have standby power before the button can do anything.",
          measure: "Measure <b>pin 9 (purple, +5VSB)</b> on the 24-pin against ground. <b>Expected: 5 V</b> whenever AC is connected.",
          options: [
            { label: "5VSB missing at the connector", next: "psu-bad" },
            { label: "5VSB present", next: "pwrbtn" },
          ],
        },
        pwrbtn: {
          title: "3 · Test the power button path",
          text: "Bypass the case wiring: pull the front-panel PWR_SW header pins and short them briefly with a screwdriver.",
          measure: "The idle voltage across the PWR_BTN header pins should be <b>~3.3 V</b>, dropping to 0 V when shorted. If it's already 0 V idle, something is holding it down.",
          options: [
            { label: "Board starts when shorting the header", next: "case-btn" },
            { label: "Header idle voltage is 0 V", next: "stuck-low" },
            { label: "3.3 V present, shorting does nothing", next: "psu-on" },
          ],
        },
        "case-btn": { verdict: "fix", title: "Case button / front-panel wiring",
          text: "The board is healthy — the case power button or its wiring is broken.",
          actions: ["Replace or re-seat the front-panel connector (check the pinout silkscreen).", "Test the case button with continuity: 0 Ω pressed, open released."] },
        "stuck-low": { verdict: "fault", title: "PWR_BTN held low",
          text: "The power-button net is stuck at ground, so the board thinks the button is always pressed (or ESD protection died).",
          actions: ["Disconnect all front-panel wiring and retest.", "Check the small ESD diode/capacitor on the PWR_BTN trace for a short (diode mode ≈ 0.000 V = bad).", "On laptops this is often a liquid-damaged keyboard — disconnect the internal keyboard and try."] },
        "psu-on": {
          title: "4 · Does PS_ON get pulled low?",
          text: "When the button is pressed, the board's EC/SIO chip must pull PS_ON (24-pin pin 16, green) to ground to start the PSU.",
          measure: "Probe <b>pin 16 (green)</b> to ground while shorting the power-button header. <b>Expected:</b> ~3–5 V idle → <b>0 V</b> while pressed.",
          options: [
            { label: "PS_ON never goes low", next: "ec-fault" },
            { label: "PS_ON goes low but PSU doesn't start", next: "psu-bad" },
            { label: "PS_ON goes low, PSU starts, then shuts off instantly", next: "short-hunt" },
          ],
        },
        "ec-fault": { verdict: "fault", title: "Power-sequencing logic (SIO/EC) not responding",
          text: "Standby power and button are fine, but the Super-I/O / embedded controller never asserts PS_ON.",
          actions: ["Clear CMOS (remove coin cell 1 min, or short the CLR_CMOS jumper) — corrupted state blocks power-on surprisingly often.", "Check the SIO chip's own supplies: 3VSB rail at its VCC pin (use the board viewer to find it).", "Check crystal next to the SIO (32.768 kHz) isn't cracked.", "If those pass, the SIO/EC chip itself is the suspect — board-level repair or replacement."] },
        "short-hunt": {
          title: "5 · PSU trips — find the short",
          text: "The PSU starting then cutting out is over-current protection. Something downstream is shorted.",
          measure: "AC off. Diode mode from each main rail to ground: <b>12 V rails</b> (yellow / EPS / PCIe), <b>5 V</b>, <b>3.3 V</b>. A reading of <b>0.000–0.010 V</b> = dead short. Compare: healthy rails read ~0.1–0.4 V.",
          options: [
            { label: "Found a rail reading ≈0.000", next: "short-isolate" },
            { label: "No short on main rails", next: "vrm-check" },
          ],
        },
        "short-isolate": { verdict: "fault", title: "Shorted rail — isolate the component",
          text: "A MOSFET, ceramic capacitor, or IC on that rail has failed short.",
          actions: ["Unplug everything optional (GPU, drives, RAM, M.2) and retest after each — the short may be in a plug-in device.", "Feel/scan for heat: inject a current-limited 1–2 V (bench supply) into the shorted rail and find the hot part with a thermal camera or IPA evaporation.", "Most common culprits: VRM high-side MOSFETs (short 12 V to VCORE) and ceramic caps near the failed area.", "Replace the shorted part and check the fuse/inductor feeding it."] },
        "vrm-check": { verdict: "fault", title: "Momentary trip without a hard short",
          text: "The board starts a power sequence and aborts — usually a rail failing to come up or a bad PGOOD.",
          actions: ["Re-test with minimum config: CPU + 1 RAM stick, no GPU/drives.", "Measure VRM output (the big coils near the CPU) during the on-attempt — should blip to ~1 V. Nothing = VRM controller/enable issue.", "Check each buck-converter coil on the board for its rail voltage during the attempt (board viewer → search 'L').", "A failing CPU or bent socket pins can also abort the sequence — inspect the socket."] },
      },
    },

    "pc-no-post": {
      group: "PC / Motherboard",
      title: "Powers on but no display (no POST)",
      desc: "Fans spin, but the screen stays black / no beeps.",
      start: "leds",
      steps: {
        leds: {
          title: "1 · Read the board's own diagnostics",
          text: "Most boards tell you where they stall: EZ-Debug LEDs (CPU/DRAM/VGA/BOOT), a 2-digit POST code display, or beep codes with a speaker attached.",
          options: [
            { label: "CPU LED stuck / code in 00–19 range", next: "cpu-stage" },
            { label: "DRAM LED stuck / memory beep code", next: "ram-stage" },
            { label: "VGA/BOOT LED stuck", next: "gpu-stage" },
            { label: "No debug indicators available", next: "minimum" },
          ],
        },
        minimum: {
          title: "2 · Strip to minimum configuration",
          text: "Motherboard + CPU + one RAM stick in slot A2 + PSU. No GPU (use iGPU if any), no drives, no USB devices.",
          measure: "Also clear CMOS: coin cell out for a minute or short the CLR_CMOS pins. A bad OC/XMP profile is the #1 soft cause of no-POST.",
          options: [
            { label: "Now it POSTs", next: "add-back" },
            { label: "Still nothing", next: "rails" },
          ],
        },
        "add-back": { verdict: "fix", title: "One of the removed parts is the culprit",
          text: "Add components back one at a time, testing each boot, until the failure returns — the last part added is your fault.",
          actions: ["Common offenders in order: GPU seating/power cables, a dead RAM stick, a shorted USB device or front-panel port, an M.2 drive holding a PCIe lane down."] },
        rails: {
          title: "3 · Verify the power sequence completed",
          text: "Fans spinning only proves 12 V. POST needs every rail up, in order.",
          measure: "With the board 'running', measure (board viewer → search these):<br>• <b>VCORE</b> at the coils by the CPU: 0.6–1.35 V<br>• <b>VCCSA / VCCIO</b>: ~1.05 V<br>• <b>VDDQ</b> (RAM slots): 1.2 V DDR4 / 1.1 V DDR5 / 1.35 V DDR3L<br>• <b>PCH core</b>: ~1.05 V",
          options: [
            { label: "A rail is missing or far out of spec", next: "rail-dead" },
            { label: "All rails present", next: "clockreset" },
          ],
        },
        "rail-dead": { verdict: "fault", title: "Dead rail found",
          text: "Whatever that rail feeds can't run — the missing rail is your fault domain.",
          actions: ["Find the regulator that makes the rail (follow the coil back to its driver IC in the board viewer).", "Check the regulator's input voltage, then its EN pin (should be logic-high), then PGOOD.", "EN high + input good + no output = replace regulator. EN low = the sequencer upstream never asked for it (check the previous rail's PGOOD)."] },
        clockreset: {
          title: "4 · Clock and reset",
          text: "Rails are up — the CPU also needs a clock and reset release.",
          measure: "• <b>PLTRST# / reset line</b> should sit <b>high</b> (~3.3 V) after power-on. Stuck low = platform held in reset.<br>• Base clock crystal (24/25 MHz near the PCH) needs a scope to verify.<br>• RGB/standby LEDs pulsing on-off-on = board is power-cycling in a loop.",
          options: [
            { label: "Reset stuck low / board loops", next: "held-reset" },
            { label: "Everything measures fine", next: "cpu-stage" },
          ],
        },
        "held-reset": { verdict: "fault", title: "Platform held in reset",
          text: "A supervisor (EC/PCH) refuses to release reset — usually a PGOOD it never received or corrupted firmware.",
          actions: ["Trace which PGOOD feeds the reset logic and find the rail that isn't reporting good.", "Reflash the BIOS chip with a programmer (CH341A + clip) — corrupted BIOS commonly presents exactly like this.", "Inspect for liquid damage / corrosion around the EC and PCH."] },
        "cpu-stage": { verdict: "fault", title: "CPU-stage failure",
          text: "Power and reset are fine but execution never starts.",
          actions: ["Reseat the CPU; inspect socket pads/pins with magnification — one bent pin is enough.", "Try a known-good CPU of the same generation if possible.", "Reflash BIOS externally — a bad BIOS stalls at the CPU stage on many boards.", "Check VCCST and the CPU's auxiliary rails, not just VCORE."] },
        "ram-stage": { verdict: "fault", title: "Memory-stage failure",
          text: "The memory controller can't train the RAM.",
          actions: ["One stick, slot A2 (second from CPU on most boards). Try each stick alone.", "Clean contacts (eraser + IPA), inspect slot for debris/burn.", "Measure VDDQ at the slot: DDR4 1.2 V / DDR5 1.1 V. DDR5: the stick's own onboard PMIC can be the failure.", "Clear CMOS to drop a failed XMP/EXPO profile."] },
        "gpu-stage": { verdict: "fault", title: "Video / boot-device stage",
          text: "POST is progressing but display output fails.",
          actions: ["Try the iGPU output with the discrete GPU removed (and vice-versa).", "Reseat GPU + both ends of PCIe power cables; try another slot.", "Try a different cable/monitor input — a DP handshake failure looks identical to no-POST.", "Check the 12 V at the PCIe slot and the GPU's own rails if it has visible damage."] },
      },
    },

    "short-finding": {
      group: "PC / Motherboard",
      title: "Finding a short on any rail",
      desc: "Technique flow: locate a shorted component with a multimeter.",
      warn: "Voltage injection must be current-limited and BELOW the rail's normal voltage. Never inject into battery terminals or data lines.",
      start: "confirm",
      steps: {
        confirm: {
          title: "1 · Confirm it's really a short",
          text: "Power off, discharge caps (hold a probe across large caps or wait a minute).",
          measure: "Diode mode, red probe on GND, black on the rail. <b>0.000–0.010 V = hard short.</b> 0.02–0.15 V can be NORMAL on core rails (VCORE, GPU core) — always compare with a similar board or the same rail elsewhere before condemning it.",
          options: [
            { label: "Hard short confirmed (≈0.000)", next: "visual" },
            { label: "Low but not zero — unsure", next: "compare" },
          ],
        },
        compare: { verdict: "fix", title: "Probably normal — verify before desoldering",
          text: "Core rails have many parallel low-impedance loads; 20–150 mV diode readings are expected there.",
          actions: ["Check the same rail on a known-good board or ask in repair forums for known values.", "Measure resistance mode too: core rails are often 1–10 Ω healthy; a real short is <0.5 Ω.", "If the device also powers on, the rail isn't hard-shorted — go back to a symptom-based flow."] },
        visual: {
          title: "2 · Visual pass first",
          text: "A surprising number of shorts are visible.",
          measure: "Under magnification look for: cracked/burnt ceramic caps, discolored MOSFETs, green corrosion (liquid), solder balls bridging pins, and anything that looks 'sandier' than its neighbors.",
          options: [
            { label: "Found a damaged part", next: "found" },
            { label: "Nothing visible", next: "inject" },
          ],
        },
        inject: {
          title: "3 · Voltage injection + heat",
          text: "Make the short reveal itself thermally.",
          measure: "Bench supply on the shorted rail: set voltage to <b>≤ the rail's normal voltage</b> (e.g. 1 V into a 1.05 V rail, max 2–3 V into a 12 V rail) and current limit 1–3 A. The shorted part heats up.<br>Find it with: thermal camera → finger → isopropyl alcohol drop (evaporates over the hot part) → freeze spray.",
          options: [
            { label: "Found the hot component", next: "found" },
            { label: "Heat spreads everywhere / can't localize", next: "split" },
          ],
        },
        split: {
          title: "4 · Divide the rail",
          text: "Large rails feed many branches through inductors, ferrite beads, and 0-Ω links.",
          measure: "In the board viewer, select the shorted net and see every part on it. Desolder one side of each <b>inductor/ferrite/jumper</b> feeding a branch, retesting the diode reading each time. When the short disappears, it's in the branch you just disconnected.",
          options: [{ label: "Branch isolated — short found in a section", next: "found" }],
        },
        found: { verdict: "fix", title: "Replace the shorted part",
          text: "Remove the suspect, then re-check the rail BEFORE installing the new part.",
          actions: ["If the reading is still 0.000 with the part removed, there's a second short — keep hunting.", "Ceramic caps: same capacitance/voltage/size; MOSFETs: match part number or a true equivalent (Vds, Rds-on, gate threshold).", "Find out what killed it: shorted high-side FET upstream, overvoltage from a failed regulator, or liquid. Otherwise the new part dies too."] },
      },
    },

    /* ================= Laptop ================= */

    "laptop-dead": {
      group: "PC / Motherboard",
      title: "Laptop dead / not charging",
      desc: "No charge LED, no power, or 'plugged in, not charging'.",
      warn: "Disconnect the battery before working on the board. Check for liquid damage first — it changes everything.",
      start: "adapter",
      steps: {
        adapter: {
          title: "1 · Adapter and DC-in",
          measure: "Measure the adapter plug: barrel center-pin ≈ <b>19–20 V</b>; USB-C chargers idle at <b>5 V</b> (only negotiate 20 V with a working board). Then measure the DC jack solder points on the board.",
          text: "Half of all 'dead laptops' end here.",
          options: [
            { label: "No/low voltage from the adapter", next: "bad-adapter" },
            { label: "Adapter OK, nothing at the board jack", next: "bad-jack" },
            { label: "Voltage arrives on the board", next: "first-stage" },
          ],
        },
        "bad-adapter": { verdict: "fix", title: "Replace the adapter",
          text: "Adapter output is bad.", actions: ["Use OEM wattage or higher.", "USB-C: try a known-good 65 W+ PD charger and cable — cables fail more than bricks."] },
        "bad-jack": { verdict: "fix", title: "DC jack / cable fault",
          text: "Voltage dies between plug and board.",
          actions: ["Inspect the jack for cracked solder joints (very common — reflow/replace).", "If the jack is on a pigtail cable, test its continuity end-to-end while wiggling."] },
        "first-stage": {
          title: "2 · First-stage power path",
          text: "Adapter voltage passes through a fuse and two back-to-back 'isolation' MOSFETs before reaching the main system bus.",
          measure: "Follow the trace from the jack: <b>fuse</b> should read ~0 Ω across, then measure whether adapter voltage appears on the <b>main bus</b> (large coils/caps area; on Macs the PPBUS_G3H rail ≈ 12.6 V).",
          options: [
            { label: "Fuse open", next: "fuse-blown" },
            { label: "Fuse OK but main bus voltage missing", next: "isofets" },
            { label: "Main bus present", next: "ec-3v3" },
          ],
        },
        "fuse-blown": { verdict: "fault", title: "Input fuse blown",
          text: "Fuses blow for a reason — usually a shorted MOSFET or downstream rail.",
          actions: ["Diode-mode the main bus to ground before replacing: ≈0.000 V = find that short first (see 'Finding a short' flow).", "Replace with the same current rating only after the short is cleared."] },
        isofets: { verdict: "fault", title: "Charger IC / isolation MOSFETs not passing power",
          text: "The battery-charger IC controls the input MOSFETs; if it doesn't like what it sees (over-voltage event history, dead current-sense resistor, missing enable), it keeps them off.",
          actions: ["Diode-mode the two input MOSFETs: gate-source shorted or D-S shorted = replace.", "Check the small current-sense resistor (10–20 mΩ) in series — should be ~0 Ω, not open.", "Verify the charge IC has its own supply and I²C lines to the EC aren't stuck at 0 V.", "This IC (e.g. ISL/TI/OZ chips) is a top-3 laptop failure — replacing it is a common fix."] },
        "ec-3v3": {
          title: "3 · EC power and boot",
          text: "The embedded controller (EC/KBC) runs the power button. It needs its 3.3 V standby rail.",
          measure: "Find the <b>3VSB / PP3V3_S5</b> rail (board viewer: search 3V3): should be <b>3.3 V</b> with charger plugged in, laptop off. Also check the EC's 32.768 kHz crystal and that its firmware flash chip gets 3.3 V.",
          options: [
            { label: "3.3 V standby missing", next: "sb-reg" },
            { label: "3.3 V present but button does nothing", next: "ec-dead" },
            { label: "It powers on but shuts down after seconds", next: "runtime" },
          ],
        },
        "sb-reg": { verdict: "fault", title: "Standby regulator failure",
          text: "The always-on buck/LDO making 3.3/5 V standby is not running.",
          actions: ["Find its coil, check input voltage (main bus) at the regulator, then EN pin, then output.", "Diode-mode its output to ground — a shorted load (often the WiFi module or a USB port TVS) can drag it down: unplug peripheral modules and retest."] },
        "ec-dead": { verdict: "fault", title: "EC not responding",
          text: "Standby power exists but the EC never starts the sequence.",
          actions: ["Try the 'EC reset': unplug everything, hold power 30 s; or the pinhole reset button.", "Reflash EC/BIOS firmware with an external programmer — corrupted EC firmware is common after failed updates.", "Check the power-button flex/keyboard connector itself (short its pins directly on the board header).", "Inspect EC area for corrosion; the EC chip itself rarely dies without liquid help."] },
        runtime: { verdict: "fault", title: "Starts then dies — sequencing/thermal trip",
          text: "The EC starts the board, then a PGOOD/thermal/current fault aborts.",
          actions: ["If it dies at the same point every time (e.g. 3 s), a rail is failing under load — monitor main rails during the attempt.", "Check the CPU thermal sensor circuit and that the fan spins (some ECs abort with no fan feedback).", "Look for a rail that starts, sags, and collapses — its regulator or a partial short is the fault."] },
      },
    },

    /* ================= Phone ================= */

    "phone-dead": {
      group: "Phone",
      title: "Phone won't turn on",
      desc: "No vibration, no logo, black screen.",
      warn: "ALWAYS disconnect the battery before removing/attaching any board connector. Never pry connectors with metal against the board.",
      start: "triage",
      steps: {
        triage: {
          title: "1 · Fast triage",
          text: "Plug a USB ammeter (or a bench PSU on battery terminals) and watch the current draw when connecting power / pressing the power button.",
          measure: "<b>0 mA</b> flat = nothing alive · <b>a few mA then nothing</b> = no boot attempt · <b>pulsing draw ~50–300 mA</b> = boot-looping · <b>large draw, instantly hot</b> = short.",
          options: [
            { label: "Heavy draw / gets hot fast", next: "short" },
            { label: "0 mA — completely dead", next: "battery" },
            { label: "Pulsing — boot loop", next: "bootloop" },
            { label: "Normal-ish draw but screen black", next: "display-q" },
          ],
        },
        short: { verdict: "fault", title: "Shorted main rail",
          text: "High current at rest means VBATT / VDD_MAIN or a sub-rail is shorted.",
          measure: "",
          actions: ["Diode-mode VDD_MAIN (any big coil or the battery-connector pin after the fuse) to ground: ≈0.000 = short confirmed.", "Inject current-limited 1–3 V into the rail and find the hot part (thermal camera / alcohol). Usual suspects: decoupling caps, PMIC, charging IC after a bad charger.", "Use the board viewer: select the shorted net to list every component on it, and pull branch caps one at a time if heat doesn't localize."] },
        battery: {
          title: "2 · Battery and its path",
          measure: "Battery connector, board side, battery attached: <b>VBATT pin = 3.0–4.4 V</b>. Also check the BATT_ID/NTC pin has continuity to the battery — phones refuse to boot with a broken ID line.",
          text: "Zero current usually means power never reaches the PMIC.",
          options: [
            { label: "No voltage on the connector", next: "battery-bad" },
            { label: "VBATT present at connector", next: "vddmain" },
          ],
        },
        "battery-bad": { verdict: "fix", title: "Battery / battery path",
          text: "The board isn't receiving battery power.",
          actions: ["Try a known-good battery — deeply discharged (<2.5 V) cells play dead.", "Check the battery FPC and connector pins for damage/corrosion.", "Some boards fuse the battery line — check continuity from connector pin into the board (find the net in the board viewer)."] },
        vddmain: {
          title: "3 · Main rail and PMIC",
          text: "VBATT feeds the main PMIC, which must generate every sub-rail at power-key press.",
          measure: "• <b>VDD_MAIN</b> (after the battery fuse — measure on a large coil/cap): should equal battery voltage always.<br>• Hold power button and probe PMIC output coils (board viewer: search 'L'): expect <b>1.8 V, 3.0 V, ~1.1 V, ~0.8 V</b> rails to appear at least briefly.",
          options: [
            { label: "VDD_MAIN missing", next: "fuse" },
            { label: "VDD_MAIN OK, no sub-rails appear", next: "pmic" },
            { label: "Sub-rails appear briefly then vanish", next: "bootloop" },
          ],
        },
        fuse: { verdict: "fault", title: "Open fuse / filter in the battery line",
          text: "Battery voltage stops before the PMIC.",
          actions: ["Continuity across the main fuse/ferrite in the VBATT path (≈0 Ω good, OL blown).", "Before replacing: diode-mode VDD_MAIN to ground — a short may have blown it.", "Bridge/replace the fuse and retest current draw carefully with a current-limited supply."] },
        pmic: { verdict: "fault", title: "PMIC not starting",
          text: "Power in, nothing out: PMIC fault or a missing power-key/enable signal.",
          actions: ["Verify the power-button line: idle ~1.8 V, drops to 0 V when pressed (find PWR/PON net in the board viewer). Stuck at 0 = flex/button short — disconnect the button flex and jump manually.", "Check the PMIC's 32.768 kHz crystal (needs a scope, or just reflow/replace — cracks after drops).", "Diode-mode each PMIC output coil: one shorted output rail will keep the whole PMIC in protective shutdown — isolate that rail first.", "If all inputs are good: reball/replace the PMIC (heat-related BGA failure is common after drops/bends)."] },
        bootloop: { verdict: "fault", title: "Boot loop — a rail or load collapses",
          text: "The CPU starts booting, then power collapses and it retries.",
          actions: ["Watch which rail dips at the moment of reset (needs scope or fast meter on 1V8/VDD_SOC).", "Common causes: failing NAND (phone can't read firmware), a marginal short heating up, deeply degraded battery (try bench supply).", "Disconnect subsystems one at a time (cameras, display, charge flex) — a shorted peripheral can drag a shared rail.", "If it loops showing the logo, it's usually software/NAND, not power — try recovery/DFU mode over USB."] },
        "display-q": {
          title: "4 · Is it actually on with a dead screen?",
          text: "Normal current draw suggests the phone is alive but showing nothing.",
          measure: "Check for: charge sound/vibration on plug-in, screenshot capture sound, or the device appearing over USB (adb devices / iTunes/Finder).",
          options: [
            { label: "It responds — screen just black", next: "gotoscreen" },
            { label: "No response at all despite draw", next: "bootloop" },
          ],
        },
        gotoscreen: { verdict: "fix", title: "It's a display problem, not power",
          text: "The phone boots; the panel or its power/backlight is dead.",
          actions: ["Switch to the 'Phone display dark / backlight' flow.", "First try a known-good screen assembly — fastest test there is."] },
      },
    },

    "phone-nocharge": {
      group: "Phone",
      title: "Phone not charging",
      desc: "Plugged in: no charge icon, or drains anyway.",
      start: "basics",
      steps: {
        basics: {
          title: "1 · Cable, charger, port",
          text: "Eliminate the obvious with knowns-good.",
          measure: "Inspect the port with a light: lint compacted at the back is the single most common cause. Look for bent/burnt pins and liquid corrosion.",
          options: [
            { label: "Port dirty/damaged", next: "port" },
            { label: "Port clean, still no charge", next: "vbus" },
          ],
        },
        port: { verdict: "fix", title: "Clean or replace the port",
          text: "Mechanical port issue.",
          actions: ["Dry-pick lint out with a plastic/wood pick (not metal, port powered off).", "If pins are burnt/corroded, replace the connector or charge-flex assembly."] },
        vbus: {
          title: "2 · Does 5 V reach the board?",
          measure: "Charger plugged in: <b>VBUS</b> pin at the port / its TVS diode should read <b>5 V</b>. Diode-mode VBUS to ground (unpowered): <b>≈0.000 V = shorted</b> (bad TVS or charge IC input).",
          text: "Trace the first 20 mm of the charge path.",
          options: [
            { label: "VBUS shorted to ground", next: "tvs" },
            { label: "5 V present, still not charging", next: "cc" },
            { label: "5 V missing on board with good cable", next: "port" },
          ],
        },
        tvs: { verdict: "fault", title: "Shorted VBUS protection / charge IC input",
          text: "A voltage spike (cheap car charger…) killed the input protection.",
          actions: ["Remove the VBUS TVS diode; if the short clears, replace it (never leave it off permanently — it's the protection).", "If still shorted, diode-mode the charging IC's VBUS pins — replace the charging IC.", "Check the port's VBUS pins themselves for burn/carbon bridges."] },
        cc: {
          title: "3 · Detection lines (USB-C: CC1/CC2)",
          text: "With 5 V present, charging fails if the phone can't detect the cable.",
          measure: "USB-C: <b>CC1 and CC2</b> should each show a diode reading of ~0.4–0.8 V to ground and NOT be shorted. Lightning/micro-USB: check ID/detect pin. Also compare <b>D+ / D−</b> diode readings — must be nearly identical.",
          options: [
            { label: "CC or D+/D− reads shorted / wildly different", next: "ccbad" },
            { label: "All detection lines look sane", next: "chgic" },
          ],
        },
        ccbad: { verdict: "fault", title: "Damaged detection line",
          text: "Blown ESD diode or damaged trace on CC/ID/data lines — classic after a 'sparked' cable insertion.",
          actions: ["Replace the ESD array on the affected line (find it in the board viewer: parts on the CC1/CC2 nets).", "Charging in only one plug orientation = one CC line dead — confirms this diagnosis.", "If the ESD parts are fine, follow the trace to the charging/PD controller and check its pin."] },
        chgic: {
          title: "4 · Charging IC and battery handshake",
          text: "Power and detection are fine — the charge controller isn't doing its job.",
          measure: "While plugged in, measure the charging IC's <b>output toward the battery</b> (SW node coil / BAT pin): should show ~4.0–4.4 V trying to charge. Also verify the battery NTC/ID line — a broken thermistor line makes the IC refuse to charge (safety).",
          options: [
            { label: "No output from charge IC", next: "chgic-bad" },
            { label: "Output present but battery % never rises", next: "gauge" },
          ],
        },
        "chgic-bad": { verdict: "fault", title: "Charging IC failure",
          text: "The IC has input power, enable, and detection, but produces no charge current.",
          actions: ["Check its I²C lines aren't stuck at 0 V (a stuck bus means the SoC never enabled it — could be another device shorting the bus).", "Replace the charging IC (Tigris/Tristar-class parts on iPhones, SMB/BQ-series on Android are routine swaps).", "After replacement verify charge current with a USB ammeter."] },
        gauge: { verdict: "fault", title: "Fuel gauge / battery pack",
          text: "Charging happens electrically but is misreported.",
          actions: ["Try a new original battery — the pack's internal gauge/protection board is the usual liar.", "Calibrate: full charge, full discharge, full charge.", "If a new battery reads wrong too, the board-side gauge circuit (sense resistor near the battery connector) needs checking — a lifted sense line reads 0% forever."] },
      },
    },

    "phone-display": {
      group: "Phone",
      title: "Display dark / backlight out",
      desc: "Phone sounds on, but screen is black or image is extremely dim.",
      start: "dimcheck",
      steps: {
        dimcheck: {
          title: "1 · Dim image or truly black?",
          text: "Shine a flashlight at an angle onto the glass while the phone is on.",
          measure: "Ghost image visible under flashlight = panel works, <b>backlight circuit dead</b> (LCD phones). Truly black = panel/data problem. (OLED has no backlight — a black OLED with sounds = panel or display power.)",
          options: [
            { label: "Ghost image visible (LCD)", next: "backlight" },
            { label: "Completely black", next: "panel" },
          ],
        },
        backlight: {
          title: "2 · Backlight boost circuit",
          text: "The backlight runs at 16–25 V from a boost converter: driver IC + coil + Schottky diode + filter, usually near the display connector.",
          measure: "Screen on (brightness max): <b>backlight anode pin</b> at the display connector should read <b>16–25 V</b>. Check the chain: battery voltage into the boost coil → switching → diode → anode. Diode-mode the anode net to ground: short = blown driver/diode/cap.",
          options: [
            { label: "No voltage at anode", next: "bl-driver" },
            { label: "Anode voltage present", next: "bl-panel" },
          ],
        },
        "bl-driver": { verdict: "fault", title: "Backlight driver chain fault",
          text: "The boost converter isn't producing the LED voltage.",
          actions: ["Check the backlight fuse/filter (tiny part near the driver — very common open after connector mishaps): 0 Ω good.", "Verify the driver IC gets battery voltage and an enable/PWM signal when brightness is up.", "Diode-mode the Schottky and output cap for shorts; replace the driver IC if inputs are all present.", "This circuit dies when a display is plugged in with the battery connected — hence the warning."] },
        "bl-panel": { verdict: "fix", title: "Panel-side backlight fault",
          text: "Board delivers backlight power; the panel doesn't light.",
          actions: ["Replace the display assembly (LED string in the panel is open).", "Before that, inspect the display connector pins for bent/burnt anode pins."] },
        panel: {
          title: "3 · Display power + data",
          text: "For a truly black screen, verify the board feeds the panel at all.",
          measure: "At the display connector (board viewer: search LCD/DISP or J4): expect <b>1.8 V</b> logic rail and panel bias rails (<b>+5.5/−5.5 V</b> on many LCDs, ELVDD/ELVSS on OLED). MIPI data lines can't be checked with a meter — but their diode readings should match each other.",
          options: [
            { label: "Rails missing at connector", next: "disp-pmic" },
            { label: "Rails present", next: "try-panel" },
          ],
        },
        "disp-pmic": { verdict: "fault", title: "Display power circuit fault",
          text: "The display PMIC (or its enable from the SoC) is down.",
          actions: ["Find the display PMIC near the connector; check its input (battery/1.8 V) and EN.", "Diode-mode its outputs — a shorted output cap kills the rail.", "After drops, reflow/reball of the display PMIC is a known fix on several models."] },
        "try-panel": { verdict: "fix", title: "Likely the panel or connector",
          text: "Board-side power is all present.",
          actions: ["Try a known-good display assembly.", "Inspect/clean the connector; look for torn pins or a lifted latch.", "If a new panel is also black, suspect MIPI lines: broken ESD filter components in the data path (check every tiny part on the MIPI nets in the board viewer)."] },
      },
    },

    "usb-dead": {
      group: "Universal",
      title: "USB port not working",
      desc: "Port doesn't detect devices / no data / no power out.",
      start: "power",
      steps: {
        power: {
          title: "1 · Does the port supply 5 V?",
          measure: "Device on: measure <b>VBUS</b> (outer pins on USB-A, or A4/B4 pins on USB-C) to ground: <b>5 V</b> expected.",
          text: "Split the problem: power vs data.",
          options: [
            { label: "No 5 V out", next: "vbus-path" },
            { label: "5 V present but devices not detected", next: "data" },
          ],
        },
        "vbus-path": { verdict: "fault", title: "VBUS supply path",
          text: "Each port's 5 V goes through a current-limit switch or poly-fuse.",
          actions: ["Find the power-switch IC / polyfuse for that port (board viewer: follow the VBUS net).", "Polyfuse: ~0 Ω good. Power-switch IC: check input 5 V, EN pin, then output — replace if in+EN good, out dead.", "Diode-mode VBUS to ground: a short (0.000) means a blown TVS or something plugged in destroyed the port — clear the short first."] },
        data: {
          title: "2 · Data lines",
          measure: "Unpowered, diode-mode <b>D+</b> and <b>D−</b> to ground: both should read <b>≈0.4–0.7 V and within ~0.05 V of each other</b>. One reading 0.000 (short) or OL (open) = fault on that line.",
          text: "USB 2.0 data is a matched pair — asymmetric readings are diagnostic gold.",
          options: [
            { label: "D+/D− asymmetric, shorted, or open", next: "esd" },
            { label: "Data lines read fine", next: "controller" },
          ],
        },
        esd: { verdict: "fault", title: "Blown ESD protection / broken trace",
          text: "The tiny ESD diode array on the data pair is the usual casualty (static, hot-plug spikes).",
          actions: ["Locate the ESD array next to the port (board viewer: parts on the D+/D− nets). Shorted = remove it and retest; if data works, fit a replacement.", "OL reading = broken trace or torn pin: continuity from connector pin to the ESD part and onward.", "Re-solder the connector shell and pins — cracked joints from cable strain mimic all of this."] },
        controller: { verdict: "fault", title: "Upstream controller / configuration",
          text: "The physical layer is fine; the problem is upstream.",
          actions: ["Try the port with a live USB (booted OS): check whether the controller enumerates at all (Device Manager / lsusb).", "Front-panel ports: re-seat the internal header cable — try the rear ports to compare.", "Check the hub/re-driver IC between port and chipset if this board has one (its 3.3/1.2 V rails, crystal).", "If ALL ports are dead, look at the chipset's USB power rails and BIOS settings rather than one port's parts."] },
      },
    },
  };

  /* ================= wizard engine ================= */

  const listEl = document.getElementById("diag-list");
  const panelEl = document.getElementById("diag-panel");
  let activeFlow = null, path = [];

  const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

  function renderList() {
    const groups = {};
    for (const [id, f] of Object.entries(FLOWS)) (groups[f.group] ??= []).push([id, f]);
    listEl.innerHTML = Object.entries(groups).map(([g, items]) =>
      `<h3>${esc(g)}</h3>` + items.map(([id, f]) =>
        `<button class="diag-item${activeFlow === id ? " active" : ""}" data-flow="${id}">
           ${esc(f.title)}<small>${esc(f.desc)}</small></button>`).join("")
    ).join("");
    listEl.querySelectorAll(".diag-item").forEach(btn =>
      btn.addEventListener("click", () => startFlow(btn.dataset.flow)));
  }

  function startFlow(id) {
    activeFlow = id;
    path = [FLOWS[id].start];
    renderList();
    renderStep();
  }

  function renderStep() {
    const flow = FLOWS[activeFlow];
    const stepId = path[path.length - 1];
    const step = flow.steps[stepId];
    const crumb = `Step ${path.length}` + (path.length > 1 ? ` · <a class="net-link" id="diag-back">← back</a>` : "");

    let html = `<div class="diag-step">
      <div class="diag-flow-title">${esc(flow.group)} — ${esc(flow.title)}</div>
      <div class="diag-breadcrumb">${crumb}</div>`;
    if (path.length === 1 && flow.warn) html += `<div class="warn-box">⚠ ${flow.warn}</div>`;

    if (step.verdict) {
      html += `<div class="diag-verdict ${step.verdict === "fix" ? "fix" : "fault"}">
        <h3>${step.verdict === "fix" ? "✅" : "🔧"} ${esc(step.title)}</h3>
        <div>${step.text}</div>
        ${step.actions ? `<ul>${step.actions.map(a => `<li>${a}</li>`).join("")}</ul>` : ""}
      </div>
      <button class="ghost-btn diag-restart" id="diag-restart">↺ Restart this flow</button>`;
    } else {
      html += `<h2>${esc(step.title)}</h2>
        <div class="diag-text">${step.text || ""}</div>
        ${step.measure ? `<div class="diag-measure">📏 ${step.measure}</div>` : ""}
        <div class="diag-options">${step.options.map((o, i) =>
          `<button class="diag-opt" data-next="${o.next}">${esc(o.label)}</button>`).join("")}</div>`;
    }
    html += `</div>`;
    panelEl.innerHTML = html;

    panelEl.querySelectorAll(".diag-opt").forEach(b =>
      b.addEventListener("click", () => { path.push(b.dataset.next); renderStep(); }));
    const back = panelEl.querySelector("#diag-back");
    if (back) back.addEventListener("click", () => { path.pop(); renderStep(); });
    const restart = panelEl.querySelector("#diag-restart");
    if (restart) restart.addEventListener("click", () => startFlow(activeFlow));
    panelEl.scrollTop = 0;
  }

  renderList();
  return { FLOWS };
})();
