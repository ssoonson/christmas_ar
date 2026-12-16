/**
 * =========================================================
 * 학생 태블릿 전용 4단계 참여 UX & AR 카메라 모듈
 * 1단계(찍기): 후면 카메라 + 원뿔 가이드라인 / 앨범 / 샘플 체험
 * 2단계(다듬기): 자동 Flood Fill 누끼 + 민감도 + 배경 콕 찍기 + 지우개/복원
 * 3단계(심기): 실제 눈밭 배경 위에서 손가락으로 직접 드래그 배치 + 이름 입력
 * 4단계(우리 반 마을 & AR): 친구들 트리 감상 + 내 트리 옮기기 + 후면 카메라 AR 오버레이
 * =========================================================
 */

import {
  APP_CONFIG,
  clampToSnowfield,
  getPerspectiveScale,
  getMyTreeIds,
  rememberMyTreeId,
} from './config.js';
import { VillageApiClient } from './api.js';
import { ChristmasVillageCanvas } from './canvasEngine.js';
import {
  autoFloodFillMask,
  eyedropperEraseMask,
  applyBrushToMask,
  renderMaskedImage,
  trimAndCompressTree,
  generateSample3DConeTree,
} from './cutout.js';

export class StudentView {
  constructor(root, settings) {
    this.root = root;
    this.settings = settings;
    this.api = new VillageApiClient(settings);

    this.step = 'capture'; // 'capture' | 'cutout' | 'place' | 'live'
    this.cameraStream = null;
    this.arStream = null;

    // 2단계 누끼 작업 상태
    this.rawImgData = null;
    this.mask = null;
    this.tolerance = 34;
    this.tool = 'auto'; // 'auto' | 'eyedropper' | 'erase' | 'restore'
    this.brushSize = 20;
    this.sampleVariant = 0;

    // 3단계 눈밭 배치 상태
    this.preparedTreeDataUrl = null;
    this.placePos = { x: 0.5, y: 0.72 };
    this.bgUrl = APP_CONFIG.DEFAULT_BG_URL;
    this.bgVersion = 0;
    this.isSubmitting = false;

    // 4단계 라이브 마을 상태
    this.knownMap = {};
    this.pollTimer = null;
    this.engine = null;
    this.arActive = false;
    this.moveMyTreeMode = false;

    this._prefetchBg();
    this._renderStep();
  }

  async _prefetchBg() {
    try {
      const res = await this.api.sync({}, 0);
      if (res && res.ok && res.bgChanged) {
        this.bgVersion = res.bgVersion;
        this.bgUrl = (res.bgPreset === 'custom' && res.bgData) ? res.bgData : APP_CONFIG.DEFAULT_BG_URL;
      }
    } catch {}
  }

  _stopStream(streamKey) {
    if (this[streamKey]) {
      this[streamKey].getTracks().forEach((t) => t.stop());
      this[streamKey] = null;
    }
  }

  _renderStep() {
    this._stopStream('cameraStream');
    if (this._placeResizeObs) {
      this._placeResizeObs.disconnect();
      this._placeResizeObs = null;
    }
    if (this.step !== 'live') {
      this._stopStream('arStream');
      this.arActive = false;
      clearTimeout(this.pollTimer);
      this.engine?.destroy();
      this.engine = null;
    }

    if (this.step === 'capture') this._renderCaptureStep();
    else if (this.step === 'cutout') this._renderCutoutStep();
    else if (this.step === 'place') this._renderPlaceStep();
    else if (this.step === 'live') this._renderLiveStep();
  }

