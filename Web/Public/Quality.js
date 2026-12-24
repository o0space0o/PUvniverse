// Keep the portable settings values. Renderer levels and controls run
// from lightest to heaviest, starting with the former automatic slot.
export const mediumQuality = 3;
export const qualityOrder = [mediumQuality, 0, 1, 2];
export const tiers = [
  { name: "Medium", gasPerCell: 512, gasSize: 1.55, stars: [48000, 20000, 6000], scale: 0.45 },
  { name: "High", gasPerCell: 1000, gasSize: 16 / 12, stars: [66000, 29000, 7500], scale: 0.60 },
  { name: "Ultra", gasPerCell: 1728, gasSize: 1, stars: [148000, 64000, 16000], scale: 0.75 },
  { name: "Astronomical", gasPerCell: 2744, gasSize: 0.8, stars: [330000, 140000, 34000], scale: 1 },
];
export const qualityNames = tiers.map(profile => profile.name);

// The inspector and game share a smaller range of render targets.
// Keep their indices separate from the portable environment settings.
export const asteroidTiers = [
  { name: "Low", size: 384 },
  { name: "Medium", size: 640 },
  { name: "High", size: 1024 },
  { name: "Ultra", size: 1280 },
];
export const defaultAsteroidLevel = 0;

export function qualityLevel(quality) {
  return quality === mediumQuality ? 0 : quality + 1;
}

// A preset stays fixed across frame rates. These limits still protect the
// drawing surfaces and particle buffers from memory pressure.
export class GraphicsBudget {
  constructor(deviceMemory) {
    const limited = deviceMemory > 0 && deviceMemory <= 2;
    this.ceiling = limited ? 1 : deviceMemory > 2 && deviceMemory <= 4 ? 2 : 3;
    this.pixelLimit = limited ? 1600 * 900 :
      deviceMemory > 4 ? 2560 * 1440 : 1920 * 1080;
  }

  get maxLevel() {
    return Math.min(this.ceiling, this.hostCeiling ?? tiers.length - 1);
  }

  get maxAsteroidLevel() {
    // Medium is level 0 for the environment and level 1 for asteroids.
    return Math.min(asteroidTiers.length - 1, this.maxLevel + 1);
  }

  recover(level) {
    const ceiling = Math.max(0, Math.min(this.ceiling, level - 1));
    const pixels = this.pixelLimit > 1920 * 1080 ? 1920 * 1080 :
      this.pixelLimit > 1600 * 900 ? 1600 * 900 : 1280 * 720;
    const reduced = ceiling < this.ceiling || pixels < this.pixelLimit;
    this.ceiling = ceiling;
    this.pixelLimit = pixels;
    return reduced;
  }
}
