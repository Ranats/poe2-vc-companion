# Ask about a Discord stream

English | [日本語の画面共有ガイド](ja/SCREENS.md)

Lutia can use the speaker’s stream to answer “ルティア、この装備どう？” (“Lutia, what do you think of this item?”). A person watches the stream in the official Discord desktop app and isolates the game video in OBS. The bot cannot directly subscribe to Go Live video.

## Before enabling capture

[Grinding Gear Games’ policy](https://www.pathofexile.com/developer/docs#policy) limits reads of the screen or clipboard to one per manual key press. Violations can put accounts at risk. We have not confirmed an exception for third-party stream analysis. Automatic stream capture, continuous replay and periodic checks are experimental and disabled by default. If the rules are unclear for your situation, leave them off and use voice or text. You can test these paths with synthetic frames in `npm run demo`.

Review [Discord’s Go Live guide](https://support.discord.com/hc/en-us/articles/360040816151-Go-Live-and-Screen-Share) and [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy). Permission to view a stream alone does not establish permission to process it with an external AI service. Confirm the applicable terms, the streamer’s consent, and permission from anyone who could be seen or heard.

## Set up a stream on the host PC

1. Complete [voice setup](SETUP.md). Have the streamer share only the game window. Open their stream in a dedicated pop-out in the official Discord desktop client.
2. Start [OBS Studio](https://obsproject.com/). In Tools, enable the [WebSocket server](https://obsproject.com/kb/remote-control-guide) and password authentication. Lutia accepts only a local connection. Do not forward the port.
3. Create a scene named `GoLive-` followed by the streamer’s Discord **user ID**, for example `GoLive-123456789012345678`.
4. Add exactly one visible **Window Capture** source targeting the `Discord.exe` pop-out. Alt-drag its edges in the OBS preview to crop the video. Exclude chat, notifications, faces, other tiles and the title bar. Fit the cropped game view to the canvas. Display Capture and scenes with multiple sources are rejected.
5. Edit these fields in `.env`. Enter your own OBS password locally. Quote values containing `#`. Restart the bot after editing.

```dotenv
OBS_STREAM_ANALYSIS=1
OBS_WS_URL=ws://127.0.0.1:4455
OBS_WS_PASSWORD=
LOCAL_POE2=0
WAKE_STT=1
```

For multiple streamers, use a dedicated, stable window and scene per person and leave `OBS_FRIEND_ID` empty. Setting it restricts registration to one person. If you cannot keep windows isolated, use one stream at a time and run `/poe reset` before switching.

### Check the setup without taking a picture

```powershell
npm.cmd run doctor -- --check-obs
```

This checks authentication and scene structure locally. It does not take screenshots, alter scenes, contact Discord or call OpenAI. **It cannot identify the person on screen.** The host and streamer must check the actual content of the preview together.

To hide additional regions, set `SCREEN_MASKS` to up to eight rectangles in integer percentages of the cropped image. The format is `left,top,width,height`. For example, `0,0,30,12;75,0,25,8` covers corners at the top left and top right. Masks are applied after local capture and before replay storage or external transmission.

### Register and grant permission

| Who | Action |
| --- | --- |
| Host | Join the voice channel, run `/poe join wake:true` and confirm voice consent. |
| Everyone else | Run `/poe consent` in the chosen text channel and review the terms. |
| Host | Confirm the user is streaming and run `/poe bind user:`, selecting that person. |
| Streamer | Run `/poe status` and click **自分の配信の参照を許可** (allow my stream). You can also run `/poe screen enabled:true`. |
| Streamer | Show an item tooltip and ask about it. Ask Lutia to repeat the item name and a visible number so you can spot a stale frame or a misread. |

Use `/poe last` to see the analysis, the visual input used and any sources. This is only visible to you. For an answer that used a screen, Lutia rechecks the source settings without taking a new picture or calling OpenAI. If the source is unavailable or has changed, check `/poe status` and register the stream again.

## Choose how much to share

| Permission | Local behavior | When images go to OpenAI |
| --- | --- | --- |
| Screen analysis | Takes one still when a question needs the speaker’s screen. | During question processing, including extraction of search terms when automatic research is enabled. |
| `/poe replay enabled:true` | Samples approximately twice per second. Keeps a rolling 12 seconds in memory per speaker by default. | When a question needs a clip or a frame close to the start of speech. |
| `/poe watch enabled:true` | Checks periodically, every 90 seconds by default. Skips checks during active conversations. | The first check and subsequent changed images can be sent even when nobody asks a question. Important findings may be announced to the channel. |

**Replay.** The buffer contains silent frames. Set `REPLAY_SECONDS` between 4 and 20. The 40-frame and memory limits can shorten the available history. A motion question uses the previous 6 seconds by default, up to 8 seconds and 16 frames. For stills, Lutia prefers the nearest buffered image from the 900 ms before speech detection. If there is no matching frame, it requests the current view. Short attacks, small text and delayed streams can produce incomplete answers.

**Periodic checks.** The default allowance is six checks across the whole channel per process. An unchanged view consumes a check but skips AI analysis. Alerts require visible evidence and a model confidence score of at least 0.90 by default. Alerts are spaced at least 180 seconds apart per speaker and 30 seconds apart across the channel. Do not rely on these alerts for time-critical decisions.

**Stop sharing.** Use `enabled:false` on each command to disable that feature. `/poe screen enabled:false` stops your screen access, replay and periodic checks together. The host can clear all screen bindings with `/poe reset`. Use `/poe off` to withdraw voice consent as well.

## When the stream changes

A person joining or leaving, or a stream starting or stopping, resets active conversations and screen bindings. Confirm consent and register again. Registrations expire after 15 minutes by default. Changes to the OBS source or its crop can also invalidate a registration.

Switching the content **inside the same window** may escape detection. Always run `/poe reset` before switching streams. If an image is black or stale, restore minimized Discord and OBS windows, check the preview and register again.

## Take one manual still of the host’s game window

On Windows, `LOCAL_POE2=1` gives the host’s game window priority over OBS for their own questions. The host must be streaming in Discord, everyone must consent to voice, and the host must allow screen use in `/poe status`. The captured window is the PoE2 process on the host PC. Discord’s streaming flag does not tell Lutia which game or window is being shared.

- With `LUTIA_HOTKEY=F8`, the key press that starts a conversation takes one still. The press that ends it takes none.
- With `LUTIA_SNAPSHOT_KEY=F9`, each manual press refreshes the still. Use `off` to disable that shortcut.
- A still expires after 30 seconds by default. `SNAPSHOT_SECONDS` accepts 5–90 seconds. Replacing the image invalidates the previous one.
- Voice, model requests, replay and periodic checks cannot trigger direct game-window capture.

## Upgrading an existing installation

`npm run setup` leaves your existing `.env` alone. An existing OBS password by itself does not enable stream analysis. Add `OBS_STREAM_ANALYSIS=1` only after checking the relevant rules and permissions. In a standard installation, `Start-Lutia-OBS.cmd` runs the OBS diagnostic. Existing installations with a dedicated portable OBS copy instead open the legacy window picker. Selecting an input there changes the active OBS scene and source, so avoid using it while recording or broadcasting.

[Setup](SETUP.md) · [Privacy and costs](../PRIVACY.md) · [Known limitations](../STATUS.md)
