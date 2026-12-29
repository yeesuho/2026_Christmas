# 2026 Christmas

크리스마스 카드 속으로 떠나는 작은 여행. 미술관에 걸린 카드 한 장을 누르면 그림 속 겨울밤으로 들어가 치즈 고양이와 함께 마을을 돌아다니는 웹 작품입니다.

![미술관 정면](docs/captures/01-museum-front.jpg)

| | |
|---|---|
| ![창턱에 앉아 마을을 내다보는 고양이](docs/captures/44-winter-window.jpg) | ![광장으로 함께 걸어가는 친구 고양이들](docs/captures/37-friends-following.jpg) |
| ![마지막 화차에 올라탄 고양이](docs/captures/40-train-ride.jpg) | ![선물 상자에서 얼굴을 내민 고양이](docs/captures/38-gift-box.jpg) |

## 실행

Node.js 22.12 이상이 필요합니다. (개발은 Node 26에서 했습니다.)

```powershell
npm install
```

```powershell
npm run dev
```

개발 서버는 http://localhost:5188 에서 열립니다. 그 밖의 명령:

| 명령 | 내용 |
|---|---|
| `npm run typecheck` | 타입 검사 |
| `npm test` | 자동 테스트 322개 |
| `npm run build` | 타입 검사 후 `dist/`에 프로덕션 빌드 |
| `npm run preview` | 빌드 결과를 http://localhost:5189 에서 확인 |

`index.html`을 파일로 직접 열면 브라우저 보안 정책 때문에 동작하지 않습니다. 반드시 서버로 여세요.

### 휴대폰에서 열어 보기

휴대폰과 PC를 같은 Wi-Fi에 연결하고 PC에서 차례로 실행합니다.

```powershell
npm run build
```

```powershell
npm run preview -- --host
```

휴대폰 브라우저에 `http://<PC의 IP>:5189`를 입력합니다. PC의 IP는 `ipconfig`를 실행하면 나오는 IPv4 주소입니다.

- `http`로 열어도 소리까지 모두 동작합니다.
- 이 주소는 집 안의 같은 Wi-Fi에서만 열립니다. 다른 사람에게 보내도 열리지 않습니다.
- Windows 방화벽이 물으면 개인 네트워크만 허용하면 됩니다.
- 열면 "로딩 중입니다"와 진행 퍼센트가 나오고, 마을과 소리까지 모두 준비된 뒤에 화면이 열립니다.
- 브라우저는 사용자가 페이지를 한 번 만지기 전까지 소리를 막습니다. 그래서 막혀 있을 때만 로딩이 끝난 뒤 "화면을 터치하면 시작해요."가 나오고, 터치하면 그림과 소리가 함께 시작됩니다. 로딩 중에 이미 터치했거나 브라우저가 소리를 허용하면 이 안내 없이 바로 열립니다.
- iPhone의 벨소리 스위치가 무음이어도 소리가 나도록 했습니다(iOS 17부터는 브라우저의 재생 설정, 그 전에는 무음 파일을 함께 재생). 실제 iPhone에서는 아직 확인하지 않았습니다. 소리를 끄려면 설정의 "전체 소리"를 끕니다.

## 배포

`npm run build`로 만든 `dist/` 폴더 전체를 정적 호스팅에 올리면 됩니다. 서버 코드와 환경 변수는 없습니다.

