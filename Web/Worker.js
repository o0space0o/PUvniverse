import { DurableObject } from "cloudflare:workers";

const desktopOrigin = "https://chillzone.puvniverse.invalid";
const roomLimit = 64;
const voiceLimit = 6;
const viewersPerSource = 6;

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
    // Persist only the authorization to signal. SDP and ICE candidates pass through in memory.
    for (const ws of ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const peer = ws.deserializeAttachment();
      this.members.set(ws, peer);
      this.sockets.set(peer.id, ws);
    }
  }

  fetch() {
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
    send(ws, { type: "welcome", id: peer.id, mark });
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(packet) {
    for (const ws of this.members.keys()) send(ws, packet);
  }

  presence() {
    const live = [];
    for (const { id, mark, sources } of this.members.values()) {
      for (const source of Object.values(sources)) live.push({ id, mark, ...source });
    }
    this.broadcast({ type: "presence", count: this.members.size, live });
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
    if (kind === "video" ? active.some(item => item.kind === "video")
      : active.some(item => item.publisher === publisher && item.kind === "audio")) {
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

  webSocketMessage(ws, message) {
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
      switch (packet?.type) {
        case "ping":
          send(ws, { type: "pong" });
          break;
        case "chat": {
          const chat = typeof packet.text === "string" && packet.text.trim();
          if (!chat || chat.length > 280 || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(chat)) throw Error("Invalid message");
          if (now - peer.chatAt < 650) throw Error("Please slow down");
          peer.chatAt = now;
          this.broadcast({ type: "chat", mark: peer.mark, text: chat });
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
