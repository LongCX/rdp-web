// Puts full-colour (4:4:4) pictures back together. AVC444 sends them as two ordinary H.264 pictures:
// one with the brightness and quarter-resolution colours, one with the missing colours packed into
// its planes (MS-RDPEGFX 3.3.8.3.2 and 3.3.8.3.3). Results match FreeRDP's CPU code (prim_YUV.c).

export type Rect = [x: number, y: number, w: number, h: number];
export interface Planes {
  width: number;
  height: number;
  interleaved: boolean;
  data: Uint8Array;
  layout: PlaneLayout[];
}

/** Null when the browser doesn't give access to the planes. */
export async function planes(f: VideoFrame): Promise<Planes | null> {
  try {
    if (f.format !== 'I420' && f.format !== 'NV12') return null;
    // with the rows an encoder adds to fill whole macroblocks: colours can be packed there too
    const rect = { x: 0, y: 0, width: f.codedWidth, height: f.codedHeight };
    const data = new Uint8Array(f.allocationSize({ rect }));
    const layout = await f.copyTo(data, { rect });
    return { width: rect.width, height: rect.height, interleaved: f.format === 'NV12', data, layout };
  } catch {
    return null;
  } finally {
    f.close();
  }
}

const vertex = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0, 1); }`;

const fetchUV = `uniform sampler2D Y, U, V; uniform bool interleaved;
float u(ivec2 p) { return texelFetch(U, p, 0).r; }
float v(ivec2 p) { return interleaved ? texelFetch(U, p, 0).g : texelFetch(V, p, 0).r; }`;

const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; out vec4 o;`;

// brightness, and one colour for every 2x2 pixels
const luma = `${head} ${fetchUV}
void main() { ivec2 p = ivec2(gl_FragCoord.xy); o = vec4(texelFetch(Y, p, 0).r, u(p / 2), v(p / 2), 1); }`;

// the colours of the three other pixels
const chroma1 = `${head} ${fetchUV}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if ((p.y & 1) == 1) { // blocks of 16 rows: 8 for U, 8 for V
    int k = p.y / 2, row = 16 * (k / 8) + k % 8;
    if (row + 8 >= textureSize(Y, 0).y) discard;
    o = vec4(0, texelFetch(Y, ivec2(p.x, row), 0).r, texelFetch(Y, ivec2(p.x, row + 8), 0).r, 1);
  } else if ((p.x & 1) == 1) o = vec4(0, u(p / 2), v(p / 2), 1);
  else discard;
}`;
const chroma2 = `${head} ${fetchUV}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); int w = textureSize(Y, 0).x;
  if ((p.x & 1) == 1) // left half U, right half V
    o = vec4(0, texelFetch(Y, ivec2(p.x / 2, p.y), 0).r, texelFetch(Y, ivec2(p.x / 2 + w / 2, p.y), 0).r, 1);
  else if ((p.y & 1) == 1) {
    ivec2 a = ivec2(p.x / 4, p.y / 2), b = a + ivec2(w / 4, 0);
    o = (p.x & 2) == 0 ? vec4(0, u(a), u(b), 1) : vec4(0, v(a), v(b), 1);
  } else discard;
}`;

const paint = `${head}
uniform sampler2D S; uniform int height;
ivec3 at(ivec2 p) { return ivec3(texelFetch(S, p, 0).rgb * 255.0 + 0.5); }
int sharpen(int c, int others) { // the encoder averaged this pixel's colour with its neighbours'
  int s = clamp(4 * c - others, 0, 255);
  return abs(s - c) < 30 ? c : s;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.x, height - 1 - int(gl_FragCoord.y));
  ivec3 c = at(p);
  if ((p.x & 1) == 0 && (p.y & 1) == 0 && all(lessThan(p + 1, textureSize(S, 0)))) {
    ivec3 n = at(p + ivec2(1, 0)) + at(p + ivec2(0, 1)) + at(p + ivec2(1, 1));
    c.gb = ivec2(sharpen(c.g, n.g), sharpen(c.b, n.b));
  }
  int y = c.r * 256, u = c.g - 128, v = c.b - 128;
  o = vec4(vec3(clamp(ivec3(y + 403 * v, y - 48 * u - 120 * v, y + 475 * u) >> 8, 0, 255)) / 255.0, 1);
}`;

export class Yuv444 {
  readonly canvas: OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private programs: Record<'luma' | 'chroma1' | 'chroma2' | 'paint', WebGLProgram>;
  private textures: WebGLTexture[]; // Y, U (or both colours), V
  private state: WebGLTexture; // Y, U and V of every pixel
  private target: WebGLFramebuffer;
  private h: number;

  /** Emulated on the CPU this is slower than FreeRDP's own code, so it takes a real GPU. */
  static supported() {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  }

  constructor(w: number, h: number) {
    this.h = h;
    this.canvas = new OffscreenCanvas(w, h);
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('no WebGL2');
    this.gl = gl;
    this.programs = {
      luma: this.program(luma),
      chroma1: this.program(chroma1),
      chroma2: this.program(chroma2),
      paint: this.program(paint),
    };
    this.textures = [this.texture(), this.texture(), this.texture()];
    this.state = this.texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    this.target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.state, 0);
    gl.clearColor(0, 0.5, 0.5, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
  }

  /** kind: brightness, or the missing colours in the layout of version 1 or 2. */
  add(kind: 'luma' | 'chroma1' | 'chroma2', p: Planes, rects: Rect[]) {
    const gl = this.gl;
    const half = [p.width >> 1, p.height >> 1] as const;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const upload = (i: number, size: readonly [number, number], two = false) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, two ? p.layout[i].stride >> 1 : p.layout[i].stride);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        two ? gl.RG8 : gl.R8,
        ...size,
        0,
        two ? gl.RG : gl.RED,
        gl.UNSIGNED_BYTE,
        p.data,
        p.layout[i].offset,
      );
    };
    upload(0, [p.width, p.height]);
    upload(1, half, p.interleaved);
    if (!p.interleaved) upload(2, half);
    const program = this.programs[kind];
    gl.useProgram(program);
    ['Y', 'U', 'V'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), i));
    gl.uniform1i(gl.getUniformLocation(program, 'interleaved'), +p.interleaved);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.colorMask(kind === 'luma', true, true, true);
    for (const [x, y, w, h] of rects) {
      gl.scissor(x, y, w, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.colorMask(true, true, true, true);
  }

  /** Brings the canvas up to date. */
  paint(rects: Rect[]) {
    const gl = this.gl,
      program = this.programs.paint;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.state);
    gl.uniform1i(gl.getUniformLocation(program, 'S'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'height'), this.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const [x, y, w, h] of rects) {
      gl.scissor(x, this.h - y - h, w, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  close() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private texture() {
    const gl = this.gl,
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  }

  private program(fragment: string) {
    const gl = this.gl,
      p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(
        gl
          .getAttachedShaders(p)!
          .map((s) => gl.getShaderInfoLog(s))
          .join('\n') || gl.getProgramInfoLog(p)!,
      );
    }
    return p;
  }
}
