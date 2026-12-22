/**
 * Tiện ích dùng chung cho hệ thống đa kênh (meo-ai, phat-giao, luat-doi-song).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getDefaultSlotVN() {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  return parseInt(hourStr, 10) < 14 ? 'morning' : 'evening';
}

export function loadChannelConfig(channelId = 'meo-ai') {
  const id = (channelId || 'meo-ai').trim();
  const channelPath = path.join(ROOT_DIR, 'config', 'channels', `${id}.json`);
  if (fs.existsSync(channelPath)) {
    return JSON.parse(fs.readFileSync(channelPath, 'utf8'));
  }
  const fallbackPath = path.join(ROOT_DIR, 'config', 'content.json');
  if (fs.existsSync(fallbackPath)) {
    return {
      channel_id: id,
      fb_page_id_env: 'FB_PAGE_ID',
      fb_token_env: 'FB_PAGE_ACCESS_TOKEN',
      history_file: 'output/history.json',
      ...JSON.parse(fs.readFileSync(fallbackPath, 'utf8')),
    };
  }
  throw new Error(`Không tìm thấy cấu hình kênh "${id}" tại ${channelPath}`);
}

export function resolveRunKey(channelId, date, slot) {
  const ch = (channelId || 'meo-ai').trim();
  const base = slot && slot !== 'none' ? `${date}-${slot}` : date;
  return `${ch}-${base}`;
}

export function resolveHistoryPath(channelConfig) {
  const rel = channelConfig.history_file || 'output/history.json';
  return path.isAbsolute(rel) ? rel : path.join(ROOT_DIR, rel);
}
