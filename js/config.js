/**
 * =========================================================
 * ⭐ 핵심 설정 파일 (수업 전 여기만 수정하면 됩니다!)
 * =========================================================
 */

export const APP_CONFIG = {
  // 1. Google Apps Script 웹 앱 배포 URL (비워두면 '데모 모드'로 즉시 체험 가능)
  //    예: 'https://script.google.com/macros/s/AKfycb.../exec'
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzCWbOE5hNjyUm69ChcHZ7kAbZkB8bT5XzE4MtX_9BN8HrEZZfJLBeEhLOV2IAmsU5s/exec',

  // 2. 기본 학급 방 코드 및 교사 관리 PIN (4자리)
  DEFAULT_ROOM_ID: 'xmas-2026',
  DEFAULT_PIN: '1234',

  // 3. 기본 내장 배경 이미지 경로 (산타 썰매 + 교회 일러스트)
  DEFAULT_BG_URL: './assets/bg-christmas.webp',

  // 4. 폴링 동기화 주기 (ms) — Apps Script 동시 실행 한도 방어 설계
  POLL_INTERVAL: {
    teacher: 4500,     // 교사 PC / 전자칠판: 4.5초
    studentMin: 15000, // 학생 태블릿: 15~20초 무작위 분산 지연
    studentMax: 20000,
  },

  // 5. 눈밭 배치 허용 영역 (정규화 좌표 0.0 ~ 1.0)
  //    하늘(0.0~0.44)에는 트리가 올라가지 않고 하얀 눈밭 위에만 심어집니다.
  SNOWFIELD: {
    minX: 0.05,
    maxX: 0.95,
    minY: 0.45,
    maxY: 0.93,
  },

  // 6. 원근감 자동 크기 배율 (멀리 있는 트리 = 작게, 앞쪽 트리 = 크게)
  PERSPECTIVE: {
    minScale: 0.50, // 눈밭 가장 뒤쪽(교회/오두막 근처)
    maxScale: 1.28, // 눈밭 가장 앞쪽
  },

  // 7. Google Sheets 1셀 50,000자 제한 방어 기준
  IMAGE_LIMITS: {
    treeMaxPx: 350,
    treeMaxChars: 45000,
    bgMaxWidth: 1920,
    bgMaxHeight: 1080,
    bgChunkSize: 45000,
    bgMaxChunks: 12,
  },

  // 8. 함박눈 파티클 기본 설정
  SNOW: {
    count: 95,
    speed: 1.0,
  },
};

const STORAGE_KEYS = {
  API_URL: 'xmas_ar_api_url',
  ROOM_ID: 'xmas_ar_room_id',
  PIN: 'xmas_ar_pin',
  MY_TREES: 'xmas_ar_my_tree_ids',
};

/**
 * URL 쿼리 파라미터 및 localStorage에서 실행 설정을 읽어옵니다.
 */
export function loadRuntimeSettings() {
  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get('mode');
  const roomParam = params.get('room');
  const apiParam = params.get('api');

  const apiUrl = (
    apiParam ||
    APP_CONFIG.APPS_SCRIPT_URL ||
    localStorage.getItem(STORAGE_KEYS.API_URL) ||
    ''
  ).trim();

  const roomId = (
    roomParam ||
    localStorage.getItem(STORAGE_KEYS.ROOM_ID) ||
    APP_CONFIG.DEFAULT_ROOM_ID
  ).trim();

  const pin = (
    localStorage.getItem(STORAGE_KEYS.PIN) ||
    APP_CONFIG.DEFAULT_PIN
  ).trim();

  return {
    mode: modeParam === 'student' ? 'student' : 'teacher',
    apiUrl,
    roomId,
    pin,
    isDemo: !apiUrl,
  };
}

export function saveRuntimeSettings({ apiUrl, roomId, pin }) {
  if (typeof apiUrl === 'string') {
    if (apiUrl.trim()) localStorage.setItem(STORAGE_KEYS.API_URL, apiUrl.trim());
    else localStorage.removeItem(STORAGE_KEYS.API_URL);
  }
  if (typeof roomId === 'string' && roomId.trim()) {
    localStorage.setItem(STORAGE_KEYS.ROOM_ID, roomId.trim());
  }
  if (typeof pin === 'string' && pin.trim()) {
    localStorage.setItem(STORAGE_KEYS.PIN, pin.trim());
  }
}

export function getMyTreeIds() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.MY_TREES) || '[]');
  } catch {
    return [];
  }
}

export function rememberMyTreeId(id) {
  const list = getMyTreeIds();
  if (!list.includes(id)) {
    list.push(id);
    localStorage.setItem(STORAGE_KEYS.MY_TREES, JSON.stringify(list.slice(-20)));
  }
}

/**
 * 눈밭 좌표 (x, y)를 허용 범위 안으로 제한합니다.
 */
export function clampToSnowfield(x, y) {
  const { minX, maxX, minY, maxY } = APP_CONFIG.SNOWFIELD;
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}

/**
 * y 위치에 따른 원근감 배율을 계산합니다.
 */
export function getPerspectiveScale(y) {
  const { minY, maxY } = APP_CONFIG.SNOWFIELD;
  const { minScale, maxScale } = APP_CONFIG.PERSPECTIVE;
  const t = Math.min(1, Math.max(0, (y - minY) / (maxY - minY)));
  return minScale + (maxScale - minScale) * t;
}
