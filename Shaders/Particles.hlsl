// PUvniverse particle engine.
// The material stays with each particle as it moves.

struct CloudFrame
{
    float4 x;
    float4 y;
    float4 z;
};

cbuffer Frame : register(b0)
{
    float4 cloudCenter;   // xyz = rest center in cells, w = universe time
    float4 cloudOffset;   // xyz = material sample region, w = initialize all sites
    float4 starOffset[3]; // xyz = camera offset in layer, w = wrap period
    float4 camRight;      // xyz = right, w = aspect
    float4 camUp;         // xyz = up, w = projScaleY
    float4 camForward;    // xyz = forward, w = near
    float4 viewport;      // xy = target size in pixels, zw = inverse size
    float4 quality;       // x = density scale, y = star richness, z = pixel scale
    float4 palette[4];    // rgb = cool, pale, warm, accent; w = star tile keys
    float4 tuning;        // x = particle weight, y = size scale, z = cell size, w = star richness ceiling
    int4 counts;          // x = gas per cell, y = gas side, z = cells per axis, w = seed
    int4 counts2;         // x = gas cell count, y..w = star budgets per layer
    CloudFrame cloudFrames[7];
    float4 shutterRotation; // camera-local angle swept during the exposure
    float4 shutterTravel;   // camera-local distance traveled during the exposure
    float4 binaryCenters[32], binaryKeys[8];
};

static const float kTwoPi = 6.28318530718;
static const float3 kCloudKeyLight = float3(0.36284, 0.58457, -0.72568);

// ---------------------------------------------------------------------------
// Keep the full launch seed in integer space. Scramble site and seed on
// separate strides so adjacent seeds cannot just slide the catalog by one.
uint ParticleKey(uint site)
{
    uint key = (site * 0x9e3779b9u) ^ (uint(counts.w) * 0x27d4eb2du);
    return key ^ (key >> 16);
}

// Convert to floats only after the avalanche, keeping 24 exact bits per axis.
float3 ParticleRandom(uint key)
{
    uint3 h = key + uint3(0x9e3779b9u, 0x85ebca6bu, 0x68bc21ebu);
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    return float3((h ^ (h >> 16)) >> 8) * (1.0 / 16777216.0);
}

float3 NoiseVec(float3 p)
{
    int3 i = (int3)floor(p);
    float3 f = frac(p);
    float3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

    // Adjacent cells share exactly the same integer keys on every face.
    const uint3 stepKey = uint3(73856093u, 19349663u, 83492791u);
    const uint3 cell = uint3(i) * stepKey;
    const uint corner = ParticleKey(0x4f1bbcddu) + cell.x + cell.y + cell.z;
    float3 a = ParticleRandom(corner);
    float3 b = ParticleRandom(corner + stepKey.x);
    float3 c = ParticleRandom(corner + stepKey.y);
    float3 d = ParticleRandom(corner + stepKey.x + stepKey.y);
    float3 e = ParticleRandom(corner + stepKey.z);
    float3 g = ParticleRandom(corner + stepKey.x + stepKey.z);
    float3 h = ParticleRandom(corner + stepKey.y + stepKey.z);
    float3 k = ParticleRandom(corner + stepKey.x + stepKey.y + stepKey.z);

    float3 x00 = lerp(a, b, u.x);
    float3 x10 = lerp(c, d, u.x);
    float3 x01 = lerp(e, g, u.x);
    float3 x11 = lerp(h, k, u.x);
    return lerp(lerp(x00, x10, u.y), lerp(x01, x11, u.y), u.z);
}

float NoiseS(float3 p)
{
    return NoiseVec(p).x;
}

float Fbm3S(float3 p)
{
    float sum = 0.0;
    sum += 0.5000 * NoiseS(p);
    p = p * 2.03 + float3(17.1, 9.2, 13.7);
    sum += 0.2500 * NoiseS(p);
    p = p * 2.01 + float3(5.3, 21.7, 8.9);
    sum += 0.1250 * NoiseS(p);
    return sum * (1.0 / 0.875);
}

float Fbm4S(float3 p)
{
    float sum = 0.0;
    sum += 0.50000 * NoiseS(p);
    p = p * 2.03 + float3(17.1, 9.2, 13.7);
    sum += 0.25000 * NoiseS(p);
    p = p * 2.01 + float3(5.3, 21.7, 8.9);
    sum += 0.12500 * NoiseS(p);
    p = p * 1.99 + float3(11.9, 3.1, 27.3);
    sum += 0.06250 * NoiseS(p);
    return sum * (1.0 / 0.9375);
}

float3 Fbm3Vec(float3 p)
{
    float3 sum = 0.5 * NoiseVec(p);
    p = p * 2.03 + float3(17.1, 9.2, 13.7);
    sum += 0.25 * NoiseVec(p);
    p = p * 2.01 + float3(5.3, 21.7, 8.9);
    sum += 0.125 * NoiseVec(p);
    return sum * (1.0 / 0.875);
}

// ---------------------------------------------------------------------------
// Volumetric content generator.
// Continuous fields in world space create seamless infinite regions:
//   warp   : three-octave vector fBm domain warp
//   base   : four-octave fBm cloud body
//   detail : three-octave fBm interior texture
//   bubble : three-octave fBm ionization cavity
//   ridge  : ridged fBm (1 - |2n - 1|) for filaments and dust lanes
// Density combines gas, cavity rim and filaments; dust collects along contours.
// ---------------------------------------------------------------------------
struct Fields
{
    float density;
    float cloud;
    float detail;
    float cavity;
    float rim;
    float filament;
    float dust;
    float dustFraction;
    float coldDust;
};

Fields EvaluateFields(float3 worldInCells)
{
    const float3 q = worldInCells + float3(3.17, 1.91, 7.09);

    const float3 wt = Fbm3Vec(q * 1.12 + float3(7.3, 0.0, 0.0));
    const float3 qw = q + (wt - 0.5) * 1.42;

    const float base = Fbm4S(qw * 0.94 + 11.3);
    const float detail = Fbm3S(qw * 2.80 + (wt - 0.5) * 1.55 + 23.7);
    const float bubble = Fbm3S(q * 0.60 + 47.1);
    const float ridgeRaw = Fbm3S(qw * 1.82 + 31.9);
    const float ridge = 1.0 - abs(2.0 * ridgeRaw - 1.0);

    const float cavity = smoothstep(0.505, 0.615, bubble);
    const float rimDistance = (bubble - 0.505) / 0.030;
    const float rim = exp(-rimDistance * rimDistance);

    float cloud = smoothstep(0.405, 0.675, base + (detail - 0.5) * 0.42);
    cloud *= 1.0 - 0.94 * cavity;

    float filament = smoothstep(0.84, 0.985, ridge * (0.72 + 0.50 * detail));
    filament *= 1.0 - 0.52 * cavity;

    float density = cloud * (0.52 + 0.62 * detail);
    density += rim * (0.26 + 0.58 * filament);
    density += filament * 0.62;
    density *= 1.0 - 0.80 * cavity;
    density = saturate(density);

    const float lane = 1.0 - abs(2.0 * detail - 1.0);
    float dust = smoothstep(0.72, 0.965, lane) * smoothstep(0.40, 0.67, base) * (1.0 - 0.60 * cavity);
    dust = saturate(dust + 0.30 * filament * smoothstep(0.45, 0.66, detail));

    Fields f;
    f.density = density;
    f.cloud = cloud;
    f.detail = detail;
    f.cavity = cavity;
    f.rim = rim;
    f.filament = filament;
    f.dust = dust;
    f.dustFraction = saturate(0.10 + 0.62 * dust + 0.16 * filament);
    // Independent folded sheets can cross in front of glowing gas filaments.
    const float3 sheet = qw * float3(1.35, 3.40, 1.10) + (wt - 0.5) * 0.95;
    const float fold = Fbm3S(sheet + float3(71.8, 39.4, 18.2));
    const float coldLanes = 1.0 - smoothstep(0.027, 0.123, abs(fold - 0.49));
    const float coldBody = smoothstep(0.51, 0.685, base + 0.19 * (detail - 0.5));
    f.coldDust = coldBody * (0.14 + 0.86 * coldLanes) * (1.0 - 0.88 * cavity);
    return f;
}

