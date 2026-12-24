#pragma once
#include "Settings.h"
#include <string>

namespace star
{
    namespace preferences
    {
        std::wstring Encode(const Settings& settings);
        std::wstring Decode(const std::wstring& text, Settings& settings);
        std::wstring Export(const std::wstring& path, const Settings& settings);
        std::wstring Import(const std::wstring& path, Settings& settings);

        struct Colors {
            Palette palette;
            unsigned vary;
            unsigned rgb[4];
            explicit Colors(const Settings& s):palette(s.palette),vary(s.vary) {std::copy_n(s.colors,4,rgb);}
            void Apply(Settings& s) const {
                if(palette<Palette::nursery || palette>=Palette::count || vary>1 ||
                    std::any_of(rgb,rgb+4,[](auto color){return color>0xffffff;})) return;
                s.palette=palette; s.vary=vary!=0;
                std::copy_n(rgb,4,s.colors);
            }
        };
        inline bool ValidControl(float Settings::*member,double value,double low,double high)
        {
            const bool discrete = member == &Settings::telescope || member == &Settings::spectrum;
            return value >= low && value <= high && (!discrete || std::floor(value) == value);
        }
        inline double LimitOldMeteorRate(float Settings::*member, double value, double maximum)
        {
            return member == &Settings::meteors && value > maximum && value <= 3.0 ? maximum : value;
        }
    }
}
