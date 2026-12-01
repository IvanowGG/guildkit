import { fileURLToPath } from 'node:url';
import { GlobalFonts, createCanvas, loadImage } from '@napi-rs/canvas';
import type { SKRSContext2D } from '@napi-rs/canvas';

export const CARD_WIDTH = 1024;
export const CARD_HEIGHT = 360;

export interface WelcomeCardInput {
  username: string;
  serverName: string;
  memberCount: number;
  /** PNG/JPEG/WebP bytes of the avatar; `null` draws an initial instead. */
  avatar: Buffer | null;
  colorFrom: string;
  colorTo: string;
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Normalise `#abc`, `abc`, `#AABBCC` to `#aabbcc`; returns `null` for invalid input. */
export function parseHexColor(input: string): string | null {
  const match = HEX.exec(input.trim());
  if (!match) return null;
  let hex = match[1]!.toLowerCase();
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  return `#${hex}`;
}

let fontsRegistered = false;
const FONT = 'GuildkitPoppins';

function registerFonts(): void {
  if (fontsRegistered) return;
  // Bundled so cards look identical on Windows, macOS and slim Linux containers without system fonts.
  const dir = new URL('../../../assets/fonts/', import.meta.url);
  GlobalFonts.registerFromPath(fileURLToPath(new URL('Poppins-Bold.ttf', dir)), FONT);
  GlobalFonts.registerFromPath(fileURLToPath(new URL('Poppins-Medium.ttf', dir)), FONT);
  fontsRegistered = true;
}

function roundedRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Shrink the font until the text fits, then ellipsize as a last resort. */
function fitText(ctx: SKRSContext2D, text: string, maxWidth: number, startSize: number, minSize: number, weight: number): string {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${FONT}, sans-serif`;
  while (ctx.measureText(text).width > maxWidth && size > minSize) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${FONT}, sans-serif`;
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function ordinalCount(n: number): string {
  return `#${n.toLocaleString('en-US')}`;
}

/** Render the welcome card as a PNG buffer. */
export async function renderWelcomeCard(input: WelcomeCardInput): Promise<Buffer> {
  registerFonts();
  const from = parseHexColor(input.colorFrom) ?? '#5865f2';
  const to = parseHexColor(input.colorTo) ?? '#eb459e';
  const canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = canvas.getContext('2d');

  // Background: diagonal gradient clipped to a rounded card.
  roundedRect(ctx, 0, 0, CARD_WIDTH, CARD_HEIGHT, 28);
  ctx.save();
  ctx.clip();
  const bg = ctx.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  bg.addColorStop(0, from);
  bg.addColorStop(1, to);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Soft decorative orbs.
  for (const [x, y, r, a] of [
    [880, -40, 220, 0.12],
    [980, 330, 160, 0.1],
    [120, 380, 140, 0.08],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
    ctx.fill();
  }

  // Frosted inner panel for contrast.
  roundedRect(ctx, 24, 24, CARD_WIDTH - 48, CARD_HEIGHT - 48, 22);
  ctx.fillStyle = 'rgba(12, 14, 28, 0.38)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Avatar with a gradient ring.
  const cx = 186;
  const cy = CARD_HEIGHT / 2;
  const radius = 100;
  const ring = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  ring.addColorStop(0, '#ffffff');
  ring.addColorStop(1, 'rgba(255, 255, 255, 0.55)');
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 8, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  let drewAvatar = false;
  if (input.avatar) {
    try {
      const image = await loadImage(input.avatar);
      ctx.drawImage(image, cx - radius, cy - radius, radius * 2, radius * 2);
      drewAvatar = true;
    } catch {
      // Corrupt or unsupported image: fall through to the initial.
    }
  }
  if (!drewAvatar) {
    const fill = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    fill.addColorStop(0, to);
    fill.addColorStop(1, from);
    ctx.fillStyle = fill;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 96px ${FONT}, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((input.username.trim()[0] ?? '?').toUpperCase(), cx, cy + 6);
  }
  ctx.restore();

  // Text block.
  const textX = 336;
  const maxWidth = CARD_WIDTH - textX - 64;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.font = `500 22px ${FONT}, sans-serif`;
  ctx.letterSpacing = '6px';
  ctx.fillText('WELCOME', textX, 112);
  ctx.letterSpacing = '0px';

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 12;
  const name = fitText(ctx, input.username, maxWidth, 64, 34, 700);
  ctx.fillText(name, textX, 184);
  ctx.shadowBlur = 0;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  const server = fitText(ctx, `to ${input.serverName}`, maxWidth, 28, 18, 500);
  ctx.fillText(server, textX, 228);

  // Member count pill.
  const pillText = `Member ${ordinalCount(input.memberCount)}`;
  ctx.font = `600 20px ${FONT}, sans-serif`;
  const pillWidth = ctx.measureText(pillText).width + 40;
  roundedRect(ctx, textX, 254, pillWidth, 42, 21);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.fillStyle = from;
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, textX + 20, 276);

  return canvas.toBuffer('image/png');
}

/** Fill `{user}`, `{username}`, `{server}` and `{count}` placeholders in a welcome message. */
export function formatWelcomeMessage(
  template: string,
  values: { userMention: string; username: string; serverName: string; memberCount: number },
): string {
  return template
    .replaceAll('{user}', values.userMention)
    .replaceAll('{username}', values.username)
    .replaceAll('{server}', values.serverName)
    .replaceAll('{count}', values.memberCount.toLocaleString('en-US'));
}
