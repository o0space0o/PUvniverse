import { GuideClip } from "./Video.js";
import { whileWaiting } from "./Files.js";
import { bounds, frameStage } from "./Layout.js";
import tour from "./Shared/Tour.js";
import controls from "./Shared/Controls.js";
import hints from "./Shared/Guide.js";
import { qualityNames } from "./Quality.js";
import {action,group,ink,pageFor} from "./Portals.js";
import {Chillzone} from "./Shared/Chillzone.js";

const stepSeconds=5.6, returnSeconds=.25;
const deck=page=>Number(!["","Camera","Music","Electron","Video"].includes(page));

function program() {
  const steps=[];
  const step=(page,title,help,leaf=0,id)=>steps.push({page,title,help,leaf,id});
  const section=page=>controls.filter(c=>c[0]===page).forEach(([,id,title],i)=>step(page,title,hints[id],pageFor(page,i),id));
  for(const [page,leaf,id,title,help] of tour) {
    if(leaf===undefined) section(page);
    else if(title==="Particle quality") {
      const [first,second,third,last]=qualityNames;
      step(page,title,`Start on ${first}. Choose ${second}, ${third} or ${last} for more detail in the same environment.`,leaf);
    }
    else step(page==="Home"?"":page,title,help,leaf,id==="none"?undefined:id);
  }
  return steps;
}

export class Guide {
  constructor(main,scene,portals,settings,reduced,prepareGuide,invalidate,show,busy) {
    Object.assign(this,{main,scene,portals,settings,reduced,prepareGuide,invalidate,show,busy});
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
    this.back=action(buttons,"Back",()=>this.step(-1));
    this.hold=action(buttons,"Pause",()=>{
      this.paused=!this.paused;
      this.hold.firstChild.textContent=this.paused?"Play":"Pause";
      this.invalidate();
    });
    this.forward=action(buttons,"Next",()=>this.step(1));
    action(buttons,"Exit",()=>this.stop());
    this.recordButton=action(buttons,"Record 4K",()=>this.record());
    this.recordButton.classList.add("capture");
    this.recordButton.title=this.recordTip="Save this step as a 5.6-second 4K MP4 without sound";
    window.addEventListener("resize",()=>{ if (this.restore) frameStage(main,!!this.recording,true); });
    main.append(card);
    this.scene.guide=card;
    this.scene.tour=this;
  }

  // The encoder asks for exactly one complete frame. It may spend any
  // amount of wall time encoding it without advancing the simulation.
  async capture(job,work) {
    if(this.restore || this.transfer || this.clip) throw Error("Finish the current Guide first");
    const clip={
      job, dt:1/30, waiting:true, settings:this.settings, steps:this.steps,
      take:(frame,write)=>new Promise((resolve,reject)=>{
        if(this.clip!==clip || job.cancel) return reject(clip.error || new DOMException("Canceled","AbortError"));
        Object.assign(clip,frame);
        clip.waiting=false;
        clip.reject=reject;
        clip.write=canvas=>{
          clip.waiting=true;
          resolve(write(canvas));
          clip.reject=null;
        };
        this.invalidate();
      })
    };
    this.start();
    this.transfer=null;
    this.clip=clip;
    this.recording=true;
    this.menusOnly=!job.guide;
    this.scene.title.inert=true;
    this.card.dataset.capturing="true";
    this.recordButton.title="Cancel recording (Esc)";
    this.recordButton.focus({preventScroll:true});
    try {
      frameStage(this.main,true);
      for(const panel of this.portals.panels) {
        panel.visit("",0);
        panel.settle();
      }
      if(this.menusOnly) this.card.dataset.menus="true";
      // Music and Video can show filenames. Room lessons use the Guide's
      // offline demo only, and the public room stays behind the mask.
      clip.tour=this.steps.map((_,i)=>i).filter(i=>!["Music","Video"].includes(this.steps[i].page));
      const result=await work(clip);
      if(clip.error) throw clip.error;
      return result;
    } finally {
      if(this.clip===clip) this.endClip(clip);
    }
  }

  updateCapture(clip) {
    this.recordButton.firstChild.textContent=clip.label+" · Cancel";
    if(this.menusOnly) return;
    const frameCount=Math.round(stepSeconds/clip.dt);
    const lesson=clip.lesson ?? clip.tour[Math.floor(clip.index/frameCount)%clip.tour.length];
    const phase=clip.phase ?? (clip.index%frameCount)/frameCount;
    if(lesson!==this.index || clip.index===0) {
      this.visit(lesson,clip.index===0 || !clip.length);
      if(this.transfer) return;
    }
    this.progress=phase;
    this.elapsed=phase*stepSeconds;
    this.demonstrate();
  }

