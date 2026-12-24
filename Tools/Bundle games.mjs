import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv[2]) throw Error("Pass the game bundle output file.");
await import("../Web/Prepare.mjs");
const root = fileURLToPath(new URL("../Web/Public/", import.meta.url));
const types = { ".html": 1, ".js": 2, ".css": 3, ".svg": 4, ".woff2": 5, ".ico": 6, ".ttf": 7, ".png": 8, ".txt": 9 };
const files = await readdir(root, { recursive: true, withFileTypes: true });
const header = Buffer.alloc(8);
header.write("PUVG");
const records = [header];
for (const file of files) {
  const type = types[extname(file.name)];
  if (!file.isFile() || !type) continue;
  const path = join(file.parentPath, file.name);
  const name = relative(root, path).split(/[\\/]/).map(encodeURIComponent).join("/");
  if (name.startsWith("Previews/")) continue;
  const bytes = await readFile(path);
  const route = Buffer.from(name);
  if (route.length > 255) throw Error("Invalid game path " + basename(path));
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
