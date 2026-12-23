import {Camera,Universe} from "./Universe.js";
import { Renderer } from "./Renderer.js";
import { Music } from "./Music.js";
import { readPart, streamFor } from "./Music%20stream.js";
import { action, group, ink } from "./Portals.js";
import { download } from "./Files.js";

const width=3840, height=2160, fps=30, rate=48000;
const quality=[20,40,65];
const audioConfig={codec:"mp4a.40.2",sampleRate:rate,numberOfChannels:2,bitrate:192000};
const videoConfig=i=>({codec:"avc1.640033",width,height,framerate:fps,bitrate:quality[i]*1e6,avc:{format:"avc"}});
const tick=t=>Math.round(t*1e6);
const yieldFrame=()=>new Promise(resolve=>setTimeout(resolve,4));

async function probe(i, audio = true) {
  if(!globalThis.VideoEncoder || (audio && (!globalThis.AudioEncoder || !globalThis.OffscreenCanvas))) throw Error("WebCodecs unavailable");
  if(audio && !(await AudioEncoder.isConfigSupported(audioConfig)).supported) throw Error("AAC encoding unavailable");
  const config=videoConfig(i);
  const preferred={...config,hardwareAcceleration:"prefer-hardware"};
  if((await VideoEncoder.isConfigSupported(preferred)).supported) return preferred;
  if((await VideoEncoder.isConfigSupported(config)).supported) return config;
  throw Error("4K H.264 encoding unavailable");
}

// A guide clip is short and video-only. The observatory supplies complete
// particle frames on a fixed clock, including the current lesson and sky.
export class GuideClip {
  constructor(seconds) {
    this.length = Math.round(seconds * fps);
    this.index = 0;
    this.width = width;
    this.height = height;
    this.dt = 1 / fps;
  }

