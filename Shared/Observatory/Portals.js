import { bounds } from "./Layout.js";
import { qualityNames } from "./Quality.js";
import controls from "./Shared/Controls.js";
import { catalog } from "./Catalog.js";
import { whileWaiting } from "./Files.js";

export function defaults() {
  return Object.fromEntries(controls.map(([,id,,, ,v]) => [id, v]));
}

export function ink(text) {
  const node = document.createElement("span");
  node.dataset.particles = "";
  node.textContent = text;
  return node;
}

export function action(parent, title, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "panel-button";
  button.append(ink(title));
  button.onclick = event => whileWaiting(run.call(button, event));
  parent.append(button);
  return button;
}

export function group(host, columns) {
  const row = document.createElement("div");
  row.className = "tools-row";
  row.style.gridTemplateColumns = "repeat(" + columns + ",minmax(0,1fr))";
  host.append(row);
  return row;
}

const pages = [["Camera","Music","Electron","Video"],["Colors","Stars","Clouds","Optics","Universe"]];
// Follow the native result order and send each action to its own section.
function searchActions(side) {
  const entries = [];
  const add = (page,leaf,...titles) => titles.forEach(title=>entries.push([title,page,leaf]));
  if (side) {
    entries.push(["Particle quality","",0,qualityNames.join("/")]);
    add("",0,"Volumetric density","Star richness","Generate 4K image");
    for (const [short,full] of bands) entries.push([full,"Optics",2,short]);
    add("Colors",0,"Palette","Deep blue","Glacier","Violet","Adaptive","Custom color","Region tint","Nursery","Verdant","Ember");
    add("Universe",0,"Save environment","Load environment","New environment","Import settings","Export settings");
  } else {
    add("",0,"Auto flight","Pause motion","Flight speed","Field of view","Binary star","Black hole","Reset view");
    add("Camera",1,"Keyboard guide");
    add("Music",0,"Playlist");
    add("Music",2,"Saved playlists");
    add("Music",0,"Play next");
    add("Music",1,"Rename","Duplicate","Shuffle","Add tracks","Save","Import","Export","Restore songs");
    add("Video",0,"Song","Quality","Export MP4","Preview 3 s","4K","Big Bang","Show menus","Run Guide");
    add("Video",1,"Generate previews","Screenshots","Videos");
  }
  return entries;
}
const destinations = {
  Camera:["Movement","Shortcuts"],
  Music:["Queue","Manage","Saved","Packs"],
  Video:["Movie","Previews"],
  Electron:["Sound","Motion","Energy"],
  Stars:["Starlight","Motion"],
  Clouds:["Gas","Dust","Distance"],
  Optics:["Lens","Finish","Scope"]
};
const bands = [["Near IR","Near infrared"],["Mid IR","Mid infrared"],["UV","Ultraviolet"],["X-ray","X-ray"]];
const controlAliases = { spectrum:"Spectrum", telescope:"Visible light", milkyWay:"Galaxy", coreLight:"Galactic core", farDust:"Far dust" };
const searchKey = text => text.toLowerCase().replace(/[\s-]+/g,"");

// The guide, search results and page controls must resolve a slider identically.
export function pageFor(name,index) {
  if(name==="Clouds") return index<3 ? 0 : index<5 ? 1 : 2;
  return Math.floor(index / (name==="Electron" ? 3 : 4));
}

