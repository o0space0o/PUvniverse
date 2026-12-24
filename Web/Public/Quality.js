// Browser and Windows Adaptive share the same settings slot and particle budgets.
export const profiles = [
  { name: "High", rockSize: 1024, gasPerCell: 1000, gasSize: 16 / 12, stars: [66000, 29000, 7500], scale: 0.60 },
  { name: "Ultra", rockSize: 1280, gasPerCell: 1728, gasSize: 1, stars: [148000, 64000, 16000], scale: 0.75 },
  { name: "Astronomical", rockSize: 1536, gasPerCell: 2744, gasSize: 0.8, stars: [330000, 140000, 34000], scale: 1 },
];
export const adaptiveQuality = profiles.length;
export const qualityNames = [...profiles.map(profile => profile.name), "Browser"];
const economy = { rockSize: 640, gasPerCell: 512, gasSize: 1.55, stars: [48000, 20000, 6000], scale: 0.45 };
export const tiers = [economy, ...profiles];
const upgradeDelay = 12000;

export class AdaptiveQuality {
  constructor(deviceMemory) {
    // Keep the live canvas and full-resolution layers stable as detail changes.
    // Reported RAM is approximate. Use a 1080p budget when it is unavailable.
    const limited = deviceMemory > 0 && deviceMemory <= 2;
    this.ceiling = limited ? 1 : deviceMemory > 2 && deviceMemory <= 4 ? 2 : 3;
    this.pixelLimit = limited ? 1600 * 900 :
      deviceMemory > 4 ? 2560 * 1440 : 1920 * 1080;
    this.reset();
  }

  reset() {
    // Re-enter Browser at High, preserving limits learned from a graphics failure.
    this.level = Math.min(1, this.ceiling);
    this.upgradeDelay = upgradeDelay;
    this.resetTiming();
  }

  get profile() { return tiers[this.level]; }

  resetTiming() {
    this.frameCost = 1000 / 60;
    this.late = 0;
    this.slow = 0;
    this.fast = 0;
  }

  observe(milliseconds, quality = adaptiveQuality) {
    if (quality !== adaptiveQuality) {
      this.reset();
      return false;
    }
    if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
      this.resetTiming();
      return false;
    }
    // Smooth by elapsed time. Alternating quick and late frames still count
    // as pressure, while one long pause contributes at most 100 ms.
    const ms = Math.min(milliseconds, 100);
    const weight = ms / (400 + ms);
    // Catch frequent missed refreshes at 60 Hz without penalizing a steady 30 Hz.
    const lateFrame = ms > 36 || (ms > 28 && ms > this.frameCost + 5);
    this.frameCost += (ms - this.frameCost) * weight;
    this.late += (Number(lateFrame) - this.late) * weight;
    const struggling = this.frameCost > 1000 / 28 || this.late > .30;
    const smooth = this.frameCost < 1000 / 52 && this.late < .04;
    this.slow = struggling ? this.slow + ms : Math.max(0, this.slow - 2 * ms);
    this.fast = smooth ? this.fast + ms : Math.max(0, this.fast - 3 * ms);
    if (this.slow >= 1200 && this.level > 0) {
      this.level--;
      this.upgradeDelay = Math.min(this.upgradeDelay * 2, 60000);
    } else if (this.fast >= this.upgradeDelay && this.level < this.ceiling) this.level++;
    else return false;
    this.resetTiming();
    return true;
  }

  recover() {
    // After an allocation failure or context loss, resume on the lightest
    // tier and keep below the tier that was active when it happened.
    this.ceiling = Math.max(0, Math.min(this.ceiling, this.level - 1));
    this.pixelLimit = this.pixelLimit > 1920 * 1080 ? 1920 * 1080 :
      this.pixelLimit > 1600 * 900 ? 1600 * 900 : 1280 * 720;
    this.level = 0;
    this.resetTiming();
  }
}
