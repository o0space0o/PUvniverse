import { Chillzone, outlinedText } from "./Chillzone.js";
import { smoke } from "./Smoke.js";
import { Viewer } from "./Viewer.js";

const bridge = window.chrome.webview;
const panel = new Chillzone(document.body, document.querySelector("meta[name=room]").content);
// The engine normally accepts clicks only on the visible particle controls.
// WebView2 can place its own chooser anywhere in the composition surface.
let picking = false;
let localCapture = "idle";
panel.room.picker = source => {
  picking = source !== "done";
  bridge.postMessage("picker " + source);
};
const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d", { willReadFrequently:true });
const motion = matchMedia("(prefers-reduced-motion: reduce)");
let pixels, size, frame;
let drawing=false, previous=0, opacity=.5, speed=1, gridLeft=0;
let demo=-2, demoTime=-1, pending=false;
const invalidate=()=>{ previous=0; };
const viewer=panel.viewer=new Viewer(panel,invalidate);

// Keep pointer capture with the real input surface. Both particle painting
// and hit testing use the same coordinates, including while orbiting a page.
const button=document.createElement("button");
button.type="button";
button.className="move-grip";
button.setAttribute("aria-label","Hold to drag Chillzone menu");
button.title="Hold to drag · Arrow keys to move · Home to reset";
panel.controls.prepend(button);
let drag, dockX=0, dockY=0, deltaX=0, deltaY=0, moved=false;
const hold=350;
function end(cancel) {
  if (!drag) return;
  const {id,timer,x0,y0}=drag;
  drag=null;
  clearTimeout(timer);
  if (cancel) {
    dockX=x0; dockY=y0;
    deltaX=deltaY=0;
    moved=false;
  }
  if(button.hasPointerCapture(id)) button.releasePointerCapture(id);
  invalidate();
}
function cancelDrag() {
  end(true);
  if (panel.drag) {
    const {id}=panel.drag;
    panel.drag=null;
    for (const tile of panel.buttons.values()) if (tile.hasPointerCapture(id)) tile.releasePointerCapture(id);
  }
}
function resetPosition() {
  end(true);
  dockX=dockY=deltaX=deltaY=0;
  moved=false;
  invalidate();
}
panel.controls.addEventListener("pointerdown",e=>{
  if ((e.target!==button && e.target!==panel.controls) || !e.isPrimary || e.button || drag) return;
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,x0:dockX,y0:dockY,start:performance.now()};
  button.setPointerCapture(e.pointerId);
  drag.timer=setTimeout(()=>{drag.active=true;invalidate();},hold);
  invalidate();
});
button.onpointermove=e=>{
  if (e.pointerId!==drag?.id) return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if (!drag.active) {
    if(Math.hypot(dx,dy)>8) end(true);
    return;
  }
  deltaX-=dx; deltaY+=dy;
  moved=true;
  drag.x=e.clientX; drag.y=e.clientY;
  invalidate();
};
button.onpointerup=e=>{if(e.pointerId===drag?.id) end(false);};
button.onpointercancel=button.onlostpointercapture=e=>{if(e.pointerId===drag?.id) end(true);};
button.onkeydown=e=>{
  if(e.ctrlKey || e.metaKey || e.altKey || drag) return;
  const dx=Number(e.key==="ArrowLeft")-Number(e.key==="ArrowRight");
  const dy=Number(e.key==="ArrowDown")-Number(e.key==="ArrowUp");
  if(e.key==="Home") resetPosition();
  else if(dx || dy) {
    deltaX+=dx*(e.shiftKey?32:10);
    deltaY+=dy*(e.shiftKey?32:10);
  } else return;
  e.stopPropagation();
  e.preventDefault();
  invalidate();
};

