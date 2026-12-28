#pragma once

#include <xaudio2.h>
#include <wrl/client.h>

#include <array>
#include <atomic>
#include <memory>
#include <span>
#include <string>
#include <future>
#include <vector>

namespace star
{
    class Music
    {
    public:
        enum class Repeat { off, one, all };

        struct Entry {
            std::wstring title, key, path;
            bool remote{};
            float duration{};
            std::wstring release,archive,digest;
            unsigned offset{},size{},archiveBytes{};
            std::vector<std::wstring> chunks;
        };
        void Catalog(std::vector<Entry> songs,bool startup);
        int Count() const { return int(queue_.size()); }
        int Index() const { return track_; }
        const Entry& At(int i) const { return queue_.at(i); }
        void Pick(int index);
        void Edit(int command);
        void PlayNext(int index);
        enum class ImportKind { tracks, relink, playlist, saved };
        struct ImportResult {
            ImportKind kind{};
            std::wstring name;
            size_t requested{}, loaded{};
            bool canceled{};
        };
        bool StartImport(std::vector<std::wstring> paths, ImportKind kind, int pick = -1);
        bool Importing() const { return importing_.valid(); }
        void CancelImport() { importCanceled_ = true; }
        bool FinishImport(ImportResult& result);
        static bool SameRecording(const Entry& item, const wchar_t* digest, const wchar_t* title, float duration);
        bool AddVerifiedTracks(std::vector<Entry> tracks);
        static std::wstring Fingerprint(const std::wstring& path, const std::atomic<bool>* canceled = nullptr);
        bool SaveList(const std::wstring& path) const;
        void Restore();
        ~Music();
        void Play();
        void Update(float delta, bool visualize, bool scrubbing = false);
        void Shutdown();
        void TogglePlayback();
        void Select(int direction);
        void Seek(float seconds);
        void SetVolume(float volume);
        void ToggleMute();
        void CycleRepeat();

        const wchar_t* Title() const;
        const wchar_t* Status() const;
        float Position() const { return position_; }
        float Duration() const;
        float Volume() const { return volume_; }
        bool Muted() const { return muted_; }
        bool Playing() const { return playing_; }
        bool Buffering() const { return playing_ && !error_ && loading_.valid() && Status(); }
        Repeat RepeatMode() const { return repeat_; }
        const std::array<float, 3>& Bands() const { return bands_; }
        float Loudness() const { return loudness_; }
        float Brightness() const { return brightness_; }
        float StereoWidth() const { return stereoWidth_; }
        float PulseAge() const { return pulseAge_; }
        float PulseStrength() const { return pulseStrength_; }

        struct Audio
        {
            std::vector<short> samples;
            WAVEFORMATEX format{};
            size_t Frames() const { return samples.size() / format.nChannels; }
        };

        static Audio Decode(Entry entry);
        void AnalyzeAt(const Audio& audio, float position);
    private:
        friend class GuideCapture;
        float clipDuration_ = 0.0f;
        struct Stream {
            std::atomic<bool> ready=false,canceled=false;
            Audio opening;
        };
        static Audio Load(Entry entry,const std::shared_ptr<Stream>& stream);
        static Audio ReadAudio(const Entry& entry,const std::shared_ptr<Stream>& stream);
        static Audio DecodeBytes(const std::wstring& path,std::span<const BYTE> bytes,
            const std::atomic<bool>* canceled = nullptr, float* duration = nullptr);
        struct PreparedImport {
            std::vector<Entry> tracks;
            std::vector<size_t> local;
            int pick = -1;
            size_t loaded = 0;
        };
        static bool ReadList(const std::wstring& path, const std::vector<Entry>& catalog,
            const std::atomic<bool>& canceled, std::vector<Entry>& list);
        static PreparedImport ReadTracks(const std::vector<std::wstring>& paths, std::vector<Entry> queue,
            int pick, const std::atomic<bool>& canceled);
        void Smooth(float delta);
        void Prepare();
        void StartVoice();
        void DestroyVoice();
        void ChangeTrack(int index);
        void ApplyVolume();
        void Measure(const Audio& audio);
        void ResetSpectrum();

        std::vector<Entry> queue_,defaults_;
        ImportResult import_;
        std::atomic<bool> importCanceled_ = false;
        std::future<PreparedImport> importing_;
        std::shared_ptr<Stream> stream_;
        Audio lead_;
        bool partial_=false;
        std::wstring pendingKey_;
        std::future<Audio> loading_;
        Audio current_;
        Microsoft::WRL::ComPtr<IXAudio2> engine_;
        IXAudio2MasteringVoice* output_ = nullptr;
        IXAudio2SourceVoice* voice_ = nullptr;
        static constexpr size_t fftSize = 1024;
        std::array<float, fftSize / 2> previousSpectrum_{};
        std::array<float, 3> bands_{};
        std::array<float, 3> measured_{};
        float loudness_ = 0.0f;
        float brightness_ = 0.0f;
        float targetLoudness_ = 0.0f;
        float targetBrightness_ = 0.0f;
        float stereoWidth_ = 0.0f;
        float targetStereoWidth_ = 0.0f;
        float averageFlux_ = 0.0f;
        float pulseAge_ = 1.0f;
        float pulseStrength_ = 0.0f;
        bool hasSpectrum_ = false;
        float untilAnalysis_ = 0.0f;
        int track_ = 0;
        size_t firstFrame_ = 0;
        float position_ = 0.0f;
        float volume_ = 0.65f;
        bool muted_ = false;
        bool playing_ = false;
        const wchar_t* error_ = nullptr;
        Repeat repeat_ = Repeat::all;
    };
}
