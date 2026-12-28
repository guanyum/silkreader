# Silk Reader

**Thoát khỏi bong bóng thông tin. Mượt mà như lụa.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · **[Tiếng Việt](README.vi.md)** · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader là ứng dụng đọc tin bạn có thể tự triển khai. Khi bạn theo dõi tác giả trên X, kênh YouTube hoặc chương trình trên Xiaoyuzhou, Silk sẽ định kỳ kiểm tra nội dung mới.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Xem video giới thiệu bằng tiếng Anh · 2 phút](assets/demo.en.mp4)

- **Ưu tiên nội dung có điểm cao.** Lọc các bài chưa đọc trong 24 giờ qua có điểm từ 6 đến 10 rồi đọc theo thứ tự điểm giảm dần. Silk tự đánh dấu bài đã đọc khi bạn lướt để tránh đọc lại.
- **Chọn nội dung theo danh mục.** Trên đường đi làm, chọn “AI” để xem tin mới nhất trên X. Khi tập thể dục, chuyển sang “Tài chính” để xem video dài trên YouTube.
- **Theo dõi thảo luận.** Chuyển sang “Trích dẫn” để đọc bài gốc cùng các bài liên quan. Bạn có thể dịch ngay trong bài và hỏi AI khi cần giải thích thêm.
- **Yêu thích và Đọc sau.** Lưu video bạn chưa có thời gian xem vào “Đọc sau”. Bạn có thể tìm lại bài viết yêu thích bằng từ khóa.

**Giao diện và bản dịch đều hỗ trợ 15 ngôn ngữ.** Bạn có thể chọn riêng từng ngôn ngữ. Lần cài đặt đầu tiên, Silk dùng ngôn ngữ của trình duyệt nếu được hỗ trợ, nếu không sẽ dùng tiếng Anh. Sau đó, bạn có thể thay đổi trong “Cài đặt → Hệ thống”.

<details>
<summary>Xem tất cả ngôn ngữ được hỗ trợ</summary>

Tiếng Trung giản thể, Anh, Nhật, Hàn, Pháp, Đức, Tây Ban Nha, Bồ Đào Nha, Ả Rập, Ba Tư, Thổ Nhĩ Kỳ, Hindi, Indonesia, Việt và Thái.

</details>

![Dòng thời gian trên máy tính với bộ lọc theo trạng thái chưa đọc, điểm và ngày. Chọn danh mục ở bên trái.](assets/desktop.en.png)

<details>
<summary>Xem dòng thời gian trên điện thoại (cả hai ảnh đều dùng dữ liệu mẫu)</summary>

<img src="assets/mobile.en.png" width="340" alt="Dòng thời gian một cột và bộ lọc danh mục trên điện thoại">

</details>

## Kiến trúc

![Các bộ thu riêng cho X, YouTube và Xiaoyuzhou gửi nội dung mới về Silk Server để hiển thị trên cùng một dòng thời gian trong trình duyệt. Bộ thu có thể chạy cùng máy với máy chủ hoặc trên máy khác, kể cả ở khu vực khác.](assets/architecture.svg)

Bộ thu kiểm tra nội dung mới trên từng nền tảng. Máy chủ lưu nội dung và trạng thái đọc vào SQLite. Bạn có thể chọn mô hình riêng cho từng tác vụ phân loại, chấm điểm, dịch và hỏi đáp. Khi phát âm thanh hoặc video, trình duyệt sẽ kết nối với dịch vụ phát nội dung.

## Cài đặt

Khởi động **Server (máy chủ)**, sau đó tạo bộ thu trong trình duyệt và tải tệp cấu hình xuống. Cuối cùng, dùng tệp đó để khởi động **Collector (bộ thu)**. Chỉ cần kết nối một nền tảng là bạn có thể bắt đầu đọc.

![Sau khi khởi động Server, làm theo hướng dẫn để kết nối mô hình, xác nhận danh mục và thêm bộ thu. Chạy bộ thu trên cùng máy hoặc thiết bị khác. Khi bộ thu trực tuyến, thêm đăng ký và bắt đầu thu thập lần đầu.](assets/install.svg)

Chuẩn bị Node.js 24 và shell tương thích POSIX. Bạn có thể dùng gói đăng ký ChatGPT, API chính thức của OpenAI hoặc API chính thức của DeepSeek. Các nền tảng và nhà cung cấp mô hình có thể tính phí. Trước khi cài đặt, hãy đọc mục “Sử dụng dữ liệu và quyền riêng tư” và [thông báo về quyền riêng tư](PRIVACY.md).

