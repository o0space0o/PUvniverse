import controls from "./Shared/Controls.js";
import { defaultQuality } from "./Quality.js";

const format = "PUvniverse settings";
const version = 5;
const introduced = {
  telescope: 2, spectrum: 2, spectralMix: 2, flybyMatch: 2,
  milkyWay: 3, coreLight: 3, farDust: 3,
};
export const settingsLimit = 16 * 1024;
export const fieldOfView = { min: 80, default: 100, max: 120 };
const pages = new Set(["Camera","Electron","Stars","Clouds","Optics","Universe"]);
const ranges = [
  ["speed", 4, 160],
  ["fov", fieldOfView.min, fieldOfView.max],
  ["density", 0.45, 1.55],
  ["stars", 0.35, 1.65],
  ["quality", 0, defaultQuality, true],
  ["palette", 0, 7, true],
  ...controls.filter(([page]) => pages.has(page))
    .map(([, id, , min, max]) => [id, min, max, id === "telescope" || id === "spectrum"]),
];
const maxMeteorRate = ranges.find(([id]) => id === "meteors")[2];

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Only these controls can travel between installations. Copy the colors as well.
function snapshot(settings) {
  if (!record(settings)) throw Error("Invalid settings");
  const result = {};
  for (const [id, min, max, integer] of ranges) {
    const value = settings[id];
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
      throw Error("Invalid setting · " + id);
    result[id] = value;
  }
  for (const id of ["autoFlight", "paused", "vary"]) {
    const value = id === "vary" && settings[id] === undefined ? false : settings[id];
    if (typeof value !== "boolean") throw Error("Invalid setting · " + id);
    result[id] = value;
  }
  const { colors } = settings;
  if (!Array.isArray(colors) || colors.length !== 4) throw Error("Expected four colors");
  result.colors = [...colors];
  if (result.colors.some(c => !Number.isInteger(c) || c < 0 || c > 0xffffff))
    throw Error("Invalid palette color");
  return result;
}

// Files require the complete schema, whereas the running application has additional state.
function parseValues(values, fileVersion) {
  if (!record(values)) throw Error("Invalid settings");
  // The v4 automatic preset shares the current default's portable ID.
  if (fileVersion < 4 && values.quality === defaultQuality) throw Error("Invalid setting · quality");
  if (fileVersion < 3) {
    for (const [, id, , , , initial] of controls) {
      if ((introduced[id] ?? 1) <= fileVersion) continue;
      if (Object.hasOwn(values, id)) throw Error("Unexpected setting · " + id);
      values[id] = initial;
    }
  }
  // Some v1 builds wrote the signed control directly. Preserve that range
  // and limit older multipliers to the nearest available hundredth.
  if (Number.isFinite(values.dust) && values.dust > 0.10 && values.dust <= 2)
    values.dust = Math.min(10, Math.max(-10, Math.round(values.dust * 100) - 100)) / 100;
  if (Number.isFinite(values.meteors) && values.meteors > maxMeteorRate && values.meteors <= 3)
    values.meteors = maxMeteorRate;
  const result = snapshot(values);
  const keys = Object.keys(result);
  if (Object.keys(values).length !== keys.length ||
      keys.some(key => !Object.hasOwn(values, key) || values[key] === undefined))
    throw Error("Unknown or missing setting");
  return result;
}

export function formatSettings(settings) {
  const values = snapshot(settings);
  // Store the multiplier at the same precision as the Windows controls.
  values.dust = Math.round((1 + values.dust) * 100) / 100;
  return JSON.stringify({ format, version: values.quality === defaultQuality ? version : 3, settings: values }, null, 2) + "\n";
}

export function parseSettings(text) {
  if (typeof text !== "string") throw Error("Expected a settings file");
  if (text.length > settingsLimit || new TextEncoder().encode(text).length > settingsLimit)
    throw Error("Settings file too large");
  let file;
  try { file = JSON.parse(text); }
  catch { throw Error("Invalid settings file"); }
  if (!record(file) || file.format !== format) throw Error("Expected PUvniverse settings");
  if (!Number.isInteger(file.version) || file.version < 1 || file.version > version)
    throw Error("Incompatible version · use the same app version");
  if (Object.keys(file).length !== 3) throw Error("Unexpected settings data");
  return parseValues(file.settings, file.version);
}
