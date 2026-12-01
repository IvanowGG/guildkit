import { describe, expect, it } from 'vitest';
import { formatDuration, parseDuration } from '../src/lib/duration.js';

describe('parseDuration', () => {
  it.each([
    ['10s', 10_000],
    ['10m', 600_000],
    ['1h', 3_600_000],
    ['2d', 172_800_000],
    ['1w', 604_800_000],
    ['1h30m', 5_400_000],
    ['1h 30m', 5_400_000],
    ['2 days', 172_800_000],
    ['1 week 2 days', 777_600_000],
    ['1.5h', 5_400_000],
    ['  15MIN ', 900_000],
  ])('parses %j', (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it.each(['', '   ', '10', 'abc', '5m garbage', '-3h', '0m', '3 fortnights', 'h10'])('rejects %j', (input) => {
    expect(parseDuration(input)).toBeNull();
  });
});

describe('formatDuration', () => {
  it('formats compound durations', () => {
    expect(formatDuration(5_400_000)).toBe('1h 30m');
    expect(formatDuration(777_600_000)).toBe('1w 2d');
    expect(formatDuration(61_000)).toBe('1m 1s');
  });

  it('round-trips with parseDuration', () => {
    for (const text of ['1w 2d', '3h 5m', '45s']) {
      expect(formatDuration(parseDuration(text)!)).toBe(text);
    }
  });

  it('shows sub-second values as 0s', () => {
    expect(formatDuration(500)).toBe('0s');
  });
});
