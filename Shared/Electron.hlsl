// The same nine orbital filaments and their sparks move continuously in both
// renderers. Coordinates are relative to the music controls, in the range
// [-1, 1]. Return light and local background attenuation separately.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
#define atan2 atan
#endif

float ElectronHash(float2 p)
{
    float3 q = frac(float3(p.x, p.y, p.x) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return frac((q.x + q.y) * q.z);
}

float ElectronNoise(float2 p)
{
    float2 cell = floor(p);
    float2 f = frac(p);
    f = f * f * (3.0 - 2.0 * f);
    return lerp(lerp(ElectronHash(cell), ElectronHash(cell + float2(1.0, 0.0)), f.x),
                lerp(ElectronHash(cell + float2(0.0, 1.0)), ElectronHash(cell + float2(1.0, 1.0)), f.x), f.y);
}

float ElectronFbm(float2 p)
{
    float sum = 0.5 * ElectronNoise(p);
    p = float2(p.x * 1.87 - p.y * 0.71, p.x * 0.71 + p.y * 1.87) + float2(13.7, 4.3);
    sum += 0.25 * ElectronNoise(p);
    p = float2(p.x * 1.87 - p.y * 0.71, p.x * 0.71 + p.y * 1.87) + float2(6.1, 17.9);
    sum += 0.125 * ElectronNoise(p);
    p = float2(p.x * 1.87 - p.y * 0.71, p.x * 0.71 + p.y * 1.87) + float2(21.3, 8.7);
    sum += 0.0625 * ElectronNoise(p);
    return sum * (1.0 / 0.9375);
}

float2 ElectronRotate(float2 p, float angle)
{
    float c = cos(angle), s = sin(angle);
    return float2(p.x * c - p.y * s, p.x * s + p.y * c);
}

// Spectral ramp: deep blue, cyan, emerald, violet, magenta, amber and round again.
float3 ElectronPalette(float h)
{
    h = frac(h);
    float3 c = lerp(float3(0.04, 0.22, 1.00), float3(0.08, 0.78, 1.00), smoothstep(0.00, 0.16, h));
    c = lerp(c, float3(0.10, 0.96, 0.70), smoothstep(0.14, 0.30, h));
    c = lerp(c, float3(0.44, 0.32, 1.00), smoothstep(0.28, 0.46, h));
    c = lerp(c, float3(1.00, 0.28, 0.80), smoothstep(0.44, 0.62, h));
    c = lerp(c, float3(1.00, 0.60, 0.20), smoothstep(0.60, 0.78, h));
    c = lerp(c, float3(0.18, 0.84, 1.00), smoothstep(0.78, 0.90, h));
    return lerp(c, float3(0.04, 0.22, 1.00), smoothstep(0.90, 1.00, h));
}

float ElectronGaussian(float x)
{
    return exp(-x * x);
}

float4 ElectronField(float2 qScreen, float2 px, float4 drive, float4 tone, float4 state)
{
    float flow = drive.x, beat = drive.y, driver = drive.z, swell = drive.w;
    float bass = tone.x, mids = tone.y, treble = tone.z, brightness = tone.w;
    float spread = state.x, time = state.y;

    // The projected centre floats a few pixels in each direction while the
    // distance changes. The cloud has room to swell even at maximum drive.
    const float focal = 3.60;
    float depth = focal - 0.145 * sin(time * 0.151 + 0.7) - 0.052 * sin(time * 0.267 + 2.4);
    float2 drift = float2(
        0.061 * sin(time * 0.193 + 0.4) + 0.020 * sin(time * 0.337 + 1.9),
        0.066 * sin(time * 0.229 + 1.6) + 0.019 * sin(time * 0.293 + 0.7));
    float roll = 0.23 * sin(time * 0.127 + 0.4) + 0.11 * sin(time * 0.217 + 2.0) + 0.10 * spread;
    float2 q = qScreen - drift * (focal / depth);
    float r = length(q);
    if (r >= 0.86) return float4(0.0, 0.0, 0.0, 0.0);
    float pixel = max(px.x, px.y);
    float3 color = float3(0.0, 0.0, 0.0);

    // Three intersecting outer arms, three softer crossing filaments and
    // three smaller coils wrapped around the nucleus. Each has a permanent
    // local coordinate frame. The projected minor axis stays open for every
    // combination of audio inputs, so no arm can disappear edge-on.
#ifndef GL_ES
    [loop]
#endif
    for (int k = 0; k < 9; ++k)
    {
        float fk = float(k);
        float layer = floor(fk / 3.0);
        float arm = fk - 3.0 * layer;
        float seed = frac(fk * 0.618034 + 0.19);
        float seed2 = frac(fk * 0.414214 + 0.67);
        float dir = (k == 1 || k == 3 || k == 5 || k == 7) ? -1.0 : 1.0;
        float angle = arm * 1.047198 + layer * 0.42 + roll - 0.18
                    + 0.101 * sin(time * (0.117 + 0.036 * seed) + 4.7 * fk)
                    + 0.069 * spread * dir;
        float tilt = 0.397 + 0.165 * layer + 0.035 * seed
                   + 0.063 * sin(time * (0.153 + 0.053 * seed2) + fk * 2.5)
                   + 0.039 * spread * dir;
        float lift = dir * sqrt(1.0 - tilt * tilt);

        // Analytic ray/plane intersection. The same inverse projection gives
        // the radial footprint of one pixel, including foreshortening.
        float2 screen = ElectronRotate(q, -angle);
        float denom = focal * tilt + screen.y * lift;
        float invScale = depth * tilt / denom;
        float2 xy = float2(screen.x, screen.y / tilt) * invScale;
        float rho = length(xy);
        float radius = 0.602 - 0.123 * layer + 0.021 * seed2 + 0.026 * swell
                     + 0.007 * beat + 0.009 * sin(time * 0.277 + fk);
        if (abs(rho - radius) > 0.207) continue;

        // Advect the material around the unit circle. All noise uses these
        // closed coordinates, so a strand never changes at the polar seam.
        float2 radial = xy / rho;
        float2 material = ElectronRotate(radial, fk * 2.2 - dir *
            (time * (0.139 + seed * 0.072) + flow * (0.095 + 0.049 * seed2)));
        float2 local = material * 2.55 + float2(fk * 4.3, seed * 7.1);
        float wave = ElectronNoise(local);
        float fine = ElectronNoise(local * 3.31 + material.yx * 0.8);
        float braid = ElectronNoise(local * 6.35 + wave);
        float warp = (0.059 * (wave - 0.5) + 0.025 * (fine - 0.5) + 0.011 * (braid - 0.5))
                   * (0.82 + 0.23 * driver + 0.13 * bass);
        float span = rho - radius - warp;
        float window = 1.0 - smoothstep(0.082, 0.145, abs(span));
        if (window <= 0.0) continue;
        float z = xy.y * lift;
        float front = clamp(0.50 + z * 0.82, 0.0, 1.0);
        float2 gradient = float2(radial.x, (focal * radial.y - screen.x * lift * radial.x) / denom);
        float foot = pixel * invScale * length(gradient);
        float thread = sqrt(0.0038 * 0.0038 + 0.31 * foot * foot);

        // Narrow streams pinch together, braid apart, and pick up a fine,
        // turbulent sheath. Retain the same colour family on each arm.
        float hue = 0.096 + 0.304 * arm + layer * 0.091 + 0.056 * brightness
                  + 0.078 * material.y + 0.067 * (fine - 0.5) + 0.48 * span;
        float3 tint = ElectronPalette(hue);
        float3 hot = lerp(tint, float3(0.90, 0.96, 1.0), 0.35 + 0.22 * front);
        float pinch = 0.57 + 0.81 * fine + 0.18 * mids;
        float2 strand = material * (4.1 + 39.0 * span) + float2(seed * 15.9, seed2 * 11.7);
        float veil = ElectronFbm(strand + material.yx * (wave * 1.7));
        float vein = 1.0 - abs(2.0 * veil - 1.0);
        float grain = ElectronNoise(material * 31.0 + strand * 1.8 + float2(seed, seed2));
        float knot = smoothstep(0.22, 0.82, wave * 0.55 + braid * 0.45);
        float ribbon = ElectronGaussian(span / (0.034 * pinch));
        float spine = ElectronGaussian(span / thread);
        float split = (0.057 * (fine - 0.5) + 0.021 * (braid - 0.5)) * pinch;
        float fibres = ElectronGaussian((span + split) / thread)
                     + 0.54 * ElectronGaussian((span - split * 1.4) / thread);
        float flecks = 0.22 + 1.75 * grain * grain;
        float wisp = (0.083 + 0.83 * pow(clamp(vein, 0.0, 1.0), 5.0)) * ribbon;
        float cloud = ElectronGaussian(span / 0.065) * (0.029 + 0.174 * veil);
        float gain = (0.56 + 0.72 * front) * (1.0 + 0.18 * driver + 0.22 * mids + 0.12 * beat)
                   * (1.0 - 0.176 * layer) * window;
        float light = (0.36 + 1.54 * knot) * flecks;
        color += gain * (tint * (cloud + (wisp + 0.30 * fibres) * light)
                        + hot * spine * (0.24 + 0.88 * light));

        // Invert the angular motion to find the one spark near this pixel
        // instead of projecting all ten for every sample. Particle IDs wrap
        // exactly once around each loop. The short wake follows the same bend.
        float2 rotor = ElectronRotate(radial, 5.3 * seed - dir *
            (time * (0.32 + seed * 0.24) + flow * (0.21 + 0.13 * seed2)));
        float cycle = atan2(rotor.y, rotor.x) * 1.59154943 + 5.0;
        float id = floor(cycle);
        id -= 10.0 * floor(id * 0.1);
        float scatter = ElectronHash(float2(id, fk) + 1.6);
        float power = ElectronHash(float2(fk, id) + 5.8);
        float u = frac(cycle) - 0.5;
        float along = (u - (scatter - 0.5) * 0.38) * radius * 0.62831853 * dir;
        float across = span - 0.045 * (power - 0.5);
        float size = max(0.0040 + 0.0058 * power, 0.60 * foot);
        float tangent = pixel * invScale * length(float2(-radial.y,
            (focal * radial.x + screen.x * lift * radial.y) / denom));
        float d = across / size;
        float a = along / max(0.0040 + 0.0058 * power, 0.60 * tangent);
        float head = exp(-a * a - d * d);
        float glow = exp((-a * a - d * d) * 0.094);
        float tail = ElectronGaussian(d) * ElectronGaussian(min(a, 0.0) * 0.21 + max(a, 0.0));
        float energy = (0.58 + 1.10 * power) * (1.0 + 0.54 * treble + 0.42 * beat);
        color += gain * energy * (1.0 - smoothstep(0.35, 0.50, abs(u)))
               * (hot * (1.43 * head + 0.35 * tail) + tint * 0.19 * glow);
    }

    // The nucleus, vortex and dust share the moving origin. Differential
    // rotation winds the inner strands faster than the surrounding plasma.
    float2 mid = q * (depth / focal);
    float cr = length(mid);
    float2 core = ElectronRotate(mid, time * 0.18 + flow * 0.169 + roll);
    float2 curl = ElectronRotate(core, 0.74 * log(cr + 0.085));
    float n1 = ElectronFbm(curl * 6.7 + float2(time * 0.09, flow * 0.035));
    float n2 = ElectronFbm(curl * 16.3 + n1 * 2.1 + float2(4.5, -time * 0.15));
    float n3 = ElectronNoise(core * 39.0 + n2 * 1.4);
    float ridges = ElectronGaussian(11.0 * (n1 - 0.50)) + 0.85 * ElectronGaussian(14.0 * (n2 - 0.48));
    float vortex = (1.0 - smoothstep(0.106, 0.486, cr)) * (0.20 + 1.93 * n3 * n3);
    float3 cold = lerp(float3(0.14, 0.34, 1.0), float3(0.49, 0.90, 1.0), n2);
    float3 ice = lerp(cold, float3(0.91, 0.96, 1.0), 0.46);
    float2 whirl = ElectronRotate(curl, 2.5 * n2 + time * 0.158 + 0.086 * flow);
    float filament = ElectronGaussian(68.0 * whirl.x) + 0.54 * ElectronGaussian(90.0 * whirl.y);
    color += ice * vortex * (1.04 * ridges + 1.3 * filament) * (1.0 + 0.32 * bass + 0.16 * beat);
    // Interleaved filaments wind inward around the white nucleus.
    float2 thread = ElectronRotate(curl, 3.2 * n1 + n2 * 0.9);
    float plasma = ElectronNoise(thread * 13.2 + n1);
    float threads = ElectronGaussian(11.0 * (plasma - 0.52));
    float speckle = ElectronNoise(core * 55.0 + float2(0.7, n3 * 0.7));
    color += lerp(ice, float3(0.90, 0.82, 1.0), n2)
           * (0.32 + 2.4 * speckle * speckle) * threads * (0.4 + 0.68 * n2)
           * (1.0 - smoothstep(0.10, 0.399, cr)) * (0.70 + 0.31 * mids);
    float fog = (1.0 - smoothstep(0.06, 0.54, cr)) * (0.21 + 0.43 * n1 * n2 + 0.12 * swell);
    color += cold * fog;
    float nucleus = 0.039 + 0.008 * swell + 0.009 * beat;
    color += float3(0.40, 0.70, 1.00) * ElectronGaussian(cr / 0.155) * (0.54 + 0.28 * driver);
    color += float3(1.0, 0.99, 0.98) * ElectronGaussian(cr / nucleus) * (5.4 + 0.66 * beat);

    float dust = ElectronNoise(core * 42.0 + float2(1.7, 0.8));
    float glitter = 1.7 * pow(clamp(dust, 0.0, 1.0), 15.0) * (1.0 - smoothstep(0.22, 0.75, cr));
    color += ice * glitter * (0.83 + 0.54 * treble + 0.25 * beat);

    // Keep fine bright strands colourful at peak volume. Local attenuation
    // follows the light so there is no opaque disc behind the visualizer.
    float peak = max(color.r, max(color.g, color.b));
    float3 mapped = color / (1.0 + 0.80 * peak);
    mapped = lerp(mapped, float3(1.0, 1.0, 1.0), 0.48 * smoothstep(1.15, 5.2, peak));
    float coverage = 0.66 * (1.0 - exp(-peak * 3.8)) + 0.27 * (1.0 - smoothstep(0.13, 0.69, cr));
    return float4(mapped, coverage) * (1.0 - smoothstep(0.81, 0.86, r));
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef frac
#undef atan2
#endif
