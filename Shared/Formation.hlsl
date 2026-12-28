// One periodic material field in world space. A star, a cloud site and a
// distant ray sampling the same position must see the same formation.
#ifdef GL_ES
#define float3 vec3
#define float4 vec4
#define frac fract
uniform highp sampler3D Density;
vec4 DensitySample(vec3 coord) { return textureLod(Density, coord, 0.0); }
#endif

float4 DistanceNoise(float3 p)
{
    return DensitySample((frac(p / 64.0) * 64.0 + 0.5) / 65.0) - 0.5;
}

float4 SoftDensity(float3 p)
{
    float3 f = frac(p);
    return DistanceNoise(floor(p) + f * f * (3.0 - 2.0 * f));
}

float3 FormationOrigin()
{
    return 64.0 * ParticleRandom(ParticleKey(0x28b9cd53u));
}

float4 Formation(float3 world)
{
    return SoftDensity(world / 1024.0 + 2.0 * FormationOrigin());
}

#ifdef GL_ES
#undef float3
#undef float4
#undef frac
#endif
