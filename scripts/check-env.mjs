/**
 * Kiểm tra nhanh cấu hình .env và xác thực Facebook Page Access Token (chỉ đọc).
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

async function main() {
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const pageId = (process.env.FB_PAGE_ID || '').trim();
  const accessToken = (process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
  const postMode = (process.env.FB_POST_MODE || 'reels').trim();
  const reelsState = (process.env.FB_REELS_STATE || 'PUBLISHED').trim();

  console.log(`FB_APP_ID       : ${process.env.FB_APP_ID || '(chưa có)'}`);
  console.log(`FB_PAGE_ID      : ${pageId || '(chưa điền)'}`);
  console.log(`FB_TOKEN        : ${accessToken ? '(đã cấu hình)' : '(chưa điền)'}`);
  console.log(`FB_POST_MODE    : ${postMode}`);
  console.log(`FB_REELS_STATE  : ${reelsState}`);

  if (!pageId || !accessToken) {
    console.log('\n⚠️  Chưa đủ FB_PAGE_ID hoặc FB_PAGE_ACCESS_TOKEN trong .env.');
    process.exit(1);
  }

  const url = `https://graph.facebook.com/${graphVersion}/${pageId}?fields=id,name,fan_count&access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) {
    console.error('❌ Token hoặc Page ID không hợp lệ:', JSON.stringify(data.error || data));
    process.exit(1);
  }

  console.log(`✅ Kết nối thành công tới Facebook Page: "${data.name}" (ID: ${data.id})`);
}

main().catch((err) => {
  console.error('❌ Lỗi kiểm tra cấu hình:', err.message);
  process.exit(1);
});
