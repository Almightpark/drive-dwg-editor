# Drive DWG Editor 설정 가이드

이 앱은 서버가 없는 정적 웹앱입니다. 아래 순서대로 하면 Google Drive에서 `.dwg` / `.dxf` 파일을 마우스 오른쪽 버튼으로 눌렀을 때 **연결 앱 → Drive DWG Editor** 가 나타납니다.

순서: **① 배포(호스팅 주소 확보) → ② Google Cloud 설정 → ③ 클라이언트 ID 넣고 다시 배포 → ④ 한 번 로그인해서 앱 설치**

> 아래에서 `https://<계정>.github.io/<저장소>/` 는 실제 배포 주소로 바꿔 쓰세요. 주소 끝의 `/` 까지 정확히 맞춰야 합니다.

---

## 1. GitHub Pages에 배포하기

이 폴더(`package.json`이 있는 폴더)를 GitHub 저장소의 최상위로 올린다고 가정합니다.

### 방법 A — GitHub Actions (권장, 이미 들어 있음)

1. GitHub에서 새 저장소를 만들고 이 폴더 내용을 `main` 브랜치에 push 합니다.
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 바꿉니다.
3. `main` 에 push 할 때마다 `.github/workflows/pages.yml` 이 `npm ci && npm run build` 를 실행하고 `dist/` 를 배포합니다.
4. **Actions** 탭에서 실행이 끝나면 `https://<계정>.github.io/<저장소>/` 로 접속해 확인합니다.

### 방법 B — 직접 올리기

```bash
npm install
npm run build          # dist/ 폴더 생성
npx gh-pages -d dist   # gh-pages 브랜치로 dist/ 업로드
```
그다음 **Settings → Pages → Source: Deploy from a branch → gh-pages / (root)** 를 선택합니다.

> 빌드 결과는 상대 경로(`./`)를 쓰므로 하위 경로(`/<저장소>/`)에서도 그대로 동작합니다. 절대 경로가 필요하면 `BASE_PATH=/<저장소>/ npm run build` 로 빌드하세요.
> `.wasm` 파일(DWG 엔진, 약 8MB)도 `dist/assets/` 에 함께 올라가야 합니다.

---

## 2. Google Cloud 설정

### 2-1. 프로젝트 만들기
1. <https://console.cloud.google.com/> 접속 → 상단 프로젝트 선택 메뉴 → **새 프로젝트**.
2. 이름(예: `drive-dwg-editor`)을 입력하고 **만들기** → 만든 프로젝트가 선택되어 있는지 확인합니다.

### 2-2. Google Drive API 사용 설정
1. **API 및 서비스 → 라이브러리** 에서 `Google Drive API` 검색.
2. **사용** 을 누릅니다.

### 2-3. OAuth 동의 화면
1. **API 및 서비스 → OAuth 동의 화면** (새 콘솔에서는 **Google 인증 플랫폼 → 브랜딩 / 대상 / 데이터 액세스**).
2. **User Type: 외부(External)** → 만들기.
3. 앱 이름 `Drive DWG Editor`, 사용자 지원 이메일, 개발자 연락처 이메일을 입력합니다. (앱 로고는 선택 사항이며, 올리면 Google 검토가 필요해질 수 있으니 테스트 단계에서는 비워 두세요.)
4. **범위(데이터 액세스) → 범위 추가** 에서 아래 두 개를 추가합니다 (목록에 없으면 "직접 범위 추가"에 붙여넣기):
   - `https://www.googleapis.com/auth/drive.file`
   - `https://www.googleapis.com/auth/drive.install`
5. **게시 상태: 테스트(Testing)** 로 둡니다.
6. **테스트 사용자(대상 → 테스트 사용자) → 사용자 추가** 에 이 앱을 쓸 본인 Google 계정 이메일을 넣고 저장합니다. 테스트 사용자로 등록된 계정만 로그인할 수 있습니다.

### 2-4. OAuth 클라이언트 ID 만들기
1. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**.
2. **애플리케이션 유형: 웹 애플리케이션**.
3. **승인된 JavaScript 원본** 에 호스팅 **원본**을 추가합니다. 경로 없이 도메인까지만 씁니다.
   - 예: `https://<계정>.github.io`
4. 승인된 리디렉션 URI는 비워 둡니다 (이 앱은 팝업 방식 토큰을 사용).
5. **만들기** → 표시되는 **클라이언트 ID** (`....apps.googleusercontent.com`) 를 복사합니다.
6. 앞쪽 숫자 부분(프로젝트 번호와 같은 값, 예: `123456789012`)도 메모해 둡니다.

### 2-5. Drive UI 통합 (연결 앱 등록)
1. **API 및 서비스 → 사용 설정된 API 및 서비스 → Google Drive API → "Drive UI 통합(Drive UI Integration)" 탭**.
2. 다음과 같이 입력합니다.

