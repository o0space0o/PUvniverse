#include "Music packs.h"
#include "Resources.h"

#include <appmodel.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl_core.h>
#include <winhttp.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Services.Store.h>

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <set>
#include <string_view>

namespace star
{
    namespace
    {
        namespace fs = std::filesystem;

        struct Problem { const wchar_t* message; };
        struct Song {
            std::wstring title;
            DWORD bytes;
            int milliseconds;
            std::wstring digest;
            DWORD offset;
            std::wstring key;
            bool autoplay;
            std::vector<std::wstring> chunks;
            bool operator==(const Song&) const = default;
        };
        struct Album {
            std::wstring name, archive, release;
            DWORD bytes;
            std::wstring digest;
            bool adult;
            std::vector<Song> entries;
            bool operator==(const Album&) const = default;
        };
        using Albums = std::vector<Album>;
        using namespace winrt::Windows::Services::Store;

        struct SupportPack { std::wstring_view folder; const wchar_t* offer; };
        constexpr SupportPack supportPacks[] = {
            { L"22.12.26", L"puvalbum20261222" },
            { L"23.12.26", L"puvalbum20261223" },
            { L"24.12.26", L"puvalbum20261224" },
            { L"Friends", L"puvalbumfriends" }
        };

        const SupportPack* SupportFor(const Album& album)
        {
            for (const auto& pack : supportPacks)
                if (album.name == pack.folder) return &pack;
            return nullptr;
        }

        bool StoreEdition()
        {
            static const bool store = [] {
                wchar_t family[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1]{};
                UINT32 size = ARRAYSIZE(family);
                return GetCurrentPackageFamilyName(&size, family) == ERROR_SUCCESS &&
                    std::wstring_view(family) == L"PUvniverse.PUvniverse_aywr46gpkn2tm";
            }();
            return store;
        }

        bool HasSupportLicense(const StoreAppLicense& license, const SupportPack& pack)
        {
            for (const auto& entry : license.AddOnLicenses()) {
                const auto item = entry.Value();
                if (item.InAppOfferToken() == pack.offer && item.IsActive()) return true;
            }
            return false;
        }

        winrt::Windows::Foundation::IAsyncOperation<int> BuyOrRestore(HWND window, const SupportPack& pack)
        {
            const winrt::apartment_context ui;
            auto store = StoreContext::GetDefault();
            winrt::check_hresult(store.as<IInitializeWithWindow>()->Initialize(window));

            if (HasSupportLicense(co_await store.GetAppLicenseAsync(), pack)) co_return 1;

            auto offers = winrt::single_threaded_vector<winrt::hstring>(
                std::vector<winrt::hstring>{winrt::hstring(pack.offer)});
            auto catalog = co_await store.GetAssociatedStoreProductsByInAppOfferTokenAsync(offers);
            StoreProduct product{nullptr};
            for (const auto& entry : catalog.Products()) {
                if (entry.Value().InAppOfferToken() == pack.offer) {
                    product = entry.Value();
                    break;
                }
            }
            if (!product) co_return -1;

            co_await ui;
            if (!IsWindow(window)) co_return 0;
            const auto purchase = co_await product.RequestPurchaseAsync();
            switch (purchase.Status()) {
            case StorePurchaseStatus::Succeeded:
            case StorePurchaseStatus::AlreadyPurchased:
                co_return 1;
            case StorePurchaseStatus::NotPurchased:
                co_return 0;
            default:
                co_return -2;
            }
        }
        constexpr DWORD maxCatalog = 512 * 1024, maxAlbum = 256 * 1024 * 1024, maxTrack = 64 * 1024 * 1024;
        constexpr DWORD chunkBytes = 256 * 1024;

        void Check(bool valid)
        {
            if (!valid) throw Problem{L"Invalid music catalog"};
        }

        bool Same(std::wstring_view a, std::wstring_view b)
        {
            return CompareStringOrdinal(a.data(), int(a.size()), b.data(), int(b.size()), TRUE) == CSTR_EQUAL;
        }

