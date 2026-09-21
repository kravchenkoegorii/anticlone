export const analysisQueueName = 'analysis';

export interface AnalysisQueuePayload {
  algorithmJobId: string;
}

export function redisConnection(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const database = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    ...(parsed.username === '' ? {} : { username: decodeURIComponent(parsed.username) }),
    ...(parsed.password === '' ? {} : { password: decodeURIComponent(parsed.password) }),
    db: Number.isFinite(database) ? database : 0,
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
