# Lutia（ルティア）｜PoE2 VC Companion

[English](README.md) | 日本語

Path of Exile 2 を遊びながら、Discord のボイスチャンネル（VC）で攻略を相談できる日本語の AI Bot です。Windows 上で自分の Bot と API キーを使って動かします。

> **A** 「ルティア、この指輪どう？」
>
> **Lutia** 「火耐性は補えそう。今の指輪を外した後の冷気耐性も見てみよう」
>
> **B** 「じゃあ、こっちは？」
>
> **Lutia** 「ブーツの移動速度は上がるね。ライフがどれくらい減るか比べてみて」

2 人が順番に話しかける例です。Discord が知らせる話者の ID で、参照する配信・ビルドメモ・履歴を切り替えます。音声の返答は VC 全員に聞こえます。

**0.5.0-beta.1**　[導入手順](docs/ja/SETUP.md) ・ [画面共有とリプレイ](docs/ja/SCREENS.md) ・ [送信内容と費用](docs/ja/PRIVACY.md) ・ [検証状況](docs/ja/STATUS.md) ・ [開発に参加する](docs/ja/CONTRIBUTING.md)

## まずはキーなしで試す

[Node.js](https://nodejs.org/) 24 と Git があれば、PowerShell で次の手順を実行できます。[ZIP](https://github.com/Ranats/poe2-vc-companion/archive/refs/heads/main.zip) を展開した場合は、そのフォルダーで `npm.cmd ci` から始めてください。

```powershell
git clone https://github.com/Ranats/poe2-vc-companion.git
cd poe2-vc-companion
npm.cmd ci --ignore-scripts
npm.cmd run demo -- --lang=ja
```

デモでは架空の 2 人が同じ質問をします。発話者ごとの画面選択、リプレイの切り出し、重複通知の抑制、許可の取り消しを本体のコードで試せます。画像と回答はサンプルです。依存関係のインストール後、デモはオフラインで動きます。

デモ、初期設定、診断の表示は既定で英語です。上の例のように `-- --lang=ja` を付けると日本語で表示します。実際の VC での会話は日本語のままです。

## VC で使う

1. `npm.cmd run setup` で作った `.env` に自分の Discord Bot トークンと 3 つの ID を設定します。まず [接続テスト](docs/ja/SETUP.md) でチャイムが聞こえることを確認してください。
2. AI を使う場合は、同じ `.env` に**自分の OpenAI API キー**を入れて再起動します。ホストが `/poe join wake:true` で Bot を呼び、全員が音声利用に同意します。
3. [Discord 配信を OBS に取り込んで登録](docs/ja/SCREENS.md)し、配信者本人が `/poe status` で画面を許可します。呼びかけが有効なら「ルティア、この装備どう？」と声をかけてください。音声だけでも使えます。

作者のサーバーや共通キーはありません。**1 台の Bot で発生する全員分の API 料金は、その Bot のホストが負担します。** 各自の会計にしたい場合は、それぞれが自分の Bot を起動してください。Discord にキーを送る操作はありません。

## 話しかけると何が起きるか

| 使い方 | Lutia の動作 |
| --- | --- |
| 「この装備、今のビルドに合う？」 | 許可された本人の配信を質問時に自動で参照。`/poe build` のメモも使って得失を比べます。 |
| 「今のパッチでも使える？」 | 自動調査を有効にすると、公開ゲーム用語で公式情報などを検索。確認できた出典は `/poe last` で本人だけが読めます。 |
| 「今の、何で死んだ？」 | `/poe replay enabled:true` で本人の配信を直近 12 秒だけメモリに保持。質問時に必要な区間を分析します。 |
| クエストの更新などを知らせてほしい | `/poe watch enabled:true` で見守りを開始。既定では 90 秒間隔で確認し、変化した画像を分析します。 |
| 続けて相談する | 標準の Realtime では返答後、最長 45 秒は名前を呼ばずに続けられます。`/poe done` で終了、`/poe off` で同意を撤回できます。 |

**画面機能は実験段階で、初期設定では無効です。** 配信の自動参照・連続リプレイ・見守りは、人が公式 Discord アプリで視聴している配信をローカルの OBS で切り抜く構成です。Bot が Go Live の映像を直接受信する機能はありません。画面参照、リプレイ、見守りはそれぞれ許可が必要です。

[GGG の開発者向け規定](https://www.pathofexile.com/developer/docs#policy) は画面の読み取りを手動キー操作 1 回につき 1 回に制限しています。ホストのゲーム窓を直接読むモードはこの操作に限定しています。配信経由の分析について例外や承認は確認できていません。[利用前の注意](docs/ja/SCREENS.md)を読み、適用条件を確認できない場合は音声と手入力で利用してください。

## 開発とライセンス

初めての PR には [改善候補とテスト方法](docs/ja/CONTRIBUTING.md) を用意しています。音声・画面・検索の処理の境界は [設計メモ](docs/ja/DESIGN.md) にまとめています。バグ報告に実際の会話、画面、`.env` を添付しないでください。

[MIT License](LICENSE) © 2026 Ranats. 本プロジェクトは非公式のファンツールです。Grinding Gear Games、Discord、OpenAI との提携や各社による承認はありません。各社の名称、ゲーム、外部サービス、依存ライブラリの権利と利用条件はそれぞれの権利者に帰属します。
