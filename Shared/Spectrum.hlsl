// Illustrative response curves in linear light. Emission, stellar temperature
// and extinction are separate signals. The unassigned weight is visible light.
#ifdef GL_ES
#define float3 vec3
#define float4 vec4
#define lerp mix
#endif

float SignalWeight()
{
    return dot(spectrumWeights, float4(1.0, 1.0, 1.0, 1.0));
}

float3 ObserveStar(float3 visible, float kelvin, float activity)
{
    float mixAmount = SignalWeight();
    if (mixAmount <= 0.0) return visible;
    float hot = smoothstep(4100.0, 12400.0, kelvin);
    float cool = 1.0 - smoothstep(3200.0, 6300.0, kelvin);
    float3 nearIr = lerp(float3(0.65, 0.85, 1.0), float3(1.0, 0.55, 0.24), cool) * (0.63 + 1.18 * cool);
    float3 midIr = float3(0.54, 0.81, 1.0) * (0.055 + 0.27 * cool);
    float3 uv = lerp(float3(0.58, 0.22, 1.0), float3(0.34, 0.88, 1.0), hot) * (0.11 + 2.45 * hot);
    // Only a small fraction of luminous hot sites have compact X-ray sources.
    float source = smoothstep(0.84, 0.99, activity) * hot;
    float3 xray = lerp(float3(0.45, 0.23, 1.0), float3(0.73, 0.95, 1.0), source) * (0.025 + 5.5 * source);
    return visible * (1.0 - mixAmount) + nearIr * spectrumWeights.x + midIr * spectrumWeights.y
         + uv * spectrumWeights.z + xray * spectrumWeights.w;
}

void ObserveCloud(inout float3 body, inout float3 core, inout float3 knot, inout float dust,
                  float radiance, float tone, float pocket)
{
    float w = SignalWeight();
    if (w <= 0.0) return;
    float hot = smoothstep(0.28, 0.84, tone + 0.17 * pocket);
    float grains = dust / (dust + radiance + 0.00001);
    float3 nearIr = lerp(float3(0.33, 0.65, 0.82), float3(1.50, 0.62, 0.22), grains) * (0.66 * radiance);
    float3 midIr = lerp(float3(0.04, 0.52, 0.78), float3(1.7, 0.25, 0.06), smoothstep(0.08, 0.78, grains))
                  * (0.34 * radiance + 1.14 * dust);
    float3 uv = lerp(float3(0.48, 0.11, 0.8), float3(0.12, 0.75, 1.25), hot)
              * (0.42 + 1.55 * hot) * radiance;
    float3 xray = lerp(float3(0.42, 0.11, 0.84), float3(0.22, 0.66, 1.4), hot)
                * (0.12 + 1.6 * pocket * hot + 0.46 * hot * hot) * radiance;
    float3 emission = nearIr * spectrumWeights.x + midIr * spectrumWeights.y
                    + uv * spectrumWeights.z + xray * spectrumWeights.w;
    body = body * (1.0 - w) + emission;
    core = core * (1.0 - w) + emission * float3(1.46, 1.24, 0.92);
    knot = knot * (1.0 - w) + emission * float3(0.85, 1.43, 1.63);
    dust *= 1.0 - w + dot(spectrumWeights, float4(0.28, 0.13, 1.55, 0.40));
}

#ifdef GL_ES
#undef float3
#undef float4
#undef lerp
#endif
