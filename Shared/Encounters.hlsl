// Ordinary flybys and close encounters share the same emission and cooling.
// Orbital distances use apparent shadow radii, times use simulation seconds.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define rsqrt inversesqrt
#endif

#ifndef METEOR_MATERIAL_DEFINED
#define METEOR_MATERIAL_DEFINED
// Visible meteoritic emission families. Mix them in linear light.
float3 MeteorMaterial(float u)
{
    if (u < 0.29) return float3(1.00, 0.24, 0.012); // sodium
    if (u < 0.55) return float3(0.01, 0.96, 0.54);  // magnesium
    if (u < 0.79) return float3(0.045, 0.30, 1.00); // iron line blend
    if (u < 0.92) return float3(0.46, 0.055, 1.00); // ionized calcium
    return float3(0.12, 1.00, 0.035);                // nickel
}
#endif

#ifdef TRANSIT_FRAGMENT
float MeteorEnvelope(float life)
{
    return smoothstep(0.0, 0.14, life);
}

float3 MeteorSample(float2 local, float3 color, float3 shape, float4 wake, float2 projection, float exitPhase)
{
    float width = shape.y;
    // At contact the geometry stops at the last point on the path. Move
    // the light along that path into the cut, keeping the cut at x = 0.
    float travel = exitPhase * max(shape.z, 1.0 + 3.5 * width);
    float along = local.x + max(travel, 0.0);
    float edge = smoothstep(0.0, max(0.75, width), local.x - min(travel, 0.0));
    float s = saturate(along / shape.z);
    float projectedFraction = s * projection.x;
    // Interpolate the depth ratio along this short wake for emission time.
    float delay = wake.z * projectedFraction / lerp(projection.y, 1.0, projectedFraction);
    float pastEmission = MeteorEnvelope((wake.y - delay) / wake.w);
    float elapsed = delay / (0.022 + 0.090 * wake.x);
    float cooling = exp(-elapsed);
    float taper = 1.0 - smoothstep(0.25, 1.0, s);
    float trail = pastEmission * cooling * taper * smoothstep(-width, width, along);
    float life = wake.y / wake.w;
    float head = MeteorEnvelope(life)
        * exp(-0.5 * along * along / (1.15 * width * width + 0.08333333));

    // Conserve energy across the spreading wake and integrate the narrow
    // profile over a sensor pixel as it crosses subpixel boundaries.
    float dispersed = smoothstep(0.0, 1.15, elapsed);
    float sigma = width * (1.0 + 1.05 * dispersed);
    float inverseSpread = rsqrt(sigma * sigma + 0.08333333);
    float across = local.y * inverseSpread;
    float filament = width * inverseSpread * exp(-0.5 * across * across);
    float3 hot = lerp(color, float3(1.0, 0.97, 0.93), 0.66 + 0.25 * wake.x);
    float3 lines = lerp(hot, color, smoothstep(0.0, 0.16, elapsed));
    float3 light = filament * (lines * trail * 1.20 + hot * head * (1.0 + wake.x));

    // Only the most energetic fireballs shed bright fragments. Their lag
    // and lateral separation grow from the same point during the flash.
    if (wake.x > 0.64)
    {
        float split = smoothstep(0.28, 0.79, life);
        float sparks = smoothstep(0.64, 0.80, wake.x) * smoothstep(0.0, 0.14, split)
                     * (1.0 - smoothstep(0.38, 1.0, split)) * smoothstep(4.0, 14.0, shape.z / width);
        float side = color.g > color.r ? 1.0 : -1.0;
        float2 delta = float2(along, local.y * side);
        float2 first = delta - split * float2(0.32 * shape.z, 5.2 * width);
        float2 second = delta - split * float2(0.55 * shape.z, -3.8 * width);
        float variance = 0.40 * width * width + 0.08333333;
        float2 power = exp(-0.5 * float2(dot(first, first), dot(second, second)) / variance);
        light += hot * sparks * dot(power, float2(0.42, 0.24)) * (0.40 * width * width / variance);
    }

    // Let the camera supply the only glow. Roll off intense flashes before
    // bloom spreads them, keeping the dim end of the wake and its hue intact.
    light *= shape.x;
    float peak = max(light.r, max(light.g, light.b));
    float excess = max(peak - 1.0, 0.0);
    return edge * light * (1.0 - (excess / max(peak, 1.0)) * (excess / (1.45 + excess)));
}

