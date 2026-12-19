# How Lutia handles a question

English | [日本語の設計メモ](docs/ja/DESIGN.md)

The entry point is [src/main.mjs](src/main.mjs). A Node.js process on the host PC talks to Discord, OpenAI and optionally a local OBS instance. Gameplay sessions do not start external agents or scheduled tasks. Public API references were checked on December 19, 2026.

## Identify the speaker

[Channel policy](src/discord.mjs) checks the server, text channel and voice channel. The client uses the Guilds and GuildVoiceStates intents. The host must be present, the connection must be ready, channel permissions must still match and every human participant must consent. Unknown members are treated conservatively.

1. Discord’s receiver supplies the user ID for each Opus stream. A name in a question or a model-supplied user ID cannot select another player’s screen or notes.
2. The [Windows wake detector](src/LocalWake.cs) processes one utterance at a time locally. A match passes the triggering audio, including the question, to the voice session.
3. [Realtime](src/realtime.mjs) forwards one speaker’s microphone to the conversation. Interruptions by that speaker stop playback and cancel previous work. Short silence padding bridges Discord’s silence suppression. The follow-up window starts after playback. During that wait, another player can start a fresh session. The bot checks for resumed speech, pending research, playback, consent and remaining time again before switching. `VOICE_API=live` selects the [Live adapter](src/live.mjs), which uses different timing and has no early handoff.

The bot uses [Discord voice connections](https://docs.discord.com/developers/topics/voice-connections) and [@discordjs/voice](https://discord.js.org/docs/packages/voice/0.19.2). Voice receive compatibility may change. Validate reception, playback and reconnection on the target Windows host.

## Select the permitted visual input

[Discord’s Voice State](https://docs.discord.com/developers/resources/voice) indicates streaming activity. It does not prove the content of a particular window. We found no public bot procedure for directly subscribing to Go Live video. Lutia uses no user token, self-bot, private viewing protocol or modified client.

[CaptureHub](src/capture.mjs) manages a time-limited binding for each speaker.

- **OBS.** The bot uses authenticated [OBS WebSocket requests](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md) over loopback. It selects `GoLive-USER_ID`, requires a single cropped Discord window and compares source and transform fingerprints before and after capture. Switching content inside an unchanged window can evade this check.
- **Manual stills.** The [Windows helper](src/GameWindow.cs) identifies the host’s PoE2 window. A manual shortcut can take one still. Speech, tools and timers cannot trigger a fresh game-window read. The helper sends no game input and reads no process memory.
- **Pixels.** A [worker thread](src/pixels.mjs) validates JPEGs, applies masks and resizes crops without blocking the voice pump. A missing or unusable frame never falls back to another player.
- **Replay.** A separate opt-in starts a short, per-user memory buffer sampled around 2 fps. Stills prefer a frame near speech onset. For motion questions, [VideoSource](src/video.mjs) issues a request-scoped video ID, validates time ranges, crops and frame counts, then returns requested frames. See [OpenAI video inputs](https://developers.openai.com/api/docs/guides/tools-video-understanding).
- **Watch.** Conversation takes priority over new scans. The scanner and [notification policy](src/watch.mjs) suppress identical images, malformed results, low-confidence findings and repeated announcements.

Changes to membership, sharing, bindings or consent cancel affected work. If a model call takes time, the bot checks source metadata again before reusing extracted terms or frames, accepting visual answers or announcing an alert. It also checks before reusing visual history or redisplaying a screen-based answer with `/poe last`. These checks take no new screenshots. They cannot detect a different stream inside an unchanged window. See [when human checks are necessary](docs/SCREENS.md).

## Research the question

The [backend](src/backend.mjs) routes game questions to stills, short clips, permitted microphone samples or research as needed. It can include the speaker’s build and recent game history. Tool selection and recognition are probabilistic. `/poe last` displays the latest analysis behind the shorter spoken response.

Term extraction and web search use separate requests. General research is limited to GGG domains and PoE2DB. Price questions use official domains and poe.ninja. The bot checks for a completed search and HTTPS citations on permitted domains. Always verify the patch, league, item rolls and whether a quoted price represents a listing or a completed sale.

### Optional local notes

Local research is disabled by default. Use a dedicated folder containing only material you may share with OpenAI and the voice channel.

```dotenv
RESEARCH_ROOT=D:/PoE2-shared-notes
RESEARCH_ALLOW=build.md,gear/boots.csv
GAME_VERSION=1.0
```

[Local search](src/core.mjs) rejects paths outside the root, symbolic links and certain sensitive names. Listing a folder allows eligible files recursively. Supported extensions are md, txt, json, csv and rst. Python and Lua files require explicit file entries and are read as text. Excerpts and relative paths can leave the host PC. Review the allowed content yourself.

[Specialized evaluators](src/research.mjs) run only with allowed datasets and matching versions. Keep prior Path of Building simulations, previews, unknown versions and in-game measurements distinct. Private research datasets are not distributed.

## Enforce limits

[Settings](src/settings.mjs) are read only from this installation’s `.env`. [Cost estimates](src/metrics.mjs) use known standard rates and mark incomplete or unpriced calls as uncertain. Daily mode restores the [UTC ledger](src/usage.mjs) after a restart. See [privacy and costs](PRIVACY.md) for provider boundaries, retention and limitations.

[Overview](README.md) · [Test coverage](STATUS.md) · [Contributing](CONTRIBUTING.md)
