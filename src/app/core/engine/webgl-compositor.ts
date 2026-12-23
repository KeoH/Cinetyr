import { BlendMode, ColorGrade, FitMode, Transform } from '../../shared/models';

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const LAYER_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_base;
uniform sampler2D u_layer;
uniform vec2 u_canvasSize;
uniform vec2 u_layerSize;
uniform vec2 u_translate;
uniform vec2 u_scale;
uniform float u_rotation;
uniform int u_fitMode; // 0 contain, 1 cover, 2 original
uniform float u_opacity;
uniform int u_blendMode; // 0 normal, 1 multiply, 2 screen, 3 add, 4 overlay

uniform int u_gradeEnabled;
uniform float u_exposure;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_gamma;
uniform float u_temperature;
uniform float u_tint;
uniform vec3 u_shadows;
uniform vec3 u_midtones;
uniform vec3 u_highlights;

vec3 applyGrade(vec3 c) {
  if (u_gradeEnabled == 0) return c;
  c *= pow(2.0, u_exposure);
  c += u_brightness;
  c = (c - 0.5) * u_contrast + 0.5;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, u_saturation);
  c = pow(max(c, vec3(0.0)), vec3(1.0 / max(u_gamma, 0.05)));
  c.r += u_temperature * 0.12;
  c.b -= u_temperature * 0.12;
  c.g -= u_tint * 0.12;

  float wS = 1.0 - smoothstep(0.0, 0.55, luma);
  float wH = smoothstep(0.45, 1.0, luma);
  float wM = max(0.0, 1.0 - wS - wH);
  c += u_shadows * wS + u_midtones * wM + u_highlights * wH;
  return clamp(c, 0.0, 1.0);
}

vec3 blendRgb(vec3 b, vec3 s, int mode) {
  if (mode == 1) return b * s; // Multiply
  if (mode == 2) return 1.0 - (1.0 - b) * (1.0 - s); // Screen
  if (mode == 3) return min(b + s, vec3(1.0)); // Add
  if (mode == 4) { // Overlay
    vec3 lo = 2.0 * b * s;
    vec3 hi = 1.0 - 2.0 * (1.0 - b) * (1.0 - s);
    return mix(lo, hi, step(vec3(0.5), b));
  }
  return s;
}

void main() {
  vec4 base = texture(u_base, v_uv);

  // Convert UV to centered canvas pixel coords (Y down for transform intuition)
  vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_canvasSize;
  vec2 centered = px - u_canvasSize * 0.5 - u_translate;

  float cs = cos(-u_rotation);
  float sn = sin(-u_rotation);
  vec2 rot = mat2(cs, -sn, sn, cs) * centered;
  rot /= max(u_scale, vec2(0.001));

  vec2 drawnSize = u_layerSize;
  if (u_fitMode == 0) {
    float s = min(u_canvasSize.x / max(u_layerSize.x, 1.0), u_canvasSize.y / max(u_layerSize.y, 1.0));
    drawnSize = u_layerSize * s;
  } else if (u_fitMode == 1) {
    float s = max(u_canvasSize.x / max(u_layerSize.x, 1.0), u_canvasSize.y / max(u_layerSize.y, 1.0));
    drawnSize = u_layerSize * s;
  }

  vec2 luv = rot / max(drawnSize, vec2(1.0)) + 0.5;
  if (luv.x < 0.0 || luv.x > 1.0 || luv.y < 0.0 || luv.y > 1.0) {
    fragColor = base;
    return;
  }

  vec4 src = texture(u_layer, luv);
  float sa = src.a * clamp(u_opacity, 0.0, 1.0);
  if (sa <= 0.0001) {
    fragColor = base;
    return;
  }

  vec3 srgb = applyGrade(src.rgb);
  vec3 mixed = blendRgb(base.rgb, srgb, u_blendMode);
  float outA = sa + base.a * (1.0 - sa);
  vec3 outRgb = outA > 0.0001 ? (mixed * sa + base.rgb * base.a * (1.0 - sa)) / outA : vec3(0.0);
  fragColor = vec4(outRgb, outA);
}`;

const BLIT_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_tex;
uniform int u_checker;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_checker == 1) {
    vec2 cell = floor(gl_FragCoord.xy / 12.0);
    float chk = mod(cell.x + cell.y, 2.0);
    vec3 bg = mix(vec3(0.125, 0.141, 0.188), vec3(0.17, 0.19, 0.25), chk);
    fragColor = vec4(mix(bg, c.rgb, c.a), 1.0);
  } else {
    fragColor = c;
  }
}`;

export interface CompositorLayerInput {
  bitmap: ImageBitmap;
  opacity: number;
  fitMode: FitMode;
  transform: Transform;
  blendMode: BlendMode;
  colorGrade: ColorGrade;
  bypassColor: boolean;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(`Shader compile error: ${gl.getShaderInfoLog(s)}`);
  }
  return s;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  }
  return [0, 0, 0];
}

