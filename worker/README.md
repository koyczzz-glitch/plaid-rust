# Plaid Rust — Cloudflare Worker: вход через Steam и заказы

Воркер даёт сайту серверную часть, которой не может быть у статического GitHub Pages:

- **Вход через Steam (OpenID 2.0)** — редирект на `steamcommunity.com/openid/login`, проверка ответа у Steam (`check_authentication`), выдача токена сессии (KV, 30 дней).
- **Заказы** — `POST /api/orders` создаёт заказ со статусом `pending`; `GET /api/orders` отдаёт заказы игрока.
- **Ручное подтверждение оплаты** — админ-панель `GET /admin` (вводится токен `ADMIN_TOKEN`) показывает заказы и кнопку «Подтвердить оплату» (`POST /api/admin/orders/<id>/confirm` → статус `paid`).

## Маршруты

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/auth/steam?return=<url>` | старт входа через Steam |
| GET | `/auth/steam/callback` | проверка ответа Steam → редирект на сайт с `#steam_token=<token>` |
| GET | `/api/me` | профиль игрока (`Authorization: Bearer <token>`) |
| POST | `/api/orders` | создать заказ (`items`, `subtotal`, `discount`, `promo`) |
| GET | `/api/orders` | мои заказы |
| GET | `/api/admin/orders` | все заказы (`X-Admin-Token`) |
| POST | `/api/admin/orders/<id>/confirm` | подтвердить оплату (`X-Admin-Token`) |
| GET | `/admin` | HTML-панель администратора |

## Настройка

1. Создать KV namespace и привязать его к воркеру как `ORDERS` (`id` в `wrangler.toml` или в панели Cloudflare → Workers → Settings → Bindings).
2. Задать переменные: `SITE_URL` (`https://plaidrust.ru/`) и `ALLOWED_ORIGINS` (через запятую; по умолчанию уже разрешены `plaidrust.ru`, `www.plaidrust.ru`, `koyczzz-glitch.github.io` и `localhost`).
3. Задать секрет `ADMIN_TOKEN` — длинную случайную строку (например 48 hex-символов). Она вводится на странице `/admin`.
4. Задеплоить воркер и прописать его адрес в `window.PLAID_API` в `data.js` сайта, например:
   `window.PLAID_API = 'https://plaid-rust-auth.<поддомен>.workers.dev';`
5. Запушить сайт (ветка `main` репозитория `koyczzz-glitch/plaid-rust`).

Пока `window.PLAID_API` пуст, сайт работает в прежнем демо-режиме (вход по нику локально, заказы в браузере).

## Проверка

- `GET https://<worker>/` → `{"ok":true,"service":"plaid-rust-auth"}`
- `GET https://<worker>/auth/steam` → 302 на `steamcommunity.com/openid/login?...`
- `GET https://<worker>/admin` → страница админ-панели
- `GET https://<worker>/api/me` без токена → 401
