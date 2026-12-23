// The same direction field is sampled by Windows and WebGL, including stills
// and movies. All coordinates are three dimensional, even at the poles.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
#define frac fract
#endif

// Each axis has 64 independent lattice sites and one repeated end point.
float4 DistanceNoise(float3 p)
{
    return DensitySample((frac(p / 64.0) * 64.0 + 0.5) / 65.0) - 0.5;
}

float4 SoftDensity(float3 p)
{
    float3 f = frac(p);
    return DistanceNoise(floor(p) + f * f * (3.0 - 2.0 * f));
}

// A narrow slice through a jittered 3D particle field. Keep the centroid
// inside its cell and trade peak intensity for coverage at wide angles.
float DistantStars(float3 grid, float footprint)
{
    float4 site = DistanceNoise(floor(grid));
    float3 d = frac(grid) - 0.5 - site.xyz * 0.62;
    float width = 0.003 + min(0.026, footprint * footprint * 0.26);
    float3 face = abs(frac(grid) - 0.5);
    float edge = 1.0 - smoothstep(0.43, 0.50, max(face.x, max(face.y, face.z)));
    float light = edge * exp2(-dot(d, d) / width) * (0.006 / width);
    return light * (0.12 + 3.2 * smoothstep(0.12, 0.50, site.w));
}

float3 GalacticLight(float3 g, float3 offset, float pixel)
{
    // The bulge belongs to one side of the sphere. The thinner populations
    // continue behind the viewer. Break them up with the same turbulent field
    // that folds the foreground dust lanes across the brighter populations.
    float3 p = offset + g * float3(4.5, 6.5, 4.5);
    float4 a = SoftDensity(p);
    p = p * 2.0 + 0.86 * a.yzw;
    float4 b = SoftDensity(p);
    p = p.yzx * 2.0 + b.wxy * 0.78;
    float4 c = DistanceNoise(p);
    p = p.yzx * 2.0 + c.xyz * 0.73;
    float4 d = DistanceNoise(p);
    float4 e = DistanceNoise(p.zxy * 2.0 + d.yzw * 0.68);
    float4 f = DistanceNoise(p * 4.0 + e.xyz);
    float4 h = DistanceNoise(p.yzx * 8.0 + f.yzw);
    float detail = 1.0 - smoothstep(0.0016, 0.0040, pixel);
    float4 wisps = 0.54 * d + 0.40 * e + 0.31 * f + 0.23 * detail * h;
    float4 folds = a + 0.67 * b + 0.53 * c + 0.56 * wisps;
    float height = g.y + 0.107 * folds.y;
    float plane = exp2(-105.0 * height * height);
    float halo = exp2(-25.0 * g.y * g.y);
    float center = smoothstep(0.1, 0.90, g.z);
    float bulge = center * exp2(-11.0 * g.x * g.x - 35.0 * g.y * g.y);
    float nucleus = center * exp2(-62.0 * g.x * g.x - 156.0 * height * height);
    float core = distanceStyle.y * (0.26 * bulge + 0.80 * nucleus);
    float disc = (0.024 * halo + 0.089 * plane) * (0.43 + 0.57 * center);
    float knots = exp2(1.87 * folds.x + 1.6 * wisps.y);
    float grain = saturate(0.53 + 1.5 * wisps.w + 0.46 * folds.z);
    float stars = DistantStars(g * 91.0 + offset, 91.0 * pixel)
                + 0.56 * DistantStars(g.zxy * 191.0 + offset, 191.0 * pixel);
    float light = (disc * knots + core * (0.66 + 0.34 * knots))
                * (0.55 + 0.74 * grain + quality.y * stars * 5.2);
    float amber = saturate(0.19 + 0.63 * center + 0.71 * folds.z);
    float3 tint = lerp(float3(0.44, 0.62, 1.0), float3(1.32, 0.70, 0.36), amber);
    tint = lerp(tint, float3(1.32, 1.10, 0.84), saturate(0.45 * nucleus + stars));

    // Two crossing sheets with individually eroded edges. Dust absorbs
    // blue light first and becomes an emitter in the mid-infrared.
    float rift = g.y + 0.015 + 0.117 * folds.w + 0.025 * wisps.z;
    float fork = g.y - 0.065 + 0.215 * folds.z - 0.031 * wisps.y;
    float column = 4.65 * exp2(-840.0 * rift * rift) + 2.63 * exp2(-1460.0 * fork * fork);
    column *= (0.33 + 0.67 * smoothstep(-0.43, 0.20, folds.y + wisps.x)) * distanceStyle.w;
    float3 band = tint * light;
    float weight = SignalWeight();
    if (weight > 0.0)
    {
        float blue = smoothstep(0.14, 0.94, 1.0 - amber + 0.35 * grain);
        float3 infrared = float3(1.42, 0.78, 0.48) * light * (0.42 + amber);
        float3 dust = float3(1.35, 0.29, 0.072) * column * (0.028 * knots + 0.052 * bulge);
        float3 young = float3(0.28, 0.57, 1.38) * light * (0.11 + 2.42 * blue);
        float3 sources = float3(0.48, 0.25, 1.0) * light * (0.04 + 0.44 * nucleus + blue * stars);
        band = band * (1.0 - weight) + infrared * spectrumWeights.x
             + (dust + 0.12 * band) * spectrumWeights.y + young * spectrumWeights.z + sources * spectrumWeights.w;
        column *= 1.0 - weight + dot(spectrumWeights, float4(0.24, 0.09, 1.46, 0.4));
    }
    return band * exp2(-column * float3(1.07, 1.48, 1.95)) * distanceStyle.x;
}

