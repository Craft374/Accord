// ===== 공동 그림판 (draw) =====
// 방별 캔버스를 레이어 단위 offscreen 캔버스로 구성하고, 획(stroke)을 실시간 브로드캐스트한다.
// 서버는 append-only(획 추가) 모델이라 늦게 들어와도 전체 문서를 받아 리플레이하면 동일 화면이 된다.
const DRAW_MIN_POINT_DIST = 1.5; // 이 거리보다 덜 움직이면 점을 추가하지 않음(용량 절약)

function openDrawRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.draw?.roomId === roomId) {
    document.body.classList.add("draw-open");
    return;
  }
  state.draw = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    width: 900,
    height: 600,
    layers: [], // { id, name, visible, strokes:[], canvas, ctx }
    activeLayerId: "",
    selectedLayerIds: new Set(), // Shift+클릭 다중선택(병합/일괄삭제용)
    tool: "pen",
    color: dom.drawColor?.value || "#1a1a1a",
    size: Number(dom.drawSize?.value) || 4,
    zoom: 1,
    strokeCounter: 0,
    drawing: null,
    myStrokes: [], // 내가 그린 획 스택(실행취소용) { layerId, strokeId }
    myRedo: [], // 실행취소한 획 스택(다시실행용) { layerId, stroke }
    imageCache: new Map(),
    loaded: false,
    writable: canWriteRoom(found.channel, found.room),
    spaceDown: false, // 스페이스로 화면 이동(팬) 준비 상태
    panning: null, // { startX, startY, scrollLeft, scrollTop }
    touches: new Map(), // 터치 손가락 pointerId -> { x, y } (두 손가락 확대·이동용)
    pinch: null, // { dist, zoom, mx, my } 두 손가락 확대·이동 중
    penSeen: false, // S Pen 을 한 번이라도 쓰면 손가락은 그리지 않고 화면 이동만 한다(손바닥 오인 방지)
    transform: null, // 이동·크기 변형 세션
    cursors: new Map(), // clientId -> { name, x, y, tool, color, size, drawing, trail:[], ts }
    hoverPt: null, // 브러시 미리보기용 최근 캔버스 좌표
    cursorSeq: 0,
  };
  setDrawTool("pen");
  document.body.classList.add("draw-open");
  if (dom.drawRoomName) dom.drawRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.drawRoomName, found.channel);
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  setDrawStatus("불러오는 중…");
  if (dom.drawLayerList) dom.drawLayerList.innerHTML = "";
  sendSocket({ type: "draw:open", roomId });
  renderRooms();
}

function closeDrawView() {
  if (!state.draw) return;
  sendSocket({ type: "draw:close" });
  state.draw = null;
  document.body.classList.remove("draw-open");
  dom.drawCanvasStage?.classList.remove("space", "panning");
  dom.drawCanvasScroll?.classList.remove("space", "panning");
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  exitFocusMode();
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 그림판이 사라졌거나 이름이 바뀌었는지 확인.
function verifyActiveDraw() {
  if (!state.draw) return;
  const found = findRoomInChannels(state.draw.roomId);
  if (!found || found.room.type !== "draw") { closeDrawView(); return; }
  state.draw.name = found.room.name;
  state.draw.channelId = found.channel.id;
  state.draw.writable = canWriteRoom(found.channel, found.room);
  if (dom.drawRoomName) dom.drawRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.drawRoomName, found.channel);
}

let drawStatusTimer = null;
function setDrawStatus(text, tone) {
  const el = dom.drawStatus;
  if (!el) return;
  clearTimeout(drawStatusTimer);
  // 캔버스 위 토스트로 띄운다(툴바 버튼을 밀지 않음). 빈 문자열이면 숨긴다.
  if (!text) {
    el.classList.remove("show");
    return;
  }
  el.textContent = text;
  el.className = "draw-status show" + (tone === "bad" ? " bad" : "");
  // 읽기 전용 안내(muted)는 계속 떠 있고, 나머지 확인 메시지는 잠시 뒤 사라진다.
  if (tone !== "muted") {
    drawStatusTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
}

function nextDrawStrokeId() {
  const d = state.draw;
  return `${state.clientId || "me"}-${++d.strokeCounter}-${Date.now().toString(36)}`;
}

// ── 문서/레이어 구성 ──
// 화질 개선: 캔버스 backing store 를 devicePixelRatio 만큼 키운다. 획 좌표는 그대로 논리(문서) 단위를
// 쓰고, 레이어 컨텍스트에 ctx.scale(dpr,dpr) 을 걸어 매핑한다(크로스클라이언트 동기화가 논리 단위에 의존하므로).
// width/height 대입은 캔버스 변환행렬을 초기화하므로, 대입할 때마다 스케일을 다시 걸어야 한다.
function drawPixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  if (!isMobileWeb()) return dpr;
  // 폰·태블릿: 레이어마다 문서×dpr² 픽셀이라 배율 2·레이어당 약 1600만 픽셀로 묶는다(메모리 부족·빈 캔버스 방지).
  const d = state.draw;
  const area = Math.max(1, (d?.width || 900) * (d?.height || 600));
  return Math.min(dpr, 2, Math.max(1, Math.sqrt(16e6 / area)));
}
function sizeDrawingCanvas(canvas, d) {
  const dpr = drawPixelRatio();
  canvas.width = Math.max(1, Math.round(d.width * dpr));
  canvas.height = Math.max(1, Math.round(d.height * dpr));
  return dpr;
}
function makeLayerCanvas(d) {
  const c = document.createElement("canvas");
  const dpr = sizeDrawingCanvas(c, d);
  c.getContext("2d").scale(dpr, dpr);
  return c;
}

function buildDrawFromDoc(doc) {
  const d = state.draw;
  d.width = doc.width || 900;
  d.height = doc.height || 600;
  d.imageCache.clear();
  d.layers = (doc.layers || []).map((raw) => {
    const layer = {
      id: raw.id,
      name: raw.name || "레이어",
      visible: raw.visible !== false,
      locked: raw.locked === true,
      strokes: Array.isArray(raw.strokes) ? raw.strokes.slice() : [],
      canvas: null,
      ctx: null,
    };
    layer.canvas = makeLayerCanvas(d);
    layer.ctx = layer.canvas.getContext("2d");
    return layer;
  });
  if (!d.layers.length) {
    const layer = { id: "L1", name: "레이어 1", visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
    layer.ctx = layer.canvas.getContext("2d");
    d.layers.push(layer);
  }
  d.activeLayerId = d.layers[d.layers.length - 1].id;
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  renderDrawLayers();
}

function findDrawLayer(layerId) {
  return state.draw?.layers.find((l) => l.id === layerId) || null;
}

function applyCanvasSize() {
  const d = state.draw;
  const canvas = dom.drawCanvas;
  if (!canvas) return;
  // 메인 캔버스는 레이어를 1:1 픽셀로 합성만 하므로 스케일을 걸지 않는다.
  sizeDrawingCanvas(canvas, d);
  for (const layer of d.layers) {
    const dpr = sizeDrawingCanvas(layer.canvas, d);
    layer.ctx.scale(dpr, dpr);
  }
  applyZoom(); // CSS 표시 크기·오버레이 해상도 갱신
}

const DRAW_ZOOM_MIN = 0.1;
const DRAW_ZOOM_MAX = 8;

// 줌 배율을 CSS 표시 크기에 반영하고, 오버레이 해상도를 표시 픽셀에 맞춘다(라벨이 확대에도 또렷하게).
function applyZoom() {
  const d = state.draw;
  if (!d) return;
  const z = d.zoom || 1;
  const w = Math.max(1, Math.round(d.width * z));
  const h = Math.max(1, Math.round(d.height * z));
  if (dom.drawCanvas) {
    dom.drawCanvas.style.width = `${w}px`;
    dom.drawCanvas.style.height = `${h}px`;
  }
  if (dom.drawOverlay) {
    dom.drawOverlay.width = w;
    dom.drawOverlay.height = h;
    dom.drawOverlay.style.width = `${w}px`;
    dom.drawOverlay.style.height = `${h}px`;
  }
  if (dom.drawZoomReset) dom.drawZoomReset.textContent = `${Math.round(z * 100)}%`;
  renderDrawOverlay();
}

// clientX/Y(마우스)를 주면 그 지점을 기준으로 확대/축소(포토샵식). 안 주면 현재 스크롤 유지.
function setDrawZoom(z, clientX, clientY) {
  const d = state.draw;
  if (!d) return;
  const nz = Math.max(DRAW_ZOOM_MIN, Math.min(DRAW_ZOOM_MAX, z));
  const scroll = dom.drawCanvasScroll;
  const hasAnchor = scroll && dom.drawCanvas && clientX != null;
  let ax = 0, ay = 0;
  if (hasAnchor) {
    const rb = dom.drawCanvas.getBoundingClientRect();
    ax = (clientX - rb.left) / (d.zoom || 1); // 앵커의 캔버스 좌표
    ay = (clientY - rb.top) / (d.zoom || 1);
  }
  d.zoom = nz;
  applyZoom();
  if (hasAnchor) {
    const ra = dom.drawCanvas.getBoundingClientRect();
    scroll.scrollLeft += ra.left + ax * nz - clientX;
    scroll.scrollTop += ra.top + ay * nz - clientY;
  }
}

function zoomStep(dir, clientX, clientY) {
  const d = state.draw;
  if (!d) return;
  const factor = dir > 0 ? 1.2 : 1 / 1.2;
  setDrawZoom((d.zoom || 1) * factor, clientX, clientY);
}

// 한 획을 주어진 컨텍스트에 그린다(펜/지우개/이미지).
function paintStroke(ctx, stroke) {
  if (stroke.tool === "image") {
    const img = getStrokeImage(stroke);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, stroke.x, stroke.y, stroke.w, stroke.h);
    return;
  }
  const pts = stroke.points || [];
  if (!pts.length) return;
  ctx.save();
  ctx.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0], pts[0][1], Math.max(0.5, stroke.size / 2), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
  ctx.restore();
}

