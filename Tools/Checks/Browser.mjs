// Run with Node.js, playwright-core 1.48+ and Chromium. Windows defaults
// to Edge. Set PUV_BROWSER to select a different Chromium executable.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { observatory } from "../Observatory.mjs";
import { checkRadiance } from "./Radiance.mjs";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const executablePath = process.env.PUV_BROWSER;
const browser = await chromium.launch({
  executablePath,
  channel: !executablePath && process.platform === "win32" ? "msedge" : undefined,
  headless: true,
  args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND",
    "--mute-audio", "--deny-permission-prompts", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});

try {
  const context = await browser.newContext({
    offline: true, serviceWorkers: "block", reducedMotion: "reduce",
    viewport: { width: 1120, height: 760 }, deviceScaleFactor: .5,
  });
  const origin = "https://observatory.invalid";
  const errors = [];
  const types = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css",
    ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml" };
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const name = decodeURIComponent(url.pathname.slice(1)) || "index.html";
    if (url.origin !== origin || !observatory.has(name)) {
      errors.push("Unexpected request " + url);
      return route.abort();
    }
    return route.fulfill({ contentType: types[extname(name)], body: observatory.get(name) });
  });
  // No connection is forwarded to a server or another participant.
  let roomSocket;
  const submissions = [];
  await context.routeWebSocket(/.*/, socket => {
    if (socket.url() !== "wss://observatory.invalid/chillzone?guest=1") {
      errors.push("Unexpected socket " + socket.url());
      return socket.close();
    }
    roomSocket = socket;
    socket.onMessage(data => {
      const { type, key, text } = JSON.parse(data);
      if (type === "chat") submissions.push(text);
      if (type === "ping") socket.send(JSON.stringify({ type: "pong" }));
      if (type === "publish") socket.send(JSON.stringify({ type: "published", key }));
    });
    socket.send(JSON.stringify({ type: "welcome", id: "local", alias: "Offline", mark: 0 }));
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route(origin + "/radiance", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto(origin + "/radiance");
  const light = await page.evaluate(checkRadiance);
  assert.ok(light.absorbed > 0 && light.transmitted > light.absorbed, JSON.stringify(light));
  assert.ok(light.cores > 0 && light.wisps > 0, JSON.stringify(light));
  assert.ok(light.stable && light.motion > .001 && light.error < .002, JSON.stringify(light));
  console.log("Cloud cores, extinction, film response and two-sample HDR exposure passed.", light);
  // Use one cached asteroid and supply only synthetic, silent tracks.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "deviceMemory", { value: 2 });
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getUserMedia: async () => {
        window.source = new AudioContext();
        return source.createMediaStreamDestination().stream;
      },
      getDisplayMedia: () => new Promise(resolve => { window.completePicker = resolve; }),
    } });
  });
  await page.goto(origin);
  await page.evaluate(async () => {
    const { Music } = await import("./Music.js");
    Music.prototype.autoplay = () => {};
    const { Room } = await import("./Shared/Realtime.js");
    const open = Room.prototype.open;
    Room.prototype.open = function () {
      window.liveRoom = this;
      return open.call(this);
    };
  });
  await page.waitForSelector("#observatory:not([inert]), #error:not([hidden])", { timeout: 120000 });
  assert.equal(await page.locator("#error").textContent(), "");

  const fieldOfView = page.locator("#fov");
  assert.equal(await fieldOfView.getAttribute("aria-valuetext"), "100%");
  await fieldOfView.press("End");
  assert.equal(await fieldOfView.getAttribute("aria-valuetext"), "120%");
  await fieldOfView.press("Home");
  assert.equal(await fieldOfView.getAttribute("aria-valuetext"), "80%");
  await fieldOfView.evaluate(input => {
    input.value = 50;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await fieldOfView.getAttribute("aria-valuetext"), "100%");

  // Sample the clear top padding of the real quick menu after its moving
  // texture has been composited. This avoids edges, text and other controls.
  await page.evaluate(async () => {
    const { ParticleInterface } = await import("./Interface.js");
    const draw = ParticleInterface.prototype.draw;
    window.coverage = [];
    ParticleInterface.prototype.draw = function (...args) {
      if (!this.quick.root.hidden && coverage.length < 3) {
        args[7] = [.2, .5, .8][coverage.length];
        const canvas = draw.apply(this, args);
        const b = this.quick.root.getBoundingClientRect();
        const x = (b.left + b.width / 2) * canvas.width / this.main.clientWidth;
        const y = (b.top + 4) * canvas.height / this.main.clientHeight;
        coverage.push(canvas.getContext("2d").getImageData(x, y, 1, 1).data[3]);
        if (coverage.length === 3) ParticleInterface.prototype.draw = draw;
        return canvas;
      }
      return draw.apply(this, args);
    };
  });
  await page.mouse.click(450, 200, { button: "right" });
  await page.waitForFunction(() => coverage.length === 3);
  const alpha = await page.evaluate(() => coverage);
  assert.ok(alpha.every((value, i) => Math.abs(value - [51, 128, 204][i]) <= 1), alpha.join(", "));
  await page.keyboard.press("Escape");
  await page.waitForSelector("#quick", { state: "hidden" });
  console.log("Quick menu alpha at 20%, 50% and 80% passed.", alpha);

  // Count actual uploads and scene presentations across a clean flight,
  // the title bar's return on hover and the keyboard shortcut to reopen.
  await page.evaluate(async () => {
    const { Renderer } = await import("./Renderer.js");
    const { uploadInterface, present } = Renderer.prototype;
    const frames = window.framesDrawn = { uploads: 0, hidden: 0, visible: 0 };
    Renderer.prototype.uploadInterface = function (...args) {
      ++frames.uploads;
      return uploadInterface.apply(this, args);
    };
    Renderer.prototype.present = function (...args) {
      if (args[3] === 0) ++frames.hidden;
      else frames.visible = frames.uploads;
      if (this.asteroid?.[2]>0) window.inspector = { renderer: this, args };
      return present.apply(this, args);
    };
  });
  await page.click('[data-action="fullscreen"]');
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.click('[data-action="hide"]');
  await page.mouse.move(550, 350);
  await page.waitForFunction(() => framesDrawn.hidden > 0);
  const before = await page.evaluate(() => framesDrawn);
  await page.waitForFunction(start => framesDrawn.hidden >= start + 4, before.hidden);
  assert.equal(await page.evaluate(() => framesDrawn.uploads), before.uploads);
  await page.mouse.move(550, 12);
  await page.waitForFunction(count => framesDrawn.visible > count, before.uploads);
  await page.waitForSelector("#titlebar");
  await page.keyboard.press("Tab");
  await page.waitForSelector("#generator");
  await page.click('[data-action="fullscreen"]');
  await page.waitForFunction(() => !document.fullscreenElement);
  console.log("Hidden fullscreen flight skipped mask uploads and restored the title bar and panels.");

  await page.click('[data-action="games"]');
  await page.click('[data-asteroid="open"]');
  await page.click('[data-asteroid="next"]');
  await page.waitForFunction(() => document.getElementById("asteroid-index").textContent === "2 / 5");
  await page.waitForFunction(() => window.inspector?.renderer.inspection?.index === 1);
  // The body is stationary under reduced motion. Reuse its exact pose and
  // read only a central patch of opaque rock, inside the backing and rim.
  const lighting = await page.evaluate(() => {
    const { renderer, args } = inspector;
    const { gl, inspection, asteroid } = renderer;
    const x = Math.floor(asteroid[0]*args[3])-6;
    const y = gl.drawingBufferHeight-Math.ceil(asteroid[1]*args[3])-6;
    const pixels = new Uint8Array(12*12*4);
    const cache = inspection.facets;
    const sample = exposure => {
      renderer.present(args[0], { ...args[1], exposure }, ...args.slice(2));
      gl.readPixels(x, y, 12, 12, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels.reduce((sum,c,i) => sum + (i%4 === 3 ? 0 : c), 0)/(12*12*3);
    };
    return { low: sample(-2), high: sample(2), cached: !!cache && cache===inspection.facets, error: gl.getError() };
  });
  assert.ok(lighting.cached && !lighting.error && lighting.high>lighting.low+3, JSON.stringify(lighting));
  await page.click('[data-asteroid="impact"]');
  await page.waitForFunction(() => inspector.renderer.inspection.time>=1);
  const stage = await page.locator("#asteroid-stage").boundingBox();
  const yaw = await page.evaluate(() => inspector.renderer.inspection.viewYaw);
  await page.mouse.move(stage.x+stage.width/2,stage.y+stage.height/2);
  await page.mouse.down();
  await page.mouse.move(stage.x+stage.width*.68,stage.y+stage.height*.58);
  await page.mouse.up();
  await page.waitForFunction(initial => inspector.renderer.inspection.viewYaw !== initial, yaw);
  const debris = await page.evaluate(() => {
    const { inspection, gl } = inspector.renderer;
    return { sites: inspection.models.get(inspection.index).chipCount,
      depth: gl.isRenderbuffer(inspection.fieldDepth), error: gl.getError() };
  });
  assert.ok(debris.depth && !debris.error && debris.sites>0 && debris.sites<5274, JSON.stringify(debris));
  await page.click('[data-asteroid="impact"]');
  await page.waitForFunction(() => inspector.renderer.inspection.time<0);
  console.log("Cached asteroid exposure, impact, orbit and restore passed.", lighting, debris);
  await page.evaluate(async () => {
    const { Camera } = await import("./Universe.js");
    const update = Camera.prototype.update;
    window.inputs = [];
    Camera.prototype.update = function (...args) {
      window.flightProbe = this;
      window.settingsProbe = args[1];
      inputs.push(args.slice(2, 4));
      return update.apply(this, args);
    };
  });
  await page.focus("#observatory");
  for (const [key, forward] of [["ArrowUp", 0], ["ArrowDown", 0], ["w", 1], ["s", -1]]) {
    await page.keyboard.down(key);
    await page.evaluate(() => { inputs.length = 0; });
    await page.waitForFunction(() => inputs.length >= 2);
    assert.deepEqual(await page.evaluate(() => inputs.at(-1)), [forward, 0], key);
    await page.keyboard.up(key);
  }
  await page.click('[data-asteroid="library"]');
  // An active free-flight leg used to stop rendering on the first pass
  // when reduced motion switched on before Games launched.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => !settingsProbe.reducedMotion);
  await page.focus("#observatory");
  await page.keyboard.press("p");
  await page.waitForFunction(() => flightProbe.flightTime >= .1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => settingsProbe.reducedMotion && settingsProbe.paused);
  await page.click('[data-asteroid="launch"]');
  await page.waitForSelector("#game-flight");
  await page.waitForFunction(() => flightProbe.flightTime === 0 || !document.getElementById("error").hidden);
  assert.equal(await page.locator("#error").textContent(), "");
  assert.equal(await page.locator("#observatory").evaluate(el => el.inert), false);
  await page.keyboard.press("p");
  assert.equal(await page.locator("#game-pause").textContent(), "Resume");
  await page.keyboard.press("Escape");
  await page.waitForSelector('[data-asteroid="launch"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector("#generator");
  console.log("Games inspection, launch, pause and exit passed.");

  await page.click('[data-action="chillzone"]');
  await page.waitForFunction(() => window.liveRoom?.id === "local");
  const entry = page.getByLabel("Message everyone", { exact: true });
  const broadcast = async (count, mark, text) => {
    roomSocket.send(JSON.stringify({ type: "chat", mark, alias: mark ? "Other" : "Offline", text }));
    await page.waitForFunction(n => liveRoom.messages.length === n, count);
  };
  await entry.fill("  First  ");
  await entry.press("Enter");
  roomSocket.send(JSON.stringify({ type: "error", message: "Please slow down" }));
  await broadcast(1, 1, "First");
  assert.equal(await entry.inputValue(), "  First  ");
  await entry.press("Enter");
  await broadcast(2, 0, "First");
  assert.equal(await entry.inputValue(), "");
  await entry.fill("Second");
  await entry.press("Enter");
  await entry.fill("Newer draft");
  await broadcast(3, 0, "Second");
  assert.equal(await entry.inputValue(), "Newer draft");
  assert.deepEqual(submissions, ["First", "First", "Second"]);
  console.log("Rejected chat survived, accepted retry cleared and late acceptance preserved newer text.");

  assert.equal(await page.evaluate(() => liveRoom.publish("mic")), true);
  await page.waitForFunction(() => liveRoom.calls.get("mic")?.ready);
  await page.evaluate(() => {
    window.microphone = liveRoom.calls.get("mic").stream.getAudioTracks()[0];
    window.pending = liveRoom.publish("screen");
    window.request = liveRoom.request;
  });
  await page.click('[data-action="guide"]');
  await page.waitForSelector("#tour");
  assert.equal(await page.evaluate(() => liveRoom.active && microphone.readyState === "live" &&
    request?.source === "screen" && !request.cancelled && !!document.getElementById("guide-live-list")), true);

  // Inject the failure into the running render loop while Guide owns the
  // displayed panel. The real room and a late permission grant must close.
  await page.evaluate(async () => {
    const { Renderer } = await import("./Renderer.js");
    Renderer.prototype.present = () => { throw Error("Intentional graphics interruption"); };
  });
  await page.waitForSelector("#error");
  assert.match(await page.locator("#error").textContent(), /Rendering stopped/);
  const result = await page.evaluate(async () => {
    const stream = document.createElement("canvas").captureStream(0);
    const [screen] = stream.getTracks();
    const initial = screen.readyState;
    completePicker(stream);
    await pending;
    await source.close();
    return { inert: document.getElementById("observatory").inert,
      mic: microphone.readyState, initial, screen: screen.readyState,
      cancelled: request.cancelled, active: liveRoom.active, calls: liveRoom.calls.size,
      socket: liveRoom.socket, context: liveRoom.context, pending: liveRoom.request };
  });
  assert.deepEqual(result, { inert: true, mic: "ended", initial: "live", screen: "ended",
    cancelled: true, active: false, calls: 0, socket: null, context: null, pending: null });
  assert.deepEqual(errors, []);
  console.log("Fatal rendering failure stopped the live microphone and late screen grant during Guide.");
} finally {
  await browser.close();
}
