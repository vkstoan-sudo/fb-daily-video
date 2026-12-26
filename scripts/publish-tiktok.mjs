/**
 * Script tự động đăng video MP4 (9:16) lên TikTok qua TikTok Content Posting API v2.
 * Hỗ trợ:
 *  - Chế độ Direct Post (mặc định: TIKTOK_POST_MODE=direct, dùng scope video.publish):
 *    Tự kiểm tra creator_info, tự đăng PUBLIC_TO_EVERYONE (hoặc tự hạ xuống SELF_ONLY
 *    nếu App TikTok đang chờ duyệt Audit để vẫn chạy thử trơn tru).
 *  - Chế độ Inbox Draft (TIKTOK_POST_MODE=inbox, dùng scope video.upload):
 *    Đẩy video vào Hộp thư / Bản nháp của app TikTok trên điện thoại.
 *  - Tự động xử lý xoay vòng Refresh Token (Refresh Token Rotation) an toàn trên Cloud
 *    bằng file mã hóa AES-256-GCM (output/tiktok-tokens.enc.json) dùng khóa từ TIKTOK_CLIENT_SECRET.
 *
 * Cách dùng:
 *  node scripts/publish-tiktok.mjs --channel vf3 --date 2026-12-26 --slot evening
 *  node scripts/publish-tiktok.mjs --channel vf3 --date 2026-12-26 --slot evening --dry-run
 */

import crypto from 'node:crypto';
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

