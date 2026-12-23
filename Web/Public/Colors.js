import { action, group } from "./Portals.js";
import { choose, download, field } from "./Files.js";

const presets=["Nursery","Verdant","Ember","Adaptive","Deep blue","Glacier","Violet","Custom"];
const channels=["Cool","Pale","Warm","Accent"];
const hex=c=>c.toString(16).padStart(6,"0").toUpperCase();
const reset=[0x2149ff,0xaedfff,0xff963a,0xff4180];
const header="PUvniverse colors 1";

// The Windows palette format carries just the four channels, in display order.
function readPalette(text) {
  const [signature,...lines]=text.split(/\r?\n/);
  const values=lines.slice(0,4);
  if(signature!==header || values.length!==4 || values.some(v=>!/^[a-f0-9]{6}$/i.test(v)) ||
     lines.slice(4).some(v=>v.trim()))
    throw Error("Check palette file");
  return values.map(v=>parseInt(v,16));
}

function paletteFile(colors) {
  return [header,...colors.map(c=>hex(c).toLowerCase()),""].join("\n");
}

function hsv(h,s,v) {
  const part=n=>{
    const f=(h*6+n)%6;
    return Math.round(v*255*(1-s*Math.max(0,Math.min(f,4-f,1))));
  };
  return (part(5)<<16)|(part(3)<<8)|part(1);
}

function coordinates(rgb) {
  const r=rgb>>16,g=(rgb>>8)&255,b=rgb&255;
  const max=Math.max(r,g,b),delta=max-Math.min(r,g,b);
  const sector=max===r ? (g-b)/delta : max===g ? 2+(b-r)/delta : 4+(r-g)/delta;
  return [delta?(sector/6+1)%1:0,max?delta/max:0,max/255];
}

// Panel canvases are sampled into the same particle pass as the button labels.
function surface(parent,width,height) {
  const canvas=document.createElement("canvas");
  canvas.width=width*2;
  canvas.height=height*2;
  parent.append(canvas);
  const ctx=canvas.getContext("2d");
  ctx.scale(2,2);
  return ctx;
}

export function colors(s,body,_refresh,show,invalidate,state) {
  const snapshot=()=>({palette:s.palette,colors:s.colors.slice(),vary:s.vary});
  if(!s.touring) state.before=snapshot();
  state.slot??=0;
  const grid=group(body,4);
  const buttons=presets.map((name,i)=>{
    const button=action(grid,name,()=>{s.palette=i;paint();});
    button.dataset.outline="#7fe4ff";
    return button;
  });
  const row=group(body,4);
  row.classList.add("color-channels");
  const channelsUI=channels.map((name,i)=>action(row,name,()=>{state.slot=i;s.palette=7;paint();}));
  const strips=channelsUI.map(button=>surface(button,1,1));
  const editor=document.createElement("div");
  editor.className="color-editor";
  body.append(editor);
  const ctx=surface(editor,110,110);
  const wheel=ctx.canvas;
  wheel.setAttribute("aria-label","Hue and saturation wheel");
  const tau=Math.PI*2;
  for(let y=-54;y<=54;y+=2) for(let x=-54;x<=54;x+=2) {
    const r=Math.hypot(x,y)/55;
    if(r>1) continue;
    ctx.fillStyle="#"+hex(hsv(1+Math.atan2(y,x)/tau,r,1));
    ctx.beginPath();
    ctx.arc(x+55,y+55,1,0,tau);
    ctx.fill();
  }
  const swatch=surface(editor,128,27);
  const code=field(editor,"Hex color","",7,text=>{
    if (/^#?[a-f0-9]{6}$/i.test(text)) {
      s.colors[state.slot]=parseInt(text.replace("#",""),16);
      s.palette=7;
      paint();
    }
  });
  code.onblur=()=>{code.value="#"+hex(s.colors[state.slot]);invalidate();};
  code.onkeydown=e=>{if(e.key==="Enter") code.blur();};
  const rail=surface(editor,128,26);
  const brightness=document.createElement("input");
  brightness.type="range";
  brightness.min=1;
  brightness.max=255;
  brightness.setAttribute("aria-label","Brightness");
  editor.append(brightness);
  brightness.onfocus=brightness.onblur=()=>paint();
  brightness.oninput=()=>{
    const [h,sat]=coordinates(s.colors[state.slot]);
    s.colors[state.slot]=hsv(h,sat,brightness.valueAsNumber/255);
    s.palette=7;
    paint();
  };
  wheel.onpointerdown=wheel.onpointermove=e=>{
    if(e.type==="pointerdown") {
      if(e.button!==0) return;
      wheel.setPointerCapture(e.pointerId);
    } else if(!wheel.hasPointerCapture(e.pointerId)) return;
    const b=wheel.getBoundingClientRect();
    const x=2*(e.clientX-b.left)/b.width-1, y=2*(e.clientY-b.top)/b.height-1;
    const value=coordinates(s.colors[state.slot])[2] || 1;
    s.colors[state.slot]=hsv(1+Math.atan2(y,x)/tau,Math.min(1,Math.hypot(x,y)),value);
    s.palette=7;
    paint();
  };
  const form=group(body,2);
  const variation=action(form,"Region tint",()=>{s.vary=!s.vary;s.palette=7;paint();});
  action(form,"Cancel",()=>{if(state.before) Object.assign(s,structuredClone(state.before));paint();});
  const tools=group(body,4);
  action(tools,"Keep",()=>{
    state.before=snapshot();
    show("Colors kept for this session");
  });
  action(tools,"Import",()=>choose(".puvcolors",false,async file=>{
    if(file.size>16384) throw Error("Check palette file");
    const colors=readPalette(await file.text());
    if(!body.isConnected || s.touring) return;
    s.colors=colors;
    s.palette=7;
    paint();
    show("Palette loaded");
  },show));
  action(tools,"Export",()=>{
    download("My palette.puvcolors",paletteFile(s.colors));
    show("Palette saved");
  });
  action(tools,"Reset",()=>{Object.assign(s,{colors:reset.slice(),palette:3,vary:false});paint();});

  function paint() {
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",i===s.palette));
    channelsUI.forEach((b,i)=>{
      b.setAttribute("aria-pressed",i===state.slot);
      b.dataset.outline="#"+hex(s.colors[i]);
      strips[i].fillStyle=b.dataset.outline;
      strips[i].fillRect(0,0,1,1);
    });
    variation.setAttribute("aria-pressed",!!s.vary);
    variation.firstChild.textContent=s.vary?"• Region tint":"Region tint";
    const color=s.colors[state.slot], v=coordinates(color)[2];
    if(document.activeElement!==code) code.value="#"+hex(color);
    swatch.clearRect(0,0,128,27);
    swatch.fillStyle="#"+hex(color);
    swatch.beginPath();
    swatch.roundRect(0,0,128,27,8);
    swatch.fill();
    brightness.value=Math.round(255*v);
    rail.clearRect(0,0,128,26);
    rail.fillStyle="#a4b3ce8c";
    rail.beginPath();
    rail.roundRect(5,11,118,4,2);
    rail.fill();
    rail.fillStyle=brightness.matches(":focus-visible")?"#7fe4ff":"#f2f6ff";
    rail.beginPath();
    rail.arc(5+118*v,13,5,0,tau);
    rail.fill();
    invalidate();
  }
  paint();
}
