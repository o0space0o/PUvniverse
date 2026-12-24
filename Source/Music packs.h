#pragma once

#include <windows.h>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "Music.h"

namespace star
{
    class MusicPacks
    {
    public:
        enum class Action { acquire, add, support };
        struct Result {
            std::wstring message;
            std::vector<Music::Entry> tracks;
            bool success = false;
            bool supported = false;
        };

        MusicPacks();
        ~MusicPacks();
        bool Busy() const { return bool(job_); }
        bool Ready(int index, int song = -1) const;
        // Opening Packs requests a refresh. Commit only between UI interactions.
        void Refresh();
        bool PollCatalog();
        bool Syncing() const { return bool(sync_); }
        bool Start(HWND window, int index, Action action, int song = -1);
        bool CanSupport(int index) const;
        bool OpenFolder(HWND window, int index) const;
        int Active() const;
        int ActiveSong() const;
        int Progress() const;
        bool Finish(Result& result);
        std::vector<Music::Entry> Playlist() const;
        // The decoder verifies the hash of each chunk or the complete track before use.
        static std::vector<unsigned char> FetchTrack(const Music::Entry& entry,
            const std::function<bool(const unsigned char*, size_t)>& onChunk);
        int Count() const;
        const wchar_t* Title(int index) const;
        bool Adult(int index) const;
        int Tracks(int index) const;
        int Bytes(int index, int song = -1) const;
        const wchar_t* SongTitle(int index, int song) const;
        bool InQueue(int index, const Music& music, int song = -1) const;

    private:
        struct Catalog;
        struct Sync;
        struct Work;
        std::shared_ptr<Catalog> catalog_;
        std::shared_ptr<Sync> sync_;
        std::shared_ptr<Work> job_;
        bool refreshAfterJob_ = false;
        unsigned Selection(int index, int song) const;
    };
}
