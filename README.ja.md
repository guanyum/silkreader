# Silk Reader

**情報の繭を抜け出そう。絹のようになめらかに。**

[English](README.md) · [简体中文](README.zh-CN.md) · **[日本語](README.ja.md)** · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader は、自分の環境で運用できるリーダーです。X の投稿者、YouTube のチャンネル、小宇宙の番組を登録すると、Silk が定期的に更新をチェックします。

<video src="assets/demo.en.mp4" poster="assets/poster.en.png" width="100%" controls playsinline preload="none"></video>

[▶ 英語のデモを見る · 2 分](assets/demo.en.mp4)

- **高スコアの投稿から読む。** 過去 24 時間の未読のうち、スコアが 6～10 の投稿だけを選び、高い順に読めます。閲覧した投稿には自動で既読マークが付き、同じ投稿を何度も読まずに済みます。
- **カテゴリで選ぶ。** 通勤中は「AI」で X の最新情報をチェック。トレーニング中は「金融」に切り替えて、YouTube の長尺動画を視聴できます。
- **議論を追う。** 「引用」に切り替えると、元の投稿とそれに続く投稿をまとめて読めます。外国語の投稿はその場で翻訳でき、疑問があれば AI に質問できます。
- **お気に入りと「後で読む」。** 今は見られない動画は「後で読む」に保存。お気に入りの記事はキーワードで探せます。

**表示言語と翻訳先はそれぞれ 15 言語から選べます。** 初回はブラウザーの言語に合わせます。対応していない場合は英語になります。後から「設定 → システム」で個別に変更できます。

<details>
<summary>対応言語をすべて見る</summary>

簡体字中国語、英語、日本語、韓国語、フランス語、ドイツ語、スペイン語、ポルトガル語、アラビア語、ペルシャ語、トルコ語、ヒンディー語、インドネシア語、ベトナム語、タイ語。

</details>

![デスクトップのタイムライン。未読、スコア、日付で絞り込み、左側でカテゴリを切り替えられます。](assets/desktop.en.png)

<details>
<summary>スマートフォンのタイムラインを見る（どちらの画面もサンプルデータを使用）</summary>

<img src="assets/mobile.en.png" width="340" alt="スマートフォンの 1 列表示のタイムラインとカテゴリフィルター">

</details>

## システム構成

![X、YouTube、小宇宙の各コレクターが Silk Server に更新を送り、ブラウザーの一つのタイムラインに集約します。コレクターはサーバーと同じ端末でも、別の端末や離れた場所でも運用できます。](assets/architecture.svg)

コレクターが各プラットフォームの更新を確認し、サーバーがコンテンツと既読状態を SQLite に保存します。分類、スコアリング、翻訳、質問応答にはそれぞれ別のモデルを指定できます。動画や音声の再生時にはブラウザーが配信サービスに接続します。

## インストール

まず **Server（サーバー）** を起動し、ブラウザーでインスタンスを作成して設定ファイルをダウンロードします。最後に、そのファイルを使って **Collector（コレクター）** を起動します。プラットフォームを一つ接続すれば読み始められます。

![Server の起動後、ウィザードでモデルに接続し、カテゴリを確定してインスタンスを追加します。同じ端末か別の端末でコレクターを起動し、オンラインになったら購読を追加して初回収集を開始します。](assets/install.svg)

Node.js 24 と POSIX 互換シェルを用意してください。モデルには ChatGPT のサブスクリプション、OpenAI 公式 API、DeepSeek 公式 API を利用できます。各プラットフォームやモデルの利用には料金がかかる場合があります。インストール前に「データの取り扱いとプライバシー」と[プライバシーに関する説明](PRIVACY.md)をご覧ください。

<details>
<summary>コーディングアシスタントにインストールを頼む場合は、以下をコピーしてください</summary>

> https://github.com/guanyum/silkreader の Releases から Silk Reader の正式リリースパッケージをダウンロードし、SHA-256 を照合してください。正式版がなければ作業を止めて知らせてください。既存データを保持し、Server はローカルでのみ起動してください。初期設定用の URL を教え、私がモデルを検証し、カテゴリを確定し、インスタンスを作成して設定ファイルをダウンロードするまで待ってください。その後、私が選んだ端末でコレクターを起動し、インスタンスのオンライン状態と初回収集の結果を確認してください。キーと認証情報は私が入力します。

</details>

### まず Server を起動する

[Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz) をダウンロードし、[リリースページ](https://github.com/guanyum/silkreader/releases)に掲載された SHA-256 と照合します。パッケージには 3 種類のコレクターと実行に必要な依存関係が含まれています。

ダウンロード先のディレクトリで次のコマンドを実行します。

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

ターミナルはそのままにして、表示されたアドレスを同じ端末のブラウザーで開きます。初期値は `http://127.0.0.1:3000` です。初期設定ウィザードにはログインによる保護がないため、インターネットに直接公開しないでください。

### ステップ 1 · AI モデルに接続

表示言語と翻訳先の言語をそれぞれ選びます。ChatGPT のサブスクリプションを使う場合は案内に従って認証し、コールバック URL を省略せずに貼り付けます。OpenAI または DeepSeek の公式 API を使う場合は対応する API キーを入力します。「接続を確認」をクリックします。

<img src="assets/setup.png" width="350" alt="Silk Reader の初回起動時に表示される 4 ステップのウィザード。ステップ 1 で言語と AI モデルを選択します。">

### ステップ 2 · 閲覧カテゴリの確認

おすすめのカテゴリをそのまま使うことも、名前や順序を変えたり追加・削除したりすることもできます。例えば「投資」を「金融」に変更できます。「カテゴリを確定」をクリックします。

### ステップ 3 · 最初のソースを購読

**インスタンスを作成します。** 「インスタンスを追加」をクリックし、プラットフォームとインストール先を選んで、コレクターから接続できる Server のアドレスを入力します。

- **A · サーバーと同じ端末**　ターミナルに表示されたローカルアドレスを入力します。
- **B · 別の端末**　まずプライベートネットワークまたは VPN 経由で、Server へのアクセスを制限した HTTPS 接続先を用意します。次に、コレクターの端末から接続できる HTTPS アドレスを入力します。X のコレクターには WebSocket（WSS）への対応も必要です。

<img src="assets/instance.png" width="350" alt="YouTube インスタンスの追加時にサーバーと同じ端末か別の端末かを選び、Server のアドレスを入力します。">

「インスタンスを作成して設定を取得」→「インスタンス設定ファイルをダウンロード」をクリックします。インスタンスごとに専用の設定ファイルがあります。サービスのアドレスとトークンを保持し、選択したプラットフォームに必要な設定を追加します。

| プラットフォーム | 起動前の準備 |
| --- | --- |
| X | ダウンロードした設定はそのまま使い、インスタンスがオンラインになってから認証します。 |
| YouTube | `COLLECTOR_YOUTUBE_API_KEY` を設定します。アカウントの登録チャンネルを同期する場合は[読み取り専用の認可](YOUTUBE.md)も必要です。Python 3 をインストールするとショート動画の判別にも使えます。 |
| 小宇宙 | 番組を手動で追加する場合、ログインは不要です。QR コードで購読を同期する場合は、`COLLECTOR_XYZ_CHROMIUM_PATH` の行頭の `#` を外し、Chrome または Chromium の実行ファイルのパスを入力します。 |

**次にコレクターを起動します。** インストール先に応じて A または B を選びます。以下は YouTube の例です。`silk-youtube-api-4.env` は実際にダウンロードしたファイル名に置き換え、プラットフォームに対応するディレクトリを使ってください。

| プラットフォーム | A · 同じ端末での設定ファイル名 | B · コレクター側のディレクトリ |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| 小宇宙 | `xyz.env` | `collector-xyz/` |

#### A · サーバーと同じ端末

起動スクリプトは各プラットフォームにつき同じ端末の設定ファイルを 1 つ読み込みます。別のターミナルを開き、A 列のファイル名を使います。Server の起動時に `SILK_DATA_DIR` を指定した場合、このターミナルでも同じ絶対パスを設定してください。`EEXIST` が表示された場合、既存のファイルはそのままです。どのインスタンスの設定か確認してください。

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

Server を実行中のターミナルに戻り、Ctrl+C で停止してから `./start.sh` を再実行します。ランチャーが Server と設定済みのコレクターを一緒に起動します。元のウィザードのページを再読み込みします。

#### B · 別の端末

元の端末では Server の実行を続けます。コレクター用の端末に Node.js 24 をインストールし、同じバージョンのリリースパッケージを展開します。設定ファイルを安全な方法で転送し、ダウンロードしたときのファイル名のまま、上表の B 列のディレクトリに置きます。同じプラットフォームで複数のインスタンスを使う場合は、データが混在しないようにインスタンスごとに別のディレクトリに展開してください。

コレクターの端末で、展開した Silk Reader ディレクトリに移動して次のコマンドを実行します。

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

このターミナルは開いたままにします。コレクターの端末では選択したコレクターだけを実行します。Server をもう一つ起動する必要はありません。

#### インスタンスがオンラインになったら購読を追加する

ブラウザーのステップ 3 に戻り、プラットフォームに合わせて設定を完了します。

- **X**　「X アプリを設定」をクリックし、自分の X アプリで OAuth 2.0 認可を行います。フォロー中のアカウント、リスト、または個別の投稿者を選びます。
- **YouTube**　チャンネルを追加してカテゴリを選ぶか、認可済みアカウントの登録チャンネルを使います。
- **小宇宙**　番組を直接追加するか、QR コードをスキャンしてアカウントの購読を同期します。

購読を一つ以上有効にして「ソースを確定」をクリックします。

### ステップ 4 · 初回収集を開始

モデル、カテゴリ、ソースを確認し、「初回収集を開始」をクリックします。一つ以上の購読先のチェックに成功したら「Silk を開く」をクリックします。新着がない場合でも「取得履歴」で結果を確認できます。

<details>
<summary>オプション · Cloudflare Tunnel と Zero Trust を使って外出先のスマートフォンで読む</summary>

ローカルでのみ読む場合はこの手順を省略できます。リモートで読む場合、**Access が本人確認を行い、Tunnel がリクエストを転送します。** ブラウザーは公開ドメインを利用しますが、Server は引き続きローカルでのみ待ち受けるため、ポート 3000 をインターネットに開放する必要はありません。

1. **アクセスを制限します。** Cloudflare Zero Trust の「Access controls → Applications」で[セルフホストアプリ](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)を作成します。Cloudflare で管理する専用のサブドメイン（例 `silk.example.com`）を選び、パスは空欄にしてサイト全体を保護します。Allow ポリシーで自分のメールアドレスだけを許可します。[メールのワンタイムコード](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)でログインできます。
2. **ローカル端末に接続します。** 「Networking → Tunnels」で[トンネルを作成](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)し、案内に従って Server の端末で `cloudflared` を実行します。「Routes → Add route → Published application」で同じドメインの転送先を `http://127.0.0.1:3000` に設定します（ポートはランチャーの表示に合わせます）。**Protect with Access** を有効にし、先ほど作成したアプリを選びます。
3. **アクセス範囲を確認します。** スマートフォンのプライベートブラウズでホームページと `/api/version` を開きます。未ログインならどちらも認証を要求するかアクセスを拒否するはずです。許可したメールアドレスでログインし、タイムラインが開くことを確認します。未ログインでも内容が見える場合は、まずルートを無効にし、Access ポリシーを確認してください。

**コレクターの接続先は変更しません。** 同じ端末ならローカルアドレス、離れた端末ならプライベートネットワーク上の HTTPS アドレスを使います。Silk のインスタンストークンでブラウザーのログインを代用することはできません。コレクターには [Access サービストークン](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)への対応も組み込まれていません。これを理由に `/api/*` 全体へのアクセスを許可しないでください。

</details>

## データの取り扱いとプライバシー

- **どこに何が保存されますか？** 設置先の端末に購読、投稿、メディア情報、既読状態、お気に入り、翻訳、認証情報が保存されます。ブラウザーにはフィルターと再生の設定が保存されます。キー、認証のコールバック URL、データベースは共有しないでください。
- **リモートアクセスを有効にするとどうなりますか？** 上記の構成では Cloudflare がログイン時の本人確認情報とトンネル経由のリクエストを処理します。トンネルのトークンは安全に保管してください。
- **どのように利用できますか？** 許可されたコンテンツのみを閲覧し、著作権、アクセス制限、[X 開発者ポリシー](https://docs.x.com/developer-terms/policy)、[小宇宙の利用規約](https://post.xiaoyuzhoufm.com/podcast-agreement/)を守ってください。X のコンテンツを基盤モデルの訓練に使用することはできません。Silk は YouTube API サービスを利用します。該当機能を使うと [YouTube 利用規約](https://www.youtube.com/t/terms)に同意したものとみなされます。[Google のプライバシーポリシー](https://policies.google.com/privacy)もご覧ください。
- **収集の停止や削除はどうすればよいですか？** 「設定 → 購読と収集」で収集を一時停止し、[Google](https://myaccount.google.com/permissions)、[X](https://x.com/settings/connected_apps) または各プラットフォームで認可を取り消します。過去のデータは自分で削除するまで残ります。個人のインスタンスを完全に消去するには、サービスを停止してから、そのインスタンスのデータ、認証情報、ブラウザーの保存データ、バックアップを削除します。他の人が運用するインスタンスを利用している場合は、運用者に個別に連絡して削除を依頼してください。

[MIT ライセンス](LICENSE)の適用対象はソフトウェアのみです。[サードパーティーのライセンス表示](THIRD_PARTY_NOTICES)もご覧ください。
