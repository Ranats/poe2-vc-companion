# PoE2 VC Companion

## Working on this repository

- Keep public documentation in English with a linked Japanese companion page. Preserve setup instructions, consent boundaries and known limitations in both languages.
- Use only a host's local credentials. Preserve the keyless demo and playback test. Never publish recordings, screenshots, private research or usage logs.
- Keep changes focused. Run the checks below, inspect staged changes and push reviewable milestones. Check Windows and Ubuntu CI before integrating an approved pull request. Obtain explicit permission for merges and releases.
- Use Discord bot authentication only. Bind screens and context to the receiver's user ID. Require everyone’s voice consent and separate personal opt-ins for screens, replay, microphone analysis and watch. See [DESIGN.md](DESIGN.md) and [the screen guide](docs/SCREENS.md).

## 日本語の作業方針

Windowsで使う個人向けDiscord VC Bot。起動と利用条件は [README.md](README.md)、APIと取得制約は [DESIGN.md](DESIGN.md)、実機確認の範囲は [STATUS.md](STATUS.md) を参照する。

## 変更時に維持する条件

- 公開文書は英語を基本に、対応する日本語版へ相互リンクする。設定、同意、既知の制約は両言語で更新する。
- 変更の区切りごとに差分と検証結果を確認して作業ブランチへ push し、PR の Windows・Ubuntu 両方の結果を確認する。マージとリリースは明示された承認範囲に限る。
- 各ホストが手元の `.env` に設定した Bot トークンと API キーだけを使う。共通キーを配布しない。キーなしのデモと接続テストを維持する。
- 配信の自動参照・リプレイ・見守りは [画面機能の条件](docs/SCREENS.md) に従い、既定で無効にする。ゲーム窓の直接撮影は手動キー操作1回につき1枚まで。
- Discord認証はBot専用。ユーザートークン、self-bot、非公開の視聴手順に依存しない。Go Liveの直接取得と人が視聴するOBS経路を区別する。
- 既定は非公開チャンネル限定。共有チャンネルを使う場合はサーバー・テキスト・VCのIDを一組だけ指定し、共有チャットには投稿しない。操作案内は本人だけに表示する。
- ユーザーIDはDiscord受信側で決める。全員の音声同意、本人の画面・リプレイ・マイク分析・通知の各許可を分ける。撤回・切替後に古い処理結果を再利用しない。
- ゲーム中の対話にはPersistent Modeを使わない。映像を常時APIに送らない。PoE2 Researchは読み取り専用とし、許可範囲、対象版、実測とシミュレーションの区別を維持する。

## 検証

Lutiaの次回相談時や利用後は、定期タスクを作らず、`npm.cmd run usage` のUTC日別概算・未確定件数とOpenAI Analyticsの同期間の「PoE2 VC Companion」キーの支出を照合する。プロジェクト全体と混同せず、未記録・表示丸め・反映待ちも区別する。

`npm.cmd run check`、`npm.cmd test`、環境変更時は `npm.cmd run doctor`。公開前にステージした差分と `npm.cmd run check:public` で個人情報・研究資料・認証情報の混入を確認する。模擬試験の合格と実際のDiscord・OpenAI・複数配信の確認を分けて記録する。
