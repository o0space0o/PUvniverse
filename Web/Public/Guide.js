import { GuideClip } from "./Video.js";
import { frameStage } from "./Layout.js";
import tour from "./Shared/Tour.js";
import controls from "./Shared/Controls.js";
import hints from "./Shared/Guide.js";
import {action,group,ink,pageFor} from "./Portals.js";
import {Chillzone} from "./Shared/Chillzone.js";

const stepSeconds=5.6;

function program() {
  const steps=[];
  const step=(page,title,help,leaf=0,id)=>steps.push({page,title,help,leaf,id});
  const section=page=>controls.filter(c=>c[0]===page).forEach(([,id,title],i)=>step(page,title,hints[id],pageFor(page,i),id));
  for(const [page,leaf,id,title,help] of tour) {
    if(page==="Universe" && leaf!==undefined) {
      step(page,"Keep an environment","New environment starts a fresh flight. Save environment keeps its seeds and object rates. Load environment brings it back.");
      continue;
    }
    if(page==="Room" && steps.at(-1)?.page==="Universe")
      step("Universe","Transfer settings","Use Export settings or Import settings here. Files from other app versions may be incompatible.");
    if(leaf===undefined) section(page);
    else step(page==="Home"?"":page,title,help,leaf,id==="none"?undefined:id);
  }
  return steps;
}

export class Guide {
  constructor(main,scene,portals,settings,reduced,saveScene,invalidate,show,busy) {
    Object.assign(this,{main,scene,portals,settings,reduced,saveScene,invalidate,show,busy});
    this.steps=program();
    const card=this.card=document.createElement("section");
    card.id="tour";
    card.hidden=true;
    card.setAttribute("aria-label","Observatory guide");
    this.heading=ink("");
    this.description=ink("");
    this.description.setAttribute("aria-live","polite");
    this.track=document.createElement("div");
    this.track.className="step-progress";
    this.track.setAttribute("aria-hidden","true");
    card.append(this.heading,this.description,this.track);
    const buttons=group(card,5);
    buttons.style.gridTemplateColumns="repeat(4,minmax(0,1fr)) 80px";
    this.back=action(buttons,"Back",()=>this.visit(this.index-1));
    this.hold=action(buttons,"Pause",()=>{
      this.paused=!this.paused;
      this.hold.firstChild.textContent=this.paused?"Play":"Pause";
    });
    this.forward=action(buttons,"Next",()=>this.visit(this.index+1));
    action(buttons,"Exit",()=>this.stop());
    this.recordButton=action(buttons,"Record 4K",()=>this.record());
    this.recordButton.classList.add("capture");
    this.recordButton.title=this.recordTip="Save this step as a 5.6-second 4K MP4 without sound";
    window.addEventListener("resize",()=>{ if (this.restore) frameStage(main,!!this.recording,true); });
    main.append(card);
    this.scene.guide=card;
    this.scene.tour=this;
  }

  async record() {
    if (this.clip) return this.endClip(this.clip, "Recording canceled");
    if (this.busy()) return this.show("Finish the current export first");
    // Start the whole explanation, even when Record is pressed halfway through.
    this.paused=true;
    this.hold.firstChild.textContent="Play";
    this.visit(this.index);
    const clip=this.clip=new GuideClip(stepSeconds);
    this.scene.title.inert=true;
    this.card.dataset.capturing="true";
    this.recordButton.title="Cancel recording (Esc)";
    this.recordButton.firstChild.textContent="Preparing 4K · Cancel";
    this.recordButton.focus({preventScroll:true});
    try {
      await clip.prepare();
      if(this.clip!==clip) return;
      this.portals.panels.forEach(panel=>panel.settle());
      const room=this.scene.chillzone;
      if (!this.scene.zone.hidden) {
        room.trip=null;
        room.page=this.steps[this.index].leaf;
        room.liveOpen=room.page===0;
        room.leaf=0;
        room.shift=null;
        room.spreadPhase=0;
      }
      this.resumeScene=this.saveScene();
      this.startCloudTime=this.settings.cloudTime;
      this.recording=true;
      frameStage(this.main,true);
      this.invalidate();
    } catch (error) {
      this.endClip(clip,error.message);
    }
  }

  finishFrame() {
    const clip=this.clip;
    if(clip.index!==clip.length || clip.finishing) return;
    const step=this.steps[this.index];
    const name="PUvniverse - Guide "+String(this.index+1).padStart(2,"0")+" - "+step.title+".mp4";
    clip.finish(name).then(()=>this.endClip(clip,"4K guide clip ready"),
      error=>this.endClip(clip,error.message));
  }

  endClip(clip,message) {
    if (this.clip!==clip) return;
    clip.close();
    if (this.recording) {
      frameStage(this.main,false,true);
      this.recording=false;
      this.settings.cloudTime=this.startCloudTime;
      this.resumeScene();
      this.resumeScene=null;
    }
    this.scene.title.inert=false;
    this.clip=null;
    delete this.card.dataset.capturing;
    this.recordButton.title=this.recordTip;
    this.recordButton.firstChild.textContent="Record 4K";
    this.visit(this.index);
    if(message) this.show(message.slice(0,68));
  }

