// The particle pass and the interface composite share the same pixel coordinates.
cbuffer AsteroidFrame : register(b4)
{
    float4 rockView;    // center, radius, catalogue index
    float4 rockSpin;    // yaw, pitch, opacity, time since impact
    float4 rockCanvas;  // texture width, pass (0 surface, 1 stones, 2 dust), entry, exit
};

#include "../Shared/Impact.hlsl"
#include "../Shared/Asteroid.hlsl"

RWStructuredBuffer<RockSite> RockOutput : register(u0);
StructuredBuffer<RockSite> RockParticles : register(t0);

[numthreads(64, 1, 1)]
void AsteroidCS(uint3 thread : SV_DispatchThreadID)
{
    RockOutput[thread.x] = RockSeed(thread.x);
}

struct AsteroidPoint
{
    float4 position : SV_Position;
    float4 tint : TEXCOORD0;
    float2 local : TEXCOORD1;
    float3 material : TEXCOORD2;
    float3 normal : TEXCOORD3;
    float3 viewDir : TEXCOORD4;
    float dust : TEXCOORD5;
};

AsteroidPoint AsteroidVS(uint vertex : SV_VertexID, uint id : SV_InstanceID)
{
    float2 corner = float2((vertex & 1u) ? 1.0 : -1.0, (vertex & 2u) ? 1.0 : -1.0);
    if (rockCanvas.y == 0.0)
    {
        id = vertex;
        corner = float2(0,0);
    }
    RockVertex projected;
    RockProject(RockParticles[id], id, corner, projected);
    AsteroidPoint result;
    result.position = projected.position;
    result.tint = projected.tint;
    result.local = projected.local;
    result.material = projected.material;
    result.normal = projected.normal;
    result.viewDir = projected.viewDir;
    result.dust = projected.dust;
    return result;
}

float4 AsteroidPS(AsteroidPoint pointIn) : SV_Target
{
    float4 color;
    RockPixel(pointIn.tint, pointIn.local, pointIn.material, pointIn.normal, pointIn.viewDir, pointIn.dust, color);
    return color;
}