// Integrate a backlit bank over depth. Sample both sides of each volume,
// then resolve the turbulent boundary and the denser, self-shadowed interior.
float3 CloudBank(float3 behind, float3 p, float3 ray, float3 flow,
                 float reach, float hue, float strength, float pixel)
{
    float4 front = SoftDensity(p - ray * 0.47);
    float4 back = SoftDensity(p + ray * 0.47);
    float4 mass = (front + back) * 0.5;
    p = 2.0 * p + 1.20 * mass.yzw;
    float4 a = SoftDensity(p);
    p = p.zxy * 2.0 + a.xyz * 0.91;
    // Keep broad masses and their silhouettes anchored. Uneven pockets
    // shear the smaller folds along different axes without translating the bank.
    float moving = smoothstep(0.085, 0.32, abs(back.w - front.w));
    p += moving * (a.yzw * flow + mass.wxy * flow.zxy) * 0.92;
    float4 b = DistanceNoise(p);
    p = p.zxy * 2.0 + b.wxy * 0.88;
    float4 c = DistanceNoise(p);
    float4 d = DistanceNoise(2.0 * p.yzx + c.yzw);
    // Fade detail near the resolution limit, where moving folds can shimmer.
    float footprint = pixel * reach * 64.0;
    float medium = 1.0 - smoothstep(0.92, 2.1, footprint);
    float fine = 1.0 - smoothstep(0.55, 1.46, footprint);
    float4 e = float4(0.0, 0.0, 0.0, 0.0);
    if (medium > 0.0) e = DistanceNoise(4.0 * p + d.xyz);
    float4 f = float4(0.0, 0.0, 0.0, 0.0);
    if (fine > 0.0) f = DistanceNoise(8.0 * p.zxy + 1.15 * e.yzx);
    float4 detail = c + 0.67 * d + 0.45 * medium * e + 0.30 * fine * f;
    float4 field = mass + 0.61 * a + 0.37 * b + 0.19 * detail;
    float ridge = field.x + 0.23 * abs(field.w) - 0.26;
    float grain = saturate(0.50 + 0.48 * detail.y + 0.32 * field.z);
    CloudShape shape = ShapeCloud(saturate(0.50 + 0.62 * field.x), grain,
                                  0.46 + 0.40 * mass.w + 0.15 * a.w, 0.5 + 0.64 * ridge);
    float body = lerp(smoothstep(-0.32, 0.06, ridge), shape.density, 0.32);
    float wall = exp2(-29.0 * abs(ridge)) + body * (0.24 * shape.rim + 0.17 * shape.filament);
    wall *= 0.40 + 0.60 * gasStyle.y;
    float lit = smoothstep(-0.28, 0.38, back.x - front.x + field.y + 0.12);
    float shadow = smoothstep(-0.058, 0.10, ridge) * (1.0 - 0.16 * shape.cavity);
    float vein = saturate(0.44 + detail.y + 0.4 * field.z);
    float light = strength * (0.008 * body + 0.158 * wall + 0.063 * body * (1.0 - shadow))
                * (0.17 + 1.46 * lit) * (0.46 + vein);
    float dust = strength * shadow * 0.81 * (1.0 + gasStyle.z) * distanceStyle.w;
    float tone = smoothstep(-0.42, 0.42, hue + field.z * 1.28);
    float3 cold = lerp(float3(0.07, 0.62, 0.87), float3(0.19, 0.32, 1.0), gasStyle.x);
    float3 tint = lerp(cold, float3(1.0, 0.21, 0.47), tone);
    float3 paint = lerp(lerp(palette[0].rgb, palette[1].rgb, lit), lerp(palette[3].rgb, palette[2].rgb, vein), tone);
    tint = lerp(paint, tint, saturate(1.25 * palette[3].w));
    tint = lerp(tint, float3(0.81, 0.89, 1.0), 0.57 * wall * vein);
    float3 material = 0.50 + 0.84 * mass.yzw + 0.22 * a.xyz;
    float pocket = CloudPocket(material, shape.density, shape.cloud, shape.rim);
    float coreTone = CloudTone(material, grain, shape.rim);
    float luminance = dot(tint, float3(0.2126, 0.7152, 0.0722));
    tint = lerp(tint, CloudTint(coreTone, luminance), 0.60 * pocket * palette[3].w);
    float3 emission = tint * light;
    if (SignalWeight() > 0.0)
    {
        // Only grains heated by local light radiate strongly in mid IR.
        // Keep the entire column for extinction, including the cold interior.
        float heated = 0.018 + (0.08 + 0.35 * lit) * (0.25 + vein) * (1.0 - 0.82 * shadow);
        float grains = dust * heated;
        float3 rim = emission, knot = emission;
        ObserveCloud(emission, rim, knot, grains, light, tone, vein);
        emission = lerp(emission, rim, saturate(wall));
        dust = grains / heated;
    }
    return behind * exp2(-dust) + emission * (1.0 - 0.73 * shadow);
}

