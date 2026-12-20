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

    class Universe
    {
    public:
        Universe();

        void Reset(Palette palette, WorldPosition position);
        void Update(float deltaTime, Palette palette, WorldPosition position);

        const PaletteSet& ActivePalette() const { return active_; }
        static int BiomeForSector(int sx, int sy, int sz);

    private:
        void UpdateActive();
        PaletteSet active_{};
        float weights_[3]{ 1.0f, 0.0f, 0.0f };
    };
}
