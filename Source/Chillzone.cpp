#include "Chillzone.h"
#include "Resources.h"

#include <WebView2.h>
#include <dcomp.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <windowsx.h>
#include <wrl.h>

#include <algorithm>
#include <cmath>
#include <sstream>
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
        constexpr char endpoint[] = "ws://127.0.0.1:8825/chillzone";
#else
        constexpr char endpoint[] = "wss://o0space0o.app/chillzone";
#endif
        constexpr char document[] = R"HTML("><style>
@font-face { font-family:Oxanium; src:url('/Oxanium.ttf'); font-weight:200 800; }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
body { margin:0; overflow:hidden; background:transparent; font:540 12.5px Oxanium,"Segoe UI",sans-serif; }
input,button { font:inherit; }
.move-grip { position:absolute; left:160px; top:-15px; width:108px; height:32px; border:0; padding:0;
  cursor:grab; user-select:none; touch-action:none; }
#feed { position:absolute; inset:0; opacity:0; display:grid; grid-template-rows:minmax(0,1fr) auto;
  gap:8px; padding-bottom:10px; }
.feed-controls { display:flex; flex-wrap:wrap; justify-content:center; gap:6px; justify-self:center;
  padding:8px; max-width:calc(100vw - 16px); font-size:12px; font-weight:600; }
.feed-controls button, .feed-controls label { display:flex; width:auto; border:0; padding:0 10px;
  height:34px; align-items:center; justify-content:center; }
