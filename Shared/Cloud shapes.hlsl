// Both distance ranges build gas from the same bodies, cavities and ridges.
// The inputs are independently sampled in each range's material coordinates.
struct CloudShape
{
    float density;
    float cloud;
    float cavity;
    float rim;
    float filament;
    float dust;
};

CloudShape ShapeCloud(float base, float detail, float bubble, float ridgeRaw)
{
    CloudShape shape;
    shape.cavity = smoothstep(0.505, 0.615, bubble);
    float rimDistance = (bubble - 0.505) / 0.030;
    shape.rim = exp(-rimDistance * rimDistance);

    shape.cloud = smoothstep(0.405, 0.675, base + (detail - 0.5) * 0.42);
    shape.cloud *= 1.0 - 0.94 * shape.cavity;

    float ridge = 1.0 - abs(2.0 * ridgeRaw - 1.0);
    shape.filament = smoothstep(0.84, 0.985, ridge * (0.72 + 0.50 * detail));
    shape.filament *= 1.0 - 0.52 * shape.cavity;

    float density = shape.cloud * (0.52 + 0.62 * detail);
    density += shape.rim * (0.26 + 0.58 * shape.filament);
    density += shape.filament * 0.62;
    shape.density = saturate(density * (1.0 - 0.80 * shape.cavity));

    float lane = 1.0 - abs(2.0 * detail - 1.0);
    float dust = smoothstep(0.72, 0.965, lane) * smoothstep(0.40, 0.67, base) * (1.0 - 0.60 * shape.cavity);
    shape.dust = saturate(dust + 0.30 * shape.filament * smoothstep(0.45, 0.66, detail));
    return shape;
}
