import {createSettings} from './settings.mjs';
import {cliOptions} from './cli.mjs';

const {txt}=cliOptions();
try {
  const created=createSettings();
  console.log(txt(created?'Created .env.':'Your existing .env was left unchanged.',
    created?'.env を作成しました。':'既存の .env は変更していません。'));
  console.log(txt('1. Open .env in a local editor. Enter your bot token, server ID, text channel ID and host user ID.',
    '1. .env を手元のエディターで開き、自分のBotトークン、サーバーID、テキストID、ホストIDを入れてください。'));
  console.log(txt('2. Leave OPENAI_API_KEY blank for playback only. The host pays for all AI usage when a key is set.',
    '2. OPENAI_API_KEY が空なら接続テスト専用です。キーを設定すると全員分のAPI料金はホスト負担です。'));
  console.log(txt('3. Run npm run doctor -- --strict, then npm start. See docs/SETUP.md for Discord permissions.',
    '3. npm run doctor -- --strict --lang=ja で確認し、npm start で起動してください。権限設定は docs/ja/SETUP.md を参照してください。'));
  console.log(txt('Keep tokens and .env private. Never paste them in Discord.',
    'キーをDiscordに投稿したり、.env をほかの人と共有したりしないでください。'));
} catch (error) {
  console.error(txt('Could not create .env. Check folder permissions and .env.example.',error.message));
  process.exitCode=1;
}