float3 TransitLight(float2 local, float3 color, float3 shape, float4 wake, float2 projection,
                    float2 center, float radius, float curve, float2 depth, float exitPhase)
{
    float behind = smoothstep(-0.15, 0.15, depth.x + depth.y * local.x);
    float edge = smoothstep(-0.55, 0.55, length(local - center) - radius);
    float s = saturate(local.x / max(shape.z, 0.0001));
    local.y -= 4.0 * s * (1.0 - s) * curve;
    return MeteorSample(local, color, shape, wake, projection, exitPhase) * lerp(1.0, edge, behind);
}
#else
float MeteorRate(uint bin)
{
#ifdef GL_ES
    return meteorRates[bin];
#else
    return meteorRates[bin / 4u][bin % 4u];
#endif
}

// The launch lens controls apparent speed and angular coverage. Invert the
// stereographic projection only at birth. Head and tail then travel in 3D.
float3 LaunchRay(float3 forward, float3 right, float3 up, float2 plane)
{
    float r2 = dot(plane, plane);
    return (forward * (1.0 - r2) + 2.0 * (right * plane.x + up * plane.y)) / (1.0 + r2);
}

// Only foreground trails near a lens bypass the background pass. Blend
// outside the affected area to avoid a cut at the edge of the dust column.
float TransitWeight(float2 head, float distanceToHead, float trail)
{
    float front = 0.0;
    for (int i = 0; i < int(encounterInfo.x); ++i)
    {
        float4 hole = encounterHoles[i];
        if (hole.z <= 0.45) continue;
        float separation = length((head - hole.xy) * viewport.xy * 0.5) - trail;
        float weight = 1.0 - smoothstep(10.0 * hole.z, 13.0 * hole.z, separation);
        float depth = smoothstep(-2.0, 2.0, hole.w - distanceToHead);
        front += (1.0 - front) * weight * depth;
        if (weight > 0.999) break;
    }
    return encounterInfo.y > 0.5 ? front : 1.0 - front;
}

