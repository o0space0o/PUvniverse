import { fieldOfView, formatSettings, parseSettings, settingsLimit } from "./Settings.js";
import { beginWait, choose, download, whileWaiting } from "./Files.js";
import {Guide} from "./Guide.js";
import {Video} from "./Video.js";
import {Library} from "./Library.js";
import {colors} from "./Colors.js";
import { Portals, defaults, ink, action, group } from "./Portals.js";
import { GraphicsMemoryError, Renderer } from "./Renderer.js";
import { GraphicsBudget, defaultQuality, qualityNames, qualityOrder } from "./Quality.js";
import { Camera, Universe } from "./Universe.js";
import { ParticleInterface } from "./Interface.js";
import { ControlOrbits } from "./Control%20orbits.js";
import { Panels } from "./Panels.js";
import { QuickMenu } from "./Quick%20menu.js";
import { Viewer } from "./Viewer.js";
import { Games } from "./Games.js";
import { Play } from "./Play.js";

const desktop = globalThis.puvDesktop;
const hostMessage = packet => window.chrome?.webview?.postMessage(JSON.stringify(packet));
const byId = (id) => document.getElementById(id);
const canvas = byId("field");
let preparing = true;
let stopped = false;
let parked = Boolean(desktop);
const controlOrbits = new ControlOrbits();
const main = byId("observatory");
const particleInterface = new ParticleInterface(main);
const titlebar = byId("titlebar");
const chrome = byId("interface");
const toast = byId("toast");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const openingDuration = 14000;
const chargePoint = .081 * openingDuration;
const budget = new GraphicsBudget(desktop?.memory ?? navigator.deviceMemory);
const settings = { ...defaults(), cloudTime:0,colors:[0x2149ff,0xaedfff,0xff963a,0xff4180], quality: defaultQuality, palette: 3, speed: 10, fov: fieldOfView.default,
  density: 1, stars: 1, autoFlight: true, paused: motion.matches, reducedMotion: motion.matches, hidden: false };
if (desktop) {
  // The host owns the only camera, scene, player, title bar and flight panel.
  // This document draws transparent game particles over the running D3D frame.
  document.documentElement.classList.add("game-layer");
  titlebar.inert = true;
  byId("flight").hidden = true;
  particleInterface.music.host.hidden = true;
  window.chrome.webview.addEventListener("message", ({data}) => {
    if (!data) return;
    if (data.type === "enter" && parked) {
      if (preparing) desktop.pendingEntry = data;
      else whileWaiting(enterDesktop(data));
    }
    if (data.type === "park") {
      desktop.pendingEntry = null;
      parkDesktop();
    }
    if (data.type === "leave" && !parked) leaveGames();
    if (data.type === "sync") {
      try { if (!parked && renderer) syncDesktop(data); }
      finally {
        // Piggyback presentation pressure on the existing camera response.
        // On slower GPUs a second full-speed renderer can starve the overlay.
        const late = last !== undefined && performance.now() - last > 45;
        hostMessage({type:"ack", panelBusy: !!(!play && data.folded && !settings.hidden &&
          (particleInterface.transition || games.trip || games.exchanging || gameFade || late || desktop.slowUntil > performance.now()))});
      }
    }
    if (data.type === "key" && !parked) {
      main.dispatchEvent(new KeyboardEvent("keydown", {key:data.key, bubbles:true, cancelable:true}));
      hostMessage({type:"ack"});
    }
    if (data.type === "memory" && budget.hostCeiling !== data.ceiling) {
      budget.hostCeiling = data.ceiling;
      if (budget.maxLevel < 2) renderer?.inspection?.trim(renderer.gl, 1);
    }
  });
  document.addEventListener("focusin", event => {
    if (!parked) hostMessage({type:"typing", typing:event.target.matches("input:not([type=range]), textarea")});
  });
  window.addEventListener("blur", () => { if (!parked) hostMessage({type:"typing",typing:false}); });
}
const colorState={};
const sliderGroups = [
  ["flight-sliders", [
    ["speed", "Flight speed", 4, 160, (value) => `${value.toFixed(0)} u/s`],
    ["fov", "Field of view", fieldOfView.min, fieldOfView.max, (value) => `${Math.round(value)}%`],
  ]],
  ["generator-sliders", [
    ["density", "Volumetric density", 0.45, 1.55, (value) => `${value.toFixed(2)}×`],
    ["stars", "Star richness", 0.35, 1.65, (value) => `${value.toFixed(2)}×`],
  ]],
];
function dotLabel(text) {
  const label = document.createElement("span");
  label.dataset.particles = "";
  label.textContent = text;
  return label;
}

const refreshBase=[];
{
  const grid = byId("qualities");
  const buttons = qualityNames.map((name, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    const quality = qualityOrder[index];
    button.addEventListener("click", () => {
      if (settings.quality === quality) return;
      settings.quality = quality;
      refresh();
      invalidate();
    });
    grid.append(button);
    return button;
  });
  const refresh = () => buttons.forEach((button, index) =>
    button.setAttribute("aria-pressed", String(settings.quality === qualityOrder[index])));
  refresh();
  refreshBase.push(refresh);
  grid.addEventListener("keydown", event => {
    // Both directions wrap to the opposite column or row in this 2 × 2 grid.
    const index = buttons.indexOf(event.target);
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (index < 0 || !(horizontal || vertical || event.key === "Home" || event.key === "End")) return;
    event.preventDefault();
    if (event.repeat) return;
    const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index ^ (horizontal ? 1 : 2);
    buttons[target].focus({preventScroll:true});
    buttons[target].click();
  });
}

for (const [id, controls] of sliderGroups) {
  for (const spec of controls) refreshBase.push(makeSlider(byId(id),...spec));
}

// Match the Windows response. The two sides have equal sensitivity at the
// center, with extra range added gradually toward the positive endpoint.
function flybyValue(tick, center, max) {
  if (tick === 200) return max;
  const adjustment = (tick - 100) / 100;
  return center * (1 + adjustment) + (max - 2 * center) * Math.max(0, adjustment) ** 2;
}

function flybyTick(value, center, max) {
  if (value === 0) return 0;
  const difference = value - center;
  const extra = max - 2 * center;
  const adjustment = difference <= 0 ? difference / center
    : 2 * difference / (center + Math.sqrt(center * center + 4 * extra * difference));
  // Only a stored zero can display Off.
  return Math.max(1, Math.min(200, Math.round(100 + 100 * adjustment)));
}

