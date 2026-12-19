# Contributing to Lutia

English | [日本語の開発手順](docs/ja/CONTRIBUTING.md)

A small bug fix, an example that reproduces a missed question, or a clearer setup step is welcome. You can run the demo and automated tests without a Discord account, an API key or a game installation.

## Start with a fork

[Fork this repository](https://github.com/Ranats/poe2-vc-companion/fork). Install Node.js 24 and Git, then replace `YOUR-ACCOUNT` with your GitHub username. In Windows PowerShell you can use `npm.cmd` in place of `npm`.

```sh
git clone https://github.com/YOUR-ACCOUNT/poe2-vc-companion.git
cd poe2-vc-companion
git switch -c improve-first-run
npm ci --ignore-scripts
npm run demo
npm test
```

To try voice chat, [configure your own bot and key](docs/SETUP.md). The host pays for every participant’s API use.

## Pick a small change

| Area | Start here | One idea |
| --- | --- | --- |
| Setup | [doctor.mjs](src/doctor.mjs), [setup guide](docs/SETUP.md) | Explain the first error you encountered. |
| Voice questions | [core.mjs](src/core.mjs), [video.mjs](src/video.mjs) | Add an example of a Japanese phrase that should select a still or replay. |
| Lost images | [capture.mjs](src/capture.mjs), [media tests](test/media.test.mjs) | Reproduce a missing frame using synthetic images. |
| Answers and alerts | [backend.mjs](src/backend.mjs), [watch.mjs](src/watch.mjs) | Improve short answers or reduce duplicate alerts. |

Read [how the bot works](DESIGN.md) and [what has been tested](STATUS.md). Keep permissions independent, preserve speaker isolation and avoid sending live audio or images in tests. If you change public instructions, keep the English and Japanese pages linked and in sync.

## Send a pull request

Stage only the files you intend to publish with `git add`. Review their contents before pushing.

```sh
git diff --cached --check
npm run check:public
npm run check
npm test
git diff --cached --stat
```

The public-file check scans the Git index. It cannot catch every secret. Exclude credentials, real IDs, recordings, screenshots, personal research, usage logs and filled-in `.env` files. [Report security concerns privately](SECURITY.md).

```sh
git commit -m "Clarify first-run setup"
git push -u origin improve-first-run
```

Choose **Compare & pull request** on GitHub and target `Ranats/poe2-vc-companion` → `main`. Describe the situation, the change and what you could verify. It is fine to say that live voice chat remains untested. English and Japanese submissions are welcome. Contributions are distributed under the [MIT license](LICENSE).
