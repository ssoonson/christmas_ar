/**
 * =========================================================
 * Google Sheets Apps Script 통신 & 데모 로컬 저장소 어댑터
 * - CORS 우회: text/plain;charset=utf-8 POST 전송
 * - 동시 제출 충돌 자동 재시도 (최대 3회)
 * - 증분 동기화 (변경된 트리·배경만 수신)
 * - API URL 미설정 시 데모 모드 (localStorage + BroadcastChannel)
 * =========================================================
 */

import { generateSample3DConeTree, trimAndCompressTree } from './cutout.js';

const DEMO_CHANNEL_NAME = 'xmas_tree_live_ar_sync';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export class VillageApiClient {
  constructor({ apiUrl, roomId, pin }) {
    this.apiUrl = (apiUrl || '').trim();
    this.roomId = (roomId || 'xmas-2026').trim();
    this.pin = (pin || '1234').trim();
    this.channel = null;

    if (this.isDemo() && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(DEMO_CHANNEL_NAME);
    }
  }

  isDemo() {
    return !this.apiUrl;
  }

  onDemoUpdate(callback) {
    if (this.channel) {
      this.channel.onmessage = (ev) => {
        if (ev.data && ev.data.roomId === this.roomId) {
          callback(ev.data);
        }
      };
    }
  }

  destroy() {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
  }

  /* ------------------- Demo LocalStorage Helpers ------------------- */

  _demoKey() {
    return `xmas_ar_demo_room_${this.roomId}`;
  }

  _loadDemoState() {
    const raw = localStorage.getItem(this._demoKey());
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch {}
    }
    // 최초 데모 접속 시 3D 원뿔 샘플 트리 3그루 자동 배치
    const samples = [
      { id: 'demo_1', name: '민수', x: 0.24, y: 0.63, scale: 1.0, rotation: 0, variant: 0 },
      { id: 'demo_2', name: '지우', x: 0.52, y: 0.55, scale: 1.0, rotation: 0, variant: 1 },
      { id: 'demo_3', name: '서연', x: 0.76, y: 0.76, scale: 1.0, rotation: 0, variant: 2 },
    ];
    const now = Math.floor(Date.now() / 1000);
    const trees = {};
    samples.forEach((s) => {
      const c = generateSample3DConeTree(s.variant, false);
      const { dataUrl } = trimAndCompressTree(c, 320, 42000);
      trees[s.id] = {
        id: s.id,
        roomId: this.roomId,
        name: s.name,
        x: s.x,
        y: s.y,
        scale: s.scale,
        rotation: s.rotation,
        imageData: dataUrl,
        status: 'active',
        updatedAt: now,
      };
    });
    const initState = { bgVersion: 1, bgPreset: 'default', bgData: null, trees };
    this._saveDemoState(initState, false);
    return initState;
  }

  _saveDemoState(state, notify = true) {
    try {
      localStorage.setItem(this._demoKey(), JSON.stringify(state));
    } catch (err) {
      console.warn('데모 로컬스토리지 용량 한도 초과:', err);
    }
    if (notify && this.channel) {
      this.channel.postMessage({ roomId: this.roomId, ts: Date.now() });
    }
  }

  /* ------------------- Live Apps Script Fetch Helpers ------------------- */

  async _postLive(body, maxRetries = 3) {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(this.apiUrl, {
          method: 'POST',
          // CORS 사전 검사(OPTIONS) 우회를 위해 text/plain 고정
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json && json.error === 'SERVER_BUSY_RETRY' && attempt < maxRetries) {
          await sleep(750 * attempt);
          continue;
        }
        return json;
      } catch (err) {
        lastErr = err;
        if (attempt < maxRetries) {
          await sleep(800 * attempt);
        }
      }
    }
    throw lastErr || new Error('네트워크 요청에 실패했습니다.');
  }

  /* ------------------- Public API Methods ------------------- */

  async initRoom() {
    if (this.isDemo()) {
      this._loadDemoState();
      return { ok: true, demo: true };
    }
    return this._postLive({ action: 'initRoom', roomId: this.roomId, pin: this.pin }, 2);
  }

  async sync(knownMap = {}, clientBgVersion = 0) {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      const upsert = [];
      const deletedIds = [];

      Object.values(state.trees).forEach((t) => {
        if (!knownMap[t.id] || knownMap[t.id] < t.updatedAt) {
          upsert.push(t);
        }
      });
      Object.keys(knownMap).forEach((cid) => {
        if (!state.trees[cid]) deletedIds.push(cid);
      });

      const bgChanged = state.bgVersion !== clientBgVersion;
      return {
        ok: true,
        bgVersion: state.bgVersion,
        bgPreset: state.bgPreset,
        bgChanged,
        bgData: bgChanged ? state.bgData : null,
        upsert,
        deletedIds,
        totalCount: Object.keys(state.trees).length,
      };
    }

    const knownStr = Object.entries(knownMap)
      .map(([id, ts]) => `${id}:${ts}`)
      .join(',');

    // 트리가 매우 많아 URL이 길어질 경우 POST sync로 자동 전환
    if (knownStr.length > 1400) {
      return this._postLive({
        action: 'sync',
        roomId: this.roomId,
        bgVersion: clientBgVersion,
        known: knownStr,
      }, 2);
    }

    const url = new URL(this.apiUrl);
    url.searchParams.set('action', 'sync');
    url.searchParams.set('roomId', this.roomId);
    url.searchParams.set('bgVersion', String(clientBgVersion));
    if (knownStr) url.searchParams.set('known', knownStr);

    const res = await fetch(url.toString(), { method: 'GET' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async addTree({ name, x, y, scale = 1.0, rotation = 0, imageData }) {
    const id = `tr_${Math.random().toString(36).slice(2, 10)}`;
    if (this.isDemo()) {
      const state = this._loadDemoState();
      const tree = {
        id,
        roomId: this.roomId,
        name: (name || '').slice(0, 20),
        x, y, scale, rotation, imageData,
        status: 'active',
        updatedAt: Math.floor(Date.now() / 1000),
      };
      state.trees[id] = tree;
      this._saveDemoState(state);
      return { ok: true, tree };
    }
    return this._postLive({
      action: 'addTree',
      roomId: this.roomId,
      id, name, x, y, scale, rotation, imageData,
    }, 3);
  }

  async moveTree(id, x, y) {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      if (!state.trees[id]) return { ok: false, error: 'NOT_FOUND' };
      state.trees[id].x = x;
      state.trees[id].y = y;
      state.trees[id].updatedAt = Math.floor(Date.now() / 1000);
      this._saveDemoState(state);
      return { ok: true, tree: state.trees[id] };
    }
    return this._postLive({ action: 'moveTree', roomId: this.roomId, id, x, y }, 3);
  }

  async updateTree({ id, name, x, y, scale, rotation, imageData }) {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      const t = state.trees[id];
      if (!t) return { ok: false, error: 'NOT_FOUND' };
      if (name !== undefined) t.name = name;
      if (x !== undefined) t.x = x;
      if (y !== undefined) t.y = y;
      if (scale !== undefined) t.scale = scale;
      if (rotation !== undefined) t.rotation = rotation;
      if (imageData !== undefined) t.imageData = imageData;
      t.updatedAt = Math.floor(Date.now() / 1000);
      this._saveDemoState(state);
      return { ok: true, tree: t };
    }
    return this._postLive({
      action: 'updateTree',
      roomId: this.roomId,
      pin: this.pin,
      id, name, x, y, scale, rotation, imageData,
    }, 3);
  }

  async deleteTree(id) {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      delete state.trees[id];
      this._saveDemoState(state);
      return { ok: true };
    }
    return this._postLive({ action: 'deleteTree', roomId: this.roomId, pin: this.pin, id }, 3);
  }

  async clearRoom() {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      state.trees = {};
      this._saveDemoState(state);
      return { ok: true };
    }
    return this._postLive({ action: 'clearRoom', roomId: this.roomId, pin: this.pin }, 3);
  }

  async updateBackground(bgData) {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      state.bgVersion += 1;
      state.bgPreset = 'custom';
      state.bgData = bgData;
      this._saveDemoState(state);
      return { ok: true, bgVersion: state.bgVersion };
    }
    return this._postLive({
      action: 'updateBg',
      roomId: this.roomId,
      pin: this.pin,
      bgData,
    }, 2);
  }

  async resetBackground() {
    if (this.isDemo()) {
      const state = this._loadDemoState();
      state.bgVersion += 1;
      state.bgPreset = 'default';
      state.bgData = null;
      this._saveDemoState(state);
      return { ok: true, bgVersion: state.bgVersion };
    }
    return this._postLive({
      action: 'resetBg',
      roomId: this.roomId,
      pin: this.pin,
    }, 2);
  }
}
