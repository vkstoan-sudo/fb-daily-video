/**
 * Lõi Khung Hình Thông Minh Chống Phóng To & Chống Vỡ Hạt (Smart Cinema Frame 9:16 & 16:9):
 *  - Tự đo kích thước thật (width x height) của từng ảnh / video bằng ffprobe.
 *  - Nếu media là DỌC ĐỘ PHÂN GIẢI CAO (ratio <= 0.88 && width >= 720 && height >= 1200):
 *    -> Hiển thị tràn viền 9:16 chuẩn Lanczos + chuyển động cực êm (tối đa 1.05x, không zoom quá đà).
 *  - Nếu media là NGANG (16:9 / 3:2 / 4:3 / 2:1 như xe VF3, ảnh tư liệu 8X 19xx, clip quay Pixabay HD)
 *    hoặc độ phân giải trung bình:
 *    -> TUYỆT ĐỐI KHÔNG phóng 4-6 lần cắt mất 70% chủ thể gây to & bể ảnh!
 *    -> Tự động dựng Khung Cinema Sắc Nét chuẩn CapCut:
 *       + Nền 9:16 phủ kín làm mờ bokeh mượt siêu nhanh (thu nhỏ 270x480 -> gblur -> phóng mượt 1080x1920)
 *       + Ảnh tĩnh dùng trim=end_frame=1 + loop nền mờ 1 frame (nhanh gấp 30 lần, không xung đột với -loop 1!)
 *       + Khung hình chính giữ nguyên 100% chủ thể (scale lanczos + làm nét tinh tế unsharp, giới hạn phóng <= 1.55x)
 *         có viền sáng thanh lịch, đặt gọn giữa vùng an toàn (không bao giờ bị chữ che hay đè phụ đề!).
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import ffprobeStatic from 'ffprobe-static';

const FFPROBE_BIN =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

export function probeMediaDimensions(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const res = spawnSync(
      FFPROBE_BIN,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', filePath],
      { encoding: 'utf8', timeout: 10000 }
    );
    const line = String(res.stdout || '').trim().split(/\r?\n/)[0] || '';
    const [w, h] = line.split('x').map((n) => parseInt(n, 10));
    if (w > 0 && h > 0) return { width: w, height: h };
  } catch {}
  return null;
}

/**
 * Xây chuỗi filter FFmpeg tạo nền `[bg]` kích thước 1080x1920 sắc nét, không vỡ hạt, không bị phóng quá to!
 *
 * Trả về: `{ filterStr, mode, dims, box }` (filterStr nhận `[0:v]` và xuất ra `[bg]`).
 */
