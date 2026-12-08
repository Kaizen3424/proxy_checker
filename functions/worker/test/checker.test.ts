import { describe, expect, it } from 'vitest';
import { gradeAnonymity, parseJudgeBody } from '../src/checker.js';

describe('parseJudgeBody', () => {
  it('parses our JSON judge', () => {
    const h = parseJudgeBody('{"ip":"1.2.3.4","headers":{"Via":"1.1 squid"}}');
    expect(h).toEqual({ via: '1.1 squid' });
  });

  it('parses azenv-style text', () => {
    const body = 'HTTP_USER_AGENT = curl/8\nHTTP_X_FORWARDED_FOR = 9.9.9.9\nREMOTE_ADDR = 5.5.5.5\n';
    const h = parseJudgeBody(body);
    expect(h).not.toBeNull();
    expect(h!['x_forwarded_for']).toBe('9.9.9.9');
    expect(h!['remote_addr']).toBe('5.5.5.5');
  });

  it('returns null on garbage', () => {
    expect(parseJudgeBody('hello world')).toBeNull();
  });
});

describe('gradeAnonymity', () => {
  const baseline = new Set(['host', 'user-agent', 'accept', 'x-forwarded-for', 'x-real-ip']);

  it('transparent when our egress IP leaks', () => {
    const h = { 'x-forwarded-for': '203.0.113.7, 198.51.100.4' };
    expect(gradeAnonymity(h, '203.0.113.7', baseline)).toBe('transparent');
  });

  it('anonymous when proxy adds hop headers not in baseline', () => {
    const h = { via: '1.1 squid', 'x-forwarded-for': '198.51.100.4' };
    expect(gradeAnonymity(h, '203.0.113.7', baseline)).toBe('anonymous');
  });

  it('elite when headers match baseline', () => {
    const h = { 'x-forwarded-for': '198.51.100.4', host: 'judge.example' };
    expect(gradeAnonymity(h, '203.0.113.7', baseline)).toBe('elite');
  });

  it('baseline-only xff with unknown egress grades elite (edge adds xff itself)', () => {
    const h = { 'x-forwarded-for': '0.0.0.0, 1.2.3.4' };
    // x-forwarded-for is in the baseline (our edge adds it on every request),
    // and no non-baseline hop headers were added → nothing proves proxy injection
    expect(gradeAnonymity(h, '', baseline)).toBe('elite');
  });
});
