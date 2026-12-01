/**
 * Render a welcome card to disk without connecting to Discord, to try colours before `/welcome setup`.
 *
 *   npm run card:preview -- --name "Ada" --server "Night Owls" --count 1337 --from "#0ea5e9" --to "#a855f7" --out card.png
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { renderWelcomeCard } from '../features/welcome/card.js';

const { values } = parseArgs({
  options: {
    name: { type: 'string', default: 'New Member' },
    server: { type: 'string', default: 'My Server' },
    count: { type: 'string', default: '42' },
    from: { type: 'string', default: '#5865F2' },
    to: { type: 'string', default: '#EB459E' },
    avatar: { type: 'string' },
    out: { type: 'string', default: 'welcome-card.png' },
  },
});

const png = await renderWelcomeCard({
  username: values.name,
  serverName: values.server,
  memberCount: Number.parseInt(values.count, 10) || 1,
  avatar: values.avatar ? readFileSync(values.avatar) : null,
  colorFrom: values.from,
  colorTo: values.to,
});
writeFileSync(values.out, png);
console.log(`Wrote ${values.out} (${png.length.toLocaleString('en-US')} bytes)`);
