import {fixedViews} from "./Menu%20travel.js";
import portalShader from "./Shared/Portals.js";
import blackHoleShader from "./Shared/Black%20hole.js";
import electronShader from "./Shared/Electron.js";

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
uniform vec4 cloudCenter, shutterRotation, shutterTravel;
uniform vec4 binaryCenters[32], binaryKeys[8];
uniform vec4 starStyle, lensStyle, gasStyle;
uniform float meteorRates[24];
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
uniform vec4 frameRows[21];
struct CloudFrame { vec4 x; vec4 y; vec4 z; };
CloudFrame FrameAt(uint stratum) {
    int index = int(stratum) * 3;
    return CloudFrame(frameRows[index], frameRows[index + 1], frameRows[index + 2]);
}
${particleRandom}
vec3 BlackbodySrgb(float kelvin)
{
    float t = clamp(kelvin / 100.0, 10.0, 400.0);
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
    return saturate(vec3(r, g, b) / 255.0);
}

vec3 SrgbToLinear(vec3 c)
{
    return pow(max(c, 0.0), vec3(2.2));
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
    // Differentiate the same projection used for the star. Rotation alone
    // cannot change the range, so only translation contributes to its derivative.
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

// Visible meteoritic emission families. Mix them in linear light.
vec3 MeteorMaterial(float u)
{
    if (u < 0.29) return vec3(1.00, 0.63, 0.17); // sodium
    if (u < 0.55) return vec3(0.20, 0.88, 0.64); // magnesium
    if (u < 0.79) return vec3(0.50, 0.68, 1.00); // iron line blend
    if (u < 0.92) return vec3(0.63, 0.41, 1.00); // ionized calcium
    return vec3(0.36, 1.00, 0.38);                // nickel
}

StarVaryings MeteorVS(uint vertexId, uint slot)
{
    StarVaryings o;
    o.position = vec4(2.0, 2.0, 2.0, 1.0);
    o.local = vec2(0.0, 0.0);
    o.color = vec3(0.0, 0.0, 0.0);
    o.shape = vec3(0.0, 0.0, 0.0);
    o.spikes = vec4(0.0, 0.0, 1.0, 1.0);
    o.halfSize = 0.0;
    o.incidence = vec2(0.0, 0.0);
    o.motion = vec2(0.0, 0.0);
    o.kind = 1.0;
    o.foreground = 0.0;
    o.optics = vec2(0.0);

    // Stagger the slots across the sky and hash a new trajectory every cycle.
    uint slotKey = ParticleKey(slot + 0x632be5abu);
    vec3 schedule = ParticleRandom(slotKey);
    float period = mix(6.0, 13.0, schedule.x);
    float clock = cloudCenter.w / period + schedule.y;
    float cycle = floor(clock);
    float age = (clock - cycle) * period;
    uint eventKey = slotKey + uint(cycle) * 0x85ebca6bu;
    vec3 event = ParticleRandom(eventKey + 0xc13fa9a9u);
    float duration = mix(0.50, 1.85, event.x);
    float wakeDuration = mix(0.045, 0.115, event.y) * lensStyle.w;
    if (age >= duration + wakeDuration) return o;
    int bin = int(mod(floor((cloudCenter.w-age)*10.0),24.0));
    if (float(slot) + schedule.z >= meteorRates[bin] * 48.0) return o;

    vec3 location = ParticleRandom(eventKey + 0x91e10da5u);
    vec3 flight = ParticleRandom(eventKey + 0xd192ed03u);
    float azimuth = kTwoPi * flight.x;
    float vertical = 2.0 * flight.y - 1.0;
    float horizontal = sqrt(max(1.0 - vertical * vertical, 0.0));
    vec3 direction = vec3(horizontal * cos(azimuth), vertical, horizontal * sin(azimuth));
    vec3 velocity = direction * mix(1400.0, 3600.0, flight.z);

    // Reuse the distant star layer's world offset. Only the event midpoint
    // wraps. Both ends of the wake stay on the same straight 3D trajectory.
    float span = starOffset[0].w;
    vec3 midpoint = (location - 0.5) * span - starOffset[0].xyz;
    midpoint -= span * floor(midpoint / span + 0.5);
    vec3 edge = abs(midpoint);
    float tileFade = 1.0 - smoothstep(0.42, 0.50, max(edge.x, max(edge.y, edge.z)) / span);
    if (tileFade <= 0.0001) return o;
    vec3 head = midpoint + velocity * (age - 0.5 * duration);
    float history = min(age, wakeDuration);
    vec3 tail = head - velocity * history;
    float distance = length(head);
    if (distance <= 450.0) return o;

    float pixel = quality.z;
    float maxLength = 30.0 * pixel;
    float width = mix(0.46, 0.30, smoothstep(1200.0, 5600.0, distance)) * pixel;
    float pad = 3.0 * width + 1.5;
    vec2 projection = vec2(camUp.w / camRight.w, camUp.w);
    float headDepth = distance + dot(head, camForward.xyz);
    if (headDepth <= camForward.w) return o;
    vec2 headNdc = vec2(dot(head, camRight.xyz), dot(head, camUp.xyz)) * projection / headDepth;
    if (any(greaterThan(abs(headNdc), 1.0 + (maxLength + pad) * viewport.zw * 2.0))) return o;

    float tailDepth = length(tail) + dot(tail, camForward.xyz);
    if (tailDepth <= camForward.w) return o;
    vec2 tailNdc = vec2(dot(tail, camRight.xyz), dot(tail, camUp.xyz)) * projection / tailDepth;
    vec2 delta = (tailNdc - headNdc) * viewport.xy * 0.5;
    float projectedLength = length(delta);
    if (projectedLength <= 0.22 * pixel) return o;
    // Near flybys and wide-angle edges can magnify the projected wake.
    float ratio = projectedLength / maxLength;
    float visibleFraction = inversesqrt(1.0 + ratio * ratio);
    float lenPx = projectedLength * visibleFraction;
    vec2 axis = delta / projectedLength;
    vec2 acrossAxis = vec2(-axis.y, axis.x);
    float along = mix(-pad, lenPx + pad, (vertexId & 1u) != 0u ? 1.0 : 0.0);
    float across = (vertexId & 2u) != 0u ? pad : -pad;
    vec2 offset = axis * along + acrossAxis * across;

    float brightnessSeed = ParticleRandom(eventKey + 0xad90777du).x;
    float distanceFade = smoothstep(450.0, 900.0, distance)
        * mix(1.0, 0.54, smoothstep(1300.0, 6200.0, distance));
    float directionFade = smoothstep(0.22, 0.92, projectedLength / pixel);
    float brightness = mix(0.52, 1.32, brightnessSeed) * tileFade * distanceFade * directionFade;
    vec3 material = MeteorMaterial(event.z);
    vec3 trace = MeteorMaterial(brightnessSeed);
    o.position = vec4(headNdc + offset * viewport.zw * 2.0, 0.5, 1.0);
    o.local = vec2(along, across);
    o.color = mix(material, trace, 0.16);
    o.shape = vec3(brightness, width, lenPx);
    o.spikes = vec4(mix(0.16, 0.34, flight.z), age, history, duration);
    o.incidence = vec2(visibleFraction, tailDepth / headDepth);
    return o;
}

// A subset of the existing candidates form loose clusters and orbiting pairs.
// All members use the same world anchor and cross the streaming boundary together.
vec3 SystemOffset(bool pair, uint member, uint systemKey, float span)
{
    vec3 orbit = ParticleRandom(systemKey + 0xd1b54a35u);
    vec3 rnd = ParticleRandom(systemKey + 0x45d9f3bu * (pair ? 1u : member + 1u));
    float angle = kTwoPi * rnd.x;
    float z = 2.0 * rnd.y - 1.0;
    float radial = sqrt(max(1.0 - z * z, 0.0));
    if (!pair)
    {
        // Sample a Plummer density profile with a finite outer envelope.
        float u = pow(0.92 * rnd.z, 2.0 / 3.0);
        float radius = span * mix(0.0038, 0.015, orbit.x) * sqrt(u / (1.0 - u));
        return radius * vec3(radial * cos(angle), radial * sin(angle), z);
    }

    // Both stars use a common plane, phase and Kepler-scaled angular speed.
    float separation = mix(44.0, 78.0, orbit.z);
    float phase = kTwoPi * orbit.y + cloudCenter.w * 0.34 * pow(60.0 / separation, 1.5);
    vec3 a = vec3(cos(angle), sin(angle), 0.0);
    vec3 b = vec3(-a.y * z, a.x * z, radial);
    float arm = mix(0.27, 0.50, orbit.x) - float(member);
    return separation * arm * (a * cos(phase) + b * sin(phase));
}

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

    uint n0 = uint(counts2.y);
    uint n1 = uint(counts2.z);
    uint n2 = uint(counts2.w);
    uint total = n0 + n1 + n2;
    if (instanceId >= total) return MeteorVS(vertexId, instanceId - total);

    uint layer = 0u;
    uint k = instanceId;
    if (k >= n0) { k -= n0; layer = 1u; }
    if (layer == 1u && k >= n1) { k -= n1; layer = 2u; }

    bool cluster = layer == 0u && (k & 511u) < 64u;
    // Each surveyed pair uses two existing near-layer slots at every quality level.
    bool pair = layer == 2u && k < 64u;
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
    float gate = pair ? 1.0 : saturate(quality.y / max(tuning.w, 0.001)) - h2.x;
    if (gate <= 0.0) return o;
    float gateFade = smoothstep(0.0, 0.05, gate);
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
    float pixel = quality.z;
    float lensScale = pixel * clamp(projScaleY * 0.33725425, 0.72, 1.35);

    vec2 corner = vec2(((vertexId & 1u) != 0u) ? 1.0 : -1.0, ((vertexId & 2u) != 0u) ? 1.0 : -1.0);

    // Include the longest wing (104 x 1.35 x 1.34 pixels) and shutter travel.
    vec2 view = vec2(dot(rel, camRight.xyz), dot(rel, camUp.xyz));
    vec2 ndcCenter = view * vec2(projScaleY / aspect, projScaleY) / divisor;
    float limit = layer == 2u ? 193.0 : 20.0;
    if (any(greaterThan(abs(ndcCenter), vec2(1.0 + limit * pixel * viewport.zw * 2.0)))) return o;

    // The richness gate depends on the system seed alone. Compensate for
    // cube corners in flux, so a change of viewing direction cannot cull a star.
    float inverseDistance = 1.0 / eyeRange;
    o.foreground = 1.0 - smoothstep(230.0, 960.0, eyeRange);
    vec3 dir = abs(rel) * inverseDistance;
    float axisMax = max(dir.x, max(dir.y, dir.z));
    float falloff = 0.44 / (0.135 + distanceSq / (cubeSize * cubeSize));

    // Independent stellar properties give even close pairs distinct spectra.
    vec3 h3 = ParticleRandom(key + 0xb7e15163u);
    vec3 source = ParticleRandom(key + 0x5bf03635u);
    // Select ordinary stars below the 0.935 diffraction threshold for both members.
    float tail = pair ? mix(0.86, 0.932, source.x) : source.x;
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
        spikeStrength = 0.85 * smoothstep(0.935, 0.997, tail) * mix(0.78, 1.16, h3.y);
        spikeHalf = (14.0 + 90.0 * smoothstep(0.90, 1.0, tail)) * lensScale * mix(0.70, 1.34, h3.x);
        spikeSpread = mix(0.55, 1.50, h3.z);
    }

    peak *= fade * gateFade * (pair ? 1.0 : axisMax * axisMax) * falloff;

    float halfSize = max(sigma * 4.2, haloScale * 3.6);
    spikeStrength *= lensStyle.x;
    spikeHalf *= lensStyle.y;
    if (spikeStrength > 0.0001) halfSize = max(halfSize, spikeHalf);
    halfSize = max(halfSize, 1.8 * pixel);

    // Temperature from a blackbody approximation biased toward warm giants.
    float temp = 2650.0 + 15500.0 * pow(source.z, 1.80);
    vec3 tint = SrgbToLinear(BlackbodySrgb(temp));
    float tintLuma = dot(tint, vec3(0.2126,0.7152,0.0722));
    // Stable per-star membership. Temperature still drives the underlying spectrum.
    vec3 family = ParticleRandom(key + 0x5c28a31du);
    float strength = family.x < starStyle.x ? starStyle.y : 0.0;
    vec3 accent;
    if (family.y < starStyle.z)
        accent = mix(vec3(0.08,0.24,1.0),vec3(0.57,0.93,1.0),family.z)
               + vec3(0.0,0.19,0.0) * sin(3.14159 * family.z);
    else if (source.y < 0.33) accent = mix(vec3(1.0,0.12,0.26),vec3(1.0,0.68,0.26),family.z);
    else if (source.y < 0.59) accent = mix(vec3(0.05,0.49,0.21),vec3(0.43,1.0,0.77),family.z);
    else accent = mix(vec3(0.35,0.14,1.0),vec3(0.95,0.52,1.0),family.z);
    float luminosity = max(0.18,dot(accent,vec3(0.2126,0.7152,0.0722)));
    tint = mix(tint,accent * (tintLuma / luminosity),strength);
    if (spikeStrength > 0.0001 && temp < 4400.0 && h2.y < 0.65)
    {
        float outburst = CoolStarOutburst(key, h2, cloudCenter.w);
        vec3 hotContinuum = vec3(0.65, 0.76, 1.0);
        tint = (tint + outburst * hotContinuum) / (1.0 + outburst);
        peak *= 1.0 + outburst;
    }

    // The variance of a unit-width pixel is 1/12. Integrating a subpixel
    // point spread over that footprint removes the grid shimmer during flight.
    float variance = sigma * sigma + 1.0 / 12.0;
    peak *= (sigma * sigma) / variance;
    sigma = sqrt(variance);
    vec2 motion = ProjectShutter(view, depth, eyeRange, viewport.y * projScaleY * 0.5, pixel);
    vec2 local = corner * halfSize;
    vec2 sensor = local;
    if (spikeStrength > 0.0001)
    {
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
    o.color = tint;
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
    vec3 scattering = mix(color, vec3(0.55, 0.68, 1.0), 0.32);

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
float MeteorEnvelope(float life)
{
    return smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.68, 1.0, life));
}

