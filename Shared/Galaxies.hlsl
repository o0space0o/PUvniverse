// Galaxies share the stellar draw and the distant field's world period.
// The two colours carried by each quad are old stars and young associations.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define frac fract
#define lerp mix
#define atan2 atan
#endif

#ifndef GALAXY_FRAGMENT
void SetGalaxyVertex(uint vertex, uint index, inout StarVaryings o)
{
    uint member = index & 3u;
    uint groupKey = ParticleKey(0x794a51d3u + (index >> 2u));
    // Isolated systems, pairs and richer groups share the same fixed slots.
    // Reject empty slots before evaluating any of the stellar populations.
    if (member > (groupKey >> 30u)) return;
    uint key = groupKey + member * 0x85ebca6bu;
    float3 traits = ParticleRandom(key + 0x7394a51du);
    // Associations range from tight companions to loose, deep groups.
    float3 center = ParticleRandom(groupKey);
    if (member != 0u)
    {
        float3 orbit = ParticleRandom(key + 0x52dce729u) - 0.5;
        center += orbit * (0.017 + 0.14 * traits.y * traits.y);
    }
    float3 offset = frac(center - distanceOffset.xyz / 131072.0 + 0.5) - 0.5;
    float3 edge = abs(offset);
    float fade = 1.0 - smoothstep(0.40, 0.50, max(edge.x, max(edge.y, edge.z)));
    float3 rel = offset * 131072.0;
    float range = length(rel);
    fade *= smoothstep(6000.0, 13000.0, range) * saturate(quality.y);
    if (fade <= 0.0) return;

    float3 ray = rel / range;
    float divisor = 1.0 + dot(ray, camForward.xyz);
    if (divisor < 0.05) return;
    float2 view = float2(dot(ray, camRight.xyz), dot(ray, camUp.xyz));
    float2 projected = view * float2(camUp.w / camRight.w, camUp.w) / divisor;
    float size = member == 0u ? 440.0 + 2910.0 * pow(traits.x, 5.0) : 120.0 + 580.0 * traits.x * traits.x;
    float radius = 0.5 * viewport.y * camUp.w * size / (range * divisor);
    float extent = sqrt(radius * radius + 1.44);
    if (abs(projected.x) > 1.0 + 2.0 * extent * viewport.z ||
        abs(projected.y) > 1.0 + 2.0 * extent * viewport.w) return;

    // Project the line of nodes into the local stereographic tangent plane.
    // Its angle follows the world through a camera turn or roll.
    float3 pole = ParticleRandom(key + 0x6a09e667u) - 0.5;
    pole /= max(length(pole), 0.00001);
    float3 major = cross(ray, pole);
    float2 axis = float2(dot(major, camRight.xyz), dot(major, camUp.xyz))
                - view * (dot(major, camForward.xyz) / divisor);
    axis /= max(length(axis), 0.00001);
    float3 style = ParticleRandom(key + 0x31a53f85u);
    // Inclined disks have a range of thicknesses. Lenticulars retain the
    // disk and central bulge, with little recent star formation.
    float family = style.x - (member == 0u ? 0.0 : 0.20);
    float arms = family < 0.23 ? 0.0 : family < 0.37 ? 1.0 :
                 family < 0.72 ? 2.0 : family < 0.91 ? 3.0 : 4.0;
    float activity = smoothstep(0.12, 0.94, traits.z);
    float disruption = frac(traits.y * 13.0);
    float inclination = dot(ray, pole);
    float thickness = arms == 0.0 ? 0.48 + 0.46 * traits.z :
                      arms == 1.0 ? 0.25 : 0.10 + 0.10 * disruption;
    float ratio = sqrt(lerp(thickness * thickness, 1.0, inclination * inclination));
    float minor = sqrt(radius * radius * ratio * ratio + 1.44);
    float2 corner = float2((vertex & 1u) != 0u ? 1.0 : -1.0, (vertex & 2u) != 0u ? 1.0 : -1.0);
    float2 sensor = axis * (corner.x * extent) + float2(-axis.y, axis.x) * (corner.y * minor);
    float2 sweep = ProjectShutter(view * range, dot(rel, camForward.xyz), range,
                                  viewport.y * camUp.w * 0.5, SensorScale());
    float variance = minor * minor * 0.48;
    float stretch = sqrt(1.0 + dot(sweep, sweep) / variance);
    sensor += 0.5 * sweep + sweep * (dot(sensor, sweep) / (variance * (stretch + 1.0)));
    o.position = float4(projected + sensor * viewport.zw * 2.0, 0.5, 1.0);
    o.local = corner;
    o.kind = 3.0;
    o.foreground = range;
    o.halfSize = minor;
    float energy = fade * radius * radius * ratio / (extent * minor * stretch);
    energy *= (0.23 + 0.92 * style.y * style.y) * (member == 0u ? 1.0 : 0.58);
    float3 old = lerp(float3(1.0, 0.32, 0.13), float3(1.0, 0.86, 0.67), traits.z);
    float3 young = lerp(float3(0.58, 0.72, 1.0), float3(0.15, 0.42, 1.0), activity);
    o.color = ObserveStar(old, 3550.0 + 1650.0 * traits.z, traits.y) * energy;
    o.shape = ObserveStar(young, 6800.0 + 5700.0 * activity, traits.z) * energy * (0.48 + 0.52 * activity);
    float winding = (inclination < 0.0 ? -1.0 : 1.0) * (1.35 + 2.25 * style.z);
    float phase = 61.0 * traits.y;
    o.spikes = float4(arms, winding, phase, ratio);
    // Reuse two flat stellar attributes. A bar joins the two arms at r=0.28.
    o.optics = float2(activity, disruption);
    if (arms == 2.0 && disruption < 0.58)
    {
        float angle = -0.5 * phase - winding * log(0.42);
        o.incidence = float2(cos(angle), sin(angle));
    }
}
#endif

