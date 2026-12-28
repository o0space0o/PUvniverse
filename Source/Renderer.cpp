#include "Renderer.h"
#include "Frame pacing.h"
#include "Memory budget.h"

#include <knownfolders.h>
#include <shlobj.h>
#include <wincodec.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace star
{
    namespace
    {
        constexpr int kBloomDownCount = 5;
        constexpr int kBloomUpCount = 4;
        constexpr int kAtlasSize = 512;
        constexpr int kDiskColumns = 8;
        constexpr int kDiskTile = 64;
        constexpr int kDiskHeight = kSystemSlots / kDiskColumns * kDiskTile;
        constexpr int kFocusTile = 128;
        constexpr float kSharpen = 0.34f;
        constexpr float kVignette = 0.28f;
        // Two launch kinds per 100 ms bin. Thirteen bins cover the slowed
        // flight and its longest wake, even at the edge of a birth interval.
        constexpr uint32_t kGalaxySlots = 384 * 4;
        constexpr uint32_t kMeteorSlots = 2 * 13;

        int PatchSites(int perCell)
        {
            return 14 * 14 * 14 * ((perCell + 999) / 1000);
        }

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
    }

    bool Renderer::SavePng(const std::wstring& path, uint8_t* pixels, uint32_t width, uint32_t height,
        uint32_t sourcePitch, std::wstring& error)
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

    bool Renderer::Initialize(Graphics& graphics, std::wstring& error)
    {
        graphics_ = &graphics;
        if (!CreateAtlas(graphics, error)) return false;
        if (!CreateDensityLattice(graphics, error)) return false;
        if (!CreateConstantBuffers(graphics, error)) return false;
        return true;
    }

    bool Renderer::CreateAtlas(Graphics& graphics, std::wstring& error)
    {
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = kAtlasSize;
        desc.Height = kAtlasSize;
        desc.MipLevels = 0;
        desc.ArraySize = 1;
        desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.SampleDesc.Count = 1;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS | D3D11_BIND_RENDER_TARGET;
        desc.MiscFlags = D3D11_RESOURCE_MISC_GENERATE_MIPS;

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
        context->GenerateMips(atlasSrv_.Get());
        return true;
    }

    bool Renderer::CreateDensityLattice(Graphics& graphics, std::wstring& error)
    {
        // Duplicate the first plane on each far face for seamless interpolation.
        // Each hash packs four noise channels in the same byte order as WebGL.
        constexpr UINT period = 64, side = period + 1;
        std::vector<uint32_t> cells(side * side * side);
        for (UINT z = 0; z < side; ++z)
        for (UINT y = 0; y < side; ++y)
        for (UINT x = 0; x < side; ++x)
        {
            uint32_t v = x % period + period * (y % period + period * (z % period)) + 0x9e3779b9u;
            v = (v ^ (v >> 16)) * 0x7feb352du;
            v = (v ^ (v >> 15)) * 0x846ca68bu;
            cells[x + side * (y + side * z)] = v ^ (v >> 16);
        }

        D3D11_TEXTURE3D_DESC desc{};
        desc.Width = desc.Height = desc.Depth = side;
        desc.MipLevels = 1;
        desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.Usage = D3D11_USAGE_IMMUTABLE;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        constexpr UINT pitch = side * sizeof(uint32_t);
        const D3D11_SUBRESOURCE_DATA data{ cells.data(), pitch, pitch * side };
        ComPtr<ID3D11Texture3D> texture;
        HRESULT hr = graphics.Device()->CreateTexture3D(&desc, &data, &texture);
        if (FAILED(hr)) { error = FormatError(L"Distance density lattice", hr); return false; }
        hr = graphics.Device()->CreateShaderResourceView(texture.Get(), nullptr, &densitySrv_);
        if (FAILED(hr)) { error = FormatError(L"Distance density view", hr); return false; }
        return true;
    }

    bool Renderer::EnsureCloudBuffer(Graphics& graphics, Quality quality, std::wstring& error)
    {
        if (cloudCapacity_ == quality) return true;
        ResetClouds();
        cloudCapacity_ = Quality::count;
        cloudOutput_.Reset();
        cloudSites_.Reset();
        // Each site holds three float4s: geometry, palette weights and light/dust data.
        D3D11_BUFFER_DESC desc{};
        desc.StructureByteStride = 12 * sizeof(float);
        const auto& profile = GetQualityProfile(quality);
        desc.ByteWidth = (kGasCellCount * profile.gasPerCell + flowSlots * PatchSites(profile.gasPerCell)) * desc.StructureByteStride;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
        desc.MiscFlags = D3D11_RESOURCE_MISC_BUFFER_STRUCTURED;
        ComPtr<ID3D11Buffer> sites;
        HRESULT hr = graphics.Device()->CreateBuffer(&desc, nullptr, &sites);
        if (FAILED(hr)) { error = FormatError(L"Cloud storage", hr); return false; }
        ComPtr<ID3D11ShaderResourceView> view;
        hr = graphics.Device()->CreateShaderResourceView(sites.Get(), nullptr, &view);
        if (FAILED(hr)) { error = FormatError(L"Cloud particle view", hr); return false; }
        hr = graphics.Device()->CreateUnorderedAccessView(sites.Get(), nullptr, &cloudOutput_);
        if (FAILED(hr)) { error = FormatError(L"Cloud particle output", hr); return false; }
        cloudSites_.Swap(view);
        cloudCapacity_ = quality;
        return true;
    }

    void Renderer::ResetClouds()
    {
        pausedLight_ = false;
        cloudQuality_ = Quality::count;
        cloudValid_ = false;
        patches_ = 0;
    }

    void Renderer::PrepareClouds(const Settings& settings, const Camera& camera, FrameConstants& constants)
    {
        // Keep fractional travel separate before conversion to GPU floats.
        // On a cell crossing both the seed pass and the draw pass must agree
        // on the same origin, including just below a negative boundary.
        const double coordinate[3] = {
            camera.position.x / kCellSize, camera.position.y / kCellSize, camera.position.z / kCellSize };
        bool rebuild = !cloudValid_ || cloudQuality_ != settings.quality;
        for (int axis = 0; axis < 3; ++axis)
        {
            const int cell = static_cast<int>(std::floor(coordinate[axis]));
            rebuild |= cell != cloudBase_[axis];
            cloudBase_[axis] = cell;
            constants.cloudCenter[axis] = static_cast<float>(coordinate[axis] - cell);
            constants.cloudOffset[axis] += static_cast<float>(cell);
        }
        ID3D11DeviceContext* context = graphics_->Context();
        const int patch = PatchSites(constants.counts[0]);
        const int primary = kGasCellCount * constants.counts[0];
        constants.flowInfo[2] = patch;
        constants.flowInfo[3] = primary;
        const auto seedWindow = [&](const int* base, const int* skip, int first, int count) {
            auto seed = constants;
            for (int axis = 0; axis < 3; ++axis)
            {
                seed.cloudCenter[axis] = static_cast<float>(base[axis]);
                seed.cloudOffset[axis] += static_cast<float>(base[axis] - cloudBase_[axis]);
                seed.seedWindow[axis] = skip ? skip[axis] : 0;
            }
            seed.seedWindow[3] = first;
            UpdateConstantBuffer(frameBuffer_.Get(), &seed, sizeof(seed));
            ID3D11Buffer* buffer = frameBuffer_.Get();
            ID3D11UnorderedAccessView* output = cloudOutput_.Get();
            context->CSSetConstantBuffers(0, 1, &buffer);
            context->CSSetShader(graphics_->CloudsCS(), nullptr, 0);
            context->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
            context->Dispatch((count + 63) / 64, 1, 1);
            output = nullptr;
            context->CSSetUnorderedAccessViews(0, 1, &output, nullptr);
            context->CSSetShader(nullptr, nullptr, 0);
        };
        if (rebuild) seedWindow(cloudBase_, nullptr, 0, primary);
        // The 14-voxel patch leaves at least 455 units on every side.
        constexpr int side = 10;
        for (int i = 0; i < constants.flowInfo[0]; ++i)
        {
            std::array<int, 3> start;
            int base[3], skip[3];
            for (int axis = 0; axis < 3; ++axis)
            {
                const double position = coordinate[axis] + constants.flowSource[i][axis] / kCellSize;
                start[axis] = int(std::floor(position * side + 0.5)) - 7;
                base[axis] = int(std::floor(double(start[axis]) / side));
                skip[axis] = start[axis] - base[axis] * side;
                constants.flowGrid[i][axis] = float(base[axis] - cloudBase_[axis]);
            }
            if (i >= patches_ || cloudQuality_ != settings.quality || patchBase_[i] != start)
                seedWindow(base, skip, primary + i * patch, patch);
            patchBase_[i] = start;
        }
        patches_ = constants.flowInfo[0];
        cloudValid_ = true;
        cloudQuality_ = settings.quality;
        UpdateConstantBuffer(frameBuffer_.Get(), &constants, sizeof(constants));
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
        static constexpr float colors[][4] = {
#include "Star colors.inc"
        };
        static_assert(std::size(colors) == 512);
        D3D11_BUFFER_DESC desc{};
        desc.ByteWidth = sizeof(colors);
        desc.Usage = D3D11_USAGE_IMMUTABLE;
        desc.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        D3D11_SUBRESOURCE_DATA data{ colors };
        const HRESULT hr = graphics.Device()->CreateBuffer(&desc, &data, &starColors_);
        if (FAILED(hr)) { error = FormatError(L"Star color table", hr); return false; }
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

    bool Renderer::EnsureVolumeTarget(SceneTargets& targets, float scale, std::wstring& error)
    {
        const auto width = std::max(64u, static_cast<uint32_t>(targets.width * scale + 0.5f));
        const auto height = std::max(64u, static_cast<uint32_t>(targets.height * scale + 0.5f));
        if (targets.volume.width == width && targets.volume.height == height && targets.volume.srv) return true;
        if (CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.volume) &&
            CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.columns)) return true;
        targets.volume = {};
        targets.columns = {};
        error = L"Volume layer allocation failed.";
        return false;
    }

    bool Renderer::CreateSceneTargets(Graphics& graphics, uint32_t width, uint32_t height, float volumeScale, SceneTargets& targets, std::wstring& error)
    {
        targets = {};
        targets.width = width;
        targets.height = height;

        if (!CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.stars))
        {
            error = L"Star layer allocation failed.";
            return false;
        }
        if (!EnsureVolumeTarget(targets, volumeScale, error)) return false;
        if (!CreateTarget(width, height, DXGI_FORMAT_R16G16B16A16_FLOAT, true, targets.scene))
        {
            error = L"Scene layer allocation failed.";
            return false;
        }
        constexpr uint32_t holeHeight = kDiskHeight + kFocusTile;
        constexpr uint32_t holeWidth = kDiskColumns * kDiskTile;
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

    uint64_t Renderer::FrameAllocation(const Graphics& graphics, const Settings& settings) const
    {
        const uint64_t pixels = uint64_t(graphics.Width()) * graphics.Height();
        const auto& profile = GetQualityProfile(settings.quality);
        const auto volumePixels = uint64_t(std::max(64u, uint32_t(graphics.Width() * profile.volumeScale + 0.5f))) *
            std::max(64u, uint32_t(graphics.Height() * profile.volumeScale + 0.5f));
        // The swap chain and UI already exist. Only a new volume and cloud
        // buffer are needed for a quality change at the same resolution.
        if (!windowTargetsValid_) return pixels * 24 + volumePixels * 16 + 32 * MiB;
        if (cloudCapacity_ != settings.quality)
        {
            const uint64_t sites = uint64_t(kGasCellCount) * profile.gasPerCell + flowSlots * PatchSites(profile.gasPerCell);
            return volumePixels * 16 + sites * 48 + 8 * MiB;
        }
        return 0;
    }

    void Renderer::ReleaseWindowTargets(Graphics& graphics)
    {
        graphics.SetMenuLighting(nullptr, nullptr, 0);
        pausedLight_ = false;
        ReleaseSceneTargets(windowTargets_);
        windowTargetsValid_ = false;
    }

    bool Renderer::EnsureWindowTargets(Graphics& graphics, const Settings& settings, std::wstring& error)
    {
        const float volumeScale = GetQualityProfile(settings.quality).volumeScale;
        // Quality changes only resize the gas layer. Reuse the full-resolution
        // star, composite and lens targets and the entire bloom pyramid.
        if (windowTargetsValid_ && windowTargets_.width == graphics.Width() && windowTargets_.height == graphics.Height())
            return EnsureVolumeTarget(windowTargets_, volumeScale, error);

        ReleaseWindowTargets(graphics);
        if (!CreateSceneTargets(graphics, graphics.Width(), graphics.Height(), volumeScale, windowTargets_, error))
        {
            ReleaseSceneTargets(windowTargets_);
            return false;
        }
        windowTargetsValid_ = true;
        return true;
    }

    Quality Renderer::UpdateDetail(Quality requested, float elapsed, bool animated, int ceiling)
    {
        // The union of two nested catalogues is just the larger catalogue.
        // Retarget from the current intensities, even halfway through a change.
        const int target = std::min(QualityLevel(requested), ceiling);
        if (target != detailTarget_)
        {
            detailStart_ = detail_;
            detailProgress_ = detailTarget_ < 0 ? 1.f : 0.f;
            detailTarget_ = target;
        }
        // A memory ceiling takes priority over holding outgoing particles.
        if (!animated || (ceiling < 3 && detail_[ceiling + 1] > 0.f)) detailProgress_ = 1.f;
        detailProgress_ = std::min(1.f, detailProgress_ + std::clamp(elapsed, 0.f, 0.1f) / 0.8f);
        const float t = detailProgress_ * detailProgress_ * (3.f - 2.f * detailProgress_);
        int resident = target;
        for (int i = 0; i < 4; ++i)
        {
            detail_[i] = std::lerp(detailStart_[i], i <= target ? 1.f : 0.f, t);
            if (detail_[i] > 0.f) resident = std::max(resident, i);
        }
        return qualityTiers[resident];
    }

    static std::array<float,4> Bands(const Settings& settings)
    {
        std::array<float,4> weights{};
        if (settings.telescope >= .5f) weights[std::clamp(int(settings.spectrum),0,3)] = settings.spectralMix;
        return weights;
    }

    void Renderer::UpdateScope(const Settings& settings, float elapsed, bool animated)
    {
        // Use interface time so changing passbands still works during pause.
        const auto target = Bands(settings);
        const float amount = animated && scopeReady_ ? 1.f - std::exp(-7.f * elapsed) : 1.f;
        scopeReady_ = true;
        for (size_t i = 0; i < scope_.size(); ++i)
        {
            const float delta = target[i] - scope_[i];
            scope_[i] = std::abs(delta) < .001f ? target[i] : scope_[i] + amount * delta;
        }
    }

    int Renderer::BuildFrameConstants(const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
        float pixelScale, uint32_t viewportWidth, uint32_t viewportHeight, FrameConstants& constants, HoleField& field) const
    {
        std::memset(&constants, 0, sizeof(constants));
        const QualityProfile& profile = GetQualityProfile(settings.quality);
        const PaletteSet& palette = universe.ActivePalette();
        const float aspect = static_cast<float>(viewportWidth) / static_cast<float>(std::max(viewportHeight, 1u));
        const float fovRadians = settings.fieldOfView * 0.01745329252f;
        // Stereographic projection: a vertical angle theta maps to
        // tan(theta / 2) / tan(vertical field of view / 4), preserving the
        // local shape of stars and cloud billboards near the edges.
        const float projScaleY = 1.0f / std::tan(fovRadians * 0.25f);
        const auto weights = scopeReady_ ? scope_ : Bands(settings);
        std::copy_n(weights.begin(), 4, constants.spectrumWeights);

        // cloudCenter.xyz is filled by PrepareClouds; w is simulation time.
        constants.cloudCenter[3] = universeTime;
        const auto origin = universe.CloudOrigin();
        constants.cloudOffset[0] = origin.x;
        constants.cloudOffset[1] = origin.y;
        constants.cloudOffset[2] = origin.z;
        const double position[] = { camera.position.x, camera.position.y, camera.position.z };
        constexpr double distancePeriod = 131072.0;
        for (int axis = 0; axis < 3; ++axis)
            constants.distanceOffset[axis] = static_cast<float>(position[axis] - distancePeriod * std::floor(position[axis] / distancePeriod));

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

        // Keep each flight anchored in the environment. Subtract positions
        // in double precision before sending the camera-relative offset.
        auto& history = universe.meteors;
        history.Advance(universeTime, settings, camera, aspect);
        for (int bin = 0; bin < MeteorHistory::bins; ++bin)
        {
            const auto& origin = history.origins[bin];
            auto& field = constants.meteorFields[bin];
            field[0] = static_cast<float>(origin.x - camera.position.x);
            field[1] = static_cast<float>(origin.y - camera.position.y);
            field[2] = static_cast<float>(origin.z - camera.position.z);
            field[3] = history.lens[bin];
            std::copy_n(history.views[bin], 4, constants.meteorViews[bin]);
            std::copy_n(history.axes[bin], 4, constants.meteorAxes[bin]);
            constants.meteorRates[bin] = history.rates[bin];
        }

        auto holes = universe.Survey(camera.position, universeTime, SystemKind::blackHole);
        const int visible = universe.ProjectHoles(camera, projScaleY, aspect, universeTime, field,
            1.0f / float(viewportHeight), holes);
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

        // Merge both distance-ordered surveys independently of the view.
        // The ninth distance softens a change of membership in very rich regions.
        size_t h = 0, b = 0;
        auto nextHole = [&] { return b == pairs.size() || (h < holes.size() && holes[h].distance <= pairs[b].distance); };
        float distance[flowSlots]{};
        int& active = constants.flowInfo[0];
        while (active < flowSlots && (h < holes.size() || b < pairs.size()))
        {
            const bool hole = nextHole();
            const auto& system = hole ? holes[h++] : pairs[b++];
            if (system.distance >= 12500.0f) break;
            const auto disk = hole ? DiskOrientation(system.key, universeTime) : DiskFrame{};
            const auto put = [](float* out, Vec3 v, float w) {
                out[0] = v.x; out[1] = v.y; out[2] = v.z; out[3] = w;
            };
            put(constants.flowSource[active], system.material, hole ? disk.size : -1.0f);
            put(constants.flowCenter[active], system.offset, hole ? disk.phase : float(system.key & 0xffffffu));
            put(constants.flowPole[active], disk.pole, float(RandomInt(system.key, 25) & 65535) / 65535.0f);
            put(constants.flowAxis[active], disk.axis, float(system.tile));
            if (Length(system.material) < 1850.0f) constants.flowInfo[1] = active + 1;
            distance[active++] = system.distance;
        }
        float limit = 12500.0f;
        if (active == flowSlots && (h < holes.size() || b < pairs.size()))
            limit = std::min(limit, nextHole() ? holes[h].distance : pairs[b].distance);
        for (int i = 0; i < active; ++i)
        {
            const float edge = std::clamp((limit - distance[i]) / (0.32f * limit), 0.0f, 1.0f);
            constants.flowGrid[i][3] = edge * edge * (3.0f - 2.0f * edge);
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
            settings.scatter,settings.filaments,settings.dust,float(settings.cloudTime),
            settings.milkyWay,settings.coreLight,settings.farDust,settings.absorption};
        std::copy_n(tools,4,constants.stars);
        std::copy_n(tools+4,4,constants.optics);
        std::copy_n(tools+8,4,constants.gas);
        std::copy_n(tools+12,4,constants.distanceStyle);
        constants.distanceOffset[3] = settings.palette == Palette::custom && !settings.vary ? 0.f : settings.variation;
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
        constants.palette[3][3] = palette.cloudMix;

        constants.tuning[2] = kCellSize;
        constants.tuning[3] = kStarMax;

        constants.counts[0] = profile.gasPerCell;
        constants.counts[2] = kGasCellsPerAxis;
        constants.counts[3] = universe.ParticleSeed();

        constants.counts2[0] = kGasCellCount;
        constants.counts2[1] = profile.starCount[0];
        constants.counts2[2] = profile.starCount[1];
        constants.counts2[3] = profile.starCount[2];
        return visible;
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

    void Renderer::RenderScene(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
        SceneTargets& targets, uint32_t outputWidth, uint32_t outputHeight, ID3D11RenderTargetView* finalRtv,
        const float* detail, Exposure exposure)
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
        PostConstants post{};
        const int count = BuildFrameConstants(settings, camera, universe, universeTime, pixelScale,
            outputWidth, outputHeight, frame, post.holes);
        // Normalize integrated light by the visible population and projected
        // sprite area. A still or movie uses its full fixed budget immediately.
        float population = 0.f, radius = 0.f, upper = 0.f;
        for (int i = 3; i >= 0; --i)
        {
            const auto& tier = GetQualityProfile(qualityTiers[i]);
            frame.detailLight[i] = detail ? detail[i] : float(tier.gasPerCell <= profile.gasPerCell);
            const float share = frame.detailLight[i] - upper;
            upper = frame.detailLight[i];
            population += share * tier.gasPerCell;
            radius += share * tier.gasSize;
        }
        frame.tuning[0] = 0.62f * 3.70f * 256.f * 16.f / (population * radius * radius);
        frame.tuning[1] = radius;
        frame.gasSize[0] = float(targets.volume.width);
        frame.gasSize[1] = float(targets.volume.height);
        for (int i = 0; i < count; ++i)
        {
            const auto& shadow = post.holes.shadows[i];
            auto& lens = frame.encounterHoles[i];
            lens[0] = 2.f * shadow[0] - 1.f; lens[1] = 2.f * shadow[1] - 1.f;
            lens[2] = shadow[2] * frame.viewport[1]; lens[3] = shadow[3];
            frame.encounterKeys[i / 4][i % 4] = std::round(post.holes.axes[i][3] * (65535.f / 6.2831853f));
        }
        frame.encounterInfo[0] = float(count);
        frame.encounterInfo[2] = float(kMeteorSlots);
        frame.encounterInfo[3] = exposure == Exposure::second ? 0.5f : 1.f;
        // All three passes sample the same material at the same world position.
        ID3D11ShaderResourceView* density = densitySrv_.Get();
        ID3D11ShaderResourceView* noDensity = nullptr;
        context->CSSetSamplers(0, 1, &sampler);
        context->CSSetShaderResources(2, 1, &density);
        PrepareClouds(settings, camera, frame);
        context->CSSetShaderResources(2, 1, &noDensity);
        if(movieElectron_) {
            post.grade[2]=1;
            std::copy_n(movieElectron_->data(),16,post.electron);
        }
        post.target[0] = static_cast<float>(outputWidth);
        post.target[1] = static_cast<float>(outputHeight);
        post.target[2] = 1.0f / static_cast<float>(outputWidth);
        post.target[3] = 1.0f / static_cast<float>(outputHeight);
        post.postParams[0] = settings.exposure;
        post.postParams[1] = settings.bloom;
        post.postParams[2] = kSharpen * settings.sharpen;
        post.postParams[3] = kVignette * settings.vignette;
        post.extras[0] = universeTime;
        post.extras[1] = exposure == Exposure::second ? 0.5f : 0.f;
        post.grade[0] = settings.grain; post.grade[1] = settings.halation;
        post.extras[3] = static_cast<float>(count);

        // The scene and its bloom are already resident. While paused, key
        // their reuse on the exact shader inputs, including the view, detail
        // fade, spectrum and lens geometry. Grading and UI stay interactive.
        const bool cache = settings.paused && windowTargetsValid_ && &targets == &windowTargets_ &&
                           exposure == Exposure::single;
        if (cache && pausedLight_ && !std::memcmp(&frame, &pausedFrame_, sizeof(frame)) &&
            !std::memcmp(&post.holes, &pausedHoles_, sizeof(post.holes)))
        {
            FinishScene(graphics, targets, post, finalRtv);
            return;
        }
        pausedLight_ = cache;
        if (cache)
        {
            pausedFrame_ = frame;
            pausedHoles_ = post.holes;
        }

        ID3D11Buffer* frameCb = frameBuffer_.Get();
        ID3D11Buffer* starBuffers[] = { frameCb, starColors_.Get() };
        context->VSSetConstantBuffers(0, 2, starBuffers);

        // 1. Deposit emission and depth together at the selected gas resolution.
        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(targets.volume.width), static_cast<float>(targets.volume.height), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* outputs[] = {targets.volume.rtv.Get(), targets.columns.rtv.Get()};
            context->OMSetRenderTargets(2, outputs, nullptr);
            for (auto* output : outputs) context->ClearRenderTargetView(output, clearZero);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
            context->OMSetBlendState(graphics.AdditiveBlend(), nullptr, 0xFFFFFFFFu);
            ID3D11ShaderResourceView* atlas = atlasSrv_.Get();
            context->PSSetShaderResources(0, 1, &atlas);
            context->PSSetSamplers(0, 1, &sampler);
            context->VSSetShader(graphics.GasVS(), nullptr, 0);
            context->PSSetShader(graphics.GasPS(), nullptr, 0);
            ID3D11ShaderResourceView* sites = cloudSites_.Get();
            context->VSSetShaderResources(1, 1, &sites);
            context->DrawInstanced(4, static_cast<UINT>(frame.flowInfo[3] + frame.flowInfo[0] * frame.flowInfo[2]), 0, 0);
            if (count > 0)
            {
                // Accumulate the captured material in one texel per visible
                // disk, reusing the beam scratch buffer before the blur.
                ID3D11RenderTargetView* deposits = targets.holeB.rtv.Get();
                D3D11_VIEWPORT row{ 0.0f, 0.0f, float(kSystemSlots), 1.0f, 0.0f, 1.0f };
                context->RSSetViewports(1, &row);
                context->OMSetRenderTargets(1, &deposits, nullptr);
                context->ClearRenderTargetView(deposits, clearZero);
                frame.quality[3] = 1.0f;
                UpdateConstantBuffer(frameBuffer_.Get(), &frame, sizeof(frame));
                context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_POINTLIST);
                context->Draw(UINT(frame.flowInfo[0] * frame.flowInfo[2]), 0);
                frame.quality[3] = 0.0f;
                UpdateConstantBuffer(frameBuffer_.Get(), &frame, sizeof(frame));
            }
            sites = nullptr;
            context->VSSetShaderResources(1, 1, &sites);
        }

        // 2. Resolve local gas against the sky, then attenuate each star at its own range.
        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(outputWidth), static_cast<float>(outputHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            ID3D11RenderTargetView* sky[] = {targets.stars.rtv.Get(), targets.scene.rtv.Get()};
            context->OMSetRenderTargets(2, sky, nullptr);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
            context->PSSetShader(graphics.DistancePS(), nullptr, 0);
            context->PSSetConstantBuffers(0, 1, &frameCb);
            ID3D11ShaderResourceView* material[] = {density, targets.volume.srv.Get()};
            ID3D11ShaderResourceView* empty[3]{};
            context->PSSetShaderResources(2, 2, material);
            context->Draw(3, 0);
            context->PSSetShaderResources(2, 2, empty);
            context->OMSetRenderTargets(1, sky, nullptr);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
            context->OMSetBlendState(graphics.AdditiveBlend(), nullptr, 0xFFFFFFFFu);
            context->VSSetShader(graphics.StarVS(), nullptr, 0);
            context->PSSetShader(graphics.StarPS(), nullptr, 0);
            const int32_t starTotal = profile.starCount[0] + profile.starCount[1] + profile.starCount[2];
            context->VSSetSamplers(0, 1, &sampler);
            ID3D11ShaderResourceView* columns[] = {density, targets.columns.srv.Get(), targets.scene.srv.Get()};
            context->VSSetShaderResources(2, 3, columns);
            context->PSSetShaderResources(2, 3, columns);
            context->DrawInstanced(4, static_cast<UINT>(starTotal) + kMeteorSlots + kGalaxySlots, 0, 0);
            context->PSSetShaderResources(2, 3, empty);
            context->VSSetShaderResources(2, 3, empty);
        }

        // 3. Apply the lens to the combined radiance.
        // Only trace and filter the visible tiles. Their local sample grid stays
        // fixed to the source as the camera moves across the sky.
        if (count > 0)
        {
            // Prioritize projected size. A fifth resolved lens raises the
            // blend threshold so crossing the slot limit cannot snap detail.
            int focused = 0;
            post.holeBlur[2] = 10.0f;
            post.holeBlur[3] = post.target[1];
            std::fill_n(post.holeFocus, 4, -1.0f);
            for (int i = 0; i < count; ++i)
            {
                if (frame.encounterHoles[i][2] <= post.holeBlur[2]) continue;
                float candidate = float(i);
                for (float& slot : post.holeFocus)
                {
                    if (slot < 0 || frame.encounterHoles[int(candidate)][2] > frame.encounterHoles[int(slot)][2])
                        std::swap(candidate, slot);
                    if (candidate < 0) break;
                }
                if (candidate < 0) ++focused;
                else post.holeBlur[2] = frame.encounterHoles[int(candidate)][2];
            }
            auto drawTiles = [&]
            {
                auto region = [&](int y, int width, int height)
                {
                    if (!width || !height) return;
                    D3D11_VIEWPORT vp{ 0.0f, float(y), float(width), float(height), 0.0f, 1.0f };
                    context->RSSetViewports(1, &vp);
                    context->Draw(3, 0);
                };
                const int rows = count / kDiskColumns * kDiskTile;
                region(0, kDiskColumns * kDiskTile, rows);
                region(rows, count % kDiskColumns * kDiskTile, kDiskTile);
                region(kDiskHeight, focused * kFocusTile, kFocusTile);
            };
            ID3D11RenderTargetView* holeRtv = targets.holeA.rtv.Get();
            context->OMSetRenderTargets(1, &holeRtv, nullptr);
            context->ClearRenderTargetView(holeRtv, clearZero);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            context->PSSetSamplers(0, 1, &sampler);
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
            context->PSSetShader(graphics.HoleEmissionPS(), nullptr, 0);
            ID3D11ShaderResourceView* deposits = targets.holeB.srv.Get();
            context->PSSetShaderResources(0, 1, &deposits);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            drawTiles();
            deposits = nullptr;
            context->PSSetShaderResources(0, 1, &deposits);

            context->PSSetShader(graphics.HoleBlurPS(), nullptr, 0);
            for (int blurPass = 0; blurPass < 2; ++blurPass)
            {
                const Target2D& source = blurPass == 0 ? targets.holeA : targets.holeB;
                const Target2D& destination = blurPass == 0 ? targets.holeB : targets.holeA;
                post.holeBlur[0] = blurPass == 0 ? 1.0f : 0.0f;
                post.holeBlur[1] = blurPass == 0 ? 0.0f : 1.0f;
                UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
                ID3D11RenderTargetView* rtv = destination.rtv.Get();
                context->OMSetRenderTargets(1, &rtv, nullptr);
                ID3D11ShaderResourceView* sourceSrv = source.srv.Get();
                context->PSSetShaderResources(0, 1, &sourceSrv);
                drawTiles();
                ID3D11ShaderResourceView* nullHole = nullptr;
                context->PSSetShaderResources(0, 1, &nullHole);
            }
        }

        {
            D3D11_VIEWPORT vp{ 0.0f, 0.0f, static_cast<float>(outputWidth), static_cast<float>(outputHeight), 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            auto* rtv = (exposure == Exposure::first ? targets.exposure : targets.scene).rtv.Get();
            context->OMSetRenderTargets(1, &rtv, nullptr);
            context->ClearRenderTargetView(rtv, clearZero);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            ID3D11ShaderResourceView* srvs[3] = { targets.stars.srv.Get(),
                exposure == Exposure::second ? targets.exposure.srv.Get() : nullptr, targets.holeA.srv.Get() };
            context->PSSetShaderResources(0, 3, srvs);
            context->PSSetSamplers(0, 1, &sampler);
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
            context->PSSetShader(graphics.CompositePS(), nullptr, 0);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context->Draw(3, 0);
        }

        // Only foreground transits and close encounters bypass the background
        // lens. They still pass through the same bloom, exposure and optics.
        if (count > 0)
        {
            frame.encounterInfo[1] = 1;
            UpdateConstantBuffer(frameBuffer_.Get(), &frame, sizeof(frame));
            context->VSSetConstantBuffers(0, 1, &frameCb);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
            context->OMSetBlendState(graphics.AdditiveBlend(), nullptr, 0xFFFFFFFFu);
            context->VSSetShader(graphics.StarVS(), nullptr, 0);
            context->PSSetShader(graphics.StarPS(), nullptr, 0);
            context->DrawInstanced(4, kMeteorSlots + UINT(count), 0, 0);
            context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
            context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
        }

        // Release all scene inputs before the next tile update.
        ID3D11ShaderResourceView* nullBeam = nullptr;
        context->PSSetShaderResources(2, 1, &nullBeam);

        if (exposure == Exposure::first)
        {
            context->PSSetShaderResources(0, 1, &nullBeam);
            context->OMSetRenderTargets(0, nullptr, nullptr);
            return;
        }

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

        FinishScene(graphics, targets, post, finalRtv);
    }

    void Renderer::FinishScene(Graphics& graphics, const SceneTargets& targets, const PostConstants& post,
                               ID3D11RenderTargetView* finalRtv)
    {
        auto* context = graphics.Context();
        auto* sampler = graphics.LinearSampler();
        auto* postCb = postBuffer_.Get();
        context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context->VSSetShader(graphics.FullscreenVS(), nullptr, 0);
        // 6. Final tone mapping to the output surface.
        {
            UpdateConstantBuffer(postBuffer_.Get(), &post, sizeof(post));

            D3D11_VIEWPORT vp{ 0.0f, 0.0f, post.target[0], post.target[1], 0.0f, 1.0f };
            context->RSSetViewports(1, &vp);
            context->OMSetRenderTargets(1, &finalRtv, nullptr);
            ID3D11ShaderResourceView* srvs[2] = { targets.scene.srv.Get(), targets.bloomUp[0].srv.Get() };
            context->PSSetShaderResources(0, 2, srvs);
            ID3D11ShaderResourceView* halation = targets.bloomDown[1].srv.Get();
            context->PSSetShaderResources(3, 1, &halation);
            context->PSSetSamplers(0, 1, &sampler);
            context->PSSetConstantBuffers(1, 1, &postCb);
            context->PSSetShader(graphics.FinalPS(), nullptr, 0);
            context->Draw(3, 0);
        }

        // Reuse the same 1/16-size light field as the browser. The portal lens
        // samples the ungraded sky, without bending text or a camera feed.
        if (&targets == &windowTargets_ && graphics.D2DTarget())
            graphics.SetMenuLighting(targets.bloomUp.back().srv.Get(), targets.scene.srv.Get(),
                std::exp2(post.postParams[0]) * (0.75f + 0.45f * post.postParams[1]));

        // Release bindings before Direct2D or the next frame touches the back buffer.
        ID3D11ShaderResourceView* nullSrvs[4] = {};
        context->PSSetShaderResources(0, 4, nullSrvs);
        ID3D11RenderTargetView* nullRtv[1] = { nullptr };
        context->OMSetRenderTargets(1, nullRtv, nullptr);
        context->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFFu);
    }

    bool Renderer::RenderFrame(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe,
        float universeTime, std::wstring& error)
    {
        if (!EnsureCloudBuffer(graphics, settings.quality, error) || !EnsureWindowTargets(graphics, settings, error)) return false;
        RenderScene(graphics, settings, camera, universe, universeTime, windowTargets_,
            graphics.Width(), graphics.Height(), graphics.BackBufferRtv(), detailTarget_ < 0 ? nullptr : detail_.data());
        graphics.Context()->Flush();
        return true;
    }

    bool Renderer::MovieTargets(Graphics& g, std::wstring& error)
    {
        return CreateSceneTargets(g,g.Width(),g.Height(),1.f,windowTargets_,error);
    }

    void Renderer::MovieFrame(Graphics& g,const Settings& s,const Camera& camera,Universe& universe,
        float time,const std::array<float,16>* electron,bool still)
    {
        std::wstring error;
        if (!EnsureCloudBuffer(g, s.quality, error)) throw error;
        const bool integrate = !still && !s.paused;
        if (integrate && !windowTargets_.exposure.srv &&
            !CreateTarget(g.Width(), g.Height(), DXGI_FORMAT_R16G16B16A16_FLOAT, true, windowTargets_.exposure))
            throw std::wstring(L"Movie exposure allocation failed");
        movieElectron_ = electron;
        // Two midpoint samples over a 180-degree shutter at 30 fps. Forecast
        // on a copy so neither UI timing nor the next frame's flight advances.
        for (int i = 0; i < (integrate ? 2 : 1); ++i)
        {
            const float dt = integrate ? float(2 * i + 1) / 240.f : 0.f;
            const float instant = time + dt * s.motionSpeed;
            Settings material = s;
            material.cloudTime += dt * s.motionSpeed * s.currents;
            Camera sample = camera;
            if (integrate) sample.Update(dt, material, {}, universe, instant);
            sample.shutterRotation = sample.shutterTravel = {};
            const auto part = !integrate ? Exposure::single : (i ? Exposure::second : Exposure::first);
            RenderScene(g,material,sample,universe,instant,windowTargets_,g.Width(),g.Height(),g.BackBufferRtv(),nullptr,part);
        }
        movieElectron_ = nullptr;
    }

    bool Renderer::RenderStill(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
        uint32_t width, uint32_t height, std::wstring& savedPath, std::wstring& error)
    {
        // The live frame is already presented. Its HDR and bloom surfaces can
        // be rebuilt by EnsureWindowTargets on the next frame, even on failure.
        ReleaseWindowTargets(graphics);
        if (!EnsureCloudBuffer(graphics, settings.quality, error)) return false;
        SceneTargets stillTargets;
        if (!CreateSceneTargets(graphics, width, height, 1.0f, stillTargets, error)) return false;

        Target2D finalTarget;
        if (!CreateTarget(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, false, finalTarget))
        {
            error = L"Still output allocation failed.";
            return false;
        }

        RenderScene(graphics, settings, camera, universe, universeTime, stillTargets, width, height, finalTarget.rtv.Get());
        ReleaseSceneTargets(stillTargets);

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
        hr = ReadPixels(context, staging.Get(), mapped, graphics.CpuRendering());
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
        starColors_.Reset();
        frameBuffer_.Reset();
        cloudOutput_.Reset();
        cloudSites_.Reset();
        ResetClouds();
        cloudCapacity_ = Quality::count;
        densitySrv_.Reset();
        atlasSrv_.Reset();
        atlasTexture_.Reset();
        graphics_ = nullptr;
    }
}
