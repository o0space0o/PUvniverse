#include "Interface.h"

#include <cmath>

namespace star
{
    Interface::MenuGlyph Interface::ButtonGlyph(int id) const
    {
        using Glyph = MenuGlyph;
        if (id >= 400 && id <= 404)
            return listStart_ + id - 400 == music_.Index() && music_.Playing() ? Glyph::equalizer : Glyph::note;
        if (id >= 430 && id <= 434) return Glyph::folder;
        if (id >= 440 && id <= 444) return Glyph::plus;
        if (id >= 301 && id <= 309)
            return Glyph::reset;
        switch (id) {
        case 325: case 420: case 422: return Glyph::edit;
        case 330: case 351: case 412: return Glyph::save;
        case 331: case 354: case 413: return Glyph::importFile;
        case 332: case 353: case 414: case 460: return Glyph::exportFile;
        case 335: case kAsteroidReturn: return Glyph::back;
        case 350: case 454: case kAsteroidImpact: return Glyph::star;
        case 352: case 423: return Glyph::folder;
        case 406: return Glyph::up;
        case 407: return Glyph::down;
        case 408: case 459: return Glyph::remove;
        case 410: return Glyph::plus;
        case 411: return Glyph::shuffle;
        case 415: case kGameReset: return Glyph::reset;
        case 417: return Glyph::target;
        case 421: return Glyph::duplicate;
        case 451: return Glyph::note;
        case 453: return Glyph::wave;
        case showMenus: return Glyph::layers;
        case runGuide: return Glyph::play;
        case previewVideos: return Glyph::play;
        case generatePreviews: return Glyph::star;
        case previewImages: case 458: return Glyph::camera;
        case 461: return Glyph::target;
        case kGameSelect: return Glyph::layers;
        case kAsteroidRotate: return asteroid_.rotating ? Glyph::pause : Glyph::reset;
        default: return Glyph::none;
        }
    }

    void Interface::DrawMenuGlyph(ID2D1RenderTarget* rt, MenuGlyph glyph, float cx, float cy, float hot, int id, uint32_t accent)
    {
        // Keep the glyph fixed. Only its sampled light runs along the strokes.
        const float time = particleMotion_ ? particleTime_ * 4.0f : 0.f;
        const float seed = float(id % 19) * .49f;
        auto* shadow = ColorBrush(rt, 0x07121F, .85f);
        auto* ink = ColorBrush(rt, accent ? accent : hot > .3f ? 0xBFF7FF : 0xB9DCF8, .9f);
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
        case Glyph::download: {
            const float bottom = 1.f + 1.35f * std::sin(time + seed);
            line(0,bottom-8,0,bottom); line(-4,bottom-4,0,bottom); line(4,bottom-4,0,bottom);
            line(-6,3,-6,6); line(-6,6,6,6); line(6,6,6,3);
            break;
        }
        case Glyph::queued: line(-5,0,-1,4); line(-1,4,6,-4); break;
        case Glyph::confirm: loop(6,6.3f); line(0,-3,0,0); point(0,3); break;
        case Glyph::forward: line(-2,-4,2,0); line(2,0,-2,4); break;
        case Glyph::equalizer:
            for (int i=0; i<5; ++i) {
                const float energy = particleMotion_ ? music_.Bands()[i % 3] : 0.f;
                const float level = 1.2f + 1.3f * (1.f + std::sin(time * 1.8f + i * 1.7f)) +
                    2.4f * std::min(1.f, energy);
                const float x = 2.7f * (i-2);
                line(x,-level,x,level);
            }
            break;
        case Glyph::importFile: case Glyph::exportFile:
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

    void Interface::DrawAlbumRecord(ID2D1RenderTarget* rt, float cx, float cy, int album, uint32_t accent, float hot)
    {
        const float t = (particleMotion_ ? particleTime_ : 0.f) + album * 1.63f;
        const float tilt = -.47f + .11f * std::sin(t * .7f);
        const float ct = std::cos(tilt), st = std::sin(tilt);
        auto* gold = ColorBrush(rt, 0xFFCE80);
        auto* color = ColorBrush(rt, accent);
        auto* white = ColorBrush(rt, 0xFFF9E5);
        auto* base = ColorBrush(rt, 0x071025);
        if (!gold || !color || !white || !base) return;
        auto dot = [&](ID2D1SolidColorBrush* ink, float x, float y, float size, float opacity) {
            ink->SetOpacity(opacity);
            rt->FillEllipse(D2D1::Ellipse({cx+x,cy+y},size,size),ink);
        };
        // Orbit the record in two passes so the rear arc disappears behind the grooves.
        auto orbit = [&](float offset) {
            for (int i=0; i<=48; ++i) {
                const float a = offset + i * .06545f;
                const float u = 19.5f * std::cos(a), v = 5.f * std::sin(a);
                const float sparkle = std::max(0.f, 1.f - 18.f * (1.f - std::cos(a - t * 1.55f)));
                dot(sparkle > .6f ? white : color, ct*u-st*v, st*u+ct*v,
                    .53f + .57f*sparkle, .63f+.21f*hot+.15f*sparkle);
            }
        };
        orbit(3.141593f);
        dot(base,0,0,15,1);
        for (int i=0; i<72; ++i) {
            const float angle = i * .08726646f;
            const float u = std::cos(angle), v = std::sin(angle);
            const float shine = .5f + .5f * std::cos(2.f*angle - t*1.7f);
            dot(gold,15*u,15*v,.7f,.5f+.5f*shine);
            for (int ring=0; ring<3; ++ring) {
                const float r = 7.f + 2.7f * ring;
                dot(ring == 1 ? gold : color,r*u,r*v,.52f,.14f+.53f*shine*shine);
            }
        }
        dot(color,0,0,5.4f,.42f);
        dot(color,0,0,3.8f,.95f);
        dot(base,0,0,1.8f,1);
        dot(white,0,0,.8f,.95f);
        orbit(0);
        const float a = t*.85f;
        dot(white,15*std::cos(a),15*std::sin(a),1.1f,1);
        gold->SetOpacity(1); color->SetOpacity(1); white->SetOpacity(1);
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
