// js/gmaps.js — Google Maps JavaScript API(한국어·region=KR) 동적 로더 + 지도/번호 핀/동선/InfoWindow
//                + Places API (New) 2단계 비용 절감형 검색(Text Search → 클릭 시 Place Details)
//
// 정책 (v1.5.0 — Google Maps 한국어 전용 · Leaflet/OpenStreetMap 제거)
//  · 로더는 공식 callback=__tpGmapsInit 방식(loading=async 미사용): 콜백이 호출되면
//    window.google.maps.Map 이 초기화 완료된 상태이므로 importLibrary('maps') 를 기다리지 않는다.
//  · 키가 없거나 로드·인증(gm_authFailure) 실패 시 예외를 밖으로 던지지 않고 결과로 알려 준다 →
//    app.js 가 정확한 이유(code)를 보여 주고 오프라인 순서도(SVG) + 「🔄 Google 지도 다시 연결」로 대체한다.
//  · 지도 스크립트는 중복 로드하지 않는다(같은 키로 로딩 중이면 같은 Promise 재사용).
//  · Places API (New) 는 2단계:
//      1) Text Search(검색 버튼/Enter 로만): 가벼운 필드만 요청(displayName·formattedAddress·location·
//         rating·userRatingCount·primaryTypeDisplayName·googleMapsURI + id).
//      2) Place Details(결과 카드의 「상세 보기」를 누를 때만): regularOpeningHours·nationalPhoneNumber·
//         internationalPhoneNumber·websiteUri + 대표 사진 1장(photos[0].name → media 1회).
//  · 검색 결과·상세는 메모리/localStorage 에 캐시해 같은 질의로 다시 과금되지 않게 한다.
//  · 외부 Google Maps·Places 응답은 서비스 워커가 캐시하지 않는다(sw.js 교차 출처 통과 + NO_CACHE_HOSTS).

import { MAPS_CONFIG, getGoogleMapsApiKey } from './maps-config.js';
import { googleMapsSearchUrl, klookSearchUrl } from './map.js';

export const GOOGLE_MAPS_SCRIPT_ID = 'google-maps-js-sdk';
export const GOOGLE_MAPS_SCRIPT_BASE = 'https://maps.googleapis.com/maps/api/js';
export const DEMO_MAP_ID = 'DEMO_MAP_ID';

export const PLACES_API_BASE = 'https://places.googleapis.com/v1';
export const PLACES_TEXT_SEARCH_URL = `${PLACES_API_BASE}/places:searchText`;
export const PLACES_DETAILS_URL_BASE = `${PLACES_API_BASE}/places/`;
export const PLACES_PHOTO_URL_BASE = `${PLACES_API_BASE}/`;

// 1단계(검색 목록) — 가벼운 필드만 (비용 절감). id 는 2단계 상세 조회의 열쇠라 함께 받는다.
export const PLACES_SEARCH_FIELDS = Object.freeze([
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.primaryTypeDisplayName',
  'places.googleMapsUri',
]);
export const PLACES_SEARCH_FIELD_MASK = PLACES_SEARCH_FIELDS.join(',');

// 2단계(사용자가 「상세 보기」를 누를 때만) — 영업시간·전화번호·웹사이트·대표 사진 1장.
export const PLACES_DETAIL_FIELDS = Object.freeze([
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'regularOpeningHours',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'websiteUri',
  'googleMapsUri',
  'photos.name',
  'photos.widthPx',
  'photos.heightPx',
]);
export const PLACES_DETAIL_FIELD_MASK = PLACES_DETAIL_FIELDS.join(',');

// v1.7.0: 지도 POI 아이콘 클릭 → 장소 상세 시트 「개요」 탭 필드.
// Enterprise SKU 까지만 요청한다 — reviews(Enterprise + Atmosphere)는 절대 포함하지 않는다!
// (photos 참조 목록은 추가 과금 없이 받아 두어 사진 탭 개수 배지에만 쓰고, 사진 탭을 누를 때만 이미지를 불러온다)
export const PLACES_OVERVIEW_FIELDS = Object.freeze([
  'id',
  'displayName',
  'formattedAddress',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'websiteUri',
  'regularOpeningHours',
  'currentOpeningHours',
  'rating',
  'userRatingCount',
  'priceLevel',
  'priceRange',
  'googleMapsUri',
  'primaryTypeDisplayName',
  'location',
  'photos',
]);
export const PLACES_OVERVIEW_FIELD_MASK = PLACES_OVERVIEW_FIELDS.join(',');

// v1.7.0: 「리뷰」 탭을 눌렀을 때만 호출 — Enterprise + Atmosphere SKU (id · reviews · reviewSummary)
export const PLACES_REVIEW_FIELDS = Object.freeze(['id', 'reviews', 'reviewSummary']);
export const PLACES_REVIEW_FIELD_MASK = PLACES_REVIEW_FIELDS.join(',');

export const POI_MAX_REVIEWS = 5;
export const POI_MAX_PHOTOS = 10;
export const PLACE_PHOTO_MAX_WIDTH_PX = 800;

export const GOOGLE_MAPS_INIT_CALLBACK = '__tpGmapsInit';
export const GOOGLE_AUTH_FAILURE_MESSAGE =
  'Google Maps 키 인증에 실패했어요. 키의 웹사이트 제한(https://frime1234-eng.github.io/*)과 결제 계정 등록을 확인하세요. 지금은 오프라인 순서도로 표시합니다.';
export const GOOGLE_LOAD_ERROR_MESSAGE =
  'Google Maps를 불러오지 못했어요. 네트워크를 확인하거나 잠시 뒤 「🔄 Google 지도 다시 연결」을 누르세요. 지금은 오프라인 순서도로 표시합니다.';
export const GOOGLE_TIMEOUT_MESSAGE =
  'Google Maps 응답이 없어 시간 초과했어요. 잠시 뒤 「🔄 Google 지도 다시 연결」을 눌러 다시 시도하세요. 지금은 오프라인 순서도로 표시합니다.';
export const GOOGLE_CALLBACK_MISSING_MESSAGE =
  'Google Maps 초기화 콜백(__tpGmapsInit)이 호출되지 않았어요. 잠시 뒤 「🔄 Google 지도 다시 연결」을 눌러 다시 시도하세요. 지금은 오프라인 순서도로 표시합니다.';

const GOOGLE_SEARCH_CACHE_KEY = 'trip_google_places_search_cache_v1';
const GOOGLE_DETAIL_CACHE_KEY = 'trip_google_place_details_cache_v1';
const CACHE_LIMIT = 40;
const memCache = new Map();

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function readCache(key) {
  if (memCache.has(key)) return memCache.get(key);
  let obj = {};
  try {
    if (typeof localStorage !== 'undefined' && localStorage) obj = JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch (e) { obj = {}; }
  memCache.set(key, obj);
  return obj;
}

function writeCache(key, obj) {
  // 캐시가 무한정 커지지 않게 최근 항목만 남긴다
  const keys = Object.keys(obj);
  if (keys.length > CACHE_LIMIT) {
    for (const k of keys.slice(0, keys.length - CACHE_LIMIT)) delete obj[k];
  }
  memCache.set(key, obj);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.setItem(key, JSON.stringify(obj));
  } catch (e) { /* 저장 공간 부족·프라이빗 모드 무시 */ }
}

export function clearGooglePlacesCache() {
  memCache.delete(GOOGLE_SEARCH_CACHE_KEY);
  memCache.delete(GOOGLE_DETAIL_CACHE_KEY);
  overviewMemCache.clear();
  reviewsMemCache.clear();
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem(GOOGLE_SEARCH_CACHE_KEY);
      localStorage.removeItem(GOOGLE_DETAIL_CACHE_KEY);
    }
  } catch (e) { /* ignore */ }
}

// v1.7.0: POI 상세 시트(개요·리뷰)는 placeId 별 메모리 캐시만 사용한다(localStorage 에 남기지 않음)
const overviewMemCache = new Map();
const reviewsMemCache = new Map();

// ---------- 1) 스크립트 URL · 동적 로더 ----------

/**
 * Google Maps JavaScript API 로더 URL (공식 callback 방식 · loading=async 미사용).
 * 예: https://maps.googleapis.com/maps/api/js?key=...&language=ko&region=KR&callback=__tpGmapsInit&v=weekly
 * callback 옵션을 null/false 로 주면 callback 파라미터 없이 만든다.
 * (키는 파라미터로만 전달하며 로그·문자열 메시지에 남기지 않는다)
 */
export function buildGoogleMapsScriptUrl(apiKey, { language, region, callback = GOOGLE_MAPS_INIT_CALLBACK } = {}) {
  const key = String(apiKey || '').trim();
  const params = new URLSearchParams();
  params.set('key', key);
  params.set('language', language || MAPS_CONFIG.language || 'ko');
  params.set('region', region || MAPS_CONFIG.region || 'KR');
  if (callback) params.set('callback', String(callback));
  params.set('v', 'weekly');
  return `${GOOGLE_MAPS_SCRIPT_BASE}?${params.toString()}`;
}

let loaderState = { key: '', status: 'idle', error: '', code: '' }; // idle | loading | ready | error
let loadPromise = null;
let loadSeq = 0; // 로드 세대 — reset/새 로드가 있으면 이전 로드의 늦은 완료(타이머·onerror)는 무시한다
let authFailedFor = ''; // gm_authFailure 로 실패한 키 (다른 키로 다시 시도하면 해제)
let finishPending = null;
let libraryState = { maps: null, marker: null };
const failureListeners = new Set();

function removeScriptEl() {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(GOOGLE_MAPS_SCRIPT_ID);
  if (el && el.parentNode) el.parentNode.removeChild(el);
}

function removeInitCallback() {
  if (typeof window === 'undefined') return;
  try { delete window[GOOGLE_MAPS_INIT_CALLBACK]; } catch (e) { try { window[GOOGLE_MAPS_INIT_CALLBACK] = undefined; } catch (e2) { /* ignore */ } }
}

function emitLateFailure(message, code) {
  for (const fn of failureListeners) {
    try { fn({ message, code }); } catch (e) { /* listener 오류 무시 */ }
  }
}

/**
 * gm_authFailure 전역 훅 — 키 제한(웹사이트·API 제한)/결제 미등록 등 인증 오류를 즉시 감지한다.
 * 로드 중이면 로더 Promise 를 auth-failure 로 끝내고, 이미 로드된 뒤(지연 오류)면 구독자(app.js)에게 알린다.
 */
export function handleGoogleAuthFailure() {
  const key = loaderState.key || getGoogleMapsApiKey();
  authFailedFor = key;
  const message = GOOGLE_AUTH_FAILURE_MESSAGE;
  const hadPending = !!finishPending;
  loaderState = { key, status: 'error', error: message, code: 'auth-failure' };
  loadPromise = null;
  removeScriptEl();
  removeInitCallback();
  if (hadPending) {
    const finish = finishPending;
    finishPending = null;
    finish({ ok: false, code: 'auth-failure', error: message });
  } else {
    emitLateFailure(message, 'auth-failure');
  }
}

function installAuthFailureHook() {
  if (typeof window === 'undefined') return;
  window.gm_authFailure = () => handleGoogleAuthFailure();
}

/** 지연 인증 오류(이미 로드된 뒤 gm_authFailure) 구독 */
export function onGoogleMapsError(listener) {
  if (typeof listener !== 'function') return () => {};
  failureListeners.add(listener);
  return () => failureListeners.delete(listener);
}