  /* =========================================================
     1단계: 3D 원뿔 트리 촬영 (후면 카메라 + 원뿔 가이드)
     ========================================================= */
  _renderCaptureStep() {
    this.root.innerHTML = `
      <div class="w-full h-full flex flex-col bg-slate-950 relative overflow-hidden">
        <!-- 상단 팁 & 마을 구경 -->
        <div class="shrink-0 px-3 py-2.5 bg-slate-900/90 border-b border-white/10 flex items-center justify-between gap-2 z-10">
          <div class="text-xs sm:text-sm font-bold text-amber-200 truncate">
            💡 흰 종이 앞에서 원뿔 트리를 삼각형 안에 맞춰요!
          </div>
          <button id="st-go-live" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold shrink-0">
            마을 구경 👀
          </button>
        </div>

        <!-- 카메라 뷰파인더 -->
        <div class="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
          <video id="st-camera" autoplay playsinline muted class="w-full h-full object-cover"></video>

          <!-- 카메라 권한 없을 때 안내 -->
          <div id="st-cam-fallback" class="hidden absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900/95 gap-3">
            <div class="text-5xl">📷</div>
            <p class="text-base font-bold text-white">카메라를 열 수 없어요</p>
            <p class="text-xs text-slate-300">아래 <b>앨범</b>에서 사진을 고르거나 <b>샘플 체험</b>을 눌러보세요!</p>
          </div>

          <!-- 원뿔형 트리 점선 가이드 오버레이 -->
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <svg viewBox="0 0 300 360" class="h-[78%] max-w-[82%] drop-shadow-[0_0_8px_rgba(0,0,0,0.7)]">
              <!-- 가이드 프레임 -->
              <rect x="10" y="10" width="280" height="340" rx="24" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="3" stroke-dasharray="10 8" />
              <!-- 원뿔 실루엣 안내 -->
              <path d="M150 42 L252 308 Q150 332 48 308 Z" fill="rgba(52,211,153,0.08)" stroke="#fde047" stroke-width="3.5" stroke-dasharray="9 7" />
              <text x="150" y="34" text-anchor="middle" fill="#fef08a" font-size="14" font-weight="bold">⭐ 별이 여기쯤!</text>
            </svg>
          </div>
        </div>

        <!-- 하단 대형 촬영 컨트롤 (최소 64px 터치 영역) -->
        <div class="shrink-0 px-4 py-3 bg-slate-900/95 border-t border-white/10 flex items-center justify-around gap-3 z-10">
          <button id="st-album-btn" class="student-btn px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 flex flex-col items-center justify-center gap-0.5 text-xs font-bold">
            <span class="text-xl">🖼️</span>
            <span>앨범</span>
          </button>

          <button id="st-shutter-btn" class="student-btn w-[74px] h-[74px] rounded-full bg-white text-slate-900 ring-4 ring-emerald-400/80 shadow-xl flex flex-col items-center justify-center font-extrabold text-xs">
            <span class="text-2xl leading-none">📷</span>
            <span>찍기</span>
          </button>

          <button id="st-sample-btn" class="student-btn px-4 rounded-2xl bg-amber-600/90 hover:bg-amber-500 flex flex-col items-center justify-center gap-0.5 text-xs font-bold">
            <span class="text-xl">🎄</span>
            <span>샘플</span>
          </button>
        </div>

        <input id="st-file-input" type="file" accept="image/*" capture="environment" class="hidden" />
        <div id="st-toast-root" class="fixed top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none"></div>
      </div>
    `;

    const video = this.root.querySelector('#st-camera');
    const fallback = this.root.querySelector('#st-cam-fallback');

    // 후면 카메라 시작
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      }).then((stream) => {
        if (this.step !== 'capture') {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.cameraStream = stream;
        video.srcObject = stream;
      }).catch(() => {
        fallback.classList.remove('hidden');
      });
    } else {
      fallback.classList.remove('hidden');
    }

    this.root.querySelector('#st-go-live').addEventListener('click', () => {
      this.step = 'live';
      this._renderStep();
    });

    this.root.querySelector('#st-shutter-btn').addEventListener('click', () => {
      if (!video.videoWidth || !video.videoHeight) {
        this.root.querySelector('#st-file-input').click();
        return;
      }
      // 중앙 가이드 영역(72% 정사각/세로 비율)만 크롭해서 누끼 정확도 극대화
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const cropH = Math.round(vh * 0.82);
      const cropW = Math.min(vw, Math.round(cropH * 0.84));
      const sx = Math.round((vw - cropW) / 2);
      const sy = Math.round((vh - cropH) / 2);

      this._prepareCutoutFromDrawable(video, sx, sy, cropW, cropH);
    });

    this.root.querySelector('#st-album-btn').addEventListener('click', () => {
      this.root.querySelector('#st-file-input').click();
    });

    this.root.querySelector('#st-file-input').addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          this._prepareCutoutFromDrawable(img, 0, 0, img.naturalWidth, img.naturalHeight);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    this.root.querySelector('#st-sample-btn').addEventListener('click', () => {
      const sampleCanvas = generateSample3DConeTree(this.sampleVariant++, true);
      this._prepareCutoutFromDrawable(sampleCanvas, 0, 0, sampleCanvas.width, sampleCanvas.height);
    });
  }

  _prepareCutoutFromDrawable(src, sx, sy, sw, sh) {
    // 편집 속도(0.1초 이내)를 위해 작업 캔버스 최대 520px로 정규화
    const maxDim = 520;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));

    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);

    this.rawImgData = ctx.getImageData(0, 0, w, h);
    this.tolerance = 34;
    this.tool = 'auto';
    this.mask = autoFloodFillMask(this.rawImgData, this.tolerance);
    this.step = 'cutout';
    this._renderStep();
  }

  /* =========================================================
     2단계: 3D 원뿔 트리 스마트 누끼 다듬기
     ========================================================= */
  _renderCutoutStep() {
    this.root.innerHTML = `
      <div class="w-full h-full flex flex-col bg-slate-950 overflow-hidden">
        <!-- 상단 바 -->
        <div class="shrink-0 px-3 py-2.5 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2">
          <button id="cut-back" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-bold">← 다시</button>
          <div class="text-sm font-extrabold text-emerald-300">2단계 · 배경 지우기</div>
          <button id="cut-next" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-extrabold">다음 ▶</button>
        </div>

        <!-- 체크무늬 미리보기 캔버스 -->
        <div class="flex-1 checker-bg flex items-center justify-center p-3 overflow-hidden relative">
          <canvas id="cut-canvas" class="touch-canvas max-w-full max-h-full rounded-2xl shadow-2xl border border-white/15"></canvas>
          <div id="cut-hint" class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-slate-900/80 text-xs font-semibold text-amber-200 whitespace-nowrap">
            남은 배경이 있으면 슬라이더나 💧배경 찍기를 써보세요!
          </div>
        </div>

        <!-- 하단 도구 바 -->
        <div class="shrink-0 px-3 py-3 bg-slate-900 border-t border-white/10 space-y-2.5">
          <!-- 도구 선택 버튼 4개 -->
          <div class="grid grid-cols-4 gap-2">
            <button data-tool="auto" class="cut-tool-btn student-btn rounded-2xl bg-emerald-600 text-xs font-bold flex flex-col items-center justify-center gap-0.5">
              <span class="text-lg">✨</span><span>자동</span>
            </button>
            <button data-tool="eyedropper" class="cut-tool-btn student-btn rounded-2xl bg-slate-800 text-xs font-bold flex flex-col items-center justify-center gap-0.5">
              <span class="text-lg">💧</span><span>배경찍기</span>
            </button>
            <button data-tool="erase" class="cut-tool-btn student-btn rounded-2xl bg-slate-800 text-xs font-bold flex flex-col items-center justify-center gap-0.5">
              <span class="text-lg">🧽</span><span>지우개</span>
            </button>
            <button data-tool="restore" class="cut-tool-btn student-btn rounded-2xl bg-slate-800 text-xs font-bold flex flex-col items-center justify-center gap-0.5">
              <span class="text-lg">🖌️</span><span>되살리기</span>
            </button>
          </div>

          <!-- 슬라이더 영역 -->
          <div class="flex items-center gap-3 px-1">
            <span id="cut-slider-label" class="text-xs font-bold text-slate-300 w-16 shrink-0">민감도 ${this.tolerance}</span>
            <input id="cut-slider" type="range" min="12" max="78" value="${this.tolerance}" class="flex-1" />
            <button id="cut-reset" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold shrink-0">↺ 초기화</button>
          </div>
        </div>
      </div>
    `;

    const canvas = this.root.querySelector('#cut-canvas');
    const slider = this.root.querySelector('#cut-slider');
    const sliderLabel = this.root.querySelector('#cut-slider-label');
    const hint = this.root.querySelector('#cut-hint');

    renderMaskedImage(this.rawImgData, this.mask, canvas);

    const updateToolUI = () => {
      this.root.querySelectorAll('.cut-tool-btn').forEach((btn) => {
        const active = btn.dataset.tool === this.tool;
        btn.classList.toggle('bg-emerald-600', active);
        btn.classList.toggle('bg-slate-800', !active);
      });
      if (this.tool === 'auto') {
        slider.min = 12; slider.max = 78; slider.value = this.tolerance;
        sliderLabel.textContent = `민감도 ${this.tolerance}`;
        hint.textContent = '슬라이더로 자동 배경 지우기 강도를 조절해요!';
      } else if (this.tool === 'eyedropper') {
        slider.min = 12; slider.max = 65; slider.value = this.tolerance;
        sliderLabel.textContent = `범위 ${this.tolerance}`;
        hint.textContent = '💧 지우고 싶은 책상이나 그림자 색을 콕 찍어보세요!';
      } else {
        slider.min = 8; slider.max = 42; slider.value = this.brushSize;
        sliderLabel.textContent = `굵기 ${this.brushSize}`;
        hint.textContent = this.tool === 'erase'
          ? '🧽 손가락으로 남은 배경을 문질러 지워요!'
          : '🖌️ 실수로 지워진 트리 부분을 문질러 되살려요!';
      }
    };

    this.root.querySelectorAll('.cut-tool-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.tool = btn.dataset.tool;
        updateToolUI();
      });
    });

    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      if (this.tool === 'auto') {
        this.tolerance = val;
        sliderLabel.textContent = `민감도 ${val}`;
        this.mask = autoFloodFillMask(this.rawImgData, this.tolerance);
        renderMaskedImage(this.rawImgData, this.mask, canvas);
      } else if (this.tool === 'eyedropper') {
        this.tolerance = val;
        sliderLabel.textContent = `범위 ${val}`;
      } else {
        this.brushSize = val;
        sliderLabel.textContent = `굵기 ${val}`;
      }
    });

    this.root.querySelector('#cut-reset').addEventListener('click', () => {
      this.tolerance = 34;
      this.mask = autoFloodFillMask(this.rawImgData, this.tolerance);
      renderMaskedImage(this.rawImgData, this.mask, canvas);
      updateToolUI();
    });

    // 캔버스 터치 (스포이드 / 지우개 / 되살리기)
    let drawing = false;
    let lastPt = null;
    const getPt = (ev) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - r.left) / r.width) * canvas.width,
        y: ((ev.clientY - r.top) / r.height) * canvas.height,
      };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      const pt = getPt(ev);
      if (this.tool === 'eyedropper') {
        eyedropperEraseMask(this.rawImgData, this.mask, pt.x, pt.y, this.tolerance);
        renderMaskedImage(this.rawImgData, this.mask, canvas);
      } else if (this.tool === 'erase' || this.tool === 'restore') {
        drawing = true;
        lastPt = pt;
        applyBrushToMask(this.mask, canvas.width, canvas.height, pt.x, pt.y, pt.x, pt.y, this.brushSize, this.tool);
        renderMaskedImage(this.rawImgData, this.mask, canvas);
      }
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!drawing) return;
      const pt = getPt(ev);
      applyBrushToMask(this.mask, canvas.width, canvas.height, lastPt.x, lastPt.y, pt.x, pt.y, this.brushSize, this.tool);
      lastPt = pt;
      renderMaskedImage(this.rawImgData, this.mask, canvas);
    });

    const stopDraw = () => { drawing = false; };
    canvas.addEventListener('pointerup', stopDraw);
    canvas.addEventListener('pointercancel', stopDraw);

    this.root.querySelector('#cut-back').addEventListener('click', () => {
      this.step = 'capture';
      this._renderStep();
    });

    this.root.querySelector('#cut-next').addEventListener('click', () => {
      const { dataUrl } = trimAndCompressTree(canvas);
      this.preparedTreeDataUrl = dataUrl;
      this.placePos = { x: 0.25 + Math.random() * 0.5, y: 0.62 + Math.random() * 0.2 };
      this.step = 'place';
      this._renderStep();
    });

    updateToolUI();
  }

  /* =========================================================
     3단계: 눈밭에 직접 드래그해서 심기
     ========================================================= */
  _renderPlaceStep() {
    this.root.innerHTML = `
      <div class="w-full h-full flex flex-col bg-slate-950 overflow-hidden">
        <div class="shrink-0 px-3 py-2.5 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2">
          <button id="pl-back" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-bold">← 다듬기</button>
          <div class="text-sm font-extrabold text-amber-200">3단계 · 눈밭에 끌어다 놓아요! 👆</div>
          <div class="w-16"></div>
        </div>

        <!-- 실제 눈밭 배경 위 드래그 캔버스 -->
        <div class="relative flex-1 overflow-hidden bg-slate-900">
          <canvas id="pl-canvas" class="touch-canvas stage-canvas"></canvas>
          <div class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-slate-900/75 backdrop-blur-md text-xs font-bold text-emerald-200 border border-emerald-400/30 whitespace-nowrap">
            뒤로 놓으면 작게, 앞으로 놓으면 크게 서요!
          </div>
        </div>

        <!-- 이름 입력 & 보내기 버튼 -->
        <div class="shrink-0 px-3 py-3 bg-slate-900 border-t border-white/10 flex items-center gap-2.5">
          <input id="pl-name" type="text" maxlength="12" placeholder="내 이름 (선택)" class="w-36 sm:w-48 h-[64px] px-3.5 rounded-2xl bg-slate-800 border border-white/15 text-base font-bold text-white focus:outline-none focus:border-emerald-400" />
          <button id="pl-submit" class="student-btn flex-1 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-base sm:text-lg shadow-lg flex items-center justify-center gap-2">
            <span>🎄 여기에 심기!</span>
          </button>
        </div>

        <div id="st-toast-root" class="fixed top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none"></div>
      </div>
    `;

    const canvas = this.root.querySelector('#pl-canvas');
    const ctx = canvas.getContext('2d');
    const bgImg = new Image();
    const treeImg = new Image();
    let bgOk = false, treeOk = false;

    const drawPreview = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, rect.width);
      const h = Math.max(200, rect.height);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // 배경
      if (bgOk) {
        const s = Math.max(w / bgImg.naturalWidth, h / bgImg.naturalHeight);
        const dw = bgImg.naturalWidth * s;
        const dh = bgImg.naturalHeight * s;
        ctx.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }

      // 눈밭 경계 안내 점선
      const minYpx = APP_CONFIG.SNOWFIELD.minY * h;
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(0, minYpx);
      ctx.lineTo(w, minYpx);
      ctx.stroke();
      ctx.setLineDash([]);

      // 내 트리 미리보기
      const px = this.placePos.x * w;
      const py = this.placePos.y * h;
      const persp = getPerspectiveScale(this.placePos.y);
      const drawH = Math.min(w, h) * 0.28 * persp;
      const ratio = treeOk && treeImg.height > 0 ? treeImg.width / treeImg.height : 0.78;
      const drawW = drawH * ratio;

      // 바닥 그림자 + 안내 링
      ctx.fillStyle = 'rgba(71, 98, 138, 0.28)';
      ctx.beginPath();
      ctx.ellipse(px, py + 2, drawW * 0.45, Math.max(7, drawH * 0.08), 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(px, py + 2, drawW * 0.54, Math.max(10, drawH * 0.11), 0, 0, Math.PI * 2);
      ctx.stroke();

      if (treeOk) {
        ctx.drawImage(treeImg, px - drawW / 2, py - drawH, drawW, drawH);
      }
      ctx.restore();
    };

    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._placeResizeObs = new ResizeObserver(() => drawPreview());
      this._placeResizeObs.observe(canvas.parentElement);
    }
    bgImg.onload = () => { bgOk = true; drawPreview(); };
    bgImg.src = this.bgUrl;
    treeImg.onload = () => { treeOk = true; drawPreview(); };
    treeImg.src = this.preparedTreeDataUrl;

    let dragging = false;
    const updateFromEv = (ev) => {
      const r = canvas.getBoundingClientRect();
      const nx = (ev.clientX - r.left) / r.width;
      const ny = (ev.clientY - r.top) / r.height;
      this.placePos = clampToSnowfield(nx, ny);
      drawPreview();
    };

    canvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      updateFromEv(ev);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (dragging) updateFromEv(ev);
    });
    const endDrag = () => { dragging = false; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    this.root.querySelector('#pl-back').addEventListener('click', () => {
      this.step = 'cutout';
      this._renderStep();
    });

    // 연타 방지 + 자동 재시도 제출
    const submitBtn = this.root.querySelector('#pl-submit');
    submitBtn.addEventListener('click', async () => {
      if (this.isSubmitting) return;
      this.isSubmitting = true;
      submitBtn.disabled = true;
      submitBtn.classList.add('opacity-60');
      submitBtn.innerHTML = '<span>⏳ 눈밭에 심는 중...</span>';

      try {
        const name = this.root.querySelector('#pl-name').value.trim();
        const res = await this.api.addTree({
          name,
          x: this.placePos.x,
          y: this.placePos.y,
          scale: 1.0,
          rotation: 0,
          imageData: this.preparedTreeDataUrl,
        });
        if (!res || !res.ok) throw new Error(res?.error || '전송 실패');
        if (res.tree && res.tree.id) {
          rememberMyTreeId(res.tree.id);
        }
        this.step = 'live';
        this._renderStep();
      } catch (err) {
        this._toast(`보내기 실패: ${err.message} (다시 눌러주세요)`, true);
        submitBtn.disabled = false;
        submitBtn.classList.remove('opacity-60');
        submitBtn.innerHTML = '<span>🎄 여기에 심기!</span>';
      } finally {
        this.isSubmitting = false;
      }
    });
  }

  /* =========================================================
     4단계: 우리 반 라이브 마을 & 후면 카메라 AR 오버레이
     ========================================================= */
  _renderLiveStep() {
    this.root.innerHTML = `
      <div class="stage-root bg-slate-950">
        <!-- AR 모드용 실시간 후면 카메라 영상 (평소 숨김) -->
        <video id="ar-video" autoplay playsinline muted class="hidden absolute inset-0 w-full h-full object-cover"></video>

        <!-- 라이브 마을 투명/일반 캔버스 -->
        <canvas id="st-live-canvas" class="touch-canvas stage-canvas z-10"></canvas>

        <!-- 상단 학생 조작 바 -->
        <div class="fixed top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
          <div class="pointer-events-auto flex items-center gap-2">
            <button id="st-ar-toggle" class="px-3.5 py-2.5 rounded-2xl bg-slate-900/85 hover:bg-slate-800 backdrop-blur-md border border-white/20 text-xs sm:text-sm font-extrabold shadow-lg">
              📷 AR 카메라
            </button>
            <button id="st-move-toggle" class="px-3.5 py-2.5 rounded-2xl bg-slate-900/85 hover:bg-slate-800 backdrop-blur-md border border-white/20 text-xs sm:text-sm font-bold shadow-lg">
              👆 내 트리 옮기기
            </button>
          </div>
          <button id="st-new-tree" class="pointer-events-auto px-3.5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-extrabold shadow-lg">
            🎄 하나 더 만들기
          </button>
        </div>

        <!-- 하단 짧은 안내 -->
        <div id="st-live-tip" class="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-slate-900/75 backdrop-blur-md text-xs sm:text-sm font-bold text-amber-200 border border-white/15 whitespace-nowrap">
          ✨ 트리를 터치하면 반짝반짝 흔들려요!
        </div>

        <div id="st-toast-root" class="fixed top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none"></div>
      </div>
    `;

    const canvas = this.root.querySelector('#st-live-canvas');
    this.knownMap = {};
    this.engine = new ChristmasVillageCanvas(canvas, {
      showNames: true,
      snowEnabled: true,
      arMode: false,
      canDragTree: (tree) => this.moveMyTreeMode && getMyTreeIds().includes(tree.id),
      onTreeMoveEnd: async (tree) => {
        try {
          const res = await this.api.moveTree(tree.id, tree.x, tree.y);
          if (res.ok && res.tree) this.knownMap[res.tree.id] = res.tree.updatedAt;
          this._toast('내 트리 위치를 옮겼어요! 🎄');
        } catch {
          this._toast('위치 옮기기 실패', true);
        }
      },
    });
    this.engine.setBackground(this.bgUrl);

    const arBtn = this.root.querySelector('#st-ar-toggle');
    const arVideo = this.root.querySelector('#ar-video');
    arBtn.addEventListener('click', async () => {
      if (this.arActive) {
        this._stopStream('arStream');
        arVideo.classList.add('hidden');
        this.arActive = false;
        this.engine.setArMode(false);
        arBtn.classList.remove('bg-emerald-600');
        arBtn.classList.add('bg-slate-900/85');
        arBtn.textContent = '📷 AR 카메라';
      } else {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
          this.arStream = stream;
          arVideo.srcObject = stream;
          arVideo.classList.remove('hidden');
          this.arActive = true;
          this.engine.setArMode(true);
          arBtn.classList.add('bg-emerald-600');
          arBtn.classList.remove('bg-slate-900/85');
          arBtn.textContent = '📷 AR 끄기';
          this._toast('✨ 교실 위로 우리 반 트리 숲이 나타났어요!');
        } catch {
          this._toast('AR 카메라 권한을 허용해 주세요.', true);
        }
      }
    });

    const moveBtn = this.root.querySelector('#st-move-toggle');
    const tip = this.root.querySelector('#st-live-tip');
    moveBtn.addEventListener('click', () => {
      this.moveMyTreeMode = !this.moveMyTreeMode;
      moveBtn.classList.toggle('bg-amber-600', this.moveMyTreeMode);
      moveBtn.classList.toggle('bg-slate-900/85', !this.moveMyTreeMode);
      tip.textContent = this.moveMyTreeMode
        ? '👆 내가 만든 트리를 손가락으로 끌어 옮겨 보세요!'
        : '✨ 트리를 터치하면 반짝반짝 흔들려요!';
    });

    this.root.querySelector('#st-new-tree').addEventListener('click', () => {
      this.step = 'capture';
      this._renderStep();
    });

    // 최초 동기화 + 학생 태블릿 분산 폴링 (15~20초 무작위 지연)
    this._syncStudentLive(true);
    if (this.api.isDemo()) {
      this.api.onDemoUpdate(() => this._syncStudentLive(false));
    }
  }

  async _syncStudentLive(isFirst) {
    if (this.step !== 'live') return;
    try {
      const res = await this.api.sync(this.knownMap, this.bgVersion);
      if (res && res.ok) {
        if (res.bgChanged) {
          this.bgVersion = res.bgVersion;
          this.bgUrl = (res.bgPreset === 'custom' && res.bgData) ? res.bgData : APP_CONFIG.DEFAULT_BG_URL;
          this.engine?.setBackground(this.bgUrl);
        }
        if (res.upsert && res.upsert.length > 0) {
          this.engine?.upsertTrees(res.upsert, { animateArrival: !isFirst });
          res.upsert.forEach((t) => (this.knownMap[t.id] = t.updatedAt));
        }
        if (res.deletedIds && res.deletedIds.length > 0) {
          this.engine?.removeTrees(res.deletedIds);
          res.deletedIds.forEach((id) => delete this.knownMap[id]);
        }
      }
    } catch {}

    // 학생 기기 동시 요청 분산을 위한 15~20초 랜덤 폴링
    const { studentMin, studentMax } = APP_CONFIG.POLL_INTERVAL;
    const nextDelay = studentMin + Math.random() * (studentMax - studentMin);
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => this._syncStudentLive(false), nextDelay);
  }

  _toast(msg, isError = false) {
    const root = this.root.querySelector('#st-toast-root');
    if (!root) return;
    root.innerHTML = `
      <div class="toast-pop px-4 py-2 rounded-full text-xs sm:text-sm font-bold shadow-xl border ${
        isError ? 'bg-rose-600/95 border-rose-300/40 text-white' : 'bg-slate-900/90 border-emerald-400/40 text-emerald-200'
      }">${msg}</div>
    `;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      if (root) root.innerHTML = '';
    }, 2600);
  }

  destroy() {
    this._stopStream('cameraStream');
    this._stopStream('arStream');
    if (this._placeResizeObs) {
      this._placeResizeObs.disconnect();
      this._placeResizeObs = null;
    }
    clearTimeout(this.pollTimer);
    clearTimeout(this._toastTimer);
    this.engine?.destroy();
    this.api?.destroy();
  }
}
