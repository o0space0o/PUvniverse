import { cpSync } from "node:fs";

// The same sources are embedded in the native executable at resource compilation.
for (const name of ["Chillzone.js", "Realtime.js"]) {
  cpSync(new URL("../Shared/" + name, import.meta.url), new URL("Public/Shared/" + name, import.meta.url));
}
