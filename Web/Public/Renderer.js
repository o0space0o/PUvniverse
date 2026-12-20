import * as shader from "./Scene%20shaders.js";
import { initialPosition, profiles } from "./Universe.js";

const periods = [8200, 4600, 2800];
const meteorSlots = 48;
const slopes = [[-0.48, 0.29], [0.51, 0.18], [0.30, -0.42], [-0.27, -0.25], [0.14, 0.32], [-0.04, 0.04], [0.02, -0.08]];
const zero = new Float32Array(4);
const contrastWidth = 48;
const contrastHeight = 32;
const remainder = (value, period) => value - period * Math.round(value / period);

function compile(gl, kind, source, name) {
  const stage = gl.createShader(kind);
  gl.shaderSource(stage, source);
  gl.compileShader(stage);
  if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw Error(`${name}\n${gl.getShaderInfoLog(stage)}`);
  return stage;
}

function program(gl, name, vertex, fragment, feedback) {
  const object = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, vertex, `${name} vertex`);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment, `${name} fragment`);
  gl.attachShader(object, vs);
  gl.attachShader(object, fs);
  if (feedback) gl.transformFeedbackVaryings(object, feedback, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(object);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(object, gl.LINK_STATUS)) throw Error(`${name}\n${gl.getProgramInfoLog(object)}`);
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
    const wind = (2.30 - 0.27 * layer) * time / radius;
    const [sx, sy] = slopes[layer];
    const pitch = (dy + sy * dz) * roll - 0.32 * wind;
    const yaw = -(dx + sx * dz) * roll + wind;
    const bank = (dx * sy - dy * sx) * roll * 0.25;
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
    this.programs = {
      stars: program(gl, "Stars", shader.starVertex, shader.starFragment),
      gas: program(gl, "Gas", shader.gasVertex, shader.gasFragment),
      seed: program(gl, "Cloud seed", shader.seedVertex,
        "#version 300 es\nprecision highp float; out vec4 color; void main() { color = vec4(0); }",
        ["geometry", "weights", "light"]),
      atlas: program(gl, "Cloud atlas", shader.fullscreenVertex, shader.atlasFragment),
      composite: program(gl, "Scene composite", shader.fullscreenVertex, shader.compositeFragment),
      down: program(gl, "Bloom downsample", shader.fullscreenVertex, shader.downFragment),
      up: program(gl, "Bloom upsample", shader.fullscreenVertex, shader.upFragment),
      final: program(gl, "Scene grading", shader.fullscreenVertex, shader.finalFragment),
    };
    this.empty = gl.createVertexArray();
    this.atlas = target(gl, 512, 512, false);
    this.contrastTarget = target(gl, contrastWidth, contrastHeight, false);
    this.contrast = new Uint8Array(contrastWidth * contrastHeight * 4);
    this.contrastBuffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.contrastBuffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.contrast.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.sampleAt = 0;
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
    const down = [];
    const up = [];
    for (let i = 0; i < 5; i++) {
      const w = Math.max(8, width >> (i + 1));
      const h = Math.max(8, height >> (i + 1));
      down.push(target(gl, w, h));
      if (i < 4) up.push(target(gl, w, h));
    }
    return { width, height, scale, stars, gas, scene, down, up };
  }

  releaseTargets(targets) {
    if (!targets) return;
    for (const layer of [targets.stars, targets.gas, targets.scene, ...targets.down, ...targets.up]) {
      this.gl.deleteTexture(layer.texture);
      this.gl.deleteFramebuffer(layer.buffer);
    }
  }

  resize(scale) {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(3840 * 2160 / Math.max(1, clientWidth * clientHeight)));
    const width = Math.max(8, Math.round(clientWidth * ratio));
    const height = Math.max(8, Math.round(clientHeight * ratio));
    const previous = this.targets;
    if (previous?.width === width && previous.height === height && previous.scale === scale) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.releaseTargets(previous);
    this.targets = this.sceneTargets(width, height, scale);
  }

  pass(pass, destination, inputs = []) {
    const gl = this.gl;
    gl.useProgram(pass.object);
    gl.bindVertexArray(this.empty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, destination?.buffer ?? null);
    gl.viewport(0, 0, destination?.width ?? gl.drawingBufferWidth, destination?.height ?? gl.drawingBufferHeight);
    for (let i = 0; i < 2; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i]?.texture ?? null);
    }
    gl.uniform1i(pass.uniform.SourceA ?? null, 0);
    gl.uniform1i(pass.uniform.SourceB ?? null, 1);
    gl.uniform1i(pass.uniform.SpriteAtlas ?? null, 0);
  }

  frame(pass, camera, universe, time, settings, profile, width, height, offset, rows, initialize) {
    const gl = this.gl;
    const u = pass.uniform;
    const scale = 16 / profile.side;
    const projection = 1 / Math.tan(settings.fov * Math.PI / 360);
    const send = (name, ...values) => gl.uniform4f(u[name] ?? null, ...values);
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
    gl.uniform4iv(u.counts ?? null, [profile.side ** 3, profile.side, 3, 1337]);
    gl.uniform4iv(u.counts2 ?? null, [27, ...profile.stars]);
    if (u.starOffset) gl.uniform4fv(u.starOffset, periods.flatMap((period) => [...camera.position.map((n) => remainder(n, period)), period]));
    if (u.palette) gl.uniform4fv(u.palette, universe.palette);
    if (u.frameRows) gl.uniform4fv(u.frameRows, rows);
  }

  prepareClouds(camera, universe, time, settings, profile, width, height) {
    const gl = this.gl;
    const position = camera.position.map((n, i) => n - initialPosition[i]);
    const rows = cloudFrames(position, time);
    const advanced = Math.hypot(...position.map((n, i) => n - this.anchor[i])) >= 1400;
    const initialize = this.side !== profile.side;
    if (advanced) this.anchor = position.map((n) => 700 * Math.round(n / 700));
    const offset = this.anchor.map((n) => remainder(n / 700, 8192));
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

  draw(camera, universe, time, settings, still = false) {
    const gl = this.gl;
    const profile = profiles[settings.quality];
    if (!still) this.resize(profile.scale);
    const targets = this.targets;
    const { width, height } = targets;
    const { offset, rows } = this.prepareClouds(camera, universe, time, settings, profile, width, height);
    const { stars, gas, composite, down, up, final } = this.programs;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.pass(stars, targets.stars);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    this.frame(stars, camera, universe, time, settings, profile, width, height, offset, rows, false);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, profile.stars.reduce((sum, count) => sum + count, 0) + meteorSlots);
    this.pass(gas, targets.gas, [this.atlas]);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    this.frame(gas, camera, universe, time, settings, profile, width, height, offset, rows, false);
    gl.bindVertexArray(this.cloudBuffers[this.current].draw);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 27 * profile.side ** 3);
    gl.disable(gl.BLEND);
    this.pass(composite, targets.scene, [targets.stars, targets.gas]);
    gl.uniform4f(composite.uniform.extras, time, 0.10, 1.60, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (let i = 0; i < 5; i++) {
      const source = i === 0 ? targets.scene : targets.down[i - 1];
      this.pass(down, targets.down[i], [source]);
      gl.uniform4f(down.uniform.bloomParams, 1 / source.width, 1 / source.height, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (let i = 3; i >= 0; i--) {
      const source = i === 3 ? targets.down[4] : targets.up[i + 1];
      this.pass(up, targets.up[i], [targets.down[i], source]);
      gl.uniform4f(up.uniform.bloomParams, 0, 0, 1 / source.width, 1 / source.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const grade = (destination) => {
      this.pass(final, destination, [targets.scene, targets.up[0]]);
      gl.uniform4f(final.uniform.target, width, height, 1 / width, 1 / height);
      gl.uniform4f(final.uniform.postParams, settings.exposure, settings.bloom, 0.20, 0.28);
      gl.uniform4f(final.uniform.extras, time, 0.10, 1.60, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    grade(null);
    if (!still) this.sampleContrast(grade);
  }

  collectContrast() {
    const gl = this.gl;
    if (!this.sampleFence) return;
    const result = gl.clientWaitSync(this.sampleFence, 0, 0);
    if (result === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(this.sampleFence);
    this.sampleFence = null;
    if (result === gl.WAIT_FAILED) return;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.contrastBuffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.contrast);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  sampleContrast(grade) {
    const gl = this.gl;
    const now = performance.now();
    this.collectContrast();
    if (this.sampleFence) return;
    if (now < this.sampleAt) return;
    this.sampleAt = now + 240;
    grade(this.contrastTarget);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.contrastBuffer);
    gl.readPixels(0, 0, contrastWidth, contrastHeight, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.sampleFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.flush();
  }

  luminance(x, y) {
    const px = Math.min(contrastWidth - 1, Math.max(0, Math.floor(x * contrastWidth / this.canvas.clientWidth)));
    const py = Math.min(contrastHeight - 1, Math.max(0, Math.floor((1 - y / this.canvas.clientHeight) * contrastHeight)));
    const index = 4 * (py * contrastWidth + px);
    return (0.2126 * this.contrast[index] + 0.7152 * this.contrast[index + 1] + 0.0722 * this.contrast[index + 2]) / 255;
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
      const blob = new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
      return await blob;
    } finally {
      this.releaseTargets(this.targets);
      this.targets = null;
    }
  }
}