function getStrokeImage(stroke) {
  const d = state.draw;
  let img = d.imageCache.get(stroke.id);
  if (!img) {
    img = new Image();
    img.onload = () => {
      // 이미지 로드가 끝나면 해당 획이 남아있을 때만 다시 그린다.
      if (!state.draw) return;
      const layer = state.draw.layers.find((l) => l.strokes.some((s) => s.id === stroke.id));
      if (layer) { renderLayer(layer); compositeDraw(); }
    };
    img.src = stroke.src;
    d.imageCache.set(stroke.id, img);
  }
  return img;
}

// 레이어 offscreen을 그 레이어의 모든 획으로 다시 그린다.
function renderLayer(layer) {
  const d = state.draw;
  layer.ctx.clearRect(0, 0, d.width, d.height);
  for (const stroke of layer.strokes) paintStroke(layer.ctx, stroke);
  // 진행 중인 내 획이 이 레이어면 함께 표시(재렌더로 지워지지 않게).
  if (d.drawing && d.drawing.layer === layer) paintStroke(layer.ctx, d.drawing.stroke);
}

// 표시 캔버스에 보이는 레이어들을 순서대로 합성한다.
// 메인 캔버스는 스케일이 없으므로 레이어(backing 픽셀 크기가 동일)를 1:1로 복사한다.
function compositeDraw() {
  const canvas = dom.drawCanvas;
  const d = state.draw;
  const ctx = canvas?.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const layer of d.layers) {
    if (layer.visible) ctx.drawImage(layer.canvas, 0, 0);
  }
}

// ── 로컬 그리기 ──
// 항상 논리(문서) 좌표로 변환한다 — backing 픽셀 해상도(DPR)와 무관해야 여러 클라이언트 간 좌표가 맞는다.
function drawPointFromEvent(event) {
  const canvas = dom.drawCanvas;
  const d = state.draw;
  const rect = canvas.getBoundingClientRect();
  const sx = d.width / rect.width;
  const sy = d.height / rect.height;
  return [(event.clientX - rect.left) * sx, (event.clientY - rect.top) * sy];
}

function onDrawPointerDown(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (event.button !== undefined && event.button !== 0 && event.button !== 1) return;
  d.hoverPt = drawPointFromEvent(event);
  if (event.pointerType === "pen") {
    d.penSeen = true;
    if (d.panning) endPan(event); // 손바닥이 먼저 닿아 시작된 화면 이동은 펜이 오면 끝낸다
    d.pinch = null;
  }
  if (event.pointerType === "touch" && onDrawTouchDown(event)) return;

  // 팬(화면 이동): 스페이스 누름 또는 가운데 버튼
  if (d.spaceDown || event.button === 1) { beginPan(event); return; }

  // 이동·크기 변형 도구
  if (d.tool === "move") { beginTransform(event); return; }

  if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (!layer.visible) { setDrawStatus("숨긴 레이어에는 그릴 수 없어요", "bad"); return; }
  if (layer.locked) { setDrawStatus("잠긴 레이어에는 그릴 수 없어요", "bad"); return; }
  event.preventDefault();

  // 페인트통(채우기)
  if (d.tool === "fill") { floodFillAt(d.hoverPt, layer); return; }

  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* 캡처 실패해도 그리기는 진행 */ }
  const stroke = {
    id: nextDrawStrokeId(),
    tool: d.tool,
    color: d.color,
    size: d.size,
    points: [d.hoverPt],
  };
  d.drawing = { stroke, layer, pointerId: event.pointerId };
  renderLayer(layer);
  compositeDraw();
  sendDrawCursor(true, true);
}

// 터치 손가락: 두 번째 손가락이 닿으면 그리던 획을 버리고 두 손가락 확대·이동으로 넘어간다.
// S Pen 을 쓴 뒤나 읽기 전용이면 한 손가락은 화면 이동. 처리했으면 true(나머지 pointerdown 처리 생략).
function onDrawTouchDown(event) {
  const d = state.draw;
  const owner = drawPointerOwner(d);
  if (owner !== undefined && !d.touches.has(owner)) return true; // 펜·마우스로 그리는 중 닿은 손가락·손바닥은 무시
  d.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (d.touches.size >= 2) {
    event.preventDefault();
    if (d.drawing) {
      const { layer } = d.drawing;
      d.drawing = null;
      renderLayer(layer);
      compositeDraw();
      sendDrawCursor(false, true); // 이미 보낸 라이브 펜 트레일을 정리
    }
    const t = d.transform;
    if (t?.dragging) { t.box = { ...t.startBox }; applyTransformToLayer(); t.dragging = false; }
    if (d.panning) { d.panning = null; dom.drawCanvasStage?.classList.remove("panning"); }
    const [a, b] = [...d.touches.values()];
    d.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: d.zoom || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    renderDrawOverlay();
    return true;
  }
  if (d.penSeen || !d.writable) { beginPan(event); return true; }
  return false;
}

function updateDrawPinch() {
  const d = state.draw;
  const p = d.pinch;
  const [a, b] = [...d.touches.values()];
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  setDrawZoom(p.zoom * (Math.hypot(a.x - b.x, a.y - b.y) || 1) / p.dist, mx, my);
  const scroll = dom.drawCanvasScroll;
  if (scroll) { scroll.scrollLeft -= mx - p.mx; scroll.scrollTop -= my - p.my; }
  p.mx = mx; p.my = my;
}

// 지금 그리기·화면 이동·변형을 하고 있는 포인터 id(없으면 undefined).
function drawPointerOwner(d) {
  return d.drawing?.pointerId ?? d.panning?.pointerId ?? (d.transform?.dragging ? d.transform.pointerId : undefined);
}
// 그 포인터가 아닌 이벤트(다른 손가락·손바닥)인지.
function isOtherDrawPointer(d, event) {
  const owner = drawPointerOwner(d);
  return owner !== undefined && event.pointerId !== owner;
}

