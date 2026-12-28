import { action, group, ink } from "./Portals.js";
import seedAlbums from "./Shared/Albums.js";
import { catalog, albumUrl } from "./Catalog.js";
import { retired } from "./Shared/Music%20tracks.js";
import { choose, download, field } from "./Files.js";

const header="PUvniverse playlist 1";
const defaultName="My playlist";
const nameLimit=24;
const shorten=(name,limit)=>name.slice(0,limit).replace(/[\uD800-\uDBFF]$/,"");
const validName=name=>name && !/[\x00-\x1f\\/:*?"<>|]|[. ]$/.test(name);
const clock=d=>d ? Math.floor(d/60)+":"+String(Math.floor(d%60)).padStart(2,"0"):"–";
const clean=name=>name.replace(/[\x00-\x1f\\/:*?"<>|]/g," ").trim().slice(0,128);
const nameOf=file=>clean(file.name.replace(/\.[^.]+$/,"")) || "Untitled";

// The validated catalog describes uncompressed MP3 byte ranges. Never use
// filenames, paths, compression settings or offsets supplied by the download.
async function verify(bytes,digest) {
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")!==digest)
    throw Error("Checksum mismatch");
}

async function readAlbum(progress) {
  const {album,song}=progress;
  const response=await fetch(albumUrl(album,song),{
    credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:AbortSignal.timeout(240000)
  });
  if(response.status!==200 || !response.body) throw Error("Pack unavailable");
  const reader=response.body.getReader();
  const bytes=new Uint8Array(song?.size ?? album.size);
  let received=0;
  for(;;) {
    const {value,done}=await reader.read();
    if(done) break;
    if(value.length>bytes.length-received) {
      await reader.cancel();
      throw Error("Oversized pack");
    }
    bytes.set(value,received);
    received+=value.length;
    progress.percent=Math.floor(100*received/bytes.length);
  }
  if(received!==bytes.length) throw Error("Incomplete pack");
  if(!song) await verify(bytes,album.digest);
  const tracks=[];
  for(const {title,ms,size,offset,digest} of song?[song]:album.songs) {
    const data=song?bytes:bytes.subarray(offset,offset+size);
    if(data.length!==size || clean(title)!==title) throw Error("Invalid track");
    await verify(data,digest);
    const local=new File([data],title+".mp3",{type:"audio/mpeg"});
    tracks.push({key:digest,title,duration:ms/1000,local});
  }
  return tracks;
}

// A streamed track can also be downloaded. Match the bytes, not its title.
const identity=t=>t.digest ?? t.key;
const queued=(list,song)=>list.some(t=>t.local && identity(t)===song.digest);
const tracksPerPage=6, albumsPerPage=4;

export function playlist(tracks) {
  return header+"\n"+tracks.map(t=>[t.local?identity(t):t.key,Math.round((t.duration||0)*1000),clean(t.title)].join("\t")).join("\n")+"\n";
}

export function parse(text, music) {
  const [signature,...items]=text.replace(/\r?\n$/,"").split(/\r?\n/);
  if (signature!==header || !items.length || items.length>1000) throw Error("Invalid playlist");
  const sources=new Map();
  for (const track of [...music.station,...music.songs]) {
    sources.set(track.key,track);
    if(track.digest) sources.set(track.digest,track);
  }
  return items.map(line=>{
    const match=/^(song\d+|[a-f0-9]{64})\t(\d{1,9})\t([^\t\r\n\\/:]{1,259})$/.exec(line);
    if(!match) throw Error("Invalid playlist entry");
    const [,savedKey,ms,title]=match;
    const key=sources.has(savedKey)?savedKey:retired[savedKey]??savedKey;
    // Each queue position has its own identity, even when two songs share a file.
    const source=sources.get(key);
    if (!source && key.startsWith("song")) throw Error("Unknown catalog song");
    if (!source) return {key,title:clean(title),duration:Number(ms)/1000};
    const {file,local,digest,url,size,chunks}=source;
    return {key,title:source.title,duration:source.duration,file,local,digest,url,size,chunks};
  });
}

function store(mode, operation) {
  return new Promise((resolve,reject)=>{
    const db=indexedDB.open("PUvniverse music",1);
    db.onupgradeneeded=()=>db.result.createObjectStore("Playlists");
    db.onerror=()=>reject(db.error);
    db.onsuccess=()=>{
      const tx=db.result.transaction("Playlists",mode);
      tx.onabort=()=>reject(tx.error);
      try {
        const request=operation(tx.objectStore("Playlists"));
        tx.oncomplete=()=>resolve(request.result);
      } catch(error) {tx.abort();reject(error);}
      db.result.close();
    };
  });
}

// A portable list carries no URLs, file paths or audio data. Files are only
// retained on this origin when the user explicitly saves a named list.
export class Library {
  constructor(music,show) {
    this.music=music;
    this.show=show;
    this.name=defaultName;
    this.start=this.savedStart=0;
    this.saved=[];
    catalog.seed(seedAlbums);
    this.albumPage=this.trackPage=0;
    this.packs=new Map();
    this.updateNames();
  }

  async updateNames() {
    try { this.saved=await store("readonly",s=>s.getAllKeys());this.unavailable=false; }
    catch { this.unavailable=true; }
    this.redraw?.();
  }

  async add(files,missing=null) {
    if(this.adding || this.receiving) return this.show("Finish adding tracks first");
    this.adding=true;
    try { await this.addTracks(files,missing); }
    finally { this.adding=false; }
  }

  albumAction(album,song=null) {
    const songs=song?[song]:album.songs;
    if(songs.every(s=>queued(this.music.songs,s))) return "In queue";
    return songs.every(s=>this.packs.has(s.digest) || queued(this.music.songs,s)) ? "Add to queue" : "Download";
  }

  async addAlbum(album,song=null) {
    if(this.adding || this.receiving) return this.show("Finish adding tracks first");
    if(!catalog.albums.includes(album) || (song && !album.songs.includes(song))) return;
    const list=this.music.songs;
    const songs=song?[song]:album.songs;
    if(this.albumAction(album,song)==="Download") {
      this.receiving={album,song,percent:0};
      this.redraw?.();
      try {
        const tracks=await readAlbum(this.receiving);
        // Keep at most one maximum-size archive in the reuse cache. User
        // queues retain their own File handles until removed or replaced.
        for(const track of tracks) {
          this.packs.delete(track.key);
          this.packs.set(track.key,track);
        }
        let bytes=0;
        for(const [key,track] of [...this.packs].reverse())
          if((bytes+=track.local.size)>256*1024*1024) this.packs.delete(key);
      }
      catch { return this.show("Cannot verify download · try again"); }
      finally { this.receiving=null;this.redraw?.(); }
    }
    if(list!==this.music.songs) return this.show("Download ready · add to your new queue");
    const tracks=songs.filter(s=>!queued(list,s)).map(s=>this.packs.get(s.digest));
    const additions=tracks.filter(t=>!list.some(s=>identity(s)===t.key));
    if(list.length+additions.length>1000) return this.show("Make room in your queue first");
    for(const track of tracks) {
      for(const entry of list) if(identity(entry)===track.key && !entry.local) entry.local=track.local;
    }
    // Keep playback state and decoded audio out of the session's pack cache.
    list.push(...additions.map(t=>({...t})));
    if(additions.length) this.start=list.length-additions.length;
    this.redraw?.();
    this.show((song??album).title+" ready · save a playlist to keep");
  }

  catalogChanged() {
    this.music.updateStation(catalog.albums);
    if(!this.album) return;
    const album=catalog.albums.find(a=>a.file===this.album.file);
    this.browse(album,album?.songs.find(s=>s.digest===this.highlight?.digest));
  }

  browse(album=null,song=null) {
    this.album=album;
    this.highlight=song;
    if(album) {
      this.albumPage=Math.floor(catalog.albums.indexOf(album)/albumsPerPage);
      this.trackPage=song?Math.floor(album.songs.indexOf(song)/tracksPerPage):0;
    }
  }

  albums(body,touring,listPages) {
    const {albums}=catalog;
    const paginate=(key,title,count,perPage)=>{
      const pages=Math.ceil(count/perPage);
      const page=this[key]=Math.max(0,Math.min(this[key],pages-1));
      const turn=listPages(title,pages,page,i=>{ this[key]=i; });
      if(turn) body.onwheel=e=>{
        if(!e.deltaY||e.ctrlKey) return;
        e.preventDefault();
        turn(page+Math.sign(e.deltaY));
      };
      return page*perPage;
    };
    const current=this.receiving;
    const label=(title,height=22)=>{
      const node=ink(title);
      node.style.height=node.style.lineHeight=height+"px";
      return node;
    };
    const download=(host,album,song=null)=>{
      const state=this.albumAction(album,song);
      const waiting=current?.album.digest===album.digest && song?.digest===current.song?.digest;
      const ready=state==="In queue", cached=state==="Add to queue";
      const title=song ? song.title : ready?"Queued":cached?"Add":"Pack";
      const name=(song??album).title;
      let confirmUntil=0;
      const button=action(host,title,()=>{
        if (album.adult && performance.now()>=confirmUntil) {
          confirmUntil=performance.now()+12000;
          display();
          this.show("18+ · Lyrics reference marijuana");
          return;
        }
        return this.addAlbum(album,song);
      });
      button.dataset.library=song?"track":"pack";
      if(song) button.firstChild.className="track-title";
      button.dataset.album=albums.indexOf(album);
      if(song) button.dataset.number=String(album.songs.indexOf(song)+1).padStart(2,"0");
      button.disabled=touring || ready || !!current;
      if(song && song===this.highlight) button.setAttribute("aria-pressed","true");
      const display=()=>{
        const confirming=!!confirmUntil;
        const progress=waiting && (current.percent===100?"Checking":current.percent+"%");
        const text=confirming ? (song?"I am 18+":"18+") : progress || title;
        button.firstChild.textContent=text;
        button.dataset.symbol=confirming?"confirm":waiting?"busy":ready?"check":cached?"add":"download";
        button.title=(confirming?"I am 18+":progress || state)+" · "+name;
        button.setAttribute("aria-label",button.title);
      };
      display();
      if(waiting || album.adult) {
        const tick=body.tick;
        let progress=current?.percent;
        body.tick=()=>{
          tick?.();
          if(confirmUntil && performance.now()>=confirmUntil) {
            confirmUntil=0;
            display();
          }
          if(waiting && progress!==current.percent) {
            progress=current.percent;
            display();
          }
        };
      }
    };
    body.classList.add("music-packs");
    if(this.album && !touring) {
      const album=this.album;
      const first=paginate("trackPage","Songs page",album.songs.length,tracksPerPage);
      const visible=album.songs.slice(first,first+tracksPerPage);
      const row=group(body,2);
      row.style.gridTemplateColumns="78px minmax(0,1fr)";
      const back=action(row,"Packs",()=>body.openPack(null,back));
      back.dataset.library="back";
      back.setAttribute("aria-label","Back to music packs");
      const name=label(album.title,30);
      name.title=album.title;
      name.className="album-title track-title";
      row.append(name);
      const help=label(album.adult?"18+ · Lyrics reference marijuana":"Choose a song to download");
      if(album.adult) help.className="lyrics-warning";
      body.append(help);
      for(const song of visible) download(body,album,song);
      return;
    }
    const first=paginate("albumPage","Packs page",albums.length,albumsPerPage);
    const visible=albums.slice(first,first+albumsPerPage);
    const offline=!touring && catalog.status==="offline";
    body.append(label(offline?"Music packs · Offline list":"Music packs · GitHub",24));
    for(const album of visible) {
      const count=album.songs.length;
      const size=(album.size/1048576).toFixed(1)+" MB";
      const row=group(body,2);
      row.style.gridTemplateColumns="minmax(0,1fr) 50px";
      const browse=action(row,album.title,()=>body.openPack(album,browse));
      browse.dataset.library="album";
      browse.firstChild.className="track-title";
      browse.dataset.album=albums.indexOf(album);
      const info=count+(count===1?" song":" songs")+" · "+size+(album.adult?" · 18+":"");
      browse.append(ink(info));
      browse.title="Browse songs · "+album.title+" · "+info;
      browse.setAttribute("aria-label","Songs · "+album.title);
      browse.setAttribute("aria-description",info);
      browse.disabled=touring;
      download(row,album);
    }
    body.append(label(!albums.length ? offline?"Reconnect and reopen Packs":"No music packs published" :
      offline?"Reopen Packs to reconnect":"Save a playlist to keep the songs"));
  }

  async addTracks(files,missing) {
    const m=this.music;
    const list=m.songs;
    let added=0,limit="";
    for (const local of files) {
      if(list!==m.songs) return;
      if(!/\.(mp3|wav)$/i.test(local.name) || !local.size) continue;
      try {
        const {key,duration}=await m.identify(local);
        if(list!==m.songs) return;
        if(missing && key!==missing.key) continue;
        const track={key,local,title:nameOf(local),duration};
        const existing=m.songs.filter(t=>t.key===key);
        if(existing.length) existing.forEach(t=>Object.assign(t,track));
        else if(m.songs.length<1000) m.songs.push(track);
        else break;
        added++;
      } catch(error) {
        if(error instanceof RangeError) limit=error.message;
      }
    }
    if(list!==m.songs) return;
    if(missing) {
      if(!added) return this.show(limit || "Select the matching audio file");
      const position=list.indexOf(missing);
      if(position<0) return;
      this.start=position;
      m.select(position-m.index,true);
    } else {
      if(added) this.start=Math.max(0,m.songs.length-1);
      this.show(added+" of "+files.length+" tracks ready · "+(limit || "save to keep locally"));
    }
    this.redraw?.();
  }

  open(body,leaf,refresh,listPages,touring=false) {
    const m=this.music, list=m.songs, show=this.show;
    this.redraw=refresh;
    const add=()=>choose(".mp3,.wav",true,files=>this.add(files),show);
    // Use the existing section portals so these shortcuts keep the particle transition.
    const visit=index=>body.parentElement?.querySelector('.page-portals > [data-index="'+index+'"]')?.click();
    const load=(name,text,files)=>{
      const tracks=parse(text,m);
      for(const track of tracks) {
        const file=files?.[identity(track)] ?? files?.[track.key];
        if(file instanceof File) track.local=file;
      }
      // Keep older saved keys intact. Importing a file never selects a saved record for overwrite.
      this.name=files ? name : shorten(clean(name),nameLimit);
      this.original=files ? name : null;
      this.start=0;
      m.replace(tracks);
      const lost=tracks.filter(t=>!t.local&&!t.file).length;
      show(lost ? lost+" missing · add original files to relink" : this.name+" loaded");
      if(files) visit(0);
      else refresh();
    };
    if(leaf===3) return this.albums(body,touring,listPages);
    if(leaf===2) {
      const count=Math.ceil(this.saved.length/5);
      this.savedStart=Math.min(this.savedStart,Math.max(0,count-1)*5);
      const turn=listPages("Playlist page",count,this.savedStart/5,index=>{this.savedStart=index*5;});
      body.append(ink(this.unavailable?"Storage unavailable":this.saved.length?"Saved on this device":"No playlists saved yet"));
      for(const name of this.saved.slice(this.savedStart,this.savedStart+5)) {
        const saved=action(body,name,async()=>{
          try {
            const {text,files}=await store("readonly",s=>s.get(name));
            load(name,text,files??{});
          } catch {show("Cannot open saved playlist");}
        });
        saved.dataset.library="folder";
        saved.firstChild.className="track-title";
        saved.title=name;
      }
      if(turn) body.onwheel=e=>{
        if(!e.deltaY||e.ctrlKey) return;
        e.preventDefault();
        turn(this.savedStart/5+Math.sign(e.deltaY));
      };
      return;
    }
    if(leaf===1) {
      body.classList.add("manage-playlist");
      const command=(parent,label,icon,run)=>{
        const button=action(parent,label,run);
        button.dataset.library=icon;
        if(!list.length && ["save","export","shuffle"].includes(icon)) button.disabled=true;
      };
      body.append(ink("Playlist name"));
      field(body,"Playlist name",this.name,nameLimit,text=>{this.name=text;});
      const tools=group(body,2);
      command(tools,"Add track","add",add);
      command(tools,"Shuffle","shuffle",()=>{
        m.shuffle();
        this.start=m.index;
        show("Queue shuffled");
      });
      const save=group(body,2);
      command(save,"Save","save",async()=>{
        const name=this.name;
        if(!validName(name)) return show("Enter a playlist name");
        const replace=name===this.original;
        if(!replace && this.saved.includes(name)) return show("That name is already in use");
        // Keep local attachments reachable if a numbered song is retired.
        const files=Object.fromEntries(list.filter(t=>t.local).map(t=>[identity(t),t.local]));
        try {
          const text=playlist(list);
          await store("readwrite",s=>replace ? s.put({text,files},name) : s.add({text,files},name));
          if(this.name===name && list===m.songs) this.original=name;
          await this.updateNames();
          show("Playlist saved");
        } catch(error) {show(error?.name==="ConstraintError"?"That name is already in use":"Cannot save · check browser storage");}
      });
      command(save,"Duplicate","copy",()=>{
        this.name=shorten(this.name,nameLimit-5)+" copy";
        this.original=null;
        refresh();
        show("Copy created · save to keep");
      });
      const transfer=group(body,2);
      command(transfer,"Import","import",()=>choose(".puvlist",false,async file=>{
        if(file.size>1048576) throw Error("Playlist too large");
        load(nameOf(file),await file.text());
      },show));
      command(transfer,"Export","export",()=>download((validName(this.name)?this.name:defaultName)+".puvlist",playlist(list)));
      const manage=group(body,2);
      command(manage,"Restore songs","restore",()=>{
        if(!m.station.length) return show("No station tracks available");
        m.replace(m.station);
        this.start=0;
        this.name=defaultName;
        this.original=null;
        refresh();
        show(m.station.length+" station tracks restored");
      });
      if(this.original) {
        command(manage,"Rename","rename",async()=>{
          const next=this.name, old=this.original;
          if(!validName(next)) return show("Enter a playlist name");
          if(this.saved.includes(next)) return show("That name is already in use");
          try {
            await store("readwrite",s=>{
              const get=s.get(old);
              get.onsuccess=()=>{
                if(!get.result) return s.transaction.abort();
                s.add(get.result,next);
                s.delete(old);
              };
              return get;
            });
            if(this.original===old) this.original=next;
            await this.updateNames();
            show("Playlist renamed");
          } catch {show("Cannot rename this playlist");}
        });
      } else command(manage,"Saved lists","folder",()=>visit(2));
      const info=ink("Local files stay on this device");
      info.className="version-note";
      body.append(info);
      return;
    }
    this.queue(body,refresh,add,listPages);
  }

  queue(body,refresh,add,listPages) {
    const m=this.music, list=m.songs, index=m.index;
    if(!list.length) {
      body.append(ink("No songs in your queue"));
      action(body,"Add tracks",add).dataset.library="add";
      body.tick=()=>{ if(m.songs.length) refresh(); };
      return;
    }
    const count=Math.ceil(list.length/5);
    this.start=Math.min(Math.floor(this.start/5),count-1)*5;
    const turn=listPages("Track page",count,this.start/5,i=>{this.start=i*5;});
    const active=list[index];
    const missing=t=>!t.local&&!t.file;
    body.classList.add("track-queue");
    const current=action(body,active.title,()=>{this.start=index;refresh();});
    current.dataset.library="now";
    current.firstChild.className="track-title";
    current.append(ink((index+1)+" / "+list.length));
    body.tick=()=>{
      if(index!==m.index || list!==m.songs) {this.start=m.index;refresh();return;}
      const playing=m.playing?"yes":"no";
      if(body.dataset.playing!==playing) body.dataset.playing=playing;
    };
    body.tick();
    current.title="Show current track · "+active.title;
    current.setAttribute("aria-label",current.title+" · "+(index+1)+" / "+list.length);
    for(let i=this.start; i<Math.min(list.length,this.start+5); i++) {
      const t=list[i];
      const row=group(body,2);
      row.style.gridTemplateColumns="minmax(0,1fr) 34px";
      row.classList.add("queue-line");
      const label=(missing(t)?"Locate · ":"")+t.title;
      const btn=action(row,label,()=>{
        if(missing(t)) return choose(".mp3,.wav",false,file=>this.add([file],t),this.show);
        if(index!==i) m.select(i-index,true);
        else if(m.playing) m.pause(); else m.play();
        refresh();
      });
      btn.title=t.title;
      btn.firstChild.className="track-title";
      if(t.duration) btn.append(ink(clock(t.duration)));
      btn.dataset.library=missing(t)?"folder":i===index?"playing":"note";
      btn.setAttribute("aria-pressed",i===index);
      if(missing(t) || index===i || index+1===i) continue;
      const next=action(row,"+1",()=>{
        list.splice(i,1);
        m.index=index-Number(i<index);
        list.splice(m.index+1,0,t);
        this.start=m.index;
        this.show("Playing next · "+t.title);
        refresh();
      });
      next.dataset.library="next";
      next.title="Play next";
      next.setAttribute("aria-label","Play next · "+t.title);
    }
    const edit=group(body,4);
    edit.classList.add("queue-actions");
    const reorder=delta=>{
      const to=index+delta;
      if(to<0 || to>=list.length) return;
      [list[index],list[to]]=[list[to],list[index]];
      m.index=to;
      this.start=to;
      refresh();
    };
    action(edit,"Move ↑",()=>reorder(-1)).disabled=!index;
    action(edit,"Move ↓",()=>reorder(1)).disabled=index===list.length-1;
    action(edit,"Remove",()=>{
      const resume=m.playing;
      m.pause();
      delete active.audio;
      list.splice(index,1);
      m.index=Math.min(index,list.length-1);
      m.select(0,resume);
      refresh();
    }).disabled=list.length===1;
    action(edit,"Add",add);
    const tools=["up","down","remove","add"];
    [...edit.children].forEach((b,i)=>{
      b.dataset.library=tools[i];
      if(i<2) {
        b.title=i?"Move down":"Move up";
        b.setAttribute("aria-label",b.title);
        b.firstChild.textContent=i?"Down":"Up";
      }
    });
    body.onkeydown=e=>{
      if(!e.ctrlKey || !["ArrowUp","ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      reorder(e.key==="ArrowUp"?-1:1);
    };
    body.onwheel=e=>{
      if(!e.deltaY||e.ctrlKey||list.length<=5) return;
      e.preventDefault();
      turn?.(this.start/5+Math.sign(e.deltaY));
    };
  }
}
