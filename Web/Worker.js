import { DurableObject } from "cloudflare:workers";
import bundledAlbums from "./Public/Shared/Albums.js";
import { readCatalog } from "./Public/Catalog.js";

const desktopOrigin = "https://chillzone.puvniverse.invalid";
const roomLimit = 64;
const voiceLimit = 6;
const maxVideoTiles = 12;
const viewersPerSource = 6;

// A release host may ignore Range. Discard the prefix and stop reading at the
// last MP3 byte, without buffering the archive or exposing neighbouring tracks.
function trackStream(body, { offset, size }) {
  const reader = body.getReader();
  const end = offset + size;
  let position = 0;
  return new ReadableStream({
    async pull(controller) {
      while (position < end) {
        const { done, value } = await reader.read();
        if (done) throw Error("Truncated release");
        const start = position;
        position += value.byteLength;
        if (position <= offset) continue;
        controller.enqueue(value.subarray(Math.max(0, offset - start), end - start));
        if (position >= end) {
          controller.close();
          await reader.cancel();
        }
        break;
      }
    },
    cancel() { return reader.cancel(); },
  });
}

// Retain only validated metadata, never a request body, signed URL or audio.
// Each isolate occasionally revalidates the same public manifest with GitHub.
const catalogSource = "https://raw.githubusercontent.com/o0space0o/PUvniverse/main/Shared/Albums.json";
let listing, tag, checked = 0, healthy = false;
async function currentAlbums() {
  const now = Date.now();
  if (now-checked < (healthy ? 30000 : 5000)) return listing ?? bundledAlbums;
  try {
    const headers = { Accept:"application/json", "User-Agent":"PUvniverse" };
    if (tag) headers["If-None-Match"]=tag;
    const source=await fetch(catalogSource, {
      // Keep redirects on this response so readCatalog can reject them.
      headers, redirect:"manual", cache:"no-store", signal:AbortSignal.timeout(6000)
    });
    if (source.status!==304 || !listing) {
      listing=await readCatalog(source);
      tag=source.headers.get("ETag");
    }
    healthy=true;
  } catch { healthy=false; }
  checked=Date.now();
  return listing ?? bundledAlbums;
}

function trackRange(value,size) {
  const parts=/^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!parts || (!parts[1] && !parts[2])) return null;
  const start=parts[1]?Number(parts[1]):Math.max(0,size-Number(parts[2]));
  const end=parts[1] && parts[2]?Math.min(size-1,Number(parts[2])):size-1;
  return start<=end ? {start,end} : null;
}

// Manual redirects keep even a signed asset URL confined to the GitHub CDN.
async function releaseAsset(album, method, headers) {
  const tag=encodeURIComponent(album.release), file=encodeURIComponent(album.file);
  const url="https://github.com/o0space0o/PUvniverse/releases/download/"+tag+"/"+file+"?v="+album.digest;
  const options={method,headers,redirect:"manual",cache:"no-store"};
  const source=await fetch(url,options);
  if (![301,302,303,307,308].includes(source.status)) return source;
  await source.body?.cancel();
  const next=new URL(source.headers.get("Location"));
  if (next.protocol!=="https:" || next.username || next.password ||
      !["release-assets.githubusercontent.com","objects.githubusercontent.com"].includes(next.host))
    throw Error("Unexpected release host");
  return fetch(next,options);
}