export class WebGlCompositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly layerProg: WebGLProgram;
  private readonly blitProg: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly fboTex: [WebGLTexture, WebGLTexture];
  private readonly fbo: [WebGLFramebuffer, WebGLFramebuffer];
  private readonly layerTex: WebGLTexture;
  private fboW = 0;
  private fboH = 0;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true });
    if (!gl) {
      throw new Error('WebGL2 unavailable');
    }
    this.gl = gl;
    this.layerProg = createProgram(gl, VERT_SRC, LAYER_FRAG_SRC);
    this.blitProg = createProgram(gl, VERT_SRC, BLIT_FRAG_SRC);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.fboTex = [this.makeTex(), this.makeTex()];
    this.fbo = [gl.createFramebuffer()!, gl.createFramebuffer()!];
    this.layerTex = this.makeTex();
    this.ensureFboSize(640, 360);
  }

  private makeTex(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  private ensureFboSize(w: number, h: number): void {
    const tw = Math.max(2, Math.round(w));
    const th = Math.max(2, Math.round(h));
    if (tw === this.fboW && th === this.fboH) {
      return;
    }
    this.fboW = tw;
    this.fboH = th;
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex[i], 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  render(
    width: number,
    height: number,
    bgHex: string,
    showCheckerboard: boolean,
    layers: CompositorLayerInput[],
  ): void {
    const gl = this.gl;
    this.ensureFboSize(width, height);
    gl.viewport(0, 0, this.fboW, this.fboH);
    gl.bindVertexArray(this.vao);

    let readIdx = 0;
    let writeIdx = 1;

    // Clear initial base buffer.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[readIdx]);
    if (showCheckerboard) {
      gl.clearColor(0, 0, 0, 0);
    } else {
      const [r, g, b] = parseHexRgb(bgHex);
      gl.clearColor(r, g, b, 1);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.layerProg);
    for (const layer of layers) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[writeIdx]);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex[readIdx]);
      gl.uniform1i(gl.getUniformLocation(this.layerProg, 'u_base'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.bitmap);
      gl.uniform1i(gl.getUniformLocation(this.layerProg, 'u_layer'), 1);

      gl.uniform2f(gl.getUniformLocation(this.layerProg, 'u_canvasSize'), this.fboW, this.fboH);
      gl.uniform2f(gl.getUniformLocation(this.layerProg, 'u_layerSize'), layer.bitmap.width, layer.bitmap.height);
      gl.uniform2f(gl.getUniformLocation(this.layerProg, 'u_translate'), layer.transform.x, layer.transform.y);
      gl.uniform2f(gl.getUniformLocation(this.layerProg, 'u_scale'), layer.transform.scaleX, layer.transform.scaleY);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_rotation'), (layer.transform.rotationDeg * Math.PI) / 180);
      gl.uniform1i(
        gl.getUniformLocation(this.layerProg, 'u_fitMode'),
        layer.fitMode === 'cover' ? 1 : layer.fitMode === 'original' ? 2 : 0,
      );
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_opacity'), layer.opacity);
      const bIdx =
        layer.blendMode === 'multiply'
          ? 1
          : layer.blendMode === 'screen'
            ? 2
            : layer.blendMode === 'add'
              ? 3
              : layer.blendMode === 'overlay'
                ? 4
                : 0;
      gl.uniform1i(gl.getUniformLocation(this.layerProg, 'u_blendMode'), bIdx);

      const cg = layer.colorGrade;
      gl.uniform1i(gl.getUniformLocation(this.layerProg, 'u_gradeEnabled'), cg.enabled && !layer.bypassColor ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_exposure'), cg.exposureEv);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_brightness'), cg.brightness);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_contrast'), cg.contrast);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_saturation'), cg.saturation);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_gamma'), cg.gamma);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_temperature'), cg.temperature);
      gl.uniform1f(gl.getUniformLocation(this.layerProg, 'u_tint'), cg.tint);
      gl.uniform3fv(gl.getUniformLocation(this.layerProg, 'u_shadows'), cg.shadows);
      gl.uniform3fv(gl.getUniformLocation(this.layerProg, 'u_midtones'), cg.midtones);
      gl.uniform3fv(gl.getUniformLocation(this.layerProg, 'u_highlights'), cg.highlights);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      const tmp = readIdx;
      readIdx = writeIdx;
      writeIdx = tmp;
    }

    // Blit to screen canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.blitProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex[readIdx]);
    gl.uniform1i(gl.getUniformLocation(this.blitProg, 'u_tex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.blitProg, 'u_checker'), showCheckerboard ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.fboTex[0]);
    gl.deleteTexture(this.fboTex[1]);
    gl.deleteTexture(this.layerTex);
    gl.deleteFramebuffer(this.fbo[0]);
    gl.deleteFramebuffer(this.fbo[1]);
    gl.deleteProgram(this.layerProg);
    gl.deleteProgram(this.blitProg);
    gl.deleteVertexArray(this.vao);
  }
}
