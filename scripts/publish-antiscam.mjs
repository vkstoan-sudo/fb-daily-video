/**
 * Đăng trọn bộ 3 sản phẩm Cảnh Giác Lừa Đảo Hằng Ngày (18:30 VN):
 *  1. Poster Cảnh Báo Khẩn 1080x1080 -> Facebook Page Photo
 *  2. Reels 9:16 (60-75s) Bóc Tách Nhanh -> Facebook Reels (+ First Comment + Shopee Affiliate) + YouTube Shorts
 *  3. Bản Tin Điều Tra Chuyên Sâu 16:9 (5-8 phút, <14p) -> YouTube Video dài (Project #2 YT_CLIENT_ID_2) + Facebook Video dài
 *  4. Gửi Poster Cảnh Báo + trọn bộ 5 link về Telegram (@Aiauto888_bot) & lưu output/history-chong-lua-dao.json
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
  const opts = { channel: 'chong-lua-dao', date: getTodayVN(), dryRun: false };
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
  form.append('source', new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }), 'canh-bao-lua-dao.png');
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
      label: 'FB Poster Lừa Đảo',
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
      label: 'FB Reels Lừa Đảo',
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
      label: 'FB Video Dài Lừa Đảo',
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

async function uploadYouTubeVideo({
  accessToken,
  videoPath,
  thumbPath,
  title,
  description,
  tags,
  categoryId,
  privacyStatus,
  isShort = false,
}) {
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
  const runKey = `chong-lua-dao-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const caseData = JSON.parse(fs.readFileSync(path.join(dayDir, 'case.json'), 'utf8'));

  const posterPath = path.join(dayDir, 'warning-poster.png');
  const reelPath = path.join(dayDir, 'reel.mp4');
  const investigationPath = path.join(dayDir, 'investigation.mp4');
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');

  if (opts.dryRun) {
    console.log(`=== ANTISCAM DRY RUN [${runKey}] ===`);
    console.log(`Vụ án thật    : ${caseData.real_case?.title}`);
    console.log(`Nguồn báo chí : ${caseData.real_case?.source_name}`);
    console.log(`Tiêu đề Full  : ${caseData.full_investigation?.title}`);
    return;
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID_LUA_DAO'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_TOKEN_LUA_DAO'] || '').trim();
  const ytClientId = (process.env[cfg.yt_client_id_env || 'YT_CLIENT_ID_2'] || process.env.YT_CLIENT_ID || '').trim();
  const ytClientSecret = (process.env[cfg.yt_client_secret_env || 'YT_CLIENT_SECRET_2'] || process.env.YT_CLIENT_SECRET || '').trim();
  const ytRefresh = (process.env[cfg.yt_refresh_token_env || 'YT_REFRESH_TOKEN_LUA_DAO'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  let fbPoster = null;
  let fbReel = null;
  let fbFull = null;
  let ytShort = null;
  let ytFull = null;

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: caseData.full_investigation?.title || '',
    topic: `${caseData.tactic_badge || ''} ${caseData.real_case?.title || ''}`,
    text: caseData.full_investigation?.description || '',
  });

  // 1. Đăng YouTube (Video Điều Tra Dài 16:9 + YouTube Shorts bằng Project #2)
  if (ytClientId && ytClientSecret && ytRefresh) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      if (fs.existsSync(investigationPath)) {
        ytFull = await uploadYouTubeVideo({
          accessToken,
          videoPath: investigationPath,
          thumbPath,
          title: caseData.full_investigation?.title || `Cảnh Giác Lừa Đảo ${caseData.date_display}`,
          description: appendShopeeToYouTubeDesc(caseData.full_investigation?.description || '', shopeeOffer),
          tags: cfg.yt_default_tags || [],
          categoryId: cfg.yt_category_id || '27',
          privacyStatus: ytPrivacy,
          isShort: false,
        });
        console.log(`✅ YouTube Bản Tin Điều Tra: ${ytFull.url}`);
      }
      if (fs.existsSync(reelPath)) {
        const sTitle = `${caseData.reel_alert?.title || 'Cảnh Báo Lừa Đảo'} #Shorts`.slice(0, 100);
        const sDesc = appendShopeeToYouTubeDesc(
          `${caseData.reel_alert?.caption || ''}\n\n📺 Xem bản điều tra phân tích đầy đủ: ${ytFull?.url || cfg.youtube_channel_url}\n#Shorts`,
          shopeeOffer
        );
        ytShort = await uploadYouTubeVideo({
          accessToken,
          videoPath: reelPath,
          thumbPath: '',
          title: sTitle,
          description: sDesc,
          tags: [...(cfg.yt_default_tags || []), 'Shorts'],
          categoryId: cfg.yt_category_id || '27',
          privacyStatus: ytPrivacy,
          isShort: true,
        });
        console.log(`✅ YouTube Shorts Cảnh Báo Nhanh: ${ytShort.url}`);
      }
    } catch (err) {
      console.warn(`⚠️ Lỗi YouTube Cảnh Giác Lừa Đảo (không ảnh hưởng Facebook): ${err.message}`);
    }
  } else {
    console.log('⏭️ Bỏ qua YouTube vì chưa cấu hình YT_REFRESH_TOKEN_LUA_DAO.');
  }

  // 2. Đăng Facebook Page (Poster Cảnh Báo 1080x1080 + Reels 60s + Video Điều Tra 16:9)
  if (fbPageId && fbToken) {
    if (fs.existsSync(posterPath)) {
      fbPoster = await postFbPhoto({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        photoPath: posterPath,
        caption: caseData.warning_poster?.poster_caption || `Cảnh báo lừa đảo hôm nay ${caseData.date_display}`,
        firstComment: appendShopeeToFirstComment(
          caseData.reel_alert?.first_comment || cfg.first_comment_fallback,
          shopeeOffer
        ),
      });
      console.log(`✅ Facebook Poster Cảnh Báo: ${fbPoster.url}`);
    }
    if (fs.existsSync(reelPath)) {
      fbReel = await postFbReel({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        videoPath: reelPath,
        description: caseData.reel_alert?.caption || caseData.reel_alert?.title || '',
        firstComment: appendShopeeToFirstComment(
          caseData.reel_alert?.first_comment || cfg.first_comment_fallback,
          shopeeOffer
        ),
      });
      console.log(`✅ Facebook Reels Cảnh Báo Nhanh: ${fbReel.url}`);
    }
    if (fs.existsSync(investigationPath)) {
      const baseFullComment = ytFull?.url
        ? `${caseData.full_investigation?.first_comment || cfg.first_comment_fallback}\n\n▶️ Xem bản HD trên YouTube: ${ytFull.url}`
        : caseData.full_investigation?.first_comment || cfg.first_comment_fallback;
      const fullComment = appendShopeeToFirstComment(baseFullComment, shopeeOffer);
      fbFull = await postFbLongVideo({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        videoPath: investigationPath,
        title: caseData.full_investigation?.title || `Cảnh Giác Lừa Đảo ${caseData.date_display}`,
        description: caseData.full_investigation?.description || '',
        firstComment: fullComment,
      });
      console.log(`✅ Facebook Video Điều Tra Dài: ${fbFull.url}`);
    }
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_LUA_DAO / FB_PAGE_TOKEN_LUA_DAO.');
  }

  // 3. Lưu lịch sử vụ án đã phân tích
  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(hist.posts)) hist.posts = [];
  hist.posts.push({
    date: opts.date,
    case_key: caseData.real_case?.case_key || '',
    case_title: caseData.real_case?.title || '',
    source_name: caseData.real_case?.source_name || '',
    tactic: caseData.tactic_badge || '',
    title: caseData.full_investigation?.title || '',
    fb_poster_id: fbPoster?.post_id || '',
    fb_reel_url: fbReel?.url || '',
    fb_full_url: fbFull?.url || '',
    yt_short_url: ytShort?.url || '',
    yt_full_url: ytFull?.url || '',
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(histPath, JSON.stringify(hist, null, 2), 'utf8');

  // 4. Báo cáo Telegram (gửi Poster Cảnh Báo 1080x1080 + 5 link)
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat) {
    const lines = [
      `🛡️ <b>${escapeHtml(cfg.page_name)}</b> (${escapeHtml(caseData.date_display)})`,
      `🚨 <b>${escapeHtml(caseData.full_investigation?.title || '')}</b>`,
      `📰 <i>${escapeHtml(caseData.source_label || '')}</i>`,
    ];
    if (fbPoster?.url) lines.push(`📋 Poster Cảnh Báo FB: ${fbPoster.url}`);
    if (fbReel?.url) lines.push(`🎬 FB Reels Bóc Tách: ${fbReel.url}`);
    if (fbFull?.url) lines.push(`📘 FB Bản Tin Điều Tra: ${fbFull.url}`);
    if (ytShort?.url) lines.push(`⚡ YT Shorts Cảnh Báo: ${ytShort.url}`);
    if (ytFull?.url) lines.push(`▶️ YT Bản Tin Điều Tra: ${ytFull.url}`);

    const form = new FormData();
    form.append('chat_id', tgChat);
    form.append('caption', lines.join('\n').slice(0, 1020));
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([fs.readFileSync(posterPath)], { type: 'image/png' }), 'canh-bao-lua-dao.png');
    await fetch(`https://api.telegram.org/bot${tgToken}/sendPhoto`, { method: 'POST', body: form });
    console.log('✅ Đã gửi Poster Cảnh Báo & bộ link Cảnh Giác Lừa Đảo lên Telegram!');
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Cảnh Giác Lừa Đảo:', err.message);
  process.exit(1);
});
