#include "Desktop game.h"
#include "Resources.h"

#include <WebView2.h>
#include <dcomp.h>
#include <windowsx.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <winrt/Windows.Data.Json.h>
#include <wrl.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <string_view>
#include <utility>

#pragma comment(lib, "dcomp.lib")

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr std::wstring_view origin = L"https://games.puvniverse.invalid/";
        // Both composition layers on the flight HWND can already belong to
        // Chillzone. This child holds only the Games visual. It has no backing
        // bitmap or input surface, so native flight remains visible and active.
        LRESULT CALLBACK OverlayProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam)
        {
            if (message == WM_NCHITTEST) return HTTRANSPARENT;
            if (message == WM_ERASEBKGND) return TRUE;
            return DefWindowProcW(hwnd, message, wParam, lParam);
        }

        HWND CreateOverlay(HWND parent)
        {
            WNDCLASSW type{};
            type.lpfnWndProc = OverlayProc;
            type.hInstance = GetModuleHandleW(nullptr);
            type.lpszClassName = L"PUvniverse games overlay";
            if (!RegisterClassW(&type) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return nullptr;
            return CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_NOPARENTNOTIFY,
                type.lpszClassName, nullptr, WS_CHILD, 0, 0, 0, 0, parent, nullptr, type.hInstance, nullptr);
        }

        struct Bytes { const BYTE* data = nullptr; UINT length = 0; };
        struct Asset { Bytes bytes; const wchar_t* type = nullptr; };

        Bytes ReadResource(int id)
        {
            const HRSRC resource = FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA);
            if (!resource) return {};
            return {static_cast<const BYTE*>(LockResource(LoadResource(nullptr, resource))), SizeofResource(nullptr, resource)};
        }

        template<typename T>
        T Number(const BYTE* data)
        {
            T value{};
            std::memcpy(&value, data, sizeof(value));
            return value;
        }

        Asset FindAsset(std::wstring_view path)
        {
            if (path.empty()) path = L"index.html";
            static constexpr const wchar_t* types[] = {
                nullptr, L"text/html; charset=utf-8", L"text/javascript; charset=utf-8", L"text/css; charset=utf-8",
                L"image/svg+xml", L"font/woff2", L"image/x-icon", L"font/ttf", L"image/png", L"text/plain; charset=utf-8"
            };
            const auto archive = ReadResource(IDR_GAMES_BUNDLE);
            if (!archive.data || archive.length < 8 || std::memcmp(archive.data, "PUVG", 4) != 0) return {};
            const auto count = Number<uint32_t>(archive.data + 4);
            size_t at = 8;
            for (uint32_t i = 0; i < count && archive.length - at >= 8; ++i)
            {
                const auto nameLength = Number<uint16_t>(archive.data + at);
                const auto type = Number<uint16_t>(archive.data + at + 2);
                const auto length = Number<uint32_t>(archive.data + at + 4);
                at += 8;
                if (size_t(nameLength) + length > archive.length - at) break;
                if (type > 0 && type < std::size(types) && path.size() == nameLength &&
                    std::equal(path.begin(), path.end(), archive.data + at))
                    return {{archive.data + at + nameLength, length}, types[type]};
                at += nameLength + length;
            }
            return {};
        }

        HRESULT Serve(ICoreWebView2Environment* environment, ICoreWebView2WebResourceRequestedEventArgs* args)
        {
            ComPtr<ICoreWebView2WebResourceRequest> request;
            LPWSTR address = nullptr;
            if (FAILED(args->get_Request(&request)) || FAILED(request->get_Uri(&address))) return E_FAIL;
            const std::wstring url(address);
            CoTaskMemFree(address);
            Asset asset{};
            if (url.starts_with(origin)) {
                const auto path = std::wstring_view(url).substr(origin.size());
                asset = FindAsset(path.substr(0, path.find_first_of(L"?#")));
            }
            ComPtr<IStream> stream;
            if (asset.bytes.data && asset.bytes.length)
                stream.Attach(SHCreateMemStream(asset.bytes.data, asset.bytes.length));
            std::wstring headers = L"Cache-Control: no-store\r\nX-Content-Type-Options: nosniff";
            if (stream) {
                headers += L"\r\nContent-Type: ";
                headers += asset.type;
                if (std::wstring_view(asset.type).starts_with(L"text/html"))
                    headers += L"\r\nContent-Security-Policy: default-src 'self'; connect-src 'self'; "
                        L"img-src 'self' blob: data:; media-src 'none'; style-src 'self' 'unsafe-inline'; "
                        L"object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
            }
            ComPtr<ICoreWebView2WebResourceResponse> response;
            const auto hr = environment->CreateWebResourceResponse(stream.Get(), stream ? 200 : 404,
                stream ? L"OK" : L"Not found", headers.c_str(), &response);
            return FAILED(hr) ? hr : args->put_Response(response.Get());
        }
    }

    struct DesktopGame::State : std::enable_shared_from_this<State>
    {
        HWND window = nullptr;
        LPARAM session = 0;
        int models = 1;
        bool entering = false;
        bool parkOnReady = false;
        bool panelBusy = false;
        bool prepared = false;
        bool ready = false;
        int ceiling = -1;
        HWND overlay = nullptr;
        bool playing = false, paused = false, typing = false, pending = false;
        bool hovered = false;
        std::wstring queuedKey;
        UINT pressed = 0;
        double left = 0, top = 0, right = 0, bottom = 0;
        float yaw = 0, pitch = 0, bank = 0;
        float menuOpacity = 1.f;
        ComPtr<IDCompositionDesktopDevice> device;
        ComPtr<IDCompositionTarget> target;
        ComPtr<IDCompositionVisual2> visual;
        ComPtr<ICoreWebView2Environment3> environment;
        ComPtr<ICoreWebView2CompositionController> composition;
        ComPtr<ICoreWebView2Controller> controller;
        ComPtr<ICoreWebView2> view;

        void Post(Event event) const
        {
            if (IsWindow(window)) PostMessageW(window, DesktopGame::Notify, event, session);
        }

        void Size()
        {
            if (!controller) return;
            RECT bounds{};
            GetClientRect(window, &bounds);
            if (overlay) SetWindowPos(overlay, nullptr, 0, 0, bounds.right, bounds.bottom, SWP_NOZORDER | SWP_NOACTIVATE);
            controller->put_Bounds(bounds);
            controller->NotifyParentWindowPositionChanged();
        }

        bool HidePanel()
        {
            if (FAILED(view->PostWebMessageAsJson(LR"({"type":"park"})")) ||
                FAILED(controller->put_IsVisible(FALSE))) return false;
            ShowWindow(overlay, SW_HIDE);
            ready = entering = parkOnReady = playing = paused = typing = pending = panelBusy = false;
            left = top = right = bottom = 0;
            yaw = pitch = bank = 0;
            menuOpacity = 1.f;
            queuedKey.clear();
            ceiling = -1;
            return true;
        }

        bool Hit(POINT p) const
        {
            RECT bounds{};
            if (!GetClientRect(window, &bounds) || !PtInRect(&bounds, p)) return false;
            return playing || (p.x >= left * bounds.right && p.x < right * bounds.right &&
                               p.y >= top * bounds.bottom && p.y < bottom * bounds.bottom);
        }

        bool Cursor() const
        {
            HCURSOR cursor = nullptr;
            if (FAILED(composition->get_Cursor(&cursor))) return false;
            SetCursor(cursor); // A null cursor leaves only the game's particle sight.
            return true;
        }

        void Leave()
        {
            if (std::exchange(hovered, false))
                composition->SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE,
                    COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, {});
        }

        void CancelDrag()
        {
            const UINT buttons = std::exchange(pressed, 0u);
            // Capture loss can swallow button-up. Release outside the page
            // so the next visit cannot resume an unfinished panel drag.
            if (buttons) {
                for (auto [button, message] : {
                    std::pair{MK_LBUTTON, WM_LBUTTONUP}, std::pair{MK_MBUTTON, WM_MBUTTONUP},
                    std::pair{MK_RBUTTON, WM_RBUTTONUP}, std::pair{MK_XBUTTON1, WM_XBUTTONUP},
                    std::pair{MK_XBUTTON2, WM_XBUTTONUP}})
                    if (buttons & button) composition->SendMouseInput(static_cast<COREWEBVIEW2_MOUSE_EVENT_KIND>(message),
                        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, button == MK_XBUTTON1 ? 1 : button == MK_XBUTTON2 ? 2 : 0,
                        {-1,-1});
                if (GetCapture() == window) ReleaseCapture();
            }
            Leave();
        }

        bool Mouse(UINT message, WPARAM wParam, LPARAM lParam)
        {
            if (message == WM_CANCELMODE || (message == WM_CAPTURECHANGED && pressed && GetCapture() != window)) {
                CancelDrag();
                return false;
            }
            if (message == WM_MOUSELEAVE) {
                if (!pressed) Leave();
                return false;
            }
            if (message == WM_SETCURSOR) {
                POINT point{};
                return LOWORD(lParam) == HTCLIENT && (pressed || (GetCursorPos(&point) &&
                    ScreenToClient(window, &point) && Hit(point))) && Cursor();
            }
            if (message < WM_MOUSEMOVE || message > WM_MOUSEHWHEEL) return false;
            if (pressed && GetCapture() != window) CancelDrag();
            POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
            const bool wheel = message == WM_MOUSEWHEEL || message == WM_MOUSEHWHEEL;
            if (wheel && !ScreenToClient(window, &point)) return false;
            const bool inside = Hit(point);
            if (!inside && !pressed) {
                Leave();
                return false;
            }
            // WebView2 uses Win32 mouse event numbers and MK_* flags. Wheel
            // deltas are signed, while X buttons are numbered in the high word.
            const bool extra = message >= WM_XBUTTONDOWN && message <= WM_XBUTTONDBLCLK;
            const UINT data = wheel ? static_cast<UINT>(GET_WHEEL_DELTA_WPARAM(wParam)) :
                extra ? GET_XBUTTON_WPARAM(wParam) : 0;
            const UINT button = extra ? (data == XBUTTON1 ? MK_XBUTTON1 : MK_XBUTTON2) :
                message >= WM_MBUTTONDOWN && message <= WM_MBUTTONDBLCLK ? MK_MBUTTON :
                message >= WM_RBUTTONDOWN && message <= WM_RBUTTONDBLCLK ? MK_RBUTTON :
                message >= WM_LBUTTONDOWN && message <= WM_LBUTTONDBLCLK ? MK_LBUTTON : 0;
            const bool up = message == WM_LBUTTONUP || message == WM_MBUTTONUP ||
                            message == WM_RBUTTONUP || message == WM_XBUTTONUP;
            if (up && !(pressed & button)) return false;
            if (button && !up) {
                if (!pressed) {
                    controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                    SetCapture(window);
                }
                pressed |= button;
            }
            if (!hovered) {
                TRACKMOUSEEVENT tracking{sizeof(TRACKMOUSEEVENT), TME_LEAVE, window, 0};
                TrackMouseEvent(&tracking);
                hovered = true;
            }
            composition->SendMouseInput(static_cast<COREWEBVIEW2_MOUSE_EVENT_KIND>(message),
                static_cast<COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS>(LOWORD(wParam)), data, point);
            if (up) {
                pressed &= ~button;
                if (!pressed && GetCapture() == window) ReleaseCapture();
                if (!inside && !pressed) Leave();
            }
            if (hovered) Cursor();
            return true;
        }

        void Sync(const std::wstring& json)
        {
            // Keep at most one frame in transit. Poses are sampled again on
            // demand. A shortcut arriving mid-frame gets the next slot.
            if (pending) {
                if (json.find(L"\"key\"") != std::wstring::npos) queuedKey = json;
                return;
            }
            pending = true;
            if (FAILED(view->PostWebMessageAsJson(json.c_str()))) {
                pending = false;
                Post(failed);
            }
        }

        HRESULT Start()
        {
            PWSTR local = nullptr;
            if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) return E_FAIL;
            const auto folder = std::filesystem::path(local) / L"PUvniverse" / L"Games";
            CoTaskMemFree(local);
            auto completed = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
                [weak = weak_from_this()](HRESULT hr, ICoreWebView2Environment* runtime) -> HRESULT {
                    auto state = weak.lock();
                    if (!state) return S_OK;
                    if (FAILED(hr) || !runtime || FAILED(runtime->QueryInterface(IID_PPV_ARGS(&state->environment)))) {
                        state->Post(failed);
                        return S_OK;
                    }
                    auto created = Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(
                        [weak](HRESULT code, ICoreWebView2CompositionController* host) -> HRESULT {
                            if (auto owner = weak.lock()) {
                                if (FAILED(code) || !host || FAILED(owner->Configure(host))) owner->Post(failed);
                            } else if (host) {
                                ComPtr<ICoreWebView2Controller> controller;
                                if (SUCCEEDED(host->QueryInterface(IID_PPV_ARGS(&controller)))) controller->Close();
                            }
                            return S_OK;
                        });
                    if (FAILED(state->environment->CreateCoreWebView2CompositionController(state->window, created.Get())))
                        state->Post(failed);
                    return S_OK;
                });
            return CreateCoreWebView2EnvironmentWithOptions(nullptr, folder.c_str(), nullptr, completed.Get());
        }

        HRESULT Configure(ICoreWebView2CompositionController* host)
        {
            composition = host;
            ComPtr<ICoreWebView2Controller2> background;
            // Only ShowWindow reveals the child. Keep WebView2 active behind
            // it so startup shader and fence polls run at foreground cadence.
            if (FAILED(composition.As(&controller)) || FAILED(controller->get_CoreWebView2(&view)) ||
                FAILED(controller->put_IsVisible(TRUE)) || FAILED(controller.As(&background)) ||
                FAILED(background->put_DefaultBackgroundColor({0,0,0,0}))) return E_FAIL;
            overlay = CreateOverlay(window);
            if (!overlay || FAILED(DCompositionCreateDevice2(nullptr, IID_PPV_ARGS(&device))) ||
                FAILED(device->CreateTargetForHwnd(overlay, TRUE, &target)) ||
                FAILED(device->CreateVisual(&visual)) || FAILED(target->SetRoot(visual.Get())) ||
                FAILED(composition->put_RootVisualTarget(visual.Get())) || FAILED(device->Commit())) return E_FAIL;
            Size();
            ComPtr<ICoreWebView2Settings> settings;
            if (FAILED(view->get_Settings(&settings))) return E_FAIL;
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_AreDevToolsEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            ComPtr<ICoreWebView2Settings3> shortcuts;
            if (SUCCEEDED(settings.As(&shortcuts))) shortcuts->put_AreBrowserAcceleratorKeysEnabled(FALSE);
            EventRegistrationToken token{};
            auto cursor = Callback<ICoreWebView2CursorChangedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2CompositionController*, IUnknown*) -> HRESULT {
                    if (auto state = weak.lock(); state && state->ready && (state->hovered || state->pressed))
                        state->Cursor();
                    return S_OK;
                });
            auto assets = Callback<ICoreWebView2WebResourceRequestedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                    auto state = weak.lock();
                    return state ? Serve(state->environment.Get(), args) : E_ABORT;
                });
            auto navigate = Callback<ICoreWebView2NavigationStartingEventHandler>(
                [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                    LPWSTR raw = nullptr;
                    if (FAILED(args->get_Uri(&raw))) return args->put_Cancel(TRUE);
                    const bool allow = raw && std::wstring_view(raw) == origin;
                    CoTaskMemFree(raw);
                    return args->put_Cancel(!allow);
                });
            auto popup = Callback<ICoreWebView2NewWindowRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                    return args->put_Handled(TRUE);
                });
            auto permission = Callback<ICoreWebView2PermissionRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                    return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
                });
            auto process = Callback<ICoreWebView2ProcessFailedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                    COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                    if (SUCCEEDED(args->get_ProcessFailedKind(&kind)) &&
                        (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
                         kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED))
                        if (auto owner = weak.lock()) owner->Post(failed);
                    return S_OK;
                });
            auto message = Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                    if (auto state = weak.lock()) state->Receive(args);
                    return S_OK;
                });
            if (FAILED(composition->add_CursorChanged(cursor.Get(), &token)) ||
                FAILED(view->AddWebResourceRequestedFilter(L"https://games.puvniverse.invalid/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)) ||
                FAILED(view->add_WebResourceRequested(assets.Get(), &token)) ||
                FAILED(view->add_NavigationStarting(navigate.Get(), &token)) ||
                FAILED(view->add_NewWindowRequested(popup.Get(), &token)) ||
                FAILED(view->add_PermissionRequested(permission.Get(), &token)) ||
                FAILED(view->add_ProcessFailed(process.Get(), &token)) ||
                FAILED(view->add_WebMessageReceived(message.Get(), &token))) return E_FAIL;

            MEMORYSTATUSEX memory{sizeof(MEMORYSTATUSEX)};
            const auto gib = GlobalMemoryStatusEx(&memory) ? memory.ullTotalPhys >> 30 : 0;
            const auto script = L"window.puvDesktop = {models:" + std::to_wstring(models)
                + L",memory:" + std::to_wstring(gib) + L"};";
            auto configured = Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
                [weak = weak_from_this()](HRESULT hr, LPCWSTR) -> HRESULT {
                    if (auto state = weak.lock())
                    {
                        if (FAILED(hr) || FAILED(state->view->Navigate(origin.data()))) state->Post(failed);
                    }
                    return S_OK;
                });
            return view->AddScriptToExecuteOnDocumentCreated(script.c_str(), configured.Get());
        }

        void Receive(ICoreWebView2WebMessageReceivedEventArgs* args)
        {
            LPWSTR source = nullptr;
            if (FAILED(args->get_Source(&source))) return;
            const bool valid = source && std::wstring_view(source) == origin;
            CoTaskMemFree(source);
            if (!valid) return;
            LPWSTR message = nullptr;
            if (FAILED(args->TryGetWebMessageAsString(&message)) &&
                FAILED(args->get_WebMessageAsJson(&message))) return;
            if (!message) return;
            std::wstring json(message);
            CoTaskMemFree(message);
            if (json.size() > 32768) return;
            using namespace winrt::Windows::Data::Json;
            try {
                const auto data = JsonObject::Parse(json);
                const auto type = data.GetNamedString(L"type", L"");
                if (type == L"prepared" && !prepared) {
                    // The preload fence has completed. Park the warm model
                    // and let the native flight have the frame budget back.
                    if (FAILED(controller->put_IsVisible(FALSE))) { Post(failed); return; }
                    prepared = true;
                    Post(DesktopGame::prepared);
                } else if (type == L"panel" && entering) {
                    left = std::clamp(data.GetNamedNumber(L"left", 0), 0., 1.);
                    top = std::clamp(data.GetNamedNumber(L"top", 0), 0., 1.);
                    right = std::clamp(data.GetNamedNumber(L"right", 0), left, 1.);
                    bottom = std::clamp(data.GetNamedNumber(L"bottom", 0), top, 1.);
                } else if (type == L"ready" && entering && prepared && !ready) {
                    if (parkOnReady) {
                        // The click was canceled while the GPU was working. Drain
                        // this entry before accepting another, without revealing it.
                        Post(HidePanel() ? DesktopGame::prepared : DesktopGame::failed);
                        return;
                    }
                    // Resize already tracks the host while hidden. Reapplying
                    // bounds here could invalidate the just-finished frame.
                    ShowWindow(overlay, SW_SHOWNOACTIVATE);
                    ready = true;
                    controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                    Post(DesktopGame::ready);
                } else if (type == L"ack" && ready) {
                    panelBusy = data.GetNamedBoolean(L"panelBusy", panelBusy);
                    pending = false;
                    if (!queuedKey.empty()) Sync(std::exchange(queuedKey, std::wstring{}));
                } else if (type == L"fade" && ready) {
                    menuOpacity = static_cast<float>(std::clamp(data.GetNamedNumber(L"gain", 1), 0., 1.));
                } else if (type == L"play" && ready) {
                    playing = data.GetNamedBoolean(L"playing", false);
                    paused = playing && data.GetNamedBoolean(L"paused", false);
                    if (!playing || paused) yaw = pitch = 0;
                    Post(playState);
                } else if (type == L"typing" && ready) {
                    typing = data.GetNamedBoolean(L"typing", false);
                } else if (type == L"turn" && playing && !paused) {
                    // Input arrives in mouse units including the user's sensitivity.
                    yaw = static_cast<float>(std::clamp(yaw + data.GetNamedNumber(L"x", 0), -4096., 4096.));
                    pitch = static_cast<float>(std::clamp(pitch + data.GetNamedNumber(L"y", 0), -4096., 4096.));
                } else if (type == L"bank" && ready) {
                    // The optical roll settles during the return to inspection.
                    bank = static_cast<float>(std::clamp(data.GetNamedNumber(L"angle", 0), -.11, .11));
                } else if (type == L"key" && ready && !typing) {
                    const auto key = data.GetNamedString(L"key", L"");
                    const UINT code = key == L"f12" ? VK_F12 : key == L"p" ? 'P' : key == L"r" ? 'R' :
                        key == L"f" ? 'F' : key == L"tab" ? VK_TAB : 0;
                    if (code) PostMessageW(window, WM_KEYDOWN, code, 0);
                } else if (type == L"return" && ready) {
                    Post(returnToFlight);
                } else if (type == L"failed") Post(failed);
                else if (type == L"fullscreen" && ready) Post(fullscreen);
                else if (type == L"maximize" && ready) Post(maximize);
                else if (type == L"github" && ready) Post(github);
                else if (type == L"support" && ready) Post(support);
                else if (type == L"minimize" && ready) Post(minimize);
                else if (type == L"close" && ready) Post(closeWindow);
            } catch (const winrt::hresult_error&) {}
        }

        ~State()
        {
            CancelDrag();
            if (composition) composition->put_RootVisualTarget(nullptr);
            if (controller) controller->Close();
            if (target) {
                target->SetRoot(nullptr);
                device->Commit();
                target.Reset();
            }
            if (overlay && IsWindow(overlay)) DestroyWindow(overlay);
        }
    };

    bool DesktopGame::Prepare(HWND window, int models)
    {
        if (state_) return true;
        state_ = std::make_shared<State>();
        state_->window = window;
        state_->models = models;
        state_->session = ++session_;
        if (SUCCEEDED(state_->Start())) return true;
        state_.reset();
        return false;
    }

    bool DesktopGame::Prepared() const { return state_ && state_->prepared && !state_->parkOnReady; }

    bool DesktopGame::Begin(const std::wstring& configuration)
    {
        // Wake the renderer before it starts assembling the first frame.
        // Its child HWND and input remain hidden until the ready message.
        if (!Prepared() || state_->entering || FAILED(state_->controller->put_IsVisible(TRUE)) ||
            FAILED(state_->view->PostWebMessageAsJson(configuration.c_str()))) return false;
        state_->entering = true;
        return true;
    }

    bool DesktopGame::Leave()
    {
        // Keep compositing until the layer reports that all outgoing
        // particles have reached their icon. Do not queue behind camera sync.
        return Ready() && SUCCEEDED(state_->view->PostWebMessageAsJson(LR"({"type":"leave"})"));
    }

    bool DesktopGame::Park()
    {
        if (!state_) return false;
        if (!Ready()) {
            // A cold preload can finish normally. An entry already in flight
            // must park at its own ready message before a new entry begins.
            state_->parkOnReady = state_->entering;
            return true;
        }
        state_->CancelDrag();
        if (!state_->HidePanel()) return false;
        SetFocus(state_->window);
        return true;
    }

    bool DesktopGame::Ready() const { return state_ && state_->ready; }
    bool DesktopGame::Playing() const { return Ready() && state_->playing; }
    bool DesktopGame::Paused() const { return Ready() && state_->paused; }
    bool DesktopGame::Typing() const { return Ready() && state_->typing; }
    float DesktopGame::MenuOpacity() const { return Ready() ? state_->menuOpacity : 1.f; }
    float DesktopGame::Bank() const { return Ready() ? state_->bank : 0; }

    bool DesktopGame::TakeTurn(float& yaw, float& pitch)
    {
        if (!Playing()) return false;
        yaw = std::exchange(state_->yaw, 0.f);
        pitch = std::exchange(state_->pitch, 0.f);
        return yaw != 0 || pitch != 0;
    }

    bool DesktopGame::Mouse(UINT message, WPARAM wParam, LPARAM lParam)
    {
        return Ready() && state_->Mouse(message, wParam, lParam);
    }

    bool DesktopGame::CanSync() const { return Ready() && !state_->pending; }
    bool DesktopGame::PanelBusy() const { return Ready() && !state_->playing && state_->panelBusy; }
    void DesktopGame::Sync(const std::wstring& json) { if (Ready()) state_->Sync(json); }
    void DesktopGame::Close() { state_.reset(); }
    void DesktopGame::ParentMoved()
    {
        if (state_ && state_->controller) state_->controller->NotifyParentWindowPositionChanged();
    }

    void DesktopGame::Resize()
    {
        if (state_) state_->Size();
    }

    void DesktopGame::MemoryCeiling(int level)
    {
        if (!Ready() || state_->ceiling == level) return;
        state_->ceiling = level;
        const auto message = L"{\"type\":\"memory\",\"ceiling\":" + std::to_wstring(level) + L"}";
        state_->view->PostWebMessageAsJson(message.c_str());
    }

}
