#pragma once

#include "Graphics.h"
#include "Chillzone.h"
#include "Camera.h"
#include "Music.h"

#include <d2d1.h>
#include <dwrite.h>
#include <wrl/client.h>

#include <cstdint>
#include <string>
#include <unordered_map>
#include <vector>

namespace star
{
    enum UiAction : uint32_t
    {
        uiActionNone = 0,
        uiActionResetView = 1u << 0,
        uiActionRenderStill = 1u << 1,
        uiActionMinimize = 1u << 2,
        uiActionMaximize = 1u << 3,
        uiActionClose = 1u << 4,
        uiActionGitHub = 1u << 5,
        uiActionSupport = 1u << 6,
        uiActionBinaryStar = 1u << 7,
        uiActionBlackHole = 1u << 8,
    };

    struct UiFrame
    {
        uint32_t pixelWidth = 0;
        uint32_t pixelHeight = 0;
        float dpiScale = 1.0f;
        bool fullscreen = false;
        bool maximized = false;
        FlightInput flightInput;
        bool looking = false;
    };

    class Interface
    {
    public:
        bool Initialize(HWND window, Graphics& graphics, std::wstring& error);
        bool Typing() const { return chillzone_.Typing(); }
        bool ParticleMotionEnabled() const { return particleMotion_; }
        bool MusicPlaying() const { return music_.Playing(); }
        void UpdateBackgroundMusic() { music_.Update(0.08f, false); }
        bool PanelMouse(UINT message, WPARAM keys, LPARAM coordinates);
        void ReleaseTarget();
        void Shutdown();

        void Draw(Graphics& graphics, const Settings& settings, const UiFrame& frame, float deltaTime);

        void OnMouseMove(float dipX, float dipY, Settings& settings);
        void OnMouseLeave();
        void CancelCapture() { capturedId_ = 0; OnMouseLeave(); }
        bool OnMouseDown(float dipX, float dipY, Settings& settings);
        bool OnMouseUp(float dipX, float dipY, Settings& settings);
        bool OnMouseWheel(float dipX, float dipY, int wheelDelta, Settings& settings);

        bool IsOverChrome(float dipX, float dipY) const;
        bool IsTitleBarButtonAt(float dipX, float dipY) const;
        bool TitleBarVisible() const { return titleBarVisible_; }
        bool WantsHandCursor() const;

        uint32_t ConsumeActions();
        void ShowToast(const std::wstring& text, bool success);

    private:
        enum class WidgetType { none, button, slider, segmented, toggle, primaryButton };

        struct Widget
        {
            int id = 0;
            WidgetType type = WidgetType::none;
            D2D1_RECT_F rect{};
        };

        struct ControlOrbit
        {
            D2D1_POINT_2F from{};
            D2D1_POINT_2F to{};
            float age = 1.0f;
            bool warm = false;
        };

        static constexpr int kIdClose = 1;
        static constexpr int kIdMaximize = 2;
        static constexpr int kIdMinimize = 3;
        static constexpr int kIdHideInterface = 4;
        static constexpr int kIdTitleStill = 5;
        static constexpr int kIdGitHub = 6;
        static constexpr int kIdSupport = 7;
        static constexpr int kIdChillzone = 8;
        static constexpr int kIdUniverse = 9;
        static constexpr int kIdAutoFlight = 10;
        static constexpr int kIdPause = 11;
        static constexpr int kIdResetView = 12;
        static constexpr int kIdBinaryStar = 13;
        static constexpr int kIdBlackHole = 14;
        static constexpr int kIdPalette = 20;
        static constexpr int kIdQuality = 21;
        static constexpr int kIdSpeed = 30;
        static constexpr int kIdFieldOfView = 31;
        static constexpr int kIdMotion = 32;
        static constexpr int kIdOverlayOpacity = 33;
        static constexpr int kIdDensity = 40;
        static constexpr int kIdStars = 41;
        static constexpr int kIdExposure = 42;
        static constexpr int kIdBloom = 43;
        static constexpr int kIdRenderStill = 50;
        static constexpr int kIdMusicPrevious = 61;
        static constexpr int kIdMusicPlay = 62;
        static constexpr int kIdMusicNext = 63;
        static constexpr int kIdMusicMute = 64;
        static constexpr int kIdMusicRepeat = 65;
        static constexpr int kIdMusicSeek = 66;
        static constexpr int kIdMusicVolume = 67;

        static constexpr float kTitleBarHeight = 48.0f;
        static constexpr float kCorner = 16.0f;
        static constexpr float kChromeInset = 16.0f;
        static constexpr float kLeftWidth = 292.0f;
        static constexpr float kFlightPanelHeight = 600.0f;

