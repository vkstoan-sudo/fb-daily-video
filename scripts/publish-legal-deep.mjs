/**
 * Đăng trọn bộ 3 sản phẩm Phân Tích Pháp Lý Chuyên Sâu BLHS 2026 (19:30 VN):
 *  1. Poster Tóm Tắt Luật 2026 (1080x1080) -> Facebook Page Luật & Đời Sống (+ First Comment Shopee & CellphoneS)
 *  2. Reels Tranh Luận Chiều Sâu 9:16 (~95s, 8 cảnh) -> Facebook Reels (+ First Comment Shopee & CellphoneS)
 *  3. Video Phân Tích Chuyên Sâu 16:9 (~6-9 phút) -> Facebook Video dài + YouTube @LuatVaDoiSong247 (Project #1 YT_CLIENT_ID — dùng đúng 1 slot YouTube/ngày hiện có!)
 *  4. Gửi Poster + trọn bộ link về Telegram & cập nhật output/history-luat-doi-song.json
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath, cleanViralTitle, sanitizeFbReachCaption } from './channel-utils.mjs';
import {
  resolveShopeeOffer,
  appendShopeeToFirstComment,
  appendShopeeToYouTubeDesc,
} from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'luat-doi-song', date: getTodayVN(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function postFbPhoto({ pageId, token, graphVersion, photoPath, caption, firstComment, delaySec = 0 }) {
  const buildForm = (useSchedule) => {
    const form = new FormData();
    form.append('access_token', token);
    form.append('caption', caption);
    if (useSchedule && delaySec >= 600) {
      form.append('published', 'false');
      form.append('scheduled_publish_time', String(Math.floor(Date.now() / 1000) + delaySec));
    } else {
      form.append('published', 'true');
    }
    form.append('source', new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }), 'phan-tich-luat-2026.png');
    return form;
  };
  let isScheduled = delaySec >= 600;
  let res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, { method: 'POST', body: buildForm(isScheduled) });
  let data = await res.json();
  if (isScheduled && (!res.ok || data.error || !data.id)) {
    isScheduled = false;
    res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, { method: 'POST', body: buildForm(false) });
    data = await res.json();
  }
  if (!res.ok || data.error || !data.id) throw new Error(`FB Photo lỗi: ${JSON.stringify(data)}`);
  const postId = data.post_id || data.id;
  if (firstComment && !isScheduled) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId,
      accessToken: token,
      message: firstComment,
      isPhoto: true,
      label: 'FB Poster Luật 2026',
    });
  }
  return { post_id: postId, scheduled: isScheduled, url: `https://www.facebook.com/${postId}` };
}

async function postFbReel({ pageId, token, graphVersion, videoPath, description, firstComment }) {
  const stRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({ upload_phase: 'start', access_token: token }),
  });
  const stData = await stRes.json();
  if (!stRes.ok || stData.error || !stData.video_id) throw new Error(`FB Reel start lỗi: ${JSON.stringify(stData)}`);

  const buf = fs.readFileSync(videoPath);
  const upUrl = stData.upload_url || `https://rupload.facebook.com/video-upload/${graphVersion}/${stData.video_id}`;
  const upRes = await fetch(upUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(buf.length),
      'Content-Type': 'application/octet-stream',
    },
    body: buf,
  });
  const upData = await upRes.json();
  if (!upRes.ok || upData.error) throw new Error(`FB Reel upload lỗi: ${JSON.stringify(upData)}`);

  const finRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({
      upload_phase: 'finish',
      video_id: stData.video_id,
      video_state: 'PUBLISHED',
      description,
      access_token: token,
    }),
  });
  const finData = await finRes.json();
  if (!finRes.ok || finData.error || !finData.success) throw new Error(`FB Reel finish lỗi: ${JSON.stringify(finData)}`);

  if (firstComment) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: finData.post_id || '',
      videoId: stData.video_id,
      accessToken: token,
      message: firstComment,
      label: 'FB Reels Luật 2026',
    });
  }
  return { video_id: stData.video_id, url: `https://www.facebook.com/reel/${stData.video_id}` };
}

async function postFbLongVideo({ pageId, token, graphVersion, videoPath, title, description, firstComment, delaySec = 0 }) {
  const baseUrl = `https://graph-video.facebook.com/${graphVersion}/${pageId}/videos`;
  const fileSize = fs.statSync(videoPath).size;
  const stRes = await fetch(baseUrl, {
    method: 'POST',
    body: new URLSearchParams({ upload_phase: 'start', file_size: String(fileSize), access_token: token }),
  });
  const stData = await stRes.json();
  if (!stRes.ok || stData.error || !stData.upload_session_id) throw new Error(`FB Video start lỗi: ${JSON.stringify(stData)}`);

  let startOffset = Number(stData.start_offset || 0);
  let endOffset = Number(stData.end_offset || fileSize);
  const fd = fs.openSync(videoPath, 'r');
  try {
    let part = 1;
    while (startOffset < fileSize) {
      const len = Math.min(endOffset - startOffset, fileSize - startOffset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, startOffset);
      const form = new FormData();
      form.append('upload_phase', 'transfer');
      form.append('upload_session_id', stData.upload_session_id);
      form.append('start_offset', String(startOffset));
      form.append('access_token', token);
      form.append('video_file_chunk', new Blob([buf], { type: 'video/mp4' }), `part-${part++}.mp4`);
      const trRes = await fetch(baseUrl, { method: 'POST', body: form });
      const trData = await trRes.json();
      if (!trRes.ok || trData.error) throw new Error(`FB Video transfer lỗi: ${JSON.stringify(trData)}`);
      startOffset = Number(trData.start_offset);
      endOffset = Number(trData.end_offset);
      if (startOffset === endOffset) break;
    }
  } finally {
    fs.closeSync(fd);
  }

  let isScheduled = delaySec >= 600;
  const finParams = {
    upload_phase: 'finish',
    upload_session_id: stData.upload_session_id,
    title: cleanViralTitle(title).slice(0, 250),
    description: description.slice(0, 5000),
    published: isScheduled ? 'false' : 'true',
    ...(isScheduled ? { scheduled_publish_time: String(Math.floor(Date.now() / 1000) + delaySec) } : {}),
    access_token: token,
  };
  let finRes = await fetch(baseUrl, { method: 'POST', body: new URLSearchParams(finParams) });
  let finData = await finRes.json();
  if (isScheduled && (!finRes.ok || finData.error || !finData.success)) {
    isScheduled = false;
    delete finParams.scheduled_publish_time;
    finParams.published = 'true';
    finRes = await fetch(baseUrl, { method: 'POST', body: new URLSearchParams(finParams) });
    finData = await finRes.json();
  }
  if (!finRes.ok || finData.error || !finData.success) throw new Error(`FB Video finish lỗi: ${JSON.stringify(finData)}`);

  if (firstComment && !isScheduled) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: finData.post_id || '',
      videoId: stData.video_id,
      accessToken: token,
      message: firstComment,
      label: 'FB Video Dài Luật 2026',
    });
  }
  return { video_id: stData.video_id, scheduled: isScheduled, url: `https://www.facebook.com/${pageId}/videos/${stData.video_id}` };
}

async function getGoogleToken({ clientId, clientSecret, refreshToken }) {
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
  if (!res.ok || !data.access_token) throw new Error(`Google token lỗi: ${JSON.stringify(data)}`);
  return data.access_token;
}

async function uploadYouTubeVideo({ accessToken, videoPath, thumbPath, title, description, tags, categoryId, privacyStatus }) {
  const buf = fs.readFileSync(videoPath);
  const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(buf.length),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: {
        title: title.slice(0, 100),
        description: description.slice(0, 4900),
        tags: tags.slice(0, 15),
        categoryId: String(categoryId || '27'),
        defaultLanguage: 'vi',
        defaultAudioLanguage: 'vi',
      },
      status: { privacyStatus: privacyStatus || 'public', selfDeclaredMadeForKids: false },
    }),
  });
  if (!initRes.ok) throw new Error(`YT init lỗi (${initRes.status}): ${await initRes.text()}`);
  const uploadUrl = initRes.headers.get('location');
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Length': String(buf.length), 'Content-Type': 'video/mp4' },
    body: buf,
  });
  const data = await putRes.json();
  if (!putRes.ok || data.error || !data.id) throw new Error(`YT upload lỗi: ${JSON.stringify(data)}`);

  if (thumbPath && fs.existsSync(thumbPath)) {
    try {
      const tb = fs.readFileSync(thumbPath);
      await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(data.id)}&uploadType=media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'image/jpeg', 'Content-Length': String(tb.length) },
        body: tb,
      });
    } catch {}
  }

  return { video_id: data.id, url: `https://www.youtube.com/watch?v=${data.id}` };
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `luat-chuyen-sau-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const data = JSON.parse(fs.readFileSync(path.join(dayDir, 'legal-deep.json'), 'utf8'));

  const posterPath = path.join(dayDir, 'legal-poster.png');
  const reelPath = path.join(dayDir, 'reel.mp4');
  const deepPath = path.join(dayDir, 'deep-analysis.mp4');
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');

  const offer = resolveShopeeOffer({
    channelId: opts.channel,
    title: data.short_headline || '',
    topic: data.dossier?.headline || '',
    text: `${data.law_badge || ''} ${data.dossier?.law_ref || ''} ${data.dossier?.core_facts || ''}`,
  });

  if (opts.dryRun) {
    console.log(`🧪 [DRY RUN] Đã sẵn sàng đăng Phân tích Pháp lý Chuyên sâu (${runKey}):`);
    console.log(`   - Hồ sơ  : ${data.dossier_id}`);
    console.log(`   - Poster : ${fs.existsSync(posterPath)}`);
    console.log(`   - Reels  : ${fs.existsSync(reelPath)}`);
    console.log(`   - 16:9   : ${fs.existsSync(deepPath)}`);
    if (offer) console.log(`   - Aff    : ${offer.label} (${offer.url})${offer.secondary ? ` + ${offer.secondary.store} (${offer.secondary.url})` : ''}`);
    return;
  }

  const graphVersion = process.env.FB_GRAPH_VERSION || 'v22.0';
  const pageId = (process.env[contentConfig.fb_page_id_env] || '').trim();
  const fbToken = (process.env[contentConfig.fb_token_env] || '').trim();
  const ytClientId = (process.env.YT_CLIENT_ID || '').trim();
  const ytClientSecret = (process.env.YT_CLIENT_SECRET || '').trim();
  const ytRefresh = (process.env[contentConfig.yt_refresh_token_env] || '').trim();
  const ytPrivacy = process.env.YT_PRIVACY_STATUS || 'public';

  const result = {
    date: opts.date,
    channel: opts.channel,
    dossier_id: data.dossier_id,
    headline: data.short_headline,
    facebook: {},
    youtube: {},
  };

  const posterComment = appendShopeeToFirstComment(
    data.reel_debate?.first_comment || contentConfig.first_comment_fallback,
    offer
  );
  const reelComment = appendShopeeToFirstComment(
    data.reel_debate?.first_comment || contentConfig.first_comment_fallback,
    offer
  );
  const deepComment = appendShopeeToFirstComment(
    data.deep_broadcast?.first_comment || contentConfig.first_comment_fallback,
    offer
  );

  // 1. Facebook Page Luật & Đời Sống — GIÃN LỊCH THÔNG MINH CHỐNG SPAM CÙNG 1 PHÚT:
  //    Reels 42s đăng NGAY (hút reach cao nhất), Poster hẹn +45 phút, Video Dài 16:9 hẹn +2 tiếng!
  if (pageId && fbToken) {
    if (fs.existsSync(reelPath)) {
      console.log('🎬 [FB 1/3] Đang đăng NGAY Reels Tranh Luận Nhịp Nhanh (42s)...');
      result.facebook.reel = await postFbReel({
        pageId,
        token: fbToken,
        graphVersion,
        videoPath: reelPath,
        description: sanitizeFbReachCaption(data.reel_debate?.caption || data.short_headline, opts.channel),
        firstComment: reelComment,
      });
      console.log(`  ✅ Reels FB: ${result.facebook.reel.url}`);
    }

    if (fs.existsSync(posterPath)) {
      console.log('🖼️ [FB 2/3] Đang hẹn giờ Poster Tóm Tắt Luật 2026 (+45 phút)...');
      result.facebook.poster = await postFbPhoto({
        pageId,
        token: fbToken,
        graphVersion,
        photoPath: posterPath,
        caption: sanitizeFbReachCaption(data.legal_poster?.poster_caption || data.short_headline, opts.channel),
        firstComment: posterComment,
        delaySec: 2700,
      });
      console.log(`  ✅ Poster FB (${result.facebook.poster.scheduled ? 'Hẹn +45p' : 'Đăng ngay'}): ${result.facebook.poster.url}`);
    }

    if (fs.existsSync(deepPath)) {
      console.log('📺 [FB 3/3] Đang hẹn giờ Video Phân Tích Pháp Lý Chuyên Sâu 6-9 phút (+2 giờ)...');
      result.facebook.deep_video = await postFbLongVideo({
        pageId,
        token: fbToken,
        graphVersion,
        videoPath: deepPath,
        title: cleanViralTitle(data.deep_broadcast?.fb_video_title || data.short_headline),
        description: sanitizeFbReachCaption(data.deep_broadcast?.description || data.short_headline, opts.channel),
        firstComment: deepComment,
        delaySec: 7200,
      });
      console.log(`  ✅ Video dài FB (${result.facebook.deep_video.scheduled ? 'Hẹn +2h' : 'Đăng ngay'}): ${result.facebook.deep_video.url}`);
    }
  }

  // 2. YouTube @LuatVaDoiSong247 (Video dài 16:9 tiêu đề SEO không mã tập!)
  if (ytClientId && ytClientSecret && ytRefresh && fs.existsSync(deepPath)) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      const ytDesc = appendShopeeToYouTubeDesc(data.deep_broadcast?.description || '', offer, { channelId: opts.channel });
      console.log('📺 [YT] Đang đăng Video Phân Tích Pháp Lý Chuyên Sâu 16:9 lên YouTube @LuatVaDoiSong247...');
      result.youtube.deep_video = await uploadYouTubeVideo({
        accessToken,
        videoPath: deepPath,
        thumbPath,
        title: cleanViralTitle(data.deep_broadcast?.youtube_title || data.short_headline),
        description: ytDesc,
        tags: [...(data.deep_broadcast?.tags || []), ...(contentConfig.yt_default_tags || [])],
        categoryId: contentConfig.yt_category_id || '27',
        privacyStatus: ytPrivacy,
      });
      console.log(`  ✅ YouTube Video dài: ${result.youtube.deep_video.url}`);
    } catch (err) {
      console.warn(`  ⚠️ YouTube tải lên thất bại: ${err.message}`);
      result.youtube.error = err.message;
    }
  }

  // 3. Lưu lịch sử tránh trùng chuyên đề giữa ca sáng & ca tối
  const historyPath = resolveHistoryPath(contentConfig);
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(history.posts)) history.posts = [];
  history.posts.push({
    date: opts.date,
    slot: 'evening_deep',
    run_key: runKey,
    episode: data.episode,
    dossier_id: data.dossier_id,
    topic: data.dossier?.headline || data.short_headline,
    title: data.deep_broadcast?.fb_video_title || data.short_headline,
    published_at: new Date().toISOString(),
    fb_poster_url: result.facebook.poster?.url || '',
    fb_reel_url: result.facebook.reel?.url || '',
    fb_video_url: result.facebook.deep_video?.url || '',
    yt_video_url: result.youtube.deep_video?.url || '',
  });
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');
  fs.writeFileSync(path.join(dayDir, 'publish-result.json'), JSON.stringify(result, null, 2), 'utf8');

  // 4. Báo cáo Telegram
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env[contentConfig.tg_chat_id_env] || process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat) {
    const lines = [
      `⚖️ <b>LUẬT & ĐỜI SỐNG — PHÂN TÍCH CHUYÊN SÂU (${escapeHtml(data.date_display)})</b>`,
      `📌 <b>${escapeHtml(data.law_badge || 'BLHS 2026')}</b>`,
      `📝 ${escapeHtml(data.short_headline || '')}`,
      '',
    ];
    if (result.facebook.poster?.url) lines.push(`🖼️ Poster FB: ${result.facebook.poster.url}`);
    if (result.facebook.reel?.url) lines.push(`🎬 Reels 90s FB: ${result.facebook.reel.url}`);
    if (result.facebook.deep_video?.url) lines.push(`📺 Video Chuyên Sâu FB: ${result.facebook.deep_video.url}`);
    if (result.youtube.deep_video?.url) lines.push(`▶️ YouTube Chuyên Sâu: ${result.youtube.deep_video.url}`);
    if (offer?.url) lines.push(`🛒 Affiliate: ${offer.url}${offer.secondary?.url ? ` | ${offer.secondary.store}: ${offer.secondary.url}` : ''}`);
    try {
      await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: tgChat, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true }),
      });
    } catch {}
  }

  console.log('✅ Hoàn tất xuất bản trọn bộ Phân Tích Pháp Lý Chuyên Sâu!');
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Phân Tích Pháp Lý Chuyên Sâu:', err.message);
  process.exit(1);
});
