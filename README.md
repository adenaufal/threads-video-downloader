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
   - Di halaman GitLab ini, klik **Code** di atas daftar file, lalu pilih **zip** di bagian **Source code**. Ekstrak file ZIP-nya.
   - Jalankan `git clone https://gitlab.com/adenaufal/threads-video-downloader.git`.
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
├── src/
│   ├── background.js      Service worker: memulai unduhan, membuat nama file
│   ├── media.js           Membaca data video dari JSON Threads
│   ├── page-hook.js       Menyalin respons GraphQL yang berisi video (dunia halaman)
│   ├── content.js         Tombol Unduh, notifikasi, dan daftar video untuk popup
│   └── popup.html/.css/.js  Popup di toolbar
├── test/                  Skrip uji (lihat bagian Pengujian)
└── LICENSE                Lisensi MIT
```

## Pengujian

Skrip uji ada di folder `test/` dan butuh Node.js 20 atau lebih baru. Ekstensi sendiri tidak butuh langkah ini.

```sh
cd test
npm install
npx playwright install chromium
```

Perintah terakhir mengunduh Chromium untuk uji di browser. Uji unit tidak memerlukannya.

| Perintah | Isi |
| --- | --- |
| `npm test` | Uji unit untuk `src/media.js` dengan data Threads buatan. Tanpa browser dan tanpa internet. |
| `npm run e2e` | Uji end-to-end di Chromium: dua postingan publik Threads (unduhan sungguhan), popup, dan satu halaman tiruan. Butuh internet. |
| `npm run visual` | Tangkapan layar tombol Unduh dan popup dalam bahasa Indonesia, mode terang dan gelap. Butuh internet. |
| `npm run download-race` | Mencoba memicu masalah Chromium yang menjadi alasan antrean unduhan di `src/background.js`. Masalah itu tidak muncul di setiap percobaan. Butuh internet. |

Bagian dalam `< >` adalah placeholder. Ganti dengan path di komputermu, atau hilangkan untuk memakai default:

```sh
node unit.mjs [<folder-ekstensi>] [<halaman-threads.html>]
node e2e.mjs [<folder-ekstensi>] [<folder-output>]
node visual.mjs [<folder-ekstensi>] [<folder-output>]
node download-race.mjs [<folder-ekstensi>] [<folder-output>]
```

- `<folder-ekstensi>`: folder yang berisi `manifest.json`. Default: folder di atas `test/`.
- `<halaman-threads.html>`: opsional. Halaman Threads yang kamu simpan sendiri. Uji unit lalu juga memeriksa semua video di halaman itu.
- `<folder-output>`: tempat tangkapan layar dan file unduhan. Default: `test/output/<nama-uji>/`. Setiap kali uji jalan, skrip membuat subfolder baru dengan waktu mulai sebagai nama. Skrip tidak menghapus isi folder output.

Uji end-to-end dan uji visual memakai postingan publik yang tercatat di `test/common.mjs`. Kalau postingan itu dihapus, ganti dengan postingan lain yang jenis medianya sama.

Variabel lingkungan `ONLY` memilih bagian uji end-to-end: A video tunggal, B carousel, C popup, D halaman tiruan. Contoh: `ONLY=AB npm run e2e` (PowerShell: `$env:ONLY='AB'; npm run e2e`).

## Lisensi

[MIT](LICENSE)
