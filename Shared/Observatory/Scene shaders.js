import {fixedViews} from "./Menu%20travel.js";
import portalShader from "./Shared/Portals.js";
import cloudColors from "./Shared/Cloud%20colors.js";
import cloudShapes from "./Shared/Cloud%20shapes.js";
import cloudSites from "./Shared/Cloud%20sites.js";
import cloudFlow from "./Shared/Cloud%20flow.js";
import cloudLight from "./Shared/Cloud%20light.js";
import cloudInterior from "./Shared/Cloud%20interior.js";
import starlight from "./Shared/Starlight.js";
import spectrum from "./Shared/Spectrum.js";
import galaxies from "./Shared/Galaxies.js";
import formation from "./Shared/Formation.js";
import dustShader from "./Shared/Dust.js";
import distanceShader from "./Shared/Distance.js";
import encounters from "./Shared/Encounters.js";
import binaryOrbit from "./Shared/Binary%20orbit.js";
import blackHoleShader from "./Shared/Black%20hole.js";
import filmShader from "./Shared/Film.js";
import electronShader from "./Shared/Electron.js";
import interfaceParticles from "./Shared/Interface%20particles.js";
import rockLight from "./Shared/Asteroid%20light.js";

// WebGL 2 port of the desktop particle, atlas, and post-processing shaders.

const particleRandom = `
// Keep the full launch seed in integer space. Scramble site and seed on
// separate strides so adjacent seeds cannot just slide the catalog by one.
uint ParticleKey(uint site)
{
    uint key = (site * 0x9e3779b9u) ^ (uint(counts.w) * 0x27d4eb2du);
    return key ^ (key >> 16);
}

// Convert to floats only after the avalanche, keeping 24 exact bits per axis.
vec3 ParticleRandom(uint key)
{
    uvec3 h = key + uvec3(0x9e3779b9u, 0x85ebca6bu, 0x68bc21ebu);
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    return vec3((h ^ (h >> 16)) >> 8) * (1.0 / 16777216.0);
}
`;

export const starVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
const float kTwoPi = 6.28318530718;
uniform vec4 cloudCenter, shutterRotation, shutterTravel, distanceOffset, distanceStyle;
uniform sampler2D SourceA, SourceB;
${dustShader}
uniform vec4 binaryCenters[32], binaryKeys[8];
uniform vec4 starStyle, lensStyle, gasStyle;
uniform float meteorRates[24];
uniform vec4 meteorFields[24]; // xyz = launch origin relative to camera, w = tan(FOV/4)
uniform vec4 meteorViews[24];  // xyz = launch forward, w = launch aspect
uniform vec4 meteorAxes[24];   // xyz = launch right, w = flyby boost
uniform vec4 encounterInfo;
uniform vec4 detailLight;
uniform vec4 spectrumWeights, encounterHoles[32], encounterKeys[8];
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
${particleRandom}
// Local field stars are mostly cool M and K dwarfs. The bright tail is a
// magnitude-limited population, where luminous B, A and F stars dominate.
// u selects the star within its population; bright is its flux quantile.
float StellarTemperature(float u, float bright)
{
    float b = smoothstep(0.55, 0.99, bright);
    float p0 = mix(0.76, 0.06, b);
    float p1 = mix(0.88, 0.20, b);
    float p2 = mix(0.955, 0.42, b);
    float p3 = mix(0.985, 0.64, b);
    float p4 = mix(0.997, 0.86, b);
    if (u < p0) return mix(2550.0, 3900.0, u / p0);
    if (u < p1) return mix(3900.0, 5300.0, (u - p0) / (p1 - p0));
    if (u < p2) return mix(5300.0, 6000.0, (u - p1) / (p2 - p1));
    if (u < p3) return mix(6000.0, 7500.0, (u - p2) / (p3 - p2));
    if (u < p4) return mix(7500.0, 10000.0, (u - p3) / (p4 - p3));
    return mix(10000.0, 33000.0, pow(saturate((u - p4) / max(1.0 - p4, 0.0001)), 1.6));
}
float CoolStarOutburst(uint key, vec3 seed, float time)
{
    // One asynchronous event slot per 96 simulated seconds. Keep both ends
    // of each slot dark so crossing a slot boundary cannot change the image.
    float clock = time + 150.0 * seed.x;
    float slot = floor(clock / 96.0);
    vec3 event = ParticleRandom(key + uint(slot) * 0x85ebca6bu + 0x7f4a7c15u);
    float age = clock - 96.0 * slot - (5.0 + 54.0 * event.x);
    float rise = mix(2.4, 6.0, event.y);
    float cooling = exp(-max(age - rise, 0.0) / mix(3.5, 6.5, seed.y));
    return mix(0.20, 0.48, event.z) * smoothstep(0.0, rise, age)
        * cooling * (1.0 - smoothstep(24.0, 30.0, age));
}

vec2 ProjectShutter(vec2 view, float depth, float eyeRange, float focalPixels, float pixelScale)
{
    // Differentiate the same stereographic projection used for the star.
    // Rotation alone cannot change the range, so only translation contributes.
    vec3 ray = vec3(view, depth);
    vec3 earlier = cross(shutterRotation.xyz, ray) + shutterTravel.xyz;
    float divisor = depth + eyeRange;
    float delta = earlier.z + dot(ray, shutterTravel.xyz) / eyeRange;
    vec2 shift = (earlier.xy - view * (delta / divisor)) * (focalPixels / divisor);
    float extent = length(shift);
    if (extent <= 0.28 * pixelScale) return vec2(0.0, 0.0);
    return shift * (smoothstep(0.28, 0.65, extent / pixelScale) * min(1.0, 4.5 * pixelScale / extent));
}

struct StarVaryings
{
    vec4 position;
    vec2 local;
    vec3 color;
    vec3 shape; // x = peak flux, y = core sigma, z = halo scale
    vec4 spikes; // x = sensor reach, y = strength, z = focal scale, w = spectral spread
    float halfSize;
    vec2 incidence;
    vec2 motion;
    float kind;
    float foreground;
    vec2 optics; // x = vane sway, y = fringe slide
    float exitPhase; // signed time from contact in wake durations
};
out vec2 starLocal;
flat out vec3 starColor;
flat out vec3 starShape;
flat out vec4 starSpikes;
flat out vec2 starIncidence, starMotion;
flat out float starSize;
flat out float starKind;
flat out float starForeground;
flat out vec2 starOptics;
flat out float starExit;

${encounters}

${binaryOrbit}

${starlight}
${formation}
${cloudLight}
${spectrum}
${galaxies}

