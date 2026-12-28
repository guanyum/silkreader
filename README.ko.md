# Silk Reader

**정보의 벽 너머로, 비단결처럼 부드럽게.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · **[한국어](README.ko.md)** · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader는 직접 설치하고 운영하는 리더입니다. X 작성자, YouTube 채널, 샤오위저우 팟캐스트를 구독하면 Silk가 정기적으로 새 콘텐츠를 확인합니다.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ 영어 데모 보기 · 2분](assets/demo.en.mp4)

- **점수가 높은 글부터 읽기.** 최근 24시간 동안 올라온 글 중 아직 읽지 않았고 6~10점인 글만 골라 점수가 높은 순으로 읽어 보세요. 본 글은 자동으로 읽음 처리되어 같은 글을 다시 읽는 일이 줄어듭니다.
- **카테고리별로 골라 보기.** 출퇴근길에는 ‘AI’에서 X의 최신 소식을 확인하고, 운동할 때는 ‘금융’으로 바꿔 YouTube의 긴 동영상을 시청하세요.
- **토론 따라가기.** ‘인용’으로 전환하면 원글과 후속 글을 함께 읽을 수 있습니다. 외국어 글은 그 자리에서 번역하고 궁금한 점은 AI에 물어보세요.
- **즐겨찾기와 나중에 읽기.** 지금 볼 시간이 없는 동영상은 ‘나중에 읽기’에 저장하세요. 즐겨찾기에 추가한 글은 키워드로 다시 찾을 수 있습니다.

**화면 언어와 번역 대상 언어는 각각 15개 언어 중에서 선택할 수 있습니다.** 처음 설치할 때는 브라우저 언어를 따르며, 지원하지 않는 언어라면 영어를 사용합니다. 나중에 ‘설정 → 시스템’에서 각각 변경할 수 있습니다.

<details>
<summary>지원 언어 모두 보기</summary>

중국어 간체, 영어, 일본어, 한국어, 프랑스어, 독일어, 스페인어, 포르투갈어, 아랍어, 페르시아어, 튀르키예어, 힌디어, 인도네시아어, 베트남어, 태국어.

</details>

![데스크톱 타임라인. 읽음 여부, 점수, 날짜별로 필터링하고 왼쪽에서 카테고리를 바꿀 수 있습니다.](assets/desktop.en.png)

<details>
<summary>모바일 타임라인 보기(두 화면 모두 예시 데이터 사용)</summary>

<img src="assets/mobile.en.png" width="340" alt="한 열로 표시되는 모바일 타임라인과 카테고리 필터">

</details>

## 시스템 구성

![X, YouTube, 샤오위저우 수집기가 각각 새 콘텐츠를 Silk Server에 보내면 브라우저의 한 타임라인에 모입니다. 수집기와 서버는 같은 기기, 서로 다른 기기 또는 서로 다른 지역에서 실행할 수 있습니다.](assets/architecture.svg)

수집기는 각 플랫폼에서 새 콘텐츠를 확인하고 서버는 콘텐츠와 읽음 상태를 SQLite에 저장합니다. 분류, 점수 평가, 번역, 질의응답에 사용할 모델을 개별 지정할 수 있습니다. 동영상이나 오디오를 재생하면 브라우저가 미디어 서비스에 접속합니다.

## 설치

먼저 **Server(서버)** 를 실행한 뒤 브라우저에서 인스턴스를 만들고 설정 파일을 다운로드합니다. 마지막으로 이 파일을 사용해 **Collector(수집기)** 를 실행합니다. 플랫폼 하나만 연결해도 읽기를 시작할 수 있습니다.

![Server를 실행한 뒤 설정 마법사에서 모델을 연결하고 카테고리를 확인한 다음 인스턴스를 추가합니다. 같은 기기나 다른 기기에서 수집기를 실행하고 온라인 상태가 되면 구독을 추가해 첫 수집을 시작합니다.](assets/install.svg)

Node.js 24와 POSIX 호환 셸을 준비하세요. 모델은 ChatGPT 구독, OpenAI 공식 API 또는 DeepSeek 공식 API를 통해 연결할 수 있습니다. 플랫폼과 모델 서비스 이용 시 요금이 발생할 수 있습니다. 설치 전에 ‘데이터 이용과 개인정보 보호’ 항목과 [개인정보 보호 안내](PRIVACY.md)를 읽어 주세요.

