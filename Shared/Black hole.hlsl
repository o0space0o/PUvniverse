// Schwarzschild null geodesics in units of the critical impact parameter:
// M = 1 / (3 sqrt 3), horizon = 2M, photon sphere = 3M, ISCO = 6M.
// BlackHoleEmission integrates an optically thin Keplerian disk backwards
// along each ray. RGB radiance uses a thermal blackbody spectrum shifted by
// the circular-orbit Doppler and gravitational factor
// g = sqrt(1 - 3M/r) / (1 - Omega * lambda); alpha stores optical depth.
// The caller blurs the result with the telescope beam before compositing.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
#define atan2 atan
#define lensY 1.0
#else
#define lensY -1.0
#pragma warning(disable : 4122)
#endif

float BlackbodyGaussian(float x, float center, float left, float right)
{
    float width = x < center ? left : right;
    float offset = (x - center) / width;
    return exp(-0.5 * offset * offset);
}

// Planck's law integrated over the visible band against the CIE 1931
// 2-degree observer (Wyman, Sloan & Shirley 2013 multi-lobe fit), then
// converted to linear sRGB (D65) and normalised to unit peak channel.
float3 BlackbodyLinear(float kelvin)
{
    float temperature = clamp(kelvin, 700.0, 60000.0);
    float3 xyz = float3(0.0, 0.0, 0.0);
    for (int i = 0; i < 15; ++i)
    {
        float wavelength = 390.0 + 26.0 * float(i);
        float xbar = 1.056 * BlackbodyGaussian(wavelength, 599.8, 37.9, 31.0)
                   + 0.362 * BlackbodyGaussian(wavelength, 442.0, 16.0, 26.7)
                   - 0.065 * BlackbodyGaussian(wavelength, 501.1, 20.4, 26.2);
        float ybar = 0.821 * BlackbodyGaussian(wavelength, 568.8, 46.9, 40.5)
                   + 0.286 * BlackbodyGaussian(wavelength, 530.9, 16.3, 31.1);
        float zbar = 1.217 * BlackbodyGaussian(wavelength, 437.0, 11.8, 36.0)
                   + 0.681 * BlackbodyGaussian(wavelength, 459.0, 26.0, 13.8);
        float micrometres = wavelength * 0.001;
        float m2 = micrometres * micrometres;
        float radiance = 1.0 / (m2 * m2 * micrometres
            * (exp(14387768.77 / (wavelength * temperature)) - 1.0));
        xyz += float3(xbar, ybar, zbar) * radiance;
    }
    float3 rgb = float3(
         3.2404542 * xyz.x - 1.5371385 * xyz.y - 0.4985314 * xyz.z,
        -0.9692660 * xyz.x + 1.8760108 * xyz.y + 0.0415560 * xyz.z,
         0.0556434 * xyz.x - 0.2040259 * xyz.y + 1.0572252 * xyz.z);
    rgb = max(rgb, 0.0);
    return rgb / max(max(rgb.x, max(rgb.y, rgb.z)), 1e-6);
}