float4 PaletteWeights(const Fields f)
{
    // Store the four mixing weights so changing palette preserves the material.
    const float detailTrend = smoothstep(0.45, 0.88, f.detail);
    const float accent = 0.24 * detailTrend * f.cloud;
    float4 weights = float4(1.0 - accent, 0.0, 0.0, accent);
    weights = lerp(weights, float4(0, 1, 0, 0), saturate(0.90 * f.cavity + 0.42 * f.rim));
    const float filament = saturate(1.12 * f.filament + 0.34 * f.rim);
    weights = lerp(weights, float4(0, 0, 1, 0), filament * 0.92);
    const float tips = saturate(f.filament * smoothstep(0.60, 0.92, f.detail) * 0.62 + f.rim * 0.22);
    weights = lerp(weights, float4(0, 1, 0, 0), tips);
    // A soft winner-take-most mix keeps each feature close to one palette
    // family, so complementary palette colours do not grey out where they meet.
    weights = weights * weights * weights;
    return weights / max(dot(weights, float4(1.0, 1.0, 1.0, 1.0)), 0.0001);
}

// ---------------------------------------------------------------------------
// Star field. A blackbody spectrum and a steep flux law drive each star, with
// compact gaussians for the core and analytic diffraction spikes for beacons.
// ---------------------------------------------------------------------------
float3 BlackbodySrgb(float kelvin)
{
    const float t = clamp(kelvin / 100.0, 10.0, 400.0);
    float r;
    float g;
    float b;
    if (t <= 66.0)
    {
        r = 255.0;
        g = 99.4708025861 * log(t) - 161.1195681661;
        b = t <= 19.0 ? 0.0 : 138.5177312231 * log(t - 10.0) - 305.0447927307;
    }
    else
    {
        r = 329.698727446 * pow(max(t - 60.0, 0.0001), -0.1332047592);
        g = 288.1221695283 * pow(max(t - 60.0, 0.0001), -0.0755148492);
        b = 255.0;
    }
    return saturate(float3(r, g, b) / 255.0);
}

float3 SrgbToLinear(float3 c)
{
    return pow(max(c, 0.0), 2.2);
}

float CoolStarOutburst(uint key, float3 seed, float time)
{
    // One asynchronous event slot per 96 simulated seconds. Keep both ends
    // of each slot dark so crossing a slot boundary cannot change the image.
    const float clock = time + 150.0 * seed.x;
    const float slot = floor(clock / 96.0);
    const float3 event = ParticleRandom(key + uint(slot) * 0x85ebca6bu + 0x7f4a7c15u);
    const float age = clock - 96.0 * slot - (5.0 + 54.0 * event.x);
    const float rise = lerp(2.4, 6.0, event.y);
    const float cooling = exp(-max(age - rise, 0.0) / lerp(3.5, 6.5, seed.y));
    return lerp(0.20, 0.48, event.z) * smoothstep(0.0, rise, age)
        * cooling * (1.0 - smoothstep(24.0, 30.0, age));
}

float2 ProjectShutter(float2 view, float depth, float eyeRange, float focalPixels, float pixelScale)
{
    // Differentiate the same projection used for the star. Rotation alone
    // cannot change the range, so only translation contributes to its derivative.
    const float3 ray = float3(view, depth);
    const float3 earlier = cross(shutterRotation.xyz, ray) + shutterTravel.xyz;
    const float divisor = depth + eyeRange;
    const float delta = earlier.z + dot(ray, shutterTravel.xyz) / eyeRange;
    const float2 shift = (earlier.xy - view * (delta / divisor)) * (focalPixels / divisor);
    const float extent = length(shift);
    if (extent <= 0.28 * pixelScale) return float2(0.0, 0.0);
    return shift * (smoothstep(0.28, 0.65, extent / pixelScale) * min(1.0, 4.5 * pixelScale / extent));
}

struct StarVaryings
{
    float4 position : SV_Position;
    float2 local : TEXCOORD0;
    nointerpolation float3 color : TEXCOORD1;
    nointerpolation float3 shape : TEXCOORD2; // x = peak flux, y = core sigma, z = halo scale
    nointerpolation float4 spikes : TEXCOORD3; // x = sensor reach, y = strength, z = focal scale, w = spectral spread
    nointerpolation float halfSize : TEXCOORD4;
    nointerpolation float2 incidence : TEXCOORD5; // transverse components of the unit ray in camera space
    nointerpolation float2 motion : TEXCOORD6; // earlier image position relative to the current center
    nointerpolation float kind : TEXCOORD7; // 0 = star, 1 = deep-field meteor
    nointerpolation float foreground : TEXCOORD8;
    nointerpolation float4 optics : TEXCOORD9; // x = vane sway, y = fringe slide, z = ghost breathing, w = reserve
};

// Visible meteoritic emission families. Mix them in linear light.
float3 MeteorMaterial(float u)
{
    if (u < 0.29) return float3(1.00, 0.63, 0.17); // sodium
    if (u < 0.55) return float3(0.20, 0.88, 0.64); // magnesium
    if (u < 0.79) return float3(0.50, 0.68, 1.00); // iron line blend
    if (u < 0.92) return float3(0.63, 0.41, 1.00); // ionized calcium
    return float3(0.36, 1.00, 0.38);                // nickel
}

void SetMeteorVertex(uint vertexId, uint slot, inout StarVaryings o)
{
    o.kind = 1.0;

    // Stagger the slots across the sky and hash a new trajectory every cycle.
    const uint slotKey = ParticleKey(slot + 0x632be5abu);
    const float3 schedule = ParticleRandom(slotKey);
    const float period = lerp(6.0, 13.0, schedule.x);
    const float clock = cloudCenter.w / period + schedule.y;
    const float cycle = floor(clock);
    const float age = (clock - cycle) * period;
    const uint eventKey = slotKey + uint(cycle) * 0x85ebca6bu;
    const float3 event = ParticleRandom(eventKey + 0xc13fa9a9u);
    const float duration = lerp(0.50, 1.85, event.x);
    const float wakeDuration = lerp(0.045, 0.115, event.y);
    if (age >= duration + wakeDuration) return;

    const float3 location = ParticleRandom(eventKey + 0x91e10da5u);
    const float3 flight = ParticleRandom(eventKey + 0xd192ed03u);
    const float azimuth = kTwoPi * flight.x;
    const float vertical = 2.0 * flight.y - 1.0;
    const float horizontal = sqrt(max(1.0 - vertical * vertical, 0.0));
    const float3 direction = float3(horizontal * cos(azimuth), vertical, horizontal * sin(azimuth));
    const float3 velocity = direction * lerp(1400.0, 3600.0, flight.z);

    // Reuse the distant star layer's world offset. Only the event midpoint
    // wraps. Both ends of the wake stay on the same straight 3D trajectory.
    const float span = starOffset[0].w;
    float3 midpoint = (location - 0.5) * span - starOffset[0].xyz;
    midpoint -= span * floor(midpoint / span + 0.5);
    const float3 edge = abs(midpoint);
    const float tileFade = 1.0 - smoothstep(0.42, 0.50, max(edge.x, max(edge.y, edge.z)) / span);
    if (tileFade <= 0.0001) return;
    const float3 head = midpoint + velocity * (age - 0.5 * duration);
    const float history = min(age, wakeDuration);
    const float3 tail = head - velocity * history;
    const float distance = length(head);
    if (distance <= 450.0) return;

    const float pixel = quality.z;
    const float maxLength = 30.0 * pixel;
    const float width = lerp(0.46, 0.30, smoothstep(1200.0, 5600.0, distance)) * pixel;
    const float pad = 3.0 * width + 1.5;
    const float2 projection = float2(camUp.w / camRight.w, camUp.w);
    const float headDepth = distance + dot(head, camForward.xyz);
    if (headDepth <= camForward.w) return;
    const float2 headNdc = float2(dot(head, camRight.xyz), dot(head, camUp.xyz)) * projection / headDepth;
    if (any(abs(headNdc) > 1.0 + (maxLength + pad) * viewport.zw * 2.0)) return;

    const float tailDepth = length(tail) + dot(tail, camForward.xyz);
    if (tailDepth <= camForward.w) return;
    const float2 tailNdc = float2(dot(tail, camRight.xyz), dot(tail, camUp.xyz)) * projection / tailDepth;
    const float2 delta = (tailNdc - headNdc) * viewport.xy * 0.5;
    const float projectedLength = length(delta);
    if (projectedLength <= 0.22 * pixel) return;
    // Near flybys and wide-angle edges can magnify the projected wake.
    const float ratio = projectedLength / maxLength;
    const float visibleFraction = rsqrt(1.0 + ratio * ratio);
    const float lenPx = projectedLength * visibleFraction;
    const float2 axis = delta / projectedLength;
    const float2 acrossAxis = float2(-axis.y, axis.x);
    const float along = lerp(-pad, lenPx + pad, (vertexId & 1u) != 0u ? 1.0 : 0.0);
    const float across = (vertexId & 2u) != 0u ? pad : -pad;
    const float2 offset = axis * along + acrossAxis * across;

    const float brightnessSeed = ParticleRandom(eventKey + 0xad90777du).x;
    const float distanceFade = smoothstep(450.0, 900.0, distance)
        * lerp(1.0, 0.54, smoothstep(1300.0, 6200.0, distance));
    const float directionFade = smoothstep(0.22, 0.92, projectedLength / pixel);
    const float brightness = lerp(0.52, 1.32, brightnessSeed) * tileFade * distanceFade * directionFade;
    const float3 material = MeteorMaterial(event.z);
    const float3 trace = MeteorMaterial(brightnessSeed);
    o.position = float4(headNdc + offset * viewport.zw * 2.0, 0.5, 1.0);
    o.local = float2(along, across);
    o.color = lerp(material, trace, 0.16);
    o.shape = float3(brightness, width, lenPx);
    o.spikes = float4(lerp(0.16, 0.34, flight.z), age, history, duration);
    o.incidence = float2(visibleFraction, tailDepth / headDepth);
}

