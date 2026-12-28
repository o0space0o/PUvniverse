import assert from "node:assert/strict";
import { Camera, Universe } from "../../Shared/Observatory/Universe.js";
import { Passage } from "../../Shared/Observatory/Passage.js";

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const camera = new Camera();
const settings = { autoFlight: true, speed: 10, milkyWay: 1, coreLight: 1 };
const universe = new Universe(3, settings, [0x21c505b2, 0xa68777c4]);
const start = camera.forward;
function fly(seconds, hz = 60) {
  for (let frame = 0; frame < seconds * hz; ++frame)
    camera.update(1 / hz, settings, 0, 0, 0, false, universe, frame / hz);
}

fly(5);
assert.ok(Math.abs(Math.hypot(...camera.velocity) - 13) < 1e-6);
assert.deepEqual(camera.forward, start);
fly(32);
assert.ok(dot(camera.forward, start) < -.95);
const rear = camera.forward;
fly(37);
assert.ok(Math.abs(dot(camera.forward, rear)) < .65 && dot(camera.forward, start) < .65);
const second = camera.forward;
fly(37);
assert.ok(dot(camera.forward, second) < .65);
const third = camera.forward;
for (const hz of [15, 30, 144]) {
  camera.reset();
  fly(111, hz);
  assert.ok(dot(camera.forward, third) > .999999999);
}

// Preserve the first rear reveal but break up repeated reversals.
const separation = [];
for (let seed = 0; seed < 4096; ++seed) {
  camera.reset();
  camera.cruise(37, seed);
  assert.ok(dot(camera.forward, start) < -.95);
  camera.cruise(37, seed);
  separation.push(Math.acos(dot(camera.forward, start))*180/Math.PI);
  assert.ok(camera.arc.hold >= 8.5 && camera.arc.hold <= 13.5);
  assert.ok(1.5*Math.hypot(camera.arc.pitch, camera.arc.yaw)/camera.arc.duration < .19);
}
separation.sort((a,b) => a-b);
assert.ok(separation[0] > 40 && separation[2048] > 75);
console.log("Heading separation after 74 s over 4,096 seeds (minimum, median)",
  separation[0].toFixed(2), separation[2048].toFixed(2));

camera.reset();
fly(20);
camera.look(310, 16);
const manual = camera.forward;
fly(8);
assert.deepEqual(camera.forward, manual);
settings.paused = true;
const position = [...camera.position];
fly(37);
assert.deepEqual(camera.position, position);
assert.deepEqual(camera.forward, manual);
settings.paused = false;
settings.autoFlight = false;
fly(37);
assert.deepEqual(camera.forward, manual);
settings.autoFlight = true;
settings.reducedMotion = true;
fly(37);
assert.deepEqual(camera.forward, manual);

camera.reset();
settings.reducedMotion = false;
for (let frame = 0; frame < 600; ++frame)
  camera.update(1 / 30, settings, 0, 0, 0, false, universe, frame / 30, { paused: false });
assert.deepEqual(camera.forward, start);
assert.ok(Math.hypot(...camera.velocity) > 12);
camera.pointAt({ key: -1, offset: [0, 0, -1] }, "binary");
fly(13);
assert.ok(camera.forward[2] < -.99999);
camera.reset();
fly(37);
assert.ok(dot(camera.forward, rear) > .999999999);

// Enter Games midway through an automatic turn, including after a change
// to the OS motion preference. The pass must never invoke free flight.
camera.reset();
fly(20);
const aim = camera.forward;
settings.paused = settings.reducedMotion = true;
fly(1);
const pass = new Passage();
const rock = pass.update(1/60, camera, 80, 1120, 760);
assert.ok([rock.x, rock.y, rock.radius, ...rock.velocity].every(Number.isFinite));
assert.deepEqual(camera.meanVelocity(24), [0,0,0]);
settings.paused = false;
const play = { paused: false, pass };
const gameFrame = () => camera.update(1/60, settings, 0, 0, 0, false, universe, 0, play);
gameFrame();
assert.equal(camera.flightTime, 0);
assert.equal(camera.bank, null);
const origin = [...camera.position], drift = camera.meanVelocity(24);
for (let i=0; i<24*60; ++i) gameFrame();
assert.deepEqual(camera.forward, aim);
assert.ok(drift.every((v,i) => Math.abs(camera.position[i]-origin[i]-24*v) < 1e-8));
console.log("Passed speed, turns, frame rates, steering, pause, manual flight, reduced motion, targeting and reset.");
