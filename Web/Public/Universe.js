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
  [.016,.085,.73, .30,.71,1, .19,.43,1, .54,.22,.92],
  [.027,.44,.83, .83,1,1, .39,.66,.96, .06,.96,.94],
  [.13,.06,.75, .79,.66,1, .86,.25,.54, .60,.18,1],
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
  return selected === 3 ? randomInt(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ regionSeed, 7) % 6 : selected - Number(selected > 3);
}

// Each 4,096-unit sector has its own colour signature. Adaptive sectors mix
// the biome palette with a hashed partner palette and weight the four channel
// families unevenly, so every sector reveals a distinct mood. Keep in sync
// with Universe::SectorPalette in Source/Universe.cpp.
function sectorPalette(position, selected, regionSeed, options) {
  const custom=selected===7;
  const base=custom ? options.colors.flatMap(c=>[c>>16,(c>>8)&255,c&255].map(n=>n/255)) : null;
  if (custom && !options.vary) return base;
  const [x, y, z] = sectorAt(position);
  const sectorKey = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ regionSeed) >>> 0;
  const index = biome([x, y, z], selected, regionSeed);
  const adaptive = selected === 3 || custom;
  const sample = salt => (randomInt(sectorKey, salt) & 65535) / 65535;
  let result = base ?? colors[index].slice();
  let range = 0.14;
  if (adaptive) {
    const partner = (index + 1 + randomInt(sectorKey, 59) % 5) % 6;
    const mix = (options.variation??1)*(0.12 + 0.30 * sample(60));
    result = result.map((value, i) => value + (colors[partner][i] - value) * mix);
    range = 0.30;
  }
  range *= options.variation ?? 1;
  const bias = [0, 1, 2, 3].map(k => 1 - range + 2 * range * sample(61 + k));
  const normalize = 4 / bias.reduce((sum, value) => sum + value, 0);
  const energy = adaptive ? 0.92 + 0.16 * sample(65) : 0.95 + 0.10 * sample(65);
  for (let channel = 0; channel < 4; channel++) {
    const scale = bias[channel] * normalize * energy;
    for (let i = 0; i < 3; i++) result[channel * 3 + i] *= scale;
  }
  return result;
}

// GPU capacity for both sets of surrounding sites and player discoveries.
export const systemSlots = 32;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tau = 6.2831853;
const spacing = hole => hole ? 6900 : 8050;
const reach = hole => .77 * spacing(hole);
const sample = (key, salt) => (randomInt(key, salt) & 65535) / 65535;

// Map the fixed center into the far field before adding the orbit, so an
// orbit cannot move its own system across a streaming boundary.
function locate(center, reach, key, time, hole) {
  const r2 = dot(center, center) / (reach * reach);
  if (r2 >= 1) return;
  const offset = center.map(x => x / (1 - r2 * r2 * r2));
  if (hole) {
    const pick = salt => sample(key, salt);
    const roll = tau * pick(19);
    const span = 308 + 220 * pick(20);
    const travel = time * (.067 + .068 * pick(21)) + tau * pick(22);
    const slope = (pick(23) < .5 ? -1 : 1) * (.46 + .5 * pick(24));
    const a = -span * Math.sin(travel), b = span * Math.cos(travel);
    offset[0] += a * Math.cos(roll) - b * slope * Math.sin(roll);
    offset[1] += a * Math.sin(roll) + b * slope * Math.cos(roll);
    offset[2] += b * Math.sqrt(1 - slope * slope);
  }
  const length = Math.hypot(...offset);
  const distance = Math.hypot(length, hole ? 616 : 1092);
  const direction = length > 1e-6 ? offset.map(x => x * distance / length) : [0, 0, distance];
  return { key, offset: direction, distance };
}

export function projectHoles(camera, projection, aspect, time, field, universe) {
  const { position, forward, right, up } = camera;
  let count = 0;
  for (const { key, offset, distance } of universe.survey(position, time, "blackHole")) {
    if (count === systemSlots) break;
    const divisor = distance + dot(offset, forward);
    if (divisor <= .00001 * distance) continue;
    const pick = salt => (randomInt(key, salt) & 65535) / 65535;
    const phase = tau * pick(18);
    const size = 27 + 58 * pick(14);
    const apparent = .25 * projection * size / distance;
    const limit = .0083 * Math.min(aspect, 1);
    const radius = limit * apparent / Math.hypot(apparent, limit);
    const focal = .5 * projection / divisor;
    const sx = dot(offset, right) * focal / aspect, sy = dot(offset, up) * focal;
    if (Math.abs(sx) > .5 + 5.2 * radius / aspect || Math.abs(sy) > .5 + 5.2 * radius) continue;

    // Parallel transport keeps a stable material longitude when viewed pole-on.
    const precession = time * (.038 + .059 * pick(17)) + phase;
    const azimuth = tau * pick(15) + .32 * Math.cos(precession);
    const tilt = Math.acos(2 * pick(16) - 1) + .18 * Math.sin(precession);
    const pole = [Math.sin(tilt) * Math.cos(azimuth), Math.sin(tilt) * Math.sin(azimuth), Math.cos(tilt)];
    const axis = [-Math.sin(azimuth), Math.cos(azimuth), 0];
    const view = offset.map(n => n / distance);
    const transport = view.map((n, i) => (n + forward[i]) * (distance / divisor));
    const local = v => [dot(v, right) - dot(v, transport) * dot(right, view),
      dot(v, up) - dot(v, transport) * dot(up, view), -dot(v, view)];
    field.shadows.set([sx + .5, sy + .5, radius, 0], count * 4);
    field.poles.set([...local(pole), time * (58 / size)], count * 4);
    field.axes.set([...local(axis), phase], count * 4);
    field.disks.set([pick(25), .55 + .85 * pick(26), .80 + .70 * pick(27), pick(28)], count * 4);
    ++count;
  }
  return count;
}

