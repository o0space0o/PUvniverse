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
const adjectives = ["Silent", "Amber", "Velvet", "Cobalt", "Luminous", "Hollow", "Drifting", "Gilded",
  "Quiet", "Fractured", "Distant", "Radiant", "Pale", "Hidden", "Wandering", "Scarlet"];
const nouns = ["expanse", "veil", "cradle", "drift", "hollow", "reach", "bloom", "abyss",
  "garden", "current", "crown", "tide", "arc", "shoal", "refuge", "field"];
const kinds = ["Stellar nursery", "Verdant veil", "Ember reach"];

function randomInt(index, salt) {
  let value = (Math.imul(index, 0x9e3779b9) + Math.imul(salt, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) & 0x7fffffff;
}

export function sectorAt(position) {
  return position.map((coordinate) => Math.floor(coordinate / 4096));
}

function biome([x, y, z], selected) {
  return selected === 3 ? randomInt(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791), 7) % 3 : selected;
}

export function regionAt(position, selected) {
  const sector = sectorAt(position);
  const [x, y, z] = sector;
  const name = randomInt(Math.imul(x, 92837111) ^ Math.imul(y, 689287499) ^ Math.imul(z, 283923481), 19);
  return {
    name: `${adjectives[(name & 65535) % 16]} ${nouns[(name >>> 16) % 16]}`,
    description: `${kinds[biome(sector, selected)]} · Sector ${sector.join(" · ")}`,
  };
}

export class Universe {
  constructor() {
    this.weights = [1, 0, 0];
    this.palette = new Float32Array(16);
    this.update(initialPosition, 0, 0);
  }

  update(position, selected, dt) {
    const index = biome(sectorAt(position), selected);
    const blend = 1 - Math.exp(-1.6 * dt);
    for (let i = 0; i < 3; i++) this.weights[i] += (Number(i === index) - this.weights[i]) * blend;
    for (let i = 0; i < 12; i++) {
      this.palette[i + (i / 3 | 0)] = colors[0][i] * this.weights[0] + colors[1][i] * this.weights[1] + colors[2][i] * this.weights[2];
    }
    return this.weights[index] < 0.999;
  }

  reset(position, selected) {
    const index = biome(sectorAt(position), selected);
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

  update(dt, time, settings, forward, strafe, lift, boost) {
    if (settings.autoFlight && !settings.paused) {
      this.yaw += (0.055 * Math.sin(time * 0.11) + 0.018 * Math.sin(time * 0.37 + 1.4)) * dt;
      this.pitch = clampPitch(this.pitch + 0.028 * Math.sin(time * 0.083 + 0.6) * dt);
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
    const response = 1 - Math.exp(-dt * 7.5);
    for (let axis = 0; axis < 3; axis++) {
      const desired = (this.forward[axis] * forward + this.right[axis] * strafe + (axis === 1 ? lift : 0)) * speed;
      this.velocity[axis] += (desired - this.velocity[axis]) * response;
      this.position[axis] += this.velocity[axis] * dt;
    }
    for (const [index, axis] of [this.right, this.up, this.forward].entries()) {
      this.shutterTravel[index] = exposure * (axis[0] * this.velocity[0] + axis[1] * this.velocity[1] + axis[2] * this.velocity[2]);
    }
  }
}
