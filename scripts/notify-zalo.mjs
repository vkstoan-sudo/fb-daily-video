/**
 * Gửi thông báo kết quả đăng bài lên Zalo qua:
 *  - Cách 1 (Chính thức): Zalo OA API v3 (khi cấu hình ZALO_OA_ACCESS_TOKEN và ZALO_USER_ID)
 *  - Cách 2 (Linh hoạt): Webhook trung gian (Make / n8n / bot Zalo tự host khi cấu hình ZALO_WEBHOOK_URL)
 *
 * Tự động bỏ qua an toàn (exit 0) nếu chưa cấu hình Secret Zalo.
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveRunKey,
} from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'meo-ai', date: getTodayVN(), slot: '', status: 'success' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (a === '--status' && argv[i + 1]) opts.status = argv[++i];
  }
  return opts;
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function sendViaZaloOA({ accessToken, userId, text }) {
  const res = await fetch('https://openapi.zalo.me/v3.0/oa/message/cs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      access_token: accessToken,
    },
    body: JSON.stringify({
      recipient: { user_id: userId },
      message: { text: text.slice(0, 2000) },
    }),
  });
  const data = await res.json();
  if (!res.ok || (typeof data.error === 'number' && data.error !== 0)) {
    throw new Error(`Zalo OA API lỗi: ${JSON.stringify(data)}`);
  }
  return data;
}

async function sendViaWebhook({ webhookUrl, payload }) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Zalo Webhook lỗi HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const oaToken = (process.env.ZALO_OA_ACCESS_TOKEN || '').trim();
  const userId = (process.env.ZALO_USER_ID || '').trim();
  const webhookUrl = (process.env.ZALO_WEBHOOK_URL || '').trim();

  if ((!oaToken || !userId) && !webhookUrl) {
    console.log(`⏭️ Bỏ qua Zalo cho kênh [${opts.channel}] vì chưa cấu hình ZALO_OA_ACCESS_TOKEN/ZALO_USER_ID hoặc ZALO_WEBHOOK_URL.`);
    return;
  }

  const channelConfig = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const script = readJsonSafe(path.join(dayDir, 'script.json'));
  const fbRes = readJsonSafe(path.join(dayDir, 'publish-result.json'));
  const ytRes = readJsonSafe(path.join(dayDir, 'youtube-result.json'));

  const pageName = channelConfig.page_name || opts.channel;
  const title = script?.title || script?.topic || `Video ${runKey}`;
  const fbUrl = fbRes?.video_id ? `https://www.facebook.com/reel/${fbRes.video_id}` : '';
  const ytUrl = ytRes?.url || (ytRes?.video_id ? `https://youtube.com/shorts/${ytRes.video_id}` : '');

  const summaryLines = [
    `${opts.status === 'success' ? '✅' : '❌'} [${pageName}] ${title}`,
    fbUrl ? `Facebook Reels: ${fbUrl}` : '',
    ytUrl ? `YouTube Shorts: ${ytUrl}` : '',
  ].filter(Boolean);
  const summaryText = summaryLines.join('\n');

  if (oaToken && userId) {
    await sendViaZaloOA({ accessToken: oaToken, userId, text: summaryText });
    console.log(`✅ Đã gửi thông báo qua Zalo OA cho [${opts.channel}].`);
  }

  if (webhookUrl) {
    await sendViaWebhook({
      webhookUrl,
      payload: {
        status: opts.status,
        channel: opts.channel,
        page_name: pageName,
        run_key: runKey,
        title,
        topic: script?.topic || '',
        caption: script?.caption || '',
        facebook_url: fbUrl,
        youtube_url: ytUrl,
        summary_text: summaryText,
      },
    });
    console.log(`✅ Đã gửi dữ liệu bài đăng sang Zalo Webhook cho [${opts.channel}].`);
  }
}

main().catch((err) => {
  console.error('❌ Lỗi gửi Zalo:', err.message);
  process.exit(1);
});
