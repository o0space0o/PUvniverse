import albums from "./Shared/Albums.js";
import { catalog, albumUrl } from "./Catalog.js";
import { beginWait } from "./Files.js";
import { openStream, readPart, streamFor } from "./Music%20stream.js";

const fftSize = 1024;
const modes = ["Off", "One", "All"];
const cuts = [45, 260, 2400, 12000];
const tau = Math.PI * 2;
const maxSamples = 512 * 1024 * 1024 / Float32Array.BYTES_PER_ELEMENT;
const sampleError = "Track exceeds 512 MiB of decoded audio";
const windowWeights = Float32Array.from({ length: fftSize }, (_, i) =>
  .42 - .5 * Math.cos(tau * i / fftSize) + .08 * Math.cos(2 * tau * i / fftSize));

// MP3 is at most stereo. WAVE can carry more channels, and its format
// chunk may follow large metadata blocks. Read only the chunk headers.
async function localChannels(file) {
  if (!/\.wav$/i.test(file.name)) return 2;
  let offset = 12;
  for (let i = 0; i < 64 && offset + 12 <= file.size; i++) {
    const view = new DataView(await file.slice(offset, offset + 12).arrayBuffer());
    const size = view.getUint32(4, true);
    if (view.getUint32(0) === 0x666d7420 && size >= 16) { // "fmt "
      const channels = view.getUint16(10, true);
      if (channels) return channels;
    }
    offset += 8 + size + (size & 1);
  }
  throw Error("Cannot read WAVE channel count");
}

// Read the file itself, never a duration supplied by a saved or imported list.
// The media element only probes metadata. It never plays or keeps the file.
async function localDuration(file, rate) {
  if (!file.size || file.size > 256 * 1024 * 1024) throw RangeError("Choose a track up to 256 MiB");
  const media = new Audio();
  const url = URL.createObjectURL(file);
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      media.preload = "metadata";
      media.onloadedmetadata = resolve;
      media.onerror = reject;
      timeout = setTimeout(() => reject(Error("Cannot read track duration")), 15000);
      media.src = url;
    });
    const seconds = media.duration;
    if (!Number.isFinite(seconds) || seconds <= 0) throw Error("Invalid track duration");
    // Include the Web Audio output rate because the decoder resamples.
    const channels = await localChannels(file);
    if (seconds * rate * channels > maxSamples) throw RangeError(sampleError);
    return seconds;
  } finally {
    clearTimeout(timeout);
    media.onloadedmetadata = media.onerror = null;
    media.removeAttribute("src");
    media.load();
    URL.revokeObjectURL(url);
  }
}

function timeLabel(seconds, precise) {
  const ticks = Math.floor(seconds * 10);
  const whole = Math.floor(ticks / 10);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0") + (precise ? "." + ticks % 10 : "");
}

export class Music {
  constructor(host) {
    this.host = host;
    this.songs = [];
    this.station = [];
    if (host) {
      this.orbit = host.querySelector(".music-orbit");
      this.level = host.querySelector(".music-volume");
      this.muteButton = host.querySelector('[data-music="mute"]');
      this.scrubber = host.querySelector(".music-seek");
      this.playButton = host.querySelector('[data-music="play"]');
      this.repeatButton = host.querySelector('[data-music="repeat"]');
    }
    this.index = 0;
    this.repeat = 2;
    this.volume = .65;
    this.muted = false;
    this.offset = 0;
    this.attempt = 0;
    this.playing = false;
    this.scrubbing = false;
    this.bands = [0, 0, 0];
    this.peaks = [0, 0, 0];
    this.targets = [0, 0, 0];
    this.previousSpectrum = new Float32Array(fftSize / 2);
    this.real = new Float32Array(fftSize);
    this.imaginary = new Float32Array(fftSize);
    this.loudness = this.targetLoudness = 0;
    this.brightness = this.targetBrightness = 0;
    this.stereoWidth = this.targetStereoWidth = 0;
    this.pulseAge = 1;
    this.pulseStrength = 0;
    this.resetSpectrum();
    this.orbitTime = 0;
    this.orbitFlow = 0;
    this.orbitTurn = 0;
    this.orbitBeat = 0;
    this.soft = { bass: 0, mids: 0, treble: 0, level: 0, brightness: 0, stereo: 0 };

    if (!host) return;
    this.updateStation(albums);
    this.playButton.addEventListener("click", () => {
      if (this.playing) this.pause();
      else this.play();
    });
    host.querySelector('[data-music="previous"]').addEventListener("click", () => this.select(-1));
    host.querySelector('[data-music="next"]').addEventListener("click", () => this.select(1));
    this.repeatButton.addEventListener("click", () => { this.repeat = (this.repeat + 1) % modes.length; });
    this.level.addEventListener("input", () => {
      this.volume = this.level.valueAsNumber / 100;
      this.muted = false;
      this.setGain();
    });
    this.muteButton.addEventListener("click", () => {
      this.muted = !this.muted;
      this.setGain();
    });

    this.scrubber.addEventListener("pointerdown", () => { this.scrubbing = true; });
    this.scrubber.addEventListener("input", () => {
      if (!this.scrubbing) this.seek(this.scrubber.valueAsNumber);
    });
    const commit = () => {
      if (!this.scrubbing) return;
      this.scrubbing = false;
      this.seek(this.scrubber.valueAsNumber);
    };
    this.scrubber.addEventListener("pointerup", commit);
    this.scrubber.addEventListener("change", commit);
    this.scrubber.addEventListener("pointercancel", () => {
      this.scrubbing = false;
      if (this.playing && !this.voice && this.duration && this.offset >= this.duration) this.advance();
    });
    this.scrubber.addEventListener("wheel", event => {
      if (event.ctrlKey || !event.deltaY || !this.duration) return;
      event.preventDefault();
      const direction = -Math.sign(event.deltaY);
      const step = event.shiftKey ? .25 : 1;
      if (this.scrubbing) this.scrubber.value = this.scrubber.valueAsNumber + direction * step;
      else this.seek(this.position + direction * step);
    }, { passive: false });
  }

