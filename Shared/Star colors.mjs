// The field-star population spans 2,550–33,000 K. Integrate the same
// 15 wavelengths as the original vertex shader in linear light.
export function starSpectrum(temperature) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < 15; ++i) {
    const nm = 390 + 26 * i;
    // CIE 1931 two-degree fit by Wyman, Sloan and Shirley.
    const lobe = (center, left, right) => {
      const offset = (nm - center) / (nm < center ? left : right);
      return Math.exp(-0.5 * offset * offset);
    };
    const radiance = 1 / ((nm * 0.001) ** 5 * Math.expm1(14387768.77 / (nm * temperature)));
    x += radiance * (1.056 * lobe(599.8, 37.9, 31) + 0.362 * lobe(442, 16, 26.7) - 0.065 * lobe(501.1, 20.4, 26.2));
    y += radiance * (0.821 * lobe(568.8, 46.9, 40.5) + 0.286 * lobe(530.9, 16.3, 31.1));
    z += radiance * (1.217 * lobe(437, 11.8, 36) + 0.681 * lobe(459, 26, 13.8));
  }
  const r = Math.max(0, 3.2404542 * x - 1.5371385 * y - 0.4985314 * z);
  const g = Math.max(0, -0.9692660 * x + 1.8760108 * y + 0.0415560 * z);
  const b = Math.max(0, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z);
  // Keep the curve smooth even where the brightest channel changes.
  // Starlight.hlsl restores the unit peak after interpolation.
  const sum = r + g + b;
  return [r / sum, g / sum, b / sum];
}

export function starColors() {
  const samples = 512;
  const rgb = new Float32Array(samples * 4);
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    rgb.set(starSpectrum(1 / ((1 - t) / 2550 + t / 33000)), i * 4);
  }
  return rgb;
}
