#include "Interface.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace star
{
    namespace
    {
        constexpr uint32_t ink = 0xF2F6FF;
        constexpr uint32_t soft = 0xA4B3CE;
        constexpr uint32_t cyan = 0x7FE4FF;
    }

    // Advances the procedural electron clock once per rendered frame. Form
    // parameters use slow envelopes (attack about 0.35 s, release about 0.65 s)
    // so transients swell the cloud instead of snapping it, and the beat decays
    // continuously across onsets. Mirrors Web/Public/Music.js orbitFrame.
    void ElectronMotion::Advance(float delta,const Music& music_,bool particleMotion_,const Settings& s)
    {
        const auto& bands = music_.Bands();
        const auto glide = [&](size_t slot, float target, float attack, float release)
        {
            float& state = electronSoft_[slot];
            if (!particleMotion_)
            {
                state = 0.0f;
                return 0.0f;
            }
            state += (target - state) * (1.0f - std::exp(-delta / (target > state ? attack : release)));
            return state;
        };
        const float sBass = glide(0, particleMotion_ ? bands[0]*s.bassGain*s.sensitivity : 0.0f, 0.35f, 0.65f);
        const float sMids = glide(1, particleMotion_ ? bands[1]*s.sensitivity : 0.0f, 0.35f, 0.65f);
        const float sTreble = glide(2, particleMotion_ ? bands[2]*s.trebleGain*s.sensitivity : 0.0f, 0.30f, 0.60f);
        const float sLevel = glide(3, particleMotion_ ? music_.Loudness()*s.sensitivity : 0.0f, 0.35f, 0.65f);
        const float sBright = glide(4, particleMotion_ ? music_.Brightness() : 0.0f, 0.45f, 0.80f);
        const float sWidth = glide(5, particleMotion_ ? music_.StereoWidth()*s.widthGain : 0.0f, 0.50f, 0.80f);
        const float age = std::min(1.0f, music_.PulseAge() / 0.56f);
        const float onset = particleMotion_ ? music_.PulseStrength()*s.beatGain : 0.0f;
        const float rise = std::clamp(age / 0.22f, 0.0f, 1.0f);
        const float fall = std::clamp((age - 0.24f) / 0.76f, 0.0f, 1.0f);
        const float envelope = onset * (rise * rise * (3.0f - 2.0f * rise)) * (1.0f - fall * fall * (3.0f - 2.0f * fall));
        electronBeat_ = particleMotion_ ? std::max(electronBeat_ * std::exp(-delta / 0.32f), envelope) : 0.0f;
        const float spread = sWidth * std::sqrt(sLevel);
        const float drive = std::sqrt(sLevel * (0.46f * sBass + 0.33f * sMids + 0.21f * sTreble));
        const float swell = std::sqrt(sBass * sLevel);

        // Unbounded counters keep the cloud drifting forever without a wrap
        // point; double accumulation stays exact over long sessions.
        if (particleMotion_)
        {
            musicTime_ += delta;
            electronFlow_ += delta * s.flow * (0.42f + 3.65f * drive + 2.20f * electronBeat_);
            electronTurn_ += delta * s.tumble * (0.075f + 0.30f * swell + 0.37f * electronBeat_);
        }
        electronFrame_ = { static_cast<float>(electronFlow_), electronBeat_, drive, swell, sBass, sMids, sTreble, sBright,
            spread, static_cast<float>(musicTime_), static_cast<float>(electronTurn_), envelope, s.glow,s.hue,0,0 };
    }

    float Interface::MusicOrbitSize(float height)
    {
        return std::clamp(height * 0.24f, 166.0f, 220.0f);
    }

    D2D1_RECT_F Interface::DrawMusic(ID2D1RenderTarget* rt, float deltaTime)
    {
        const float size = MusicOrbitSize(viewHeight_);
        const float center = viewWidth_ * 0.5f;
        const float left = center - kLeftWidth * 0.5f;
        const float top = viewHeight_ - GutterY() - size - 59.0f;
        const float y = top + size + 14.0f;
        const float row = center - 112.5f;


        const auto stroke = [&](float x0, float y0, float x1, float y1, uint32_t color, float weight = 1.35f)
        {
            const auto from = D2D1::Point2F(x0, y0), to = D2D1::Point2F(x1, y1);
            if (auto* shadow = ColorBrush(rt, 0x030916, 0.86f))
                rt->DrawLine(from, to, shadow, weight + 1.8f, roundStroke_.Get());
            if (auto* brush = ColorBrush(rt, color))
                rt->DrawLine(from, to, brush, weight, roundStroke_.Get());
        };

        const auto button = [&](int id, float offset, float buttonWidth)
        {
            const auto rect = D2D1::RectF(row + offset, y - 14.0f, row + offset + buttonWidth, y + 14.0f);
            AddWidget(id, WidgetType::button, rect);
            chromeRects_.push_back(rect);
            const float bx = (rect.left + rect.right) * 0.5f;
            if (HoverAmount(id) > 0.0f)
            {
                if (auto* brush = ColorBrush(rt, cyan))
                    for (int i = -1; i <= 1; ++i)
                        rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(bx + i * 3.0f, y + 9.0f), 0.85f, 0.85f), brush);
            }
            return bx;
        };

        const float previous = button(kIdMusicPrevious, 0.0f, 29.0f);
        const float play = button(kIdMusicPlay, 29.0f, 29.0f);
        const float next = button(kIdMusicNext, 58.0f, 29.0f);
        stroke(previous - 4.0f, y - 4.0f, previous - 4.0f, y + 4.0f, soft);
        stroke(previous + 3.0f, y - 4.0f, previous - 2.0f, y, soft);
        stroke(previous - 2.0f, y, previous + 3.0f, y + 4.0f, soft);
        stroke(next + 4.0f, y - 4.0f, next + 4.0f, y + 4.0f, soft);
        stroke(next - 3.0f, y - 4.0f, next + 2.0f, y, soft);
        stroke(next + 2.0f, y, next - 3.0f, y + 4.0f, soft);
        if (music_.Playing())
        {
            stroke(play - 2.0f, y - 4.0f, play - 2.0f, y + 4.0f, cyan, 1.6f);
            stroke(play + 2.0f, y - 4.0f, play + 2.0f, y + 4.0f, cyan, 1.6f);
        }
        else
        {
            stroke(play - 3.0f, y - 4.0f, play + 4.0f, y, cyan);
            stroke(play + 4.0f, y, play - 3.0f, y + 4.0f, cyan);
            stroke(play - 3.0f, y + 4.0f, play - 3.0f, y - 4.0f, cyan);
        }

        const float repeat = button(kIdMusicRepeat, 87.0f, 56.0f);
        const auto mode = music_.RepeatMode();
        const uint32_t repeatInk = mode == Music::Repeat::off ? soft : cyan;
        const float rx = repeat - 15.0f;
        stroke(rx - 4.0f, y - 3.0f, rx + 4.0f, y - 3.0f, repeatInk);
        stroke(rx + 2.0f, y - 5.0f, rx + 4.0f, y - 3.0f, repeatInk);
        stroke(rx + 4.0f, y - 3.0f, rx + 2.0f, y - 1.0f, repeatInk);
        stroke(rx + 4.0f, y + 3.0f, rx - 4.0f, y + 3.0f, repeatInk);
        stroke(rx - 2.0f, y + 5.0f, rx - 4.0f, y + 3.0f, repeatInk);
        stroke(rx - 4.0f, y + 3.0f, rx - 2.0f, y + 1.0f, repeatInk);
        const wchar_t* modeLabel = mode == Music::Repeat::one ? L"One" : mode == Music::Repeat::all ? L"All" : L"Off";
        DrawText(rt, modeLabel, segmentFormat_.Get(), D2D1::RectF(repeat - 5.0f, y - 10.0f, repeat + 24.0f, y + 10.0f), repeatInk);

        const float volume = button(kIdMusicMute, 143.0f, 28.0f);
        const uint32_t volumeInk = music_.Muted() ? 0xFFAA9B : soft;
        stroke(volume - 5.0f, y - 2.0f, volume - 2.0f, y - 2.0f, volumeInk);
        stroke(volume - 5.0f, y - 2.0f, volume - 5.0f, y + 2.0f, volumeInk);
        stroke(volume - 5.0f, y + 2.0f, volume - 2.0f, y + 2.0f, volumeInk);
        stroke(volume - 2.0f, y + 2.0f, volume + 1.0f, y + 5.0f, volumeInk);
        stroke(volume - 2.0f, y - 2.0f, volume + 1.0f, y - 5.0f, volumeInk);
        stroke(volume + 1.0f, y - 5.0f, volume + 1.0f, y + 5.0f, volumeInk);
        stroke(volume + 4.0f, y - 2.0f, volume + 6.0f, music_.Muted() ? y + 2.0f : y, volumeInk);
        if (!music_.Muted()) stroke(volume + 6.0f, y, volume + 4.0f, y + 2.0f, volumeInk);

        const auto slider = [&](int id, float start, float end, float cy, float value, bool active)
        {
            const auto hit = D2D1::RectF(start - 9.0f, cy - 7.0f, end + 9.0f, cy + 7.0f);
            if (active) AddWidget(id, WidgetType::slider, hit);
            chromeRects_.push_back(hit);
            const float thumb = start + (end - start) * std::clamp(value, 0.0f, 1.0f);
            stroke(start, cy, end, cy, 0x526B8B, 1.6f);
            if (!active) return;
            stroke(start, cy, thumb, cy, cyan, 1.8f);
            if (auto* brush = ColorBrush(rt, 0x142643))
                rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumb, cy), 3.3f + HoverAmount(id), 3.3f + HoverAmount(id)), brush);
            if (auto* brush = ColorBrush(rt, ink))
                rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thumb, cy), 2.4f, 2.4f), brush);
        };

        slider(kIdMusicVolume, row + 180.0f, row + 216.0f, y, music_.Volume(), true);
        const float duration = music_.Duration();
        const float position = capturedId_ == kIdMusicSeek ? duration * musicScrub_ : music_.Position();
        slider(kIdMusicSeek, left + 18.0f, left + kLeftWidth - 18.0f, y + 21.5f,
            duration > 0.0f ? position / duration : 0.0f, duration > 0.0f);

        wchar_t times[32]{};
        const wchar_t* status = music_.Status();
        if (!status && duration > 0.0f && HoverAmount(kIdMusicSeek) > 0.0f)
        {
            const int ticks = static_cast<int>(position * 10.0f);
            const int total = static_cast<int>(duration);
            swprintf_s(times, L"%d:%02d.%d / %d:%02d", ticks / 600, ticks / 10 % 60, ticks % 10, total / 60, total % 60);
            status = times;
        }
        if (!status && HoverAmount(kIdMusicPlay) > 0.25f) status = music_.Title();
        if (!status && HoverAmount(kIdMusicVolume) > 0.25f)
        {
            swprintf_s(times, L"%.0f%%", music_.Volume() * 100.0f);
            status = times;
        }
        if (status)
        {
            const auto textRect = D2D1::RectF(left, y - 29.0f, left + kLeftWidth, y - 12.0f);
            DrawText(rt, status, tooltipFormat_.Get(), D2D1::RectF(textRect.left, textRect.top + 1.0f,
                textRect.right, textRect.bottom + 1.0f), 0x030916);
            DrawText(rt, status, tooltipFormat_.Get(), textRect, ink);
        }
        return D2D1::RectF(center - size * 0.5f, top, center + size * 0.5f, top + size);
    }
}
