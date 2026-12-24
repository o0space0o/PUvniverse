// Three strands of bent light around a particle-sampled shadow. Row coordinates are in DIPs.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
#define atan2 atan
#endif
// The menu icons keep their warm-to-ice illustration palette. The physical
// thermal map is reserved for the sky so the controls stay vivid and readable.
float3 PortalColorMap(float t, float temperature)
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

float3 PortalLight(float3 sky, float2 coord, float4 row, float time, float count)
{
    // The right deck shares one row. A negative stride selects Chillzone,
    // and Games offsets the hover index so its three portals keep full width.
    if (row.z < 0.0) { count = 6.0; row.z = -row.z; }
    else if (count == 5.0 && row.w >= 10.0) { count = 3.0; row.w -= 10.0; }
    if (row.z < 1.0 || abs(coord.y - row.y) > 22.0) return sky;
    float slot = floor((coord.x - row.x) / row.z);
    if (slot < 0.0 || slot >= count) return sky;
    float2 center = float2(row.x + (slot + 0.5) * row.z, row.y);
    float hot = floor(row.w) == slot + 1.0 ? 1.0 - 2.0 * frac(row.w) : 0.0;
    float id = slot + 4.0 * (count - 4.0);
    float2 local = (coord - center) / (1.0 + hot * 0.14);
    if (abs(local.x) > 24.0 || abs(local.y) > 18.5) return sky;
    float2 grain = floor(local * 1.22);
    float noise = BlackHoleHash(float3(grain, id));
    float2 p = (grain + 0.5) / 1.22;
    float th = 0.28 * sin(2.2 * id + 0.34 * time) - 0.15;
    float2 q = float2(cos(th)*p.x + sin(th)*p.y, -sin(th)*p.x + cos(th)*p.y);
    float r = length(q);
    float phase = atan2(q.y, q.x) - time * 1.4 + id - hot * 0.58;
    float warp = 6.6 * exp(-q.x*q.x / 62.0);
    float lane = q.y + warp * (q.y < -1.0 ? 1.0 : -0.75);
    float arc = exp(-abs(lane) * 0.82) * exp(-abs(q.x) * 0.065);
    float ring = exp(-abs(r - 6.65) * 1.45);
    float swirl = sin(phase * 3.0 + r * 2.8) * sin(phase * 7.0 - r);
    float fire = (arc * 1.65 + ring * 0.86 + 0.38 * exp(-abs(r - 8.0) * 0.31)) *
        (0.95 - q.x * 0.03 + 0.23 * swirl + 0.38 * noise + 0.21 * sin(phase));
    float3 disk = PortalColorMap(fire + hot * 0.14, 0.63 + 0.33 * cos(id * 1.8));
    float dotMask = 1.0 - smoothstep(0.29, 0.68, length(frac(local * 1.22) - 0.5));
    float edge = 1.0 - smoothstep(15.0, 21.0, r);
    float shadow = smoothstep(5.2, 6.65, r);
#ifdef PORTAL_REFRACTION
    // Lens only the sky. Never pull text, video or other controls into the disk.
    float2 radial = coord - center;
    float2 bent = coord - radial * (50.0 / max(dot(radial,radial), 6.0));
    float3 behind = textureLod(SourceA, vec2(0.0,1.0) + bent * interfaceFrame.x * target.zw * vec2(1.0,-1.0), 0.0).rgb;
    sky = lerp(sky, sqrt(max(behind,vec3(0.0))/(1.0+max(behind,vec3(0.0)))), edge * 0.58);
#elif !defined(GL_ES)
    float2 radial = coord - center;
    float2 bent = coord - radial * (50.0 / max(dot(radial,radial), 6.0));
    float3 behind = max(PortalSky.SampleLevel(LinearClamp, bent * surface.z / surface.xy, 0).rgb, 0.0);
    sky = lerp(sky, sqrt(behind / (1.0 + behind)), edge * 0.58 * hasPortalSky);
#endif
    float transmission = 0.09 + 0.91 * smoothstep(6.0, 17.0, r);
#ifdef GAME_OVERLAY
    Cover(edge * (1.0 - shadow * transmission));
#endif
    float3 stars = sky * transmission;
    return lerp(sky, (stars + disk * (0.25 + 0.58 * dotMask) + float3(0.31,0.64,1.0) *
        (0.34 + hot * 0.49) * ring) * shadow, edge);
}
#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef frac
#undef atan2
#endif
