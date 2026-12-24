#pragma once

#include <d3d11_1.h>
#include <d2d1.h>
#include <dwrite.h>
#include <dxgi1_3.h>
#include <wrl/client.h>

#include <array>
#include <cstdint>
#include <string>

namespace star
{
    struct MenuTravel
    {
        D2D1_RECT_F bounds{};
        D2D1_ROUNDED_RECT video{};
        D2D1_POINT_2F icon{};
        float progress = 0;
        bool chillzone = false;
        struct Portal {
            float x{}, y{}, stride{}, hot{};
            D2D1_RECT_F bounds{};
            float well{}, phase{}, direction{}, wellY{};
        } portals[3];
        struct Page { float x{}, y{}, stride{}, hot{}, count{}; } pages[3];
        D2D1_RECT_F tiles[12]{}, fixedViews[12]{};
        // Center and radius in DIPs, index, yaw, pitch, opacity and impact time.
        // The renderer fills the final four values with the pass and shot data.
        std::array<float, 12> asteroid{};
    };

    class Graphics
    {
    public:
        ~Graphics() { Shutdown(); }
        bool Initialize(HWND window, uint32_t width, uint32_t height, bool cpuRendering, std::wstring& error);
        void Shutdown();
        bool Resize(uint32_t width, uint32_t height);
        HRESULT Present(bool vsync);
        void DrawParticleInterface(float dpi, float time, const MenuTravel& menu, const D2D1_RECT_F& electron,
            const std::array<float, 16>& electronFrame, float opacity);
        bool AsteroidUnavailable() const { return asteroid_.unavailable; }
        void CaptureFrame();
        std::wstring GameLight(bool opening);
        void DrawExpansion(float progress, bool quiet=false, float chargeTime=0, bool capture=true);
        bool EnableInterface(std::wstring& error);
        void SetMenuLighting(ID3D11ShaderResourceView* light, ID3D11ShaderResourceView* sky, float gain);

        ID3D11Device* Device() const { return device_.Get(); }
        ID3D11DeviceContext* Context() const { return context_.Get(); }
        bool CpuRendering() const { return cpuRendering_; }
        ID3D11Texture2D* FrameTexture() const { return backBuffer_.Get(); }
        ID3D11RenderTargetView* BackBufferRtv() const { return backBufferRtv_.Get(); }
        uint32_t Width() const { return width_; }
        uint32_t Height() const { return height_; }

        ID3D11VertexShader* StarVS() const { return starVS_.Get(); }
        ID3D11PixelShader* StarPS() const { return starPS_.Get(); }
        ID3D11VertexShader* GasVS() const { return gasVS_.Get(); }
        ID3D11PixelShader* GasPS() const { return gasPS_.Get(); }
        ID3D11VertexShader* FullscreenVS() const { return fullscreenVS_.Get(); }
        ID3D11PixelShader* DistancePS() const { return distancePS_.Get(); }
        ID3D11PixelShader* CompositePS() const { return compositePS_.Get(); }
        ID3D11PixelShader* HoleEmissionPS() const { return holeEmissionPS_.Get(); }
        ID3D11PixelShader* HoleBlurPS() const { return holeBlurPS_.Get(); }
        ID3D11PixelShader* BloomDownPS() const { return bloomDownPS_.Get(); }
        ID3D11PixelShader* BloomUpPS() const { return bloomUpPS_.Get(); }
        ID3D11PixelShader* FinalPS() const { return finalPS_.Get(); }
        ID3D11ComputeShader* AtlasCS() const { return atlasCS_.Get(); }
        ID3D11ComputeShader* CloudsCS() const { return cloudsCS_.Get(); }

        ID3D11BlendState* AdditiveBlend() const { return additiveBlend_.Get(); }
        ID3D11RasterizerState* Rasterizer() const { return rasterizer_.Get(); }
        ID3D11SamplerState* LinearSampler() const { return linearSampler_.Get(); }

        ID2D1Factory* D2DFactory() const { return d2dFactory_.Get(); }
        IDWriteFactory* DWriteFactory() const { return dwriteFactory_.Get(); }
        IDWriteFontCollection* FontCollection() const { return fontCollection_.Get(); }
        ID2D1RenderTarget* D2DTarget() const { return d2dTarget_.Get(); }

