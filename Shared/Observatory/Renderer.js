import * as shader from "./Scene%20shaders.js";
import { impactLens } from "./Impact timing.js";
import { Asteroid, strikeUniforms } from "./Asteroid.js";
import { travelVertex, travelFragment } from "./Menu%20travel.js";
import { diskOrientation, projectHoles, systemSlots } from "./Universe.js";
import { qualityLevel, tiers } from "./Quality.js";
import { resizeCanvas } from "./Layout.js";
import expansion from "./Shared/Expansion.js";
import controls from "./Shared/Controls.js";
import { starColors } from "./Shared/Star%20colors.js";

const periods = [8200, 4600, 2800];
const galaxySlots = 384 * 4; // A primary galaxy and up to three companions per group.
const meteorSlots = 2 * 13; // Two launch kinds per bin, through the longest slowed wake.
const twinkleDefault = controls.find(([, id]) => id === "twinkle")[5];
const meteorDefault = controls.find(([, id]) => id === "meteors")[5];
const flybyDefault = controls.find(([, id]) => id === "flybyMatch")[5];
const zero = new Float32Array(4);
const diskColumns = 8, diskTile = 64, focusTile = 128;
const diskHeight = systemSlots / diskColumns * diskTile;
const cloudCells = 125; // 5x5x5 streaming window, see Source/Settings.h
const flowSlots = 8;
export class GraphicsMemoryError extends Error {}
// Stereographic projection: a vertical angle theta maps to tan(theta / 2),
// preserving the local shape of stars and cloud billboards near the edges.
const projectionScale = fov => 1 / Math.tan(fov * Math.PI / 720);
const distancePosition = p => p - 131072 * Math.floor(p / 131072);

// Match the immutable Windows noise lattice. The extra slice on each axis
// lets trilinear filtering interpolate across the period boundary.
function densityLattice(gl) {
  const bytes = new Uint8Array(65 ** 3 * 4);
  let i = 0;
  for (let z = 0; z <= 64; z++) for (let y = 0; y <= 64; y++) for (let x = 0; x <= 64; x++) {
    let v = (x & 63) + (y & 63) * 64 + (z & 63) * 4096 + 0x9e3779b9;
    v = Math.imul(v ^ (v >>> 16), 0x7feb352d);
    v = Math.imul(v ^ (v >>> 15), 0x846ca68b);
    v ^= v >>> 16;
    bytes[i++] = v;
    bytes[i++] = v >>> 8;
    bytes[i++] = v >>> 16;
    bytes[i++] = v >>> 24;
  }
  const texture = gl.createTexture();
  if (!texture) throw Error("Distance volume unavailable.");
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 65, 65, 65, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_3D, null);
  return texture;
}

function compile(gl, kind, source) {
  const stage = gl.createShader(kind);
  gl.shaderSource(stage, source);
  gl.compileShader(stage);
  return stage;
}

// Submit all links in a batch before querying status so the driver can
// compile independent particle, cloud and lighting passes in parallel.
function program(gl, name, vertex, fragment, feedback, layout = gl.INTERLEAVED_ATTRIBS) {
  const object = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(object, vs);
  gl.attachShader(object, fs);
  if (feedback) gl.transformFeedbackVaryings(object, feedback, layout);
  gl.linkProgram(object);
  return { object, name, vs, fs };
}

function finishProgram(gl, { object, name, vs, fs }) {
  const linked = gl.getProgramParameter(object, gl.LINK_STATUS);
  const log = linked ? null : [name, gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs), gl.getProgramInfoLog(object)];
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!linked) {
    gl.deleteProgram(object);
    throw Error(log.filter(Boolean).join("\n"));
  }
  const uniform = {};
  const count = gl.getProgramParameter(object, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name: field } = gl.getActiveUniform(object, i);
    uniform[field.replace(/\[0\]$/, "")] = gl.getUniformLocation(object, field);
  }
  return { object, uniform };
}

const volumeSize = (length, scale) => Math.max(64, Math.round(length * scale));

function releaseLayer(gl, layer) {
  gl.deleteFramebuffer(layer.buffer);
  gl.deleteTexture(layer.texture);
}

