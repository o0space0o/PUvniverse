#include "Camera.h"

namespace star
{
    namespace
    {
        constexpr float kShutterSeconds = 1.0f / 120.0f;
        constexpr float kLookSensitivity = 0.0021f;
        constexpr float kPitchLimit = 1.515f;
        constexpr float kVelocityResponse = 7.5f;
        constexpr float kBoostFactor = 3.6f;
        constexpr float kAutoFlightFactor = 1.3f;
    }

    Camera::Camera()
    {
        Reset();
    }

    void Camera::Reset()
    {
        position = kStartPosition;
        yaw = 0.04f;
        pitch = 0.02f;
        velocity = {};
        shutterRotation = {};
        shutterTravel = {};
        previousYaw_ = yaw;
        previousPitch_ = pitch;
        UpdateBasis();
    }

    void Camera::Look(float deltaX, float deltaY)
    {
        yaw += deltaX * kLookSensitivity;
        pitch -= deltaY * kLookSensitivity;
        pitch = std::clamp(pitch, -kPitchLimit, kPitchLimit);
    }

    void Camera::UpdateBasis()
    {
        const float cosPitch = std::cos(pitch);
        forward = { std::sin(yaw) * cosPitch, std::sin(pitch), std::cos(yaw) * cosPitch };
        right = { std::cos(yaw), 0.0f, -std::sin(yaw) };
        up = Normalize(Cross(forward, right));
    }

    void Camera::Update(float deltaTime, float worldTime, const Settings& settings, const FlightInput& input)
    {
        if (settings.autoFlight && !settings.paused)
        {
            yaw += (0.055f * std::sin(worldTime * 0.11f) + 0.018f * std::sin(worldTime * 0.37f + 1.4f)) * deltaTime;
            pitch += (0.028f * std::sin(worldTime * 0.083f + 0.6f)) * deltaTime;
            pitch = std::clamp(pitch, -kPitchLimit, kPitchLimit);
        }
        UpdateBasis();
        const float exposure = std::min(deltaTime, kShutterSeconds);
        const float fraction = exposure / std::max(deltaTime, 0.0001f);
        const float turn = (yaw - previousYaw_) * fraction;
        shutterRotation = { (previousPitch_ - pitch) * fraction, up.y * turn, forward.y * turn };
        previousYaw_ = yaw;
        previousPitch_ = pitch;
        shutterTravel = {};
        if (settings.paused) return;

        float forwardAmount = input.forward;
        float strafeAmount = input.strafe;
        float liftAmount = input.lift;
        if (settings.autoFlight && !settings.paused)
        {
            forwardAmount += 1.0f;
            strafeAmount *= 0.5f;
            liftAmount *= 0.5f;
        }

        Vec3 desired{};
        const float manualLength = std::sqrt(forwardAmount * forwardAmount + strafeAmount * strafeAmount + liftAmount * liftAmount);
        if (manualLength > 1e-4f)
        {
            const float scale = manualLength > 1.0f ? 1.0f / manualLength : 1.0f;
            desired = (forward * forwardAmount + right * strafeAmount + Vec3{ 0.0f, 1.0f, 0.0f } * liftAmount) * scale;
        }

        float speed = settings.flightSpeed;
        if (settings.autoFlight) speed *= kAutoFlightFactor;
        if (input.boost) speed *= kBoostFactor;
        desired = desired * speed;

        const float response = 1.0f - std::exp(-deltaTime * kVelocityResponse);
        velocity = velocity + (desired - velocity) * response;
        position.x += velocity.x * deltaTime;
        position.y += velocity.y * deltaTime;
        position.z += velocity.z * deltaTime;
        const Vec3 travel = velocity * exposure;
        shutterTravel = { Dot(travel, right), Dot(travel, up), Dot(travel, forward) };
    }
}
