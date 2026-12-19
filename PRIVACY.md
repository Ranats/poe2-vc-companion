# Data, consent and costs

English | [日本語の説明](docs/ja/PRIVACY.md)

Each installation runs on its host’s PC. The author operates no relay, analytics endpoint or shared API account. Ask who runs the bot and which features they have enabled before joining a session.

## Who receives what

- **Discord** handles channel membership, streaming status, voice, commands and their arguments. Everyone in the voice channel can hear the bot. The bot sends controls and status replies only to the caller.
- **The host PC** keeps per-speaker permissions and screen registrations. A keyless playback test joins deafened and subscribes to no microphones. In AI mode the application waits for everyone’s voice consent before subscribing to speech.
- **OpenAI** receives inputs according to the features below. Requests include a safety identifier derived from a hash of the speaker’s Discord user ID. Requests for the same ID can be associated with one another.
- **Web search** is off by default. For automatic research, a separate OpenAI request extracts public game terms from the question and any relevant permitted image. Lutia checks those terms and sends them to a search request without attaching the original image or conversation. Extraction and redaction are imperfect. Keep private information out of questions and streams.

| Feature | What can be sent |
| --- | --- |
| Local wake detection | When enabled, the host PC checks for wake words, including those of other consenting players during a Realtime follow-up wait. A match can start a new session and send the complete utterance to the voice API. False positives are possible. |
| Conversation | The active speaker’s voice. For game questions, the research model can receive the question, recent personal context, build notes and permitted excerpts. |
| Screen access | A permitted stream frame or manually captured still, with configured masks applied. |
| Replay | Requested frames from the speaker’s recent silent buffer. The full rolling buffer stays on the host PC. |
| Periodic checks | The first image and changed images, even without a spoken question. The entire voice channel can hear alerts. |
| `/poe talk audio:true` | Up to six seconds from the speaker’s microphone for additional analysis when they ask about a sound. |
| `/poe lookup` | Public game terms entered by the caller and the configured game version. |

Keep account names, game chat, notifications and faces out of view. Read the [capture requirements](docs/SCREENS.md) before enabling screen access. Never send keys through Discord or a GitHub issue.

## What the bot retains

| Data | Default behavior |
| --- | --- |
| Credentials | Plain text in the installation’s local `.env` file. Git ignores it. Restrict who can read the folder and its backups. |
| Audio and images | No recording files. When enabled, the in-memory replay covers up to 12 seconds by default. Manual stills expire after 30 seconds. Active requests may hold inputs until completion or cancellation. |
| Build notes and game history | In memory per speaker for up to 30 minutes by default. History covers at most four recent analysis turns. Set `MEMORY_MINUTES=0` to disable notes, history and redisplay. |
| Latest analysis and cached search results | At most 10 minutes, shortened by the memory setting. `/poe last` only shows the caller’s latest analysis. |
| Channel posts | Disabled by default. A positive `DISCORD_RESULT_TTL_SECONDS` enables source posts in a restricted text channel. `DISCORD_TEXT_ANSWERS=1` adds answer text. Deletion is attempted after the configured time. The shared-channel exception always disables result posts. |
| Terminal | Interactive diagnostics may contain portions of the host’s questions and answers. `CONSOLE_STT=1` adds paid transcription of the host’s Realtime turns. Consider terminal scrollback and screen sharing. |
| Cost ledger | In memory by default. `USAGE_DAYS=1` through `90` enables UTC daily files in `.lutia-usage/` with model, usage, estimated cost and uncertainty. They contain no conversation text or speaker IDs. Old files are pruned on a later write. |

`/poe screen enabled:false` clears your screen registration, replay and watch. `/poe forget` also clears your personal notes and history, keeping voice consent. `/poe off` withdraws your consent, interrupts the conversation and resets screen processing for everyone. The host can disconnect the bot with `/poe stop`.

These controls cannot recall audio already heard, provider requests already processed, terminal history or copies held by others. Discord post deletion can fail after a crash or permission change. The bot sets `store:false` on Responses API calls. See [OpenAI’s data controls](https://developers.openai.com/api/docs/guides/your-data) and [Discord’s privacy policy](https://discord.com/privacy) for provider-side retention.

## Who pays

The bot reads the API key from this installation’s `.env`. A blank field stays blank even if the machine has an unrelated API key in its environment. **Guests’ requests are billed to the host’s key too.** Use a dedicated key to make reconciliation easier.

The default limits per process, shared by the channel, are 450 seconds of voice, 180 seconds of additional transcription, 24 analysis calls including up to 12 Astra calls, five web requests and six watch checks. A single automatic investigation may use several calls for extraction, search and synthesis. A zero allowance disables the corresponding operation.

Switching speakers closes the previous microphone subscription and starts a separate Realtime session. Extra microphone analysis (`audio:true`) applies only to the session that requested it. With the default time limits, each new session reserves 45 seconds from the shared allowance, even if the last player finished early. This is a local limit. API charges depend on actual use.

To use a daily estimate instead of positive voice and transcription time limits, set both fields in `.env`. For example, to retain seven days and pause at an estimated US$2 per UTC day, use the following.

```dotenv
USAGE_DAYS=7
DAILY_USD_LIMIT=2.00
```

- The day resets at 00:00 UTC. Per-process call limits and zero time limits still apply. `DAILY_USD_LIMIT=0` blocks paid processing.
- The bot sets aside US$0.10 per uncertain record and stops new requests when the estimate exhausts the allowance or the ledger becomes unreadable. Run only one instance per ledger.
- **The estimate is not a billing guarantee.** In-flight requests, price changes, discounts, incomplete records and rounding can affect the bill. Compare `npm run usage` with the [OpenAI usage dashboard](https://platform.openai.com/usage) for the same key and UTC period. Daily totals include web charges. Check the [current rates](https://developers.openai.com/api/docs/pricing).

[Setup](docs/SETUP.md) · [Report a security concern](SECURITY.md)
