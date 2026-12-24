#pragma once

#include "Graphics.h"
#include "Chillzone.h"
#include "Camera.h"
#include "Music.h"
#include "Music packs.h"
#include "Video.h"

#include <d2d1.h>
#include <dwrite.h>
#include <wrl/client.h>

#include <algorithm>
#include <cstdint>
#include <iterator>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace star
{
    enum UiAction : uint32_t
    {
        uiActionNone = 0,
        uiActionResetView = 1u << 0,
        uiActionRenderStill = 1u << 1,
        uiActionMinimize = 1u << 2,
        uiActionMaximize = 1u << 3,
        uiActionClose = 1u << 4,
        uiActionGitHub = 1u << 5,
        uiActionSupport = 1u << 6,
        uiActionBinaryStar = 1u << 7,
        uiActionBlackHole = 1u << 8,
        uiActionNewSky=512, uiActionSaveSky=1024, uiActionLoadSky=2048, uiActionVideo=4096, uiActionPreview=8192,
        uiActionRecordGuide=16384, uiActionGames=32768, uiActionOpenPacks=65536, uiActionGeneratePreviews=131072
    };

    struct UiFrame
    {
        uint32_t pixelWidth = 0;
        uint32_t pixelHeight = 0;
        float dpiScale = 1.0f;
        bool fullscreen = false;
        bool maximized = false;
        FlightInput flightInput;
        bool looking = false;
    };

    struct ElectronMotion
    {
        double musicTime_ = 0.0;
        double electronFlow_ = 0.0;
        double electronTurn_ = 0.0;
        float electronBeat_ = 0.0f;
        std::array<float, 6> electronSoft_{}; // bass, mids, treble, level, brightness, stereo width
        std::array<float, 16> electronFrame_{};
        void Advance(float delta,const Music& music_,bool particleMotion_,const Settings& s);
    };

    class Interface
    {
    public:
        bool Initialize(HWND window, Graphics& graphics, std::wstring& error);
        bool Guiding() const { return beforeTour_.has_value(); }
        bool Inspecting() const { return asteroid_.open || asteroid_.shown; }
        void EndGuide(Settings&,bool immediate=false);
        void UpdateGuide(Settings&,float dt);
        bool GuidePaused() const { return Guiding() && holdTour_ && !recordingScene_; }
        bool Typing() const { return gamesPlaying_ || Guiding() || editing_>=0 || chillzone_.Typing() || Viewing() || quick_ || drag_.side>=0 || keyFocus_; }
        bool Viewing() const { return !gamesOverlay_ && !Inspecting() && !Guiding() && showingRoom_ && chillzone_.Viewing(); }
        bool Picking() const { return chillzone_.Picking(); }
        bool PickerInput(UINT message, WPARAM key, LPARAM coordinates);
        void ParentMoved() { chillzone_.ParentMoved(); }
        void OpenQuick(float x,float y,const Settings&,bool keyboard=false);
        void PrepareLocalResources(bool panels) {
            musicPacks_.Refresh();
            waitingForCatalog_=true;
            if (panels) {
                chillzone_.Prepare(window_);
                lesson_.Prepare(window_, -1);
            }
        }
        bool PreparingLocalResources() const {
            return chillzone_.Preparing() || lesson_.Preparing();
        }
        void ReleaseIdlePanels() {
            chillzone_.ReleaseIdle();
            lesson_.ReleaseIdle();
        }
        void StartMusic() {
            if (waitingForCatalog_) playAfterSync_=true;
            else if (music_.Count()) music_.Play();
        }
        void SetGamesOverlay(bool visible, bool playing);
        bool GamesFolded() const { return gamesOverlay_ && menuPhase_ >= 1.f; }
        void SetGamesOpacity(float opacity)
        {
            if (gamesOverlay_ && opacity < 1.f && capturedId_) CancelCapture();
            gamesOpacity_ = gamesOverlay_ ? std::clamp(opacity, 0.f, 1.f) : 1.f;
        }
        void SetGamesLoading(bool loading) { gamesLoading_ = loading; }
        void BeginPreviews(const Settings&,const Camera&,const Universe&,double,bool);
        void BeginGuideClip(Settings&,const Camera&,const Universe&,double,bool);
        bool ParticleMotionEnabled() const { return particleMotion_; }
        bool ExportActive() const { return movie_.worker.valid() || clip_.Active(); }
        void BeginMovie(const Settings&,const Camera&,const Universe&,double,bool,bool);
        bool MusicPlaying() const { return music_.Playing(); }
        void UpdateBackgroundMusic() { music_.Update(0.08f, false); }
        bool HandleText(UINT message, WPARAM key, Settings&, bool repeated);
        bool PanelMouse(UINT message, WPARAM keys, LPARAM coordinates);
        void ReleaseTarget();
        void Shutdown();

        void Draw(Graphics& graphics, Settings& settings, const UiFrame& frame, float deltaTime);

        void OnMouseMove(float dipX, float dipY, Settings& settings);
        void OnMouseLeave();
        void CancelCapture();
        bool OnMouseDown(float dipX, float dipY, Settings& settings);
        bool OnMouseUp(float dipX, float dipY, Settings& settings);
        bool OnMouseWheel(float dipX, float dipY, int wheelDelta, Settings& settings);

        bool IsOverChrome(float dipX, float dipY) const;
        bool IsTitleBarButtonAt(float dipX, float dipY) const;
        bool IsGamesButtonAt(float dipX, float dipY) const { return HitTestWidget(dipX, dipY) == kIdMiniGames; }
        bool TitleBarVisible() const { return titleBarVisible_ && gamesOpacity_ >= 1.f; }
        bool WantsHandCursor() const;
        bool WaitingForContent() const;

        uint32_t ConsumeActions();
        static constexpr auto kHiddenHint = L"Interface hidden · press Tab to show";
        void ShowToast(const std::wstring& text, bool success);

    private:
        enum class WidgetType { none, button, slider, segmented, toggle, primaryButton };

        struct Widget
        {
            int id = 0;
            WidgetType type = WidgetType::none;
            D2D1_RECT_F rect{};
            int segments = 0;
        };

        struct ControlOrbit
        {
            D2D1_POINT_2F from{};
            D2D1_POINT_2F to{};
            float age = 1.0f;
            bool warm = false;
        };

        static constexpr int kIdClose = 1;
        static constexpr int kIdMaximize = 2;
        static constexpr int kIdMinimize = 3;
        static constexpr int kIdHideInterface = 4;
        static constexpr int kIdTitleStill = 5;
        static constexpr int kIdGitHub = 6;
        static constexpr int kIdSupport = 7;
        static constexpr int kIdChillzone = 8;
        static constexpr int kIdUniverse = 9;
        static constexpr int kIdAutoFlight = 10;
        static constexpr int kIdPause = 11;
        static constexpr int kIdResetView = 12;
        static constexpr int kIdBinaryStar = 13;
        static constexpr int kIdBlackHole = 14;
        static constexpr int kIdMiniGames = 16;
        static constexpr int kIdQuality = 21;
        static constexpr int kQualityCount = int(Quality::count);
        static constexpr bool IsQuality(int id) { return id >= kIdQuality && id < kIdQuality + kQualityCount; }
        static constexpr int kIdSpeed = 30;
        static constexpr int kIdFieldOfView = 31;
        static constexpr int kIdDensity = 40;
        static constexpr int kIdStars = 41;
        static constexpr int kIdRenderStill = 50;
        static constexpr int kIdMusicPrevious = 61;
        static constexpr int kIdMusicPlay = 62;
        static constexpr int kIdMusicNext = 63;
        static constexpr int kIdMusicMute = 64;
        static constexpr int kIdMusicRepeat = 65;
        static constexpr int kIdMusicSeek = 66;
        static constexpr int kIdMusicVolume = 67;

        enum AsteroidControl {
            kAsteroidPrevious = 80, kAsteroidNext, kAsteroidRotate,
            kAsteroidImpact, kAsteroidReturn, kAsteroidDrag,
            kGameLibrary, kGameInspect, kGameSettings, kGameSearch,
            kGameSelect, kGameAuto, kGameRotation, kGameZoom, kGameImpactSpeed,
            kGameReset, kGameResult = 720
        };
        struct GameResult {
            const wchar_t* name;
            int page, focus;
            const wchar_t* alias = L"";
            bool Matches(const std::wstring& query) const;
        };
        static constexpr GameResult gameResults[] = {
            {L"Library",0,kGameSelect},
            {L"Shoot the asteroid",1,kAsteroidPrevious,L"Inspect Previous Next Pause Rotate"},
            {L"Test impact",1,kAsteroidImpact},
            {L"Auto rotation",2,kGameAuto,L"Settings"},
            {L"Rotation speed",2,kGameRotation},
            {L"Zoom",2,kGameZoom},
            {L"Impact speed",2,kGameImpactSpeed},
            {L"Reset controls",2,kGameReset}
        };
        static constexpr bool IsGameControl(int id) {
            return (id>=kAsteroidPrevious && id<=kGameReset) ||
                   (id>=kGameResult && id<kGameResult+int(std::size(gameResults)));
        }
        // Inspection is local to the interface. It never replaces the live camera,
        // saved environment, playback queue or the user's menu positions.
        struct AsteroidView {
            bool open = false, shown = false, transferring = false, rotating = true;
            int model = 0, target = 0, page = 1, nextPage = 1, fromPage = 1, focus = 0;
            float travel = 1, visibility = 1, impact = -1, rotationSpeed = 1, impactSpeed = 1;
            float yaw = .32f, pitch = -.16f, zoom = 1;
            D2D1_RECT_F stage{};
            std::wstring query;
            bool pendingImpact = false;
            bool ImpactActive() const { return pendingImpact || impact >= 0; }
            void CancelImpact() { pendingImpact = false; impact = -1; }
        } asteroid_;
        void DrawGamepad(ID2D1RenderTarget*, float x, float y, D2D1_COLOR_F);
        bool CanInspect();
        void CloseInspection(bool immediate = false);
        void AsteroidAction(int id, Settings&);
        void ZoomAsteroid(float steps);
        bool AsteroidKey(WPARAM key, bool repeated, Settings&);
        void UpdateInspection(const Settings&, float delta);
        void DrawAsteroid(MenuTravel&, ID2D1RenderTarget*, bool hidden);
        void DrawInspection(ID2D1RenderTarget*, MenuTravel&, const Settings&, float delta);

        static constexpr float kTitleBarHeight = 48.0f;
        static constexpr float kCorner = 16.0f;
        static constexpr float kChromeInset = 16.0f;
        static constexpr float kLeftWidth = 292.0f;
        static constexpr float kFlightPanelHeight = 452.0f;
        static constexpr float kUniversePanelHeight = 507.0f;
        static constexpr int gripId=70, quickId=700, pageId=670, pageStride=6;
        struct Dock {
            D2D1_RECT_F bounds{}, content{};
            float dx=0,dy=0;
        } docks_[2];
        struct Drag {
            int side=-1;
            float x{},y{},ox{},oy{},dx{},dy{};
            ULONGLONG start{};
            bool held=false;
        } drag_;
        float GutterX() const {return std::max(0.f,(viewWidth_-1536.f)*.5f);}
        float GutterY() const {return std::max(0.f,(viewHeight_-960.f)*.5f);}
        bool quick_=false,gridShown_=false;
        int quickIndex_=0,keyFocus_=0,aimed_=0;
        float aimTime_=0, demoMove_=0;
        D2D1_RECT_F quickBounds_{};
        Microsoft::WRL::ComPtr<ID2D1BitmapBrush> smoke_;
        Microsoft::WRL::ComPtr<ID2D1Bitmap> shades_[2];
        void MoveDock(int side, float width, float height, float dx=0,float dy=0,bool resist=false);
        void PanelGlass(ID2D1RenderTarget*,int,float,float);
        void Smoke(ID2D1RenderTarget*,D2D1_RECT_F,float,float,ID2D1Bitmap* mask=nullptr);
        void DrawGrip(ID2D1RenderTarget*,int,float);
        void DrawQuick(ID2D1RenderTarget*,const Settings&);
        void DrawPermission(ID2D1RenderTarget*);
        D2D1_RECT_F permissionButtons_[2]{};
        int permissionHot_ = -1, permissionDown_ = -1, permissionFocus_ = 0;
        void RunQuick(int,Settings&);
        void DrawTargets(ID2D1RenderTarget*,float,float,float,float);
        bool NavigateKey(WPARAM,Settings&);
        void TurnList(int);
        void ReadPlaylists();

        struct Navigation {
            int page = 0, target = 0, slot = 0;
            int leaf[10]{}, nextLeaf=0, count=1, resultOffset=0;
            std::wstring query, indexedQuery;
            struct Match { std::wstring label; int destination, sheet, album=-1, song=-1; };
            std::vector<Match> matches;
            float elapsed = 1;
            bool returning = false;
            int level=0, link=0, destination=0;
            int nextAlbum=-1, nextSong=-1;
            bool swapped=true;
        } navigation_[2];
        static constexpr int kIdGuide=15;
        std::optional<Settings> beforeTour_;
        Navigation restoreMenu_[2];
        Chillzone lesson_;
        int tourStep_=0, demoRoom_=-2;
        float tourTime_=0;
        bool holdTour_=false, startingGuide_=false;
        int pendingStep_=-1;
        float returnTime_=0, returnWave_=0, guideWave_=0;
        float transferPhase_=0;
        int transferSides_=0;
        Settings GuideDefaults(const Settings&) const;
        void Visit(int,Settings&);
        void EnterStep(int,Settings&);
        void ApplyLesson(Settings&,float wave);
        void GuideTravel(MenuTravel&,bool room);
        int RequestedStep() const { return pendingStep_>=0 ? pendingStep_ : tourStep_; }
        void DrawGuide(Graphics&,ID2D1RenderTarget*,Settings&,float);
        std::optional<Settings> lastColors_;
        int editing_=-1, listStart_=0, channel_=0;
        int savedStart_=0;
        bool listsRead_=false;
        std::vector<std::wstring> lists_;
        std::wstring savedName_;
        std::wstring hex_, listName_=L"My playlist";
        void Navigate(int side,int page,int leaf);
        void DrawLibrary(Graphics&,ID2D1RenderTarget*,float,float,float,float,int);
        void DrawColors(Graphics&,ID2D1RenderTarget*,const Settings&,float,float,float);
        void PickColor(float,float,const Widget&,Settings&);
        static constexpr int portalId = 100, optionId = 200;
        bool DrawPage(Graphics&, ID2D1RenderTarget*, const Settings&, const UiFrame&, float, int, MenuTravel&);
        void DrawDeck(ID2D1RenderTarget*, const Settings&, MenuTravel&, int side, float height, bool games=false);
        void DrawTools(Graphics&, ID2D1RenderTarget*, const Settings&, const UiFrame&, float, int, float, float, float);
        void ToolAction(int, Settings&);
        // Layout and widgets
        void ClearTargetCacheIfNeeded(ID2D1RenderTarget* target);
        void BeginFrame(const UiFrame& frame, const Settings& settings);
        void DrawTitleBar(ID2D1RenderTarget* rt, const Settings& settings, float deltaTime);
        void DrawFlightPanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, const UiFrame& frame, float deltaTime);
        void DrawFlightGuide(ID2D1RenderTarget* rt, float x, float y, float width, const UiFrame& frame, float opacity);
        void DrawUniversePanel(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, float deltaTime);
        static float MusicOrbitSize(float height);
        D2D1_RECT_F DrawMusic(ID2D1RenderTarget* rt, float deltaTime);
        void DrawToast(ID2D1RenderTarget* rt, float deltaTime, const Settings& settings);
        void DrawTooltip(Graphics& graphics, ID2D1RenderTarget* rt, float opacity);
        void DrawControlOrbit(ID2D1RenderTarget* rt, float deltaTime);
        void StartControlOrbit(D2D1_POINT_2F from, D2D1_POINT_2F to, bool warm);

        // Widgets
        void AddWidget(int id, WidgetType type, const D2D1_RECT_F& rect);
        int HitTestWidget(float x, float y) const;
        const Widget* FindWidget(int id) const;
        void DrawSlider(Graphics& graphics, ID2D1RenderTarget* rt, const Settings& settings, int id, float x, float y, float width,
            const wchar_t* label, const std::wstring& valueText, float normalized, bool accentWarm);
        void DrawQuality(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, const Settings& settings, float deltaTime);
        void DrawSegmented(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* const* labels, int count, int selected, float deltaTime, float opacity, bool active=true);
        void DrawToggle(Graphics& graphics, ID2D1RenderTarget* rt, int id, float x, float y, float width, const wchar_t* label, bool enabled, float deltaTime, float opacity);
        void DrawButton(Graphics& graphics, ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const wchar_t* label, bool primary, int icon, float opacity);
        static constexpr float kDustSteps = 20.0f;
        static constexpr float kFlybySteps = 200.0f;
        static bool IsOption(int id, float Settings::*member);
        static bool IsDustSlider(int id) { return IsOption(id,&Settings::dust); }
        static bool IsFlybySlider(int id);
        static float DustValue(float normalized);
        void ApplySliderFromX(const Widget& widget, float x, Settings& settings);
        void MoveSlider(const Widget& widget, float value, Settings& settings);
        float GetSliderNormalized(int id, const Settings& settings) const;
        void SetSliderNormalized(int id, float t, Settings& settings);
        void ActivateButton(int id, Settings& settings);
        void ActivateToggle(int id, Settings& settings);
        void SelectSegmentAt(const Widget& widget, float x, Settings& settings);
        static int SegmentIndex(float x, const D2D1_RECT_F& rect, int count);
        void SelectSegment(const Widget& widget, int index, Settings& settings);
        float Animate(int id, float target, float deltaTime);
        enum class MenuGlyph {
            none, play, pause, note, pulse, plus, up, down, remove, shuffle, save, importFile, exportFile,
            reset, edit, duplicate, folder, back, download, camera, star, wave, target, layers,
            equalizer, queued, confirm, forward
        };
        MenuGlyph ButtonGlyph(int id) const;
        void DrawMenuGlyph(ID2D1RenderTarget*, MenuGlyph, float x, float y, float hot, int id, uint32_t accent = 0);
        void DrawAlbumRecord(ID2D1RenderTarget*, float x, float y, int album, uint32_t accent, float hot);
        void DrawButtonParticles(ID2D1RenderTarget*, D2D1_RECT_F, int id, float hot, float opacity);
        float buttonStep_ = 0;
        float HoverAmount(int id) const;

        // Drawing helpers
        ID2D1SolidColorBrush* Brush(ID2D1RenderTarget* rt, const D2D1_COLOR_F& color);
        ID2D1SolidColorBrush* ColorBrush(ID2D1RenderTarget* rt, uint32_t rgb, float alpha = 1.0f);
        void FillRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color);
        void StrokeRounded(ID2D1RenderTarget* rt, const D2D1_RECT_F& rect, float radius, const D2D1_COLOR_F& color, float width = 1.0f);
        void DrawSeparator(ID2D1RenderTarget* rt, float x0, float x1, float y);
        void DrawText(ID2D1RenderTarget* rt, const wchar_t* text, IDWriteTextFormat* format, const D2D1_RECT_F& rect, uint32_t rgb, float alpha = 1.0f);
        void DrawOutlinedText(ID2D1RenderTarget*, IDWriteTextLayout*, D2D1_POINT_2F origin, uint32_t rgb, float alpha, float radius);
        // Plain labels only. Trimmed filenames and spaced repeat labels own their layouts.
        struct LabelLayout {
            std::wstring text;
            IDWriteTextFormat* format = nullptr;
            float width = 0, height = 0;
            Microsoft::WRL::ComPtr<IDWriteTextLayout> layout;
        };
        std::array<LabelLayout, 96> labels_{};
        size_t nextLabel_ = 0;
        Microsoft::WRL::ComPtr<IDWriteTextLayout> LayoutText(Graphics& graphics, std::wstring_view text,
            IDWriteTextFormat* format, float width, float height);
        void MeasureText(Graphics& graphics, const wchar_t* text, IDWriteTextFormat* format, float maxWidth, float& width, float& height);

        // Vector artwork
        void DrawBrandMark(ID2D1RenderTarget* rt, float x, float y, float size);
        void DrawSparkle(ID2D1RenderTarget* rt, float cx, float cy, float outer, float inner, const D2D1_COLOR_F& color, float rotation = 0.0f);
        void DrawWindowIcon(ID2D1RenderTarget* rt, int id, const D2D1_RECT_F& rect, const D2D1_COLOR_F& color);
        void DrawActionIcon(ID2D1RenderTarget* rt, int icon, float cx, float cy, const D2D1_COLOR_F& color);
        void DrawEyeIcon(ID2D1RenderTarget* rt, float cx, float cy, bool open, const D2D1_COLOR_F& color);

        // State
        HWND window_ = nullptr;
        Chillzone chillzone_;
        Video movie_;
        GuideCapture clip_;
        friend class GuideCapture;
        bool recordingScene_=false, lessonReady_=false, animateLessonChange_=false;
        Music music_;
        MusicPacks musicPacks_;
        enum VideoControl { showMenus=482, runGuide, previewImages, previewVideos, generatePreviews };
        enum PackControl { packBrowse=500,packDownload=532,packBack=564,songDownload=565,packSupport=596,packFolder };
        bool waitingForCatalog_=false,playAfterSync_=false;
        int packPage_=0,trackPage_=0;
        int PackTrackPageSize(int album) const { return musicPacks_.CanSupport(album) ? 5 : 6; }
        int PackPages() const {
            const int size = PackTrackPageSize(album_);
            return album_ < 0 ? (musicPacks_.Count()+3)/4 : (musicPacks_.Tracks(album_)+size-1)/size;
        }
        int album_ = -1, songFocus_ = -1, confirmPack_ = -1;
        ULONGLONG confirmUntil_ = 0;
        void RefreshSearch(int side);
        void OpenResult(int side, const Navigation::Match& item);
        void PackAction(int id);
        void DrawPacks(Graphics&, ID2D1RenderTarget*, float, float, float, float);
        float musicScrub_ = 0.0f;
        ElectronMotion orbit_;
        bool showingRoom_ = false;
        bool wantRoom_ = false;
        float menuPhase_ = 0.0f;
        Graphics* graphics_ = nullptr;
        ID2D1RenderTarget* cachedTarget_ = nullptr;
        std::unordered_map<uint32_t, Microsoft::WRL::ComPtr<ID2D1SolidColorBrush>> brushes_;
        Microsoft::WRL::ComPtr<ID2D1StrokeStyle> roundStroke_;

        Microsoft::WRL::ComPtr<IDWriteTextFormat> brandFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> panelTitleFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> labelFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> valueFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> smallFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> keyFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> segmentFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> buttonFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> ghostFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> toastFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextFormat> tooltipFormat_;
        Microsoft::WRL::ComPtr<IDWriteTextLayout> repeatLabels_[3];

        std::vector<Widget> widgets_;
        std::vector<D2D1_RECT_F> chromeRects_;
        std::unordered_map<int, float> animations_;

        float viewWidth_ = 1600.0f;
        float viewHeight_ = 940.0f;
        float dpiScale_ = 1.0f;
        float pointX_ = -1000.0f;
        float pointY_ = -1000.0f;
        float particleTime_ = 0.0f;
        bool particleMotion_ = true;
        ControlOrbit controlOrbit_;
        bool fullscreen_ = false;
        bool maximized_ = false;
        bool titleBarVisible_ = true;
        bool gamesLoading_ = false;
        bool gamesOverlay_ = false;
        bool gamesPlaying_ = false;
        float gamesOpacity_ = 1.f;

        int dustWheelDelta_ = 0;
        int hotId_ = 0;
        int capturedId_ = 0;
        int hotTitleId_ = 0;
        float hotTitleSeconds_ = 0.0f;
        D2D1_RECT_F hotTitleRect_{};
        const wchar_t* hotTitleText_ = L"";
        bool tooltipActive_ = false;

        uint32_t pendingActions_ = 0;

        std::wstring toastText_;
        bool toastSuccess_ = true;
        float toastRemaining_ = 0.0f;
        float toastDuration_ = 3.6f;
    };
}