function scopeControls(body,[toggle,wavelength,mix],settings,slider,invalidate) {
  const power=action(body,toggle[2],()=>select(1-settings.telescope,settings.spectrum));
  power.className="toggle";
  power.id=toggle[1];
  power.setAttribute("role","switch");
  power.append(document.createElement("i"));

  const field=document.createElement("fieldset");
  field.className="wavelength";
  const legend=document.createElement("legend");
  const status=ink("");
  legend.append(ink(wavelength[2]),status);
  const row=document.createElement("div");
  row.className="segment-row";
  row.id=wavelength[1];
  field.append(legend,row);
  body.append(field);
  const buttons=bands.map(([label,full],index)=>{
    const b=action(row,label,()=>select(1,index));
    b.className="";
    b.setAttribute("aria-label",label===full ? label : label+" ("+full+")");
    b.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
      e.preventDefault();
      const next=e.key==="Home"?0:e.key==="End"?bands.length-1:
        (index+bands.length+(e.key==="ArrowLeft"?-1:1))%bands.length;
      buttons[next].focus({preventScroll:true});
      select(1,next);
    };
    return b;
  });
  const updateMix=slider(mix);
  function sync() {
    const {telescope,spectrum}=settings;
    power.setAttribute("aria-checked",!!telescope);
    status.textContent=telescope ? bands[spectrum][1] : "Visible";
    row.toggleAttribute("data-standby",!telescope);
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",i===spectrum));
    updateMix();
  }
  function select(enabled,index) {
    settings.telescope=enabled;
    settings.spectrum=index;
    sync();
    invalidate();
  }
  sync();
  return sync;
}

function pageLinks(parent,title,count,current,labels,choose) {
  const links=document.createElement("nav");
  links.className="page-portals";
  links.setAttribute("aria-label",title);
  const looping=!labels;
  const select=(index,back=index<current)=>{
    const target=(index+count)%count;
    if (target!==current) choose(target,!!links.querySelector(":focus-visible"),back);
  };
  if(looping) links.classList.add("loop-pages");
  for(const [i,label] of (labels??["Previous","Next"]).entries()) {
    const button=action(links,label,()=>looping ? select(current+(i?1:-1),!i) : select(i));
    button.className="page-portal";
    button.dataset.index=i;
    if (looping) {
      button.setAttribute("aria-label",label+" "+title.toLowerCase());
      button.title=label+" · "+((current+count+(i?1:-1))%count+1)+" / "+count;
    } else button.setAttribute("aria-pressed",i===current);
    button.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
      e.preventDefault();
      const at=looping ? current : i;
      if(e.key==="Home" || e.key==="End") select(e.key==="Home"?0:count-1);
      else select(at+(e.key==="ArrowLeft"?-1:1),e.key==="ArrowLeft");
    };
  }
  if(looping) {
    const number=ink((current+1)+" / "+count);
    number.className="page-count";
    number.setAttribute("aria-live","polite");
    links.append(number);
  }
  parent.append(links);
  return links;
}

function pageRow(links,travel) {
  if (!links) return null;
  const buttons=links.querySelectorAll("button");
  const count=buttons.length;
  const first=bounds(buttons[0]);
  const stride=bounds(buttons[1]).x-first.x;
  const hot=links.querySelector("button:is(:hover,:focus-visible)") || links.querySelector('[aria-pressed="true"]');
  const index=travel ? travel.index : [...buttons].indexOf(hot);
  return {row:[first.x+(first.width-stride)/2,first.y+16,stride,index+1],count};
}

