#pragma once

#include <windows.h>
#include <array>
#include <memory>
#include <string>
#include <vector>

#include "Music.h"

namespace star
{
    class MusicPacks
    {
    public:
        enum class Action { acquire, restore, add };
        static constexpr int Count = 2;
        struct Result {
            std::wstring message;
            std::vector<Music::Entry> tracks;
            bool success = false;
        };

        MusicPacks();
        ~MusicPacks();
        static bool Preview();
        bool Available() const;
        bool Busy() const { return bool(job_); }
        bool Ready(int index) const { return ready_.at(index); }
        void Refresh();
        bool Start(HWND window, int index, Action action);
        int Active() const;
        int Progress() const;
        bool Finish(Result& result);
        static const wchar_t* Title(int index);

    private:
        struct Work;
        std::shared_ptr<Work> job_;
        std::array<bool, Count> ready_{};
    };
}
