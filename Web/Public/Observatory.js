import { Renderer } from "./Renderer.js";
import { Camera, Universe, profiles } from "./Universe.js";
import { ParticleInterface } from "./Interface.js";
import { ControlOrbits } from "./Control%20orbits.js";

const byId = (id) => document.getElementById(id);
const canvas = byId("field");
const controlOrbits = new ControlOrbits(document.createElement("canvas"));
const main = byId("observatory");
const particleInterface = new ParticleInterface(main);
const titlebar = byId("titlebar");
const chrome = byId("interface");
const toast = byId("toast");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const openingDuration = 14000;
const settings = { quality: 1, palette: 0, speed: 26, fov: 68, motion: 1,
  density: 1, stars: 1, exposure: 0, bloom: 0.55, autoFlight: false, paused: motion.matches, hidden: false,
  experimentalOrbits: false };
const sliderGroups = [
  ["flight-sliders", [
    ["speed", "Flight speed", 4, 160, (value) => `${value.toFixed(0)} u/s`],
    ["fov", "Field of view", 38, 104, (value) => `${value.toFixed(0)}°`],
    ["motion", "Motion speed", 0, 2.5, (value) => `${value.toFixed(2)}×`, true],
  ]],
  ["generator-sliders", [
    ["density", "Volumetric density", 0.45, 1.55, (value) => `${value.toFixed(2)}×`],
    ["stars", "Star richness", 0.35, 1.65, (value) => `${value.toFixed(2)}×`],
    ["exposure", "Exposure", -2, 2, (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)} EV`, true],
    ["bloom", "Bloom", 0, 1.4, (value) => value.toFixed(2), true],
  ]],
];
const segments = [
  ["palettes", "palette", ["Nursery", "Verdant", "Ember", "Adaptive"]],
  ["qualities", "quality", profiles.map((profile) => profile.name)],
];

function dotLabel(text) {
  const label = document.createElement("span");
  label.dataset.particles = "";
  label.textContent = text;
  return label;
}

for (const [id, key, labels] of segments) {
  const row = byId(id);
  for (const [index, label] of labels.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(settings[key] === index));
    button.append(dotLabel(label));
    button.addEventListener("click", () => {
      if (settings[key] === index) return;
      if (settings.experimentalOrbits && !motion.matches) controlOrbits.start(row.children[settings[key]], button);
      settings[key] = index;
      for (const [slot, sibling] of Array.from(row.children).entries()) sibling.setAttribute("aria-pressed", String(slot === index));
      updateTelemetry();
      invalidate();
    });
    row.append(button);
  }
}

for (const [id, controls] of sliderGroups) {
  for (const [key, name, min, max, format, warm] of controls) {
    const slider = document.createElement("div");
    slider.className = warm ? "slider warm" : "slider";
    const label = document.createElement("label");
    label.htmlFor = key;
    label.append(dotLabel(name));
    const output = document.createElement("output");
    output.htmlFor.add(key);
    const value = dotLabel(format(settings[key]));
    output.append(value);
    const input = document.createElement("input");
    input.id = key;
    input.type = "range";
    input.max = "1000";
    const initial = key === "speed" ? Math.log(settings[key] / min) / Math.log(max / min) : (settings[key] - min) / (max - min);
    let previous = initial;
    input.value = String(Math.round(initial * 1000));
    input.setAttribute("aria-valuetext", format(settings[key]));
    input.addEventListener("input", () => {
      const ratio = Number(input.value) / 1000;
      if (settings.experimentalOrbits && !motion.matches && Math.abs(previous - ratio) >= 0.0001) {
        controlOrbits.slider(input, previous, ratio, warm);
      }
      previous = ratio;
      settings[key] = key === "speed" ? min * (max / min) ** ratio : min + (max - min) * ratio;
      setLabel(value, format(settings[key]));
      input.setAttribute("aria-valuetext", format(settings[key]));
      updateTelemetry();
      invalidate();
    });
    input.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (!event.deltaY) return;
      input.value = String(Number(input.value) - Math.sign(event.deltaY) * 35);
      input.dispatchEvent(new Event("input"));
    }, { passive: false });
    slider.append(label, output, input);
    byId(id).append(slider);
  }
}

const camera = new Camera();
const universe = new Universe();
let pointerY = -100;
const keys = new Set();
const movement = new Set(["w", "a", "s", "d", "e", "q", " ", "control", "shift", "arrowup", "arrowleft", "arrowdown", "arrowright"]);
let renderer;
let time = 0;
let inkTime = 0;
let drag;
let closed = false;
let renderingStill = false;
let dirty = true;
let frame;
let last;
let statisticsAt = 0;
let inkingAt = 0;
let toastTimer;
let smoothedMs = 16.7;
let opening = !motion.matches;
let openingTime = 0;
let openingFrame;

function setLabel(node, value) {
  if (node.textContent === value) return;
  node.textContent = value;
}

function updateTelemetry() {
  const profile = profiles[settings.quality];
  const gas = 27 * profile.side ** 3;
  const stars = profile.stars.reduce((sum, count) => sum + count, 0) * settings.stars / 1.65;
  const count = `${Math.round((gas + stars) / 1000)}K particles`;
  setLabel(byId("particle-caption"), `${count} · ${profile.scale.toFixed(2)}× volume grid`);
  setLabel(byId("particle-total"), count);
  setLabel(byId("grid"), `${profile.name} · ${profile.scale.toFixed(2)}× grid`);
}

function invalidate() {
  dirty = true;
  if (renderer && frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

function syncVisibility() {
  chrome.hidden = settings.hidden || closed;
  titlebar.hidden = closed || (settings.hidden && Boolean(document.fullscreenElement) && (pointerY < 0 || pointerY >= 92));
  const hide = document.querySelector('[data-action="hide"]');
  const label = settings.hidden ? "Show interface" : "Hide interface";
  hide.setAttribute("aria-label", label);
  hide.title = `${label} (Tab)`;
}

function show(message) {
  toast.hidden = false;
  setLabel(toast.firstElementChild, message);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3600);
  invalidate();
}

function setHidden(hidden) {
  if (hidden) particleInterface.select("universe", true);
  settings.hidden = hidden;
  syncVisibility();
  if (hidden) show("Interface hidden · press Tab to show");
  invalidate();
}

function setSwitch(key, enabled) {
  settings[key] = enabled;
  document.querySelector(`[data-action="${key}"]`).setAttribute("aria-checked", String(enabled));
  if (key === "experimentalOrbits" && !enabled) controlOrbits.clear();
  invalidate();
}

function setClosed(value) {
  if (value) particleInterface.select("universe", true);
  closed = value;
  keys.clear();
  byId("closed").hidden = !value;
  syncVisibility();
  if (closed) byId("closed").querySelector("button").focus();
  else main.focus({ preventScroll: true });
  invalidate();
}

function fullscreen() {
  const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  if (request) request.catch(() => show("Full screen is unavailable in this browser."));
  else show("Full screen is unavailable in this browser.");
}

async function save() {
  if (!renderer || renderingStill || closed) return;
  renderingStill = true;
  main.classList.add("exporting");
  show("Rendering 4K still…");
  try {
    const blob = await renderer.still(camera, universe, time, settings);
    if (!blob) throw Error("The browser could not encode the image.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `PUvniverse ${new Date().toISOString().replaceAll(":", "-")}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    show("4K still downloaded");
  } catch (error) {
    console.error(error);
    show("Could not render the 4K still");
  } finally {
    renderingStill = false;
    main.classList.remove("exporting");
    invalidate();
  }
}

function reset() {
  camera.reset();
  renderer?.resetClouds();
  universe.reset(camera.position, settings.palette);
  time = 0;
  invalidate();
}

function selectMenu(name) {
  if (settings.hidden) setHidden(false);
  particleInterface.select(name, motion.matches);
  invalidate();
}

const actions = {
  chillzone: () => selectMenu("chillzone"),
  universe: () => selectMenu("universe"),
  still: save, hide: () => setHidden(!settings.hidden), minimize: () => setHidden(true),
  fullscreen, close: () => setClosed(true), resume: () => setClosed(false),
  autoFlight: () => setSwitch("autoFlight", !settings.autoFlight),
  paused: () => setSwitch("paused", !settings.paused), reset,
  experimentalOrbits: () => setSwitch("experimentalOrbits", !settings.experimentalOrbits),
};
function runAction(action, button = document.querySelector(`[data-action="${action}"]`)) {
  if (settings.experimentalOrbits && !motion.matches && action !== "experimentalOrbits" && button?.offsetWidth) {
    controlOrbits.start(button);
  }
  actions[action]();
}
for (const button of document.querySelectorAll("[data-action]")) button.addEventListener("click", () => runAction(button.dataset.action, button));

function finishOpening() {
  if (!opening) return;
  opening = false;
  main.inert = !renderer;
  if (renderer?.burst) renderer.finishOpening();
  invalidate();
}

window.addEventListener("pointerdown", (event) => {
  if (!opening) return;
  event.preventDefault();
  event.stopPropagation();
  finishOpening();
}, true);
window.addEventListener("wheel", finishOpening, { capture: true, passive: true });

function draw(now) {
  frame = undefined;
  if (opening && openingFrame !== undefined) {
    openingTime += Math.max(0, now - openingFrame);
    if (openingTime >= openingDuration) finishOpening();
  }
  const progress = opening ? openingTime / openingDuration : 1;
  const measured = last === undefined ? 16.7 : now - last;
  const dt = Math.min(0.06, measured / 1000);
  last = now;
  if (!motion.matches) inkTime += dt;
  const move = (...bindings) => Number(bindings.some((key) => keys.has(key)));
  if (!closed && !renderingStill) {
    if (!settings.paused) time += dt * settings.motion;
    const wasMoving = camera.velocity.some((speed) => Math.abs(speed) > 0.0001);
    const hadShutterMotion = camera.shutterRotation.some((angle) => angle !== 0);
    camera.update(dt, time, settings, move("w", "arrowup") - move("s", "arrowdown"),
      move("d", "arrowright") - move("a", "arrowleft"), move("e", " ") - move("q", "control"), keys.has("shift"));
    const blending = universe.update(camera.position, settings.palette, dt);
    if (dirty || blending || hadShutterMotion || (!settings.paused && (settings.motion > 0 || settings.autoFlight || keys.size || wasMoving))) {
      renderer.draw(camera, universe, time, settings);
    }
  }
  if (now >= statisticsAt && !closed && !renderingStill) {
    smoothedMs += (measured - smoothedMs) * 0.4;
    setLabel(byId("fps"), `${Math.round(1000 / Math.max(1, smoothedMs))} fps`);
    setLabel(byId("milliseconds"), `${smoothedMs.toFixed(1)} ms`);
    setLabel(byId("resolution"), `${canvas.width} × ${canvas.height} · WebGL 2`);
    statisticsAt = now + 330;
  }
  if (!renderingStill && renderer.targets) {
    if (now >= inkingAt || dirty || particleInterface.transition) {
      controlOrbits.draw(now, settings.experimentalOrbits && !closed, motion.matches);
      const { width, height } = canvas;
      const orbits = controlOrbits.wasVisible ? controlOrbits.canvas : null;
      const mask = particleInterface.draw(width, height, inkTime, dt, motion.matches, orbits);
      renderer.uploadInterface(mask);
      inkingAt = now + 32;
    }
    // The star target is free after grading. Use it for the complete live page during expansion.
    renderer.present(time, settings, opening ? renderer.targets.stars : null,
      canvas.width / main.clientWidth, inkTime, particleInterface.travel, particleInterface.chillzone.videoPreview);
    if (opening) {
      renderer.drawOpening(progress);
      openingFrame = openingFrame === undefined ? performance.now() : now;
    }
  }
  dirty = false;
  if (frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  main.focus({ preventScroll: true });
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
window.addEventListener("pointermove", (event) => {
  pointerY = event.clientY;
  if (drag?.id === event.pointerId) {
    camera.look(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
    invalidate();
  }
  syncVisibility();
});
function releaseDrag() {
  const id = drag?.id;
  drag = undefined;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}
for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(event, (current) => {
    if (current.pointerId === drag?.id) releaseDrag();
    if (current.pointerType !== "mouse") pointerY = -100;
  });
}
document.documentElement.addEventListener("pointerleave", () => { pointerY = -100; syncVisibility(); });
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (opening) {
    finishOpening();
    if (key === "escape") return;
  }
  const isControl = event.target.closest("button, input, a");
  if (event.altKey || event.metaKey || (event.ctrlKey && key !== "control")) return;
  if (key === "escape") {
    if (drag) releaseDrag();
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (closed) setClosed(false);
    else if (settings.hidden) setHidden(false);
  } else if (closed) {
    return;
  } else if (key === "tab" && !event.shiftKey && (settings.hidden || event.target === main)) {
    event.preventDefault();
    setHidden(!settings.hidden);
  } else if (movement.has(key) && !isControl) {
    event.preventDefault();
    keys.add(key);
  } else if (!event.repeat) {
    if (key === "f") runAction("autoFlight");
    else if (key === "p") runAction("paused");
    else if (key === "r") runAction("reset");
    else if (key === "f11" || key === "f12") {
      event.preventDefault();
      if (key === "f11") runAction("fullscreen");
      else runAction("still", document.querySelector(".capture"));
    }
  }
});
window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener("blur", () => { keys.clear(); pointerY = -100; releaseDrag(); });
window.addEventListener("pagehide", () => particleInterface.select("universe", true));
byId("chillzone").addEventListener("focusin", () => keys.clear());
document.addEventListener("fullscreenchange", () => {
  const button = document.querySelector('[data-action="fullscreen"]');
  const label = document.fullscreenElement ? "Restore observatory" : "Maximize observatory";
  button.setAttribute("aria-label", label);
  button.title = `${label} (F11)`;
  syncVisibility();
  invalidate();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    last = undefined;
    openingFrame = undefined;
    keys.clear();
  } else invalidate();
});
chrome.addEventListener("scroll", () => { controlOrbits.clear(); invalidate(); }, { passive: true });
new ResizeObserver(() => { controlOrbits.resize(main.clientWidth, main.clientHeight); invalidate(); }).observe(main);
motion.addEventListener("change", (event) => {
  if (event.matches) {
    finishOpening();
    setSwitch("paused", true);
  }
});
canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  renderer = null;
  finishOpening();
  main.inert = false;
  byId("error").textContent = "The graphics device was interrupted. Waiting for the browser to restore it.";
  byId("error").hidden = false;
});
canvas.addEventListener("webglcontextrestored", start);

function start() {
  try {
    renderer = new Renderer(canvas);
    if (opening) renderer.prepareOpening();
    main.inert = opening;
    byId("error").hidden = true;
    updateTelemetry();
    setSwitch("paused", settings.paused);
    controlOrbits.resize(main.clientWidth, main.clientHeight);
    invalidate();
  } catch (error) {
    console.error(error);
    renderer = null;
    main.inert = false;
    byId("error").textContent = "The browser could not start the PUvniverse renderer.";
    byId("error").hidden = false;
  }
}
if (document.readyState !== "complete") {
  await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
}
await document.fonts.ready;
start();
