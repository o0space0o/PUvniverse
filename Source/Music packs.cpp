#include "Music packs.h"

#include <shlobj.h>
#include <winhttp.h>
#include <winrt/base.h>

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <span>

namespace star
{
    namespace
    {
        namespace fs = std::filesystem;

        struct Song {
            const wchar_t* title;
            DWORD bytes;
            int milliseconds;
            const wchar_t* digest;
            DWORD offset;
        };
        struct Album {
            const wchar_t* name;
            const wchar_t* archive;
            DWORD bytes;
            const wchar_t* digest;
            Song entries[31]{};
            size_t count;

            template<size_t N>
            constexpr Album(const wchar_t* name_, const wchar_t* file, DWORD bytes_, const wchar_t* hash,
                const Song (&songs)[N]) : name(name_), archive(file), bytes(bytes_), digest(hash), count(N)
            {
                static_assert(N <= 31);
                std::copy_n(songs, N, entries);
            }
            constexpr std::span<const Song> Songs() const { return {entries, count}; }
        };
        constexpr Album albums[] = {
#define PUV_ALBUM(name, file, size, hash) {L ## name, L ## file, size, L ## hash, {
#define PUV_SONG(title, size, ms, hash, offset) {L ## title, size, ms, L ## hash, offset},
#define PUV_END() }},
#include "../Shared/Music packs.inc"
#undef PUV_END
#undef PUV_SONG
#undef PUV_ALBUM
        };
        static_assert(std::size(albums) == MusicPacks::Count);
        static_assert([] {
            for (const auto& album : albums) {
                DWORD end = 0;
                for (const auto& song : album.Songs()) {
                    if (song.offset < end || song.offset >= album.bytes || !song.bytes ||
                        song.bytes > album.bytes - song.offset) return false;
                    end = song.offset + song.bytes;
                }
                if (!end) return false;
            }
            return true;
        }());

        struct Problem { const wchar_t* message; };

        unsigned Selection(int index, int song)
        {
            const int count = MusicPacks::Tracks(index);
            if (song < -1 || song >= count) return 0;
            return song < 0 ? (1u << count) - 1 : 1u << song;
        }

        fs::path Root()
        {
            PWSTR folder = nullptr;
            if (FAILED(SHGetKnownFolderPath(FOLDERID_Music, KF_FLAG_DONT_VERIFY, nullptr, &folder))) return {};
            std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> owner(folder, CoTaskMemFree);
            return fs::path(folder) / L"PUvniverse albums";
        }

        fs::path SongPath(const fs::path& directory, const Song& song, size_t index)
        {
            return directory / (L"0" + std::to_wstring(index + 1) + L" - " + song.title + L".mp3");
        }

        bool SizeMatches(const fs::path& path, const Song& song)
        {
            std::error_code ec;
            return fs::file_size(path, ec) == song.bytes && !ec;
        }

        using File = std::unique_ptr<void, decltype(&CloseHandle)>;
        using Internet = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;

