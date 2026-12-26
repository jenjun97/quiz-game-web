// 大電視畫面：只顯示關主頁送來的內容，影片跟著關主頁播放。聲音一律由關主頁播出，
// 因為瀏覽器規定沒被點過的視窗不能出聲，而關主頁按播放時一定已經點過。
import { createApp, ref } from '../lib/vue.esm-browser.prod.js';
import { Stage } from './stage.js';
import { keepAwake } from './util.js';

const view = ref({ step: 'idle' });
const sync = ref(null);
const lost = ref(false);
let lastHost = Date.now();

const channel = new BroadcastChannel('quiz.screen');
const report = (data) => channel.postMessage({ from: 'screen', ...data });

channel.onmessage = ({ data }) => {
  if (data.from !== 'host') return;
  lastHost = Date.now();
  lost.value = false;
  if (data.view) view.value = data.view;
  if (data.sync) sync.value = data.sync;
};
report({ hello: true });
setInterval(() => {
  report({ alive: true });
  lost.value = Date.now() - lastHost > 5000;
}, 1000);
window.addEventListener('pagehide', () => report({ bye: true }));

keepAwake();

createApp({
  components: { Stage },
  setup: () => ({
    view, sync, lost,
    fullscreen: () => document.documentElement.requestFullscreen?.().catch(() => {}),
  }),
}).mount('#app');
