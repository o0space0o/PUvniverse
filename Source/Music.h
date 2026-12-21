#pragma once

#include <xaudio2.h>
#include <wrl/client.h>

#include <array>
#include <future>
#include <vector>

namespace star
{
    class Music
    {
    public:
        enum class Repeat { off, one, all };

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
        Repeat RepeatMode() const { return repeat_; }
        const std::array<float, 3>& Bands() const { return bands_; }
        float Loudness() const { return loudness_; }
        float Brightness() const { return brightness_; }
        float StereoWidth() const { return stereoWidth_; }
        float PulseAge() const { return pulseAge_; }
        float PulseStrength() const { return pulseStrength_; }

    private:
        struct Audio
        {
            std::vector<short> samples;
            WAVEFORMATEX format{};
            size_t Frames() const { return samples.size() / format.nChannels; }
        };

        static Audio Decode(int resource);
        static Audio ReadAudio(int resource);
        void Prepare();
        void StartVoice();
        void DestroyVoice();
        void ChangeTrack(int index);
        void ApplyVolume();
        void Measure(const Audio& audio);
        void ResetSpectrum();

        static constexpr size_t trackCount =
#define PUV_TRACK(resource, title, file) 1 +
#include "../Shared/Music tracks.inc"
#undef PUV_TRACK
            0;
        std::array<Audio, trackCount> tracks_;
        std::array<std::future<Audio>, trackCount> loading_;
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
