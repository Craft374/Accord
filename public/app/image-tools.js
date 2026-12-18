// ===== 이미지 도구 (정사각형 크롭 · 크게 보기) =====
const cropState = { img: null, scale: 1, fitScale: 1, offX: 0, offY: 0, dragging: false, pointerId: -1, lastX: 0, lastY: 0, onDone: null, w: 256, h: 256, wide: false };
const CROP_SIZE = 256;
const BANNER_CROP = { w: 960, h: 320 }; // 프로필 배경(3:1)

function bindCropEvents() {
  const c = dom.cropCanvas;
  if (!c) return;
  c.addEventListener("pointerdown", (e) => {
    // 두 번째 손가락은 무시한다(섞이면 이미지가 튄다). 같은 포인터(마우스)는 그대로 다시 잡는다.
    if (cropState.dragging && e.pointerId !== cropState.pointerId) return;
    cropState.pointerId = e.pointerId;
    cropState.dragging = true;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    c.setPointerCapture?.(e.pointerId);
  });
  c.addEventListener("pointermove", (e) => {
    if (!cropState.dragging || e.pointerId !== cropState.pointerId) return;
    const rect = c.getBoundingClientRect();
    const sx = cropState.w / rect.width;
    const sy = cropState.h / rect.height;
    cropState.offX += (e.clientX - cropState.lastX) * sx;
    cropState.offY += (e.clientY - cropState.lastY) * sy;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    clampCrop();
    renderCrop();
  });
  const stop = (e) => { if (e.pointerId === cropState.pointerId) cropState.dragging = false; };
  c.addEventListener("pointerup", stop);
  c.addEventListener("pointercancel", stop);
  c.addEventListener("lostpointercapture", stop);
  dom.cropZoom?.addEventListener("input", () => {
    const zoom = Number(dom.cropZoom.value || 100) / 100;
    if (dom.cropZoomValue) dom.cropZoomValue.textContent = `${zoom.toFixed(1)}x`;
    const prev = cropState.scale;
    cropState.scale = cropState.fitScale * zoom;
    // 중심 기준으로 확대되도록 오프셋 보정
    const k = cropState.scale / prev;
    cropState.offX = cropState.w / 2 - (cropState.w / 2 - cropState.offX) * k;
    cropState.offY = cropState.h / 2 - (cropState.h / 2 - cropState.offY) * k;
    clampCrop();
    renderCrop();
  });
  dom.cropCancel?.addEventListener("click", () => { dom.cropModal.hidden = true; cropState.onDone = null; });
  dom.cropModal?.addEventListener("click", (e) => { if (e.target === dom.cropModal) { dom.cropModal.hidden = true; cropState.onDone = null; } });
  dom.cropApply?.addEventListener("click", () => {
    const url = dom.cropCanvas.toDataURL("image/jpeg", 0.85);
    const done = cropState.onDone;
    dom.cropModal.hidden = true;
    cropState.onDone = null;
    if (done) done(url);
  });
}

// opts: { w, h, title, hint } — 기본은 정사각 아바타, 배경은 BANNER_CROP 사용.
function openCropModal(file, onDone, opts = {}) {
  if (!file || !dom.cropModal) return;
  const w = Math.max(1, Number(opts.w) || CROP_SIZE);
  const h = Math.max(1, Number(opts.h) || CROP_SIZE);
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      cropState.img = img;
      cropState.w = w;
      cropState.h = h;
      cropState.wide = w !== h;
      // 영역을 꽉 채우는(cover) 배율을 기본값으로 잡는다.
      cropState.fitScale = Math.max(w / img.width, h / img.height);
      cropState.scale = cropState.fitScale;
      cropState.offX = (w - img.width * cropState.scale) / 2;
      cropState.offY = (h - img.height * cropState.scale) / 2;
      cropState.onDone = onDone;
      if (dom.cropCanvas) {
        dom.cropCanvas.width = w;
        dom.cropCanvas.height = h;
        dom.cropCanvas.classList.toggle("wide", cropState.wide);
      }
      if (dom.cropTitle) dom.cropTitle.textContent = opts.title || "이미지 자르기";
      if (dom.cropHint) dom.cropHint.textContent = opts.hint || "드래그로 위치, 슬라이더로 확대해서 정사각형 영역을 맞추세요.";
      if (dom.cropZoom) dom.cropZoom.value = "100";
      if (dom.cropZoomValue) dom.cropZoomValue.textContent = "1.0x";
      dom.cropModal.hidden = false;
      renderCrop();
    };
    img.onerror = () => setMessage("이미지를 불러오지 못했습니다.");
    img.src = String(reader.result || "");
  };
  reader.onerror = () => setMessage("이미지를 읽지 못했습니다.");
  reader.readAsDataURL(file);
}

