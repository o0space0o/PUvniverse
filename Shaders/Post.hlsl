// Post pipeline: particle composite, HDR bloom pyramid, halation,
// ACES filmic tone mapping and a light grade.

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
    float4 holeBlur;
    float4 grade; // grain, halation, movie electron
    float4 movieDrive, movieTone, movieState, movieStyle;
};

cbuffer Bloom : register(b2)
{
    float4 bloomParams;  // xy = down texel size, zw = up texel size, z = first level in the down chain
};

Texture2D<float4> SourceA : register(t0);
Texture2D<float4> SourceB : register(t1);
Texture2D<float4> HoleBlur : register(t2);
Texture2D<float4> BloomWide : register(t3);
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
    c = max(c, 0.0);
    return lerp(12.92 * c, 1.055 * pow(c, 1.0 / 2.4) - 0.055, step(0.0031308, c));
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
    // Fine lanes retain their contrast. Gradually limit overlapping columns
    // so the densest dust still passes background light and local emission.
    const float depth = max(volume.a, 0.0) * extras.z;
    const float excess = max(depth - 0.65, 0.0);
    const float column = min(depth, 0.65) + excess / (1.0 + excess);
    const float3 tau = column * extinction;
    const float3 transmittance = exp(-tau);
    // Integrate exp(-t) over the column. Use its series near zero to avoid 0/0.
    const float3 mixed = tau < 0.001 ? 1.0 - 0.5 * tau : (1.0 - transmittance) / max(tau, 0.001);
    // Most of the gas is mixed with the dust. Backlighting reveals its edges.
    const float3 emission = volume.rgb * extras.y * lerp(mixed, transmittance, 0.34);
    const float flux = dot(stars.rgb, float3(0.2126, 0.7152, 0.0722));
    const float foreground = saturate(stars.a / max(flux, 0.00001));
    return stars.rgb * lerp(transmittance, 1.0, foreground) + emission;
}

float4 ReadBeam(float2 uv)
{
    return HoleBlur.SampleLevel(LinearClamp, uv, 0);
}

float3 ReadSupply(int index)
{
    return SourceA.Load(int3(index, 0, 0)).rgb;
}

#include "../Shared/Black hole.hlsl"

float4 CompositePS(FullscreenVaryings i) : SV_Target
{
    return float4(LensSky(i.uv), 1.0);
}

