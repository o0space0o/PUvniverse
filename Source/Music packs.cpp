#include "Music packs.h"

#include <appmodel.h>
#include <shlobj.h>
#include <shobjidl_core.h>
#include <winhttp.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Services.Store.h>

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <string_view>

namespace star
{
    namespace
    {
        namespace fs = std::filesystem;
        using namespace winrt::Windows::Services::Store;

        struct Song { const wchar_t* title; DWORD bytes; int milliseconds; const wchar_t* digest; };
        struct Album {
            const wchar_t* product;
            const wchar_t* offer;
            const wchar_t* name;
            const wchar_t* version;
            std::array<Song, 5> songs;
        };
        constexpr Album albums[] = {
#define PUV_ALBUM(date, product, offer, name, version) {L ## product, L ## offer, L ## name, L ## version, {{
#define PUV_SONG(title, size, ms, hash) {L ## title, size, ms, L ## hash},
#define PUV_END_ALBUM() }}},
#include "../Shared/Music packs.inc"
#undef PUV_END_ALBUM
#undef PUV_SONG
#undef PUV_ALBUM
        };

        static_assert(std::size(albums) == MusicPacks::Count);

        fs::path Root()
        {
            PWSTR folder = nullptr;
#ifdef PUV_LOCAL_ALBUMS
            const auto directory = FOLDERID_Downloads;
#ifdef PUV_ALBUM_CHECK
            const auto name = L"PUvniverse album check";
#else
            const auto name = L"PUvniverse album preview";
#endif
#else
            const auto directory = FOLDERID_Music;
            const auto name = L"PUvniverse albums";
#endif
            if (FAILED(SHGetKnownFolderPath(directory, 0, nullptr, &folder))) return {};
            fs::path result = fs::path(folder) / name;
            CoTaskMemFree(folder);
            return result;
        }

        fs::path SongPath(const fs::path& directory, const Song& song, size_t index)
        {
            return directory / (L"0" + std::to_wstring(index + 1) + L" - " + song.title + L".mp3");
        }

        struct Problem { const wchar_t* message; };