export function getGoogleMapsLoaderState() {
  return { ...loaderState, authFailed: !!authFailedFor && authFailedFor === loaderState.key };
}

export function isGoogleMapsReady() {
  return typeof window !== 'undefined'
    && !!window.google && !!window.google.maps
    && loaderState.status === 'ready';
}

const LIBRARY_IMPORT_TIMEOUT_MS = 1500;

/** importLibrary(name) 을 시간 제한과 함께 호출 — 실패·지연·미지원이면 null 을 돌려준다(예외 없음) */
function importLibrarySafe(g, name, timeoutMs = LIBRARY_IMPORT_TIMEOUT_MS) {
  if (!g || !g.maps || typeof g.maps.importLibrary !== 'function') return Promise.resolve(null);
  let timer = null;
  try {
    const call = Promise.resolve(g.maps.importLibrary(name)).catch(() => null);
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    return Promise.race([call, timeout]).then((lib) => {
      if (timer) clearTimeout(timer);
      return lib || null;
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    return Promise.resolve(null);
  }
}

/** 전역 window.google.maps.Map 이 준비됐는가 (callback 호출 직후의 결정론적 기준) */
function hasMapsGlobal() {
  return typeof window !== 'undefined' && !!window.google && !!window.google.maps
    && typeof window.google.maps.Map === 'function';
}

/**
 * v1.5.0: callback=__tpGmapsInit 이 호출되면 Google 이 window.google.maps.Map 을
 * 100% 초기화 완료한 상태다. importLibrary('maps') 를 기다리지 않고 전역 google.maps 를 바로 쓴다.
 * (mapId 로 AdvancedMarkerElement 가 필요할 때만 marker 라이브러리를 짧게 확인 — 실패해도 지도는 동작)
 */
async function waitForLibraries() {
  const g = typeof window !== 'undefined' ? window.google : null;
  if (!g || !g.maps) throw new Error('maps-missing');
  if (typeof g.maps.Map !== 'function') throw new Error('maps-library-missing');
  let markerLib = null;
  if (getConfiguredMapId() && typeof g.maps.importLibrary === 'function') {
    markerLib = await importLibrarySafe(g, 'marker');
  }
  libraryState = { maps: g.maps, marker: markerLib };
  return libraryState;
}

/**
 * Google Maps JS API 동적 로드 (중복 로드 방지 · 실패 시 결과 객체로 알림).
 * @param {string} apiKey
 * @param {{language?:string, region?:string, timeoutMs?:number}} options
 * @returns {Promise<{ok:boolean, code?:string, error?:string}>}
 */
export function loadGoogleMaps(apiKey, options = {}) {
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!key) {
    return Promise.resolve({ ok: false, code: 'no-key', error: 'Google Maps API 키가 설정되지 않았어요.' });
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ ok: false, code: 'no-window', error: GOOGLE_LOAD_ERROR_MESSAGE });
  }
  // 다른 키로 다시 시도하는 경우에만 이전 인증 실패를 해제한다
  if (authFailedFor && authFailedFor !== key) authFailedFor = '';
  if (loaderState.status === 'ready' && loaderState.key === key && isGoogleMapsReady() && !authFailedFor) {
    return Promise.resolve({ ok: true });
  }
  if (loaderState.status === 'loading' && loaderState.key === key && loadPromise) {
    return loadPromise;
  }
  if (authFailedFor === key) {
    return Promise.resolve({ ok: false, code: 'auth-failure', error: GOOGLE_AUTH_FAILURE_MESSAGE });
  }

  // 같은 키의 이전 스크립트/실패 흔적 정리
  removeScriptEl();
  removeInitCallback();
  if (window.google && loaderState.key && loaderState.key !== key) {
    try { delete window.google; } catch (e) { window.google = undefined; }
  }
  libraryState = { maps: null, marker: null };
  installAuthFailureHook();

  loaderState = { key, status: 'loading', error: '', code: '' };
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 12000);
  const callbackMissingMs = Math.max(200, Math.min(Number(options.callbackTimeoutMs) || 6000, timeoutMs));

  const promise = new Promise((resolve) => {
    let settled = false;
    let callbackTimer = null;
    const mySeq = ++loadSeq;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (callbackTimer) clearTimeout(callbackTimer);
      if (finishPending === done) finishPending = null;
      if (typeof window !== 'undefined' && window[GOOGLE_MAPS_INIT_CALLBACK] === onInit) removeInitCallback();
      if (mySeq !== loadSeq) {
        // 그사이 resetGoogleMapsLoader() 또는 새 키 로드가 시작됨 — 지난 요청 결과로 현재 상태를 덮지 않는다
        resolve({ ok: false, code: 'superseded', error: '' });
        return;
      }
      if (result.ok) {
        loaderState = { key, status: 'ready', error: '', code: '' };
      } else {
        loaderState = { key, status: 'error', error: result.error || GOOGLE_LOAD_ERROR_MESSAGE, code: result.code || 'load-error' };
        loadPromise = null;
        removeScriptEl();
      }
      resolve(result);
    };

    // Google 스크립트가 초기화를 끝내면 callback=__tpGmapsInit 으로 이 함수를 호출한다.
    const onInit = async () => {
      if (settled) return;
      if (authFailedFor === key) return done({ ok: false, code: 'auth-failure', error: GOOGLE_AUTH_FAILURE_MESSAGE });
      try {
        const libs = await waitForLibraries();
        if (authFailedFor === key) return done({ ok: false, code: 'auth-failure', error: GOOGLE_AUTH_FAILURE_MESSAGE });
        if (!(libs && libs.maps && typeof libs.maps.Map === 'function')) throw new Error('maps-library-missing');
        libraryState = libs;
        done({ ok: true });
      } catch (e) {
        done({ ok: false, code: 'load-error', error: GOOGLE_LOAD_ERROR_MESSAGE });
      }
    };

    const timer = setTimeout(() => {
      done({ ok: false, code: 'timeout', error: GOOGLE_TIMEOUT_MESSAGE });
    }, timeoutMs);
    finishPending = done;
    window[GOOGLE_MAPS_INIT_CALLBACK] = onInit;

    const script = document.createElement('script');
    script.id = GOOGLE_MAPS_SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.setAttribute('data-provider', 'google-maps-ko');
    script.src = buildGoogleMapsScriptUrl(key, { language: options.language, region: options.region });
    script.onload = () => {
      if (settled) return;
      if (authFailedFor === key) return done({ ok: false, code: 'auth-failure', error: GOOGLE_AUTH_FAILURE_MESSAGE });
      // Google 은 스크립트 평가 중에 callback(__tpGmapsInit)을 호출한다 — 이미 지도 API 가 준비됐으면 바로 완료.
      if (hasMapsGlobal()) { onInit(); return; }
      // 스크립트는 로드됐지만 아직 콜백이 오지 않았다 — 잠깐 기다린 뒤 callback-missing 으로 알린다.
      callbackTimer = setTimeout(() => {
        if (settled) return;
        if (hasMapsGlobal()) { onInit(); return; }
        done({ ok: false, code: 'callback-missing', error: GOOGLE_CALLBACK_MISSING_MESSAGE });
      }, callbackMissingMs);
    };
    script.onerror = () => done({ ok: false, code: 'network-error', error: GOOGLE_LOAD_ERROR_MESSAGE });
    (document.head || document.documentElement).appendChild(script);
  });

  loadPromise = promise;
  return promise;
}

/** 로더 상태 만 초기화(오류 구독자는 유지) — 키를 다시 저장해 재시도할 때 사용 */
export function resetGoogleMapsLoader() {
  loadSeq += 1; // 진행 중이던 로드의 늦은 완료 무시
  removeScriptEl();
  removeInitCallback();
  loaderState = { key: '', status: 'idle', error: '', code: '' };
  loadPromise = null;
  authFailedFor = '';
  finishPending = null;
  libraryState = { maps: null, marker: null };
}

/** 테스트용: 로더 상태와 구독자까지 초기화 */
export function __resetGoogleMapsLoaderForTest() {
  resetGoogleMapsLoader();
  failureListeners.clear();
}

// ---------- 2) Places API (New) — 2단계 검색 ----------

/**
 * v1.8.0: 지도 뷰포트 경계({ south, west, north, east }) → Places API (New) Text Search 의
 * locationRestriction.rectangle. 값이 모두 유효하고 범위가 맞을 때만 객체를 만들고 아니면 null.
 * (locationRestriction 이 있으면 locationBias 는 같이 보내지 않는다 — 두 필터를 함께 넣으면 API 오류)
 */
export function buildLocationRestriction(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const south = Number(bounds.south);
  const west = Number(bounds.west);
  const north = Number(bounds.north);
  const east = Number(bounds.east);
  if (![south, west, north, east].every((n) => Number.isFinite(n))) return null;
  if (south < -90 || north > 90 || west < -180 || east > 180) return null;
  if (south >= north || west >= east) return null;
  return {
    rectangle: {
      low: { latitude: south, longitude: west },
      high: { latitude: north, longitude: east },
    },
  };
}

/**
 * 1단계: Text Search (New) 요청 — 가벼운 필드만.
 * POST https://places.googleapis.com/v1/places:searchText
 * X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress,places.location,
 *                   places.rating,places.userRatingCount,places.primaryTypeDisplayName,places.googleMapsUri
 * v1.8.0: bounds({ south, west, north, east }) 가 유효하면 body 에 locationRestriction.rectangle 을 넣는다
 *         (locationBias 는 동시에 넣지 않는다 — 있으면 API 가 거부한다).
 */
export function buildPlacesSearchRequest(query, { apiKey, language, region, maxResults = 5, bounds = null } = {}) {
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  const body = {
    textQuery: String(query || '').trim(),
    languageCode: language || MAPS_CONFIG.language || 'ko',
    regionCode: region || MAPS_CONFIG.region || 'KR',
    maxResultCount: Math.max(1, Math.min(20, Math.round(Number(maxResults) || 5))),
  };
  const restriction = buildLocationRestriction(bounds);
  if (restriction) body.locationRestriction = restriction;
  return {
    url: PLACES_TEXT_SEARCH_URL,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_SEARCH_FIELD_MASK,
    },
    body,
  };
}

/**
 * 2단계: Place Details (New) 요청 — 사용자가 「상세 보기」를 누를 때만.
 * GET https://places.googleapis.com/v1/places/{placeId}?languageCode=ko
 * X-Goog-FieldMask: regularOpeningHours,nationalPhoneNumber,internationalPhoneNumber,websiteUri,photos.name...
 */
export function buildPlaceDetailsRequest(placeId, { apiKey, language } = {}) {
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  const raw = String(placeId || '').trim();
  const path = raw.startsWith('places/')
    ? raw.split('/').map((seg) => encodeURIComponent(seg)).join('/')
    : `places/${encodeURIComponent(raw)}`;
  const params = new URLSearchParams();
  params.set('languageCode', language || MAPS_CONFIG.language || 'ko');
  return {
    url: `${PLACES_API_BASE}/${path}?${params.toString()}`,
    method: 'GET',
    headers: {
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_DETAIL_FIELD_MASK,
    },
    body: null,
  };
}

