import { Chillzone } from "./Chillzone.js";

const bridge = window.chrome.webview;
const panel = new Chillzone(document.body, document.querySelector("meta[name=room]").content);
const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const motion = matchMedia("(prefers-reduced-motion: reduce)");
let pixels;
let size;
let drawing = false;
let frame;
let previous = 0;
let opacity = .5;

// The composition controller handles real text input and the device picker.
// Only the color mask goes to Direct2D, where the engine applies its particle shader.
function paint(now) {
  frame = requestAnimationFrame(paint);
  if (!pixels || drawing || now - previous < (panel.room.video.srcObject ? 33 : 65)) return;
  previous = now;
  const { width, height, scale, version } = size;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width / scale, height / scale);
  panel.render(ctx, width / scale, height / scale, motion.matches ? 0 : now / 1000, opacity);
  pixels.set(ctx.getImageData(0, 0, width, height).data);
  drawing = true;
  const { bounds = [0, 0, 0, 0], radii = [0, 0] } = panel.videoPreview ?? {};
  bridge.postMessage(["frame", version, ...bounds, ...radii].join(" "));
}

bridge.addEventListener("sharedbufferreceived", event => {
  if (pixels) bridge.releaseBuffer(pixels.buffer);
  pixels = new Uint8Array(event.getBuffer());
  size = event.additionalData;
  canvas.width = size.width;
  canvas.height = size.height;
  drawing = false;
  if (!panel.room.active) panel.open();
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(paint);
});

bridge.addEventListener("message", event => {
  if (typeof event.data === "string" && event.data.startsWith("opacity ")) {
    const value = Number(event.data.slice(8)) / 100;
    if (Number.isFinite(value)) opacity = Math.max(.2, Math.min(.8, value));
  }
  if (event.data === "ack") drawing = false;
  if (event.data === "close") {
    cancelAnimationFrame(frame);
    panel.close();
    if (pixels) bridge.releaseBuffer(pixels.buffer);
    pixels = null;
  }
});
document.addEventListener("keydown", event => {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  const key = event.key.toUpperCase();
  if (["F11", "F12", "F", "P", "R", "TAB", "ESCAPE"].includes(key)) {
    event.preventDefault();
    bridge.postMessage("key " + key);
  }
});
const usesPanelKeys = element => element === panel.entry || (element instanceof Node && panel.liveControls.contains(element));
panel.controls.addEventListener("focusin", event => {
  if (usesPanelKeys(event.target) && !usesPanelKeys(event.relatedTarget)) bridge.postMessage("typing");
});
panel.controls.addEventListener("focusout", event => {
  if (usesPanelKeys(event.target) && !usesPanelKeys(event.relatedTarget)) bridge.postMessage("idle");
});
window.addEventListener("blur", () => {
  if (usesPanelKeys(document.activeElement)) document.activeElement.blur();
});
bridge.postMessage("ready");
