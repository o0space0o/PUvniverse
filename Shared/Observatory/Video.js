import {Camera,Universe} from "./Universe.js";
import { Muxer, StreamTarget, ArrayBufferTarget } from "./Muxer.js";
import { Renderer } from "./Renderer.js";
import { Music } from "./Music.js";
import { readPart, streamFor } from "./Music%20stream.js";
import { action, group, ink } from "./Portals.js";
import { download, savePreviews } from "./Files.js";

const width=3840, height=2160, fps=30, rate=48000;
const quality=[20,40,65];
const audioConfig={codec:"mp4a.40.2",sampleRate:rate,numberOfChannels:2,bitrate:192000};
const videoConfig=i=>({codec:"avc1.640033",width,height,framerate:fps,bitrate:quality[i]*1e6,avc:{format:"avc"}});
const tick=t=>Math.round(t*1e6);
const yieldFrame=()=>new Promise(resolve=>setTimeout(resolve,4));

async function probe(i, audio = true, hd = false) {
  if(!globalThis.VideoEncoder || (audio && (!globalThis.AudioEncoder || !globalThis.OffscreenCanvas))) throw Error("WebCodecs unavailable");
  if(audio && !(await AudioEncoder.isConfigSupported(audioConfig)).supported) throw Error("AAC encoding unavailable");
  const config=videoConfig(i);
  if(hd) Object.assign(config,{codec:"avc1.640028",width:1920,height:1080,bitrate:16e6});
  const preferred={...config,hardwareAcceleration:"prefer-hardware"};
  if((await VideoEncoder.isConfigSupported(preferred)).supported) return preferred;
  if((await VideoEncoder.isConfigSupported(config)).supported) return config;
  throw Error((hd?"1080p":"4K")+" H.264 encoding unavailable");
}

// A guide clip is short and video-only. The observatory supplies complete
// particle frames on a fixed clock, including the current lesson and sky.
export class GuideClip {
  constructor(seconds, hd = false) {
    this.length = Math.round(seconds * fps);
    this.index = 0;
    this.width = hd ? 1920 : width;
    this.height = hd ? 1080 : height;
    this.dt = 1 / fps;
  }

  async prepare() {
    const {width,height}=this;
    const config = await probe(1, false, width===1920);
    if (this.closed) return;
    this.target = new ArrayBufferTarget();
    this.muxer = new Muxer({
      target: this.target, video: { codec: "avc", width, height, frameRate: fps }, fastStart: false
    });
    this.encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        try { this.muxer.addVideoChunk(chunk, metadata); }
        catch (error) { this.error = error; }
      },
      error: error => { this.error = error; }
    });
    this.encoder.configure(config);
  }

  get waiting() {
    return this.finishing || this.encoder.encodeQueueSize >= 3;
  }

  write(canvas) {
    const timestamp = tick(this.index / fps);
    const frame = new VideoFrame(canvas, { timestamp, duration: tick((this.index + 1) / fps) - timestamp });
    try { this.encoder.encode(frame, { keyFrame: this.index % 60 === 0 }); }
    finally { frame.close(); }
    this.index++;
  }

  async finish(name) {
    this.finishing = true;
    await this.encoder.flush();
    if (this.closed) return;
    if (this.error) throw this.error;
    this.muxer.finalize();
    const blob=new Blob([this.target.buffer], { type: "video/mp4" });
    if(name) download(name,blob);
    return blob;
  }

  close() {
    this.closed = true;
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
  }
}

function copy(value) {
  return Object.assign(Object.create(Object.getPrototypeOf(value)),structuredClone(value));
}

function pcm(audio,start,count) {
  const data=new Float32Array(count*2);
  const ratio=audio.sampleRate/rate;
  const first=Math.round(audio.origin*audio.sampleRate);
  for(let channel=0;channel<2;channel++) {
    const source=audio.getChannelData(Math.min(channel,audio.numberOfChannels-1));
    for(let i=0;i<count;i++) {
      const t=(start+i)*ratio-first, k=Math.floor(t);
      const a=source[k]??0,b=source[k+1]??a;
      data[channel*count+i]=a+(b-a)*(t-k);
    }
  }
  return new AudioData({format:"f32-planar",numberOfChannels:2,numberOfFrames:count,
    sampleRate:rate,timestamp:tick(start/rate),data});
}

