/**
 * =========================================================
 * 교사용 전체화면 라이브 마을 & 관리 대시보드 모듈
 * - 반투명 플로팅 관리 툴바 (수업 중 몰입 방해 최소화)
 * - QR 코드 대형 모달 (학생 로그인 없이 즉시 입장)
 * - 커스텀 배경 업로드 & 산타 썰매·교회 기본 배경 복원
 * - 편집 모드 & 미니 편집 팝업 (드래그 이동, 이름, 크기, 90° 회전, 지우개 보정, 삭제)
 * - 고화질 기념사진 PNG 저장 & 전체 비우기
 * =========================================================
 */

import { APP_CONFIG, saveRuntimeSettings } from './config.js';
import { VillageApiClient } from './api.js';
import { ChristmasVillageCanvas } from './canvasEngine.js';
import {
  applyBrushToMask,
  renderMaskedImage,
  trimAndCompressTree,
  compressBackgroundImage,
} from './cutout.js';
import { soundFX } from './audio.js';

export class TeacherView {
  constructor(root, settings, onReloadSettings) {
    this.root = root;
    this.settings = settings;
    this.onReloadSettings = onReloadSettings;
    this.api = new VillageApiClient(settings);

    this.knownMap = {}; // { id: updatedAt }
    this.bgVersion = 0;
    this.pollTimer = null;
    this.isSyncing = false;
    this.editMode = false;
    this.selectedTree = null;
    this.showNames = true;
    this.snowEnabled = true;

    this._renderLayout();
    this._initCanvas();
    this._bindEvents();
    this._startSync();
  }