StarVaryings StarVS(uint vertexId, uint instanceId)
{
    StarVaryings o;
    o.position = vec4(2.0, 2.0, 2.0, 1.0);
    o.local = vec2(0.0, 0.0);
    o.color = vec3(0.0, 0.0, 0.0);
    o.shape = vec3(0.0);
    o.spikes = vec4(0.0, 0.0, 1.0, 1.0);
    o.halfSize = 0.0;
    o.incidence = vec2(0.0);
    o.motion = vec2(0.0);
    o.kind = 0.0;
    o.foreground = 0.0;
    o.optics = vec2(0.0);
    o.exitPhase = 0.0;

    if (encounterInfo.y > 0.5) {
        uint slots = uint(encounterInfo.z);
        if (instanceId < slots) SetMeteorVertex(vertexId, instanceId, o);
        else SetEncounterVertex(vertexId, instanceId - slots, o);
        o.shape.x *= encounterInfo.w;
        return o;
    }
    uint n0 = uint(counts2.y);
    uint n1 = uint(counts2.z);
    uint n2 = uint(counts2.w);
    uint total = n0 + n1 + n2;
    if (instanceId >= total) {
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

    bool cluster = layer == 0u && (k & 511u) < 64u;
    // Each surveyed pair uses two existing near-layer slots at every quality level.
    bool pair = layer == 2u && k < 64u;
    bool illuminator = layer == 2u && k >= 64u && k < 189u;
    uint member = cluster ? k & 63u : (pair ? k & 1u : 0u);
    float cubeSize = pair ? 5200.0 : starOffset[layer].w;
    vec3 rel;
    float fade;
    uint systemKey;
    if (pair)
    {
        uint slot = k >> 1u;
        vec4 center = binaryCenters[slot];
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
        uint systemIndex = ParticleKey(k - member + layer * 0xa24baed5u);
        vec3 anchor = ParticleRandom(systemIndex) - starOffset[layer].xyz / cubeSize;
        vec3 wrap = floor(anchor + 0.5);
        anchor -= wrap;
        vec3 edge = abs(anchor);
        fade = 1.0 - smoothstep(0.42, 0.50, max(edge.x, max(edge.y, edge.z)));
        if (fade <= 0.00001) return o;

        // Recover the absolute tile of the anchor. Its offset, luminosity and
        // colour stay fixed through a camera rebase and change only beyond the fade.
        uvec3 cells = uvec3(ivec3(wrap));
        uint delta = cells.x * 73856093u + cells.y * 19349663u + cells.z * 83492791u;
        uint tile = (uint(palette[layer].w) - delta) & 0x00ffffffu;
        systemKey = systemIndex + tile * 0x27d4eb2du;
        vec3 jitter = ParticleRandom(systemKey + 0x62a9d9edu) - 0.5;
        rel = (anchor + jitter * 0.14) * cubeSize;
    }
    uint key = systemKey + member;
    vec3 h2 = ParticleRandom(key + 0xa24baed5u);
    float gate = pair || illuminator ? 1.0 : saturate(quality.y / max(tuning.w, 0.001)) - h2.x;
    if (gate <= 0.0) return o;
    float gateFade = smoothstep(0.0, 0.05, gate) * CatalogLight(k, layer);
    if (cluster || pair) rel += SystemOffset(pair, member, systemKey, cubeSize);
    // Stereographic projection preserves the local shape of a star field
    // even at the corners. The widest views can cross the forward hemisphere.
    float depth = dot(rel, camForward.xyz);
    float distanceSq = dot(rel, rel);
    float eyeRange = sqrt(distanceSq);
    float divisor = eyeRange + depth;
    if (eyeRange <= camForward.w || divisor <= 0.00001 * eyeRange) return o;

    float aspect = camRight.w;
    float projScaleY = camUp.w;
    float pixel = SensorScale();
    float lensScale = pixel * clamp(projScaleY * 0.33725425, 0.72, 1.35);

    vec2 corner = vec2(((vertexId & 1u) != 0u) ? 1.0 : -1.0, ((vertexId & 2u) != 0u) ? 1.0 : -1.0);

    vec2 view = vec2(dot(rel, camRight.xyz), dot(rel, camUp.xyz));
    vec2 ndcCenter = view * vec2(projScaleY / aspect, projScaleY) / divisor;
    uint population = pair || illuminator ? 2u : StellarClass(layer, h2.z);
    float limit = StarMargin(population, pixel, lensScale);
    if (any(greaterThan(abs(ndcCenter), vec2(1.0 + limit * viewport.zw * 2.0)))) return o;

    // The richness gate depends on the system seed alone. Compensate for
    // cube corners in flux, so a change of viewing direction cannot cull a star.
    float inverseDistance = 1.0 / eyeRange;
    vec4 region = Formation(distanceOffset.xyz + rel);
    vec3 dir = abs(rel) * inverseDistance;
    float axisMax = max(dir.x, max(dir.y, dir.z));
    float falloff = 0.44 / (0.135 + distanceSq / (cubeSize * cubeSize));

    // Independent stellar properties give even close pairs distinct spectra.
    vec3 h3 = ParticleRandom(key + 0xb7e15163u);
    vec3 source = ParticleRandom(key + 0x5bf03635u);
    // Select ordinary stars below the 0.935 beacon threshold for both
    // members. The primary sits closer to the barycenter, so it is modelled
    // as the hotter and brighter star of the pair.
    float tail = pair
        ? mix(member == 0u ? 0.905 : 0.860, member == 0u ? 0.932 : 0.900, source.x)
        : illuminator ? CloudBrightness(source.x) : source.x;
    float peak;
    float sigma;
    float haloScale;
    float budget = layer == 0u ? 66000.0 : (layer == 1u ? 29000.0 : 7500.0);
    float flux = CatalogFlux(k, budget);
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
    float thermal = pair
        ? (member == 0u ? mix(0.35, 1.0, source.z) : mix(0.0, 0.65, source.z))
        : illuminator ? CloudHeat(source.z) : source.z;
    float temp = StellarTemperature(thermal, tail);
    vec3 tint = StarTint(key, StellarColor(temp));
    bool beacon = population == 2u && tail > 0.935;
    if (beacon && temp < 4400.0 && h2.y < 0.65)
    {
        // A cool giant brightens and reddens during an outburst, like a Mira variable.
        float outburst = CoolStarOutburst(key, h2, cloudCenter.w);
        tint = (tint + outburst * vec3(1.0, 0.48, 0.18)) / (1.0 + 0.75 * outburst);
        peak *= 1.0 + 1.35 * outburst;
    }
    vec2 uv = ndcCenter * 0.5 + 0.5;
    vec4 localDust = textureLod(SourceA, uv, 0.0);
    vec4 banks = textureLod(SourceB, uv, 0.0);
    o.color = ObserveStar(tint, temp, h3.z) * StarTransmission(localDust, banks, eyeRange, distanceStyle.w);

    // The variance of a unit-width pixel is 1/12. Integrating a subpixel
    // point spread over that footprint removes the grid shimmer during flight.
    float variance = sigma * sigma + 1.0 / 12.0;
    peak *= (sigma * sigma) / variance;
    sigma = sqrt(variance);
    vec2 motion = ProjectShutter(view, depth, eyeRange, viewport.y * projScaleY * 0.5, pixel);
    vec2 local = corner * halfSize;
    vec2 sensor = local;
    if (beacon)
    {
        // Select diffraction by incoming brightness. The aperture changes
        // the wings only, preserving the core, halo and variability at zero.
        float incoming = peak * max(o.color.r, max(o.color.g, o.color.b));
        spikeStrength = 0.85 * lensStyle.x * smoothstep(0.958, 0.998, tail)
                      * smoothstep(1.0, 4.0, incoming) * mix(0.78, 1.16, h3.y);
        if (spikeStrength > 0.0001)
        {
            spikeHalf = (14.0 + 90.0 * smoothstep(0.90, 1.0, tail)) * lensScale * lensStyle.y * mix(0.70, 1.34, h3.x);
            spikeSpread = mix(0.55, 1.50, h3.z);
            local = corner * max(halfSize, spikeHalf);
        }
        local += 0.5 * (corner * abs(motion) + motion);
        sensor = local;
        // A live optical assembly never sits perfectly still: focus breathing
        // changes the core width, the secondary-support diffraction pattern
        // sways and its fringes slide, and the guiding point wanders by a
        // fraction of a pixel. All phases follow the simulation clock, so a
        // paused universe stays frozen while live video keeps moving.
        float phase = 6.2831853 * h3.x + dot(2.0 * view / divisor, vec2(9.0, -6.5));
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
        vec2 wander = vec2(sin(0.83 * clock + 1.9 * phase), sin(1.07 * clock - 1.3 * phase + 2.0)) * (0.34 * pixel * drift);
        sensor += wander;
        float sway = 0.055 * (0.62 * sin(0.77 * clock + phase) + 0.38 * sin(1.29 * clock - 1.7 * phase + 1.0)) * drift;
        float slide = 0.62 * (0.60 * sin(0.93 * clock + 0.6 * phase) + 0.40 * sin(1.57 * clock - phase + 0.5)) * drift;
        o.optics = vec2(sway, slide);
    }
    else
    {
        // Match the second moment of the moving point spread in the vertex
        // shader. Stretch along the shutter path and conserve integrated light.
        float gain = 1.0 / (12.0 * variance);
        float stretch = sqrt(1.0 + dot(motion, motion) * gain);
        sensor += motion * (0.5 + dot(local, motion) * gain / (stretch + 1.0));
        peak /= stretch;
        motion = vec2(0.0, 0.0);
    }
    o.position = vec4(ndcCenter + sensor * viewport.zw * 2.0, 0.5, 1.0);
    o.local = local;
    o.shape = vec3(peak, sigma, haloScale);
    o.spikes = vec4(spikeHalf, spikeStrength, lensScale, spikeSpread);
    o.halfSize = halfSize;
    o.incidence = view * inverseDistance;
    o.motion = motion;
    return o;
}
void main() {
    StarVaryings star = StarVS(uint(gl_VertexID), uint(gl_InstanceID));
    gl_Position = star.position;
    starLocal = star.local;
    starColor = star.color;
    starShape = star.shape;
    starSpikes = star.spikes;
    starSize = star.halfSize;
    starIncidence = star.incidence;
    starMotion = star.motion;
    starKind = star.kind;
    starForeground = star.foreground;
    starOptics = star.optics;
    starExit = star.exitPhase;
}
`;

export const starFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 starLocal;
flat in vec3 starColor;
flat in vec3 starShape;
flat in vec4 starSpikes;
flat in vec2 starIncidence, starMotion;
flat in float starSize;
flat in float starKind;
flat in float starForeground;
flat in vec2 starOptics;
flat in float starExit;
vec2 PupilSinc(vec2 x)
{
    vec2 a = max(abs(x), 0.0001);
    return sin(a) / a;
}

float VaneBand(vec2 p, float pixelContrast, float slide)
{
    // Each opposing vane pair spans radii 0.21 to 1.0 in the annular pupil.
    // Its Fourier amplitude is sinc along and across the vane, with a cosine
    // for the separation between the two segments. Work in intensity at the sensor.
    // A wavefront tilt shifts the fringe terms without moving the pupil envelope.
    vec2 along = p * 0.0638 + vec2(slide, -0.83 * slide); // 2.2 radians/reference pixel, vane width = 0.029 diameters
    vec2 across = p.yx;
    vec2 slit = PupilSinc(0.869 * across);
    vec2 phase = 2.662 * across + vec2(slide * 1.35, -slide * 1.05);
    vec2 coherence = 0.5 + 0.5 * pixelContrast * cos(phase) * PupilSinc(0.20 * phase);

    // Integrate the cosine numerator of sinc squared over a 40% wavenumber
    // band. The bandwidth fills the monochromatic nulls as the wings fade.
    vec2 extent = max(abs(along), 0.025);
    vec2 fringes = 1.0 - cos(2.0 * extent) * PupilSinc(0.40 * extent);
    vec2 envelope = fringes / (2.0266667 * extent * extent);
    vec2 cutoff = 1.0 - smoothstep(vec2(3.0), vec2(5.0), abs(across));
    return dot(slit * slit * coherence * envelope, cutoff);
}

vec3 DeepFieldDiffraction(vec2 p, vec2 incidence, float footprint, float spread, float sway, float slide)
{
    float fieldSq = dot(incidence, incidence);
    // The vane axes stay straight on the sensor, with a slow optical sway
    // that rotates the whole striped pattern around the star.
    vec2 baseAxis = vec2(0.9781476, 0.2079117);
    float cs = cos(sway);
    float sn = sin(sway);
    vec2 axis = vec2(baseAxis.x * cs - baseAxis.y * sn, baseAxis.x * sn + baseAxis.y * cs);
    vec2 across = vec2(-axis.y, axis.x);
    vec2 q = vec2(dot(p, axis), dot(p, across));
    if (min(abs(q.x), abs(q.y)) > 6.4) return vec3(0.0, 0.0, 0.0);

    // Wavelength dilates the pupil image. Residual lateral color moves it
    // radially by a fraction of a pixel, with zero displacement on axis, so
    // off-axis beacons show separated spectral fringes along each vane.
    vec2 lateral = (2.9 * spread) * fieldSq * vec2(dot(incidence, axis), dot(incidence, across));
    float sensorPhase = 1.331 * footprint;
    vec3 wavelengths = vec3(1.0 + 0.17 * spread, 1.0, 1.0 - 0.16 * spread);
    vec3 pixelPhase = min(sensorPhase / wavelengths, vec3(3.14159265));
    // The detector's charge spread damps the narrow interference fringes.
    vec3 diffusion = 1.331 / wavelengths;
    vec3 contrast = sin(pixelPhase) / pixelPhase * exp(-0.5 * diffusion * diffusion);
    float green = VaneBand(q, contrast.g, slide);
    float red = VaneBand((q - 0.18 * lateral) / wavelengths.r, contrast.r, slide);
    float blue = VaneBand((q + 0.17 * lateral) / wavelengths.b, contrast.b, slide);
    vec3 band = mix(vec3(green, green, green), vec3(red, green, blue), saturate(0.38 + 0.22 * spread));
    return band * (1.0 - 0.52 * fieldSq);
}

vec3 StarSensorSample(vec2 p, vec3 color, vec3 shape, vec4 spikes, float halfSizeValue, vec2 incidence, vec2 optics)
{
    float halfSize = max(halfSizeValue, 0.001);
    vec2 norm = p / halfSize;
    float border = saturate(1.0 - dot(norm, norm));
    float window = border * border;

    float peak = shape.x;
    float sigma = max(shape.y, 0.001);
    float haloScale = max(shape.z, 0.001);
    float r2 = dot(p, p);
    float r = sqrt(r2);

    float core = exp(-r2 / (2.0 * sigma * sigma));
    float halo = exp(-r / haloScale);
    float haloWide = exp(-r / (haloScale * 2.6));

    // The wider aureole leans toward the blue end because short wavelengths
    // scatter more in the optics, as in a real camera glare.
    vec3 scattering = color * vec3(0.856, 0.898, 1.0);

    vec3 c = color * (peak * core);
    c += color * (peak * 0.040 * halo) * window;
    c += scattering * (peak * 0.018 * haloWide) * window;

    if (spikes.y > 0.0001 && r < spikes.x)
    {
        float flareWindow = 1.0 - smoothstep(0.56 * spikes.x, spikes.x, r);
        vec2 offset = p / spikes.z;
        vec3 flare = DeepFieldDiffraction(offset, incidence, 1.0 / spikes.z, spikes.w, optics.x, optics.y);
        // Push the wing tint past the star's core color; the blackbody base
        // keeps cool stars amber and hot stars blue-white while the spread
        // controls how strongly the bands separate along each vane.
        float wingLuma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        vec3 wingTint = max(mix(vec3(wingLuma), color, 1.45), vec3(0.0));
        c += wingTint * (peak * spikes.y * 0.105 * flareWindow * flareWindow) * flare;
    }

    return max(c, 0.0);
}
#define TRANSIT_FRAGMENT
${encounters}
#undef TRANSIT_FRAGMENT

${dustShader}
#define GALAXY_FRAGMENT
${galaxies}
#undef GALAXY_FRAGMENT
out vec4 outputColor;
void main() {
    if (starKind > 2.5) {
        outputColor = vec4(GalaxyLight(starLocal, starColor, starShape, starSpikes, starOptics, starIncidence, starSize,
            starForeground, gl_FragCoord.xy * viewport.zw), 0.0);
        return;
    }
    if (starKind > 1.5) {
        outputColor = vec4(TransitLight(starLocal, starColor, starShape, starSpikes, starIncidence,
            starMotion, starSize, starForeground, starOptics, starExit), 0.0);
        return;
    }
    if (starKind > 0.5) {
        outputColor = vec4(MeteorSample(starLocal, starColor, starShape, starSpikes, starIncidence, starExit), 0.0);
        return;
    }
    vec3 current = StarSensorSample(starLocal, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    if (dot(starMotion, starMotion) <= 0.0001) {
        outputColor = vec4(current, 0.0);
        return;
    }
    // Simpson integration across the open shutter preserves total light.
    vec3 middle = StarSensorSample(starLocal - 0.5 * starMotion, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    vec3 earlier = StarSensorSample(starLocal - starMotion, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    outputColor = vec4((current + 4.0 * middle + earlier) / 6.0, 0.0);
}
`;

const cloudLighting = cloudColors + "\nconst vec3 kCloudKeyLight = vec3(0.36284, 0.58457, -0.72568);";

export const seedVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${cloudLighting}
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
${cloudShapes}
uniform ivec4 seedWindow;
uniform vec4 cloudCenter, cloudOffset;
uniform vec4 starStyle, lensStyle, gasStyle;
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
const float kTwoPi = 6.28318530718;
${particleRandom}
${formation}
${cloudLight}
${cloudSites}
vec3 NoiseVec(vec3 p, out vec3 slope)
{
    ivec3 i = ivec3(floor(p));
    vec3 f = fract(p);
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

    // Adjacent cells share exactly the same integer keys on every face.
    uvec3 stepKey = uvec3(73856093u, 19349663u, 83492791u);
    uvec3 cell = uvec3(i) * stepKey;
    uint corner = ParticleKey(0x4f1bbcddu) + cell.x + cell.y + cell.z;
    vec3 a = ParticleRandom(corner);
    vec3 b = ParticleRandom(corner + stepKey.x);
    vec3 c = ParticleRandom(corner + stepKey.y);
    vec3 d = ParticleRandom(corner + stepKey.x + stepKey.y);
    vec3 e = ParticleRandom(corner + stepKey.z);
    vec3 g = ParticleRandom(corner + stepKey.x + stepKey.z);
    vec3 h = ParticleRandom(corner + stepKey.y + stepKey.z);
    vec3 k = ParticleRandom(corner + stepKey.x + stepKey.y + stepKey.z);

    vec3 x00 = mix(a, b, u.x);
    vec3 x10 = mix(c, d, u.x);
    vec3 x01 = mix(e, g, u.x);
    vec3 x11 = mix(h, k, u.x);
    // Differentiate the same interpolant used to lay down the density.
    // This reuses the eight lattice corners without extra noise samples.
    vec3 t = f * (1.0 - f);
    slope = 30.0 * t * t * vec3(
        mix(mix(b.x - a.x, d.x - c.x, u.y), mix(g.x - e.x, k.x - h.x, u.y), u.z),
        mix(x10.x - x00.x, x11.x - x01.x, u.z),
        mix(x01.x - x00.x, x11.x - x10.x, u.y));
    return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}

vec3 NoiseVec(vec3 p)
{
    vec3 unused;
    return NoiseVec(p, unused);
}

float NoiseS(vec3 p)
{
    return NoiseVec(p).x;
}

float Fbm3S(vec3 p, out vec3 slope)
{
    // Keep only the coarse gradient so smaller octaves cannot break a strand.
    float sum = 0.5000 * NoiseVec(p, slope).x;
    p = p * 2.03 + vec3(17.1, 9.2, 13.7);
    sum += 0.2500 * NoiseS(p);
    p = p * 2.01 + vec3(5.3, 21.7, 8.9);
    sum += 0.1250 * NoiseS(p);
    return sum * (1.0 / 0.875);
}

float Fbm3S(vec3 p)
{
    vec3 unused;
    return Fbm3S(p, unused);
}

float Fbm4S(vec3 p)
{
    float sum = 0.0;
    sum += 0.50000 * NoiseS(p);
    p = p * 2.03 + vec3(17.1, 9.2, 13.7);
    sum += 0.25000 * NoiseS(p);
    p = p * 2.01 + vec3(5.3, 21.7, 8.9);
    sum += 0.12500 * NoiseS(p);
    p = p * 1.99 + vec3(11.9, 3.1, 27.3);
    sum += 0.06250 * NoiseS(p);
    return sum * (1.0 / 0.9375);
}

vec3 Fbm3Vec(vec3 p)
{
    vec3 sum = 0.5 * NoiseVec(p);
    p = p * 2.03 + vec3(17.1, 9.2, 13.7);
    sum += 0.25 * NoiseVec(p);
    p = p * 2.01 + vec3(5.3, 21.7, 8.9);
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
    vec3 normal;
    float tone;
    float pocket;
};

Fields EvaluateFields(vec3 worldInCells)
{
    vec3 q = worldInCells + vec3(3.17, 1.91, 7.09);

    vec3 wt = Fbm3Vec(q * 1.12 + vec3(7.3, 0.0, 0.0));
    vec3 qw = q + (wt - 0.5) * 1.42;

    float base = Fbm4S(qw * 0.94 + 11.3);
    float detail = Fbm3S(qw * 2.80 + (wt - 0.5) * 1.55 + 23.7);
    vec3 wallNormal, ridgeNormal, dustNormal;
    float bubble = Fbm3S(q * 0.60 + 47.1, wallNormal);
    float ridgeRaw = Fbm3S(qw * 1.82 + 31.9, ridgeNormal);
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
    vec3 sheet = qw * vec3(1.35, 3.40, 1.10) + (wt - 0.5) * 0.95;
    float fold = Fbm3S(sheet + vec3(71.8, 39.4, 18.2), dustNormal);
    float coldLanes = 1.0 - smoothstep(0.027, 0.123, abs(fold - 0.49));
    float coldBody = smoothstep(0.51, 0.685, base + 0.19 * (detail - 0.5));
    f.tone = CloudTone(wt, detail, shape.rim);
    f.pocket = CloudPocket(wt, shape.density, shape.cloud, shape.rim);
    f.coldDust = coldBody * (0.14 + 0.86 * coldLanes) * (1.0 - 0.88 * shape.cavity);
    f.normal = mix(mix(ridgeNormal, wallNormal, shape.rim),
                    dustNormal * vec3(1.35, 3.40, 1.10), coldBody * coldLanes);
    return f;
}

vec4 PaletteWeights(Fields f)
{
    // Store the four mixing weights so changing palette preserves the material.
    float detailTrend = smoothstep(0.45, 0.88, f.detail);
    float accent = 0.24 * detailTrend * f.cloud;
    vec4 weights = vec4(1.0 - accent, 0.0, 0.0, accent);
    weights = mix(weights, vec4(0, 1, 0, 0), saturate(0.90 * f.cavity + 0.42 * f.rim));
    float filament = saturate(1.12 * f.filament + 0.34 * f.rim);
    weights = mix(weights, vec4(0, 0, 1, 0), filament * 0.92);
    float tips = saturate(f.filament * smoothstep(0.60, 0.92, f.detail) * 0.62 + f.rim * 0.22);
    weights = mix(weights, vec4(0, 1, 0, 0), tips);
    // A soft winner-take-most mix keeps each feature close to one palette
    // family, so complementary palette colours do not grey out where they meet.
    weights = weights * weights * weights;
    return weights / max(dot(weights, vec4(1.0)), 0.0001);
}
struct CloudSite
{
    vec4 geometry;  // xyz = cell-relative position, w = packed radius and incident light
    vec4 weights;   // emission in the four palette colors
    vec4 light;     // scattered light, dust optical depth, strand frame, cloud material
};
out vec4 geometry, weights, light;
void WriteSite(CloudSite site) {
    geometry = site.geometry;
    weights = site.weights;
    light = site.light;
}

void main()
{
    gl_Position = vec4(0.0);
    geometry = vec4(0.0);
    weights = vec4(0.0);
    light = vec4(0.0);
    uint id;
    vec3 material, jitter, field;
    float band;
    if (!CloudAddress(uint(gl_VertexID), id, material, jitter, field, band) || band < 0.0) return;
    vec3 rnd = ParticleRandom(id + 0x1b56c4e9u);

    CloudSite result = CloudSite(vec4(0), vec4(0), vec4(0));
    Fields f = EvaluateFields(field);
    // Every site keeps its world-fixed field position. The camera can pass
    // close to any site in the window; GasVS fades those passes by distance.
    float radius = mix(20.0, 56.0, pow(max(rnd.y, 0.0), 2.1));
    radius *= 1.0 + 0.85 * saturate((rnd.z - 0.925) / 0.075);
    radius *= 0.82 + 0.36 * f.cloud;
    vec3 world = (cloudCenter.xyz + material) * tuning.z;
    vec4 region = Formation(world);
    float weight = max(f.density, 0.64 * f.coldDust) * (32.0 / radius) * (1.0 + 0.95 * region.x);
    if (weight < 0.000006)
    {
        WriteSite(result);
        return;
    }

    // Bake local visibility along the incident stellar flux. Keep the two
    // density probes close to the illuminated face near a bright source.
    CloudLight stars = IncidentStarlight(world, kCloudKeyLight);
    vec3 lightStep = stars.direction * (0.34 / (1.0 + 1.8 * stars.power));
    Fields toward = EvaluateFields(field + lightStep);
    Fields away = EvaluateFields(field - lightStep);
    float facing = saturate(0.5 + 1.60 * (away.density - toward.density));
    float selfShadow = exp(-1.15 * (toward.density + 0.50 * toward.filament));
    float illumination = 0.12 + (0.62 + 0.80 * facing) * selfShadow * (1.0 + 2.45 * stars.power);

    vec3 grain = ParticleRandom(id + 0x243f6a89u);
    float threshold = grain.x;
    float dust = smoothstep(threshold - 0.16, threshold + 0.16, f.dustFraction);
    float opacity = (0.075 + 0.44 * f.dust + 0.060 * f.filament) * (0.75 + 0.55 * jitter.z);
    float emission = 0.030 + 0.078 * f.density + 0.520 * f.rim + 0.270 * f.filament + 0.060 * f.cavity;
    float coldCore = smoothstep(0.12, 0.72, f.coldDust);
    float radiance = emission * (1.0 - dust) * (1.0 - 0.94 * coldCore) * weight * (0.86 + 0.28 * grain.y) * illumination;
    float heat = saturate(f.rim * 0.62 + f.filament * 0.62 + f.cavity * 0.32);
    // Follow the ridges of the gas and dust through the local formation.
    // The strongest octave varies smoothly over many neighboring sites.
    vec3 strand = cross(f.normal, region.yzw);
    float frame = band + floor(min(rnd.x, 0.9999995) * 1024.0) / 1024.0
                      + PackDirection(strand) / 4194304.0;
    float scattering = 0.30 * heat * heat * (0.65 + 0.35 * f.detail) + 0.46 * stars.power;
    float tone = saturate(f.tone + 0.34 * stars.warmth);
    // Radius is bounded by 56 * 1.85 * 1.18. Keep 1/16 unit resolution
    // and use the remaining 13 bits for direction and spectral family.
    float lens = floor(radius * 16.0 + 0.5) * 8192.0 + 2.0 * PackDirection(stars.direction)
                     + step(0.030, stars.warmth);
    result.geometry = vec4(material, lens);
    result.weights = PaletteWeights(f) * radiance;
    result.light = vec4(scattering * radiance,
                          (opacity * dust + 1.65 * f.coldDust) * weight * 0.48,
                          frame, CloudMaterial(floor(grain.z * 4.0), tone,
                              CoreBlend(f.pocket, toward.density, away.density, coldCore, dust), RegionBand(region.yzw)));
    WriteSite(result);
}
`;

export const gasVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec4 spectrumWeights;
${spectrum}
${cloudColors}
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
uniform vec4 cloudCenter, cloudOffset, distanceOffset;
uniform vec4 starStyle, lensStyle, gasStyle;
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
const float kTwoPi = 6.28318530718;
struct CloudSite
{
    vec4 geometry;  // xyz = cell-relative position, w = packed radius and incident light
    vec4 weights;   // emission in the four palette colors
    vec4 light;     // scattered light, dust optical depth, strand frame, cloud material
};
uniform ivec4 flowInfo;
uniform vec4 detailLight;
uniform vec4 flowSource[8], flowCenter[8], flowPole[8], flowGrid[8], flowAxis[8];
${particleRandom}
${cloudLight}
${binaryOrbit}
${cloudFlow}
${cloudInterior}
struct GasVaryings
{
    vec4 position;
    vec2 local;
    vec4 color;
    uint spriteChannel;
    vec4 currents;
    vec4 core;  // rgb = primary core emission, a = core blend strength
    vec4 core2; // rgb = secondary core emission, a = color bias
    vec2 dustColumn;
};
out vec2 gasLocal;
flat out vec2 gasColumn;
flat out vec4 gasColor, gasCurrents, gasCore, gasCore2;
flat out uint gasChannel;

layout(location=0) in vec4 geometry;
layout(location=1) in vec4 weights;
layout(location=2) in vec4 light;
vec3 ToView(vec3 v)
{
    return vec3(dot(v, camRight.xyz), dot(v, camUp.xyz), dot(v, camForward.xyz));
}

GasVaryings GasVS(uint vertexId)
{
    GasVaryings o = GasVaryings(vec4(0), vec2(0), vec4(0), 0u, vec4(0), vec4(0), vec4(0), vec2(0));
    o.position = vec4(2.0, 2.0, 0.5, 1.0);
    CloudSite site = CloudSite(geometry, weights, light);
    // Measure the strand before quality-dependent normalization.
    float contrast = saturate(24.0 * (site.weights.z + site.light.y));
    float strand, incident;
    ResolveSite(site, strand, incident);
    float radius = site.geometry.w;
    if (radius == 0.0) return o;

    if (quality.w > 0.0)
    {
        o.spriteChannel = 4u;
        DepositCloud(gl_VertexID, site, o.position, o.color);
        return o;
    }
    CloudFlow flow = TransportCloud(gl_InstanceID, site.geometry.xyz, site.light.z / kTwoPi);
    float veil = flow.visibility;
    if (veil <= 0.0) return o;
    vec3 rel = flow.position;
    vec3 view = ToView(rel);
    vec2 projection = vec2(camUp.w / camRight.w, camUp.w);
    float eyeRange = length(rel);
    o.dustColumn = vec2(eyeRange, 0.0);
    float mist = 1.0 - smoothstep(105.0, 330.0, eyeRange);
    float extent = 1.10 * radius * (1.0 + 0.22 * mist) * (1.0 + 0.54 * flow.stretch);
    float range = eyeRange / extent;
    bool interior = range < 1.6;
    bool crossing = range < 3.8;
    float clearance = 0.44 + 0.56 * smoothstep(1.7, 6.0, range);
    vec3 dir = rel / max(eyeRange, 0.0001);
    float angle = site.light.z;
    vec2 corner = vec2(((vertexId & 1u) != 0u) ? 1.0 : -1.0, ((vertexId & 2u) != 0u) ? 1.0 : -1.0);
    if (interior)
    {
        if (!CloudBounds(view, 0.52 * extent, projection, corner, o.local)) return o;
        o.position = vec4(o.local * projection, 0.5, 1.0);
    }
    else
    {
        float divisor = eyeRange + view.z;
        if (divisor <= 0.00001 * eyeRange) return o;
        if (view.z < -0.5 * eyeRange && length(view.xy) <= 1.5 * extent) return o;
        vec2 center = view.xy / divisor;
        // Reserve enough room for both the chord and the atlas throughout
        // their blend. Stretch is continuous as a wisp crosses the sensor.
        float scale = extent * (0.76 + 0.24 * smoothstep(2.4, 5.0, range)) / divisor;
        float strength = (0.30 + 0.44 * contrast) * (0.50 + 0.65 * angle / kTwoPi)
                             * smoothstep(3.8, 6.1, range) * (1.0 - flow.stretch);
        vec2 limit = 1.0 + 1.415 * (1.0 + strength) * scale * projection;
        if (any(greaterThan(abs(center) * projection, limit))) return o;

        vec3 n = normalize(vec3(0.37, 0.84, 0.40) + 0.25 * vec3(cos(angle), sin(angle), cos(2.0 * angle)));
        vec3 axis = abs(n.y) < 0.90 ? vec3(0, 1, 0) : vec3(1, 0, 0);
        vec3 u = normalize(cross(axis, n));
        vec3 tangent = u * cos(angle) + cross(n, u) * sin(angle);
        vec3 up = normalize(cross(dir, abs(dot(dir, tangent)) > 0.99999 ? n : tangent));
        vec3 right = cross(up, dir);
        ShapeStrand(strand, dir, strength, right, up);
        flow.stretch *= smoothstep(3.8, 5.2, range);
        ShapeWisp(flow, dir, right, up);
        vec3 x = ToView(right);
        vec3 y = ToView(up);
        vec2 axisX = (x.xy - center * x.z) * scale;
        vec2 axisY = (y.xy - center * y.z) * scale;
        o.position = vec4((center + axisX * corner.x + axisY * corner.y) * projection, 0.5, 1.0);
        o.local = corner * 1.10;
        if (crossing) o.core2 = vec4(axisX, axisY) / 1.10;
    }
    vec3 scattering = mix(vec3(0.78, 0.86, 1.0), vec3(1.13, 0.77, 0.52), 2.0 * fract(incident * 0.5));
    vec3 emission = palette[0].rgb * site.weights.x + palette[1].rgb * site.weights.y
                          + palette[2].rgb * site.weights.z + palette[3].rgb * site.weights.w
                          + scattering * site.light.x;
    vec3 mergedEmission = (emission + vec3(0.045,0.33,1.25) * gasStyle.x *
        (site.weights.x + 0.5 * site.weights.y + 0.26 * site.light.x)) *
        max(0.15, 1.0 + (gasStyle.y-1.0) * (smoothstep(0.0001,0.018,site.weights.z) - 0.28));
    float cosLight = dot(dir, ReadDirection(floor(incident * 0.5))) * saturate(range);
    float forward = CloudScattering(cosLight);
    vec3 scatterTint = palette[1].rgb * 0.55 + palette[0].rgb * 0.30 + palette[2].rgb * 0.15;
    float mergedLuma = dot(mergedEmission, vec3(0.2126, 0.7152, 0.0722));
    vec3 litEmission = mergedEmission * (0.74 + 0.78 * forward) + scatterTint * (mergedLuma * 0.42 * forward * forward);
    float dustDepth = site.light.y;
    float radiance = dot(litEmission, vec3(0.2126, 0.7152, 0.0722));
    float localMix = palette[3].w;
    float tone, pocket, region;
    ReadCloudMaterial(site.light.w, tone, pocket, region);
    tone = RegionTone(tone, region, distanceOffset.w);
    vec3 body = RegionPigment(mix(litEmission, CloudTint(tone, radiance), localMix), region, distanceOffset.w);
    vec3 veilColor = radiance * vec3(0.84, 0.92, 1.0);
    vec3 closeEmission = mix(body, veilColor, 0.52 * mist);
    vec3 closeCore = closeEmission;
    vec3 closeCore2 = closeEmission;
    if (pocket > 0.0 && !crossing)
    {
        // Nearby layers share a hue range. The atlas picks out individual
        // folds inside it, leaving the wispy edges at the base color.
        float warmth = smoothstep(0.30, 0.70, tone);
        vec3 first = mix(palette[1].rgb, palette[2].rgb, warmth);
        vec3 second = mix(palette[3].rgb, palette[0].rgb, warmth);
        float centerTone = 0.22 + 0.56 * tone;
        closeCore = mix(CoreLight(first, body, radiance, centerTone - 0.19, localMix), veilColor, 0.52 * mist);
        closeCore2 = mix(CoreLight(second, body, radiance, centerTone + 0.19, localMix), veilColor, 0.52 * mist);
    }
    float closeDust = (dustDepth + 0.20 * mist * radiance) * (1.0 - 0.36 * mist);
    HeatCloud(flow, closeEmission, closeCore, closeCore2, closeDust, radiance, tone, pocket);
    ObserveCloud(closeEmission, closeCore, closeCore2, closeDust, radiance, tone, pocket);
    float extentFade = clearance * veil * quality.x;
    // Dark dust is a signed offset around the calibrated dust opacity:
    // -0.10 removes 10% and +0.10 adds 10%, with 0.00 as the standard environment.
    o.color = vec4(closeEmission * (1.0 - 0.46 * mist), closeDust * (1.0 + gasStyle.z)) * extentFade;
    // Shield the inner knots, with less extinction through infrared
    // filters and in plasma heated by a passing compact object.
    float cold = (1.0 - flow.heat) * (1.0 - 0.86 * spectrumWeights.x - 0.94 * spectrumWeights.y);
    o.dustColumn.y = 0.37 * radiance * extentFade * cold * (1.0 + gasStyle.z)
                   * smoothstep(1.6, 3.8, range);
    if (crossing)
    {
        vec3 sphere = view / (0.52 * extent);
        o.core = vec4(sphere, 1.0 - dot(sphere, sphere));
        if (interior)
        {
            o.spriteChannel = 5u;
            return o;
        }
    }
    else
    {
        float visibility = (1.0 - 0.46 * mist) * extentFade;
        o.core = vec4(closeCore * visibility, 0.82 * pocket * smoothstep(3.8, 5.2, range));
        o.core2 = vec4(closeCore2 * visibility, 0.24 * (tone - 0.5));
    }
    o.spriteChannel = uint(site.light.w);
    if (crossing) o.spriteChannel += 8u;
    float seed = angle / kTwoPi;
    float t = gasStyle.w * (0.78 + 0.46 * seed);
    o.currents = fract(seed * vec4(1.0, 3.61, 4.28, 2.77) + t * vec4(0.127, -0.101, -0.193, 0.179));
    return o;
}
void main() {
    GasVaryings gas = GasVS(uint(gl_VertexID));
    gl_PointSize = 1.0;
    gl_Position = gas.position;
    gasLocal = gas.local;
    gasColumn = gas.dustColumn;
    gasColor = gas.color;
    gasChannel = gas.spriteChannel;
    gasCurrents = gas.currents;
    gasCore = gas.core;
    gasCore2 = gas.core2;
}
`;

export const gasFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
struct GasVaryings
{
    vec4 position;
    vec2 local;
    vec4 color;
    uint spriteChannel;
    vec4 currents;
    vec4 core;
    vec4 core2;
};
in vec2 gasLocal;
flat in vec2 gasColumn;
flat in vec4 gasColor, gasCurrents, gasCore, gasCore2;
flat in uint gasChannel;
uniform sampler2D SpriteAtlas;
${cloudInterior}
${dustShader}
layout(location=0) out vec4 outputColor;
layout(location=1) out vec4 columns;
float Wave(float phase)
{
    float x = fract(phase) - 0.5;
    return 16.0 * x * (0.5 - abs(x));
}

vec4 GasPS(GasVaryings i)
{
    if (i.spriteChannel == 4u) return i.color;
    if (i.spriteChannel == 5u) return i.color * CloudChord(i.local, i.core);
    // Every shear has unit Jacobian determinant. Crossing the currents on
    // two axes and two diagonals stirs the entire mask without a fixed pivot.
    vec2 p = i.local;
    p.x += 0.052 * Wave(0.79 * p.y + i.currents.x);
    p.y += 0.052 * Wave(0.91 * p.x + i.currents.y);
    vec2 q = vec2(p.x + p.y, p.y - p.x) * 0.70710678;
    q.x += 0.023 * Wave(1.53 * q.y + i.currents.z);
    q.y += 0.023 * Wave(1.87 * q.x + i.currents.w);
    p = vec2(q.x - q.y, q.x + q.y) * 0.70710678;
    vec4 texel = texture(SpriteAtlas, p * 0.5 + 0.5);
    float coverage = texel[i.spriteChannel & 3u];
    float mask = sqrt(coverage);
    float folds = sqrt(texel[(i.spriteChannel + 1u) & 3u]) - 0.32 * mask;
    float dust = i.color.a + CloudCoreDust(mask, folds, gasColumn.y);
    if (i.spriteChannel >= 8u)
        return vec4(i.color.rgb, dust) * NearCoverage(i.local, i.core, i.core2, coverage);
    // The second mask shares the moving currents. Blend each particle's
    // pigments before its light joins the rest of the gas column.
    float core = smoothstep(0.32, 0.84, mask) * i.core.a;
    float marbling = smoothstep(0.06, 0.45, folds + 0.24 * (p.x - p.y) + i.core2.a);
    vec3 heart = mix(i.core.rgb, i.core2.rgb, marbling);
    vec3 color = mix(i.color.rgb, heart, core);
    return vec4(color, dust) * coverage;
}
void main() {
    outputColor = GasPS(GasVaryings(vec4(0), gasLocal, gasColor, gasChannel, gasCurrents, gasCore, gasCore2));
    columns = outputColor.a * DustWeights(gasColumn.x);
}
`;

export const fullscreenVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
out vec2 uv;
void main() {
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const distanceFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2D;
in vec2 uv;
layout(location=0) out vec4 outputColor;
layout(location=1) out vec4 banks;
uniform sampler2D SourceA;
uniform vec2 gasSize;
vec4 GasSample(vec2 coord) { return textureLod(SourceA, coord, 0.0); }
#define RESOLVE_GAS
${dustShader}
uniform vec4 camUp, camForward, camRight, viewport, quality, palette[4], gasStyle;
uniform vec4 distanceStyle, distanceOffset, spectrumWeights;
uniform ivec4 counts;
float saturate(float n) { return clamp(n, 0.0, 1.0); }
${particleRandom}
${formation}
${spectrum}
${cloudColors}
${cloudShapes}
${distanceShader}
void main() {
    vec3 light = DistanceLight(uv, banks);
    vec4 volume = gasSize == viewport.xy ? GasSample(uv) : ResolveGas(uv, gasSize);
    outputColor = vec4(MixGas(light, volume, distanceStyle.w), 0.0);
}
`;

export const atlasFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
float LatticeValue(ivec2 cell)
{
    uint h = uint(cell.x) * 0x9e3779b9u + uint(cell.y) * 0x85ebca6bu + 0x68bc21ebu;
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    return float(h >> 8) * (1.0 / 16777216.0);
}

float Noise2(vec2 p)
{
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = LatticeValue(i);
    float b = LatticeValue(i + ivec2(1, 0));
    float c = LatticeValue(i + ivec2(0, 1));
    float d = LatticeValue(i + ivec2(1, 1));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float Fbm2(vec2 p)
{
    float sum = 0.5 * Noise2(p);
    p = vec2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + vec2(13.7, 4.3);
    sum += 0.25 * Noise2(p);
    p = vec2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + vec2(6.1, 17.9);
    sum += 0.125 * Noise2(p);
    p = vec2(p.x * 1.84 - p.y * 0.71, p.x * 0.71 + p.y * 1.84) + vec2(21.3, 8.7);
    sum += 0.0625 * Noise2(p);
    return sum * (1.0 / 0.9375);
}

vec2 Rotate(vec2 p, float a)
{
    float s = sin(a);
    float c = cos(a);
    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

float Puff(vec2 p, float seed, vec2 drift)
{
    float r = length(p);
    float border = 1.0 - smoothstep(0.80, 0.985, r);
    if (border <= 0.0001) return 0.0;

    // Vector domain warp bends each puff into asymmetric tendrils. The warp is purely
    // noise driven: no polar or angular terms, so puffs never form pinwheels or spirals.
    vec2 q = p * 1.30 + drift + seed;
    vec2 warp = vec2(Fbm2(q * 0.85 + 3.1), Fbm2(q * 0.85 + 19.7)) - 0.5;
    vec2 pq = Rotate(p, seed * 1.7) * 1.65 + warp * 1.90 + drift;

    float body = Fbm2(pq + seed * 0.73);
    float detail = Fbm2(pq * 2.35 + vec2(seed * 1.9, 7.3));
    float wisps = Fbm2(pq * 4.6 + vec2(5.3, seed));
    // Uncorrelated fine structure breaks up long contours in large nearby puffs.
    float fine = Fbm2(q * 12.7 + warp * 2.5);
    float n = body * 0.40 + detail * 0.32 + wisps * 0.16 + fine * 0.12;

    // Sheared sheets of dust break into narrower strands along the gas flow.
    // Bake the ridges into the atlas so the moving currents carry them with
    // their sites, without adding texture reads during flight.
    vec2 sheet = Rotate(pq, 0.73 * seed) * vec2(1.7, 5.2);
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
void main() {
    vec2 p = uv * 2.0 - 1.0;
    outputColor = vec4(
        Puff(p, 3.7, vec2(0.00, 0.00)),
        Puff(p, 17.3, vec2(1.37, -0.41)),
        Puff(p, 41.9, vec2(-0.62, 2.11)),
        Puff(p, 73.1, vec2(2.03, 1.29)));
    outputColor *= outputColor;
}
`;

export const compositeFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
uniform vec4 target, extras, shadows[32], poles[32], axes[32], disks[32], holeBlur, holeFocus;
uniform sampler2D SourceA, SourceB, HoleBlur;
vec3 SampleEnvironment(vec2 pos) { return textureLod(SourceA, pos, 0.0).rgb; }
vec4 ReadBeam(vec2 pos) { return textureLod(HoleBlur, pos, 0.0); }
#define SKY_COMPOSITE
${blackHoleShader}
void main() {
    vec3 light = LensSky(uv);
    if (extras.y > 0.0) light = mix(light, textureLod(SourceB, uv, 0.0).rgb, extras.y);
    outputColor = vec4(light, 1.0);
}
`;

export const holeEmissionFragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 outputColor;
uniform vec4 poles[32], axes[32], disks[32], holeFocus;
uniform highp sampler2D SourceA;
vec3 ReadSupply(int index) { return texelFetch(SourceA, ivec2(index, 0), 0).rgb; }
${blackHoleShader}
void main() { outputColor = BlackHoleEmission(gl_FragCoord.xy); }
`;

export const holeBlurFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 uv;
out vec4 outputColor;
uniform vec4 holeBlur, holeFocus, shadows[32];
uniform sampler2D SourceA;
vec4 ReadDiskTexel(vec2 pixel) { return texelFetch(SourceA, ivec2(pixel), 0); }
#define BEAM_BLUR
${blackHoleShader}
void main() { outputColor = BlackHoleBeam(gl_FragCoord.xy); }
`;

const sampleTent = `vec3 SampleTent(sampler2D tex, vec2 uv, vec2 texel)
{
    // Fold each 1:2:1 tent axis into two bilinear samples. Adjust for
    // subtexel phase when the source has an odd size or is upsampled.
    vec2 d = texel * (0.25 + 0.5 * abs(fract(uv / texel) - 0.5));
    vec2 e = vec2(d.x, -d.y);
    return 0.25 * (texture(tex, uv + d).rgb + texture(tex, uv - d).rgb
                 + texture(tex, uv + e).rgb + texture(tex, uv - e).rgb);
}`;

export const downFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
uniform vec4 target, postParams, extras, bloomParams;
uniform sampler2D SourceA, SourceB;
struct FullscreenVaryings { vec2 uv; };
${sampleTent}
float HighlightWeight(vec3 color)
{
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    return 0.12 * smoothstep(0.03, 0.24, luma) + 0.88 * smoothstep(0.12, 1.0, luma);
}
vec4 BloomDownPS(FullscreenVaryings i)
{
    vec2 t = bloomParams.xy;
    if (bloomParams.z <= 0.5) return vec4(SampleTent(SourceA, i.uv, t), 1.0);
    vec2 offsets[9] = vec2[9](
        vec2(0.0, 0.0), vec2(t.x, 0.0), vec2(-t.x, 0.0), vec2(0.0, t.y), vec2(0.0, -t.y),
        vec2(t.x, t.y), vec2(-t.x, t.y), vec2(t.x, -t.y), vec2(-t.x, -t.y));
    float weights[9] = float[9](4.0, 2.0, 2.0, 2.0, 2.0, 1.0, 1.0, 1.0, 1.0);
    vec3 sum = vec3(0.0);
    float total = 0.0;
    // Highlight-weighted prefilter applied per tap: only luminous peaks bloom,
    // and the Karis average on the first level stops single bright pixels from
    // flickering as the camera moves.
    for (int k = 0; k < 9; k++)
    {
        vec3 color = texture(SourceA, i.uv + offsets[k]).rgb;
        float weight = weights[k] / (1.0 + dot(color, vec3(0.2126, 0.7152, 0.0722)));
        sum += color * (weight * HighlightWeight(color));
        total += weight;
    }
    return vec4(sum / max(total, 0.0001), 1.0);
}
void main() { outputColor = BloomDownPS(FullscreenVaryings(uv)); }
`;

export const upFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
uniform vec4 target, postParams, extras, bloomParams;
uniform sampler2D SourceA, SourceB;
struct FullscreenVaryings { vec2 uv; };
${sampleTent}
vec4 BloomUpPS(FullscreenVaryings i)
{
    vec3 down = texture(SourceA, i.uv).rgb;
    vec3 up = SampleTent(SourceB, i.uv, bloomParams.zw);
    return vec4(down + up * 0.56, 1.0);
}
void main() { outputColor = BloomUpPS(FullscreenVaryings(uv)); }
`;

export const finalFragment = `#version 300 es
${globalThis.puvDesktop ? "#define GAME_OVERLAY" : ""}
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
uniform vec4 target, postParams, extras, bloomParams;
uniform sampler2D SourceA, SourceB, InterfaceMask, Halation, MenuLight;
uniform vec2 interfaceFrame; // CSS pixel scale and animation time
uniform float layerGain;
uniform vec4 grade;
uniform vec4 menuBounds, portalRows[3], moving[3];
uniform vec4 pageRows[3];
uniform vec3 pageCounts;
uniform vec4 videoBounds, gridRects[12];
${fixedViews}
float Hash21(vec2 p)
{
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
#ifdef GAME_OVERLAY
// The native camera supplies the background. Accumulate optical coverage
// independently of RGB so black stone and dark ink remain opaque.
float overlayAlpha = 0.0;
void Cover(float opacity)
{
    overlayAlpha += (1.0-overlayAlpha)*saturate(opacity);
}
#else
uniform vec4 electronBounds;
uniform vec4 electronDrive, electronTone, electronState, electronStyle;
uniform vec2 videoRadii;
#endif
// The transparent Games layer and sky share the same camera response.
vec3 LinearToSrgb(vec3 c)
{
    c = max(c, 0.0);
    return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

vec3 RRTAndODTFit(vec3 v)
{
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}
vec3 FilmCurve(vec3 hdr)
{
    // ACES fit by Stephen Hill, adapted from BakingLab. See Shared/Third-party notices.txt.
    const mat3 inputMatrix = mat3(
        0.59719, 0.07600, 0.02840,
        0.35458, 0.90834, 0.13383,
        0.04823, 0.01566, 0.83777);
    const mat3 outputMatrix = mat3(
         1.60475, -0.10208, -0.00327,
        -0.53108,  1.10813, -0.07276,
        -0.07367, -0.00605,  1.07602);
    vec3 x = inputMatrix * max(hdr, vec3(0.0));
    x = RRTAndODTFit(x);
    return outputMatrix * x;
}
${filmShader}
#ifndef GAME_OVERLAY
#define PORTAL_REFRACTION
#endif
#define PORTAL_ONLY
${blackHoleShader}
${portalShader}
#ifndef GAME_OVERLAY
${electronShader}
#endif
${interfaceParticles}
// The particle composite from Shaders/Interface.hlsl, using the browser's
// bottom-left texture coordinates and the same premultiplied interface mask.
vec4 InterfaceAt(vec2 position)
{
    return texture(InterfaceMask, vec2(position.x / target.x, 1.0 - position.y / target.y));
}

#ifndef GAME_OVERLAY
// Small portals have the same bent, moving light as the primary menu.
vec3 PageLight(vec3 sky, vec2 p, vec4 row, float count) {
    if (count < 1.0 || abs(p.y-row.y) > 15.0) return sky;
    float slot = floor((p.x-row.x)/row.z);
    if (slot < 0.0 || slot >= count) return sky;
    vec2 center = vec2(row.x+(slot+.5)*row.z,row.y);
    float radius = .63 * min(1.0, row.z / 36.0);
    if (abs(p.x-center.x)>24.0*radius) return sky;
    return PortalLight(sky,center+(p-center)/radius,row,interfaceFrame.y,count);
}
#endif

// Games uses the environment's emission families and cooled particle wake.
#define TRANSIT_FRAGMENT
${encounters}
#undef TRANSIT_FRAGMENT
uniform sampler2D RockPreview;
uniform vec4 rockView, rockSpin, rockCanvas;
${rockLight}

// The sight and missed shots live in field pixels. Their positions do not
// depend on how often the particle menu mask is refreshed.
uniform bool drifting;
uniform vec4 aimDot;
uniform vec4 flyshots[3];
uniform vec4 flyOrigins[3]; // Firing position, strength and approach time.
uniform vec4 shotSource; // Next launch position, material and strength.
vec3 GameLight(vec3 scene, vec2 position)
{
    float scale = interfaceFrame.x;
    vec2 source = (position-shotSource.xy*target.xy)/scale;
    if (shotSource.w>0. && max(abs(source.x),abs(source.y))<34.) {
        // Mirror both arcs toward the field. The central bead is the
        // actual launch point, even when the camera rolls or the HUD hides.
        source.x *= shotSource.x<.5 ? 1. : -1.;
        float strength = smoothstep(.20,1.55,shotSource.w);
        float beat = .5+.5*cos(interfaceFrame.y*(3.3+1.6*strength));
        float surge = beat*beat*(.54+.46*strength);
        float radius = length(source);
        float angle = atan(abs(source.y),source.x+.00001);
        float dots = 0., outline = 0.;
        for (int i=0; i<2; ++i) {
            float arc = 12.+6.*float(i)+1.75*surge;
            float stepAngle = 2.95/arc;
            float index = clamp(floor(angle/stepAngle+.5),0.,4.+float(i));
            vec2 d = vec2(radius-arc,(angle-index*stepAngle)*arc);
            float d2 = dot(d,d);
            dots += exp(-1.06*d2)*(1.-.104*index)*(1.-.16*float(i));
            outline += exp(-.18*d2);
        }
        float rr = dot(source,source);
        float core = exp(-.23*rr);
        float glow = exp(-.022*rr);
        vec3 hue = MeteorMaterial(shotSource.z);
        float halo = exp(-.0058*rr)*(.22+.12*strength+.14*surge);
        float wave = exp(-.28*pow(abs(radius-7.-1.6*surge),2.));
        float beads = pow(.5+.5*cos(angle*16.),3.)*wave;
        vec3 light = mix(hue,vec3(1.),.32)*(dots*(1.53+.58*surge)+beads*.64)
                   + hue*(exp(-.092*rr)+glow*(.58+.35*surge)+halo)
                   + vec3(1.,.98,.93)*core*(1.23+.46*surge);
        // Keep a dark separation from luminous clouds underneath the halo.
        float glare = max(scene.r,max(scene.g,scene.b));
        float bed = max(exp(-.0029*rr),min(1.,outline));
        float shade = bed*(.82+.17*smoothstep(.15,.8,glare));
#ifdef GAME_OVERLAY
        Cover(shade);
#endif
        scene = scene*(1.-shade)+light;
    }
    for (int i=0; i<3; i++) {
        vec4 shot = flyshots[i];
        if (shot.z<=0.) continue;
        vec4 launch = flyOrigins[i];
        vec2 start = launch.xy*target.xy;
        vec2 ray = shot.xy*target.xy-start;
        float chord = length(ray);
        vec2 direction = chord>.0001 ? ray/chord : vec2(launch.x<.5 ? 1. : -1.,0.);
        float duration = max(.001,launch.w);
        float speed = chord/duration;
        float diagonal = length(target.xy);
        float span = .13*diagonal;
        // A miss crosses the aim at exactly the nominal contact time.
        // On very short rays, accelerate beyond it so even the last bit
        // of the trail has left the viewport before its slot is reused.
        float coast = max(0.,shot.z-duration)/max(.001,.82-duration);
        float travel = speed*shot.z + coast*coast*max(0.,1.16*diagonal-.82*speed);
        vec2 delta = position-start-direction*travel;
        float side = abs(dot(delta,vec2(-direction.y,direction.x)));
        float along = -dot(delta,direction);
        if (side > 6.*scale || along < -6.*scale || along>min(span,travel)+6.*scale) continue;
        float strength = smoothstep(.20,1.55,launch.z);
        vec3 light = MeteorSample(vec2(along,side),MeteorMaterial(shot.w),
            vec3(1.16+.52*strength,max(.73,(.75+.23*strength)*scale),span),
            vec4(.62,shot.z,.058,.33),vec2(1.),-2.);
        scene += light*smoothstep(-scale,scale,travel-along);
    }
    if (aimDot.z<.5) return scene;
    vec2 p = (position-aimDot.xy*target.xy)/scale;
    if (max(abs(p.x),abs(p.y))>23.) return scene;
    float r = length(p);
    float hit = max(0.,aimDot.w);
    float pulse = 1.8*min(0.,aimDot.w) + .43*sin(interfaceFrame.y*3.);
    vec3 cyan = mix(vec3(.39,.91,1.),vec3(1.,.72,.35),aimDot.z>1.5 ? 1. : min(1.,hit*2.));
    float orbit = 11.+pulse;
    float a = atan(p.y,p.x+.00001);
    float tick = 36.*a/6.2831853;
    float sweep = .65+.35*cos(3.*a-interfaceFrame.y*1.72);
    vec2 ring = vec2((fract(tick+.5)-.5)*1.95,r-orbit);
    float dots = exp(-dot(ring,ring)*1.94)*sweep;
    // The points at each compass bearing frame an open center.
    vec2 q = vec2(max(abs(p.x),abs(p.y)),min(abs(p.x),abs(p.y)));
    float k = clamp(floor((q.x-12.-pulse)*.5+.5),0.,3.);
    vec2 arm = vec2(q.x-12.-pulse-2.*k,q.y);
    float tips = exp(-dot(arm,arm)*1.4)*(1.-.15*k);
    float core = exp(-r*r*.32);
    float edge = exp(-.28*(r-orbit)*(r-orbit))+exp(-.38*dot(arm,arm));
    float glint = exp(-r*r*.061);
    float halo = .73*edge+.88*exp(-r*r*.078);
    vec3 ink = cyan*(1.38*dots+1.6*tips+.43*glint) + vec3(1.32)*core;
    if (aimDot.z>1.5) ink = cyan*(1.34*dots+.31*glint)+vec3(1.1)*core;
    if (hit>0.) {
        vec2 axis=abs(p);
        axis -= vec2(5.+6.*(1.-hit));
        ink += vec3(1.,.69,.32)*exp(-dot(axis,axis)*.36)*hit*1.9;
    }
#ifdef GAME_OVERLAY
    Cover(min(.92,halo));
#endif
    return scene*(1.-min(.92,halo)) + ink;
}
vec3 ParticleInterface(vec3 scene,vec2 offsetLens)
{
    vec2 position = vec2(gl_FragCoord.x, target.y - gl_FragCoord.y);
    if (drifting) {
        vec4 dust = texelFetch(FieldGrains,ivec2(gl_FragCoord.xy+offsetLens*vec2(1.,-1.)),0);
#ifdef GAME_OVERLAY
        Cover(dust.a);
#endif
        if (dust.a>0.) scene = mix(scene,RockDisplay(dust.rgb/dust.a,vec3(0.)),dust.a);
    }
    scene = InspectRock(scene, position,offsetLens);
    if (aimDot.z>=0.) scene = GameLight(scene,position);
    if (all(greaterThanEqual(position, menuBounds.xy)) && all(lessThan(position, menuBounds.zw))) return scene;
    for(int i=0;i<3;++i)
        if(all(greaterThanEqual(position,moving[i].xy)) && all(lessThan(position,moving[i].zw)) && (i!=2 || !pinned(position))) return scene;
    float pitch = clamp(1.72 * interfaceFrame.x, 1.6, 3.2);
    vec2 anchor = InterfaceAnchor(position, pitch);
    vec4 pixel = InterfaceAt(position);
    vec4 inkSample = InterfaceAt(anchor);
#ifndef GAME_OVERLAY
    bool electron = all(greaterThanEqual(position, electronBounds.xy)) && all(lessThan(position, electronBounds.zw));
    if (electron) {
        vec2 orbitSize = max(electronBounds.zw - electronBounds.xy, vec2(1.0));
        vec2 orbitUv = (position - electronBounds.xy) / orbitSize;
        vec2 q = vec2(orbitUv.x * 2.0 - 1.0, 1.0 - orbitUv.y * 2.0);
        vec4 field = ElectronField(q, 2.0 / orbitSize, electronDrive, electronTone, electronState, electronStyle);
        scene = saturate(scene * (1.0 - 0.82 * field.a) + field.rgb);
    }
#endif
    if (interfaceFrame.y < 0.0 || (pixel.a == 0.0 && inkSample.a == 0.0 && position.y >= 48.0 * interfaceFrame.x)) return scene;

    float coverage = smoothstep(0.96, 1.0, pixel.a);
    vec3 backdrop = mix(scene, vec3(0.026, 0.040, 0.075), coverage);
    const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
    float ink = dot(inkSample.rgb, luma) / max(inkSample.a, 0.001);
    float glyph = smoothstep(0.21, 0.54, ink);
    float pixelInk = dot(pixel.rgb, luma) / max(pixel.a, 0.001);
    vec4 darkBed = pixel * (1.0 - smoothstep(0.20, 0.45, pixelInk)) * 0.86;
    float footprint = InterfaceGrain(position, anchor, pitch, Hash21(anchor),
        interfaceFrame.y, coverage, max(ink, pixelInk));
#ifndef GAME_OVERLAY
    for(int i=0;i<12;i++) {
        vec4 rect=gridRects[i];
        if(rect.z<=0.) break;
        if (all(greaterThanEqual(position, rect.xy)) && all(lessThan(position, rect.zw))) {
            vec2 corner=max(vec2(7.0*interfaceFrame.x)-min(position-rect.xy,rect.zw-position),vec2(0));
            if(length(corner)<=7.0*interfaceFrame.x) return mix(pixel.rgb,inkSample.rgb,.24)*(.87+.16*footprint);
        }
    }
    if (all(greaterThanEqual(position, videoBounds.xy)) && all(lessThan(position, videoBounds.zw))) {
        vec2 edge = min(position - videoBounds.xy, videoBounds.zw - position);
        vec2 corner = max(1.0 - edge / videoRadii, 0.0);
        if (dot(corner, corner) <= 1.0) return mix(pixel.rgb, inkSample.rgb, .24) * (.87 + .16 * footprint);
    }
#endif
    // The soft bloom level responds to clusters over a whole label. Keep
    // single bright cores from shining through the gaps between strokes.
    float underGlass = smoothstep(0.06,0.19,pixel.a);
    float glare = max(max(backdrop.r,backdrop.g),backdrop.b);
    float light = dot(textureLod(MenuLight,uv,0.0).rgb,luma);
#ifdef GAME_OVERLAY
    // The host's averaged samples already include the native exposure.
    float underMenu = overlayAlpha;
    Cover(coverage);
#else
    light *= exp2(postParams.x);
#endif
    float adapt = underGlass * smoothstep(0.002,0.047,light*(0.75+0.45*postParams.y));
    float peak = underGlass * smoothstep(0.14,0.98,glare);
    float attenuation = 1.0 + 1.85*peak + adapt*(0.64+0.82*peak);
    backdrop /= attenuation;
#ifdef GAME_OVERLAY
    Cover(1.0-1.0/attenuation);
#endif
    if (position.y < 48.0 * interfaceFrame.x && pixel.a < 1.0) {
        float radius = max(0.9, interfaceFrame.x * 0.90);
        vec2 x = vec2(radius, radius), y = vec2(radius, -radius);
        vec3 neighbor = max(max(InterfaceAt(position + x).rgb, InterfaceAt(position - x).rgb),
            max(InterfaceAt(position + y).rgb, InterfaceAt(position - y).rgb));
#ifdef GAME_OVERLAY
        Cover(1.0-TitleBackdrop(vec3(1.), neighbor, footprint).r);
#endif
        backdrop = TitleBackdrop(backdrop, neighbor, footprint);
    }
    vec3 background = backdrop * (1.0 - darkBed.a) + darkBed.rgb;
    float brightness = dot(background, luma);

    vec3 inkColor = inkSample.rgb / max(inkSample.a, 0.001);
    vec3 readable = mix(inkColor, vec3(0.055, 0.074, 0.13), smoothstep(0.50, 0.75, brightness));
    vec3 spark = mix(inkColor, readable, glyph);
    vec3 particles = mix(background, spark, saturate(inkSample.a * footprint));
    float edge = saturate(length(inkSample.rgb - pixel.rgb) * 2.8);
    float fine = smoothstep(0.25, 0.55, pixelInk);
    vec3 pixelColor = pixel.rgb / max(pixel.a, 0.001);
    vec3 lightInk = max(pixelColor, vec3(0.65, 0.72, 0.86) + adapt * vec3(0.14, 0.11, 0.08));
    vec3 highContrast = mix(lightInk, vec3(0.055, 0.074, 0.13), smoothstep(0.55, 0.78, brightness));
    vec3 pixelParticle = mix(pixelColor, highContrast, fine * max(0.58 + 0.20 * edge, smoothstep(0.40, 0.68, brightness)));
    vec3 result = InterfaceInk(particles, backdrop, pixelParticle, pixel, fine, edge, footprint);
#ifdef GAME_OVERLAY
    // Follow InterfaceInk's two branches, including the translucent glass
    // between grains. Ink may be dark enough to have no visible RGB.
    float particleAlpha = darkBed.a+(1.-darkBed.a)*saturate(inkSample.a*footprint);
    Cover(mix(particleAlpha,pixel.a,InterfaceInkWeight(fine,edge)));
#endif
    // The projected Z of each grain determines which side of the glass
    // it passes. Keep ink and focus strokes clear on both sides.
    if(hasGrains && underGlass>0.) {
        vec2 sampleAt=(position+offsetLens)*target.zw;
        sampleAt.y=1.-sampleAt.y;
        float nearWeight=textureLod(FrontGrains,sampleAt,0.).r;
        float protect=max(max(glyph,fine),smoothstep(.72,.96,pixel.a));
        if(nearWeight>0. && protect<1.) {
            vec4 fleck=textureLod(FieldGrains,sampleAt,0.);
            vec3 grain=RockDisplay(fleck.rgb/max(.001,fleck.a),vec3(0.));
            vec3 front=mix(scene,grain,darkBed.a);
            float frontWeight = (1.-protect)*nearWeight*underGlass;
            result=mix(result,front,frontWeight);
#ifdef GAME_OVERLAY
            overlayAlpha=mix(overlayAlpha,mix(underMenu,1.,darkBed.a),frontWeight);
#endif
        }
    }
    if(position.y<48.0*interfaceFrame.x) return result;
#ifndef GAME_OVERLAY
    result = PortalLight(result, position/interfaceFrame.x, portalRows[0], interfaceFrame.y, 4.0);
#endif
    result = PortalLight(result, position/interfaceFrame.x, portalRows[1], interfaceFrame.y, 5.0);
    result = PortalLight(result, position/interfaceFrame.x, portalRows[2], interfaceFrame.y, 2.0);
#ifndef GAME_OVERLAY
    for (int i=0; i<3; ++i) result=PageLight(result,position/interfaceFrame.x,pageRows[i],pageCounts[i]);
#endif
    return result;
}

void main()
{
    vec2 offsetLens = layerGain * ImpactOffset(vec2(gl_FragCoord.x,target.y-gl_FragCoord.y));
#ifdef GAME_OVERLAY
    vec3 rgb = interfaceFrame.x>0.0 ? saturate(ParticleInterface(vec3(0.),offsetLens)) : vec3(0.);
    // Additive flashes and glints need at least their peak channel as
    // coverage to stay valid in a premultiplied WebView surface.
    outputColor = layerGain * vec4(rgb,max(overlayAlpha,max(rgb.r,max(rgb.g,rgb.b))));
#else
    vec2 sampleUv = uv + offsetLens*vec2(target.z,-target.w);
    vec3 scene = FilmFinish(sampleUv, vec2(gl_FragCoord.x, target.y - gl_FragCoord.y));
    // Fade the complete particle composite, including the inspector, glints
    // and electron. The live, graded environment keeps its original exposure.
    vec3 surface = interfaceFrame.x > 0.0 ? ParticleInterface(scene,offsetLens) : scene;
    outputColor = vec4(mix(scene, surface, layerGain), 1.0);
#endif
}
`;