- 대상 주소는 https://2026christmas.yeesuho.com/ 입니다. 공유 이미지와 canonical이 이 주소를 절대 경로로 가리키므로 도메인 루트에 올려야 하고 HTTPS가 필요합니다.
- `.glb`, `.webp`, `.webmanifest`, `.bin`, `.wasm`이 그대로 내려가는지 확인하세요. `.glb`와 `land.bin`은 미리 gzip으로 묶어 두었고 앱이 직접 풉니다.
- 모델·그림·소리·글꼴의 주소에는 내용 지문(`?v=…`)이 붙어 1년 동안 캐시해도 바뀐 파일은 바로 반영됩니다([tools/vite-versions.ts](tools/vite-versions.ts)). `index.html`만 매번 새로 확인하게 두세요.
- 캐시 규칙은 두 벌입니다. 저장소를 Vercel에 연결하면 루트의 [vercel.json](vercel.json)을, Netlify와 Cloudflare Pages는 빌드에 들어가는 [public/_headers](public/_headers)를 읽습니다. `dist/`만 Vercel에 올릴 때는 같은 내용의 [public/vercel.json](public/vercel.json)이 쓰입니다. GitHub Pages는 둘 다 읽지 않습니다. Vercel에서는 캐시 규칙대로 내려가는 것을 확인했습니다(2026-12-27).
- Vercel 자동 배포를 사용하려면 프로젝트 설정에서 이 저장소를 연결하고 배포 브랜치를 지정하세요.
- 카카오톡 공유 미리보기는 **아직 확인하지 않았습니다.**

올린 뒤 카카오톡에서 확인할 것:

1. 카카오 개발자 사이트의 공유 디버거에 주소를 넣어 제목, 설명, 그림이 나오는지 봅니다. 예전 내용이 나오면 거기서 캐시를 지웁니다.
2. 대화방에서 링크를 눌러 바로 열리는지, 로딩이 끝나고 화면을 터치하면 그림과 함께 소리가 나는지 봅니다.
3. 잘 열리지 않으면 오른쪽 메뉴의 "다른 브라우저로 열기"를 누릅니다. 작품이 열리지 못했을 때 나오는 안내 화면에도 "브라우저에서 열기" 버튼이 있습니다. 두 가지가 모두 되는지 확인하세요.

## 조작

| | PC | 휴대폰·태블릿 |
|---|---|---|
| 미술관 | 끌어서 둘러보기, 카드 클릭 | 끌어서 둘러보기, 카드 탭 |
| 걷기 / 달리기 | WASD·방향키 / Shift | 왼쪽 드래그 조이스틱, 바닥 탭 / 조이스틱을 끝까지 밀기 |
| 점프 | Space | 점프 버튼 |
| 살펴보기 | E 또는 클릭 | 직접 탭, 상황별 버튼 |
| 구르기 / 앉기 | R 누르고 있기 / C | 구르기 버튼 |
| 쓰다듬기 | 고양이 클릭 | 고양이 탭 |
| 시점 바꾸기 | V 또는 설정 | 설정 |

1인칭에서는 보는 쪽으로 걷습니다. A·D나 조이스틱의 좌우로 고개를 돌리고, S로 뒷걸음칩니다. 마을에 있을 때 휴대폰의 뒤로 가기를 누르면 바로 나가지 않고 먼저 물어봅니다.

오른쪽 위 작은 버튼을 누르면 설정이 열립니다. 자동 산책 말고는 고른 값이 그 기기의 브라우저에 저장됩니다.

| 설정 | 항목 |
|---|---|
| 소리 | 전체 소리, 음악(라디오와 마을의 캐럴만 끄고 켬) |
| 시점 | 3인칭, 1인칭 (마을에 있을 때) |
| 산책 | 자동 산책, 별 길잡이(다음 별까지 금빛 화살표로 안내, 찾은 별의 수) (마을에 있을 때) |
| 화면 | 그래픽 품질(자동·낮음·보통·높음·최고), 움직임 줄이기 |
| 그 밖 | 조작 방법, 엔딩 다시 보기(엔딩을 본 뒤), 처음으로 돌아가기, 발견 기록 지우기 |

## 설정 바꾸기

조절값은 모두 [src/config.ts](src/config.ts)에 있습니다.

| 항목 | 위치 |
|---|---|
| 설명판의 작품명·작가명 | `label` (작가명이 비어 있으면 표시하지 않음) |
| 전시실 크기, 벤치, 관람객 수, 액자 비율 | `museum` |
| 포털 시간표 | `portal` |
| 고양이 속도, 점프, 잠드는 시간 | `cat` |
| 3인칭 카메라 거리, 화각, 추적 속도 | `camera` |
| 1인칭 눈높이, 화각, 시점이 바뀌는 시간 | `camera.eyes` |
| 마을 배치 | `world` |
| 품질 단계별 값 | `quality` |

