// Build a STORED archive and its range index without modifying the source
// library, publishing files or decoding and rewriting anyone's recording.
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { validateCatalog } from "../Shared/Observatory/Catalog.js";

const usage='node "Tools/Prepare music.mjs" <folder> <music-tag> <destination> [--adult] [--autoplay on|off|song.mp3] [--catalog path]';
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const check=(ok,message)=>{if(!ok) throw Error(message);};
const blockSize=262144;

function options([folder,release,destination,...args]) {
  check(folder && release && destination,usage);
  const selected=new Set();
  let adult=false, all, catalog=new URL("../Shared/Albums.json",import.meta.url);
  while(args.length) {
    const flag=args.shift();
    if(flag==="--adult") adult=true;
    else if(flag==="--catalog" && args[0]) catalog=resolve(args.shift());
    else if(flag==="--autoplay" || flag.startsWith("--autoplay=")) {
      const mode=flag==="--autoplay" ? (args[0] && !args[0].startsWith("--") ? args.shift() : "on") : flag.slice(11);
      check(all===undefined && (!selected.size || /\.mp3$/i.test(mode)),"Choose on, off or a list of tracks.");
      if(mode==="on" || mode==="off") all=mode==="on";
      else {
        check(mode===basename(mode) && /\.mp3$/i.test(mode),usage);
        selected.add(mode.toLowerCase());
      }
    } else throw Error(usage);
  }
  return {folder:resolve(folder),release,destination:resolve(destination),catalog,adult,all,selected};
}

// Keep the index compatible with the browser's raw Layer III decoder.
// Verify every frame and derive duration from samples, including VBR files.
function duration(bytes,file) {
  const valid=ok=>check(ok,"Unsupported or incomplete MPEG-1 Layer III file: "+file);
  const tag=bytes.toString("ascii",0,3)==="ID3" ?
    10+bytes.subarray(6,10).reduce((n,b)=>128*n+b,0) : 0;
  valid(tag+192<=bytes.length);
  const rates=[44100,48000,32000], bitrates=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
  const rate=rates[(bytes[tag+2]>>2)&3], mono=at=>bytes[at+3]>>6===3;
  const info=tag+(mono(tag)?21:36);
  const xing=["Xing","Info"].includes(bytes.toString("ascii",info,info+4)) && (bytes.readUInt32BE(info+4)&1);
  let at=tag, frames=xing ? -1 : 0;
  while(at<bytes.length) {
    if(at+128===bytes.length && bytes.toString("ascii",at,at+3)==="TAG") break;
    const b=bytes[at+2], bitrate=bitrates[b>>4];
    valid(rate && bitrate && bytes[at]===255 && bytes[at+1]===251 &&
      rates[(b>>2)&3]===rate && mono(at)===mono(tag));
    at+=Math.floor(144000*bitrate/rate)+((b>>1)&1);
    valid(at<=bytes.length);
    frames++;
  }
  valid(frames>0 && (!xing || frames===bytes.readUInt32BE(info+8)));
  if(xing && bytes.readUInt32BE(info+4)===15 && /^(LAME|Lavc|Lavf)/.test(bytes.toString("ascii",info+120,info+124))) {
    const trim=bytes.readUIntBE(info+141,3);
    valid(!trim || ((trim&4095)>=529 && frames*1152>(trim>>12)+(trim&4095)));
  }
  return Math.round(frames*1152000/rate);
}

function zipHeader(name,bytes,offset) {
  const path=Buffer.from(name);
  // Fixed DOS epoch and UTF-8 filenames make repeated builds byte-identical.
  const local=Buffer.alloc(30+path.length);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(0x800,6);
  local.writeUInt16LE(33,12);
  local.writeUInt32LE(crc32(bytes),14);
  local.writeUInt32LE(bytes.length,18);
  local.writeUInt32LE(bytes.length,22);
  local.writeUInt16LE(path.length,26);
  path.copy(local,30);
  const entry=Buffer.alloc(46+path.length);
  entry.writeUInt32LE(0x02014b50);
  entry.writeUInt16LE(20,4);
  local.copy(entry,6,4,30);
  entry.writeUInt32LE(offset,42);
  path.copy(entry,46);
  return {local,entry};
}

