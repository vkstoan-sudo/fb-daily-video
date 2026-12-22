/**
 * Tiện ích tự động tìm TELEGRAM_CHAT_ID từ Bot Token sau khi bạn nhắn /start cho Bot,
 * lưu vào .env và gửi 1 tin nhắn thử nghiệm xác nhận kết nối thành công.
 *
 * Cách dùng:
 *  node scripts/setup-telegram.mjs --token "<BOT_TOKEN>"
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR } from './channel-utils.mjs';

const ENV_PATH = path.join(ROOT_DIR, '.env');
dotenv.config({ path: ENV_PATH });

function upsertEnvValue(content, key, value) {
  const regex = new RegExp(`^${key}=.*$`, 'm');
  if (regex.test(content)) return content.replace(regex, `${key}=${value}`);
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  let token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  let explicitChatId = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--token' && args[i + 1]) token = args[++i].trim();
    else if (args[i] === '--chat-id' && args[i + 1]) explicitChatId = args[++i].trim();
  }

  if (!token) {
    throw new Error('Thiếu TELEGRAM_BOT_TOKEN. Truyền --token "<BOT_TOKEN>" hoặc điền vào .env.');
  }

  // Kiểm tra Bot Token hợp lệ
  const meData = await (await fetch(`https://api.telegram.org/bot${token}/getMe`)).json();
  if (!meData.ok) {
    throw new Error(`TELEGRAM_BOT_TOKEN không hợp lệ: ${JSON.stringify(meData)}`);
  }
  console.log(`🤖 Bot hợp lệ: @${meData.result.username} (${meData.result.first_name})`);

  let chatId = explicitChatId;
  if (!chatId) {
    const updData = await (await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=20`)).json();
    if (!updData.ok) {
      throw new Error(`getUpdates lỗi: ${JSON.stringify(updData)}`);
    }
    const updates = updData.result || [];
    const chats = new Map();
    for (const u of updates) {
      const msg = u.message || u.edited_message || u.channel_post || u.edited_channel_post || u.my_chat_member || u.callback_query?.message;
      if (msg?.chat?.id) {
        chats.set(String(msg.chat.id), {
          id: String(msg.chat.id),
          type: msg.chat.type,
          name: msg.chat.title || [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(' ') || msg.chat.username,
        });
      }
    }
    if (chats.size === 0) {
      console.log(`⚠️ getUpdates trả về ${updates.length} bản ghi cho @${meData.result.username}.`);
      if (updates.length > 0) console.log('Keys:', updates.map((u) => Object.keys(u)));
      console.log(`👉 Hãy mở Telegram, nhắn "/start" hoặc "hello" cho @${meData.result.username} rồi chạy lại lệnh này!`);
      process.exit(1);
    }
    const list = [...chats.values()];
    console.log('Danh sách Chat/Channel tìm thấy:');
    list.forEach((c) => console.log(`  - [${c.type}] ${c.name} -> ID: ${c.id}`));
    const privateChat = list.find((c) => c.type === 'private') || list[0];
    chatId = privateChat.id;
  }

  let envContent = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  envContent = upsertEnvValue(envContent, 'TELEGRAM_BOT_TOKEN', token);
  envContent = upsertEnvValue(envContent, 'TELEGRAM_CHAT_ID', chatId);
  fs.writeFileSync(ENV_PATH, envContent, 'utf8');

  // Gửi tin nhắn test xác nhận
  const testRes = await (
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: 'HTML',
        text: '✅ <b>Kết nối Telegram Cloud thành công!</b>\nTừ giờ mỗi 08:00 sáng &amp; 19:00 tối, hệ thống sẽ tự gửi video MP4 + link Facebook Reels &amp; YouTube Shorts cho cả 3 kênh tại đây.',
      }),
    })
  ).json();

  if (!testRes.ok) {
    throw new Error(`Không gửi được tin nhắn test: ${JSON.stringify(testRes)}`);
  }
  console.log(`✅ Đã lưu TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (${chatId}) vào .env và gửi tin nhắn test thành công!`);
}

main().catch((err) => {
  console.error('❌ Lỗi setup Telegram:', err.message);
  process.exit(1);
});
