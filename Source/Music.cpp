#include "Music.h"
#include "Memory budget.h"
#include "Resources.h"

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
#include <bcrypt.h>
#pragma comment(lib,"bcrypt.lib")

namespace star
{
    using Microsoft::WRL::ComPtr;

    namespace
    {
        struct Track
        {
            int resource;
            const wchar_t* key;
            const wchar_t* title;
            float seconds;
        };
        // Saved lists identify each recording by a permanent key, independent of order.
        constexpr Track playlist[] = {
#define PUV_TRACK(resource, key, title, file, ms) { resource, L ## key, L ## title, ms / 1000.0f },
#define PUV_RETIRED(key, hash)
#include "../Shared/Music tracks.inc"
#undef PUV_RETIRED
#undef PUV_TRACK
        };
        // Retired recordings can be relinked by adding their original audio.
        struct Retired { const wchar_t* key; const wchar_t* digest; };
        constexpr Retired retired[] = {
#define PUV_TRACK(resource, key, title, file, ms)
#define PUV_RETIRED(key, hash) { L ## key, L ## hash },
#include "../Shared/Music tracks.inc"
#undef PUV_RETIRED
#undef PUV_TRACK
        };
        constexpr float tau = 2.0f * std::numbers::pi_v<float>;
        constexpr std::array<float, 4> cuts{ 45.0f, 260.0f, 2400.0f, 12000.0f };
    }

    namespace
    {
        Music::Entry Builtin(const Track& track)
        {
            return {track.title, track.key, L"", track.resource, track.seconds};
        }

    }

    // Local file identity travels with the playlist. Paths stay in this user profile.
    std::wstring Music::Fingerprint(const std::wstring& path)
    {
        std::ifstream input(std::filesystem::path(path), std::ios::binary);
        if (!input) return {};
        BCRYPT_HASH_HANDLE hash{};
        if (BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE,&hash,nullptr,0,nullptr,0,0)<0) return {};
        std::array<BYTE,65536> block{};
        BYTE digest[32]{};
        bool ok = true;
        while (input && ok) {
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
        std::wstring KnownPath(const std::wstring& key)
        {
            wchar_t path[32768]{};
            DWORD bytes = sizeof(path);
            if (RegGetValueW(HKEY_CURRENT_USER,library,key.c_str(),RRF_RT_REG_SZ,nullptr,path,&bytes) != ERROR_SUCCESS) return {};
            return Music::Fingerprint(path)==key ? path : L"";
        }
    }

    Music::Music()
    {
        for (const auto& track : playlist) queue_.push_back(Builtin(track));
        // Start on the first shuffled song. Restore and imported lists keep their own order.
        std::shuffle(queue_.begin(), queue_.end(), std::mt19937{std::random_device{}()});
    }