| 항목 | 값 |
|---|---|
| 애플리케이션 이름 | `Drive DWG Editor` |
| 짧은 설명 / 긴 설명 | 예: `브라우저에서 DWG·DXF 도면을 보고 편집합니다.` |
| 애플리케이션 아이콘 | 이 저장소의 `public/icons/icon-32.png`, `icon-128.png`, `icon-256.png` 업로드 (요구 크기 칸에 맞춰 올리기) |
| 문서 아이콘 (선택) | 같은 아이콘 사용 가능 |
| **열기 URL (Open URL)** | `https://<계정>.github.io/<저장소>/` (호스팅 주소 그대로) |
| **기본 파일 확장자** | `dwg`, `dxf` |
| **기본 MIME 유형** | `image/vnd.dwg`, `application/acad`, `image/x-dwg`, `application/dxf`, `image/vnd.dxf` |
| 보조 MIME 유형 / 확장자 | 비워 둠 |
| **가져오기(Importing)** | **체크 해제** |
| 파일 만들기(Creating files) | 선택 사항. 켜면 "새 파일 만들기 URL"에도 같은 호스팅 주소를 넣으세요 (Drive의 **새로 만들기 → 더보기** 에서 빈 도면을 만들 수 있음). |
| 공유 드라이브 지원 | 선택 사항 (켜도 됨, 앱은 `supportsAllDrives=true` 로 요청함) |
| "OAuth 동의 화면 자동 표시" 같은 인증 옵션 | **체크 해제** (앱이 직접 로그인 버튼을 띄움) |

3. **제출(Submit)** / 저장을 누릅니다.

> Drive는 파일을 열 때 `열기 URL?state={...}` 형태로 앱을 호출합니다. 앱은 `state` 값에서 파일 ID를 읽고, 사용자가 **Google 계정으로 열기** 버튼을 누르면 파일을 내려받아 표시합니다.

---

## 3. 클라이언트 ID 넣고 다시 배포

1. `src/config.ts` 를 열어 값을 바꿉니다.
   ```ts
   export const GOOGLE_CLIENT_ID = '123456789012-abc...apps.googleusercontent.com';
   ```
2. 커밋 후 push (방법 A) 또는 `npm run build` 후 다시 업로드 (방법 B).

클라이언트 ID는 공개되어도 되는 값입니다 (비밀번호 아님). **클라이언트 보안 비밀(secret)은 이 앱에 넣지 마세요.**

---

## 4. 한 번 로그인해서 앱 설치하기

1. 테스트 사용자로 등록한 계정으로 브라우저에서 호스팅 주소 `https://<계정>.github.io/<저장소>/` 를 엽니다.
2. 상단의 **Google 로그인** 을 누릅니다.
3. "Google에서 확인하지 않은 앱" 경고가 나오면 **고급 → Drive DWG Editor(으)로 이동** 을 누릅니다 (테스트 상태 앱에서 정상적인 화면입니다).
4. 권한 화면에서 **Drive 파일 접근(이 앱으로 연 파일만)** 과 **Google Drive에 앱 연결** 을 모두 허용합니다. 이때 `drive.install` 권한으로 앱이 내 Drive에 설치됩니다.
5. Google Drive(<https://drive.google.com>)를 새로고침합니다. `.dwg` 또는 `.dxf` 파일을 마우스 오른쪽 버튼으로 누르고 **연결 앱 → Drive DWG Editor** 를 선택합니다.
   - 처음에는 목록에 나타나기까지 몇 분 걸릴 수 있습니다.
   - Drive **설정(⚙) → 앱 관리** 에서 설치되었는지 확인할 수 있습니다.
6. 앱이 열리면 **Google 계정으로 열기** 를 눌러 도면을 불러옵니다.

### 저장 동작
- **Drive에 DXF 사본 저장**: 원본과 같은 폴더에 `원래이름_편집본.dxf` 새 파일을 만듭니다. 원본은 절대 바뀌지 않습니다.
- **DWG 덮어쓰기는 지원하지 않습니다.** 브라우저용 LibreDWG 엔진(@mlightcad/libredwg-web)이 DWG 쓰기 기능을 제공하지 않기 때문입니다. 화면 상단에도 "DWG 저장 미지원"으로 표시됩니다.
- **DXF 다운로드**: 로그인 없이 내 컴퓨터로 내려받습니다.

---

## 문제 해결

| 증상 | 원인과 해결 |
|---|---|
| "OAuth 클라이언트 ID가 설정되지 않았습니다" | 3단계를 하지 않았거나 다시 배포하지 않음. |
| 로그인 팝업에 `origin_mismatch` / `redirect_uri_mismatch` | 2-4의 **승인된 JavaScript 원본**이 실제 주소와 다름 (`https://`, 경로 없음 확인). |
| `access_denied` / 앱이 확인되지 않음 | 로그인한 계정이 테스트 사용자 목록에 없음 (2-3의 6번). |
| "이 파일에 접근할 권한이 없습니다 (403)" | Drive의 **연결 앱**으로 연 파일만 `drive.file` 권한으로 읽을 수 있습니다. Drive에서 다시 연결 앱으로 여세요. Drive API를 사용 설정하지 않은 경우에도 403이 납니다(2-2). |
| "파일을 찾을 수 없습니다 (404)" | 파일이 삭제되었거나, Drive에서 사용한 계정과 앱에 로그인한 계정이 다름. |
| 연결 앱 목록에 안 보임 | 4단계 로그인을 하지 않았거나, Drive UI 통합의 확장자/MIME 설정 오류, 또는 반영 대기 중. |
| 로그인 팝업이 안 뜸 | 브라우저 팝업 차단 해제. |
