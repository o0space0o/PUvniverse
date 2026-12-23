#include "Universe.h"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

namespace star
{
    namespace
    {
        // Each preset is built from real nebular colour families: H-alpha and
        // [S II] crimson gas (cool body, warm filaments), [O III] / H-beta
        // teal-blue cavities and rims (pale), and blue dust reflection (accent).
        constexpr PaletteSet kPalettes[] = {
            { { 0.460f, 0.055f, 0.075f }, { 0.055f, 0.520f, 0.500f }, { 1.000f, 0.200f, 0.210f }, { 0.170f, 0.360f, 0.950f } },
            { { 0.025f, 0.270f, 0.200f }, { 0.360f, 0.950f, 0.760f }, { 0.860f, 0.280f, 0.170f }, { 0.100f, 0.440f, 0.860f } },
            { { 0.420f, 0.055f, 0.045f }, { 1.000f, 0.480f, 0.260f }, { 1.000f, 0.170f, 0.090f }, { 0.680f, 0.110f, 0.300f } },
            { { 0.018f, 0.070f, 0.500f }, { 0.240f, 0.550f, 1.000f }, { 0.120f, 0.310f, 0.880f }, { 0.380f, 0.420f, 0.950f } },
            { { 0.022f, 0.220f, 0.480f }, { 0.660f, 0.900f, 1.000f }, { 0.210f, 0.460f, 0.820f }, { 0.050f, 0.550f, 0.660f } },
            { { 0.280f, 0.050f, 0.360f }, { 0.720f, 0.550f, 1.000f }, { 0.930f, 0.160f, 0.420f }, { 0.360f, 0.260f, 0.950f } },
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

        float Pick(uint32_t key, int salt)
        {
            return float(RandomInt(key, salt) & 65535) / 65535.0f;
        }

        constexpr float tau = 6.2831853f;

        constexpr float Spacing(bool hole) { return hole ? 6900.0f : 8050.0f; }
        constexpr float Reach(bool hole) { return 0.77f * Spacing(hole); }

        // Compress the infinite far field into a finite survey. Map the fixed
        // center first, so the orbit itself can never cross the survey boundary.
        NearbySystem Locate(Vec3 center, float reach, uint32_t key, float time, bool hole)
        {
            const float r2 = Dot(center, center) / (reach * reach);
            if (r2 >= 1.0f) return {};
            Vec3 offset = center * (1.0f / (1.0f - r2 * r2 * r2));
            Vec3 material = center;
            if (hole)
            {
                const auto pick = [key](int salt) { return Pick(key, salt); };
                const float roll = tau * pick(19);
                const float span = 308.0f + 220.0f * pick(20);
                const float travel = time * (0.067f + 0.068f * pick(21)) + tau * pick(22);
                const float slope = (pick(23) < 0.5f ? -1.0f : 1.0f) * (0.46f + 0.5f * pick(24));
                const float a = -span * std::sin(travel), b = span * std::cos(travel);
                const Vec3 orbit{ a * std::cos(roll) - b * slope * std::sin(roll),
                                  a * std::sin(roll) + b * slope * std::cos(roll),
                                  b * std::sqrt(1.0f - slope * slope) };
                offset = offset + orbit;
                material = material + orbit;
            }

            // Hold the previous inner distances without changing opacity.
            const float minimum = hole ? 616.0f : 1092.0f;
            const float distance = std::hypot(Length(offset), minimum);
            const Vec3 apparent = Normalize(offset) * distance;
            return { apparent, distance, key, material };
        }
    }

    Universe::Universe()
    {
        // Draw once per launch. Resets, quality changes and stills share this sky.
        std::random_device entropy;
        SetSeeds(entropy(),entropy());
    }

    void Universe::Configure(const Settings& settings, bool newSky)
    {
        if (newSky) { holes = settings.holes; pairs = settings.pairs; }
        variation_ = settings.variation;
        vary_ = settings.vary;
        auto rgb = [](unsigned c) { return Vec3{ ((c>>16)&255)/255.f, ((c>>8)&255)/255.f, (c&255)/255.f }; };
        custom_ = {rgb(settings.colors[0]),rgb(settings.colors[1]),rgb(settings.colors[2]),rgb(settings.colors[3])};
    }

