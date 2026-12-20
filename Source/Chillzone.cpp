#include "Chillzone.h"
#include "Resources.h"

#include <WebView2.h>
#include <dcomp.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <windowsx.h>
#include <wrl.h>

#include <cmath>
#include <string>
#include <vector>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr wchar_t origin[] = L"https://chillzone.puvniverse.invalid/";
#ifdef CHILLZONE_LOCAL
        constexpr char endpoint[] = "ws://127.0.0.1:8788/chillzone";
#else
        constexpr char endpoint[] = "wss://o0space0o.app/chillzone";
#endif
        // Serve only the application's compiled resources in the media context.
        HRESULT Resource(ICoreWebView2Environment* environment, ICoreWebView2WebResourceRequestedEventArgs* args)
        {
            ComPtr<ICoreWebView2WebResourceRequest> request;
            LPWSTR address = nullptr;
            if (FAILED(args->get_Request(&request)) || FAILED(request->get_Uri(&address))) return E_FAIL;
            const std::wstring url(address);
            CoTaskMemFree(address);
            std::string html;
            ComPtr<IStream> stream;
            const wchar_t* headers = L"Content-Type: text/javascript; charset=utf-8\r\nCache-Control: no-store";
            if (url == origin)
            {
                html = std::string("<!doctype html><meta charset=utf-8><meta name=room content=\"") + endpoint +
                    "\"><body style='margin:0;overflow:hidden;background:transparent'><script type=module src='/Panel.js'></script>";
                stream.Attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(html.data()), static_cast<UINT>(html.size())));
                headers = L"Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n"
                    L"Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
                    L"connect-src wss://o0space0o.app ws://127.0.0.1:8788; media-src blob:; base-uri 'none'";
            }
            else
            {
                int id = 0;
                if (url == std::wstring(origin) + L"Panel.js") id = IDR_PANEL;
                if (url == std::wstring(origin) + L"Chillzone.js") id = IDR_CHILLZONE;
                if (url == std::wstring(origin) + L"Realtime.js") id = IDR_REALTIME;
                HRSRC res = id ? FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA) : nullptr;
                if (res)
                {
                    auto data = static_cast<const BYTE*>(LockResource(LoadResource(nullptr, res)));
                    stream.Attach(SHCreateMemStream(data, SizeofResource(nullptr, res)));
                }
            }
            ComPtr<ICoreWebView2WebResourceResponse> response;
            const HRESULT result = environment->CreateWebResourceResponse(stream.Get(), stream ? 200 : 404,
                stream ? L"OK" : L"Not found", headers, &response);
            return FAILED(result) ? result : args->put_Response(response.Get());
        }
    }

    struct Chillzone::State : std::enable_shared_from_this<State>
    {
        HWND window = nullptr;
        bool active = false;
        bool ready = false;
        int opacityPercent = -1;
        bool failed = false;
        bool typing = false;
        bool pressed = false;
        bool hovered = false;
        RECT rect{};
        D2D1_ROUNDED_RECT video{};
        float scale = 0;
        UINT version = 0;
        UINT width = 0, height = 0;
        ComPtr<ICoreWebView2Environment12> environment;
        ComPtr<ICoreWebView2CompositionController> composition;
        ComPtr<ICoreWebView2Controller3> controller;
        ComPtr<ICoreWebView2_17> view;
        ComPtr<ICoreWebView2SharedBuffer> buffer;
        ComPtr<IDCompositionDevice> device;
        ComPtr<IDCompositionTarget> target;
        ComPtr<IDCompositionVisual> visual;
        ComPtr<ID2D1Bitmap> bitmap;
        std::vector<UINT32> mask;
        bool dirty = false;

        HRESULT Start()
        {
            PWSTR local = nullptr;
            if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) return E_FAIL;
            const std::wstring folder = std::wstring(local) + L"\\PUvniverse\\Chillzone";
            CoTaskMemFree(local);
            auto completed = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
                [weak = weak_from_this()](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
                    auto self = weak.lock();
                    if (!self) return S_OK;
                    if (FAILED(result) || !env || FAILED(env->QueryInterface(IID_PPV_ARGS(&self->environment))))
                    {
                        self->failed = true;
                        return S_OK;
                    }
                    auto created = Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(
                        [weak](HRESULT hr, ICoreWebView2CompositionController* host) -> HRESULT {
                            if (auto panel = weak.lock())
                                panel->failed = FAILED(hr) || !host || FAILED(panel->Configure(host));
                            return S_OK;
                        });
                    self->failed = FAILED(self->environment->CreateCoreWebView2CompositionController(self->window, created.Get()));
                    return S_OK;
                });
            return CreateCoreWebView2EnvironmentWithOptions(nullptr, folder.c_str(), nullptr, completed.Get());
        }

        HRESULT Configure(ICoreWebView2CompositionController* host)
        {
            composition = host;
            ComPtr<ICoreWebView2> core;
            if (FAILED(composition.As(&controller)) || FAILED(controller->get_CoreWebView2(&core))
                || FAILED(core.As(&view))) return E_FAIL;
            if (FAILED(DCompositionCreateDevice(nullptr, IID_PPV_ARGS(&device)))
                || FAILED(device->CreateTargetForHwnd(window, TRUE, &target))
                || FAILED(device->CreateVisual(&visual)) || FAILED(target->SetRoot(visual.Get()))
                || FAILED(composition->put_RootVisualTarget(visual.Get())) || FAILED(device->Commit())) return E_FAIL;
            controller->put_DefaultBackgroundColor({ 0, 0, 0, 0 });
            controller->put_ShouldDetectMonitorScaleChanges(FALSE);
            controller->put_IsVisible(active);
            ComPtr<ICoreWebView2Settings> settings;
            view->get_Settings(&settings);
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_AreDevToolsEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            EventRegistrationToken token{};
            auto requested = Callback<ICoreWebView2WebResourceRequestedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                    auto self = weak.lock();
                    return self ? Resource(self->environment.Get(), args) : E_ABORT;
                });
            auto message = Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                    LPWSTR raw = nullptr;
                    if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)))
                    {
                        if (auto self = weak.lock()) self->Message(raw);
                        CoTaskMemFree(raw);
                    }
                    return S_OK;
                });
            auto navigation = Callback<ICoreWebView2NavigationStartingEventHandler>(
                [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                    LPWSTR uri = nullptr;
                    if (FAILED(args->get_Uri(&uri))) return args->put_Cancel(TRUE);
                    const bool allow = wcscmp(uri, origin) == 0;
                    CoTaskMemFree(uri);
                    return args->put_Cancel(!allow);
                });
            if (FAILED(view->AddWebResourceRequestedFilter(L"https://chillzone.puvniverse.invalid/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL))
                || FAILED(view->add_WebResourceRequested(requested.Get(), &token))
                || FAILED(view->add_NavigationStarting(navigation.Get(), &token))
                || FAILED(view->add_WebMessageReceived(message.Get(), &token))) return E_FAIL;
            return view->Navigate(origin);
        }

        void Message(const std::wstring& message)
        {
            if (message == L"ready")
            {
                ready = true;
                opacityPercent = -1;
            }
            if (!active) return;
            if (message == L"typing") typing = true;
            if (message == L"idle") typing = false;
            if (message.starts_with(L"key "))
            {
                const auto key = message.substr(4);
                UINT code = 0;
                if (key == L"F11") code = VK_F11;
                if (key == L"F12") code = VK_F12;
                if (key == L"TAB") code = VK_TAB;
                if (key == L"ESCAPE") code = VK_ESCAPE;
                if (key == L"F" || key == L"P" || key == L"R") code = key[0];
                if (code) PostMessageW(window, WM_KEYDOWN, code, 0);
            }
            UINT generation = 0;
            D2D1_ROUNDED_RECT preview{};
            auto& bounds = preview.rect;
            if (!buffer || swscanf_s(message.c_str(), L"frame %u %f %f %f %f %f %f", &generation, &bounds.left,
                &bounds.top, &bounds.right, &bounds.bottom, &preview.radiusX, &preview.radiusY) != 7 || generation != version) return;
            preview.rect = { bounds.left + rect.left, bounds.top + rect.top, bounds.right + rect.left, bounds.bottom + rect.top };
            video = preview;
            BYTE* bytes = nullptr;
            if (FAILED(buffer->get_Buffer(&bytes))) return;
            // Direct2D uses premultiplied BGRA, Canvas supplies straight RGBA.
            mask.resize(static_cast<size_t>(width) * height);
            for (size_t i = 0; i < mask.size(); ++i)
            {
                const BYTE* pixel = bytes + 4 * i;
                const UINT32 a = pixel[3];
                mask[i] = (a << 24) | ((pixel[0] * a / 255) << 16) | ((pixel[1] * a / 255) << 8) | (pixel[2] * a / 255);
            }
            dirty = true;
            view->PostWebMessageAsString(L"ack");
        }

        HRESULT Resize(RECT bounds, float dpi)
        {
            rect = bounds;
            scale = dpi;
            width = rect.right - rect.left;
            height = rect.bottom - rect.top;
            bitmap.Reset();
            mask.clear();
            buffer.Reset();
            if (FAILED(controller->put_RasterizationScale(dpi)) || FAILED(controller->put_Bounds(rect))
                || FAILED(environment->CreateSharedBuffer(UINT64(width) * height * 4, &buffer))) return E_FAIL;
            visual->SetOffsetX(static_cast<float>(bounds.left));
            visual->SetOffsetY(static_cast<float>(bounds.top));
            device->Commit();
            wchar_t json[160];
            swprintf_s(json, L"{\"width\":%u,\"height\":%u,\"scale\":%.6f,\"version\":%u}", width, height, dpi, ++version);
            return view->PostSharedBufferToScript(buffer.Get(), COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, json);
        }

        ~State()
        {
            if (composition) composition->put_RootVisualTarget(nullptr);
            if (controller) controller->Close();
        }
    };

    void Chillzone::Open(HWND window)
    {
        if (state_ && state_->failed) Shutdown();
        if (!state_)
        {
            state_ = std::make_shared<State>();
            state_->window = window;
            state_->failed = FAILED(state_->Start());
        }
        state_->active = true;
        if (state_->controller) state_->controller->put_IsVisible(TRUE);
    }

    void Chillzone::Close()
    {
        if (!state_ || !state_->active) return;
        auto& state = *state_;
        state.active = state.typing = state.pressed = state.hovered = false;
        if (state.view) state.view->PostWebMessageAsString(L"close");
        if (state.controller) state.controller->put_IsVisible(FALSE);
        state.mask.clear();
        state.bitmap.Reset();
        state.buffer.Reset();
    }

    void Chillzone::Shutdown() { state_.reset(); }
    void Chillzone::ReleaseTarget() { if (state_) state_->bitmap.Reset(); }
    bool Chillzone::Typing() const { return state_ && state_->typing; }
    bool Chillzone::Failed() const { return state_ && state_->failed; }
    D2D1_ROUNDED_RECT Chillzone::VideoPreview() const { return state_ ? state_->video : D2D1_ROUNDED_RECT{}; }

    bool Chillzone::Draw(ID2D1RenderTarget* rt, D2D1_RECT_F bounds, float scale, float opacity)
    {
        if (!state_ || !state_->active || !state_->ready || state_->failed) return false;
        auto& state = *state_;
        const int percent = static_cast<int>(std::lround(100.0f * opacity));
        if (percent != state.opacityPercent &&
            SUCCEEDED(state.view->PostWebMessageAsString((L"opacity " + std::to_wstring(percent)).c_str())))
            state.opacityPercent = percent;
        const auto px = [scale](float value) { return static_cast<LONG>(std::lround(value * scale)); };
        const RECT rect{ px(bounds.left), px(bounds.top), px(bounds.right), px(bounds.bottom) };
        if (!state.buffer || !EqualRect(&rect, &state.rect) || state.scale != scale)
        {
            state.failed = FAILED(state.Resize(rect, scale));
            return false;
        }
        if (state.mask.empty()) return false;
        if (!state.bitmap)
        {
            const auto format = D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED);
            if (FAILED(rt->CreateBitmap(D2D1::SizeU(state.width, state.height), D2D1::BitmapProperties(format), &state.bitmap)))
                return false;
            state.dirty = true;
        }
        if (state.dirty)
        {
            if (FAILED(state.bitmap->CopyFromMemory(nullptr, state.mask.data(), state.width * 4))) return false;
            state.dirty = false;
        }
        rt->DrawBitmap(state.bitmap.Get(), bounds, 1, D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR);
        return true;
    }

    bool Chillzone::Mouse(UINT message, WPARAM keys, LPARAM coordinates)
    {
        if (!state_ || !state_->active || !state_->buffer) return false;
        auto& state = *state_;
        POINT point{ GET_X_LPARAM(coordinates), GET_Y_LPARAM(coordinates) };
        if (message == WM_MOUSEWHEEL) ScreenToClient(state.window, &point);
        if (!state.pressed && !PtInRect(&state.rect, point))
        {
            if (state.hovered) state.composition->SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE,
                COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, {});
            state.hovered = false;
            return false;
        }
        point.x -= state.rect.left;
        point.y -= state.rect.top;
        state.hovered = true;
        if (message == WM_LBUTTONDOWN)
        {
            state.controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            state.pressed = true;
            SetCapture(state.window);
        }
        state.composition->SendMouseInput(static_cast<COREWEBVIEW2_MOUSE_EVENT_KIND>(message),
            static_cast<COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS>(LOWORD(keys)),
            message == WM_MOUSEWHEEL ? static_cast<UINT>(GET_WHEEL_DELTA_WPARAM(keys)) : 0, point);
        if (message == WM_LBUTTONUP && state.pressed)
        {
            state.pressed = false;
            if (GetCapture() == state.window) ReleaseCapture();
        }
        return true;
    }
}
