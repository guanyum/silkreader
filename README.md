# Silk Reader

**Beyond the bubble. Smooth as silk.**

**[English](README.md)** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader is a self-hosted reader that brings X posts, YouTube videos and Xiaoyuzhou podcasts into one timeline. Follow authors, channels and shows, and Silk checks for updates on a schedule.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Watch the demo · 2 min](assets/demo.en.mp4)

- **Start with the highest scores.** Show unread posts from the last 24 hours, filter to scores of 6–10 and sort from highest to lowest. Silk marks posts as read as you scroll.
- **Pick a category.** Catch up on the latest AI news from X on your commute. At the gym, switch to Finance for long-form YouTube videos.
- **Follow a discussion.** Choose **Quotes** to read the original post and responses together. Translate a post in place or ask AI a question about it.
- **Save it for later.** Add a video to **Read later** when you’re short on time. Find a bookmarked article by keyword.

**The interface and translation each support 15 languages.** Choose them independently. On first launch, Silk uses your browser language if supported and English otherwise. You can change either language under **Settings → System**.

<details>
<summary>See all supported languages</summary>

Simplified Chinese, English, Japanese, Korean, French, German, Spanish, Portuguese, Arabic, Persian, Turkish, Hindi, Indonesian, Vietnamese and Thai.

</details>

![Desktop timeline with filters for read status, score and date, and categories on the left](assets/desktop.en.png)

<details>
<summary>See the mobile timeline (both screenshots use sample data)</summary>

<img src="assets/mobile.en.png" width="340" alt="Single-column timeline and category filter on a phone">

</details>

## Architecture

![Separate collectors for X, YouTube and Xiaoyuzhou send updates to Silk Server for one timeline in the browser. Collectors can run alongside the server or on other machines, even in different regions.](assets/architecture.svg)

Collectors check each platform for updates. Silk Server stores posts and reading progress in SQLite. You can assign different models to categorization, scoring, translation and chat. When you play audio or video, your browser connects to the media service.

## Installation

Start **Silk Server** first. In your browser, create an instance and download its configuration. Then start the **collector** with that file. You only need one source to get started.

![Start the server, connect a model, confirm categories and create an instance. Run the collector locally or on another device, then add a subscription and start collecting.](assets/install.svg)

You’ll need Node.js 24 and a POSIX shell. Choose a ChatGPT subscription, the OpenAI API or the DeepSeek API. Platforms and AI providers may charge for use. Read the data and privacy section below and the [privacy notice](PRIVACY.md) before installing.

<details>
<summary>Copy these instructions to your coding assistant</summary>

> Download the official Silk Reader release package from the Releases page at https://github.com/guanyum/silkreader and verify its SHA-256 checksum. If there is no official release package, stop and tell me. Preserve existing data and start the server locally only. Give me the setup URL and wait while I verify the model, confirm categories, create an instance and download its configuration. Start the collector on the device I choose. Check that the instance is online and report the first collection result. I’ll enter the keys and authorization details myself.

</details>

### Start Silk Server