<details>
<summary>Sao chép yêu cầu sau để nhờ trợ lý lập trình cài đặt</summary>

> Hãy tải gói phát hành chính thức của Silk Reader từ mục Releases tại https://github.com/guanyum/silkreader và đối chiếu mã SHA-256. Nếu chưa có gói chính thức, hãy dừng lại và báo cho tôi. Giữ nguyên dữ liệu hiện có và chỉ chạy Server trên máy cục bộ. Gửi cho tôi địa chỉ thiết lập ban đầu, rồi đợi tôi xác minh mô hình, xác nhận danh mục, tạo bộ thu và tải tệp cấu hình. Sau đó, khởi động bộ thu trên thiết bị tôi chọn, giúp tôi kiểm tra trạng thái trực tuyến và kết quả thu thập lần đầu. Tôi sẽ tự nhập khóa và thông tin cấp quyền.

</details>

### Khởi động Server trước

Tải [Silk Reader v0.9.1 · silkreader-0.9.1.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.1/silkreader-0.9.1.tar.gz) và đối chiếu mã SHA-256 với mã công bố trên [trang phát hành](https://github.com/guanyum/silkreader/releases). Gói đã bao gồm ba bộ thu và các thư viện cần thiết để chạy.

Trong thư mục tải xuống, chạy các lệnh sau.

```sh
tar -xzf silkreader-0.9.1.tar.gz
cd silkreader-0.9.1
./start.sh
```

Để cửa sổ dòng lệnh tiếp tục chạy. Dùng trình duyệt trên cùng máy để mở địa chỉ hiện trong cửa sổ, mặc định là `http://127.0.0.1:3000`. Trình thiết lập ban đầu không yêu cầu đăng nhập, vì vậy không để người dùng Internet truy cập trực tiếp.

### Bước 1 · Kết nối mô hình AI

Chọn riêng ngôn ngữ giao diện và ngôn ngữ đích khi dịch. Nếu dùng gói đăng ký ChatGPT, hãy cấp quyền theo hướng dẫn và dán đầy đủ URL gọi lại. Nếu dùng API chính thức của OpenAI hoặc DeepSeek, nhập khóa API tương ứng. Nhấn “Kiểm tra kết nối”.

<img src="assets/setup.png" width="350" alt="Trình thiết lập gồm bốn bước khi mở Silk Reader lần đầu. Bước 1 cho phép chọn ngôn ngữ và mô hình AI.">

### Bước 2 · Xác nhận danh mục đọc

Bạn có thể giữ các danh mục đề xuất hoặc đổi tên, sắp xếp, thêm hay xóa danh mục. Chẳng hạn, bạn có thể đổi “Đầu tư” thành “Tài chính”. Nhấn “Xác nhận danh mục”.

### Bước 3 · Đăng ký nguồn đầu tiên

**Tạo bộ thu trước.** Nhấn “Thêm bộ thu”, chọn nền tảng và nơi cài đặt rồi nhập địa chỉ Server mà bộ thu truy cập được.

- **A · Cùng máy với máy chủ** — Nhập địa chỉ cục bộ hiển thị trong cửa sổ dòng lệnh.
- **B · Thiết bị khác** — Trước tiên, thiết lập một địa chỉ HTTPS cho Server với quyền truy cập giới hạn trong mạng nội bộ hoặc qua VPN. Sau đó nhập địa chỉ HTTPS mà máy chạy bộ thu truy cập được. Bộ thu X còn yêu cầu hỗ trợ WebSocket bảo mật (WSS).

<img src="assets/instance.png" width="350" alt="Khi thêm bộ thu YouTube, chọn cùng máy với máy chủ hoặc thiết bị khác và nhập địa chỉ Server.">

Nhấn “Tạo bộ thu và lấy cấu hình” → “Tải tệp cấu hình bộ thu”. Mỗi bộ thu có tệp cấu hình riêng. Giữ nguyên địa chỉ dịch vụ và mã truy cập trong tệp, rồi bổ sung thông tin cho nền tảng đã chọn.

| Nền tảng | Chuẩn bị trước khi chạy |
| --- | --- |
| X | Giữ nguyên cấu hình đã tải xuống. Cấp quyền khi bộ thu trực tuyến. |
| YouTube | Điền `COLLECTOR_YOUTUBE_API_KEY`. Để đồng bộ các kênh đã đăng ký của tài khoản, bạn còn cần [quyền chỉ đọc](YOUTUBE.md). Cài thêm Python 3 sẽ giúp nhận diện video Shorts. |
| Xiaoyuzhou | Bạn có thể thêm chương trình thủ công mà không cần đăng nhập. Để quét mã QR đồng bộ đăng ký, bỏ dấu `#` ở đầu dòng `COLLECTOR_XYZ_CHROMIUM_PATH` và nhập đường dẫn đến tệp thực thi Chrome hoặc Chromium. |

**Tiếp theo, khởi động bộ thu.** Chọn A hoặc B tùy nơi cài đặt. Ví dụ dưới đây dùng YouTube. Hãy thay `silk-youtube-api-4.env` bằng tên tệp thực tế đã tải xuống và chọn thư mục phù hợp với nền tảng.

| Nền tảng | A · Tên tệp cấu hình khi chạy cùng máy | B · Thư mục trên máy chạy bộ thu |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · Cùng máy với máy chủ

Trình khởi chạy đọc một tệp cấu hình cục bộ cho mỗi nền tảng. Mở cửa sổ dòng lệnh thứ hai và dùng tên tệp ở cột A. Nếu đã đặt `SILK_DATA_DIR` khi khởi động Server, hãy đặt cùng đường dẫn tuyệt đối trong cửa sổ này. Nếu thấy `EEXIST`, tệp hiện có vẫn được giữ nguyên. Hãy kiểm tra xem tệp thuộc bộ thu nào trước khi tiếp tục.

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

Trong cửa sổ dòng lệnh đang chạy Server, nhấn Ctrl+C rồi chạy lại `./start.sh`. Tải lại trang thiết lập. Nếu cấu hình của một bộ thu bị lỗi, trình khởi chạy sẽ báo lỗi và chỉ bỏ qua bộ thu đó. Server và các bộ thu khác có cấu hình hợp lệ vẫn khởi động bình thường. Sau khi sửa cấu hình, hãy khởi động lại theo các bước trên.

Khi trình khởi chạy còn hoạt động, bộ thu YouTube hoặc Xiaoyuzhou sẽ tự động khởi động lại sau khi dừng. Nếu bộ thu liên tục dừng, thời gian chờ giữa các lần thử sẽ tăng dần đến tối đa 60 giây. Nhấn Ctrl+C để dừng trình khởi chạy và hủy các lần thử tiếp theo.

#### B · Thiết bị khác

Để Server tiếp tục chạy trên máy ban đầu. Cài Node.js 24 trên máy chạy bộ thu và giải nén gói phát hành cùng phiên bản. Chuyển tệp cấu hình một cách an toàn sang máy chạy bộ thu, giữ nguyên tên tệp đã tải xuống và đặt vào thư mục tương ứng trong cột B. Nếu chạy nhiều bộ thu cho cùng một nền tảng, hãy giải nén từng bộ thu vào thư mục riêng để tách biệt dữ liệu.

Trên máy chạy bộ thu, vào thư mục Silk Reader vừa giải nén và chạy các lệnh sau.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Giữ cửa sổ dòng lệnh này hoạt động. Máy này chỉ cần chạy bộ thu đã chọn, không cần khởi động thêm Server.

#### Thêm đăng ký khi bộ thu trực tuyến

Quay lại bước 3 trong trình duyệt và hoàn tất cấu hình cho nền tảng đã chọn.

- **X** — Nhấn “Cấu hình ứng dụng X”, dùng ứng dụng X của bạn để cấp quyền qua OAuth 2.0, rồi chọn các tài khoản đang theo dõi, danh sách hoặc từng tác giả.
- **YouTube** — Thêm kênh và chọn danh mục, hoặc dùng các kênh đã đăng ký của tài khoản đã cấp quyền.
- **Xiaoyuzhou** — Thêm chương trình trực tiếp hoặc quét mã QR để đồng bộ đăng ký của tài khoản.

Sau khi bật ít nhất một đăng ký, nhấn “Xác nhận nguồn”.

### Bước 4 · Bắt đầu thu thập lần đầu

Kiểm tra mô hình, danh mục và nguồn rồi nhấn “Bắt đầu thu thập lần đầu”. Sau khi kiểm tra thành công ít nhất một đăng ký, nhấn “Vào Silk”. Ngay cả khi không có nội dung mới, bạn vẫn có thể xem kết quả trong “Lịch sử”.

<details>
<summary>Tùy chọn · Đọc từ xa trên điện thoại qua Cloudflare Tunnel và Zero Trust</summary>

Bạn có thể bỏ qua nếu chỉ đọc trên máy cục bộ. Khi đọc từ xa, **Access xác minh danh tính và Tunnel chuyển tiếp yêu cầu**. Trình duyệt dùng tên miền công khai, còn Server vẫn chỉ lắng nghe trên máy cục bộ. Bạn không cần mở cổng 3000 ra Internet.

1. **Giới hạn quyền truy cập trước.** Trong Cloudflare Zero Trust, vào “Access controls → Applications” để tạo [ứng dụng tự lưu trữ](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Chọn một tên miền phụ riêng đã kết nối với Cloudflare (chẳng hạn `silk.example.com`), để trống đường dẫn để bảo vệ toàn bộ trang. Thêm chính sách Allow chỉ cho phép địa chỉ email của bạn. Bạn có thể đăng nhập bằng [mã dùng một lần gửi qua email](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Kết nối máy cục bộ.** Vào “Networking → Tunnels” để [tạo đường hầm](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/). Làm theo hướng dẫn để chạy `cloudflared` trên máy chạy Server. Trong “Routes → Add route → Published application”, trỏ cùng tên miền đó đến `http://127.0.0.1:3000` (dùng cổng mà trình khởi chạy hiển thị). Bật **Protect with Access** và chọn ứng dụng vừa tạo.
3. **Kiểm tra phạm vi truy cập.** Mở trang chủ và `/api/version` trong cửa sổ ẩn danh trên điện thoại. Khi chưa đăng nhập, cả hai địa chỉ đều phải yêu cầu xác thực hoặc từ chối truy cập. Đăng nhập bằng email được phép rồi kiểm tra xem dòng thời gian có mở được không. Nếu chưa đăng nhập mà vẫn thấy nội dung, hãy tắt tuyến đó trước rồi kiểm tra chính sách Access.

**Giữ nguyên địa chỉ kết nối của bộ thu.** Dùng địa chỉ cục bộ nếu chạy cùng máy, hoặc địa chỉ HTTPS trong mạng riêng nếu chạy từ xa. Mã truy cập của bộ thu Silk không thay thế được việc đăng nhập trên trình duyệt. Bộ thu cũng chưa tích hợp [mã thông báo dịch vụ Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). Đừng mở quyền truy cập cho toàn bộ `/api/*` để giải quyết việc này.

</details>

## Sử dụng dữ liệu và quyền riêng tư

- **Máy lưu những gì?** Thiết bị triển khai lưu các đăng ký, bài đăng, thông tin đa phương tiện, trạng thái đã đọc, mục yêu thích, bản dịch và thông tin xác thực. Trình duyệt lưu tùy chọn lọc và phát nội dung. Không chia sẻ khóa, URL gọi lại khi cấp quyền hoặc cơ sở dữ liệu.
- **Khi bật truy cập từ xa thì sao?** Với cấu hình trên, Cloudflare xử lý thông tin định danh khi đăng nhập và các yêu cầu chuyển qua đường hầm. Hãy bảo vệ mã truy cập đường hầm.
- **Được phép sử dụng như thế nào?** Chỉ truy cập nội dung bạn được phép xem. Hãy tôn trọng bản quyền, giới hạn truy cập, [chính sách dành cho nhà phát triển X](https://docs.x.com/developer-terms/policy) và [điều khoản Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). Không dùng nội dung trên X để huấn luyện mô hình nền tảng. Silk sử dụng dịch vụ API của YouTube. Khi dùng các tính năng liên quan, bạn đồng ý với [Điều khoản dịch vụ YouTube](https://www.youtube.com/t/terms). Hãy đọc [Chính sách quyền riêng tư của Google](https://policies.google.com/privacy).
- **Làm sao để dừng và xóa dữ liệu?** Tạm dừng thu thập trong “Cài đặt → Đăng ký” và thu hồi quyền trên [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps) hoặc nền tảng tương ứng. Dữ liệu cũ vẫn được giữ cho đến khi bạn chủ động xóa. Để xóa toàn bộ dữ liệu của một bản cài đặt cá nhân, hãy dừng dịch vụ trước rồi xóa dữ liệu, thông tin xác thực, bộ nhớ trình duyệt và các bản sao lưu của bản cài đặt đó. Nếu dùng bản cài đặt của người khác, hãy liên hệ riêng với người vận hành để yêu cầu xóa dữ liệu.

[Giấy phép MIT](LICENSE) chỉ áp dụng cho phần mềm. Xem thêm [thông báo giấy phép của bên thứ ba](THIRD_PARTY_NOTICES).
