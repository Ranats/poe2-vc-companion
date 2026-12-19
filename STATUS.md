# What has been tested

English | [日本語の検証状況](docs/ja/STATUS.md)

This report covers **0.5.0-beta.1** as of December 19, 2026. For the latest automated results, see [GitHub Actions](https://github.com/Ranats/poe2-vc-companion/actions). For prerequisites, see [setup](docs/SETUP.md) and the [screen guide](docs/SCREENS.md).

| Area | Evidence | Still needs live validation |
| --- | --- | --- |
| Discord and voice | Simulated joins, consent, private controls, Opus playback, speaker switching, interruptions and disconnects | Real server permissions, dropouts and end-to-end response times |
| Windows wake detection | F8 and F9 registered. Of 60 synthetic Opus samples, 17 of 18 wake phrases were detected, with no false positives in 42 negatives. | Multiple real voices, accents and background noise. One fast “GPT, look at this ring” was missed. |
| Screens and replay | Synthetic images and local WebSocket fixtures exercise per-speaker selection, disappearing tooltips, masking and stale-frame rejection | Actual Go Live latency, small game text and stable isolation of multiple windows |
| Research and alerts | Mock APIs exercise separate search terms, citation checks, clip sampling and repeated-alert suppression | Item, price and cause-of-death accuracy, actual API charges |
| Installation and costs | Blank keys, isolation from machine-wide keys, preservation of existing settings, quotas and UTC rollover | Model availability and billing for individual hosts |

The wake test used one synthetic Japanese voice at three speeds. The same examples were used during tuning. The local detector took a median 48 ms and a 95th percentile of 89 ms on the test host. These timings exclude Discord silence detection, network setup, research and playback.

## Priorities before a stable release

1. **Confirm permitted screen use.** Check [GGG’s screen-reading rules](https://www.pathofexile.com/developer/docs#policy) and [Discord’s Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy). Do not assume an exemption for streams. Use synthetic frames while applicability remains uncertain.
2. **Try natural follow-ups.** In a consenting channel, test a wake word, an interruption, a correction and a follow-up after playback. Compare `/poe metrics` with when the group actually hears the answer.
3. **Separate two players.** In a permitted test environment, display distinct samples and take turns asking the same question. Stop one stream, change the view and revoke consent during a request. No old answer should play.
4. **Check uncertainty.** Try a black screen, unreadable item text, a short hit and a price without a league. Record unsupported claims and false alerts.
5. **Measure the cost of a session.** Compare equal-length sessions with different features and reconcile the UTC ledger with the dedicated API key’s usage.

## What feedback would help?

[Questie](https://www.questie.ai/) describes a voice companion that responds to gameplay. [Savecraft](https://savecraft.gg/poe2) connects PoE2 character data to AI assistants. Both descriptions were checked on December 19, 2026. The question we want to test here is how useful it is for several people in one voice channel to ask short questions against their own streams and build notes. Demand has not been measured.

- When did you have to stop playing to find a control?
- Was the answer still useful by the time you heard it?
- Could you tell what was being shared and stop just the feature you wanted?
- Would you use it next session? What would stop you?

[Open an issue](https://github.com/Ranats/poe2-vc-companion/issues) using synthetic examples. Keep private logs, recordings, real IDs and credentials out of reports.
