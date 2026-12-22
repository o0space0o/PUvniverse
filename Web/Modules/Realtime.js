// STUN helps peers discover a route. Audio and video have no server or relay path.
const iceServers = [{ urls: "stun:stun.cloudflare.com:3478" }];
const captureSlot = (source) => source === "mic" ? "mic" : "visual";
const trackKind = (source) => source === "mic" ? "audio" : "video";

export class Room {
  constructor(url, notify) {
    this.url = url;
    this.notify = notify;
    this.calls = new Map();
    this.peers = new Map();
    this.failedVoice = new Set();
    this.messages = [];
    this.live = [];
    this.selected=[];
    this.listening=new Set();
    this.levels=new Map();
    this.limit=1;
    this.localVideo = document.createElement("video");
    this.localVideo.muted = true;
    this.localVideo.playsInline = true;
    this.sound = true;
    this.status = "Offline";
  }

  identify() {
    // Separate the local preview and public room, including in the shared Windows WebView profile.
    const slot = "PUvniverse guest " + new URL(this.url).host;
    this.temporary = false;
    try {
      const key = localStorage.getItem(slot);
      if (key && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key)) this.device = key;
      else {
        this.device ??= crypto.randomUUID();
        localStorage.setItem(slot, this.device);
      }
    } catch {
      this.device ??= crypto.randomUUID();
      this.temporary = true;
    }
    this.send({ type: "identify", key: this.device, temporary: this.temporary });
  }

  guest(type, hint) {
    if (!this.alias) return this.notify("Waiting for guest profile");
    if (type !== "find" && this.temporary) return this.notify("Enable site storage to save a hint");
    if (type === "find") this.result = null;
    if (this.send({ type, hint })) return true;
    this.notify("Waiting for room");
  }

  open() {
    this.active = true;
    if (this.socket) return;
    clearTimeout(this.retry);
    this.status = "Connecting…";
    const url = new URL(this.url);
    url.searchParams.set("guest", "1");
    const socket = this.socket = new WebSocket(url);
    const disconnected = () => {
      if (this.socket !== socket) return;
      this.close();
      this.active = true;
      this.status = "Reconnecting…";
      this.retry = setTimeout(() => this.open(), 4000);
    };
    socket.onclose = disconnected;
    this.watchdog = setTimeout(disconnected, 20000);
    socket.onmessage = ({ data }) => {
      if (socket === this.socket) this.receive(JSON.parse(data));
    };
  }

  receive(packet) {
    switch (packet.type) {
      case "identify":
        this.identify();
        break;
      case "hint":
        this.hasHint = packet.enabled;
        this.notify(packet.enabled ? "Hidden hint saved" : "Hidden hint cleared");
        break;
      case "found":
        this.result = packet.alias || "";
        this.notify(this.result ? this.result + " · online" : "No online match");
        break;
      case "welcome":
        this.alias = packet.alias;
        this.hasHint = packet.enabled;
        this.id = packet.id;
        this.mark = packet.mark;
        this.ping();
        this.timer = setInterval(() => this.ping(), 15000);
        break;
      case "pong":
        clearTimeout(this.watchdog);
        this.latency = Math.round(performance.now() - this.sentAt);
        break;
      case "presence":
        this.status = "Public room · " + packet.count + " here";
        this.live = packet.live.filter(entry => entry.id !== this.id);
        this.sync();
        break;
      case "chat":
        this.messages.push(packet);
        if (this.messages.length > 80) this.messages.shift();
        this.notify("", packet);
        break;
      case "published": {
        const call = this.capture(packet.key);
        if (call) {
          call.ready = true;
          this.sync();
        }
        break;
      }
      case "offer":
        this.accept(packet).catch(() => this.rejectOffer(packet));
        break;
      case "answer":
      case "ice": {
        const link = this.peers.get(packet.link);
        if (link) {
          link.signals = link.signals.then(async () => {
            if (this.peers.get(link.id) !== link) return;
            if (packet.type === "answer" && link.receiving) await this.applyDescription(link, packet.sdp);
            if (packet.type === "ice") {
              if (link.pc.remoteDescription) await link.pc.addIceCandidate(packet.candidate);
              else link.remoteIce.push(packet.candidate);
            }
          }).catch(() => this.fail(link, "Direct connection unavailable"));
        }
        break;
      }
      case "end":
      case "error": {
        const link = this.peers.get(packet.link);
        if (link) this.fail(link, packet.message, false);
        else if (!packet.link && packet.message) this.notify(packet.message);
        const call = this.capture(packet.key);
        if (call) this.stop(call.slot);
        break;
      }
    }
  }

  capture(key) {
    if (key) return [...this.calls.values()].find(call => call.key === key);
  }

  ping() {
    this.sentAt = performance.now();
    this.send({ type: "ping" });
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.socket?.close(), 12000);
  }

  send(packet) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(packet));
    return true;
  }

  close() {
    // A device prompt can outlive the socket, even across a reconnect.
    if (this.request) {
      this.request.cancelled = true;
      // WebView2 owns an open screen chooser until the user dismisses it.
      // Keep that surface clickable even if the room reconnects underneath.
      if (!this.picker || this.request.source !== "screen") {
        this.request = null;
        this.picker?.("done");
      }
    }
    clearInterval(this.timer);
    clearTimeout(this.watchdog);
    clearTimeout(this.retry);
    this.active = false;
    this.socket?.close();
    this.socket = null;
    this.selected=[];
    this.listening.clear();
    this.sound=true;
    this.levels.clear();
    for (const link of this.peers.values()) this.remove(link, false);
    for (const slot of this.calls.keys()) this.stop(slot);
    this.localVideo.srcObject = null;
    this.latency = null;
    this.id = null;
    this.alias = this.result = null;
    this.hasHint = false;
    this.status = "Offline";
    this.live = [];
    this.messages = [];
    this.failedVoice.clear();
    this.context?.close();
    this.context = null;
  }

  stop(slot) {
    const call = this.calls.get(slot);
    if (!call) return;
    this.calls.delete(slot);
    this.send({ type: "unpublish", slot, key: call.key });
    for (const link of this.peers.values()) {
      if (!link.receiving && link.key === call.key) this.remove(link, false);
    }
    for (const track of call.stream?.getTracks() ?? []) track.stop();
    if (slot === "visual" && this.localVideo.srcObject === call.stream) this.localVideo.srcObject = null;
    if (slot === "mic") {
      call.input?.disconnect();
      this.analyser?.disconnect();
      this.analyser = null;
      this.failedVoice.clear();
      this.sync();
    }
  }

  async publish(source) {
    if (!this.id) return this.notify("Waiting for room");
    const slot = captureSlot(source);
    const previous = this.calls.get(slot);
    if (previous?.source === source) return this.stop(slot);
    if (this.request) return this.notify("Finish the open request first");
    this.stop(slot);
    const call = { slot, source, key: crypto.randomUUID() };
    this.request = call;
    try {
      const devices = navigator.mediaDevices;
      if (typeof devices?.[source === "screen" ? "getDisplayMedia" : "getUserMedia"] !== "function") {
        throw Error(source === "screen" ? "Screen capture unavailable" : "Device access unavailable");
      }
      // Start capture on the confirming click. The Windows composition host
      // must route input to the whole picker until this promise settles.
      this.picker?.(source);
      const stream = source === "screen"
        ? await devices.getDisplayMedia({ video: { frameRate: { ideal: 24, max: 30 } }, audio: false })
        : await devices.getUserMedia(source === "mic"
          ? { audio: { echoCancellation: true, noiseSuppression: true } }
          : { video: { resizeMode: { ideal: "none" }, frameRate: { ideal: 24, max: 30 } } });
      if (call.cancelled || !this.id) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.calls.set(slot, call);
      call.stream = stream;
      stream.getTracks()[0].onended = () => {
        if (this.calls.get(slot) === call) this.stop(slot);
      };
      if (slot === "mic") {
        this.context ??= new AudioContext();
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = 256;
        this.samples = new Uint8Array(256);
        call.input = this.context.createMediaStreamSource(stream);
        call.input.connect(this.analyser);
        this.context.resume().catch(() => {});
      }
      if (!this.send({ type: "publish", source, key: call.key })) throw Error("Room disconnected");
      return true;
    } catch (error) {
      if (this.calls.get(slot) === call) this.stop(slot);
      if (call.cancelled) return;
      const device = source === "mic" ? "Microphone" : "Camera";
      if (error.name === "NotAllowedError" || error.name === "AbortError")
        this.notify(source === "screen" ? "Sharing cancelled" : device + " access declined");
      else if (error.name === "NotFoundError") this.notify(source === "screen" ? "No source available" : device + " not found");
      else if (error.name === "NotReadableError") this.notify(source === "screen" ? "Source unavailable" : device + " unavailable");
      else this.notify(error.message);
    } finally {
      if (this.request === call) {
        this.request = null;
        this.picker?.("done");
      }
    }
  }

  get level() {
    if (!this.analyser) return 0;
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const sample of this.samples) sum += (sample - 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.samples.length) / 28);
  }

  peer(id, viewer, publisher, source, key) {
    const pc = new RTCPeerConnection({ iceServers });
    const link = {
      id, viewer, publisher, source, key, pc, receiving: viewer === this.id,
      localIce: [], remoteIce: [], signals: Promise.resolve(), announced: false,
    };
    this.peers.set(id, link);
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || candidate.type === "relay" || this.peers.get(id) !== link) return;
      if (link.announced) this.signal(link, "ice", { candidate: candidate.toJSON() });
      else link.localIce.push(candidate.toJSON());
    };
    const disconnected = () => this.fail(link, "Direct connection unavailable");
    link.timeout = setTimeout(disconnected, 22000);
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== link) return;
      if (pc.connectionState === "connected") {
        clearTimeout(link.timeout);
      } else if (pc.connectionState === "disconnected") {
        clearTimeout(link.timeout);
        link.timeout = setTimeout(disconnected, 8000);
      } else if (pc.connectionState === "failed") {
        disconnected();
      }
    };
    return link;
  }

  signal(link, type, fields) {
    if (this.peers.get(link.id) !== link) return false;
    return this.send({ type, link: link.id, viewer: link.viewer, ...fields });
  }

  announce(link, type, fields) {
    if (!this.signal(link, type, { ...fields, sdp: link.pc.localDescription })) throw Error("Connection cancelled");
    link.announced = true;
    for (const candidate of link.localIce) this.signal(link, "ice", { candidate });
    link.localIce = [];
  }

  async applyDescription(link, description) {
    await link.pc.setRemoteDescription(description);
    for (const candidate of link.remoteIce.splice(0)) await link.pc.addIceCandidate(candidate);
  }

  rejectOffer(packet) {
    const link = this.peers.get(packet.link);
    if (link && !link.receiving) this.fail(link, "Could not start direct stream");
    else if (!link) this.send({ type: "end", viewer: packet.viewer, link: packet.link, failed: true });
  }

  async accept(packet) {
    const call = this.capture(packet.key);
    if (!call?.stream || this.peers.has(packet.link)) return this.rejectOffer(packet);
    const link = this.peer(packet.link, packet.viewer, this.id, call.source, call.key);
    // Keep candidates behind the initial offer/answer even when they arrive during setup.
    link.signals = this.answer(link, packet.sdp, call.stream.getTracks()[0]);
    try {
      await link.signals;
    } catch {
      this.fail(link, "Could not start direct stream");
    }
  }

  async answer(link, offer, track) {
    const { pc } = link;
    await this.applyDescription(link, offer);
    const [transceiver] = pc.getTransceivers();
    await transceiver.sender.replaceTrack(track);
    transceiver.direction = "sendonly";
    const parameters = transceiver.sender.getParameters();
    if (parameters.encodings?.length) {
      parameters.encodings[0].maxBitrate = track.kind === "video" ? 1_200_000 : 64_000;
      await transceiver.sender.setParameters(parameters).catch(() => {});
    }
    await pc.setLocalDescription(await pc.createAnswer());
    this.announce(link, "answer", {});
  }

  subscribe(entry) {
    const link = this.peer(crypto.randomUUID(), this.id, entry.id, entry.source, entry.key);
    const { pc } = link;
    pc.ontrack = ({ track }) => {
      if (this.peers.get(link.id) !== link || track.kind !== trackKind(link.source)) return;
      link.track = track;
      const isVideo = track.kind === "video";
      link.player = isVideo ? document.createElement("video") : new Audio();
      link.player.playsInline=true;
      link.player.muted=isVideo || !this.sound;
      if(!isVideo) link.player.volume=this.volume(link.publisher);
      link.player.srcObject = new MediaStream([track]);
      this.play(link);
    };
    pc.addTransceiver(trackKind(entry.source), { direction: "recvonly" });
    pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => {
      this.announce(link, "subscribe", { key: entry.key, publisher: entry.id });
    }).catch(() => this.fail(link, "Direct connection unavailable"));
  }

  play(link) {
    link.player.play().then(() => { link.blocked = false; }).catch(() => {
      if (this.peers.get(link.id) !== link) return;
      link.blocked = true;
      this.notify("Select the guest again to enable sound");
    });
  }

  remove(link, signal = true, failed = false) {
    if (signal && (link.announced || !link.receiving)) this.signal(link, "end", { failed });
    this.peers.delete(link.id);
    clearTimeout(link.timeout);
    link.pc.close();
    if (link.player) {
      link.player.srcObject = null;
      link.track.stop();
    }
  }

  fail(link, message, signal = true) {
    if (this.peers.get(link.id) !== link) return;
    this.remove(link, signal, Boolean(message));
    if (link.receiving) {
      if (link.source === "mic") this.failedVoice.add(link.key);
      else this.selected=this.selected.filter(k=>k!==link.key);
      this.sync();
    }
    if (message) this.notify(message);
  }

  get watched() {
    return this.selected.map(key=>this.live.find(e=>e.key===key && e.source!=="mic")).filter(Boolean);
  }
  get watching() { return this.watched[0]; }
  player(key) {
    for(const link of this.peers.values())
      if(link.receiving && link.key===key) return link.player;
  }
  get video() { return this.watching ? this.player(this.watching.key)??this.idleVideo : this.localVideo; }
  get idleVideo() { return this.blank??=document.createElement("video"); }

  capacity(n) {
    this.limit=Math.max(1,Math.min(12,n));
    this.selected=this.selected.slice(0,this.limit);
    this.sync();
  }
  watch(key) {
    if(!key) this.selected=[];
    else if(this.selected.includes(key)) this.selected=this.selected.filter(k=>k!==key);
    else if(this.live.some(e=>e.key===key && e.source!=="mic")) {
      if(this.limit===1) this.selected=[key];
      else if(this.selected.length<this.limit) this.selected.push(key);
      else return this.notify("Grid full · remove a view first");
    }
    this.failedVoice.clear();
    this.sync();
  }
  volume(id) { return this.levels.get(id)??1; }
  voiceFor(id) { return this.live.find(e=>e.id===id && e.source==="mic"); }
  audible(entry) {
    return !!entry && this.sound && this.listening.has(entry.key) && this.volume(entry.id)>0 &&
      !this.failedVoice.has(entry.key) && ![...this.peers.values()].some(p=>p.key===entry.key && p.blocked);
  }
  setVolume(id,value) {
    this.levels.set(id,Math.min(1,Math.max(0,value)));
    this.sync();
    for(const link of this.peers.values())
      if(link.receiving && link.source==="mic" && link.publisher===id && link.player)
        link.player.volume=this.volume(id);
  }
  listen(entry) {
    if (!entry || entry.source!=="mic") return;
    if(this.audible(entry)) this.listening.delete(entry.key);
    else {
      // Unmuting one guest must never resume other muted voices.
      if (!this.sound) this.listening.clear();
      this.sound=true;
      this.listening.add(entry.key);
      if (!this.volume(entry.id)) this.levels.set(entry.id,1);
      for (const link of this.peers.values()) {
        if(link.key!==entry.key || !link.receiving || !link.player) continue;
        link.player.muted=false;
        if(link.blocked) this.play(link);
      }
    }
    this.failedVoice.delete(entry.key);
    this.sync();
  }

  get audioAction() { return this.sound ? "Mute all" : "Restore audio"; }

  playback() {
    if (!this.listening.size) return;
    // Silence every player immediately. Keep the chosen connections and their
    // levels so restoring never waits for a new offer or a free viewer slot.
    this.sound = !this.sound;
    for (const link of this.peers.values()) {
      if (!link.receiving || link.source !== "mic" || !link.player) continue;
      link.player.muted = !this.sound;
      if (this.sound && link.blocked) this.play(link);
    }
  }

  sync() {
    const watched = this.watched;
    this.selected=watched.map(s=>s.key);
    for(const key of this.listening) if(!this.live.some(s=>s.key===key && s.source==="mic")) this.listening.delete(key);
    for(const key of this.failedVoice) if(!this.listening.has(key)) this.failedVoice.delete(key);
    if (!this.listening.size) this.sound=true;
    for(const id of this.levels.keys()) if(!this.live.some(s=>s.id===id)) this.levels.delete(id);
    // Each new microphone stream starts silent, even when its camera is
    // watched or the local user has joined voice. Subscribe only on opt-in.
    const desired = this.live.filter(entry => entry.source === "mic" &&
      this.volume(entry.id)>0 &&
      this.listening.has(entry.key) && !this.failedVoice.has(entry.key));
    desired.push(...watched);
    const missing = new Map(desired.map(entry => [entry.key, entry]));
    for (const link of this.peers.values()) {
      if (!link.receiving) continue;
      if (missing.has(link.key)) missing.delete(link.key);
      else this.remove(link);
    }
    for (const entry of missing.values()) this.subscribe(entry);
  }
}