function makeSlider(parent,key,name,min,max,format,warm,center,state=settings) {
    const slider = document.createElement("div");
    const signedDust = key === "dust";
    const flyby = center !== undefined;
    const bipolar = signedDust || flyby;
    slider.className = (warm ? "slider warm" : "slider") + (bipolar ? " bipolar" : "");
    const label = document.createElement("label");
    label.htmlFor = key;
    label.append(dotLabel(name));
    const output = document.createElement("output");
    output.htmlFor.add(key);
    const value = dotLabel("");
    output.append(value);
    const input = document.createElement("input");
    input.id = key;
    input.type = "range";
    const steps = flyby ? 200 : key === "fov" ? 100 : signedDust ? 20 : 1000;
    input.min = "0";
    input.max = String(steps);
    let previous;
    const updateLabel = () => {
      let text;
      if (flyby) {
        const percent = input.valueAsNumber - 100;
        text = percent === -100 ? "Off" : (percent > 0 ? "+" : "") + percent + "%";
      } else text = format(state[key]);
      input.setAttribute("aria-valuetext", text);
      setLabel(value, text);
    };
    const sync=()=>{
      const current = state[key];
      if (key === "speed") previous = Math.log(current / min) / Math.log(max / min);
      else if (flyby) previous = flybyTick(current, center, max) / steps;
      else previous = (current - min) / (max - min);
      input.value=String(Math.round(previous*steps));
      updateLabel();
    };
    sync();
    input.addEventListener("input", () => {
      const ratio = input.valueAsNumber / steps;
      if (!motion.matches && Math.abs(previous - ratio) >= 0.0001) {
        controlOrbits.slider(input, previous, ratio, warm);
      }
      previous = ratio;
      if (key === "speed") state[key] = min * (max / min) ** ratio;
      else if (signedDust) state[key] = (input.valueAsNumber - steps / 2) / 100;
      else if (flyby) state[key] = flybyValue(input.valueAsNumber, center, max);
      else state[key] = min + (max - min) * ratio;
      updateLabel();
      invalidate();
    });
    input.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (!event.deltaY) return;
      const step = flyby ? 5 : Math.round(steps * .035);
      input.value = String(input.valueAsNumber - Math.sign(event.deltaY) * step);
      input.dispatchEvent(new Event("input"));
    }, { passive: false });
    slider.append(label, output, input);
    if (bipolar) {
      const scale = document.createElement("div");
      scale.className = "slider-scale";
      scale.setAttribute("aria-hidden", "true");
      scale.append(dotLabel("−"), dotLabel(flyby ? "0%" : "0"), dotLabel("+"));
      slider.append(scale);
    }
    parent.append(slider);
    return sync;
}

let camera = new Camera();
let universe = new Universe(settings.palette, settings);
particleInterface.music.settings = settings;
let pointerY = -100;
const keys = new Set();
const movement = new Set(["w", "a", "s", "d", "e", "q", " ", "control", "shift", "arrowup", "arrowleft", "arrowdown", "arrowright"]);
let renderer;
let time = 0;
let inkTime = 0;
let drag, lockOwner, play;
let gameFade, pendingGuide = false;
const gameHud = byId("game-flight");
let closed = false;
let renderingStill = false;
let dirty = true;
let frame;
let last;
let inkingAt = 0;
let toastTimer;
let opening = !desktop;
let quietOpening = motion.matches;
let openingTime = 0;
let chargeTime = 0;
let openingFrame;
let musicQueued = Boolean(desktop);

const flightSwitches = new Map([...document.querySelectorAll(".flight-toggles .toggle")].map(b=>[b.dataset.action,b]));
// Claim a single export slot synchronously, including file pickers and encoder setup.
function exportBusy() {
  return renderingStill || !!movie.job || !!guide.clip;
}
const movie=new Video(particleInterface.music,()=>({camera,universe,time}),show,exportBusy,recordFlight);
const library=new Library(particleInterface.music,show);
function importSettings(body,refresh) {
  choose(".puvsettings",false,async file=>{
    if (file.size>settingsLimit) throw Error("Settings file too large");
    const values=parseSettings(await file.text());
    if (!body.isConnected || settings.touring) return;
    Object.assign(settings,values);
    controlOrbits.clear();
    delete colorState.before;
    for (const sync of refreshBase) sync();
    for (const key of flightSwitches.keys()) setSwitch(key,settings[key]);
    const left=portals.panels[0];
    if (["Camera","Electron"].includes(left.selected) && (left.elapsed===1 || left.swapped)) left.swap();
    refresh();
    show("Settings imported");
  },show);
}

const portals = new Portals(settings,makeSlider,openPage,invalidate,library);
const games = particleInterface.games = new Games(particleInterface,motion,()=>leaveGames(),invalidate,makeSlider,()=>controlOrbits.clear());
const panels = particleInterface.panels = new Panels(particleInterface,invalidate,()=>controlOrbits.clear());
const viewer = particleInterface.viewer = particleInterface.chillzone.viewer = new Viewer(particleInterface,()=>{
  keys.clear();
  invalidate();
});
function openPage(name,body,leaf,refresh,listPages) {
  if(name==="Video") movie.open(body,refresh,leaf);
  if(name==="Music") library.open(body,leaf,refresh,listPages,!!settings.touring);
  if(name==="Colors") colors(settings,body,refresh,show,invalidate,colorState);
  if(name==="Universe") {
    const change=seeds=>{
      universe=new Universe(settings.palette,settings,seeds);
      reset();
      refresh();
    };
    action(body,"New environment",()=>change());
    const row=group(body,2);
    action(row,"Save environment",()=>{
      try {
        localStorage.setItem("PUvniverse sky",JSON.stringify([universe.particleSeed,universe.regionSeed,...universe.abundance]));
        show("Environment saved on this device");
      } catch {show("Cannot save this environment");}
    });
    action(row,"Load environment",()=>{
      try {
        const data=JSON.parse(localStorage.getItem("PUvniverse sky"));
        if (!Array.isArray(data)||data.length!==4||!data.slice(0,2).every(v=>Number.isInteger(v)&&v>=0&&v<=4294967295)||
            !data.slice(2).every(v=>Number.isFinite(v)&&v>=.05&&v<=2)) throw Error();
        [settings.pairs,settings.holes]=data.slice(2);
        change(data);
        show("Environment loaded");
      } catch {show("No saved environment on this device");}
    });
    const files=group(body,2);
    action(files,"Export settings",()=>{
      try { download("PUvniverse settings.puvsettings",formatSettings(settings)); }
      catch (error) { show(error.message); }
    });
    action(files,"Import settings",()=>importSettings(body,refresh));
    const notice=ink("Other app versions may be incompatible.");
    notice.className="version-note";
    body.append(notice);
  }
}
function setLabel(node, value) {
  if (node.textContent === value) return;
  node.textContent = value;
}

function invalidate() {
  dirty = true;
  if (renderer && !preparing && !parked && frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

function syncVisibility() {
  chrome.hidden = settings.hidden || closed || Boolean(play);
  if (chrome.hidden) panels.end(true);
  particleInterface.music.host.hidden = Boolean(desktop) || chrome.hidden;
  titlebar.hidden = closed || Boolean(play) || (settings.hidden && Boolean(desktop?.fullscreen || document.fullscreenElement) && (pointerY < 0 || pointerY >= 92));
  const hide = document.querySelector('[data-action="hide"]');
  const label = settings.hidden ? "Show interface" : "Hide interface";
  hide.setAttribute("aria-label", label);
  hide.dataset.tip = `${label} (Tab)`;
}

function show(message) {
  if (play || gameFade) return;
  toast.hidden = false;
  setLabel(toast.firstElementChild, message);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; if (closed) invalidate(); }, 3600);
  invalidate();
}

