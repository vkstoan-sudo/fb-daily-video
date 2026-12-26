/**
 * Script tự động đăng video MP4 (9:16, < 60s) thành YouTube Shorts
 * qua YouTube Data API v3 (Resumable Upload, thuần Node.js fetch).
 *
 * Cách dùng:
 *  node scripts/publish-youtube.mjs --channel meo-ai --date 2026-12-22 --slot evening
 *  node scripts/publish-youtube.mjs --channel phat-giao --date 2026-12-22 --slot evening --dry-run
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
  const opts = {
    channel: 'meo-ai',
    date: getTodayVN(),
    slot: '',
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (arg === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (arg === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

// Đổi OAuth Refresh Token sang Access Token mới từ Google OAuth2
async function refreshGoogleAccessToken({ clientId, clientSecret, refreshToken }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(`Không đổi được Google Access Token: ${JSON.stringify(data)}`);
  }
  return data.access_token;
}

// Tạo tiêu đề chuẩn YouTube Shorts (<= 100 ký tự, có #Shorts)
function buildShortsTitle(rawTitle) {
  const clean = (rawTitle || 'Video ngắn mỗi ngày').replace(/\s+/g, ' ').trim();
  const suffix = ' #Shorts';
  if (clean.toLowerCase().includes('#shorts')) {
    return clean.slice(0, 100);
  }
  const maxBase = 100 - suffix.length;
  const base = clean.length > maxBase ? `${clean.slice(0, maxBase - 1).trim()}…` : clean;
  return `${base}${suffix}`;
}

// Tạo mô tả chuẩn YouTube Shorts (giữ caption tiếng Việt + link kéo chéo sang Facebook Page + #Shorts)
function buildShortsDescription(caption, title, fbPageUrl) {
  let base = (caption || title || '').trim();
  if (fbPageUrl && !base.includes(fbPageUrl)) {
    base = `${base}\n\n📘 Theo dõi Facebook Page để thảo luận thêm mỗi ngày: ${fbPageUrl}`;
  }
  return base.toLowerCase().includes('#shorts') ? base : `${base}\n\n#Shorts #YouTubeShorts`;
}

// Tải video lên YouTube theo chuẩn Resumable Upload (2 bước)
async function uploadYouTubeShort({ accessToken, videoPath, title, description, tags, categoryId, privacyStatus }) {
  const fileBuffer = fs.readFileSync(videoPath);
  const fileSize = fileBuffer.length;

  const metadata = {
    snippet: {
      title,
      description,
      tags,
      categoryId: String(categoryId || '27'),
      defaultLanguage: 'vi',
      defaultAudioLanguage: 'vi',
    },
    status: {
      privacyStatus: privacyStatus || 'public',
      selfDeclaredMadeForKids: false,
    },
  };

  // Bước 1: Khởi tạo phiên Resumable Upload
  console.log(`[YouTube 1/2] Khởi tạo phiên upload (${privacyStatus})...`);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(fileSize),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`Lỗi khởi tạo upload YouTube (${initRes.status}): ${errText}`);
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube không trả về header Location cho phiên upload.');
  }

  // Bước 2: Gửi dữ liệu nhị phân MP4 lên uploadUrl
  console.log(`[YouTube 2/2] Đang tải video MP4 (${(fileSize / (1024 * 1024)).toFixed(2)} MB)...`);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Length': String(fileSize),
      'Content-Type': 'video/mp4',
    },
    body: fileBuffer,
  });

  const data = await putRes.json();
  if (!putRes.ok || data.error || !data.id) {
    throw new Error(`Lỗi tải file lên YouTube (${putRes.status}): ${JSON.stringify(data)}`);
  }

  return {
    video_id: data.id,
    url: `https://youtube.com/shorts/${data.id}`,
    privacy_status: data.status?.privacyStatus || privacyStatus,
  };
}

// Cập nhật thông tin YouTube Video ID vào file history của kênh
function attachYouTubeToHistory({ historyPath, runKey, ytResult }) {
  if (!fs.existsSync(historyPath)) return;
  try {
    const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!Array.isArray(history.posts)) return;
    const entry = history.posts.find((p) => (p.run_key || p.date) === runKey);
    if (entry) {
      entry.youtube_video_id = ytResult.video_id;
      entry.youtube_url = ytResult.url;
      entry.youtube_privacy = ytResult.privacy_status;
      fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');
    }
  } catch {
    // Không chặn luồng chính nếu cập nhật history phụ gặp lỗi
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const channelConfig = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const scriptPath = path.join(dayDir, 'script.json');
  const videoPath = path.join(dayDir, 'reel.mp4');

  if (!fs.existsSync(scriptPath) || !fs.existsSync(videoPath)) {
    throw new Error(`Thiếu script.json hoặc reel.mp4 trong ${dayDir}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const title = buildShortsTitle(script.title || script.topic);
  const description = buildShortsDescription(script.caption, script.title, channelConfig.facebook_page_url);
  const rawTags = [
    ...(channelConfig.yt_default_tags || []),
    ...(channelConfig.default_hashtags || []).map((h) => h.replace(/^#/, '')),
    'Shorts',
    'YouTubeShorts',
  ];
  const tags = [...new Set(rawTags.filter(Boolean))].slice(0, 15);
  const categoryId = channelConfig.yt_category_id || '27';
  const privacyStatus = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  if (opts.dryRun) {
    console.log(`=== YOUTUBE SHORTS DRY RUN [${opts.channel}] ===`);
    console.log(`Tiêu đề    : ${title}`);
    console.log(`Category   : ${categoryId} | Privacy: ${privacyStatus}`);
    console.log(`Tags       : ${tags.join(', ')}`);
    return;
  }

  const clientId = (process.env.YT_CLIENT_ID || '').trim();
  const clientSecret = (process.env.YT_CLIENT_SECRET || '').trim();
  const refreshEnvName = channelConfig.yt_refresh_token_env || 'YT_REFRESH_TOKEN_MEO_AI';
  const refreshToken = (process.env[refreshEnvName] || '').trim();

  if (!clientId || !clientSecret || !refreshToken) {
    console.log(
      `⏭️ Bỏ qua đăng YouTube cho kênh [${opts.channel}] vì chưa cấu hình YT_CLIENT_ID / YT_CLIENT_SECRET / ${refreshEnvName}.`
    );
    return;
  }

  const accessToken = await refreshGoogleAccessToken({ clientId, clientSecret, refreshToken });
  const result = await uploadYouTubeShort({
    accessToken,
    videoPath,
    title,
    description,
    tags,
    categoryId,
    privacyStatus,
  });

  attachYouTubeToHistory({
    historyPath: resolveHistoryPath(channelConfig),
    runKey,
    ytResult: result,
  });

  fs.writeFileSync(path.join(dayDir, 'youtube-result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(`✅ Đăng YouTube Shorts thành công cho kênh [${opts.channel}]!`);
  console.log(`   - Video ID : ${result.video_id}`);
  console.log(`   - Link     : ${result.url}`);
  console.log(`   - Trạng thái: ${result.privacy_status}`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi đăng YouTube Shorts:', err.message);
  process.exit(1);
});
