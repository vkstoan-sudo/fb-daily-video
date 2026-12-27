/**
 * Đăng trọn bộ 3 sản phẩm Bóng Đá Hằng Ngày (17:00 VN):
 *  1. Poster Lịch Thi Đấu 1080x1080 -> Facebook Page Photo (/{page-id}/photos)
 *  2. Reels 9:16 (60-75s) Trận Cầu Tâm Điểm -> Facebook Reels (+ First Comment bình chọn tỷ số) + YouTube Shorts
 *  3. Bản Tin Dài 16:9 (3-5p) + Custom Thumbnail -> YouTube Video dài (dùng Project #2 YT_CLIENT_ID_2) + Facebook Video dài
 *  4. Gửi ảnh Poster + toàn bộ 5 link về Telegram (@Aiauto888_bot) & lưu output/history-bong-da.json
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath } from './channel-utils.mjs';
import {
  resolveShopeeOffer,
  appendShopeeToFirstComment,
  appendShopeeToYouTubeDesc,
} from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'bong-da', date: getTodayVN(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function postFbPhoto({ pageId, token, graphVersion, photoPath, caption, firstComment }) {
  const form = new FormData();
  form.append('access_token', token);
  form.append('caption', caption);
  form.append('published', 'true');
  form.append('source', new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }), 'lich-bong-da.png');
  const res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, { method: 'POST', body: form });
  const data = await res.json();
  if (!res.ok || data.error || !data.id) throw new Error(`FB Photo lỗi: ${JSON.stringify(data)}`);
  const postId = data.post_id || data.id;
  if (firstComment) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId,
      accessToken: token,
      message: firstComment,
      isPhoto: true,
      label: 'FB Poster Bóng Đá',
    });
  }
  return { post_id: postId, url: `https://www.facebook.com/${postId}` };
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
      label: 'FB Reels Bóng Đá',
    });
  }
  return { video_id: stData.video_id, url: `https://www.facebook.com/reel/${stData.video_id}` };
}

async function postFbLongVideo({ pageId, token, graphVersion, videoPath, title, description, firstComment }) {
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

  const finRes = await fetch(baseUrl, {
    method: 'POST',
    body: new URLSearchParams({
      upload_phase: 'finish',
      upload_session_id: stData.upload_session_id,
      title: title.slice(0, 250),
      description: description.slice(0, 5000),
      published: 'true',
      access_token: token,
    }),
  });
  const finData = await finRes.json();
  if (!finRes.ok || finData.error || !finData.success) throw new Error(`FB Video finish lỗi: ${JSON.stringify(finData)}`);

  if (firstComment) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: finData.post_id || '',
      videoId: stData.video_id,
      accessToken: token,
      message: firstComment,
      label: 'FB Video Dài Bóng Đá',
    });
  }
  return { video_id: stData.video_id, url: `https://www.facebook.com/${pageId}/videos/${stData.video_id}` };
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

async function uploadYouTubeVideo({ accessToken, videoPath, thumbPath, title, description, tags, categoryId, privacyStatus, isShort = false }) {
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
        categoryId: String(categoryId || '17'),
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

  if (!isShort && thumbPath && fs.existsSync(thumbPath)) {
    try {
      const tb = fs.readFileSync(thumbPath);
      await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(data.id)}&uploadType=media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'image/jpeg', 'Content-Length': String(tb.length) },
        body: tb,
      });
    } catch {}
  }

  return {
    video_id: data.id,
    url: isShort ? `https://youtube.com/shorts/${data.id}` : `https://www.youtube.com/watch?v=${data.id}`,
  };
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const runKey = `bong-da-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const football = JSON.parse(fs.readFileSync(path.join(dayDir, 'football.json'), 'utf8'));

  const posterPath = path.join(dayDir, 'schedule-poster.png');
  const reelPath = path.join(dayDir, 'reel.mp4');
  const broadcastPath = path.join(dayDir, 'broadcast.mp4');
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');

  if (opts.dryRun) {
    console.log(`=== FOOTBALL DRY RUN [${runKey}] ===`);
    console.log(`Trận tâm điểm: ${football.top_matches?.[0]?.home?.name} vs ${football.top_matches?.[0]?.away?.name}`);
    console.log(`Tiêu đề Full : ${football.full_broadcast?.title}`);
    return;
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID_BONG_DA'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_TOKEN_BONG_DA'] || '').trim();
  const ytClientId = (process.env[cfg.yt_client_id_env || 'YT_CLIENT_ID_2'] || process.env.YT_CLIENT_ID || '').trim();
  const ytClientSecret = (process.env[cfg.yt_client_secret_env || 'YT_CLIENT_SECRET_2'] || process.env.YT_CLIENT_SECRET || '').trim();
  const ytRefresh = (process.env[cfg.yt_refresh_token_env || 'YT_REFRESH_TOKEN_BONG_DA'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  let fbPoster = null;
  let fbReel = null;
  let fbFull = null;
  let ytShort = null;
  let ytFull = null;

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: football.full_broadcast?.title || '',
    topic: football.reel_headline?.title || '',
    text: football.full_broadcast?.description || '',
  });

  // 1. Đăng YouTube (Bản Tin Dài 16:9 + Shorts Trận Tâm Điểm bằng Project #2)
  if (ytClientId && ytClientSecret && ytRefresh) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      if (fs.existsSync(broadcastPath)) {
        ytFull = await uploadYouTubeVideo({
          accessToken,
          videoPath: broadcastPath,
          thumbPath,
          title: football.full_broadcast?.title || `Lịch Bóng Đá & Nhận Định ${football.date_display}`,
          description: appendShopeeToYouTubeDesc(football.full_broadcast?.description || '', shopeeOffer),
          tags: cfg.yt_default_tags || [],
          categoryId: cfg.yt_category_id || '17',
          privacyStatus: ytPrivacy,
          isShort: false,
        });
        console.log(`✅ YouTube Bản Tin Dài: ${ytFull.url}`);
      }
      if (fs.existsSync(reelPath)) {
        const sTitle = `${football.reel_headline?.title || 'Nhận Định Bóng Đá'} #Shorts`.slice(0, 100);
        const sDesc = appendShopeeToYouTubeDesc(
          `${football.reel_headline?.caption || ''}\n\n📺 Xem bản tin phân tích đầy đủ: ${ytFull?.url || cfg.youtube_channel_url}\n#Shorts`,
          shopeeOffer
        );
        ytShort = await uploadYouTubeVideo({
          accessToken,
          videoPath: reelPath,
          thumbPath: '',
          title: sTitle,
          description: sDesc,
          tags: [...(cfg.yt_default_tags || []), 'Shorts'],
          categoryId: cfg.yt_category_id || '17',
          privacyStatus: ytPrivacy,
          isShort: true,
        });
        console.log(`✅ YouTube Shorts Trận Tâm Điểm: ${ytShort.url}`);
      }
    } catch (err) {
      console.warn(`⚠️ Lỗi YouTube Bóng Đá (không ảnh hưởng Facebook): ${err.message}`);
    }
  } else {
    console.log('⏭️ Bỏ qua YouTube vì chưa cấu hình YT_REFRESH_TOKEN_BONG_DA.');
  }

  // 2. Đăng Facebook Page (Poster Lịch 1080x1080 + Reels 60s + Video Dài 16:9)
  if (fbPageId && fbToken) {
    if (fs.existsSync(posterPath)) {
      fbPoster = await postFbPhoto({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        photoPath: posterPath,
        caption: football.poster_caption || `Lịch thi đấu bóng đá hôm nay ${football.date_display}`,
        firstComment: appendShopeeToFirstComment(
          football.reel_headline?.first_comment || cfg.first_comment_fallback,
          shopeeOffer
        ),
      });
      console.log(`✅ Facebook Poster Lịch Thi Đấu: ${fbPoster.url}`);
    }
    if (fs.existsSync(reelPath)) {
      fbReel = await postFbReel({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        videoPath: reelPath,
        description: football.reel_headline?.caption || football.reel_headline?.title || '',
        firstComment: appendShopeeToFirstComment(
          football.reel_headline?.first_comment || cfg.first_comment_fallback,
          shopeeOffer
        ),
      });
      console.log(`✅ Facebook Reels Trận Tâm Điểm: ${fbReel.url}`);
    }
    if (fs.existsSync(broadcastPath)) {
      const baseFullComment = ytFull?.url
        ? `${football.full_broadcast?.first_comment || cfg.first_comment_fallback}\n\n▶️ Xem bản HD trên YouTube: ${ytFull.url}`
        : football.full_broadcast?.first_comment || cfg.first_comment_fallback;
      const fullComment = appendShopeeToFirstComment(baseFullComment, shopeeOffer);
      fbFull = await postFbLongVideo({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        videoPath: broadcastPath,
        title: football.full_broadcast?.title || `Nhận Định Bóng Đá ${football.date_display}`,
        description: football.full_broadcast?.description || '',
        firstComment: fullComment,
      });
      console.log(`✅ Facebook Bản Tin Dài: ${fbFull.url}`);
    }
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_BONG_DA / FB_PAGE_TOKEN_BONG_DA.');
  }

  // 3. Lưu lịch sử
  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(hist.posts)) hist.posts = [];
  hist.posts.push({
    date: opts.date,
    headline: `${football.top_matches?.[0]?.home?.name || ''} vs ${football.top_matches?.[0]?.away?.name || ''}`,
    title: football.full_broadcast?.title || '',
    fb_poster_id: fbPoster?.post_id || '',
    fb_reel_url: fbReel?.url || '',
    fb_full_url: fbFull?.url || '',
    yt_short_url: ytShort?.url || '',
    yt_full_url: ytFull?.url || '',
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(histPath, JSON.stringify(hist, null, 2), 'utf8');

  // 4. Báo cáo Telegram (gửi Poster 1080x1080 + 5 link)
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat) {
    const lines = [
      `⚽ <b>${escapeHtml(cfg.page_name)}</b> (${escapeHtml(football.date_display)})`,
      `🔥 <b>${escapeHtml(football.full_broadcast?.title || '')}</b>`,
    ];
    if (fbPoster?.url) lines.push(`📅 Poster Lịch FB: ${fbPoster.url}`);
    if (fbReel?.url) lines.push(`🎬 FB Reels Trận Đinh: ${fbReel.url}`);
    if (fbFull?.url) lines.push(`📘 FB Bản Tin Dài: ${fbFull.url}`);
    if (ytShort?.url) lines.push(`⚡ YT Shorts Trận Đinh: ${ytShort.url}`);
    if (ytFull?.url) lines.push(`▶️ YT Bản Tin Dài: ${ytFull.url}`);

    const form = new FormData();
    form.append('chat_id', tgChat);
    form.append('caption', lines.join('\n').slice(0, 1020));
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([fs.readFileSync(posterPath)], { type: 'image/png' }), 'lich-bong-da.png');
    await fetch(`https://api.telegram.org/bot${tgToken}/sendPhoto`, { method: 'POST', body: form });
    console.log('✅ Đã gửi Poster Lịch & bộ link Bóng Đá lên Telegram!');
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Bóng Đá:', err.message);
  process.exit(1);
});
