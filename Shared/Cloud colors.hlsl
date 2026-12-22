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

#ifdef GL_ES
#undef float3
#undef lerp
#endif
