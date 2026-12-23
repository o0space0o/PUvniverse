// Keep the fixed presets and Adaptive's lightest tier in sync with Settings.h.
export const profiles = [
  { name: "High", side: 10, gasPerCell: 1000, gasSize: 16 / 12, stars: [66000, 29000, 7500], scale: 0.60 },
  { name: "Ultra", side: 12, gasPerCell: 1728, gasSize: 1, stars: [148000, 64000, 16000], scale: 0.75 },
  { name: "Astronomical", side: 14, gasPerCell: 2744, gasSize: 0.8, stars: [330000, 140000, 34000], scale: 1 },
];
export const adaptiveQuality = profiles.length;
export const qualityNames = [...profiles.map(profile => profile.name), "Adaptive"];
const economy = { side: 8, gasPerCell: 512, gasSize: 1.55, stars: [48000, 20000, 6000], scale: 0.45 };
const tiers = [economy, ...profiles];

export class AdaptiveQuality {
  constructor(deviceMemory) {
    // The browser reports approximate total RAM where supported. The caps
    // bound our own live buffers even when no device information is exposed.
    this.ceiling = deviceMemory <= 2 ? 1 : deviceMemory <= 4 ? 2 : 3;
    this.devicePixels = deviceMemory <= 2 ? 1920 * 1080 :
      deviceMemory <= 4 || !deviceMemory ? 2560 * 1440 : 3840 * 2160;
    this.reset();
  }

  reset() {
    // Re-enter Adaptive at High, respecting any lower ceiling after a graphics failure.
    this.level = Math.min(1, this.ceiling);
    this.upgradeDelay = 8000;
    this.resetTiming();
  }

  get profile() { return tiers[this.level]; }
  get pixelLimit() { return this.level === 0 ? Math.min(this.devicePixels, 1920 * 1080) : this.devicePixels; }

  resetTiming() {
    this.slow = 0;
    this.fast = 0;
  }

  observe(milliseconds, quality = adaptiveQuality) {
    if (quality !== adaptiveQuality) {
      this.reset();
      return false;
    }
    if (milliseconds <= 0) {
      this.resetTiming();
      return false;
    }
    this.slow = milliseconds > 1000 / 24 ? this.slow + Math.min(milliseconds, 100) : 0;
    this.fast = milliseconds < 1000 / 48 ? this.fast + milliseconds : 0;
    if (this.slow >= 1500 && this.level > 0) {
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
    this.level = 0;
    this.resetTiming();
  }
}
