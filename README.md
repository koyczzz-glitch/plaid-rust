# Plaid Rust — исходники сайта

Одностраничный статический сайт с отдельными вкладками-маршрутами: `#/shop` (Привилегии), `#/servers` (Сервера), `#/tools` (Инструменты), `#/help` (Помощь). Каждая вкладка открывается и в отдельной вкладке браузера (например, `plaid-rust.html#/servers`).

- Вход: `index.html`
- Стили: `styles.css`
- Данные и локализация: `data.js`, `data-tools.js`, `data-help.js`
- Логика: `app-core.js` (язык, магазин, корзина, Steam-авторизация, сервера, помощь), `app-tools.js` (бинды, FPS, рейд, монументы, ошибки подключения)
- Готовая сборка: `../plaid-rust.html` (один самодостаточный файл)

## Сборка и проверка

```text
multitool-node --skill websites site.cjs bundle plaid-rust-site/index.html plaid-rust.html
multitool-node --skill websites site.cjs check plaid-rust.html
multitool-node --skill websites verify.cjs plaid-rust.html --actions <actions.json>
```

## Сервер и плагины

- `../plaid-server/PlaidMenu.cs` и `../plaid-server/PlaidMenu.json` — игровое меню `/menu` (привилегии, вайпы) для Oxide/Carbon.
- `../plaid-server/PLUGINS-AND-HOSTING.md` — где можно ставить свои плагины, список плагинов привилегий и расписание вайпов.

## Что заменить для реального запуска

- `window.STEAM_LOGIN_URL` в `data.js` — серверный адрес входа через Steam OpenID (например, `/auth/steam`). Пока пусто — работает локальный демо-вход.
- Товары, цены, адреса серверов и контакты — демонстрационные, лежат в `data*.js`.
