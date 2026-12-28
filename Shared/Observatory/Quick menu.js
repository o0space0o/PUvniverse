// The DOM handles focus and hit testing. The same particle mask as the side
// panels paints the menu, including states, icons and keyboard hints.
export class QuickMenu {
  constructor(scene, actions, settings, available, invalidate) {
    const root = this.root = document.createElement("nav");
    root.id = "quick";
    root.hidden = true;
    root.setAttribute("role","menu");
    root.setAttribute("aria-label","Space shortcuts");
    scene.main.append(root);
    this.scene = scene;
    this.invalidate = invalidate;
    const items = [
      ["autoFlight","Auto flight","F"], ["paused","Pause motion","P"], ["reset","Reset view","R"],
      ["binaryStar","Point to binary star"], ["blackHole","Point to black hole"],
      ["still","Generate 4K image","F12"], ["chillzone","Chillzone"], ["hide","Hide interface","Tab"],
      ["docks","Reset menu positions"]
    ];
    for (const [id,label,key] of items) {
      const b = document.createElement("button");
      b.type="button";
      b.dataset.command=id;
      b.tabIndex=-1;
      b.setAttribute("role",["autoFlight","paused"].includes(id) ? "menuitemcheckbox" : "menuitem");
      b.textContent=label;
      if (key) b.dataset.key=key;
      b.onclick=()=>{
        this.close();
        if (id==="docks") scene.panels.reset();
        else if (id==="chillzone" && !scene.zone.hidden) actions.universe();
        else actions[id]();
      };
      root.append(b);
    }
    const open = (x,y,keyboard=false)=>{
      if (!available()) return;
      root.hidden=false;
      for (const b of root.children) {
        const id=b.dataset.command;
        if (id==="hide") b.textContent=settings.hidden ? "Show interface" : "Hide interface";
        if (id==="chillzone") b.textContent=scene.zone.hidden ? "Chillzone" : "Universe settings";
        if (b.role==="menuitemcheckbox") b.setAttribute("aria-checked",settings[id]);
      }
      this.place(x,y);
      if (keyboard) root.firstChild.focus({preventScroll:true});
      else scene.main.focus({preventScroll:true});
      invalidate();
    };
    window.addEventListener("contextmenu",e=>{
      e.preventDefault();
      if (e.target===document.getElementById("field") || e.target===scene.games.stage || root.contains(e.target)) open(e.clientX,e.clientY);
    });
    window.addEventListener("pointerdown",e=>{
      if (root.hidden || root.contains(e.target)) return;
      this.close(false);
      if ((e.target.id==="field" || e.target===scene.games.stage) && e.button===0) e.stopPropagation();
    },true);
    window.addEventListener("keydown",e=>{
      if (e.key==="ContextMenu" || (e.shiftKey && e.key==="F10")) {
        e.preventDefault();
        if (e.target.matches("input,textarea")) return;
        open(innerWidth/2,innerHeight/2,true);
        e.stopPropagation();
        return;
      }
      if (root.hidden) return;
      const items=Array.from(root.children), i=items.indexOf(document.activeElement);
      const last=items.length-1, key=e.key;
      if (["Home","End","ArrowUp","ArrowDown","Tab"].includes(key)) {
        const back=key==="ArrowUp" || key==="Tab" && e.shiftKey;
        const index=key==="Home" ? 0 : key==="End" ? last : i<0 ? (back?last:0) :
          (i+items.length+(back?-1:1))%items.length;
        items[index].focus({preventScroll:true});
      } else if (key==="Escape") this.close();
      else if ((key==="Enter" || key===" ") && i>=0) items[i].click();
      else {
        this.close();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    },true);
    for (const event of ["resize","blur"]) window.addEventListener(event,()=>this.close(false));
    document.body.addEventListener("scroll",()=>this.close());
  }

  close(focus=true) {
    if (this.root.hidden) return;
    this.root.hidden=true;
    if (focus) this.scene.main.focus({preventScroll:true});
    this.invalidate();
  }

  place(x,y) {
    const {root,scene}=this;
    const stage=scene.main.getBoundingClientRect();
    const blockers=[scene.title,scene.panels.flight,scene.universe,scene.games.root,scene.chillzone.controls,scene.music.host]
      .filter(el=>el.dataset.covered!=="true" && el.getClientRects().length).map(el=>el.getBoundingClientRect());
    const w=root.offsetWidth,h=root.offsetHeight;
    const xs=[x,x-w,10,innerWidth-w-10],ys=[y,y-h,10,innerHeight-h-10];
    for (const b of blockers) {
      xs.push(b.right+8,b.left-w-8);
      ys.push(b.bottom+8,b.top-h-8);
    }
    let best=Infinity, left, top;
    for(const u of xs) for (const v of ys) {
      const a=Math.max(0,Math.min(u,innerWidth-w-8)), b=Math.max(0,Math.min(v,innerHeight-h-8));
      const overlap=blockers.reduce((area,r)=>area+
        Math.max(0,Math.min(a+w,r.right+5)-Math.max(a,r.left-5))*
        Math.max(0,Math.min(b+h,r.bottom+5)-Math.max(b,r.top-5)),0);
      const cost=overlap*10000+Math.hypot(Math.max(0,a-x,x-a-w),Math.max(0,b-y,y-b-h));
      if (cost<best) { best=cost; left=a; top=b; }
    }
    root.style.left=Math.round(left-stage.left)+"px";
    root.style.top=Math.round(top-stage.top)+"px";
  }
}
