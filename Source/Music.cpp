#include "Music.h"
#include "Memory budget.h"
#include "Music packs.h"

#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <shlwapi.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstring>
#include <numbers>
#include <random>
#include <fstream>
#include <filesystem>
#include <unordered_map>
#include <bcrypt.h>
#pragma comment(lib,"bcrypt.lib")

namespace star
{
    using Microsoft::WRL::ComPtr;

    namespace
    {
        // Retired recordings can be relinked by adding their original audio.
        struct Retired { const wchar_t* key; const wchar_t* digest; };
        constexpr Retired retired[] = {
#define PUV_RETIRED(key, hash) { L ## key, L ## hash },
#include "../Shared/Music tracks.inc"
#undef PUV_RETIRED
        };
        constexpr float tau = 2.0f * std::numbers::pi_v<float>;
        constexpr std::array<float, 4> cuts{ 45.0f, 260.0f, 2400.0f, 12000.0f };
    }

    namespace
    {
        bool Matches(std::span<const BYTE> data,const std::wstring& expected)
        {
            BYTE digest[32]{};
            if (expected.size()!=64 || BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,
                const_cast<BYTE*>(data.data()),ULONG(data.size()),digest,sizeof(digest))<0) return false;
            constexpr auto hex=L"0123456789abcdef";
            for(size_t i=0;i<32;++i) if(expected[i*2]!=hex[digest[i]>>4] || expected[i*2+1]!=hex[digest[i]&15]) return false;
            return true;
        }
    }

    // Local file identity travels with the playlist. Paths stay in this user profile.
    std::wstring Music::Fingerprint(const std::wstring& path, const std::atomic<bool>* canceled)
    {
        std::ifstream input(std::filesystem::path(path), std::ios::binary);
        if (!input) return {};
        BCRYPT_HASH_HANDLE hash{};
        if (BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE,&hash,nullptr,0,nullptr,0,0)<0) return {};
        std::array<BYTE,65536> block{};
        BYTE digest[32]{};
        bool ok = true;
        while (input && ok && !(canceled && *canceled)) {
            input.read(reinterpret_cast<char*>(block.data()),block.size());
            if (input.gcount()) ok = BCryptHashData(hash,block.data(),ULONG(input.gcount()),0)>=0;
        }
        ok = ok && input.eof() && BCryptFinishHash(hash,digest,sizeof(digest),0)>=0;
        BCryptDestroyHash(hash);
        if (!ok) return {};
        std::wstring result;
        for (auto v : digest) {
            const wchar_t* hex = L"0123456789abcdef";
            result += hex[v>>4]; result += hex[v&15];
        }
        return result;
    }

    namespace
    {
        constexpr wchar_t library[] = L"Software\\PUvniverse\\Tracks";
        std::wstring KnownPath(const std::wstring& key, const std::atomic<bool>& canceled)
        {
            wchar_t path[32768]{};
            DWORD bytes = sizeof(path);
            if (RegGetValueW(HKEY_CURRENT_USER,library,key.c_str(),RRF_RT_REG_SZ,nullptr,path,&bytes) != ERROR_SUCCESS) return {};
            return Music::Fingerprint(path,&canceled)==key ? path : L"";
        }
    }

    void Music::Catalog(std::vector<Entry> songs,bool startup)
    {
        // A refresh may finish after a local import or manual playback.
        // Never replace an active voice or a queue the listener has edited.
        startup=startup && !playing_ && !loading_.valid() && current_.samples.empty() &&
            queue_.size()==defaults_.size() && std::all_of(queue_.begin(),queue_.end(),[](const auto& t){return t.remote;});
        defaults_=std::move(songs);
        if (startup) {
            queue_=defaults_;
            std::shuffle(queue_.begin(),queue_.end(),std::mt19937{std::random_device{}()});
            track_=0;
        }
    }

    void Music::Restore()
    {
        queue_=defaults_;
        std::shuffle(queue_.begin(),queue_.end(),std::mt19937{std::random_device{}()});
        ChangeTrack(0);
    }

    void Music::Pick(int index)
    {
        if (index < 0 || index >= Count()) return;
        if (index == track_) return TogglePlayback();
        ChangeTrack(index);
        if (!playing_) Play();
    }

    void Music::PlayNext(int index)
    {
        if(index<0 || index>=Count() || index==track_ || index==track_+1) return;
        auto item=std::move(queue_[index]);
        queue_.erase(queue_.begin()+index);
        if(index<track_) --track_;
        queue_.insert(queue_.begin()+track_+1,std::move(item));
    }

    void Music::Edit(int command)
    {
        if (!Count()) return;
        if (command == 1 || command == -1) {
            int target = std::clamp(track_+command,0,Count()-1);
            std::swap(queue_[track_],queue_[target]);
            track_=target;
        } else if (command == 2 && Count()>1) {
            queue_.erase(queue_.begin()+track_);
            ChangeTrack(std::min(track_,Count()-1));
        } else if (command == 3) {
            // Shuffle every position while keeping the current audio running.
            std::mt19937 random(std::random_device{}());
            for (int i=Count()-1; i>0; --i) {
                const int j=std::uniform_int_distribution<int>(0,i)(random);
                std::swap(queue_[i],queue_[j]);
                if (track_==i) track_=j;
                else if (track_==j) track_=i;
            }
        }
    }

    Music::PreparedImport Music::ReadTracks(const std::vector<std::wstring>& paths, std::vector<Entry> queue,
        int pick, const std::atomic<bool>& canceled)
    {
        PreparedImport batch;
        if (canceled || FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED))) return {};
        if (SUCCEEDED(MFStartup(MF_VERSION))) {
            try {
                for (const auto& path : paths) {
                    if (canceled || !MemoryAvailable()) break;
                    std::error_code ec;
                    if (std::filesystem::file_size(path,ec)>256*MiB || ec) continue;
                    auto key=Fingerprint(path,&canceled);
                    if (key.empty() || (pick>=0 && key!=queue[pick].key)) continue;
                    Entry entry{std::filesystem::path(path).stem().wstring(),key,path};
                    DecodeBytes(path,{},&canceled,&entry.duration);
                    if (!entry.duration) continue;
                    size_t slot=queue.size();
                    for (size_t i=0; i<queue.size(); ++i) if (queue[i].key==key) {
                        queue[i]=entry;
                        slot=i;
                    }
                    if (slot==queue.size()) {
                        if (slot>=1000) continue;
                        queue.push_back(std::move(entry));
                    }
                    if (std::find(batch.local.begin(),batch.local.end(),slot)==batch.local.end())
                        batch.local.push_back(slot);
                    ++batch.loaded;
                }
                batch.tracks=std::move(queue);
                batch.pick=pick;
            } catch (...) { batch={}; }
            MFShutdown();
        }
        CoUninitialize();
        return batch;
    }

    bool Music::StartImport(std::vector<std::wstring> paths, ImportKind kind, int pick)
    {
        if (Importing() || paths.empty() || (kind!=ImportKind::tracks && paths.size()!=1) ||
            (kind==ImportKind::relink ? pick<0 || pick>=Count() : pick!=-1)) return false;
        const bool playlist=kind==ImportKind::playlist || kind==ImportKind::saved;
        try {
            import_={kind,playlist ? std::filesystem::path(paths.front()).stem().wstring() : L"",paths.size()};
            importCanceled_=false;
            // The worker never reads a live queue or touches a voice. Only
            // the cancellation flag is shared with the render thread.
            importing_=std::async(std::launch::async, [paths=std::move(paths), playlist, pick,
                source=playlist ? defaults_ : queue_, &canceled=importCanceled_]() mutable {
                if (!playlist) return ReadTracks(paths,std::move(source),pick,canceled);
                PreparedImport batch;
                if (ReadList(paths.front(),source,canceled,batch.tracks)) batch.loaded=1;
                return batch;
            });
            return true;
        } catch (...) { return false; }
    }

    bool Music::FinishImport(ImportResult& result)
    {
        if (!Importing() || importing_.wait_for(std::chrono::seconds(0))!=std::future_status::ready) return false;
        result=std::move(import_);
        result.canceled=importCanceled_;
        PreparedImport batch;
        try { batch=importing_.get(); }
        catch (...) { return true; }
        if (result.canceled || !batch.loaded) return true;
        result.loaded=batch.loaded;
        const bool playlist=result.kind==ImportKind::playlist || result.kind==ImportKind::saved;
        // Playback may have measured tracks since the worker copied the queue.
        // Keep those timings unless the import revalidated the same recording.
        if (!playlist) for (size_t i=0; i<queue_.size(); ++i) {
            const auto& live=queue_[i];
            if (live.duration!=batch.tracks[i].duration && std::none_of(batch.local.begin(),batch.local.end(),
                [&](size_t slot) { return batch.tracks[slot].key==live.key; }))
                batch.tracks[i].duration=live.duration;
        }
        // Defer path registration until acceptance. Canceled imports must not
        // silently relink the next playlist the user opens.
        for (size_t slot : batch.local) {
            const auto& item=batch.tracks[slot];
            RegSetKeyValueW(HKEY_CURRENT_USER,library,item.key.c_str(),REG_SZ,item.path.c_str(),
                DWORD((item.path.size()+1)*sizeof(wchar_t)));
        }
        const bool retry=!playlist && Count() && current_.samples.empty() &&
            At(track_).path!=batch.tracks[track_].path;
        queue_=std::move(batch.tracks);
        if (playlist) ChangeTrack(0);
        else if (retry) ChangeTrack(track_);
        if (batch.pick>=0) Pick(batch.pick);
        return true;
    }

    bool Music::SameRecording(const Entry& item, const wchar_t* digest, const wchar_t* title, float duration)
    {
        // A live entry and a saved local copy have the same content hash.
        return item.key==digest || (!item.digest.empty() && item.digest==digest);
    }

    bool Music::AddVerifiedTracks(std::vector<Entry> tracks)
    {
        const auto find = [&](const Entry& track) {
            return std::find_if(queue_.begin(), queue_.end(), [&](const Entry& item) {
                return SameRecording(item, track.key.c_str(), track.title.c_str(), track.duration);
            });
        };
        const auto additional = std::count_if(tracks.begin(), tracks.end(), [&](const Entry& track) {
            return find(track) == queue_.end();
        });
        if (queue_.size() + additional > 1000) return false;
        queue_.reserve(queue_.size() + additional);
        for (auto& track : tracks) {
            RegSetKeyValueW(HKEY_CURRENT_USER, library, track.key.c_str(), REG_SZ,
                track.path.c_str(), DWORD((track.path.size() + 1) * sizeof(wchar_t)));
            auto slot = find(track);
            if (slot == queue_.end()) queue_.push_back(std::move(track));
            else if (slot->remote) {
                slot->path=track.path;
                for(auto& song:defaults_) if(song.digest==track.key) song.path=track.path;
            }
            else *slot = std::move(track);
        }
        if (current_.samples.empty() && voice_ == nullptr && playing_) ChangeTrack(track_);
        return true;
    }

    bool Music::SaveList(const std::wstring& path) const
    {
        std::ofstream out(std::filesystem::path(path),std::ios::binary);
        out << "PUvniverse playlist 1\n";
        for (const auto& item:queue_) {
            std::string utf8(item.title.size()*4+1,0);
            int size=WideCharToMultiByte(CP_UTF8,0,item.title.data(),int(item.title.size()),utf8.data(),int(utf8.size()),nullptr,nullptr);
            utf8.resize(size);
            for (auto c:item.key) out.put(char(c));
            out << '\t' << std::lround(item.duration*1000) << '\t' << utf8 << '\n';
        }
        return bool(out.flush());
    }

    bool Music::ReadList(const std::wstring& path, const std::vector<Entry>& catalog,
        const std::atomic<bool>& canceled, std::vector<Entry>& list)
    {
        std::ifstream in(std::filesystem::path(path),std::ios::binary|std::ios::ate);
        if (!in || in.tellg()>1024*1024) return false;
        in.seekg(0);
        std::unordered_map<std::wstring,std::wstring> known;
        std::string line;
        if (!std::getline(in,line) || (line!="PUvniverse playlist 1" && line!="PUvniverse playlist 1\r")) return false;
        while (std::getline(in,line)) {
            if (canceled) return false;
            if (!line.empty() && line.back()=='\r') line.pop_back();
            size_t a=line.find('\t'), b=line.find('\t',a+1);
            if (a==std::string::npos || b==std::string::npos || b<=a+1 || b-a>10 || b+1>=line.size() ||
                line.size()>1200 || line.find_first_not_of("0123456789",a+1)!=b || list.size()>=1000) return false;
            std::wstring key(line.begin(),line.begin()+a);
            const auto song = std::find_if(catalog.begin(),catalog.end(),
                [&](const Entry& track) { return key==track.key || key==track.digest; });
            if (song != catalog.end()) {
                list.push_back(*song);
            } else {
                for (const auto& old : retired) if (key == old.key) key = old.digest;
                if (key.size()!=64 || key.find_first_not_of(L"0123456789abcdef")!=std::wstring::npos) return false;
                wchar_t title[260]{};
                if (!MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,line.c_str()+b+1,-1,title,260) ||
                    wcspbrk(title,L"/\\:\r\n\t") || !*title) return false;
                auto [it,inserted]=known.try_emplace(key);
                if (inserted) it->second=KnownPath(key,canceled);
                list.push_back({title,key,it->second,0,float(std::atoi(line.c_str()+a+1))/1000});
            }
        }
        return !list.empty() && in.eof() && !canceled;
    }

    Music::~Music() { Shutdown(); }

    Music::Audio Music::Decode(Entry entry)
    {
        return Load(std::move(entry),{});
    }

    Music::Audio Music::Load(Entry entry,const std::shared_ptr<Stream>& stream)
    {
        if (!MemoryAvailable()) return {};
        if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return {};
        Audio result;
        if (SUCCEEDED(MFStartup(MF_VERSION)))
        {
            try { result = ReadAudio(entry,stream); }
            catch (...) { result={}; }
            MFShutdown();
        }
        CoUninitialize();
        return result;
    }

    Music::Audio Music::ReadAudio(const Entry& entry,const std::shared_ptr<Stream>& stream)
    {
        if (!entry.remote) return DecodeBytes(entry.path,{});
        if (!entry.path.empty() && Fingerprint(entry.path)==entry.digest) return DecodeBytes(entry.path,{});
        if (!entry.size || !MemoryAvailable(uint64_t(entry.size)*2+16*MiB)) return {};

        // Start after the first authenticated 256 KiB. Media Foundation decodes
        // the complete track from byte zero for gapless continuation and seeking.
        constexpr size_t block=262144;
        std::vector<BYTE> prefix;
        auto bytes=MusicPacks::FetchTrack(entry,[&](const BYTE* p,size_t count) {
            if (stream && stream->canceled) return false;
            if (stream && !entry.chunks.empty() && entry.size>block && prefix.size()<block) {
                prefix.insert(prefix.end(),p,p+std::min(count,block-prefix.size()));
                if (prefix.size()==block) {
                    if (!Matches(prefix,entry.chunks.front())) return false;
                    auto lead=DecodeBytes({},prefix);
                    if (!lead.samples.empty() && lead.Frames()>lead.format.nSamplesPerSec) {
                        stream->opening=std::move(lead);
                        stream->ready=true;
                    }
                }
            }
            return true;
        });
        if ((stream && stream->canceled) || bytes.size()!=entry.size || !Matches(bytes,entry.digest)) return {};
        return DecodeBytes({},bytes);
    }

    Music::Audio Music::DecodeBytes(const std::wstring& path,std::span<const BYTE> data,
        const std::atomic<bool>* canceled, float* duration)
    {
        if (canceled && *canceled) return {};
        ComPtr<IMFSourceReader> reader;
        if (data.empty()) {
            if (path.empty() || FAILED(MFCreateSourceReaderFromURL(path.c_str(),nullptr,&reader))) return {};
        } else {
            ComPtr<IStream> memory;
            memory.Attach(SHCreateMemStream(data.data(),UINT(data.size())));
            ComPtr<IMFByteStream> bytes;
            if (!memory || FAILED(MFCreateMFByteStreamOnStream(memory.Get(), &bytes))) return {};
            ComPtr<IMFAttributes> attributes;
            if (FAILED(bytes.As(&attributes)) ||
                FAILED(attributes->SetString(MF_BYTESTREAM_CONTENT_TYPE,L"audio/mpeg")) ||
                FAILED(attributes->SetString(MF_BYTESTREAM_ORIGIN_NAME,L"Track.mp3")) ||
                FAILED(MFCreateSourceReaderFromByteStream(bytes.Get(),nullptr,&reader))) return {};
        }
        ComPtr<IMFMediaType> type;
        if (FAILED(MFCreateMediaType(&type)) ||
            FAILED(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio)) ||
            FAILED(type->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_PCM)) ||
            FAILED(type->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, 16)) ||
            FAILED(reader->SetCurrentMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM, nullptr, type.Get())) ||
            FAILED(reader->GetCurrentMediaType(MF_SOURCE_READER_FIRST_AUDIO_STREAM, &type))) return {};

        UINT32 rate = 0, channels = 0, bits = 0;
        if (FAILED(type->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &rate)) ||
            FAILED(type->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &channels)) ||
            FAILED(type->GetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, &bits)) ||
            !rate || channels < 1 || channels > 2 || bits != 16) return {};

        Audio audio;
        audio.format.wFormatTag = WAVE_FORMAT_PCM;
        audio.format.nChannels = static_cast<WORD>(channels);
        audio.format.nSamplesPerSec = rate;
        audio.format.wBitsPerSample = 16;
        audio.format.nBlockAlign = static_cast<WORD>(channels * sizeof(short));
        audio.format.nAvgBytesPerSec = rate * audio.format.nBlockAlign;

        size_t samples = 0;
        for (;;)
        {
            if (canceled && *canceled) return {};
            DWORD flags = 0;
            ComPtr<IMFSample> sample;
            if (FAILED(reader->ReadSample(MF_SOURCE_READER_FIRST_AUDIO_STREAM, 0, nullptr, &flags, nullptr, &sample)) ||
                (flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED))) return {};
            if (sample)
            {
                ComPtr<IMFMediaBuffer> buffer;
                DWORD length = 0;
                if (FAILED(sample->GetTotalLength(&length)) || length % audio.format.nBlockAlign) return {};
                const size_t start = samples;
                constexpr size_t maxSamples = XAUDIO2_MAX_BUFFER_BYTES / sizeof(short);
                const size_t needed = start + length / sizeof(short);
                if (needed > maxSamples) return {};
                samples = needed;
                // Every sample is decoded and validated during import, but
                // only playback and export retain the entire PCM buffer.
                if (duration) {
                    if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
                    continue;
                }
                if (FAILED(sample->ConvertToContiguousBuffer(&buffer))) return {};
                const size_t capacity = audio.samples.capacity();
                if (needed > capacity)
                {
                    // A growing vector holds both buffers during the copy. Check
                    // the entire new allocation while the old one is still live.
                    const size_t next = std::max(needed, std::min(maxSamples, capacity + capacity / 2));
                    if (!MemoryAvailable(next * sizeof(short))) return {};
                    audio.samples.reserve(next);
                }
                audio.samples.resize(needed);
                BYTE* contents = nullptr;
                if (FAILED(buffer->Lock(&contents, nullptr, nullptr))) return {};
                if (length) std::memcpy(audio.samples.data() + start, contents, length);
                buffer->Unlock();
            }
            if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
        }
        if (duration && MemoryAvailable(samples*sizeof(short))) *duration=float(samples/channels)/rate;
        return audio;
    }

    const wchar_t* Music::Title() const { return Count()?queue_[track_].title.c_str():L"No music selected"; }

    const wchar_t* Music::Status() const
    {
        if (error_) return error_;
        if (loading_.valid() && !voice_) return L"Loading track…";
        if (partial_ && voice_ && position_+.26f>=float(current_.Frames())/current_.format.nSamplesPerSec)
            return L"Buffering…";
        return nullptr;
    }

    float Music::Duration() const
    {
        if (partial_ && Count()) return At(track_).duration;
        const auto& audio = current_;
        return audio.format.nSamplesPerSec ? float(audio.Frames()) / audio.format.nSamplesPerSec : clipDuration_;
    }

    void Music::Prepare()
    {
        if (loading_.valid() || !Count() || !current_.samples.empty()) return;
        try {
            pendingKey_=At(track_).key;
            stream_=std::make_shared<Stream>();
            loading_=std::async(std::launch::async,Load,At(track_),stream_);
        }
        catch (const std::exception&)
        {
            error_ = L"Could not load music";
            playing_ = false;
        }
    }

    void Music::DestroyVoice()
    {
        ResetSpectrum();
        if (!voice_) return;
        voice_->DestroyVoice();
        voice_ = nullptr;
        lead_={};
    }

    void Music::Shutdown()
    {
        if(stream_) stream_->canceled=true;
        CancelImport();
        DestroyVoice();
        if (output_) output_->DestroyVoice();
        output_ = nullptr;
        engine_.Reset();
        playing_ = false;
        if (Importing()) importing_={};
    }

    void Music::StartVoice()
    {
        const auto& audio = current_;
        if (!playing_ || voice_ || audio.samples.empty()) return;
        // A truncated MP3 can end on an incomplete frame. Keep the final
        // quarter second for the fully decoded buffer.
        const size_t length = audio.Frames()-(partial_?audio.format.nSamplesPerSec/4:0);
        firstFrame_ = std::min(static_cast<size_t>(position_ * audio.format.nSamplesPerSec), length);
        if (firstFrame_ == length) return;

        if (!engine_ && FAILED(XAudio2Create(&engine_))) engine_.Reset();
        if (engine_ && !output_ && FAILED(engine_->CreateMasteringVoice(&output_))) output_ = nullptr;
        HRESULT result = output_ ? engine_->CreateSourceVoice(&voice_, &audio.format) : E_FAIL;
        if (SUCCEEDED(result))
        {
            XAUDIO2_BUFFER buffer{};
            buffer.Flags = partial_?0:XAUDIO2_END_OF_STREAM;
            buffer.AudioBytes = static_cast<UINT32>((length - firstFrame_) * audio.format.nBlockAlign);
            buffer.pAudioData = reinterpret_cast<const BYTE*>(audio.samples.data() + firstFrame_ * audio.format.nChannels);
            ApplyVolume();
            result = voice_->SubmitSourceBuffer(&buffer);
            if (SUCCEEDED(result)) result = voice_->Start();
        }
        if (FAILED(result))
        {
            DestroyVoice();
            playing_ = false;
            error_ = L"Audio output unavailable";
        }
    }

    void Music::TogglePlayback()
    {
        if (playing_)
        {
            playing_ = false;
            DestroyVoice();
            return;
        }
        Play();
    }

    void Music::Play()
    {
        if (!Count()) {error_=L"Add music in the playlist";return;}
        error_ = nullptr;
        if (position_ >= Duration()) position_ = 0.0f;
        playing_ = true;
        Prepare();
        StartVoice();
    }

    void Music::ChangeTrack(int index)
    {
        DestroyVoice();
        if(stream_) stream_->canceled=true;
        partial_=false;
        current_ = {};
        track_ = index;
        if(!Count()) {position_=0;playing_=false;return;}
        position_ = 0.0f;
        error_ = nullptr;
        Prepare();
        StartVoice();
    }

    void Music::Select(int direction)
    {
        const int count = Count();
        if(!count) return;
        ChangeTrack((track_ + direction + count) % count);
    }

    void Music::Seek(float seconds)
    {
        if (Duration() <= 0.0f) return;
        DestroyVoice();
        position_ = std::clamp(seconds, 0.0f, Duration());
        StartVoice();
    }

    void Music::SetVolume(float volume)
    {
        volume_ = std::clamp(volume, 0.0f, 1.0f);
        muted_ = false;
        ApplyVolume();
    }

    void Music::ToggleMute()
    {
        muted_ = !muted_;
        ApplyVolume();
    }

    void Music::ApplyVolume()
    {
        if (voice_) voice_->SetVolume(muted_ ? 0.0f : volume_);
    }

    void Music::CycleRepeat()
    {
        if (repeat_ == Repeat::off) repeat_ = Repeat::one;
        else if (repeat_ == Repeat::one) repeat_ = Repeat::all;
        else repeat_ = Repeat::off;
    }

    void Music::ResetSpectrum()
    {
        hasSpectrum_ = false;
        averageFlux_ = 0.0f;
        untilAnalysis_ = 0.0f;
    }

    void Music::Update(float delta, bool visualize, bool scrubbing)
    {
        pulseAge_ = std::min(pulseAge_ + delta, 1.0f);
        if (stream_ && Count() && stream_->ready.exchange(false) && !stream_->canceled && pendingKey_==At(track_).key) {
            partial_=true;
            current_=std::move(stream_->opening);
            StartVoice();
        }
        if (loading_.valid() && loading_.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
        {
            auto audio = loading_.get();
            const bool stale=stream_->canceled || !Count() || pendingKey_!=At(track_).key;
            stream_.reset();
            if (stale) Prepare();
            else if (audio.samples.empty())
            {
                DestroyVoice();
                current_={};
                partial_=playing_=false;
                error_ = MemoryAvailable() ? L"Track unavailable · retry or add local music" : L"Free memory to load music";
            }
            else {
                // The voice owns pointers into the prefix until it consumes
                // the first buffer. Queue only the missing PCM frames.
                if (partial_ && voice_) {
                    const size_t offset=current_.Frames()-current_.format.nSamplesPerSec/4;
                    if (audio.Frames()>offset && current_.format.nSamplesPerSec==audio.format.nSamplesPerSec &&
                        current_.format.nChannels==audio.format.nChannels) {
                        lead_=std::move(current_);
                        XAUDIO2_BUFFER tail{};
                        tail.Flags=XAUDIO2_END_OF_STREAM;
                        tail.AudioBytes=UINT32((audio.Frames()-offset)*audio.format.nBlockAlign);
                        tail.pAudioData=reinterpret_cast<const BYTE*>(audio.samples.data()+offset*audio.format.nChannels);
                        if(FAILED(voice_->SubmitSourceBuffer(&tail))) DestroyVoice();
                    } else DestroyVoice();
                }
                partial_=false;
                current_ = std::move(audio);
                queue_[track_].duration = Duration();
                StartVoice();
            }
        }

        bool ended = false;
        if (voice_)
        {
            XAUDIO2_VOICE_STATE state{};
            voice_->GetState(&state);
            if (state.BuffersQueued<2 && !lead_.samples.empty()) lead_={};
            ended = !partial_ && state.BuffersQueued == 0;
            position_ = ended ? Duration() : std::min(Duration(), float(firstFrame_ + state.SamplesPlayed) /
                current_.format.nSamplesPerSec);
        }
        else ended = playing_ && !partial_ && Duration() > 0.0f && position_ >= Duration();

        if (ended && !scrubbing)
        {
            DestroyVoice();
            if (repeat_ == Repeat::one) Seek(0.0f);
            else if (track_ + 1 < Count() || repeat_ == Repeat::all) Select(1);
            else playing_ = false;
        }

        untilAnalysis_ -= delta;
        if (!voice_ || !visualize)
        {
            measured_ = {};
            targetLoudness_ = targetBrightness_ = targetStereoWidth_ = 0.0f;
            ResetSpectrum();
        }
        else if (untilAnalysis_ <= 0.0f)
        {
            untilAnalysis_ = std::max(0.0f, untilAnalysis_ + 1.0f / 30.0f);
            Measure(current_);
        }
        Smooth(delta);
    }

    void Music::AnalyzeAt(const Audio& audio, float position)
    {
        position_ = position;
        pulseAge_ = std::min(pulseAge_ + 1.f/30,1.f);
        Measure(audio);
        Smooth(1.f/30);
    }

    void Music::Smooth(float delta)
    {
        const auto smooth = [delta](float previous, float target)
        {
            const float rate = target > previous ? 22.0f : 7.0f;
            return std::lerp(previous, target, 1.0f - std::exp(-delta * rate));
        };
        for (size_t i = 0; i < bands_.size(); ++i) bands_[i] = smooth(bands_[i], measured_[i]);
        loudness_ = smooth(loudness_, targetLoudness_);
        const float toneBlend = 1.0f - std::exp(-delta * 5.0f);
        brightness_ = std::lerp(brightness_, targetBrightness_, toneBlend);
        stereoWidth_ = std::lerp(stereoWidth_, targetStereoWidth_, toneBlend);
    }

    void Music::Measure(const Audio& audio)
    {
        // Analyze a short, centered window around the playback cursor.
        static const auto window = [] {
            std::array<float, fftSize> weights{};
            for (size_t i = 0; i < fftSize; ++i)
                weights[i] = 0.42f - 0.5f * std::cos(tau * i / fftSize) + 0.08f * std::cos(2.0f * tau * i / fftSize);
            return weights;
        }();
        std::array<std::complex<float>, fftSize> spectrum{};
        const auto center = static_cast<size_t>(position_ * audio.format.nSamplesPerSec);
        const size_t start = center > fftSize / 2 ? center - fftSize / 2 : 0;
        const int channels = audio.format.nChannels;
        size_t reversed = 0;
        float squareSum = 0.0f, sideSquareSum = 0.0f;
        for (size_t i = 0; i < fftSize; ++i)
        {
            float sample = 0.0f;
            if (start + i < audio.Frames())
            {
                const size_t frame = (start + i) * channels;
                const float left = audio.samples[frame] / 32768.0f;
                const float right = audio.samples[frame + channels - 1] / 32768.0f;
                sample = 0.5f * (left + right);
                const float side = 0.5f * (left - right);
                sideSquareSum += side * side;
            }
            squareSum += sample * sample;
            spectrum[reversed] = sample * window[i];
            size_t bit = fftSize / 2;
            while (bit && (reversed & bit)) { reversed ^= bit; bit >>= 1; }
            reversed ^= bit;
        }
        for (size_t span = 2; span <= fftSize; span *= 2)
        {
            const auto step = std::polar(1.0f, -tau / span);
            const size_t half = span / 2;
            auto factor = std::complex(1.0f, 0.0f);
            for (size_t i = 0; i < half; ++i)
            {
                for (size_t j = i; j < fftSize; j += span)
                {
                    const auto a = spectrum[j];
                    const auto b = factor * spectrum[j + half];
                    spectrum[j] = a + b;
                    spectrum[j + half] = a - b;
                }
                factor *= step;
            }
        }

        std::array<float, 3> peaks{};
        float flux = 0.0f, magnitudeSum = 0.0f, weightedFrequency = 0.0f;
        const float hertzPerBin = float(audio.format.nSamplesPerSec) / fftSize;
        for (size_t i = 1; i < spectrum.size() / 2; ++i)
        {
            const float frequency = i * hertzPerBin;
            if (frequency < cuts.front()) continue;
            if (frequency >= cuts.back()) break;
            const size_t band = frequency < cuts[1] ? 0 : frequency < cuts[2] ? 1 : 2;
            const float magnitude = std::abs(spectrum[i]) / fftSize;
            peaks[band] = std::max(peaks[band], magnitude);
            magnitudeSum += magnitude;
            weightedFrequency += frequency * magnitude;

            // Positive spectral flux detects new attacks separately from average level.
            const float compressed = std::sqrt(magnitude);
            if (hasSpectrum_ && frequency < 8000.0f)
                flux += std::max(0.0f, compressed - previousSpectrum_[i]) * (frequency < 750.0f ? 2.0f : 1.0f);
            previousSpectrum_[i] = compressed;
        }

        for (size_t band = 0; band < measured_.size(); ++band)
        {
            const float strength = (20.0f * std::log10(std::max(peaks[band], 0.00001f)) + 75.0f) / 57.0f;
            measured_[band] = std::clamp(strength, 0.0f, 1.0f);
        }
        targetLoudness_ = std::min(1.0f, 4.2f * std::sqrt(squareSum / fftSize));
        targetStereoWidth_ = std::sqrt(sideSquareSum / std::max(squareSum + sideSquareSum, 0.00001f));
        const float centerHz = weightedFrequency / std::max(magnitudeSum, 0.00001f);
        targetBrightness_ = std::clamp(std::log2(std::max(1.0f, centerHz) / 140.0f) / 5.5f, 0.0f, 1.0f);

        flux *= hertzPerBin / 8000.0f;
        const float threshold = 0.00065f + 1.55f * averageFlux_;
        if (hasSpectrum_ && pulseAge_ > 0.17f && targetLoudness_ > 0.06f && flux > threshold)
        {
            pulseAge_ = 0.0f;
            pulseStrength_ = std::clamp(0.34f + (flux / threshold - 1.0f) * 0.75f, 0.0f, 1.0f);
        }
        if (hasSpectrum_) averageFlux_ = std::lerp(averageFlux_, flux, 0.08f);
        hasSpectrum_ = true;
    }
}