/** 대표 사진 1장 미디어 URL (상세를 열었을 때만 이미지로 요청됨) */
export function buildPlacePhotoUrl(photoName, apiKey, { maxWidthPx = 800 } = {}) {
  const name = String(photoName || '').trim().replace(/^\/+/, '');
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!name || !key) return '';
  const params = new URLSearchParams();
  params.set('maxWidthPx', String(Math.max(1, Math.round(Number(maxWidthPx) || 800))));
  params.set('key', key);
  return `${PLACES_PHOTO_URL_BASE}${name}/media?${params.toString()}`;
}

function textOf(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && typeof v.text === 'string') return v.text;
  return String(v);
}

export function parsePlacesSearchResponse(data) {
  const list = Array.isArray(data && data.places) ? data.places : [];
  return list.map((p) => {
    const loc = (p && p.location) || {};
    const lat = Number(loc.latitude);
    const lng = Number(loc.longitude);
    const name = textOf(p.displayName) || String(p.formattedAddress || '').split(',')[0] || '';
    const rating = p.rating != null && Number.isFinite(Number(p.rating)) ? Number(p.rating) : null;
    const count = p.userRatingCount != null && Number.isFinite(Number(p.userRatingCount)) ? Number(p.userRatingCount) : null;
    return {
      placeId: p.id || p.name || '',
      name,
      displayName: p.formattedAddress || '',
      lat,
      lng,
      rating,
      userRatingCount: count,
      primaryType: textOf(p.primaryTypeDisplayName) || String(p.primaryType || ''),
      googleMapsURI: p.googleMapsUri || p.googleMapsURI || '',
      source: 'google',
    };
  }).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng) && r.name);
}

export function parsePlaceDetailsResponse(data) {
  const p = data || {};
  const loc = p.location || {};
  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);
  const weekday = (p.regularOpeningHours && Array.isArray(p.regularOpeningHours.weekdayDescriptions))
    ? p.regularOpeningHours.weekdayDescriptions.filter((x) => typeof x === 'string')
    : [];
  const photo0 = (Array.isArray(p.photos) && p.photos.length) ? p.photos[0] : null;
  const national = p.nationalPhoneNumber || '';
  const international = p.internationalPhoneNumber || '';
  return {
    placeId: p.id || '',
    name: textOf(p.displayName),
    formattedAddress: p.formattedAddress || '',
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    phone: national || international || '',
    nationalPhoneNumber: national,
    internationalPhoneNumber: international,
    websiteUri: p.websiteUri || p.websiteURI || '',
    googleMapsURI: p.googleMapsUri || p.googleMapsURI || '',
    weekdayDescriptions: weekday,
    openingHoursText: weekday.join('\n'),
    photoName: (photo0 && photo0.name) ? photo0.name : '',
  };
}

function friendlyPlacesError(status, data) {
  const apiMsg = data && data.error && data.error.message ? String(data.error.message) : '';
  if (status === 403) return 'Places API 권한이 없어요 — Google Cloud에서 Places API (New) 사용 설정과 키 제한을 확인하세요.';
  if (status === 429) return 'Places API 할당량을 초과했어요 — 잠시 뒤 다시 시도하세요.';
  if (status === 400) return `Places API 요청 오류${apiMsg ? `: ${apiMsg}` : ''}`;
  return `Places API 오류 (HTTP ${status})${apiMsg ? `: ${apiMsg}` : ''}`;
}

/**
 * 1단계 검색 — Text Search (New). 실패하면 ok:false 와 정확한 오류를 돌려주고, app.js 가
 * 오류 메시지와 「Google 지도에서 직접 검색」 링크를 보여 준다.
 * @returns {Promise<{ok:boolean, results?:Array, cached?:boolean, error?:string, provider?:string}>}
 */
export async function searchPlacesGoogle(query, { apiKey, language, region, maxResults = 5, fetchImpl, bounds = null } = {}) {
  const q = String(query || '').trim();
  if (q.length < 2) return { ok: false, error: '검색어를 2자 이상 입력하세요.', results: [] };
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!key) return { ok: false, code: 'no-key', error: 'Google Maps API 키가 설정되지 않았어요.', results: [] };

  // v1.8.0: bounds 가 있으면 캐시 키를 경계까지 포함한다 — 같은 질의라도 화면 영역이 다르면 다시 조회한다
  const restriction = buildLocationRestriction(bounds);
  const boundsKey = restriction
    ? `rect:${restriction.rectangle.low.latitude.toFixed(5)},${restriction.rectangle.low.longitude.toFixed(5)},${restriction.rectangle.high.latitude.toFixed(5)},${restriction.rectangle.high.longitude.toFixed(5)}`
    : '';
  const cache = readCache(GOOGLE_SEARCH_CACHE_KEY);
  const ck = `${MAPS_CONFIG.language || 'ko'}|${q.toLowerCase().replace(/\s+/g, ' ')}${boundsKey ? `|${boundsKey}` : ''}`;
  if (cache[ck] && Array.isArray(cache[ck].results)) {
    return { ok: true, results: cache[ck].results, cached: true, provider: 'google' };
  }

  const req = buildPlacesSearchRequest(q, { apiKey: key, language, region, maxResults, bounds: restriction ? bounds : null });
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, code: 'no-fetch', error: '이 환경에서는 네트워크 검색을 사용할 수 없어요.', results: [] };
  try {
    const res = await doFetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: JSON.stringify(req.body),
    });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { ok: false, status: res.status, error: friendlyPlacesError(res.status, data), results: [] };
    }
    const data = await res.json();
    const results = parsePlacesSearchResponse(data);
    const c = readCache(GOOGLE_SEARCH_CACHE_KEY);
    c[ck] = { results, at: new Date().toISOString() };
    writeCache(GOOGLE_SEARCH_CACHE_KEY, c);
    return { ok: true, results, cached: false, provider: 'google' };
  } catch (e) {
    return { ok: false, code: 'network-error', error: `Google 장소 검색 실패: ${e && e.message ? e.message : e}`, results: [] };
  }
}

// v1.8.0 명세 이름과의 호환 별칭 — Text Search 요청 빌더 · 검색 실행 함수 (동일 함수)
export const buildTextSearchRequest = buildPlacesSearchRequest;
export const searchPlacesText = searchPlacesGoogle;

/**
 * 2단계 상세 — Place Details (New). 사용자가 「상세 보기」를 누를 때만 호출한다.
 * @returns {Promise<{ok:boolean, details?:object, cached?:boolean, error?:string}>}
 */
export async function fetchPlaceDetails(placeId, { apiKey, language, fetchImpl } = {}) {
  const id = String(placeId || '').trim();
  if (!id) return { ok: false, error: '장소 ID가 없어요.' };
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!key) return { ok: false, code: 'no-key', error: 'Google Maps API 키가 설정되지 않았어요.' };

  const cache = readCache(GOOGLE_DETAIL_CACHE_KEY);
  const ck = `${MAPS_CONFIG.language || 'ko'}|${id}`;
  if (cache[ck] && cache[ck].details) {
    return { ok: true, details: cache[ck].details, cached: true };
  }

  const req = buildPlaceDetailsRequest(id, { apiKey: key, language });
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, code: 'no-fetch', error: '이 환경에서는 네트워크 검색을 사용할 수 없어요.' };
  try {
    const res = await doFetch(req.url, { method: req.method, headers: req.headers });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { ok: false, status: res.status, error: friendlyPlacesError(res.status, data) };
    }
    const data = await res.json();
    const details = parsePlaceDetailsResponse(data);
    const c = readCache(GOOGLE_DETAIL_CACHE_KEY);
    c[ck] = { details, at: new Date().toISOString() };
    writeCache(GOOGLE_DETAIL_CACHE_KEY, c);
    return { ok: true, details, cached: false };
  } catch (e) {
    return { ok: false, code: 'network-error', error: `Google 장소 상세 실패: ${e && e.message ? e.message : e}` };
  }
}

// ---------- 2.5) v1.7.0: POI 상세 시트 — 개요(Enterprise) / 리뷰(Enterprise+Atmosphere) / 사진 ----------

function placeResourcePath(placeId) {
  const raw = String(placeId || '').trim();
  if (raw.startsWith('places/')) return raw.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  return `places/${encodeURIComponent(raw)}`;
}

/** 개요 탭 요청 — Enterprise SKU 까지 (reviews 미포함) */
export function buildPlaceOverviewRequest(placeId, { apiKey, language } = {}) {
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  const params = new URLSearchParams();
  params.set('languageCode', language || MAPS_CONFIG.language || 'ko');
  return {
    url: `${PLACES_API_BASE}/${placeResourcePath(placeId)}?${params.toString()}`,
    method: 'GET',
    headers: {
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_OVERVIEW_FIELD_MASK,
    },
    body: null,
  };
}

/** 리뷰 탭 요청 — Enterprise + Atmosphere SKU (id · reviews · reviewSummary) */
export function buildPlaceReviewsRequest(placeId, { apiKey, language } = {}) {
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  const params = new URLSearchParams();
  params.set('languageCode', language || MAPS_CONFIG.language || 'ko');
  return {
    url: `${PLACES_API_BASE}/${placeResourcePath(placeId)}?${params.toString()}`,
    method: 'GET',
    headers: {
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_REVIEW_FIELD_MASK,
    },
    body: null,
  };
}

const PRICE_LEVEL_LABELS = Object.freeze({
  PRICE_LEVEL_FREE: '무료',
  PRICE_LEVEL_INEXPENSIVE: '저렴 (₩)',
  PRICE_LEVEL_MODERATE: '보통 (₩₩)',
  PRICE_LEVEL_EXPENSIVE: '비쌈 (₩₩₩)',
  PRICE_LEVEL_VERY_EXPENSIVE: '매우 비쌈 (₩₩₩₩)',
});

/** priceLevel enum → 한국어 등급 표시 (모르는 값은 빈 문자열) */
export function formatPriceLevel(level) {
  const k = String(level || '').trim().toUpperCase();
  if (!k) return '';
  if (PRICE_LEVEL_LABELS[k]) return PRICE_LEVEL_LABELS[k];
  const short = k.replace(/^PRICE_LEVEL_/, '');
  return PRICE_LEVEL_LABELS[`PRICE_LEVEL_${short}`] || '';
}

function formatMoney(m) {
  if (!m || typeof m !== 'object') return '';
  const cc = String(m.currencyCode || '').toUpperCase();
  let num = NaN;
  if (m.units != null) num = Number(m.units);
  else if (m.amountMicros != null) num = Number(m.amountMicros) / 1e6;
  if (!Number.isFinite(num) || num < 0) return '';
  const digits = ['IDR', 'KRW', 'JPY', 'VND', 'TWD'].includes(cc) ? 0 : 2;
  try {
    return new Intl.NumberFormat(cc === 'IDR' ? 'id-ID' : 'ko-KR', { style: 'currency', currency: cc, maximumFractionDigits: digits, minimumFractionDigits: digits }).format(num);
  } catch (e) {
    return cc ? `${cc} ${num.toLocaleString('ko-KR')}` : String(num.toLocaleString('ko-KR'));
  }
}

/** priceRange { startPrice, endPrice } → 'Rp 50.000 ~ Rp 150.000' 같은 표시 */
export function formatPriceRange(range) {
  if (!range || typeof range !== 'object') return '';
  const start = formatMoney(range.startPrice);
  const end = formatMoney(range.endPrice);
  if (start && end && start !== end) return `${start} ~ ${end}`;
  return start || end || '';
}

