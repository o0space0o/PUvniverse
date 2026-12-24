// The catalog binds every 256 KiB range to its original digest. Only six
// verified ranges are retained across playback, seeking and MP4 encoding.
const blockSize=262144, recent=new Map(), indexed=new WeakMap();
const rates=[44100,48000,32000], bitrates=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const framesPerPart=250, warmup=4;
const invalid=()=>{throw Error("Invalid music section");};

export function streamFor(track) {
  if(!track.url || track.local) return null;
  let stream=indexed.get(track);
  if(!stream || stream.url!==track.url) {
    stream={url:track.url,size:track.size,chunks:track.chunks,duration:track.duration};
    indexed.set(track,stream);
  }
  return stream;
}

async function block(stream,index,signal) {
  signal.throwIfAborted();
  const id=stream.chunks[index];
  if(!id) invalid();
  const hit=recent.get(id);
  if(hit) {
    recent.delete(id);
    recent.set(id,hit);
    return hit;
  }
  const start=index*blockSize, end=Math.min(start+blockSize,stream.size)-1;
  const response=await fetch(stream.url,{
    headers:{Range:"bytes="+start+"-"+end},credentials:"omit",referrerPolicy:"no-referrer",
    cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])
  });
  const expected="bytes "+start+"-"+end+"/"+stream.size;
  if(response.status!==206 || response.headers.get("Content-Range")!==expected) {
    await response.body?.cancel();
    invalid();
  }
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length!==end-start+1) invalid();
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")!==id) invalid();
  signal.throwIfAborted();
  recent.set(id,bytes);
  if(recent.size>6) recent.delete(recent.keys().next().value);
  return bytes;
}

// Assemble only the compressed frames needed for this decoder window.
async function span(stream,from,to,signal) {
  if(from<0 || to>stream.size || to<=from) invalid();
  const output=new Uint8Array(to-from);
  for(let offset=from;offset<to;) {
    const bytes=await block(stream,Math.floor(offset/blockSize),signal);
    const start=offset%blockSize, count=Math.min(to-offset,bytes.length-start);
    if(count<=0) invalid();
    output.set(bytes.subarray(start,start+count),offset-from);
    offset+=count;
  }
  return output;
}

function frameLength(bytes,at,rate,header) {
  const b=bytes[at+2], bitrate=bitrates[b>>4];
  if(bytes[at]!==255 || bytes[at+1]!==251 || !bitrate || rates[(b>>2)&3]!==rate ||
      (bytes[at+3]>>6===3 ? 21:36)!==header) invalid();
  return Math.floor(144000*bitrate/rate)+((b>>1)&1);
}

export async function openStream(stream,signal) {
  if(stream.offsets) return;
  const head=await block(stream,0,signal);
  const tag=head[0]===73 && head[1]===68 && head[2]===51 ?
    10+head.subarray(6,10).reduce((n,b)=>128*n+b,0) : 0;
  const bytes=await span(stream,tag,tag+192,signal);
  const rate=rates[(bytes[2]>>2)&3], header=bytes[3]>>6===3 ? 21:36;
  const length=frameLength(bytes,0,rate,header);
  const info=new DataView(bytes.buffer,header);
  const text=(at,n)=>String.fromCharCode(...bytes.subarray(header+at,header+at+n));
  const signature=text(0,4);
  const xing=(signature==="Xing" || signature==="Info") && (info.getUint32(4)&1);
  const frames=xing ? info.getUint32(8) : Math.round(stream.duration*rate/1152);
  if(!rate || !frames || Math.abs(frames*1152/rate-stream.duration)>.04) invalid();
  // Honor original gapless delay and padding, including decoder latency.
  const tagged=xing && info.getUint32(4)===15 && /^(LAME|Lavc|Lavf)/.test(text(120,4));
  const trim=tagged ? info.getUint32(140)&0xffffff : 0;
  const lead=trim ? (trim>>12)+529 : 0;
  const playable=frames*1152-(trim>>12)-(trim&4095);
  if(playable<=0 || playable+lead>frames*1152) invalid();
  if(!stream.offsets) Object.assign(stream,{
    frames,rate,header,lead,seconds:framesPerPart*1152/rate,
    count:Math.ceil(playable/(framesPerPart*1152)),duration:playable/rate,
    offsets:[tag+(xing ? length : 0)]
  });
}

// Index variable-rate frames as they pass. Seeking reuses known offsets;
// a jump forward only scans the not-yet-indexed compressed input.
async function indexTo(stream,end,signal) {
  const {offsets,rate,header}=stream;
  while(offsets.length<=end) {
    const from=offsets.at(-1), position=from%blockSize;
    const bytes=position+4>blockSize ?
      await span(stream,from,from+4,signal) :
      (await block(stream,Math.floor(from/blockSize),signal)).subarray(position);
    if(offsets.at(-1)!==from) continue; // Playback and export can share the index.
    if(bytes.length<4) invalid();
    for(let i=0;i+4<=bytes.length && offsets.length<=end;) {
      i+=frameLength(bytes,i,rate,header);
      offsets.push(from+i);
    }
  }
}

export async function readPart(context,stream,index,signal) {
  await openStream(stream,signal);
  if(index<0 || index>=stream.count) invalid();
  const {rate,header,offsets,lead}=stream;
  const frame=index*framesPerPart, first=frame ? frame-warmup : 0;
  const last=Math.min(stream.frames,frame+framesPerPart+Math.ceil(lead/1152)+1);
  await indexTo(stream,last,signal);
  // A raw Layer III frame may refer to 511 previous main-data bytes.
  // Prime the bit reservoir and synthesis filter just before the seek.
  const prefix=first ? Math.floor(144000*320/rate) : 0;
  const data=await span(stream,offsets[first],offsets[last],signal);
  let bytes=data;
  if(first) {
    bytes=new Uint8Array(prefix+data.length);
    bytes.set(data,prefix);
    bytes.set(data.subarray(0,4));
    bytes[2]=0xe0|(bytes[2]&0x0c);
    let needed=511;
    for(let i=first-1;needed;i--) {
      const n=Math.min(needed,offsets[i+1]-offsets[i]-header);
      const slice=await span(stream,offsets[i+1]-n,offsets[i+1],signal);
      bytes.set(slice,prefix-511+needed-n);
      needed-=n;
    }
  }
  signal.throwIfAborted();
  const audio=await context.decodeAudioData(bytes.buffer);
  signal.throwIfAborted();
  const start=index*stream.seconds;
  const end=Math.min((index+1)*stream.seconds,stream.duration);
  const skip=(lead+(index ? (warmup+1)*1152 : 0))/rate;
  const origin=start-Math.round(skip*audio.sampleRate)/audio.sampleRate;
  if(audio.duration+1/audio.sampleRate<end-origin) invalid();
  return {audio,start,end,origin};
}
