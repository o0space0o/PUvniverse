#pragma once
#include "Settings.h"
#include <windows.h>
#include <array>
#include <cstddef>
#include <initializer_list>
#include <string>

namespace star
{
    namespace preferences
    {
        std::wstring Export(const std::wstring& path, const Settings& settings);
        std::wstring Import(const std::wstring& path, Settings& settings);

        constexpr wchar_t root[]=LR"(Software\PUvniverse)";
        template<class T> bool Read(const wchar_t* name,T& data,std::initializer_list<size_t> previousSizes={})
        {
            DWORD bytes=sizeof(T);
            return RegGetValueW(HKEY_CURRENT_USER,root,name,RRF_RT_REG_BINARY,nullptr,&data,&bytes)==ERROR_SUCCESS
                && (bytes==sizeof(T) || std::ranges::find(previousSizes,bytes)!=previousSizes.end());
        }
        template<class T> bool Write(const wchar_t* name,const T& data)
        {
            return RegSetKeyValueW(HKEY_CURRENT_USER,root,name,REG_BINARY,&data,sizeof(T))==ERROR_SUCCESS;
        }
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
        struct Controls {
#define PUV_CONTROL(page,id,label,low,high,initial) float id = float(initial);
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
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
        inline void Load(Settings& s)
        {
            Colors colors(s);
            if(Read(L"Palette",colors)) colors.Apply(s);
            Controls v{};
            // Only complete v1 and v2 records may be shorter. Appended controls retain their defaults.
            if(!Read(L"Controls 1",v,{offsetof(Controls,telescope),offsetof(Controls,milkyWay)})) return;
            // Older builds saved the original defaults even when the sliders
            // were never changed. Move that exact pair to the new defaults.
            if (v.meteors == 3.0f && v.flybyMatch == 1.0f)
            {
                v.meteors = Controls{}.meteors;
                v.flybyMatch = Controls{}.flybyMatch;
            }
#define PUV_CONTROL(page,id,label,low,high,initial) { \
                const double value = LimitOldMeteorRate(&Settings::id, v.id, float(high)); \
                if (ValidControl(&Settings::id, value, float(low), float(high))) s.id = float(value); \
            }
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
        }
        inline void Save(const Settings& s)
        {
            Controls v{};
#define PUV_CONTROL(page,id,label,low,high,initial) v.id=s.id;
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
            Write(L"Controls 1",v);
        }
    }
}