    void Music::Restore()
    {
        queue_.clear();
        for (const auto& track : playlist) queue_.push_back(Builtin(track));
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

    bool Music::AddLocal(const std::wstring& path,const std::wstring& expected)
    {
        std::error_code ec;
        if (std::filesystem::file_size(path,ec)>256ull*1024*1024 || ec) return false;
        auto key=Fingerprint(path);
        if (key.empty() || (!expected.empty() && key!=expected)) return false;
        Entry entry{std::filesystem::path(path).stem().wstring(),key,path};
        // Release the probe before relinking can start playback of this track.
        try {
            const auto audio=std::async(std::launch::async,Decode,entry).get();
            if (audio.samples.empty()) return false;
            entry.duration=float(audio.Frames())/audio.format.nSamplesPerSec;
        } catch (const std::exception&) { return false; }
        RegSetKeyValueW(HKEY_CURRENT_USER,library,key.c_str(),REG_SZ,path.c_str(),DWORD((path.size()+1)*sizeof(wchar_t)));
        bool found=false;
        for (int i=0;i<Count();++i) if (At(i).key==key) {
            queue_[i]=entry;
            if (track_==i && current_.samples.empty()) ChangeTrack(i);
            found=true;
        }
        if(found) return true;
        if(Count()>=1000) return false;
        queue_.push_back(std::move(entry));
        return true;
    }

    bool Music::SameRecording(const Entry& item, const wchar_t* digest, const wchar_t* title, float duration)
    {
        // The bundled tracks retain their stable playlist IDs. Local files
        // always use content hashes, even when titles or lengths coincide.
        return item.resource ? item.duration == duration && !_wcsicmp(item.title.c_str(), title) : item.key == digest;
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
            else if (!slot->resource) *slot = std::move(track);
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

    bool Music::LoadList(const std::wstring& path)
    {
        std::ifstream in(std::filesystem::path(path),std::ios::binary|std::ios::ate);
        if (!in || in.tellg()>1024*1024) return false;
        in.seekg(0);
        std::vector<Entry> list;
        std::string line;
        if (!std::getline(in,line) || (line!="PUvniverse playlist 1" && line!="PUvniverse playlist 1\r")) return false;
        while (std::getline(in,line)) {
            if (!line.empty() && line.back()=='\r') line.pop_back();
            size_t a=line.find('\t'), b=line.find('\t',a+1);
            if (a==std::string::npos || b==std::string::npos || b<=a+1 || b-a>10 || b+1>=line.size() ||
                line.size()>1200 || line.find_first_not_of("0123456789",a+1)!=b || list.size()>=1000) return false;
            std::wstring key(line.begin(),line.begin()+a);
            const auto song = std::find_if(std::begin(playlist), std::end(playlist),
                [&](const Track& track) { return key == track.key; });
            if (song != std::end(playlist)) {
                list.push_back(Builtin(*song));
            } else {
                for (const auto& old : retired) if (key == old.key) key = old.digest;
                if (key.size()!=64 || key.find_first_not_of(L"0123456789abcdef")!=std::wstring::npos) return false;
                wchar_t title[260]{};
                if (!MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,line.c_str()+b+1,-1,title,260) ||
                    wcspbrk(title,L"/\\:\r\n\t") || !*title) return false;
                list.push_back({title,key,KnownPath(key),0,float(std::atoi(line.c_str()+a+1))/1000});
            }
        }
        if (list.empty() || !in.eof()) return false;
        queue_=std::move(list);
        ChangeTrack(0);
        return true;
    }

    Music::~Music() { Shutdown(); }

    Music::Audio Music::Decode(Entry entry)
    {
        if (!MemoryAvailable()) return {};
        if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return {};
        Audio result;
        if (SUCCEEDED(MFStartup(MF_VERSION)))
        {
            try { result = ReadAudio(entry); }
            catch (const std::bad_alloc&) {}
            MFShutdown();
        }
        CoUninitialize();
        return result;
    }

    Music::Audio Music::ReadAudio(const Entry& entry)
    {
        ComPtr<IMFSourceReader> reader;
        if (!entry.resource)
        {
            if (entry.path.empty() || FAILED(MFCreateSourceReaderFromURL(entry.path.c_str(),nullptr,&reader))) return {};
        }
        else
        {
        int resource = entry.resource;
        const HMODULE module = GetModuleHandleW(nullptr);
        const HRSRC id = FindResourceW(module, MAKEINTRESOURCEW(resource), RT_RCDATA);
        if (!id) return {};
        const auto* data = static_cast<const BYTE*>(LockResource(LoadResource(module, id)));
        if (!data) return {};
        ComPtr<IStream> memory;
        memory.Attach(SHCreateMemStream(data, SizeofResource(module, id)));
        ComPtr<IMFByteStream> bytes;
        if (!memory || FAILED(MFCreateMFByteStreamOnStream(memory.Get(), &bytes))) return {};

        ComPtr<IMFAttributes> attributes;
        if (FAILED(bytes.As(&attributes)) ||
            FAILED(attributes->SetString(MF_BYTESTREAM_CONTENT_TYPE, L"audio/mpeg")) ||
            FAILED(attributes->SetString(MF_BYTESTREAM_ORIGIN_NAME, L"Track.mp3"))) return {};

        if (FAILED(MFCreateSourceReaderFromByteStream(bytes.Get(), nullptr, &reader))) return {};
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

        for (;;)
        {
            DWORD flags = 0;
            ComPtr<IMFSample> sample;
            if (FAILED(reader->ReadSample(MF_SOURCE_READER_FIRST_AUDIO_STREAM, 0, nullptr, &flags, nullptr, &sample)) ||
                (flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED))) return {};
            if (sample)
            {
                ComPtr<IMFMediaBuffer> buffer;
                DWORD length = 0;
                if (FAILED(sample->ConvertToContiguousBuffer(&buffer)) ||
                    FAILED(buffer->GetCurrentLength(&length)) ||
                    length % audio.format.nBlockAlign) return {};
                const size_t start = audio.samples.size();
                constexpr size_t maxSamples = XAUDIO2_MAX_BUFFER_BYTES / sizeof(short);
                const size_t needed = start + length / sizeof(short);
                if (needed > maxSamples) return {};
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
        return audio;
    }

    const wchar_t* Music::Title() const { return queue_[track_].title.c_str(); }

    const wchar_t* Music::Status() const
    {
        if (error_) return error_;
        if (loading_.valid()) return L"Loading track…";
        return nullptr;
    }

    float Music::Duration() const
    {
        const auto& audio = current_;
        return audio.format.nSamplesPerSec ? float(audio.Frames()) / audio.format.nSamplesPerSec : clipDuration_;
    }

    void Music::Prepare()
    {
        if (loading_.valid() || !current_.samples.empty()) return;
        try { pendingKey_=At(track_).key; loading_ = std::async(std::launch::async, Decode, At(track_)); }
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
    }

    void Music::Shutdown()
    {
        DestroyVoice();
        if (output_) output_->DestroyVoice();
        output_ = nullptr;
        engine_.Reset();
        playing_ = false;
    }

    void Music::StartVoice()
    {
        const auto& audio = current_;
        if (!playing_ || voice_ || audio.samples.empty()) return;
        const size_t length = audio.Frames();
        firstFrame_ = std::min(static_cast<size_t>(position_ * audio.format.nSamplesPerSec), length);
        if (firstFrame_ == length) return;

        if (!engine_ && FAILED(XAudio2Create(&engine_))) engine_.Reset();
        if (engine_ && !output_ && FAILED(engine_->CreateMasteringVoice(&output_))) output_ = nullptr;
        HRESULT result = output_ ? engine_->CreateSourceVoice(&voice_, &audio.format) : E_FAIL;
        if (SUCCEEDED(result))
        {
            XAUDIO2_BUFFER buffer{};
            buffer.Flags = XAUDIO2_END_OF_STREAM;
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
        error_ = nullptr;
        if (position_ >= Duration()) position_ = 0.0f;
        playing_ = true;
        Prepare();
        StartVoice();
    }

    void Music::ChangeTrack(int index)
    {
        DestroyVoice();
        current_ = {};
        track_ = index;
        position_ = 0.0f;
        error_ = nullptr;
        Prepare();
        StartVoice();
    }

    void Music::Select(int direction)
    {
        const int count = Count();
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
        if (loading_.valid() && loading_.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
        {
            auto audio = loading_.get();
            if (pendingKey_ != At(track_).key) Prepare();
            else if (audio.samples.empty())
            {
                playing_ = false;
                error_ = MemoryAvailable() ? L"Check the track or choose another" : L"Free memory to load music";
            }
            else {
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
            ended = state.BuffersQueued == 0;
            position_ = ended ? Duration() : std::min(Duration(), float(firstFrame_ + state.SamplesPlayed) /
                current_.format.nSamplesPerSec);
        }
        else ended = playing_ && Duration() > 0.0f && position_ >= Duration();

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
