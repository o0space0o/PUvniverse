// Optical response shared by the Windows camera and the WebGL final pass.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define lerp mix
#define FilmRead(tex, p) textureLod(tex, p, 0.0).rgb
#else
#define FilmRead(tex, p) tex.SampleLevel(LinearClamp, p, 0).rgb
#endif

float FilmLuma(float3 color)
{
    return dot(color, float3(0.2126, 0.7152, 0.0722));
}

float3 FilmTone(float3 hdr)
{
    // Ease chroma toward white before clipping any individual channel.
    float3 color = FilmCurve(hdr);
    float y = FilmLuma(color);
    float shoulder = smoothstep(0.64, 1.0, y);
    return lerp(color, float3(y, y, y), 0.54 * shoulder);
}

// Bring out-of-gamut highlights and shadows to the RGB boundary along
// their original chroma direction, keeping display luminance fixed.
float3 FilmGamut(float3 color)
{
    float y = saturate(FilmLuma(color));
    float high = max(color.r, max(color.g, color.b));
    float low = min(color.r, min(color.g, color.b));
    float outside = max(0.0, max((high - 1.0) * y, -low * (1.0 - y)));
    float span = y * (1.0 - y);
    return lerp(float3(y, y, y), color, span / max(span + outside, 0.000001));
}

#ifdef GL_ES
float3 ToneMap(float3 hdr) { return FilmGamut(FilmTone(hdr)); }
#endif

#ifndef GAME_OVERLAY
// Independent halves of one integer hash supply two centered variates.
// Integer pixel and frame addresses stay stable across graphics APIs.
float2 FilmNoise(float2 cell, uint seed)
{
    uint h = uint(cell.x) * 0x9e3779b9u ^ uint(cell.y) * 0x85ebca6bu ^ seed;
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    h ^= h >> 16;
    return (float2(float(h & 65535u), float(h >> 16)) - 32767.5) / 65536.0;
}

float3 FilmGrain(float3 srgb, float2 pixel)
{
    float y = FilmLuma(srgb);
    if (grade.x > 0.0)
    {
        uint frame = uint(floor(extras.x * 24.0)) * 0x27d4eb2du;
        float2 detail = FilmNoise(pixel, frame ^ 0x62a9d9edu);
        // Jitter the grain boundaries, then turn the finer octave so the
        // two scales never trace the same regular grid across a gradient.
        float2 p = (pixel + 1.0 + detail * 0.7) * min(1.0, 480.0 * target.w);
        float coarse = FilmNoise(floor(p), frame ^ 0x5bc11bd3u).x;
        float2 fineCell = float2(p.x + p.y, p.x - p.y) * 1.32 + 4096.0;
        float fine = FilmNoise(floor(fineCell), frame ^ 0x73bc4d91u).x;
        float grain = 0.42 * coarse + 0.34 * fine + 0.48 * detail.x;
        float3 chroma = float3(0.10, -0.02, -0.096) * detail.y;
        srgb += (grain + chroma) * (grade.x * 0.019 * 4.0 * y * (1.0 - y));
    }
    // Stationary triangular dither has a one-code peak and zero mean.
    float2 dither = FilmNoise(pixel, 0x1bc94a23u);
    return saturate(srgb + (dither.x + dither.y) / 255.0);
}

float3 FilmHalation(float2 uv)
{
    // Four bilinear taps surround the central quarter-resolution sample.
    // The film base scatters red light farther than green or blue.
    float2 d = 3.5 * target.zw;
    float2 e = float2(d.x, -d.y);
    float3 core = FilmRead(Halation, uv);
    float3 ring = 0.25 * (FilmRead(Halation, uv + d) + FilmRead(Halation, uv - d)
                       + FilmRead(Halation, uv + e) + FilmRead(Halation, uv - e));
    float inner = smoothstep(0.015, 0.24, FilmLuma(core));
    float outer = smoothstep(0.006, 0.12, FilmLuma(ring));
    return core * float3(0.22, 0.095, 0.042) * inner
         + ring * float3(0.115, 0.021, 0.004) * outer;
}

float3 FilmFinish(float2 uv, float2 pixel)
{
    // Cubic lateral displacement in image height, normalized to the
    // corner radius. Per-channel offsets are 0.96 px at 1080p, 1.36 at 4K.
    float2 field = (uv - 0.5) * target.xy;
    float diagonal2 = dot(target.xy, target.xy);
    float radius2 = saturate(4.0 * dot(field, field) / diagonal2);
    float2 fringe = (uv - 0.5) * (1.92 * radius2 * sqrt(target.y / (1080.0 * diagonal2)));
    float3 center = FilmRead(SourceA, uv);
    float3 hdr = float3(FilmRead(SourceA, uv - fringe).r, center.g, FilmRead(SourceA, uv + fringe).b);
    if (postParams.z > 0.0)
    {
        float2 dx = float2(target.z, 0.0), dy = float2(0.0, target.w);
        float3 neighbors = FilmRead(SourceA, uv + dx) + FilmRead(SourceA, uv - dx)
                         + FilmRead(SourceA, uv + dy) + FilmRead(SourceA, uv - dy);
        // Measure contrast before dispersion. Apply one bounded luminance
        // gain to all channels so weak noise and colour edges stay quiet.
        float y = FilmLuma(center);
        float detail = y - 0.25 * FilmLuma(neighbors);
        float gain = detail * smoothstep(0.0007, 0.006, abs(detail)) / max(y, 0.002);
        hdr *= 1.0 + clamp(postParams.z * gain, -0.16, 0.42);
    }
    hdr += FilmRead(SourceB, uv) * postParams.y;
    if (grade.y > 0.0) hdr += FilmHalation(uv) * grade.y;

    // cos^4(theta) = 1/(1 + tan^2(theta))^2. Normalize the edge loss
    // to the vignette dial and attenuate the light before the film curve.
    float fieldFactor = 1.0 + 0.25 * radius2;
    float loss = (1.0 - 1.0 / (fieldFactor * fieldFactor)) / 0.36;
    hdr *= exp2(postParams.x) * (1.0 - postParams.w * loss);
    float3 color = FilmTone(hdr / 0.6);
    float luma = saturate(FilmLuma(color));
    color = lerp(float3(luma, luma, luma), color, 1.085);
    float cool = smoothstep(0.0, 0.055, luma) * (1.0 - smoothstep(0.0, 0.42, luma));
    color += float3(-0.006, 0.002, 0.016) * cool;
    color *= lerp(float3(1.0, 0.992, 0.976), float3(1.0, 1.0, 1.0), smoothstep(0.30, 0.90, luma));
    return FilmGrain(LinearToSrgb(FilmGamut(color)), floor(pixel));
}
#endif

#undef FilmRead
#ifdef GL_ES
#undef float2
#undef float3
#undef lerp
#endif