const KOREAN_WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function parseAuthorAttributions(list) {
  return (Array.isArray(list) ? list : []).map((a) => ({
    displayName: String((a && a.displayName) || '').trim(),
    uri: /^https?:\/\//i.test(String((a && a.uri) || '')) ? String(a.uri) : '',
    photoUri: /^https?:\/\//i.test(String((a && a.photoUri) || '')) ? String(a.photoUri) : '',
  })).filter((a) => a.displayName || a.uri);
}

export function parsePlaceOverviewResponse(data, { now = new Date() } = {}) {
  const p = data || {};
  const loc = p.location || {};
  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);
  const cur = p.currentOpeningHours || {};
  const reg = p.regularOpeningHours || {};
  const regularWeekday = Array.isArray(reg.weekdayDescriptions) ? reg.weekdayDescriptions.filter((x) => typeof x === 'string') : [];
  const curWeekday = Array.isArray(cur.weekdayDescriptions) ? cur.weekdayDescriptions.filter((x) => typeof x === 'string') : [];
  const weekday = curWeekday.length ? curWeekday : regularWeekday;
  const openNowRaw = cur.openNow != null ? cur.openNow : reg.openNow;
  const openNow = typeof openNowRaw === 'boolean' ? openNowRaw : null;
  let todayName = '';
  try { todayName = KOREAN_WEEKDAYS[new Date(now).getDay()] || ''; } catch (e) { todayName = ''; }
  const todayHours = todayName ? (weekday.find((line) => line.startsWith(todayName)) || '') : '';
  const photos = (Array.isArray(p.photos) ? p.photos : []).filter((ph) => ph && ph.name).map((ph) => ({
    name: String(ph.name),
    widthPx: Number.isFinite(Number(ph.widthPx)) ? Number(ph.widthPx) : null,
    heightPx: Number.isFinite(Number(ph.heightPx)) ? Number(ph.heightPx) : null,
    authorAttributions: parseAuthorAttributions(ph.authorAttributions),
  }));
  const rating = p.rating != null && Number.isFinite(Number(p.rating)) ? Number(p.rating) : null;
  const count = p.userRatingCount != null && Number.isFinite(Number(p.userRatingCount)) ? Number(p.userRatingCount) : null;
  return {
    placeId: p.id || '',
    name: textOf(p.displayName),
    formattedAddress: p.formattedAddress || '',
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    phone: p.nationalPhoneNumber || p.internationalPhoneNumber || '',
    nationalPhoneNumber: p.nationalPhoneNumber || '',
    internationalPhoneNumber: p.internationalPhoneNumber || '',
    websiteUri: p.websiteUri || p.websiteURI || '',
    googleMapsURI: p.googleMapsUri || p.googleMapsURI || '',
    weekdayDescriptions: weekday,
    regularWeekdayDescriptions: regularWeekday,
    openingHoursText: weekday.join('\n'),
    openNow,
    todayHours,
    rating,
    userRatingCount: count,
    priceLevel: p.priceLevel || '',
    priceLevelLabel: formatPriceLevel(p.priceLevel),
    priceRange: p.priceRange || null,
    priceRangeLabel: formatPriceRange(p.priceRange),
    primaryType: textOf(p.primaryTypeDisplayName) || String(p.primaryType || ''),
    photoName: photos.length ? photos[0].name : '',
    photos,
  };
}

export function parsePlaceReviewsResponse(data) {
  const p = data || {};
  const list = Array.isArray(p.reviews) ? p.reviews : [];
  const reviews = list.slice(0, POI_MAX_REVIEWS).map((r) => {
    const author = (r && r.authorAttribution) || {};
    const ratingNum = Number(r && r.rating);
    const stars = Number.isFinite(ratingNum) ? Math.max(0, Math.min(5, Math.round(ratingNum))) : 0;
    return {
      authorName: String(author.displayName || 'Google 사용자'),
      authorUri: /^https?:\/\//i.test(String(author.uri || '')) ? String(author.uri) : '',
      rating: stars,
      relativeTime: String((r && (r.relativePublishTimeDescription || r.relativePublishTime)) || ''),
      text: textOf(r && r.text),
      publishTime: String((r && r.publishTime) || ''),
    };
  });
  const summaryObj = p.reviewSummary && typeof p.reviewSummary === 'object' ? p.reviewSummary : null;
  return {
    placeId: p.id || '',
    reviews,
    totalReturned: list.length,
    summary: summaryObj ? textOf(summaryObj.text) : '',
    disclosure: summaryObj ? textOf(summaryObj.disclosureText) : '',
  };
}

/** 개요 탭 — placeId 별 메모리 캐시. 같은 장소를 다시 열면 재요청하지 않는다. */
export async function fetchPlaceOverview(placeId, { apiKey, language, fetchImpl } = {}) {
  const id = String(placeId || '').trim();
  if (!id) return { ok: false, error: '장소 ID가 없어요.' };
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!key) return { ok: false, code: 'no-key', error: 'Google Maps API 키가 설정되지 않았어요.' };
  const ck = `${MAPS_CONFIG.language || 'ko'}|${id}`;
  if (overviewMemCache.has(ck)) return { ok: true, details: overviewMemCache.get(ck), cached: true };
  const req = buildPlaceOverviewRequest(id, { apiKey: key, language });
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, code: 'no-fetch', error: '이 환경에서는 네트워크 검색을 사용할 수 없어요.' };
  try {
    const res = await doFetch(req.url, { method: req.method, headers: req.headers });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { ok: false, status: res.status, error: friendlyPlacesError(res.status, data) };
    }
    const data = await res.json();
    const details = parsePlaceOverviewResponse(data);
    overviewMemCache.set(ck, details);
    return { ok: true, details, cached: false };
  } catch (e) {
    return { ok: false, code: 'network-error', error: `Google 장소 정보 실패: ${e && e.message ? e.message : e}` };
  }
}

/** 리뷰 탭 — 누를 때만 호출(Enterprise + Atmosphere). placeId 별 메모리 캐시 · 최대 5개만 사용. */
export async function fetchPlaceReviews(placeId, { apiKey, language, fetchImpl } = {}) {
  const id = String(placeId || '').trim();
  if (!id) return { ok: false, error: '장소 ID가 없어요.' };
  const key = String(apiKey || getGoogleMapsApiKey() || '').trim();
  if (!key) return { ok: false, code: 'no-key', error: 'Google Maps API 키가 설정되지 않았어요.' };
  const ck = `${MAPS_CONFIG.language || 'ko'}|${id}`;
  if (reviewsMemCache.has(ck)) return { ok: true, data: reviewsMemCache.get(ck), cached: true };
  const req = buildPlaceReviewsRequest(id, { apiKey: key, language });
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: false, code: 'no-fetch', error: '이 환경에서는 네트워크 검색을 사용할 수 없어요.' };
  try {
    const res = await doFetch(req.url, { method: req.method, headers: req.headers });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { ok: false, status: res.status, error: friendlyPlacesError(res.status, data) };
    }
    const data = await res.json();
    const parsed = parsePlaceReviewsResponse(data);
    reviewsMemCache.set(ck, parsed);
    return { ok: true, data: parsed, cached: false };
  } catch (e) {
    return { ok: false, code: 'network-error', error: `Google 장소 리뷰 실패: ${e && e.message ? e.message : e}` };
  }
}

