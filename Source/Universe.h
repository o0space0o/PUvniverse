#pragma once

#include "Camera.h"

#include <string>

namespace star
{
    struct PaletteSet
    {
        Vec3 cool;
        Vec3 pale;
        Vec3 warm;
        Vec3 accent;
    };

    struct RegionInfo
    {
        std::wstring name;
        std::wstring kind;
        int sector[3]{ 0, 0, 0 };
        int paletteIndex = 0;
    };

    class Universe
    {
    public:
        Universe();

        void Reset(Palette palette, WorldPosition position);
        void Update(float deltaTime, Palette palette, WorldPosition position);
        RegionInfo Describe(WorldPosition position, Palette palette) const;

        const PaletteSet& ActivePalette() const { return active_; }
        static int BiomeForSector(int sx, int sy, int sz);

    private:
        void UpdateActive();
        PaletteSet active_{};
        float weights_[3]{ 1.0f, 0.0f, 0.0f };
    };
}
