# 気軽に触ってみる

[English](../../CONTRIBUTING.md) | 日本語

[このリポジトリを Fork](https://github.com/Ranats/poe2-vc-companion/fork) して、自分のコピーを手元に置いてください。Node.js 24 と Git で始められます。デモと自動テストには Discord も OpenAI のキーも不要です。

```powershell
git clone https://github.com/YOUR-ACCOUNT/poe2-vc-companion.git
cd poe2-vc-companion
git switch -c improve-first-run
npm.cmd ci --ignore-scripts
npm.cmd run demo -- --lang=ja
npm.cmd test
```

`YOUR-ACCOUNT` は自分の GitHub ユーザー名に置き換えます。VC に接続する場合は [自分の Bot とキーで設定](SETUP.md) してください。

## どこを触るか

| 気になるところ | 入口 | 小さな変更の例 |
| --- | --- | --- |
| 初回設定 | [doctor.mjs](../../src/doctor.mjs)、[SETUP.md](SETUP.md) | 詰まった箇所の案内を直す |
| 話しかけ方 | [core.mjs](../../src/core.mjs)、[video.mjs](../../src/video.mjs) | 「これ」「さっき」の言い回しを試験に加える |
| 映像が読めないとき | [capture.mjs](../../src/capture.mjs)、[media.test.mjs](../../test/media.test.mjs) | 合成画像で表示切り替えや欠落を再現する |
| 回答や通知 | [backend.mjs](../../src/backend.mjs)、[watch.mjs](../../src/watch.mjs) | 読み上げの長さや重複通知の抑制を調整する |

[設計と制約](DESIGN.md)と[検証状況](STATUS.md)も参考にしてください。動作確認だけ、ドキュメントだけの PR も歓迎します。

## PR を送る

変更したファイルだけを `git add` し、以下を確認します。

```powershell
git diff --cached --check
npm.cmd run check:public
npm.cmd run check
npm.cmd test
git diff --cached --stat
```

`check:public` は Git のインデックスを調べます。検出できる情報は限られるので、差分も自分で確認してください。実際のキー、ID、録音、画面、利用記録、個人の研究資料や `.env` は含めないでください。

```powershell
git commit -m "初回の案内を改善"
git push -u origin improve-first-run
```

GitHub で **Compare & pull request** を開き、送り先に `Ranats/poe2-vc-companion` の `main` を選びます。気になった場面、変えたこと、試せた範囲を書いてください。実機で未確認でも、その旨が分かれば大丈夫です。コードの提供には [MIT ライセンス](../../LICENSE)が適用されます。
