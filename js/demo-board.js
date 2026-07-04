/* ============================================================
 * demo-board.js — builds a fictional (but realistic) smartphone
 * logic board so the app is explorable without any file.
 * Net names follow real repair conventions so the PartsDB
 * recognizes them and shows expected readings.
 * ============================================================ */

const DemoBoard = (() => {

  function build() {
    const parts = [];

    // 2-pin passive helper: horizontal, 1.6mm pitch
    function passive(ref, value, x, y, netA, netB, side = "top", vertical = false) {
      const dx = vertical ? 0 : 0.8, dy = vertical ? 0.8 : 0;
      parts.push({
        ref, value, package: "0402", side, x, y,
        pins: [
          { name: "1", x: x - dx, y: y - dy, net: netA },
          { name: "2", x: x + dx, y: y + dy, net: netB },
        ],
      });
    }

    // IC helper: pins around a square
    function ic(ref, value, x, y, size, pinNets, side = "top") {
      const n = pinNets.length;
      const perSide = Math.ceil(n / 4);
      const pins = pinNets.map((net, i) => {
        const s = Math.floor(i / perSide), k = i % perSide;
        const t = perSide === 1 ? 0 : (k / (perSide - 1) - 0.5) * size * 0.8;
        let px = x, py = y;
        if (s === 0) { px = x - size / 2; py = y + t; }
        if (s === 1) { px = x + t; py = y + size / 2; }
        if (s === 2) { px = x + size / 2; py = y - t; }
        if (s === 3) { px = x - t; py = y - size / 2; }
        return { name: String(i + 1), x: px, y: py, net };
      });
      parts.push({ ref, value, package: `QFN-${n}`, side, x, y, pins });
    }

    function connector(ref, value, x, y, nets, vertical = true) {
      const pins = nets.map((net, i) => ({
        name: String(i + 1),
        x: vertical ? x : x + (i - (nets.length - 1) / 2) * 1.2,
        y: vertical ? y + (i - (nets.length - 1) / 2) * 1.2 : y,
        net,
      }));
      parts.push({ ref, value, package: "FPC", side: "top", x, y, pins });
    }

    /* ---------- power input ---------- */
    connector("J1", "Battery connector", 4, 12, ["VBATT", "GND", "BATT_ID", "BATT_NTC"]);
    passive("F1", "Fuse 3A", 9, 14.5, "VBATT", "PP_VDD_MAIN");
    passive("C1", "22uF", 12, 12, "PP_VDD_MAIN", "GND");
    passive("C2", "22uF", 14, 12, "PP_VDD_MAIN", "GND");

    connector("J2", "USB-C port", 4, 40, ["VBUS", "CC1", "USB_D+", "USB_D-", "CC2", "GND"]);
    passive("D1", "TVS 5V", 8, 43, "VBUS", "GND", "top", true);
    passive("D2", "ESD array", 8, 37, "USB_D+", "GND", "top", true);
    passive("D3", "ESD array", 10, 37, "USB_D-", "GND", "top", true);

    /* ---------- charging IC ---------- */
    ic("U2", "Charging IC (buck)", 14, 40, 5, [
      "VBUS", "VBUS", "GND", "CC1",
      "CC2", "SW_CHG", "SW_CHG", "GND",
      "PP_VDD_MAIN", "CHG_I2C_SDA", "CHG_I2C_SCL", "CHG_EN",
    ]);
    passive("L1", "1uH coil", 20, 42, "SW_CHG", "PP_VDD_MAIN");
    passive("C3", "10uF", 23, 40, "PP_VDD_MAIN", "GND");

    /* ---------- PMIC and its buck rails ---------- */
    ic("U1", "Main PMIC", 20, 20, 8, [
      "PP_VDD_MAIN", "PP_VDD_MAIN", "GND", "GND",
      "SW_1V8", "SW_3V0", "SW_CPU", "SW_SOC",
      "SW_DDR", "PMIC_EN", "PWR_BTN_L", "RESET_L",
      "CHG_I2C_SDA", "CHG_I2C_SCL", "PP1V8_SLEEP", "GND",
    ]);
    passive("L2", "Coil", 27, 23, "SW_1V8", "PP1V8");
    passive("C4", "10uF", 30.5, 23, "PP1V8", "GND");
    passive("L3", "Coil", 27, 20.5, "SW_3V0", "PP3V0");
    passive("C5", "10uF", 30.5, 20.5, "PP3V0", "GND");
    passive("L4", "Coil", 27, 18, "SW_CPU", "PP_CPU_VCORE");
    passive("C6", "22uF", 30.5, 18, "PP_CPU_VCORE", "GND");
    passive("L5", "Coil", 27, 15.5, "SW_SOC", "PP_VDD_SOC");
    passive("C7", "22uF", 30.5, 15.5, "PP_VDD_SOC", "GND");
    passive("L6", "Coil", 27, 13, "SW_DDR", "PP1V1_DDR");
    passive("C8", "10uF", 30.5, 13, "PP1V1_DDR", "GND");
    passive("R1", "100k pull-up", 15, 27, "PP1V8_SLEEP", "PWR_BTN_L");
    connector("J3", "Power button flex", 4, 27, ["PWR_BTN_L", "GND", "VOL_UP_L", "VOL_DN_L"]);

    /* ---------- SoC + memory + NAND ---------- */
    ic("U5", "SoC / CPU", 38, 20, 10, [
      "PP_CPU_VCORE", "PP_CPU_VCORE", "PP_VDD_SOC", "PP_VDD_SOC",
      "PP1V8", "PP1V1_DDR", "GND", "GND",
      "USB_D+", "USB_D-", "RESET_L", "CLK_24M",
      "NAND_IO0", "NAND_CLK", "LCD_MIPI_P", "LCD_MIPI_N",
    ]);
    ic("U4", "NAND flash", 38, 34, 6, [
      "PP1V8", "PP3V0", "GND",
      "NAND_IO0", "NAND_CLK", "GND",
    ]);
    passive("Y1", "24MHz crystal", 32, 27, "CLK_24M", "GND");
    passive("C9", "100nF", 34.5, 27, "CLK_24M", "GND");

    /* ---------- display / backlight ---------- */
    connector("J4", "Display connector", 4, 55, [
      "PP1V8", "LCD_MIPI_P", "LCD_MIPI_N", "GND", "BL_ANODE", "BL_CATHODE",
    ]);
    ic("U3", "Backlight driver (boost)", 14, 55, 4, [
      "PP_VDD_MAIN", "SW_BL", "GND", "BL_EN", "BL_ANODE", "GND",
    ]);
    passive("L7", "Boost coil", 19, 57, "PP_VDD_MAIN", "SW_BL");
    passive("D4", "Schottky", 22, 57, "SW_BL", "BL_ANODE");
    passive("C10", "4.7uF 35V", 25, 55, "BL_ANODE", "GND");
    passive("R2", "BL sense", 14, 51, "BL_CATHODE", "GND");

    /* ---------- audio ---------- */
    ic("U6", "Audio amp", 30, 47, 4, [
      "PP_VDD_MAIN", "PP1V8", "GND", "SPK_P", "SPK_N", "GND",
    ]);
    connector("J5", "Speaker", 38, 47, ["SPK_P", "SPK_N"]);

    /* ---------- decoupling scatter ---------- */
    passive("C11", "100nF", 34, 12, "PP1V8", "GND");
    passive("C12", "100nF", 36, 12, "PP3V0", "GND");
    passive("C13", "100nF", 42, 26, "PP_VDD_SOC", "GND");
    passive("R3", "0Ω link", 18, 30, "CHG_EN", "PP1V8");

    /* ---------- outline: rounded phone-board shape ---------- */
    const outline = [];
    const W = 46, H = 64, r = 3;
    const pts = [];
    const corner = (cx, cy, a0) => {
      for (let i = 0; i <= 6; i++) {
        const a = a0 + (i / 6) * (Math.PI / 2);
        pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
      }
    };
    corner(W - r, H - r, 0); corner(r, H - r, Math.PI / 2);
    corner(r, r, Math.PI); corner(W - r, r, 1.5 * Math.PI);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      outline.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
    }

    return { format: "Demo", name: "Demo phone logic board", outline, parts };
  }

  return { build };
})();
