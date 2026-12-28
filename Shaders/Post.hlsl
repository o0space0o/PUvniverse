// Post pipeline: particle composite, HDR bloom pyramid, halation,
// ACES filmic tone mapping and a light grade.

cbuffer Post : register(b1)
{
    float4 target;       // xy = output size px, zw = inverse size
    float4 postParams;   // x = exposure EV, y = bloom strength, z = sharpen, w = vignette
    float4 extras;       // x = time, y = first exposure weight, w = visible source count
    float4 shadows[32];  // projected center (y up), radius
    float4 poles[32];    // spin axis and orbital clock
    float4 axes[32];     // material longitude and phase
    float4 disks[32];    // temperature, thickness, feeding rate and radial extent
    float4 holeBlur;     // xy = filter axis, z = detail threshold, w = output height
    float4 holeFocus;    // indices of the four largest resolved disks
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
Texture2D<float4> Halation : register(t3);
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

float3 SampleEnvironment(float2 uv)
{
    return SourceA.SampleLevel(LinearClamp, uv, 0).rgb;
}

float4 ReadBeam(float2 uv)
{
    return HoleBlur.SampleLevel(LinearClamp, uv, 0);
}

float3 ReadSupply(int index)
{
    return SourceA.Load(int3(index, 0, 0)).rgb;
}

float4 ReadDiskTexel(float2 pixel)
{
    return SourceA.Load(int3(pixel, 0));
}

#include "../Shared/Black hole.hlsl"

float4 CompositePS(FullscreenVaryings i) : SV_Target
{
    float3 light = LensSky(i.uv);
    if (extras.y > 0.0) light = lerp(light, SourceB.SampleLevel(LinearClamp, i.uv, 0).rgb, extras.y);
    return float4(light, 1.0);
}

float4 BlackHoleEmissionPS(FullscreenVaryings i) : SV_Target
{
    return BlackHoleEmission(i.position.xy);
}

float4 BlackHoleBlurPS(FullscreenVaryings i) : SV_Target
{
    return BlackHoleBeam(i.position.xy);
}

float3 SampleTent(Texture2D<float4> tex, float2 uv, float2 texel)
{
    // Fold each 1:2:1 tent axis into two bilinear samples. Adjust for
    // subtexel phase when the source has an odd size or is upsampled.
    float2 d = texel * (0.25 + 0.5 * abs(frac(uv / texel) - 0.5));
    float2 e = float2(d.x, -d.y);
    return 0.25 * (tex.Sample(LinearClamp, uv + d).rgb + tex.Sample(LinearClamp, uv - d).rgb
                 + tex.Sample(LinearClamp, uv + e).rgb + tex.Sample(LinearClamp, uv - e).rgb);
}

float HighlightWeight(float3 color)
{
    const float luma = dot(color, float3(0.2126, 0.7152, 0.0722));
    return 0.12 * smoothstep(0.03, 0.24, luma) + 0.88 * smoothstep(0.12, 1.0, luma);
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

float3 FilmCurve(float3 hdr)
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
    return mul(outputMatrix, x);
}

#include "../Shared/Film.hlsl"
#include "../Shared/Electron.hlsl"

float4 FinalPS(FullscreenVaryings i) : SV_Target
{
    float3 scene = FilmFinish(i.uv, i.position.xy);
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
