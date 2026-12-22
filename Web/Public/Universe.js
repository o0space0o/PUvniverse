export const initialPosition = [40, 26, -210];
// side^3 is the gas site count per 700-unit cell; gasSize keeps the sprite
// radius matched to the 16-cell sampling of earlier builds. Keep in sync with
// QualityProfile in Source/Settings.h.
export const profiles = [
  { name: "High", side: 10, gasPerCell: 1000, gasSize: 16 / 12, stars: [66000, 29000, 7500], scale: 0.60 },
  { name: "Ultra", side: 12, gasPerCell: 1728, gasSize: 1.0, stars: [148000, 64000, 16000], scale: 0.75 },
  { name: "Astronomical", side: 14, gasPerCell: 2744, gasSize: 0.8, stars: [330000, 140000, 34000], scale: 1.00 },
];
// Each preset is built from real nebular colour families: H-alpha and [S II]
// crimson gas (cool body, warm filaments), [O III] / H-beta teal-blue cavities
// and rims (pale), and blue dust reflection (accent). Keep in sync with
// kPalettes in Source/Universe.cpp.
const colors = [
  [0.460, 0.055, 0.075, 0.055, 0.520, 0.500, 1.000, 0.200, 0.210, 0.170, 0.360, 0.950],
  [0.025, 0.270, 0.200, 0.360, 0.950, 0.760, 0.860, 0.280, 0.170, 0.100, 0.440, 0.860],
  [0.420, 0.055, 0.045, 1.000, 0.480, 0.260, 1.000, 0.170, 0.090, 0.680, 0.110, 0.300],
  [0.018, 0.070, 0.500, 0.240, 0.550, 1.000, 0.120, 0.310, 0.880, 0.380, 0.420, 0.950],
  [0.022, 0.220, 0.480, 0.660, 0.900, 1.000, 0.210, 0.460, 0.820, 0.050, 0.550, 0.660],
  [0.280, 0.050, 0.360, 0.720, 0.550, 1.000, 0.930, 0.160, 0.420, 0.360, 0.260, 0.950],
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
  if (custom && !options.vary) return [...base, 0];
  const [x, y, z] = sectorAt(position);
  const sectorKey = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ regionSeed) >>> 0;
  const index = biome([x, y, z], selected, regionSeed);
  const regional = selected === 3 || custom;
  const sample = salt => (randomInt(sectorKey, salt) & 65535) / 65535;
  let result = base ?? colors[index].slice();
  let range = 0.14;
  if (regional) {
    const partner = (index + 1 + randomInt(sectorKey, 59) % 5) % 6;
    const mix = (options.variation??1)*(0.12 + 0.30 * sample(60));
    result = result.map((value, i) => value + (colors[partner][i] - value) * mix);
    range = 0.30;
  }
  range *= options.variation ?? 1;
  const bias = [0, 1, 2, 3].map(k => 1 - range + 2 * range * sample(61 + k));
  const normalize = 4 / bias.reduce((sum, value) => sum + value, 0);
  const energy = regional ? 0.92 + 0.16 * sample(65) : 0.95 + 0.10 * sample(65);
  for (let channel = 0; channel < 4; channel++) {
    const scale = bias[channel] * normalize * energy;
    for (let i = 0; i < 3; i++) result[channel * 3 + i] *= scale;
  }
  // The last component eases with the regional colors. Custom tints stay literal.
  result.push(selected === 3 ? 0.50 + 0.08 * (options.variation ?? 1) : 0);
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

export function projectHoles(camera, projection, aspect, time, field, universe, pixelHeight) {
  const { position, forward, right, up } = camera;
  let count = 0;
  for (const { key, offset, distance } of universe.survey(position, time, "blackHole")) {
    if (count === systemSlots) break;
    const divisor = distance + dot(offset, forward);
    if (divisor <= .00001 * distance) continue;
    const pick = salt => (randomInt(key, salt) & 65535) / 65535;
    const phase = tau * pick(18);
    const size = 27 + 58 * pick(14);
    // Apparent shadow radius as a fraction of the viewport height. A soft
    // limit at 2.2% keeps close holes from warping most of the view.
    const apparent = .25 * projection * size / distance;
    const limit = .022 * Math.min(aspect, 1);
    const radius = limit * apparent / Math.hypot(apparent, limit);
    const focal = .5 * projection / divisor;
    const sx = dot(offset, right) * focal / aspect, sy = dot(offset, up) * focal;

    // Include the complete lens footprint as it crosses the frame edge.
    const margin = Math.max(10 * radius, 5 * pixelHeight);
    if ((Math.abs(sx) - .5) * aspect >= margin || Math.abs(sy) - .5 >= margin) continue;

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
    if (nearest && nearest.distance <= (hole ? 11500 : 9200)) return nearest;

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
    return locate(center, reach(hole), key, time, hole);
  }

  update(position, selected, dt) {
    const target = sectorPalette(position, selected, this.regionSeed, this.options);
    if (dt === 0) {
      // Preserve the exact frame of a paused regional blend until a color
      // or variation edit changes that blend's destination.
      if (target.every((value, i) => value === this.paletteTarget[i])) return false;
      this.applyPalette(target);
      return true;
    }
    this.paletteTarget = target;
    const blend = 1 - Math.exp(-1.6 * dt);
    let difference = 0;
    for (let i = 0; i < 12; i++) {
      const index = i + (i / 3 | 0);
      this.palette[index] += (target[i] - this.palette[index]) * blend;
      difference = Math.max(difference, Math.abs(target[i] - this.palette[index]));
    }
    // The first three spare channels hold star tile keys on the star pass.
    this.palette[15] += (target[12] - this.palette[15]) * blend;
    return Math.max(difference, Math.abs(target[12] - this.palette[15])) > 0.002;
  }

  reset(position, selected) {
    this.applyPalette(sectorPalette(position, selected, this.regionSeed, this.options));
  }

  applyPalette(target) {
    this.paletteTarget = target;
    for (let i = 0; i < 12; i++) this.palette[i + (i / 3 | 0)] = target[i];
    this.palette[15] = target[12];
  }
}

