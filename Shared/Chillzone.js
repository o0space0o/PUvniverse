import { Room } from "./Realtime.js";

const cyan = "#67edff";
const violet = "#cf9aff";
const white = "#f4f8ff";
const soft = "#adbed9";
const streamsPerPage = 8;
const streamRowHeight = 32;
const liveHeader = 194;
const liveGap = 9;
const bodyTop = 186;
const roomPages = ["Live","Grid","Audio","Share","Chat","Guest"];
const roomKeywords = [
  ["Watch streams","Live cameras","Screen shares","Shuffle streams"],
  ["Camera grid","Mixed layout","Crop","Fit video","Spread","Center grid","Watch grid","Pin stream","Remove a view","Tile size","Captions","Next camera page"],
  ["Audio","Listen to voices","Playback","Volume","Mute a person"],
  ["Share","Microphone","Camera broadcast","Share screen","Stop sharing"],
  ["Chat","Message spacing","Sender markers","Universal chat"],
  ["Guest name","Find an online guest","Hidden hint","Replace or clear hint"]
];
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
  eye: "M-12 0Q0 -16 12 0Q0 16 -12 0ZM-3.5 0A3.5 3.5 0 1 1 3.5 0A3.5 3.5 0 1 1 -3.5 0",
  eyeOff: "M-10 -10L10 10M-5 -6Q4 -11 12 0L9 3.5M5 6Q-4 11 -12 0L-9 -3.5M-3.5 -1A3.5 3.5 0 0 0 1 3.5",
  next: "M-3 -7L4 0L-3 7",
  previous: "M3 -7L-4 0L3 7",
  down: "M-7 -3L0 4L7 -3",
  up: "M-7 3L0 -4L7 3",
  shuffle: "M-10 -6h3c6 0 8 12 14 12h3M7 3l3 3-3 3M-10 6h3q2 0 4 -2M2 -4q2 -2 5 -2h3M7 -9l3 3-3 3",
  pin: "M-3 -9H3L2 -3L6 2H-6L-2 -3ZM0 2v7",
  expand: "M-10 2V10H-2M-10 10L-2 2M2 -10H10V-2M10 -10L2 -2",
  fullscreen: "M-10 -3V-9H-4M4 -9H10V-3M10 3V9H4M-4 9H-10V3",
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
  ctx.font = weight + " " + size + 'px Oxanium,"Segoe UI Variable Text","Segoe UI",sans-serif';
}

// Paint the contour in the same particle mask as the glyphs. Both passes
// must use the same canvas overload so long labels compress identically.
export function outlinedText(ctx, text, x, y, maxWidth, thickness = 2) {
  ctx.save();
  ctx.strokeStyle = "#000";
  ctx.lineWidth = thickness;
  ctx.lineJoin = ctx.lineCap = "round";
  if (maxWidth == null) {
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  } else {
    ctx.strokeText(text, x, y, maxWidth);
    ctx.fillText(text, x, y, maxWidth);
  }
  ctx.restore();
}

