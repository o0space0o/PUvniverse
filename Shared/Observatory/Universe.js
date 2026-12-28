export const initialPosition = [40, 26, -210];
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

// Match Universe::BasePalette. Region tint is sampled at the material site.
function basePalette(selected, regionSeed, options) {
  const custom=selected===7;
  const base=custom ? options.colors.flatMap(c=>[c>>16,(c>>8)&255,c&255].map(n=>n/255)) : null;
  if (custom && !options.vary) return [...base, 0];
  const index = selected === 3 ? randomInt(regionSeed, 7) % 6 : selected - Number(selected > 3);
  const regional = selected === 3 || custom;
  const sample = salt => (randomInt(regionSeed, salt) & 65535) / 65535;
  let result = base ?? colors[index].slice();
  let range = 0.14;
  if (regional) {
    const partner = (index + 1 + randomInt(regionSeed, 59) % 5) % 6;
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
  const material = center.slice();
  if (hole) {
    const pick = salt => sample(key, salt);
    const roll = tau * pick(19);
    const span = 308 + 220 * pick(20);
    const travel = time * (.067 + .068 * pick(21)) + tau * pick(22);
    const slope = (pick(23) < .5 ? -1 : 1) * (.46 + .5 * pick(24));
    const a = -span * Math.sin(travel), b = span * Math.cos(travel);
    const orbit = [a * Math.cos(roll) - b * slope * Math.sin(roll),
      a * Math.sin(roll) + b * slope * Math.cos(roll), b * Math.sqrt(1 - slope * slope)];
    for (let i = 0; i < 3; ++i) {
      offset[i] += orbit[i];
      material[i] += orbit[i];
    }
  }
  const length = Math.hypot(...offset);
  const distance = Math.hypot(length, hole ? 616 : 1092);
  const direction = length > 1e-6 ? offset.map(x => x * distance / length) : [0, 0, distance];
  return { key, offset: direction, distance, material };
}

export function diskOrientation(key, time) {
  const phase = tau * sample(key, 18);
  const precession = time * (.038 + .059 * sample(key, 17)) + phase;
  const azimuth = tau * sample(key, 15) + .32 * Math.cos(precession);
  const tilt = Math.acos(2 * sample(key, 16) - 1) + .18 * Math.sin(precession);
  const pole = [Math.sin(tilt) * Math.cos(azimuth), Math.sin(tilt) * Math.sin(azimuth), Math.cos(tilt)];
  const axis = [-Math.sin(azimuth), Math.cos(azimuth), 0];
  return { pole, axis, phase, size: 27 + 58 * sample(key, 14), temperature: sample(key, 25) };
}

export function projectHoles(camera, projection, aspect, time, field, systems, pixelHeight) {
  const { forward, right, up } = camera;
  let count = 0;
  for (const system of systems) {
    const { key, offset, distance } = system;
    if (count === systemSlots) break;
    const divisor = distance + dot(offset, forward);
    if (divisor <= .00001 * distance) continue;
    const pick = salt => (randomInt(key, salt) & 65535) / 65535;
    const { pole, axis, phase, size, temperature } = diskOrientation(key, time);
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
    const view = offset.map(n => n / distance);
    const transport = view.map((n, i) => (n + forward[i]) * (distance / divisor));
    const local = v => [dot(v, right) - dot(v, transport) * dot(right, view),
      dot(v, up) - dot(v, transport) * dot(up, view), -dot(v, view)];
    field.shadows.set([sx + .5, sy + .5, radius, distance], count * 4);
    field.poles.set([...local(pole), time * (58 / size)], count * 4);
    field.axes.set([...local(axis), phase], count * 4);
    field.disks.set([temperature, .55 + .85 * pick(26), .80 + .70 * pick(27), pick(28)], count * 4);
    system.tile = count;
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
    // Keep launch conditions with the environment, including video snapshots.
    this.rates = new Float32Array(24);
    this.meteorOrigins = new Float64Array(24 * 3);
    this.meteorLenses = new Float32Array(24);
    this.meteorViews = new Float32Array(24 * 4);
    this.meteorAxes = new Float32Array(24 * 4);
    this.cloudOrigin = [(regions & 1023) / 16 - 32, ((regions >>> 10) & 2047) / 32 - 32, (regions >>> 21) / 32 - 32];
    this.palette = new Float32Array(16);
    this.reset(initialPosition, palette);
  }

  updateMeteors(time, rate, fov, match, camera, aspect) {
    const now = Math.floor(Math.fround(Math.fround(time) * 10));
    if (now === this.lastRate) return;
    // Match MeteorHistory::Advance. Store the camera at birth so turning or
    // resizing cannot pull a live meteor into a different flight path.
    const angle = Math.max(80, Math.min(120, fov));
    const ratio = Math.sin(angle * Math.PI / 720) / Math.sin(80 * Math.PI / 720);
    const volume = ratio * ratio;
    const lens = Math.tan(angle * Math.PI / 720);
    const bins = this.rates.length;
    const count = this.lastRate < 0 || now < this.lastRate ? bins : Math.min(bins, now - this.lastRate);
    for (let age = 0; age < count; ++age) {
      const bin = (now + bins - age) % bins;
      this.meteorOrigins.set(camera.position, bin * 3);
      this.meteorViews.set(camera.forward, bin * 4);
      this.meteorViews[bin * 4 + 3] = aspect;
      this.meteorAxes.set(camera.right, bin * 4);
      this.meteorAxes[bin * 4 + 3] = match;
      this.meteorLenses[bin] = lens;
      this.rates[bin] = rate * volume;
    }
    this.lastRate = now;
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
    const target = basePalette(selected, this.regionSeed, this.options);
    if (dt === 0) {
      // Preserve the exact frame of a paused palette blend until a color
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
    this.lastRate = -1;
    this.applyPalette(basePalette(selected, this.regionSeed, this.options));
  }

  applyPalette(target) {
    this.paletteTarget = target;
    for (let i = 0; i < 12; i++) this.palette[i + (i / 3 | 0)] = target[i];
    this.palette[15] = target[12];
  }
}

const remaining = x => (1-x)*(1-x)*(1+2*x);
function direction(v) {
  const length = Math.hypot(...v);
  return length > 1e-6 ? v.map(n => n / length) : [0, 0, 1];
}

// Keep the orientation as plain data for video snapshots.
function compose([x,y,z,w], [a,b,c,d]) {
  return [w*a + x*d + y*c - z*b, w*b - x*c + y*d + z*a,
          w*c + x*b - y*a + z*d, w*d - x*a - y*b - z*c];
}

const thrustResponse = 4.5;

// Match the bulge direction in DistanceLight without reading back the sky.
function galacticCenter(seed) {
  let key = Math.imul(0x5926b4d7, 0x9e3779b9) ^ Math.imul(seed, 0x27d4eb2d);
  key ^= key >>> 16;
  const axis = salt => {
    let h = key + salt;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 8) / 16777216 - .5;
  };
  const yaw = .88 * axis(0x9e3779b9), pitch = .32 * axis(0x85ebca6b);
  return [Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), Math.cos(yaw)*Math.cos(pitch)];
}