void SetMeteorVertex(uint vertexId, uint slot, inout StarVaryings o)
{
    o.kind = 1.0;

    // At most one ordinary launch and one surge can start in each interval.
    // Retain the original random keys for both kinds of launch.
    float ticks = cloudCenter.w * 10.0;
    float start = floor(ticks) - float(slot / 2u);
    uint birth = uint(start + 24.0);
    uint bin = birth % 24u;
    bool surgeSlot = (slot & 1u) != 0u;
    uint lane = surgeSlot ? 3u : 0u;
    float rate = MeteorRate(bin) / 3.0;
    if (rate <= 0.0) return;
    uint eventKey = ParticleKey(4u * birth + lane + 0x632be5abu);
    float3 schedule = ParticleRandom(eventKey);
    // Slow the whole flyby clock, including the wake, to keep its shape.
    float age = (ticks - start - (0.02 + 0.96 * schedule.x)) * 0.072;
    if (age <= 0.0) return;
    if (!surgeSlot && schedule.z >= 1.24 * rate) return;

    // A passing stream has a shared radiant, a soft peak and some scatter.
    // The everyday streaks continue between the denser groups.
    float3 stream = ParticleRandom(ParticleKey(birth / 68u + 0x21c5aee9u));
    float phase = float(birth % 68u) - (15.0 + 38.0 * stream.x);
    float surge = 1.0 - smoothstep(2.0, 7.0 + 7.0 * stream.z, abs(phase));
    if (surgeSlot && schedule.z >= surge * min(1.0, rate)) return;

    float3 event = ParticleRandom(eventKey + 0xc13fa9a9u);
    float3 body = ParticleRandom(eventKey + 0xad90777du);
    float fireball = smoothstep(0.90, 1.0, body.x);
    float duration = 0.22 + 0.20 * event.x * event.x + 0.09 * fireball;
    float wakeDuration = (0.046 + 0.047 * event.y * event.y + 0.014 * fireball) * lensStyle.w;
    if (age >= duration + wakeDuration) return;

    float4 view = meteorViews[bin];
    // Forward alone loses roll and cannot define a horizon at either pole.
    // Use both axes from the same launch, even through a full inversion.
    float4 axisAtLaunch = meteorAxes[bin];
    float3 right = axisAtLaunch.xyz;
    float3 up = cross(view.xyz, right);
    float3 location = ParticleRandom(eventKey + 0x91e10da5u);
    float3 flight = ParticleRandom(eventKey + 0xd192ed03u);
    float4 field = meteorFields[bin];
    float amount = axisAtLaunch.w;
    const float baseLens = 0.363970234; // tan(80 degrees / 4)
    float lensRatio = atan(field.w) / 0.34906585;
    float boost = lerp(1.0, lensRatio, amount);
    float speedGain = lerp(1.0, field.w / baseLens * lensRatio, amount);

    // Keep room for the head to light up before reaching the edge. Additional
    // starts use more of the periphery, with a different depth for every ray.
    float2 ndc = (location.xy * 2.0 - 1.0) * (surgeSlot ? float2(0.91, 0.86) : float2(0.68, 0.72));
    float2 plane = ndc * float2(min(view.w, 3.2), 1.0) * field.w;
    float3 ray = LaunchRay(view.xyz, right, up, plane);
    float angle = kTwoPi * flight.x;
    if (surgeSlot || schedule.y < 0.53 * surge)
        angle = kTwoPi * stream.y + (flight.x - 0.5) * 0.84;
    float2 heading = float2(cos(angle), sin(angle));
    // The local tangent of the birth ray prevents end-on flights from
    // degenerating into dots. Add independent radial travel for parallax.
    float3 tangent = right * heading.x + up * heading.y - (view.xyz + ray) * dot(heading, plane);
    float range = lerp(610.0, 1480.0, location.z);
    float speed = (0.34 + 0.39 * flight.z + 0.09 * fireball) * speedGain;
    float3 velocity = range * (tangent * (4.0 * baseLens * speed / (1.0 + dot(plane, plane)))
                              + ray * ((flight.y - 0.5) * 0.48));
    // Keep the exit in the launch frame. Camera motion still reprojects it.
    float flightAge = min(age, duration);
    float3 head = field.xyz + range * ray + velocity * flightAge;
    float history = min(flightAge, wakeDuration);
    float3 tail = head - velocity * history;
    float worldRange = length(head);
    if (worldRange <= 80.0) return;

    float pixel = quality.z;
    float width = pixel * (0.26 + 0.095 * body.y + 0.085 * fireball);
    float pad = 6.5 * width + 1.5;
    float2 projection = float2(camUp.w / camRight.w, camUp.w);
    float headDepth = worldRange + dot(head, camForward.xyz);
    if (headDepth <= camForward.w) return;
    float2 headNdc = float2(dot(head, camRight.xyz), dot(head, camUp.xyz)) * projection / headDepth;

    float tailDepth = length(tail) + dot(tail, camForward.xyz);
    if (tailDepth <= camForward.w) return;
    float2 tailNdc = float2(dot(tail, camRight.xyz), dot(tail, camUp.xyz)) * projection / tailDepth;
    float maxLength = (32.0 + 14.0 * event.y + 5.0 * fireball) * pixel * boost * lensStyle.w;
    float2 margin = abs(headNdc) - (maxLength + pad) * viewport.zw * 2.0;
    if (max(margin.x, margin.y) > 1.0) return;
    float2 delta = (tailNdc - headNdc) * viewport.xy * 0.5;
    float projectedLength = length(delta);
    if (projectedLength <= 0.22 * pixel) return;
    // Near flybys and wide-angle edges can magnify the projected wake.
    float ratio = projectedLength / maxLength;
    float visibleFraction = rsqrt(1.0 + ratio * ratio);
    float lenPx = projectedLength * visibleFraction;
    float passWeight = TransitWeight(headNdc, worldRange, lenPx + pad);
    if (passWeight <= 0.0) return;
    float2 axis = delta / projectedLength;
    float2 acrossAxis = float2(-axis.y, axis.x);
    float along = lerp(-pad, lenPx + pad, (vertexId & 1u) != 0u ? 1.0 : 0.0);
    float across = (vertexId & 2u) != 0u ? pad : -pad;
    float2 offset = axis * along + acrossAxis * across;

    float distanceFade = smoothstep(80.0, 320.0, worldRange)
        * lerp(1.0, 0.80, smoothstep(850.0, 1580.0, worldRange));
    float peakPhase = (flightAge / duration - (0.36 + 0.30 * body.z)) * 8.0;
    float peak = 2.05 + 2.32 * body.x * body.x + fireball * 3.5 * exp(-peakPhase * peakPhase);
    float brightness = peak * distanceFade * boost;
    float3 material = MeteorMaterial(event.z);
    float3 trace = MeteorMaterial(body.z);
    o.position = float4(headNdc + offset * viewport.zw * 2.0, 0.5, 1.0);
    o.local = float2(along, across);
    o.color = lerp(material, trace, 0.02 + 0.07 * body.y);
    o.shape = float3(brightness * passWeight, width, lenPx);
    o.spikes = float4(0.32 + 0.27 * flight.z + 0.23 * fireball, flightAge, history, duration);
    o.incidence = float2(visibleFraction, tailDepth / headDepth);
    o.exitPhase = (age - duration) / wakeDuration;
}

