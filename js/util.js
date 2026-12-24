export function randomId(length = 16) {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function load(key, fallback = null) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function remove(key) {
  localStorage.removeItem(key);
}

// 取得存好的值；第一次使用時產生並記住
export function remember(key, create) {
  let value = load(key);
  if (!value) {
    value = create();
    save(key, value);
  }
  return value;
}

// 盡量不讓螢幕自動關閉。切到別的分頁會失效，回來時重新申請。
export function keepAwake() {
  const request = () => {
    if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {});
  };
  document.addEventListener('visibilitychange', request);
  request();
}