const hiddenHint = "Interface hidden · press Tab to show";
function setHidden(hidden) {
  if (hidden) {
    controlOrbits.clear();
    games.release();
    games.followUp = null;
    pendingGuide = false;
    // Keep an incoming inspection even if Tab lands before the deck swap.
    if ((particleInterface.transition?.next ?? particleInterface.menu) !== "games")
      particleInterface.select("universe", true);
  }
  settings.hidden = hidden;
  syncVisibility();
  if (hidden) show(hiddenHint);
  else if (!toast.hidden && toast.firstElementChild.textContent === hiddenHint) {
    clearTimeout(toastTimer);
    toast.hidden = true;
  }
  invalidate();
}

function setSwitch(key, enabled) {
  settings[key] = enabled;
  flightSwitches.get(key).setAttribute("aria-checked", String(enabled));
  invalidate();
}

function setClosed(value) {
  if (value) {
    releaseDrag();
    pendingGuide = false;
    particleInterface.select("universe", true);
    particleInterface.music.pause();
  }
  closed = value;
  keys.clear();
  byId("closed").hidden = !value;
  syncVisibility();
  if (closed) byId("closed").querySelector("button").focus();
  else main.focus({ preventScroll: true });
  invalidate();
}

// A suspended view only repaints on demand, including Resume button feedback.
for (const event of ["pointerenter", "pointerleave", "pointerdown", "pointerup", "focus", "blur"])
  byId("closed").querySelector("button").addEventListener(event, invalidate);

function fullscreen() {
  if (desktop) return hostMessage({ type: "fullscreen" });
  const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  if (request) request.catch(() => show("Full screen is unavailable in this browser."));
  else show("Full screen is unavailable in this browser.");
}

async function save() {
  if (!renderer || closed) return;
  if (exportBusy()) return show("Finish the current export first");
  renderingStill = true;
  const ready = beginWait(true);
  main.classList.add("exporting");
  show("Rendering 4K still…");
  try {
    renderer.asteroid = null;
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
    ready();
    renderingStill = false;
    main.classList.remove("exporting");
    invalidate();
  }
}

function reset() {
  play?.reset();
  particleInterface.aim=null;
  camera.reset();
  renderer?.resetClouds();
  universe.reset(camera.position, settings.palette);
  time = settings.cloudTime = 0;
  invalidate();
}

function pointToSystem(kind) {
  const target = universe.findTarget(camera, time, kind);
  const name = kind === "binaryStar" ? "binary star" : "black hole";
  camera.pointAt(target, kind);
  particleInterface.aim={kind,until:performance.now()+820};
  invalidate();
  show(`Pointing at a ${name}`);
}

function selectMenu(name, tour = false) {
  if (gameFade || play) return;
  pendingGuide = tour;
  games.followUp = null;
  if (games.afterSwap(()=>selectMenu(name, tour))) return;
  panels.end(true);
  controlOrbits.clear();
  games.release();
  if (settings.hidden) setHidden(false);
  particleInterface.select(name, motion.matches || desktop?.reduced || !settings.portalSpeed);
  invalidate();
}

const guide=new Guide(main,particleInterface,portals,settings,motion,()=>{
  controlOrbits.clear();
  keys.clear();
  releaseDrag();
  return ()=>{
    controlOrbits.clear();
    syncVisibility();
  };
},invalidate,show,()=>exportBusy() || !renderer);

// Lend the foreground renderer to the Guide instead of allocating a second
// 4K context. Restore the exact live flight after capture or cancellation.
async function recordFlight(job,scene,work) {
  if(closed || !renderer || opening || viewer.active || games.active || particleInterface.transition ||
      gameFade || panels.drag || guide.restore || guide.transfer || guide.clip)
    throw Error("Return to the universe before recording");
  const live={camera,universe,time,cloudTime:settings.cloudTime,inkTime};
  const source=scene ?? live;
  const device=renderer;
  try {
    camera=Object.assign(new Camera(),structuredClone(source.camera));
    universe=Object.assign(Object.create(Universe.prototype),structuredClone(source.universe));
    universe.options=settings;
    time=source.time;
    settings.cloudTime=source.cloudTime;
    device.resetClouds();
    if(job.opening) device.prepareOpening();
    return await guide.capture(job,work);
  } finally {
    ({camera,universe,time,inkTime}=live);
    settings.cloudTime=live.cloudTime;
    if(device===renderer) {
      if(job.opening && device.grains) device.finishOpening();
      device.resetClouds();
      device.updateScope(settings,0,false);
    }
    last=undefined;
    invalidate();
  }
}

function launchGame() {
  if (gameFade || play || !renderer || closed || !games.preview || opening || games.trip ||
      particleInterface.transition || guide.restore || guide.transfer || panels.drag || viewer.active) return;
  if (games.afterSwap(launchGame)) return;
  if (exportBusy()) return show("Finish the current export first");
  fadeGame(true);
}

function endGame() {
  if (play || gameFade?.entering) fadeGame(false);
}

// One clock for the menu, inspector and HUD. The environment is never
// captured or dimmed. Only exchange the two control sets at zero coverage.
function fadeGame(entering) {
  if (gameFade?.entering === entering) return;
  particleInterface.quick.close(false);
  controlOrbits.clear();
  games.release();
  releaseDrag();
  keys.clear();
  toast.hidden = true;
  main.focus({preventScroll:true});
  chrome.inert = titlebar.inert = gameHud.inert = true;
  gameFade = { entering, phase: gameFade?.phase ?? Number(Boolean(play)), last: performance.now() };
  invalidate();
}

function switchGame(entering) {
  if (Boolean(play) === entering) return;
  if (entering) {
    play = new Play(main,games,invalidate,endGame);
    play.scroll = [document.body.scrollLeft,document.body.scrollTop];
    main.classList.add("playing");
  } else {
    const scroll = play.scroll;
    play.close();
    play = undefined;
    main.classList.remove("playing");
    if (renderer) renderer.play = null;
    document.body.scrollTo(...scroll);
  }
  syncVisibility();
  dirty = true;
}

function finishGameFade() {
  gameFade = null;
  chrome.inert = gameHud.inert = false;
  titlebar.inert = Boolean(desktop);
  if (renderer) renderer.layerGain = 1;
  if (!parked) {
    if (play) play.focus();
    else games.buttons.launch.focus({preventScroll:true});
  }
  dirty = true;
}

function updateGameFade() {
  const fade = gameFade;
  if (!fade) return;
  const now = performance.now();
  const pace = settings.portalSpeed;
  const instant = motion.matches || desktop?.reduced || !pace;
  const step = Math.min(1/24, Math.max(0, now - fade.last) * pace / 600);
  fade.last = now;
  const goal = Number(fade.entering);
  let phase = instant ? goal : Math.max(0, Math.min(1, fade.phase + (goal ? step : -step)));
  if (Boolean(play) !== fade.entering && (goal ? phase >= .5 : phase <= .5)) {
    if (!instant) phase = .5;
    switchGame(fade.entering);
  }
  fade.phase = phase;
  const x = Math.abs(phase * 2 - 1);
  renderer.layerGain = x * x * (3 - 2 * x);
  if (phase === goal) finishGameFade();
}

function discardGame() {
  if (!play && !gameFade) return;
  switchGame(false);
  finishGameFade();
}

