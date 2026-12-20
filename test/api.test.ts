import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { newDb } from 'pg-mem';
import { createApp } from '../src/app.js';
import type { TrackerConfig } from '../src/config.js';
import { migrate, type DbPool } from '../src/db.js';
import { sha256Hex } from '../src/http.js';

const ADMIN_TOKEN = 'tracker-test-token-0123456789abcdef';
const IP_SALT = 'test-ip-salt-value';

const config: TrackerConfig = {
  nodeEnv: 'test',
  port: 0,
  databaseUrl: 'pg-mem://tracker-test',
  trackerAdminToken: ADMIN_TOKEN,
  mainSiteUrl: 'https://musksapps.layero.app',
  publicTrackerUrl: 'https://trakermusks.layero.app',
  ipHashSalt: IP_SALT,
};

test('tracker: редиректы, клики, админ-API и защита URL', async (t) => {
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  const adapter = memory.adapters.createPg();
  const pool = new adapter.Pool() as unknown as DbPool;
  await migrate(pool);

  const app = createApp({ pool, config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end().catch(() => undefined);
  });

  const jsonRequest = (path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      ...init,
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });

  let createdId = 0;

  await t.test('healthz отвечает 200', async () => {
    const response = await fetch(base + '/healthz');
    assert.equal(response.status, 200);
    const data = (await response.json()) as { status: string; service: string; db: string };
    assert.equal(data.status, 'ok');
    assert.equal(data.service, 'tracker');
    assert.equal(data.db, 'up');
  });

  await t.test('админ-API без токена и с неверным токеном возвращает 401', async () => {
    const without = await fetch(base + '/api/admin/links');
    assert.equal(without.status, 401);
    const data = (await without.json()) as { error: { code: string } };
    assert.equal(data.error.code, 'UNAUTHORIZED');

    const wrong = await fetch(base + '/api/admin/links', { headers: { Authorization: 'Bearer wrong-token-000000000000' } });
    assert.equal(wrong.status, 401);
  });

  await t.test('небезопасные target_url и некорректные коды отклоняются', async () => {
    const unsafeUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/file',
      '//example.com/no-scheme',
      'not-a-url',
    ];

    for (const targetUrl of unsafeUrls) {
      const response = await jsonRequest('/api/admin/links', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ title: 'Плохая ссылка', code: 'bad-link', target_url: targetUrl }),
      });
      assert.equal(response.status, 400, `должен быть отклонён URL: ${targetUrl}`);
      const data = (await response.json()) as { error: { code: string } };
      assert.equal(data.error.code, 'INVALID_TARGET_URL');
    }

    const badCodes = ['a', 'UPPER', 'root', 'healthz', 'api', 'r', 'admin', 'with space', 'русский', 'a'.repeat(33)];
    for (const code of badCodes) {
      const response = await jsonRequest('/api/admin/links', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ title: 'Плохой код', code, target_url: 'https://example.com/' }),
      });
      assert.equal(response.status, 400, `должен быть отклонён код: ${code}`);
    }
  });

  await t.test('создание ссылки, дубликат кода и короткий URL', async () => {
    const response = await jsonRequest('/api/admin/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Весенняя акция',
        code: 'spring_2026',
        target_url: 'https://example.com/landing?utm=1',
      }),
    });
    assert.equal(response.status, 201);
    const data = (await response.json()) as {
      link: { id: number; code: string; short_url: string; is_active: boolean; target_url: string };
    };
    createdId = data.link.id;
    assert.equal(data.link.code, 'spring_2026');
    assert.equal(data.link.short_url, 'https://trakermusks.layero.app/r/spring_2026');
    assert.equal(data.link.is_active, true);
    assert.equal(data.link.target_url, 'https://example.com/landing?utm=1');

    const duplicate = await jsonRequest('/api/admin/links', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ title: 'Дубль', code: 'spring_2026', target_url: 'https://example.com/other' }),
    });
    assert.equal(duplicate.status, 409);
    const duplicateData = (await duplicate.json()) as { error: { code: string } };
    assert.equal(duplicateData.error.code, 'CODE_TAKEN');
  });

  await t.test('GET / редиректит на musksapps и учитывает root-клик', async () => {
    const response = await fetch(base + '/', {
      redirect: 'manual',
      headers: {
        Referer: 'https://musksapps.layero.app/',
        'User-Agent': 'TrackerTest/1.0',
        'X-Forwarded-For': '203.0.113.10, 10.0.0.1',
      },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://musksapps.layero.app');

    const click = await pool.query<{ code: string; link_id: number | null; ip_hash: string; referrer: string }>(
      `SELECT code, link_id, ip_hash, referrer FROM clicks WHERE code = 'root' ORDER BY id DESC LIMIT 1`,
    );
    assert.equal(click.rows.length, 1);
    assert.equal(click.rows[0].link_id, null);
    assert.equal(click.rows[0].referrer, 'https://musksapps.layero.app/');
    assert.equal(click.rows[0].ip_hash, sha256Hex(`203.0.113.10:${IP_SALT}`));
    assert.notEqual(click.rows[0].ip_hash, '203.0.113.10');
  });

  await t.test('GET /r/:code редиректит, пишет клик, UTM и хэширует IP', async () => {
    const response = await fetch(base + '/r/spring_2026?utm_source=telegram&utm_medium=social&utm_campaign=spring', {
      redirect: 'manual',
      headers: {
        Referer: 'https://t.me/musksapps',
        'User-Agent': 'TrackerTest/2.0',
        'X-Forwarded-For': '198.51.100.7',
      },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://example.com/landing?utm=1');

    const click = await pool.query<{
      link_id: number;
      code: string;
      referrer: string;
      user_agent: string;
      ip_hash: string;
      utm_source: string;
      utm_medium: string;
      utm_campaign: string;
    }>('SELECT link_id, code, referrer, user_agent, ip_hash, utm_source, utm_medium, utm_campaign FROM clicks WHERE code = $1 ORDER BY id DESC LIMIT 1', [
      'spring_2026',
    ]);
    const row = click.rows[0];
    assert.equal(row.link_id, createdId);
    assert.equal(row.referrer, 'https://t.me/musksapps');
    assert.equal(row.user_agent, 'TrackerTest/2.0');
    assert.equal(row.ip_hash, sha256Hex(`198.51.100.7:${IP_SALT}`));
    assert.equal(row.utm_source, 'telegram');
    assert.equal(row.utm_medium, 'social');
    assert.equal(row.utm_campaign, 'spring');
  });

  await t.test('отключение ссылки даёт 404 в стиле MusksApps и не считает клик', async () => {
    const disable = await jsonRequest(`/api/admin/links/${createdId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(disable.status, 200);

    const before = await pool.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM clicks');
    const response = await fetch(base + '/r/spring_2026', { redirect: 'manual' });
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    const html = await response.text();
    assert.match(html, /Ссылка не найдена/);
    assert.match(html, /MusksApps/);
    const after = await pool.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM clicks');
    assert.equal(after.rows[0].count, before.rows[0].count);

    const unknown = await fetch(base + '/r/does-not-exist', { redirect: 'manual' });
    assert.equal(unknown.status, 404);
    assert.match(await unknown.text(), /Ссылка не найдена/);

    const enable = await jsonRequest(`/api/admin/links/${createdId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ is_active: true }),
    });
    assert.equal(enable.status, 200);
    const again = await fetch(base + '/r/spring_2026', { redirect: 'manual' });
    assert.equal(again.status, 302);
  });

  await t.test('список ссылок и overview отдают статистику', async () => {
    const linksResponse = await jsonRequest('/api/admin/links', { headers: authHeaders });
    assert.equal(linksResponse.status, 200);
    const linksData = (await linksResponse.json()) as {
      items: Array<{ id: number; clicks_total: number; clicks_today: number; last_click_at: string | null }>;
    };
    assert.equal(linksData.items.length, 1);
    assert.equal(linksData.items[0].id, createdId);
    assert.equal(linksData.items[0].clicks_total, 2);
    assert.equal(linksData.items[0].clicks_today, 2);
    assert.ok(linksData.items[0].last_click_at);

    const overviewResponse = await jsonRequest('/api/admin/overview?days=14', { headers: authHeaders });
    assert.equal(overviewResponse.status, 200);
    const overview = (await overviewResponse.json()) as {
      days: number;
      totals: { all_time: number; today: number; week: number };
      daily: Array<{ date: string; count: number }>;
      top_links: Array<{ code: string; clicks_total: number }>;
      top_referrers: Array<{ host: string; count: number }>;
    };
    assert.equal(overview.days, 14);
    assert.equal(overview.totals.all_time, 3); // root + клик до отключения + клик после включения
    assert.equal(overview.totals.today, 3);
    assert.equal(overview.totals.week, 3);
    assert.equal(overview.daily.length, 14);
    assert.equal(overview.daily[overview.daily.length - 1].count, 3);
    assert.equal(overview.top_links[0].code, 'spring_2026');
    assert.equal(overview.top_links[0].clicks_total, 2);
    assert.equal(overview.top_referrers[0].host, 'musksapps.layero.app');
    assert.equal(overview.top_referrers[0].count, 1);

    const weekOverview = await jsonRequest('/api/admin/overview?days=7', { headers: authHeaders });
    const weekData = (await weekOverview.json()) as { daily: unknown[]; days: number };
    assert.equal(weekData.days, 7);
    assert.equal(weekData.daily.length, 7);
  });

  await t.test('удаление ссылки и 404 для неизвестного админ-метода', async () => {
    const removed = await fetch(base + `/api/admin/links/${createdId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(removed.status, 204);

    const missing = await fetch(base + `/api/admin/links/${createdId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(missing.status, 404);

    const gone = await fetch(base + '/r/spring_2026', { redirect: 'manual' });
    assert.equal(gone.status, 404);

    const unknownAdmin = await jsonRequest('/api/admin/nope', { headers: authHeaders });
    assert.equal(unknownAdmin.status, 404);
    const unknownData = (await unknownAdmin.json()) as { error: { code: string } };
    assert.equal(unknownData.error.code, 'NOT_FOUND');
  });
});
