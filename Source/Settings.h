#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace star
{
    enum class Quality : int
    {
        high = 0,
        ultra = 1,
        astronomical = 2,
        adaptive = 3,
        economy = 4,
        count
    };

    inline constexpr Quality adaptiveTiers[] = { Quality::economy, Quality::high, Quality::ultra, Quality::astronomical };

    enum class Palette : int
    {
        nursery = 0,
        verdant = 1,
        ember = 2,
        adaptive = 3,
        deepBlue, glacier, violet, custom, count
    };

    struct QualityProfile
    {
        const wchar_t* label;
        int gasPerCell;
        int gasSide;
        int starCount[3];
        float volumeScale;
        float gasSize; // cloud sprite size scale, matched to the previous density
    };

    inline constexpr int kGasCellsPerAxis = 5;
    inline constexpr int kGasCellCount = kGasCellsPerAxis * kGasCellsPerAxis * kGasCellsPerAxis;
    inline constexpr float kCellSize = 700.0f;
    inline constexpr float kSectorSize = 4096.0f;

    inline constexpr float kSpeedMin = 4.0f;
    inline constexpr float kSpeedMax = 160.0f;
    inline constexpr float kFovMin = 80.0f;
    inline constexpr float kFovMax = 1.5f * kFovMin;
    inline constexpr float kMotionMin = 0.0f;
    inline constexpr float kMotionMax = 2.5f;
    inline constexpr float kOverlayOpacityMin = 0.20f;
    inline constexpr float kOverlayOpacityMax = 0.80f;
    inline constexpr float kDensityMin = 0.45f;
    inline constexpr float kDensityMax = 1.55f;
    inline constexpr float kStarMin = 0.35f;
    inline constexpr float kStarMax = 1.65f;
    inline constexpr float kExposureMin = -2.0f;
    inline constexpr float kExposureMax = 2.0f;
    inline constexpr float kBloomMin = 0.0f;
    inline constexpr float kBloomMax = 1.4f;

    inline const QualityProfile& GetQualityProfile(Quality quality)
    {
        static constexpr QualityProfile profiles[static_cast<int>(Quality::count)] = {
            { L"High", 1000, 10, { 66000, 29000, 7500 }, 0.60f, 16.0f / 12.0f },
            { L"Ultra", 1728, 12, { 148000, 64000, 16000 }, 0.75f, 1.0f },
            { L"Astronomical", 2744, 14, { 330000, 140000, 34000 }, 1.00f, 0.8f },
            { L"Adaptive", 1000, 10, { 66000, 29000, 7500 }, 0.60f, 16.0f / 12.0f },
            { L"", 512, 8, { 48000, 20000, 6000 }, 0.45f, 1.55f },
        };
        return profiles[static_cast<int>(quality)];
    }

    // Sample actual frame intervals. A slow spell lowers detail promptly.
    // Recovery needs a much longer stretch of smooth frames.
    struct AdaptiveQuality
    {
        int level = 1;
        float slowSeconds = 0.0f;
        float fastSeconds = 0.0f;
        float upgradeSeconds = 8.0f;

        void Observe(float seconds, int ceiling)
        {
            slowSeconds = seconds > 1.0f / 24 ? slowSeconds + std::min(seconds, 0.1f) : 0.0f;
            fastSeconds = seconds < 1.0f / 48 ? fastSeconds + seconds : 0.0f;
            int next = std::min(level, ceiling);
            if (next == level && level > 0 && slowSeconds >= 1.5f)
            {
                --next;
                upgradeSeconds = std::min(upgradeSeconds * 2.0f, 60.0f);
            }
            else if (level < ceiling && fastSeconds >= upgradeSeconds)
                ++next;
            if (next == level) return;
            level = next;
            ResetTiming();
        }

        void ResetTiming() { slowSeconds = fastSeconds = 0.0f; }
    };

    struct Settings
    {
#define PUV_CONTROL(page,id,label,low,high,initial) float id = float(initial);
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
        double cloudTime = 0;
        bool vary = false;
        unsigned colors[4] = {0x2149ff,0xaedfff,0xff963a,0xff4180};
        Quality quality = Quality::adaptive;
        Palette palette = Palette::adaptive;

        float flightSpeed = 10.0f;
        float fieldOfView = kFovMin;
        float density = 1.0f;
        float starRichness = 1.0f;

        bool autoFlight = true;
        bool paused = false;
        bool hideInterface = false;
    };

    inline float SpeedToNormalized(float speed)
    {
        return std::log(speed / kSpeedMin) / std::log(kSpeedMax / kSpeedMin);
    }

    inline float NormalizedToSpeed(float t)
    {
        t = t < 0.0f ? 0.0f : (t > 1.0f ? 1.0f : t);
        return kSpeedMin * std::pow(kSpeedMax / kSpeedMin, t);
    }

    inline int RandomInt(uint32_t index, uint32_t salt)
    {
        std::uint32_t x = static_cast<std::uint32_t>(index) * 0x9E3779B9u + static_cast<std::uint32_t>(salt) * 0x85EBCA6Bu;
        x ^= x >> 16;
        x *= 0x7FEB352Du;
        x ^= x >> 15;
        x *= 0x846CA68Bu;
        x ^= x >> 16;
        return static_cast<int>(x & 0x7FFFFFFFu);
    }
}
