// Advect the material itself. Motion is a function of its original site and
// the simulation clocks, so a still, an export frame and a revisit agree.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
#endif

// Material is seeded once at unit radius and weight. Apply the current
// coverage here so the disk receives the same mass as the visible clouds.
void ResolveSite(inout CloudSite site, out float strand, out float incident)
{
    float band = floor(site.light.z);
    float weight = detailLight[int(band)] * tuning.x;
    float angle = frac(site.light.z) * 1024.0;
    strand = frac(angle) * 4096.0;
    site.light.z = floor(angle) * (kTwoPi / 1024.0);
    float size = floor(site.geometry.w / 8192.0);
    incident = site.geometry.w - 8192.0 * size;
    site.geometry.w = size * (tuning.y / 16.0);
    site.weights *= weight;
    site.light.xy *= weight;
}

struct CloudFlow
{
    float3 position;
    float3 direction;
    float visibility;
    float stretch;
    float heat;
    float temperature;
    float arrival;
    float2 incident;
};

float3 Drift(float3 field)
{
    // Each broad component varies only across its direction of travel.
    // Advect the finer eddies with that current so a fold stays with its gas.
    float t = gasStyle.w;
    float3 broad = sin(3.2 * field.yzx + 2.4 * field.zxy + t * float3(0.14, -0.12, 0.16));
    field += 0.036 * broad;
    float3 eddy = sin(10.3 * field.zxy - 6.4 * field.yzx + t * float3(-0.27, 0.32, 0.24) + 1.7);
    field += 0.011 * eddy;
    float3 fine = sin(25.6 * field.yzx + 19.5 * field.zxy + t * float3(0.73, 0.56, -0.68) + 3.1);
    return 42.0 * broad + 12.0 * eddy + 4.5 * fine;
}

float WindPressure(int i, float3 delta, out float3 wind, out float3 direction)
{
    uint key = uint(flowCenter[i].w);
    float3 radial, tangent;
    float speed, separation, arm;
    BinaryOrbit(key, radial, tangent, speed, separation, arm);
    float r = length(delta);
    float3 ray = delta / max(0.01, r);
    // Sample the pair's direction when the wind left it, allowing an
    // outward pressure front to trail the orbit on both sides.
    float delay = speed * max(0.0, r - 0.4 * separation) / 39.0;
    float3 past = radial * cos(delay) - tangent * sin(delay);
    float3 trail = tangent * cos(delay) + radial * sin(delay);
    float side = dot(ray, past);
    float front = smoothstep(0.54, 0.96, abs(side)) * (side > 0.0 ? 1.0 : 0.34 + arm);
    float strength = ParticleRandom(key + 0x85ebca6bu).y;
    float pulse = 0.5 + 0.5 * sin(0.19 * gasStyle.w - r * 0.007 + strength * kTwoPi);
    float pressure = smoothstep(0.26, 0.78, strength) * (0.28 + 0.72 * pulse);
    wind = ray * 27.0 - trail * (side * 12.0);
    direction = ray - trail * (side * delay);
    return pressure * front * (1.0 - smoothstep(105.0, 315.0, r));
}

float MaterialShare(int i, float3 rest, float3 ambient)
{
    float3 offset = rest - flowSource[i].xyz;
    float radius = flowSource[i].w > 0.0 ? 438.0 : 320.0;
    float r2 = dot(offset, offset) / (radius * radius);
    if (r2 >= 1.0) return 0.0;
    float share = flowGrid[i].w * (1.0 - smoothstep(0.28, 1.0, r2));
    if (flowSource[i].w < 0.0)
    {
        float3 wind, direction;
        share *= sqrt(WindPressure(i, ambient - flowSource[i].xyz, wind, direction));
    }
    return share;
}

