// Post pipeline: particle composite, HDR bloom pyramid, ACES tone mapping.

cbuffer Post : register(b1)
{
    float4 target;       // xy = output size px, zw = inverse size
    float4 volumeTarget; // xy = volume size px, zw = inverse size
    float4 postParams;   // x = exposure EV, y = bloom strength, z = sharpen, w = vignette
    float4 extras;       // x = time, y = volume exposure, z = dust absorption, w = visible source count
    float4 shadows[32];  // projected center (y up), radius
    float4 poles[32];    // spin axis and orbital clock
    float4 axes[32];     // material longitude and phase
    float4 disks[32];    // temperature, thickness, feeding rate and radial extent
    float4 holeBlur;     // xy = blur step in uv, z = Gaussian width in steps
};

cbuffer Bloom : register(b2)
{
    float4 bloomParams;  // xy = down texel size, zw = up texel size
};

Texture2D<float4> SourceA : register(t0);
Texture2D<float4> SourceB : register(t1);
Texture2D<float4> HoleBlur : register(t2);
SamplerState LinearClamp : register(s0);

struct FullscreenVaryings
{
    float4 position : SV_Position;
    float2 uv : TEXCOORD0;
};

FullscreenVaryings FullscreenVS(uint vertexId : SV_VertexID)
{
    FullscreenVaryings o;
    const float2 uv = float2((vertexId << 1) & 2, vertexId & 2);
    o.uv = uv;
    o.position = float4(uv * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
    return o;
}

float3 LinearToSrgb(float3 c)
{
    return pow(max(c, 0.0), 1.0 / 2.2);
}

float Hash21(float2 p)
{
    float3 p3 = frac(float3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return frac((p3.x + p3.y) * p3.z);
}

// Extinction of background starlight and emission within a mixed gas/dust column.
float3 SampleEnvironment(float2 uv)
{
    const float4 stars = SourceA.SampleLevel(LinearClamp, uv, 0);
    const float4 volume = SourceB.SampleLevel(LinearClamp, uv, 0);
    // Cardelli, Clayton & Mathis (1989), R_V = 3.1, at 650, 550 and 440 nm.
    const float3 extinction = float3(0.82747, 0.99885, 1.32452);
    const float3 tau = max(volume.a, 0.0) * extras.z * extinction;
    const float3 transmittance = exp(-tau);
    // Integrate exp(-t) over the column. Use its series near zero to avoid 0/0.
    const float3 mixed = tau < 0.001 ? 1.0 - 0.5 * tau : (1.0 - transmittance) / max(tau, 0.001);
    // Most of the gas is mixed with the dust. Backlighting reveals its edges.
    const float3 emission = volume.rgb * extras.y * lerp(mixed, transmittance, 0.34);
    const float flux = dot(stars.rgb, float3(0.2126, 0.7152, 0.0722));
    const float foreground = saturate(stars.a / max(flux, 0.00001));
    // Retain full extinction contrast in thinner clouds. Smooth the transition
    // to partial coverage only when overlapping sprites make a column opaque.
    const float3 shoulder = saturate(1.0 - abs(transmittance - 0.16) / 0.08);
    const float3 throughCloud = max(transmittance, 0.16) + 0.02 * shoulder * shoulder;
    return stars.rgb * lerp(throughCloud, 1.0, foreground) + emission;
}

float2 ReadBeam(float2 uv)
{
    return HoleBlur.SampleLevel(LinearClamp, uv, 0).rg;
}

#include "../Shared/Black hole.hlsl"

float4 CompositePS(FullscreenVaryings i) : SV_Target
{
    return float4(LensSky(i.uv), 1.0);
}

float4 BlackHoleEmissionPS(FullscreenVaryings i) : SV_Target
{
    return float4(BlackHoleEmission(i.uv), 0.0, 1.0);
}

float4 BlackHoleBlurPS(FullscreenVaryings i) : SV_Target
{
    const float sigma = max(holeBlur.z, 0.5);
    float4 sum = 0.0;
    float total = 0.0;
    for (int k = -8; k <= 8; ++k)
    {
        const float w = exp(-0.5 * float(k * k) / (sigma * sigma));
        const float2 uv = i.uv * float2(holeBlur.w, 1.0);
        const float start = floor(uv.x * 32.0) / 32.0;
        float2 tap = uv + holeBlur.xy * float(k);
        tap.x = clamp(tap.x, start + 0.5 / 2048.0, start + 1.0 / 32.0 - 0.5 / 2048.0);
        sum += SourceA.SampleLevel(LinearClamp, tap, 0) * w;
        total += w;
    }
    return sum / total;
}

float3 SampleTent(Texture2D<float4> tex, float2 uv, float2 texel)
{
    float3 sum = 0.0;
    const float2 o = texel * 0.5;
    sum += tex.Sample(LinearClamp, uv).rgb * 4.0;
    sum += tex.Sample(LinearClamp, uv + float2(o.x, 0.0)).rgb * 2.0;
    sum += tex.Sample(LinearClamp, uv - float2(o.x, 0.0)).rgb * 2.0;
    sum += tex.Sample(LinearClamp, uv + float2(0.0, o.y)).rgb * 2.0;
    sum += tex.Sample(LinearClamp, uv - float2(0.0, o.y)).rgb * 2.0;
    sum += tex.Sample(LinearClamp, uv + float2(o.x, o.y)).rgb;
    sum += tex.Sample(LinearClamp, uv + float2(-o.x, o.y)).rgb;
    sum += tex.Sample(LinearClamp, uv + float2(o.x, -o.y)).rgb;
    sum += tex.Sample(LinearClamp, uv + float2(-o.x, -o.y)).rgb;
    return sum * (1.0 / 16.0);
}

float4 BloomDownPS(FullscreenVaryings i) : SV_Target
{
    const float2 t = bloomParams.xy;
    float3 sum = 0.0;
    sum += SourceA.Sample(LinearClamp, i.uv).rgb * 4.0;
    sum += SourceA.Sample(LinearClamp, i.uv + float2(t.x, 0.0)).rgb * 2.0;
    sum += SourceA.Sample(LinearClamp, i.uv - float2(t.x, 0.0)).rgb * 2.0;
    sum += SourceA.Sample(LinearClamp, i.uv + float2(0.0, t.y)).rgb * 2.0;
    sum += SourceA.Sample(LinearClamp, i.uv - float2(0.0, t.y)).rgb * 2.0;
    sum += SourceA.Sample(LinearClamp, i.uv + t).rgb;
    sum += SourceA.Sample(LinearClamp, i.uv + float2(-t.x, t.y)).rgb;
    sum += SourceA.Sample(LinearClamp, i.uv + float2(t.x, -t.y)).rgb;
    sum += SourceA.Sample(LinearClamp, i.uv - t).rgb;
    // Highlight-weighted prefilter: only luminous peaks bloom, so the gas keeps its depth.
    sum *= 1.0 / 16.0;
    const float luma = dot(sum, float3(0.2126, 0.7152, 0.0722));
    const float weight = 0.12 + 0.88 * saturate((luma - 0.15) / 0.95);
    return float4(sum * weight, 1.0);
}

float4 BloomUpPS(FullscreenVaryings i) : SV_Target
{
    const float3 down = SourceA.Sample(LinearClamp, i.uv).rgb;
    const float3 up = SampleTent(SourceB, i.uv, bloomParams.zw);
    return float4(down + up * 0.56, 1.0);
}

float4 FinalPS(FullscreenVaryings i) : SV_Target
{
    const float2 uv = i.uv;
    float3 hdr = SourceA.Sample(LinearClamp, uv).rgb;
    const float sharpen = postParams.z;
    if (sharpen > 0.0001)
    {
        const float2 t = target.zw;
        const float3 neighbours = SourceA.Sample(LinearClamp, uv + float2(t.x, 0.0)).rgb
                                + SourceA.Sample(LinearClamp, uv - float2(t.x, 0.0)).rgb
                                + SourceA.Sample(LinearClamp, uv + float2(0.0, t.y)).rgb
                                + SourceA.Sample(LinearClamp, uv - float2(0.0, t.y)).rgb;
        hdr = max(hdr + (hdr - neighbours * 0.25) * sharpen, 0.0);
    }

    const float3 bloom = SourceB.Sample(LinearClamp, uv).rgb;
    hdr += bloom * postParams.y;
    hdr *= exp2(postParams.x);

    // ACES filmic tone mapping (Narkowicz fit), slightly cooled to protect saturation.
    float3 x = max(hdr, 0.0);
    x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    x = saturate(x);

    // Gentle grade: cool shadow lift, warm highlights, rich but controlled saturation.
    const float luma = dot(x, float3(0.2126, 0.7152, 0.0722));
    x = lerp(float3(luma, luma, luma), x, 1.075);
    x += float3(-0.006, 0.002, 0.016) * (1.0 - smoothstep(0.0, 0.42, luma));
    x *= lerp(float3(1.0, 0.992, 0.976), float3(1.0, 1.0, 1.0), smoothstep(0.30, 0.90, luma));

    // Lens vignette, aspect corrected.
    const float2 aspect = float2(target.x * target.w, 1.0);
    const float radius = length((uv - 0.5) * aspect);
    x *= 1.0 - postParams.w * smoothstep(0.38, 1.06, radius);

    x = saturate(x);
    float3 srgb = LinearToSrgb(x);

    // Fine luminance grain and triangular output dither remove banding in dark gradients.
    const float2 px = uv * target.xy;
    const float grain = (Hash21(px + frac(extras.x) * 113.0) - 0.5);
    srgb += grain * 0.018 * (1.0 - luma * 0.65);
    const float dither = (Hash21(px * 1.37 + 7.1) + Hash21(px * 0.73 + extras.x * 3.7) - 1.0) / 255.0;
    return float4(saturate(srgb + dither), 1.0);
}