function onDrawPointerMove(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (event.pointerType === "touch" && d.touches.has(event.pointerId)) {
    d.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (d.pinch) { if (d.touches.size >= 2) updateDrawPinch(); return; }
  }
  if (isOtherDrawPointer(d, event)) return;
  if (d.panning) { updatePan(event); return; }
  if (d.transform && d.transform.dragging) { updateTransform(event); return; }

  const pt = drawPointFromEvent(event);
  d.hoverPt = pt;

  if (d.drawing) {
    const pts = d.drawing.stroke.points;
    const last = pts[pts.length - 1];
    const dx = pt[0] - last[0];
    const dy = pt[1] - last[1];
    if (dx * dx + dy * dy >= DRAW_MIN_POINT_DIST * DRAW_MIN_POINT_DIST) {
      pts.push(pt);
      if (pts.length > 8000) pts.length = 8000;
      // 마지막 구간만 증분 그리기(전체 재렌더 없이).
      const ctx = d.drawing.layer.ctx;
      ctx.save();
      ctx.globalCompositeOperation = d.drawing.stroke.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = d.drawing.stroke.color;
      ctx.lineWidth = d.drawing.stroke.size;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(pt[0], pt[1]);
      ctx.stroke();
      ctx.restore();
      compositeDraw();
    }
    sendDrawCursor(true, false);
  } else {
    sendDrawCursor(false, false);
  }
  renderDrawOverlay();
}

function onDrawPointerUp(event) {
  const d = state.draw;
  if (!d) return;
  if (event.pointerType === "touch" && d.touches.delete(event.pointerId) && d.pinch) {
    if (d.touches.size < 2) d.pinch = null; // 남은 손가락은 떼기 전까지 아무것도 하지 않는다
    return;
  }
  if (isOtherDrawPointer(d, event)) return;
  if (d.panning) { endPan(event); return; }
  if (d.transform && d.transform.dragging) { endTransform(event); return; }
  if (!d.drawing) return;
  const { stroke, layer } = d.drawing;
  d.drawing = null;
  layer.strokes.push(stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
  d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
  sendDrawCursor(false, true); // 그리기 종료를 즉시 알려 원격 라이브 트레일을 정리
  renderDrawOverlay();
}

// ── 화면 이동(팬): 스페이스 + 드래그 ──
function beginPan(event) {
  const d = state.draw;
  const scroll = dom.drawCanvasScroll;
  if (!scroll) return;
  event.preventDefault();
  d.panning = { x: event.clientX, y: event.clientY, sl: scroll.scrollLeft, st: scroll.scrollTop, pointerId: event.pointerId };
  dom.drawCanvasStage?.classList.add("panning");
  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
}
function updatePan(event) {
  const d = state.draw;
  const scroll = dom.drawCanvasScroll;
  if (!d.panning || !scroll) return;
  scroll.scrollLeft = d.panning.sl - (event.clientX - d.panning.x);
  scroll.scrollTop = d.panning.st - (event.clientY - d.panning.y);
}
function endPan(event) {
  const d = state.draw;
  d.panning = null;
  dom.drawCanvasStage?.classList.remove("panning");
  try { dom.drawCanvas.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
}

// ── 페인트통(flood fill) ──
// 활성 레이어의 현재 픽셀을 기준으로 연결된 영역을 칠하고, 칠한 영역만 이미지 획으로 추가한다
// (기존 image 획 타입을 재사용 → 서버 변경 없이 동기화·실행취소가 그대로 동작).
function hexToRgba(hex) {
  let h = String(hex || "#000000").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (h.length === 6) h += "ff";
  if (h.length !== 8) h = "000000ff";
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16)];
}

function floodFillAt(pt, layer) {
  const d = state.draw;
  // getImageData 는 ctx.scale(dpr,dpr) 변환을 무시하고 항상 backing 픽셀 그대로 준다 — 여기서만 물리 픽셀 좌표로 다룬다.
  const W = layer.canvas.width, H = layer.canvas.height;
  const dpr = W / d.width;
  const x0 = Math.floor(pt[0] * dpr), y0 = Math.floor(pt[1] * dpr);
  if (x0 < 0 || y0 < 0 || x0 >= W || y0 >= H) return;
  const ctx = layer.ctx;
  const img = ctx.getImageData(0, 0, W, H);
  const data = new Uint32Array(img.data.buffer);
  const idx0 = y0 * W + x0;
  const [fr, fg, fb, fa] = hexToRgba(d.color);
  const fill = ((fa << 24) | (fb << 16) | (fg << 8) | fr) >>> 0; // little-endian AABBGGRR
  const target = data[idx0];
  if (target === fill) return;
  const tol = 40;
  const tr = target & 0xff, tg = (target >> 8) & 0xff, tb = (target >> 16) & 0xff, ta = (target >>> 24) & 0xff;
  const match = (v) => {
    const r = v & 0xff, g = (v >> 8) & 0xff, b = (v >> 16) & 0xff, a = (v >>> 24) & 0xff;
    return Math.abs(r - tr) <= tol && Math.abs(g - tg) <= tol && Math.abs(b - tb) <= tol && Math.abs(a - ta) <= tol;
  };
  const seen = new Uint8Array(W * H);
  const filled = new Uint8Array(W * H);
  let minX = x0, minY = y0, maxX = x0, maxY = y0;
  const stack = [idx0];
  seen[idx0] = 1;
  while (stack.length) {
    const idx = stack.pop();
    if (!match(data[idx])) continue;
    data[idx] = fill;
    filled[idx] = 1;
    const px = idx % W, py = (idx - px) / W;
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (py < minY) minY = py; if (py > maxY) maxY = py;
    if (px > 0 && !seen[idx - 1]) { seen[idx - 1] = 1; stack.push(idx - 1); }
    if (px < W - 1 && !seen[idx + 1]) { seen[idx + 1] = 1; stack.push(idx + 1); }
    if (py > 0 && !seen[idx - W]) { seen[idx - W] = 1; stack.push(idx - W); }
    if (py < H - 1 && !seen[idx + W]) { seen[idx + W] = 1; stack.push(idx + W); }
  }
  // 칠한 영역만 잘라 이미지 획으로 만든다
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const out = document.createElement("canvas");
  out.width = bw; out.height = bh;
  const octx = out.getContext("2d");
  const oimg = octx.createImageData(bw, bh);
  const odata = new Uint32Array(oimg.data.buffer);
  for (let y = 0; y < bh; y++) {
    const srow = (minY + y) * W + minX;
    const drow = y * bw;
    for (let x = 0; x < bw; x++) if (filled[srow + x]) odata[drow + x] = fill;
  }
  octx.putImageData(oimg, 0, 0);
  // 획 좌표·크기는 논리(문서) 단위로 저장한다(다른 클라이언트의 DPR과 무관하게 같은 위치에 그려지도록).
  // 이미지 원본(out)은 물리 해상도 그대로 둬서 저장/전송 화질은 유지한다.
  const stroke = { id: nextDrawStrokeId(), tool: "image", src: out.toDataURL("image/png"), x: minX / dpr, y: minY / dpr, w: bw / dpr, h: bh / dpr };
  layer.strokes.push(stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
  d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
  setDrawStatus("채우기 완료", "");
}

// ── 이동·크기 변형 도구(레이어 통째로 이동/확대·축소) ──
function computeLayerBBox(layer) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of layer.strokes) {
    if (s.tool === "image") {
      minX = Math.min(minX, s.x); minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x + s.w); maxY = Math.max(maxY, s.y + s.h);
    } else {
      const r = (s.size || 1) / 2;
      for (const p of (s.points || [])) {
        minX = Math.min(minX, p[0] - r); minY = Math.min(minY, p[1] - r);
        maxX = Math.max(maxX, p[0] + r); maxY = Math.max(maxY, p[1] + r);
      }
    }
  }
  if (!isFinite(minX)) return null;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

function transformHandles(box) {
  const { x, y, w, h } = box;
  return {
    nw: [x, y], n: [x + w / 2, y], ne: [x + w, y],
    e: [x + w, y + h / 2], se: [x + w, y + h], s: [x + w / 2, y + h],
    sw: [x, y + h], w: [x, y + h / 2],
  };
}
function hitTransformHandle(pt, box, tolPx = 10) {
  const tol = tolPx / (state.draw.zoom || 1);
  for (const [name, [hx, hy]] of Object.entries(transformHandles(box))) {
    if (Math.abs(pt[0] - hx) <= tol && Math.abs(pt[1] - hy) <= tol) return name;
  }
  return null; // 핸들이 아니면 내부 이동
}