// An inbound parabola ends inside the shadow. A flyby follows both branches
// of the hyperbola. Solving time of flight makes the meteor accelerate near
// periapsis, and lets the wake follow the same orbit at earlier instants.
float2 EncounterOrbit(float life, float peri, float eccentricity, float span, bool capture)
{
    if (capture)
    {
        // Invert Barker's equation, D + D^3/3 = M, on the inbound branch.
        float m = 1.5 * span * max(0.0, 1.0 - life);
        float u = pow(max(1.0, m + sqrt(1.0 + m * m)), 1.0 / 3.0);
        float d = 1.0 / u - u;
        return peri * float2(1.0 - d * d, 2.0 * d);
    }

    // Hyperbolic Kepler equation in s = sinh(H). The positive half solves
    // both branches and avoids cancellation in log(s + sqrt(1+s*s)).
    float time = (2.0 * life - 1.0) * span;
    float s = abs(time) / eccentricity;
    for (int stepIndex = 0; stepIndex < 4; ++stepIndex)
    {
        float c = sqrt(1.0 + s * s);
        s -= (eccentricity * s - log(s + c) - abs(time)) / (eccentricity - 1.0 / c);
    }
    float a = peri / (eccentricity - 1.0);
    return a * float2(eccentricity - sqrt(1.0 + s * s),
                      sign(time) * s * sqrt(eccentricity * eccentricity - 1.0));
}

float3 EncounterView(float3 axis)
{
    return float3(dot(axis, camRight.xyz), dot(axis, camUp.xyz), dot(axis, camForward.xyz));
}

// Match the field's stereographic projection. Return NDC, signed depth
// relative to the lens and the perspective divisor for wake interpolation.
float4 EncounterProject(float2 orbit, float3 axisA, float3 axisB,
                        float3 ray, float distanceToLens, float radius, float2 projection)
{
    float3 offset = axisA * orbit.x + axisB * orbit.y;
    float3 eye = ray * distanceToLens + radius * offset;
    float divisor = max(0.001, length(eye) + eye.z);
    return float4(eye.xy * projection / divisor, dot(offset, ray), divisor);
}

