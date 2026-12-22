import { action, group, ink } from "./Portals.js";
import { field } from "./Files.js";

const presets=["Nursery","Verdant","Ember","Adaptive","Deep blue","Glacier","Violet","Custom"];
const channels=["Cool","Pale","Warm","Accent"];
const hex=c=>c.toString(16).padStart(6,"0").toUpperCase();
const reset=[0x2149ff,0xaedfff,0xff963a,0xff4180];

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

export function colors(s,body,refresh,show,invalidate,state) {
  const snapshot=()=>({palette:s.palette,colors:s.colors.slice(),vary:s.vary});
  state.before??=snapshot();
  state.slot??=0;
  const grid=group(body,4);
  const buttons=presets.map((name,i)=>action(grid,name,()=>{s.palette=i;paint();}));
  const row=group(body,4);
  const channelsUI=channels.map((name,i)=>action(row,name,()=>{state.slot=i;refresh();}));
  let [h,sat,v]=coordinates(s.colors[state.slot]);
  const surface=document.createElement("canvas");
  surface.width=540;
  surface.height=184;
  surface.className="color-field";
  surface.setAttribute("aria-label","Hue and saturation wheel, brightness and four channel swatches");
  body.append(surface);
  const ctx=surface.getContext("2d");
  ctx.scale(2,2);
  const tau=Math.PI*2;
  const form=group(body,3);
  const code=field(form,"Hex color",hex(s.colors[state.slot]),7,text=>{
    if (/^#?[a-f0-9]{6}$/i.test(text)) {
      s.colors[state.slot]=parseInt(text.replace("#",""),16);
      s.palette=7;
      [h,sat,v]=coordinates(s.colors[state.slot]);
      paint();
    }
  });
  code.onblur=()=>{code.value=hex(s.colors[state.slot]);};
  const variation=action(form,"Region tint",()=>{s.vary=!s.vary;s.palette=7;paint();});
  action(form,"Reset",()=>{Object.assign(s,{colors:reset.slice(),palette:3,vary:false});refresh();});
  const tools=group(body,2);
  action(tools,"Save",()=>{
    try {
      localStorage.setItem("PUvniverse palette",JSON.stringify(snapshot()));
      state.before=snapshot();
      show("Colors saved on this device");
    } catch {show("Cannot save colors here");}
  });
  action(tools,"Cancel",()=>{Object.assign(s,structuredClone(state.before));refresh();});

  function paint() {
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",i===s.palette));
    channelsUI.forEach((b,i)=>b.setAttribute("aria-pressed",i===state.slot));
    variation.setAttribute("aria-pressed",!!s.vary);
    ctx.clearRect(0,0,270,92);
    for(let y=-42;y<=42;y++) for(let x=-42;x<=42;x++) {
      const r=Math.hypot(x,y)/42;
      if(r<=1) {
        ctx.fillStyle="#"+hex(hsv(1+Math.atan2(y,x)/tau,r,1));
        ctx.fillRect(x+48,y+46,1,1);
      }
    }
    for(let x=0;x<=146;x++){
      ctx.fillStyle="#"+hex(hsv(h,sat,x/146));
      ctx.fillRect(112+x,56,1,17);
    }
    ctx.lineWidth=1.5;
    s.colors.forEach((c,i)=>{
      ctx.fillStyle="#"+hex(c);
      ctx.beginPath();
      ctx.roundRect(110+39*i,13,33,25,6);
      ctx.fill();
      ctx.strokeStyle=i===state.slot?"#ffffff":"#ffffff44";
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.arc(48+Math.cos(h*tau)*42*sat,46+Math.sin(h*tau)*42*sat,4,0,tau);
    ctx.moveTo(112+146*v,52);
    ctx.lineTo(112+146*v,77);
    ctx.lineWidth=3;ctx.strokeStyle="#000a";ctx.stroke();
    ctx.lineWidth=1.5;ctx.strokeStyle="#fff";ctx.stroke();
    invalidate();
  }
  let mode;
  surface.onpointerdown=surface.onpointermove=e=>{
    const b=surface.getBoundingClientRect();
    const x=(e.clientX-b.left)*270/b.width, y=(e.clientY-b.top)*92/b.height;
    if (e.type==="pointerdown") {
      if(x>=106 && y<44) {state.slot=Math.max(0,Math.min(3,Math.floor((x-106)/39)));refresh();return;}
      mode=x<100?"hue":"value";
      surface.setPointerCapture(e.pointerId);
    } else if(!surface.hasPointerCapture(e.pointerId)) return;
    if (mode==="hue") {
      h=(1+Math.atan2(y-46,x-48)/tau)%1;
      sat=Math.min(1,Math.hypot(x-48,y-46)/42);
    } else v=Math.max(0,Math.min(1,(x-112)/146));
    s.palette=7;
    s.colors[state.slot]=hsv(h,sat,v);
    code.value=hex(s.colors[state.slot]);
    paint();
  };
  paint();
}

export function restoreColors(s) {
  try {
    const saved=JSON.parse(localStorage.getItem("PUvniverse palette"));
    if (saved && presets[saved.palette] && Number.isInteger(saved.palette) && Array.isArray(saved.colors) &&
      saved.colors.length===4 && saved.colors.every(x=>Number.isInteger(x)&&x>=0&&x<=0xffffff))
      Object.assign(s,{palette:saved.palette,colors:saved.colors,vary:!!saved.vary});
  } catch { /* Storage can be disabled. */ }
}
