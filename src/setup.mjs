import {createSettings} from './settings.mjs';

try {
  console.log(createSettings() ? '.env を作成しました。' : '既存の .env は変更していません。');
  console.log('1. .env を手元のエディターで開き、自分のBotトークン、サーバーID、テキストID、ホストIDを入れてください。');
  console.log('2. OPENAI_API_KEY が空なら接続テスト専用です。AIを使うときだけ自分のキーを設定してください。');
  console.log('3. npm run doctor -- --strict で確認し、npm start で起動してください。');
  console.log('キーをDiscordに投稿したり、.env をほかの人と共有したりしないでください。');
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
