/**
 * =========================================================
 * 60fps HTML5 Canvas 2D 크리스마스 트리 마을 & AR 엔진
 * - 평소(유휴): 트리 은은한 황금빛 아우라 + 작은 전구 반짝임
 * - 클릭/터치 시: 2.6초간 반짝반짝 빛나기 + 살랑살랑 흔들리기 + 별빛/오너먼트 파티클
 * - 실시간 함박눈 내리기
 * - 원근감 자동 크기 보정 & 눈밭 직접 드래그 배치
 * - AR 카메라 모드 (배경 투명 처리) & 고화질 기념사진 PNG 출력
 * =========================================================
 */

import { APP_CONFIG, clampToSnowfield, getPerspectiveScale } from './config.js';
import { soundFX } from './audio.js';

export class ChristmasVillageCanvas {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = {
      showNames: true,
      snowEnabled: true,
      arMode: false,
      editMode: false,
      canDragTree: () => false,
      onTreeClick: null,
      onTreeSelect: null,
      onTreeMoveEnd: null,
      ...options,
    };

    this.width = 1280;
    this.height = 720;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    // 배경 이미지
    this.bgImage = null;
    this.bgLoaded = false;
    this.setBackground(APP_CONFIG.DEFAULT_BG_URL);

    // 트리 목록 Map<id, runtimeTree>
    this.trees = new Map();
    this.selectedId = null;

    // 파티클 (함박눈 + 클릭 별빛/오너먼트)
    this.snowflakes = [];
    this.sparkles = [];
    this._initSnow();

    // 드래그 상태
    this.dragState = null;

