#include "Renderer.h"

#include <DirectXMath.h>
#include <knownfolders.h>
#include <shlobj.h>
#include <wincodec.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <type_traits>

using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr int kBloomDownCount = 5;
        constexpr int kBloomUpCount = 4;
        constexpr int kAtlasSize = 512;
        constexpr float kVolumeExposure = 0.10f;
        constexpr float kDustAbsorption = 1.60f;
        constexpr float kSharpen = 0.20f;
        constexpr float kVignette = 0.28f;
        constexpr uint32_t kMeteorSlots = 144; // Keep in sync with Renderer.js.

        std::wstring FormatError(const wchar_t* step, HRESULT hr)
        {
            wchar_t buffer[160];
            swprintf_s(buffer, L"%s failed (0x%08X).", step, static_cast<unsigned>(hr));
            return buffer;
        }

        std::wstring JoinPath(const std::wstring& left, const std::wstring& right)
        {
            if (!left.empty() && (left.back() == L'\\' || left.back() == L'/')) return left + right;
            return left + L"\\" + right;
        }

        bool SavePng(const std::wstring& path, uint8_t* pixels, uint32_t width, uint32_t height, uint32_t sourcePitch, std::wstring& error)
        {
            ComPtr<IWICImagingFactory> factory;
            HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
            if (FAILED(hr)) { error = FormatError(L"Image encoder creation", hr); return false; }

            ComPtr<IWICStream> stream;
            hr = factory->CreateStream(&stream);
            if (SUCCEEDED(hr)) hr = stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE);
            if (FAILED(hr)) { error = FormatError(L"Image file creation", hr); return false; }

            ComPtr<IWICBitmapEncoder> encoder;
            hr = factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder);
            if (SUCCEEDED(hr)) hr = encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache);
            ComPtr<IWICBitmapFrameEncode> frame;
            if (SUCCEEDED(hr)) hr = encoder->CreateNewFrame(&frame, nullptr);
            if (SUCCEEDED(hr)) hr = frame->Initialize(nullptr);
            if (SUCCEEDED(hr)) hr = frame->SetSize(width, height);
            WICPixelFormatGUID pixelFormat = GUID_WICPixelFormat32bppBGRA;
            if (SUCCEEDED(hr)) hr = frame->SetPixelFormat(&pixelFormat);
            if (FAILED(hr)) { error = FormatError(L"PNG frame setup", hr); return false; }

            // WIC accepts the native D3D row pitch, including alignment padding.
            hr = frame->WritePixels(height, sourcePitch, sourcePitch * height, pixels);
            if (SUCCEEDED(hr)) hr = frame->Commit();
            if (SUCCEEDED(hr)) hr = encoder->Commit();
            if (FAILED(hr)) { error = FormatError(L"PNG encoding", hr); return false; }
            return true;
        }
    }

    bool Renderer::Initialize(Graphics& graphics, std::wstring& error)
    {
        graphics_ = &graphics;
        if (!CreateAtlas(graphics, error)) return false;
        if (!CreateCloudBuffer(graphics, error)) return false;
        if (!CreateConstantBuffers(graphics, error)) return false;
        return true;
    }

    bool Renderer::CreateAtlas(Graphics& graphics, std::wstring& error)
    {
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = kAtlasSize;
        desc.Height = kAtlasSize;
        desc.MipLevels = 1;
        desc.ArraySize = 1;
        desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.SampleDesc.Count = 1;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;

        HRESULT hr = graphics.Device()->CreateTexture2D(&desc, nullptr, &atlasTexture_);
        if (FAILED(hr)) { error = FormatError(L"Sprite atlas allocation", hr); return false; }
        hr = graphics.Device()->CreateShaderResourceView(atlasTexture_.Get(), nullptr, &atlasSrv_);
        if (FAILED(hr)) { error = FormatError(L"Sprite atlas view", hr); return false; }
        ComPtr<ID3D11UnorderedAccessView> uav;
        hr = graphics.Device()->CreateUnorderedAccessView(atlasTexture_.Get(), nullptr, &uav);
        if (FAILED(hr)) { error = FormatError(L"Sprite atlas output view", hr); return false; }

        ID3D11DeviceContext* context = graphics.Context();
        ID3D11UnorderedAccessView* uavs[1] = { uav.Get() };
        context->CSSetShader(graphics.AtlasCS(), nullptr, 0);
        context->CSSetUnorderedAccessViews(0, 1, uavs, nullptr);
        context->Dispatch(kAtlasSize / 8, kAtlasSize / 8, 1);
        ID3D11UnorderedAccessView* nullUav[1] = { nullptr };
        context->CSSetUnorderedAccessViews(0, 1, nullUav, nullptr);
        context->CSSetShader(nullptr, nullptr, 0);
        return true;
    }

    bool Renderer::CreateCloudBuffer(Graphics& graphics, std::wstring& error)
    {
        // Each site holds three float4s: geometry, palette weights and light/dust data.
        D3D11_BUFFER_DESC desc{};
        desc.StructureByteStride = 12 * sizeof(float);
        desc.ByteWidth = kGasCellCount * GetQualityProfile(Quality::astronomical).gasPerCell * desc.StructureByteStride;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
        desc.MiscFlags = D3D11_RESOURCE_MISC_BUFFER_STRUCTURED;
        ComPtr<ID3D11Buffer> sites;
        HRESULT hr = graphics.Device()->CreateBuffer(&desc, nullptr, &sites);
        if (FAILED(hr)) { error = FormatError(L"Cloud storage", hr); return false; }
        hr = graphics.Device()->CreateShaderResourceView(sites.Get(), nullptr, &cloudSites_);
        if (FAILED(hr)) { error = FormatError(L"Cloud particle view", hr); return false; }
        hr = graphics.Device()->CreateUnorderedAccessView(sites.Get(), nullptr, &cloudOutput_);
        if (FAILED(hr)) { error = FormatError(L"Cloud particle output", hr); return false; }
        return true;
    }

    void Renderer::ResetClouds()
    {
        cloudAnchor_ = kStartPosition;
        cloudQuality_ = Quality::count;
    }

    void Renderer::PrepareClouds(const Settings& settings, const Camera& camera, float time, FrameConstants& constants)
    {
        const double dx = camera.position.x - kStartPosition.x;
        const double dy = camera.position.y - kStartPosition.y;
        const double dz = camera.position.z - kStartPosition.z;
        const double distance2 = dx * dx + dy * dy + dz * dz;

        // Near the origin the view translates with the camera. At longer ranges
        // the remaining travel rolls the surrounding strata past the observer.
        // A bounded translation gives depth while strata drift on different axes.
        constexpr double slopes[][2] = {
            { -0.48, 0.29 }, { 0.51, 0.18 }, { 0.30, -0.42 },
            { -0.27, -0.25 }, { 0.14, 0.32 }, { -0.04, 0.04 }, { 0.02, -0.08 }
        };
        static_assert(std::size(slopes) == std::extent_v<decltype(constants.cloudFrames)>);
        for (size_t layer = 0; layer < std::size(slopes); ++layer)
        {
            const double radius = layer == 6 ? 1180.0 : 270.0 + 140.0 * layer;
            const double limit = 0.26 * radius;
            const double fraction = limit / std::sqrt(distance2 + limit * limit);
            const double roll = 0.70 * (1.0 - fraction) / radius;
            const double wind = (0.50 + 0.045 * layer) * time / std::sqrt(radius);
            const double phase = layer * 1.73;
            const double pitch = (dy + slopes[layer][1] * dz) * roll + 0.13 * std::sin(wind + phase);
            const double yaw = -(dx + slopes[layer][0] * dz) * roll + 0.16 * std::sin(0.91 * wind - phase);
            const double bank = (dx * slopes[layer][1] - dy * slopes[layer][0]) * roll * 0.25 +
                0.08 * std::sin(0.68 * wind + 1.7 * phase);
            DirectX::XMFLOAT3X4 frame;
            DirectX::XMStoreFloat3x4(&frame, DirectX::XMMatrixRotationRollPitchYaw(
                static_cast<float>(std::remainder(pitch, DirectX::XM_2PI)),
                static_cast<float>(std::remainder(yaw, DirectX::XM_2PI)),
                static_cast<float>(std::remainder(bank, DirectX::XM_2PI))));
            frame._14 = static_cast<float>(-dx * fraction);
            frame._24 = static_cast<float>(-dy * fraction);
            frame._34 = static_cast<float>(-dz * fraction);
            std::memcpy(constants.cloudFrames[layer], &frame, sizeof(frame));
        }

        const double ax = camera.position.x - cloudAnchor_.x;
        const double ay = camera.position.y - cloudAnchor_.y;
        const double az = camera.position.z - cloudAnchor_.z;
        constexpr double travel = 2.0 * kCellSize;
        const bool advanced = ax * ax + ay * ay + az * az >= travel * travel;
        const bool initialize = cloudQuality_ != settings.quality;
        if (advanced)
        {
            cloudAnchor_ = {
                kStartPosition.x + kCellSize * std::round(dx / kCellSize),
                kStartPosition.y + kCellSize * std::round(dy / kCellSize),
                kStartPosition.z + kCellSize * std::round(dz / kCellSize)
            };
        }

        auto fieldOffset = [](double offset) {
            return static_cast<float>(std::remainder(offset / kCellSize, 8192.0));
        };
        constants.cloudOffset[0] += fieldOffset(cloudAnchor_.x - kStartPosition.x);
        constants.cloudOffset[1] += fieldOffset(cloudAnchor_.y - kStartPosition.y);
        constants.cloudOffset[2] += fieldOffset(cloudAnchor_.z - kStartPosition.z);
        constants.cloudOffset[3] = initialize ? 1.0f : 0.0f;
        UpdateConstantBuffer(frameBuffer_.Get(), &constants, sizeof(constants));
        if (!initialize && !advanced) return;

        ID3D11DeviceContext* context = graphics_->Context();
        ID3D11Buffer* buffer = frameBuffer_.Get();
        ID3D11UnorderedAccessView* output = cloudOutput_.Get();
        context->CSSetConstantBuffers(0, 1, &buffer);
        context->CSSetShader(graphics_->CloudsCS(), nullptr, 0);
        context->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
        const UINT count = kGasCellCount * GetQualityProfile(settings.quality).gasPerCell;
        context->Dispatch((count + 63) / 64, 1, 1);
        output = nullptr;
        context->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
        context->CSSetShader(nullptr, nullptr, 0);
        cloudQuality_ = settings.quality;
    }

    bool Renderer::CreateConstantBuffers(Graphics& graphics, std::wstring& error)
    {
        auto create = [&](size_t bytes, ComPtr<ID3D11Buffer>& buffer, const wchar_t* label) -> bool
        {
            D3D11_BUFFER_DESC desc{};
            desc.ByteWidth = static_cast<UINT>((bytes + 15) & ~size_t(15));
            desc.Usage = D3D11_USAGE_DYNAMIC;
            desc.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
            const HRESULT hr = graphics.Device()->CreateBuffer(&desc, nullptr, &buffer);
            if (FAILED(hr))
            {
                error = FormatError(label, hr);
                return false;
            }
            return true;
        };

        if (!create(sizeof(FrameConstants), frameBuffer_, L"Frame constant buffer")) return false;
        if (!create(sizeof(PostConstants), postBuffer_, L"Post constant buffer")) return false;
        if (!create(sizeof(BloomConstants), bloomBuffer_, L"Bloom constant buffer")) return false;
        return true;
    }

    bool Renderer::CreateTarget(uint32_t width, uint32_t height, DXGI_FORMAT format, bool shaderResource, Target2D& target)
    {
        target = {};
        target.width = width;
        target.height = height;

        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = width;
        desc.Height = height;
        desc.MipLevels = 1;
        desc.ArraySize = 1;
        desc.Format = format;
        desc.SampleDesc.Count = 1;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | (shaderResource ? D3D11_BIND_SHADER_RESOURCE : 0);

        if (FAILED(graphics_->Device()->CreateTexture2D(&desc, nullptr, &target.texture))) return false;
        if (FAILED(graphics_->Device()->CreateRenderTargetView(target.texture.Get(), nullptr, &target.rtv))) return false;
        if (shaderResource && FAILED(graphics_->Device()->CreateShaderResourceView(target.texture.Get(), nullptr, &target.srv))) return false;
        return true;
    }

    void Renderer::ReleaseSceneTargets(SceneTargets& targets)
    {
        targets = {};
    }

    bool Renderer::CreateSceneTargets(Graphics& graphics, uint32_t width, uint32_t height, float volumeScale, SceneTargets& targets, std::wstring& error)
    {
        targets = {};
        targets.width = width;
        targets.height = height;
        targets.volumeWidth = std::max(64u, static_cast<uint32_t>(width * volumeScale + 0.5f));
        targets.volumeHeight = std::max(64u, static_cast<uint32_t>(height * volumeScale + 0.5f));

        if (!CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.stars))
        {
            error = L"Star layer allocation failed.";
            return false;
        }
        if (!CreateTarget(targets.volumeWidth, targets.volumeHeight, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.volume))
        {
            error = L"Volume layer allocation failed.";
            return false;
        }
        if (!CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.scene))
        {
            error = L"Scene layer allocation failed.";
            return false;
        }
        constexpr uint32_t holeHeight = 64;
        constexpr uint32_t holeWidth = kSystemSlots * holeHeight;
        if (!CreateTarget(holeWidth, holeHeight, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.holeA) ||
            !CreateTarget(holeWidth, holeHeight, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.holeB))
        {
            error = L"Black hole lensing layer allocation failed.";
            return false;
        }

        uint32_t bw = std::max(8u, width / 2);
        uint32_t bh = std::max(8u, height / 2);
        for (int i = 0; i < kBloomDownCount; ++i)
        {
            if (!CreateTarget(bw, bh, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.bloomDown[i]))
            {
                error = L"Bloom layer allocation failed.";
                return false;
            }
            if (i < kBloomUpCount && !CreateTarget(bw, bh, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.bloomUp[i]))
            {
                error = L"Bloom composite layer allocation failed.";
                return false;
            }
            bw = std::max(8u, bw / 2);
            bh = std::max(8u, bh / 2);
        }
        return true;
    }

    bool Renderer::EnsureWindowTargets(Graphics& graphics, const Settings& settings, std::wstring& error)
    {
        const float volumeScale = GetQualityProfile(settings.quality).volumeScale;
        if (windowTargetsValid_ && windowTargets_.width == graphics.Width() && windowTargets_.height == graphics.Height() &&
            std::abs(windowVolumeScale_ - volumeScale) < 0.001f)
        {
            return true;
        }

        graphics.SetMenuLighting(nullptr, nullptr, 0);
        ReleaseSceneTargets(windowTargets_);
        windowTargetsValid_ = false;
        if (!CreateSceneTargets(graphics, graphics.Width(), graphics.Height(), volumeScale, windowTargets_, error)) return false;
        windowVolumeScale_ = volumeScale;
        windowTargetsValid_ = true;
        return true;
    }

    void Renderer::BuildFrameConstants(const Settings& settings, const Camera& camera, const Universe& universe, float universeTime,
        float pixelScale, uint32_t viewportWidth, uint32_t viewportHeight, FrameConstants& constants) const
    {
        std::memset(&constants, 0, sizeof(constants));
        const QualityProfile& profile = GetQualityProfile(settings.quality);
        const PaletteSet& palette = universe.ActivePalette();
        const float aspect = static_cast<float>(viewportWidth) / static_cast<float>(std::max(viewportHeight, 1u));
        const float fovRadians = settings.fieldOfView * 0.01745329252f;
        // The sensor radius is tan(theta / 2) for a ray theta off axis.
        const float projScaleY = 1.0f / std::tan(fovRadians * 0.25f);

        // Keep the material's rest coordinates independent of the viewpoint.
        constants.cloudCenter[0] = static_cast<float>(kStartPosition.x / kCellSize);
        constants.cloudCenter[1] = static_cast<float>(kStartPosition.y / kCellSize);
        constants.cloudCenter[2] = static_cast<float>(kStartPosition.z / kCellSize);
        constants.cloudCenter[3] = universeTime;
        const auto origin = universe.CloudOrigin();
        constants.cloudOffset[0] = origin.x;
        constants.cloudOffset[1] = origin.y;
        constants.cloudOffset[2] = origin.z;
        const double position[] = { camera.position.x, camera.position.y, camera.position.z };
        constexpr float periods[] = { 8200.0f, 4600.0f, 2800.0f };
        // Keep the 24-bit star tile keys in the unused fourth palette channels.
        // Work in double precision until the camera is relative to each tile.
        constexpr uint32_t tileStride[] = { 73856093u, 19349663u, 83492791u };
        for (int layer = 0; layer < 3; ++layer)
        {
            uint32_t key = 0;
            for (int axis = 0; axis < 3; ++axis)
            {
                const double tile = std::floor(position[axis] / periods[layer] + 0.5);
                constants.starOffset[layer][axis] = static_cast<float>(position[axis] - tile * periods[layer]);
                key += static_cast<uint32_t>(static_cast<int64_t>(tile)) * tileStride[axis];
            }
            constants.starOffset[layer][3] = periods[layer];
            constants.palette[layer][3] = static_cast<float>(key & 0x00ffffffu);
        }

        const auto pairs = universe.Survey(camera.position, universeTime, SystemKind::binaryStar);
        for (size_t i = 0; i < pairs.size() && i < kSystemSlots; ++i)
        {
            const auto& pair = pairs[i];
            auto& center = constants.binaryCenters[i];
            center[0] = pair.offset.x;
            center[1] = pair.offset.y;
            center[2] = pair.offset.z;
            center[3] = 1.0f;
            constants.binaryKeys[i / 4][i % 4] = float(pair.key & 0x00ffffffu);
        }

        constants.camRight[0] = camera.right.x;
        constants.camRight[1] = camera.right.y;
        constants.camRight[2] = camera.right.z;
        constants.camRight[3] = aspect;

        constants.camUp[0] = camera.up.x;
        constants.camUp[1] = camera.up.y;
        constants.camUp[2] = camera.up.z;
        constants.camUp[3] = projScaleY;

        constants.camForward[0] = camera.forward.x;
        constants.camForward[1] = camera.forward.y;
        constants.camForward[2] = camera.forward.z;
        constants.camForward[3] = 1.0f;

        constants.shutterRotation[0] = camera.shutterRotation.x;
        constants.shutterRotation[1] = camera.shutterRotation.y;
        constants.shutterRotation[2] = camera.shutterRotation.z;
        constants.shutterTravel[0] = camera.shutterTravel.x;
        constants.shutterTravel[1] = camera.shutterTravel.y;
        constants.shutterTravel[2] = camera.shutterTravel.z;

        constants.viewport[0] = static_cast<float>(viewportWidth);
        constants.viewport[1] = static_cast<float>(viewportHeight);
        constants.viewport[2] = 1.0f / static_cast<float>(std::max(viewportWidth, 1u));
        constants.viewport[3] = 1.0f / static_cast<float>(std::max(viewportHeight, 1u));

        const float tools[] = {settings.colored,settings.chroma,settings.blue,settings.twinkle,
            settings.flare,settings.spikes,settings.meteors,settings.wake,
            settings.scatter,settings.filaments,settings.dust,float(settings.cloudTime)};
        std::copy_n(tools,4,constants.stars);
        std::copy_n(tools+4,4,constants.optics);
        std::copy_n(tools+8,4,constants.gas);
        constants.quality[0] = settings.density;
        constants.quality[1] = settings.starRichness;
        constants.quality[2] = pixelScale;

        auto setColor = [&](int index, Vec3 color)
        {
            constants.palette[index][0] = color.x;
            constants.palette[index][1] = color.y;
            constants.palette[index][2] = color.z;
        };
        setColor(0, palette.cool);
        setColor(1, palette.pale);
        setColor(2, palette.warm);
        setColor(3, palette.accent);

        // Particle count scales with side^3, radius with 1/side. After the
        // shader's inverse-radius weighting, the remaining energy scales as side^2.
        const float sizeScale = 16.0f / profile.gasSide;
        constants.tuning[0] = 3.70f * sizeScale * sizeScale;
        constants.tuning[1] = sizeScale;
        constants.tuning[2] = kCellSize;
        constants.tuning[3] = kStarMax;

        constants.counts[0] = profile.gasPerCell;
        constants.counts[1] = profile.gasSide;
        constants.counts[2] = kGasCellsPerAxis;
        constants.counts[3] = universe.ParticleSeed();

        constants.counts2[0] = kGasCellCount;
        constants.counts2[1] = profile.starCount[0];
        constants.counts2[2] = profile.starCount[1];
        constants.counts2[3] = profile.starCount[2];

    }

    void Renderer::UpdateConstantBuffer(ID3D11Buffer* buffer, const void* data, size_t size)
    {
        D3D11_MAPPED_SUBRESOURCE mapped{};
        ID3D11DeviceContext* context = graphics_->Context();
        if (SUCCEEDED(context->Map(buffer, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped)))
        {
            std::memcpy(mapped.pData, data, size);
            context->Unmap(buffer, 0);
        }
    }

    void Renderer::RenderScene(Graphics& graphics, const Settings& settings, const Camera& camera, const Universe& universe, float universeTime,
        SceneTargets& targets, uint32_t outputWidth, uint32_t outputHeight, ID3D11RenderTargetView* finalRtv)
    {
        ID3D11DeviceContext* context = graphics.Context();
        const QualityProfile& profile = GetQualityProfile(settings.quality);
        const float clearZero[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
        ID3D11Buffer* postCb = postBuffer_.Get();
        ID3D11Buffer* bloomCb = bloomBuffer_.Get();
        ID3D11SamplerState* sampler = graphics.LinearSampler();

        context->IASetInputLayout(nullptr);
        context->RSSetState(graphics.Rasterizer());

        // Both particle passes project into the same output rectangle.
        const float pixelScale = std::max(0.80f, static_cast<float>(outputHeight) / 1080.0f);
        FrameConstants frame{};
        // A rate change applies to new meteors. Keep the full 2.4 s emission history.
        const int tick=int(std::floor(universeTime*10));
        if(lastRate_<0 || tick<lastRate_) std::fill_n(meteorRates_,24,settings.meteors);
        for(int n=std::max(tick-23,lastRate_+1);n<=tick;++n) meteorRates_[n%24]=settings.meteors;
        lastRate_=tick;
        BuildFrameConstants(settings, camera, universe, universeTime, pixelScale, outputWidth, outputHeight, frame);
        std::copy_n(meteorRates_,24,frame.meteorRates);
        PrepareClouds(settings, camera, float(settings.cloudTime), frame);
        ID3D11Buffer* frameCb = frameBuffer_.Get();
        context->VSSetConstantBuffers(0, 1, &frameCb);
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);

        // 1. Stars: full resolution, HDR additive.
        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(outputWidth), static_cast<float>(outputHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* rtv = targets.stars.rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            context->ClearRenderTargetView(rtv, clearZero);
            context->OMSetBlendState(graphics.AdditiveBlend(), nullptr, 0xFFFFFFFFu);
            context->VSSetShader(graphics.StarVS(), nullptr, 0);
            context->PSSetShader(graphics.StarPS(), nullptr, 0);
            const int32_t starTotal = profile.starCount[0] + profile.starCount[1] + profile.starCount[2] + static_cast<int32_t>(kMeteorSlots);
            context->DrawInstanced(4, static_cast<UINT>(starTotal), 0, 0);
        }

        // 2. Volumetric gas and dust: lower resolution HDR additive target (rgb emission, a dust depth).
        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(targets.volumeWidth), static_cast<float>(targets.volumeHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* rtv = targets.volume.rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            context->ClearRenderTargetView(rtv, clearZero);
            context->OMSetBlendState(graphics.AdditiveBlend(), nullptr, 0xFFFFFFFFu);
            ID3D11ShaderResourceView* atlas = atlasSrv_.Get();
            context->PSSetShaderResources(0, 1, &atlas);
            context->PSSetSamplers(0, 1, &sampler);
            context->VSSetShader(graphics.GasVS(), nullptr, 0);
            context->PSSetShader(graphics.GasPS(), nullptr, 0);
            ID3D11ShaderResourceView* sites = cloudSites_.Get();
            context->VSSetShaderResources(1, 1, &sites);
            context->DrawInstanced(4, static_cast<UINT>(kGasCellCount * profile.gasPerCell), 0, 0);
            sites = nullptr;
            context->VSSetShaderResources(1, 1, &sites);
        }

        // 3. Composite: stars attenuated by dust, plus emission.
        PostConstants post{};
        if(movieElectron_) {
            post.grade[2]=1;
            std::copy_n(movieElectron_->data(),16,post.electron);
        }
        post.target[0] = static_cast<float>(outputWidth);
        post.target[1] = static_cast<float>(outputHeight);
        post.target[2] = 1.0f / static_cast<float>(outputWidth);
        post.target[3] = 1.0f / static_cast<float>(outputHeight);
        post.volumeTarget[0] = static_cast<float>(targets.volumeWidth);
        post.volumeTarget[1] = static_cast<float>(targets.volumeHeight);
        post.volumeTarget[2] = 1.0f / static_cast<float>(targets.volumeWidth);
        post.volumeTarget[3] = 1.0f / static_cast<float>(targets.volumeHeight);
        post.postParams[0] = settings.exposure;
        post.postParams[1] = settings.bloom;
        post.postParams[2] = kSharpen * settings.sharpen;
        post.postParams[3] = kVignette * settings.vignette;
        post.extras[0] = universeTime;
        post.extras[1] = kVolumeExposure;
        post.extras[2] = kDustAbsorption * settings.absorption;
        post.grade[0] = settings.grain; post.grade[1] = settings.halation;
        const int count = universe.ProjectHoles(camera, frame.camUp[3], frame.camRight[3], universeTime, post.holes);
        post.extras[3] = static_cast<float>(count);

        // Only trace and filter the visible tiles. Their local sample grid stays
        // fixed to the source as the camera moves across the sky.
        if (count > 0)
        {
            ID3D11RenderTargetView* holeRtv = targets.holeA.rtv.Get();
            const float size = static_cast<float>(targets.holeA.height);
            D3D11_VIEWPORT holeVp{ 0.0f, 0.0f, size * count, size, 0.0f, 1.0f };
            context->RSSetViewports(1, &holeVp);
            context->OMSetRenderTargets(1, &holeRtv, nullptr);
            context->ClearRenderTargetView(holeRtv, clearZero);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            context->PSSetSamplers(0, 1, &sampler);
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
            context->PSSetShader(graphics.HoleEmissionPS(), nullptr, 0);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context->Draw(3, 0);

            constexpr float step = 0.36f / 8.0f / 3.0f;
            post.holeBlur[2] = 2.35f;
            post.holeBlur[3] = float(count) / kSystemSlots;
            context->PSSetShader(graphics.HoleBlurPS(), nullptr, 0);
            for (int blurPass = 0; blurPass < 2; ++blurPass)
            {
                const Target2D& source = blurPass == 0 ? targets.holeA : targets.holeB;
                const Target2D& destination = blurPass == 0 ? targets.holeB : targets.holeA;
                post.holeBlur[0] = blurPass == 0 ? step / kSystemSlots : 0.0f;
                post.holeBlur[1] = blurPass == 0 ? 0.0f : step;
                UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
                ID3D11RenderTargetView* rtv = destination.rtv.Get();
                context->OMSetRenderTargets(1, &rtv, nullptr);
                ID3D11ShaderResourceView* sourceSrv = source.srv.Get();
                context->PSSetShaderResources(0, 1, &sourceSrv);
                context->Draw(3, 0);
                ID3D11ShaderResourceView* nullHole = nullptr;
                context->PSSetShaderResources(0, 1, &nullHole);
            }
        }

        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(outputWidth), static_cast<float>(outputHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* rtv = targets.scene.rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            context->ClearRenderTargetView(rtv, clearZero);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            ID3D11ShaderResourceView* srvs[3] = { targets.stars.srv.Get(), targets.volume.srv.Get(), targets.holeA.srv.Get() };
            context->PSSetShaderResources(0, 3, srvs);
            context->PSSetSamplers(0, 1, &sampler);
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
            context->PSSetShader(graphics.CompositePS(), nullptr, 0);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context->Draw(3, 0);
        }

        // Release all scene inputs before the next tile update.
        ID3D11ShaderResourceView* nullBeam = nullptr;
        context->PSSetShaderResources(2, 1, &nullBeam);

        // 4. Bloom downsample chain.
        context->PSSetShader(graphics.BloomDownPS(), nullptr, 0);
        for (int i = 0; i < kBloomDownCount; ++i)
        {
            const Target2D& source = (i == 0) ? targets.scene : targets.bloomDown[i - 1];
            const Target2D& destination = targets.bloomDown[i];
            BloomConstants bloom{};
            bloom.bloomParams[0] = 1.0f / static_cast<float>(source.width);
            bloom.bloomParams[1] = 1.0f / static_cast<float>(source.height);
            bloom.bloomParams[2] = (i == 0) ? 1.0f : 0.0f;
            UpdateConstantBuffer(bloomBuffer_.Get(), &bloom, sizeof(bloom));
            ID3D11Buffer* cbs[1] = { bloomCb };
            context->PSSetConstantBuffers(2, 1, cbs);

            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(destination.width), static_cast<float>(destination.height), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* rtv = destination.rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            context->ClearRenderTargetView(rtv, clearZero);
            ID3D11ShaderResourceView* sourceSrv = source.srv.Get();
            context->PSSetShaderResources(0, 1, &sourceSrv);
            context->Draw(3, 0);
        }

        // 5. Bloom upsample chain with progressive accumulation.
        context->PSSetShader(graphics.BloomUpPS(), nullptr, 0);
        for (int i = kBloomUpCount - 1; i >= 0; --i)
        {
            const Target2D& down = targets.bloomDown[i];
            const Target2D& upSource = (i == kBloomUpCount - 1) ? targets.bloomDown[kBloomDownCount - 1] : targets.bloomUp[i + 1];
            const Target2D& destination = targets.bloomUp[i];
            BloomConstants bloom{};
            bloom.bloomParams[0] = 1.0f / static_cast<float>(down.width);
            bloom.bloomParams[1] = 1.0f / static_cast<float>(down.height);
            bloom.bloomParams[2] = 1.0f / static_cast<float>(upSource.width);
            bloom.bloomParams[3] = 1.0f / static_cast<float>(upSource.height);
            UpdateConstantBuffer(bloomBuffer_.Get(), &bloom, sizeof(bloom));

            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(destination.width), static_cast<float>(destination.height), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* rtv = destination.rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            ID3D11ShaderResourceView* srvs[2] = { down.srv.Get(), upSource.srv.Get() };
            context->PSSetShaderResources(0, 2, srvs);
            context->Draw(3, 0);
        }

        // 6. Final tone mapping to the output surface.
        {
            post.target[0] = static_cast<float>(outputWidth);
            post.target[1] = static_cast<float>(outputHeight);
            post.target[2] = 1.0f / static_cast<float>(outputWidth);
            post.target[3] = 1.0f / static_cast<float>(outputHeight);
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));

            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(outputWidth), static_cast<float>(outputHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            context->OMSetRenderTargets(1, &finalRtv, nullptr);
            ID3D11ShaderResourceView* srvs[2] = { targets.scene.srv.Get(), targets.bloomUp[0].srv.Get() };
            context->PSSetShaderResources(0, 2, srvs);
            ID3D11ShaderResourceView* wideBloom = targets.bloomUp[1].srv.Get();
            context->PSSetShaderResources(3, 1, &wideBloom);
            context->PSSetSamplers(0, 1, &sampler);
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->PSSetShader(graphics.FinalPS(), nullptr, 0);
            context->Draw(3, 0);
        }

        // Reuse the same 1/16-size light field as the browser. The portal lens
        // samples the ungraded sky, without bending text or a camera feed.
        if (&targets == &windowTargets_ && graphics.D2DTarget())
            graphics.SetMenuLighting(targets.bloomUp.back().srv.Get(), targets.scene.srv.Get(),
                std::exp2(settings.exposure) * (0.75f + 0.45f * settings.bloom));

        // Release bindings before Direct2D or the next frame touches the back buffer.
        ID3D11ShaderResourceView* nullSrvs[4] = {};
        context->PSSetShaderResources(0, 4, nullSrvs);
        ID3D11RenderTargetView* nullRtv[1] = { nullptr };
        context->OMSetRenderTargets(1, nullRtv, nullptr);
        context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
    }

    void Renderer::RenderFrame(Graphics& graphics, const Settings& settings, const Camera& camera, const Universe& universe, float universeTime)
    {
        std::wstring error;
        if (!EnsureWindowTargets(graphics, settings, error)) return;
        RenderScene(graphics, settings, camera, universe, universeTime, windowTargets_,
            graphics.Width(), graphics.Height(), graphics.BackBufferRtv());
        graphics.Context()->Flush();
    }

    bool Renderer::MovieTargets(Graphics& g, std::wstring& error)
    {
        return CreateSceneTargets(g,g.Width(),g.Height(),1.f,windowTargets_,error);
    }

    void Renderer::MovieFrame(Graphics& g,const Settings& s,const Camera& camera,const Universe& universe,
        float time,const std::array<float,16>* electron)
    {
        movieElectron_=electron;
        RenderScene(g,s,camera,universe,time,windowTargets_,g.Width(),g.Height(),g.BackBufferRtv());
        movieElectron_=nullptr;
    }

    bool Renderer::RenderStill(Graphics& graphics, const Settings& settings, const Camera& camera, const Universe& universe, float universeTime,
        uint32_t width, uint32_t height, std::wstring& savedPath, std::wstring& error)
    {
        SceneTargets stillTargets;
        if (!CreateSceneTargets(graphics, width, height, 1.0f, stillTargets, error)) return false;

        Target2D finalTarget;
        if (!CreateTarget(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, false, finalTarget))
        {
            error = L"Still output allocation failed.";
            return false;
        }

        RenderScene(graphics, settings, camera, universe, universeTime, stillTargets, width, height, finalTarget.rtv.Get());

        D3D11_TEXTURE2D_DESC stagingDesc{};
        stagingDesc.Width = width;
        stagingDesc.Height = height;
        stagingDesc.MipLevels = 1;
        stagingDesc.ArraySize = 1;
        stagingDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        stagingDesc.SampleDesc.Count = 1;
        stagingDesc.Usage = D3D11_USAGE_STAGING;
        stagingDesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        ComPtr<ID3D11Texture2D> staging;
        HRESULT hr = graphics.Device()->CreateTexture2D(&stagingDesc, nullptr, &staging);
        if (FAILED(hr)) { error = FormatError(L"Still readback allocation", hr); return false; }

        ID3D11DeviceContext* context = graphics.Context();
        context->CopyResource(staging.Get(), finalTarget.texture.Get());

        PWSTR pictures = nullptr;
        hr = SHGetKnownFolderPath(FOLDERID_Pictures, KF_FLAG_CREATE, nullptr, &pictures);
        if (FAILED(hr)) { error = FormatError(L"Pictures folder access", hr); return false; }
        const std::wstring folder = JoinPath(pictures, L"PUvniverse");
        CoTaskMemFree(pictures);
        if (!CreateDirectoryW(folder.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS)
        {
            error = FormatError(L"Still folder creation", HRESULT_FROM_WIN32(GetLastError()));
            return false;
        }

        SYSTEMTIME now{};
        GetLocalTime(&now);
        wchar_t fileName[128];
        swprintf_s(fileName, L"PUvniverse %04u-%02u-%02u %02u-%02u-%02u.png",
            now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
        savedPath = JoinPath(folder, fileName);
        for (int suffix = 2; suffix < 100 && GetFileAttributesW(savedPath.c_str()) != INVALID_FILE_ATTRIBUTES; ++suffix)
        {
            swprintf_s(fileName, L"PUvniverse %04u-%02u-%02u %02u-%02u-%02u (%d).png",
                now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond, suffix);
            savedPath = JoinPath(folder, fileName);
        }

        D3D11_MAPPED_SUBRESOURCE mapped{};
        hr = context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped);
        if (FAILED(hr)) { error = FormatError(L"Still readback", hr); return false; }
        const bool saved = SavePng(savedPath, static_cast<uint8_t*>(mapped.pData), width, height, mapped.RowPitch, error);
        context->Unmap(staging.Get(), 0);
        return saved;
    }

    void Renderer::Shutdown()
    {
        windowTargets_ = {};
        windowTargetsValid_ = false;
        bloomBuffer_.Reset();
        postBuffer_.Reset();
        frameBuffer_.Reset();
        cloudOutput_.Reset();
        cloudSites_.Reset();
        ResetClouds();
        atlasSrv_.Reset();
        atlasTexture_.Reset();
        graphics_ = nullptr;
    }
}