    void Universe::SetSeeds(uint32_t particles, uint32_t regions)
    {
        particleSeed_ = particles & 0x7fffffff;
        regionSeed_ = regions;
        discoveries_.clear();
        cloudOrigin_ = { float(regionSeed_ & 1023u) / 16.0f - 32.0f,
                         float((regionSeed_ >> 10) & 2047u) / 32.0f - 32.0f,
                         float(regionSeed_ >> 21) / 32.0f - 32.0f };
        Reset(Palette::adaptive, kStartPosition);
    }

    int Universe::BiomeForSector(int sx, int sy, int sz) const
    {
        const int hash = RandomInt(SectorKey(sx, sy, sz) ^ regionSeed_, 7);
        return hash % 6;
    }

    // Each 4,096-unit sector has its own colour signature. Adaptive sectors mix
    // the biome palette with a hashed partner palette and weight the four
    // channel families unevenly, so crossing a sector boundary reveals a
    // distinct mood. Fixed palettes keep their theme with gentler variation.
    PaletteSet Universe::SectorPalette(int biome, bool adaptive, int sx, int sy, int sz) const
    {
        const uint32_t sector = SectorKey(sx, sy, sz) ^ regionSeed_;
        if (biome == 6 && !vary_) return custom_;
        const bool regional = adaptive || biome == 6;
        const PaletteSet& base = biome==6?custom_:kPalettes[biome];
        PaletteSet result = base;
        result.cloudMix = adaptive ? 0.50f + 0.08f * variation_ : 0.f;
        float range = 0.14f;
        if (regional)
        {
            const int partner = (biome + 1 + RandomInt(sector, 59) % 5) % 6;
            const float mix = variation_ * (0.12f + 0.30f * Pick(sector, 60));
            const PaletteSet& other = kPalettes[partner];
            result.cool = base.cool + (other.cool - base.cool) * mix;
            result.pale = base.pale + (other.pale - base.pale) * mix;
            result.warm = base.warm + (other.warm - base.warm) * mix;
            result.accent = base.accent + (other.accent - base.accent) * mix;
            range = 0.30f;
        }
        range *= variation_;
        float bias[4];
        float total = 0.0f;
        for (int k = 0; k < 4; ++k)
        {
            bias[k] = 1.0f - range + 2.0f * range * Pick(sector, 61 + k);
            total += bias[k];
        }
        const float normalize = 4.0f / total;
        const float energy = regional ? (0.92f + 0.16f * Pick(sector, 65)) : (0.95f + 0.10f * Pick(sector, 65));
        result.cool = result.cool * (bias[0] * normalize * energy);
        result.pale = result.pale * (bias[1] * normalize * energy);
        result.warm = result.warm * (bias[2] * normalize * energy);
        result.accent = result.accent * (bias[3] * normalize * energy);
        return result;
    }

    void MeteorHistory::Advance(float time, const Settings& settings, const Camera& camera, float aspect)
    {
        const int now = static_cast<int>(std::floor(time * 10.f));
        if (now == tick) return;

        // The birth rate scales with the viewing cone's solid angle. Each
        // tenth of a second retains its first camera pose and projection.
        constexpr double quarterDegree = std::numbers::pi / 720.0;
        const double fov = std::clamp(settings.fieldOfView, kFovMin, kFovMax);
        const double ratio = std::sin(fov * quarterDegree) / std::sin(kFovMin * quarterDegree);
        const float aperture = static_cast<float>(std::tan(fov * quarterDegree));
        const float rate = static_cast<float>(settings.meteors * (ratio * ratio));
        const int count = tick < 0 || now < tick ? bins : std::min(bins, now - tick);
        for (int age = 0; age < count; ++age)
        {
            const int bin = (now + bins - age) % bins;
            origins[bin] = camera.position;
            views[bin][0] = camera.forward.x;
            views[bin][1] = camera.forward.y;
            views[bin][2] = camera.forward.z;
            views[bin][3] = aspect;
            axes[bin][0] = camera.right.x;
            axes[bin][1] = camera.right.y;
            axes[bin][2] = camera.right.z;
            axes[bin][3] = settings.flybyMatch;
            lens[bin] = aperture;
            rates[bin] = rate;
        }
        tick = now;
    }

    void Universe::Reset(Palette palette, WorldPosition position)
    {
        meteors.tick = -1;
        const int sx = FloorDiv(position.x, kSectorSize), sy = FloorDiv(position.y, kSectorSize), sz = FloorDiv(position.z, kSectorSize);
        const bool adaptive = palette == Palette::adaptive;
        const int biome = adaptive ? BiomeForSector(sx, sy, sz) : int(palette) - int(int(palette) > 3);
        target_ = SectorPalette(biome, adaptive, sx, sy, sz);
        active_ = target_;
    }

