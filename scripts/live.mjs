// 配信ランキング：日本で今ライブ配信中の動画を、ジャンル別に同時視聴者数の多い順で live.json に書き込むプログラム
// 1時間ごとに動いて、
//  ① 検索：ジャンル（ゲーム→雑談→スポーツ…）を1つずつ交代で、配信中・視聴者が多い順に50件探す（100ユニット・余裕があるときだけ）
//  ② 配信者の名簿（streamers.json）：一度見つかった配信者は、RSS で毎時間タダでチェックする
//  ③ 前回配信中やった動画は、続いとるか確かめる
//  → 見つかった動画の視聴者数をまとめて聞いて（50本で1ユニット）、配信中のものだけ並べる
// 海外の配信は外す。30日配信してへん配信者は名簿から外す。
import { api, usedUnits, readJSON, writeJSON, chunks, jstDate } from './common.mjs';

const settings = await readJSON('settings.json', null);
const conf = settings?.live;
if (!conf?.genres?.length) { console.error('settings.json に live の設定がないで'); process.exit(1); }
const GENRES = conf.genres;
const genreName = Object.fromEntries(GENRES.map(g => [g.id, g.name]));
const CATEGORY = {
  1: '映画・アニメ', 2: '車・乗り物', 10: '音楽', 15: 'ペット・動物', 17: 'スポーツ', 19: '旅行', 20: 'ゲーム',
  22: 'ブログ', 23: 'コメディ', 24: 'エンタメ', 25: 'ニュース', 26: 'ハウツー', 27: '教育', 28: '科学・技術', 29: '社会貢献'
};

const prev = await readJSON('live.json', { items: [] });
const roster = await readJSON('streamers.json', { channels: {} });
roster.channels ||= {};
const today = jstDate();

// 動画ID -> ジャンル（先に見つかったほうを優先）
const cand = new Map();
const addCand = (vid, genre) => { if (vid && !cand.has(vid)) cand.set(vid, genre); };

// ---- ③ 前回配信中やった動画 ----
for (const it of prev.items || []) addCand(it.videoId, it.genre);

// ---- ① 検索（ジャンルを1時間ごとに交代） ----
const hour = Math.floor(Date.now() / 3600e3);
const searchedGenres = [];
for (let k = 0; k < (conf.perHourSearch || 1); k++) {
  const g = GENRES[(hour * (conf.perHourSearch || 1) + k) % GENRES.length];
  const params = { part: 'snippet', type: 'video', eventType: 'live', order: 'viewCount', regionCode: 'JP', relevanceLanguage: 'ja', maxResults: 50 };
  if (g.categoryId) params.videoCategoryId = g.categoryId;
  if (g.q) params.q = g.q;
  try {
    const found = await api('search', params, 100, 'search');
    for (const it of found) addCand(it.id?.videoId, g.id);
    searchedGenres.push(`${g.name}（${found.length}件）`);
  } catch (e) { console.warn(`「${g.name}」の検索に失敗: ${e.message}`); }
}
console.log('今回の検索：' + (searchedGenres.join('、') || 'なし'));

// ---- ② 配信者の名簿を RSS でチェック（タダ） ----
async function rss(id) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const xml = await res.text();
    return [...xml.matchAll(/<yt:videoId>([\w-]{6,20})<\/yt:videoId>/g)].map(m => m[1]).slice(0, conf.rssPerChannel || 2);
  } catch { return null; } finally { clearTimeout(t); }
}
const rosterIds = Object.keys(roster.channels);
let rssOk = 0;
for (let i = 0; i < rosterIds.length; i += 16) {
  const part = rosterIds.slice(i, i + 16);
  const res = await Promise.all(part.map(rss));
  res.forEach((vids, j) => { if (vids) { rssOk++; for (const v of vids) addCand(v, roster.channels[part[j]].genre); } });
}
console.log(`配信者の名簿：${rosterIds.length}人（RSS 読めた ${rssOk}人）`);

