#pragma once

#include "Universe.h"
#include "Music.h"
#include <atomic>
#include <chrono>
#include <memory>
#include <optional>

namespace star
{
    struct FlightSnapshot
    {
        Camera camera;
        Universe universe;
        Settings settings;
        double time;
        std::wstring song;
    };

    class Interface;

    struct CapturePlan
    {
        std::vector<int> stills, lessons;
        std::optional<Music::Entry> track;
        bool preview=false;
        bool Batch() const { return !stills.empty() || (!track && lessons.size()>1); }
    };

    // The native guide is drawn on the UI thread, one fixed-time frame per
    // tick. The live window remains interactive for cancel and WebView events.
    class GuideCapture
    {
    public:
        GuideCapture();
        ~GuideCapture();
        void Start(Interface& owner, FlightSnapshot scene, const std::wstring& path, bool cpu, CapturePlan plan);
        std::wstring Status() const;
        bool SingleLesson() const;
        bool PreparingAudio() const;
        bool Active() const { return bool(state_); }
        float Progress() const;
        void Tick(Interface& owner);
        void Cancel();

    private:
        struct State;
        std::unique_ptr<State> state_;
    };

    class Video
    {
    public:
        static constexpr int rates[]={20,40,65};
        int selected=-1, quality=1;
        bool electron=true, opening=false, menus=false, guide=false;
        bool screenshots=true, videos=true;
        std::optional<FlightSnapshot> snapshot;
        std::atomic<int> completed{0}, total{0};
        std::atomic<bool> cancel{false};
        std::chrono::steady_clock::time_point started;
        std::future<std::wstring> worker;

        ~Video() { Stop(); }
        void Stop() {cancel=true;if(worker.valid()) worker.wait();}
        void Start(Music::Entry track, std::wstring path, bool preview, bool cpu);
    };
}
