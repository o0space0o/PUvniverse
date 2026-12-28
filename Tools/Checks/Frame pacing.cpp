// Windows console check. Use a single pixel, never the live scene.
#include "../../Source/Frame pacing.h"
#include <cstdio>

using namespace std::chrono;
using Microsoft::WRL::ComPtr;

#define CHECK(test) do { if (!(test)) { std::fprintf(stderr, "Failed at line %d\n", __LINE__); return 1; } } while (false)

int CheckDevice(bool software)
{
    static_assert(star::FrameRest(milliseconds(40)) == milliseconds(10));
    static_assert(star::FrameRest(seconds(1)) == milliseconds(100));
    MSG message{};
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    const auto driver = software ? D3D_DRIVER_TYPE_WARP : D3D_DRIVER_TYPE_HARDWARE;
    CHECK(SUCCEEDED(D3D11CreateDevice(nullptr, driver, nullptr, 0, nullptr, 0,
        D3D11_SDK_VERSION, &device, nullptr, &context)));
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = desc.Height = desc.ArraySize = desc.MipLevels = desc.SampleDesc.Count = 1;
    desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    desc.BindFlags = D3D11_BIND_RENDER_TARGET;
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11RenderTargetView> target;
    CHECK(SUCCEEDED(device->CreateTexture2D(&desc, nullptr, &texture)));
    CHECK(SUCCEEDED(device->CreateRenderTargetView(texture.Get(), nullptr, &target)));
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    ComPtr<ID3D11Texture2D> staging;
    CHECK(SUCCEEDED(device->CreateTexture2D(&desc, nullptr, &staging)));

    star::FramePacing pacing;
    CHECK(!pacing.Enabled() && pacing.Begin(60) && pacing.Submit());
    CHECK(pacing.Start(device.Get(), software));
    auto finish = [&]() {
        HRESULT result;
        while ((result = pacing.Wait(device.Get())) == S_FALSE)
            while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
        return result;
    };
    CHECK(finish() == S_OK);
    auto previous = steady_clock::now();
    int step = 0;
    for (unsigned limit : {60, 30, 15, 12})
    {
        while (!pacing.Begin(limit))
            while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
        const auto now = steady_clock::now();
        if (step) CHECK(now - previous >= milliseconds(1000 / limit - 1));
        previous = now;
        const float color[] = {float(++step % 2), 0.f, 0.f, 1.f};
        context->ClearRenderTargetView(target.Get(), color);
        context->CopyResource(staging.Get(), texture.Get());
        CHECK(pacing.Submit());
        CHECK(!pacing.Submit() && !pacing.Begin(limit));
        CHECK(finish() == S_OK);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        CHECK(SUCCEEDED(star::ReadPixels(context.Get(), staging.Get(), mapped, software)));
        CHECK(*static_cast<BYTE*>(mapped.pData) == (step % 2) * 255);
        context->Unmap(staging.Get(), 0);
    }
    std::printf("Passed %s pacing, single frame and readback checks.\n", software ? "software" : "hardware");
    return 0;
}

int main()
{
    MSG message{};
    PeekMessageW(&message, nullptr, 0, 0, PM_NOREMOVE);
    Microsoft::WRL::Wrappers::Event event(CreateEventW(nullptr, FALSE, FALSE, nullptr));
    CHECK(event.IsValid());
    CHECK(PostThreadMessageW(GetCurrentThreadId(), WM_APP, 0, 0));
    CHECK(star::WaitForGraphics(event.Get(), steady_clock::now() + seconds(1)) == S_FALSE);
    const auto expired = steady_clock::now() - seconds(1);
    CHECK(star::WaitForGraphics(event.Get(), expired) == HRESULT_FROM_WIN32(ERROR_TIMEOUT));
    CHECK(PeekMessageW(&message, nullptr, WM_APP, WM_APP, PM_REMOVE));
    CHECK(SetEvent(event.Get()));
    CHECK(star::WaitForGraphics(event.Get(), expired) == S_OK);
    CHECK(star::WaitForGraphics(event.Get(), steady_clock::now() + milliseconds(5)) == HRESULT_FROM_WIN32(ERROR_TIMEOUT));
    std::puts("Passed input wake, timeout and late signal checks.");
    std::printf("Dev Kit protection %s on this computer.\n", star::IsDevKit2023() ? "enabled" : "inactive");
    CHECK(CheckDevice(true) == 0);
    CHECK(CheckDevice(false) == 0);
}