games.buttons.launch.onclick = launchGame;
if (desktop) {
  for (const event of ["pointerover","pointerout","pointerdown","pointerup","focusin","focusout"])
    main.addEventListener(event, e => {
      if (play && play.hud.contains(e.target)) invalidate();
    }, true);
}

function parkDesktop() {
  if (parked) return;
  parked = true;
  main.inert = true;
  desktop.leaving = false;
  desktop.slowUntil = 0;
  discardGame();
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = last = undefined;
  keys.clear();
  releaseDrag();
  panels.end(true);
  particleInterface.select("universe", true);
  renderer?.inspection?.release(renderer.gl);
  if (renderer) renderer.asteroid = null;
  desktop.box = desktop.state = desktop.bank = desktop.gain = undefined;
}

function leaveGames() {
  if (desktop) {
    if (parked || preparing || desktop.leaving || play || gameFade) return;
    desktop.leaving = true;
    selectMenu("universe");
    return;
  }
  games.button.focus({preventScroll:true});
  selectMenu("universe");
}

function toggleGames() {
  if ((particleInterface.transition?.next ?? particleInterface.menu) === "games") return leaveGames();
  if (closed || opening || viewer.active || guide.restore || guide.transfer || !renderer) return;
  if (exportBusy()) return show("Finish the current export first");
  const zone = particleInterface.chillzone;
  if (zone.room.request || zone.confirm?.publish) return show("Finish the open request first");
  if (zone.room.calls.size) return show("Stop sharing your microphone or video before inspecting an asteroid");
  try {
    renderer.prepareInspection();
  } catch (error) {
    if (desktop) return hostMessage({ type: "failed" });
    console.warn("Asteroid preview unavailable", error);
    return show("Asteroid preview unavailable");
  }
  zone.maskHints();
  releaseDrag();
  keys.clear();
  selectMenu("games");
}

const actions = {
  games: toggleGames,
  guide: () => {
    if (desktop) return leaveGames();
    if (pendingGuide) { pendingGuide = false; return; }
    if (games.active || particleInterface.transition) {
      selectMenu("universe", true);
    } else guide.toggle();
  },
  chillzone: () => desktop ? leaveGames() : selectMenu("chillzone"),
  universe: () => desktop ? leaveGames() : selectMenu("universe"),
  still: save, hide: () => setHidden(!settings.hidden),
  minimize: () => desktop ? hostMessage({ type: "minimize" }) : setHidden(true),
  fullscreen: () => desktop ? hostMessage({ type: "maximize" }) : fullscreen(),
  close: () => desktop ? hostMessage({ type: "close" }) : setClosed(true), resume: () => setClosed(false),
  autoFlight: () => setSwitch("autoFlight", !settings.autoFlight),
  paused: () => setSwitch("paused", !settings.paused), reset,
  binaryStar: () => pointToSystem("binaryStar"),
  blackHole: () => pointToSystem("blackHole"),
};
for (const button of document.querySelectorAll("[data-action]")) button.addEventListener("click", actions[button.dataset.action]);
particleInterface.quick = new QuickMenu(particleInterface,actions,settings,()=>{
  if (desktop || play || gameFade || closed || opening || guide.restore || panels.drag || !renderer || renderingStill || viewer.active || games.drag) return false;
  releaseDrag();
  keys.clear();
  return true;
},invalidate);

