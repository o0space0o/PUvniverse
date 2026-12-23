import { bounds } from "./Layout.js";
import { smoke } from "./Smoke.js";
import { outlinedText } from "./Shared/Chillzone.js";

// Reuse the room's decoder and subscriptions. Enlarging a view never
// publishes a device, switches pages or changes which cameras are pinned.
export class Viewer {
  constructor(scene, invalidate) {
    this.scene=scene;
    this.room=scene.chillzone.room;
    this.invalidate=invalidate;
    const root=this.root=document.createElement("section");
    root.id="feed";
    root.hidden=true;
    root.setAttribute("role","dialog");
    root.setAttribute("aria-label","Chillzone video");
    root.setAttribute("aria-modal","true");
    const stage=this.stage=document.createElement("div");
    const bar=this.bar=document.createElement("div");
    stage.className="feed-picture";
    bar.className="feed-controls";
    root.append(stage,bar);
    scene.main.append(root);
    const action=(title,run)=>{
      const button=document.createElement("button");
      button.type="button";
      button.textContent=title;
      button.onclick=run;
      bar.append(button);
      return button;
    };
    const range=(title,min,max,run)=>{
      const label=document.createElement("label");
      const input=document.createElement("input");
      label.append(title,input);
      input.type="range";
      input.min=min;
      input.max=max;
      input.setAttribute("aria-label",title);
      input.oninput=()=>{run?.(input.valueAsNumber); invalidate();};
      bar.append(label);
      return input;
    };
    this.master=action("Mute all",()=>this.room.playback());
    this.master.className="guest-audio";
    this.master.setAttribute("aria-keyshortcuts","M");
    this.size=range("Size",25,100);
    this.size.value=72;
    this.fit=action("Crop",()=>{this.crop=!this.crop;});
    this.sound=action("Unmute guest",()=>this.room.listen(this.room.voiceFor(this.publisher)));
    this.volume=range("Volume",0,100,v=>this.room.setVolume(this.publisher,v/100));
    this.mic=action("Mute mic",()=>{
      const track=this.microphone;
      if (track) track.enabled=!track.enabled;
    });
    this.fullscreen=action("Full screen",()=>this.toggle());
    this.stop=action("Stop watching",()=>{
      const key=this.key;
      this.close();
      if (key) {
        if (this.room.selected.includes(key)) this.room.watch(key);
      } else this.room.stop("visual");
    });
    this.back=action("Back",()=>this.close());
    stage.ondblclick=()=>this.toggle();
    // A guest can stop sharing audio while their volume slider has focus.
    // Keep shortcuts reachable even when that control disappears.
    window.addEventListener("keydown",e=>{
      if (!this.active || e.defaultPrevented) return;
      if (e.key==="Escape") this.full ? this.toggle() : this.close();
      else if ((e.key==="F11" || e.key.toLowerCase()==="f") && !e.ctrlKey && !e.metaKey) this.toggle();
      else if (e.key==="Tab") {
        const nodes=[...bar.querySelectorAll("button:enabled,input:enabled")].filter(n=>n.getClientRects().length);
        const index=nodes.indexOf(document.activeElement);
        const start=index<0 && e.shiftKey ? 0 : index;
        nodes[(start+nodes.length+(e.shiftKey?-1:1))%nodes.length].focus({preventScroll:true});
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    document.addEventListener("fullscreenchange",()=>{
      if (this.full && !document.fullscreenElement) this.restoreSize();
    });
  }

  get microphone() { return this.room.calls.get("mic")?.stream?.getAudioTracks()[0]; }
  get active() { return !this.root.hidden; }
  get player() {
    if (!this.key) return this.room.calls.get("visual")===this.local ? this.room.localVideo : null;
    return this.room.selected.includes(this.key) ? this.room.player(this.key) : null;
  }

  open(key, full) {
    this.key=key;
    this.local=this.room.calls.get("visual");
    if (!this.player) return;
    this.publisher=this.room.watched.find(s=>s.key===key)?.id;
    this.crop=false;
    this.volume.parentElement.hidden=!this.publisher;
    if (this.publisher) this.volume.value=Math.round(this.room.volume(this.publisher)*100);
    this.stop.textContent=key ? "Stop watching" : this.local.source==="screen" ? "Stop sharing" : "Stop camera";
    this.before=document.activeElement;
    this.scroll=[document.body.scrollLeft,document.body.scrollTop];
    this.scene.panels.end(true);
    this.scene.chrome.inert=this.scene.title.inert=true;
    this.root.hidden=false;
    this.back.focus({preventScroll:true});
    if (full) this.toggle();
    this.invalidate();
  }

  restoreSize() {
    this.full=this.ownsScreen=false;
    this.size.value=this.previousSize;
    this.invalidate();
  }

  toggle() {
    if (this.full) {
      if (this.ownsScreen && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
      this.restoreSize();
      return;
    }
    this.previousSize=this.size.value;
    this.size.value=100;
    this.full=true;
    if (!document.fullscreenElement && document.fullscreenEnabled) {
      this.ownsScreen=true;
      document.documentElement.requestFullscreen().then(()=>{
        if (!this.full && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
      },()=>{this.ownsScreen=false;});
    }
    this.invalidate();
  }

  close() {
    if (!this.active) return;
    if (this.full) this.toggle();
    this.root.hidden=true;
    this.scene.chrome.inert=this.scene.title.inert=false;
    document.body.scrollTo(...this.scroll);
    this.before?.focus({preventScroll:true});
    this.local=this.before=null;
    this.invalidate();
  }

  draw(ctx,time,opacity) {
    const video=this.player;
    if (!video || video.ended) { this.close(); return; }
    const mic=this.microphone;
    const voice=this.room.voiceFor(this.publisher);
    const audible=this.room.audible(voice);
    if (this.master.hidden!==!this.room.listening.size) this.master.hidden=!this.room.listening.size;
    if (this.sound.hidden!==!this.publisher) this.sound.hidden=!this.publisher;
    if (this.sound.disabled!==!voice) this.sound.disabled=!voice;
    if (this.volume.parentElement.hidden!==!voice) this.volume.parentElement.hidden=!voice;
    if (voice) {
      const percent=Math.round(this.room.volume(this.publisher)*100);
      if (this.volume.valueAsNumber!==percent) this.volume.value=percent;
    }
    for (const [b,label] of [[this.master,this.room.audioAction],[this.mic,mic?.enabled?"Mute mic":"Unmute mic"],
      [this.fit,this.crop?"Fit":"Crop"],[this.sound,!voice?"No audio":audible?"Mute guest":"Unmute guest"],
      [this.fullscreen,this.full?"Exit full screen":"Full screen"]]) {
      if (b.textContent!==label) b.textContent=label;
    }
    if (this.mic.hidden!==!mic) this.mic.hidden=!mic;
    const stage=bounds(this.stage), bar=bounds(this.bar);
    const scale=this.size.valueAsNumber/100;
    const w=stage.width*scale,h=stage.height*scale;
    ctx.save();
    ctx.fillStyle=this.full ? "#000" : "#01071791";
    ctx.fillRect(0,0,this.scene.main.clientWidth,this.scene.main.clientHeight);
    if (video.readyState>=2 && video.videoWidth && video.videoHeight && w>0 && h>0) {
      const factor=(this.crop?Math.max:Math.min)(w/video.videoWidth,h/video.videoHeight);
      const dw=video.videoWidth*factor,dh=video.videoHeight*factor;
      const width=Math.min(w,dw),height=Math.min(h,dh);
      const cx=stage.left+stage.width/2,cy=stage.top+stage.height/2;
      const x=cx-width/2,y=cy-height/2;
      const radius=Math.min(this.full && scale===1 ? .5 : 16,width/2,height/2);
      ctx.save();
      ctx.beginPath();ctx.roundRect(x,y,width,height,radius);
      ctx.clip();
      ctx.drawImage(video,cx-dw/2,cy-dh/2,dw,dh);
      if (!this.full || scale!==1) {
        ctx.strokeStyle="#95e6ffba";ctx.lineWidth=2;ctx.stroke();
      }
      ctx.restore();
      const m=ctx.getTransform();
      this.scene.chillzone.videoPreview={
        bounds:[x*m.a,y*m.d,(x+width)*m.a,(y+height)*m.d],radii:[radius*m.a,radius*m.d]
      };
    }
    ctx.beginPath();ctx.roundRect(bar.x,bar.y,bar.width,bar.height,17);
    ctx.fillStyle="#09172a";
    ctx.globalAlpha=Math.min(.99,opacity+.38);ctx.fill();ctx.globalAlpha=1;
    ctx.strokeStyle="#a5dfff77";ctx.stroke();
    ctx.save();ctx.clip();smoke(ctx,bar.x,bar.y,bar.width,bar.height,time,70);ctx.restore();
    ctx.textBaseline="middle";
    ctx.font='600 12px Oxanium, "Segoe UI", sans-serif';
    for (const node of this.bar.children) {
      if (node.hidden) continue;
      const control=node.querySelector("input")||node;
      const hot=control.matches(":focus-visible,:hover");
      const b=bounds(node),cy=b.y+b.height/2;
      ctx.beginPath();ctx.roundRect(b.x,b.y,b.width,b.height,10);
      ctx.fillStyle=hot?"#4a91d44d":"#213e6644";ctx.fill();
      ctx.strokeStyle=hot?"#95efff":"#b9daff2c";ctx.stroke();
      if (node===control) {
        ctx.textAlign="center";
        ctx.fillStyle=node===this.master?"#8cefff":node===this.stop?"#ffbda9":hot?"#90efff":"#f2f6ff";
        outlinedText(ctx,node.textContent,b.x+b.width/2,cy+.5,b.width-12,2.4);
      } else {
        const r=bounds(control);
        ctx.textAlign="left";ctx.fillStyle="#d8efff";
        outlinedText(ctx,node.firstChild.data+" "+control.value+"%",b.x+8,cy+.5,r.x-b.x-14,2.4);
        const x=r.left+6,ratio=(control.valueAsNumber-Number(control.min))/(Number(control.max)-Number(control.min));
        const n=ratio*(r.width-12);
        ctx.fillStyle="#46557a";ctx.fillRect(x,cy-1.5,r.width-12,3);
        ctx.fillStyle="#83edff";ctx.fillRect(x,cy-1.5,n,3);
        ctx.beginPath();ctx.arc(x+n,cy,5,0,Math.PI*2);ctx.fill();
      }
    }
    ctx.restore();
  }
}
