#include "Interface.h"
#include <algorithm>
#include <cmath>
#include <numbers>

namespace star
{
    namespace
    {
        constexpr unsigned cyan=0x7FE4FF, ink=0xF2F6FF, soft=0xA4B3CE;
        constexpr float tau=2*std::numbers::pi_v<float>;
        constexpr int tile=384;
        float Ease(float t) { t=std::clamp(t,0.f,1.f);return t*t*(3-2*t); }
        float Arc(float h,float y,float depth) {
            const float t=(y-.45f*h)/(y<.45f*h?.45f*h:.55f*h);
            return 4+(9+(t<0?128:165*t)*t*t)*depth/165;
        }
        // The same wrapping turbulence tile as the browser. Synthesize it once,
        // then let Direct2D translate the two currents through the feather mask.
        std::vector<uint32_t> CloudTile() {
            std::array<float,128*128> field;
            uint32_t seed=127;
            for(float& v:field) {seed=1664525u*seed+1013904223u;v=seed/4294967296.f;}
            auto noise=[&](float x,float y,int n) {
                x*=n; y*=n;
                int u=int(std::floor(x)),v=int(std::floor(y));
                float a=Ease(x-u),b=Ease(y-v);
                auto f=[&](int i,int j){return field[(i&(n-1))+128*(j&(n-1))];};
                return std::lerp(std::lerp(f(u,v),f(u+1,v),a),std::lerp(f(u,v+1),f(u+1,v+1),a),b);
            };
            auto drift=[&](float x,float y){
                return .58f*noise(x,y,4)+.26f*noise(x,y,8)+.11f*noise(x,y,16)+.05f*noise(x,y,32);
            };
            std::vector<uint32_t> pixels(tile*tile);
            for (int i=0;i<tile*tile;i++) {
                float x=float(i%tile)/tile,y=float(i/tile)/tile;
                float u=x+.34f*drift(x,y),v=y+.32f*drift(y+.47f,x+.23f);
                float gas=drift(u,v),curl=drift(u+.14f*gas,v-.2f*gas);
                float cloud=curl-.51f+.065f*(noise(u+.07f*curl,v+.1f*gas,64)-.5f);
                float s=.12f+(.52f/(1+850*cloud*cloud)+.32f/(1+60*cloud*cloud))*(.24f+gas);
                float phase=tau*noise(x+.24f,y-.32f,2)+.55f*std::cos(4.27f*gas+1.38f*curl);
                float t=.5f+.5f*std::cos(phase),r=.5f+.5f*std::sin(phase);
                pixels[i]=0xff000000u|(unsigned(13+s*(25+128*r*(1-.65f*t)))<<16)
                    |(unsigned(15+s*(26+98*t))<<8)|unsigned(36+s*(118+39*(1-r)));
            }
            return pixels;
        }
        float Resist(float start,float delta,float limit,float minimum=0.f) {
            start=std::clamp(start,minimum,limit);
            float zone=std::min(48.f,limit*.35f), distance=delta>0?limit-start:start;
            if(zone<=0 || distance<=0 || delta==0) return start;
            float free=std::max(0.f,distance-zone);
            if(std::abs(delta)<=free) return start+delta;
            float left=std::min(distance,zone)*std::exp((free-std::abs(delta))/zone);
            if(left<1) left=0;
            return delta>0?limit-left:left;
        }
    }

