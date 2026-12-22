/**
 * Ghi nhận kết quả đăng video qua trình duyệt vào output/history.json
 * để các lần chạy tiếp theo không bị trùng chủ đề.
 *
 * Cách dùng:
 *  node scripts/record-history.mjs --date 2026-12-22 --status published
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseArgs(argv) {
  const opts = {
    date: getTodayVN(),
    status: 'published',
    target: 'Jond Henry (61572935799889)',
    note: '',
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--status' && argv[i + 1]) opts.status = argv[++i];
    else if (argv[i] === '--target' && argv[i + 1]) opts.target = argv[++i];
    else if (argv[i] === '--note' && argv[i + 1]) opts.note = argv[++i];
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scriptPath = path.join(ROOT_DIR, 'output', opts.date, 'script.json');
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const historyPath = path.join(ROOT_DIR, 'output', 'history.json');
  let history = { posts: [] };
  if (fs.existsSync(historyPath)) {
    try {
      history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
      if (!Array.isArray(history.posts)) history.posts = [];
    } catch {
      history = { posts: [] };
    }
  }

  const entry = {
    date: opts.date,
    topic: script.topic,
    title: script.title,
    mode: 'browser-reels',
    target: opts.target,
    state: opts.status,
    note: opts.note || undefined,
    published_at: new Date().toISOString(),
  };

  const idx = history.posts.findIndex((p) => p.date === opts.date);
  if (idx >= 0) history.posts[idx] = entry;
  else history.posts.push(entry);

  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');
  console.log(`✅ Đã lưu lịch sử bài đăng ngày ${opts.date} (${script.topic}) vào ${historyPath}`);
}

try {
  main();
} catch (err) {
  console.error('❌ Lỗi lưu lịch sử:', err.message);
  process.exit(1);
}
