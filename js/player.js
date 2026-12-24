import { createApp, reactive, ref, computed, watch } from '../lib/vue.esm-browser.prod.js';
import { createPlayerNet, createBuzzer } from './player-net.js';
import { randomId, load, save, remember, keepAwake } from './util.js';

const room = new URLSearchParams(location.search).get('room');
const pid = remember('quiz.pid', () => randomId(20));

const status = ref(room ? 'connecting' : 'noroom');
const me = reactive({
  stage: null, joined: false, removed: false, name: '', score: 0, rank: null, label: '', wrong: false, round: '',
});
const input = ref(load('quiz.name', '')); // 上次用的名字，再加入或換場次時不用重打
const error = ref('');
const pressed = ref(false);
const leaveDialog = () => document.getElementById('leave');

const NOTICES = {
  noroom: '請掃描關主畫面上的 QR code 加入',
  connecting: '正在連線',
  waiting: '等待關主連線',
  blocked: '連不到關主的電腦，請改連現場的 Wi-Fi',
  nonet: '手機目前連不上網路，正在重試',
  replaced: '這個遊戲已經在另一個分頁開啟',
};

const page = computed(() => {
  if (status.value === 'replaced') return 'notice';
  if (me.joined) return me.stage === 'result' ? 'result' : 'pad'; // 斷線時留在原畫面，下方顯示提示
  if (status.value !== 'online' || me.stage !== 'play') return 'notice';
  return me.removed ? 'removed' : 'join';
});
const notice = computed(() => {
  if (status.value !== 'online') return NOTICES[status.value];
  return { closed: '遊戲尚未開始，請稍候', result: '遊戲已經結束' }[me.stage] ?? NOTICES.connecting;
});

let net = { send() {} };
if (room) {
  net = createPlayerNet({
    room,
    pid,
    onStatus: (s) => { status.value = s; },
    onMessage(msg) {
      if (msg.t === 'refused') error.value = msg.reason;
      else if (msg.t === 'removed') me.removed = true;
      else if (msg.t === 'state') {
        if (msg.joined && !me.joined) {
          save('quiz.name', msg.name);
          input.value = msg.name;
          error.value = '';
          me.removed = false;
        }
        if (msg.stage !== 'play') me.removed = false;
        Object.assign(me, msg);
      }
    },
  });
  keepAwake();
}
watch(page, (p) => { if (p !== 'pad') leaveDialog().close(); });

const buzz = createBuzzer((msg) => net.send(msg));

createApp({
  setup: () => ({
    status, me, input, error, pressed, page, notice,
    join() {
      error.value = '';
      net.send({ t: 'join', name: input.value });
    },
    press() {
      pressed.value = true;
      navigator.vibrate?.(30);
      buzz(me.round);
    },
    release() { pressed.value = false; },
    askLeave: () => leaveDialog().showModal(),
    leave: () => net.send({ t: 'leave' }),
  }),
}).mount('#app');
