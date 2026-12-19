# Run your own Discord bot on Windows

English | [日本語の導入手順](ja/SETUP.md)

Start with a Discord playback test. You can confirm the channel permissions and audio setup before making a paid API call. The person running the bot is the **host**.

## 1. Create local settings

Install [Node.js 24](https://nodejs.org/), then [get the source and install dependencies](../README.md). Open PowerShell in the project folder.

```powershell
npm.cmd run setup
notepad.exe .env
```

Setup creates `.env` from `.env.example` and leaves existing settings intact. After an update, compare the example with your local file, add any new fields you need and restart the bot. Keep `.env` private. Never put real credentials in the example.

The local demo, setup and doctor commands default to English. To switch one command to Japanese, use `npm.cmd run setup -- --lang=ja` or `npm.cmd run doctor -- --strict --lang=ja`. This leaves bot behavior and settings unchanged.

## 2. Add the bot to Discord

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). Obtain its **bot token** on the Bot page. Never use a Discord user token or the application’s client secret.
2. Select the `bot` and `applications.commands` scopes for Guild Install. Follow [Discord’s installation guide](https://docs.discord.com/developers/quick-start/getting-started) using an account allowed to install the application on your server. The bot needs neither Administrator nor privileged intents.
3. Create a regular text channel for commands and a regular voice channel. Give participants access to both channels, permission to use application commands, and permission to connect and speak.
4. Enable Developer Mode in Discord and use **Copy ID** on the server, text channel and host’s own profile. Paste just the numbers in `.env`.

| Field | Value |
| --- | --- |
| `DISCORD_TOKEN` | The token for your bot |
| `DISCORD_GUILD_ID` | The server ID |
| `DISCORD_TEXT_CHANNEL_ID` | The text channel ID |
| `OWNER_ID` | The host’s Discord user ID |
| `OPENAI_API_KEY` | Leave blank for the playback test |

By default, both channels must be private. Check permissions inherited from the category as well.

| Channel | Deny for `@everyone` | Allow for the bot |
| --- | --- | --- |
| Text | View Channel | View Channel, Send Messages |
| Voice | View Channel, Connect | View Channel, Connect, Speak |

To use an existing shared channel, set `DISCORD_SHARED_PAIR` to `serverID:textChannelID:voiceChannelID`. The first two numbers must match the settings above. This exception applies to that one combination only. Replies to controls are private to the caller and the bot will never post results to the shared text channel. Everyone in the voice channel can hear spoken answers.

## 3. Test the connection without an AI key

```powershell
npm.cmd run doctor -- --strict
npm.cmd start
```

The diagnostic checks local settings and the Opus codec. A blank `OPENAI_API_KEY` is valid for the playback test, even with `--strict`. If it lists missing Discord fields, edit your existing `.env` and run the check again. Once you see “Discord fields present,” start the bot with `npm.cmd start` or `Start-Lutia.cmd`. Credentials and server permissions are tested only when you connect.

- After command registration, run `/poe status` in the chosen text channel. Join the voice channel and run `/poe join`.
- The host clicks the confirmation button. Each other participant runs `/poe consent` in the same text channel.
- When everyone has agreed, the host runs `/poe test`. Listen for three notes. With no OpenAI key, the bot joins deafened, never subscribes to microphones and cannot start AI processing.
- Run `/poe stop` to leave the voice channel. Use Ctrl+C in the terminal to exit.

## 4. Talk to Lutia

Read [what gets sent and who pays](../PRIVACY.md) with your group. Put [your own OpenAI API key](https://platform.openai.com/api-keys) in `OPENAI_API_KEY`. Use a dedicated key to track spending. The bot reads this installation’s `.env` file, even if the PC already has another OpenAI key in its environment.

Restart the bot and join with `/poe join wake:true`. Each participant reviews the voice terms with `/poe consent` and clicks the confirmation button. The current Discord UI and voice replies are in Japanese.

| Japanese text | Meaning |
| --- | --- |
| 今回のVCで音声に同意する | Consent to voice processing for this session |
| 送信・保存の詳細 | Show what is sent and retained |
| 全員同意 済 | All participants have agreed |
| ローカル有効 | Local wake-word detection is active |
| 聞いています | Lutia is listening |
| 自分の配信の参照を許可 | Allow analysis of my stream |

Try saying “ルティア、聞こえる？” (“Lutia, can you hear me?”). Windows Japanese speech recognition is required for local wake detection. To skip it, join with `/poe join wake:false`, then run `/poe talk` and wait for the listening message.

### During a session

In the default Realtime mode, let Lutia finish the answer. The same person can ask a follow-up without a wake word. To switch speakers, the next player can say “ルティア” with their question (if enabled) or run `/poe talk`. The host can also use their configured hotkey. Check `/poe status` for “交代できます” (you can take a turn). If the original speaker resumes while a wake word is being checked, they keep the conversation. Wait for their next answer and try again.

| Command | Effect |
| --- | --- |
| `/poe build summary:氷罠、火耐性が不足` | Save personal notes, here “ice traps, low fire resistance.” Omit the argument to read them. |
| `/poe talk` and `/poe done` | Start or end your conversation. Only one person talks to the bot at a time. |
| `/poe talk audio:true` | Allow a second analysis of your recent microphone audio for sound questions during this conversation. Stream audio is unavailable. |
| `/poe last` | Privately redisplay your latest game analysis and available sources. Ordinary conversation is excluded. |
| `/poe lookup query:Freezing Trap` | Search for public game terms if web search is enabled. |
| `/poe metrics` | Check shared estimated costs and measured timings since startup. |
| `/poe forget` and `/poe off` | Clear your retained data. The latter also withdraws consent and pauses processing for everyone. |

### Optional settings

- **Voice activation.** Set `WAKE_STT=1` to enable it by default. The local recognizer listens for ルティア, ミミック or GPT pronounced in Japanese. A match sends the whole triggering utterance, including false positives.
- **Host shortcut.** Set `LUTIA_HOTKEY=F8` to start a conversation, wait for the tone and press again to finish. Other choices are `Ctrl+Alt+L`, `Ctrl+Shift+L` and `off`. These are system-wide shortcuts while the bot is in voice.
- **Screen questions.** See the [stream and replay guide](SCREENS.md). Each person grants separate permissions for screen analysis, replay and periodic checks.
- **Game research.** Set `WEB_SEARCH=1` for manual search. Add `AUTO_RESEARCH=1` for research during relevant questions. Set `GAME_VERSION` to the version you play. Searches can incur charges even when they yield no usable source.
- **Voice cost.** You can change `REALTIME_MODEL` from `gpt-realtime-2.1` to `gpt-realtime-2.1-mini`. This leaves the research and video models unchanged. Check model access and billing on your own account.
- **Listening indicator.** `VC_INDICATOR=1` adds a colored dot to the bot’s server-wide nickname when possible. Yellow means waiting for a wake word. Green means the current speaker can continue without one. Permissions, nickname length or an existing nickname can prevent updates.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No `/poe` command | Confirm registration in the terminal, the server ID and permission to use commands. Startup registers or updates the bot’s own `/poe` command in the selected server. |
| Cannot join or hear the bot | Check the voice channel type, permissions, server mute, the shared pair and UDP access. Run `npm.cmd run doctor -- --verbose` for the complete voice library report. It lists optional alternatives too. |
| No answer | Check consent, whether another person is talking to Lutia and remaining allowances with `/poe status`. Try `/poe talk` to bypass the wake detector. |
| AI connection fails | Check the local key, model access, usage limits and billing. Keep your key out of bug reports. |
| Lost stream access | Changes to membership or sharing clear registrations. Run the [OBS diagnostic](SCREENS.md) and register again. |

[Back to the README](../README.md)
