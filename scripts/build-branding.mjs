/**
 * Tạo bộ Ảnh đại diện (Avatar 1024x1024) và Ảnh bìa Facebook Page (Cover 1640x924)
 * sắc nét, chuẩn tiếng Việt cho Page "Mẹo AI Mỗi Ngày" bằng FFmpeg.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveFont() {
  for (const f of ['C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf']) {
    if (fs.existsSync(f)) return f;
  }
  throw new Error('Không tìm thấy font hệ thống.');
}

function escPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function main() {
  const outDir = path.join(ROOT_DIR, 'assets', 'branding');
  fs.mkdirSync(outDir, { recursive: true });
  const font = escPath(resolveFont());

  // Tạo file text UTF-8 để giữ chuẩn dấu tiếng Việt 100%
  const t1 = path.join(outDir, '_t1.txt');
  const t2 = path.join(outDir, '_t2.txt');
  const t3 = path.join(outDir, '_t3.txt');
  const t4 = path.join(outDir, '_t4.txt');
  fs.writeFileSync(t1, 'MẸO AI', 'utf8');
  fs.writeFileSync(t2, 'MỖI NGÀY', 'utf8');
  fs.writeFileSync(t3, 'MẸO AI MỖI NGÀY', 'utf8');
  fs.writeFileSync(t4, 'Mẹo AI thực chiến • Công cụ miễn phí • 08:00 & 19:00 hằng ngày', 'utf8');

  const avatarPath = path.join(outDir, 'avatar-meo-ai.png');
  const coverPath = path.join(outDir, 'cover-meo-ai.png');

  // 1. Avatar 1024x1024 (tương phản cao, nổi bật ngay cả trong khung tròn nhỏ của Reels)
  const avatarFilter = [
    `drawbox=x=0:y=0:w=1024:h=1024:color=0x0B1220:t=fill`,
    `drawbox=x=80:y=80:w=864:h=864:color=0x13203B:t=fill`,
    `drawbox=x=80:y=80:w=864:h=14:color=0x38BDF8:t=fill`,
    `drawbox=x=80:y=930:w=864:h=14:color=0xFACC15:t=fill`,
    `drawbox=x=212:y=520:w=600:h=10:color=0x38BDF8:t=fill`,
    `drawtext=fontfile='${font}':textfile='${escPath(t1)}':fontcolor=white:fontsize=180:x=(w-text_w)/2:y=295`,
    `drawtext=fontfile='${font}':textfile='${escPath(t2)}':fontcolor=0xFACC15:fontsize=118:x=(w-text_w)/2:y=585`,
  ].join(',');

  execFileSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', 'color=c=0x0B1220:s=1024x1024:d=1', '-vf', avatarFilter, '-frames:v', '1', avatarPath],
    { stdio: 'pipe' }
  );

  // 2. Ảnh bìa Facebook Page 1640x924 (tỉ lệ 16:9 chuẩn hiển thị đẹp cả Mobile & Desktop)
  const coverFilter = [
    `drawbox=x=0:y=0:w=1640:h=924:color=0x0B1220:t=fill`,
    `drawbox=x=0:y=0:w=1640:h=18:color=0x38BDF8:t=fill`,
    `drawbox=x=0:y=906:w=1640:h=18:color=0xFACC15:t=fill`,
    `drawbox=x=120:y=190:w=1400:h=544:color=0x111D35@0.95:t=fill`,
    `drawbox=x=470:y=468:w=700:h=8:color=0xFACC15:t=fill`,
    `drawtext=fontfile='${font}':textfile='${escPath(t3)}':fontcolor=white:fontsize=124:x=(w-text_w)/2:y=300`,
    `drawtext=fontfile='${font}':textfile='${escPath(t4)}':fontcolor=0x38BDF8:fontsize=42:x=(w-text_w)/2:y=530`,
  ].join(',');

  execFileSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', 'color=c=0x0B1220:s=1640x924:d=1', '-vf', coverFilter, '-frames:v', '1', coverPath],
    { stdio: 'pipe' }
  );

  for (const f of [t1, t2, t3, t4]) fs.unlinkSync(f);
  console.log('✅ Đã tạo Avatar:', avatarPath);
  console.log('✅ Đã tạo Cover :', coverPath);
}

main();