    void Interface::Glass(ID2D1RenderTarget* rt,D2D1_RECT_F box,float opacity,float offset,unsigned color,float radius,ID2D1Bitmap* mask)
    {
        using namespace D2D1;
        if(!smoke_) {
            static const auto pixels=CloudTile();
            Microsoft::WRL::ComPtr<ID2D1Bitmap> bitmap;
            auto props=BitmapProperties(PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM,D2D1_ALPHA_MODE_PREMULTIPLIED));
            if(FAILED(rt->CreateBitmap(SizeU(tile,tile),pixels.data(),tile*4,props,&bitmap))) return;
            auto wrap=BitmapBrushProperties(D2D1_EXTEND_MODE_WRAP,D2D1_EXTEND_MODE_WRAP);
            if(FAILED(rt->CreateBitmapBrush(bitmap.Get(),wrap,&smoke_))) return;
        }
        const float t=particleTime_;
        auto m=Matrix3x2F::Scale(1.34f,1.34f)*Matrix3x2F::Rotation(29)*
            Matrix3x2F::Translation(offset+t*3.1f,-t*4.3f);
        const auto origin=Matrix3x2F::Translation(box.left,box.top);
        const auto aa=rt->GetAntialiasMode();
        if(mask) rt->SetAntialiasMode(D2D1_ANTIALIAS_MODE_ALIASED);
        auto layer=[&](ID2D1Brush* brush) {
            if(!brush) return;
            if(mask) rt->FillOpacityMask(mask,brush,D2D1_OPACITY_MASK_CONTENT_GRAPHICS,&box);
            else rt->FillRoundedRectangle(RoundedRect(box,radius,radius),brush);
        };
        // Match the browser's source-atop currents with source-over brushes.
        // Source-over writes to an 8-bit target after each pass. Round each
        // cumulative coverage before solving for the next brush's opacity.
        const auto channel=[](float a) { return std::round(a*255.f)/255.f; };
        const float top=opacity*.26f, middle=opacity*.74f*.66f;
        const float base=channel((opacity-top-middle)/(1.f-top-middle));
        const float under=channel((opacity-top)/(1.f-top));
        layer(ColorBrush(rt,color,base));
        smoke_->SetOpacity((under-base)/(1.f-base));
        smoke_->SetTransform(m*origin);
        layer(smoke_.Get());
        m=Matrix3x2F::Scale(.72f,.72f)*Matrix3x2F::Rotation(-68)*Matrix3x2F::Translation(91-t*4.5f,145+t*1.6f)*m;
        smoke_->SetOpacity((channel(opacity)-under)/(1.f-under));
        smoke_->SetTransform(m*origin);
        layer(smoke_.Get());
        rt->SetAntialiasMode(aa);
    }

    void Interface::PanelGlass(ID2D1RenderTarget* rt,int side,float depth,float opacity)
    {
        using namespace D2D1;
        auto& mask=shades_[side];
        const auto box=docks_[side].bounds;
        unsigned w=unsigned(std::round(box.right-box.left)),h=unsigned(std::round(box.bottom-box.top));
        if(!mask || mask->GetPixelSize().width!=w || mask->GetPixelSize().height!=h) {
            std::vector<BYTE> alpha(w*h);
            for(unsigned y=0;y<h;y++) {
                float t=2.f*y/h-1;
                float edge=Arc(float(h),float(y),depth);
                float rim=w-(9+12*t*t+24*std::pow(t,8.f))*.54f;
                float fade=Ease(y/28.f)*Ease((h-y)/27.f);
                for(unsigned x=0;x<w;x++)
                    alpha[y*w+(side?x:w-1-x)]=BYTE(255*fade*Ease((x-edge+5)/21)*Ease((rim+4-x)/17));
            }
            auto props=BitmapProperties(PixelFormat(DXGI_FORMAT_A8_UNORM,D2D1_ALPHA_MODE_PREMULTIPLIED));
            if(FAILED(rt->CreateBitmap(SizeU(w,h),alpha.data(),w,props,mask.ReleaseAndGetAddressOf()))) return;
        }
        Glass(rt,box,opacity,side?257.f:0.f,0x020d20,0,mask.Get());
        auto at=[&](float y){
            float d=Arc(float(h),y,depth);
            return Point2F(side?box.left+d:box.right-d,box.top+y);
        };
        auto prev=at(0);
        for(unsigned y=3;y<h;y+=3){
            float t=float(y)/h;
            auto p=at(float(y));
            float a=std::min({1.f,t*6,(1-t)*5})*(.21f+.39f*std::abs(std::cos((t-.18f)*5)));
            rt->DrawLine(prev,p,ColorBrush(rt,t<.5f?0x84dbff:0xba99ff,a),1.1f,roundStroke_.Get());
            prev=p;
        }
        for(float y:{125.f,h-78.f}) {
            auto p=at(y);
            unsigned color=y==125?0x78ebff:0xc6a7ff;
            float r=6+.8f*std::cos(particleTime_*2+y);
            rt->FillEllipse(Ellipse(p,r,r),ColorBrush(rt,color,.15f));
            rt->FillEllipse(Ellipse(p,2.7f,2.7f),ColorBrush(rt,color));
            rt->FillEllipse(Ellipse(p,1.3f,1.3f),ColorBrush(rt,ink));
        }
    }

    void Interface::MoveDock(int side,float w,float h,float dx,float dy,bool resist)
    {
        auto& dock=docks_[side];
        const bool touring=Guiding();
        const float inset=GutterX()+16,top=GutterY()+64,half=viewWidth_/2-inset-w;
        // Anchor to the home page and reserve room for settings and music.
        // Only the backing and hit bounds grow when the user changes pages.
        const float homeHeight=side?kUniversePanelHeight:kFlightPanelHeight;
        const float reserved=std::max(h,540.f);
        float maxX=std::max(0.f,half-10.f),maxY=std::max(0.f,viewHeight_-GutterY()-top-reserved-12);
        const float homeX=touring?0.f:-inset;
        const float homeY=touring?0.f:std::clamp((viewHeight_-homeHeight)*.5f-top,0.f,maxY);
        if(!side && gridShown_) {
            float gap=viewWidth_-GutterX()-inset-w-std::min(434.f,viewWidth_*.5f-GutterX()-152);
            maxX=std::min(maxX,std::max(0.f,(gap-425)*.5f));
        }
        const float orbit=MusicOrbitSize(viewHeight_),music=viewHeight_-GutterY()-59-orbit;
        float x=homeX+(touring?0.f:dock.dx);
        float y=std::clamp(homeY+(touring?0.f:dock.dy),0.f,maxY);
        auto constrain=[&](float width,float start) {
            float stop=std::max(0.f,half-width/2-9),clearance=start-top-reserved-10;
            if(x>stop && clearance>=0) maxY=std::min(maxY,clearance);
            if(y>clearance) maxX=std::min(maxX,stop);
        };
        constrain(orbit,music);
        constrain(292,music+orbit);
        if(touring && !side){dx=74*demoMove_;dy=32*demoMove_;}
        y=resist?Resist(y,dy,maxY):std::clamp(y+dy,0.f,maxY);
        constrain(orbit,music);
        constrain(292,music+orbit);
        x=std::clamp(x,-inset,maxX);
        x=resist && dx>0 && maxX>0 ? Resist(x,dx,maxX,-inset) : std::clamp(x+dx,-inset,maxX);
        if(!touring && (dx || dy)){dock.dx=x-homeX;dock.dy=y-homeY;}
        const float offset=x==-inset ? x : std::max(-inset,std::round(x));
        x=side?viewWidth_-inset-w-offset:inset+offset;
        y=top+std::round(y);
        dock.bounds={x,y,x+w,y+h};
    }

    void Interface::DrawGrip(ID2D1RenderTarget* rt,int side,float opacity)
    {
        auto r=docks_[side].content;
        float x=r.right-108,y=docks_[side].bounds.top+86;
        int id=gripId+side;
        D2D1_RECT_F box{x,y,x+108,y+32};
        AddWidget(id,WidgetType::button,box);
        bool held=(drag_.side==side && drag_.held) || (!side && demoMove_>.02f);
        float age=drag_.side==side?std::min(1.f,(GetTickCount64()-drag_.start)/350.f):0.f;
        unsigned color=held?0xa2ffe4:hotId_==id?0xbaf6ff:0xc2d7f6;
        FillRounded(rt,box,15,D2D1::ColorF(0x14284d,opacity));
        StrokeRounded(rt,box,15,D2D1::ColorF(color,hotId_==id?1.f:.32f));
        auto dot=[&](float u,float v,float size,unsigned rgb,float a=1) {
            rt->FillEllipse(D2D1::Ellipse({x+17+u,y+16+v},size,size),ColorBrush(rt,rgb,a));
        };
        dot(0,0,10,cyan,.12f);dot(0,0,5,cyan,.18f);
        if(held) {
            for(int i=0;i<4;i++){
                float a=i*tau/4,c=std::cos(a),s=std::sin(a);
                for(float d=3;d<11;d+=1.8f) dot(c*d,s*d,1,color);
                for(float d:{-3.f,-1.5f,1.5f,3.f}) dot(c*(10-std::abs(d))-s*d,s*(10-std::abs(d))+c*d,1,color);
            }
        } else {
            for(int sign:{-1,1}) for(int i=0;i<30;i++) {
                float a=particleTime_*sign*2.7f+.208f*i,b=sign*.68f+particleTime_*.23f;
                float u=10.8f*std::cos(a)*(1-.82f*age),v=5*std::sin(a)*(1-.82f*age);
                dot(u*std::cos(b)-v*std::sin(b),u*std::sin(b)+v*std::cos(b),i<3?1.18f:.82f,
                    i<3?ink:sign>0?0xa897ff:0x64f0ff,1-i/39.f);
            }
            for(int i=0;i<age*34;i++) dot(12*std::sin(i*.185f),-12*std::cos(i*.185f),1,0xa2ffe4);
        }
        dot(0,0,1.8f,ink);
        DrawText(rt,held?L"Moving":L"Hold to drag",segmentFormat_.Get(),{x+30,y,x+102,y+32},color);
    }
}

