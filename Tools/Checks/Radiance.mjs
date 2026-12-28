// Executed in the offline Edge test page with the production WebGL modules.
export async function checkRadiance() {
  const { Renderer } = await import("./Renderer.js");
  const { Camera, Universe } = await import("./Universe.js");
  const { default: controls } = await import("./Shared/Controls.js");
  const settings = { ...Object.fromEntries(controls.map(row => [row[1], row[5]])),
    density: 1, stars: 1, quality: 3, cloudTime: 0, speed: 10, palette: 3, fov: 80, autoFlight: true, paused: false };
  const camera = new Camera();
  const sky = new Universe(3, settings, [0x21c505b2, 0xa68777c4]);
  const canvas = document.createElement("canvas");
  const width = canvas.width = 448, height = canvas.height = 288;
  const renderer = new Renderer(canvas), gl = renderer.gl;
  renderer.targets = renderer.sceneTargets(width, height, 1);
  const read = target => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer);
    const data = new Float32Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, data);
    if (gl.getError() || gl.isContextLost() || !data.every(Number.isFinite)) throw Error("Invalid HDR frame");
    return data;
  };
  try {
    // Isolate the stellar draw from changes in background radiance.
    const draw = gl.drawArraysInstanced.bind(gl);
    let hide = false;
    gl.drawArraysInstanced = (...args) => {
      if (hide && args[3] > 70000 && gl.getParameter(gl.CURRENT_PROGRAM) === renderer.programs.stars.object) return;
      draw(...args);
    };
    const frame = (farDust, hidden, overrides) => {
      hide = hidden;
      renderer.draw(camera, sky, 0, { ...settings, farDust, ...overrides }, true);
      return read(renderer.targets.stars);
    };
    const a = frame(0, true), b = frame(0, false), c = frame(1, true), d = frame(1, false);
    let transmitted = 0, absorbed = 0;
    for (let k = 1; k < a.length; k += 4) {
      const clear = b[k] - a[k];
      if (clear < .1) continue;
      const ratio = (d[k] - c[k]) / clear;
      if (ratio < .94) ++absorbed;
      if (Math.abs(ratio - 1) < .02) ++transmitted;
    }

    // Expose the same HDR frame on both sides of a 24 fps grain boundary.
    // Disable bloom to test the separate halation source in isolation.
    const print = (time, grain, halation = 0) => {
      renderer.present(time, { ...settings, bloom: 0, grain, halation });
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError() || gl.isContextLost()) throw Error("Invalid film frame");
      return pixels;
    };
    const plain = print(0, 0), grain = print(0, 2);
    const still = print(.042, 0);
    if (!plain.every((v, i) => v === still[i])) throw Error("Dither changed with grain off");
    const held = print(.041, 2), next = print(.042, 2), warm = print(0, 0, 2);
    let moving = 0, red = 0, blue = 0;
    for (let i = 0; i < plain.length; i += 4) {
      if (grain[i] !== held[i]) throw Error("Grain changed within one film frame");
      if (Math.abs(grain[i] - next[i]) > 1) ++moving;
      red += warm[i] - plain[i];
      blue += warm[i+2] - plain[i+2];
    }
    if (moving < width * height * .02 || red <= Math.max(0, blue)) throw Error("Missing grain or warm halation");

    // With both distant sources and the stellar draw absent, a cold core
    // must shield its own gas while the adjacent thin filaments stay lit.
    const open = frame(0, true, { milkyWay: 0, absorption: .1 });
    const local = frame(0, true, { milkyWay: 0, absorption: 1 });
    const gas = read(renderer.targets.gas);
    let cores = 0, wisps = 0;
    for (let i = 1; i < local.length; i += 4) {
      if (open[i] < .01) continue;
      if (gas[i+2] > 1.8 && local[i] < .22 * open[i]) ++cores;
      if (gas[i+2] < .1 && local[i] > .85 * open[i]) ++wisps;
    }
    hide = false;

    // Compare the integrated exposure with its two independently rendered
    // samples during the fastest part of a turn, before bloom or grading.
    for (let tick = 1; tick <= 23 * 60; ++tick) camera.update(1/60, settings, 0, 0, 0, false, sky, tick/60);
    settings.cloudTime = 23;
    const sample = dt => {
      const pose = Object.assign(new Camera(), structuredClone(camera));
      pose.update(dt, settings, 0, 0, 0, false, sky, 23 + dt);
      pose.shutterRotation = pose.shutterTravel = [0, 0, 0];
      renderer.draw(pose, sky, 23 + dt, { ...settings, cloudTime: 23 + dt }, true);
      return read(renderer.targets.scene);
    };
    const first = sample(1/240), second = sample(3/240);
    const before = JSON.stringify(camera);
    renderer.movieFrame(camera, sky, 23, settings);
    const sum = read(renderer.targets.scene);
    let light = 0, difference = 0, motion = 0;
    for (let i = 0; i < sum.length; ++i) {
      if (i % 4 === 3) continue;
      light += sum[i];
      motion += Math.abs(first[i] - second[i]);
      difference += Math.abs(sum[i] - .5 * (first[i] + second[i]));
    }
    return { absorbed, transmitted, cores, wisps, motion: motion/light, error: difference/light,
      stable: before === JSON.stringify(camera) && settings.cloudTime === 23 };
  } finally {
    renderer.dispose();
  }
}
