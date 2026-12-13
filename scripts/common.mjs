// discover.mjs と fetch.mjs で共通で使う道具
import { readFile, writeFile } from 'node:fs/promises';

export const KEY = process.env.YT_API_KEY;
if (!KEY) {
  console.error('YT_API_KEY が設定されてへんで（Settings → Secrets and variables → Actions で登録してな）');
  process.exit(1);
}

let units = 0;
export const usedUnits = () => units;

// YouTube Data API を呼ぶ。cost は使うユニット数（目安）
export async function api(endpoint, params, cost = 1) {
  const u = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) u.searchParams.set(k, v);
  units += cost;
  const res = await fetch(u);
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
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