<details>
<summary>코딩 도우미에게 설치를 맡기려면 아래 내용을 복사하세요</summary>

> https://github.com/guanyum/silkreader 의 Releases 페이지에서 Silk Reader 정식 배포 패키지를 다운로드하고 SHA-256을 확인해 주세요. 정식 배포 패키지가 없으면 중단하고 알려 주세요. 기존 데이터를 보존하고 로컬에서만 Server를 실행해 주세요. 초기 설정 주소를 알려 주고 제가 모델을 검증하고 카테고리를 확인한 다음 인스턴스를 생성하고 설정 파일을 다운로드할 때까지 기다려 주세요. 그 후 제가 선택한 기기에서 수집기를 실행하고 인스턴스의 온라인 상태와 첫 수집 결과를 확인해 주세요. 키와 인증 정보는 제가 직접 입력하겠습니다.

</details>

### 먼저 Server 실행하기

[Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz) 파일을 다운로드하고 [릴리스 페이지](https://github.com/guanyum/silkreader/releases)에 게시된 SHA-256과 대조합니다. 배포 패키지에는 수집기 3개와 실행에 필요한 의존성이 포함되어 있습니다.

다운로드 디렉터리에서 다음 명령을 실행합니다.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

터미널을 실행한 채 같은 기기의 브라우저에서 터미널에 표시된 주소를 엽니다. 기본 주소는 `http://127.0.0.1:3000`입니다. 초기 설정 마법사에는 로그인 보호가 없으므로 인터넷에 직접 노출하지 마세요.

### 1단계 · AI 모델 연결

화면 언어와 번역 대상 언어를 각각 선택합니다. ChatGPT 구독을 사용한다면 안내에 따라 권한을 부여하고 콜백 URL 전체를 붙여 넣습니다. OpenAI 또는 DeepSeek 공식 API를 사용한다면 해당 API 키를 입력합니다. ‘연결 확인’을 클릭합니다.

<img src="assets/setup.png" width="350" alt="Silk Reader를 처음 열면 나타나는 4단계 설정 마법사. 1단계에서 언어와 AI 모델을 선택합니다.">

### 2단계 · 읽기 카테고리 확인

추천 카테고리를 그대로 쓰거나 이름과 순서를 바꾸고 추가 또는 삭제할 수 있습니다. 예를 들어 ‘투자’를 ‘금융’으로 바꿔 보세요. ‘카테고리 확인’을 클릭합니다.

### 3단계 · 첫 소스 구독

**먼저 인스턴스를 만듭니다.** ‘인스턴스 추가’를 클릭하고 플랫폼과 설치 위치를 선택한 뒤 수집기에서 접속 가능한 Server 주소를 입력합니다.

- **A · 서버와 같은 장치** 터미널에 표시된 로컬 주소를 입력합니다.
- **B · 다른 장치** 먼저 내부망 또는 VPN을 통해 Server에 접근할 수 있도록 접속 범위가 제한된 HTTPS 엔드포인트를 구성합니다. 그런 다음 수집기에서 접속 가능한 HTTPS 주소를 입력합니다. X 수집기를 사용하려면 WebSocket(WSS)도 지원해야 합니다.

<img src="assets/instance.png" width="350" alt="YouTube 인스턴스를 추가할 때 서버와 같은 기기나 다른 기기를 선택하고 Server 주소를 입력합니다.">

‘인스턴스 생성 및 설정 받기’ → ‘인스턴스 설정 파일 다운로드’를 클릭합니다. 각 인스턴스는 별도의 설정 파일을 사용합니다. 파일에 있는 서비스 주소와 토큰을 유지하고 선택한 플랫폼에 필요한 설정을 추가합니다.

| 플랫폼 | 실행 전 준비 |
| --- | --- |
| X | 다운로드한 설정을 그대로 두고 인스턴스가 온라인 상태가 된 후 권한을 부여합니다. |
| YouTube | `COLLECTOR_YOUTUBE_API_KEY`를 입력합니다. 계정 구독을 동기화하려면 [읽기 전용 권한](YOUTUBE.md)도 필요합니다. Python 3를 설치하면 Shorts를 구분하는 데 도움이 됩니다. |
| 샤오위저우 | 프로그램을 직접 추가할 때는 로그인이 필요 없습니다. QR 코드를 스캔해 구독을 동기화하려면 `COLLECTOR_XYZ_CHROMIUM_PATH` 줄 맨 앞의 `#`을 제거하고 Chrome 또는 Chromium 실행 파일 경로를 입력합니다. |

**이제 수집기를 실행합니다.** 설치 위치에 따라 A 또는 B를 선택합니다. 아래 예시는 YouTube 기준입니다. `silk-youtube-api-4.env`를 실제로 다운로드한 파일 이름으로 바꾸고 플랫폼에 맞는 디렉터리를 사용하세요.

| 플랫폼 | A · 같은 기기에서 사용할 설정 파일 이름 | B · 수집기 기기의 디렉터리 |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| 샤오위저우 | `xyz.env` | `collector-xyz/` |

#### A · 서버와 같은 장치

시작 스크립트는 플랫폼마다 로컬 설정 파일을 하나씩 읽습니다. 터미널을 하나 더 열고 A열의 파일 이름을 사용하세요. Server를 시작할 때 `SILK_DATA_DIR`를 설정했다면 새 터미널에서도 같은 절대 경로를 지정하세요. `EEXIST`가 표시되면 기존 파일은 그대로 유지됩니다. 어느 인스턴스의 설정인지 확인한 뒤 계속하세요.

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

Server를 실행 중인 터미널에서 Ctrl+C를 누르고 `./start.sh`를 다시 실행한 뒤 설정 마법사 페이지를 새로 고칩니다. 수집기 설정에 오류가 있으면 실행 프로그램이 오류를 표시하고 해당 수집기만 건너뜁니다. Server와 설정이 올바른 다른 수집기는 정상적으로 시작됩니다. 설정을 수정한 뒤 같은 방법으로 다시 시작하세요.

실행 프로그램이 작동하는 동안 YouTube 또는 샤오위저우 수집기가 종료되면 해당 수집기가 자동으로 다시 시작됩니다. 종료가 반복되면 재시도 간격이 최대 60초까지 점차 늘어납니다. Ctrl+C로 실행 프로그램을 중지하면 대기 중인 재시도도 취소됩니다.

#### B · 다른 장치

기존 기기에서는 Server를 계속 실행합니다. 수집기 기기에 Node.js 24를 설치하고 같은 버전의 배포 패키지 압축을 풉니다. 설정 파일을 수집기 기기로 안전하게 전송하고 다운로드한 파일 이름을 그대로 유지한 채 위 표 B열의 디렉터리에 넣습니다. 같은 플랫폼의 인스턴스를 여러 개 실행할 때는 데이터가 섞이지 않도록 인스턴스마다 별도 디렉터리에 압축을 푸세요.

수집기 기기에서 압축을 푼 Silk Reader 디렉터리로 이동해 다음 명령을 실행합니다.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

이 터미널을 실행 상태로 유지합니다. 수집기 기기에서는 선택한 수집기만 실행하면 됩니다. Server를 별도로 실행할 필요는 없습니다.

#### 인스턴스가 온라인 상태가 되면 구독 추가하기

브라우저에서 3단계로 돌아가 선택한 플랫폼의 설정을 완료합니다.

- **X** ‘X 앱 설정’을 클릭하고 본인의 X 앱으로 OAuth 2.0 권한을 부여한 뒤 팔로우 중인 계정, 리스트 또는 개별 작성자를 선택합니다.
- **YouTube** 채널을 추가하고 카테고리를 선택하거나 권한을 부여한 계정의 구독을 사용합니다.
- **샤오위저우** 프로그램을 직접 추가하거나 QR 코드를 스캔해 계정 구독을 동기화합니다.

구독을 하나 이상 활성화한 뒤 ‘데이터 소스 확인’을 클릭합니다.

### 4단계 · 첫 수집 시작

모델, 카테고리, 소스를 확인하고 ‘첫 수집 시작’을 클릭합니다. 구독 하나 이상이 정상적으로 확인되면 ‘Silk 시작’을 클릭합니다. 새 콘텐츠가 없더라도 ‘수집 기록’에서 결과를 볼 수 있습니다.

<details>
<summary>선택 사항 · Cloudflare Tunnel과 Zero Trust로 외부에서 휴대폰으로 읽기</summary>

이 기기에서만 읽는다면 건너뛰어도 됩니다. 원격으로 읽을 때는 **Access가 신원을 확인하고 Tunnel이 요청을 전달합니다.** 브라우저는 공개 도메인을 사용하지만 Server는 로컬 연결만 받으므로 인터넷에 포트 3000을 개방할 필요가 없습니다.

1. **접근 권한부터 제한합니다.** Cloudflare Zero Trust의 ‘Access controls → Applications’에서 [자체 호스팅 애플리케이션](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)을 만듭니다. Cloudflare에 연결한 전용 하위 도메인(예 `silk.example.com`)을 선택하고 경로는 비워 사이트 전체를 보호합니다. Allow 정책으로 본인의 이메일 주소만 허용합니다. [이메일 일회용 코드](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)로 로그인할 수 있습니다.
2. **로컬 기기를 연결합니다.** ‘Networking → Tunnels’에서 [터널을 만들고](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) 안내에 따라 Server 기기에서 `cloudflared`를 실행합니다. ‘Routes → Add route → Published application’에서 같은 도메인을 `http://127.0.0.1:3000`에 연결합니다. 포트 번호는 실행 프로그램에 표시된 값을 사용합니다. **Protect with Access** 를 켜고 앞에서 만든 애플리케이션을 선택합니다.
3. **접근 범위를 확인합니다.** 휴대폰의 시크릿 창에서 홈페이지와 `/api/version`을 엽니다. 로그인하지 않았다면 두 주소 모두 인증을 요청하거나 접근을 거부해야 합니다. 허용된 이메일로 로그인한 뒤 타임라인이 열리는지 확인합니다. 로그인하지 않고도 콘텐츠가 보인다면 먼저 해당 경로를 비활성화하고 Access 정책을 확인하세요.

**수집기는 기존 연결 주소를 그대로 사용합니다.** 같은 기기에서는 로컬 주소를, 원격 기기에서는 사설망의 HTTPS 주소를 사용합니다. Silk 인스턴스 토큰은 브라우저 로그인을 대신할 수 없습니다. 수집기에는 [Access 서비스 토큰](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) 지원도 내장되어 있지 않습니다. 이 때문에 `/api/*` 전체에 대한 접근을 허용하지 마세요.

</details>

## 데이터 이용과 개인정보 보호

- **기기에 무엇이 저장되나요?** 설치한 기기에는 구독, 게시물, 미디어 정보, 읽음 상태, 즐겨찾기, 번역문, 인증 정보가 저장됩니다. 브라우저에는 필터 및 재생 설정이 저장됩니다. 키, 인증 콜백 URL, 데이터베이스를 공유하지 마세요.
- **원격 접근을 켜면 어떻게 되나요?** 위 설정에서는 Cloudflare가 로그인 신원 정보와 터널을 통해 전달되는 요청을 처리합니다. 터널 토큰은 안전하게 보관하세요.
- **어떻게 이용할 수 있나요?** 권한이 있는 콘텐츠만 열람하고 저작권, 접근 한도, [X 개발자 정책](https://docs.x.com/developer-terms/policy), [샤오위저우 이용약관](https://post.xiaoyuzhoufm.com/podcast-agreement/)을 준수하세요. X 콘텐츠로 파운데이션 모델을 학습시켜서는 안 됩니다. Silk는 YouTube API 서비스를 사용합니다. 관련 기능을 사용하면 [YouTube 서비스 약관](https://www.youtube.com/t/terms)에 동의하게 됩니다. [Google 개인정보처리방침](https://policies.google.com/privacy)도 읽어 주세요.
- **수집을 중지하고 데이터를 삭제하려면 어떻게 하나요?** ‘설정 → 구독 수집’에서 수집을 일시 중지하고 [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) 또는 해당 플랫폼에서 권한을 철회하세요. 기존 데이터는 직접 삭제할 때까지 남습니다. 개인 인스턴스를 완전히 비우려면 먼저 서비스를 중지한 뒤 해당 인스턴스의 데이터, 인증 정보, 브라우저 저장소와 백업을 삭제하세요. 다른 사람이 운영하는 인스턴스를 이용 중이라면 운영자에게 비공개로 삭제를 요청하세요.

[MIT 라이선스](LICENSE)는 소프트웨어에만 적용됩니다. [타사 라이선스 고지](THIRD_PARTY_NOTICES)도 참고하세요.
