# MusksApps Tracker — trakermusks.layero.app

Самостоятельный сервис трекинга переходов для [MusksApps](https://musksapps.layero.app): короткие ссылки, редиректы, подсчёт кликов и админ-API для раздела «Переходы» в админке `musksapps`.

Стек: **Node.js 22 + TypeScript + Express 4 + PostgreSQL (`pg`)**. Без Supabase/Firebase, без WebSocket и long polling. Данные — в PostgreSQL, секреты — только в переменных окружения Layero.

## Что делает

| Метод | Путь | Доступ | Назначение |
| --- | --- | --- | --- |
| `GET` | `/healthz` | публичный | `200 { "status": "ok" }` |
| `GET` | `/` | ????????? | 302 ? `MAIN_SITE_URL`, ?????? ??????? ?? ????????? |
| `GET` | `/r/:code` | публичный | 302 → `target_url` активной ссылки + клик; иначе HTML 404 в стиле MusksApps |
| `GET` | `/api/admin/links` | Bearer | список ссылок с `clicks_total`, `clicks_today`, `last_click_at` |
| `POST` | `/api/admin/links` | Bearer | создать ссылку: `title`, `code`, `target_url` |
| `PATCH` | `/api/admin/links/:id` | Bearer | изменить `title` / `target_url` / `is_active` / `code` |
| `DELETE` | `/api/admin/links/:id` | Bearer | удалить ссылку (клики остаются в статистике) |
| `GET` | `/api/admin/overview?days=14` | Bearer | всего / сегодня / 7 дней, график по дням, топ ссылок и referrer-доменов |

Ограничения: `target_url` — только `http://` или `https://` (`javascript:`, `data:`, `file:` и т. п. отклоняются); код — `[a-z0-9-_]{2,32}`, уникальный; зарезервированы `root`, `healthz`, `api`, `r`, `admin`. Хранятся referrer, user-agent, UTM и SHA-256-хэш IP с солью; сырой IP не хранится и не логируется.

## Переменные окружения (`.env`)

| Переменная | Обязательна | Описание |
| --- | --- | --- |
| `PORT` | нет | Порт HTTP-сервера, по умолчанию `8080`. В Layero не задавайте — платформа прокидывает сама. |
| `DATABASE_URL` | да | PostgreSQL для таблиц трекера (`links`, `clicks`, `service_settings`). Миграции применяются автоматически при старте. |
| `TRACKER_ADMIN_TOKEN` | да | Bearer-токен для `/api/admin/*`, минимум 16 символов. Тот же, что в `musksapps`. |
| `MAIN_SITE_URL` | нет | Куда редиректит `/`, по умолчанию `https://musksapps.layero.app`. |
| `IP_HASH_SALT` | да | Соль для SHA-256-хэширования IP. |
| `PUBLIC_TRACKER_URL` | нет | Для поля `short_url` в админ-API, по умолчанию `https://trakermusks.layero.app`. |

## Локальный запуск

Нужны Node.js 22 (минимум 20.19) и PostgreSQL 14+.

```bash
npm install
cp .env.example .env        # заполнить значения
npm run dev                 # локально удобно указать PORT=8081
```

Если локально трекер работает на `:8081`, в `musksapps/.env` укажите:

```env
TRACKER_URL=http://127.0.0.1:8081
TRACKER_ADMIN_TOKEN=<тот же токен, что в tracker/.env>
```

и в `.env` трекера:

```env
PORT=8081
PUBLIC_TRACKER_URL=http://127.0.0.1:8081
MAIN_SITE_URL=http://127.0.0.1:8080
```

## Тесты и сборка

```bash
npm run typecheck
npm test                    # 10 тестов: редиректы, клики, админ-API, запрет javascript:-URL, 404
npm run build
npm start                   # node dist/index.js
```

Тесты используют `pg-mem` и не требуют поднятой базы или доступа в интернет.

## Деплой на Layero

- Репозиторий: `Dimonn788/musksapps-tracker`, root directory — `.` (`Dockerfile` и `layero.json` с `runtime: docker` лежат в корне).
- Домен: `https://trakermusks.layero.app`.
- Задайте переменные окружения из `.env.example` в панели Layero (без `PORT`).
- Проверка после деплоя: `GET https://trakermusks.layero.app/healthz` → `200 {"status":"ok"}`; `GET https://trakermusks.layero.app/` → `302` на `https://musksapps.layero.app`.

Dockerfile: multi-stage TypeScript build → `dist`, runtime `CMD ["node", "dist/index.js"]`.