namespace star
{
    void Interface::DrawTargets(ID2D1RenderTarget* rt,float x,float y,float width,float opacity)
    {
        const float gap=6,w=(width-2*gap)/3;
        const wchar_t* labels[]={L"Reset view",L"Binary star",L"Black hole"};
        for (int i=0;i<3;i++){
            int id=kIdResetView+i;
            float left=x+(w+gap)*i,cx=left+w*.5f,cy=y+22;
            D2D1_RECT_F rect{left,y,left+w,y+65};
            auto hot=hotId_==id;
            AddWidget(id,WidgetType::button,rect);
            FillRounded(rt,rect,10,D2D1::ColorF(0xffffff,(hot?.1f:.04f)*opacity));
            StrokeRounded(rt,rect,10,D2D1::ColorF(0xffffff,hot?.18f:.09f));
            DrawText(rt,labels[i],segmentFormat_.Get(),{left,y+39,left+w,y+61},ink);
            if(!i){DrawActionIcon(rt,2,cx,cy,D2D1::ColorF(soft));continue;}
            auto dot=[&](float u,float v,float size,unsigned color,float a=1) {
                rt->FillEllipse(D2D1::Ellipse({cx+u,cy+v},size,size),ColorBrush(rt,color,a));
            };
            const float turn=i==1?-.43f:-.29f,c=std::cos(turn),s=std::sin(turn);
            dot(0,0,17,0x030b20,opacity);
            if (i==1) {
                for(int sign:{-1,1}) {
                    float r=sign<0?-9.f:11.f;
                    unsigned tint=sign<0?0x70dfff:0xffbc6a;
                    for(int j=16;j>=0;j--){
                        float a=particleTime_*.78f+.13f-j*.145f;
                        float u=r*std::cos(a),v=.62f*r*std::sin(a),px=c*u-s*v,py=c*v+s*u;
                        if(j) dot(px,py,.68f,tint,.68f*(1-j/17.f));
                        else {
                            dot(px,py,6,tint,.16f);dot(px,py,3.8f,tint,.45f);
                            dot(px,py,sign<0?1.8f:1.55f,0xffffff);
                        }
                    }
                }
            } else {
                const unsigned colors[]={0xfff4d1,0xffac5c,0xff7351};
                dot(0,0,11,0xff8e4a,.19f);
                for(int lane=0;lane<3;lane++) for(int j=0;j<76;j++){
                    float a=j*tau/76,d=std::sin(a),u=(11+lane*1.7f)*std::cos(a);
                    float v=d*(1.3f+.28f*lane+std::exp(-u*u/62)*(d<0?6.2f:4.4f));
                    float ph=a-particleTime_*1.9f/std::pow(1+.26f*lane,1.5f)+lane*.66f;
                    dot(u*c-v*s,u*s+v*c,.85f,colors[lane],(.72f+.19f*std::cos(3*ph)+.09f*std::sin(7*ph))*(.76f-.017f*u-.12f*lane));
                }
                dot(0,0,6.1f,0xffb673); dot(0,0,5.25f,0x01030a);
                float ph=particleTime_*1.4f+2.4f;
                dot(6.1f*std::cos(ph),6.1f*std::sin(ph),1.2f,ink);
            }
            const bool aimed=aimed_==id && aimTime_>0;
            float r=aimed?14.5f+.55f*std::cos(particleTime_*4):hot?15.2f:16;
            unsigned col=aimed?0x9affde:hot?0xb3f7ff:0x75dfff;
            for(int k=0;k<4;k++){
                float a=k*tau/4;
                for(int j=0;j<=12;j++){
                    float ang=a+.42f+j*(tau/4-.84f)/12;
                    dot(r*std::cos(ang),r*std::sin(ang),.7f,col,.85f);
                }
                for(int j=-1;j<3;j++)dot((r+j)*std::cos(a),(r+j)*std::sin(a),.75f,col);
            }
        }
    }