float3 DistanceLight(float2 uv)
{
    // Invert the same stereographic lens used to project the star particles.
    float2 imagePlane = (uv * 2.0 - 1.0) * float2(camRight.w, 1.0) / camUp.w;
    float r2 = dot(imagePlane, imagePlane);
    float3 ray = (camForward.xyz * (1.0 - r2) + 2.0 * (camRight.xyz * imagePlane.x
               + camUp.xyz * imagePlane.y)) / (1.0 + r2);
    float pixel = 4.0 * viewport.w / (camUp.w * (1.0 + r2));
    float3 seed = ParticleRandom(ParticleKey(0x5926b4d7u));
    float3 offset = 64.0 * ParticleRandom(ParticleKey(0x28b9cd53u));
    float yaw = 0.88 * (seed.x - 0.5);
    float tilt = (seed.z < 0.5 ? -1.0 : 1.0) * (0.22 + 0.26 * abs(2.0 * seed.z - 1.0));
    float pitch = 0.32 * (seed.y - 0.5);
    float3 head = float3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch));
    float3 side = float3(cos(yaw), 0.0, -sin(yaw));
    float3 up = cross(head, side);
    float3 g = float3(dot(ray, side * cos(tilt) - up * sin(tilt)),
                      dot(ray, side * sin(tilt) + up * cos(tilt)), dot(ray, head));
    float3 light = float3(0.0, 0.0, 0.0);
    if (distanceStyle.x > 0.0) light = GalacticLight(g, offset, pixel);
    if (distanceStyle.z > 0.0)
    {
        // World space, with integer harmonics so a camera wrap cannot create
        // a seam. The cloud clock also drives nearby gas and export frames.
        float3 origin = distanceOffset.xyz / 2048.0 + offset;
        float3 flow = sin(gasStyle.w * float3(0.096, -0.071, 0.055));
        float hue = 0.56 * g.x + 0.69 * g.y;
        // Broader cavities separate the near and far populations. Let the
        // inner rift show through without anchoring any shapes to the screen.
        float bank = abs(hue + 0.32 * SoftDensity(origin + 2.0 * ray).w);
        float clearing = smoothstep(0.10, 0.55, bank);
        float strength = distanceStyle.z * (0.52 + 0.48 * quality.x) * (0.13 + 0.95 * clearing);
        light = CloudBank(light, origin + 6.5 * ray, ray, flow, 6.5, hue, strength, pixel);
        light = CloudBank(light, origin * 2.0 + 3.75 * ray, ray, -flow.yzx * 1.35,
                          3.75, hue, strength * 0.46, pixel);
    }
    return light;
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#undef frac
#endif