void Accrete(int i, float3 delta, float seed, inout CloudFlow flow)
{
    float size = flowSource[i].w;
    float phase = flowCenter[i].w;
    float3 pole = flowPole[i].xyz;
    float distanceToDisk = length(delta);
    float influence = 1.0 - smoothstep(135.0, 445.0, distanceToDisk);
    float height = dot(delta, pole);
    float3 plane = delta - height * pole;
    // The disk's ray frame looks back toward the camera. Cross in this
    // order to preserve its prograde sense in the world frame.
    float3 across = cross(plane, pole);
    float t = gasStyle.w;
    float shear = influence * (0.46 + 0.28 * sin(phase + 0.24 * t + distanceToDisk * 0.011));
    float3 bent = (plane * cos(shear) + across * sin(shear)) * (1.0 - 0.12 * influence)
                + pole * height * (1.0 - 0.39 * influence);
    flow.position = flowCenter[i].xyz + bent;
    flow.direction = across;
    flow.stretch = 0.31 * influence;
    flow.temperature = flowPole[i].w;

    // Stripping occurs in episodes. A site's outcome is fixed at entry.
    // The unbound part bypasses the disk. A captured site is extinguished
    // before its next passage begins, never unwinding back up the stream.
    float clock = t * (0.078 + 0.018 * sin(phase)) + phase + seed;
    float age = frac(clock);
    float episode = 1.71 * floor(clock) + 2.63 * phase;
    float supply = 0.5 + 0.5 * sin(episode);
    float previous = 0.5 + 0.5 * sin(episode - 1.71);
    float choice = frac(seed * 73.11 + 0.23 * phase);
    if (choice <= 0.39 + 0.49 * previous) flow.visibility *= smoothstep(0.0, 0.11, age);
    if (choice > 0.39 + 0.49 * supply) return;
    flow.visibility *= 1.0 - smoothstep(0.84, 1.0, age);

    // A broad intake converges on a thin, curved ribbon. The inner end
    // turns faster and heats up as the vertical column collapses.
    float turn = phase + 0.11 * t + age * (0.36 + age * 3.72);
    float3 axis = flowAxis[i].xyz;
    float3 tangent = cross(axis, pole);
    flow.incident = float2(cos(turn), sin(turn));
    float3 radial = axis * flow.incident.x + tangent * flow.incident.y;
    float3 velocity = cross(radial, pole);
    float progress = smoothstep(0.03, 0.56, age);
    // Match the projected shadow's angular cap and local stereographic
    // magnification. Neither affects which sites arrive or when they heat up.
    float3 center = flowCenter[i].xyz;
    float range = length(center);
    float scale = 0.25 * camUp.w * size / (range * 0.022 * min(1.0, camRight.w));
    float critical = size * 0.5 * (1.0 + dot(center, camForward.xyz) / range) / sqrt(1.0 + scale * scale);
    float radius = lerp(304.0 + 0.18 * dot(plane, axis), 1.46 * critical, smoothstep(0.16, 0.94, age));
    float spread = 1.0 - 0.94 * progress;
    float3 ribbon = radial * radius + (pole * height + velocity * dot(plane, tangent)) * spread * 0.55;
    float capture = progress * (1.0 - smoothstep(298.0, 448.0, distanceToDisk));
    flow.position += (ribbon - bent) * capture;
    flow.direction = lerp(across, (velocity - radial * 0.46) * radius, capture);
    flow.stretch += 0.68 * capture;
    flow.heat = capture * (0.19 + 0.81 * age * age) * (0.72 + 0.28 * supply);
    flow.arrival = flow.visibility * capture * capture * smoothstep(0.70, 0.91, age);
}

void WindWake(int i, float3 delta, inout CloudFlow flow)
{
    float3 wind;
    float wake = WindPressure(i, delta, wind, flow.direction);
    flow.position = flowCenter[i].xyz + delta + wind * wake;
    flow.stretch = 0.68 * wake;
    flow.heat = 0.43 * wake;
    flow.temperature = 0.78;
}

