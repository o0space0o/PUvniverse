#include "Graphics.h"

#include "Memory budget.h"
#include "Resources.h"

#include <d2d1helper.h>
#include <dwrite_3.h>
#include <DirectXPackedVector.h>
#include <algorithm>
#include <cmath>
#include <memory>
#include <new>
#include <type_traits>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        // Both uploads must span the full buffer, including the three audio vectors.
        using InterfaceConstants = float[176];

        constexpr UINT asteroidWidth = 1024;
        constexpr UINT asteroidSide = 257;
        constexpr UINT asteroidFaces = 6;
        constexpr UINT asteroidSkin = asteroidFaces * asteroidSide * asteroidSide;
        constexpr UINT asteroidLinks = asteroidFaces * (asteroidSide - 1) * (2 * asteroidSide + 1);
        constexpr UINT asteroidCount = 527360;
        constexpr UINT asteroidStride = 12 * sizeof(float);
        static_assert(asteroidSkin == 396294 && asteroidCount % 64 == 0);

        struct RayVector
        {
            double x, y, z;
            RayVector operator-(RayVector v) const { return {x-v.x, y-v.y, z-v.z}; }
            double Dot(RayVector v) const { return x*v.x + y*v.y + z*v.z; }
            RayVector Cross(RayVector v) const { return {y*v.z-z*v.y, z*v.x-x*v.z, x*v.y-y*v.x}; }
        };

        std::wstring FormatError(const wchar_t* step, HRESULT hr)
        {
            wchar_t buffer[160];
            swprintf_s(buffer, L"%s failed (0x%08X).", step, static_cast<unsigned>(hr));
            return buffer;
        }

        bool ReadResource(int id, std::vector<uint8_t>& bytes)
        {
            const HMODULE module = GetModuleHandleW(nullptr);
            const HRSRC resource = FindResourceW(module, MAKEINTRESOURCEW(id), RT_RCDATA);
            if (!resource) return false;
            const HGLOBAL loaded = LoadResource(module, resource);
            if (!loaded) return false;
            const void* data = LockResource(loaded);
            const DWORD size = SizeofResource(module, resource);
            if (!data || size == 0) return false;
            bytes.assign(static_cast<const uint8_t*>(data), static_cast<const uint8_t*>(data) + size);
            return true;
        }
    }

    template <typename T>
    bool Graphics::LoadShader(int resourceId, const wchar_t* label, ComPtr<T>& shader, std::wstring& error)
    {
        std::vector<uint8_t> bytes;
        if (!ReadResource(resourceId, bytes))
        {
            error = L"Missing embedded shader: ";
            error += label;
            return false;
        }

        HRESULT hr = E_FAIL;
        if constexpr (std::is_same_v<T, ID3D11VertexShader>)
        {
            hr = device_->CreateVertexShader(bytes.data(), bytes.size(), nullptr, &shader);
        }
        else if constexpr (std::is_same_v<T, ID3D11PixelShader>)
        {
            hr = device_->CreatePixelShader(bytes.data(), bytes.size(), nullptr, &shader);
        }
        else if constexpr (std::is_same_v<T, ID3D11ComputeShader>)
        {
            hr = device_->CreateComputeShader(bytes.data(), bytes.size(), nullptr, &shader);
        }

        if (FAILED(hr))
        {
            error = FormatError(L"Create shader", hr);
            error += L" ";
            error += label;
            return false;
        }
        return true;
    }

    bool Graphics::Initialize(HWND window, uint32_t width, uint32_t height, bool cpuRendering, std::wstring& error)
    {
        window_ = window;
        width_ = width;
        height_ = height;
        cpuRendering_ = cpuRendering;

        UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
        const D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0 };
        D3D_FEATURE_LEVEL achieved = D3D_FEATURE_LEVEL_11_0;
        const auto driver = cpuRendering ? D3D_DRIVER_TYPE_WARP : D3D_DRIVER_TYPE_HARDWARE;
        HRESULT hr = D3D11CreateDevice(nullptr, driver, nullptr, flags, levels, 2,
            D3D11_SDK_VERSION, &device_, &achieved, &context_);
        if (FAILED(hr))
        {
            error = FormatError(L"Direct3D 11 device creation", hr);
            return false;
        }

        if (!window_)
        {
            // The movie worker owns an independent offscreen D3D device.
            D3D11_TEXTURE2D_DESC desc{};
            desc.Width=width; desc.Height=height;
            desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
            desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
            desc.BindFlags=D3D11_BIND_RENDER_TARGET;
            hr=device_->CreateTexture2D(&desc,nullptr,&backBuffer_);
            desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            if (SUCCEEDED(hr)) hr=device_->CreateTexture2D(&desc,nullptr,&sceneCopy_);
            if (SUCCEEDED(hr)) hr=device_->CreateShaderResourceView(sceneCopy_.Get(),nullptr,&sceneCopyView_);
            if (FAILED(hr)) {error=FormatError(L"4K buffer creation",hr);return false;}
        }
        else
        {
            ComPtr<IDXGIFactory2> factory;
            hr = CreateDXGIFactory1(IID_PPV_ARGS(&factory));
            if (FAILED(hr))
            {
                error = FormatError(L"DXGI factory creation", hr);
                return false;
            }

            DXGI_SWAP_CHAIN_DESC1 desc{};
            desc.Width = width_;
            desc.Height = height_;
            desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
            desc.SampleDesc.Count = 1;
            desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.BufferCount = 2;
            desc.Scaling = DXGI_SCALING_NONE;
            desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
            desc.AlphaMode = DXGI_ALPHA_MODE_IGNORE;

            hr = factory->CreateSwapChainForHwnd(device_.Get(), window_, &desc, nullptr, nullptr, &swapChain_);
            if (FAILED(hr))
            {
                error = FormatError(L"Swap chain creation", hr);
                return false;
            }
            factory->MakeWindowAssociation(window_, DXGI_MWA_NO_ALT_ENTER);

            // This swap chain is not waitable. Limit the render queue on
            // the DXGI device so the driver cannot queue several full frames.
            ComPtr<IDXGIDevice1> queue;
            if (SUCCEEDED(device_.As(&queue))) queue->SetMaximumFrameLatency(1);

            hr = swapChain_->GetBuffer(0, IID_PPV_ARGS(&backBuffer_));
            if (FAILED(hr)) { error = FormatError(L"Back buffer access", hr); return false; }
        }
        hr = device_->CreateRenderTargetView(backBuffer_.Get(), nullptr, &backBufferRtv_);
        if (FAILED(hr)) { error = FormatError(L"Back buffer view creation", hr); return false; }

        // Shaders are embedded as compiled bytecode, so startup has no dependency on source files.
        if (!LoadShader(IDR_SHADER_STAR_VS, L"StarVS", starVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_STAR_PS, L"StarPS", starPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_GAS_VS, L"GasVS", gasVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_GAS_PS, L"GasPS", gasPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_FULLSCREEN_VS, L"FullscreenVS", fullscreenVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_DISTANCE_PS, L"DistancePS", distancePS_, error)) return false;
        if (!LoadShader(IDR_SHADER_COMPOSITE_PS, L"CompositePS", compositePS_, error)) return false;
        if (!LoadShader(IDR_SHADER_HOLE_EMISSION_PS, L"HoleEmissionPS", holeEmissionPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_HOLE_BLUR_PS, L"HoleBlurPS", holeBlurPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_BLOOM_DOWN_PS, L"BloomDownPS", bloomDownPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_BLOOM_UP_PS, L"BloomUpPS", bloomUpPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_FINAL_PS, L"FinalPS", finalPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_ATLAS_CS, L"AtlasCS", atlasCS_, error)) return false;
        if (!LoadShader(IDR_SHADER_CLOUDS_CS, L"SeedClouds", cloudsCS_, error)) return false;
        if (!LoadShader(IDR_SHADER_PARTICLE_INTERFACE_PS, L"ParticleInterfacePS", particleInterfacePS_, error)) return false;
        if (!LoadShader(IDR_SHADER_MENU_VS, L"MenuVS", menuVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_MENU_PS, L"MenuPS", menuPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_EXPANSION_FIELD, L"ExpansionFieldVS", expansionFieldVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_EXPANSION_VS, L"ExpansionVS", expansionVS_, error)) return false;
        if (!LoadShader(IDR_SHADER_EXPANSION_PS, L"ExpansionPS", expansionPS_, error)) return false;
        if (!LoadShader(IDR_SHADER_EXPANSION_GRAIN, L"ExpansionGrainPS", expansionGrainPS_, error)) return false;

        D3D11_BUFFER_DESC interfaceDesc{};
        interfaceDesc.ByteWidth = sizeof(InterfaceConstants);
        interfaceDesc.Usage = D3D11_USAGE_DEFAULT;
        interfaceDesc.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        hr = device_->CreateBuffer(&interfaceDesc, nullptr, &interfaceConstants_);
        if (FAILED(hr)) { error = FormatError(L"Interface constants", hr); return false; }

        D3D11_BLEND_DESC blendDesc{};
        blendDesc.RenderTarget[0].BlendEnable = TRUE;
        blendDesc.RenderTarget[0].SrcBlend = D3D11_BLEND_ONE;
        blendDesc.RenderTarget[0].DestBlend = D3D11_BLEND_ONE;
        blendDesc.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
        blendDesc.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
        blendDesc.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_ONE;
        blendDesc.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
        blendDesc.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
        hr = device_->CreateBlendState(&blendDesc, &additiveBlend_);
        if (FAILED(hr)) { error = FormatError(L"Blend state creation", hr); return false; }
        blendDesc.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
        blendDesc.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
        hr = device_->CreateBlendState(&blendDesc, &menuBlend_);
        if (FAILED(hr)) { error = FormatError(L"Menu particle blending", hr); return false; }

        D3D11_RASTERIZER_DESC rasterDesc{};
        rasterDesc.FillMode = D3D11_FILL_SOLID;
        rasterDesc.CullMode = D3D11_CULL_NONE;
        rasterDesc.DepthClipEnable = FALSE;
        rasterDesc.MultisampleEnable = FALSE;
        rasterDesc.AntialiasedLineEnable = FALSE;
        hr = device_->CreateRasterizerState(&rasterDesc, &rasterizer_);
        if (FAILED(hr)) { error = FormatError(L"Rasterizer state creation", hr); return false; }

        D3D11_SAMPLER_DESC samplerDesc{};
        samplerDesc.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        samplerDesc.AddressU = D3D11_TEXTURE_ADDRESS_CLAMP;
        samplerDesc.AddressV = D3D11_TEXTURE_ADDRESS_CLAMP;
        samplerDesc.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        samplerDesc.ComparisonFunc = D3D11_COMPARISON_NEVER;
        samplerDesc.MinLOD = 0.0f;
        samplerDesc.MaxLOD = D3D11_FLOAT32_MAX;
        hr = device_->CreateSamplerState(&samplerDesc, &linearSampler_);
        if (FAILED(hr)) { error = FormatError(L"Sampler creation", hr); return false; }

        return !window_ || EnableInterface(error);
    }

    bool Graphics::EnableInterface(std::wstring& error)
    {
        if (d2dTarget_) return true;
        HRESULT hr = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, IID_PPV_ARGS(&d2dFactory_));
        if (FAILED(hr)) { error = FormatError(L"Direct2D factory creation", hr); return false; }
        hr = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), &dwriteFactory_);
        if (FAILED(hr)) { error = FormatError(L"DirectWrite factory creation", hr); return false; }

        // The variable typeface stays inside this process, including for 4K guide clips.
        // Its typographic family is Oxanium, while its legacy name is Oxanium ExtraLight.
        std::vector<uint8_t> font;
        if (!ReadResource(IDR_OXANIUM, font)) { error = L"Missing embedded Oxanium typeface."; return false; }
        ComPtr<IDWriteFactory6> factory;
        ComPtr<IDWriteInMemoryFontFileLoader> loader;
        ComPtr<IDWriteFontFile> file;
        ComPtr<IDWriteFontSetBuilder1> builder;
        ComPtr<IDWriteFontSet> set;
        ComPtr<IDWriteFontCollection2> collection;
        hr = dwriteFactory_.As(&factory);
        if (SUCCEEDED(hr)) hr = factory->CreateInMemoryFontFileLoader(&loader);
        if (SUCCEEDED(hr)) hr = factory->RegisterFontFileLoader(loader.Get());
        if (SUCCEEDED(hr)) {
            fontLoader_ = loader;
            hr = loader->CreateInMemoryFontFileReference(factory.Get(), font.data(), UINT32(font.size()), nullptr, &file);
        }
        if (SUCCEEDED(hr)) hr = factory->CreateFontSetBuilder(builder.GetAddressOf());
        if (SUCCEEDED(hr)) hr = builder->AddFontFile(file.Get());
        if (SUCCEEDED(hr)) hr = builder->CreateFontSet(&set);
        if (SUCCEEDED(hr)) hr = factory->CreateFontCollectionFromFontSet(set.Get(),
            DWRITE_FONT_FAMILY_MODEL_TYPOGRAPHIC, &collection);
        if (FAILED(hr)) { error = FormatError(L"Loading Oxanium", hr); return false; }
        fontCollection_ = collection;
        return CreateD2DTarget(error);
    }

    bool Graphics::CreateD2DTarget(std::wstring& error)
    {
        d2dTarget_.Reset();
        interfaceView_.Reset();
        // The offscreen encoder already owns a matching backdrop texture.
        if (window_ || !sceneCopyView_) {
            sceneCopyView_.Reset();
            sceneCopy_.Reset();
        }

        D3D11_TEXTURE2D_DESC desc{};
        backBuffer_->GetDesc(&desc);
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        ComPtr<ID3D11Texture2D> interfaceTexture;
        HRESULT hr = device_->CreateTexture2D(&desc, nullptr, &interfaceTexture);
        if (FAILED(hr)) { error = FormatError(L"Interface texture allocation", hr); return false; }
        hr = device_->CreateShaderResourceView(interfaceTexture.Get(), nullptr, &interfaceView_);
        if (FAILED(hr)) { error = FormatError(L"Interface texture view", hr); return false; }
        if (!sceneCopyView_) {
            desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
            hr = device_->CreateTexture2D(&desc, nullptr, &sceneCopy_);
            if (FAILED(hr)) { error = FormatError(L"Interface backdrop allocation", hr); return false; }
            hr = device_->CreateShaderResourceView(sceneCopy_.Get(), nullptr, &sceneCopyView_);
            if (FAILED(hr)) { error = FormatError(L"Interface backdrop view", hr); return false; }
        }

        ComPtr<IDXGISurface> surface;
        hr = interfaceTexture.As(&surface);
        if (FAILED(hr)) { error = FormatError(L"Direct2D surface access", hr); return false; }

        const D2D1_RENDER_TARGET_PROPERTIES properties = D2D1::RenderTargetProperties(
            D2D1_RENDER_TARGET_TYPE_DEFAULT,
            D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
            96.0f, 96.0f, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_FEATURE_LEVEL_DEFAULT);
        hr = d2dFactory_->CreateDxgiSurfaceRenderTarget(surface.Get(), &properties, &d2dTarget_);
        if (FAILED(hr)) { error = FormatError(L"Direct2D render target creation", hr); return false; }
        return true;
    }

    bool Graphics::Resize(uint32_t width, uint32_t height)
    {
        if (!swapChain_ || width == 0 || height == 0) return true;
        if (width == width_ && height == height_) return true;

        context_->OMSetRenderTargets(0, nullptr, nullptr);
        d2dTarget_.Reset();
        backBufferRtv_.Reset();
        backBuffer_.Reset();

        const HRESULT hr = swapChain_->ResizeBuffers(0, width, height, DXGI_FORMAT_UNKNOWN, 0);
        if (FAILED(hr)) return false;

        width_ = width;
        height_ = height;
        if (FAILED(swapChain_->GetBuffer(0, IID_PPV_ARGS(&backBuffer_)))) return false;
        if (FAILED(device_->CreateRenderTargetView(backBuffer_.Get(), nullptr, &backBufferRtv_))) return false;

        std::wstring error;
        return CreateD2DTarget(error);
    }

    HRESULT Graphics::Present(bool vsync)
    {
        return swapChain_->Present(vsync ? 1 : 0, 0);
    }

    void Graphics::SetMenuLighting(ID3D11ShaderResourceView* light, ID3D11ShaderResourceView* sky, float gain)
    {
        menuLight_ = light;
        portalSky_ = sky;
        menuLightGain_ = gain;
    }

    bool Graphics::CreateAsteroid()
    {
        // Budget the catalogue, color and depth surfaces, links and upload copy.
        if (!MemoryAvailable(48 * MiB)) return false;
        auto& rock = asteroid_;
        std::wstring error;
        if (!LoadShader(IDR_SHADER_ASTEROID_CS, L"AsteroidCS", rock.seed, error) ||
            !LoadShader(IDR_SHADER_ASTEROID_VS, L"AsteroidVS", rock.vertex, error) ||
            !LoadShader(IDR_SHADER_ASTEROID_PS, L"AsteroidPS", rock.pixel, error))
        {
            OutputDebugStringW(error.c_str());
            return false;
        }

        D3D11_BUFFER_DESC frame{};
        frame.ByteWidth = sizeof(rock.previous);
        frame.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        if (FAILED(device_->CreateBuffer(&frame, nullptr, &rock.constants))) return false;

        D3D11_BUFFER_DESC sites{};
        sites.StructureByteStride = asteroidStride;
        sites.ByteWidth = asteroidCount * sites.StructureByteStride;
        sites.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
        sites.MiscFlags = D3D11_RESOURCE_MISC_BUFFER_STRUCTURED;
        ComPtr<ID3D11Buffer> buffer;
        if (FAILED(device_->CreateBuffer(&sites, nullptr, &buffer)) ||
            FAILED(device_->CreateUnorderedAccessView(buffer.Get(), nullptr, &rock.output)) ||
            FAILED(device_->CreateShaderResourceView(buffer.Get(), nullptr, &rock.particles))) return false;

        // Adjacent rows form one strip. A cut at every row end also isolates
        // the six faces. All specimens and orientations reuse these links.
        {
            std::unique_ptr<UINT[]> indices(new (std::nothrow) UINT[asteroidLinks]);
            if (!indices) return false;
            UINT* next = indices.get();
            for (UINT face = 0; face < asteroidFaces; ++face)
                for (UINT y = 0; y + 1 < asteroidSide; ++y)
                {
                    const UINT start = (face * asteroidSide + y) * asteroidSide;
                    for (UINT x = 0; x < asteroidSide; ++x)
                    {
                        *next++ = start + x;
                        *next++ = start + x + asteroidSide;
                    }
                    *next++ = D3D11_32BIT_INDEX_STRIP_CUT_VALUE;
                }
            D3D11_BUFFER_DESC links{};
            links.ByteWidth = asteroidLinks * sizeof(UINT);
            links.Usage = D3D11_USAGE_IMMUTABLE;
            links.BindFlags = D3D11_BIND_INDEX_BUFFER;
            const D3D11_SUBRESOURCE_DATA data{ indices.get(), 0, 0 };
            if (FAILED(device_->CreateBuffer(&links, &data, &rock.links))) return false;
        }

        D3D11_TEXTURE2D_DESC surface{};
        surface.Width = surface.Height = asteroidWidth;
        surface.MipLevels = surface.ArraySize = surface.SampleDesc.Count = 1;
        surface.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        surface.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        ComPtr<ID3D11Texture2D> color, depth;
        if (FAILED(device_->CreateTexture2D(&surface, nullptr, &color)) ||
            FAILED(device_->CreateRenderTargetView(color.Get(), nullptr, &rock.target)) ||
            FAILED(device_->CreateShaderResourceView(color.Get(), nullptr, &rock.image))) return false;
        surface.Format = DXGI_FORMAT_D24_UNORM_S8_UINT;
        surface.BindFlags = D3D11_BIND_DEPTH_STENCIL;
        if (FAILED(device_->CreateTexture2D(&surface, nullptr, &depth)) ||
            FAILED(device_->CreateDepthStencilView(depth.Get(), nullptr, &rock.depth))) return false;
        D3D11_DEPTH_STENCIL_DESC loose{};
        loose.DepthEnable = TRUE;
        loose.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
        loose.DepthFunc = D3D11_COMPARISON_LESS;
        return SUCCEEDED(device_->CreateDepthStencilState(&loose, &rock.dustDepth));
    }

    bool Graphics::TraceAsteroid(std::array<float, 12>& frame)
    {
        // Read a single face at a time, only when a shot needs a new chord.
        auto& rock = asteroid_;
        constexpr UINT faceBytes = asteroidSide * asteroidSide * asteroidStride;
        if (!rock.readback)
        {
            if (!MemoryAvailable(faceBytes)) return false;
            D3D11_BUFFER_DESC desc{};
            desc.ByteWidth = faceBytes;
            desc.Usage = D3D11_USAGE_STAGING;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            if (FAILED(device_->CreateBuffer(&desc, nullptr, &rock.readback))) return false;
        }

        // Invert RockRotate in reverse order. The ray originates at the
        // center, so the first crossing is negative and the last positive.
        const double yaw = frame[4], pitch = frame[5];
        const double z = -.48 * std::sin(pitch) - .36 * std::cos(pitch);
        const double length = std::sqrt(.80*.80 + .48*.48 + .36*.36);
        const RayVector ray{(.80 * std::cos(yaw) - z * std::sin(yaw)) / length,
                            (.48 * std::cos(pitch) - .36 * std::sin(pitch)) / length,
                            (.80 * std::sin(yaw) + z * std::cos(yaw)) / length};
        const RayVector plane = std::abs(ray.x) > std::abs(ray.y) ?
            RayVector{-ray.z, 0, ray.x} : RayVector{0, ray.z, -ray.y};
        double entry = 0, exit = 0;
        const auto intersect = [&](RayVector a, RayVector b, RayVector c) {
            // Two-sided Möller–Trumbore on the exact index strip diagonal.
            const auto e = b-a, f = c-a, p = ray.Cross(f);
            const double det = e.Dot(p);
            if (std::abs(det) < 1e-14) return;
            const double u = -a.Dot(p) / det;
            if (u < -1e-8 || u > 1.0 + 1e-8) return;
            const auto q = e.Cross(a);
            const double v = ray.Dot(q) / det;
            if (v < -1e-8 || u+v > 1.0 + 1e-8) return;
            const double t = f.Dot(q) / det;
            entry = std::min(entry, t);
            exit = std::max(exit, t);
        };

        ComPtr<ID3D11Resource> sites;
        rock.particles->GetResource(&sites);
        for (UINT face = 0; face < asteroidFaces; ++face)
        {
            const D3D11_BOX box{face * faceBytes, 0, 0, (face+1) * faceBytes, 1, 1};
            context_->CopySubresourceRegion(rock.readback.Get(), 0, 0, 0, 0, sites.Get(), 0, &box);
            D3D11_MAPPED_SUBRESOURCE mapped{};
            if (FAILED(context_->Map(rock.readback.Get(), 0, D3D11_MAP_READ, 0, &mapped))) return false;
            const auto vertex = [&](UINT i) -> RayVector {
                const auto p = static_cast<const float*>(mapped.pData) + i * (asteroidStride / sizeof(float));
                return {p[0], p[1], p[2]};
            };
            for (UINT y = 0; y + 1 < asteroidSide; ++y)
            {
                auto a = vertex(y * asteroidSide), b = vertex((y+1) * asteroidSide);
                double sa = plane.Dot(a), sb = plane.Dot(b);
                for (UINT x = 1; x < asteroidSide; ++x)
                {
                    const UINT i = y * asteroidSide + x;
                    const auto c = vertex(i), d = vertex(i + asteroidSide);
                    const double sc = plane.Dot(c), sd = plane.Dot(d);
                    // Skip whole quads strictly on one side of the ray plane.
                    if (!(sa > 0 && sb > 0 && sc > 0 && sd > 0) &&
                        !(sa < 0 && sb < 0 && sc < 0 && sd < 0))
                    {
                        intersect(a, b, c);
                        intersect(c, b, d);
                    }
                    a = c; b = d; sa = sc; sb = sd;
                }
            }
            context_->Unmap(rock.readback.Get(), 0);
        }
        if (!(entry < 0 && exit > 0) || !std::isfinite(entry) || !std::isfinite(exit)) return false;
        frame[10] = float(entry);
        frame[11] = float(exit);
        return true;
    }

    void Graphics::DrawAsteroid(float dpi, std::array<float, 12> frame)
    {
        auto& rock = asteroid_;
        if (frame[2] <= 0.0f)
        {
            if (rock.target || rock.unavailable) rock = {};
            return;
        }
        if (rock.unavailable) return;
        if (!rock.target && !CreateAsteroid())
        {
            // Release any partial allocation. Retry only on the next opening.
            rock = {};
            rock.unavailable = true;
            return;
        }

        for (int i = 0; i < 3; ++i) frame[i] *= dpi;
        frame[8] = float(asteroidWidth);
        frame[9] = 0.f;
        const auto& last = rock.previous;
        const bool seed = last[2] == 0.0f || last[3] != frame[3];
        const bool poseChanged = seed || last[4] != frame[4] || last[5] != frame[5];
        frame[10] = poseChanged ? 0.f : last[10];
        frame[11] = poseChanged ? 0.f : last[11];
        if (frame == last) return;
        const bool project = poseChanged || last[7] != frame[7];
        ID3D11Buffer* constants = rock.constants.Get();
        ID3D11Buffer* empty = nullptr;
        if (seed)
        {
            context_->UpdateSubresource(constants, 0, nullptr, frame.data(), 0, 0);
            ID3D11UnorderedAccessView* output = rock.output.Get();
            context_->CSSetShader(rock.seed.Get(), nullptr, 0);
            context_->CSSetConstantBuffers(4, 1, &constants);
            context_->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
            context_->Dispatch(asteroidCount / 64, 1, 1);
            output = nullptr;
            context_->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
            context_->CSSetConstantBuffers(4, 1, &empty);
            context_->CSSetShader(nullptr, nullptr, 0);
        }
        const bool trace = frame[7] >= 0.f && frame[10] >= 0.f;
        if (trace && !TraceAsteroid(frame))
        {
            rock = {};
            rock.unavailable = true;
            return;
        }
        rock.previous = frame;
        if (!seed || trace) context_->UpdateSubresource(constants, 0, nullptr, frame.data(), 0, 0);
        // Position, zoom and opacity only affect the final interface composite.
        if (!project) return;
        const D3D11_VIEWPORT viewport{ 0, 0, frame[8], frame[8], 0, 1 };
        context_->RSSetViewports(1, &viewport);
        context_->RSSetState(rasterizer_.Get());
        context_->IASetInputLayout(nullptr);
        context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
        const float transparent[4]{};
        ID3D11RenderTargetView* target = rock.target.Get();
        context_->ClearRenderTargetView(target, transparent);
        context_->ClearDepthStencilView(rock.depth.Get(), D3D11_CLEAR_DEPTH, 1, 0);
        context_->OMSetRenderTargets(1, &target, rock.depth.Get());
        context_->OMSetDepthStencilState(nullptr, 0); // Default LESS with depth writes.
        context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
        ID3D11ShaderResourceView* particles = rock.particles.Get();
        context_->VSSetShader(rock.vertex.Get(), nullptr, 0);
        context_->VSSetShaderResources(0, 1, &particles);
        context_->VSSetConstantBuffers(4, 1, &constants);
        context_->PSSetShader(rock.pixel.Get(), nullptr, 0);
        context_->PSSetConstantBuffers(4, 1, &constants);
        // Keep only the nearest connected surface, including during recovery.
        // Its premultiplied opacity is applied once in the scene composite.
        if (frame[7] < 1.65f || frame[7] > 2.78f)
        {
            context_->IASetIndexBuffer(rock.links.Get(), DXGI_FORMAT_R32_UINT, 0);
            context_->DrawIndexed(asteroidLinks, 0, 0);
            context_->IASetIndexBuffer(nullptr, DXGI_FORMAT_R32_UINT, 0);
        }
        if (frame[7] >= .30f && frame[7] <= 2.78f)
        {
            // Detached stones share the depth surface with the intact body.
            frame[9] = 1.f;
            context_->UpdateSubresource(constants, 0, nullptr, frame.data(), 0, 0);
            context_->DrawInstanced(4, asteroidCount, 0, 0);

            // Fine debris blends over both solids and never occludes other dust.
            frame[9] = 2.f;
            context_->UpdateSubresource(constants, 0, nullptr, frame.data(), 0, 0);
            context_->OMSetDepthStencilState(rock.dustDepth.Get(), 0);
            context_->OMSetBlendState(menuBlend_.Get(), nullptr, 0xffffffff);
            context_->DrawInstanced(4, asteroidCount, 0, 0);
            context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
            context_->OMSetDepthStencilState(nullptr, 0);
        }
        particles = nullptr;
        context_->VSSetShaderResources(0, 1, &particles);
        context_->VSSetConstantBuffers(4, 1, &empty);
        context_->OMSetRenderTargets(0, nullptr, nullptr);
    }

    void Graphics::DrawParticleInterface(float dpi, float time, const MenuTravel& menu, const D2D1_RECT_F& electron,
        const std::array<float, 16>& electronFrame, float opacity)
    {
        DrawAsteroid(dpi, menu.asteroid);
        InterfaceConstants constants = {
            static_cast<float>(width_), static_cast<float>(height_), dpi, time,
            std::round(menu.bounds.left * dpi), std::round(menu.bounds.top * dpi),
            std::round(menu.bounds.right * dpi), std::round(menu.bounds.bottom * dpi),
            menu.icon.x, menu.icon.y, menu.progress, menu.chillzone ? 1.0f : 0.0f,
            menu.video.rect.left, menu.video.rect.top, menu.video.rect.right, menu.video.rect.bottom,
            menu.video.radiusX, menu.video.radiusY, menuLightGain_, portalSky_ ? 1.0f : 0.0f,
            electron.left * dpi, electron.top * dpi, electron.right * dpi, electron.bottom * dpi
        };
        for (int i = 0; i < 3; ++i)
        {
            const auto& p = menu.portals[i];
            const auto& page = menu.pages[i];
            std::memcpy(constants + 160 + i * 4, &page, 4 * sizeof(float));
            constants[172+i] = page.count;
            float* row = constants + 40 + i * 4;
            row[0] = p.x; row[1] = p.y; row[2] = p.stride; row[3] = p.hot;
            if (p.phase != 0)
            {
                row[12] = std::round(p.bounds.left * dpi);
                row[13] = std::round(p.bounds.top * dpi);
                row[14] = std::round(p.bounds.right * dpi);
                row[15] = std::round(p.bounds.bottom * dpi);
            }
        }
        // Prime the particle point-list pipeline during startup. One cell just
        // outside the frame reads transparent ink and cannot cover any controls.
        if (!menuWarmed_ && menu.progress <= 0.f) {
            constants[4] = constants[0];
            constants[5] = constants[1];
            constants[6] = constants[4] + 1.f;
            constants[7] = constants[5] + 1.f;
        }
        constants[175] = opacity;
        std::memcpy(constants + 64, menu.tiles, sizeof menu.tiles);
        std::memcpy(constants + 112, menu.fixedViews, sizeof menu.fixedViews);
        for (size_t i = 0; i < electronFrame.size(); ++i) constants[24 + i] = electronFrame[i];
        context_->UpdateSubresource(interfaceConstants_.Get(), 0, nullptr, constants, 0, 0);

        ID3D11RenderTargetView* target = backBufferRtv_.Get();
        ID3D11ShaderResourceView* sources[] = { interfaceView_.Get(), sceneCopyView_.Get(), menuLight_.Get(),
            portalSky_.Get(), asteroid_.image.Get() };
        ID3D11Buffer* buffers[] = { interfaceConstants_.Get(), asteroid_.constants.Get() };
        ID3D11Buffer* buffer = buffers[0];
        ID3D11SamplerState* sampler = linearSampler_.Get();
        const D3D11_VIEWPORT viewport{ 0.0f, 0.0f, constants[0], constants[1], 0.0f, 1.0f };
        context_->RSSetViewports(1, &viewport);
        context_->RSSetState(rasterizer_.Get());
        context_->IASetInputLayout(nullptr);
        context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context_->OMSetRenderTargets(1, &target, nullptr);
        context_->VSSetShader(fullscreenVS_.Get(), nullptr, 0);
        context_->PSSetShader(particleInterfacePS_.Get(), nullptr, 0);
        context_->PSSetShaderResources(0, 5, sources);
        context_->PSSetSamplers(0, 1, &sampler);
        context_->PSSetConstantBuffers(3, 2, buffers);
        context_->Draw(3, 0);

        ID3D11ShaderResourceView* nullSources[5]{};
        ID3D11Buffer* empty = nullptr;
        context_->PSSetConstantBuffers(4, 1, &empty);
        for (int pass = -1; pass < 3; ++pass)
        {
            if (pass < 0 && menu.progress <= 0.0f && menuWarmed_) continue;
            if (pass >= 0)
            {
                const auto& p = menu.portals[pass];
                if (p.phase == 0) continue;
                std::copy_n(constants + 52 + 4 * pass, 4, constants + 4);
                constants[8] = p.well; constants[9] = p.wellY ? p.wellY : p.y;
                constants[10] = p.phase; constants[11] = p.direction * 2;
                context_->UpdateSubresource(buffer, 0, nullptr, constants, 0, 0);
            }
            if (constants[6] <= constants[4] || constants[7] <= constants[5]) continue;
            context_->OMSetBlendState(menuBlend_.Get(), nullptr, 0xffffffff);
            context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_POINTLIST);
            context_->VSSetShader(menuVS_.Get(), nullptr, 0);
            context_->VSSetShaderResources(0, 1, sources);
            context_->VSSetConstantBuffers(3, 1, &buffer);
            context_->PSSetShader(menuPS_.Get(), nullptr, 0);
            context_->Draw(static_cast<UINT>((constants[6] - constants[4]) * (constants[7] - constants[5])), 0);
            menuWarmed_ = true;
            context_->VSSetShaderResources(0, 1, nullSources);
            context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
        }
        context_->PSSetShaderResources(0, 5, nullSources);
        context_->OMSetRenderTargets(0, nullptr, nullptr);
    }

    // Sample the small existing bloom target, never the full window. Copy
    // asynchronously and skip busy frames instead of making Present wait.
    std::wstring Graphics::GameLight(bool opening)
    {
        if (opening) {
            // A parked overlay can belong to a different flight or palette.
            lightPending_ = false;
            nextLightSample_ = 0;
        }
        if (!menuLight_) return {};
        const auto now = GetTickCount64();
        if (now < nextLightSample_) return {};
        ComPtr<ID3D11Resource> source;
        menuLight_->GetResource(&source);
        ComPtr<ID3D11Texture2D> texture;
        if (FAILED(source.As(&texture))) return {};
        D3D11_TEXTURE2D_DESC desc{}, previous{};
        texture->GetDesc(&desc);
        if (desc.Format != DXGI_FORMAT_R16G16B16A16_FLOAT) return {};
        if (lightSample_) lightSample_->GetDesc(&previous);
        if (!lightSample_ || previous.Width != desc.Width || previous.Height != desc.Height) {
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = desc.MiscFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            lightPending_ = false;
            if (FAILED(device_->CreateTexture2D(&desc, nullptr, lightSample_.ReleaseAndGetAddressOf()))) return {};
        }
        std::wstring rgb;
        if (lightPending_) {
            D3D11_MAPPED_SUBRESOURCE map{};
            if (FAILED(context_->Map(lightSample_.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &map))) return {};
            constexpr wchar_t hex[] = L"0123456789abcdef";
            rgb.reserve(24*14*6);
            for (UINT y=0; y<14; ++y) {
                const auto row = static_cast<const BYTE*>(map.pData) + ((2*y+1)*desc.Height/28)*map.RowPitch;
                for (UINT x=0; x<24; ++x) {
                    const auto pixel = reinterpret_cast<const uint16_t*>(row) + ((2*x+1)*desc.Width/48)*4;
                    for (int c=0; c<3; ++c) {
                        const float value = DirectX::PackedVector::XMConvertHalfToFloat(pixel[c]) * menuLightGain_;
                        const int v = std::isfinite(value) ? int(255.f * std::sqrt(std::clamp(value,0.f,1.f))+.5f) : 0;
                        rgb += hex[v>>4];
                        rgb += hex[v&15];
                    }
                }
            }
            context_->Unmap(lightSample_.Get(), 0);
            nextLightSample_ = now + 120;
        }
        context_->CopyResource(lightSample_.Get(), texture.Get());
        lightPending_ = true;
        return rgb;
    }

    void Graphics::CaptureFrame()
    {
        context_->CopyResource(sceneCopy_.Get(), backBuffer_.Get());
    }

    void Graphics::DrawExpansion(float progress, bool quiet, float chargeTime, bool capture)
    {
        if (capture) CaptureFrame(); // Reuse the backdrop texture after the interface is composed.
        const float spacing = std::max(2.0f, std::ceil(std::sqrt(width_ * float(height_) / 380000.0f)));
        const InterfaceConstants constants = { float(width_), float(height_), progress, quiet ? -spacing : spacing, chargeTime };
        context_->UpdateSubresource(interfaceConstants_.Get(), 0, nullptr, constants, 0, 0);
        ID3D11RenderTargetView* target = backBufferRtv_.Get();
        ID3D11ShaderResourceView* space = sceneCopyView_.Get();
        ID3D11Buffer* buffer = interfaceConstants_.Get();
        ID3D11SamplerState* sampler = linearSampler_.Get();
        context_->OMSetRenderTargets(1, &target, nullptr);
        context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context_->VSSetShader(expansionFieldVS_.Get(), nullptr, 0);
        context_->VSSetShaderResources(0, 1, &space);
        context_->VSSetSamplers(0, 1, &sampler);
        context_->VSSetConstantBuffers(3, 1, &buffer);
        context_->PSSetShader(expansionPS_.Get(), nullptr, 0);
        context_->PSSetShaderResources(0, 1, &space);
        context_->PSSetSamplers(0, 1, &sampler);
        context_->PSSetConstantBuffers(3, 1, &buffer);
        context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
        context_->Draw(3, 0);
        if (!quiet && progress > 0.097f && progress < 0.78125f)
        {
            context_->OMSetBlendState(additiveBlend_.Get(), nullptr, 0xffffffff);
            const bool streaks = progress < 0.53125f;
            context_->IASetPrimitiveTopology(streaks ? D3D11_PRIMITIVE_TOPOLOGY_LINELIST : D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
            context_->VSSetShader(expansionVS_.Get(), nullptr, 0);
            context_->PSSetShader(expansionGrainPS_.Get(), nullptr, 0);
            const UINT count = static_cast<UINT>(std::ceil(width_ / spacing) * std::ceil(height_ / spacing));
            context_->DrawInstanced(streaks ? 2 : 4, count, 0, 0);
        }
        context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
        ID3D11ShaderResourceView* empty = nullptr;
        context_->VSSetShaderResources(0, 1, &empty);
        context_->PSSetShaderResources(0, 1, &empty);
        context_->OMSetRenderTargets(0, nullptr, nullptr);
    }

    void Graphics::Shutdown()
    {
        lightSample_.Reset();
        lightPending_ = false;
        nextLightSample_ = 0;
        asteroid_ = {};
        expansionGrainPS_.Reset();
        expansionPS_.Reset();
        expansionVS_.Reset();
        expansionFieldVS_.Reset();
        menuBlend_.Reset();
        menuPS_.Reset();
        menuVS_.Reset();
        menuWarmed_ = false;
        d2dTarget_.Reset();
        interfaceView_.Reset();
        interfaceConstants_.Reset();
        sceneCopyView_.Reset();
        sceneCopy_.Reset();
        SetMenuLighting(nullptr, nullptr, 0);
        fontCollection_.Reset();
        if (fontLoader_) dwriteFactory_->UnregisterFontFileLoader(fontLoader_.Get());
        fontLoader_.Reset();
        dwriteFactory_.Reset();
        d2dFactory_.Reset();
        linearSampler_.Reset();
        rasterizer_.Reset();
        additiveBlend_.Reset();
        cloudsCS_.Reset();
        atlasCS_.Reset();
        finalPS_.Reset();
        particleInterfacePS_.Reset();
        bloomUpPS_.Reset();
        bloomDownPS_.Reset();
        compositePS_.Reset();
        holeEmissionPS_.Reset();
        holeBlurPS_.Reset();
        distancePS_.Reset();
        fullscreenVS_.Reset();
        gasPS_.Reset();
        gasVS_.Reset();
        starPS_.Reset();
        starVS_.Reset();
        backBufferRtv_.Reset();
        backBuffer_.Reset();
        swapChain_.Reset();
        if (context_) context_->ClearState();
        context_.Reset();
        device_.Reset();
    }
}