float BlackHoleHash(float3 p)
{
    p = frac(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return frac((p.x + p.y) * p.z);
}

float BlackHoleNoise(float3 p)
{
    float3 cell = floor(p);
    float3 f = frac(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = BlackHoleHash(cell);
    float n100 = BlackHoleHash(cell + float3(1.0, 0.0, 0.0));
    float n010 = BlackHoleHash(cell + float3(0.0, 1.0, 0.0));
    float n110 = BlackHoleHash(cell + float3(1.0, 1.0, 0.0));
    float n001 = BlackHoleHash(cell + float3(0.0, 0.0, 1.0));
    float n101 = BlackHoleHash(cell + float3(1.0, 0.0, 1.0));
    float n011 = BlackHoleHash(cell + float3(0.0, 1.0, 1.0));
    float n111 = BlackHoleHash(cell + float3(1.0, 1.0, 1.0));
    return lerp(lerp(lerp(n000, n100, f.x), lerp(n010, n110, f.x), f.y),
                lerp(lerp(n001, n101, f.x), lerp(n011, n111, f.x), f.y), f.z);
}

float BlackHoleFbm(float3 p)
{
    float sum = 0.60 * BlackHoleNoise(p);
    p = p * 2.07 + float3(17.1, 9.2, 5.7);
    sum += 0.30 * BlackHoleNoise(p);
    p = p * 2.03 + float3(4.6, 21.4, 13.8);
    sum += 0.10 * BlackHoleNoise(p);
    return sum;
}

float3 BlackHoleAccel(float3 position, float h2)
{
    float r2 = dot(position, position);
    return position * (-0.57735027 * h2 / (r2 * r2 * sqrt(r2)));
}

// Inner-edge disk temperature from the 0..1 source index. The skew toward
// cooler disks gives both gold-white and blue-white systems in a new sky.
float BlackHoleTemperature(float index)
{
    return lerp(6500.0, 38000.0, pow(clamp(index, 0.0, 1.0), 1.6));
}

// Compress an HDR plasma brightness t and tint it by the blackbody
// temperature of the disk. Inner orbits are blue-white and the outer flow
// cools toward amber, as a thermal disk does.
float3 BlackHoleColorMap(float t, float temperature)
{
    float kelvin = BlackHoleTemperature(temperature);
    float level = max(t, 0.0);
    float brightness = 2.75 * level / (level + 0.85);
    return BlackbodyLinear(kelvin) * brightness;
}

#ifndef PORTAL_ONLY
// Eight columns of 64-pixel disks followed by four 128-pixel close-ups.
// The inner tiles cover half the field, giving four times the linear detail.
#if defined(BEAM_BLUR) || !defined(GL_ES)
float4 BlackHoleBeam(float2 pixel)
{
    bool closeUp = pixel.y >= 256.0;
    float size = closeUp ? 128.0 : 64.0;
    float2 origin = floor(pixel / size) * size;
    float sigma = 1.25;
    if (closeUp)
    {
        int index = int(holeFocus[int(pixel.x / 128.0)]);
        float radiusPixels = shadows[index].z * holeBlur.w;
        // A 0.65 output-pixel beam in units of the 32 samples per radius.
        sigma = clamp(0.65 * 32.0 / radiusPixels, 0.55, 1.25);
    }
    float4 sum = float4(0.0, 0.0, 0.0, 0.0);
    float total = 0.0;
    for (int k = -5; k <= 5; ++k)
    {
        float w = exp(-0.5 * float(k * k) / (sigma * sigma));
        float2 tap = clamp(pixel + holeBlur.xy * float(k), origin + 0.5, origin + size - 0.5);
        sum += ReadDiskTexel(tap) * w;
        total += w;
    }
    return sum / total;
}
#endif

#if !defined(SKY_COMPOSITE) && !defined(BEAM_BLUR)
float BlackHoleKnot(float phi, float rho, float radius, float center, float width, float rhoWidth)
{
    float dphi = 1.0 - cos(phi - center);
    float drho = (rho - radius) / rhoWidth;
    return exp(-dphi * width) * exp(-drho * drho);
}

// One turbulence epoch. The pattern is carried around at the local Keplerian
// rate omega(r), so inner radii complete more turns than outer radii and the
// streamers wind into trailing spirals as the epoch ages.
float2 BlackHoleDiskPattern(float phi, float lr, float h, float omega, float age, float seedOffset)
{
    float material = phi - omega * age - seedOffset;
    float2 ring = float2(cos(material), sin(material));
    float warp = BlackHoleFbm(float3(ring * 1.45 + 2.3 + seedOffset * 0.37, lr * 2.1 + h * 1.1 + 0.6));

    // Sheared spiral streamers produce the patchy ring brightness.
    float stream = material + 1.55 * lr + (warp - 0.5) * 1.5;
    float2 sw = float2(cos(stream), sin(stream));
    float streak = BlackHoleFbm(float3(sw * 2.15 + 9.4, lr * 3.3 - h * 1.4 + warp * 1.1));
    float clump = smoothstep(0.22, 0.78, 0.58 * warp + 0.42 * streak);
    float ridge = smoothstep(0.28, 0.72, streak);
    return float2(0.24 + 0.80 * clump * (0.55 + 0.45 * ridge), warp);
}

// Return emissivity, cylindrical radius and angular speed together. The
// Doppler calculation uses the same orbit as the moving disk texture.
float3 BlackHolePlasma(float3 x, float3 U, float3 V, float3 N, float time, float phase, float4 disk, float3 supply)
{
    float a = dot(x, U);
    float b = dot(x, V);
    float h = dot(x, N);
    float rho2 = a * a + b * b;
    float rho = sqrt(rho2);
    float scaleHeight = (0.055 + 0.115 * rho) * disk.y;
    // A Keplerian disk ends at the innermost stable circular orbit (6M).
    if (rho < 1.1547 || rho > 2.75 || abs(h) > 2.8 * scaleHeight) return float3(0.0, 0.0, 0.0);

    float inner = smoothstep(1.1547, 1.32, rho);
    float edge = 1.90 + 0.82 * disk.w;
    float outer = exp(-(1.95 - 1.50 * disk.w) * max(rho - 1.1547, 0.0)) * (1.0 - smoothstep(edge - 0.53, edge, rho));
    if (inner * outer <= 0.0002) return float3(0.0, 0.0, 0.0);

    float vertical = exp(-0.5 * h * h / (scaleHeight * scaleHeight));
    float radial = pow(1.22 / max(rho, 0.95), 2.4) * inner * outer;

    float omega = sqrt(0.19245 / max(rho * rho2, 0.001));
    float phi = atan2(b, a + 0.00001);
    float lr = log(max(rho, 0.5));

    // Two turbulence epochs crossfade. Each one is wound by true Keplerian
    // shear for one epoch, then a fresh uncorrelated pattern takes over.
    const float epoch = 26.0;
    float epochPosition = time / epoch + phase * 0.137;
    float epochIndex = floor(epochPosition);
    float epochFraction = epochPosition - epochIndex;
    float ageA = epochFraction * epoch;
    float ageB = (epochFraction - 1.0) * epoch;
    float seedA = frac(sin(epochIndex * 12.9898 + phase * 78.233) * 43758.5453);
    float seedB = frac(sin((epochIndex + 1.0) * 12.9898 + phase * 78.233) * 43758.5453);
    float phaseOffset = phase * 0.6180339;
    float2 pattern = BlackHoleDiskPattern(phi, lr, h, omega, ageA, phaseOffset + seedA * 6.2831853);
    float blend = smoothstep(0.74, 1.0, epochFraction);
    if (blend > 0.001)
        pattern = lerp(pattern, BlackHoleDiskPattern(phi, lr, h, omega, ageB, phaseOffset + seedB * 6.2831853), blend);
    float density = pattern.x;
    float warp = pattern.y;

    // Hot spots orbit in the flow, like the knots of Sgr A* and the M87* crescent.
    float angleA = phase + 1.8 * time * sqrt(0.19245 / (1.30 * 1.30 * 1.30));
    float angleB = phase + 2.60 + 1.8 * time * sqrt(0.19245 / (1.58 * 1.58 * 1.58));
    float angleC = phase + 4.64 + 1.8 * time * sqrt(0.19245 / (1.40 * 1.40 * 1.40));
    float spots = 1.65 * BlackHoleKnot(phi, rho, 1.30, angleA, 5.5, 0.25)
                + 0.70 * BlackHoleKnot(phi, rho, 1.58, angleB, 4.2, 0.32)
                + 0.42 * BlackHoleKnot(phi, rho, 1.40, angleC, 3.6, 0.26);
    density += spots * (0.55 + 0.6 * warp) * (0.40 + 0.52 * disk.z);

    // The brightest contact follows the incoming material's angular moment.
    // Limit the response so an unusually dense filament preserves the shadow.
    float contact = max(0.0, dot(float2(a, b), supply.yz) / rho);
    density *= 1.0 + 0.16 * supply.x + 0.93 * contact * contact;

    // A slimmer disk has a shorter vertical column through the same emissivity.
    return float3(radial * vertical * density * 4.0, rho, omega);
}

// Returns linear RGB radiance in rgb and optical depth in alpha.
float4 BlackHoleEmission(float2 pixel)
{
    bool closeUp = pixel.y >= 256.0;
    int index = closeUp ? int(holeFocus[int(pixel.x / 128.0)])
                        : int(pixel.y / 64.0) * 8 + int(pixel.x / 64.0);
    float2 p = (frac(pixel / (closeUp ? 128.0 : 64.0)) - 0.5) * (closeUp ? 4.0 : 8.0);
    float distanceToHole = length(p);
    if (distanceToHole > 3.1) return float4(0.0, 0.0, 0.0, 0.0);

    float4 disk = disks[index];
    float3 supply = ReadSupply(index);
    supply /= 14.0 + supply.x;
    float3 U = axes[index].xyz;
    float3 N = poles[index].xyz;
    float3 V = cross(N, U);
    float time = poles[index].w;
    float phase = axes[index].w;
    // Shakura-Sunyaev thin disk: T(r) falls as r^-3/4 from the inner edge.
    float innerTemperature = BlackHoleTemperature(disk.x);

    // Backward ray starting at the observer, 16 critical radii from the hole.
    const float D = 16.0;
    float3 x = float3(0.0, 0.0, D);
    float3 v = normalize(float3(p.x, p.y, -D));
    float3 hv = cross(x, v);
    float h2 = dot(hv, hv);
    // A central force conserves angular momentum. The physical photon
    // travels in the opposite direction to the ray traced from the observer.
    float lambda = -dot(hv, N);
    float3 acceleration = BlackHoleAccel(x, h2);

    // Keep strongly redshifted, intermediate and blueshifted contributions
    // separate when a bent ray crosses different parts of the flow.
    float3 radiance = float3(0.0, 0.0, 0.0);
    float3 temperatureMoment = float3(0.0, 0.0, 0.0);
    float depth = 0.0;

    for (int step = 0; step < 72; ++step)
    {
        float r2 = dot(x, x);
        float radius = sqrt(r2);
        float dl = min(1.9, 0.12 * radius + 0.16 * max(radius - 1.3, 0.0));

        float3 plasma = BlackHolePlasma(x + v * (0.5 * dl), U, V, N, time, phase, disk, supply);
        if (plasma.x > 0.0)
        {
            float rhoM = max(plasma.y, 1.1547);
            float omega = plasma.z;
            float gravity = sqrt(max(1.0 - 0.57735 / rhoM, 0.02));
            float shift = clamp(gravity / max(1.0 - omega * lambda, 0.15), 0.15, 2.8);
            float columnDensity = plasma.x * dl;
            // The redshift scales the emitted temperature as well as the
            // bolometric intensity (I_obs = g^4 I_em), so the approaching side
            // is both brighter and hotter in colour.
            float emittedTemperature = innerTemperature * pow(1.1547 / rhoM, 0.75);
            float observedTemperature = clamp(emittedTemperature * shift, 800.0, 60000.0);
            float beaming = shift * shift * shift * shift;
            // Adjacent bands overlap with zero slope at each boundary.
            // Their weights sum to one, so beaming enters exactly once.
            float cool = 1.0 - smoothstep(0.62, 0.88, shift);
            float hot = smoothstep(0.94, 1.20, shift);
            float3 weight = float3(cool, 1.0 - cool - hot, hot) * (columnDensity * beaming);
            radiance += weight;
            temperatureMoment += weight * observedTemperature;
            depth += columnDensity * 0.56;
        }

        x += v * dl + 0.5 * acceleration * dl * dl;
        float3 nextAcceleration = BlackHoleAccel(x, h2);
        v += 0.5 * (acceleration + nextAcceleration) * dl;
        acceleration = nextAcceleration;

        float nextR2 = dot(x, x);
        if (nextR2 < 0.149) break;
        if (nextR2 > D * D && dot(x, v) > 0.0) break;
    }

    // Integrate the visible spectrum only for occupied bands, once per
    // ray. Combine the results in linear light before the telescope beam.
    float3 color = float3(0.0, 0.0, 0.0);
    for (int band = 0; band < 3; ++band)
    {
        float energy = radiance[band];
        if (energy > 0.0)
            color += BlackbodyLinear(temperatureMoment[band] / energy) * energy;
    }
    float fade = (disk.z / sqrt(disk.y)) * (1.0 - smoothstep(2.75, 3.1, distanceToHole));
    return float4(color * fade, depth * fade);
}
#endif

#if defined(SKY_COMPOSITE) || !defined(GL_ES)
// Integrate a small radial footprint where the background image compresses.
// The aperture stays subpixel outside the inner arcs.
float3 LensFootprint(float2 source, float2 spread)
{
    return SampleEnvironment(source) * 0.40 +
        (SampleEnvironment(source + spread) + SampleEnvironment(source - spread)) * 0.30;
}

// Work in the same projected critical radii as the disk. The weak-field
// 1/b term and its next correction bend the live background. A finite source
// plane bounds the secondary image close to the captured rays.
float3 LensSky(float2 uv)
{
    float2 metric = float2(target.x * target.w, lensY);
    int count = int(extras.w);
    float2 shift = float2(0.0, 0.0);
    float2 footprint = float2(0.0, 0.0);
    float visibility = 1.0;
    for (int i = 0; i < count; ++i)
    {
        float4 hole = shadows[i];
        float2 center = (hole.xy - 0.5) * float2(1.0, lensY) + 0.5;
        float2 offset = uv - center;
        float2 separation = offset * metric;
        float radiusPixels = hole.z * target.y;
        if (radiusPixels <= 0.45 || dot(separation, separation) >= 100.0 * hole.z * hole.z) continue;

        float2 q = separation / hole.z;
        float r = length(q);
        float resolved = smoothstep(0.45, 1.2, radiusPixels);
        float aa = min(0.48, 0.55 / radiusPixels);
        visibility *= 1.0 - resolved * (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r));

        // Taper displacement itself to zero with a flat slope. No hemisphere
        // switch, crossfade between two skies or blur outside the inner arcs.
        float inv = 1.0 / max(r, 1.0);
        float bend = (4.20 + 1.32 * inv) * inv * inv * resolved * (1.0 - smoothstep(4.0, 10.0, r));
        shift -= offset * bend;
        float spread = (1.0 - smoothstep(1.0, 3.8, r)) * min(1.2, 0.30 * bend);
        footprint += (q / max(r, 0.001)) * float2(target.z, lensY * target.w) * spread;
    }

    // Only the rendered sky is available. Compress the excursion smoothly
    // near the outgoing edge instead of sampling beyond it or drawing black.
    float2 room = lerp(uv, 1.0 - uv, step(float2(0.0, 0.0), shift));
    float2 fraction = shift / max(room, target.zw * 0.5);
    float2 source = uv + shift / sqrt(1.0 + dot(fraction, fraction));
    float3 sky = dot(footprint, footprint) > 0.0
        ? LensFootprint(source, footprint) : SampleEnvironment(source);
    sky *= visibility;

    // Composite the ray-traced gas and sheared grains from far to near.
    for (int j = count - 1; j >= 0; --j)
    {
        float4 hole = shadows[j];
        float2 center = (hole.xy - 0.5) * float2(1.0, lensY) + 0.5;
        float2 separation = (uv - center) * metric;
        float radiusPixels = hole.z * target.y;
        float resolved = smoothstep(0.45, 1.2, radiusPixels);
        float2 sensor = separation * target.y;
        float extent = max(3.95 * radiusPixels, 5.0);
        if (dot(sensor, sensor) >= extent * extent) continue;
        if (resolved < 1.0)
        {
            float variance = 0.26 + radiusPixels * radiusPixels;
            float energy = radiusPixels * radiusPixels / variance * exp(-0.5 * dot(sensor, sensor) / variance);
            sky += BlackHoleColorMap(0.98, disks[j].x) * energy * disks[j].z * (1.0 - resolved);
            if (resolved <= 0.0) continue;
        }

        float2 q = separation / hole.z;
        float r2 = dot(q, q);
        if (r2 >= 15.6025) continue;
        float r = sqrt(r2);
        float pixel = min(0.4, target.w / hole.z);
        float2 atlas = float2(512.0, 384.0);
        float2 origin = float2(float(uint(j) & 7u), float(uint(j) >> 3u)) * 64.0;
        float4 beam = ReadBeam((origin + clamp(q * 8.0 + 32.0, 0.5, 63.5)) / atlas);
        // Blend in projected size and radial distance. The threshold rises
        // with the fifth-largest disk, preventing a pop when ranks swap.
        if (radiusPixels > holeBlur.z && r < 1.85)
        {
            for (int slot = 0; slot < 4; ++slot)
            {
                if (int(holeFocus[slot]) != j) continue;
                float2 focus = float2(float(slot) * 128.0 + 64.0, 320.0) + q * 32.0;
                float blend = smoothstep(holeBlur.z, holeBlur.z + 8.0, radiusPixels)
                            * (1.0 - smoothstep(1.48, 1.85, r));
                beam = lerp(beam, ReadBeam(focus / atlas), blend);
            }
        }
        // Compress the brightest knots before the scene's exposure and bloom.
        // Optical depth is accumulated separately from radiance.
        float3 raw = max(beam.rgb, 0.0);
        float light = dot(raw, float3(0.2126, 0.7152, 0.0722));
        float contrast = 0.015 + 0.985 * smoothstep(0.38, 1.08 + 0.25 * pixel, r);
        // A subpixel disk needs its energy concentrated in a few samples.
        // As the crescent resolves, leave headroom for bloom and the film
        // shoulder so the hot arc keeps its colour and turbulent structure.
        float detail = smoothstep(1.2, 10.0, radiusPixels);
        float mapped = contrast * lerp(2.75, 1.10, detail) * light / (light + lerp(0.85, 1.05, detail));
        float3 plasma = raw * (mapped / max(light, 1e-6));
        sky = sky * exp(-beam.a * resolved) + plasma * resolved;
    }
    return sky;
}
#endif

#endif
#undef lensY
#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef frac
#undef atan2
#endif
