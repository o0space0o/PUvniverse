// Generates a 512 x 512 sprite atlas at startup.
// Each channel holds one procedurally sculpted wispy gas puff.

RWTexture2D<float4> Atlas : register(u0);

// Integer lattice keys give shared corners bit-identical values on both sides of
// a noise cell. Fused float multiply-adds can otherwise change the corner hash.
float LatticeValue(int2 cell)
{
    uint h = asuint(cell.x) * 0x9e3779b9u + asuint(cell.y) * 0x85ebca6bu + 0x68bc21ebu;
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    return (h >> 8) * (1.0 / 16777216.0);
}

float Noise2(float2 p)
{
    int2 i = (int2)floor(p);
    float2 f = frac(p);
    float2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = LatticeValue(i);
    float b = LatticeValue(i + int2(1, 0));
    float c = LatticeValue(i + int2(0, 1));
    float d = LatticeValue(i + int2(1, 1));
    return lerp(lerp(a, b, u.x), lerp(c, d, u.x), u.y);
}

float Fbm2(float2 p)
{
    float sum = 0.5 * Noise2(p);
    p = float2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + float2(13.7, 4.3);
    sum += 0.25 * Noise2(p);
    p = float2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + float2(6.1, 17.9);
    sum += 0.125 * Noise2(p);
    p = float2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + float2(21.3, 8.7);
    sum += 0.0625 * Noise2(p);
    return sum * (1.0 / 0.9375);
}

float2 Rotate(float2 p, float a)
{
    float s = sin(a);
    float c = cos(a);
    return float2(p.x * c - p.y * s, p.x * s + p.y * c);
}

float Puff(float2 p, float seed, float2 drift)
{
    const float r = length(p);
    const float border = 1.0 - smoothstep(0.80, 0.985, r);
    if (border <= 0.0001) return 0.0;

    // Vector domain warp bends each puff into asymmetric tendrils. The warp is purely
    // noise driven: no polar or angular terms, so puffs never form pinwheels or spirals.
    float2 q = p * 1.30 + drift + seed;
    float2 warp = float2(Fbm2(q * 0.85 + 3.1), Fbm2(q * 0.85 + 19.7)) - 0.5;
    float2 pq = Rotate(p, seed * 1.7) * 1.65 + warp * 1.90 + drift;

    float body = Fbm2(pq + seed * 0.73);
    float detail = Fbm2(pq * 2.35 + float2(seed * 1.9, 7.3));
    float wisps = Fbm2(pq * 4.6 + float2(5.3, seed));
    // Uncorrelated fine structure breaks up long contours in large nearby puffs.
    float fine = Fbm2(q * 12.7 + warp * 2.5);
    float n = body * 0.40 + detail * 0.32 + wisps * 0.16 + fine * 0.12;

    // Sheared sheets of dust break into narrower strands along the gas flow.
    // Bake the ridges into the atlas so the moving currents carry them with
    // their sites, without adding texture reads during flight.
    float2 sheet = Rotate(pq, 0.73 * seed) * float2(1.7, 5.2);
    sheet.y += 1.5 * body + 0.68 * detail + 0.24 * wisps;
    float fold = Noise2(sheet + seed * 1.41);
    float ridge = 1.0 - smoothstep(0.018, 0.22, abs(fold - 0.5));
    // A dense sheet absorbs on one flank and breaks into narrow lit
    // threads on the other. The footprint is filtered by the atlas mips.
    float split = fold + 0.28 * (wisps - 0.5) + 0.15 * (fine - 0.5);
    float seam = 1.0 - smoothstep(0.014, 0.095, abs(split - 0.36));
    float fibres = 0.88 + 0.46 * ridge - 0.28 * seam + 0.22 * (fine - 0.5);

    // A second, lower-frequency warp breaks the silhouette so no two puffs read as discs.
    float shapeWarp = Fbm2(q * 0.55 + 9.2) - 0.5;
    float core = smoothstep(0.14, 0.82, n + shapeWarp * 0.20 - 0.08 * r);
    float radial = 1.0 - smoothstep(0.06, 0.97, r + 0.41 * shapeWarp + 0.20 * (body - 0.5));
    return saturate(core * (0.31 + 0.69 * radial) * (0.82 + 0.49 * fine) * fibres * border);
}

[numthreads(8, 8, 1)]
void main(uint3 id : SV_DispatchThreadID)
{
    if (id.x >= 512 || id.y >= 512) return;
    const float2 uv = (float2(id.xy) + 0.5) / 512.0;
    const float2 p = uv * 2.0 - 1.0;

    float4 result;
    result.x = Puff(p, 3.7, float2(0.00, 0.00));
    result.y = Puff(p, 17.3, float2(1.37, -0.41));
    result.z = Puff(p, 41.9, float2(-0.62, 2.11));
    result.w = Puff(p, 73.1, float2(2.03, 1.29));
    // Store coverage so mip filtering conserves light and optical depth.
    Atlas[id.xy] = result * result;
}
