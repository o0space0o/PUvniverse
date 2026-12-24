#pragma once

#include <windows.h>
#include <memory>
#include <string>

namespace star
{
    class DesktopGame
    {
    public:
        static constexpr UINT Notify = WM_APP + 45;
        enum Event { prepared = 1, ready, returnToFlight, failed, fullscreen, maximize, minimize, closeWindow, github, support, playState };
        bool Prepare(HWND window, int models);
        bool Leave();
        bool Park();
        bool Exists() const { return bool(state_); }
        bool Current(LPARAM session) const { return state_ && session == session_; }
        bool Prepared() const;
        bool Begin(const std::wstring& configuration);
        bool Ready() const;
        bool Playing() const;
        bool Paused() const;
        bool Typing() const;
        float MenuOpacity() const;
        float Bank() const;
        bool TakeTurn(float& yaw, float& pitch);
        bool Mouse(UINT message, WPARAM wParam, LPARAM lParam);
        bool CanSync() const;
        bool PanelBusy() const;
        void Sync(const std::wstring& json);
        void Close();
        void Resize();
        void ParentMoved();
        void MemoryCeiling(int level);

    private:
        struct State;
        std::shared_ptr<State> state_;
        LPARAM session_ = 0;
    };
}
