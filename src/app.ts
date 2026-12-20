import express, { type NextFunction, type Request, type Response } from 'express';
import type { TrackerConfig } from './config.js';
import type { DbPool } from './db.js';
import {
  asyncHandler,
  escapeHtml,
  getClientIp,
  HttpError,
  optionalText,
  queryString,
  safeEqual,
  sendError,
  sha256Hex,
} from './http.js';
import { CODE_REGEX, validateCode, validateTargetUrl, validateTitle } from './validation.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface LinkRow {
  id: number;
  code: string;
  title: string;
  target_url: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface LinkStatsRow {
  link_id: number;
  total: number;
  today: number;
  week: number;
  last_click_at: Date | null;
}

interface LinkView extends LinkRow {
  short_url: string;
  clicks_total: number;
  clicks_today: number;
  clicks_7d: number;
  last_click_at: Date | null;
}

export interface TrackerAppOptions {
  pool: DbPool;
  config: TrackerConfig;
}

function startOfTodayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function toDateKey(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseId(raw: string | undefined): number {
  if (!raw || !/^\d{1,9}$/.test(raw)) {
    throw new HttpError(400, 'INVALID_LINK_ID', 'Некорректный идентификатор ссылки');
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(400, 'INVALID_LINK_ID', 'Некорректный идентификатор ссылки');
  }
  return id;
}

function presentLink(row: LinkRow, config: TrackerConfig, stats?: Partial<LinkStatsRow>): LinkView {
  return {
    ...row,
    short_url: `${config.publicTrackerUrl}/r/${row.code}`,
    clicks_total: Number(stats?.total ?? 0),
    clicks_today: Number(stats?.today ?? 0),
    clicks_7d: Number(stats?.week ?? 0),
    last_click_at: stats?.last_click_at ?? null,
  };
}

async function getLinksWithStats(pool: DbPool, config: TrackerConfig): Promise<LinkView[]> {
  const todayStart = startOfTodayUtc();
  const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);

  const links = await pool.query<LinkRow>('SELECT * FROM links ORDER BY created_at DESC, id DESC');
  const stats = await pool.query<LinkStatsRow>(
    `SELECT link_id,
            COUNT(*)::int AS total,
            SUM(CASE WHEN clicked_at >= $1 THEN 1 ELSE 0 END)::int AS today,
            SUM(CASE WHEN clicked_at >= $2 THEN 1 ELSE 0 END)::int AS week,
            MAX(clicked_at) AS last_click_at
       FROM clicks
      WHERE link_id IS NOT NULL
      GROUP BY link_id`,
    [todayStart, weekStart],
  );

  const statsById = new Map<number, LinkStatsRow>();
  for (const row of stats.rows) statsById.set(Number(row.link_id), row);

  return links.rows.map((row) => presentLink(row, config, statsById.get(row.id)));
}

