// Schwarzschild null geodesics in units of the critical impact parameter:
// M = 1 / (3 sqrt 3), horizon = 2M, photon sphere = 3M, ISCO = 6M.
// BlackHoleEmission integrates optically thin synchrotron-like plasma backwards
// along each ray. Emissivity is weighted by the circular-orbit Doppler and
// gravitational shift g = sqrt(1 - 3M/r) / (1 - Omega * lambda); the caller
// blurs the result with the telescope beam before BlackHoleColorMap grades it.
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
#endif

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

// A continuous false-colour scale from amber to white-hot and ice blue.
// The faint outer flow is cooler than knots near the bright inner rim.
float3 BlackHoleColorMap(float t, float temperature)
{
    float3 color = float3(0.10, 0.002, 0.001) * smoothstep(0.0, 0.20, t);
    color = lerp(color, float3(0.38, 0.019, 0.003), smoothstep(0.14, 0.45, t));
    color = lerp(color, float3(0.83, 0.115, 0.012), smoothstep(0.35, 0.72, t));
    color = lerp(color, float3(1.60, 0.47, 0.035), smoothstep(0.62, 1.02, t));
    color = lerp(color, float3(2.75, 1.80, 0.80), smoothstep(0.92, 1.38, t));
    float heat = temperature + 0.14 * (t - 0.9);
    float3 gold = float3(color.r, color.g + 0.29 * color.r, color.b + 0.52 * color.g);
    float3 blue = float3(0.22 * color.r + 0.94 * color.b, 0.41 * color.r + 0.70 * color.g, color.r);
    return lerp(lerp(color, gold, smoothstep(0.19, 0.58, heat)), blue, smoothstep(0.55, 0.95, heat));
}

#ifndef PORTAL_ONLY
#if !defined(SKY_COMPOSITE)
float BlackHoleKnot(float phi, float rho, float radius, float center, float width, float rhoWidth)
{
    float dphi = 1.0 - cos(phi - center);
    float drho = (rho - radius) / rhoWidth;
    return exp(-dphi * width) * exp(-drho * drho);
}

// Optically thin emissivity of a geometrically thick, Keplerian torus.
float BlackHolePlasma(float3 x, float3 U, float3 V, float3 N, float time, float phase, float4 disk)
{
    float a = dot(x, U);
    float b = dot(x, V);
    float h = dot(x, N);
    float rho2 = a * a + b * b;
    float rho = sqrt(rho2);
    float scaleHeight = (0.09 + 0.17 * rho) * disk.y;
    if (rho < 0.72 || rho > 2.75 || abs(h) > 2.8 * scaleHeight) return 0.0;

    float inner = smoothstep(0.86, 1.10, rho);
    float edge = 1.90 + 0.82 * disk.w;
    float outer = exp(-(1.95 - 1.50 * disk.w) * max(rho - 1.18, 0.0)) * (1.0 - smoothstep(edge - 0.53, edge, rho));
    if (inner * outer <= 0.0002) return 0.0;

    float vertical = exp(-0.5 * h * h / (scaleHeight * scaleHeight));
    float radial = pow(1.22 / max(rho, 0.95), 2.4) * inner * outer;

    // Keplerian shear: plasma closer to the horizon circles faster.
    float omega = sqrt(0.19245 / max(rho * rho2, 0.001));
    float phi = atan2(b, a + 0.00001);
    // Bound the shear so the flow still resolves after a long flight.
    float material = phi - 0.44 * time - phase - (omega - 0.25) * 7.0 * sin(0.19 * time + phase);
    float lr = log(max(rho, 0.5));
    float2 ring = float2(cos(material), sin(material));
    float warp = BlackHoleFbm(float3(ring * 1.45 + 2.3, lr * 2.1 + h * 1.1 + 0.6));

    // Slowly sheared spiral streamers produce the patchy ring brightness.
    float stream = material + 1.55 * lr + (warp - 0.5) * 1.5;
    float2 sw = float2(cos(stream), sin(stream));
    float streak = BlackHoleFbm(float3(sw * 2.15 + 9.4, lr * 3.3 - h * 1.4 + warp * 1.1));
    float clump = smoothstep(0.22, 0.78, 0.58 * warp + 0.42 * streak);
    float ridge = smoothstep(0.28, 0.72, streak);
    float density = 0.24 + 0.80 * clump * (0.55 + 0.45 * ridge);

    // Hot spots orbit in the flow, like the knots of Sgr A* and the M87* crescent.
    float angleA = phase + 1.8 * time * sqrt(0.19245 / (1.30 * 1.30 * 1.30));
    float angleB = phase + 2.60 + 1.8 * time * sqrt(0.19245 / (1.58 * 1.58 * 1.58));
    float angleC = phase + 4.64 + 1.8 * time * sqrt(0.19245 / (1.40 * 1.40 * 1.40));
    float spots = 1.65 * BlackHoleKnot(phi, rho, 1.30, angleA, 5.5, 0.25)
                + 0.70 * BlackHoleKnot(phi, rho, 1.58, angleB, 4.2, 0.32)
                + 0.42 * BlackHoleKnot(phi, rho, 1.40, angleC, 3.6, 0.26);
    density += spots * (0.55 + 0.6 * warp) * (0.40 + 0.52 * disk.z);

    return radial * vertical * density * 2.8;
}