export class Camera {
  constructor() { this.reset(); }

  reset() {
    this.turn = null;
    this.bank = null;
    this.position = [...initialPosition];
    this.flightTime = 0;
    this.leg = 0;
    this.history = [];
    this.arc = null;
    this.velocity = [0, 0, 0];
    this.thrust = [0, 0, 0];
    this.stationary = false;
    this.orientation = [0, 0, 0, 1];
    this.rotate(0, 0.04);
    this.rotate(-0.02, 0);
    this.previous = this.orientation;
    this.shutterRotation = [0, 0, 0];
    this.shutterTravel = [0, 0, 0];
  }

  pointAt({key, offset}, kind) {
    this.flightTime = 0;
    const target = direction(offset);
    const angle = Math.atan2(Math.hypot(dot(target, this.right), dot(target, this.up)), dot(target, this.forward));
    // Match Camera::PointAt. A quarter turn takes 5.7 seconds.
    this.turn = {key, kind, target, duration: 1.30 + 2.80 * angle, elapsed: 0};
  }

  steer(dt, universe, time) {
    // Match Camera::Steer. Follow the selected orbit only during the turn.
    // The target may cross a pole or cease to be the nearest system.
    const t = this.turn;
    // Briefly correct for rate-limited motion near a pole, then release.
    if (t.elapsed < t.duration + 4) {
      const target = universe.survey(this.position, time, t.kind).find(s => s.key === t.key);
      if (target) t.target = direction(target.offset);
    }
    const prior = t.elapsed / t.duration;
    t.elapsed += dt;
    const weight = t.elapsed >= t.duration ? 1 :
      1 - remaining(t.elapsed / t.duration) / Math.max(remaining(prior), 1e-12);
    const x = dot(t.target, this.right), y = dot(t.target, this.up), z = dot(t.target, this.forward);
    const radial = Math.hypot(x, y), angle = Math.atan2(radial, z);
    const step = Math.min(0.55 * dt, angle * Math.max(0, Math.min(1, weight)));
    if (radial > 1e-6) this.rotate(-y * step / radial, x * step / radial);
    else if (z < 0) this.rotate(0, step);
    if (t.elapsed >= t.duration && angle <= step + 1e-6) this.turn = null;
  }

