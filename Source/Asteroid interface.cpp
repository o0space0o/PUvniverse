#include "Interface.h"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <shlwapi.h>

namespace star
{
    namespace
    {
        constexpr const wchar_t* specimens[] = {
            L"Basalt ridge", L"Iron shard", L"Cinder shelf",
            L"Split crown", L"Frost vein"
        };

        float Ease(float t) { return t * t * (3.f - 2.f * t); }
    }

    bool Interface::GameResult::Matches(const std::wstring& query) const
    {
        return StrStrIW(name,query.c_str()) || StrStrIW(alias,query.c_str());
    }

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

    bool Interface::CanInspect()
    {
        if (Guiding() || startingGuide_ || recordingScene_ || Picking() || chillzone_.Viewing()) return false;
        if (ExportActive()) ShowToast(L"Finish the current export first", false);
        else if (chillzone_.LocalCapture() == Chillzone::Capture::pending)
            ShowToast(L"Finish the open request first", false);
        else if (chillzone_.LocalCapture() == Chillzone::Capture::sharing)
            ShowToast(L"Stop sharing your microphone or video before inspecting an asteroid", false);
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
            // Fold only the native right deck. The Games surface owns its own arrival.
            // Games owns its own icon. Native decks keep their original docks.
            asteroid_.transferring = false;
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

    void Interface::CloseInspection(bool immediate)
    {
        auto& a = asteroid_;
        a.open = false;
        a.CancelImpact();
        a.focus = 0;
        a.transferring = !immediate;
        if (immediate) {
            a.shown = false;
            menuPhase_ = 0;
        }
        if (editing_ == 4) editing_ = -1;
        if (IsGameControl(keyFocus_)) keyFocus_ = kIdMiniGames;
        if (IsGameControl(capturedId_)) capturedId_ = 0;
        if (IsGameControl(hotId_)) hotId_ = 0;
        controlOrbit_.age = 1;
    }

    void Interface::AsteroidAction(int id, Settings& s)
    {
        auto& a = asteroid_;
        if (id == kIdMiniGames && (gamesOverlay_ || gamesLoading_)) {
            pendingActions_ |= uiActionGames;
            return;
        }
        if (id == kAsteroidReturn || (id == kIdMiniGames && a.open)) {
            s.hideInterface = false;
            CloseInspection();
            return;
        }
        if (id == kIdMiniGames) {
            if (!CanInspect()) return;
            s.hideInterface = false;
            quick_ = false;
            editing_ = -1;
            pendingActions_ |= uiActionGames;
            return;
        }
        if (!a.open || !a.shown || menuPhase_ || a.travel < 1) return;
        if (id == kGameSearch) { a.CancelImpact(); editing_ = 4; return; }
        if (id == kGameSelect) { id = kGameInspect; a.focus = kAsteroidPrevious; }
        if (id >= kGameResult && id < kGameResult+int(std::size(gameResults))) {
            const auto& result = gameResults[id-kGameResult];
            id = kGameLibrary + result.page;
            a.focus = result.focus;
        }
        if (id >= kGameLibrary && id <= kGameSettings) {
            editing_ = -1;
            a.nextPage = id-kGameLibrary;
            if (a.page != a.nextPage || !a.query.empty()) {
                a.fromPage = a.query.empty() ? a.page : 0;
                a.travel = 0;
                controlOrbit_.age = 1;
                a.CancelImpact();
            }
        } else if (id == kGameReset) {
            a.rotating = particleMotion_;
            a.CancelImpact();
            a.zoom = a.rotationSpeed = a.impactSpeed = 1;
        } else if (id == kAsteroidRotate) a.rotating = !a.rotating;
        else if (id == kAsteroidImpact) {
            if (!a.ImpactActive()) {
                if (capturedId_ == kAsteroidDrag) capturedId_ = 0;
                if (a.visibility == 1 && a.target == a.model) a.impact = 0;
                else a.pendingImpact = true;
            }
        } else if (id == kAsteroidPrevious || id == kAsteroidNext) {
            if (capturedId_ == kAsteroidDrag) capturedId_ = 0;
            a.CancelImpact();
            constexpr int count = int(std::size(specimens));
            a.target = (a.target + count + (id == kAsteroidNext ? 1 : -1)) % count;
        }
    }

    void Interface::ZoomAsteroid(float steps)
    {
        auto& a = asteroid_;
        if (a.open && a.shown && !menuPhase_ && a.travel>=1 && a.page && a.query.empty() && !a.ImpactActive())
            a.zoom = std::clamp(a.zoom * std::pow(1.1f,steps), .65f, 1.2f);
    }

    bool Interface::AsteroidKey(WPARAM key, bool repeated, Settings& s)
    {
        if (key == VK_ESCAPE) {
            if (!repeated) AsteroidAction(kAsteroidReturn,s);
            return true;
        }
        if (!asteroid_.open || !asteroid_.shown || menuPhase_ || asteroid_.travel<1) return false;
        if (keyFocus_ >= kGameLibrary && keyFocus_ <= kGameSettings &&
            (key == VK_LEFT || key == VK_RIGHT || key == VK_HOME || key == VK_END)) {
            if (!repeated) {
                const int to = key==VK_HOME ? 0 : key==VK_END ? 2 : (keyFocus_-kGameLibrary+(key==VK_LEFT ? 2 : 1))%3;
                AsteroidAction(kGameLibrary+to,s);
                asteroid_.focus=kGameLibrary+to;
            }
            return true;
        }
        if (!asteroid_.page || !asteroid_.query.empty() || GetKeyState(VK_CONTROL)<0 || GetKeyState(VK_MENU)<0)
            return false;
        if (keyFocus_ && keyFocus_ != kIdMiniGames &&
            (keyFocus_ < kAsteroidPrevious || keyFocus_ > kGameSettings)) return false;
        if (key == VK_LEFT || key == VK_RIGHT) {
            if (!repeated) AsteroidAction(key == VK_LEFT ? kAsteroidPrevious : kAsteroidNext,s);
            return true;
        }
        if (key == VK_OEM_PLUS || key == VK_ADD || key == VK_OEM_MINUS || key == VK_SUBTRACT) {
            ZoomAsteroid(key == VK_OEM_PLUS || key == VK_ADD ? 1.f : -1.f);
            return true;
        }
        return false;
    }

    void Interface::UpdateInspection(const Settings& s, float delta)
    {
        auto& a = asteroid_;
        // A permission request can arrive from the WebView after the title click.
        if (a.open && showingRoom_ && !CanInspect()) {
            wantRoom_ = true;
            CloseInspection(true);
            return;
        }
        if (!a.shown) return;
        const float pace = particleMotion_ && !s.hideInterface && !menuPhase_ ? s.portalSpeed : 0;
        if (a.travel < 1) {
            a.travel = pace ? std::min(1.f,a.travel + delta*pace/.70f) : 1;
            if (a.travel >= .5f) { a.page = a.nextPage; a.query.clear(); }
        }
        if (!a.page || !a.query.empty()) return;
        const float swap = pace ? delta * std::max(.5f,pace) / .20f : 1;
        if (a.model == a.target) a.visibility = std::min(1.f,a.visibility+swap);
        else {
            a.visibility = std::max(0.f,a.visibility-swap);
            if (!a.visibility) {
                a.model = a.target;
                a.yaw = .32f;
                a.pitch = -.16f;
                if (!pace) a.visibility = 1;
            }
        }
        // A quick click on Test impact during a model swap belongs to the new rock.
        if (a.pendingImpact) {
            if (a.visibility == 1 && a.target == a.model) {
                a.pendingImpact = false;
                a.impact = 0;
            }
        } else if (a.impact >= 0) {
            a.impact += delta * a.impactSpeed;
            if (a.impact >= 3.6f) a.impact = -1;
        } else if (a.rotating && capturedId_ != kAsteroidDrag)
            a.yaw = std::remainder(a.yaw + .15f*delta*a.rotationSpeed, 2*std::numbers::pi_v<float>);
    }

    void Interface::DrawAsteroid(MenuTravel& menu, ID2D1RenderTarget* rt, bool hidden)
    {
        auto& a = asteroid_;
        if (!a.page || !a.query.empty()) { a.stage = {}; return; }
        // The same live bounds govern rendering and interaction, even when Tab
        // hides the decks or the window moves to a display with a different DPI.
        a.stage = hidden
            ? D2D1::RectF(10,60,viewWidth_-10,viewHeight_-10)
            : D2D1::RectF(docks_[0].bounds.right+10,60,docks_[1].bounds.left-10,
                          viewHeight_-GutterY()-MusicOrbitSize(viewHeight_)-69);
        const auto bounds = a.stage;
        const float cx = (bounds.left+bounds.right)*.5f, cy = (bounds.top+bounds.bottom)*.5f;
        const float size = std::min({320.f,.4f*(bounds.right-bounds.left),.4f*(bounds.bottom-bounds.top)});
        if (size <= 0) { a.stage = {}; return; }
        float strength = (1-menuPhase_) * Ease(a.visibility);
        if (a.travel < 1 && (!a.fromPage || !a.nextPage)) strength *= Ease(std::abs(a.travel*2-1));
        const float radius = size * a.zoom * (.4f+.6f*strength);
        const float impact = a.impact >= 0 && !particleMotion_ ? 1.12f : a.impact;
        menu.asteroid = {cx,cy,radius,float(a.model),a.yaw,a.pitch,strength,impact};
        if (graphics_->AsteroidUnavailable())
            DrawText(rt,L"Asteroid preview unavailable",tooltipFormat_.Get(),
                {bounds.left,cy-16,bounds.right,cy+16},0xffd5bd);
    }

    void Interface::DrawInspection(ID2D1RenderTarget* rt, MenuTravel& menu, const Settings& s, float delta)
    {
        auto& a = asteroid_;
        const auto count = widgets_.size();
        DrawDeck(rt,s,menu,1,428,true);
        const auto& dock = docks_[1];
        const float l = dock.content.left, r = dock.content.right, width = r-l, mid = (l+r)*.5f;
        const float y = dock.bounds.top, opacity = s.overlayOpacity;
        const auto button = [&](int id, const wchar_t* name, D2D1_RECT_F rect) {
            DrawButton(*graphics_,rt,id,rect,name,false,0,opacity);
        };
        auto title = [&](const wchar_t* text, float center) {
            float w,h;
            MeasureText(*graphics_,text,panelTitleFormat_.Get(),width,w,h);
            DrawText(rt,text,panelTitleFormat_.Get(),{mid-w*.5f,center-14,r,center+14},0x7fe4ff);
        };
        if (!a.query.empty()) {
            int n=0;
            for (int i=0; i<int(std::size(gameResults)); ++i) {
                const auto& result=gameResults[i];
                if (!result.Matches(a.query)) continue;
                float top = y+137+34*n++;
                button(kGameResult+i,result.name,{l,top,r,top+29});
            }
            if (!n) DrawText(rt,L"No matching controls",labelFormat_.Get(),{l,y+137,r,y+167},0xa4b3ce);
        } else if (!a.page) {
            const D2D1_RECT_F card{l,y+137,r,y+213};
            AddWidget(kGameSelect,WidgetType::button,card);
            const bool hot = hotId_==kGameSelect || keyFocus_==kGameSelect;
            FillRounded(rt,card,10,D2D1::ColorF(0xffffff,(hot?.094f:.04f)*opacity));
            StrokeRounded(rt,card,10,D2D1::ColorF(0xffffff,hot?.19f:.086f));
            title(L"Shoot the asteroid",y+175);
        } else if (a.page==1) {
            title(L"Shoot the asteroid",y+151);
            const float cell = width*.28f, stride = width-cell;
            auto& portals = menu.portals[2];
            portals = {l+(cell-stride)*.5f,y+205,stride};
            for (int i=0;i<2;++i) {
                const int id=i?kAsteroidNext:kAsteroidPrevious;
                const float x=l+i*stride;
                const D2D1_RECT_F rect{x,y+180,x+cell,y+250};
                AddWidget(id,WidgetType::button,rect);
                const bool hot=hotId_==id || keyFocus_==id;
                if(hot) {
                    portals.hot=float(i+1);
                    FillRounded(rt,rect,10,D2D1::ColorF(0x5395bb,.14f*opacity));
                }
                DrawText(rt,i?L"Next":L"Previous",segmentFormat_.Get(),{x,y+224,x+cell,y+244},hot?0x7fe4ff:0xc2d7f6);
            }
            DrawText(rt,specimens[a.model],buttonFormat_.Get(),{l+cell+2,y+193,r-cell-2,y+215},0xe9f3ff);
            wchar_t index[16];
            swprintf_s(index,L"%d / %d",a.model+1,int(std::size(specimens)));
            DrawText(rt,index,tooltipFormat_.Get(),{l+cell+2,y+214,r-cell-2,y+234},0xacbfdc);
            DrawText(rt,L"Drag to rotate · Scroll to zoom",tooltipFormat_.Get(),{l,y+264,r,y+284},0xacbfdc);
            button(kAsteroidRotate,a.rotating?L"Pause":L"Rotate",{l,y+299,mid-4,y+335});
            const D2D1_RECT_F impact{mid+4,y+299,r,y+335};
            button(kAsteroidImpact,L"Test impact",impact);
            StrokeRounded(rt,impact,10,D2D1::ColorF(0x7fe4ff,a.ImpactActive()?.94f:.22f));
            button(kAsteroidReturn,L"Return",{l,y+353,r,y+387});
        } else {
            DrawToggle(*graphics_,rt,kGameAuto,l,y+137,width,L"Auto rotation",a.rotating,delta,opacity);
            const auto slider = [&](int id, float offset, const wchar_t* label, float value) {
                wchar_t amount[24];
                if (id==kGameZoom) swprintf_s(amount,L"%.0f%%",value*100);
                else swprintf_s(amount,L"%.2f×",value);
                DrawSlider(*graphics_,rt,s,id,l,y+offset,width,label,amount,GetSliderNormalized(id,s),false);
            };
            slider(kGameRotation,180,L"Rotation speed",a.rotationSpeed);
            slider(kGameZoom,244,L"Zoom",a.zoom);
            slider(kGameImpactSpeed,308,L"Impact speed",a.impactSpeed);
            button(kGameReset,L"Reset controls",{l,y+380,r,y+412});
        }
        if (a.travel < 1) {
            auto& row=menu.portals[1];
            row.bounds={dock.bounds.left,y+119,dock.bounds.right,dock.bounds.bottom};
            row.well=row.x+(a.nextPage+.5f)*row.stride;
            row.phase=a.travel<.5f ? 2*a.travel : 2*a.travel-2;
            row.direction=a.nextPage<a.fromPage?-1.f:1.f;
            menu.portals[2]={};
            widgets_.resize(count);
        } else if (a.focus) {
            keyFocus_=a.focus;
            a.focus=0;
        }
    }
}
