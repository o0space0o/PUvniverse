#include "Interface.h"

#include "Renderer.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <numbers>

using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr uint32_t kInk = 0xF2F6FF;
        constexpr uint32_t kInkSoft = 0xA4B3CE;
        constexpr uint32_t kInkMuted = 0x71809F;
        constexpr uint32_t kCyan = 0x7FE4FF;
        constexpr uint32_t kViolet = 0x9C8BFF;
        constexpr uint32_t kPositive = 0x6FE3B4;
        constexpr wchar_t kGenerateImageLabel[] = L"Generate 4K image ( F12 ).";

        constexpr float kChromeInset = 16.0f;
        constexpr float kControlOrbitDuration = 0.80f;
        constexpr float kLeftWidth = 292.0f;
        constexpr float kRightWidth = 308.0f;
        constexpr float kSliderRowStride = 58.0f;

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

        std::wstring FormatCount(uint64_t count)
        {
            wchar_t buffer[32];
            swprintf_s(buffer, L"%lluK", static_cast<unsigned long long>((count + 500) / 1000));
            return buffer;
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
        graphics_ = &graphics;
        cachedTarget_ = nullptr;

        D2D1_STROKE_STYLE_PROPERTIES strokeProps = D2D1::StrokeStyleProperties(
            D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND,
            D2D1_LINE_JOIN_ROUND, 10.0f, D2D1_DASH_STYLE_SOLID, 0.0f);
        HRESULT hr = graphics.D2DFactory()->CreateStrokeStyle(&strokeProps, nullptr, 0, &roundStroke_);
        if (FAILED(hr)) { error = L"Interface stroke style creation failed."; return false; }

        auto createFormat = [&](const wchar_t* family, float size, DWRITE_FONT_WEIGHT weight,
            DWRITE_TEXT_ALIGNMENT alignment, DWRITE_PARAGRAPH_ALIGNMENT paragraph, ComPtr<IDWriteTextFormat>& format) -> bool
        {
            HRESULT result = graphics.DWriteFactory()->CreateTextFormat(family, nullptr, weight, DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL, size, L"en-us", &format);
            if (FAILED(result)) return false;
            format->SetTextAlignment(alignment);
            format->SetParagraphAlignment(paragraph);
            format->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            const DWRITE_TRIMMING trimming{ DWRITE_TRIMMING_GRANULARITY_NONE, 0, 0 };
            format->SetTrimming(&trimming, nullptr);
            return true;
        };

        const wchar_t* display = L"Segoe UI Variable Display";
        const wchar_t* text = L"Segoe UI Variable Text";
        const wchar_t* mono = L"Cascadia Mono";
        bool ok = true;
        ok = ok && createFormat(display, 14.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, brandFormat_);
        ok = ok && createFormat(display, 14.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, panelTitleFormat_);
        ok = ok && createFormat(display, 17.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_NEAR, regionNameFormat_);
        ok = ok && createFormat(text, 12.5f, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, labelFormat_);
        ok = ok && createFormat(mono, 11.0f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, valueFormat_);
        ok = ok && createFormat(text, 10.5f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, smallFormat_);
        ok = ok && createFormat(text, 10.5f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_NEAR, hintFormat_);
        ok = ok && createFormat(text, 11.8f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, segmentFormat_);
        ok = ok && createFormat(text, 12.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, buttonFormat_);
        ok = ok && createFormat(text, 12.0f, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, ghostFormat_);
        ok = ok && createFormat(mono, 11.0f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, telemetryFormat_);
        ok = ok && createFormat(text, 12.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, toastFormat_);
        ok = ok && createFormat(text, 11.0f, DWRITE_FONT_WEIGHT_REGULAR, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, tooltipFormat_);
        ok = ok && createFormat(text, 11.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, sectionFormat_);
        if (!ok)
        {
            error = L"DirectWrite text format creation failed.";
            return false;
        }
        return true;
    }

    void Interface::ReleaseTarget()
    {
        chillzone_.ReleaseTarget();
        brushes_.clear();
        cachedTarget_ = nullptr;
    }

    void Interface::Shutdown()
    {
        chillzone_.Shutdown();
        ReleaseTarget();
        roundStroke_.Reset();
        brandFormat_.Reset();
        panelTitleFormat_.Reset();
        regionNameFormat_.Reset();
        labelFormat_.Reset();
        valueFormat_.Reset();
        smallFormat_.Reset();
        hintFormat_.Reset();
        segmentFormat_.Reset();
        buttonFormat_.Reset();
        ghostFormat_.Reset();
        telemetryFormat_.Reset();
        toastFormat_.Reset();
        tooltipFormat_.Reset();
        sectionFormat_.Reset();
        graphics_ = nullptr;
    }

    void Interface::ClearTargetCacheIfNeeded(ID2D1RenderTarget* target)
    {
        if (cachedTarget_ == target) return;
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

    void Interface::DrawText(ID2D1RenderTarget* rt, const wchar_t* text, IDWriteTextFormat* format, const D2D1_RECT_F& rect, uint32_t rgb, float alpha)
    {
        ID2D1SolidColorBrush* brush = ColorBrush(rt, rgb, alpha);
        if (!brush || !format) return;
        rt->DrawTextW(text, static_cast<UINT32>(wcslen(text)), format, rect, brush, D2D1_DRAW_TEXT_OPTIONS_CLIP);
    }

    void Interface::MeasureText(Graphics& graphics, const wchar_t* text, IDWriteTextFormat* format, float maxWidth, float& width, float& height) const
    {
        width = 0.0f;
        height = 0.0f;
        ComPtr<IDWriteTextLayout> layout;
        if (FAILED(graphics.DWriteFactory()->CreateTextLayout(text, static_cast<UINT32>(wcslen(text)), format, maxWidth, 1000.0f, &layout))) return;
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
        region_ = frame.region;
        titleBarVisible_ = !settings.hideInterface || !frame.fullscreen || (pointY_ >= 0.0f && pointY_ < 92.0f);
        widgets_.clear();
        chromeRects_.clear();
        tooltipActive_ = false;
        if (!titleBarVisible_)
        {
            hotTitleId_ = 0;
        }
        if (!titleBarVisible_ && hotId_ >= kIdClose && hotId_ <= kIdUniverse)
        {
            hotId_ = 0;
        }
    }

    void Interface::Draw(Graphics& graphics, const Settings& settings, const UiFrame& frame, float deltaTime)
    {
        ID2D1RenderTarget* rt = graphics.D2DTarget();
        if (!rt) return;
        ClearTargetCacheIfNeeded(rt);
        BeginFrame(frame, settings);

        rt->BeginDraw();
        rt->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));
        rt->SetTransform(D2D1::Matrix3x2F::Scale(dpiScale_, dpiScale_));
        rt->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);

        MenuTravel menu;
        if (settings.hideInterface)
        {
            wantRoom_ = showingRoom_ = false;
            menuPhase_ = 0;
            chillzone_.Close();
        }
        if (titleBarVisible_)
        {
            DrawTitleBar(rt, settings, deltaTime);
        }
        if (!settings.hideInterface)
        {
            DrawFlightPanel(graphics, rt, settings, deltaTime);
            const float step = particleMotion_ ? deltaTime / 0.44f : 1.0f;
            const bool departing = wantRoom_ != showingRoom_;
            if (departing)
            {
                menuPhase_ = std::min(1.0f, menuPhase_ + step);
                if (menuPhase_ >= 1.0f)
                {
                    showingRoom_ = wantRoom_;
                    if (!showingRoom_) chillzone_.Close();
                }
            }
            const float roomHeight = std::min(860.0f, viewHeight_ - (viewWidth_ <= 1410.0f ? 120.0f : 78.0f));
            const auto room = D2D1::RectF(viewWidth_ - 434.0f, 56.0f, viewWidth_, 56.0f + roomHeight);
            bool waiting = false;
            if (showingRoom_)
            {
                if (chillzone_.Draw(rt, room, dpiScale_)) menu.video = chillzone_.VideoPreview();
                else
                {
                    waiting = !chillzone_.Failed();
                    DrawText(rt, waiting ? L"Opening Chillzone…" : L"Chillzone requires WebView2",
                        panelTitleFormat_.Get(), D2D1::RectF(room.left + 130, 80, room.right, 120), kCyan);
                }
            }
            else
            {
                const size_t count = widgets_.size();
                DrawUniversePanel(graphics, rt, settings, deltaTime);
                if (menuPhase_ > 0) widgets_.resize(count);
            }
            if (!departing && !waiting) menuPhase_ = std::max(0.0f, menuPhase_ - step);
            if (menuPhase_ > 0 && !waiting)
            {
                const auto* icon = FindWidget(showingRoom_ ? kIdChillzone : kIdUniverse);
                menu.bounds = showingRoom_ ? room : D2D1::RectF(viewWidth_ - 337, 51, viewWidth_ - 3, 665);
                menu.icon = D2D1::Point2F((icon->rect.left + icon->rect.right) * .5f, 32);
                menu.progress = menuPhase_;
                menu.chillzone = showingRoom_;
            }
            DrawTelemetry(rt, settings, frame);
        }
        DrawToast(rt, deltaTime);
        DrawTooltip(graphics, rt);
        if (settings.experimentalOrbits) DrawControlOrbit(rt, deltaTime);

        rt->SetTransform(D2D1::Matrix3x2F::Identity());
        const HRESULT hr = rt->EndDraw();
        if (hr == D2DERR_RECREATE_TARGET)
        {
            ReleaseTarget();
        }
        if (SUCCEEDED(hr))
        {
            if (particleMotion_) particleTime_ = std::fmod(particleTime_ + deltaTime, 4096.0f);
            graphics.DrawParticleInterface(dpiScale_, particleTime_, menu);
        }
    }

    void Interface::StartControlOrbit(const Settings& settings, D2D1_POINT_2F from, D2D1_POINT_2F to, bool warm)
    {
        if (!settings.experimentalOrbits || !particleMotion_) return;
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

    void Interface::StartControlOrbit(const Settings& settings, const Widget& widget)
    {
        const auto center = D2D1::Point2F((widget.rect.left + widget.rect.right) * 0.5f,
            (widget.rect.top + widget.rect.bottom) * 0.5f);
        StartControlOrbit(settings, center, center);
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

    void Interface::AnimateShortcut(WPARAM key, const Settings& settings)
    {
        if (!settings.experimentalOrbits || settings.hideInterface) return;
        int id = 0;
        switch (key)
        {
        case 'F': id = kIdAutoFlight; break;
        case 'P': id = kIdPause; break;
        case 'R': id = kIdResetView; break;
        case VK_F12: id = kIdRenderStill; break;
        default: return;
        }
        if (const Widget* widget = FindWidget(id)) StartControlOrbit(settings, *widget);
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

    bool Interface::WantsHandCursor() const
    {
        return capturedId_ != 0 || hotId_ != 0;
    }

    bool Interface::IsOverChrome(float x, float y) const
    {
        if (capturedId_ != 0) return true;
        if (HitTestWidget(x, y) != 0) return true;
        for (const D2D1_RECT_F& rect : chromeRects_)
        {
            if (Contains(rect, x, y)) return true;
        }
        return false;
    }

    bool Interface::IsTitleBarButtonAt(float x, float y) const
    {
        if (!titleBarVisible_ || y < 0.0f || y >= kTitleBarHeight) return false;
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
    void Interface::FillGlassPanel(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius)
    {
        // Layered soft shadow.
        for (int layer = 0; layer < 7; ++layer)
        {
            const float spread = 2.0f + static_cast<float>(layer) * 1.7f;
            const float alpha = 0.060f * std::pow(1.0f - static_cast<float>(layer) / 7.0f, 1.65f);
            const D2D1_RECT_F shadow = D2D1::RectF(rect.left - spread, rect.top - spread + 4.0f, rect.right + spread, rect.bottom + spread + 6.0f);
            FillRounded(rt, shadow, radius + spread, Rgba(0x000000, alpha));
        }

        D2D1_GRADIENT_STOP stops[3] = {
            { 0.00f, Rgba(0x101A31) },
            { 0.48f, Rgba(0x0A1225) },
            { 1.00f, Rgba(0x060A17) },
        };
        ComPtr<ID2D1GradientStopCollection> collection;
        if (FAILED(rt->CreateGradientStopCollection(stops, 3, &collection))) return;
        const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES properties = D2D1::LinearGradientBrushProperties(
            D2D1::Point2F(rect.left, rect.top), D2D1::Point2F(rect.left + 34.0f, rect.bottom));
        ComPtr<ID2D1LinearGradientBrush> brush;
        if (SUCCEEDED(rt->CreateLinearGradientBrush(&properties, nullptr, collection.Get(), &brush)))
        {
            const float maxRadius = std::min(rect.right - rect.left, rect.bottom - rect.top) * 0.5f;
            rt->FillRoundedRectangle(D2D1::RoundedRect(rect, std::min(radius, maxRadius), std::min(radius, maxRadius)), brush.Get());
        }
    }

    void Interface::StrokeGlassBorder(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius)
    {
        D2D1_GRADIENT_STOP stops[4] = {
            { 0.00f, Rgba(0xA8E6FF, 0.42f) },
            { 0.34f, Rgba(0x7AA8FF, 0.14f) },
            { 0.70f, Rgba(0x9A8CFF, 0.12f) },
            { 1.00f, Rgba(0xFFFFFF, 0.07f) },
        };
        ComPtr<ID2D1GradientStopCollection> collection;
        if (FAILED(rt->CreateGradientStopCollection(stops, 4, &collection))) return;
        const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES properties = D2D1::LinearGradientBrushProperties(
            D2D1::Point2F(rect.left, rect.top), D2D1::Point2F(rect.right, rect.bottom));
        ComPtr<ID2D1LinearGradientBrush> brush;
        if (SUCCEEDED(rt->CreateLinearGradientBrush(&properties, nullptr, collection.Get(), &brush)))
        {
            rt->DrawRoundedRectangle(D2D1::RoundedRect(Inset(rect, 0.5f, 0.5f), radius, radius), brush.Get(), 1.0f);
        }
        // Fine top-edge highlight.
        D2D1_GRADIENT_STOP edgeStops[3] = {
            { 0.0f, Rgba(0xFFFFFF, 0.00f) },
            { 0.5f, Rgba(0xD7F2FF, 0.22f) },
            { 1.0f, Rgba(0xFFFFFF, 0.00f) },
        };
        ComPtr<ID2D1GradientStopCollection> edgeCollection;
        if (SUCCEEDED(rt->CreateGradientStopCollection(edgeStops, 3, &edgeCollection)))
        {
            const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES edgeProps = D2D1::LinearGradientBrushProperties(
                D2D1::Point2F(rect.left + radius, rect.top + 1.0f), D2D1::Point2F(rect.right - radius, rect.top + 1.0f));
            ComPtr<ID2D1LinearGradientBrush> edgeBrush;
            if (SUCCEEDED(rt->CreateLinearGradientBrush(&edgeProps, nullptr, edgeCollection.Get(), &edgeBrush)))
            {
                rt->DrawLine(D2D1::Point2F(rect.left + radius, rect.top + 1.0f), D2D1::Point2F(rect.right - radius, rect.top + 1.0f), edgeBrush.Get(), 1.0f);
            }
        }
    }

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

    void Interface::DrawPanelIcon(Graphics& graphics, ID2D1RenderTarget* rt, float x, float y, float size, int icon)
    {
        const D2D1_RECT_F rect = D2D1::RectF(x, y, x + size, y + size);
        D2D1_GRADIENT_STOP stops[2] = {
            { 0.0f, icon == 0 ? Rgba(0x4CA8FF, 0.30f) : Rgba(0x9C7BFF, 0.32f) },
            { 1.0f, icon == 0 ? Rgba(0x3A6BFF, 0.10f) : Rgba(0xFF7A9C, 0.10f) },
        };
        ComPtr<ID2D1GradientStopCollection> collection;
        if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &collection)))
        {
            const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, y), D2D1::Point2F(x + size, y + size));
            ComPtr<ID2D1LinearGradientBrush> fill;
            if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &fill)))
            {
                rt->FillRoundedRectangle(D2D1::RoundedRect(rect, 8.0f, 8.0f), fill.Get());
            }
        }
        StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 8.0f, Rgba(icon == 0 ? kCyan : 0xD8A7FF, 0.30f), 1.0f);

        const float cx = x + size * 0.5f;
        const float cy = y + size * 0.5f;
        if (icon == 0)
        {
            // Navigation arrow.
            ComPtr<ID2D1PathGeometry> geometry;
            ComPtr<ID2D1GeometrySink> sink;
            if (SUCCEEDED(graphics.D2DFactory()->CreatePathGeometry(&geometry)) && SUCCEEDED(geometry->Open(&sink)))
            {
                sink->BeginFigure(D2D1::Point2F(cx + 5.0f, cy - 5.5f), D2D1_FIGURE_BEGIN_FILLED);
                sink->AddLine(D2D1::Point2F(cx - 5.5f, cy - 0.5f));
                sink->AddLine(D2D1::Point2F(cx - 0.8f, cy + 1.0f));
                sink->AddLine(D2D1::Point2F(cx + 1.2f, cy + 5.6f));
                sink->EndFigure(D2D1_FIGURE_END_CLOSED);
                sink->Close();
                ID2D1SolidColorBrush* brush = ColorBrush(rt, 0xBCEBFF, 0.95f);
                if (brush) rt->FillGeometry(geometry.Get(), brush);
            }
        }
        else
        {
            DrawSparkle(rt, cx - 0.5f, cy + 0.2f, 7.4f, 2.0f, Rgba(0xFFE8C2, 0.96f), 0.0f);
            ID2D1SolidColorBrush* dot = ColorBrush(rt, 0xD8B5FF, 0.95f);
            if (dot)
            {
                rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + 5.8f, cy - 5.3f), 1.4f, 1.4f), dot);
                rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + 5.2f, cy + 4.8f), 1.1f, 1.1f), dot);
            }
        }
    }

    void Interface::DrawPanelHeader(Graphics& graphics, ID2D1RenderTarget* rt, const D2D1_RECT_F& panel, const wchar_t* title, int icon)
    {
        DrawPanelIcon(graphics, rt, panel.left + 18.0f, panel.top + 19.0f, 30.0f, icon);
        if (title)
            DrawText(rt, title, panelTitleFormat_.Get(), D2D1::RectF(panel.left + 58.0f, panel.top + 18.0f, panel.right - 18.0f, panel.top + 50.0f), kInk, 0.97f);
        DrawSeparator(rt, panel.left + 18.0f, panel.right - 18.0f, panel.top + 60.0f);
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
    // Title bar, telemetry, toast, tooltips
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
        drawLink(kIdGitHub, 473.0f, L"GitHub", L"Windows app on GitHub");
        drawLink(kIdSupport, 414.0f, L"Support", L"Email support");
        const auto storeStatus = titleRect(controlsRight - 403.0f, controlsRight - 328.0f);
        DrawText(rt, L"Store pending", tooltipFormat_.Get(), storeStatus, kInkSoft, 0.95f);
        const D2D1_RECT_F eyeRect = titleRect(controlsRight - 186.0f, controlsRight - 150.0f);
        const D2D1_RECT_F stillRect = titleRect(controlsRight - 312.0f, controlsRight - 276.0f);
        rt->FillRectangle(D2D1::RectF(controlsRight - 324.0f, centerY - 9.0f,
            controlsRight - 323.0f, centerY + 9.0f), ColorBrush(rt, 0xFFFFFF, 0.12f));
        for (int id : { kIdChillzone, kIdUniverse })
        {
            const bool room = id == kIdChillzone;
            const float x = controlsRight - (room ? 252.0f : 210.0f);
            const auto rect = titleRect(x - 18, x + 18);
            AddWidget(id, WidgetType::button, rect);
            const float hover = drawContour(id, rect);
            const bool selected = (wantRoom_ == room) && !settings.hideInterface;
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

    void Interface::DrawTooltip(Graphics& graphics, ID2D1RenderTarget* rt)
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
        FillRounded(rt, D2D1::RectF(rect.left - 2.0f, rect.top + 2.0f, rect.right + 2.0f, rect.bottom + 5.0f), 9.0f, Rgba(0x000000, 0.28f));
        FillRounded(rt, rect, 8.0f, Rgba(0x0B1226, 0.97f));
        StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 8.0f, Rgba(0x9AD9FF, 0.24f), 1.0f);
        DrawText(rt, hotTitleText_, tooltipFormat_.Get(), rect, kInk, 0.94f);
    }

    void Interface::DrawTelemetry(ID2D1RenderTarget* rt, const Settings& settings, const UiFrame& frame)
    {
        const QualityProfile& profile = GetQualityProfile(settings.quality);
        wchar_t fpsText[32];
        wchar_t frameText[32];
        wchar_t qualityText[64];
        wchar_t resolutionText[64];
        swprintf_s(fpsText, L"%4d fps", static_cast<int>(frame.fps + 0.5f));
        swprintf_s(frameText, L"%6.1f ms", frame.frameMs);
        swprintf_s(qualityText, L"%s · %.2f× grid", profile.label, profile.volumeScale);
        swprintf_s(resolutionText, L"%u × %u · %s", frame.pixelWidth, frame.pixelHeight, graphics_->CpuRendering() ? L"CPU" : L"GPU");
        const std::wstring particleText = FormatCount(Renderer::IssuedParticleCount(settings)) + L" particles";

        struct Item { const wchar_t* text; bool dot; };
        const Item items[5] = {
            { fpsText, true }, { frameText, false }, { particleText.c_str(), false }, { qualityText, false }, { resolutionText, false }
        };

        float widths[5]{};
        float totalWidth = 14.0f;
        for (int i = 0; i < 5; ++i)
        {
            float textWidth = 0.0f;
            float textHeight = 0.0f;
            MeasureText(*graphics_, items[i].text, telemetryFormat_.Get(), 400.0f, textWidth, textHeight);
            widths[i] = textWidth + (items[i].dot ? 16.0f : 0.0f);
            totalWidth += widths[i] + (i > 0 ? 17.0f : 0.0f);
        }
        totalWidth += 14.0f;

        const float height = 34.0f;
        const float x = (viewWidth_ - totalWidth) * 0.5f;
        const float y = viewHeight_ - 16.0f - height;
        const D2D1_RECT_F pill = D2D1::RectF(x, y, x + totalWidth, y + height);
        chromeRects_.push_back(pill);

        FillRounded(rt, D2D1::RectF(pill.left - 5.0f, pill.top, pill.right + 5.0f, pill.bottom + 9.0f), 22.0f, Rgba(0x000000, 0.24f));
        D2D1_GRADIENT_STOP stops[2] = {
            { 0.0f, Rgba(0x101A31) },
            { 1.0f, Rgba(0x070C1A) },
        };
        ComPtr<ID2D1GradientStopCollection> collection;
        if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &collection)))
        {
            const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, y), D2D1::Point2F(x, y + height));
            ComPtr<ID2D1LinearGradientBrush> fill;
            if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &fill)))
            {
                rt->FillRoundedRectangle(D2D1::RoundedRect(pill, height * 0.5f, height * 0.5f), fill.Get());
            }
        }
        StrokeRounded(rt, Inset(pill, 0.5f, 0.5f), height * 0.5f, Rgba(0x9BD8FF, 0.17f), 1.0f);

        float cursor = x + 14.0f;
        for (int i = 0; i < 5; ++i)
        {
            if (i > 0)
            {
                const float sepX = cursor + 6.0f;
                rt->FillRectangle(D2D1::RectF(sepX, y + 10.0f, sepX + 1.0f, y + height - 10.0f), ColorBrush(rt, 0xFFFFFF, 0.11f));
                cursor += 17.0f;
            }
            float textOffset = 0.0f;
            if (items[i].dot)
            {
                ID2D1SolidColorBrush* dot = ColorBrush(rt, kPositive, 0.95f);
                if (dot) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cursor + 4.0f, y + height * 0.5f), 3.0f, 3.0f), dot);
                ID2D1SolidColorBrush* halo = ColorBrush(rt, kPositive, 0.16f);
                if (halo) rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cursor + 4.0f, y + height * 0.5f), 6.5f, 6.5f), halo);
                textOffset = 16.0f;
            }
            const uint32_t color = i == 0 ? 0xD9F8EC : (i == 3 ? 0xD4C8FF : kInkSoft);
            DrawText(rt, items[i].text, telemetryFormat_.Get(), D2D1::RectF(cursor + textOffset, y + 1.0f, cursor + widths[i] + 4.0f, y + height - 1.0f), color, 0.96f);
            cursor += widths[i];
        }
    }

    void Interface::DrawToast(ID2D1RenderTarget* rt, float deltaTime)
    {
        if (toastRemaining_ <= 0.0f) return;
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
        const float y = viewHeight_ - 16.0f - 34.0f - 12.0f - height;
        const D2D1_RECT_F pill = D2D1::RectF(x, y, x + width, y + height);
        const uint32_t accent = toastSuccess_ ? kPositive : 0xFF8A8E;

        FillRounded(rt, D2D1::RectF(pill.left - 8.0f, pill.top + 1.0f, pill.right + 8.0f, pill.bottom + 10.0f), 26.0f, Rgba(0x000000, 0.30f * alpha));
        FillRounded(rt, pill, height * 0.5f, Rgba(0x0C1428, 0.95f * alpha));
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
        (void)settings;
        const float t = Clamp01(normalized);
        const float trackLeft = x + 7.0f;
        const float trackRight = x + width - 7.0f;
        const float centerY = y + 39.0f;
        AddWidget(id, WidgetType::slider, D2D1::RectF(trackLeft - 9.0f, centerY - 14.0f, trackRight + 9.0f, centerY + 14.0f));

        const float hover = HoverAmount(id);

        // Label and value pill.
        DrawText(rt, label, labelFormat_.Get(), D2D1::RectF(x, y, x + width - 84.0f, y + 20.0f), kInkSoft, 0.96f);
        const D2D1_RECT_F pill = D2D1::RectF(x + width - 82.0f, y - 1.0f, x + width, y + 21.0f);
        FillRounded(rt, pill, 6.5f, Rgba(0xFFFFFF, 0.052f + 0.02f * hover));
        StrokeRounded(rt, Inset(pill, 0.5f, 0.5f), 6.5f, Rgba(0xFFFFFF, 0.07f + 0.06f * hover), 1.0f);
        DrawText(rt, valueText.c_str(), valueFormat_.Get(), D2D1::RectF(pill.left + 4.0f, pill.top + 0.5f, pill.right - 8.0f, pill.bottom - 0.5f), kInk, 0.94f);

        // Track.
        const D2D1_RECT_F baseTrack = D2D1::RectF(trackLeft, centerY - 2.0f, trackRight, centerY + 2.0f);
        FillRounded(rt, baseTrack, 2.0f, Rgba(0xFFFFFF, 0.095f + 0.02f * hover));
        FillRounded(rt, D2D1::RectF(trackLeft, centerY + 1.0f, trackRight, centerY + 2.0f), 0.5f, Rgba(0x000000, 0.20f));

        const float thumbX = Lerp(trackLeft, trackRight, t);
        const uint32_t colorLeft = accentWarm ? 0xFFD18A : kCyan;
        const uint32_t colorRight = accentWarm ? 0xFF8B7A : kViolet;
        if (thumbX > trackLeft + 0.5f)
        {
            D2D1_GRADIENT_STOP stops[2] = { { 0.0f, Rgba(colorLeft, 0.96f) }, { 1.0f, Rgba(colorRight, 0.96f) } };
            ComPtr<ID2D1GradientStopCollection> collection;
            if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &collection)))
            {
                const D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props = D2D1::LinearGradientBrushProperties(D2D1::Point2F(trackLeft, centerY), D2D1::Point2F(trackRight, centerY));
                ComPtr<ID2D1LinearGradientBrush> brush;
                if (SUCCEEDED(rt->CreateLinearGradientBrush(&props, nullptr, collection.Get(), &brush)))
                {
                    rt->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(trackLeft, centerY - 2.0f, thumbX, centerY + 2.0f), 2.0f, 2.0f), brush.Get());
                }
            }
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

    void Interface::DrawSegmented(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* const* labels, int count, int selected, float deltaTime)
    {
        (void)graphics;
        const float height = 34.0f;
        const D2D1_RECT_F rect = D2D1::RectF(x, y, x + width, y + height);
        AddWidget(id, WidgetType::segmented, rect);

        FillRounded(rt, rect, 10.5f, Rgba(0xFFFFFF, 0.042f));
        StrokeRounded(rt, Inset(rect, 0.5f, 0.5f), 10.5f, Rgba(0xFFFFFF, 0.075f), 1.0f);

        const float innerWidth = width - 6.0f;
        const float segmentWidth = innerWidth / static_cast<float>(count);
        const float position = Animate(id, static_cast<float>(selected), deltaTime);

        // Hover tint on an unselected segment.
        if (hotId_ == id && pointX_ >= rect.left && pointX_ <= rect.right)
        {
            const int hoverIndex = std::clamp(static_cast<int>((pointX_ - (rect.left + 3.0f)) / segmentWidth), 0, count - 1);
            if (hoverIndex != selected)
            {
                const D2D1_RECT_F hoverRect = D2D1::RectF(rect.left + 3.0f + hoverIndex * segmentWidth + 1.0f, y + 4.0f,
                    rect.left + 3.0f + (hoverIndex + 1) * segmentWidth - 1.0f, y + height - 4.0f);
                FillRounded(rt, hoverRect, 7.5f, Rgba(0xFFFFFF, 0.055f));
            }
        }

        const float knobX = rect.left + 3.0f + position * segmentWidth;
        const D2D1_RECT_F knob = D2D1::RectF(knobX, y + 3.0f, knobX + segmentWidth, y + height - 3.0f);
        FillRounded(rt, D2D1::RectF(knob.left - 1.0f, knob.top + 2.0f, knob.right + 1.0f, knob.bottom + 4.0f), 9.0f, Rgba(0x3D6BFF, 0.16f));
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
                rt->FillRoundedRectangle(D2D1::RoundedRect(knob, 8.0f, 8.0f), knobBrush.Get());
            }
        }
        StrokeRounded(rt, Inset(knob, 0.5f, 0.5f), 8.0f, Rgba(0xA5D6FF, 0.48f), 1.0f);
        // Top glint.
        ID2D1SolidColorBrush* glint = ColorBrush(rt, 0xFFFFFF, 0.12f);
        if (glint) rt->DrawLine(D2D1::Point2F(knob.left + 9.0f, knob.top + 1.6f), D2D1::Point2F(knob.right - 9.0f, knob.top + 1.6f), glint, 1.0f);

        for (int i = 0; i < count; ++i)
        {
            const D2D1_RECT_F labelRect = D2D1::RectF(rect.left + 3.0f + i * segmentWidth, y + 1.0f, rect.left + 3.0f + (i + 1) * segmentWidth, y + height - 1.0f);
            if (i == selected)
            {
                DrawText(rt, labels[i], segmentFormat_.Get(), labelRect, 0xFFFFFF, 0.99f);
            }
            else
            {
                DrawText(rt, labels[i], segmentFormat_.Get(), labelRect, kInkSoft, 0.78f);
            }
        }
    }

    void Interface::DrawToggle(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* label, bool enabled, float deltaTime)
    {
        (void)graphics;
        const float height = 30.0f;
        AddWidget(id, WidgetType::toggle, D2D1::RectF(x, y, x + width, y + height));
        const float hover = HoverAmount(id);
        const float position = Clamp01(Animate(id, enabled ? 1.0f : 0.0f, deltaTime));
        const float eased = position * position * (3.0f - 2.0f * position);

        const D2D1_RECT_F track = D2D1::RectF(x + width - 42.0f, y + 3.0f, x + width, y + 27.0f);
        FillRounded(rt, D2D1::RectF(track.left, track.top + 2.0f, track.right, track.bottom + 4.0f), 12.0f, Rgba(0x000000, 0.16f));
        FillRounded(rt, track, 12.0f, Rgba(0xFFFFFF, 0.105f + 0.035f * hover));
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

    void Interface::DrawButton(Graphics& graphics, ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const wchar_t* label, bool primary, int icon)
    {
        AddWidget(id, primary ? WidgetType::primaryButton : WidgetType::button, rect);
        const float hover = HoverAmount(id);
        const bool pressed = capturedId_ == id && hotId_ == id;
        const float offsetY = pressed ? 1.0f : 0.0f;
        const D2D1_RECT_F shifted = D2D1::RectF(rect.left, rect.top + offsetY, rect.right, rect.bottom + offsetY);
        float textWidth = 0.0f;
        float textHeight = 0.0f;
        IDWriteTextFormat* format = primary ? buttonFormat_.Get() : ghostFormat_.Get();
        MeasureText(graphics, label, format, rect.right - rect.left, textWidth, textHeight);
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
                    rt->FillRoundedRectangle(D2D1::RoundedRect(shifted, radius, radius), fill.Get());
                }
            }
            // Subtle top gloss.
            ID2D1SolidColorBrush* gloss = ColorBrush(rt, 0xFFFFFF, 0.18f + 0.10f * hover);
            if (gloss) rt->DrawLine(D2D1::Point2F(shifted.left + 14.0f, shifted.top + 1.2f), D2D1::Point2F(shifted.right - 14.0f, shifted.top + 1.2f), gloss, 1.0f);
            StrokeRounded(rt, Inset(shifted, 0.5f, 0.5f), radius, Rgba(0xFFFFFF, 0.24f + 0.16f * hover), 1.0f);

            const float iconX = cx - textWidth * 0.5f - 13.0f;
            DrawActionIcon(rt, icon, iconX, cy + offsetY, Rgba(0xFFFFFF, 0.96f));
            DrawText(rt, label, format, D2D1::RectF(cx - textWidth * 0.5f, shifted.top, cx + textWidth * 0.5f + 8.0f, shifted.bottom), 0xFFFFFF, 0.99f);
        }
        else
        {
            FillRounded(rt, shifted, 10.0f, Rgba(0xFFFFFF, 0.040f + 0.055f * hover + (pressed ? 0.025f : 0.0f)));
            StrokeRounded(rt, Inset(shifted, 0.5f, 0.5f), 10.0f, Rgba(0xFFFFFF, 0.085f + 0.10f * hover), 1.0f);
            const float iconX = cx - textWidth * 0.5f - 12.0f;
            DrawActionIcon(rt, icon, iconX, cy + offsetY, Rgba(kInkSoft, 0.78f + 0.20f * hover));
            DrawText(rt, label, format, D2D1::RectF(cx - textWidth * 0.5f + 2.0f, shifted.top, cx + textWidth * 0.5f + 12.0f, shifted.bottom), kInk, 0.86f + 0.12f * hover);
        }
    }

    float Interface::HoverAmount(int id) const
    {
        return (hotId_ == id || capturedId_ == id) ? 1.0f : 0.0f;
    }

    float Interface::Animate(int id, float target, float deltaTime)
    {
        auto [it, inserted] = animations_.try_emplace(id, target);
        if (inserted) return target;
        it->second += (target - it->second) * (1.0f - std::exp(-deltaTime * 18.0f));
        return it->second;
    }

    // -----------------------------------------------------------------------
    // Panels
    // -----------------------------------------------------------------------
    void Interface::DrawFlightPanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, float deltaTime)
    {
        const float left = kChromeInset;
        const float top = kTitleBarHeight + kChromeInset;
        const float panelHeight = 568.0f;
        const D2D1_RECT_F panel = D2D1::RectF(left, top, left + kLeftWidth, top + panelHeight);
        chromeRects_.push_back(panel);

        FillGlassPanel(rt, panel, kCorner);
        StrokeGlassBorder(rt, panel, kCorner);
        DrawPanelHeader(graphics, rt, panel, L"Flight deck", 0);

        const float innerX = panel.left + 18.0f;
        const float innerWidth = kLeftWidth - 36.0f;

        // Current region.
        DrawText(rt, L"Current region", sectionFormat_.Get(), D2D1::RectF(innerX, top + 77.0f, innerX + innerWidth, top + 95.0f), kInkSoft, 0.72f);
        DrawText(rt, region_.name.c_str(), regionNameFormat_.Get(), D2D1::RectF(innerX, top + 93.0f, innerX + innerWidth, top + 119.0f), kInk, 0.98f);
        wchar_t regionLine[192];
        swprintf_s(regionLine, L"%s · Sector %d · %d · %d", region_.kind.c_str(), region_.sector[0], region_.sector[1], region_.sector[2]);
        DrawText(rt, regionLine, smallFormat_.Get(), D2D1::RectF(innerX, top + 119.0f, innerX + innerWidth + 8.0f, top + 135.0f), 0x8E9EBC, 0.94f);
        DrawSeparator(rt, innerX, innerX + innerWidth, top + 151.0f);

        // Motion toggles.
        DrawToggle(graphics, rt, kIdAutoFlight, innerX, top + 165.0f, innerWidth, L"Auto flight", settings.autoFlight, deltaTime);
        DrawToggle(graphics, rt, kIdPause, innerX, top + 203.0f, innerWidth, L"Pause motion", settings.paused, deltaTime);

        // Flight sliders.
        const float sliderTop = top + 259.5f;
        DrawSlider(graphics, rt, settings, kIdSpeed, innerX, sliderTop, innerWidth, L"Flight speed",
            FormatNumber(L"%.0f u/s", settings.flightSpeed), GetSliderNormalized(kIdSpeed, settings), false);
        DrawSlider(graphics, rt, settings, kIdFieldOfView, innerX, sliderTop + kSliderRowStride, innerWidth, L"Field of view",
            FormatNumber(L"%.0f°", settings.fieldOfView), GetSliderNormalized(kIdFieldOfView, settings), false);
        DrawSlider(graphics, rt, settings, kIdMotion, innerX, sliderTop + 2.0f * kSliderRowStride, innerWidth, L"Motion speed",
            FormatNumber(L"%.2f×", settings.motionSpeed), GetSliderNormalized(kIdMotion, settings), true);

        // Guidance.
        const float hintX = innerX + 1.0f;
        DrawText(rt, L"Drag in space to look around", hintFormat_.Get(), D2D1::RectF(hintX, top + 449.5f, innerX + innerWidth, top + 465.5f), kInkMuted, 0.96f);
        DrawText(rt, L"W A S D fly · E / Q up / down · Shift boost", hintFormat_.Get(), D2D1::RectF(hintX, top + 465.5f, innerX + innerWidth + 6.0f, top + 481.5f), kInkMuted, 0.96f);
        DrawText(rt, L"F auto flight · Tab hides interface", hintFormat_.Get(), D2D1::RectF(hintX, top + 481.5f, innerX + innerWidth + 6.0f, top + 497.5f), kInkMuted, 0.96f);

        const D2D1_RECT_F resetRect = D2D1::RectF(innerX, top + 514.0f, innerX + innerWidth, top + 548.0f);
        DrawButton(graphics, rt, kIdResetView, resetRect, L"Reset view", false, 2);
    }

    void Interface::DrawUniversePanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, float deltaTime)
    {
        const float panelHeight = 588.0f;
        const float top = kTitleBarHeight + kChromeInset;
        const float right = viewWidth_ - kChromeInset;
        const D2D1_RECT_F panel = D2D1::RectF(right - kRightWidth, top, right, top + panelHeight);
        chromeRects_.push_back(panel);

        FillGlassPanel(rt, panel, kCorner);
        StrokeGlassBorder(rt, panel, kCorner);
        DrawPanelHeader(graphics, rt, panel, nullptr, 1);

        const float innerX = panel.left + 18.0f;
        const float innerWidth = kRightWidth - 36.0f;
        DrawToggle(graphics, rt, kIdExperimentalOrbits, innerX + 40.0f, top + 19.0f,
            innerWidth - 40.0f, L"Experimental orbits", settings.experimentalOrbits, deltaTime);

        // Palette.
        DrawText(rt, L"Palette", labelFormat_.Get(), D2D1::RectF(innerX, top + 77.0f, innerX + innerWidth, top + 96.0f), kInkSoft, 0.94f);
        const wchar_t* paletteLabels[4] = { L"Nursery", L"Verdant", L"Ember", L"Adaptive" };
        DrawSegmented(graphics, rt, kIdPalette, innerX, top + 104.0f, innerWidth, paletteLabels, 4, static_cast<int>(settings.palette), deltaTime);

        // Quality.
        DrawText(rt, L"Particle quality", labelFormat_.Get(), D2D1::RectF(innerX, top + 150.0f, innerX + innerWidth, top + 169.0f), kInkSoft, 0.94f);
        const wchar_t* qualityLabels[3] = { L"High", L"Ultra", L"Astronomical" };
        DrawSegmented(graphics, rt, kIdQuality, innerX, top + 177.0f, innerWidth, qualityLabels, 3, static_cast<int>(settings.quality), deltaTime);

        const QualityProfile& profile = GetQualityProfile(settings.quality);
        wchar_t caption[128];
        swprintf_s(caption, L"%s particles · %.2f× volume grid", FormatCount(Renderer::IssuedParticleCount(settings)).c_str(), profile.volumeScale);
        DrawText(rt, caption, smallFormat_.Get(), D2D1::RectF(innerX, top + 223.0f, innerX + innerWidth, top + 239.0f), kInkMuted, 0.96f);
        DrawSeparator(rt, innerX, innerX + innerWidth, top + 252.0f);

        // Look and exposure controls.
        const float sliderTop = top + 278.0f;
        DrawSlider(graphics, rt, settings, kIdDensity, innerX, sliderTop, innerWidth, L"Volumetric density",
            FormatNumber(L"%.2f×", settings.density), GetSliderNormalized(kIdDensity, settings), false);
        DrawSlider(graphics, rt, settings, kIdStars, innerX, sliderTop + kSliderRowStride, innerWidth, L"Star richness",
            FormatNumber(L"%.2f×", settings.starRichness), GetSliderNormalized(kIdStars, settings), false);

        wchar_t exposureText[32];
        swprintf_s(exposureText, L"%+.2f EV", settings.exposure);
        DrawSlider(graphics, rt, settings, kIdExposure, innerX, sliderTop + 2.0f * kSliderRowStride, innerWidth, L"Exposure",
            exposureText, GetSliderNormalized(kIdExposure, settings), true);
        DrawSlider(graphics, rt, settings, kIdBloom, innerX, sliderTop + 3.0f * kSliderRowStride, innerWidth, L"Bloom",
            FormatNumber(L"%.2f", settings.bloom), GetSliderNormalized(kIdBloom, settings), true);

        // Primary capture action.
        const D2D1_RECT_F stillRect = D2D1::RectF(innerX, top + 526.0f, innerX + innerWidth, top + 568.0f);
        DrawButton(graphics, rt, kIdRenderStill, stillRect, kGenerateImageLabel, true, 1);
    }

    // -----------------------------------------------------------------------
    // Slider bindings
    // -----------------------------------------------------------------------
    float Interface::GetSliderNormalized(int id, const Settings& settings) const
    {
        switch (id)
        {
        case kIdSpeed: return Clamp01(SpeedToNormalized(settings.flightSpeed));
        case kIdFieldOfView: return Clamp01((settings.fieldOfView - kFovMin) / (kFovMax - kFovMin));
        case kIdMotion: return Clamp01((settings.motionSpeed - kMotionMin) / (kMotionMax - kMotionMin));
        case kIdDensity: return Clamp01((settings.density - kDensityMin) / (kDensityMax - kDensityMin));
        case kIdStars: return Clamp01((settings.starRichness - kStarMin) / (kStarMax - kStarMin));
        case kIdExposure: return Clamp01((settings.exposure - kExposureMin) / (kExposureMax - kExposureMin));
        case kIdBloom: return Clamp01((settings.bloom - kBloomMin) / (kBloomMax - kBloomMin));
        default: return 0.0f;
        }
    }

    void Interface::SetSliderNormalized(int id, float t, Settings& settings) const
    {
        t = Clamp01(t);
        switch (id)
        {
        case kIdSpeed: settings.flightSpeed = NormalizedToSpeed(t); break;
        case kIdFieldOfView: settings.fieldOfView = kFovMin + t * (kFovMax - kFovMin); break;
        case kIdMotion: settings.motionSpeed = kMotionMin + t * (kMotionMax - kMotionMin); break;
        case kIdDensity: settings.density = kDensityMin + t * (kDensityMax - kDensityMin); break;
        case kIdStars: settings.starRichness = kStarMin + t * (kStarMax - kStarMin); break;
        case kIdExposure: settings.exposure = kExposureMin + t * (kExposureMax - kExposureMin); break;
        case kIdBloom: settings.bloom = kBloomMin + t * (kBloomMax - kBloomMin); break;
        default: break;
        }
    }

    void Interface::MoveSlider(const Widget& widget, float value, Settings& settings)
    {
        const float left = widget.rect.left + 9.0f;
        const float right = widget.rect.right - 9.0f;
        const float start = GetSliderNormalized(widget.id, settings);
        const float finish = Clamp01(value);
        SetSliderNormalized(widget.id, finish, settings);
        if (std::abs(start - finish) < 0.0001f) return;
        const float y = (widget.rect.top + widget.rect.bottom) * 0.5f;
        const bool warm = widget.id == kIdMotion || widget.id == kIdExposure || widget.id == kIdBloom;
        StartControlOrbit(settings, D2D1::Point2F(Lerp(left, right, start), y),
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
        switch (id)
        {
        case kIdResetView: pendingActions_ |= uiActionResetView; break;
        case kIdRenderStill:
        case kIdTitleStill: pendingActions_ |= uiActionRenderStill; break;
        case kIdGitHub: pendingActions_ |= uiActionGitHub; break;
        case kIdSupport: pendingActions_ |= uiActionSupport; break;
        case kIdUniverse:
        case kIdChillzone:
            settings.hideInterface = false;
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
        else if (id == kIdPause) settings.paused = !settings.paused;
        else if (id == kIdExperimentalOrbits)
        {
            settings.experimentalOrbits = !settings.experimentalOrbits;
            if (!settings.experimentalOrbits) controlOrbit_.age = kControlOrbitDuration;
        }
    }

    void Interface::SelectSegment(int id, const Widget& widget, float x, Settings& settings)
    {
        const int count = id == kIdPalette ? 4 : 3;
        const float segmentWidth = (widget.rect.right - widget.rect.left - 6.0f) / static_cast<float>(count);
        const int index = std::clamp(static_cast<int>((x - (widget.rect.left + 3.0f)) / segmentWidth), 0, count - 1);
        const int previous = id == kIdPalette ? static_cast<int>(settings.palette) : static_cast<int>(settings.quality);
        if (id == kIdPalette) settings.palette = static_cast<Palette>(index);
        else if (id == kIdQuality) settings.quality = static_cast<Quality>(index);
        if (index != previous)
        {
            const float y = (widget.rect.top + widget.rect.bottom) * 0.5f;
            const float left = widget.rect.left + 3.0f + 0.5f * segmentWidth;
            StartControlOrbit(settings, D2D1::Point2F(left + previous * segmentWidth, y),
                D2D1::Point2F(left + index * segmentWidth, y));
        }
    }

    // -----------------------------------------------------------------------
    // Pointer events
    // -----------------------------------------------------------------------
    bool Interface::PanelMouse(UINT message, WPARAM keys, LPARAM coordinates)
    {
        if (!showingRoom_ || menuPhase_ > 0) return false;
        if (!chillzone_.Mouse(message, keys, coordinates)) return false;
        OnMouseLeave();
        return true;
    }

    void Interface::OnMouseMove(float x, float y, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        if (capturedId_ != 0)
        {
            if (const Widget* widget = FindWidget(capturedId_))
            {
                if (widget->type == WidgetType::slider) ApplySliderFromX(*widget, x, settings);
                else if (widget->type == WidgetType::segmented) SelectSegment(widget->id, *widget, x, settings);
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
        const int id = HitTestWidget(x, y);
        if (id == 0) return false;
        const Widget* widget = FindWidget(id);
        if (!widget) return false;

        capturedId_ = id;
        hotId_ = id;
        if (widget->type == WidgetType::slider)
        {
            ApplySliderFromX(*widget, x, settings);
        }
        else if (widget->type == WidgetType::segmented)
        {
            SelectSegment(id, *widget, x, settings);
        }
        return true;
    }

    bool Interface::OnMouseUp(float x, float y, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        const int id = capturedId_;
        capturedId_ = 0;
        if (id == 0) return false;
        const Widget* widget = FindWidget(id);
        const bool inside = widget && Contains(widget->rect, x, y);
        hotId_ = HitTestWidget(x, y);
        if (inside && widget)
        {
            if (widget->type == WidgetType::toggle)
            {
                ActivateToggle(id, settings);
                if (id != kIdExperimentalOrbits) StartControlOrbit(settings, *widget);
            }
            else if (widget->type == WidgetType::button || widget->type == WidgetType::primaryButton)
            {
                StartControlOrbit(settings, *widget);
                ActivateButton(id, settings);
            }
        }
        return true;
    }

    bool Interface::OnMouseWheel(float x, float y, int wheelDelta, Settings& settings)
    {
        pointX_ = x;
        pointY_ = y;
        if (capturedId_ != 0)
        {
            if (const Widget* widget = FindWidget(capturedId_))
            {
                if (widget->type == WidgetType::slider)
                {
                    const float step = static_cast<float>(wheelDelta) / 120.0f * 0.035f;
                    MoveSlider(*widget, GetSliderNormalized(widget->id, settings) + step, settings);
                }
            }
            return true;
        }
        hotId_ = HitTestWidget(x, y);
        if (const Widget* widget = FindWidget(hotId_))
        {
            if (widget->type == WidgetType::slider)
            {
                const float step = static_cast<float>(wheelDelta) / 120.0f * 0.035f;
                MoveSlider(*widget, GetSliderNormalized(widget->id, settings) + step, settings);
                return true;
            }
        }
        return IsOverChrome(x, y);
    }
}
