import { cpSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";

const publicShared = new URL("Public/Shared/", import.meta.url);
mkdirSync(publicShared, { recursive: true });
cpSync(new URL("../Shared/Third-party%20notices.txt", import.meta.url), new URL("Third-party%20notices.txt", publicShared));

// The browser uses the grid and guest protocol independently of the installed Windows panel.
for (const name of ["Chillzone.js", "Realtime.js"]) {
  cpSync(new URL("Modules/" + name, import.meta.url), new URL(name, publicShared));
}

// Keep the opening's particle trajectories and timing identical in both renderers.
for (const name of ["Expansion", "Black hole", "Binary orbit", "Cloud colors", "Cloud shapes", "Cloud sites", "Cloud flow", "Starlight", "Spectrum", "Distance", "Encounters", "Electron", "Portals", "Transfer"]) {
  const folder = name === "Electron" ? "Modules/" : "../Shared/";
  const source = readFileSync(new URL(folder + name + ".hlsl", import.meta.url), "utf8");
  writeFileSync(new URL("Public/Shared/" + name + ".js", import.meta.url),
    "export default " + JSON.stringify(source) + ";\n");
}

// Read the same playlist that Windows embeds in the executable.
const rows = readFileSync(new URL("../Shared/Music%20tracks.inc", import.meta.url), "utf8").trim().split(/\r?\n/);
const playlist = [], retired = {}, keys = new Set();
for (const row of rows) {
  const old = /^PUV_RETIRED\("(song\d+)", "([0-9a-f]{64})"\)$/.exec(row);
  const entry = /^PUV_TRACK\(\w+, "(song\d+)", "([^"]+)", "Media\/([^"\/\\]+\.mp3)", (\d+)\)$/.exec(row);
  const key = (entry ?? old)?.[1];
  if (!key || keys.has(key) || entry?.[3].startsWith(".")) throw new Error("Invalid music track: " + row);
  keys.add(key);
  if (old) { retired[key] = old[2]; continue; }
  const [, , title, file, ms] = entry;
  // Read the bundled MPEG-1 Layer III frame count without decoding every song.
  const bytes=readFileSync(new URL("../Media/"+encodeURIComponent(file),import.meta.url));
  const tag=bytes.toString("ascii",0,3)==="ID3" ? 10+bytes.subarray(6,10).reduce((n,b)=>128*n+b,0) : 0;
  const rate=[44100,48000,32000][(bytes[tag+2]>>2)&3];
  const info=tag+((bytes[tag+3]>>6)===3?21:36);
  const marker=bytes.toString("ascii",info,info+4);
  if (!rate || !["Xing","Info"].includes(marker) || !(bytes.readUInt32BE(info+4)&1))
    throw new Error("Missing MP3 frame count in "+file);
  const duration=bytes.readUInt32BE(info+8)*1152/rate;
  if (Math.round(duration * 1000) !== Number(ms)) throw new Error("Windows duration differs for "+file);
  playlist.push({ key, title, file, duration });
}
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
writeFileSync(new URL("Music tracks.js", publicShared),
  "export const retired = " + JSON.stringify(retired, null, 2) + ";\n" +
  "export default " + JSON.stringify(playlist, null, 2) + ";\n");

const controls = readFileSync(new URL("../Shared/Controls.inc", import.meta.url), "utf8")
  .trim().split(/\r?\n/).map(line => {
    const [, page, id, fields] = /^PUV_CONTROL\((\w+), (\w+), (.+)\)$/.exec(line);
    return [page, id, ...JSON.parse("[" + fields + "]")];
  });
writeFileSync(new URL("Controls.js", publicShared), "export default " + JSON.stringify(controls, null, 2) + ";\n");

const guide = readFileSync(new URL("../Shared/Guide.inc", import.meta.url), "utf8")
  .trim().split(/\r?\n/).map(line=>{
    const [,page,id,text]=/^PUV_GUIDE\((\w+), (\w+), "(.+)"\)$/.exec(line);
    if (!controls.some(c=>c[0]===page&&c[1]===id)) throw new Error("Unbound guide step "+id);
    return [id,text];
  });
if(guide.length!==controls.length) throw new Error("Missing guide content");
writeFileSync(new URL("Guide.js",publicShared),"export default "+JSON.stringify(Object.fromEntries(guide),null,2)+";\n");

const tour=readFileSync(new URL("../Shared/Tour.inc",import.meta.url),"utf8").trim().split(/\r?\n/).map(line=>{
  const section=/^PUV_SECTION\((\w+)\)$/.exec(line);
  if(section) return [section[1]];
  const [,page,leaf,id,fields]=/^PUV_STEP\((\w+), (-?\d+), (\w+), (.+)\)$/.exec(line);
  return [page,Number(leaf),id,...JSON.parse("["+fields+"]")];
});
writeFileSync(new URL("Tour.js",publicShared),"export default "+JSON.stringify(tour,null,2)+";\n");
