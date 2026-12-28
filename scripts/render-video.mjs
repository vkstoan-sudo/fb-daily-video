/**
 * Script tự động dựng video Facebook Reels 9:16 (1080x1920, 30fps, H.264 + AAC)
 * phiên bản tối ưu giữ chân người xem (High-Retention Reels):
 *  1. Giọng đọc tiếng Việt năng động (+10%) bằng Microsoft Edge Neural TTS
 *  2. Từng cảnh 9:16 với ảnh minh họa (hiệu ứng zoom mượt Ken Burns) + nhãn Series vàng nổi bật + phụ đề tiếng Việt lớn rõ nét
 *  3. Ghép toàn bộ cảnh + trộn nhạc nền ambient không bản quyền êm nhẹ dưới giọng đọc + thanh tiến độ chạy dọc video
 *
 * Cách dùng:
 *  node scripts/render-video.mjs --date 2026-12-22 --slot evening
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveRunKey,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';
import { synthesizeNaturalSpeech } from './tts-engine.mjs';
import { buildSyncedCaptionFilters } from './caption-utils.mjs';
import { buildFollowCtaFilters } from './follow-cta-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_PATH =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);
const FFPROBE_PATH =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

function parseArgs(argv) {
  const opts = { channel: 'meo-ai', date: getTodayVN(), slot: '', copyTo: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) {
      opts.channel = argv[++i];
    } else if (argv[i] === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
    } else if (argv[i] === '--slot' && argv[i + 1]) {
      opts.slot = argv[++i];
    } else if (argv[i] === '--copy-to' && argv[i + 1]) {
      opts.copyTo = argv[++i];
    }
  }
  return opts;
}

// Sử dụng font chuyên dụng tiếng Việt Be Vietnam Pro (đóng gói sẵn trong assets/fonts/)
function resolveVietnameseFont() {
  return resolveDedicatedVietnameseFont('bold');
}

function escapeFilterPath(filePath) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

// Tự động làm sạch ký tự lỗi ô vuông & xuống dòng phụ đề tiếng Việt gọn gàng trên màn hình điện thoại
function wrapVietnameseText(text, maxCharsPerLine = 22) {
  const cleaned = sanitizeDisplayText(text).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxCharsPerLine) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

// Làm sạch văn bản trước khi gửi sang Edge TTS SSML (tránh lỗi XML do ký tự &, <, >, emoji)
function sanitizeForTTS(text) {
  return (text || '')
    .replace(/&/g, ' và ')
    .replace(/#(\d+)/g, ' số $1')
    .replace(/[<>]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const REEL_SFX_VOLUMES = {
  whoosh: 0.28,
  pop: 0.3,
  ding: 0.3,
  gavel: 0.4,
  'zen-chime': 0.35,
  'ev-chime': 0.32,
  cassette: 0.36,
  'piano-chime': 0.34,
  sizzle: 0.24,
  chop: 0.28,
};

// Chọn hiệu ứng SFX mặc định phù hợp từng kênh nếu kịch bản không chỉ định
function resolveSceneSfx(channelId, sceneIndex, totalScenes, requestedSfx) {
  const req = String(requestedSfx || '').trim().toLowerCase();
  if (req === 'none') return '';

  // Riêng kênh Ẩm Thực luôn ưu tiên tiếng ASMR bếp núc (xèo chảo + thái thớt + ding chốt món)
  if (channelId === 'am-thuc') {
    if (sceneIndex === 0) return 'sizzle';
    if (sceneIndex === 1) return 'chop';
    if (sceneIndex === totalScenes - 1) return 'ding';
    return sceneIndex % 2 === 1 ? 'sizzle' : 'whoosh';
  }

  if (req && REEL_SFX_VOLUMES[req]) return req;

  if (channelId === 'phat-giao') {
    if (sceneIndex === 0 || sceneIndex === totalScenes - 1) return 'zen-chime';
    return '';
  }
  if (channelId === 'ky-uc-8x') {
    if (sceneIndex === 0) return 'cassette';
    if (sceneIndex === totalScenes - 1) return 'piano-chime';
    return '';
  }
  if (channelId === 'luat-doi-song') {
    if (sceneIndex === 0) return 'gavel';
    if (sceneIndex === totalScenes - 1) return 'ding';
    return 'whoosh';
  }
  if (channelId === 'vf3') {
    if (sceneIndex === 0) return 'ev-chime';
    if (sceneIndex === totalScenes - 1) return 'ding';
    return sceneIndex % 2 === 1 ? 'pop' : 'whoosh';
  }
  // meo-ai & mặc định
  if (sceneIndex === 0) return 'pop';
  if (sceneIndex === totalScenes - 1) return 'ding';
  return sceneIndex % 2 === 1 ? 'whoosh' : 'pop';
}

// Tính tốc độ & cao độ nhịp đọc tự nhiên theo từng cảnh và từng kênh
function resolveSceneProsody(baseRate, pace, channelId) {
  const basePct = parseFloat(String(baseRate || '+8%').replace('%', '')) || 0;
  let delta = 0;
  let pitch = '+0Hz';

  if (channelId === 'phat-giao' || channelId === 'ky-uc-8x') {
    if (pace === 'hook' || pace === 'calm') {
      delta = -4;
      pitch = '-4Hz';
    } else if (pace === 'emphatic') {
      delta = -6;
      pitch = '-5Hz';
    } else {
      pitch = '-3Hz';
    }
  } else {
    if (pace === 'hook') {
      delta = 2;
      pitch = '+1Hz';
    } else if (pace === 'emphatic') {
      delta = -6;
      pitch = '-2Hz';
    } else if (pace === 'calm') {
      delta = -8;
      pitch = '-4Hz';
    }
  }

  const finalPct = Math.max(-22, Math.min(18, Math.round(basePct + delta)));
  const rateStr = `${finalPct >= 0 ? '+' : ''}${finalPct}%`;
  return { rate: rateStr, pitch };
}

// Dự phòng giọng đọc tiếng Việt ổn định 100% từ Google TTS khi Edge TTS bị nghẽn WebSocket trên Cloud
async function synthesizeGoogleTTS(text, outputMp3Path, rate = '+10%', isMaleVoice = false) {
  // Chia nhỏ câu dưới 170 ký tự theo dấu câu để Google TTS đọc trôi chảy
  const chunks = [];
  const sentences = text.split(/(?<=[.,!?;:])\s+/);
  let buf = '';
  for (const s of sentences) {
    if (!buf) {
      buf = s;
    } else if ((buf + ' ' + s).length <= 165) {
      buf += ' ' + s;
    } else {
      chunks.push(buf);
      buf = s;
    }
  }
  if (buf) chunks.push(buf);

  const partFiles = [];
  const dir = path.dirname(outputMp3Path);
  const base = path.basename(outputMp3Path, '.mp3');
  try {
    for (let i = 0; i < chunks.length; i++) {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(chunks[i])}`;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
      const audioBuf = Buffer.from(await res.arrayBuffer());
      if (audioBuf.length < 400) throw new Error('Google TTS trả về audio rỗng.');
      const partPath = path.join(dir, `${base}_g${i}.mp3`);
      fs.writeFileSync(partPath, audioBuf);
      partFiles.push(partPath);
    }

    // Chuyển rate (+10% / -4%) sang hệ số atempo của FFmpeg (+ hạ cao độ trầm nếu kênh dùng giọng nam)
    const pct = parseFloat(String(rate).replace('%', '')) || 0;
    const tempo = Math.max(0.85, Math.min(1.25, 1 + pct / 100));
    const afChain = isMaleVoice
      ? `asetrate=24000*0.80,aresample=44100,atempo=${Math.min(1.4, tempo * 1.16).toFixed(2)}`
      : `atempo=${tempo.toFixed(2)}`;

    if (partFiles.length === 1) {
      execFileSync(
        FFMPEG_PATH,
        ['-y', '-i', partFiles[0], '-af', afChain, '-c:a', 'libmp3lame', '-b:a', '96k', outputMp3Path],
        { stdio: 'pipe' }
      );
    } else {
      const listPath = path.join(dir, `${base}_glist.txt`);
      fs.writeFileSync(
        listPath,
        partFiles.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8'
      );
      execFileSync(
        FFMPEG_PATH,
        ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-af', afChain, '-c:a', 'libmp3lame', '-b:a', '96k', outputMp3Path],
        { stdio: 'pipe' }
      );
      fs.unlinkSync(listPath);
    }
    return outputMp3Path;
  } finally {
    for (const f of partFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
}

// Chuyển văn bản tiếng Việt sang MP3 bằng Edge TTS (retry giãn nhịp 5 lần giữ đồng nhất giọng đọc + chống rớt socket)
async function synthesizeTTS(text, outputMp3Path, voice, rate = '+10%', pitch = '+0Hz', retries = 5) {
  const safeText = sanitizeForTTS(text);
  const isMaleVoice = /NamMinh/i.test(String(voice || ''));

  for (let attempt = 1; attempt <= retries; attempt++) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 12000, synthesisTimeoutMs: 25000 });
    try {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(safeText, { rate, pitch });
      await new Promise((resolve, reject) => {
        let settled = false;
        const chunks = [];
        const cleanup = () => {
          try { audioStream.destroy(); } catch {}
          try { tts.close(); } catch {}
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Edge TTS timeout'));
        }, 20000);
        audioStream.on('data', (d) => {
          if (!settled) chunks.push(d);
        });
        audioStream.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const buf = Buffer.concat(chunks);
          if (buf.length < 500) {
            cleanup();
            return reject(new Error('File âm thanh TTS trả về quá nhỏ hoặc rỗng.'));
          }
          fs.writeFileSync(outputMp3Path, buf);
          cleanup();
          resolve();
        });
        audioStream.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        });
      });

      // Giãn nhịp nhẹ giữa các cảnh để Edge TTS ổn định 100%
      await new Promise((r) => setTimeout(r, 380));
      return outputMp3Path;
    } catch (err) {
      try {
        tts.close();
      } catch {
        // Bỏ qua lỗi đóng socket
      }
      if (attempt < retries) {
        console.warn(`  [TTS] Thử lại Edge TTS lần ${attempt + 1}/${retries} do lỗi: ${err.message}`);
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      } else {
        console.warn(`  [TTS] Edge TTS gián đoạn, chuyển sang giọng đọc dự phòng Google TTS (vi)...`);
        return await synthesizeGoogleTTS(safeText, outputMp3Path, rate, isMaleVoice);
      }
    }
  }
}

// Đo thời lượng file âm thanh/video (giây) bằng ffprobe
function getMediaDuration(mediaPath) {
  const output = execFileSync(
    FFPROBE_PATH,
    [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      mediaPath,
    ],
    { encoding: 'utf8' }
  ).trim();
  const duration = parseFloat(output);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Không đo được thời lượng media: ${mediaPath}`);
  }
  return duration;
}

// Dựng 1 cảnh video MP4 (1080x1920, 30fps) với ảnh nền + nhãn Series + nhãn phân mục động + phụ đề động nhảy từng cụm chuẩn CapCut + giọng đọc
function resolveSectionTagColor(sectionTag, sceneIndex) {
  const s = String(sectionTag || '').toUpperCase();
  // Nhãn màu xe điện VF3 Thực Chiến
  if (/TÌNH HUỐNG CHỦ XE|HỘI CHỦ XE/.test(s)) return '#0284C7';
  if (/THỰC TẾ SỬ DỤNG|CHI PHÍ & HIỆU QUẢ/.test(s)) return '#0F766E';
  if (/KINH NGHIỆM SỐ/.test(s)) return '#2563EB';
  if (/BẢO HÀNH/.test(s)) return '#B45309';
  // Nhãn màu thiền tịnh ấm áp cho kênh Tĩnh Tâm - Lời Phật Dạy
  if (/KHỞI DUYÊN|GIEO DUYÊN/.test(s)) return '#B45309';
  if (/CÂU CHUYỆN XƯA|BIẾN CỐ/.test(s)) return '#78350F';
  if (/NGỘ RA|LỜI PHẬT DẠY/.test(s)) return '#92400E';
  if (/THỰC HÀNH HÔM NAY/.test(s)) return '#047857';
  // Nhãn màu công nghệ thực chiến cho kênh Mẹo AI Mỗi Ngày
  if (/BÀI TOÁN|NỖI ĐAU/.test(s)) return '#DC2626';
  if (/CÔNG CỤ AI|MIỄN PHÍ/.test(s)) return '#0284C7';
  if (/BƯỚC 1|CHUẨN BỊ/.test(s)) return '#2563EB';
  if (/PROMPT|CÂU LỆNH/.test(s)) return '#D97706';
  if (/BƯỚC 3|XUẤT KẾT QUẢ/.test(s)) return '#059669';
  if (/LỖI SAI|CẦN TRÁNH/.test(s)) return '#B91C1C';
  if (/TRƯỚC & SAU|SO SÁNH/.test(s)) return '#7C3AED';
  if (/COPY PROMPT/.test(s)) return '#0F766E';
  // Nhãn màu ẩm thực rực rỡ kích thích vị giác cho kênh Bếp Ngon Mỗi Ngày
  if (/THÀNH PHẨM|GÂY THÈM/.test(s)) return '#DC2626';
  if (/NGUYÊN LIỆU/.test(s)) return '#15803D';
  if (/MẸO SƠ CHẾ|ĐẦU BẾP/.test(s)) return '#0369A1';
  if (/TỶ LỆ SỐT|SỐT VÀNG|GIA VỊ/.test(s)) return '#D97706';
  if (/CHỈNH LỬA|KỸ THUẬT/.test(s)) return '#EA580C';
  if (/CƠM NÓNG|THƯỞNG THỨC/.test(s)) return '#9A3412';
  if (/LƯU CÔNG THỨC/.test(s)) return '#B91C1C';
  // Nhãn màu pháp lý chuyên sâu cho kênh Luật & Đời Sống
  if (/TÌNH HUỐNG|GÂY SỐC|CẢNH BÁO/.test(s)) return '#DC2626';
  if (/LUẬT CŨ|THỰC TẾ/.test(s)) return '#475569';
  if (/ĐIỂM MỚI|CĂN CỨ|BLHS|LUẬT 2026/.test(s)) return '#1D4ED8';
  if (/CẤU THÀNH|RANH GIỚI|CHẾ TÀI|HÌNH PHẠT|HỆ LỤY/.test(s)) return '#B45309';
  if (/ỦNG HỘ|CHIỀU 1/.test(s)) return '#047857';
  if (/PHẢN BIỆN|CHIỀU 2|BĂN KHOĂN/.test(s)) return '#C2410C';
  if (/BẢO VỆ|TRANH LUẬN|LỜI KHUYÊN/.test(s)) return '#6D28D9';
  const fallback = ['#DC2626', '#1D4ED8', '#B45309', '#047857', '#C2410C', '#6D28D9'];
  return fallback[sceneIndex % fallback.length];
}

function renderSceneClip({
  sceneIndex,
  channelId,
  imagePath,
  videoPath = null,
  audioPath,
  sfxName,
  pauseAfterSec = 0.18,
  narration = '',
  fallbackSubtitle = '',
  sectionTagFilePath = null,
  sectionTagColor = '#1D4ED8',
  keyFactFilePath = null,
  hookHeadlineFilePath = null,
  workDir,
  headerFilePath,
  ctaFilePath,
  speechDurationSec,
  durationSec,
  outputClipPath,
  fontPath,
  extraBoldFontPath,
  badgeBg = '0xFACC15',
  badgeText = '0x0F172A',
}) {
  const fps = 30;
  const totalFrames = Math.max(30, Math.ceil(durationSec * fps));
  const escapedFont = escapeFilterPath(fontPath);
  const escapedHeaderFile = headerFilePath ? escapeFilterPath(headerFilePath) : null;
  const escapedSectionTagFile = sectionTagFilePath ? escapeFilterPath(sectionTagFilePath) : null;
  const escapedKeyFactFile = keyFactFilePath ? escapeFilterPath(keyFactFilePath) : null;
  const escapedHookFile = hookHeadlineFilePath ? escapeFilterPath(hookHeadlineFilePath) : null;
  const escapedCtaFile = ctaFilePath ? escapeFilterPath(ctaFilePath) : null;
  const hasVideo = videoPath && fs.existsSync(videoPath);
  const hasImage = imagePath && fs.existsSync(imagePath);

  const inputs = [];
  const filters = [];

  if (hasVideo) {
    // Video chuyển động thật HD (Pixabay / Pexels MP4): chạy mượt 30fps, phủ kín khung 9:16 không méo hình!
    // Riêng kênh Ẩm Thực áp màu ấm mọng vàng giòn kích thích vị giác chuẩn top video ẩm thực VN!
    const foodGrade =
      channelId === 'am-thuc'
        ? ',eq=contrast=1.08:saturation=1.22:brightness=0.02,colorbalance=rs=0.04:gs=0.01:bs=-0.04'
        : channelId === 'phat-giao'
          ? ',colorbalance=rs=0.04:gs=0.02:bs=-0.04,eq=contrast=1.05:saturation=1.08'
          : '';
    inputs.push('-stream_loop', '-1', '-i', videoPath);
    filters.push(
      `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=${fps}${foodGrade},setsar=1[bg]`
    );
  } else if (hasImage) {
    // Ảnh nền thật: phủ kín khung 9:16 + chuyển động máy quay 4 hướng mượt mà theo từng cảnh (Zoom-in / Pan trái->phải / Zoom-out / Pan phải->trái)
    inputs.push('-loop', '1', '-i', imagePath);
    const motionMode = sceneIndex % 4;
    let zpExpr;
    if (motionMode === 0) {
      // Cảnh 1, 5: Zoom-in mượt vào trung tâm
      zpExpr = `z='min(zoom+0.0009,1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
    } else if (motionMode === 1) {
      // Cảnh 2: Pan nhẹ từ trái sang phải giữ góc nhìn rộng 1.09x
      zpExpr = `z='1.09':x='(iw-iw/zoom)*on/${totalFrames}':y='ih/2-(ih/zoom/2)'`;
    } else if (motionMode === 2) {
      // Cảnh 3: Zoom-out điện ảnh từ 1.13x về 1.01x
      zpExpr = `z='max(1.13-0.0008*on,1.01)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
    } else {
      // Cảnh 4: Pan nhẹ từ phải sang trái giữ góc nhìn rộng 1.09x
      zpExpr = `z='1.09':x='(iw-iw/zoom)*(1-on/${totalFrames})':y='ih/2-(ih/zoom/2)'`;
    }
    // Ký Ức 8X áp màu phim nhựa Kodak 90s; Ẩm Thực áp màu ấm mọng vàng giòn kích thích vị giác!
    const filmGrade =
      channelId === 'ky-uc-8x'
        ? ',colorbalance=rs=0.05:gs=0.02:bs=-0.05:rm=0.04:bm=-0.04,eq=contrast=1.08:saturation=0.86,noise=alls=6:allf=t+u,vignette=PI/4.8'
        : channelId === 'am-thuc'
          ? ',eq=contrast=1.08:saturation=1.22:brightness=0.02,colorbalance=rs=0.04:gs=0.01:bs=-0.04'
          : channelId === 'phat-giao'
            ? ',colorbalance=rs=0.04:gs=0.02:bs=-0.04,eq=contrast=1.05:saturation=1.08'
            : '';
    filters.push(
      `[0:v]scale=1280:2276:force_original_aspect_ratio=increase,crop=1280:2276,` +
        `zoompan=${zpExpr}:d=${totalFrames}:s=1080x1920:fps=${fps}${filmGrade},` +
        `setsar=1[bg]`
    );
  } else {
    // Nền dark modern đa sắc dự phòng nếu cảnh không có ảnh
    const palette = ['0x0f172a', '0x1e1b4b', '0x0c4a6e', '0x172554', '0x1e293b'];
    const bgColor = palette[sceneIndex % palette.length];
    inputs.push('-f', 'lavfi', '-i', `color=c=${bgColor}:s=1080x1920:r=${fps}:d=${durationSec.toFixed(2)}`);
    filters.push(`[0:v]setsar=1[bg]`);
  }

  inputs.push('-i', audioPath);

  // Lớp phủ nhẹ giúp ảnh nền sáng rõ trong khi phụ đề động chuẩn CapCut bật nổi bật ở vùng an toàn trung tâm-dưới
  let currentLabel = 'bg';
  filters.push(
    `[${currentLabel}]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.10:t=fill,` +
      `drawbox=x=0:y=ih*0.58:w=iw:h=ih*0.26:color=black@0.28:t=fill[vdim]`
  );
  currentLabel = 'vdim';

  // Nhãn Series nổi bật theo màu nhận diện của từng kênh
  if (escapedHeaderFile) {
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedHeaderFile}':expansion=none:` +
        `fontcolor=${badgeText}:fontsize=44:line_spacing=10:` +
        `x=(w-text_w)/2:y=160:` +
        `box=1:boxcolor=${badgeBg}@0.96:boxborderw=20[vhead]`
    );
    currentLabel = 'vhead';
  }

  // Nhãn phân mục đổi màu theo từng giai đoạn phân tích (chống đơn điệu cho kênh Luật chuyên sâu!)
  if (escapedSectionTagFile) {
    const escExtra = escapeFilterPath(extraBoldFontPath || fontPath);
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escExtra}':textfile='${escapedSectionTagFile}':expansion=none:` +
        `fontcolor=white:fontsize=34:` +
        `x=(w-text_w)/2:y=252:` +
        `box=1:boxcolor=${sectionTagColor}@0.95:boxborderw=14[vstag]`
    );
    currentLabel = 'vstag';
  }

  // Khung chốt ý pháp lý đắt giá (cảnh 2 trở đi) giúp người xem nắm ngay điều luật/mức phạt/2 phe
  if (escapedKeyFactFile && sceneIndex > 0) {
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedKeyFactFile}':expansion=none:` +
        `fontcolor=#FEF08A:fontsize=38:line_spacing=10:` +
        `x=(w-text_w)/2:y=338:` +
        `box=1:boxcolor=#0F172A@0.82:boxborderw=18:borderw=2:bordercolor=black@0.85[vkfact]`
    );
    currentLabel = 'vkfact';
  }

  // Lớp Hook 3 giây đầu (chỉ ở Cảnh 1): Tiêu đề to đập thẳng vào mắt ngay frame 0 giữ chân người lướt!
  if (escapedHookFile && sceneIndex === 0) {
    const escExtra = escapeFilterPath(extraBoldFontPath || fontPath);
    const hookY = escapedSectionTagFile ? 338 : 290;
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escExtra}':textfile='${escapedHookFile}':expansion=none:` +
        `fontcolor=#FEF08A:fontsize=54:line_spacing=14:` +
        `x=(w-text_w)/2:y=${hookY}:` +
        `box=1:boxcolor=#0F172A@0.86:boxborderw=22:borderw=4:bordercolor=black@0.95:` +
        `enable='between(t,0,${Math.min(durationSec, 3.6).toFixed(2)})'[vhook]`
    );
    currentLabel = 'vhook';
  }

  // Phụ đề động nhảy từng cụm 4-5 từ chuẩn CapCut đồng bộ thời gian thực theo giọng đọc
  const sfxFile = sfxName ? path.join(SFX_DIR, `${sfxName}.wav`) : '';
  const hasSfx = Boolean(sfxFile && fs.existsSync(sfxFile));
  const speechDelaySec = hasSfx ? 0.10 : 0.06;

  const captionFilters = buildSyncedCaptionFilters({
    narration,
    fallbackSubtitle,
    speechStartSec: speechDelaySec,
    speechDurationSec: speechDurationSec || Math.max(0.8, durationSec - pauseAfterSec - 0.12),
    totalClipSec: durationSec,
    fontPath: extraBoldFontPath || fontPath,
    workDir,
    prefix: `s${sceneIndex}`,
    yExpr: 'h*0.63',
    fontSize: 56,
    highlightColor: '#FACC15',
    baseColor: '#FFFFFF',
    boxColor: 'black@0.78',
    maxWordsPerChunk: 5,
    maxCharsPerLine: 20,
  });

  // Cắt nhịp sắc gọn (0.06s, không chớp đen lâu giữa các cảnh; cảnh 1 frame 0 sáng rõ 100%)
  const fadeFilter =
    sceneIndex === 0
      ? `fade=t=out:st=${Math.max(0.25, durationSec - 0.06).toFixed(2)}:d=0.06`
      : `fade=t=in:st=0:d=0.06,fade=t=out:st=${Math.max(0.25, durationSec - 0.06).toFixed(2)}:d=0.06`;

  const subOutLabel = escapedCtaFile ? 'vsub' : 'vout';
  if (captionFilters.length > 0) {
    filters.push(
      `[${currentLabel}]${captionFilters.join(',')}${escapedCtaFile ? `[${subOutLabel}]` : `,${fadeFilter}[vout]`}`
    );
  } else {
    filters.push(`[${currentLabel}]${escapedCtaFile ? `copy[${subOutLabel}]` : `${fadeFilter}[vout]`}`);
  }

  // Thanh CTA Thích & Lưu + Bảng nút đỏ nhấp nháy "BẤM THEO DÕI / ĐĂNG KÝ NGAY!" ở 3.8 giây cuối cảnh chốt
  if (escapedCtaFile) {
    const followCtaFilters = buildFollowCtaFilters({
      workDir,
      prefix: `rv-s${sceneIndex}`,
      fontPath: extraBoldFontPath || fontPath,
      totalDurationSec: durationSec,
      showLastSec: Math.min(3.8, durationSec),
      isLandscape: false,
      headline: 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
      subline: 'ĐÓN XEM TẬP MỚI MỖI NGÀY',
    });
    filters.push(
      `[vsub]drawtext=fontfile='${escapedFont}':textfile='${escapedCtaFile}':expansion=none:` +
        `fontcolor=${badgeText}:fontsize=36:` +
        `x=(w-text_w)/2:y=h*0.82:` +
        `box=1:boxcolor=${badgeBg}@0.96:boxborderw=20,` +
        `${followCtaFilters.join(',')},` +
        `${fadeFilter}[vout]`
    );
  }

  // Chuẩn hóa nhẹ nhàng giữ trọn độ tự nhiên của giọng Gemini 3.8 (không bóp méo hay tạo vang nhựa)
  const padSec = Math.max(0.14, Math.min(0.45, Number(pauseAfterSec) || 0.18)).toFixed(2);
  const voiceEq =
    channelId === 'phat-giao' || channelId === 'ky-uc-8x'
      ? 'highpass=f=65,lowpass=f=11500,equalizer=f=150:t=q:w=1.2:g=1.6,alimiter=limit=0.94'
      : 'highpass=f=70,lowpass=f=12000,equalizer=f=160:t=q:w=1.2:g=1.2,equalizer=f=3000:t=q:w=1.2:g=1.0,alimiter=limit=0.94';

  if (hasSfx) {
    const sfxVol = REEL_SFX_VOLUMES[sfxName] || 0.45;
    inputs.push('-i', sfxFile);
    filters.push(
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,${voiceEq},adelay=100|100,apad=pad_dur=${padSec}[v_aud]`,
      `[2:a]aresample=44100,aformat=channel_layouts=stereo,volume=${sfxVol}[sfx_aud]`,
      `[v_aud][sfx_aud]amix=inputs=2:duration=first:dropout_transition=1:normalize=0,alimiter=limit=0.94[aout]`
    );
  } else {
    filters.push(
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,${voiceEq},adelay=60|60,apad=pad_dur=${padSec}[aout]`
    );
  }

  const ffmpegArgs = [
    '-y',
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[vout]',
    '-map', '[aout]',
    '-t', durationSec.toFixed(2),
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '22',
    '-pix_fmt', 'yuv420p',
    '-r', String(fps),
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '44100',
    '-ac', '2',
    '-movflags', '+faststart',
    outputClipPath,
  ];

  execFileSync(FFMPEG_PATH, ffmpegArgs, { stdio: 'pipe' });
}

// Hoàn thiện video master: thêm thanh tiến độ mượt dọc toàn video + trộn nhạc nền không bản quyền
function masterFinalReel({ rawConcatPath, finalVideoPath, bgmPath, bgmVolume = 0.14, progressColor = '0xFACC15' }) {
  const totalDur = getMediaDuration(rawConcatPath);
  const fadeOutStart = Math.max(0.5, totalDur - 1.2).toFixed(2);
  const hasBgm = bgmPath && fs.existsSync(bgmPath);

  // Thanh tiến độ chạy mượt từ trái sang phải theo màu nhận diện kênh
  const videoFilter =
    `[0:v]drawbox=x=0:y=0:w=iw:h=16:color=white@0.25:t=fill,` +
    `drawbox=x=0:y=0:w='iw*min(1,t/${totalDur.toFixed(3)})':h=16:color=${progressColor}@0.98:t=fill[vfinal]`;

  if (hasBgm) {
    // Auto-ducking: nhạc nền tự hạ nhẹ khi có giọng nói và nổi mượt ở đoạn chuyển cảnh / khoảng lặng
    const audioFilter =
      `[0:a]volume=1.08,asplit=2[voice][voice_sc];` +
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${(bgmVolume * 1.25).toFixed(3)},` +
      `afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=1.2[bgm_raw];` +
      `[bgm_raw][voice_sc]sidechaincompress=threshold=0.03:ratio=3.5:attack=25:release=380[bgm];` +
      `[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[afinal]`;

    execFileSync(
      FFMPEG_PATH,
      [
        '-y',
        '-i', rawConcatPath,
        '-stream_loop', '-1', '-i', bgmPath,
        '-filter_complex', `${videoFilter};${audioFilter}`,
        '-map', '[vfinal]',
        '-map', '[afinal]',
        '-t', totalDur.toFixed(2),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '21',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '160k',
        '-ar', '44100',
        '-ac', '2',
        '-movflags', '+faststart',
        finalVideoPath,
      ],
      { stdio: 'pipe' }
    );
  } else {
    execFileSync(
      FFMPEG_PATH,
      [
        '-y',
        '-i', rawConcatPath,
        '-filter_complex', videoFilter,
        '-map', '[vfinal]',
        '-map', '0:a',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '21',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'copy',
        '-movflags', '+faststart',
        finalVideoPath,
      ],
      { stdio: 'pipe' }
    );
  }

  return totalDur;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const scriptPath = path.join(dayDir, 'script.json');

  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const badgeBg = contentConfig.badge_bg || '0xFACC15';
  const badgeText = contentConfig.badge_text || '0x0F172A';
  const progressColor = contentConfig.progress_color || '0xFACC15';

  const voice = script.voice || contentConfig.voice || 'vi-VN-HoaiMyNeural';
  const speechRate = script.speech_rate || contentConfig.speech_rate || '+10%';
  const bgmRel = contentConfig.bgm_file || 'assets/bgm-ambient.mp3';
  const bgmPath = path.isAbsolute(bgmRel) ? bgmRel : path.join(ROOT_DIR, bgmRel);
  const bgmVolume = typeof contentConfig.bgm_volume === 'number' ? contentConfig.bgm_volume : 0.14;
  const scenes = Array.isArray(script.scenes) ? script.scenes : [];

  if (scenes.length === 0) {
    throw new Error('Kịch bản không có cảnh nào (mảng scenes đang rỗng).');
  }

  const fontPath = resolveVietnameseFont();
  const extraBoldFontPath = resolveDedicatedVietnameseFont('extrabold');
  const audioDir = path.join(dayDir, 'audio');
  const textDir = path.join(dayDir, 'text');
  const clipsDir = path.join(dayDir, 'clips');
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(textDir, { recursive: true });
  fs.mkdirSync(clipsDir, { recursive: true });

  console.log(`🎬 Bắt đầu dựng Reels [${runKey}] (${scenes.length} cảnh, giọng: ${voice}, tốc độ: ${speechRate})...`);

  const headerText = wrapVietnameseText(script.badge_title || script.title || '', 24);
  let headerFilePath = null;
  if (headerText) {
    headerFilePath = path.join(textDir, 'header.txt');
    fs.writeFileSync(headerFilePath, headerText, 'utf8');
  }

  const clipPaths = [];

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const idx = i + 1;
    const audioPath = path.join(audioDir, `scene-${idx}.mp3`);
    const subFilePath = path.join(textDir, `scene-${idx}.txt`);
    const clipPath = path.join(clipsDir, `scene-${idx}.mp4`);

    const scenePace = scene.pace || (i === 0 ? 'hook' : i === scenes.length - 1 ? 'emphatic' : 'normal');
    const prosody = resolveSceneProsody(speechRate, scenePace, opts.channel);
    const sceneSfx = resolveSceneSfx(opts.channel, i, scenes.length, scene.sfx);
    const isCalmChannel = opts.channel === 'phat-giao' || opts.channel === 'ky-uc-8x';
    const pauseAfterSec = Math.max(
      isCalmChannel ? 0.24 : 0.14,
      Math.min(isCalmChannel ? 0.42 : 0.24, Number(scene.pause_after) || (isCalmChannel ? 0.30 : 0.17))
    );

    const ttsResult = await synthesizeNaturalSpeech({
      text: scene.narration,
      channelId: opts.channel,
      pace: scenePace,
      voice,
      rate: prosody.rate,
      pitch: prosody.pitch,
      outPath: audioPath,
    });
    console.log(
      `  [${idx}/${scenes.length}] Đã thu giọng đọc (${ttsResult.engine} / ${ttsResult.voice}, nhịp: ${scenePace}, SFX: ${sceneSfx || 'none'})`
    );

    const audioDur = getMediaDuration(audioPath);
    const clipDur = audioDur + pauseAfterSec + 0.10;

    let sectionTagFilePath = null;
    let sectionTagColor = '#1D4ED8';
    if (scene.section_tag) {
      const stagClean = sanitizeDisplayText(`${idx}/${scenes.length} | ${scene.section_tag}`).toUpperCase();
      if (stagClean) {
        sectionTagFilePath = path.join(textDir, `stag-${idx}.txt`);
        fs.writeFileSync(sectionTagFilePath, stagClean, 'utf8');
        sectionTagColor = resolveSectionTagColor(scene.section_tag, i);
      }
    }

    let keyFactFilePath = null;
    if (scene.key_fact && i > 0) {
      const kfWrapped = wrapVietnameseText(scene.key_fact, 25);
      if (kfWrapped) {
        keyFactFilePath = path.join(textDir, `kfact-${idx}.txt`);
        fs.writeFileSync(keyFactFilePath, kfWrapped, 'utf8');
      }
    }

    let hookHeadlineFilePath = null;
    if (i === 0) {
      const hookShort = wrapVietnameseText(scene.subtitle || script.topic || '', 19);
      if (hookShort) {
        hookHeadlineFilePath = path.join(textDir, 'hook-headline.txt');
        fs.writeFileSync(hookHeadlineFilePath, hookShort, 'utf8');
      }
    }

    let resolvedVideo = null;
    if (scene.video_path) {
      const candidateVid = path.isAbsolute(scene.video_path)
        ? scene.video_path
        : path.join(dayDir, scene.video_path);
      if (fs.existsSync(candidateVid)) resolvedVideo = candidateVid;
    }

    let resolvedImage = null;
    if (!resolvedVideo && scene.image_path) {
      const candidate = path.isAbsolute(scene.image_path)
        ? scene.image_path
        : path.join(dayDir, scene.image_path);
      if (fs.existsSync(candidate)) resolvedImage = candidate;
    }
    if (!resolvedVideo && !resolvedImage) {
      for (const ext of ['jpg', 'png', 'jpeg', 'webp']) {
        const defaultImg = path.join(dayDir, `scene-${idx}.${ext}`);
        if (fs.existsSync(defaultImg)) {
          resolvedImage = defaultImg;
          break;
        }
      }
    }

    const defaultCtaBanner =
      opts.channel === 'phat-giao'
        ? 'THẢ TIM BÌNH AN | THEO DÕI 08H & 19H'
        : opts.channel === 'luat-doi-song'
          ? 'CHỌN 1 HAY 2? THÍCH & BÌNH LUẬN NGAY'
          : opts.channel === 'vf3'
            ? 'CHỦ XE VF3 THÍCH & LƯU NGAY!'
            : opts.channel === 'ky-uc-8x'
              ? 'NGƯỜI 8X THẢ TIM & TÂM SỰ BÊN DƯỚI!'
              : opts.channel === 'am-thuc'
                ? 'THÍCH LƯU CÔNG THỨC | 11H & 17H30'
                : 'THÍCH & LƯU MẸO HAY | 08H & 19H';

    let ctaFilePath = null;
    if (i === scenes.length - 1) {
      const ctaText = sanitizeDisplayText(script.cta_banner || defaultCtaBanner).toUpperCase();
      if (ctaText) {
        ctaFilePath = path.join(textDir, 'cta.txt');
        fs.writeFileSync(ctaFilePath, ctaText, 'utf8');
      }
    }

    console.log(
      `  [${idx}/${scenes.length}] Render cảnh (${clipDur.toFixed(1)}s, nguồn hình: ${
        resolvedVideo ? `🎬 ${path.basename(resolvedVideo)}` : resolvedImage ? path.basename(resolvedImage) : 'nền dự phòng'
      })...`
    );
    renderSceneClip({
      sceneIndex: i,
      channelId: opts.channel,
      imagePath: resolvedImage,
      videoPath: resolvedVideo,
      audioPath,
      sfxName: sceneSfx,
      pauseAfterSec,
      narration: scene.narration,
      fallbackSubtitle: scene.subtitle || '',
      sectionTagFilePath,
      sectionTagColor,
      keyFactFilePath,
      hookHeadlineFilePath,
      workDir: textDir,
      headerFilePath,
      ctaFilePath,
      speechDurationSec: audioDur,
      durationSec: clipDur,
      outputClipPath: clipPath,
      fontPath,
      extraBoldFontPath,
      badgeBg,
      badgeText,
    });

    clipPaths.push(clipPath);
  }

  // Bước 1 ghép thô các cảnh
  const concatListPath = path.join(clipsDir, 'concat.txt');
  const concatContent = clipPaths
    .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n');
  fs.writeFileSync(concatListPath, concatContent, 'utf8');

  const rawConcatPath = path.join(clipsDir, 'raw-concat.mp4');
  execFileSync(
    FFMPEG_PATH,
    ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', rawConcatPath],
    { stdio: 'pipe' }
  );

  // Bước 2 master cuối: trộn nhạc nền ambient + vẽ thanh tiến độ chạy mượt dọc video
  const finalVideoPath = path.join(dayDir, 'reel.mp4');
  console.log(`🎵 Đang trộn nhạc nền (${fs.existsSync(bgmPath) ? path.basename(bgmPath) : 'không có'}) & thanh tiến độ...`);
  const totalDuration = masterFinalReel({
    rawConcatPath,
    finalVideoPath,
    bgmPath,
    bgmVolume,
    progressColor,
  });

  const stat = fs.statSync(finalVideoPath);
  if (opts.copyTo) {
    fs.mkdirSync(path.dirname(opts.copyTo), { recursive: true });
    fs.copyFileSync(finalVideoPath, opts.copyTo);
    console.log(`   - Đã sao chép staging: ${opts.copyTo}`);
  }
  console.log(`✅ Dựng video thành công!`);
  console.log(`   - File MP4   : ${finalVideoPath}`);
  console.log(`   - Thời lượng : ${totalDuration.toFixed(1)} giây`);
  console.log(`   - Dung lượng : ${(stat.size / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi dựng video:', err.message);
  if (err.stderr) {
    console.error(err.stderr.toString());
  }
  process.exit(1);
});