const ENV_PATH = path.join(ROOT_DIR, '.env');
const TOKEN_STORE_PATH = path.join(ROOT_DIR, 'output', 'tiktok-tokens.enc.json');
dotenv.config({ path: ENV_PATH });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    channel: 'meo-ai',
    date: getTodayVN(),
    slot: '',
    mode: '',
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (arg === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (arg === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (arg === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

// --- Mã hóa AES-256-GCM cho kho lưu Refresh Token đã xoay vòng (an toàn tuyệt đối trên Git) ---
function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function deriveKey(clientSecret) {
  return crypto.createHash('sha256').update(`tiktok-token-store:${clientSecret}`).digest();
}

function encryptPayload(obj, clientSecret) {
  const key = deriveKey(clientSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptPayload(blob, clientSecret) {
  if (!blob?.iv || !blob?.tag || !blob?.data) return null;
  try {
    const key = deriveKey(clientSecret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

function loadActiveRefreshToken({ channel, envRefreshToken, clientSecret }) {
  const seedHash = sha256Hex(envRefreshToken).slice(0, 16);
  if (!fs.existsSync(TOKEN_STORE_PATH)) {
    return { refreshToken: envRefreshToken, seedHash, source: 'env' };
  }
  try {
    const store = JSON.parse(fs.readFileSync(TOKEN_STORE_PATH, 'utf8'));
    const entry = store?.channels?.[channel];
    if (!entry) return { refreshToken: envRefreshToken, seedHash, source: 'env' };
    const decoded = decryptPayload(entry, clientSecret);
    if (decoded?.seed_hash === seedHash && decoded?.refresh_token) {
      return { refreshToken: decoded.refresh_token, seedHash, source: 'rotated-store' };
    }
  } catch {
    // Bỏ qua nếu file store chưa hợp lệ
  }
  return { refreshToken: envRefreshToken, seedHash, source: 'env' };
}

function saveRotatedRefreshToken({ channel, newRefreshToken, seedHash, clientSecret, envKey }) {
  if (!newRefreshToken) return;
  fs.mkdirSync(path.dirname(TOKEN_STORE_PATH), { recursive: true });
  let store = { version: 1, channels: {} };
  if (fs.existsSync(TOKEN_STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(TOKEN_STORE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        store = { version: 1, channels: parsed.channels || {} };
      }
    } catch {
      // Khởi tạo lại store mới
    }
  }

  store.channels[channel] = {
    ...encryptPayload(
      {
        seed_hash: seedHash,
        refresh_token: newRefreshToken,
        updated_at: new Date().toISOString(),
      },
      clientSecret
    ),
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(TOKEN_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');

  // Nếu đang chạy cục bộ trên máy tính (không phải GitHub Actions), cập nhật luôn .env
  if (!process.env.GITHUB_ACTIONS && envKey && fs.existsSync(ENV_PATH)) {
    try {
      let envContent = fs.readFileSync(ENV_PATH, 'utf8');
      const regex = new RegExp(`^${envKey}=.*$`, 'm');
      if (regex.test(envContent)) {
        envContent = envContent.replace(regex, `${envKey}=${newRefreshToken}`);
        fs.writeFileSync(ENV_PATH, envContent, 'utf8');
      }
    } catch {
      // Không chặn luồng chính
    }
  }
}

// Đổi TikTok Refresh Token sang Access Token mới (+ nhận Refresh Token mới xoay vòng)
async function refreshTikTokToken({ clientKey, clientSecret, refreshToken }) {
  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cache-Control': 'no-cache',
    },
    signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(`Không làm mới được TikTok Access Token: ${JSON.stringify(data)}`);
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || refreshToken,
    expires_in: data.expires_in,
  };
}

// Truy vấn quyền đăng của tài khoản Creator (bắt buộc trước khi Direct Post theo chuẩn TikTok)
async function queryCreatorInfo(accessToken) {
  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({}),
  });
  const data = await res.json();
  if (!res.ok || (data.error?.code && data.error.code !== 'ok')) {
    console.warn(`⚠️ Không lấy được creator_info (${JSON.stringify(data.error || data)}), tiếp tục với cấu hình mặc định.`);
    return null;
  }
  return data.data || null;
}

// Tạo caption chuẩn TikTok (<= 2200 ký tự, có hashtags)
function buildTikTokCaption(script, channelConfig) {
  const raw = (script.caption || script.title || script.topic || '').trim();
  const hashtags = (channelConfig.default_hashtags || []).filter(Boolean);
  let text = raw.replace(/\s+\n/g, '\n');
  for (const tag of hashtags) {
    if (!text.toLowerCase().includes(tag.toLowerCase())) {
      text = `${text} ${tag}`;
    }
  }
  return text.slice(0, 2180).trim();
}

// Tính thông số chunk theo chuẩn TikTok FILE_UPLOAD
function computeUploadPlan(fileSize) {
  const MAX_SINGLE_CHUNK = 64 * 1024 * 1024; // 64 MB
  if (fileSize <= MAX_SINGLE_CHUNK) {
    return {
      chunkSize: fileSize,
      totalChunkCount: 1,
    };
  }
  const chunkSize = 10 * 1024 * 1024; // 10 MB
  const totalChunkCount = Math.floor(fileSize / chunkSize);
  return { chunkSize, totalChunkCount };
}

// Khởi tạo phiên Direct Post (video.publish)
async function initDirectPost({ accessToken, title, privacyLevel, creatorInfo, fileSize, chunkSize, totalChunkCount }) {
  const body = {
    post_info: {
      title,
      privacy_level: privacyLevel,
      disable_comment: Boolean(creatorInfo?.comment_disabled),
      disable_duet: Boolean(creatorInfo?.duet_disabled),
      disable_stitch: Boolean(creatorInfo?.stitch_disabled),
      video_cover_timestamp_ms: 1000,
    },
    source_info: {
      source: 'FILE_UPLOAD',
      video_size: fileSize,
      chunk_size: chunkSize,
      total_chunk_count: totalChunkCount,
    },
  };

  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { ok: res.ok && data?.error?.code === 'ok', status: res.status, data };
}

// Khởi tạo phiên Inbox Draft (video.upload)
async function initInboxUpload({ accessToken, fileSize, chunkSize, totalChunkCount }) {
  const body = {
    source_info: {
      source: 'FILE_UPLOAD',
      video_size: fileSize,
      chunk_size: chunkSize,
      total_chunk_count: totalChunkCount,
    },
  };

  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { ok: res.ok && data?.error?.code === 'ok', status: res.status, data };
}

// Đẩy từng chunk MP4 lên upload_url do TikTok cấp
async function uploadChunksToTikTok({ uploadUrl, fileBuffer, chunkSize, totalChunkCount }) {
  const fileSize = fileBuffer.length;
  for (let i = 0; i < totalChunkCount; i++) {
    const start = i * chunkSize;
    const endExclusive = i === totalChunkCount - 1 ? fileSize : Math.min(start + chunkSize, fileSize);
    const chunk = fileBuffer.subarray(start, endExclusive);
    const contentRange = `bytes ${start}-${endExclusive - 1}/${fileSize}`;

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(chunk.length),
        'Content-Range': contentRange,
      },
      signal: AbortSignal.timeout(120000),
      body: chunk,
    });

    if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
      const errText = await putRes.text();
      throw new Error(`Lỗi upload chunk ${i + 1}/${totalChunkCount} lên TikTok (${putRes.status}): ${errText}`);
    }
  }
}

// Theo dõi trạng thái xử lý video trên TikTok cho tới khi hoàn tất
async function waitForTikTokPublishStatus(accessToken, publishId) {
  let lastStatus = 'PROCESSING_UPLOAD';
  let lastData = null;

  for (let attempt = 1; attempt <= 18; attempt++) {
    await sleep(attempt === 1 ? 3000 : 4000);
    const res = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({ publish_id: publishId }),
    });
    const data = await res.json();
    if (!res.ok || (data.error?.code && data.error.code !== 'ok')) {
      console.warn(`  [TikTok Status] Lần ${attempt}: không đọc được trạng thái (${JSON.stringify(data.error || data)})`);
      continue;
    }

    lastData = data.data || {};
    lastStatus = lastData.status || lastStatus;
    if (lastStatus === 'PUBLISH_COMPLETE' || lastStatus === 'SEND_TO_USER_INBOX') {
      return { status: lastStatus, data: lastData };
    }
    if (lastStatus === 'FAILED') {
      throw new Error(`TikTok xử lý video thất bại: ${lastData.fail_reason || JSON.stringify(lastData)}`);
    }
  }

  return { status: lastStatus, data: lastData };
}

