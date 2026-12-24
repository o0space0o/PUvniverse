import { writeFileSync } from "node:fs";
import { starColors } from "../Shared/Star colors.mjs";

// Emit the exact float32 values as a constant initializer for the native renderer.
const table = starColors();
const rows = [];
for (let i = 0; i < table.length; i += 4) {
  const row = Array.from(table.subarray(i, i + 3), value => value.toPrecision(9) + "f");
  rows.push("{" + row.join(", ") + ", 0.f},");
}
writeFileSync(process.argv[2], rows.join("\n") + "\n");
