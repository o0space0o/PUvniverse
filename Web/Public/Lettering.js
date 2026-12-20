const margin = 8;
const mask = document.createElement("canvas");
const sampler = mask.getContext("2d", { willReadFrequently: true });

function measureLines(label, text) {
  const range = document.createRange();
  const lines = [];
  let start = 0;
  let top;
  for (let index = 0; index < text.length; index++) {
    range.setStart(label.firstChild, index);
    range.setEnd(label.firstChild, index + 1);
    const position = range.getBoundingClientRect();
    if (top !== undefined && Math.abs(top - position.top) > 1) {
      range.setStart(label.firstChild, start);
      range.setEnd(label.firstChild, index);
      lines.push({ text: text.slice(start, index), box: range.getBoundingClientRect() });
      start = index;
    }
    top = position.top;
  }
  range.setStart(label.firstChild, start);
  range.setEnd(label.firstChild, text.length);
  lines.push({ text: text.slice(start), box: range.getBoundingClientRect() });
  return lines;
}

class Label {
  constructor(node) {
    this.node = node;
    // Labels on dark backed surfaces keep their light ink regardless of the scene behind.
    this.backed = Boolean(node.closest(".panel, .telemetry, .toast"));
    this.title = Boolean(node.closest(".titlebar"));
    this.heading = Boolean(node.closest("h1"));
    this.canvas = document.createElement("canvas");
    this.canvas.className = "letter-particles";
    this.canvas.setAttribute("aria-hidden", "true");
    this.context = this.canvas.getContext("2d");
    this.points = [];
  }

  measure() {
    const node = this.node;
    const bounds = node.getBoundingClientRect();
    this.bounds = bounds;
    if (!bounds.width || !bounds.height) {
      this.points = [];
      return;
    }
    if (!this.canvas.isConnected) node.append(this.canvas);
    const style = getComputedStyle(node);
    const text = node.firstChild?.nodeType === Node.TEXT_NODE ? node.firstChild.data : "";
    if (!text) {
      this.points = [];
      node.classList.remove("formed");
      return;
    }
    const scale = 2;
    const width = Math.ceil(bounds.width + 2 * margin);
    const height = Math.ceil(bounds.height + 2 * margin);
    const spacing = 1;
    mask.width = width * scale;
    mask.height = height * scale;
    sampler.setTransform(scale, 0, 0, scale, 0, 0);
    sampler.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    sampler.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    sampler.textBaseline = "alphabetic";
    for (const line of measureLines(node, text)) {
      const metrics = sampler.measureText(line.text);
      const lineHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      const baseline = line.box.top - bounds.top + (line.box.height - lineHeight) / 2 + metrics.fontBoundingBoxAscent;
      sampler.fillText(line.text, margin + line.box.left - bounds.left, margin + baseline);
    }
    const pixels = sampler.getImageData(0, 0, mask.width, mask.height).data;
    this.points = [];
    for (let y = margin / 2; y < height; y += spacing) {
      for (let x = margin / 2; x < width; x += spacing) {
        const index = (Math.floor(y * scale) * mask.width + Math.floor(x * scale)) * 4 + 3;
        if (pixels[index] < 23) continue;
        const hash = ((Math.imul(Math.floor(x * 13), 127390291) ^ Math.imul(Math.floor(y * 13), 115249)) >>> 0) % 691;
        const phase = hash * 0.063;
        const grain = pixels[index] / 255;
        this.points.push({ x, y, phase, grain });
      }
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.ceil(width * ratio);
    this.canvas.height = Math.ceil(height * ratio);
    this.canvas.style.cssText = `width:${width}px;height:${height}px;left:-${margin}px;top:-${margin}px`;
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.fill = style.color;
    this.brightness = undefined;
    this.width = width;
    this.height = height;
    node.classList.toggle("formed", this.points.length > 0);
  }

  draw(field, time, resample) {
    if (!this.points.length) return;
    const { bounds, context, heading } = this;
    if (resample || this.brightness === undefined) {
      if (this.backed) {
        this.brightness = 0.10;
      } else {
        const fieldBox = field.canvas.getBoundingClientRect();
        const left = bounds.left - fieldBox.left;
        const top = bounds.top - fieldBox.top + bounds.height * 0.5;
        const backdrop = Math.max(
          field.luminance(left + bounds.width * 0.18, top),
          field.luminance(left + bounds.width * 0.5, top),
          field.luminance(left + bounds.width * 0.82, top),
        );
        this.brightness = backdrop * 0.84;
      }
      this.fill = getComputedStyle(this.node).color;
    }
    const dark = this.brightness > 0.59;
    const size = heading ? 1.08 : 0.95;
    const mayNeedEdge = this.brightness > (this.title ? 0.21 : 0.38);
    context.globalAlpha = 1;
    context.clearRect(0, 0, this.width, this.height);
    if (mayNeedEdge) {
      context.fillStyle = dark ? "#fff2e1" : "#101018";
      context.globalAlpha = 0.72;
      const edge = size + (heading ? 1.7 : 1.25);
      for (const point of this.points) context.fillRect(point.x - edge / 2, point.y - edge / 2, edge, edge);
    }
    context.fillStyle = dark ? "#08080e" : mayNeedEdge ? "#f2f6ff" : this.fill;
    for (const point of this.points) {
      const phase = point.phase + (this.backed ? 0 : time * 2.5);
      const amplitude = heading ? 0.12 : 0.05;
      const diameter = size + (heading ? 0.43 : 0.20) * point.grain;
      context.globalAlpha = Math.min(1, (heading ? 0.66 : 0.52) + 0.44 * point.grain);
      context.fillRect(point.x + Math.cos(phase) * amplitude - diameter / 2,
        point.y + Math.sin(phase) * amplitude - diameter / 2, diameter, diameter);
    }
  }
}

export class Lettering {
  constructor() {
    this.labels = Array.from(document.querySelectorAll("[data-particles]"), (node) => new Label(node));
  }

  measure() {
    for (const label of this.labels) label.measure();
  }

  update(node) {
    this.labels.find((label) => label.node === node)?.measure();
  }

  place() {
    for (const label of this.labels) label.bounds = label.node.getBoundingClientRect();
  }

  draw(field, time, resample) {
    for (const label of this.labels) label.draw(field, time, resample);
  }
}

export function drawMark(canvas, time, accent) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 72, 72);
  ctx.fillStyle = accent;
  for (let orbit = 0; orbit < 3; orbit++) {
    const tilt = orbit * Math.PI / 3 + 0.35;
    for (let index = 0; index < 19; index++) {
      const angle = index * Math.PI * 2 / 19 + (orbit % 2 ? -1 : 1) * time * 0.72;
      const x = 25 * Math.cos(angle);
      const y = 10.2 * Math.sin(angle);
      const size = index % 8 === 0 ? 3.5 : 2;
      ctx.globalAlpha = 0.46 + 0.47 * Math.abs(Math.sin(angle + orbit));
      ctx.fillRect(36 + x * Math.cos(tilt) - y * Math.sin(tilt) - size / 2,
        36 + x * Math.sin(tilt) + y * Math.cos(tilt) - size / 2, size, size);
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillRect(33.8, 33.8, 4.4, 4.4);
}
