export interface TrackerConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  trackerAdminToken: string;
  mainSiteUrl: string;
  publicTrackerUrl: string;
  ipHashSalt: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = (env[name] ?? '').trim();
  if (!value) throw new Error(`Не задана обязательная переменная окружения ${name}`);
  return value;
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): TrackerConfig {
  const port = Number(env.PORT ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT должен быть целым числом от 1 до 65535');
  }

  const trackerAdminToken = required(env, 'TRACKER_ADMIN_TOKEN');
  if (trackerAdminToken.length < 16) {
    throw new Error('TRACKER_ADMIN_TOKEN должен содержать не менее 16 символов');
  }

  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port,
    databaseUrl: required(env, 'DATABASE_URL'),
    trackerAdminToken,
    mainSiteUrl: withoutTrailingSlash((env.MAIN_SITE_URL ?? 'https://musksapps.layero.app').trim()),
    publicTrackerUrl: withoutTrailingSlash((env.PUBLIC_TRACKER_URL ?? 'https://trakermusks.layero.app').trim()),
    ipHashSalt: required(env, 'IP_HASH_SALT'),
  };
}
