#include "Universe.h"

namespace star
{
    namespace
    {
        constexpr PaletteSet kPalettes[3] = {
            { { 0.055f, 0.235f, 1.000f }, { 0.500f, 0.780f, 1.000f }, { 1.000f, 0.370f, 0.090f }, { 1.000f, 0.170f, 0.380f } },
            { { 0.030f, 0.400f, 0.340f }, { 0.560f, 1.000f, 0.780f }, { 1.000f, 0.700f, 0.240f }, { 0.280f, 0.950f, 0.540f } },
            { { 0.240f, 0.110f, 0.860f }, { 1.000f, 0.600f, 0.540f }, { 1.000f, 0.290f, 0.060f }, { 1.000f, 0.120f, 0.290f } },
        };

        int FloorDiv(double value, double size)
        {
            return static_cast<int>(std::floor(value / size));
        }
    }

    Universe::Universe()
    {
        UpdateActive();
    }

    int Universe::BiomeForSector(int sx, int sy, int sz)
    {
        const int hash = RandomInt(sx * 73856093u ^ sy * 19349663u ^ sz * 83492791u, 7);
        return hash % 3;
    }

    void Universe::Reset(Palette palette, WorldPosition position)
    {
        int biome = static_cast<int>(palette);
        if (palette == Palette::adaptive)
        {
            biome = BiomeForSector(FloorDiv(position.x, kSectorSize), FloorDiv(position.y, kSectorSize), FloorDiv(position.z, kSectorSize));
        }
        for (int i = 0; i < 3; ++i) weights_[i] = (i == biome) ? 1.0f : 0.0f;
        UpdateActive();
    }

    void Universe::Update(float deltaTime, Palette palette, WorldPosition position)
    {
        int biome = static_cast<int>(palette);
        if (palette == Palette::adaptive)
        {
            biome = BiomeForSector(FloorDiv(position.x, kSectorSize), FloorDiv(position.y, kSectorSize), FloorDiv(position.z, kSectorSize));
        }
        const float blend = 1.0f - std::exp(-deltaTime * 1.6f);
        for (int i = 0; i < 3; ++i)
        {
            const float target = (i == biome) ? 1.0f : 0.0f;
            weights_[i] += (target - weights_[i]) * blend;
        }
        UpdateActive();
    }

    void Universe::UpdateActive()
    {
        active_ = {};
        for (int palette = 0; palette < 3; ++palette)
        {
            const float weight = weights_[palette];
            if (weight <= 0.0f) continue;
            const PaletteSet& source = kPalettes[palette];
            active_.cool = active_.cool + source.cool * weight;
            active_.pale = active_.pale + source.pale * weight;
            active_.warm = active_.warm + source.warm * weight;
            active_.accent = active_.accent + source.accent * weight;
        }
    }
}
