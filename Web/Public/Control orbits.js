import { bounds } from "./Layout.js";
const duration = 800;
const tau = Math.PI * 2;
const cool = ["#7fe4ff", "#9c8bff", "#f2f6ff"];
const warm = ["#ffd18a", "#ff927a", "#f2f6ff"];

function pointAt(element, value = 0.5, inset = 0) {
  const box = bounds(element);
  return { x: box.left + inset + Math.max(0, box.width - 2 * inset) * value, y: box.top + box.height * 0.5 };
}

export class ControlOrbits {
  slider(input, start, finish, isWarm) {
    const now = this.clock ?? performance.now();
    const from = pointAt(input, start, 7);
    const to = pointAt(input, finish, 7);
    // Let rapid input keep the orbits turning while the group follows the thumb.
    const previous = this.pulse;
    const continued = previous?.element === input && now >= previous.started && now - previous.started < duration;
    if (continued) {
      const progress = 1 - (1 - (now - previous.started) / duration) ** 3;
      from.x = previous.from.x + (previous.to.x - previous.from.x) * progress;
    }
    this.pulse = { from, to, colors: isWarm ? warm : cool, started: now - (continued ? 42 : 0), element: input };
  }

  clear() {
    this.pulse = undefined;
  }

  // Slider positions are in the same logical coordinates as the particle mask.
  // Draw into its existing high-DPI surface without a second full-size canvas.
  draw(context) {
    const pulse = this.pulse;
    if (!pulse) return;
    const now = this.clock ?? performance.now();
    if (!pulse.element.isConnected || now - pulse.started >= duration) return this.clear();
    if (now < pulse.started || pulse.element.closest(".panel[inert],[hidden]")) return;
    context.save();
    const t = Math.max(0, (now - pulse.started) / duration);
    const remaining = 1 - t;
    const fade = Math.min(t * 15, 1) * remaining ** 2;
    const travel = 1 - remaining ** 3;
    const dx = pulse.to.x - pulse.from.x;
    const x = pulse.from.x + dx * travel;
    const y = pulse.from.y + (pulse.to.y - pulse.from.y) * travel
      - Math.sin(Math.PI * travel) * Math.min(12, Math.abs(dx) * 0.08);

    for (let plane = 0; plane < 3; plane++) {
      const tilt = -0.75 + 0.83 * plane;
      const radius = (8 + 5.2 * plane) * (0.75 + 0.48 * travel);
      const direction = plane === 1 ? -1 : 1;
      const spin = direction * (now / 120 + t * (5.4 - plane)) + 1.85 * plane;
      const s = Math.sin(tilt), c = Math.cos(tilt);
      context.fillStyle = pulse.colors[plane];
      const spark = (phase, size, alpha) => {
        const px = radius * Math.cos(phase);
        const py = 0.45 * radius * Math.sin(phase);
        context.globalAlpha = alpha * fade;
        context.fillRect(x + c * px - s * py - size / 2, y + s * px + c * py - size / 2, size, size);
      };
      for (let dot = 0; dot < 20; dot++) spark(tau * dot / 20 + spin * 0.07, 1.05, 0.31);
      for (let trail = 5; trail > 0; trail--) spark(spin - direction * 0.14 * trail, 1.6 - 0.13 * trail, 0.57 - 0.08 * trail);
      spark(spin, 2.45, 1);
    }
    context.restore();
  }
}