// Resolve only a published album and track. Client offsets are relative to
// the MP3 and are translated here, never forwarded to the ZIP host directly.
async function albumDownload(url, request) {
  const {method}=request;
  if (method !== "GET" && method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const albums=await currentAlbums();
  if (url.pathname==="/albums/catalog.json") {
    if (!healthy) return new Response(null,{status:503,headers:{"Cache-Control":"no-store"}});
    return new Response(method==="HEAD"?null:JSON.stringify({version:1,albums}),{headers:{
      "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
      "Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff"
    }});
  }
  const album=albums.find(item=>url.pathname==="/albums/"+encodeURIComponent(item.file));
  const index=url.searchParams.get("track"), version=url.searchParams.get("v");
  const song=/^(0|[1-9]\d*)$/.test(index) ? album?.songs[index] : undefined;
  if (!album || (index!==null && !song) || url.searchParams.size!==Number(index!==null)+Number(version!==null))
    return new Response(null,{status:404});
  if (version!==null && version!==album.digest)
    return new Response(null,{status:409,headers:{"Cache-Control":"no-store"}});

  const total=song?.size ?? album.size;
  const etag='"'+(song?.digest ?? album.digest)+'"';
  const rangeValue=song && method==="GET" && request.headers.get("Range");
  const requested=rangeValue && (!request.headers.has("If-Range") || request.headers.get("If-Range")===etag);
  const range=requested ? trackRange(rangeValue,total) : {start:0,end:total-1};
  if (!range) return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+total}});
  const size=range.end-range.start+1;
  const offset=(song?.offset ?? 0)+range.start;
  const assetRange="bytes "+offset+"-"+(offset+size-1)+"/"+album.size;
  const headers={Accept:"application/octet-stream","User-Agent":"PUvniverse","Accept-Encoding":"identity"};
  if (song) headers.Range="bytes="+offset+"-"+(offset+size-1);
  try {
    const source=await releaseAsset(album,method,headers);
    const length=Number(source.headers.get("Content-Length"));
    const full=source.status===200 && length===album.size;
    const partial=song && source.status===206 && length===size && source.headers.get("Content-Range")===assetRange;
    if ((full || partial) && (method==="HEAD" || source.body)) {
      const body=method==="HEAD"?null:song && full?trackStream(source.body,{offset,size}):source.body;
      const name=song?"Track-"+(Number(index)+1)+".mp3":album.file;
      const result={
        "Accept-Ranges":song?"bytes":"none",
        "Content-Type":song?"audio/mpeg":"application/zip", "Content-Length":String(size),
        "Content-Disposition":(song?"inline":"attachment")+'; filename="'+name+'"',
        "Cache-Control":version?"public, max-age=86400, immutable":"no-store",
        "Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff",ETag:etag
      };
      if (requested) result["Content-Range"]="bytes "+range.start+"-"+range.end+"/"+total;
      return new Response(body,{status:requested?206:200,headers:result});
    }
    await source.body?.cancel();
  } catch { /* Do not forward upstream errors or signed release URLs. */ }
  return new Response(null,{status:502});
}

function send(socket, packet) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(packet));
}

function slot(source) {
  return source === "mic" ? "mic" : "visual";
}

function mediaKind(source) {
  return source === "mic" ? "audio" : "video";
}

function isId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
}

function description(sdp, type, kind) {
  if (sdp?.type !== type || typeof sdp.sdp !== "string" || !sdp.sdp.startsWith("v=0")) {
    throw Error("Invalid media description");
  }
  const tracks = sdp.sdp.match(/^m=\S+/gm);
  if (tracks?.length !== 1 || tracks[0] !== "m=" + kind) throw Error("Invalid media type");
  if (/^a=candidate:.*\btyp relay\b/m.test(sdp.sdp)) throw Error("Direct connection required");
  return { type, sdp: sdp.sdp };
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/albums/")) return albumDownload(url, request);
    if (url.pathname !== "/chillzone") return env.ASSETS.fetch(request);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket required", { status: 426 });
    }
    const origin = request.headers.get("Origin");
    if (origin !== url.origin && origin !== desktopOrigin) return new Response(null, { status: 403 });
    return env.CHILLZONE.getByName("public").fetch(request);
  },
};

