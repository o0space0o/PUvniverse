#include "Camera.h"
#include "Universe.h"

namespace star
{
    namespace
    {
        constexpr float kShutterSeconds = 1.0f / 120.0f;
        constexpr float kLookSensitivity = 0.0021f;
        constexpr float kPitchLimit = 1.57079f;

        // Unwrap around the previous bearing so a crossing of ±pi never
        // changes the direction of a turn already in progress.
        float Bearing(Vec3 offset, float previous)
        {
            if (std::hypot(offset.x, offset.z) < 1e-6f) return previous;
            const float delta = std::atan2(offset.x, offset.z) - previous;
            return previous + std::atan2(std::sin(delta), std::cos(delta));
        }
        constexpr float kThrustResponse = 4.5f;
        constexpr float kAutoFlightFactor = 1.3f;
    }

    Camera::Camera()
    {
        Reset();
    }

    void Camera::Reset()
    {
        turn_ = {};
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

    void Camera::PointAt(const NearbySystem& target, SystemKind kind)
    {
        const auto v = target.offset;
        const float heading = Bearing(v, yaw);
        const float elevation = std::atan2(v.y, std::hypot(v.x, v.z));
        const float angle = std::hypot(heading - yaw, elevation - pitch);
        turn_ = {target.key, kind, heading, elevation, 0.60f + 0.52f * angle, 0.f};
    }

    void Camera::Steer(float dt, const Universe& universe, float time)
    {
        // Follow this exact object's orbit only during the slew. If it leaves
        // the survey, finish toward the last bearing without changing targets.
        auto& t = turn_;
        if (t.elapsed < t.duration) {
            for (const auto& system : universe.Survey(position, time, t.kind)) {
                if (system.key != t.key) continue;
                const auto v = system.offset;
                t.yaw = Bearing(v, t.yaw);
                t.pitch = std::atan2(v.y, std::hypot(v.x, v.z));
                break;
            }
        }
        // Fraction of the remaining angle consumed by this cubic ease step.
        // Bound the rate even if a nearby target crosses directly overhead.
        const auto remaining = [](float x) { return (1.f-x)*(1.f-x)*(1.f+2.f*x); };
        const float prior = t.elapsed / t.duration;
        t.elapsed = std::min(t.duration, t.elapsed + dt);
        const float weight = t.elapsed >= t.duration ? 1.f :
            1.f - remaining(t.elapsed / t.duration) / std::max(remaining(prior), 1e-12f);
        const float dx = t.yaw - yaw, dy = t.pitch - pitch;
        const float limit = 3.f * dt / std::max(std::hypot(dx, dy), 1e-6f);
        const float step = std::clamp(weight, 0.f, limit);
        yaw += dx * step;
        pitch += dy * step;
        if (step >= 1.f) turn_ = {};
    }

    void Camera::Look(float deltaX, float deltaY)
    {
        if (deltaX || deltaY) turn_ = {};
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

    void Camera::Update(float deltaTime, const Settings& settings, const FlightInput& input,
                        const Universe& universe, float time)
    {
        const bool turning = turn_.duration > 0;
        if (settings.autoFlight && !settings.paused)
        {
            const double t = flightTime_ + 0.5 * deltaTime;
            flightTime_ += deltaTime;
            if (!turning) {
                yaw += float((0.037 * std::sin(t * 0.11) + 0.018 * std::sin(t * 0.37 + 1.4)) * deltaTime);
                pitch += float(0.021 * std::sin(t * 0.083 + 0.6) * deltaTime);
                pitch = std::clamp(pitch, -kPitchLimit, kPitchLimit);
            }
        }
        if (!turning) UpdateBasis();
        const float exposure = std::min(deltaTime, kShutterSeconds);
        const Vec3 travel = settings.paused ? Vec3{} : Move(deltaTime, exposure, settings, input);
        if (turning) {
            Steer(deltaTime, universe, time);
            UpdateBasis();
        }
        const float fraction = exposure / std::max(deltaTime, 0.0001f);
        const float turn = (yaw - previousYaw_) * fraction;
        shutterRotation = { (previousPitch_ - pitch) * fraction, up.y * turn, forward.y * turn };
        previousYaw_ = yaw;
        previousPitch_ = pitch;
        shutterTravel = { Dot(travel, right), Dot(travel, up), Dot(travel, forward) };
    }

    Vec3 Camera::Move(float deltaTime, float exposure, const Settings& settings, const FlightInput& input)
    {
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
        if (input.boost) speed *= settings.boostGain;
        desired = desired * speed;

        // Inertial flight: thrust accelerates toward the requested velocity,
        // while releasing the controls conserves momentum and coasts. Holding
        // the opposite direction brakes, so the same integration serves both
        // the full frame and the fraction exposed by the open shutter.
        Vec3 travel{};
        // Reverse cancels auto thrust, requesting a stop. Only manual flight can coast.
        if (settings.autoFlight || manualLength > 1e-4f)
        {
            const float response = -std::expm1(-deltaTime * kThrustResponse);
            const Vec3 change = (desired - velocity) * response;
            const Vec3 displacement = desired * deltaTime - change * (1.0f / kThrustResponse);
            velocity = velocity + change;
            position.x += displacement.x;
            position.y += displacement.y;
            position.z += displacement.z;
            const float shutter = std::expm1(exposure * kThrustResponse) / kThrustResponse;
            travel = desired * exposure + (velocity - desired) * shutter;
        }
        else
        {
            position.x += velocity.x * deltaTime;
            position.y += velocity.y * deltaTime;
            position.z += velocity.z * deltaTime;
            travel = velocity * exposure;
        }
        return travel;
    }
}
