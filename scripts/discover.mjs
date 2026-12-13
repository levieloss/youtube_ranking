// スカウト係：新しいチャンネルを探して名簿（channels.json）に足すプログラム
// ・毎回：ジャンルごとの急上昇動画からチャンネルを探す（1回1ユニット）
// ・1日1回：キーワード検索を日替わりで回す（1回100ユニット）
// ・見つけたチャンネルは自動チェックを通ったものだけ名簿に入れる
import { api, usedUnits, readJSON, writeJSON, jstDate, chunks } from './common.mjs';

const settings = await readJSON('settings.json', null);
if (!settings) { console.error('settings.json が読まれへん'); process.exit(1); }
const roster = await readJSON('channels.json', {});
const exclude = await readJSON('exclude.json', { channels: [] });
const state = await readJSON('state.json', { searchCursor: 0, lastSearchDate: '' });
const data = await readJSON('data.json', {});
const today = jstDate();

// ---- 除外リスト ----
const toSet = list => new Set((list || []).map(s => String(s).trim().toLowerCase()
  .replace(/^https?:\/\/(www\.)?youtube\.com\//, '').replace(/^channel\//, '')));
const exSet = toSet(exclude.channels), keepSet = toSet(exclude.keep);
const inSet = (set, c) => (c.id && set.has(c.id.toLowerCase())) || (c.handle && set.has(c.handle.toLowerCase()));
const isExcluded = c => inSet(exSet, c);
const isKept = c => inSet(keepSet, c);

for (const g of settings.genres) roster[g.id] ||= [];

// ---- 1. @ハンドルで登録されとるチャンネルをIDに変換（最初の1回だけ） ----
for (const g of settings.genres) {
  for (const c of roster[g.id]) {
    if (c.id || !c.handle) continue;
    try {
      const it = (await api('channels', { part: 'id', forHandle: c.handle }))[0];
      if (it) c.id = it.id;
    } catch (e) { console.warn(`${c.handle} のID変換に失敗: ${e.message}`); }
  }
}

// ---- 2. 除外リストに載っとるチャンネルを名簿から外す ----
let removed = 0;
for (const g of settings.genres) {
  const before = roster[g.id].length;
  roster[g.id] = roster[g.id].filter(c => !isExcluded(c));
  removed += before - roster[g.id].length;
}

// ---- 3. 新しいチャンネルを探す ----
const found = new Map(); // チャンネルID -> 見つけたジャンルIDの集合（同じ急上昇を複数ジャンルで使うことがある）
const add = (id, gid) => { if (!id) return; if (!found.has(id)) found.set(id, new Set()); found.get(id).add(gid); };

// 3-1 急上昇
for (const g of settings.genres) {
  if (!g.trendCategory) continue;
  try {
    const items = await api('videos', { part: 'snippet', chart: 'mostPopular', regionCode: 'JP', videoCategoryId: g.trendCategory, maxResults: 50 });
    for (const v of items) add(v.snippet?.channelId, g.id);
  } catch (e) { console.warn(`${g.name} の急上昇取得に失敗: ${e.message}`); }
}

// 3-2 キーワード検索（1日1回、日替わりで回す）
let searched = [];
if (state.lastSearchDate !== today) {
  // ジャンルごとのキーワードを交互に並べた1本のリスト
  const lists = settings.genres.map(g => (g.keywords || []).map(q => ({ q, gid: g.id })));
  const flat = [];
  for (let i = 0; lists.some(l => i < l.length); i++) for (const l of lists) if (i < l.length) flat.push(l[i]);
  const n = Math.min(settings.searchesPerDay || 10, flat.length);
  for (let i = 0; i < n; i++) {
    const kw = flat[(state.searchCursor + i) % flat.length];
    try {
      const items = await api('search', { part: 'snippet', q: kw.q, type: 'channel', regionCode: 'JP', relevanceLanguage: 'ja', maxResults: 50 }, 100, 'search');
      for (const it of items) add(it.id?.channelId || it.snippet?.channelId, kw.gid);
      searched.push(kw.q);
    } catch (e) { console.warn(`「${kw.q}」の検索に失敗: ${e.message}`); break; }
  }
  if (flat.length) state.searchCursor = (state.searchCursor + searched.length) % flat.length;
  state.lastSearchDate = today;
}

// 3-3 名簿が少ないジャンルの優先検索（1日1回）
// 表示数（limit）に届いてへんジャンルは、そのジャンルのキーワードを全部、最近の動画から探す
const boosted = [];
if (state.lastBoostDate !== today) {
  let budget = settings.boostSearchesPerDay ?? 15;
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  const short = settings.genres.filter(g => roster[g.id].length < (g.limit || 50) && (g.keywords || []).length)
    .sort((a, b) => roster[a.id].length - roster[b.id].length);
  // 少ないジャンルから順に、1ジャンル1キーワードずつ交代で検索（日ごとに使うキーワードをずらす）
  const day = Math.floor(Date.now() / 86400e3);
  let stop = false;
  for (let round = 0; !stop && budget > 0; round++) {
    let any = false;
    for (const g of short) {
      if (budget <= 0) break;
      const kws = g.keywords;
      if (round >= kws.length) continue;
      any = true;
      const q = kws[(day + round) % kws.length];
      try {
        const items = await api('search', { part: 'snippet', q, type: 'video', regionCode: 'JP', relevanceLanguage: 'ja', publishedAfter: since, maxResults: 50 }, 100, 'search');
        for (const it of items) add(it.snippet?.channelId, g.id);
        boosted.push(`${g.name}「${q}」`);
        budget--;
      } catch (e) { console.warn(`優先検索「${q}」に失敗: ${e.message}`); stop = true; break; }
    }
    if (!any) break;
  }
  state.lastBoostDate = today;
}

// ---- 4. 自動チェックして名簿に入れる ----
const jpRe = /[぀-ヿ一-鿿]/;
const has = (text, w) => text.toLowerCase().includes(String(w).toLowerCase());
function check(g, it) {
  const s = it.statistics || {}, sn = it.snippet || {};
  if (s.hiddenSubscriberCount) return '登録者数非公開';
  if (Number(s.subscriberCount) < (settings.minSubs || 0)) return '登録者が少ない';
  const text = (sn.title || '') + ' ' + (sn.description || '');
  if (!(sn.country === 'JP' || jpRe.test(text))) return '日本のチャンネルやない';
  if ([...(settings.excludeWords || []), ...(g.excludeWords || [])].some(w => has(sn.title || '', w))) return '除外ワード';
  const topics = (it.topicDetails?.topicCategories || []).map(u => decodeURIComponent(u.split('/').pop()));
  const topicOk = (g.topics || []).some(t => topics.includes(t));
  const wordOk = (g.matchWords || []).some(w => has(text, w));
  if (!topicOk && !wordOk) return 'ジャンルが合わへん';
  if ((g.requireWords || []).length && !g.requireWords.some(w => has(text, w))) return 'ジャンルの言葉が入ってへん';
  return null;
}

// ---- 名簿のチャンネルにも1日1回チェックをかけ直す ----
const rechecked = [];
if (state.lastRecheckDate !== today) {
  for (const g of settings.genres) {
    if (!g.recheck) continue;
    const list = roster[g.id].filter(c => c.id && !isKept(c));
    const ng = new Set();
    for (const part of chunks(list.map(c => c.id))) {
      try {
        const items = await api('channels', { part: 'snippet,statistics,topicDetails', id: part.join(','), maxResults: 50 });
        for (const it of items) {
          const why = check(g, it);
          // 登録者が少ないだけ・一時的な非公開は外さへん（ジャンル違いと除外ワードだけ外す）
          if (why && !['登録者が少ない', '登録者数非公開'].includes(why)) { ng.add(it.id); rechecked.push(`${g.name}: ${it.snippet?.title}（${why}）`); }
        }
      } catch (e) { console.warn(`かけ直しチェックに失敗: ${e.message}`); }
    }
    // 安全装置：半分以上が一気に外れそうなときは、設定ミスの可能性が高いから何もせえへん
    if (ng.size > roster[g.id].length / 2) { console.warn(`${g.name}：かけ直しチェックで${ng.size}件も外れそうやから中止したで（settings.json を確認してな）`); rechecked.length = 0; continue; }
    if (ng.size) roster[g.id] = roster[g.id].filter(c => !ng.has(c.id));
  }
  state.lastRecheckDate = today;
}

const known = {};
for (const g of settings.genres) known[g.id] = new Set(roster[g.id].map(c => c.id).filter(Boolean));
const todo = [...found]
  .map(([id, gids]) => [id, [...gids].filter(gid => !known[gid]?.has(id))])
  .filter(([id, gids]) => gids.length && !isExcluded({ id }))
  .slice(0, 500);
const todoMap = new Map(todo);

const added = [];
const reasons = {};
for (const part of chunks(todo)) {
  let items = [];
  try {
    items = await api('channels', { part: 'snippet,statistics,topicDetails', id: part.map(([id]) => id).join(','), maxResults: 50 });
  } catch (e) { console.warn(`チャンネル情報の取得に失敗: ${e.message}`); continue; }
  for (const it of items) {
    const handle = it.snippet?.customUrl || '';
    if (isExcluded({ id: it.id, handle })) continue;
    for (const gid of todoMap.get(it.id) || []) {
      const g = settings.genres.find(x => x.id === gid);
      if (!g) continue;
      const ng = check(g, it);
      if (ng) { reasons[ng] = (reasons[ng] || 0) + 1; continue; }
      roster[gid].push({ name: it.snippet.title, note: '', id: it.id, handle: handle.startsWith('@') ? handle : (handle ? '@' + handle : ''), auto: true, added: today });
      known[gid].add(it.id);
      added.push(`${g.name}: ${it.snippet.title}`);
    }
  }
}

// ---- 5. 名簿が多くなりすぎたら、自動で入った中で登録者の少ない順に外す ----
const subsOf = {};
for (const g of data.genres || []) for (const r of g.rows || []) if (r.id) subsOf[r.id] = r.subs ?? 0;
for (const g of settings.genres) {
  const max = settings.maxChannelsPerGenre || 300;
  const list = roster[g.id];
  if (list.length <= max) continue;
  const autos = list.filter(c => c.auto).sort((a, b) => (subsOf[a.id] ?? Infinity) - (subsOf[b.id] ?? Infinity));
  const drop = new Set(autos.slice(0, list.length - max).map(c => c.id));
  roster[g.id] = list.filter(c => !drop.has(c.id));
}

await writeJSON('channels.json', roster);
await writeJSON('state.json', state);

console.log(`スカウト結果：候補 ${found.size} 件 → 新しく ${added.length} チャンネル追加、除外 ${removed} 件（使ったユニット 約${usedUnits()}）`);
if (searched.length) console.log('今日の検索キーワード：' + searched.join('、'));
if (boosted.length) console.log('名簿が少ないジャンルの優先検索：' + boosted.join('、'));
for (const a of added) console.log('  追加 ' + a);
for (const r of rechecked) console.log('  チェックで外した ' + r);
if (Object.keys(reasons).length) console.log('見送った理由：' + Object.entries(reasons).map(([k, v]) => `${k} ${v}件`).join('、'));
