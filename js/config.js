// 連線設定。PeerJS 沒有指定伺服器時，會使用它的免費公用配對伺服器。
export const peerOptions = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};

// 玩家頁的網址。關主頁在自己電腦上執行時，手機打不開電腦裡的網頁，QR code 就改用這個網址。
export const playerPage = 'https://jenjun97.github.io/quiz-game-web/';

// 時間單位都是毫秒
export const timing = {
  ping: 2000,          // 手機每隔多久跟關主確認一次連線
  dead: 6000,          // 多久沒回應就算離線
  signalTimeout: 10000, // 多久連不到配對伺服器就算失敗
  directTimeout: 15000, // 多久直連不到關主電腦就算失敗
  retryMax: 3000,      // 重試的最長間隔
  buzz: 200,           // 連按時最快多久送出一次
  countdown: 3,        // 準備搶答的倒數秒數
};