// Menu-free movies run in the worker. A movie with menus requests one
// particle frame at a time from the actual Guide, on the same encoder clock.
async function render(job,config,source,scene,file,preview,live,load=nextSection) {
  const report=()=>{if(!live) postMessage({job});};
  const {camera,universe}=scene;
  const settings=live?.settings ?? universe.options;
  const length=Math.min(source.duration,preview?3:Infinity);
  const frames=Math.ceil(length*fps);
  const samples=Math.round(length*rate);
  const analyzer=new Music(null);
  analyzer.songs=[{audio:source}];
  analyzer.settings=settings;
  let stream, renderer, video, audio, failure;
  let writes=Promise.resolve(),pending=0;
  const fail=error=>{failure=error;};
  const check=()=>{
    if(job.cancel) throw new DOMException("Canceled","AbortError");
    if(failure) throw failure;
    if(renderer?.gl.isContextLost()) throw Error("4K graphics memory unavailable");
  };
  try {
    check();
    if(file) stream=await file.createWritable();
    const target=stream ? new StreamTarget({
      chunked:true,chunkSize:2**21,
      onData:(data,position)=>{
        const bytes=data.slice();
        pending++;
        writes=writes.then(()=>stream.write({type:"write",position,data:bytes})).catch(fail).finally(()=>pending--);
      }
    }) : new ArrayBufferTarget();
    const muxer=new Muxer({target,video:{codec:"avc",width,height,frameRate:fps},
      audio:{codec:"aac",numberOfChannels:2,sampleRate:rate},fastStart:false,firstTimestampBehavior:"offset"});
    const output=fn=>(chunk,metadata)=>{try {fn.call(muxer,chunk,metadata);} catch(e){fail(e);}};
    video=new VideoEncoder({output:output(muxer.addVideoChunk),error:fail});
    audio=new AudioEncoder({output:output(muxer.addAudioChunk),error:fail});
    video.configure(config);
    audio.configure(audioConfig);
    job.label="Preparing the 4K scene";
    report();
    await yieldFrame();
    check();
    let canvas;
    if(!live) {
      canvas=new OffscreenCanvas(width,height);
      renderer=new Renderer(canvas);
      renderer.targets=renderer.sceneTargets(width,height,1);
      if(job.opening) renderer.prepareOpening();
    }
    const bounds=job.electron?{left:1190,right:2650,top:350,bottom:1810}:null;
    const start=performance.now();
    let sample=0;
    for(let i=0;i<frames;i++) {
      check();
      while(video.encodeQueueSize>=3 || audio.encodeQueueSize>=8 || pending>=2) {
        await yieldFrame();
        check();
      }
      const t=i/fps, end=Math.min((i+1)/fps,length);
      if (t >= source.end) {
        // The worker asks for one section at a time, independent of live
        // playback. Encoder timestamps stay on the original song clock.
        Object.assign(source, await load());
        check();
      }
      analyzer.offset=t-source.origin;
      const orbit=bounds?analyzer.orbitFrame(false,1/fps):null;
      const opening=job.opening && t<Math.min(source.duration,14) ? t/Math.min(source.duration,14) : null;
      const encodeFrame=surface=>{
        check();
        const frame=new VideoFrame(surface,{timestamp:tick(t),duration:tick(end)-tick(t)});
        try {video.encode(frame,{keyFrame:i%60===0});} finally {frame.close();}
      };
      if(live) {
        await live.take({index:i,length:frames,width,height,orbit,opening,
          label:"Recording 4K · "+Math.round(100*(i+1)/frames)+"%",songProgress:t/source.duration},encodeFrame);
      } else {
        const delta=settings.paused?0:t*settings.motionSpeed;
        if (i) {
          camera.update(1/fps,settings,0,0,0,false,universe,scene.time+delta);
          if(!settings.paused) universe.update(camera.position,settings.palette,1/fps);
        }
        settings.cloudTime=scene.cloudTime+delta*settings.currents;
        renderer.movieFrame(camera,universe,scene.time+delta,settings);
        renderer.present(scene.time+delta,settings,opening!=null?renderer.targets.stars:null,bounds?1:0,-1,null,null,bounds,orbit);
        if(opening!=null) renderer.drawOpening(opening);
        encodeFrame(canvas);
      }
      while(sample<Math.round(end*rate)) {
        const count=Math.min(1024,samples-sample);
        const block=pcm(source,sample,count);
        try { audio.encode(block); } finally {block.close();}
        sample+=count;
      }
      const speed=(i+1)*1000/Math.max(1,performance.now()-start);
      job.label=(i+1)+" / "+frames+" frames"+(i>=3?"  ·  "+speed.toFixed(1)+" fps":"");
      job.progress=(i+1)/frames;
      job.eta=i>=3?Math.ceil((frames-i-1)/speed):0;
      job.speed=speed;
      if(!live && i%2===0) {report();await yieldFrame();}
    }
    job.label="Finishing MP4";
    report();
    await Promise.all([video.flush(),audio.flush()]);
    check();
    muxer.finalize();
    await writes;
    check();
    job.finalizing=true;
    report();
    if(stream) {
      await stream.close();
      stream=null;
    } else return new Blob([target.buffer],{type:"video/mp4"});
  } finally {
    if(video && video.state!=="closed") video.close();
    if(audio && audio.state!=="closed") audio.close();
    renderer?.dispose();
    await writes;
    if(stream) await stream.abort().catch(()=>{});
  }
}

