/**
 * Script tự động dựng video Facebook Reels 9:16 (1080x1920, 30fps, H.264 + AAC)
 * từ file kịch bản output/<YYYY-MM-DD>/script.json:
 *  1. Tạo giọng đọc tiếng Việt bằng Microsoft Edge Neural TTS (miễn phí, tự nhiên)
 *  2. Đo thời lượng chính xác từng cảnh bằng ffprobe-static
 *  3. Dựng từng cảnh 9:16 với ảnh nền (hiệu ứng zoom mượt Ken Burns) + phụ đề tiếng Việt rõ nét
 *  4. Ghép toàn bộ cảnh thành file output/<YYYY-MM-DD>/reel.mp4 chuẩn Facebook Reels
 *
 * Cách dùng:
 *  node scripts/render-video.mjs --date 2026-12-22
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const FFMPEG_PATH =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);
const FFPROBE_PATH =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

// Lấy ngày hiện tại theo múi giờ Việt Nam (Asia/Ho_Chi_Minh)
function getTodayVN() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

function parseArgs(argv) {
  const opts = { date: getTodayVN(), copyTo: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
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

// Escape đường dẫn cho bộ lọc drawtext của FFmpeg trên Windows
function escapeFilterPath(filePath) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

// Tự động xuống dòng cho phụ đề tiếng Việt để không bị tràn chiều ngang 1080px
function wrapVietnameseText(text, maxCharsPerLine = 24) {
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

// Chuyển văn bản tiếng Việt sang MP3 bằng Edge TTS (có retry khi mạng chập chờn)
async function synthesizeTTS(text, outputMp3Path, voice, rate = '+5%', retries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 45000 });
    try {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text, { rate });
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
        // Bỏ qua lỗi khi đóng socket
      }
      lastError = err;
      if (attempt < retries) {
        console.warn(`  [TTS] Thử lại lần ${attempt + 1}/${retries} do lỗi: ${err.message}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }
  throw lastError;
}

// Đo thời lượng file âm thanh (giây) bằng ffprobe
function getAudioDuration(audioPath) {
  const output = execFileSync(
    FFPROBE_PATH,
    [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ],
    { encoding: 'utf8' }
  ).trim();
  const duration = parseFloat(output);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Không đo được thời lượng âm thanh: ${audioPath}`);
  }
  return duration;
}

// Dựng 1 cảnh video MP4 (1080x1920, 30fps) với hình nền + phụ đề tiếng Việt + giọng đọc
function renderSceneClip({
  sceneIndex,
  imagePath,
  audioPath,
  subtitleFilePath,
  headerFilePath,
  durationSec,
  outputClipPath,
  fontPath,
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
    // Ảnh nền thật: scale phủ kín 1080x1920 rồi zoom-in mượt nhẹ (Ken Burns)
    inputs.push('-loop', '1', '-i', imagePath);
    filters.push(
      `[0:v]scale=1200:2134:force_original_aspect_ratio=increase,crop=1200:2134,` +
        `zoompan=z='min(zoom+0.0007,1.10)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=${fps},` +
        `setsar=1[bg]`
    );
  } else {
    // Ảnh nền dự phòng (dark modern gradient) khi không có file ảnh
    const palette = ['0x0f172a', '0x1e1b4b', '0x0c4a6e', '0x172554'];
    const bgColor = palette[sceneIndex % palette.length];
    inputs.push('-f', 'lavfi', '-i', `color=c=${bgColor}:s=1080x1920:r=${fps}:d=${durationSec.toFixed(2)}`);
    filters.push(`[0:v]setsar=1[bg]`);
  }

  // Đầu vào âm thanh giọng đọc
  inputs.push('-i', audioPath);

  // Phủ lớp tối nhẹ toàn khung & dải nền dưới để chữ phụ đề luôn nổi bật, dễ đọc trên Reels
  let currentLabel = 'bg';
  filters.push(
    `[${currentLabel}]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.22:t=fill,` +
      `drawbox=x=0:y=ih*0.60:w=iw:h=ih*0.30:color=black@0.42:t=fill[vdim]`
  );
  currentLabel = 'vdim';

  // Tiêu đề nhỏ ở vùng an toàn phía trên (dành cho cảnh mở đầu hoặc xuyên suốt)
  if (escapedHeaderFile) {
    filters.push(
      `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedHeaderFile}':` +
        `fontcolor=0xFACC15:fontsize=44:line_spacing=12:` +
        `x=(w-text_w)/2:y=170:` +
        `box=1:boxcolor=black@0.65:boxborderw=22:borderw=2:bordercolor=black@0.8[vhead]`
    );
    currentLabel = 'vhead';
  }

  // Phụ đề chính tiếng Việt đặt tại vùng an toàn Facebook Reels (tránh nút UI dưới & bên phải)
  filters.push(
    `[${currentLabel}]drawtext=fontfile='${escapedFont}':textfile='${escapedSubFile}':` +
      `fontcolor=white:fontsize=54:line_spacing=18:` +
      `x=(w-text_w)/2:y=h*0.66:` +
      `box=1:boxcolor=black@0.72:boxborderw=26:borderw=2:bordercolor=black@0.9,` +
      `fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0.3, durationSec - 0.25).toFixed(2)}:d=0.25[vout]`
  );

  // Chuẩn hóa âm thanh stereo 44.1kHz + thêm khoảng nghỉ ngắn cuối cảnh
  filters.push(`[1:a]aresample=44100,aformat=channel_layouts=stereo,apad=pad_dur=0.45[aout]`);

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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dayDir = path.join(ROOT_DIR, 'output', opts.date);
  const scriptPath = path.join(dayDir, 'script.json');
  const contentConfigPath = path.join(ROOT_DIR, 'config', 'content.json');

  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const contentConfig = fs.existsSync(contentConfigPath)
    ? JSON.parse(fs.readFileSync(contentConfigPath, 'utf8'))
    : {};

  const voice = script.voice || contentConfig.voice || 'vi-VN-HoaiMyNeural';
  const speechRate = script.speech_rate || contentConfig.speech_rate || '+5%';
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

  console.log(`🎬 Bắt đầu dựng Reels cho ngày ${opts.date} (${scenes.length} cảnh, giọng: ${voice})...`);

  // Tạo file tiêu đề đầu video (hiển thị gọn trên top safe-zone)
  const headerText = wrapVietnameseText(script.badge_title || script.title || '', 26);
  let headerFilePath = null;
  if (headerText) {
    headerFilePath = path.join(textDir, 'header.txt');
    fs.writeFileSync(headerFilePath, headerText, 'utf8');
  }

  const clipPaths = [];
  let totalDuration = 0;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const idx = i + 1;
    const audioPath = path.join(audioDir, `scene-${idx}.mp3`);
    const subFilePath = path.join(textDir, `scene-${idx}.txt`);
    const clipPath = path.join(clipsDir, `scene-${idx}.mp4`);

    console.log(`  [${idx}/${scenes.length}] Tạo giọng đọc TTS...`);
    await synthesizeTTS(scene.narration, audioPath, voice, speechRate);

    const audioDur = getAudioDuration(audioPath);
    const clipDur = audioDur + 0.4;
    totalDuration += clipDur;

    // Ghi file phụ đề UTF-8 đã xuống dòng gọn gàng
    const wrappedSub = wrapVietnameseText(scene.subtitle || scene.narration, 24);
    fs.writeFileSync(subFilePath, wrappedSub, 'utf8');

    // Tự động tìm ảnh minh họa cho cảnh (ưu tiên scene.image_path, rồi output/<date>/scene-<i>.png)
    let resolvedImage = null;
    if (scene.image_path) {
      const candidate = path.isAbsolute(scene.image_path)
        ? scene.image_path
        : path.join(dayDir, scene.image_path);
      if (fs.existsSync(candidate)) resolvedImage = candidate;
    }
    if (!resolvedImage) {
      for (const ext of ['png', 'jpg', 'jpeg']) {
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
    });

    clipPaths.push(clipPath);
  }

  // Ghép tất cả cảnh thành file reel.mp4 chuẩn Facebook Reels
  const concatListPath = path.join(clipsDir, 'concat.txt');
  const concatContent = clipPaths
    .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n');
  fs.writeFileSync(concatListPath, concatContent, 'utf8');

  const finalVideoPath = path.join(dayDir, 'reel.mp4');
  console.log('🔗 Đang ghép các cảnh thành file reel.mp4 hoàn chỉnh...');
  execFileSync(
    FFMPEG_PATH,
    [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatListPath,
      '-c', 'copy',
      '-movflags', '+faststart',
      finalVideoPath,
    ],
    { stdio: 'pipe' }
  );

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