CloudFlow TransportCloud(int index, float3 site, float seed)
{
    CloudFlow result;
    result.direction = float3(0.0, 0.0, 0.0);
    result.stretch = result.heat = result.temperature = result.visibility = 0.0;
    result.position = result.direction;
    result.incident = float2(0.0, 0.0);
    result.arrival = 0.0;
    int slot = index < flowInfo.w ? -1 : int(uint(index - flowInfo.w) / uint(flowInfo.z));
    if (slot >= 0) site += flowGrid[slot].xyz;
    float3 rest = (site - cloudCenter.xyz) * tuning.z;
    float3 ambient = rest + Drift(site + cloudOffset.xyz);
    float local = 1.0 - smoothstep(1040.0, 1310.0, length(ambient));
    if (slot < 0 && local <= 0.0) return result;

    // Split a site's original weight across overlapping windows. No double
    // brightness when entering the camera grid or meeting a second system.
    float share = slot < 0 ? 1.0 : MaterialShare(slot, rest, ambient);
    if (share <= 0.0) return result;
    float total = slot < 0 ? 0.0 : share;
    int limit = slot < 0 ? flowInfo.y : flowInfo.x;
    for (int j = 0; j < limit; ++j)
        if (j != slot) total += MaterialShare(j, rest, ambient);
    if (slot < 0)
    {
        result.position = ambient;
        result.visibility = local * saturate(1.0 - total);
        return result;
    }
    float3 delta = ambient - flowSource[slot].xyz;
    result.visibility = share / max(1.0, total);
    if (flowSource[slot].w > 0.0) Accrete(slot, delta, seed, result);
    else WindWake(slot, delta, result);
    // Only the faint local envelope and the disturbed material remain at
    // large distances. Unrelated stars never supply light to this flow.
    result.visibility *= lerp(0.29 + 0.71 * local, 1.0, result.stretch);
    return result;
}

// Reduce arriving particles to a total and a directional moment per disk.
// The temporary beam surface is free until the horizontal blur runs.
void DepositCloud(int index, CloudSite site, inout float4 position, inout float4 color)
{
    int slot = int(uint(index - flowInfo.w) / uint(flowInfo.z));
    float4 axis = flowAxis[slot];
    if (axis.w < 0.0) return;
    CloudFlow flow = TransportCloud(index, site.geometry.xyz, site.light.z / kTwoPi);
    float arrival = flow.arrival;
    if (arrival <= 0.0) return;
    float gas = dot(site.weights, float4(1.0, 1.0, 1.0, 1.0));
    float mass = (gas + site.light.y * 0.44) * arrival * quality.x;
    mass *= site.geometry.w * tuning.y / 40.0;
    color = float4(mass, mass * flow.incident, 0.0);
    position = float4((axis.w + 0.5) / 16.0 - 1.0, 0.0, 0.5, 1.0);
}

// Stretch along a shared contour while preserving projected area. Looking
// down the filament or entering its interior smoothly restores roundness.
void ShapeStrand(float code, float3 view, float strength, inout float3 right, inout float3 up)
{
    float3 axis = ReadDirection(code);
    axis -= view * dot(view, axis);
    float span = dot(axis, axis);
    float stretch = 1.0 + strength * span;
    float width = 1.0 / stretch;
    float3 shear = axis * (strength * (1.0 + width));
    right = right * width + shear * dot(axis, right);
    up = up * width + shear * dot(axis, up);
}

void ShapeWisp(CloudFlow flow, float3 view, inout float3 right, inout float3 up)
{
    if (flow.stretch <= 0.0) return;
    // Apply a continuous strain along the projected velocity. As that
    // direction points at the eye the anisotropy drops away without a flip.
    float3 axis = flow.direction - view * dot(view, flow.direction);
    float length2 = dot(axis, axis);
    float strain = flow.stretch * length2 / (length2 + 0.025 * dot(flow.direction, flow.direction) + 0.0001);
    axis *= 1.0 / sqrt(max(0.0001, length2));
    float width = 1.0 - 0.82 * strain;
    right = right * width + axis * ((1.0 - width) * dot(right, axis));
    up = up * width + axis * ((1.0 - width) * dot(up, axis));
}

void HeatCloud(CloudFlow flow, inout float3 body, inout float3 core, inout float3 knot,
               inout float dust, inout float radiance, inout float tone, inout float pocket)
{
    if (flow.heat <= 0.0) return;
    float energy = (radiance + 0.24 * dust) * flow.heat;
    float3 hot = lerp(float3(1.56, 0.49, 0.18), float3(0.27, 0.78, 1.52), flow.temperature);
    float3 plasma = lerp(hot, float3(1.0, 0.96, 0.91), flow.heat * 0.67) * (energy * 5.2);
    body += plasma;
    core += 1.35 * plasma;
    knot += 1.14 * plasma;
    dust *= 1.0 - 0.88 * flow.heat;
    radiance += dot(plasma, float3(0.2126, 0.7152, 0.0722));
    tone = lerp(tone, 1.0, flow.heat);
    pocket = max(pocket, flow.heat);
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef frac
#endif
