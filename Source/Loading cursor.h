#pragma once

#include <windows.h>

namespace star
{
    // Windows animates this arrow even when the render thread is compiling
    // shaders or encoding a still. No extra frame, timer or input layer.
    inline HCURSOR LoadingCursor()
    {
        static HCURSOR cursor = LoadCursorW(nullptr, IDC_APPSTARTING);
        return cursor;
    }

    inline bool PointerOverClient(HWND window)
    {
        POINT point{};
        return window && GetCursorPos(&point) && WindowFromPoint(point) == window &&
            SendMessageW(window, WM_NCHITTEST, 0, MAKELPARAM(point.x, point.y)) == HTCLIENT;
    }

    // Only wrap synchronous work, after the file chooser has closed.
    class LoadingScope
    {
        HWND window_;
        HCURSOR previous_ = nullptr;
    public:
        explicit LoadingScope(HWND window) : window_(window)
        {
            if (GetCursor() && PointerOverClient(window_)) previous_ = SetCursor(LoadingCursor());
        }
        LoadingScope(const LoadingScope&) = delete;
        LoadingScope& operator=(const LoadingScope&) = delete;
        ~LoadingScope()
        {
            if (previous_ && GetCursor() == LoadingCursor() && PointerOverClient(window_)) SetCursor(previous_);
        }
    };
}
