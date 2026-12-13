# YouTube登録者数ランキング

ジャンル別のYouTubeチャンネル登録者数ランキング。GitHub Actions が1時間ごとに動いて、

1. 新しいチャンネルを探して名簿に足す（スカウト）
2. 名簿の全チャンネルの登録者数を YouTube Data API から取ってくる

を自動でやり、GitHub Pages で公開する。

## ファイルの中身

| ファイル | 役目 | 手で触る？ |
|---|---|---|
| `index.html` | 公開ページ本体 | 見た目を変えるときだけ |
| `settings.json` | ジャンル・表示順位・検索キーワード・自動チェックの条件 | ✏️ ここをいじる |
| `exclude.json` | ランキングから外したいチャンネル | ✏️ ここをいじる |
| `channels.json` | 名簿（自動で増える） | 手で足してもOK |
| `data.json` | 登録者数のデータ（自動） | 触らない |
| `state.json` | キーワード検索の進み具合（自動） | 触らない |
| `scripts/discover.mjs` | スカウト係のプログラム | 触らない |
| `scripts/fetch.mjs` | 登録者数を取ってくるプログラム | 触らない |
| `scripts/common.mjs` | 上の2つの共通部品 | 触らない |
| `.github/workflows/update.yml` | 1時間ごとに動かす設定 | 触らない |

## スカウト係のしくみ

- **毎時間**：ジャンルごとの急上昇動画（`trendCategory`）からチャンネルを探す（1回1ユニット）
- **1日1回**：`keywords` を全ジャンル交互に並べた1本のリストから、`searchesPerDay` 個ずつ順番に検索する（1回100ユニット）。最後まで行ったら最初に戻る
- 見つけたチャンネルは、次のチェックを全部通ったら名簿に入る
  - 登録者数を公開している
  - 登録者が `minSubs` 人以上
  - 日本のチャンネル、または名前・説明に日本語が入っている
  - 名前に `excludeWords`（全体＋ジャンルごと）が入っていない
  - YouTubeが付けているジャンルのタグが `topics` に合う、または名前・説明に `matchWords` が入っている
- 名簿がジャンルごとに `maxChannelsPerGenre` を超えたら、自動で入ったチャンネルの中から登録者の少ない順に外す

## よくある操作

**チャンネルを外したい** → `exclude.json` の `channels` に足す

```json
"channels": ["@ハンドル名", "UCxxxxxxxxxxxxxxxxxxxxxx"]
```

**表示する順位を変えたい** → `settings.json` の各ジャンルの `limit`

**検索キーワードを変えたい** → `settings.json` の各ジャンルの `keywords`

**ジャンルを増やしたい** → `settings.json` の `genres` に1つ足す（`id`・`name`・`limit`・`trendCategory`・`topics`・`matchWords`・`excludeWords`・`keywords`）

## 最初の設定（済んでいれば不要）

1. Settings → Secrets and variables → Actions に `YT_API_KEY` を登録
2. Settings → Actions → General → Workflow permissions を「Read and write permissions」に
3. Settings → Pages → Deploy from a branch → main / (root)

## 注意

- APIキーはファイルに直接書かない（Secrets にだけ入れる）
- データは YouTube Data API から取得。YouTube API Services の利用規約と開発者ポリシーに従うこと
- 履歴は30日分だけ残して、古いものは自動で消える
