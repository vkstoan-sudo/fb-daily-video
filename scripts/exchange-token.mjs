/**
 * Tiện ích đổi Short-Lived User Token (lấy từ Graph API Explorer)
 * sang Never-Expiring Page Access Token và tự động cập nhật file .env cục bộ.
 *
 * Cách dùng:
 *  1. Điền FB_APP_SECRET vào file .env (lấy tại Meta Developers > App Settings > Basic).
 *  2. Lấy User Access Token ngắn hạn (có quyền pages_show_list, pages_read_engagement, pages_manage_posts)
 *     tại https://developers.facebook.com/tools/explorer/
 *  3. Chạy lệnh:
 *     npm.cmd run exchange-token -- "<SHORT_LIVED_USER_TOKEN>"
 *     (Hoặc kèm --page-id "<PAGE_ID>" nếu tài khoản quản lý nhiều Page)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

dotenv.config({ path: ENV_PATH });

function upsertEnvValue(content, key, value) {
  const regex = new RegExp(`^${key}=.*$`, 'm');
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  let shortToken = '';
  let targetPageId = (process.env.FB_PAGE_ID || '').trim();
  let idEnvKey = 'FB_PAGE_ID';
  let tokenEnvKey = 'FB_PAGE_ACCESS_TOKEN';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--page-id' && args[i + 1]) {
      targetPageId = args[++i].trim();
    } else if (args[i] === '--id-env' && args[i + 1]) {
      idEnvKey = args[++i].trim();
    } else if (args[i] === '--token-env' && args[i + 1]) {
      tokenEnvKey = args[++i].trim();
    } else if (!args[i].startsWith('--') && !shortToken) {
      shortToken = args[i].trim();
    }
  }

  const appId = (process.env.FB_APP_ID || '').trim();
  const appSecret = (process.env.FB_APP_SECRET || '').trim();
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();

  if (!appId || !appSecret) {
    throw new Error('Thiếu FB_APP_ID hoặc FB_APP_SECRET trong file .env.');
  }
  if (!shortToken) {
    throw new Error(
      'Vui lòng truyền Short-Lived User Token làm tham số:\n' +
        '  npm.cmd run exchange-token -- "<SHORT_LIVED_USER_TOKEN>"'
    );
  }

  // Bước 1: Đổi sang Long-Lived User Token (~60 ngày)
  console.log('[1/2] Đang đổi sang Long-Lived User Token...');
  const exchangeUrl = new URL(`https://graph.facebook.com/${graphVersion}/oauth/access_token`);
  exchangeUrl.searchParams.set('grant_type', 'fb_exchange_token');
  exchangeUrl.searchParams.set('client_id', appId);
  exchangeUrl.searchParams.set('client_secret', appSecret);
  exchangeUrl.searchParams.set('fb_exchange_token', shortToken);

  const exchangeRes = await fetch(exchangeUrl);
  const exchangeData = await exchangeRes.json();
  if (!exchangeRes.ok || exchangeData.error) {
    throw new Error(`Không đổi được Long-Lived User Token: ${JSON.stringify(exchangeData.error || exchangeData)}`);
  }

  const longUserToken = exchangeData.access_token;

  // Bước 2: Lấy danh sách Page và Never-Expiring Page Access Token
  console.log('[2/2] Đang lấy danh sách Facebook Pages...');
  const pagesUrl = new URL(`https://graph.facebook.com/${graphVersion}/me/accounts`);
  pagesUrl.searchParams.set('access_token', longUserToken);
  pagesUrl.searchParams.set('fields', 'id,name,access_token,category');

  const pagesRes = await fetch(pagesUrl);
  const pagesData = await pagesRes.json();
  if (!pagesRes.ok || pagesData.error) {
    throw new Error(`Không lấy được danh sách Pages: ${JSON.stringify(pagesData.error || pagesData)}`);
  }

  const pages = pagesData.data || [];
  if (pages.length === 0) {
    throw new Error('Không tìm thấy Facebook Page nào. Hãy kiểm tra lại quyền pages_show_list khi tạo token.');
  }

  let selectedPage = pages[0];
  if (targetPageId) {
    selectedPage = pages.find((p) => p.id === targetPageId);
    if (!selectedPage) {
      console.log('Danh sách Page hiện có:');
      pages.forEach((p) => console.log(`  - ${p.name} (ID: ${p.id})`));
      throw new Error(`Không tìm thấy Page có ID: ${targetPageId}`);
    }
  } else if (pages.length > 1) {
    console.log('Tài khoản của bạn đang quản lý nhiều Facebook Page:');
    pages.forEach((p) => console.log(`  - ${p.name} (ID: ${p.id})`));
    console.log('\nChạy lại lệnh kèm --page-id "<ID>" để chọn đúng Page cần lưu vào .env.');
    return;
  }

  // Cập nhật Page ID và Never-Expiring Page Access Token vào .env
  let envContent = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  envContent = upsertEnvValue(envContent, idEnvKey, selectedPage.id);
  envContent = upsertEnvValue(envContent, tokenEnvKey, selectedPage.access_token);
  fs.writeFileSync(ENV_PATH, envContent, 'utf8');

  console.log(`✅ Đã lưu Never-Expiring Page Access Token (${idEnvKey}, ${tokenEnvKey}) vào .env cho Page: ${selectedPage.name} (ID: ${selectedPage.id})`);
}

main().catch((err) => {
  console.error('❌ Lỗi:', err.message);
  process.exit(1);
});
