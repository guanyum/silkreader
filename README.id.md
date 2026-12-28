# Silk Reader

**Keluar dari gelembung informasi. Semulus sutra.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · **[Bahasa Indonesia](README.id.md)** · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader adalah aplikasi baca yang Anda jalankan di server sendiri. Ikuti penulis di X, kanal YouTube, dan siniar Xiaoyuzhou. Silk memeriksa pembaruan secara berkala dan menampilkannya dalam satu linimasa.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Tonton demo dalam bahasa Inggris · 2 menit](assets/demo.en.mp4)

- **Baca konten dengan skor tertinggi lebih dulu.** Tampilkan postingan yang belum dibaca dalam 24 jam terakhir, pilih skor 6–10, lalu urutkan dari skor tertinggi. Silk otomatis menandai postingan sebagai sudah dibaca saat Anda menggulir.
- **Pilih konten berdasarkan kategori.** Saat berangkat kerja, pilih AI untuk mengikuti berita terbaru di X. Saat berolahraga, beralihlah ke Keuangan untuk menonton video panjang di YouTube.
- **Ikuti diskusi.** Pilih **Kutipan** untuk membaca postingan asli beserta tanggapannya. Terjemahkan teks langsung di postingan atau ajukan pertanyaan kepada AI.
- **Simpan untuk nanti.** Masukkan video ke **Baca nanti** jika belum sempat menontonnya. Temukan kembali artikel yang Anda simpan dengan kata kunci.

**Antarmuka dan terjemahan mendukung 15 bahasa.** Keduanya dapat diatur secara terpisah. Saat pertama kali dijalankan, Silk mengikuti bahasa peramban jika didukung. Jika tidak, Silk menggunakan bahasa Inggris. Anda dapat mengubahnya di **Setelan → Sistem**.

<details>
<summary>Lihat semua bahasa yang didukung</summary>

Mandarin sederhana, Inggris, Jepang, Korea, Prancis, Jerman, Spanyol, Portugis, Arab, Persia, Turki, Hindi, Indonesia, Vietnam, dan Thai.

</details>

![Linimasa desktop dengan filter status baca, skor, dan tanggal serta daftar kategori di sebelah kiri](assets/desktop.en.png)

<details>
<summary>Lihat linimasa di ponsel (kedua tangkapan layar menggunakan data contoh)</summary>

<img src="assets/mobile.en.png" width="340" alt="Linimasa satu kolom dan filter kategori di ponsel">

</details>

## Arsitektur

![Pengumpul X, YouTube, dan Xiaoyuzhou mengirim pembaruan ke Silk Server untuk ditampilkan di satu linimasa. Pengumpul dan server bisa berjalan di perangkat yang sama atau di perangkat dan lokasi berbeda.](assets/architecture.svg)

Pengumpul memeriksa pembaruan di setiap platform. Server menyimpan postingan dan status baca di SQLite. Anda dapat memilih model yang berbeda untuk kategorisasi, penilaian, terjemahan, dan percakapan. Saat Anda memutar audio atau video, peramban terhubung ke layanan media.

## Instalasi

Jalankan **Silk Server** terlebih dahulu. Buat instans dan unduh konfigurasinya melalui peramban. Kemudian gunakan berkas tersebut untuk menjalankan **pengumpul (Collector)**. Anda cukup menghubungkan satu platform untuk mulai membaca.

![Jalankan server, hubungkan model, konfirmasi kategori, dan tambahkan instans. Mulai pengumpul di perangkat yang sama atau berbeda. Setelah tersambung, tambahkan langganan dan mulai pengumpulan.](assets/install.svg)

Siapkan Node.js 24 dan shell POSIX. Gunakan langganan ChatGPT, API resmi OpenAI, atau API resmi DeepSeek. Platform dan penyedia model mungkin mengenakan biaya. Sebelum memasang, baca bagian Data dan privasi serta [pemberitahuan privasi](PRIVACY.md).

<details>
<summary>Salin petunjuk ini ke asisten pemrograman Anda</summary>

> Unduh paket rilis resmi Silk Reader dari halaman Releases di https://github.com/guanyum/silkreader dan periksa nilai SHA-256. Jika belum ada paket resmi, berhenti dan beri tahu saya. Pertahankan data yang ada dan jalankan server hanya di perangkat ini. Berikan alamat penyiapan, lalu tunggu sampai saya menguji model, mengonfirmasi kategori, membuat instans, dan mengunduh konfigurasi. Jalankan pengumpul di perangkat yang saya pilih. Pastikan instans sudah terhubung dan laporkan hasil pengumpulan pertama. Saya akan mengisi sendiri kunci dan informasi otorisasi.

</details>

### Jalankan Silk Server

