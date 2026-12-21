import { cpSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";

const publicShared = new URL("Public/Shared/", import.meta.url);
mkdirSync(publicShared, { recursive: true });
cpSync(new URL("../Shared/Third-party%20notices.txt", import.meta.url), new URL("Third-party%20notices.txt", publicShared));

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

// Read the same playlist that Windows embeds in the executable.
const rows = readFileSync(new URL("../Shared/Music%20tracks.inc", import.meta.url), "utf8").trim().split(/\r?\n/);
const playlist = rows.map(row => {
  const entry = /^PUV_TRACK\(\w+, "([^"]+)", "Media\/([^"\/\\]+\.mp3)"\)$/.exec(row);
  if (!entry || entry[2].startsWith(".")) throw new Error("Invalid music track: " + row);
  const [, title, file] = entry;
  return { title, file };
});
const tracks = new Set(playlist.map(track => track.file));
for (const file of tracks) {
  const name = encodeURIComponent(file);
  cpSync(new URL("../Media/" + name, import.meta.url), new URL(name, publicShared));
}
for (const file of readdirSync(publicShared, { withFileTypes: true })) {
  if (file.isFile() && file.name.endsWith(".mp3") && !tracks.has(file.name)) {
    unlinkSync(new URL(encodeURIComponent(file.name), publicShared));
  }
}
writeFileSync(new URL("Music tracks.js", publicShared), "export default " + JSON.stringify(playlist, null, 2) + ";\n");