window.addEventListener("pointerdown", (event) => {
  if (gameFade) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (guide.clip && !guide.recordButton.contains(event.target)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if((guide.restore || guide.transfer?.opening) && !event.target.closest("#tour,.guide-link,.view-scroll")) {
    guide.stop();
    event.preventDefault();
    event.stopPropagation();
    return;
  }
}, true);

// Every retry must strictly lower the available scene tier or pixel cap.
// At the minimum tier and 720p cap recover() returns false, even at startup.
function recoverGraphics(error, current) {
  if (!(error instanceof GraphicsMemoryError) || !current || current !== renderer ||
      current.gl.isContextLost() || !budget.recover(current.resident ?? 0)) return false;
  current.inspection?.trim(current.gl, 1);
  current.releaseTargets(current.targets);
  current.targets = null;
  current.updateDetail(settings, 0, false);
  current.resetClouds();
  dirty = true;
  return true;
}

function draw(now) {
  frame = undefined;
  const clip = guide.recording ? guide.clip : null;
  try {
    if (!clip) return render(now, null);
    if (clip.error) throw clip.error;
    if (clip.waiting) return clip.job ? undefined : invalidate();
    render(now, clip);
    guide.finishFrame();
  } catch (error) {
    if (clip) {
      guide.endClip(clip, error.message || "4K recording failed");
      return;
    }
    if (recoverGraphics(error, renderer)) return invalidate();
    stopGraphics(error, renderer, "Rendering stopped.");
  }
}

// Match the native flight clock. Waiting holds only the expansion, so the
// twelve confined grains and the pulse keep their phase through release.
function advanceOpening(now, limit) {
  const elapsed = openingFrame === undefined ? 0 : Math.max(0, Math.min(100, now - openingFrame));
  openingFrame = now;
  chargeTime += elapsed / 1000;
  openingTime = Math.min(limit, openingTime + elapsed);
}

async function whileCharging(current, source, work) {
  let pulse;
  function charge(now) {
    if (current !== renderer || current.gl.isContextLost()) return;
    if (!document.hidden) {
      advanceOpening(now, chargePoint);
      current.drawOpening(openingTime / openingDuration, quietOpening, chargeTime, source);
    }
    pulse = requestAnimationFrame(charge);
  }
  pulse = requestAnimationFrame(charge);
  try {
    await work;
  } finally {
    cancelAnimationFrame(pulse);
  }
}

function render(now, clip) {
  // Windows draws the departing controls itself. Its folded notification
  // starts the incoming half. Leave this transparent surface idle meanwhile.
  if (!preparing && awaitingFold()) return;
  if (gameFade && !renderingStill) updateGameFade();
  if (pendingGuide && !particleInterface.transition && !games.active) {
    pendingGuide = false;
    guide.toggle();
  }
  if (opening && !preparing) {
    advanceOpening(now, openingDuration);
    if (openingTime >= openingDuration) {
      renderer.finishOpening();
      opening = false;
      main.inert = false;
      dirty = true;
    }
  }
  const progress = opening ? openingTime / openingDuration : 1;
  // A prior explicit draw can be newer than a queued animation timestamp.
  const measured = last === undefined ? 16.7 : Math.max(0, now - last);
  if (desktop && !play && measured > 45) desktop.slowUntil = now + 500;
  const dt = clip?.dt ?? Math.min(0.10, measured / 1000);
  const clock = clip ? clip.index * 1000 * dt : undefined;
  controlOrbits.clock = clock;
  particleInterface.chillzone.demoTime = clock;
  last = closed ? undefined : now;
  if (!motion.matches) inkTime += dt;
  const move = (...bindings) => Number(bindings.some((key) => keys.has(key)));
  const arrows = !games.active && particleInterface.transition?.next !== "games";
  const forward = arrows ? move("w", "arrowup") - move("s", "arrowdown") : move("w") - move("s");
  const strafe = arrows ? move("d", "arrowright") - move("a", "arrowleft") : move("d") - move("a");
  const lift = move("e", " ") - move("q", "control");
  const boost = keys.has("shift");
  guide.update(dt);
  if (desktop && !renderingStill) {
    // Flight never leaves the host. A bank is an optical roll, not a change
    // to the world coordinates or the player's aim.
    if (!play?.paused) {
      camera.axes(camera.orientation);
      camera.gameView(dt, motion.matches ? null : play);
    }
    const bank = camera.bank?.angle ?? 0;
    if (!parked && Math.abs(bank - (desktop.bank ?? 0)) > .00006) {
      desktop.bank = bank;
      hostMessage({type:"bank",angle:bank});
    }
    renderer.updateDetail(settings, dt, !motion.matches);
    renderer.draw(camera, universe, time, settings);
    if (renderer.maskWidth !== canvas.width || renderer.maskHeight !== canvas.height) dirty = true;
  } else if (!closed && !renderingStill) {
    const held=preparing || play?.paused || (guide.restore && guide.paused && !guide.recording);
    const live=!settings.paused && !held;
    if (live) { time += dt * settings.motionSpeed; settings.cloudTime += dt * settings.motionSpeed * settings.currents; }
    const wasMoving = camera.velocity.some((speed) => Math.abs(speed) > 0.0001);
    const hadShutterMotion = camera.bank || camera.shutterRotation.some((angle) => angle !== 0);
    const turning = !!camera.turn;
    if (!held) camera.update(dt, settings, forward, strafe, lift, boost, universe, time, play);
    const blending = (live || dirty) && universe.update(camera.position,settings.palette,live ? dt : 0);
    const observing = renderer.updateScope(settings, dt, !motion.matches);
    const flying = live && (settings.motionSpeed > 0 || settings.autoFlight || keys.size || wasMoving);
    const detailing = !clip && renderer.updateDetail(settings, dt, !motion.matches);
    if (clip || detailing || dirty || blending || observing || (!held && (turning || hadShutterMotion)) || flying) {
      const previousWidth = canvas.width, previousHeight = canvas.height;
      if (clip?.length) renderer.movieFrame(camera, universe, time, settings, clip, [forward, strafe, lift, boost]);
      else renderer.draw(camera, universe, time, settings, false, clip);
      if (canvas.width !== previousWidth || canvas.height !== previousHeight) inkingAt = 0;
    }
    // The electron clock advances on every rendered frame, independently of the
    // throttled interface canvas repaint, so its motion stays perfectly smooth.
    if (clip?.orbit) particleInterface.electronFrame=clip.orbit;
    else particleInterface.frameElectron(motion.matches, clip?.dt);
  }
  // A still or context restoration may have removed the cached scene while closed.
  if (closed && !renderingStill && !renderer.targets) renderer.draw(camera, universe, time, settings);
  if (!renderingStill && renderer.targets) {
    const wasMoving = portals.moving;
    const viewing=viewer.active;
    const switching = particleInterface.transition || games.trip || games.exchanging;
    particleInterface.updateTransition(motion.matches || desktop?.reduced, !!renderer.inspection?.layer, desktop?.folded);
    if (play) {
      renderer.asteroid = play.update(dt,camera,settings.fov,main.clientWidth,main.clientHeight);
    } else if (games.active) games.update(dt, settings.portalSpeed, !renderer.inspection?.pending,
      clip?.dt ?? Math.max(0,measured/1000));
    const rows = viewing || desktop ? [] : portals.update(dt, motion.matches, chrome.hidden, particleInterface.transition, panels);
    // The game HUD only changes on input, a score change or a new message.
    // Aim, the incoming shot and the debris are independent GPU passes.
    // In a clean fullscreen flight, skip both the full-size mask upload and
    // its composite. Draw once on each visibility change to sync scrollbars,
    // transient bounds and the title bar, even before the next 32 ms tick.
    const emptyMask = !desktop && !opening && !closed && !viewing && !switching && !clip && !play &&
      settings.hidden && chrome.hidden && titlebar.hidden && toast.hidden && particleInterface.quick.root.hidden;
    const refreshInk = emptyMask !== !!renderer.emptyMask || (now >= inkingAt && !(desktop && play));
    // The Windows overlay owns only the Games panel. During its transfer the
    // controls are inert. Move the same grains on the GPU instead of painting
    // and uploading a full-window canvas for every step. Rebuild on input,
    // a new transfer, size or opacity, and on the first settled frame.
    const transfer = desktop && games.active && particleInterface.transition;
    if (transfer?.maskReady && !dirty && !panels.drag && !chrome.hidden) {
      particleInterface.measureTravel();
    } else if (emptyMask ? !renderer.emptyMask :
        viewing || clip || switching || wasMoving || portals.moving || refreshInk || dirty || panels.drag) {
      const { width, height } = canvas;
      const orbits = settings.hidden || closed || motion.matches ? null : controlOrbits;
      const moving = !opening && !settings.paused;
      const flight = {
        looking: Boolean(drag),
        forward: moving && forward > 0, back: moving && forward < 0,
        left: moving && strafe < 0, right: moving && strafe > 0,
        rise: moving && lift > 0, descend: moving && lift < 0,
        boost: moving && boost,
      };
      const mask = particleInterface.draw(width, height, inkTime, dt, motion.matches, orbits, flight, settings.overlayOpacity);
      if (!emptyMask) renderer.uploadInterface(mask);
      renderer.emptyMask = emptyMask;
      if (transfer) transfer.maskReady = !!particleInterface.travel;
      inkingAt = now + 32;
    }
    // The star target is free after grading. Use it for the complete live page during expansion.
    const room=particleInterface.chillzone;
    const scale=canvas.width/main.clientWidth;
    const roomActive=!viewing && !chrome.hidden && !particleInterface.zone.hidden && !particleInterface.transition;
    // Chillzone computes the available grid space when drawing its panel.
    // Keep that same frame's flight portals and grid particles in sync.
    if (panels.flight.dataset.covered === "true") rows[0] = null;
    const travel = particleInterface.travel;
    if (travel?.grid) rows[2] = {...travel,...travel.grid,row:[0,0,0,0]};
    // The guide hides one deck. Hide its shader portals in the same frame.
    if (guide.restore && !guide.menusOnly) rows[1-Number(guide.card.dataset.side)] = null;
    if(roomActive) [room.portal,room.gridPortal].forEach((p,i)=>{
      if(!p) return;
      const logical=([x,y,stride,hot])=>[x/scale,y/scale,stride/scale,hot];
      const item=rows[1+i]={...p,row:logical(p.row)};
      if (!i && room.pagePortal) item.pages={row:logical(room.pagePortal.row),count:room.pagePortal.count};
      for(const field of ["x","y","width","height","xEnd","yEnd"]) item[field]/=scale;
    });
    if (guide.transfer && !viewing) guide.travel(rows);
    if (games.active && !chrome.hidden && !particleInterface.transition) games.portals(rows);
    if (desktop && !parked) reportDesktopPanel();
    renderer.steady = motion.matches || (!play && games.rewinding);
    renderer.play = play;
    // The chosen rock detail is independent of flight timing. Memory limits still apply.
    renderer.asteroidLevel = Math.min(games.quality, budget.maxAsteroidLevel);
    if (!play) renderer.asteroid = games.asteroid(rows);
    // Warm games and ordinary portal motion need no progress indicator.
    // Check GPU completion only after a real cache miss or surface change.
    const rock = !preparing && !clip && !opening && renderer.asteroid?.[2] > 0;
    const surface = rock && renderer.inspection?.layer;
    const missing = rock && !renderer.inspection?.models.has(renderer.asteroid[3]);
    renderer.present(time, settings, opening ? renderer.targets.stars : null,
      emptyMask ? 0 : scale, inkTime, particleInterface.travel, particleInterface.chillzone.videoPreview,
      particleInterface.electronBounds, particleInterface.electronFrame, rows,roomActive?room.tiles:[],clip ? guide : null);
    if (rock && !renderer.asteroidError && renderer.inspection?.layer && (missing || surface !== renderer.inspection.layer)) {
      const ready = beginWait();
      renderer.waitForGPU().then(ready, ready);
    }
    if (play) play.resolve(renderer.inspection);
    else if (renderer.asteroid && renderer.inspection?.missed) games.setImpact(-1);
    else if (renderer.asteroid && renderer.inspection?.cleared) games.rewind();
    if (renderer.asteroid && renderer.asteroidError) {
      discardGame();
      if (desktop) return hostMessage({ type: "failed" });
      particleInterface.select("universe", true);
      show("Asteroid preview unavailable");
      return;
    }
    if (desktop?.leaving && !games.active) {
      // The outgoing rock and its menu have reached the title icon.
      // Let the host restore its selected deck before hiding this layer.
      parkDesktop();
      hostMessage({type:"return"});
      return;
    }
    if (opening) renderer.drawOpening(progress, quietOpening, chargeTime);
    // The player is ready, but request audio only after local startup.
    if (!preparing && !parked && !musicQueued && progress >= .097 && !closed && !document.hidden) {
      musicQueued = true;
      requestAnimationFrame(() => {
        if (!renderer || document.hidden || parked) {
          musicQueued = false;
          return;
        }
        if (!closed) particleInterface.music.autoplay();
      });
    }
  }
  dirty = false;
  if (!preparing && !parked && !closed && !renderingStill && frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

function aimAt(event) {
  const b = canvas.getBoundingClientRect();
  play.point((event.clientX-b.left)/b.width,(event.clientY-b.top)/b.height);
}

canvas.addEventListener("pointerdown", (event) => {
  if (opening || closed || guide.restore || drag || document.pointerLockElement === canvas ||
      !event.isPrimary || event.button !== 0) return;
  if (play) {
    if (renderingStill || play.paused || event.altKey || event.ctrlKey || event.metaKey) return;
    aimAt(event);
  }
  // The travelling deck is inert. A press on it must not start a camera drag.
  const room = !chrome.hidden && !particleInterface.zone.hidden ? particleInterface.chillzone : null;
  if (games.trip || particleInterface.transition || room?.controls.inert) {
    const panel = games.active ? games.root : room?.controls ?? particleInterface.universe;
    const b = panel.getBoundingClientRect();
    const top = b.top - (room ? 15*b.width/434 : 0);
    if (event.clientX >= b.left && event.clientX <= b.right && event.clientY >= top && event.clientY <= b.bottom) return;
    const grid = room?.gridArea;
    if (grid) {
      const zone = particleInterface.zone.getBoundingClientRect();
      const x = event.clientX-zone.left-grid.x, y = event.clientY-zone.top-grid.y;
      if (x>=0 && x<grid.width && y>=0 && y<grid.height) return;
    }
  }
  main.focus({ preventScroll: true });
  drag = { id: event.pointerId, mouse: event.pointerType === "mouse",
    x: event.clientX, y: event.clientY, travel: 0 };
  canvas.setPointerCapture(event.pointerId);
  // Pointer lock restores the cursor to where the lock began. Use the
  // press position for flight so the end of the drag has a steady anchor.
  if (!play) requestLookLock();
});

// Keep touch, pen and Windows Games on pointer capture. In browser Games,
// a click aims and fires before the mouse can enter relative steering.
function requestLookLock() {
  if (desktop || !drag.mouse || drag.requested || lockOwner || !canvas.requestPointerLock) return;
  drag.requested = true;
  lockOwner = drag;
  try {
    // Both versions of the API report completion via document events.
    // Keep ownership until that event so it can't settle a later drag.
    canvas.requestPointerLock()?.catch(() => {});
  } catch {
    lockOwner = undefined;
  }
}
document.addEventListener("pointerlockerror", () => {
  const denied = lockOwner;
  lockOwner = undefined;
  if (denied && drag === denied && !canvas.hasPointerCapture(denied.id)) releaseDrag();
});
document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === canvas) {
    // Permission may arrive after mouseup, blur or a different drag.
    if (!drag || drag !== lockOwner) document.exitPointerLock();
    else drag.locked = true;
  } else {
    lockOwner = undefined;
    if (drag?.locked) releaseDrag();
  }
});
canvas.addEventListener("mousemove", (event) => {
  if (!drag || drag !== lockOwner || document.pointerLockElement !== canvas) return;
  if (!(event.buttons & 1)) return releaseDrag();
  camera.look(event.movementX * settings.lookGain, event.movementY * settings.lookGain);
  invalidate();
});
window.addEventListener("pointermove", (event) => {
  if (document.pointerLockElement === canvas || drag?.locked) return;
  pointerY = event.clientY;
  if (play && event.isPrimary && !drag) {
    if (event.target===canvas) aimAt(event);
    else play.aim[2]=0;
  }
  if (drag?.id === event.pointerId) {
    if (drag.mouse && !(event.buttons & 1)) return releaseDrag();
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (play && !drag.travel && Math.hypot(dx,dy)<4) return;
    if (play) play.point(.5,.5);
    if (desktop) hostMessage({type:"turn",x:dx*settings.lookGain,y:dy*settings.lookGain});
    else camera.look(dx * settings.lookGain, dy * settings.lookGain);
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.travel += Math.hypot(dx, dy);
    if (play && drag.travel >= 4) requestLookLock();
    invalidate();
  }
  syncVisibility();
});
function releaseDrag() {
  if (!drag) return;
  const id = drag.id;
  drag = undefined;
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}
// Lock implicitly releases pointer capture. Keep tracking the same drag
// through that handoff, even on browsers that only send mouse events in lock.
canvas.addEventListener("lostpointercapture", (event) => {
  if (drag?.id === event.pointerId && (drag !== lockOwner || document.pointerLockElement !== canvas))
    releaseDrag();
});
window.addEventListener("mouseup", (event) => {
  if (drag?.mouse && event.button === 0) releaseDrag();
});
for (const event of ["pointerup", "pointercancel"]) {
  window.addEventListener(event, (current) => {
    if (current.pointerId === drag?.id) {
      if (play && current.type==="pointerup" && !drag.locked && !drag.travel && !renderingStill &&
          Math.hypot(current.clientX-drag.x,current.clientY-drag.y)<4 && current.button===0) {
        aimAt(current);
        play.fire();
      } else if (play && current.type==="pointerup" && !drag.locked) aimAt(current);
      releaseDrag();
    }
    if (current.pointerType !== "mouse") pointerY = -100;
  });
}
document.documentElement.addEventListener("pointerleave", () => { pointerY = -100; if (play && !drag) play.aim[2]=0; syncVisibility(); });
window.addEventListener("keydown", (event) => {
  if (opening || preparing || parked || event.defaultPrevented) return;
  const key = event.key.toLowerCase();
  if (gameFade) {
    if (key === "escape" && !event.repeat) endGame();
    if (key !== "f11") event.preventDefault();
    return;
  }
  if (key === "escape" && pendingGuide) {
    pendingGuide = false;
    games.followUp = null;
    event.preventDefault();
    return;
  }
  if (key==="m" && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey &&
      !event.target.matches("input:not([type=range]),textarea,[contenteditable]") && viewer.room.listening.size) {
    event.preventDefault();
    viewer.room.playback();
    invalidate();
    return;
  }
  if (viewer.active) return;
  if (panels.drag) {
    if (key==="escape") panels.end(true);
    return;
  }
  if (guide.transfer?.opening && key==="escape") {
    guide.stop();
    event.preventDefault();
    return;
  }
  if(guide.restore) {
    if (guide.clip) {
      if (key==="escape") guide.endClip(guide.clip,"Recording canceled");
      if (!["enter"," "].includes(key)) event.preventDefault();
      return;
    }
    if(key==="escape") guide.stop();
    else if (key==="home") guide.visit(0);
    else if (key==="end") guide.visit(guide.steps.length-1);
    else if(key==="arrowright") guide.step(1);
    else if(key==="arrowleft") guide.step(-1);
    if(!["tab","enter"," "].includes(key)) event.preventDefault();
    return;
  }
  if (!["f11","f12"].includes(key) && event.target.matches("input[type=search],input[type=text],input[type=password]")) {
    if (key === "escape") {
      if(event.target.type==="search") {
        event.target.value="";
        event.target.dispatchEvent(new Event("input"));
      }
      main.focus();
    }
    return;
  }
  const isControl = event.target.closest("button, input, a");
  if (event.altKey || event.metaKey || (event.ctrlKey && key !== "control")) return;
  if (play) {
    if (key==="escape") {
      event.preventDefault();
      if (!event.repeat) endGame();
      return;
    }
    if (key==="p") {
      event.preventDefault();
      if (!event.repeat) {
        keys.clear();
        releaseDrag();
        play.pause();
      }
      return;
    }
    if (key==="tab" && !event.shiftKey && (event.target===main || play.hud.hidden)) {
      event.preventDefault();
      play.hud.hidden = !play.hud.hidden;
      invalidate();
      return;
    }
    if (key==="enter" && !isControl) {
      event.preventDefault();
      if (!play.aim[2]) play.point(.5,.5);
      if (!event.repeat && !renderingStill) play.fire();
      return;
    }
    if (key.startsWith("arrow") && !isControl) {
      event.preventDefault();
      const step = event.shiftKey ? 3 : 16;
      play.point(play.aim[0]+step*((key==="arrowright")-(key==="arrowleft"))/main.clientWidth,
                 play.aim[1]+step*((key==="arrowdown")-(key==="arrowup"))/main.clientHeight);
      return;
    }
  }
  if ((games.active || particleInterface.transition?.next === "games") && key === "escape") {
    event.preventDefault();
    if (event.repeat) return;
    if (games.drag) return games.release();
    if (drag) return releaseDrag();
    if (settings.hidden) return desktop ? hostMessage({type:"key", key:"tab"}) : setHidden(false);
    return leaveGames();
  }
  if (games.preview && !games.trip && !particleInterface.transition && !event.target.matches("input") &&
      (settings.hidden || !isControl || games.root.contains(event.target) || event.target === games.button) &&
      ["arrowleft","arrowright","+","=","-"].includes(key)) {
    event.preventDefault();
    if (key === "arrowleft" || key === "arrowright") {
      if (!event.repeat) games.change(key === "arrowleft" ? -1 : 1);
    } else games.magnify(key === "-" ? -1 : 1);
    return;
  }
  if (desktop && ["f","p","r","f12","tab"].includes(key) && (!isControl || key !== "tab")) {
    event.preventDefault();
    if (!event.repeat) hostMessage({type:"key", key});
    return;
  }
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
    if (key === "f") actions.autoFlight();
    else if (key === "p") actions.paused();
    else if (key === "r") actions.reset();
    else if (key === "f11" || key === "f12") {
      event.preventDefault();
      if (key === "f11") fullscreen();
      else actions.still();
    }
  }
});
window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener("blur", () => { particleInterface.chillzone.maskHints(); keys.clear(); pointerY = -100; releaseDrag(); games.release(); });
window.addEventListener("pagehide", () => {
  particleInterface.music.pause();
  pendingGuide = false;
  discardGame();
  releaseDrag();
  guide.stop(true);
  particleInterface.select("universe", true);
});
chrome.addEventListener("focusin", () => keys.clear());
document.addEventListener("fullscreenchange", () => {
  const button = document.querySelector('[data-action="fullscreen"]');
  const label = document.fullscreenElement ? "Restore observatory" : "Maximize observatory";
  button.setAttribute("aria-label", label);
  button.dataset.tip = document.fullscreenElement ? "Exit full screen" : "Maximize";
  syncVisibility();
  invalidate();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    games.release();
    releaseDrag();
    panels.end(true);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    last = undefined;
    openingFrame = undefined;
    keys.clear();
  } else invalidate();
});
document.body.addEventListener("scroll", invalidate, { passive: true });
new ResizeObserver(() => {
  if (play) releaseDrag();
  controlOrbits.clear();
  invalidate();
}).observe(main);
motion.addEventListener("change", (event) => {
  settings.reducedMotion = event.matches;
  if (event.matches) {
    quietOpening = true;
    setSwitch("paused", true);
  }
});
canvas.addEventListener("webglcontextlost", (event) => {
  // A deliberately disposed context has no pending restore.
  if (stopped) return;
  event.preventDefault();
  if (renderer) renderer.retired = true;
  // Old buffers and visibility queries belong to the lost context.
  if (play) play.reset();
  games.release();
  if (!exportBusy()) budget.recover(renderer?.resident ?? 0);
  preparing = true;
  releaseDrag();
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  renderer = null;
  if (guide.clip) guide.endClip(guide.clip,"Graphics interrupted · recording canceled");
  openingFrame = last = undefined;
  main.inert = opening;
  byId("error").textContent = "The graphics device was interrupted. Waiting for the browser to restore it.";
  byId("error").hidden = false;
});
canvas.addEventListener("webglcontextrestored", start);

