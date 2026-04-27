export function parseRedisUrl(url: string): {
  host: string;
  port: number;
  password?: string;
  db?: number;
} {
  const parsed = new URL(url);
  const result: { host: string; port: number; password?: string; db?: number } = {
    host: parsed.hostname,
    port: parsed.port ? parseInt(parsed.port, 10) : 6379,
  };
  if (parsed.password) {
    result.password = decodeURIComponent(parsed.password);
  }
  const db = parsed.pathname.replace(/^\//, '');
  if (db) {
    result.db = parseInt(db, 10);
  }
  return result;
}
