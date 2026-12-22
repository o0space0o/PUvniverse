import { drawMark } from "./Interface.js";
import { defaults } from "./Portals.js";
import { Renderer } from "./Renderer.js";
import { Camera, Universe } from "./Universe.js";

const canvas = document.getElementById("privacy-sky");
const camera = new Camera();
const universe = new Universe();
const settings = { ...defaults(), quality: 0, fov: 87, density: 1.16, stars: 1.12, exposure: 0.4, bloom: 0.62 };
let renderer;
let frame;

const privacyMark = document.getElementById("privacy-mark");
drawMark(privacyMark.getContext("2d"), { x: 0, y: 0, width: privacyMark.width }, 0, "#a4edf2");
camera.look(-128, 24);
universe.reset(camera.position, 1);

function requestSky() {
  if (!renderer || frame !== undefined) return;
  frame = requestAnimationFrame(() => {
    frame = undefined;
    renderer.draw(camera, universe, 0, settings);
    renderer.present(0, settings);
    canvas.classList.add("ready");
  });
}

function startSky() {
  try {
    renderer = new Renderer(canvas);
    requestSky();
  } catch {
    canvas.classList.remove("ready");
  }
}

canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  renderer = undefined;
  canvas.classList.remove("ready");
});
canvas.addEventListener("webglcontextrestored", startSky);
window.addEventListener("resize", requestSky);
startSky();
