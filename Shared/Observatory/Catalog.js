// The Worker, browser and release tool all use this schema. Only data fields
// needed to identify and check the stored MP3 ranges cross the trust boundary.
const limit = 512 * 1024;
const hash = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const within = (value, max) => Number.isInteger(value) && value > 0 && value <= max;
const safeTitle = value => typeof value === "string" && within(value.length,120) &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]|[.]$|[\ud800-\udfff]/u.test(value) &&
  !/^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:[.]|$)/i.test(value);
const check = ok => { if (!ok) throw Error("Invalid music catalog"); };

export function validateCatalog(payload) {
  check(payload?.version === 1 && Array.isArray(payload.albums) && payload.albums.length <= 32);
  const names = new Set(), keys = new Set();
  return payload.albums.map(album => {
    const {title,file,release,size,digest,adult,songs} = album ?? {};
    check(safeTitle(title) && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,62}$/.test(title) && !title.includes("..") &&
      file === title+".zip" && !names.has(file.toLowerCase()) &&
      typeof release === "string" && /^music-[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(release) && !release.includes("..") &&
      within(size,256*1024*1024) && hash(digest) && typeof adult === "boolean" &&
      (file !== "24.12.26.zip" || adult) && Array.isArray(songs) && within(songs.length,31));
    names.add(file.toLowerCase());
    const titles = new Set(), digests = new Set(), spans = [];
    const tracks = songs.map(song => {
      const {title,ms,size:bytes,digest,offset,key,autoplay,chunks} = song ?? {};
      check(safeTitle(title) && !titles.has(title.toLowerCase()) && hash(digest) && !digests.has(digest) &&
        within(ms,3600000) && within(bytes,64*1024*1024) && within(offset,size-bytes) &&
        !spans.some(([a,b]) => offset < b && offset+bytes > a));
      titles.add(title.toLowerCase());
      digests.add(digest);
      spans.push([offset,offset+bytes]);
      const track = {title,ms,size:bytes,digest,offset};
      if (chunks !== undefined) {
        check(Array.isArray(chunks) && chunks.length===Math.ceil(bytes/262144) && chunks.every(hash));
        track.chunks=chunks;
      }
      if (key !== undefined) {
        check(typeof key === "string" && /^song\d{1,12}$/.test(key) && !keys.has(key));
        keys.add(key);
        track.key=key;
      }
      if (autoplay !== undefined) {
        check(typeof autoplay === "boolean");
        track.autoplay=autoplay;
      }
      return track;
    });
    return {title,file,release,size,digest,adult,songs:tracks};
  });
}

export async function readCatalog(response) {
  if (response.status !== 200 || !response.body || Number(response.headers.get("Content-Length")) > limit) {
    await response.body?.cancel();
    throw Error("Music catalog unavailable");
  }
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8",{fatal:true});
  let bytes=0, json="";
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      check(bytes<=limit);
      json+=decoder.decode(value,{stream:true});
    }
    return validateCatalog(JSON.parse(json+decoder.decode()));
  } finally { await reader.cancel(); }
}

// A different archive published under the same name must get a new URL.
export function albumUrl(album,song=null) {
  const index = song ? album.songs.indexOf(song) : -1;
  if (song && index<0) throw Error("Unknown track");
  return "/albums/"+encodeURIComponent(album.file)+"?"+(song?"track="+index+"&":"")+"v="+album.digest;
}

let loading;
export const catalog = {
  albums:[], status:"idle",
  seed(albums) {
    if (this.status === "idle") this.albums=albums;
  },
  refresh() {
    // Share simultaneous playback, search and pack requests. Empty is a
    // valid publication. An outage alone preserves the last verified list.
    if (!loading) loading = (async () => {
      try {
        const response = await fetch("/albums/catalog.json", {
          credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",
          signal:AbortSignal.timeout(10000)
        });
        const next = await readCatalog(response);
        if (JSON.stringify(this.albums)!==JSON.stringify(next)) this.albums=next;
        this.status="online";
      } catch { this.status="offline"; }
      return this.albums;
    })().finally(()=>{loading=null;});
    return loading;
  }
};