    void Interface::OpenQuick(float x,float y,const Settings&,bool keyboard)
    {
        if(Guiding() || Viewing() || capturedId_) return;
        if(!keyboard && (IsOverChrome(x,y) || (showingRoom_ && chillzone_.HitTest(x,y)))) return;
        if(keyboard) {x=viewWidth_/2;y=viewHeight_/2;}
        quick_=true;quickIndex_=keyboard?0:-1;editing_=-1;keyFocus_=0;
        controlOrbit_.age=1;
        const float w=216,h=304;
        float best=1e30f;
        auto candidates=chromeRects_;
        const float m=MusicOrbitSize(viewHeight_),bottom=viewHeight_-GutterY();
        candidates.push_back({viewWidth_/2-146,bottom-m-59,viewWidth_/2+146,bottom});
        std::vector<float> xs{x,x-w,10,viewWidth_-w-10},ys{y,y-h,56,viewHeight_-h-10};
        for(auto& a:candidates){
            xs.push_back(a.right+8); xs.push_back(a.left-w-8);
            ys.push_back(a.bottom+8); ys.push_back(a.top-h-8);
        }
        for(float u:xs) for(float v:ys) {
            float l=std::clamp(u,8.f,viewWidth_-w-8),t=std::clamp(v,56.f,viewHeight_-h-8);
            float cost=std::hypot(std::max({0.f,l-x,x-l-w}),std::max({0.f,t-y,y-t-h}));
            for(auto& a:candidates)
                cost+=10000*std::max(0.f,std::min(l+w,a.right+5)-std::max(l,a.left-5))*
                    std::max(0.f,std::min(t+h,a.bottom+5)-std::max(t,a.top-5));
            if(cost<best){best=cost;quickBounds_={l,t,l+w,t+h};}
        }
    }

