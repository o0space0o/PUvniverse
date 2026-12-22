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
#if !defined(SKY_COMPOSITE)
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

// Optically thin emissivity of a slim-to-moderate Keplerian accretion disk.
float BlackHolePlasma(float3 x, float3 U, float3 V, float3 N, float time, float phase, float4 disk)
{
    float a = dot(x, U);
    float b = dot(x, V);
    float h = dot(x, N);
    float rho2 = a * a + b * b;
    float rho = sqrt(rho2);
    float scaleHeight = (0.055 + 0.115 * rho) * disk.y;
    // A Keplerian disk ends at the innermost stable circular orbit (6M).
    if (rho < 1.1547 || rho > 2.75 || abs(h) > 2.8 * scaleHeight) return 0.0;

    float inner = smoothstep(1.1547, 1.32, rho);
    float edge = 1.90 + 0.82 * disk.w;
    float outer = exp(-(1.95 - 1.50 * disk.w) * max(rho - 1.1547, 0.0)) * (1.0 - smoothstep(edge - 0.53, edge, rho));
    if (inner * outer <= 0.0002) return 0.0;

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

    // A slimmer disk has a shorter vertical column through the same emissivity.
    return radial * vertical * density * 4.0;
}

// Each tile spans eight critical radii, with dark margins for the beam.
// Returns linear RGB radiance in rgb and optical depth in alpha.
float4 BlackHoleEmission(float2 uv)
{
    float column = uv.x * extras.w;
    int index = int(column);
    float2 p = (float2(frac(column), uv.y) - 0.5) * 8.0;
    float distanceToHole = length(p);
    if (distanceToHole > 3.1) return float4(0.0, 0.0, 0.0, 0.0);

    float4 disk = disks[index];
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
    float3 acceleration = BlackHoleAccel(x, h2);

    // Accumulate bolometric weight and its temperature moment. The thermal
    // spectrum is evaluated once per pixel from the light-weighted mean
    // observed temperature, which keeps the Doppler and radial colour shift
    // without paying for a Planck integral at every geodesic step.
    float radiance = 0.0;
    float temperatureMoment = 0.0;
    float depth = 0.0;

    for (int step = 0; step < 72; ++step)
    {
        float r2 = dot(x, x);
        float radius = sqrt(r2);
        float dl = min(1.9, 0.12 * radius + 0.16 * max(radius - 1.3, 0.0));

        float emissivity = BlackHolePlasma(x + v * (0.5 * dl), U, V, N, time, phase, disk);
        if (emissivity > 0.0)
        {
            float3 mid = x + v * (0.5 * dl);
            float3 inPlane = mid - N * dot(mid, N);
            float rhoM = max(length(inPlane), 1.1547);
            float omega = sqrt(0.19245 / (rhoM * rhoM * rhoM));
            // Physical photon momentum is opposite to the traced backward ray.
            float lambda = -dot(cross(mid, v), N);
            float gravity = sqrt(max(1.0 - 0.57735 / rhoM, 0.02));
            float shift = clamp(gravity / max(1.0 - omega * lambda, 0.15), 0.15, 2.8);
            float columnDensity = emissivity * dl;
            // The redshift scales the emitted temperature as well as the
            // bolometric intensity (I_obs = g^4 I_em), so the approaching side
            // is both brighter and hotter in colour.
            float emittedTemperature = innerTemperature * pow(1.1547 / rhoM, 0.75);
            float observedTemperature = clamp(emittedTemperature * shift, 800.0, 60000.0);
            float beaming = shift * shift * shift * shift;
            float weight = columnDensity * beaming;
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

    float meanTemperature = temperatureMoment / max(radiance, 1e-6);
    float3 color = BlackbodyLinear(meanTemperature) * radiance;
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
        float2 scale = hole.z / metric;
        float2 tile = q * 0.125 + 0.5;
        float4 beam = ReadBeam(float2((float(j) + tile.x) / 32.0, tile.y));
        // Compress the brightest knots before the scene's exposure and bloom.
        // Optical depth is accumulated separately from radiance.
        float3 raw = max(beam.rgb, 0.0);
        float light = dot(raw, float3(0.2126, 0.7152, 0.0722));
        float4 flow = disks[j];
        float contrast = 0.08 + 0.92 * smoothstep(0.18, 1.08 + 0.25 * pixel, r);
        float mapped = contrast * 2.75 * light / (light + 0.85);
        float3 plasma = raw * (mapped / max(light, 1e-6));
        sky = sky * exp(-beam.a * resolved) + plasma * resolved;

        if (r < 3.95)
        {
            // Shear the local luminous gas and grains into the flow. A bounded
            // radial delay keeps filaments coherent over long observation times.
            float3 pole = poles[j].xyz;
            float3 diskAxis = axes[j].xyz;
            float3 tangent = cross(pole, diskAxis);
            float3 plane = float3(q, -dot(q, pole.xy) * pole.z / (0.06 + pole.z * pole.z));
            float2 disk = float2(dot(plane, diskAxis), dot(plane, tangent));
            float radius = max(length(disk), 0.001);
            float stream = smoothstep(1.10, 1.85, r) * (1.0 - smoothstep(2.05, 3.95, radius))
                         * (1.0 - smoothstep(3.35, 3.94, r));
            float delay = log(max(radius, 1.0));
            float phase = axes[j].w - 0.24 * poles[j].w - (2.4 + 2.4 * flow.w) * delay;
            float2 spiral = float2(cos(phase), sin(phase));
            float2 flowDirection = float2(dot(disk, float2(spiral.x, -spiral.y)), dot(disk, spiral.yx)) / radius;
            float2 feed = (diskAxis.xy * flowDirection.x + tangent.xy * flowDirection.y) * (2.9 + radius);
            float2 feedUv = center + feed * scale;
            float2 edge = min(feedUv, 1.0 - feedUv) * target.xy;
            float2 sweep = float2(-feed.y, feed.x) * float2(target.z, lensY * target.w) * (0.7 / radius);
            float3 grains = LensFootprint(feedUv, sweep) * smoothstep(0.0, 4.0, min(edge.x, edge.y));
            float energy = dot(grains, float3(0.21, 0.72, 0.07));
            float density = 0.5 + 0.5 * sin(12.0 * delay + 2.0 * flowDirection.x + 0.42 * poles[j].w);
            float3 tint = lerp(float3(0.65, 0.23, 0.09), float3(0.15, 0.39, 0.72), smoothstep(0.45, 0.92, flow.x));
            float3 matter = (grains + tint * energy) / (0.6 + 4.0 * energy);
            sky += matter * (stream * (0.11 + 0.48 * density * density)) * resolved;
        }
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
