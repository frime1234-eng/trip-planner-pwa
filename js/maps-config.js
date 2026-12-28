// js/maps-config.js — 지도 엔진 설정 (Google Maps 한국어 · 도메인 제한 기본 키 + 기기별 임시 키)
//
// 정책
//  · 웹사이트 제한(https://frime1234-eng.github.io/*)이 걸린 배포용 Google Maps 키를 MAPS_CONFIG.googleMapsApiKey 에 기본값으로 고정한다.
//    (새로고침·타 기기에서도 바로 한국어 구글 지도가 열리도록. 키는 공개 클라이언트 번들에 포함되므로 반드시 웹사이트 제한을 건 키만 쓴다.)
//  · 기기별 키는 이 기기의 localStorage(trip_planner_gmaps_key_v1)에 임시 저장해 기본값을 덮어쓸 수 있고,
//    「공유·AI → 지도 엔진 설정」에서 입력·저장·삭제한다. 내보내기(JSON·PDF)·AI 스냅샷에는 들어가지 않는다.
//  · 우선순위: localStorage 값 → MAPS_CONFIG.googleMapsApiKey → 둘 다 비어 있으면 무료 Leaflet(OpenStreetMap) 폴백.
//  · Google Cloud 콘솔에서 키를 웹사이트 제한(https://frime1234-eng.github.io/*)으로 묶어 두는 것을 전제로 한다.

export const GMAPS_KEY_STORAGE_KEY = 'trip_planner_gmaps_key_v1';
export const GOOGLE_MAPS_SITE_RESTRICTION = 'https://frime1234-eng.github.io/*';

export const MAPS_CONFIG = {
  googleMapsApiKey: "AIzaSyACWX7mI7jScJK7EZWEigfP_nppYs8-HU4", // 웹사이트 제한(https://frime1234-eng.github.io/*) 배포용 기본 키 — 기기 localStorage 값이 있으면 그 값이 우선
  mapId: '',            // AdvancedMarkerElement 사용 시 선택 (비어 있으면 DEMO_MAP_ID 사용)
  language: 'ko',
  region: 'KR',
  defaultProvider: 'auto', // 'auto' = 키가 있으면 google, 없으면 leaflet / 'leaflet' = 항상 무료 OSM
};

export function normalizeGoogleMapsApiKey(value) {
  return String(value == null ? '' : value).trim();
}

function readStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (e) { /* 프라이빗 모드·접근 차단 무시 */ }
  return null;
}

/** localStorage 에 저장된 기기별 키 (없으면 '') */
export function getStoredGoogleMapsApiKey() {
  const storage = readStorage();
  if (!storage) return '';
  try {
    return normalizeGoogleMapsApiKey(storage.getItem(GMAPS_KEY_STORAGE_KEY));
  } catch (e) {
    return '';
  }
}

/**
 * 실제 사용할 키. 우선순위: localStorage → MAPS_CONFIG.googleMapsApiKey
 */
export function getGoogleMapsApiKey() {
  const stored = getStoredGoogleMapsApiKey();
  if (stored) return stored;
  return normalizeGoogleMapsApiKey(MAPS_CONFIG.googleMapsApiKey);
}

/** 키 출처: 'local' | 'config' | 'none' */
export function getGoogleMapsKeySource() {
  if (getStoredGoogleMapsApiKey()) return 'local';
  if (normalizeGoogleMapsApiKey(MAPS_CONFIG.googleMapsApiKey)) return 'config';
  return 'none';
}

/**
 * 기기별 키 저장. 빈 값이면 삭제한다.
 * @returns {string} 저장된 키(빈 값이면 '')
 */
export function setGoogleMapsApiKey(value) {
  const key = normalizeGoogleMapsApiKey(value);
  const storage = readStorage();
  if (!key) {
    clearGoogleMapsApiKey();
    return '';
  }
  if (storage) {
    try { storage.setItem(GMAPS_KEY_STORAGE_KEY, key); } catch (e) { /* 저장 실패 무시 */ }
  }
  return key;
}

export function clearGoogleMapsApiKey() {
  const storage = readStorage();
  if (!storage) return;
  try { storage.removeItem(GMAPS_KEY_STORAGE_KEY); } catch (e) { /* ignore */ }
}

export function isGoogleMapsConfigured() {
  return getGoogleMapsApiKey().length > 0;
}

/** 화면 표시용 마스킹 (예: ••••••••1234) — 키 원문은 화면·DOM·로그에 남기지 않는다 */
export function maskGoogleMapsApiKey(key) {
  const k = normalizeGoogleMapsApiKey(key == null ? getGoogleMapsApiKey() : key);
  if (!k) return '';
  if (k.length <= 4) return '••••';
  return `••••••••${k.slice(-4)}`;
}

/**
 * 지도 엔진 선택 기준.
 *  · defaultProvider === 'leaflet' 이면 항상 leaflet
 *  · 'auto' 이면 키가 설정돼 있을 때만 google (키가 없으면 leaflet 폴백)
 */
export function getPreferredMapProvider() {
  if (MAPS_CONFIG.defaultProvider === 'leaflet') return 'leaflet';
  return isGoogleMapsConfigured() ? 'google' : 'leaflet';
}
