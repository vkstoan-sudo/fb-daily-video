# Hướng dẫn dự án `fb-daily-video` cho Antigravity (Mobile & Desktop)

## Quy tắc ngôn ngữ bắt buộc
- Luôn phản hồi, lập kế hoạch và viết chú thích bằng **tiếng Việt**; giữ nguyên thuật ngữ kỹ thuật chuẩn tiếng Anh khi cần.

## Tổng quan hệ thống đang chạy trên Cloud 24/7
Dự án tự động tạo video bằng tiếng Việt với **lõi giọng đọc phòng thu tự nhiên Gemini 3.8 Native Audio TTS** (`scripts/tts-engine.mjs`, dự phòng Microsoft Neural `edge-tts` trên Python, diễn xuất riêng theo từng kênh) kết hợp **7 bản nhạc nền nhạc cụ thu âm thật 100% CC0 Public Domain** (`assets/bgm-*.mp3`) + font chuyên dụng `Be Vietnam Pro` (0% lỗi ô vuông), tự động xuất bản lên **Facebook + YouTube (2 Google Cloud Projects, 20.000 đơn vị/ngày) + Telegram** đúng từng phút giờ Việt Nam qua **Cloudflare Worker (`fb-daily-video-vn-scheduler`)** và **GitHub Actions**.

### 4 Kênh đang hoạt động
1. **`meo-ai`** — `config/channels/meo-ai.json`
   - Facebook Page: **Mẹo AI Mỗi Ngày** (ID `1436910692848955`)
   - YouTube Channel: **Mẹo AI Mỗi Ngày** (`@MeoAIMoiNgay247`, `UCfnBfo7BDFgbjYH7gZlUl-Q`)
   - Lịch sử chống trùng: `output/history.json`
2. **`phat-giao`** — `config/channels/phat-giao.json`
   - Facebook Page: **Tĩnh Tâm - Lời Phật Dạy Mỗi Ngày** (ID `1565985543261387`)
   - YouTube Channel: **Tĩnh Tâm - Lời Phật Dạy Mỗi Ngày** (`@TinhTamLoiPhatDay247`, `UCAhs0vxZ04a4FVSPhAmYTdw`)
   - Lịch sử chống trùng: `output/history-phat-giao.json`
3. **`luat-doi-song`** — `config/channels/luat-doi-song.json`
   - Facebook Page: **Luật & Đời Sống - Hỏi Đáp Tranh Luận** (ID `162510560270792`)
   - YouTube Channel: **Luật & Đời Sống - Hỏi Đáp Tranh Luận** (`@LuatVaDoiSong247`, `UCy0wI9nbgQICHZZqH8N8RmA`)
   - Lịch sử chống trùng: `output/history-luat-doi-song.json`
4. **`vf3`** — `config/channels/vf3.json`
   - Facebook Page: **VF3 VietNam** (ID `1231730913356715`, URL `https://www.facebook.com/profile.php?id=61591926483158`)
   - YouTube Channel: **VF3 VietNam** (`@VF3VietNam247`, `UCFIRdgSSog9SEIcHuIVUwoQ`)
   - TikTok: `@toan1239999` (Direct Post Sandbox, Production Audit đang `In review`)
   - Lịch sử chống trùng: `output/history-vf3.json`

### Kênh 5 (Video dài 16:9 — 10–15 phút, 21:00 tối mỗi ngày qua `.github/workflows/daily-truyen-ma.yml`)
5. **`truyen-ma`** — `config/channels/truyen-ma.json`
   - Facebook Page: **Đêm Khuya Kể Chuyện Ma** (ID `1512910858575844`, URL `https://www.facebook.com/profile.php?id=61597772113744`)
   - YouTube Channel: **Đêm Khuya Kể Chuyện Ma** (`@DemKhuyaKeChuyenMa247`, `UCXQdZXrGo_Aa_O_H5vMJdeA`)
   - Lịch sử chống trùng: `output/history-truyen-ma.json`

### Kênh 6 (Hoài niệm 8X — Reels 45s + Bài ảnh 12:00 + Radio Tâm Sự 10 phút lúc 20:00 qua `.github/workflows/daily-ky-uc-8x-radio.yml`)
6. **`ky-uc-8x` / `ky-uc-8x-radio`** — `config/channels/ky-uc-8x.json` & `config/channels/ky-uc-8x-radio.json`
   - Facebook Page: **Ký Ức 8X - Radio Tâm Sự Đêm Khuya** (ID `1556619444208241`, URL `https://www.facebook.com/profile.php?id=61598009764161`)
   - YouTube Channel: **Ký Ức 8X - Radio Tâm Sự Đêm Khuya** (`@KyUc8XRadio247`, `UCEGmJDXhEukbH32syR2hjvw`)
   - Lịch sử chống trùng: `output/history-ky-uc-8x.json` & `output/history-ky-uc-8x-radio.json`