    void Universe::Update(float deltaTime, Palette palette, WorldPosition position)
    {
        const int sx = FloorDiv(position.x, kSectorSize), sy = FloorDiv(position.y, kSectorSize), sz = FloorDiv(position.z, kSectorSize);
        const bool adaptive = palette == Palette::adaptive;
        const int biome = adaptive ? BiomeForSector(sx, sy, sz) : int(palette) - int(int(palette) > 3);
        const auto next = SectorPalette(biome, adaptive, sx, sy, sz);
        if (deltaTime == 0.0f)
        {
            // Freeze an in-progress regional blend. A new palette or tint is
            // an edit and must be visible even when the clock is stopped.
            const auto same = [](Vec3 a, Vec3 b) { return a.x == b.x && a.y == b.y && a.z == b.z; };
            if (!same(next.cool, target_.cool) || !same(next.pale, target_.pale) ||
                !same(next.warm, target_.warm) || !same(next.accent, target_.accent) || next.cloudMix != target_.cloudMix)
                active_ = target_ = next;
            return;
        }
        target_ = next;
        const float blend = 1.0f - std::exp(-deltaTime * 1.6f);
        active_.cool = active_.cool + (target_.cool - active_.cool) * blend;
        active_.pale = active_.pale + (target_.pale - active_.pale) * blend;
        active_.warm = active_.warm + (target_.warm - active_.warm) * blend;
        active_.accent = active_.accent + (target_.accent - active_.accent) * blend;
        active_.cloudMix += (target_.cloudMix - active_.cloudMix) * blend;
    }

    // Each site moves at most .18 cell per axis from its corner. A .77-cell
    // radius therefore covers each set of sites in eight lookups.
    std::vector<NearbySystem> Universe::Survey(WorldPosition p, float time, SystemKind kind) const
    {
        const bool hole = kind == SystemKind::blackHole;
        const double cell = Spacing(hole);
        const uint32_t base = hole ? regionSeed_ : uint32_t(RandomInt(regionSeed_, 41));
        std::vector<NearbySystem> systems;
        systems.reserve(8);
        const auto add = [&](Vec3 center, uint32_t key)
        {
            const auto system = Locate(center, Reach(hole), key, time, hole);
            if (system.distance > 0) systems.push_back(system);
        };
        const auto sites = [&](uint32_t seed, float density)
        {
            const auto gridOffset = [&](int salt) { return (RandomInt(seed, salt) & 65535) / 65536.0; };
            const double px = p.x / cell + gridOffset(3), py = p.y / cell + gridOffset(4), pz = p.z / cell + gridOffset(5);
            const int cx = int(std::floor(px)), cy = int(std::floor(py)), cz = int(std::floor(pz));
            for (int corner = 0; corner < 8; ++corner)
            {
                const int x = cx + (corner & 1), y = cy + ((corner >> 1) & 1), z = cz + (corner >> 2);
                const uint32_t key = SectorKey(x, y, z) ^ seed;
                if (Pick(key, 10) >= density) continue;
                const auto jitter = [key](int salt) { return 0.36f * (Pick(key, salt) - 0.5f); };
                add(Vec3{ float(x - px) + jitter(11), float(y - py) + jitter(12), float(z - pz) + jitter(13) } * float(cell), key);
            }
        };
        const float abundance = Pick(regionSeed_, 42);
        sites(base, (0.22f + 0.50f * abundance + (hole ? 0.0f : 0.25f)) * (hole ? holes : pairs));
        // Rich skies have an independent second set of sites, offset in all axes.
        if (abundance > 0.72f) sites(RandomInt(base, 43), (abundance - 0.72f) * 2.5f * (hole ? holes : pairs));
        for (const auto& entry : discoveries_)
        {
            if (entry.kind != kind) continue;
            add({ float(entry.center.x - p.x), float(entry.center.y - p.y), float(entry.center.z - p.z) }, entry.key);
        }
        std::sort(systems.begin(), systems.end(), [](const NearbySystem& a, const NearbySystem& b) {
            return a.distance < b.distance;
        });
        return systems;
    }

