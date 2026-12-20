import { Room } from "./Realtime.js";

const cyan = "#67edff";
const violet = "#cf9aff";
const white = "#f4f8ff";
const soft = "#adbed9";
const previewInset = 4;
const previewCorner = 12;
const previewTop = 12;
const buttonHeight = 36;
const controlGap = 10;
const previewSpace = previewTop + previewInset + controlGap + buttonHeight;
const marks = [cyan, violet, "#ffcb75", "#8af6cc", "#ff96c7", "#a9afff", "#ff9f87"];
const icons = {
  bubble: "M-7 6C-16 -2 -10 -10 0 -10C16 -10 16 8 0 8L-2 8L-9 12Z M-5 0h.4 M0 0h.4 M5 0h.4",
  mic: "M-10 3V0a10 10 0 1 1 20 0v3 M-10 2h3v7h-3q-2 0 -2 -3T-10 2M10 2H7v7h3q2 0 2 -3T10 2",
  camera: "M-9 -8h10q3 0 3 3v10q0 3 -3 3h-10q-3 0 -3 -3v-10q0 -3 3 -3M4 -3l8 -5v16l-8 -5",
  screen: "M-10 -9H10Q12 -9 12 -7V5Q12 7 10 7H-10Q-12 7 -12 5V-7Q-12 -9 -10 -9M0 7v4M-5 11H5M-4 3l8 -8M-2 -5h6v6",
  send: "M-10 -10L12 0L-10 10L-6 0ZM-6 0H6",
  sound: "M-11 -3H-7L-1 -9V9L-7 3H-11ZM3 -4Q8 0 3 4M7 -8Q16 0 7 8",
  next: "M-3 -7L4 0L-3 7",
  stop: "M-6 -6H6V6H-6Z",
  x: "M-6 -6L6 6M-6 6L6 -6",
};
const paths = new Map();

function icon(ctx, name, x, y, color, size = 1) {
  if (!paths.has(name)) paths.set(name, new Path2D(icons[name]));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.65;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.stroke(paths.get(name));
  ctx.restore();
}

function font(ctx, size, weight = 500) {
  ctx.font = weight + " " + size + 'px "Segoe UI Variable Text","Segoe UI",sans-serif';
}

function label(ctx, text, x, y, color = white, size = 14, align = "left", weight = 500, width = 320) {
  font(ctx, size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y, width);
}

