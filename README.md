# TeleDrive for macOS

[![Release](https://img.shields.io/github/v/release/gasek46-eng/tele2macos-disk?style=flat-square)](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)
[![Platform](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-blue?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](#)

Encrypted Telegram-backed virtual cloud drive for macOS with seekable media streaming, SHA-256 deduplication, and native Finder mounting without `macFUSE`.

👉 **[Download latest `.dmg` (Apple Silicon & Intel)](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)**

## Screenshots
| TeleDrive App | E2EE Mode (AES-256-GCM) | Private Telegram Channel |
| :---: | :---: | :---: |
| ![TeleDrive App](assets/screenshots/app-main.jpg) | ![TeleDrive E2EE](assets/screenshots/app-e2ee.jpg) | ![Telegram Channel](assets/screenshots/telegram-channel.jpg) |

[Полная инструкция на русском ниже](#инструкция-для-пользователя-ru)

## Quick Start (EN)
- **Mount in Finder without `macFUSE`**: Uses macOS built-in NFS client via `rclone nfsmount` (`~/TeleDrive`).
- **E2EE Encryption (AES-256-GCM)**: Optional per-chunk (16 MB) encryption with PBKDF2 key derivation.
- **Seekable Media Streaming (`HTTP 206`)**: Stream video/audio without downloading the whole file.
- **SHA-256 Deduplication, `.Trash`, Instant Search & Disk LRU Cache**.

### Build from Source (Apple Silicon)
```bash
git clone https://github.com/gasek46-eng/tele2macos-disk.git
cd tele2macos-disk
npm install
mkdir -p vendor && curl -fsSL https://downloads.rclone.org/rclone-current-osx-arm64.zip -o /tmp/rclone.zip && unzip -o -j /tmp/rclone.zip '*/rclone' -d vendor && chmod +x vendor/rclone && rm -f /tmp/rclone.zip
npm test
npm run build:mac
```

---

# Инструкция для пользователя (RU)

**TeleDrive** превращает ваш аккаунт Telegram в безлимитный виртуальный диск на macOS: все файлы хранятся в вашем приватном канале `TeleDrive`, а сам диск подключается прямо в **Finder** (`~/TeleDrive`) без установки `macFUSE`.

---

## 1. Установка

### Вариант А — из готового `.dmg` (самый простой)
1. Скачайте последний `.dmg` со страницы **[Releases](https://github.com/gasek46-eng/tele2macos-disk/releases/latest)** (`arm64` для Apple Silicon M1–M4 или `x64` для Intel).
2. Откройте файл и перетащите **TeleDrive** в папку **Программы (Applications)**.
2. **Первый запуск (важно!):** приложение не подписано платным сертификатом Apple, поэтому macOS может показать предупреждение *«Не удаётся проверить разработчика»* или *«Файл повреждён»*.
   - Откройте **Терминал** и выполните:
     ```bash
     xattr -cr /Applications/TeleDrive.app
     ```
   - Либо: *Системные настройки → Конфиденциальность и безопасность → «Всё равно открыть»*.

### Вариант Б — сборка из исходников (если нет `.dmg`)
Потребуется [Node.js](https://nodejs.org/) (v20+). В терминале выполните:
```bash
git clone https://github.com/gasek46-eng/tele2macos-disk.git
cd tele2macos-disk
npm install
mkdir -p vendor
curl -fsSL https://downloads.rclone.org/rclone-current-osx-arm64.zip -o /tmp/rclone.zip
unzip -o -j /tmp/rclone.zip '*/rclone' -d vendor
chmod +x vendor/rclone
rm -f /tmp/rclone.zip
npm run build:mac
```
Готовый `.dmg` появится в папке `dist/`. Запустить без сборки можно командой `npm start`.

---

## 2. Первый вход в Telegram
1. Запустите **TeleDrive** — появится окно приложения и иконка в верхней строке меню (Menu Bar).
2. Войдите удобным способом:
   - **По QR-коду (быстрее всего):** нажмите **Generate QR Code**, откройте Telegram на телефоне → *Настройки → Устройства → Подключить устройство* и наведите камеру.
   - **По номеру телефона:** введите номер (`+7...`), нажмите **Send Code**, введите код из Telegram (и пароль 2FA, если включён).
3. После входа приложение автоматически создаст в вашем Telegram приватный канал **`TeleDrive`** (не удаляйте его — там лежат ваши файлы и резервная копия индекса).

---

## 3. Как пользоваться

### Работа с диском в Finder
- В левой панели нажмите **Mount** (или кликните по иконке TeleDrive в строке меню → **Mount in Finder**).
- Диск примонтируется в папку **`~/TeleDrive`** (кнопка **Open** сразу откроет её в Finder).
- Копируйте, переименовывайте и удаляйте файлы как на обычной флешке. Для удобства перетащите папку `TeleDrive` в боковое меню Finder (*Избранное*).

### Работа через окно приложения
- **Загрузка:** перетащите файлы прямо в окно TeleDrive (Drag & Drop) или нажмите **Upload**.
- **Стриминг видео и аудио:** кликните по фильму, музыке или картинке в списке — откроется встроенный плеер, который подгружает файл кусками по 16 МБ (перемотка работает без скачивания всего файла целиком).
- **Мгновенный поиск:** начните печатать в поле **Instant search...** — поиск идёт мгновенно по локальному индексу.
- **Корзина (Trash):** удаление переносит файл в раздел **Trash**. Его можно вернуть кнопкой **Restore** или удалить окончательно кнопкой **Delete**.

### Шифрование (E2EE)
- В блоке **E2EE & Format** можно либо включить шифрование (**Apply Key**), либо отметить **Readable in Telegram (<2GB, no E2EE)** — тогда файлы до ~1.9 ГБ будут загружаться одним файлом с оригинальным именем, и их можно будет открывать прямо в чате Telegram.
- Все новые файлы будут шифроваться локально алгоритмом **AES-256-GCM** перед отправкой в Telegram — никто (включая Telegram) не сможет прочитать их содержимое без вашего пароля.
- **Важно:** запомните пароль — восстановить зашифрованные файлы без него невозможно.

### Кэш
- В блоке **Storage & Cache** отображается количество файлов, общий объём и размер локального кэша (по умолчанию до 5 ГБ). Кнопка **Clear Cache** очищает локальные временные файлы, не удаляя ничего из Telegram.
