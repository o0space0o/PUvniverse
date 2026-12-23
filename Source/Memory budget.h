#pragma once

#include <windows.h>
#include <cstdint>

namespace star
{
    inline constexpr uint64_t MiB = 1024ull * 1024;
    inline constexpr uint64_t ramReserve = 2048 * MiB;
    inline constexpr uint64_t memoryMargin = 256 * MiB;
    inline constexpr uint64_t videoHeadroom = 640 * MiB;

    // Available RAM already includes reusable standby pages. Leave extra room
    // for concurrent driver allocations and budget commit separately.
    constexpr bool FitsMemory(uint64_t physical, uint64_t commit, uint64_t extra)
    {
        return physical >= ramReserve + memoryMargin && extra <= physical - ramReserve - memoryMargin &&
            commit >= memoryMargin && extra <= commit - memoryMargin;
    }

    inline bool MemoryAvailable(uint64_t extra = 0)
    {
        MEMORYSTATUSEX status{};
        status.dwLength = sizeof(status);
        return GlobalMemoryStatusEx(&status) && FitsMemory(status.ullAvailPhys, status.ullAvailPageFile, extra);
    }

    // Swap chain, UI, scene copy, full-size HDR buffers, volume and bloom.
    constexpr uint64_t SurfaceMemory(uint32_t width, uint32_t height)
    {
        return uint64_t(width) * height * 48 + 64 * MiB;
    }
}