float4 BlackHoleEmissionPS(FullscreenVaryings i) : SV_Target
{
    return BlackHoleEmission(i.uv);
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

float HighlightWeight(float3 color)
{
    const float luma = dot(color, float3(0.2126, 0.7152, 0.0722));
    return 0.12 + 0.88 * saturate((luma - 0.15) / 0.95);
}

float4 BloomDownPS(FullscreenVaryings i) : SV_Target
{
    const float2 t = bloomParams.xy;
    if (bloomParams.z <= 0.5) return float4(SampleTent(SourceA, i.uv, t), 1.0);
    const float2 offsets[9] = {
        float2(0.0, 0.0), float2(t.x, 0.0), float2(-t.x, 0.0), float2(0.0, t.y), float2(0.0, -t.y),
        float2(t.x, t.y), float2(-t.x, t.y), float2(t.x, -t.y), float2(-t.x, -t.y)
    };
    const float weights[9] = { 4.0, 2.0, 2.0, 2.0, 2.0, 1.0, 1.0, 1.0, 1.0 };
    float3 sum = 0.0;
    float total = 0.0;
    // Highlight-weighted prefilter applied per tap: only luminous peaks bloom,
    // and the Karis average on the first level stops single bright pixels from
    // flickering as the camera moves.
    [unroll]
    for (int k = 0; k < 9; ++k)
    {
        const float3 color = SourceA.SampleLevel(LinearClamp, i.uv + offsets[k], 0).rgb;
        const float weight = weights[k] / (1.0 + dot(color, float3(0.2126, 0.7152, 0.0722)));
        sum += color * (weight * HighlightWeight(color));
        total += weight;
    }
    return float4(sum / max(total, 0.0001), 1.0);
}

float4 BloomUpPS(FullscreenVaryings i) : SV_Target
{
    const float3 down = SourceA.Sample(LinearClamp, i.uv).rgb;
    const float3 up = SampleTent(SourceB, i.uv, bloomParams.zw);
    return float4(down + up * 0.56, 1.0);
}

float3 RRTAndODTFit(float3 v)
{
    const float3 a = v * (v + 0.0245786) - 0.000090537;
    const float3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}

float3 ToneMap(float3 hdr)
{
    // ACES fit by Stephen Hill, adapted from BakingLab. See Shared/Third-party notices.txt.
    const float3x3 inputMatrix = float3x3(
        0.59719, 0.35458, 0.04823,
        0.07600, 0.90834, 0.01566,
        0.02840, 0.13383, 0.83777);
    const float3x3 outputMatrix = float3x3(
         1.60475, -0.53108, -0.07367,
        -0.10208,  1.10813, -0.00605,
        -0.00327, -0.07276,  1.07602);
    float3 x = mul(inputMatrix, max(hdr, 0.0));
    x = RRTAndODTFit(x);
    return saturate(mul(outputMatrix, x));
}

#include "../Shared/Electron.hlsl"

float4 FinalPS(FullscreenVaryings i) : SV_Target
{
    const float2 uv = i.uv;
    const float2 centered = uv - 0.5;
    const float2 aspect = float2(target.x * target.w, 1.0);
    const float2 centeredAspect = centered * aspect;
    const float radius2 = dot(centeredAspect, centeredAspect);

    // Keep the edge tint subpixel at any viewport size, including a 4K still.
    const float2 fringePixels = centered * target.xy;
    const float2 fringe = fringePixels * (0.16 * smoothstep(0.04, 0.85, radius2) / max(length(fringePixels), 1.0)) * target.zw;
    const float3 center = SourceA.SampleLevel(LinearClamp, uv, 0).rgb;
    float3 hdr = float3(
        SourceA.SampleLevel(LinearClamp, uv - fringe, 0).r,
        center.g,
        SourceA.SampleLevel(LinearClamp, uv + fringe, 0).b);

    const float sharpen = postParams.z;
    if (sharpen > 0.0001)
    {
        const float2 t = target.zw;
        const float3 neighbours = SourceA.SampleLevel(LinearClamp, uv + float2(t.x, 0.0), 0).rgb
                                + SourceA.SampleLevel(LinearClamp, uv - float2(t.x, 0.0), 0).rgb
                                + SourceA.SampleLevel(LinearClamp, uv + float2(0.0, t.y), 0).rgb
                                + SourceA.SampleLevel(LinearClamp, uv - float2(0.0, t.y), 0).rgb;
        // Limit the negative lobe at bright stars. Fine cloud filaments
        // get more local contrast without drawing dark rings around points.
        const float3 detail = (center - neighbours * 0.25) * sharpen;
        hdr += clamp(detail, -0.16 * hdr, 0.42 * hdr);
    }

    // Halation stays centered on the light that produced it.
    const float3 bloom = SourceB.SampleLevel(LinearClamp, uv, 0).rgb;
    const float3 wide = BloomWide.SampleLevel(LinearClamp, uv, 0).rgb;
    const float3 halation = wide * float3(1.0, 0.36, 0.15) * 0.30;
    hdr += (bloom + halation * grade.y) * postParams.y;
    hdr *= exp2(postParams.x);

    const float3 mapped = ToneMap(hdr / 0.6);

    // Gentle grade: rich but controlled saturation, cool shadows and warm highlights.
    float3 x = mapped;
    const float luma = dot(x, float3(0.2126, 0.7152, 0.0722));
    x = lerp(float3(luma, luma, luma), x, 1.085);
    x += float3(-0.006, 0.002, 0.016) * (1.0 - smoothstep(0.0, 0.42, luma));
    x *= lerp(float3(1.0, 0.992, 0.976), float3(1.0, 1.0, 1.0), smoothstep(0.30, 0.90, luma));

    // Lens vignette, aspect corrected.
    const float radius = sqrt(radius2);
    x *= 1.0 - postParams.w * smoothstep(0.38, 1.06, radius);

    x = saturate(x);
    float3 srgb = LinearToSrgb(x);

    // Fine luminance grain and triangular output dither remove banding in dark gradients.
    const float2 px = uv * target.xy;
    const float grain = Hash21(px + extras.x * 73.1) - 0.5;
    srgb += grain * grade.x * 0.016 * (1.0 - luma * 0.65);
    const float dither = (Hash21(px * 1.37 + 7.1) + Hash21(px * 0.73 + extras.x * 3.7) - 1.0) / 255.0;
    float3 scene = saturate(srgb + dither);
    if (grade.z > 0.5)
    {
        float2 q = (i.uv - 0.5) * target.xy * float2(1.0, -1.0) / 730.0;
        if (all(abs(q) < 1.0)) {
            float4 field = ElectronField(q, float2(1.0,1.0)/730.0, movieDrive,movieTone,movieState,movieStyle);
            scene = saturate(scene * (1.0 - 0.82 * field.a) + field.rgb);
        }
    }
    return float4(scene, 1.0);
}
