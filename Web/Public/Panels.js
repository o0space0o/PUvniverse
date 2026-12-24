import { bounds } from "./Layout.js";
import { outlinedText } from "./Shared/Chillzone.js";

// Drag offsets are relative to the center of each panel's side of the stage.
const hold = 350;
const clamp = (x, max, min = 0) => Math.max(min, Math.min(x, max));

// Travel one-to-one until the last few pixels. Only resist motion toward
// the boundary, so pulling back works even after a large pointer overshoot.
function move(value, delta, max) {
  if (!delta) return value;
  const distance = delta > 0 ? max - value : value;
  const zone = Math.min(48, max * .35);
  if (distance <= 0 || !zone) return value;
  const free = Math.max(0, distance - zone);
  if (Math.abs(delta) <= free) return value + delta;
  const left = Math.min(distance, zone) * Math.exp((free - Math.abs(delta)) / zone);
  return delta > 0 ? max - (left < 1 ? 0 : left) : left < 1 ? 0 : left;
}

export class Panels {
  constructor(scene, invalidate, clear) {
    this.scene = scene;
    this.invalidate = invalidate;
    this.clear = clear;
    this.items = new Map();
    const flight = this.flight = document.getElementById("flight");
    for (const host of [flight, scene.universe, scene.zone, scene.games.root]) {
      const room = host === scene.zone;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "move-grip";
      const name = room ? "Chillzone" : host === flight ? "flight" : host === scene.games.root ? "Games" : "universe";
      button.setAttribute("aria-label", "Hold to drag " + name + " menu");
      button.title = "Hold to drag · Arrow keys to move · Home to reset";
      if (room) scene.chillzone.controls.prepend(button);
      else host.querySelector(".menu-search").append(button);
      const item = { host, button, sign:host === flight ? 1 : -1, x:0, y:0, dx:0, dy:0 };
      this.items.set(host,item);
      host.addEventListener("pointerdown", e => {
        if (e.target !== button && e.target !== host && e.target !== scene.chillzone.controls) return;
        if (e.button !== 0 || !e.isPrimary || this.drag || scene.transition) return;
        const drag = this.drag = { item, id:e.pointerId, x:e.clientX, y:e.clientY,
          before:[item.x,item.y], start:performance.now(), active:false };
        button.setPointerCapture(e.pointerId);
        drag.timer = setTimeout(() => {
          drag.active = true;
          button.classList.add("held");
          this.clear();
          invalidate();
        },hold);
        invalidate();
      });
      button.onpointermove = e => {
        const d = this.drag;
        if (!d || d.id !== e.pointerId) return;
        const dx = e.clientX-d.x, dy = e.clientY-d.y;
        if (!d.active) {
          if (Math.hypot(dx,dy)>8) this.end(true);
          return;
        }
        d.x = e.clientX;
        d.y = e.clientY;
        item.fromDrag = true;
        item.dx += dx*item.sign;
        item.dy += dy;
      };
      button.onpointerup = e => {
        if (e.pointerId === this.drag?.id) this.end(false);
      };
      button.onpointercancel = button.onlostpointercapture = e => {
        if (e.pointerId === this.drag?.id) this.end(true);
      };
      button.onkeydown = e => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const step = e.shiftKey ? 32 : 10;
        const dx = Number(e.key==="ArrowRight") - Number(e.key==="ArrowLeft");
        const dy = Number(e.key==="ArrowDown") - Number(e.key==="ArrowUp");
        if (!dx && !dy && e.key!=="Home") return;
        e.preventDefault();
        e.stopPropagation();
        if (this.drag) return;
        if (e.key==="Home") item.x = item.y = 0;
        else {
          item.dx += item.sign * dx * step;
          item.dy += dy * step;
        }
        this.clear();
        invalidate();
      };
    }
    window.addEventListener("blur",()=>this.end(true));
    window.addEventListener("resize",()=>this.end(true));
  }

  end(cancel) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    const item = d.item;
    clearTimeout(d.timer);
    if (cancel) {
      [item.x,item.y] = d.before;
      item.dx = item.dy = 0;
      item.fromDrag = false;
    }
    item.button.classList.remove("held");
    if (item.button.hasPointerCapture(d.id)) item.button.releasePointerCapture(d.id);
    this.invalidate();
  }

  reset() {
    this.end(true);
    for (const item of this.items.values()) {
      item.x = item.y = item.dx = item.dy = 0;
      item.fromDrag = false;
    }
    this.clear();
    this.invalidate();
  }

  shareRight(toGames) {
    const {universe, games} = this.scene;
    const from = this.items.get(toGames ? universe : games.root);
    const to = this.items.get(toGames ? games.root : universe);
    to.x = from.x;
    to.y = from.y;
  }

  // The guide temporarily uses the original composition. Retain the user's
  // chosen dock offsets across page swaps, hiding, resizing and recording.
  position(host) {
    const item = this.items.get(host);
    const {main, chrome, music, zone, chillzone} = this.scene;
    // The home pages define the anchor. Reserve the full settings and music
    // height even when a short search result is currently visible.
    let homeHeight = host === this.flight ? 452 : 507;
    let height = Math.max(540, host.offsetHeight);
    if (host === zone) {
      // The room can extend below its controls to fit messages or video.
      homeHeight = height = Math.min(648, 648 * zone.clientWidth / 434, zone.clientHeight);
    } else if (host === this.scene.games.root) {
      // Anchor the search field and the portal row to the full inspection
      // height even when shorter search results are showing.
      homeHeight = height = Math.min(784, chrome.clientHeight - 32);
      if (item.height !== height) {
        item.height = height;
        host.style.setProperty("--deck", height + "px");
      }
    }
    // Game fades also disable input, but must keep the original dock positions.
    const touring = this.scene.guide && !this.scene.guide.hidden && !this.scene.tour.menusOnly;
    if (this.drag?.item === item && (touring || host.inert || item.button.closest("[inert],[hidden]"))) this.end(true);
    const half = chrome.clientWidth / 2;
    const left = host === this.flight;
    const edge = left ? host.offsetLeft + host.offsetWidth : chrome.clientWidth - host.offsetLeft;
    const gutter = (main.clientWidth - chrome.clientWidth) / 2;
    const minX = -Math.max(0, gutter + edge - host.offsetWidth);
    const top = host.offsetTop;
    let maxX = Math.max(0, half - edge - 10);
    let maxY = Math.max(0, chrome.clientHeight - top - height - 12);
    // Keep the full menu below the title bar in a short window.
    const homeX = touring ? 0 : minX;
    const homeY = touring ? 0 : clamp((main.clientHeight - homeHeight) / 2 - chrome.offsetTop - top,maxY);
    let dx = homeX + (touring ? 0 : item.x);
    let dy = clamp(homeY + (touring ? 0 : item.y),maxY);
    const grid = !zone.hidden && chillzone.room.limit>1 &&
      (chillzone.page===1 || chillzone.room.watched.length || chillzone.gridTrip);
    if (grid) {
      const gap = zone.offsetLeft - this.flight.offsetLeft - this.flight.offsetWidth;
      if (gap>=425) maxX = Math.min(maxX,Math.floor((gap-425)/2));
    }
    // Leave clearance above the electron. At its side a panel can
    // slide along the orbit, then along the wider playback controls.
    const bottom = top + height + 10;
    const orbit = music.orbit;
    const xLimit = width => Math.max(0, half - edge - width/2 - 9);
    const restrict = (width,y) => {
      const xStop = xLimit(width);
      if (dx>xStop && bottom<=y) maxY=Math.min(maxY,y-bottom);
      if (bottom+dy>y) maxX=Math.min(maxX,xStop);
    };
    const y = music.host.offsetTop;
    restrict(orbit.offsetWidth,y);
    restrict(music.scrubber.offsetWidth,y+orbit.offsetHeight);
    dx = clamp(dx,maxX,minX);
    dy = clamp(dy,maxY);
    if (item.dx || item.dy) {
      // Resolve the vertical axis first, then recompute the available width
      // at that height, even for a diagonal jump across an entire frame.
      const active = item.fromDrag;
      dy = active ? move(dy,item.dy,maxY) : clamp(dy+item.dy,maxY);
      restrict(orbit.offsetWidth,y);
      restrict(music.scrubber.offsetWidth,y+orbit.offsetHeight);
      dx = clamp(dx,maxX,minX);
      // Slow down toward the center. The side edge is a firm stop.
      dx = active && item.dx > 0 && maxX > 0 ? move(dx,item.dx,maxX) : clamp(dx+item.dx,maxX,minX);
      item.x = dx - homeX;
      item.y = dy - homeY;
      item.dx = item.dy = 0;
    }
    item.fromDrag = false;
    if (touring) {
      const amount = host === this.flight ? this.demo || 0 : 0;
      dx = Math.min(maxX,74)*amount;
      dy = Math.min(maxY,32)*amount;
    }
    const x = dx === minX ? dx : Math.max(minX,Math.round(dx));
    const offset = x*item.sign+"px "+Math.round(dy)+"px";
    if (item.offset!==offset) {
      item.offset=offset;
      host.style.translate=offset;
    }
    if (host === zone) {
      // Grow below a dragged header, stopping before playback or the edge.
      let end = chrome.clientHeight - 12;
      if (dx > xLimit(orbit.offsetWidth)) end = Math.min(end, y-10);
      if (dx > xLimit(music.scrubber.offsetWidth)) end = Math.min(end, y+orbit.offsetHeight-10);
      return Math.min(zone.clientHeight, end-top-Math.round(dy));
    }
  }

  paint(ctx, host, opacity, time) {
    const {button} = this.items.get(host);
    if (button.closest("[hidden]")) return;
    const b = bounds(button);
    const drag = this.drag?.item.host===host ? this.drag : null;
    const hot = drag || button.matches(":hover,:focus-visible");
    const progress = drag ? Math.min(1,(performance.now()-drag.start)/hold) : 0;
    const active = drag?.active || (host === this.flight && this.demo > .02);
    const tint = active ? "#a2ffe4" : hot ? "#baf6ff" : "#c2d7f6";
    ctx.save();
    ctx.translate(b.left,b.top);
    ctx.scale(b.width/108,b.height/32);
    // Two comet trails fold into the star while held. Once captured, their
    // particles form four arrowheads without moving the label or hit area.
    const bed=ctx.createLinearGradient(0,0,108,0);
    bed.addColorStop(0,hot?"#04638f":"#204275");
    bed.addColorStop(.52,"#162441");
    bed.addColorStop(1,"#30235950");
    ctx.beginPath();
    ctx.roundRect(.5,.5,107,31,[16,10,16,10]);
    ctx.fillStyle = bed;
    ctx.globalAlpha=Math.min(.95,opacity+.13);
    ctx.fill();
    ctx.globalAlpha=1;
    ctx.strokeStyle = hot ? tint : "#95d4ff46";
    ctx.lineWidth=1;
    ctx.stroke();
    ctx.save();
    ctx.translate(17,16);
    const glow=ctx.createRadialGradient(0,0,0,0,0,13);
    glow.addColorStop(0,"#ecffff");
    glow.addColorStop(.22,active?"#59ffe2ac":"#75caff97");
    glow.addColorStop(1,"#544fff00");
    ctx.fillStyle=glow;
    ctx.fillRect(-13,-13,26,26);
    const grain=(x,y,r)=>{
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();
    };
    if (active) {
      ctx.fillStyle=tint;
      for (let i=0;i<4;i++) {
        ctx.rotate(Math.PI/2);
        for(let j=0;j<5;j++) grain(0,-3-1.8*j,.95);
        for(const sign of [-1,1]) for(let j=1;j<=2;j++) grain(sign*j*1.5,-10+j*1.5,.9);
      }
    } else {
      for(const sign of [-1,1]) {
        ctx.save();
        ctx.rotate(sign*.68+time*.23);
        for(let i=0;i<30;i++) {
          const a=time*sign*2.7+.208*i;
          ctx.globalAlpha=1-i/39;
          ctx.fillStyle=i<3?"#faffff":sign>0?"#a897ff":"#64f0ff";
          grain(Math.cos(a)*10.8*(1-.82*progress),Math.sin(a)*5*(1-.82*progress),i<3?1.18:.82);
        }
        ctx.restore();
      }
      ctx.fillStyle="#a2ffe4";
      for(let i=0;i<progress*34;i++) grain(Math.sin(i*.185)*12,-Math.cos(i*.185)*12,1);
    }
    ctx.fillStyle="#f2ffff";grain(0,0,1.8+progress*.4);
    ctx.restore();
    ctx.fillStyle=tint;
    ctx.font='600 11.5px Oxanium, "Segoe UI", sans-serif';
    ctx.textBaseline="middle";
    ctx.textAlign="center";
    outlinedText(ctx, active ? "Moving" : "Hold to drag", 66, 16.5, 68);
    ctx.restore();
  }
}