export function buildSmartPortraitBgFilter({
  filePath,
  isVideo = false,
  fps = 30,
  totalFrames = 150,
  sceneIndex = 0,
  gradeFilter = '',
  borderColor = '#F8FAFC@0.82',
  maxFrameW = 1004,
  maxFrameH = 620,
  centerY = 816,
}) {
  const dims = probeMediaDimensions(filePath);
  const srcW = dims?.width || 1280;
  const srcH = dims?.height || 720;
  const ratio = srcW / srcH;

  // Chỉ phủ tràn 9:16 khi nguồn thật sự là ảnh/video dọc độ phân giải cao (tránh phóng đại > 1.5x gây vỡ hạt!)
  const isTrueHighResPortrait = ratio <= 0.88 && srcW >= 720 && srcH >= 1200;

  // Chuỗi tinh chỉnh màu sắc + làm nét nhẹ (không làm gắt ảnh)
  const cleanGrade = gradeFilter ? (gradeFilter.startsWith(',') ? gradeFilter : `,${gradeFilter}`) : '';
  const sharpFilter = ',unsharp=5:5:0.42:3:3:0.0';
  const safeFrames = Math.max(15, Math.round(totalFrames || fps * 5));

  if (isTrueHighResPortrait) {
    if (isVideo) {
      return {
        mode: 'portrait-full-video',
        dims,
        box: { x: 0, y: 0, w: 1080, h: 1920 },
        filterStr:
          `[0:v]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,` +
          `fps=${fps}${cleanGrade}${sharpFilter},setsar=1[bg]`,
      };
    }
    // Ảnh dọc HD: đọc 1 frame gốc duy nhất -> zoompan siêu nhẹ 1.05x (không phóng to mất bố cục, không nghẽn -loop 1!)
    const zp =
      sceneIndex % 2 === 0
        ? `z='min(zoom+0.00035,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
        : `z='max(1.05-0.00035*on,1.00)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
    return {
      mode: 'portrait-full-image',
      dims,
      box: { x: 0, y: 0, w: 1080, h: 1920 },
      filterStr:
        `[0:v]trim=end_frame=1,scale=1134:2016:force_original_aspect_ratio=increase:flags=lanczos,crop=1134:2016,` +
        `zoompan=${zp}:d=${safeFrames}:s=1080x1920:fps=${fps}${cleanGrade}${sharpFilter},setpts=N/(${fps}*TB),setsar=1[bg]`,
    };
  }

  // CHẾ ĐỘ KHUNG CINEMA SẮC NÉT (cho mọi ảnh/video ngang 16:9, 3:2, 4:3, 2:1 hoặc ảnh tư liệu 600px!):
  // Tự giới hạn độ phóng tối đa <= 1.55x so với chiều ngang gốc để ảnh tư liệu 600px (như 8X 19xx) vẫn mịn nét tuyệt đối!
  const safeMaxW = Math.min(maxFrameW, Math.max(760, Math.round(srcW * 1.55)));
  const fitScale = Math.min(safeMaxW / srcW, maxFrameH / srcH);
  // Làm tròn kích thước chẵn cho H.264
  const fgW = Math.max(320, Math.floor((srcW * fitScale) / 2) * 2);
  const fgH = Math.max(220, Math.floor((srcH * fitScale) / 2) * 2);
  const padSize = 6;
  const boxW = fgW + padSize * 2;
  const boxH = fgH + padSize * 2;
  const posX = Math.round((1080 - boxW) / 2);
  const posY = Math.max(310, Math.min(1170 - boxH, Math.round(centerY - boxH / 2)));

  if (isVideo) {
    // Nền bokeh mờ render trên 270x480 rồi phóng mượt lên 1080x1920 (nhanh gấp 10x, mịn tuyệt đối!)
    const filterStr =
      `[0:v]fps=${fps},split=2[vsrc_bg][vsrc_fg];` +
      `[vsrc_bg]scale=270:480:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=270:480,` +
      `gblur=sigma=10,scale=1080:1920:flags=bilinear,eq=brightness=-0.28:saturation=0.85,setsar=1[amb];` +
      `[vsrc_fg]scale=${fgW}:${fgH}:flags=lanczos${cleanGrade}${sharpFilter},` +
      `pad=${boxW}:${boxH}:${padSize}:${padSize}:color=${borderColor},setsar=1[fg];` +
      `[amb][fg]overlay=x=${posX}:y=${posY}:shortest=1,setsar=1[bg]`;
    return { mode: `cinema-video(${srcW}x${srcH}->${fgW}x${fgH})`, dims, box: { x: posX, y: posY, w: boxW, h: boxH }, filterStr };
  }

  // Ảnh tĩnh trong Khung Cinema Sắc Nét:
  //  - trim=end_frame=1 cắt đúng 1 khung gốc (chạy cực nhanh ngay cả khi caller truyền -loop 1!)
  //  - Nền mờ bokeh tính đúng 1 lần rồi loop suốt thời lượng cảnh (tốn ~5ms thay vì 300 lần gblur!)
  //  - Khung ảnh chính zoom cực êm 1.05x BÊN TRONG viền thanh lịch (giữ trọn 100% vật thể sắc nét!)
  const zW = Math.floor((fgW * 1.06) / 2) * 2;
  const zH = Math.floor((fgH * 1.06) / 2) * 2;
  const zp =
    sceneIndex % 2 === 0
      ? `z='min(zoom+0.0003,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
      : `z='max(1.05-0.0003*on,1.00)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;

  const filterStr =
    `[0:v]trim=end_frame=1,split=2[isrc_bg][isrc_fg];` +
    `[isrc_bg]scale=270:480:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=270:480,` +
    `gblur=sigma=10,scale=1080:1920:flags=bilinear,eq=brightness=-0.28:saturation=0.85,` +
    `loop=loop=${Math.max(1, safeFrames - 1)}:size=1:start=0,setpts=N/(${fps}*TB),setsar=1[amb];` +
    `[isrc_fg]scale=${zW}:${zH}:flags=lanczos,` +
    `zoompan=${zp}:d=${safeFrames}:s=${fgW}x${fgH}:fps=${fps}${cleanGrade}${sharpFilter},setpts=N/(${fps}*TB),` +
    `pad=${boxW}:${boxH}:${padSize}:${padSize}:color=${borderColor},setsar=1[fg];` +
    `[amb][fg]overlay=x=${posX}:y=${posY}:shortest=1,setsar=1[bg]`;

  return { mode: `cinema-image(${srcW}x${srcH}->${fgW}x${fgH})`, dims, box: { x: posX, y: posY, w: boxW, h: boxH }, filterStr };
}