// A subset of the existing candidates form loose clusters and orbiting pairs.
// All members use the same world anchor and cross the streaming boundary together.
float3 SystemOffset(bool pair, uint member, uint systemKey, float span)
{
    const float3 orbit = ParticleRandom(systemKey + 0xd1b54a35u);
    const float3 rnd = ParticleRandom(systemKey + 0x45d9f3bu * (pair ? 1u : member + 1u));
    const float angle = kTwoPi * rnd.x;
    const float z = 2.0 * rnd.y - 1.0;
    const float radial = sqrt(max(1.0 - z * z, 0.0));
    if (!pair)
    {
        // Sample a Plummer density profile with a finite outer envelope.
        const float u = pow(0.92 * rnd.z, 2.0 / 3.0);
        const float radius = span * lerp(0.0038, 0.015, orbit.x) * sqrt(u / (1.0 - u));
        return radius * float3(radial * cos(angle), radial * sin(angle), z);
    }

    // Both stars use a common plane, phase and Kepler-scaled angular speed.
    const float separation = lerp(44.0, 78.0, orbit.z);
    const float phase = kTwoPi * orbit.y + cloudCenter.w * 0.34 * pow(60.0 / separation, 1.5);
    const float3 a = float3(cos(angle), sin(angle), 0.0);
    const float3 b = float3(-a.y * z, a.x * z, radial);
    const float arm = lerp(0.27, 0.50, orbit.x) - float(member);
    return separation * arm * (a * cos(phase) + b * sin(phase));
}