        class Http
        {
        public:
            Http(const Album& album, const wchar_t* route, const std::string& body = {})
            {
                try {
                    session_ = WinHttpOpen(L"PUvniverse/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
                    if (!session_ || !WinHttpSetTimeouts(session_, 10000, 10000, 15000, 25000))
                        throw Problem{L"Could not open the album service"};
#ifdef PUV_LOCAL_ALBUMS
                    connection_ = WinHttpConnect(session_, L"127.0.0.1", 8852, 0);
                    constexpr DWORD flags = 0;
#else
                    connection_ = WinHttpConnect(session_, L"o0space0o.app", INTERNET_DEFAULT_HTTPS_PORT, 0);
                    constexpr DWORD flags = WINHTTP_FLAG_SECURE;
#endif
                    const std::wstring path = std::wstring(L"/music-packs/v1/") + album.product + L"/" + route;
                    if (connection_) request_ = WinHttpOpenRequest(connection_, L"POST", path.c_str(),
                        nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
                    DWORD disable = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
                    if (!request_ || !WinHttpSetOption(request_, WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof(disable)) ||
                        !WinHttpSendRequest(request_, L"Content-Type: text/plain\r\nCache-Control: no-store\r\n", DWORD(-1),
                            body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(body.data()),
                            DWORD(body.size()), DWORD(body.size()), 0) || !WinHttpReceiveResponse(request_, nullptr))
                        throw Problem{L"Could not reach the album service"};
                    DWORD status = 0, size = sizeof(status);
                    if (!WinHttpQueryHeaders(request_, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX))
                        throw Problem{L"Could not read the album service response"};
                    if (status == 403) throw Problem{L"Store ownership was not verified. Try Restore again."};
                    if (status != 200) throw Problem{L"Album service unavailable. Try again later."};
                } catch (...) {
                    Close();
                    throw;
                }
            }

            ~Http() { Close(); }
            Http(const Http&) = delete;
            Http& operator=(const Http&) = delete;

            DWORD Read(char* output, DWORD length)
            {
                DWORD count = 0;
                if (!WinHttpReadData(request_, output, length, &count))
                    throw Problem{L"Download interrupted. Try again."};
                return count;
            }

        private:
            void Close()
            {
                if (request_) WinHttpCloseHandle(request_);
                if (connection_) WinHttpCloseHandle(connection_);
                if (session_) WinHttpCloseHandle(session_);
            }
            HINTERNET session_ = nullptr, connection_ = nullptr, request_ = nullptr;
        };

        std::string Ticket(const Album& album)
        {
            Http response(album, L"ticket");
            std::string ticket;
            std::array<char, 4096> data{};
            while (const DWORD count = response.Read(data.data(), DWORD(data.size()))) {
                ticket.append(data.data(), count);
                if (ticket.size() > 16384) throw Problem{L"Invalid Store ticket"};
            }
            if (ticket.empty() || ticket.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.") != std::string::npos)
                throw Problem{L"Invalid Store ticket"};
            return ticket;
        }

#ifndef PUV_LOCAL_ALBUMS
        bool Owns(const StoreAppLicense& license, const Album& album)
        {
            for (const auto& pair : license.AddOnLicenses()) {
                const auto item = pair.Value();
                if (item.InAppOfferToken() == album.offer && item.IsActive()) return true;
            }
            return false;
        }
#endif

        std::vector<Music::Entry> ReadAlbum(const Album& album, const fs::path& directory)
        {
            std::vector<Music::Entry> tracks;
            for (size_t i = 0; i < album.songs.size(); ++i) {
                const auto& song = album.songs[i];
                auto path = SongPath(directory, song, i);
                std::error_code ec;
                if (fs::file_size(path, ec) != song.bytes || ec || Music::Fingerprint(path.wstring()) != song.digest)
                    return {};
                tracks.push_back({song.title, song.digest, path.wstring(), 0, song.milliseconds / 1000.f});
            }
            return tracks;
        }

        void Download(const Album& album, const fs::path& directory, const std::string& key, std::atomic<int>& progress)
        {
            auto staging = directory;
            staging += L".download";
            fs::create_directories(staging);
            struct Cleanup {
                const Album& album;
                fs::path directory;
                ~Cleanup()
                {
                    std::error_code ec;
                    for (size_t i = 0; i < album.songs.size(); ++i) fs::remove(SongPath(directory, album.songs[i], i), ec);
                    fs::remove(directory, ec);
                }
            } cleanup{album, staging};

            DWORD total = 0, received = 0;
            for (const auto& song : album.songs) total += song.bytes;
            Http response(album, album.version, key);
            std::array<char, 64 * 1024> buffer{};
            for (size_t i = 0; i < album.songs.size(); ++i) {
                auto path = SongPath(staging, album.songs[i], i);
                std::ofstream file(path, std::ios::binary | std::ios::trunc);
                if (!file) throw Problem{L"Could not write the album files"};
                DWORD remaining = album.songs[i].bytes;
                while (remaining) {
                    const DWORD count = response.Read(buffer.data(), std::min(remaining, DWORD(buffer.size())));
                    if (!count) throw Problem{L"Download ended early. Try again."};
                    file.write(buffer.data(), count);
                    if (!file) throw Problem{L"Could not write the album files"};
                    remaining -= count;
                    received += count;
                    progress.store(int(100ull * received / total), std::memory_order_relaxed);
                }
                file.close();
                if (!file) throw Problem{L"Could not save the album files"};
            }
            if (response.Read(buffer.data(), 1) || ReadAlbum(album, staging).empty())
                throw Problem{L"Album verification failed. Try downloading again."};
            fs::create_directories(directory);
            for (size_t i = 0; i < album.songs.size(); ++i) {
                if (!MoveFileExW(SongPath(staging, album.songs[i], i).c_str(),
                    SongPath(directory, album.songs[i], i).c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
                    throw Problem{L"Could not install the verified album"};
            }
        }

    }

    struct MusicPacks::Work
    {
        std::atomic<bool> complete = false;
        std::atomic<int> progress = 0;
        int index = 0;
        Action action = Action::add;
        Result result;

        static winrt::fire_and_forget Run(std::shared_ptr<Work> work, HWND window)
        {
            auto& out = work->result;
            const Album& album = albums[work->index];
            try {
#ifndef PUV_LOCAL_ALBUMS
                winrt::apartment_context ui;
#endif
                co_await winrt::resume_background();
                auto root = Root();
                if (root.empty()) throw Problem{L"Could not open the music folder"};
                const auto directory = root / album.name;
                if (work->action == Action::add) {
                    out.tracks = ReadAlbum(album, directory);
                    if (out.tracks.empty()) throw Problem{L"Album files are missing or damaged"};
                    out.message = L"Album ready";
                } else {
                    const auto ticket = Ticket(album);
                    std::string key;
#ifdef PUV_LOCAL_ALBUMS
                    (void)window;
                    key = "local-test." + winrt::to_string(album.product) + ".owned";
#else
                    co_await ui;
                    if (!IsWindow(window)) throw Problem{L"The observatory was closed"};
                    auto store = StoreContext::GetDefault();
                    winrt::check_hresult(store.as<IInitializeWithWindow>()->Initialize(window));
                    if (work->action == Action::acquire) {
                        auto license = co_await store.GetAppLicenseAsync();
                        if (!Owns(license, album)) {
                            auto result = co_await store.RequestPurchaseAsync(album.product);
                            switch (result.Status()) {
                            case StorePurchaseStatus::Succeeded:
                            case StorePurchaseStatus::AlreadyPurchased:
                                break;
                            case StorePurchaseStatus::NotPurchased:
                                throw Problem{L"Purchase canceled"};
                            case StorePurchaseStatus::NetworkError:
                                throw Problem{L"The Microsoft Store is offline"};
                            default:
                                throw Problem{L"This album is unavailable in the Microsoft Store"};
                            }
                        }
                    }
                    const auto proof = co_await store.GetCustomerCollectionsIdAsync(winrt::to_hstring(ticket), L"PUvniverse");
                    key = winrt::to_string(proof);
                    if (key.empty() || key.size() > 16384) throw Problem{L"Could not verify the Store account"};
                    co_await winrt::resume_background();
#endif
                    if (ReadAlbum(album, directory).empty()) Download(album, directory, key, work->progress);
                    out.message = L"Album downloaded";
                }
                out.success = true;
            } catch (const Problem& error) {
                out.message = error.message;
            } catch (const winrt::hresult_error&) {
                out.message = L"Could not verify the Microsoft Store account";
            } catch (...) {
                out.message = L"Could not open or save the album files";
            }
            work->complete.store(true, std::memory_order_release);
        }
    };

    MusicPacks::MusicPacks() = default;
    MusicPacks::~MusicPacks() = default;

    bool MusicPacks::Preview()
    {
#ifdef PUV_LOCAL_ALBUMS
        return true;
#else
        return false;
#endif
    }

    bool MusicPacks::Available() const
    {
        if (Preview()) return true;
        wchar_t family[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1]{};
        UINT32 length = UINT32(std::size(family));
        return GetCurrentPackageFamilyName(&length, family) == ERROR_SUCCESS &&
            std::wstring_view(family) == L"PUvniverse.PUvniverse_aywr46gpkn2tm";
    }

    int MusicPacks::Active() const { return job_ ? job_->index : -1; }
    int MusicPacks::Progress() const { return job_ ? job_->progress.load(std::memory_order_relaxed) : 0; }

    const wchar_t* MusicPacks::Title(int index) { return albums[index].name; }

    void MusicPacks::Refresh()
    {
        if (Busy()) return;
        const auto root = Root();
        for (size_t i = 0; i < std::size(albums); ++i) {
            std::error_code ec;
            const auto& album = albums[i];
            ready_[i] = !root.empty();
            for (size_t j = 0; ready_[i] && j < album.songs.size(); ++j) {
                const auto& song = album.songs[j];
                ready_[i] = fs::file_size(SongPath(root / album.name, song, j), ec) == song.bytes && !ec;
            }
        }
    }

    bool MusicPacks::Start(HWND window, int index, Action action)
    {
        if (Busy() || index < 0 || index >= int(std::size(albums)) || !Available()) return false;
        job_ = std::make_shared<Work>();
        job_->index = index;
        job_->action = action;
        Work::Run(job_, window);
        return true;
    }

    bool MusicPacks::Finish(Result& result)
    {
        if (!Busy() || !job_->complete.load(std::memory_order_acquire)) return false;
        const int index = job_->index;
        ready_[index] = job_->result.success || (job_->action != Action::add && ready_[index]);
        result = std::move(job_->result);
        job_.reset();
        return true;
    }
}