    void Interface::DrawQuick(ID2D1RenderTarget* rt,const Settings& s)
    {
        const wchar_t* labels[]={L"Auto flight",L"Pause motion",L"Reset view",L"Point to binary star",
            L"Point to black hole",L"Generate 4K image",showingRoom_?L"Universe":L"Chillzone",
            s.hideInterface?L"Show interface":L"Hide interface",L"Reset menu positions"};
        const wchar_t* keys[]={L"F",L"P",L"R",L"",L"",L"F12",L"",L"Tab",L""};
        const auto box=quickBounds_;
        Glass(rt,box,s.overlayOpacity,70,0x061126,16);
        StrokeRounded(rt,box,16,D2D1::ColorF(0x91cfff,.45f));
        float y=box.top+8;
        for(int i=0;i<9;i++){
            if(i==2 || i==5 || i==8) {DrawSeparator(rt,box.left+10,box.right-10,y+3);y+=6;}
            D2D1_RECT_F r{box.left+8,y,box.right-8,y+30};
            AddWidget(quickId+i,WidgetType::button,r);
            bool hot=hotId_==quickId+i || quickIndex_==i;
            if(hot) FillRounded(rt,r,9,D2D1::ColorF(0x499dda,.29f));
            const float x=r.left+15,cy=y+15;
            bool enabled=(!i && s.autoFlight) || (i==1 && s.paused);
            auto* edge=ColorBrush(rt,enabled||hot?cyan:soft);
            if(i==2 || i==5) DrawActionIcon(rt,i==2?2:1,x,cy,D2D1::ColorF(cyan));
            else if(i==7) DrawEyeIcon(rt,x,cy,!s.hideInterface,D2D1::ColorF(cyan));
            else if(i==8) {
                for(float a:{x-8,x+2})StrokeRounded(rt,{a,cy-6,a+6,cy+6},2,D2D1::ColorF(cyan));
            } else if (i==6) {
                StrokeRounded(rt,{x-7,cy-5,x+7,cy+5},5,D2D1::ColorF(cyan));
                for(int n=-1;n<=1;n++)rt->FillEllipse(D2D1::Ellipse({x+3*n,cy},.8f,.8f),edge);
            } else if(i==3) {
                float a=particleTime_*1.2f;
                for(float d:{-5.f,5.f})rt->FillEllipse(D2D1::Ellipse({x+d*std::cos(a),cy+d*.76f*std::sin(a)},2,2),ColorBrush(rt,d<0?cyan:0xffbc6a));
            } else {
                rt->DrawEllipse(D2D1::Ellipse({x,cy},5.7f,5.7f),edge,1.3f);
                if(enabled)rt->FillEllipse(D2D1::Ellipse({x,cy},3.1f,3.1f),edge);
                if(i==4)rt->DrawLine({x-9,cy+2},{x+9,cy-2},ColorBrush(rt,0xffac5c),1.4f);
            }
            DrawText(rt,labels[i],labelFormat_.Get(),{r.left+32,y,r.right-29,y+30},hot?ink:0xd9e8ff);
            DrawText(rt,keys[i],segmentFormat_.Get(),{r.right-35,y,r.right,y+30},soft);
            y+=30;
        }
    }

