import { describe, expect, it } from 'vitest';

import { redisConnection } from './analysis.queue.js';

describe('analysis queue Redis connection', () => {
  it('preserves authentication, database and TLS settings from a Redis URL', () => {
    expect(redisConnection('rediss://queue-user:secret%21@example.test:6380/4')).toEqual({
      host: 'example.test',
      port: 6380,
      username: 'queue-user',
      password: 'secret!',
      db: 4,
      tls: {},
    });
  });

  it('uses Redis defaults when optional URL parts are absent', () => {
    expect(redisConnection('redis://localhost')).toEqual({ host: 'localhost', port: 6379, db: 0 });
  });
});
