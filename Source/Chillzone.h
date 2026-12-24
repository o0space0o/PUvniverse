#pragma once

#include "Graphics.h"
#include <memory>

namespace star
{
    class Chillzone
    {
    public:
        enum class Device { none, microphone, camera };
        enum class Capture { idle, pending, sharing };
        Capture LocalCapture() const;
        void Retract();
        bool Picking() const;
        Device Permission() const;
        void Answer(bool allow);
        void ParentMoved();
        void Prepare(HWND window, int demo=-2);
        bool Preparing() const;
        void ReleaseIdle();
        void Open(HWND window, int demo=-2);
        void Spread(bool on);
        void DemoTime(float seconds);
        void Close();
        void Shutdown();
        void ReleaseTarget();
        bool Draw(ID2D1RenderTarget* target, D2D1_RECT_F bounds, float scale, float opacity, float pace,
                  bool fullscreen=false, float flightRight=0, float rightInset=0);
        bool Grid() const;
        D2D1_RECT_F GridBounds() const;
        bool Viewing() const;
        D2D1_RECT_F Bounds() const;
        void ResetPosition();
        bool Key(WPARAM key);
        void Decorate(MenuTravel&) const;
        bool HitTest(float x, float y) const;
        bool Mouse(UINT message, WPARAM keys, LPARAM coordinates);
        bool Typing() const;
        bool Failed() const;

    private:
        struct State;
        std::shared_ptr<State> state_;
    };
}
