/**
 * Dựng video Truyện Ma Dài 16:9 HD (1280x720, ~10-15 phút) từ output/<runKey>/story.json:
 *  - Đọc trọn vẹn từng hồi bằng Edge TTS giọng nam trầm chậm (vi-VN-NamMinhNeural, -12%, -8Hz),
 *    tự chia đoạn nhỏ chống đứt WebSocket + tự chuyển Google TTS tiếng Việt dự phòng nếu Edge lỗi
 *  - Trộn nhạc nền mưa đêm & drone kinh dị không bản quyền (assets/bgm-horror.mp3) lặp vô hạn
 *  - Dựng video ngang 16:9 HD sắc nét đổi ảnh u ám theo từng hồi + hiệu ứng tối viền + thanh tiêu đề
 *  - Tự tạo ảnh bìa Thumbnail 16:9 (1280x720) bắt mắt cho YouTube & Facebook (thumbnail.jpg)
 *
 * Cách dùng:
 *  node scripts/render-story.mjs --channel truyen-ma --date 2026-12-26
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { ROOT_DIR, getTodayVN, loadChannelConfig } from './channel-utils.mjs';

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

function parseArgs(argv) {
  const opts = {
    channel: 'truyen-ma',
    date: getTodayVN(),
    slot: 'night',
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-1000)}`);
  }
  return res.stderr || '';
}

function getAudioDurationSec(audioPath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', audioPath], { encoding: 'utf8' });
  const stderr = res.stderr || '';
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 10;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function findFontPath() {
  const candidates = [
    'C:/Windows/Fonts/segoeuib.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function sanitizeTtsText(text) {
  return String(text || '')
    .replace(/&/g, ' và ')
    .replace(/[<>{}\[\]_*#`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Chia đoạn văn dài thành các câu/mẩu <= 260 ký tự để TTS đọc mượt và không bao giờ timeout
function splitIntoTtsChunks(text, maxChars = 260) {
  const clean = sanitizeTtsText(text);
  const sentences = clean.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= maxChars) {
      cur = (cur + ' ' + s).trim();
    } else {
      if (cur) chunks.push(cur);
      if (s.length <= maxChars) {
        cur = s;
      } else {
        // Cắt theo dấu phẩy hoặc khoảng trắng nếu câu quá dài
        const parts = s.split(/(?<=,)\s+/);
        let sub = '';
        for (const p of parts) {
          if ((sub + ' ' + p).trim().length <= maxChars) {
            sub = (sub + ' ' + p).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = p.slice(0, maxChars);
          }
        }
        cur = sub;
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks.filter((c) => c.length > 0);
}

async function synthesizeGoogleChunk(text, outMp3) {
  const url =
    `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&ttsspeed=0.9&q=` +
    encodeURIComponent(text.slice(0, 190));
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) throw new Error('Google TTS trả về audio rỗng');
  fs.writeFileSync(outMp3, buf);
}

async function synthesizeChunk({ text, voice, rate, pitch, outMp3 }) {
  const cleanText = sanitizeTtsText(text);
  // Ưu tiên Edge TTS (giọng nam trầm truyền cảm)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(cleanText, { rate, pitch });
      await new Promise((resolve, reject) => {
        let settled = false;
        const chunks = [];
        const cleanup = () => {
          try {
            audioStream.destroy();
          } catch {
            // Bỏ qua
          }
          try {
            tts.close();
          } catch {
            // Bỏ qua
          }
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Edge TTS timeout'));
        }, 22000);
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
            return reject(new Error('Edge TTS audio quá ngắn'));
          }
          fs.writeFileSync(outMp3, buf);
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
      return 'edge';
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
    }
  }

  // Dự phòng: Google Translate TTS tiếng Việt (tách nhỏ <= 185 ký tự rồi ghép)
  const subParts = splitIntoTtsChunks(cleanText, 185);
  const bufs = [];
  for (let i = 0; i < subParts.length; i++) {
    const tmp = `${outMp3}.g${i}.mp3`;
    await synthesizeGoogleChunk(subParts[i], tmp);
    bufs.push(fs.readFileSync(tmp));
    fs.unlinkSync(tmp);
  }
  fs.writeFileSync(outMp3, Buffer.concat(bufs));
  return 'google';
}

function wrapText(text, maxCharsPerLine = 38) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= maxCharsPerLine) {
      cur = (cur + ' ' + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3).join('\n');
}

function renderThumbnail({ bgImage, storyName, badgeTitle, fontPath, outJpg }) {
  const titleFile = `${outJpg}.title.txt`;
  const badgeFile = `${outJpg}.badge.txt`;
  fs.writeFileSync(titleFile, wrapText(storyName.toUpperCase(), 22), 'utf8');
  fs.writeFileSync(badgeFile, badgeTitle, 'utf8');

  const inputArgs = bgImage && fs.existsSync(bgImage)
    ? ['-i', bgImage]
    : ['-f', 'lavfi', '-i', 'color=c=#09090B:s=1280x720:d=1'];

  const filters = [
    'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
    'eq=brightness=-0.12:contrast=1.22:saturation=0.72',
    'drawbox=x=0:y=0:w=1280:h=720:color=black@0.42:t=fill',
    'drawbox=x=60:y=60:w=520:h=68:color=#991B1B@0.92:t=fill',
  ];
  if (fontPath) {
    const escFont = escapeFilterPath(fontPath);
    filters.push(
      `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(badgeFile)}':fontcolor=white:fontsize=30:x=84:y=78`,
      `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(titleFile)}':fontcolor=#FEF08A:fontsize=70:line_spacing=16:borderw=4:bordercolor=black:shadowcolor=black@0.9:shadowx=4:shadowy=4:x=64:y=220`
    );
  }

  runFfmpeg([...inputArgs, '-vf', filters.join(','), '-frames:v', '1', '-q:v', '2', '-y', outJpg], 'thumbnail');
  fs.unlinkSync(titleFile);
  fs.unlinkSync(badgeFile);
}

// Khởi chạy dựng video Truyện Ma Dài hoàn chỉnh
async function buildStoryVideo() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `${opts.channel}-${opts.date}-${opts.slot}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const storyPath = path.join(dayDir, 'story.json');

  if (!fs.existsSync(storyPath)) {
    throw new Error(`Không tìm thấy ${storyPath}. Hãy chạy generate-story.mjs trước.`);
  }

  const story = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  const workDir = path.join(dayDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const fontPath = findFontPath();
  const voice = story.voice || contentConfig.voice || 'vi-VN-NamMinhNeural';
  const rate = story.speech_rate || contentConfig.speech_rate || '-12%';
  const pitch = story.speech_pitch || contentConfig.speech_pitch || '-8Hz';
  const bgmFile = path.join(ROOT_DIR, contentConfig.bgm_file || 'assets/bgm-horror.mp3');
  const bgmVol = Number(contentConfig.bgm_volume ?? 0.22);

  const segmentFiles = [];
  let totalSec = 0;

  console.log(`🎙️ [1/3] Đang thu âm giọng kể trầm ma mị (${voice}, ${rate}) cho ${story.chapters.length} hồi...`);
  for (let i = 0; i < story.chapters.length; i++) {
    const ch = story.chapters[i];
    const chIdx = i + 1;
    const chunks = splitIntoTtsChunks(ch.narration, 340);
    const wavParts = [];
    let googleCount = 0;

    for (let c = 0; c < chunks.length; c++) {
      const mp3Path = path.join(workDir, `ch${chIdx}-c${c}.mp3`);
      const wavPath = path.join(workDir, `ch${chIdx}-c${c}.wav`);
      const engine = await synthesizeChunk({ text: chunks[c], voice, rate, pitch, outMp3: mp3Path });
      if (engine === 'google') googleCount++;
      runFfmpeg(['-y', '-i', mp3Path, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', wavPath], `wav-ch${chIdx}-c${c}`);
      wavParts.push(wavPath);
    }

    // Thêm khoảng lặng 1.4s cuối mỗi hồi
    const pauseWav = path.join(workDir, `ch${chIdx}-pause.wav`);
    runFfmpeg(
      ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '1.4', '-c:a', 'pcm_s16le', pauseWav],
      `pause-ch${chIdx}`
    );
    wavParts.push(pauseWav);

    const audioListPath = path.join(workDir, `ch${chIdx}-audio.txt`);
    fs.writeFileSync(
      audioListPath,
      wavParts.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
      'ascii'
    );
    const chAudioPath = path.join(workDir, `ch${chIdx}-audio.wav`);
    runFfmpeg(
      ['-y', '-f', 'concat', '-safe', '0', '-i', audioListPath, '-c', 'copy', chAudioPath],
      `merge-audio-ch${chIdx}`
    );

    const chDur = getAudioDurationSec(chAudioPath);
    totalSec += chDur;
    console.log(
      `  ✅ Hồi ${chIdx}/${story.chapters.length} ("${ch.chapter_title}"): ${chDur.toFixed(1)}s (${chunks.length} đoạn${googleCount ? `, ${googleCount} Google TTS` : ''})`
    );

    // Dựng clip hình 16:9 HD (1280x720, 15fps siêu nhẹ & mượt cho ảnh tĩnh kể chuyện) kèm khung tên truyện + tên hồi
    const imgFull = ch.image_path ? path.join(dayDir, ch.image_path) : '';
    const hasImg = Boolean(imgFull && fs.existsSync(imgFull));
    const badgeFile = path.join(workDir, `ch${chIdx}-badge.txt`);
    const titleFile = path.join(workDir, `ch${chIdx}-title.txt`);
    const chLabelFile = path.join(workDir, `ch${chIdx}-label.txt`);

    fs.writeFileSync(badgeFile, `${story.badge_title}  •  ĐÊM KHUYA KỂ CHUYỆN MA`, 'utf8');
    fs.writeFileSync(titleFile, story.story_name, 'utf8');
    fs.writeFileSync(chLabelFile, ch.chapter_title, 'utf8');

    const vfParts = [
      'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
      'eq=brightness=-0.16:contrast=1.18:saturation=0.68',
      'drawbox=x=0:y=0:w=1280:h=86:color=black@0.68:t=fill',
      'drawbox=x=0:y=612:w=1280:h=108:color=black@0.76:t=fill',
      'drawbox=x=42:y=628:w=6:h=72:color=#DC2626:t=fill',
    ];
    if (fontPath) {
      const escFont = escapeFilterPath(fontPath);
      vfParts.push(
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(badgeFile)}':fontcolor=#F87171:fontsize=22:x=42:y=28`,
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(titleFile)}':fontcolor=#FEF08A:fontsize=30:x=64:y=630`,
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(chLabelFile)}':fontcolor=#E2E8F0:fontsize=22:x=64:y=672`
      );
    }

    const segMp4 = path.join(workDir, `seg-${chIdx}.mp4`);
    const inputArgs = hasImg
      ? ['-loop', '1', '-framerate', '15', '-t', chDur.toFixed(2), '-i', imgFull]
      : ['-f', 'lavfi', '-i', `color=c=#09090B:s=1280x720:r=15:d=${chDur.toFixed(2)}`];

    runFfmpeg(
      [
        '-y',
        ...inputArgs,
        '-i',
        chAudioPath,
        '-vf',
        vfParts.join(','),
        '-c:v',
        'libx264',
        '-tune',
        'stillimage',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '15',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-shortest',
        segMp4,
      ],
      `render-seg-${chIdx}`
    );
    segmentFiles.push(segMp4);
  }

  // Bước 2: Ghép trọn bộ các hồi thành video hoàn chỉnh + trộn nhạc nền kinh dị mưa đêm
  console.log(`🎬 [2/3] Đang ghép ${segmentFiles.length} hồi (tổng ~${(totalSec / 60).toFixed(1)} phút) và trộn nhạc nền kinh dị...`);
  const segListPath = path.join(workDir, 'segments.txt');
  fs.writeFileSync(
    segListPath,
    segmentFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
    'ascii'
  );
  const rawFullMp4 = path.join(workDir, 'story-no-bgm.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', segListPath, '-c', 'copy', rawFullMp4], 'concat-segments');

  const finalMp4 = path.join(dayDir, 'story.mp4');
  if (fs.existsSync(bgmFile)) {
    runFfmpeg(
      [
        '-y',
        '-i',
        rawFullMp4,
        '-stream_loop',
        '-1',
        '-i',
        bgmFile,
        '-filter_complex',
        `[1:a]volume=${bgmVol}[bgm];[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=3[aout]`,
        '-map',
        '0:v',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        finalMp4,
      ],
      'mix-horror-bgm'
    );
  } else {
    fs.copyFileSync(rawFullMp4, finalMp4);
  }

  // Bước 3: Dựng ảnh bìa Thumbnail 16:9 (1280x720)
  const firstImg = story.chapters[0]?.image_path ? path.join(dayDir, story.chapters[0].image_path) : '';
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');
  renderThumbnail({
    bgImage: firstImg,
    storyName: story.story_name,
    badgeTitle: story.badge_title,
    fontPath,
    outJpg: thumbPath,
  });

  // Dọn thư mục tạm work/ cho nhẹ dung lượng runner
  fs.rmSync(workDir, { recursive: true, force: true });

  const finalSizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(
    `✅ [3/3] Dựng xong video Truyện Ma Dài: ${finalMp4} (${finalSizeMb} MB, ${(totalSec / 60).toFixed(1)} phút) + thumbnail.jpg!`
  );
  process.exit(0);
}

buildStoryVideo().catch((err) => {
  console.error('❌ Lỗi khi dựng video Truyện Ma Dài:', err.message);
  process.exit(1);
});