function stopGraphics(error, current, message = "Could not prepare the graphics resources.") {
  // Unexpected loss has its own recovery event. A stale completion must
  // never release the resources belonging to a restored context.
  if (stopped || current !== renderer || current?.gl.isContextLost()) return;
  console.error(error);
  stopped = true;
  preparing = true;
  // The Guide temporarily swaps in an offline panel. The viewer always
  // holds the live room, including capture requests still awaiting consent.
  viewer.room.close();
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  renderer = null;
  current?.dispose();
  main.inert = true;
  byId("error").textContent = message + " Close other graphics apps and reload PUvniverse.";
  byId("error").hidden = false;
  if (desktop) hostMessage({ type: "failed" });
}

// Send hit bounds only when the panel actually moves or changes size.
function reportDesktopPanel() {
  const state = play ? play.paused ? 2 : 1 : 0;
  if (desktop.state !== state) {
    desktop.state = state;
    hostMessage({type:"play", playing:Boolean(play), paused:Boolean(play?.paused)});
  }
  const gain = play ? 0 : renderer.layerGain ?? 1;
  if (desktop.gain !== gain) {
    desktop.gain = gain;
    hostMessage({type:"fade", gain});
  }
  renderer.panelBounds = null;
  const panel = games.root.getBoundingClientRect();
  if (!chrome.hidden && games.active && !games.trip && !games.exchanging &&
      games.impact < 0 && !particleInterface.transition && toast.hidden)
    renderer.panelBounds = panel;
  const box = chrome.hidden ? [0,0,0,0] : [panel.left,panel.top,panel.right,panel.bottom];
  const signature = box.join(",") + ":" + innerWidth + ":" + innerHeight;
  if (signature === desktop.box) return;
  desktop.box = signature;
  const [left,top,right,bottom] = box.map((v,i)=>Math.max(0,Math.min(1,v/(i%2 ? innerHeight : innerWidth))));
  hostMessage({type:"panel",left,top,right,bottom});
}

