// Signed distances along the inspection shot, relative to its supplied origin.
// In material, speed falls with penetration depth. Integrating dt = ds/v
// gives the same clock for the visible star, ejecta and fracture front.
// Inspection reaches the surface at 0.30 s. Flight uses the launch approach time.
#ifdef GL_ES
#define float3 vec3
uniform vec4 rockOrigin, rockRay;
// The browser integrates density once per shot. X is the signed position,
// Y the end time, Z the outgoing speed fraction (zero when stopped).
uniform vec4 rockTravel;
uniform float rockExtent;
bool StrikeThrough() { return rockTravel.z > 0.0; }
float StrikeExitTime(float first, float last) { return rockTravel.y; }
float StrikePosition(float time, float first, float last) { return rockTravel.x; }
float3 StrikeOrigin() { return rockOrigin.xyz; }
float3 StrikeDirection() { return rockRay.xyz; }
float StrikePower() { return rockRay.w; }
bool StrikeAimed() { return rockOrigin.w > .5; }
#else
float3 StrikeOrigin() { return float3(0,0,0); }
float3 StrikeDirection() { return normalize(float3(.8,.48,-.36)); }
float StrikePower() { return 1.0; }
bool StrikeAimed() { return false; }
float StrikeArrival(float s)
{
    return .30-log(max(.1,1.0-(1.32/5.4)*s))/1.32;
}
float StrikeExitTime(float first, float last)
{
    return StrikeArrival(max(.001,last-first));
}
float StrikePosition(float time, float first, float last)
{
    if (time < .30) return first + (time-.30)*5.4;
    float transit = StrikeArrival(last-first);
    if (time > transit) return last+(time-transit)*(5.4-1.32*(last-first));
    return first + (5.4/1.32)*(1.0-exp(-1.32*(time-.30)));
}
#endif
#ifdef GL_ES
#undef float3
#endif

// Widen the private render target in world units only when shards need it.
// The composite divides by precisely the same factor. Screen scale and the
// camera remain fixed, without allocating a second surface for the burst.
float StrikeExtent(float time)
{
#ifdef GL_ES
    // Cover the complete viewport at every aspect ratio and zoom.
    // Time never changes the projection.
    return rockExtent;
#else
    return 1.42 + 1.04*smoothstep(.62,.95,StrikePower())*smoothstep(.55,1.86,time)*(1.0-smoothstep(2.35,2.80,time));
#endif
}
