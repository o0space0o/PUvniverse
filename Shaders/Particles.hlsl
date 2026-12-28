// PUvniverse particle engine.
// The material stays with each particle as it moves.
#pragma warning(disable : 4122)

cbuffer Frame : register(b0)
{
    float4 cloudCenter;   // xyz = seed base or camera fraction, w = universe time
    float4 cloudOffset;   // xyz = cloud field origin in cells
    float4 starOffset[3]; // xyz = camera offset in layer, w = wrap period
    float4 camRight;      // xyz = right, w = aspect
    float4 camUp;         // xyz = up, w = projScaleY
    float4 camForward;    // xyz = forward, w = near
    float4 viewport;      // xy = target size in pixels, zw = inverse size
    float4 quality;       // x = density scale, y = star richness, z = pixel scale
    float4 palette[4];    // rgb = cool, pale, warm, accent; w = three star tile keys and Adaptive mix
    float4 tuning;        // x = particle weight, y = size scale, z = cell size, w = star richness ceiling
    int4 counts;          // x = gas per cell, z = cells per axis, w = seed
    int4 counts2;         // x = gas cell count, y..w = star budgets per layer
    float4 shutterRotation; // camera-local angle swept during the exposure
    float4 shutterTravel;   // camera-local distance traveled during the exposure
    float4 binaryCenters[32], binaryKeys[8];
    float4 starStyle, lensStyle, gasStyle;
    float4 meteorRates[6];
    float4 meteorFields[24]; // xyz = launch origin relative to camera, w = tan(FOV/4)
    float4 meteorViews[24];  // xyz = launch forward, w = launch aspect
    float4 meteorAxes[24];   // xyz = launch right, w = flyby boost
    float4 spectrumWeights, encounterInfo; // x = lens count, y = foreground pass, z = shower slots, w = shutter weight
    float4 encounterHoles[32], encounterKeys[8];
    float4 distanceStyle;  // Milky Way, core light, far dust, absorption
    float4 distanceOffset; // xyz = camera position modulo the distant field period
    int4 flowInfo, seedWindow; // patch count, nearby count, sites per patch, camera sites
    float4 flowSource[8], flowCenter[8], flowPole[8], flowGrid[8], flowAxis[8];
    float4 detailLight;
    float4 gasSize;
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

float3 NoiseVec(float3 p, out float3 slope)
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
    // Differentiate the same interpolant used to lay down the density.
    // This reuses the eight lattice corners without extra noise samples.
    float3 t = f * (1.0 - f);
    slope = 30.0 * t * t * float3(
        lerp(lerp(b.x - a.x, d.x - c.x, u.y), lerp(g.x - e.x, k.x - h.x, u.y), u.z),
        lerp(x10.x - x00.x, x11.x - x01.x, u.z),
        lerp(x01.x - x00.x, x11.x - x10.x, u.y));
    return lerp(lerp(x00, x10, u.y), lerp(x01, x11, u.y), u.z);
}

float3 NoiseVec(float3 p)
{
    float3 unused;
    return NoiseVec(p, unused);
}

float NoiseS(float3 p)
{
    return NoiseVec(p).x;
}

float Fbm3S(float3 p, out float3 slope)
{
    // Keep only the coarse gradient so smaller octaves cannot break a strand.
    float sum = 0.5000 * NoiseVec(p, slope).x;
    p = p * 2.03 + float3(17.1, 9.2, 13.7);
    sum += 0.2500 * NoiseS(p);
    p = p * 2.01 + float3(5.3, 21.7, 8.9);
    sum += 0.1250 * NoiseS(p);
    return sum * (1.0 / 0.875);
}

float Fbm3S(float3 p)
{
    float3 unused;
    return Fbm3S(p, unused);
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
#include "../Shared/Cloud colors.hlsl"
#include "../Shared/Cloud shapes.hlsl"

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
    float3 normal;
    float tone;
    float pocket;
};