export class Portals {
  constructor(settings, makeSlider, open, invalidate, library) {
    this.settings = settings;
    this.panels = pages.map((names, side) => {
      const host = document.getElementById(side ? "generator" : "flight");
      const guide = host.querySelector(".flight-guide");
      guide?.remove();
      const home = [...host.children];
      const nav = document.createElement("nav");
      nav.className = "portals";
      nav.setAttribute("aria-label",side ? "Universe pages":"Flight pages");
      const bar = document.createElement("div");
      bar.className = "menu-search";
      const search = document.createElement("input");
      search.type = "search";
      search.maxLength = 24;
      search.placeholder = side ? "Search universe" : "Search flight";
      search.setAttribute("aria-label",search.placeholder);
      const state = {host,nav,slot:0,hot:-1,heat:0,selected:"",next:"",side,elapsed:1,leaf:0,pages:{}};
      const index = [];
      const specs = {};
      for (const name of names) {
        const list = specs[name] = controls.filter(([page])=>page===name);
        index.push([name,name,0],...(destinations[name]??[]).map((title,i)=>[title,name,i]),
          ...list.map(([,id,title],i)=>[title,name,pageFor(name,i),controlAliases[id]]));
      }
      index.push(...searchActions(side));
      // Rebuild only the music portion of search when a published list changes.
      const fixed=index.length;
      let indexed, searching=false;
      const syncCatalog=async()=>{
        if (side || settings.touring) return;
        const {albums,status}=catalog;
        await whileWaiting(catalog.refresh());
        if (albums===catalog.albums && status===catalog.status) return;
        if (albums!==catalog.albums) library.catalogChanged();
        if (settings.touring || (state.elapsed<1 && !state.swapped)) return;
        if (search.value || (state.selected==="Music" && state.leaf===3)) {
          swap();
          invalidate();
        }
      };
      const navigate = (name,leaf,focus=false,trip=null,album=null,song=null) => {
        if (state.elapsed < 1) return;
        if (!side && !settings.touring && !trip?.loop) {
          library.browse(album,song);
          if (name==="Music" && leaf===3 && (state.selected!=="Music" || state.leaf!==3)) syncCatalog();
        }
        state.clearSearch=!trip;
        state.trip=trip;
        state.slot = Math.max(0,names.indexOf(name||state.selected));
        state.reverse = trip ? trip.reverse : !name;
        state.next=name;
        state.leaf=leaf;
        state.elapsed=0;
        state.swapped=false;
        state.focus=focus;
        host.inert=true;
        invalidate();
      };
      const swap = () => {
        const name = state.next;
        if (state.trip?.apply) {
          state.trip.apply();
          state.trip.apply=null;
        }
        if (state.clearSearch) {
          search.value="";
          state.clearSearch=false;
        }
        state.selected = name;
        if (!side) {
          search.placeholder=name==="Music" && state.leaf===3?"Search songs":"Search flight";
          search.setAttribute("aria-label",search.placeholder);
        }
        const query = searchKey(search.value);
        if (!side && query && indexed!==catalog.albums) {
          index.length=fixed;
          indexed=catalog.albums;
          for (const album of indexed) {
            index.push([album.title,"Music",3,"Albums GitHub "+album.file,album]);
            for (const song of album.songs) index.push([song.title,"Music",3,null,album,song]);
          }
        }
        searching=!!query;
        const results = query ? index.filter(([label,,,alias])=>searchKey(label).includes(query) ||
          (alias && searchKey(alias).includes(query))) : [];
        const list = specs[name]??[];
        const count = query ? Math.max(1,Math.ceil(results.length/5)) :
          destinations[name]?.length ?? 1;
        const leaf = Math.min(count-1,state.leaf);
        if (!query) state.pages[name]=leaf;
        for (const [i,button] of [...nav.children].entries()) {
          const active = name === names[i];
          button.firstChild.textContent = active ? "Return" : names[i];
          button.title = active ? "Return to main controls" : names[i];
          button.setAttribute("aria-pressed", String(active));
        }
        for(const node of [...host.children]) if(node!==nav && node!==bar) node.remove();
        state.subnav=state.listnav=null;
        if(count>1) {
          state.subnav=pageLinks(host,query?"Results page":name+" sections",count,leaf,
            query?null:destinations[name],(index,keyboard,reverse)=>{
              navigate(name,index,keyboard,{level:"subnav",index:query?Number(!reverse):index,reverse,loop:!!query});
            });
        }
        state.tick = state.syncScope = state.syncMilkyWay = null;
        if (!name && !query) { host.append(...home); return; }
        const body = document.createElement("div");
        body.className = "tools";
        body.dataset.page = name;
        host.append(body);
        if (query) {
          if (!results.length) body.append(ink("No matching controls"));
          for (const [title,page,n,,album,song] of results.slice(leaf*5,leaf*5+5)) {
            const label=album ? title+(album.adult?" · 18+":song?"":" · Pack") :
              !page||title===page?title:page+" · "+title;
            const result=action(body,label,()=>navigate(page,n,true,null,album,song));
            if(album) {
              result.dataset.library=song?"note":"record";
              result.dataset.album=catalog.albums.indexOf(album);
              result.firstChild.className="track-title";
              result.title=label;
            }
          }
        } else {
          const slider=([,id,label,min,max,initial])=>{
            const flyby = id === "meteors" || id === "flybyMatch";
            const format = v=>id==="exposure" ? (v>=0?"+":"")+v.toFixed(2)+" EV" :
              id==="dust" ? (v>0.0005?"+":"")+v.toFixed(2) :
              id==="overlayOpacity" || max===1 ? Math.round(100*v)+"%" : v.toFixed(2)+(id==="bloom"?"":"×");
            return makeSlider(body,id,label,min,max,format,["motionSpeed","exposure","bloom"].includes(id),flyby ? initial : undefined);
          };
          const section=list.filter((_,i)=>pageFor(name,i)===leaf);
          if (name==="Optics" && leaf===2) state.syncScope=scopeControls(body,section,settings,slider,invalidate);
          else for(const spec of section) {
            const sync=slider(spec);
            if(spec[1]==="milkyWay") state.syncMilkyWay=sync;
          }
          if (name==="Camera" && leaf) body.append(guide);
          const refresh=()=>{
            if (!body.isConnected) return;
            const active=body.querySelector("button:focus-visible");
            swap();
            if (active) {
              const buttons=[...host.querySelectorAll(".tools button:enabled")];
              const label=active.getAttribute("aria-label");
              const same=buttons.find(b=>label ? b.getAttribute("aria-label")===label : b.textContent===active.textContent);
              (same || buttons[0] || search).focus({preventScroll:true});
            }
            invalidate();
          };
          if (list.length) {
            const restore=action(body,"Restore defaults",() => {
              for (const [,id,,,,value] of list) settings[id] = value;
              refresh();
            });
            if (!side) restore.dataset.library="restore";
          }
          const listPages=(title,pages,at,apply)=>{
            if(pages<2) return;
            const turn=(index,keyboard=false,reverse=index<at)=>{
              const page=(index+pages)%pages;
              if(page===at) return;
              navigate(name,leaf,keyboard,{level:"listnav",index:Number(!reverse),reverse,loop:true,apply:()=>apply(page)});
            };
            state.listnav=pageLinks(body,title,pages,at,null,turn);
            return turn;
          };
          if(name==="Music" && leaf===3) body.openPack=(album,trigger)=>
            navigate(name,leaf,trigger.matches(":focus-visible"),{level:"subnav",index:leaf,reverse:!album},album);
          open(name,body,leaf,refresh,listPages);
        }
        state.tick = body.tick;
      };
      state.swap=swap;
      state.settle=()=>{
        if (state.elapsed < 1 && !state.swapped) swap();
        state.elapsed=1;
        state.heat=0;
        state.trip=null;
        host.inert=false;
        delete host.dataset.passage;
      };
      state.snapshot=()=>({name:state.next,leaf:state.leaf,pages:{...state.pages},query:state.clearSearch?"":search.value});
      state.restore=snapshot=>{
        state.pages=snapshot.pages;
        state.clearSearch=false;
        state.trip=null;
        delete host.dataset.passage;
        state.next=snapshot.name;
        state.leaf=snapshot.leaf;
        state.elapsed=1;
        search.value=snapshot.query;
        host.inert=false;
        swap();
      };
      state.visit=(name,leaf)=>{
        if(state.elapsed<1) state.settle();
        if(state.selected===name && !search.value && state.leaf!==leaf && state.subnav)
          navigate(name,leaf,false,{level:"subnav",index:leaf,reverse:leaf<state.leaf});
        else if(state.selected!==name || state.leaf!==leaf || search.value) navigate(name,leaf);
      };
      names.forEach((name,slot) => {
        const button = action(nav,name,() => navigate(name===state.selected?"":name,state.pages[name]??0,button.matches(":focus-visible")));
        button.className="portal";
      });
      host.prepend(nav,bar);
      bar.append(search);
      search.oninput=()=>{
        const hasQuery=Boolean(searchKey(search.value));
        if(hasQuery && !searching) syncCatalog();
        state.leaf=hasQuery ? 0 : state.pages[state.selected]??0;
        swap();
        invalidate();
      };
      search.onkeydown=e=>{
        // A space or hyphen has no results. The visible buttons then belong
        // to the current page and can include Restore defaults.
        if(e.key!=="Enter" || e.isComposing || !searching || host.inert) return;
        e.preventDefault();
        host.querySelector(".tools button")?.click();
      };
      swap();
      return state;
    });
  }

