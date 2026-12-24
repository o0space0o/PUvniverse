#include "Interface.h"

#include <cmath>

namespace star
{
    Interface::MenuGlyph Interface::ButtonGlyph(int id) const
    {
        using Glyph = MenuGlyph;
        if (id >= 400 && id <= 404)
            return listStart_ + id - 400 == music_.Index() && music_.Playing() ? Glyph::play : Glyph::note;
        if (id >= 430 && id <= 434) return Glyph::folder;
        if (id >= 440 && id <= 444) return Glyph::plus;
        if (id >= packPrimary && id < packPrimary + MusicPacks::Count)
            return musicPacks_.Ready(id - packPrimary) ? Glyph::plus : Glyph::download;
        if ((id >= restorePack && id < restorePack + MusicPacks::Count) || (id >= 301 && id <= 309))
            return Glyph::reset;
        switch (id) {
        case 325: case 420: case 422: return Glyph::edit;
        case 330: case 351: case 412: return Glyph::save;
        case 331: case 354: case 413: return Glyph::importFile;
        case 332: case 353: case 414: case 460: return Glyph::exportFile;
        case 335: case backToPlaylist: case kAsteroidReturn: return Glyph::back;
        case 350: case 454: case kAsteroidImpact: return Glyph::star;
        case 352: case 423: return Glyph::folder;
        case 406: return Glyph::up;
        case 407: return Glyph::down;
        case 408: case 459: return Glyph::remove;
        case 410: return Glyph::plus;
        case 411: return Glyph::shuffle;
        case 415: case kGameReset: return Glyph::reset;
        case 417: return music_.Playing() ? Glyph::pause : Glyph::play;
        case 421: return Glyph::duplicate;
        case 451: return Glyph::note;
        case 453: return Glyph::wave;
        case 458: return Glyph::camera;
        case 461: return Glyph::target;
        case openMusicPacks: return Glyph::archive;
        case kGameSelect: return Glyph::layers;
        case kAsteroidRotate: return asteroid_.rotating ? Glyph::pause : Glyph::reset;
        default: return Glyph::none;
        }
    }

