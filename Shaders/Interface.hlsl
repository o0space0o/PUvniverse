// Composite the particle interface after the scene has been tone mapped.
Texture2D<float4> InterfaceMask : register(t0);
Texture2D<float4> Scene : register(t1);
Texture2D<float4> MenuLight : register(t2);
Texture2D<float4> PortalSky : register(t3);
Texture2D<float4> RockPreview : register(t4);
SamplerState LinearClamp : register(s0);

cbuffer AsteroidFrame : register(b4)
{
    float4 rockView;
    float4 rockSpin;
    float4 rockCanvas;
};
#include "../Shared/Impact.hlsl"
#include "../Shared/Asteroid light.hlsl"

cbuffer InterfaceFrame : register(b3)
{
    float4 surface; // width, height, dpi scale, animation time
    float4 menuBounds;
    float4 dock; // title icon center in DIPs, progress and current panel
    float4 videoBounds;
    float2 videoRadii;
    float menuLightGain;
    float hasPortalSky;
    float4 electronBounds;
    float4 electronDrive; // flow, pulse, drive, swell
    float4 electronTone;  // bass, mids, treble, brightness
    float4 electronState; // spread, time, tumble phase, attack envelope
    float4 electronStyle;
    float4 portalRows[3];
    float4 moving[3];
    float4 gridRects[12];
    float4 fixedViews[12];
    float4 pageRows[3];
    float3 pageCounts;
    float interfaceOpacity;
};

#define PORTAL_ONLY
#include "../Shared/Black hole.hlsl"
#include "../Shared/Portals.hlsl"
#include "../Shared/Transfer.hlsl"
#include "../Shared/Electron.hlsl"
#include "../Shared/Interface particles.hlsl"

struct Vertex
{
    float4 position : SV_Position;
    float2 uv : TEXCOORD0;
};