## 에셋 바꾸기

1. 3D 모델: 원본을 `assets/raw/<이름>.glb`에 두고 `node tools/pack.mjs <이름>`(PC용)과 `node tools/lite.mjs <이름>`(휴대폰용 `public/m`)을 실행합니다. 새 이름은 [src/core/order.ts](src/core/order.ts)의 내려받기 목록에도 적습니다.
2. 직접 만든 건물과 소품: `tools/blender/*.py`를 고친 뒤 `& .\tools\blender\run.ps1 world trees`처럼 다시 내보내고 1번을 실행합니다. `run.ps1`이 Blender를 자동으로 찾습니다. 설치 위치를 직접 지정할 때는 `BLENDER` 환경 변수에 실행 파일 경로를 설정하세요.
3. 고양이 뼈대: 고친 뒤 `node tools/cat-skin.mjs`로 가중치를 다시 계산하고 `node tools/pack.mjs cat cat_lo`를 실행합니다.
4. 길과 언덕: `src/world/Terrain.ts`나 `Outland.ts`를 고친 뒤 `node tools/ground.mjs`를 실행합니다. 잊으면 테스트가 알려 줍니다.
5. 소리와 캐럴: `tools/audio/build.py`(효과음)와 `tools/audio/carols.py`(캐럴)를 실행하면 `public/audio`가 다시 만들어집니다. 캐럴에 쓰는 악기 녹음 약 190MB는 `tools/audio/samples.py`가 처음 한 번 내려받습니다. 명령은 각 파일 첫머리에 있습니다.
6. 카드: `references/original.png`를 바꾼 뒤 `tools/images/card.py`를 실행하면 카드, 글자 없는 판, 고양이 없는 판, 공유 이미지, 파비콘이 다시 만들어집니다. 이어서 `node tools/lite.mjs card card-notext card-nocat`으로 휴대폰용을 만듭니다.
7. 화면 글꼴: 새 한글 문구를 넣었으면 `tools/fonts/subset.py`를 실행합니다. 빠진 글자가 있으면 테스트가 알려 줍니다.

## 점검 도구

빌드한 뒤에 실행합니다. 둘 다 PC에서 흉내 내는 것이라 실제 휴대폰을 대신하지는 못합니다.

| 명령 | 내용 |
|---|---|
| `node tools/dev/phone.mjs iphone-kakao lte 4` | 휴대폰 크기의 화면, 느린 인터넷, 4배 느린 프로세서로 열어 걸린 시간과 프레임을 잽니다 |
| `node tools/dev/webkit.mjs` | iPhone 브라우저와 같은 엔진(WebKit)으로 처음부터 걸어 보며 화면 회전, 두 손가락, 앱 전환을 점검합니다. 처음 한 번 필요한 설치는 파일 첫머리에 있습니다 |

## 폴더

- `references/` 원본 이미지와 영상. 수정하지 않았고 저장소와 빌드에 포함되지 않습니다.
- `src/` 앱 코드. `src/dev/`, `lab.html`, `world.html`은 개발용이라 빌드에 포함되지 않습니다.
- `public/` 그대로 배포되는 파일. `public/m/`은 품질이 보통이나 낮음일 때(휴대폰 기본값) 받는 작은 사본입니다.
- `assets/raw/` 압축 전 모델, `assets/audio/raw/` 녹음 원본, `tools/` 제작 스크립트, `docs/captures/` 마지막 모습의 화면 캡처.

## 문서

[ART_DIRECTION](ART_DIRECTION.md) · [ASSET_MANIFEST](ASSET_MANIFEST.md) · [WORLD_DESIGN](WORLD_DESIGN.md) · [DEVELOPMENT_PLAN](DEVELOPMENT_PLAN.md) · [PROGRESS](PROGRESS.md) · [PERFORMANCE_REPORT](PERFORMANCE_REPORT.md)
