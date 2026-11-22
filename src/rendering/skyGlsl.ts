/** GLSL shared by the sky dome and the water, so reflections match what is overhead. */
export const SKY_UNIFORMS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uHalo;
uniform vec3 uSunColor;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uSunVisible;
uniform float uCloud;
uniform float uStars;
uniform float uSkyTime;
`;

export const NOISE_GLSL = /* glsl */ `
float tlHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float tlNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tlHash(i), tlHash(i + vec2(1, 0)), u.x), mix(tlHash(i + vec2(0, 1)), tlHash(i + vec2(1, 1)), u.x), u.y);
}
`;

export const SKY_FUNCS = /* glsl */ `
vec3 tlSkyGradient(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uZenith, pow(h, 0.36));
  // Warm band that hugs the horizon around the sun.
  float sd = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
  float low = exp(-h * 7.0);
  float sunLow = clamp(1.0 - abs(uSunDir.y) * 2.4, 0.0, 1.0);
  c += uHalo * low * pow(sd, 4.0) * 0.28 * sunLow * uSunVisible;
  float mu = max(dot(d, uSunDir), 0.0);
  c += uHalo * (pow(mu, 18.0) * 0.14 + pow(mu, 240.0) * 0.5) * uSunVisible * smoothstep(-0.25, 0.02, uSunDir.y);
  return c;
}
`;