#if defined(GALAXY_FRAGMENT) || !defined(GL_ES)
#ifdef GL_ES
uniform highp sampler3D Density;
uniform sampler2D SourceA, SourceB;
uniform vec4 viewport, distanceStyle;
#endif

float3 GalaxyCloud(float2 p, float seed)
{
    float3 uv = (frac(float3(p, seed) / 64.0) * 64.0 + 0.5) / 65.0;
#ifdef GL_ES
    return textureLod(Density, uv, 0.0).xyz - 0.5;
#else
    return DensitySample(uv).xyz - 0.5;
#endif
}

float3 GalaxyLight(float2 p, float3 old, float3 young, float4 style, float2 population, float2 bar,
                   float minor, float range, float2 uv)
{
    float r2 = dot(p, p);
    if (r2 >= 1.0) return float3(0.0, 0.0, 0.0);
    float r = sqrt(r2);
    float edge = 1.0 - smoothstep(0.69, 1.0, r);
    // Broaden unresolved nuclei to a sensor footprint before sampling.
    float width = 0.004 + 0.006 * population.y + 0.33 / (minor * minor);
    float nucleus = exp2(-r2 / width) * ((0.011 - 0.005 * population.x) / width);
    float disk = exp2(-(4.6 + 1.6 * population.y) * r);
    float3 light = old * (nucleus + 0.44 * disk);
    if (style.x > 0.0)
    {
        float detail = smoothstep(3.0, 14.0, minor) * smoothstep(0.20, 0.43, style.w);
        float arms = 0.0, lane = 0.0, knots = 0.0;
        if (style.x >= 2.0 && detail > 0.0)
        {
            // Logarithmic arms shear with radius. Low-frequency turbulence
            // bends the ridge, with embedded blue knots and a leading dust lane.
            float3 gas = GalaxyCloud(7.5 * p, style.z);
            // Attenuate each scale before its clumps project below a pixel.
            float3 fine = float3(0.0, 0.0, 0.0);
            if (minor > 14.0)
                fine = smoothstep(14.0, 38.0, minor) * GalaxyCloud(p * 29.0 + 1.6 * gas.xy, style.z + 7.0);
            float angle = atan2(p.y, p.x + 0.00001) + style.y * log(0.14 + r);
            float phase = style.x * angle + style.z + (1.0 + 3.2 * population.y) * detail * gas.x + 0.86 * fine.y;
            float crest = 0.5 + 0.5 * cos(phase);
            float resolved = detail * smoothstep(0.09, 0.30, r) * smoothstep(0.5, 1.6, minor * r / style.x);
            float clouds = smoothstep(-0.25, 0.28, gas.z + 0.67 * fine.x);
            float broken = lerp(1.0, 0.12 + 1.38 * clouds, 0.35 + 0.65 * population.y);
            arms = resolved * crest * crest * broken * (0.83 + 0.92 * gas.y);
            lane = resolved * smoothstep(0.40, 1.0, cos(phase + 1.14)) * (0.6 + clouds);
            knots = smoothstep(0.12, 0.44, fine.z + 0.75 * gas.y) * arms;
            float crossBar = dot(p, float2(-bar.y, bar.x));
            nucleus += 0.38 * detail * dot(bar, bar) * exp2(-17.0 * r2 - 234.0 * crossBar * crossBar);
        }
        float dark = 1.0 - smoothstep(0.16, 0.43, style.w);
        lane += dark * smoothstep(1.6, 5.0, minor) * exp2(-48.0 * (p.y + 0.075) * (p.y + 0.075));
        float3 stars = young * (0.16 + 0.93 * arms + 2.22 * knots) * exp2(-3.85 * r);
        float3 body = style.x == 1.0 ? old * (nucleus + 0.34 * disk) + 0.15 * stars :
                                      old * (nucleus + 0.20 * disk) + stars;
        light = body * exp2(-DustSpectrum(1.10 * lane * distanceStyle.w));
    }
#ifdef GL_ES
    float4 dust = textureLod(SourceA, uv, 0.0);
    float4 banks = textureLod(SourceB, uv, 0.0);
#else
    float4 dust = GasVolume.SampleLevel(LinearClamp, uv, 0);
    float4 banks = DustBanks.SampleLevel(LinearClamp, uv, 0);
#endif
    return light * edge * StarTransmission(dust, banks, range, distanceStyle.w);
}
#endif

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef frac
#undef lerp
#undef atan2
#endif
