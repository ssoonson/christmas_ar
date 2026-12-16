# 🎄 살아 움직이는 크리스마스 트리 마을 (Live AR)

초등학생이 직접 만든 **3D 원뿔형 크리스마스 트리 공작물**을 태블릿으로 촬영하면 배경이 자동 제거되고, **산타 썰매와 눈 덮인 교회가 있는 크리스마스 눈밭** 위에 원하는 위치로 직접 심어 실시간으로 함께 감상하는 **GitHub Pages + Google Sheets 무서버 웹 앱**입니다.

---

## 📁 모듈 폴더 구조 (수정하기 쉬운 순수 ES Modules)

별도의 빌드 과정(`npm build`) 없이 그대로 GitHub Pages에 올려 바로 실행할 수 있도록 기능별로 깔끔하게 분리했습니다.

```text
christmas-tree-live-ar/
├── index.html                 # 메인 진입점 (교사/학생 자동 전환)
├── README.md                  # 5분 배포 및 수정 가이드
├── assets/
│   └── bg-christmas.webp      # 산타 썰매·교회 기본 배경 (1920×1080 WebP)
├── css/
│   └── style.css              # 100dvh 태블릿 최적화 및 버튼 스타일
├── js/
│   ├── config.js              # ⭐ Apps Script URL, 방 코드, 폴링 주기, 눈밭 영역 설정
│   ├── api.js                 # Google Sheets 통신 (CORS 우회, 자동 재시도, 증분 동기화, 데모 모드)
│   ├── audio.js               # Web Audio API 오르골 BGM & 크리스마스 종소리
│   ├── cutout.js              # 3D 공작물 스마트 누끼 (BFS Flood Fill, 스포이드, 지우개, 45KB WebP 압축)
│   ├── canvasEngine.js        # 60fps 캔버스 엔진 (함박눈, 은은한 반짝임, 클릭 시 반짝+살랑, AR 모드)
│   ├── teacherView.js         # 교사 화면 (QR코드, 배경 교체/복원, 미니 편집기, 지우개 보정, 기념사진 PNG)
│   ├── studentView.js         # 학생 태블릿 4단계 (촬영 → 누끼 → 눈밭 직접 드래그 심기 → 라이브 마을 & AR)
│   └── main.js                # URL 파라미터 라우팅 (?mode=student&room=...)
└── apps-script/
    └── Code.gs                # Google Sheets 백엔드 (5대 오류 방지 설계 완비)
```

---

## 🚀 5분 배포 가이드 (Google Sheets + GitHub Pages)

### 1단계: Google Sheets + Apps Script 백엔드 배포 (3분)
> ⚠️ **중요:** 교육청/학교 Google Workspace 계정은 '모든 사용자(익명)' 웹 앱 배포가 차단될 수 있으므로 **개인 구글 계정**으로 진행해 주세요.

1. 개인 구글 계정으로 새 **Google 스프레드시트**를 만듭니다. (탭은 자동 생성되므로 비워두셔도 됩니다.)
2. 상단 메뉴 **[확장 프로그램] → [Apps Script]** 를 엽니다.
3. 기본 코드를 지우고 `apps-script/Code.gs` 파일 내용을 전체 복사해 붙여넣은 뒤 저장(`Ctrl+S`)합니다.
4. 우측 상단 **[배포] → [새 배포]** 클릭 → 유형 선택에서 **[웹 앱]** 선택:
   * **다음 사용자 권한으로 실행:** `나(본인 이메일)`
   * **액세스 권한이 있는 사용자:** `모든 사용자`
5. **[배포]** 클릭 → 권한 승인 후 생성된 **웹 앱 URL**(`https://script.google.com/macros/s/.../exec`)을 복사합니다.

### 2단계: 앱에 Apps Script URL 연결 (30초)
`js/config.js` 파일을 열어 10번째 줄의 `APPS_SCRIPT_URL`에 복사한 주소를 붙여넣습니다.
```js
APPS_SCRIPT_URL: 'https://script.google.com/macros/s/여기에_붙여넣기/exec',
```
*(URL을 비워두면 브라우저 내부에서 즉시 테스트할 수 있는 **데모 모드**로 동작합니다!)*

### 3단계: GitHub Pages 배포 (1분)
1. GitHub에 새 저장소(예: `christmas-tree-ar`)를 만듭니다.
2. 이 폴더 안의 파일들(`index.html`, `assets/`, `css/`, `js/` 등)을 저장소 최상단(root)에 업로드합니다.
3. 저장소 **[Settings] → [Pages]** 에서 Source를 `Deploy from a branch`, Branch를 `main` / `/ (root)`로 저장합니다.
4. 1~2분 뒤 생성되는 `https://아이디.github.io/저장소이름/` 주소로 전자칠판에서 접속 → **[📱 QR 띄우기]** 로 학생들을 초대하세요! *(HTTPS 자동 적용으로 태블릿 카메라 & AR 즉시 작동)*

---

## 🔧 자주 수정하는 포인트 안내

| 바꾸고 싶은 것 | 수정할 파일 | 위치 / 항목 |
| :--- | :--- | :--- |
| 기본 방 코드 / 교사 PIN | `js/config.js` | `DEFAULT_ROOM_ID`, `DEFAULT_PIN` |
| 기본 배경 이미지 교체 | `assets/bg-christmas.webp` | 같은 파일명으로 덮어쓰기 (또는 `config.js`의 `DEFAULT_BG_URL`) |
| 눈밭 배치 가능 높이/원근감 | `js/config.js` | `SNOWFIELD`, `PERSPECTIVE` |
| 함박눈 개수 / 속도 | `js/config.js` | `SNOW.count`, `SNOW.speed` |
| 클릭 시 흔들림·반짝임 시간 | `js/canvasEngine.js` | `triggerSparkle()`의 `2600`(ms) 및 `_drawTree()` |
| 교사/학생 동기화 주기 | `js/config.js` | `POLL_INTERVAL` |
