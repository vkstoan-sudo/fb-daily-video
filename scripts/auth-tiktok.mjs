/**
 * Tiện ích lấy OAuth2 Refresh Token cho từng tài khoản TikTok (TikTok API v2)
 * và tự động lưu vào file .env cục bộ (chạy 1 lần cho mỗi kênh).
 *
 * Cách dùng:
 *  1. Điền TIKTOK_CLIENT_KEY và TIKTOK_CLIENT_SECRET vào .env
 *  2. Chạy lần lượt cho từng kênh:
 *     node scripts/auth-tiktok.mjs --channel vf3
 *     node scripts/auth-tiktok.mjs --channel meo-ai
 *     node scripts/auth-tiktok.mjs --channel phat-giao
 *     node scripts/auth-tiktok.mjs --channel luat-doi-song
 *  3. Mở đường dẫn OAuth hiện ra, đăng nhập đúng tài khoản TikTok của kênh đó và bấm Cho phép.
 *
 * Ghi chú:
 *  - Mặc định dùng Redirect URI HTTPS trên GitHub Pages (chuẩn TikTok Web App):
 *    https://vkstoan-sudo.github.io/auto-shorts-publisher/tiktok-callback.html
 *    Trang này sẽ tự chuyển tiếp code về http://127.0.0.1:53683/callback trên máy bạn.
 *  - Nếu tạo App dạng Desktop trên TikTok Developers, có thể thêm cờ --pkce và
 *    đặt TIKTOK_REDIRECT_URI=http://localhost:53683/callback trong .env.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, loadChannelConfig } from './channel-utils.mjs';

const ENV_PATH = path.join(ROOT_DIR, '.env');
dotenv.config({ path: ENV_PATH });

const PORT = 53683;
const DEFAULT_REDIRECT_URI =
  'https://vkstoan-sudo.github.io/auto-shorts-publisher/tiktok-callback.html';
const SCOPES = ['user.info.basic', 'video.publish', 'video.upload'].join(',');

function parseArgs(argv) {
  const opts = {
    channel: 'vf3',
    pkce: false,
    sandbox: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--pkce') opts.pkce = true;
    else if (argv[i] === '--sandbox') opts.sandbox = true;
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
  const envKey = channelConfig.tiktok_refresh_token_env || 'TIKTOK_REFRESH_TOKEN_MEO_AI';

  const clientKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
  const clientSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  const redirectUri = (process.env.TIKTOK_REDIRECT_URI || DEFAULT_REDIRECT_URI).trim();

  if (!clientKey || !clientSecret) {
    throw new Error('Thiếu TIKTOK_CLIENT_KEY hoặc TIKTOK_CLIENT_SECRET trong file .env.');
  }

  const state = crypto.randomBytes(16).toString('hex');
  let codeVerifier = '';

  const authUrl = new URL('https://www.tiktok.com/v2/auth/authorize/');
  authUrl.searchParams.set('client_key', clientKey);
  authUrl.searchParams.set('scope', SCOPES);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('state', state);

  // TikTok yêu cầu code_challenge dùng mã hóa HEX của SHA-256 (khác base64url chuẩn OAuth)
  if (opts.pkce) {
    codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('hex');
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
  }

  console.log(`\n🎵 Xác thực TikTok cho kênh [${opts.channel}] (${channelConfig.page_name || ''})`);
  console.log(`   - Redirect URI: ${redirectUri}`);
  console.log(`👉 Mở link sau trên trình duyệt và đăng nhập ĐÚNG tài khoản TikTok của kênh này:\n`);
  console.log(authUrl.toString());
  console.log(`\n⏳ Đang chờ callback tại http://127.0.0.1:${PORT}/callback ...`);

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
      if (url.pathname !== '/callback' && url.pathname !== '/callback/') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const err = url.searchParams.get('error');
      const errDesc = url.searchParams.get('error_description');
      const authCode = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');

      if (err || !authCode) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h2>❌ Xác thực TikTok bị hủy hoặc lỗi: ${err || 'thiếu code'} (${errDesc || ''})</h2>`);
        server.close();
        reject(new Error(`TikTok OAuth error: ${err || 'missing code'} ${errDesc || ''}`.trim()));
        return;
      }

      if (returnedState && returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>❌ Sai tham số bảo mật state. Vui lòng thử lại từ đầu.</h2>');
        server.close();
        reject(new Error('TikTok OAuth state mismatch'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>✅ Xác thực TikTok thành công! Bạn có thể đóng tab này và quay lại Antigravity.</h2>');
      server.close();
      resolve(authCode);
    });
    server.listen(PORT, '127.0.0.1');
  });

  // Đổi authorization code sang access_token + refresh_token
  const tokenParams = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (codeVerifier) {
    tokenParams.set('code_verifier', codeVerifier);
  }

  const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cache-Control': 'no-cache',
    },
    body: tokenParams,
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.refresh_token || tokenData.error) {
    throw new Error(`Không lấy được TikTok refresh_token: ${JSON.stringify(tokenData)}`);
  }

  // Kiểm tra tên tài khoản TikTok thực tế ứng với token vừa lấy
  let accountInfo = null;
  try {
    const userRes = await fetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username',
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      }
    );
    const userData = await userRes.json();
    accountInfo = userData?.data?.user || null;
  } catch {
    // Không chặn nếu chưa lấy được user info
  }

  let envContent = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  envContent = upsertEnvValue(envContent, envKey, tokenData.refresh_token);
  fs.writeFileSync(ENV_PATH, envContent, 'utf8');

  console.log(`\n✅ Đã lưu ${envKey} vào .env!`);
  if (accountInfo) {
    console.log(
      `   - Tài khoản TikTok xác thực: "${accountInfo.display_name || ''}" (@${accountInfo.username || 'unknown'}, open_id: ${accountInfo.open_id || ''})`
    );
  }
  console.log(`   - Scope được cấp: ${tokenData.scope || SCOPES}`);
  console.log(`   - Refresh token hạn dùng: ~${Math.round((tokenData.refresh_expires_in || 0) / 86400)} ngày (tự xoay vòng mỗi lần chạy)`);
}

main().catch((err) => {
  console.error('❌ Lỗi xác thực TikTok:', err.message);
  process.exit(1);
});
