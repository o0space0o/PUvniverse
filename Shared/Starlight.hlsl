// Field stars and binary pairs share the same spectral tint.
// Membership belongs to a sky seed, independent of direction and resolution.
#ifdef GL_ES
#define float3 vec3
#define frac fract
#define lerp mix
layout(std140) uniform StarColors { vec4 starChromaticity[512]; };
#else
cbuffer StarColors : register(b1) { float4 starChromaticity[512]; };
#endif

// Uniform steps in inverse temperature resolve the faster variation of cool
// stars. At the hot endpoint interpolate to the last sample without overrunning.
float3 StellarColor(float kelvin)
{
    float t = (1.0 / 2550.0 - 1.0 / kelvin) / (1.0 / 2550.0 - 1.0 / 33000.0);
    float position = clamp(t, 0.0, 1.0) * 511.0;
    int i = min(int(position), 510);
    float3 rgb = lerp(starChromaticity[i].rgb, starChromaticity[i + 1].rgb, position - float(i));
    return rgb / max(rgb.r, max(rgb.g, rgb.b));
}

// A wider lens captures more stars per pixel. Scale the point spread with
// focal length while keeping a subpixel core on smaller displays.
float SensorScale()
{
    float focal = clamp(camUp.w * 0.36397023, 0.63, 1.0);
    return min(quality.z, max(0.58, viewport.y / 1080.0)) * sqrt(focal);
}

// Exchange luminosity classes between the three spatial catalogues. The
// proportions preserve the total number of bright stars, but nearby stars
// can be faint and distant clusters can contain luminous giants.
uint StellarClass(uint layer, float draw)
{
    float faint = layer == 0u ? 0.857 : (layer == 1u ? 0.235 : 0.355);
    float giant = layer == 0u ? 0.024 : (layer == 1u ? 0.070 : 0.481);
    return draw < faint ? 0u : (draw < 1.0 - giant ? 1u : 2u);
}

// A beacon just outside the image can still illuminate the sensor. Allow
// the full 104 × 1.34 wing at the selected reach, plus shutter and wander.
float StarMargin(uint population, float pixel, float lensScale)
{
    if (population != 2u) return 20.0 * pixel;
    return max(193.0 * pixel, 140.0 * lensScale * lensStyle.y + 6.0 * pixel);
}

// Use physical range even for binaries, which occupy near-layer slots.
// Leave the transition into the brightest stars' diffraction wings intact.
float DistantFocus(float eyeRange, uint population, float tail, bool pair)
{
    float beacon = population == 2u && !pair ? smoothstep(0.86, 0.935, tail) : 0.0;
    return smoothstep(480.0, 1700.0, eyeRange) * (1.0 - beacon);
}

// Concentrate distant light in a small core with a short glint. Bound the
// gain so bright points retain their colour on high-resolution displays.
float FocusStar(float focus, float pixel, inout float peak, inout float sigma, inout float haloScale)
{
    float limit = clamp(0.24 * pixel + 0.16 * sigma, 0.31, 0.72);
    float narrow = lerp(sigma, min(sigma, limit), focus);
    float ratio = sigma / narrow;
    peak *= min(2.0, (1.0 + 0.10 * focus) * ratio * ratio);
    sigma = narrow;
    haloScale = lerp(haloScale, 1.25 * sigma, focus);
    return max(max(sigma * 4.2, haloScale * 3.6), max(1.6, 1.8 * pixel));
}

// Local catalogue IDs stay fixed when the previous layer changes length.
// Only the extra sources change brightness. Binaries live in the first 64.
float CatalogLight(uint index, uint layer)
{
    if (index < (layer == 0u ? 48000u : (layer == 1u ? 20000u : 6000u))) return detailLight.x;
    if (index < (layer == 0u ? 66000u : (layer == 1u ? 29000u : 7500u))) return detailLight.y;
    if (index < (layer == 0u ? 148000u : (layer == 1u ? 64000u : 16000u))) return detailLight.z;
    return detailLight.w;
}

// Higher settings extend the catalogue to fainter stars. The original
// light sources keep their intensity as more distant detail is resolved.
float CatalogFlux(uint index, float baseCount)
{
    float relative = max(1.0, (float(index) + 0.5) / baseCount);
    return 1.0 / (relative * relative);
}

float3 StarTint(uint key, float3 thermal)
{
    if (starStyle.x <= 0.0 || starStyle.y <= 0.0) return thermal;
    float3 family = ParticleRandom(key + 0x5c28a31du);
    float threshold = 0.975 * family.x;
    float amount = starStyle.y * smoothstep(threshold, threshold + 0.025, starStyle.x);
    if (amount <= 0.0) return thermal;

    // Asynchronous, continuous motion around the hue wheel. Warping the
    // phase biases the distribution toward blue without excluding any hue.
    float rate = (0.008 + 0.009 * abs(2.0 * family.z - 1.0)) * (family.z < 0.5 ? -1.0 : 1.0);
    float phase = frac(family.y + cloudCenter.w * rate);
    phase -= (starStyle.z - 0.32) * 0.198 * sin(kTwoPi * (phase - 0.625));
    float3 wheel = abs(frac(float3(phase, phase + 0.66666667, phase + 0.33333333)) * 6.0 - 3.0);
    float3 hue = saturate(wheel - 1.0);
    hue = hue * hue * (3.0 - 2.0 * hue);
    // Retain a small white continuum and limit the gain of deep violets.
    float3 pigment = 0.038 + 0.962 * hue;
    float3 luma = float3(0.2126, 0.7152, 0.0722);
    float gain = min(3.2, (dot(thermal, luma) + 0.12) / (dot(pigment, luma) + 0.12));
    return lerp(thermal, pigment * gain, amount);
}

#ifdef GL_ES
#undef float3
#undef frac
#undef lerp
#endif
