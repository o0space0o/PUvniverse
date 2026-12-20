// Sample the live mask once per particle and land on the strokes of the title glyph.
export const travelVertex = `#version 300 es
precision highp float;
uniform sampler2D mask;
uniform vec4 surface;
uniform vec4 source;
uniform vec3 dock;
out vec4 ink;

vec2 iconPoint(float k, float row) {
  float a = k * 6.2831853;
  if (dock.z < .5) {
    float line = mod(row, 3.) - 1.;
    if (k < .78) return vec2(k * 16. / .78 - 8., line * 6.);
    return vec2(line == 0. ? 3. : -3., line * 6.) + vec2(cos(a / .22), sin(a / .22)) * 1.65;
  }
  if (k < .1) return vec2(floor(k * 30.) * 4. - 4., -1.);
  if (k < .2) return mix(vec2(-6., 9.), vec2(k < .15 ? -4. : 1., 5.), fract(k * 20.));
  a = (k - .2) * 7.853982;
  vec2 ring = vec2(cos(a), sin(a));
  return sign(ring) * pow(abs(ring), vec2(.63)) * vec2(9., 6.) - vec2(0., 1.);
}

void main() {
  int columns = int(source.z);
  vec2 cell = vec2(gl_VertexID % columns, gl_VertexID / columns);
  vec2 origin = source.xy + (cell + .5) * source.w;
  vec3 q = fract(cell.xyx * .1031);
  q += dot(q, q.yzx + 33.33);
  float seed = fract((q.x + q.y) * q.z);
  float t = smoothstep(.19 * seed, .82 + .16 * seed, surface.w);
  ink = textureLod(mask, vec2(origin.x / surface.x, 1. - origin.y / surface.y), 0.);
  gl_PointSize = source.w;
  if (ink.a < .01 || (t > .997 && seed > .006)) {
    gl_Position = vec4(2.,2.,0.,1.);
    return;
  }
  float k = fract(seed * 1831.77);
  vec2 end = (dock.xy + iconPoint(k, cell.y)) * surface.z;
  vec2 arc = vec2((dock.z > .5 ? -61. : 50.) + 31. * (k - .5), -53. * seed);
  vec2 pos = mix(origin, end, t) + arc * (4. * t * (1. - t)) * surface.z;
  gl_Position = vec4(pos / surface.xy * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  vec3 tint = dock.z > .5 ? vec3(.38,.93,1.) : vec3(.79,.62,1.);
  ink.rgb = mix(ink.rgb, tint * ink.a * (.5 + .5 * k), t);
  ink *= 1. - smoothstep(.93, 1., surface.w);
}`;

export const travelFragment = `#version 300 es
precision highp float;
in vec4 ink;
out vec4 color;
void main() { color = ink; }`;
