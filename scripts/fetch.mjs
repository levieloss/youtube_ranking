// 名簿（channels.json）に載っとる全チャンネルの登録者数を取ってきて data.json に書き込むプログラム
import { api, usedUnits, readJSON, writeJSON, jstDate, chunks } from './common.mjs';

const KEEP_DAYS = 30; // 履歴は30日分だけ残す

const settings = await readJSON('settings.json', null);
if (!settings) { console.error('settings.json が読まれへん'); process.exit(1); }
const roster = await readJSON('channels.json', {});
const old = await readJSON('data.json', {});

const oldRows = {};
for (const g of old.genres || []) for (const r of g.rows || []) if (r.id) oldRows[r.id] = r;
const history = old.history || {};

// 全チャンネルの最新情報を集める
const all = settings.genres.flatMap(g => roster[g.id] || []);
const live = {};
const put = it => {
  const s = it.statistics || {};
  live[it.id] = {
    subs: s.hiddenSubscriberCount ? null : Number(s.subscriberCount),
    thumb: it.snippet?.thumbnails?.default?.url || '',
    title: it.snippet?.title || ''
  };
};

const ids = [...new Set(all.map(c => c.id).filter(Boolean))];
for (const part of chunks(ids)) {
  try {
    for (const it of await api('channels', { part: 'snippet,statistics', id: part.join(','), maxResults: 50 })) put(it);
  } catch (e) { console.warn(`取得に失敗: ${e.message}`); }
}
// IDがまだ分かってへんチャンネル（@ハンドルだけのもの）
for (const c of all.filter(c => !c.id && c.handle)) {
  try {
    const it = (await api('channels', { part: 'snippet,statistics', forHandle: c.handle }))[0];
    if (it) { c.id = it.id; put(it); }
  } catch (e) { console.warn(`${c.handle} の取得に失敗: ${e.message}`); }
}

const today = jstDate();
const daysAgo = n => jstDate(Date.now() - n * 86400e3);
const oldest = daysAgo(KEEP_DAYS);
const before = (h, date) => { let hit = null; for (const [d, v] of h) if (d <= date) hit = v; return hit; };

const missing = [];
const genres = settings.genres.map(g => ({
  id: g.id,
  name: g.name,
  limit: g.limit || 50,
  total: (roster[g.id] || []).length,
  rows: (roster[g.id] || []).filter(c => c.id).map(c => {
    const L = live[c.id];
    const prev = oldRows[c.id] || {};
    const ok = !!(L && L.subs != null);
    if (!ok) missing.push(c.name || c.handle || c.id);
    const subs = ok ? L.subs : (prev.subs ?? null);

    const h = (history[c.id] || []).filter(([d]) => d >= oldest && d !== today);
    if (subs != null) h.push([today, subs]);
    history[c.id] = h;

    const y = before(h.filter(([d]) => d < today), daysAgo(1));
    const w = before(h, daysAgo(7));
    return {
      name: c.auto ? (L?.title || c.name) : c.name,
      note: c.note || '',
      id: c.id,
      link: c.handle || 'channel/' + c.id,
      subs,
      thumb: L?.thumb || prev.thumb || '',
      added: c.added || '',
      day: y != null && subs != null ? subs - y : null,
      week: w != null && subs != null ? subs - w : null
    };
  })
}));

// 名簿から消えたチャンネルの履歴は捨てる
const alive = new Set(all.map(c => c.id).filter(Boolean));
for (const id of Object.keys(history)) if (!alive.has(id)) delete history[id];

await writeJSON('data.json', { updated: new Date().toISOString(), missing, genres, history });
console.log(`登録者数を更新したで：${alive.size - missing.length}/${alive.size} チャンネル（使ったユニット 約${usedUnits()}）`);
if (missing.length) console.log('取れへんかった：' + missing.join('、'));