StarVaryings StarVS(uint vertexId : SV_VertexID, uint instanceId : SV_InstanceID)
{
    StarVaryings o;
    o.position = float4(2.0, 2.0, 2.0, 1.0);
    o.local = float2(0.0, 0.0);
    o.color = float3(0.0, 0.0, 0.0);
    o.shape = float3(0.0, 0.0, 0.0);
    o.spikes = float4(0.0, 0.0, 1.0, 1.0);
    o.halfSize = 0.0;
    o.incidence = float2(0.0, 0.0);
    o.motion = float2(0.0, 0.0);
    o.kind = 0.0;
    o.foreground = 0.0;
    o.optics = float4(0.0, 0.0, 0.0, 0.0);

    const uint n0 = (uint)counts2.y;
    const uint n1 = (uint)counts2.z;
    const uint n2 = (uint)counts2.w;
    const uint total = n0 + n1 + n2;
    if (instanceId >= total)
    {
        SetMeteorVertex(vertexId, instanceId - total, o);
        return o;
    }

    uint layer = 0u;
    uint k = instanceId;
    if (k >= n0) { k -= n0; layer = 1u; }
    if (layer == 1u && k >= n1) { k -= n1; layer = 2u; }

    const bool cluster = layer == 0u && (k & 511u) < 64u;
    // Each surveyed pair uses two existing near-layer slots at every quality level.
    const bool pair = layer == 2u && k < 64u;
    const uint member = cluster ? k & 63u : (pair ? k & 1u : 0u);
    const float cubeSize = pair ? 5200.0 : starOffset[layer].w;
    float3 rel;
    float fade;
    uint systemKey;
    if (pair)
    {
        const uint slot = k >> 1u;
        const float4 center = binaryCenters[slot];
        if (center.w == 0.0) return o;
        systemKey = uint(binaryKeys[slot >> 2u][slot & 3u]);
        rel = center.xyz;
        fade = 1.0;
    }
    else
    {
        const uint systemIndex = ParticleKey(k - member + layer * 0xa24baed5u);
        float3 anchor = ParticleRandom(systemIndex) - starOffset[layer].xyz / cubeSize;
        const float3 wrap = floor(anchor + 0.5);
        anchor -= wrap;
        const float3 edge = abs(anchor);
        fade = 1.0 - smoothstep(0.42, 0.50, max(edge.x, max(edge.y, edge.z)));
        if (fade <= 0.00001) return o;

        // Recover the absolute tile of the anchor. Its offset, luminosity and
        // colour stay fixed through a camera rebase and change only beyond the fade.
        const uint3 cells = uint3(int3(wrap));
        const uint delta = cells.x * 73856093u + cells.y * 19349663u + cells.z * 83492791u;
        const uint tile = (uint(palette[layer].w) - delta) & 0x00ffffffu;
        systemKey = systemIndex + tile * 0x27d4eb2du;
        const float3 jitter = ParticleRandom(systemKey + 0x62a9d9edu) - 0.5;
        rel = (anchor + jitter * 0.14) * cubeSize;
    }
    const uint key = systemKey + member;
    const float3 h2 = ParticleRandom(key + 0xa24baed5u);
    const float gate = pair ? 1.0 : saturate(quality.y / max(tuning.w, 0.001)) - h2.x;
    if (gate <= 0.0) return o;
    const float gateFade = smoothstep(0.0, 0.05, gate);
    if (cluster || pair) rel += SystemOffset(pair, member, systemKey, cubeSize);
    // Stereographic projection preserves the local shape of a star field
    // even at the corners. The widest views can cross the forward hemisphere.
    const float depth = dot(rel, camForward.xyz);
    const float distanceSq = dot(rel, rel);
    const float eyeRange = sqrt(distanceSq);
    const float divisor = eyeRange + depth;
    if (eyeRange <= camForward.w || divisor <= 0.00001 * eyeRange) return o;

    const float aspect = camRight.w;
    const float projScaleY = camUp.w;
    const float pixel = quality.z;
    const float lensScale = pixel * clamp(projScaleY * 0.33725425, 0.72, 1.35);

    const float2 corner = float2((vertexId & 1u) ? 1.0 : -1.0, (vertexId & 2u) ? 1.0 : -1.0);

    // Include the longest wing (104 x 1.35 x 1.34 pixels) and shutter travel.
    const float2 view = float2(dot(rel, camRight.xyz), dot(rel, camUp.xyz));
    const float2 ndcCenter = view * float2(projScaleY / aspect, projScaleY) / divisor;
    const float limit = layer == 2u ? 193.0 : 20.0;
    if (any(abs(ndcCenter) > 1.0 + limit * pixel * viewport.zw * 2.0)) return o;

    // The richness gate depends on the system seed alone. Compensate for
    // cube corners in flux, so a change of viewing direction cannot cull a star.
    const float inverseDistance = 1.0 / eyeRange;
    // Stars inside the cloud layers see only part of the dust column.
    o.foreground = 1.0 - smoothstep(230.0, 960.0, eyeRange);
    const float3 dir = abs(rel) * inverseDistance;
    const float axisMax = max(dir.x, max(dir.y, dir.z));
    const float falloff = 0.44 / (0.135 + distanceSq / (cubeSize * cubeSize));

    // Independent stellar properties give even close pairs distinct spectra.
    const float3 h3 = ParticleRandom(key + 0xb7e15163u);
    const float3 source = ParticleRandom(key + 0x5bf03635u);
    // Select ordinary stars below the 0.935 diffraction threshold for both members.
    const float tail = pair ? lerp(0.86, 0.932, source.x) : source.x;
    float peak;
    float sigma;
    float haloScale;
    float spikeStrength = 0.0;
    float spikeHalf = 1.0;
    float spikeSpread = 1.0;
    if (layer == 0u)
    {
        peak = 0.18 + 0.85 * pow(tail, 6.0);
        sigma = (0.40 + 0.42 * pow(tail, 2.0)) * pixel;
        haloScale = sigma * 1.8;
    }
    else if (layer == 1u)
    {
        peak = 0.28 + 2.00 * pow(tail, 8.0);
        sigma = (0.46 + 0.62 * pow(tail, 2.0)) * pixel;
        haloScale = sigma * (2.0 + 0.8 * tail);
    }
    else
    {
        peak = 0.42 + 9.0 * pow(tail, 11.0);
        sigma = (0.50 + 0.95 * pow(tail, 2.0)) * pixel;
        haloScale = sigma * (2.6 + 2.2 * tail);
        // Each beacon gets its own wing length, strength and spectral spread so
        // equally bright stars do not carry identical stripes.
        spikeStrength = 0.85 * smoothstep(0.935, 0.997, tail) * lerp(0.78, 1.16, h3.y);
        spikeHalf = (14.0 + 90.0 * smoothstep(0.90, 1.0, tail)) * lensScale * lerp(0.70, 1.34, h3.x);
        spikeSpread = lerp(0.55, 1.50, h3.z);
    }

    peak *= fade * gateFade * (pair ? 1.0 : axisMax * axisMax) * falloff;

    float halfSize = max(sigma * 4.2, haloScale * 3.6);
    if (spikeStrength > 0.0001) halfSize = max(halfSize, spikeHalf);
    halfSize = max(halfSize, 1.8 * pixel);

    // Temperature from a blackbody approximation biased toward warm giants.
    const float temp = 2650.0 + 15500.0 * pow(source.z, 1.80);
    float3 tint = SrgbToLinear(BlackbodySrgb(temp));
    // Photographic chroma: boost the blackbody saturation slightly, then let a
    // minority of stars fall into lavender-violet, rose-pink and deep green
    // spectral families. Violet needs a hot continuum, rose sits on the cooler
    // half of the sequence, and the green family is dimmed toward a dark forest
    // hue between the cool and intermediate temperatures.
    const float tintLuma = dot(tint, float3(0.2126, 0.7152, 0.0722));
    tint = max(lerp(float3(tintLuma, tintLuma, tintLuma), tint, 1.34), 0.0);
    const float violetAmount = smoothstep(0.80, 0.94, source.y) * smoothstep(4200.0, 8200.0, temp);
    const float roseAmount = smoothstep(0.14, 0.05, source.y) * smoothstep(12500.0, 4800.0, temp);
    const float greenAmount = smoothstep(0.20, 0.26, source.y) * (1.0 - smoothstep(0.31, 0.37, source.y))
        * smoothstep(3000.0, 4000.0, temp) * (1.0 - smoothstep(9500.0, 12000.0, temp));
    const float3 greenTint = SrgbToLinear(float3(0.13, 0.55, 0.23));
    tint = lerp(tint, SrgbToLinear(float3(0.60, 0.44, 1.00)), 0.80 * violetAmount);
    tint = lerp(tint, SrgbToLinear(float3(1.00, 0.40, 0.72)), 0.62 * roseAmount);
    tint = lerp(tint, greenTint / max(dot(greenTint, float3(0.2126, 0.7152, 0.0722)), 0.02), 0.88 * greenAmount);
    peak *= 1.0 + 0.22 * violetAmount + 0.10 * roseAmount - 0.58 * greenAmount;
    spikeStrength *= 1.0 - 0.45 * greenAmount;
    if (spikeStrength > 0.0001 && temp < 4400.0 && h2.y < 0.65)
    {
        const float outburst = CoolStarOutburst(key, h2, cloudCenter.w);
        const float3 hotContinuum = float3(0.65, 0.76, 1.0);
        tint = (tint + outburst * hotContinuum) / (1.0 + outburst);
        peak *= 1.0 + outburst;
    }

    // The variance of a unit-width pixel is 1/12. Integrating a subpixel
    // point spread over that footprint removes the grid shimmer during flight.
    const float variance = sigma * sigma + 1.0 / 12.0;
    peak *= (sigma * sigma) / variance;
    sigma = sqrt(variance);
    float2 motion = ProjectShutter(view, depth, eyeRange, viewport.y * projScaleY * 0.5, pixel);
    float2 local = corner * halfSize;
    float2 sensor = local;
    if (spikeStrength > 0.0001)
    {
        local += 0.5 * (corner * abs(motion) + motion);
        sensor = local;
        // A live optical assembly never sits perfectly still: focus breathing
        // changes the core width, the secondary-support diffraction pattern
        // sways and its fringes slide, and the guiding point wanders by a
        // fraction of a pixel. All phases follow the simulation clock, so a
        // paused universe stays frozen while live video keeps moving.
        float phase = 6.2831853 * h3.x + dot(2.0 * view / divisor, float2(9.0, -6.5));
        float period = 2.45 + 1.05 * h3.z;
        float clock = cloudCenter.w * (6.2831853 / period) + 6.2831853 * h3.x;
        float drift = 0.63 + 0.37 * smoothstep(0.0, 1.5, length(motion) / pixel);
        float shimmer = 0.56 * sin(clock) + 0.27 * sin(1.71 * clock + 1.13 * phase) + 0.17 * sin(2.63 * clock - 0.71 * phase + 2.1);
        float focus = 1.0 + 0.115 * shimmer * drift;
        sigma *= focus;
        peak /= focus * focus;
        spikeStrength *= 1.0 + 0.34 * shimmer * drift;
        float spreadDrift = 0.66 * sin(0.83 * clock - phase) + 0.34 * sin(1.39 * clock + 1.9 * phase);
        spikeSpread *= 1.0 + 0.32 * spreadDrift * drift;
        float2 wander = float2(sin(0.83 * clock + 1.9 * phase), sin(1.07 * clock - 1.3 * phase + 2.0)) * (0.34 * pixel * drift);
        sensor += wander;
        float sway = 0.055 * (0.62 * sin(0.77 * clock + phase) + 0.38 * sin(1.29 * clock - 1.7 * phase + 1.0)) * drift;
        float slide = 0.62 * (0.60 * sin(0.93 * clock + 0.6 * phase) + 0.40 * sin(1.57 * clock - phase + 0.5)) * drift;
        float ghostBreath = 0.5 + 0.5 * sin(0.57 * clock + 2.0 * phase + 6.2831853 * h3.y);
        o.optics = float4(sway, slide, ghostBreath, 0.0);
    }
    else
    {
        // Match the second moment of the moving point spread in the vertex
        // shader. Stretch along the shutter path and conserve integrated light.
        const float gain = 1.0 / (12.0 * variance);
        const float stretch = sqrt(1.0 + dot(motion, motion) * gain);
        sensor += motion * (0.5 + dot(local, motion) * gain / (stretch + 1.0));
        peak /= stretch;
        motion = float2(0.0, 0.0);
    }
    o.position = float4(ndcCenter + sensor * viewport.zw * 2.0, 0.5, 1.0);
    o.local = local;
    o.color = tint;
    o.shape = float3(peak, sigma, haloScale);
    o.spikes = float4(spikeHalf, spikeStrength, lensScale, spikeSpread);
    o.halfSize = halfSize;
    o.incidence = view * inverseDistance;
    o.motion = motion;
    return o;
}

float2 PupilSinc(float2 x)
{
    const float2 a = max(abs(x), 0.0001);
    return sin(a) / a;
}

float VaneBand(float2 p, float pixelContrast, float slide)
{
    // Each opposing vane pair spans radii 0.21 to 1.0 in the annular pupil.
    // Its Fourier amplitude is sinc along and across the vane, with a cosine
    // for the separation between the two segments. Work in intensity at the sensor.
    // A wavefront tilt shifts the fringe terms without moving the pupil envelope.
    const float2 along = p * 0.0638 + float2(slide, -0.83 * slide); // 2.2 radians/reference pixel, vane width = 0.029 diameters
    const float2 across = p.yx;
    const float2 slit = PupilSinc(0.869 * across);
    const float2 phase = 2.662 * across + float2(slide * 1.35, -slide * 1.05);
    const float2 coherence = 0.5 + 0.5 * pixelContrast * cos(phase) * PupilSinc(0.20 * phase);

    // Integrate the cosine numerator of sinc squared over a 40% wavenumber
    // band. The bandwidth fills the monochromatic nulls as the wings fade.
    const float2 extent = max(abs(along), 0.025);
    const float2 fringes = 1.0 - cos(2.0 * extent) * PupilSinc(0.40 * extent);
    const float2 envelope = fringes / (2.0266667 * extent * extent);
    const float2 cutoff = 1.0 - smoothstep(3.0, 5.0, abs(across));
    return dot(slit * slit * coherence * envelope, cutoff);
}

