// ===== 그림판 → PNG (AI방이 그림을 이미지로 보게) =====
module.exports = { pngChunk, parseDrawColor, drawImageMime, decodeDrawPng, rasterizeDrawDoc };
const zlib = require("node:zlib");
const { clampSize } = require("./rooms-data");

// 의존성 없이 획을 직접 래스터화한다. 클라 paintStroke/compositeDraw 와 같은 규칙:
// 레이어마다 투명 판에 획을 차례로, 지우개는 그 레이어만, 보이는 레이어를 흰 바탕에 차례로 합성.
const DRAW_RASTER_MAX = 1024; // 긴 변 상한(확대는 안 함)
const DRAW_RASTER_BUDGET = 40e6; // 픽셀 검사 총량 — 채널 누구나 부를 수 있고 이벤트 루프 하나에서 도니 넘으면 뒤 획은 생략한다
const DRAW_RASTER_IMG_B64_MAX = 5e6; // 따로 첨부하는 붙인 이미지 하나의 base64 상한 — Claude 는 5MB 넘는 이미지를 거부한다
const DRAW_RASTER_IMG_SIDE_MAX = 8000; // 따로 첨부하는 이미지 한 변 상한 — Claude 는 8000px 넘으면 거부한다
const DRAW_RASTER_IMG_COUNT = 4;
const DRAW_PNG_DECODE_MAX = 8e6; // 직접 그려 넣는 붙인 PNG 픽셀 상한(RGBA 32MB)
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  let c = 0xffffffff;
  for (const b of body) c = PNG_CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, body, crc]);
}

// 획 색 → [r, g, b, a(0..1)]. 캔버스가 못 읽는 색(5·7자리 hex 등)은 캔버스 기본값처럼 검정.
function parseDrawColor(value) {
  const s = typeof value === "string" ? value.trim() : "";
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const h = hex[1].length <= 4 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]*)\)$/i.exec(s);
  const v = fn ? fn[1].split(",").map((x) => Number(x.trim())) : [];
  if (v.length >= 3 && v.length <= 4 && v.every(Number.isFinite)) {
    const c = (x) => Math.max(0, Math.min(255, Math.round(x)));
    return [c(v[0]), c(v[1]), c(v[2]), v.length === 4 ? Math.max(0, Math.min(1, v[3])) : 1];
  }
  return [0, 0, 0, 1];
}

// 붙인 이미지의 실제 형식(선언된 mime 이 아니라 앞 바이트로). 모르는 형식이면 "" — 엉뚱한 데이터가 AI 요청 전체를 깨지 않게.
function drawImageMime(b64) {
  const h = Buffer.from(b64.slice(0, 24), "base64");
  if (h.subarray(0, 8).equals(PNG_SIG)) return "image/png";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (h.toString("latin1", 0, 4) === "RIFF" && h.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return "";
}

// 붙인 PNG → { w, h, px: 스트레이트 RGBA } 또는 null. 채우기·큰 붙인 이미지는 클라 canvas.toDataURL 결과라
// 8비트 RGB/RGBA·비인터레이스면 충분하다(그 밖의 PNG 는 null → 따로 첨부). 풀린 크기를 IHDR 로 정확히 묶어 압축 폭탄을 막는다.
function decodeDrawPng(buf, maxPixels) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG) || buf.toString("latin1", 12, 16) !== "IHDR") return null;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const bpp = buf[25] === 6 ? 4 : buf[25] === 2 ? 3 : 0;
  if (!w || !h || w * h > maxPixels || buf[24] !== 8 || !bpp || buf[28] !== 0) return null;
  const idat = [];
  for (let o = 8; o + 12 <= buf.length;) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString("latin1", o + 4, o + 8);
    if (o + 12 + len > buf.length) return null;
    if (type === "IDAT") idat.push(buf.subarray(o + 8, o + 8 + len));
    if (type === "IEND") break;
    o += 12 + len;
  }
  const stride = w * bpp;
  const size = (stride + 1) * h;
  const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: size }); // 더 크면 던진다
  if (raw.length !== size) return null;
  const px = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  let cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    if (f > 4) return null;
    const line = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      let v = raw[line + i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v; // Uint8 이라 256 으로 감긴다
    }
    for (let x = 0, o = y * w * 4; x < w; x++, o += 4) {
      px[o] = cur[x * bpp]; px[o + 1] = cur[x * bpp + 1]; px[o + 2] = cur[x * bpp + 2];
      px[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
    [prev, cur] = [cur, prev];
  }
  return { w, h, px };
}