  look(x, y) {
    if (x || y) {
      this.turn = null;
      this.flightTime = 0;
    }
    this.rotate(y * 0.0021, x * 0.0021);
  }

  rotate(x, y) {
    // Rotate about the screen axes together so diagonal drags also follow
    // a continuous arc and horizontal motion works directly above a pole.
    const angle = Math.hypot(x, y);
    if (!angle) return;
    const s = Math.sin(angle * 0.5) / angle;
    const q = compose(this.orientation, [x*s, y*s, 0, Math.cos(angle * 0.5)]);
    const n = 1 / Math.hypot(...q);
    this.orientation = q.map(value => value * n);
    this.axes(this.orientation);
  }

  axes([i,j,k,w]) {
    this.right = [1-2*(j*j+k*k), 2*(i*j+w*k), 2*(i*k-w*j)];
    this.up = [2*(i*j-w*k), 1-2*(i*i+k*k), 2*(j*k+w*i)];
    this.forward = [2*(i*k+w*j), 2*(j*k-w*i), 1-2*(i*i+j*j)];
  }

  // Roll the optical frame only. Flight, steering and input keep their
  // original quaternion even after many passes and repeated impacts.
  gameView(dt, play) {
    if (play === null) {
      this.bank = null; // Reduced motion.
      return this.orientation;
    }
    const bank = this.bank ??= {angle:0, speed:0};
    let target = 0;
    if (play?.pass?.pass?.visible) {
      const pose = play.pose;
      const x = 2*pose[0]/pose[14]-1, y = 2*pose[1]/pose[15]-1;
      const rim = Math.min(1, Math.max(0, (Math.max(Math.abs(x),Math.abs(y))-.7)*2));
      target = .047*(x+.48*y)*remaining(rim);
    }

    // Exact critically damped response over this frame. Ease back to the
    // unbanked view when the player returns to the inspector.
    const rate = play ? 3.4 : 5.8;
    const decay = Math.exp(-rate*dt);
    const offset = bank.angle-target, slope = bank.speed + rate*offset;
    bank.angle = target + (offset + slope*dt)*decay;
    bank.speed = (bank.speed - rate*slope*dt)*decay;
    if (!play && Math.abs(bank.angle)+Math.abs(bank.speed)<1e-5) this.bank = null;
    if (!this.bank || !bank.angle) return this.orientation;
    const half = bank.angle*.5;
    const view = compose(this.orientation,[0,0,Math.sin(half),Math.cos(half)]);
    this.axes(view);
    return view;
  }

  // Match Camera::PlanTurn. Preserve the first rear view, then choose a
  // new direction once per leg with the core framed a little off center.
  planTurn(seed, galaxy) {
    const pick = salt => randomInt(seed + this.leg, salt) / 2147483648;
    if (!this.history.length || dot(this.history[0], this.forward) < .98) {
      this.history.unshift(this.forward);
      if (this.history.length > 4) this.history.pop();
    }
    const center = galaxy ? galacticCenter(seed) : [0,0,0];
    let best = -2;
    for (let i=0; i<(this.leg ? 10 : 1); ++i) {
      const salt = 87 + 3*i;
      const tilt = (pick(salt)-.5) * (this.leg ? 2.1 : 1.16);
      const angle = !this.leg ? 2.84 + .60*pick(88) :
        (this.leg === 1 ? 1.45 + .65*pick(salt+1) : 1.28 + 1.60*pick(salt+1));
      const x = Math.sin(tilt), y = Math.cos(tilt) * (pick(salt+2)<.5 ? -1 : 1);
      const end = this.forward.map((v,k) => v*Math.cos(angle) +
        (this.right[k]*y - this.up[k]*x)*Math.sin(angle));
      let closest = this.history.length < 4 ? 0 : -1;
      for (const old of this.history) closest = Math.max(closest, dot(end,old));
      const score = -closest + .28*Math.max(0, 1-7*Math.abs(dot(center,end)-.927));
      if (score <= best) continue;
      best = score;
      this.arc = { hold: this.leg ? 8.5 + 5*pick(118) : 9,
        duration: this.leg ? Math.max(19, angle*8.6) + 4*pick(119) : 28,
        pitch: angle*x, yaw: angle*y };
    }
  }