function clampCrop() {
  if (!cropState.img) return;
  const w = cropState.img.width * cropState.scale;
  const h = cropState.img.height * cropState.scale;
  cropState.offX = Math.min(0, Math.max(cropState.w - w, cropState.offX));
  cropState.offY = Math.min(0, Math.max(cropState.h - h, cropState.offY));
}

function renderCrop() {
  const ctx = dom.cropCanvas?.getContext("2d");
  if (!ctx || !cropState.img) return;
  ctx.clearRect(0, 0, cropState.w, cropState.h);
  ctx.drawImage(
    cropState.img,
    cropState.offX,
    cropState.offY,
    cropState.img.width * cropState.scale,
    cropState.img.height * cropState.scale,
  );
}

let imageViewerEl = null;
function onImageViewerKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeImageViewer(); } }
function closeImageViewer() {
  if (imageViewerEl) {
    if (imageViewerEl._cleanup) imageViewerEl._cleanup();
    imageViewerEl.remove();
    imageViewerEl = null;
  }
  document.removeEventListener("keydown", onImageViewerKey, true);
}

// opts: { src, title, crop(bool), aspect(number|null), maxOut(px), applyLabel,
//         outputType, quality, onApply(blob) }
function openImageViewer(opts) {
  closeImageViewer();
  const o = opts || {};
  const backdrop = document.createElement("div");
  backdrop.className = "img-viewer-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeImageViewer(); });

  const panel = document.createElement("div");
  panel.className = "img-viewer" + (o.crop ? " cropping" : "");
  backdrop.append(panel);

  const head = document.createElement("div");
  head.className = "img-viewer-head";
  const titleEl = document.createElement("span");
  titleEl.className = "img-viewer-title";
  titleEl.textContent = o.title || (o.crop ? "이미지 자르기" : "이미지 보기");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "img-viewer-close";
  closeBtn.textContent = "✕";
  closeBtn.title = "닫기";
  closeBtn.addEventListener("click", closeImageViewer);
  head.append(titleEl, closeBtn);
  panel.append(head);

  const stage = document.createElement("div");
  stage.className = "img-viewer-stage";
  const img = document.createElement("img");
  img.className = "img-viewer-img";
  img.alt = o.title || "이미지";
  img.draggable = false;
  stage.append(img);
  // 터치: 확대할 방법이 없어 이미지를 탭하면 원본 크기(1:1)로 보고 한 손가락으로 끌어 본다.
  if (!o.crop && matchMedia("(hover: none) and (pointer: coarse)").matches) {
    img.addEventListener("click", () => stage.classList.toggle("zoomed"));
  } else if (!o.crop) {
    // PC: 휠로 커서 자리를 키우고(1~8배) 키운 동안엔 끌어서 옮긴다. 두 번 누르면 맞춤 ↔ 2.5배.
    let s = 1, tx = 0, ty = 0;
    const paint = () => {
      if (s <= 1) { s = 1; tx = 0; ty = 0; }
      img.style.transform = s > 1 ? `translate(${tx}px, ${ty}px) scale(${s})` : "";
      stage.classList.toggle("img-zoomed", s > 1);
    };
    // 화면 좌표 → 스테이지 안 좌표. body 의 UI 배율(zoom) 때문에 비율을 곱한다.
    const ratio = () => stage.offsetWidth / (stage.getBoundingClientRect().width || 1);
    const zoomAt = (ns, e) => {
      const r = stage.getBoundingClientRect(), k = ratio();
      const px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
      ns = Math.min(8, Math.max(1, ns));
      tx = px - (px - tx) * ns / s;
      ty = py - (py - ty) * ns / s;
      s = ns;
      paint();
    };
    stage.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(s * Math.exp(-e.deltaY * 0.0015), e); }, { passive: false });
    img.addEventListener("dblclick", (e) => zoomAt(s > 1 ? 1 : 2.5, e));
    stage.addEventListener("pointerdown", (e) => {
      if (s <= 1 || e.button !== 0) return;
      const k = ratio(), sx = e.clientX, sy = e.clientY, x0 = tx, y0 = ty;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("img-panning");
      const move = (ev) => { tx = x0 + (ev.clientX - sx) * k; ty = y0 + (ev.clientY - sy) * k; paint(); };
      const up = () => {
        stage.removeEventListener("pointermove", move);
        stage.removeEventListener("pointerup", up);
        stage.removeEventListener("pointercancel", up);
        stage.classList.remove("img-panning");
      };
      stage.addEventListener("pointermove", move);
      stage.addEventListener("pointerup", up);
      stage.addEventListener("pointercancel", up);
    });
  }
  let cropBox = null;
  if (o.crop) {
    cropBox = document.createElement("div");
    cropBox.className = "img-crop-box";
    for (const pos of ["nw", "ne", "sw", "se"]) {
      const h = document.createElement("span");
      h.className = "img-crop-handle " + pos;
      h.dataset.handle = pos;
      cropBox.append(h);
    }
    stage.append(cropBox);
  }
  panel.append(stage);

  const foot = document.createElement("div");
  foot.className = "img-viewer-foot";
  if (o.crop) {
    const hint = document.createElement("span");
    hint.className = "img-viewer-hint";
    hint.textContent = o.aspect ? "영역을 끌어 조절하세요 (정사각형)." : "모서리를 끌어 자를 영역을 조절하세요.";
    const spacer = document.createElement("span");
    spacer.style.flex = "1";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "ghost small";
    cancel.textContent = "취소";
    cancel.addEventListener("click", closeImageViewer);
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "primary small";
    apply.textContent = o.applyLabel || "적용";
    apply.addEventListener("click", () => doCropApply());
    foot.append(hint, spacer, cancel, apply);
  } else {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost small";
    open.textContent = "새 탭에서 열기";
    open.addEventListener("click", () => window.open(o.src, "_blank", "noopener"));
    foot.append(open);
  }
  panel.append(foot);

  document.body.append(backdrop);
  imageViewerEl = backdrop;
  document.addEventListener("keydown", onImageViewerKey, true);

  // 크롭 상태: crop 은 stage 좌표(표시 픽셀) 기준. layout 은 contain 렌더된 이미지 박스.
  const crop = { x: 0, y: 0, w: 0, h: 0 };
  let layout = { left: 0, top: 0, w: 0, h: 0, scale: 1 };

  function computeLayout() {
    const sw = stage.clientWidth || 1, sh = stage.clientHeight || 1;
    const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
    const scale = Math.min(sw / nw, sh / nh);
    const w = nw * scale, h = nh * scale;
    return { left: (sw - w) / 2, top: (sh - h) / 2, w, h, scale };
  }
  function clampCrop() {
    crop.w = Math.max(24, Math.min(crop.w, layout.w));
    crop.h = Math.max(24, Math.min(crop.h, layout.h));
    crop.x = Math.max(layout.left, Math.min(crop.x, layout.left + layout.w - crop.w));
    crop.y = Math.max(layout.top, Math.min(crop.y, layout.top + layout.h - crop.h));
  }
  function drawCrop() {
    clampCrop();
    cropBox.style.left = crop.x + "px";
    cropBox.style.top = crop.y + "px";
    cropBox.style.width = crop.w + "px";
    cropBox.style.height = crop.h + "px";
  }
  function initCrop() {
    let cw, ch;
    if (o.aspect) {
      if (layout.w / layout.h > o.aspect) { ch = layout.h * 0.9; cw = ch * o.aspect; }
      else { cw = layout.w * 0.9; ch = cw / o.aspect; }
    } else {
      // 터치: 이미지가 스테이지 가장자리에 닿으면 손잡이 절반이 잘려, 처음 영역을 살짝 안쪽으로 둔다.
      const inset = matchMedia("(hover: none) and (pointer: coarse)").matches ? 24 : 0;
      cw = Math.max(24, layout.w - inset * 2); ch = Math.max(24, layout.h - inset * 2);
    }
    crop.w = cw; crop.h = ch;
    crop.x = layout.left + (layout.w - cw) / 2;
    crop.y = layout.top + (layout.h - ch) / 2;
    drawCrop();
  }
  function resizeCrop(handle, start, dx, dy) {
    let x = start.x, y = start.y, w = start.w, h = start.h;
    const right = start.x + start.w, bottom = start.y + start.h;
    if (handle.includes("e")) w = start.w + dx;
    if (handle.includes("s")) h = start.h + dy;
    if (handle.includes("w")) { x = start.x + dx; w = start.w - dx; }
    if (handle.includes("n")) { y = start.y + dy; h = start.h - dy; }
    if (o.aspect) {
      h = w / o.aspect;
      if (handle.includes("n")) y = bottom - h;
    }
    if (w >= 24 && h >= 24) { crop.x = x; crop.y = y; crop.w = w; crop.h = h; drawCrop(); }
  }
  function doCropApply() {
    const sc = layout.scale || 1;
    const sx = (crop.x - layout.left) / sc;
    const sy = (crop.y - layout.top) / sc;
    const sw = crop.w / sc, sh = crop.h / sc;
    let outW = sw, outH = sh;
    const maxOut = o.maxOut || 0;
    if (maxOut && Math.max(outW, outH) > maxOut) {
      const r = maxOut / Math.max(outW, outH);
      outW *= r; outH *= r;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(outW));
    canvas.height = Math.max(1, Math.round(outH));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const type = o.outputType || "image/png";
    canvas.toBlob((blob) => {
      if (blob && o.onApply) o.onApply(blob);
      closeImageViewer();
    }, type, o.quality || 0.92);
  }

  if (o.crop) {
    // 한 번에 한 포인터만 끈다(두 번째 손가락 무시). 제스처가 취소돼도(pointercancel) 리스너를 정리한다.
    let dragId = null;
    cropBox.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (dragId !== null) return;
      dragId = e.pointerId;
      const handle = e.target?.dataset?.handle || "";
      const startX = e.clientX, startY = e.clientY;
      const start = { ...crop };
      const move = (ev) => {
        if (ev.pointerId !== dragId) return;
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (handle) resizeCrop(handle, start, dx, dy);
        else { crop.x = start.x + dx; crop.y = start.y + dy; drawCrop(); }
      };
      const up = (ev) => {
        if (ev.pointerId !== dragId) return;
        dragId = null;
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        document.removeEventListener("pointercancel", up);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      document.addEventListener("pointercancel", up);
    });
  }

  img.onload = () => {
    layout = computeLayout();
    if (o.crop) initCrop();
  };
  img.src = o.src;

  // 창 크기 변화 시 레이아웃/크롭 재계산.
  const ro = new ResizeObserver(() => {
    const prev = layout;
    layout = computeLayout();
    if (o.crop && prev.w) {
      const r = layout.w / prev.w;
      crop.x = layout.left + (crop.x - prev.left) * r;
      crop.y = layout.top + (crop.y - prev.top) * r;
      crop.w *= r; crop.h *= r;
      drawCrop();
    }
  });
  ro.observe(stage);
  backdrop._cleanup = () => ro.disconnect();
}
