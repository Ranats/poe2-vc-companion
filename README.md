# Lutia · PoE2 VC Companion

English | [日本語版](README.ja.md)

Lutia is a self-hosted Discord voice bot for Path of Exile 2. Ask about an item while your party is still playing. When a friend asks the same question, Lutia switches to **their** stream, build notes and recent questions.

> **Aya** “Lutia, should I keep this?”
>
> **Lutia** “The ring helps with fire resistance. Check how much cold resistance you lose when you swap it in.”
>
> **Ren** “Lutia, what about mine?”
>
> **Lutia** “Those boots add movement speed. Compare the life rolls before you switch.”

This is a translated example. **The current bot speaks Japanese.** The Windows wake-word detector also uses Japanese. The setup and development guides are available in English and Japanese.

[Set up your bot](docs/SETUP.md) · [Use a Discord stream](docs/SCREENS.md) · [Privacy and costs](PRIVACY.md) · [Test coverage and limitations](STATUS.md) · [Contribute](CONTRIBUTING.md)

## Try it without an API key

With [Node.js 24](https://nodejs.org/) and Git installed, run the following in a terminal. If you [download the ZIP](https://github.com/Ranats/poe2-vc-companion/archive/refs/heads/main.zip), open the extracted folder and start with `npm ci`. In Windows PowerShell, use `npm.cmd` if script execution is restricted.

```sh
git clone https://github.com/Ranats/poe2-vc-companion.git
cd poe2-vc-companion
npm ci --ignore-scripts
npm run demo
```

The demo uses two fictional players, synthetic images and scripted responses. It runs the actual code for consent, stream selection, replay sampling and duplicate alert suppression. After installation, it runs offline without Discord, a microphone or a game window.

The demo, setup and diagnostic commands default to English. For Japanese, append `-- --lang=ja`, as in `npm run demo -- --lang=ja`. This setting only affects local tools.

## Play with friends

1. On a Windows PC, run `npm run setup`. Put your own Discord bot token and IDs in `.env`. Follow the [setup guide](docs/SETUP.md) to play a three-note chime with `/poe test`. Leave the OpenAI key blank for this test.
2. For AI conversations, add your own OpenAI API key and restart. Join the voice channel, run `/poe join wake:true` and have everyone confirm voice consent. Try saying “ルティア、聞こえる？” (“Lutia, can you hear me?”). You can also use `/poe talk` without a wake word.
3. For visual questions, review the [screen capture rules and limitations](docs/SCREENS.md) first. The host registers a stream and its owner grants permission. Replay and periodic checks require separate opt-ins.

Each installation uses its own credentials. **The person running the bot pays for the whole voice channel’s API usage.** There is no hosted key or billing service. Never send keys through Discord.

## What you can ask

| During a session | What Lutia does |
| --- | --- |
| “Does this fit my build?” | Reads the speaker’s permitted stream when needed and compares it with their `/poe build` notes. |
| “Did the patch change this?” | With optional web research enabled, looks up public game terms. `/poe last` privately shows the speaker’s latest analysis, available sources and which visual input was used. |
| “What just killed me?” | With `/poe replay enabled:true`, keeps a rolling 12 seconds of silent frames in memory by default. A question can refer to the moment the player started speaking, even if a tooltip has since disappeared. |
| “Let me know if a quest updates.” | With `/poe watch enabled:true`, checks the stream periodically and sends new or changed images for analysis. The default interval is 90 seconds. |
| A follow-up | The standard Realtime mode listens for up to 45 seconds after playback finishes. Use `/poe done` to end the conversation or `/poe off` to withdraw consent. |

Everyone in the voice channel can hear answers. Once Lutia finishes speaking, another player can say the wake word (if enabled) or use `/poe talk` to start their own conversation. They don’t have to wait 45 seconds. Until someone takes over, the current speaker can follow up without repeating the name.

## Screen capture is experimental and off by default

A person watches a Go Live stream in the official Discord desktop app and crops it in OBS. Lutia cannot subscribe directly to Discord video. Automatic stream capture, replay and periodic checks use this OBS path. Direct capture of the host’s game window is limited to one still per manual key press.

[Grinding Gear Games’ developer policy](https://www.pathofexile.com/developer/docs#policy) limits screen reads to one per manual key press. We have not established an exemption for streams or obtained approval for automated analysis. If you cannot confirm the applicable rules and permissions, keep capture disabled and use voice and text only. See the [screen guide](docs/SCREENS.md) before enabling these features.

## Join development

This is a source beta. [Fork the repository](https://github.com/Ranats/poe2-vc-companion/fork), try the demo and [send a pull request](CONTRIBUTING.md). A small fix, a reproducible bug report or a clearer setup step is welcome. See [how it works](DESIGN.md) and [what still needs live testing](STATUS.md).

## 日本語で使う方へ

Lutia は PoE2 を遊びながら Discord の VC で相談できる日本語音声 Bot です。[日本語の README](README.ja.md)・[初期設定](docs/ja/SETUP.md)・[配信とリプレイ](docs/ja/SCREENS.md)・[PR の出し方](docs/ja/CONTRIBUTING.md)をご覧ください。各自の PC で起動し、API 料金はその Bot のホストが負担します。

[MIT License](LICENSE) © 2026 Ranats. Unofficial fan project. Path of Exile and related marks belong to their respective owners. Lutia is not affiliated with or endorsed by Grinding Gear Games, Discord or OpenAI.
