#pragma once

#include "Camera.h"
#include "Graphics.h"
#include "Settings.h"
#include "Universe.h"

#include <array>
#include <cstdint>
#include <string>

namespace star
{
    class Renderer
    {
    public:
        bool Initialize(Graphics& graphics, std::wstring& error);
        void Shutdown();
        void ReleaseWindowTargets(Graphics& graphics);
        uint64_t FrameAllocation(const Graphics& graphics, const Settings& settings) const;
        void ResetClouds();
        void UpdateScope(const Settings& settings, float elapsed, bool animated);
        Quality UpdateDetail(Quality requested, float elapsed, bool animated, int ceiling);

        bool RenderFrame(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe, float universeTime, std::wstring& error);

        bool MovieTargets(Graphics& graphics, std::wstring& error);
        void MovieFrame(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe,
            float time, const std::array<float,16>* electron, bool still = false);

        static bool SavePng(const std::wstring& path, uint8_t* pixels, uint32_t width, uint32_t height,
            uint32_t sourcePitch, std::wstring& error);
        bool RenderStill(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
            uint32_t width, uint32_t height, std::wstring& savedPath, std::wstring& error);


    private:
        std::array<float,4> scope_{};
        bool scopeReady_ = false;
        std::array<float, 4> detail_{}, detailStart_{};
        int detailTarget_ = -1;
        float detailProgress_ = 1.f;
        static constexpr int flowSlots = 8;
        struct alignas(16) FrameConstants
        {
            float cloudCenter[4];
            float cloudOffset[4];
            float starOffset[3][4];
            float camRight[4];
            float camUp[4];
            float camForward[4];
            float viewport[4];
            float quality[4];
            float palette[4][4];
            float tuning[4];
            int32_t counts[4];
            int32_t counts2[4];
            float shutterRotation[4];
            float shutterTravel[4];
            float binaryCenters[kSystemSlots][4];
            float binaryKeys[kSystemSlots / 4][4];
            float stars[4], optics[4], gas[4], meteorRates[MeteorHistory::bins];
            float meteorFields[MeteorHistory::bins][4];
            float meteorViews[MeteorHistory::bins][4];
            float meteorAxes[MeteorHistory::bins][4];
            float spectrumWeights[4], encounterInfo[4];
            float encounterHoles[kSystemSlots][4], encounterKeys[kSystemSlots/4][4];
            float distanceStyle[4], distanceOffset[4];
            int32_t flowInfo[4], seedWindow[4];
            float flowSource[flowSlots][4], flowCenter[flowSlots][4];
            float flowPole[flowSlots][4], flowGrid[flowSlots][4], flowAxis[flowSlots][4];
            float detailLight[4], gasSize[4];
        };

        struct alignas(16) PostConstants
        {
            float target[4];
            float postParams[4];
            float extras[4];
            HoleField holes;
            float holeBlur[4];
            float holeFocus[4];
            float grade[4];
            float electron[16];
        };

        struct alignas(16) BloomConstants
        {
            float bloomParams[4];
        };

        const std::array<float,16>* movieElectron_ = nullptr;

        struct Target2D
        {
            Microsoft::WRL::ComPtr<ID3D11Texture2D> texture;
            Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> srv;
            Microsoft::WRL::ComPtr<ID3D11RenderTargetView> rtv;
            uint32_t width = 0;
            uint32_t height = 0;
        };

        struct SceneTargets
        {
            uint32_t width = 0;
            uint32_t height = 0;
            Target2D stars;
            Target2D volume;
            Target2D columns;
            Target2D scene;
            Target2D exposure;
            Target2D holeA;
            Target2D holeB;
            std::array<Target2D, 5> bloomDown;
            std::array<Target2D, 4> bloomUp;
        };

        bool CreateAtlas(Graphics& graphics, std::wstring& error);
        bool CreateDensityLattice(Graphics& graphics, std::wstring& error);
        bool EnsureCloudBuffer(Graphics& graphics, Quality quality, std::wstring& error);
        void PrepareClouds(const Settings& settings, const Camera& camera, FrameConstants& constants);
        bool CreateConstantBuffers(Graphics& graphics, std::wstring& error);
        bool CreateTarget(uint32_t width, uint32_t height, DXGI_FORMAT format, bool shaderResource, Target2D& target);
        bool CreateSceneTargets(Graphics& graphics, uint32_t width, uint32_t height, float volumeScale, SceneTargets& targets, std::wstring& error);
        void ReleaseSceneTargets(SceneTargets& targets);
        bool EnsureVolumeTarget(SceneTargets& targets, float scale, std::wstring& error);
        bool EnsureWindowTargets(Graphics& graphics, const Settings& settings, std::wstring& error);

        int BuildFrameConstants(const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
                                float pixelScale, uint32_t viewportWidth, uint32_t viewportHeight,
                                FrameConstants& constants, HoleField& field) const;
        enum class Exposure { single, first, second };
        void RenderScene(Graphics& graphics, const Settings& settings, const Camera& camera, Universe& universe, float universeTime,
            SceneTargets& targets, uint32_t outputWidth, uint32_t outputHeight, ID3D11RenderTargetView* finalRtv,
            const float* detail = nullptr, Exposure exposure = Exposure::single);
        void FinishScene(Graphics& graphics, const SceneTargets& targets, const PostConstants& post,
                         ID3D11RenderTargetView* finalRtv);
        void UpdateConstantBuffer(ID3D11Buffer* buffer, const void* data, size_t size);

        Graphics* graphics_ = nullptr;
        Microsoft::WRL::ComPtr<ID3D11Texture2D> atlasTexture_;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> atlasSrv_;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> densitySrv_;
        Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> cloudSites_;
        Microsoft::WRL::ComPtr<ID3D11UnorderedAccessView> cloudOutput_;
        Quality cloudCapacity_ = Quality::count;
        Quality cloudQuality_ = Quality::count;
        int cloudBase_[3] = { 0, 0, 0 };
        std::array<int, 3> patchBase_[flowSlots]{};
        int patches_ = 0;
        bool cloudValid_ = false;
        Microsoft::WRL::ComPtr<ID3D11Buffer> frameBuffer_;
        Microsoft::WRL::ComPtr<ID3D11Buffer> starColors_;
        Microsoft::WRL::ComPtr<ID3D11Buffer> postBuffer_;
        Microsoft::WRL::ComPtr<ID3D11Buffer> bloomBuffer_;

        FrameConstants pausedFrame_{};
        HoleField pausedHoles_{};
        bool pausedLight_ = false;
        SceneTargets windowTargets_;
        bool windowTargetsValid_ = false;
    };
}
