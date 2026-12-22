// Both renderers use the same material coordinates. Adjacent wisps share
// broad color bands even when the camera crosses a streaming boundary.
#ifdef GL_ES
#define float3 vec3
#define lerp mix
#endif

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

// Keep the atlas channel in the integer part and two 10-bit values in
// the fraction. Cloud sites still occupy 48 bytes at every quality level.
float CloudMaterial(float channel, float tone, float pocket)
{
    return channel + floor(tone * 1023.0 + 0.5) / 1024.0
                   + floor(pocket * 1023.0 + 0.5) / 1048576.0;
}

void ReadCloudMaterial(float material, out float tone, out float pocket)
{
    float bands = (material - floor(material)) * 1024.0;
    tone = floor(bands) / 1023.0;
    pocket = (bands - floor(bands)) * (1024.0 / 1023.0);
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
#undef float3
#undef lerp
#endif
