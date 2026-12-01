import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { CARD_HEIGHT, CARD_WIDTH, formatWelcomeMessage, parseHexColor, renderWelcomeCard } from '../src/features/welcome/card.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngSize(buffer: Buffer): { width: number; height: number } {
  // IHDR is always the first chunk: width/height are big-endian u32 at offsets 16 and 20.
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const base = { username: 'Ada Lovelace', serverName: 'Analytical Engines', memberCount: 1337, colorFrom: '#0ea5e9', colorTo: '#a855f7' };

describe('renderWelcomeCard', () => {
  it('produces a valid PNG of the expected size without an avatar', async () => {
    const png = await renderWelcomeCard({ ...base, avatar: null });
    expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    expect(pngSize(png)).toEqual({ width: CARD_WIDTH, height: CARD_HEIGHT });
    expect(png.length).toBeGreaterThan(10_000);
  });

  it('draws a provided avatar image', async () => {
    const avatarCanvas = createCanvas(64, 64);
    const actx = avatarCanvas.getContext('2d');
    actx.fillStyle = '#00ff00';
    actx.fillRect(0, 0, 64, 64);
    const png = await renderWelcomeCard({ ...base, avatar: avatarCanvas.toBuffer('image/png') });

    // The avatar centre (186, 180) must be the pure green we drew.
    const image = await loadImage(png);
    const check = createCanvas(CARD_WIDTH, CARD_HEIGHT);
    const cctx = check.getContext('2d');
    cctx.drawImage(image, 0, 0);
    const [r, g, b] = cctx.getImageData(186, 180, 1, 1).data;
    expect([r, g, b]).toEqual([0, 255, 0]);
  });

  it('falls back to the initial when the avatar bytes are garbage', async () => {
    const png = await renderWelcomeCard({ ...base, avatar: Buffer.from('not an image') });
    expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  });

  it('handles very long usernames and invalid colours', async () => {
    const png = await renderWelcomeCard({ ...base, username: 'x'.repeat(200), colorFrom: 'nope', colorTo: '', avatar: null });
    expect(pngSize(png)).toEqual({ width: CARD_WIDTH, height: CARD_HEIGHT });
  });
});

describe('parseHexColor', () => {
  it.each([
    ['#5865F2', '#5865f2'],
    ['5865f2', '#5865f2'],
    ['#abc', '#aabbcc'],
    [' #ABC ', '#aabbcc'],
  ])('normalises %j', (input, expected) => expect(parseHexColor(input)).toBe(expected));

  it.each(['', 'red', '#12345', '#ggg', '#1234567'])('rejects %j', (input) => expect(parseHexColor(input)).toBeNull());
});

describe('formatWelcomeMessage', () => {
  it('fills every placeholder', () => {
    const text = formatWelcomeMessage('Hi {user} ({username}), welcome to {server}! You are #{count}. {user}', {
      userMention: '<@1>',
      username: 'ada',
      serverName: 'Engines',
      memberCount: 12_345,
    });
    expect(text).toBe('Hi <@1> (ada), welcome to Engines! You are #12,345. <@1>');
  });
});
