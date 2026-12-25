// Work in the original landscape's coordinates so the reflections stay anchored
// to the sail and the sky even when object-fit crops the sides on a phone.
const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
  uv = vec2(p.x, 1. - p.y);
  gl_Position = vec4(2. * p - 1., 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D scene;
uniform float t;
uniform bool night;
out vec4 color;

float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
             mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
}
float band(float d, float width) {
  return 1. - smoothstep(0., width, abs(d));
}

vec3 lake(vec3 base) {
  // Preserve the foreground rocks, pine branches, boat and distant shoreline.
  float coast = min(.903, 2.065 - uv.y*1.54);
  float mask = smoothstep(.721, .737, uv.y) * smoothstep(0., .04, coast-uv.x);
  mask *= 1.-(1.-smoothstep(.031,.049,abs(uv.x-.215)))*(1.-smoothstep(.769,.781,uv.y));
  float depth = (uv.y-.72)*3.5;
  float z = log(1.+depth*3.);
  // Intersecting wave fronts, with shorter apparent wavelengths near the horizon.
  float a = sin(z*91.+uv.x*68.-t*3.9);
  float b = sin(z*149.-uv.x*48.+t*4.7);
  float c = noise2(vec2(uv.x*85.+t*1.7,z*158.-t*1.8));
  float swell = sin(z*38.+uv.x*37.-t*2.6+1.5*b);
  float slope = .32*a+.26*b+c-.5+.17*swell;
  vec2 reflection = uv + vec2(.0026*b, .0065*slope)*(.32+depth);
  vec3 water = texture(scene,reflection).rgb;
  float path = band(uv.x-.74, .065+depth*.12);
  float sail = band(uv.x-.22,.034)*smoothstep(.77,.80,uv.y);
  float glitter = smoothstep(.39,.98,slope)*(.3+.7*c);
  water *= 1. + (night ? 1. : .55)*(.09*swell+.12*slope);
  water += glitter * (vec3(.14,.16,.15)
           + path*(night ? vec3(.65,.88,1.) : vec3(1.,.78,.37))
           + sail*vec3(1.,.54,.11));
  return mix(base,water,mask);
}

// Accumulate broad currents and small eddies to keep the fog off the foreground.
float mist(vec2 p) {
  float eddy = noise2(p*2.7 + vec2(0.,t*.22));
  return .53*noise2(p+eddy*.36) + .32*eddy + .15*noise2(p*6.5);
}

// Sparse fireflies above the banks at night, sunlit pollen in the morning.
float motes(vec2 point) {
  vec2 grid = point*vec2(14.,9.)-vec2(.17,-.24)*t;
  vec2 cell = floor(grid);
  float seed = hash(cell);
  vec2 offset = vec2(sin(t*1.1+seed*45.),cos(t*.84+seed*71.));
  float r = length(fract(grid)-.5-.30*offset);
  float glow = .18*band(r,.13)+band(r,.022);
  return glow*smoothstep(.35,1.,sin(t*1.8+seed*94.));
}

void main() {
  vec3 base = texture(scene,uv).rgb;
  if (uv.y > .721) {
    base = lake(base);
  } else if (uv.y > .36) {
    // Two layers of mist move at different speeds along the valley.
    vec2 p = uv*vec2(5.,19.);
    float cloud = mist(p-vec2(t*.17,0.));
    float wisp = mist(p*1.6+vec2(t*.32,0.));
    float fog = band(uv.y-.66+.06*(wisp-.5),.078)*smoothstep(.28,.83,cloud)
              + .82*band(uv.y-.52-.058*sin(uv.x*15.+cloud*3.),.088)*smoothstep(.28,.84,wisp);
    fog *= smoothstep(.07,.17,uv.x)*smoothstep(.025,.15,1.-uv.x)*(1.-smoothstep(.68,.72,uv.y));
    base = mix(base, night ? vec3(.42,.68,.75) : vec3(1.,.98,.89),fog*(night ? .49 : .76));
  } else if (night && uv.y < .22) {
    // Only let the small points of light already present in the night sky twinkle.
    float star = smoothstep(.20,.55,base.r)*band(uv.x-.55,.36);
    base += star*.45*sin(t*1.6+hash(floor(uv*vec2(1672.,941.)/4.))*6.28);
  }
  // Haze crosses the pass behind the circling birds. Breeze follows the ridge.
  float pass = band(uv.x-.78,.18)*band(uv.y-.29,.14);
  if (pass > 0.) {
    vec2 air = vec2(uv.x*8.-t*.21, uv.y*39.+uv.x*8.);
    float veil = smoothstep(.42,.85,mist(air));
    vec3 haze = night ? vec3(.36,.63,.68) : vec3(1.,.98,.9);
    base = mix(base,haze,pass*veil*(night ? .36 : .66));
  }
  vec2 sky = (uv-vec2(.74, night ? .392 : .41))*vec2(1.777,1.);
  base += band(length(sky),.18)*(.055+.04*sin(t*.81))*
          (night ? vec3(.49,.86,1.) : vec3(1.,.72,.31));
  float banks = smoothstep(.16,.40,abs(uv.x-.5))*band(uv.y-.67,.41);
  if (banks > .0) base += banks*motes(uv)*vec3(1.,.85,.39);
  color = vec4(base,1.);
}`;

export function animateLake(canvas: HTMLCanvasElement, poster: HTMLImageElement, night: boolean) {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    powerPreference: 'low-power',
  });
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const texture = gl.createTexture();
  if (!texture) {
    gl.deleteProgram(program);
    return;
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, poster);
  gl.uniform1i(gl.getUniformLocation(program, 'night'), Number(night));
  const time = gl.getUniformLocation(program, 't');
  let elapsed = 0,
    last = 0,
    frame = 0;
  function draw(now: number) {
    if (!gl || gl.isContextLost()) return;
    frame = requestAnimationFrame(draw);
    if (now - last < 1000 / 30 - 1) return;
    elapsed += Math.min(now - last, 200) / 1000;
    last = now;
    gl.uniform1f(time, elapsed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {
    play(running: boolean) {
      cancelAnimationFrame(frame);
      if (running) {
        last = performance.now();
        frame = requestAnimationFrame(draw);
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.deleteTexture(texture);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
