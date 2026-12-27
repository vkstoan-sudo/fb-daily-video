/**
 * Gửi video MP4 + caption + link Facebook Reels & YouTube Shorts qua Telegram Bot API.
 * Hỗ trợ:
 *  - TELEGRAM_CHAT_ID: Chat cá nhân / nhóm quản trị nhận video + báo cáo kết quả (và cảnh báo khi lỗi)
 *  - TELEGRAM_CHAT_ID_<CHANNEL>: Channel Telegram riêng của từng kênh (tự đăng video MP4 + caption sạch)
 *
 * Cách dùng:
 *  node scripts/notify-telegram.mjs --channel meo-ai --date 2026-12-22 --slot evening
 *  node scripts/notify-telegram.mjs --channel meo-ai --date 2026-12-22 --slot evening --status failed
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
  const opts = {
    channel: 'meo-ai',
    date: getTodayVN(),
    slot: '',
    status: 'success',
    error: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (a === '--status' && argv[i + 1]) opts.status = argv[++i];
    else if (a === '--error' && argv[i + 1]) opts.error = argv[++i];
  }
  return opts;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function sendTelegramMessage(botToken, chatId, htmlText) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText.slice(0, 4096),
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram sendMessage lỗi (${chatId}): ${JSON.stringify(data)}`);
  }
  return data.result;
}

async function sendTelegramVideo(botToken, chatId, videoPath, htmlCaption) {
  const buffer = fs.readFileSync(videoPath);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', htmlCaption.slice(0, 1020));
  form.append('parse_mode', 'HTML');
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([buffer], { type: 'video/mp4' }), path.basename(videoPath));

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendVideo`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram sendVideo lỗi (${chatId}): ${JSON.stringify(data)}`);
  }
  return data.result;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const adminChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const channelConfig = loadChannelConfig(opts.channel);
  const channelChatEnv = channelConfig.tg_chat_id_env || '';
  const channelChatId = channelChatEnv ? (process.env[channelChatEnv] || '').trim() : '';

  if (!botToken || (!adminChatId && !channelChatId)) {
    console.log(`⏭️ Bỏ qua Telegram cho kênh [${opts.channel}] vì chưa cấu hình TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID.`);
    return;
  }

  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const script = readJsonSafe(path.join(dayDir, 'script.json'));
  const fbRes = readJsonSafe(path.join(dayDir, 'publish-result.json'));
  const ytRes = readJsonSafe(path.join(dayDir, 'youtube-result.json'));
  const ttRes = readJsonSafe(path.join(dayDir, 'tiktok-result.json'));
  const thRes = readJsonSafe(path.join(dayDir, 'threads-result.json'));
  const igRes = readJsonSafe(path.join(dayDir, 'instagram-publish-result.json'));
  const videoPath = path.join(dayDir, 'reel.mp4');
  const hasVideo = fs.existsSync(videoPath) && fs.statSync(videoPath).size <= 48 * 1024 * 1024;

  const pageName = channelConfig.page_name || opts.channel;
  const fbUrl = fbRes?.video_id ? `https://www.facebook.com/reel/${fbRes.video_id}` : '';
  const ytUrl = ytRes?.url || (ytRes?.video_id ? `https://youtube.com/shorts/${ytRes.video_id}` : '');
  const ttInfo = ttRes?.publish_id
    ? ttRes.profile_url || `${ttRes.mode || 'direct'} (${ttRes.privacy_level || ''} · ${ttRes.status || ''})`
    : '';
  const thUrl = thRes?.permalink || '';
  const igUrl = igRes?.url || '';

  // Trường hợp job bị lỗi: chỉ gửi cảnh báo ngắn cho adminChatId
  if (opts.status !== 'success') {
    if (adminChatId) {
      const errMsg = [
        `❌ <b>Lỗi chạy Cloud [${escapeHtml(pageName)}]</b>`,
        `• Khung chạy: <code>${escapeHtml(runKey)}</code>`,
        opts.error ? `• Chi tiết: ${escapeHtml(opts.error)}` : '• Hãy kiểm tra log trên GitHub Actions.',
      ].join('\n');
      await sendTelegramMessage(botToken, adminChatId, errMsg);
      console.log(`✅ Đã gửi cảnh báo lỗi lên Telegram (${adminChatId}).`);
    }
    return;
  }

  const title = script?.title || script?.topic || `Video ${runKey}`;
  const slotLabel = opts.slot === 'morning' ? '08:00 sáng' : opts.slot === 'evening' ? '19:00 tối' : opts.date;

  // 1. Gửi báo cáo + video MP4 về chat cá nhân / quản trị (TELEGRAM_CHAT_ID)
  if (adminChatId) {
    const lines = [
      `✅ <b>${escapeHtml(pageName)}</b> (${escapeHtml(slotLabel)})`,
      `🎬 <b>${escapeHtml(title)}</b>`,
    ];
    if (fbUrl) lines.push(`📘 Facebook Reels: ${fbUrl}`);
    if (ytUrl) lines.push(`▶️ YouTube Shorts: ${ytUrl}`);
    if (ttInfo) lines.push(`🎵 TikTok: ${escapeHtml(ttInfo)}`);
    if (thUrl) lines.push(`🧵 Threads: ${thUrl}`);
    if (igUrl) lines.push(`📸 Instagram Reels: ${igUrl}`);
    if (script?.caption) {
      const shortCap = script.caption.length > 520 ? `${script.caption.slice(0, 517)}...` : script.caption;
      lines.push('', escapeHtml(shortCap));
    }
    const adminCaption = lines.join('\n');

    if (hasVideo) {
      await sendTelegramVideo(botToken, adminChatId, videoPath, adminCaption);
    } else {
      await sendTelegramMessage(botToken, adminChatId, adminCaption);
    }
    console.log(`✅ Đã gửi video & báo cáo lên Telegram quản trị (${adminChatId}).`);
  }

  // 2. Nếu có Telegram Channel riêng cho kênh này (khác với adminChatId), đăng video + caption sạch lên Channel
  if (channelChatId && channelChatId !== adminChatId) {
    const chanLines = [`<b>${escapeHtml(title)}</b>`];
    if (script?.caption) chanLines.push('', escapeHtml(script.caption));
    const chanCaption = chanLines.join('\n');

    if (hasVideo) {
      await sendTelegramVideo(botToken, channelChatId, videoPath, chanCaption);
    } else {
      await sendTelegramMessage(botToken, channelChatId, chanCaption);
    }
    console.log(`✅ Đã đăng video lên Telegram Channel riêng của [${opts.channel}] (${channelChatId}).`);
  }
}

main().catch((err) => {
  console.error('❌ Lỗi gửi Telegram:', err.message);
  process.exit(1);
});
