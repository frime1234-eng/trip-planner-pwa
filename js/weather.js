// js/weather.js — 전 세계 날씨 연동 (Open-Meteo · API 키·가입 없음 · timezone=auto)
//
// 정책 (v1.6.0)
//  · 발리뿐 아니라 어느 나라/도시 일정이든 그날 첫 유효 좌표 장소를 기준으로 자동 조회한다.
//  · 예보는 최대 16일. 범위 밖이면 허위 예보를 만들지 않고 "예보 범위 밖(출발 약 16일 전부터 자동 표시)"으로 솔직하게 표시한다.
//  · 좌표·응답은 localStorage 에 3시간 TTL 로 캐시해 불필요한 호출을 줄인다.
//  · 서비스 워커는 api.open-meteo.com 응답을 캐시하지 않는다(교차 출처 + NO_CACHE_HOSTS).
//  · CC BY 4.0 출처 표기: "Weather data by Open-Meteo.com"
//  · 실패·오프라인은 앱을 막지 않는다(조용히 안내 문구만 표시).

export const WEATHER_API_HOST = 'api.open-meteo.com';
export const WEATHER_API_BASE = 'https://api.open-meteo.com/v1/forecast';
export const WEATHER_DAILY_FIELDS = Object.freeze([
  'weather_code', 'temperature_2m_max', 'temperature_2m_min',
  'precipitation_probability_max', 'precipitation_sum',
]);
export const WEATHER_CACHE_KEY = 'trip_weather_cache_v1';
export const WEATHER_TTL_MS = 3 * 60 * 60 * 1000; // 3시간
export const WEATHER_RETRY_MS = 5 * 60 * 1000;    // 실패 후 재시도 간격(메모리)
export const WEATHER_FORECAST_DAYS = 16;
export const WEATHER_ATTRIBUTION = 'Weather data by Open-Meteo.com';
export const WEATHER_OUT_OF_RANGE_TEXT = '예보 범위 밖(출발 약 16일 전부터 자동 표시)';
export const WEATHER_MAX_CACHE_ENTRIES = 40;

const memCache = new Map();   // 좌표키 → { fetchedAt, data } (localStorage 불가 환경 폴백)
const failedAt = new Map();   // 좌표키 → 실패 시각(ms) — 같은 렌더에서 호출 폭주 방지
const inFlight = new Map();   // 좌표키 → 진행 중 Promise

// ---------- 내부 도우미 ----------

const numOrNull = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function getStorage(storage) {
  if (storage) return storage;
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; }
}

function resolveNow(now) {
  if (typeof now === 'function') return now();
  return typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
}

