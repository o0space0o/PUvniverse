import { cpSync, readFileSync, writeFileSync } from "node:fs";

// The same sources are embedded in the native executable at resource compilation.
for (const name of ["Chillzone.js", "Realtime.js"]) {
  cpSync(new URL("../Shared/" + name, import.meta.url), new URL("Public/Shared/" + name, import.meta.url));
}

// Keep the opening's particle trajectories and timing identical in both renderers.
const expansion = readFileSync(new URL("../Shared/Expansion.hlsl", import.meta.url), "utf8");
writeFileSync(new URL("Public/Shared/Expansion.js", import.meta.url),
  "export default " + JSON.stringify(expansion) + ";\n");
