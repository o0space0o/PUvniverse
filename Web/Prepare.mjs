import { cpSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { segmentMusic } from "./Music segments.mjs";

const publicShared = new URL("Public/Shared/", import.meta.url);
mkdirSync(publicShared, { recursive: true });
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

// Windows embeds the originals. Publish only short, seekable sections here.
const rows = readFileSync(new URL("../Shared/Music%20tracks.inc", import.meta.url), "utf8").trim().split(/\r?\n/);
const playlist = [], retired = {}, keys = new Set();
const audio = new URL("Audio/", publicShared);
const streams = {}, assets = new Set();
mkdirSync(audio, { recursive: true });
for (const row of rows) {
  const old = /^PUV_RETIRED\("(song\d+)", "([0-9a-f]{64})"\)$/.exec(row);
  const entry = /^PUV_TRACK\(\w+, "(song\d+)", "([^"]+)", "Media\/([^"\/\\]+\.mp3)", (\d+)\)$/.exec(row);
  const key = (entry ?? old)?.[1];
  if (!key || keys.has(key) || entry?.[3].startsWith(".")) throw new Error("Invalid music track: " + row);
  keys.add(key);
  if (old) { retired[key] = old[2]; continue; }
  const [, , title, file, ms] = entry;
  const bytes = readFileSync(new URL("../Media/" + encodeURIComponent(file), import.meta.url));
  const { duration, stream } = segmentMusic(bytes, file, Number(ms), audio, assets);
  streams[key] = stream;
  playlist.push({ key, title, file, duration });
}
// Remove only obsolete generated parts and pre-streaming build copies.
for (const folder of [publicShared, audio]) {
  for (const file of readdirSync(folder, { withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith(".mp3") && !assets.has(file.name))
      unlinkSync(new URL(encodeURIComponent(file.name), folder));
  }
}
writeFileSync(new URL("Music tracks.js", publicShared),
  "export const retired = " + JSON.stringify(retired, null, 2) + ";\n" +
  "export const streams = " + JSON.stringify(streams) + ";\n" +
  "export default " + JSON.stringify(playlist, null, 2) + ";\n");

const controls = readFileSync(new URL("../Shared/Controls.inc", import.meta.url), "utf8")
  .trim().split(/\r?\n/).map(line => {
    const [, page, id, fields] = /^PUV_CONTROL\((\w+), (\w+), (.+)\)$/.exec(line);
    return [page, id, ...JSON.parse("[" + fields + "]")];
  });
writeFileSync(new URL("Controls.js", publicShared), "export default " + JSON.stringify(controls, null, 2) + ";\n");

// Share the verified byte ranges with Windows. Never unpack paths supplied by a ZIP.
const albums=[];
for (const line of readFileSync(new URL("../Shared/Music%20packs.inc",import.meta.url),"utf8").split(/\r?\n/)) {
  if (!line || line.startsWith("//")) continue;
  const [,kind,values]=/^PUV_(ALBUM|SONG|END)\((.*)\)$/.exec(line);
  const fields=JSON.parse("["+values+"]");
  if (kind==="ALBUM") {
    const [title,file,size,digest]=fields;
    albums.push({title,file,size,digest,adult:file==="24.12.26.zip",songs:[]});
  } else if (kind==="SONG") {
    const [title,size,ms,digest,offset]=fields;
    const album=albums.at(-1),last=album.songs.at(-1);
    if (offset<0 || size<=0 || offset+size>album.size || (last && last.offset+last.size>offset) ||
        !/^[a-f0-9]{64}$/.test(digest)) throw Error("Invalid track range for "+title);
    album.songs.push({title,size,ms,digest,offset});
  } else if (!albums.at(-1).songs.length) throw Error("Empty music pack");
}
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
