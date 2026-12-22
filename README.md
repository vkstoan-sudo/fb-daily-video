# Facebook Daily Video Automation (`fb-daily-video`) — Chạy 24/7 trên Cloud

Hệ thống tự động tạo **1 video Facebook Reels 9:16 tiếng Việt mỗi ngày lúc 08:00 sáng (giờ Việt Nam)** và đăng trực tiếp lên **Facebook Page** qua **Facebook Graph API** — chạy hoàn toàn trên **GitHub Actions (Cloud miễn phí, không cần mở máy tính)**.

---

## Kiến trúc chạy Cloud (08:00 sáng hằng ngày — `cron: '0 1 * * *'`)

1. **AI viết kịch bản + tạo 4 ảnh minh họa 9:16** (`scripts/generate-daily.mjs`):
   - Đọc `config/content.json` và `output/history.json` để đảm bảo mỗi ngày 1 chủ đề mới, không trùng lặp.
   - Hỗ trợ **Gemini API** (`GEMINI_API_KEY` — miễn phí trên [Google AI Studio](https://aistudio.google.com/apikey)) hoặc **OpenAI API** (`OPENAI_API_KEY`).
2. **Dựng video MP4 Reels 1080×1920 tiếng Việt** (`scripts/render-video.mjs`):
   - Giọng đọc tiếng Việt tự nhiên **Microsoft Edge Neural TTS** (`vi-VN-HoaiMyNeural` nữ / `vi-VN-NamMinhNeural` nam, miễn phí).
   - Tự động ghép ảnh hiệu ứng Ken Burns + phụ đề tiếng Việt chuẩn font `Noto Sans` + âm thanh stereo AAC qua `FFmpeg`.
3. **Đăng trực tiếp lên Facebook Page** (`scripts/publish-fb.mjs`):
   - Upload trực tiếp file `.mp4` qua **Facebook Graph API Reels** (`/{page-id}/video_reels`).
   - Lưu lịch sử chủ đề vào `output/history.json` và đẩy ngược lại GitHub để ngày hôm sau không trùng bài.

---

## Hướng dẫn kích hoạt chạy Cloud trong 3 bước (chỉ làm 1 lần)

### Bước 1: Chuẩn bị 3 khóa bí mật (Secrets)
1. **`GEMINI_API_KEY`** *(miễn phí)*: Lấy tại [Google AI Studio](https://aistudio.google.com/apikey) *(hoặc dùng `OPENAI_API_KEY` nếu đã có)*.
2. **`FB_PAGE_ID`**: ID của **Facebook Page (Trang)** bạn muốn tự động đăng *(lưu ý: Meta chỉ hỗ trợ API cho Facebook Page, không hỗ trợ Trang cá nhân)*.
3. **`FB_PAGE_ACCESS_TOKEN`**: **Never-Expiring Page Access Token** có quyền `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
   - Có thể chạy tiện ích đổi token không hết hạn ngay trên máy bạn:
     ```powershell
     npm.cmd run exchange-token -- "<SHORT_LIVED_USER_TOKEN>"
     npm.cmd run check-env
     ```

### Bước 2: Đưa thư mục dự án lên 1 kho lưu trữ (Repository) Private trên GitHub
- Tạo 1 repo **Private** mới trên [GitHub](https://github.com/new) (ví dụ: `fb-daily-video`).
- Đẩy toàn bộ mã nguồn dự án (trừ `node_modules/` và `.env`) lên nhánh `main`.

### Bước 3: Thêm GitHub Secrets & chạy thử
1. Trên repo GitHub của bạn, vào **Settings → Secrets and variables → Actions → New repository secret**, thêm 3 secret:
   - `GEMINI_API_KEY` *(hoặc `OPENAI_API_KEY`)*
   - `FB_PAGE_ID`
   - `FB_PAGE_ACCESS_TOKEN`
   *(Tùy chọn: thêm `FB_REELS_STATE` = `DRAFT` nếu muốn đăng nháp kiểm tra trước khi đăng công khai.)*
2. Vào tab **Actions → Tự động tạo & đăng Facebook Reels hằng ngày (08:00 VN) → Run workflow** để chạy thử ngay (có nút tick `dry_run` để dựng thử video mà chưa đăng thật).
3. Từ đó trở đi, **08:00 sáng mỗi ngày** GitHub sẽ tự động chạy hoàn toàn trên Cloud kể cả khi bạn tắt máy tính!

---

## Tùy chỉnh chủ đề, giọng đọc & CTA

Chỉnh sửa file `config/content.json` (có thể sửa trực tiếp trên giao diện web GitHub):
- `niche`: chủ đề / ngách video hằng ngày
- `voice`: `vi-VN-HoaiMyNeural` (nữ) hoặc `vi-VN-NamMinhNeural` (nam)
- `cta`: lời kêu gọi hành động cuối mỗi bài
- `default_hashtags`: danh sách hashtag mặc định
