#include "Music.h"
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

namespace star
{
    using Microsoft::WRL::ComPtr;

    namespace
    {
        struct Track
        {
            int resource;
            const wchar_t* title;
        };
        constexpr Track playlist[] = {
#define PUV_TRACK(resource, title, file) { resource, L ## title },
#include "../Shared/Music tracks.inc"
#undef PUV_TRACK
        };
        constexpr float tau = 2.0f * std::numbers::pi_v<float>;
        constexpr std::array<float, 4> cuts{ 45.0f, 260.0f, 2400.0f, 12000.0f };
    }

    Music::~Music() { Shutdown(); }

    Music::Audio Music::Decode(int resource)
    {
        if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return {};
        Audio result;
        if (SUCCEEDED(MFStartup(MF_VERSION)))
        {
            try { result = ReadAudio(resource); }
            catch (const std::bad_alloc&) {}
            MFShutdown();
        }
        CoUninitialize();
        return result;
    }

    Music::Audio Music::ReadAudio(int resource)
    {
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

        ComPtr<IMFSourceReader> reader;
        ComPtr<IMFMediaType> type;
        if (FAILED(MFCreateSourceReaderFromByteStream(bytes.Get(), nullptr, &reader)) ||
            FAILED(MFCreateMediaType(&type)) ||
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
                if (start + length / sizeof(short) > XAUDIO2_MAX_BUFFER_BYTES / sizeof(short)) return {};
                audio.samples.resize(start + length / sizeof(short));
                BYTE* contents = nullptr;
                if (FAILED(buffer->Lock(&contents, nullptr, nullptr))) return {};
                if (length) std::memcpy(audio.samples.data() + start, contents, length);
                buffer->Unlock();
            }
            if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
        }
        return audio;
    }

    const wchar_t* Music::Title() const { return playlist[track_].title; }

    const wchar_t* Music::Status() const
    {
        if (error_) return error_;
        if (loading_[track_].valid()) return L"Loading track…";
        return nullptr;
    }

    float Music::Duration() const
    {
        const auto& audio = tracks_[track_];
        return audio.format.nSamplesPerSec ? float(audio.Frames()) / audio.format.nSamplesPerSec : 0.0f;
    }

    void Music::Prepare()
    {
        if (loading_[track_].valid() || !tracks_[track_].samples.empty()) return;
        try { loading_[track_] = std::async(std::launch::async, Decode, playlist[track_].resource); }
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
        const auto& audio = tracks_[track_];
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
        track_ = index;
        position_ = 0.0f;
        error_ = nullptr;
        Prepare();
        StartVoice();
    }

    void Music::Select(int direction)
    {
        const int count = static_cast<int>(tracks_.size());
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
        for (size_t i = 0; i < loading_.size(); ++i)
        {
            auto& pending = loading_[i];
            if (!pending.valid() || pending.wait_for(std::chrono::seconds(0)) != std::future_status::ready) continue;
            tracks_[i] = pending.get();
            if (i != static_cast<size_t>(track_)) continue;
            if (tracks_[i].samples.empty())
            {
                playing_ = false;
                error_ = L"Could not load music";
            }
            else StartVoice();
        }

        bool ended = false;
        if (voice_)
        {
            XAUDIO2_VOICE_STATE state{};
            voice_->GetState(&state);
            ended = state.BuffersQueued == 0;
            position_ = ended ? Duration() : std::min(Duration(), float(firstFrame_ + state.SamplesPlayed) /
                tracks_[track_].format.nSamplesPerSec);
        }
        else ended = playing_ && Duration() > 0.0f && position_ >= Duration();

        if (ended && !scrubbing)
        {
            DestroyVoice();
            if (repeat_ == Repeat::one) Seek(0.0f);
            else if (track_ + 1 < static_cast<int>(tracks_.size()) || repeat_ == Repeat::all) Select(1);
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
            Measure(tracks_[track_]);
        }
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
