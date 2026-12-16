/**
 * =========================================================
 * Web Audio API 크리스마스 효과음 & 오르골 BGM 모듈
 * (외부 MP3 파일 없이 브라우저에서 즉시 재생)
 * =========================================================
 */

class ChristmasAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bgmPlaying = false;
    this.bgmTimer = null;
    this.noteIdx = 0;

    // 잔잔한 크리스마스 오르골 멜로디 (주파수 Hz, 길이 박자)
    this.melody = [
      [523.25, 0.5], [659.25, 0.5], [783.99, 0.75], [659.25, 0.25],
      [880.00, 0.5], [783.99, 1.0], [0, 0.5],
      [698.46, 0.5], [659.25, 0.5], [587.33, 0.75], [523.25, 0.25],
      [659.25, 0.5], [523.25, 1.0], [0, 0.5],
      [783.99, 0.5], [880.00, 0.5], [987.77, 0.75], [880.00, 0.25],
      [783.99, 0.5], [659.25, 0.5], [523.25, 1.0],
      [587.33, 0.5], [659.25, 0.5], [587.33, 0.5], [493.88, 0.5],
      [523.25, 1.5], [0, 0.5],
    ];
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** 트리 클릭 시 반짝이는 크리스마스 종소리 아르페지오 */
  playSparkleChime() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [1046.5, 1318.51, 1567.98, 2093.0]; // C6-E6-G6-C7
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);

      gain.gain.setValueAtTime(0.0001, now + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.055 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.6);
    });
  }

  /** 새 트리가 눈밭에 도착했을 때 맑은 환영 효과음 */
  playTreeArrival() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.07);

      gain.gain.setValueAtTime(0.0001, now + i * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.11, now + i * 0.07 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 0.45);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.5);
    });
  }

  /** 부드러운 오르골 BGM 켜기/끄기 */
  toggleBgm() {
    if (this.bgmPlaying) {
      this.stopBgm();
      return false;
    } else {
      this.startBgm();
      return true;
    }
  }

  startBgm() {
    this.ensureContext();
    this.bgmPlaying = true;
    this.muted = false;
    this._scheduleNextNote();
  }

  stopBgm() {
    this.bgmPlaying = false;
    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  _scheduleNextNote() {
    if (!this.bgmPlaying) return;
    const [freq, beats] = this.melody[this.noteIdx % this.melody.length];
    this.noteIdx++;

    if (freq > 0 && !this.muted && this.ctx) {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.035, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + beats * 0.62);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + beats * 0.65);
    }

    this.bgmTimer = setTimeout(() => this._scheduleNextNote(), beats * 520);
  }
}

export const soundFX = new ChristmasAudio();
