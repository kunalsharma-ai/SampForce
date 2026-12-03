import { describe, expect, it } from 'vitest';
import { browserEnv } from './page-renderer';

describe('browserEnv', () => {
  it('keeps the server environment but not the preloaded memory allocator', () => {
    const env = browserEnv({ PATH: '/usr/bin', TZ: 'UTC', LD_PRELOAD: '/usr/local/lib/libjemalloc.so.2', MALLOC_CONF: 'background_thread:true', EMPTY: undefined });
    expect(env).toEqual({ PATH: '/usr/bin', TZ: 'UTC' });
  });
});
