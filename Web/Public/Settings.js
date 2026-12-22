import controls from "./Shared/Controls.js";

const format = "PUvniverse settings";
const version = 1;
export const settingsLimit = 16 * 1024;
const pages = new Set(["Camera","Electron","Stars","Clouds","Optics","Universe"]);
const ranges = [
  ["speed", 4, 160],
  ["fov", 80, 120],
  ["density", 0.45, 1.55],
  ["stars", 0.35, 1.65],
  ["quality", 0, 2, true],
  ["palette", 0, 7, true],
  ...controls.filter(([page]) => pages.has(page)).map(([, id, , min, max]) => [id, min, max]),
];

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
function parseValues(values) {
  // Some v1 builds wrote the signed control directly. Preserve that range
  // and limit older multipliers to the nearest available hundredth.
  if (record(values) && Number.isFinite(values.dust) && values.dust > 0.10 && values.dust <= 2)
    values.dust = Math.min(10, Math.max(-10, Math.round(values.dust * 100) - 100)) / 100;
  const result = snapshot(values);
  const keys = Object.keys(result);
  if (Object.keys(values).length !== keys.length ||
      keys.some(key => !Object.hasOwn(values, key) || values[key] === undefined))
    throw Error("Unknown or missing setting");
  return result;
}

export function formatSettings(settings) {
  const values = snapshot(settings);
  // Keep the v1 multiplier representation readable by earlier editions.
  values.dust = Math.round((1 + values.dust) * 100) / 100;
  return JSON.stringify({ format, version, settings: values }, null, 2) + "\n";
}

export function parseSettings(text) {
  if (typeof text !== "string") throw Error("Expected a settings file");
  if (text.length > settingsLimit || new TextEncoder().encode(text).length > settingsLimit)
    throw Error("Settings file too large");
  let file;
  try { file = JSON.parse(text); }
  catch { throw Error("Invalid settings file"); }
  if (!record(file) || file.format !== format) throw Error("Expected PUvniverse settings");
  if (file.version !== version) throw Error("Incompatible version · use the same app version");
  if (Object.keys(file).length !== 3) throw Error("Unexpected settings data");
  return parseValues(file.settings);
}