export class Chillzone extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.members = new Map();
    this.sockets = new Map();
    // Keep a keyed digest of each guest credential and optional hint. No chat or media history.
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS guests (owner TEXT PRIMARY KEY, alias TEXT UNIQUE NOT NULL, hint TEXT UNIQUE, findAt INTEGER DEFAULT 0, editAt INTEGER DEFAULT 0)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS roomKey (key BLOB NOT NULL)");
    const stored = this.sql.exec("SELECT key FROM roomKey").toArray()[0];
    const key = stored?.key ?? crypto.getRandomValues(new Uint8Array(32)).buffer;
    if (!stored) this.sql.exec("INSERT INTO roomKey VALUES(?)", key);
    this.secret = crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    for (const ws of ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const peer = ws.deserializeAttachment();
      if (!peer.owner) { ws.close(1012, "Reconnect"); continue; }
      this.members.set(ws, peer);
      this.sockets.set(peer.id, ws);
    }
  }

  // A device key proves ownership. Public connection IDs are never credentials.
  async fingerprint(kind, value) {
    const bytes = new TextEncoder().encode(kind + "\0" + value);
    const signature = await crypto.subtle.sign("HMAC", await this.secret, bytes);
    return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  join(ws, peer, owner = null) {
    const read = () => this.sql.exec("SELECT alias, hint IS NOT NULL AS enabled FROM guests WHERE owner=?", owner).toArray()[0];
    let guest = owner && read();
    while (!guest) {
      const suffix = Array.from(crypto.getRandomValues(new Uint32Array(6)), n => (n % 36).toString(36)).join("");
      const alias = "Alien " + suffix;
      if ([...this.members.values()].some(member => member.alias === alias)) continue;
      if (owner) {
        this.sql.exec("INSERT OR IGNORE INTO guests(owner,alias) VALUES(?,?)", owner, alias);
        guest = read();
      } else if (!this.sql.exec("SELECT 1 FROM guests WHERE alias=?", alias).toArray().length) {
        guest = { alias };
      }
    }
    peer.owner = owner ?? "session:" + peer.id;
    peer.alias = guest.alias;
    ws.serializeAttachment(peer);
    send(ws, { type: "welcome", id: peer.id, mark: peer.mark, alias: peer.alias, enabled: !!guest.enabled });
    this.presence();
  }

  async guest(ws, peer, packet, now) {
    const lookup = packet.type === "find";
    const temporary = peer.owner.startsWith("session:");
    if (temporary && !lookup) throw Error("Profile storage required");
    const hint = packet.hint;
    const clear = packet.type === "clear";
    if (!clear && (typeof hint !== "string" || hint.length < 6 || hint.length > 48 ||
        hint !== hint.trim() || /[\p{C}\u2028\u2029]/u.test(hint))) {
      throw Error("Use 6–48 visible characters");
    }
    // Count requests across tabs and reconnects. Never include a hint in a reply.
    const action = lookup ? "findAt" : "editAt";
    const next = now + (lookup ? 1800 : 2500);
    const allowed = temporary ? now >= (peer.findAt ?? 0) :
      this.sql.exec("UPDATE guests SET "+action+"=? WHERE owner=? AND "+action+"<=?", next, peer.owner, now).rowsWritten;
    if (temporary && allowed) peer.findAt = next;
    if (!allowed) throw Error("Wait a moment and try again");
    const digest = clear ? null : await this.fingerprint("hint", hint);
    if (!this.members.has(ws)) return;
    if (lookup) {
      const guest = this.sql.exec("SELECT owner FROM guests WHERE hint=?", digest).toArray()[0];
      const match = guest && [...this.members.values()].find(person => person.owner === guest.owner);
      peer.found = match?.owner;
      send(ws, { type: "found", alias: match?.alias });
      return;
    }
    if (!this.sql.exec("UPDATE OR IGNORE guests SET hint=? WHERE owner=?", digest, peer.owner).rowsWritten) {
      throw Error("Hint unavailable");
    }
    for (const [socket, person] of this.members) {
      if (person.owner === peer.owner) send(socket, { type: "hint", enabled: !clear });
    }
    this.forget(peer.owner);
  }

  forget(owner) {
    for (const [ws, person] of this.members) {
      if (person.found !== owner) continue;
      delete person.found;
      ws.serializeAttachment(person);
      send(ws, { type: "found" });
    }
  }

  fetch(request) {
    const [client, ws] = Object.values(new WebSocketPair());
    if (this.members.size >= roomLimit) {
      ws.accept();
      send(ws, { type: "error", message: "Chillzone is full" });
      ws.close(1013, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }
    const marks = new Set([...this.members.values()].map(peer => peer.mark));
    let mark = 0;
    while (marks.has(mark)) mark++;
    const peer = {
      id: crypto.randomUUID(), mark, sources: {}, incoming: {},
      chatAt: 0, credit: 64, last: Date.now(),
    };
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment(peer);
    this.members.set(ws, peer);
    this.sockets.set(peer.id, ws);
    if (new URL(request.url).searchParams.has("guest")) {
      send(ws, { type: "identify" });
      setTimeout(() => {
        if (this.members.has(ws) && !peer.owner) ws.close(1008, "Guest key required");
      }, 10000);
    } else {
      // Installed clients from before guest profiles have no persistent key.
      this.join(ws, peer);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(packet) {
    for (const [ws, peer] of this.members) if (peer.owner) send(ws, packet);
  }

  presence() {
    const live = [];
    let count = 0;
    for (const { id, mark, alias, sources } of this.members.values()) {
      if (!alias) continue;
      count++;
      for (const source of Object.values(sources)) live.push({ id, mark, alias, ...source });
    }
    this.broadcast({ type: "presence", count, live });
  }

  end(viewer, linkId, by, message) {
    const link = viewer?.incoming[linkId];
    if (!link) return;
    delete viewer.incoming[linkId];
    const viewerSocket = this.sockets.get(viewer.id);
    viewerSocket?.serializeAttachment(viewer);
    if (viewer.id !== by) send(viewerSocket, { type: "end", link: linkId, message });
    if (link.publisher !== by) send(this.sockets.get(link.publisher), { type: "end", link: linkId });
  }

  unpublish(peer, sourceSlot, key) {
    if (peer.sources[sourceSlot]?.key !== key) return;
    delete peer.sources[sourceSlot];
    for (const viewer of this.members.values()) {
      for (const [linkId, link] of Object.entries(viewer.incoming)) {
        if (link.publisher === peer.id && link.key === key) this.end(viewer, linkId, peer.id);
      }
    }
    this.presence();
  }

  publish(peer, packet) {
    const { source, key } = packet;
    if (!["mic", "camera", "screen"].includes(source) || !isId(key)) throw Error("Unknown source");
    // A view, pin or volume change must always refer to the same source.
    for (const member of this.members.values()) {
      if (Object.values(member.sources).some(stream => stream.key === key)) throw Error("Stream already exists");
    }
    const sourceSlot = slot(source);
    if (sourceSlot === "mic" && !peer.sources.mic &&
        [...this.members.values()].filter(member => member.sources.mic).length >= voiceLimit) {
      throw Error("Voice is full");
    }
    const old = peer.sources[sourceSlot];
    if (old) this.unpublish(peer, sourceSlot, old.key);
    peer.sources[sourceSlot] = { source, key };
    send(this.sockets.get(peer.id), { type: "published", key });
    this.presence();
  }

  subscribe(peer, packet) {
    const { link, key, publisher } = packet;
    if (!isId(link) || !isId(key) || !isId(publisher) || peer.id === publisher || peer.incoming[link]) {
      throw Error("Invalid connection");
    }
    for (const member of this.members.values()) {
      if (member.incoming[link]) throw Error("Connection already exists");
    }
    const target = this.sockets.get(publisher);
    const remote = this.members.get(target);
    const stream = Object.values(remote?.sources ?? {}).find(item => item.key === key);
    if (!stream) throw Error("Stream ended");

    const kind = mediaKind(stream.source);
    const offer = description(packet.sdp, "offer", kind);
    const active = Object.values(peer.incoming);
    if (kind === "video" && active.filter(item=>item.kind==="video").length>=maxVideoTiles)
      throw Error("Camera grid is full");
    if (active.some(item => item.publisher===publisher && item.kind===kind)) {
      throw Error("Already connected");
    }
    let viewers = 0;
    for (const member of this.members.values()) {
      viewers += Object.values(member.incoming).filter(item => item.publisher === publisher && item.key === key).length;
    }
    if (viewers >= viewersPerSource) throw Error(kind === "video" ? "Stream is full" : "Voice stream is full");
    peer.incoming[link] = { publisher, key, kind };
    send(target, { type: "offer", viewer: peer.id, link, key, sdp: offer });
  }

  relay(peer, packet) {
    const { type, link, viewer } = packet;
    if (!isId(link) || !isId(viewer)) throw Error("Invalid connection");
    const listener = this.members.get(this.sockets.get(viewer));
    const route = listener?.incoming[link];
    if (!route || (peer !== listener && peer.id !== route.publisher)) return;
    if (type === "end") {
      this.end(listener, link, peer.id, packet.failed === true ? "Direct connection unavailable" : undefined);
      return;
    }

    const destination = this.sockets.get(peer === listener ? route.publisher : listener.id);
    if (type === "answer" && peer !== listener && !route.answered) {
      const answer = description(packet.sdp, "answer", route.kind);
      route.answered = true;
      this.sockets.get(viewer).serializeAttachment(listener);
      send(destination, { type, link, sdp: answer });
    } else if (type === "ice") {
      const { candidate } = packet;
      const mid = candidate?.sdpMid, index = candidate?.sdpMLineIndex;
      if (typeof candidate?.candidate !== "string" || candidate.candidate.length > 1500 ||
          !/^candidate:/.test(candidate.candidate) || /\btyp relay\b/.test(candidate.candidate) ||
          (index != null && index !== 0) || (mid != null && (typeof mid !== "string" || mid.length > 24)) ||
          (index == null && mid == null)) {
        throw Error("Invalid ICE candidate");
      }
      send(destination, { type, link, candidate });
    }
  }

  async webSocketMessage(ws, message) {
    const peer = this.members.get(ws);
    if (!peer || typeof message !== "string" || message.length > 32768) return ws.close(1008, "Invalid message");
    let packet;
    try {
      packet = JSON.parse(message);
      const now = Date.now();
      peer.credit = Math.min(64, peer.credit + (now - peer.last) / 100);
      peer.last = now;
      if (!["end", "unpublish", "ping"].includes(packet?.type) && peer.credit-- < 1) {
        peer.credit = 0;
        throw Error("Please slow down");
      }
      if (!peer.owner) {
        if (packet?.type !== "identify" || !isId(packet.key)) return ws.close(1008, "Guest key required");
        const owner = packet.temporary === true ? null : await this.fingerprint("device", packet.key);
        if (this.members.has(ws) && !peer.owner) this.join(ws, peer, owner);
        return;
      }
      switch (packet?.type) {
        case "find":
        case "hint":
        case "clear":
          await this.guest(ws, peer, packet, now);
          break;
        case "ping":
          send(ws, { type: "pong" });
          break;
        case "chat": {
          const chat = typeof packet.text === "string" && packet.text.trim();
          if (!chat || chat.length > 280 || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(chat)) throw Error("Invalid message");
          if (now - peer.chatAt < 650) throw Error("Please slow down");
          peer.chatAt = now;
          this.broadcast({ type: "chat", alias: peer.alias, mark: peer.mark, text: chat });
          break;
        }
        case "publish":
          this.publish(peer, packet);
          break;
        case "unpublish":
          if (isId(packet.key) && ["mic", "visual"].includes(packet.slot)) this.unpublish(peer, packet.slot, packet.key);
          break;
        case "subscribe":
          this.subscribe(peer, packet);
          break;
        case "answer":
        case "ice":
        case "end":
          this.relay(peer, packet);
          break;
        default:
          throw Error("Unknown message");
      }
    } catch (error) {
      const response = { type: "error", message: error.constructor === Error ? error.message.slice(0, 70) : "Request failed" };
      if (["hint","clear","find"].includes(packet?.type)) {
        response.operation = packet.type;
        if (!["Profile storage required", "Hint unavailable", "Wait a moment and try again", "Use 6–48 visible characters", "Please slow down"].includes(response.message)) response.message = "Request failed";
      }
      if (packet?.type === "publish" && isId(packet.key)) response.key = packet.key;
      if (packet?.type === "subscribe" && isId(packet.link)) response.link = packet.link;
      send(ws, response);
    } finally {
      if (this.members.has(ws)) ws.serializeAttachment(peer);
    }
  }

  webSocketClose(ws) {
    const peer = this.members.get(ws);
    if (!peer) return;
    this.members.delete(ws);
    this.sockets.delete(peer.id);
    if (!peer.owner) return;
    if (![...this.members.values()].some(other => other.owner === peer.owner)) this.forget(peer.owner);
    for (const id of Object.keys(peer.incoming)) this.end(peer, id, peer.id);
    for (const viewer of this.members.values()) {
      for (const [id, link] of Object.entries(viewer.incoming)) {
        if (link.publisher === peer.id) this.end(viewer, id, peer.id);
      }
    }
    this.presence();
  }

  webSocketError(ws) {
    if (ws.readyState === WebSocket.OPEN) ws.close(1011, "Disconnected");
    this.webSocketClose(ws);
  }
}
