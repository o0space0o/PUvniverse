#include "Universe.h"

#include <algorithm>
#include <cmath>
#include <random>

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

        uint32_t SectorKey(int sx, int sy, int sz)
        {
            return static_cast<uint32_t>(sx) * 73856093u ^ static_cast<uint32_t>(sy) * 19349663u ^
                static_cast<uint32_t>(sz) * 83492791u;
        }
    }

    Universe::Universe()
    {
        // Draw once per launch. Resets, quality changes and stills share this sky.
        std::random_device entropy;
        particleSeed_ = entropy() & 0x7fffffffu;
        regionSeed_ = entropy();
        cloudOrigin_ = { float(regionSeed_ & 1023u) / 16.0f - 32.0f,
                         float((regionSeed_ >> 10) & 2047u) / 32.0f - 32.0f,
                         float(regionSeed_ >> 21) / 32.0f - 32.0f };
        Reset(Palette::adaptive, kStartPosition);
    }

    int Universe::BiomeForSector(int sx, int sy, int sz) const
    {
        const int hash = RandomInt(SectorKey(sx, sy, sz) ^ regionSeed_, 7);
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

    // The survey follows a fixed oblique axis through space. Even at the
    // extremes of each orbit, jitter + travel <= .215 cell on any axis.
    // No source outside these eight corners can enter the .77-cell survey.
    int Universe::ProjectHoles(const Camera& camera, float projection, float aspect, float time, HoleField& field) const
    {
        constexpr double cell = 3200.0;
        constexpr float tau = 6.2831853f;
        constexpr Vec3 east{ 0.935896824f, 0, -0.352274233f };
        constexpr Vec3 north{ -0.076876673f, 0.975897449f, -0.204240411f };
        constexpr Vec3 along{ 0.343783526f, 0.218229623f, 0.913339323f };
        const auto& p = camera.position;
        const auto relative = [&](Vec3 axis) {
            return ((p.x - kStartPosition.x) * axis.x + (p.y - kStartPosition.y) * axis.y +
                    (p.z - kStartPosition.z) * axis.z) / cell;
        };
        const double px = relative(east), py = relative(north), pz = relative(along) - 0.54;
        const int cx = int(std::floor(px)), cy = int(std::floor(py)), cz = int(std::floor(pz));
        int count = 0;
        for (int corner = 0; corner < kHoleSlots; ++corner)
        {
            const int x = cx + (corner & 1), y = cy + ((corner >> 1) & 1), z = cz + (corner >> 2);
            const uint32_t key = SectorKey(x, y, z) ^ regionSeed_;
            const bool home = x == 0 && y == 0 && z == 0;
            const auto pick = [key](int salt) { return float(RandomInt(key, salt) & 65535) / 65535.0f; };
            const auto jitter = [&](int salt) { return (home ? 0.046f : 0.19f) * (pick(salt) - 0.5f); };
            Vec3 anchor{ float(x - px) + jitter(11), float(y - py) + jitter(12), float(z - pz) + jitter(13) };
            if (Dot(anchor, anchor) > 0.89f * 0.89f) continue;

            // Inclined circular paths give a transverse sweep and changing depth.
            // The first pass opens on the inner side of its orbit.
            const float phase = tau * pick(18);
            const float roll = (home ? 2.4f : tau) * (pick(19) - 0.5f);
            const float span = 0.070f + 0.050f * pick(20);
            const float travel = time * (0.067f + 0.068f * pick(21)) +
                (home ? 1.12f + 0.9f * pick(22) : tau * pick(22));
            const float slope = (pick(23) < 0.5f ? -1.0f : 1.0f) * (0.46f + 0.5f * pick(24));
            const float a = -span * std::sin(travel), b = span * std::cos(travel);
            anchor.x += a * std::cos(roll) - b * slope * std::sin(roll);
            anchor.y += a * std::sin(roll) + b * slope * std::cos(roll);
            anchor.z += b * std::sqrt(1.0f - slope * slope);
            const Vec3 offset = (east * anchor.x + north * anchor.y + along * anchor.z) * float(cell);
            const float distance = Length(offset);
            const float depth = Dot(offset, camera.forward);
            if (depth <= 0.001f || distance >= 0.77f * cell) continue;

            // Perspective at range. A soft angular limit keeps even a direct
            // approach small without dissolving the object in front of the lens.
            const float size = (home ? 39.0f : 18.0f) + (home ? 31.0f : 55.0f) * pick(14);
            const float apparent = 0.5f * projection * size / distance;
            const float limit = 0.0083f * std::min(aspect, 1.0f);
            const float radius = limit * apparent / std::hypot(apparent, limit);
            const float focal = 0.5f * projection / depth;
            const float sx = Dot(offset, camera.right) * focal / aspect;
            const float sy = Dot(offset, camera.up) * focal;
            if (std::abs(sx) > 0.5f + 5.2f * radius / aspect || std::abs(sy) > 0.5f + 5.2f * radius) continue;

            // The plane and its material longitude are fixed in the world.
            // Transport the camera basis to the ray, including at a pole-on view.
            const float precession = time * (0.038f + 0.059f * pick(17)) + phase;
            const float azimuth = tau * pick(15) + 0.32f * std::cos(precession);
            const float tilt = std::acos(2.0f * pick(16) - 1.0f) + 0.18f * std::sin(precession);
            const Vec3 pole{ std::sin(tilt) * std::cos(azimuth), std::sin(tilt) * std::sin(azimuth), std::cos(tilt) };
            const Vec3 axis{ -std::sin(azimuth), std::cos(azimuth), 0.0f };
            const Vec3 view = offset * (1.0f / distance);
            const Vec3 transport = (camera.forward + view) * (1.0f / (1.0f + Dot(camera.forward, view)));
            const Vec3 right = camera.right - transport * Dot(camera.right, view);
            const Vec3 up = camera.up - transport * Dot(camera.up, view);
            const auto write = [&](float* output, Vec3 v, float w)
            {
                output[0] = Dot(v, right);
                output[1] = Dot(v, up);
                output[2] = -Dot(v, view);
                output[3] = w;
            };
            const float visibility = std::clamp(float((0.77 * cell - distance) / (0.21 * cell)), 0.0f, 1.0f);
            auto& shadow = field.shadows[count];
            shadow[0] = sx + 0.5f;
            shadow[1] = sy + 0.5f;
            shadow[2] = radius;
            shadow[3] = visibility * visibility * (3.0f - 2.0f * visibility);
            write(field.poles[count], pole, time * (58.0f / size));
            write(field.axes[count], axis, phase);
            auto& disk = field.disks[count];
            disk[0] = pick(25);
            disk[1] = 0.55f + 0.85f * pick(26);
            disk[2] = 0.80f + 0.70f * pick(27);
            disk[3] = pick(28);
            ++count;
        }
        return count;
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
