import { writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { observatory } from "./Observatory.mjs";

if (!process.argv[2]) throw Error("Pass the game bundle output file.");
const types = { ".html": 1, ".js": 2, ".css": 3, ".svg": 4, ".woff2": 5, ".ico": 6, ".ttf": 7, ".png": 8, ".txt": 9 };
const header = Buffer.alloc(8);
header.write("PUVG");
const records = [header];
for (const [path, bytes] of observatory) {
  const type = types[extname(path)];
  const route = Buffer.from(path.split("/").map(encodeURIComponent).join("/"));
  if (!type || route.length > 255) throw Error("Invalid game path " + path);
  const entry = Buffer.alloc(8);
  entry.writeUInt16LE(route.length, 0);
  entry.writeUInt16LE(type, 2);
  entry.writeUInt32LE(bytes.length, 4);
  records.push(entry, route, bytes);
}
header.writeUInt32LE((records.length - 1) / 3, 4);
const bundle = Buffer.concat(records);
await writeFile(resolve(process.argv[2]), bundle);
console.log("Embedded Games assets:", header.readUInt32LE(4), "files,", bundle.length, "bytes");