function archive(fd,tracks,album) {
  const hash=createHash("sha256"), directory=[];
  let offset=0;
  const emit=bytes=>{
    check(offset+bytes.length<=256*1024*1024,"Music pack exceeds 256 MiB.");
    writeFileSync(fd,bytes);
    hash.update(bytes);
    offset+=bytes.length;
  };
  for(const {file,path,keyFor,autoplay} of tracks) {
    const bytes=readFileSync(path);
    const {local,entry}=zipHeader(file,bytes,offset);
    directory.push(entry);
    emit(local);
    const song={title:file.slice(0,-4),size:bytes.length,ms:duration(bytes,file),digest:digest(bytes),offset};
    const key=keyFor(song.digest);
    if(key) song.key=key;
    if(autoplay(song.digest)) {
      song.autoplay=true;
      song.chunks=[];
      for(let i=0;i<bytes.length;i+=blockSize) song.chunks.push(digest(bytes.subarray(i,i+blockSize)));
    }
    album.songs.push(song);
    emit(bytes);
  }
  const start=offset;
  for(const entry of directory) emit(entry);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length,8);
  end.writeUInt16LE(directory.length,10);
  end.writeUInt32LE(offset-start,12);
  end.writeUInt32LE(start,16);
  emit(end);
  album.size=offset;
  album.digest=hash.digest("hex");
}

function prepare({folder,release,destination,catalog,adult,all,selected}) {
  for(let dir=folder;dirname(dir)!==dir;dir=dirname(dir)) {
    check(!/^records?$/i.test(basename(dir)) && !lstatSync(dir).isSymbolicLink(),"Choose a regular folder outside Records.");
  }
  const title=basename(folder), file=title+".zip";
  const albums=validateCatalog(JSON.parse(readFileSync(catalog,"utf8")));
  const index=albums.findIndex(a=>a.file.toLowerCase()===file.toLowerCase());
  const previous=albums[index];
  adult=adult || !!previous?.adult || file.toLowerCase()==="24.12.26.zip";
  check(!adult || (!all && !selected.size),"Adult packs cannot autoplay.");
  check(previous?.release!==release,"Use a new music-* release tag for a replacement.");
  const album={title,file,release,size:0,digest:"",adult,songs:[]};
  const known=new Map(), reserved=new Set();
  for(const item of albums) for(const song of item.songs) if(song.key) {
    known.set(song.digest,song.key);
    if(item!==previous) reserved.add(song.key);
  }
  const keyFor=hash=>reserved.has(known.get(hash)) ? undefined : known.get(hash);
  const files=readdirSync(folder,{withFileTypes:true}).filter(entry=>
    entry.isFile() && /\.mp3$/i.test(entry.name) && lstatSync(join(folder,entry.name)).nlink===1)
    .map(entry=>entry.name).sort((a,b)=>a.localeCompare(b,"en",{numeric:true}));
  check(files.length>0 && files.length<=31,"Choose a folder with 1 to 31 regular MP3 files.");
  for(const name of selected) check(files.some(f=>f.toLowerCase()===name),"Unknown autoplay track: "+name);
  const tracks=files.map(file=>{
    const path=join(folder,file);
    const size=lstatSync(path).size;
    check(size>0 && size<=64*1024*1024,"Invalid size for "+file);
    const autoplay=hash=>!adult && (all ?? (selected.size ? selected.has(file.toLowerCase()) :
      previous?.songs.some(s=>s.digest===hash && s.autoplay)));
    return {file,path,keyFor,autoplay};
  });
  // Validate output names before opening anything. Never overwrite either
  // destination, including when a second process wins a filesystem race.
  check(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,62}$/.test(title) && !title.includes(".."),
    "Use a simple album name, up to 63 characters.");
  const zip=join(destination,file), manifest=join(destination,"Albums.json");
  check(!existsSync(zip) && !existsSync(manifest),"Choose a fresh output folder. A destination file already exists.");
  mkdirSync(destination,{recursive:true});
  const created=[];
  try {
    const write=(path,run)=>{
      const fd=openSync(path,"wx");
      created.push(path);
      try {run(fd);} finally {closeSync(fd);}
    };
    write(zip,fd=>archive(fd,tracks,album));
    if(previous) albums[index]=album;
    else albums.push(album);
    const payload={version:1,albums};
    validateCatalog(payload);
    const json=JSON.stringify(payload,null,2)+"\n";
    check(Buffer.byteLength(json)<=512*1024,"Music catalog exceeds 512 KiB.");
    write(manifest,fd=>writeFileSync(fd,json));
  } catch(error) {
    for(const path of created) unlinkSync(path);
    throw error;
  }
  console.log(zip,album.songs.length+" tracks,",album.songs.filter(s=>s.autoplay).length+" on station");
  console.log(manifest);
}

try {prepare(options(process.argv.slice(2)));}
catch(error) {console.error(error.message);process.exitCode=1;}
