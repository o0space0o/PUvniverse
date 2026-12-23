// The main volume and every small window use the same integer cell, lattice
// index and material seed. A window only changes which sites are resident.
#ifdef GL_ES
#define uint3 uvec3
#define int3 ivec3
#define float3 vec3
#endif

// High's original 10³ address space is fixed in the world. The smaller
// budget samples a dispersed subset. Larger budgets add independently
// jittered samples inside the same voxels. 617 and 953 are inverses mod 1000.
bool CloudAddress(uint index, out uint id, out float3 material, out float3 jitter, out float3 field, out float band)
{
    uint perCell = uint(counts.x);
    uint ordinal;
    int3 localCell;
    uint3 lattice = uint3(0u, 0u, 0u);
    id = 0u;
    band = -1.0;
    field = material = jitter = float3(0.0, 0.0, 0.0);
    if (seedWindow.w == 0)
    {
        uint cell = index / perCell;
        if (cell >= uint(counts2.x)) return false;
        uint span = uint(counts.z);
        localCell = int3(cell % span, (cell / span) % span, cell / (span * span)) - int(span / 2u);
        ordinal = index - cell * perCell;
    }
    else
    {
        // A 14-voxel cube covers at least 455 units around the source.
        // The last pass may include empty slots. Clear those on every move.
        uint passIndex = index / 2744u;
        if (passIndex * 1000u >= perCell) return false;
        uint3 site = uint3(index % 14u, (index / 14u) % 14u, (index / 196u) % 14u)
                   + uint3(seedWindow.xyz);
        localCell = int3(site / 10u);
        lattice = site % 10u;
        ordinal = passIndex * 1000u;
    }
    int3 worldCell = int3(cloudCenter.xyz) + localCell;
    uint3 key = uint3(worldCell) * uint3(73856093u, 19349663u, 83492791u);
    uint cellKey = key.x + key.y + key.z;
    uint shift = ParticleKey(cellKey) % 1000u;
    uint voxel;
    if (seedWindow.w == 0)
    {
        voxel = (ordinal * 617u + shift) % 1000u;
        lattice = uint3(voxel % 10u, (voxel / 10u) % 10u, voxel / 100u);
    }
    else
    {
        voxel = lattice.x + 10u * lattice.y + 100u * lattice.z;
        ordinal += ((voxel + 1000u - shift) * 953u) % 1000u;
        if (ordinal >= perCell) return true;
    }
    band = ordinal < 512u ? 0.0 : (ordinal < 1000u ? 1.0 : (ordinal < 1728u ? 2.0 : 3.0));
    uint particle = voxel + (ordinal / 1000u) * 1000u;
    id = ParticleKey(cellKey + particle * 0x85ebca6bu + 0x3c6ef372u);
    jitter = ParticleRandom(id);
    float3 fraction = (float3(lattice) + jitter) / 10.0;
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