float3 DeepFieldDiffraction(float2 p, float2 incidence, float footprint, float spread, float sway, float slide)
{
    const float fieldSq = dot(incidence, incidence);
    // The vane axes stay straight on the sensor, with a slow optical sway
    // that rotates the whole striped pattern around the star.
    const float2 baseAxis = float2(0.9781476, 0.2079117);
    const float cs = cos(sway);
    const float sn = sin(sway);
    const float2 axis = float2(baseAxis.x * cs - baseAxis.y * sn, baseAxis.x * sn + baseAxis.y * cs);
    const float2 across = float2(-axis.y, axis.x);
    const float2 q = float2(dot(p, axis), dot(p, across));
    if (min(abs(q.x), abs(q.y)) > 6.4) return float3(0.0, 0.0, 0.0);

    // Wavelength dilates the pupil image. Residual lateral color moves it
    // radially by a fraction of a pixel, with zero displacement on axis, so
    // off-axis beacons show separated spectral fringes along each vane.
    const float2 lateral = (2.9 * spread) * fieldSq * float2(dot(incidence, axis), dot(incidence, across));
    const float sensorPhase = 1.331 * footprint;
    const float3 wavelengths = float3(1.0 + 0.17 * spread, 1.0, 1.0 - 0.16 * spread);
    const float3 pixelPhase = min(sensorPhase / wavelengths, 3.14159265);
    // The detector's charge spread damps the narrow interference fringes.
    const float3 diffusion = 1.331 / wavelengths;
    const float3 contrast = sin(pixelPhase) / pixelPhase * exp(-0.5 * diffusion * diffusion);
    const float green = VaneBand(q, contrast.g, slide);
    const float red = VaneBand((q - 0.18 * lateral) / wavelengths.r, contrast.r, slide);
    const float blue = VaneBand((q + 0.17 * lateral) / wavelengths.b, contrast.b, slide);
    const float3 band = lerp(float3(green, green, green), float3(red, green, blue),
                             saturate(0.38 + 0.22 * spread));
    return band * (1.0 - 0.52 * fieldSq);
}

float3 StarSensorSample(float2 p, StarVaryings i)
{
    const float halfSize = max(i.halfSize, 0.001);
    const float2 norm = p / halfSize;
    const float border = saturate(1.0 - dot(norm, norm));
    const float window = border * border;

    const float peak = i.shape.x;
    const float sigma = max(i.shape.y, 0.001);
    const float haloScale = max(i.shape.z, 0.001);
    const float r2 = dot(p, p);
    const float r = sqrt(r2);

    const float core = exp(-r2 / (2.0 * sigma * sigma));
    const float halo = exp(-r / haloScale);
    const float haloWide = exp(-r / (haloScale * 2.6));

    // The wider aureole leans toward the blue end because short wavelengths
    // scatter more in the optics, as in a real camera glare.
    const float3 scattering = lerp(i.color, float3(0.55, 0.68, 1.0), 0.32);

    float3 c = i.color * (peak * core);
    c += i.color * (peak * 0.040 * halo) * window;
    c += scattering * (peak * 0.018 * haloWide) * window;

    if (i.spikes.y > 0.0001 && r < i.spikes.x)
    {
        const float flareWindow = 1.0 - smoothstep(0.56 * i.spikes.x, i.spikes.x, r);
        const float2 offset = p / i.spikes.z;
        const float3 flare = DeepFieldDiffraction(offset, i.incidence, 1.0 / i.spikes.z, i.spikes.w, i.optics.x, i.optics.y);
        // Push the wing tint past the star's core color; the blackbody base
        // keeps cool stars amber and hot stars blue-white while the spread
        // controls how strongly the bands separate along each vane.
        const float wingLuma = dot(i.color, float3(0.2126, 0.7152, 0.0722));
        const float3 wingTint = max(lerp(float3(wingLuma, wingLuma, wingLuma), i.color, 1.45), 0.0);
        c += wingTint * (peak * i.spikes.y * 0.105 * flareWindow * flareWindow) * flare;

        // A soft internal reflection sits on the optical-axis side of the star.
        // The channel offsets follow the incident ray and converge at field center,
        // and the reflection breathes as the lens assembly settles.
        float2 separation = i.incidence * min(0.45 * i.spikes.x / i.spikes.z, 27.0) * (1.0 + 0.18 * (i.optics.z - 0.5));
        float2 ghost = offset + separation * (0.86 + 0.14 * i.spikes.w);
        float2 fringe = separation * (0.074 * i.spikes.w);
        float2 red = ghost - fringe;
        float2 blue = ghost + fringe;
        float width = 1.4 + 0.14 * length(separation) + 0.35 * i.optics.z;
        float3 reflection = exp(float3(dot(red, red), dot(ghost, ghost), dot(blue, blue)) * (-0.5 / (width * width)));
        c += i.color * reflection * (peak * i.spikes.y * flareWindow * (0.040 + 0.010 * i.optics.z) * dot(i.incidence, i.incidence));
    }

    return max(c, 0.0);
}

float MeteorEnvelope(float life)
{
    return smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.68, 1.0, life));
}

float3 MeteorSample(float2 local, float3 color, float3 shape, float4 wake, float2 projection)
{
    const float width = shape.y;
    const float s = saturate(local.x / shape.z);
    const float projectedFraction = s * projection.x;
    // Interpolate the projection divisor along this short wake for emission time.
    const float delay = wake.z * projectedFraction / lerp(projection.y, 1.0, projectedFraction);
    const float pastEmission = MeteorEnvelope((wake.y - delay) / wake.w);
    const float cooling = exp(-delay / 0.042);
    const float taper = 1.0 - smoothstep(0.25, 1.0, s);
    const float trail = pastEmission * cooling * taper * smoothstep(-width, width, local.x);
    const float head = MeteorEnvelope(wake.y / wake.w)
        * exp(-0.5 * local.x * local.x / (1.9 * width * width));

    // Integrate the narrow profile over a sensor pixel to keep it visible
    // while it moves across pixel boundaries.
    const float sigma = width * lerp(1.0, 0.56, s);
    const float inverseSpread = rsqrt(sigma * sigma + 0.08333333);
    const float across = local.y * inverseSpread;
    const float filament = sigma * inverseSpread * exp(-0.5 * across * across);
    const float halo = 0.075 * exp(-0.13 * across * across) * (head + trail);
    const float3 hot = lerp(color, float3(1.0, 0.96, 0.88), wake.x);
    const float3 coolingColor = lerp(color, hot, cooling);
    return shape.x * (filament * (coolingColor * trail + hot * head) + color * halo);
}

float4 StarLight(float3 light, float foreground)
{
    // Store foreground luminance in the additive star buffer's alpha channel.
    return float4(light, foreground * dot(light, float3(0.2126, 0.7152, 0.0722)));
}

float4 StarPS(StarVaryings i) : SV_Target
{
    [branch]
    if (i.kind > 0.5) return float4(MeteorSample(i.local, i.color, i.shape, i.spikes, i.incidence), 0.0);

    const float3 current = StarSensorSample(i.local, i);
    [branch]
    if (dot(i.motion, i.motion) <= 0.0001) return StarLight(current, i.foreground);

    // Simpson integration across the open shutter preserves total light.
    const float3 middle = StarSensorSample(i.local - 0.5 * i.motion, i);
    const float3 earlier = StarSensorSample(i.local - i.motion, i);
    return StarLight((current + 4.0 * middle + earlier) / 6.0, i.foreground);
}

// ---------------------------------------------------------------------------
// Persistent gas and dust. SeedClouds runs at initialization, on quality changes
// and after long trips. The vertex and pixel shaders only transport material.
// ---------------------------------------------------------------------------
struct CloudSite
{
    float4 geometry;  // xyz = rest position relative to the starting eye, w = radius
    float4 weights;   // emission in the four palette colors
    float4 light;     // white emission, dust optical depth, orientation, mask index + half cold dust
};

RWStructuredBuffer<CloudSite> CloudOutput : register(u0);
StructuredBuffer<CloudSite> CloudSites : register(t1);

float3 Turn(CloudFrame frame, float3 v)
{
    return float3(dot(frame.x.xyz, v), dot(frame.y.xyz, v), dot(frame.z.xyz, v));
}

uint Stratum(float distance)
{
    return min(6u, (uint)(max(0.0, distance - 200.0) / 140.0));
}

