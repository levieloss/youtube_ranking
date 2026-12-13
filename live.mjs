// 配信ランキング：日本で今ライブ配信中の動画を、同時視聴者数の多い順に取ってきて live.json に書き込むプログラム
// ・YouTube の検索で「配信中・視聴者が多い順」の上位50件を取る（1回100ユニット）
// ・同時視聴者数とカテゴリは videos.list、チャンネルのアイコンは channels.list で聞く（それぞれ1ユニット）
// 登録者ランキングの名簿（channels.json）とは関係なく動く
// 海外の配信は外す（チャンネルの国が日本、または国の設定がなくてタイトルやチャンネルにひらがな・カタカナが入っとるものだけ残す）
import { api, usedUnits, writeJSON } from './common.mjs';

// YouTube のカテゴリ番号 → 日本語名
const CATEGORY = {
  1: '映画・アニメ', 2: '車・乗り物', 10: '音楽', 15: 'ペット・動物', 17: 'スポーツ', 19: '旅行',
  20: 'ゲーム', 22: 'ブログ', 23: 'コメディ', 24: 'エンタメ', 25: 'ニュース', 26: 'ハウツー',
  27: '教育', 28: '科学・技術', 29: '社会貢献'
};

// ---- 1. 配信中の動画を、視聴者が多い順に検索 ----
const found = await api('search', {
  part: 'snippet', type: 'video', eventType: 'live', order: 'viewCount',
  regionCode: 'JP', relevanceLanguage: 'ja', maxResults: 50
}, 100);
const ids = [...new Set(found.map(it => it.id?.videoId).filter(Boolean))];
console.log(`検索で見つかった配信：${ids.length}件`);
if (!ids.length) {
  // 何も返ってこえへんときは、前回の結果を消さずに終わる
  console.warn('配信が1件も見つからへんかったから、今回は live.json を更新せえへんで');
  process.exit(0);
}

// ---- 2. 同時視聴者数・カテゴリ・開始時刻を聞く ----
const vids = await api('videos', { part: 'snippet,liveStreamingDetails', id: ids.join(','), maxResults: 50 });
const items = [];
for (const v of vids) {
  const sn = v.snippet || {}, ls = v.liveStreamingDetails || {};
  if (sn.liveBroadcastContent !== 'live' || ls.actualEndTime || ls.concurrentViewers == null) continue;
  items.push({
    videoId: v.id,
    title: sn.title || '',
    channelId: sn.channelId || '',
    channel: sn.channelTitle || '',
    channelThumb: '',
    channelLink: 'channel/' + (sn.channelId || ''),
    thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.high?.url || sn.thumbnails?.default?.url || '',
    viewers: Number(ls.concurrentViewers),
    started: ls.actualStartTime || '',
    categoryId: String(sn.categoryId || ''),
    category: CATEGORY[sn.categoryId] || 'その他'
  });
}

// ---- 3. チャンネルのアイコンとURLを聞く ----
const chIds = [...new Set(items.map(x => x.channelId).filter(Boolean))];
if (chIds.length) {
  try {
    const chs = await api('channels', { part: 'snippet', id: chIds.join(','), maxResults: 50 });
    const byId = Object.fromEntries(chs.map(c => [c.id, c]));
    for (const x of items) {
      const c = byId[x.channelId];
      if (!c) continue;
      x.channelThumb = c.snippet?.thumbnails?.default?.url || '';
      x.country = c.snippet?.country || '';
      x.desc = (c.snippet?.description || '').slice(0, 300);
      const h = c.snippet?.customUrl || '';
      if (h) x.channelLink = h.startsWith('@') ? h : '@' + h;
    }
  } catch (e) { console.warn(`チャンネル情報の取得に失敗: ${e.message}`); }
}

// ---- 4. 海外の配信を外す ----
const kana = /[\u3040-\u309f\u30a0-\u30ff]/;
const before = items.length;
const jp = items.filter(x => {
  if (x.country === 'JP') return true;
  if (x.country) return false;                 // 日本以外の国を設定しとるチャンネル
  return kana.test(x.title + ' ' + x.channel + ' ' + (x.desc || ''));
});
for (const x of jp) { delete x.country; delete x.desc; }
console.log(`海外の配信を外したで：${before - jp.length}件`);

jp.sort((a, b) => b.viewers - a.viewers);
await writeJSON('live.json', { updated: new Date().toISOString(), items: jp });
console.log(`配信中（日本）：${jp.length}件（使ったユニット 約${usedUnits()}）`);
for (const it of jp.slice(0, 10)) console.log(`  ${it.viewers.toLocaleString()}人  [${it.category}] ${it.channel}｜${it.title}`);
