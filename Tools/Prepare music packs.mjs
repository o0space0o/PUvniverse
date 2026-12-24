import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export async function albumSources(folder) {
  const sources = await realpath(folder);
  const catalog = await readFile(new URL("../Shared/Music packs.inc", import.meta.url), "utf8");
  const albums = [];
  let album;
  for (const line of catalog.trim().split(/\r?\n/)) {
    if (line.startsWith("//")) continue;
    const start = /^PUV_ALBUM\("(\d{2}\.\d{2}\.\d{2})", "([A-Z0-9]+)", "puvalbum\d{8}", "([^"]+)", "([a-z0-9-]+)"\)$/.exec(line);
    if (start) {
      if (album) throw Error("Missing album close");
      const [, date, id, title, version] = start;
      album = { id, title, version, date, songs: [] };
    } else if (line === "PUV_END_ALBUM()") {
      if (album?.songs.length !== 5) throw Error("Expected five tracks");
      albums.push(album);
      album = null;
    } else {
      const song = /^PUV_SONG\("([^"/\\]+)", (\d+), (\d+), "([a-f0-9]{64})"\)$/.exec(line);
      if (!album || !song) throw Error("Invalid track catalog");
      const [, title, size, , digest] = song;
      const folder = join(sources, album.date);
      const file = await realpath(join(folder, title + ".mp3"));
      if (dirname(file) !== folder) throw Error("Track is outside its dated folder");
      const data = await readFile(file);
      if (data.length !== Number(size) || createHash("sha256").update(data).digest("hex") !== digest)
        throw Error("Original track does not match the catalog: " + title);
      album.songs.push(data);
    }
  }
  if (album || albums.length !== 2) throw Error("Expected two complete albums");
  return albums.map(({ id, version, songs }) => ({ id, version, data: Buffer.concat(songs) }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [, , source, target] = process.argv;
  if (!source || !target) throw Error("Pass the Music folder and a private output directory outside PUvniverse.");
  const root = await realpath(new URL("..", import.meta.url));
  const candidate = resolve(target);
  const outside = path => {
    const rel = relative(root, path);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\")) {
      throw Error("Keep the album data outside the repository");
    }
  };
  outside(candidate);
  await mkdir(candidate, { recursive: true });
  const directory = await realpath(candidate);
  outside(directory);
  for (const { version, data } of await albumSources(source)) {
    await writeFile(join(directory, version + ".bin"), data, { flag: "wx" });
    console.log(version, data.length, "bytes");
  }
}
