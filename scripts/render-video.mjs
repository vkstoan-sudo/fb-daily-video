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
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveRunKey,
} from './channel-utils.mjs';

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

// Tìm font hệ thống (hỗ trợ cả Windows và Linux/GitHub Actions) có đầy đủ dấu tiếng Việt
function resolveVietnameseFont() {
  const candidates = [
    // Windows
    'C:/Windows/Fonts/segoeuib.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    'C:/Windows/Fonts/tahomabd.ttf',
    'C:/Windows/Fonts/segoeui.ttf',
    // Linux (Ubuntu / GitHub Actions)
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
  ];
  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) {
      return fontPath;
    }
  }
  throw new Error('Không tìm thấy font hỗ trợ tiếng Việt trên hệ thống (hãy cài fonts-noto-core trên Linux).');
}

function escapeFilterPath(filePath) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

// Tự động xuống dòng phụ đề tiếng Việt gọn gàng để dễ đọc lướt trên màn hình điện thoại
function wrapVietnameseText(text, maxCharsPerLine = 22) {
  const cleaned = (text || '').replace(/\s+/g, ' ').trim();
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

// Dự phòng giọng đọc tiếng Việt ổn định 100% từ Google TTS khi Edge TTS bị nghẽn WebSocket trên Cloud
async function synthesizeGoogleTTS(text, outputMp3Path, rate = '+10%') {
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

    // Chuyển rate (+10% / -4%) sang hệ số atempo của FFmpeg
    const pct = parseFloat(String(rate).replace('%', '')) || 0;
    const tempo = Math.max(0.85, Math.min(1.25, 1 + pct / 100));

    if (partFiles.length === 1) {
      execFileSync(
        FFMPEG_PATH,
        ['-y', '-i', partFiles[0], '-af', `atempo=${tempo.toFixed(2)}`, '-c:a', 'libmp3lame', '-b:a', '96k', outputMp3Path],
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
        ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-af', `atempo=${tempo.toFixed(2)}`, '-c:a', 'libmp3lame', '-b:a', '96k', outputMp3Path],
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

// Chuyển văn bản tiếng Việt sang MP3 bằng Edge TTS (tự chuyển sang Google TTS nếu Edge WebSocket bị rớt)
async function synthesizeTTS(text, outputMp3Path, voice, rate = '+10%', retries = 3) {
  const safeText = sanitizeForTTS(text);
  for (let attempt = 1; attempt <= retries; attempt++) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 12000, synthesisTimeoutMs: 30000 });
    try {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(safeText, { rate });
      await new Promise((resolve, reject) => {
        const writeStream = fs.createWriteStream(outputMp3Path);
        audioStream.on('error', reject);
        writeStream.on('error', reject);
        writeStream.on('finish', resolve);
        audioStream.pipe(writeStream);
      });
      tts.close();

      const stat = fs.statSync(outputMp3Path);
      if (stat.size < 500) {
        throw new Error('File âm thanh TTS trả về quá nhỏ hoặc rỗng.');
      }
      return outputMp3Path;
    } catch (err) {
      try {
        tts.close();
      } catch {
        // Bỏ qua lỗi đóng socket
      }
      if (attempt < retries) {
        console.warn(`  [TTS] Thử lại Edge TTS lần ${attempt + 1}/${retries} do lỗi: ${err.message}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } else {
        console.warn(`  [TTS] Edge TTS gián đoạn, chuyển sang giọng đọc dự phòng Google TTS (vi)...`);
        return await synthesizeGoogleTTS(safeText, outputMp3Path, rate);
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

// Dựng 1 cảnh video MP4 (1080x1920, 30fps) với ảnh nền + nhãn Series + phụ đề tiếng Việt + giọng đọc
function renderSceneClip({
  sceneIndex,
  imagePath,
  audioPath,
  subtitleFilePath,
  headerFilePath,
  durationSec,
  outputClipPath,
  fontPath,
  badgeBg = '0xFACC15',
  badgeText = '0x0F172A',
}) {
  const fps = 30;
  const totalFrames = Math.max(30, Math.ceil(durationSec * fps));
  const escapedFont = escapeFilterPath(fontPath);
  const escapedSubFile = escapeFilterPath(subtitleFilePath);
  const escapedHeaderFile = headerFilePath ? escapeFilterPath(headerFilePath) : null;
  const hasImage = imagePath && fs.existsSync(imagePath);

  const inputs = [];
  const filters = [];

  if (hasImage) {
    // Ảnh nền thật: scale phủ kín 1080x1920 + hiệu ứng Ken Burns zoom-in năng động
    inputs.push('-loop', '1', '-i', imagePath);
    filters.push(
      `[0:v]scale=1200:2134:force_original_aspect_ratio=increase,crop=1200:2134,` +
        `zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=${fps},` +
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

  // Lớp phủ nhẹ để ảnh nền luôn sáng rõ, sắc nét trong khi vẫn nổi bật phụ đề trắng
  let currentLabel = 'bg';
  filters.push(
    `[${currentLabel}]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.08:t=fill,` +
      `drawbox=x=0:y=ih*0.60:w=iw:h=ih*0.24:color=black@0.32:t=fill[vdim]`
  );
  currentLabel = 'vdim';

  // Nhãn Series nổi bật theo màu nhận diện của từng kênh
  if (escapedHeaderFile) {
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedHeaderFile}':` +
        `fontcolor=${badgeText}:fontsize=46:line_spacing=10:` +
        `x=(w-text_w)/2:y=165:` +
        `box=1:boxcolor=${badgeBg}@0.96:boxborderw=22[vhead]`
    );
    currentLabel = 'vhead';
  }

  // Phụ đề chính tiếng Việt to, sắc nét tại vùng an toàn Facebook Reels
  filters.push(
    `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedSubFile}':` +
      `fontcolor=white:fontsize=58:line_spacing=18:` +
      `x=(w-text_w)/2:y=h*0.64:` +
      `box=1:boxcolor=black@0.75:boxborderw=26:borderw=2:bordercolor=black@0.92,` +
      `fade=t=in:st=0:d=0.18,fade=t=out:st=${Math.max(0.25, durationSec - 0.18).toFixed(2)}:d=0.18[vout]`
  );

  // Chuẩn hóa âm thanh giọng đọc stereo 44.1kHz + khoảng nghỉ ngắn dứt khoát giữa các cảnh
  filters.push(`[1:a]aresample=44100,aformat=channel_layouts=stereo,apad=pad_dur=0.25[aout]`);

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
    const audioFilter =
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgmVolume},` +
      `afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=1.2[bgm];` +
      `[0:a]volume=1.05[voice];` +
      `[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[afinal]`;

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

    console.log(`  [${idx}/${scenes.length}] Tạo giọng đọc TTS...`);
    await synthesizeTTS(scene.narration, audioPath, voice, speechRate);

    const audioDur = getMediaDuration(audioPath);
    const clipDur = audioDur + 0.25;

    const wrappedSub = wrapVietnameseText(scene.subtitle || scene.narration, 22);
    fs.writeFileSync(subFilePath, wrappedSub, 'utf8');

    let resolvedImage = null;
    if (scene.image_path) {
      const candidate = path.isAbsolute(scene.image_path)
        ? scene.image_path
        : path.join(dayDir, scene.image_path);
      if (fs.existsSync(candidate)) resolvedImage = candidate;
    }
    if (!resolvedImage) {
      for (const ext of ['jpg', 'png', 'jpeg', 'webp']) {
        const defaultImg = path.join(dayDir, `scene-${idx}.${ext}`);
        if (fs.existsSync(defaultImg)) {
          resolvedImage = defaultImg;
          break;
        }
      }
    }

    console.log(
      `  [${idx}/${scenes.length}] Render cảnh (${clipDur.toFixed(1)}s, ảnh: ${resolvedImage ? path.basename(resolvedImage) : 'nền dự phòng'})...`
    );
    renderSceneClip({
      sceneIndex: i,
      imagePath: resolvedImage,
      audioPath,
      subtitleFilePath: subFilePath,
      headerFilePath,
      durationSec: clipDur,
      outputClipPath: clipPath,
      fontPath,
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
