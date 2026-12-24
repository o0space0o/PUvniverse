import { bounds as box, resizeCanvas } from "./Layout.js";
import { Chillzone, arc, makeShade, outlinedText } from "./Shared/Chillzone.js";
import { previewEnd } from "./Impact timing.js";
import { Music } from "./Music.js";
import { drawTarget } from "./Targets.js";
import { smoke } from "./Smoke.js";

// Canvas supplies the same color and coverage mask as Windows Direct2D.
// The DOM controls remain the input targets and accessibility surface.
const visible = (element) => !element.hidden && element.getClientRects().length > 0;
const ink = "#f2f6ff";
const soft = "#a4b3ce";
const cyan = "#7fe4ff";

function gradient(ctx, x0, y0, x1, y1, stops) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [position, color] of stops) fill.addColorStop(position, color);
  return fill;
}

function rounded(ctx, x, y, width, height, radius, fill, border, opacity = 1) {
  if (width <= 0 || height <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * opacity;
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalAlpha = alpha;
  }
  if (border) { ctx.lineWidth = 1; ctx.strokeStyle = border; ctx.stroke(); }
}

function dot(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, color, width, ...points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function separator(ctx, x, y, width) {
  ctx.fillStyle = gradient(ctx, x, y, x + width, y, [[0, "#ffffff05"], [.5, "#d2e4ff1c"], [1, "#ffffff05"]]);
  ctx.fillRect(x, y - .5, width, 1);
}

// Long local names need the same stroke width as short ones. Keep both
// ends so variants stay distinguishable, and remeasure only on a change.
const fittedTitles=new WeakMap();
function titleInk(ctx,node,width) {
  const source=node.textContent, font=ctx.font;
  const cached=fittedTitles.get(node);
  if(cached && cached.source===source && cached.font===font && cached.width===width) return cached.value;
  let value=source;
  if(ctx.measureText(source).width>width) {
    const letters=Array.from(source);
    let low=0, high=letters.length;
    value="…";
    while(low+1<high) {
      const count=(low+high)>>1;
      const tail=Math.min(5,Math.floor(count/3));
      const candidate=letters.slice(0,count-tail).join("")+"…"+(tail?letters.slice(-tail).join(""):"");
      if(ctx.measureText(candidate).width<=width) {low=count;value=candidate;}
      else high=count;
    }
  }
  fittedTitles.set(node,{source,font,width,value});
  return value;
}

function text(ctx, node, color, thickness = 2) {
  const bounds = box(node);
  if (!bounds.width || !bounds.height) return;
  const style = getComputedStyle(node);
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.fillStyle = color ?? style.color;
  ctx.textBaseline = "middle";
  const left = bounds.x + parseFloat(style.paddingLeft);
  const right = bounds.right - parseFloat(style.paddingRight);
  ctx.textAlign = style.textAlign === "center" || style.textAlign === "right" ? style.textAlign : "left";
  const x = ctx.textAlign === "center" ? (left + right) * .5 : ctx.textAlign === "right" ? right : left;
  const value=node.classList.contains("track-title") ? titleInk(ctx,node,right-left) : node.textContent;
  outlinedText(ctx, value, x, bounds.y + bounds.height * .5, right - left + 2, thickness);
}

export function drawMark(ctx, { x, y, width }, time, accent = "#9cdcff") {
  const scale = width / 72;
  ctx.save();
  ctx.translate(x + width * .5, y + width * .5);
  ctx.scale(scale, scale);
  ctx.fillStyle = accent;
  for (let orbit = 0; orbit < 3; orbit++) {
    const tilt = orbit * Math.PI / 3 + .35;
    const cosine = Math.cos(tilt), sine = Math.sin(tilt);
    for (let index = 0; index < 19; index++) {
      const angle = index * Math.PI * 2 / 19 + (orbit % 2 ? -1 : 1) * time * .72;
      const x = 25 * Math.cos(angle), y = 10.2 * Math.sin(angle);
      const size = index % 8 === 0 ? 3.5 : 2;
      ctx.globalAlpha = .46 + .47 * Math.abs(Math.sin(angle + orbit));
      ctx.fillRect(x * cosine - y * sine - size / 2, x * sine + y * cosine - size / 2, size, size);
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
  ctx.restore();
}

const icons = new WeakMap();

function vectorIcon(ctx, svg, color) {
  const rect = box(svg);
  const view = svg.viewBox.baseVal;
  ctx.save();
  ctx.translate(rect.x, rect.y);
  ctx.scale(rect.width / view.width, rect.height / view.height);
  for (const shape of svg.children) {
    let path = icons.get(shape);
    if (!path) {
      const number = (attribute) => Number(shape.getAttribute(attribute));
      path = new Path2D(shape.getAttribute("d") ?? undefined);
      if (shape.localName === "circle") path.arc(number("cx"), number("cy"), number("r"), 0, 2 * Math.PI);
      if (shape.localName === "rect") path.roundRect(number("x"), number("y"), number("width"), number("height"), number("rx"));
      icons.set(shape, path);
    }
    const fill = shape.getAttribute("fill");
    if (fill && fill !== "none") {
      ctx.fillStyle = fill === "currentColor" ? color : fill;
      ctx.fill(path);
    }
    if (shape.hasAttribute("stroke")) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Number(shape.getAttribute("stroke-width"));
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

// Keyboard focus follows the painted surface. Keep it inside the hit area
// so adjacent segments never acquire a second outline.
function focus(ctx, element, radius = 9, inset = 1.5) {
  if (!element.matches(":focus-visible")) return;
  const b = box(element);
  const x = b.x+inset, y = b.y+inset, w = b.width-inset*2, h = b.height-inset*2;
  if (w < 2 || h < 2) return;
  ctx.save();
  ctx.lineWidth = 1.35;
  const rim = gradient(ctx,x,y,x+w,y+h,[[0,"#b5fbff"],[.56,"#61d6ff"],[1,"#b8a2ff"]]);
  rounded(ctx,x,y,w,h,Math.min(radius,h/2),"#66ddff13",rim);
  ctx.restore();
}

function portalState(ctx, button, opacity) {
  const b = box(button);
  const current = button.getAttribute("aria-pressed") === "true";
  if (current || button.matches(":hover,:focus-visible")) {
    const tint = current ? "#65ceff32" : "#7adfff17";
    const fill = gradient(ctx,b.x,b.y,b.x,b.bottom,[[0,"#66ddff03"],[1,tint]]);
    rounded(ctx,b.x+2.5,b.y+1.5,b.width-5,b.height-3,11,fill,null,opacity+.15);
  }
  focus(ctx,button,11,2.5);
}

function titleIcon(ctx, action, x, y, color, hidden) {
  if (action === "games") {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = ctx.lineCap = "round";
    line(ctx, color, 1.4, [-3,-5], [-6,-6], [-8,-5], [-10,1], [-10,5], [-9,6.5],
      [-7,6.5], [-4,3.5], [4,3.5], [7,6.5], [9,6.5], [10,5], [10,1], [8,-5], [6,-6], [3,-5], [-3,-5]);
    line(ctx, color, 1.4, [-6.6,-.6], [-2.6,-.6]);
    line(ctx, color, 1.4, [-4.6,-2.6], [-4.6,1.4]);
    dot(ctx, 3.4, .4, 1, color);
    dot(ctx, 6, -1.8, 1, color);
    ctx.restore();
    return;
  }
  if (action === "chillzone") {
    rounded(ctx, x - 9, y - 7, 18, 12, 5, null, color);
    line(ctx, color, 1.25, [x - 4, y + 5], [x - 6, y + 9], [x + 1, y + 5]);
    for (const dx of [-4, 0, 4]) dot(ctx, x + dx, y - 1, 1.1, color);
    return;
  }
  if (action === "universe") {
    for (const dy of [-6, 0, 6]) {
      line(ctx, color, 1.25, [x - 8, y + dy], [x + 8, y + dy]);
      dot(ctx, x + (dy ? -3 : 3), y + dy, 2.2, color);
    }
    return;
  }
  if (action === "still") {
    ctx.beginPath();
    ctx.roundRect(x - 8.5, y - 6.5, 17, 13, 2.8);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.save();
    ctx.translate(x,y);
    ctx.beginPath();
    ctx.moveTo(0,-4.6);
    for (let i=0; i<4; ++i) {
      ctx.bezierCurveTo(.35,-.525,.525,-.35,4.6,0);
      ctx.rotate(Math.PI/2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    return;
  }
  if (action === "hide") {
    ctx.beginPath();
    ctx.moveTo(x - 9, y);
    ctx.bezierCurveTo(x - 5, y - 5.6, x + 5, y - 5.6, x + 9, y);
    ctx.bezierCurveTo(x + 5, y + 5.6, x - 5, y + 5.6, x - 9, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    if (hidden) line(ctx, color, 1.45, [x - 7.5, y + 6.5], [x + 7.5, y - 6.5]);
    else dot(ctx, x, y, 2.5, color);
    return;
  }
  if (action === "minimize") line(ctx, color, 1.25, [x - 5, y + .5], [x + 5, y + .5]);
  if (action === "fullscreen") {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    if (document.fullscreenElement) {
      ctx.strokeRect(x-2.6,y-5.4,7.2,8);
      ctx.strokeRect(x-4.8,y-2.4,7,7.2);
    } else ctx.strokeRect(x-4.5,y-4.5,9,9);
  }
  if (action === "close") {
    line(ctx, color, 1.25, [x - 4.5, y - 4.5], [x + 4.5, y + 4.5]);
    line(ctx, color, 1.25, [x - 4.5, y + 4.5], [x + 4.5, y - 4.5]);
  }
}

function titleContour(ctx, rect, width, hot, pressed, selected) {
  if (!hot && !pressed && !selected) return;
  ctx.beginPath();
  ctx.roundRect(rect.x+(rect.width-width)/2+.75,rect.y+.75,width-1.5,rect.height-1.5,8);
  ctx.lineWidth = pressed ? 1.5 : 1.1;
  ctx.strokeStyle = cyan + (pressed ? "ed" : hot ? "ad" : "5c");
  ctx.stroke();
}

function titleTip(ctx, button, width, opacity) {
  const b = box(button);
  const label = button.dataset.tip;
  ctx.save();
  ctx.font = '400 11px Oxanium, "Segoe UI", sans-serif';
  const w = Math.max(52,ctx.measureText(label).width+22);
  const x = Math.max(8,Math.min(width-w-8,b.x+(b.width-w)/2));
  const y = b.bottom+6;
  rounded(ctx,x-2,y+2,w+4,31,9,"#000",null,.28*opacity);
  rounded(ctx,x,y,w,28,8,"#0b1226","#9ad9ff3d",opacity);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f2f6fff0";
  outlinedText(ctx,label,x+w/2,y+14);
  ctx.restore();
}

function shortcuts(ctx, menu, time, opacity) {
  const b=box(menu);
  ctx.save();
  rounded(ctx,b.x,b.y,b.width,b.height,14,"#061127","#91d5ff69",Math.min(.96,opacity+.38));
  smoke(ctx,b.x,b.y,b.width,b.height,time,47);
  ctx.beginPath();
  ctx.roundRect(b.x,b.y,b.width,b.height,14);
  ctx.clip();
  ctx.textBaseline="middle";
  for (const button of menu.children) {
    const r=box(button),key=button.dataset.command;
    const x=r.x+15,y=r.y+r.height/2;
    const hot=button.matches(":hover,:focus-visible");
    const color=hot ? ink : cyan;
    if (["binaryStar","still","docks"].includes(key)) separator(ctx,r.x+4,r.y-4,r.width-8);
    if (hot) rounded(ctx,r.x,r.y,r.width,r.height,8,"#4375bb45","#8edfff77");
    if (button.hasAttribute("aria-checked")) {
      const on=button.getAttribute("aria-checked")==="true";
      rounded(ctx,x-8,y-5,16,10,5,on?"#437eff":"#34405a",on?"#84dfff":"#7186a8");
      dot(ctx,x+(on?3:-3),y,3.2,ink);
    } else if (key==="binaryStar" || key==="blackHole") {
      drawTarget(ctx,key,{x:x-13,y:y-12,width:26,height:24},time,1,hot,false);
    } else if (key==="docks") {
      for (const i of [-1,1]) rounded(ctx,x+i*5-3,y-6,6,12,2,null,color);
    } else if (key==="reset") {
      ctx.beginPath();ctx.arc(x,y,6.6,-1.7,3.6);ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.stroke();
      line(ctx,color,1.4,[x-9,y-1],[x-6,y-4],[x-3,y]);
    } else titleIcon(ctx,key==="chillzone" && button.textContent!=="Chillzone" ? "universe" : key,x,y,color,false);
    ctx.textAlign="left";
    ctx.fillStyle=hot ? ink : "#d9e8ff";
    ctx.font='560 12.5px Oxanium, "Segoe UI", sans-serif';
    const shortcut=button.dataset.key;
    outlinedText(ctx,button.textContent,r.x+33,y+.5,r.width-(shortcut?71:40));
    if (shortcut) {
      ctx.font='600 11px Oxanium, "Segoe UI", sans-serif';
      ctx.textAlign="right";
      ctx.fillStyle=hot ? cyan : soft;
      outlinedText(ctx,shortcut,r.right-10,y+.5);
    }
  }
  ctx.restore();
}

// Remove only the menu glass. Flight and particles already share the
// same sensor behind it, including outside this interaction area.
function inspectionFrame(ctx, games, time) {
  const {x,y,width:w,height:h}=games.layout();
  if (!w || !h) return;
  const trip=games.trip;
  const passage=trip?.dock===119 ? 1-Math.abs(2*trip.elapsed-1) : 0;
  ctx.save();
  ctx.translate(x+w/2,y+h/2);
  ctx.save();
  const pane=box(games.root);
  ctx.beginPath();
  ctx.rect(pane.x-x-w/2,-h/2-10,pane.width,h+20);
  ctx.clip();
  ctx.scale(w*.97,h*.5+10);
  ctx.globalCompositeOperation="destination-out";
  ctx.globalAlpha=1-Math.max(passage,games.scene.transition?.progress || 0);
  const fade=ctx.createRadialGradient(0,0,0,0,0,1);
  fade.addColorStop(0,"#000");
  fade.addColorStop(.58,"#000");
  fade.addColorStop(.77,"#000b");
  fade.addColorStop(.92,"#0002");
  fade.addColorStop(1,"#0000");
  ctx.fillStyle=fade;
  ctx.fillRect(-1,-1,2,2);
  ctx.restore();
  if (games.stage.matches(":focus-visible")) {
    for (const side of [-1,1]) for (let i=-7;i<=7;i++) {
      const t=i*.055;
      dot(ctx,side*w*.47*Math.cos(t),h*.46*Math.sin(t),1.25-Math.abs(t)*1.8,cyan);
    }
  }
  ctx.restore();
  impactReadout(ctx,games,time);
}

function impactReadout(ctx,games,time) {
  const {x,y,width:w,height:h}=box(games.readout);
  const t=games.impact;
  if (t<0) {
    for(const side of [-1,1]) {
      const a=x+w*.5+side*84, end=x+w*.5+side*(w*.5-8);
      const fade=gradient(ctx,a,0,end,0,[[0,"#86deff80"],[1,"#7191ed00"]]);
      line(ctx,fade,1,[a,y+h*.5],[end,y+h*.5]);
      dot(ctx,a,y+h*.5,1.35,cyan);
    }
    return;
  }
  const back=games.rewinding, hold=games.paused, contact=games.clock.contact;
  const phase=hold ? "Paused" : t<contact ? "Approach" :
    t<contact+.06 ? (back ? "Impact" : "Impact  1/8×") : t<contact+.60 ? "Shockwave" : "Debris";
  const tint=hold ? "#d9e3ff" : back ? "#c4abff" : t<contact ? cyan : "#ffc589";
  const elapsed=t.toFixed(2)+" s";
  if(games.timer.textContent!==elapsed) games.timer.textContent=elapsed;
  const a=x+8, b=x+w-8, mid=y+13, rail=y+h-6;
  ctx.save();
  ctx.font='600 12px Oxanium, sans-serif';
  ctx.textBaseline="middle";
  ctx.textAlign="left";
  ctx.fillStyle=tint;
  outlinedText(ctx,phase,a,mid,null,3);
  ctx.textAlign="center";
  ctx.fillStyle=ink;
  outlinedText(ctx,elapsed,x+w*.50,mid,w-178,3);
  const accent=back ? "#d7baff" : "#b3defd";
  ctx.fillStyle=accent;
  ctx.textAlign="right";
  outlinedText(ctx,back ? "Rewinding" : "Forward",b,mid,null,3);
  const dir=back ? -1 : 1;
  for(let i=0;i<2;i++){
    const dx=b-(back ? 72 : 60)+dir*i*5;
    ctx.globalAlpha=hold ? .68 : .72+.28*Math.cos(time*7-i*1.9);
    line(ctx,accent,1.6,[dx-dir*3,mid-3],[dx,mid],[dx-dir*3,mid+3]);
  }
  ctx.globalAlpha=1;
  // Keep the contact tick fixed as the playhead retraces the same path.
  const position=s=>s<=contact ? .18*s/contact :
    .18+.82*Math.log1p(5*(s-contact))/Math.log1p(5*(previewEnd-contact));
  const marker=a+(b-a)*position(contact), at=a+(b-a)*position(t);
  line(ctx,"#020611ed",4,[a,rail],[b,rail]);
  line(ctx,"#7394be91",1.3,[a,rail],[b,rail]);
  const beam=gradient(ctx,a,0,b,0,[[0,"#82defe"],[.18,tint],[1,back?"#bf8fff":"#ff9569"]]);
  line(ctx,beam,1.8,[a,rail],[at,rail]);
  for(let i=0;i<=36;i++){
    const px=a+i*(b-a)/36;
    dot(ctx,px,rail,i%6===0?1.5:.75,px<=at?tint:"#8eaaccad");
  }
  line(ctx,"#ffcc92",1.4,[marker,rail-4],[marker,rail+4]);
  for(let i=1;i<=6;i++){
    const px=at+(back?1:-1)*i*3.4;
    if(px<a||px>b)continue;
    ctx.globalAlpha=1-i/7;
    dot(ctx,px,rail,2.1,tint);
  }
  ctx.globalAlpha=1;
  dot(ctx,at,rail,6,tint+"33");
  dot(ctx,at,rail,4,"#08132a");
  dot(ctx,at,rail,3,tint);
  dot(ctx,at,rail,1.6,ink);
  ctx.restore();
}

// The glyphs share the same ink mask and particle sampling as the portals.
// The text pass places an outlined label in each button's lower half.
const symbols=Object.fromEntries(Object.entries({
  pause:"M-3 -5V5M3 -5V5",
  resume:"M-3 -6L6 0L-3 6Z",
  rotate:"M-6 2A7 7 0 1 1 5 5M-7 -3L-6 3L-1 0",
  restore:"M-7 -3A8 8 0 1 1 -7 4M-7 -8V-3H-2M0 -4V0L3 2",
  cancel:"M-5 -5L5 5M-5 5L5 -5",
  impact:"M-9 -2A7 7 0 1 0 2 9M-2 -6V-1M-2 6V11M-11 3H-6M2 3H7M-2 3L8 -7",
  return:"M-10 0H6Q11 0 11 5Q11 9 6 9H1M-4 -6L-10 0L-4 6",
  open:"M6 -2A8 8 0 1 1 -10 -2A8 8 0 1 1 6 -2ZM4 4L10 10M-6 -3L-2 -6L2 -3L0 2L-5 1Z",
  library:"M0 -6Q-5 -10 -10 -8V6Q-5 4 0 8Q5 4 10 6V-8Q5 -10 0 -6V8",
  launch:"M-5 1Q-1 -9 10 -10Q10 1 0 5ZM-4 -2L-10 -1L-12 3L-5 1M3 4L1 10L-3 12L0 5M5 -4A1.8 1.8 0 1 1 1.4 -4A1.8 1.8 0 1 1 5 -4"
}).map(([name,d])=>[name,new Path2D(d)]));

function inspectionAction(ctx,button,time,opacity) {
  const {x,y,width:w,height:h}=box(button);
  const key=button.dataset.asteroid;
  const kind=button.dataset.glyph || key;
  const hot=button.matches(":hover,:focus-visible");
  const color=key==="launch" ? "#6dffe4" : key==="return" ? "#c1abff" :
    key==="impact" ? "#ffbd83" : "#8ce9ff";
  const cx=x+w/2, cy=y+(h-18)*.5+Number(button.matches(":active"));
  ctx.save();
  ctx.translate(cx,cy);
  const glow=ctx.createRadialGradient(0,0,0,0,0,22);
  glow.addColorStop(0,color+(hot?"66":"33"));
  glow.addColorStop(1,color+"00");
  ctx.save();
  ctx.scale(w/45,.79);
  ctx.fillStyle=glow;
  ctx.globalAlpha=Math.min(1,opacity+.2);
  ctx.fillRect(-22,-22,44,44);
  ctx.restore();
  const angle=time*.94;
  for(const side of [-1,1]) {
    const length=Math.min(w*.33,54);
    const fade=gradient(ctx,18*side,0,side*length,0,[[0,color+(hot?"9f":"55")],[1,color+"00"]]);
    line(ctx,fade,1,[18*side,0],[side*length,0]);
    dot(ctx,side*(20+2*Math.cos(angle*2.4)),0,hot?1.45:1,color);
  }
  ctx.lineCap=ctx.lineJoin="round";
  if(key==="rotate"||kind==="restore") {
    for(let i=0;i<36;i++){
      const a=i*Math.PI/18+angle;
      dot(ctx,12*Math.cos(a),12*Math.sin(a),i%18===0?1.3:.56,color+(i%18===0?"ff":"bb"));
    }
  }
  if(kind==="launch")ctx.translate(.8*Math.sin(time*2.2),-.8*Math.sin(time*2.2));
  if(kind==="return")ctx.translate(-1.3*Math.sin(time*1.8),-1);
  ctx.strokeStyle="#030911ed";
  ctx.lineWidth=kind==="pause"?4.6:3.75;
  ctx.stroke(symbols[kind]);
  ctx.strokeStyle=hot ? ink : color;
  ctx.lineWidth=kind==="pause"?2.45:1.55;
  ctx.stroke(symbols[kind]);
  if(kind==="launch"){
    for(let i=0;i<12;i++){
      const f=(i/12+time*.88)%1, d=3.6+f*10;
      ctx.globalAlpha=1-f*f;
      dot(ctx,-d+Math.sin(7*i)*1.6,d+Math.cos(2*i)*1.5,1.33-f*.82,i%2?cyan:ink);
    }
  } else if(kind==="impact"){
    const d=Math.max(0,1-(time*.72%1)*1.5)*12;
    glint(ctx,-2+d,3-d,"#ffba74");
  } else if(kind==="return"){
    dot(ctx,7-15*((time*.6)%1),0,1.35,ink);
  } else if(kind==="open"){
    dot(ctx,-2+8*Math.cos(angle),-2+8*Math.sin(angle),1.4,ink);
  } else if(kind==="library"){
    dot(ctx,0,1+6*Math.sin(angle*2),1.25,ink);
  }
  ctx.restore();
  focus(ctx,button,13);
}

// The same mask is sampled into particles for the records, symbols and type.
const albumInk=["#72eaff","#c39bff","#ffb878","#70f4c0"];
const librarySymbols=Object.fromEntries(Object.entries({
  songBack:"M3 -6L-3 0L3 6",songNext:"M-3 -6L3 0L-3 6",
  now:"M0 -5.3A5.3 5.3 0 1 1 0 5.3A5.3 5.3 0 1 1 0 -5.3M0 -8V-4M0 4V8M-8 0H-4M4 0H8",
  download:"M0 -7V3M-4 -1L0 3L4 -1M-6 3V6H6V3",
  movie:"M-7 -5H2V5H-7ZM2 -1L7 -4V4L2 1",
  still:"M-7 -4H-3L-2 -6H2L3 -4H7V6H-7ZM3 1A3 3 0 1 1 -3 1A3 3 0 1 1 3 1",
  menus:"M-7 -5H7V5H-7ZM-3 -5V5M3 -5V5",
  tour:"M-6 6L0 -7L6 6L0 3ZM0 -2V2",
  electron:"M-6 -4C-3 -8 9 2 6 5S-9 0 -6 -4ZM-6 5C-9 2 3 -8 6 -4S-3 8 -6 5Z",
  burst:"M0 -7V-4M0 4V7M-7 0H-4M4 0H7M-5 -5L-3 -3M3 3L5 5M5 -5L3 -3M-3 3L-5 5",
  add:"M-5 0H5M0 -5V5",check:"M-6 0L-2 4L6 -5",
  confirm:"M-6 -4L0 -7L6 -4V0Q6 4 0 7Q-6 4 -6 0ZM-3 0L-1 2L3 -2",
  back:"M6 0H-6M-1 -5L-6 0L-1 5",
  note:"M-2 4V-5L5 -7V2M-2 -2L5 -4M-2 4a2 2 0 1 1 0 -.1M5 2a2 2 0 1 1 0 -.1",
  folder:"M-6 5V-5H-1L1 -3H6V5ZM-6 -1H6",
  shuffle:"M-6 -4H-4Q-2 -4 0 0T4 4H6L4 2M4 6L6 4M-6 4H-4L-2 2M2 -2L4 -4H6L4 -6M4 -2L6 -4",
  save:"M-6 -6H3L6 -3V6H-6ZM-3 -6V-2H2V-6M-3 6V1H3V6",
  import:"M-6 -1V6H6V-1M0 -7V2M-3 -1L0 2L3 -1",
  export:"M-6 -1V6H6V-1M0 2V-7M-3 -4L0 -7L3 -4",
  copy:"M-2 -2H6V6H-2ZM-4 2H-6V-6H2V-4",
  rename:"M-6 6L-5 2L3 -6L6 -3L-2 5ZM1 -4L4 -1",
  up:"M0 5V-5M-4 -1L0 -5L4 -1",down:"M0 -5V5M-4 1L0 5L4 1",
  remove:"M-5 -5L5 5M-5 5L5 -5"
}).map(([name,d])=>[name,new Path2D(d)]));

function record(ctx,cx,cy,album,time,scale) {
  album%=albumInk.length;
  const accent=albumInk[album];
  ctx.save();
  ctx.translate(cx,cy);
  ctx.scale(scale,scale);
  const a=time*.74+album*1.6;
  dot(ctx,0,0,16,accent+"2e");
  dot(ctx,0,0,15,"#030819");
  for(let i=0;i<5;i++) {
    const radius=14.75-2.02*i;
    ctx.beginPath();
    ctx.arc(0,0,radius,0,2*Math.PI);
    ctx.strokeStyle=i===0?"#ffe09ed6":accent+"56";
    ctx.lineWidth=i===0?1.12:.7;
    ctx.stroke();
    for(let j=0;j<2;j++) {
      const t=a+Math.PI*j+.055*i;
      ctx.beginPath();
      ctx.arc(0,0,radius,t,t+.52);
      ctx.strokeStyle=j?accent:"#ffdf9a";
      ctx.stroke();
    }
  }
  ctx.rotate([-.46,.75,-.91,.34][album]);
  for(let i=0;i<58;i++) {
    const angle=i*Math.PI/29+time*.55;
    const px=19*Math.cos(angle), py=6.5*Math.sin(angle);
    if(py<0 && Math.abs(px)<14) continue;
    dot(ctx,px,py,i%29===0?1.35:.63,i%29===0?ink:accent);
  }
  dot(ctx,0,0,5.5,accent+"9e");
  dot(ctx,0,0,3.8,accent);
  dot(ctx,0,0,1.8,"#101732");
  glint(ctx,14.7*Math.cos(a),14.7*Math.sin(a),accent);
  ctx.restore();
}

function libraryButton(ctx,button,time,opacity) {
  const {x,y,width:w,height:h}=box(button);
  const {library:kind,album,number,symbol}=button.dataset;
  const hot=button.matches(":enabled:is(:hover,:focus-visible)");
  const live=kind==="playing";
  const selected=button.getAttribute("aria-pressed")==="true";
  const active=hot || live || selected || symbol==="busy" || symbol==="confirm";
  const base=albumInk[Number(album)%albumInk.length] || (kind==="remove"?"#ffa499":kind==="folder"?"#baa8ff":cyan);
  const accent=active?"#ffdb93":symbol==="check"?"#83f5c5":base;
  const cy=y+h/2+Number(button.matches(":active"));
  const small=w<62;
  ctx.save();
  const fill=gradient(ctx,x,y,x+w,y+h,[[0,accent+(hot?"73":active?"59":"36")],[.6,"#08152bcd"],[1,accent+"22"]]);
  rounded(ctx,x+.5,y+.5,w-1,h-1,9,"#050d2287",null,opacity);
  rounded(ctx,x+.5,y+.5,w-1,h-1,9,fill,accent+(active?"be":"4c"),opacity);
  ctx.lineJoin=ctx.lineCap="round";
  if((kind==="still" || kind==="movie") && selected) {
    dot(ctx,x+w-15,cy,7.5,"#ffd78530");
    line(ctx,accent,1.65,[x+w-19,cy],[x+w-16,cy+3],[x+w-11,cy-3]);
  }
  if(kind==="album") {
    record(ctx,x+23,cy,Number(album),time,1);
    line(ctx,accent,1.35,[x+w-10,cy-3],[x+w-7,cy],[x+w-10,cy+3]);
  } else if(kind==="record") {
    record(ctx,x+17,cy,Number(album),time,.65);
  } else if(kind==="playing") {
    const playing=button.closest(".tools").dataset.playing==="yes";
    for(let i=0;i<5;i++) {
      const height=playing?2.1+4.4*Math.abs(Math.sin(time*4.6+i*1.5)):1.5;
      line(ctx,accent,1.6,[x+7+3*i,cy-height],[x+7+3*i,cy+height]);
    }
  } else if(kind!=="next") {
    if(number) {
      ctx.font='600 10.5px Oxanium, sans-serif';
      ctx.textAlign="center";
      ctx.textBaseline="middle";
      ctx.fillStyle=accent;
      outlinedText(ctx,number,x+14,cy,22,2);
    }
    const above=kind==="pack" || button.parentElement.classList.contains("queue-actions");
    const arrow=kind==="songBack" || kind==="songNext";
    const cx=above || arrow?x+w/2:number?x+w-15:x+(small?9:13);
    ctx.translate(cx,above?cy-9:cy);
    if(arrow && hot) ctx.translate((kind==="songBack"?-1:1)*1.5*Math.sin(time*4),0);
    if(symbol==="busy") {
      for(let i=0;i<12;i++){
        const a=time*4-i*.48;
        ctx.globalAlpha=1-i*.072;
        dot(ctx,6*Math.cos(a),6*Math.sin(a),1.05,accent);
      }
    } else {
      const path=librarySymbols[symbol||kind] || symbols[kind];
      const size=kind==="pack"?1.14:above || arrow?1:small?.74:kind==="restore"?.72:.9;
      ctx.scale(size,size);
      ctx.strokeStyle="#020811f2";
      ctx.lineWidth=3.5;
      ctx.stroke(path);
      ctx.strokeStyle=accent;
      ctx.lineWidth=1.55;
      ctx.stroke(path);
      if(symbol==="download" && !button.disabled) dot(ctx,0,-7+10*((time*.68)%1),1.18,ink);
      else if(kind==="now") dot(ctx,0,0,1.15+.3*Math.cos(time*3),ink);
      else if(hot || selected)
        dot(ctx,8*Math.cos(time*2),8*Math.sin(time*2),1.02,ink);
    }
  }
  ctx.restore();
  focus(ctx,button,9);
}

const backings = new WeakMap();
function panelGlass(panel, w, h) {
  let layer=backings.get(panel);
  if (layer && layer.width===w && layer.height===h) return layer;
  const style=getComputedStyle(panel);
  const depth=Math.max(parseFloat(style.paddingLeft),parseFloat(style.paddingRight))-10;
  layer=makeShade(h,w,depth);
  layer.depth=depth;
  backings.set(panel,layer);
  return layer;
}

function panelBackground(ctx, panel, opacity, time) {
  const { x, y, width, height } = box(panel);
  const passage=Number(panel.dataset.passage || 0);
  // Round the stationary header into a cap as the backing enters the portal.
  if(passage>0) {
    ctx.save();
    ctx.beginPath();
    const dock=Number(panel.dataset.dock);
    ctx.roundRect(x,y,width,dock,16*passage);
    ctx.rect(x,y+dock,width,height-dock);
    ctx.clip();
  }
  // Mirror the same sky-facing curve as Chillzone, never its labels or controls.
  const left=panel.id==="flight";
  const glass=panelGlass(panel,Math.round(width),Math.round(height));
  ctx.save();
  ctx.translate(left ? x+width : x,y);
  if (left) ctx.scale(-1,1);
  ctx.globalAlpha=opacity;
  ctx.drawImage(glass,0,0,width,height);
  ctx.globalAlpha=1;
  smoke(ctx,0,0,width,height,time,left ? 0 : 257);
  const edge=v=>4+arc(height,v)*glass.depth/165;
  const tint=gradient(ctx,0,0,0,height,[[0,"#87edff00"],[.18,"#84dbffa0"],[.51,"#93beff37"],[.8,"#ba99ff91"],[1,"#c1aeff00"]]);
  ctx.beginPath();
  for(let v=0;v<=height;v+=3) ctx.lineTo(edge(v),v);
  ctx.lineWidth=1.1;
  ctx.strokeStyle=tint;
  ctx.stroke();
  for(const [v,color] of [[125,"#78ebff"],[height-78,"#c6a7ff"]]) {
    dot(ctx,edge(v),v,6+.8*Math.cos(time*2+v),color+"25");
    dot(ctx,edge(v),v,2.7,color);
    dot(ctx,edge(v),v,1.3,ink);
  }
  ctx.restore();
  if(passage>0) ctx.restore();
  const bar=box(panel.querySelector(".menu-search"));
  separator(ctx,bar.x,y+76,bar.width);
  for (const button of panel.querySelectorAll(".portal,.page-portal")) portalState(ctx,button,opacity);
  if (!panel.querySelector(".quality-group")) return;
  const quality = box(panel.querySelector(".quality-group"));
  separator(ctx, quality.left, quality.bottom + 13, quality.width);
}

const qualityColors = { Low: "#ffb991", Medium: "#9ae7ba", High: "#80dfff", Ultra: "#bd8dff", Astronomical: "#ffca78" };
const mint = "#60fff2";

// Cache the orbit samples and equal-area sphere. Only their light and rotation change.
const orbitSamples = Array.from({length: 48}, (_, j) => {
  const angle = 2 * Math.PI * j / 48;
  return {x: Math.cos(angle), y: Math.sin(angle)};
});
const sphereSamples = Array.from({length: 110}, (_, j) => {
  const y = (2 * j + 1) / 110 - 1, r = Math.sqrt(1 - y * y), angle = j * 2.39996323;
  return {x: r * Math.cos(angle), y, z: r * Math.sin(angle), bright: j % 29 === 8};
});

function glint(ctx, x, y, color) {
  dot(ctx, x, y, 3.3, color + "38");
  dot(ctx, x, y, 2.1, color + "7a");
  dot(ctx, x, y, 1.4, "#fff");
}

function qualityIcon(ctx, name, cx, cy, time, bloom) {
  const accent = qualityColors[name];
  if (name === "Low") {
    const pulse = .5 + .5 * Math.cos(time * 2.4);
    for (let ray = 0; ray < 4; ray++) {
      const angle = time * .24 + ray * Math.PI / 2;
      const x = Math.cos(angle), y = Math.sin(angle);
      for (let k = 1; k <= 6; k++) {
        const r = k * (1.55 + .3 * pulse) + 1;
        ctx.globalAlpha = 1 - k * .12;
        dot(ctx, cx + r * x, cy + r * y, 1.15 - .1 * k, accent);
      }
    }
    ctx.globalAlpha = 1;
    dot(ctx, cx, cy, 5 + pulse + 2 * bloom, accent + "24");
    glint(ctx, cx, cy, accent);
    return;
  }
  if (name === "Astronomical") {
    const c = Math.cos(time * .29), s = Math.sin(time * .29);
    for (const p of sphereSamples) {
      const depth = .5 + .5 * (p.z * c - p.x * s);
      const x = cx + 15 * (p.x * c + p.z * s), y = cy + 15 * p.y;
      ctx.globalAlpha = .30 + .67 * depth;
      dot(ctx, x, y, .47 + .37 * depth, accent);
      if (p.bright) {
        ctx.globalAlpha = .24 * depth;
        dot(ctx, x, y, 2.6, accent);
        ctx.globalAlpha = .66 + .34 * depth;
        dot(ctx, x, y, 1.1, "#fff2da");
      }
    }
    ctx.globalAlpha = 1;
    return;
  }

  const medium = name === "Medium", ultra = name === "Ultra";
  const rx = medium ? 11 : ultra ? 17 : 16;
  const ry = medium ? 11 : ultra ? 5.4 : 5;
  const lanes = ultra ? 2 : 1;
  for (let lane = 0; lane < lanes; lane++) {
    const direction = lane === 1 ? -1 : 1;
    const tilt = direction * (ultra ? .44 : .35);
    const phase = direction * time * (.95 + .24 * lane) + lane * 2.1 + .9;
    const c = Math.cos(phase), s = Math.sin(phase);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    for (const p of orbitSamples) {
      const shine = .5 + .5 * (p.x * c + p.y * s);
      ctx.globalAlpha = .32 + .64 * shine;
      dot(ctx, rx * p.x, ry * p.y, .6 + .25 * shine, accent);
    }
    ctx.globalAlpha = 1;
    glint(ctx, rx * c, ry * s, accent);
    ctx.restore();
  }
  dot(ctx, cx, cy, 5 + 2 * bloom, accent + "1c");
  glint(ctx, cx, cy, accent);
}

// Parameterize the rim by arc length so the bead keeps its speed through corners.
function qualityRim(ctx, x, y, w, h, time, bloom) {
  const radius = 10, corner = Math.PI * radius / 2;
  const wide = w - 2 * radius, tall = h - 2 * radius;
  const half = wide + tall + 2 * corner, length = 2 * half;
  function particle(distance, size, color, alpha) {
    const opposite = distance >= half;
    const d = opposite ? distance - half : distance;
    let px, py;
    if (d < wide) {
      px = radius + d;
      py = 0;
    } else if (d < wide + corner) {
      const angle = (d - wide) / radius;
      px = w - radius + radius * Math.sin(angle);
      py = radius - radius * Math.cos(angle);
    } else if (d < wide + corner + tall) {
      px = w;
      py = radius + d - wide - corner;
    } else {
      const angle = (d - wide - corner - tall) / radius;
      px = w - radius + radius * Math.cos(angle);
      py = h - radius + radius * Math.sin(angle);
    }
    const u = x + (opposite ? w - px : px), v = y + (opposite ? h - py : py);
    ctx.globalAlpha = alpha;
    if (size) dot(ctx, u, v, size, color);
    else glint(ctx, u, v, color);
  }
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, w - 2, h - 2, radius - 1);
  ctx.strokeStyle = mint;
  ctx.globalAlpha = .13 + .29 * bloom;
  ctx.lineWidth = 2 + 3 * bloom;
  ctx.stroke();
  for (let j = 0; j < 136; j++) {
    const flicker = .5 + .5 * Math.sin(j * 7.3 + time * 2.4);
    particle(length * j / 136, .45 + .4 * flicker, "#dafffd", .32 + .6 * flicker);
  }
  const progress = (time * .21 % 1) * length;
  for (let j = 12; j > 0; j--) {
    const fade = 1 - j / 13;
    particle((progress - j * 1.65 + length) % length, .55 + fade, mint, fade);
  }
  particle(progress, 0, mint, 1);
}

function qualityTile(ctx, button, active, light, time, opacity) {
  const name = button.textContent;
  const {x, y, width, height} = box(button);
  const left = x + .6, top = y + .6, w = width - 1.2, h = height - 1.2;
  const hot = button.matches(":hover"), pressed = button.matches(":active");
  const bloom = active ? 1 - light : 0;
  ctx.save();
  rounded(ctx, left, top, w, h, 10, "#08142e", null, .76 * opacity);
  if (hot || pressed) rounded(ctx, left, top, w, h, 10, qualityColors[name], null, pressed ? .19 : .09);
  if (active) rounded(ctx, left, top, w, h, 10, "#0f9b9b", null, .20 + .18 * bloom);
  rounded(ctx, left, top, w, h, 10, null, active ? "#60fff2f2" : hot ? "#a8bdf5b8" : "#a8bdf573");
  const stacked = width < 110;
  if (stacked) {
    ctx.save();
    ctx.translate(x + width / 2, y + 20);
    ctx.scale(.8, .8);
    qualityIcon(ctx, name, 0, 0, time, bloom);
    ctx.restore();
  } else qualityIcon(ctx, name, x + (name === "Astronomical" ? 20 : 22), y + height / 2, time, bloom);
  ctx.font = stacked ? "600 10.5px Oxanium, sans-serif" : "600 11.8px Oxanium, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";
  if (stacked) outlinedText(ctx, name, x + width / 2, y + height - 11, width - 6);
  else outlinedText(ctx, name, x + width / 2 + 17, y + height / 2, width - 42);
  if (active) {
    qualityRim(ctx, left, top, w, h, time, bloom);
    const px = x + width - 10, py = y + 10;
    dot(ctx, px, py, 5.8, "#067e83");
    ctx.strokeStyle = "#60fff2eb";
    ctx.lineWidth = .9;
    ctx.stroke();
    ctx.lineCap = ctx.lineJoin = "round";
    line(ctx, "#fff", 1.45, [px - 2.9, py - .1], [px - .65, py + 1.95], [px + 2.9, py - 2.1]);
  }
  focus(ctx, button, 8, 2);
  ctx.restore();
}

function flightGuide(ctx, guide, flight, opacity) {
  const { x, y, width } = box(guide);
  separator(ctx, x, y - 8, width);
  const look = box(guide.querySelector(".look-mouse"));
  const lookInk = flight.looking ? cyan : soft;
  rounded(ctx, look.x + 2, look.y + 3, 13, 18, 5.5, null, lookInk);
  line(ctx, lookInk, 1.2, [look.x + 8.5, look.y + 6], [look.x + 8.5, look.y + 10]);
  for (const card of guide.querySelectorAll(".flight-keys")) {
    const rect = box(card);
    rounded(ctx, rect.x + .5, rect.y + .5, rect.width - 1, rect.height - 1, 9, "#0b1325", "#a8e6ff24", opacity);
  }
  for (const key of guide.querySelectorAll("kbd")) {
    const rect = box(key);
    const active = flight[key.dataset.flight];
    const accent = key.dataset.flight === "boost" ? "#ffd18a" : cyan;
    rounded(ctx, rect.x + .5, rect.y + .5, rect.width - 1, rect.height - 1, 5,
      active ? accent + "42" : "#1c2840", accent + (active ? "e6" : "40"), opacity);
    text(ctx, key, active ? ink : accent);
  }
  for (const label of guide.querySelectorAll("[data-particles]")) {
    text(ctx, label, label.parentElement.classList.contains("look-guide") ? lookInk : undefined);
  }
}

function slider(ctx, control, opacity) {
  const pill = box(control.querySelector("output"));
  const input = control.querySelector("input");
  const { x, y, width, height } = box(input);
  const hover = input.matches(":hover,:active,:focus-visible");
  const warm = control.classList.contains("warm");
  const first = warm ? "#ffd18a" : cyan;
  const last = warm ? "#ff8b7a" : "#9c8bff";
  const left = x + 7, span = width - 14, cy = y + height / 2;
  const fill = span * input.valueAsNumber / Number(input.max);
  const thumb = left + fill;
  // Signed controls fill from the centre: negative to the left, positive to
  // the right, with zero at the middle tick.
  const bipolar = control.classList.contains("bipolar");
  const zero = left + span * .5;
  const start = bipolar ? Math.min(zero, thumb) : left;
  const end = bipolar ? Math.max(zero, thumb) : thumb;
  rounded(ctx, pill.x, pill.y, pill.width, pill.height, 6.5, hover ? "#ffffff12" : "#ffffff0d", hover ? "#ffffff21" : "#ffffff12", opacity);
  rounded(ctx, left, cy - 2, span, 4, 2, hover ? "#ffffff1d" : "#ffffff18");
  rounded(ctx, left, cy + 1, span, 1, .5, "#00000033");
  if (end > start + .5) {
    const ramp = gradient(ctx, left, cy, left + span, cy, [[0, first+"f5"], [1, last+"f5"]]);
    rounded(ctx, start, cy - 2, end - start, 4, 2, ramp);
  }
  if (bipolar) line(ctx, "#ffffff3d", 1, [zero, cy - 5], [zero, cy + 5]);
  dot(ctx, thumb, cy, 10.5, first + (hover ? "42" : "1a"));
  ctx.beginPath();
  ctx.arc(thumb,cy,9.2,0,Math.PI*2);
  ctx.strokeStyle = first + (hover ? "c2" : "5c");
  ctx.lineWidth = 1.15;
  ctx.stroke();
  dot(ctx, thumb, cy, hover ? 6.7 : 6.2, "#f8fbfffa");
  ctx.beginPath();
  ctx.ellipse(thumb-1.5,cy-1.8,1.8,1.2,0,0,Math.PI*2);
  ctx.fillStyle = "#ffffffe6";
  ctx.fill();
  if (input.matches(":focus-visible")) {
    ctx.beginPath();
    ctx.arc(thumb,cy,12,0,Math.PI*2);
    ctx.strokeStyle=first;
    ctx.lineWidth=1.5;
    ctx.stroke();
  }
}

function panelButton(ctx, button, opacity) {
  const { x, width, height } = box(button);
  const hover = button.matches(":hover");
  const pressed = button.matches(":active");
  const y = box(button).y + Number(pressed);
  if (button.classList.contains("capture")) {
    const shades = pressed ? ["#3289ff", "#5082ff", "#7f64ff"] : hover
      ? ["#519fff", "#6f9aff", "#9e77ff"] : ["#3f92ff", "#5d8cff", "#8c6cff"];
    const fill = gradient(ctx, x, y, x + width, y, [[0, shades[0]], [.5, shades[1]], [1, shades[2]]]);
    rounded(ctx, x, y, width, height, 12, fill, "#ffffff3d", opacity);
    line(ctx, "#ffffff2e", 1, [x + 14, y + 1.2], [x + width - 14, y + 1.2]);
  } else if (button.dataset.outline) {
    const selected = button.getAttribute("aria-pressed") === "true" ||
      (button.dataset.asteroid === "impact" && button.getAttribute("aria-disabled") === "true");
    rounded(ctx, x, y, width, height, 8, hover ? "#ffffff30" : "#ffffff14",
      button.dataset.outline + (selected ? "f0" : "38"), opacity);
  } else {
    rounded(ctx, x, y, width, height, 10, button.getAttribute("aria-pressed")==="true" ? "#438cff65" : pressed ? "#ffffff1f" : hover ? "#ffffff18" : "#ffffff0a", hover ? "#ffffff30" : "#ffffff16", opacity);
  }
  focus(ctx, button, button.classList.contains("capture") ? 10 : 8);
  const icon = button.querySelector("svg");
  if (icon) vectorIcon(ctx, icon, button.classList.contains("reset") ? soft : "#fff");
}

const musicIcons = Object.fromEntries(Object.entries({
  previous: "M-4 -4v8M3 -4l-5 4 5 4",
  play: "M-3 -4l7 4-7 4z",
  pause: "M-2 -4v8M2 -4v8",
  next: "M4 -4v8M-3 -4l5 4-5 4",
  sound: "M-5 -2h3l3 -3v10l-3 -3h-3zM4 -2l2 2-2 2",
  muted: "M-5 -2h3l3 -3v10l-3 -3h-3zM4 -2l2 4",
  repeat: "M-4 -3h8l-2 -2M4 -3l-2 2M4 3h-8l2 2M-4 3l2 -2",
}).map(([name, path]) => [name, new Path2D(path)]));

export class ParticleInterface {
  constructor(main) {
    this.main = main;
    this.canvas = document.createElement("canvas");
    this.context = this.canvas.getContext("2d");
    this.title = main.querySelector(".titlebar");
    this.chrome = main.querySelector(".interface");
    this.scrollbars = ["horizontal","vertical"].map((axis,i)=>{
      const bar=document.createElement("input");
      bar.type="range";
      bar.className="view-scroll "+axis;
      bar.setAttribute("aria-label",i ? "Scroll vertically" : "Scroll horizontally");
      bar.hidden=true;
      bar.oninput=()=>{ document.body[i ? "scrollTop" : "scrollLeft"]=bar.valueAsNumber; };
      main.append(bar);
      return bar;
    });
    this.universe = main.querySelector("#generator");
    this.zone = main.querySelector("#chillzone");
    this.music = new Music(main.querySelector("#music"));
    const url = new URL("/chillzone", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    this.chillzone = new Chillzone(this.zone, url);
    this.menu = "universe";
    this.positions = new WeakMap();
  }

  revealRight() {
    document.body.scrollTo(document.body.scrollWidth,document.body.scrollTop);
  }

  select(menu, reduced) {
    if (!this.chrome.hidden) this.revealRight();
    if (reduced) {
      this.transition = this.travel = null;
      this.zone.inert = this.universe.inert = this.games.root.inert = false;
      if (this.menu !== menu) this.swap(menu);
      return;
    }
    if (this.transition) {
      if (this.transition.next !== menu) {
        // A third destination can replace the incoming deck without rewinding
        // the departure. Reverse only when returning to the deck on screen.
        if (menu === this.menu || this.transition.next === this.menu)
          this.transition.elapsed = 2-this.transition.elapsed;
        this.transition.next = menu;
      }
      return;
    }
    if (menu === this.menu) return;
    this.transition = { elapsed:0, last:performance.now(), next:menu };
    this.zone.inert = this.universe.inert = this.games.root.inert = true;
  }

  swap(menu) {
    if (this.menu === "chillzone") this.chillzone.close();
    if (this.games.active) this.games.leave();
    if (this.menu === "games" || menu === "games") this.panels.shareRight(menu === "games");
    this.menu = menu;
    this.games.button.dataset.tip = menu === "games" ? "Close Games" : "Games";
    this.zone.hidden = menu !== "chillzone";
    this.universe.hidden = menu !== "universe";
    this.games.root.hidden = menu !== "games";
    if (!this.zone.hidden) this.chillzone.open();
    for (const name of ["chillzone","universe","games"])
      this.title.querySelector('[data-action="' + name + '"]').setAttribute("aria-pressed", String(menu === name));
  }

  updateTransition(reduced, rockReady, folded = true) {
    this.travel = null;
    const transfer=this.transition;
    if (!transfer) return;
    const {next}=transfer;
    const now=performance.now(), dt=Math.max(0,now-transfer.last);
    transfer.last=now;
    // Each half belongs to the panel on screen. Changing the destination
    // mid-flight must not change its dock, path or speed.
    const pace = this.music.settings.portalSpeed;
    const instant = reduced || !pace || this.chrome.hidden;
    // Long GPU frames or background tabs cannot spend the whole remaining
    // animation in one step. Cross the aperture on a frame of its own.
    let elapsed = instant ? 2 : transfer.elapsed + Math.min(1/12, dt * pace / 440);
    if (!instant && next === "games" && !this.games.active && globalThis.puvDesktop)
      elapsed = folded ? 1 : 0;
    if (elapsed >= 1) {
      if (this.menu !== next) {
        this.swap(next);
        if (!instant) elapsed = 1;
      }
      // The title and the rock leave the same point on the same frame.
      // Keep that point closed while first-use shaders and grains prepare.
      if (next === "games" && this.games.preview && !rockReady && !instant) elapsed = 1;
      if (elapsed >= 2) {
        this.transition = null;
        this.zone.inert = this.universe.inert = this.games.root.inert = false;
        return;
      }
    }
    this.zone.inert = this.universe.inert = this.games.root.inert = true;
    transfer.elapsed=elapsed;
    transfer.progress = Math.max(0, 1 - Math.abs(1 - elapsed));
  }

  measureTravel() {
    const zone = this.menu === "chillzone";
    const games = this.menu === "games";
    const panel = box(zone ? this.chillzone.controls : this.games.active ? this.games.root : this.universe);
    const button = box(games ? this.games.button : this.title.querySelector('[data-action="' + this.menu + '"]'));
    const clip = box(this.chrome);
    const pad = zone ? 0 : 13;
    // The Chillzone grip and guest audio control project above its top edge.
    const y = Math.max(clip.y, panel.y - (zone ? 15*panel.width/434 : pad));
    const height = Math.min(clip.bottom, panel.bottom + pad) - y;
    if (height <= 0) return;
    this.travel = { x: panel.x - pad, y, width: panel.width + 2 * pad, height, zone:games ? 2 : zone,
      xEnd: button.x + button.width / 2, yEnd: button.y + button.height / 2,
      progress: this.transition.progress * (games && this.transition.next === this.menu ? -1 : 1) };
  }

  move(element, target, dt) {
    const previous = this.positions.get(element) ?? target;
    const position = target + (previous - target) * Math.exp(-18 * dt);
    this.positions.set(element, position);
    return position;
  }

  // Lay out the first Games page and rasterize its glyphs in the existing
  // offscreen mask. The live menu selection, scroll and focus never change.
  warmGames(opacity) {
    const panel = this.games.root;
    if (!panel.hidden || this.chrome.hidden || this.menu !== "universe") return;
    this.context.save();
    panel.hidden = false;
    try {
      this.panels.position(panel);
      this.panel(panel, Infinity, null, opacity, 0);
    } finally {
      panel.hidden = true;
      this.context.restore();
    }
  }

  draw(width, height, time, dt, reduced, orbits, flight, opacity) {
    this.chillzone.videoPreview = null;
    this.electronBounds = null;
    resizeCanvas(this.canvas, width, height);
    const ctx = this.context;
    ctx.setTransform(width / this.main.clientWidth, 0, 0, height / this.main.clientHeight, 0, 0);
    ctx.clearRect(0, 0, this.main.clientWidth, this.main.clientHeight);
    if (this.viewer.active) {
      this.viewer.draw(ctx,reduced ? 0 : time,opacity);
      return this.canvas;
    }
    let hovered;
    if (!globalThis.puvDesktop && visible(this.title)) {
      drawMark(ctx, box(this.title.querySelector("#mark")), time);
      text(ctx, this.title.querySelector("h1 [data-particles]"), ink, 2.4);
      for (const link of this.title.querySelectorAll(".links > *")) {
        const hot = link.matches(":hover");
        if (hot) hovered = link;
        const rect = box(link);
        titleContour(ctx,rect,rect.width,hot,link.matches(":active"),false);
        text(ctx,link,null,2);
        focus(ctx,link,8);
      }
      for (const button of this.title.querySelectorAll(".action")) {
        const rect = box(button);
        const { x, y, width, height } = rect;
        const action = button.dataset.action;
        const hot = button.matches(":hover");
        if (hot) hovered = button;
        if (action === "still") line(ctx,"#ffffff1f",1,[x-9.5,y+7],[x-9.5,y+25]);
        const hidden = this.chrome.hidden;
        const games = action === "games" && (this.menu === "games" ||
          this.tour?.restore && this.tour.steps[this.tour.index]?.id === "games");
        const eye = action === "hide" && hidden;
        const panel = this.tour?.restore ? (this.zone.hidden ? "universe" : "chillzone") : this.menu;
        const selected = games || eye || (!hidden && action === panel);
        titleContour(ctx,rect,button.classList.contains("window-button") ? 38 : 36,
          hot,button.matches(":active"),games || eye);
        const tint = action === "universe" ? "#9c8bff" : cyan;
        const color = selected || (hot && (action === "games" || action === "still")) ? tint : hot ? ink : "#f2f6ffc2";
        titleIcon(ctx,action,x+width/2,y+height/2,color,hidden);
        focus(ctx, button);
      }
    }
    if (this.hotTitle !== hovered) {
      this.hotTitle = hovered;
      this.tipAt = performance.now() + 400;
    }
    if (visible(this.chrome)) {
      const clip = box(this.chrome);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, clip.y, this.main.clientWidth, clip.height);
      ctx.clip();
      const flightPanel=this.main.querySelector("#flight");
      const touring=this.guide && !this.guide.hidden && !this.tour.menusOnly;
      const speed=this.music.settings.portalSpeed;
      let roomFrame;
      if (visible(this.zone)) {
        const navigation=this.chillzone.advance(time,{
          speed:touring && speed ? Math.max(1,speed) : speed, animate:!reduced, pagePortals:true
        });
        const roomHeight=this.panels.position(this.zone);
        roomFrame=this.chillzone.measure(this.zone.clientWidth,roomHeight,navigation);
        roomFrame.height=this.zone.clientHeight; // The floating grid uses the whole stage.
      } else if (this.games.active) {
        this.panels.position(this.games.root);
      } else if (this.transition) this.panels.position(this.universe);
      if (this.transition) this.measureTravel();
      const roomGrid=roomFrame?.grid;
      const rightLesson=touring && this.guide.dataset.side==="1";
      const cover=rightLesson || !!roomGrid && box(this.zone).x-box(flightPanel).right<425;
      if (flightPanel.dataset.covered!==String(cover)) {
        flightPanel.dataset.covered=String(cover);
        if (!this.chrome.hidden) flightPanel.inert=cover;
      }
      for (const panel of this.chrome.querySelectorAll(".panel:not([hidden])"))
        if (globalThis.puvDesktop ? panel === this.games.root : panel===flightPanel ? !cover : !touring || rightLesson)
          this.panel(panel, reduced ? Infinity : dt, flight, opacity, reduced ? 0 : time);
      if (roomFrame) {
        const rect = box(this.zone);
        ctx.save();
        ctx.translate(rect.x, rect.y);
        const deck=box(this.main.querySelector("#flight"));
        const inGrid=this.chillzone.room.limit>1;
        const safeWidth=rect.x-deck.right-5;
        const space=inGrid && safeWidth<420 && !touring;
        const gridWidth=Math.max(0,space?rect.x-clip.left-12:touring?rect.x-box(this.guide).right-6:safeWidth);
        this.chillzone.render(ctx,roomFrame,time,opacity,{
          smoke,gridWidth,gridY:clip.top+8-rect.top,
          gridHeight:Math.min(rect.height-110,box(this.music.orbit).top-clip.top-16)
        });
        ctx.restore();
        // The camera grid is painted outside the panel. Give it its own
        // source rectangle so the flight controls between them stay put.
        const grid = this.chillzone.gridArea;
        if (grid && this.travel && this.transition) {
          this.travel.grid = {x:rect.x + grid.x, y:rect.y + grid.y, width:grid.width, height:grid.height};
        }
        if (!touring) this.panels.paint(ctx,this.zone,opacity,reduced?0:time);
      }
      if (!globalThis.puvDesktop && this.tour?.clip?.job?.electron!==false) this.drawMusic(reduced);
      ctx.restore();
    }
    if (!this.tour?.recording) for (const element of this.main.querySelectorAll(".toast:not(#error)")) {
      if (!visible(element)) continue;
      const { x, y, width, height } = box(element);
      ctx.globalAlpha = opacity;
      rounded(ctx, x, y, width, height, 14, "#0c1428");
      ctx.globalAlpha = 1;
      rounded(ctx, x, y, width, height, 14, null, "#9bd8ff70");
      for (const button of element.querySelectorAll("button")) panelButton(ctx, button, opacity);
      for (const node of element.querySelectorAll("[data-particles]")) text(ctx, node);
    }
    if(this.guide && !this.guide.hidden) {
      const card=this.guide, recording=this.tour.recording;
      if(!this.tour.menusOnly) {
        // In an exported clip the guide ends directly below its progress bar.
        const b=box(card), rail=box(this.tour.track);
        const height = recording ? rail.bottom - b.top + 15 : b.height;
        rounded(ctx,b.x,b.y,b.width,height,16,"#071426f5",null,Math.min(.99,opacity+.38));
        smoke(ctx,b.x,b.y,b.width,height,reduced?0:time,143);
        rounded(ctx,b.x,b.y,b.width,height,16,null,"#92e9ff70");
        text(ctx,card.firstChild,cyan,2.4);
        const help=card.children[1], area=box(help);
        ctx.font='540 12px Oxanium,"Segoe UI",sans-serif';
        ctx.textAlign="left";ctx.textBaseline="middle";
        ctx.fillStyle=ink;
        let y=area.y+8, line="";
        for(const word of help.textContent.split(" ")) {
          if(ctx.measureText(line+word).width>area.width) {
            outlinedText(ctx,line,area.x,y);line="";y+=16;
          }
          line+=word+" ";
        }
        outlinedText(ctx,line,area.x,y);
        rounded(ctx,rail.x,rail.y,rail.width,rail.height,1,"#a4b3ce44");
        const fill=rail.width*this.tour.progress;
        if(fill>1) rounded(ctx,rail.x,rail.y,fill,rail.height,1,cyan);
      }
      for(const button of card.querySelectorAll("button")) {
        if (!visible(button)) continue;
        panelButton(ctx,button,.9);
        if (recording) {
          const r = box(button);
          this.tour.cancelBounds = {x:r.x-5,y:r.y-5,width:r.width+10,height:r.height+10};
        }
        text(ctx,button.firstChild,button.disabled?soft:ink);
      }
    }
    orbits?.draw(ctx);
    if (hovered && !this.tour?.recording && performance.now() >= this.tipAt)
      titleTip(ctx,hovered,this.main.clientWidth,opacity);
    this.drawScrollbars();
    if (!this.quick.root.hidden) shortcuts(ctx,this.quick.root,reduced ? 0 : time,opacity);
    return this.canvas;
  }

  frameElectron(reduced, dt) {
    this.electronFrame = this.music.orbitFrame(reduced, dt);
  }

  drawMusic(reduced) {
    const music = this.music, ctx = this.context;
    const orbit = box(music.orbit);
    this.electronBounds = orbit;
    if (!this.electronFrame) this.electronFrame = music.orbitFrame(reduced);
    const cx = orbit.x + orbit.width / 2;
    const status = music.updateControls();
    const recorded = this.tour?.clip?.songProgress;

    for (const button of music.host.querySelectorAll("button")) {
      const bounds = box(button), icon = recorded!=null && button===music.playButton ? "pause" : button.dataset.icon;
      const active = button.matches(":hover,:focus-visible");
      const x = icon === "repeat" ? bounds.x + 12 : bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      const color = (icon === "repeat" && music.repeat) || icon === "pause" || icon === "play" ? cyan :
        icon === "muted" ? "#ffaa9b" : soft;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = "#030916dd";
      ctx.lineWidth = 3.2;
      ctx.stroke(musicIcons[icon]);
      ctx.strokeStyle = active ? ink : color;
      ctx.lineWidth = active ? 1.65 : 1.35;
      ctx.stroke(musicIcons[icon]);
      if (icon === "repeat") {
        ctx.font = "600 12.5px Oxanium, sans-serif";
        ctx.letterSpacing = "0.9px";
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        const mode = ["Off", "One", "All"][music.repeat];
        const labelX = bounds.x + 37.5 - x;
        ctx.fillStyle = active ? ink : color;
        outlinedText(ctx, mode, labelX, 0, null, 3);
      }
      if (active) {
        dot(ctx, -3, 9, .8, cyan);
        dot(ctx, 0, 9, 1, ink);
        dot(ctx, 3, 9, .8, cyan);
      }
      ctx.restore();
    }

    for (const control of [music.scrubber, music.level]) {
      const rail = box(control);
      const y = rail.y + rail.height / 2;
      const left = rail.x + 4, right = rail.right - 4;
      line(ctx, "#061120e6", 4, [left, y], [right, y]);
      line(ctx, "#526b8b", 1.6, [left, y], [right, y]);
      const progress=control===music.scrubber ? recorded : null;
      if (!control.disabled || progress!=null) {
        const thumb = left + (right - left) * (progress ?? control.valueAsNumber / Number(control.max));
        line(ctx, cyan, 1.8, [left, y], [thumb, y]);
        const hot = control.matches(":hover,:focus-visible");
        dot(ctx, thumb, y, hot ? 4.4 : 3.3, "#142643");
        dot(ctx, thumb, y, hot ? 3.1 : 2.4, hot ? cyan : ink);
        if (control.matches(":focus-visible")) rounded(ctx,thumb-6.5,y-6.5,13,13,6.5,null,cyan);
      }
    }
    if (status && !this.tour?.recording) {
      ctx.font = "600 11.5px Oxanium, monospace";
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillStyle = ink;
      outlinedText(ctx, status, cx, orbit.bottom - 9, null, 3);
    }
  }

  panel(panel, dt, flight, opacity, time) {
    const ctx = this.context;
    panelBackground(ctx, panel, opacity, time);
    this.panels.paint(ctx,panel,opacity,time);
    if (panel === this.games.root && this.games.preview) inspectionFrame(ctx,this.games,time);
    for (const field of panel.querySelectorAll('input[type="search"],input[type="text"]')) {
      const {x,y,width,height}=box(field);
      if (width <= 21 || height <= 0) continue;
      const active=field===document.activeElement;
      rounded(ctx,x,y,width,height,8,"#101a32",active?cyan:"#ffffff20",opacity);
      ctx.font='540 12px Oxanium,"Segoe UI",sans-serif';
      ctx.fillStyle=active?cyan:soft;
      ctx.textBaseline="middle";
      ctx.textAlign="left";
      const content=field.value || (active?"":field.placeholder);
      const position=field.selectionStart??content.length;
      const cursor=ctx.measureText(content.slice(0,position)).width;
      const end=field.selectionEnd===position ? cursor : ctx.measureText(content.slice(0,field.selectionEnd)).width;
      // Follow the real input's scroll and the moving end of a selection.
      // The particle mask keeps the font width and the one-pixel caret intact.
      const focus=field.selectionDirection==="backward" ? cursor : end;
      const scroll=active ? Math.max(0,focus-(width-21),Math.min(field.scrollLeft,focus)) : 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x+9,y,width-18,height);
      ctx.clip();
      ctx.translate(x+10-scroll,y+height/2);
      if(active && field.selectionEnd!==position) {
        ctx.fillStyle="#387ee673";
        ctx.fillRect(cursor,-9,end-cursor,18);
        ctx.fillStyle=cyan;
      } else if(active) ctx.fillRect(cursor,-7,1,14);
      outlinedText(ctx,content,0,0);
      ctx.restore();
    }
    for (const wheel of panel.querySelectorAll("canvas")) {
      const b=box(wheel);ctx.drawImage(wheel,b.x,b.y,b.width,b.height);
    }
    for (const control of panel.querySelectorAll(".toggle")) {
      const { x, y, width, height } = box(control.querySelector("i"));
      const active = this.move(control, Number(control.getAttribute("aria-checked") === "true"), dt);
      const eased = active * active * (3 - 2 * active);
      rounded(ctx, x, y + 2, width, height + 2, 12, "#0003", null, opacity);
      rounded(ctx, x, y, width, height, 12, control.matches(":hover") ? "#fff2" : "#ffffff1b", "#ffffff1a", opacity);
      if (eased > .01) {
        ctx.globalAlpha = eased;
        const glow = gradient(ctx, x, y, x + width, y, [[0, "#4b9bffe6"], [1, "#8f72ffe6"]]);
        rounded(ctx, x, y, width, height, 12, glow, "#bee3ff57", opacity);
        ctx.globalAlpha = 1;
      }
      const thumb = x + 12 + (width - 24) * eased;
      dot(ctx, thumb, y + height / 2 + .8, 8, "#0004");
      dot(ctx, thumb, y + height / 2, 8, eased > .5 ? "#fff" : "#e4ecfa");
      if (control.matches(":focus-visible")) rounded(ctx,x-2.5,y-2.5,width+5,height+5,15,null,cyan);
    }
    panel.querySelectorAll(".quality-grid button").forEach(button => {
      const active = button.getAttribute("aria-pressed") === "true";
      qualityTile(ctx, button, active, this.move(button, Number(active), dt), time, opacity);
    });
    for (const row of panel.querySelectorAll(".segment-row")) {
      const { x, y, width, height } = box(row);
      const buttons = Array.from(row.children);
      const selected = buttons.findIndex((button) => button.getAttribute("aria-pressed") === "true");
      const segment = (width - 6) / buttons.length;
      rounded(ctx, x, y, width, height, 10.5, "#ffffff0b", "#ffffff13", opacity);
      buttons.forEach((button, index) => {
        if (index !== selected && button.matches(":hover")) {
          rounded(ctx, x + 4 + index * segment, y + 4, segment - 2, height - 8, 7.5, "#ffffff0e", null, opacity);
        }
      });
      const knob = x + 3 + this.move(row, selected, dt) * segment;
      if (row.hasAttribute("data-standby")) {
        rounded(ctx,knob+.5,y+3.5,segment-1,height-7,7.5,"#b2d8ff21","#a5d6ff45",opacity);
      } else {
        rounded(ctx, knob - .5, y + 3, segment + 1, height - 5, 9, "#3d6bff29", null, opacity);
        const fill = gradient(ctx, knob, y + 3, knob + 6, y + height - 3, [[0, "#4e94ff7a"], [.55, "#4a6eea61"], [1, "#7659e857"]]);
        rounded(ctx, knob+.5, y + 3.5, segment-1, height - 7, 7.5, fill, "#a5d6ff7a", opacity);
      }
      for (const button of buttons) focus(ctx,button,7,1);
    }
    for (const control of panel.querySelectorAll(".slider")) slider(ctx, control, opacity);
    for (const button of panel.querySelectorAll(".panel-button")) {
      if (panel===this.games.root && (this.games.inspect.contains(button) || this.games.library.contains(button)))
        inspectionAction(ctx,button,time,opacity);
      else if(button.dataset.library) libraryButton(ctx,button,time,opacity);
      else panelButton(ctx,button,opacity);
    }
    for (const button of panel.querySelectorAll(".flight-actions button")) {
      const kind=button.dataset.action, b=box(button);
      if (kind==="reset") continue;
      const aimed=this.aim?.kind===kind && this.aim.until>performance.now();
      drawTarget(ctx,kind,{x:b.x,y:b.y+4,width:b.width,height:40},time,opacity,button.matches(":hover,:focus-visible"),aimed);
    }
    const guide = panel.querySelector(".flight-guide");
    if (guide) flightGuide(ctx, guide, flight, opacity);
    for (const node of panel.querySelectorAll("[data-particles]")) {
      if (!guide?.contains(node)) text(ctx, node);
    }
  }

  // Match the native range hit area to the thumb painted in the particle mask.
  drawScrollbars() {
    const view=document.body, ctx=this.context;
    for (const [vertical,bar] of this.scrollbars.entries()) {
      const size=vertical ? view.clientHeight : view.clientWidth;
      const full=vertical ? view.scrollHeight : view.scrollWidth;
      const hidden=this.chrome.hidden || this.tour?.recording || full<=size;
      if (hidden!==bar.hidden) bar.hidden=hidden;
      if (hidden) continue;
      const pos=vertical ? view.scrollTop : view.scrollLeft;
      const b=box(bar), length=vertical ? b.height : b.width;
      const thumb=Math.min(length,Math.max(28,length*size/full));
      if (bar.max!==String(full-size)) bar.max=String(full-size);
      if (bar.valueAsNumber!==Math.round(pos)) bar.value=String(Math.round(pos));
      if (bar.style.getPropertyValue("--thumb")!==thumb+"px") bar.style.setProperty("--thumb",thumb+"px");
      const at=(length-thumb)*Math.max(0,Math.min(1,pos/(full-size)));
      const active=bar.matches(":hover,:focus-visible,:active");
      const draw=(offset,span,fill,border)=>{
        if (vertical) rounded(ctx,b.x+3.5,b.y+offset,7,span,3.5,fill,border);
        else rounded(ctx,b.x+offset,b.y+3.5,span,7,3.5,fill,border);
      };
      draw(0,length,"#0a1429de","#8199c658");
      draw(at,thumb,active?"#6cdbff":"#7088b8",active?"#ccf8ff":"#c7e4ffb0");
    }
  }
}
