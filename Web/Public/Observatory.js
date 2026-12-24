import { formatSettings, parseSettings, settingsLimit } from "./Settings.js";
import { choose, download } from "./Files.js";
import {Guide} from "./Guide.js";
import {Video} from "./Video.js";
import {Library} from "./Library.js";
import {colors} from "./Colors.js";
import { Portals, defaults, ink, action, group } from "./Portals.js";
import { GraphicsMemoryError, Renderer } from "./Renderer.js";
import { AdaptiveQuality, adaptiveQuality, qualityNames } from "./Quality.js";
import { Camera, Universe } from "./Universe.js";
import { ParticleInterface } from "./Interface.js";
import { ControlOrbits } from "./Control%20orbits.js";
import { Panels } from "./Panels.js";
import { QuickMenu } from "./Quick%20menu.js";
import { Viewer } from "./Viewer.js";
import { Games } from "./Games.js";
import { Play } from "./Play.js";

const byId = (id) => document.getElementById(id);
const canvas = byId("field");
const controlOrbits = new ControlOrbits();
const main = byId("observatory");
const particleInterface = new ParticleInterface(main);
const titlebar = byId("titlebar");
const chrome = byId("interface");
const toast = byId("toast");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const openingDuration = 14000;
const defaultFov = 80;
const adaptive = new AdaptiveQuality(navigator.deviceMemory);
const settings = { ...defaults(), cloudTime:0,colors:[0x2149ff,0xaedfff,0xff963a,0xff4180], quality: adaptiveQuality, palette: 3, speed: 10, fov: defaultFov,
  density: 1, stars: 1,  autoFlight: true, paused: motion.matches, hidden: false };
