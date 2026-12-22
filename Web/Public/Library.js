import { action, group, ink } from "./Portals.js";
import { retired } from "./Shared/Music%20tracks.js";
import { choose, download, field } from "./Files.js";

const header="PUvniverse playlist 1";
const clock=d=>d ? Math.floor(d/60)+":"+String(Math.floor(d%60)).padStart(2,"0"):"–";
const clean=name=>name.replace(/[\x00-\x1f\\/:*?"<>|]/g," ").trim().slice(0,128);
const nameOf=file=>clean(file.name.replace(/\.[^.]+$/,"")) || "Untitled";

export function playlist(tracks) {
  return header+"\n"+tracks.map(t=>[t.key,Math.round((t.duration||0)*1000),clean(t.title)].join("\t")).join("\n")+"\n";
}

export function parse(text, music) {
  const [signature,...items]=text.replace(/\r?\n$/,"").split(/\r?\n/);
  if (signature!==header || !items.length || items.length>1000) throw Error("Invalid playlist");
  const sources=new Map([...music.bundled,...music.songs].map(t=>[t.key,t]));
  return items.map(line=>{
    const match=/^(song\d+|[a-f0-9]{64})\t(\d{1,9})\t([^\t\r\n\\/:]{1,259})$/.exec(line);
    if(!match) throw Error("Invalid playlist entry");
    const [,savedKey,ms,title]=match;
    const key=retired[savedKey]??savedKey;
    // Each queue position has its own identity, even when two songs share a file.
    const source=sources.get(key);
    if (!source && key.startsWith("song")) throw Error("Unknown bundled song");
    if (!source) return {key,title:clean(title),duration:Number(ms)/1000};
    return {key,title:source.title,duration:source.duration,file:source.file,local:source.local};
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
    this.name="My playlist";
    this.start=this.savedStart=0;
    this.saved=[];
    this.updateNames();
  }

  async updateNames() {
    try { this.saved=await store("readonly",s=>s.getAllKeys());this.redraw?.(); }
    catch { this.unavailable=true; }
  }

  async add(files) {
    const m=this.music;
    let added=0;
    for (const local of files) {
      if(!/\.(mp3|wav)$/i.test(local.name) || !local.size || local.size>256*1024*1024) continue;
      try {
        const bytes=await local.arrayBuffer();
        const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
        const audio=await m.audioContext().decodeAudioData(bytes);
        const track={key,local,title:nameOf(local),duration:audio.duration};
        const existing=m.songs.filter(t=>t.key===key);
        if(existing.length) existing.forEach(t=>Object.assign(t,track));
        else if(m.songs.length<1000) m.songs.push(track);
        else break;
        added++;
      } catch { /* Continue with the remaining user-selected files. */ }
    }
    this.start=Math.max(0,m.songs.length-1);
    this.show(added+" of "+files.length+" tracks ready · save to keep locally");
    this.redraw?.();
  }

  open(body,leaf,refresh,listPages) {
    const m=this.music, list=m.songs, show=this.show;
    this.redraw=refresh;
    const add=()=>choose(".mp3,.wav",true,files=>this.add(files),show);
    const load=(name,text,files={})=>{
      const tracks=parse(text,m);
      for(const track of tracks) if(!track.file && files[track.key] instanceof File) track.local=files[track.key];
      this.name=clean(name).slice(0,32);
      this.original=this.saved.includes(this.name)?this.name:null;
      this.start=0;
      m.replace(tracks);
      const lost=tracks.filter(t=>!t.local&&!t.file).length;
      show(lost ? lost+" missing · add original files to relink" : this.name+" loaded");
      refresh();
    };
    if(leaf===2) {
      body.append(ink(this.unavailable?"Storage unavailable":"Saved on this device · "+this.saved.length));
      const count=Math.ceil(this.saved.length/5);
      this.savedStart=Math.min(this.savedStart,Math.max(0,count-1)*5);
      listPages("Playlist page",count,this.savedStart/5,index=>{this.savedStart=index*5;});
      for(const name of this.saved.slice(this.savedStart,this.savedStart+5)) {
        action(body,name,async()=>{
          try {
            const {text,files}=await store("readonly",s=>s.get(name));
            load(name,text,files);
          } catch {show("Cannot open saved playlist");}
        });
      }
      if(!this.saved.length) body.append(ink("Save your first playlist under Manage"));
      return;
    }
    if(leaf===1) {
      body.append(ink("Playlist name"));
      field(body,"Playlist name",this.name,32,text=>{this.name=text;});
      body.append(ink("Save keeps local audio in this browser"));
      const tools=group(body,2);
      action(tools,"Add tracks",add);
      action(tools,"Shuffle",()=>{
        const playing=list[m.index];
        for(let i=list.length-1;i>0;i--){
          const j=Math.floor(Math.random()*(i+1));
          [list[i],list[j]]=[list[j],list[i]];
        }
        m.index=list.indexOf(playing);
        this.start=m.index;
        show("Queue shuffled");
      });
      action(tools,"Save",async()=>{
        const name=clean(this.name);
        if(!name) return show("Enter a playlist name");
        const files=Object.fromEntries(list.filter(t=>t.local).map(t=>[t.key,t.local]));
        try {
          const text=playlist(list);
          await store("readwrite",s=>s.put({text,files},name));
          this.original=name;
          await this.updateNames();
          show("Saved locally · "+name);
        } catch {show("Cannot save · check browser storage");}
      });
      action(tools,"Restore songs",()=>{m.replace(m.bundled);this.start=0;refresh();show(m.bundled.length+" bundled songs restored");});
      action(tools,"Import",()=>choose(".puvlist",false,async file=>{
        if(file.size>1048576) throw Error("Playlist too large");
        load(nameOf(file),await file.text());
      },show));
      action(tools,"Export",()=>download((clean(this.name)||"Playlist")+".puvlist",playlist(list)));
      if(this.original) {
        action(tools,"Rename",async()=>{
          const next=clean(this.name), old=this.original;
          if(!next || this.saved.includes(next)) return show("Enter a new playlist name first");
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
            this.original=next;
            await this.updateNames();
            show("Renamed to "+next);
          } catch {show("Cannot rename this playlist");}
        });
        action(tools,"Duplicate",()=>{
          this.name=clean(this.name).slice(0,26)+" copy";
          this.original=null;
          refresh();
          show("Copy created · save to keep");
        });
      }
      body.append(ink("Export includes the list only"));
      return;
    }
    this.queue(body,refresh,add,listPages);
  }

  queue(body,refresh,add,listPages) {
    const m=this.music, list=m.songs, index=m.index;
    const count=Math.ceil(list.length/5);
    this.start=Math.min(Math.floor(this.start/5),count-1)*5;
    const turn=listPages("Track page",count,this.start/5,i=>{this.start=i*5;});
    const active=list[index];
    const missing=t=>!t.local&&!t.file;
    const pin=ink((missing(active)?"Missing · ":"♪  ")+active.title);
    const current=action(body,"",()=>{this.start=index;refresh();});
    current.classList.add("queue-item");
    current.replaceChildren(pin,ink((index+1)+" / "+list.length));
    current.title="Show current track";
    for(let i=this.start; i<Math.min(list.length,this.start+5); i++) {
      const t=list[i];
      const row=group(body,2);
      row.style.gridTemplateColumns="minmax(0,1fr) 32px";
      row.classList.add("queue-line");
      const btn=action(row,t.title.length>29?t.title.slice(0,28)+"…":t.title,()=>{
        if(missing(t)) return add();
        if(index!==i) m.select(i-index,true);
        else if(m.playing) m.pause(); else m.play();
        refresh();
      });
      btn.setAttribute("aria-pressed",i===index);
      btn.classList.add("queue-item");
      btn.append(ink(missing(t)?"Relink":clock(t.duration)));
      const next=action(row,"+1",()=>{
        list.splice(i,1);
        m.index=index-Number(i<index);
        list.splice(m.index+1,0,t);
        this.start=m.index;
        this.show("Playing next · "+t.title);
        refresh();
      });
      next.disabled=missing(t) || index===i || index+1===i;
      next.title="Play next";
      next.setAttribute("aria-label","Play next · "+t.title);
    }
    const edit=group(body,4);
    const reorder=delta=>{
      const to=index+delta;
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
    body.onwheel=e=>{
      if(!e.deltaY||e.ctrlKey||list.length<=5) return;
      e.preventDefault();
      turn?.(this.start/5+Math.sign(e.deltaY));
    };
    body.tick=()=>{if(index!==m.index || list!==m.songs) {this.start=m.index;refresh();}};
  }
}
