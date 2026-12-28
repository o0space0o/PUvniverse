// Shared by the Windows and WebGL particle composites. Coordinates are physical pixels.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define frac fract
#define lerp mix
#endif

// Stagger the rows so a straight stem never falls between two whole columns.
float2 InterfaceAnchor(float2 position, float pitch)
{
    float row = floor(position.y / pitch);
    float shift = frac(row * 0.5);
    return (float2(floor(position.x / pitch - shift) + shift, row) + 0.5) * pitch;
}

float InterfaceGrain(float2 position, float2 anchor, float pitch, float seed, float time,
                     float coverage, float ink)
{
    // Let translucent glass breathe while keeping lettering and its edges steady.
    float motion = (1.0 - coverage) * (1.0 - smoothstep(0.10, 0.36, ink));
    float phase = seed * 6.2831853 + time * 1.65 * motion;
    float2 d = (position - anchor) / pitch - float2(cos(phase), sin(phase)) * 0.13;
    return 1.0 - smoothstep(0.043, 0.245, dot(d, d));
}

// Expand only colored ink. Existing black text contours and transparent gaps
// must not grow another outline when the title buttons pass over a bright star.
float3 TitleBackdrop(float3 backdrop, float3 neighbor, float footprint)
{
    float reach = smoothstep(0.02, 0.53, max(neighbor.r, max(neighbor.g, neighbor.b)));
    return backdrop * (1.0 - reach * (0.95 + 0.05 * footprint));
}

// Thin strokes retain their original mask between particle centers. The
// transparent Games surface uses this same weight for its alpha channel.
float InterfaceInkWeight(float fine, float edge)
{
    return saturate(0.29 + 0.56 * fine + 0.20 * edge);
}

float3 InterfaceInk(float3 particles, float3 backdrop, float3 pixelParticle, float4 pixel,
                    float fine, float edge, float footprint)
{
    // A one-pixel stroke needs its own coverage. Give it the same round core
    // and dimmer rim as the large particles so it stays sharp and legible.
    float weight = InterfaceInkWeight(fine, edge);
    float energy = lerp(0.91 + 0.14 * footprint, 0.87 + 0.22 * footprint, fine);
    float3 grains = lerp(backdrop, pixelParticle * energy, saturate(pixel.a));
    return saturate(lerp(particles, grains, weight));
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef frac
#undef lerp
#endif