float3 Transport(float3 rest, float distance, CloudFrame frame)
{
    // Broad waves carry neighboring wisps together along all three world axes.
    // Stronger motion in the inner strata gives visible incoming and lateral flow.
    const float t = cloudCenter.w;
    const float3 p = rest / tuning.z;
    const float inner = 1.0 - smoothstep(410.0, 1060.0, distance);
    float3 drift = (24.0 + 56.0 * inner) * sin(3.2 * p.yzx + 2.4 * p.zxy + t * float3(0.14, -0.12, 0.16));
    drift += (9.0 + 15.0 * inner) * sin(10.3 * p.zxy - 6.4 * p.yzx + t * float3(-0.27, 0.32, 0.24) + 1.7);
    drift += 5.5 * sin(25.6 * p.yzx + 19.5 * p.zxy + t * float3(0.73, 0.56, -0.68) + 3.1);
    return Turn(frame, rest + drift) + float3(frame.x.w, frame.y.w, frame.z.w);
}

// Colliding cloud currents. Rest-space lattice sites host pair events on a long
// staggered cycle: two localized clumps condense, drift together along their
// eased paths, fuse at the contact point and coast on with the combined
// momentum and a shared spin. Only the displacement field is stored, so a
// setting change or pause keeps every cloud in place.
struct MergeFlow
{
    float3 displacement;
    float compress;
    float condense;
};
static const float kMergeChance = 0.90;
static const float kMergeStart = 0.04;
static const float kMergeIn = 0.02;
static const float kMergeInEnd = 0.10;
static const float kMergeCollide = 0.34;
static const float kMergeEnd = 0.54;
static const float kMergeFade = 0.50;
static const float kMergeGone = 0.68;
static const float kMergeCoast = 0.10;

float3 RotateAxis(float3 v, float3 axis, float angle)
{
    const float s = sin(angle);
    const float c = cos(angle);
    return v * c + cross(axis, v) * s + axis * (dot(axis, v) * (1.0 - c));
}

float MergeKernel(float d2, float invR2)
{
    const float x = saturate(1.0 - d2 * invR2);
    return x * x;
}

MergeFlow MergeCurrents(float3 rest)
{
    MergeFlow flow = (MergeFlow)0;
    float3 pull = float3(0.0, 0.0, 0.0);
    float coverSum = 0.0;
    float compress = 0.0;
    float3 q = rest / tuning.z;
    const float t = cloudCenter.w;
    const int3 base = (int3)floor(q);
    for (int i = 0; i < 8; i++)
    {
        const float3 nf = float3(base + int3(i & 1, (i >> 1) & 1, i >> 2));
        // Face and edge lattice anchors ring the observer from 700 to 990 units.
        const float anchor2 = dot(nf, nf);
        if (anchor2 < 0.25 || anchor2 > 2.56) continue;
        // Every kernel lies inside 0.90 cells of its anchor.
        if (dot(q - nf, q - nf) > 0.90) continue;
        const uint anchor = uint(dot(nf, float3(1.0, 3.0, 9.0)) + 13.0);
        const uint anchorKey = ParticleKey(0xb5297a4du + anchor);
        const float3 ha = ParticleRandom(anchorKey);
        if (ha.x >= kMergeChance) continue;
        const float period = lerp(64.0, 112.0, ha.y);
        const float clock = t / period + ha.z;
        const float cycle = floor(clock);
        const float u = clock - cycle;
        if (u <= kMergeIn || u >= kMergeGone) continue;

        const uint eventKey = anchorKey + uint(cycle) * 0x85ebca6bu;
        const float3 h1 = ParticleRandom(eventKey + 0xd1b54a35u);
        const float3 h2 = ParticleRandom(eventKey + 0x9e3779b9u);
        const float3 h3 = ParticleRandom(eventKey + 0x94d049bbu);

        const float za = 2.0 * h1.x - 1.0;
        const float ra = sqrt(max(1.0 - za * za, 0.0));
        const float pa = kTwoPi * h1.y;
        const float3 uA = float3(ra * cos(pa), za, ra * sin(pa));
        // The two currents meet within 100 degrees of head-on.
        const float cosT = lerp(-0.966, -0.20, h1.z);
        const float sinT = sqrt(max(1.0 - cosT * cosT, 0.0));
        const float3 helper = abs(uA.y) < 0.9 ? float3(0.0, 1.0, 0.0) : float3(1.0, 0.0, 0.0);
        const float3 p1 = normalize(cross(uA, helper));
        const float3 p2 = cross(uA, p1);
        const float phiB = kTwoPi * h2.x;
        const float3 uB = uA * cosT + (p1 * cos(phiB) + p2 * sin(phiB)) * sinT;

        const float3 c = nf + (h1.zxy - 0.5) * 0.12;
        const float dA = lerp(0.40, 0.52, h2.y);
        const float dB = lerp(0.40, 0.52, h2.z);
        const float3 a0 = c - uA * dA;
        const float3 b0 = c - uB * dB;
        const float rA = lerp(0.20, 0.27, h3.x);
        const float rB = lerp(0.20, 0.27, h3.y);
        const float mA = rA * rA * rA;
        const float mB = rB * rB * rB;
        const float invM = 1.0 / (mA + mB);
        const float gain = 2.0 / (kMergeCollide - kMergeStart);
        const float3 vM = ((c - a0) * mA + (c - b0) * mB) * (gain * invM);
        const float3 cM = c + vM * kMergeCoast;
        const float rM = pow(mA + mB, 1.0 / 3.0);

        // Keep both source kernels inside the seeded shell, the clumps clear
        // of the camera and the merged drift inside the cloud volume.
        const float a2 = dot(a0, a0);
        const float b2 = dot(b0, b0);
        const float farA = 1.886 - rA;
        const float farB = 1.886 - rB;
        if (a2 < (0.30 + rA) * (0.30 + rA) || a2 > farA * farA) continue;
        if (b2 < (0.30 + rB) * (0.30 + rB) || b2 > farB * farB) continue;
        const float c2 = dot(c, c);
        const float projA = dot(c, uA);
        const float projB = dot(c, uB);
        const float sa = clamp(projA, 0.0, dA);
        const float sb = clamp(projB, 0.0, dB);
        const float nearA = 0.46 + rA;
        const float nearB = 0.46 + rB;
        if (c2 - 2.0 * sa * projA + sa * sa < nearA * nearA) continue;
        if (c2 - 2.0 * sb * projB + sb * sb < nearB * nearB) continue;
        const float v2 = dot(vM, vM);
        const float pm = dot(c, vM);
        const float sm = clamp(-pm / max(v2, 1.0e-6), 0.0, kMergeCoast);
        const float nearM = 0.46 + rM;
        if (c2 + 2.0 * sm * pm + sm * sm * v2 < nearM * nearM) continue;
        const float farM = 1.886 - rM;
        if (dot(cM, cM) > farM * farM) continue;

        const float3 da = q - a0;
        const float3 db = q - b0;
        const float wA = MergeKernel(dot(da, da), 1.0 / (rA * rA));
        const float wB = MergeKernel(dot(db, db), 1.0 / (rB * rB));
        const float wSum = wA + wB;
        if (wSum <= 0.0) continue;

        const float p = saturate((u - kMergeStart) / (kMergeCollide - kMergeStart));
        const float ease = p * p;
        const float qm = saturate((u - kMergeCollide) / (kMergeEnd - kMergeCollide));
        const float turnM = qm * (2.0 - qm);
        const float3 coast = vM * (kMergeCoast * turnM);
        const bool merged = u >= kMergeCollide;
        const float3 centerA = merged ? c + coast : a0 + (c - a0) * ease;
        const float3 centerB = merged ? c + coast : b0 + (c - b0) * ease;

        const float spinA = lerp(-1.25, 1.25, h3.z);
        const float spinB = lerp(-1.25, 1.25, frac(h3.x * 7.31 + h3.z * 3.17));
        const float spinM = (mA * spinA + mB * spinB) * invM + (h2.x - 0.5) * 1.1;
        const float zc = 2.0 * h2.y - 1.0;
        const float rc = sqrt(max(1.0 - zc * zc, 0.0));
        const float pc = kTwoPi * h2.z;
        const float3 axis = float3(rc * cos(pc), zc, rc * sin(pc));
        const float angleA = spinA * p + spinM * turnM;
        const float angleB = spinB * p + spinM * turnM;

        const float env = smoothstep(kMergeIn, kMergeInEnd, u) * (1.0 - smoothstep(kMergeFade, kMergeGone, u));
        const float swell = smoothstep(kMergeCollide, kMergeCollide + 0.10, u);
        const float3 rotA = RotateAxis(da, axis, angleA) * lerp(1.0, rM / rA, swell);
        const float3 rotB = RotateAxis(db, axis, angleB) * lerp(1.0, rM / rB, swell);
        const float3 dispA = centerA + rotA - q;
        const float3 dispB = centerB + rotB - q;
        // Blend overlapping kernels so touching clumps read as one flow.
        const float3 target = (wA * dispA + wB * dispB) / wSum;
        const float cover = env * min(wSum, 1.0);
        pull += cover * target;
        coverSum += cover;

        // Leading faces compress where the clumps meet: the seam brightens and
        // gathers dust, then coasts with the merged cloud.
        const float pulse = smoothstep(kMergeCollide - 0.03, kMergeCollide + 0.04, u) * (1.0 - smoothstep(0.44, kMergeGone, u));
        const float faceA = smoothstep(0.05, 0.75, dot(da, uA) / rA);
        const float faceB = smoothstep(0.05, 0.75, dot(db, uB) / rB);
        compress += env * pulse * max(wA * faceA, wB * faceB) * 3.2;
    }
    // The displacement is returned in rest units, matching the seeded positions.
    flow.displacement = pull / max(1.0, coverSum) * tuning.z;
    flow.compress = min(compress, 1.0);
    flow.condense = min(coverSum, 1.0);
    return flow;
}