// Use a dedicated module worker so waiting on the GPU and encoder cannot
// block pointer handling, music or the cancel button in the live observatory.
let nextSection;
if (typeof document==="undefined") {
  let active;
  let waiting;
  nextSection=()=>new Promise((resolve,reject)=>{
    waiting={resolve,reject};
    postMessage({more:true});
  });
  self.onmessage=async({data})=>{
    if(data.cancel || data.audioError) {
      if(active && data.cancel) active.cancel=true;
      waiting?.reject(Error(data.audioError || "Canceled"));
      waiting=null;
      return;
    }
    if(data.section) {
      waiting?.resolve(data.section);
      waiting=null;
      return;
    }
    const {job,source,scene,file,preview,config}=data;
    active=job;
    Object.setPrototypeOf(scene.camera,Camera.prototype);
    Object.setPrototypeOf(scene.universe,Universe.prototype);
    source.getChannelData=i=>source.channels[i];
    try {
      const result=await render(job,config,source,scene,file,preview);
      postMessage({done:true,result,job});
    } catch(error) {
      postMessage({error:error.message||"Unable to render MP4"});
    }
  };
}

function audioSection({audio,origin,end},preview) {
  const {sampleRate}=audio;
  const count=Math.min(audio.numberOfChannels,2);
  const size=preview ? Math.ceil(sampleRate*(3-origin)) : audio.length;
  const channels=Array.from({length:count},(_,i)=>audio.getChannelData(i).slice(0,size));
  return {sampleRate,numberOfChannels:count,channels,origin,end};
}

async function encode(job,config,audio,scene,file,preview,record) {
  let worker;
  const controller=new AbortController();
  job.stop=()=>{job.cancel=true;controller.abort();worker?.postMessage({cancel:true});};
  try {
    const stream=streamFor(job.track);
    const context=stream && new OfflineAudioContext(2,1,rate);
    let index=0;
    const load=async()=>audioSection(await readPart(context,stream,index++,controller.signal),preview);
    const source=stream ? await load() : audioSection({audio,origin:0,end:audio.duration},preview);
    source.duration=stream?.duration ?? audio.duration;
    controller.signal.throwIfAborted();
    if(job.menus) {
      source.getChannelData=i=>source.channels[i];
      return await record(job,scene,live=>render(job,config,source,scene,file,preview,live,load));
    }
    worker=new Worker(new URL("./Video.js",import.meta.url),{type:"module"});
    return await new Promise((resolve,reject)=>{
      worker.onerror=e=>reject(Error(e.message||"Video worker unavailable"));
      worker.onmessage=({data})=>{
        if(data.more) {
          load().then(section=>{
            if(!job.cancel) worker.postMessage({section},section.channels.map(c=>c.buffer));
          }).catch(()=>{if(!job.cancel) worker.postMessage({audioError:"Could not load music"});});
          return;
        }
        if(data.error) return reject(Error(data.error));
        if(!job.cancel) Object.assign(job,data.job);
        if(data.done) resolve(data.result);
      };
      const {opening,electron}=job;
      worker.postMessage({job:{opening,electron},source,scene,file,preview,config},source.channels.map(c=>c.buffer));
    });
  } finally {controller.abort();worker?.terminate();delete job.stop;}
}

