#pragma once

#include "Settings.h"
#include <array>

namespace star
{
    struct WorldPosition
    {
        double x = 0.0;
        double y = 0.0;
        double z = 0.0;
    };

    inline constexpr WorldPosition kStartPosition{ 40.0, 26.0, -210.0 };

    struct Vec3
    {
        float x = 0.0f;
        float y = 0.0f;
        float z = 0.0f;
    };

    inline Vec3 operator+(Vec3 a, Vec3 b) { return { a.x + b.x, a.y + b.y, a.z + b.z }; }
    inline Vec3 operator-(Vec3 a, Vec3 b) { return { a.x - b.x, a.y - b.y, a.z - b.z }; }
    inline Vec3 operator*(Vec3 a, float s) { return { a.x * s, a.y * s, a.z * s }; }

    inline float Dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
    inline float Length(Vec3 a) { return std::sqrt(Dot(a, a)); }

    inline Vec3 Cross(Vec3 a, Vec3 b)
    {
        return { a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x };
    }

    inline Vec3 Normalize(Vec3 a)
    {
        const float length = Length(a);
        return length > 1e-6f ? a * (1.0f / length) : Vec3{ 0.0f, 0.0f, 1.0f };
    }

    struct FlightInput
    {
        float forward = 0.0f;
        float strafe = 0.0f;
        float lift = 0.0f;
        bool boost = false;
        bool aiming = false;
    };

    class Universe;
    enum class SystemKind;
    struct NearbySystem;

    class Camera
    {
    public:
        Camera();

        void Reset();
        void PointAt(const NearbySystem& target, SystemKind kind);
        std::array<double, 4> Orientation() const;
        void Look(float deltaX, float deltaY);
        void Update(float deltaTime, const Settings& settings, const FlightInput& input, const Universe& universe, float time);

        WorldPosition position{};
        Vec3 forward{};
        Vec3 right{};
        Vec3 up{};
        Vec3 velocity{};
        Vec3 thrust{};
        Vec3 shutterRotation{};
        Vec3 shutterTravel{};
    private:
        struct Rotation {
            double x = 0, y = 0, z = 0, w = 1;
            Rotation operator*(const Rotation& b) const;
        } orientation_, previous_;
        struct Turn {
            uint32_t key;
            SystemKind kind;
            Vec3 direction;
            float duration, elapsed;
        } turn_{};
        void Steer(float dt, const Universe& universe, float time);
        void PlanTurn(uint32_t seed, bool galaxy);
        void Cruise(double dt, uint32_t seed, bool galaxy);
        Vec3 Move(float deltaTime, float exposure, const Settings& settings, const FlightInput& input);
        void Rotate(double x, double y);
        void UpdateAxes();
        double flightTime_ = 0.0;
        uint32_t leg_ = 0;
        struct Arc { double hold, duration, pitch, yaw; } arc_{};
        std::array<Vec3,4> history_{};
    };
}