/** Google 지도에서 요금·상세 보기 링크 — googleMapsUri 우선, 없으면 place_id 기반 검색 URL */
export function buildGoogleMapsPlaceUrl({ placeId = '', googleMapsURI = '', lat = null, lng = null, name = '' } = {}) {
  const uri = String(googleMapsURI || '').trim();
  if (/^https?:\/\//i.test(uri)) return uri;
  const id = String(placeId || '').trim();
  if (id) {
    const params = new URLSearchParams();
    params.set('api', '1');
    params.set('query', String(name || '').trim() || (Number.isFinite(lat) && Number.isFinite(lng) ? `${lat},${lng}` : id));
    params.set('query_place_id', id);
    return `https://www.google.com/maps/search/?${params.toString()}`;
  }
  return googleMapsSearchUrl(Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null, name);
}

/**
 * 사진 탭 목록 — photos 참조 목록에서 최대 10장만. 썸네일·라이트박스가 같은 maxWidthPx=800 URL 을
 * 재사용해 장당 사진 API 호출이 1회를 넘지 않게 한다.
 */
export function buildPoiPhotoList(photos, apiKey, { maxPhotos = POI_MAX_PHOTOS, maxWidthPx = PLACE_PHOTO_MAX_WIDTH_PX } = {}) {
  const key = String(apiKey == null ? (getGoogleMapsApiKey() || '') : apiKey).trim();
  const arr = Array.isArray(photos) ? photos : [];
  return arr.slice(0, Math.max(0, maxPhotos)).map((p) => {
    const name = p && p.name ? String(p.name) : '';
    const url = buildPlacePhotoUrl(name, key, { maxWidthPx });
    return {
      name,
      url,
      widthPx: p && p.widthPx != null ? p.widthPx : null,
      heightPx: p && p.heightPx != null ? p.heightPx : null,
      authorAttributions: Array.isArray(p && p.authorAttributions) ? p.authorAttributions : [],
    };
  }).filter((p) => p.url);
}

// ---------- 3) Google Maps 지도 컨트롤러 (번호 핀 · 동선 · InfoWindow) ----------

let gmap = null;
let gmapMountedEl = null;
let gmapMarkers = [];
let gmapPolylines = [];
let gmapInfoWindow = null;
let gmapPreviewMarker = null;
let gmapSearchMarker = null; // v1.5.1: 검색 결과 미리보기 핀 — 번호 핀·임시 핀과 분리 관리
let gmapSearchInfo = null;
let gmapPoiMarker = null; // v1.7.0: 지도 POI 아이콘 클릭 시 장미색 미리보기 핀
let gmapPoiPreview = null; // { placeId, lat, lng }
let gmapChipMarkers = []; // v1.8.0: 카테고리 칩 검색 결과 핀 여러 개(일정 번호 핀·장미색 미리보기 핀과 색/모양 구분)

/** v1.8.0: 카테고리 칩 검색 결과 핀 색 — 일정 카테고리 색·장미색(#E11D48)·호박색(#F59E0B)과 겹치지 않는 짙은 남색 */
export const CHIP_PIN_COLOR = '#0F172A';

/** v1.8.0: 카테고리 칩 결과 핀 상태 (테스트·디버그용) */
export function getGoogleMapChipPinsState() {
  return { count: gmapChipMarkers.length };
}
let gmapPoiClickEnabled = true; // 명시적 좌표 찍기 모드(📍 핀 찍기)에서는 app.js 가 false 로 끈다
let gmapCallbacks = {};
let lastMountError = '';

// ---------- v1.9.0: 다크 글래스 테마 지도 스타일 ----------
// mapId 를 쓰지 않는 일반 지도에서만 적용되는 클래식 스타일 배열이다(클라우드 지도 스타일 아님).
// 클래식 라이트로 전환하면 styles 를 빈 배열로 되돌려 기본 밝은 지도로 복귀한다.
// 핀·InfoWindow·POI 클릭·동선 등 기존 동작은 스타일과 무관하게 그대로 동작한다.
export const DARK_GLASS_MAP_STYLE = Object.freeze([
  { elementType: 'geometry', stylers: [{ color: '#0e1627' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9fb0c9' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0b1220' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#3a4a66' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#16233a' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#7d93b2' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#102e33' }] },
  { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#6ea8a0' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1c2a44' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#0c1526' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#8fa3c2' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2a3d63' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#16243f' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#1b2a45' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a1b33' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#5b84b8' }] },
]);
let gmapDarkMode = false;

/** 다크 글래스 모드 on/off (다음 mountGoogleMap 부터 적용) */
export function setGoogleMapDarkMode(enabled) {
  gmapDarkMode = !!enabled;
  return gmapDarkMode;
}
export function isGoogleMapDarkMode() {
  return gmapDarkMode;
}
/** 현재 테마에 맞는 지도 styles 배열 (다크 글래스만 · 클래식 라이트는 null → 기본 스타일) */
export function getGoogleMapStyleForTheme() {
  return gmapDarkMode ? DARK_GLASS_MAP_STYLE : null;
}
/** 이미 마운트된 지도에 테마 스타일을 즉시 반영 (지도가 없으면 false) */
export function applyGoogleMapTheme() {
  if (!gmap) return false;
  const styles = gmapDarkMode ? DARK_GLASS_MAP_STYLE : [];
  try {
    if (typeof gmap.setOptions === 'function') { gmap.setOptions({ styles }); return true; }
    if (gmap.opts && typeof gmap.opts === 'object') { gmap.opts.styles = styles; return true; }
  } catch (e) { /* 지도 스타일 적용 실패는 무시 — 기본 스타일로 동작 */ }
  return false;
}

/** 마지막 mountGoogleMap() 실패 원인 문자열 (성공 시 빈 문자열) — app.js 가 ui.mapEngine.error 에 표시 */
export function getLastMountError() {
  return lastMountError;
}

const MAPS_API_MEMBERS = ['Map', 'InfoWindow', 'Polyline', 'LatLngBounds', 'Marker', 'SymbolPath', 'event'];

/**
 * v1.4.4: Map 생성자는 libraryState.maps 와 window.google.maps 중 한 곳에만 있을 수 있다.
 * 둘 다 확인해 Map 이 확보될 때만 API 파사드를 돌려주고, InfoWindow·Polyline·LatLngBounds·
 * Marker·SymbolPath·event 도 둘 중 있는 쪽에서 안전하게 가져온다.
 */
function getMapsApi() {
  if (typeof window === 'undefined') return null;
  const lib = (libraryState && libraryState.maps) || null;
  const glob = (window.google && window.google.maps) || null;
  const MapCtor = (lib && lib.Map) || (glob && glob.Map);
  if (typeof MapCtor !== 'function') return null;
  const api = {};
  for (const src of [lib, glob]) {
    if (!src) continue;
    for (const name of MAPS_API_MEMBERS) {
      if (api[name] === undefined && src[name] !== undefined) api[name] = src[name];
    }
  }
  api.Map = MapCtor;
  return api;
}

function getConfiguredMapId() {
  return MAPS_CONFIG && MAPS_CONFIG.mapId ? String(MAPS_CONFIG.mapId).trim() : '';
}

function getMapsEvent() {
  const api = getMapsApi();
  if (api && api.event) return api.event;
  return (typeof window !== 'undefined' && window.google && window.google.maps && window.google.maps.event) || null;
}

function getAdvancedMarkerCtor() {
  if (typeof window === 'undefined') return null;
  if (libraryState.marker && typeof libraryState.marker.AdvancedMarkerElement === 'function') {
    return libraryState.marker.AdvancedMarkerElement;
  }
  if (window.google && window.google.maps && window.google.maps.marker && typeof window.google.maps.marker.AdvancedMarkerElement === 'function') {
    return window.google.maps.marker.AdvancedMarkerElement;
  }
  return null;
}

/**
 * legacy google.maps.Marker 생성자 — 2026 Google 문서 기준으로 Marker 는 'marker' 라이브러리
 * (importLibrary('marker') 결과의 Marker)에 있다. maps 모듈·전역 google.maps.Marker 도 함께 확인한다.
 */
function getLegacyMarkerCtor() {
  if (typeof window === 'undefined') return null;
  if (libraryState.marker && typeof libraryState.marker.Marker === 'function') {
    return libraryState.marker.Marker;
  }
  if (libraryState.maps && typeof libraryState.maps.Marker === 'function') {
    return libraryState.maps.Marker;
  }
  const glob = window.google && window.google.maps;
  if (glob && typeof glob.Marker === 'function') return glob.Marker;
  if (glob && glob.marker && typeof glob.marker.Marker === 'function') return glob.marker.Marker;
  return null;
}

/** Google 지도 핀 DOM (번호·카테고리 색 유지 — .tp-pin 스타일) */
export function buildGooglePinContent(marker = {}) {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('div');
  const searchPreview = !!marker.searchPreview;
  el.className = `tp-pin tp-gmap-pin${marker.selected && !searchPreview ? ' is-selected' : ''}${marker.small ? ' is-small' : ''}${marker.chipPin ? ' is-chip-pin' : ''}${searchPreview ? ' is-search-preview' : (marker.preview ? ' is-preview' : '')}`;
  el.style.background = marker.color || '#64748B';
  el.textContent = String(marker.label == null ? '' : marker.label);
  if (marker.title) el.title = String(marker.title);
  return el;
}

/**
 * v1.5.1: 검색 결과 미리보기 핀의 InfoWindow 내용 — 장소명·별점·리뷰 수·주소 + 액션 버튼
 * (`+ 이 날 일정에 추가`, `상세 보기`, `Google 지도`, `클룩`) + 상세(영업시간·전화·웹사이트·대표 사진).
 * 버튼은 data-action 으로 app.js 의 클릭 위임이 처리한다.
 */
export function buildSearchInfoWindowHtml(place = {}) {
  const name = place.name || place.title || '장소';
  const mapUrl = /^https?:\/\//i.test(String(place.googleMapsURI || ''))
    ? String(place.googleMapsURI)
    : googleMapsSearchUrl(place.lat, place.lng, name);
  const metaBits = [];
  if (place.rating != null && Number.isFinite(Number(place.rating))) {
    const count = place.userRatingCount != null ? ` (${Number(place.userRatingCount).toLocaleString('ko-KR')})` : '';
    metaBits.push(`★ ${Number(place.rating).toFixed(1)}${count}`);
  }
  if (place.primaryType) metaBits.push(String(place.primaryType));
  const d = place.details || null;
  const photoUrl = d && d.photoName ? buildPlacePhotoUrl(d.photoName) : '';
  const hours = d && Array.isArray(d.weekdayDescriptions) && d.weekdayDescriptions.length
    ? d.weekdayDescriptions.map((x) => esc(x)).join('<br>')
    : (d && d.openingHoursText ? esc(d.openingHoursText).replace(/\n/g, '<br>') : '');
  const tel = d && d.phone ? String(d.phone).replace(/[^\d+]/g, '') : '';
  const web = d && /^https?:\/\//i.test(String(d.websiteUri || '')) ? String(d.websiteUri) : '';
  const detailHtml = d ? `<div class="giw-detail">
      ${photoUrl ? `<img class="giw-photo" src="${esc(photoUrl)}" alt="대표 사진" loading="lazy">` : ''}
      ${hours ? `<div class="giw-row"><span class="giw-label">영업시간</span><div>${hours}</div></div>` : ''}
      ${d.phone ? `<div class="giw-row"><span class="giw-label">전화</span><div>${tel ? `<a href="tel:${esc(tel)}">${esc(d.phone)}</a>` : esc(d.phone)}</div></div>` : ''}
      ${web ? `<div class="giw-row"><span class="giw-label">웹</span><div><a href="${esc(web)}" target="_blank" rel="noopener">${esc(d.websiteUri)}</a></div></div>` : ''}
    </div>` : '';
  const idxAttr = place.index != null ? ` data-index="${esc(String(place.index))}"` : '';
  return `<div class="gmap-iw giw-place">
    <div class="giw-title">${esc(name)}</div>
    ${metaBits.length ? `<div class="giw-meta">${esc(metaBits.join(' · '))}</div>` : ''}
    ${place.address ? `<div class="giw-addr">${esc(place.address)}</div>` : ''}
    ${place.detailLoading ? '<div class="giw-note">상세 정보를 불러오는 중…</div>' : ''}
    ${place.detailError ? `<div class="giw-note giw-error">${esc(place.detailError)}</div>` : ''}
    ${detailHtml}
    <div class="giw-actions">
      <button class="btn btn-sm btn-primary" data-action="search-iw-add"${idxAttr}>＋ 이 날 일정에 추가</button>
      <button class="btn btn-sm" data-action="search-iw-detail"${idxAttr}>${d ? '상세 접기' : '상세 보기'}</button>
      <button class="btn btn-sm" data-action="search-iw-poi"${idxAttr}>상세·리뷰·사진 보기</button>
      <a class="btn btn-sm" href="${esc(mapUrl)}" target="_blank" rel="noopener">Google 지도</a>
      <a class="btn btn-sm" href="${esc(klookSearchUrl(name))}" target="_blank" rel="noopener">클룩</a>
    </div>
  </div>`;
}

/**
 * v1.5.1: Places 결과(primaryType·이름)로 일정 카테고리 추정 — 추정 불가면 'spot'.
 * 예: '우붓 맛집' 검색 결과(식당·카페) → food, 사원·해변 → spot, 숙소 → stay.
 */
export function inferCategoryFromPlace(place = {}) {
  const raw = [
    place && place.primaryType,
    place && place.primaryTypeDisplayName && (place.primaryTypeDisplayName.text || place.primaryTypeDisplayName),
    place && place.name,
    place && place.title,
  ].filter((x) => x != null && x !== '').map((x) => String(x).toLowerCase()).join(' ');
  if (!raw) return 'spot';
  const has = (words) => words.some((w) => raw.includes(w));
  if (has(['restaurant', 'cafe', 'café', 'coffee', 'bakery', 'bar', 'pub', 'bistro', 'diner', 'food', 'meal', 'dessert', 'ice cream', 'brunch', 'steak', 'sushi', 'ramen', 'pizza', 'kitchen', 'warung', 'eatery', '카페', '식당', '음식', '베이커리', '주점', '술집', '레스토랑', '분식', '치킨', '맛집'])) return 'food';
  if (has(['lodging', 'hotel', 'resort', 'villa', 'hostel', 'guest house', 'guesthouse', 'motel', 'homestay', '숙소', '호텔', '리조트', '빌라', '게스트하우스'])) return 'stay';
  if (has(['airport', 'train station', 'bus station', 'ferry', 'terminal', 'transit', '공항', '터미널', '기차역', '버스역', '선착장'])) return 'move';
  if (has(['tourist attraction', 'museum', 'temple', 'beach', 'landmark', 'natural feature', 'monument', 'zoo', 'aquarium', 'park', '관광', '사원', '박물관', '해변', '공원', '유적'])) return 'spot';
  if (has(['tour', 'adventure', 'sport', 'diving', 'snorkel', 'surf', 'spa', 'wellness', 'amusement', 'water park', 'experience', 'activity', '체험', '액티비티', '투어', '스쿠버', '스노클', '서핑'])) return 'activity';
  return 'spot';
}

/** 핀 클릭 InfoWindow 내용: 한국어 이름, 메모, 「상세 보기」, 「구글 지도 열기」 */
export function buildInfoWindowHtml(marker = {}) {
  const name = marker.name || marker.title || '장소';
  const mapUrl = /^https?:\/\//i.test(String(marker.googleMapsURI || ''))
    ? String(marker.googleMapsURI)
    : googleMapsSearchUrl(marker.lat, marker.lng, name);
  const metaBits = [];
  if (marker.timeText) metaBits.push(String(marker.timeText));
  if (marker.rating != null && Number.isFinite(Number(marker.rating))) {
    const count = marker.userRatingCount != null ? ` (${Number(marker.userRatingCount).toLocaleString('ko-KR')})` : '';
    metaBits.push(`★ ${Number(marker.rating).toFixed(1)}${count}`);
  }
  const memo = marker.memo ? `<div class="giw-memo">${esc(marker.memo)}</div>` : '';
  return `<div class="gmap-iw">
    <div class="giw-title">${esc(name)}</div>
    ${metaBits.length ? `<div class="giw-meta">${esc(metaBits.join(' · '))}</div>` : ''}
    ${memo}
    <div class="giw-actions">
      ${marker.stopId ? `<button class="btn btn-sm btn-primary" data-action="gmap-info-detail" data-id="${esc(marker.stopId)}">상세 보기</button>` : ''}
      <a class="btn btn-sm" href="${esc(mapUrl)}" target="_blank" rel="noopener">구글 지도 열기</a>
      <a class="btn btn-sm" href="${esc(klookSearchUrl(name))}" target="_blank" rel="noopener">클룩 검색</a>
    </div>
  </div>`;
}

export function isGoogleMapMountedOn(el) {
  return !!gmap && !!el && gmapMountedEl === el;
}

export function destroyGoogleMap() {
  for (const mk of gmapMarkers) removeMarker(mk);
  for (const mk of gmapChipMarkers) removeMarker(mk);
  for (const ln of gmapPolylines) {
    try { if (typeof ln.setMap === 'function') ln.setMap(null); } catch (e) { /* ignore */ }
  }
  if (gmapPreviewMarker) removeMarker(gmapPreviewMarker);
  if (gmapSearchMarker) removeMarker(gmapSearchMarker);
  if (gmapPoiMarker) removeMarker(gmapPoiMarker);
  gmapChipMarkers = [];
  if (gmapInfoWindow && typeof gmapInfoWindow.close === 'function') {
    try { gmapInfoWindow.close(); } catch (e) { /* ignore */ }
  }
  gmap = null; gmapMountedEl = null; gmapMarkers = []; gmapPolylines = [];
  gmapInfoWindow = null; gmapPreviewMarker = null; gmapSearchMarker = null; gmapSearchInfo = null;
  gmapPoiMarker = null; gmapPoiPreview = null; gmapCallbacks = {};
}

function removeMarker(mk) {
  if (!mk) return;
  try {
    if (typeof mk.setMap === 'function') mk.setMap(null);
    else mk.map = null;
  } catch (e) { /* ignore */ }
}

function readLatLng(pos) {
  if (!pos) return null;
  const lat = typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
  const lng = typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function makeMarker(m, { draggable = false, preview = false, searchPreview = false, chipPin = false, onClick = null } = {}) {
  const mapsApi = getMapsApi();
  if (!mapsApi) return null;
  // AdvancedMarkerElement 는 mapId 가 설정된 지도에서만 사용한다 — mapId 가 없으면 legacy Marker 로 그린다
  const AdvancedMarker = getConfiguredMapId() ? getAdvancedMarkerCtor() : null;
  const LegacyMarker = AdvancedMarker ? null : getLegacyMarkerCtor();
  const position = { lat: m.lat, lng: m.lng };
  const title = m.title || '';
  let mk = null;
  let el = null;

  if (AdvancedMarker) {
    el = buildGooglePinContent({ ...m, preview: preview && !searchPreview, searchPreview, chipPin });
    mk = new AdvancedMarker({
      map: gmap,
      position,
      content: el,
      title,
      gmpDraggable: !!draggable,
    });
  } else if (typeof LegacyMarker === 'function') {
    const Marker = LegacyMarker;
    const SymbolPath = (mapsApi && mapsApi.SymbolPath) || (window.google && window.google.maps && window.google.maps.SymbolPath);
    const opts = {
      map: gmap,
      position,
      title,
      draggable: !!draggable,
      icon: {
        path: SymbolPath ? SymbolPath.CIRCLE : 0,
        fillColor: m.color || '#64748B',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: searchPreview ? 3 : 2,
        scale: searchPreview ? 16 : (chipPin ? 10 : (m.small ? 11 : 14)),
      },
      label: {
        text: String(m.label == null ? '' : m.label),
        color: '#ffffff',
        fontSize: searchPreview ? '15px' : (chipPin ? '11px' : '12px'),
        fontWeight: '700',
      },
    };
    if (searchPreview) opts.zIndex = 40;
    else if (chipPin) opts.zIndex = 30;
    else if (m.selected) opts.zIndex = 20;
    mk = new Marker(opts);
  }
  if (!mk) return null;

  if (onClick) {
    // AdvancedMarkerElement 는 gmp-click, legacy Marker 는 click — API 변형에 모두 대응하고 중복 호출만 막는다
    let lastFire = 0;
    const fire = () => {
      const now = Date.now();
      if (now - lastFire < 200) return;
      lastFire = now;
      onClick(mk);
    };
    if (typeof mk.addListener === 'function') {
      mk.addListener('click', fire);
      mk.addListener('gmp-click', fire);
    }
    if (el && typeof el.addEventListener === 'function') el.addEventListener('click', fire);
    else if (typeof mk.addEventListener === 'function') {
      mk.addEventListener('gmp-click', fire);
      mk.addEventListener('click', fire);
    }
  }
  return mk;
}

function attachDragEnd(mk, handler) {
  if (!mk) return;
  if (typeof mk.addListener === 'function') {
    mk.addListener('dragend', handler);
    mk.addListener('gmp-dragend', handler); // AdvancedMarkerElement 이벤트 이름
  } else if (typeof mk.addEventListener === 'function') {
    mk.addEventListener('gmp-dragend', handler);
    mk.addEventListener('dragend', handler);
  }
}

export function mountGoogleMap(el, cbs = {}) {
  lastMountError = '';
  if (!el) {
    lastMountError = 'target element missing';
    return false;
  }
  if (!isGoogleMapsReady()) {
    const st = loaderState || {};
    const hasGlobalMap = !!(typeof window !== 'undefined' && window.google && window.google.maps && typeof window.google.maps.Map === 'function');
    lastMountError = `isGoogleMapsReady false (status=${st.status || 'idle'}${st.code ? `, code=${st.code}` : ''}, google.maps.Map=${hasGlobalMap ? 'ok' : 'missing'})`;
    return false;
  }
  const mapsApi = getMapsApi();
  const MapCtor = mapsApi && mapsApi.Map;
  if (typeof MapCtor !== 'function') {
    const libHas = !!(libraryState.maps && typeof libraryState.maps.Map === 'function');
    const globHas = !!(window.google && window.google.maps && typeof window.google.maps.Map === 'function');
    lastMountError = `MapCtor missing (libraryState.maps.Map=${libHas ? 'ok' : 'missing'}, window.google.maps.Map=${globHas ? 'ok' : 'missing'})`;
    return false;
  }
  destroyGoogleMap();
  gmapCallbacks = cbs || {};
  const options = {
    center: { lat: -8.55, lng: 115.3 },
    zoom: 9,
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: false,
    clickableIcons: true, // v1.7.0: 지도 위 기본 장소(POI) 아이콘 클릭 → 상세 시트
  };
  // v1.4.4: mapId 는 MAPS_CONFIG.mapId 가 설정된 경우에만 쓴다.
  // 예전처럼 DEMO_MAP_ID 를 강제하면 벡터(웹GL) 지도 경로로 가서 환경에 따라 생성이 실패하고
  // legacy Marker 도 못 쓴다 — 비어 있으면 일반 지도 + legacy Marker 로 번호 핀·동선·클릭·드래그를 그린다.
  const configuredMapId = getConfiguredMapId();
  if (configuredMapId) options.mapId = configuredMapId;
  // v1.9.0: 다크 글래스 테마면 어두운 지도 스타일 (mapId 없는 일반 지도에서만)
  else if (gmapDarkMode) options.styles = DARK_GLASS_MAP_STYLE;

  try {
    gmap = new MapCtor(el, options);
  } catch (e) {
    gmap = null; gmapMountedEl = null;
    lastMountError = `Map constructor error: ${e && e.message ? e.message : String(e)}`;
    return false;
  }
  if (!gmap) {
    gmapMountedEl = null;
    lastMountError = 'Map constructor returned no instance';
    return false;
  }
  const InfoWindowCtor = mapsApi.InfoWindow || (window.google && window.google.maps && window.google.maps.InfoWindow);
  gmapInfoWindow = typeof InfoWindowCtor === 'function' ? new InfoWindowCtor() : null;

  if (typeof gmap.addListener === 'function') {
    gmap.addListener('click', (e) => {
      const p = readLatLng(e && e.latLng);
      const placeId = e && e.placeId ? String(e.placeId) : '';
      // v1.7.0: 기본 장소(POI) 아이콘 클릭 — Google 기본 빈 말풍선을 막고(e.stop) 상세 시트를 연다.
      // 명시적 좌표 찍기 모드(gmapPoiClickEnabled=false)에서는 기존 지도 클릭 좌표 찍기로 넘긴다.
      if (placeId && gmapPoiClickEnabled) {
        if (typeof e.stop === 'function') {
          try { e.stop(); } catch (err) { /* ignore */ }
        }
        const lat = p ? Number(p.lat.toFixed(6)) : null;
        const lng = p ? Number(p.lng.toFixed(6)) : null;
        if (lat != null && lng != null) {
          showPoiPreviewPin({ placeId, lat, lng, title: '선택한 장소' });
        }
        if (typeof gmapCallbacks.onPoiClick === 'function') gmapCallbacks.onPoiClick({ placeId, lat, lng });
        return;
      }
      if (!p) return;
      if (typeof gmapCallbacks.onMapClick === 'function') {
        gmapCallbacks.onMapClick({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
      }
    });
  }
  gmapMountedEl = el;
  lastMountError = '';
  return true;
}

export function getGoogleMapInstance() {
  return gmap;
}

export function getGoogleMapMarkerCount() {
  return gmapMarkers.length;
}

function openGoogleInfoWindow(marker, anchor) {
  if (!gmapInfoWindow || !gmap) return;
  gmapInfoWindow.setContent(buildInfoWindowHtml(marker));
  if (typeof gmapInfoWindow.open === 'function') {
    try { gmapInfoWindow.open({ map: gmap, anchor }); } catch (e) {
      try { gmapInfoWindow.open(gmap, anchor); } catch (err) { /* ignore */ }
    }
  }
}

/** v1.5.1: 검색 미리보기 핀의 InfoWindow 를 연다 (지도 위 핀을 다시 눌렀을 때도 같은 내용) */
function openSearchInfoWindow(anchor) {
  if (!gmapInfoWindow || !gmap || !gmapSearchInfo) return;
  gmapInfoWindow.setContent(buildSearchInfoWindowHtml(gmapSearchInfo));
  if (typeof gmapInfoWindow.open === 'function') {
    try { gmapInfoWindow.open({ map: gmap, anchor }); } catch (e) {
      try { gmapInfoWindow.open(gmap, anchor); } catch (err) { /* ignore */ }
    }
  }
}

/** 검색 미리보기 핀·InfoWindow 가 현재 지도에 그려져 있는가 (테스트·디버그용) */
export function getGoogleMapSearchPreviewState() {
  return {
    hasMarker: !!gmapSearchMarker,
    info: gmapSearchInfo ? { ...gmapSearchInfo } : null,
  };
}

// ---------- v1.7.0: POI 클릭 미리보기 핀 ----------

/** 명시적 좌표 찍기 모드(📍 핀 찍기)에서는 false — POI 클릭을 기존 지도 클릭으로 넘긴다 */
export function setGoogleMapPoiClickEnabled(enabled) {
  gmapPoiClickEnabled = !!enabled;
}

export function getGoogleMapPoiPreviewState() {
  return {
    hasMarker: !!gmapPoiMarker,
    preview: gmapPoiPreview ? { ...gmapPoiPreview } : null,
  };
}

/** 장미색 POI 미리보기 핀 (#E11D48) — 검색 미리보기 핀과 같은 별도 관리(번호 핀·임시 핀과 분리) */
function showPoiPreviewPin(pin = {}) {
  const lat = Number(pin.lat);
  const lng = Number(pin.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (gmapPoiMarker) { removeMarker(gmapPoiMarker); gmapPoiMarker = null; }
  gmapPoiPreview = { placeId: pin.placeId || '', lat, lng };
  if (!gmap) return null;
  const mk = makeMarker({
    lat, lng,
    label: '📍',
    color: '#E11D48',
    title: pin.title || '선택한 장소',
  }, {
    preview: true,
    searchPreview: true,
    onClick: () => { if (typeof gmapCallbacks.onPoiPinClick === 'function') gmapCallbacks.onPoiPinClick(gmapPoiPreview); },
  });
  gmapPoiMarker = mk;
  return mk;
}

/**
 * Google 지도에 번호 핀·순서 Polyline·임시 핀·검색 미리보기 핀을 그린다. 데이터 모양은 map.js 의 buildDayMapData 와 동일.
 * markers: [{ stopId, lat, lng, label, color, title, name, timeText, memo, googleMapsURI, rating, userRatingCount, selected, small }]
 * lines:   [{ points:[[lat,lng],...], solid, color }]
 * previewPin: 지도를 눌러 찍은 임시 핀(드래그 가능·호박색)
 * searchPin:  v1.5.1 검색 결과 미리보기 핀(장미색·별도 관리) — panTo+줌, InfoWindow 자동 열기
 * poiPin:     v1.7.0 지도 POI 아이콘 클릭 미리보기 핀(장미색) — 시트가 열려 있는 동안 유지, panTo 없음
 */
export function renderGoogleMapItems({ markers = [], lines = [], previewPin = null, searchPin = null, poiPin = null, chipPins = null, fit = true } = {}) {
  if (!gmap || !isGoogleMapsReady()) return;
  const mapsApi = getMapsApi();
  if (!mapsApi) return;

  for (const mk of gmapMarkers) removeMarker(mk);
  for (const mk of gmapChipMarkers) removeMarker(mk);
  gmapChipMarkers = [];
  for (const ln of gmapPolylines) { try { if (typeof ln.setMap === 'function') ln.setMap(null); } catch (e) { /* ignore */ } }
  if (gmapPreviewMarker) { removeMarker(gmapPreviewMarker); gmapPreviewMarker = null; }
  if (gmapSearchMarker) { removeMarker(gmapSearchMarker); gmapSearchMarker = null; }
  if (gmapPoiMarker) { removeMarker(gmapPoiMarker); gmapPoiMarker = null; }
  gmapSearchInfo = null;
  gmapPoiPreview = null;
  if (gmapInfoWindow && typeof gmapInfoWindow.close === 'function') { try { gmapInfoWindow.close(); } catch (e) { /* ignore */ } }
  gmapMarkers = [];
  gmapPolylines = [];

  const bounds = [];

  // 순서 동선(Polyline) — 실선 = OSRM 도로 경로, 점선 = 직선 연결
  for (const ln of lines) {
    if (!ln.points || ln.points.length < 2) continue;
    const path = ln.points.map(([lat, lng]) => ({ lat: Number(lat), lng: Number(lng) }));
    const opts = {
      map: gmap,
      path,
      geodesic: true,
      strokeColor: ln.color || '#64748B',
      strokeOpacity: ln.solid ? 0.85 : 0.75,
      strokeWeight: ln.solid ? 4 : 2,
    };
    if (!ln.solid) {
      // Google Maps 점선 패턴
      opts.strokeOpacity = 0;
      opts.icons = [{
        icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.8, strokeColor: ln.color || '#64748B', scale: 3 },
        offset: '0',
        repeat: '14px',
      }];
    }
    const PolylineCtor = mapsApi.Polyline || (window.google && window.google.maps && window.google.maps.Polyline);
    if (typeof PolylineCtor === 'function') {
      try { gmapPolylines.push(new PolylineCtor(opts)); } catch (e) { /* ignore */ }
    }
  }

  // 번호 핀 (카테고리 색·순서 번호 유지)
  for (const m of markers) {
    let mk = null;
    mk = makeMarker(m, {
      onClick: () => {
        if (m.stopId && typeof gmapCallbacks.onMarkerSelect === 'function') gmapCallbacks.onMarkerSelect(m.stopId);
        openGoogleInfoWindow(m, mk);
      },
    });
    if (mk) {
      gmapMarkers.push(mk);
      bounds.push({ lat: m.lat, lng: m.lng });
    }
  }

  // v1.5.1: 검색 결과 미리보기 핀 — 번호 핀·임시 핀과 분리 관리. panTo + 적정 줌, InfoWindow 자동 열기.
  if (searchPin && Number.isFinite(Number(searchPin.lat)) && Number.isFinite(Number(searchPin.lng))) {
    const spLat = Number(searchPin.lat);
    const spLng = Number(searchPin.lng);
    gmapSearchInfo = { ...searchPin, lat: spLat, lng: spLng };
    const sm = makeMarker({
      lat: spLat, lng: spLng,
      label: searchPin.label || '📍',
      color: searchPin.color || '#E11D48',
      title: searchPin.title || searchPin.name || '검색한 장소',
      name: searchPin.name || searchPin.title || '',
    }, {
      preview: true,
      searchPreview: true,
      onClick: () => openSearchInfoWindow(sm),
    });
    if (sm) {
      gmapSearchMarker = sm;
      if (searchPin.focus !== false) {
        const zoom = Number.isFinite(Number(searchPin.zoom)) ? Math.max(10, Math.min(20, Number(searchPin.zoom))) : 16;
        try {
          if (typeof gmap.panTo === 'function') gmap.panTo({ lat: spLat, lng: spLng });
          if (typeof gmap.setZoom === 'function') gmap.setZoom(zoom);
        } catch (e) { /* ignore */ }
      }
      if (searchPin.openInfo !== false) openSearchInfoWindow(sm);
    }
  }

  // v1.7.0: POI 클릭 미리보기 핀 — 시트가 열려 있는 동안 같은 좌표에 장미색 핀 유지 (panTo 없음)
  if (poiPin && Number.isFinite(Number(poiPin.lat)) && Number.isFinite(Number(poiPin.lng)) && !gmapSearchMarker) {
    showPoiPreviewPin({ placeId: poiPin.placeId || '', lat: Number(poiPin.lat), lng: Number(poiPin.lng), title: poiPin.title || poiPin.name || '선택한 장소' });
  }

  // v1.8.0: 카테고리 칩 검색 결과 핀 — 여러 개를 가볍게 표시(짙은 남색 소형 핀 + 번호). fit 범위에는 넣지 않는다(뷰포트가 이미 기준).
  if (Array.isArray(chipPins) && chipPins.length) {
    chipPins.forEach((cp, idx) => {
      const lat = Number(cp && cp.lat);
      const lng = Number(cp && cp.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const num = cp.label != null ? String(cp.label) : String(idx + 1);
      const resultIndex = Number.isFinite(Number(cp.index)) ? Number(cp.index) : idx;
      const cm = makeMarker({
        lat, lng,
        label: num,
        color: cp.color || CHIP_PIN_COLOR,
        small: true,
        chipPin: true,
        title: cp.title || cp.name || `검색 결과 ${num}`,
      }, {
        chipPin: true,
        onClick: () => {
          if (typeof gmapCallbacks.onChipPinClick === 'function') gmapCallbacks.onChipPinClick(resultIndex);
        },
      });
      if (cm) gmapChipMarkers.push(cm);
    });
  }

  // 임시 핀 (드래그 가능)
  if (previewPin && Number.isFinite(previewPin.lat) && Number.isFinite(previewPin.lng)) {
    const pm = makeMarker(
      { lat: previewPin.lat, lng: previewPin.lng, label: previewPin.label || '?', color: '#F59E0B', title: previewPin.title || '임시 핀 — 확인 후 추가하세요' },
      {
        draggable: true,
        preview: true,
        onClick: () => {},
      },
    );
    if (pm) {
      gmapPreviewMarker = pm;
      attachDragEnd(pm, () => {
        const p = readLatLng(pm.position) || (typeof pm.getPosition === 'function' ? readLatLng(pm.getPosition()) : null);
        if (p && typeof gmapCallbacks.onPreviewDrag === 'function') {
          gmapCallbacks.onPreviewDrag({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
        }
      });
      if (fit) bounds.push({ lat: previewPin.lat, lng: previewPin.lng });
      else if (typeof gmap.panTo === 'function') gmap.panTo({ lat: previewPin.lat, lng: previewPin.lng });
    }
  }

  if (fit && bounds.length && !gmapSearchMarker) {
    if (bounds.length === 1) {
      if (typeof gmap.setCenter === 'function') gmap.setCenter(bounds[0]);
      if (typeof gmap.setZoom === 'function') gmap.setZoom(16);
    } else {
      const LatLngBounds = mapsApi.LatLngBounds || (window.google && window.google.maps && window.google.maps.LatLngBounds);
      if (typeof LatLngBounds === 'function' && typeof gmap.fitBounds === 'function') {
        const b = new LatLngBounds();
        for (const p of bounds) b.extend(p);
        gmap.fitBounds(b, { top: 36, right: 36, bottom: 36, left: 36 });
        // fitBounds 뒤 최대 확대를 16 으로 제한한다(maxZoom 16)
        try {
          const mapsEvent = mapsApi.event || (window.google && window.google.maps && window.google.maps.event);
          if (mapsEvent && typeof mapsEvent.addListenerOnce === 'function') {
            mapsEvent.addListenerOnce(gmap, 'idle', () => {
              if (gmap && typeof gmap.getZoom === 'function' && gmap.getZoom() > 16 && typeof gmap.setZoom === 'function') gmap.setZoom(16);
            });
          }
        } catch (e) { /* ignore */ }
      } else if (typeof gmap.fitBounds === 'function') {
        gmap.fitBounds(bounds, { padding: 36 });
      }
    }
  }
  if (typeof gmap.panTo === 'function' && fit && bounds.length === 0) { /* 장소 없음 — 초기 중심 유지 */ }

  // 컨테이너 크기 변경(탭 전환·모바일 펼침·재잠금 후 복귀)에 지도 크기 재계산
  setTimeout(() => {
    try {
      const ev = getMapsEvent();
      if (gmap && ev && typeof ev.trigger === 'function') ev.trigger(gmap, 'resize');
    } catch (e) { /* ignore */ }
  }, 60);
}

/** InfoWindow 안의 「상세 보기」 버튼을 눌렀을 때 지도 쪽에서 닫기(테스트·편의용) */
export function closeGoogleInfoWindow() {
  if (gmapInfoWindow && typeof gmapInfoWindow.close === 'function') {
    try { gmapInfoWindow.close(); } catch (e) { /* ignore */ }
  }
}

/**
 * v1.8.0: 지금 보이는 지도 뷰포트 경계 — { south, west, north, east } 또는 null.
 * 카테고리 칩 검색의 Places locationRestriction.rectangle 에 그대로 전달한다.
 */
export function getGoogleMapBounds() {
  if (!gmap) return null;
  let b = null;
  try { b = typeof gmap.getBounds === 'function' ? gmap.getBounds() : null; } catch (e) { b = null; }
  if (!b) return null;
  const read = (p, k) => {
    if (!p) return NaN;
    return typeof p[k] === 'function' ? Number(p[k]()) : Number(p[k]);
  };
  const ne = typeof b.getNorthEast === 'function' ? b.getNorthEast() : b.northEast;
  const sw = typeof b.getSouthWest === 'function' ? b.getSouthWest() : b.southWest;
  const south = read(sw, 'lat');
  const west = read(sw, 'lng');
  const north = read(ne, 'lat');
  const east = read(ne, 'lng');
  if (![south, west, north, east].every((n) => Number.isFinite(n))) return null;
  if (south >= north || west >= east) return null;
  return { south, west, north, east };
}

/** 모바일 전체 화면 지도 — 해당 좌표로 이동 */
export function panGoogleMapTo(lat, lng) {
  if (!gmap || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  try {
    if (typeof gmap.panTo === 'function') gmap.panTo({ lat, lng });
    if (typeof gmap.getZoom === 'function' && typeof gmap.setZoom === 'function' && gmap.getZoom() < 15) gmap.setZoom(15);
  } catch (e) { /* ignore */ }
}

// ---------- 4) 길찾기 (DirectionsService · 이동수단별) ----------

/**
 * Google Maps 길찾기 조회 (가능한 경우에만).
 * 구버전은 routes 라이브러리를 importLibrary('routes') 로 불러오고, 실패하면 결과로 알려 준다.
 * @param {{lat:number,lng:number}} from
 * @param {{lat:number,lng:number}} to
 * @param {'DRIVING'|'WALKING'|'TRANSIT'} travelMode
 * @returns {Promise<{ok:boolean, distanceM?:number, durationMin?:number, geometry?:Array, travelMode?:string, provider?:string, error?:string, code?:string}>}
 */
export async function queryGoogleDirections(from, to, travelMode = 'DRIVING', { timeoutMs = 8000 } = {}) {
  const tm = ['DRIVING', 'WALKING', 'TRANSIT', 'BICYCLING'].includes(String(travelMode).toUpperCase()) ? String(travelMode).toUpperCase() : 'DRIVING';
  if (!from || !to || !Number.isFinite(from.lat) || !Number.isFinite(from.lng) || !Number.isFinite(to.lat) || !Number.isFinite(to.lng)) {
    return { ok: false, code: 'no-coords', error: '두 장소 모두 좌표가 있어야 경로를 조회할 수 있어요.' };
  }
  if (!isGoogleMapsReady()) return { ok: false, code: 'not-ready', error: 'Google Maps가 준비되지 않았어요.' };
  const g = window.google;
  let routesLib = null;
  if (g && g.maps && typeof g.maps.importLibrary === 'function') {
    try { routesLib = await g.maps.importLibrary('routes'); } catch (e) { routesLib = null; }
  }
  const DS = (routesLib && routesLib.DirectionsService) || (g && g.maps && g.maps.DirectionsService);
  if (typeof DS !== 'function') return { ok: false, code: 'unsupported', error: '이 환경에서는 Google Maps 길찾기를 사용할 수 없어요.' };
  try {
    const service = new DS();
    const result = await new Promise((resolve) => {
      let settled = false;
      const finish = (r, st) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ r, st }); };
      const timer = setTimeout(() => finish(null, 'TIMEOUT'), Math.max(1000, timeoutMs));
      try {
        const req = {
          origin: { lat: from.lat, lng: from.lng },
          destination: { lat: to.lat, lng: to.lng },
          travelMode: tm,
        };
        if (tm === 'TRANSIT') req.transitOptions = { departureTime: new Date() };
        service.route(req, (res, status) => finish(res, status));
      } catch (e) {
        finish(null, 'ERROR');
      }
    });
    if (result.st !== 'OK' || !result.r || !result.r.routes || !result.r.routes[0]) {
      return { ok: false, code: `directions-${result.st || 'error'}`, error: `길찾기 결과를 받지 못했어요 (${result.st || 'ERROR'}).` };
    }
    const route = result.r.routes[0];
    const leg0 = (route.legs && route.legs[0]) || {};
    const distanceM = leg0.distance && Number.isFinite(Number(leg0.distance.value)) ? Math.round(Number(leg0.distance.value)) : null;
    const durationMin = leg0.duration && Number.isFinite(Number(leg0.duration.value)) ? Math.max(1, Math.round(Number(leg0.duration.value) / 60)) : null;
    if (durationMin == null) return { ok: false, code: 'no-duration', error: '길찾기 소요시간이 없어요.' };
    const path = Array.isArray(route.overview_path) ? route.overview_path : [];
    const geometry = path.map((p) => {
      const lat = typeof p.lat === 'function' ? p.lat() : Number(p.lat);
      const lng = typeof p.lng === 'function' ? p.lng() : Number(p.lng);
      return [lat, lng];
    }).filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
    return { ok: true, distanceM, durationMin, geometry, travelMode: tm, provider: 'google' };
  } catch (e) {
    return { ok: false, code: 'directions-error', error: `길찾기 조회 실패: ${e && e.message ? e.message : e}` };
  }
}

/**
 * v1.6.0: 웨이포인트 일괄 길찾기 — 한 번의 DirectionsService 호출로 하루치 구간 legs[] 를 받는다.
 * points = [출발, 경유1, …, 도착] (최대 25지점 = 24구간). transit 은 웨이포인트 제약이 있어 호출부에서 구간별로 나눈다.
 * @returns {Promise<{ok:boolean, legs?:Array<{distanceM:number|null,durationMin:number|null,geometry:Array<[number,number]>}>, travelMode?:string, provider?:string, error?:string, code?:string}>}
 */
export async function queryGoogleDirectionsMulti(points, travelMode = 'DRIVING', { timeoutMs = 12000 } = {}) {
  const tm = ['DRIVING', 'WALKING', 'TRANSIT', 'BICYCLING'].includes(String(travelMode).toUpperCase()) ? String(travelMode).toUpperCase() : 'DRIVING';
  if (!Array.isArray(points) || points.length < 2) return { ok: false, code: 'no-points', error: '경로를 조회할 지점이 부족해요.' };
  if (points.some((p) => !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng))) return { ok: false, code: 'no-coords', error: '모든 지점에 좌표가 있어야 경로를 조회할 수 있어요.' };
  if (points.length > 25) return { ok: false, code: 'too-many-points', error: '한 번에 최대 25개 지점까지 조회할 수 있어요.' };
  if (!isGoogleMapsReady()) return { ok: false, code: 'not-ready', error: 'Google Maps가 준비되지 않았어요.' };
  const g = window.google;
  let routesLib = null;
  if (g && g.maps && typeof g.maps.importLibrary === 'function') {
    try { routesLib = await g.maps.importLibrary('routes'); } catch (e) { routesLib = null; }
  }
  const DS = (routesLib && routesLib.DirectionsService) || (g && g.maps && g.maps.DirectionsService);
  if (typeof DS !== 'function') return { ok: false, code: 'unsupported', error: '이 환경에서는 Google Maps 길찾기를 사용할 수 없어요.' };
  const toLatLng = (p) => ({ lat: p.lat, lng: p.lng });
  const origin = toLatLng(points[0]);
  const destination = toLatLng(points[points.length - 1]);
  const waypoints = points.slice(1, -1).map((p) => ({ location: toLatLng(p), stopover: false }));
  try {
    const service = new DS();
    const result = await new Promise((resolve) => {
      let settled = false;
      const finish = (r, st) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ r, st }); };
      const timer = setTimeout(() => finish(null, 'TIMEOUT'), Math.max(1000, timeoutMs));
      try {
        const req = { origin, destination, travelMode: tm, optimizeWaypoints: false };
        if (waypoints.length) req.waypoints = waypoints;
        if (tm === 'TRANSIT') req.transitOptions = { departureTime: new Date() };
        service.route(req, (res, status) => finish(res, status));
      } catch (e) {
        finish(null, 'ERROR');
      }
    });
    if (result.st !== 'OK' || !result.r || !result.r.routes || !result.r.routes[0]) {
      return { ok: false, code: `directions-${result.st || 'error'}`, error: `길찾기 결과를 받지 못했어요 (${result.st || 'ERROR'}).` };
    }
    const route = result.r.routes[0];
    const rawLegs = Array.isArray(route.legs) ? route.legs : [];
    if (rawLegs.length !== points.length - 1) {
      return { ok: false, code: 'leg-count-mismatch', error: `경로 구간 수가 맞지 않아요 (${rawLegs.length}/${points.length - 1}).` };
    }
    const toPair = (p) => {
      if (!p) return null;
      const lat = typeof p.lat === 'function' ? p.lat() : Number(p.lat);
      const lng = typeof p.lng === 'function' ? p.lng() : Number(p.lng);
      return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
    };
    const legs = rawLegs.map((leg, i) => {
      const dist = leg && leg.distance && Number.isFinite(Number(leg.distance.value)) ? Math.round(Number(leg.distance.value)) : null;
      const dur = leg && leg.duration && Number.isFinite(Number(leg.duration.value)) ? Math.max(1, Math.round(Number(leg.duration.value) / 60)) : null;
      const pts = [];
      const pushPt = (p) => {
        const pair = toPair(p);
        if (!pair) return;
        const last = pts[pts.length - 1];
        if (!last || last[0] !== pair[0] || last[1] !== pair[1]) pts.push(pair);
      };
      const steps = leg && Array.isArray(leg.steps) ? leg.steps : [];
      for (const step of steps) {
        const path = step && Array.isArray(step.path) ? step.path : [];
        for (const p of path) pushPt(p);
      }
      if (pts.length < 2) {
        pushPt(leg && leg.start_location ? leg.start_location : points[i]);
        pushPt(leg && leg.end_location ? leg.end_location : points[i + 1]);
      }
      return { distanceM: dist, durationMin: dur, geometry: pts };
    });
    if (legs.some((lg) => lg.durationMin == null)) return { ok: false, code: 'no-duration', error: '일부 구간의 소요시간이 없어요.' };
    return { ok: true, legs, travelMode: tm, provider: 'google' };
  } catch (e) {
    return { ok: false, code: 'directions-error', error: `길찾기 조회 실패: ${e && e.message ? e.message : e}` };
  }
}

/** 테스트용: 가짜 google 객체를 주입해 지도 마운트/렌더를 검증할 때 사용 */
export function __setGoogleForTest(googleObj) {
  if (typeof window === 'undefined') return;
  window.google = googleObj;
}

/** 테스트용: DirectionsService 일괄 조회를 바로 검증할 수 있게 로더를 ready 상태로 둔다 */
export function __setGoogleDirectionsForTest(googleObj) {
  if (typeof window === 'undefined') return;
  window.google = googleObj;
  loaderState = { key: loaderState.key || 'test-key', status: 'ready', error: '', code: '' };
}