    void Interface::DrawMenuGlyph(ID2D1RenderTarget* rt, MenuGlyph glyph, float cx, float cy, float hot, int id)
    {
        // Keep the glyph fixed. Only its sampled light runs along the strokes.
        const float time = particleMotion_ ? particleTime_ * 4.0f : 0.f;
        const float seed = float(id % 19) * .49f;
        auto* shadow = ColorBrush(rt, 0x07121F, .85f);
        auto* ink = ColorBrush(rt, hot > .3f ? 0xBFF7FF : 0xB9DCF8, .9f);
        if (!shadow || !ink) return;
        auto point = [&](float x, float y) {
            const float light = .5f + .5f * std::cos(time - x * .49f - y * .21f + seed);
            const auto center = D2D1::Point2F(cx + x, cy + y);
            const float radius = .75f + .20f * hot * light;
            ink->SetOpacity(.79f + .20f * light);
            rt->FillEllipse(D2D1::Ellipse(center, radius + .37f, radius + .37f), shadow);
            rt->FillEllipse(D2D1::Ellipse(center, radius, radius), ink);
        };
        auto line = [&](float x, float y, float toX, float toY) {
            const int count = std::max(1, int(std::ceil(std::hypot(toX - x, toY - y) / 1.26f)));
            for (int i = 0; i <= count; ++i) {
                const float f = float(i) / float(count);
                point(x + (toX-x)*f, y + (toY-y)*f);
            }
        };
        auto box = [&](float l, float t, float r, float b) {
            line(l,t,r,t); line(r,t,r,b); line(r,b,l,b); line(l,b,l,t);
        };
        auto up = [&](float sign) {
            line(0,5*sign,0,-5*sign); line(-4,-sign,0,-5*sign); line(4,-sign,0,-5*sign);
        };
        auto loop = [&](float radius, float sweep) {
            for (float a = 0; a <= sweep; a += .25f) point(radius * std::cos(a), radius * std::sin(a));
        };
        using Glyph = MenuGlyph;
        switch (glyph) {
        case Glyph::none: break;
        case Glyph::play: line(-4,-5,5,0); line(5,0,-4,5); line(-4,5,-4,-5); break;
        case Glyph::pause: line(-2.5f,-5,-2.5f,5); line(2.5f,-5,2.5f,5); break;
        case Glyph::note:
            line(1,3,1,-5); line(1,-5,5,-3);
            point(-1,4); point(-2,3); point(-1,2); point(0,2);
            break;
        case Glyph::pulse: case Glyph::wave:
            line(-6,0,-3,0); line(-3,0,-1,-5); line(-1,-5,1,5); line(1,5,3,0); line(3,0,6,0);
            break;
        case Glyph::plus: line(0,-5,0,5); line(-5,0,5,0); break;
        case Glyph::up: up(1); break;
        case Glyph::down: up(-1); break;
        case Glyph::remove: line(-4,-4,4,4); line(-4,4,4,-4); break;
        case Glyph::shuffle:
            line(-5,-4,-3,-4); line(-3,-4,3,4); line(3,4,6,4); line(4,2,6,4);
            line(-5,4,-3,4); line(-3,4,-1,1); line(1,-1,3,-4); line(3,-4,6,-4); line(4,-2,6,-4);
            break;
        case Glyph::save:
            box(-5,-5,5,5); line(-2,-5,-2,-1); line(-2,-1,2,-1); line(2,-1,2,-5); line(-2,3,2,3);
            break;
        case Glyph::importFile: case Glyph::download: case Glyph::exportFile:
            up(glyph == Glyph::exportFile ? 1.f : -1.f); line(-5,5,-5,6); line(-5,6,5,6); line(5,6,5,5);
            break;
        case Glyph::reset:
            loop(5.f,5.25f); line(2,-4,5,-4); line(5,-4,5,-1);
            break;
        case Glyph::edit: line(-4,4,4,-4); line(-4,4,0,3); line(3,-5,5,-3); break;
        case Glyph::duplicate:
            box(-5,-2,2,5); line(-2,-5,5,-5); line(5,-5,5,2); break;
        case Glyph::folder:
            line(-5,-1,-5,-4); line(-5,-4,-1,-4); line(-1,-4,1,-2); line(1,-2,5,-2);
            line(5,-2,5,4); line(5,4,-5,4); line(-5,4,-5,-1); break;
        case Glyph::archive:
            box(-5,-5,5,5); line(-5,-2,5,-2); line(-1,1,1,1); break;
        case Glyph::back: line(-5,0,5,0); line(-5,0,-1,-4); line(-5,0,-1,4); break;
        case Glyph::camera:
            box(-5,-4,5,4); line(-2,0,2,0); line(0,-2,0,2); break;
        case Glyph::star:
            line(-5,0,5,0); line(0,-5,0,5); point(-3,-3); point(3,3); point(-3,3); point(3,-3); break;
        case Glyph::target:
            loop(4.5f,6.2f); point(0,0); break;
        case Glyph::layers:
            line(-5,0,0,-4); line(0,-4,5,0); line(5,0,0,4); line(0,4,-5,0); break;
        }
        ink->SetOpacity(1.f);
    }

    void Interface::DrawButtonParticles(ID2D1RenderTarget* rt, D2D1_RECT_F rect, int id, float hot, float opacity)
    {
        const float width = rect.right - rect.left;
        if (width < 10.f) return;
        const float time = particleMotion_ ? particleTime_ : 0.f;
        const bool compact = rect.bottom - rect.top < 12.f;
        const float reach = std::min(width * .32f, 27.f);
        const float light = (.29f + .48f * hot) * (.8f + .2f * opacity);
        auto* spark = ColorBrush(rt, 0x80D6FB, light);
        if (!spark) return;
        const int count = compact ? std::max(2, int(width / 5.f)) : width < 50.f ? 7 : 12;
        for (int i = 0; i < count; ++i) {
            const float f = compact ? float(i) / float(count - 1) : float(i % 6) / 5.f;
            const float wave = .5f + .5f * std::cos(5.2f * time + float(id % 13) * .37f - f * 5.f);
            const bool right = i >= 6;
            const float x = compact ? rect.left + 2.f + (width - 4.f) * f :
                right ? rect.right - 7.f - reach * f : rect.left + 7.f + reach * f;
            const float y = compact ? (rect.top + rect.bottom) * .5f :
                right ? rect.top + 2.4f + .7f * f : rect.bottom - 2.4f - .7f * f;
            const float size = .46f + .34f * hot * wave;
            spark->SetOpacity(light * (.32f + .68f * wave));
            rt->FillEllipse(D2D1::Ellipse(D2D1::Point2F(x,y),size,size),spark);
        }
        spark->SetOpacity(1.f);
    }
}