function beginTransform(event) {
  const d = state.draw;
  if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (layer.locked) { setDrawStatus("잠긴 레이어는 변형할 수 없어요", "bad"); return; }
  if (!d.transform || d.transform.layerId !== layer.id) {
    const bbox = computeLayerBBox(layer);
    if (!bbox) { setDrawStatus("빈 레이어입니다", "bad"); return; }
    d.transform = {
      layerId: layer.id,
      orig: { ...bbox },
      box: { ...bbox },
      snapshot: layer.strokes.map((s) => JSON.parse(JSON.stringify(s))),
      dragging: false,
    };
  }
  const t = d.transform;
  const pt = drawPointFromEvent(event);
  event.preventDefault();
  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
  t.handle = hitTransformHandle(pt, t.box, event.pointerType === "touch" ? 22 : 10); // 손가락은 핸들 판정을 넓게
  t.pointerId = event.pointerId;
  t.startPt = pt;
  t.startBox = { ...t.box };
  t.dragging = true;
  renderDrawOverlay();
}

function updateTransform(event) {
  const d = state.draw;
  const t = d.transform;
  if (!t || !t.dragging) return;
  const pt = drawPointFromEvent(event);
  const dx = pt[0] - t.startPt[0];
  const dy = pt[1] - t.startPt[1];
  const b = { ...t.startBox };
  const h = t.handle;
  if (!h) { b.x += dx; b.y += dy; }
  else {
    if (h.includes("e")) b.w = t.startBox.w + dx;
    if (h.includes("s")) b.h = t.startBox.h + dy;
    if (h.includes("w")) { b.x = t.startBox.x + dx; b.w = t.startBox.w - dx; }
    if (h.includes("n")) { b.y = t.startBox.y + dy; b.h = t.startBox.h - dy; }
    // 모서리 핸들 + Shift(터치는 항상): 원본 비율을 유지하며 크기 조절(많이 움직인 축이 기준).
    if ((event.shiftKey || event.pointerType === "touch") && h.length === 2) {
      const ratio = t.startBox.w / t.startBox.h;
      if (Math.abs(dx) >= Math.abs(dy)) {
        b.h = b.w / ratio;
        if (h.includes("n")) b.y = t.startBox.y + t.startBox.h - b.h;
      } else {
        b.w = b.h * ratio;
        if (h.includes("w")) b.x = t.startBox.x + t.startBox.w - b.w;
      }
    }
  }
  if (b.w < 4) b.w = 4;
  if (b.h < 4) b.h = 4;
  t.box = b;
  applyTransformToLayer();
  renderDrawOverlay();
}

function applyTransformToLayer() {
  const d = state.draw;
  const t = d.transform;
  const layer = findDrawLayer(t.layerId);
  if (!layer) return;
  const sx = t.box.w / t.orig.w;
  const sy = t.box.h / t.orig.h;
  const savg = (Math.abs(sx) + Math.abs(sy)) / 2;
  const mapX = (x) => t.box.x + (x - t.orig.x) * sx;
  const mapY = (y) => t.box.y + (y - t.orig.y) * sy;
  layer.strokes = t.snapshot.map((s) => {
    if (s.tool === "image") return { ...s, x: mapX(s.x), y: mapY(s.y), w: s.w * sx, h: s.h * sy };
    return { ...s, size: Math.max(0.5, (s.size || 1) * savg), points: (s.points || []).map((p) => [mapX(p[0]), mapY(p[1])]) };
  });
  renderLayer(layer);
  compositeDraw();
}

