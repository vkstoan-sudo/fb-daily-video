/**
 * Script đăng video MP4 lên Facebook Page qua Facebook Graph API.
 * Hỗ trợ 2 chế độ (cấu hình trong .env):
 *  - FB_POST_MODE=reels : Đăng Facebook Reels 9:16 qua endpoint /{page-id}/video_reels (3 bước)
 *  - FB_POST_MODE=video : Đăng Video bài đăng thường qua endpoint graph-video.facebook.com/{page-id}/videos
 *
 * Cách dùng:
 *  node scripts/publish-fb.mjs --date 2026-12-22
 *  node scripts/publish-fb.mjs --date 2026-12-22 --dry-run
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
import { resolveShopeeOffer, appendShopeeToFirstComment } from './shopee-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

// Đọc tham số dòng lệnh (--channel, --date, --slot, --dry-run, --mode)
function parseArgs(argv) {
  const opts = {
    channel: 'meo-ai',
    date: getTodayVN(),
    slot: '',
    dryRun: false,
    mode: process.env.FB_POST_MODE || 'reels',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--channel' && argv[i + 1]) {
      opts.channel = argv[++i];
    } else if (arg === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
    } else if (arg === '--slot' && argv[i + 1]) {
      opts.slot = argv[++i];
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    }
  }
  return opts;
}

// Đăng Facebook Reels theo luồng 3 bước chuẩn của Meta Graph API
async function publishReels({ graphVersion, pageId, accessToken, videoPath, description, reelsState }) {
  const baseUrl = `https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`;
  const fileBuffer = fs.readFileSync(videoPath);
  const fileSize = fileBuffer.length;

  // Bước 1: Khởi tạo phiên upload (start)
  console.log('[Reels 1/3] Đang khởi tạo phiên upload...');
  const startRes = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      upload_phase: 'start',
      access_token: accessToken,
    }),
  });
  const startData = await startRes.json();
  if (!startRes.ok || startData.error) {
    throw new Error(`Lỗi khởi tạo Reels: ${JSON.stringify(startData.error || startData)}`);
  }

  const { video_id: videoId, upload_url: uploadUrl } = startData;
  if (!videoId || !uploadUrl) {
    throw new Error(`Phản hồi start thiếu video_id hoặc upload_url: ${JSON.stringify(startData)}`);
  }
  console.log(`[Reels 1/3] Nhận video_id=${videoId}`);

  // Bước 2: Tải dữ liệu nhị phân MP4 lên rupload.facebook.com
  console.log(`[Reels 2/3] Đang upload video (${(fileSize / (1024 * 1024)).toFixed(2)} MB)...`);
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(fileSize),
      'Content-Type': 'application/octet-stream',
    },
    body: fileBuffer,
  });
  const uploadData = await uploadRes.json();
  if (!uploadRes.ok || uploadData.error || uploadData.success === false) {
    throw new Error(`Lỗi upload file MP4 Reels: ${JSON.stringify(uploadData)}`);
  }
  console.log('[Reels 2/3] Upload file MP4 thành công.');

  // Bước 3: Hoàn tất và xuất bản (finish)
  console.log(`[Reels 3/3] Đang hoàn tất xuất bản (video_state=${reelsState})...`);
  const finishParams = new URLSearchParams({
    access_token: accessToken,
    video_id: videoId,
    upload_phase: 'finish',
    video_state: reelsState,
    description,
  });

  const finishRes = await fetch(`${baseUrl}?${finishParams.toString()}`, {
    method: 'POST',
  });
  const finishData = await finishRes.json();
  if (!finishRes.ok || finishData.error) {
    throw new Error(`Lỗi hoàn tất Reels: ${JSON.stringify(finishData.error || finishData)}`);
  }

  return {
    mode: 'reels',
    video_id: videoId,
    post_id: finishData.post_id || videoId,
    state: reelsState,
    raw: finishData,
  };
}

// Đăng Video bài đăng thường qua graph-video.facebook.com
async function publishStandardVideo({ graphVersion, pageId, accessToken, videoPath, title, description }) {
  const url = `https://graph-video.facebook.com/${graphVersion}/${pageId}/videos`;
  const fileBuffer = fs.readFileSync(videoPath);
  const form = new FormData();
  form.append('access_token', accessToken);
  form.append('title', title || '');
  form.append('description', description || '');
  form.append('published', 'true');
  form.append('source', new Blob([fileBuffer], { type: 'video/mp4' }), path.basename(videoPath));

  console.log(`[Video] Đang upload video (${(fileBuffer.length / (1024 * 1024)).toFixed(2)} MB)...`);
  const res = await fetch(url, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Lỗi đăng Video thường: ${JSON.stringify(data.error || data)}`);
  }

  return {
    mode: 'video',
    video_id: data.id,
    post_id: data.id,
    state: 'PUBLISHED',
    raw: data,
  };
}

// Tự động thả bình luận mở đầu (Auto First Comment) ngay sau khi đăng Reels để kéo tương tác & dẫn chéo sang YouTube
async function postFirstComment({ graphVersion, postId, videoId, accessToken, message }) {
  if (!message) return null;
  // Chờ 5 giây để Facebook khởi tạo xong đối tượng bài viết
  await new Promise((r) => setTimeout(r, 5000));
  const targets = [...new Set([postId, videoId].filter(Boolean))];
  for (const targetId of targets) {
    try {
      const url = `https://graph.facebook.com/${graphVersion}/${targetId}/comments`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          access_token: accessToken,
          message,
        }),
      });
      const data = await res.json();
      if (res.ok && data.id) {
        return { comment_id: data.id, target_id: targetId };
      }
      console.warn(`  [First Comment] Thử trên ${targetId} chưa được:`, JSON.stringify(data.error || data));
    } catch (err) {
      console.warn(`  [First Comment] Lỗi trên ${targetId}: ${err.message}`);
    }
  }
  return null;
}

// Ghi nhận lịch sử bài đã đăng vào file history riêng của từng kênh
function recordHistory({ historyPath, channel, date, slot, runKey, script, publishResult }) {
  let history = { posts: [] };
  if (fs.existsSync(historyPath)) {
    try {
      history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
      if (!Array.isArray(history.posts)) history.posts = [];
    } catch {
      history = { posts: [] };
    }
  }

  const idx = history.posts.findIndex((p) => (p.run_key || p.date) === runKey);
  const entry = {
    channel,
    run_key: runKey,
    date,
    slot: slot || 'daily',
    episode: script.episode || history.posts.length + 1,
    topic: script.topic,
    title: script.title,
    mode: publishResult.mode,
    video_id: publishResult.video_id,
    post_id: publishResult.post_id,
    state: publishResult.state,
    published_at: new Date().toISOString(),
  };

  if (idx >= 0) {
    history.posts[idx] = entry;
  } else {
    history.posts.push(entry);
  }

  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');
  return historyPath;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const channelConfig = loadChannelConfig(opts.channel);
  const historyPath = resolveHistoryPath(channelConfig);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const scriptPath = path.join(dayDir, 'script.json');
  const videoPath = path.join(dayDir, 'reel.mp4');

  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Không tìm thấy file video: ${videoPath}. Hãy chạy npm run render trước.`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const fileStat = fs.statSync(videoPath);
  const description = script.caption || script.title || '';

  if (opts.dryRun) {
    console.log('=== DRY RUN (KHÔNG ĐĂNG LÊN FACEBOOK) ===');
    console.log(`Ngày       : ${opts.date}`);
    console.log(`Chế độ     : ${opts.mode}`);
    console.log(`Video MP4  : ${videoPath} (${(fileStat.size / (1024 * 1024)).toFixed(2)} MB)`);
    console.log(`Chủ đề     : ${script.topic}`);
    console.log(`Tiêu đề    : ${script.title}`);
    console.log(`Caption    :\n${description}`);
    return;
  }

  const graphVersion = process.env.FB_GRAPH_VERSION || 'v22.0';
  const pageIdEnv = channelConfig.fb_page_id_env || 'FB_PAGE_ID';
  const tokenEnv = channelConfig.fb_token_env || 'FB_PAGE_ACCESS_TOKEN';
  const pageId = (process.env[pageIdEnv] || '').trim();
  const accessToken = (process.env[tokenEnv] || '').trim();
  const reelsState = (process.env.FB_REELS_STATE || 'PUBLISHED').trim().toUpperCase();

  if (!pageId || !accessToken) {
    throw new Error(
      `Thiếu ${pageIdEnv} hoặc ${tokenEnv} cho kênh "${opts.channel}" (${channelConfig.page_name || ''}).`
    );
  }

  let result;
  if (opts.mode === 'video') {
    result = await publishStandardVideo({
      graphVersion,
      pageId,
      accessToken,
      videoPath,
      title: script.title,
      description,
    });
  } else {
    result = await publishReels({
      graphVersion,
      pageId,
      accessToken,
      videoPath,
      description,
      reelsState,
    });
  }

  // Tự động thả bình luận đầu tiên (kéo tranh luận + gắn link YouTube Shorts + link Shopee Affiliate khớp chủ đề)
  if (result.state !== 'DRAFT') {
    const baseComment = (script.first_comment || channelConfig.first_comment_fallback || '').trim();
    const ytLink = (channelConfig.youtube_channel_url || '').trim();
    const shopeeOffer = resolveShopeeOffer({
      channelId: opts.channel,
      title: script.title,
      topic: script.topic,
      text: script.caption,
    });
    const commentWithYt = [
      baseComment,
      ytLink ? `▶️ Xem trọn bộ Series trên YouTube Shorts: ${ytLink}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const fullComment = appendShopeeToFirstComment(commentWithYt, shopeeOffer);

    if (fullComment) {
      const commentRes = await postFirstComment({
        graphVersion,
        postId: result.post_id,
        videoId: result.video_id,
        accessToken,
        message: fullComment,
      });
      if (commentRes) {
        result.first_comment_id = commentRes.comment_id;
        console.log(
          `💬 Đã tự động thả bình luận mồi đầu tiên (Comment ID: ${commentRes.comment_id}${
            shopeeOffer ? ` | 🛒 Shopee: ${shopeeOffer.matchedKeyword}` : ''
          })`
        );
      }
    }
  }

  const historyPathSaved = recordHistory({
    historyPath,
    channel: opts.channel,
    date: opts.date,
    slot: opts.slot,
    runKey,
    script,
    publishResult: result,
  });
  const receiptPath = path.join(dayDir, 'publish-result.json');
  fs.writeFileSync(receiptPath, JSON.stringify(result, null, 2), 'utf8');

  console.log(`✅ Đăng Facebook thành công cho kênh [${opts.channel}] (${channelConfig.page_name || pageId})!`);
  console.log(`   - Chế độ   : ${result.mode} (${result.state})`);
  console.log(`   - Video ID : ${result.video_id}`);
  console.log(`   - Post ID  : ${result.post_id}`);
  console.log(`   - Lịch sử  : ${historyPathSaved}`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi đăng Facebook:', err.message);
  process.exit(1);
});
