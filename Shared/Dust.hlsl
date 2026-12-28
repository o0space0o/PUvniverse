// Optical depths are additive. Split each site between two adjacent range
// samples so moving across a boundary never moves a whole sheet of dust.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#endif

float4 DustWeights(float distanceToSite)
{
    float3 t = smoothstep(float3(140.0, 540.0, 1150.0), float3(540.0, 1150.0, 2040.0),
                          float3(distanceToSite, distanceToSite, distanceToSite));
    return float4(1.0 - t.x, t.x - t.y, t.y - t.z, t.z);
}

float DustColumn(float amount, float absorption)
{
    float depth = 1.60 * max(amount, 0.0) * absorption;
    float excess = max(depth - 0.65, 0.0);
    // Thin veils retain the original contrast. Overlapping cold folds
    // can become optically thick, even in front of a bright background.
    return min(depth, 0.65) + excess / (1.0 + excess) + 2.15 * smoothstep(0.80, 5.50, depth);
}

// Relative extinction at 650, 550 and 440 nm for R_V = 3.1.
float3 DustSpectrum(float column)
{
    return float3(0.82747, 0.99885, 1.32452) * column;
}

float3 StarTransmission(float4 localDust, float4 banks, float rangeToStar, float absorption)
{
    float4 depth = float4(rangeToStar, rangeToStar, rangeToStar, rangeToStar);
    float4 front = smoothstep(float4(0.0, 240.0, 740.0, 1360.0),
                              float4(320.0, 840.0, 1560.0, 2800.0), depth);
    float nearColumn = DustColumn(dot(front, localDust), absorption);
    // Bank depths already include the telescope response and absorption.
    float2 span = float2(520.0, 1040.0);
    float2 crossed = smoothstep(banks.xy - span, banks.xy + span, depth.xy);
    return exp(-DustSpectrum(nearColumn + dot(crossed, banks.zw)));
}

#ifdef RESOLVE_GAS
// Four unfiltered neighbors give an exact local bound on every channel.
// Steepen interpolation only across resolved gradients. Light and opacity
// have separate weights so a bright filament cannot sharpen a dark rim.
float4 ResolveGas(float2 coord, float2 size)
{
    float2 pixel = coord * size - 0.5;
    float2 base = floor(pixel);
    float2 f = pixel - base;
    float2 stepSize = 1.0 / size;
    float2 uv = (base + 0.5) * stepSize;
    float4 a = GasSample(uv);
    float4 b = GasSample(uv + float2(stepSize.x, 0.0));
    float4 c = GasSample(uv + float2(0.0, stepSize.y));
    float4 d = GasSample(uv + stepSize);
    float4 hi = max(max(a, b), max(c, d));
    float4 lo = min(min(a, b), min(c, d));
    float4 contrast = (hi - lo) / (hi + lo + 0.018);
    float edge = dot(contrast.rgb, float3(0.2126, 0.7152, 0.0722));
    float4 weight = float4(edge, edge, edge, contrast.a) * 0.86;
    float2 delta = f * (1.0 - f) * (2.0 * f - 1.0);
    float4 x = f.x + weight * delta.x;
    return lerp(lerp(a, b, x), lerp(c, d, x), f.y + weight * delta.y);
}

float3 MixGas(float3 behind, float4 volume, float absorption)
{
    float3 tau = DustSpectrum(DustColumn(volume.a, absorption));
    float3 transmission = exp(-tau);
    // The series at the origin avoids dividing by a vanishing column.
    float3 mixed = lerp(1.0 - 0.5 * tau, (1.0 - transmission) / max(tau, 0.001), step(0.001, tau));
    // The exposed skin scatters light, while the colder interior shields
    // the luminous gas. Use the same column for the silhouette and stars.
    float core = smoothstep(1.05, 3.75, tau.g);
    float skin = smoothstep(0.32, 1.10, tau.g) * (1.0 - core);
    float lighting = 1.0 + 0.24 * skin - 0.80 * core;
    return behind * transmission + (0.10 * lighting) * volume.rgb * lerp(mixed, transmission, 0.34);
}
#endif

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#endif