function syncDesktop(data) {
  settings.quality = qualityOrder[data.particleLevel] ?? defaultQuality;
  settings.fov = data.fov;
  settings.lookGain = data.lookGain;
  settings.exposure = data.exposure;
  if (settings.overlayOpacity !== data.opacity) dirty = true;
  settings.overlayOpacity = data.opacity;
  settings.portalSpeed = data.portalSpeed;
  desktop.folded = data.folded;
  desktop.reduced = data.reduced;
  if (settings.hidden !== data.hidden) {
    if (data.hidden) {
      games.release();
      games.followUp = null;
      if (desktop.leaving) particleInterface.select("universe", true);
    }
    settings.hidden = data.hidden;
    syncVisibility();
    dirty = true;
  }
  camera.position = data.position;
  camera.velocity = data.velocity;
  camera.thrust = data.thrust;
  camera.stationary = data.stationary;
  camera.orientation = data.orientation;
  time = data.time;
  if (data.light?.length === 24*14*6) {
    const rgba = desktop.light ??= new Uint8Array(24*14*4);
    for (let i=0, p=0; i<rgba.length; p+=6,i+=4) {
      const rgb = parseInt(data.light.slice(p,p+6),16);
      rgba[i] = rgb>>16;
      rgba[i+1] = rgb>>8;
      rgba[i+2] = rgb;
      rgba[i+3] = 255;
    }
    renderer.setIncidentLight(24,14,rgba);
  }
  // An active layer already has an animation loop. A camera sample does
  // not dirty the text mask or force another full canvas upload.
  if (particleInterface.transition && !awaitingFold() && frame===undefined) invalidate();
}