    // 이벤트 바인딩
    this._onResize = this._handleResize.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);

    window.addEventListener('resize', this._onResize);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);

    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this._handleResize());
      this._resizeObserver.observe(canvas.parentElement);
    }

    this._handleResize();
    requestAnimationFrame(() => this._handleResize());
    this.running = true;
    this.lastTime = performance.now();
    this._raf = requestAnimationFrame((t) => this._loop(t));
  }

  /* ------------------- Public Control Methods ------------------- */

  setBackground(src) {
    const targetSrc = src || APP_CONFIG.DEFAULT_BG_URL;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.bgImage = img;
      this.bgLoaded = true;
    };
    img.src = targetSrc;
  }

  setShowNames(v) { this.options.showNames = !!v; }
  setSnowEnabled(v) { this.options.snowEnabled = !!v; }
  setArMode(v) { this.options.arMode = !!v; }
  setEditMode(v) {
    this.options.editMode = !!v;
    if (!v) this.selectedId = null;
  }
  setSelectedTree(id) { this.selectedId = id; }
  setCanDragTree(fn) { this.options.canDragTree = fn; }

  getTree(id) {
    return this.trees.get(id) || null;
  }

  getAllTrees() {
    return Array.from(this.trees.values());
  }

  upsertTrees(list, { animateArrival = true } = {}) {
    let addedNew = false;
    const now = performance.now();

    list.forEach((item) => {
      const existing = this.trees.get(item.id);
      const isDraggingThis = this.dragState && this.dragState.id === item.id;

      // 이미지 변경 여부 확인
      const needReloadImg = !existing || existing.imageData !== item.imageData;
      const runtime = existing ? { ...existing, ...item } : {
        ...item,
        img: null,
        imgReady: false,
        phase: Math.random() * Math.PI * 2,
        sparkleUntil: animateArrival ? now + 2200 : 0,
        popStart: animateArrival ? now : 0,
        twinkles: this._makeFairyLights(),
      };

      // 사용자가 현재 드래그 중인 트리는 폴링 좌표로 덮어쓰지 않음
      if (isDraggingThis && existing) {
        runtime.x = existing.x;
        runtime.y = existing.y;
      }

      if (needReloadImg && item.imageData) {
        const img = new Image();
        img.onload = () => {
          runtime.img = img;
          runtime.imgReady = true;
        };
        img.src = item.imageData;
      }

      if (!existing && animateArrival) {
        addedNew = true;
        const pos = this.normToScreen(runtime.x, runtime.y);
        this._spawnSparkleBurst(pos.x, pos.y - 60, 18);
      }

      this.trees.set(item.id, runtime);
    });

    if (addedNew) {
      soundFX.playTreeArrival();
    }
  }

  removeTrees(ids) {
    ids.forEach((id) => {
      this.trees.delete(id);
      if (this.selectedId === id) this.selectedId = null;
    });
  }

  clearTrees() {
    this.trees.clear();
    this.selectedId = null;
  }

  triggerSparkle(id) {
    const t = this.trees.get(id);
    if (!t) return;
    t.sparkleUntil = performance.now() + 2600;
    const pos = this.normToScreen(t.x, t.y);
    const size = this._getTreeDrawSize(t);
    this._spawnSparkleBurst(pos.x, pos.y - size.h * 0.52, 26);
    soundFX.playSparkleChime();
  }

  /**
   * 현재 화면(배경 + 전체 트리 + 함박눈)을 1920x1080 고화질 PNG로 저장합니다.
   */
  exportPhotoDataUrl() {
    const out = document.createElement('canvas');
    out.width = 1920;
    out.height = 1080;
    const octx = out.getContext('2d');
    this._renderScene(octx, 1920, 1080, performance.now(), true);
    return out.toDataURL('image/png');
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this._raf);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
  }

  /* ------------------- Coordinate & Sizing Math ------------------- */

  _handleResize() {
    const rect = this.canvas.parentElement
      ? this.canvas.parentElement.getBoundingClientRect()
      : { width: window.innerWidth, height: window.innerHeight };
    const w = rect.width > 0 ? rect.width : window.innerWidth;
    const h = rect.height > 0 ? rect.height : window.innerHeight;
    this.width = Math.max(320, w);
    this.height = Math.max(240, h);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  normToScreen(nx, ny, w = this.width, h = this.height) {
    return { x: nx * w, y: ny * h };
  }

  screenToNorm(sx, sy) {
    return clampToSnowfield(sx / this.width, sy / this.height);
  }

  _getTreeDrawSize(tree, w = this.width, h = this.height) {
    const baseHeight = Math.min(w, h) * 0.25;
    const persp = getPerspectiveScale(tree.y);
    const drawH = baseHeight * persp * (tree.scale || 1.0);
    const ratio = (tree.imgReady && tree.img && tree.img.height > 0)
      ? tree.img.width / tree.img.height
      : 0.78;
    return { w: drawH * ratio, h: drawH };
  }

  _hitTest(sx, sy) {
    // 앞쪽(y가 큰 트리)부터 역순으로 히트 판정
    const sorted = Array.from(this.trees.values()).sort((a, b) => b.y - a.y);
    for (const t of sorted) {
      const pos = this.normToScreen(t.x, t.y);
      const { w, h } = this._getTreeDrawSize(t);
      const left = pos.x - w * 0.48;
      const right = pos.x + w * 0.48;
      const top = pos.y - h * 0.96;
      const bottom = pos.y + h * 0.08;
      if (sx >= left && sx <= right && sy >= top && sy <= bottom) {
        return t;
      }
    }
    return null;
  }

  /* ------------------- Pointer Interactions ------------------- */

  _getCanvasPoint(ev) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  _handlePointerDown(ev) {
    const pt = this._getCanvasPoint(ev);
    const hit = this._hitTest(pt.x, pt.y);

    if (!hit) {
      if (this.options.editMode) {
        this.selectedId = null;
        if (this.options.onTreeSelect) this.options.onTreeSelect(null);
      }
      return;
    }

    const canDrag = this.options.editMode || this.options.canDragTree(hit);
    const pos = this.normToScreen(hit.x, hit.y);

    this.dragState = {
      id: hit.id,
      canDrag,
      startScreenX: pt.x,
      startScreenY: pt.y,
      offsetX: pos.x - pt.x,
      offsetY: pos.y - pt.y,
      moved: false,
    };

    if (this.options.editMode) {
      this.selectedId = hit.id;
    }
  }

  _handlePointerMove(ev) {
    if (!this.dragState || !this.dragState.canDrag) return;
    const pt = this._getCanvasPoint(ev);
    const dist = Math.hypot(pt.x - this.dragState.startScreenX, pt.y - this.dragState.startScreenY);

    if (dist > 6) {
      this.dragState.moved = true;
      const tree = this.trees.get(this.dragState.id);
      if (tree) {
        const clamped = this.screenToNorm(pt.x + this.dragState.offsetX, pt.y + this.dragState.offsetY);
        tree.x = clamped.x;
        tree.y = clamped.y;
      }
    }
  }

  _handlePointerUp() {
    if (!this.dragState) return;
    const ds = this.dragState;
    this.dragState = null;

    const tree = this.trees.get(ds.id);
    if (!tree) return;

    if (ds.moved && ds.canDrag) {
      if (this.options.onTreeMoveEnd) {
        this.options.onTreeMoveEnd(tree);
      }
      // 편집 모드에서 드래그 완료 시에도 선택 유지
      if (this.options.editMode && this.options.onTreeSelect) {
        this.options.onTreeSelect(tree);
      }
    } else {
      // 단순 클릭: 반짝반짝 빛나기 + 살랑살랑 흔들리기!
      this.triggerSparkle(tree.id);
      if (this.options.editMode && this.options.onTreeSelect) {
        this.options.onTreeSelect(tree);
      } else if (this.options.onTreeClick) {
        this.options.onTreeClick(tree);
      }
    }
  }

  /* ------------------- Particles & Fairy Lights ------------------- */

  _makeFairyLights() {
    // 원뿔 실루엣 내부에 은은하게 반짝이는 작은 전구 좌표 (정규화 상대 위치)
    return [
      { rx: 0.0, ry: -0.92, phase: Math.random() * 6.28, color: '#fef08a' }, // 꼭대기 별
      { rx: -0.14, ry: -0.64, phase: Math.random() * 6.28, color: '#fde68a' },
      { rx: 0.16, ry: -0.52, phase: Math.random() * 6.28, color: '#fbcfe8' },
      { rx: -0.22, ry: -0.34, phase: Math.random() * 6.28, color: '#bae6fd' },
      { rx: 0.18, ry: -0.22, phase: Math.random() * 6.28, color: '#fef08a' },
    ];
  }

  _initSnow() {
    this.snowflakes = [];
    for (let i = 0; i < APP_CONFIG.SNOW.count; i++) {
      const depth = Math.random(); // 0(멀리) ~ 1(가까이)
      this.snowflakes.push({
        x: Math.random(),
        y: Math.random(),
        r: 1.4 + depth * 3.6,
        vy: (0.045 + depth * 0.095) * APP_CONFIG.SNOW.speed,
        vx: (Math.random() - 0.5) * 0.018,
        swayPhase: Math.random() * Math.PI * 2,
        alpha: 0.35 + depth * 0.55,
      });
    }
  }

  _spawnSparkleBurst(cx, cy, count = 24) {
    const colors = ['#fef08a', '#fde047', '#ffffff', '#fca5a5', '#93c5fd', '#86efac'];
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 45 + Math.random() * 135;
      this.sparkles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 35,
        size: 4 + Math.random() * 7,
        color: colors[i % colors.length],
        shape: i % 3 === 0 ? 'circle' : 'star',
        life: 1.0,
        decay: 0.75 + Math.random() * 0.65,
      });
    }
  }

  /* ------------------- Main 60fps Render Loop ------------------- */

  _loop(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this._updateParticles(dt);

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);
    this._renderScene(ctx, this.width, this.height, now, false);
    ctx.restore();

    this._raf = requestAnimationFrame((t) => this._loop(t));
  }

  _updateParticles(dt) {
    if (this.options.snowEnabled) {
      for (const s of this.snowflakes) {
        s.swayPhase += dt * 1.4;
        s.y += s.vy * dt;
        s.x += (s.vx + Math.sin(s.swayPhase) * 0.014) * dt;
        if (s.y > 1.03) {
          s.y = -0.03;
          s.x = Math.random();
        }
        if (s.x < -0.03) s.x = 1.03;
        if (s.x > 1.03) s.x = -0.03;
      }
    }

    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const p = this.sparkles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 65 * dt; // 약한 중력
      p.vx *= 0.97;
      p.life -= p.decay * dt;
      if (p.life <= 0) this.sparkles.splice(i, 1);
    }
  }

  _renderScene(ctx, w, h, now, isExport) {
    // 1. 배경 (AR 모드일 때는 투명하게 비워서 뒤쪽 실시간 카메라 노출)
    if (!this.options.arMode || isExport) {
      if (this.bgLoaded && this.bgImage) {
        const iw = this.bgImage.naturalWidth || 1920;
        const ih = this.bgImage.naturalHeight || 1080;
        const scale = Math.max(w / iw, h / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(this.bgImage, (w - dw) / 2, (h - dh) / 2, dw, dh);
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#1e3a5f');
        grad.addColorStop(0.45, '#476b99');
        grad.addColorStop(0.46, '#eef4fb');
        grad.addColorStop(1, '#dce7f5');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
    }

    // 2. 원근 정렬된 원뿔 트리 렌더링 (뒤 -> 앞)
    const sorted = Array.from(this.trees.values()).sort((a, b) => a.y - b.y);
    for (const tree of sorted) {
      this._drawTree(ctx, tree, w, h, now, isExport);
    }

    // 3. 클릭 별빛/오너먼트 파티클
    if (!isExport) {
      for (const p of this.sparkles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          this._drawFourPointStar(ctx, p.x, p.y, p.size * 1.15);
        }
        ctx.restore();
      }
    }

    // 4. 실시간 함박눈
    if (this.options.snowEnabled) {
      ctx.save();
      for (const s of this.snowflakes) {
        ctx.fillStyle = `rgba(255, 255, 255, ${s.alpha})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r * (w / 1280), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawTree(ctx, tree, w, h, now, isExport) {
    const pos = this.normToScreen(tree.x, tree.y, w, h);
    const { w: drawW, h: drawH } = this._getTreeDrawSize(tree, w, h);

    // 등장 팝업 스케일
    let popScale = 1.0;
    if (tree.popStart && now - tree.popStart < 500) {
      const t = (now - tree.popStart) / 500;
      popScale = 0.2 + 0.8 * (1 - Math.pow(1 - t, 3)) + Math.sin(t * Math.PI) * 0.14;
    }

    // 클릭 활성 상태 (반짝반짝 빛나기 + 살랑살랑 흔들리기)
    const activeRemain = Math.max(0, (tree.sparkleUntil || 0) - now);
    const isActive = activeRemain > 0;
    const activeRatio = Math.min(1, activeRemain / 2600);

    // 살랑살랑 흔들림 각도 (클릭 시에만 활발하게, 평소에는 제자리 고정!)
    let swayAngle = 0;
    if (isActive) {
      swayAngle = Math.sin((2600 - activeRemain) * 0.017) * 0.12 * activeRatio;
    }

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // 눈밭 접지 그림자 (3D 공작물이 눈 위에 자연스럽게 서 있는 느낌)
    if (!this.options.arMode || isExport) {
      ctx.save();
      ctx.fillStyle = 'rgba(71, 98, 138, 0.24)';
      ctx.beginPath();
      ctx.ellipse(0, 2, drawW * 0.44 * popScale, Math.max(6, drawH * 0.075 * popScale), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 바닥 중심 피벗 회전 + 등장 팝업 스케일
    ctx.rotate(swayAngle);
    ctx.scale(popScale, popScale);

    // 은은한 황금빛 아우라 (평소: 잔잔한 호흡 / 클릭 시: 환하게 반짝!)
    const idlePulse = 0.5 + 0.5 * Math.sin(now * 0.0024 + (tree.phase || 0));
    const glowRadius = drawH * (isActive ? 0.72 : 0.52);
    const glowAlpha = isActive ? (0.38 + 0.24 * activeRatio) : (0.12 + 0.10 * idlePulse);

    const aura = ctx.createRadialGradient(0, -drawH * 0.48, drawH * 0.08, 0, -drawH * 0.48, glowRadius);
    aura.addColorStop(0, `rgba(255, 243, 176, ${glowAlpha})`);
    aura.addColorStop(0.55, `rgba(253, 224, 71, ${glowAlpha * 0.45})`);
    aura.addColorStop(1, 'rgba(255, 243, 176, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -drawH * 0.48, glowRadius, 0, Math.PI * 2);
    ctx.fill();

    // 학생이 만든 원뿔 트리 이미지 본체
    if (tree.imgReady && tree.img) {
      ctx.save();
      ctx.translate(0, -drawH / 2);
      if (tree.rotation) {
        ctx.rotate((tree.rotation * Math.PI) / 180);
      }
      if (isActive) {
        ctx.shadowColor = 'rgba(254, 240, 138, 0.9)';
        ctx.shadowBlur = 18 * activeRatio;
      }
      ctx.drawImage(tree.img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // 트리 위 은은한 미니 전구 반짝임 (클릭 안 해도 살아있는 크리스마스 느낌)
    const twinkles = tree.twinkles || [];
    for (const tw of twinkles) {
      const speed = isActive ? 0.012 : 0.0032;
      const b = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * speed + tw.phase));
      const tx = tw.rx * drawW;
      const ty = tw.ry * drawH;
      const sz = (isActive ? 7.5 : 4.2) * (0.65 + 0.55 * b) * (w / 1280);

      ctx.save();
      ctx.globalAlpha = isActive ? Math.min(1, b + 0.25) : b * 0.85;
      ctx.fillStyle = tw.color;
      this._drawFourPointStar(ctx, tx, ty, sz);
      ctx.restore();
    }

    // 교사 편집 모드 선택 테두리
    if (!isExport && this.selectedId === tree.id) {
      ctx.save();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(-drawW * 0.54, -drawH * 1.03, drawW * 1.08, drawH * 1.08);
      ctx.restore();
    }

    ctx.restore();

    // 학생 이름표 (바닥 아래 반투명 필)
    if (this.options.showNames && tree.name) {
      ctx.save();
      const fontSize = Math.max(11, Math.round(13 * (w / 1280) * Math.max(0.85, getPerspectiveScale(tree.y))));
      ctx.font = `700 ${fontSize}px 'Pretendard', sans-serif`;
      const textW = ctx.measureText(tree.name).width;
      const padX = 9;
      const pillW = textW + padX * 2;
      const pillH = fontSize + 8;
      const py = pos.y + 8;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.beginPath();
      ctx.roundRect(pos.x - pillW / 2, py, pillW, pillH, pillH / 2);
      ctx.fill();

      ctx.fillStyle = '#fef9c3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tree.name, pos.x, py + pillH / 2 + 0.5);
      ctx.restore();
    }
  }

  _drawFourPointStar(ctx, x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.closePath();
    ctx.fill();
  }
}
