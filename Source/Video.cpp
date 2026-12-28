#include "Video.h"
#include "Frame pacing.h"
#include "Renderer.h"
#include "Interface.h"
#include "Memory budget.h"

#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <filesystem>
#include <stdexcept>
#include <thread>

namespace star
{
    namespace
    {
        using Microsoft::WRL::ComPtr;
        constexpr UINT width=3840,height=2160,fps=30,rate=48000;
        constexpr LONGLONG second=10000000;
        constexpr unsigned guideFrames=56*fps/10;
        void Require(HRESULT result) { if(FAILED(result)) throw result; }

        void CheckVideoMemory(uint64_t bytes)
        {
            if (!MemoryAvailable(bytes))
                throw std::wstring(L"Export stopped · free more memory and try again");
        }

        void CheckFrameMemory(unsigned index)
        {
            // Cover the BGRA staging surface and NV12 conversion without
            // counting the already allocated 4K scene a second time.
            if (index % 15 == 0) CheckVideoMemory(64 * MiB);
        }

        std::wstring EncodingError(HRESULT hr)
        {
            wchar_t message[100]{};
            swprintf_s(message,L"Video encoding failed · 0x%08X",unsigned(hr));
            return message;
        }

        std::wstring TemporaryFile(const std::wstring& path)
        {
            return path+L"."+std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(GetTickCount64())+L".mp4";
        }

        ComPtr<IMFMediaType> Picture(GUID subtype,UINT w,UINT h)
        {
            ComPtr<IMFMediaType> type;
            Require(MFCreateMediaType(&type));
            Require(type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
            Require(type->SetGUID(MF_MT_SUBTYPE,subtype));
            Require(type->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive));
            Require(MFSetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,w,h));
            Require(MFSetAttributeRatio(type.Get(),MF_MT_FRAME_RATE,fps,1));
            Require(MFSetAttributeRatio(type.Get(),MF_MT_PIXEL_ASPECT_RATIO,1,1));
            Require(type->SetUINT32(MF_MT_YUV_MATRIX,MFVideoTransferMatrix_BT709));
            Require(type->SetUINT32(MF_MT_VIDEO_PRIMARIES,MFVideoPrimaries_BT709));
            return type;
        }

