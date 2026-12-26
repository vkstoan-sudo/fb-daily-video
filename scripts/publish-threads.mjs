/**
 * Script tự động đăng bài thảo luận + link video lên Threads qua Meta Threads API chính thức
 * (2 bước container chuẩn: POST /v1.0/{user_id}/threads -> POST /v1.0/{user_id}/threads_publish).
 *
 * Hỗ trợ cả 2 chế độ cấu hình Secret:
 *  - Riêng từng kênh: THREADS_USER_ID_<CHANNEL> & THREADS_TOKEN_<CHANNEL>
 *  - Dùng chung 1 tài khoản Threads cho cả 3 kênh: THREADS_USER_ID & THREADS_ACCESS_TOKEN
 *
 * Cách dùng:
 *  node scripts/publish-threads.mjs --channel luat-doi-song --date 2026-12-26 --slot morning
 *  node scripts/publish-threads.mjs --channel meo-ai --date 2026-12-26 --slot morning --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveRunKey,
  resolveHistoryPath,
} from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'meo-ai', date: getTodayVN(), slot: '', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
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

// Tạo nội dung chuẩn Threads (<= 500 ký tự, súc tích, kéo tranh luận + gắn link video)
function buildThreadsText({ script, channelConfig, fbUrl, ytUrl }) {
  const linkLine = ytUrl
    ? `▶️ Xem video 30s: ${ytUrl}`
    : fbUrl
      ? `🎬 Xem Reels 30s: ${fbUrl}`
      : '';

  const rawBody = (
    script.threads_post ||
    `${script.title || script.topic}\n\n${script.first_comment || channelConfig.first_comment_fallback || ''}`
  )
    .replace(/\r/g, '')
    .trim();

  const reserve = linkLine ? linkLine.length + 2 : 0;
  const maxBody = Math.max(120, 495 - reserve);
  const clippedBody = rawBody.length > maxBody ? `${rawBody.slice(0, maxBody - 1).trim()}…` : rawBody;

  return linkLine ? `${clippedBody}\n\n${linkLine}` : clippedBody;
}

// Đăng bài lên Threads theo luồng 2 bước chính thức của Meta
async function publishToThreads({ userId, accessToken, text }) {
  const baseUrl = `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}`;

  // Bước 1: Tạo Media Container (media_type=TEXT)
  console.log('[Threads 1/2] Đang tạo container bài viết...');
  const createRes = await fetch(`${baseUrl}/threads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      media_type: 'TEXT',
      text,
      access_token: accessToken,
    }),
  });
  const createData = await createRes.json();
  if (!createRes.ok || createData.error || !createData.id) {
    throw new Error(`Lỗi tạo container Threads: ${JSON.stringify(createData.error || createData)}`);
  }

  // Chờ ngắn 2 giây để container sẵn sàng xuất bản
  await new Promise((r) => setTimeout(r, 2000));

  // Bước 2: Xuất bản container lên trang Threads
  console.log(`[Threads 2/2] Đang xuất bản bài (creation_id=${createData.id})...`);
  const pubRes = await fetch(`${baseUrl}/threads_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      creation_id: createData.id,
      access_token: accessToken,
    }),
  });
  const pubData = await pubRes.json();
  if (!pubRes.ok || pubData.error || !pubData.id) {
    throw new Error(`Lỗi xuất bản Threads: ${JSON.stringify(pubData.error || pubData)}`);
  }

  // Lấy permalink (nếu có) để hiển thị link trực tiếp trong báo cáo Telegram
  let permalink = '';
  try {
    const pRes = await fetch(
      `https://graph.threads.net/v1.0/${pubData.id}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`
    );
    const pData = await pRes.json();
    if (pRes.ok && pData.permalink) permalink = pData.permalink;
  } catch {
    // Không chặn nếu không lấy được permalink
  }

  return {
    post_id: pubData.id,
    permalink,
  };
}

function attachThreadsToHistory({ historyPath, runKey, thResult }) {
  if (!fs.existsSync(historyPath)) return;
  try {
    const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!Array.isArray(history.posts)) return;
    const entry = history.posts.find((p) => (p.run_key || p.date) === runKey);
    if (entry) {
      entry.threads_post_id = thResult.post_id;
      if (thResult.permalink) entry.threads_url = thResult.permalink;
      fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');
    }
  } catch {
    // Không chặn luồng chính
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const channelConfig = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const scriptPath = path.join(dayDir, 'script.json');

  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const fbRes = readJsonSafe(path.join(dayDir, 'publish-result.json'));
  const ytRes = readJsonSafe(path.join(dayDir, 'youtube-result.json'));
  const fbUrl = fbRes?.video_id ? `https://www.facebook.com/reel/${fbRes.video_id}` : '';
  const ytUrl = ytRes?.url || (ytRes?.video_id ? `https://youtube.com/shorts/${ytRes.video_id}` : '');
  const text = buildThreadsText({ script, channelConfig, fbUrl, ytUrl });

  if (opts.dryRun) {
    console.log(`=== THREADS DRY RUN [${opts.channel}] (${text.length}/500 ký tự) ===`);
    console.log(text);
    return;
  }

  // Ưu tiên tài khoản Threads riêng của kênh, fallback sang tài khoản Threads dùng chung
  const chUserEnv = channelConfig.threads_user_id_env || '';
  const chTokenEnv = channelConfig.threads_token_env || '';
  const userId = ((chUserEnv && process.env[chUserEnv]) || process.env.THREADS_USER_ID || '').trim();
  const accessToken = ((chTokenEnv && process.env[chTokenEnv]) || process.env.THREADS_ACCESS_TOKEN || '').trim();

  if (!userId || !accessToken) {
    console.log(
      `⏭️ Bỏ qua đăng Threads cho kênh [${opts.channel}] vì chưa cấu hình THREADS_USER_ID / THREADS_ACCESS_TOKEN (hoặc secret riêng của kênh).`
    );
    return;
  }

  const result = await publishToThreads({ userId, accessToken, text });
  attachThreadsToHistory({
    historyPath: resolveHistoryPath(channelConfig),
    runKey,
    thResult: result,
  });

  fs.writeFileSync(path.join(dayDir, 'threads-result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(`✅ Đăng Threads thành công cho kênh [${opts.channel}]!`);
  console.log(`   - Post ID  : ${result.post_id}`);
  if (result.permalink) console.log(`   - Link     : ${result.permalink}`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi đăng Threads:', err.message);
  process.exit(1);
});
