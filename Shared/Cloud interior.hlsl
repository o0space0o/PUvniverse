// Close gas has finite depth. Intersect the stereographic camera ray with a
// soft sphere and integrate its radial density (1 - r²) ahead of the eye.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#endif

// Use a second turbulent fold to erode the core. Its shoulder is softer
// than the illuminated skin and its opacity travels with the same gas.
float CloudCoreDust(float mask, float folds, float column)
{
    // The compressed side of a fold traps more dust. Leave the opposite
    // side porous so a bright rim can show through the same silhouette.
    float spine = smoothstep(0.02, 0.37, folds);
    return column * smoothstep(0.31, 0.83, mask + 0.44 * folds) * (0.82 + 0.52 * spine);
}

float CloudChord(float2 p, float4 sphere)
{
    float r2 = dot(p, p);
    float along = (2.0 * dot(p, sphere.xy) + (1.0 - r2) * sphere.z) / (1.0 + r2);
    float h = sqrt(max(0.0, sphere.w + along * along));
    float visible = clamp(along, -h, h);
    float chord = h + visible;
    // At the center of a site half of the full diameter remains in view.
    return 0.13 * chord * chord * (2.0 * h - visible);
}

// Clip to the projected circular silhouette. Inside a cloud or across the
// rear projection pole the ray integral itself determines the visible part.
bool CloudBounds(float3 view, float radius, float2 projection, float2 corner, out float2 p)
{
    float outside = dot(view, view) - radius * radius;
    float axis = view.z + sqrt(max(0.0, outside));
    float2 edge = 1.0 / projection;
    p = corner * edge;
    if (outside <= 0.0 || axis <= 0.0001) return true;
    float2 lower = max(-edge, (view.xy - radius) / axis);
    float2 upper = min(edge, (view.xy + radius) / axis);
    p = 0.5 * (upper + lower + corner * (upper - lower));
    return upper.x > lower.x && upper.y > lower.y;
}

// In the short transition to a textured wisp the projected axes replace
// the two core pigments. This avoids extra varyings for ordinary gas.
float NearCoverage(float2 local, float4 sphere, float4 axes, float coverage)
{
    float distance = sqrt(max(0.0, 1.0 - sphere.w));
    float2 center = sphere.xy / max(0.00001, distance + sphere.z);
    float2 p = center + axes.xy * local.x + axes.zw * local.y;
    float blend = smoothstep(1.6, 3.8, 0.52 * distance);
    float chord = CloudChord(p, sphere);
    return chord + blend * (coverage - chord);
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#endif