function endTransform(event) {
  const d = state.draw;
  const t = d.transform;
  if (!t) return;
  t.dragging = false;
  try { dom.drawCanvas.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
  const layer = findDrawLayer(t.layerId);
  if (!layer) { d.transform = null; return; }
  // 확정: 다음 드래그의 기준을 새 상태로 갱신하고 서버에 레이어 획을 통째로 교체 요청
  const before = t.snapshot.map((s) => JSON.parse(JSON.stringify(s))); // 이번 변형 전 상태
  const after = layer.strokes.map((s) => JSON.parse(JSON.stringify(s)));
  t.orig = { ...t.box };
  t.snapshot = after.map((s) => JSON.parse(JSON.stringify(s)));
  // 개별 획 undo 기록은 좌표가 바뀌어 무효 → 제거하되, 레이어 변형(replace)은 되돌릴 수 있게 기록으로 남긴다.
  d.myStrokes = d.myStrokes.filter((e) => !(e.layerId === layer.id && (e.kind || "stroke") === "stroke"));
  d.myStrokes.push({ kind: "replace", layerId: layer.id, before, after });
  d.myRedo.length = 0;
  sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
  renderDrawOverlay();
  setDrawStatus(`${Math.round(t.box.w)} × ${Math.round(t.box.h)}`, "");
}

// ── 캔버스 크기를 마우스로 직접 조절(모서리 손잡이 드래그) ──
function beginCanvasResize(event, dir) {
  const d = state.draw;
  if (!d) return;
  if (!d.writable) { setDrawStatus("읽기 전용 — 크기를 바꿀 수 없어요", "bad"); return; }
  event.preventDefault();
  event.stopPropagation();
  d.canvasResize = { dir, x: event.clientX, y: event.clientY, w0: d.width, h0: d.height };
  window.addEventListener("pointermove", onCanvasResizeMove);
  window.addEventListener("pointerup", onCanvasResizeUp, { once: true });
  window.addEventListener("pointercancel", onCanvasResizeUp, { once: true }); // 터치 드래그가 끊긴 경우
}
function onCanvasResizeMove(event) {
  const d = state.draw;
  if (!d || !d.canvasResize) return;
  const cr = d.canvasResize;
  const z = d.zoom || 1;
  const dx = (event.clientX - cr.x) / z;
  const dy = (event.clientY - cr.y) / z;
  if (cr.dir.includes("e")) d.width = Math.max(200, Math.min(4000, Math.round(cr.w0 + dx)));
  if (cr.dir.includes("s")) d.height = Math.max(200, Math.min(4000, Math.round(cr.h0 + dy)));
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  setDrawStatus(`${d.width} × ${d.height}`, "");
}
function onCanvasResizeUp() {
  const d = state.draw;
  window.removeEventListener("pointermove", onCanvasResizeMove);
  window.removeEventListener("pointerup", onCanvasResizeUp);
  window.removeEventListener("pointercancel", onCanvasResizeUp);
  if (!d || !d.canvasResize) return;
  d.canvasResize = null;
  sendSocket({ type: "draw:resize", roomId: d.roomId, width: d.width, height: d.height });
  setDrawStatus(d.writable ? "" : "읽기 전용 — 대표자만 그릴 수 있어요", d.writable ? "" : "muted");
}

// ── 실시간 커서/라이브 펜 오버레이 ──
let drawLastCursorSent = 0;
function sendDrawCursor(drawing, force) {
  const d = state.draw;
  if (!d || !d.loaded || !d.hoverPt) return;
  const now = performance.now();
  if (!force && now - drawLastCursorSent < 45) return;
  drawLastCursorSent = now;
  sendSocket({
    type: "draw:cursor",
    roomId: d.roomId,
    x: Math.round(d.hoverPt[0]),
    y: Math.round(d.hoverPt[1]),
    tool: d.tool,
    color: d.color,
    size: d.size,
    drawing: Boolean(drawing),
    active: true,
  });
}

const DRAW_TOOL_ICON = { pen: "✏️", eraser: "🧽", fill: "🪣", move: "✥" };

function overlayRoundRect(ctx, x, y, w, h, r) {
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRemoteCursorMarker(ctx, cur, z) {
  const x = cur.x * z, y = cur.y * z;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fillStyle = cur.color || "#5865f2";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
  const label = `${DRAW_TOOL_ICON[cur.tool] || "✏️"} ${cur.name || "유저"}`;
  ctx.font = "12px sans-serif";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(label).width + 12;
  const lx = x + 9, ly = y + 6;
  ctx.fillStyle = "rgba(20,22,28,0.86)";
  overlayRoundRect(ctx, lx, ly, w, 18, 5);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(label, lx + 6, ly + 10);
  ctx.restore();
}

// 오버레이 = 표시 픽셀(캔버스*줌) 해상도. 캔버스 좌표에 z를 곱해 그린다.
function renderDrawOverlay() {
  const d = state.draw;
  const ov = dom.drawOverlay;
  if (!d || !ov) return;
  const ctx = ov.getContext("2d");
  const z = d.zoom || 1;
  ctx.clearRect(0, 0, ov.width, ov.height);

  // 1) 원격 라이브 트레일(그리는 중인 상대 펜)
  for (const cur of d.cursors.values()) {
    if (cur.drawing && cur.trail && cur.trail.length > 1 && cur.tool !== "eraser") {
      ctx.save();
      ctx.strokeStyle = cur.color || "#888";
      ctx.lineWidth = Math.max(1, (cur.size || 2) * z);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(cur.trail[0][0] * z, cur.trail[0][1] * z);
      for (let i = 1; i < cur.trail.length; i++) ctx.lineTo(cur.trail[i][0] * z, cur.trail[i][1] * z);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2) 내 브러시 크기 미리보기(펜/지우개 hover 중)
  if (d.hoverPt && !d.drawing && !d.panning && (d.tool === "pen" || d.tool === "eraser")) {
    const r = Math.max(1, (d.size / 2) * z);
    ctx.save();
    ctx.beginPath();
    ctx.arc(d.hoverPt[0] * z, d.hoverPt[1] * z, r, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = d.tool === "eraser" ? "rgba(240,80,80,0.9)" : "rgba(0,0,0,0.7)";
    ctx.stroke();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.stroke();
    ctx.restore();
  }

  // 3) 변형 박스 + 핸들
  if (d.tool === "move" && d.transform) {
    const b = d.transform.box;
    ctx.save();
    ctx.strokeStyle = "#5865f2";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(b.x * z, b.y * z, b.w * z, b.h * z);
    ctx.setLineDash([]);
    ctx.fillStyle = "#5865f2";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    for (const [, [hx, hy]] of Object.entries(transformHandles(b))) {
      ctx.beginPath();
      ctx.rect(hx * z - 4, hy * z - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4) 원격 커서 마커(도구 모양 + 이름)
  for (const cur of d.cursors.values()) {
    if (cur.active === false) continue;
    drawRemoteCursorMarker(ctx, cur, z);
  }
}

// ── 캔버스 전체/레이어 저장·복사 ──
function drawSanitizeFileName(name) {
  return String(name || "canvas").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "canvas";
}
function compositeToCanvas() {
  const d = state.draw;
  const c = document.createElement("canvas");
  // 내보내기 해상도는 레이어의 실제 backing 픽셀 크기(DPR 반영)에 맞춘다 — 안 그러면 화질이 다시 깎인다.
  const src = d.layers[0]?.canvas;
  c.width = src ? src.width : d.width;
  c.height = src ? src.height : d.height;
  const ctx = c.getContext("2d");
  for (const layer of d.layers) if (layer.visible) ctx.drawImage(layer.canvas, 0, 0);
  return c;
}
function downloadCanvasPng(canvas, filename) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
function saveCanvasPng() {
  const d = state.draw;
  if (!d) return;
  downloadCanvasPng(compositeToCanvas(), `${drawSanitizeFileName(d.name)}.png`);
  setDrawStatus("캔버스를 저장했어요", "");
}
function saveLayerPng() {
  const d = state.draw;
  if (!d) return;
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  downloadCanvasPng(layer.canvas, `${drawSanitizeFileName(d.name)}-${drawSanitizeFileName(layer.name)}.png`);
  setDrawStatus(`'${layer.name}' 레이어를 저장했어요`, "");
}
async function copyCanvasImage() {
  const d = state.draw;
  if (!d) return;
  try {
    const canvas = compositeToCanvas();
    // 일렉트론 앱: 비보안 컨텍스트라 navigator.clipboard가 막히므로 네이티브 브리지 사용
    if (window.voiceDesktop?.copyImage) {
      const r = await window.voiceDesktop.copyImage(canvas.toDataURL("image/png"));
      if (!r?.ok) throw new Error(r?.error || "copy failed");
      setDrawStatus("캔버스 이미지를 복사했어요", "");
      return;
    }
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!blob || !navigator.clipboard || !window.ClipboardItem) throw new Error("unsupported");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    setDrawStatus("캔버스 이미지를 복사했어요", "");
  } catch {
    setDrawStatus("복사 실패 — 브라우저가 지원하지 않을 수 있어요", "bad");
  }
}

function undoMyLastStroke() {
  const d = state.draw;
  if (!d || !d.myStrokes.length) return;
  const entry = d.myStrokes.pop();
  // 이동·크기 변형(레이어 통째 교체) 되돌리기: 변형 전 상태로 복원한다.
  if (entry.kind === "replace") {
    const layer = findDrawLayer(entry.layerId);
    if (layer) {
      layer.strokes = entry.before.map((s) => JSON.parse(JSON.stringify(s)));
      if (d.transform && d.transform.layerId === entry.layerId) d.transform = null;
      renderLayer(layer);
      compositeDraw();
      renderDrawOverlay();
      sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
    }
    d.myRedo.push(entry);
    return;
  }
  const layer = findDrawLayer(entry.layerId);
  if (layer) {
    // 되돌린 획 원본을 보관해 두면 다시실행(Ctrl+Shift+Z)에서 그대로 되살릴 수 있다.
    const removed = layer.strokes.find((s) => s.id === entry.strokeId);
    if (removed) d.myRedo.push({ kind: "stroke", layerId: entry.layerId, stroke: removed });
    layer.strokes = layer.strokes.filter((s) => s.id !== entry.strokeId);
    renderLayer(layer);
    compositeDraw();
  }
  sendSocket({ type: "draw:undo", roomId: d.roomId, strokeId: entry.strokeId });
}

// 다시실행: 마지막으로 되돌린 작업을 되살린다(획은 draw:stroke, 이동변형은 draw:layer-replace 로 재전송).
function redoMyLastStroke() {
  const d = state.draw;
  if (!d || !d.myRedo.length) return;
  const entry = d.myRedo.pop();
  if (entry.kind === "replace") {
    const layer = findDrawLayer(entry.layerId);
    if (layer) {
      layer.strokes = entry.after.map((s) => JSON.parse(JSON.stringify(s)));
      if (d.transform && d.transform.layerId === entry.layerId) d.transform = null;
      renderLayer(layer);
      compositeDraw();
      renderDrawOverlay();
      sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
    }
    d.myStrokes.push(entry);
    return;
  }
  const layer = findDrawLayer(entry.layerId);
  if (!layer) return;
  layer.strokes.push(entry.stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: entry.stroke.id });
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke: entry.stroke });
}

function clearActiveLayer() {
  const d = state.draw;
  if (!d) return;
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (!confirm(`'${layer.name}' 레이어를 지울까요?`)) return;
  layer.strokes = [];
  d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layer.id);
  d.myRedo = d.myRedo.filter((e) => e.layerId !== layer.id);
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:clear", roomId: d.roomId, layerId: layer.id });
}

// ── 이미지 붙여넣기 ──
function handleDrawPaste(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (!document.body.classList.contains("draw-open")) return;
  const items = event.clipboardData?.items || [];
  for (const item of items) {
    if (item.type && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) { event.preventDefault(); insertDrawImageFile(file); return; }
    }
  }
}

function insertDrawImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const d = state.draw;
      if (!d) return;
      // 캔버스 대비 과도하게 크면 축소, 원본이 매우 크면 재인코딩으로 용량도 줄인다.
      const maxDim = 1200;
      let nw = img.naturalWidth;
      let nh = img.naturalHeight;
      const encScale = Math.min(1, maxDim / nw, maxDim / nh);
      const encW = Math.max(1, Math.round(nw * encScale));
      const encH = Math.max(1, Math.round(nh * encScale));
      let src = String(reader.result);
      if (encScale < 1) {
        const tmp = document.createElement("canvas");
        tmp.width = encW; tmp.height = encH;
        tmp.getContext("2d").drawImage(img, 0, 0, encW, encH);
        src = tmp.toDataURL("image/png");
      }
      const fitScale = Math.min(1, (d.width * 0.8) / encW, (d.height * 0.8) / encH);
      const w = Math.max(1, Math.round(encW * fitScale));
      const h = Math.max(1, Math.round(encH * fitScale));
      const x = Math.round((d.width - w) / 2);
      const y = Math.round((d.height - h) / 2);
      addDrawLayer(); // 붙여넣은 이미지는 새 레이어에 들어간다
      const layer = findDrawLayer(d.activeLayerId);
      const stroke = { id: nextDrawStrokeId(), tool: "image", src, x, y, w, h };
      layer.strokes.push(stroke);
      d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
      d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
      renderLayer(layer);
      compositeDraw();
      sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
      setDrawStatus("이미지 추가됨", "");
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}