  // Refresh only the untouched starting queue. Never replace playback,
  // a hand-edited queue or any locally downloaded track on a late response.
  updateStation(albums) {
    const seen=new Set(), tracks=[];
    for(const album of albums) if(!album.adult) for(const song of album.songs) {
      if(song.autoplay!==true || !song.chunks || seen.has(song.digest)) continue;
      seen.add(song.digest);
      tracks.push({
        key:song.key ?? song.digest,digest:song.digest,title:song.title,
        duration:song.ms/1000,file:song.title+".mp3",size:song.size,
        url:albumUrl(album,song),chunks:song.chunks
      });
    }
    const original=this.station;
    if(tracks.length===original.length && tracks.every((t,i)=>t.url===original[i].url &&
        t.digest===original[i].digest && t.key===original[i].key)) return;
    this.station=tracks;
    if(this.attempt || this.songs.length!==original.length ||
        this.songs.some(t=>t.local || !original.includes(t))) return;
    this.songs=tracks.slice();
    this.shuffle(false);
  }

  shuffle(keepCurrent = true) {
    const list = this.songs, playing = list[this.index];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    this.index = keepCurrent && playing ? list.indexOf(playing) : 0;
  }

  get title() { return this.songs[this.index]?.title ?? "Add a track"; }
  get loading() { return !!this.buffering; }
  set loading(value) {
    if (value) this.buffering ??= beginWait();
    else { this.buffering?.(); this.buffering = null; }
  }
  get duration() {
    const track = this.songs[this.index];
    return track ? streamFor(track)?.duration ?? track.audio?.duration ?? (track.local ? track.duration : 0) : 0;
  }
  get audible() {
    // Audio runs on its own clock even if a busy frame delays onended.
    return this.nextVoice && this.context.currentTime >= this.nextVoice.when ? this.nextVoice : this.voice;
  }
  get position() {
    const slot = this.audible;
    return slot ? Math.min(slot.end, slot.from + Math.max(0, this.context.currentTime - slot.when)) : this.offset;
  }

  audioContext() {
    if (!this.context) {
      this.context = new AudioContext();
      this.gain = this.context.createGain();
      this.setGain();
      this.gain.connect(this.context.destination);
    }
    return this.context;
  }

  cancelPlaybackLoad() {
    if (this.reading && !this.reading.exporting) this.reading.controller.abort();
    this.queued?.reject(new DOMException("Selection changed","AbortError"));
    this.queued = null;
  }

  // Local files share one allocation slot. Retain only the
  // completion signal, never the last decoded buffer, between operations.
  readAudio(operation) {
    const result = (this.audioReady ?? Promise.resolve()).then(operation);
    this.audioReady = result.then(() => {}, () => {});
    return result;
  }