  _renderLayout() {
    this.root.innerHTML = `
      <div class="relative w-full h-full overflow-hidden bg-slate-950">
        <!-- 메인 60fps 크리스마스 마을 캔버스 -->
        <canvas id="teacher-canvas" class="touch-canvas block w-full h-full"></canvas>

        <!-- 좌측 상단 방 상태 배지 -->
        <div class="teacher-toolbar fixed top-4 left-4 z-20 flex items-center gap-2">
          <button id="btn-room-status" class="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/75 hover:bg-slate-900/95 backdrop-blur-md border border-white/15 text-sm font-semibold shadow-lg transition">
            <span class="w-2.5 h-2.5 rounded-full ${this.settings.isDemo ? 'bg-amber-400' : 'bg-emerald-400'} animate-pulse"></span>
            <span>${this.settings.isDemo ? '데모 모드' : '구글 시트 연동'}</span>
            <span class="text-white/50">|</span>
            <span class="text-amber-200">방: ${this._escapeHtml(this.settings.roomId)}</span>
            <span class="text-white/50">|</span>
            <span id="tree-count-badge" class="text-emerald-300">🎄 0그루</span>
          </button>
        </div>

        <!-- 편집 모드 안내 배너 -->
        <div id="edit-mode-banner" class="hidden fixed top-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-emerald-600/90 backdrop-blur-md text-sm font-bold shadow-lg border border-emerald-300/40">
          ✏️ 편집 모드 ON — 트리를 끌어 옮기거나 클릭해 수정하세요
        </div>

        <!-- 하단 중앙 교사 플로팅 툴바 -->
        <div class="teacher-toolbar fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-1.5 px-3 py-2 rounded-2xl bg-slate-900/80 backdrop-blur-md border border-white/15 shadow-2xl max-w-[96vw]">
          <button id="btn-qr" class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-bold flex items-center gap-1.5 transition">
            <span>📱</span><span>QR 띄우기</span>
          </button>
          <button id="btn-bg" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>🖼️</span><span>배경 교체</span>
          </button>
          <button id="btn-edit-mode" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>✏️</span><span>편집</span>
          </button>
          <button id="btn-names" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>🏷️</span><span>이름표</span>
          </button>
          <button id="btn-snow" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>❄️</span><span>함박눈</span>
          </button>
          <button id="btn-bgm" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>🎵</span><span>BGM</span>
          </button>
          <button id="btn-photo" class="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs sm:text-sm font-bold flex items-center gap-1.5 transition">
            <span>📸</span><span>기념사진</span>
          </button>
          <button id="btn-clear" class="px-3 py-2 rounded-xl bg-rose-700/80 hover:bg-rose-600 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition">
            <span>🧹</span><span>비우기</span>
          </button>
          <button id="btn-open-student" class="px-3 py-2 rounded-xl bg-amber-600/85 hover:bg-amber-500 text-xs sm:text-sm font-bold flex items-center gap-1.5 transition">
            <span>📱</span><span>학생 체험</span>
          </button>
        </div>

        <!-- 미니 편집 팝업 (편집 모드에서 트리 선택 시 표시) -->
        <div id="mini-edit-popup" class="hidden fixed top-20 right-4 z-30 w-72 p-4 rounded-2xl bg-slate-900/92 backdrop-blur-lg border border-emerald-400/40 shadow-2xl space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="font-bold text-emerald-300 text-sm">🎄 트리 편집</h3>
            <button id="edit-close" class="text-slate-400 hover:text-white text-lg leading-none">✕</button>
          </div>
          <div>
            <label class="block text-xs text-slate-300 mb-1">학생 이름</label>
            <input id="edit-name" type="text" maxlength="20" class="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-white/15 text-sm text-white focus:outline-none focus:border-emerald-400" placeholder="이름 없음" />
          </div>
          <div>
            <div class="flex justify-between text-xs text-slate-300 mb-1">
              <span>크기 조절</span>
              <span id="edit-scale-label">1.0x</span>
            </div>
            <input id="edit-scale" type="range" min="0.5" max="2.0" step="0.05" value="1.0" class="w-full" />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <button id="edit-rotate" class="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold">↻ 90° 회전</button>
            <button id="edit-eraser-open" class="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold">🧽 지우개 보정</button>
          </div>
          <div class="flex gap-2 pt-1">
            <button id="edit-save" class="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold">저장</button>
            <button id="edit-delete" class="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold">삭제</button>
          </div>
        </div>

        <!-- 모달 컨테이너 -->
        <div id="teacher-modal-root"></div>
        <!-- 토스트 알림 -->
        <div id="teacher-toast-root" class="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none"></div>
        <!-- 숨겨진 배경 업로드 input -->
        <input id="bg-file-input" type="file" accept="image/*" class="hidden" />
      </div>
    `;
  }

  _initCanvas() {
    const canvas = this.root.querySelector('#teacher-canvas');
    this.engine = new ChristmasVillageCanvas(canvas, {
      showNames: this.showNames,
      snowEnabled: this.snowEnabled,
      editMode: false,
      onTreeSelect: (tree) => this._openMiniEditor(tree),
      onTreeMoveEnd: async (tree) => {
        try {
          const res = await this.api.updateTree({
            id: tree.id,
            x: tree.x,
            y: tree.y,
          });
          if (res.ok && res.tree) {
            this.knownMap[res.tree.id] = res.tree.updatedAt;
          }
          this._toast('트리 위치를 저장했어요');
        } catch {
          this._toast('위치 저장 실패 (다시 시도해 주세요)', true);
        }
      },
    });
  }