export class Universe {
  constructor(palette = 3, options = {}, seeds) {
    // Sample once per page load, independent of clock precision and frame rate.
    this.options=options;
    this.abundance = [options.pairs??1,options.holes??1];
    const [particles, regions] = seeds ?? crypto.getRandomValues(new Uint32Array(2));
    this.particleSeed = particles & 0x7fffffff;
    this.regionSeed = regions;
    this.discoveries = [];
    // A meteor lives for at most 2.2 simulation seconds. Remember the
    // requested rate at launch so existing trails can finish naturally.
    this.rates=new Float32Array(24);
    this.rates.fill(options.meteors??1);
    this.lastRate=-1;
    this.cloudOrigin = [(regions & 1023) / 16 - 32, ((regions >>> 10) & 2047) / 32 - 32, (regions >>> 21) / 32 - 32];
    this.palette = new Float32Array(16);
    this.reset(initialPosition, palette);
  }

  updateRates(time,rate) {
    const current=Math.floor(time*10);
    if(current<this.lastRate) this.rates.fill(rate);
    for(let n=Math.max(current-23,this.lastRate+1);n<=current;n++)
      this.rates[n%24]=rate;
    this.lastRate=current;
  }

  survey(position, time, kind) {
    const hole = kind === "blackHole";
    const cell = spacing(hole);
    const base = hole ? this.regionSeed : randomInt(this.regionSeed, 41);
    const systems = [];
    const add = (center, key) => {
      const system = locate(center, reach(hole), key, time, hole);
      if (system) systems.push(system);
    };
    const sites = (seed, density) => {
      density *= this.abundance[Number(hole)];
      const [px, py, pz] = position.map((n, axis) => n / cell + (randomInt(seed, 3 + axis) & 65535) / 65536);
      const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
      // Jitter stays within .18 cell, so no other site can enter the .77-cell sphere.
      for (let corner = 0; corner < 8; ++corner) {
        const x = cx + (corner & 1), y = cy + ((corner >> 1) & 1), z = cz + (corner >> 2);
        const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ seed;
        if (sample(key, 10) >= density) continue;
        const jitter = salt => .36 * (sample(key, salt) - .5);
        add([(x - px + jitter(11)) * cell, (y - py + jitter(12)) * cell, (z - pz + jitter(13)) * cell], key);
      }
    };
    const abundance = sample(this.regionSeed, 42);
    sites(base, .22 + .50 * abundance + (hole ? 0 : .25));
    // Rich skies have an independent second set of sites, offset in all axes.
    if (abundance > .72) sites(randomInt(base, 43), (abundance - .72) * 2.5);
    for (const entry of this.discoveries) {
      if (entry.kind === kind) add(entry.center.map((x, i) => x - position[i]), entry.key);
    }
    return systems.sort((a, b) => a.distance - b.distance);
  }

  findTarget(camera, time, kind) {
    const { position, forward, right, up } = camera;
    const hole = kind === "blackHole";
    const [nearest] = this.survey(position, time, kind);
    if (nearest && nearest.distance <= (hole ? 11500 : 9200)) return nearest.offset;

    // Create a persistent world anchor behind the current camera. The entire
    // orbit fits into this rear cone, even before the camera turns.
    const seed = hole ? this.regionSeed : randomInt(this.regionSeed, 41);
    const key = randomInt(seed, 100 + this.discoveries.length);
    const azimuth = tau * sample(key, 30);
    const rear = .88 + .10 * sample(key, 31);
    const distance = (hole ? 1950 : 2400) + 1150 * sample(key, 32);
    const center = forward.map((n, i) => {
      const lateral = right[i] * Math.cos(azimuth) + up[i] * Math.sin(azimuth);
      return (lateral * Math.sqrt(1 - rear * rear) - n * rear) * distance;
    });
    this.discoveries.push({ center: center.map((x, i) => x + position[i]), key, kind });
    return locate(center, reach(hole), key, time, hole).offset;
  }

  update(position, selected, dt) {
    const target = sectorPalette(position, selected, this.regionSeed, this.options);
    const blend = 1 - Math.exp(-1.6 * dt);
    let difference = 0;
    for (let i = 0; i < 12; i++) {
      const index = i + (i / 3 | 0);
      this.palette[index] += (target[i] - this.palette[index]) * blend;
      difference = Math.max(difference, Math.abs(target[i] - this.palette[index]));
    }
    return difference > 0.002;
  }

  reset(position, selected) {
    const target = sectorPalette(position, selected, this.regionSeed, this.options);
    for (let i = 0; i < 12; i++) this.palette[i + (i / 3 | 0)] = target[i];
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

  pointAt([x, y, z]) {
    const local = [this.right, this.up, this.forward].map(axis => dot(this.velocity, axis));
    this.previousYaw = this.yaw = Math.atan2(x, z);
    this.previousPitch = this.pitch = Math.atan2(y, Math.hypot(x, z));
    this.shutterRotation.fill(0);
    this.shutterTravel.fill(0);
    this.updateBasis();
    this.velocity = this.forward.map((n, i) => this.right[i] * local[0] + this.up[i] * local[1] + n * local[2]);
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
    const speed = settings.speed * (settings.autoFlight ? 1.3 : 1) * (boost ? settings.boostGain : 1) / inputLength;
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
