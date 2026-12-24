// Both renderers sample the live, fully composed observatory, including its particle interface.
#ifdef GL_ES
precision highp float;
precision highp int;
precision highp sampler2D;
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
uniform vec4 opening;
uniform float chargeTime;
uniform sampler2D SourceA;
vec3 FrameColor(vec2 uv) { return textureLod(SourceA, vec2(uv.x, 1.0 - uv.y), 0.0).rgb; }
#else
cbuffer ExpansionFrame : register(b3)
{
    float4 opening; // dimensions, progress, spacing in pixels (negative for reduced motion)
    float chargeTime;
};
Texture2D<float4> PageFrame : register(t0);
SamplerState LinearClamp : register(s0);
float3 FrameColor(float2 uv) { return PageFrame.SampleLevel(LinearClamp, uv, 0).rgb; }
#endif

float Hash(float2 p)
{
    float3 q = frac(p.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return frac((q.x + q.y) * q.z);
}

float Noise(float2 p)
{
    float2 i = floor(p);
    float2 f = frac(p);
    f *= f * (3.0 - 2.0 * f);
    return lerp(lerp(Hash(i), Hash(i + float2(1.0, 0.0)), f.x),
                lerp(Hash(i + float2(0.0, 1.0)), Hash(i + 1.0), f.x), f.y);
}

// Estimate the energy actually available at ignition from the live scene.
// This runs on the three fullscreen vertices, once per vertex, not per pixel.
float3 SourceLight()
{
    float3 energy = float3(0.0, 0.0, 0.0);
    for (int y = 0; y < 8; ++y)
        for (int x = 0; x < 8; ++x)
        {
            float2 cell = float2(float(x), float(y));
            float2 uv = (cell + float2(Hash(cell + 3.1), Hash(cell + 8.3))) / 8.0;
            float3 light = FrameColor(uv);
            energy += light * light;
        }
    return sqrt(energy / 64.0);
}

float Release(float t) { return max(0.0, t - 0.097); }

float Front(float age, float reach)
{
    return reach * (0.78 * (1.0 - exp(-12.0 * age)) + 0.74 * age);
}

// Adjacent grains travel in the same folds of the pressure front.
float FrontFold(float2 ray)
{
    return 0.87 + 0.16 * Noise(ray * 3.3 + 9.2) + 0.09 * Noise(ray * 10.1 + 4.7);
}

// Times are fractions of the 14-second opening.
#define APPROACH_START 0.53125
#define FIELD_TIME 0.78125
#define LANDING_TIME 1.0

float Scatter(float t, float distanceScale, float depth)
{
    float x = Front(Release(t), distanceScale);
    float advance = min(x, 0.50) + 0.36 * (1.0 - exp(-max(0.0, x - 0.50) / 0.36));
    advance = lerp(advance, 1.0, smoothstep(0.39, 0.875, min(t, APPROACH_START)));
    return advance / (1.0 + depth * (1.0 - advance));
}

// Forward and inverse projections of the same moving field. The perimeter
// stays filled, and the remaining outward velocity reaches zero at landing.
float Strain(float t) { return 0.105 * (1.0 - smoothstep(APPROACH_START, LANDING_TIME, t)); }
float Radius(float2 p) { return max(abs(p.x), abs(p.y)); }

float2 ProjectField(float2 p, float strain)
{
    return p / (1.0 + strain * (1.0 - Radius(p)));
}

float2 FieldSource(float2 p, float strain)
{
    return 0.5 + 0.5 * p * ((1.0 + strain) / (1.0 + strain * Radius(p)));
}

float3 ShockLight(float2 pos, float2 aspect, float t, float3 charge)
{
    float distanceFromCore = length(pos);
    float reach = 0.56 * length(aspect);
    // The light blooms through the lens at ignition. Its exposure falls after
    // the whiteout; neither the camera nor any grain follows this optical radius.
    float ignition = smoothstep(0.012, 0.10, t);
    float rise = smoothstep(0.105, 0.219, t);
    float cooling = exp(-22.0 * max(0.0, t - 0.242));
    // Start with a round, pixel-sized light before any grain can leave the center.
    float pixel = 1.0 / min(opening.x, opening.y);
    float radiusOfLight = pixel * (1.3 + 1.2 * ignition) + 1.15 * reach * rise * rise * rise * cooling;
    // A separate clock keeps the confined grains alive while both renderers
    // finish loading. They collapse into the same source before ejection.
    float confinement = smoothstep(0.018, 0.077, t) * (1.0 - smoothstep(0.082, 0.097, t));
    float phase = chargeTime * 3.7;
    radiusOfLight *= 1.0 + 0.14 * confinement * sin(phase);
    float spot = distanceFromCore / radiusOfLight;
    float residual = 1.0 - smoothstep(0.44, 0.70, t);
    float core = ignition * residual * (6.0 + 26.0 * rise) * exp(-spot * spot);
    float width = pixel + radiusOfLight * 1.8 + 0.012 * smoothstep(0.097, 0.17, t);
    float3 halo = exp(-distanceFromCore / (width * float3(1.10, 0.84, 1.32)));
    float3 light = charge * (core + halo * ignition * residual * (1.4 + 3.8 * rise));
    if (chargeTime > 0.0 && confinement > 0.0 && distanceFromCore < pixel * 22.0)
    {
        float2 sensor = pos / pixel;
        for (int i = 0; i < 12; ++i)
        {
            float seed = float(i);
            float a = phase * (0.44 + 0.07 * seed) + seed * 2.4;
            float b = seed * 1.7 + 0.27 * phase;
            float2 orbit = float2(cos(b), sin(b)) * cos(a) + float2(-sin(b), cos(b)) * (0.42 * sin(a));
            float2 delta = sensor - orbit * confinement * (9.0 + 5.0 * sin(seed + phase * 0.67));
            light += (charge + float3(0.09, 0.16, 0.28)) * (confinement * 2.1 * exp(-dot(delta, delta) * 1.55));
        }
    }
    float streak = smoothstep(0.21, 0.302, t) * exp(-9.0 * max(0.0, t - 0.313)) * residual;
    light += charge * (14.0 * streak) * exp(-abs(pos.x) / (0.25 + 0.95 * streak)
        - abs(pos.y) / (0.0014 + 0.024 * streak * streak));

    return light;
}

float4 OpeningLayer(float2 uv, float3 charge)
{
    float t = opening.z;
    float3 light = float3(0.0, 0.0, 0.0);
    if (t >= FIELD_TIME)
        light = FrameColor(FieldSource(2.0 * uv - 1.0, Strain(t)));
    else if (t > 0.0 && t < 0.70)
    {
        float2 aspect = opening.xy / min(opening.x, opening.y);
        light = ShockLight((uv - 0.5) * aspect, aspect, t, charge);
    }
    return float4(light, 1.0);
}

float4 Eject(uint id, uint vertex, out float3 grainSample)
{
    float t = opening.z;
    uint columns = uint(ceil(opening.x / opening.w));
    float2 cell = float2(float(id % columns), float(id / columns));
    float2 first = cell * opening.w;
    float2 extent = min(opening.xy - first, float2(opening.w, opening.w));
    float2 sampleAt = float2(Hash(cell + 19.7), Hash(cell + 5.1));
    float2 home = (first + floor(extent * sampleAt) + 0.5) / opening.xy;
    float2 other = (first + extent - floor(extent * sampleAt) - 0.5) / opening.xy;
    float3 weights = float3(0.2126, 0.7152, 0.0722);
    float2 source = dot(FrameColor(other), weights) > dot(FrameColor(home), weights) ? other : home;

    float shortSide = min(opening.x, opening.y);
    float2 aspect = opening.xy / shortSide;
    float2 target = (home - 0.5) * aspect;
    float distanceToHome = length(target);
    float speedSeed = Hash(cell + 11.4);
    float speed = lerp(0.055, 1.04, speedSeed * speedSeed);
    float depth = 1.85 * Hash(cell + 27.1);
    float radius = max(0.018, distanceToHome);
    float distanceScale = 0.56 * length(aspect) * speed * FrontFold(target / radius) / radius;
    float head = Scatter(t, distanceScale, depth);
    float earlier = Scatter(max(0.0, t - 0.0040), distanceScale, depth);
    float radiusPx = max(0.0001, distanceToHome * shortSide);
    float streak = clamp((head - earlier) * radiusPx, 1.35, max(1.35, 0.031 * shortSide));

    bool approaching = t >= APPROACH_START;
    float2 corner = float2(float(vertex & 1u), float(vertex >> 1u));
    float tail = approaching ? 0.5 - dot(corner - 0.5, target) / max(0.000001, abs(target.x) + abs(target.y)) : float(vertex);
    float along = lerp(head, max(0.0, head - streak / radiusPx), tail);
    float2 position = (2.0 * home - 1.0) * along;
    float coast = smoothstep(0.24, 0.41, t) * (1.0 - smoothstep(0.58, 0.82, t));
    float emission = smoothstep(0.097, 0.133, t) * (0.022 + 2.7 * smoothstep(0.0, 0.31, head * distanceToHome));
    float gain = emission * (1.0 - 0.50 * coast) * lerp(1.65, 0.16, tail) / (1.0 + 0.40 * streak);
    if (approaching)
    {
        // Open the streak into its share of the live image. Neighboring
        // footprints meet edge to edge before the final projection settles.
        float join = smoothstep(APPROACH_START, FIELD_TIME, t);
        join *= 2.0 - join;
        float2 edge = (first + corner * extent) / opening.xy;
        float2 direction = target / max(distanceToHome, 0.000001);
        float2 across = corner - 0.5 - direction * dot(corner - 0.5, direction);
        float lineWidth = (abs(direction.x) + abs(direction.y)) * Radius(direction);
        position += 2.0 * across * lineWidth / opening.xy;
        position = lerp(position, ProjectField(2.0 * edge - 1.0, Strain(t)), join);
        source = lerp(source, edge, join);
        gain = lerp(gain, 1.0, join);
    }
    grainSample = float3(source, gain);
    return float4(position * float2(1.0, -1.0), 0.0, 1.0);
}

float4 GrainInk(float3 grainSample)
{
    return float4(FrameColor(grainSample.xy) * grainSample.z, 1.0);
}

// Reduced motion exposes the same stationary particles, brightest first.
float4 QuietOpening(float2 uv)
{
    float3 sky = FrameColor(uv);
    float peak = max(sky.r, max(sky.g, sky.b));
    float t = opening.z;
    return float4(sky * (t + t * (1.0 - t) * peak), 1.0);
}

#ifdef GL_ES
#ifdef EXPANSION_TRAILS
out vec3 grainSample;
void main()
{
    gl_Position = Eject(uint(gl_InstanceID), uint(gl_VertexID), grainSample);
}
#elif defined(EXPANSION_INK)
in vec3 grainSample;
out vec4 color;
void main() { color = GrainInk(grainSample); }
#elif defined(EXPANSION_FIELD)
out vec2 uv;
flat out vec3 charge;
uniform float initialLight;
void main()
{
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
    charge = opening.z > 0.0 && opening.z < 0.70 ? SourceLight() : vec3(0.0);
    // While WebGL is linking the environment there is no exposure sample.
    // Blend from the orbiting grains' own light into the measured scene.
    charge = mix(charge, vec3(0.09, 0.16, 0.28), initialLight);
}
#else
in vec2 uv;
flat in vec3 charge;
uniform bool quietOpening;
out vec4 color;
void main()
{
    color = quietOpening ? QuietOpening(uv) : OpeningLayer(uv, charge);
}
#endif
#else
struct ExpansionField
{
    float4 position : SV_Position;
    float2 uv : TEXCOORD0;
    nointerpolation float3 charge : TEXCOORD1;
};

ExpansionField ExpansionFieldVS(uint id : SV_VertexID)
{
    ExpansionField field;
    field.uv = float2((id << 1) & 2, id & 2);
    field.position = float4(field.uv * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
    field.charge = opening.w > 0.0 && opening.z > 0.0 && opening.z < 0.70 ? SourceLight() : float3(0.0, 0.0, 0.0);
    return field;
}

float4 ExpansionPS(ExpansionField field) : SV_Target
{
    if (opening.w < 0.0) return QuietOpening(field.uv);
    return OpeningLayer(field.uv, field.charge);
}

struct ExpansionGrain
{
    float4 position : SV_Position;
    float3 sampleData : TEXCOORD0;
};

ExpansionGrain ExpansionVS(uint vertex : SV_VertexID, uint grain : SV_InstanceID)
{
    ExpansionGrain particle;
    particle.position = Eject(grain, vertex, particle.sampleData);
    return particle;
}

float4 ExpansionGrainPS(ExpansionGrain particle) : SV_Target
{
    return GrainInk(particle.sampleData);
}
#endif