vec3 MeteorSample(vec2 local, vec3 color, vec3 shape, vec4 wake, vec2 projection)
{
    float width = shape.y;
    float s = saturate(local.x / shape.z);
    float projectedFraction = s * projection.x;
    // Interpolate the projection divisor along this short wake for emission time.
    float delay = wake.z * projectedFraction / mix(projection.y, 1.0, projectedFraction);
    float pastEmission = MeteorEnvelope((wake.y - delay) / wake.w);
    float cooling = exp(-delay / 0.042);
    float taper = 1.0 - smoothstep(0.25, 1.0, s);
    float trail = pastEmission * cooling * taper * smoothstep(-width, width, local.x);
    float head = MeteorEnvelope(wake.y / wake.w)
        * exp(-0.5 * local.x * local.x / (1.9 * width * width));

    // Integrate the narrow profile over a sensor pixel to keep it visible
    // while it moves across pixel boundaries.
    float sigma = width * mix(1.0, 0.56, s);
    float inverseSpread = inversesqrt(sigma * sigma + 0.08333333);
    float across = local.y * inverseSpread;
    float filament = sigma * inverseSpread * exp(-0.5 * across * across);
    float halo = 0.075 * exp(-0.13 * across * across) * (head + trail);
    vec3 hot = mix(color, vec3(1.0, 0.96, 0.88), wake.x);
    vec3 coolingColor = mix(color, hot, cooling);
    return shape.x * (filament * (coolingColor * trail + hot * head) + color * halo);
}