[numthreads(64, 1, 1)]
void SeedClouds(uint3 thread : SV_DispatchThreadID)
{
    const uint instanceId = thread.x;
    const uint perCell = (uint)counts.x;
    const uint side = (uint)counts.y;
    const uint span = (uint)counts.z;
    const uint cellIndex = instanceId / perCell;
    const uint particleId = instanceId - cellIndex * perCell;
    if (cellIndex >= (uint)counts2.x) return;

    const uint3 lattice = uint3(particleId % side, (particleId / side) % side, particleId / (side * side));
    const float3 site = (float3(lattice) + 0.5) / side;
    int3 worldCell = int3(cellIndex % span, (cellIndex / span) % span, cellIndex / (span * span));
    worldCell -= (int)span * (int3)floor((float3(worldCell) + site - cloudCenter.xyz) / span + 0.5);
    const uint3 key = asuint(worldCell) * uint3(73856093u, 19349663u, 83492791u);
    const uint id = ParticleKey(key.x + key.y + key.z + particleId * 0x85ebca6bu + 0x3c6ef372u);
    const float3 jitter = ParticleRandom(id);
    const float3 rnd = ParticleRandom(id + 0x1b56c4e9u);
    const float3 material = float3(worldCell) + (float3(lattice) + jitter) / side;
    const float3 rest = (material - cloudCenter.xyz) * tuning.z;
    const float distance = length(rest);
    CloudSite result = (CloudSite)0;
    if (distance < 200.0 || distance >= 1320.0)
    {
        CloudOutput[instanceId] = result;
        return;
    }

    // Include the maximum merger and nearby wisp scale in the quad's bound.
    // Only resample material fully behind the observer.
    if (cloudOffset.w == 0.0)
    {
        const CloudFrame frame = cloudFrames[Stratum(distance)];
        const MergeFlow merge = MergeCurrents(rest);
        const float3 rel = Transport(rest, distance, frame) + Turn(frame, merge.displacement);
        // Allow for the widest visible corner and a full nearby cloud quad.
        // Its projected half diagonal is at most sqrt(2) / 2 before scaling.
        const float depth = dot(rel, camForward.xyz);
        const float eyeRange = length(rel);
        const float bound = length(float2(camRight.w, 1.0)) / camUp.w + 0.71;
        if (depth >= 0.0 || (eyeRange + depth) * (1.0 + bound * bound) >= 2.0 * eyeRange) return;
    }

    const float3 field = material + cloudOffset.xyz;
    const Fields f = EvaluateFields(field);
    float radius = lerp(20.0, 56.0, pow(max(rnd.y, 0.0), 2.1)) * tuning.y;
    radius *= 1.0 + 0.85 * saturate((rnd.z - 0.925) / 0.075);
    radius = min(radius * (0.82 + 0.36 * f.cloud), 0.18 * distance);
    const float column = Stratum(distance) == 6u ? 0.44 : 1.0;
    const float weight = max(f.density, 0.64 * f.coldDust) * tuning.x * (32.0 / radius) * column;
    if (weight < 0.00005)
    {
        CloudOutput[instanceId] = result;
        return;
    }

    // Directional starlight baked in material space: the face toward the key
    // light passes more gas than the shadowed side, so each clump reads as a
    // lit volume while it drifts with the currents.
    const float3 lightStep = kCloudKeyLight * 0.34;
    const Fields toward = EvaluateFields(field + lightStep);
    const Fields away = EvaluateFields(field - lightStep);
    const float facing = saturate(0.5 + 1.60 * (away.density - toward.density));
    const float selfShadow = exp(-1.15 * (toward.density + 0.50 * toward.filament));
    const float illumination = 0.12 + (0.62 + 0.80 * facing) * selfShadow;

    const float3 grain = ParticleRandom(id + 0x243f6a89u);
    const float threshold = grain.x;
    const float dust = smoothstep(threshold - 0.16, threshold + 0.16, f.dustFraction);
    const float opacity = (0.075 + 0.44 * f.dust + 0.060 * f.filament) * (0.75 + 0.55 * jitter.z);
    const float emission = 0.030 + 0.078 * f.density + 0.520 * f.rim + 0.270 * f.filament + 0.060 * f.cavity;
    const float coldCore = smoothstep(0.12, 0.72, f.coldDust);
    const float radiance = emission * (1.0 - dust) * (1.0 - 0.94 * coldCore) * weight * (0.86 + 0.28 * grain.y) * illumination;
    const float heat = saturate(f.rim * 0.62 + f.filament * 0.62 + f.cavity * 0.32);
    result.geometry = float4(rest, radius);
    result.weights = PaletteWeights(f) * radiance;
    result.light = float4(0.30 * heat * heat * (0.65 + 0.35 * f.detail) * radiance,
                          (opacity * dust + 1.65 * f.coldDust) * weight,
                          rnd.x * kTwoPi, floor(grain.z * 4.0) + 0.5 * f.coldDust);
    CloudOutput[instanceId] = result;
}

struct GasVaryings
{
    float4 position : SV_Position;
    float2 local : TEXCOORD0;
    nointerpolation float4 color : TEXCOORD1;
    nointerpolation uint spriteChannel : TEXCOORD2;
    nointerpolation float4 currents : TEXCOORD3;
    nointerpolation float4 core : TEXCOORD4;  // rgb = primary core emission, a = core blend strength
    nointerpolation float4 core2 : TEXCOORD5; // rgb = secondary core emission, a = marbling phase
};

float3 ToView(float3 v)
{
    return float3(dot(v, camRight.xyz), dot(v, camUp.xyz), dot(v, camForward.xyz));
}