        // Layout and widgets
        void ClearTargetCacheIfNeeded(ID2D1RenderTarget* target);
        void BeginFrame(const UiFrame& frame, const Settings& settings);
        void DrawTitleBar(ID2D1RenderTarget* rt, const Settings& settings, float deltaTime);
        void DrawFlightPanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, const UiFrame& frame, float deltaTime);
        void DrawFlightGuide(ID2D1RenderTarget* rt, float x, float y, float width, const UiFrame& frame, float opacity);
        void DrawUniversePanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, float deltaTime);
        static float MusicOrbitSize(float height);
        D2D1_RECT_F DrawMusic(ID2D1RenderTarget* rt, float deltaTime);
        void ComputeElectronFrame(float delta);
        void DrawToast(ID2D1RenderTarget* rt, float deltaTime, const Settings& settings);
        void DrawTooltip(Graphics& graphics, ID2D1RenderTarget* rt, float opacity);
        void DrawControlOrbit(ID2D1RenderTarget* rt, float deltaTime);
        void StartControlOrbit(D2D1_POINT_2F from, D2D1_POINT_2F to, bool warm);

        // Widgets
        void AddWidget(int id, WidgetType type, const D2D1_RECT_F& rect);
        int HitTestWidget(float x, float y) const;
        const Widget* FindWidget(int id) const;
        void DrawSlider(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, int id, float x, float y, float width,
            const wchar_t* label, const std::wstring& valueText, float normalized, bool accentWarm);
        void DrawSegmented(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* const* labels, int count, int selected, float deltaTime, float opacity);
        void DrawToggle(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* label, bool enabled, float deltaTime, float opacity);
        void DrawButton(Graphics& graphics, ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const wchar_t* label, bool primary, int icon, float opacity);
        void ApplySliderFromX(const Widget& widget, float x, Settings& settings);
        void MoveSlider(const Widget& widget, float value, Settings& settings);
        float GetSliderNormalized(int id, const Settings& settings) const;
        void SetSliderNormalized(int id, float t, Settings& settings) const;
        void ActivateButton(int id, Settings& settings);
        void ActivateToggle(int id, Settings& settings);
        void SelectSegment(int id, const Widget& widget, float x, Settings& settings);
        float Animate(int id, float target, float deltaTime);
        float HoverAmount(int id) const;

        // Drawing helpers
        ID2D1SolidColorBrush* Brush(ID2D1RenderTarget* rt, const D2D1_COLOR_F& color);
        ID2D1SolidColorBrush* ColorBrush(ID2D1RenderTarget* rt, uint32_t rgb, float alpha = 1.0f);
        void FillRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color);
        void StrokeRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color, float width = 1.0f);
        void FillGlassPanel(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, float opacity);
        void StrokeGlassBorder(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius);
        void DrawSeparator(ID2D1RenderTarget* rt, float x0, float x1, float y);
        void DrawText(ID2D1RenderTarget* rt, const wchar_t* text, IDWriteTextFormat* format, const D2D1_RECT_F& rect, uint32_t rgb, float alpha = 1.0f);
        void MeasureText(Graphics& graphics, const wchar_t* text, IDWriteTextFormat* format, float maxWidth, float& width, float& height) const;

        // Vector artwork
        void DrawBrandMark(ID2D1RenderTarget* rt, float x, float y, float size);
        void DrawSparkle(ID2D1RenderTarget* rt, float cx, float cy, float outer, float inner, const D2D1_COLOR_F& color, float rotation = 0.0f);
        void DrawWindowIcon(ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const D2D1_COLOR_F& color);
        void DrawActionIcon(ID2D1RenderTarget* rt, int icon, float cx, float cy, const D2D1_COLOR_F& color);
        void DrawEyeIcon(ID2D1RenderTarget* rt, float cx, float cy, bool open, const D2D1_COLOR_F& color);

        // State
        HWND window_ = nullptr;
        Chillzone chillzone_;
        Music music_;
        float musicScrub_ = 0.0f;
        double musicTime_ = 0.0;
        double electronFlow_ = 0.0;
        double electronTurn_ = 0.0;
        float electronBeat_ = 0.0f;
        std::array<float, 6> electronSoft_{}; // bass, mids, treble, level, brightness, stereo width
        std::array<float, 12> electronFrame_{};
        bool showingRoom_ = false;
        bool wantRoom_ = false;
        float menuPhase_ = 0.0f;
        Graphics* graphics_ = nullptr;
        ID2D1RenderTarget* cachedTarget_ = nullptr;
        std::unordered_map<uint32_t, Microsoft::WRL::ComPtr<ID2D1SolidColorBrush>> brushes_;
        Microsoft::WRL::ComPtr<ID2D1StrokeStyle> roundStroke_;

        Microsoft::WRL::ComPtr<IDWriteTextFormat> brandFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> panelTitleFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> labelFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> valueFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> smallFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> keyFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> segmentFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> buttonFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> ghostFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> toastFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> tooltipFormat_;

        std::vector<Widget> widgets_;
        std::vector<D2D1_RECT_F> chromeRects_;
        std::unordered_map<int, float> animations_;

        float viewWidth_ = 1600.0f;
        float viewHeight_ = 940.0f;
        float dpiScale_ = 1.0f;
        float pointX_ = -1000.0f;
        float pointY_ = -1000.0f;
        float particleTime_ = 0.0f;
        bool particleMotion_ = true;
        ControlOrbit controlOrbit_;
        bool fullscreen_ = false;
        bool maximized_ = false;
        bool titleBarVisible_ = true;

        int hotId_ = 0;
        int capturedId_ = 0;
        int hotTitleId_ = 0;
        float hotTitleSeconds_ = 0.0f;
        D2D1_RECT_F hotTitleRect_{};
        const wchar_t* hotTitleText_ = L"";
        bool tooltipActive_ = false;

        uint32_t pendingActions_ = 0;

        std::wstring toastText_;
        bool toastSuccess_ = true;
        float toastRemaining_ = 0.0f;
        float toastDuration_ = 3.6f;
    };
}
