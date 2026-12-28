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

        // Same particle key and bulge axis as DistanceLight. This landmark
        // is fixed in the sky and needs no render-target readback.
        Vec3 GalacticCenter(uint32_t seed)
        {
            uint32_t key = uint32_t(0x5926b4d7ull * 0x9e3779b9u) ^ (seed * 0x27d4eb2du);
            key ^= key >> 16;
            const auto axis = [key](uint32_t salt) {
                uint32_t h = key + salt;
                h = (h ^ (h >> 16)) * 0x7feb352du;
                h = (h ^ (h >> 15)) * 0x846ca68bu;
                return double((h ^ (h >> 16)) >> 8) / 16777216.0 - 0.5;
            };
            const double yaw = .88 * axis(0x9e3779b9u), pitch = .32 * axis(0x85ebca6bu);
            return {float(std::sin(yaw)*std::cos(pitch)), float(std::sin(pitch)), float(std::cos(yaw)*std::cos(pitch))};
        }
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
        leg_ = 0;
        history_ = {};
        orientation_ = {};
        Rotate(0, 0.04);
        Rotate(-0.02, 0);
        previous_ = orientation_;
        velocity = {};
        thrust = {};
        shutterRotation = {};
        shutterTravel = {};
    }

    void Camera::PointAt(const NearbySystem& target, SystemKind kind)
    {
        flightTime_ = 0.0;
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
        if (deltaX || deltaY) {
            turn_ = {};
            flightTime_ = 0.0;
        }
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

    void Camera::PlanTurn(uint32_t seed, bool galaxy)
    {
        const auto pick = [key = seed + leg_](int salt) { return RandomInt(key, salt) / 2147483648.0; };
        // Keep the first view behind us, then frame less recently seen sky.
        if (Dot(history_[0],forward) < .98f) {
            for (size_t i = history_.size()-1; i; --i) history_[i] = history_[i-1];
            history_[0] = forward;
        }
        const Vec3 center = galaxy ? GalacticCenter(seed) : Vec3{};
        double best = -2.0;
        for (int i = 0; i < (leg_ ? 10 : 1); ++i) {
            const int salt = 87 + 3*i;
            const double tilt = (pick(salt)-.5) * (leg_ ? 2.1 : 1.16);
            const double angle = !leg_ ? 2.84 + .60*pick(88) :
                (leg_ == 1 ? 1.45 + .65*pick(salt+1) : 1.28 + 1.60*pick(salt+1));
            const double x = std::sin(tilt), y = std::cos(tilt) * (pick(salt+2)<.5 ? -1 : 1);
            const Vec3 end = forward*float(std::cos(angle)) + (right*float(y) - up*float(x))*float(std::sin(angle));
            float closest = -1.f;
            for (const Vec3 old : history_) closest = std::max(closest, Dot(end, old));
            // A soft bonus for the bulge about 22 degrees off axis. Repeated
            // headings still lose to genuinely different parts of the sky.
            const double score = -closest + .28*std::max(0., 1.-7.*std::abs(Dot(center,end)-.927));
            if (score <= best) continue;
            best = score;
            arc_ = {leg_ ? 8.5 + 5.*pick(118) : 9.,
                leg_ ? std::max(19., angle*8.6) + 4.*pick(119) : 28., angle*x, angle*y};
        }
    }

    void Camera::Cruise(double dt, uint32_t seed, bool galaxy)
    {
        // A straight run after manual input or a target lock gives the view
        // time to settle. Integrate the arc exactly, including its last frame.
        const auto arc = [this](double t) {
            const double u = std::clamp((t - arc_.hold) / arc_.duration, 0.0, 1.0);
            return u*u*(3.0 - 2.0*u);
        };
        while (dt > 0) {
            if (flightTime_ == 0) PlanTurn(seed, galaxy);
            const double length = arc_.hold + arc_.duration;
            const double step = std::min(dt, length - flightTime_);
            const double swept = arc(flightTime_ + step) - arc(flightTime_);
            if (swept > 0) Rotate(swept * arc_.pitch, swept * arc_.yaw);
            flightTime_ += step;
            dt -= step;
            if (flightTime_ >= length) { flightTime_ = 0; ++leg_; }
        }
    }

    void Camera::Update(float deltaTime, const Settings& settings, const FlightInput& input,
                        const Universe& universe, float time)
    {
        const bool turning = turn_.duration > 0;
        if (input.aiming) flightTime_ = 0.0;
        else if (settings.autoFlight && !settings.paused && !settings.reducedMotion && !turning)
            Cruise(deltaTime, universe.ParticleSeed(), settings.milkyWay > 0 && settings.coreLight > 0);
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
        const bool thrusting = settings.autoFlight || manualLength > 1e-4f;
        thrust = thrusting ? desired : velocity;
        if (thrusting)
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
