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
        enum class Action { acquire, add };
        static constexpr int Count = 4;
        struct Result {
            std::wstring message;
            std::vector<Music::Entry> tracks;
            bool success = false;
        };

        MusicPacks();
        ~MusicPacks();
        bool Busy() const { return bool(job_); }
        bool Ready(int index, int song = -1) const;
        void Refresh();
        bool Start(HWND window, int index, Action action, int song = -1);
        int Active() const;
        int ActiveSong() const;
        int Progress() const;
        bool Finish(Result& result);
        static const wchar_t* Title(int index);
        static int Tracks(int index);
        static int Bytes(int index, int song = -1);
        static const wchar_t* SongTitle(int index, int song);
        static bool InQueue(int index, const Music& music, int song = -1);

    private:
        struct Work;
        std::shared_ptr<Work> job_;
        std::array<unsigned, Count> ready_{};
    };
}