  async prepare() {
    const [config, { Muxer, ArrayBufferTarget }] = await Promise.all([
      probe(1, false), import("./Muxer.js")
    ]);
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
    download(name, new Blob([this.target.buffer], { type: "video/mp4" }));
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

// The live view never changes size. The detached surface has an empty interface
// mask and receives only the captured sky, camera and the selected audio.
async function render(job,config,source,scene,file,preview) {
  const {Muxer,StreamTarget,ArrayBufferTarget}=await import("./Muxer.js");
  const camera=copy(scene.camera),universe=copy(scene.universe);
  const settings=universe.options;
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
    postMessage({job});
    await yieldFrame();
    check();
    const canvas=new OffscreenCanvas(width,height);
    renderer=new Renderer(canvas);
    renderer.targets=renderer.sceneTargets(width,height,1);
    if(job.opening) renderer.prepareOpening();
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
        Object.assign(source, await nextSection());
        check();
      }
      if (i) {
        camera.update(1/fps,settings,0,0,0,false,universe,scene.time+(settings.paused?0:t*settings.motionSpeed));
        if(!settings.paused) universe.update(camera.position,settings.palette,1/fps);
      }
      const delta=settings.paused?0:t*settings.motionSpeed;
      settings.cloudTime=scene.cloudTime+delta*settings.currents;
      analyzer.offset=t-source.origin;
      const orbit=bounds?analyzer.orbitFrame(false,1/fps):null;
      renderer.draw(camera,universe,scene.time+delta,settings,true);
      const opening=job.opening && t<Math.min(source.duration,14);
      renderer.present(scene.time+delta,settings,opening?renderer.targets.stars:null,bounds?1:0,-1,null,null,bounds,orbit);
      if(opening) renderer.drawOpening(t/Math.min(source.duration,14));
      check();
      const frame=new VideoFrame(canvas,{timestamp:tick(t),duration:tick(end)-tick(t)});
      try {video.encode(frame,{keyFrame:i%60===0});} finally {frame.close();}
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
      if(i%2===0) {postMessage({job});await yieldFrame();}
    }
    job.label="Finishing MP4";
    postMessage({job});
    await Promise.all([video.flush(),audio.flush()]);
    check();
    muxer.finalize();
    await writes;
    check();
    job.finalizing=true;
    postMessage({job});
    if(stream) {
      await stream.close();
      stream=null;
    } else return new Blob([target.buffer],{type:"video/mp4"});
  } finally {
    if(video && video.state!=="closed") video.close();
    if(audio && audio.state!=="closed") audio.close();
    if(renderer) {
      renderer.releaseTargets(renderer.targets);
      renderer.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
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

async function encode(job,config,audio,scene,file,preview) {
  const worker=new Worker(new URL("./Video.js",import.meta.url),{type:"module"});
  const controller=new AbortController();
  job.stop=()=>{job.cancel=true;controller.abort();worker.postMessage({cancel:true});};
  try {
    const stream=streamFor(job.track);
    const context=stream && new OfflineAudioContext(2,1,rate);
    let index=0;
    const load=async()=>audioSection(await readPart(context,stream,index++,controller.signal),preview);
    const source=stream ? await load() : audioSection({audio,origin:0,end:audio.duration},preview);
    source.duration=stream?.duration ?? audio.duration;
    controller.signal.throwIfAborted();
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
  } finally {controller.abort();worker.terminate();delete job.stop;}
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

export class Video {
  constructor(music,capture,show,busy) {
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

  open(body,refresh) {
    this.redraw=refresh;
    const m=this.music, list=m.songs;
    if(this.job) {
      const job=this.job;
      body.append(ink(job.track.title));
      const status=ink(job.label),estimate=ink("");
      const meter=document.createElement("canvas");
      meter.width=512;
      meter.height=14;
      meter.style.width="100%";
      body.append(status,meter,estimate);
      const cancel=action(body,"Cancel export",()=>{job.cancel=true;job.stop?.();});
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
    const selected=list.includes(this.track)?this.track:list[m.index];
    const index=list.indexOf(selected);
    const step=n=>{this.track=list[(index+n+list.length)%list.length];this.snapshot=null;refresh();};
    const trackRow=group(body,3);
    trackRow.style.gridTemplateColumns="32px minmax(0,1fr) 32px";
    action(trackRow,"‹",()=>step(-1)).setAttribute("aria-label","Previous song");
    action(trackRow,selected.title,()=>{this.track=list[m.index];this.snapshot=null;refresh();}).title="Use current song";
    action(trackRow,"›",()=>step(1)).setAttribute("aria-label","Next song");
    const format=group(body,2);
    for(const [key,title] of [["electron","Electron"],["opening","Big Bang"]]) {
      action(format,title,()=>{this[key]=!this[key];refresh();}).setAttribute("aria-pressed",this[key]);
    }
    const preset=group(body,3);
    ["Low","Medium","High"].forEach((label,i)=>{
      action(preset,label,()=>{this.preset=i;refresh();}).setAttribute("aria-pressed",i===this.preset);
    });
    const mb=(quality[this.preset]+.192)*(selected.duration||0)/8;
    body.append(ink("4K  ·  30 fps  ·  "+duration(selected.duration||0)+"  ·  ≈ "+Math.ceil(mb)+" MB"));
    const status=ink("Checking local encoders…");
    body.append(status);
    const buttons=group(body,2);
    const preview=action(buttons,"Preview 3 s",()=>start(true));
    const full=action(buttons,"Export MP4",()=>start(false));
    full.classList.add("capture");
    full.disabled=preview.disabled=true;
    const name="PUvniverse - "+selected.title.replace(/[\\/:?*"<>|]/g," ");
    let config;
    const start=preview=>this.start(selected,config,name,preview);
    if(this.snapshot) action(body,"Use current view",()=>{this.snapshot=null;refresh();});
    if(!selected.file && !selected.local) {
      status.textContent="Relink this track in Music first";
      return;
    }
    this.probes[this.preset]??=probe(this.preset);
    this.probes[this.preset].then(result=>{
      config=result;
      const supported=!!window.showSaveFilePicker || !!navigator.storage?.getDirectory;
      status.textContent=supported ? (result.hardwareAcceleration?"Hardware preferred":"Local encoder")+
        (this.speed?" · ≈ "+duration(Math.ceil(selected.duration*fps/this.speed)):" · H.264 / AAC") : "Local file writing unavailable";
      preview.disabled=false;
      full.disabled=!supported;
    },error=>{status.textContent=error.message;});
  }

  async start(track,config,name,preview) {
    if(this.job || !config) return;
    if(this.busy()) return this.show("Finish the current export first");
    const job=this.job={track,opening:this.opening,electron:this.electron,label:"Preparing audio",progress:0};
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
      const result=await encode(job,config,source,{camera,universe,time,cloudTime},file,preview);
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