// ── 레이어 UI ──
function renderDrawLayers() {
  const d = state.draw;
  const list = dom.drawLayerList;
  if (!d || !list) return;
  for (const id of [...d.selectedLayerIds]) if (!d.layers.some((l) => l.id === id)) d.selectedLayerIds.delete(id);
  list.innerHTML = "";
  d.layers.forEach((layer, index) => {
    const li = document.createElement("li");
    const multi = d.selectedLayerIds.size > 1 && d.selectedLayerIds.has(layer.id);
    li.className = "draw-layer-item" + (layer.id === d.activeLayerId ? " active" : "") + (multi ? " multi-selected" : "") + (layer.visible ? "" : " hidden-layer") + (layer.locked ? " locked-layer" : "");
    li.dataset.layerId = layer.id;

    const vis = document.createElement("button");
    vis.className = "draw-layer-vis";
    vis.type = "button";
    vis.textContent = layer.visible ? "👁" : "🚫";
    vis.title = layer.visible ? "숨기기" : "보이기";
    vis.addEventListener("click", (e) => { e.stopPropagation(); toggleLayerVisible(layer.id); });

    const lock = document.createElement("button");
    lock.className = "draw-layer-lock";
    lock.type = "button";
    lock.textContent = layer.locked ? "🔒" : "🔓";
    lock.title = layer.locked ? "잠금 해제" : "잠그기";
    lock.addEventListener("click", (e) => { e.stopPropagation(); toggleLayerLock(layer.id); });

    const name = document.createElement("span");
    name.className = "draw-layer-name";
    name.textContent = layer.name;
    name.title = "더블클릭(또는 ✏️)하여 이름 변경";
    name.addEventListener("dblclick", (e) => { e.stopPropagation(); startLayerRename(li, layer); });

    const rename = document.createElement("button");
    rename.className = "draw-layer-rename";
    rename.type = "button"; rename.textContent = "✏️"; rename.title = "이름 변경";
    rename.addEventListener("click", (e) => { e.stopPropagation(); selectDrawLayer(layer.id); startLayerRename(li, layer); });

    const order = document.createElement("span");
    order.className = "draw-layer-order";
    const up = document.createElement("button");
    up.type = "button"; up.textContent = "▲"; up.title = "위로";
    up.disabled = index === d.layers.length - 1;
    up.addEventListener("click", (e) => { e.stopPropagation(); moveLayer(layer.id, 1); });
    const down = document.createElement("button");
    down.type = "button"; down.textContent = "▼"; down.title = "아래로";
    down.disabled = index === 0;
    down.addEventListener("click", (e) => { e.stopPropagation(); moveLayer(layer.id, -1); });
    order.append(up, down);

    const del = document.createElement("button");
    del.className = "draw-layer-del";
    del.type = "button"; del.textContent = "🗑"; del.title = "레이어 삭제";
    del.addEventListener("click", (e) => { e.stopPropagation(); removeLayer(layer.id); });

    li.append(vis, lock, name, rename, order, del);
    // 선택은 목록을 다시 그리지 않고 active 클래스만 갱신한다(재렌더 시 더블클릭 이름변경이 씹히던 문제 방지).
    li.addEventListener("click", (e) => {
      if (e.shiftKey) { toggleDrawLayerMultiSelect(layer.id); return; }
      selectDrawLayer(layer.id);
    });
    // 터치: 길게 누르면 다중선택(Shift+클릭 대신). PC 우클릭은 그대로 둔다.
    li.addEventListener("contextmenu", (e) => {
      if (!window.matchMedia("(hover: none)").matches) return;
      e.preventDefault();
      toggleDrawLayerMultiSelect(layer.id);
    });
    list.appendChild(li);
  });
  updateLayerBulkBar();
}

// 레이어 선택(경량): DOM을 새로 만들지 않고 활성 표시만 바꾼다.
// active/multi-selected 클래스를 d.activeLayerId · d.selectedLayerIds 에 맞춰 갱신(DOM 재생성 없음).
function syncLayerSelectionDom() {
  const d = state.draw;
  const multi = d.selectedLayerIds.size > 1;
  for (const li of dom.drawLayerList?.querySelectorAll(".draw-layer-item") || []) {
    li.classList.toggle("active", li.dataset.layerId === d.activeLayerId);
    li.classList.toggle("multi-selected", multi && d.selectedLayerIds.has(li.dataset.layerId));
  }
}

function selectDrawLayer(layerId) {
  const d = state.draw;
  if (!d) return;
  d.activeLayerId = layerId;
  d.selectedLayerIds = new Set([layerId]);
  d.transform = null;
  syncLayerSelectionDom();
  renderDrawOverlay();
  updateLayerBulkBar();
}

// Shift+클릭: 레이어를 다중선택 집합에 넣고 뺀다(병합/일괄삭제용). DOM은 다시 안 그리고 클래스만 갱신.
function toggleDrawLayerMultiSelect(layerId) {
  const d = state.draw;
  if (!d) return;
  if (d.selectedLayerIds.size === 0) d.selectedLayerIds.add(d.activeLayerId);
  if (d.selectedLayerIds.has(layerId) && d.selectedLayerIds.size > 1) d.selectedLayerIds.delete(layerId);
  else d.selectedLayerIds.add(layerId);
  d.activeLayerId = layerId;
  d.transform = null;
  syncLayerSelectionDom();
  renderDrawOverlay();
  updateLayerBulkBar();
}

// 하단 병합/일괄삭제 바: 2개 이상 선택했을 때만 보인다.
function updateLayerBulkBar() {
  const d = state.draw;
  if (!dom.drawLayerBulk) return;
  const count = d?.selectedLayerIds?.size || 0;
  dom.drawLayerBulk.hidden = count < 2;
  if (count >= 2 && dom.drawLayerBulkCount) dom.drawLayerBulkCount.textContent = `${count}개 선택됨`;
}

// 선택한 레이어들을 z-순서(아래→위) 그대로 이어붙여 가장 아래 레이어 하나로 합친다.
function mergeSelectedLayers() {
  const d = state.draw;
  if (!d || d.selectedLayerIds.size < 2) return;
  const ids = d.selectedLayerIds;
  const ordered = d.layers.filter((l) => ids.has(l.id)); // 배열 순서 = z-순서(아래→위)
  if (ordered.length < 2) return;
  const target = ordered[0];
  target.strokes = ordered.flatMap((l) => l.strokes);
  d.myStrokes = d.myStrokes.filter((e) => !ids.has(e.layerId) || e.layerId === target.id);
  d.myRedo = d.myRedo.filter((e) => !ids.has(e.layerId) || e.layerId === target.id);
  renderLayer(target);
  sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: target.id, strokes: target.strokes });
  for (const layer of ordered.slice(1)) {
    applyLayerRemoval(layer.id);
    sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId: layer.id });
  }
  d.activeLayerId = target.id;
  d.selectedLayerIds = new Set([target.id]);
  renderDrawLayers();
  compositeDraw();
  setDrawStatus("레이어를 병합했습니다", "");
}

// 선택한 레이어들을 한번에 삭제한다(최소 한 개는 남겨야 함).
function deleteSelectedLayers() {
  const d = state.draw;
  if (!d || d.selectedLayerIds.size < 2) return;
  const ids = [...d.selectedLayerIds];
  if (ids.length >= d.layers.length) { setDrawStatus("최소 한 개의 레이어가 필요합니다", "bad"); return; }
  if (!confirm(`레이어 ${ids.length}개를 삭제할까요?`)) return;
  for (const id of ids) {
    applyLayerRemoval(id);
    sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId: id });
  }
  d.selectedLayerIds = new Set(d.activeLayerId ? [d.activeLayerId] : []);
  renderDrawLayers();
}

