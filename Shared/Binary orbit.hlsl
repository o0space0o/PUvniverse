// The stars and their gas use the same world plane and orbital clock.
#ifdef GL_ES
#define float3 vec3
#define lerp mix
#define frac fract
#endif

void BinaryOrbit(uint key, out float3 radial, out float3 tangent, out float speed,
                 out float separation, out float arm)
{
    float3 orbit = ParticleRandom(key + 0xd1b54a35u);
    float3 rnd = ParticleRandom(key + 0x45d9f3bu);
    float angle = kTwoPi * rnd.x;
    float z = 2.0 * rnd.y - 1.0;
    float3 a = float3(cos(angle), sin(angle), 0.0);
    float3 b = float3(-a.y * z, a.x * z, sqrt(max(1.0 - z * z, 0.0)));

    // Kepler's third law sets the rate. Keep the original multiplication
    // order in the phase so long flights retain the same star positions.
    separation = lerp(44.0, 78.0, orbit.z);
    arm = lerp(0.27, 0.50, orbit.x);
    float totalMass = 0.55 + 2.10 * frac(orbit.x * 7.31 + orbit.z * 3.17);
    float scale = pow(60.0 / separation, 1.5);
    speed = 0.34 * sqrt(totalMass) * scale;
    float phase = kTwoPi * orbit.y + cloudCenter.w * 0.34 * sqrt(totalMass) * scale;
    radial = a * cos(phase) + b * sin(phase);
    tangent = b * cos(phase) - a * sin(phase);
}

float3 SystemOffset(bool pair, uint member, uint systemKey, float span)
{
    float3 offset;
    if (pair)
    {
        float3 radial, tangent;
        float speed, separation, arm;
        BinaryOrbit(systemKey, radial, tangent, speed, separation, arm);
        offset = separation * (arm - float(member)) * radial;
    }
    else
    {
        // Cluster members sample a Plummer density profile with a finite outer envelope.
        float3 orbit = ParticleRandom(systemKey + 0xd1b54a35u);
        float3 rnd = ParticleRandom(systemKey + 0x45d9f3bu * (member + 1u));
        float angle = kTwoPi * rnd.x;
        float z = 2.0 * rnd.y - 1.0;
        float radial = sqrt(max(1.0 - z * z, 0.0));
        float u = pow(0.92 * rnd.z, 2.0 / 3.0);
        float radius = span * lerp(0.0038, 0.015, orbit.x) * sqrt(u / (1.0 - u));
        offset = radius * float3(radial * cos(angle), radial * sin(angle), z);
    }
    return offset;
}

#ifdef GL_ES
#undef float3
#undef lerp
#undef frac
#endif