        bool SafeName(std::wstring_view name)
        {
            constexpr std::wstring_view padding = L" \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
            if (name.empty() || name.size() > 120 || padding.find(name.front()) != name.npos ||
                padding.find(name.back()) != name.npos || name.back() == L'.' ||
                name.find_first_of(L"\\/:*?\"<>|") != name.npos) return false;
            for (auto c : name) if (c < 32 || (c >= 127 && c <= 159) ||
                (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return false;
            if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, name.data(), int(name.size()),
                    nullptr, 0, nullptr, nullptr)) return false;
            auto stem = name.substr(0, name.find(L'.'));
            while (!stem.empty() && stem.back() == L' ') stem.remove_suffix(1);
            for (auto device : { L"CON", L"PRN", L"AUX", L"NUL", L"CONIN$", L"CONOUT$", L"CLOCK$" })
                if (Same(stem, device)) return false;
            return stem.size() != 4 || !(Same(stem.substr(0, 3), L"COM") || Same(stem.substr(0, 3), L"LPT")) ||
                std::wstring_view(L"123456789¹²³").find(stem.back()) == name.npos;
        }

        bool Slug(std::wstring_view value, bool spaces)
        {
            constexpr std::wstring_view alphanumeric = L"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
            if (value.empty() || value.size() > 63 || alphanumeric.find(value.front()) == value.npos ||
                value.find(L"..") != value.npos) return false;
            for (wchar_t c : value)
                if (alphanumeric.find(c) == value.npos && c != L'_' && c != L'.' && c != L'-' && !(spaces && c == L' '))
                    return false;
            return true;
        }

        bool ValidAsset(std::wstring_view release, std::wstring_view file)
        {
            if (!release.starts_with(L"music-") || !Slug(release.substr(6), false) || !file.ends_with(L".zip")) return false;
            const auto title = file.substr(0, file.size() - 4);
            return Slug(title, true) && SafeName(title);
        }

        std::wstring Digest(const winrt::hstring& field)
        {
            std::wstring hash(field.data(), field.size());
            Check(hash.size() == 64 && hash.find_first_not_of(L"0123456789abcdef") == hash.npos);
            return hash;
        }

        DWORD Number(double value, DWORD limit)
        {
            Check(value >= 1 && value <= limit && value == DWORD(value));
            return DWORD(value);
        }

        Albums ParseCatalog(const std::string& bytes)
        {
            using namespace winrt::Windows::Data::Json;
            std::wstring json(bytes.size(), 0);
            const auto size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes.data(), int(bytes.size()),
                json.data(), int(json.size()));
            Check(size > 0);
            json.resize(size);
            const auto root = JsonObject::Parse(json);
            Check(root.GetNamedNumber(L"version") == 1);
            const auto list = root.GetNamedArray(L"albums");
            Check(list.Size() <= 32);
            Albums albums;
            std::set<std::wstring> keys;
            for (uint32_t i = 0; i < list.Size(); ++i) {
                const auto item = list.GetObjectAt(i);
                Album album;
                album.name = item.GetNamedString(L"title");
                album.archive = item.GetNamedString(L"file");
                album.release = item.GetNamedString(L"release");
                Check(ValidAsset(album.release, album.archive) && album.archive == album.name + L".zip");
                for (const auto& other : albums) Check(!Same(other.archive, album.archive));
                album.bytes = Number(item.GetNamedNumber(L"size"), maxAlbum);
                album.digest = Digest(item.GetNamedString(L"digest"));
                album.adult = item.GetNamedBoolean(L"adult");
                Check(album.adult || !Same(album.archive, L"24.12.26.zip"));
                const auto songs = item.GetNamedArray(L"songs");
                Check(songs.Size() > 0 && songs.Size() <= 31);
                for (uint32_t n = 0; n < songs.Size(); ++n) {
                    const auto track = songs.GetObjectAt(n);
                    Song song;
                    song.title = track.GetNamedString(L"title");
                    Check(SafeName(song.title));
                    song.bytes = Number(track.GetNamedNumber(L"size"), maxTrack);
                    song.milliseconds = int(Number(track.GetNamedNumber(L"ms"), 3600000));
                    song.digest = Digest(track.GetNamedString(L"digest"));
                    song.offset = Number(track.GetNamedNumber(L"offset"), album.bytes);
                    Check(song.bytes <= album.bytes - song.offset);
                    for (const auto& other : album.entries) {
                        Check(other.digest != song.digest && !Same(other.title, song.title));
                        Check(song.offset >= other.offset + other.bytes || other.offset >= song.offset + song.bytes);
                    }

                    song.autoplay = track.HasKey(L"autoplay") && track.GetNamedBoolean(L"autoplay") && !album.adult;
                    if (track.HasKey(L"key")) {
                        song.key = track.GetNamedString(L"key");
                        Check(song.key.starts_with(L"song") && song.key.size() > 4 && song.key.size() <= 16 &&
                            song.key.find_first_not_of(L"0123456789", 4) == song.key.npos && keys.insert(song.key).second);
                    }
                    if (track.HasKey(L"chunks")) {
                        const auto parts = track.GetNamedArray(L"chunks");
                        Check(parts.Size() == (song.bytes + chunkBytes - 1) / chunkBytes);
                        for (uint32_t k = 0; k < parts.Size(); ++k)
                            song.chunks.push_back(Digest(parts.GetStringAt(k)));
                    }
                    // Remote autoplay requires a verifiable first block. Tracks
                    // without chunk metadata remain explicitly downloadable.
                    if (song.chunks.empty()) song.autoplay = false;
                    album.entries.push_back(std::move(song));
                }
                albums.push_back(std::move(album));
            }
            return albums;
        }