function label(ctx, text, x, y, color = white, size = 14, align = "left", weight = 500, width = 320) {
  font(ctx, size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  outlinedText(ctx, text, x, y, width, size >= 16 ? 2.4 : 2);
}

function surface(ctx, x, y, width, height, radius, fill, border, opacity = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * opacity;
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = alpha;
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function streamName(stream) {
  return (stream.source === "camera" ? "Camera" : "Screen share") + " · " + (stream.alias || stream.mark + 1);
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

// Keep the particle caret aligned with the real input, including a selection
// extended to the left. Never shrink the letters to fit a long value.
function editor(ctx, input, text, tip, x, y, width, size, color, time) {
  const active = document.activeElement===input;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x-1,y-14,width+3,28);
  ctx.clip();
  font(ctx,size);
  if(active) {
    const start=ctx.measureText(text.slice(0,input.selectionStart)).width;
    const end=input.selectionEnd===input.selectionStart ? start : ctx.measureText(text.slice(0,input.selectionEnd)).width;
    const caret=input.selectionDirection==="backward" ? start : end;
    x-=Math.max(0,caret-width,Math.min(caret,input.scrollLeft));
    if(start!==end) {
      ctx.fillStyle="#518cef88";
      ctx.fillRect(x+start,y-10,end-start,20);
    } else if(Math.cos(time*6)>-.35) {
      ctx.fillStyle=cyan;
      ctx.fillRect(x+caret,y-8,1.25,16);
    }
  }
  label(ctx,text || tip,x,y,text ? color : soft,size,"left",500,8000);
  ctx.restore();
}

export function arc(h, y) {
  const center = .45 * h;
  const side = y < center ? center : h - center;
  const t = (y - center) / side;
  // Hold the lower curve to the left until it clears the final row.
  return 9 + (y < center ? 128 : 165 * t) * t * t;
}

// The outer rim floats clear of the edge, including when the room is undocked.
function rim(h,y) {
  const t = 2*y/h-1;
  return 425 - 12*t*t - 24*t**8;
}

function liveLayout(streams, watching, availableBottom) {
  const count = streams.length - Number(!!watching);
  const top = liveHeader + 31 + liveGap + (watching ? 36 + liveGap : 0);
  const footer = count > 1 ? 36 : 0;
  // Only scroll within whole rows. Keep the pager steady on a partial last page.
  const rows = availableBottom == null ? (watching ? 5 : 6) :
    Math.max(2, Math.min(3, Math.floor((availableBottom-top-footer-liveGap)/streamRowHeight)));
  const height = Math.max(1, Math.min(count, rows)) * streamRowHeight;
  return {height, footer, bottom: top + height + footer + liveGap};
}

function highlight(ctx, x, y, w, h, keyboard, pressed, portal) {
  const inset = portal ? 2.5 : 1.25;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x+inset, y+inset, w-2*inset, h-2*inset, portal ? 11 : 7);
  ctx.fillStyle = pressed ? "#6eeaff29" : "#6eeaff12";
  ctx.fill();
  if (keyboard) {
    ctx.strokeStyle = "#67edff90";
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
  ctx.restore();
}

// Precompute a curved feather along the orbit, including both ends. Only the
// backdrop fades. Text and the stream remain at full coverage in the mask.
export function makeShade(h, width=434, depth=0) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = Math.ceil(h);
  const paint = layer.getContext("2d");
  const field = paint.createImageData(layer.width, layer.height);
  const ease = n => {
    const t = Math.min(1, Math.max(0, n));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < layer.height; y++) {
    const edge = depth ? 4 + arc(h,y)*depth/165 : arc(h, y);
    const right = width - (434-rim(h,y))*(depth ? .54 : 1);
    const fade = ease(y / (depth?28:65)) * ease((h - y) / (depth?27:86));
    for (let x = 0; x < layer.width; x++) {
      const index = (y * layer.width + x) * 4;
      const inner=depth ? ease((x-edge+5)/21) : ease((x-edge+38)/122)*ease(x/68);
      const amount=inner * (depth ? ease((right+4-x)/17) : ease((right+8-x)/34));
      field.data[index] = 2;
      field.data[index + 1] = 13 + 7 * (1 - amount);
      field.data[index + 2] = 32 + 11 * (1 - amount);
      field.data[index + 3] = 255 * amount * fade;
    }
  }
  paint.putImageData(field, 0, 0);
  return layer;
}

function backdrop(ctx, h, opacity, time, shade, smoke) {
  ctx.globalAlpha = opacity;
  ctx.drawImage(shade, 0, 0);
  smoke?.(ctx,0,0,shade.width,h,time,311);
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
        // The Worker broadcasts accepted messages with a unique connection
        // marker. An edit, even one restoring the same words, is a new draft.
        if (message.mark === this.room.mark && message.text === this.submitted &&
            this.entry.value.trim() === this.submitted) {
          this.submitted = null;
          this.entry.value = "";
          this.scroll = 0;
        }
        this.log.textContent = message.alias ? message.alias + " · " + message.text : message.text;
        if (this.scroll) this.scroll++;
      } else {
        this.notice = notice;
        this.until = performance.now() + 4000;
      }
    });
    this.page=-1;
    this.leaf=0;
    this.pins=new Map();
    this.layout=0;
    this.crop=false;
    this.spread=false;
    this.spreadPhase=0;
    this.scatter=[];
    this.positions=new Map();
    this.caption=true;
    this.marks=true;
    this.compact=false;
    this.chatRows=28;
    this.scroll = this.streamPage = 0;
    this.liveOpen = false;
    this.liveStreams = [];
    this.buttons = new Map();
    this.controls = document.createElement("div");
    this.controls.style.transformOrigin = "top left";
    this.controls.style.opacity = "0";
    this.controls.style.position = "absolute";
    host.append(this.controls);
    this.search=document.createElement("input");
    this.search.type="search";
    this.search.maxLength=26;
    this.search.autocomplete="off";
    this.search.style.font='500 12px Oxanium,"Segoe UI Variable Text","Segoe UI",sans-serif';
    this.search.style.textIndent="11px";
    this.search.setAttribute("aria-label","Search Chillzone");
    this.search.oninput=()=>{
      if (this.trip) { this.search.value=this.query; return; }
      if (this.confirm?.publish) this.confirm = null;
      this.leaf=0;
      this.updateSearch();
    };
    this.search.onkeydown=e=>{
      e.stopPropagation();
      if (this.trip || e.isComposing) return;
      if(e.key==="Escape") {
        this.search.value="";
        this.leaf=0;
        this.updateSearch();
        this.search.blur();
      }
      if(e.key==="Enter") {
        this.updateSearch();
        const hit=this.hits[this.leaf*5];
        if(hit) this.go(hit[1]);
      }
    };
    this.controls.append(this.search);
    this.ownHint = this.hintField("hint", "Your hidden hint");
    this.findHint = this.hintField("find", "Exact guest hint");
    this.findHint.oninput = () => { this.room.result = null; };
    this.liveControls = document.createElement("div");
    this.controls.append(this.liveControls);
    this.liveList = document.createElement("div");
    this.liveList.id = "chillzone-live-list";
    this.liveList.setAttribute("role", "region");
    this.liveList.setAttribute("aria-label", "Live streams");
    this.liveList.tabIndex = 0;
    Object.assign(this.liveList.style, {
      overflowY: "auto", overflowX: "hidden", scrollbarWidth: "none",
      touchAction: "pan-y",
    });
    this.liveContent = document.createElement("div");
    this.liveContent.style.position = "relative";
    this.liveList.append(this.liveContent);
    this.liveControls.append(this.liveList);

    this.liveScrollbar = document.createElement("input");
    this.liveScrollbar.type = "range";
    this.liveScrollbar.setAttribute("aria-label", "Scroll live streams");
    Object.assign(this.liveScrollbar.style, { writingMode: "vertical-lr", direction: "ltr", touchAction: "none" });
    this.liveScrollbar.addEventListener("input", () => { this.liveList.scrollTop = this.liveScrollbar.valueAsNumber; });
    this.liveControls.append(this.liveScrollbar);

    this.pinnedStream = document.createElement("div");
    this.pinnedStream.setAttribute("role", "status");
    this.pinnedStream.style.pointerEvents = "none";
    this.liveControls.prepend(this.pinnedStream);
    this.log = document.createElement("div");
    this.log.setAttribute("role", "log");
    this.controls.append(this.log);
    this.entry = document.createElement("input");
    this.entry.type = "text";
    this.entry.maxLength = 280;
    this.entry.autocomplete = "off";
    this.entry.placeholder = "Message everyone…";
    this.entry.setAttribute("aria-label", "Message everyone");
    this.entry.style.font = '14px Oxanium,"Segoe UI",sans-serif';
    this.entry.addEventListener("input", () => { this.submitted = null; });
    this.entry.addEventListener("keydown", event => {
      if (event.key === "Escape") this.entry.blur();
      if (event.key === "Enter" && !event.isComposing && !event.repeat) this.send();
      if (!["F11", "F12"].includes(event.key)) event.stopPropagation();
    });
    this.controls.append(this.entry);
    this.controls.addEventListener("wheel", event => {
      if (event.ctrlKey || !event.deltaY || this.liveList.contains(event.target)) return;
      if (this.liveOpen && !this.liveControls.hidden && event.target.closest("[data-live-control]")) {
        const list = this.liveList, before = list.scrollTop;
        list.scrollTop += event.deltaY * (event.deltaMode === 1 ? streamRowHeight : event.deltaMode === 2 ? list.clientHeight : 1);
        if (list.scrollTop !== before) event.preventDefault();
      } else if (!this.log.hidden && this.scrollLimit && this.log.contains(event.target)) {
        const next = Math.min(this.scrollLimit, Math.max(0, this.scroll - Math.sign(event.deltaY)));
        if (next !== this.scroll) event.preventDefault();
        this.scroll = next;
      }
    }, { passive: false });
    this.controls.addEventListener("keydown", event => {
      if (event.key === "Escape" && this.confirm?.publish) {
        event.preventDefault();
        event.stopPropagation();
        this.restoreShare = this.confirm.source;
        this.confirm = null;
        return;
      }
      if (event.target.dataset.control?.startsWith("pageSlot") && ["ArrowLeft","ArrowRight"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const next=event.key==="ArrowRight";
        const page=this.streamPages?this.streamPage:this.leaf;
        const index=this.pages>5?Number(next):(page+(next?1:-1)+this.pages)%this.pages;
        this.buttons.get("pageSlot"+index)?.click();
        return;
      }
      if (!this.liveOpen || !event.target.closest("#chillzone-live-list, [data-live-control]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        this.toggleLive();
        this.buttons.get("live").focus({ preventScroll: true });
        event.stopPropagation();
      } else if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", " "].includes(event.key)) {
        event.stopPropagation();
      }
    });
    this.liveScrollbar.dataset.liveControl = "";
    let lastY;
    this.log.addEventListener("touchstart", event => { lastY = event.touches[0].clientY; }, { passive: true });
    this.log.addEventListener("touchmove", event => {
      const y = event.touches[0].clientY;
      if (Math.abs(y - lastY) >= 20) {
        this.scroll = Math.max(0, this.scroll + Math.sign(y - lastY));
        lastY = y;
      }
    }, { passive: true });
  }

  hintField(type, title) {
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.style.font = '500 13px Oxanium,"Segoe UI Variable Text","Segoe UI",sans-serif';
    input.style.textIndent = "12px";
    input.maxLength = 48;
    input.hidden = true;
    input.setAttribute("aria-label", title);
    input.onkeydown = event => {
      if (event.key === "Escape") { input.value = ""; input.blur(); }
      if (event.key === "Enter" && !event.isComposing) this.submitHint(type, input);
      if (!["F11","F12"].includes(event.key)) event.stopPropagation();
    };
    this.controls.append(input);
    return input;
  }

  maskHints() {
    this.ownHint.type = this.findHint.type = "password";
  }

  submitHint(type, input) {
    this.maskHints();
    if (input.value.length < 6 || input.value.trim() !== input.value) {
      this.room.notify("Use 6–48 characters, no outer spaces");
      return;
    }
    if (this.room.guest(type, input.value)) input.value = "";
  }

  drawHint(ctx, input, y, tip, opacity, time) {
    const own = input === this.ownHint;
    const id = own ? "showOwnHint" : "showSearchHint";
    const visible = input.type === "text";
    const focus = document.activeElement === input;
    place(input, 96, y, 174, 35);
    surface(ctx, 96, y, 214, 35, 10, "#0b1c34", focus || visible ? cyan : "#91cfff54", opacity);
    const name = (visible ? "Hide " : "Show ") + (own ? "your hint" : "search hint");
    const hot = this.button(id, name, 275, y+1, 34, 33, event => {
      const { selectionStart, selectionEnd, selectionDirection } = input;
      input.type = input.type === "text" ? "password" : "text";
      if (event.detail) input.focus({ preventScroll: true });
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    });
    const eye = this.buttons.get(id);
    if (!eye.onblur) {
      // Keep Tab order and focus within the field while toggling visibility.
      input.after(eye);
      eye.onmousedown = e => { if (document.activeElement === input) e.preventDefault(); };
      input.onblur = e => { if (e.relatedTarget !== eye) input.type = "password"; };
      eye.onblur = e => { if (e.relatedTarget !== input) input.type = "password"; };
      eye.onkeydown = e => {
        if (e.key === "Escape") eye.blur();
        if (!["F11","F12"].includes(e.key)) e.stopPropagation();
      };
    }
    icon(ctx, visible ? "eyeOff" : "eye", 292, y+18, hot || visible ? cyan : soft, .76);

    // Clip the unscaled text and selection before the eye. Password glyph widths
    // vary between engines, so keep the moving end of the selection in view.
    const text = visible ? input.value : "•".repeat(input.value.length);
    editor(ctx,input,text,tip,108,y+18,160,13,white,time);
  }

  drawGuest(ctx, opacity, chip, note, time) {
    const room = this.room;
    label(ctx, room.alias || "Guest profile", 96, 213, cyan, 17, "left", 600);
    label(ctx, room.temporary ? "This session only" : "Automatic name", 404, 213, soft, 12, "right");
    note("Share your hint privately with friends.", 244);
    rule(ctx, 96, 404, 266, "#91cfff35");
    label(ctx, room.hasHint ? "Your hidden hint · set" : "Your hidden hint · optional", 96, 293, white, 14, "left", 600);
    if (room.hasHint) {
      const confirm = performance.now() < this.clearUntil;
      chip("clearHint",confirm ? "Confirm" : "Clear",320,277,84,()=>{
        if (confirm) {
          this.clearUntil = 0;
          this.ownHint.value = "";
          room.guest("clear");
        } else this.clearUntil = performance.now()+4000;
      },confirm,confirm ? "Confirm clearing hint" : "Clear hint");
    }
    this.drawHint(ctx,this.ownHint,319,room.hasHint ? "New hidden hint" : "Choose a unique hint",opacity,time);
    chip("saveHint",room.hasHint ? "Replace" : "Save",320,321,84,()=>this.submitHint("hint", this.ownHint),false,room.hasHint ? "Replace hint" : "Save hint");
    note(room.temporary ? "Enable site storage to save a hint." : "6–48 characters · case-sensitive",375);
    rule(ctx,96,404,399,"#91cfff35");
    label(ctx,"Find an online guest",96,427,white,14,"left",600);
    this.drawHint(ctx,this.findHint,447,"Enter their exact hint",opacity,time);
    chip("findGuest","Find",320,449,84,()=>this.submitHint("find", this.findHint),false,"Find guest");
    const result = room.result;
    if (!result) {
      note(result === "" ? "No online match" : "Only you see the result.",511);
      return;
    }
    label(ctx,result + (result === room.alias ? " · you" : " · online"),96,511,cyan,14,"left",600);
    const live = this.streams.filter(s=>s.key!==room.watching?.key);
    const index = live.findIndex(s=>s.alias===result);
    const voice = this.voices.findIndex(s=>s.alias===result);
    const hasVideo = index >= 0 || room.watching?.alias === result;
    // The lower edge of this row meets the left arc at x=125.
    if (hasVideo) {
      chip("foundVideo","Show in Live",142,539,voice >= 0 ? 127 : 262,()=>{
        this.setStreamPage(Math.max(0,Math.floor(index/streamsPerPage)));
        this.reveal = live[index]?.key;
        this.go(0);
      },false);
    }
    if (voice >= 0) chip("foundAudio","Show in Audio",hasVideo ? 277 : 142,539,hasVideo ? 127 : 262,()=>this.go(2,Math.floor(voice/4)),false);
  }

  send() {
    const text = this.entry.value.trim();
    if (!text) return;
    if (!this.room.id || !this.room.send({ type: "chat", text })) return this.room.notify("Waiting for room");
    this.submitted = text;
    this.entry.setSelectionRange(0, this.entry.value.length);
  }

  open() { this.room.open(); }

  close() {
    this.viewer?.close();
    this.entry.blur();
    this.maskHints();
    this.ownHint.value = this.findHint.value = "";
    this.clearUntil = 0;
    this.search.value="";
    this.page=-1;
    this.leaf=0;
    this.controls.inert=false;
    this.gridArea=null;
    this.portal=this.pagePortal=this.trip=this.gridTrip=this.gridPortal=this.order=this.drag=this.slide=null;
    this.pins.clear();
    this.positions.clear();
    this.mediaConsent=false;
    this.room.capacity(1);
    this.submitted = null;
    this.entry.value = this.log.textContent = "";
    this.room.close();
    this.scroll = this.streamPage = this.until = 0;
    this.liveOpen = false;
    this.liveStreams = [];
    this.liveSource = null;
    this.liveList.scrollTop = 0;
    this.confirm = null;
    this.restoreShare = null;
  }

  get streams() {
    if (this.liveSource !== this.room.live) {
      this.liveSource = this.room.live;
      this.voices = this.liveSource.filter(stream => stream.source === "mic");
      const rank = new Map(this.liveStreams.map((stream, index) => [stream.key, index]));
      this.liveStreams = this.liveSource.filter(stream => stream.source !== "mic")
        .sort((a, b) => (rank.get(a.key) ?? rank.size) - (rank.get(b.key) ?? rank.size));
    }
    return this.liveStreams;
  }

  toggleLive() {
    if(this.page===0) return this.go(-1);
    this.liveOpen = !this.liveOpen;
    if (!this.liveOpen) this.confirm = null;
  }

  setStreamPage(page) {
    this.streamPage = page;
    this.liveList.scrollTop = 0;
    this.confirm = null;
  }

  shuffleStreams(watching) {
    const streams = this.streams.filter(stream => stream.key !== watching?.key);
    for (let i = streams.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [streams[i], streams[j]] = [streams[j], streams[i]];
    }
    this.order=null;
    this.liveStreams = watching ? [watching, ...streams] : streams;
    this.setStreamPage(0);
  }

  button(id, name, x, y, w, h, action, parent = this.controls, selected = false) {
    const portal = id.startsWith("portal");
    let element = this.buttons.get(id);
    if (!element) {
      element = document.createElement("button");
      element.type = "button";
      element.style.cursor = "pointer";
      element.dataset.control = id;
      if (id.startsWith("expand")) element.style.zIndex="1";
      if (parent === this.liveControls) element.dataset.liveControl = "";
      // Creation order depends on which pages were visited first. Place controls
      // in reading order once so Tab never jumps from the editor to the portals.
      if (parent === this.controls) {
        let before = this.log;
        if (id==="soundAll") before = this.controls.querySelector("[data-control=portal0]") ?? this.search;
        else if (portal) before = this.search;
        else if (id.startsWith("page") || id === "clearHint") before = this.ownHint;
        else if (id === "saveHint") before = this.findHint;
        else if (id === "stop" || id === "sound") before = this.buttons.get("mic") ?? this.log;
        else if (id === "send") before = this.entry.nextSibling;
        else if (id.startsWith("grid")) before = null;
        else if (id.startsWith("slot")) before = this.buttons.get("gridPrevious") ?? null;
        parent.insertBefore(element, before);
      } else parent.append(element);
      this.buttons.set(id, element);
    }
    if (element.hidden) element.hidden = false;
    this.used.add(id);
    if (element.ariaLabel !== name) element.setAttribute("aria-label", name);
    if ((id.startsWith("expand") || id==="fullscreen" || id==="stop" || id==="sound") && element.title!==name)
      element.title=name;
    if (id==="soundAll" && element.title!==name+" (M)") element.title=name+" (M)";
    place(element, x, y, w, h);
    element.onclick = action;
    const keyboard = element.matches(":focus-visible");
    const hovered = keyboard || element.matches(":hover");
    if (hovered || selected) highlight(this.ctx,x,y,w,h,keyboard,element.matches(":active"),portal || id.startsWith("grid") || id.startsWith("pageSlot"));
    return hovered;
  }


  // Lessons run on a separate, offline room. Leave the live call and its grid untouched.
  showLesson(page,animate=true) {
    if(this.room.active || this.room.socket || !Number.isInteger(page) || page< -1 || page>=roomPages.length) return;
    this.room.status="Guide · offline";
    if(animate && this.trip?.page===page) return;
    this.trip=this.gridTrip=null;
    if(animate) {
      // A quick Back or Next starts from the page actually visible at the swap.
      if(this.page===page) return;
      this.go(page);
      this.trip.lesson=true;
      return;
    }
    // Recording and reduced motion start with a complete page on the first frame.
    this.page=page;
    this.liveOpen=page===0;
    this.leaf=0;
    this.search.value="";
    this.room.capacity(page===1?8:1);
    this.spread=false;
    this.shift=null;
    this.spreadPhase=0;
    this.positions.clear();
  }

  go(page,leaf=0) {
    if(this.trip || this.gridTrip) return;
    if (this.page === 5) this.maskHints();
    const slot=page<0 ? Math.max(this.page,0) : page;
    const active = document.activeElement;
    const focus = this.controls.contains(active) && active.matches(":focus-visible") ? "portal"+slot : null;
    this.trip={page,slot,leaf,focus,start:this.demoTime ?? performance.now(),reverse:page<0 || (page===this.page && leaf<this.leaf)};
  }

  updateSearch() {
    if (this.query===this.search.value) return;
    this.query=this.search.value;
    const q=this.query.toLowerCase().trim();
    this.hits=q ? roomKeywords.flatMap((list,i)=>list.filter(s=>s.toLowerCase().includes(q)).map(s=>[s,i])) : [];
  }

  settingsHeight(streams, watching) {
    this.updateSearch();
    const views=this.room.selected.length;
    this.streamPages=this.pagePortals && this.liveOpen && !this.search.value && this.page<=0;
    this.pages=Math.max(1,Math.ceil(this.streamPages?(streams.length-Number(!!watching))/streamsPerPage:
      this.search.value?this.hits.length/5:this.page===2?this.voices.length/4:this.page===1?views/4:1));
    if (this.streamPages) {
      if (this.streamPage >= this.pages) this.setStreamPage(this.pages-1);
    } else this.leaf=Math.max(0,Math.min(this.pages-1,this.leaf));
    // Measure the largest page, including its bottom feather. Paging between
    // full and partial lists does not move the header or change the scale.
    if (this.search.value) return 318 + 41 * Math.max(0, Math.min(this.hits.length,5)-1);
    switch (this.page) {
      case 0:
        this.livePanel=liveLayout(streams,watching);
        return this.livePanel.bottom + 160;
      case 1: return views ? 507 + 41 * (Math.min(views,4)-1) : 566;
      case 2: return this.voices.length ? 420 + 60 * (Math.min(this.voices.length,4)-1) : 396;
      case 3: return this.room.calls.has("mic") ? 576 : 534;
      case 4: return 514;
      case 5: return 626;
      default: return 0;
    }
  }

  directory(ctx,h,opacity,time,t,trip) {
    const pages=roomPages, count=this.pages;
    const x=96,stride=308/pages.length;
    let hot=0;
    for(const [i,page] of pages.entries()) {
      const current=this.page===i;
      const name=current?"Return":page;
      if(this.button("portal"+i,name,x+stride*i,81,stride,62,()=>this.go(current?-1:i),this.controls,current)) hot=i+1;
      label(ctx,name,x+stride*(i+.5),132,current||hot===i+1?cyan:white,12,"center",600);
    }
    const choices=this.pagePortals && count>1 ? (count>5?2:count) : 0;
    const step=count>5?90:36, start=404-choices*step;
    const width=choices?start-x-8:count>1?196:308;
    place(this.search,x,150,width,31);
    const active=this.search===document.activeElement;
    surface(ctx,x,150,width,31,9,"#101a32",active?cyan:"#ffffff38",opacity);
    const hint="Search · "+(pages[this.page]??"Chillzone");
    editor(ctx,this.search,this.search.value,active?"":hint,x+11,166,width-22,12,active?cyan:soft,time);
    if(count>1 && !choices) {
      this.chip(ctx,"pageBack","‹",300,150,30,()=>this.goPage(-1,count),false,opacity,"Previous page");
      label(ctx,(this.leaf+1)+" / "+count,352,166,soft,12,"center");
      this.chip(ctx,"pageNext","›",374,150,30,()=>this.goPage(1,count),false,opacity,"Next page");
    }
    const m=ctx.getTransform(), scale=m.a;
    const slot=trip?.slot??0;
    this.portal={row:[m.e+x*scale,m.f+102*scale,-stride*scale,t<1 && !trip?.paging?slot+1:hot],
      x:m.e,y:m.f+bodyTop*scale,width:434*scale,height:(h-bodyTop)*scale,
      xEnd:m.e+(x+stride*(slot+.5))*scale,yEnd:m.f+102*scale,
      progress:t<.5?2*t:2*t-2,zone:trip?.reverse?-2:2};
    this.pagePortal = null;
    if (choices) this.pageChoices(ctx,start,step,choices,t,trip,h);
    else if (trip?.paging) {
      // The room can shrink to a single page during an animation.
      this.portal.progress=0;
      if (trip.focus) trip.focus=this.streamPages?"live":"portal"+Math.max(0,this.page);
    }
    const focus=document.activeElement?.dataset.control;
    if (this.streamPages && focus?.startsWith("pageSlot") && !this.used.has(focus)) {
      const slot=count>5?1:this.streamPage;
      this.buttons.get(choices?"pageSlot"+slot:"live")?.focus({preventScroll:true});
    }
  }

  pageChoices(ctx,x,stride,count,t,trip,h) {
    const live = this.streamPages;
    const current = live ? this.streamPage : this.leaf;
    const section = this.search.value ? "Search" : live ? "Live" : roomPages[this.page];
    const moving = trip?.paging && t<1;
    const long = this.pages>5;
    const inset = long ? 15 : 0;
    if (long) label(ctx,(current+1)+" / "+this.pages,x+stride,166,soft,11,"center",600,29);
    let hot = long ? 0 : current+1;
    for (let i=0; i<count; i++) {
      const id="pageSlot"+i, left=x+i*stride;
      const page=long?(current+(i?1:-1)+this.pages)%this.pages:i;
      const selected=!long && i===current;
      const title=long?(i?"Next":"Previous"):String(page+1);
      const name=long?title+" "+section.toLowerCase()+" page":section+" page "+(page+1)+" of "+this.pages;
      const over=this.button(id,name,left+inset,144,stride-2*inset,44,()=>{
        if (selected || this.trip || this.gridTrip) return;
        const focus=document.activeElement?.matches(":focus-visible") ? id : null;
        this.trip={paging:true,live,leaf:page,focus,start:this.demoTime ?? performance.now(),reverse:long?!i:page<current};
      },this.controls,selected);
      const button=this.buttons.get(id);
      const state=selected?"page":"false";
      if (button.ariaCurrent!==state) button.setAttribute("aria-current",state);
      if (over) hot=i+1;
      label(ctx,title,left+stride/2,179,over || selected ? cyan : white,11,"center",600);
    }
    const m=ctx.getTransform();
    const target=long ? Number(!trip?.reverse) : moving ? Math.min(trip.leaf,count-1) : current;
    this.pagePortal={row:[m.e+x*m.a,m.f+158*m.d,stride*m.a,moving?target+1:hot],count};
    if (trip?.paging) {
      this.portal.xEnd=m.e+(x+stride*(target+.5))*m.a;
      this.portal.yEnd=m.f+158*m.d;
      if (trip.focus) trip.focus="pageSlot"+target;
      if (!live) {
        const y=this.search.value?194:this.page===2?276:382;
        this.pageArea(ctx,92,y,316,h-y-84);
      }
    }
  }

  pageArea(ctx,x,y,width,height) {
    const m=ctx.getTransform();
    Object.assign(this.portal,{x:m.e+x*m.a,y:m.f+y*m.d,width:width*m.a,height:height*m.d});
  }

  goPage(step,count) {
    const next=(this.leaf+step+count)%count;
    if(this.search.value) this.leaf=next;
    else this.go(this.page,next);
  }

  chip(ctx,id,title,x,y,w,click,selected,opacity,description=title) {
    surface(ctx,x,y,w,31,9,selected?"#224569":"#162642",selected?"#7edcff88":"#b3dcff36",opacity);
    const hot=this.button(id,description,x,y,w,31,click);
    if(["crop","captions","spread"].includes(id)) this.buttons.get(id).setAttribute("aria-pressed",selected);
    label(ctx,title,x+w/2,y+16,hot||selected?cyan:white,12,"center",600,w-10);
  }

  drawSettings(ctx,h,time,opacity) {
    const room=this.room;
    const chip=(...args)=>this.chip(ctx,...args.slice(0,7),opacity,args[7]);
    const note=(text,y)=>label(ctx,text,96,y,soft,13,"left",500,308);
    const strip=(key,titles,y,choose,selected)=>{
      const w=316/titles.length;
      titles.forEach((s,i)=>chip(key+i,s,96+i*w,y,w-8,()=>choose(i),i===selected));
    };
    if(this.search.value) {
      if(!this.hits.length) note("No matching controls",220);
      this.hits.slice(this.leaf*5,this.leaf*5+5).forEach(([s,page],i)=>
        chip("hit"+i,s,96,198+41*i,308,()=>this.go(page),false));
    } else if(this.page===0) {
      const y=this.drawLive(ctx,this.streams,room.watching,null,time,opacity);
      note(room.limit===1?"One view · choose Grid to watch more":room.watched.length+" / "+room.limit+" views · manage in Grid",y+17);
      chip("manage","Camera grid",96,y+39,150,()=>this.go(1),false);
      chip("voices","Audio",254,y+39,150,()=>this.go(2),false);
    } else if(this.page===1) {
      const active=room.limit>1;
      const ask=this.confirm?.source==="grid0";
      note(active?this.pageText:"Grid layout",207);
      strip("layout",["8 equal","4 + 6","12 small"],225,i=>this.setLayout(i),this.layout);
      const col=316/3;
      chip("crop","Crop",96,266,col-8,()=>this.crop=!this.crop,this.crop);
      chip("captions","Captions",96+col,266,col-8,()=>this.caption=!this.caption,this.caption);
      chip("spread","Spread",96+2*col,266,col-8,()=>this.setSpread(!this.spread),this.spread);
      chip("browse",ask?"Confirm grid":"Watch grid",96,307,150,()=>this.turnGrid(0),false);
      chip("stopGrid",active?"Stop grid":"Choose streams",254,307,150,()=>{
        if(active) {
          this.pins.clear();this.order=null;
          room.watch(null);
          room.capacity(1);
        } else this.go(0);
      },false);
      if(!room.watched.length) {
        note(["Eight equal views fit the available space","Four normal views with six smaller ones","Three rows of four small views"][this.layout],376);
        note(this.crop?"Edges are cropped to fill each tile.":"Each view shows the whole frame.",400);
        note("Spread scatters the tiles. Tap again to center.",446);
        if(this.hasGridPages) note("Previous and Next loop through the room.",469);
      } else {
        note("Drag to swap · click a tile to pin it",366);
        room.watched.slice(this.leaf*4,this.leaf*4+4).forEach((stream,i)=>{
          const y=386+i*41;
          const pinned=this.pins.has(stream.key);
          chip("pin"+i,(pinned?"Unpin · ":"Pin · ")+streamName(stream),96,y,221,()=>this.togglePin(stream.key),pinned);
          chip("remove"+i,"Remove",325,y,79,()=>{this.order=null;room.watch(stream.key);},false,"Remove "+streamName(stream));
        });
      }
    } else if(this.page===2) {
      if (room.listening.size) chip("soundAll",room.audioAction,96,200,308,()=>room.playback(),!room.sound);
      else note("All guests start muted",219);
      note("Select a guest to mute or unmute their voice",254);
      if(!this.voices.length) note("No one is sharing audio",305);
      this.voices.slice(this.leaf*4,this.leaf*4+4).forEach((entry,i)=>{
        const y=280+i*60;
        const name=entry.alias || "Voice · "+(entry.mark+1);
        const listening=room.audible(entry);
        const volume=room.volume(entry.id);
        const confirming=this.confirm?.source===entry.key;
        const toggle=()=>{
          if(listening || this.mediaConsent || confirming) {
            this.mediaConsent=true;this.confirm=null;room.listen(entry);
          } else this.confirm={source:entry.key,until:performance.now()+5000};
        };
        marker(ctx,entry.mark,111,y+15,8,time);
        chip("listen"+i,confirming?"Confirm":name,130,y,111,toggle,listening,confirming?"Confirm listening":(listening?"Mute ":"Unmute ")+name);
        chip("quieter"+i,"−",250,y,39,()=>room.setVolume(entry.id,volume-.1),false,"Quieter · "+name);
        label(ctx,Math.round(volume*100)+"%",326,y+16,white,12,"center");
        chip("louder"+i,"+",365,y,39,()=>room.setVolume(entry.id,volume+.1),false,"Louder · "+name);
        label(ctx,listening?"Listening":"Muted",130,y+43,listening?cyan:soft,11);
      });
    } else if(this.page===3) {
      this.actions(ctx,204,96,opacity);
      const top=room.calls.has("mic")?352:310;
      if(room.calls.has("mic")) this.microphone(ctx,311);
      note("Direct peer connections · no media relay",top);
      note("Anyone in the public room can watch a live share.",top+24);
      note("Voice, camera and screen sharing start only",top+64);
      note("after you choose them and confirm.",top+88);
      note("Leaving Chillzone ends the connections.",top+128);
    } else if (this.page===5) {
      this.drawGuest(ctx,opacity,chip,note,time);
    } else {
      note("Message spacing",213);
      strip("rhythm",["Compact","Regular","Relaxed"],233,i=>this.chatRows=[24,28,34][i],[24,28,34].indexOf(this.chatRows));
      chip("marks","Sender markers",96,274,308,()=>this.marks=!this.marks,this.marks);
      note("Your guest name appears in public chat.",342);
      note("Return to chat without leaving your calls.",366);
      chip("returnChat","Back to chat",96,395,308,()=>this.go(-1),false);
    }
  }


  setSpread(on) {
    if(this.spread===on) return;
    if(on) this.scatter=Array.from({length:12},()=>[Math.random(),Math.random()]);
    this.spread=on;
    this.shift={start:this.demoTime ?? performance.now(),from:this.spreadPhase};
  }

  setLayout(index) {
    this.layout=index;
    this.leaf=0;
    this.order=null;
    const limit=[8,10,12][index];
    if(this.pins.size>limit) {
      this.layout=[8,10,12].indexOf(this.room.limit);
      return this.room.notify("Unpin extra views first");
    }
    // A pin outside a smaller layout moves to the nearest available slot.
    const taken=new Set(this.pins.values());
    for(const [key,slot] of this.pins) if(slot>=limit) {
      let i=limit-1;
      while(taken.has(i)) --i;
      taken.add(i);
      this.pins.set(key,i);
    }
    this.room.selected=this.slots([...this.pins.keys(),...this.room.selected.filter(k=>!this.pins.has(k))]).slice(0,limit).filter(Boolean);
    this.room.capacity(limit);
    if(this.room.selected.length && this.mediaConsent && this.room.selected.length<limit) this.turnGrid(0);
  }

  slots(keys=this.room.selected) {
    const slots=Array(this.room.limit).fill(null), free=[];
    for(const key of keys) {
      const i=this.pins.get(key);
      if(i<slots.length && !slots[i]) slots[i]=key;
      else free.push(key);
    }
    for(let i=0;i<slots.length && free.length;i++) if(!slots[i]) slots[i]=free.shift();
    return slots;
  }

  togglePin(key) {
    const index=this.slots().indexOf(key);
    if(index<0) return;
    if(this.pins.has(key)) this.pins.delete(key);
    else this.pins.set(key,index);
    this.pulse={key,start:performance.now()};
    this.order=null;
  }

  swapTiles(from,to) {
    const slots=this.slots(), a=slots.indexOf(from), b=slots.indexOf(to);
    if(a<0 || b<0 || a===b) return;
    [slots[a],slots[b]]=[to,from];
    if(this.pins.has(from)) this.pins.set(from,b);
    if(this.pins.has(to)) this.pins.set(to,a);
    const order=this.gridPages().ordered;
    const i=order.indexOf(from), j=order.indexOf(to);
    if(i>=0 && j>=0) [order[i],order[j]]=[order[j],order[i]];
    this.order=order;
    this.room.selected=slots.filter(Boolean);
    this.slide={a,b,start:performance.now()};
  }

  tileInput(ctx,key,i,rect) {
    const {x,y,w,h}=rect;
    const scale=this.gridScale, id="slot"+i;
    ctx.save();
    ctx.translate(this.gridLeft,0);
    ctx.scale(scale,scale);
    const hot=this.button(id,(this.pins.has(key)?"Unpin":"Pin")+" view "+(i+1),
      (x-this.gridLeft)/scale,y/scale,w/scale,h/scale,e=>{if(!e.detail) this.togglePin(key);});
    ctx.restore();
    const button=this.buttons.get(id);
    button.style.touchAction="none";
    button.style.cursor=this.drag?"grabbing":"grab";
    button.onpointerdown=e=>{
      if(!e.isPrimary || e.button!==0) return;
      button.setPointerCapture(e.pointerId);
      this.drag={key,id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    button.onpointermove=e=>{
      const d=this.drag;
      if(!d || d.id!==e.pointerId) return;
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>5) d.moved=true;
      if(!d.moved) return;
      d.to=this.slots().find((k,n)=>{
        if(!k) return false;
        const r=this.buttons.get("slot"+n)?.getBoundingClientRect();
        return r && e.clientX>=r.left && e.clientX<r.right && e.clientY>=r.top && e.clientY<r.bottom;
      });
    };
    button.onpointerup=e=>{
      const d=this.drag;
      if(!d || d.id!==e.pointerId) return;
      this.drag=null;
      if(d.moved) this.swapTiles(d.key,d.to);
      else this.togglePin(d.key);
    };
    button.onpointercancel=button.onlostpointercapture=()=>{this.drag=null;};
    return hot;
  }

  // Page keys persist through roster reorderings. Only the displayed slice is subscribed.
  gridPages() {
    const room=this.room;
    for(const [key,i] of this.pins) if(!room.selected.includes(key)||i>=room.limit) this.pins.delete(key);
    const width=room.limit-this.pins.size;
    const available=new Set(this.streams.map(s=>s.key).filter(key=>!this.pins.has(key)));
    const ordered=[];
    for(const key of this.order??room.selected) if(available.delete(key)) ordered.push(key);
    ordered.push(...available);
    const pages=width?Math.max(1,Math.ceil(ordered.length/width)):1;
    const anchor=room.selected.find(key=>!this.pins.has(key));
    const page=width?Math.max(0,Math.floor(ordered.indexOf(anchor)/width)):0;
    return {ordered,width,pages,page};
  }

  turnGrid(direction) {
    if(this.gridTrip || this.trip || this.drag) return;
    if(this.room.limit===1) this.room.capacity([8,10,12][this.layout]);
    const {ordered,width,pages,page}=this.gridPages();
    if(direction && pages<2) return;
    if(!width) return this.room.notify("Unpin a view to browse");
    if(!ordered.length) return this.go(0);
    if(!this.mediaConsent && this.confirm?.source!=="grid"+direction) {
      this.confirm={source:"grid"+direction,until:performance.now()+5000};
      return;
    }
    const next=this.room.selected.length?(page+direction+pages)%pages:direction<0?pages-1:0;
    const keys=this.slots([...this.pins.keys(),...ordered.slice(width*next,width*(next+1))]).filter(Boolean);
    this.confirm=null;
    this.mediaConsent=true;
    if(keys.join()===this.room.selected.join()) {this.room.notify("All live views fit on this page");return;}
    this.order=ordered;
    const active = document.activeElement;
    const focus = active?.matches(":focus-visible") && this.controls.contains(active) ? active.dataset.control : null;
    this.gridTrip={direction,start:performance.now(),keys,focus};
  }

  gridPager(ctx,x,y,w,h,opacity,scale) {
    const m=ctx.getTransform(), t=this.gridProgress, trip=this.gridTrip;
    const stride=Math.min(86,(w-4)/2), mid=x+w/2, cy=y+h+26;
    const slot=trip && (trip.direction>0)===(t<.5)?1:0;
    let hot=0;
    surface(ctx,mid-stride,cy-21,stride*2,62,15,"#071021","#afdfff52",opacity);
    for(const [i,name] of ["Previous","Next"].entries()) {
      const dir=i*2-1;
      const ask=this.confirm?.source==="grid"+dir;
      const text=ask?"Confirm":name;
      const u=mid+(i-1)*stride;
      ctx.save();
      ctx.translate(this.gridLeft,0);
      ctx.scale(scale,scale);
      if(this.button("grid"+name,ask?"Confirm watching grid":name+" camera page",
        (u-this.gridLeft)/scale,(cy-21)/scale,stride/scale,62/scale,()=>this.turnGrid(dir))) hot=i+1;
      ctx.restore();
      label(ctx,text,u+stride/2,cy+27,hot===i+1?cyan:white,12,"center",600,stride-6);
    }
    this.gridPortal={fixed:[],row:[m.e+(mid-stride)*m.a,m.f+cy*m.d,stride*m.a,trip?slot+1:hot],
      x:m.e+(x-1)*m.a,y:m.f+(y-1)*m.d,width:(w+2)*m.a,height:(h+2)*m.d,
      xEnd:m.e+(mid+(slot-.5)*stride)*m.a,yEnd:m.f+cy*m.d,
      progress:trip?(t<.5?2*t:2*t-2):0,zone:trip?.direction<0?-2:2};
  }

  get gridVisible() {
    return this.room.limit>1 && !!(this.page===1 || this.room.selected.length || this.gridTrip);
  }

  drawGrid(ctx,left,height,opacity,options) {
    const room=this.room, watched=room.watched;
    const free=options.gridWidth??left;
    const usable=Math.min(options.gridHeight??height,height);
    if(free<170 || usable<194) return;
    const {pages,page,ordered}=this.gridPages();
    this.hasGridPages=pages>1;
    this.pageText=this.hasGridPages ? "Camera page "+(page+1)+" / "+pages :
      ordered.length||this.pins.size ? "Camera grid" : "No streams yet · open Live";
    const pager=this.hasGridPages ? 70 : 0;
    // Keep every page's two portals rooted in the same place, including the last partial page.
    const now=this.demoTime ?? performance.now();
    const progress=(event,ms)=>!event || !this.animate?1:Math.min(1,(now-event.start)*this.speed/ms);
    const easing=t=>t*t*(3-2*t);
    const enter=easing(progress(this.shift,520));
    const spread=this.spreadPhase=enter*Number(this.spread)+(1-enter)*(this.shift?.from??0);
    const gap=9, baseWidth=Math.min(free-2*gap,room.limit===8?832:936);
    const width=baseWidth+Math.min(240,free-2*gap-baseWidth)*spread;
    const origin=left-free+(free-width)/2;
    const mixed=room.limit===10;
    const columns=baseWidth<410 && usable>320 && room.limit===8?2:4;
    const rows=mixed?3:room.limit/columns;
    const labelH=this.caption || !watched.length ? 23:9;
    const maxH=(usable-pager-10-gap*rows)/rows;
    const normalW=(width+gap)/columns-gap;
    const smallW=(width+gap)*.2-gap;
    const tight=Math.min(maxH, (mixed?smallW:normalW)*9/16+labelH);
    const rowH=tight+spread*Math.min(64,maxH-tight);
    const blockH=rows*(rowH+gap)-gap;
    const top=(options.gridY??0)+Math.max(gap,(usable-blockH-pager)/2);
    this.gridArea={x:origin-3,y:top-3,width:width+6,height:blockH+pager+6};
    if(this.hasGridPages) this.gridPager(ctx,origin,top,width,blockH,opacity,this.gridScale);
    const slots=this.slots(), bounds=(i,video)=>{
      const large=mixed && i<4;
      const col=mixed?i%2:i%columns;
      const row=mixed?(large?Math.floor(i/2):Math.floor((i-4)/2)):Math.floor(i/columns);
      let w=mixed?(smallW+gap)*(large?1.5:1)-gap:normalW;
      let x=origin+(mixed && !large?3*(smallW+gap):0)+col*(w+gap);
      let y=top+row*(rowH+gap)*(large?1.5:1);
      let h=large?1.5*(rowH+gap)-gap:rowH;
      if(spread>0) {
        const [u,v]=this.scatter[i];
        // Move only within the assigned cell so wide and portrait frames cannot intersect.
        const dx=spread*Math.min(.18*w,Math.max(0,w-55));
        const baseH=large?1.5*(tight+gap)-gap:tight;
        const dy=Math.min(Math.max(0,h-61),Math.max(0,h-baseH)+spread*.09*baseH);
        x+=u*dx; y+=v*dy; w-=dx; h-=dy;
      }
      if(this.crop || !video?.videoWidth || !video.videoHeight) return {x,y,w,h};
      // The slot only anchors the feed. Its actual aspect determines the glass,
      // clip, hit area and pin mask, even after a camera rotates mid-stream.
      const fit=Math.min((w-8)/video.videoWidth,(h-labelH)/video.videoHeight);
      const frameW=video.videoWidth*fit+8,frameH=video.videoHeight*fit+labelH;
      return {x:x+(w-frameW)/2,y:y+(h-frameH)/2,w:frameW,h:frameH};
    };
    const t=progress(this.slide,320), travel=easing(t);
    const previous=this.positions;
    this.positions=new Map();
    const pulse=progress(this.pulse,550);
    if(pulse===1) this.pulse=null;
    for(let i=0;i<room.limit;i++) {
      const key=slots[i],item=watched.find(s=>s.key===key), player=item && room.player(key);
      const rect=bounds(i,player);
      if(!item && watched.length) continue;
      const token=key??i;
      const before=previous.get(token);
      const shape=[room.limit,this.crop,this.caption,player?.videoWidth,player?.videoHeight].join();
      const change=before && before.shape!==shape?{start:now,rect:before.rect}:before?.change;
      const amount=easing(progress(change,360));
      if(amount<1 && !this.gridTrip && !this.slide)
        for(const k of ["x","y","w","h"]) rect[k]=change.rect[k]+(rect[k]-change.rect[k])*amount;
      this.positions.set(token,{rect,shape,change:amount<1?change:null});
      const pinned=this.pins.has(key);
      if(this.slide && (i===this.slide.a || i===this.slide.b)) {
        const prev=bounds(i===this.slide.a?this.slide.b:this.slide.a,player);
        for(const k of ["x","y","w","h"]) rect[k]=prev[k]+(rect[k]-prev[k])*travel;
        rect.y+=Math.sin(t*Math.PI)*(i===this.slide.b?-5:5);
      }
      const hot=item && this.tileInput(ctx,key,i,rect);
      const {x,y,w:width,h}=rect;
      const tileH=h-labelH, caption=this.caption || !watched.length;
      const target=key && (this.drag?.to===key || this.drag?.key===key);
      if(pinned && this.gridTrip && this.gridPortal) {
        const m=ctx.getTransform();
        this.gridPortal.fixed.push([m.e+(x-1)*m.a,m.f+(y-1)*m.d,m.e+(x+width+1)*m.a,m.f+(y+h+1)*m.d]);
      }
      surface(ctx,x,y,width,h,12,"#071021",target||pinned?cyan:hot?white:"#afdfff52",opacity);
      const ready=player?.readyState>=2 && player.videoWidth && player.videoHeight;
      if(ready) {
        const fit=(this.crop?Math.max:Math.min)((width-8)/player.videoWidth,tileH/player.videoHeight);
        const dw=player.videoWidth*fit,dh=player.videoHeight*fit;
        const w=Math.min(width-8,dw),h=Math.min(tileH,dh);
        const u=x+(width-w)/2,v=y+4+(tileH-h)/2;
        ctx.save();
        ctx.beginPath();ctx.roundRect(u,v,w,h,7);ctx.clip();
        ctx.drawImage(player,u+(w-dw)/2,v+(h-dh)/2,dw,dh);
        ctx.restore();
        const m=ctx.getTransform();
        this.tiles.push([m.e+u*m.a,m.f+v*m.d,m.e+(u+w)*m.a,m.f+(v+h)*m.d]);
        if (this.viewer) {
          const size=Math.min(28,width-4,tileH-4);
          const u=x+width-size-2,v=y+2;
          ctx.save();
          ctx.translate(this.gridLeft,0);
          ctx.scale(this.gridScale,this.gridScale);
          const over=this.button("expand"+i,"Expand "+streamName(item),
            (u-this.gridLeft)/this.gridScale,v/this.gridScale,size/this.gridScale,size/this.gridScale,
            ()=>this.viewer.open(key,false));
          ctx.restore();
          dot(ctx,u+size/2,v+size/2,size*.46,"#04102bec");
          icon(ctx,"expand",u+size/2,v+size/2,over?cyan:white,size/46);
        }
      } else {
        icon(ctx,item?item.source:"camera",x+width/2,y+4+tileH/2,item?cyan:soft,Math.min(.8,tileH/38));
      }
      if(item && (pinned || target || hot || this.pulse?.key===key)) {
        const a=this.pulse?.key===key?Math.sin(pulse*Math.PI):0;
        dot(ctx,x+13,y+13,7+2*a,"#06152bec");
        dot(ctx,x+13,y+13,pinned?3.5:2,pinned?cyan:white);
        if(a>0) for(let j=0;j<20;j++) {
          const angle=j*Math.PI/10+pulse*3;
          dot(ctx,x+13+Math.cos(angle)*(5+7*a),y+13+Math.sin(angle)*(5+7*a),.9*a,cyan);
        }
      }
      if(caption) {
        const name=!item?"View "+(i+1):!ready?"Connecting…":width<78?(item.alias?.slice(6)||"#"+(item.mark+1)):
          width<151?(item.alias||"#"+(item.mark+1)):streamName(item);
        label(ctx,name,x+width/2,y+tileH+13,item?white:soft,11,"center",500,width-7);
      }
    }
  }

  // Commit a portal swap before either host positions the deck or crops its mask.
  advance(time, options) {
    this.speed=options.speed??1;
    this.pagePortals=!!options.pagePortals;
    this.animate=!!this.speed && (options.animate ?? !!time);
    let progress=1;
    const trip=this.trip;
    if(trip) {
      const now=this.demoTime ?? performance.now();
      const step=Math.max(0,now-(trip.last ?? trip.start))*this.speed/700;
      trip.last=now;
      // Land at the throat once even after a slow frame. Recorded lessons
      // follow their own fixed clock and reduced motion skips both halves.
      progress=!this.animate ? 1 : this.demoTime!=null ?
        Math.min(1,Math.max(0,now-trip.start)*this.speed/700) :
        Math.min(trip.swapped?1:.5,(trip.progress??0)+Math.min(1/12,step));
      trip.progress=progress;
      if(progress>=.5 && !trip.swapped) {
        if (trip.paging) {
          if (trip.live) this.setStreamPage(trip.leaf);
          else this.leaf=trip.leaf;
        } else {
          // Keep the search results in the outgoing particle mask until the swap.
          this.search.value="";
          this.page=trip.page;
          if(trip.lesson) this.room.capacity(this.page===1?8:1);
          else if(this.page===1 && this.room.limit===1) this.room.capacity([8,10,12][this.layout]);
          this.leaf=trip.leaf;
          this.liveOpen=this.page===0;
        }
        this.confirm=null;
        trip.swapped=true;
      }
      if(progress===1) this.trip=null;
    }
    const turn=this.gridTrip;
    if(turn) {
      const now=performance.now(),animate=this.animate;
      let t=animate?Math.min(1,(now-turn.start)*this.speed/790):1;
      if(t>=.5 && !turn.swapped) {
        this.leaf=0;
        this.room.selected=turn.keys.filter(key=>this.streams.some(s=>s.key===key));
        this.room.failedVoice.clear();
        this.room.sync();
        turn.swapped=true;
        turn.joined=now;
      }
      // Let the first new frame enter through the exit, with a bound for slow peers.
      if(animate && turn.swapped && !turn.released) {
        const ready=this.room.watched.some(s=>!this.pins.has(s.key) && this.room.player(s.key)?.readyState>=2);
        if(ready || now-turn.joined>950 || !turn.direction) turn.released=true;
        turn.start=now-395/this.speed;
        t=.5;
      }
      this.gridProgress=t;
      if(t===1) this.gridTrip=null;
    }
    // Finish the swap even if a disconnect or a resize prevents drawGrid.
    const grid=this.gridVisible;
    if(this.slide && (!grid || !this.animate || !this.room.selected.length ||
        ((this.demoTime ?? performance.now())-this.slide.start)*this.speed>=320)) this.slide=null;
    this.controls.inert=progress<1 || !!this.gridTrip || !!this.slide;
    return {grid,progress,trip,turn};
  }

  measure(width, height, navigation) {
    const watching = this.room.watching;
    const preview = this.room.limit===1 && (watching || this.room.calls.get("visual")?.stream);
    const streams = this.streams;
    const settings = this.settingsHeight(streams, watching);
    const hasDrawer = this.liveOpen && !settings;
    const scale = Math.min(1, width / 434, height / (preview && !settings ? (hasDrawer ? 850 : 745) : 648));
    const liveRows = (watching ? 45 : 0) + (hasDrawer ? Math.min(3 * streamRowHeight + 45, streams.length * streamRowHeight + 45) : 0);
    const video = this.room.video;
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const portrait = ratio < 1;
    const voice = this.room.calls.has("mic");
    const h = Math.min(860, height / scale, settings || 628 + liveRows + (preview ? (portrait ? 312 : 248) : 0) +
      (voice ? 34 : 0) + Math.max(0, this.room.messages.length - 4) * 28);
    const reserved = previewSpace + 103 + 136 + (voice ? 36 : 0) + (h < 790 || hasDrawer ? 56 : 84);
    const left = width - 434 * scale;
    place(this.controls, left, 0, 434, h);
    const transform = "scale(" + scale + ")";
    if (this.controls.style.transform !== transform) this.controls.style.transform = transform;
    return {scale,h,left,height,...navigation,settings,preview,portrait,ratio,reserved,voice,hasDrawer,streams,watching};
  }

  render(ctx, frame, time, opacity, options) {
    const {scale,h,left,height,grid,progress,trip,turn,settings,preview,portrait,ratio,reserved,voice,hasDrawer,streams,watching}=frame;
    this.videoPreview = null;
    this.gridPortal=this.gridArea=null;
    this.hasGridPages=false;
    this.gridLeft=left;
    this.gridScale=scale;
    this.pageText="Views over the environment";
    this.ctx=ctx;
    this.used=new Set();
    this.tiles=[];
    if(this.drag && !this.room.selected.includes(this.drag.key)) this.drag=null;
    if(grid) this.drawGrid(ctx,left,height,opacity,options);
    ctx.save();
    ctx.translate(left, 0);
    ctx.scale(scale, scale);
    ctx.lineJoin = ctx.lineCap = "round";
    if (this.shade?.height !== Math.ceil(h)) this.shade = makeShade(h);
    backdrop(ctx, h, opacity, time, this.shade, options.smoke);
    if(trip && !trip.paging && progress<1) {
      // Feather only the glass where the moving body separates from the
      // header. Paint the search field and its text at full strength below.
      const fade=ctx.createLinearGradient(0,bodyTop-44,0,bodyTop+18);
      fade.addColorStop(0,"#0000");
      fade.addColorStop(44/62,"#000");
      fade.addColorStop(1,"#0000");
      ctx.save();
      ctx.globalCompositeOperation="destination-out";
      ctx.globalAlpha=Math.min(1,6*Math.min(progress,1-progress));
      ctx.fillStyle=fade;
      ctx.fillRect(0,bodyTop-44,434,62);
      ctx.restore();
    }
    icon(ctx, "bubble", 161, 52, cyan, 1.22);
    label(ctx, "Chillzone", 200, 42, white, 21, "left", 600);
    if (this.room.alias) label(ctx, this.room.alias, 404, 43, cyan, 12, "right", 600, 98);
    // Sharing has explicit buttons. Give the user time to read the question,
    // but never carry it across a reconnect into a different session.
    if (this.confirm && (this.confirm.publish ? this.confirm.session !== this.room.id :
        performance.now() > this.confirm.until)) this.confirm = null;
    const notice = this.confirm ? "Peers can see your IP address" : performance.now() < this.until && this.notice;
    label(ctx, notice || this.room.status, 200, 68, notice ? "#ffcf97" : soft, 13, "left", 500, 207);
    this.directory(ctx,h,opacity,time,progress,trip);
    if (this.room.listening.size && (this.page!==2 || this.search.value))
      this.chip(ctx,"soundAll",this.room.audioAction,284,-15,120,()=>this.room.playback(),!this.room.sound,opacity);
    this.entry.hidden=this.log.hidden=!!settings;
    const guest = this.page===5 && !this.search.value;
    if (!guest && !this.ownHint.hidden) {
      this.maskHints();
      this.ownHint.value = this.findHint.value = "";
      this.clearUntil = 0;
    }
    this.ownHint.hidden = this.findHint.hidden = !guest;
    this.liveControls.hidden=!!settings && (this.page!==0 || !!this.search.value);
    if(settings) {
      this.drawSettings(ctx,h,time,opacity);
    } else {
    const drawerRoom = preview ? h - reserved - 100 : h - 298 - (voice ? 36 : 0);
    let y = this.drawLive(ctx, streams, watching, drawerRoom, time, opacity);
    if (preview) {
      const maxHeight = Math.min(portrait ? 278 : 214, Math.max(52, h - y - reserved));
      const top = y + previewTop;
      // The arc bows left between these endpoints, so the entire frame fits inside it.
      const innerLeft = Math.max(81, Math.max(arc(h, top - previewInset),
        arc(h, top + maxHeight + previewInset)) + 20) + previewInset;
      const innerRight = 404 - previewInset;
      const videoHeight = Math.min((innerRight - innerLeft) / ratio, maxHeight);
      const videoWidth = videoHeight * ratio;
      const left = (innerLeft + innerRight - videoWidth) / 2;
      this.preview(ctx, left, top, videoWidth, videoHeight, time, h, opacity);
      y += videoHeight + previewSpace;
    }
    this.actions(ctx, y + 12, 45, opacity);
    y += 103;
    const footer = h - 127;
    if (voice) {
      this.microphone(ctx, y + 14);
      y += 36;
    }
    this.chat(ctx, y, footer - 9, time, h);
    this.composer(ctx, footer, time, opacity);
    }
    for (const [id, button] of this.buttons) if (!this.used.has(id)) button.hidden = true;
    const focus = trip?.focus || turn?.focus;
    if (focus && !this.controls.inert && (document.activeElement === document.body || this.controls.contains(document.activeElement)))
      this.buttons.get(focus)?.focus({ preventScroll: true });
    ctx.restore();
  }

  drawLive(ctx, streams, watching, availableBottom, time, opacity) {
    const left = 96;
    const width = 308;
    const headerY = liveHeader;
    const ink = this.liveOpen ? white : soft;
    surface(ctx, left, headerY, width, 31, 10, "#0b1c34db", "#91cfff38", opacity);
    const header = "Live · " + streams.length;
    const hot = this.button("live", header, left, headerY, width, 31, () => this.toggleLive(), this.liveControls);
    const toggle = this.buttons.get("live");
    if (toggle !== this.liveControls.firstElementChild) this.liveControls.prepend(toggle);
    const expanded = String(this.liveOpen);
    if (toggle.ariaExpanded !== expanded) toggle.setAttribute("aria-expanded", expanded);
    if (!toggle.hasAttribute("aria-controls")) toggle.setAttribute("aria-controls", this.liveList.id);
    dot(ctx, left + 14, headerY + 15.5, 3.4, streams.length ? cyan : "#647994");
    label(ctx, header, left + 28, headerY + 16, hot ? cyan : ink, 14, "left", 600);
    icon(ctx, this.liveOpen ? "up" : "down", left + width - 18, headerY + 16, cyan, .72);

    let y = headerY + 31 + liveGap;
    const pinStatus = watching ? "Watching " + streamName(watching) : "";
    if (this.pinnedStream.textContent !== pinStatus) this.pinnedStream.textContent = pinStatus;
    this.pinnedStream.hidden = !watching;
    if (watching) {
      place(this.pinnedStream, left, y, width, 36);
      surface(ctx, left, y, width, 36, 9, "#12334ded", "#67edff70", opacity);
      icon(ctx, watching.source, left + 17, y + 18, watching.source === "camera" ? violet : cyan, .68);
      label(ctx, streamName(watching), left + 35, y + 18, white, 13, "left", 500, 156);
      surface(ctx, left + width - 108, y + 8, 99, 20, 7, "#204b63", null, opacity);
      icon(ctx, "pin", left + width - 96, y + 18, cyan, .58);
      label(ctx, "Watching", left + width - 84, y + 18, cyan, 12, "left", 600);
      y += 36 + liveGap;
    }

    this.liveList.hidden = this.liveScrollbar.hidden = !this.liveOpen;
    if (!this.liveOpen) return y;

    const available = watching ? streams.filter(stream => stream.key !== watching.key) : streams;
    const pages = Math.max(1, Math.ceil(available.length / streamsPerPage));
    if (this.streamPage >= pages) this.setStreamPage(pages - 1);
    const start = this.streamPage * streamsPerPage;
    const page = available.slice(start, start + streamsPerPage);
    const {height, footer: footerHeight, bottom} = availableBottom == null ?
      this.livePanel : liveLayout(streams,watching,availableBottom);
    const contentHeight = page.length * streamRowHeight;
    const listTop = y + 2;
    if (this.trip?.paging && this.trip.live) this.pageArea(ctx,left+1,listTop,width-2,height);
    const listWidth = width - 14;
    const maxScroll = Math.max(0, contentHeight - height);
    this.liveList.tabIndex = maxScroll ? 0 : -1;
    surface(ctx, left, y, width, height + footerHeight + 4, 10, "#09162cef", "#91cfff38", opacity);
    place(this.liveList, left + 1, listTop, listWidth, height);
    const listName = "Live streams, page " + (this.streamPage + 1) + " of " + pages;
    if (this.liveList.ariaLabel !== listName) this.liveList.setAttribute("aria-label", listName);
    const contentSize = contentHeight + "px";
    if (this.liveContent.style.height !== contentSize) this.liveContent.style.height = contentSize;
    if (!page.length) {
      label(ctx, watching ? "No other streams" : "No live streams", left + 15, listTop + height / 2, soft, 13);
    } else {
      if (this.reveal) {
        const index = page.findIndex(stream => stream.key === this.reveal);
        this.liveList.scrollTop = Math.max(0,(index+.5)*streamRowHeight-height/2);
        this.reveal = null;
      }
      this.drawStreamPage(ctx, page, left + 1, listTop, listWidth, height, time);
    }

    this.liveScrollbar.hidden = !maxScroll;
    if (maxScroll) {
      const railInset = 6;
      const railX = left + width - 8;
      const railTop = listTop + railInset;
      const railHeight = height - 2 * railInset;
      place(this.liveScrollbar, railX - 6, railTop, 12, railHeight);
      this.liveScrollbar.max = String(Math.ceil(maxScroll));
      this.liveScrollbar.value = String(Math.round(this.liveList.scrollTop));
      const thumb = Math.max(19, railHeight * height / contentHeight);
      const progress = Math.min(1, this.liveList.scrollTop / maxScroll);
      const thumbTop = railTop + (railHeight - thumb) * progress;
      const active = this.liveScrollbar.matches(":hover,:focus-visible");
      surface(ctx, railX - 1, railTop, 2, railHeight, 1, "#76afd74a", null);
      surface(ctx, railX - 2, thumbTop, 4, thumb, 2, active ? cyan : "#70bbd8c7", null);
    }

    if (footerHeight) {
      const footer = listTop + height;
      rule(ctx, left + 6, left + width - 6, footer, "#91cfff30");
      const shuffle = this.button("shuffle", "Shuffle streams", left + 3, footer + 2, 99, 32,
        () => this.shuffleStreams(this.room.watching), this.liveControls);
      icon(ctx, "shuffle", left + 17, footer + 18, shuffle ? white : cyan, .78);
      label(ctx, "Shuffle", left + 31, footer + 18, shuffle ? cyan : soft, 12);
      if (pages > 1 && pages <= 5 && this.pagePortals) {
        label(ctx,"Page "+(this.streamPage+1)+" / "+pages,left+width-14,footer+18,soft,12,"right");
      } else if (pages > 1 && !this.pagePortals) {
        const previous = this.streamPage > 0;
        const next = this.streamPage < pages - 1;
        label(ctx, "Page " + (this.streamPage + 1) + " / " + pages, left + width - 77,
          footer + 18, soft, 12, "right");
        this.button("previous", "Previous streams page", left + width - 69, footer + 2, 32, 32,
          () => { if (previous) this.setStreamPage(this.streamPage - 1); }, this.liveControls);
        this.button("next", "Next streams page", left + width - 35, footer + 2, 32, 32,
          () => { if (next) this.setStreamPage(this.streamPage + 1); }, this.liveControls);
        this.buttons.get("previous").setAttribute("aria-disabled", String(!previous));
        this.buttons.get("next").setAttribute("aria-disabled", String(!next));
        icon(ctx, "previous", left + width - 53, footer + 18, previous ? cyan : "#506481", .75);
        icon(ctx, "next", left + width - 19, footer + 18, next ? cyan : "#506481", .75);
      }
    }
    return bottom;
  }

  drawStreamPage(ctx, page, x, top, width, height, time) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, width, height);
    ctx.clip();
    ctx.translate(x, top - this.liveList.scrollTop);
    for (const [index, stream] of page.entries()) {
      const y = index * streamRowHeight;
      const cy = y + streamRowHeight / 2;
      const selected=this.room.selected.includes(stream.key);
      const name = streamName(stream);
      const confirm = this.confirm?.source === stream.key;
      const hot = this.button("stream" + index, (selected?"Remove ":confirm ? "Confirm watching " : "Watch ") + name, 0,
        y, width, streamRowHeight, () => {
          if (selected || this.mediaConsent || this.confirm?.source === stream.key) {
            this.mediaConsent = true;
            this.confirm = null;
            this.order=null;
            this.room.watch(stream.key);
            this.buttons.get("live").focus({ preventScroll: true });
          } else this.confirm = { source: stream.key, until: performance.now() + 5000 };
        }, this.liveContent);
      if (index) rule(ctx, 10, width - 4, y, "#91cfff26");
      if (stream.alias && stream.alias === this.room.result)
        surface(ctx,2,y+2,width-4,streamRowHeight-4,8,"#67edff20","#67edff78");
      icon(ctx, stream.source, 17, cy, stream.source === "camera" ? violet : cyan, .68);
      const markerX=width-91;
      label(ctx, name, 35, cy, hot ? cyan : white, 13, "left", 500, markerX-35-18);
      marker(ctx, stream.mark, markerX, cy, 7.5, time);
      if(selected) label(ctx,"Watching",width-13,cy,cyan,12,"right");
      else if (confirm) label(ctx, "Confirm", width - 15, cy, cyan, 12, "right");
      else icon(ctx, "next", width - 17, cy, hot ? cyan : soft, .68);
    }
    ctx.restore();
    if (this.liveList.matches(":focus-visible")) highlight(ctx,x,top,width,height,true,false,false);
  }

  preview(ctx, left, top, width, height, time, h, opacity) {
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
    ctx.fillStyle = "#020819";
    ctx.globalAlpha = opacity;
    ctx.fill();
    ctx.globalAlpha = 1;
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
    label(ctx, prefix + name, 81, center, white, 13, "left", 500, watching ? 133 : 200);
    if (this.viewer && video.readyState>=2 && video.videoWidth) {
      for (const [i,id] of ["expand","fullscreen"].entries()) {
        const x=(watching?218:317)+i*43;
        const hot=this.button(id,i?"Full screen video":"Resize video",x,rowTop,39,buttonHeight,
          ()=>this.viewer.open(watching?.key,!!i));
        icon(ctx,id,x+19.5,center,hot?cyan:white,.76);
      }
    }
    if (watching) {
      const stopHot = this.button("stop", "Stop watching", 304, rowTop, 46, buttonHeight, () => room.watch(null));
      icon(ctx, "x", 327, center, stopHot ? cyan : white, .85);
      const voice=room.voiceFor(watching.id);
      const audible=room.audible(voice);
      const soundHot=voice && this.button("sound",audible?"Mute guest":"Unmute guest",
        358,rowTop,46,buttonHeight,()=>room.listen(voice));
      icon(ctx,"sound",381,center,soundHot?cyan:audible?white:voice?soft:"#667391",.76);
      if (!audible) label(ctx,"╱",381,center,voice?"#ff9b98":"#667391",16,"center");
    }
  }

  actions(ctx, y, left, opacity) {
    const room = this.room;
    const ask = this.confirm;
    if (ask?.publish) {
      const { source } = ask;
      const screen = source === "screen";
      const name = screen ? "Share a screen with the public room?" :
        source === "mic" ? "Join voice in the public room?" : "Share your camera with the public room?";
      const width = 404 - left;
      const half = (width - 10) / 2;
      icon(ctx, source, left + 14, y + 14, cyan, .8);
      label(ctx, name, left + 36, y + 14, white, 14, "left", 600, width - 36);
      const dismiss = () => {
        this.confirm = null;
        this.restoreShare = source;
      };
      this.chip(ctx,"cancelShare","Cancel",left,y+35,half,dismiss,false,opacity);
      this.chip(ctx,"acceptShare",screen ? "Choose source" : "Continue",left+half+10,y+35,half,async () => {
        if (this.confirm !== ask || ask.session !== room.id) return;
        dismiss();
        if (await room.publish(source)) this.mediaConsent = true;
      },true,opacity,screen ? "Choose a window or screen to share" : "Continue · " + name);
      if (ask.focus) {
        this.buttons.get("cancelShare").focus({preventScroll:true});
        ask.focus = false;
      }
      rule(ctx, Math.max(66,left), 404, y + 77);
      return;
    }
    const visual = room.calls.get("visual")?.source;
    const choices = [
      ["mic", "Join voice", "Leave voice", room.calls.has("mic")],
      ["camera", "Go live", "Stop video", visual === "camera"],
      ["screen", "Share screen", "Stop sharing", visual === "screen"],
    ];
    const stride = (404-left+8)/3;
    choices.forEach(([source, start, stop, running], i) => {
      const x = left + (i+.5)*stride - 4;
      const active = room.request?.source === source;
      const title = running ? stop : active ? "Waiting…" : start;
      const call = room.calls.get(source === "mic" ? "mic" : "visual");
      const hot = this.button(source, title, left+i*stride, y, stride-8, 68, () => {
        if (running) {
          if (room.calls.get(call.slot) === call) room.stop(call.slot);
          return;
        }
        if (room.request) return room.notify("Finish the open request first");
        this.confirm = { source, publish:true, focus:true, session:room.id };
      });
      if (this.restoreShare === source && !room.request) {
        this.restoreShare = null;
        if (document.activeElement === document.body || ["cancelShare","acceptShare"].includes(document.activeElement?.dataset.control))
          this.buttons.get(source).focus({preventScroll:true});
      }
      if (i) {
        ctx.fillStyle = "#b8ceff42";
        ctx.fillRect(x - stride/2, y + 8, 1, 50);
      }
      icon(ctx, running ? "stop" : source, x, y + 22, running ? "#ff9696" : i === 1 ? violet : cyan);
      label(ctx, title, x, y + 52, hot || active ? cyan : white, 13.5, "center");
    });
    rule(ctx, Math.max(66,left), 404, y + 77);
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
  }

  chat(ctx, top, bottom, time, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(78, top, 332, Math.max(0, bottom - top));
    ctx.clip();
    const lines = [];
    font(ctx, 14);
    for (const message of this.room.messages) {
      message.lines ??= linesFor(ctx, message, message.alias ? 181 : 266);
      for (const [i, text] of message.lines.entries()) {
        lines.push({ text, alias: message.alias, mark: message.mark, first: i === 0 });
      }
    }
    const size = Math.max(0,bottom - top);
    const rows = Math.max(1, Math.floor((size + .1) / this.chatRows));
    this.scrollLimit = Math.max(0, lines.length - rows);
    place(this.log, 78, top, 332, size);
    this.log.style.touchAction = this.scrollLimit ? "none" : "auto";
    this.scroll = Math.min(this.scrollLimit, this.scroll);
    const start = this.scrollLimit - this.scroll;
    const shown = lines.slice(start, start + rows);
    const base = (top + bottom - (shown.length - 1) * this.chatRows) / 2;
    if (!lines.length) label(ctx, "Universal chat", 126, (top + bottom) / 2, soft, 14);
    shown.forEach(({ text, alias, mark, first }, i) => {
      const y = base + i * this.chatRows;
      if (this.marks && (first || !i)) marker(ctx, mark, Math.max(97, arc(h, y) + 16), y, 8.5, time);
      if (alias && (first || !i)) label(ctx,alias,125,y,marks[mark % marks.length],12,"left",600,84);
      label(ctx, text, alias ? 218 : 130, y);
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

  composer(ctx, y, time, opacity) {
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
    ctx.globalAlpha = opacity;
    ctx.fill();
    ctx.globalAlpha = 1;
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
    const cy = y + 73;
    label(ctx, this.room.latency == null ? "— ms" : this.room.latency + " ms", 404, cy, white, 13, "right");
  }
}
