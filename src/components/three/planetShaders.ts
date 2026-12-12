// Real distances are resolved by the simulation. All shadow intersections below
// use planet radii to keep float precision independent of the current zoom.
export const RING_INNER = 1.13;
export const RING_OUTER = 2.36;

const varyings = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vRadial;
  varying vec3 vEye;
`;

export const planetVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${varyings}
  void main() {
    vUv = uv;
    vRadial = mat3(modelMatrix) * position / length(modelMatrix[0].xyz);
    vec4 viewPos = modelViewMatrix * vec4(position, 1.0);
    vEye = -viewPos.xyz * mat3(viewMatrix);
    gl_Position = projectionMatrix * viewPos;
    #include <logdepthbuf_vertex>
  }
`;

const header = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${varyings}
  uniform vec3 sunlight;
  uniform vec3 haze;
`;

const output = /* glsl */ `
  #include <logdepthbuf_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const ringSample = /* glsl */ `
  uniform sampler2D rings;
  uniform bool hasRingsMap;

  vec4 sampleRing(float radius) {
    float u = (radius - ${RING_INNER}) / (${RING_OUTER} - ${RING_INNER});
    if (u < 0.0 || u > 1.0) return vec4(0.0);
    if (hasRingsMap) return texture2D(rings, vec2(u, 0.5));
    // Keep the silhouette while the optional map loads or if it is unavailable.
    float gap = smoothstep(0.012, 0.022, abs(u - 0.71));
    float opacity = smoothstep(0.0, 0.25, u) * (1.0 - smoothstep(0.96, 1.0, u));
    return vec4(0.35, 0.27, 0.20, opacity * gap * 0.64);
  }
`;

export const ringFragment = /* glsl */ `
  ${header}
  ${ringSample}
  void main() {
    vec4 texel = sampleRing(length(vRadial));
    float alongRay = max(0.0, -dot(vRadial, sunlight));
    float closestRadius = length(vRadial + alongRay * sunlight);
    float visibility = smoothstep(0.987, 1.013, closestRadius);
    gl_FragColor = vec4(texel.rgb * mix(0.035, 1.6, visibility), pow(texel.a, 0.76));
    ${output}
  }
`;

export const surfaceFragment = /* glsl */ `
  ${header}
  ${ringSample}
  uniform sampler2D albedo;
  uniform sampler2D clouds;
  uniform sampler2D night;
  uniform bool isEarth;
  uniform bool isSaturn;
  uniform bool hasClouds;
  uniform bool hasNight;
  uniform float cloudDrift;
  uniform bool showGrid;
  uniform vec3 pole;

  float ringVisibility(vec3 n) {
    float slope = dot(pole, sunlight);
    if (abs(slope) < 0.001) return 1.0;
    float t = -dot(pole, n) / slope;
    if (t <= 0.0) return 1.0;
    return 1.0 - 0.92 * sampleRing(length(n + t * sunlight)).a;
  }

  float graticule() {
    vec2 cells = vUv * vec2(24.0, 12.0);
    vec2 derivative = max(fwidth(cells), vec2(0.00001));
    vec2 distancePx = abs(fract(cells + 0.5) - 0.5) / derivative;
    vec2 lines = (1.0 - smoothstep(0.15, 1.2, distancePx))
      * (1.0 - smoothstep(0.15, 0.5, derivative));
    return max(lines.x, lines.y);
  }

  void main() {
    vec3 n = normalize(vRadial);
    vec3 eye = normalize(vEye);
    float sunAngle = dot(n, sunlight);
    float facing = max(0.0, dot(n, eye));
    float day = smoothstep(-0.10, 0.12, sunAngle);
    vec3 surface = texture2D(albedo, vUv).rgb;
    vec3 emission = vec3(0.0);
    if (isEarth) {
      float water = smoothstep(0.015, 0.11, surface.b - surface.r);
      surface = mix(surface, vec3(0.004, 0.022, 0.082), water);
      float reflection = max(0.0, dot(reflect(-sunlight, n), eye));
      surface += water * pow(reflection, 49.0) * vec3(0.35, 0.31, 0.23);
      if (hasClouds) {
        vec2 uv = vUv + vec2(cloudDrift, 0.0);
        float cloud = texture2D(clouds, uv).r;
        float shadow = texture2D(clouds, uv + vec2(-0.001, 0.001)).r;
        surface *= 1.0 - 0.48 * shadow;
        surface = mix(surface, vec3(0.95), pow(cloud, 1.4));
      }
      if (hasNight) emission = texture2D(night, vUv).rgb * (1.0 - day) * vec3(1.5, 0.86, 0.38);
    }
    float direct = pow(max(0.0, sunAngle), 0.74);
    if (isSaturn) direct *= ringVisibility(n);
    vec3 color = surface * (0.018 + 1.22 * direct) + emission;
    color += haze * pow(max(0.0, 1.0 - facing), 3.0) * (0.025 + 0.88 * day);
    if (showGrid) color = mix(color, vec3(0.95, 0.91, 0.80), graticule() * 0.17);
    gl_FragColor = vec4(color, 1.0);
    ${output}
  }
`;

// The opaque globe masks the far side of this inflated shell. A limb-darkened
// falloff keeps the halo outside the silhouette without a fullscreen blur.
export const atmosphereFragment = /* glsl */ `
  ${header}
  void main() {
    vec3 n = normalize(vRadial);
    float edge = abs(dot(n, normalize(vEye)));
    float light = smoothstep(-0.26, 0.62, dot(n, sunlight));
    float glow = pow(smoothstep(0.0, 0.31, edge), 3.0);
    gl_FragColor = vec4(haze * glow * (0.015 + 0.84 * light), 1.0);
    ${output}
  }
`;