function startLayerRename(li, layer) {
  const input = document.createElement("input");
  input.type = "text";
  input.value = layer.name;
  input.className = "draw-layer-name";
  input.style.minWidth = "0";
  const nameEl = li.querySelector(".draw-layer-name");
  li.replaceChild(input, nameEl);
  input.focus();
  input.select();
  const commit = () => {
    const newName = input.value.trim().slice(0, 40) || layer.name;
    layer.name = newName;
    sendSocket({ type: "draw:layer-update", roomId: state.draw.roomId, layerId: layer.id, name: newName });
    renderDrawLayers();
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); renderDrawLayers(); }
  });
}

function addDrawLayer() {
  const d = state.draw;
  if (!d) return;
  const id = `L${Date.now().toString(36)}`;
  const layer = { id, name: `레이어 ${d.layers.length + 1}`, visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
  layer.ctx = layer.canvas.getContext("2d");
  d.layers.push(layer);
  d.activeLayerId = id;
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-add", roomId: d.roomId, layer: { id, name: layer.name } });
}

function removeLayer(layerId) {
  const d = state.draw;
  if (!d) return;
  if (d.layers.length <= 1) { setDrawStatus("최소 한 개의 레이어가 필요합니다", "bad"); return; }
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  if (!confirm(`'${layer.name}' 레이어를 삭제할까요?`)) return;
  applyLayerRemoval(layerId);
  sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId });
}

function applyLayerRemoval(layerId) {
  const d = state.draw;
  d.layers = d.layers.filter((l) => l.id !== layerId);
  d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layerId);
  if (d.activeLayerId === layerId) d.activeLayerId = d.layers[d.layers.length - 1]?.id || "";
  renderDrawLayers();
  compositeDraw();
}

function toggleLayerVisible(layerId) {
  const d = state.draw;
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  layer.visible = !layer.visible;
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-update", roomId: d.roomId, layerId, visible: layer.visible });
}

function toggleLayerLock(layerId) {
  const d = state.draw;
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  layer.locked = !layer.locked;
  if (layer.locked && d.transform && d.transform.layerId === layerId) d.transform = null;
  renderDrawLayers();
  renderDrawOverlay();
  sendSocket({ type: "draw:layer-update", roomId: d.roomId, layerId, locked: layer.locked });
}

// dir=+1 위로(배열 뒤로, 위에 표시), -1 아래로.
function moveLayer(layerId, dir) {
  const d = state.draw;
  const i = d.layers.findIndex((l) => l.id === layerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= d.layers.length) return;
  const [layer] = d.layers.splice(i, 1);
  d.layers.splice(j, 0, layer);
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-reorder", roomId: d.roomId, order: d.layers.map((l) => l.id) });
}

// ── 캔버스 크기 조절 ──
function closeDrawMore() {
  if (!dom.drawMoreMenu) return;
  dom.drawMoreMenu.hidden = true;
  dom.drawMoreBtn?.parentElement?.classList.remove("open");
  dom.drawMoreBtn?.setAttribute("aria-expanded", "false");
}
function toggleDrawMore() {
  if (!dom.drawMoreMenu) return;
  const willOpen = dom.drawMoreMenu.hidden;
  dom.drawMoreMenu.hidden = !willOpen;
  dom.drawMoreBtn?.parentElement?.classList.toggle("open", willOpen);
  dom.drawMoreBtn?.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen && dom.drawResizePop) dom.drawResizePop.hidden = true;
}

function toggleResizePop() {
  const d = state.draw;
  const pop = dom.drawResizePop;
  if (!d || !pop) return;
  if (pop.hidden) {
    if (dom.drawResizeW) dom.drawResizeW.value = d.width;
    if (dom.drawResizeH) dom.drawResizeH.value = d.height;
    pop.hidden = false;
    dom.drawResizeW?.focus();
  } else {
    pop.hidden = true;
  }
}

function applyResize() {
  const d = state.draw;
  if (!d) return;
  const w = Math.max(200, Math.min(4000, Math.round(Number(dom.drawResizeW?.value) || d.width)));
  const h = Math.max(200, Math.min(4000, Math.round(Number(dom.drawResizeH?.value) || d.height)));
  d.width = w; d.height = h;
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  sendSocket({ type: "draw:resize", roomId: d.roomId, width: w, height: h });
}

// ── 서버 이벤트 처리 ──
function handleDrawSocketMessage(message) {
  const d = state.draw;
  if (!d || message.roomId !== d.roomId) return;
  switch (message.type) {
    case "draw:state": {
      buildDrawFromDoc(message.doc || {});
      d.cursors.clear();
      if (Array.isArray(message.cursors)) {
        for (const c of message.cursors) if (c.clientId !== state.clientId) d.cursors.set(c.clientId, { ...c, trail: [] });
      }
      d.loaded = true;
      renderDrawOverlay();
      setDrawStatus(d.writable ? "" : "읽기 전용 — 대표자만 그릴 수 있어요", d.writable ? "" : "muted");
      break;
    }
    case "draw:stroke": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      layer.strokes.push(message.stroke);
      paintStroke(layer.ctx, message.stroke);
      compositeDraw();
      break;
    }
    case "draw:remove": {
      for (const layer of d.layers) {
        const before = layer.strokes.length;
        layer.strokes = layer.strokes.filter((s) => s.id !== message.strokeId);
        if (layer.strokes.length !== before) { renderLayer(layer); compositeDraw(); break; }
      }
      d.myStrokes = d.myStrokes.filter((e) => e.strokeId !== message.strokeId);
      break;
    }
    case "draw:clear": {
      if (message.layerId === "*") {
        for (const layer of d.layers) { layer.strokes = []; renderLayer(layer); }
      } else {
        const layer = findDrawLayer(message.layerId);
        if (layer) { layer.strokes = []; renderLayer(layer); }
      }
      compositeDraw();
      break;
    }
    case "draw:resize": {
      d.width = message.width || d.width;
      d.height = message.height || d.height;
      applyCanvasSize();
      for (const layer of d.layers) renderLayer(layer);
      compositeDraw();
      break;
    }
    case "draw:layer-add": {
      if (findDrawLayer(message.layer.id)) return;
      const raw = message.layer;
      const layer = { id: raw.id, name: raw.name || "레이어", visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
      layer.ctx = layer.canvas.getContext("2d");
      d.layers.push(layer);
      renderDrawLayers();
      compositeDraw();
      break;
    }
    case "draw:layer-remove": {
      applyLayerRemoval(message.layerId);
      break;
    }
    case "draw:layer-update": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      if (typeof message.visible === "boolean") layer.visible = message.visible;
      if (typeof message.locked === "boolean") layer.locked = message.locked;
      if (typeof message.name === "string") layer.name = message.name;
      renderDrawLayers();
      compositeDraw();
      break;
    }
    case "draw:layer-replace": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      layer.strokes = Array.isArray(message.strokes) ? message.strokes.slice() : [];
      d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layer.id);
      if (d.transform && d.transform.layerId === layer.id) d.transform = null; // 남의 변형이 확정되면 내 세션 폐기
      renderLayer(layer);
      compositeDraw();
      break;
    }
    case "draw:cursor": {
      if (message.clientId === state.clientId) break;
      let cur = d.cursors.get(message.clientId);
      if (!cur) { cur = { clientId: message.clientId, trail: [] }; d.cursors.set(message.clientId, cur); }
      const wasDrawing = cur.drawing;
      cur.name = message.name;
      cur.x = message.x;
      cur.y = message.y;
      cur.tool = message.tool;
      cur.color = message.color;
      cur.size = message.size;
      cur.active = message.active !== false;
      cur.drawing = Boolean(message.drawing);
      if (cur.drawing && cur.tool !== "eraser") {
        if (!wasDrawing) cur.trail = [];
        cur.trail.push([message.x, message.y]);
        if (cur.trail.length > 600) cur.trail.shift();
      } else {
        cur.trail = [];
      }
      renderDrawOverlay();
      break;
    }
    case "draw:cursor-leave": {
      if (d.cursors.delete(message.clientId)) renderDrawOverlay();
      break;
    }
    case "draw:layer-reorder": {
      const order = message.order || [];
      const map = new Map(d.layers.map((l) => [l.id, l]));
      const reordered = [];
      for (const id of order) if (map.has(id)) { reordered.push(map.get(id)); map.delete(id); }
      for (const l of map.values()) reordered.push(l);
      if (reordered.length === d.layers.length) d.layers = reordered;
      renderDrawLayers();
      compositeDraw();
      break;
    }
    default:
      break;
  }
}