        // Only files created by this request may be cleaned up on failure or cancellation.
        struct Stage
        {
            fs::path directory;
            std::vector<fs::path> created;
            explicit Stage(const fs::path& root)
            {
                GUID id{};
                wchar_t token[40]{};
                if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, token, int(std::size(token))))
                    throw Problem{L"Could not start the download"};
                directory = root / token;
                fs::create_directories(root);
                if (!fs::create_directory(directory)) throw Problem{L"Could not prepare the album folder"};
                SetFileAttributesW(directory.c_str(), FILE_ATTRIBUTE_HIDDEN);
            }
            ~Stage()
            {
                for (const auto& path : created) DeleteFileW(path.c_str());
                RemoveDirectoryW(directory.c_str());
            }
            File Create(const fs::path& path)
            {
                HANDLE handle = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                    FILE_ATTRIBUTE_NORMAL, nullptr);
                if (handle == INVALID_HANDLE_VALUE) throw Problem{L"Could not create the album files"};
                File file(handle, CloseHandle);
                created.push_back(path);
                return file;
            }
        };

        void Write(HANDLE file, const char* data, DWORD count)
        {
            DWORD written = 0;
            if (!WriteFile(file, data, count, &written, nullptr) || written != count)
                throw Problem{L"Could not save the album. Check free disk space."};
        }

        bool Fetch(const Album& album, const Song* song, HANDLE destination, std::atomic<int>& progress,
            const std::atomic<bool>& canceled)
        {
            Internet session(WinHttpOpen(L"PUvniverse/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0), WinHttpCloseHandle);
            if (!session || !WinHttpSetTimeouts(session.get(), 10000, 10000, 15000, 25000))
                throw Problem{L"Could not start the GitHub download"};
            Internet connection(WinHttpConnect(session.get(), L"github.com", INTERNET_DEFAULT_HTTPS_PORT, 0), WinHttpCloseHandle);
            if (!connection) throw Problem{L"Could not connect to GitHub"};
            const auto path = std::wstring(L"/o0space0o/PUvniverse/releases/download/music-2026.12/") + album.archive;
            Internet request(WinHttpOpenRequest(connection.get(), L"GET", path.c_str(), nullptr,
                WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE), WinHttpCloseHandle);
            // GitHub redirects the public release asset to its HTTPS content host.
            DWORD policy = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
            DWORD disable = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
            const std::wstring range = song ? std::to_wstring(song->offset) + L"-" +
                std::to_wstring(song->offset + song->bytes - 1) : L"";
            const std::wstring header = song ? L"Range: bytes=" + range + L"\r\n" : L"";
            if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_REDIRECT_POLICY, &policy, sizeof(policy)) ||
                !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof(disable)) ||
                !WinHttpSendRequest(request.get(), header.c_str(), DWORD(header.size()), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
                !WinHttpReceiveResponse(request.get(), nullptr))
                throw Problem{L"Could not reach GitHub. Check your connection."};
            DWORD status = 0, size = sizeof(status);
            if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX) ||
                (status != 200 && !(song && status == 206)))
                throw Problem{L"Album unavailable on GitHub. Try again later."};
            const bool partial = status == 206;
            if (partial) {
                wchar_t actual[96]{};
                size = sizeof(actual);
                if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_CONTENT_RANGE, WINHTTP_HEADER_NAME_BY_INDEX,
                    actual, &size, WINHTTP_NO_HEADER_INDEX) || L"bytes " + range + L"/" + std::to_wstring(album.bytes) != actual)
                    throw Problem{L"Unexpected track range. Try downloading again."};
            }

            const DWORD total = partial ? song->bytes : album.bytes;
            std::array<char, 65536> buffer;
            DWORD received = 0;
            while (!canceled.load(std::memory_order_relaxed)) {
                DWORD count = 0;
                if (!WinHttpReadData(request.get(), buffer.data(), DWORD(buffer.size()), &count))
                    throw Problem{L"Download interrupted. Try again."};
                if (!count) break;
                if (count > total - received) throw Problem{L"Unexpected download size"};
                Write(destination, buffer.data(), count);
                received += count;
                progress.store(int(94ull * received / total), std::memory_order_relaxed);
            }
            if (received != total) throw Problem{L"Download incomplete. Try again."};
            return partial;
        }

        void Extract(const Album& album, Stage& stage, const fs::path& archive, unsigned missing, const std::atomic<bool>& canceled)
        {
            if (Music::Fingerprint(archive.wstring()) != album.digest)
                throw Problem{L"Album verification failed. Try downloading again."};
            std::ifstream input(archive, std::ios::binary);
            std::array<char, 65536> buffer;
            // Each release ZIP stores the MP3s uncompressed. Only the built-in
            // byte ranges and local filenames are used, never archive paths.
            for (size_t i = 0; i < album.count; ++i) {
                if (!(missing & (1u << i))) continue;
                const auto& song = album.entries[i];
                if (canceled.load(std::memory_order_relaxed)) throw Problem{L"Download canceled"};
                const auto path = SongPath(stage.directory, song, i);
                auto output = stage.Create(path);
                input.seekg(song.offset);
                for (DWORD remaining = song.bytes; remaining;) {
                    const DWORD count = std::min(remaining, DWORD(buffer.size()));
                    if (!input.read(buffer.data(), count)) throw Problem{L"Could not read the album"};
                    Write(output.get(), buffer.data(), count);
                    remaining -= count;
                }
                output.reset();
                if (Music::Fingerprint(path.wstring()) != song.digest)
                    throw Problem{L"Track verification failed. Try downloading again."};
            }
        }

        std::vector<Music::Entry> PrepareAlbum(const Album& album, int selected, bool acquire,
            std::atomic<int>& progress, const std::atomic<bool>& canceled)
        {
            const auto root = Root();
            if (root.empty()) throw Problem{L"Could not open the music folder"};
            const auto directory = root / album.name;
            std::vector<Music::Entry> tracks;
            unsigned missing = 0;
            for (size_t i = 0; i < album.count; ++i) {
                if (selected >= 0 && int(i) != selected) continue;
                const auto& song = album.entries[i];
                const auto path = SongPath(directory, song, i);
                if (!fs::exists(path)) missing |= 1u << i;
                else if (!SizeMatches(path, song) || Music::Fingerprint(path.wstring()) != song.digest)
                    throw Problem{L"Move the conflicting file out of this album folder first"};
                tracks.push_back({song.title, song.digest, path.wstring(), 0, song.milliseconds / 1000.f});
            }
            if (!missing) return tracks;
            if (!acquire) throw Problem{L"Missing tracks. Download the album again."};

            Stage stage(root);
            const auto archive = stage.directory / L"Download.part";
            const auto* single = selected < 0 ? nullptr : &album.entries[selected];
            const bool partial = Fetch(album, single, stage.Create(archive).get(), progress, canceled);
            if (partial) {
                if (Music::Fingerprint(archive.wstring()) != single->digest)
                    throw Problem{L"Track verification failed. Try downloading again."};
            } else {
                // A server may ignore Range. Authenticate the full ZIP and
                // keep only the requested recording in that case.
                Extract(album, stage, archive, missing, canceled);
            }
            progress.store(99, std::memory_order_relaxed);
            if (canceled.load(std::memory_order_relaxed)) throw Problem{L"Download canceled"};
            fs::create_directories(directory);
            // Never replace an existing file. A later request can complete a partial installation.
            for (size_t i = 0; i < album.count; ++i) {
                if (!(missing & (1u << i))) continue;
                const auto& song = album.entries[i];
                const auto source = partial ? archive : SongPath(stage.directory, song, i);
                if (!MoveFileExW(source.c_str(), SongPath(directory, song, i).c_str(), MOVEFILE_WRITE_THROUGH))
                    throw Problem{L"Could not install this album. Check the music folder."};
            }
            return tracks;
        }
    }

    struct MusicPacks::Work
    {
        std::atomic<bool> complete = false, canceled = false;
        std::atomic<int> progress = 0;
        int index = 0, song = -1;
        Result result;

        static winrt::fire_and_forget Run(std::shared_ptr<Work> work, Action action)
        {
            auto& out = work->result;
            try {
                co_await winrt::resume_background();
                out.tracks = PrepareAlbum(albums[work->index], work->song, action == Action::acquire,
                    work->progress, work->canceled);
                out.message = work->song < 0 ? L"Album ready" : L"Track ready";
                out.success = true;
                work->progress.store(100, std::memory_order_relaxed);
            } catch (const Problem& error) {
                out.message = error.message;
            } catch (...) {
                out.message = L"Could not open or save the album files";
            }
            work->complete.store(true, std::memory_order_release);
        }
    };

    MusicPacks::MusicPacks() = default;
    MusicPacks::~MusicPacks() { if (job_) job_->canceled.store(true, std::memory_order_relaxed); }

    int MusicPacks::Active() const { return job_ ? job_->index : -1; }
    int MusicPacks::ActiveSong() const { return job_ ? job_->song : -1; }
    int MusicPacks::Progress() const { return job_ ? job_->progress.load(std::memory_order_relaxed) : 0; }
    const wchar_t* MusicPacks::Title(int index) { return Tracks(index) ? albums[index].name : L""; }
    int MusicPacks::Tracks(int index) { return index >= 0 && index < Count ? int(albums[index].count) : 0; }

    int MusicPacks::Bytes(int index, int song)
    {
        if (!Selection(index, song)) return 0;
        return int(song < 0 ? albums[index].bytes : albums[index].entries[song].bytes);
    }

    const wchar_t* MusicPacks::SongTitle(int index, int song)
    {
        return song >= 0 && song < Tracks(index) ? albums[index].entries[song].title : L"";
    }

    bool MusicPacks::InQueue(int index, const Music& music, int song)
    {
        const unsigned selected = Selection(index, song);
        if (!selected) return false;
        for (int i = 0; i < Tracks(index); ++i) {
            if (!(selected & (1u << i))) continue;
            const auto& track = albums[index].entries[i];
            bool found = false;
            for (int j = 0; j < music.Count(); ++j) {
                const auto& item = music.At(j);
                if ((item.resource || !item.path.empty()) &&
                    Music::SameRecording(item, track.digest, track.title, track.milliseconds / 1000.f)) {
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
        return true;
    }

    bool MusicPacks::Ready(int index, int song) const
    {
        const unsigned selected = Selection(index, song);
        return selected && (ready_[index] & selected) == selected;
    }

    void MusicPacks::Refresh()
    {
        if (Busy()) return;
        const auto root = Root();
        for (size_t i = 0; i < std::size(albums); ++i) {
            const auto& album = albums[i];
            ready_[i] = 0;
            if (root.empty()) continue;
            for (size_t j = 0; j < album.count; ++j) {
                const auto& song = album.entries[j];
                if (SizeMatches(SongPath(root / album.name, song, j), song)) ready_[i] |= 1u << j;
            }
        }
    }

    bool MusicPacks::Start(HWND, int index, Action action, int song)
    {
        if (Busy() || !Selection(index, song)) return false;
        job_ = std::make_shared<Work>();
        job_->index = index;
        job_->song = song;
        Work::Run(job_, action);
        return true;
    }

    bool MusicPacks::Finish(Result& result)
    {
        if (!Busy() || !job_->complete.load(std::memory_order_acquire)) return false;
        if (job_->result.success) ready_[job_->index] |= Selection(job_->index, job_->song);
        else ready_[job_->index] &= ~Selection(job_->index, job_->song);
        result = std::move(job_->result);
        job_.reset();
        return true;
    }
}
