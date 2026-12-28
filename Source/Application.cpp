#include "Application.h"

#include "Memory budget.h"
#include "Loading cursor.h"
#include "Resources.h"
#include <dwmapi.h>
#include <dxgi1_4.h>
#include <hidusage.h>
#include <shellapi.h>
#include <windowsx.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace star
{
    namespace
    {
        // The first expanding grains leave the singularity at 0.097 in Expansion.hlsl.
        constexpr float kChargePoint = 0.081f;
        constexpr float kTitleBarHeight = 48.0f;
        constexpr uint32_t kStillWidth = 3840;
        constexpr uint32_t kStillHeight = 2160;
        constexpr float kDefaultWidth = 1600.0f;
        constexpr float kDefaultHeight = 940.0f;
        constexpr float kMinWidth = 960.0f;
        constexpr float kMinHeight = 640.0f;

        float LayoutScale(float dpiScale, int width, int height)
        {
            return std::min({ dpiScale, width / kMinWidth, height / kMinHeight });
        }

        HCURSOR ArrowCursor()
        {
            static HCURSOR cursor = LoadCursorW(nullptr, IDC_ARROW);
            return cursor;
        }

        HCURSOR HandCursor()
        {
            static HCURSOR cursor = LoadCursorW(nullptr, IDC_HAND);
            return cursor;
        }

        double CounterSeconds(uint64_t counter, uint64_t frequency)
        {
            return static_cast<double>(counter) / static_cast<double>(frequency);
        }

        std::wstring LastErrorText(const wchar_t* step)
        {
            wchar_t buffer[192];
            swprintf_s(buffer, L"%s failed (error %lu).", step, GetLastError());
            return buffer;
        }
    }

    int Application::Run(HINSTANCE instance, int showCommand, bool cpuRendering)
    {
        instance_ = instance;

        // Keep the handle alive until shutdown, including across simultaneous
        // launches of the two architectures in the same Windows session.
        const HANDLE guard = CreateMutexW(nullptr, FALSE, L"Local\\PUvniverse observatory");
        const DWORD status = GetLastError();
        if (!guard || status == ERROR_ALREADY_EXISTS)
        {
            if (HWND existing = FindWindowW(kWindowClass, nullptr))
            {
                if (IsIconic(existing)) ShowWindowAsync(existing, SW_RESTORE);
                SetForegroundWindow(existing);
            }
            else if (!guard)
                MessageBoxW(nullptr, L"Could not check for another copy of PUvniverse.", kWindowTitle, MB_OK | MB_ICONERROR);
            if (guard) CloseHandle(guard);
            return guard ? 0 : 1;
        }
        struct Session { HANDLE handle; ~Session() { CloseHandle(handle); } } session{guard};

        std::wstring error;
        if (!CreateMainWindow(showCommand, error))
        {
            MessageBoxW(nullptr, error.c_str(), kWindowTitle, MB_OK | MB_ICONERROR);
            return 1;
        }

        if (!InitializeSystems(cpuRendering, error))
        {
            MessageBoxW(window_, error.c_str(), kWindowTitle, MB_OK | MB_ICONERROR);
            renderer_.Shutdown();
            ui_.Shutdown();
            graphics_.Shutdown();
            if (window_) DestroyWindow(window_);
            return 1;
        }

        SetForegroundWindow(window_);
        SetFocus(window_);
        Loop();

        Shutdown();
        return 0;
    }

    bool Application::CreateMainWindow(int showCommand, std::wstring& error)
    {
        const UINT systemDpi = GetDpiForSystem();
        dpiScale_ = std::max(0.5f, static_cast<float>(systemDpi) / 96.0f);

        WNDCLASSEXW windowClass{};
        windowClass.cbSize = sizeof(windowClass);
        windowClass.style = CS_HREDRAW | CS_VREDRAW;
        windowClass.lpfnWndProc = WindowProc;
        windowClass.hInstance = instance_;
        windowClass.hIcon = static_cast<HICON>(LoadImageW(instance_, MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
            GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_DEFAULTCOLOR));
        windowClass.hIconSm = static_cast<HICON>(LoadImageW(instance_, MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR));
        windowClass.hCursor = ArrowCursor();
        windowClass.lpszClassName = kWindowClass;
        if (!RegisterClassExW(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS)
        {
            error = LastErrorText(L"Window class registration");
            return false;
        }

        MONITORINFO monitorInfo{ sizeof(monitorInfo) };
        if (!GetMonitorInfoW(MonitorFromPoint(POINT{ 0, 0 }, MONITOR_DEFAULTTOPRIMARY), &monitorInfo))
        {
            monitorInfo.rcWork = RECT{ 0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN) };
            monitorInfo.rcMonitor = monitorInfo.rcWork;
        }
        const int workWidth = monitorInfo.rcWork.right - monitorInfo.rcWork.left;
        const int workHeight = monitorInfo.rcWork.bottom - monitorInfo.rcWork.top;
        const int margin = static_cast<int>(std::lround(32.0f * dpiScale_));
        dpiScale_ = LayoutScale(dpiScale_, workWidth, workHeight);
        int width = std::min(static_cast<int>(std::lround(kDefaultWidth * dpiScale_)), std::max(640, workWidth - margin));
        int height = std::min(static_cast<int>(std::lround(kDefaultHeight * dpiScale_)), std::max(480, workHeight - margin));
        const int x = monitorInfo.rcWork.left + (workWidth - width) / 2;
        const int y = monitorInfo.rcWork.top + (workHeight - height) / 2;

        const DWORD style = WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_CLIPCHILDREN;
        const HWND window = CreateWindowExW(WS_EX_APPWINDOW, kWindowClass, kWindowTitle, style, x, y, width, height,
            nullptr, nullptr, instance_, this);
        if (!window)
        {
            error = LastErrorText(L"Window creation");
            return false;
        }
        window_ = window;

        const BOOL darkMode = TRUE;
        DwmSetWindowAttribute(window_, DWMWA_USE_IMMERSIVE_DARK_MODE, &darkMode, sizeof(darkMode));
        const int cornerPreference = DWMWCP_ROUND;
        DwmSetWindowAttribute(window_, DWMWA_WINDOW_CORNER_PREFERENCE, &cornerPreference, sizeof(cornerPreference));
        savedPlacement_.length = sizeof(savedPlacement_);

        ShowWindow(window_, showCommand);
        UpdateWindow(window_);
        if (PointerOverClient(window_)) UpdateCursor();
        return true;
    }

    bool Application::InitializeSystems(bool cpuRendering, std::wstring& error)
    {
        RECT client{};
        GetClientRect(window_, &client);
        const uint32_t width = static_cast<uint32_t>(std::max<LONG>(1, client.right - client.left));
        const uint32_t height = static_cast<uint32_t>(std::max<LONG>(1, client.bottom - client.top));

        if (!MemoryAvailable(SurfaceMemory(width, height) + 128 * MiB))
        {
            error = L"Close other apps and try again. PUvniverse needs enough memory to leave 2 GiB available.";
            return false;
        }
        ApplyDpi(LayoutScale(static_cast<float>(GetDpiForWindow(window_)) / 96.0f, width, height));

        if (!graphics_.Initialize(window_, width, height, cpuRendering, error)) return false;
        if (!renderer_.Initialize(graphics_, error)) return false;
        if (!ui_.Initialize(window_, graphics_, error)) return false;
        if (IsDevKit2023() && !pacing_.Start(graphics_.Device(), cpuRendering))
        {
            error = L"Could not monitor graphics completion. Rendering stopped.";
            return false;
        }

        universe_.Configure(settings_, true);
        camera_.Reset();
        universe_.Reset(settings_.palette, camera_.position);
        settings_.reducedMotion = !ui_.ParticleMotionEnabled();
        if (settings_.reducedMotion) settings_.paused = true;

        QueryPerformanceFrequency(reinterpret_cast<LARGE_INTEGER*>(&counterFrequency_));
        QueryPerformanceCounter(reinterpret_cast<LARGE_INTEGER*>(&lastCounter_));
        systemsReady_ = true;
        return true;
    }

    void Application::Shutdown()
    {
        EndLookDrag();
        desktopGame_.Close();
        ui_.EndGuide(settings_,true);
        systemsReady_ = false;
        renderer_.Shutdown();
        ui_.Shutdown();
        graphics_.Shutdown();
    }

    void Application::ApplyDpi(float dpiScale)
    {
        dpiScale_ = std::clamp(dpiScale, 0.5f, 4.0f);
    }

    void Application::Loop()
    {
        MSG message{};
        while (running_)
        {
            while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE))
            {
                if (message.message == WM_QUIT)
                {
                    running_ = false;
                    break;
                }
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            if (!running_) break;
            if (pacing_.Enabled())
            {
                const HRESULT ready = pacing_.Wait(graphics_.Device());
                if (ready == S_FALSE) continue;
                if (FAILED(ready)) {
                    StopRendering(L"The graphics device stopped responding. PUvniverse stopped rendering.");
                    break;
                }
                // A resize, capture or Games handoff can also submit GPU work.
                // Collect requests while waiting and service them only here.
                if (resizePending_ && !IsIconic(window_)) {
                    RECT client{};
                    GetClientRect(window_, &client);
                    resizePending_ = false;
                    OnResize(client.right, client.bottom);
                    if (!running_) break;
                }
                if (gameStarted_ && desktopGame_.Prepared()) EnterGames();
                if (const auto actions = ui_.ConsumeActions()) ProcessActions(actions);
                if (!running_) break;
                if (resizePending_ && !IsIconic(window_)) continue;
            }
            const auto tick = GetTickCount64();
            if (tick >= nextMemoryCheck_ && !MemoryAvailable(512 * MiB)) ui_.ReleaseIdlePanels();
            if (desktopGame_.Exists())
            {
                if (desktopGame_.Ready()) {
                    if (!MemoryAvailable()) {
                        CloseGames(false, L"Games closed to keep 2 GiB available");
                        continue;
                    }
                    desktopGame_.MemoryCeiling(qualityCeiling_);
                } else if (!gameStarted_ && (!MemoryAvailable(320 * MiB) ||
                    (!desktopGame_.Prepared() && tick >= preparationDeadline_))) {
                    // A missing runtime or a lost device must never trap the user in the intro.
                    desktopGame_.Close();
                } else if (gameStarted_ && (tick - gameStarted_ > 60000 || !MemoryAvailable())) {
                    CloseGames(false, L"Games could not load · Try again when more resources are available");
                    continue;
                }
            }
            if (IsIconic(window_))
            {
                if (!CheckMemory()) break;
                if (ui_.MusicPlaying())
                {
                    MsgWaitForMultipleObjectsEx(0, nullptr, 80, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                    ui_.UpdateBackgroundMusic();
                }
                else MsgWaitForMultipleObjectsEx(0, nullptr, 1000, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                QueryPerformanceCounter(reinterpret_cast<LARGE_INTEGER*>(&lastCounter_));
                continue;
            }

            if (pacing_.Enabled()) {
                const bool sharing = openingProgress_ < 1.f || gameStarted_ ||
                    (desktopGame_.PanelBusy() && ui_.GamesFolded() && !settings_.hideInterface);
                const bool background = GetForegroundWindow() != window_;
                if (!pacing_.Begin(ui_.ExportActive() ? 12 : background ? 15 : sharing ? 30 : 60)) continue;
                if (stillPending_) {
                    stillPending_ = false;
                    RequestStill();
                    if (!pacing_.Submit()) StopRendering(L"Could not monitor graphics completion after capture.");
                    continue;
                }
            }
            uint64_t now = 0;
            QueryPerformanceCounter(reinterpret_cast<LARGE_INTEGER*>(&now));
            const float elapsed = static_cast<float>(CounterSeconds(now - lastCounter_, counterFrequency_));
            lastCounter_ = now;
            const float deltaTime = std::clamp(elapsed, 1.0f / 1000.0f, 0.1f);

            uiDelta_ = deltaTime;

            const bool charging = openingProgress_ <= kChargePoint;
            const bool panelsPending = charging && tick < preparationDeadline_ && ui_.PreparingLocalResources();
            const bool preparing = charging && (!openingStarted_ || panelsPending ||
                (desktopGame_.Exists() && !desktopGame_.Prepared()));
            UpdateLoading(preparing || gameStarted_ || ui_.WaitingForContent(), tick);

            if (openingProgress_ < 1.0f && openingStarted_) {
                const bool waiting = preparing && openingProgress_ >= kChargePoint;
                chargeTime_ += deltaTime;
                openingProgress_ = std::min(preparing ? kChargePoint : 1.f, openingProgress_ + deltaTime / 14.f);
                // The live composition was already captured. Reuse its light while
                // the backend prepares the five bodies, keeping the message pump live.
                if (waiting && openingFrameCached_) {
                    if (!CheckMemory()) break;
                    if (panelsPending) ui_.UpdateBackgroundMusic();
                    graphics_.DrawExpansion(openingProgress_, !ui_.ParticleMotionEnabled(), chargeTime_, false);
                    PresentFrame();
                    continue;
                }
            }
            // The one flight clock runs through loading, inspection and play.
            if (!desktopGame_.Paused()) UpdateSimulation(deltaTime);
            RenderOnce();

            if (!pacing_.Enabled() && systemsReady_ && running_)
            {
                ProcessActions(ui_.ConsumeActions());
            }
        }
    }

    void Application::UpdateQualityCeiling()
    {
        const auto now = GetTickCount64();
        if (now < nextQualityCheck_) return;
        nextQualityCheck_ = now + 250;
        MEMORYSTATUSEX memory{};
        memory.dwLength = sizeof(memory);
        const int previousCeiling = qualityCeiling_;
        qualityCeiling_ = 0;
        if (GlobalMemoryStatusEx(&memory))
        {
            uint64_t videoAvailable = UINT64_MAX;
            if (!graphics_.CpuRendering())
            {
                Microsoft::WRL::ComPtr<IDXGIDevice> device;
                Microsoft::WRL::ComPtr<IDXGIAdapter> adapter;
                Microsoft::WRL::ComPtr<IDXGIAdapter3> budget;
                DXGI_QUERY_VIDEO_MEMORY_INFO info{};
                if (SUCCEEDED(graphics_.Device()->QueryInterface(IID_PPV_ARGS(&device))) &&
                    SUCCEEDED(device->GetAdapter(&adapter)) && SUCCEEDED(adapter.As(&budget)) &&
                    SUCCEEDED(budget->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &info)) && info.Budget)
                    videoAvailable = info.Budget > info.CurrentUsage ? info.Budget - info.CurrentUsage : 0;
            }
            for (int level = 1; level < int(std::size(qualityTiers)); ++level)
            {
                Settings candidate = settings_;
                candidate.quality = qualityTiers[level];
                const auto allocation = renderer_.FrameAllocation(graphics_, candidate);
                // Leave room for the rest of the system, with extra
                // headroom before going back up to avoid repeated reallocations.
                const uint64_t recovery = level > previousCeiling ? 128 * MiB : 0;
                if (!FitsMemory(memory.ullAvailPhys, memory.ullAvailPageFile, allocation + level * 128 * MiB + recovery) ||
                    videoAvailable < allocation + level * 24 * MiB + recovery / 2)
                    break;
                qualityCeiling_ = level;
            }
        }
    }

    bool Application::CheckMemory(uint64_t extra, bool resizing)
    {
        const auto now = GetTickCount64();
        if (!extra && now < nextMemoryCheck_) return true;
        nextMemoryCheck_ = now + 250;
        if (MemoryAvailable(extra)) return true;

        // Shed idle surfaces first. On retry the swap chain and UI still
        // exist. Only a resize needs another complete set at the new size.
        systemsReady_ = false;
        ui_.ReleaseIdlePanels();
        if (!gameStarted_ && !desktopGame_.Ready()) desktopGame_.Close();
        renderer_.ReleaseWindowTargets(graphics_);
        graphics_.Context()->Flush();
        Settings minimum = settings_;
        minimum.quality = Quality::medium;
        const auto required = resizing ? extra : renderer_.FrameAllocation(graphics_, minimum);
        while (!MemoryAvailable(required)) {
            const int choice = MessageBoxW(window_,
                L"Rendering paused to keep 2 GiB of RAM available.\n\nClose other apps and choose Retry to continue, or Cancel to exit PUvniverse.",
                kWindowTitle, MB_RETRYCANCEL | MB_ICONWARNING);
            if (choice != IDRETRY || !window_)
            {
                running_ = false;
                if (window_) DestroyWindow(window_);
                return false;
            }
        }
        qualityCeiling_ = 0;
        nextQualityCheck_ = 0;
        systemsReady_ = true;
        QueryPerformanceCounter(reinterpret_cast<LARGE_INTEGER*>(&lastCounter_));
        return true;
    }

    void Application::UpdateSimulation(float deltaTime)
    {
        float dx = 0, dy = 0;
        if (desktopGame_.TakeTurn(dx, dy)) camera_.Look(dx, dy);
        ui_.UpdateGuide(settings_,deltaTime);
        renderer_.UpdateScope(settings_, deltaTime, ui_.ParticleMotionEnabled());
        const bool hold = ui_.GuidePaused() || (pacing_.Enabled() && ui_.ExportActive());
        const bool active = !settings_.paused && !hold;
        if (active)
        {
            universeTime_ += deltaTime * settings_.motionSpeed;
            settings_.cloudTime += deltaTime * settings_.motionSpeed * settings_.currents;
        }

        flightInput_ = {};
        flightInput_.aiming = desktopGame_.Playing();
        if (active && openingProgress_ >= 1.0f && GetForegroundWindow() == window_ &&
            (flightInput_.aiming || !ui_.Typing()) && !desktopGame_.Typing())
        {
            auto held = [](int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; };
            const bool arrows = !desktopGame_.Ready();
            flightInput_.forward = static_cast<float>(held('W') || (arrows && held(VK_UP))) -
                                   static_cast<float>(held('S') || (arrows && held(VK_DOWN)));
            flightInput_.strafe = static_cast<float>(held('D') || (arrows && held(VK_RIGHT))) -
                                  static_cast<float>(held('A') || (arrows && held(VK_LEFT)));
            flightInput_.lift = static_cast<float>(held('E') || held(VK_SPACE)) - static_cast<float>(held('Q') || held(VK_CONTROL));
            flightInput_.boost = held(VK_SHIFT);
        }

        if (!hold) camera_.Update(deltaTime, settings_, flightInput_, universe_, static_cast<float>(universeTime_));
        universe_.Configure(settings_);
        // Freeze the regional blend while paused, but still apply explicit palette edits.
        universe_.Update(active ? deltaTime : 0.0f, settings_.palette, camera_.position);
    }

    void Application::StopRendering(const wchar_t* reason)
    {
        // Stop submitting work to a failed device, including during modal resize.
        running_ = false;
        systemsReady_ = false;
        EndLookDrag();
        ui_.StopBackgroundExport();
        desktopGame_.Close();
        MessageBoxW(window_, reason, kWindowTitle, MB_OK | MB_ICONERROR);
        if (window_) DestroyWindow(window_);
    }

    bool Application::PresentFrame()
    {
        if (SUCCEEDED(graphics_.Present(true)) && pacing_.Submit()) return true;
        StopRendering(L"Graphics output was interrupted. Restart PUvniverse to resume.");
        return false;
    }

    void Application::RenderOnce()
    {
        if (!systemsReady_ || graphics_.Width() == 0 || graphics_.Height() == 0) return;
        UpdateQualityCeiling();
        Settings live = settings_;
        live.paused |= desktopGame_.Paused() || ui_.GuidePaused() || (pacing_.Enabled() && ui_.ExportActive());
        live.quality = renderer_.UpdateDetail(live.quality, uiDelta_, ui_.ParticleMotionEnabled(), qualityCeiling_);
        if (!CheckMemory(renderer_.FrameAllocation(graphics_, live))) return;

        std::wstring error;
        // Bank the optical axes only. Steering and world motion retain their frame.
        Camera view = camera_;
        if (const float angle = desktopGame_.Bank(); angle != 0) {
            view.right = camera_.right * std::cos(angle) + camera_.up * std::sin(angle);
            view.up = camera_.up * std::cos(angle) - camera_.right * std::sin(angle);
        }
        // A retry can lower the ceiling after the initial detail selection.
        if (QualityLevel(live.quality) > qualityCeiling_)
            live.quality = renderer_.UpdateDetail(live.quality, 0, false, qualityCeiling_);
        const auto render = [&] {
            return renderer_.RenderFrame(graphics_, live, view, universe_, static_cast<float>(universeTime_), error);
        };
        if (!render()) {
            // A driver can reject an allocation even after the budget check.
            // Retry this exact flight frame once at the smallest working set.
            if (live.quality == Quality::medium || FAILED(graphics_.Device()->GetDeviceRemovedReason())) {
                StopRendering(error.c_str());
                return;
            }
            qualityCeiling_ = 0;
            nextQualityCheck_ = GetTickCount64() + 10000;
            desktopGame_.MemoryCeiling(0);
            live.quality = renderer_.UpdateDetail(live.quality, 0, false, 0);
            if (!CheckMemory(renderer_.FrameAllocation(graphics_, live))) return;
            if (!render()) {
                StopRendering(error.c_str());
                return;
            }
        }

        graphics_.CaptureFrame();
        UiFrame frame;
        frame.pixelWidth = graphics_.Width();
        frame.pixelHeight = graphics_.Height();
        frame.dpiScale = dpiScale_;
        frame.fullscreen = fullscreen_;
        frame.maximized = IsZoomed(window_) != FALSE;
        frame.flightInput = flightInput_;
        frame.looking = lookDragging_;
        ui_.SetGamesOpacity(desktopGame_.MenuOpacity());
        if (!ui_.Draw(graphics_, settings_, frame, uiDelta_, error)) {
            StopRendering(error.c_str());
            return;
        }

        // Draw advances the native deck. Hand off this very frame when it reaches
        // the icon, even between camera samples. Keep one packet in flight.
        if (desktopGame_.CanSync()) {
            const auto tick = GetTickCount64();
            if (desktopGame_.Playing() || tick >= nextPanelSync_ ||
                settings_.hideInterface != panelHidden_ || ui_.GamesFolded() != panelFolded_) {
                nextPanelSync_ = tick + 80;
                desktopGame_.Sync(GameFrame(false));
            }
        }

        if (openingProgress_ < 1.f) {
            graphics_.DrawExpansion(openingProgress_, !ui_.ParticleMotionEnabled(), chargeTime_);
            openingFrameCached_ = openingProgress_ >= kChargePoint;
        }
        if (!PresentFrame()) return;
        if (!musicStarted_ && openingProgress_ >= .097f) {
            musicStarted_=true;
            ui_.StartMusic();
        }
        if (!openingStarted_ && openingProgress_ < 1.0f)
        {
            openingStarted_ = true;
            preparationDeadline_ = GetTickCount64() + 90000;
            // WebView2 has its own rendering queue. On the Dev Kit, prepare
            // each panel only when opened, away from the first flight frames.
            ui_.PrepareLocalResources(!pacing_.Enabled() && MemoryAvailable(1536 * MiB));
            if (!pacing_.Enabled() && MemoryAvailable(640 * MiB))
                desktopGame_.Prepare(window_, GameCacheSize());
            QueryPerformanceCounter(reinterpret_cast<LARGE_INTEGER*>(&lastCounter_));
        }
    }

    int Application::GameCacheSize() const
    {
        // Match the live renderer's GPU budget as well as available host RAM.
        // Warming five models on a one-model device forces an eviction at entry.
        return !pacing_.Enabled() && qualityCeiling_ >= 2 && !graphics_.CpuRendering() && MemoryAvailable(1024 * MiB) ? 5 : 1;
    }

    void Application::OpenGames()
    {
        if (desktopGame_.Ready()) {
            if (!desktopGame_.Leave()) CloseGames(false);
            return;
        }
        if (gameStarted_) {
            CloseGames(true);
            return;
        }
        if (!MemoryAvailable(320 * MiB)) {
            ui_.ShowToast(L"Free more memory before opening Games", false);
            return;
        }
        if (!desktopGame_.Prepare(window_, GameCacheSize())) {
            ui_.ShowToast(L"Games requires the Microsoft Edge WebView2 Runtime", false);
            return;
        }
        gameStarted_ = GetTickCount64();
        preparationDeadline_ = gameStarted_ + 60000;
        ui_.SetGamesLoading(true);
        if (desktopGame_.Prepared()) EnterGames();
    }

    std::wstring Application::GameFrame(bool opening)
    {
        // One acknowledged camera sample at a time. Never queue large frames
        // behind a slow device or reconstruct the universe in the game layer.
        const auto [x,y,z,w] = camera_.Orientation();
        const auto& p = camera_.position;
        const auto& v = camera_.velocity;
        const auto& target = camera_.thrust;
        const int level = std::min(QualityLevel(settings_.quality), qualityCeiling_);
        panelHidden_ = settings_.hideInterface;
        panelFolded_ = ui_.GamesFolded();
        wchar_t packet[768]{};
        swprintf_s(packet,
            LR"({"type":"%ls","time":%.9g,"position":[%.15g,%.15g,%.15g],"orientation":[%.10g,%.10g,%.10g,%.10g],)"
            LR"("velocity":[%.8g,%.8g,%.8g],"thrust":[%.8g,%.8g,%.8g],"stationary":%ls,)"
            LR"("fov":%.8g,"lookGain":%.8g,"exposure":%.8g,"opacity":%.8g,"hidden":%ls,"portalSpeed":%.8g,)"
            LR"("particleLevel":%d,"ceiling":%d,"folded":%ls,"reduced":%ls)",
            opening ? L"enter" : L"sync", universeTime_, p.x,p.y,p.z,x,y,z,w,
            v.x,v.y,v.z,target.x,target.y,target.z,settings_.paused ? L"true" : L"false",
            settings_.fieldOfView,settings_.lookGain,settings_.exposure,settings_.overlayOpacity,
            panelHidden_ ? L"true" : L"false",settings_.portalSpeed,level,qualityCeiling_,
            panelFolded_ ? L"true" : L"false", ui_.ParticleMotionEnabled() ? L"false" : L"true");
        std::wstring frame(packet);
        if (auto light = graphics_.GameLight(opening); !light.empty()) frame += L",\"light\":\"" + light + L"\"";
        frame += L"}";
        return frame;
    }

    void Application::EnterGames()
    {
        if (!gameStarted_ || enteringGames_ || !desktopGame_.Prepared()) return;
        enteringGames_ = true;
        UpdateQualityCeiling();
        if (!desktopGame_.Begin(GameFrame(true))) CloseGames(false, L"Games could not receive the current view");
    }

    void Application::CloseGames(bool park, const wchar_t* notice)
    {
        // There is no flight or audio state to restore. The same renderer and
        // decoder have been running throughout. Keep just the idle game cache.
        if (!park || !MemoryAvailable(512 * MiB) || !desktopGame_.Park()) desktopGame_.Close();
        gameStarted_ = 0;
        enteringGames_ = false;
        ui_.SetGamesLoading(false);
        ui_.SetGamesOverlay(false,false);
        if (notice) ui_.ShowToast(notice, false);
    }

    void Application::ProcessActions(uint32_t actions)
    {
        if (actions & uiActionGames) OpenGames();
        if (actions & (uiActionRecordGuide | uiActionVideo | uiActionPreview | uiActionGeneratePreviews))
        {
            if (!MemoryAvailable(videoHeadroom))
                ui_.ShowToast(L"Free more memory before exporting 4K video", false);
            else if (actions & uiActionGeneratePreviews)
                ui_.BeginPreviews(settings_,camera_,universe_,universeTime_,graphics_.CpuRendering());
            else if (actions & uiActionRecordGuide)
                ui_.BeginGuideClip(settings_,camera_,universe_,universeTime_,graphics_.CpuRendering());
            else
                ui_.BeginMovie(settings_,camera_,universe_,universeTime_,(actions & uiActionPreview)!=0,graphics_.CpuRendering());
        }
        if(actions & (uiActionNewSky|uiActionSaveSky|uiActionLoadSky)) {
            struct Sky {DWORD particles,regions;float pairs,holes;};
            Sky sky{DWORD(universe_.ParticleSeed()),universe_.RegionSeed(),universe_.pairs,universe_.holes};
            const auto key=LR"(Software\PUvniverse)";
            if(actions & uiActionSaveSky) {
                bool ok=RegSetKeyValueW(HKEY_CURRENT_USER,key,L"Sky",REG_BINARY,&sky,sizeof(sky))==ERROR_SUCCESS;
                ui_.ShowToast(ok?L"Environment saved on this device":L"Could not save environment",ok);
            } else {
                if(actions & uiActionLoadSky) {
                    DWORD bytes=sizeof(sky);
                    if(RegGetValueW(HKEY_CURRENT_USER,key,L"Sky",RRF_RT_REG_BINARY,nullptr,&sky,&bytes)!=ERROR_SUCCESS ||
                       bytes!=sizeof(sky) || !(sky.pairs>=.05f && sky.pairs<=2 && sky.holes>=.05f && sky.holes<=2)) {
                        ui_.ShowToast(L"No saved environment on this device",false);return;
                    }
                    universe_.SetSeeds(sky.particles,sky.regions);
                    settings_.pairs=sky.pairs;settings_.holes=sky.holes;
                } else universe_=Universe();
                universe_.Configure(settings_,true);
                ResetView();
                ui_.ShowToast(actions & uiActionLoadSky?L"Environment loaded":L"New environment",true);
            }
        }
        if (actions & uiActionResetView) ResetView();
        if (actions & uiActionBinaryStar) PointToSystem(SystemKind::binaryStar);
        if (actions & uiActionBlackHole) PointToSystem(SystemKind::blackHole);
        if (actions & uiActionRenderStill) {
            if (pacing_.Enabled()) stillPending_ = true;
            else RequestStill();
        }
        if (actions & uiActionGitHub)
            ShellExecuteW(window_, L"open", L"https://github.com/o0space0o/PUvniverse", nullptr, nullptr, SW_SHOWNORMAL);
        if (actions & uiActionSupport)
            ShellExecuteW(window_, L"open", L"mailto:o0webspace0o@gmail.com", nullptr, nullptr, SW_SHOWNORMAL);
        if (actions & uiActionMinimize) ShowWindow(window_, SW_MINIMIZE);
        if (actions & uiActionMaximize)
        {
            if (fullscreen_)
            {
                SetFullscreen(false);
            }
            else
            {
                ShowWindow(window_, IsZoomed(window_) ? SW_RESTORE : SW_MAXIMIZE);
            }
        }
        if (actions & uiActionClose)
        {
            PostMessageW(window_, WM_CLOSE, 0, 0);
        }
    }

    void Application::RequestStill()
    {
        if (ui_.ExportActive()) return ui_.ShowToast(L"Finish the current export first", false);
        if (!MemoryAvailable(512 * MiB)) return ui_.ShowToast(L"Free more memory before capturing a 4K image", false);
        EndLookDrag();
        std::wstring savedPath;
        std::wstring error;
        const LoadingScope loading(window_);
        if (renderer_.RenderStill(graphics_, settings_, camera_, universe_, static_cast<float>(universeTime_),
            kStillWidth, kStillHeight, savedPath, error))
        {
            const size_t separator = savedPath.find_last_of(L"\\/");
            const std::wstring name = separator == std::wstring::npos ? savedPath : savedPath.substr(separator + 1);
            ui_.ShowToast(L"4K still saved · " + name, true);
        }
        else
        {
            ui_.ShowToast(L"4K still failed · " + error, false);
        }
    }

    void Application::PointToSystem(SystemKind kind)
    {
        const bool pair = kind == SystemKind::binaryStar;
        const auto target = universe_.FindTarget(camera_, static_cast<float>(universeTime_), kind);
        camera_.PointAt(target,kind);
        ui_.ShowToast(pair ? L"Pointing at a binary star" : L"Pointing at a black hole", true);
    }

    void Application::ResetView()
    {
        camera_.Reset();
        universeTime_ = settings_.cloudTime = 0.0;
        renderer_.ResetClouds();
        universe_.Reset(settings_.palette, camera_.position);
        ui_.ShowToast(L"View reset", true);
    }

    void Application::ToggleFullscreen()
    {
        SetFullscreen(!fullscreen_);
    }

    void Application::SetFullscreen(bool enable)
    {
        if (fullscreen_ == enable) return;
        EndLookDrag();
        if (enable)
        {
            savedPlacement_.length = sizeof(savedPlacement_);
            GetWindowPlacement(window_, &savedPlacement_);
            savedStyle_ = GetWindowLongPtrW(window_, GWL_STYLE);
            const HMONITOR monitor = MonitorFromWindow(window_, MONITOR_DEFAULTTONEAREST);
            MONITORINFO info{ sizeof(info) };
            if (!GetMonitorInfoW(monitor, &info)) return;

            fullscreen_ = true;
            const int squareCorners = DWMWCP_DONOTROUND;
            DwmSetWindowAttribute(window_, DWMWA_WINDOW_CORNER_PREFERENCE, &squareCorners, sizeof(squareCorners));
            SetWindowLongPtrW(window_, GWL_STYLE, (savedStyle_ & ~(WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_POPUP);
            SetWindowPos(window_, HWND_TOP, info.rcMonitor.left, info.rcMonitor.top,
                info.rcMonitor.right - info.rcMonitor.left, info.rcMonitor.bottom - info.rcMonitor.top,
                SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
        }
        else
        {
            fullscreen_ = false;
            const int roundedCorners = DWMWCP_ROUND;
            DwmSetWindowAttribute(window_, DWMWA_WINDOW_CORNER_PREFERENCE, &roundedCorners, sizeof(roundedCorners));
            SetWindowLongPtrW(window_, GWL_STYLE, savedStyle_);
            SetWindowPlacement(window_, &savedPlacement_);
            SetWindowPos(window_, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
        }
        UpdateCursor();
    }

    // -----------------------------------------------------------------------
    // Pointer and keyboard input
    // -----------------------------------------------------------------------
    void Application::OnMouseMove(LPARAM lParam)
    {
        const int pixelX = GET_X_LPARAM(lParam);
        const int pixelY = GET_Y_LPARAM(lParam);
        if (lookDragging_)
        {
            if (relativeLook_) return;
            const int deltaX = pixelX - lookLast_.x;
            const int deltaY = pixelY - lookLast_.y;
            lookLast_ = { pixelX, pixelY };
            if (deltaX != 0 || deltaY != 0)
            {
                camera_.Look(ToDipX(deltaX) * settings_.lookGain, ToDipY(deltaY) * settings_.lookGain);
                lookMoved_ = true;
            }
            return;
        }
        ui_.OnMouseMove(ToDipX(pixelX), ToDipY(pixelY), settings_);
        if (!trackingMouse_)
        {
            TRACKMOUSEEVENT track{ sizeof(track), TME_LEAVE, window_, 0 };
            if (TrackMouseEvent(&track)) trackingMouse_ = true;
        }
    }

    void Application::OnRawMouse(HRAWINPUT input)
    {
        RAWINPUT packet{};
        UINT size = sizeof(packet);
        if (GetRawInputData(input, RID_INPUT, &packet, &size, sizeof(packet.header)) != sizeof(packet) ||
            packet.header.dwType != RIM_TYPEMOUSE) return;

        const auto& mouse = packet.data.mouse;
        if (mouse.usFlags & MOUSE_MOVE_ABSOLUTE)
        {
            // An absolute mouse supplies positions through WM_MOUSEMOVE.
            if (relativeLook_ && GetCursorPos(&lookLast_)) ScreenToClient(window_, &lookLast_);
            ReleaseRelativeLook();
            if (PointerOverClient(window_)) UpdateCursor();
            return;
        }
        if (!mouse.lLastX && !mouse.lLastY) return;

        if (!relativeLook_)
        {
            // Pin only after the device proves it can send relative motion.
            // Leave the pointer at its current screen pixel through release.
            POINT anchor{};
            if (GetForegroundWindow() != window_ || GetCapture() != window_ || !GetCursorPos(&anchor)) return;
            const RECT pixel{ anchor.x, anchor.y, anchor.x + 1, anchor.y + 1 };
            if (!ClipCursor(&pixel))
            {
                ReleaseRelativeLook();
                return;
            }
            relativeLook_ = true;
            SetCursor(nullptr);
            // The first movement may have already arrived as WM_MOUSEMOVE.
            if (lookMoved_) return;
        }
        camera_.Look(ToDipX(mouse.lLastX) * settings_.lookGain, ToDipY(mouse.lLastY) * settings_.lookGain);
    }

    void Application::OnNonClientMouseMove(LPARAM lParam)
    {
        if (lookDragging_) return;
        POINT point{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
        ScreenToClient(window_, &point);
        ui_.OnMouseMove(ToDipX(point.x), ToDipY(point.y), settings_);
    }

    void Application::OnLeftButtonDown(LPARAM lParam)
    {
        if (lookDragging_) return;
        const float x = ToDipX(GET_X_LPARAM(lParam));
        const float y = ToDipY(GET_Y_LPARAM(lParam));
        if (ui_.OnMouseDown(x, y, settings_))
        {
            uiCaptured_ = true;
            SetCapture(window_);
            return;
        }
        if (ui_.IsOverChrome(x, y)) return;
        BeginLookDrag({ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) });
    }

    void Application::OnLeftButtonUp(LPARAM lParam)
    {
        if (lookDragging_)
        {
            EndLookDrag();
            return;
        }
        ui_.OnMouseUp(ToDipX(GET_X_LPARAM(lParam)), ToDipY(GET_Y_LPARAM(lParam)), settings_);
        if (uiCaptured_)
        {
            uiCaptured_ = false;
            if (GetCapture() == window_) ReleaseCapture();
        }
        UpdateCursor();
    }

    void Application::BeginLookDrag(POINT origin)
    {
        INPUT_MESSAGE_SOURCE source{};
        GetCurrentInputMessageSource(&source);
        SetCapture(window_);
        if (GetCapture() != window_) return;
        lookDragging_ = true;
        lookMoved_ = false;
        lookLast_ = origin;
        ui_.OnMouseLeave();
        if (source.deviceType == IMDT_MOUSE)
        {
            const RAWINPUTDEVICE mouse{ HID_USAGE_PAGE_GENERIC, HID_USAGE_GENERIC_MOUSE, 0, window_ };
            rawMouseRegistered_ = RegisterRawInputDevices(&mouse, 1, sizeof(mouse)) != FALSE;
        }
        UpdateCursor();
    }

    void Application::ReleaseRelativeLook()
    {
        if (relativeLook_) ClipCursor(nullptr);
        relativeLook_ = false;
        if (rawMouseRegistered_)
        {
            const RAWINPUTDEVICE mouse{ HID_USAGE_PAGE_GENERIC, HID_USAGE_GENERIC_MOUSE, RIDEV_REMOVE, nullptr };
            RegisterRawInputDevices(&mouse, 1, sizeof(mouse));
            rawMouseRegistered_ = false;
        }
    }

    void Application::EndLookDrag()
    {
        if (!lookDragging_) return;
        lookDragging_ = false;
        ReleaseRelativeLook();
        if (GetCapture() == window_) ReleaseCapture();
        if (PointerOverClient(window_)) UpdateCursor();
    }

    void Application::OnMouseWheel(WPARAM wParam, LPARAM lParam)
    {
        if (lookDragging_) return;
        POINT point{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
        ScreenToClient(window_, &point);
        ui_.OnMouseWheel(ToDipX(point.x), ToDipY(point.y), GET_WHEEL_DELTA_WPARAM(wParam), settings_);
    }

    void Application::OnKeyDown(WPARAM key)
    {
        switch (key)
        {
        case VK_TAB:
            settings_.hideInterface = !settings_.hideInterface;
            if (settings_.hideInterface)
            {
                ui_.ShowToast(Interface::kHiddenHint, true);
            }
            break;
        case 'F':
            settings_.autoFlight = !settings_.autoFlight;
            break;
        case 'P':
            settings_.paused = !settings_.paused;
            break;
        case 'R':
            ResetView();
            break;
        case VK_F11:
            ToggleFullscreen();
            break;
        case VK_F12:
            ProcessActions(uiActionRenderStill);
            break;
        case VK_ESCAPE:
            if (lookDragging_)
            {
                EndLookDrag();
            }
            else if (fullscreen_)
            {
                SetFullscreen(false);
            }
            else if (settings_.hideInterface)
            {
                settings_.hideInterface = false;
            }
            break;
        default:
            break;
        }
    }

    void Application::UpdateLoading(bool waiting, ULONGLONG tick)
    {
        // Avoid flashing for cache hits and short operations. Startup and
        // synchronous work show the system cursor immediately.
        if (!waiting) waitingSince_ = 0;
        else if (!waitingSince_) waitingSince_ = tick;
        const bool show = waiting && (loadingCursor_ || tick - waitingSince_ >= 150);
        if (loadingCursor_ == show) return;
        loadingCursor_ = show;
        // A stationary pointer receives no new WM_SETCURSOR on completion.
        if (!inSizeMove_ && PointerOverClient(window_)) UpdateCursor();
    }

    void Application::UpdateCursor()
    {
        if (lookDragging_)
        {
            SetCursor(relativeLook_ ? nullptr : ArrowCursor());
            return;
        }
        if (desktopGame_.Ready() && desktopGame_.Mouse(WM_SETCURSOR, 0, HTCLIENT)) return;
        SetCursor(loadingCursor_ && !ui_.Picking() && !uiCaptured_ ? LoadingCursor() :
            ui_.WantsHandCursor() ? HandCursor() : ArrowCursor());
    }

    void Application::OnResize(uint32_t width, uint32_t height)
    {
        if (!systemsReady_ || width == 0 || height == 0) return;
        ApplyDpi(LayoutScale(static_cast<float>(GetDpiForWindow(window_)) / 96.0f, width, height));
        if (width == graphics_.Width() && height == graphics_.Height()) return;
        openingFrameCached_ = false;
        if (!CheckMemory(SurfaceMemory(width, height), true)) return;
        renderer_.ReleaseWindowTargets(graphics_);
        ui_.ReleaseTarget();
        if (!graphics_.Resize(width, height))
        {
            StopRendering(L"Could not resize the rendering surface.");
            return;
        }
        nextQualityCheck_ = 0;
        nextMemoryCheck_ = 0;
        desktopGame_.Resize();
        if (!pacing_.Enabled() && inSizeMove_ && !IsIconic(window_))
        {
            uiDelta_ = 0.016f;
            RenderOnce();
        }
    }

    // -----------------------------------------------------------------------
    // Window procedure
    // -----------------------------------------------------------------------
    LRESULT CALLBACK Application::WindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam)
    {
        if (message == WM_NCCREATE)
        {
            const auto* create = reinterpret_cast<const CREATESTRUCTW*>(lParam);
            auto* application = static_cast<Application*>(create->lpCreateParams);
            application->window_ = window;
            SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(application));
            return TRUE;
        }

        auto* application = reinterpret_cast<Application*>(GetWindowLongPtrW(window, GWLP_USERDATA));
        if (!application) return DefWindowProcW(window, message, wParam, lParam);
        return application->HandleMessage(message, wParam, lParam);
    }

    LRESULT Application::HandleMessage(UINT message, WPARAM wParam, LPARAM lParam)
    {
        if (message == WM_INPUT)
        {
            if (rawMouseRegistered_ && GET_RAWINPUT_CODE_WPARAM(wParam) == RIM_INPUT)
                OnRawMouse(reinterpret_cast<HRAWINPUT>(lParam));
            return DefWindowProcW(window_, message, wParam, lParam);
        }
        if (message==WM_MOVE || message==WM_MOVING) {
            ui_.ParentMoved();
            desktopGame_.ParentMoved();
        }
        if (gameStarted_ && !desktopGame_.Ready()) {
            if (message == WM_KEYDOWN && wParam == VK_ESCAPE) {
                CloseGames(true);
                return 0;
            }
            // A new interaction takes precedence over a delayed game launch.
            if (message == WM_LBUTTONDOWN || message == WM_CONTEXTMENU || message == WM_MOUSEWHEEL) {
                const bool cancel = message == WM_LBUTTONDOWN &&
                    ui_.IsGamesButtonAt(ToDipX(GET_X_LPARAM(lParam)), ToDipY(GET_Y_LPARAM(lParam)));
                CloseGames(true);
                if (cancel) return 0;
            }
        }
        if (lookDragging_ && (ui_.Picking() || (message == WM_KEYDOWN && wParam == VK_ESCAPE))) {
            EndLookDrag();
            if (message == WM_KEYDOWN && wParam == VK_ESCAPE) return 0;
        }
        if (ui_.Picking() && ui_.PickerInput(message,wParam,lParam)) return 0;
        if (openingProgress_ < 1.0f && ((message >= WM_MOUSEFIRST && message <= WM_MOUSELAST) ||
            message == WM_KEYDOWN || message == WM_CHAR || message == WM_CONTEXTMENU)) return 0;
        if (message==WM_KEYDOWN && wParam==VK_F11 && lParam==0x5055) { ToggleFullscreen(); return 0; }
        if (message==WM_KEYDOWN && (lParam & 0x40000000) && wParam=='M') return 0;
        if (desktopGame_.Ready()) {
            if (message == WM_CONTEXTMENU && desktopGame_.Playing()) return 0;
            if (message == WM_KEYDOWN && !lookDragging_ && !desktopGame_.Typing() &&
                (((wParam == VK_LEFT || wParam == VK_RIGHT) && (!ui_.Typing() || desktopGame_.Playing())) ||
                 (wParam == VK_ESCAPE && (desktopGame_.Playing() || desktopGame_.MenuOpacity() < 1.f)))) {
                desktopGame_.Sync(wParam == VK_LEFT ? LR"({"type":"key","key":"arrowleft"})" :
                    wParam == VK_RIGHT ? LR"({"type":"key","key":"arrowright"})" : LR"({"type":"key","key":"escape"})");
                return 0;
            }
            if (!uiCaptured_ && !lookDragging_ && desktopGame_.Mouse(message,wParam,lParam)) {
                // Both layers share one HWND. Crossing into Games does not
                // send WM_MOUSELEAVE to the native title bar or controls.
                if (message == WM_MOUSEMOVE || message == WM_LBUTTONDOWN) ui_.OnMouseLeave();
                return message == WM_SETCURSOR ? TRUE : 0;
            }
        }
        if (ui_.HandleText(message,wParam,settings_,(lParam & 0x40000000) != 0)) return 0;
        if (!lookDragging_ && !uiCaptured_ && (message == WM_MOUSEMOVE || message == WM_LBUTTONDOWN ||
            message == WM_LBUTTONUP || message == WM_MOUSEWHEEL))
        {
            if (ui_.PanelMouse(message, wParam, lParam)) return 0;
            if (message == WM_LBUTTONDOWN) SetFocus(window_);
        }
        switch (message)
        {
        case DesktopGame::Notify:
            if (!desktopGame_.Current(lParam)) return 0;
            switch (wParam) {
            case DesktopGame::prepared:
                if (!pacing_.Enabled()) EnterGames();
                break;
            case DesktopGame::ready:
                enteringGames_ = false;
                gameStarted_ = 0;
                ui_.SetGamesLoading(false);
                ui_.SetGamesOverlay(true,false);
                break;
            case DesktopGame::playState:
                ui_.SetGamesOverlay(true,desktopGame_.Playing());
                break;
            case DesktopGame::returnToFlight: CloseGames(true); break;
            case DesktopGame::failed:
                if (gameStarted_ || desktopGame_.Ready()) CloseGames(false, L"Graphics interrupted · Open Games to retry");
                else desktopGame_.Close();
                break;
            case DesktopGame::github: ProcessActions(uiActionGitHub); break;
            case DesktopGame::support: ProcessActions(uiActionSupport); break;
            case DesktopGame::maximize: ProcessActions(uiActionMaximize); break;
            case DesktopGame::fullscreen: ToggleFullscreen(); break;
            case DesktopGame::minimize: ShowWindow(window_, SW_MINIMIZE); break;
            case DesktopGame::closeWindow: PostMessageW(window_, WM_CLOSE, 0, 0); break;
            }
            return 0;

        case WM_NCCALCSIZE:
            return 0;

        case WM_GETMINMAXINFO:
        {
            auto* info = reinterpret_cast<MINMAXINFO*>(lParam);
            const HMONITOR monitor = MonitorFromWindow(window_, MONITOR_DEFAULTTONEAREST);
            MONITORINFO monitorInfo{ sizeof(monitorInfo) };
            if (GetMonitorInfoW(monitor, &monitorInfo))
            {
                info->ptMaxPosition.x = monitorInfo.rcWork.left - monitorInfo.rcMonitor.left;
                info->ptMaxPosition.y = monitorInfo.rcWork.top - monitorInfo.rcMonitor.top;
                info->ptMaxSize.x = monitorInfo.rcWork.right - monitorInfo.rcWork.left;
                info->ptMaxSize.y = monitorInfo.rcWork.bottom - monitorInfo.rcWork.top;
            }
            const float scale = LayoutScale(dpiScale_, info->ptMaxSize.x, info->ptMaxSize.y);
            info->ptMinTrackSize.x = static_cast<LONG>(std::lround(kMinWidth * scale));
            info->ptMinTrackSize.y = static_cast<LONG>(std::lround(kMinHeight * scale));
            return 0;
        }

        case WM_NCHITTEST:
        {
            if (ui_.Viewing() || ui_.Picking() || desktopGame_.Playing()) return HTCLIENT;
            POINT point{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
            ScreenToClient(window_, &point);
            RECT client{};
            GetClientRect(window_, &client);

            if (!fullscreen_ && !IsZoomed(window_))
            {
                const int border = std::max(4, static_cast<int>(std::lround(7.0f * dpiScale_)));
                const bool left = point.x >= 0 && point.x < border;
                const bool right = point.x < client.right && point.x >= client.right - border;
                const bool top = point.y >= 0 && point.y < border;
                const bool bottom = point.y < client.bottom && point.y >= client.bottom - border;
                if (top && left) return HTTOPLEFT;
                if (top && right) return HTTOPRIGHT;
                if (bottom && left) return HTBOTTOMLEFT;
                if (bottom && right) return HTBOTTOMRIGHT;
                if (left) return HTLEFT;
                if (right) return HTRIGHT;
                if (top) return HTTOP;
                if (bottom) return HTBOTTOM;
            }

            const float x = ToDipX(point.x);
            const float y = ToDipY(point.y);
            if (openingProgress_ >= 1.0f && ui_.IsTitleBarButtonAt(x, y)) return HTCLIENT;
            if (!fullscreen_ && ui_.TitleBarVisible() && point.y >= 0 && y < kTitleBarHeight) return HTCAPTION;
            return HTCLIENT;
        }

        case WM_SETCURSOR:
            if (LOWORD(lParam) == HTCLIENT)
            {
                UpdateCursor();
                return TRUE;
            }
            break;

        case WM_ENTERSIZEMOVE:
            EndLookDrag();
            inSizeMove_ = true;
            return 0;

        case WM_EXITSIZEMOVE:
            inSizeMove_ = false;
            uiDelta_ = 0.016f;
            return 0;

        case WM_SIZE:
            if (wParam != SIZE_MINIMIZED)
            {
                if (pacing_.Enabled()) resizePending_ = true;
                else OnResize(static_cast<uint32_t>(LOWORD(lParam)), static_cast<uint32_t>(HIWORD(lParam)));
            }
            return 0;

        case WM_DPICHANGED:
        {
            EndLookDrag();
            ApplyDpi(static_cast<float>(HIWORD(wParam)) / 96.0f);
            const auto* suggested = reinterpret_cast<const RECT*>(lParam);
            SetWindowPos(window_, nullptr, suggested->left, suggested->top,
                suggested->right - suggested->left, suggested->bottom - suggested->top,
                SWP_NOZORDER | SWP_NOACTIVATE);
            return 0;
        }

        case WM_MOUSEMOVE:
            OnMouseMove(lParam);
            return 0;

        case WM_MOUSELEAVE:
            trackingMouse_ = false;
            if (!lookDragging_) ui_.OnMouseLeave();
            return 0;

        case WM_NCMOUSEMOVE:
            OnNonClientMouseMove(lParam);
            break;

        case WM_NCMOUSELEAVE:
            if (!lookDragging_) ui_.OnMouseLeave();
            break;

        case WM_LBUTTONDOWN:
            OnLeftButtonDown(lParam);
            return 0;

        case WM_CONTEXTMENU:
            if (!uiCaptured_ && !lookDragging_) {
                POINT p{GET_X_LPARAM(lParam),GET_Y_LPARAM(lParam)};
                const bool keyboard=p.x==-1 && p.y==-1;
                if (!keyboard) ScreenToClient(window_, &p);
                ui_.OpenQuick(ToDipX(p.x),ToDipY(p.y),settings_,keyboard);
            }
            return 0;

        case WM_LBUTTONUP:
            OnLeftButtonUp(lParam);
            return 0;

        case WM_MOUSEWHEEL:
            OnMouseWheel(wParam, lParam);
            return 0;

        case WM_CAPTURECHANGED:
            if (reinterpret_cast<HWND>(lParam) != window_)
            {
                EndLookDrag();
                if (uiCaptured_) ui_.CancelCapture();
                uiCaptured_ = false;
            }
            return 0;

        case WM_KEYDOWN:
            if ((lParam & 0x40000000) == 0)
            {
                OnKeyDown(wParam);
            }
            return 0;

        case WM_CANCELMODE:
        case WM_KILLFOCUS:
            if (lookDragging_) EndLookDrag();
            if (uiCaptured_) { ui_.CancelCapture(); uiCaptured_=false; ReleaseCapture(); }
            return 0;
        case WM_ACTIVATEAPP:
            if (!wParam) EndLookDrag();
            break;

        case WM_SYSCOMMAND:
            if ((wParam & 0xFFF0) == SC_KEYMENU) return 0;
            break;

        case WM_ERASEBKGND:
            return 1;

        case WM_PAINT:
        {
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(window_, &paint);
            if (!systemsReady_) FillRect(dc, &paint.rcPaint, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
            EndPaint(window_, &paint);
            return 0;
        }

        case WM_CLOSE:
            EndLookDrag();
            desktopGame_.Close();
            DestroyWindow(window_);
            return 0;

        case WM_DESTROY:
            EndLookDrag();
            running_ = false;
            window_ = nullptr;
            PostQuitMessage(0);
            return 0;

        default:
            break;
        }
        return DefWindowProcW(window_, message, wParam, lParam);
    }
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int showCommand)
{
    int count = 0;
    PWSTR* arguments = CommandLineToArgvW(GetCommandLineW(), &count);
    bool cpuRendering = false;
    for (int i = 1; arguments && i < count; ++i)
    {
        if (_wcsicmp(arguments[i], L"--cpu") == 0) cpuRendering = true;
    }
    LocalFree(arguments);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    const int result = star::Application().Run(instance, showCommand, cpuRendering);
    CoUninitialize();
    return result;
}