  identify(file) {
    return this.readAudio(async () => {
      const duration = await localDuration(file, this.audioContext().sampleRate);
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const key = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
      return { key, duration };
    });
  }

  prepare(index, exportTrack) {
    // A movie owns its source even if the playlist changes during export.
    const track = exportTrack ?? this.songs[index];
    if (!track.local) return Promise.reject(Error("Add the missing song first"));
    if (track.audio) return Promise.resolve(track.audio);
    if (track.pending && !track.pending.controller.signal.aborted) {
      if (exportTrack) track.pending.exporting = true;
      return track.pending.promise;
    }
    // Local file reads and Web Audio decodes cannot be interrupted. While
    // one drains, keep only the latest playback request and no extra PCM.
    if (!exportTrack && this.reading) {
      this.cancelPlaybackLoad();
      return new Promise((resolve,reject) => { this.queued = { resolve, reject }; });
    }
    const job = track.pending = { controller: new AbortController(), exporting: !!exportTrack };
    if (!exportTrack) this.reading = job;
    const { signal } = job.controller;
    job.promise = this.readAudio(async () => {
      signal.throwIfAborted();
      const context = this.audioContext();
      const source = track.local;
      await localDuration(source, context.sampleRate);
      signal.throwIfAborted();
      const bytes = await source.arrayBuffer();
      signal.throwIfAborted();
      const audio = await context.decodeAudioData(bytes);
      signal.throwIfAborted();
      if (audio.length * audio.numberOfChannels > maxSamples) throw RangeError(sampleError);
      track.duration = audio.duration;
      if (track === this.songs[this.index]) track.audio = audio;
      return audio;
    }).finally(() => {
      if (track.pending === job) delete track.pending;
      if (this.reading !== job) return;
      this.reading = null;
      const next = this.queued;
      this.queued = null;
      if (next) next.resolve(this.prepare(this.index));
    });
    return job.promise;
  }

  replace(tracks) {
    const resume = this.playing;
    this.pause();
    if(this.songs.length) delete this.songs[this.index].audio;
    this.songs=tracks.slice();
    this.index=0;
    this.select(0,resume);
  }

  setGain() {
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume;
  }