// ---- 視聴者数・配信中かどうかを聞く ----
const lives = [];
for (const part of chunks([...cand.keys()])) {
  let vids = [];
  try { vids = await api('videos', { part: 'snippet,liveStreamingDetails', id: part.join(','), maxResults: 50 }, 1, 'live'); }
  catch (e) { console.warn(`動画情報の取得に失敗: ${e.message}`); continue; }
  for (const v of vids) {
    const sn = v.snippet || {}, ls = v.liveStreamingDetails || {};
    if (sn.liveBroadcastContent !== 'live' || ls.actualEndTime || ls.concurrentViewers == null) continue;
    lives.push({
      videoId: v.id,
      title: sn.title || '',
      channelId: sn.channelId || '',
      channel: sn.channelTitle || '',
      thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.high?.url || sn.thumbnails?.default?.url || '',
      viewers: Number(ls.concurrentViewers),
      started: ls.actualStartTime || '',
      category: CATEGORY[sn.categoryId] || 'その他',
      genre: cand.get(v.id)
    });
  }
}

// ---- 名簿にまだおらん配信者は、チャンネル情報を聞いて日本の配信か確かめる ----
const kana = /[぀-ゟ゠-ヿ]/;
const unknown = [...new Set(lives.map(x => x.channelId).filter(id => id && !roster.channels[id]))];
const judged = {}; // id -> { jp, thumb, link }
for (const part of chunks(unknown)) {
  let chs = [];
  try { chs = await api('channels', { part: 'snippet', id: part.join(','), maxResults: 50 }, 1, 'live'); }
  catch (e) { console.warn(`チャンネル情報の取得に失敗: ${e.message}`); continue; }
  for (const c of chs) {
    const sn = c.snippet || {};
    const h = sn.customUrl || '';
    judged[c.id] = { country: sn.country || '', desc: (sn.description || '').slice(0, 300), thumb: sn.thumbnails?.default?.url || '', link: h ? (h.startsWith('@') ? h : '@' + h) : 'channel/' + c.id };
  }
}
let dropped = 0, added = 0;
const items = [];
for (const x of lives) {
  let r = roster.channels[x.channelId];
  if (!r) {
    const j = judged[x.channelId];
    if (!j) continue; // 情報が取れへんかった（上限が近いときなど）
    const jp = j.country === 'JP' || (!j.country && kana.test(x.title + ' ' + x.channel + ' ' + j.desc));
    if (!jp) { dropped++; continue; }
    r = roster.channels[x.channelId] = { name: x.channel, genre: x.genre, thumb: j.thumb, link: j.link, since: today };
    added++;
  }
  r.lastLive = today;
  r.name = x.channel || r.name;
  items.push({ ...x, genre: x.genre || r.genre, genreName: genreName[x.genre || r.genre] || '', channelThumb: r.thumb || '', channelLink: r.link || 'channel/' + x.channelId });
}

// ---- 名簿の手入れ：30日配信してへん人を外す・多すぎたら古い順に外す ----
const forget = jstDate(Date.now() - (conf.forgetAfterDays || 30) * 86400e3);
for (const [id, r] of Object.entries(roster.channels)) if ((r.lastLive || r.since || today) < forget) delete roster.channels[id];
const ids = Object.keys(roster.channels);
if (ids.length > (conf.maxStreamers || 1500)) {
  ids.sort((a, b) => (roster.channels[a].lastLive || '').localeCompare(roster.channels[b].lastLive || ''));
  for (const id of ids.slice(0, ids.length - conf.maxStreamers)) delete roster.channels[id];
}

items.sort((a, b) => b.viewers - a.viewers);
await writeJSON('streamers.json', roster);
// 1件も取れへんかったときは、上限や通信の問題かもしれへんので前回の結果を残す
if (!items.length && (prev.items || []).length && !cand.size) {
  console.warn('配信が1件も確認できへんかったから、今回は live.json を更新せえへんで');
} else {
  await writeJSON('live.json', { updated: new Date().toISOString(), genres: GENRES.map(g => ({ id: g.id, name: g.name })), items });
}
console.log(`配信中（日本）：${items.length}件・海外で外した ${dropped}件・名簿に追加 ${added}人（今回使ったユニット 約${usedUnits()}）`);
for (const it of items.slice(0, 10)) console.log(`  ${it.viewers.toLocaleString()}人  [${it.genreName}] ${it.channel}｜${it.title}`);
