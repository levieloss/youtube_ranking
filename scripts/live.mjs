// 配信ランキング：各ジャンルの上位チャンネルが今ライブ配信中かを調べて live.json に書き込むプログラム
// ・チャンネルの新着動画は YouTube の RSS から取る（APIのユニットを使わへん）
// ・配信中かどうかと同時視聴者数は videos.list で聞く（50本で1ユニット）
import { api, usedUnits, readJSON, writeJSON, chunks } from './common.mjs';

const PER_CHANNEL = 2;     // 1チャンネルあたり調べる新着動画の本数
const CONCURRENCY = 16;    // RSS を同時に読む数

const settings = await readJSON('settings.json', null);
if (!settings) { console.error('settings.json が読まれへん'); process.exit(1); }
const data = await readJSON('data.json', {});
const prev = await readJSON('live.json', { items: [] });

// ---- 1. 調べるチャンネル：各ジャンルの登録者数トップ（表示数ぶん） ----
const chans = new Map(); // id -> { name, thumb, link, genres:Set }
for (const g of data.genres || []) {
  const conf = settings.genres.find(x => x.id === g.id);
  if (!conf) continue;
  const top = (g.rows || []).filter(r => r.id && r.subs != null).sort((a, b) => b.subs - a.subs).slice(0, conf.limit || 50);
  for (const r of top) {
    if (!chans.has(r.id)) chans.set(r.id, { name: r.name, thumb: r.thumb || '', link: r.link || 'channel/' + r.id, genres: new Set() });
    chans.get(r.id).genres.add(g.id);
  }
}
const ids = [...chans.keys()];
console.log(`調べるチャンネル：${ids.length}`);

// ---- 2. RSS で各チャンネルの新着動画IDを集める ----
async function rss(id) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const xml = await res.text();
    return [...xml.matchAll(/<yt:videoId>([\w-]{6,20})<\/yt:videoId>/g)].map(m => m[1]).slice(0, PER_CHANNEL);
  } catch { return null; } finally { clearTimeout(t); }
}
const videoOwner = new Map(); // videoId -> channelId
let ok = 0;
for (let i = 0; i < ids.length; i += CONCURRENCY) {
  const part = ids.slice(i, i + CONCURRENCY);
  const res = await Promise.all(part.map(rss));
  res.forEach((vids, j) => { if (vids) { ok++; for (const v of vids) videoOwner.set(v, part[j]); } });
}
console.log(`RSS 読めた：${ok}/${ids.length}`);
// 前回配信中やった動画も、続いとるか確かめる
for (const it of prev.items || []) if (chans.has(it.channelId) && !videoOwner.has(it.videoId)) videoOwner.set(it.videoId, it.channelId);

// RSS がほとんど読めへんかったときは、古い結果を消さずに終わる
if (ids.length && ok < ids.length * 0.3) {
  console.warn('RSS がほとんど読まれへんかったから、今回は live.json を更新せえへんで');
  process.exit(0);
}

// ---- 3. 配信中かどうかと同時視聴者数を聞く ----
const items = [];
for (const part of chunks([...videoOwner.keys()])) {
  let vids = [];
  try {
    vids = await api('videos', { part: 'snippet,liveStreamingDetails', id: part.join(','), maxResults: 50 });
  } catch (e) { console.warn(`動画情報の取得に失敗: ${e.message}`); continue; }
  for (const v of vids) {
    const sn = v.snippet || {}, ls = v.liveStreamingDetails || {};
    if (sn.liveBroadcastContent !== 'live' || ls.actualEndTime || ls.concurrentViewers == null) continue;
    const chId = sn.channelId || videoOwner.get(v.id);
    const ch = chans.get(chId);
    if (!ch) continue;
    items.push({
      videoId: v.id,
      title: sn.title || '',
      channelId: chId,
      channel: ch.name || sn.channelTitle || '',
      channelThumb: ch.thumb,
      channelLink: ch.link,
      thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.high?.url || sn.thumbnails?.default?.url || '',
      viewers: Number(ls.concurrentViewers),
      started: ls.actualStartTime || '',
      genres: [...ch.genres]
    });
  }
}
items.sort((a, b) => b.viewers - a.viewers);

await writeJSON('live.json', { updated: new Date().toISOString(), checked: ids.length, items });
console.log(`配信中：${items.length}件（使ったユニット 約${usedUnits()}）`);
for (const it of items.slice(0, 10)) console.log(`  ${it.viewers.toLocaleString()}人  ${it.channel}｜${it.title}`);
