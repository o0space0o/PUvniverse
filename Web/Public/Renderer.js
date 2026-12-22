import * as shader from "./Scene%20shaders.js";
import { travelVertex, travelFragment } from "./Menu%20travel.js";
import { initialPosition, profiles, projectHoles, systemSlots } from "./Universe.js";
import expansion from "./Shared/Expansion.js";

const periods = [8200, 4600, 2800];
const meteorSlots = 144;
const slopes = [[-0.48, 0.29], [0.51, 0.18], [0.30, -0.42], [-0.27, -0.25], [0.14, 0.32], [-0.04, 0.04], [0.02, -0.08]];
const zero = new Float32Array(4);
const holeTile = 64;
// Stereographic sensor radius is tan(theta / 2) for a ray theta off axis.
const projectionScale = fov => 1 / Math.tan(fov * Math.PI / 720);
const remainder = (value, period) => value - period * Math.round(value / period);

function compile(gl, kind, source) {
  const stage = gl.createShader(kind);
  gl.shaderSource(stage, source);
  gl.compileShader(stage);
  return stage;
}

// Submit all links in a batch before querying status so the driver can
// compile independent particle, cloud and lighting passes in parallel.
function program(gl, name, vertex, fragment, feedback) {
  const object = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(object, vs);
  gl.attachShader(object, fs);
  if (feedback) gl.transformFeedbackVaryings(object, feedback, gl.INTERLEAVED_ATTRIBS);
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

function target(gl, width, height, hdr = true) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, hdr ? gl.RGBA16F : gl.RGBA8, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const buffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("The browser could not allocate a scene layer.");
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, buffer, width, height };
}