function awaitingFold() {
  return desktop && !desktop.folded && !desktop.leaving && !games.active &&
    particleInterface.transition?.next === "games" && !chrome.hidden &&
    !motion.matches && !desktop.reduced && settings.portalSpeed;
}

async function enterDesktop(data) {
  const current = renderer;
  preparing = true;
  parked = false;
  try {
    budget.hostCeiling = data.ceiling;
    // A repeat visit with the same one-model budget can reuse the warm
    // color/depth pair. Explicit memory pressure still trims it immediately.
    if (budget.maxLevel < 2 && current.inspection.capacity > 1) current.inspection.trim(current.gl, 1);
    camera.bank = null;
    syncDesktop(data);
    current.updateDetail(settings, 0, false);
    games.setImpact(-1);
    syncVisibility();
    toggleGames();
    await presentDesktop(current);
  } catch (error) { stopGraphics(error, current); }
}

async function presentDesktop(current) {
  last = undefined;
  inkingAt = 0;
  dirty = true;
  if (awaitingFold()) {
    // Discard the last visible frame from the previous visit before the
    // host shows this view. Do not spend a full scene pass on a blank deck.
    current.draw(camera,universe,time,settings);
    const gl=current.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  } else render(performance.now(), null);
  if (current.asteroidError) throw current.asteroidError;
  await current.waitForGPU();
  if (current !== renderer || current.gl.isContextLost()) return;
  last = undefined;
  preparing = false;
  if (parked) return;
  main.inert = false;
  hostMessage({ type: "ready" });
  if (!awaitingFold()) invalidate();
}

async function start() {
  if (stopped) return;
  const ready = beginWait(true);
  let current = renderer;
  preparing = true;
  try {
    // Only the browser owns this opening. A restored context after
    // ejection resumes at the existing progress without another charge.
    const charging = opening && openingTime <= chargePoint;
    const early = charging && !quietOpening;
    current = renderer = new Renderer(canvas, early);
    current.budget = budget;
    main.inert = true;
    byId("error").hidden = true;
    if (opening) current.prepareOpening();
    if (early) {
      await whileCharging(current, null, current.prepareScene());
      if (current !== renderer || current.gl.isContextLost()) return;
    }
    current.prepareInterface();
    setSwitch("autoFlight", settings.autoFlight);
    setSwitch("paused", settings.paused);
    controlOrbits.clear();
    // Draw the real environment and particle mask once before warming the
    // private rock surfaces. Do not start a second flight in a parked view.
    const memory = desktop?.memory ?? navigator.deviceMemory;
    let capacity = desktop?.models ?? (memory >= 8 ? 5 : memory >= 4 ? 2 : 1);
    for (;;) {
      try {
        last = undefined;
        // A still may still be encoding when its graphics context is
        // restored. render() skips that path, but preload needs a surface.
        if (play || games.active || renderingStill) current.draw(camera, universe, time, settings);
        else render(performance.now(), null);
        if (opening || parked) {
          particleInterface.warmGames(settings.overlayOpacity);
          current.uploadInterface(particleInterface.canvas);
        }
        const models = budget.maxLevel < 2 ? 1 : capacity;
        if (charging) {
          const source = current.holdOpening();
          // Finish the first composition before querying rock allocations.
          const work = current.waitForGPU().then(() => current.preload(models));
          await whileCharging(current, source, work);
        } else await current.preload(models);
        break;
      } catch (error) {
        if (!recoverGraphics(error, current)) throw error;
        capacity = 1;
      }
    }
    if (current !== renderer || current.gl.isContextLost()) return;
    if (desktop && !parked) return await presentDesktop(current);
    preparing = false;
    last = undefined;
    if (desktop) {
      hostMessage({ type: "prepared" });
      if (desktop.pendingEntry) {
        const data = desktop.pendingEntry;
        desktop.pendingEntry = null;
        await enterDesktop(data);
      }
    } else {
      // Repaint both the live scene and its mask after the offscreen warm-up.
      main.inert = opening;
      invalidate();
    }
  } catch (error) { stopGraphics(error, current); }
  finally { ready(); }
}
if (document.readyState !== "complete") {
  await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
}
await document.fonts.ready;
start();