GasVaryings GasVS(uint vertexId : SV_VertexID, uint instanceId : SV_InstanceID)
{
    GasVaryings o = (GasVaryings)0;
    o.position = float4(2.0, 2.0, 0.5, 1.0);
    const CloudSite site = CloudSites[instanceId];
    const float radius = site.geometry.w;
    if (radius == 0.0) return o;

    const float3 rest = site.geometry.xyz;
    const float distance = length(rest);
    const CloudFrame frame = cloudFrames[Stratum(distance)];
    const MergeFlow merge = MergeCurrents(rest);
    const float3 rel = Transport(rest, distance, frame) + Turn(frame, merge.displacement);
    const float3 view = ToView(rel);
    const float2 projection = float2(camUp.w / camRight.w, camUp.w);
    // The two pairs of shears can move a texel by up to sqrt(2) * (0.052 + 0.023).
    // The mask ends at 0.985, so 1.10 includes all moving wisps at the corners.
    const float eyeRange = length(rel);
    const float mist = 1.0 - smoothstep(105.0, 330.0, eyeRange);
    const float extent = 1.10 * radius * (1.0 + 0.22 * merge.condense + 0.12 * merge.compress) * (1.0 + 0.22 * mist);
    // Fade before a passing wisp could grow to cover the lens.
    const float clearance = smoothstep(max(35.0, 2.0 * extent), max(108.0, 3.8 * extent), eyeRange);
    if (clearance <= 0.0) return o;
    const float divisor = eyeRange + view.z;
    if (divisor <= 0.00001 * eyeRange) return o;
    const float2 center = view.xy / divisor;
    // Bound the apparent size beyond 90 degrees so a patch near the rear
    // pole cannot wrap back into the image on an ultrawide display.
    const float scale = extent / max(divisor, eyeRange);
    const float2 limit = 1.0 + 1.415 * scale * projection;
    if (any(abs(center) * projection > limit)) return o;

    // Carry a material tangent with the site. Turning the camera projects the
    // same patch from another angle without rotating the texture on screen.
    const float3 n = normalize(rest);
    const float3 axis = abs(n.y) < 0.90 ? float3(0, 1, 0) : float3(1, 0, 0);
    const float3 u = normalize(cross(axis, n));
    const float angle = site.light.z;
    const float3 tangent = Turn(frame, u * cos(angle) + cross(n, u) * sin(angle));
    const float3 dir = rel / eyeRange;
    const float3 up = normalize(cross(dir, tangent));
    const float3 right = cross(up, dir);
    const float2 corner = float2((vertexId & 1u) ? 1.0 : -1.0, (vertexId & 2u) ? 1.0 : -1.0);
    // Transport the tangent basis to the sensor. Both axes retain the same
    // scale and all four corners share one depth, avoiding diagonal seams.
    const float3 offset = ToView(right * corner.x + up * corner.y);
    const float2 planeOffset = offset.xy - center * offset.z;
    o.position = float4((center + planeOffset * scale) * projection, 0.5, 1.0);
    o.local = corner * 1.10;
    const float3 emission = palette[0].rgb * site.weights.x + palette[1].rgb * site.weights.y
                          + palette[2].rgb * site.weights.z + palette[3].rgb * site.weights.w
                          + float3(0.78, 0.86, 1.0) * site.light.x;
    // Cold dust gains opacity as it condenses, with little seed glow.
    const float3 glowTint = palette[0].rgb * 0.48 + palette[1].rgb * 0.24
                          + palette[2].rgb * 0.19 + palette[3].rgb * 0.09;
    const float seedGlow = 0.050 * (merge.condense + 0.8 * merge.compress) * tuning.x * (32.0 / radius);
    const float glow = seedGlow * (1.0 - 1.88 * frac(site.light.w));
    const float3 mergedEmission = emission * (1.0 + 1.00 * merge.condense + 0.75 * merge.compress) + glowTint * glow;
    // Single scattering with a Henyey-Greenstein phase: looking toward the
    // key light brightens the wisps on their lit faces and adds a soft
    // forward-scattered halo, the visual cue of a volume rather than a decal.
    const float anisotropy = 0.62;
    const float cosLight = dot(dir, kCloudKeyLight);
    const float phaseDenominator = max(1.0 + anisotropy * anisotropy - 2.0 * anisotropy * cosLight, 0.05);
    const float phase = (1.0 - anisotropy * anisotropy) / (phaseDenominator * sqrt(phaseDenominator));
    const float phasePeak = (1.0 + anisotropy) / ((1.0 - anisotropy) * (1.0 - anisotropy));
    // Compress the forward lobe into a bounded photographic response: about
    // 0.86 away from the light up to 1.52 toward it, plus a soft halo.
    const float forward = pow(saturate(phase / phasePeak), 0.42);
    const float3 scatterTint = palette[1].rgb * 0.55 + palette[0].rgb * 0.30 + palette[2].rgb * 0.15;
    const float mergedLuma = dot(mergedEmission, float3(0.2126, 0.7152, 0.0722));
    const float3 litEmission = mergedEmission * (0.74 + 0.78 * forward) + scatterTint * (mergedLuma * 0.34 * forward * forward);
    const float dustDepth = site.light.y * (1.0 + 2.00 * merge.condense + 1.00 * merge.compress);
    const float radiance = dot(litEmission, float3(0.2126, 0.7152, 0.0722));
    const float3 closeEmission = lerp(litEmission, radiance * float3(0.84, 0.92, 1.0), 0.52 * mist);
    // Some clouds carry a multicolor core: the dense heart of the puff marries
    // two different palette families, chosen per site, while the wisps at its
    // edge keep the body colour. Dust clumps gain glowing multicolor cores too.
    const float coreHash = frac(site.light.z * 1.173 + site.geometry.w * 0.219);
    const float coreStrength = min(0.90 * smoothstep(0.22, 0.72, coreHash) * (1.0 + 0.35 * merge.compress), 1.0);
    const float selectHash = frac(site.light.z * 2.710 + site.geometry.w * 0.613);
    float3 coreTint;
    float3 coreTint2;
    if (selectHash < 0.34) { coreTint = palette[1].rgb; coreTint2 = palette[3].rgb; }
    else if (selectHash < 0.62) { coreTint = palette[2].rgb; coreTint2 = palette[3].rgb; }
    else if (selectHash < 0.84) { coreTint = palette[3].rgb; coreTint2 = palette[1].rgb; }
    else { coreTint = palette[1].rgb; coreTint2 = palette[0].rgb; }
    const float3 lumaWeights = float3(0.2126, 0.7152, 0.0722);
    const float coreLuma = max(dot(coreTint, lumaWeights), 0.001);
    const float coreLuma2 = max(dot(coreTint2, lumaWeights), 0.001);
    const float3 coreEmission = coreTint * (radiance * 1.12 / coreLuma);
    const float3 coreEmission2 = coreTint2 * (radiance * 1.04 / coreLuma2);
    const float3 closeCore = lerp(coreEmission, radiance * 1.12 * float3(0.84, 0.92, 1.0), 0.52 * mist);
    const float3 closeCore2 = lerp(coreEmission2, radiance * 1.04 * float3(0.84, 0.92, 1.0), 0.52 * mist);
    const float closeDust = (dustDepth + 0.20 * mist * radiance) * (1.0 - 0.36 * mist);
    const float extentFade = clearance * quality.x;
    o.color = float4(closeEmission * (1.0 - 0.46 * mist), closeDust) * extentFade;
    o.core = float4(closeCore * (1.0 - 0.46 * mist), coreStrength) * extentFade;
    o.core2 = float4(closeCore2 * (1.0 - 0.46 * mist) * extentFade, angle * 1.9 + site.geometry.w * 0.07);
    o.spriteChannel = (uint)site.light.w;
    const float seed = angle / kTwoPi;
    const float t = cloudCenter.w * (0.78 + 0.46 * seed);
    o.currents = frac(seed * float4(1.0, 3.61, 4.28, 2.77) + t * float4(0.127, -0.101, -0.193, 0.179));
    return o;
}

Texture2D<float4> SpriteAtlas : register(t0);
SamplerState LinearClamp : register(s0);

// A periodic wave with matching slopes at either end, bounded by [-1, 1].
float Wave(float phase)
{
    const float x = frac(phase) - 0.5;
    return 16.0 * x * (0.5 - abs(x));
}

float4 GasPS(GasVaryings i) : SV_Target
{
    // Every shear has unit Jacobian determinant. Crossing the currents on
    // two axes and two diagonals stirs the entire mask without a fixed pivot.
    float2 p = i.local;
    p.x += 0.052 * Wave(0.79 * p.y + i.currents.x);
    p.y += 0.052 * Wave(0.91 * p.x + i.currents.y);
    float2 q = float2(p.x + p.y, p.y - p.x) * 0.70710678;
    q.x += 0.023 * Wave(1.53 * q.y + i.currents.z);
    q.y += 0.023 * Wave(1.87 * q.x + i.currents.w);
    p = float2(q.x - q.y, q.x + q.y) * 0.70710678;
    const float4 texel = SpriteAtlas.Sample(LinearClamp, p * 0.5 + 0.5);
    const float mask = texel[i.spriteChannel];
    // The mask peaks at the dense centre of the puff, where the core colours
    // take over; outward wisps fade back to the body colour. Two slow wave
    // fields carried by the warped currents marble the primary and secondary
    // core families across each other inside the dense heart.
    const float core = saturate(smoothstep(0.38, 0.95, mask) * i.core.a);
    const float swirlA = 0.5 + 0.5 * sin(4.7 * p.x + 2.9 * p.y + i.core2.a);
    const float swirlB = 0.5 + 0.5 * sin(-3.6 * p.x + 5.1 * p.y + i.core2.a * 1.73 + 2.1);
    const float marbling = smoothstep(0.28, 0.72, saturate(swirlA * 0.62 + swirlB * 0.38));
    const float3 heart = lerp(i.core.rgb, i.core2.rgb, marbling);
    const float3 color = lerp(i.color.rgb, heart, core);
    return float4(color, i.color.a) * (mask * mask);
}
