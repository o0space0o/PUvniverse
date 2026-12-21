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
        flightTime_ = 0.0;
        yaw = 0.04f;
        pitch = 0.02f;
        velocity = {};
        shutterRotation = {};
        shutterTravel = {};
        previousYaw_ = yaw;
        previousPitch_ = pitch;
        UpdateBasis();
    }

    void Camera::PointAt(Vec3 offset)
    {
        // Carry the current flight speed and strafe into the new view.
        const Vec3 local{ Dot(velocity, right), Dot(velocity, up), Dot(velocity, forward) };
        previousYaw_ = yaw = std::atan2(offset.x, offset.z);
        previousPitch_ = pitch = std::atan2(offset.y, std::hypot(offset.x, offset.z));
        shutterRotation = {};
        shutterTravel = {};
        UpdateBasis();
        velocity = right * local.x + up * local.y + forward * local.z;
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

    void Camera::Update(float deltaTime, const Settings& settings, const FlightInput& input)
    {
        if (settings.autoFlight && !settings.paused)
        {
            // Steering follows flight time, even while the sky is frozen.
            const double t = flightTime_ + 0.5 * deltaTime;
            flightTime_ += deltaTime;
            yaw += float((0.037 * std::sin(t * 0.11) + 0.018 * std::sin(t * 0.37 + 1.4)) * deltaTime);
            pitch += float(0.021 * std::sin(t * 0.083 + 0.6) * deltaTime);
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

        // Integrate the same exponential used for velocity over both the
        // full frame and the last fraction exposed by the camera shutter.
        const float response = -std::expm1(-deltaTime * kVelocityResponse);
        const Vec3 change = (desired - velocity) * response;
        const Vec3 displacement = desired * deltaTime - change * (1.0f / kVelocityResponse);
        velocity = velocity + change;
        position.x += displacement.x;
        position.y += displacement.y;
        position.z += displacement.z;
        const float shutter = std::expm1(exposure * kVelocityResponse) / kVelocityResponse;
        const Vec3 travel = desired * exposure + (velocity - desired) * shutter;
        shutterTravel = { Dot(travel, right), Dot(travel, up), Dot(travel, forward) };
    }
}
