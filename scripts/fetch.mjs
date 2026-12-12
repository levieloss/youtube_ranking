// YouTubeから登録者数を取ってきて data.json に書き込むプログラム
// GitHub Actions から1時間ごとに動く。APIキーは Secrets の YT_API_KEY から読む。
import { readFile, writeFile } from 'node:fs/promises';

const KEY = process.env.YT_API_KEY;
if (!KEY) {
  console.error('YT_API_KEY が設定されてへんで（Settings → Secrets and variables → Actions で登録してな）');
  process.exit(1);
}

const API = 'https://www.googleapis.com/youtube/v3/channels';
const KEEP_DAYS = 30; // 履歴は30日分だけ残す

const cfg = JSON.parse(await readFile('channels.json', 'utf8'));
let old = {};
try { old = JSON.parse(await readFile('data.json', 'utf8')); } catch { /* 初回 */ }

const oldRows = {};
for (const g of old.genres || []) for (const r of g.rows || []) oldRows[r.path] = r;
const history = old.history || {};

async function call(params) {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ part: 'snippet,statistics', key: KEY, ...params })) u.searchParams.set(k, v);
  const res = await fetch(u);
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.items || [];
}

// 全チャンネルの最新情報を集める
const all = cfg.genres.flatMap(g => g.channels);
const live = {};
const put = (path, it) => {
  const s = it.statistics || {};
  live[path] = {
    subs: s.hiddenSubscriberCount ? null : Number(s.subscriberCount),
    thumb: it.snippet?.thumbnails?.default?.url || '',
    title: it.snippet?.title || ''
  };
};

const ids = [...new Set(all.filter(c => c.path.startsWith('channel/')).map(c => c.path.slice(8)))];
for (let i = 0; i < ids.length; i += 50) {
  for (const it of await call({ id: ids.slice(i, i + 50).join(',') })) put('channel/' + it.id, it);
}
const handles = [...new Set(all.filter(c => c.path.startsWith('@')).map(c => c.path))];
for (const h of handles) {
  try {
    const it = (await call({ forHandle: h }))[0];
    if (it) put(h, it);
  } catch (e) {
    console.warn(`${h} の取得に失敗: ${e.message}`);
  }
}

// 日本時間の日付
const jstDate = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const today = jstDate();
const daysAgo = n => jstDate(Date.now() - n * 86400e3);
const oldest = daysAgo(KEEP_DAYS);

// 指定日以前で一番新しい記録
const before = (h, date) => {
  let hit = null;
  for (const [d, v] of h) if (d <= date) hit = v;
  return hit;
};

const missing = [];
const genres = cfg.genres.map(g => ({
  id: g.id,
  name: g.name,
  rows: g.channels.map(c => {
    const L = live[c.path];
    const prev = oldRows[c.path] || {};
    const ok = !!(L && L.subs != null);
    if (!ok) missing.push(c.name);
    const subs = ok ? L.subs : (prev.subs ?? null);

    const h = (history[c.path] || []).filter(([d]) => d >= oldest && d !== today);
    if (subs != null) h.push([today, subs]);
    history[c.path] = h;

    const y = before(h.filter(([d]) => d < today), daysAgo(1));
    const w = before(h, daysAgo(7));
    return {
      name: c.name,
      note: c.note || '',
      path: c.path,
      subs,
      thumb: L?.thumb || prev.thumb || '',
      live: ok,
      day: y != null && subs != null ? subs - y : null,
      week: w != null && subs != null ? subs - w : null
    };
  })
}));

// 一覧から消したチャンネルの履歴は捨てる
const paths = new Set(all.map(c => c.path));
for (const p of Object.keys(history)) if (!paths.has(p)) delete history[p];

const out = { updated: new Date().toISOString(), missing, genres, history };
await writeFile('data.json', JSON.stringify(out, null, 1) + '\n');
console.log(`更新したで：${all.length - missing.length}/${all.length} チャンネル取得`);
if (missing.length) console.log('取れへんかった：' + missing.join('、'));
