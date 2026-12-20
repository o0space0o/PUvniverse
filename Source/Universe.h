#pragma once

#include "Camera.h"

namespace star
{
    struct PaletteSet
    {
        Vec3 cool;
        Vec3 pale;
        Vec3 warm;
        Vec3 accent;
    };

    // The eight corners of the enclosing lattice cell bound the complete field.
    inline constexpr int kHoleSlots = 8;
    struct HoleField
    {
        float shadows[kHoleSlots][4]; // center (y up), projected radius and visibility
        float poles[kHoleSlots][4];   // spin direction in the local sky frame, orbital clock
        float axes[kHoleSlots][4];    // reference longitude and phase
        float disks[kHoleSlots][4];   // temperature, thickness, feeding rate and radial extent
    };

    class Universe
    {
    public:
        Universe();

        void Reset(Palette palette, WorldPosition position);
        void Update(float deltaTime, Palette palette, WorldPosition position);
        int ProjectHoles(const Camera& camera, float projection, float aspect, float time, HoleField& field) const;

        const PaletteSet& ActivePalette() const { return active_; }
        int ParticleSeed() const { return particleSeed_; }
        Vec3 CloudOrigin() const { return cloudOrigin_; }

    private:
        void UpdateActive();
        int BiomeForSector(int sx, int sy, int sz) const;
        int particleSeed_;
        uint32_t regionSeed_;
        Vec3 cloudOrigin_;
        PaletteSet active_{};
        float weights_[3]{ 1.0f, 0.0f, 0.0f };
    };
}