const clampPitch = (pitch) => Math.max(-1.57079, Math.min(1.57079, pitch));
const remaining = x => (1-x)*(1-x)*(1+2*x);

function bearing([x, , z], previous) {
  if (Math.hypot(x, z) < 1e-6) return previous;
  const delta = Math.atan2(x, z) - previous;
  return previous + Math.atan2(Math.sin(delta), Math.cos(delta));
}

export class Camera {
  constructor() { this.reset(); }

  reset() {
    this.turn = null;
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

  pointAt({key, offset}, kind) {
    const [x, y, z] = offset;
    const yaw = bearing(offset, this.yaw), pitch = Math.atan2(y, Math.hypot(x, z));
    const angle = Math.hypot(yaw - this.yaw, pitch - this.pitch);
    this.turn = {key, kind, yaw, pitch, duration: 0.60 + 0.52 * angle, elapsed: 0};
  }

  steer(dt, universe, time) {
    // Match Camera::Steer. Follow the selected orbit only during the turn.
    // The target may cross the yaw seam or cease to be the nearest system.
    const t = this.turn;
    if (t.elapsed < t.duration) {
      const target = universe.survey(this.position, time, t.kind).find(s => s.key === t.key);
      if (target) {
        const [x, y, z] = target.offset;
        t.yaw = bearing(target.offset, t.yaw);
        t.pitch = Math.atan2(y, Math.hypot(x, z));
      }
    }
    const prior = t.elapsed / t.duration;
    t.elapsed = Math.min(t.duration, t.elapsed + dt);
    const weight = t.elapsed >= t.duration ? 1 :
      1 - remaining(t.elapsed / t.duration) / Math.max(remaining(prior), 1e-12);
    const dx = t.yaw - this.yaw, dy = t.pitch - this.pitch;
    const limit = 3 * dt / Math.max(Math.hypot(dx, dy), 1e-6);
    const step = Math.min(Math.max(0, weight), limit);
    this.yaw += dx * step;
    this.pitch += dy * step;
    if (step >= 1) this.turn = null;
  }

  look(x, y) {
    if (x || y) this.turn = null;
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

  update(dt, settings, forward, strafe, lift, boost, universe, time) {
    if (settings.autoFlight && !settings.paused) {
      const t = this.flightTime + .5 * dt;
      this.flightTime += dt;
      if (!this.turn) {
        this.yaw += (0.037 * Math.sin(t * 0.11) + 0.018 * Math.sin(t * 0.37 + 1.4)) * dt;
        this.pitch = clampPitch(this.pitch + 0.021 * Math.sin(t * 0.083 + 0.6) * dt);
        this.updateBasis();
      }
      forward += 1;
      strafe *= 0.5;
      lift *= 0.5;
    }
    const exposure = Math.min(dt, 1 / 120);
    const travel = settings.paused ? [0, 0, 0] : this.move(dt, exposure, settings, forward, strafe, lift, boost);
    if (this.turn) {
      this.steer(dt, universe, time);
      this.updateBasis();
    }
    const fraction = exposure / Math.max(dt, 0.0001);
    const turn = (this.yaw - this.previousYaw) * fraction;
    this.shutterRotation = [(this.previousPitch - this.pitch) * fraction, this.up[1] * turn, this.forward[1] * turn];
    this.previousYaw = this.yaw;
    this.previousPitch = this.pitch;
    this.shutterTravel = [dot(this.right, travel), dot(this.up, travel), dot(this.forward, travel)];
  }

  move(dt, exposure, settings, forward, strafe, lift, boost) {
    const rawLength = Math.hypot(forward, strafe, lift);
    // Reverse cancels auto thrust, requesting a stop. Only manual flight can coast.
    const thrusting = settings.autoFlight || rawLength > 1e-4;
    const inputLength = Math.max(1, rawLength);
    const speed = settings.speed * (settings.autoFlight ? 1.3 : 1) * (boost ? settings.boostGain : 1) / inputLength;
    // Inertial flight: thrust accelerates toward the requested velocity, while
    // releasing the controls conserves momentum. Opposite thrust brakes.
    const rate = 4.5;
    const response = -Math.expm1(-dt * rate);
    const shutter = Math.expm1(exposure * rate) / rate;
    const travel = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      if (!thrusting) {
        this.position[axis] += this.velocity[axis] * dt;
        travel[axis] = this.velocity[axis] * exposure;
        continue;
      }
      const desired = (this.forward[axis] * forward + this.right[axis] * strafe + (axis === 1 ? lift : 0)) * speed;
      const change = (desired - this.velocity[axis]) * response;
      this.position[axis] += desired * dt - change / rate;
      this.velocity[axis] += change;
      travel[axis] = desired * exposure + (this.velocity[axis] - desired) * shutter;
    }
    return travel;
  }
}