function cloudFrames(offset, time) {
  const frames = new Float32Array(84);
  const [dx, dy, dz] = offset;
  const distance = dx * dx + dy * dy + dz * dz;
  for (let layer = 0; layer < 7; layer++) {
    const radius = layer === 6 ? 1180 : 270 + 140 * layer;
    const limit = 0.26 * radius;
    const fraction = limit / Math.sqrt(distance + limit * limit);
    const roll = 0.70 * (1 - fraction) / radius;
    const wind = (0.50 + 0.045 * layer) * time / Math.sqrt(radius);
    const phase = layer * 1.73;
    const [sx, sy] = slopes[layer];
    const pitch = (dy + sy * dz) * roll + 0.13 * Math.sin(wind + phase);
    const yaw = -(dx + sx * dz) * roll + 0.16 * Math.sin(0.91 * wind - phase);
    const bank = (dx * sy - dy * sx) * roll * 0.25 + 0.08 * Math.sin(0.68 * wind + 1.7 * phase);
    const p = Math.sin(pitch), q = Math.cos(pitch);
    const y = Math.sin(yaw), z = Math.cos(yaw);
    const s = Math.sin(bank), c = Math.cos(bank);
    frames.set([
      z * c + y * p * s, -z * s + y * p * c, y * q, -dx * fraction,
      q * s, q * c, -p, -dy * fraction,
      -y * c + z * p * s, y * s + z * p * c, z * q, -dz * fraction,
    ], layer * 12);
  }
  return frames;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
    const gl = this.gl;
    if (!gl?.getExtension("EXT_color_buffer_float")) throw Error("PUvniverse needs WebGL 2 with floating-point render targets.");
    const programs = {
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
    this.programs = Object.fromEntries(Object.entries(programs).map(([key, p]) => [key, finishProgram(gl, p)]));
    this.starPalette = new Float32Array(16);
    this.starOffsets = new Float32Array(12);
    this.binaryCenters = new Float32Array(systemSlots * 4);
    this.binaryKeys = new Float32Array(systemSlots);
    this.holes = { shadows: new Float32Array(systemSlots * 4), poles: new Float32Array(systemSlots * 4),
      axes: new Float32Array(systemSlots * 4), disks: new Float32Array(systemSlots * 4) };
    this.empty = gl.createVertexArray();
    this.atlas = target(gl, 512, 512, false);
    this.interfaceMask = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.interfaceMask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.feedback = gl.createTransformFeedback();
    this.cloudBuffers = [this.cloudBuffer(), this.cloudBuffer()];
    this.current = 0;
    this.resetClouds();
    this.pass(this.programs.atlas, this.atlas);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  cloudBuffer() {
    const gl = this.gl;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, 27 * 20 ** 3 * 48, gl.DYNAMIC_COPY);
    const arrays = [0, 1].map((divisor) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
        gl.vertexAttribDivisor(i, divisor);
      }
      return array;
    });
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { buffer, seed: arrays[0], draw: arrays[1] };
  }

  resetClouds() {
    this.side = 0;
    this.anchor = [0, 0, 0];
  }

  sceneTargets(width, height, scale) {
    const gl = this.gl;
    const stars = target(gl, width, height);
    const gas = target(gl, Math.max(64, Math.round(width * scale)), Math.max(64, Math.round(height * scale)));
    const scene = target(gl, width, height);
    const holeA = target(gl, systemSlots * holeTile, holeTile);
    const holeB = target(gl, systemSlots * holeTile, holeTile);
    const down = [];
    const up = [];
    for (let i = 0; i < 5; i++) {
      const w = Math.max(8, width >> (i + 1));
      const h = Math.max(8, height >> (i + 1));
      down.push(target(gl, w, h));
      if (i < 4) up.push(target(gl, w, h));
    }
    return { width, height, scale, stars, gas, scene, holeA, holeB, down, up };
  }

  releaseTargets(targets) {
    if (!targets) return;
    for (const layer of [targets.stars, targets.gas, targets.scene, targets.holeA, targets.holeB, ...targets.down, ...targets.up]) {
      this.gl.deleteTexture(layer.texture);
      this.gl.deleteFramebuffer(layer.buffer);
    }
  }

  resize(scale, clip) {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(3840 * 2160 / Math.max(1, clientWidth * clientHeight)));
    const width = clip?.width ?? Math.max(8, Math.round(clientWidth * ratio));
    const height = clip?.height ?? Math.max(8, Math.round(clientHeight * ratio));
    const previous = this.targets;
    if (previous?.width === width && previous.height === height && previous.scale === scale) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.releaseTargets(previous);
    this.targets = null;
    this.targets = this.sceneTargets(width, height, scale);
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

  frame(pass, camera, universe, time, settings, profile, width, height, offset, rows, initialize) {
    const gl = this.gl;
    const u = pass.uniform;
    const scale = 16 / profile.side;
    const projection = projectionScale(settings.fov);
    const send = (name, ...values) => gl.uniform4f(u[name] ?? null, ...values);
    send("starStyle",settings.colored??.32,settings.chroma??.76,settings.blue??.38,settings.twinkle??1);
    send("lensStyle",settings.flare??1,settings.spikes??1,settings.meteors??1,settings.wake??1);
    send("gasStyle",settings.scatter??.25,settings.filaments??1,settings.dust??1,settings.cloudTime??time);
    send("cloudCenter", ...initialPosition.map((n) => n / 700), time);
    send("cloudOffset", ...offset, Number(initialize));
    send("camForward", ...camera.forward, 1);
    send("camRight", ...camera.right, width / height);
    send("camUp", ...camera.up, projection);
    if (u.shutterRotation) send("shutterRotation", ...camera.shutterRotation, 0);
    if (u.shutterTravel) send("shutterTravel", ...camera.shutterTravel, 0);
    send("viewport", width, height, 1 / width, 1 / height);
    send("quality", settings.density, settings.stars, Math.max(0.8, height / 1080), 0);
    send("tuning", 3.70 * scale * scale, scale, 700, 1.65);
    gl.uniform4iv(u.counts ?? null, [profile.side ** 3, profile.side, 3, universe.particleSeed]);
    gl.uniform4iv(u.counts2 ?? null, [27, ...profile.stars]);
    if (u.binaryCenters) {
      this.binaryCenters.fill(0);
      const pairs = universe.survey(camera.position, time, "binaryStar");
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
    if (u.frameRows) gl.uniform4fv(u.frameRows, rows);
  }

  prepareClouds(camera, universe, time, settings, profile, width, height) {
    const gl = this.gl;
    const position = camera.position.map((n, i) => n - initialPosition[i]);
    const rows = cloudFrames(position, settings.cloudTime ?? time);
    const advanced = Math.hypot(...position.map((n, i) => n - this.anchor[i])) >= 1400;
    const initialize = this.side !== profile.side;
    if (advanced) this.anchor = position.map((n) => 700 * Math.round(n / 700));
    const offset = this.anchor.map((n, i) => universe.cloudOrigin[i] + remainder(n / 700, 8192));
    if (advanced || initialize) {
      const pass = this.programs.seed;
      gl.useProgram(pass.object);
      this.frame(pass, camera, universe, time, settings, profile, width, height, offset, rows, initialize);
      gl.bindVertexArray(this.cloudBuffers[this.current].seed);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.cloudBuffers[1 - this.current].buffer);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, 27 * profile.side ** 3);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(this.empty);
      this.current = 1 - this.current;
      this.side = profile.side;
    }
    return { offset, rows };
  }

  draw(camera, universe, time, settings, still = false, clip = null) {
    const gl = this.gl;
    const profile = profiles[settings.quality];
    if (!still) this.resize(clip ? 1 : profile.scale, clip);
    if (clip && (gl.drawingBufferWidth !== clip.width || gl.drawingBufferHeight !== clip.height))
      throw Error("4K drawing surface unavailable");
    const targets = this.targets;
    const { width, height } = targets;
    const { offset, rows } = this.prepareClouds(camera, universe, time, settings, profile, width, height);
    const { stars, gas, holeEmission, holeBlur, composite, down, up } = this.programs;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.pass(stars, targets.stars);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    universe.updateRates(time,settings.meteors);
    gl.uniform1fv(stars.uniform.meteorRates, universe.rates);
    this.frame(stars, camera, universe, time, settings, profile, width, height, offset, rows, false);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, profile.stars.reduce((sum, count) => sum + count, 0) + meteorSlots);
    this.pass(gas, targets.gas, [this.atlas]);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    this.frame(gas, camera, universe, time, settings, profile, width, height, offset, rows, false);
    gl.bindVertexArray(this.cloudBuffers[this.current].draw);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 27 * profile.side ** 3);
    gl.disable(gl.BLEND);
    const { holeA, holeB } = targets;
    const count = projectHoles(camera, projectionScale(settings.fov), width / height, time, this.holes, universe);
    if (count) {
      // Only occupied tiles are traced and filtered. The beam moves with the
      // source, independently of pixel alignment on the final framebuffer.
      this.pass(holeEmission, holeA);
      gl.viewport(0, 0, count * holeTile, holeTile);
      gl.uniform4f(holeEmission.uniform.extras, time, .10, 1.60, count);
      gl.uniform4fv(holeEmission.uniform.poles, this.holes.poles);
      gl.uniform4fv(holeEmission.uniform.axes, this.holes.axes);
      gl.uniform4fv(holeEmission.uniform.disks, this.holes.disks);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const step = .36 / 8 / 3;
      for (let i = 0; i < 2; i++) {
        this.pass(holeBlur, i ? holeA : holeB, [i ? holeB : holeA]);
        gl.viewport(0, 0, count * holeTile, holeTile);
        gl.uniform4f(holeBlur.uniform.holeBlur, i ? 0 : step / systemSlots, i ? step : 0, 2.35, count / systemSlots);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    this.pass(composite, targets.scene, [targets.stars, targets.gas, holeA]);
    gl.uniform4f(composite.uniform.extras, time, .10, 1.60 * (settings.absorption ?? 1), count);
    gl.uniform4f(composite.uniform.target, width, height, 1 / width, 1 / height);
    gl.uniform4fv(composite.uniform.shadows, this.holes.shadows);
    gl.uniform4fv(composite.uniform.poles, this.holes.poles);
    gl.uniform4fv(composite.uniform.axes, this.holes.axes);
    gl.uniform4fv(composite.uniform.disks, this.holes.disks);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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

  prepareOpening() {
    const gl = this.gl;
    const field = program(gl, "Big Bang", "#version 300 es\n#define EXPANSION_FIELD\n" + expansion,
      "#version 300 es\n" + expansion);
    const grains = program(gl, "Expansion particles", "#version 300 es\n#define EXPANSION_TRAILS\n" + expansion,
      "#version 300 es\n#define EXPANSION_INK\n" + expansion);
    this.burst = finishProgram(gl, field);
    this.grains = finishProgram(gl, grains);
  }

  drawOpening(progress, quiet = false) {
    const gl = this.gl;
    const { width, height, stars } = this.targets;
    const spacing = Math.max(2, Math.ceil(Math.sqrt(width * height / 380000)));
    this.pass(this.burst, null, [stars]);
    gl.uniform4f(this.burst.uniform.opening, width, height, progress, spacing);
    gl.uniform1i(this.burst.uniform.quietOpening, quiet);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!quiet && progress > 0.097 && progress < 0.78125) {
      this.pass(this.grains, null, [stars]);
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

  present(time, settings, destination = null, scale = 0, inkTime = 0, travel = null, video = null, electron = null, electronFrame = null, portals = [], tiles = [], capture = null) {
    const gl = this.gl;
    const { final } = this.programs;
    const { width, height, scene, up } = this.targets;
    this.pass(final, destination, [scene, up[0]]);
    gl.uniform4f(final.uniform.target, width, height, 1 / width, 1 / height);
    gl.uniform4f(final.uniform.postParams, settings.exposure, settings.bloom, .20*(settings.sharpen??1), .28*(settings.vignette??1));
    gl.uniform4f(final.uniform.grade,settings.grain??1,settings.halation??1,0,0);
    gl.uniform4f(final.uniform.extras, time, 0.10, 1.60, 1);
    // Reuse the 1/16-resolution light field, including when visible bloom is off.
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, up[3].texture);
    gl.uniform1i(final.uniform.MenuLight, 4);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, up[1].texture);
    gl.uniform1i(final.uniform.BloomWide, 3);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.interfaceMask);
    gl.uniform1i(final.uniform.InterfaceMask, 2);
    gl.uniform2f(final.uniform.interfaceFrame, scale, inkTime);
    if (video) {
      gl.uniform4fv(final.uniform.videoBounds, video.bounds);
      gl.uniform2fv(final.uniform.videoRadii, video.radii);
    } else gl.uniform4f(final.uniform.videoBounds, 0, 0, 0, 0);
    if (electron) gl.uniform4f(final.uniform.electronBounds, electron.left * scale, electron.top * scale,
      electron.right * scale, electron.bottom * scale);
    else gl.uniform4fv(final.uniform.electronBounds, zero);
    for (const [index, key] of ["drive", "tone", "state", "style"].entries())
      gl.uniform4fv(final.uniform[["electronDrive", "electronTone", "electronState","electronStyle"][index]], electronFrame?.[key] ?? zero);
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
    const grid=this.videoTiles??=new Float32Array(48);
    grid.fill(0);
    tiles.forEach((rect,i)=>grid.set(rect,i*4));
    gl.uniform4fv(final.uniform.gridRects,grid);
    const fixed=this.fixedViews??=new Float32Array(48);
    fixed.fill(0);
    portals[2]?.fixed?.forEach((rect,i)=>fixed.set(rect,i*4));
    gl.uniform4fv(final.uniform.fixedViews,fixed);
    gl.uniform4fv(final.uniform.pageRows,pages);
    gl.uniform3fv(final.uniform.pageCounts,counts);
    gl.uniform4fv(final.uniform.portalRows, rows);
    gl.uniform4fv(final.uniform.moving, moving);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Capture before adding the local cancel button. Only this small part of
    // the preview needs a second pass. Guide pages settle before recording.
    if (capture) {
      capture.clip.write(this.canvas);
      gl.uniform4f(final.uniform.menuBounds, 0, 0, 0, 0);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.floor(omit.x*scale), Math.floor(height-(omit.y+omit.height)*scale),
        Math.ceil(omit.width*scale)+1, Math.ceil(omit.height*scale)+1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    }
    if (travel) this.drawTravel(travel, scale);
    for (const p of portals) if (p?.progress) this.drawTravel(p, scale);
  }

  drawTravel(menu, scale) {
    const gl = this.gl;
    this.travel ??= finishProgram(gl, program(gl, "Menu travel", travelVertex, travelFragment));
    const { object, uniform } = this.travel;
    gl.useProgram(object);
    gl.uniform1i(uniform.mask, 2);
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
    this.releaseTargets(this.targets);
    this.targets = null;
    try {
      this.targets = this.sceneTargets(width, height, 1);
      this.canvas.width = width;
      this.canvas.height = height;
      this.draw(camera, universe, time, settings, true);
      this.present(time, settings);
      const blob = new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
      return await blob;
    } finally {
      this.releaseTargets(this.targets);
      this.targets = null;
    }
  }
}