  async record() {
    if(this.returning?.exit) return;
    if (this.clip) return this.endClip(this.clip, "Recording canceled");
    if (this.busy()) return this.show("Finish the current export first");
    // Start the whole explanation, even when Record is pressed halfway through.
    this.paused=true;
    this.hold.firstChild.textContent="Play";
    this.visit(this.index);
    if(this.returning) {
      this.returning.capture=true;
      return;
    }
    const clip=this.clip=new GuideClip(stepSeconds);
    this.scene.title.inert=true;
    this.card.dataset.capturing="true";
    this.recordButton.title="Cancel recording (Esc)";
    this.recordButton.firstChild.textContent="Preparing 4K · Cancel";
    this.recordButton.focus({preventScroll:true});
    try {
      await whileWaiting(clip.prepare());
      if(this.clip!==clip) return;
      this.portals.panels.forEach(panel=>panel.settle());
      const step=this.steps[this.index];
      if(step.page==="Room") this.scene.chillzone.showLesson(step.leaf,false);
      this.recording=true;
      frameStage(this.main,true);
      this.invalidate();
    } catch (error) {
      this.endClip(clip,error.message);
    }
  }

  finishFrame() {
    const clip=this.clip;
    if(clip.job || clip.index!==clip.length || clip.finishing) return;
    const step=this.steps[this.index];
    const name="PUvniverse - Guide "+String(this.index+1).padStart(2,"0")+" - "+step.title+".mp4";
    whileWaiting(clip.finish(name)).then(()=>this.endClip(clip,"4K guide clip ready"),
      error=>this.endClip(clip,error.message));
  }

  endClip(clip,message) {
    if (this.clip!==clip) return;
    if(clip.job) {
      if(message) {
        const canceled=message==="Recording canceled";
        if(canceled) clip.job.cancel=true;
        clip.error=canceled ? new DOMException(message,"AbortError") : Error(message);
        clip.reject?.(clip.error);
        clip.job.stop?.();
      }
      this.menusOnly=false;
      delete this.card.dataset.menus;
    } else clip.close();
    if (this.recording) {
      frameStage(this.main,false,true);
      this.recording=false;
    }
    this.scene.title.inert=false;
    this.clip=null;
    delete this.card.dataset.capturing;
    this.recordButton.title=this.recordTip;
    this.recordButton.firstChild.textContent="Record 4K";
    if(clip.job) {
      this.stop(true);
      this.transfer=null;
      return;
    }
    this.visit(this.index);
    if(message) this.show(message.slice(0,68));
  }

  toggle() {
    if(this.restore || this.transfer?.opening) return this.stop();
    if (!this.reduced.matches && this.settings.portalSpeed>0 && !this.scene.chrome.hidden && !this.scene.transition) {
      this.transfer={opening:true,sides:2,phase:0};
      this.invalidate();
      return;
    }
    this.start();
  }