  // Only fetch the first track once playback is allowed. A manual transport
  // action before the first paint takes precedence over delayed autoplay.
  autoplay() {
    if (this.attempt || this.startup) return;
    const startup = this.startup = new AbortController();
    const { signal } = startup;
    // Metadata can arrive during the expansion. No MP3 range is requested
    // until the browser has actually allowed audio output.
    const ready=catalog.refresh().then(albums=>this.updateStation(albums));
    const begin = async () => {
      if (signal.aborted || this.context.state!=="running") return;
      await ready;
      if (!signal.aborted && this.context.state === "running" && this.songs.length) this.play();
    };
    const resume = () => this.context.resume().then(begin, () => { /* Wait for another gesture. */ });
    const activate = event => {
      if (!event.isTrusted || event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.type === "keydown" && ["Escape", "Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      // Let the transport handle its own click. A gesture that leaves the
      // context suspended must keep the next chance to start playback.
      if (event.target.closest?.('[data-music="play"], [data-action="close"]')) return;
      if (event.type === "pointerdown" && (event.button !== 0 || event.pointerType !== "mouse")) return;
      resume();
    };
    try {
      this.audioContext();
      if (this.context.state === "running") return begin();
      this.context.addEventListener("statechange", begin, { signal });
      for (const name of ["pointerdown", "click", "keydown"])
        window.addEventListener(name, activate, { capture: true, signal });
      resume();
    } catch {
      startup.abort();
      this.error = "Audio output unavailable";
    }
  }

  async play() {
    if(!this.songs.length) { this.error="Add a song in Music"; return; }
    this.startup?.abort();
    this.stopVoice();
    const attempt = ++this.attempt;
    this.playing = true;
    this.error = "";
    this.loading = false;
    try {
      await this.audioContext().resume();
      if (attempt !== this.attempt) return;
      // Autoplay may wait for a user gesture indefinitely. Only indicate
      // an actual buffer wait, never a permission wait or a queued section.
      this.loading = true;
      const stream = streamFor(this.songs[this.index]);
      if (this.offset >= this.duration) this.offset = 0;
      if (stream) {
        this.reader = new AbortController();
        await openStream(stream,this.reader.signal);
        if(attempt!==this.attempt) return;
        if(this.offset>=stream.duration) this.offset=0;
        const index = Math.floor(this.offset / stream.seconds);
        const part = await readPart(this.context, stream, index, this.reader.signal);
        if (attempt !== this.attempt) return;
        this.schedule(part, this.offset, stream, index);
      } else {
        const audio = await this.prepare(this.index);
        if (attempt !== this.attempt) return;
        if (this.offset >= audio.duration) this.offset = 0;
        this.schedule({audio, origin: 0, end: audio.duration}, this.offset);
      }
    } catch (error) {
      if (attempt === this.attempt) {
        this.playing = false;
        this.error = error instanceof RangeError ? error.message : "Could not play music";
      }
    } finally {
      if (attempt === this.attempt) this.loading = false;
    }
  }

  // Schedule one section ahead on the audio clock. Release the previous
  // buffer as soon as the queued one takes over, even in a background tab.
  schedule(part, from, stream, index) {
    const previous = this.voice;
    const when = Math.max(this.context.currentTime, previous ? previous.when + previous.end - previous.from : 0);
    const node = this.context.createBufferSource();
    node.buffer = part.audio;
    node.connect(this.gain);
    const slot = { node, when, from, origin: part.origin, end: part.end, index };
    node.onended = () => this.ended(slot, stream);
    node.start(when, from - part.origin, part.end - from);
    if (previous) this.nextVoice = slot;
    else {
      this.voice = slot;
      this.loading = false;
      if (stream) this.queuePart(stream, index + 1);
    }
  }

  ended(slot, stream) {
    if (slot !== this.voice) return;
    slot.node.disconnect();
    slot.node.onended = null;
    this.offset = slot.end;
    this.voice = this.nextVoice;
    this.nextVoice = null;
    if (this.voice) this.queuePart(stream, this.voice.index + 1);
    else if (stream && slot.index + 1 < stream.count) {
      // If the connection stalled, resume at the first unheard sample.
      if (this.pendingError) this.streamError();
      else this.loading = true;
    } else if (!this.scrubbing) this.advance();
  }

  async queuePart(stream, index) {
    if (index >= stream.count) return;
    const { signal } = this.reader;
    try {
      const part = await readPart(this.context, stream, index, signal);
      if (!signal.aborted) this.schedule(part, part.start, stream, index);
    } catch {
      if (signal.aborted) return;
      if (this.voice) this.pendingError = true;
      else this.streamError();
    }
  }

  streamError() {
    this.playing = this.loading = false;
    this.error = "Music interrupted · press Play to retry";
  }

  stopVoice() {
    this.reader?.abort();
    this.reader = null;
    this.pendingError = false;
    for (const slot of [this.voice, this.nextVoice]) {
      if (!slot) continue;
      slot.node.onended = null;
      slot.node.stop();
      slot.node.disconnect();
    }
    this.voice = this.nextVoice = null;
    this.resetSpectrum();
  }

  pause() {
    this.startup?.abort();
    this.cancelPlaybackLoad();
    this.offset = this.position;
    this.attempt++;
    this.playing = this.loading = false;
    this.stopVoice();
  }

  select(direction, resume = this.playing) {
    if(!this.songs.length) {this.index=0;return;}
    this.pause();
    delete this.songs[this.index].audio;
    this.index = (this.index + direction + this.songs.length) % this.songs.length;
    this.offset = 0;
    this.scrubbing = false;
    this.error = "";
    if (resume) this.play();
  }

  seek(seconds) {
    const duration = this.duration;
    if (!duration || !Number.isFinite(seconds)) return;
    this.offset = Math.max(0, Math.min(duration, seconds));
    if (!this.playing) return;
    if (this.offset >= duration) {
      this.attempt++;
      this.loading = false;
      this.stopVoice();
      this.advance();
    } else this.play();
  }

  advance() {
    if (this.repeat === 1) {
      this.offset = 0;
      this.play();
    } else if (this.index + 1 < this.songs.length || this.repeat === 2) this.select(1, true);
    else this.playing = false;
  }

  updateControls() {
    const duration = this.duration;
    const seconds = this.scrubbing ? this.scrubber.valueAsNumber : this.position;
    this.scrubber.disabled = !duration;
    this.scrubber.max = duration ? Math.ceil(duration * 10) / 10 : 1;
    if (!this.scrubbing) this.scrubber.value = seconds;
    const precise = this.scrubbing || this.scrubber.matches(":hover,:focus-visible");
    const elapsed = duration ? timeLabel(Math.min(duration, seconds), precise) + " / " + timeLabel(duration, false) : "";
    if (duration && this.scrubber.ariaValueText !== elapsed) this.scrubber.ariaValueText = elapsed;
    const name = this.playing ? "Pause music" : "Play music";
    if (this.playButton.ariaLabel !== name) this.playButton.ariaLabel = name;
    this.playButton.title = name + " · " + this.title;
    this.playButton.dataset.icon = this.playing ? "pause" : "play";
    this.repeatButton.ariaLabel = "Repeat " + modes[this.repeat].toLowerCase();
    this.repeatButton.title = "Repeat · " + modes[this.repeat];
    this.muteButton.ariaLabel = this.muted ? "Unmute music" : "Mute music";
    this.muteButton.dataset.icon = this.muted ? "muted" : "sound";
    this.level.ariaValueText = this.level.value + "%";
    return this.error || (this.loading ? "Loading…" : precise ? elapsed : "");
  }

  resetSpectrum() {
    this.averageFlux = 0;
    this.hasSpectrum = false;
    this.untilAnalysis = 0;
  }

  measure() {
    // The same centered PCM window used by the desktop renderer. The
    // visualizer follows the track even when the output volume is zero.
    const slot = this.audible;
    const audio = slot?.node.buffer ?? this.songs[this.index].audio;
    const left = audio.getChannelData(0);
    const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : left;
    const start = Math.max(0, Math.floor((this.position - (slot?.origin ?? 0)) * audio.sampleRate) - fftSize / 2);
    this.imaginary.fill(0);
    this.peaks.fill(0);
    let reversed = 0, energy = 0, sideEnergy = 0;
    for (let i = 0; i < fftSize; i++) {
      const source = start + i;
      const l = left[source] ?? 0, r = right[source] ?? 0;
      const sample = .5 * (l + r), side = .5 * (l - r);
      energy += sample * sample;
      sideEnergy += side * side;
      this.real[reversed] = sample * windowWeights[i];
      let bit = fftSize / 2;
      while (bit && (reversed & bit)) { reversed ^= bit; bit >>= 1; }
      reversed ^= bit;
    }
    for (let span = 2; span <= fftSize; span *= 2) {
      const half = span / 2;
      for (let i = 0; i < half; i++) {
        const c = Math.cos(-tau * i / span), s = Math.sin(-tau * i / span);
        for (let j = i; j < fftSize; j += span) {
          const k = j + half;
          const ar = this.real[j], ai = this.imaginary[j];
          const br = c * this.real[k] - s * this.imaginary[k];
          const bi = s * this.real[k] + c * this.imaginary[k];
          this.real[j] = ar + br;
          this.imaginary[j] = ai + bi;
          this.real[k] = ar - br;
          this.imaginary[k] = ai - bi;
        }
      }
    }

    const hertzPerBin = audio.sampleRate / fftSize;
    let flux = 0, magnitudeSum = 0, weightedFrequency = 0;
    for (let bin = 1; bin < fftSize / 2; bin++) {
      const frequency = bin * hertzPerBin;
      if (frequency < cuts[0]) continue;
      if (frequency >= cuts[3]) break;
      const band = frequency < cuts[1] ? 0 : frequency < cuts[2] ? 1 : 2;
      const magnitude = Math.hypot(this.real[bin], this.imaginary[bin]) / fftSize;
      this.peaks[band] = Math.max(this.peaks[band], magnitude);
      magnitudeSum += magnitude;
      weightedFrequency += frequency * magnitude;

      const compressed = Math.sqrt(magnitude);
      if (this.hasSpectrum && frequency < 8000)
        flux += Math.max(0, compressed - this.previousSpectrum[bin]) * (frequency < 750 ? 2 : 1);
      this.previousSpectrum[bin] = compressed;
    }
    for (let band = 0; band < this.targets.length; band++) {
      const strength = (20 * Math.log10(Math.max(this.peaks[band], .00001)) + 75) / 57;
      this.targets[band] = Math.max(0, Math.min(1, strength));
    }
    this.targetLoudness = Math.min(1, 4.2 * Math.sqrt(energy / fftSize));
    this.targetStereoWidth = Math.sqrt(sideEnergy / Math.max(energy + sideEnergy, .00001));
    const centerHz = weightedFrequency / Math.max(magnitudeSum, .00001);
    this.targetBrightness = Math.max(0, Math.min(1, Math.log2(Math.max(1, centerHz) / 140) / 5.5));

    // Positive spectral flux creates a short pulse on a new attack.
    flux *= hertzPerBin / 8000;
    const threshold = .00065 + 1.55 * this.averageFlux;
    if (this.hasSpectrum && this.pulseAge > .17 && this.targetLoudness > .06 && flux > threshold) {
      this.pulseAge = 0;
      this.pulseStrength = Math.min(1, .34 + (flux / threshold - 1) * .75);
    }
    if (this.hasSpectrum) this.averageFlux += .08 * (flux - this.averageFlux);
    this.hasSpectrum = true;
  }

  analyze(dt, reduced) {
    this.pulseAge = Math.min(this.pulseAge + dt, 1);
    this.untilAnalysis -= dt;
    if (this.host && (!this.voice || this.context.state !== "running" || reduced)) {
      this.targets.fill(0);
      this.targetLoudness = this.targetBrightness = this.targetStereoWidth = 0;
      this.resetSpectrum();
    } else if (this.untilAnalysis <= 0) {
      this.untilAnalysis = Math.max(0, this.untilAnalysis + 1 / 30);
      this.measure();
    }
    const smooth = (previous, target) => previous + (target - previous) *
      (1 - Math.exp(-dt * (target > previous ? 22 : 7)));
    for (let band = 0; band < this.bands.length; band++)
      this.bands[band] = smooth(this.bands[band], this.targets[band]);
    this.loudness = smooth(this.loudness, this.targetLoudness);
    const toneBlend = 1 - Math.exp(-dt * 5);
    this.brightness += (this.targetBrightness - this.brightness) * toneBlend;
    this.stereoWidth += (this.targetStereoWidth - this.stereoWidth) * toneBlend;
  }

  // Advances the procedural electron clock every rendered frame (not only when
  // the interface canvas is repainted). Form parameters use slow envelopes
  // (attack about 0.35 s, release about 0.65 s) so transients swell the cloud
  // instead of snapping it, and the beat decays continuously across onsets.
  orbitFrame(reduced, fixed) {
    const s = this.settings;
    const now = performance.now();
    const dt = fixed ?? Math.min(.1, (now - (this.lastDraw ?? now)) / 1000);
    this.lastDraw = now;
    this.analyze(dt, reduced);
    const soft = this.soft;
    const glide = (key, target, attack, release) => {
      if (reduced) { soft[key] = 0; return 0; }
      soft[key] += (target - soft[key]) * (1 - Math.exp(-dt / (target > soft[key] ? attack : release)));
      return soft[key];
    };
    const sBass = glide("bass", reduced ? 0 : this.bands[0]*s.bassGain*s.sensitivity, .35, .65);
    const sMids = glide("mids", reduced ? 0 : this.bands[1]*s.sensitivity, .35, .65);
    const sTreble = glide("treble", reduced ? 0 : this.bands[2]*s.trebleGain*s.sensitivity, .30, .60);
    const sLevel = glide("level", reduced ? 0 : this.loudness*s.sensitivity, .35, .65);
    const sBright = glide("brightness", reduced ? 0 : this.brightness, .45, .80);
    const sWidth = glide("stereo", reduced ? 0 : this.stereoWidth*s.widthGain, .50, .80);
    const age = Math.min(1, this.pulseAge / .56);
    const onset = reduced ? 0 : this.pulseStrength*s.beatGain;
    const rise = Math.max(0, Math.min(1, age / .22));
    const fall = Math.max(0, Math.min(1, (age - .24) / .76));
    const envelope = onset * (rise * rise * (3 - 2 * rise)) * (1 - fall * fall * (3 - 2 * fall));
    this.orbitBeat = reduced ? 0 : Math.max(this.orbitBeat * Math.exp(-dt / .32), envelope);
    const spread = sWidth * Math.sqrt(sLevel);
    const drive = Math.sqrt(sLevel * (.46 * sBass + .33 * sMids + .21 * sTreble));
    const swell = Math.sqrt(sBass * sLevel);
    if (!reduced) {
      this.orbitTime += dt;
      this.orbitFlow += dt * s.flow * (.42 + 3.65 * drive + 2.20 * this.orbitBeat);
      this.orbitTurn += dt * s.tumble * (.075 + .30 * swell + .37 * this.orbitBeat);
    }
    return {
      drive: [this.orbitFlow, this.orbitBeat, drive, swell],
      tone: [sBass, sMids, sTreble, sBright],
      style: [s.glow,s.hue,0,0],
      state: [spread, this.orbitTime, this.orbitTurn, envelope],
    };
  }
}