  _bindEvents() {
    const q = (sel) => this.root.querySelector(sel);

    q('#btn-room-status').addEventListener('click', () => this._openSettingsModal());
    q('#btn-qr').addEventListener('click', () => this._openQrModal());
    q('#btn-bg').addEventListener('click', () => this._openBgModal());
    q('#btn-open-student').addEventListener('click', () => {
      window.open(this._buildStudentUrl(), '_blank');
    });

    q('#btn-edit-mode').addEventListener('click', () => {
      this.editMode = !this.editMode;
      this.engine.setEditMode(this.editMode);
      q('#edit-mode-banner').classList.toggle('hidden', !this.editMode);
      q('#btn-edit-mode').classList.toggle('bg-emerald-600', this.editMode);
      q('#btn-edit-mode').classList.toggle('bg-slate-800', !this.editMode);
      if (!this.editMode) this._openMiniEditor(null);
    });

    q('#btn-names').addEventListener('click', () => {
      this.showNames = !this.showNames;
      this.engine.setShowNames(this.showNames);
      q('#btn-names').classList.toggle('opacity-50', !this.showNames);
    });

    q('#btn-snow').addEventListener('click', () => {
      this.snowEnabled = !this.snowEnabled;
      this.engine.setSnowEnabled(this.snowEnabled);
      q('#btn-snow').classList.toggle('opacity-50', !this.snowEnabled);
    });

    q('#btn-bgm').addEventListener('click', () => {
      const playing = soundFX.toggleBgm();
      q('#btn-bgm').classList.toggle('bg-amber-600', playing);
      q('#btn-bgm').classList.toggle('bg-slate-800', !playing);
      this._toast(playing ? '🎵 오르골 BGM 켜짐' : '🔇 BGM 꺼짐');
    });

    q('#btn-photo').addEventListener('click', () => {
      const dataUrl = this.engine.exportPhotoDataUrl();
      const a = document.createElement('a');
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      a.download = `우리반_크리스마스_트리마을_${stamp}.png`;
      a.href = dataUrl;
      a.click();
      this._toast('📸 고화질 기념사진을 저장했어요!');
    });

    q('#btn-clear').addEventListener('click', () => this._handleClearAll());

    // 배경 이미지 파일 선택
    q('#bg-file-input').addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (file) this._uploadCustomBackground(file);
    });

    // 미니 편집 팝업 이벤트
    q('#edit-close').addEventListener('click', () => {
      this.engine.setSelectedTree(null);
      this._openMiniEditor(null);
    });

    q('#edit-scale').addEventListener('input', (ev) => {
      const val = Number(ev.target.value);
      q('#edit-scale-label').textContent = `${val.toFixed(2)}x`;
      if (this.selectedTree) {
        const live = this.engine.getTree(this.selectedTree.id);
        if (live) live.scale = val;
      }
    });

    q('#edit-rotate').addEventListener('click', () => {
      if (!this.selectedTree) return;
      const live = this.engine.getTree(this.selectedTree.id);
      if (live) {
        live.rotation = ((live.rotation || 0) + 90) % 360;
        this.selectedTree.rotation = live.rotation;
      }
    });

    q('#edit-eraser-open').addEventListener('click', () => {
      if (this.selectedTree) this._openTeacherEraserModal(this.selectedTree);
    });

    q('#edit-save').addEventListener('click', async () => {
      if (!this.selectedTree) return;
      const live = this.engine.getTree(this.selectedTree.id);
      if (!live) return;
      const name = q('#edit-name').value.trim();
      const scale = Number(q('#edit-scale').value);
      live.name = name;
      live.scale = scale;

      try {
        const res = await this.api.updateTree({
          id: live.id,
          name: live.name,
          x: live.x,
          y: live.y,
          scale: live.scale,
          rotation: live.rotation || 0,
        });
        if (!res.ok) throw new Error(res.error);
        if (res.tree) this.knownMap[res.tree.id] = res.tree.updatedAt;
        this._toast('수정 내용을 저장했어요 ✅');
      } catch (err) {
        this._toast(`저장 실패: ${err.message}`, true);
      }
    });

    q('#edit-delete').addEventListener('click', async () => {
      if (!this.selectedTree) return;
      const id = this.selectedTree.id;
      if (!confirm('이 트리를 마을에서 삭제할까요?')) return;
      try {
        const res = await this.api.deleteTree(id);
        if (!res.ok) throw new Error(res.error);
        this.engine.removeTrees([id]);
        delete this.knownMap[id];
        this._openMiniEditor(null);
        this._updateTreeCount();
        this._toast('트리를 삭제했어요');
      } catch (err) {
        this._toast(`삭제 실패: ${err.message}`, true);
      }
    });
  }

  /* ------------------- Sync Loop ------------------- */

  async _startSync() {
    try {
      await this.api.initRoom();
    } catch {}

    await this._syncOnce(true);

    if (this.api.isDemo()) {
      this.api.onDemoUpdate(() => this._syncOnce(false));
    }

    this.pollTimer = setInterval(
      () => this._syncOnce(false),
      APP_CONFIG.POLL_INTERVAL.teacher
    );
  }

  async _syncOnce(isFirst) {
    if (this.isSyncing) return;
    this.isSyncing = true;
    try {
      const res = await this.api.sync(this.knownMap, this.bgVersion);
      if (!res || !res.ok) return;

      if (res.bgChanged) {
        this.bgVersion = res.bgVersion;
        if (res.bgPreset === 'custom' && res.bgData) {
          this.engine.setBackground(res.bgData);
        } else {
          this.engine.setBackground(APP_CONFIG.DEFAULT_BG_URL);
        }
      }

      if (res.upsert && res.upsert.length > 0) {
        this.engine.upsertTrees(res.upsert, { animateArrival: !isFirst });
        res.upsert.forEach((t) => {
          this.knownMap[t.id] = t.updatedAt;
        });
      }

      if (res.deletedIds && res.deletedIds.length > 0) {
        this.engine.removeTrees(res.deletedIds);
        res.deletedIds.forEach((id) => delete this.knownMap[id]);
      }

      this._updateTreeCount();
    } catch (err) {
      console.warn('동기화 일시 오류:', err);
    } finally {
      this.isSyncing = false;
    }
  }

  _updateTreeCount() {
    const badge = this.root.querySelector('#tree-count-badge');
    if (badge) badge.textContent = `🎄 ${this.engine.getAllTrees().length}그루`;
  }

  /* ------------------- Modals & Actions ------------------- */

  _openMiniEditor(tree) {
    const popup = this.root.querySelector('#mini-edit-popup');
    this.selectedTree = tree;
    if (!tree) {
      popup.classList.add('hidden');
      return;
    }
    popup.classList.remove('hidden');
    this.root.querySelector('#edit-name').value = tree.name || '';
    const sc = Number(tree.scale || 1.0);
    this.root.querySelector('#edit-scale').value = String(sc);
    this.root.querySelector('#edit-scale-label').textContent = `${sc.toFixed(2)}x`;
  }

  _buildStudentUrl() {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('mode', 'student');
    url.searchParams.set('room', this.settings.roomId);
    // config.js에 직접 박지 않고 교사 UI에서 동적 연결한 경우 URL에 api 포함
    if (this.settings.apiUrl && !APP_CONFIG.APPS_SCRIPT_URL) {
      url.searchParams.set('api', this.settings.apiUrl);
    }
    return url.toString();
  }

  _openQrModal() {
    const studentUrl = this._buildStudentUrl();
    const modalRoot = this.root.querySelector('#teacher-modal-root');
    modalRoot.innerHTML = `
      <div class="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-white/15 rounded-3xl p-6 max-w-md w-full text-center shadow-2xl space-y-4">
          <div class="flex justify-between items-center">
            <h2 class="text-lg font-extrabold text-amber-200">📱 학생 입장 QR코드</h2>
            <button id="m-close" class="text-slate-400 hover:text-white text-xl">✕</button>
          </div>
          <p class="text-sm text-slate-300">태블릿 카메라로 아래 QR을 스캔하면 로그인 없이 바로 트리를 찍고 눈밭에 심을 수 있어요!</p>
          <div id="qr-box" class="qr-container mx-auto w-64 h-64 bg-white p-3 rounded-2xl shadow-inner flex items-center justify-center text-slate-900"></div>
          ${this.settings.isDemo ? `
            <p class="text-xs text-amber-300 bg-amber-500/15 border border-amber-400/30 rounded-xl px-3 py-2">
              ⚠️ 현재 <b>데모 모드</b>입니다. 여러 태블릿과 실시간 연동하려면 상단 배지를 눌러 Google Apps Script URL을 연결해 주세요.
            </p>
          ` : ''}
          <div class="flex gap-2">
            <input id="qr-url-input" readonly value="${this._escapeHtml(studentUrl)}" class="flex-1 px-3 py-2 rounded-xl bg-slate-800 text-xs text-slate-300 border border-white/10" />
            <button id="btn-copy-url" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold shrink-0">주소 복사</button>
          </div>
        </div>
      </div>
    `;

    // QR 생성
    const qrBox = modalRoot.querySelector('#qr-box');
    if (typeof window.qrcode === 'function') {
      const qr = window.qrcode(0, 'M');
      qr.addData(studentUrl);
      qr.make();
      qrBox.innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
    } else {
      qrBox.textContent = 'QR 라이브러리 로딩 실패 — 아래 주소를 복사해 주세요.';
    }

    modalRoot.querySelector('#m-close').addEventListener('click', () => (modalRoot.innerHTML = ''));
    modalRoot.querySelector('#btn-copy-url').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(studentUrl);
        this._toast('학생 접속 주소를 복사했어요!');
      } catch {
        this._toast('주소를 직접 드래그해 복사해 주세요.');
      }
    });
  }

  _openBgModal() {
    const modalRoot = this.root.querySelector('#teacher-modal-root');
    modalRoot.innerHTML = `
      <div class="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-white/15 rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4">
          <div class="flex justify-between items-center">
            <h2 class="text-lg font-bold text-white">🖼️ 마을 배경 관리</h2>
            <button id="m-close" class="text-slate-400 hover:text-white text-xl">✕</button>
          </div>
          <p class="text-xs text-slate-300 leading-relaxed">
            새 배경 이미지를 올리면 Full HD WebP로 자동 압축되어 반 전체 태블릿에 동기화됩니다.
          </p>
          <div class="space-y-2.5">
            <button id="btn-bg-upload" class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-sm">
              📤 내 컴퓨터에서 배경 이미지 올리기
            </button>
            <button id="btn-bg-reset" class="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 font-semibold text-sm">
              🛷 기본 배경으로 복원 (산타 썰매·교회)
            </button>
          </div>
        </div>
      </div>
    `;
    modalRoot.querySelector('#m-close').addEventListener('click', () => (modalRoot.innerHTML = ''));
    modalRoot.querySelector('#btn-bg-upload').addEventListener('click', () => {
      modalRoot.innerHTML = '';
      this.root.querySelector('#bg-file-input').click();
    });
    modalRoot.querySelector('#btn-bg-reset').addEventListener('click', async () => {
      modalRoot.innerHTML = '';
      try {
        const res = await this.api.resetBackground();
        if (!res.ok) throw new Error(res.error);
        this.bgVersion = res.bgVersion;
        this.engine.setBackground(APP_CONFIG.DEFAULT_BG_URL);
        this._toast('산타 썰매·교회 기본 배경으로 복원했어요 🛷');
      } catch (err) {
        this._toast(`복원 실패: ${err.message}`, true);
      }
    });
  }

  async _uploadCustomBackground(file) {
    this._toast('배경 이미지를 압축·업로드 중...');
    try {
      const img = await this._loadFileAsImage(file);
      const bgData = compressBackgroundImage(img);
      const res = await this.api.updateBackground(bgData);
      if (!res.ok) throw new Error(res.error || '업로드 실패');
      this.bgVersion = res.bgVersion;
      this.engine.setBackground(bgData);
      this._toast('새 배경이 반 전체에 반영되었어요! ✨');
    } catch (err) {
      this._toast(`배경 업로드 실패: ${err.message}`, true);
    }
  }

  _openSettingsModal() {
    const modalRoot = this.root.querySelector('#teacher-modal-root');
    modalRoot.innerHTML = `
      <div class="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-white/15 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4">
          <div class="flex justify-between items-center">
            <h2 class="text-lg font-bold text-amber-200">⚙️ Google Sheets 연동 & 방 설정</h2>
            <button id="m-close" class="text-slate-400 hover:text-white text-xl">✕</button>
          </div>
          <div class="space-y-3 text-sm">
            <div>
              <label class="block text-xs text-slate-300 mb-1">Google Apps Script 웹 앱 URL (비우면 데모 모드)</label>
              <input id="set-api" type="url" value="${this._escapeHtml(this.settings.apiUrl)}" placeholder="https://script.google.com/macros/s/.../exec" class="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/15 text-xs text-white" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs text-slate-300 mb-1">학급 방 코드 (Room ID)</label>
                <input id="set-room" type="text" value="${this._escapeHtml(this.settings.roomId)}" class="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/15 text-sm text-white" />
              </div>
              <div>
                <label class="block text-xs text-slate-300 mb-1">교사 관리 PIN (4자리)</label>
                <input id="set-pin" type="text" maxlength="8" value="${this._escapeHtml(this.settings.pin)}" class="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/15 text-sm text-white" />
              </div>
            </div>
            <p class="text-xs text-slate-400">
              💡 배포 후 영구 적용하려면 <code class="text-emerald-300">js/config.js</code>의 <code class="text-emerald-300">APPS_SCRIPT_URL</code>에 붙여넣으세요.
            </p>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button id="m-cancel" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold">취소</button>
            <button id="m-save" class="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold">적용 및 다시 연결</button>
          </div>
        </div>
      </div>
    `;
    const close = () => (modalRoot.innerHTML = '');
    modalRoot.querySelector('#m-close').addEventListener('click', close);
    modalRoot.querySelector('#m-cancel').addEventListener('click', close);
    modalRoot.querySelector('#m-save').addEventListener('click', () => {
      const apiUrl = modalRoot.querySelector('#set-api').value.trim();
      const roomId = modalRoot.querySelector('#set-room').value.trim() || APP_CONFIG.DEFAULT_ROOM_ID;
      const pin = modalRoot.querySelector('#set-pin').value.trim() || APP_CONFIG.DEFAULT_PIN;
      saveRuntimeSettings({ apiUrl, roomId, pin });
      close();
      this.onReloadSettings();
    });
  }

  /**
   * 교사 미니 지우개 보정 모달 (학생이 찍은 3D 공작물의 남은 얼룩 다듬기)
   */
  _openTeacherEraserModal(tree) {
    if (!tree.imageData) return;
    const modalRoot = this.root.querySelector('#teacher-modal-root');
    modalRoot.innerHTML = `
      <div class="fixed inset-0 z-40 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-white/15 rounded-3xl p-5 max-w-md w-full shadow-2xl space-y-3">
          <div class="flex justify-between items-center">
            <h2 class="text-base font-bold text-emerald-300">🧽 지우개 보정 (${this._escapeHtml(tree.name || '트리')})</h2>
            <button id="m-close" class="text-slate-400 hover:text-white text-xl">✕</button>
          </div>
          <p class="text-xs text-slate-300">남아 있는 책상/배경 얼룩을 문질러 지우세요.</p>
          <div class="checker-bg rounded-2xl overflow-hidden flex items-center justify-center p-2">
            <canvas id="t-eraser-canvas" class="touch-canvas max-w-full max-h-[48vh] rounded-xl"></canvas>
          </div>
          <div class="flex items-center gap-3 text-xs">
            <span class="text-slate-300">크기</span>
            <input id="t-brush-size" type="range" min="6" max="36" value="16" class="flex-1" />
            <button id="t-eraser-save" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold">적용 저장</button>
          </div>
        </div>
      </div>
    `;

    const canvas = modalRoot.querySelector('#t-eraser-canvas');
    const img = new Image();
    let srcImgData = null;
    let mask = null;
    let drawing = false;
    let lastPt = null;

    img.onload = () => {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      srcImgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      mask = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0; i < mask.length; i++) {
        mask[i] = srcImgData.data[i * 4 + 3] > 10 ? 255 : 0;
      }
    };
    img.src = tree.imageData;

    const getPt = (ev) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - r.left) / r.width) * canvas.width,
        y: ((ev.clientY - r.top) / r.height) * canvas.height,
      };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      if (!mask) return;
      drawing = true;
      lastPt = getPt(ev);
      const rad = Number(modalRoot.querySelector('#t-brush-size').value);
      applyBrushToMask(mask, canvas.width, canvas.height, lastPt.x, lastPt.y, lastPt.x, lastPt.y, rad, 'erase');
      renderMaskedImage(srcImgData, mask, canvas);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!drawing || !mask) return;
      const pt = getPt(ev);
      const rad = Number(modalRoot.querySelector('#t-brush-size').value);
      applyBrushToMask(mask, canvas.width, canvas.height, lastPt.x, lastPt.y, pt.x, pt.y, rad, 'erase');
      lastPt = pt;
      renderMaskedImage(srcImgData, mask, canvas);
    });
    window.addEventListener('pointerup', () => (drawing = false), { once: false });

    modalRoot.querySelector('#m-close').addEventListener('click', () => (modalRoot.innerHTML = ''));
    modalRoot.querySelector('#t-eraser-save').addEventListener('click', async () => {
      const { dataUrl } = trimAndCompressTree(canvas);
      try {
        const res = await this.api.updateTree({ id: tree.id, imageData: dataUrl });
        if (!res.ok) throw new Error(res.error);
        if (res.tree) {
          this.engine.upsertTrees([res.tree], { animateArrival: false });
          this.knownMap[res.tree.id] = res.tree.updatedAt;
          this.selectedTree = res.tree;
        }
        modalRoot.innerHTML = '';
        this._toast('지우개 보정을 저장했어요 ✨');
      } catch (err) {
        this._toast(`보정 저장 실패: ${err.message}`, true);
      }
    });
  }

  async _handleClearAll() {
    const inputPin = prompt(`방 [${this.settings.roomId}]의 모든 트리를 비우려면 교사 PIN을 입력하세요.`, '');
    if (inputPin === null) return;
    if (inputPin.trim() !== this.settings.pin) {
      this._toast('PIN 번호가 일치하지 않습니다.', true);
      return;
    }
    try {
      const res = await this.api.clearRoom();
      if (!res.ok) throw new Error(res.error);
      this.engine.clearTrees();
      this.knownMap = {};
      this._openMiniEditor(null);
      this._updateTreeCount();
      this._toast('마을을 깨끗하게 비웠어요 🧹');
    } catch (err) {
      this._toast(`비우기 실패: ${err.message}`, true);
    }
  }

  _loadFileAsImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  _toast(msg, isError = false) {
    const root = this.root.querySelector('#teacher-toast-root');
    if (!root) return;
    root.innerHTML = `
      <div class="toast-pop px-4 py-2.5 rounded-full text-sm font-bold shadow-xl border ${
        isError ? 'bg-rose-600/95 border-rose-300/40 text-white' : 'bg-slate-900/90 border-emerald-400/40 text-emerald-200'
      }">${this._escapeHtml(msg)}</div>
    `;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      if (root) root.innerHTML = '';
    }, 2600);
  }

  _escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[m]));
  }

  destroy() {
    clearInterval(this.pollTimer);
    clearTimeout(this._toastTimer);
    soundFX.stopBgm();
    this.engine?.destroy();
    this.api?.destroy();
  }
}
