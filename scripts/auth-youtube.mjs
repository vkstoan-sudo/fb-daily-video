/**
 * Tiện ích lấy OAuth2 Refresh Token cho từng kênh YouTube Brand Channel
 * và tự động lưu vào file .env cục bộ (chạy 1 lần cho mỗi kênh).
 *
 * Cách dùng:
 *  1. Điền YT_CLIENT_ID và YT_CLIENT_SECRET vào .env
 *  2. Chạy lần lượt cho từng kênh:
 *     node scripts/auth-youtube.mjs --channel meo-ai
 *     node scripts/auth-youtube.mjs --channel phat-giao
 *     node scripts/auth-youtube.mjs --channel luat-doi-song
 *  3. Mở đường dẫn OAuth hiện ra, chọn ĐÚNG Kênh Thương hiệu (Brand Channel) tương ứng và bấm Cho phép.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, loadChannelConfig } from './channel-utils.mjs';

const ENV_PATH = path.join(ROOT_DIR, '.env');
dotenv.config({ path: ENV_PATH });

const PORT = 53682;
const REDIRECT_URI = `http://localhost:${PORT}/callback`;
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
].join(' ');

function parseArgs(argv) {
  const opts = { channel: 'meo-ai' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
  }
  return opts;
}

function upsertEnvValue(content, key, value) {
  const regex = new RegExp(`^${key}=.*$`, 'm');
  if (regex.test(content)) return content.replace(regex, `${key}=${value}`);
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const channelConfig = loadChannelConfig(opts.channel);
  const envKey = channelConfig.yt_refresh_token_env || 'YT_REFRESH_TOKEN_MEO_AI';

  const clientIdEnv = channelConfig.yt_client_id_env || 'YT_CLIENT_ID';
  const clientSecretEnv = channelConfig.yt_client_secret_env || 'YT_CLIENT_SECRET';
  const clientId = (process.env[clientIdEnv] || process.env.YT_CLIENT_ID || '').trim();
  const clientSecret = (process.env[clientSecretEnv] || process.env.YT_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(`Thiếu ${clientIdEnv} hoặc ${clientSecretEnv} trong file .env.`);
  }

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent select_account');

  console.log(`\n🔐 Xác thực YouTube cho kênh [${opts.channel}] (${channelConfig.page_name || ''})`);
  console.log(`👉 Mở link sau trên trình duyệt và chọn ĐÚNG Kênh Thương hiệu tương ứng:\n`);
  console.log(authUrl.toString());
  console.log(`\n⏳ Đang chờ callback tại ${REDIRECT_URI} ...`);

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const err = url.searchParams.get('error');
      const authCode = url.searchParams.get('code');
      if (err || !authCode) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h2>Xác thực bị hủy hoặc lỗi: ${err || 'thiếu code'}</h2>`);
        server.close();
        reject(new Error(`Google OAuth error: ${err || 'missing code'}`));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>✅ Xác thực YouTube thành công! Bạn có thể đóng tab này và quay lại Antigravity.</h2>');
      server.close();
      resolve(authCode);
    });
    server.listen(PORT, '127.0.0.1');
  });

  // Đổi authorization code lấy refresh_token
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.refresh_token) {
    throw new Error(`Không lấy được refresh_token: ${JSON.stringify(tokenData)}`);
  }

  // Kiểm tra tên kênh YouTube thực tế ứng với token vừa lấy
  const chRes = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const chData = await chRes.json();
  const ytChannel = chData.items?.[0];

  let envContent = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  envContent = upsertEnvValue(envContent, envKey, tokenData.refresh_token);
  fs.writeFileSync(ENV_PATH, envContent, 'utf8');

  console.log(`\n✅ Đã lưu ${envKey} vào .env!`);
  if (ytChannel) {
    console.log(`   - Kênh YouTube xác thực: "${ytChannel.snippet?.title}" (ID: ${ytChannel.id})`);
  }
}

main().catch((err) => {
  console.error('❌ Lỗi xác thực YouTube:', err.message);
  process.exit(1);
});
