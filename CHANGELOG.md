# Changelog

## [0.2.0](https://github.com/ayato-fujiwara/slack-shark/compare/v0.1.0...v0.2.0) (2026-12-12)


### Features

* add Slack Shark onboarding tour, magnetic cutout, smart auto-crop, and brush size preview ([081c687](https://github.com/ayato-fujiwara/slack-shark/commit/081c68792ff1923a644c67d389015dcd377c457f))
* nudge preview images with the arrow keys ([98a9aaa](https://github.com/ayato-fujiwara/slack-shark/commit/98a9aaa3a6a7aad72d9bb1f0121ef603f51e4d8c))
* suggest a subject-aware crop when opening photos ([4452d64](https://github.com/ayato-fujiwara/slack-shark/commit/4452d6484e3a1ff91a63528449c0d65cacf40378))


### Bug Fixes

* leave more headroom for small faces in automatic crops ([19ad9ef](https://github.com/ayato-fujiwara/slack-shark/commit/19ad9ef5225d7ac3fada52fa331deb95e8fc6cd5))
* prioritize faces in automatic crop suggestions ([e0c82f3](https://github.com/ayato-fujiwara/slack-shark/commit/e0c82f372d36cf4af2ab76647084b0f7c1518874))

## [0.1.0](https://github.com/ayato-fujiwara/slack-shark/releases/tag/v0.1.0) (2026-12-12)

### Features

* `.ai` / `.psd` / `.png` / `.jpg` / `.heic` / `.gif` / `.svg` / `.webp` / `.pdf` のクライアント完結デコードと初回・非破壊トリミング機能
* ブラウザ内 AI 被写体自動切り抜き（`@imgly/background-removal`）および手動赤マスクブラシエディタ
* 最小外接円（MEC）自動フィット・4×スーパーサンプリング・128 KB 未満自動最適化付き GIF89a / PNG 書き出し
* 16 種類のライブモーションプリセット・6 段階速度比較マトリクス・ミリ秒＆パラメータ差分連動の絵文字自動命名・ZIP 一括保存
* ヘッダーへのバージョンバッジ表示および Release Please による自動リリース管理
