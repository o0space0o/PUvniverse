#pragma once

#include "Camera.h"

#include <vector>

namespace star
{
    struct PaletteSet
    {
        Vec3 cool;
        Vec3 pale;
        Vec3 warm;
        Vec3 accent;
        float cloudMix = 0;
    };

    // GPU capacity for both sets of surrounding sites and player discoveries.
    inline constexpr int kSystemSlots = 32;
    enum class SystemKind { binaryStar, blackHole };

    struct NearbySystem
    {
        Vec3 offset{};
        float distance = 0.0f;
        uint32_t key = 0;
        Vec3 material{}; // camera-relative address before the far distance mapping
        int tile = -1;
    };

    struct DiskFrame
    {
        Vec3 pole, axis;
        float phase, size;
    };
    DiskFrame DiskOrientation(uint32_t key, float time);

    struct HoleField
    {
        float shadows[kSystemSlots][4]; // center (y up), projected radius, distance
        float poles[kSystemSlots][4];   // spin direction in the local sky frame, orbital clock
        float axes[kSystemSlots][4];    // reference longitude and phase
        float disks[kSystemSlots][4];   // temperature, thickness, feeding rate and radial extent
    };

    // Keep launch conditions with the environment, including video snapshots.
    struct MeteorHistory
    {
        static constexpr int bins = 24;
        int tick = -1;
        float rates[bins]{};
        WorldPosition origins[bins]{};
        float views[bins][4]{}; // xyz = forward at launch, w = aspect
        float axes[bins][4]{};  // xyz = right at launch, w = flyby boost
        float lens[bins]{};     // tan(vertical field of view / 4)
        void Advance(float time, const Settings& settings, const Camera& camera, float aspect);
    };

    class Universe
    {
    public:
        Universe();

        void Configure(const Settings& settings, bool newSky = false);
        void SetSeeds(uint32_t particles,uint32_t regions);
        uint32_t RegionSeed() const { return regionSeed_; }
        float holes = 1, pairs = 1;
        MeteorHistory meteors;
        void Reset(Palette palette, WorldPosition position);
        void Update(float deltaTime, Palette palette, WorldPosition position);
        std::vector<NearbySystem> Survey(WorldPosition position, float time, SystemKind kind) const;
        NearbySystem FindTarget(const Camera& camera, float time, SystemKind kind);
        int ProjectHoles(const Camera& camera, float projection, float aspect, float time, HoleField& field,
                         float pixelHeight, std::vector<NearbySystem>& systems) const;

        const PaletteSet& ActivePalette() const { return active_; }
        int ParticleSeed() const { return particleSeed_; }
        Vec3 CloudOrigin() const { return cloudOrigin_; }

    private:
        int BiomeForSector(int sx, int sy, int sz) const;
        PaletteSet SectorPalette(int biome, bool adaptive, int sx, int sy, int sz) const;
        struct Discovery
        {
            WorldPosition center;
            uint32_t key;
            SystemKind kind;
        };
        std::vector<Discovery> discoveries_;
        int particleSeed_;
        uint32_t regionSeed_;
        Vec3 cloudOrigin_;
        bool vary_=false;
        PaletteSet custom_{};
        float variation_ = 1;
        PaletteSet active_{};
        PaletteSet target_{};
    };
}
