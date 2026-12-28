// Both renderers use the same material coordinates. Adjacent wisps share
// broad color bands even when the camera crosses a streaming boundary.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define lerp mix
#endif

// Use a single broad, smoothly interpolated material coordinate for the
// two ranges. A change to the variation slider requires no reseeding.
float RegionBand(float3 bands)
{
    return smoothstep(-0.43, 0.43, dot(bands, float3(-0.48, 0.89, 0.54)));
}

float RegionTone(float tone, float band, float variation)
{
    return clamp(tone + 0.36 * (band - 0.5) * variation, 0.0, 1.0);
}

float RegionTone(float tone, float3 bands, float variation)
{
    return RegionTone(tone, RegionBand(bands), variation);
}

float3 RegionPigment(float3 pigment, float band, float variation)
{
    float warmth = (band - 0.5) * variation;
    return pigment * (1.0 + warmth * float3(0.52, -0.07, -0.46));
}

float3 RegionPigment(float3 pigment, float3 bands, float variation)
{
    return RegionPigment(pigment, RegionBand(bands), variation);
}

float CloudTone(float3 warp, float detail, float rim)
{
    float tone = 0.5 + 0.96 * (warp.x - warp.z) + 0.56 * (warp.y - 0.5);
    return clamp(tone + 0.19 * (detail - 0.5) - 0.055 * rim, 0.0, 1.0);
}

// A broad field selects pockets in the gas, independent of the radius,
// orientation and number of particles used to draw each pocket.
float CloudPocket(float3 warp, float density, float cloud, float rim)
{
    float region = warp.y + 0.38 * (warp.x + warp.z - 1.0);
    float depth = density * (0.65 + 0.35 * max(cloud, rim));
    return smoothstep(0.52, 0.66, region) * smoothstep(0.44, 0.86, depth);
}

// Where layers meet, let the accent extend through the dense interior.
// Test both sides in material space so aligned but distant clouds do not
// trigger the effect. Empty wisps and opaque dust contribute no accent.
float CoreBlend(float pocket, float toward, float away, float cold, float dust)
{
    float overlap = smoothstep(0.30, 0.80, min(toward, away));
    return pocket * (1.0 + overlap * (1.0 - pocket)) * (1.0 - cold) * (1.0 - dust);
}

// The atlas channel leaves 22 exact fractional bits, shared between the
// local pigments, core blend and region. Each site still occupies 48 bytes.
float CloudMaterial(float channel, float tone, float pocket, float band)
{
    return channel + floor(tone * 255.0 + 0.5) / 256.0
                   + floor(pocket * 255.0 + 0.5) / 65536.0
                   + floor(band * 63.0 + 0.5) / 4194304.0;
}

void ReadCloudMaterial(float material, out float tone, out float pocket, out float band)
{
    float bands = (material - floor(material)) * 256.0;
    tone = floor(bands) / 255.0;
    bands = (bands - floor(bands)) * 256.0;
    pocket = floor(bands) / 255.0;
    band = (bands - floor(bands)) * (64.0 / 63.0);
}

// Octahedral directions fit in twelve bits per vector, including both
// hemispheres. Fold the lower half onto the corners of the square.
float PackDirection(float3 axis)
{
    axis /= max(0.000001, abs(axis.x) + abs(axis.y) + abs(axis.z));
    if (axis.z < 0.0)
        axis.xy = (1.0 - abs(axis.yx)) * (2.0 * step(float2(0.0, 0.0), axis.xy) - 1.0);
    float2 code = floor(32.0 + 31.5 * axis.xy);
    return code.x + 64.0 * code.y;
}

float3 ReadDirection(float code)
{
    float y = floor(code / 64.0);
    float2 uv = float2(code - 64.0 * y, y) * (2.0 / 63.0) - 1.0;
    float3 axis = float3(uv, 1.0 - abs(uv.x) - abs(uv.y));
    axis.xy -= sign(axis.xy) * max(0.0, -axis.z);
    return normalize(axis);
}

// A soft range from turquoise through blue and violet to rose and amber.
// Match linear luminance after scattering and before the mist composite.
// No extra light is emitted by a cold, unlit dust lane.
float3 CloudTint(float tone, float radiance)
{
    float3 pigment = lerp(float3(0.10, 0.86, 0.63), float3(0.14, 0.47, 1.00), smoothstep(0.21, 0.37, tone));
    pigment = lerp(pigment, float3(0.54, 0.26, 0.99), smoothstep(0.37, 0.53, tone));
    pigment = lerp(pigment, float3(1.00, 0.24, 0.43), smoothstep(0.53, 0.68, tone));
    pigment = lerp(pigment, float3(1.00, 0.55, 0.18), smoothstep(0.66, 0.87, tone));
    return pigment * (radiance / dot(pigment, float3(0.2126, 0.7152, 0.0722)));
}

// Blend pigments at equal luminance. When cores overlap, each contributes
// only its existing light. Fixed and custom palettes keep their own colors.
float3 CoreLight(float3 pigment, float3 body, float radiance, float tone, float localMix)
{
    float luma = dot(pigment, float3(0.2126, 0.7152, 0.0722));
    float3 fixedTint = luma > 0.001 ? pigment * (radiance / max(luma, 0.001)) : body;
    return lerp(fixedTint, CloudTint(tone, radiance), 1.45 * localMix);
}

#ifdef GL_ES
#undef float2
#undef float3
#undef lerp
#endif