vec4 StarLight(vec3 light)
{
    return vec4(light, starForeground * dot(light, vec3(0.2126, 0.7152, 0.0722)));
}

out vec4 outputColor;
void main() {
    if (starKind > 0.5) {
        outputColor = vec4(MeteorSample(starLocal, starColor, starShape, starSpikes, starIncidence), 0.0);
        return;
    }
    vec3 current = StarSensorSample(starLocal, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    if (dot(starMotion, starMotion) <= 0.0001) {
        outputColor = StarLight(current);
        return;
    }
    // Simpson integration across the open shutter preserves total light.
    vec3 middle = StarSensorSample(starLocal - 0.5 * starMotion, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    vec3 earlier = StarSensorSample(starLocal - starMotion, starColor, starShape, starSpikes, starSize, starIncidence, starOptics);
    outputColor = StarLight((current + 4.0 * middle + earlier) / 6.0);
}
`;

const cloudTransport = `
vec3 Turn(CloudFrame frame, vec3 v)
{
    return vec3(dot(frame.x.xyz, v), dot(frame.y.xyz, v), dot(frame.z.xyz, v));
}

uint Stratum(float distance)
{
    return min(6u, uint(max(0.0, distance - 200.0) / 140.0));
}

vec3 Transport(vec3 rest, float distance, CloudFrame frame)
{
    // Broad waves carry neighboring wisps together along all three world axes.
    // Stronger motion in the inner strata gives visible incoming and lateral flow.
    float t = gasStyle.w;
    vec3 p = rest / tuning.z;
    float inner = 1.0 - smoothstep(410.0, 1060.0, distance);
    vec3 drift = (24.0 + 56.0 * inner) * sin(3.2 * p.yzx + 2.4 * p.zxy + t * vec3(0.14, -0.12, 0.16));
    drift += (9.0 + 15.0 * inner) * sin(10.3 * p.zxy - 6.4 * p.yzx + t * vec3(-0.27, 0.32, 0.24) + 1.7);
    drift += 5.5 * sin(25.6 * p.yzx + 19.5 * p.zxy + t * vec3(0.73, 0.56, -0.68) + 3.1);
    return Turn(frame, rest + drift) + vec3(frame.x.w, frame.y.w, frame.z.w);
}
`;

const mergeCurrents = `
// Colliding cloud currents. Rest-space lattice corners host pair events on a
// long staggered cycle: two localized clumps condense, drift together along
// their eased paths, fuse at the contact point and coast on with the combined
// momentum and a shared spin. Only the displacement field is stored, so a
// setting change or pause keeps every cloud in place.
struct MergeFlow
{
    vec3 displacement;
    float compress;
    float condense;
};
const float kMergeChance = 0.90;
const float kMergeStart = 0.04;
const float kMergeIn = 0.02;
const float kMergeInEnd = 0.10;
const float kMergeCollide = 0.34;
const float kMergeEnd = 0.54;
const float kMergeFade = 0.50;
const float kMergeGone = 0.68;
const float kMergeCoast = 0.10;

vec3 RotateAxis(vec3 v, vec3 axis, float angle)
{
    float s = sin(angle);
    float c = cos(angle);
    return v * c + cross(axis, v) * s + axis * (dot(axis, v) * (1.0 - c));
}

float MergeKernel(float d2, float invR2)
{
    float x = saturate(1.0 - d2 * invR2);
    return x * x;
}

MergeFlow MergeCurrents(vec3 rest)
{
    vec3 pull = vec3(0.0);
    float coverSum = 0.0;
    float compress = 0.0;
    vec3 q = rest / tuning.z;
    float t = gasStyle.w;
    ivec3 base = ivec3(floor(q));
    for (int i = 0; i < 8; i++)
    {
        vec3 nf = vec3(base + ivec3(i & 1, (i >> 1) & 1, i >> 2));
        // Face and edge lattice anchors ring the observer from 700 to 990 units.
        float anchor2 = dot(nf, nf);
        if (anchor2 < 0.25 || anchor2 > 2.56) continue;
        // Every kernel lies inside 0.90 cells of its anchor.
        if (dot(q - nf, q - nf) > 0.90) continue;
        uint anchor = uint(dot(nf, vec3(1.0, 3.0, 9.0)) + 13.0);
        uint anchorKey = ParticleKey(0xb5297a4du + anchor);
        vec3 ha = ParticleRandom(anchorKey);
        if (ha.x >= kMergeChance) continue;
        float period = mix(64.0, 112.0, ha.y);
        float clock = t / period + ha.z;
        float cycle = floor(clock);
        float u = clock - cycle;
        if (u <= kMergeIn || u >= kMergeGone) continue;

        uint eventKey = anchorKey + uint(cycle) * 0x85ebca6bu;
        vec3 h1 = ParticleRandom(eventKey + 0xd1b54a35u);
        vec3 h2 = ParticleRandom(eventKey + 0x9e3779b9u);
        vec3 h3 = ParticleRandom(eventKey + 0x94d049bbu);

        float za = 2.0 * h1.x - 1.0;
        float ra = sqrt(max(1.0 - za * za, 0.0));
        float pa = kTwoPi * h1.y;
        vec3 uA = vec3(ra * cos(pa), za, ra * sin(pa));
        // The two currents meet within 100 degrees of head-on.
        float cosT = mix(-0.966, -0.20, h1.z);
        float sinT = sqrt(max(1.0 - cosT * cosT, 0.0));
        vec3 helper = abs(uA.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 p1 = normalize(cross(uA, helper));
        vec3 p2 = cross(uA, p1);
        float phiB = kTwoPi * h2.x;
        vec3 uB = uA * cosT + (p1 * cos(phiB) + p2 * sin(phiB)) * sinT;

        vec3 c = nf + (h1.zxy - 0.5) * 0.12;
        float dA = mix(0.40, 0.52, h2.y);
        float dB = mix(0.40, 0.52, h2.z);
        vec3 a0 = c - uA * dA;
        vec3 b0 = c - uB * dB;
        float rA = mix(0.20, 0.27, h3.x);
        float rB = mix(0.20, 0.27, h3.y);
        float mA = rA * rA * rA;
        float mB = rB * rB * rB;
        float invM = 1.0 / (mA + mB);
        float gain = 2.0 / (kMergeCollide - kMergeStart);
        vec3 vM = ((c - a0) * mA + (c - b0) * mB) * (gain * invM);
        vec3 cM = c + vM * kMergeCoast;
        float rM = pow(mA + mB, 1.0 / 3.0);

        // Keep both source kernels inside the seeded shell, the clumps clear
        // of the camera and the merged drift inside the cloud volume.
        float a2 = dot(a0, a0);
        float b2 = dot(b0, b0);
        float farA = 1.886 - rA;
        float farB = 1.886 - rB;
        if (a2 < (0.30 + rA) * (0.30 + rA) || a2 > farA * farA) continue;
        if (b2 < (0.30 + rB) * (0.30 + rB) || b2 > farB * farB) continue;
        float c2 = dot(c, c);
        float projA = dot(c, uA);
        float projB = dot(c, uB);
        float sa = clamp(projA, 0.0, dA);
        float sb = clamp(projB, 0.0, dB);
        float nearA = 0.46 + rA;
        float nearB = 0.46 + rB;
        if (c2 - 2.0 * sa * projA + sa * sa < nearA * nearA) continue;
        if (c2 - 2.0 * sb * projB + sb * sb < nearB * nearB) continue;
        float v2 = dot(vM, vM);
        float pm = dot(c, vM);
        float sm = clamp(-pm / max(v2, 1.0e-6), 0.0, kMergeCoast);
        float nearM = 0.46 + rM;
        if (c2 + 2.0 * sm * pm + sm * sm * v2 < nearM * nearM) continue;
        float farM = 1.886 - rM;
        if (dot(cM, cM) > farM * farM) continue;

        vec3 da = q - a0;
        vec3 db = q - b0;
        float wA = MergeKernel(dot(da, da), 1.0 / (rA * rA));
        float wB = MergeKernel(dot(db, db), 1.0 / (rB * rB));
        float wSum = wA + wB;
        if (wSum <= 0.0) continue;

        float p = saturate((u - kMergeStart) / (kMergeCollide - kMergeStart));
        float ease = p * p;
        float qm = saturate((u - kMergeCollide) / (kMergeEnd - kMergeCollide));
        float turnM = qm * (2.0 - qm);
        vec3 coast = vM * (kMergeCoast * turnM);
        bool merged = u >= kMergeCollide;
        vec3 centerA = merged ? c + coast : a0 + (c - a0) * ease;
        vec3 centerB = merged ? c + coast : b0 + (c - b0) * ease;

        float spinA = mix(-1.25, 1.25, h3.z);
        float spinB = mix(-1.25, 1.25, fract(h3.x * 7.31 + h3.z * 3.17));
        float spinM = (mA * spinA + mB * spinB) * invM + (h2.x - 0.5) * 1.1;
        float zc = 2.0 * h2.y - 1.0;
        float rc = sqrt(max(1.0 - zc * zc, 0.0));
        float pc = kTwoPi * h2.z;
        vec3 axis = vec3(rc * cos(pc), zc, rc * sin(pc));
        float angleA = spinA * p + spinM * turnM;
        float angleB = spinB * p + spinM * turnM;

        float env = smoothstep(kMergeIn, kMergeInEnd, u) * (1.0 - smoothstep(kMergeFade, kMergeGone, u));
        float swell = smoothstep(kMergeCollide, kMergeCollide + 0.10, u);
        vec3 rotA = RotateAxis(da, axis, angleA) * mix(1.0, rM / rA, swell);
        vec3 rotB = RotateAxis(db, axis, angleB) * mix(1.0, rM / rB, swell);
        vec3 dispA = centerA + rotA - q;
        vec3 dispB = centerB + rotB - q;
        // Blend overlapping kernels so touching clumps read as one flow.
        vec3 target = (wA * dispA + wB * dispB) / wSum;
        float cover = env * min(wSum, 1.0);
        pull += cover * target;
        coverSum += cover;

        // Leading faces compress where the clumps meet: the seam brightens and
        // gathers dust, then coasts with the merged cloud.
        float pulse = smoothstep(kMergeCollide - 0.03, kMergeCollide + 0.04, u) * (1.0 - smoothstep(0.44, kMergeGone, u));
        float faceA = smoothstep(0.05, 0.75, dot(da, uA) / rA);
        float faceB = smoothstep(0.05, 0.75, dot(db, uB) / rB);
        compress += env * pulse * max(wA * faceA, wB * faceB) * 3.2;
    }
    // The displacement is returned in rest units, matching the seeded positions.
    MergeFlow flow;
    flow.displacement = pull / max(1.0, coverSum) * tuning.z;
    flow.compress = min(compress, 1.0);
    flow.condense = min(coverSum, 1.0);
    return flow;
}
`;

const cloudLighting = "const vec3 kCloudKeyLight = vec3(0.36284, 0.58457, -0.72568);";

export const seedVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${cloudLighting}
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
uniform vec4 cloudCenter, cloudOffset;
uniform vec4 starStyle, lensStyle, gasStyle;
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
uniform vec4 frameRows[21];
const float kTwoPi = 6.28318530718;
struct CloudFrame { vec4 x; vec4 y; vec4 z; };
CloudFrame FrameAt(uint stratum) {
    int index = int(stratum) * 3;
    return CloudFrame(frameRows[index], frameRows[index + 1], frameRows[index + 2]);
}
${particleRandom}
vec3 NoiseVec(vec3 p)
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
    return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}

float NoiseS(vec3 p)
{
    return NoiseVec(p).x;
}

float Fbm3S(vec3 p)
{
    float sum = 0.0;
    sum += 0.5000 * NoiseS(p);
    p = p * 2.03 + vec3(17.1, 9.2, 13.7);
    sum += 0.2500 * NoiseS(p);
    p = p * 2.01 + vec3(5.3, 21.7, 8.9);
    sum += 0.1250 * NoiseS(p);
    return sum * (1.0 / 0.875);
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
};

Fields EvaluateFields(vec3 worldInCells)
{
    vec3 q = worldInCells + vec3(3.17, 1.91, 7.09);

    vec3 wt = Fbm3Vec(q * 1.12 + vec3(7.3, 0.0, 0.0));
    vec3 qw = q + (wt - 0.5) * 1.42;

    float base = Fbm4S(qw * 0.94 + 11.3);
    float detail = Fbm3S(qw * 2.80 + (wt - 0.5) * 1.55 + 23.7);
    float bubble = Fbm3S(q * 0.60 + 47.1);
    float ridgeRaw = Fbm3S(qw * 1.82 + 31.9);
    float ridge = 1.0 - abs(2.0 * ridgeRaw - 1.0);

    float cavity = smoothstep(0.505, 0.615, bubble);
    float rimDistance = (bubble - 0.505) / 0.030;
    float rim = exp(-rimDistance * rimDistance);

    float cloud = smoothstep(0.405, 0.675, base + (detail - 0.5) * 0.42);
    cloud *= 1.0 - 0.94 * cavity;

    float filament = smoothstep(0.84, 0.985, ridge * (0.72 + 0.50 * detail));
    filament *= 1.0 - 0.52 * cavity;

    float density = cloud * (0.52 + 0.62 * detail);
    density += rim * (0.26 + 0.58 * filament);
    density += filament * 0.62;
    density *= 1.0 - 0.80 * cavity;
    density = saturate(density);

    float lane = 1.0 - abs(2.0 * detail - 1.0);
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
    vec3 sheet = qw * vec3(1.35, 3.40, 1.10) + (wt - 0.5) * 0.95;
    float fold = Fbm3S(sheet + vec3(71.8, 39.4, 18.2));
    float coldLanes = 1.0 - smoothstep(0.027, 0.123, abs(fold - 0.49));
    float coldBody = smoothstep(0.51, 0.685, base + 0.19 * (detail - 0.5));
    f.coldDust = coldBody * (0.14 + 0.86 * coldLanes) * (1.0 - 0.88 * cavity);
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
    vec4 geometry;  // xyz = rest position relative to the starting eye, w = radius
    vec4 weights;   // emission in the four palette colors
    vec4 light;     // white emission, dust optical depth, orientation, mask index + half cold dust
};
${cloudTransport}
${mergeCurrents}
layout(location=0) in vec4 previousGeometry;
layout(location=1) in vec4 previousWeights;
layout(location=2) in vec4 previousLight;
out vec4 geometry, weights, light;
void WriteSite(CloudSite site) {
    geometry = site.geometry;
    weights = site.weights;
    light = site.light;
}

void main()
{
    gl_Position = vec4(0.0);
    geometry = previousGeometry;
    weights = previousWeights;
    light = previousLight;
    uint instanceId = uint(gl_VertexID);
    uint perCell = uint(counts.x);
    uint side = uint(counts.y);
    uint span = uint(counts.z);
    uint cellIndex = instanceId / perCell;
    uint particleId = instanceId - cellIndex * perCell;
    if (cellIndex >= uint(counts2.x)) return;

    uvec3 lattice = uvec3(particleId % side, (particleId / side) % side, particleId / (side * side));
    vec3 site = (vec3(lattice) + 0.5) / float(side);
    ivec3 worldCell = ivec3(cellIndex % span, (cellIndex / span) % span, cellIndex / (span * span));
    worldCell -= int(span) * ivec3(floor((vec3(worldCell) + site - cloudCenter.xyz) / float(span) + 0.5));
    uvec3 key = uvec3(worldCell) * uvec3(73856093u, 19349663u, 83492791u);
    uint id = ParticleKey(key.x + key.y + key.z + particleId * 0x85ebca6bu + 0x3c6ef372u);
    vec3 jitter = ParticleRandom(id);
    vec3 rnd = ParticleRandom(id + 0x1b56c4e9u);
    vec3 material = vec3(worldCell) + (vec3(lattice) + jitter) / float(side);
    vec3 rest = (material - cloudCenter.xyz) * tuning.z;
    float distance = length(rest);
    CloudSite result = CloudSite(vec4(0), vec4(0), vec4(0));
    if (distance < 200.0 || distance >= 1320.0)
    {
        WriteSite(result);
        return;
    }

    // Include the maximum merger and nearby wisp scale in the quad's bound.
    // Only resample material fully behind the observer.
    if (cloudOffset.w == 0.0)
    {
        CloudFrame frame = FrameAt(Stratum(distance));
        MergeFlow merge = MergeCurrents(rest);
        vec3 rel = Transport(rest, distance, frame) + Turn(frame, merge.displacement);
        // Allow for the widest visible corner and a full nearby cloud quad.
        // Its projected half diagonal is at most sqrt(2) / 2 before scaling.
        float depth = dot(rel, camForward.xyz);
        float eyeRange = length(rel);
        float bound = length(vec2(camRight.w, 1.0)) / camUp.w + 0.71;
        if (depth >= 0.0 || (eyeRange + depth) * (1.0 + bound * bound) >= 2.0 * eyeRange) return;
    }

    vec3 field = material + cloudOffset.xyz;
    Fields f = EvaluateFields(field);
    float radius = mix(20.0, 56.0, pow(max(rnd.y, 0.0), 2.1)) * tuning.y;
    radius *= 1.0 + 0.85 * saturate((rnd.z - 0.925) / 0.075);
    radius = min(radius * (0.82 + 0.36 * f.cloud), 0.18 * distance);
    float column = Stratum(distance) == 6u ? 0.44 : 1.0;
    float weight = max(f.density, 0.64 * f.coldDust) * tuning.x * (32.0 / radius) * column;
    if (weight < 0.00005)
    {
        WriteSite(result);
        return;
    }

    // Directional starlight baked in material space: the face toward the key
    // light passes more gas than the shadowed side, so each clump reads as a
    // lit volume while it drifts with the currents.
    vec3 lightStep = kCloudKeyLight * 0.34;
    Fields toward = EvaluateFields(field + lightStep);
    Fields away = EvaluateFields(field - lightStep);
    float facing = saturate(0.5 + 1.60 * (away.density - toward.density));
    float selfShadow = exp(-1.15 * (toward.density + 0.50 * toward.filament));
    float illumination = 0.12 + (0.62 + 0.80 * facing) * selfShadow;

    vec3 grain = ParticleRandom(id + 0x243f6a89u);
    float threshold = grain.x;
    float dust = smoothstep(threshold - 0.16, threshold + 0.16, f.dustFraction);
    float opacity = (0.075 + 0.44 * f.dust + 0.060 * f.filament) * (0.75 + 0.55 * jitter.z);
    float emission = 0.030 + 0.078 * f.density + 0.520 * f.rim + 0.270 * f.filament + 0.060 * f.cavity;
    float coldCore = smoothstep(0.12, 0.72, f.coldDust);
    float radiance = emission * (1.0 - dust) * (1.0 - 0.94 * coldCore) * weight * (0.86 + 0.28 * grain.y) * illumination;
    float heat = saturate(f.rim * 0.62 + f.filament * 0.62 + f.cavity * 0.32);
    result.geometry = vec4(rest, radius);
    result.weights = PaletteWeights(f) * radiance;
    result.light = vec4(0.30 * heat * heat * (0.65 + 0.35 * f.detail) * radiance,
                          (opacity * dust + 1.65 * f.coldDust) * weight,
                          rnd.x * kTwoPi, floor(grain.z * 4.0) + 0.5 * f.coldDust);
    WriteSite(result);
}
`;

export const gasVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${cloudLighting}
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
uniform vec4 cloudCenter, cloudOffset;
uniform vec4 starStyle, lensStyle, gasStyle;
uniform vec4 starOffset[3], camRight, camUp, camForward, viewport, quality, palette[4], tuning;
uniform ivec4 counts, counts2;
uniform vec4 frameRows[21];
const float kTwoPi = 6.28318530718;
struct CloudFrame { vec4 x; vec4 y; vec4 z; };
CloudFrame FrameAt(uint stratum) {
    int index = int(stratum) * 3;
    return CloudFrame(frameRows[index], frameRows[index + 1], frameRows[index + 2]);
}
struct CloudSite
{
    vec4 geometry;  // xyz = rest position relative to the starting eye, w = radius
    vec4 weights;   // emission in the four palette colors
    vec4 light;     // white emission, dust optical depth, orientation, mask index + half cold dust
};
${cloudTransport}
${particleRandom}
${mergeCurrents}
struct GasVaryings
{
    vec4 position;
    vec2 local;
    vec4 color;
    uint spriteChannel;
    vec4 currents;
    vec4 core;  // rgb = primary core emission, a = core blend strength
    vec4 core2; // rgb = secondary core emission, a = marbling phase
};
out vec2 gasLocal;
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
    GasVaryings o = GasVaryings(vec4(0), vec2(0), vec4(0), 0u, vec4(0), vec4(0), vec4(0));
    o.position = vec4(2.0, 2.0, 0.5, 1.0);
    CloudSite site = CloudSite(geometry, weights, light);
    float radius = site.geometry.w;
    if (radius == 0.0) return o;

    vec3 rest = site.geometry.xyz;
    float distance = length(rest);
    CloudFrame frame = FrameAt(Stratum(distance));
    MergeFlow merge = MergeCurrents(rest);
    vec3 rel = Transport(rest, distance, frame) + Turn(frame, merge.displacement);
    vec3 view = ToView(rel);
    vec2 projection = vec2(camUp.w / camRight.w, camUp.w);
    // The two pairs of shears can move a texel by up to sqrt(2) * (0.052 + 0.023).
    // The mask ends at 0.985, so 1.10 includes all moving wisps at the corners.
    float eyeRange = length(rel);
    float mist = 1.0 - smoothstep(105.0, 330.0, eyeRange);
    float extent = 1.10 * radius * (1.0 + 0.22 * merge.condense + 0.12 * merge.compress) * (1.0 + 0.22 * mist);
    // Fade before a passing wisp could grow to cover the lens.
    float clearance = smoothstep(max(35.0, 2.0 * extent), max(108.0, 3.8 * extent), eyeRange);
    if (clearance <= 0.0) return o;
    float divisor = eyeRange + view.z;
    if (divisor <= 0.00001 * eyeRange) return o;
    vec2 center = view.xy / divisor;
    // Bound the apparent size beyond 90 degrees so a patch near the rear
    // pole cannot wrap back into the image on an ultrawide display.
    float scale = extent / max(divisor, eyeRange);
    vec2 limit = 1.0 + 1.415 * scale * projection;
    if (any(greaterThan(abs(center) * projection, limit))) return o;

    // Carry a material tangent with the site. Turning the camera projects the
    // same patch from another angle without rotating the texture on screen.
    vec3 n = normalize(rest);
    vec3 axis = abs(n.y) < 0.90 ? vec3(0, 1, 0) : vec3(1, 0, 0);
    vec3 u = normalize(cross(axis, n));
    float angle = site.light.z;
    vec3 tangent = Turn(frame, u * cos(angle) + cross(n, u) * sin(angle));
    vec3 dir = rel / eyeRange;
    vec3 up = normalize(cross(dir, tangent));
    vec3 right = cross(up, dir);
    vec2 corner = vec2(((vertexId & 1u) != 0u) ? 1.0 : -1.0, ((vertexId & 2u) != 0u) ? 1.0 : -1.0);
    // Transport the tangent basis to the sensor. Both axes retain the same
    // scale and all four corners share one depth, avoiding diagonal seams.
    vec3 offset = ToView(right * corner.x + up * corner.y);
    vec2 planeOffset = offset.xy - center * offset.z;
    o.position = vec4((center + planeOffset * scale) * projection, 0.5, 1.0);
    o.local = corner * 1.10;
    vec3 emission = palette[0].rgb * site.weights.x + palette[1].rgb * site.weights.y
                          + palette[2].rgb * site.weights.z + palette[3].rgb * site.weights.w
                          + vec3(0.78, 0.86, 1.0) * site.light.x;
    // Cold dust gains opacity as it condenses, with little seed glow.
    vec3 glowTint = palette[0].rgb * 0.48 + palette[1].rgb * 0.24
                  + palette[2].rgb * 0.19 + palette[3].rgb * 0.09;
    float seedGlow = 0.050 * (merge.condense + 0.8 * merge.compress) * tuning.x * (32.0 / radius);
    float glow = seedGlow * (1.0 - 1.88 * fract(site.light.w));
    vec3 mergedEmission = (emission + vec3(0.045,0.33,1.25) * gasStyle.x *
        (site.weights.x + 0.5 * site.weights.y + 0.26 * site.light.x)) *
        max(0.15, 1.0 + (gasStyle.y-1.0) * (smoothstep(0.0001,0.018,site.weights.z) - 0.28)) * (1.0 + 1.00 * merge.condense + 0.75 * merge.compress) + glowTint * glow;
    // Single scattering with a Henyey-Greenstein phase: looking toward the
    // key light brightens the wisps on their lit faces and adds a soft
    // forward-scattered halo, the visual cue of a volume rather than a decal.
    const float anisotropy = 0.62;
    float cosLight = dot(dir, kCloudKeyLight);
    float phaseDenominator = max(1.0 + anisotropy * anisotropy - 2.0 * anisotropy * cosLight, 0.05);
    float phase = (1.0 - anisotropy * anisotropy) / (phaseDenominator * sqrt(phaseDenominator));
    float phasePeak = (1.0 + anisotropy) / ((1.0 - anisotropy) * (1.0 - anisotropy));
    // Compress the forward lobe into a bounded photographic response: about
    // 0.86 away from the light up to 1.52 toward it, plus a soft halo.
    float forward = pow(saturate(phase / phasePeak), 0.42);
    vec3 scatterTint = palette[1].rgb * 0.55 + palette[0].rgb * 0.30 + palette[2].rgb * 0.15;
    float mergedLuma = dot(mergedEmission, vec3(0.2126, 0.7152, 0.0722));
    vec3 litEmission = mergedEmission * (0.74 + 0.78 * forward) + scatterTint * (mergedLuma * 0.34 * forward * forward);
    float dustDepth = site.light.y * (1.0 + 2.00 * merge.condense + 1.00 * merge.compress);
    float radiance = dot(litEmission, vec3(0.2126, 0.7152, 0.0722));
    vec3 closeEmission = mix(litEmission, radiance * vec3(0.84, 0.92, 1.0), 0.52 * mist);
    // Some clouds carry a multicolor core: the dense heart of the puff marries
    // two different palette families, chosen per site, while the wisps at its
    // edge keep the body colour. Dust clumps gain glowing multicolor cores too.
    float coreHash = fract(site.light.z * 1.173 + site.geometry.w * 0.219);
    float coreStrength = min(0.90 * smoothstep(0.22, 0.72, coreHash) * (1.0 + 0.35 * merge.compress), 1.0);
    float selectHash = fract(site.light.z * 2.710 + site.geometry.w * 0.613);
    vec3 coreTint;
    vec3 coreTint2;
    if (selectHash < 0.34) { coreTint = palette[1].rgb; coreTint2 = palette[3].rgb; }
    else if (selectHash < 0.62) { coreTint = palette[2].rgb; coreTint2 = palette[3].rgb; }
    else if (selectHash < 0.84) { coreTint = palette[3].rgb; coreTint2 = palette[1].rgb; }
    else { coreTint = palette[1].rgb; coreTint2 = palette[0].rgb; }
    vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722);
    float coreLuma = max(dot(coreTint, lumaWeights), 0.001);
    float coreLuma2 = max(dot(coreTint2, lumaWeights), 0.001);
    vec3 coreEmission = coreTint * (radiance * 1.12 / coreLuma);
    vec3 coreEmission2 = coreTint2 * (radiance * 1.04 / coreLuma2);
    vec3 closeCore = mix(coreEmission, radiance * 1.12 * vec3(0.84, 0.92, 1.0), 0.52 * mist);
    vec3 closeCore2 = mix(coreEmission2, radiance * 1.04 * vec3(0.84, 0.92, 1.0), 0.52 * mist);
    float closeDust = (dustDepth + 0.20 * mist * radiance) * (1.0 - 0.36 * mist);
    float extentFade = clearance * quality.x;
    o.color = vec4(closeEmission * (1.0 - 0.46 * mist), closeDust * gasStyle.z) * extentFade;
    o.core = vec4(closeCore * (1.0 - 0.46 * mist), coreStrength) * extentFade;
    o.core2 = vec4(closeCore2 * (1.0 - 0.46 * mist) * extentFade, angle * 1.9 + site.geometry.w * 0.07);
    o.spriteChannel = uint(site.light.w);
    float seed = angle / kTwoPi;
    float t = gasStyle.w * (0.78 + 0.46 * seed);
    o.currents = fract(seed * vec4(1.0, 3.61, 4.28, 2.77) + t * vec4(0.127, -0.101, -0.193, 0.179));
    return o;
}
void main() {
    GasVaryings gas = GasVS(uint(gl_VertexID));
    gl_Position = gas.position;
    gasLocal = gas.local;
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
flat in vec4 gasColor, gasCurrents, gasCore, gasCore2;
flat in uint gasChannel;
uniform sampler2D SpriteAtlas;
out vec4 outputColor;
float Wave(float phase)
{
    float x = fract(phase) - 0.5;
    return 16.0 * x * (0.5 - abs(x));
}

vec4 GasPS(GasVaryings i)
{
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
    float mask = texel[i.spriteChannel];
    // The mask peaks at the dense centre of the puff, where the core colours
    // take over; outward wisps fade back to the body colour. Two slow wave
    // fields carried by the warped currents marble the primary and secondary
    // core families across each other inside the dense heart.
    float core = saturate(smoothstep(0.38, 0.95, mask) * i.core.a);
    float swirlA = 0.5 + 0.5 * sin(4.7 * p.x + 2.9 * p.y + i.core2.a);
    float swirlB = 0.5 + 0.5 * sin(-3.6 * p.x + 5.1 * p.y + i.core2.a * 1.73 + 2.1);
    float marbling = smoothstep(0.28, 0.72, saturate(swirlA * 0.62 + swirlB * 0.38));
    vec3 heart = mix(i.core.rgb, i.core2.rgb, marbling);
    vec3 color = mix(i.color.rgb, heart, core);
    return vec4(color, i.color.a) * (mask * mask);
}
void main() {
    outputColor = GasPS(GasVaryings(vec4(0), gasLocal, gasColor, gasChannel, gasCurrents, gasCore, gasCore2));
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
    float fibres = 0.90 + 0.33 * ridge + 0.13 * (fine - 0.5);

    // A second, lower-frequency warp breaks the silhouette so no two puffs read as discs.
    float shapeWarp = Fbm2(q * 0.55 + 9.2) - 0.5;
    float core = smoothstep(0.14, 0.82, n + shapeWarp * 0.20 - 0.08 * r);
    float radial = 1.0 - smoothstep(0.06, 0.97, r);
    return saturate(core * (0.31 + 0.69 * radial) * (0.82 + 0.49 * fine) * fibres * border);
}
void main() {
    vec2 p = uv * 2.0 - 1.0;
    outputColor = vec4(
        Puff(p, 3.7, vec2(0.00, 0.00)),
        Puff(p, 17.3, vec2(1.37, -0.41)),
        Puff(p, 41.9, vec2(-0.62, 2.11)),
        Puff(p, 73.1, vec2(2.03, 1.29)));
}
`;

const environmentFunctions = `
vec3 SampleEnvironment(vec2 sampleUv)
{
    vec4 stars = textureLod(SourceA, sampleUv, 0.0);
    vec4 volume = textureLod(SourceB, sampleUv, 0.0);
    // Cardelli, Clayton & Mathis (1989), R_V = 3.1, at 650, 550 and 440 nm.
    vec3 extinction = vec3(0.82747, 0.99885, 1.32452);
    vec3 tau = max(volume.a, 0.0) * extras.z * extinction;
    vec3 transmittance = exp(-tau);
    // Integrate exp(-t) over the column. Use its series near zero to avoid 0/0.
    vec3 mixed = mix((1.0 - transmittance) / max(tau, 0.001), 1.0 - 0.5 * tau, lessThan(tau, vec3(0.001)));
    // Most of the gas is mixed with the dust. Backlighting reveals its edges.
    vec3 emission = volume.rgb * extras.y * mix(mixed, transmittance, 0.34);
    float flux = dot(stars.rgb, vec3(0.2126, 0.7152, 0.0722));
    float foreground = saturate(stars.a / max(flux, 0.00001));
    // Retain full extinction contrast in thinner clouds. Smooth the transition
    // to partial coverage only when overlapping sprites make a column opaque.
    vec3 shoulder = saturate(1.0 - abs(transmittance - 0.16) / 0.08);
    vec3 throughCloud = max(transmittance, 0.16) + 0.02 * shoulder * shoulder;
    return stars.rgb * mix(throughCloud, vec3(1.0), foreground) + emission;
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
uniform vec4 target, extras, shadows[32], poles[32], axes[32], disks[32];
uniform sampler2D SourceA, SourceB, HoleBlur;
${environmentFunctions}
vec2 ReadBeam(vec2 pos) { return textureLod(HoleBlur, pos, 0.0).rg; }
#define SKY_COMPOSITE
${blackHoleShader}
void main() { outputColor = vec4(LensSky(uv), 1.0); }
`;

export const holeEmissionFragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 outputColor;
uniform vec4 extras, poles[32], axes[32], disks[32];
${blackHoleShader}
void main() { outputColor = vec4(BlackHoleEmission(uv), 0.0, 1.0); }
`;

export const holeBlurFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 uv;
out vec4 outputColor;
uniform vec4 holeBlur;
uniform sampler2D SourceA;
void main()
{
    float sigma = max(holeBlur.z, 0.5);
    vec4 sum = vec4(0.0);
    float total = 0.0;
    for (int k = -8; k <= 8; k++)
    {
        float w = exp(-0.5 * float(k * k) / (sigma * sigma));
        vec2 pos = uv * vec2(holeBlur.w, 1.0);
        float start = floor(pos.x * 32.0) / 32.0;
        vec2 tap = pos + holeBlur.xy * float(k);
        tap.x = clamp(tap.x, start + 0.5 / 2048.0, start + 1.0 / 32.0 - 0.5 / 2048.0);
        sum += textureLod(SourceA, tap, 0.0) * w;
        total += w;
    }
    outputColor = sum / total;
}
`;

const sampleTent = `vec3 SampleTent(sampler2D tex, vec2 uv, vec2 texel)
{
    vec3 sum = vec3(0.0);
    vec2 o = texel * 0.5;
    sum += texture(tex, uv).rgb * 4.0;
    sum += texture(tex, uv + vec2(o.x, 0.0)).rgb * 2.0;
    sum += texture(tex, uv - vec2(o.x, 0.0)).rgb * 2.0;
    sum += texture(tex, uv + vec2(0.0, o.y)).rgb * 2.0;
    sum += texture(tex, uv - vec2(0.0, o.y)).rgb * 2.0;
    sum += texture(tex, uv + vec2(o.x, o.y)).rgb;
    sum += texture(tex, uv + vec2(-o.x, o.y)).rgb;
    sum += texture(tex, uv + vec2(o.x, -o.y)).rgb;
    sum += texture(tex, uv + vec2(-o.x, -o.y)).rgb;
    return sum * (1.0 / 16.0);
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
    return 0.12 + 0.88 * saturate((luma - 0.15) / 0.95);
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
precision highp float;
precision highp int;
precision highp sampler2D;
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, 0.0, 1.0); }
in vec2 uv;
out vec4 outputColor;
uniform vec4 target, postParams, extras, bloomParams;
uniform sampler2D SourceA, SourceB, InterfaceMask, BloomWide, MenuLight;
uniform vec2 interfaceFrame; // CSS pixel scale and animation time
uniform vec4 grade;
uniform vec4 menuBounds, portalRows[3], moving[3];
uniform vec4 pageRows[3];
uniform vec3 pageCounts;
uniform vec4 videoBounds, gridRects[12];
${fixedViews}
uniform vec4 electronBounds;
uniform vec4 electronDrive, electronTone, electronState, electronStyle;
uniform vec2 videoRadii;
struct FullscreenVaryings { vec2 uv; };
vec3 LinearToSrgb(vec3 c)
{
    return pow(max(c, 0.0), vec3(1.0 / 2.2));
}

float Hash21(vec2 p)
{
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
vec3 RRTAndODTFit(vec3 v)
{
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}
vec3 ToneMap(vec3 hdr)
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
    return saturate(outputMatrix * x);
}
vec4 FinalPS(FullscreenVaryings i)
{
    vec2 uv = i.uv;
    vec2 centered = uv - 0.5;
    vec2 aspect = vec2(target.x * target.w, 1.0);
    vec2 centeredAspect = centered * aspect;
    float radius2 = dot(centeredAspect, centeredAspect);

    // Keep the edge tint subpixel at any viewport size, including a 4K still.
    vec2 fringePixels = centered * target.xy;
    vec2 fringe = fringePixels * (0.35 * smoothstep(0.04, 0.85, radius2) / max(length(fringePixels), 1.0)) * target.zw;
    vec3 center = texture(SourceA, uv).rgb;
    vec3 hdr = vec3(
        texture(SourceA, uv - fringe).r,
        center.g,
        texture(SourceA, uv + fringe).b);

    float sharpen = postParams.z;
    if (sharpen > 0.0001)
    {
        vec2 t = target.zw;
        vec3 neighbours = texture(SourceA, uv + vec2(t.x, 0.0)).rgb
                                + texture(SourceA, uv - vec2(t.x, 0.0)).rgb
                                + texture(SourceA, uv + vec2(0.0, t.y)).rgb
                                + texture(SourceA, uv - vec2(0.0, t.y)).rgb;
        hdr = max(hdr + (center - neighbours * 0.25) * sharpen, 0.0);
    }

    // Halation stays centered on the light that produced it.
    vec3 bloom = texture(SourceB, uv).rgb;
    vec3 wide = texture(BloomWide, uv).rgb;
    vec3 halation = wide * vec3(1.0, 0.36, 0.15) * 0.30;
    hdr += (bloom + halation * grade.y) * postParams.y;
    hdr *= exp2(postParams.x);

    vec3 x = ToneMap(hdr / 0.6);

    // Gentle grade: rich but controlled saturation, cool shadows and warm highlights.
    float luma = dot(x, vec3(0.2126, 0.7152, 0.0722));
    x = mix(vec3(luma, luma, luma), x, 1.085);
    x += vec3(-0.006, 0.002, 0.016) * (1.0 - smoothstep(0.0, 0.42, luma));
    x *= mix(vec3(1.0, 0.992, 0.976), vec3(1.0, 1.0, 1.0), smoothstep(0.30, 0.90, luma));

    // Lens vignette, aspect corrected.
    float radius = sqrt(radius2);
    x *= 1.0 - postParams.w * smoothstep(0.38, 1.06, radius);

    x = saturate(x);
    vec3 srgb = LinearToSrgb(x);

    // Fine luminance grain and triangular output dither remove banding in dark gradients.
    vec2 px = vec2(uv.x, 1.0 - uv.y) * target.xy;
    float grain = Hash21(px + extras.x * 73.1) - 0.5;
    srgb += grain * grade.x * 0.016 * (1.0 - luma * 0.65);
    float dither = (Hash21(px * 1.37 + 7.1) + Hash21(px * 0.73 + extras.x * 3.7) - 1.0) / 255.0;
    return vec4(saturate(srgb + dither), 1.0);
}
#define PORTAL_ONLY
#define PORTAL_REFRACTION
${blackHoleShader}
${portalShader}
${electronShader}
// The particle composite from Shaders/Interface.hlsl, using the browser's
// bottom-left texture coordinates and the same premultiplied interface mask.
vec4 InterfaceAt(vec2 position)
{
    return texture(InterfaceMask, vec2(position.x / target.x, 1.0 - position.y / target.y));
}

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

vec3 ParticleInterface(vec3 scene)
{
    vec2 position = vec2(gl_FragCoord.x, target.y - gl_FragCoord.y);
    if (all(greaterThanEqual(position, menuBounds.xy)) && all(lessThan(position, menuBounds.zw))) return scene;
    for(int i=0;i<3;++i)
        if(all(greaterThanEqual(position,moving[i].xy)) && all(lessThan(position,moving[i].zw)) && (i!=2 || !pinned(position))) return scene;
    float pitch = max(1.55, 1.60 * interfaceFrame.x);
    vec2 cell = floor(position / pitch);
    vec2 anchor = (cell + 0.5) * pitch;
    vec4 pixel = InterfaceAt(position);
    vec4 inkSample = InterfaceAt(anchor);
    bool electron = all(greaterThanEqual(position, electronBounds.xy)) && all(lessThan(position, electronBounds.zw));
    if (electron) {
        vec2 orbitSize = max(electronBounds.zw - electronBounds.xy, vec2(1.0));
        vec2 orbitUv = (position - electronBounds.xy) / orbitSize;
        vec2 q = vec2(orbitUv.x * 2.0 - 1.0, 1.0 - orbitUv.y * 2.0);
        vec4 field = ElectronField(q, 2.0 / orbitSize, electronDrive, electronTone, electronState, electronStyle);
        scene = saturate(scene * (1.0 - 0.82 * field.a) + field.rgb);
    }
    if (interfaceFrame.y < 0.0 || (pixel.a == 0.0 && inkSample.a == 0.0 && position.y >= 48.0 * interfaceFrame.x)) return scene;

    float coverage = smoothstep(0.96, 1.0, pixel.a);
    float phase = Hash21(cell) * 6.2831853 + interfaceFrame.y * 2.5 * (1.0 - coverage);
    vec2 offset = vec2(cos(phase), sin(phase)) * pitch * 0.10;
    vec3 backdrop = mix(scene, vec3(0.026, 0.040, 0.075), coverage);
    const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
    float ink = dot(inkSample.rgb, luma) / max(inkSample.a, 0.001);
    float glyph = smoothstep(0.21, 0.54, ink);
    float pixelInk = dot(pixel.rgb, luma) / max(pixel.a, 0.001);
    vec4 darkBed = pixel * (1.0 - smoothstep(0.20, 0.45, pixelInk)) * 0.86;
    vec2 distanceFromCenter = abs(position - anchor - offset);
    float footprint = 1.0 - smoothstep(pitch * 0.29, pitch * 0.54, max(distanceFromCenter.x, distanceFromCenter.y));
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
    // The soft bloom level responds to clusters over a whole label. Keep
    // single bright cores from shining through the gaps between strokes.
    float underGlass = smoothstep(0.06,0.19,pixel.a);
    float glare = max(max(backdrop.r,backdrop.g),backdrop.b);
    float light = dot(textureLod(MenuLight,uv,0.0).rgb,luma) * exp2(postParams.x);
    float adapt = underGlass * smoothstep(0.002,0.047,light*(0.75+0.45*postParams.y));
    float peak = underGlass * smoothstep(0.14,0.98,glare);
    backdrop /= 1.0 + 1.85*peak + adapt*(0.64+0.82*peak);
    vec3 background = backdrop * (1.0 - darkBed.a) + darkBed.rgb;
    float brightness = dot(background, luma);
    if (position.y < 48.0 * interfaceFrame.x && pixel.a < 0.45) {
        vec3 neighbor = max(max(InterfaceAt(position + vec2(1, 0)).rgb, InterfaceAt(position - vec2(1, 0)).rgb),
            max(InterfaceAt(position + vec2(0, 1)).rgb, InterfaceAt(position - vec2(0, 1)).rgb));
        float halo = saturate(dot(neighbor, luma) - dot(pixel.rgb, luma)) * 0.64;
        vec3 opposite = mix(vec3(0.02, 0.03, 0.07), vec3(0.84, 0.89, 0.99), smoothstep(0.50, 0.75, brightness));
        background = mix(background, opposite, halo);
    }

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
    vec3 fineParticles = mix(backdrop, pixelParticle, saturate(pixel.a));
    vec3 result = mix(particles, fineParticles, saturate(0.24 + 0.39 * fine + 0.29 * edge));
    if(position.y<48.0*interfaceFrame.x) return result;
    result = PortalLight(result, position/interfaceFrame.x, portalRows[0], interfaceFrame.y, 4.0);
    result = PortalLight(result, position/interfaceFrame.x, portalRows[1], interfaceFrame.y, 5.0);
    result = PortalLight(result, position/interfaceFrame.x, portalRows[2], interfaceFrame.y, 2.0);
    for (int i=0; i<3; ++i) result=PageLight(result,position/interfaceFrame.x,pageRows[i],pageCounts[i]);
    return result;
}

void main()
{
    vec3 scene = FinalPS(FullscreenVaryings(uv)).rgb;
    outputColor = vec4(interfaceFrame.x > 0.0 ? ParticleInterface(scene) : scene, 1.0);
}
`;