    void Interface::RunQuick(int i,Settings& s)
    {
        quick_=false;
        const int command[]={kIdAutoFlight,kIdPause,kIdResetView,kIdBinaryStar,kIdBlackHole,
            kIdRenderStill,showingRoom_?kIdUniverse:kIdChillzone,kIdHideInterface};
        if(i==8){
            for(auto& dock:docks_) dock.dx=dock.dy=0;
            chillzone_.ResetPosition();
        } else if(i==0 || i==1) ActivateToggle(command[i],s);
        else if(i>=2 && i<8) ActivateButton(command[i],s);
        hotId_=0;
    }

    void Interface::CancelCapture()
    {
        if(drag_.side>=0){
            auto& dock=docks_[drag_.side];
            dock.dx=drag_.ox;dock.dy=drag_.oy;
            drag_={};
        }
        capturedId_=0;OnMouseLeave();
    }

    bool Interface::NavigateKey(WPARAM key,Settings& settings)
    {
        if(quick_){
            switch(key){
            case VK_ESCAPE: quick_=false;break;
            case VK_HOME: quickIndex_=0;break;
            case VK_END: quickIndex_=8;break;
            case VK_UP: case VK_DOWN: case VK_TAB: {
                bool back=key==VK_UP || (key==VK_TAB && GetKeyState(VK_SHIFT)<0);
                quickIndex_=quickIndex_<0?(back?8:0):(quickIndex_+(back?8:1))%9;
                break;
            }
            case VK_RETURN: case VK_SPACE: RunQuick(quickIndex_,settings);break;
            default: quick_=false;return false;
            }
            return true;
        }
        if(drag_.side>=0){
            if(key==VK_ESCAPE) CancelCapture();
            return true;
        }
        if(key==VK_APPS || (key==VK_F10 && GetKeyState(VK_SHIFT)<0)) {
            OpenQuick(0,0,settings,true);return true;
        }
        if(key==VK_TAB && (keyFocus_ || GetKeyState(VK_SHIFT)<0) && !settings.hideInterface){
            if(widgets_.empty()) return true;
            const int count=int(widgets_.size());
            int i=0;
            for(;i<count && widgets_[i].id!=keyFocus_;i++);
            keyFocus_=widgets_[(i+(GetKeyState(VK_SHIFT)<0?count-1:1))%count].id;
            return true;
        }
        const auto* w=FindWidget(keyFocus_);
        if(!w || key==VK_ESCAPE) {keyFocus_=0;return false;}
        int id=w->id;
        int dx=(key==VK_RIGHT)-(key==VK_LEFT),dy=(key==VK_DOWN)-(key==VK_UP);
        if(id==gripId || id==gripId+1){
            auto& d=docks_[id-gripId];
            if(key==VK_HOME){d.dx=d.dy=0;return true;}
            if(dx || dy) {
                int step=GetKeyState(VK_SHIFT)<0?32:10;
                MoveDock(id-gripId,d.bounds.right-d.bounds.left,d.bounds.bottom-d.bounds.top,
                    float(step*dx*(id==gripId?1:-1)),float(step*dy));
                return true;
            }
        }
        if(id>=pageId && id<pageId+2*pageStride && (dx || key==VK_HOME || key==VK_END)){
            int side=(id-pageId)/pageStride;
            auto& n=navigation_[side];
            if(n.elapsed<1) return true;
            bool list=id>=pageId+4 && id<=pageId+5;
            int at=list?(n.leaf[2]==2?savedStart_:listStart_)/5:n.query.empty()?n.leaf[n.page]:n.resultOffset;
            int count=list?((n.leaf[2]==2?int(lists_.size()):music_.Count())+4)/5:n.count;
            if (list && n.leaf[2]==3) {at=album_<0?packPage_:trackPage_;count=PackPages();}
            if(count<2) return true;
            int to=key==VK_HOME?0:key==VK_END?count-1:(at+dx+count)%count;
            if(at==to) return true;
            if(list) TurnList(to-at);
            else if(!n.query.empty()) ToolAction(600+side*20+(dx<0?1:2),settings),n.destination=to;
            else ActivateButton(pageId+pageStride*side+to,settings);
            return true;
        }
        if(w->type==WidgetType::slider && IsFlybySlider(id) && (key==VK_HOME || key==VK_END)){
            MoveSlider(*w, key==VK_HOME ? 0.0f : 1.0f, settings);
            return true;
        }
        if(w->type==WidgetType::slider && (dx || dy)){
            const float step=IsDustSlider(id)?1.0f/kDustSteps:IsFlybySlider(id)?1.0f/kFlybySteps:0.01f;
            MoveSlider(*w,GetSliderNormalized(id,settings)+step*(dx-dy),settings);
            return true;
        }
        if(IsQuality(id) && (dx || dy || key==VK_HOME || key==VK_END)){
            // In a two-by-two grid either direction wraps to the opposite column or row.
            const int index = id - kIdQuality;
            const int target = key==VK_HOME ? 0 : key==VK_END ? kQualityCount-1 : index ^ (dx ? 1 : 2);
            keyFocus_=kIdQuality+target;
            ActivateButton(keyFocus_,settings);
            return true;
        }
        if(w->type==WidgetType::segmented && (dx || dy || key==VK_HOME || key==VK_END || key==VK_RETURN || key==VK_SPACE)){
            const int current=int(std::round(settings.spectrum));
            const int index=key==VK_HOME ? 0 : key==VK_END ? w->segments-1 : (current+dx+dy+w->segments)%w->segments;
            SelectSegment(*w,index,settings);
            return true;
        }
        if(key==VK_RETURN || key==VK_SPACE) {
            if(w->type==WidgetType::toggle) ActivateToggle(id,settings);
            else ActivateButton(id,settings);
            return true;
        }
        return false;
    }
}