// Each tile spans eight critical radii, with dark margins for the beam.
float2 BlackHoleEmission(float2 uv)
{
    float column = uv.x * extras.w;
    int index = int(column);
    float2 p = (float2(frac(column), uv.y) - 0.5) * 8.0;
    float distanceToHole = length(p);
    if (distanceToHole > 3.1) return float2(0.0, 0.0);

    float4 disk = disks[index];
    float3 U = axes[index].xyz;
    float3 N = poles[index].xyz;
    float3 V = cross(N, U);
    float time = poles[index].w;
    float phase = axes[index].w;

    // Backward ray starting at the observer, 16 critical radii from the hole.
    const float D = 16.0;
    float3 x = float3(0.0, 0.0, D);
    float3 v = normalize(float3(p.x, p.y, -D));
    float3 hv = cross(x, v);
    float h2 = dot(hv, hv);
    float3 acceleration = BlackHoleAccel(x, h2);

    float intensity = 0.0;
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
            float rhoM = max(length(inPlane), 0.45);
            float omega = sqrt(0.19245 / (rhoM * rhoM * rhoM));
            // Physical photon momentum is opposite to the traced backward ray.
            float lambda = -dot(cross(mid, v), N);
            float gravity = sqrt(max(1.0 - 0.57735 / rhoM, 0.02));
            float shift = clamp(gravity / max(1.0 - omega * lambda, 0.15), 0.15, 2.8);
            float columnDensity = emissivity * dl;
            intensity += columnDensity * shift * shift * shift;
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

    return float2(intensity, depth) * (disk.z / sqrt(disk.y)) * (1.0 - smoothstep(2.75, 3.1, distanceToHole));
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

// Coordinates are y-up in the lens, even on the D3D texture. Only the compact
// plasma field is blurred. The background keeps its full-resolution starlight.
float3 LensSky(float2 uv)
{
    float3 scene = SampleEnvironment(uv);
    float2 metric = float2(target.x * target.w, lensY);
    // The survey is nearest first. Composite the nearest lens last.
    for (int i = int(extras.w) - 1; i >= 0; --i)
    {
        float4 hole = shadows[i];
        float2 center = (hole.xy - 0.5) * float2(1.0, lensY) + 0.5;
        float2 separation = (uv - center) * metric;
        float2 q = separation / hole.z;
        float r2 = dot(q, q);
        float radiusPixels = hole.z * target.y;
        if (r2 >= 27.04 && dot(separation, separation) > 4.0 * target.w * target.w) continue;

        // A distant disk covers only a fraction of a detector pixel. Integrate
        // its light over the sensor footprint so a shifting subpixel shadow
        // cannot blink or briefly cover a full star.
        float3 unresolved = scene;
        if (radiusPixels < 1.2)
        {
            float variance = 0.26 + radiusPixels * radiusPixels;
            float2 sensor = separation * target.y;
            float energy = radiusPixels * radiusPixels / variance * exp(-0.5 * dot(sensor, sensor) / variance);
            unresolved += BlackHoleColorMap(0.98, disks[i].x) * energy * disks[i].z;
            if (radiusPixels <= 0.45 || r2 >= 27.04)
            {
                scene = unresolved;
                continue;
            }
        }

        // Taper the deflection, not two copies of the stars. A single image
        // folds into the secondary arc inside the local Einstein radius.
        float r = sqrt(r2);
        float2 scale = hole.z / metric;
        float bend = (1.0 - smoothstep(2.85, 5.2, r)) * 5.29 / max(r2, 0.7);
        float2 source = uv - q * scale * bend;
        float2 border = min(source, 1.0 - source) * target.xy;
        float inFrame = smoothstep(0.0, 3.0, min(border.x, border.y));
        float pixel = min(0.4, target.w / hole.z);
        float open = smoothstep(1.0 - 0.45 * pixel, 1.17 + 0.55 * pixel, r);
        float2 radial = q / max(r, 0.01);
        float2 footprint = radial * float2(target.z, lensY * target.w) * (0.32 * bend);
        float3 sky = lerp(scene, LensFootprint(source, footprint), inFrame) * open;

        if (r < 3.95)
        {
            float2 tile = q * 0.125 + 0.5;
            float2 beam = ReadBeam(float2((float(i) + tile.x) / 32.0, tile.y));
            // Compress the brightest knots before the scene's exposure and
            // bloom. Optical depth is accumulated separately from radiance.
            float light = max(beam.x, 0.0);
            float4 flow = disks[i];
            // A thick, nearly edge-on flow can wash the unresolved shadow
            // out completely after filtering. Keep a little foreground glow.
            float contrast = 0.08 + 0.92 * smoothstep(0.18, 1.08 + 0.25 * pixel, r);
            float3 plasma = BlackHoleColorMap(contrast * 1.54 * light / (light + 0.85), flow.x);
            sky = sky * exp(-beam.y) + plasma;

            // Shear the local luminous gas and grains into the flow. A bounded
            // radial delay keeps filaments coherent over long observation times.
            float3 pole = poles[i].xyz;
            float3 axis = axes[i].xyz;
            float3 tangent = cross(pole, axis);
            float3 plane = float3(q, -dot(q, pole.xy) * pole.z / (0.06 + pole.z * pole.z));
            float2 disk = float2(dot(plane, axis), dot(plane, tangent));
            float radius = max(length(disk), 0.001);
            float stream = smoothstep(1.10, 1.85, r) * (1.0 - smoothstep(2.05, 3.95, radius))
                         * (1.0 - smoothstep(3.35, 3.94, r));
            float delay = log(max(radius, 1.0));
            float phase = axes[i].w - 0.24 * poles[i].w - (2.4 + 2.4 * flow.w) * delay;
            float2 spiral = float2(cos(phase), sin(phase));
            float2 direction = float2(dot(disk, float2(spiral.x, -spiral.y)), dot(disk, spiral.yx)) / radius;
            float2 feed = (axis.xy * direction.x + tangent.xy * direction.y) * (2.9 + radius);
            float2 feedUv = center + feed * scale;
            float2 edge = min(feedUv, 1.0 - feedUv) * target.xy;
            float2 sweep = float2(-feed.y, feed.x) * float2(target.z, lensY * target.w) * (0.7 / radius);
            float3 grains = LensFootprint(feedUv, sweep) * smoothstep(0.0, 4.0, min(edge.x, edge.y));
            float energy = dot(grains, float3(0.21, 0.72, 0.07));
            float density = 0.5 + 0.5 * sin(12.0 * delay + 2.0 * direction.x + 0.42 * poles[i].w);
            float3 tint = lerp(float3(0.65, 0.23, 0.09), float3(0.15, 0.39, 0.72), smoothstep(0.45, 0.92, flow.x));
            float3 matter = (grains + tint * energy) / (0.6 + 4.0 * energy);
            sky += matter * (stream * (0.11 + 0.48 * density * density));
        }
        scene = lerp(unresolved, sky, smoothstep(0.45, 1.2, radiusPixels));
    }
    return scene;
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
