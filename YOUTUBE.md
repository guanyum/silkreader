# 连接 YouTube

仅订阅指定频道时，在自己的 Google Cloud 项目启用 [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com)，生成仅限该 API 的密钥，用它填写 `youtube-api.env` 中的 `COLLECTOR_YOUTUBE_API_KEY`。保留 Silk 下载文件中的实例令牌和服务地址。保存并重启后在「订阅采集 → YouTube」添加频道。

## 同步账号订阅

只有读取账号订阅需要 OAuth。使用与 API Key 相同项目的桌面客户端，申请只读权限 `youtube.readonly`。请先阅读[隐私说明](PRIVACY.md)和 [YouTube 服务条款](https://www.youtube.com/t/terms)。

### 1. 在 Google Cloud 创建个人项目

1. 用订阅所属的 Google 账号打开 [Personal mode onboarding](https://console.cloud.google.com/auth/overview/personal)，选择新建个人项目，应用类型选 **Desktop app**，名称可填 `Silk Reader Collector`。这个客户端只用于定时读取订阅，保持 AI agent 选项未勾选。阅读并同意数据政策后点击 **Continue**。
2. 在创建成功的弹窗点击 **Download JSON**，保存为 `client.json`。关闭弹窗后无法再下载完整密钥。授权时 Google 可能显示项目名 `personal-mode-app`，请核对项目和账号。
3. 切换到刚创建的项目，在 [API 库](https://console.cloud.google.com/apis/library/youtube.googleapis.com) 启用 **YouTube Data API v3**。在[凭据](https://console.cloud.google.com/apis/credentials)里创建 API Key，将 API 限制设为仅 **YouTube Data API v3**。此密钥用于查询公开数据，请和上一步的 OAuth 客户端密钥分别保存。

**从 External / Testing 迁移时**，请新建个人项目。Google 不支持直接转换原项目。API Key 和 OAuth 凭据要一起切换。已有个人项目只需重新授权时，复用原桌面客户端和 API Key，直接从「在有浏览器的电脑上取得刷新令牌」开始。

[Google 个人模式](https://support.google.com/cloud/answer/15544987?hl=en)只允许项目创建者授权，不受 [External / Testing 的 7 天刷新令牌期限](https://developers.google.com/identity/protocols/oauth2#expiration)影响。撤销授权等情况仍会使令牌失效。

### 2. 在有浏览器的电脑上取得刷新令牌

下载的 `client.json` 里没有刷新令牌。先在 [YouTube 高级设置](https://www.youtube.com/account_advanced)找到**本人频道 ID**（以 `UC` 开头）。如果一个账号下有多个频道，选择拥有这份订阅列表的频道。迁移时选回原频道。

以下示例适用于 macOS 和 Linux，只在授权时需要 Python 依赖。在仓库外创建临时目录，将 `client.json` 移到 `pwd` 显示的位置。

```sh
umask 077
work=$(mktemp -d) && cd "$work" && pwd
python3 -m venv .venv
.venv/bin/python -m pip install 'google-auth-oauthlib>=1.2,<2'
```

放好文件后执行 `chmod 600 client.json`。示例使用[桌面授权码流程](https://developers.google.com/identity/protocols/oauth2/native-app)和 PKCE，仅监听本机 `127.0.0.1` 的随机端口，等待回调最多 5 分钟，无需开放公网端口。

<details>
<summary>展开授权示例，保存为同目录的 <code>authorize.py</code></summary>


```python
import base64
import json
import os
import re
from getpass import getpass
from pathlib import Path

import requests
from google.auth.transport.requests import AuthorizedSession, Request
from google_auth_oauthlib.flow import InstalledAppFlow

os.umask(0o077)
out = Path("google.env")
if out.exists():
    raise SystemExit("请先移走已有的 google.env")
owner = input("本人 YouTube 频道 ID: ").strip()
key = getpass("同一项目的 YouTube Data API Key: ").strip()
if not re.fullmatch(r"UC[A-Za-z0-9_-]{22}", owner) or not re.fullmatch(r"[A-Za-z0-9_-]+", key):
    raise SystemExit("请检查频道 ID 和 API Key")

scope = "https://www.googleapis.com/auth/youtube.readonly"
flow = InstalledAppFlow.from_client_secrets_file(
    "client.json", scopes=[scope], autogenerate_code_verifier=True
)
creds = flow.run_local_server(
    host="127.0.0.1", port=0, timeout_seconds=300, authorization_prompt_message=None,
    access_type="offline", prompt="select_account consent"
)
if not creds.refresh_token:
    raise SystemExit("未取得刷新令牌，请重新授权")
creds.refresh(Request())
if set(creds.granted_scopes or creds.scopes or []) != {scope}:
    raise SystemExit("授权范围与 YouTube 只读权限不符")

api = "https://www.googleapis.com/youtube/v3/"
session = AuthorizedSession(creds)


def read(client, resource, **params):
    response = client.get(api + resource, params=params, timeout=20, allow_redirects=False)
    if response.status_code != 200:
        raise SystemExit(f"{resource} 查询失败，HTTP {response.status_code}")
    return response.json().get("items", [])


mine = read(session, "channels", part="id", mine="true", fields="items(id)")
if [item.get("id") for item in mine] != [owner]:
    raise SystemExit("授权频道不匹配，请重新选择账号和频道")
public = requests.Session()
public.headers["X-Goog-Api-Key"] = key
if not read(public, "channels", part="id", id=owner, fields="items(id)"):
    raise SystemExit("无法用 API Key 查询频道")
read(session, "subscriptions", part="id", mine="true", maxResults=1)
data = {k: getattr(creds, k) for k in ("client_id", "client_secret", "refresh_token")}
encoded = base64.b64encode(json.dumps(data).encode()).decode()
with out.open("x") as f:
    f.write(f"COLLECTOR_YOUTUBE_API_KEY={key}\nCOLLECTOR_YOUTUBE_API_OAUTH_BASE64={encoded}\n")
print("授权和订阅读取验证通过，配置已写入 google.env")
```

</details>

执行 `.venv/bin/python authorize.py`，按提示输入本人频道 ID 和 API Key。浏览器打开后选择创建项目的账号，只允许「查看您的 YouTube 账号」。以终端显示验证通过为准。生成的 `google.env` 仅含两行，第二行是包含 `client_id`、`client_secret` 和 `refresh_token` 的 JSON 经单行 Base64 编码后的结果。Base64 可逆，请勿把文件内容、授权链接或验证码贴到聊天、日志、命令行参数或仓库中。

把 `google.env` 里的两项放入数据目录的 `youtube-api.env`，替换原来的空 API Key 行，保留服务地址和实例令牌。不要重复填写同一个字段。权限设为 600，重启 Silk。进入 YouTube 来源区查看账号订阅数量和最近同步结果。撤权与清理见[隐私说明](PRIVACY.md)。

频道更新、搜索和历史补抓使用自己的 API 配额。视频通过嵌入式播放器观看。频道 Atom 订阅源可为 Shorts 识别提供补充信息，这一步使用 Python 3 标准库。无 Python 或频道数据不完整时仍可采集，个别短视频可能按普通视频展示。