Fields EvaluateFields(float3 worldInCells)
{
    const float3 q = worldInCells + float3(3.17, 1.91, 7.09);

    const float3 wt = Fbm3Vec(q * 1.12 + float3(7.3, 0.0, 0.0));
    const float3 qw = q + (wt - 0.5) * 1.42;

    const float base = Fbm4S(qw * 0.94 + 11.3);
    const float detail = Fbm3S(qw * 2.80 + (wt - 0.5) * 1.55 + 23.7);
    float3 wallNormal, ridgeNormal, dustNormal;
    const float bubble = Fbm3S(q * 0.60 + 47.1, wallNormal);
    const float ridgeRaw = Fbm3S(qw * 1.82 + 31.9, ridgeNormal);
    CloudShape shape = ShapeCloud(base, detail, bubble, ridgeRaw);

    Fields f;
    f.density = shape.density;
    f.cloud = shape.cloud;
    f.detail = detail;
    f.cavity = shape.cavity;
    f.rim = shape.rim;
    f.filament = shape.filament;
    f.dust = shape.dust;
    f.dustFraction = saturate(0.10 + 0.62 * shape.dust + 0.16 * shape.filament);
    // Independent folded sheets can cross in front of glowing gas filaments.
    const float3 sheet = qw * float3(1.35, 3.40, 1.10) + (wt - 0.5) * 0.95;
    const float fold = Fbm3S(sheet + float3(71.8, 39.4, 18.2), dustNormal);
    const float coldLanes = 1.0 - smoothstep(0.027, 0.123, abs(fold - 0.49));
    const float coldBody = smoothstep(0.51, 0.685, base + 0.19 * (detail - 0.5));
    f.tone = CloudTone(wt, detail, shape.rim);
    f.pocket = CloudPocket(wt, shape.density, shape.cloud, shape.rim);
    f.coldDust = coldBody * (0.14 + 0.86 * coldLanes) * (1.0 - 0.88 * shape.cavity);
    f.normal = lerp(lerp(ridgeNormal, wallNormal, shape.rim),
                    dustNormal * float3(1.35, 3.40, 1.10), coldBody * coldLanes);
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
// Star field. A thermal blackbody spectrum and a steep flux law drive each
// star, with compact gaussians for the core and diffraction spikes for beacons.
// ---------------------------------------------------------------------------
// Local field stars are mostly cool M and K dwarfs. The bright tail is a
// magnitude-limited population, where luminous B, A and F stars dominate.
// u selects the star within its population; bright is its flux quantile.
float StellarTemperature(float u, float bright)
{
    const float b = smoothstep(0.55, 0.99, bright);
    const float p0 = lerp(0.76, 0.06, b);
    const float p1 = lerp(0.88, 0.20, b);
    const float p2 = lerp(0.955, 0.42, b);
    const float p3 = lerp(0.985, 0.64, b);
    const float p4 = lerp(0.997, 0.86, b);
    if (u < p0) return lerp(2550.0, 3900.0, u / p0);
    if (u < p1) return lerp(3900.0, 5300.0, (u - p0) / (p1 - p0));
    if (u < p2) return lerp(5300.0, 6000.0, (u - p1) / (p2 - p1));
    if (u < p3) return lerp(6000.0, 7500.0, (u - p2) / (p3 - p2));
    if (u < p4) return lerp(7500.0, 10000.0, (u - p3) / (p4 - p3));
    return lerp(10000.0, 33000.0, pow(saturate((u - p4) / max(1.0 - p4, 0.0001)), 1.6));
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
    // Differentiate the same stereographic projection used for the star.
    // Rotation alone cannot change the range, so only translation contributes.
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
    nointerpolation float kind : TEXCOORD7; // star, meteor, close encounter, galaxy
    nointerpolation float foreground : TEXCOORD8;
    nointerpolation float2 optics : TEXCOORD9; // x = vane sway, y = fringe slide
    nointerpolation float exitPhase : TEXCOORD10; // signed time from contact in wake durations
};

#include "../Shared/Encounters.hlsl"

#include "../Shared/Binary orbit.hlsl"

#include "../Shared/Starlight.hlsl"
#include "../Shared/Spectrum.hlsl"

SamplerState LinearClamp : register(s0);
Texture3D<float4> DensityLattice : register(t2);

float4 DensitySample(float3 coord)
{
    return DensityLattice.SampleLevel(LinearClamp, coord, 0.0);
}

#include "../Shared/Formation.hlsl"
#include "../Shared/Cloud light.hlsl"
Texture2D<float4> GasVolume : register(t3);
Texture2D<float4> DustBanks : register(t4);
float4 GasSample(float2 uv) { return GasVolume.SampleLevel(LinearClamp, uv, 0); }
#define RESOLVE_GAS
#include "../Shared/Dust.hlsl"
#include "../Shared/Galaxies.hlsl"
#include "../Shared/Distance.hlsl"

// The scene target holds the two distant columns until the last star is drawn.
void DistancePS(float4 position : SV_Position, float2 uv : TEXCOORD0,
                out float4 sky : SV_Target0, out float4 banks : SV_Target1)
{
    float3 light = DistanceLight(float2(uv.x, 1.0 - uv.y), banks);
    float4 volume;
    [branch] if (all(gasSize.xy == viewport.xy)) volume = GasSample(uv);
    else volume = ResolveGas(uv, gasSize.xy);
    sky = float4(MixGas(light, volume, distanceStyle.w), 0.0);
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
    o.optics = float2(0.0, 0.0);
    o.exitPhase = 0.0;

    if (encounterInfo.y > 0.5)
    {
        uint slots = uint(encounterInfo.z);
        if (instanceId < slots) SetMeteorVertex(vertexId, instanceId, o);
        else SetEncounterVertex(vertexId, instanceId - slots, o);
        o.shape.x *= encounterInfo.w;
        return o;
    }
    const uint n0 = (uint)counts2.y;
    const uint n1 = (uint)counts2.z;
    const uint n2 = (uint)counts2.w;
    const uint total = n0 + n1 + n2;
    if (instanceId >= total)
    {
        uint slot = instanceId - total;
        uint meteors = uint(encounterInfo.z);
        if (slot < meteors) SetMeteorVertex(vertexId, slot, o);
        else SetGalaxyVertex(vertexId, slot - meteors, o);
        return o;
    }

    uint layer = 0u;
    uint k = instanceId;
    if (k >= n0) { k -= n0; layer = 1u; }
    if (layer == 1u && k >= n1) { k -= n1; layer = 2u; }

    const bool cluster = layer == 0u && (k & 511u) < 64u;
    // Each surveyed pair uses two existing near-layer slots at every quality level.
    const bool pair = layer == 2u && k < 64u;
    const bool illuminator = layer == 2u && k >= 64u && k < 189u;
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
    else if (illuminator)
    {
        LightStar(k - 64u, distanceOffset.xyz, systemKey, rel, fade);
        if (fade <= 0.00001) return o;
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
    const float gate = pair || illuminator ? 1.0 : saturate(quality.y / max(tuning.w, 0.001)) - h2.x;
    if (gate <= 0.0) return o;
    const float gateFade = smoothstep(0.0, 0.05, gate) * CatalogLight(k, layer);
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
    const float pixel = SensorScale();
    const float lensScale = pixel * clamp(projScaleY * 0.33725425, 0.72, 1.35);

    const float2 corner = float2((vertexId & 1u) ? 1.0 : -1.0, (vertexId & 2u) ? 1.0 : -1.0);

    const float2 view = float2(dot(rel, camRight.xyz), dot(rel, camUp.xyz));
    const float2 ndcCenter = view * float2(projScaleY / aspect, projScaleY) / divisor;
    const uint population = pair || illuminator ? 2u : StellarClass(layer, h2.z);
    const float limit = StarMargin(population, pixel, lensScale);
    if (any(abs(ndcCenter) > 1.0 + limit * viewport.zw * 2.0)) return o;

    // The richness gate depends on the system seed alone. Compensate for
    // cube corners in flux, so a change of viewing direction cannot cull a star.
    const float inverseDistance = 1.0 / eyeRange;
    const float4 region = Formation(distanceOffset.xyz + rel);
    const float3 dir = abs(rel) * inverseDistance;
    const float axisMax = max(dir.x, max(dir.y, dir.z));
    const float falloff = 0.44 / (0.135 + distanceSq / (cubeSize * cubeSize));

    // Independent stellar properties give even close pairs distinct spectra.
    const float3 h3 = ParticleRandom(key + 0xb7e15163u);
    const float3 source = ParticleRandom(key + 0x5bf03635u);
    // Select ordinary stars below the 0.935 beacon threshold for both
    // members. The primary sits closer to the barycenter, so it is modelled
    // as the hotter and brighter star of the pair.
    const float tail = pair
        ? lerp(member == 0u ? 0.905 : 0.860, member == 0u ? 0.932 : 0.900, source.x)
        : illuminator ? CloudBrightness(source.x) : source.x;
    float peak;
    float sigma;
    float haloScale;
    const float budget = layer == 0u ? 66000.0 : (layer == 1u ? 29000.0 : 7500.0);
    const float flux = CatalogFlux(k, budget);
    float spikeStrength = 0.0;
    float spikeHalf = 1.0;
    float spikeSpread = 1.0;
    if (population == 0u)
    {
        peak = 0.18 + 0.85 * pow(tail, 6.0);
        sigma = (0.40 + 0.42 * pow(tail, 2.0)) * pixel;
        haloScale = sigma * 1.8;
    }
    else if (population == 1u)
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
    }

    peak *= flux * fade * gateFade * (pair || illuminator ? 1.0 : axisMax * axisMax) * falloff;
    if (!pair && !illuminator) peak *= 1.0 + 0.92 * region.x;
    haloScale *= 0.65 + 0.35 * flux;

    float halfSize = FocusStar(DistantFocus(eyeRange, population, tail, pair), pixel, peak, sigma, haloScale);

    // A field population of cool dwarfs with a luminous hot tail, expressed
    // as a true thermal spectrum rather than a synthetic hue. A binary's
    // primary draws from the hot part of its class and its companion from the
    // cool part, so the more massive star stays the hotter one.
    const float thermal = pair
        ? (member == 0u ? lerp(0.35, 1.0, source.z) : lerp(0.0, 0.65, source.z))
        : illuminator ? CloudHeat(source.z) : source.z;
    const float temp = StellarTemperature(thermal, tail);
    float3 tint = StarTint(key, StellarColor(temp));
    const bool beacon = population == 2u && tail > 0.935;
    if (beacon && temp < 4400.0 && h2.y < 0.65)
    {
        // A cool giant brightens and reddens during an outburst, like a Mira variable.
        const float outburst = CoolStarOutburst(key, h2, cloudCenter.w);
        tint = (tint + outburst * float3(1.0, 0.48, 0.18)) / (1.0 + 0.75 * outburst);
        peak *= 1.0 + 1.35 * outburst;
    }
    const float2 uv = ndcCenter * float2(0.5, -0.5) + 0.5;
    const float4 localDust = GasVolume.SampleLevel(LinearClamp, uv, 0);
    const float4 banks = DustBanks.SampleLevel(LinearClamp, uv, 0);
    o.color = ObserveStar(tint, temp, h3.z) * StarTransmission(localDust, banks, eyeRange, distanceStyle.w);

    // The variance of a unit-width pixel is 1/12. Integrating a subpixel
    // point spread over that footprint removes the grid shimmer during flight.
    const float variance = sigma * sigma + 1.0 / 12.0;
    peak *= (sigma * sigma) / variance;
    sigma = sqrt(variance);
    float2 motion = ProjectShutter(view, depth, eyeRange, viewport.y * projScaleY * 0.5, pixel);
    float2 local = corner * halfSize;
    float2 sensor = local;
    if (beacon)
    {
        // Select diffraction by incoming brightness. The aperture changes
        // the wings only, preserving the core, halo and variability at zero.
        const float incoming = peak * max(o.color.r, max(o.color.g, o.color.b));
        spikeStrength = 0.85 * lensStyle.x * smoothstep(0.958, 0.998, tail)
                      * smoothstep(1.0, 4.0, incoming) * lerp(0.78, 1.16, h3.y);
        if (spikeStrength > 0.0001)
        {
            spikeHalf = (14.0 + 90.0 * smoothstep(0.90, 1.0, tail)) * lensScale * lensStyle.y * lerp(0.70, 1.34, h3.x);
            spikeSpread = lerp(0.55, 1.50, h3.z);
            local = corner * max(halfSize, spikeHalf);
        }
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
        float drift = starStyle.w * (0.63 + 0.37 * smoothstep(0.0, 1.5, length(motion) / pixel));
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
        o.optics = float2(sway, slide);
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
    const float3 scattering = i.color * float3(0.856, 0.898, 1.0);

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
    }

    return max(c, 0.0);
}

#define TRANSIT_FRAGMENT
#include "../Shared/Encounters.hlsl"
#undef TRANSIT_FRAGMENT

float4 StarPS(StarVaryings i) : SV_Target
{
    [branch]
    if (i.kind > 2.5) return float4(GalaxyLight(i.local, i.color, i.shape, i.spikes, i.optics, i.incidence, i.halfSize,
        i.foreground, i.position.xy * viewport.zw), 0.0);
    [branch]
    if (i.kind > 1.5) return float4(TransitLight(i.local, i.color, i.shape, i.spikes, i.incidence,
        i.motion, i.halfSize, i.foreground, i.optics, i.exitPhase), 0.0);
    [branch]
    if (i.kind > 0.5) return float4(MeteorSample(i.local, i.color, i.shape, i.spikes, i.incidence, i.exitPhase), 0.0);

    const float3 current = StarSensorSample(i.local, i);
    [branch]
    if (dot(i.motion, i.motion) <= 0.0001) return float4(current, 0.0);

    // Simpson integration across the open shutter preserves total light.
    const float3 middle = StarSensorSample(i.local - 0.5 * i.motion, i);
    const float3 earlier = StarSensorSample(i.local - i.motion, i);
    return float4((current + 4.0 * middle + earlier) / 6.0, 0.0);
}

// ---------------------------------------------------------------------------
// Persistent gas and dust. SeedClouds runs at initialization, on quality changes
// and after long trips. The vertex and pixel shaders only transport material.
// ---------------------------------------------------------------------------
struct CloudSite
{
    float4 geometry;  // xyz = cell-relative position, w = packed radius and incident light
    float4 weights;   // emission in the four palette colors
    float4 light;     // scattered light, dust optical depth, strand frame, cloud material
};

RWStructuredBuffer<CloudSite> CloudOutput : register(u0);
StructuredBuffer<CloudSite> CloudSites : register(t1);

#include "../Shared/Cloud sites.hlsl"
#include "../Shared/Cloud flow.hlsl"
#include "../Shared/Cloud interior.hlsl"

[numthreads(64, 1, 1)]
void SeedClouds(uint3 thread : SV_DispatchThreadID)
{
    uint id;
    float3 material, jitter, field;
    float band;
    if (!CloudAddress(thread.x, id, material, jitter, field, band)) return;
    const uint instanceId = thread.x + uint(seedWindow.w);
    const float3 rnd = ParticleRandom(id + 0x1b56c4e9u);

    CloudSite result = (CloudSite)0;
    if (band < 0.0) { CloudOutput[instanceId] = result; return; }
    const Fields f = EvaluateFields(field);
    // Every site keeps its world-fixed field position. The camera can pass
    // close to any site in the window; GasVS fades those passes by distance.
    float radius = lerp(20.0, 56.0, pow(max(rnd.y, 0.0), 2.1));
    radius *= 1.0 + 0.85 * saturate((rnd.z - 0.925) / 0.075);
    radius *= 0.82 + 0.36 * f.cloud;
    const float3 world = (cloudCenter.xyz + material) * tuning.z;
    const float4 region = Formation(world);
    const float weight = max(f.density, 0.64 * f.coldDust) * (32.0 / radius) * (1.0 + 0.95 * region.x);
    if (weight < 0.000006)
    {
        CloudOutput[instanceId] = result;
        return;
    }

    // Bake local visibility along the incident stellar flux. Keep the two
    // density probes close to the illuminated face near a bright source.
    const CloudLight stars = IncidentStarlight(world, kCloudKeyLight);
    const float3 lightStep = stars.direction * (0.34 / (1.0 + 1.8 * stars.power));
    const Fields toward = EvaluateFields(field + lightStep);
    const Fields away = EvaluateFields(field - lightStep);
    const float facing = saturate(0.5 + 1.60 * (away.density - toward.density));
    const float selfShadow = exp(-1.15 * (toward.density + 0.50 * toward.filament));
    const float illumination = 0.12 + (0.62 + 0.80 * facing) * selfShadow * (1.0 + 2.45 * stars.power);

    const float3 grain = ParticleRandom(id + 0x243f6a89u);
    const float threshold = grain.x;
    const float dust = smoothstep(threshold - 0.16, threshold + 0.16, f.dustFraction);
    const float opacity = (0.075 + 0.44 * f.dust + 0.060 * f.filament) * (0.75 + 0.55 * jitter.z);
    const float emission = 0.030 + 0.078 * f.density + 0.520 * f.rim + 0.270 * f.filament + 0.060 * f.cavity;
    const float coldCore = smoothstep(0.12, 0.72, f.coldDust);
    const float radiance = emission * (1.0 - dust) * (1.0 - 0.94 * coldCore) * weight * (0.86 + 0.28 * grain.y) * illumination;
    const float heat = saturate(f.rim * 0.62 + f.filament * 0.62 + f.cavity * 0.32);
    // Follow the ridges of the gas and dust through the local formation.
    // The strongest octave varies smoothly over many neighboring sites.
    const float3 strand = cross(f.normal, region.yzw);
    const float frame = band + floor(min(rnd.x, 0.9999995) * 1024.0) / 1024.0
                      + PackDirection(strand) / 4194304.0;
    const float scattering = 0.30 * heat * heat * (0.65 + 0.35 * f.detail) + 0.46 * stars.power;
    const float tone = saturate(f.tone + 0.34 * stars.warmth);
    // Radius is bounded by 56 * 1.85 * 1.18. Keep 1/16 unit resolution
    // and use the remaining 13 bits for direction and spectral family.
    const float lens = floor(radius * 16.0 + 0.5) * 8192.0 + 2.0 * PackDirection(stars.direction)
                     + step(0.030, stars.warmth);
    result.geometry = float4(material, lens);
    result.weights = PaletteWeights(f) * radiance;
    result.light = float4(scattering * radiance,
                          (opacity * dust + 1.65 * f.coldDust) * weight * 0.48,
                          frame, CloudMaterial(floor(grain.z * 4.0), tone,
                              CoreBlend(f.pocket, toward.density, away.density, coldCore, dust), RegionBand(region.yzw)));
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
    nointerpolation float2 dustColumn : TEXCOORD6;
    nointerpolation float4 core2 : TEXCOORD5; // rgb = secondary core emission, a = color bias
};

float3 ToView(float3 v)
{
    return float3(dot(v, camRight.xyz), dot(v, camUp.xyz), dot(v, camForward.xyz));
}

GasVaryings GasVS(uint vertexId : SV_VertexID, uint instanceId : SV_InstanceID)
{
    GasVaryings o = (GasVaryings)0;
    o.position = float4(2.0, 2.0, 0.5, 1.0);
    const bool delivery = quality.w > 0.0;
    const uint index = delivery ? uint(flowInfo.w) + vertexId : instanceId;
    CloudSite site = CloudSites[index];
    // Measure the strand before quality-dependent normalization.
    const float contrast = saturate(24.0 * (site.weights.z + site.light.y));
    float strand, incident;
    ResolveSite(site, strand, incident);
    const float radius = site.geometry.w;
    if (radius == 0.0) return o;

    if (delivery)
    {
        o.spriteChannel = 4u;
        DepositCloud(int(index), site, o.position, o.color);
        return o;
    }
    CloudFlow flow = TransportCloud(int(index), site.geometry.xyz, site.light.z / kTwoPi);
    const float veil = flow.visibility;
    if (veil <= 0.0) return o;
    const float3 rel = flow.position;
    const float3 view = ToView(rel);
    const float2 projection = float2(camUp.w / camRight.w, camUp.w);
    const float eyeRange = length(rel);
    o.dustColumn = float2(eyeRange, 0.0);
    const float mist = 1.0 - smoothstep(105.0, 330.0, eyeRange);
    const float extent = 1.10 * radius * (1.0 + 0.22 * mist) * (1.0 + 0.54 * flow.stretch);
    const float range = eyeRange / extent;
    const bool interior = range < 1.6;
    const bool crossing = range < 3.8;
    const float clearance = 0.44 + 0.56 * smoothstep(1.7, 6.0, range);
    const float3 dir = rel / max(eyeRange, 0.0001);
    const float angle = site.light.z;
    const float2 corner = float2((vertexId & 1u) ? 1.0 : -1.0, (vertexId & 2u) ? 1.0 : -1.0);
    if (interior)
    {
        if (!CloudBounds(view, 0.52 * extent, projection, corner, o.local)) return o;
        o.position = float4(o.local * projection, 0.5, 1.0);
    }
    else
    {
        const float divisor = eyeRange + view.z;
        if (divisor <= 0.00001 * eyeRange) return o;
        if (view.z < -0.5 * eyeRange && length(view.xy) <= 1.5 * extent) return o;
        const float2 center = view.xy / divisor;
        // Reserve enough room for both the chord and the atlas throughout
        // their blend. Stretch is continuous as a wisp crosses the sensor.
        const float scale = extent * (0.76 + 0.24 * smoothstep(2.4, 5.0, range)) / divisor;
        const float strength = (0.30 + 0.44 * contrast) * (0.50 + 0.65 * angle / kTwoPi)
                             * smoothstep(3.8, 6.1, range) * (1.0 - flow.stretch);
        const float2 limit = 1.0 + 1.415 * (1.0 + strength) * scale * projection;
        if (any(abs(center) * projection > limit)) return o;

        const float3 n = normalize(float3(0.37, 0.84, 0.40) + 0.25 * float3(cos(angle), sin(angle), cos(2.0 * angle)));
        const float3 axis = abs(n.y) < 0.90 ? float3(0, 1, 0) : float3(1, 0, 0);
        const float3 u = normalize(cross(axis, n));
        const float3 tangent = u * cos(angle) + cross(n, u) * sin(angle);
        float3 up = normalize(cross(dir, abs(dot(dir, tangent)) > 0.99999 ? n : tangent));
        float3 right = cross(up, dir);
        ShapeStrand(strand, dir, strength, right, up);
        flow.stretch *= smoothstep(3.8, 5.2, range);
        ShapeWisp(flow, dir, right, up);
        const float3 x = ToView(right);
        const float3 y = ToView(up);
        const float2 axisX = (x.xy - center * x.z) * scale;
        const float2 axisY = (y.xy - center * y.z) * scale;
        o.position = float4((center + axisX * corner.x + axisY * corner.y) * projection, 0.5, 1.0);
        o.local = corner * 1.10;
        if (crossing) o.core2 = float4(axisX, axisY) / 1.10;
    }
    const float3 scattering = lerp(float3(0.78, 0.86, 1.0), float3(1.13, 0.77, 0.52), 2.0 * frac(incident * 0.5));
    const float3 emission = palette[0].rgb * site.weights.x + palette[1].rgb * site.weights.y
                          + palette[2].rgb * site.weights.z + palette[3].rgb * site.weights.w
                          + scattering * site.light.x;
    const float3 mergedEmission = (emission + float3(0.045,0.33,1.25) * gasStyle.x *
        (site.weights.x + 0.5 * site.weights.y + 0.26 * site.light.x)) *
        max(0.15, 1.0 + (gasStyle.y-1.0) * (smoothstep(0.0001,0.018,site.weights.z) - 0.28));
    float cosLight = dot(dir, ReadDirection(floor(incident * 0.5))) * saturate(range);
    float forward = CloudScattering(cosLight);
    const float3 scatterTint = palette[1].rgb * 0.55 + palette[0].rgb * 0.30 + palette[2].rgb * 0.15;
    const float mergedLuma = dot(mergedEmission, float3(0.2126, 0.7152, 0.0722));
    const float3 litEmission = mergedEmission * (0.74 + 0.78 * forward) + scatterTint * (mergedLuma * 0.42 * forward * forward);
    const float dustDepth = site.light.y;
    float radiance = dot(litEmission, float3(0.2126, 0.7152, 0.0722));
    const float localMix = palette[3].w;
    float tone, pocket, region;
    ReadCloudMaterial(site.light.w, tone, pocket, region);
    tone = RegionTone(tone, region, distanceOffset.w);
    const float3 body = RegionPigment(lerp(litEmission, CloudTint(tone, radiance), localMix), region, distanceOffset.w);
    const float3 veilColor = radiance * float3(0.84, 0.92, 1.0);
    float3 closeEmission = lerp(body, veilColor, 0.52 * mist);
    float3 closeCore = closeEmission;
    float3 closeCore2 = closeEmission;
    if (pocket > 0.0 && !crossing)
    {
        // Nearby layers share a hue range. The atlas picks out individual
        // folds inside it, leaving the wispy edges at the base color.
        const float warmth = smoothstep(0.30, 0.70, tone);
        const float3 first = lerp(palette[1].rgb, palette[2].rgb, warmth);
        const float3 second = lerp(palette[3].rgb, palette[0].rgb, warmth);
        const float centerTone = 0.22 + 0.56 * tone;
        closeCore = lerp(CoreLight(first, body, radiance, centerTone - 0.19, localMix), veilColor, 0.52 * mist);
        closeCore2 = lerp(CoreLight(second, body, radiance, centerTone + 0.19, localMix), veilColor, 0.52 * mist);
    }
    float closeDust = (dustDepth + 0.20 * mist * radiance) * (1.0 - 0.36 * mist);
    HeatCloud(flow, closeEmission, closeCore, closeCore2, closeDust, radiance, tone, pocket);
    ObserveCloud(closeEmission, closeCore, closeCore2, closeDust, radiance, tone, pocket);
    const float extentFade = clearance * veil * quality.x;
    // Dark dust is a signed offset around the calibrated dust opacity:
    // -0.10 removes 10% and +0.10 adds 10%, with 0.00 as the standard environment.
    o.color = float4(closeEmission * (1.0 - 0.46 * mist), closeDust * (1.0 + gasStyle.z)) * extentFade;
    // Shield the inner knots, with less extinction through infrared
    // filters and in plasma heated by a passing compact object.
    float cold = (1.0 - flow.heat) * (1.0 - 0.86 * spectrumWeights.x - 0.94 * spectrumWeights.y);
    o.dustColumn.y = 0.37 * radiance * extentFade * cold * (1.0 + gasStyle.z)
                   * smoothstep(1.6, 3.8, range);
    if (crossing)
    {
        const float3 sphere = view / (0.52 * extent);
        o.core = float4(sphere, 1.0 - dot(sphere, sphere));
        if (interior)
        {
            o.spriteChannel = 5u;
            return o;
        }
    }
    else
    {
        const float visibility = (1.0 - 0.46 * mist) * extentFade;
        o.core = float4(closeCore * visibility, 0.82 * pocket * smoothstep(3.8, 5.2, range));
        o.core2 = float4(closeCore2 * visibility, 0.24 * (tone - 0.5));
    }
    o.spriteChannel = (uint)site.light.w;
    if (crossing) o.spriteChannel += 8u;
    const float seed = angle / kTwoPi;
    const float t = gasStyle.w * (0.78 + 0.46 * seed);
    o.currents = frac(seed * float4(1.0, 3.61, 4.28, 2.77) + t * float4(0.127, -0.101, -0.193, 0.179));
    return o;
}

Texture2D<float4> SpriteAtlas : register(t0);

// A periodic wave with matching slopes at either end, bounded by [-1, 1].
float Wave(float phase)
{
    const float x = frac(phase) - 0.5;
    return 16.0 * x * (0.5 - abs(x));
}

float4 GasLight(GasVaryings i)
{
    if (i.spriteChannel == 4u) return i.color;
    if (i.spriteChannel == 5u) return i.color * CloudChord(i.local, i.core);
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
    const float coverage = texel[i.spriteChannel & 3u];
    const float mask = sqrt(coverage);
    float folds = sqrt(texel[(i.spriteChannel + 1u) & 3u]) - 0.32 * mask;
    float dust = i.color.a + CloudCoreDust(mask, folds, i.dustColumn.y);
    if (i.spriteChannel >= 8u)
        return float4(i.color.rgb, dust) * NearCoverage(i.local, i.core, i.core2, coverage);
    // The second mask shares the moving currents. Blend each particle's
    // pigments before its light joins the rest of the gas column.
    const float core = smoothstep(0.32, 0.84, mask) * i.core.a;
    const float marbling = smoothstep(0.06, 0.45, folds + 0.24 * (p.x - p.y) + i.core2.a);
    const float3 heart = lerp(i.core.rgb, i.core2.rgb, marbling);
    const float3 color = lerp(i.color.rgb, heart, core);
    return float4(color, dust) * coverage;
}

void GasPS(GasVaryings i, out float4 volume : SV_Target0, out float4 columns : SV_Target1)
{
    volume = GasLight(i);
    columns = volume.a * DustWeights(i.dustColumn.x);
}
