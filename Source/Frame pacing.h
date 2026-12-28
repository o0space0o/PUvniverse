#pragma once

#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <wrl/wrappers/corewrappers.h>
#include <algorithm>
#include <chrono>

namespace star
{
    inline bool IsDevKit2023()
    {
        static const bool match = [] {
            const auto matches = [](const wchar_t* name, const wchar_t* expected) {
                wchar_t value[128]{};
                DWORD size = sizeof(value);
                return RegGetValueW(HKEY_LOCAL_MACHINE, L"HARDWARE\\DESCRIPTION\\System\\BIOS",
                    name, RRF_RT_REG_SZ, nullptr, value, &size) == ERROR_SUCCESS &&
                    CompareStringOrdinal(value, -1, expected, -1, TRUE) == CSTR_EQUAL;
            };
            return matches(L"SystemManufacturer", L"Microsoft Corporation") &&
                   matches(L"SystemProductName", L"Windows Dev Kit 2023");
        }();
        return match;
    }

    constexpr auto FrameRest(std::chrono::steady_clock::duration work)
    {
        return std::min(work / 4, std::chrono::steady_clock::duration(std::chrono::milliseconds(100)));
    }

    // Copies to CPU memory run on the live, movie and guide devices. Submit
    // the copy once and leave the driver between attempts to map it.
    inline HRESULT ReadPixels(ID3D11DeviceContext* context, ID3D11Texture2D* staging,
        D3D11_MAPPED_SUBRESOURCE& mapped, bool software)
    {
        if (!IsDevKit2023())
            return context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped);
        context->Flush();
        const auto deadline = GetTickCount64() + (software ? 30000 : 1500);
        for (;;)
        {
            const HRESULT result = context->Map(staging, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped);
            if (result != DXGI_ERROR_WAS_STILL_DRAWING) return result;
            if (GetTickCount64() >= deadline) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
            Sleep(2);
        }
    }

    // Test the same absolute deadline again after each wake for input.
    inline HRESULT WaitForGraphics(HANDLE event, std::chrono::steady_clock::time_point deadline)
    {
        using namespace std::chrono;
        const auto left = ceil<milliseconds>(deadline - steady_clock::now());
        const DWORD wait = left > milliseconds::zero() ? DWORD(left.count()) : 0;
        const DWORD result = MsgWaitForMultipleObjectsEx(1, &event, wait, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        if (result == WAIT_OBJECT_0) return S_OK;
        if (result == WAIT_FAILED) return HRESULT_FROM_WIN32(GetLastError());
        if (result == WAIT_OBJECT_0 + 1 && wait) return S_FALSE;
        // A modal dialog or sleep may have outlasted the deadline. Check
        // completion once more before declaring a stall.
        return WaitForSingleObject(event, 0) == WAIT_OBJECT_0 ? S_OK : HRESULT_FROM_WIN32(ERROR_TIMEOUT);
    }

    // Keep at most one live draw in flight on the Dev Kit. Waiting for the
    // display alone does not leave any idle time when drawing is already slow.
    class FramePacing
    {
        using Clock = std::chrono::steady_clock;
        using Milliseconds = std::chrono::milliseconds;
        Microsoft::WRL::Wrappers::Event complete_;
        Microsoft::WRL::ComPtr<IDXGIDevice2> queue_;
        Clock::time_point started_{}, deadline_{}, resume_{};
        Milliseconds timeout_{};

    public:
        bool Enabled() const { return queue_ != nullptr; }

        bool Start(ID3D11Device* device, bool software)
        {
            if (FAILED(device->QueryInterface(IID_PPV_ARGS(&queue_)))) return false;
            complete_.Attach(CreateEventW(nullptr, FALSE, FALSE, nullptr));
            if (!complete_.IsValid()) return false;
            timeout_ = Milliseconds(software ? 10000 : 1500);
            started_ = Clock::now();
            return Submit(); // Finish the atlas before drawing the opening.
        }

        bool Submit()
        {
            if (!Enabled()) return true;
            if (deadline_ != Clock::time_point{} || FAILED(queue_->EnqueueSetEvent(complete_.Get()))) return false;
            deadline_ = Clock::now() + timeout_;
            return true;
        }

        // S_FALSE returns to the outer message pump. Input does not extend
        // the deadline and no window procedure runs inside a draw call.
        HRESULT Wait(ID3D11Device* device)
        {
            if (deadline_ == Clock::time_point{}) return S_OK;
            const HRESULT result = WaitForGraphics(complete_.Get(), deadline_);
            if (result != S_OK) return result;
            deadline_ = {};
            const auto now = Clock::now();
            resume_ = now + FrameRest(now - started_);
            // Device removal also signals the completion event.
            return device->GetDeviceRemovedReason();
        }

        bool Begin(unsigned limit)
        {
            if (!Enabled()) return true;
            if (deadline_ != Clock::time_point{}) return false;
            const auto now = Clock::now();
            const auto next = std::max(resume_, started_ + std::chrono::nanoseconds(1000000000 / limit));
            if (now < next)
            {
                const auto wait = std::chrono::ceil<Milliseconds>(next - now);
                MsgWaitForMultipleObjectsEx(0, nullptr, DWORD(wait.count()), QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                return false;
            }
            started_ = now;
            return true;
        }
    };
}