void SetEncounterVertex(uint vertexId, uint index, inout StarVaryings o)
{
    o.kind = 2.0;
    float4 hole = encounterHoles[index];
    if (hole.z <= 0.45 || hole.w <= 0.0) return;

    // Keep these rarer than field meteors. The saved birth rate decides
    // whether this lens produces an encounter in the current cycle.
    uint id = uint(encounterKeys[index / 4u][index % 4u]);
    uint slotKey = ParticleKey(id + 0xd27d4eb3u);
    float3 schedule = ParticleRandom(slotKey);
    float interval = lerp(22.0, 42.0, schedule.x) / 7.0;
    float phase = schedule.y * 7.0;
    float clock = cloudCenter.w / interval + phase;
    float cycle = floor(clock);
    float age = (clock - cycle) * interval;
    if (age >= 2.22) return;
    uint eventKey = slotKey + uint(cycle) * 0x85ebca6bu;
    float3 launch = ParticleRandom(eventKey + 0x2186c03du);
    bool capture = launch.x < 0.42;
    float duration = capture ? lerp(0.94, 1.32, launch.y) : lerp(1.55, 1.96, launch.y);
    float wake = lerp(0.055, 0.084, launch.z) * lensStyle.w;
    if (age >= duration + wake) return;

    // Read the birth bin, just as ordinary shooting stars do. Adjusting
    // the lens or frequency cannot remove a meteor halfway through a turn.
    uint bin = uint(floor((cycle - phase) * interval * 10.0) + 24.0) % 24u;
    float rate = MeteorRate(bin) / 3.0;
    float3 material = ParticleRandom(eventKey + 0x5126a83bu);
    if (float((uint(cycle) * 5u) % 7u) + material.x >= rate) return;

    // Sample a fixed world-space frame on the sphere and independently
    // roll its tangent. Turning the camera cannot rotate the orbit with it.
    float3 angles = ParticleRandom(eventKey + 0xd192ed03u);
    float azimuth = kTwoPi * angles.x;
    float elevation = 2.0 * angles.y - 1.0;
    float roll = kTwoPi * angles.z;
    float2 equator = float2(cos(azimuth), sin(azimuth));
    float3 radial = float3(equator * sqrt(max(0.0, 1.0 - elevation * elevation)), elevation);
    float3 tangent = float3(-equator.y, equator.x, 0.0);
    float3 axisA = EncounterView(radial);
    float3 axisB = EncounterView(cos(roll) * tangent + sin(roll) * cross(radial, tangent));

    float3 path = ParticleRandom(eventKey + 0x724de653u);
    float peri = capture ? lerp(0.12, 0.32, path.x) : lerp(1.18, 2.44, path.x);
    float eccentricity = lerp(1.30, 1.94, path.y);
    float reach = lerp(7.6, 10.6, path.z);
    float span;
    if (capture)
    {
        float d = sqrt(reach / peri - 1.0);
        span = d * (1.0 + d * d / 3.0);
    }
    else
    {
        float c = (1.0 + reach * (eccentricity - 1.0) / peri) / eccentricity;
        float s = sqrt(c * c - 1.0);
        span = eccentricity * s - log(s + c);
    }

    // Invert the projected lens center and use its local angular scale.
    float2 projection = float2(camUp.w / camRight.w, camUp.w);
    float2 plane = hole.xy / projection;
    float r2 = dot(plane, plane);
    float3 ray = float3(2.0 * plane, 1.0 - r2) / (1.0 + r2);
    float radius = 2.0 * hole.z * hole.w * (1.0 + ray.z) * viewport.w / camUp.w;
    // A capture drains through the shadow. An escaping flyby ends at a
    // fixed orbital position, with all three samples on the same curve.
    float flightAge = capture ? age : min(age, duration);
    float history = min(flightAge, wake);
    float4 head = EncounterProject(EncounterOrbit(flightAge / duration, peri, eccentricity, span, capture),
                                   axisA, axisB, ray, hole.w, radius, projection);
    float4 tail = EncounterProject(EncounterOrbit((flightAge - history) / duration, peri, eccentricity, span, capture),
                                   axisA, axisB, ray, hole.w, radius, projection);
    float2 delta = (tail.xy - head.xy) * viewport.xy * 0.5;
    float len = length(delta);
    float pixel = quality.z;
    if (len <= 0.02 * pixel) return;
    float2 alongAxis = delta / len;
    float2 acrossAxis = float2(-alongAxis.y, alongAxis.x);

    // A third sample bends the short wake toward the actual orbit. Retain
    // the unbent coordinates separately for per-pixel shadow clipping.
    float4 mid = EncounterProject(EncounterOrbit((flightAge - 0.5 * history) / duration, peri, eccentricity, span, capture),
                                  axisA, axisB, ray, hole.w, radius, projection);
    float2 halfDelta = (mid.xy - head.xy) * viewport.xy * 0.5;
    float fraction = saturate(dot(halfDelta, alongAxis) / len);
    float curve = dot(halfDelta, acrossAxis) / max(0.6, 4.0 * fraction * (1.0 - fraction));
    curve = clamp(curve, -0.28 * len, 0.28 * len);
    float width = lerp(0.185, 0.25, material.y) * pixel;
    float pad = 6.5 * width + 1.5;
    float along = (vertexId & 1u) != 0u ? len + pad : -pad;
    float across = (vertexId & 2u) != 0u ? pad + max(curve, 0.0) : -pad + min(curve, 0.0);
    float2 offset = alongAxis * along + acrossAxis * across;
    float2 center = (hole.xy - head.xy) * viewport.xy * 0.5;

    float flux = lerp(1.05, 2.05, material.z) * smoothstep(0.45, 1.6, hole.z);
    flux *= smoothstep(0.02, 0.26, len / pixel);
    // The captured head stays dark inside the shadow. Allow the last
    // material outside it to cool before the slot becomes inactive.
    if (capture) flux *= 1.0 - smoothstep(duration, duration + wake, age);
    o.position = float4(head.xy + offset * viewport.zw * 2.0, 0.5, 1.0);
    o.local = float2(along, across);
    o.color = lerp(MeteorMaterial(material.y), MeteorMaterial(material.z), 0.06);
    o.shape = float3(flux, width, len);
    o.spikes = float4(lerp(0.22, 0.42, launch.z), flightAge, history, capture ? 1.5 * duration : duration);
    o.incidence = float2(1.0, tail.w / head.w);
    o.motion = float2(dot(center, alongAxis), dot(center, acrossAxis));
    o.halfSize = hole.z;
    o.foreground = curve;
    o.optics = capture ? float2(1.0, 0.0) : float2(head.z, (tail.z - head.z) / len);
    o.exitPhase = capture ? -2.0 : (age - duration) / wake;
}

#endif

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef rsqrt
#endif