    private:
        bool CreateD2DTarget(std::wstring& error);
        bool CreateAsteroid();
        bool TraceAsteroid(std::array<float, 12>& frame);
        void DrawAsteroid(float dpi, std::array<float, 12> frame);
        template <typename T>
        bool LoadShader(int resourceId, const wchar_t* label, Microsoft::WRL::ComPtr<T>& shader, std::wstring& error);

        Microsoft::WRL::ComPtr<ID3D11Device> device_;
        Microsoft::WRL::ComPtr<ID3D11DeviceContext> context_;
        Microsoft::WRL::ComPtr<IDXGISwapChain1> swapChain_;
        Microsoft::WRL::ComPtr<ID3D11Texture2D> backBuffer_;
        Microsoft::WRL::ComPtr<ID3D11RenderTargetView> backBufferRtv_;

        Microsoft::WRL::ComPtr<ID3D11VertexShader> starVS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> starPS_;
        Microsoft::WRL::ComPtr<ID3D11VertexShader> gasVS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> gasPS_;
        Microsoft::WRL::ComPtr<ID3D11VertexShader> fullscreenVS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> distancePS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> compositePS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> holeEmissionPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> holeBlurPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> bloomDownPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> bloomUpPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> finalPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> particleInterfacePS_;
        Microsoft::WRL::ComPtr<ID3D11VertexShader> menuVS_;
        bool menuWarmed_ = false;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> menuPS_;
        Microsoft::WRL::ComPtr<ID3D11VertexShader> expansionFieldVS_;
        Microsoft::WRL::ComPtr<ID3D11VertexShader> expansionVS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> expansionPS_;
        Microsoft::WRL::ComPtr<ID3D11PixelShader> expansionGrainPS_;
        Microsoft::WRL::ComPtr<ID3D11BlendState> menuBlend_;
        Microsoft::WRL::ComPtr<ID3D11ComputeShader> atlasCS_;
        Microsoft::WRL::ComPtr<ID3D11ComputeShader> cloudsCS_;

        Microsoft::WRL::ComPtr<ID3D11BlendState> additiveBlend_;
        Microsoft::WRL::ComPtr<ID3D11RasterizerState> rasterizer_;
        Microsoft::WRL::ComPtr<ID3D11SamplerState> linearSampler_;

        Microsoft::WRL::ComPtr<ID2D1Factory> d2dFactory_;
        Microsoft::WRL::ComPtr<IDWriteFactory> dwriteFactory_;
        Microsoft::WRL::ComPtr<IDWriteFontFileLoader> fontLoader_;
        Microsoft::WRL::ComPtr<IDWriteFontCollection> fontCollection_;
        Microsoft::WRL::ComPtr<ID2D1RenderTarget> d2dTarget_;
        Microsoft::WRL::ComPtr<ID3D11Texture2D> sceneCopy_;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> sceneCopyView_;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> menuLight_, portalSky_;
        float menuLightGain_ = 0;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> interfaceView_;
        Microsoft::WRL::ComPtr<ID3D11Buffer> interfaceConstants_;

        struct AsteroidPreview
        {
            Microsoft::WRL::ComPtr<ID3D11ComputeShader> seed;
            Microsoft::WRL::ComPtr<ID3D11VertexShader> vertex;
            Microsoft::WRL::ComPtr<ID3D11PixelShader> pixel;
            Microsoft::WRL::ComPtr<ID3D11Buffer> constants, links, readback;
            Microsoft::WRL::ComPtr<ID3D11UnorderedAccessView> output;
            Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> particles, image;
            Microsoft::WRL::ComPtr<ID3D11RenderTargetView> target;
            Microsoft::WRL::ComPtr<ID3D11DepthStencilView> depth;
            Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dustDepth;
            std::array<float, 12> previous{};
            bool unavailable = false;
        } asteroid_;

        Microsoft::WRL::ComPtr<ID3D11Texture2D> lightSample_;
        ULONGLONG nextLightSample_ = 0;
        bool lightPending_ = false;
        HWND window_ = nullptr;
        bool cpuRendering_ = false;
        uint32_t width_ = 0;
        uint32_t height_ = 0;
    };
}
