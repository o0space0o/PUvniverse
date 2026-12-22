// The same spectral tint is used by field stars, binary pairs and the band.
// Membership belongs to a sky seed, independent of direction and resolution.
#ifdef GL_ES
#define float3 vec3
#define frac fract
#define lerp mix
#endif

// A wider lens captures more stars per pixel. Scale the point spread with
// focal length while keeping a subpixel core on smaller displays.
float SensorScale()
{
    float focal = clamp(camUp.w * 0.36397023, 0.63, 1.0);
    return min(quality.z, max(0.58, viewport.y / 1080.0)) * sqrt(focal);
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