  update(dt,reduced,hidden,roomTransition,panels) {
    this.moving = false;
    return this.panels.map(state => {
      const {host,nav,side,slot,next} = state;
      const pace = this.settings.portalSpeed;
      const speed = this.settings.touring && pace ? Math.max(1,pace) : pace;
      const finish = hidden || host.hidden || reduced || !speed || (side && roomTransition);
      if (state.elapsed < 1) {
        // Preserve the departure and arrival even after a slow layout frame.
        const step=Math.min(1/12,dt*speed/(state.trip?.loop ? .42 : .70));
        state.elapsed = finish ? 1 : Math.min(1,state.elapsed + step);
        if (state.elapsed>=.5 && !state.swapped) { state.swap(); state.swapped=true; }
        if (state.elapsed===1) {
          if (!side || !roomTransition) host.inert = false;
          if (state.focus && !hidden && !host.hidden && !roomTransition) {
            const page=state.trip && state[state.trip.level]?.querySelector('[data-index="'+state.trip.index+'"]');
            (page || nav.children[slot]).focus({preventScroll:true});
          }
          state.trip=null;
        } else this.moving = true;
      }
      if (state.elapsed<1) host.dataset.passage=String(Math.min(1,5*Math.min(state.elapsed,1-state.elapsed)));
      else if (host.dataset.passage) delete host.dataset.passage;
      if (host.hidden || hidden || (side && roomTransition)) return null;
      if (state.elapsed===1) state.tick?.();
      panels.position(host);
      if(!this.settings.touring && host.dataset.covered==="true") {host.inert=true; return null;}
      const box = bounds(host);
      const rail = bounds(nav);
      const stride = rail.width/nav.children.length;
      const over = [...nav.children].findIndex(b => b.matches(":hover,:focus-visible"));
      const t = state.elapsed;
      const active=t<1 && !state.trip?slot:over;
      if (active>=0 && state.hot!==active) { state.hot=active; state.heat=0; }
      const target=Number(active>=0);
      state.heat=reduced?target:target+(state.heat-target)*Math.exp(-dt*17);
      const hot=state.heat>.01 ? 1+state.hot+.5*(1-state.heat) : 0;
      const clip=bounds(host.parentElement);
      const trip=state.trip;
      const dock=trip && state[trip.level];
      const y=Math.max(dock?bounds(dock).bottom+3:box.top+119,clip.top);
      if (t<1) host.dataset.dock=String(y-box.top);
      const pages=pageRow(state.subnav,trip?.level==="subnav" && trip);
      const list=pageRow(state.listnav,trip?.level==="listnav" && trip);
      const targetRow=dock && (dock===state.subnav?pages:list);
      const aim=targetRow?.row;
      const bottom=Math.min(clip.bottom,box.bottom+2);
      if (bottom<=y) return null;
      return {row:[rail.left,box.top+31,stride,hot],pages,list,
        x:box.left-1,y,width:box.width+2,height:bottom-y,
        xEnd:aim ? aim[0]+(aim[3]-.5)*aim[2] : rail.left+(slot+.5)*stride,
        yEnd:aim ? aim[1] : box.top+31,
        progress:t<.5?2*t:2*t-2,zone:state.reverse?-2:2};
    });
  }
}
