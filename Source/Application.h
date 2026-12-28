#pragma once

#include "Camera.h"
#include "Desktop game.h"
#include "Frame pacing.h"
#include "Graphics.h"
#include "Interface.h"
#include "Renderer.h"
#include "Settings.h"
#include "Universe.h"

#include <windows.h>

#include <cstdint>
#include <string>

namespace star
{
    class Application
    {
    public:
        int Run(HINSTANCE instance, int showCommand, bool cpuRendering);

    private:
        bool CreateMainWindow(int showCommand, std::wstring& error);
        bool InitializeSystems(bool cpuRendering, std::wstring& error);
        void Shutdown();
        void Loop();
        void UpdateSimulation(float deltaTime);
        bool CheckMemory(uint64_t extra = 0, bool resizing = false);
        void UpdateQualityCeiling();
        void RenderOnce();
        bool PresentFrame();
        int GameCacheSize() const;
        void OpenGames();
        void EnterGames();
        std::wstring GameFrame(bool opening);
        void CloseGames(bool park, const wchar_t* notice = nullptr);
        void StopRendering(const wchar_t* reason);
        void ProcessActions(uint32_t actions);
        void RequestStill();

        void ToggleFullscreen();
        void SetFullscreen(bool enable);
        void ResetView();
        void PointToSystem(SystemKind kind);

        void OnMouseMove(LPARAM lParam);
        void OnRawMouse(HRAWINPUT input);
        void OnNonClientMouseMove(LPARAM lParam);
        void OnLeftButtonDown(LPARAM lParam);
        void OnLeftButtonUp(LPARAM lParam);
        void OnMouseWheel(WPARAM wParam, LPARAM lParam);
        void OnKeyDown(WPARAM key);
        void BeginLookDrag(POINT origin);
        void ReleaseRelativeLook();
        void EndLookDrag();
        void UpdateCursor();
        void UpdateLoading(bool waiting, ULONGLONG tick);
        void OnResize(uint32_t width, uint32_t height);

        float ToDipX(int pixelX) const { return static_cast<float>(pixelX) / dpiScale_; }
        float ToDipY(int pixelY) const { return static_cast<float>(pixelY) / dpiScale_; }
        void ApplyDpi(float dpiScale);

        static LRESULT CALLBACK WindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam);
        LRESULT HandleMessage(UINT message, WPARAM wParam, LPARAM lParam);

        HINSTANCE instance_ = nullptr;
        HWND window_ = nullptr;
        bool systemsReady_ = false;
        bool openingStarted_ = false;
        bool loadingCursor_ = true;
        ULONGLONG waitingSince_ = 0;
        bool openingFrameCached_ = false;
        float chargeTime_ = 0;
        ULONGLONG preparationDeadline_ = 0;
        bool musicStarted_ = false;
        float openingProgress_ = 0.0f;
        bool running_ = true;
        bool inSizeMove_ = false;
        bool resizePending_ = false;
        bool stillPending_ = false;
        bool fullscreen_ = false;
        bool lookDragging_ = false;
        bool uiCaptured_ = false;
        bool trackingMouse_ = false;

        bool rawMouseRegistered_ = false;
        bool relativeLook_ = false;
        bool lookMoved_ = false;
        POINT lookLast_{};
        float dpiScale_ = 1.0f;

        WINDOWPLACEMENT savedPlacement_{};
        LONG_PTR savedStyle_ = 0;

        DesktopGame desktopGame_;
        ULONGLONG gameStarted_ = 0;
        ULONGLONG nextPanelSync_ = 0;
        bool panelHidden_ = false;
        bool panelFolded_ = false;
        bool enteringGames_ = false;
        FramePacing pacing_;
        Graphics graphics_;
        Renderer renderer_;
        Interface ui_;
        Camera camera_;
        Universe universe_;
        Settings settings_;
        FlightInput flightInput_;

        double universeTime_ = 0.0;
        float uiDelta_ = 0.016f;
        uint64_t lastCounter_ = 0;
        uint64_t counterFrequency_ = 1;
        ULONGLONG nextMemoryCheck_ = 0;
        ULONGLONG nextQualityCheck_ = 0;
        int qualityCeiling_ = 0;

        static constexpr wchar_t kWindowClass[] = L"PUvniverse observatory window";
        static constexpr wchar_t kWindowTitle[] = L"PUvniverse";
    };
}
