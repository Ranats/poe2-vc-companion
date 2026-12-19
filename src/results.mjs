import {escapeMarkdown} from 'discord.js';
import {redact} from './privacy.mjs';

// An ephemeral copy of the tool answer. No raw prompt, voice transcript,
// image or cross-speaker lookup is retained for /poe last.
export function resultSummary({text='',links=[],files=[],visual=''}) {
  const plain=value=>escapeMarkdown(redact(value).replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/@/g,'＠'));
  const refs=[...links.map(link=>'<'+link+'>'), ...files.map(file=>'資料 '+plain(file))];
  const answer=plain(text);
  let body='**直近の攻略回答**'+(visual?'　'+plain(visual):'')+'\n'+(answer.length>1050?answer.slice(0,1049)+'…':answer);
  for (const ref of refs) {
    if (body.length+ref.length>1880) {body+='\n（長い出典を一部省略）';continue;}
    body+='\n'+ref;
  }
  return body.slice(0,1950);
}
