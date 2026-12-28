// The same particle mask as the button lettering supplies the fine grain and contrast.
const tau = 2 * Math.PI;

function glow(ctx, x, y, radius, core, edge) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, core);
  light.addColorStop(.24, edge);
  light.addColorStop(1, edge.slice(0, 7) + "00");
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function pair(ctx, time) {
  ctx.rotate(-.43);
  // Opposite orbital phases about a common barycenter. The smaller companion
  // travels farther and both paths share the same inclination.
  for (const side of [-1, 1]) {
    const phase = time * .78 + .13;
    const radius = side < 0 ? -9 : 11;
    const x = radius * Math.cos(phase), y = radius * .62 * Math.sin(phase);
    const color = side < 0 ? "#70dfff" : "#ffbc6a";
    ctx.fillStyle = color;
    for (let i = 1; i < 17; i++) {
      const a = phase - i * .145;
      ctx.globalAlpha = .68 * (1 - i / 17);
      ctx.fillRect(radius * Math.cos(a) - .55, radius * .62 * Math.sin(a) - .55, 1.1, 1.1);
    }
    ctx.globalAlpha = 1;
    const size = (side < 0 ? 1.8 : 1.55) * (1 + side * .06 * Math.sin(phase));
    glow(ctx, x, y, 4.1 * size, "#ffffff", color + "aa");
    ctx.beginPath();
    ctx.arc(x, y, size, 0, tau);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
}

function hole(ctx, time) {
  ctx.rotate(-.29);
  glow(ctx, 0, 0, 13, "#ff8e4a77", "#ff694844");
  // A warped far side and a tighter near side frame the dark shadow.
  // The inner strands rotate faster and the approaching side is brighter.
  for (let lane = 0; lane < 3; lane++) {
    const speed = 1.9 / (1 + .26 * lane) ** 1.5;
    ctx.fillStyle = ["#fff4d1", "#ffac5c", "#ff7351"][lane];
    for (let i = 0; i < 76; i++) {
      const a = tau * i / 76, depth = Math.sin(a), x = (11 + lane * 1.7) * Math.cos(a);
      const bend = Math.exp(-x * x / 62);
      const y = depth * (1.3 + .28 * lane + bend * (depth < 0 ? 6.2 : 4.4));
      const phase = a - time * speed + lane * .66;
      const flame = .72 + .19 * Math.cos(3 * phase) + .09 * Math.sin(7 * phase);
      ctx.globalAlpha = flame * (.76 - .017 * x - .12 * lane);
      ctx.fillRect(x - .69, y - .69, 1.38, 1.38);
    }
  }
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 5.65, 0, tau);
  ctx.fillStyle = "#01030a";
  ctx.fill();
  const rim = ctx.createLinearGradient(-6, 0, 6, 0);
  rim.addColorStop(0, "#fff8d8");
  rim.addColorStop(.5, "#ffb673");
  rim.addColorStop(1, "#fa6c4a99");
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = rim;
  ctx.stroke();
  const knot = time * 1.4 + 2.4;
  glow(ctx, 6.1 * Math.cos(knot), 6.1 * Math.sin(knot), 2.5, "#ffffff", "#ffca8dcc");
}

export function drawTarget(ctx, kind, b, time, opacity, active, aimed) {
  const scale = Math.min(b.width / 44, b.height / 40);
  if (!(scale > 0)) return;
  ctx.save();
  ctx.translate(b.x + b.width / 2, b.y + b.height / 2);
  ctx.scale(scale, scale);
  ctx.globalAlpha = opacity;
  glow(ctx, 0, 0, 19, "#020918", "#030b20");
  ctx.globalAlpha = 1;
  ctx.save();
  if (kind === "binaryStar") pair(ctx, time);
  else hole(ctx, time);
  ctx.restore();

  const radius = aimed ? 14.5 + .55 * Math.cos(time * 4) : active ? 15.2 : 16;
  ctx.strokeStyle = aimed ? "#9affde" : active ? "#b3f7ff" : "#75dfffaa";
  ctx.lineWidth = aimed ? 1.45 : 1.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = tau * i / 4;
    ctx.moveTo((radius + 2.4) * Math.cos(a), (radius + 2.4) * Math.sin(a));
    ctx.lineTo((radius - 1) * Math.cos(a), (radius - 1) * Math.sin(a));
    ctx.moveTo(radius * Math.cos(a + .42), radius * Math.sin(a + .42));
    ctx.arc(0, 0, radius, a + .42, a + Math.PI / 2 - .42);
  }
  ctx.stroke();
  ctx.restore();
}
