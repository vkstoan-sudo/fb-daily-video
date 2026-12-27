/**
 * Tiện ích dùng chung thả Bình luận đầu tiên (First Comment kèm link Shopee Affiliate / YouTube)
 * cho toàn bộ 11 kênh Facebook (Reels, Video dài 16:9, Ảnh Poster/Breaking Card):
 *  - Tự động chờ Facebook xử lý xong Reels/Video mới đăng và tra cứu đúng `post_id` (`{pageId}_{postId}`)
 *  - Thử tuần tự các đối tượng hợp lệ kèm cơ chế retry khi Reels mới xuất bản chưa lập chỉ mục xong
 *  - Ghi log rõ ràng cả khi thành công lẫn khi thiếu quyền (không bao giờ nuốt lỗi âm thầm)
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchVideoPostId({ graphVersion, videoId, accessToken }) {
  if (!videoId) return '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const url = `https://graph.facebook.com/${graphVersion}/${videoId}?fields=post_id,status&access_token=${encodeURIComponent(
        accessToken
      )}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      if (data?.post_id) {
        const pubDone = data?.status?.publishing_phase?.status === 'complete' || data?.status?.video_status === 'ready';
        if (pubDone || attempt >= 3) return String(data.post_id);
      }
    } catch {}
    await sleep(5000);
  }
  return '';
}

export async function postFbFirstComment({
  graphVersion = 'v22.0',
  pageId = '',
  postId = '',
  videoId = '',
  accessToken,
  message,
  isPhoto = false,
  label = 'Facebook',
}) {
  const cleanMsg = String(message || '').trim();
  if (!cleanMsg || !accessToken) return null;

  // Chờ Facebook lập chỉ mục xong đối tượng vừa đăng (Ảnh chỉ cần 2.5s, Reels/Video cần 6s)
  await sleep(isPhoto ? 2500 : 6000);

  let resolvedPostId = String(postId || '').trim();
  if (!isPhoto && videoId && (!resolvedPostId || resolvedPostId === String(videoId))) {
    const queried = await fetchVideoPostId({ graphVersion, videoId, accessToken });
    if (queried) resolvedPostId = queried;
  }

  const candidateSet = new Set();
  if (resolvedPostId) {
    if (resolvedPostId.includes('_')) {
      candidateSet.add(resolvedPostId);
    } else if (pageId) {
      candidateSet.add(`${pageId}_${resolvedPostId}`);
      candidateSet.add(resolvedPostId);
    } else {
      candidateSet.add(resolvedPostId);
    }
  }
  if (videoId) {
    candidateSet.add(String(videoId));
    if (pageId) candidateSet.add(`${pageId}_${videoId}`);
  }

  const targets = [...candidateSet].filter(Boolean);
  let lastError = 'Không xác định được ID bài viết';

  for (let round = 1; round <= 2; round++) {
    if (round > 1) await sleep(8000);
    for (const targetId of targets) {
      try {
        const res = await fetch(`https://graph.facebook.com/${graphVersion}/${targetId}/comments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            access_token: accessToken,
            message: cleanMsg,
          }),
          signal: AbortSignal.timeout(20000),
        });
        const data = await res.json();
        if (res.ok && data?.id) {
          console.log(`💬 [${label}] Đã thả bình luận đầu tiên (Comment ID: ${data.id} | Target: ${targetId})`);
          return { comment_id: data.id, target_id: targetId };
        }
        lastError = JSON.stringify(data?.error || data);
        // Nếu lỗi thiếu quyền rõ ràng (#200 permissions), dừng ngay tránh spam retry
        if (data?.error?.code === 200 && /permission/i.test(data?.error?.message || '')) {
          console.warn(`⚠️ [${label}] Thiếu quyền bình luận Facebook (cần pages_manage_engagement): ${data.error.message}`);
          return null;
        }
      } catch (err) {
        lastError = err.message;
      }
    }
  }

  console.warn(`⚠️ [${label}] Không thể thả bình luận đầu tiên sau 2 lượt thử: ${lastError}`);
  return null;
}