Unduh [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz). Cocokkan nilai SHA-256 berkas dengan nilai di [halaman Releases](https://github.com/guanyum/silkreader/releases). Paket ini sudah mencakup ketiga pengumpul dan dependensi untuk menjalankannya.

Jalankan perintah berikut di direktori unduhan.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Biarkan terminal tetap terbuka. Di peramban pada perangkat yang sama, buka alamat yang muncul di terminal, biasanya `http://127.0.0.1:3000`. Panduan penyiapan tidak dilindungi proses masuk. Jangan membukanya ke internet publik.

### Langkah 1 · Hubungkan model AI

Pilih bahasa antarmuka dan bahasa tujuan terjemahan. Untuk langganan ChatGPT, ikuti petunjuk otorisasi dan tempel URL panggilan balik lengkap. Untuk API OpenAI atau DeepSeek, masukkan kunci API Anda. Pilih **Uji koneksi**.

<img src="assets/setup.png" width="350" alt="Langkah pertama dari empat langkah penyiapan, dengan pilihan bahasa dan model AI">

### Langkah 2 · Tinjau kategori

Gunakan kategori yang disarankan atau ubah nama dan urutannya. Anda juga bisa menambah dan menghapus kategori. Misalnya, ganti Investasi menjadi Keuangan. Pilih **Konfirmasi kategori**.

### Langkah 3 · Pilih sumber

**Buat instans terlebih dahulu.** Pilih **Tambah instans**, tentukan platform dan lokasi pemasangan, lalu masukkan alamat server yang dapat dijangkau oleh pengumpul.

- **A · Di server** — Gunakan alamat lokal yang ditampilkan di terminal.
- **B · Perangkat lain** — Siapkan akses HTTPS terbatas ke server melalui jaringan pribadi atau VPN. Masukkan alamat HTTPS yang dapat diakses dari perangkat pengumpul. Pengumpul X juga memerlukan dukungan WebSocket aman (WSS).

<img src="assets/instance.png" width="350" alt="Memilih perangkat untuk pengumpul YouTube dan memasukkan alamat server">

Pilih **Buat dan dapatkan konfigurasi** → **Unduh konfigurasi**. Setiap instans memiliki berkas konfigurasi sendiri. Pertahankan alamat server dan token di dalamnya, lalu lengkapi pengaturan platform.

| Platform | Persiapan sebelum menjalankan pengumpul |
| --- | --- |
| X | Biarkan konfigurasi seperti saat diunduh. Lakukan otorisasi setelah instans terhubung. |
| YouTube | Isi `COLLECTOR_YOUTUBE_API_KEY`. Sinkronisasi langganan akun juga memerlukan [akses hanya baca](YOUTUBE.md). Python 3 membantu mengenali Shorts. |
| Xiaoyuzhou | Anda bisa menambahkan siniar secara manual tanpa masuk. Untuk menyinkronkan langganan melalui kode QR, hapus `#` di awal baris `COLLECTOR_XYZ_CHROMIUM_PATH` dan masukkan jalur ke berkas eksekusi Chrome atau Chromium. |

**Jalankan pengumpul.** Pilih A atau B sesuai lokasi pemasangan. Contoh berikut menggunakan YouTube. Ganti `silk-youtube-api-4.env` dengan nama berkas yang Anda unduh dan gunakan direktori yang sesuai dengan platform Anda.

| Platform | A · Nama berkas lokal | B · Direktori pada perangkat pengumpul |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| 小宇宙 | `xyz.env` | `collector-xyz/` |

#### A · Di server

Peluncur membaca satu berkas konfigurasi lokal untuk setiap platform. Buka terminal kedua dan gunakan nama berkas di kolom A. Jika Anda mengatur `SILK_DATA_DIR` saat memulai server, gunakan jalur absolut yang sama di terminal ini. Jika muncul `EEXIST`, berkas yang ada tetap utuh. Periksa instans pemiliknya sebelum melanjutkan.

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

Di terminal server, tekan Ctrl+C lalu jalankan kembali `./start.sh`. Muat ulang halaman panduan penyiapan. Jika konfigurasi salah satu pengumpul keliru, peluncur menampilkan pesan kesalahan dan hanya melewati pengumpul tersebut. Server dan pengumpul lain yang dikonfigurasi dengan benar tetap berjalan. Setelah memperbaiki konfigurasi, tekan Ctrl+C lalu jalankan kembali `./start.sh`.

Selama peluncur berjalan, pengumpul YouTube atau Xiaoyuzhou yang berhenti akan dijalankan kembali secara otomatis. Jika pengumpul berulang kali berhenti, jeda antarpercobaan bertambah hingga maksimal 60 detik. Menekan Ctrl+C untuk menghentikan peluncur juga membatalkan percobaan berikutnya.

#### B · Perangkat lain

Biarkan server berjalan di perangkat semula. Pasang Node.js 24 di perangkat pengumpul dan ekstrak paket rilis dengan versi yang sama. Pindahkan berkas konfigurasi secara aman ke direktori pada kolom B di perangkat pengumpul. Pertahankan nama berkas aslinya. Jika ada beberapa instans untuk platform yang sama, ekstrak tiap instans ke direktori terpisah agar datanya tidak tercampur.

Di perangkat pengumpul, masuk ke direktori Silk Reader hasil ekstraksi dan jalankan perintah berikut.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Biarkan terminal tetap terbuka. Pada perangkat ini cukup jalankan pengumpul yang dipilih. Anda tidak perlu menjalankan server kedua.

#### Tambahkan langganan setelah instans terhubung

Kembali ke langkah 3 di peramban.

- **X** — Pilih **Atur aplikasi X**, beri otorisasi melalui OAuth 2.0 dengan aplikasi X milik Anda, lalu pilih akun yang Anda ikuti, daftar, atau penulis tertentu.
- **YouTube** — Tambahkan kanal dan pilih kategorinya, atau gunakan langganan dari akun yang telah Anda beri izin.
- **Xiaoyuzhou** — Tambahkan siniar secara langsung atau pindai kode QR untuk menyinkronkan langganan akun.

Aktifkan minimal satu langganan, lalu pilih **Konfirmasi sumber**.

### Langkah 4 · Mulai pengumpulan pertama

Periksa model, kategori, dan sumber. Pilih **Mulai pengumpulan**. Setelah setidaknya satu langganan berhasil diperiksa, pilih **Masuk ke Silk**. Anda dapat melihat hasilnya di **Aktivitas** meski belum ada konten baru.

<details>
<summary>Opsional · Baca dari jarak jauh di ponsel dengan Cloudflare Tunnel dan Zero Trust</summary>

Lewati bagian ini jika Anda hanya membaca di perangkat lokal. Untuk akses jarak jauh, **Access memverifikasi identitas dan Tunnel meneruskan permintaan**. Peramban memakai nama domain publik. Server tetap mendengarkan di alamat lokal tanpa perlu membuka port 3000 ke internet.

1. **Batasi akses terlebih dahulu.** Di Cloudflare Zero Trust, buka **Access controls → Applications** dan buat [aplikasi yang dihosting sendiri](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Pilih subdomain khusus yang dikelola Cloudflare, misalnya `silk.example.com`. Kosongkan jalur untuk melindungi seluruh situs. Tambahkan kebijakan Allow yang hanya mengizinkan alamat email Anda. Anda dapat masuk dengan [kode sekali pakai melalui email](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Hubungkan server.** Di **Networking → Tunnels**, [buat terowongan](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) dan ikuti petunjuk untuk menjalankan `cloudflared` di perangkat server. Di **Routes → Add route → Published application**, arahkan domain yang sama ke `http://127.0.0.1:3000` dengan port yang ditampilkan peluncur. Aktifkan **Protect with Access** dan pilih aplikasi yang baru Anda buat.
3. **Uji pembatasan akses.** Buka beranda dan `/api/version` di jendela privat peramban ponsel. Keduanya harus meminta autentikasi atau menolak akses. Masuk dengan email yang diizinkan dan pastikan linimasa dapat dibuka. Jika konten terlihat sebelum Anda masuk, nonaktifkan rute dan periksa kebijakan Access.

**Pertahankan alamat koneksi pengumpul.** Gunakan alamat lokal pada perangkat yang sama dan alamat HTTPS pribadi pada perangkat lain. Token instans Silk tidak dapat digunakan untuk masuk melalui peramban. Pengumpul belum mendukung [token layanan Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) secara bawaan. Jangan membuka akses bebas ke seluruh `/api/*`.

</details>

## Data dan privasi

- **Apa yang disimpan secara lokal?** Perangkat menyimpan langganan, postingan, informasi media, status baca, markah, terjemahan, dan kredensial. Peramban menyimpan filter dan preferensi pemutaran. Rahasiakan kunci, URL panggilan balik otorisasi, dan basis data.
- **Apa yang terjadi jika akses jarak jauh diaktifkan?** Dalam konfigurasi di atas, Cloudflare memproses identitas yang Anda gunakan untuk masuk dan permintaan yang diteruskan melalui terowongan. Simpan token terowongan dengan aman.
- **Bagaimana konten boleh digunakan?** Akses hanya konten yang diizinkan. Patuhi hak cipta, batas akses, [Kebijakan Pengembang X](https://docs.x.com/developer-terms/policy), dan [perjanjian Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). Jangan gunakan konten X untuk melatih model fondasi. Silk menggunakan layanan API YouTube. Dengan menggunakan fitur ini, Anda menyetujui [Persyaratan Layanan YouTube](https://www.youtube.com/t/terms). Baca [Kebijakan Privasi Google](https://policies.google.com/privacy).
- **Bagaimana cara menghentikan pengumpulan dan menghapus data?** Jeda pengumpulan di **Setelan → Sumber** dan cabut izin di [Google](https://myaccount.google.com/permissions), [X](https://x.com/settings/connected_apps), atau platform terkait. Data lama tetap tersimpan sampai Anda menghapusnya. Untuk mengosongkan instans pribadi sepenuhnya, hentikan layanan lalu hapus data, kredensial, penyimpanan peramban, dan cadangannya. Jika orang lain mengelola instans Anda, hubungi mereka secara pribadi untuk meminta penghapusan.

[Lisensi MIT](LICENSE) hanya berlaku untuk perangkat lunak. Lihat juga [pemberitahuan lisensi pihak ketiga](THIRD_PARTY_NOTICES).
