// Use the system's animated pointer. Overlapping foreground jobs own their
// own release so a canceled import cannot clear a still-running export.
const waits = new Set();
function syncPointer() {
  document.documentElement.toggleAttribute("data-busy", waits.size > 0 && !document.pointerLockElement);
}
globalThis.document?.addEventListener("pointerlockchange", syncPointer);

export function beginWait(immediate = false) {
  const release = () => {
    clearTimeout(timer);
    if (waits.delete(release)) syncPointer();
  };
  const show = () => { waits.add(release); syncPointer(); };
  const timer = immediate ? null : setTimeout(show, 150);
  if (immediate) show();
  return release;
}

export function whileWaiting(result) {
  return result?.then ? Promise.resolve(result).finally(beginWait()) : result;
}

export function choose(accept, multiple, receive, show) {
  const picker=document.createElement("input");
  picker.type="file";
  picker.accept=accept;
  picker.multiple=multiple;
  picker.onchange=async()=>{
    if (!picker.files.length) return;
    try { await whileWaiting(receive(multiple ? [...picker.files] : picker.files[0])); }
    catch (e) { show(e.message || "Could not read the file"); }
  };
  picker.click();
}

export function download(name, data) {
  const link=document.createElement("a");
  link.download=name;
  link.href=URL.createObjectURL(data instanceof Blob ? data : new Blob([data],{type:"text/plain"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

// PNG and MP4 are already compressed. Store them once in one standard ZIP
// so a browser needs a single save permission, even for seven previews.
export async function savePreviews() {
  const name="PUvniverse previews "+new Date().toISOString().replaceAll(":","-").slice(0,19)+".zip";
  const file=await window.showSaveFilePicker?.({suggestedName:name,
    types:[{description:"PUvniverse previews",accept:{"application/zip":[".zip"]}}]});
  const table=Uint32Array.from({length:256},(_,c)=>{
    for(let i=0;i<8;i++) c=(c>>>1)^(c&1?0xedb88320:0);
    return c;
  });
  const now=new Date();
  const clock=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
  const day=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  const short=n=>[n&255,n>>>8&255];
  const long=n=>[...short(n),...short(n>>>16)];
  const entries=[],directory=[];
  let offset=0;
  return {
    async add(label,blob) {
      let crc=-1;
      for await(const chunk of blob.stream()) for(const byte of chunk)
        crc=table[(crc^byte)&255]^(crc>>>8);
      const path=new TextEncoder().encode(label);
      const fields=[...short(20),...short(0x800),0,0,...short(clock),...short(day),
        ...long(~crc),...long(blob.size),...long(blob.size),...short(path.length),0,0];
      const local=new Uint8Array([80,75,3,4,...fields,...path]);
      directory.push(new Uint8Array([80,75,1,2,...short(20),...fields,0,0,0,0,0,0,0,0,0,0,...long(offset),...path]));
      entries.push(local,blob);
      offset+=local.length+blob.size;
    },
    async save() {
      const n=directory.length;
      const end=new Uint8Array([80,75,5,6,0,0,0,0,...short(n),...short(n),
        ...long(directory.reduce((sum,d)=>sum+d.length,0)),...long(offset),0,0]);
      const zip=new Blob([...entries,...directory,end],{type:"application/zip"});
      if(!file) return download(name,zip);
      const writer=await file.createWritable();
      try { await writer.write(zip); await writer.close(); }
      catch(error) { await writer.abort().catch(()=>{}); throw error; }
    }
  };
}

export function field(parent, label, value, limit, changed) {
  const input=document.createElement("input");
  input.type="text";
  input.maxLength=limit;
  input.placeholder=label;
  input.setAttribute("aria-label",label);
  input.value=value;
  input.oninput=()=>changed(input.value);
  input.onfocus=()=>input.select();
  parent.append(input);
  return input;
}
