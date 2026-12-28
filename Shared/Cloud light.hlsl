// A sliding 5³ subset of the ordinary near-star catalogue lights the gas.
// The same keys, luminosities and spectra are evaluated at seed time and
// when drawing stars. The periodic address agrees with distanceOffset.
#ifdef GL_ES
#define uint3 uvec3
#define int3 ivec3
#define float3 vec3
#define frac fract
#endif

uint CloudLightKey(float3 cell)
{
    uint3 address = uint3(int3(cell)) & 127u;
    return ParticleKey(0x5bc11bd3u + address.x + 128u * address.y + 16384u * address.z);
}

float3 CloudLightOffset(uint key)
{
    return 0.20 + 0.60 * ParticleRandom(key + 0x62a9d9edu);
}

float CloudBrightness(float quantile)
{
    return 0.88 + 0.105 * quantile;
}

float CloudHeat(float quantile)
{
    return 0.075 + 0.925 * quantile;
}

void LightStar(uint index, float3 camera, out uint key, out float3 relative, out float fade)
{
    float3 cell = camera / 1024.0;
    float3 slot = float3(index % 5u, (index / 5u) % 5u, index / 25u) - 2.0;
    key = CloudLightKey(floor(cell) + slot);
    relative = (slot + CloudLightOffset(key) - frac(cell)) * 1024.0;
    // At replacement the closest possible old or new star is 2252.8 units away.
    fade = 1.0 - smoothstep(1880.0, 2210.0, length(relative));
}

struct CloudLight
{
    float3 direction;
    float power;
    float warmth;
};

// Henyey-Greenstein with the common 1/(4 pi) omitted. Both directions
// point toward the source along the light path, so mu = 1 is forward.
float CloudPhase(float mu, float g)
{
    float d = 1.0 + g * g - 2.0 * g * mu;
    return (1.0 - g * g) / (d * sqrt(d));
}

float CloudScattering(float mu)
{
    // A broad return lobe approximates light scattered back out of the
    // volume. Normalize once to preserve the exposure of bright edges.
    mu = clamp(mu, -1.0, 1.0);
    float light = 0.85 * CloudPhase(mu, 0.68) + 0.15 * CloudPhase(mu, -0.28);
    float peak = 0.85 * CloudPhase(1.0, 0.68) + 0.15 * CloudPhase(1.0, -0.28);
    return pow(light / peak, 0.42);
}

CloudLight IncidentStarlight(float3 world, float3 background)
{
    // The closest excluded cell is at least 0.70 units away. Taper the
    // softened inverse-square law inside that distance to keep the sum
    // continuous. Only sites with material pay for the eight lookups.
    float3 cell = world / 1024.0;
    float3 first = floor(cell - 0.5);
    float3 local = cell - first;
    CloudLight result;
    result.direction = background * 0.14;
    result.power = result.warmth = 0.0;
    for (int i = 0; i < 8; ++i)
    {
        float3 offset = float3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
        uint key = CloudLightKey(first + offset);
        float3 delta = offset + CloudLightOffset(key) - local;
        float d2 = dot(delta, delta);
        if (d2 < 0.46)
        {
            float3 source = ParticleRandom(key + 0x5bf03635u);
            float luminosity = 0.42 + 9.0 * pow(CloudBrightness(source.x), 11.0);
            float power = luminosity * 0.115 * (1.0 - smoothstep(0.06, 0.46, d2)) / (1.0 + 11.0 * d2);
            result.direction += delta * (power / sqrt(d2 + 0.008));
            result.power += power;
            result.warmth += (1.0 - 2.0 * smoothstep(0.12, 0.78, CloudHeat(source.z))) * power;
        }
    }
    result.direction /= sqrt(max(0.000001, dot(result.direction, result.direction)));
    return result;
}

#ifdef GL_ES
#undef uint3
#undef int3
#undef float3
#undef frac
#endif