function attachTikTokToHistory({ historyPath, runKey, ttResult }) {
  if (!fs.existsSync(historyPath)) return;
  try {
    const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!Array.isArray(history.posts)) return;
    const entry = history.posts.find((p) => (p.run_key || p.date) === runKey);
    if (entry) {
      entry.tiktok_publish_id = ttResult.publish_id;
      entry.tiktok_mode = ttResult.mode;
      entry.tiktok_privacy = ttResult.privacy_level;
      entry.tiktok_status = ttResult.status;
      if (ttResult.profile_url) entry.tiktok_url = ttResult.profile_url;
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
  const videoPath = path.join(dayDir, 'reel.mp4');

  if (!fs.existsSync(scriptPath) || !fs.existsSync(videoPath)) {
    throw new Error(`Thiếu script.json hoặc reel.mp4 trong ${dayDir}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const mode = (opts.mode || process.env.TIKTOK_POST_MODE || 'direct').trim().toLowerCase();
  const desiredPrivacy = (process.env.TIKTOK_PRIVACY_LEVEL || 'PUBLIC_TO_EVERYONE').trim().toUpperCase();
  const caption = buildTikTokCaption(script, channelConfig);

  if (opts.dryRun) {
    console.log(`=== TIKTOK DRY RUN [${opts.channel}] ===`);
    console.log(`Chế độ  : ${mode}`);
    console.log(`Privacy : ${desiredPrivacy}`);
    console.log(`Caption : ${caption.slice(0, 180)}...`);
    return;
  }

  const clientKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
  const clientSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  const refreshEnvName = channelConfig.tiktok_refresh_token_env || 'TIKTOK_REFRESH_TOKEN_MEO_AI';
  const envRefreshToken = (process.env[refreshEnvName] || '').trim();

  if (!clientKey || !clientSecret || !envRefreshToken) {
    console.log(
      `⏭️ Bỏ qua đăng TikTok cho kênh [${opts.channel}] vì chưa cấu hình TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET / ${refreshEnvName}.`
    );
    return;
  }

  // Bước 1: Nạp token xoay vòng mới nhất và làm mới Access Token
  const activeToken = loadActiveRefreshToken({
    channel: opts.channel,
    envRefreshToken,
    clientSecret,
  });
  console.log(`[TikTok 1/4] Đang làm mới Access Token (nguồn: ${activeToken.source})...`);
  const tokenRes = await refreshTikTokToken({
    clientKey,
    clientSecret,
    refreshToken: activeToken.refreshToken,
  });

  // Lưu ngay Refresh Token mới ngay khi TikTok xoay vòng (trước khi upload để không bao giờ mất token)
  saveRotatedRefreshToken({
    channel: opts.channel,
    newRefreshToken: tokenRes.refresh_token,
    seedHash: activeToken.seedHash,
    clientSecret,
    envKey: refreshEnvName,
  });

  const fileBuffer = fs.readFileSync(videoPath);
  const fileSize = fileBuffer.length;
  const { chunkSize, totalChunkCount } = computeUploadPlan(fileSize);

  let usedPrivacy = mode === 'inbox' ? 'INBOX_DRAFT' : desiredPrivacy;
  let initResult;

  if (mode === 'inbox') {
    console.log(`[TikTok 2/4] Khởi tạo phiên gửi Bản nháp vào Hộp thư (Inbox Draft)...`);
    initResult = await initInboxUpload({
      accessToken: tokenRes.access_token,
      fileSize,
      chunkSize,
      totalChunkCount,
    });
  } else {
    console.log(`[TikTok 2/4] Kiểm tra thông tin Creator & khởi tạo Direct Post...`);
    const creatorInfo = await queryCreatorInfo(tokenRes.access_token);
    const allowedOptions = Array.isArray(creatorInfo?.privacy_level_options)
      ? creatorInfo.privacy_level_options
      : [];

    if (allowedOptions.length > 0 && !allowedOptions.includes(usedPrivacy)) {
      usedPrivacy = allowedOptions.includes('SELF_ONLY') ? 'SELF_ONLY' : allowedOptions[0];
      console.log(`  [TikTok] Tự điều chỉnh privacy_level sang ${usedPrivacy} theo quyền hiện tại của tài khoản.`);
    }

    initResult = await initDirectPost({
      accessToken: tokenRes.access_token,
      title: caption,
      privacyLevel: usedPrivacy,
      creatorInfo,
      fileSize,
      chunkSize,
      totalChunkCount,
    });

    // Nếu App TikTok chưa hoàn tất Audit nên chặn PUBLIC_TO_EVERYONE -> tự hạ xuống SELF_ONLY để test mượt
    const errCode = initResult.data?.error?.code || '';
    if (
      !initResult.ok &&
      usedPrivacy !== 'SELF_ONLY' &&
      errCode === 'unaudited_client_can_only_post_to_private_accounts'
    ) {
      console.warn(
        '  ⚠️ App TikTok chưa qua Audit nên chưa đăng Public được -> tự động thử lại ở chế độ SELF_ONLY (Riêng tư)...'
      );
      usedPrivacy = 'SELF_ONLY';
      initResult = await initDirectPost({
        accessToken: tokenRes.access_token,
        title: caption,
        privacyLevel: usedPrivacy,
        creatorInfo,
        fileSize,
        chunkSize,
        totalChunkCount,
      });
    }
  }

  if (!initResult.ok || !initResult.data?.data?.upload_url || !initResult.data?.data?.publish_id) {
    throw new Error(`Lỗi khởi tạo upload TikTok (${initResult.status}): ${JSON.stringify(initResult.data)}`);
  }

  const { publish_id: publishId, upload_url: uploadUrl } = initResult.data.data;

  // Bước 3: Upload nhị phân MP4 lên TikTok
  console.log(
    `[TikTok 3/4] Đang tải video MP4 (${(fileSize / (1024 * 1024)).toFixed(2)} MB, ${totalChunkCount} phần)...`
  );
  await uploadChunksToTikTok({ uploadUrl, fileBuffer, chunkSize, totalChunkCount });

  // Bước 4: Kiểm tra trạng thái đăng
  console.log(`[TikTok 4/4] Đang chờ TikTok xác nhận xử lý video (${publishId})...`);
  const statusInfo = await waitForTikTokPublishStatus(tokenRes.access_token, publishId);

  const result = {
    publish_id: publishId,
    mode,
    privacy_level: usedPrivacy,
    status: statusInfo.status,
    profile_url: channelConfig.tiktok_profile_url || '',
    public_post_ids: statusInfo.data?.publicaly_available_post_id || [],
  };

  attachTikTokToHistory({
    historyPath: resolveHistoryPath(channelConfig),
    runKey,
    ttResult: result,
  });

  fs.writeFileSync(path.join(dayDir, 'tiktok-result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(`✅ Đăng TikTok thành công cho kênh [${opts.channel}]!`);
  console.log(`   - Publish ID : ${result.publish_id}`);
  console.log(`   - Chế độ     : ${result.mode} (${result.privacy_level})`);
  console.log(`   - Trạng thái : ${result.status}`);
  if (result.profile_url) {
    console.log(`   - Kênh TikTok: ${result.profile_url}`);
  }
}

main().catch((err) => {
  console.error('❌ Lỗi khi đăng TikTok:', err.message);
  process.exit(1);
});