Download [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz). Check its SHA-256 checksum against the value on the [Releases page](https://github.com/guanyum/silkreader/releases). The package includes all three collectors and their runtime dependencies.

Run these commands in your downloads directory.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Leave the terminal open. On the same machine, open the URL printed in the terminal, usually `http://127.0.0.1:3000`. The setup wizard has no sign-in protection. Keep it off the public internet.

### Step 1 · Connect an AI model

Choose the interface language and the language to translate into. For a ChatGPT subscription, follow the authorization prompts and paste the full callback URL. For the OpenAI or DeepSeek API, enter your API key. Select **Verify connection**.

<img src="assets/setup.png" width="350" alt="Step 1 of the four-step setup wizard, with language and model options">

### Step 2 · Confirm your categories

Keep the suggested categories or rename, reorder, add or remove them. For example, rename Investing to Finance. Select **Confirm categories**.

### Step 3 · Subscribe to a source

**Create an instance.** Select **Add instance**, choose the platform and installation location, then enter a server URL the collector can reach.

- **A · On the server** — Use the local URL printed in the terminal.
- **B · Another device** — Set up a restricted HTTPS endpoint for the server over a private network or VPN. Enter the HTTPS URL reachable from the collector. The X collector also requires secure WebSocket support (WSS).

<img src="assets/instance.png" width="350" alt="Adding a YouTube instance, choosing where the collector runs and entering the server URL">

Select **Create and get configuration** → **Download configuration**. Each instance has its own file. Keep the server URL and token in it, then fill in the platform settings.

| Platform | Before you start the collector |
| --- | --- |
| X | Keep the downloaded file as is. Authorize the app once the instance is online. |
| YouTube | Set `COLLECTOR_YOUTUBE_API_KEY`. To sync account subscriptions, also grant [read-only access](YOUTUBE.md). Installing Python 3 helps identify Shorts. |
| Xiaoyuzhou | You can add shows manually without signing in. To sync subscriptions by scanning a QR code, remove the leading `#` from the `COLLECTOR_XYZ_CHROMIUM_PATH` line and enter the path to the Chrome or Chromium executable. |

**Start the collector.** Choose A or B below. The examples use YouTube. Replace `silk-youtube-api-4.env` with the name of your downloaded file and use the row for your platform.

| Platform | A · Local filename | B · Directory on the collector device |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · On the server

The launcher reads one local configuration per platform. Open a second terminal and use the filename in column A. If you set `SILK_DATA_DIR` for the server, set it to the same absolute path in this terminal. If `EEXIST` appears, the file was left untouched. Check which instance owns it before continuing.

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

In the server terminal, press Ctrl+C and run `./start.sh` again. Refresh the setup wizard. If a collector’s configuration is invalid, the launcher reports the error and skips that collector. The server and other configured collectors still start. After fixing the configuration, press Ctrl+C and run `./start.sh` again.

While the launcher is running, it automatically restarts any YouTube or Xiaoyuzhou collector that exits. If the collector keeps exiting, the delay between restarts increases to a maximum of 60 seconds. Ctrl+C cancels pending restarts.

#### B · Another device

Leave the server running. Install Node.js 24 on the collector device and unpack the same release there. Transfer the configuration file securely to the directory in column B on that device. Keep the original filename. For multiple instances of the same platform, unpack a separate copy for each to keep their data apart.

From the unpacked Silk Reader directory on the collector device, run the following commands.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Leave the terminal open. Only the selected collector needs to run on this device. A second server is unnecessary.

#### Add a subscription once the instance is online

Return to step 3 in your browser.

- **X** — Select **Configure X app**, authorize your own X app with OAuth 2.0 and choose your Following feed, a list or an individual author.
- **YouTube** — Add a channel and choose its category, or use subscriptions from your authorized account.
- **Xiaoyuzhou** — Add a show directly or scan the QR code to sync your account subscriptions.

Enable at least one subscription, then select **Confirm sources**.

### Step 4 · Start your first collection

Review the model, categories and sources. Select **Start collection**. Once Silk has checked at least one subscription successfully, select **Enter Silk**. You can review the result in **Activity** even when there are no new posts.

<details>
<summary>Optional remote reading on your phone with Cloudflare Tunnel and Zero Trust</summary>

Skip this section for local reading. For remote access, **Access verifies your identity and Tunnel forwards requests**. Your browser uses a public domain name while the server keeps listening on the loopback address. Port 3000 stays closed to the public internet.

1. **Restrict access first.** In Cloudflare Zero Trust, go to **Access controls → Applications** and create a [self-hosted application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Choose a dedicated subdomain managed by Cloudflare, such as `silk.example.com`. Leave the path blank to protect the whole site. Add an Allow policy limited to your email address. You can sign in with a [one-time PIN by email](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Connect the server.** Under **Networking → Tunnels**, [create a tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/). Follow the prompts to run `cloudflared` on the server. Under **Routes → Add route → Published application**, point the same domain to `http://127.0.0.1:3000` using the port printed by the launcher. Enable **Protect with Access** and select the application you just created.
3. **Verify access.** Open the homepage and `/api/version` in a private browser window on your phone. Both should require authentication or deny access. Sign in with the permitted email and check that the timeline opens. If you see content before signing in, disable the route and check the Access policy.

**Keep the original collector URLs.** Use the loopback address on the same machine and a private HTTPS address on a different machine. Instance tokens cannot sign you into the browser. Collectors lack built-in support for [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). Keep access controls in place for all of `/api/*`.

</details>

## Data and privacy

- **What stays on my devices?** Your installation stores subscriptions, posts, media metadata, read status, bookmarks, translations and credentials. Your browser stores filters and playback preferences. Keep keys, authorization callback URLs and databases private.
- **What happens with remote access?** In the setup above, Cloudflare processes your sign-in identity and the requests forwarded through the tunnel. Keep your tunnel token secure.
- **How may I use the content?** Access only content you have permission to view. Respect copyright, access limits, the [X Developer Policy](https://docs.x.com/developer-terms/policy) and the [Xiaoyuzhou agreement](https://post.xiaoyuzhoufm.com/podcast-agreement/). Do not train foundation models on X content. Silk uses YouTube API Services. By using these features you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms). Read the [Google Privacy Policy](https://policies.google.com/privacy).
- **How do I stop collection and delete my data?** Pause collection under **Settings → Sources** and revoke access on [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) or the relevant platform. Existing data stays until you delete it. To clear your own instance completely, stop the service first, then remove its data, credentials, browser storage and backups. If someone else hosts the instance, contact them privately to request deletion.

The [MIT license](LICENSE) applies only to the software. See also the [third-party notices](THIRD_PARTY_NOTICES).