const colorState={};
const sliderGroups = [
  ["flight-sliders", [
    ["speed", "Flight speed", 4, 160, (value) => `${value.toFixed(0)} u/s`],
    ["fov", "Field of view", defaultFov, 1.5 * defaultFov, (value) => `${Math.round(200 * (value / defaultFov - 1))}%`],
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
    if (index === adaptiveQuality) button.setAttribute("aria-description", "Adapts detail to browser frame times and device memory");
    button.addEventListener("click", () => {
      if (settings.quality === index) return;
      settings.quality = index;
      refresh();
      invalidate();
    });
    grid.append(button);
    return button;
  });
  const refresh = () => buttons.forEach((button, index) =>
    button.setAttribute("aria-pressed", String(settings.quality === index)));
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

const camera = new Camera();
let universe = new Universe(settings.palette, settings);
particleInterface.music.settings = settings;
let pointerY = -100;
const keys = new Set();
const movement = new Set(["w", "a", "s", "d", "e", "q", " ", "control", "shift", "arrowup", "arrowleft", "arrowdown", "arrowright"]);
let renderer;
let time = 0;
let inkTime = 0;
let drag, lockOwner, play;
let closed = false;
let renderingStill = false;
let dirty = true;
let frame;
let last;
let inkingAt = 0;
let toastTimer;
let opening = true;
let quietOpening = motion.matches;
let openingTime = 0;
let openingFrame;
let musicQueued = false;

const flightSwitches = new Map([...document.querySelectorAll(".flight-toggles .toggle")].map(b=>[b.dataset.action,b]));
// Claim a single export slot synchronously, including file pickers and encoder setup.
function exportBusy() {
  return renderingStill || !!movie.job || !!guide.clip;
}
const movie=new Video(particleInterface.music,()=>({camera,universe,time}),show,exportBusy);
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

const portals = new Portals(settings,makeSlider,openPage,invalidate);
const games = particleInterface.games = new Games(particleInterface,motion,leaveGames,invalidate,makeSlider,()=>controlOrbits.clear());
const panels = particleInterface.panels = new Panels(particleInterface,invalidate,()=>controlOrbits.clear());
const viewer = particleInterface.viewer = particleInterface.chillzone.viewer = new Viewer(particleInterface,()=>{
  keys.clear();
  invalidate();
});
function openPage(name,body,leaf,refresh,listPages) {
  if(name==="Video") movie.open(body,refresh);
  if(name==="Music") library.open(body,leaf,refresh,listPages);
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
  if (renderer && frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

function syncVisibility() {
  chrome.hidden = settings.hidden || closed || Boolean(play);
  if (chrome.hidden) panels.end(true);
  particleInterface.music.host.hidden = chrome.hidden;
  titlebar.hidden = closed || Boolean(play) || (settings.hidden && Boolean(document.fullscreenElement) && (pointerY < 0 || pointerY >= 92));
  const hide = document.querySelector('[data-action="hide"]');
  const label = settings.hidden ? "Show interface" : "Hide interface";
  hide.setAttribute("aria-label", label);
  hide.title = `${label} (Tab)`;
}

function show(message) {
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
  const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  if (request) request.catch(() => show("Full screen is unavailable in this browser."));
  else show("Full screen is unavailable in this browser.");
}

async function save() {
  if (!renderer || closed) return;
  if (exportBusy()) return show("Finish the current export first");
  renderingStill = true;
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

function selectMenu(name) {
  if (games.afterSwap(()=>selectMenu(name))) return;
  panels.end(true);
  controlOrbits.clear();
  games.release();
  if (settings.hidden) setHidden(false);
  particleInterface.select(name, motion.matches || !settings.portalSpeed);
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

function launchGame() {
  if (games.afterSwap(launchGame)) return;
  if (play || !renderer || closed || !games.preview || opening || games.trip ||
      particleInterface.transition || guide.restore || panels.drag || viewer.active) return;
  if (exportBusy()) return show("Finish the current export first");
  controlOrbits.clear();
  games.release();
  releaseDrag();
  keys.clear();
  toast.hidden = true;
  play = new Play(main,games,invalidate,endGame);
  play.scroll = [document.body.scrollLeft,document.body.scrollTop];
  main.classList.add("playing");
  syncVisibility();
  play.focus();
}

function endGame() {
  if (!play) return;
  releaseDrag();
  keys.clear();
  const scroll = play.scroll;
  play.close();
  play = undefined;
  main.classList.remove("playing");
  if (renderer) renderer.play = null;
  syncVisibility();
  document.body.scrollTo(...scroll);
  games.buttons.launch.focus({preventScroll:true});
  invalidate();
}

games.buttons.launch.onclick = launchGame;

function leaveGames() {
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
    if (games.active || particleInterface.transition?.next === "games") particleInterface.select("universe", true);
    guide.toggle();
  },
  chillzone: () => selectMenu("chillzone"),
  universe: () => selectMenu("universe"),
  still: save, hide: () => setHidden(!settings.hidden), minimize: () => setHidden(true),
  fullscreen, close: () => setClosed(true), resume: () => setClosed(false),
  autoFlight: () => setSwitch("autoFlight", !settings.autoFlight),
  paused: () => setSwitch("paused", !settings.paused), reset,
  binaryStar: () => pointToSystem("binaryStar"),
  blackHole: () => pointToSystem("blackHole"),
};
for (const button of document.querySelectorAll("[data-action]")) button.addEventListener("click", actions[button.dataset.action]);
particleInterface.quick = new QuickMenu(particleInterface,actions,settings,()=>{
  if (play || closed || opening || guide.restore || panels.drag || !renderer || renderingStill || viewer.active || games.drag) return false;
  releaseDrag();
  keys.clear();
  return true;
},invalidate);

window.addEventListener("pointerdown", (event) => {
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

function draw(now) {
  frame = undefined;
  const clip = guide.recording ? guide.clip : null;
  try {
    if (!clip) return render(now, null);
    if (clip.error) throw clip.error;
    if (clip.waiting) return invalidate();
    render(now, clip);
    guide.finishFrame();
  } catch (error) {
    if (clip) {
      guide.endClip(clip, error.message || "4K recording failed");
      return;
    }
    // A lost context has its own recovery event. Do not retry a failed
    // allocation every animation frame when the device is still connected.
    if (!renderer || renderer.gl.isContextLost()) return;
    if (settings.quality === adaptiveQuality && adaptive.level > 0 && error instanceof GraphicsMemoryError) {
      adaptive.recover();
      renderer.updateDetail(settings, 0, false);
      renderer.releaseTargets(renderer.targets);
      renderer.targets = null;
      renderer.resetClouds();
      invalidate();
      return;
    }
    console.error(error);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    renderer.releaseTargets(renderer.targets);
    renderer = null;
    main.inert = true;
    byId("error").textContent = "Rendering stopped. Close other graphics apps and reload PUvniverse.";
    byId("error").hidden = false;
  }
}

function render(now, clip) {
  if (opening && openingFrame !== undefined) {
    openingTime += Math.max(0, now - openingFrame);
    if (openingTime >= openingDuration) {
      renderer.finishOpening();
      opening = false;
      main.inert = false;
      dirty = true;
    }
  }
  const progress = opening ? openingTime / openingDuration : 1;
  const measured = last === undefined ? 16.7 : now - last;
  const dt = clip?.dt ?? Math.min(0.10, measured / 1000);
  const clock = clip ? clip.index * 1000 * dt : undefined;
  controlOrbits.clock = clock;
  particleInterface.chillzone.demoTime = clock;
  last = closed ? undefined : now;
  if (!motion.matches) inkTime += dt;
  const move = (...bindings) => Number(bindings.some((key) => keys.has(key)));
  const forward = move("w", "arrowup") - move("s", "arrowdown");
  const strafe = games.preview || particleInterface.transition?.next === "games"
    ? move("d") - move("a") : move("d", "arrowright") - move("a", "arrowleft");
  const lift = move("e", " ") - move("q", "control");
  const boost = keys.has("shift");
  guide.update(dt);
  if (!closed && !renderingStill) {
    const held=play?.paused || (guide.restore && guide.paused && !guide.recording);
    const live=!settings.paused && !held;
    if (live) { time += dt * settings.motionSpeed; settings.cloudTime += dt * settings.motionSpeed * settings.currents; }
    const wasMoving = camera.velocity.some((speed) => Math.abs(speed) > 0.0001);
    const hadShutterMotion = camera.bank || camera.shutterRotation.some((angle) => angle !== 0);
    const turning = !!camera.turn;
    if (!held) camera.update(dt, settings, forward, strafe, lift, boost, universe, time, motion.matches ? null : play);
    const blending = (live || dirty) && universe.update(camera.position,settings.palette,live ? dt : 0);
    const observing = renderer.updateScope(settings, dt, !motion.matches);
    const flying = live && (settings.motionSpeed > 0 || settings.autoFlight || keys.size || wasMoving);
    const playing = play ? !play.paused : games.preview && !chrome.hidden &&
      (games.drag || (games.impact>=0 ? !games.paused : games.rotating));
    const sampling = settings.quality === adaptiveQuality && (flying || playing) && !opening && !guide.restore && !exportBusy()
      && !document.hidden && renderer.detailProgress === 1;
    const changed = adaptive.observe(sampling ? measured : 0, settings.quality);
    const detailing = !clip && renderer.updateDetail(settings, dt, !motion.matches);
    if (clip || changed || detailing || dirty || blending || observing || (!held && (turning || hadShutterMotion)) || flying) {
      const previousWidth = canvas.width, previousHeight = canvas.height;
      renderer.draw(camera, universe, time, settings, false, clip);
      if (canvas.width !== previousWidth || canvas.height !== previousHeight) inkingAt = 0;
    }
    // The electron clock advances on every rendered frame, independently of the
    // throttled interface canvas repaint, so its motion stays perfectly smooth.
    particleInterface.frameElectron(motion.matches, clip?.dt);
  }
  // A still or context restoration may have removed the cached scene while closed.
  if (closed && !renderingStill && !renderer.targets) renderer.draw(camera, universe, time, settings);
  if (!renderingStill && renderer.targets) {
    const wasMoving = portals.moving;
    const viewing=viewer.active;
    const switching = particleInterface.transition || games.trip || games.exchanging;
    particleInterface.updateTransition(motion.matches,!!renderer.inspection?.layer);
    if (play) {
      renderer.asteroid = play.update(dt,camera,settings.fov,main.clientWidth,main.clientHeight);
    } else if (games.active) games.update(dt, settings.portalSpeed, !renderer.inspection?.pending,
      clip?.dt ?? Math.max(0,measured/1000));
    const rows = viewing ? [] : portals.update(dt, motion.matches, chrome.hidden, particleInterface.transition, panels);
    if (viewing || clip || switching || wasMoving || portals.moving || now >= inkingAt || dirty || panels.drag) {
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
      renderer.uploadInterface(mask);
      inkingAt = now + 32;
    }
    // The star target is free after grading. Use it for the complete live page during expansion.
    const room=particleInterface.chillzone;
    const scale=canvas.width/main.clientWidth;
    const roomActive=!viewing && !chrome.hidden && !particleInterface.zone.hidden && !particleInterface.transition;
    // The guide hides one deck. Hide its shader portals in the same frame.
    if (guide.restore) rows[1-Number(guide.card.dataset.side)] = null;
    if(roomActive) [room.portal,room.gridPortal].forEach((p,i)=>{
      if(!p) return;
      const logical=([x,y,stride,hot])=>[x/scale,y/scale,stride/scale,hot];
      const item=rows[1+i]={...p,row:logical(p.row)};
      if (!i && room.pagePortal) item.pages={row:logical(room.pagePortal.row),count:room.pagePortal.count};
      for(const field of ["x","y","width","height","xEnd","yEnd"]) item[field]/=scale;
    });
    if (guide.transfer && !viewing) guide.travel(rows);
    if (games.active && !chrome.hidden && !particleInterface.transition) games.portals(rows);
    renderer.steady = motion.matches || (!play && games.rewinding);
    renderer.play = play;
    if (!play) renderer.asteroid = games.asteroid(rows);
    renderer.present(time, settings, opening ? renderer.targets.stars : null,
      canvas.width / main.clientWidth, inkTime, particleInterface.travel, particleInterface.chillzone.videoPreview,
      particleInterface.electronBounds, particleInterface.electronFrame, rows,roomActive?room.tiles:[],clip ? guide : null);
    if (play) play.resolve(renderer.inspection);
    else if (renderer.asteroid && renderer.inspection?.missed) games.setImpact(-1);
    else if (renderer.asteroid && renderer.inspection?.cleared) games.rewind();
    if (renderer.asteroid && renderer.asteroidError) {
      endGame();
      particleInterface.select("universe", true);
      show("Asteroid preview unavailable");
      return;
    }
    if (opening) {
      renderer.drawOpening(progress, quietOpening);
      openingFrame = openingFrame === undefined ? performance.now() : now;
    }
    // The opening starts black. Let the first light reach the display
    // before starting Web Audio or requesting a song.
    if (!musicQueued && progress >= .05 && !closed && !document.hidden) {
      musicQueued = true;
      requestAnimationFrame(() => {
        if (!renderer || document.hidden) {
          musicQueued = false;
          return;
        }
        if (!closed) particleInterface.music.autoplay();
      });
    }
  }
  dirty = false;
  if (!closed && !renderingStill && frame === undefined && !document.hidden) frame = requestAnimationFrame(draw);
}

function aimAt(event) {
  const b = canvas.getBoundingClientRect();
  play.point((event.clientX-b.left)/b.width,(event.clientY-b.top)/b.height);
}

canvas.addEventListener("pointerdown", (event) => {
  if (opening || closed || guide.restore || drag || !event.isPrimary || event.button !== 0) return;
  if (play) {
    if (renderingStill || play.paused || event.altKey || event.ctrlKey || event.metaKey) return;
    aimAt(event);
  }
  // The travelling deck is inert. A press on it must not start a camera drag.
  if (games.active && (games.trip || particleInterface.transition)) {
    const b = games.root.getBoundingClientRect();
    if (event.clientX >= b.left && event.clientX <= b.right && event.clientY >= b.top && event.clientY <= b.bottom) return;
  }
  main.focus({ preventScroll: true });
  drag = { id: event.pointerId, mouse: event.pointerType === "mouse",
    x: event.clientX, y: event.clientY, travel: 0 };
  canvas.setPointerCapture(event.pointerId);
});

// Keep ordinary clicks, touch and pen on pointer capture. A real mouse drag
// can continue over the screen edge once the browser grants pointer lock.
function requestLookLock() {
  const owner = lockOwner = drag;
  owner.requested = true;
  try {
    canvas.requestPointerLock()?.catch(() => {
      if (lockOwner === owner) lockOwner = undefined;
    });
  } catch {
    lockOwner = undefined;
  }
}
document.addEventListener("pointerlockerror", () => { lockOwner = undefined; });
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
  if (!drag?.locked || document.pointerLockElement !== canvas) return;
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
    camera.look(dx * settings.lookGain, dy * settings.lookGain);
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.travel += Math.hypot(dx, dy);
    if (drag.mouse && drag.travel >= 4 && !drag.requested && !lockOwner && canvas.requestPointerLock)
      requestLookLock();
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
  if (drag?.id === event.pointerId && drag !== lockOwner) releaseDrag();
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
  if (opening || event.defaultPrevented) return;
  const key = event.key.toLowerCase();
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
    if (settings.hidden) return setHidden(false);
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
      if (key === "f11") actions.fullscreen();
      else actions.still();
    }
  }
});
window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener("blur", () => { particleInterface.chillzone.maskHints(); keys.clear(); pointerY = -100; releaseDrag(); games.release(); });
window.addEventListener("pagehide", () => {
  particleInterface.music.pause();
  endGame();
  releaseDrag();
  guide.stop(true);
  particleInterface.select("universe", true);
});
chrome.addEventListener("focusin", () => keys.clear());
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
    adaptive.resetTiming();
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
  if (event.matches) {
    quietOpening = true;
    setSwitch("paused", true);
  }
});
canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  // Old buffers and visibility queries belong to the lost context.
  if (play) play.reset();
  games.release();
  if (settings.quality === adaptiveQuality && !exportBusy()) adaptive.recover();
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

function start() {
  try {
    renderer = new Renderer(canvas);
    renderer.adaptive = adaptive;
    if (opening) renderer.prepareOpening();
    main.inert = opening;
    byId("error").hidden = true;
    setSwitch("autoFlight", settings.autoFlight);
    setSwitch("paused", settings.paused);
    controlOrbits.clear();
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
