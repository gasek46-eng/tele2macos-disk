# TeleDrive for macOS

[![Release](https://img.shields.io/github/v/release/gasek46-eng/tele2macos-disk?style=flat-square)](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)
[![Platform](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-blue?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](#)

Encrypted Telegram-backed virtual cloud drive for macOS with Forum Topics, phone-to-Mac sync, seekable media streaming, Google Drive / Yandex Disk transfer, and native Finder mounting without `macFUSE`.

👉 **[Download latest `.dmg` (Apple Silicon & Intel)](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)**

## Screenshots
| TeleDrive App | E2EE Mode (AES-256-GCM) | Private Telegram Storage |
| :---: | :---: | :---: |
| ![TeleDrive App](assets/screenshots/app-main.jpg) | ![TeleDrive E2EE](assets/screenshots/app-e2ee.jpg) | ![Telegram Channel](assets/screenshots/telegram-channel.jpg) |

[Полная инструкция на русском ниже](#инструкция-для-пользователя-ru)

## Features (EN)
- **Telegram Forum Supergroup & Topics**: Stores files in a private `TeleDrive` supergroup with Topics (`+` creates a topic & folder).
- **Phone ↔ Mac Sync (`🔄`)**: Scans incoming files sent manually from your phone into the group/topics and adds them to your drive.
- **Native Finder Mount without `macFUSE`**: Mounts `~/TeleDrive` via macOS built-in NFS (`rclone nfsmount`) while filtering macOS `.DS_Store` / `._*` junk.
- **E2EE or Readable in Telegram**: Toggle between AES-256-GCM chunk encryption or **Readable in Telegram (<2GB, no E2EE)** for direct playback inside Telegram.
- **Large File Streaming, Resume & FloodWait Guard**: Low-RAM streaming uploads & WebDAV `PUT`, adaptive 64 MB chunks for `>1 GB` files, automatic chunk resume on disconnect, `FloodWait` auto-pause, and HTTP Range `206` seekable playback.
- **Auto-Backup Watch Folder**: Watches a local folder with 4s debounce & junk filtering and uploads new files to `/Watch`.
- **Google Drive & Yandex Disk Sync**: Bidirectional transfer (`Cloud ↔ TeleDrive`) in the **Clouds** tab.
- **Extras**: SHA-256 deduplication, `.Trash` with Telegram chunk cleanup on purge, instant search, LRU disk cache, Launch at Login, Menu Bar live speed, responsive UI (`minWidth: 420`, `☰` drawer), RU/EN UI, Dark/Light themes, and GitHub update check.

---

# Инструкция для пользователя (RU)

**TeleDrive** превращает ваш аккаунт Telegram в безлимитный виртуальный диск на macOS: файлы хранятся в приватной супергруппе **`TeleDrive`** с подразделами (темами), а диск подключается в **Finder** (`~/TeleDrive`) без `macFUSE`.

## 1. Установка

### Вариант А — из готового `.dmg` (самый простой)
1. Скачайте последний `.dmg` со страницы **[Releases](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)** (`arm64` для Apple Silicon M1–M4 или `x64` для Intel).
2. Откройте файл и перетащите **TeleDrive** в папку **Программы (Applications)**.
3. **Первый запуск:** приложение без платной подписи Apple, поэтому при предупреждении macOS выполните в Терминале:
   ```bash
   xattr -cr /Applications/TeleDrive.app
   ```

### Вариант Б — сборка из исходников
```bash
git clone https://github.com/gasek46-eng/tele2macos-disk.git
cd tele2macos-disk
npm install
mkdir -p vendor && curl -fsSL https://downloads.rclone.org/rclone-current-osx-arm64.zip -o /tmp/rclone.zip && unzip -o -j /tmp/rclone.zip '*/rclone' -d vendor && chmod +x vendor/rclone && rm -f /tmp/rclone.zip
npm test
npm start         # запуск без сборки
npm run build:mac # сборка .dmg
```

## 2. Вход и основные функции
- **Вход в Telegram:** по QR-коду (поддерживает 2FA) или по номеру телефона. При первом входе автоматически создаётся приватная группа **`TeleDrive`** с темами.
- **Разделы группы (Topics):** кнопка **`+`** в левой панели создаёт подраздел (тему) в группе Telegram и одноимённую папку на диске.
- **Синхронизация с телефоном (`🔄`):** кнопка обновления в верхней панели подтягивает файлы, которые вы отправили в группу `TeleDrive` вручную с телефона.
- **Диск в Finder:** кнопка **Подключить** монтирует `~/TeleDrive`, а **Автозапуск при входе** запускает приложение при старте macOS.
- **Шифрование и формат:**
  - Задайте пароль и нажмите **Применить ключ** для шифрования **AES-256-GCM**.
  - Или оставьте пароль пустым и включите **Читаемо в Telegram (<2 ГБ, без E2EE)** — файлы будут видны и воспроизводимы прямо в чате Telegram.
- **Большие файлы и надёжность:** потоковый `WebDAV PUT` и загрузка без расхода RAM, адаптивные чанки (64 МБ для файлов `>1 ГБ`), докачка с прерванного чанка (`Resume`) и авто-пауза при `FloodWait`.
- **Автобэкап папки (`Watch Folder`):** следит за выбранной папкой (с задержкой 4 сек и фильтром мусора) и автоматически отправляет новые файлы в `/Watch`.
- **Облака (Перенос):** во вкладке **Облака (Перенос)** можно подключить **Google Drive** и **Яндекс Диск** и перекачивать файлы в обе стороны напрямую.
- **Интерфейс:** адаптивная вёрстка (сворачиваемое меню `☰` на узких окнах), переключение языка (**RU / EN**), темы (**☀️ / 🌙**), встроенный плеер для видео/аудио/фото, корзина с удалением чанков из Telegram и проверка обновлений с GitHub.
