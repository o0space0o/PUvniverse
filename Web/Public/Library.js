import { action, group, ink } from "./Portals.js";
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
    this.name=defaultName;
    this.start=this.savedStart=0;
    this.saved=[];
    this.updateNames();
  }

  async updateNames() {
    try { this.saved=await store("readonly",s=>s.getAllKeys());this.unavailable=false; }
    catch { this.unavailable=true; }
    this.redraw?.();
  }

  async add(files,missing=null) {
    if(this.adding) return this.show("Finish adding tracks first");
    this.adding=true;
    try { await this.addTracks(files,missing); }
    finally { this.adding=false; }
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

  open(body,leaf,refresh,listPages) {
    const m=this.music, list=m.songs, show=this.show;
    this.redraw=refresh;
    const add=()=>choose(".mp3,.wav",true,files=>this.add(files),show);
    // Use the existing section portals so these shortcuts keep the particle transition.
    const visit=index=>body.parentElement?.querySelector('.page-portals > [data-index="'+index+'"]')?.click();
    const load=(name,text,files)=>{
      const tracks=parse(text,m);
      for(const track of tracks) if(!track.file && files?.[track.key] instanceof File) track.local=files[track.key];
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
    if(leaf===2) {
      const count=Math.ceil(this.saved.length/5);
      this.savedStart=Math.min(this.savedStart,Math.max(0,count-1)*5);
      const turn=listPages("Playlist page",count,this.savedStart/5,index=>{this.savedStart=index*5;});
      body.append(ink(this.unavailable?"Storage unavailable":this.saved.length?"Saved on this device":"No playlists saved yet"));
      for(const name of this.saved.slice(this.savedStart,this.savedStart+5)) {
        action(body,name,async()=>{
          try {
            const {text,files}=await store("readonly",s=>s.get(name));
            load(name,text,files??{});
          } catch {show("Cannot open saved playlist");}
        });
      }
      if(turn) body.onwheel=e=>{
        if(!e.deltaY||e.ctrlKey) return;
        e.preventDefault();
        turn(this.savedStart/5+Math.sign(e.deltaY));
      };
      return;
    }
    if(leaf===1) {
      // Same row offsets as Interface::DrawLibrary in Windows.
      body.style.rowGap="0";
      body.style.alignItems="start";
      body.style.gridTemplateRows="28px 43px 41px 41px 42px 43px auto";
      body.append(ink("Playlist name"));
      field(body,"Playlist name",this.name,nameLimit,text=>{this.name=text;});
      const tools=group(body,2);
      action(tools,"Add track",add);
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
      const transfer=group(body,3);
      action(transfer,"Save",async()=>{
        const name=this.name;
        if(!validName(name)) return show("Enter a playlist name");
        const replace=name===this.original;
        if(!replace && this.saved.includes(name)) return show("That name is already in use");
        const files=Object.fromEntries(list.filter(t=>t.local).map(t=>[t.key,t.local]));
        try {
          const text=playlist(list);
          await store("readwrite",s=>replace ? s.put({text,files},name) : s.add({text,files},name));
          if(this.name===name && list===m.songs) this.original=name;
          await this.updateNames();
          show("Playlist saved");
        } catch(error) {show(error?.name==="ConstraintError"?"That name is already in use":"Cannot save · check browser storage");}
      });
      action(transfer,"Import",()=>choose(".puvlist",false,async file=>{
        if(file.size>1048576) throw Error("Playlist too large");
        load(nameOf(file),await file.text());
      },show));
      action(transfer,"Export",()=>download((validName(this.name)?this.name:defaultName)+".puvlist",playlist(list)));
      action(body,"Restore songs",()=>{
        m.replace(m.bundled);
        this.start=0;
        this.name=defaultName;
        this.original=null;
        refresh();
        show(m.bundled.length+" bundled songs restored");
      });
      const manage=group(body,2);
      action(manage,"Duplicate",()=>{
        this.name=shorten(this.name,nameLimit-5)+" copy";
        this.original=null;
        refresh();
        show("Copy created · save to keep");
      });
      if(this.original) {
        action(manage,"Rename",async()=>{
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
      } else action(manage,"Saved lists",()=>visit(2));
      body.append(ink("Local files stay on this device"));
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
    const shortTitle=(title,limit)=>title.length<=limit ? title :
      shorten(title,limit-6)+"…"+title.slice(-5).replace(/^[\uDC00-\uDFFF]/,"");
    const current=action(body,shortTitle(active.title,24)+"    "+(index+1)+" / "+list.length,()=>{this.start=index;refresh();});
    current.style.height="30px";
    current.title="Show current track";
    for(let i=this.start; i<Math.min(list.length,this.start+5); i++) {
      const t=list[i];
      const row=group(body,2);
      row.style.gridTemplateColumns="minmax(0,1fr) 34px";
      row.style.columnGap="5px";
      row.classList.add("queue-line");
      const label=(missing(t)?"Locate · ":"")+shortTitle(t.title,missing(t)?15:22)+(t.duration?"  ·  "+clock(t.duration):"");
      const btn=action(row,label,()=>{
        if(missing(t)) return choose(".mp3,.wav",false,file=>this.add([file],t),this.show);
        if(index!==i) m.select(i-index,true);
        else if(m.playing) m.pause(); else m.play();
        refresh();
      });
      btn.title=t.title;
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
      next.title="Play next";
      next.setAttribute("aria-label","Play next · "+t.title);
    }
    const edit=group(body,4);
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
    body.tick=()=>{if(index!==m.index || list!==m.songs) {this.start=m.index;refresh();}};
  }
}
