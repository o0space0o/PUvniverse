#pragma once

#include <d2d1.h>
#include <memory>

namespace star
{
    class Chillzone
    {
    public:
        void Open(HWND window);
        void Close();
        void Shutdown();
        void ReleaseTarget();
        bool Draw(ID2D1RenderTarget* target, D2D1_RECT_F bounds, float scale, float opacity);
        bool Mouse(UINT message, WPARAM keys, LPARAM coordinates);
        bool Typing() const;
        D2D1_ROUNDED_RECT VideoPreview() const;
        bool Failed() const;

    private:
        struct State;
        std::shared_ptr<State> state_;
    };
}