function dot(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function marker(ctx, index, x, y, r, time) {
  const shape = index % 5;
  const color = marks[index % marks.length];
  const sides = [0, 4, 3, 4, 8][shape];
  ctx.beginPath();
  if (!sides) ctx.arc(x, y, r, 0, 2 * Math.PI);
  else {
    for (let i = 0; i < sides; i++) {
      const angle = 2 * Math.PI * i / sides - Math.PI / 2 + (shape === 3 ? Math.PI / 4 : 0);
      ctx.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
    }
    ctx.closePath();
  }
  ctx.setLineDash([1.3, r > 10 ? 3 : 1.6]);
  ctx.lineDashOffset = -time * 2;
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.setLineDash([]);
  if (index >= 35) label(ctx, String(Math.floor(index / 35)), x, y, color, 9, "center");
}

function rule(ctx, left, right, y, color = "#bdd6ff38") {
  ctx.fillStyle = color;
  ctx.fillRect(left, Math.round(y), right - left, 1);
}

function place(element, x, y, width, height) {
  const key = [x, y, width, height].join();
  if (element.dataset.bounds === key) return;
  element.dataset.bounds = key;
  Object.assign(element.style, { position: "absolute", left: x + "px", top: y + "px",
    width: width + "px", height: height + "px", padding: "0", border: "0", margin: "0" });
}

function arc(h, y) {
  const center = .45 * h;
  const side = y < center ? center : h - center;
  return 9 + (y < center ? 128 : 165) * ((y - center) / side) ** 2;
}

// Precompute a curved feather along the orbit, including both ends. Only the
// backdrop fades. Text and the stream remain at full coverage in the mask.
function makeShade(h) {
  const layer = document.createElement("canvas");
  layer.width = 434;
  layer.height = Math.ceil(h);
  const paint = layer.getContext("2d");
  const field = paint.createImageData(layer.width, layer.height);
  const ease = n => {
    const t = Math.min(1, Math.max(0, n));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < layer.height; y++) {
    const edge = arc(h, y);
    const fade = ease(y / 65) * ease((h - y) / 86);
    for (let x = 0; x < layer.width; x++) {
      const index = (y * layer.width + x) * 4;
      const amount = ease((x - edge + 38) / 122) * ease(x / 68);
      field.data[index] = 2;
      field.data[index + 1] = 13 + 7 * (1 - amount);
      field.data[index + 2] = 32 + 11 * (1 - amount);
      field.data[index + 3] = 255 * amount * fade;
    }
  }
  paint.putImageData(field, 0, 0);
  return layer;
}

function backdrop(ctx, h, opacity, time, shade) {
  ctx.globalAlpha = 1 - opacity / 100;
  ctx.drawImage(shade, 0, 0);
  ctx.globalAlpha = 1;
  for (let y = 8; y < h; y += 4) {
    const t = y / h;
    const pulse = .65 + .35 * Math.sin(time * 2.2 + t * 32);
    ctx.globalAlpha = pulse * Math.min(1, y / 54, (h - y) / 68);
    dot(ctx, arc(h, y), y, 1.15, t < .59 ? cyan : violet);
  }
  ctx.globalAlpha = 1;
  for (const y of [125, h - 78]) {
    const x = arc(h, y);
    dot(ctx, x, y, 8, "#6d96ff40");
    dot(ctx, x, y, 4.2, y === 125 ? violet : cyan);
    dot(ctx, x, y, 2, white);
  }
}

function linesFor(ctx, message, width) {
  const lines = [];
  let line = "";
  for (const word of message.text.split(/(\s+)/u)) {
    if (ctx.measureText(line + word).width <= width) {
      line += word;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const char of word.trimStart()) {
      if (ctx.measureText(line + char).width > width) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export class Chillzone {
  constructor(host, url) {
    this.host = host;
    this.room = new Room(url, (notice, message) => {
      if (message) {
        this.log.textContent = message.text;
        if (this.scroll) this.scroll++;
      } else {
        this.notice = notice;
        this.until = performance.now() + 4000;
      }
    });
    this.offset = this.scroll = 0;
    this.buttons = new Map();
    this.controls = document.createElement("div");
    this.controls.style.transformOrigin = "top left";
    this.controls.style.opacity = "0";
    this.controls.style.position = "absolute";
    host.append(this.controls);
    this.log = document.createElement("div");
    this.log.setAttribute("role", "log");
    this.controls.append(this.log);
    this.entry = document.createElement("input");
    this.entry.type = "text";
    this.entry.maxLength = 280;
    this.entry.autocomplete = "off";
    this.entry.placeholder = "Message everyone…";
    this.entry.setAttribute("aria-label", "Message everyone");
    this.entry.style.font = '14px "Segoe UI",sans-serif';
    this.entry.addEventListener("keydown", event => {
      if (event.key === "Escape") this.entry.blur();
      if (event.key === "Enter" && !event.isComposing) this.send();
      if (!["F11", "F12"].includes(event.key)) event.stopPropagation();
    });
    this.controls.append(this.entry);
    this.transparency = document.createElement("input");
    this.transparency.type = "range";
    this.transparency.max = "60";
    this.transparency.value = "20";
    this.transparency.setAttribute("aria-label", "Chillzone transparency");
    this.controls.append(this.transparency);
    this.controls.addEventListener("wheel", event => {
      event.preventDefault();
      if (event.target.dataset.stream) this.page(Math.sign(event.deltaY));
      else if (this.scrollLimit) this.scroll = Math.max(0, this.scroll - Math.sign(event.deltaY));
      else this.host.parentElement.scrollTop += event.deltaY;
    }, { passive: false });
    let lastY;
    this.log.addEventListener("touchstart", event => { lastY = event.touches[0].clientY; }, { passive: true });
    this.log.addEventListener("touchmove", event => {
      const y = event.touches[0].clientY;
      if (Math.abs(y - lastY) >= 20) {
        this.scroll = Math.max(0, this.scroll + Math.sign(y - lastY));
        lastY = y;
      }
    }, { passive: true });
    this.transparency.style.touchAction = "none";
  }

  send() {
    const text = this.entry.value.trim();
    if (!text) return;
    if (!this.room.send({ type: "chat", text })) return this.room.notify("Waiting for room");
    this.entry.value = "";
    this.scroll = 0;
  }

  open() { this.room.open(); }

  close() {
    this.entry.blur();
    this.entry.value = this.log.textContent = "";
    this.room.close();
    this.scroll = this.offset = this.until = 0;
    this.confirm = null;
  }

  get streams() { return this.room.live.filter(item => item.source !== "mic"); }

  page(delta) {
    this.offset = Math.max(0, Math.min(this.offset + delta, this.streams.length - 2));
  }

  button(id, name, x, y, w, h, action) {
    let element = this.buttons.get(id);
    if (!element) {
      element = document.createElement("button");
      element.type = "button";
      element.style.cursor = "pointer";
      element.dataset.control = id;
      if (id.startsWith("stream")) element.dataset.stream = "true";
      this.controls.append(element);
      this.buttons.set(id, element);
    }
    element.hidden = false;
    this.used.add(id);
    if (element.ariaLabel !== name) element.setAttribute("aria-label", name);
    place(element, x, y, w, h);
    element.onclick = action;
    const hovered = element.matches(":hover,:focus-visible");
    if (hovered) {
      const ctx = this.ctx;
      ctx.fillStyle = element.matches(":active") ? "#6eeaff33" : "#6eeaff17";
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 9);
      ctx.fill();
    }
    return hovered;
  }

  render(ctx, width, height, time) {
    const preview = this.room.watching || this.room.calls.get("visual")?.stream;
    const scale = Math.min(1, width / 434, height / (preview ? 690 : 600));
    const streams = this.streams;
    const liveRows = streams.length > 1 ? 50 : 0;
    const video = this.room.video;
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const portrait = ratio < 1;
    const voice = this.room.calls.has("mic");
    const h = Math.min(860, height / scale, 536 + liveRows + (preview ? (portrait ? 312 : 248) : 0) +
      (voice ? 34 : 0) + Math.max(0, this.room.messages.length - 4) * 28);
    const compact = preview && h < 790;
    this.videoPreview = null;
    const left = width - 434 * scale;
    const controls = this.controls;
    place(controls, left, 0, 434, h);
    const transform = "scale(" + scale + ")";
    if (controls.style.transform !== transform) controls.style.transform = transform;
    this.ctx = ctx;
    this.used = new Set();
    ctx.save();
    ctx.translate(left, 0);
    ctx.scale(scale, scale);
    ctx.lineJoin = ctx.lineCap = "round";
    if (this.shade?.height !== Math.ceil(h)) this.shade = makeShade(h);
    backdrop(ctx, h, this.transparency.valueAsNumber, time, this.shade);
    icon(ctx, "bubble", 161, 52, cyan, 1.22);
    label(ctx, "Chillzone", 200, 42, white, 21, "left", 600);
    if (this.confirm && performance.now() > this.confirm.until) this.confirm = null;
    const notice = this.confirm ? "Peers can see your IP address" : performance.now() < this.until && this.notice;
    label(ctx, notice || this.room.status, 200, 68, notice ? "#ffcf97" : soft, 13, "left", 500, 207);
    label(ctx, "Live now", 105, 107, white, 15, "left", 600);
    rule(ctx, 99, 404, 125);
    this.page(0);
    if (streams.length > 2) {
      label(ctx, (this.offset + 1) + "–" + (this.offset + 2) + " / " + streams.length, 330, 110, soft, 12, "right");
      this.button("previous", "Previous streams", 336, 94, 32, 30, () => this.page(-2));
      this.button("next", "Next streams", 372, 94, 32, 30, () => this.page(2));
      label(ctx, "‹", 352, 108, cyan, 22, "center");
      label(ctx, "›", 388, 108, cyan, 22, "center");
    }
    let y = 128;
    if (!streams.length) {
      marker(ctx, this.room.mark ?? 0, 107, y + 29, 13, time);
      label(ctx, this.room.id ? "No live streams" : this.room.status, 149, y + 29, soft);
      y += compact ? 48 : 60;
    }
    for (const [i, stream] of streams.slice(this.offset, this.offset + 2).entries()) {
      const selected = this.room.watching === stream;
      const confirm = this.confirm?.source === stream.key;
      const title = stream.source === "screen" ? "Screen share" : "Camera";
      const row = compact ? 40 : 55;
      const cy = y + row / 2;
      const watch = selected ? "Stop watching " : confirm ? "Confirm watching " : "Watch ";
      const hot = this.button("stream" + i, watch + title + " " + (this.offset + i + 1), 81, y, 327, row - 1, () => {
        if (selected || this.mediaConsent || this.confirm?.source === stream.key) {
          this.mediaConsent = true;
          this.confirm = null;
          this.room.watch(stream.key);
        } else this.confirm = { source: stream.key, until: performance.now() + 5000 };
      });
      marker(ctx, stream.mark, 108, cy, compact ? 11 : 15, time);
      label(ctx, title, 148, compact ? cy : y + 19, hot ? cyan : white);
      label(ctx, selected ? "Watching" : confirm ? "Confirm" : "Watch", compact ? 285 : 148,
        compact ? cy : y + 39, selected || confirm ? cyan : soft, 13);
      if (selected) dot(ctx, 367, cy, 4 + Math.sin(time * 3) * .6, cyan);
      icon(ctx, selected ? "x" : "next", 395, cy, white, .75);
      y += row;
      rule(ctx, 148, 404, y);
    }
    if (preview) {
      // Reserve the controls, footer and complete chat lines before fitting the feed.
      const reserved = previewSpace + 103 + 136 + (voice ? 36 : 0) + (compact ? 56 : 84);
      const maxHeight = Math.min(portrait ? 278 : 214, h - y - reserved);
      const top = y + previewTop;
      // The arc bows left between these endpoints, so the entire frame fits inside it.
      const innerLeft = Math.max(81, Math.max(arc(h, top - previewInset),
        arc(h, top + maxHeight + previewInset)) + 20) + previewInset;
      const innerRight = 404 - previewInset;
      const videoHeight = Math.min((innerRight - innerLeft) / ratio, maxHeight);
      const videoWidth = videoHeight * ratio;
      const left = (innerLeft + innerRight - videoWidth) / 2;
      this.preview(ctx, left, top, videoWidth, videoHeight, time, h);
      y += videoHeight + previewSpace;
    }
    this.actions(ctx, y + 12);
    y += 103;
    const footer = h - 127;
    if (voice) {
      this.microphone(ctx, y + 14);
      y += 36;
    }
    this.chat(ctx, y, footer - 9, time, h);
    this.composer(ctx, footer, time);
    for (const [id, button] of this.buttons) if (!this.used.has(id)) button.hidden = true;
    ctx.restore();
  }

  preview(ctx, left, top, width, height, time, h) {
    const room = this.room;
    const watching = room.watching;
    const source = watching?.source ?? room.calls.get("visual").source;
    const name = source === "camera" ? "camera" : "screen share";
    const video = room.video;
    if (!watching && video.srcObject !== room.calls.get("visual").stream) {
      video.srcObject = room.calls.get("visual").stream;
      video.play().catch(() => {});
    }
    const bottom = top + height;
    const radius = Math.min(previewCorner - previewInset, width / 2, height / 2);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left - previewInset, top - previewInset, width + 2 * previewInset,
      height + 2 * previewInset, radius + previewInset);
    ctx.fillStyle = "#020819ed";
    ctx.fill();
    ctx.setLineDash([1.3, 2.7]);
    ctx.lineDashOffset = -time * 3;
    ctx.strokeStyle = cyan;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    if (video.readyState >= 2 && video.videoWidth) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(left, top, width, height, radius);
      ctx.clip();
      ctx.drawImage(video, left, top, width, height);
      ctx.restore();
      const matrix = ctx.getTransform();
      const x = matrix.e + left * matrix.a, y = matrix.f + top * matrix.d;
      this.videoPreview = {
        bounds: [x, y, x + width * matrix.a, y + height * matrix.d],
        radii: [radius * matrix.a, radius * matrix.d],
      };
    } else label(ctx, "Connecting…", left + width / 2, top + height / 2, soft, 14, "center");
    const orbitX = arc(h, top + height / 2);
    dot(ctx, orbitX, top + height / 2, 14, "#06243d");
    icon(ctx, source, orbitX, top + height / 2, cyan, .72);
    const prefix = watching ? "Watching " : room.calls.get("visual").ready ? "Live · " : "Connecting · ";
    const rowTop = bottom + previewInset + controlGap;
    const center = rowTop + buttonHeight / 2;
    label(ctx, prefix + name, 81, center, white, 13, "left", 500, 207);
    if (watching) {
      const stopHot = this.button("stop", "Stop watching", 304, rowTop, 46, buttonHeight, () => room.watch(null));
      icon(ctx, "x", 327, center, stopHot ? cyan : white, .85);
      const audible = room.sound && !room.playbackBlocked;
      const soundHot = this.button("sound", audible ? "Mute playback" : "Enable sound",
        358, rowTop, 46, buttonHeight, () => room.playback());
      icon(ctx, "sound", 381, center, soundHot ? cyan : audible ? white : soft, .76);
      if (!audible) label(ctx, "╱", 381, center, "#ff9b98", 16, "center");
    }
  }

  actions(ctx, y) {
    const room = this.room;
    const visual = room.calls.get("visual")?.source;
    const choices = [
      ["mic", "Join voice", "Leave voice", room.calls.has("mic")],
      ["camera", "Go live", "Stop video", visual === "camera"],
      ["screen", "Share screen", "Stop sharing", visual === "screen"],
    ];
    choices.forEach(([source, start, stop, running], i) => {
      const x = 102 + i * 122;
      const active = this.confirm?.source === source;
      const title = running ? stop : active ? "Confirm" : start;
      const hot = this.button(source, title, x - 57, y, 114, 68, () => {
        if (running || this.confirm?.source === source) {
          this.mediaConsent = true;
          this.confirm = null;
          room.publish(source);
        } else this.confirm = { source, until: performance.now() + 5000 };
      });
      if (i) {
        ctx.fillStyle = "#b8ceff42";
        ctx.fillRect(x - 61, y + 8, 1, 50);
      }
      icon(ctx, running ? "stop" : source, x, y + 22, running ? "#ff9696" : i === 1 ? violet : cyan);
      label(ctx, title, x, y + 52, hot || active ? cyan : white, 13.5, "center");
    });
    rule(ctx, 66, 405, y + 77);
  }

  microphone(ctx, y) {
    const room = this.room;
    const mic = room.calls.get("mic");
    const track = mic.stream?.getAudioTracks()[0];
    const level = room.level;
    label(ctx, mic.ready ? "Mic" : "Joining…", 91, y, soft, 12);
    for (let i = 0; i < 12; i++) dot(ctx, 157 + 10 * i, y, 2.8, i < level * 12 ? cyan : "#446080");
    if (track) {
      const name = track.enabled ? "Mute" : "Unmute";
      this.button("mute", name, 316, y - 14, 86, 28, () => { track.enabled = !track.enabled; });
      label(ctx, name, 359, y, cyan, 13, "center");
    }
    if (!room.watching && (room.playbackBlocked || !room.sound)) {
      this.button("playback", "Enable sound", 277, y - 14, 33, 28, () => room.playback());
      icon(ctx, "sound", 293, y, cyan, .72);
    }
  }

  chat(ctx, top, bottom, time, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(78, top, 332, Math.max(0, bottom - top));
    ctx.clip();
    const lines = [];
    font(ctx, 14);
    for (const message of this.room.messages) {
      message.lines ??= linesFor(ctx, message, 266);
      for (const [i, text] of message.lines.entries()) {
        lines.push({ text, mark: message.mark, first: i === 0 });
      }
    }
    const size = bottom - top;
    const rows = Math.max(1, Math.floor((size + .1) / 28));
    this.scrollLimit = Math.max(0, lines.length - rows);
    place(this.log, 78, top, 332, size);
    this.log.style.touchAction = this.scrollLimit ? "none" : "auto";
    this.scroll = Math.min(this.scrollLimit, this.scroll);
    const start = this.scrollLimit - this.scroll;
    const shown = lines.slice(start, start + rows);
    const base = (top + bottom - (shown.length - 1) * 28) / 2;
    if (!lines.length) label(ctx, "Universal chat", 126, (top + bottom) / 2, soft, 14);
    shown.forEach(({ text, mark, first }, i) => {
      const y = base + i * 28;
      if (first || !i) marker(ctx, mark, Math.max(97, arc(h, y) + 16), y, 8.5, time);
      label(ctx, text, 130, y);
    });
    if (this.scrollLimit) {
      const thumb = Math.max(16, size * rows / lines.length);
      ctx.fillStyle = "#294767";
      ctx.fillRect(405, top, 3, size);
      ctx.fillStyle = cyan;
      ctx.fillRect(405, top + (size - thumb) * start / this.scrollLimit, 3, thumb);
    }
    ctx.restore();
  }

  composer(ctx, y, time) {
    const input = this.entry;
    place(input, 137, y, 213, 42);
    const focused = document.activeElement === input;
    const wash = ctx.createLinearGradient(112, y, 403, y + 40);
    wash.addColorStop(0, "#337dac00");
    wash.addColorStop(.27, focused ? "#327dab42" : "#337dac22");
    wash.addColorStop(1, focused ? "#478abe3b" : "#478abe19");
    ctx.fillStyle = wash;
    ctx.beginPath();
    ctx.roundRect(113, y, 292, 42, 16);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.rect(136, y, 216, 42);
    ctx.clip();
    font(ctx, 14);
    const x = 137 - input.scrollLeft;
    const cursor = x + ctx.measureText(input.value.slice(0, input.selectionStart)).width;
    if (focused && input.selectionStart !== input.selectionEnd) {
      ctx.fillStyle = "#518cef88";
      ctx.fillRect(cursor, y + 9, ctx.measureText(input.value.slice(input.selectionStart, input.selectionEnd)).width, 22);
    }
    label(ctx, input.value || input.placeholder, x, y + 20, input.value ? white : soft, 14, "left", 500, 8000);
    if (focused && Math.cos(time * 6) > -.35) {
      ctx.fillStyle = cyan;
      ctx.fillRect(cursor, y + 10, 1.5, 20);
    }
    ctx.restore();
    const underline = ctx.createLinearGradient(111, 0, 406, 0);
    underline.addColorStop(0, "#67edff00");
    underline.addColorStop(.22, focused ? white : cyan);
    underline.addColorStop(.89, cyan);
    underline.addColorStop(1, "#67edff00");
    rule(ctx, 111, 406, y + 41, underline);
    this.button("send", "Send to everyone", 355, y, 49, 42, () => this.send());
    icon(ctx, "send", 380, y + 21, cyan, .84);
    const range = this.transparency;
    range.setAttribute("aria-valuetext", range.value + "% transparent");
    place(range, 169, y + 60, 100, 26);
    const cy = y + 73;
    rule(ctx, 176, 262, cy, "#a9dcff7e");
    marker(ctx, 0, 176 + 86 * range.valueAsNumber / 60, cy, 7, time);
    label(ctx, range.value + "%", 280, cy, white, 13);
    label(ctx, this.room.latency == null ? "— ms" : this.room.latency + " ms", 404, cy, white, 13, "right");
  }
}
