#include "Interface.h"

namespace star
{
    void Interface::DrawGamepad(ID2D1RenderTarget* rt, float x, float y, D2D1_COLOR_F color)
    {
        auto* pen = Brush(rt, color);
        if (!pen) return;
        constexpr D2D1_POINT_2F edge[] = {
            {-3,-5}, {-6,-6}, {-8,-5}, {-10,1}, {-10,5}, {-9,6.5f}, {-7,6.5f}, {-4,3.5f},
            {4,3.5f}, {7,6.5f}, {9,6.5f}, {10,5}, {10,1}, {8,-5}, {6,-6}, {3,-5}
        };
        auto line = [&](D2D1_POINT_2F a, D2D1_POINT_2F b) {
            rt->DrawLine({x+a.x,y+a.y}, {x+b.x,y+b.y}, pen, 1.4f, roundStroke_.Get());
        };
        auto last = edge[std::size(edge)-1];
        for (auto p : edge) { line(last, p); last = p; }
        line({-6.6f,-.6f},{-2.6f,-.6f});
        line({-4.6f,-2.6f},{-4.6f,1.4f});
        rt->FillEllipse({{x+3.4f,y+.4f},1,1}, pen);
        rt->FillEllipse({{x+6,y-1.8f},1,1}, pen);
    }

    bool Interface::CanOpenGames()
    {
        if (Guiding() || startingGuide_ || recordingScene_ || Picking() || chillzone_.Viewing()) return false;
        if (ExportActive()) ShowToast(L"Finish the current export first", false);
        else if (chillzone_.LocalCapture() == Chillzone::Capture::pending)
            ShowToast(L"Finish the open request first", false);
        else if (chillzone_.LocalCapture() == Chillzone::Capture::sharing)
            ShowToast(L"Stop sharing your microphone or video before opening Games", false);
        else return true;
        return false;
    }

    void Interface::SetGamesOverlay(bool visible, bool playing)
    {
        gamesLoading_ = false;
        if (!visible || !gamesOverlay_) gamesOpacity_ = 1.f;
        playing = visible && playing;
        if (gamesOverlay_ == visible && gamesPlaying_ == playing) return;

        if (visible != gamesOverlay_) {
            // Fold only the native right deck. WebView2 animates the Games panel.
            if (visible) {
                chillzone_.Retract();
                wantRoom_ = false;
                if (!showingRoom_ || menuPhase_ >= 1.f) {
                    showingRoom_ = false;
                    chillzone_.Close();
                }
            } else if (menuPhase_ >= 1.f) {
                showingRoom_ = wantRoom_;
            }
        }
        gamesOverlay_ = visible;
        gamesPlaying_ = playing;
        controlOrbit_.age = 1.f;
        if (playing) {
            menuPhase_ = 1.f;
            wantRoom_ = showingRoom_ = gridShown_ = false;
            chillzone_.Close();
            CancelCapture();
            quick_ = titleBarVisible_ = false;
            keyFocus_ = 0;
            editing_ = -1;
            widgets_.clear();
            chromeRects_.clear();
        }
    }
}
