import { cpSync, readFileSync, writeFileSync } from "node:fs";

// The same sources are embedded in the native executable at resource compilation.
for (const name of ["Chillzone.js", "Realtime.js"]) {
  cpSync(new URL("../Shared/" + name, import.meta.url), new URL("Public/Shared/" + name, import.meta.url));
}

// Keep the opening's particle trajectories and timing identical in both renderers.
for (const name of ["Expansion", "Black hole", "Electron"]) {
  const source = readFileSync(new URL("../Shared/" + name + ".hlsl", import.meta.url), "utf8");
  writeFileSync(new URL("Public/Shared/" + name + ".js", import.meta.url),
    "export default " + JSON.stringify(source) + ";\n");
}

// Serve the same songs that the Windows executable embeds.
for (const name of ["Lost and found.mp3", "Finding yourself in the void.mp3"]) {
  cpSync(new URL("../Media/" + name, import.meta.url), new URL("Public/Shared/" + name, import.meta.url));
}