### Kênh 7 (Lịch Bóng Đá & Nhận Định Chuyên Sâu — 17:00 chiều mỗi ngày qua `.github/workflows/daily-bong-da.yml`)
7. **`bong-da`** — `config/channels/bong-da.json`
   - Dữ liệu lịch thi đấu, BXH, phong độ 5 trận, cầu thủ và **logo CLB chính chủ 500×500 PNG** lấy thời gian thực từ **ESPN Public Soccer API** (`scripts/football-data.mjs`).
   - Tự động sản xuất & đăng đồng thời **3 định dạng**: Poster Lịch Thi Đấu `1080×1080` + Reels/Shorts `9:16` (60–75s) Trận Cầu Tâm Điểm + Bản Tin Dài `16:9` (3–5 phút kèm Thumbnail `16:9` đúng 2 logo CLB).
   - Facebook Page: **Nhận Định Bóng Đá 24/7** (ID `1471797009360169`, URL `https://www.facebook.com/profile.php?id=61598236794453`)
   - YouTube Channel: **Nhận Định Bóng Đá 247** (`@NhanDinhBongDa247VN`, `UCcvSSu591e7uAaMbN5bG4lw` — chạy trên **Google Cloud Project #2** `YT_CLIENT_ID_2` / `YT_CLIENT_SECRET_2` để nâng tổng hạn mức YouTube API lên 20.000 đơn vị/ngày)
   - Lịch sử chống trùng: `output/history-bong-da.json`

### Kênh 8 (Ẩm thực & Dạy Nấu Ăn Viral — Khung giờ vàng đi chợ 11:00 trưa & 17:30 chiều + Bài ảnh 12:00 trưa)
8. **`am-thuc`** — `config/channels/am-thuc.json`
   - Công thức nấu ăn ngon, nhanh, tỷ lệ gia vị rõ ràng (kèm bình luận đầu tiên ghi sẵn công thức để người xem Lưu lại), ASMR tiếng xèo chảo (`sizzle.wav`), thái thớt (`chop.wav`), nhạc nền bếp núc (`bgm-cooking.mp3`) và nguồn ảnh món ăn thật 100% (TheMealDB + Wikimedia Food).
   - Facebook Page: **Bếp Ngon Mỗi Ngày 24/7** (ID `1465356010005375`, URL `https://www.facebook.com/profile.php?id=61597985885572`)
   - YouTube Channel: **Bếp Ngon Mỗi Ngày 247** (`@BepNgonMoiNgay247`, `UCa1Dm1lgjWJFFyalwqyA79Q` — dùng chung **Google Cloud Project #2** `YT_CLIENT_ID_2` / `YT_CLIENT_SECRET_2`)
   - Lịch sử chống trùng: `output/history-am-thuc.json` & `output/history-engagement-am-thuc.json`

### Thông báo, Hẹn giờ chuẩn VN & Đăng chéo mở rộng
- **Cloudflare Worker Hẹn Giờ Chuẩn Giờ Việt Nam (`cloudflare-scheduler/`)**: Đã triển khai tại `https://fb-daily-video-vn-scheduler.vkstoan.workers.dev/health` (1 Cron Trigger `*/5 * * * *` miễn phí trên Cloudflare Workers Free), tự động gọi GitHub Actions `workflow_dispatch` chuẩn từng phút giờ VN (`07:00`, `07:45`, `10:45`, `11:50`, `16:40`, `17:15`, `18:45`, `19:40`, `20:40` VN — đã tắt `schedule:` trễ 5-6 tiếng trên các file `.github/workflows/*.yml`).
- **Báo cáo Quản trị Chi tiết 8 Kênh Hằng Ngày (07:00 sáng VN)**: `scripts/daily-report.mjs` + `.github/workflows/daily-report.yml` tự thu thập số liệu thật Facebook Graph API + YouTube Data API v3 + lịch sử tăng trưởng `output/daily-metrics-history.json` + sức khỏe Cloud (tự động tổng kết trọn ngày hôm qua khi chạy buổi sáng) và gửi chi tiết từng kênh qua Telegram mỗi sáng 07:00 VN.
- **Shopee Affiliate Tự Khớp Chủ Đề (`config/shopee-links.json` + `scripts/shopee-utils.mjs`)**: Tự động chấm điểm từ khóa theo chủ đề từng video của cả 8 kênh để chọn sản phẩm Shopee phù hợp nhất, gắn vào **Bình luận đầu tiên Facebook** (an toàn Reach, không spam caption) và **Mô tả YouTube** (tự bỏ qua sạch sẽ nếu kênh chưa điền link thật).
- **TikTok Content Posting API v2**: `scripts/publish-tiktok.mjs` & `scripts/auth-tiktok.mjs` (đăng chéo video 9:16 Direct Post / Inbox Draft + tự xoay vòng Refresh Token mã hóa AES-256-GCM trong `output/tiktok-tokens.enc.json` khi cấu hình `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REFRESH_TOKEN_*`).
- **Threads API**: `scripts/publish-threads.mjs` (đăng bài thảo luận + link video lên Threads khi cấu hình `THREADS_USER_ID` & `THREADS_ACCESS_TOKEN`).
- **Telegram Bot**: `@Aiauto888_bot` (tự gửi video MP4 + link Facebook Reels & YouTube Shorts + cảnh báo lỗi qua `scripts/notify-telegram.mjs`).
- **Zalo OA / Webhook**: `scripts/notify-zalo.mjs` (sẵn sàng kích hoạt khi thêm Secrets `ZALO_OA_ACCESS_TOKEN`/`ZALO_USER_ID` hoặc `ZALO_WEBHOOK_URL`).

## Thao tác quản trị nhanh (dùng tốt từ Antigravity trên điện thoại)
- **Đổi chủ đề, giọng đọc, tốc độ, CTA, hashtag**: Sửa `config/channels/<channel>.json` rồi commit & push lên nhánh `main`.
- **Xem trạng thái các lượt chạy Cloud**: `gh run list -L 10`
- **Chạy thủ công 1 kênh ngay lập tức trên Cloud**:
  ```bash
  gh workflow run daily-fb-reels.yml -f channel=meo-ai -f dry_run=false -f slot=auto
  ```
- **Lưu ý bảo mật**: Tuyệt đối không commit file `.env` hoặc lộ token/API key vào mã nguồn; mọi khóa bí mật được lưu trong GitHub Actions Secrets.