function setDrawTool(tool) {
  const d = state.draw;
  const t = ["pen", "eraser", "fill", "move"].includes(tool) ? tool : "pen";
  if (d) {
    d.tool = t;
    if (t !== "move") d.transform = null; // 이동 도구를 벗어나면 변형 세션 종료
  }
  dom.drawToolPen?.classList.toggle("active", t === "pen");
  dom.drawToolEraser?.classList.toggle("active", t === "eraser");
  dom.drawToolFill?.classList.toggle("active", t === "fill");
  dom.drawToolMove?.classList.toggle("active", t === "move");
  updateDrawCanvasCursor();
  renderDrawOverlay();
}

function updateDrawCanvasCursor() {
  const c = dom.drawCanvas;
  if (!c) return;
  c.classList.remove("tool-pen", "tool-eraser", "tool-fill", "tool-move");
  c.classList.add("tool-" + (state.draw?.tool || "pen"));
}

function bindDrawEvents() {
  const canvas = dom.drawCanvas;
  if (canvas) {
    canvas.addEventListener("pointerdown", onDrawPointerDown);
    canvas.addEventListener("pointermove", onDrawPointerMove);
    canvas.addEventListener("pointerup", onDrawPointerUp);
    canvas.addEventListener("pointercancel", onDrawPointerUp);
    canvas.addEventListener("pointerleave", (e) => {
      const d = state.draw;
      if (!d) return;
      if (d.drawing) onDrawPointerUp(e);
      if (d.hoverPt) { d.hoverPt = null; sendSocket({ type: "draw:cursor-leave", roomId: d.roomId }); renderDrawOverlay(); }
    });
  }
  dom.drawToolPen?.addEventListener("click", () => setDrawTool("pen"));
  dom.drawToolEraser?.addEventListener("click", () => setDrawTool("eraser"));
  dom.drawToolFill?.addEventListener("click", () => setDrawTool("fill"));
  dom.drawToolMove?.addEventListener("click", () => setDrawTool("move"));
  dom.drawColor?.addEventListener("input", (e) => { if (state.draw) state.draw.color = e.target.value; });
  dom.drawSize?.addEventListener("input", (e) => {
    const v = Number(e.target.value) || 1;
    if (state.draw) state.draw.size = v;
    if (dom.drawSizeVal) dom.drawSizeVal.textContent = String(v);
    renderDrawOverlay();
  });
  dom.drawZoomIn?.addEventListener("click", () => zoomStep(1));
  dom.drawZoomOut?.addEventListener("click", () => zoomStep(-1));
  dom.drawZoomReset?.addEventListener("click", () => setDrawZoom(1));
  dom.drawUndo?.addEventListener("click", undoMyLastStroke);
  dom.drawRedo?.addEventListener("click", redoMyLastStroke);
  dom.drawClear?.addEventListener("click", clearActiveLayer);
  dom.drawResize?.addEventListener("click", () => { closeDrawMore(); toggleResizePop(); });
  dom.drawResizeApply?.addEventListener("click", applyResize);
  dom.drawSaveCanvas?.addEventListener("click", () => { closeDrawMore(); saveCanvasPng(); });
  dom.drawSaveLayer?.addEventListener("click", () => { closeDrawMore(); saveLayerPng(); });
  dom.drawCopyCanvas?.addEventListener("click", () => { closeDrawMore(); copyCanvasImage(); });
  // 이미지 넣기: 붙여넣기(Ctrl+V)를 못 하는 폰·태블릿용 파일 선택
  document.querySelector("#drawInsertImage")?.addEventListener("click", () => {
    closeDrawMore();
    const d = state.draw;
    if (!d || !d.loaded) return;
    if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file && state.draw) insertDrawImageFile(file);
    });
    input.click();
  });
  dom.drawMoreBtn?.addEventListener("click", (e) => { e.stopPropagation(); toggleDrawMore(); });
  document.addEventListener("click", (e) => {
    if (dom.drawMoreMenu && !dom.drawMoreMenu.hidden && !e.target.closest(".draw-more-wrap")) closeDrawMore();
  });
  dom.drawLayerAdd?.addEventListener("click", addDrawLayer);
  dom.drawLayerMergeBtn?.addEventListener("click", mergeSelectedLayers);
  dom.drawLayerBulkDelBtn?.addEventListener("click", deleteSelectedLayers);
  // 캔버스 크기를 마우스로 직접 조절하는 손잡이
  document.querySelectorAll(".draw-rz-handle").forEach((h) => {
    h.addEventListener("pointerdown", (e) => beginCanvasResize(e, h.dataset.drawRz || "se"));
  });
  // Ctrl+휠로 마우스 지점 기준 확대/축소
  dom.drawCanvasScroll?.addEventListener("wheel", (e) => {
    if (!state.draw || !document.body.classList.contains("draw-open")) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomStep(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY);
  }, { passive: false });
  document.addEventListener("paste", handleDrawPaste);
  document.addEventListener("keydown", onDrawKeyDown);
  document.addEventListener("keyup", onDrawKeyUp);
  bindDrawLayersResize();
}

// ── 레이어 패널 폭 조절(드래그) — 사이드바와 같은 bindLayoutResizeHandle 재사용 ──
function applyDrawLayersWidth() {
  const body = document.querySelector(".draw-body");
  if (!body) return;
  const w = clampLayoutWidth("drawLayers", localStorage.getItem(layoutSizingConfig().drawLayers.key));
  body.style.setProperty("--draw-layers-w", `${w}px`);
}

function bindDrawLayersResize() {
  applyDrawLayersWidth();
  // 핸들은 레이어 패널 왼쪽 경계에 있으므로 왼쪽으로 끌면 넓어진다(growsLeft).
  bindLayoutResizeHandle(dom.drawLayersResizeHandle, "drawLayers", {
    target: document.querySelector(".draw-body"),
    growsLeft: true,
    onReset: applyDrawLayersWidth,
  });
}

function drawTypingTarget(e) {
  const t = e.target;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
}

function onDrawKeyDown(e) {
  if (!state.draw || !document.body.classList.contains("draw-open")) return;
  // 포토샵식 실행취소/다시실행: Ctrl+Z(취소), Ctrl+Shift+Z · Ctrl+Y(다시실행)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redoMyLastStroke(); else undoMyLastStroke();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redoMyLastStroke(); return; }
  if (drawTypingTarget(e)) return;
  // 스페이스: 화면 이동(팬) 준비
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!state.draw.spaceDown) {
      state.draw.spaceDown = true;
      dom.drawCanvasStage?.classList.add("space");
      dom.drawCanvasScroll?.classList.add("space");
    }
    return;
  }
  // 도구 단축키
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "b") setDrawTool("pen");
  else if (k === "e") setDrawTool("eraser");
  else if (k === "g") setDrawTool("fill");
  else if (k === "v") setDrawTool("move");
  else if (k === "[") { e.preventDefault(); adjustDrawSize(-1); }   // 포토샵식: 브러시 작게
  else if (k === "]") { e.preventDefault(); adjustDrawSize(1); }    // 포토샵식: 브러시 크게
  else if (k === "=" || k === "+") { e.preventDefault(); zoomStep(1); }
  else if (k === "-" || k === "_") { e.preventDefault(); zoomStep(-1); }
  else if (k === "0") { e.preventDefault(); setDrawZoom(1); }
}

// 브러시 굵기를 단축키([ ])로 조절 — 슬라이더·라벨·미리보기를 함께 갱신한다.
function adjustDrawSize(delta) {
  const d = state.draw;
  if (!d || !dom.drawSize) return;
  const min = Number(dom.drawSize.min) || 1;
  const max = Number(dom.drawSize.max) || 60;
  const v = Math.max(min, Math.min(max, (Number(d.size) || 1) + delta));
  if (v === d.size) return;
  d.size = v;
  dom.drawSize.value = String(v);
  if (dom.drawSizeVal) dom.drawSizeVal.textContent = String(v);
  renderDrawOverlay();
}

function onDrawKeyUp(e) {
  if (!state.draw) return;
  if (e.code === "Space" || e.key === " ") {
    state.draw.spaceDown = false;
    dom.drawCanvasStage?.classList.remove("space");
    dom.drawCanvasScroll?.classList.remove("space");
  }
}
