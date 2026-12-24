#include "Preferences.h"
#include "Loading cursor.h"
#include <iomanip>
#include <shlobj.h>
#include "Interface.h"


#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <dwrite_1.h>
#include <numbers>
#include <random>
#include <shlwapi.h>
#include <commdlg.h>
#include <filesystem>
#include <fstream>
#pragma comment(lib,"comdlg32.lib")

using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr uint32_t kInk = 0xF2F6FF;
        constexpr uint32_t kInkSoft = 0xA4B3CE;
        constexpr uint32_t kCyan = 0x7FE4FF;
        constexpr uint32_t kViolet = 0x9C8BFF;
        constexpr uint32_t kPositive = 0x6FE3B4;
        constexpr uint32_t kMusicGold = 0xFFD58D;
        constexpr wchar_t kGenerateImageLabel[] = L"Generate 4K image ( F12 ).";

        // A delayed frame must not spend the rest of a menu transition.
        // Leave the flight, soundtrack and fixed-rate exports on their own clocks.
        constexpr float kMaxDeckStep = 1.f / 12.f;
        constexpr float kControlOrbitDuration = 0.80f;
        // The entire left deck fits the 540-DIP drag reserve, including
        // five queue entries, two rows of portals and the edit toolbar.
        constexpr float kToolGap = 8.f;
        constexpr float kToolHeight = 34.f;
        constexpr float kToolStride = kToolHeight + 10.f;
        constexpr float kPageLinks = 56.f;
        constexpr float kQueueStride = 38.f;
        constexpr float kQueueActions = 46.f;
        constexpr float kAlbumStride = 57.f;
        constexpr float kSongStride = 36.f;
        constexpr float kDeckInset = 19.f;
        constexpr float kPlaylistTools = 76.f;
        constexpr float kMovieActions = 233.f;

        std::wstring TrackTime(float duration)
        {
            if (!(duration>0.f)) return {};
            const int seconds = int(duration);
            wchar_t label[32]{};
            swprintf_s(label,L"%d:%02d",seconds/60,seconds%60);
            return label;
        }

        // Keep filenames legible without shrinking the type or hiding the
        // time and action columns. Preserve the final digits of long takes.
        ComPtr<IDWriteTextLayout> MusicLabel(Graphics& g, const wchar_t* text,
            IDWriteTextFormat* format, D2D1_RECT_F bounds)
        {
            const float width=bounds.right-bounds.left;
            const auto length=UINT32(wcslen(text));
            auto* factory=g.DWriteFactory();
            ComPtr<IDWriteTextLayout> layout;
            if (width<=0 || !length || FAILED(factory->CreateTextLayout(text,length,format,
                width,bounds.bottom-bounds.top,&layout))) return {};
            DWRITE_TEXT_METRICS metrics{};
            if (SUCCEEDED(layout->GetMetrics(&metrics)) && metrics.width>width) {
                DWRITE_TRIMMING trim{DWRITE_TRIMMING_GRANULARITY_CHARACTER,0,0};
                if (width>=96.f && length>7 && !IS_HIGH_SURROGATE(text[length-5]) &&
                    !IS_LOW_SURROGATE(text[length-5])) {
                    trim.delimiter=text[length-5];
                    trim.delimiterCount=UINT32(std::count(text+length-5,text+length,text[length-5]));
                }
                ComPtr<IDWriteInlineObject> ellipsis;
                if (SUCCEEDED(factory->CreateEllipsisTrimmingSign(format,&ellipsis)))
                    layout->SetTrimming(&trim,ellipsis.Get());
            }
            return layout;
        }
        constexpr float kRightWidth = 308.0f;
        enum Menu { Home, CameraPage, MusicPage, ElectronPage, VideoPage, ColorsPage, StarsPage, CloudsPage, OpticsPage, UniversePage };
        const wchar_t* const pageNames[] = {L"", L"Camera", L"Music", L"Electron", L"Video", L"Colors", L"Stars", L"Clouds", L"Optics", L"Universe"};
        constexpr int OptionLeaf(int page, int position)
        {
            // Gas and Dust have three and two controls. Distance starts at the sixth.
            if (page==CloudsPage) return position<3 ? 0 : position<5 ? 1 : 2;
            return position / (page==ElectronPage ? 3 : 4);
        }
        constexpr const wchar_t* sections[10][4] = {
            {},{L"Movement",L"Shortcuts"},{L"Queue",L"Manage",L"Saved",L"Packs"},{L"Sound",L"Motion",L"Energy"},
            {L"Movie",L"Previews"},{},{L"Starlight",L"Motion"},{L"Gas",L"Dust",L"Distance"},{L"Lens",L"Finish",L"Scope"},{}
        };
        constexpr const wchar_t* bandLabels[] = {L"Near IR",L"Mid IR",L"UV",L"X-ray"};
        constexpr const wchar_t* bandNames[] = {L"Near infrared",L"Mid infrared",L"Ultraviolet",L"X-ray"};
        constexpr int bandCount = int(std::size(bandLabels));
        static_assert(std::size(bandNames)==std::size(bandLabels));
        struct Option { int page; float Settings::*member; const wchar_t* name; float low, high, initial; };
        constexpr Option options[] = {
#define PUV_CONTROL(page,id,label,low,high,initial) {page##Page, &Settings::id, L##label, float(low), float(high), float(initial)},
#include "../Shared/Controls.inc"
#undef PUV_CONTROL
        };
        struct Lesson {
            int page, leaf;
            const wchar_t* name;
            const wchar_t* help;
            float Settings::*member;
            float low, high;
            enum Effect { none, autoFlight, palette, spread, moveMenu, games } effect;
        };
        constexpr int HomePage=Home,SkyPage=10,RoomPage=11;
        const auto tour=[] {
            std::vector<Lesson> sequence;
            auto section=[&](int page) {
                int i=0;
                for(const auto& item:options) if(item.page==page) {
                    const wchar_t* text=nullptr;
#define PUV_GUIDE(group,id,help) if(item.member==&Settings::id) text=L##help;
#include "../Shared/Guide.inc"
#undef PUV_GUIDE
                    sequence.push_back({page,OptionLeaf(page,i++),item.name,text,item.member,item.low,item.high,Lesson::none});
                }
            };
#define STEP_games nullptr,0,0,Lesson::games
#define STEP_moveMenu nullptr,0,0,Lesson::moveMenu
#define STEP_spread nullptr,0,0,Lesson::spread
#define STEP_none nullptr,0,0,Lesson::none
#define STEP_autoFlight nullptr,0,0,Lesson::autoFlight
#define STEP_palette nullptr,0,0,Lesson::palette
#define STEP_speed &Settings::flightSpeed,4,60,Lesson::none
#define STEP_fov &Settings::fieldOfView,kFovMin,kFovMax,Lesson::none
#define STEP_density &Settings::density,kDensityMin,kDensityMax,Lesson::none
#define STEP_stars &Settings::starRichness,kStarMin,kStarMax,Lesson::none
#define PUV_STEP(page,n,id,title,help) sequence.push_back({page##Page,n,L##title,L##help,STEP_##id});
#define PUV_SECTION(page) section(page##Page);
#include "../Shared/Tour.inc"
#undef PUV_SECTION
#undef PUV_STEP
#undef STEP_stars
#undef STEP_density
#undef STEP_fov
#undef STEP_speed
#undef STEP_palette
#undef STEP_autoFlight
#undef STEP_none
#undef STEP_spread
#undef STEP_moveMenu
#undef STEP_games
            return sequence;
        }();
        constexpr float kSliderRowStride = 64.0f;
        bool IsFlybyControl(float Settings::*member)
        {
            return member == &Settings::meteors || member == &Settings::flybyMatch;
        }

        // Both directions have the same sensitivity around zero. The upper
        // half gradually reaches the remaining range of the physical control.
        float FlybyValue(const Option& option, float adjustment)
        {
            if (adjustment >= 1.0f) return option.high;
            const float positive = std::max(0.0f, adjustment);
            return option.initial * (1.0f + adjustment)
                + (option.high - 2.0f * option.initial) * positive * positive;
        }

        float FlybyAdjustment(const Option& option, float value)
        {
            if (value <= option.low) return -1.0f;
            const float difference = value - option.initial;
            float adjustment = difference / option.initial;
            if (difference > 0.0f)
            {
                const float extra = option.high - 2.0f * option.initial;
                adjustment = 2.0f * difference / (option.initial +
                    std::sqrt(option.initial * option.initial + 4.0f * extra * difference));
            }
            // Reserve the left endpoint for a genuine Off, even on import.
            return std::clamp(std::round(adjustment * 100.0f), -99.0f, 100.0f) / 100.0f;
        }

        float ControlRowHeight(const Option& option)
        {
            if (option.member == &Settings::telescope) return 42.f;
            if (option.member == &Settings::spectrum) return 75.f;
            return kSliderRowStride + (option.member == &Settings::dust || IsFlybyControl(option.member) ? 12.0f : 0.0f);
        }

        float Clamp01(float v) { return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v); }
        float Lerp(float a, float b, float t) { return a + (b - a) * t; }

        D2D1_COLOR_F Rgba(uint32_t rgb, float alpha = 1.0f)
        {
            return D2D1::ColorF(
                static_cast<float>((rgb >> 16) & 0xFF) / 255.0f,
                static_cast<float>((rgb >> 8) & 0xFF) / 255.0f,
                static_cast<float>(rgb & 0xFF) / 255.0f,
                Clamp01(alpha));
        }

        D2D1_RECT_F Inset(const D2D1_RECT_F& r, float dx, float dy)
        {
            return D2D1::RectF(r.left + dx, r.top + dy, r.right - dx, r.bottom - dy);
        }

        bool Contains(const D2D1_RECT_F& r, float x, float y)
        {
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        }

        std::wstring FormatNumber(const wchar_t* pattern, float value)
        {
            wchar_t buffer[48];
            swprintf_s(buffer, pattern, value);
            return buffer;
        }

        D2D1_POINT_2F Polar(float cx, float cy, float radius, float angle)
        {
            return D2D1::Point2F(cx + std::cos(angle) * radius, cy + std::sin(angle) * radius);
        }
    }

    bool Interface::Initialize(HWND window, Graphics& graphics, std::wstring& error)
    {
        window_ = window;
        BOOL animation = TRUE;
        if (SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &animation, 0))
            particleMotion_ = animation != FALSE;
        asteroid_.rotating = particleMotion_;
        graphics_ = &graphics;
        music_.Catalog(musicPacks_.Playlist(),true);
        cachedTarget_ = nullptr;

        D2D1_STROKE_STYLE_PROPERTIES strokeProps = D2D1::StrokeStyleProperties(
            D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND,
            D2D1_LINE_JOIN_ROUND, 10.0f, D2D1_DASH_STYLE_SOLID, 0.0f);
        HRESULT hr = graphics.D2DFactory()->CreateStrokeStyle(&strokeProps, nullptr, 0, &roundStroke_);
        if (FAILED(hr)) { error = L"Interface stroke style creation failed."; return false; }

        auto createFormat = [&](const wchar_t* family, float size, DWRITE_FONT_WEIGHT weight,
            DWRITE_TEXT_ALIGNMENT alignment, DWRITE_PARAGRAPH_ALIGNMENT paragraph, ComPtr<IDWriteTextFormat>& format) -> bool
        {
            HRESULT result = graphics.DWriteFactory()->CreateTextFormat(family, graphics.FontCollection(), weight, DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL, size, L"en-us", &format);
            if (FAILED(result)) return false;
            format->SetTextAlignment(alignment);
            format->SetParagraphAlignment(paragraph);
            format->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            const DWRITE_TRIMMING trimming{ DWRITE_TRIMMING_GRANULARITY_NONE, 0, 0 };
            format->SetTrimming(&trimming, nullptr);
            return true;
        };

        const wchar_t *display=L"Oxanium", *text=display, *mono=display;
        bool ok = true;
        ok = ok && createFormat(display, 14.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, brandFormat_);
        ok = ok && createFormat(display, 14.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, panelTitleFormat_);
        ok = ok && createFormat(text, 12.5f, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, labelFormat_);
        ok = ok && createFormat(mono, 11.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, valueFormat_);
        ok = ok && createFormat(text, 11.5f, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, smallFormat_);
        ok = ok && createFormat(mono, 11.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, keyFormat_);
        ok = ok && createFormat(text, 11.8f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, segmentFormat_);
        ok = ok && createFormat(text, 12.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, buttonFormat_);
        ok = ok && createFormat(text, 12.0f, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, ghostFormat_);
        ok = ok && createFormat(text, 12.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, toastFormat_);
        ok = ok && createFormat(text, 11.0f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, tooltipFormat_);
        if (!ok)
        {
            error = L"DirectWrite text format creation failed.";
            return false;
        }
        // Shape these short labels once. Their contours reuse the same glyph positions.
        constexpr const wchar_t* labels[] = {L"Off", L"One", L"All"};
        for (size_t i = 0; i < std::size(labels); ++i) {
            ComPtr<IDWriteTextLayout1> layout;
            if (FAILED(graphics.DWriteFactory()->CreateTextLayout(labels[i], 3, buttonFormat_.Get(),
                    29.f, 20.f, &repeatLabels_[i])) ||
                FAILED(repeatLabels_[i].As(&layout)) ||
                FAILED(layout->SetCharacterSpacing(.45f, .45f, 0.f, {0, 3}))) {
                error = L"Music repeat label creation failed.";
                return false;
            }
        }
        return true;
    }

    void Interface::ReleaseTarget()
    {
        labels_ = {};
        nextLabel_ = 0;
        smoke_.Reset();
        for(auto& mask:shades_) mask.Reset();
        chillzone_.ReleaseTarget();
        lesson_.ReleaseTarget();
        brushes_.clear();
        cachedTarget_ = nullptr;
    }

    void Interface::Shutdown()
    {
        clip_.Cancel();
        movie_.Stop();
        music_.Shutdown();
        chillzone_.Shutdown();
        lesson_.Shutdown();
        ReleaseTarget();
        roundStroke_.Reset();
        brandFormat_.Reset();
        panelTitleFormat_.Reset();
        labelFormat_.Reset();
        valueFormat_.Reset();
        smallFormat_.Reset();
        keyFormat_.Reset();
        segmentFormat_.Reset();
        for (auto& label : repeatLabels_) label.Reset();
        buttonFormat_.Reset();
        ghostFormat_.Reset();
        toastFormat_.Reset();
        tooltipFormat_.Reset();
        graphics_ = nullptr;
    }

    void Interface::ClearTargetCacheIfNeeded(ID2D1RenderTarget* target)
    {
        // Color picking creates many distinct brushes. Evict only between frames,
        // before any draw operation can hold a pointer into this cache.
        constexpr size_t maxCachedBrushes = 4096;
        if (cachedTarget_ == target && brushes_.size() <= maxCachedBrushes) return;
        cachedTarget_ = target;
        brushes_.clear();
    }

    ID2D1SolidColorBrush* Interface::Brush(ID2D1RenderTarget* rt, const D2D1_COLOR_F& color)
    {
        const uint32_t r = static_cast<uint32_t>(Clamp01(color.r) * 255.0f + 0.5f);
        const uint32_t g = static_cast<uint32_t>(Clamp01(color.g) * 255.0f + 0.5f);
        const uint32_t b = static_cast<uint32_t>(Clamp01(color.b) * 255.0f + 0.5f);
        const uint32_t a = static_cast<uint32_t>(Clamp01(color.a) * 255.0f + 0.5f);
        const uint32_t key = (a << 24) | (r << 16) | (g << 8) | b;
        auto it = brushes_.find(key);
        if (it != brushes_.end()) return it->second.Get();

        ComPtr<ID2D1SolidColorBrush> brush;
        if (FAILED(rt->CreateSolidColorBrush(color, &brush))) return nullptr;
        ID2D1SolidColorBrush* raw = brush.Get();
        brushes_.emplace(key, std::move(brush));
        return raw;
    }

    ID2D1SolidColorBrush* Interface::ColorBrush(ID2D1RenderTarget* rt, uint32_t rgb, float alpha)
    {
        return Brush(rt, Rgba(rgb, alpha));
    }

    void Interface::FillRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color)
    {
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (!brush) return;
        const float maxRadius = std::min(rect.right - rect.left, rect.bottom - rect.top) * 0.5f;
        rt->FillRoundedRectangle(D2D1::RoundedRect(rect, std::min(radius, maxRadius), std::min(radius, maxRadius)), brush);
    }

    void Interface::StrokeRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color, float width)
    {
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (!brush) return;
        rt->DrawRoundedRectangle(D2D1::RoundedRect(rect, radius, radius), brush, width);
    }

    ComPtr<IDWriteTextLayout> Interface::LayoutText(Graphics& graphics, std::wstring_view text,
        IDWriteTextFormat* format, float width, float height)
    {
        // Formats are immutable for this interface. Origins, ink and particle
        // motion change independently of the exact layout box in DIPs.
        const bool cacheable = text.size() <= 96;
        if (cacheable) {
            for (const auto& entry : labels_) {
                if (entry.format == format && entry.width == width && entry.height == height && entry.text == text)
                    return entry.layout;
            }
        }
        ComPtr<IDWriteTextLayout> layout;
        if (FAILED(graphics.DWriteFactory()->CreateTextLayout(text.data(), UINT32(text.size()), format,
            width, height, &layout))) return {};
        if (cacheable) {
            auto& entry = labels_[nextLabel_];
            entry.text = text;
            entry.format = format;
            entry.width = width;
            entry.height = height;
            entry.layout = layout;
            nextLabel_ = (nextLabel_ + 1) % labels_.size();
        }
        return layout;
    }

    void Interface::DrawText(ID2D1RenderTarget* rt, const wchar_t* text, IDWriteTextFormat* format, const D2D1_RECT_F& rect, uint32_t rgb, float alpha)
    {
        if (!format || !text || !*text || alpha <= 0 || rect.right <= rect.left || rect.bottom <= rect.top) return;
        auto layout = LayoutText(*graphics_, text, format, rect.right - rect.left, rect.bottom - rect.top);
        if (!layout) return;
        const float radius = format == brandFormat_.Get() || format == panelTitleFormat_.Get() ? 1.2f : .95f;
        DrawOutlinedText(rt, layout.Get(), {rect.left, rect.top}, rgb, alpha, radius);
    }

    void Interface::DrawOutlinedText(ID2D1RenderTarget* rt, IDWriteTextLayout* layout, D2D1_POINT_2F origin,
        uint32_t rgb, float alpha, float radius)
    {
        // Shape once. Offset the same glyphs in the mask so the contour follows
        // the letters through DPI changes and particle transitions.
        const auto options = static_cast<D2D1_DRAW_TEXT_OPTIONS>(D2D1_DRAW_TEXT_OPTIONS_CLIP | D2D1_DRAW_TEXT_OPTIONS_NO_SNAP);
        if (auto* black = ColorBrush(rt, 0x000000, alpha * alpha)) {
            constexpr D2D1_POINT_2F offsets[] = {
                {-1, 0}, {1, 0}, {0, -1}, {0, 1},
                {-.707f, -.707f}, {.707f, -.707f}, {-.707f, .707f}, {.707f, .707f}
            };
            const int count = radius > 1 ? 8 : 4;
            for (int i = 0; i < count; ++i) {
                const auto p = offsets[i];
                rt->DrawTextLayout({origin.x + radius * p.x, origin.y + radius * p.y}, layout, black, options);
            }
        }
        if (auto* fill = ColorBrush(rt, rgb, alpha))
            rt->DrawTextLayout(origin, layout, fill, options);
    }

    void Interface::MeasureText(Graphics& graphics, const wchar_t* text, IDWriteTextFormat* format, float maxWidth, float& width, float& height)
    {
        width = 0.0f;
        height = 0.0f;
        auto layout = LayoutText(graphics, text, format, maxWidth, 1000.f);
        if (!layout) return;
        DWRITE_TEXT_METRICS metrics{};
        if (SUCCEEDED(layout->GetMetrics(&metrics)))
        {
            width = metrics.widthIncludingTrailingWhitespace;
            height = metrics.height;
        }
    }

    void Interface::AddWidget(int id, WidgetType type, const D2D1_RECT_F& rect)
    {
        widgets_.push_back(Widget{ id, type, rect });
    }

    int Interface::HitTestWidget(float x, float y) const
    {
        for (auto it = widgets_.rbegin(); it != widgets_.rend(); ++it)
        {
            if (Contains(it->rect, x, y)) return it->id;
        }
        if (asteroid_.open && asteroid_.shown && !menuPhase_ && asteroid_.travel>=1 &&
            asteroid_.page && asteroid_.query.empty() &&
            !quick_ && asteroid_.stage.right > asteroid_.stage.left && Contains(asteroid_.stage,x,y))
            return kAsteroidDrag;
        return 0;
    }

    const Interface::Widget* Interface::FindWidget(int id) const
    {
        for (const Widget& widget : widgets_)
        {
            if (widget.id == id) return &widget;
        }
        return nullptr;
    }

    void Interface::BeginFrame(const UiFrame& frame, const Settings& settings)
    {
        dpiScale_ = std::max(frame.dpiScale, 0.5f);
        viewWidth_ = static_cast<float>(frame.pixelWidth) / dpiScale_;
        viewHeight_ = static_cast<float>(frame.pixelHeight) / dpiScale_;
        fullscreen_ = frame.fullscreen;
        maximized_ = frame.maximized;
        titleBarVisible_ = !gamesPlaying_ && (!settings.hideInterface || !frame.fullscreen || (pointY_ >= 0.0f && pointY_ < 92.0f));
        widgets_.clear();
        chromeRects_.clear();
        tooltipActive_ = false;
        if (!titleBarVisible_)
        {
            hotTitleId_ = 0;
        }
        if (!titleBarVisible_ && ((hotId_ >= kIdClose && hotId_ <= kIdUniverse) || hotId_ == kIdMiniGames))
        {
            hotId_ = 0;
        }
    }

    void Interface::Draw(Graphics& graphics, Settings& settings, const UiFrame& frame, float deltaTime)
    {
        ID2D1RenderTarget* rt = graphics.D2DTarget();
        if (!rt) return;
        ClearTargetCacheIfNeeded(rt);
        if(movie_.worker.valid() && movie_.worker.wait_for(std::chrono::seconds(0))==std::future_status::ready) {
            auto result=movie_.worker.get();
            movie_.completed=movie_.total=0;
            ShowToast(result.empty()?L"MP4 saved":result,result.empty());
        }
        if (!recordingScene_ && !capturedId_ && !Guiding() && navigation_[0].elapsed>=1.f &&
            (waitingForCatalog_ || musicPacks_.Syncing())) {
            const bool changed=musicPacks_.PollCatalog();
            if (!musicPacks_.Syncing()) {
                music_.Catalog(musicPacks_.Playlist(),waitingForCatalog_);
                if (changed) {
                    auto& nav=navigation_[0];
                    nav.nextAlbum=nav.nextSong=album_=songFocus_=confirmPack_=-1;
                    packPage_=trackPage_=nav.resultOffset=0;
                    nav.matches.clear();
                    nav.indexedQuery.clear();
                    keyFocus_=0;
                }
                waitingForCatalog_=false;
                if (playAfterSync_ && music_.Count()) music_.Play();
                playAfterSync_=false;
            }
        }
        MusicPacks::Result pack;
        if (musicPacks_.Finish(pack)) {
            if (pack.success && !pack.tracks.empty()) {
                const bool added=music_.AddVerifiedTracks(std::move(pack.tracks));
                if (pack.supported)
                    ShowToast(added ? L"Pack saved in Music · Open folder" : L"Pack saved · Queue is full",true);
                else ShowToast(added ? L"Download ready · added to queue" : L"Make room in your queue first",added);
            } else if (pack.supported) ShowToast(L"Purchase saved · Select Support & download to retry",false);
            else ShowToast(pack.message,pack.success);
        }
        buttonStep_ = std::clamp(deltaTime, 0.f, .05f);
        if (Inspecting()) UpdateInspection(settings, deltaTime);
        BeginFrame(frame, settings);
        aimTime_=std::max(0.f,aimTime_-deltaTime);
        if (clip_.Active()) clip_.Tick(*this);
        if (!recordingScene_) music_.Update(deltaTime, !settings.hideInterface && particleMotion_, capturedId_ == kIdMusicSeek);
        if (gamesPlaying_ || gamesOpacity_ <= 0.f) {
            // The game draws its own HUD over the live scene. Keep the native clocks running.
            orbit_.Advance(deltaTime,music_,particleMotion_,settings);
            if (particleMotion_) particleTime_ = std::fmod(particleTime_ + deltaTime, 4096.0f);
            return;
        }

        rt->BeginDraw();
        rt->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));
        rt->SetTransform(D2D1::Matrix3x2F::Scale(dpiScale_, dpiScale_));
        rt->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);

        MenuTravel menu;
        D2D1_RECT_F electron{};
        if (settings.hideInterface)
        {
            wantRoom_ = showingRoom_ = false;
            menuPhase_ = gamesOverlay_ ? 1.f : 0.f;
            asteroid_.shown = asteroid_.open;
            asteroid_.transferring = false;
            controlOrbit_.age = kControlOrbitDuration;
            chillzone_.Close();
        }
        const bool viewer=Viewing();
        if (viewer) titleBarVisible_=false;
        if (titleBarVisible_)
        {
            DrawTitleBar(rt, settings, deltaTime);
        }
        if (viewer) {
            quick_=false;
            if(chillzone_.Draw(rt,{0,0,viewWidth_,viewHeight_},dpiScale_,settings.overlayOpacity,settings.portalSpeed,fullscreen_))
                chillzone_.Decorate(menu);
        } else if (!settings.hideInterface) {
            const float pace = settings.portalSpeed;
            const float step = particleMotion_ && pace>0 ?
                std::min(kMaxDeckStep, deltaTime * pace / .44f) : 1.f;
            const bool departing = !Guiding() && (gamesOverlay_ || wantRoom_ != showingRoom_ || asteroid_.open != asteroid_.shown);
            if (departing && !(gamesOverlay_ && menuPhase_ >= 1.f)) {
                menuPhase_ = std::min(1.f, menuPhase_ + step);
                if (menuPhase_ >= 1.f) {
                    showingRoom_ = wantRoom_;
                    asteroid_.shown = asteroid_.open;
                    if (!gamesOverlay_ && (!particleMotion_ || !pace)) menuPhase_ = 0;
                    if (!showingRoom_) chillzone_.Close();
                }
            }
            const bool folded = gamesOverlay_ && menuPhase_ >= 1.f;
            const bool roomActive=Guiding()?demoRoom_>=-1:showingRoom_ && !folded;
            auto& panel=Guiding()?lesson_:chillzone_;
            const float gx=GutterX(), gy=GutterY();
            const float roomWidth=std::min(434.f,viewWidth_/2-gx-152);
            const float flightWidth=kLeftWidth+std::clamp(viewWidth_*.5f-480,0.f,36.f);
            const bool grid=roomActive && panel.Grid();
            const bool cover=grid && viewWidth_-2*gx-roomWidth-16-flightWidth<425;
            gridShown_=grid && !cover;
            const bool drawLeft=!cover && (!Guiding() || tour[tourStep_].page<ColorsPage);
            if(drawLeft) DrawPage(graphics, rt, settings, frame, deltaTime, 0, menu);
            bool waiting=false;
            if (roomActive) {
                const auto room=D2D1::RectF(gx+12,gy+48,viewWidth_,viewHeight_-gy);
                const float edge=drawLeft?docks_[0].bounds.right:Guiding()?gx+350:0;
                lessonReady_=panel.Draw(rt,room,dpiScale_,settings.overlayOpacity,Guiding() && settings.portalSpeed>0 ? std::max(1.f,settings.portalSpeed) : settings.portalSpeed,fullscreen_,edge,gx);
                if(lessonReady_) {
                    panel.Decorate(menu);
                    chromeRects_.push_back(panel.Bounds());
                } else {
                    waiting=!panel.Failed();
                    DrawText(rt,waiting?L"Opening Chillzone…":L"Chillzone requires WebView2",
                        panelTitleFormat_.Get(),{room.right-gx-290,gy+80,room.right-gx,gy+120},kCyan);
                }
            } else if (!folded && (!Guiding() || tour[tourStep_].page>=ColorsPage)) {
                const size_t count=widgets_.size();
                if (asteroid_.shown && !Guiding()) DrawInspection(rt,menu,settings,deltaTime);
                else DrawPage(graphics,rt,settings,frame,deltaTime,1,menu);
                if (menuPhase_>0 && (departing || menuPhase_>step)) widgets_.resize(count);
            }
            if (!departing && !waiting) menuPhase_ = std::max(0.f, menuPhase_ - step);
            if (!Guiding() && !folded && menuPhase_>0 && !waiting) {
                const auto* icon=FindWidget(asteroid_.transferring?kIdMiniGames:showingRoom_?kIdChillzone:kIdUniverse);
                const auto bounds=showingRoom_?panel.Bounds():docks_[1].bounds;
                const float anchor=icon ? (icon->rect.left+icon->rect.right)*.5f : (bounds.left+bounds.right)*.5f;
                menu.portals[1]=menu.portals[2]={};
                menu.pages[1]={};
                if (asteroid_.transferring) {
                    auto& field=menu.portals[1];
                    field.bounds=bounds;
                    field.well=anchor;
                    field.wellY=32;
                    field.phase=departing ? menuPhase_ : -menuPhase_;
                    field.direction=1;
                } else {
                    menu.bounds=bounds;
                    menu.icon={anchor,32};
                    menu.progress=menuPhase_;
                    menu.chillzone=showingRoom_;
                    // A detached camera grid travels to the same icon without
                    // sweeping the empty space or the flight deck into it.
                    const auto area=panel.GridBounds();
                    if (grid && area.right>area.left && area.bottom>area.top) {
                        auto& field=menu.portals[2];
                        field.bounds=area;
                        field.well=anchor;
                        field.wellY=32;
                        field.phase=menuPhase_;
                        field.direction=.5f;
                        std::fill_n(menu.fixedViews,12,D2D1_RECT_F{});
                    }
                }
            }
            if (!gamesOverlay_ && !menuPhase_) asteroid_.transferring=false;
            orbit_.Advance(deltaTime,music_,particleMotion_,settings);
            electron=DrawMusic(rt,deltaTime);
            if (recordingScene_ && !movie_.electron) electron={};
        }
        if (asteroid_.shown && !Guiding()) DrawAsteroid(menu,rt,settings.hideInterface);
        if (Guiding()) {
            DrawGuide(graphics,rt,settings,deltaTime);
            GuideTravel(menu,demoRoom_>=-1);
        } else if (!Inspecting() && !viewer && !settings.hideInterface && menuPhase_==0) GuideTravel(menu,showingRoom_);
        if (!viewer) DrawControlOrbit(rt,deltaTime);
        if (!recordingScene_ && !viewer) {
            DrawToast(rt,deltaTime,settings);
            if (!Guiding() && !startingGuide_) DrawTooltip(graphics,rt,settings.overlayOpacity);

            if(quick_) DrawQuick(rt,settings);
            if(const auto* active=FindWidget(keyFocus_))
                StrokeRounded(rt,Inset(active->rect,1,1),8,Rgba(kCyan,.85f),1.3f);
        }

        if (chillzone_.Permission() != Chillzone::Device::none) DrawPermission(rt);
        else {
            permissionDown_ = permissionHot_ = -1;
            permissionFocus_ = 0;
        }
        rt->SetTransform(D2D1::Matrix3x2F::Identity());
        const HRESULT hr = rt->EndDraw();
        if (hr == D2DERR_RECREATE_TARGET)
        {
            ReleaseTarget();
        }
        if (SUCCEEDED(hr))
        {
            if (particleMotion_) particleTime_ = std::fmod(particleTime_ + deltaTime, 4096.0f);
            graphics.DrawParticleInterface(dpiScale_, particleTime_, menu, electron, orbit_.electronFrame_, gamesOpacity_);
        }
    }

    Settings Interface::GuideDefaults(const Settings& live) const
    {
        // Preferences belong to the tour. The simulation clock belongs to the flight.
        auto saved=*beforeTour_;
        saved.cloudTime=live.cloudTime;
        return saved;
    }

    void Interface::EndGuide(Settings& settings,bool immediate)
    {
        startingGuide_=false;
        if (!Guiding()) {transferPhase_=0;return;}
        if (!immediate && particleMotion_ && guideWave_>0 && tour[tourStep_].member) {
            // Leave a moving lens or slider on screen until its normal return finishes.
            if (pendingStep_<0) {
                returnTime_=0;
                returnWave_=guideWave_;
            }
            pendingStep_=int(tour.size());
            transferPhase_=0;
            transferSides_=0;
            return;
        }
        settings=GuideDefaults(settings);
        clip_.Cancel();
        demoMove_=0;
        beforeTour_.reset();
        std::copy_n(restoreMenu_,2,navigation_);
        demoRoom_=-2;
        lesson_.Close();
        hotId_=capturedId_=0;
        controlOrbit_.age=kControlOrbitDuration;
        pendingStep_=-1;
        transferSides_=tour[tourStep_].page<ColorsPage?2:1;
        transferPhase_=particleMotion_ && settings.portalSpeed>0 ? -1.f : 0.f;
    }

    void Interface::Visit(int index, Settings& s)
    {
        if (pendingStep_==int(tour.size())) return;
        index=std::max(0,index);
        if (index>=int(tour.size())) { EndGuide(s); return; }
        if (!Guiding()) {
            beforeTour_=s;
            std::copy_n(navigation_,2,restoreMenu_);
            navigation_[0].query.clear();
            navigation_[1].query.clear();
            holdTour_=!particleMotion_;
            editing_=-1;
            quick_=false;
            menuPhase_=0;
            EnterStep(index,s);
            // The guide card arrives on the side opposite the active controls.
            if (!recordingScene_ && particleMotion_ && s.portalSpeed>0) {
                transferSides_=tour[index].page<ColorsPage?2:1;
                transferPhase_=-1;
            }
            return;
        }
        if (!particleMotion_ || recordingScene_) {
            pendingStep_=-1;
            transferPhase_=0;
            EnterStep(index,s);
            return;
        }
        if (pendingStep_<0) {
            returnTime_=0;
            returnWave_=guideWave_;
            transferPhase_=0;
        }
        pendingStep_=index;
        const auto page=tour[index].page;
        const auto current=tour[tourStep_].page;
        const bool changedSide=(page<ColorsPage)!=(current<ColorsPage);
        const bool changedRoom=(page==RoomPage)!=(current==RoomPage);
        transferSides_=s.portalSpeed<=0 ? 0 : changedSide ? 3 : changedRoom ? 2 : 0;
        if (!transferSides_ && !returnWave_) EnterStep(index,s);
    }

    void Interface::EnterStep(int index, Settings& s)
    {
        s=GuideDefaults(s);
        s.hideInterface=false;
        pendingStep_=-1;
        demoMove_=guideWave_=tourTime_=0;
        controlOrbit_.age=kControlOrbitDuration;
        tourStep_=index;
        const auto& step=tour[index];
        const bool wasRoom=demoRoom_>=-1;
        demoRoom_=step.page==RoomPage?step.leaf:-2;
        if (demoRoom_>=-1) {
            if (!wasRoom) lessonReady_=false;
            lesson_.Open(window_,demoRoom_);
            return;
        }
        lesson_.Close();
        const int page=step.page==SkyPage?Home:step.page;
        const int side=step.page>=ColorsPage;
        auto& nav=navigation_[side];
        if (nav.elapsed<1 && nav.target==page && nav.nextLeaf==step.leaf && !recordingScene_) return;
        nav.elapsed=1;
        nav.swapped=true;
        nav.target=nav.page;
        nav.nextLeaf=nav.leaf[nav.page];
        if (nav.page==page && nav.nextLeaf==step.leaf) return;
        if ((recordingScene_ && !animateLessonChange_) || transferPhase_>0 || !particleMotion_) {
            nav.page=nav.target=page;
            nav.leaf[page]=nav.nextLeaf=step.leaf;
        } else {
            const bool subpage=page==nav.page;
            Navigate(side,page,step.leaf);
            if (subpage) {nav.level=1;nav.link=step.leaf;}
        }
    }

    void Interface::ApplyLesson(Settings& s, float wave)
    {
        const auto& step=tour[tourStep_];
        const auto& saved=*beforeTour_;
        guideWave_=step.member || (step.effect!=Lesson::none && step.effect!=Lesson::games) ? wave : 0.f;
        if (step.effect==Lesson::moveMenu) demoMove_=wave;
        if (step.effect==Lesson::spread) lesson_.Spread(wave>.24f);
        // Discrete choices bypass the slider path. Restore the complete preset on early exit.
        if (step.member==&Settings::telescope || step.member==&Settings::spectrum) {
            const bool toggle=step.member==&Settings::telescope;
            const bool preview=toggle ? wave>.2f : wave>0;
            s.telescope=preview ? float(!toggle || saved.telescope<.5f) : saved.telescope;
            s.spectralMix=preview && saved.spectralMix==0 ? 1.f : saved.spectralMix;
            const int band=particleMotion_ ? std::clamp(int((tourTime_-.82f)*bandCount/4.3f),0,bandCount-1)
                                           : (int(saved.spectrum)+1)%bandCount;
            s.spectrum=preview && !toggle ? float(band) : saved.spectrum;
            return;
        }
        if (step.member==&Settings::spectralMix) s.telescope=wave>0 ? 1.f : saved.telescope;
        if (step.member==&Settings::coreLight && saved.milkyWay==0.f) s.milkyWay=wave;
        if (step.member) {
            int id=step.member==&Settings::flightSpeed?kIdSpeed:step.member==&Settings::fieldOfView?kIdFieldOfView:
                   step.member==&Settings::density?kIdDensity:step.member==&Settings::starRichness?kIdStars:0;
            for (int i=0;!id && i<int(std::size(options));++i)
                if (options[i].member==step.member) id=optionId+i;
            const float base=saved.*step.member;
            const float start=GetSliderNormalized(id,saved);
            const float value=Lerp(start,start>.6f?.19f:.84f,wave);
            if (const auto* widget=FindWidget(id); widget && !quick_) MoveSlider(*widget,value,s);
            else SetSliderNormalized(id,value,s);
            if (!wave) s.*step.member=base;
        } else if (step.effect==Lesson::palette) s.palette=wave>.73f?Palette::glacier:wave>.25f?Palette::deepBlue:saved.palette;
    }

    void Interface::UpdateGuide(Settings& s, float dt)
    {
        if (!Guiding() && !startingGuide_ && !transferPhase_) return;
        const float pace=particleMotion_ && s.portalSpeed>0 ? std::max(1.f,s.portalSpeed) : 0.f;
        if (startingGuide_) {
            if (gamesOverlay_) return;
            transferPhase_=pace ? Clamp01(transferPhase_+dt*pace/.34f) : 1.f;
            if (transferPhase_>=1) {
                startingGuide_=false;
                transferPhase_=0;
                Visit(0,s);
            }
            return;
        }
        const bool waiting=demoRoom_>=-1 && !lessonReady_ && !lesson_.Failed();
        if (transferPhase_<0 && !waiting) transferPhase_=pace?std::min(0.f,transferPhase_+dt*pace/.34f):0.f;
        if (!Guiding()) return;
        if (pendingStep_>=0) {
            returnTime_+=dt;
            const float t=particleMotion_?Clamp01(returnTime_/.25f):1.f;
            const auto& lesson=tour[tourStep_];
            if (returnWave_>0) {
                const bool smooth=lesson.member || lesson.effect==Lesson::moveMenu;
                ApplyLesson(s,smooth?returnWave_*(1-t*t*(3-2*t)):0);
            }
            if (transferSides_ && pace) transferPhase_=Clamp01(returnTime_*pace/.34f);
            if ((returnWave_ && t<1) || (transferSides_ && pace && transferPhase_<1)) return;
            if (pendingStep_==int(tour.size())) {EndGuide(s,true);return;}
            EnterStep(pendingStep_,s);
            transferPhase_=transferSides_ && pace ? -1.f : 0.f;
            return;
        }
        if (waiting && !recordingScene_) return;
        if (!holdTour_) tourTime_+=dt;
        if (tourTime_>=5.6f) {Visit(tourStep_+1,s);return;}
        if (!recordingScene_ && holdTour_) return;
        if (tourTime_<.82f && !recordingScene_) return;
        const float wave=std::sin(Clamp01((tourTime_-.82f)/4.3f)*std::numbers::pi_v<float>);
        ApplyLesson(s,particleMotion_?(tourTime_>=5.12f?0.f:wave*wave):float(tourTime_>=1.6f && tourTime_<4.2f));
    }

    void Interface::GuideTravel(MenuTravel& menu,bool room)
    {
        if (transferPhase_==0 || !particleMotion_ || recordingScene_) return;
        const int side=tour[tourStep_].page>=ColorsPage;
        const auto* guide=FindWidget(kIdGuide);
        if (!guide) return;
        const float x=side?GutterX()+16:viewWidth_-GutterX()-350;
        const float y=GutterY()+64;
        for(int i=0;i<2;++i) {
            if (!(transferSides_ & (1<<i))) continue;
            auto rect=docks_[i].bounds;
            if (Guiding() && i!=side) rect=D2D1::RectF(x,y,x+334,y+164);
            else if (room && i==1) rect=Guiding()?lesson_.Bounds():chillzone_.Bounds();
            if(rect.right<=rect.left || rect.bottom<=rect.top) continue;
            auto& field=menu.portals[i];
            field={};
            field.bounds=Inset(rect,-2,-2);
            field.well=(guide->rect.left+guide->rect.right)*.5f;
            field.wellY=(guide->rect.top+guide->rect.bottom)*.5f;
            field.phase=transferPhase_;
            field.direction=i?1.f:-1.f;
            menu.pages[i]={};
        }
    }

    void Interface::DrawGuide(Graphics& g,ID2D1RenderTarget* rt,Settings& s,float dt)
    {
        const auto& step=tour[tourStep_];
        const float x=step.page>=ColorsPage?GutterX()+16:viewWidth_-GutterX()-350;
        const float y=GutterY()+64,alpha=std::min(.99f,s.overlayOpacity+.4f);
        const auto box=D2D1::RectF(x,y,x+334,y+(recordingScene_?120:164));
        FillRounded(rt,box,16,Rgba(0x071426,alpha));
        Smoke(rt,box,.44f,143);
        StrokeRounded(rt,box,16,Rgba(0x92e9ff,.43f));
        auto title=std::wstring(step.name)+L"   ·   "+std::to_wstring(tourStep_+1)+L" / "+std::to_wstring(tour.size());
        DrawText(rt,title.c_str(),toastFormat_.Get(),{x+15,y+11,x+319,y+35},kCyan);
        std::wstring msg=step.help;
        for(int i=0;i<3 && !msg.empty();++i) {
            auto pos=msg.size()>49?msg.rfind(L' ',49):msg.size();
            if(pos==std::wstring::npos) pos=49;
            const float top=y+39+16.f*i;
            DrawText(rt,msg.substr(0,pos).c_str(),smallFormat_.Get(),{x+15,top,x+319,top+17},kInk);
            msg.erase(0,pos+1);
        }
        float progress=clip_.Active()?clip_.Progress():Clamp01(tourTime_/5.6f);
        FillRounded(rt,{x+15,y+100,x+319,y+103},1.5f,Rgba(kInkSoft,.3f));
        if(progress>0) FillRounded(rt,{x+15,y+100,x+15+304*progress,y+103},1.5f,Rgba(kCyan));
        if(recordingScene_) return;
        if(clip_.Active()) {
            auto text=FormatNumber(L"Recording 4K · %.0f%% · Cancel",progress*100);
            DrawButton(g,rt,654,{x+15,y+118,x+319,y+149},text.c_str(),true,0,alpha);
            return;
        }
        const wchar_t* actions[]={L"Back",holdTour_?L"Play":L"Pause",tourStep_+1==int(tour.size())?L"Finish":L"Next",L"Exit",L"Record 4K"};
        for(int i=0;i<5;++i){
            float left=x+15+i*53;
            DrawButton(g,rt,650+i,{left,y+118,i==4?x+319:left+47,y+149},actions[i],i==4,0,alpha);
        }
    }

    void Interface::StartControlOrbit(D2D1_POINT_2F from, D2D1_POINT_2F to, bool warm)
    {
        if (!particleMotion_) return;
        const auto& prior = controlOrbit_;
        const bool continuing = prior.age < kControlOrbitDuration &&
            std::abs(prior.to.x - from.x) < 0.25f && std::abs(prior.to.y - from.y) < 0.25f;
        if (continuing)
        {
            const float remainder = 1.0f - Clamp01(prior.age / kControlOrbitDuration);
            from.x = Lerp(prior.from.x, prior.to.x, 1.0f - remainder * remainder * remainder);
        }
        controlOrbit_ = { from, to, continuing ? 0.042f : 0.0f, warm };
    }

    void Interface::DrawControlOrbit(ID2D1RenderTarget* rt, float deltaTime)
    {
        auto& orbit = controlOrbit_;
        if (orbit.age >= kControlOrbitDuration) return;
        orbit.age += deltaTime;
        const float t = Clamp01(orbit.age / kControlOrbitDuration);
        const float out = 1.0f - t;
        const float fade = std::min(t * 15.0f, 1.0f) * out * out;
        const float travel = 1.0f - out * out * out;
        const float distance = orbit.to.x - orbit.from.x;
        const float cx = Lerp(orbit.from.x, orbit.to.x, travel);
        const float cy = Lerp(orbit.from.y, orbit.to.y, travel) - std::sin(travel * 3.14159265f) * std::min(12.0f, 0.08f * std::abs(distance));
        const uint32_t colors[] = {
            orbit.warm ? 0xFFD18Au : kCyan, orbit.warm ? 0xFF927Au : kViolet, kInk
        };
        for (int plane = 0; plane < 3; ++plane)
        {
            const float angle = -0.75f + 0.83f * plane;
            const float radius = (8.0f + 5.2f * plane) * (0.75f + 0.48f * travel);
            const float direction = plane == 1 ? -1.0f : 1.0f;
            const float spin = direction * (particleTime_ * 8.33f + t * (5.4f - plane)) + 1.85f * plane;
            const float s = std::sin(angle), c = std::cos(angle);
            const auto spark = [&](float phase, float size, float alpha)
            {
                const float x = radius * std::cos(phase), y = radius * 0.45f * std::sin(phase);
                if (auto* brush = ColorBrush(rt, colors[plane], alpha * fade))
                    rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + c * x - s * y, cy + s * x + c * y), size, size), brush);
            };
            for (int dot = 0; dot < 20; ++dot)
                spark(0.31415927f * dot + spin * 0.07f, 0.60f, 0.31f);
            for (int trail = 5; trail > 0; --trail)
                spark(spin - direction * 0.14f * trail, 0.81f - 0.065f * trail, 0.57f - 0.08f * trail);
            spark(spin, 1.27f, 1.0f);
        }
    }

    uint32_t Interface::ConsumeActions()
    {
        const uint32_t actions = pendingActions_;
        pendingActions_ = 0;
        return actions;
    }

    void Interface::ShowToast(const std::wstring& text, bool success)
    {
        toastText_ = text;
        toastSuccess_ = success;
        toastRemaining_ = toastDuration_;
    }

    bool Interface::WaitingForContent() const
    {
        if (Picking() || gamesPlaying_) return false;
        // Download and audio initialization can block the requested action.
        // Silent catalogue refreshes and ongoing recording have their own UI.
        if (musicPacks_.Busy() || music_.Buffering() || clip_.PreparingAudio() ||
            (movie_.worker.valid() && !movie_.completed.load() && !movie_.cancel.load())) return true;
        if (lessonReady_ || gamesOverlay_) return false;
        return Guiding() ? demoRoom_ >= -1 && !lesson_.Failed() :
            showingRoom_ && !chillzone_.Failed();
    }

    bool Interface::WantsHandCursor() const
    {
        if (Picking()) return permissionHot_ >= 0;
        if (hotId_ == kAsteroidDrag && asteroid_.ImpactActive()) return false;
        return capturedId_ != 0 || hotId_ != 0;
    }

    bool Interface::IsOverChrome(float x, float y) const
    {
        if (capturedId_ != 0) return true;
        if (HitTestWidget(x, y) != 0) return true;
        // A fading model still occupies its stage. A press here during portal
        // travel must not start a camera drag underneath the model.
        if (asteroid_.shown && asteroid_.stage.right>asteroid_.stage.left && Contains(asteroid_.stage,x,y)) return true;
        for (const D2D1_RECT_F& rect : chromeRects_)
        {
            if (Contains(rect, x, y)) return true;
        }
        return false;
    }

    bool Interface::IsTitleBarButtonAt(float x, float y) const
    {
        if (!titleBarVisible_ || y < 0.0f || y >= kTitleBarHeight) return false;
        if (auto* guide=FindWidget(kIdGuide); guide && Contains(guide->rect,x,y)) return true;
        if (auto* games=FindWidget(kIdMiniGames); games && Contains(games->rect,x,y)) return true;
        for (int id = kIdClose; id <= kIdUniverse; ++id)
        {
            const Widget* widget = FindWidget(id);
            if (widget && Contains(widget->rect, x, y)) return true;
        }
        return false;
    }

    // -----------------------------------------------------------------------
    // Glass panels and vector artwork
    // -----------------------------------------------------------------------
    void Interface::DrawSeparator(ID2D1RenderTarget* rt, float x0, float x1, float y)
    {
        D2D1_GRADIENT_STOP stops[3] = {
            { 0.0f, Rgba(0xFFFFFF, 0.02f) },
            { 0.5f, Rgba(0xD2E4FF, 0.11f) },
            { 1.0f, Rgba(0xFFFFFF, 0.02f) },
        };
        ComPtr<ID2D1GradientStopCollection> collection;
        if (FAILED(rt->CreateGradientStopCollection(stops, 3, &collection))) return;
        const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES properties = D2D1::LinearGradientBrushProperties(D2D1::Point2F(x0, y), D2D1::Point2F(x1, y));
        ComPtr<ID2D1LinearGradientBrush> brush;
        if (SUCCEEDED(rt->CreateLinearGradientBrush(&properties, nullptr, collection.Get(), &brush)))
        {
            rt->DrawLine(D2D1::Point2F(x0, y), D2D1::Point2F(x1, y), brush.Get(), 1.0f);
        }
    }

    void Interface::DrawSparkle(ID2D1RenderTarget* rt, float cx, float cy, float outer, float inner, const D2D1_COLOR_F& color, float rotation)
    {
        const float c = std::cos(rotation);
        const float s = std::sin(rotation);
        auto transform = [&](float x, float y)
        {
            return D2D1::Point2F(cx + x * c - y * s, cy + x * s + y * c);
        };
        ComPtr<ID2D1PathGeometry> geometry;
        ComPtr<ID2D1GeometrySink> sink;
        if (FAILED(graphics_->D2DFactory()->CreatePathGeometry(&geometry))) return;
        if (FAILED(geometry->Open(&sink))) return;
        sink->BeginFigure(transform(0.0f, -outer), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddBezier(D2D1::BezierSegment(transform(inner * 0.28f, -inner * 0.42f), transform(inner * 0.42f, -inner * 0.28f), transform(inner, 0.0f)));
        sink->AddBezier(D2D1::BezierSegment(transform(inner * 0.42f, inner * 0.28f), transform(inner * 0.28f, inner * 0.42f), transform(0.0f, outer)));
        sink->AddBezier(D2D1::BezierSegment(transform(-inner * 0.28f, inner * 0.42f), transform(-inner * 0.42f, inner * 0.28f), transform(-inner, 0.0f)));
        sink->AddBezier(D2D1::BezierSegment(transform(-inner * 0.42f, -inner * 0.28f), transform(-inner * 0.28f, -inner * 0.42f), transform(0.0f, -outer)));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (brush) rt->FillGeometry(geometry.Get(), brush);
    }

    void Interface::DrawBrandMark(ID2D1RenderTarget* rt, float x, float y, float size)
    {
        // The browser mark uses three 19-particle orbits on a 72-unit canvas.
        constexpr float pi = std::numbers::pi_v<float>;
        constexpr uint32_t accent = 0x9CDCFF;
        const float scale = size / 72.0f;
        const float cx = x + size * 0.5f;
        const float cy = y + size * 0.5f;
        const auto drawParticle = [&](float offsetX, float offsetY, float width, float opacity)
        {
            const float dx = cx + offsetX * scale;
            const float dy = cy + offsetY * scale;
            const float radius = width * scale * 0.5f;
            if (auto* brush = ColorBrush(rt, accent, opacity))
                rt->FillRectangle(D2D1::RectF(dx - radius, dy - radius, dx + radius, dy + radius), brush);
        };
        for (int orbit = 0; orbit < 3; ++orbit)
        {
            const float tilt = orbit * pi / 3.0f + 0.35f;
            const float cosine = std::cos(tilt);
            const float sine = std::sin(tilt);
            const float spin = (orbit == 1 ? -1.0f : 1.0f) * particleTime_ * 0.72f;
            for (int index = 0; index < 19; ++index)
            {
                const float angle = index * (2.0f * pi / 19.0f) + spin;
                const float horizontal = 25.0f * std::cos(angle);
                const float vertical = 10.2f * std::sin(angle);
                drawParticle(horizontal * cosine - vertical * sine, horizontal * sine + vertical * cosine,
                    index % 8 == 0 ? 3.5f : 2.0f, 0.46f + 0.47f * std::abs(std::sin(angle + orbit)));
            }
        }
        drawParticle(0.0f, 0.0f, 4.4f, 1.0f);
    }

    void Interface::DrawWindowIcon(ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const D2D1_COLOR_F& color)
    {
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (!brush) return;
        const float cx = (rect.left + rect.right) * 0.5f;
        const float cy = (rect.top + rect.bottom) * 0.5f;
        const float s = 5.0f;
        if (id == kIdMinimize)
        {
            rt->DrawLine(D2D1::Point2F(cx - s, cy + 0.5f), D2D1::Point2F(cx + s, cy + 0.5f), brush, 1.25f);
        }
        else if (id == kIdMaximize)
        {
            if (maximized_)
            {
                rt->DrawRectangle(D2D1::RectF(cx - s + 2.4f, cy - s - 0.4f, cx + s - 0.4f, cy + s - 2.4f), brush, 1.2f);
                rt->DrawRectangle(D2D1::RectF(cx - s + 0.2f, cy - s + 2.6f, cx + s - 2.8f, cy + s - 0.2f), brush, 1.2f);
            }
            else
            {
                rt->DrawRectangle(D2D1::RectF(cx - s + 0.5f, cy - s + 0.5f, cx + s - 0.5f, cy + s - 0.5f), brush, 1.25f);
            }
        }
        else if (id == kIdClose)
        {
            rt->DrawLine(D2D1::Point2F(cx - s + 0.5f, cy - s + 0.5f), D2D1::Point2F(cx + s - 0.5f, cy + s - 0.5f), brush, 1.25f);
            rt->DrawLine(D2D1::Point2F(cx + s - 0.5f, cy - s + 0.5f), D2D1::Point2F(cx - s + 0.5f, cy + s - 0.5f), brush, 1.25f);
        }
    }

    void Interface::DrawActionIcon(ID2D1RenderTarget* rt, int icon, float cx, float cy, const D2D1_COLOR_F& color)
    {
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (!brush) return;
        if (icon == 1)
        {
            // Picture frame with a sparkle: render a 4K still.
            const D2D1_RECT_F frame = D2D1::RectF(cx - 8.5f, cy - 6.5f, cx + 8.5f, cy + 6.5f);
            rt->DrawRoundedRectangle(D2D1::RoundedRect(frame, 2.8f, 2.8f), brush, 1.3f);
            DrawSparkle(rt, cx, cy, 4.6f, 1.25f, color, 0.0f);
        }
        else if (icon == 2)
        {
            // Circular reset arrow.
            ComPtr<ID2D1PathGeometry> geometry;
            ComPtr<ID2D1GeometrySink> sink;
            if (SUCCEEDED(graphics_->D2DFactory()->CreatePathGeometry(&geometry)) && SUCCEEDED(geometry->Open(&sink)))
            {
                sink->BeginFigure(Polar(cx, cy, 6.3f, -0.55f), D2D1_FIGURE_BEGIN_HOLLOW);
                sink->AddArc(D2D1::ArcSegment(Polar(cx, cy, 6.3f, -0.55f + 4.6f), D2D1::SizeF(6.3f, 6.3f), 0.0f, D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_LARGE));
                sink->EndFigure(D2D1_FIGURE_END_OPEN);
                sink->Close();
                rt->DrawGeometry(geometry.Get(), brush, 1.4f, roundStroke_.Get());
            }
            const D2D1_POINT_2F tip = Polar(cx, cy, 6.3f, -0.55f);
            rt->DrawLine(tip, D2D1::Point2F(tip.x - 3.8f, tip.y - 0.8f), brush, 1.4f);
            rt->DrawLine(tip, D2D1::Point2F(tip.x + 1.2f, tip.y - 3.6f), brush, 1.4f);
        }
    }

    void Interface::DrawEyeIcon(ID2D1RenderTarget* rt, float cx, float cy, bool open, const D2D1_COLOR_F& color)
    {
        ID2D1SolidColorBrush* brush = Brush(rt, color);
        if (!brush) return;
        ComPtr<ID2D1PathGeometry> geometry;
        ComPtr<ID2D1GeometrySink> sink;
        if (SUCCEEDED(graphics_->D2DFactory()->CreatePathGeometry(&geometry)) && SUCCEEDED(geometry->Open(&sink)))
        {
            sink->BeginFigure(D2D1::Point2F(cx - 9.0f, cy), D2D1_FIGURE_BEGIN_HOLLOW);
            sink->AddBezier(D2D1::BezierSegment(D2D1::Point2F(cx - 5.0f, cy - 5.6f), D2D1::Point2F(cx + 5.0f, cy - 5.6f), D2D1::Point2F(cx + 9.0f, cy)));
            sink->AddBezier(D2D1::BezierSegment(D2D1::Point2F(cx + 5.0f, cy + 5.6f), D2D1::Point2F(cx - 5.0f, cy + 5.6f), D2D1::Point2F(cx - 9.0f, cy)));
            sink->EndFigure(D2D1_FIGURE_END_OPEN);
            sink->Close();
            rt->DrawGeometry(geometry.Get(), brush, 1.35f, roundStroke_.Get());
        }
        if (open)
        {
            rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), 2.5f, 2.5f), brush);
        }
        else
        {
            rt->DrawLine(D2D1::Point2F(cx - 7.5f, cy + 6.5f), D2D1::Point2F(cx + 7.5f, cy - 6.5f), brush, 1.45f);
        }
    }

    // -----------------------------------------------------------------------
    // Title bar, toast, tooltips
    // -----------------------------------------------------------------------
    void Interface::DrawTitleBar(ID2D1RenderTarget* rt, const Settings& settings, float deltaTime)
    {
        const float width = viewWidth_;
        const D2D1_RECT_F bar = D2D1::RectF(0.0f, 0.0f, width, kTitleBarHeight);
        chromeRects_.push_back(bar);

        const float brandSize = kTitleBarHeight - kChromeInset;
        const float brandTextX = kChromeInset + brandSize + 9.0f;
        const float centerY = kChromeInset + brandSize * 0.5f;
        const auto titleRect = [](float left, float right)
        {
            return D2D1::RectF(left, kChromeInset, right, kTitleBarHeight);
        };
        DrawBrandMark(rt, kChromeInset, kChromeInset, brandSize);
        DrawText(rt, L"PUvniverse", brandFormat_.Get(), titleRect(brandTextX, brandTextX + 160.0f), kInk, 0.98f);

        const int previousHot = hotTitleId_;
        hotTitleId_ = 0;

        auto markHot = [&](int id, const D2D1_RECT_F& anchor, const wchar_t* text)
        {
            if (hotId_ != id) return;
            if (previousHot != id) hotTitleSeconds_ = 0.0f;
            hotTitleSeconds_ += deltaTime;
            hotTitleId_ = id;
            hotTitleRect_ = anchor;
            hotTitleText_ = text;
        };

        const auto drawContour = [&](int id, const D2D1_RECT_F& rect, bool selected = false)
        {
            const float hover = HoverAmount(id);
            const bool pressed = capturedId_ == id;
            const float opacity = pressed ? 0.93f : std::max(0.68f * hover, selected ? 0.36f : 0.0f);
            if (opacity > 0.0f)
                StrokeRounded(rt, Inset(rect, 0.75f, 0.75f), 8.0f, Rgba(kCyan, opacity), pressed ? 1.5f : 1.1f);
            return hover;
        };

        // Window controls.
        constexpr float hitHalfWidth = 23.0f;
        constexpr float contourInset = 4.0f;
        const float controlsRight = width - kChromeInset + contourInset;
        struct WindowButton { int id; float centerX; const wchar_t* tooltip; };
        const wchar_t* maximizeTip = fullscreen_ ? L"Exit full screen" : (maximized_ ? L"Restore" : L"Maximize");
        const WindowButton windowButtons[3] = {
            { kIdClose, controlsRight - hitHalfWidth, L"Close" },
            { kIdMaximize, controlsRight - 3.0f * hitHalfWidth, maximizeTip },
            { kIdMinimize, controlsRight - 5.0f * hitHalfWidth, L"Minimize" },
        };
        for (const WindowButton& button : windowButtons)
        {
            const D2D1_RECT_F hit = D2D1::RectF(button.centerX - hitHalfWidth, 0.0f, button.centerX + hitHalfWidth, kTitleBarHeight);
            const D2D1_RECT_F visual = titleRect(hit.left + contourInset, hit.right - contourInset);
            AddWidget(button.id, WidgetType::button, hit);
            const float hover = drawContour(button.id, visual);
            DrawWindowIcon(rt, button.id, visual, Rgba(kInk, 0.76f + 0.24f * hover));
            markHot(button.id, hit, button.tooltip);
        }

        // Resource links and action icons beside the window controls.
        const auto drawLink = [&](int id, float offset, const wchar_t* label, const wchar_t* tooltip)
        {
            const auto rect = titleRect(controlsRight - offset - 54.0f, controlsRight - offset);
            AddWidget(id, WidgetType::button, D2D1::RectF(rect.left, rect.top - 4.0f, rect.right, rect.bottom));
            const float hover = drawContour(id, rect);
            DrawText(rt, label, tooltipFormat_.Get(), rect, hover > 0.5f ? kInk : kInkSoft, 0.95f);
            markHot(id, rect, tooltip);
        };
        drawLink(kIdGuide, 574.0f,L"Guide",L"Take the guided tour");
        drawLink(kIdGitHub, 515.0f, L"GitHub", L"Windows app on GitHub");
        drawLink(kIdSupport, 456.0f, L"Support", L"Email support");
        const auto storeStatus = titleRect(controlsRight - 445.0f, controlsRight - 370.0f);
        DrawText(rt, L"Store", tooltipFormat_.Get(), storeStatus, kInkSoft, 0.95f);
        const D2D1_RECT_F eyeRect = titleRect(controlsRight - 186.0f, controlsRight - 150.0f);
        const D2D1_RECT_F stillRect = titleRect(controlsRight - 354.0f, controlsRight - 318.0f);
        rt->FillRectangle(D2D1::RectF(controlsRight - 366.0f, centerY - 9.0f,
            controlsRight - 365.0f, centerY + 9.0f), ColorBrush(rt, 0xFFFFFF, 0.12f));
        {
            const auto games = titleRect(controlsRight - 312.0f, controlsRight - 276.0f);
            AddWidget(kIdMiniGames, WidgetType::button, {games.left, games.top-2, games.right, games.bottom});
            const bool active = gamesLoading_ || gamesOverlay_ || asteroid_.open ||
                (Guiding() && tour[tourStep_].effect==Lesson::games);
            const float hover = drawContour(kIdMiniGames, games, active);
            DrawGamepad(rt, controlsRight - 294, centerY,
                Rgba(active || hover ? kCyan : kInk, active ? 1.f : .8f + .2f * hover));
            markHot(kIdMiniGames, games, gamesLoading_ ? L"Cancel opening Games" : gamesOverlay_ ? L"Close Games" : L"Games");
            if (gamesLoading_) {
                const float phase = particleMotion_ ? float(GetTickCount64() % 1600) * .003927f : 0.f;
                const float start = brandTextX + 92.f;
                for (int i = 0; i < 10; ++i) {
                    const auto point = Polar(start, centerY, 6.f, phase - i * .48f);
                    rt->FillEllipse({point, 1.f, 1.f}, ColorBrush(rt, kCyan, 1.f - i * .085f));
                }
                DrawText(rt, L"Opening Games · Esc to cancel", tooltipFormat_.Get(),
                    titleRect(start + 10.f, start + 164.f), kInk, 1.f);
            }
        }
        for (int id : { kIdChillzone, kIdUniverse })
        {
            const bool room = id == kIdChillzone;
            const float x = controlsRight - (room ? 252.0f : 210.0f);
            const auto rect = titleRect(x - 18, x + 18);
            AddWidget(id, WidgetType::button, rect);
            const float hover = drawContour(id, rect);
            const bool selected = !gamesOverlay_ && !asteroid_.open && (wantRoom_ == room) && !settings.hideInterface;
            const auto color = Rgba(selected ? (room ? kCyan : kViolet) : kInk, selected ? 1 : .76f + .24f * hover);
            const auto pen = Brush(rt, color);
            markHot(id, rect, room ? L"Chillzone" : L"Universe settings");
            if (room)
            {
                StrokeRounded(rt, D2D1::RectF(x - 9, centerY - 7, x + 9, centerY + 5), 5, color, 1.25f);
                rt->DrawLine({ x - 4, centerY + 5 }, { x - 6, centerY + 9 }, pen, 1.25f);
                rt->DrawLine({ x - 6, centerY + 9 }, { x + 1, centerY + 5 }, pen, 1.25f);
                for (float dx : { -4.0f, 0.0f, 4.0f }) rt->FillEllipse({ { x + dx, centerY - 1 }, 1.1f, 1.1f }, pen);
            }
            else for (float dy : { -6.0f, 0.0f, 6.0f })
            {
                rt->DrawLine({ x - 8, centerY + dy }, { x + 8, centerY + dy }, pen, 1.25f);
                rt->FillEllipse({ { x + (dy ? -3 : 3), centerY + dy }, 2.2f, 2.2f }, pen);
            }
        }

        {
            AddWidget(kIdTitleStill, WidgetType::button, D2D1::RectF(stillRect.left, stillRect.top - 2.0f, stillRect.right, stillRect.bottom));
            const float hover = drawContour(kIdTitleStill, stillRect);
            DrawActionIcon(rt, 1, (stillRect.left + stillRect.right) * 0.5f, centerY, Rgba(hover > 0.5f ? kCyan : kInk, 0.80f + 0.20f * hover));
            markHot(kIdTitleStill, stillRect, kGenerateImageLabel);
        }
        {
            AddWidget(kIdHideInterface, WidgetType::button, D2D1::RectF(eyeRect.left, eyeRect.top - 2.0f, eyeRect.right, eyeRect.bottom));
            const bool interfaceHidden = settings.hideInterface;
            const float hover = drawContour(kIdHideInterface, eyeRect, interfaceHidden);
            const uint32_t iconColor = interfaceHidden ? kCyan : kInk;
            DrawEyeIcon(rt, (eyeRect.left + eyeRect.right) * 0.5f, centerY, !interfaceHidden, Rgba(iconColor, interfaceHidden ? 0.95f : 0.78f + 0.22f * hover));
            markHot(kIdHideInterface, eyeRect, interfaceHidden ? L"Show interface (Tab)" : L"Hide interface (Tab)");
        }

        tooltipActive_ = hotTitleId_ != 0 && hotTitleSeconds_ > 0.40f;
    }

    void Interface::DrawTooltip(Graphics& graphics, ID2D1RenderTarget* rt, float opacity)
    {
        if (!tooltipActive_ || hotTitleId_ == 0) return;
        float textWidth = 0.0f;
        float textHeight = 0.0f;
        MeasureText(graphics, hotTitleText_, tooltipFormat_.Get(), 320.0f, textWidth, textHeight);
        const float tipWidth = std::max(52.0f, textWidth + 22.0f);
        const float tipHeight = 28.0f;
        float x = (hotTitleRect_.left + hotTitleRect_.right - tipWidth) * 0.5f;
        x = std::clamp(x, 8.0f, std::max(8.0f, viewWidth_ - tipWidth - 8.0f));
        const float y = kTitleBarHeight + 6.0f;
        const D2D1_RECT_F rect = D2D1::RectF(x, y, x + tipWidth, y + tipHeight);
        FillRounded(rt, D2D1::RectF(rect.left - 2.0f, rect.top + 2.0f, rect.right + 2.0f, rect.bottom + 5.0f), 9.0f, Rgba(0x000000, 0.28f * opacity));
        FillRounded(rt, rect, 8.0f, Rgba(0x0B1226, opacity));
        StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 8.0f, Rgba(0x9AD9FF, 0.24f), 1.0f);
        DrawText(rt, hotTitleText_, tooltipFormat_.Get(), rect, kInk, 0.94f);
    }

    void Interface::DrawToast(ID2D1RenderTarget* rt, float deltaTime, const Settings& settings)
    {
        if (toastRemaining_ <= 0.0f) return;
        if (!settings.hideInterface && toastText_ == kHiddenHint)
        {
            toastRemaining_ = 0.0f;
            return;
        }
        const float elapsed = toastDuration_ - toastRemaining_;
        const float alphaIn = Clamp01(elapsed / 0.22f);
        const float alphaOut = Clamp01(toastRemaining_ / 0.35f);
        const float alpha = std::min(alphaIn, alphaOut);
        toastRemaining_ = std::max(0.0f, toastRemaining_ - deltaTime);
        if (alpha <= 0.001f) return;

        float textWidth = 0.0f;
        float textHeight = 0.0f;
        MeasureText(*graphics_, toastText_.c_str(), toastFormat_.Get(), 900.0f, textWidth, textHeight);
        const float width = textWidth + 58.0f;
        const float height = 40.0f;
        const float x = (viewWidth_ - width) * 0.5f;
        const float bottom = settings.hideInterface ? 16.0f : MusicOrbitSize(viewHeight_) + 72.0f;
        const float y = viewHeight_ - bottom - height;
        const D2D1_RECT_F pill = D2D1::RectF(x, y, x + width, y + height);
        const uint32_t accent = toastSuccess_ ? kPositive : 0xFF8A8E;

        FillRounded(rt, D2D1::RectF(pill.left - 8.0f, pill.top + 1.0f, pill.right + 8.0f, pill.bottom + 10.0f), 26.0f, Rgba(0x000000, 0.30f * alpha * settings.overlayOpacity));
        FillRounded(rt, pill, height * 0.5f, Rgba(0x0C1428, alpha * settings.overlayOpacity));
        StrokeRounded(rt, Inset(pill, 0.5f, 0.5f), height * 0.5f, Rgba(accent, 0.42f * alpha), 1.0f);

        const float iconX = pill.left + 21.0f;
        const float iconY = pill.top + height * 0.5f;
        ID2D1SolidColorBrush* circle = ColorBrush(rt, accent, 0.96f * alpha);
        if (circle) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(iconX, iconY), 8.5f, 8.5f), circle);
        ID2D1SolidColorBrush* mark = ColorBrush(rt, 0x07101F, 0.96f * alpha);
        if (mark)
        {
            if (toastSuccess_)
            {
                rt->DrawLine(D2D1::Point2F(iconX - 3.8f, iconY + 0.1f), D2D1::Point2F(iconX - 1.0f, iconY + 2.9f), mark, 1.6f, roundStroke_.Get());
                rt->DrawLine(D2D1::Point2F(iconX - 1.0f, iconY + 2.9f), D2D1::Point2F(iconX + 4.0f, iconY - 2.7f), mark, 1.6f, roundStroke_.Get());
            }
            else
            {
                rt->DrawLine(D2D1::Point2F(iconX - 3.2f, iconY - 3.2f), D2D1::Point2F(iconX + 3.2f, iconY + 3.2f), mark, 1.6f, roundStroke_.Get());
                rt->DrawLine(D2D1::Point2F(iconX + 3.2f, iconY - 3.2f), D2D1::Point2F(iconX - 3.2f, iconY + 3.2f), mark, 1.6f, roundStroke_.Get());
            }
        }
        DrawText(rt, toastText_.c_str(), toastFormat_.Get(), D2D1::RectF(pill.left + 40.0f, pill.top + 1.0f, pill.right - 18.0f, pill.bottom - 1.0f), kInk, 0.97f * alpha);
    }

    // -----------------------------------------------------------------------
    // Custom controls
    // -----------------------------------------------------------------------
    void Interface::DrawSlider(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, int id, float x, float y, float width,
        const wchar_t* label, const std::wstring& valueText, float normalized, bool accentWarm)
    {
        const float opacity = settings.overlayOpacity;
        const float t = Clamp01(normalized);
        const float trackLeft = x + 7.0f;
        const float trackRight = x + width - 7.0f;
        const float centerY = y + 39.0f;
        AddWidget(id, WidgetType::slider, D2D1::RectF(trackLeft - 9.0f, centerY - 14.0f, trackRight + 9.0f, centerY + 14.0f));

        const float hover = HoverAmount(id);

        // Label and value pill.
        DrawText(rt, label, labelFormat_.Get(), D2D1::RectF(x, y, x + width - 84.0f, y + 20.0f), kInkSoft, 0.96f);
        const D2D1_RECT_F pill = D2D1::RectF(x + width - 82.0f, y - 1.0f, x + width, y + 21.0f);
        FillRounded(rt, pill, 6.5f, Rgba(0xFFFFFF, (0.052f + 0.02f * hover) * opacity));
        StrokeRounded(rt, Inset(pill, 0.5f, 0.5f), 6.5f, Rgba(0xFFFFFF, 0.07f + 0.06f * hover), 1.0f);
        DrawText(rt, valueText.c_str(), valueFormat_.Get(), D2D1::RectF(pill.left + 4.0f, pill.top + 0.5f, pill.right - 8.0f, pill.bottom - 0.5f), kInk, 0.94f);

        // Track.
        const D2D1_RECT_F baseTrack = D2D1::RectF(trackLeft, centerY - 2.0f, trackRight, centerY + 2.0f);
        FillRounded(rt, baseTrack, 2.0f, Rgba(0xFFFFFF, 0.095f + 0.02f * hover));
        FillRounded(rt, D2D1::RectF(trackLeft, centerY + 1.0f, trackRight, centerY + 2.0f), 0.5f, Rgba(0x000000, 0.20f));

        const float thumbX = Lerp(trackLeft, trackRight, t);
        const uint32_t colorLeft = accentWarm ? 0xFFD18A : kCyan;
        const uint32_t colorRight = accentWarm ? 0xFF8B7A : kViolet;
        // Centered controls fill away from their default position.
        const bool flyby = IsFlybySlider(id);
        const bool bipolar = IsDustSlider(id) || flyby;
        const float zeroX = 0.5f * (trackLeft + trackRight);
        const float fillLeft = bipolar ? std::min(zeroX, thumbX) : trackLeft;
        const float fillRight = bipolar ? std::max(zeroX, thumbX) : thumbX;
        if (fillRight > fillLeft + 0.5f)
        {
            D2D1_GRADIENT_STOP stops[2] = { { 0.0f, Rgba(colorLeft, 0.96f) }, { 1.0f, Rgba(colorRight, 0.96f) } };
            ComPtr<ID2D1GradientStopCollection> collection;
            if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &collection)))
            {
                const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(trackLeft, centerY), D2D1::Point2F(trackRight, centerY));
                ComPtr<ID2D1LinearGradientBrush> brush;
                if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &brush)))
                {
                    rt->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(fillLeft, centerY - 2.0f, fillRight, centerY + 2.0f), 2.0f, 2.0f), brush.Get());
                }
            }
        }
        if (bipolar)
        {
            ID2D1SolidColorBrush* axis = ColorBrush(rt, 0xFFFFFF, 0.24f);
            if (axis) rt->DrawLine(D2D1::Point2F(zeroX, centerY - 5.0f), D2D1::Point2F(zeroX, centerY + 5.0f), axis, 1.0f);
            const auto mark = [&](const wchar_t* glyph, float cx, float halfWidth = 7.0f) {
                DrawText(rt, glyph, tooltipFormat_.Get(), {cx - halfWidth, centerY + 12, cx + halfWidth, centerY + 25}, kInkSoft, 0.96f);
            };
            mark(L"−", trackLeft);
            mark(flyby ? L"0%" : L"0", zeroX, 16.0f);
            mark(L"+", trackRight);
        }

        // Thumb with halo.
        ID2D1SolidColorBrush* halo = ColorBrush(rt, colorLeft, 0.10f + 0.16f * hover);
        if (halo) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX, centerY), 10.5f, 10.5f), halo);
        ID2D1SolidColorBrush* ring = ColorBrush(rt, colorLeft, 0.36f + 0.40f * hover);
        if (ring) rt->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX, centerY), 9.2f, 9.2f), ring, 1.15f);
        const float radius = Lerp(6.2f, 6.7f, hover);
        ID2D1SolidColorBrush* thumb = ColorBrush(rt, 0xF8FBFF, 0.98f);
        if (thumb) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX, centerY), radius, radius), thumb);
        ID2D1SolidColorBrush* glint = ColorBrush(rt, 0xFFFFFF, 0.9f);
        if (glint) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX - 1.5f, centerY - 1.8f), 1.8f, 1.2f), glint);
    }

    void Interface::DrawQuality(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, const Settings& settings, float deltaTime)
    {
        constexpr float gap = 6;
        constexpr float pi = std::numbers::pi_v<float>, tau = 2 * pi;
        const float width = (rect.right - rect.left - gap) * .5f;
        const float height = (rect.bottom - rect.top - gap) * .5f;
        const auto dot = [&](float x, float y, float radius, uint32_t color, float alpha = 1.f) {
            if (auto* brush = ColorBrush(rt, color, alpha))
                rt->FillEllipse(D2D1::Ellipse({x, y}, radius, radius), brush);
        };

        for (int i = 0; i < kQualityCount; ++i)
        {
            const int id = kIdQuality + i;
            const float x = rect.left + (i % 2) * (width + gap);
            const float y = rect.top + (i / 2) * (height + gap);
            const D2D1_RECT_F bounds{x, y, x + width, y + height};
            AddWidget(id, WidgetType::button, bounds);
            const Quality quality = qualityTiers[i];
            const bool active = settings.quality == quality;
            const bool hot = hotId_ == id && Contains(bounds, pointX_, pointY_);
            const bool pressed = hot && capturedId_ == id;
            const float light = Animate(id, active ? 1.f : 0.f, deltaTime);
            const float bloom = active ? 1.f - light : 0.f;
            constexpr uint32_t accents[kQualityCount] = {0x9AE7BA, 0x80DFFF, 0xBD8DFF, 0xFFCA78};
            const auto accent = accents[i];
            const auto tile = Inset(bounds, .6f, .6f);
            FillRounded(rt, tile, 10, Rgba(0x08142E, .76f * settings.overlayOpacity));
            if (hot) FillRounded(rt, tile, 10, Rgba(accent, pressed ? .19f : .09f));
            if (active) FillRounded(rt, tile, 10, Rgba(0x0F9B9B, .20f + .18f * bloom));
            StrokeRounded(rt, tile, 10, active ? Rgba(0x60FFF2, .95f) : Rgba(0xA8BDF5, hot ? .72f : .45f));

            const float cx = x + (quality == Quality::astronomical ? 20 : 22);
            const float cy = y + height * .5f;
            const float t = particleTime_;
            const auto glint = [&](float px, float py, uint32_t color) {
                dot(px, py, 3.3f, color, .22f);
                dot(px, py, 2.1f, color, .48f);
                dot(px, py, 1.4f, 0xFFFFFF);
            };
            if (quality == Quality::astronomical)
            {
                // A fixed Fibonacci sphere keeps every fleck attached to its orbit.
                constexpr int count = 110;
                const float c = std::cos(t * .29f), s = std::sin(t * .29f);
                for (int j = 0; j < count; ++j)
                {
                    const float v = (j * 2 + 1) / float(count) - 1;
                    const float radius = std::sqrt(1 - v * v);
                    const float angle = j * 2.39996323f;
                    const float u = radius * std::cos(angle), z = radius * std::sin(angle);
                    const float depth = .5f + .5f * (z * c - u * s);
                    const float px = cx + 15 * (u * c + z * s), py = cy + 15 * v;
                    dot(px, py, .47f + .37f * depth, accent, .30f + .67f * depth);
                    if (j % 29 == 8) {
                        dot(px, py, 2.6f, accent, .24f * depth);
                        dot(px, py, 1.1f, 0xFFF2DA, .66f + .34f * depth);
                    }
                }
            }
            else
            {
                const bool ultra = quality == Quality::ultra;
                const bool medium = quality == Quality::medium;
                const int lanes = ultra ? 2 : 1;
                const float rx = medium ? 11.f : ultra ? 17.f : 16.f;
                const float ry = medium ? 11.f : ultra ? 5.4f : 5.f;
                for (int lane = 0; lane < lanes; ++lane)
                {
                    const float direction = lane == 1 ? -1.f : 1.f;
                    const float tilt = direction * (ultra ? .44f : .35f);
                    const float phase = direction * t * (.95f + .24f * lane) + lane * 2.1f + .9f;
                    const float c = std::cos(tilt), s = std::sin(tilt);
                    const auto orbit = [&](float angle) {
                        const float u = rx * std::cos(angle), v = ry * std::sin(angle);
                        return D2D1::Point2F(cx + u * c - v * s, cy + u * s + v * c);
                    };
                    for (int j = 0; j < 48; ++j)
                    {
                        const float angle = tau * j / 48;
                        const float shine = .5f + .5f * std::cos(angle - phase);
                        const auto p = orbit(angle);
                        dot(p.x, p.y, .6f + .25f * shine, accent, .32f + .64f * shine);
                    }
                    const auto head = orbit(phase);
                    glint(head.x, head.y, accent);
                }
                dot(cx, cy, 5 + 2 * bloom, accent, .11f);
                glint(cx, cy, accent);
            }
            DrawText(rt, GetQualityProfile(quality).label, segmentFormat_.Get(),
                {x + 38, y, bounds.right - 4, bounds.bottom}, 0xFFFFFF);
            if (!active) continue;

            // Trace the upper and right edges, then mirror them for the second half lap.
            constexpr uint32_t mint = 0x60FFF2;
            constexpr float radius = 10, corner = pi * radius * .5f;
            const float wide = tile.right - tile.left - 2 * radius;
            const float tall = tile.bottom - tile.top - 2 * radius;
            const float half = wide + tall + 2 * corner;
            const auto rim = [&](float distance) {
                const bool opposite = distance >= half;
                float d = opposite ? distance - half : distance;
                float px, py;
                if (d < wide) {
                    px = tile.left + radius + d;
                    py = tile.top;
                } else if (d < wide + corner) {
                    const float a = (d - wide) / radius;
                    px = tile.right - radius + radius * std::sin(a);
                    py = tile.top + radius - radius * std::cos(a);
                } else if (d < wide + corner + tall) {
                    px = tile.right;
                    py = tile.top + radius + d - wide - corner;
                } else {
                    const float a = (d - wide - corner - tall) / radius;
                    px = tile.right - radius + radius * std::cos(a);
                    py = tile.bottom - radius + radius * std::sin(a);
                }
                return D2D1::Point2F(opposite ? tile.left + tile.right - px : px,
                                    opposite ? tile.top + tile.bottom - py : py);
            };
            StrokeRounded(rt, Inset(tile, 1, 1), 9, Rgba(mint, .13f + .29f * bloom), 2 + 3 * bloom);
            for (int j = 0; j < 136; ++j)
            {
                const auto p = rim(2 * half * j / 136);
                const float flicker = .5f + .5f * std::sin(j * 7.3f + t * 2.4f);
                dot(p.x, p.y, .45f + .4f * flicker, 0xDAFFFD, .32f + .6f * flicker);
            }
            const float length = 2 * half;
            const float progress = std::fmod(t * .21f, 1.f) * length;
            for (int j = 12; j > 0; --j)
            {
                float distance = progress - j * 1.65f;
                const auto p = rim(distance < 0 ? distance + length : distance);
                const float fade = 1 - j / 13.f;
                dot(p.x, p.y, .55f + fade, mint, fade);
            }
            const auto head = rim(progress);
            glint(head.x, head.y, mint);
            const float checkX = bounds.right - 10, checkY = y + 10;
            dot(checkX, checkY, 5.8f, 0x067E83);
            if (auto* ring = ColorBrush(rt, mint, .92f))
                rt->DrawEllipse(D2D1::Ellipse({checkX, checkY}, 5.8f, 5.8f), ring, .9f);
            if (auto* white = ColorBrush(rt, 0xFFFFFF)) {
                const D2D1_POINT_2F join{checkX - .65f, checkY + 1.95f};
                rt->DrawLine({checkX - 2.9f, checkY - .1f}, join, white, 1.45f, roundStroke_.Get());
                rt->DrawLine(join, {checkX + 2.9f, checkY - 2.1f}, white, 1.45f, roundStroke_.Get());
            }
        }
    }

    void Interface::DrawSegmented(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* const* labels, int count, int selected, float deltaTime, float opacity, bool active)
    {
        (void)graphics;
        const float height = 34.0f;
        const D2D1_RECT_F rect = D2D1::RectF(x, y, x + width, y + height);
        widgets_.push_back({id, WidgetType::segmented, rect, count});

        FillRounded(rt, rect, 10.5f, Rgba(0xFFFFFF, 0.042f * opacity));
        StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 10.5f, Rgba(0xFFFFFF, 0.075f), 1.0f);

        const float innerWidth = width - 6.0f;
        const auto edge = [&](int index) { return x + 3.0f + innerWidth * float(index) / float(count); };
        const float position = std::clamp(Animate(id, static_cast<float>(selected), deltaTime), 0.0f, float(count - 1));
        const int from = int(position);
        const int to = std::min(from + 1, count - 1);

        // Hover tint on an unselected segment.
        if (hotId_ == id && pointX_ >= rect.left && pointX_ <= rect.right)
        {
            const int hoverIndex = SegmentIndex(pointX_, rect, count);
            if (!active || hoverIndex != selected)
            {
                const D2D1_RECT_F hoverRect = D2D1::RectF(edge(hoverIndex) + 1.0f, y + 4.0f,
                    edge(hoverIndex + 1) - 1.0f, y + height - 4.0f);
                FillRounded(rt, hoverRect, 7.5f, Rgba(0xFFFFFF, 0.055f * opacity));
            }
        }

        // Keep the last band visible as a preset when observing in visible light.
        const float emphasis = active ? 1.f : .35f;
        const float part = position - float(from);
        const D2D1_RECT_F knob = D2D1::RectF(Lerp(edge(from), edge(to), part), y + 3.0f,
            Lerp(edge(from + 1), edge(to + 1), part), y + height - 3.0f);
        FillRounded(rt, D2D1::RectF(knob.left - 1.0f, knob.top + 2.0f, knob.right + 1.0f, knob.bottom + 4.0f), 9.0f, Rgba(0x3D6BFF, 0.16f * opacity * emphasis));
        D2D1_GRADIENT_STOP knobStops[3] = {
            { 0.0f, Rgba(0x4E94FF, 0.48f) },
            { 0.55f, Rgba(0x4A6EEA, 0.38f) },
            { 1.0f, Rgba(0x7659E8, 0.34f) },
        };
        ComPtr<ID2D1GradientStopCollection> knobCollection;
        if (SUCCEEDED(rt->CreateGradientStopCollection(knobStops, 3, &knobCollection)))
        {
            const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(knob.left, knob.top), D2D1::Point2F(knob.left + 6.0f, knob.bottom));
            ComPtr<ID2D1LinearGradientBrush> knobBrush;
            if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, knobCollection.Get(), &knobBrush)))
            {
                knobBrush->SetOpacity(opacity * emphasis);
                rt->FillRoundedRectangle(D2D1::RoundedRect(knob, 8.0f, 8.0f), knobBrush.Get());
            }
        }
        StrokeRounded(rt, Inset(knob, 0.5f, 0.5f), 8.0f, Rgba(0xA5D6FF, 0.48f * emphasis), 1.0f);
        // Top glint.
        ID2D1SolidColorBrush* glint = ColorBrush(rt, 0xFFFFFF, 0.12f * emphasis);
        if (glint) rt->DrawLine(D2D1::Point2F(knob.left + 9.0f, knob.top + 1.6f), D2D1::Point2F(knob.right - 9.0f, knob.top + 1.6f), glint, 1.0f);

        for (int i = 0; i < count; ++i)
        {
            const D2D1_RECT_F labelRect = D2D1::RectF(edge(i), y + 1.0f, edge(i + 1), y + height - 1.0f);
            if (active && i == selected)
            {
                DrawText(rt, labels[i], segmentFormat_.Get(), labelRect, 0xFFFFFF, 0.99f);
            }
            else
            {
                DrawText(rt, labels[i], segmentFormat_.Get(), labelRect, kInkSoft, 0.78f);
            }
        }
    }

    void Interface::DrawToggle(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* label, bool enabled, float deltaTime, float opacity)
    {
        (void)graphics;
        const float height = 30.0f;
        AddWidget(id, WidgetType::toggle, D2D1::RectF(x, y, x + width, y + height));
        const float hover = HoverAmount(id);
        const float position = Clamp01(Animate(id, enabled ? 1.0f : 0.0f, deltaTime));
        const float eased = position * position * (3.0f - 2.0f * position);

        const D2D1_RECT_F track = D2D1::RectF(x + width - 42.0f, y + 3.0f, x + width, y + 27.0f);
        FillRounded(rt, D2D1::RectF(track.left, track.top + 2.0f, track.right, track.bottom + 4.0f), 12.0f, Rgba(0x000000, 0.16f * opacity));
        FillRounded(rt, track, 12.0f, Rgba(0xFFFFFF, (0.105f + 0.035f * hover) * opacity));
        if (eased > 0.01f)
        {
            D2D1_GRADIENT_STOP stops[2] = { { 0.0f, Rgba(0x4B9BFF, 0.90f * eased) }, { 1.0f, Rgba(0x8F72FF, 0.90f * eased) } };
            ComPtr<ID2D1GradientStopCollection> collection;
            if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &collection)))
            {
                const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(track.left, track.top), D2D1::Point2F(track.right, track.top));
                ComPtr<ID2D1LinearGradientBrush> brush;
                if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &brush)))
                {
                    brush->SetOpacity(opacity);
                    rt->FillRoundedRectangle(D2D1::RoundedRect(track, 12.0f, 12.0f), brush.Get());
                }
            }
            StrokeRounded(rt, Inset(track, 0.5f, 0.5f), 12.0f, Rgba(0xBEE3FF, 0.34f * eased), 1.0f);
        }
        else
        {
            StrokeRounded(rt, Inset(track, 0.5f, 0.5f), 12.0f, Rgba(0xFFFFFF, 0.10f + 0.06f * hover), 1.0f);
        }

        const float thumbX = Lerp(track.left + 12.0f, track.right - 12.0f, eased);
        const float radius = 8.0f + 0.4f * hover;
        ID2D1SolidColorBrush* shadow = ColorBrush(rt, 0x000000, 0.25f);
        if (shadow) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX, y + 15.8f), radius, radius), shadow);
        ID2D1SolidColorBrush* thumb = ColorBrush(rt, Lerp(0.0f, 1.0f, eased) > 0.5f ? 0xFFFFFF : 0xE4ECFA, 0.99f);
        if (thumb) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumbX, y + 15.0f), radius, radius), thumb);

        DrawText(rt, label, labelFormat_.Get(), D2D1::RectF(x, y, track.left - 10.0f, y + height), enabled ? kInk : kInkSoft, enabled ? 0.97f : 0.86f);
    }

    void Interface::DrawButton(Graphics& graphics, ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const wchar_t* label, bool primary, int icon, float opacity)
    {
        const bool emptyQueue = (id==411 || id==412 || id==414) && !music_.Count();
        const bool unavailable = id==generatePreviews && !movie_.screenshots && !movie_.videos;
        bool missingTrack=false;
        if ((id==458 || id==460) && music_.Count()) {
            const auto& track=music_.At(movie_.selected>=0 && movie_.selected<music_.Count()?movie_.selected:music_.Index());
            missingTrack=!track.remote && track.path.empty();
        }
        if (emptyQueue || unavailable || missingTrack) {
            FillRounded(rt,rect,10,Rgba(0x739AD9,.04f*opacity));
            StrokeRounded(rt,Inset(rect,.5f,.5f),10,Rgba(kInkSoft,.12f*opacity));
            DrawText(rt,label,ghostFormat_.Get(),rect,kInkSoft,.58f);
            return;
        }
        AddWidget(id, primary ? WidgetType::primaryButton : WidgetType::button, rect);
        const float hover = Animate(id, hotId_ == id || keyFocus_ == id || capturedId_ == id ? 1.f : 0.f, buttonStep_);
        const bool pressed = capturedId_ == id && hotId_ == id;
        const float offsetY = pressed ? 1.0f : 0.0f;
        const D2D1_RECT_F shifted = D2D1::RectF(rect.left, rect.top + offsetY, rect.right, rect.bottom + offsetY);
        float textWidth = 0.0f;
        float textHeight = 0.0f;
        IDWriteTextFormat* format = primary ? buttonFormat_.Get() : ghostFormat_.Get();
        const float cx = (rect.left + rect.right) * 0.5f;
        const float cy = (rect.top + rect.bottom) * 0.5f;

        if (primary)
        {
            const float radius = 12.0f;
            const float lift = 0.07f * hover + (pressed ? -0.05f : 0.0f);
            const auto lit = [lift](uint32_t rgb, float greenFactor)
            {
                D2D1_COLOR_F color = Rgba(rgb, 0.98f);
                color.r = Clamp01(color.r + lift);
                color.g = Clamp01(color.g + lift * greenFactor);
                return color;
            };
            D2D1_GRADIENT_STOP stops[3] = {
                { 0.0f, lit(0x3F92FF, 0.8f) },
                { 0.50f, lit(0x5D8CFF, 0.8f) },
                { 1.0f, lit(0x8C6CFF, 0.6f) },
            };
            ComPtr<ID2D1GradientStopCollection> collection;
            if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 3, &collection)))
            {
                const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(shifted.left, shifted.top), D2D1::Point2F(shifted.right, shifted.top));
                ComPtr<ID2D1LinearGradientBrush> fill;
                if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &fill)))
                {
                    fill->SetOpacity(opacity);
                    rt->FillRoundedRectangle(D2D1::RoundedRect(shifted, radius, radius), fill.Get());
                }
            }
            // Subtle top gloss.
            ID2D1SolidColorBrush* gloss = ColorBrush(rt, 0xFFFFFF, 0.18f + 0.10f * hover);
            if (gloss) rt->DrawLine(D2D1::Point2F(shifted.left + 14.0f, shifted.top + 1.2f), D2D1::Point2F(shifted.right - 14.0f, shifted.top + 1.2f), gloss, 1.0f);
            StrokeRounded(rt, Inset(shifted, 0.5f, 0.5f), radius, Rgba(0xFFFFFF, 0.24f + 0.16f * hover), 1.0f);

            if (icon)
            {
                MeasureText(graphics, label, format, rect.right - rect.left, textWidth, textHeight);
                const float iconX = cx - textWidth * 0.5f - 13.0f;
                DrawActionIcon(rt, icon, iconX, cy + offsetY, Rgba(0xFFFFFF, 0.96f));
                DrawText(rt, label, format, D2D1::RectF(cx - textWidth * 0.5f, shifted.top, cx + textWidth * 0.5f + 8.0f, shifted.bottom), 0xFFFFFF, 0.99f);
            }
            else DrawText(rt, label, format, shifted, 0xFFFFFF, 0.99f);
        }
        else
        {
            const bool library = id>=400 && id<=444;
            const bool videoOption = id==453 || id==454 || id==showMenus || id==runGuide;
            const bool selected = (id==showMenus && movie_.menus) || (id==runGuide && movie_.guide) ||
                (id==453 && movie_.electron) || (id==454 && movie_.opening) ||
                (id>=455 && id<=457 && movie_.quality==id-455);
            const bool active = selected || id==417 || (id>=400 && id<=404 && listStart_+id-400==music_.Index()) ||
                (id==420 && editing_==3) || (id>=430 && id<=434 && savedName_==label);
            const uint32_t accent = active || hover>.35f ? kMusicGold : id>=430 ? 0xC39BFF :
                id==408 ? 0xFFB878 : id==412 || id==410 ? 0x70F4C0 : 0x72EAFF;
            const uint32_t edge = selected ? kCyan : library ? accent : hover>.35f ? kCyan : 0x9CC0E2;
            const float light = active ? .19f : library ? .085f : .055f;
            FillRounded(rt, shifted, 10.f, Rgba(library?accent:0x739AD9, (light + .12f * hover + (pressed ? .065f : 0.f)) * opacity));
            StrokeRounded(rt, Inset(shifted, .5f, .5f), 10.f,
                Rgba(edge,active?.57f:library?.21f+.31f*hover:.14f+.13f*hover),1.f);
            DrawButtonParticles(rt, shifted, id, hover, opacity);

            auto textRect = shifted;
            const auto glyph = ButtonGlyph(id);
            const float mid=cy+offsetY;
            if (library && rect.bottom-rect.top>kToolHeight+1.f) {
                DrawMenuGlyph(rt,glyph,cx,shifted.top+13.f,hover,id,accent);
                textRect.top+=20;
                textRect.bottom-=4;
                DrawText(rt,label,keyFormat_.Get(),textRect,hover>.35f?kMusicGold:kInk);
                return;
            }
            const bool entry=id>=400 && id<=404;
            if (entry || id==417 || id==420 || (id>=430 && id<=434) || id==451 || (id>=603 && id<=607)) {
                textRect=Inset(shifted,9,0);
                const auto tint=library && (active || hover>.35f)?kMusicGold:kInk;
                if (glyph!=MenuGlyph::none) {
                    DrawMenuGlyph(rt,glyph,shifted.left+15,mid,hover,id,library?accent:kCyan);
                    textRect.left=shifted.left+29;
                }
                if (entry || id==417) {
                    const auto detail=entry?TrackTime(music_.At(listStart_+id-400).duration):
                        std::to_wstring(music_.Index()+1)+L" / "+std::to_wstring(music_.Count());
                    if (!detail.empty()) {
                        DrawText(rt,detail.c_str(),valueFormat_.Get(),textRect,active?kMusicGold:kInkSoft);
                        textRect.right-=entry?45.f:75.f;
                    }
                }
                if (id==420 && editing_==3) {
                    MeasureText(graphics,label,smallFormat_.Get(),4096,textWidth,textHeight);
                    rt->PushAxisAlignedClip(textRect,D2D1_ANTIALIAS_MODE_ALIASED);
                    textRect.left=std::min(textRect.left,textRect.right-textWidth-1);
                    DrawText(rt,label,smallFormat_.Get(),textRect,tint);
                    rt->PopAxisAlignedClip();
                } else if (auto layout=MusicLabel(graphics,label,smallFormat_.Get(),textRect))
                    DrawOutlinedText(rt,layout.Get(),{textRect.left,textRect.top},tint,1.f,.95f);
                return;
            }
            if (videoOption) {
                const auto ink=selected?kCyan:kInkSoft;
                DrawMenuGlyph(rt,glyph,shifted.left+12,mid,hover,id,ink);
                textRect.left+=23;
                textRect.right-=19;
                DrawText(rt,label,smallFormat_.Get(),textRect,selected || hover>.35f?kInk:kInkSoft);
                if (selected) DrawMenuGlyph(rt,MenuGlyph::queued,shifted.right-12,mid,hover,id,kCyan);
                return;
            }
            if (glyph!=MenuGlyph::none)
                MeasureText(graphics,label,format,rect.right-rect.left,textWidth,textHeight);
            if (glyph != MenuGlyph::none && textWidth + 26.f <= rect.right - rect.left) {
                constexpr float iconSpace = 19.f;
                const float start = cx - (textWidth + iconSpace) * .5f;
                DrawMenuGlyph(rt, glyph, start + 5.5f, cy + offsetY, hover, id, library?accent:0);
                textRect.left += iconSpace;
            }
            DrawText(rt, label, format, textRect, selected?kCyan:library && (active || hover>.35f) ? kMusicGold : kInk, .91f + .08f * hover);
        }
    }

    float Interface::HoverAmount(int id) const
    {
        return (hotId_ == id || capturedId_ == id) ? 1.0f : 0.0f;
    }

    float Interface::Animate(int id, float target, float deltaTime)
    {
        if (!particleMotion_) return target;
        auto [it, inserted] = animations_.try_emplace(id, target);
        if (inserted) return target;
        it->second += (target - it->second) * (1.0f - std::exp(-deltaTime * 18.0f));
        return it->second;
    }

    // -----------------------------------------------------------------------
    // Panels
    // -----------------------------------------------------------------------

    void Interface::DrawDeck(ID2D1RenderTarget* rt, const Settings& s, MenuTravel& menu,
        int side, float height, bool games)
    {
        const auto& nav=navigation_[side];
        const float wing=std::clamp(viewWidth_*.5f-480,0.f,36.f);
        const float width=(side?kRightWidth:kLeftWidth)+wing;
        const float curve=33+wing*.75f;
        const int slots=games?3:side?5:4,first=games?0:side?ColorsPage:CameraPage;
        const float stride=(width-(games?18:12)-curve)/slots;
        const auto& query=games?asteroid_.query:nav.query;
        const int editor=games?4:side;
        const int page=games?asteroid_.page:nav.page;
        auto& dock=docks_[side];
        if(drag_.side==side && GetTickCount64()-drag_.start>=350) drag_.held=true;
        MoveDock(side,width,height);
        const float x=dock.bounds.left,y=dock.bounds.top;
        const float l=x+(side?curve+1:18),r=x+width-(side?18:curve+1);
        dock.content={l,y+138,r,y+height-19};
        auto& row=menu.portals[side];
        row.x=x+(side?curve+1:10);
        row.y=y+31;row.stride=stride;
        chromeRects_.push_back(dock.bounds);
        PanelGlass(rt,side,curve-10,s.overlayOpacity);
        constexpr const wchar_t* labels[]={L"Library",L"Inspect",L"Settings"};
        for(int i=0;i<slots;i++) {
            const int dest=first+i,id=games ? kGameLibrary+i : portalId+dest;
            float left=row.x+i*stride;
            const auto rect=D2D1::RectF(left,y+8,left+stride,y+72);
            bool active=page==dest,hot=hotId_==id || keyFocus_==id || (games ? asteroid_.travel<1 && asteroid_.nextPage==dest : nav.elapsed<1 && !nav.level && nav.slot==dest);
            if(hot) row.hot=float(i+1);
            if(hot || active) FillRounded(rt,Inset(rect,2,2),10,Rgba(0x5395bb,(active?.21f:.14f)*s.overlayOpacity));
            DrawText(rt,games?labels[i]:active?L"Return":pageNames[dest],segmentFormat_.Get(),
                {left,y+49,rect.right,y+69},hot||active?kCyan:kInkSoft);
            AddWidget(id,WidgetType::button,rect);
        }
        if (games) row.hot=10+(row.hot ? row.hot : float(page+1));
        DrawSeparator(rt,l,r,y+76);
        auto field=D2D1::RectF(l,y+87,r-123,y+117);
        FillRounded(rt,field,8,Rgba(0x101A32,s.overlayOpacity));
        StrokeRounded(rt,field,8,Rgba(editing_==editor?kCyan:0xffffff,editing_==editor?.85f:.13f));
        AddWidget(games?kGameSearch:600+side*20,WidgetType::button,field);
        auto hint=editing_==editor?query+L"|":!query.empty()?query:(games?L"Search games":side?L"Search universe":nav.page==MusicPage && nav.leaf[MusicPage]==3?L"Search songs":L"Search flight");
        auto textBounds=Inset(field,9,0);
        if (editing_==editor && !query.empty()) {
            // Scroll the text, never the input or grip, to keep the caret in view.
            float w,h;
            MeasureText(*graphics_,hint.c_str(),smallFormat_.Get(),4096,w,h);
            rt->PushAxisAlignedClip(textBounds,D2D1_ANTIALIAS_MODE_ALIASED);
            textBounds.left=std::min(textBounds.left,textBounds.right-w-1);
            DrawText(rt,hint.c_str(),smallFormat_.Get(),textBounds,kCyan);
            rt->PopAxisAlignedClip();
        } else DrawText(rt,hint.c_str(),smallFormat_.Get(),textBounds,editing_==editor?kCyan:kInkSoft);
        DrawGrip(rt,side,s.overlayOpacity);
    }

    // Rebuild only when the query or the music catalogue changes. Enter can
    // arrive before the next frame, so drawing and activation share this path.
    void Interface::RefreshSearch(int side)
    {
        auto& nav = navigation_[side];
        if (nav.indexedQuery == nav.query) return;
        nav.indexedQuery = nav.query;
        const int slots=side?5:4,first=side?ColorsPage:CameraPage;
        nav.matches.clear();
        if (!nav.query.empty()) {
            const auto searchKey=[](std::wstring& text) {
                std::erase_if(text,[](wchar_t c){return c==L'-' || iswspace(c);});
            };
            std::wstring query=nav.query, candidate;
            searchKey(query);
            auto contains=[&](const wchar_t* name) {
                candidate=name;
                searchKey(candidate);
                return !query.empty() && StrStrIW(candidate.c_str(),query.c_str());
            };
            auto match = [&](const wchar_t* name,int page,int sheet=0,const wchar_t* alias=nullptr) {
                if (contains(name) || (alias && contains(alias)))
                    nav.matches.push_back({std::wstring(pageNames[page])+(page && name!=pageNames[page]?L" · ":L"")+
                        (name==pageNames[page]?L"":name),page,sheet});
            };
            for (int p=first;p<first+slots;p++) {
                match(pageNames[p],p);
                for(int i=0;i<int(std::size(sections[p])) && sections[p][i];i++) match(sections[p][i],p,i);
                int n=0;
                for (const auto& spec : options) if(spec.page==p) {
                    const auto alias=spec.member==&Settings::spectrum ? L"Spectrum" :
                                     spec.member==&Settings::milkyWay ? L"Galaxy" :
                                     spec.member==&Settings::coreLight ? L"Galactic core" :
                                     spec.member==&Settings::farDust ? L"Far dust" :
                                     spec.member==&Settings::telescope ? L"Visible light" : nullptr;
                    match(spec.name,p,OptionLeaf(p,n++),alias);
                }
            }
            if (side) {
                std::wstring tiers;
                for (auto quality : qualityTiers) {
                    if (!tiers.empty()) tiers += L"/";
                    tiers += GetQualityProfile(quality).label;
                }
                match(L"Particle quality",Home,0,tiers.c_str());
                for (auto text:{L"Volumetric density",L"Star richness",L"Generate 4K image"}) match(text,Home);
                for (int i=0;i<bandCount;i++) match(bandNames[i],OpticsPage,2,bandLabels[i]);
                for (auto text:{L"Palette",L"Deep blue",L"Glacier",L"Violet",L"Adaptive",L"Custom color",L"Region tint",L"Nursery",L"Verdant",L"Ember"}) match(text,ColorsPage);
                for (auto text:{L"Save environment",L"Load environment",L"New environment",L"Import settings",L"Export settings"}) match(text,UniversePage);
            } else {
                for (auto text:{L"Auto flight",L"Pause motion",L"Flight speed",L"Field of view",L"Binary star",L"Black hole",L"Reset view"}) match(text,Home);
                match(L"Keyboard guide",CameraPage,1);
                match(L"Playlist",MusicPage);
                for (int a=0;a<musicPacks_.Count();++a) {
                    const auto title=musicPacks_.Title(a);
                    if (contains(title) || contains(L"Albums") || contains(L"GitHub"))
                        nav.matches.push_back({std::wstring(title)+(musicPacks_.Adult(a)?L" · 18+":L" · Pack"),MusicPage,3,a});
                    for (int n=0;n<musicPacks_.Tracks(a);++n) {
                        auto track=musicPacks_.SongTitle(a,n);
                        if (contains(track)) nav.matches.push_back({std::wstring(track)+(musicPacks_.Adult(a)?L" · 18+":L""),MusicPage,3,a,n});
                    }
                }
                match(L"Saved playlists",MusicPage,2);
                match(L"Play next",MusicPage);
                for (auto text:{L"Rename",L"Duplicate",L"Shuffle",L"Add tracks",L"Save",L"Import",L"Export",L"Restore songs"}) match(text,MusicPage,1);
                for (auto text:{L"Song",L"Quality",L"Export MP4",L"Preview 3 s",L"4K",L"Big Bang",L"Show menus",L"Run Guide"}) match(text,VideoPage);
                for (auto text:{L"Generate previews",L"Screenshots",L"Guide videos"}) match(text,VideoPage,1);
            }
        }
    }

    bool Interface::DrawPage(Graphics& g, ID2D1RenderTarget* rt, const Settings& s,
        const UiFrame& frame, float dt, int side, MenuTravel& menu)
    {
        auto& nav = navigation_[side];
        const int first=side?ColorsPage:CameraPage;
        const size_t count = widgets_.size();
        const float pace = Guiding() ? std::max(1.f, s.portalSpeed) : s.portalSpeed;
        const float advance = dt * pace / (nav.level>=2 ? .42f : .70f);
        nav.elapsed = particleMotion_ && s.portalSpeed>0 ?
            std::min(1.f, nav.elapsed + (recordingScene_ ? advance : std::min(kMaxDeckStep, advance))) : 1.f;
        if(nav.elapsed>=.5f && !nav.swapped) {
            nav.swapped=true;
            if(nav.level==3) {
                if(nav.leaf[MusicPage]==3) (album_<0?packPage_:trackPage_)=nav.destination;
                else (nav.leaf[MusicPage]==2?savedStart_:listStart_)=nav.destination*5;
            } else if(nav.level==2) nav.resultOffset=nav.destination;
            else {
                nav.page=nav.target;
                nav.leaf[nav.page]=nav.nextLeaf;
                if (!side && !Guiding()) {
                    album_=nav.nextAlbum;
                    songFocus_=nav.nextSong;
                    if(album_>=0) {packPage_=album_/4;trackPage_=std::max(0,songFocus_)/PackTrackPageSize(album_);}
                }
            }
        }
        const int page=nav.page,leaf=nav.leaf[page];
        int total=0;
        float rowsHeight=0;
        for(const auto& item:options) if(item.page==page) {
            if(OptionLeaf(page,total)==leaf) rowsHeight+=ControlRowHeight(item);
            ++total;
        }
        nav.count=page==MusicPage ? 4 : page==VideoPage ? 2 : total ? OptionLeaf(page,total-1)+1 : 1;
        const float start=nav.count>1?191.f:138.f;
        float height=side?kUniversePanelHeight:kFlightPanelHeight;
        if(page) height=start+55+rowsHeight;
        if(page==CameraPage && leaf) height+=188;
        if(page==MusicPage) {
            height=start+kDeckInset;
            if (leaf==3) {
                const bool tracks=album_>=0 && !Guiding();
                if (!Guiding() && PackPages()>1) height+=kPageLinks;
                if (tracks) {
                    const int size = PackTrackPageSize(album_);
                    const int rows = std::clamp(musicPacks_.Tracks(album_) - trackPage_*size, 0, size);
                    height += 54.f + rows*kSongStride;
                    if (musicPacks_.CanSupport(album_)) height += kSongStride;
                } else {
                    const int rows=std::clamp(musicPacks_.Count()-(Guiding()?0:packPage_*4),0,4);
                    height+=rows?46.f+rows*kAlbumStride:72.f;
                }
            } else if (leaf==1) {
                height+=kPlaylistTools+4*kToolStride+18.f;
            } else {
                const bool saved=leaf==2;
                if(saved && !listsRead_) ReadPlaylists();
                const int entries=saved?int(lists_.size()):music_.Count();
                auto& firstRow=saved?savedStart_:listStart_;
                firstRow=std::clamp(firstRow/5,0,std::max(0,(entries-1)/5))*5;
                if (entries>5) height+=kPageLinks;
                const int rows=std::min(5,entries-firstRow);
                if (!rows) height+=24.f;
                else if (saved) height+=24.f+rows*kToolStride;
                else height+=(rows+1)*kQueueStride+kQueueActions;
            }
        }
        if(page==ColorsPage) {
            height=488;
            if(!lastColors_ && !Guiding()) lastColors_=s;
        } else if(side && !Guiding()) lastColors_.reset();
        if(page==UniversePage) height=518;
        if(page==VideoPage) height=start+kDeckInset+(ExportActive()?136.f:leaf?218.f:
            !music_.Count()?24.f:kMovieActions+kToolHeight+(movie_.snapshot?kToolStride:0.f));
        RefreshSearch(side);
        if (!nav.query.empty()) {
            nav.count=std::max(1,(int(nav.matches.size())+4)/5);
            nav.resultOffset=std::clamp(nav.resultOffset,0,nav.count-1);
            height=(nav.count>1?206.f:153.f)+40.f*std::clamp(int(nav.matches.size())-5*nav.resultOffset,1,5);
        }
        const bool searching=!nav.query.empty();
        DrawDeck(rt,s,menu,side,height);
        const auto& dock=docks_[side];
        const float x=dock.bounds.left,y=dock.bounds.top;
        const float l=dock.content.left,r=dock.content.right;
        auto& row=menu.portals[side];
        float body=y+138;
        auto links=[&](int level,int pages,int current) {
            bool loop=level>=2;
            int n=loop?2:pages;
            float cell=(r-l)*(loop?.32f:1.f/n),spacing=loop?(r-l-cell):cell;
            auto& line=menu.pages[level==3?2:side];
            line={l+(cell-spacing)*.5f,body+16,spacing,0,float(n)};
            if(loop) {
                auto indicator=std::to_wstring(current+1)+L" / "+std::to_wstring(pages);
                DrawText(rt,indicator.c_str(),segmentFormat_.Get(),{l+cell,body,r-cell,body+48},kInkSoft);
            }
            for(int i=0;i<n;i++){
                int id=pageId+side*pageStride+(level==3?4:0)+i;
                float a=l+spacing*i;
                D2D1_RECT_F target{a,body,a+cell,body+48};
                bool active=!loop && i==current,hot=hotId_==id || keyFocus_==id;
                if(active || hot) {
                    if(hot || !line.hot) line.hot=float(i+1);
                    FillRounded(rt,Inset(target,2,1),9,Rgba(0x538ec5,.17f*s.overlayOpacity));
                }
                AddWidget(id,WidgetType::button,target);
                DrawText(rt,loop?(i?L"Next":L"Previous"):sections[page][i],segmentFormat_.Get(),
                    {a,body+28,a+cell,body+45},active||hot?kCyan:kInkSoft);
            }
            if(nav.elapsed<1 && nav.level==level) {
                line.hot=float(nav.link+1);
                row.well=line.x+(nav.link+.5f)*spacing;
                row.wellY=line.y;
            }
            body+=level==3?kPageLinks:59.f;
        };
        if(nav.count>1) {
            body=y+132;
            links(searching?2:1,nav.count,searching?nav.resultOffset:leaf);
        }
        if (!searching && page==MusicPage && leaf==3 && !Guiding() && PackPages()>1)
            links(3,PackPages(),album_<0?packPage_:trackPage_);
        if(!searching && page==MusicPage && (leaf==0 || leaf==2)) {
            int pages=((leaf==2?int(lists_.size()):music_.Count())+4)/5;
            int& index=leaf==2?savedStart_:listStart_;
            if(pages>1) links(3,pages,index/5);
        }
        if(searching){
            if(nav.matches.empty()) DrawText(rt,L"No matching controls",labelFormat_.Get(),{l,body,r,body+28},kInkSoft);
            for(int i=0;i<5 && nav.resultOffset*5+i<int(nav.matches.size());i++) {
                float v=body+i*40;
                DrawButton(g,rt,603+side*20+i,{l,v,r,v+32},nav.matches[nav.resultOffset*5+i].label.c_str(),false,0,s.overlayOpacity);
            }
        } else if(page) DrawTools(g,rt,s,frame,dt,page,l,body,r-l);
        else if(side) DrawUniversePanel(g,rt,s,dt);
        else DrawFlightPanel(g,rt,s,frame,dt);
        if(nav.elapsed<1) {
            float cut=nav.level==3?y+242:nav.level?y+183:y+119;
            row.bounds={x-1,cut,dock.bounds.right+1,y+height+1};
            if(!row.wellY) row.well=row.x+(nav.slot-first+.5f)*row.stride;
            row.phase=nav.elapsed<.5f?2*nav.elapsed:2*nav.elapsed-2;
            row.direction=nav.returning?-1.f:1.f;
            widgets_.resize(count);
        }
        return nav.page != Home;
    }

    void Interface::DrawTools(Graphics& g, ID2D1RenderTarget* rt, const Settings& s, const UiFrame& frame,
        float dt, int page, float x, float y, float width)
    {
        const float opacity = s.overlayOpacity;
        const auto button = [&](int id, const wchar_t* name, int col, int columns, float top) {
            const float gap = page==VideoPage ? kToolGap : 6.f;
            const float step = (width+gap)/columns, h=page==VideoPage?kToolHeight:32.f;
            DrawButton(g,rt,id,D2D1::RectF(x+step*col,top,x+step*(col+1)-gap,top+h),name,false,0,opacity);
        };
        const auto label = [&](const std::wstring& name, float top) {
            DrawText(rt,name.c_str(),labelFormat_.Get(),D2D1::RectF(x,top,x+width,top+24),kInkSoft);
        };
        int leaf=navigation_[page>4].leaf[page], position=0;
        for (int i=0; i<int(std::size(options)); ++i)
        {
            const auto& spec = options[i];
            if (spec.page != page || OptionLeaf(page,position++) != leaf) continue;
            const int id=optionId+i;
            const float value=s.*spec.member;
            if (spec.member==&Settings::telescope) {
                DrawToggle(g,rt,id,x,y,width,spec.name,value>=.5f,dt,opacity);
            } else if (spec.member==&Settings::spectrum) {
                const int band=std::clamp(int(std::round(value)),0,bandCount-1);
                const bool on=s.telescope>=.5f;
                DrawText(rt,spec.name,labelFormat_.Get(),{x,y,x+width*.5f,y+19},kInkSoft);
                DrawText(rt,on?bandNames[band]:L"Visible",valueFormat_.Get(),
                    {x+width*.5f,y,x+width,y+19},on?kCyan:kInkSoft);
                DrawSegmented(g,rt,id,x,y+27,width,bandLabels,bandCount,band,dt,opacity,on);
            } else {
                const float position = GetSliderNormalized(id, s);
                std::wstring text;
                if (IsFlybyControl(spec.member))
                {
                    const float percent = std::round(position * kFlybySteps) - 100.0f;
                    if (value == 0.0f) text = L"Off";
                    else if (percent == 0.0f) text = L"0%";
                    else text = FormatNumber(L"%+.0f%%", percent);
                }
                else if (spec.member == &Settings::dust) text = FormatNumber(value > 0.0005f ? L"%+.2f" : L"%.2f", value);
                else if (spec.member == &Settings::exposure) text = FormatNumber(L"%+.2f EV", value);
                else if (spec.member == &Settings::bloom) text = FormatNumber(L"%.2f", value);
                else if (spec.member == &Settings::overlayOpacity || spec.high == 1) text = FormatNumber(L"%.0f%%", value * 100);
                else text = FormatNumber(L"%.2f×", value);
                DrawSlider(g,rt,s,id,x,y,width,spec.name,text,position,i==0 || i==2 || i==3);
            }
            y += ControlRowHeight(spec);
        }
        if (page == CameraPage && leaf) { DrawFlightGuide(rt,x,y+14,width,frame,opacity); y+=188; }
        if (page == MusicPage) DrawLibrary(g,rt,opacity,x,y,width,leaf);
        if (page == UniversePage) {
            button(300+page,L"Restore defaults",0,1,y+3);
            button(350,L"New environment",0,1,y+43);
            button(351,L"Save environment",0,2,y+83);
            button(352,L"Load environment",1,2,y+83);
            button(353,L"Export settings",0,2,y+123);
            button(354,L"Import settings",1,2,y+123);
            DrawText(rt,L"Other app versions may be incompatible.",tooltipFormat_.Get(),{x,y+162,x+width,y+181},kInkSoft);
            return;
        }
        if (page==VideoPage) {
            if (clip_.Active()) {
                const float progress=clip_.Progress();
                label(clip_.Status(),y);
                label(FormatNumber(L"%.0f%% complete",progress*100),y+32);
                for (int i=0;i<80;i++) {
                    const float u=x+i*width/80;
                    FillRounded(rt,{u,y+73,u+2,y+78},1,Rgba(i<progress*80?kCyan:kInkSoft));
                }
                button(459,L"Cancel export",0,1,y+102);
                return;
            }
            if(movie_.worker.valid()) {
                const auto n=movie_.completed.load(), total=movie_.total.load();
                double seconds=std::chrono::duration<double>(std::chrono::steady_clock::now()-movie_.started).count();
                label(total?std::to_wstring(n)+L" / "+std::to_wstring(total)+L" frames":L"Preparing audio",y);
                if(n>0) {
                    float rate=float(n/std::max(.01,seconds));
                    label(FormatNumber(L"%.1f fps",rate)+L" · "+std::to_wstring(int((total-n)/rate))+L" s remaining",y+32);
                }
                for(int i=0;i<80;i++) {
                    float u=x+i*width/80;
                    FillRounded(rt,D2D1::RectF(u,y+73,u+2,y+78),1,Rgba(i*total<n*80?kCyan:kInkSoft));
                }
                button(459,movie_.cancel?L"Canceling…":L"Cancel export",0,1,y+102);
                return;
            }
            if (leaf==1) {
                DrawText(rt,L"Guide highlights",buttonFormat_.Get(),{x,y,x+width,y+22},kCyan);
                const auto option=[&](int id,int row,bool on,const wchar_t* name,const wchar_t* info) {
                    const float top=y+32+row*52, right=x+width, mid=top+21;
                    const D2D1_RECT_F bounds={x,top,right,top+42};
                    AddWidget(id,WidgetType::button,bounds);
                    const float hot=Animate(id,hotId_==id || keyFocus_==id || capturedId_==id?1.f:0.f,buttonStep_);
                    const unsigned color=id==previewImages?kCyan:0xC4A5FF;
                    FillRounded(rt,bounds,11,Rgba(color,((on?.13f:.035f)+hot*.09f)*opacity));
                    StrokeRounded(rt,Inset(bounds,.5f,.5f),11,Rgba(color,(on?.55f:.18f)+.22f*hot),1);
                    DrawButtonParticles(rt,bounds,id,hot,opacity);
                    DrawMenuGlyph(rt,ButtonGlyph(id),x+16,mid,hot,id,on?color:kInkSoft);
                    if (on) DrawMenuGlyph(rt,MenuGlyph::queued,right-15,mid,hot,id,color);
                    DrawText(rt,name,labelFormat_.Get(),{x+31,top,right-126,top+42},on?kInk:kInkSoft);
                    DrawText(rt,info,valueFormat_.Get(),{right-126,top,right-30,top+42},on?color:kInkSoft);
                };
                option(previewImages,0,movie_.screenshots,L"Screenshots",L"5 × 4K PNG");
                option(previewVideos,1,movie_.videos,L"Videos",L"2 × 20 s · 1080p");
                const bool enabled=movie_.screenshots || movie_.videos;
                DrawText(rt,!enabled?L"Select screenshots or videos":movie_.videos?
                    L"Silent videos · No live feeds":L"5 different Guide lessons",
                    segmentFormat_.Get(),{x,y+138,x+width,y+166},kInkSoft);
                DrawButton(g,rt,generatePreviews,{x,y+178,x+width,y+218},L"Generate previews",false,0,opacity);
                return;
            }
            if (!music_.Count()) { label(L"Add a song in Music",y);return; }
            int index=movie_.selected>=0 && movie_.selected<music_.Count()?movie_.selected:music_.Index();
            auto& track=music_.At(index);
            const float inset=kToolHeight+kToolGap;
            DrawButton(g,rt,450,{x,y,x+kToolHeight,y+kToolHeight},L"‹",false,0,opacity);
            DrawButton(g,rt,451,{x+inset,y,x+width-inset,y+kToolHeight},track.title.c_str(),false,0,opacity);
            DrawButton(g,rt,452,{x+width-kToolHeight,y,x+width,y+kToolHeight},L"›",false,0,opacity);
            button(453,L"Electron",0,2,y+kToolStride);
            button(454,L"Big Bang",1,2,y+kToolStride);
            button(showMenus,L"Show menus",0,2,y+2*kToolStride);
            button(runGuide,L"Run Guide",1,2,y+2*kToolStride);
            const wchar_t* names[]={L"Low",L"Medium",L"High"};
            for(int i=0;i<3;i++) button(455+i,names[i],i,3,y+3*kToolStride);
            const bool missing=!track.remote && track.path.empty();
            const int mb=int(std::ceil((Video::rates[movie_.quality]+.192)*track.duration/8));
            const auto size=mb>0 ? TrackTime(track.duration)+L"  ·  ≈ "+std::to_wstring(mb)+L" MB" : L"Checking duration…";
            DrawText(rt,missing?L"Relink this track in Music first":L"4K  ·  30 fps  ·  H.264 / AAC",
                segmentFormat_.Get(),{x,y+178,x+width,y+197},missing?kMusicGold:kInk);
            DrawText(rt,size.c_str(),segmentFormat_.Get(),{x,y+199,x+width,y+218},kInkSoft);
            button(458,L"Preview 3 s",0,2,y+kMovieActions);
            button(460,L"Export MP4",1,2,y+kMovieActions);
            if(movie_.snapshot) button(461,L"Use current view",0,1,y+kMovieActions+kToolStride);
        }
        if (page == ColorsPage) DrawColors(g,rt,s,x,y,width);
        if (page != ColorsPage && page != VideoPage && page != MusicPage)
            button(300+page,L"Restore defaults",0,1,y+3);
    }

    void Interface::Navigate(int side,int page,int leaf)
    {
        auto& nav=navigation_[side];
        if (nav.elapsed<1) return;
        editing_=-1;
        nav.query.clear();
        nav.resultOffset=0;
        if (!side) {
            nav.nextAlbum=nav.nextSong=confirmPack_=-1;
            if (page==MusicPage && leaf==3 && !recordingScene_) musicPacks_.Refresh();
        }
        nav.slot=page?page:(nav.page?nav.page:(side?ColorsPage:CameraPage));
        nav.returning=!page || (page==nav.page && leaf<nav.leaf[page]);
        nav.target=page;
        nav.nextLeaf=leaf;
        nav.level=0;nav.swapped=false;
        nav.elapsed=0;
        controlOrbit_.age=kControlOrbitDuration;
    }

    bool Interface::HandleText(UINT message,WPARAM key,Settings& s,bool repeated)
    {
        if(message==WM_KILLFOCUS) {quick_=false;keyFocus_=0;}
        if (gamesPlaying_) return false;
        // The game gets first refusal. Swallow residual presses while its controls
        // replace ours, but let button-up messages release any Windows capture.
        if (gamesOpacity_ < 1.f && (message == WM_LBUTTONDOWN || message == WM_LBUTTONDBLCLK ||
            message == WM_MOUSEWHEEL || message == WM_CONTEXTMENU || message == WM_CHAR ||
            (message == WM_KEYDOWN && key != VK_F11 && key != VK_F12))) return true;
        if (gamesOverlay_ && message == WM_KEYDOWN && key == VK_ESCAPE && editing_ < 0 && !quick_ && drag_.side < 0) {
            if (!repeated) pendingActions_ |= uiActionGames;
            return true;
        }
        if (message==WM_KEYDOWN && repeated && (key==VK_RETURN || key==VK_SPACE) &&
            editing_<0 && !quick_ && (keyFocus_==kIdMiniGames || IsGameControl(keyFocus_))) return true;
        if (Inspecting() && message==WM_KEYDOWN && editing_<0 && !quick_ && drag_.side<0 &&
            AsteroidKey(key,repeated,s)) return true;
        if (message==WM_KEYDOWN && key==VK_ESCAPE && clip_.Active() && !Guiding()) {
            ToolAction(459,s);return true;
        }
        if(startingGuide_ && message==WM_KEYDOWN && key==VK_ESCAPE) {EndGuide(s);return true;}
        if(message==WM_KEYDOWN && showingRoom_ && editing_<0 && !chillzone_.Typing() &&
           (key=='M' || (!Guiding() && key==VK_ESCAPE)) && GetKeyState(VK_CONTROL)>=0 &&
           GetKeyState(VK_MENU)>=0 && chillzone_.Key(key)) return true;
        if(message==WM_KEYDOWN && !Guiding()) {
            if(Viewing()) {chillzone_.Key(key);return true;}
            // Holding an arrow must not keep reallocating the two neighboring presets.
            if (repeated && !quick_ && editing_<0 && IsQuality(keyFocus_) && key>=VK_LEFT && key<=VK_DOWN)
                return true;
            if(editing_<0 && NavigateKey(key,s)) return true;
        }
        if(Guiding() && message==WM_KEYDOWN && key!=VK_F11) {
            if(clip_.Active()) {if(key==VK_ESCAPE) clip_.Cancel();return true;}
            if(key==VK_HOME){ Visit(0,s);return true;}
            if(key==VK_END){ Visit(int(tour.size())-1,s);return true;}
            if(key==VK_ESCAPE) EndGuide(s);
            else if(key==VK_RIGHT || key==VK_RETURN) Visit(RequestedStep()+1,s);
            else if(key==VK_LEFT) Visit(RequestedStep()-1,s);
            else if(key==VK_SPACE) holdTour_=!holdTour_;
            return true;
        }
        if(Guiding() && message==WM_MOUSEWHEEL) return true;
        if(!Guiding() && editing_<0 && message==WM_KEYDOWN && navigation_[0].page==MusicPage &&
           !navigation_[0].leaf[MusicPage] && !s.hideInterface && !chillzone_.Typing() && (GetKeyState(VK_CONTROL)<0)) {
            if(key==VK_UP || key==VK_DOWN) {
                ToolAction(key==VK_UP?406:407,s);
                return true;
            }
        }
        if (editing_<0 || s.hideInterface) return false;
        if (message==WM_KILLFOCUS) editing_=-1;
        if (message==WM_KEYDOWN) return true;
        if (message!=WM_CHAR || editing_<0) return false;
        auto& nav=navigation_[editing_==1];
        auto& text=editing_<2 ? nav.query : editing_==2 ? hex_ : editing_==4 ? asteroid_.query : listName_;
        if (key==VK_ESCAPE || key==VK_RETURN || key==VK_TAB) {
            if (editing_==4) {
                if (key==VK_RETURN && !text.empty()) {
                    // Enter can arrive before another frame has drawn the new query.
                    for (int i=0; i<int(std::size(gameResults)); ++i)
                        if (gameResults[i].Matches(text)) {AsteroidAction(kGameResult+i,s);return true;}
                    return true; // Keep editing an unmatched query.
                } else text.clear();
            } else if (editing_<2 && key==VK_RETURN && !text.empty()) {
                RefreshSearch(editing_);
                const size_t index = size_t(nav.resultOffset) * 5;
                if (index >= nav.matches.size() || nav.elapsed < 1.f) return true;
                OpenResult(editing_,nav.matches[index]);
            } else if (editing_<2) { nav.resultOffset=0; nav.query.clear(); }
            editing_=-1;
            return true;
        }
        if (key==VK_BACK && !text.empty()) text.pop_back();
        else if (key>=32 && key!=127 && text.size()<(editing_==2?6u:24u) &&
            (editing_!=2 || iswxdigit(wchar_t(key)))) text+=wchar_t(key);
        if (editing_==2 && text.size()==6) {
            s.colors[channel_]=wcstoul(text.c_str(),nullptr,16);
            s.palette=Palette::custom;
        }
        if (editing_<2) nav.resultOffset=0;
        if (editing_==4) asteroid_.CancelImpact();
        return true;
    }

    namespace
    {
        std::wstring ChooseFile(HWND owner,const wchar_t* filter,const wchar_t* ext,const wchar_t* suggested=nullptr)
        {
            wchar_t path[4096]{};
            if(suggested) wcsncpy_s(path,suggested,_TRUNCATE);
            OPENFILENAMEW dialog{sizeof(dialog)};
            dialog.hwndOwner=owner; dialog.lpstrFile=path; dialog.nMaxFile=DWORD(std::size(path));
            dialog.lpstrFilter=filter; dialog.lpstrDefExt=ext;
            dialog.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|(suggested?OFN_OVERWRITEPROMPT:OFN_FILEMUSTEXIST);
            if (suggested?GetSaveFileNameW(&dialog):GetOpenFileNameW(&dialog)) return path;
            return {};
        }
        std::vector<std::wstring> ChooseTracks(HWND owner)
        {
            std::vector<wchar_t> paths(65536);
            OPENFILENAMEW dialog{sizeof(dialog)};
            dialog.hwndOwner=owner;
            dialog.lpstrFile=paths.data();
            dialog.nMaxFile=DWORD(paths.size());
            dialog.lpstrFilter=L"Local audio\0*.mp3;*.wav\0";
            dialog.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|OFN_FILEMUSTEXIST|OFN_ALLOWMULTISELECT;
            if(!GetOpenFileNameW(&dialog)) return {};

            const wchar_t* name=paths.data()+wcslen(paths.data())+1;
            if(!*name) return {paths.data()};
            const std::filesystem::path folder(paths.data());
            std::vector<std::wstring> files;
            for(;*name;name+=wcslen(name)+1) files.push_back((folder/name).wstring());
            return files;
        }

        std::filesystem::path LibraryFolder()
        {
            PWSTR local=nullptr;
            if(FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&local))) return {};
            std::filesystem::path folder(local);
            CoTaskMemFree(local);
            return folder/L"PUvniverse"/L"Playlists";
        }

        bool ValidName(const std::wstring& name)
        {
            return !name.empty() && name.size()<=64 && name.back()!=L'.' && name.back()!=L' ' &&
                name.find_first_of(L"/\\:<>\"|?*")==std::wstring::npos;
        }

        constexpr wchar_t playlistFilter[]=L"PUvniverse playlist\0*.puvlist\0";
        constexpr wchar_t colorFilter[]=L"PUvniverse colors\0*.puvcolors\0";

        std::wstring Hex(unsigned rgb)
        {
            wchar_t value[8]{};
            swprintf_s(value,L"%06X",rgb);
            return value;
        }
    }

    void Interface::BeginPreviews(const Settings& settings,const Camera& camera,const Universe& universe,double time,bool cpu)
    {
        if(ExportActive() || Guiding() || (!movie_.screenshots && !movie_.videos)) return;
        ComPtr<IFileOpenDialog> dialog;
        ComPtr<IShellItem> folder;
        DWORD flags=0;
        HRESULT hr=CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&dialog));
        if(SUCCEEDED(hr)) hr=dialog->GetOptions(&flags);
        if(SUCCEEDED(hr)) hr=dialog->SetOptions(flags|FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST);
        if(SUCCEEDED(hr)) hr=dialog->SetTitle(L"Choose where to save your PUvniverse previews");
        if(SUCCEEDED(hr)) hr=dialog->Show(window_);
        if(hr==HRESULT_FROM_WIN32(ERROR_CANCELLED)) return;
        if(SUCCEEDED(hr)) hr=dialog->GetResult(&folder);
        PWSTR selected=nullptr;
        if(SUCCEEDED(hr)) hr=folder->GetDisplayName(SIGDN_FILESYSPATH,&selected);
        if(FAILED(hr)) {ShowToast(L"Cannot open the preview folder",false);return;}
        std::wstring path(selected);
        CoTaskMemFree(selected);

        CapturePlan plan;
        if (movie_.screenshots) {
            // Different subjects, sampled without replacement. Only include
            // visual lessons with no playlist names, local files or live feeds.
            std::mt19937 engine(std::random_device{}());
            std::vector<int> groups={Home,CameraPage,ElectronPage,SkyPage,ColorsPage,StarsPage,CloudsPage,OpticsPage};
            std::shuffle(groups.begin(),groups.end(),engine);
            for (const int page:groups) {
                std::vector<int> choices;
                for (int i=0;i<int(tour.size());++i) if(tour[i].page==page &&
                    (tour[i].member || tour[i].effect==Lesson::palette)) choices.push_back(i);
                if (!choices.empty()) plan.stills.push_back(choices[std::uniform_int_distribution<size_t>(0,choices.size()-1)(engine)]);
                if (plan.stills.size()==5) break;
            }
        }
        if (movie_.videos) {
            // Address lessons by the controls they drive so the tour can grow.
            for (float Settings::*key : std::initializer_list<float Settings::*>{&Settings::flightSpeed,&Settings::fieldOfView,&Settings::motionSpeed,
                &Settings::overlayOpacity,nullptr,&Settings::colored,&Settings::twinkle,&Settings::dust}) {
                auto found=std::find_if(tour.begin(),tour.end(),[&](const Lesson& step) {
                    return key ? step.member==key : step.effect==Lesson::palette;
                });
                if (found==tour.end()) {ShowToast(L"Guide lesson unavailable",false);return;}
                plan.lessons.push_back(int(found-tour.begin()));
            }
        }
        const LoadingScope loading(window_);
        clip_.Start(*this,FlightSnapshot{camera,universe,settings,time,{}},path,cpu,std::move(plan));
    }

    void Interface::BeginGuideClip(Settings& s,const Camera& camera,const Universe& universe,double time,bool cpu)
    {
        if(!Guiding() || clip_.Active() || pendingStep_>=0) return;
        if(movie_.worker.valid()) {ShowToast(L"Finish the current export first",false);return;}
        std::wstring name=L"PUvniverse - Guide "+std::to_wstring(tourStep_+1)+L" - "+tour[tourStep_].name;
        auto path=ChooseFile(window_,L"MPEG-4 video\0*.mp4\0",L"mp4",name.c_str());
        if(path.empty()) return;
        if(_wcsicmp(std::filesystem::path(path).extension().c_str(),L".mp4")) {ShowToast(L"Choose an MP4 file",false);return;}
        // The offline recording can restart the lesson without resetting the live lens.
        CapturePlan plan;
        plan.lessons.push_back(tourStep_);
        const LoadingScope loading(window_);
        clip_.Start(*this,FlightSnapshot{camera,universe,GuideDefaults(s),time,{}},path,cpu,std::move(plan));
        if (clip_.Active()) holdTour_=true;
    }

    void Interface::BeginMovie(const Settings& settings,const Camera& camera,const Universe& universe,double time,bool preview,bool cpu)
    {
        if(ExportActive()) { ShowToast(L"Finish the current export first",false);return; }
        if(!music_.Count()) return;
        const int index=movie_.selected>=0 && movie_.selected<music_.Count()?movie_.selected:music_.Index();
        auto track=music_.At(index);
        if(!track.remote && track.path.empty()) { ShowToast(L"Relink the song in Music first",false);return; }
        auto path=ChooseFile(window_,L"MPEG-4 video\0*.mp4\0", L"mp4", preview?L"PUvniverse preview":L"PUvniverse");
        if(path.empty()) return;
        if(_wcsicmp(std::filesystem::path(path).extension().c_str(),L".mp4")) { ShowToast(L"Choose an MP4 file",false);return; }
        const LoadingScope loading(window_);
        if(preview || !movie_.snapshot || movie_.snapshot->song!=track.key)
            movie_.snapshot=FlightSnapshot{camera,universe,settings,time,track.key};
        movie_.selected=index;
        if (movie_.menus) {
            CapturePlan plan;
            plan.track=track;
            plan.preview=preview;
            // Match the browser tour and skip pages that can reveal file names.
            if (movie_.guide) for (int i=0;i<int(tour.size());++i)
                if (tour[i].page!=MusicPage && tour[i].page!=VideoPage) plan.lessons.push_back(i);
            movie_.started=std::chrono::steady_clock::now();
            clip_.Start(*this,*movie_.snapshot,path,cpu,std::move(plan));
            return;
        }
        try { movie_.Start(track,path,preview,cpu); }
        catch(...) { ShowToast(L"Could not start video export",false); }
    }

    void Interface::OpenResult(int side, const Navigation::Match& item)
    {
        Navigate(side,item.destination,item.sheet);
        if (!side && item.album>=0) {
            navigation_[0].nextAlbum=item.album;
            navigation_[0].nextSong=item.song;
        }
    }

    void Interface::PackAction(int id)
    {
        auto& nav=navigation_[0];
        if (Guiding() || nav.elapsed<1 || nav.page!=MusicPage || nav.leaf[MusicPage]!=3 || !nav.query.empty()) return;
        if (id==packBack || id<packDownload) {
            // Change the visible record only at the midpoint of the Packs portal transit.
            nav.nextAlbum=id==packBack ? -1 : id-packBrowse;
            nav.nextSong=confirmPack_=-1;
            nav.target=MusicPage;
            nav.nextLeaf=nav.link=3;
            nav.level=1;
            nav.returning=id==packBack;
            nav.swapped=false;
            nav.elapsed=0;
            return;
        }
        if (id == packFolder) {
            if (!musicPacks_.OpenFolder(window_, album_)) ShowToast(L"Download this pack first",false);
            return;
        }
        const bool support = id == packSupport;
        const int album = id >= songDownload ? album_ : id - packDownload;
        const int song = id >= songDownload && !support ? id - songDownload : -1;
        if (album<0 || album>=musicPacks_.Count() || song>=musicPacks_.Tracks(album)) return;
        if (musicPacks_.Busy()) { ShowToast(L"Finish the current download first",false); return; }
        const bool local=musicPacks_.Ready(album,song);
        if (!support && local && musicPacks_.InQueue(album,music_,song)) { ShowToast(L"Already in the queue",true); return; }
        if (musicPacks_.Adult(album) && (id!=confirmPack_ || GetTickCount64()>=confirmUntil_)) {
            confirmPack_=id;
            confirmUntil_=GetTickCount64()+12000;
            ShowToast(L"18+ · Lyrics reference marijuana",false);
            return;
        }
        confirmPack_=-1;
        const auto action = support ? MusicPacks::Action::support :
            local ? MusicPacks::Action::add : MusicPacks::Action::acquire;
        if (!musicPacks_.Start(window_, album, action, song))
            ShowToast(L"Could not start the download",false);
    }

    void Interface::DrawPacks(Graphics& g, ID2D1RenderTarget* rt, float opacity, float x, float y, float width)
    {
        constexpr uint32_t accents[] = {0x72EAFF, 0xC39BFF, 0xFFB878, 0x70F4C0};

        constexpr uint32_t gold = kMusicGold;
        const float right = x + width;
        const float t = particleMotion_ ? particleTime_ : 0.f;
        const auto card = [&](int id, D2D1_RECT_F bounds, uint32_t accent, bool selected = false) {
            AddWidget(id, WidgetType::button, bounds);
            const float heat = Animate(id, HoverAmount(id) || keyFocus_ == id ? 1.f : 0.f, buttonStep_);
            const bool pressed = capturedId_ == id && hotId_ == id;
            const auto ink = selected || heat > .4f ? gold : accent;
            FillRounded(rt,bounds,10,Rgba(0x050D22,.53f*opacity));
            FillRounded(rt,bounds,10,Rgba(ink,(.095f+.15f*heat+(pressed?.14f:0.f))*opacity));
            StrokeRounded(rt,Inset(bounds,.5f,.5f),9.5f,Rgba(ink,selected?.84f:.25f+.42f*heat),selected?1.35f:1.f);
            DrawButtonParticles(rt,bounds,id,heat,opacity);
            return heat;
        };
        const auto fit = [&](const wchar_t* text, IDWriteTextFormat* format, D2D1_RECT_F box, uint32_t ink) {
            if (auto layout=MusicLabel(g,text,format,box))
                DrawOutlinedText(rt,layout.Get(),{box.left,box.top},ink,1.f,.95f);
        };
        const auto action = [&](int a, int n, float top) {
            const bool pack = n < 0;
            const int id = pack ? packDownload+a : songDownload+n;
            const bool local = musicPacks_.Ready(a,n);
            const bool queued = local && musicPacks_.InQueue(a,music_,n);
            const bool current = musicPacks_.Active()==a && musicPacks_.ActiveSong()==n;
            const bool confirm = confirmPack_==id && GetTickCount64()<confirmUntil_;
            const bool selected = current || confirm || (!pack && n==songFocus_);
            const float heat = card(id,{pack?right-52:x,top,right,top+(pack?51.f:30.f)},accents[a%4],selected);
            const auto ink = selected || heat>.4f ? gold : queued ? kPositive : accents[a%4];
            const float cx = right-(pack?26.f:15.f), cy = top+(pack?16.f:15.f);
            const auto glyph = confirm ? MenuGlyph::confirm : queued ? MenuGlyph::queued :
                local ? MenuGlyph::plus : MenuGlyph::download;
            if (current) {
                for (int i=0;i<12;++i) {
                    const float angle = t*4.f-i*.48f;
                    if (auto* brush = ColorBrush(rt,ink,1.f-.072f*i))
                        rt->FillEllipse(D2D1::Ellipse({cx+6*std::cos(angle),cy+6*std::sin(angle)},.96f,.96f),brush);
                }
            } else if (pack || !confirm) DrawMenuGlyph(rt,glyph,cx,cy,heat,id,ink);
            const auto caption = current ? std::to_wstring(musicPacks_.Progress())+L"%" :
                std::wstring(confirm ? L"18+" : queued ? L"Queued" : local ? L"Add" : L"Pack");
            if (pack) {
                fit(caption.c_str(),keyFormat_.Get(),{right-51,top+26,right-1,top+46},ink);
            } else {
                const wchar_t number[]{wchar_t(L'0'+(n+1)/10),wchar_t(L'0'+(n+1)%10),0};
                DrawText(rt,number,keyFormat_.Get(),{x+3,top,x+28,top+30},ink);
                const float end = current ? right-64 : right-32;
                fit(musicPacks_.SongTitle(a,n),smallFormat_.Get(),{x+31,top,end,top+30},selected?gold:kInk);
                if (current || confirm) fit(caption.c_str(),keyFormat_.Get(),
                    {end+3,top,current?right-26:right-3,top+30},ink);
            }
        };
        if (album_>=0 && !Guiding()) {
            const auto accent = accents[album_%4];
            const float h = card(packBack,{x,y,x+73,y+30},accent);
            DrawMenuGlyph(rt,MenuGlyph::back,x+15,y+15,h,packBack,h>.4f?gold:accent);
            DrawText(rt,L"Packs",segmentFormat_.Get(),{x+22,y,x+68,y+30},kInk);
            fit(musicPacks_.Title(album_),labelFormat_.Get(),{x+83,y,right,y+30},accent);
            DrawText(rt,musicPacks_.Adult(album_) ? L"18+ · Lyrics reference marijuana" : L"Choose a song to download",
                smallFormat_.Get(),{x+1,y+34,right,y+56},musicPacks_.Adult(album_)?gold:kInkSoft);
            float tracksTop = y + 60.f;
            if (musicPacks_.CanSupport(album_)) {
                const float split = x + width * .59f;
                const bool confirm = confirmPack_ == packSupport && GetTickCount64() < confirmUntil_;
                const bool working = musicPacks_.Active() == album_ && musicPacks_.ActiveSong() < 0;
                const auto label = working ? std::to_wstring(musicPacks_.Progress()) + L"%" :
                    std::wstring(confirm ? L"Confirm 18+" : L"Support & download");
                DrawButton(g,rt,packSupport,{x,tracksTop,split-3.f,tracksTop+30.f},label.c_str(),confirm,0,opacity);
                DrawButton(g,rt,packFolder,{split+3.f,tracksTop,right,tracksTop+30.f},L"Open folder",false,0,opacity);
                tracksTop += kSongStride;
            }
            const int size = PackTrackPageSize(album_);
            const int first = trackPage_*size;
            for (int n = first; n < std::min(musicPacks_.Tracks(album_), first+size); ++n)
                action(album_,n,tracksTop+(n-first)*kSongStride);
            return;
        }
        DrawText(rt,musicPacks_.Syncing()?L"Checking GitHub…":L"Music packs · GitHub",toastFormat_.Get(),{x+1,y,right,y+20},kInk);
        if (!musicPacks_.Count()) {DrawText(rt,L"No music packs available",smallFormat_.Get(),{x,y+40,right,y+72},kInkSoft);return;}
        const int start=Guiding()?0:packPage_*4;
        const int rows=std::clamp(musicPacks_.Count()-start,0,4);
        for (int a=start;a<start+rows;++a) {
            const float top=y+26+kAlbumStride*(a-start), edge=right-52-kToolGap;
            const int count=musicPacks_.Tracks(a);
            const float heat=card(packBrowse+a,{x,top,edge,top+51},accents[a%4]);
            const auto ink = heat>.4f ? gold : accents[a%4];
            DrawAlbumRecord(rt,x+24,top+25.5f,a,accents[a%4],heat);
            const float textX=x+46;
            float w,h;
            MeasureText(g,musicPacks_.Title(a),toastFormat_.Get(),512,w,h);
            const bool arrow = w+20 < edge-textX;
            fit(musicPacks_.Title(a),toastFormat_.Get(),{textX,top+5,edge-(arrow?18.f:6.f),top+26},heat>.4f?gold:kInk);
            if (arrow) DrawMenuGlyph(rt,MenuGlyph::forward,edge-11,top+16,heat,packBrowse+a,ink);
            const float size=musicPacks_.Bytes(a)/1048576.f;
            auto info=std::to_wstring(count)+(count==1?L" song · ":L" songs · ")+FormatNumber(size>=100.f?L"%.0f MB":L"%.1f MB",size);
            if (musicPacks_.Adult(a))
                DrawText(rt,L"18+",keyFormat_.Get(),{edge-29,top+25,edge-3,top+45},gold);
            fit(info.c_str(),smallFormat_.Get(),{textX,top+25,edge-(musicPacks_.Adult(a)?30.f:6.f),top+45},ink);
            action(a,-1,top);
        }
        const auto footer=y+26+rows*kAlbumStride;
        DrawText(rt,L"Save a playlist to keep the songs",tooltipFormat_.Get(),{x,footer,right,footer+20},kInkSoft);
    }

    void Interface::ReadPlaylists()
    {
        lists_.clear();
        auto folder=LibraryFolder();
        std::error_code ec;
        if(!folder.empty()) {
            std::filesystem::directory_iterator it(folder,ec),end;
            for(;!ec && it!=end;it.increment(ec))
                if(it->path().extension()==L".puvlist" && it->is_regular_file(ec) && !it->is_symlink(ec))
                    lists_.push_back(it->path().stem().wstring());
        }
        std::sort(lists_.begin(),lists_.end());
        listsRead_=true;
    }

    void Interface::TurnList(int delta)
    {
        auto& nav=navigation_[0];
        if(nav.elapsed<1) return;
        bool saved=nav.leaf[MusicPage]==2;
        int pages=((saved?int(lists_.size()):music_.Count())+4)/5;
        const bool packs=nav.leaf[MusicPage]==3;
        if(packs) pages=PackPages();
        if(pages<2) return;
        int index=packs?(album_<0?packPage_:trackPage_):(saved?savedStart_:listStart_)/5;
        nav.destination=(index+pages+delta)%pages;
        nav.returning=delta<0;
        nav.link=int(delta>0);
        nav.level=3; nav.swapped=false;nav.elapsed=0;
    }

    void Interface::DrawLibrary(Graphics& g,ID2D1RenderTarget* rt,float opacity,float x,float y,float width,int leaf)
    {
        auto button=[&](int id,const wchar_t* name,int i,int count,float top) {
            const float step=(width+kToolGap)/count;
            const float h=count==4?kQueueActions:kToolHeight;
            DrawButton(g,rt,id,D2D1::RectF(x+i*step,top,x+(i+1)*step-kToolGap,top+h),name,false,0,opacity);
        };
        auto title=[&](const std::wstring& name,float top) {
            const auto ink = leaf==2 ? 0xC39BFFu : 0x72EAFFu;
            DrawMenuGlyph(rt,leaf==2?MenuGlyph::folder:MenuGlyph::note,x+9,top+12,0,410+leaf,ink);
            DrawText(rt,name.c_str(),labelFormat_.Get(),D2D1::RectF(x+23,top,x+width,top+24),kInkSoft);
        };
        if (leaf==3) return DrawPacks(g,rt,opacity,x,y,width);
        if (leaf==2) {
            title(lists_.empty()?L"No playlists saved yet":L"Saved on this device",y);
            for(int i=0;i<5 && savedStart_+i<int(lists_.size());i++)
                button(430+i,lists_[savedStart_+i].c_str(),0,1,y+34+i*kToolStride);
            return;
        }
        if (leaf) {
            title(L"Playlist name",y);
            button(420,(listName_+(editing_==3?L"|":L"")).c_str(),0,1,y+28);
            const float tools=y+kPlaylistTools;
            button(410,L"Add track",0,2,tools); button(411,L"Shuffle",1,2,tools);
            button(412,L"Save",0,2,tools+kToolStride); button(421,L"Duplicate",1,2,tools+kToolStride);
            button(413,L"Import",0,2,tools+2*kToolStride); button(414,L"Export",1,2,tools+2*kToolStride);
            button(415,L"Restore songs",0,2,tools+3*kToolStride);
            if(!savedName_.empty()) button(422,L"Rename",1,2,tools+3*kToolStride);
            else button(423,L"Saved lists",1,2,tools+3*kToolStride);
            const auto footer=tools+4*kToolStride;
            DrawText(rt,L"Local files stay on this device",tooltipFormat_.Get(),{x,footer,x+width,footer+18},kInkSoft);
            return;
        }
        if (!music_.Count()) {title(L"Add music in Manage or Packs",y);return;}
        DrawButton(g,rt,417,{x,y,x+width,y+31},music_.Title(),false,0,opacity);
        const int rows=std::min(5,music_.Count()-listStart_);
        for (int i=0;i<rows;++i) {
            int index=i+listStart_;
            auto& item=music_.At(index);
            const bool missing=!item.remote && item.path.empty();
            const float top=y+(i+1)*kQueueStride;
            const bool next=index!=music_.Index() && index!=music_.Index()+1 && !missing;
            DrawButton(g,rt,400+i,{x,top,x+width-(next?34+kToolGap:0),top+31},
                missing?(L"Locate · "+item.title).c_str():item.title.c_str(),false,0,opacity);
            if(next)
                DrawButton(g,rt,440+i,D2D1::RectF(x+width-34,top,x+width,top+31),L"+1",false,0,opacity);
        }
        const float tools=y+(rows+1)*kQueueStride;
        button(406,L"Up",0,4,tools);button(407,L"Down",1,4,tools);
        button(408,L"Remove",2,4,tools);button(410,L"Add",3,4,tools);
    }

    namespace
    {
        unsigned Wheel(float x,float y,float brightness)
        {
            float h = std::atan2(y,x)*3/std::numbers::pi_v<float>+6;
            float sat=Clamp01(std::hypot(x,y));
            auto c=[&](float offset) {
                float v=Clamp01(std::abs(std::fmod(h+offset,6.f)-3)-1);
                return unsigned(std::round(255*brightness*Lerp(1,v,sat)));
            };
            return (c(0)<<16)|(c(4)<<8)|c(2);
        }
    }

    void Interface::PickColor(float x,float y,const Widget& widget,Settings& s)
    {
        unsigned& color=s.colors[channel_];
        auto r=widget.rect;
        if(widget.id==328) {
            float value=std::max({color>>16,(color>>8)&255,color&255})/255.f;
            color=Wheel((x-r.left)/55-1,(y-r.top)/55-1,value>0?value:1.f);
        } else {
            auto peak=std::max({color>>16,(color>>8)&255,color&255,1u});
            float gain=std::max(.004f,Clamp01((x-r.left)/(r.right-r.left)));
            auto scale=[&](int bit){return unsigned(std::round(float((color>>bit)&255)*255*gain/peak))<<bit;};
            color=color?scale(16)|scale(8)|scale(0):unsigned(255*gain)*0x10101;
        }
        s.palette=Palette::custom;
    }

    void Interface::DrawColors(Graphics& g, ID2D1RenderTarget* rt,const Settings& s,float x,float y,float width)
    {
        const wchar_t* presets[]={L"Nursery",L"Verdant",L"Ember",L"Adaptive",L"Deep blue",L"Glacier",L"Violet",L"Custom"};
        const wchar_t* channels[]={L"Cool",L"Pale",L"Warm",L"Accent"};
        float step=(width+6)/4;
        for(int i=0;i<12;i++){
            int col=i%4;
            float u=x+step*col,v=y+38*(i/4)+(i>=8?10:0);
            auto b=D2D1::RectF(u,v,u+step-6,v+31);
            int id=i<8?310+i:320+col;
            bool selected=i<8?int(s.palette)==i:channel_==col;
            FillRounded(rt,b,8,Rgba(0xffffff,s.overlayOpacity*(hotId_==id?.19f:.08f)));
            StrokeRounded(rt,b,8,Rgba(i<8?kCyan:s.colors[col],selected?.94f:.22f));
            DrawText(rt,i<8?presets[i]:channels[col],tooltipFormat_.Get(),b,selected?kCyan:kInk);
            if(i>=8) FillRounded(rt,D2D1::RectF(u+9,v+27,u+step-15,v+29),1,Rgba(s.colors[col]));
            AddWidget(id,WidgetType::button,b);
        }
        float cy=y+195,cx=x+58;
        ComPtr<ID2D1SolidColorBrush> brush;
        rt->CreateSolidColorBrush(Rgba(kInk),&brush);
        if(brush) for(int j=-54;j<=54;j+=2) for(int i=-54;i<=54;i+=2){
            if(i*i+j*j>3025) continue;
            brush->SetColor(Rgba(Wheel(float(i)/55,float(j)/55,1)));
            rt->FillEllipse(D2D1::Ellipse({cx+i,cy+j},1,1),brush.Get());
        }
        AddWidget(328,WidgetType::button,D2D1::RectF(cx-55,cy-55,cx+55,cy+55));
        float r=x+width, l=x+132;
        FillRounded(rt,D2D1::RectF(l,y+149,r,y+176),8,Rgba(s.colors[channel_]));
        std::wstring code=editing_==2?L"#"+hex_+L"|":L"#"+Hex(s.colors[channel_]);
        DrawButton(g,rt,325,D2D1::RectF(l,y+184,r,y+214),code.c_str(),false,0,s.overlayOpacity);
        auto color=s.colors[channel_];
        float value=std::max({color>>16,(color>>8)&255,color&255})/255.f;
        FillRounded(rt,D2D1::RectF(l,y+233,r,y+237),2,Rgba(kInkSoft,.55f));
        float u=Lerp(l,r,value);
        FillRounded(rt,D2D1::RectF(u-5,y+230,u+5,y+240),5,Rgba(kInk));
        AddWidget(329,WidgetType::button,D2D1::RectF(l,y+222,r,y+248));
        DrawButton(g,rt,334,D2D1::RectF(x,y+258,x+width*.5f-3,y+290),s.vary?L"• Region tint":L"Region tint",false,0,s.overlayOpacity);
        DrawButton(g,rt,335,D2D1::RectF(x+width*.5f+3,y+258,x+width,y+290),L"Cancel",false,0,s.overlayOpacity);
        const wchar_t* actions[]={L"Keep",L"Import",L"Export",L"Reset"};
        for(int i=0;i<4;i++) DrawButton(g,rt,330+i,D2D1::RectF(x+i*step,y+298,x+(i+1)*step-6,y+330),actions[i],false,0,s.overlayOpacity);
    }

    void Interface::ToolAction(int id, Settings& s)
    {
        if (id==353 || id==354) {
            bool save=id==353;
            auto path=ChooseFile(window_,L"PUvniverse settings\0*.puvsettings\0",L"puvsettings",save?L"PUvniverse settings":nullptr);
            if(path.empty()) return;
            auto error=save?preferences::Export(path,s):preferences::Import(path,s);
            ShowToast(error.empty()?(save?L"Settings exported":L"Settings imported"):error,error.empty());
            return;
        }
        if (id>=600 && id<640) {
            int side=(id-600)/20, command=(id-600)%20;
            auto& nav=navigation_[side];
            if (!command) editing_=side;
            else if (command<=2) {
                int step=command==1?-1:1;
                if (nav.query.empty()) Navigate(side,nav.page,(nav.nextLeaf+step+nav.count)%nav.count);
                else if(nav.elapsed>=1) {
                    nav.destination=(nav.resultOffset+step+nav.count)%nav.count;
                    nav.level=2;nav.swapped=false;nav.link=int(step>0);
                    nav.elapsed=0;nav.returning=step<0;
                }
            } else {
                int n=nav.resultOffset*5+command-3;
                if (nav.indexedQuery==nav.query && n<int(nav.matches.size())) {
                    auto& item=nav.matches[n];
                    OpenResult(side,item);
                }
            }
            return;
        }
        if (id >= packBrowse && id <= packFolder) return PackAction(id);
        if ((id>=450 && id<=461) || (id>=showMenus && id<=generatePreviews)) {
            if(id==459) {
                if (clip_.Active()) {clip_.Cancel();ShowToast(L"Export canceled",true);}
                else movie_.cancel=true;
                return;
            }
            if(ExportActive()) return;
            if(id==showMenus) {movie_.menus=!movie_.menus;if (!movie_.menus) movie_.guide=false;}
            if(id==runGuide) {movie_.guide=!movie_.guide;if (movie_.guide) movie_.menus=true;}
            if(id==previewImages) movie_.screenshots=!movie_.screenshots;
            if(id==previewVideos) movie_.videos=!movie_.videos;
            if(id==generatePreviews && (movie_.screenshots || movie_.videos)) pendingActions_|=uiActionGeneratePreviews;
            if(id<=452) {
                int n=music_.Count();
                if(!n) return;
                int current=movie_.selected<0 || movie_.selected>=n?music_.Index():movie_.selected;
                movie_.selected=id==451?music_.Index():(current+n+id-451)%n;
                movie_.snapshot.reset();
            }
            if(id==453) movie_.electron=!movie_.electron;
            if(id==454) movie_.opening=!movie_.opening;
            if(id>=455 && id<=457) movie_.quality=id-455;
            if(id==458) pendingActions_|=uiActionPreview;
            if(id==460) pendingActions_|=uiActionVideo;
            if(id==461) movie_.snapshot.reset();
            return;
        }
        if (id>=350 && id<=352) pendingActions_|=uiActionNewSky<<(id-350);
        if (id>=400 && id<405) {
            int index=listStart_+id-400;
            if(index>=music_.Count()) return;
            auto& entry=music_.At(index);
            if (!entry.remote && entry.path.empty()) {
                auto path=ChooseFile(window_,L"Local audio\0*.mp3;*.wav\0",L"mp3");
                if (path.empty()) return;
                const LoadingScope loading(window_);
                if (!music_.AddLocal(path,entry.key) || music_.At(index).path.empty()) {ShowToast(L"Select the matching audio file",false);return;}
            }
            music_.Pick(index);
        }
        if(id==417) listStart_=music_.Index()/5*5;
        if (id==406 || id==407 || id==408 || id==411) {
            music_.Edit(id==406?-1:id==407?1:id==408?2:3);
            listStart_=music_.Index()/5*5;
        }
        if (id==410) {
            const auto paths=ChooseTracks(window_);
            if(paths.empty()) return;
            const LoadingScope loading(window_);
            size_t loaded=0;
            for(const auto& path:paths) if(music_.AddLocal(path)) ++loaded;
            if(loaded) listStart_=(music_.Count()-1)/5*5;
            if(!loaded) ShowToast(L"Could not read the selected audio",false);
            else if(loaded<paths.size()) ShowToast(L"Some tracks could not be added",false);
            else ShowToast(loaded==1?L"Track added locally":L"Tracks added locally",true);
        }
        if(id>=440 && id<445) {
            music_.PlayNext(listStart_+id-440);
            listStart_=music_.Index()/5*5;
        }
        if(id==421) {
            listName_=listName_.substr(0,19)+L" copy";
            savedName_.clear();
            ShowToast(L"Copy created · save to keep",true);
        }
        if(id==423) Navigate(0,MusicPage,2);
        if(id==422 || id==412 || (id>=430 && id<435)) {
            const auto folder=LibraryFolder();
            std::error_code ec;
            if(!folder.empty()) std::filesystem::create_directories(folder,ec);
            if(ec || folder.empty()) {ShowToast(L"Cannot open the playlist library",false);return;}
            if(id>=430) {
                const int n=savedStart_+id-430;
                if(n>=int(lists_.size())) return;
                const auto& name=lists_[n];
                const LoadingScope loading(window_);
                if(ValidName(name) && music_.LoadList((folder/(name+L".puvlist")).wstring())) {
                    savedName_=listName_=name;
                    listStart_=0;
                    Navigate(0,MusicPage,0);
                } else ShowToast(L"Could not open this playlist",false);
                return;
            }
            if(!ValidName(listName_)) {ShowToast(L"Enter a playlist name",false);return;}
            auto file=folder/(listName_+L".puvlist");
            if((listName_!=savedName_ || id==422) && std::filesystem::exists(file,ec)) {
                ShowToast(L"That name is already in use",false);return;
            }
            bool ok;
            if(id==422) ok=ValidName(savedName_) && MoveFileW((folder/(savedName_+L".puvlist")).c_str(),file.c_str());
            else {
                auto tmp=file.wstring()+L"."+std::to_wstring(GetCurrentProcessId())+L".tmp";
                ok=music_.SaveList(tmp) && MoveFileExW(tmp.c_str(),file.c_str(),MOVEFILE_WRITE_THROUGH|
                    (listName_==savedName_?MOVEFILE_REPLACE_EXISTING:0));
                if(!ok) DeleteFileW(tmp.c_str());
            }
            if(ok) {savedName_=listName_;listsRead_=false;}
            ShowToast(ok?id==422?L"Playlist renamed":L"Playlist saved":L"Cannot save this playlist",ok);
            return;
        }
        if (id==414 || id==413) {
            if (listName_.empty() || listName_.find_first_of(L"/\\:<>\"|?*")!=std::wstring::npos) listName_=L"My playlist";
            auto path=ChooseFile(window_,playlistFilter,L"puvlist",id==413?nullptr:listName_.c_str());
            if (!path.empty()) {
                const LoadingScope loading(window_);
                bool ok=id==413 ? music_.LoadList(path):music_.SaveList(path);
                if (ok && id==413) {savedName_.clear();listName_=std::filesystem::path(path).stem().wstring();listStart_=0;}
                ShowToast(ok?id==413?L"Playlist opened":L"Playlist saved":L"Check the playlist file",ok);
            }
        }
        if (id==415) {music_.Restore(); listStart_=0; savedName_.clear();listName_=L"My playlist";}
        if (id==420) {editing_=3;listName_.clear();}
        if (id>=320 && id<324) {channel_=id-320;s.palette=Palette::custom;}
        if (id==325) {editing_=2;hex_.clear();}
        if (id==330) {
            lastColors_=s;
            ShowToast(L"Colors kept for this session",true);
        }
        if (id==334) {s.vary=!s.vary; s.palette=Palette::custom;}
        if (id==335 && lastColors_) preferences::Colors(*lastColors_).Apply(s);
        if (id==332 || id==331) {
            auto path=ChooseFile(window_,colorFilter,L"puvcolors",id==331?nullptr:L"My palette");
            if (path.empty()) return;
            bool ok;
            if (id==331) {
                std::ifstream in{std::filesystem::path(path)};
                std::string header;
                std::getline(in,header);
                unsigned c[4]{};
                ok=header=="PUvniverse colors 1";
                for(auto& v:c) {
                    std::string hex;
                    if(!std::getline(in,hex) || hex.size()!=6 || hex.find_first_not_of("0123456789abcdefABCDEF")!=std::string::npos) {
                        ok=false;break;
                    }
                    v=std::stoul(hex,nullptr,16);
                }
                in>>std::ws;
                ok=ok && in.eof();
                if (ok) {std::copy_n(c,4,s.colors);s.palette=Palette::custom;}
            } else {
                std::ofstream out(std::filesystem::path(path),std::ios::binary);
                out<<"PUvniverse colors 1\n"<<std::hex;
                for(auto v:s.colors) out<<std::setfill('0')<<std::setw(6)<<v<<'\n';
                ok=bool(out.flush());
            }
            ShowToast(ok?id==331?L"Palette loaded":L"Palette saved":L"Check palette file",ok);
        }
        if (id==333) {s.vary=false;Settings defaults; std::copy_n(defaults.colors,4,s.colors);s.palette=Palette::adaptive;}
        if (id > 300 && id < 310)
            for (const auto& spec : options) if (spec.page == id-300) s.*spec.member = spec.initial;
        if (id >= 310 && id <= 317) s.palette = Palette(id-310);
    }

    void Interface::DrawFlightPanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, const UiFrame& frame, float deltaTime)
    {
        const auto& content=docks_[0].content;
        const float top=content.top-19,innerX=content.left,innerWidth=content.right-innerX;

        // Motion toggles.
        // Show the switch action without imparting thrust to a visitor in manual flight.
        const bool demo=Guiding() && tour[tourStep_].effect==Lesson::autoFlight && guideWave_>.35f;
        DrawToggle(graphics, rt, kIdAutoFlight, innerX, top + 19.0f, innerWidth, L"Auto flight", settings.autoFlight!=demo, deltaTime, settings.overlayOpacity);
        DrawToggle(graphics, rt, kIdPause, innerX, top + 59.0f, innerWidth, L"Pause motion", settings.paused, deltaTime, settings.overlayOpacity);

        // Flight sliders.
        const float sliderTop = top + 117.0f;
        DrawSlider(graphics, rt, settings, kIdSpeed, innerX, sliderTop, innerWidth, L"Flight speed",
            FormatNumber(L"%.0f u/s", settings.flightSpeed), GetSliderNormalized(kIdSpeed, settings), false);
        const float fov = GetSliderNormalized(kIdFieldOfView, settings);
        DrawSlider(graphics, rt, settings, kIdFieldOfView, innerX, sliderTop + kSliderRowStride, innerWidth, L"Field of view",
            FormatNumber(L"%.0f%%", fov * 100.0f), fov, false);
        DrawTargets(rt,innerX,content.top+230,innerWidth,settings.overlayOpacity);
    }

    void Interface::DrawFlightGuide(ID2D1RenderTarget* rt, float x, float y, float width, const UiFrame& frame, float opacity)
    {
        constexpr uint32_t amber = 0xFFD18A;
        const FlightInput& input = frame.flightInput;
        const auto key = [&](float left, float top, float keyWidth, const wchar_t* name, bool active = false, uint32_t accent = kCyan)
        {
            const auto rect = D2D1::RectF(left, top, left + keyWidth, top + 21.0f);
            FillRounded(rt, rect, 5.0f, Rgba(active ? accent : 0x1C2840, (active ? 0.26f : 1.0f) * opacity));
            StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 5.0f, Rgba(accent, active ? 0.90f : 0.25f), 1.0f);
            DrawText(rt, name, keyFormat_.Get(), rect, active ? kInk : accent);
        };

        DrawSeparator(rt, x, x + width, y - 8.0f);
        const uint32_t lookInk = frame.looking ? kCyan : kInkSoft;
        const auto mouse = D2D1::RectF(x + 2.0f, y + 3.0f, x + 15.0f, y + 21.0f);
        StrokeRounded(rt, mouse, 5.5f, Rgba(lookInk), 1.2f);
        if (auto* brush = ColorBrush(rt, lookInk, 1.0f))
            rt->DrawLine(D2D1::Point2F(x + 8.5f, y + 6.0f), D2D1::Point2F(x + 8.5f, y + 10.0f), brush, 1.2f);
        DrawText(rt, L"Drag in space to look", labelFormat_.Get(), D2D1::RectF(x + 25.0f, y, x + width, y + 24.0f), lookInk);

        const float gap = 10.0f;
        const float cardWidth = (width - gap) * 0.5f;
        const float right = x + cardWidth + gap;
        const float top = y + 30.0f;
        for (float left : { x, right })
        {
            const auto card = D2D1::RectF(left, top, left + cardWidth, top + 103.0f);
            FillRounded(rt, card, 9.0f, Rgba(0x0B1325, opacity));
            StrokeRounded(rt, Inset(card, 0.5f, 0.5f), 9.0f, Rgba(0xA8E6FF, 0.14f), 1.0f);
        }

        DrawText(rt, L"Fly", segmentFormat_.Get(), D2D1::RectF(x, top + 7.0f, x + cardWidth, top + 26.0f), kInk);
        const float center = x + cardWidth * 0.5f;
        key(center - 12.0f, top + 30.0f, 24.0f, L"W", input.forward > 0.0f);
        key(center - 40.0f, top + 55.0f, 24.0f, L"A", input.strafe < 0.0f);
        key(center - 12.0f, top + 55.0f, 24.0f, L"S", input.forward < 0.0f);
        key(center + 16.0f, top + 55.0f, 24.0f, L"D", input.strafe > 0.0f);
        DrawText(rt, L"Or arrow keys", tooltipFormat_.Get(), D2D1::RectF(x, top + 80.0f, x + cardWidth, top + 98.0f), kInkSoft);

        struct Shortcut { const wchar_t* keyName; const wchar_t* action; bool active; bool boost; };
        const Shortcut shortcuts[] = {
            { L"E", L"Rise", input.lift > 0.0f, false },
            { L"Q", L"Descend", input.lift < 0.0f, false },
            { L"Shift", L"Boost", input.boost, true },
        };
        float row = top + 9.0f;
        for (const auto& shortcut : shortcuts)
        {
            const float keyWidth = shortcut.boost ? 44.0f : 24.0f;
            const uint32_t color = shortcut.boost ? amber : kCyan;
            key(right + 8.0f + (44.0f - keyWidth) * 0.5f, row, keyWidth, shortcut.keyName, shortcut.active, color);
            DrawText(rt, shortcut.action, labelFormat_.Get(), D2D1::RectF(right + 58.0f, row, right + cardWidth - 5.0f, row + 21.0f),
                shortcut.boost ? amber : kInkSoft);
            row += 32.0f;
        }

        const float footer = y + 144.0f;
        key(x, footer, 24.0f, L"F");
        key(x + width * 0.5f, footer, 38.0f, L"Tab");
        DrawText(rt, L"Auto flight", smallFormat_.Get(), D2D1::RectF(x + 31.0f, footer, x + width * 0.5f, footer + 21.0f), kInkSoft);
        DrawText(rt, L"Hide interface", smallFormat_.Get(), D2D1::RectF(x + width * 0.5f + 45.0f, footer, x + width, footer + 21.0f), kInkSoft);
    }

    void Interface::DrawUniversePanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, float deltaTime)
    {
        const auto& content=docks_[1].content;
        const float top=content.top,innerX=content.left,innerWidth=content.right-innerX;
        // Quality.
        DrawText(rt, L"Particle quality", labelFormat_.Get(), D2D1::RectF(innerX, top, content.right, top + 19), kInkSoft, 0.94f);
        DrawQuality(rt, {innerX, top + 29, content.right, top + 127}, settings, deltaTime);
        DrawSeparator(rt, innerX, content.right, top + 140);

        const float sliderTop = top + 168;
        DrawSlider(graphics, rt, settings, kIdDensity, innerX, sliderTop, innerWidth, L"Volumetric density",
            FormatNumber(L"%.2f×", settings.density), GetSliderNormalized(kIdDensity, settings), false);
        DrawSlider(graphics, rt, settings, kIdStars, innerX, sliderTop + 75.0f, innerWidth, L"Star richness",
            FormatNumber(L"%.2f×", settings.starRichness), GetSliderNormalized(kIdStars, settings), false);

        // Primary capture action.
        const D2D1_RECT_F stillRect = D2D1::RectF(innerX, top + 308, content.right, top + 350);
        DrawButton(graphics, rt, kIdRenderStill, stillRect, kGenerateImageLabel, true, 1, settings.overlayOpacity);
    }

    // -----------------------------------------------------------------------
    // Slider bindings
    // -----------------------------------------------------------------------
    bool Interface::IsOption(int id, float Settings::*member)
    {
        const int index = id - optionId;
        return index >= 0 && index < int(std::size(options)) && options[index].member == member;
    }

    bool Interface::IsFlybySlider(int id)
    {
        const int index = id - optionId;
        return index >= 0 && index < int(std::size(options)) && IsFlybyControl(options[index].member);
    }

    float Interface::DustValue(float normalized)
    {
        // Count integer ticks from the centre for exact zero and signed hundredths.
        return (std::round(Clamp01(normalized) * kDustSteps) - kDustSteps * 0.5f) / 100.0f;
    }

    float Interface::GetSliderNormalized(int id, const Settings& settings) const
    {
        if (id >= optionId && id < optionId + int(std::size(options))) {
            const auto& spec = options[id-optionId];
            const float value = settings.*spec.member;
            if (IsFlybyControl(spec.member)) return 0.5f * (FlybyAdjustment(spec, value) + 1.0f);
            return Clamp01((value - spec.low) / (spec.high-spec.low));
        }
        switch (id)
        {
        case kIdSpeed: return Clamp01(SpeedToNormalized(settings.flightSpeed));
        case kIdFieldOfView: return Clamp01((settings.fieldOfView - kFovMin) / (kFovMax - kFovMin));
        case kIdDensity: return Clamp01((settings.density - kDensityMin) / (kDensityMax - kDensityMin));
        case kIdStars: return Clamp01((settings.starRichness - kStarMin) / (kStarMax - kStarMin));
        case kIdMusicSeek: return music_.Duration() > 0.0f ? Clamp01(music_.Position() / music_.Duration()) : 0.0f;
        case kIdMusicVolume: return music_.Volume();
        case kGameRotation: return (asteroid_.rotationSpeed-.25f)/1.75f;
        case kGameZoom: return (asteroid_.zoom-.65f)/.55f;
        case kGameImpactSpeed: return asteroid_.impactSpeed-.5f;
        default: return 0.0f;
        }
    }

    void Interface::SetSliderNormalized(int id, float t, Settings& settings)
    {
        t = Clamp01(t);
        if (id >= optionId && id < optionId + int(std::size(options))) {
            const auto& spec = options[id-optionId];
            if (IsFlybyControl(spec.member))
            {
                const float percent = std::round(t * kFlybySteps) - 100.0f;
                settings.*spec.member = FlybyValue(spec, percent / 100.0f);
            }
            else settings.*spec.member = spec.member == &Settings::dust ? DustValue(t) : Lerp(spec.low, spec.high, t);
            return;
        }
        switch (id)
        {
        case kIdSpeed: settings.flightSpeed = NormalizedToSpeed(t); break;
        case kIdFieldOfView: settings.fieldOfView = kFovMin + std::round(t * 100.0f) * (kFovMax - kFovMin) / 100.0f; break;
        case kIdDensity: settings.density = kDensityMin + t * (kDensityMax - kDensityMin); break;
        case kIdStars: settings.starRichness = kStarMin + t * (kStarMax - kStarMin); break;
        case kGameRotation: asteroid_.rotationSpeed = .25f+std::round(175*t)*.01f; break;
        case kGameZoom: if (!asteroid_.ImpactActive()) asteroid_.zoom = .65f+std::round(55*t)*.01f; break;
        case kGameImpactSpeed: asteroid_.impactSpeed = .5f+std::round(100*t)*.01f; break;
        default: break;
        }
    }

    void Interface::MoveSlider(const Widget& widget, float value, Settings& settings)
    {
        const float left = widget.rect.left + 9.0f;
        const float right = widget.rect.right - 9.0f;
        const float start = GetSliderNormalized(widget.id, settings);
        float finish = Clamp01(value);
        if (widget.id == kIdMusicSeek)
        {
            if (capturedId_ == kIdMusicSeek) musicScrub_ = finish;
            else music_.Seek(finish * music_.Duration());
            return;
        }
        if (widget.id == kIdMusicVolume)
        {
            music_.SetVolume(finish);
            return;
        }
        SetSliderNormalized(widget.id, finish, settings);
        if (IsDustSlider(widget.id) || IsFlybySlider(widget.id) ||
            (widget.id>=kGameRotation && widget.id<=kGameImpactSpeed)) finish = GetSliderNormalized(widget.id, settings);
        if (std::abs(start - finish) < 0.0001f) return;
        const float y = (widget.rect.top + widget.rect.bottom) * 0.5f;
        const bool warm = widget.id == optionId || widget.id == optionId+2 || widget.id == optionId+3;
        StartControlOrbit(D2D1::Point2F(Lerp(left, right, start), y),
            D2D1::Point2F(Lerp(left, right, finish), y), warm);
    }

    void Interface::ApplySliderFromX(const Widget& widget, float x, Settings& settings)
    {
        const float left = widget.rect.left + 9.0f;
        const float width = widget.rect.right - 9.0f - left;
        MoveSlider(widget, (x - left) / std::max(width, 1.0f), settings);
    }

    void Interface::ActivateButton(int id, Settings& settings)
    {
        if(id>=quickId && id<quickId+9){RunQuick(id-quickId,settings);return;}
        if(id==654) {
            if(clip_.Active()) clip_.Cancel(); else pendingActions_|=uiActionRecordGuide;
            return;
        }
        if(clip_.SingleLesson()) return;
        if (id==kIdGuide && clip_.Active()) {ShowToast(L"Finish the current export first",false);return;}
        if (id==kIdMiniGames || IsGameControl(id)) {
            AsteroidAction(id,settings);
            return;
        }
        if (id==kIdGuide || id==kIdChillzone || id==kIdUniverse) {
            if (gamesOverlay_ || gamesLoading_) pendingActions_ |= uiActionGames;
            if (Inspecting()) CloseInspection(id==kIdGuide);
        }
        if (IsQuality(id)) {
            settings.quality = qualityTiers[id - kIdQuality];
            return;
        }
        if(id>=pageId && id<pageId+2*pageStride) {
            int side=(id-pageId)/pageStride,index=(id-pageId)%pageStride;
            auto& nav=navigation_[side];
            if(nav.elapsed<1) return;
            if(index>=4) TurnList(index==4?-1:1);
            else if(!nav.query.empty()) ToolAction(601+side*20+index,settings);
            else if(index!=nav.leaf[nav.page]){
                Navigate(side,nav.page,index); nav.level=1;nav.link=index;
            }
            return;
        }
        if (id==kIdGuide || id==653) {
            if(Guiding() || startingGuide_) EndGuide(settings);
            else if (gamesOverlay_) {
                // Games is already moving out. Bring in the first lesson
                // directly when the host regains the right side.
                startingGuide_=true;
                transferSides_=0;
                transferPhase_=1;
            }
            else if (particleMotion_ && settings.portalSpeed>0 && !settings.hideInterface && menuPhase_==0) {
                startingGuide_=true;
                transferSides_=2;
                transferPhase_=0;
            } else Visit(0,settings);
            return;
        }
        if(Guiding() && id>=650 && id<=652) {
            if(id==651) holdTour_=!holdTour_;
            else Visit(RequestedStep()+id-651,settings);
            return;
        }
        if (id > portalId && id <= portalId+9) {
            const int page = id - portalId;
            auto& nav = navigation_[page > 4];
            if (nav.elapsed < 1) return;
            int target=nav.page==page?Home:page;
            Navigate(page>4,target,nav.leaf[target]);
            return;
        }
        if (id >= 300) { ToolAction(id, settings); return; }
        if(id==kIdBlackHole || id==kIdBinaryStar) {aimed_=id;aimTime_=.82f;}
        switch (id)
        {
        case kIdMusicPlay: music_.TogglePlayback(); break;
        case kIdMusicPrevious: music_.Select(-1); break;
        case kIdMusicNext: music_.Select(1); break;
        case kIdMusicMute: music_.ToggleMute(); break;
        case kIdMusicRepeat: music_.CycleRepeat(); break;
        case kIdResetView: pendingActions_ |= uiActionResetView; break;
        case kIdBinaryStar: pendingActions_ |= uiActionBinaryStar; break;
        case kIdBlackHole: pendingActions_ |= uiActionBlackHole; break;
        case kIdRenderStill:
        case kIdTitleStill: pendingActions_ |= uiActionRenderStill; break;
        case kIdGitHub: pendingActions_ |= uiActionGitHub; break;
        case kIdSupport: pendingActions_ |= uiActionSupport; break;
        case kIdUniverse:
        case kIdChillzone:
            settings.hideInterface = false;
            controlOrbit_.age = kControlOrbitDuration;
            if (startingGuide_) EndGuide(settings);
            wantRoom_ = id == kIdChillzone;
            if (wantRoom_) chillzone_.Open(window_);
            else if (!showingRoom_) chillzone_.Close();
            break;
        case kIdMinimize: pendingActions_ |= uiActionMinimize; break;
        case kIdMaximize: pendingActions_ |= uiActionMaximize; break;
        case kIdClose: pendingActions_ |= uiActionClose; break;
        case kIdHideInterface: settings.hideInterface = !settings.hideInterface; break;
        default: break;
        }
    }

    void Interface::ActivateToggle(int id, Settings& settings)
    {
        if (id == kIdAutoFlight) settings.autoFlight = !settings.autoFlight;
        else if (id == kGameAuto) asteroid_.rotating = !asteroid_.rotating;
        else if (id == kIdPause) settings.paused = !settings.paused;
        else if (IsOption(id,&Settings::telescope)) settings.telescope = settings.telescope>=.5f ? 0.f : 1.f;
    }

    int Interface::SegmentIndex(float x, const D2D1_RECT_F& rect, int count)
    {
        const float relative = (x - rect.left - 3.0f) / (rect.right - rect.left - 6.0f);
        return std::clamp(int(relative * count), 0, count - 1);
    }

    void Interface::SelectSegmentAt(const Widget& widget, float x, Settings& settings)
    {
        SelectSegment(widget, SegmentIndex(x, widget.rect, widget.segments), settings);
    }

    void Interface::SelectSegment(const Widget& widget, int index, Settings& settings)
    {
        if (IsOption(widget.id,&Settings::spectrum)) {
            settings.spectrum=float(index);
            settings.telescope=1.f;
        }
    }

    // -----------------------------------------------------------------------
    // Pointer events
    // -----------------------------------------------------------------------
    void Interface::DrawPermission(ID2D1RenderTarget* rt)
    {
        const bool camera = chillzone_.Permission() == Chillzone::Device::camera;
        const float x = std::round(viewWidth_ * .5f) - 198, y = std::round(viewHeight_ * .5f) - 99;
        const D2D1_RECT_F box{x,y,x+396,y+198};
        FillRounded(rt,box,22,Rgba(0x071226,.98f));
        Smoke(rt,box,.44f,143);
        StrokeRounded(rt,box,22,Rgba(kCyan,.45f));
        DrawBrandMark(rt,x+17,y+14,32);
        DrawText(rt,L"Chillzone",panelTitleFormat_.Get(),{x+54,y+15,x+370,y+45},kCyan);
        DrawText(rt,camera?L"Allow camera access?":L"Allow microphone access?",
                 panelTitleFormat_.Get(),{x+24,y+55,x+372,y+81},kInk);
        DrawText(rt,camera?L"People in the public room can watch your video.":
                           L"People in the public room can hear your voice.",
                 labelFormat_.Get(),{x+24,y+84,x+372,y+106},kInk);
        DrawText(rt,L"Access ends when you stop sharing or leave.",smallFormat_.Get(),
                 {x+24,y+106,x+372,y+126},kInkSoft);
        for (int i=0;i<2;++i) {
            const float left=x+24+i*180;
            const auto rect=permissionButtons_[i]=D2D1::RectF(left,y+138,left+168,y+176);
            const bool hot=permissionHot_==i;
            FillRounded(rt,rect,12,Rgba(i?0x285588:0x182A46,hot && permissionDown_==i?.55f:hot?1.f:.82f));
            StrokeRounded(rt,rect,12,Rgba(i?kCyan:kInkSoft,permissionFocus_==i || hot?.95f:.38f),
                          permissionFocus_==i?1.6f:1.f);
            DrawText(rt,i?L"Allow once":L"Cancel",buttonFormat_.Get(),rect,hot?kCyan:kInk);
        }
    }

    bool Interface::PickerInput(UINT message, WPARAM key, LPARAM coordinates)
    {
        const bool device=chillzone_.Permission()!=Chillzone::Device::none;
        const auto answer=[&](bool allow) {
            permissionDown_=permissionHot_=-1;
            permissionFocus_=0;
            chillzone_.Answer(allow);
        };
        if (message==WM_CAPTURECHANGED || message==WM_KILLFOCUS || message==WM_CANCELMODE) {
            permissionDown_=-1;
            if (device && GetCapture()==window_ && message!=WM_CAPTURECHANGED) ReleaseCapture();
        }
        if (message==WM_KEYDOWN && device && !(coordinates & 0x40000000)) {
            if (key==VK_ESCAPE) answer(false);
            if (key==VK_TAB || key==VK_LEFT || key==VK_RIGHT) permissionFocus_=1-permissionFocus_;
            if (key==VK_RETURN || key==VK_SPACE) answer(permissionFocus_==1);
        }
        if (message==WM_KEYDOWN || message==WM_KEYUP || message==WM_CHAR || message==WM_CONTEXTMENU) return true;
        if (message!=WM_MOUSEMOVE && message!=WM_LBUTTONDOWN && message!=WM_LBUTTONUP && message!=WM_MOUSEWHEEL)
            return false;
        // The WebView's picker can extend well beyond the panel and video
        // tiles. Keep the underlying flight and menu controls out of the hit test.
        if (!device) {
            chillzone_.Mouse(message,key,coordinates);
            return true;
        }
        if (message==WM_MOUSEWHEEL) return true;
        const float x=static_cast<short>(LOWORD(coordinates))/dpiScale_;
        const float y=static_cast<short>(HIWORD(coordinates))/dpiScale_;
        permissionHot_=-1;
        for (int i=0;i<2;++i) {
            const auto& b=permissionButtons_[i];
            if (x>=b.left && x<b.right && y>=b.top && y<b.bottom) permissionHot_=i;
        }
        if (message==WM_LBUTTONDOWN) {
            SetFocus(window_);
            permissionDown_=permissionHot_;
            if (permissionDown_>=0) SetCapture(window_);
        }
        if (message==WM_LBUTTONUP) {
            const bool chosen=permissionDown_>=0 && permissionHot_==permissionDown_ && GetCapture()==window_;
            permissionDown_=-1;
            if (GetCapture()==window_) ReleaseCapture();
            if (chosen) answer(permissionHot_==1);
        }
        return true;
    }

    bool Interface::PanelMouse(UINT message, WPARAM keys, LPARAM coordinates)
    {
        if (quick_ || gamesOverlay_ || Inspecting() || Guiding() || !showingRoom_ || menuPhase_ > 0) return false;
        if (!chillzone_.Mouse(message, keys, coordinates)) return false;
        OnMouseLeave();
        return true;
    }

    void Interface::OnMouseMove(float x, float y, Settings& settings)
    {
        if (capturedId_ == kAsteroidDrag && asteroid_.open && !asteroid_.ImpactActive() && pointX_ != -1000.f) {
            asteroid_.yaw = std::remainder(asteroid_.yaw + (x-pointX_) * .008f, 2 * std::numbers::pi_v<float>);
            asteroid_.pitch = std::remainder(asteroid_.pitch + (y-pointY_) * .008f, 2 * std::numbers::pi_v<float>);
        }
        pointX_ = x;
        pointY_ = y;
        if (drag_.side>=0) {
            const int side=drag_.side;
            if(GetTickCount64()-drag_.start>=350) drag_.held=true;
            if(!drag_.held) {
                if(std::hypot(x-drag_.x,y-drag_.y)>8) CancelCapture();
                return;
            }
            auto r=docks_[side].bounds;
            MoveDock(side,r.right-r.left,r.bottom-r.top,(x-drag_.x)*(side?-1:1),y-drag_.y,true);
            drag_.x=x;drag_.y=y;
            return;
        }
        if(quick_) quickIndex_=-1;
        if (capturedId_ != 0)
        {
            if (const Widget* widget = FindWidget(capturedId_))
            {
                if (widget->id==328 || widget->id==329) PickColor(x,y,*widget,settings);
                else if (widget->type == WidgetType::slider) ApplySliderFromX(*widget, x, settings);
                else if (widget->type == WidgetType::segmented) SelectSegmentAt(*widget, x, settings);
            }
            hotId_ = capturedId_;
            return;
        }
        hotId_ = HitTestWidget(x, y);
    }

    void Interface::OnMouseLeave()
    {
        pointX_ = -1000.0f;
        pointY_ = -1000.0f;
        if (capturedId_ == 0)
        {
            hotId_ = 0;
            hotTitleId_ = 0;
        }
    }

    bool Interface::OnMouseDown(float x, float y, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        editing_=-1;
        const int id = HitTestWidget(x, y);
        keyFocus_=0;
        if(Viewing()) return true;
        if(id==kAsteroidDrag) {
            if (asteroid_.ImpactActive()) return true;
            capturedId_=hotId_=id;
            return true;
        }
        if(quick_ && (id<quickId || id>=quickId+9)) {quick_=false;return true;}
        if(Guiding() && id!=kIdGuide && (id<650 || id>654) && (id<1 || id>3)) return true;
        if(!Guiding()) for(int side:{0,1}) {
            if(side && showingRoom_) continue;
            const auto& d=docks_[side];
            const bool settled=side && asteroid_.shown ? asteroid_.travel>=1 : navigation_[side].elapsed>=1;
            if((id==gripId+side || (!id && Contains(d.bounds,x,y) && FindWidget(gripId+side))) && settled){
                drag_={side,x,y,d.dx,d.dy,0,0,GetTickCount64(),false};
                capturedId_=gripId+side;
                controlOrbit_.age=kControlOrbitDuration;
                return true;
            }
        }
        if (id == 0) return false;
        const Widget* widget = FindWidget(id);
        if (!widget) return false;

        capturedId_ = id;
        hotId_ = id;
        if (id==328 || id==329) PickColor(x,y,*widget,settings);
        else if (widget->type == WidgetType::slider)
        {
            ApplySliderFromX(*widget, x, settings);
        }
        else if (widget->type == WidgetType::segmented)
        {
            SelectSegmentAt(*widget, x, settings);
        }
        return true;
    }

    bool Interface::OnMouseUp(float x, float y, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        const int id = capturedId_;
        capturedId_ = 0;
        if(id==kAsteroidDrag) {hotId_=HitTestWidget(x,y); return true;}
        if(drag_.side>=0) {drag_={};return true;}
        if (id == kIdMusicSeek) music_.Seek(musicScrub_ * music_.Duration());
        if (id == 0) return false;
        const Widget* widget = FindWidget(id);
        const bool inside = widget && Contains(widget->rect, x, y);
        hotId_ = HitTestWidget(x, y);
        if (inside && widget)
        {
            if (widget->type == WidgetType::toggle) ActivateToggle(id, settings);
            else if (widget->type == WidgetType::button || widget->type == WidgetType::primaryButton)
                ActivateButton(id, settings);
        }
        return true;
    }

    bool Interface::OnMouseWheel(float x, float y, int wheelDelta, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        if (!capturedId_) hotId_ = HitTestWidget(x, y);
        if (hotId_==kAsteroidDrag || capturedId_==kAsteroidDrag) {
            ZoomAsteroid(float(wheelDelta)/WHEEL_DELTA);
            return true;
        }
        const Widget* widget = FindWidget(capturedId_ ? capturedId_ : hotId_);
        if(!widget || !IsDustSlider(widget->id)) dustWheelDelta_ = 0;
        if(quick_) {quick_=false;return true;}
        if (navigation_[0].page==MusicPage && (navigation_[0].leaf[MusicPage]==0 || navigation_[0].leaf[MusicPage]==2) && navigation_[0].query.empty()
            && Contains(docks_[0].content,x,y) && FindWidget(gripId)) {
            TurnList(wheelDelta>0?-1:1); return true;
        }
        if (!widget || widget->type != WidgetType::slider) return capturedId_ || IsOverChrome(x, y);

        if (IsDustSlider(widget->id))
        {
            // High-resolution wheels can deliver a notch in several messages.
            dustWheelDelta_ += wheelDelta;
            const int ticks = dustWheelDelta_ / WHEEL_DELTA;
            dustWheelDelta_ %= WHEEL_DELTA;
            if (ticks) MoveSlider(*widget, GetSliderNormalized(widget->id, settings) + float(ticks) / kDustSteps, settings);
            return true;
        }
        const float notches = static_cast<float>(wheelDelta) / WHEEL_DELTA;
        if (widget->id == kIdMusicSeek && music_.Duration() > 0.0f)
        {
            const float seconds = (GetKeyState(VK_SHIFT) < 0) ? 0.25f : 1.0f;
            const float current = capturedId_ ? musicScrub_ : GetSliderNormalized(widget->id, settings);
            MoveSlider(*widget, current + notches * seconds / music_.Duration(), settings);
        }
        else
        {
            const float step = IsFlybySlider(widget->id) ? 5.0f / kFlybySteps :
                widget->id == kIdFieldOfView ? 0.04f : 0.035f;
            MoveSlider(*widget, GetSliderNormalized(widget->id, settings) + notches * step, settings);
        }
        return true;
    }
}