const duration=seconds=>Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0");

// Only our private staging directory is eligible. A shared lock covers each
// export, even while the worker is preparing audio or writing a long movie.
const cacheName="PUvniverse video staging";
const cacheFolder=async create=>(await navigator.storage.getDirectory()).getDirectoryHandle(cacheName,{create});
async function cleanStaging() {
  if(!navigator.storage?.getDirectory || !navigator.locks) return;
  await navigator.locks.request(cacheName,{ifAvailable:true},async lock=>{
    if(!lock) return;
    const folder=await cacheFolder(false);
    const cutoff=Date.now()-3600000;
    for await(const file of folder.values()) {
      if(file.kind!=="file" || !/^Render [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.mp4$/.test(file.name)) continue;
      try {
        if((await file.getFile()).lastModified<cutoff) await folder.removeEntry(file.name);
      } catch { /* A download may still hold the file. Retry on the next visit. */ }
    }
  });
}

// Draw each still from a different visible deck, with the control near
// its demonstration peak. Never draw local song names, files or live feeds.
async function makePreviews(live,job,bundle) {
  const decks=new Map();
  for(const [i,step] of live.steps.entries()) {
    if(!step.id || ["games","spread","moveMenu","autoFlight"].includes(step.id)) continue;
    if(!decks.has(step.page)) decks.set(step.page,[]);
    decks.get(step.page).push(i);
  }
  const pick=list=>list.splice(Math.floor(Math.random()*list.length),1)[0];
  const choices=[...decks.values()];
  if(job.stills) for(let n=1;n<=5;++n) {
    const lesson=pick(pick(choices));
    const label="Screenshot "+n+" / 5";
    const image=await live.take({index:n-1,width,height,label,lesson,phase:.42+Math.random()*.22},
      canvas=>new Promise(resolve=>canvas.toBlob(resolve,"image/png")));
    if(!image) throw Error("4K screenshot unavailable");
    await bundle.add("PUvniverse - "+n+" - "+live.steps[lesson].title+".png",image);
  }
  if(!job.videos) return;
  const scenes=[["speed","fov","motionSpeed","overlayOpacity"],["palette","colored","twinkle","dust"]];
  for(const [n,fields] of scenes.entries()) {
    const lessons=fields.map(id=>live.steps.findIndex(step=>step.id===id));
    const clip=new GuideClip(20,true);
    try {
      await clip.prepare();
      for(let index=0;index<clip.length;++index) {
        while(clip.waiting) {
          if(job.cancel || clip.error) break;
          await yieldFrame();
        }
        if(clip.error) throw clip.error;
        const label="Video "+(n+1)+" / 2 · "+Math.round(100*(index+1)/clip.length)+"%";
        await live.take({index,length:clip.length,width:clip.width,height:clip.height,label,
          lesson:lessons[Math.floor(index/(5*fps))],phase:(index%(5*fps))/(5*fps)},canvas=>clip.write(canvas));
      }
      await bundle.add("PUvniverse - "+(n+1)+" - "+(n?"Starlight":"Flight")+".mp4",await clip.finish());
    } finally { clip.close(); }
  }
}

function feature(parent,title,icon,run) {
  const button=action(parent,title,run);
  button.dataset.library=icon;
  return button;
}

export class Video {
  constructor(music,capture,show,busy,record) {
    this.record=record;
    this.menus=this.guide=false;
    this.stills=this.videos=true;
    this.music=music;
    this.capture=capture;
    this.show=show;
    this.busy=busy;
    this.preset=1;
    this.electron=true;
    this.opening=false;
    this.probes=[];
    cleanStaging().catch(()=>{});
  }

  open(body,refresh,leaf) {
    this.redraw=refresh;
    const m=this.music, list=m.songs;
    if(this.job) {
      const job=this.job;
      const title=ink(job.track?.title ?? "Generate previews");
      title.className="track-title";
      body.append(title);
      const status=ink(job.label),estimate=ink("");
      const meter=document.createElement("canvas");
      meter.width=512;
      meter.height=14;
      meter.style.width="100%";
      body.append(status,meter,estimate);
      const cancel=feature(body,"Cancel export","cancel",()=>{job.cancel=true;job.stop?.();});
      body.tick=()=>{
        status.textContent=job.cancel?"Canceling…":job.label;
        estimate.textContent=job.eta>0 ? duration(job.eta)+" remaining" : "";
        cancel.disabled=!!(job.finalizing||job.cancel);
        const ctx=meter.getContext("2d");
        ctx.clearRect(0,0,512,14);
        for(let i=0;i<512;i+=4) {
          ctx.fillStyle=i/512<job.progress?"#7edcff":"#4d6588";
          ctx.fillRect(i,2,3,10);
        }
      };
      return;
    }
    const toggle=(parent,key,label,icon)=>{
      const button=feature(parent,label,icon,()=>{
        this[key]=!this[key];
        if(this.guide && key==="guide") this.menus=true;
        if(!this.menus && key==="menus") this.guide=false;
        refresh();
      });
      button.setAttribute("aria-pressed",this[key]);
      return button;
    };
    if(leaf===1) {
      body.classList.add("preview-options");
      body.append(ink("Guide highlights"));
      const stills=toggle(body,"stills","Screenshots","still");
      stills.append(ink("5 × 4K PNG"));
      const videos=toggle(body,"videos","Videos","movie");
      videos.append(ink("2 × 20 s · 1080p"));
      const note=ink(!this.videos && !this.stills ? "Select screenshots or videos" :
        this.videos ? "One ZIP · Silent videos · No live feeds" : "One ZIP · 5 different Guide lessons");
      note.className="version-note";
      body.append(note);
      const generate=feature(body,"Generate previews","pack",()=>this.previews());
      generate.dataset.symbol="download";
      generate.disabled=!this.stills && !this.videos;
      return;
    }
    const selected=list.includes(this.track)?this.track:list[m.index];
    if(!selected) {
      body.append(ink("Add a song in Music for MP4 export"));
      return;
    }
    const index=list.indexOf(selected);
    const step=n=>{this.track=list[(index+n+list.length)%list.length];this.snapshot=null;refresh();};
    const trackRow=group(body,3);
    trackRow.style.gridTemplateColumns="34px minmax(0,1fr) 34px";
    feature(trackRow,"","songBack",()=>step(-1)).setAttribute("aria-label","Previous song");
    const song=action(trackRow,selected.title,()=>{this.track=list[m.index];this.snapshot=null;refresh();});
    song.title="Use current song · "+selected.title;
    song.setAttribute("aria-label",song.title);
    song.firstChild.className="track-title";
    feature(trackRow,"","songNext",()=>step(1)).setAttribute("aria-label","Next song");
    const format=group(body,2);
    toggle(format,"electron","Electron","electron");
    toggle(format,"opening","Big Bang","burst");
    toggle(format,"menus","Show menus","menus").title="Record both main decks";
    toggle(format,"guide","Run Guide","tour").title="Include menus and follow the Guide";
    const preset=group(body,3);
    ["Low","Medium","High"].forEach((label,i)=>{
      action(preset,label,()=>{this.preset=i;refresh();}).setAttribute("aria-pressed",i===this.preset);
    });
    const mb=(quality[this.preset]+.192)*(selected.duration||0)/8;
    const details=group(body,1);
    details.classList.add("movie-details");
    const status=ink("Checking local encoders…");
    const size=duration(selected.duration||0)+"  ·  ≈ "+Math.ceil(mb)+" MB";
    const estimate=ink(size);
    details.append(status,estimate);
    const buttons=group(body,2);
    const preview=feature(buttons,"Preview 3 s","resume",()=>start(true));
    const full=feature(buttons,"Export MP4","export",()=>start(false));
    full.disabled=preview.disabled=true;
    const name="PUvniverse - "+selected.title.replace(/[\\/:?*"<>|]/g," ");
    let config;
    const start=preview=>this.start(selected,config,name,preview);
    if(this.snapshot) feature(body,"Use current view","now",()=>{this.snapshot=null;refresh();});
    if(!selected.file && !selected.local) {
      status.textContent="Relink this track in Music first";
      return;
    }
    this.probes[this.preset]??=probe(this.preset);
    this.probes[this.preset].then(result=>{
      config=result;
      const supported=!!window.showSaveFilePicker || !!navigator.storage?.getDirectory;
      status.textContent=supported ? "4K  ·  30 fps  ·  H.264 / AAC" : "Local file writing unavailable";
      details.title=result.hardwareAcceleration?"Hardware preferred":"Local encoder";
      if(this.speed) estimate.textContent=size+"  ·  ≈ "+duration(Math.ceil(selected.duration*fps/this.speed))+" render";
      preview.disabled=false;
      full.disabled=!supported;
    },error=>{status.textContent=error.message;});
  }

  async previews() {
    if(this.busy()) return this.show("Finish the current export first");
    const job=this.job={stills:this.stills,videos:this.videos,guide:true,progress:0,label:"Choose a location"};
    try {
      const saving=savePreviews();
      this.redraw();
      const bundle=await saving;
      if(job.videos && !job.cancel) await probe(1,false,true);
      if(!job.cancel) await this.record(job,null,live=>makePreviews(live,job,bundle));
      if(job.cancel) return this.show("Previews canceled");
      job.label="Saving previews…";
      job.finalizing=true;
      job.progress=1;
      await bundle.save();
      this.show("Guide previews ready");
    } catch(error) {
      this.show(job.cancel || error.name==="AbortError"?"Previews canceled":("Previews · "+error.message).slice(0,76));
    } finally {
      this.job=null;
      this.redraw?.();
    }
  }

  async start(track,config,name,preview) {
    if(this.job || !config) return;
    if(this.busy()) return this.show("Finish the current export first");
    const job=this.job={track,menus:this.menus,guide:this.guide,opening:this.opening,electron:this.electron,label:"Preparing audio",progress:0};
    const small=track.duration*(config.bitrate+audioConfig.bitrate)/8 < 48*1024*1024;
    const staged=!preview && !small && !window.showSaveFilePicker;
    const write=()=>this.write(job,config,name,preview,small);
    try {
      if(staged && navigator.locks) {
        await cleanStaging().catch(()=>{});
        await navigator.locks.request(cacheName,{mode:"shared"},write);
      } else await write();
    } catch(error) {
      this.show(job.cancel || error.name==="AbortError"?"Export canceled":("Export · "+error.message).slice(0,76));
    } finally {
      this.job=null;
      this.redraw?.();
    }
  }

  async write(job,config,name,preview,small) {
    const {track}=job;
    let temp, folder;
    const filename=name+(preview?" - preview":"")+".mp4";
    try {
      const index=this.music.songs.indexOf(track);
      if(index<0) throw Error("Select the song again");
      if(preview || !this.snapshot || this.snapshot.track!==track) {
        const {camera,universe,time}=this.capture();
        this.track=track;
        this.snapshot={camera:copy(camera),universe:copy(universe),time,cloudTime:universe.options.cloudTime,track};
      }
      this.redraw();
      let file;
      if(!preview && !small && window.showSaveFilePicker) {
        file=await window.showSaveFilePicker({suggestedName:filename,types:[{description:"MP4 video",accept:{"video/mp4":[".mp4"]}}]});
      } else if(!preview && !small) {
        const {quota,usage}=await navigator.storage.estimate();
        if(quota-usage<track.duration*(config.bitrate+audioConfig.bitrate)*1.25/8) throw Error("Insufficient local storage");
        folder=await cacheFolder(true);
        const path=(navigator.locks?"Render ":"")+crypto.randomUUID()+".mp4";
        file=await folder.getFileHandle(path,{create:true});
        temp=path;
      }
      if(job.cancel) throw new DOMException("Canceled","AbortError");
      const source=streamFor(track) ? null : await this.music.prepare(index,track);
      if(job.cancel) throw new DOMException("Canceled","AbortError");
      const {camera,universe,time,cloudTime}=this.snapshot;
      const result=await encode(job,config,source,{camera,universe,time,cloudTime},file,preview,this.record);
      this.speed=job.speed;
      if(result) download(filename,result);
      else if(temp) {
        const blob=await file.getFile();
        download(filename,blob);
        const path=temp;
        setTimeout(()=>folder.removeEntry(path).catch(()=>{}),60000);
        temp=null;
      }
      this.show(preview?"Preview ready · export uses the same view":"MP4 ready");
    } finally {
      if(temp) await folder.removeEntry(temp).catch(()=>{});
    }
  }
}