function advance(value,delta,max,min=0,resist=moved) {
  value=Math.max(min,Math.min(value,max));
  if(!resist || !delta) return Math.max(min,Math.min(value+delta,max));
  const distance=delta>0?max-value:value;
  const zone=Math.min(48,max*.35);
  if(!distance || !zone) return value;
  const free=Math.max(0,distance-zone);
  if(Math.abs(delta)<=free) return value+delta;
  const left=Math.min(distance,zone)*Math.exp((free-Math.abs(delta))/zone);
  return delta>0?max-(left<1?0:left):left<1?0:left;
}

function position(width,height,roomHeight,grid) {
  if(panel.controls.inert) end(true);
  const dockWidth=width-size.rightInset;
  const half=(dockWidth+12)/2, roomWidth=Math.min(434,half-152);
  // Keep the header fixed while pages, messages or camera feeds change.
  const top=30, panelHeight=Math.min(648,648*roomWidth/434,roomHeight), bottom=top+panelHeight+10;
  let maxX=Math.max(0,half-roomWidth-10), maxY=Math.max(0,height-bottom-2);
  const touring=demo>=-1;
  // The host starts below the 48-pixel title bar and inside the vertical gutters.
  const homeX=touring?0:-size.rightInset;
  const homeY=touring?0:Math.max(0,Math.min(maxY,(height-48-panelHeight)/2-top));
  const xStart=homeX+(touring?0:dockX);
  const yStart=Math.max(0,Math.min(maxY,homeY+(touring?0:dockY)));
  if (grid) maxX=Math.min(maxX,Math.max(0,dockWidth-roomWidth-gridLeft-420));
  const xLimit=span=>Math.max(0,half-roomWidth-span/2-9);
  const restrict=(span,y,x,dy)=>{
    const stop=xLimit(span);
    if(x>stop && bottom<=y) maxY=Math.min(maxY,y-bottom);
    if(bottom+dy>y) maxX=Math.min(maxX,stop);
  };
  restrict(size.orbit,height-59-size.orbit,xStart,yStart);
  restrict(292,height-59,xStart,yStart);
  const dy=advance(yStart,deltaY,maxY);
  restrict(size.orbit,height-59-size.orbit,xStart,dy);
  restrict(292,height-59,xStart,dy);
  const dx=advance(xStart,deltaX,maxX,-size.rightInset,moved && deltaX>0 && maxX>0);
  if (!touring && (deltaX || deltaY)) { dockX=dx-homeX; dockY=dy-homeY; }
  deltaX=deltaY=0;
  moved=false;
  const x = dx === -size.rightInset ? width-roomWidth : Math.round(dockWidth-roomWidth-dx);
  const y=top+Math.round(dy);
  let lowerEdge=height-12;
  if (dx>xLimit(size.orbit)) lowerEdge=Math.min(lowerEdge,height-69-size.orbit);
  if (dx>xLimit(292)) lowerEdge=Math.min(lowerEdge,height-69);
  return {x,y,available:Math.min(roomHeight,lowerEdge-y)};
}

