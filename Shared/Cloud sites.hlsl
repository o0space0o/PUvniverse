// The main volume and every small window use the same integer cell, lattice
// index and material seed. A window only changes which sites are resident.
#ifdef GL_ES
#define uint3 uvec3
#define int3 ivec3
#define float3 vec3
#endif

bool CloudAddress(uint index, out uint id, out float3 material, out float3 jitter, out float3 field)
{
    uint side = uint(counts.y);
    uint perCell = uint(counts.x);
    uint particle;
    int3 localCell;
    uint3 lattice;
    id = 0u;
    field = material = jitter = float3(0.0, 0.0, 0.0);
    if (seedWindow.w == 0)
    {
        uint cell = index / perCell;
        if (cell >= uint(counts2.x)) return false;
        uint span = uint(counts.z);
        localCell = int3(cell % span, (cell / span) % span, cell / (span * span)) - int(span / 2u);
        particle = index - cell * perCell;
        lattice = uint3(particle % side, (particle / side) % side, particle / (side * side));
    }
    else
    {
        uint width = side + 6u;
        if (index >= width * width * width) return false;
        uint3 site = uint3(index % width, (index / width) % width, index / (width * width))
                   + uint3(seedWindow.xyz);
        localCell = int3(site / side);
        lattice = site % side;
        particle = lattice.x + side * (lattice.y + side * lattice.z);
    }
    int3 worldCell = int3(cloudCenter.xyz) + localCell;
    uint3 key = uint3(worldCell) * uint3(73856093u, 19349663u, 83492791u);
    id = ParticleKey(key.x + key.y + key.z + particle * 0x85ebca6bu + 0x3c6ef372u);
    jitter = ParticleRandom(id);
    float3 fraction = (float3(lattice) + jitter) / float(side);
    material = float3(localCell) + fraction;
    // Sum whole cells before adding jitter. A different window origin must
    // not round a shared site's density or material index differently.
    field = (cloudOffset.xyz + float3(localCell)) + fraction;
    return true;
}

#ifdef GL_ES
#undef uint3
#undef int3
#undef float3
#endif
