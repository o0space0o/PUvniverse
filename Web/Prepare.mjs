import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { readCatalog } from "./Public/Catalog.js";

// Refuse invalid release metadata before changing any generated files.
const albums=await readCatalog(new Response(readFileSync(new URL("../Shared/Albums.json",import.meta.url))));
const publicShared = new URL("Public/Shared/", import.meta.url);
mkdirSync(publicShared, { recursive: true });
cpSync(new URL("../Shared/Star%20colors.mjs", import.meta.url), new URL("Star%20colors.js", publicShared));
cpSync(new URL("../Shared/Third-party%20notices.txt", import.meta.url), new URL("Third-party%20notices.txt", publicShared));

// The browser uses the grid and guest protocol independently of the installed Windows panel.
for (const name of ["Chillzone.js", "Realtime.js"]) {
  cpSync(new URL("Modules/" + name, import.meta.url), new URL(name, publicShared));
}

// Share the particle rendering formulas between Windows and WebGL.
for (const name of ["Expansion", "Asteroid", "Asteroid light", "Black hole", "Binary orbit", "Cloud colors", "Cloud shapes", "Cloud sites", "Cloud flow", "Starlight", "Spectrum", "Distance", "Encounters", "Electron", "Portals", "Transfer", "Interface particles"]) {
  const folder = name === "Electron" ? "Modules/" : "../Shared/";
  const impact = name.startsWith("Asteroid") ? readFileSync(new URL("../Shared/Impact.hlsl", import.meta.url), "utf8") + "\n" : "";
  const source = impact + readFileSync(new URL(folder + name + ".hlsl", import.meta.url), "utf8");
  writeFileSync(new URL("Public/Shared/" + name + ".js", import.meta.url),
    "export default " + JSON.stringify(source) + ";\n");
}

// Legacy playlists may refer to a song by its former numbered ID.
// Keep the digest lookup but publish no music files with the app.
const retired = {};
const rows = readFileSync(new URL("../Shared/Music%20tracks.inc",import.meta.url),"utf8").trim().split(/\r?\n/);
for (const row of rows) {
  if(!row || row.startsWith("//")) continue;
  const old = /^PUV_RETIRED\("(song\d+)", "([0-9a-f]{64})"\)$/.exec(row);
  if (!old || retired[old[1]]) throw new Error("Invalid legacy music track: " + row);
  retired[old[1]] = old[2];
}
writeFileSync(new URL("Music tracks.js",publicShared),"export const retired = "+JSON.stringify(retired,null,2)+";\n");
// Remove only generated sections from earlier local web builds.
const audio = new URL("Audio/", publicShared);
for (const folder of [publicShared,audio]) {
  if(!existsSync(folder)) continue;
  const files = readdirSync(folder,{withFileTypes:true});
  for (const file of files) if (file.isFile() && /\.mp3$/i.test(file.name))
    unlinkSync(new URL(encodeURIComponent(file.name),folder));
}

const controls = readFileSync(new URL("../Shared/Controls.inc", import.meta.url), "utf8")
  .trim().split(/\r?\n/).map(line => {
    const [, page, id, fields] = /^PUV_CONTROL\((\w+), (\w+), (.+)\)$/.exec(line);
    return [page, id, ...JSON.parse("[" + fields + "]")];
  });
writeFileSync(new URL("Controls.js", publicShared), "export default " + JSON.stringify(controls, null, 2) + ";\n");

// Keep a small metadata snapshot so the library can open during a refresh.
writeFileSync(new URL("Albums.js",publicShared),"export default "+JSON.stringify(albums,null,2)+";\n");

const guide = readFileSync(new URL("../Shared/Guide.inc", import.meta.url), "utf8")
  .trim().split(/\r?\n/).map(line=>{
    const [,page,id,text]=/^PUV_GUIDE\((\w+), (\w+), "(.+)"\)$/.exec(line);
    if (!controls.some(c=>c[0]===page&&c[1]===id)) throw new Error("Unbound guide step "+id);
    return [id,text];
  });
if(guide.length!==controls.length || new Set(guide.map(([id])=>id)).size!==controls.length)
  throw new Error("Missing or repeated guide content");
writeFileSync(new URL("Guide.js",publicShared),"export default "+JSON.stringify(Object.fromEntries(guide),null,2)+";\n");

const tour=readFileSync(new URL("../Shared/Tour.inc",import.meta.url),"utf8").trim().split(/\r?\n/).map(line=>{
  const section=/^PUV_SECTION\((\w+)\)$/.exec(line);
  if(section) return [section[1]];
  const [,page,leaf,id,fields]=/^PUV_STEP\((\w+), (-?\d+), (\w+), (.+)\)$/.exec(line);
  const [title,help]=JSON.parse("["+fields+"]");
  return [page,Number(leaf),id,title,help];
});
for(const page of new Set(controls.map(([page])=>page))) {
  if(tour.filter(step=>step.length===1 && step[0]===page).length!==1)
    throw new Error("Missing or repeated tour section "+page);
}
writeFileSync(new URL("Tour.js",publicShared),"export default "+JSON.stringify(tour,null,2)+";\n");