function grip(opacity,time) {
    const b=button.getBoundingClientRect();
    const hot=drag || button.matches(":hover,:focus-visible");
    const progress=drag?Math.min(1,(performance.now()-drag.start)/hold):0;
    const active=drag?.active;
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

// Copy only the live mask's footprint over the shared WebView2 buffer. The
// WebView remains stationary during a drag, preserving pointer capture.
function startMask(x,y,width,height) {
  if(canvas.width!==width) canvas.width=width;
  if(canvas.height!==height) canvas.height=height;
  ctx.resetTransform();
  ctx.clearRect(0,0,width,height);
  ctx.setTransform(size.scale,0,0,size.scale,-x,-y);
}

function paint(now) {
  if(!pixels) return;
  if(demoTime<0) frame=requestAnimationFrame(paint);
  // Keep the host aware of local devices even between shared mask updates.
  if(demo===-2) {
    const state=panel.room.calls.size ? "sharing" : panel.room.request || panel.confirm?.publish ? "pending" : "idle";
    if(state!==localCapture) {
      localCapture=state;
      bridge.postMessage("capture "+state);
    }
  }
  const busy=viewer.active || drag || panel.trip || panel.gridTrip || panel.room.watched.length || panel.room.video.srcObject;
  if (drawing || viewer.active!==size.viewing || (demoTime<0 && now-previous<(busy?30:53))) return;
  pending=false;
  previous=now;
  const {width,height,scale,version}=size;
  const w=width/scale, h=height/scale, time=motion.matches?0:(demoTime>=0?demoTime:now)/1000;
  let grid=false, box=[0,0,0,0], gridBox=[0,0,0,0], cropX=0,cropY=0;
  panel.videoPreview=null;
  if(viewer.active) {
    panel.tiles=[];
    panel.gridPortal=panel.pagePortal=panel.portal=null;
    startMask(0,0,width,height);
    viewer.draw(ctx,time,opacity);
    if(!viewer.active) return;
  } else {
    const roomW=Math.min(434,(w-size.rightInset+12)/2-152);
    const roomH=size.narrow?Math.min(860,Math.max(540,h-72)):Math.min(h-46,860);
    const options={speed:demo>=-1 && speed?Math.max(1,speed):speed,
      animate:!motion.matches,pagePortals:true,smoke};
    const navigation=panel.advance(time,options);
    grid=navigation.grid;
    const {x,y,available}=position(w,h,roomH,grid);
    const measured=panel.measure(roomW,available,navigation);
    measured.height=roomH; // Keep the floating grid independent of panel travel.
    panel.controls.style.translate=x+"px "+y+"px";
    const left=x+measured.left, bottom=y+measured.h*measured.scale;
    box=[left,y-15*measured.scale,left+434*measured.scale,bottom];
    cropX=grid?0:Math.max(0,Math.floor(left*scale)-1);
    cropY=grid?0:Math.max(0,Math.floor(box[1]*scale)-1);
    const span=grid?width:Math.min(width-cropX,Math.ceil(434*measured.scale*scale)+3);
    const tall=grid?height:Math.min(height-cropY,Math.ceil((measured.h+15)*measured.scale*scale)+3);
    startMask(cropX,cropY,span,tall);
    ctx.save();
    ctx.translate(x,y);
    options.gridWidth=Math.max(0,x-gridLeft);
    options.gridY=8-y;
    options.gridHeight=Math.min(roomH-110,h-size.orbit-75);
    panel.render(ctx,measured,time,opacity,options);
    const area=panel.gridArea;
    if(area) gridBox=[x+area.x,y+area.y,x+area.x+area.width,y+area.y+area.height];
    ctx.restore();
    if(demo===-2) grip(opacity,time);
  }

  const field=p=>p?[...p.row,p.x,p.y,p.width,p.height,p.xEnd,p.yEnd,p.progress,p.zone]:Array(12).fill(0);
  const page=panel.pagePortal, entries=[];
  const {bounds=[0,0,0,0],radii=[0,0]}=panel.videoPreview??{};
  if(grid) for(const [id,b] of panel.buttons) {
    if(!b.hidden && id.startsWith("slot")) {
      const r=b.getBoundingClientRect();
      entries.push(r.left,r.top,r.right,r.bottom);
    }
  }
  const tiles=new Float32Array(48);
  panel.tiles.forEach((rect,i)=>tiles.set(rect,i*4));
  pixels.set(ctx.getImageData(0,0,canvas.width,canvas.height).data);
  drawing=true;
  bridge.postMessage(["frame",version,demoTime,cropX,cropY,canvas.width,canvas.height,...box,
    ...bounds,...radii,Number(grid),...gridBox,...field(panel.portal),...field(panel.gridPortal),
    ...(page?[...page.row,page.count]:[0,0,0,0,0]),...tiles,entries.length/4,...entries,
    ...(panel.gridPortal?.fixed.flat()??[])].join(" "));
}

function showDemo(page,animate=true) {
  demo=page;
  panel.showLesson(page,animate && !motion.matches);
  button.hidden=true;
  invalidate();
}

bridge.addEventListener("sharedbufferreceived",event=>{
  const resizing=!!pixels;
  if(pixels) bridge.releaseBuffer(pixels.buffer);
  pixels=new Uint8Array(event.getBuffer());
  size=event.additionalData;
  size.viewing=!!size.viewing;
  drawing=false;
  cancelDrag();
  if(size.demo>=-1) {
    if(!resizing || demo!==size.demo) showDemo(size.demo,resizing);
  } else if(!panel.room.active) panel.open();
  cancelAnimationFrame(frame);
  if(demoTime<0) frame=requestAnimationFrame(paint);
  else paint(performance.now());
});

function handleKey(key,fromHost=false) {
  if(key==="M") panel.room.playback();
  else if(viewer.active) {
    if (key==="ESCAPE" && !viewer.full) viewer.close();
    else if (["ESCAPE","F","F11"].includes(key)) viewer.toggle();
  } else if (key==="ESCAPE" && (drag || panel.drag)) cancelDrag();
  else if (!fromHost) bridge.postMessage("key "+key);
  invalidate();
}

bridge.addEventListener("message",event=>{
  const [type,...args]=event.data.split(" ");
  if(type==="layout") {
    const [percent,pace,left,full,orbit,narrow]=args.map(Number);
    opacity=Math.max(.2,Math.min(.8,percent/100));
    speed=pace/100;
    gridLeft=left;
    viewer.windowFull=!!full;
    if(size) { size.narrow=!!narrow; size.orbit=orbit; }
  } else if(type==="demo" && demo>=-1) showDemo(Number(args[0]));
  else if(type==="spread") panel.setSpread(args[0]==="on");
  else if(type==="time") {
    panel.demoTime=demoTime=Number(args[0]);
    cancelAnimationFrame(frame);
    pending=true;
  } else if(type==="ack") {
    if(size && Number(args[0])===size.version) drawing=false;
  } else if(type==="close") {
    cancelAnimationFrame(frame);
    cancelDrag();
    panel.close();
    localCapture="idle";
    if(pixels) bridge.releaseBuffer(pixels.buffer);
    pixels=null;
    // startMask restores the backing store when a new shared buffer arrives.
    canvas.width=canvas.height=0;
    demoTime=-1;
    panel.demoTime=undefined;
    pending=false;
  } else if(type==="retract") {
    cancelDrag();
    panel.maskHints();
    if (usesPanelKeys(document.activeElement)) document.activeElement.blur();
    invalidate();
  } else if(type==="key") handleKey(args[0],true);
  else if(type==="reset") resetPosition();
  else if(type==="cancel") cancelDrag();
  if(pending && !drawing) paint(performance.now());
});

const usesPanelKeys=element=>element===panel.entry || element===panel.search ||
  element===panel.ownHint || element===panel.findHint || (element instanceof Node && panel.liveControls.contains(element));
document.addEventListener("keydown",event=>{
  if(picking) return;
  if(event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  const key=event.key.toUpperCase();
  if (event.target.matches("input:not([type=range]),textarea")) return;
  if (!["M","F11","F12","F","P","R","TAB","ESCAPE"].includes(key)) return;
  if (viewer.active && key!=="M") return; // The viewer owns its focus loop and video shortcuts.
  if (key==="TAB" && panel.controls.contains(event.target)) return;
  event.preventDefault();
  handleKey(key);
});
panel.controls.addEventListener("focusin",event=>{
  if(usesPanelKeys(event.target) && !usesPanelKeys(event.relatedTarget)) bridge.postMessage("typing");
});
panel.controls.addEventListener("focusout",event=>{
  if(usesPanelKeys(event.target) && !usesPanelKeys(event.relatedTarget)) bridge.postMessage("idle");
});
window.addEventListener("blur",()=>{
  cancelDrag();
  if(usesPanelKeys(document.activeElement)) document.activeElement.blur();
});
document.addEventListener("contextmenu",event=>event.preventDefault());
await document.fonts.load('600 12px Oxanium');
bridge.postMessage("ready");
