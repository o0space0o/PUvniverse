#include "Video.h"
#include "Renderer.h"
#include "Interface.h"
#include "Memory budget.h"

#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <filesystem>
#include <stdexcept>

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
                throw std::wstring(L"4K export stopped · free more memory and try again");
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
            swprintf_s(message,L"4K encoding failed · 0x%08X",unsigned(hr));
            return message;
        }

        std::wstring TemporaryFile(const std::wstring& path)
        {
            return path+L"."+std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(GetTickCount64())+L".mp4";
        }

        ComPtr<IMFMediaType> Picture(GUID subtype)
        {
            ComPtr<IMFMediaType> type;
            Require(MFCreateMediaType(&type));
            Require(type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
            Require(type->SetGUID(MF_MT_SUBTYPE,subtype));
            Require(type->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive));
            Require(MFSetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,width,height));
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
            ComPtr<IMFSinkWriter> writer;
            Encoder(const std::wstring& file,int mbps,bool cpu,bool withAudio)
            {
                ComPtr<IMFAttributes> attrs;
                // Let WriteSample wait for the encoder when 4K frames arrive faster than it can consume them.
                Require(MFCreateAttributes(&attrs,1));
                Require(attrs->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS,!cpu));
                Require(MFCreateSinkWriterFromURL(file.c_str(),nullptr,attrs.Get(),&writer));
                auto output=Picture(MFVideoFormat_H264);
                Require(output->SetUINT32(MF_MT_AVG_BITRATE,mbps*1000000));
                Require(output->SetUINT32(MF_MT_MPEG2_PROFILE,100)); // H.264 High
                Require(writer->AddStream(output.Get(),&video));
                if (withAudio) Require(writer->AddStream(Sound(true).Get(),&audio));
                auto input=Picture(MFVideoFormat_NV12);
                Require(input->SetUINT32(MF_MT_DEFAULT_STRIDE,width));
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

        // Limited-range BT.709. Each interleaved UV pair covers four pixels.
        void NV12(const D3D11_MAPPED_SUBRESOURCE& source, BYTE* dst)
        {
            auto uv=dst+width*height;
            for(UINT y=0;y<height;y+=2) {
                auto p=static_cast<const BYTE*>(source.pData)+source.RowPitch*y;
                auto q=p+source.RowPitch;
                auto row=dst+y*width;
                auto luma=[](const BYTE* c){return BYTE(16+((47*c[2]+157*c[1]+16*c[0]+128)>>8));};
                for(UINT x=0;x<width;x+=2,p+=8,q+=8) {
                    row[x]=luma(p);row[x+1]=luma(p+4);
                    row[width+x]=luma(q);row[width+x+1]=luma(q+4);
                    int r=p[2]+p[6]+q[2]+q[6],g=p[1]+p[5]+q[1]+q[5],b=p[0]+p[4]+q[0]+q[4];
                    *uv++=BYTE(128+((112*b-26*r-86*g+512)>>10));
                    *uv++=BYTE(128+((112*r-102*g-10*b+512)>>10));
                }
            }
        }

        struct Readback
        {
            ComPtr<ID3D11Texture2D> staging;

            void Write(Graphics& graphics, Encoder& sink, int index, LONGLONG end)
            {
                if (!staging) {
                    D3D11_TEXTURE2D_DESC desc{};
                    graphics.FrameTexture()->GetDesc(&desc);
                    desc.BindFlags=0;
                    desc.Usage=D3D11_USAGE_STAGING;
                    desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
                    Require(graphics.Device()->CreateTexture2D(&desc,nullptr,&staging));
                }
                auto context=graphics.Context();
                context->CopyResource(staging.Get(),graphics.FrameTexture());
                sink.Write(sink.video,width*height*3/2,index*second/fps,end,[&](BYTE* data){
                    D3D11_MAPPED_SUBRESOURCE mapped{};
                    Require(context->Map(staging.Get(),0,D3D11_MAP_READ,0,&mapped));
                    NV12(mapped,data);
                    context->Unmap(staging.Get(),0);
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
            for(int i=0;i<frames;++i) {
                if(job.cancel) return;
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
            }
            Require(sink.writer->Finalize());
        }
    }

    // Nothing is sampled from the desktop or from a live call. Use an isolated
    // copy of the observatory and its normal particle UI at 1536 by 864 DIPs.
    struct GuideCapture::State
    {
        FlightSnapshot scene;
        Graphics graphics;
        Renderer renderer;
        Interface ui;
        Readback output;
        HWND host{};
        bool mediaReady=false, waiting=false;
        unsigned index=0;
        ULONGLONG deadline=0;
        std::wstring path, temporary;
        std::unique_ptr<Encoder> sink;

        State(FlightSnapshot snapshot,const std::wstring& file) :
            scene(std::move(snapshot)), path(file), temporary(TemporaryFile(file)) {}

        ~State()
        {
            sink.reset();
            if (mediaReady) MFShutdown();
            if (!temporary.empty()) DeleteFileW(temporary.c_str());
            ui.Shutdown();
            renderer.Shutdown();
            graphics.Shutdown();
            if (host) DestroyWindow(host);
        }

        void Prepare(const Interface& owner,bool cpu)
        {
            CheckVideoMemory(videoHeadroom);
            std::wstring error;
            // A hidden HWND gives the offline lesson its own WebView2 composition
            // target without disturbing an active conversation in the main window.
            host=CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,L"STATIC",L"",WS_POPUP,
                0,0,width,height,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
            if (!host) throw std::wstring(L"Could not prepare guide recording");
            ui.recordingScene_=true;
            if (!graphics.Initialize(nullptr,width,height,cpu,error) || !graphics.EnableInterface(error) ||
                !renderer.Initialize(graphics,error) || !renderer.MovieTargets(graphics,error) ||
                !ui.Initialize(host,graphics,error)) throw error;

            ui.particleTime_=owner.particleTime_;
            ui.orbit_=owner.orbit_;
            ui.channel_=owner.channel_;
            ui.listName_=owner.listName_;
            ui.savedName_=owner.savedName_;
            ui.listStart_=owner.listStart_;
            ui.savedStart_=owner.savedStart_;
            ui.music_.queue_=owner.music_.queue_;
            ui.music_.track_=owner.music_.track_;
            ui.music_.volume_=owner.music_.volume_;
            ui.music_.muted_=owner.music_.muted_;
            ui.music_.repeat_=owner.music_.repeat_;
            ui.music_.playing_=owner.music_.playing_;
            ui.music_.position_=owner.music_.position_;
            ui.music_.clipDuration_=owner.music_.Duration();
            ui.movie_.selected=owner.movie_.selected;
            ui.movie_.quality=owner.movie_.quality;
            ui.movie_.opening=owner.movie_.opening;
            ui.movie_.electron=owner.movie_.electron;
            ui.Visit(owner.tourStep_,scene.settings);
            ui.holdTour_=true;

            Require(MFStartup(MF_VERSION));
            mediaReady=true;
            sink=std::make_unique<Encoder>(temporary,Video::rates[1],cpu,false);
        }

        bool Frame(const Interface& owner)
        {
            CheckFrameMemory(index);
            constexpr float dt=1.f/fps;
            auto& s=scene.settings;
            ui.tourTime_=index*dt;
            const bool room=ui.demoRoom_>=-1;
            if (!waiting) {
                ui.UpdateGuide(s,dt);
                if (!s.paused) {
                    scene.time+=dt*s.motionSpeed;
                    s.cloudTime+=dt*s.motionSpeed*s.currents;
                }
                scene.camera.Update(dt,s,{},scene.universe,float(scene.time));
                scene.universe.Configure(s);
                scene.universe.Update(s.paused?0.0f:dt,s.palette,scene.camera.position);
                if (ui.music_.Playing() && !owner.music_.current_.samples.empty() &&
                    owner.music_.At(owner.music_.Index()).key==ui.music_.At(ui.music_.Index()).key) {
                    ui.music_.AnalyzeAt(owner.music_.current_,ui.music_.position_+dt);
                }
                renderer.MovieFrame(graphics,s,scene.camera,scene.universe,float(scene.time),nullptr);
                graphics.CaptureFrame();
                deadline=GetTickCount64()+30000;
            }
            if (room) ui.lesson_.DemoTime(ui.tourTime_);
            ui.Draw(graphics,s,UiFrame{width,height,2.5f},waiting?0.f:dt);
            if (room && !ui.lessonReady_) {
                // Allow WebView2 to return this exact animation sample. The sky,
                // decoder and particle clocks stay still between attempts.
                if (ui.lesson_.Failed() || GetTickCount64()>deadline)
                    throw std::wstring(L"Could not render the offline Chillzone lesson");
                waiting=true;
                return false;
            }
            waiting=false;
            output.Write(graphics,*sink,index,(index+1)*second/fps);
            if (++index<guideFrames) return false;
            Require(sink->writer->Finalize());
            sink.reset();
            if (!MoveFileExW(temporary.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
                throw std::wstring(L"Cannot save the MP4 at this location");
            temporary.clear();
            return true;
        }
    };

    GuideCapture::GuideCapture()=default;
    GuideCapture::~GuideCapture()=default;

    void GuideCapture::Start(Interface& owner,FlightSnapshot scene,const std::wstring& path,bool cpu)
    {
        if (Active() || !owner.Guiding() || path.empty()) return;
        if (owner.movie_.worker.valid()) return owner.ShowToast(L"Finish the current export first",false);
        try {
            auto state=std::make_unique<State>(std::move(scene),path);
            state->Prepare(owner,cpu);
            state_=std::move(state);
        } catch (HRESULT hr) {owner.ShowToast(EncodingError(hr),false);}
        catch (const std::wstring& error) {owner.ShowToast(error,false);}
        catch (...) {owner.ShowToast(L"Could not start 4K recording",false);}
    }

    float GuideCapture::Progress() const
    {
        return state_?float(state_->index)/guideFrames:0.f;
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
            owner.ShowToast(L"4K guide clip ready",true);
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
