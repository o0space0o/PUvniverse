#include "Preferences.h"
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <filesystem>
#include <fstream>

#pragma comment(lib, "runtimeobject.lib")
#pragma comment(lib, "oleaut32.lib")

namespace star::preferences
{
    namespace
    {
        using namespace winrt::Windows::Data::Json;

        constexpr wchar_t format[] = L"PUvniverse settings";
        constexpr int version = 5;
        constexpr int Introduced(float Settings::*member)
        {
            if (member == &Settings::milkyWay || member == &Settings::coreLight || member == &Settings::farDust) return 3;
            if (member == &Settings::telescope || member == &Settings::spectrum ||
                member == &Settings::spectralMix || member == &Settings::flybyMatch) return 2;
            return 1;
        }
        constexpr std::streamoff limit = 16 * 1024;
        // The transfer format is deliberately narrower than Settings. No paths,
        // identities, songs, devices, session state or environment seeds.
        struct Field
        {
            const wchar_t* name;
            float Settings::*member;
            double low, high;
        };
        constexpr Field fields[] = {
            {L"speed", &Settings::flightSpeed, 4, 160},
            {L"fov", &Settings::fieldOfView, kFovMin, kFovMax},
            {L"density", &Settings::density, .45, 1.55},
            {L"stars", &Settings::starRichness, .35, 1.65},
#define PUV_KEY_IMPL(id) L##id
#define PUV_CONTROL(page,id,label,low,high,initial) {PUV_KEY_IMPL(#id), &Settings::id, low, high},
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
#undef PUV_KEY_IMPL
        };

        // Preserve the decimal endpoints accepted by the portable format,
        // even where the closest float lies just outside the double range.
        double Portable(float value, const Field& field)
        {
            if (value == float(field.low)) return field.low;
            if (value == float(field.high)) return field.high;
            return value;
        }
        unsigned Integer(double value, unsigned high)
        {
            if (!(value >= 0 && value <= high) || std::floor(value) != value)
                throw winrt::hresult_invalid_argument();
            return static_cast<unsigned>(value);
        }
    }

    std::wstring Encode(const Settings& settings)
    {
        try {
            JsonObject file, values;
            file.SetNamedValue(L"format", JsonValue::CreateStringValue(format));
            file.SetNamedValue(L"version", JsonValue::CreateNumberValue(settings.quality == Quality::medium ? version : 3));
            for (const auto& field : fields) {
                const double value = Portable(settings.*field.member, field);
                if (!ValidControl(field.member, value, field.low, field.high)) return {};
                // Files store a multiplier. The slider uses hundredths relative to 1.
                const double stored = field.member == &Settings::dust
                    ? std::round((1.0 + value) * 100.0) / 100.0 : value;
                values.SetNamedValue(field.name, JsonValue::CreateNumberValue(stored));
            }
            values.SetNamedValue(L"quality", JsonValue::CreateNumberValue(int(settings.quality)));
            values.SetNamedValue(L"palette", JsonValue::CreateNumberValue(int(settings.palette)));
            values.SetNamedValue(L"autoFlight", JsonValue::CreateBooleanValue(settings.autoFlight));
            values.SetNamedValue(L"paused", JsonValue::CreateBooleanValue(settings.paused));
            values.SetNamedValue(L"vary", JsonValue::CreateBooleanValue(settings.vary));
            JsonArray colors;
            for (auto color : settings.colors) colors.Append(JsonValue::CreateNumberValue(color));
            values.SetNamedValue(L"colors", colors);
            file.SetNamedValue(L"settings", values);
            return std::wstring(file.Stringify());
        } catch (...) { return {}; }
    }

    std::wstring Export(const std::wstring& path, const Settings& settings)
    {
        try {
            const auto text = Encode(settings);
            if (text.empty()) return L"Invalid setting";
            const std::string bytes = winrt::to_string(text) + "\n";
            std::ofstream out(std::filesystem::path(path), std::ios::binary);
            out.write(bytes.data(), bytes.size());
            out.close();
            if (out) return {};
        } catch (...) {}
        return L"Could not export settings";
    }

    std::wstring Import(const std::wstring& path, Settings& settings)
    {
        try {
            std::ifstream in(std::filesystem::path(path), std::ios::binary | std::ios::ate);
            if (!in || in.tellg() <= 0) return L"Cannot read settings file";
            if (in.tellg() > limit) return L"Settings file too large";
            std::string bytes(size_t(in.tellg()), '\0');
            in.seekg(0);
            if (!in.read(bytes.data(), bytes.size())) return L"Cannot read settings file";
            if (bytes.starts_with("\xef\xbb\xbf")) bytes.erase(0, 3);
            return Decode(std::wstring(winrt::to_hstring(bytes)), settings);
        } catch (...) {
            return L"Invalid settings file";
        }
    }

    std::wstring Decode(const std::wstring& text, Settings& settings)
    {
        if (text.size() > size_t(limit)) return L"Settings file too large";
        try {
            const auto file = JsonObject::Parse(text);
            if (file.Size() != 3 || file.GetNamedString(L"format") != format)
                return L"Expected PUvniverse settings";
            const auto fileVersion = file.GetNamedNumber(L"version");
            if (fileVersion < 1 || fileVersion > version || std::floor(fileVersion) != fileVersion)
                return L"Incompatible version · use the same app version";
            const auto values = file.GetNamedObject(L"settings");
            const auto expected = 6 + std::ranges::count_if(fields, [fileVersion](const Field& field) {
                return Introduced(field.member) <= fileVersion;
            });
            if (values.Size() != expected) return L"Unknown or missing setting";
            Settings next = settings;
            for (const auto& field : fields) {
                if (Introduced(field.member) > fileVersion) {
                    next.*field.member = Settings{}.*field.member;
                    continue;
                }
                double value = values.GetNamedNumber(field.name);
                // Some v1 builds wrote the signed control directly. Preserve that
                // range and limit older multipliers to the nearest available step.
                if (field.member == &Settings::dust && value > field.high && value <= 2.0)
                    value = std::clamp((std::round(value * 100.0) - 100.0) / 100.0, field.low, field.high);
                value = LimitOldMeteorRate(field.member, value, field.high);
                if (!ValidControl(field.member, value, field.low, field.high))
                    return std::wstring(L"Invalid setting · ") + field.name;
                next.*field.member = static_cast<float>(value);
            }
            // The former automatic mode in version 4 resolves to Medium.
            next.quality = Quality(Integer(values.GetNamedNumber(L"quality"),
                unsigned(fileVersion >= 4 ? Quality::medium : Quality::astronomical)));
            next.palette = Palette(Integer(values.GetNamedNumber(L"palette"), unsigned(Palette::count) - 1));
            next.autoFlight = values.GetNamedBoolean(L"autoFlight");
            next.paused = values.GetNamedBoolean(L"paused");
            next.vary = values.GetNamedBoolean(L"vary");
            const auto colors = values.GetNamedArray(L"colors");
            if (colors.Size() != std::size(next.colors)) return L"Expected four colors";
            for (unsigned i = 0; i < colors.Size(); ++i)
                next.colors[i] = Integer(colors.GetNumberAt(i), 0xffffff);
            // Commit only once the entire file has passed validation.
            settings = next;
            return {};
        } catch (...) {
            return L"Invalid settings file";
        }
    }
}