function renderNotFoundPage(config: TrackerConfig, code?: string): string {
  const safeCode = code ? escapeHtml(code.slice(0, 64)) : '';
  const homeUrl = escapeHtml(config.mainSiteUrl);

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Ссылка не найдена — MusksApps</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&family=Unbounded:wght@600;700&display=swap" rel="stylesheet">
<style>
  :root { --ink:#0F1115; --milk:#F7F1E6; --sky:#9BD8FF; --musk:#FFB35C; }
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body { min-height: 100vh; display: grid; place-items: center; padding: 24px; color: var(--milk); background: var(--ink); font-family: 'Manrope', system-ui, sans-serif; overflow-x: hidden; }
  body::before { content: ''; position: fixed; inset: 0; background-image: linear-gradient(to right, rgba(255,255,255,.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,.045) 1px, transparent 1px); background-size: 64px 64px; mask-image: radial-gradient(ellipse at 50% 40%, #000 20%, transparent 78%); pointer-events: none; }
  body::after { content: ''; position: fixed; width: 640px; height: 640px; right: -220px; top: -240px; border-radius: 999px; background: radial-gradient(circle, rgba(46,155,214,.3), transparent 66%); pointer-events: none; }
  .card { position: relative; width: 100%; max-width: 600px; padding: 36px 28px 32px; border: 1px solid rgba(255,255,255,.1); border-radius: 28px; background: rgba(23,26,32,.88); box-shadow: 0 44px 100px -50px rgba(0,0,0,.9); backdrop-filter: blur(14px); text-align: center; }
  .mark { width: 58px; height: 58px; margin: 0 auto 22px; display: block; filter: drop-shadow(0 8px 16px rgba(0,0,0,.35)); }
  .kicker { display: inline-flex; align-items: center; gap: 9px; margin: 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--sky); }
  .kicker::before { content: ''; width: 6px; height: 6px; border-radius: 2px; background: var(--musk); }
  h1 { margin: 18px 0 0; font-family: 'Unbounded', 'Manrope', sans-serif; font-size: clamp(1.9rem, 5vw, 2.8rem); line-height: 1.08; letter-spacing: -.045em; font-weight: 700; }
  p { margin: 16px auto 0; max-width: 430px; font-size: 15px; line-height: 1.7; color: rgba(247,241,230,.65); }
  code { display: inline-block; margin-top: 18px; padding: 7px 12px; border: 1px solid rgba(255,255,255,.1); border-radius: 999px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: rgba(247,241,230,.55); word-break: break-all; }
  a.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; margin-top: 26px; min-height: 52px; padding: 12px 26px; border-radius: 999px; background: var(--sky); color: var(--ink); font-size: 15px; font-weight: 800; text-decoration: none; box-shadow: 0 16px 36px -16px rgba(155,216,255,.55); transition: transform .25s ease, background .25s ease; }
  a.btn:hover { transform: translateY(-2px); background: #C9ECFF; }
  a.btn:focus-visible { outline: 2px solid var(--milk); outline-offset: 4px; }
  .foot { margin-top: 24px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: rgba(247,241,230,.35); }
</style>
</head>
<body>
  <main class="card">
    <svg class="mark" viewBox="0 0 64 64" aria-hidden="true">
      <defs><linearGradient id="tile" x1="8" y1="6" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFFBF4"/><stop offset="1" stop-color="#C9ECFF"/></linearGradient></defs>
      <rect x="3" y="3" width="58" height="58" rx="18" fill="url(#tile)"/>
      <path d="M19 44V21.8c0-1.5 1.8-2.2 2.8-1.2L32 29.6l10.2-9c1-1 2.8-.3 2.8 1.2V44" fill="none" stroke="#0F1115" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="45" y="12" width="6" height="6" rx="2" fill="#FFB35C"/>
    </svg>
    <p class="kicker">// 404 · Layero tracker</p>
    <h1>Ссылка не найдена</h1>
    <p>Возможно, код указан с ошибкой или ссылка уже отключена. Проверьте адрес или вернитесь на сайт MusksApps.</p>
    ${safeCode ? `<code>trakermusks.layero.app/r/${safeCode}</code>` : ''}
    <br>
    <a class="btn" href="${homeUrl}">Перейти на MusksApps <span aria-hidden="true">→</span></a>
    <div class="foot">trakermusks.layero.app · трекер переходов</div>
  </main>
</body>
</html>`;
}

export function createApp({ pool, config }: TrackerAppOptions): express.Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  const recordClick = async (req: Request, linkId: number | null, code: string): Promise<void> => {
    const ipHash = sha256Hex(`${getClientIp(req)}:${config.ipHashSalt}`);
    try {
      await pool.query(
        `INSERT INTO clicks (link_id, code, referrer, user_agent, ip_hash, utm_source, utm_medium, utm_campaign)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          linkId,
          code,
          optionalText(req.get('referer'), 1024),
          optionalText(req.get('user-agent'), 512),
          ipHash,
          optionalText(queryString(req.query.utm_source), 128),
          optionalText(queryString(req.query.utm_medium), 128),
          optionalText(queryString(req.query.utm_campaign), 128),
        ],
      );
    } catch (error) {
      console.error('[tracker] failed to record click:', error instanceof Error ? error.name : 'UnknownError');
    }
  };

  /* ── Публичные редиректы ──────────────────────────────────── */

  app.get(
    '/healthz',
    asyncHandler(async (_req, res) => {
      try {
        await pool.query('SELECT 1');
        res.status(200).json({ status: 'ok', service: 'tracker', db: 'up' });
      } catch {
        res.status(503).json({ status: 'error', service: 'tracker', db: 'down' });
      }
    }),
  );

  app.get(
    '/',
    asyncHandler(async (_req, res) => {
      // Прямые переходы на корень не считаем — статистика только по коротким ссылкам /r/:code.
      res.redirect(302, config.mainSiteUrl);
    }),
  );

  app.get(
    '/r/:code',
    asyncHandler(async (req, res) => {
      const code = String(req.params.code ?? '');
      if (!CODE_REGEX.test(code)) {
        res.status(404).type('html').send(renderNotFoundPage(config, code));
        return;
      }

      const result = await pool.query<LinkRow>('SELECT * FROM links WHERE code = $1 AND is_active = true', [code]);
      const link = result.rows[0];
      if (!link) {
        res.status(404).type('html').send(renderNotFoundPage(config, code));
        return;
      }

      await recordClick(req, link.id, link.code);
      res.redirect(302, link.target_url);
    }),
  );

  /* ── Админ-API трекера (Bearer-токен) ─────────────────────── */

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const token = match?.[1]?.trim() ?? '';
    if (!token || !safeEqual(token, config.trackerAdminToken)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      sendError(res, 401, 'UNAUTHORIZED', 'Требуется токен администратора трекера');
      return;
    }
    next();
  };

  const admin = express.Router();
  admin.use(requireAdmin);

  admin.get(
    '/links',
    asyncHandler(async (_req, res) => {
      res.json({ items: await getLinksWithStats(pool, config) });
    }),
  );

  admin.post(
    '/links',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const title = validateTitle(body.title);
      const code = validateCode(body.code);
      const targetUrl = validateTargetUrl(body.target_url);
      if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
        throw new HttpError(400, 'INVALID_IS_ACTIVE', 'Поле is_active должно быть true или false');
      }
      const isActive = body.is_active === undefined ? true : body.is_active;

      const existing = await pool.query<{ id: number }>('SELECT id FROM links WHERE code = $1', [code]);
      if (existing.rows.length > 0) {
        throw new HttpError(409, 'CODE_TAKEN', 'Ссылка с таким кодом уже существует');
      }

      let inserted: LinkRow;
      try {
        const result = await pool.query<LinkRow>(
          `INSERT INTO links (code, title, target_url, is_active)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [code, title, targetUrl, isActive],
        );
        inserted = result.rows[0];
      } catch (error) {
        if ((error as { code?: string } | null)?.code === '23505') {
          throw new HttpError(409, 'CODE_TAKEN', 'Ссылка с таким кодом уже существует');
        }
        throw error;
      }

      res.status(201).json({ link: presentLink(inserted, config) });
    }),
  );

  admin.patch(
    '/links/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existingResult = await pool.query<LinkRow>('SELECT * FROM links WHERE id = $1', [id]);
      const existing = existingResult.rows[0];
      if (!existing) {
        throw new HttpError(404, 'LINK_NOT_FOUND', 'Ссылка не найдена');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const sets: string[] = [];
      const params: unknown[] = [];
      let nextCode = existing.code;

      if (body.code !== undefined) {
        const code = validateCode(body.code);
        if (code !== existing.code) {
          const busy = await pool.query<{ id: number }>('SELECT id FROM links WHERE code = $1 AND id <> $2', [code, id]);
          if (busy.rows.length > 0) {
            throw new HttpError(409, 'CODE_TAKEN', 'Ссылка с таким кодом уже существует');
          }
        }
        params.push(code);
        sets.push(`code = $${params.length}`);
        nextCode = code;
      }

      if (body.title !== undefined) {
        const title = validateTitle(body.title);
        params.push(title);
        sets.push(`title = $${params.length}`);
      }

      if (body.target_url !== undefined) {
        const targetUrl = validateTargetUrl(body.target_url);
        params.push(targetUrl);
        sets.push(`target_url = $${params.length}`);
      }

      if (body.is_active !== undefined) {
        if (typeof body.is_active !== 'boolean') {
          throw new HttpError(400, 'INVALID_IS_ACTIVE', 'Поле is_active должно быть true или false');
        }
        params.push(body.is_active);
        sets.push(`is_active = $${params.length}`);
      }

      if (sets.length === 0) {
        throw new HttpError(400, 'NO_FIELDS', 'Передайте хотя бы одно поле для изменения');
      }

      params.push(id);
      let updated: LinkRow;
      try {
        const result = await pool.query<LinkRow>(
          `UPDATE links SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`,
          params,
        );
        updated = result.rows[0];
      } catch (error) {
        if ((error as { code?: string } | null)?.code === '23505') {
          throw new HttpError(409, 'CODE_TAKEN', 'Ссылка с таким кодом уже существует');
        }
        throw error;
      }

      res.json({ link: { ...presentLink(updated, config), code: nextCode } });
    }),
  );

  admin.delete(
    '/links/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const deleted = await pool.query<{ id: number }>('DELETE FROM links WHERE id = $1 RETURNING id', [id]);
      if (deleted.rows.length === 0) {
        throw new HttpError(404, 'LINK_NOT_FOUND', 'Ссылка не найдена');
      }
      res.status(204).end();
    }),
  );

  admin.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const daysRaw = Number(queryString(req.query.days) ?? 14);
      const days = Number.isFinite(daysRaw) ? Math.min(90, Math.max(1, Math.trunc(daysRaw))) : 14;

      const now = new Date();
      const todayStart = startOfTodayUtc();
      const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);
      const dailyStart = new Date(todayStart.getTime() - (days - 1) * DAY_MS);

      const allTime = await pool.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM clicks WHERE link_id IS NOT NULL');
      const today = await pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM clicks WHERE clicked_at >= $1 AND link_id IS NOT NULL',
        [todayStart],
      );
      const week = await pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM clicks WHERE clicked_at >= $1 AND link_id IS NOT NULL',
        [weekStart],
      );

      const recentClicks = await pool.query<{ clicked_at: Date | string }>(
        'SELECT clicked_at FROM clicks WHERE clicked_at >= $1 AND link_id IS NOT NULL',
        [dailyStart],
      );
      const byDay = new Map<string, number>();
      for (const row of recentClicks.rows) {
        const key = toDateKey(row.clicked_at);
        if (!key) continue;
        byDay.set(key, (byDay.get(key) ?? 0) + 1);
      }

      const daily: Array<{ date: string; count: number }> = [];
      for (let offset = 0; offset < days; offset += 1) {
        const date = new Date(dailyStart.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
        daily.push({ date, count: byDay.get(date) ?? 0 });
      }

      const links = await getLinksWithStats(pool, config);
      const topLinks = [...links]
        .sort((a, b) => {
          if (b.clicks_total !== a.clicks_total) return b.clicks_total - a.clicks_total;
          return new Date(b.last_click_at ?? 0).getTime() - new Date(a.last_click_at ?? 0).getTime();
        })
        .slice(0, 5)
        .map((link) => ({
          id: link.id,
          code: link.code,
          title: link.title,
          short_url: link.short_url,
          clicks_total: link.clicks_total,
          clicks_today: link.clicks_today,
          last_click_at: link.last_click_at,
        }));

      const referrers = await pool.query<{ referrer: string; count: number }>(
        `SELECT referrer, COUNT(*)::int AS count
           FROM clicks
          WHERE link_id IS NOT NULL AND referrer IS NOT NULL AND referrer <> ''
          GROUP BY referrer`,
      );
      const hostCounts = new Map<string, number>();
      for (const row of referrers.rows) {
        let host = 'Другие источники';
        try {
          host = new URL(row.referrer).hostname.replace(/^www\./i, '') || host;
        } catch {
          // Некорректный referrer просто относим к «Другим источникам».
        }
        hostCounts.set(host, (hostCounts.get(host) ?? 0) + Number(row.count));
      }
      const topReferrers = [...hostCounts.entries()]
        .map(([host, count]) => ({ host, count }))
        .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host))
        .slice(0, 5);

      res.json({
        generated_at: now.toISOString(),
        days,
        totals: {
          all_time: allTime.rows[0]?.count ?? 0,
          today: today.rows[0]?.count ?? 0,
          week: week.rows[0]?.count ?? 0,
        },
        daily,
        top_links: topLinks,
        top_referrers: topReferrers,
      });
    }),
  );

  admin.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Метод API трекера не найден');
  });

  app.use('/api/admin', admin);
  app.use('/api', (_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Метод API трекера не найден');
  });

  app.use((req, res) => {
    res.status(404).type('html').send(renderNotFoundPage(config, req.path.startsWith('/r/') ? req.path.slice(3) : undefined));
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    if (error instanceof HttpError) {
      sendError(res, error.status, error.code, error.message);
      return;
    }

    const maybeBodyError = error as { type?: string; status?: number } | null;
    if (maybeBodyError?.type === 'entity.parse.failed') {
      sendError(res, 400, 'INVALID_JSON', 'Некорректный формат запроса');
      return;
    }
    if (maybeBodyError?.type === 'entity.too.large') {
      sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Слишком большой запрос');
      return;
    }

    const errorName = error instanceof Error ? error.name : 'UnknownError';
    console.error(`[tracker] ${req.method} ${req.path} failed: ${errorName}`);
    sendError(res, 500, 'INTERNAL_ERROR', 'Что-то пошло не так. Попробуйте ещё раз чуть позже.');
  });

  return app;
}