  toggle() {
    if(this.restore) return this.stop();
    const {scene,settings,portals}=this;
    const saved=structuredClone(settings), states=portals.panels.map(p=>p.snapshot());
    const room=scene.chillzone, wasRoom=!scene.zone.hidden;
    const position=[document.body.scrollLeft,document.body.scrollTop];
    const restoreScene=this.saveScene();
    const startFocus=document.activeElement;
    const demo=new Chillzone(scene.zone,"");
    demo.liveList.id="guide-live-list";
    demo.room.status="Guide · offline";
    room.maskHints();
    room.controls.hidden=true;
    scene.zone.inert=scene.universe.inert=false;
    settings.hidden=false;
    scene.chrome.hidden=false;
    scene.music.host.hidden=false;
    scene.title.hidden=false;
    document.body.scrollTo(0,0);
    scene.chillzone=demo;
    scene.transition=scene.travel=null;
    this.card.hidden=false;
    scene.chrome.inert=true;
    const windowActions=scene.title.querySelector(".window-actions");
    windowActions.inert=true;
    frameStage(this.main,false,true);
    this.paused=this.reduced.matches;
    this.hold.firstChild.textContent=this.paused?"Play":"Pause";
    this.restore=()=>{
      demo.controls.remove();
      room.controls.hidden=false;
      scene.chillzone=room;
      scene.zone.hidden=!wasRoom;
      scene.universe.hidden=wasRoom;
      scene.zone.inert=scene.universe.inert=false;
      scene.chrome.inert=false;
      windowActions.inert=false;
      frameStage(this.main,false);
      this.card.hidden=true;
      delete settings.touring;
      Object.assign(settings,saved);
      restoreScene();
      portals.panels.forEach((p,i)=>p.restore(states[i]));
      document.body.scrollTo(...position);
      startFocus?.focus?.({preventScroll:true});
    };
    settings.touring=true;
    this.visit(0);
    this.forward.focus({preventScroll:true});
  }

  stop() {
    if(!this.restore) return;
    if(this.clip) this.endClip(this.clip);
    this.reset?.();
    this.reset=null;
    this.restore();
    this.restore=null;
    this.invalidate();
  }

  visit(index) {
    if(this.clip) return;
    if(index>=this.steps.length) return this.stop();
    this.reset?.();
    this.reset=null;
    this.index=Math.max(0,index);
    const {title,help,leaf,page,id}=this.steps[this.index];
    const {scene,settings}=this;
    const room=page==="Room";
    scene.zone.hidden=!room;
    scene.universe.hidden=room;
    const side=Number(!["","Camera","Music","Electron","Video"].includes(page));
    const panel=this.portals.panels[side];
    if(room) {
      const demo=scene.chillzone;
      demo.trip=null;
      demo.room.capacity(leaf===1?8:1);
      if(demo.page!==leaf) demo.go(leaf);
    } else panel.visit(page==="Sky"?"":page,leaf);
    this.card.dataset.side=String(side);
    this.heading.textContent=title+"  ·  "+(this.index+1)+" / "+this.steps.length;
    this.description.textContent=help;
    this.elapsed=this.progress=0;
    this.back.disabled=!this.index;
    this.forward.firstChild.textContent=index===this.steps.length-1?"Finish":"Next";
    this.field=id;
    this.initial=id?settings[id]:null;
    if (!this.recording) document.body.scrollTo(side ? document.body.scrollWidth : 0,0);
    this.invalidate();
  }

  update(dt) {
    if(!this.restore) return;
    if(this.recording) {
      this.elapsed=this.clip.index*this.clip.dt;
      this.recordButton.firstChild.textContent="Recording 4K · "+Math.round(100*(this.clip.index+1)/this.clip.length)+"% · Cancel";
    } else if(!this.paused) this.elapsed+=dt;
    const t=this.elapsed;
    this.progress=this.recording ? (this.clip.index+1)/this.clip.length : Math.min(1,t/stepSeconds);
    if(t>=stepSeconds) return this.visit(this.index+1);
    const id=this.field;
    if(!id || t<.82) return;
    // Show one stable alternate value without a moving sweep under reduced motion.
    const wave=this.reduced.matches ? Number(t>=1.6 && t<4.2) : Math.sin(Math.PI*Math.min(1,(t-.82)/4.3))**2;
    if(id==="spread") {
      this.scene.chillzone.setSpread(wave>.24);
      this.reset=()=>this.scene.chillzone.setSpread(false);
    } else if(id==="palette") {
      const apply=value=>{
        this.settings.palette=value;
        for(const [i,b] of [...this.scene.universe.querySelectorAll(".tools-row:first-child button")].entries())
          b.setAttribute("aria-pressed",i===value);
      };
      apply(wave>.73?5:wave>.25?4:this.initial);
      this.reset=()=>apply(this.initial);
    } else if(id==="autoFlight") {
      const b=this.main.querySelector('[data-action="autoFlight"]');
      this.settings.autoFlight=wave>.35 ? !this.initial:this.initial;
      b?.setAttribute("aria-checked",this.settings.autoFlight);
      this.reset=()=>{this.settings.autoFlight=this.initial;b?.setAttribute("aria-checked",this.initial);};
    } else {
      const slider=document.getElementById(id);
      if(!slider) return;
      if(!this.reset) {
        this.base=slider.valueAsNumber;
        this.reset=()=>{
          slider.value=this.base;
          slider.dispatchEvent(new Event("input"));
          this.settings[id]=this.initial;
        };
      }
      const target=Number(slider.max)*(this.base/slider.max>.6?.19:.84);
      const value=Math.round(this.base+(target-this.base)*wave);
      if(value!==slider.valueAsNumber) {
        slider.value=value;
        slider.dispatchEvent(new Event("input"));
      }
    }
    this.invalidate();
  }
}