function bindLayerTexture(gl,texture) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function target(gl, width, height, hdr = true, levels = 1) {
  const texture = gl.createTexture();
  const buffer = gl.createFramebuffer();
  try {
    if (!texture || !buffer) throw new GraphicsMemoryError("Graphics memory unavailable.");
    bindLayerTexture(gl, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, hdr ? gl.RGBA16F : gl.RGBA8, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new GraphicsMemoryError("The browser could not allocate a scene layer.");
    return { texture, buffer, width, height };
  } catch (error) {
    gl.deleteFramebuffer(buffer);
    gl.deleteTexture(texture);
    throw error;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}

export class Renderer {
  constructor(canvas, deferScene = false) {
    this.canvas = canvas;
    this.overlay = Boolean(globalThis.puvDesktop);
    this.gl = canvas.getContext("webgl2", { alpha: this.overlay, premultipliedAlpha: true, antialias: false, depth: false });
    const gl = this.gl;
    if (!gl?.getExtension("EXT_color_buffer_float")) throw Error("PUvniverse needs WebGL 2 with floating-point render targets.");
    this.maxSide = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    this.empty = gl.createVertexArray();
    this.interfaceMask = gl.createTexture();
    if (!this.interfaceMask) throw new GraphicsMemoryError("Interface texture unavailable.");
    bindLayerTexture(gl, this.interfaceMask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    if (!deferScene) this.finishScene(this.linkScene());
  }

  linkScene() {
    const gl = this.gl;
    // The Windows flight remains live underneath this transparent WebView.
    // Only the website owns the environment programs and flight targets.
    return this.overlay ? {
      final: program(gl, "Games overlay", shader.fullscreenVertex, shader.finalFragment),
    } : {
      distance: program(gl, "Distant light", shader.fullscreenVertex, shader.distanceFragment),
      stars: program(gl, "Stars", shader.starVertex, shader.starFragment),
      gas: program(gl, "Gas", shader.gasVertex, shader.gasFragment),
      seed: program(gl, "Cloud seed", shader.seedVertex,
        "#version 300 es\nprecision highp float; out vec4 color; void main() { color = vec4(0); }",
        ["geometry", "weights", "light"]),
      atlas: program(gl, "Cloud atlas", shader.fullscreenVertex, shader.atlasFragment),
      composite: program(gl, "Scene composite", shader.fullscreenVertex, shader.compositeFragment),
      holeEmission: program(gl, "Black hole emission", shader.fullscreenVertex, shader.holeEmissionFragment),
      holeBlur: program(gl, "Black hole beam", shader.fullscreenVertex, shader.holeBlurFragment),
      down: program(gl, "Bloom downsample", shader.fullscreenVertex, shader.downFragment),
      up: program(gl, "Bloom upsample", shader.fullscreenVertex, shader.upFragment),
      final: program(gl, "Scene grading", shader.fullscreenVertex, shader.finalFragment),
    };
  }

  // Querying LINK_STATUS before compilation finishes can block animation
  // for several seconds on a cold driver. Keep the opening on this context.
  async prepareScene() {
    const gl = this.gl;
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    const programs = this.linkScene();
    programs.travel = program(gl, "Menu travel", travelVertex, travelFragment);
    if (parallel) {
      gl.flush();
      const deadline = performance.now() + 60000;
      for (const {object} of Object.values(programs)) {
        while (!this.retired && !gl.getProgramParameter(object, parallel.COMPLETION_STATUS_KHR)) {
          if (gl.isContextLost() || performance.now() >= deadline) throw Error("Scene programs did not finish linking.");
          await new Promise(resolve => setTimeout(resolve, 24));
        }
        if (this.retired) return;
      }
    }
    this.finishScene(programs);
  }

  finishScene(programs) {
    const gl = this.gl;
    this.programs = Object.fromEntries(Object.entries(programs).map(([key, p]) => [key, finishProgram(gl, p)]));
    this.feedback = gl.createTransformFeedback();
    this.detail = new Float32Array(4);
    this.detailStart = new Float32Array(4);
    this.detailTarget = -1;
    this.detailProgress = 1;
    if (this.overlay) {
      this.incident = { texture: gl.createTexture() };
      if (!this.incident.texture) throw new GraphicsMemoryError("Game lighting unavailable.");
      bindLayerTexture(gl, this.incident.texture);
      this.setIncidentLight(1,1,new Uint8Array(4));
      return;
    }
    // Both stellar passes use the same immutable colors, including during exports.
    this.starColors = gl.createBuffer();
    if (!this.starColors) throw new GraphicsMemoryError("Star color table unavailable.");
    const colors = starColors();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.starColors);
    gl.bufferData(gl.UNIFORM_BUFFER, colors, gl.STATIC_DRAW);
    const allocated = gl.getBufferParameter(gl.UNIFORM_BUFFER, gl.BUFFER_SIZE);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    if (allocated !== colors.byteLength) throw new GraphicsMemoryError("Star color storage unavailable.");
    const stars = this.programs.stars.object;
    gl.uniformBlockBinding(stars, gl.getUniformBlockIndex(stars, "StarColors"), 0);
    this.lattice = densityLattice(gl);
    this.starPalette = new Float32Array(16);
    this.starOffsets = new Float32Array(12);
    this.meteorFields = new Float32Array(24 * 4);
    this.encounterHoles = new Float32Array(systemSlots * 4);
    this.holeFocus = new Float32Array(4);
    this.encounterKeys = new Float32Array(systemSlots);
    this.bands = new Float32Array(4);
    this.binaryCenters = new Float32Array(systemSlots * 4);
    this.binaryKeys = new Float32Array(systemSlots);
    this.flowInfo = new Int32Array(4);
    this.flowSource = new Float32Array(flowSlots * 4);
    this.flowCenter = new Float32Array(flowSlots * 4);
    this.flowPole = new Float32Array(flowSlots * 4);
    this.flowGrid = new Float32Array(flowSlots * 4);
    this.flowAxis = new Float32Array(flowSlots * 4);
    this.holes = { shadows: new Float32Array(systemSlots * 4), poles: new Float32Array(systemSlots * 4),
      axes: new Float32Array(systemSlots * 4), disks: new Float32Array(systemSlots * 4) };
    this.atlas = target(gl, 512, 512, false, 10);
    this.detailLight = new Float32Array(4);
    this.cloud = this.cloudBuffer();
    this.resetClouds();
    this.pass(this.programs.atlas, this.atlas);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // The host sends a small top-down sRGB light map. Approximate the
  // browser's prefiltered linear irradiance, without importing a sky
  // image or paying for its full-resolution render and bloom chain.
  setIncidentLight(width,height,rgba) {
    const light = this.incident;
    if (!light || !Number.isInteger(width) || !Number.isInteger(height) ||
        Math.min(width,height)<1 || Math.max(width,height)>this.maxSide ||
        rgba?.length !== width*height*4) return;
    const gl = this.gl;
    const linear = light.linear ??= Float32Array.from({ length: 256 }, (_,i) => {
      const s = i / 255;
      return .26 * (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4);
    });
    const resize = width !== light.width || height !== light.height;
    if (resize) light.data = new Float32Array(rgba.length);
    const data = light.data;
    for (let y=0;y<height;y++) {
      let dst = (height-1-y)*width*4;
      for (let src=y*width*4;src<(y+1)*width*4;src+=4) {
        data[dst++]=linear[rgba[src]];
        data[dst++]=linear[rgba[src+1]];
        data[dst++]=linear[rgba[src+2]];
        data[dst++]=1;
      }
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D,light.texture);
    if (resize) {
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,width,height,0,gl.RGBA,gl.FLOAT,data);
      light.width=width;
      light.height=height;
    } else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,height,gl.RGBA,gl.FLOAT,data);
    gl.activeTexture(gl.TEXTURE0);
  }

  cloudBuffer() {
    const gl = this.gl;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const draw = gl.createVertexArray();
    gl.bindVertexArray(draw);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    const delivery = gl.createVertexArray();
    gl.bindVertexArray(delivery);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { buffer, draw, delivery, capacity: 0 };
  }

  resetClouds() {
    this.gasPerCell = 0;
    this.patchBase = [];
    this.anchor = null;
    this.cloudCenter = [0, 0, 0];
  }

  checkSurface(width, height) {
    const gl = this.gl;
    if (this.retired || gl.isContextLost() || gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
      throw new GraphicsMemoryError("Drawing surface unavailable at the requested size.");
  }

  sceneTargets(width, height, scale) {
    const gl = this.gl;
    if (Math.max(width, height) > this.maxSide) throw Error("Drawing surface exceeds the device limit.");
    // Canvas width/height can report the requested size even when the
    // browser could only allocate a smaller on-screen or worker surface.
    this.checkSurface(width, height);
    // A failed resize or 4K capture must also release earlier layers of this attempt.
    const layers = [];
    const allocate = (w, h) => {
      const layer = target(gl, w, h);
      layers.push(layer);
      return layer;
    };
    try {
      const stars = allocate(width, height);
      if (this.overlay) {
        // The asteroid renderer uses the stars slot for its HDR debris.
        // Keep only that surface and the persistent incident-light input.
        return { width, height, scale, stars, up: { 3: this.incident }, layers };
      }
      const gas = allocate(volumeSize(width, scale), volumeSize(height, scale));
      const columns = allocate(gas.width, gas.height);
      const scene = allocate(width, height);
      const holeA = allocate(diskColumns * diskTile, diskHeight + focusTile);
      const holeB = allocate(diskColumns * diskTile, diskHeight + focusTile);
      const down = [];
      const up = [];
      for (let i = 0; i < 5; i++) {
        const w = Math.max(8, width >> (i + 1));
        const h = Math.max(8, height >> (i + 1));
        down.push(allocate(w, h));
        if (i < 4) up.push(allocate(w, h));
      }
      return { width, height, scale, stars, gas, columns, scene, holeA, holeB, down, up, layers };
    } catch (error) {
      this.releaseTargets({ layers });
      throw error;
    }
  }

  releaseTargets(targets) {
    if (!targets) return;
    if (targets.stars && this.inspection?.fieldColor===targets.stars.texture)
      this.inspection.freeField(this.gl);
    for (const layer of targets.layers) releaseLayer(this.gl, layer);
    targets.layers.length = 0;
  }

  // Only for terminal failures and completed export workers. Normal
  // navigation and changes of detail retain their reusable GPU storage.
  dispose() {
    const gl = this.gl;
    if (this.retired || gl.isContextLost()) return;
    this.retired = true;
    this.releaseTargets(this.targets);
    this.targets = null;
    if (this.inspection) {
      this.inspection.release(gl);
      this.inspection.trim(gl, 1);
      this.inspection.evict(gl, 0);
      this.inspection = null;
    }
    if (this.cloud) gl.deleteBuffer(this.cloud.buffer);
    if (this.starColors) gl.deleteBuffer(this.starColors);
    gl.deleteTexture(this.interfaceMask);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  surfaceSize(clip, pixelLimit = 3840 * 2160) {
    if (clip && Math.max(clip.width, clip.height) > this.maxSide) throw Error("4K drawing surface unavailable");
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, this.maxSide / Math.max(1, clientWidth, clientHeight),
      Math.sqrt(pixelLimit / Math.max(1, clientWidth * clientHeight)));
    const width = clip?.width ?? Math.max(8, Math.round(clientWidth * ratio));
    const height = clip?.height ?? Math.max(8, Math.round(clientHeight * ratio));
    return {width,height};
  }

  resize(scale, clip, pixelLimit) {
    const {width,height} = this.surfaceSize(clip, pixelLimit);
    const previous = this.targets;
    if (previous?.width === width && previous.height === height) {
      if (this.overlay || previous.scale === scale) return;
      // Only gas depends on particle quality. Keep every other target alive.
      const gas = target(this.gl, volumeSize(width, scale), volumeSize(height, scale));
      let columns;
      try { columns = target(this.gl, gas.width, gas.height); }
      catch (error) { releaseLayer(this.gl, gas); throw error; }
      for (const [key, next] of [["gas", gas], ["columns", columns]]) {
        previous.layers[previous.layers.indexOf(previous[key])] = next;
        releaseLayer(this.gl, previous[key]);
        previous[key] = next;
      }
      previous.scale = scale;
      return;
    }
    this.releaseTargets(previous);
    this.targets = null;
    resizeCanvas(this.canvas, width, height);
    this.targets = this.sceneTargets(width, height, scale);
  }

  secondOutput(layer) {
    const gl = this.gl;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, layer?.texture ?? null, 0);
    gl.drawBuffers(layer ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
  }

  pass(pass, destination, inputs = []) {
    const gl = this.gl;
    gl.useProgram(pass.object);
    gl.bindVertexArray(this.empty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, destination?.buffer ?? null);
    gl.viewport(0, 0, destination?.width ?? gl.drawingBufferWidth, destination?.height ?? gl.drawingBufferHeight);
    for (let i = 0; i < 3; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i]?.texture ?? null);
    }
    gl.uniform1i(pass.uniform.SourceA ?? null, 0);
    gl.uniform1i(pass.uniform.SourceB ?? null, 1);
    gl.uniform1i(pass.uniform.HoleBlur ?? null, 2);
    gl.uniform1i(pass.uniform.SpriteAtlas ?? null, 0);
  }

  drawDiskTiles(count, focused) {
    const gl = this.gl;
    const rows = Math.floor(count / diskColumns) * diskTile;
    if (rows) {
      gl.viewport(0, 0, diskColumns * diskTile, rows);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (count % diskColumns) {
      gl.viewport(0, rows, count % diskColumns * diskTile, diskTile);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (focused) {
      gl.viewport(0, diskHeight, focused * focusTile, focusTile);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  updateScope(settings, elapsed, animated) {
    if (this.overlay) return false;
    const amount = animated && this.scopeReady ? 1 - Math.exp(-7 * elapsed) : 1;
    let changed = false;
    for (let i = 0; i < 4; ++i) {
      const target = settings.telescope >= .5 && i === settings.spectrum ? settings.spectralMix : 0;
      const delta = target - this.bands[i];
      const previous = this.bands[i];
      this.bands[i] = Math.abs(delta) < .001 ? target : previous + amount * delta;
      changed ||= this.bands[i] !== previous;
    }
    this.scopeReady = true;
    return changed;
  }

  updateDetail(settings, elapsed, animated) {
    // Keep only the larger catalogue during a switch. If the user changes
    // their mind mid-flight, start from the intensities currently on screen.
    const ceiling = this.budget?.maxLevel ?? tiers.length - 1;
    const target = Math.min(qualityLevel(settings.quality), ceiling);
    if (target !== this.detailTarget) {
      this.detailStart.set(this.detail);
      this.detailProgress = this.detailTarget < 0 ? 1 : 0;
      this.detailTarget = target;
    } else if (this.detailProgress === 1) return false;
    const exceedsBudget = ceiling < tiers.length - 1 && this.detail[ceiling + 1] > 0;
    this.detailProgress = animated && !exceedsBudget
      ? Math.min(1, this.detailProgress + Math.max(0, Math.min(.1, elapsed)) / .8) : 1;
    const p = this.detailProgress, t = p * p * (3 - 2 * p);
    this.resident = target;
    for (let i = 0; i < 4; ++i) {
      this.detail[i] = this.detailStart[i] * (1 - t) + Number(i <= target) * t;
      if (this.detail[i] > 0) this.resident = Math.max(this.resident, i);
    }
    return true;
  }

  frame(pass, camera, universe, time, settings, profile, width, height, offset, center = this.cloudCenter) {
    const gl = this.gl;
    const u = pass.uniform;
    const projection = projectionScale(settings.fov);
    const send = (name, ...values) => gl.uniform4f(u[name] ?? null, ...values);
    if (u.Density) gl.uniform1i(u.Density, 3);
    if (u.spectrumWeights) gl.uniform4fv(u.spectrumWeights, this.bands);
    send("starStyle",settings.colored,settings.chroma??.76,settings.blue??.38,settings.twinkle??twinkleDefault);
    send("lensStyle",settings.flare??1,settings.spikes??1,settings.meteors??meteorDefault,settings.wake??1);
    send("gasStyle",settings.scatter??.25,settings.filaments??1,settings.dust??0,settings.cloudTime??time);
    send("cloudCenter", ...center, time);
    send("cloudOffset", ...offset, 0);
    if (u.distanceOffset) {
      const [x,y,z] = camera.position;
      send("distanceOffset", distancePosition(x), distancePosition(y), distancePosition(z),
        settings.palette === 7 && !settings.vary ? 0 : (settings.variation ?? 1));
    }
    send("camForward", ...camera.forward, 1);
    send("camRight", ...camera.right, width / height);
    send("camUp", ...camera.up, projection);
    if (u.shutterRotation) send("shutterRotation", ...camera.shutterRotation, 0);
    if (u.shutterTravel) send("shutterTravel", ...camera.shutterTravel, 0);
    send("viewport", width, height, 1 / width, 1 / height);
    send("quality", settings.density, settings.stars, Math.max(0.8, height / 1080), 0);
    if (u.detailLight) gl.uniform4fv(u.detailLight, this.detailLight);
    send("tuning", this.gasWeight, this.gasRadius, 700, 1.65);
    gl.uniform4iv(u.counts ?? null, [profile.gasPerCell, 0, 5, universe.particleSeed]);
    gl.uniform4iv(u.counts2 ?? null, [cloudCells, ...profile.stars]);
    if (u.binaryCenters) {
      this.binaryCenters.fill(0);
      const pairs = this.pairs;
      for (let i = 0; i < Math.min(pairs.length, systemSlots); ++i) {
        this.binaryCenters.set(pairs[i].offset, i * 4);
        this.binaryCenters[i * 4 + 3] = 1;
        this.binaryKeys[i] = pairs[i].key & 0x00ffffff;
      }
      gl.uniform4fv(u.binaryCenters, this.binaryCenters);
      gl.uniform4fv(u.binaryKeys, this.binaryKeys);
    }
    if (u.starOffset) {
      // The star pass reads the 24-bit tile keys from the spare palette channels.
      const palette = this.starPalette;
      palette.set(universe.palette);
      const [x, y, z] = camera.position;
      for (let layer = 0; layer < periods.length; layer++) {
        const period = periods[layer];
        const tx = Math.round(x / period), ty = Math.round(y / period), tz = Math.round(z / period);
        const key = Math.imul(tx, 73856093) + Math.imul(ty, 19349663) + Math.imul(tz, 83492791);
        palette[layer * 4 + 3] = key & 0x00ffffff;
        this.starOffsets[layer * 4] = x - tx * period;
        this.starOffsets[layer * 4 + 1] = y - ty * period;
        this.starOffsets[layer * 4 + 2] = z - tz * period;
        this.starOffsets[layer * 4 + 3] = period;
      }
      gl.uniform4fv(u.starOffset, this.starOffsets);
      gl.uniform4fv(u.palette, palette);
    } else if (u.palette) gl.uniform4fv(u.palette, universe.palette);
  }

  surveyGas(camera, universe, time, profile, projection, width, height) {
    const holes = universe.survey(camera.position, time, "blackHole");
    const visible = projectHoles(camera, projection, width / height, time, this.holes, holes, 1 / height);
    const pairs = this.pairs = universe.survey(camera.position, time, "binaryStar");
    const systems = holes.concat(pairs).sort((a,b) => a.distance - b.distance);
    const limit = Math.min(12500, systems[flowSlots]?.distance ?? 12500);
    let active = 0, nearby = 0;
    for (const system of systems) {
      if (active === flowSlots || system.distance >= 12500) break;
      const k = 4 * active++;
      const hole = holes.includes(system);
      const disk = hole && diskOrientation(system.key, time);
      this.flowSource.set(system.material, k);
      this.flowSource[k+3] = hole ? disk.size : -1;
      this.flowCenter.set(system.offset, k);
      this.flowCenter[k+3] = hole ? disk.phase : system.key & 0x00ffffff;
      if (hole) this.flowPole.set(disk.pole, k);
      this.flowPole[k+3] = hole ? disk.temperature : 0;
      if (hole) this.flowAxis.set(disk.axis, k);
      this.flowAxis[k+3] = system.tile ?? -1;
      if (Math.hypot(...system.material) < 1850) nearby = active;
      const edge = Math.min(1, (limit - system.distance) / (.32 * limit));
      this.flowGrid[k+3] = edge * edge * (3 - 2 * edge);
    }
    this.flowInfo.set([active, nearby, 14 ** 3 * Math.ceil(profile.gasPerCell / 1000), cloudCells * profile.gasPerCell]);
    return visible;
  }

  prepareClouds(camera, universe, time, settings, profile, width, height) {
    const gl = this.gl;
    // Camera cell coordinates. The integer part picks the 5x5x5 cloud window;
    // the fraction keeps world-fixed sites in place between rebuilds. Nothing
    // is wrapped, so crossing a world coordinate never re-seeds the field.
    const cells = camera.position.map((n) => n / 700);
    const base = cells.map((n) => Math.floor(n));
    this.cloudCenter = cells.map((n,i) => n - base[i]);
    const initialize = this.gasPerCell !== profile.gasPerCell;
    const advanced = !this.anchor || base.some((n, i) => n !== this.anchor[i]);
    const offset = universe.cloudOrigin.map((n,i) => n + base[i]);
    const [active, , patch, primary] = this.flowInfo;
    const seedWindow = (origin, skip, first, count) => {
      const pass = this.programs.seed;
      gl.useProgram(pass.object);
      const field = universe.cloudOrigin.map((n,i) => n + origin[i]);
      this.frame(pass, camera, universe, time, settings, profile, width, height, field, origin);
      gl.uniform4i(pass.uniform.seedWindow, ...skip, first);
      // The seed shader uses gl_VertexID and overwrites every site. No previous
      // vertex data needs to be read or kept while this buffer is being filled.
      gl.bindVertexArray(this.empty);
      if (this.cloud.capacity !== profile.gasPerCell) {
        const bytes = (primary + flowSlots * patch) * 48;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cloud.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_COPY);
        const allocated = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        if (allocated !== bytes) throw new GraphicsMemoryError("Cloud storage unavailable.");
        this.cloud.capacity = profile.gasPerCell;
      }
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
      gl.bindBufferRange(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.cloud.buffer, 48 * first, 48 * count);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    };
    if (advanced || initialize) seedWindow(base, [0,0,0], 0, primary);
    // The same 14-voxel patch at every tier covers at least 455 world units.
    const side = 10;
    for (let i = 0; i < active; ++i) {
      const start = cells.map((p,j) =>
        Math.floor((p + this.flowSource[4*i+j] / 700) * side + .5) - 7);
      const origin = start.map(n => Math.floor(n / side));
      for (let j = 0; j < 3; ++j) this.flowGrid[4*i+j] = origin[j] - base[j];
      if (initialize || start.some((n,j) => n !== this.patchBase[i]?.[j])) {
        const skip = start.map((n,j) => n - origin[j] * side);
        seedWindow(origin, skip, primary + i * patch, patch);
        this.patchBase[i] = start;
      }
    }
    this.patchBase.length = active;
    this.gasPerCell = profile.gasPerCell;
    this.anchor = base;
    return offset;
  }

  movieFrame(camera, universe, time, settings, clip = null, input = [0, 0, 0, false]) {
    // Two midpoint samples of the same 180-degree shutter as the desktop.
    // Leave the flight clock and guide at the exact frame boundary.
    const count = settings.paused ? 1 : 2;
    for (let i = 0; i < count; ++i) {
      const dt = settings.paused ? 0 : (2 * i + 1) / 240;
      const instant = time + dt * settings.motionSpeed;
      const material = { ...settings, cloudTime: settings.cloudTime + dt * settings.motionSpeed * settings.currents };
      const sample = Object.assign(Object.create(Object.getPrototypeOf(camera)), structuredClone(camera));
      if (dt) sample.update(dt, material, ...input, universe, instant);
      sample.shutterRotation = sample.shutterTravel = [0, 0, 0];
      this.draw(sample, universe, instant, material, !clip, clip, count === 1 ? 0 : i + 1);
    }
  }

  draw(camera, universe, time, settings, still = false, clip = null, exposure = 0) {
    const gl = this.gl;
    if (this.overlay) {
      if (this.detailTarget < 0) this.updateDetail(settings,0,false);
      this.resize(1,null,this.budget?.pixelLimit);
      return;
    }
    if (!this.scopeReady) this.updateScope(settings, 0, false);
    const live = !still && !clip;
    if (live && this.detailTarget < 0) this.updateDetail(settings, 0, false);
    const profile = live ? tiers[this.resident] : tiers[qualityLevel(settings.quality)];
    // Conserve integrated cloud light as the sample count and sprite area
    // change. Captures use their full fixed budget without disturbing flight.
    let population = 0, radius = 0, upper = 0;
    for (let i = 3; i >= 0; --i) {
      const tier = tiers[i];
      this.detailLight[i] = live ? this.detail[i] : Number(tier.gasPerCell <= profile.gasPerCell);
      const share = this.detailLight[i] - upper;
      upper = this.detailLight[i];
      population += share * tier.gasPerCell;
      radius += share * tier.gasSize;
    }
    this.gasRadius = radius;
    this.gasWeight = .62 * 3.70 * 256 * 16 / (population * radius * radius);
    if (!still) this.resize(clip ? 1 : profile.scale, clip, this.budget?.pixelLimit);
    if (clip && (gl.drawingBufferWidth !== clip.width || gl.drawingBufferHeight !== clip.height))
      throw Error("4K drawing surface unavailable");
    const targets = this.targets;
    const { width, height } = targets;
    if (exposure === 1 && !targets.exposure) {
      targets.exposure = target(gl, width, height);
      targets.layers.push(targets.exposure);
    }
    const projection = projectionScale(settings.fov);
    const count = this.surveyGas(camera, universe, time, profile, projection, width, height);
    // The seed, sky and star passes share a single immutable 3D field.
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lattice);
    const offset = this.prepareClouds(camera, universe, time, settings, profile, width, height);
    const { distance, stars, gas, holeEmission, holeBlur, composite, down, up } = this.programs;
    const band = settings.milkyWay ?? 1, clouds = settings.farDust ?? 1;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.pass(gas, targets.gas, [this.atlas]);
    this.secondOutput(targets.columns);
    gl.clearBufferfv(gl.COLOR, 1, zero);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    this.frame(gas, camera, universe, time, settings, profile, width, height, offset);
    gl.uniform4iv(gas.uniform.flowInfo, this.flowInfo);
    for (const name of ["flowSource", "flowCenter", "flowPole", "flowGrid", "flowAxis"])
      gl.uniform4fv(gas.uniform[name], this[name]);
    gl.bindVertexArray(this.cloud.draw);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.flowInfo[3] + this.flowInfo[0] * this.flowInfo[2]);
    const { holeA, holeB } = targets;
    let threshold = 10, focused = 0;
    if (count) {
      // Deposit the same gas particles in a single row of the unused beam
      // buffer. The emission pass consumes it before the blur overwrites it.
      gl.bindFramebuffer(gl.FRAMEBUFFER, holeB.buffer);
      gl.viewport(0, 0, systemSlots, 1);
      gl.clearBufferfv(gl.COLOR, 0, zero);
      gl.uniform4f(gas.uniform.quality, settings.density, settings.stars, 1, 1);
      gl.bindVertexArray(this.cloud.delivery);
      gl.drawArrays(gl.POINTS, this.flowInfo[3], this.flowInfo[0] * this.flowInfo[2]);
    }
    gl.disable(gl.BLEND);
    this.pass(distance, targets.stars, [targets.gas]);
    // Use the scene buffer for bank depth until the lens pass overwrites it.
    this.secondOutput(targets.scene);
    this.frame(distance, camera, universe, time, settings, profile, width, height, offset);
    gl.uniform2f(distance.uniform.gasSize, targets.gas.width, targets.gas.height);
    gl.uniform4f(distance.uniform.distanceStyle, band, settings.coreLight ?? 1, clouds, settings.absorption ?? 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.secondOutput(null);
    gl.enable(gl.BLEND);
    this.pass(stars, targets.stars, [targets.columns, targets.scene]);
    gl.uniform4f(stars.uniform.distanceStyle, band, settings.coreLight ?? 1, clouds, settings.absorption ?? 1);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.starColors);
    gl.uniform4f(stars.uniform.encounterInfo, count, 0, meteorSlots, 1);
    if (count) {
      const { shadows, axes } = this.holes;
      for (let i = 0; i < count; ++i) {
        const k = 4 * i;
        this.encounterHoles[k] = 2 * shadows[k] - 1;
        this.encounterHoles[k+1] = 2 * shadows[k+1] - 1;
        this.encounterHoles[k+2] = shadows[k+2] * height;
        this.encounterHoles[k+3] = shadows[k+3];
        this.encounterKeys[i] = Math.round(axes[k+3] * (65535 / (2 * Math.PI)));
      }
      gl.uniform4fv(stars.uniform.encounterHoles, this.encounterHoles, 0, 4 * count);
      gl.uniform4fv(stars.uniform.encounterKeys, this.encounterKeys, 0, 4 * Math.ceil(count / 4));
    }
    universe.updateMeteors(time, settings.meteors ?? meteorDefault, settings.fov, settings.flybyMatch ?? flybyDefault, camera, width / height);
    // Subtract in double precision before uploading camera-relative origins.
    for (let bin = 0; bin < universe.meteorLenses.length; ++bin) {
      for (let axis = 0; axis < 3; ++axis) {
        this.meteorFields[bin * 4 + axis] = universe.meteorOrigins[bin * 3 + axis] - camera.position[axis];
      }
      this.meteorFields[bin * 4 + 3] = universe.meteorLenses[bin];
    }
    gl.uniform4fv(stars.uniform.meteorFields, this.meteorFields);
    gl.uniform4fv(stars.uniform.meteorViews, universe.meteorViews);
    gl.uniform4fv(stars.uniform.meteorAxes, universe.meteorAxes);
    gl.uniform1fv(stars.uniform.meteorRates, universe.rates);
    this.frame(stars, camera, universe, time, settings, profile, width, height, offset);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4,
      profile.stars.reduce((sum, count) => sum + count, 0) + meteorSlots + galaxySlots);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, null);
    gl.disable(gl.BLEND);
    if (count) {
      // Prioritize projected size. Raise the transition with the fifth
      // resolved disk to soften changes when the largest four swap ranks.
      this.holeFocus.fill(-1);
      for (let i = 0; i < count; ++i) {
        if (this.encounterHoles[4*i+2] <= threshold) continue;
        let candidate = i;
        for (let slot = 0; slot < this.holeFocus.length; ++slot) {
          const held = this.holeFocus[slot];
          if (held < 0 || this.encounterHoles[4*candidate+2] > this.encounterHoles[4*held+2]) {
            this.holeFocus[slot] = candidate;
            candidate = held;
          }
          if (candidate < 0) break;
        }
        if (candidate < 0) ++focused;
        else threshold = this.encounterHoles[4*candidate+2];
      }
      this.pass(holeEmission, holeA, [holeB]);
      gl.uniform4fv(holeEmission.uniform.holeFocus, this.holeFocus);
      gl.uniform4fv(holeEmission.uniform.poles, this.holes.poles);
      gl.uniform4fv(holeEmission.uniform.axes, this.holes.axes);
      gl.uniform4fv(holeEmission.uniform.disks, this.holes.disks);
      this.drawDiskTiles(count, focused);
      for (let i = 0; i < 2; i++) {
        this.pass(holeBlur, i ? holeA : holeB, [i ? holeB : holeA]);
        gl.uniform4f(holeBlur.uniform.holeBlur, 1 - i, i, threshold, height);
        gl.uniform4fv(holeBlur.uniform.holeFocus, this.holeFocus);
        gl.uniform4fv(holeBlur.uniform.shadows, this.holes.shadows);
        this.drawDiskTiles(count, focused);
      }
    }
    const destination = exposure === 1 ? targets.exposure : targets.scene;
    this.pass(composite, destination, [targets.stars, exposure === 2 ? targets.exposure : null, holeA]);
    gl.uniform4f(composite.uniform.extras, time, exposure === 2 ? .5 : 0, 0, count);
    gl.uniform4f(composite.uniform.target, width, height, 1 / width, 1 / height);
    gl.uniform4f(composite.uniform.holeBlur, 0, 0, threshold, height);
    gl.uniform4fv(composite.uniform.holeFocus, this.holeFocus);
    gl.uniform4fv(composite.uniform.shadows, this.holes.shadows);
    gl.uniform4fv(composite.uniform.poles, this.holes.poles);
    gl.uniform4fv(composite.uniform.axes, this.holes.axes);
    gl.uniform4fv(composite.uniform.disks, this.holes.disks);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (count) {
      // Draw only the transits in front of the lens and its local encounters.
      this.pass(stars, destination);
      gl.enable(gl.BLEND);
      gl.uniform4f(stars.uniform.encounterInfo, count, 1, meteorSlots, exposure === 2 ? .5 : 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, meteorSlots + count);
      gl.disable(gl.BLEND);
    }
    if (exposure === 1) return;
    for (let i = 0; i < 5; i++) {
      const source = i === 0 ? targets.scene : targets.down[i - 1];
      this.pass(down, targets.down[i], [source]);
      gl.uniform4f(down.uniform.bloomParams, 1 / source.width, 1 / source.height, i === 0 ? 1 : 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (let i = 3; i >= 0; i--) {
      const source = i === 3 ? targets.down[4] : targets.up[i + 1];
      this.pass(up, targets.up[i], [targets.down[i], source]);
      gl.uniform4f(up.uniform.bloomParams, 0, 0, 1 / source.width, 1 / source.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  uploadInterface(mask) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.interfaceMask);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (this.maskWidth === mask.width && this.maskHeight === mask.height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
      this.maskWidth = mask.width;
      this.maskHeight = mask.height;
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  prepareInterface() {
    this.prepareInspection();
    this.travel = this.programs.travel ?? finishProgram(this.gl, program(this.gl, "Menu travel", travelVertex, travelFragment));
  }

  prepareOpening() {
    const gl = this.gl;
    this.lastUnlit = undefined;
    const field = program(gl, "Big Bang", "#version 300 es\n#define EXPANSION_FIELD\n" + expansion,
      "#version 300 es\n" + expansion);
    const grains = program(gl, "Expansion particles", "#version 300 es\n#define EXPANSION_TRAILS\n" + expansion,
      "#version 300 es\n#define EXPANSION_INK\n" + expansion);
    this.burst = finishProgram(gl, field);
    this.grains = finishProgram(gl, grains);
  }

  holdOpening() {
    // Both layers have identical full-size HDR storage. Keep the composed
    // frame for SourceLight and let Games warm its debris in the other one.
    // The next live draw repaints both layers in their new roles.
    const targets = this.targets;
    [targets.scene, targets.stars] = [targets.stars, targets.scene];
    return targets.scene;
  }

  drawOpening(progress, quiet = false, chargeTime = 0, source = this.targets?.stars) {
    const gl = this.gl;
    if (!source) {
      // The first live frame is still compiling. Keep the same pixel scale
      // and use the existing 1x1 mask as a complete sampler until it arrives.
      const size = this.surfaceSize(null, this.budget.pixelLimit);
      resizeCanvas(this.canvas, size.width, size.height);
      source = { texture: this.interfaceMask };
      this.lastUnlit = chargeTime;
    }
    const { width, height } = this.canvas;
    const spacing = Math.max(2, Math.ceil(Math.sqrt(width * height / 380000)));
    this.pass(this.burst, null, [source]);
    gl.uniform4f(this.burst.uniform.opening, width, height, progress, spacing);
    gl.uniform1i(this.burst.uniform.quietOpening, quiet);
    gl.uniform1f(this.burst.uniform.chargeTime, chargeTime);
    gl.uniform1f(this.burst.uniform.initialLight, this.lastUnlit === undefined || quiet ? 0 :
      Math.max(0, 1 - (chargeTime - this.lastUnlit) / .22));
    gl.disable(gl.BLEND);
    // Before release the pulse and its halo fall below one display level
    // well inside this region. Leave the rest of the GPU for preparation.
    const confined = !quiet && progress <= .097;
    if (confined) {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.floor(width/2)-96, Math.floor(height/2)-96, 192, 192);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (confined) gl.disable(gl.SCISSOR_TEST);
    if (!quiet && progress > 0.097 && progress < 0.78125) {
      this.pass(this.grains, null, [source]);
      gl.uniform4f(this.grains.uniform.opening, width, height, progress, spacing);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const streaks = progress < 0.53125;
      gl.drawArraysInstanced(streaks ? gl.LINES : gl.TRIANGLE_STRIP, 0, streaks ? 2 : 4,
        Math.ceil(width / spacing) * Math.ceil(height / spacing));
    }
    gl.disable(gl.BLEND);
  }

  finishOpening() {
    this.gl.deleteProgram(this.burst.object);
    this.gl.deleteProgram(this.grains.object);
    this.burst = this.grains = null;
  }

  prepareInspection() {
    return this.inspection ??= new Asteroid(this.gl, program, finishProgram);
  }

  // A submitted draw is not evidence that the GPU has finished it. Yield
  // between polls, including in the hidden Windows view where rAF can stop.
  async waitForGPU() {
    const gl = this.gl;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw Error("Could not check graphics readiness.");
    gl.flush();
    const deadline = performance.now() + 30000;
    try {
      for (;;) {
        if (this.retired) throw Error("Graphics interrupted.");
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return;
        if (status === gl.WAIT_FAILED || gl.isContextLost() || performance.now() >= deadline)
          throw Error("The graphics device did not finish preparing.");
        await new Promise(resolve => setTimeout(resolve, 12));
      }
    } finally { if (!this.retired) gl.deleteSync(fence); }
  }

  async preload(models) {
    const gl = this.gl;
    const inspection = this.prepareInspection();
    const deadline = performance.now() + 60000;
    while (!this.retired && !inspection.ready(gl)) {
      if (gl.isContextLost() || performance.now() >= deadline) throw Error("Asteroid programs did not finish linking.");
      await new Promise(resolve => setTimeout(resolve, 24));
    }
    if (this.retired) throw Error("Graphics interrupted.");
    // Even a zero-gain draw to a discarded browser back buffer can present
    // a black frame between two pulses. Warm off screen in the debris layer.
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.overlay ? null : this.targets.stars.buffer);
    gl.bindVertexArray(this.empty);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,this.interfaceMask);
    this.fixedViews ??= new Float32Array(48);
    this.drawTravel({x:0,y:0,width:16,height:16,xEnd:8,yEnd:8,progress:.25,zone:2},1,0);
    gl.activeTexture(gl.TEXTURE0);
    // Try the preferred cache once, then keep one full-resolution body.
    // The host can reduce scene allocation if even that does not fit.
    for (const capacity of models > 1 ? [models, 1] : [1]) {
      try {
        await inspection.preload(this, target, capacity, () => this.waitForGPU());
        return;
      } catch (error) {
        if (this.retired || gl.isContextLost() ||
            !(error instanceof GraphicsMemoryError || /storage|memory|unavailable/i.test(error.message))) throw error;
        if (capacity === 1) throw new GraphicsMemoryError(error.message);
      }
    }
  }

  present(time, settings, destination = null, scale = 0, inkTime = 0, travel = null, video = null, electron = null, electronFrame = null, portals = [], tiles = [], capture = null) {
    const gl = this.gl;
    const { final } = this.programs;
    const { width, height, scene, up } = this.targets;
    const opening=capture?.clip.opening;
    if (opening!=null) destination=this.targets.stars;
    const pose = scale > 0 && !destination && !capture && this.asteroid;
    const play = pose && this.play;
    let rock = null, trailing = false;
    if (pose && !this.asteroidError) {
      try {
        const inspection = this.prepareInspection();
        trailing = inspection.background(this,play);
        if (pose[2]>0) rock = inspection.render(this,pose,target,play,trailing,scale);
      } catch (error) {
        this.inspection?.release(gl);
        this.inspection?.freeField(gl);
        if (!this.inspection?.draw) this.inspection = null;
        this.asteroidError = error;
      }
    } else if (!pose) {
      if (!this.play) this.inspection?.release(gl);
      this.asteroidError = null;
    }
    this.pass(final, destination, this.overlay ? [this.incident] : [scene, up[0]]);
    if (play) {
      gl.uniform4fv(final.uniform.aimDot,play.aim);
      gl.uniform4fv(final.uniform.flyshots,play.traces);
      gl.uniform4fv(final.uniform.flyOrigins,play.origins);
      if (play.ready) gl.uniform4fv(final.uniform.shotSource,play.source);
      else gl.uniform4f(final.uniform.shotSource,0,0,0,0);
    } else gl.uniform4f(final.uniform.aimDot,0,0,-1,0);
    const transit = rock && this.inspection.pulling;
    const debris = transit || rock && this.inspection.time >= (play ? 0 : .30);
    gl.uniform1i(final.uniform.inTransit,Boolean(transit));
    gl.uniform1i(final.uniform.hasGrains,Boolean(debris || trailing));
    gl.uniform1i(final.uniform.FrontGrains,debris || trailing ? 8 : 0);
    gl.uniform1i(final.uniform.FieldGrains,debris || trailing ? 6 : 0);
    gl.uniform1i(final.uniform.drifting,Boolean(trailing && !debris));
    if (debris || trailing) {
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D,this.inspection.front);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D,this.targets.stars.texture);
    }
    if (rock) {
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, rock);
      gl.uniform1i(final.uniform.RockPreview, 5);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D,this.inspection.depth);
      gl.uniform1i(final.uniform.inspectionDepth,7);
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(gl.TEXTURE_2D,this.inspection.facets);
      gl.uniform1i(final.uniform.rockFacets,9);
      gl.uniform4f(final.uniform.rockBounds, pose[12]*scale, pose[13]*scale, pose[14]*scale, pose[15]*scale);
      gl.uniform1f(final.uniform.rockCorner, pose[11]*scale);
      gl.uniform1f(final.uniform.rockExtent, this.inspection.extent);
      gl.uniform3f(final.uniform.rockEmission, pose[17] ?? .63, pose[18] ?? this.inspection.time,
        this.inspection.path?.emissionFrame?.speed ?? 1);
      gl.uniform4f(final.uniform.rockView, pose[0]*scale, pose[1]*scale, pose[2]*scale, pose[3]);
      gl.uniform4f(final.uniform.rockSpin, pose[4], pose[5], pose[6], this.inspection.time);
      const source = this.inspection.path?.source;
      gl.uniform3f(final.uniform.rockSource, source?.[0] ?? 0, source?.[1] ?? .5, this.inspection.path?.contact ?? .30);
      strikeUniforms(gl, final.uniform, this.inspection.path, true);
      gl.uniform4f(final.uniform.rockCanvas, 0, 0, this.inspection.path?.entry ?? 0, this.inspection.path?.exit ?? 0);
    } else {
      gl.uniform1i(final.uniform.RockPreview, 0);
      gl.uniform1i(final.uniform.inspectionDepth,0);
      gl.uniform1i(final.uniform.rockFacets,0);
      gl.uniform4fv(final.uniform.rockView, zero);
    }
    impactLens(gl,final.uniform,rock && !transit && !this.steady ? this.inspection.path : null,
      this.inspection?.time,pose,scale);
    gl.uniform4f(final.uniform.target, width, height, 1 / width, 1 / height);
    gl.uniform4f(final.uniform.postParams, settings.exposure, settings.bloom, .34*(settings.sharpen??1), .28*(settings.vignette??1));
    // Both the native light map and the browser bloom level are sampled
    // by the same particle backing and rock illumination.
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, up[3].texture);
    gl.uniform1i(final.uniform.MenuLight, 4);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.interfaceMask);
    gl.uniform1i(final.uniform.InterfaceMask, 2);
    gl.uniform2f(final.uniform.interfaceFrame, scale, inkTime);
    gl.uniform1f(final.uniform.layerGain, this.layerGain ?? 1);
    if (!this.overlay) {
      gl.uniform4f(final.uniform.grade,settings.grain??1,settings.halation??1,0,0);
      gl.uniform4f(final.uniform.extras, time, 0.10, 1.60, 1);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.targets.down[1].texture);
      gl.uniform1i(final.uniform.Halation, 3);
      if (video) {
        gl.uniform4fv(final.uniform.videoBounds, video.bounds);
        gl.uniform2fv(final.uniform.videoRadii, video.radii);
      } else gl.uniform4f(final.uniform.videoBounds, 0, 0, 0, 0);
      if (electron) gl.uniform4f(final.uniform.electronBounds, electron.left * scale, electron.top * scale,
        electron.right * scale, electron.bottom * scale);
      else gl.uniform4fv(final.uniform.electronBounds, zero);
      for (const [index, key] of ["drive", "tone", "state", "style"].entries())
        gl.uniform4fv(final.uniform[["electronDrive", "electronTone", "electronState","electronStyle"][index]], electronFrame?.[key] ?? zero);
      const grid=this.videoTiles??=new Float32Array(48);
      grid.fill(0);
      tiles.forEach((rect,i)=>grid.set(rect,i*4));
      gl.uniform4fv(final.uniform.gridRects,grid);
    }
    const omit = capture?.cancelBounds ?? travel;
    if (omit) {
      gl.uniform4f(final.uniform.menuBounds, scale * omit.x, scale * omit.y,
        scale * (omit.x + omit.width), scale * (omit.y + omit.height));
    } else gl.uniform4f(final.uniform.menuBounds, 0, 0, 0, 0);
    const rows=this.rows??=new Float32Array(12), moving=this.moving??=new Float32Array(12);
    const pages=this.pageRows??=new Float32Array(12), counts=this.pageCounts??=new Float32Array(3);
    rows.fill(0);
    moving.fill(0);
    counts.fill(0);
    portals.forEach((p,i) => {
      if (!p) return;
      rows.set(p.row,i*4);
      if (p.pages) { pages.set(p.pages.row,i*4); counts[i]=p.pages.count; }
      if (p.list) { pages.set(p.list.row,8); counts[2]=p.list.count; }
      if (p.progress) moving.set([p.x*scale,p.y*scale,(p.x+p.width)*scale,(p.y+p.height)*scale],i*4);
    });
    const fixed=this.fixedViews??=new Float32Array(48);
    fixed.fill(0);
    portals[2]?.fixed?.forEach((rect,i)=>fixed.set(rect,i*4));
    gl.uniform4fv(final.uniform.fixedViews,fixed);
    if (!this.overlay) {
      gl.uniform4fv(final.uniform.pageRows,pages);
      gl.uniform3fv(final.uniform.pageCounts,counts);
    }
    gl.uniform4fv(final.uniform.portalRows, rows);
    gl.uniform4fv(final.uniform.moving, moving);
    // A settled inspector occupies a fraction of the window. Keep the rest
    // transparent and shade the whole viewport only for motion outside it.
    const panel = this.overlay && !play && !travel && !debris && !trailing && this.panelBounds;
    if (panel) {
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.floor((panel.left-32)*scale), Math.floor(height-(panel.bottom+32)*scale),
        Math.ceil((panel.width+64)*scale)+1, Math.ceil((panel.height+64)*scale)+1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (panel) gl.disable(gl.SCISSOR_TEST);
    if (travel) this.drawTravel(travel, scale);
    for (const p of portals) if (p?.progress) this.drawTravel(p, scale);
    // Keep particle transitions in the export. Restore only the local
    // cancel button after copying the complete scene into the encoder.
    if (capture) {
      if (opening!=null) this.drawOpening(opening);
      capture.clip.write(this.canvas);
      if (opening!=null) {
        this.pass(final,null,[scene,up[0]]);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D,this.interfaceMask);
      } else gl.useProgram(final.object);
      gl.uniform4f(final.uniform.menuBounds, 0, 0, 0, 0);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.floor(omit.x*scale), Math.floor(height-(omit.y+omit.height)*scale),
        Math.ceil(omit.width*scale)+1, Math.ceil(omit.height*scale)+1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    }
  }

  drawTravel(menu, scale, gain = this.layerGain ?? 1) {
    const gl = this.gl;
    const { object, uniform } = this.travel;
    gl.useProgram(object);
    gl.uniform1i(uniform.mask, 2);
    gl.uniform1f(uniform.layerGain, gain);
    gl.uniform4fv(uniform.fixedViews,this.fixedViews);
    gl.uniform4f(uniform.surface, this.canvas.width, this.canvas.height, scale, menu.progress);
    const step = Math.max(1, scale);
    const columns = Math.ceil(menu.width * scale / step);
    gl.uniform4f(uniform.source, menu.x * scale, menu.y * scale, columns, step);
    gl.uniform3f(uniform.dock, menu.xEnd, menu.yEnd, Number(menu.zone));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.POINTS, 0, columns * Math.ceil(menu.height * scale / step));
    gl.disable(gl.BLEND);
  }

  async still(camera, universe, time, settings) {
    const width = 3840;
    const height = 2160;
    if (Math.max(width, height) > this.maxSide) throw Error("4K drawing surface unavailable");
    this.releaseTargets(this.targets);
    this.targets = null;
    try {
      resizeCanvas(this.canvas, width, height);
      this.targets = this.sceneTargets(width, height, 1);
      this.draw(camera, universe, time, settings, true);
      this.present(time, settings);
      const blob = await new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
      this.checkSurface(width, height);
      return blob;
    } finally {
      if (!this.retired) this.releaseTargets(this.targets);
      this.targets = null;
    }
  }
}
