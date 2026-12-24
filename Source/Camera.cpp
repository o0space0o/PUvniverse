#include "Camera.h"
#include "Universe.h"

namespace star
{
    namespace
    {
        constexpr float kShutterSeconds = 1.0f / 120.0f;
        constexpr double kLookSensitivity = 0.0021;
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
        orientation_ = {};
        Rotate(0, 0.04);
        Rotate(-0.02, 0);
        previous_ = orientation_;
        velocity = {};
        shutterRotation = {};
        shutterTravel = {};
    }

    void Camera::PointAt(const NearbySystem& target, SystemKind kind)
    {
        const auto direction = Normalize(target.offset);
        const float angle = std::atan2(Length(Cross(forward, direction)), Dot(forward, direction));
        // A quarter turn takes 5.7 seconds. Give small corrections time to
        // ease in and out too, without changing manual look or flight speed.
        turn_ = {target.key, kind, direction, 1.30f + 2.80f * angle, 0.f};
    }

    void Camera::Steer(float dt, const Universe& universe, float time)
    {
        // Follow this exact object's orbit only during the slew. If it leaves
        // the survey, finish toward the last bearing without changing targets.
        auto& t = turn_;
        // Allow a short correction if motion near a pole hit the speed cap.
        // Never keep chasing a target that the observer has flown past.
        if (t.elapsed < t.duration + 4.f) {
            for (const auto& system : universe.Survey(position, time, t.kind)) {
                if (system.key != t.key) continue;
                t.direction = Normalize(system.offset);
                break;
            }
        }
        // Fraction of the remaining angle consumed by this cubic ease step.
        // Bound the rate even if a nearby target crosses directly overhead.
        const auto remaining = [](float x) { return (1.f-x)*(1.f-x)*(1.f+2.f*x); };
        const float prior = t.elapsed / t.duration;
        t.elapsed += dt;
        const float weight = t.elapsed >= t.duration ? 1.f :
            1.f - remaining(t.elapsed / t.duration) / std::max(remaining(prior), 1e-12f);
        // Shortest arc in the current camera frame. A target directly
        // behind has no preferred axis, so start toward screen right.
        const float x = Dot(t.direction, right), y = Dot(t.direction, up);
        const float radial = std::hypot(x, y), z = Dot(t.direction, forward);
        const float angle = std::atan2(radial, z);
        const float step = std::min(0.55f * dt, angle * std::clamp(weight, 0.f, 1.f));
        if (radial > 1e-6f) Rotate(-y * step / radial, x * step / radial);
        else if (z < 0.f) Rotate(0, step);
        if (t.elapsed >= t.duration && angle <= step + 1e-6f) turn_ = {};
    }

    void Camera::Look(float deltaX, float deltaY)
    {
        if (deltaX || deltaY) turn_ = {};
        Rotate(deltaY * kLookSensitivity, deltaX * kLookSensitivity);
    }

    Camera::Rotation Camera::Rotation::operator*(const Rotation& b) const
    {
        return { w*b.x + x*b.w + y*b.z - z*b.y, w*b.y - x*b.z + y*b.w + z*b.x,
                 w*b.z + x*b.y - y*b.x + z*b.w, w*b.w - x*b.x - y*b.y - z*b.z };
    }

    void Camera::Rotate(double x, double y)
    {
        // Compose one axis-angle step about the local screen axes. Keep all
        // three axes through the poles, where world up cannot define right.
        const double angle = std::hypot(x, y);
        if (angle == 0) return;
        const double s = std::sin(angle * 0.5) / angle;
        const auto q = orientation_ * Rotation{x*s, y*s, 0, std::cos(angle * 0.5)};
        const double n = 1.0 / std::sqrt(q.x*q.x + q.y*q.y + q.z*q.z + q.w*q.w);
        orientation_ = { q.x*n, q.y*n, q.z*n, q.w*n };
        UpdateAxes();
    }

    std::array<double, 4> Camera::Orientation() const
    {
        return {orientation_.x, orientation_.y, orientation_.z, orientation_.w};
    }

    void Camera::UpdateAxes()
    {
        const auto [i,j,k,w] = orientation_;
        right   = { float(1-2*(j*j+k*k)), float(2*(i*j+w*k)), float(2*(i*k-w*j)) };
        up      = { float(2*(i*j-w*k)), float(1-2*(i*i+k*k)), float(2*(j*k+w*i)) };
        forward = { float(2*(i*k+w*j)), float(2*(j*k-w*i)), float(1-2*(i*i+j*j)) };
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
                Rotate(-0.021 * std::sin(t * 0.083 + 0.6) * deltaTime,
                    (0.037 * std::sin(t * 0.11) + 0.018 * std::sin(t * 0.37 + 1.4)) * deltaTime);
            }
        }
        const float exposure = std::min(deltaTime, kShutterSeconds);
        const Vec3 travel = settings.paused ? Vec3{} : Move(deltaTime, exposure, settings, input);
        if (turning) Steer(deltaTime, universe, time);
        const float fraction = exposure / std::max(deltaTime, 0.0001f);
        // The relative quaternion gives the actual local shutter sweep,
        // including roll, without a discontinuity after a complete turn.
        const auto delta = Rotation{-previous_.x, -previous_.y, -previous_.z, previous_.w} * orientation_;
        previous_ = orientation_;
        const double sine = std::hypot(delta.x, delta.y, delta.z);
        const double scale = sine < 1e-12 ? 0.0 :
            2.0 * fraction * std::atan2(sine, std::abs(delta.w)) / std::copysign(sine, delta.w);
        shutterRotation = { float(delta.x*scale), float(delta.y*scale), float(delta.z*scale) };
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
            desired = (forward * forwardAmount + right * strafeAmount + up * liftAmount) * scale;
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