function readAll(storage) {
  const st = getStorage(storage);
  if (st) {
    try {
      const parsed = JSON.parse(st.getItem(WEATHER_CACHE_KEY) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (e) { /* 손상된 캐시 무시 */ }
  }
  const out = {};
  for (const [k, v] of memCache.entries()) out[k] = v;
  return out;
}

function readEntry(key, storage) {
  const all = readAll(storage);
  return all[key] || null;
}

function writeEntry(key, entry, storage) {
  memCache.set(key, entry);
  const st = getStorage(storage);
  if (!st) return;
  try {
    let all = {};
    try {
      const parsed = JSON.parse(st.getItem(WEATHER_CACHE_KEY) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) all = parsed;
    } catch (e) { all = {}; }
    all[key] = entry;
    const keys = Object.keys(all);
    if (keys.length > WEATHER_MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => Number(all[a] && all[a].fetchedAt) - Number(all[b] && all[b].fetchedAt));
      for (const k of keys.slice(0, keys.length - WEATHER_MAX_CACHE_ENTRIES)) delete all[k];
    }
    st.setItem(WEATHER_CACHE_KEY, JSON.stringify(all));
  } catch (e) { /* 저장 공간 부족·프라이버시 모드 무시 */ }
}

// ---------- 좌표·URL ----------

export function coordCacheKey(lat, lng) {
  return `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;
}

export function buildWeatherUrl(lat, lng, { forecastDays = WEATHER_FORECAST_DAYS } = {}) {
  const params = new URLSearchParams({
    latitude: String(Number(lat).toFixed(4)),
    longitude: String(Number(lng).toFixed(4)),
    daily: WEATHER_DAILY_FIELDS.join(','),
    timezone: 'auto',
    forecast_days: String(Math.max(1, Math.min(WEATHER_FORECAST_DAYS, Number(forecastDays) || WEATHER_FORECAST_DAYS))),
  });
  return `${WEATHER_API_BASE}?${params.toString()}`;
}

// ---------- 응답 파싱 ----------

export function parseWeatherResponse(json) {
  const daily = json && json.daily;
  const timezone = json && typeof json.timezone === 'string' ? json.timezone : '';
  if (!daily || !Array.isArray(daily.time)) return { timezone, days: [] };
  const days = [];
  for (let i = 0; i < daily.time.length; i += 1) {
    const date = daily.time[i];
    if (!date) continue;
    days.push({
      date: String(date),
      code: numOrNull(daily.weather_code ? daily.weather_code[i] : null),
      tMax: numOrNull(daily.temperature_2m_max ? daily.temperature_2m_max[i] : null),
      tMin: numOrNull(daily.temperature_2m_min ? daily.temperature_2m_min[i] : null),
      precipProb: numOrNull(daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null),
      precipSum: numOrNull(daily.precipitation_sum ? daily.precipitation_sum[i] : null),
    });
  }
  return { timezone, days };
}

// ---------- WMO 날씨 코드 ----------

// [아이콘, 한국어 설명, 비 여부]
const WMO = Object.freeze({
  0: ['☀️', '맑음', false],
  1: ['🌤️', '대체로 맑음', false],
  2: ['⛅', '구름 조금', false],
  3: ['☁️', '흐림', false],
  45: ['🌫️', '안개', false],
  48: ['🌫️', '짙은 안개', false],
  51: ['🌦️', '약한 이슬비', true],
  53: ['🌦️', '이슬비', true],
  55: ['🌧️', '강한 이슬비', true],
  56: ['🌧️', '어는 이슬비', true],
  57: ['🌧️', '강한 어는 이슬비', true],
  61: ['🌧️', '약한 비', true],
  63: ['🌧️', '비', true],
  65: ['🌧️', '강한 비', true],
  66: ['🌧️', '어는 비', true],
  67: ['🌧️', '강한 어는 비', true],
  71: ['🌨️', '약한 눈', true],
  73: ['🌨️', '눈', true],
  75: ['🌨️', '강한 눈', true],
  77: ['🌨️', '눈 알갱이', true],
  80: ['🌦️', '약한 소나기', true],
  81: ['🌦️', '소나기', true],
  82: ['⛈️', '강한 소나기', true],
  85: ['🌨️', '소낙눈', true],
  86: ['🌨️', '강한 소낙눈', true],
  95: ['⛈️', '뇌우', true],
  96: ['⛈️', '우박 동반 뇌우', true],
  99: ['⛈️', '강한 우박 동반 뇌우', true],
});

export function wmoInfo(code) {
  const c = Number(code);
  const hit = WMO[c];
  if (hit) return { code: c, icon: hit[0], label: hit[1], rain: hit[2] };
  return { code: Number.isFinite(c) ? c : null, icon: '🌡️', label: '날씨 정보 없음', rain: false };
}

/** 강수확률이 높거나(≥50%) 비·눈 코드면 '비 가능'으로 본다 */
export function isRainLikely(forecast) {
  if (!forecast) return false;
  const prob = Number(forecast.precipProb);
  if (Number.isFinite(prob) && prob >= 50) return true;
  return wmoInfo(forecast.code).rain;
}

function fmtNum(v) {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return String(Math.round(n * 10) / 10);
}

/** '최저 24.5℃ · 최고 31℃ · 강수 60% · 3.2mm' */
export function formatForecastLine(fc) {
  if (!fc) return '';
  const tmin = fmtNum(fc.tMin);
  const tmax = fmtNum(fc.tMax);
  const prob = fc.precipProb != null && Number.isFinite(Number(fc.precipProb)) ? Math.round(Number(fc.precipProb)) : null;
  const sum = fmtNum(fc.precipSum);
  const bits = [
    `최저 ${tmin != null ? `${tmin}℃` : '—'}`,
    `최고 ${tmax != null ? `${tmax}℃` : '—'}`,
    `강수 ${prob != null ? `${prob}%` : '—'}`,
  ];
  if (sum != null) bits.push(`${sum}mm`);
  return bits.join(' · ');
}

export function describeForecast(fc) {
  const info = wmoInfo(fc ? fc.code : null);
  return { icon: info.icon, label: info.label, line: formatForecastLine(fc), rain: isRainLikely(fc) };
}

// ---------- 캐시 조회(동기) ----------

export function isRecentWeatherFailure(lat, lng, now = Date.now()) {
  const t = resolveNow(now);
  const f = failedAt.get(coordCacheKey(lat, lng));
  return f != null && t - f < WEATHER_RETRY_MS;
}

function evaluateEntry(entry, date) {
  const days = (entry.data && entry.data.days) || [];
  const fc = days.find((d) => d.date === date);
  if (fc) return { status: 'ok', forecast: fc, fetchedAt: entry.fetchedAt, timezone: entry.data.timezone || '' };
  if (!days.length) return { status: 'error' };
  const first = days[0].date;
  const last = days[days.length - 1].date;
  const range = { rangeStart: first, rangeEnd: last, fetchedAt: entry.fetchedAt };
  if (date < first) return { status: 'out-of-range', reason: 'past', ...range };
  return { status: 'out-of-range', reason: 'future', ...range };
}

/**
 * 캐시된 예보를 동기로 조회한다(렌더용). 캐시가 없으면 ensureWeather 로 받아온 뒤 다시 렌더한다.
 * @returns {{status:'no-coord'}|{status:'loading',stale?:boolean}|{status:'error'}|{status:'ok',forecast:object,fetchedAt:number}|{status:'out-of-range',reason:'past'|'future',rangeStart:string,rangeEnd:string,fetchedAt:number}}
 */
export function lookupForecastSync({ lat, lng, date, now = Date.now, storage } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !date) return { status: 'no-coord' };
  const t = resolveNow(now);
  const key = coordCacheKey(lat, lng);
  const entry = readEntry(key, storage);
  const fresh = !!(entry && entry.data && t - Number(entry.fetchedAt || 0) < WEATHER_TTL_MS);
  if (!fresh) {
    if (isRecentWeatherFailure(lat, lng, t)) return { status: 'error' };
    return { status: 'loading', ...(entry ? { stale: true } : {}) };
  }
  return evaluateEntry(entry, date);
}

// ---------- 네트워크 조회 + 캐시(TTL 3시간) ----------

export async function ensureWeather({ lat, lng, fetchImpl, now = Date.now, storage, force = false } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, fetched: false, code: 'no-coords', error: '좌표가 없어 날씨를 불러올 수 없어요.' };
  }
  const fetchFn = fetchImpl !== undefined ? fetchImpl : (typeof fetch === 'function' ? fetch : null);
  const t0 = resolveNow(now);
  const key = coordCacheKey(lat, lng);
  const entry = readEntry(key, storage);
  if (!force && entry && entry.data && t0 - Number(entry.fetchedAt || 0) < WEATHER_TTL_MS) {
    return { ok: true, fetched: false, cached: true };
  }
  if (!force && isRecentWeatherFailure(lat, lng, t0)) {
    return { ok: false, fetched: false, skipped: true, error: '최근 조회 실패 — 잠시 후 다시 시도합니다.' };
  }
  if (inFlight.has(key)) return inFlight.get(key);
  if (typeof fetchFn !== 'function') {
    failedAt.set(key, t0);
    return { ok: false, fetched: false, error: '이 환경에서는 날씨를 불러올 수 없어요.' };
  }
  const p = (async () => {
    try {
      const res = await fetchFn(buildWeatherUrl(lat, lng), { headers: { Accept: 'application/json' } });
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`);
      const json = await res.json();
      const data = parseWeatherResponse(json);
      if (!data.days.length) throw new Error('빈 예보 응답');
      const fetchedAt = resolveNow(now);
      writeEntry(key, { fetchedAt, data }, storage);
      failedAt.delete(key);
      return { ok: true, fetched: true, data };
    } catch (e) {
      failedAt.set(key, resolveNow(now));
      return { ok: false, fetched: false, error: `날씨를 불러오지 못했어요: ${e && e.message ? e.message : e}` };
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, p);
  return p;
}

/** 테스트용: 메모리 캐시·실패 기록·진행 중 요청 초기화 (localStorage 캐시는 그대로) */
export function resetWeatherMemoForTest() {
  memCache.clear();
  failedAt.clear();
  inFlight.clear();
}

export { WEATHER_API_HOST as WEATHER_HOST };