        // The Windows and browser builds seed exactly the same data. The
        // live list, including an intentionally empty one, supersedes it.
        Albums BundledCatalog()
        {
            const HMODULE module=GetModuleHandleW(nullptr);
            auto resource=FindResourceW(module,MAKEINTRESOURCEW(IDR_MUSIC_CATALOG),RT_RCDATA);
            if(!resource) return {};
            const auto size=SizeofResource(module,resource);
            auto data=static_cast<const char*>(LockResource(LoadResource(module,resource)));
            if (!data || !size || size>maxCatalog) return {};
            try { return ParseCatalog(std::string(data,size)); }
            catch (...) { return {}; }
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

        // Saved playlists retain their absolute paths. Read earlier installs in
        // place, but always put new downloads in the original dated folder.
        fs::path InstalledSong(const fs::path& directory, const Song& song, size_t index)
        {
            const auto path = SongPath(directory, song, index);
            const auto name = directory.filename();
            const auto previous = name == L"22.12.26" ? L"Lost in space" :
                                  name == L"23.12.26" ? L"Voices in orbit" :
                                  name == L"24.12.26" ? L"Deep field solitude" : nullptr;
            std::error_code ec;
            if (previous && !fs::exists(path, ec) && !ec) {
                const auto old = SongPath(directory.parent_path() / previous, song, index);
                if (fs::exists(old, ec)) return old;
            }
            return path;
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
                if (GetFileAttributesW(root.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT)
                    throw Problem{L"Choose a regular folder for music packs"};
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

        struct GitHub
        {
            Internet session{nullptr, WinHttpCloseHandle}, connection{nullptr, WinHttpCloseHandle}, request{nullptr, WinHttpCloseHandle};
            DWORD status = 0;
            GitHub(const std::wstring& path, const std::wstring& header, bool catalog)
            {
                session.reset(WinHttpOpen(L"PUvniverse/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                    WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
                if (!session || !WinHttpSetTimeouts(session.get(), 6000, 8000, 10000, catalog ? 10000 : 25000))
                    throw Problem{L"Could not start the GitHub download"};
                connection.reset(WinHttpConnect(session.get(), catalog ? L"raw.githubusercontent.com" : L"github.com",
                    INTERNET_DEFAULT_HTTPS_PORT, 0));
                if (!connection) throw Problem{L"Could not connect to GitHub"};
                request.reset(WinHttpOpenRequest(connection.get(), L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                    WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE | WINHTTP_FLAG_ESCAPE_DISABLE));
                // GitHub release assets use an HTTPS redirect. Catalogs never redirect.
                DWORD policy = catalog ? WINHTTP_OPTION_REDIRECT_POLICY_NEVER : WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
                DWORD disable = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
                // Catalog JSON may be compressed. MP3 offsets refer to the
                // original ZIP and must never be applied to encoded payloads.
                DWORD compression = WINHTTP_DECOMPRESSION_FLAG_ALL;
                DWORD size = sizeof(status);
                if (!request || (catalog && !WinHttpSetOption(request.get(), WINHTTP_OPTION_DECOMPRESSION,
                        &compression, sizeof(compression))) ||
                    !WinHttpSetOption(request.get(), WINHTTP_OPTION_REDIRECT_POLICY, &policy, sizeof(policy)) ||
                    !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof(disable)) ||
                    !WinHttpSendRequest(request.get(), header.c_str(), DWORD(header.size()), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
                    !WinHttpReceiveResponse(request.get(), nullptr) ||
                    !WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX))
                    throw Problem{L"Could not reach GitHub. Check your connection."};
            }

            DWORD Read(void* data, DWORD size)
            {
                DWORD count = 0;
                if (!WinHttpReadData(request.get(), data, size, &count))
                    throw Problem{L"Download interrupted. Try again."};
                return count;
            }
        };

        Albums LoadCatalog(const std::atomic<bool>& canceled)
        {
            GitHub remote(L"/o0space0o/PUvniverse/main/Shared/Albums.json", L"Cache-Control: no-cache\r\n", true);
            Check(remote.status == 200);
            std::string bytes;
            std::array<char, 16384> block;
            while (!canceled) {
                const auto n = remote.Read(block.data(), DWORD(block.size()));
                if (!n) return ParseCatalog(bytes);
                Check(bytes.size() + n <= maxCatalog);
                bytes.append(block.data(), n);
            }
            throw Problem{L"Refresh canceled"};
        }

        // A server can ignore Range. For installation, authenticate the full
        // archive. For playback, send only the selected track to the decoder.
        template<class Consume>
        bool Receive(std::wstring_view release, std::wstring_view file, DWORD total, DWORD offset, DWORD bytes,
            bool streaming, Consume consume)
        {
            Check(ValidAsset(release, file) && total && total <= maxAlbum && offset <= total &&
                bytes <= maxTrack && bytes <= total - offset && (!streaming || bytes));
            const auto range = bytes ? std::to_wstring(offset) + L"-" + std::to_wstring(offset + bytes - 1) : L"";
            std::wstring path = L"/o0space0o/PUvniverse/releases/download/";
            path.append(release).push_back(L'/');
            for (auto c : file) {
                if (c == L' ') path += L"%20";
                else path.push_back(c);
            }
            std::wstring header = L"Accept-Encoding: identity\r\n";
            if (bytes) header += L"Range: bytes=" + range + L"\r\n";
            GitHub remote(path, header, false);
            wchar_t encoding[24]{};
            DWORD lengthBytes = sizeof(encoding);
            if (WinHttpQueryHeaders(remote.request.get(), WINHTTP_QUERY_CONTENT_ENCODING, WINHTTP_HEADER_NAME_BY_INDEX,
                    encoding, &lengthBytes, WINHTTP_NO_HEADER_INDEX) ? !Same(encoding, L"identity") :
                    GetLastError() != ERROR_WINHTTP_HEADER_NOT_FOUND)
                throw Problem{L"Unexpected track encoding. Try downloading again."};
            const bool partial = bytes && remote.status == 206;
            if (remote.status != 200 && !partial) throw Problem{L"Album unavailable on GitHub. Try again later."};
            if (partial) {
                wchar_t actual[96]{};
                DWORD size = sizeof(actual);
                if (!WinHttpQueryHeaders(remote.request.get(), WINHTTP_QUERY_CONTENT_RANGE, WINHTTP_HEADER_NAME_BY_INDEX,
                    actual, &size, WINHTTP_NO_HEADER_INDEX) || L"bytes " + range + L"/" + std::to_wstring(total) != actual)
                    throw Problem{L"Unexpected track range. Try downloading again."};
            }
            const DWORD skip = streaming && !partial ? offset : 0;
            const DWORD length = partial || streaming ? bytes : total;
            const DWORD limit = skip + length;
            DWORD received = 0;
            std::array<unsigned char, 65536> buffer;
            while (true) {
                const auto wanted = streaming && !partial ? std::min(DWORD(buffer.size()), limit - received) : DWORD(buffer.size());
                if (!wanted) break;
                const auto count = remote.Read(buffer.data(), wanted);
                if (!count) break;
                if (count > limit - received) throw Problem{L"Unexpected download size"};
                const auto start = received < skip ? std::min(skip - received, count) : 0;
                received += count;
                if (start < count) consume(buffer.data() + start, count - start, length);
            }
            if (received != limit) throw Problem{L"Download incomplete. Try again."};
            return partial;
        }

        bool Fetch(const Album& album, const Song* song, HANDLE destination, std::atomic<int>& progress,
            const std::atomic<bool>& canceled)
        {
            DWORD received = 0;
            return Receive(album.release, album.archive, album.bytes, song ? song->offset : 0, song ? song->bytes : 0,
                false, [&](const unsigned char* data, DWORD count, DWORD total) {
                    if (canceled) throw Problem{L"Download canceled"};
                    Write(destination, reinterpret_cast<const char*>(data), count);
                    received += count;
                    progress.store(int(94ull * received / total), std::memory_order_relaxed);
                });
        }

        void Extract(const Album& album, Stage& stage, const fs::path& archive, unsigned missing, const std::atomic<bool>& canceled)
        {
            if (Music::Fingerprint(archive.wstring()) != album.digest)
                throw Problem{L"Album verification failed. Try downloading again."};
            std::ifstream input(archive, std::ios::binary);
            std::array<char, 65536> buffer;
            // Read only verified byte ranges, never a path from the archive.
            for (size_t i = 0; i < album.entries.size(); ++i) {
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
            std::atomic<int>& progress, const std::atomic<bool>& canceled, bool support = false)
        {
            const auto root = Root();
            if (root.empty()) throw Problem{L"Could not open the music folder"};
            const auto directory = root / album.name;
            std::vector<Music::Entry> tracks;
            unsigned missing = 0;
            for (size_t i = 0; i < album.entries.size(); ++i) {
                if (selected >= 0 && int(i) != selected) continue;
                const auto& song = album.entries[i];
                const auto path = support ? SongPath(directory, song, i) : InstalledSong(directory, song, i);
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
            if (GetFileAttributesW(directory.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT)
                throw Problem{L"Choose a regular folder for music packs"};
            // Never replace an existing file. A later request can complete a partial installation.
            for (size_t i = 0; i < album.entries.size(); ++i) {
                if (!(missing & (1u << i))) continue;
                const auto& song = album.entries[i];
                const auto source = partial ? archive : SongPath(stage.directory, song, i);
                if (!MoveFileExW(source.c_str(), SongPath(directory, song, i).c_str(), MOVEFILE_WRITE_THROUGH))
                    throw Problem{L"Could not install this album. Check the music folder."};
            }
            return tracks;
        }
    }

    struct MusicPacks::Catalog
    {
        Albums albums;
        std::vector<std::vector<std::wstring>> paths;

        explicit Catalog(Albums items) : albums(std::move(items)), paths(albums.size())
        {
            for (size_t i = 0; i < albums.size(); ++i) paths[i].resize(albums[i].entries.size());
        }

        void Scan(const std::atomic<bool>& canceled)
        {
            const auto root = Root();
            if (root.empty() || !fs::is_directory(root)) return;
            for (size_t i = 0; i < albums.size(); ++i) {
                const auto& album = albums[i];
                for (size_t j = 0; j < album.entries.size(); ++j) {
                    if (canceled) return;
                    const auto& song = album.entries[j];
                    const auto path = InstalledSong(root / album.name, song, j);
                    if (SizeMatches(path, song) && Music::Fingerprint(path.wstring()) == song.digest)
                        paths[i][j] = path.wstring();
                }
            }
        }
    };

    // Worker references outlive their owner safely. Only PollCatalog swaps
    // the immutable album list, between pointer actions on the UI thread.
    struct MusicPacks::Sync
    {
        std::atomic<bool> complete = false, canceled = false;
        std::shared_ptr<Catalog> data;
        bool changed = false;

        static winrt::fire_and_forget Run(std::shared_ptr<Sync> sync, std::shared_ptr<const Catalog> current)
        {
            try {
                co_await winrt::resume_background();
                Albums items;
                try { items = LoadCatalog(sync->canceled); }
                catch (...) { items = current->albums; }
                if (!sync->canceled) {
                    auto next = std::make_shared<Catalog>(std::move(items));
                    next->Scan(sync->canceled);
                    sync->changed = next->albums != current->albums;
                    sync->data = std::move(next);
                }
            } catch (...) {
                // Leave the last complete catalog in place on failure.
            }
            sync->complete.store(true, std::memory_order_release);
        }
    };

    struct MusicPacks::Work
    {
        std::atomic<bool> complete = false, canceled = false;
        std::atomic<int> progress = 0;
        Album album;
        int index = 0, song = -1;
        Result result;

        static winrt::fire_and_forget Run(std::shared_ptr<Work> work, HWND window, Action action)
        {
            auto& out = work->result;
            try {
                if (action == Action::support) {
                    const auto* pack = SupportFor(work->album);
                    if (!pack) throw Problem{L"This support pack is unavailable"};
                    const auto status = co_await BuyOrRestore(window, *pack);
                    if (status == 0) throw Problem{L"Purchase canceled"};
                    if (status == -1) throw Problem{L"This support pack is unavailable in Microsoft Store"};
                    if (status < 0) throw Problem{L"Microsoft Store could not complete the purchase. Try again."};
                    out.supported = true;
                }
                co_await winrt::resume_background();
                out.tracks = PrepareAlbum(work->album, work->song, action != Action::add,
                    work->progress, work->canceled, out.supported);
                out.message = work->song < 0 ? L"Album ready" : L"Track ready";
                out.success = true;
                work->progress.store(100, std::memory_order_relaxed);
            } catch (const Problem& error) {
                out.message = error.message;
            } catch (const winrt::hresult_error&) {
                out.message = L"Microsoft Store is unavailable. Try again when signed in.";
            } catch (...) {
                out.message = L"Could not open or save the album files";
            }
            work->complete.store(true, std::memory_order_release);
        }
    };

    MusicPacks::MusicPacks() : catalog_(std::make_shared<Catalog>(BundledCatalog())) {}

    MusicPacks::~MusicPacks()
    {
        if (job_) job_->canceled = true;
        if (sync_) sync_->canceled = true;
    }

    int MusicPacks::Active() const { return job_ ? job_->index : -1; }
    int MusicPacks::ActiveSong() const { return job_ ? job_->song : -1; }
    int MusicPacks::Progress() const { return job_ ? job_->progress.load(std::memory_order_relaxed) : 0; }
    int MusicPacks::Count() const { return int(catalog_->albums.size()); }
    const wchar_t* MusicPacks::Title(int index) const { return Tracks(index) ? catalog_->albums[index].name.c_str() : L""; }
    bool MusicPacks::Adult(int index) const { return Tracks(index) && catalog_->albums[index].adult; }

    int MusicPacks::Tracks(int index) const
    {
        return index >= 0 && index < Count() ? int(catalog_->albums[index].entries.size()) : 0;
    }

    unsigned MusicPacks::Selection(int index, int song) const
    {
        const int count = Tracks(index);
        if (!count || song < -1 || song >= count) return 0;
        return song < 0 ? (1u << count) - 1 : 1u << song;
    }

    int MusicPacks::Bytes(int index, int song) const
    {
        if (!Selection(index, song)) return 0;
        const auto& album = catalog_->albums[index];
        return int(song < 0 ? album.bytes : album.entries[song].bytes);
    }

    const wchar_t* MusicPacks::SongTitle(int index, int song) const
    {
        return song >= 0 && song < Tracks(index) ? catalog_->albums[index].entries[song].title.c_str() : L"";
    }

    bool MusicPacks::InQueue(int index, const Music& music, int song) const
    {
        const unsigned selected = Selection(index, song);
        if (!selected) return false;
        for (int i = 0; i < Tracks(index); ++i) {
            if (!(selected & (1u << i))) continue;
            const auto& track = catalog_->albums[index].entries[i];
            bool found = false;
            for (int j = 0; j < music.Count(); ++j) {
                const auto& item = music.At(j);
                if ((item.remote || !item.path.empty()) &&
                    Music::SameRecording(item, track.digest.c_str(), track.title.c_str(), track.milliseconds / 1000.f)) {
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
        if (!selected) return false;
        for (int i = 0; i < Tracks(index); ++i)
            if ((selected & (1u << i)) && catalog_->paths[index][i].empty()) return false;
        return true;
    }

    std::vector<Music::Entry> MusicPacks::Playlist() const
    {
        std::vector<Music::Entry> tracks;
        std::set<std::wstring_view> seen;
        for (size_t i = 0; i < catalog_->albums.size(); ++i) {
            const auto& album = catalog_->albums[i];
            if (album.adult) continue;
            for (size_t j = 0; j < album.entries.size(); ++j) {
                const auto& song = album.entries[j];
                if (!song.autoplay || !seen.insert(song.digest).second) continue;
                tracks.push_back({song.title, song.key.empty() ? song.digest : song.key, catalog_->paths[i][j],
                    1, song.milliseconds / 1000.f, album.release, album.archive, song.digest, song.offset,
                    song.bytes, album.bytes, song.chunks});
            }
        }
        return tracks;
    }

    std::vector<unsigned char> MusicPacks::FetchTrack(const Music::Entry& entry,
        const std::function<bool(const unsigned char*, size_t)>& onChunk)
    {
        try {
            std::vector<unsigned char> result;
            Receive(entry.release, entry.archive, entry.archiveBytes, entry.offset, entry.size, true,
                [&](const unsigned char* bytes, DWORD count, DWORD total) {
                    if (result.empty()) result.reserve(total);
                    result.insert(result.end(), bytes, bytes + count);
                    if (onChunk && !onChunk(bytes, count)) throw Problem{L"Playback canceled"};
                });
            return result;
        } catch (...) { return {}; }
    }

    void MusicPacks::Refresh()
    {
        if (Busy()) { refreshAfterJob_ = true; return; }
        if (sync_) return;
        sync_ = std::make_shared<Sync>();
        Sync::Run(sync_, catalog_);
    }

    bool MusicPacks::PollCatalog()
    {
        if (!sync_ || Busy() || !sync_->complete.load(std::memory_order_acquire)) return false;
        auto update = std::move(sync_);
        if (!update->data) return false;
        catalog_ = std::move(update->data);
        return update->changed;
    }

    bool MusicPacks::CanSupport(int index) const
    {
        return Tracks(index) && StoreEdition() && SupportFor(catalog_->albums[index]);
    }

    bool MusicPacks::OpenFolder(HWND window, int index) const
    {
        if (!Tracks(index)) return false;
        std::error_code error;
        const auto root = Root();
        if (root.empty()) return false;
        auto folder = root / catalog_->albums[index].name;
        if (!fs::is_directory(folder, error)) {
            for (const auto& track : catalog_->paths[index]) {
                if (!track.empty()) { folder = fs::path(track).parent_path(); break; }
            }
        }
        return fs::is_directory(folder, error) &&
            reinterpret_cast<INT_PTR>(ShellExecuteW(window, L"open", folder.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) > 32;
    }

    bool MusicPacks::Start(HWND window, int index, Action action, int song)
    {
        if (Busy() || !Selection(index, song) ||
            (action == Action::support && (song != -1 || !CanSupport(index)))) return false;
        // Never let an earlier disk scan overwrite newly installed tracks.
        if (sync_) {
            sync_->canceled = true;
            sync_.reset();
            refreshAfterJob_ = true;
        }
        job_ = std::make_shared<Work>();
        job_->album = catalog_->albums[index];
        job_->index = index;
        job_->song = song;
        Work::Run(job_, window, action);
        return true;
    }

    bool MusicPacks::Finish(Result& result)
    {
        if (!Busy() || !job_->complete.load(std::memory_order_acquire)) return false;
        result = std::move(job_->result);
        auto& paths = catalog_->paths[job_->index];
        for (size_t i = 0; i < paths.size(); ++i) {
            if (job_->song >= 0 && job_->song != int(i)) continue;
            if (result.success) paths[i] = result.tracks[job_->song >= 0 ? 0 : i].path;
        }
        job_.reset();
        if (refreshAfterJob_) {
            refreshAfterJob_ = false;
            Refresh();
        }
        return true;
    }
}