// 그림판 문서 → { png, width, height, images, skipped, truncated, spent }. 순수(디스크·네트워크 없음).
// 붙인 이미지(tool:"image") 중 디코드할 수 있는 PNG(채우기 포함)는 획 순서대로 그 레이어에 그려 넣는다.
// 그 밖(JPEG·WebP·특이한 PNG·작업량 초과)은 원래 좌표와 함께 따로 돌려준다(최대 4개, 나머지는 skipped).
// truncated = 작업량 상한(budget, 픽셀 검사 수)을 넘어 그리지 않은 획 수, spent = 쓴 작업량(호출측이 여러 장에 나눠 쓰게).
function rasterizeDrawDoc(doc, budget = DRAW_RASTER_BUDGET) {
  const start = budget;
  const dw = clampSize(doc?.width, 900);
  const dh = clampSize(doc?.height, 600);
  const scale = Math.min(1, DRAW_RASTER_MAX / Math.max(dw, dh));
  const W = Math.max(1, Math.round(dw * scale));
  const H = Math.max(1, Math.round(dh * scale));
  const out = new Float32Array(W * H * 3).fill(1); // 흰 바탕
  const layer = new Float32Array(W * H * 4); // 프리멀티플라이 RGBA, 레이어마다 다시 쓴다
  const stamp = new Uint32Array(W * H); // 이번 획이 이미 칠한 픽셀 — 이음새에서 반투명 색이 겹쳐 진해지지 않게 획마다 한 번만 합성
  const images = [];
  let skipped = 0;
  let truncated = 0;
  let id = 0;
  for (const l of Array.isArray(doc?.layers) ? doc.layers.slice(0, 20) : []) {
    if (!l || l.visible === false) continue;
    layer.fill(0);
    let dirty = false;
    for (const s of Array.isArray(l.strokes) ? l.strokes : []) {
      if (!s || typeof s !== "object") continue;
      if (s.tool === "image") {
        const src = typeof s.src === "string" ? s.src : "";
        const at = src.slice(0, 64).indexOf(";base64,");
        const data = at > 0 && src.startsWith("data:image/") ? src.slice(at + 8) : "";
        const mimeType = data && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? drawImageMime(data) : "";
        if (!mimeType) { skipped++; continue; }
        const [ix, iy, iw, ih] = [s.x, s.y, s.w, s.h].map(Number);
        if (![ix, iy, iw, ih].every(Number.isFinite) || iw <= 0 || ih <= 0) continue; // 캔버스도 아무것도 안 그린다
        const X = ix * scale, Y = iy * scale, Wd = iw * scale, Hd = ih * scale;
        const x0 = Math.max(0, Math.floor(X)), x1 = Math.min(W, Math.ceil(X + Wd));
        const y0 = Math.max(0, Math.floor(Y)), y1 = Math.min(H, Math.ceil(Y + Hd));
        if (x0 >= x1 || y0 >= y1) continue; // 판 밖
        const png = mimeType === "image/png" ? Buffer.from(data, "base64") : null;
        const buf = png && png.length >= 33 ? png : null;
        const sw = buf ? buf.readUInt32BE(16) : 0, sh = buf ? buf.readUInt32BE(20) : 0;
        if (png && (!sw || !sh)) { skipped++; continue; } // IHDR 도 없는 PNG 는 AI 요청만 깬다
        const cost = sw * sh * 4 + (x1 - x0) * (y1 - y0); // 필터 풀기는 원본 바이트(픽셀당 4)마다, 합성은 그릴 자리마다
        let img = null;
        if (buf && cost <= budget) {
          budget -= cost; // 풀다 실패해도 쓴 시간은 센다
          try { img = decodeDrawPng(buf, DRAW_PNG_DECODE_MAX); } catch { img = null; }
        }
        if (img) {
          for (let py = y0; py < y1; py++) {
            const sy = Math.min(img.h - 1, Math.max(0, Math.floor((py + 0.5 - Y) / Hd * img.h)));
            for (let px = x0; px < x1; px++) {
              const sx = Math.min(img.w - 1, Math.max(0, Math.floor((px + 0.5 - X) / Wd * img.w)));
              const o = (sy * img.w + sx) * 4;
              const a = img.px[o + 3] / 255;
              if (!a) continue;
              const k = (py * W + px) * 4;
              const keep = 1 - a; // 스트레이트 알파 → 프리멀티플라이 판에 source-over
              layer[k] = (img.px[o] / 255) * a + layer[k] * keep;
              layer[k + 1] = (img.px[o + 1] / 255) * a + layer[k + 1] * keep;
              layer[k + 2] = (img.px[o + 2] / 255) * a + layer[k + 2] * keep;
              layer[k + 3] = a + layer[k + 3] * keep;
            }
          }
          dirty = true;
          continue;
        }
        const tooBig = data.length > DRAW_RASTER_IMG_B64_MAX || sw > DRAW_RASTER_IMG_SIDE_MAX || sh > DRAW_RASTER_IMG_SIDE_MAX;
        if (images.length < DRAW_RASTER_IMG_COUNT && !tooBig) images.push({ mimeType, data, x: ix, y: iy, w: iw, h: ih });
        else skipped++;
        continue;
      }
      if (!Array.isArray(s.points)) continue;
      if (budget <= 0) { truncated++; continue; }
      const size = Number(s.size);
      const r = Math.max(0.5, (Number.isFinite(size) ? Math.max(1, Math.min(300, size)) : 4) * scale / 2);
      const r2 = r * r;
      const gap = r / 4; // 축소하면 촘촘한 점은 같은 자리에 겹치므로 건너뛴다(모양은 거의 그대로, 검사 수는 크게 준다)
      const pts = [];
      let tail = null;
      for (const p of s.points.slice(0, 8000)) {
        if (!Array.isArray(p)) continue;
        const x = Number(p[0]) * scale;
        const y = Number(p[1]) * scale;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const last = pts[pts.length - 1];
        tail = [x, y];
        if (last && Math.abs(x - last[0]) < gap && Math.abs(y - last[1]) < gap) continue;
        pts.push(tail);
        tail = null;
      }
      if (tail) pts.push(tail);
      if (!pts.length) continue;
      // 선분마다 반지름만큼 넓힌 상자(캔버스로 자름) — 그 넓이를 미리 세어 예산을 넘으면 이 획부터 그리지 않는다.
      const segs = [];
      let cost = 0;
      for (let i = 0; i < Math.max(1, pts.length - 1); i++) {
        const a = pts[i];
        const b = pts[Math.min(i + 1, pts.length - 1)];
        const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r));
        const x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0]) + r));
        const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r));
        const y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1]) + r));
        if (x0 > x1 || y0 > y1) continue;
        cost += (x1 - x0 + 1) * (y1 - y0 + 1);
        segs.push([a, b, x0, x1, y0, y1]);
      }
      if (cost > budget) { truncated++; continue; } // 이 획만 뺀다 — 뒤의 가벼운 획은 계속 그린다
      budget -= cost;
      const [cr, cg, cb, ca] = parseDrawColor(s.color);
      const erase = s.tool === "eraser"; // destination-out: 색의 알파만큼 그 레이어를 지운다
      const keep = 1 - ca;
      id++;
      for (const [a, b, x0, x1, y0, y1] of segs) {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        for (let py = y0; py <= y1; py++) {
          const cy = py + 0.5;
          for (let px = x0; px <= x1; px++) {
            const cx = px + 0.5;
            let t = len2 > 0 ? ((cx - a[0]) * dx + (cy - a[1]) * dy) / len2 : 0;
            t = t > 0 ? (t < 1 ? t : 1) : 0; // NaN 도 0
            const ex = a[0] + t * dx - cx;
            const ey = a[1] + t * dy - cy;
            if (!(ex * ex + ey * ey <= r2)) continue;
            const i = py * W + px;
            if (stamp[i] === id) continue;
            stamp[i] = id;
            const k = i * 4;
            if (erase) {
              layer[k] *= keep; layer[k + 1] *= keep; layer[k + 2] *= keep; layer[k + 3] *= keep;
            } else {
              layer[k] = (cr / 255) * ca + layer[k] * keep;
              layer[k + 1] = (cg / 255) * ca + layer[k + 1] * keep;
              layer[k + 2] = (cb / 255) * ca + layer[k + 2] * keep;
              layer[k + 3] = ca + layer[k + 3] * keep;
            }
          }
        }
      }
      dirty = true;
    }
    if (!dirty) continue;
    for (let i = 0, k = 0, j = 0; i < W * H; i++, k += 4, j += 3) {
      const la = layer[k + 3];
      if (!la) continue;
      out[j] = layer[k] + out[j] * (1 - la);
      out[j + 1] = layer[k + 1] + out[j + 1] * (1 - la);
      out[j + 2] = layer[k + 2] + out[j + 2] * (1 - la);
    }
  }
  const raw = Buffer.alloc((W * 3 + 1) * H); // 줄마다 필터 0(없음) + RGB
  for (let y = 0, o = 0, j = 0; y < H; y++) {
    raw[o++] = 0;
    for (let x = 0; x < W * 3; x++) raw[o++] = Math.max(0, Math.min(255, Math.round(out[j++] * 255)));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 2; // RGB
  const png = Buffer.concat([PNG_SIG, pngChunk("IHDR", ihdr), pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
  return { png, width: W, height: H, images, skipped, truncated, spent: start - budget };
}
