/**
 * Đăng chéo video Reels 9:16 lên Instagram Reels qua Meta Instagram Graph API v22.0
 * sử dụng Resumable Binary Upload (upload_type=resumable -> rupload.facebook.com/ig-api-upload)
 * KHÔNG cần máy chủ lưu trữ video trung gian!
 *
 * Điều kiện kích hoạt tự động cho 1 kênh:
 *  - Trong config/channels/<ch>.json có `"ig_enabled": true` (hoặc cấu hình IG_USER_ID_*)
 *  - Tài khoản Instagram đã chuyển sang Tài khoản Chuyên nghiệp (Business/Creator) và liên kết vào Facebook Page tương ứng
 *  - Token Facebook Page có quyền `instagram_basic` và `instagram_content_publish`
 *
 * Cách dùng:
 *  node scripts/publish-instagram.mjs --channel am-thuc --date 2026-12-27 --slot evening
 *  node scripts/publish-instagram.mjs --channel vf3 --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  loadChannelConfig,
  resolveRunKey,
} from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    channel: 'am-thuc',
    date: getTodayVN(),
    slot: getDefaultSlotVN(),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function resolveInstagramAccount({ pageId, accessToken, graphVersion, explicitIgId }) {
  if (explicitIgId) {
    return { id: explicitIgId, username: '' };
  }
  if (!pageId || !accessToken) return null;
  const res = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
      pageId
    )}?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(accessToken)}`,
    { signal: AbortSignal.timeout(15000) }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Không tra cứu được Instagram Business Account: ${data.error?.message || `HTTP ${res.status}`}`);
  }
  const ig = data.instagram_business_account;
  if (!ig?.id) return null;
  return { id: ig.id, username: ig.username || '' };
}

function buildInstagramCaption(script, cfg) {
  const base = String(script.caption || script.title || '').trim();
  const bioHint =
    cfg.ig_bio_cta ||
    '📌 Xem link sản phẩm gợi ý chính hãng tại đường dẫn Bio đầu trang nhé!';
  // Tránh đưa raw URL không bấm được vào caption IG; giữ gọn dưới 2150 ký tự
  const combined = base.includes('Bio') ? base : `${base}\n\n${bioHint}`;
  return combined.slice(0, 2150);
}

async function publishInstagramReel({ igUserId, accessToken, graphVersion, videoPath, caption }) {
  const buf = fs.readFileSync(videoPath);

  // Bước 1: Khởi tạo phiên upload resumable cho Reels
  const initRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(igUserId)}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(25000),
      body: new URLSearchParams({
        media_type: 'REELS',
        upload_type: 'resumable',
        caption,
        share_to_feed: 'true',
        access_token: accessToken,
      }),
    }
  );
  const initData = await initRes.json();
  if (!initRes.ok || initData.error || !initData.id) {
    throw new Error(`IG init lỗi: ${JSON.stringify(initData)}`);
  }

  const containerId = initData.id;
  const uploadUri =
    initData.uri || `https://rupload.facebook.com/ig-api-upload/${graphVersion}/${containerId}`;

  // Bước 2: Đẩy thẳng file MP4 nhị phân lên rupload.facebook.com
  const upRes = await fetch(uploadUri, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(buf.length),
      'Content-Type': 'video/mp4',
    },
    signal: AbortSignal.timeout(120000),
    body: buf,
  });
  const upData = await upRes.json().catch(() => ({}));
  if (!upRes.ok || upData.error) {
    throw new Error(`IG upload lỗi (HTTP ${upRes.status}): ${JSON.stringify(upData)}`);
  }

  // Bước 3: Chờ Instagram xử lý xong video container (FINISHED)
  let statusCode = 'IN_PROGRESS';
  for (let attempt = 1; attempt <= 24; attempt++) {
    await sleep(5000);
    const stRes = await fetch(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        containerId
      )}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(15000) }
    );
    const stData = await stRes.json();
    statusCode = stData.status_code || '';
    if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') break;
    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(`IG xử lý video thất bại (${statusCode}): ${stData.status || JSON.stringify(stData)}`);
    }
  }
  if (statusCode !== 'FINISHED' && statusCode !== 'PUBLISHED') {
    throw new Error(`IG xử lý video quá hạn chờ (trạng thái cuối: ${statusCode}).`);
  }

  // Bước 4: Xuất bản Reels lên trang Instagram
  const pubRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(igUserId)}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(30000),
      body: new URLSearchParams({
        creation_id: containerId,
        access_token: accessToken,
      }),
    }
  );
  const pubData = await pubRes.json();
  if (!pubRes.ok || pubData.error || !pubData.id) {
    throw new Error(`IG publish lỗi: ${JSON.stringify(pubData)}`);
  }

  // Lấy permalink thật của Reel vừa đăng
  let permalink = '';
  try {
    const pRes = await fetch(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        pubData.id
      )}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(12000) }
    );
    const pData = await pRes.json();
    if (pRes.ok && pData.permalink) permalink = pData.permalink;
  } catch {}

  return {
    media_id: pubData.id,
    container_id: containerId,
    url: permalink || `https://www.instagram.com/reel/${pubData.id}/`,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const videoPath = path.join(dayDir, 'reel.mp4');
  const scriptPath = path.join(dayDir, 'script.json');

  const explicitIgId = (process.env[cfg.ig_user_id_env || ''] || '').trim();
  if (!cfg.ig_enabled && !explicitIgId) {
    console.log(`⏭️ [${opts.channel}] Chưa bật đăng chéo Instagram, bỏ qua.`);
    return;
  }

  if (!fs.existsSync(videoPath) || !fs.existsSync(scriptPath)) {
    throw new Error(`Thiếu reel.mp4 hoặc script.json trong ${dayDir}`);
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_ACCESS_TOKEN'] || '').trim();
  const igToken = (process.env[cfg.ig_token_env || ''] || fbToken).trim();

  if (!igToken) {
    console.log(`⏭️ [${opts.channel}] Thiếu Facebook/Instagram Access Token, bỏ qua.`);
    return;
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const caption = buildInstagramCaption(script, cfg);

  const igAccount = await resolveInstagramAccount({
    pageId: fbPageId,
    accessToken: igToken,
    graphVersion,
    explicitIgId,
  });

  if (!igAccount?.id) {
    console.log(`⏭️ [${opts.channel}] Facebook Page chưa liên kết Instagram Business Account, bỏ qua.`);
    return;
  }

  if (opts.dryRun) {
    console.log(`=== INSTAGRAM REELS DRY RUN [${runKey}] ===`);
    console.log(`IG Account : ${igAccount.username ? '@' + igAccount.username : igAccount.id}`);
    console.log(`Video      : ${videoPath}`);
    console.log(`Caption    : ${caption.slice(0, 140)}...`);
    return;
  }

  console.log(
    `📸 [${opts.channel}] Đang tải & xuất bản Instagram Reel lên ${igAccount.username ? '@' + igAccount.username : igAccount.id}...`
  );
  const result = await publishInstagramReel({
    igUserId: igAccount.id,
    accessToken: igToken,
    graphVersion,
    videoPath,
    caption,
  });

  const receipt = {
    channel: opts.channel,
    run_key: runKey,
    ig_user_id: igAccount.id,
    ig_username: igAccount.username || '',
    ...result,
    published_at: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dayDir, 'instagram-publish-result.json'), JSON.stringify(receipt, null, 2), 'utf8');
  console.log(`✅ Đã đăng Instagram Reel thành công: ${result.url}`);
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Instagram Reel:', err.message);
  process.exit(1);
});
