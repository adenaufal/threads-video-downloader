# Threads Video Downloader

Ekstensi Chrome untuk mengunduh video dari Threads (threads.com dan threads.net).

## Fitur

- **Tombol Unduh di atas video.** Arahkan kursor ke video di Threads, lalu klik **Unduh** di pojok kanan atas video.
- **Daftar video di popup.** Klik ikon ekstensi di toolbar untuk melihat semua video di halaman, lalu unduh satu per satu atau klik **Unduh semua**.
- **Video carousel didukung.** Setiap video di dalam carousel diunduh sebagai file terpisah.
- **Nama file rapi.** File disimpan di folder `Threads` di lokasi unduhan Chrome:
  - `Threads/<username>_<kode-post>.mp4` untuk video tunggal
  - `Threads/<username>_<kode-post>_<nomor-slide>.mp4` untuk video di carousel
- **Bahasa Indonesia dan Inggris.** Bahasa mengikuti bahasa tampilan Chrome.
- **Mode terang dan gelap** di popup, mengikuti pengaturan sistem.

## Cara memasang

1. Unduh kode ini dengan salah satu cara berikut:
   - Klik **Code → Download ZIP** di halaman GitHub ini, lalu ekstrak file ZIP-nya.
   - Jalankan `git clone https://github.com/adenaufal/threads-video-downloader.git`.
2. Buka `chrome://extensions` di Chrome.
3. Aktifkan **Developer mode** (pojok kanan atas).
4. Klik **Load unpacked**.
5. Pilih folder hasil ekstrak atau clone (folder yang berisi `manifest.json`).
6. Opsional: klik ikon puzzle di toolbar, lalu sematkan (pin) **Threads Video Downloader**.

Kalau tab Threads sudah terbuka sebelum ekstensi dipasang, muat ulang tab itu dulu.

Versi minimum: Chrome 111. Browser lain berbasis Chromium (Edge, Brave, Opera) seharusnya juga bisa memakai cara yang sama, tetapi yang sudah diuji hanya Chromium.

## Cara memakai

**Cara 1 — langsung dari video**

1. Buka Threads, lalu cari postingan yang berisi video.
2. Arahkan kursor ke video. Tombol **Unduh** muncul di pojok kanan atas.
3. Klik **Unduh**. Pesan "Unduhan dimulai" muncul di bagian bawah layar.

Untuk carousel: geser ke slide video yang diinginkan, lalu klik **Unduh** di atas video itu.

**Cara 2 — dari popup**

1. Buka halaman Threads (beranda, profil, atau postingan).
2. Klik ikon ekstensi di toolbar.
3. Klik **Unduh** di baris video, atau **Unduh semua**.

Popup hanya menampilkan video dari postingan yang sudah dimuat di halaman. Gulir dulu untuk memuat postingan lain.

## Izin yang dipakai

| Izin | Untuk apa |
| --- | --- |
| `downloads` | Menyimpan file video ke folder unduhan. |
| Akses ke `threads.com` dan `threads.net` | Membaca data video di halaman Threads dan menampilkan tombol Unduh. |

Ekstensi ini tidak mengirim data ke server mana pun, tidak memakai analitik, dan tidak butuh login. File video diunduh langsung dari server video Threads (CDN Meta: `*.fbcdn.net`, `*.cdninstagram.com`). Ekstensi menolak alamat unduhan dari host lain.

## Cara kerjanya (singkat)

- Threads memutar video dari file MP4 di CDN Meta. Ekstensi mengunduh file yang sama dengan yang diputar, jadi kualitasnya sama dengan kualitas di Threads web.
- Data postingan (username, kode post, nomor slide) diambil dari data JSON di halaman dan dari respons GraphQL Threads saat halaman memuat postingan baru.

## Masalah yang mungkin muncul

- **Tombol Unduh tidak muncul.** Muat ulang halaman Threads. Kalau ekstensi baru dipasang atau diperbarui, tab lama belum memuat skrip ekstensi.
- **Pesan "File video tidak ditemukan".** Putar videonya sebentar, lalu coba lagi.
- **Unduhan gagal (misalnya "SERVER_FORBIDDEN").** Alamat video dari Threads punya masa berlaku. Muat ulang halaman, lalu unduh lagi.
- **Tiba-tiba tidak berfungsi sama sekali.** Threads bisa mengubah struktur situsnya kapan saja. Ekstensi ini mungkin perlu diperbarui jika itu terjadi.

## Catatan

Unduh hanya video yang boleh kamu simpan. Hormati hak cipta pembuat konten dan Ketentuan Threads.

## Struktur file

```
threads-video-downloader/
├── manifest.json          Konfigurasi ekstensi (Manifest V3)
├── _locales/              Teks antarmuka (en, id)
├── icons/                 Ikon ekstensi
└── src/
    ├── background.js      Service worker: memulai unduhan, membuat nama file
    ├── media.js           Membaca data video dari JSON Threads
    ├── page-hook.js       Menyalin respons GraphQL yang berisi video (dunia halaman)
    ├── content.js         Tombol Unduh, notifikasi, dan daftar video untuk popup
    ├── popup.html/.css/.js  Popup di toolbar
```
