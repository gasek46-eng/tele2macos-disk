# TeleDrive for macOS

Encrypted Telegram-backed virtual cloud drive for macOS with seekable media streaming, SHA-256 deduplication, and native Finder mounting without `macFUSE`.

[Русская версия ниже](#teledrive-для-macos)

## Features (EN)
- **Native Finder Mount without `macFUSE`**: Uses macOS built-in NFS client via `rclone nfsmount` (`~/TeleDrive`).
- **E2EE Encryption (AES-256-GCM)**: Optional per-chunk (16 MB) end-to-end encryption with PBKDF2 key derivation.
- **Seekable Media Streaming (HTTP Range `206`)**: Stream and seek video/audio without downloading the full file, plus a built-in media preview player.
- **SHA-256 Deduplication**: Identical files are not uploaded to Telegram twice.
- **Trash (`.Trash`) & Instant Search**: Soft-delete with restore and fast local index search backed up to a pinned message in your private `TeleDrive` channel.
- **Disk LRU Cache**: Configurable cache size with automatic eviction.
- **Menu Bar App**: Quick mount/unmount, open in Finder, and live transfer progress.

## Setup & Build (macOS Apple Silicon)
```bash
npm install
mkdir -p vendor && curl -fsSL https://downloads.rclone.org/rclone-current-osx-arm64.zip -o /tmp/rclone.zip && unzip -o -j /tmp/rclone.zip '*/rclone' -d vendor && chmod +x vendor/rclone && rm -f /tmp/rclone.zip
npm test
npm start        # dev mode
npm run build:mac # build .dmg
```

---

# TeleDrive для macOS

Облачный виртуальный диск для macOS на базе вашего аккаунта Telegram с шифрованием, дедупликацией, стримингом медиа и нативным монтированием в Finder без `macFUSE`.

## Возможности (RU)
- **Монтирование в Finder без `macFUSE`**: использует встроенный в macOS NFS-клиент через `rclone nfsmount` (`~/TeleDrive`).
- **E2EE-шифрование (AES-256-GCM)**: опциональное сквозное шифрование каждого чанка (16 МБ) с выводом ключа через PBKDF2.
- **Стриминг видео и аудио (HTTP Range `206`)**: перемотка видео/аудио без скачивания всего файла целиком + встроенный плеер в окне приложения.
- **Дедупликация по SHA-256**: одинаковые файлы не загружаются в Telegram повторно.
- **Корзина (`.Trash`) и мгновенный поиск**: мягкое удаление с восстановлением и быстрый поиск по локальному индексу, который бэкапится в закреплённое сообщение приватного канала `TeleDrive`.
- **LRU-кэш на диске**: настраиваемый лимит кэша с автоматическим вытеснением старых чанков.
- **Menu Bar приложение**: быстрый доступ к монтированию, открытию в Finder и очереди загрузок.

## Установка и сборка (macOS Apple Silicon)
```bash
npm install
mkdir -p vendor && curl -fsSL https://downloads.rclone.org/rclone-current-osx-arm64.zip -o /tmp/rclone.zip && unzip -o -j /tmp/rclone.zip '*/rclone' -d vendor && chmod +x vendor/rclone && rm -f /tmp/rclone.zip
npm test
npm start        # режим разработки
npm run build:mac # сборка .dmg
```