  start() {
    const {scene,settings,portals}=this;
    const saved=structuredClone(settings), states=portals.panels.map(p=>p.snapshot());
    const room=scene.chillzone, wasRoom=!scene.zone.hidden;
    const position=[document.body.scrollLeft,document.body.scrollTop];
    // Only undo temporary controls. Flight, stars and cloud motion continue from here.
    delete saved.cloudTime;
    const restoreInput=this.prepareGuide();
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
      restoreInput();
      portals.panels.forEach((p,i)=>p.restore(states[i]));
      document.body.scrollTo(...position);
      startFocus?.focus?.({preventScroll:true});
    };
    delete this.card.dataset.side;
    settings.touring=true;
    this.visit(0,true);
    if (!this.reduced.matches && settings.portalSpeed>0) this.transfer={sides:2,phase:-1};
    this.forward.focus({preventScroll:true});
  }

  stop(immediate=false) {
    if(!this.restore) {
      this.transfer=null;
      this.invalidate();
      return;
    }
    if(this.clip) {
      this.endClip(this.clip,"Recording canceled");
      if(!this.restore) return;
    }
    if(!immediate && !this.reduced.matches && this.base!=null && this.wave) {
      // Use the same easing as Next, even if the visitor pauses midway through a lens demo.
      this.returning??={elapsed:0,from:this.wave};
      this.returning.exit=true;
      this.invalidate();
      return;
    }
    this.clearEffect();
    this.restore();
    this.transfer=!this.reduced.matches && this.settings.portalSpeed>0 && !this.scene.chrome.hidden ?
      {sides:this.card.dataset.side==="0"?2:1,phase:-1} : null;
    this.restore=null;
    this.invalidate();
  }

  step(direction) {
    const next=(this.returning?.index ?? this.transfer?.next ?? this.index)+direction;
    this.visit(this.returning ? Math.min(next,this.steps.length-1) : next);
  }

  clearEffect() {
    this.returning=null;
    if(this.wave || this.scope || this.previewMilkyWay) this.effect(0);
    this.scope=null;
    this.previewMilkyWay=false;
    // A native range input can only restore the closest tick. Keep the
    // original setting exactly, including values imported between ticks.
    if(this.base!=null) this.settings[this.field]=this.initial;
    this.base=null;
    this.wave=0;
  }

  visit(index,immediate=false) {
    if((this.clip && !this.clip.job) || this.returning?.exit) return;
    if(index>=this.steps.length) return this.stop();
    index=Math.max(0,index);
    // Keep the current lesson and its controls mounted until the effect
    // reaches home. Rapid navigation retargets the same return in progress.
    if(!immediate && !this.reduced.matches && (this.returning || this.wave)) {
      this.returning??={elapsed:0,from:this.wave};
      this.returning.index=index;
      this.returning.capture=false;
      this.invalidate();
      return;
    }
    // A cross-deck step needs the old mask until the last grains reach
    // the Guide button. Swap at the midpoint and assemble the new mask.
    if (!immediate && this.index!==index && !this.reduced.matches && this.settings.portalSpeed>0) {
      const current=this.steps[this.index]?.page, next=this.steps[index].page;
      const sides=deck(current)!==deck(next) ? 3 : (current==="Room")!==(next==="Room") ? 2 : 0;
      if (sides) {
        this.transfer={sides,phase:Math.max(0,this.transfer?.phase ?? 0),next:index};
        this.invalidate();
        return;
      }
    }
    this.transfer=null;
    this.clearEffect();
    this.index=index;
    const {title,help,leaf,page,id}=this.steps[this.index];
    const {scene,settings}=this;
    const room=page==="Room";
    scene.zone.hidden=!room;
    scene.universe.hidden=room;
    const side=deck(page);
    const panel=this.portals.panels[side];
    if(room) {
      scene.chillzone.showLesson(leaf,!immediate && !this.reduced.matches);
    } else {
      panel.visit(page==="Sky"?"":page,leaf);
      if (immediate && this.card.dataset.side!==undefined) panel.settle();
    }
    this.card.dataset.side=String(side);
    this.heading.textContent=title+"  ·  "+(this.index+1)+" / "+this.steps.length;
    this.description.textContent=help;
    this.elapsed=this.progress=0;
    this.back.disabled=!this.index;
    this.forward.firstChild.textContent=index===this.steps.length-1?"Finish":"Next";
    this.field=id==="games" ? undefined : id;
    this.initial=this.field?settings[this.field]:null;
    this.previewMilkyWay=id==="coreLight" && settings.milkyWay===0;
    if(["telescope","spectrum","spectralMix"].includes(id)) {
      const {telescope,spectrum,spectralMix}=settings;
      this.scope={telescope,spectrum,spectralMix};
    }
    if (!this.recording) document.body.scrollTo(side ? document.body.scrollWidth : 0,0);
    this.invalidate();
  }

  update(dt) {
    const move=this.transfer;
    if (move) {
      const pace=this.reduced.matches || !this.settings.portalSpeed ? 0 : Math.max(1,this.settings.portalSpeed);
      const change=pace ? dt*pace/.34 : 1;
      this.invalidate();
      if (move.opening || move.next!==undefined) {
        move.phase=Math.min(1,move.phase+change);
        if (move.phase===1) {
          if (move.opening) return this.start();
          this.visit(move.next,true);
          if (pace) this.transfer={sides:move.sides,phase:-1};
        }
        return;
      }
      move.phase=Math.min(0,move.phase+change);
      if (move.phase===0) this.transfer=null;
    }
    if (!this.restore) return;
    const pending=this.returning;
    if(pending) {
      pending.elapsed+=dt;
      const t=this.reduced.matches ? 1 : Math.min(1,pending.elapsed/returnSeconds);
      // Toggles and presets already animate. Restore once without cycling
      // through intermediate colors. Sliders and the grip ease all the way.
      if(this.wave) this.effect(this.base!=null || this.field==="moveMenu" ?
        pending.from*(1-t*t*(3-2*t)) : 0);
      if(t<1) return;
      this.returning=null;
      if(pending.exit) return this.stop(true);
      if(pending.capture) return this.record();
      return this.visit(pending.index);
    }
    if(this.clip?.job) return this.updateCapture(this.clip);
    if(this.paused && !this.recording) return;
    if(this.recording) {
      this.elapsed=this.clip.index*this.clip.dt;
      this.recordButton.firstChild.textContent="Recording 4K · "+Math.round(100*(this.clip.index+1)/this.clip.length)+"% · Cancel";
    } else this.elapsed+=dt;
    const t=this.elapsed;
    this.progress=this.recording ? (this.clip.index+1)/this.clip.length : Math.min(1,t/stepSeconds);
    if(t>=stepSeconds) return this.visit(this.index+1);
    this.demonstrate();
  }

  demonstrate() {
    const t=this.elapsed;
    if(!this.field || t<.82) return;
    // Show one stable alternate value without a moving sweep under reduced motion.
    const phase=(t-.82)/4.3;
    const wave=this.reduced.matches ? Number(t>=1.6 && t<4.2) : phase<1 ? Math.sin(Math.PI*phase)**2 : 0;
    this.effect(wave);
  }

  travel(rows) {
    const move=this.transfer;
    if (!move?.phase || this.recording && !this.clip?.job) return;
    const target=bounds(this.scene.title.querySelector(".guide-link"));
    const dock=Number(this.card.dataset.side);
    for(let i=0;i<2;++i) {
      if (!(move.sides & (1<<i))) continue;
      const panel=i===0 ? this.main.querySelector("#flight") :
        this.scene.zone.hidden ? this.scene.universe : this.scene.chillzone.controls;
      const b=bounds(!this.restore || i===dock ? panel : this.card);
      if (!b.width || !b.height) continue;
      rows[i]={row:[0,0,0,0],x:b.left-2,y:b.top-2,width:b.width+4,height:b.height+4,
        xEnd:target.left+target.width/2,yEnd:target.top+target.height/2,
        progress:move.phase,zone:i?2:-2};
    }
  }

  effect(wave) {
    const id=this.field;
    if(this.previewMilkyWay && this.settings.milkyWay!==wave) {
      this.settings.milkyWay=wave;
      this.portals.panels[1].syncMilkyWay?.();
      this.invalidate();
    }
    if(this.scope) {
      // Make each lesson work independently, even with the instrument off
      // or the mix at zero. Restore the exact previous band on every exit.
      const {settings,scope}=this;
      const demo=wave>(id==="telescope"?.2:0);
      const telescope=demo ? (id==="telescope"?1-scope.telescope:1) : scope.telescope;
      const band=this.reduced.matches ? (scope.spectrum+1)%4 :
        Math.min(3,Math.max(0,Math.floor((this.elapsed-.82)*4/4.3)));
      const spectrum=demo && id==="spectrum" ? band : scope.spectrum;
      const spectralMix=id==="spectralMix" ? settings.spectralMix : demo && !scope.spectralMix ? 1 : scope.spectralMix;
      if(telescope!==settings.telescope || spectrum!==settings.spectrum || spectralMix!==settings.spectralMix) {
        Object.assign(settings,{telescope,spectrum,spectralMix});
        this.portals.panels[1].syncScope?.();
        this.invalidate();
      }
      if(id!=="spectralMix") {
        this.wave=Number(demo);
        return;
      }
    }
    if(id==="moveMenu") {
      this.scene.panels.demo=this.wave=wave;
    } else if(id==="spread") {
      this.wave=Number(wave>.24);
      this.scene.chillzone.setSpread(!!this.wave);
    } else if(id==="palette") {
      const value=wave>.73?5:wave>.25?4:this.initial;
      this.settings.palette=value;
      this.wave=Number(value!==this.initial);
      for(const [i,b] of [...this.scene.universe.querySelectorAll(".tools-row:first-child button")].entries())
        b.setAttribute("aria-pressed",i===value);
    } else if(id==="autoFlight") {
      const b=this.main.querySelector('[data-action="autoFlight"]');
      this.wave=Number(wave>.35);
      // Demonstrate the switch without giving a stationary camera a lasting velocity.
      b?.setAttribute("aria-checked",this.wave ? !this.initial : this.initial);
    } else {
      const slider=document.getElementById(id);
      if(!slider) return;
      this.base??=slider.valueAsNumber;
      const target=Number(slider.max)*(this.base/slider.max>.6?.19:.84);
      const value=Math.round(this.base+(target-this.base)*wave);
      this.wave=value===this.base ? 0 : wave;
      if(value!==slider.valueAsNumber) {
        slider.value=value;
        slider.dispatchEvent(new Event("input"));
      }
    }
    this.invalidate();
  }
}