        ComPtr<IMFMediaType> Sound(bool compressed)
        {
            ComPtr<IMFMediaType> type;
            Require(MFCreateMediaType(&type));
            Require(type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Audio));
            Require(type->SetGUID(MF_MT_SUBTYPE,compressed?MFAudioFormat_AAC:MFAudioFormat_PCM));
            Require(type->SetUINT32(MF_MT_AUDIO_NUM_CHANNELS,2));
            Require(type->SetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND,rate));
            Require(type->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE,16));
            Require(type->SetUINT32(MF_MT_AUDIO_AVG_BYTES_PER_SECOND,compressed?24000:4*rate));
            if(!compressed) Require(type->SetUINT32(MF_MT_AUDIO_BLOCK_ALIGNMENT,4));
            return type;
        }

        struct Encoder
        {
            DWORD video{}, audio{};
            const UINT frameWidth,frameHeight;
            ComPtr<IMFSinkWriter> writer;
            Encoder(const std::wstring& file,int mbps,bool cpu,bool withAudio,bool halfSize=false) :
                frameWidth(halfSize?width/2:width), frameHeight(halfSize?height/2:height)
            {
                ComPtr<IMFAttributes> attrs;
                // Let WriteSample wait for the encoder when 4K frames arrive faster than it can consume them.
                Require(MFCreateAttributes(&attrs,1));
                Require(attrs->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS,!cpu));
                Require(MFCreateSinkWriterFromURL(file.c_str(),nullptr,attrs.Get(),&writer));
                auto output=Picture(MFVideoFormat_H264,frameWidth,frameHeight);
                Require(output->SetUINT32(MF_MT_AVG_BITRATE,mbps*1000000));
                Require(output->SetUINT32(MF_MT_MPEG2_PROFILE,100)); // H.264 High
                Require(writer->AddStream(output.Get(),&video));
                if (withAudio) Require(writer->AddStream(Sound(true).Get(),&audio));
                auto input=Picture(MFVideoFormat_NV12,frameWidth,frameHeight);
                Require(input->SetUINT32(MF_MT_DEFAULT_STRIDE,frameWidth));
                Require(writer->SetInputMediaType(video,input.Get(),nullptr));
                if (withAudio) Require(writer->SetInputMediaType(audio,Sound(false).Get(),nullptr));
                Require(writer->BeginWriting());
            }

            template<class Fill>
            void Write(DWORD stream,DWORD bytes,LONGLONG t,LONGLONG end,Fill fill)
            {
                ComPtr<IMFMediaBuffer> buffer;
                ComPtr<IMFSample> sample;
                Require(MFCreateMemoryBuffer(bytes,&buffer));
                BYTE* data=nullptr;
                Require(buffer->Lock(&data,nullptr,nullptr));
                fill(data);
                Require(buffer->Unlock());
                Require(buffer->SetCurrentLength(bytes));
                Require(MFCreateSample(&sample));
                Require(sample->AddBuffer(buffer.Get()));
                Require(sample->SetSampleTime(t));
                Require(sample->SetSampleDuration(end-t));
                Require(writer->WriteSample(stream,sample.Get()));
            }
        };

        // Limited-range BT.709. For 1080p average each 2x2 BGRA block before
        // rounding. Integrating the box filter here avoids a second RGB surface.
        template<int scale>
        void NV12(const D3D11_MAPPED_SUBRESOURCE& source, BYTE* dst)
        {
            constexpr UINT w=width/scale, h=height/scale;
            constexpr int area=scale*scale;
            constexpr int uvShift=scale==1?10:12; // 4 or 16 source pixels per chroma sample.
            const auto pitch=source.RowPitch;
            auto uv=dst+w*h;
            for(UINT y=0;y<h;y+=2) {
                auto p=static_cast<const BYTE*>(source.pData)+pitch*y*scale;
                auto q=p+pitch*scale;
                auto row=dst+y*w;
                for(UINT x=0;x<w;x+=2,p+=8*scale,q+=8*scale) {
                    int r=0,g=0,b=0;
                    const auto luma=[&](const BYTE* pixel) {
                        int red=pixel[2],green=pixel[1],blue=pixel[0];
                        if constexpr (scale==2) {
                            const auto lower=pixel+pitch;
                            red+=pixel[6]+lower[2]+lower[6];
                            green+=pixel[5]+lower[1]+lower[5];
                            blue+=pixel[4]+lower[0]+lower[4];
                        }
                        r+=red;g+=green;b+=blue;
                        return BYTE(16+(47*red+157*green+16*blue+128*area)/(256*area));
                    };
                    row[x]=luma(p);row[x+1]=luma(p+4*scale);
                    row[w+x]=luma(q);row[w+x+1]=luma(q+4*scale);
                    *uv++=BYTE(128+((112*b-26*r-86*g+512*area)>>uvShift));
                    *uv++=BYTE(128+((112*r-102*g-10*b+512*area)>>uvShift));
                }
            }
        }

        struct Readback
        {
            ComPtr<ID3D11Texture2D> staging;

            template<class Consume>
            void Read(Graphics& graphics,Consume consume)
            {
                if (!staging) {
                    D3D11_TEXTURE2D_DESC desc{};
                    graphics.FrameTexture()->GetDesc(&desc);
                    if (desc.Width!=width || desc.Height!=height || desc.Format!=DXGI_FORMAT_B8G8R8A8_UNORM)
                        throw E_INVALIDARG;
                    desc.BindFlags=0;
                    desc.Usage=D3D11_USAGE_STAGING;
                    desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
                    Require(graphics.Device()->CreateTexture2D(&desc,nullptr,&staging));
                }
                auto context=graphics.Context();
                context->CopyResource(staging.Get(),graphics.FrameTexture());
                D3D11_MAPPED_SUBRESOURCE mapped{};
                Require(ReadPixels(context,staging.Get(),mapped,graphics.CpuRendering()));
                struct Scope {
                    ID3D11DeviceContext* context;
                    ID3D11Texture2D* texture;
                    ~Scope() { context->Unmap(texture,0); }
                } scope{context,staging.Get()};
                consume(mapped);
            }

            void Write(Graphics& graphics, Encoder& sink, int index, LONGLONG end)
            {
                Read(graphics,[&](const D3D11_MAPPED_SUBRESOURCE& mapped) {
                    sink.Write(sink.video,sink.frameWidth*sink.frameHeight*3/2,index*second/fps,end,[&](BYTE* data){
                        if (sink.frameWidth==width) NV12<1>(mapped,data);
                        else NV12<2>(mapped,data);
                    });
                });
            }

            void Png(Graphics& graphics,const std::wstring& path)
            {
                Read(graphics,[&](const D3D11_MAPPED_SUBRESOURCE& mapped) {
                    std::wstring error;
                    if (!Renderer::SavePng(path,static_cast<BYTE*>(mapped.pData),width,height,mapped.RowPitch,error))
                        throw error;
                });
            }
        };

        void Stereo(const Music::Audio& song, LONGLONG start, UINT count, BYTE* dst)
        {
            auto out=reinterpret_cast<short*>(dst);
            const int channels=song.format.nChannels;
            for(UINT i=0;i<count;++i) {
                const double position=(start+i)*double(song.format.nSamplesPerSec)/rate;
                const auto k=std::min(size_t(position),song.Frames()-1);
                const auto next=std::min(k+1,song.Frames()-1);
                for(int c=0;c<2;++c) {
                    const short a=song.samples[channels*k+c%channels];
                    const short b=song.samples[channels*next+c%channels];
                    *out++=short(a+(position-k)*(b-a));
                }
            }
        }

        void Render(Video& job, FlightSnapshot scene,const Music::Entry& track,const std::wstring& file,
            int mbps,bool preview,bool electron,bool opening,bool cpu)
        {
            if(job.cancel) return;
            CheckVideoMemory(videoHeadroom);
            auto song=Music::Decode(track);
            if(job.cancel) return;
            // A compressed track can grow substantially when decoded to PCM.
            CheckVideoMemory(videoHeadroom);
            if(song.samples.empty()) throw std::wstring(L"Cannot decode this song");
            const double length=double(song.Frames())/song.format.nSamplesPerSec;
            const double seconds=preview?std::min(3.,length):length;
            const int frames=int(std::ceil(seconds*fps));
            const LONGLONG samples=std::llround(seconds*rate);
            job.total=frames;
            if(job.cancel) return;

            Encoder sink(file,mbps,cpu,true);
            Graphics graphics;
            Renderer renderer;
            std::wstring error;
            if(!graphics.Initialize(nullptr,width,height,cpu,error) || !renderer.Initialize(graphics,error) ||
                !renderer.MovieTargets(graphics,error)) throw error;
            Readback output;
            auto& settings=scene.settings;
            const auto clouds=settings.cloudTime;
            ElectronMotion motion;
            Music meter;
            LONGLONG cursor=0;
            using Clock = std::chrono::steady_clock;
            const bool pace = IsDevKit2023();
            for(int i=0;i<frames;++i) {
                if(job.cancel) return;
                const auto started = Clock::now();
                CheckFrameMemory(i);
                const double t=double(i)/fps;
                const double delta=settings.paused?0:t*settings.motionSpeed;
                settings.cloudTime=clouds+delta*settings.currents;
                if(i) {
                    scene.camera.Update(1.f/fps,settings,{},scene.universe,float(scene.time+delta));
                    if(!settings.paused) scene.universe.Update(1.f/fps,settings.palette,scene.camera.position);
                }
                if(electron) {
                    meter.AnalyzeAt(song,float(t));
                    motion.Advance(1.f/fps,meter,true,settings);
                }
                renderer.MovieFrame(graphics,settings,scene.camera,scene.universe,float(scene.time+delta),
                    electron?&motion.electronFrame_:nullptr);
                if(opening && t<std::min(length,14.)) graphics.DrawExpansion(float(t/std::min(length,14.)));
                const auto end=std::min((i+1)*second/fps,LONGLONG(seconds*second));
                output.Write(graphics,sink,i,end);
                auto next=std::min(samples,LONGLONG(i+1)*rate/fps);
                if(next>cursor)
                    sink.Write(sink.audio,DWORD(next-cursor)*4,cursor*second/rate,next*second/rate,
                        [&](BYTE* data){Stereo(song,cursor,UINT(next-cursor),data);});
                cursor=next;
                job.completed=i+1;
                // This worker runs independently of the visible window. Leave
                // time for it between readbacks without changing movie time.
                if (pace && i+1 < frames) {
                    const auto now = Clock::now();
                    const auto nextFrame = now + FrameRest(now - started);
                    while (!job.cancel && Clock::now() < nextFrame)
                        std::this_thread::sleep_until(std::min(nextFrame,Clock::now()+std::chrono::milliseconds(10)));
                }
            }
            Require(sink.writer->Finalize());
        }
    }

    // A single offscreen observatory serves the entire job. The live window
    // remains interactive and never contributes pixels or microphone audio.
    struct GuideCapture::State
    {
        static constexpr unsigned previewStep=5*fps, clipFrames=4*previewStep;
        CapturePlan plan;
        FlightSnapshot scene;
        Graphics graphics;
        Renderer renderer;
        Interface ui;
        Readback output;
        HWND host{};
        bool mediaReady=false, waiting=false, software=false;
        unsigned index=0, frames=guideFrames, photo=0, clip=0;
        ULONGLONG deadline=0;
        std::wstring path, temporary, directory;
        std::vector<std::wstring> pending;
        std::unique_ptr<Encoder> sink;
        std::future<Music::Audio> decoding;
        LONGLONG samples=0, cursor=0;
        double duration=0, songSeconds=0;

        State(FlightSnapshot snapshot,const std::wstring& file,CapturePlan job) :
            plan(std::move(job)),scene(std::move(snapshot)),path(file) {}

        ~State()
        {
            sink.reset();
            if (mediaReady) MFShutdown();
            if (!temporary.empty()) DeleteFileW(temporary.c_str());
            // Only our new files are removed on cancel. Never delete an
            // existing folder or any file the user may have placed in it.
            for (const auto& file:pending) DeleteFileW(file.c_str());
            if (!directory.empty()) RemoveDirectoryW(directory.c_str());
            ui.Shutdown();
            renderer.Shutdown();
            graphics.Shutdown();
            if (host) DestroyWindow(host);
        }

        void CreateFolder()
        {
            SYSTEMTIME now{};
            GetLocalTime(&now);
            wchar_t name[80]{};
            swprintf_s(name,L"PUvniverse previews %04u-%02u-%02u %02u-%02u-%02u",
                unsigned(now.wYear),unsigned(now.wMonth),unsigned(now.wDay),
                unsigned(now.wHour),unsigned(now.wMinute),unsigned(now.wSecond));
            const auto base=(std::filesystem::path(path)/name).wstring();
            for(unsigned attempt=0;attempt<100;++attempt) {
                auto candidate=attempt?base+L" ("+std::to_wstring(attempt+1)+L")":base;
                if(CreateDirectoryW(candidate.c_str(),nullptr)) {
                    directory=std::move(candidate);
                    return;
                }
                if(GetLastError()!=ERROR_ALREADY_EXISTS) break;
            }
            throw std::wstring(L"Cannot create the previews folder");
        }

        void Prepare(const Interface& owner,bool cpu)
        {
            CheckVideoMemory(videoHeadroom);
            software=cpu;
            std::wstring error;
            host=CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,L"STATIC",L"",WS_POPUP,
                0,0,width,height,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
            if (!host) throw std::wstring(L"Could not prepare guide recording");
            ui.recordingScene_=true;
            if (!graphics.Initialize(nullptr,width,height,cpu,error) || !graphics.EnableInterface(error) ||
                !renderer.Initialize(graphics,error) || !renderer.MovieTargets(graphics,error) ||
                !ui.Initialize(host,graphics,error)) throw error;

            scene.settings.hideInterface=false;
            ui.particleTime_=owner.particleTime_;
            ui.orbit_=owner.orbit_;
            ui.channel_=owner.channel_;
            ui.movie_.quality=owner.movie_.quality;
            ui.movie_.opening=owner.movie_.opening;
            ui.movie_.electron=!plan.track || owner.movie_.electron;
            ui.movie_.menus=owner.movie_.menus;
            ui.movie_.guide=owner.movie_.guide;
            ui.listsRead_=true;
            ui.music_.volume_=owner.music_.volume_;
            ui.music_.muted_=owner.music_.muted_;
            ui.music_.repeat_=owner.music_.repeat_;
            ui.music_.playing_=owner.music_.playing_;
            ui.music_.position_=owner.music_.position_;
            ui.music_.clipDuration_=owner.music_.Duration();
            if(plan.Batch()) {
                CreateFolder();
                frames=clipFrames;
                if (plan.lessons.empty()) return; // PNG-only jobs need no encoder.
            } else if(plan.track) {
                // Record the requested song on a deterministic clock. The
                // demonstration queue never reads local playlist names.
                frames=0;
                decoding=std::async(std::launch::async,Music::Decode,*plan.track);
            } else {
                ui.listName_=owner.listName_;
                ui.savedName_=owner.savedName_;
                ui.listStart_=owner.listStart_;
                ui.savedStart_=owner.savedStart_;
                ui.lists_=owner.lists_;
                ui.music_.queue_=owner.music_.queue_;
                ui.music_.track_=owner.music_.track_;
                ui.movie_.selected=owner.movie_.selected;
            }
            Require(MFStartup(MF_VERSION));
            mediaReady=true;
        }

        void OpenClip()
        {
            if(plan.Batch()) {
                path=directory+L"\\Guide "+std::to_wstring(clip+1)+L".mp4";
            }
            temporary=TemporaryFile(path);
            const int mbps=plan.Batch()?16:Video::rates[plan.track?ui.movie_.quality:1];
            sink=std::make_unique<Encoder>(temporary,mbps,software,plan.track.has_value(),plan.Batch());
        }

        void PrepareSong()
        {
            auto& audio=ui.music_.current_;
            audio=decoding.get();
            CheckVideoMemory(64*MiB);
            if(audio.samples.empty()) throw std::wstring(L"Cannot decode this song");
            songSeconds=double(audio.Frames())/audio.format.nSamplesPerSec;
            duration=plan.preview?std::min(3.,songSeconds):songSeconds;
            frames=unsigned(std::ceil(duration*fps));
            samples=std::llround(duration*rate);
            ui.music_.playing_=true;
            ui.music_.position_=0;
        }

        void ShowStep(int step,float time,bool animate)
        {
            if(!ui.Guiding() || ui.tourStep_!=step) {
                ui.animateLessonChange_=animate;
                ui.Visit(step,scene.settings);
                ui.holdTour_=true;
            }
            ui.tourTime_=time;
            ui.UpdateGuide(scene.settings,1.f/fps);
        }

        bool Frame(const Interface& owner)
        {
            CheckFrameMemory(index);
            if (decoding.valid()) {
                if (decoding.wait_for(std::chrono::seconds(0))!=std::future_status::ready) return false;
                PrepareSong();
            }
            const bool still=photo<plan.stills.size();
            if(!still && !sink) OpenClip();
            constexpr float dt=1.f/fps;
            auto& s=scene.settings;
            const double seconds=double(index)/fps;
            if (!waiting) {
                if (still) ShowStep(plan.stills[photo],2.96f,false);
                else if (!plan.lessons.empty()) {
                    // Scale the complete 5.6-second motion into each 5-second
                    // preview slot. Use integer frame boundaries for both clips.
                    const unsigned span=plan.Batch()?previewStep:guideFrames;
                    const size_t slot=plan.Batch()?clip*4+index/span:(index/span)%plan.lessons.size();
                    ShowStep(plan.lessons.at(slot),5.6f*(index%span)/span,index>0);
                }
                if(!s.paused) {
                    scene.time+=dt*s.motionSpeed;
                    s.cloudTime+=dt*s.motionSpeed*s.currents;
                }
                scene.camera.Update(dt,s,{},scene.universe,float(scene.time));
                scene.universe.Configure(s);
                scene.universe.Update(s.paused?0.0f:dt,s.palette,scene.camera.position);
                if (plan.track) ui.music_.AnalyzeAt(ui.music_.current_,float(seconds));
                else if (ui.music_.Playing() && owner.music_.Count() && ui.music_.Count() && !owner.music_.current_.samples.empty() &&
                    (plan.Batch() || owner.music_.At(owner.music_.Index()).key==ui.music_.At(ui.music_.Index()).key))
                    ui.music_.AnalyzeAt(owner.music_.current_,ui.music_.position_+dt);
                renderer.UpdateScope(s,dt,!still && ui.particleMotion_);
                renderer.MovieFrame(graphics,s,scene.camera,scene.universe,float(scene.time),nullptr,still);
                graphics.CaptureFrame();
                deadline=GetTickCount64()+30000;
            }
            const bool room=ui.demoRoom_>=-1;
            if (room) ui.lesson_.DemoTime(ui.tourTime_);
            std::wstring error;
            if (!ui.Draw(graphics,s,UiFrame{width,height,2.5f},waiting?0.f:dt,error)) throw error;
            if (room && !ui.lessonReady_) {
                if (ui.lesson_.Failed() || GetTickCount64()>deadline)
                    throw std::wstring(L"Could not render the offline Chillzone lesson");
                waiting=true;
                return false;
            }
            waiting=false;
            if (still) {
                pending.push_back(directory+L"\\Screenshot "+std::to_wstring(photo+1)+L".png");
                output.Png(graphics,pending.back());
                return ++photo==plan.stills.size() && plan.lessons.empty();
            }
            if (plan.track && ui.movie_.opening && seconds<std::min(songSeconds,14.))
                graphics.DrawExpansion(float(seconds/std::min(songSeconds,14.)),!ui.particleMotion_);
            LONGLONG end=(index+1)*second/fps;
            if (plan.track) end=std::min(end,LONGLONG(duration*second));
            output.Write(graphics,*sink,index,end);
            if (plan.track) {
                const auto next=std::min(samples,LONGLONG(index+1)*rate/fps);
                if(next>cursor)
                    sink->Write(sink->audio,DWORD(next-cursor)*4,cursor*second/rate,next*second/rate,
                        [&](BYTE* data){Stereo(ui.music_.current_,cursor,UINT(next-cursor),data);});
                cursor=next;
            }
            if (++index<frames) return false;
            Require(sink->writer->Finalize());
            sink.reset();
            const DWORD flags=MOVEFILE_WRITE_THROUGH|(plan.Batch()?0:MOVEFILE_REPLACE_EXISTING);
            if (!MoveFileExW(temporary.c_str(),path.c_str(),flags))
                throw std::wstring(L"Cannot save the MP4 at this location");
            if (plan.Batch()) pending.push_back(path);
            temporary.clear();
            index=0;
            return !plan.Batch() || ++clip*4>=plan.lessons.size();
        }
    };

    GuideCapture::GuideCapture()=default;
    GuideCapture::~GuideCapture()=default;

    void GuideCapture::Start(Interface& owner,FlightSnapshot scene,const std::wstring& path,bool cpu,CapturePlan plan)
    {
        if (Active() || path.empty() || (plan.lessons.empty() && plan.stills.empty() && !plan.track)) return;
        if (owner.movie_.worker.valid()) return owner.ShowToast(L"Finish the current export first",false);
        try {
            auto state=std::make_unique<State>(std::move(scene),path,std::move(plan));
            state->Prepare(owner,cpu);
            state_=std::move(state);
        } catch (HRESULT hr) {owner.ShowToast(EncodingError(hr),false);}
        catch (const std::wstring& error) {owner.ShowToast(error,false);}
        catch (...) {owner.ShowToast(L"Could not start 4K recording",false);}
    }

    float GuideCapture::Progress() const
    {
        if (!state_) return 0.f;
        const auto& job=*state_;
        if(!job.plan.Batch()) return job.frames?float(job.index)/job.frames:0.f;
        const auto total=job.plan.stills.size()+job.plan.lessons.size()*State::previewStep;
        return float(job.photo+job.clip*State::clipFrames+job.index)/float(total);
    }

    bool GuideCapture::PreparingAudio() const
    {
        return state_ && state_->decoding.valid();
    }

    bool GuideCapture::SingleLesson() const
    {
        return state_ && !state_->plan.track && !state_->plan.Batch();
    }

    std::wstring GuideCapture::Status() const
    {
        if (!state_) return {};
        const auto& job=*state_;
        if (job.decoding.valid()) return L"Preparing audio";
        if (job.photo<job.plan.stills.size()) return L"Screenshot "+std::to_wstring(job.photo+1)+L" / 5";
        if (job.plan.Batch()) return L"Guide video "+std::to_wstring(job.clip+1)+L" / 2";
        return std::to_wstring(job.index)+L" / "+std::to_wstring(job.frames)+L" frames";
    }

    void GuideCapture::Cancel()
    {
        state_.reset();
    }

    void GuideCapture::Tick(Interface& owner)
    {
        if (!Active()) return;
        try {
            if (!state_->Frame(owner)) return;
            state_->pending.clear();
            state_->directory.clear();
            owner.ShowToast(state_->plan.Batch()?L"Previews saved":state_->plan.track?L"MP4 saved":L"4K guide clip ready",true);
        } catch (HRESULT hr) {owner.ShowToast(EncodingError(hr),false);}
        catch (const std::wstring& error) {owner.ShowToast(error,false);}
        catch (...) {owner.ShowToast(L"4K recording failed",false);}
        Cancel();
    }

    void Video::Start(Music::Entry track,std::wstring path,bool preview,bool cpu)
    {
        if(worker.valid() || !snapshot) return;
        cancel=false;
        completed=total=0;
        started=std::chrono::steady_clock::now();
        worker=std::async(std::launch::async,[this,scene=*snapshot,track,path,preview,cpu,
            mbps=rates[quality],orbit=electron,bang=opening]() -> std::wstring {
            if(FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED))) return L"Cannot initialize video";
            std::wstring result;
            const auto tmp=TemporaryFile(path);
            if(SUCCEEDED(MFStartup(MF_VERSION))) {
                try {
                    Render(*this,scene,track,tmp,mbps,preview,orbit,bang,cpu);
                    if(cancel) result=L"Export canceled";
                    else if(!MoveFileExW(tmp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
                        result=L"Cannot save the MP4 at this location";
                } catch(HRESULT hr) {result=EncodingError(hr);}
                catch(const std::wstring& why){result=why;}
                catch(...) {result=L"Video export failed";}
                MFShutdown();
            } else result=L"Media Foundation unavailable";
            if(!result.empty()) DeleteFileW(tmp.c_str());
            CoUninitialize();
            return result;
        });
    }
}
