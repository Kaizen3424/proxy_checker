/**
 * Live smoke test — skipped unless RUN_LIVE=1.
 *   RUN_LIVE=1 npx vitest run test/live.smoke.test.ts
 * Validates the checker against real sources (network required).
 */

import { describe, expect, it } from 'vitest';
import { SOURCES, parseByKind } from '../src/sources.ts';
import { fetchText } from '../src/net.ts';
import { checkProxy } from '../src/checker.ts';
import { loadConfig } from '../src/config.ts';

// The live tests never touch Appwrite, but loadConfig validates credentials —
// feed it dummies.
const smokeEnv = {
  APPWRITE_PROJECT_ID: 'smoke',
  APPWRITE_API_KEY: 'smoke',
} as unknown as NodeJS.ProcessEnv;

describe('live smoke', () => {
  it('collects candidates from all enabled sources', async () => {
    if (!process.env['RUN_LIVE']) return;
    const cfg = loadConfig(smokeEnv);
    let total = 0;
    for (const src of SOURCES.filter((s) => s.enabled)) {
      try {
        const text = await fetchText(src.url, { timeoutMs: 25_000, userAgent: cfg.userAgent });
        const entries = parseByKind(src.kind, text);
        total += entries.length;
        expect(entries.length, src.id).toBeGreaterThan(0);
      } catch (e) {
        console.warn(`source ${src.id} failed: ${String(e)}`);
      }
    }
    expect(total).toBeGreaterThan(1000);
    console.log(`live collect total candidates: ${total}`);
  }, 240_000);

  it('checks a handful of real proxies end-to-end', async () => {
    if (!process.env['RUN_LIVE']) return;
    const cfg = loadConfig(smokeEnv);
    const text = await fetchText(
      'https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt',
      { timeoutMs: 25_000, userAgent: cfg.userAgent },
    );
    const candidates = parseByKind('txt', text).slice(0, 20);
    let alive = 0;
    for (const c of candidates) {
      const out = await checkProxy(c.ip, c.port, cfg, { needSsl: false, needJudge: false });
      if (out.alive) {
        alive++;
        expect(typeof out.exitIp).toBe('string');
      }
    }
    console.log(`live check: ${alive}/${candidates.length} alive`);
    expect(alive).toBeGreaterThanOrEqual(1);
  }, 300_000);
});
