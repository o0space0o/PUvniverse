import { readFileSync, readdirSync } from "node:fs";
import { readCatalog } from "../Shared/Observatory/Catalog.js";

// Both hosts use the same local paths. Assemble the full set in memory so
// Windows needs neither a website checkout nor an intermediate asset folder.
const shared = new URL("../Shared/", import.meta.url);
const read = name => readFileSync(new URL(name, shared));
const lines = name => read(name).toString("utf8").trim().split(/\r?\n/);
export const observatory = new Map();
function moduleData(name, data, declaration = "export default ") {
  observatory.set("Shared/" + name + ".js", Buffer.from(declaration + JSON.stringify(data) + ";\n"));
}

for (const name of readdirSync(new URL("Observatory/", shared)).sort()) {
  if (name.endsWith(".js") || ["index.html", "Observatory.css", "Aim.svg", "Star.png"].includes(name))
    observatory.set(name, read("Observatory/" + name));
}
for (const name of ["Oxanium.ttf", "Oxanium license.txt"])
  observatory.set(name, read("../Resources/" + name));
observatory.set("Smoke.js", read("Smoke.js"));
observatory.set("Shared/Star colors.js", read("Star colors.mjs"));
for (const name of ["Third-party notices.txt", "Chillzone.js", "Realtime.js"])
  observatory.set("Shared/" + name, read(name));

const impact = read("Impact.hlsl").toString("utf8") + "\n";
for (const name of [
  "Expansion", "Asteroid", "Asteroid light", "Black hole", "Binary orbit", "Cloud colors",
  "Cloud shapes", "Cloud sites", "Cloud flow", "Cloud light", "Cloud interior",
  "Starlight", "Spectrum", "Formation", "Distance", "Dust",
  "Encounters", "Electron", "Film", "Galaxies", "Portals", "Transfer", "Interface particles",
]) {
  const prefix = name.startsWith("Asteroid") ? impact : "";
  moduleData(name, prefix + read(name + ".hlsl").toString("utf8"));
}

// Legacy playlists may refer to a song by its former numbered ID. Publish
// the digest lookup and a validated catalog snapshot without music files.
const retired = {};
for (const row of lines("Music tracks.inc")) {
  if (!row || row.startsWith("//")) continue;
  const old = /^PUV_RETIRED\("(song\d+)", "([0-9a-f]{64})"\)$/.exec(row);
  if (!old || retired[old[1]]) throw new Error("Invalid legacy music track: " + row);
  retired[old[1]] = old[2];
}
moduleData("Music tracks", retired, "export const retired = ");
moduleData("Albums", await readCatalog(new Response(read("Albums.json"))));

const controls = lines("Controls.inc").map(line => {
  const [, page, id, fields] = /^PUV_CONTROL\((\w+), (\w+), (.+)\)$/.exec(line);
  return [page, id, ...JSON.parse("[" + fields + "]")];
});
moduleData("Controls", controls);

const guide = lines("Guide.inc").map(line => {
  const [, page, id, text] = /^PUV_GUIDE\((\w+), (\w+), "(.+)"\)$/.exec(line);
  if (!controls.some(c => c[0] === page && c[1] === id)) throw new Error("Unbound guide step " + id);
  return [id, text];
});
if (guide.length !== controls.length || new Set(guide.map(([id]) => id)).size !== controls.length)
  throw new Error("Missing or repeated guide content");
moduleData("Guide", Object.fromEntries(guide));

const tour = lines("Tour.inc").map(line => {
  const section = /^PUV_SECTION\((\w+)\)$/.exec(line);
  if (section) return [section[1]];
  const [, page, leaf, id, fields] = /^PUV_STEP\((\w+), (-?\d+), (\w+), (.+)\)$/.exec(line);
  const [title, help] = JSON.parse("[" + fields + "]");
  return [page, Number(leaf), id, title, help];
});
for (const page of new Set(controls.map(([page]) => page))) {
  if (tour.filter(step => step.length === 1 && step[0] === page).length !== 1)
    throw new Error("Missing or repeated tour section " + page);
}
moduleData("Tour", tour);