  // Match Camera::Cruise. Use the difference of the eased arc endpoints
  // so a movie, a slow CPU and a fast display take the same turn.
  cruise(dt, seed, galaxy = true) {
    const arc = t => {
      const u = Math.max(0, Math.min(1, (t - this.arc.hold) / this.arc.duration));
      return u*u*(3 - 2*u);
    };
    while (dt > 0) {
      if (this.flightTime === 0) this.planTurn(seed, galaxy);
      const length = this.arc.hold + this.arc.duration;
      const step = Math.min(dt, length - this.flightTime);
      const swept = arc(this.flightTime + step) - arc(this.flightTime);
      if (swept > 0) this.rotate(swept*this.arc.pitch, swept*this.arc.yaw);
      this.flightTime += step;
      dt -= step;
      if (this.flightTime >= length) { this.flightTime = 0; ++this.leg; }
    }
  }

  update(dt, settings, forward, strafe, lift, boost, universe, time, play) {
    if (play?.paused) return;
    if (this.bank) this.axes(this.orientation);
    this.stationary = settings.paused;
    if (play) this.flightTime = 0;
    if (settings.autoFlight && !settings.paused) {
      if (!play && !this.turn && !settings.reducedMotion)
        this.cruise(dt, universe.particleSeed, settings.milkyWay > 0 && settings.coreLight > 0);
      forward += 1;
      strafe *= 0.5;
      lift *= 0.5;
    }
    const exposure = Math.min(dt, 1 / 120);
    const travel = settings.paused ? [0, 0, 0] : this.move(dt, exposure, settings, forward, strafe, lift, boost);
    if (this.turn) this.steer(dt, universe, time);
    const fraction = exposure / Math.max(dt, 0.0001);
    const view = play || this.bank ? this.gameView(dt,settings.reducedMotion ? null : play) : this.orientation;
    const [i,j,k,w] = this.previous;
    const [x,y,z,d] = compose([-i,-j,-k,w], view);
    this.previous = view;
    const sine = Math.hypot(x,y,z);
    const scale = sine < 1e-12 ? 0 : 2 * fraction * Math.atan2(sine, Math.abs(d)) / (d < 0 ? -sine : sine);
    this.shutterRotation = [x*scale, y*scale, z*scale];
    this.shutterTravel = [dot(this.right, travel), dot(this.up, travel), dot(this.forward, travel)];
  }

  // Integrate the same exponential thrust response over an asteroid pass.
  meanVelocity(duration) {
    if (this.stationary) return [0, 0, 0];
    const t = duration * thrustResponse;
    const residual = -Math.expm1(-t) / t;
    return this.thrust.map((v, i) => v + (this.velocity[i] - v) * residual);
  }

  move(dt, exposure, settings, forward, strafe, lift, boost) {
    const rawLength = Math.hypot(forward, strafe, lift);
    // Reverse cancels auto thrust, requesting a stop. Only manual flight can coast.
    const thrusting = settings.autoFlight || rawLength > 1e-4;
    const inputLength = Math.max(1, rawLength);
    const speed = settings.speed * (settings.autoFlight ? 1.3 : 1) * (boost ? settings.boostGain : 1) / inputLength;
    // Inertial flight: thrust accelerates toward the requested velocity, while
    // releasing the controls conserves momentum. Opposite thrust brakes.
    const rate = thrustResponse;
    const response = -Math.expm1(-dt * rate);
    const shutter = Math.expm1(exposure * rate) / rate;
    const travel = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      if (!thrusting) {
        this.thrust[axis] = this.velocity[axis];
        this.position[axis] += this.velocity[axis] * dt;
        travel[axis] = this.velocity[axis] * exposure;
        continue;
      }
      const desired = (this.forward[axis] * forward + this.right[axis] * strafe + this.up[axis] * lift) * speed;
      this.thrust[axis] = desired;
      const change = (desired - this.velocity[axis]) * response;
      this.position[axis] += desired * dt - change / rate;
      this.velocity[axis] += change;
      travel[axis] = desired * exposure + (this.velocity[axis] - desired) * shutter;
    }
    return travel;
  }
}
