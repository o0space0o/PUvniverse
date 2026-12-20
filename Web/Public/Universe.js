export const initialPosition = [40, 26, -210];
export const profiles = [
  { name: "High", side: 12, stars: [66000, 29000, 7500], scale: 0.60 },
  { name: "Ultra", side: 16, stars: [148000, 64000, 16000], scale: 0.75 },
  { name: "Astronomical", side: 20, stars: [330000, 140000, 34000], scale: 1.00 },
];
const colors = [
  [0.055, 0.235, 1, 0.50, 0.78, 1, 1, 0.37, 0.09, 1, 0.17, 0.38],
  [0.030, 0.400, 0.340, 0.56, 1, 0.78, 1, 0.70, 0.24, 0.28, 0.95, 0.54],
  [0.240, 0.110, 0.860, 1, 0.60, 0.54, 1, 0.29, 0.06, 1, 0.12, 0.29],
];

function randomInt(index, salt) {
  let value = (Math.imul(index, 0x9e3779b9) + Math.imul(salt, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) & 0x7fffffff;
}

function sectorAt(position) {
  return position.map((coordinate) => Math.floor(coordinate / 4096));
}

function biome([x, y, z], selected, regionSeed) {
  return selected === 3 ? randomInt(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ regionSeed, 7) % 3 : selected;
}

// The fixed survey basis is independent of the camera heading. Jitter plus
// travel is <= .215 cell per axis, so eight corners cover the .77-cell survey.
export const holeSlots = 8;
const east = [0.935896824, 0, -0.352274233];
const north = [-0.076876673, 0.975897449, -0.204240411];
const along = [0.343783526, 0.218229623, 0.913339323];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function projectHoles(camera, projection, aspect, time, field, regionSeed) {
  const cell = 3200, tau = 6.2831853;
  const { position, forward, right, up } = camera;
  const relative = position.map((n, i) => n - initialPosition[i]);
  const px = dot(relative, east) / cell, py = dot(relative, north) / cell, pz = dot(relative, along) / cell - .54;
  const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
  let count = 0;
  for (let corner = 0; corner < holeSlots; ++corner) {
    const x = cx + (corner & 1), y = cy + ((corner >> 1) & 1), z = cz + (corner >> 2);
    const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ regionSeed;
    const home = x === 0 && y === 0 && z === 0;
    const pick = salt => (randomInt(key, salt) & 65535) / 65535;
    const jitter = salt => (home ? .046 : .19) * (pick(salt) - .5);
    let ax = x - px + jitter(11), ay = y - py + jitter(12), az = z - pz + jitter(13);
    if (ax * ax + ay * ay + az * az > .89 * .89) continue;

    const phase = tau * pick(18);
    const roll = (home ? 2.4 : tau) * (pick(19) - .5);
    const span = .070 + .050 * pick(20);
    const travel = time * (.067 + .068 * pick(21)) + (home ? 1.12 + .9 * pick(22) : tau * pick(22));
    const slope = (pick(23) < .5 ? -1 : 1) * (.46 + .5 * pick(24));
    const a = -span * Math.sin(travel), b = span * Math.cos(travel);
    ax += a * Math.cos(roll) - b * slope * Math.sin(roll);
    ay += a * Math.sin(roll) + b * slope * Math.cos(roll);
    az += b * Math.sqrt(1 - slope * slope);
    const offset = east.map((v, i) => cell * (v * ax + north[i] * ay + along[i] * az));
    const distance = Math.hypot(...offset), depth = dot(offset, forward);
    if (depth <= .001 || distance >= .77 * cell) continue;

    const size = home ? 39 + 31 * pick(14) : 18 + 55 * pick(14);
    const apparent = .5 * projection * size / distance;
    const limit = .0083 * Math.min(aspect, 1);
    const radius = limit * apparent / Math.hypot(apparent, limit);
    const focal = .5 * projection / depth;
    const sx = dot(offset, right) * focal / aspect, sy = dot(offset, up) * focal;
    if (Math.abs(sx) > .5 + 5.2 * radius / aspect || Math.abs(sy) > .5 + 5.2 * radius) continue;

    // Parallel transport keeps a stable material longitude when viewed pole-on.
    const precession = time * (.038 + .059 * pick(17)) + phase;
    const azimuth = tau * pick(15) + .32 * Math.cos(precession);
    const tilt = Math.acos(2 * pick(16) - 1) + .18 * Math.sin(precession);
    const pole = [Math.sin(tilt) * Math.cos(azimuth), Math.sin(tilt) * Math.sin(azimuth), Math.cos(tilt)];
    const axis = [-Math.sin(azimuth), Math.cos(azimuth), 0];
    const view = offset.map(n => n / distance);
    const transport = view.map((n, i) => (n + forward[i]) / (1 + dot(forward, view)));
    const local = v => [dot(v, right) - dot(v, transport) * dot(right, view),
      dot(v, up) - dot(v, transport) * dot(up, view), -dot(v, view)];
    const visibility = Math.min(1, (.77 * cell - distance) / (.21 * cell));
    field.shadows.set([sx + .5, sy + .5, radius, visibility * visibility * (3 - 2 * visibility)], count * 4);
    field.poles.set([...local(pole), time * (58 / size)], count * 4);
    field.axes.set([...local(axis), phase], count * 4);
    field.disks.set([pick(25), .55 + .85 * pick(26), .80 + .70 * pick(27), pick(28)], count * 4);
    ++count;
  }
  return count;
}

export class Universe {
  constructor(palette = 3) {
    // Sample once per page load, independent of clock precision and frame rate.
    const [particles, regions] = crypto.getRandomValues(new Uint32Array(2));
    this.particleSeed = particles & 0x7fffffff;
    this.regionSeed = regions;
    this.cloudOrigin = [(regions & 1023) / 16 - 32, ((regions >>> 10) & 2047) / 32 - 32, (regions >>> 21) / 32 - 32];
    this.weights = [1, 0, 0];
    this.palette = new Float32Array(16);
    this.reset(initialPosition, palette);
  }

  update(position, selected, dt) {
    const index = biome(sectorAt(position), selected, this.regionSeed);
    const blend = 1 - Math.exp(-1.6 * dt);
    for (let i = 0; i < 3; i++) this.weights[i] += (Number(i === index) - this.weights[i]) * blend;
    for (let i = 0; i < 12; i++) {
      this.palette[i + (i / 3 | 0)] = colors[0][i] * this.weights[0] + colors[1][i] * this.weights[1] + colors[2][i] * this.weights[2];
    }
    return this.weights[index] < 0.999;
  }

  reset(position, selected) {
    const index = biome(sectorAt(position), selected, this.regionSeed);
    this.weights = [0, 0, 0];
    this.weights[index] = 1;
    this.update(position, selected, 0);
  }
}

const clampPitch = (pitch) => Math.max(-1.515, Math.min(1.515, pitch));

export class Camera {
  constructor() { this.reset(); }

  reset() {
    this.position = [...initialPosition];
    this.flightTime = 0;
    this.velocity = [0, 0, 0];
    this.yaw = 0.04;
    this.pitch = 0.02;
    this.previousYaw = this.yaw;
    this.previousPitch = this.pitch;
    this.shutterRotation = [0, 0, 0];
    this.shutterTravel = [0, 0, 0];
    this.updateBasis();
  }

  look(x, y) {
    this.yaw += x * 0.0021;
    this.pitch = clampPitch(this.pitch - y * 0.0021);
    this.updateBasis();
  }

  updateBasis() {
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const sp = Math.sin(this.pitch), cp = Math.cos(this.pitch);
    this.forward = [sy * cp, sp, cy * cp];
    this.right = [cy, 0, -sy];
    this.up = [-sy * sp, cp, -cy * sp];
  }

  update(dt, settings, forward, strafe, lift, boost) {
    if (settings.autoFlight && !settings.paused) {
      const t = this.flightTime + .5 * dt;
      this.flightTime += dt;
      this.yaw += (0.037 * Math.sin(t * 0.11) + 0.018 * Math.sin(t * 0.37 + 1.4)) * dt;
      this.pitch = clampPitch(this.pitch + 0.021 * Math.sin(t * 0.083 + 0.6) * dt);
      this.updateBasis();
      forward += 1;
      strafe *= 0.5;
      lift *= 0.5;
    }
    const exposure = Math.min(dt, 1 / 120);
    const fraction = exposure / Math.max(dt, 0.0001);
    const turn = (this.yaw - this.previousYaw) * fraction;
    this.shutterRotation = [(this.previousPitch - this.pitch) * fraction, this.up[1] * turn, this.forward[1] * turn];
    this.previousYaw = this.yaw;
    this.previousPitch = this.pitch;
    this.shutterTravel = [0, 0, 0];
    if (settings.paused) return;

    const inputLength = Math.max(1, Math.hypot(forward, strafe, lift));
    const speed = settings.speed * (settings.autoFlight ? 1.3 : 1) * (boost ? 3.6 : 1) / inputLength;
    const response = -Math.expm1(-dt * 7.5);
    const shutter = Math.expm1(exposure * 7.5) / 7.5;
    const travel = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      const desired = (this.forward[axis] * forward + this.right[axis] * strafe + (axis === 1 ? lift : 0)) * speed;
      const change = (desired - this.velocity[axis]) * response;
      this.position[axis] += desired * dt - change / 7.5;
      this.velocity[axis] += change;
      travel[axis] = desired * exposure + (this.velocity[axis] - desired) * shutter;
    }
    for (const [index, axis] of [this.right, this.up, this.forward].entries()) {
      this.shutterTravel[index] = dot(axis, travel);
    }
  }
}
