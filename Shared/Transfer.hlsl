// Positive phase winds the live control mask into the near rim. Negative leaves the far rim.
#ifdef GL_ES
#define float2 vec2
#define lerp mix
#endif
float2 Transfer(float2 p, float2 well, float phase, float seed, float handedness)
{
    float progress = abs(phase);
    float t = smoothstep(0.18 * seed, 0.82 + 0.18 * seed, progress);
    float2 v = p - well;
    float signZ = phase < 0.0 ? -1.0 : 1.0;
    // Tighten first, then turn around the throat. Keep the stream below
    // the navigation labels until it is narrow enough to pass between them.
    float a = signZ * handedness * (2.1 + 4.1 * seed) * t * t;
    float radius = 1.0 - t;
    float spread = (1.0 - smoothstep(0.34, 0.83, t)) * radius;
    float2 funnel = float2(v.x * spread, v.y * radius * radius);
    float width = 4.0 * t * radius;
    float2 curl = float2(12.0 * signZ + 0.09 * v.y * cos(a), 8.0 * sin(a));
    return well + funnel + width * curl;
}
#ifdef GL_ES
#undef float2
#undef lerp
#endif