float RandomCell(float2 position)
{
    float3 q = frac(position.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return frac((q.x + q.y) * q.z);
}

bool Pinned(float2 p)
{
    [loop] for (int i=0;i<12 && fixedViews[i].z>0;i++)
        if(all(p>=fixedViews[i].xy) && all(p<fixedViews[i].zw)) return true;
    return false;
}

float3 PageLight(float3 sky,float2 p,float4 row,float count)
{
    if (count < 1 || abs(p.y-row.y)>15) return sky;
    float slot=floor((p.x-row.x)/row.z);
    if(slot<0 || slot>=count) return sky;
    float2 center=float2(row.x+(slot+.5)*row.z,row.y);
    float radius=.63*min(1.0,row.z/36.0);
    if(abs(p.x-center.x)>24*radius) return sky;
    return PortalLight(sky,center+(p-center)/radius,row,surface.w,count);
}

float4 CompositeInterface(Vertex vertex, float3 scene)
{
    scene = InspectRock(scene, vertex.position.xy);
    if (all(vertex.position.xy >= menuBounds.xy) && all(vertex.position.xy < menuBounds.zw))
        return float4(scene, 1.0);
    if ((all(vertex.position.xy >= moving[0].xy) && all(vertex.position.xy < moving[0].zw)) ||
        (all(vertex.position.xy >= moving[1].xy) && all(vertex.position.xy < moving[1].zw)) ||
        (all(vertex.position.xy >= moving[2].xy) && all(vertex.position.xy < moving[2].zw) && !Pinned(vertex.position.xy)))
        return float4(scene, 1.0);
    const float pitch = clamp(1.72 * surface.z, 1.6, 3.2);
    const float2 anchor = InterfaceAnchor(vertex.position.xy, pitch);
    const float4 pixel = InterfaceMask.SampleLevel(LinearClamp, vertex.uv, 0);
    const float4 sample = InterfaceMask.SampleLevel(LinearClamp, anchor / surface.xy, 0);
    if (all(vertex.position.xy >= electronBounds.xy) && all(vertex.position.xy < electronBounds.zw))
    {
        const float2 orbitSize = max(electronBounds.zw - electronBounds.xy, float2(1.0, 1.0));
        const float2 orbitUv = (vertex.position.xy - electronBounds.xy) / orbitSize;
        const float2 q = float2(orbitUv.x * 2.0 - 1.0, 1.0 - orbitUv.y * 2.0);
        const float4 field = ElectronField(q, 2.0 / orbitSize, electronDrive, electronTone, electronState, electronStyle);
        scene = saturate(scene * (1.0 - 0.82 * field.a) + field.rgb);
    }
    // Keep title contours and electron overlays. Skip ink work over open space.
    if (pixel.a == 0.0 && sample.a == 0.0 && vertex.position.y >= 48.0 * surface.z)
        return float4(scene, 1.0);
    // Opaque surfaces keep their grain and ink steady while the scene moves.
    const float coverage = smoothstep(0.96, 1.0, pixel.a);
    const float3 luma = float3(0.2126, 0.7152, 0.0722);
    const float ink = dot(sample.rgb, luma) / max(sample.a, 0.001);
    const float glyph = smoothstep(0.21, 0.54, ink);
    // A dense dark particle bed gives small labels a steady local background.
    const float pixelInk = dot(pixel.rgb, luma) / max(pixel.a, 0.001);
    const float4 darkBed = pixel * (1.0 - smoothstep(0.20, 0.45, pixelInk)) * 0.86;
    const float footprint = InterfaceGrain(vertex.position.xy, anchor, pitch, RandomCell(anchor),
        surface.w, coverage, max(ink, pixelInk));
    [loop] for (int tileIndex=0;tileIndex<12;tileIndex++)
    {
        float4 tile=gridRects[tileIndex];
        if (tile.z<=0) break;
        if (all(vertex.position.xy>=tile.xy) && all(vertex.position.xy<tile.zw))
        {
            float2 edge=min(vertex.position.xy-tile.xy,tile.zw-vertex.position.xy);
            if(length(max(7.0*surface.z-edge,0))<=7.0*surface.z)
                return float4(lerp(pixel.rgb,sample.rgb,.24)*(.87+.16*footprint),1.0);
        }
    }
    if (all(vertex.position.xy >= videoBounds.xy) && all(vertex.position.xy < videoBounds.zw))
    {
        // Preserve the feed's own colors, including faces and bright screen content.
        const float2 edge = min(vertex.position.xy - videoBounds.xy, videoBounds.zw - vertex.position.xy);
        const float2 corner = max(1.0 - edge / videoRadii, 0.0);
        if (dot(corner, corner) <= 1.0)
            return float4(lerp(pixel.rgb, sample.rgb, 0.24) * (0.87 + 0.16 * footprint), 1.0);
    }
    float3 backdrop = lerp(scene, float3(0.026, 0.040, 0.075), coverage);
    // Cover a whole label with the same light response while shielding the
    // bright cores between strokes. Video bypasses the glass treatment above.
    const float underGlass = smoothstep(0.06, 0.19, pixel.a);
    const float glare = max(max(backdrop.r, backdrop.g), backdrop.b);
    const float light = dot(MenuLight.SampleLevel(LinearClamp, vertex.uv, 0).rgb, luma);
    const float adapt = underGlass * smoothstep(0.002, 0.047, light * menuLightGain);
    const float peak = underGlass * smoothstep(0.14, 0.98, glare);
    backdrop /= 1.0 + 1.85 * peak + adapt * (0.64 + 0.82 * peak);
    if (vertex.position.y < 48.0 * surface.z && pixel.a < 1.0)
    {
        // Four diagonal taps cover both diagonal and axis-aligned strokes.
        const float2 x = max(0.9, surface.z * 0.90) / surface.xy;
        const float2 y = float2(x.x, -x.y);
        const float3 neighbor = max(
            max(InterfaceMask.SampleLevel(LinearClamp, vertex.uv + x, 0).rgb,
                InterfaceMask.SampleLevel(LinearClamp, vertex.uv - x, 0).rgb),
            max(InterfaceMask.SampleLevel(LinearClamp, vertex.uv + y, 0).rgb,
                InterfaceMask.SampleLevel(LinearClamp, vertex.uv - y, 0).rgb));
        backdrop = TitleBackdrop(backdrop, neighbor, footprint);
    }
    const float3 background = backdrop * (1.0 - darkBed.a) + darkBed.rgb;
    const float brightness = dot(background, luma);
    const float3 inkColor = sample.rgb / max(sample.a, 0.001);
    const float3 readable = lerp(inkColor, float3(0.055, 0.074, 0.13), smoothstep(0.50, 0.75, brightness));
    const float3 spark = lerp(inkColor, readable, glyph);
    const float alpha = saturate(sample.a * footprint);
    const float3 particles = lerp(background, spark, alpha);

    // Retain full-resolution coverage at fine edges.
    const float edge = saturate(length(sample.rgb - pixel.rgb) * 2.8);
    const float fine = smoothstep(0.25, 0.55, pixelInk);
    const float3 pixelColor = pixel.rgb / max(pixel.a, 0.001);
    const float3 lightInk = max(pixelColor, float3(0.65, 0.72, 0.86) + adapt * float3(0.14, 0.11, 0.08));
    const float3 highContrast = lerp(lightInk, float3(0.055, 0.074, 0.13), smoothstep(0.55, 0.78, brightness));
    const float3 pixelParticle = lerp(pixelColor, highContrast,
        fine * max(0.58 + 0.20 * edge, smoothstep(0.40, 0.68, brightness)));
    float3 result = InterfaceInk(particles, backdrop, pixelParticle, pixel, fine, edge, footprint);
    if (vertex.position.y < 48.0 * surface.z) return float4(result, 1.0);
    result = PortalLight(result, vertex.position.xy / surface.z, portalRows[0], surface.w, 4.0);
    result = PortalLight(result, vertex.position.xy / surface.z, portalRows[1], surface.w, 5.0);
    result = PortalLight(result, vertex.position.xy / surface.z, portalRows[2], surface.w, 2.0);
    [unroll] for(int i=0;i<3;i++)
        result=PageLight(result,vertex.position.xy/surface.z,pageRows[i],pageCounts[i]);
    return float4(result, 1.0);
}

float4 ParticleInterfacePS(Vertex vertex) : SV_Target
{
    // Blend the whole composite, including the electron and early returns,
    // against the same live scene sample used to draw the particle glass.
    const float3 scene = Scene.SampleLevel(LinearClamp, vertex.uv, 0).rgb;
    const float4 painted = CompositeInterface(vertex, scene);
    if (interfaceOpacity >= 1.0) return painted;
    return float4(lerp(scene, painted.rgb, interfaceOpacity), 1.0);
}

struct MenuPoint
{
    float4 position : SV_Position;
    float4 ink : COLOR;
};

float2 IconPoint(float k, float row)
{
    float a = k * 6.2831853;
    if (dock.w < 0.5)
    {
        float bar = fmod(row, 3) - 1;
        if (k < 0.78) return float2(k * 16 / 0.78 - 8, bar * 6);
        return float2(bar == 0 ? 3 : -3, bar * 6) + float2(cos(a / 0.22), sin(a / 0.22)) * 1.65;
    }
    if (k < 0.1) return float2(floor(k * 30) * 4 - 4, -1);
    if (k < 0.2) return lerp(float2(-6, 9), float2(k < 0.15 ? -4 : 1, 5), frac(k * 20));
    a = (k - 0.2) * 7.853982;
    float2 ring = float2(cos(a), sin(a));
    return sign(ring) * pow(abs(ring), 0.63) * float2(9, 6) - float2(0, 1);
}

MenuPoint MenuVS(uint id : SV_VertexID)
{
    MenuPoint output;
    uint columns = (uint)(menuBounds.z - menuBounds.x);
    float2 cell = float2(id % columns, id / columns);
    float2 origin = menuBounds.xy + cell + 0.5;
    float seed = RandomCell(cell);
    float t = smoothstep(0.19 * seed, 0.82 + 0.16 * seed, dock.z);
    float4 ink = InterfaceMask.Load(int3(origin, 0));
    output.ink = 0;
    output.position = float4(2, 2, 0, 1);
    if (abs(dock.w) > 1.5)
    {
        float2 at = Transfer(origin / surface.z, dock.xy, dock.z, seed, sign(dock.w));
        if (ink.a < 0.01 || length(at - dock.xy) < 5.6 || Pinned(origin) || Pinned(at*surface.z)) return output;
        output.position = float4(at * surface.z / surface.xy * float2(2,-2) + float2(-1,1), 0, 1);
        float fall = smoothstep(.03,.78,abs(dock.z));
        float light = smoothstep(.07,.55,max(ink.r,max(ink.g,ink.b)));
        ink *= lerp(1.,lerp(.035,.95,light),fall);
        ink.rgb = lerp(ink.rgb,float3(.23,.65,1.)*ink.a,fall*.55);
        output.ink=ink*(1.-.78*(1.-smoothstep(13.,31.,abs(at.y-dock.y-28.)))*fall)*interfaceOpacity;
        return output;
    }
    if (ink.a < 0.01 || (t > 0.997 && seed > 0.006)) return output;
    float k = frac(seed * 1831.77);
    float2 outline = IconPoint(k, cell.y);
    float2 arc = float2((dock.w > 0.5 ? -61 : 50) + 31 * (k - 0.5), -53 * seed);
    float2 pos = lerp(origin, (dock.xy + outline) * surface.z, t) + arc * (4 * t * (1 - t)) * surface.z;
    output.position = float4(pos / surface.xy * float2(2, -2) + float2(-1, 1), 0, 1);
    float3 tint = dock.w > 0.5 ? float3(0.38, 0.93, 1) : float3(0.79, 0.62, 1);
    ink.rgb = lerp(ink.rgb, tint * ink.a * (0.5 + 0.5 * k), t);
    output.ink = ink * (1 - smoothstep(0.93, 1.0, dock.z)) * interfaceOpacity;
    return output;
}

float4 MenuPS(MenuPoint vertex) : SV_Target
{
    return vertex.ink;
}
