// discover.mjs・fetch.mjs・live.mjs で共通で使う道具
// ・YouTube Data API を呼ぶ
// ・その日に使ったユニットを usage.json に記録して、上限に近づいたら後回しにできる作業を自動で止める（見張り番）
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';

export const KEY = process.env.YT_API_KEY;
if (!KEY) {
  console.error('YT_API_KEY が設定されてへんで（Settings → Secrets and variables → Actions で登録してな）');
  process.exit(1);
}

// ---- ユニットの見張り番 ----
// YouTube の上限（1日10,000ユニット）は、アメリカ太平洋時間の0時（日本時間の夕方）にリセットされる
export const DAILY_LIMIT = 10000;
// 作業の大事さごとに「ここまでなら使ってええ」という線
const TIER_LIMIT = {
  live: 9800,    // 配信中の視聴者数の更新（いちばん大事）
  update: 9300,  // 登録者数の更新・チャンネル情報
  search: 7500   // 検索（余裕があるときだけ）
};
const ptDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
let usage = { date: ptDate(), used: 0 };
try {
  const u = JSON.parse(readFileSync('usage.json', 'utf8'));
  if (u.date === usage.date) usage = u;
} catch { /* 初回 */ }
let units = 0;
const skipped = {};
export const usedUnits = () => units;
export const usedToday = () => usage.used;
process.on('exit', () => {
  try { writeFileSync('usage.json', JSON.stringify(usage, null, 1) + '\n'); } catch { /* 書けへんでも止めへん */ }
  const s = Object.entries(skipped).map(([k, v]) => `${k} ${v}回`).join('、');
  console.log(`今日（太平洋時間 ${usage.date}）の使用量：${usage.used.toLocaleString()} / ${DAILY_LIMIT.toLocaleString()} ユニット` + (s ? `（上限が近いので見送り：${s}）` : ''));
});

// YouTube Data API を呼ぶ。cost は使うユニット数（目安）、tier は作業の大事さ（live / update / search）
// 上限に近くて使えへんときは、エラーにせんと空っぽ [] を返す
export async function api(endpoint, params, cost = 1, tier = 'update') {
  if (usage.used + cost > (TIER_LIMIT[tier] ?? TIER_LIMIT.update)) {
    skipped[endpoint] = (skipped[endpoint] || 0) + 1;
    return [];
  }
  const u = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) u.searchParams.set(k, v);
  units += cost;
  usage.used += cost;
  const res = await fetch(u);
  const j = await res.json();
  if (!res.ok) {
    if (j?.error?.errors?.some(e => e.reason === 'quotaExceeded')) usage.used = Math.max(usage.used, DAILY_LIMIT);
    throw new Error(j?.error?.message || `HTTP ${res.status}`);
  }
  return j.items || [];
}

export async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}
export async function writeJSON(file, data) {
  await writeFile(file, JSON.stringify(data, null, 1) + '\n');
}

// 日本時間の日付（YYYY-MM-DD）
export const jstDate = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

// 50件ずつに分ける
export const chunks = (arr, n = 50) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
