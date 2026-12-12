import './listening-plan.js?v=3.0.0';
import {mountPlayer} from './cap-listening-player.mjs?v=3.0.0';

const status = document.getElementById('familySync');
try {
  const volume = new URL(location.href).searchParams.get('round');
  if (!globalThis.capListening.tasks.some(task => task.id === volume)) {
    throw new Error('請從會考讀書室的英聽任務開啟。');
  }
  const source = new URL('../english-listening-practice/' + volume + '.html', location.href);
  const response = await fetch(source);
  if (!response.ok) throw new Error('此回題庫未能載入，請稍後重試。');
  const template = new DOMParser().parseFromString(await response.text(), 'text/html');
  const bank = JSON.parse(template.getElementById('bank-data')?.textContent || 'null');
  if (bank?.volume !== volume || !/^[a-f0-9]{64}$/.test(bank.sourceSha256)
    || !Array.isArray(bank.questions) || bank.questions.length !== 18
    || bank.questions.some(question => !['A', 'B', 'C'].includes(question.answer))) {
    throw new Error('此回題庫格式無法核對。');
  }
  mountPlayer(bank, new URL('audio/', source).href);
} catch (error) {
  status.textContent = error.message;
}