.feed-controls label { width:175px; padding:0 6px; justify-content:space-between; }
.feed-controls .guest-audio { width:104px; }
.feed-controls input { appearance:none; width:86px; height:30px; margin:0; touch-action:none; cursor:pointer; }
.feed-controls input::-webkit-slider-thumb { appearance:none; width:12px; height:12px; }
</style><body><script type=module src="/Panel.js"></script>)HTML";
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
                html = std::string("<!doctype html><meta charset=utf-8><meta name=room content=\"") + endpoint + document;
                stream.Attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(html.data()), static_cast<UINT>(html.size())));
                headers = L"Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n"
                    L"Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
                    L"connect-src wss://o0space0o.app ws://127.0.0.1:8825; font-src 'self'; media-src blob:; base-uri 'none'";
            }
            else
            {
                int id = 0;
                if (url == std::wstring(origin) + L"Panel.js") id = IDR_PANEL;
                if (url == std::wstring(origin) + L"Chillzone.js") id = IDR_CHILLZONE;
                if (url == std::wstring(origin) + L"Realtime.js") id = IDR_REALTIME;
                if (url == std::wstring(origin) + L"Viewer.js") id = IDR_VIEWER;
                if (url == std::wstring(origin) + L"Smoke.js") id = IDR_SMOKE;
                if (url == std::wstring(origin) + L"Oxanium.ttf") {
                    id = IDR_OXANIUM;
                    headers = L"Content-Type: font/ttf\r\nCache-Control: no-store";
                }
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
        std::wstring configuration;
        int requestTime=-1, sentTime=-2, drawTime=-2;
        int demo=-2;
        bool grid=false, spread=false, viewing=false, fullscreen=false;
        MenuTravel layout{};
        D2D1_RECT_F panel{}, image{}, gridBox{};
        std::array<D2D1_RECT_F,12> hit{};
        bool failed = false;
        bool typing = false;
        bool pressed = false;
        bool hovered = false;
        bool picking = false;
        Capture capture = Capture::idle;
        Device prompt = Device::none;
        ComPtr<ICoreWebView2PermissionRequestedEventArgs3> permission;
        ComPtr<ICoreWebView2Deferral> decision;
        RECT rect{};
        D2D1_ROUNDED_RECT video{};
        float scale = 0;
        UINT version = 0;
        UINT width = 0, height = 0, imageWidth=0, imageHeight=0;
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

        void Answer(bool allow)
        {
            if (!decision) return;
            auto args = std::move(permission);
            auto pending = std::move(decision);
            prompt = Device::none;
            // Device startup can take time after the dialog closes. Let the
            // user leave the room while the device is still initializing.
            picking = false;
            if (GetCapture() == window) ReleaseCapture();
            args->put_State(allow && active ? COREWEBVIEW2_PERMISSION_STATE_ALLOW : COREWEBVIEW2_PERMISSION_STATE_DENY);
            pending->Complete();
        }

        HRESULT RequestDevice(ICoreWebView2PermissionRequestedEventArgs* args)
        {
            COREWEBVIEW2_PERMISSION_KIND kind{};
            if (FAILED(args->get_PermissionKind(&kind))) return E_FAIL;
            if (kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE && kind != COREWEBVIEW2_PERMISSION_KIND_CAMERA)
                return S_OK;
            // Only the embedded top-level panel may ask. The host owns the
            // decision: a script message alone can never authorize a device.
            ComPtr<ICoreWebView2PermissionRequestedEventArgs3> once;
            if (FAILED(args->QueryInterface(IID_PPV_ARGS(&once))) || FAILED(once->put_SavesInProfile(FALSE)))
                return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            BOOL gesture = FALSE;
            LPWSTR uri = nullptr;
            const bool trusted = SUCCEEDED(args->get_Uri(&uri)) && uri && wcscmp(uri, origin) == 0;
            CoTaskMemFree(uri);
            if (!active || demo != -2 || !ready || !trusted || decision ||
                FAILED(args->get_IsUserInitiated(&gesture)) || !gesture || FAILED(args->GetDeferral(&decision)))
                return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            permission = std::move(once);
            prompt = kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA ? Device::camera : Device::microphone;
            picking = true;
            if (GetForegroundWindow() == window) SetFocus(window);
            return S_OK;
        }

        HRESULT Configure(ICoreWebView2CompositionController* host)
        {
            composition = host;
            ComPtr<ICoreWebView2> core;
            if (FAILED(composition.As(&controller)) || FAILED(controller->get_CoreWebView2(&core))
                || FAILED(core.As(&view))) return E_FAIL;
            if (FAILED(DCompositionCreateDevice(nullptr, IID_PPV_ARGS(&device)))
                || FAILED(device->CreateTargetForHwnd(window, demo==-2, &target))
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
            auto permissionRequested = Callback<ICoreWebView2PermissionRequestedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                    if (auto self = weak.lock()) return self->RequestDevice(args);
                    return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
                });
            auto processFailed = Callback<ICoreWebView2ProcessFailedEventHandler>(
                [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                    COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                    if (SUCCEEDED(args->get_ProcessFailedKind(&kind)) &&
                        (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
                         kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED)) {
                        if (auto self = weak.lock()) {
                            self->Answer(false);
                            self->picking = false;
                            self->failed = true;
                        }
                    }
                    return S_OK;
                });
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
                || FAILED(view->add_PermissionRequested(permissionRequested.Get(), &token))
                || FAILED(view->add_ProcessFailed(processFailed.Get(), &token))
                || FAILED(view->add_WebMessageReceived(message.Get(), &token))) return E_FAIL;
            return view->Navigate(origin);
        }

        void Message(const std::wstring& message)
        {
            if (message == L"ready")
            {
                ready = true;
                configuration.clear();
            }
            if (!active) return;
            if (demo == -2 && message.starts_with(L"capture ")) {
                capture = message == L"capture sharing" ? Capture::sharing :
                          message == L"capture pending" ? Capture::pending : Capture::idle;
                return;
            }
            if (demo == -2 && message.starts_with(L"picker ")) {
                picking = message == L"picker mic" || message == L"picker camera" || message == L"picker screen";
                if (!picking) Answer(false);
                return;
            }
            if (message == L"typing") typing = true;
            if (message == L"idle") typing = false;
            if (message == L"viewer on" || message == L"viewer off") {
                viewing = message == L"viewer on";
                typing = false;
                grid = false;
                layout = {};
                hit = {};
                video = {};
                mask.clear();
                return;
            }
            if (message == L"screen on" || message == L"screen off") {
                if ((message == L"screen on") != fullscreen)
                    PostMessageW(window, WM_KEYDOWN, VK_F11, 0x5055);
                return;
            }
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
            if(!buffer || !message.starts_with(L"frame ")) return;
            std::wistringstream in(message.substr(6));
            in.imbue(std::locale::classic());
            if(!(in>>generation) || generation!=version) return;
            // Only one frame may own this buffer. A rejected frame must
            // release it as well, or the panel waits forever during a turn.
            ReadFrame(in);
            view->PostWebMessageAsString((L"ack "+std::to_wstring(generation)).c_str());
        }

        void ReadFrame(std::wistream& in)
        {
            D2D1_ROUNDED_RECT preview{};
            D2D1_RECT_F nextPanel{}, nextGridBox{};
            MenuTravel nextLayout{};
            decltype(hit) nextHit{};
            int nextTime;
            bool nextGrid;
            UINT x0,y0,w,h;
            auto& b=preview.rect;
            auto logical=[&](D2D1_RECT_F& r) {
                if(!(in>>r.left>>r.top>>r.right>>r.bottom)) return false;
                r.left+=rect.left/scale; r.right+=rect.left/scale;
                r.top+=rect.top/scale; r.bottom+=rect.top/scale;
                return true;
            };
            if(!(in>>nextTime>>x0>>y0>>w>>h) || !w || !h || w>width || h>height || x0>width-w || y0>height-h ||
               !logical(nextPanel) || !(in>>b.left>>b.top>>b.right>>b.bottom>>preview.radiusX>>preview.radiusY>>nextGrid) ||
               !logical(nextGridBox)) return;
            const float ox=static_cast<float>(rect.left)+x0, oy=static_cast<float>(rect.top)+y0;
            auto place=[&](D2D1_RECT_F& r) {
                if(r.right<=r.left || r.bottom<=r.top) { r={}; return; }
                r.left+=ox; r.right+=ox; r.top+=oy; r.bottom+=oy;
            };
            place(b);
            for(int i=1;i<=2;++i) {
                auto& p=nextLayout.portals[i];
                float x,y,span,tall;
                if(!(in>>p.x>>p.y>>p.stride>>p.hot>>x>>y>>span>>tall>>p.well>>p.wellY>>p.phase>>p.direction)) return;
                p.x=(p.x+ox)/scale;
                p.y=(p.y+oy)/scale;
                p.well=(p.well+ox)/scale;
                p.wellY=(p.wellY+oy)/scale;
                p.direction*=.5f;
                p.stride/=scale;
                x+=ox; y+=oy;
                p.bounds={x/scale,y/scale,(x+span)/scale,(y+tall)/scale};
            }
            auto& page=nextLayout.pages[1];
            if(!(in>>page.x>>page.y>>page.stride>>page.hot>>page.count)) return;
            page.x=(page.x+ox)/scale;
            page.y=(page.y+oy)/scale;
            page.stride/=scale;
            for(auto& r:nextLayout.tiles) {
                if(!(in>>r.left>>r.top>>r.right>>r.bottom)) return;
                place(r);
            }
            unsigned count;
            if(!(in>>count) || count>nextHit.size()) return;
            for(unsigned i=0;i<count;++i) if(!logical(nextHit[i])) return;
            for(auto& r:nextLayout.fixedViews) {
                if(in.eof()) break;
                if(!(in>>r.left>>r.top>>r.right>>r.bottom)) return;
                place(r);
            }
            BYTE* bytes = nullptr;
            if (FAILED(buffer->get_Buffer(&bytes))) return;
            // Commit the hit targets, portal progress and pixels together.
            panel=nextPanel;
            gridBox=nextGridBox;
            grid=nextGrid;
            drawTime=nextTime;
            video=preview;
            layout=nextLayout;
            hit=nextHit;
            image={ox/scale,oy/scale,(ox+w)/scale,(oy+h)/scale};
            if(w!=imageWidth || h!=imageHeight) bitmap.Reset();
            imageWidth=w;
            imageHeight=h;
            // Direct2D uses premultiplied BGRA, Canvas supplies straight RGBA.
            mask.resize(static_cast<size_t>(w) * h);
            for (size_t i = 0; i < mask.size(); ++i)
            {
                const BYTE* pixel = bytes + 4 * i;
                const UINT32 a = pixel[3];
                mask[i] = (a << 24) | ((pixel[0] * a / 255) << 16) | ((pixel[1] * a / 255) << 8) | (pixel[2] * a / 255);
            }
            dirty = true;
        }

        HRESULT Resize(RECT bounds, float dpi, float orbit, bool narrow, float rightInset)
        {
            rect = bounds;
            scale = dpi;
            width = rect.right - rect.left;
            height = rect.bottom - rect.top;
            bitmap.Reset();
            mask.clear();
            drawTime=-2;
            buffer.Reset();
            if (FAILED(controller->put_RasterizationScale(dpi)) || FAILED(controller->put_Bounds(rect))
                || FAILED(environment->CreateSharedBuffer(UINT64(width) * height * 4, &buffer))) return E_FAIL;
            visual->SetOffsetX(static_cast<float>(bounds.left));
            visual->SetOffsetY(static_cast<float>(bounds.top));
            device->Commit();
            wchar_t json[256];
            swprintf_s(json, L"{\"width\":%u,\"height\":%u,\"scale\":%.6f,\"version\":%u,\"demo\":%d,"
                L"\"viewing\":%d,\"orbit\":%.3f,\"narrow\":%d,\"rightInset\":%.3f}",
                width, height, dpi, ++version, demo, viewing, orbit, narrow, rightInset);
            return view->PostSharedBufferToScript(buffer.Get(), COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, json);
        }

        ~State()
        {
            Answer(false);
            if (composition) composition->put_RootVisualTarget(nullptr);
            if (controller) controller->Close();
        }
    };

    // Prepare the local panel, script and typeface only. No shared buffer
    // is sent until Open and Draw, so the room stays offline.
    bool Chillzone::Preparing() const { return state_ && !state_->failed && !state_->ready; }

    void Chillzone::ReleaseIdle()
    {
        if (state_ && !state_->active) Shutdown();
    }

    void Chillzone::Prepare(HWND window, int demo)
    {
        if (state_ && state_->failed) Shutdown();
        if (!state_)
        {
            state_ = std::make_shared<State>();
            state_->window = window;
            state_->demo = demo;
            state_->failed = FAILED(state_->Start());
        }
    }

    void Chillzone::Open(HWND window, int demo)
    {
        Prepare(window, demo);
        if (state_->demo!=demo && state_->view && state_->buffer)
            state_->view->PostWebMessageAsString((L"demo "+std::to_wstring(demo)).c_str());
        if(demo!=1) Spread(false);
        state_->demo=demo;
        state_->active = true;
        if (state_->controller) state_->controller->put_IsVisible(TRUE);
    }

    void Chillzone::Spread(bool on)
    {
        if(!state_ || !state_->ready || state_->spread==on) return;
        state_->view->PostWebMessageAsString(on?L"spread on":L"spread off");
        state_->spread=on;
    }

    void Chillzone::DemoTime(float seconds)
    {
        if (state_ && state_->demo>=-1)
            state_->requestTime = static_cast<int>(std::lround(1000*seconds));
    }

    void Chillzone::Close()
    {
        if (!state_ || !state_->active) return;
        auto& state = *state_;
        state.Answer(false);
        if (state.pressed && GetCapture() == state.window) ReleaseCapture();
        if (state.picking) {
            // Closing the controller also dismisses any outstanding native
            // source picker. Never bring a stale capture into the next room.
            state_.reset();
            return;
        }
        state.grid=state.viewing=false;
        state.capture = Capture::idle;
        state.requestTime=-1;
        state.drawTime=state.sentTime=-2;
        state.panel={};
        state.hit={};
        state.video={};
        state.layout={};
        state.active = state.typing = state.pressed = state.hovered = false;
        if (state.view) state.view->PostWebMessageAsString(L"close");
        if (state.controller) state.controller->put_IsVisible(FALSE);
        // The WebView stays alive for the next visit. Release the full-screen mask now.
        std::vector<UINT32>{}.swap(state.mask);
        state.dirty = false;
        state.bitmap.Reset();
        state.buffer.Reset();
    }

    void Chillzone::Shutdown() { state_.reset(); }
    void Chillzone::ReleaseTarget() { if (state_) state_->bitmap.Reset(); }
    bool Chillzone::Picking() const { return state_ && state_->active && state_->picking; }
    Chillzone::Capture Chillzone::LocalCapture() const
    {
        return state_ && state_->active ? state_->capture : Capture::idle;
    }
    void Chillzone::Retract()
    {
        if (state_ && state_->active && state_->ready)
            state_->view->PostWebMessageAsString(L"retract");
    }
    Chillzone::Device Chillzone::Permission() const { return state_ ? state_->prompt : Device::none; }
    void Chillzone::Answer(bool allow) { if (state_) state_->Answer(allow); }
    void Chillzone::ParentMoved()
    {
        if (state_ && state_->controller) state_->controller->NotifyParentWindowPositionChanged();
    }
    bool Chillzone::Typing() const { return Picking() || (state_ && state_->typing); }
    bool Chillzone::Failed() const { return state_ && state_->failed; }
    bool Chillzone::Grid() const { return state_ && state_->grid; }
    D2D1_RECT_F Chillzone::GridBounds() const { return Grid() ? state_->gridBox : D2D1_RECT_F{}; }
    bool Chillzone::Viewing() const { return state_ && state_->viewing; }
    D2D1_RECT_F Chillzone::Bounds() const { return state_ ? state_->panel : D2D1_RECT_F{}; }

    void Chillzone::ResetPosition()
    {
        if(state_ && state_->ready) state_->view->PostWebMessageAsString(L"reset");
    }

    bool Chillzone::Key(WPARAM key)
    {
        if(!state_ || !state_->ready || !state_->active) return false;
        const wchar_t* command=nullptr;
        if(key=='M') command=L"key M";
        else if(key==VK_ESCAPE && (state_->pressed || Viewing())) command=L"key ESCAPE";
        else if(Viewing() && key==VK_F11) command=L"key F11";
        else if(Viewing() && key=='F') command=L"key F";
        if(command) state_->view->PostWebMessageAsString(command);
        return command || Viewing();
    }

    void Chillzone::Decorate(MenuTravel& menu) const
    {
        if (!state_) return;
        menu.video=state_->video;
        for(int i=1;i<=2;i++) menu.portals[i]=state_->layout.portals[i];
        menu.pages[1]=state_->layout.pages[1];
        std::copy_n(state_->layout.tiles,12,menu.tiles);
        std::copy_n(state_->layout.fixedViews,12,menu.fixedViews);
    }

    bool Chillzone::Draw(ID2D1RenderTarget* rt, D2D1_RECT_F bounds, float scale, float opacity, float pace,
                         bool fullscreen, float flightRight, float rightInset)
    {
        if (!state_ || !state_->active || !state_->ready || state_->failed) return false;
        auto& state = *state_;
        const int percent = static_cast<int>(std::lround(100.0f * opacity));
        const int speed=static_cast<int>(std::lround(100.0f*pace));
        const float orbit=std::clamp(.24f*(bounds.bottom+bounds.top-48),166.f,220.f);
        const bool narrow=bounds.right-rightInset+bounds.left-12<=1410;
        const float gridLeft=std::max(0.f,flightRight+5.f-bounds.left);
        state.fullscreen=fullscreen;
        wchar_t config[120];
        swprintf_s(config,L"layout %d %d %.3f %d %.3f %d",percent,speed,gridLeft,fullscreen,orbit,narrow);
        if (state.configuration!=config && SUCCEEDED(state.view->PostWebMessageAsString(config))) state.configuration=config;
        if (state.sentTime!=state.requestTime) {
            if(state.requestTime>=0) state.view->PostWebMessageAsString((L"time "+std::to_wstring(state.requestTime)).c_str());
            state.sentTime=state.requestTime;
        }
        const auto px = [scale](float value) { return static_cast<LONG>(std::lround(value * scale)); };
        const RECT rect{ px(bounds.left), px(bounds.top), px(bounds.right), px(bounds.bottom) };
        if (!state.buffer || !EqualRect(&rect, &state.rect) || state.scale != scale)
        {
            state.failed = FAILED(state.Resize(rect, scale, orbit, narrow, rightInset));
            return false;
        }
        if (state.mask.empty() || state.drawTime!=state.requestTime) return false;
        if (!state.bitmap)
        {
            const auto format = D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED);
            if (FAILED(rt->CreateBitmap(D2D1::SizeU(state.imageWidth, state.imageHeight), D2D1::BitmapProperties(format), &state.bitmap)))
                return false;
            state.dirty = true;
        }
        if (state.dirty)
        {
            if (FAILED(state.bitmap->CopyFromMemory(nullptr, state.mask.data(), state.imageWidth * 4))) return false;
            state.dirty = false;
        }
        rt->DrawBitmap(state.bitmap.Get(), state.image, 1, D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR);
        return true;
    }

    bool Chillzone::HitTest(float x,float y) const
    {
        if(!state_ || !state_->active) return false;
        const auto& state=*state_;
        const auto& pager=state.layout.portals[2];
        const auto over=[&](const D2D1_RECT_F& r) { return x>=r.left && x<r.right && y>=r.top && y<r.bottom; };
        return over(state.panel) || std::any_of(state.hit.begin(),state.hit.end(),over) ||
               (pager.stride>0 && x>=pager.x && x<pager.x+2*pager.stride && y>=pager.y-21 && y<pager.y+41);
    }

    bool Chillzone::Mouse(UINT message, WPARAM keys, LPARAM coordinates)
    {
        if (!state_ || !state_->active || !state_->buffer) return false;
        auto& state = *state_;
        if (state.pressed && GetCapture()!=state.window) {
            // A system picker or a task switch may consume button-up.
            state.pressed=false;
            state.view->PostWebMessageAsString(L"cancel");
        }
        POINT point{ GET_X_LPARAM(coordinates), GET_Y_LPARAM(coordinates) };
        if (message == WM_MOUSEWHEEL) ScreenToClient(state.window, &point);
        if (!state.pressed && (!PtInRect(&state.rect, point) ||
            (!state.picking && !state.viewing && !HitTest(point.x/state.scale,point.y/state.scale))))
        {
            if (state.hovered) state.composition->SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE,
                COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, {});
            state.hovered = false;
            return state.picking;
        }
        point.x -= state.rect.left;
        point.y -= state.rect.top;
        state.hovered = true;
        if (message == WM_LBUTTONDOWN)
        {
            if (!state.picking) state.controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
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
