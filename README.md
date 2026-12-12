# YouTube登録者数ランキング

ジャンル別のYouTubeチャンネル登録者数ランキング。GitHub Actions が1時間ごとに YouTube Data API から数字を取ってきて `data.json` を更新し、GitHub Pages で公開する。

## ファイルの中身

| ファイル | 役目 |
|---|---|
| `index.html` | 公開ページ本体。`data.json` を読んで表示する |
| `data.json` | 登録者数のデータ（自動で書き換わる。手で触らんでOK） |
| `channels.json` | ランキングに載せるチャンネルの一覧 |
| `scripts/fetch.mjs` | YouTubeから数字を取ってくるプログラム |
| `.github/workflows/update.yml` | 1時間ごとに上のプログラムを動かす設定 |

## チャンネルの追加・削除

`channels.json` の該当ジャンルに1行足す（または消す）だけ。

```json
{ "name": "表示名", "note": "小さく出す補足（なしなら空）", "path": "@ハンドル名" }
```

`path` は `@ハンドル名` か `channel/UCから始まるID` のどちらか。

ジャンルを増やすときは、`genres` に `{ "id": "英字", "name": "表示名", "channels": [ ... ] }` を足す。

## 最初の設定

1. **Secrets にAPIキーを登録**：Settings → Secrets and variables → Actions → New repository secret
   - Name：`YT_API_KEY`
   - Secret：YouTube Data API のキー
2. **Actions の書き込みを許可**：Settings → Actions → General → Workflow permissions →「Read and write permissions」→ Save
3. **Pages を公開**：Settings → Pages → Source「Deploy from a branch」→ Branch「main」「/(root)」→ Save
4. **初回を手動で動かす**：Actions タブ →「登録者数を更新」→「Run workflow」

## 注意

- APIキーは絶対にファイルに直接書かんこと（Secrets にだけ入れる）
- 表示しているデータは YouTube Data API から取得したもの。YouTube API Services の利用規約と開発者ポリシーに従うこと
- 履歴は30日分だけ残して、古いものは自動で消える