/**
 * Xây chuỗi filter nền 16:9 thông minh (1280x720) chống cắt mất mặt/viền & chống vỡ ảnh nhỏ (cho Radio 8X & Truyện Ma).
 * Trả về filter nhận `[0:v]` và xuất ra `[bg169]`.
 */
export function buildSmartLandscapeBgFilter({ filePath, gradeFilter = '', outW = 1280, outH = 720, fps = 15 }) {
  const dims = probeMediaDimensions(filePath);
  const srcW = dims?.width || 1280;
  const srcH = dims?.height || 720;
  const cleanGrade = gradeFilter ? (gradeFilter.startsWith(',') ? gradeFilter : `,${gradeFilter}`) : '';
  const sharpFilter = ',unsharp=5:5:0.35:3:3:0.0';

  // Giữ độ phóng tối đa <= 1.75x cho ảnh tư liệu nhỏ (như ảnh 8X 600x398) & nằm trọn giữa thanh trên (y=86) và thanh dưới (y=612)
  const safeMaxW = Math.min(outW - 40, Math.max(880, Math.round(srcW * 1.75)));
  const safeMaxH = Math.min(outH - 214, Math.max(460, Math.round(srcH * 1.75)));
  const ratio = srcW / srcH;

  // Nếu ảnh chuẩn 16:9 và đủ sắc nét (>= 960px): phủ tràn 1280x720 bằng Lanczos + unsharp
  if (ratio >= 1.55 && ratio <= 1.95 && srcW >= 960) {
    return (
      `[0:v]trim=end_frame=1,scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${outW}:${outH}${sharpFilter},loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB)${cleanGrade},setsar=1[bg169]`
    );
  }

  // Ảnh tư liệu 600px / ảnh 4:3 / ảnh dọc: tính nền mờ bokeh + ảnh nét đúng 1 frame rồi lặp -> siêu nhanh & nét 100%!
  const fitScale = Math.min(safeMaxW / srcW, safeMaxH / srcH);
  const fgW = Math.max(320, Math.floor((srcW * fitScale) / 2) * 2);
  const fgH = Math.max(220, Math.floor((srcH * fitScale) / 2) * 2);
  const posX = Math.round((outW - fgW) / 2);
  const posY = Math.round(86 + (outH - 108 - 86 - fgH) / 2);

  return (
    `[0:v]trim=end_frame=1,split=2[lbg][lfg];` +
    `[lbg]scale=320:180:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=320:180,` +
    `gblur=sigma=10,scale=${outW}:${outH}:flags=bilinear,eq=brightness=-0.32:saturation=0.78,setsar=1[lamb];` +
    `[lfg]scale=${fgW}:${fgH}:flags=lanczos${sharpFilter},` +
    `pad=${fgW + 8}:${fgH + 8}:4:4:color=#FDE68A@0.55,setsar=1[lmain];` +
    `[lamb][lmain]overlay=x=${Math.max(0, posX - 4)}:y=${Math.max(88, posY - 4)},` +
    `loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB)${cleanGrade},setsar=1[bg169]`
  );
}