    NearbySystem Universe::FindTarget(const Camera& camera, float time, SystemKind kind)
    {
        const auto p = camera.position;
        const auto systems = Survey(p, time, kind);
        // Keep faint distant systems in the sky even when they are too small
        // to resolve as a pair or a shadow at the default field of view.
        const bool hole = kind == SystemKind::blackHole;
        if (!systems.empty() && systems.front().distance <= (hole ? 11500.0f : 9200.0f))
            return systems.front();

        // Sample a cone behind the current view, allowing room for the entire
        // orbit. Store the anchor in world space across turns, resets and stills.
        const uint32_t seed = hole ? regionSeed_ : uint32_t(RandomInt(regionSeed_, 41));
        const uint32_t key = uint32_t(RandomInt(seed, 100 + uint32_t(discoveries_.size())));
        const float azimuth = tau * Pick(key, 30);
        const float rear = 0.88f + 0.10f * Pick(key, 31);
        const float distance = (hole ? 1950.0f : 2400.0f) + 1150.0f * Pick(key, 32);
        const Vec3 lateral = camera.right * std::cos(azimuth) + camera.up * std::sin(azimuth);
        const Vec3 center = (lateral * std::sqrt(1.0f - rear * rear) - camera.forward * rear) * distance;
        discoveries_.push_back({ { p.x + center.x, p.y + center.y, p.z + center.z }, key, kind });
        return Locate(center, Reach(hole), key, time, hole);
    }

    DiskFrame DiskOrientation(uint32_t key, float time)
    {
        const float phase = tau * Pick(key, 18);
        const float precession = time * (0.038f + 0.059f * Pick(key, 17)) + phase;
        const float azimuth = tau * Pick(key, 15) + 0.32f * std::cos(precession);
        const float tilt = std::acos(2.0f * Pick(key, 16) - 1.0f) + 0.18f * std::sin(precession);
        return { { std::sin(tilt) * std::cos(azimuth), std::sin(tilt) * std::sin(azimuth), std::cos(tilt) },
                 { -std::sin(azimuth), std::cos(azimuth), 0.0f }, phase, 27.0f + 58.0f * Pick(key, 14) };
    }

    int Universe::ProjectHoles(const Camera& camera, float projection, float aspect, float time, HoleField& field,
                               float pixelHeight, std::vector<NearbySystem>& systems) const
    {
        int count = 0;
        for (NearbySystem& system : systems)
        {
            if (count == kSystemSlots) break;
            const Vec3 offset = system.offset;
            const float distance = system.distance;
            const float divisor = distance + Dot(offset, camera.forward);
            if (divisor <= 0.00001f * distance) continue;
            const auto pick = [&](int salt) { return Pick(system.key, salt); };

            // Apparent shadow radius as a fraction of the viewport height.
            // A soft limit at 2.2% keeps close holes from warping most of the
            // view; otherwise it follows source size and distance directly.
            const auto [pole, axis, phase, size] = DiskOrientation(system.key, time);
            const float apparent = 0.25f * projection * size / distance;
            const float limit = 0.022f * std::min(aspect, 1.0f);
            const float radius = limit * apparent / std::hypot(apparent, limit);
            const float focal = 0.5f * projection / divisor;
            const float sx = Dot(offset, camera.right) * focal / aspect;
            const float sy = Dot(offset, camera.up) * focal;

            // Cull only after the entire ten-radius lens and the unresolved
            // five-pixel footprint have moved out of the frame.
            const float margin = std::max(10.0f * radius, 5.0f * pixelHeight);
            if ((std::abs(sx) - 0.5f) * aspect >= margin || std::abs(sy) - 0.5f >= margin) continue;

            // The plane and its material longitude are fixed in the world.
            // Transport the camera basis to the ray, including at a pole-on view.
            const Vec3 view = offset * (1.0f / distance);
            const Vec3 transport = (camera.forward + view) * (distance / divisor);
            const Vec3 right = camera.right - transport * Dot(camera.right, view);
            const Vec3 up = camera.up - transport * Dot(camera.up, view);
            const auto write = [&](float* output, Vec3 v, float w)
            {
                output[0] = Dot(v, right);
                output[1] = Dot(v, up);
                output[2] = -Dot(v, view);
                output[3] = w;
            };
            auto& shadow = field.shadows[count];
            shadow[0] = sx + 0.5f;
            shadow[1] = sy + 0.5f;
            shadow[2] = radius;
            shadow[3] = distance;
            write(field.poles[count], pole, time * (58.0f / size));
            write(field.axes[count], axis, phase);
            auto& disk = field.disks[count];
            disk[0] = pick(25);
            disk[1] = 0.55f + 0.85f * pick(26);
            disk[2] = 0.80f + 0.70f * pick(27);
            disk[3] = pick(28);
            system.tile = count;
            ++count;
        }
        return count;
    }
}
