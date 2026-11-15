/**
 * Replace TURSO_AUTH_TOKEN in .env.local with a token copied to the
 * clipboard, then prove it works with one `select 1` against Turso.
 *
 * Short enough to type by hand (`npm run set-turso-token`) — copying a
 * longer command to paste it would overwrite the token on the clipboard,
 * which is exactly how the first attempt (2026-11-15) wrote a command line
 * into the file. The token is never printed.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const ENV_FILE = fileURLToPath(new URL('../.env.local', import.meta.url));

/** A Turso token is a JWT: three base64url parts, no whitespace. */
export function looksLikeToken(text) {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(text);
}

/** The env file with TURSO_AUTH_TOKEN set (replaced in place, or appended). */
export function withToken(envText, token) {
  const lines = envText.split(/\r?\n/);
  const index = lines.findIndex((line) => line.startsWith('TURSO_AUTH_TOKEN='));
  if (index >= 0) lines[index] = `TURSO_AUTH_TOKEN=${token}`;
  else lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `TURSO_AUTH_TOKEN=${token}`);
  return lines.join('\n');
}

function readClipboard() {
  return execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' }).trim();
}

async function main() {
  const token = readClipboard();
  if (!looksLikeToken(token)) {
    console.error(`剪贴板里不是 token（${token.length} 个字符，不是 eyJ… 开头的三段式）。在 Turso 控制台复制 token 后再运行，.env.local 没有改动。`);
    process.exitCode = 1;
    return;
  }
  const envText = readFileSync(ENV_FILE, 'utf8');
  const url = envText.match(/^TURSO_DATABASE_URL=(.*)$/m)?.[1]?.trim();
  if (!url) throw new Error('.env.local has no TURSO_DATABASE_URL');
  const client = createClient({ url, authToken: token });
  try {
    await client.execute('select 1');
  } catch (error) {
    console.error(`新 token 连不上 Turso（${error.message}），.env.local 没有改动。`);
    process.exitCode = 1;
    return;
  } finally {
    client.close();
  }
  writeFileSync(ENV_FILE, withToken(envText, token));
  console.log('已写入 .env.local，并已用它连通 Turso。');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
