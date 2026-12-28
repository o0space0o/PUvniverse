import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { observatory } from "../Tools/Observatory.mjs";

// Deployment-only pages and rules never enter the Windows resource bundle.
const site = new Map(observatory);
const publicFiles = [
  ".assetsignore", "_headers", "_redirects", "Privacy.html", "Privacy.css", "Privacy.js",
  "Previews/index.html", "Previews/Previews.css", "Previews/Near infrared.png", "Previews/Ultraviolet.png",
];
for (const name of publicFiles)
  site.set(name, readFileSync(new URL("Public/" + name, import.meta.url)));

const output = new URL("Build/", import.meta.url);
for (const folder of ["Shared/", "Previews/"])
  mkdirSync(new URL(folder, output), { recursive: true });
for (const [path, bytes] of site) writeFileSync(new URL(path, output), bytes);
