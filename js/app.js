// js/app.js — 공유 여행 플래너 PWA · Phase 1 MVP 앱 컨트롤러
// 화면: 오늘 · 일정 · 후보·투표 · 체크·배정 · 가계부 · 공유·AI

import {
  APP_VERSION, SCHEMA_VERSION, CATS, CAT_ORDER, LEG_MODES, BOOKING_STATUS, CURRENCIES,
  CURRENCY_SYMBOL, CHECK_GROUPS, EXPENSE_CATS, EDITABLE_ROLES, DEFAULT_ROUNDING_RULE,
} from './schema.js';
import {
  parseTime, isValidTime, formatTimeParts, formatTimeWithDay, formatDuration, formatDistance,
  formatDateKo, formatDateTimeInTz, nowInTz, isoNow, diffDays, weekdayKo, addDays, computeItinerary,
  departByForRow, isZeroMeterDuplicate, haversineMeters, isValidLat, isValidLng, formatTime, TZ_ABBR,
  travelModeForLegMode, isComputedLegSource, legDurationUsable,
  explicitEndMin, computeStopEndMin, effectiveDurationMin,
} from './time.js';
import { TripStore, computeSettlement, validateImportDoc, UNDO_LIMIT } from './store.js';
import { buildBaliSeed, buildDemoTrip, SEED_VERSION } from './seed.js';
import * as MapApi from './map.js';
import {
  MAPS_CONFIG, GOOGLE_MAPS_SITE_RESTRICTION, getGoogleMapsApiKey, setGoogleMapsApiKey,
  clearGoogleMapsApiKey, isGoogleMapsConfigured, maskGoogleMapsApiKey, getGoogleMapsKeySource,
} from './maps-config.js';
import * as GMapApi from './gmaps.js';
import { validatePatch, parsePatchText, applyValidatedPatch, buildAISnapshot } from './ai-patch.js';
import {
  buildPrintHTML, buildCompanionHtml, buildICS, buildExpenseCSV, downloadFile, copyText, exportFilename, escHtml, shareHtmlFile,
} from './export.js';
import * as WeatherApi from './weather.js';
import * as DayPlanApi from './dayroutes.js';
import {
  fetchLatestRates, mergeFetchedRates, summarizeRateStatus, isAutoRateSource, isSampleRateSource,
  convertToKRW, RATE_SOURCE_BASE, RATE_SOURCE_MANUAL, RATE_SOURCE_SAMPLE,
} from './rates.js';
import { isUnlocked, markUnlocked, clearUnlocked } from './auth.js';
import { createGate } from './gate.js';
// v1.9.0: 듀얼 테마(다크 글래스 ↔ 클래식 라이트) · 오늘 대시보드 도우미
import {
  loadSkin, saveSkin, toggleSkin, skinLabel, skinIcon, skinThemeColor, resolveRootTheme,
  SKIN_GLASS, SKIN_CLASSIC, THEME_KEY,
} from './theme.js';
import {
  computeProgress, buildProgressRing, travelTotals, buildBudgetSummary, buildDonutSvg,
  buildChecklistProgress, rankCandidates, buildBookingSummary, extractFlights, buildRoutePreviewSvg,
  buildNextDaySummary,
} from './dashboard.js';

const UI_KEY = 'trip_app_ui_v1';
const store = new TripStore();

const VIEWS = [
  { id: 'today', label: '오늘', icon: '☀️' },
  { id: 'plan', label: '일정', icon: '🗓️' },
  { id: 'wishlist', label: '후보·투표', icon: '🗳️' },
  { id: 'check', label: '체크·배정', icon: '✅' },
  { id: 'budget', label: '가계부', icon: '💰' },
  { id: 'share', label: '공유·AI', icon: '🔗' },
];

const ui = {
  view: 'today',
  dayId: null,
  variantView: {},
  editMode: false,
  selectedStopId: null,
  sheet: null,
  modal: null,
  mapScope: 'day',
  mapMode: 'auto',
  mapCollapsed: true,
  mapVersion: 0,
  me: 'm1',
  theme: 'auto',
  skin: loadSkin(), // v1.9.0: 'glass'(다크 글래스 · 기본) | 'classic'(클래식 라이트)
  rateCur: 'IDR', // v1.9.1: 환율 보기 통화 선택 (오늘 타일 · 가계부 공용)
  rateAmount: '', // v1.9.1: 환율 간편 환산 입력 금액
  pinMode: false,
  previewPin: null,
  search: {
    query: '', results: [], error: '', loading: false, open: false, cached: false, provider: 'google', note: '',
    selectedIndex: null, detail: null, sheetCollapsed: false, // v1.5.1: 목록 ↔ 지도 미리보기 핀·InfoWindow 연동
    // v1.8.0: 지도 위 플로팅 검색 — 검색창 너비 드롭다운 · 최근 검색 기록 2개 · 카테고리 칩(뷰포트 즉시 검색)
    dropdownOpen: false, focused: false, recent: [], activeChip: '', source: '', resultsQuery: '',
  },
  mapEngine: { active: 'google', status: 'idle', error: '', code: '' }, // Google Maps 한국어 단일 엔진 · idle/loading/ready/error
  exportOpts: { includeMemos: false, includeBookingRef: false, includePhotos: false },
  printOpts: { mode: 'all', dayId: null, includeMemos: false, includeBookingRef: false },
  aiText: '',
  aiResult: null,
  importText: '',
  importResult: null,
  revealVouchers: false,
  lastBackupAt: '',
  suppressRender: false,
  // v1.4.0 신규 UI 상태
  mobileMapOpen: false,
  mobileMapStopId: null,
  tripsCache: null,
  mmDetail: null,
  poi: null, // v1.7.0: 지도 POI 상세 시트 상태 (개요·리뷰·사진 지연 로딩 + 라이트박스 + placeId 별 캐시)
};

const esc = escHtml;
let locked = true;      // 비밀번호 게이트 잠김 여부 — 잠겨 있으면 앱은 아무것도 렌더하지 않는다
let appStarted = false; // store.init·이벤트 등록을 한 번만 하기 위한 플래그
let gate = null;
let mapCanvasEl = null;
let lastMapFitKey = '';
let todayMapCanvasEl = null; // v1.9.1: 오늘 탭 동선 지도 캔버스 (일정 탭 지도와 분리 · 탭 전환 시 정리)
let lastTodayMapFitKey = '';
let lastTodayMapSig = ''; // v1.9.1: 오늘 지도에 그린 데이터 서명 — 30초 시계 재렌더 때 핀을 불필요하게 다시 그리지 않는다
let dragStopId = null;
let photoBusy = false;
const weatherPending = new Set(); // 좌표별 날씨 요청 1회만 — 렌더마다 fetch 가 쌓이지 않게

// ---------- 유틸 ----------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const val = (sel) => { const el = $(sel); return el ? el.value : ''; };
const checked = (sel) => { const el = $(sel); return !!(el && el.checked); };

function toast(msg, kind = '', ms = 2800) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const div = document.createElement('div');
  div.className = `toast${kind ? ` toast-${kind}` : ''}`;
  div.textContent = msg;
  root.appendChild(div);
  setTimeout(() => { try { div.remove(); } catch (e) { /* ignore */ } }, ms);
}

function saveUI() {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({
      view: ui.view, dayId: ui.dayId, mapScope: ui.mapScope, mapMode: ui.mapMode,
      mapCollapsed: ui.mapCollapsed, me: ui.me, theme: ui.theme,
      rateCur: ui.rateCur,
      exportOpts: ui.exportOpts, printOpts: ui.printOpts, lastBackupAt: ui.lastBackupAt,
    }));
  } catch (e) { /* localStorage 불가 무시 */ }
}

function loadUI() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) || '{}') || {};
    if (VIEWS.some((v) => v.id === raw.view)) ui.view = raw.view;
    if (typeof raw.dayId === 'string') ui.dayId = raw.dayId;
    if (['day', 'all'].includes(raw.mapScope)) ui.mapScope = raw.mapScope;
    if (['auto', 'map', 'diagram'].includes(raw.mapMode)) ui.mapMode = raw.mapMode;
    if (typeof raw.mapCollapsed === 'boolean') ui.mapCollapsed = raw.mapCollapsed;
    if (typeof raw.me === 'string') ui.me = raw.me;
    if (['auto', 'light', 'dark'].includes(raw.theme)) ui.theme = raw.theme;
    if (CURRENCIES.includes(raw.rateCur) && raw.rateCur !== 'KRW') ui.rateCur = raw.rateCur;
    if (raw.exportOpts && typeof raw.exportOpts === 'object') ui.exportOpts = { ...ui.exportOpts, ...raw.exportOpts };
    if (raw.printOpts && typeof raw.printOpts === 'object') ui.printOpts = { ...ui.printOpts, ...raw.printOpts };
    if (typeof raw.lastBackupAt === 'string') ui.lastBackupAt = raw.lastBackupAt;
  } catch (e) { /* ignore */ }
}

function applyTheme() {
  const root = document.documentElement;
  const rt = resolveRootTheme(ui.skin, ui.theme);
  root.dataset.skin = rt.skin;
  if (rt.theme === undefined) delete root.dataset.theme;
  else root.dataset.theme = rt.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', skinThemeColor(rt.skin));
  if (document.body && document.body.classList) document.body.classList.toggle('is-skin-classic', rt.skin === SKIN_CLASSIC);
  // v1.9.1: 지도는 두 테마 모두 클래식 Google 지도 타일/스타일 그대로 (다크 스타일 오버라이드 제거 — 한글 라벨·범례 유지)
  try {
    GMapApi.setGoogleMapDarkMode(false);
    GMapApi.applyGoogleMapTheme();
  } catch (e) { /* 지도 엔진 미로드 무시 */ }
}

/** v1.9.0: 테마 전환 — localStorage['trip_planner_theme_v1'] 저장 후 즉시 반영 */
function setSkin(skin, { silent = false } = {}) {
  ui.skin = saveSkin(skin);
  applyTheme();
  saveUI();
  if (!silent) {
    toast(ui.skin === SKIN_GLASS ? '다크 글래스 테마로 전환했어요.' : '클래식 라이트 테마로 전환했어요. 이 기기에 유지됩니다.', 'ok', 2200);
  }
  return ui.skin;
}

function isOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

const safeHttpUrl = (u) => {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
};

function telHref(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : '';
}

// ---------- 지도 엔진 (Google Maps 한국어 단일 엔진 · 연결 실패/오프라인 시 오프라인 순서도) ----------

let mapLoadSeq = 0;         // Google Maps 로드 세대 번호 — 늦게 도착한 이전 결과 무시용
const MAP_LOADING_TEXT = 'Google Maps 한국어 지도를 불러오는 중…';
const MAP_NO_KEY_MESSAGE = 'Google Maps API 키가 설정되지 않았어요. 오프라인 순서도로 표시합니다.';
const MAP_OFFLINE_MESSAGE = '오프라인 상태예요. 오프라인 순서도로 표시합니다. 온라인이 되면 Google 지도에 다시 연결합니다.';
const MAP_LOAD_FALLBACK_MESSAGE = 'Google Maps를 불러오지 못했어요. 지금은 오프라인 순서도로 표시합니다.';
const MAP_MOUNT_FALLBACK_MESSAGE = 'Google 지도를 표시하지 못했어요. 오프라인 순서도로 표시합니다.';

/** 지금 실제로 사용 가능한 Google 지도인가 (키 있음 + 로드 성공 + 인증 오류 없음) */
function hasGoogleMapActive() {
  return ui.mapEngine.status === 'ready' && GMapApi.isGoogleMapsReady();
}

function destroyMapEngines() {
  GMapApi.destroyGoogleMap();
  if (mapCanvasEl) {
    if (mapCanvasEl.parentNode) mapCanvasEl.parentNode.removeChild(mapCanvasEl);
    mapCanvasEl.innerHTML = '';
    mapCanvasEl = null;
  }
  // 모바일 전체 화면 지도 캔버스(#mm-map-canvas)의 이전 자식도 비운다
  const mmCanvas = typeof document !== 'undefined' ? document.getElementById('mm-map-canvas') : null;
  if (mmCanvas) mmCanvas.innerHTML = '';
  // v1.9.1: 오늘 탭 동선 지도 캔버스도 비운다
  if (todayMapCanvasEl) todayMapCanvasEl.innerHTML = '';
  lastMapFitKey = '';
  lastTodayMapFitKey = '';
  lastTodayMapSig = '';
}

/** 오류 원인 문구에 API 키 원문이 섞이지 않도록 지우고 길이를 제한한다 (mount-error 표시용 안전장치) */
function scrubKeyFromText(text) {
  let s = String(text == null ? '' : text);
  const key = getGoogleMapsApiKey();
  if (key && key.length >= 6) s = s.split(key).join('••••••••');
  return s.slice(0, 240);
}

function startGoogleMapsLoad() {
  const key = getGoogleMapsApiKey();
  if (!key) {
    ui.mapEngine = { active: 'google', status: 'error', error: MAP_NO_KEY_MESSAGE, code: 'no-key' };
    destroyMapEngines();
    scheduleRender();
    return;
  }
  if (!isOnline()) {
    ui.mapEngine = { active: 'google', status: 'error', error: MAP_OFFLINE_MESSAGE, code: 'offline' };
    destroyMapEngines();
    scheduleRender();
    return;
  }
  const seq = ++mapLoadSeq; // 같은 키 재시도·다른 키 저장이 겹쳐도 이전 로드 결과가 새 상태를 덮지 않게
  ui.mapEngine = { active: 'google', status: 'loading', error: '', code: '' };
  scheduleRender(); // 첫 렌더부터 'Google Maps 연결 중'을 보여 주고, 그동안은 오프라인 순서도를 보여 준다
  GMapApi.loadGoogleMaps(key, { language: MAPS_CONFIG.language, region: MAPS_CONFIG.region }).then((res) => {
    if (seq !== mapLoadSeq) return; // 더 새로운 로드가 시작됐으면 이 결과는 버린다
    if (res && res.code === 'superseded') return; // 로더가 리셋된 뒤 끝난 이전 요청 — 무시
    if (res && res.ok) {
      ui.mapEngine = { active: 'google', status: 'ready', error: '', code: '' };
      destroyMapEngines();
      toast('Google Maps 한국어 지도를 연결했어요.', 'ok');
      scheduleRender();
    } else {
      ui.mapEngine = {
        active: 'google', status: 'error',
        error: (res && res.error) || MAP_LOAD_FALLBACK_MESSAGE,
        code: (res && res.code) || 'load-error',
      };
      destroyMapEngines();
      toast(ui.mapEngine.error, 'danger', 5600);
      scheduleRender();
    }
  });
}

/** 키 저장·삭제·온라인 복귀·다시 연결 뒤 엔진 상태를 다시 맞춘다 */
function refreshMapEngine() {
  mapLoadSeq += 1; // 진행 중이던 이전 로드는 무효화
  startGoogleMapsLoad();
}

function initMapEngine() {
  GMapApi.onGoogleMapsError(({ message, code }) => {
    // 이미 로드된 뒤 gm_authFailure 가 늦게 발생한 경우 — 즉시 오프라인 순서도로 전환 + 안내
    if (!hasGoogleMapActive() && ui.mapEngine.status === 'error' && ui.mapEngine.code === (code || 'auth-failure')) return;
    ui.mapEngine = { active: 'google', status: 'error', error: message || GMapApi.GOOGLE_AUTH_FAILURE_MESSAGE, code: code || 'auth-failure' };
    destroyMapEngines();
    toast(ui.mapEngine.error, 'danger', 6000);
    scheduleRender();
  });
  refreshMapEngine();
}

function describeMapEngine() {
  const key = getGoogleMapsApiKey();
  const active = hasGoogleMapActive();
  const loading = ui.mapEngine.status === 'loading';
  return {
    active: 'google',
    ready: active,
    loading,
    label: active ? 'Google Maps 한국어 활성' : loading ? 'Google Maps 연결 중…' : ui.mapEngine.status === 'error' ? '오프라인 순서도 표시 중' : 'Google Maps 한국어 대기',
    status: ui.mapEngine.status,
    error: ui.mapEngine.error,
    code: ui.mapEngine.code,
    keyMasked: key ? maskGoogleMapsApiKey(key) : '',
    keySource: getGoogleMapsKeySource(),
  };
}

function activeMembers() {
  return store.getTrip()?.members || [];
}

function variantFor(day) {
  const v = ui.variantView[day.id];
  if (v && day.variants.some((x) => x.id === v)) return v;
  return day.adoptedVariantId;
}

function dayContext(dayId) {
  const days = store.getDays();
  const day = store.getDay(dayId) || days[0];
  if (!day) return null;
  const variantId = variantFor(day);
  const variant = day.variants.find((v) => v.id === variantId) || day.variants[0];
  const items = store.getVariantItems(day.id, variant.id);
  const stops = items.filter((x) => x.type !== 'note');
  const rows = computeItinerary(stops, store.legLookup());
  return { day, variant, items, stops, rows };
}

function adoptedContext(day) {
  const variant = day.variants.find((v) => v.id === day.adoptedVariantId) || day.variants[0];
  if (!variant) return { day, variant: null, items: [], stops: [], rows: [] };
  const items = store.getVariantItems(day.id, variant.id);
  const stops = items.filter((x) => x.type !== 'note');
  const rows = computeItinerary(stops, store.legLookup());
  return { day, variant, items, stops, rows };
}

function isDiagramOn() {
  if (ui.mapMode === 'diagram') return true;
  if (ui.mapMode === 'auto' && !isOnline()) return true;
  return !hasGoogleMapActive();
}

function bookingPillClass(status) {
  const s = String(status || '');
  if (s.includes('완료') && !s.includes('대조')) return 'pill-ok';
  if (s.includes('대조') || s.includes('필요') || s.includes('진행')) return 'pill-warn';
  if (s === '취소') return 'pill-danger';
  return '';
}

function offsetDayLabel(dayOffset) {
  return dayOffset > 0 ? `+${dayOffset}일` : '';
}

/** 여유(분) 값이 null·undefined·NaN·빈 문자열이면 null — '여유 null분' 같은 표시를 막는다 */
function finiteSlackMinutes(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function liveSlack(rows, localMinutes, live) {
  const fixedRows = rows.filter((r) => r.stop.fixed && r.plannedStartMin != null);
  if (!fixedRows.length) return null;
  const target = live
    ? (fixedRows.find((r) => (r.startMin ?? r.plannedStartMin) >= localMinutes) || null)
    : fixedRows[0];
  if (!target) return null;
  let type = 'ok';
  let slack = null;
  let firstStopLive = false;
  if (target.index > 0) {
    if (target.arriveFromPrevMin == null) type = 'unknown';
    else {
      const d = target.plannedStartMin - target.arriveFromPrevMin;
      if (d < 0) { type = 'delay'; slack = -d; } else { slack = d; type = d <= 10 ? 'tight' : 'ok'; }
    }
  } else if (live) {
    firstStopLive = true;
    const d = target.plannedStartMin - localMinutes;
    slack = d;
    type = d < 0 ? 'delay' : d <= 10 ? 'tight' : 'ok';
  }
  return { target, type, slack, firstStopLive };
}

function traversalModeForLeg(leg) {
  const m = leg?.mode || 'car';
  if (m === 'walk') return 'walking';
  if (m === 'transit' || m === 'shuttle') return 'transit';
  return 'driving';
}

// ---------- 오늘 모델 ----------

function computeTodayModel() {
  const trip = store.getTrip();
  const now = new Date();
  const localTz = trip.localTz || 'Asia/Makassar';
  const homeTz = trip.homeTz || 'Asia/Seoul';
  const local = nowInTz(localTz, now);
  const home = nowInTz(homeTz, now);
  const days = store.getDays();
  const phase = trip.startDate && local.date < trip.startDate ? 'before' : (trip.endDate && local.date > trip.endDate ? 'after' : 'during');
  let day = days.find((d) => d.date === local.date) || null;
  let isPreview = false;
  if (!day) {
    if (phase === 'before') { day = days.find((d) => d.date >= trip.startDate) || days[0]; isPreview = true; }
    else if (phase === 'after') { day = days[days.length - 1]; isPreview = true; }
    else { day = days.find((d) => d.date >= local.date) || days[days.length - 1]; isPreview = !!day; }
  }
  if (!day) return { trip, local, home, phase, day: null, rows: [], nextRow: null, isPreview, nextIsTomorrow: false, inProgress: false, dday: null, slack: null, depart: null };

  let ctx = adoptedContext(day);
  let activeDay = ctx.day;
  let rows = ctx.rows;
  let nextRow = null;
  let nextIsTomorrow = false;
  let inProgress = false;

  if (phase === 'during' && !isPreview) {
    nextRow = rows.find((r) => r.endMin != null && local.minutes < r.endMin)
      || rows.find((r) => r.endMin == null)
      || null;
    inProgress = !!nextRow && nextRow.startMin != null && local.minutes >= nextRow.startMin;
    if (!nextRow) {
      const nx = days.find((d) => d.date > local.date);
      if (nx) {
        const nctx = adoptedContext(nx);
        activeDay = nctx.day; rows = nctx.rows; nextRow = nctx.rows[0] || null; nextIsTomorrow = true;
        if (nextRow && nextRow.endMin != null && nextRow.endMin <= 0) nextRow = nctx.rows[1] || null;
      }
    }
  } else {
    nextRow = rows[0] || null;
  }

  let dday = null;
  if (trip.startDate) {
    const d = diffDays(local.date, trip.startDate);
    dday = d;
  }
  const live = phase === 'during' && !isPreview && !nextIsTomorrow;
  const slack = liveSlack(rows, local.minutes, live);
  const depart = nextRow ? departByForRow(nextRow) : null;
  return { trip, local, home, phase, day: activeDay, rows, nextRow, isPreview, nextIsTomorrow, inProgress, dday, slack, depart };
}

// ---------- 렌더: 최상위 ----------

let renderQueued = false;

function scheduleRender() {
  if (ui.suppressRender) { renderQueued = true; return; }
  render();
}

function render() {
  if (locked) return;
  if (!store.getTrip()) return;
  const trip = store.getTrip();
  if (!activeMembers().some((m) => m.personId === ui.me)) ui.me = activeMembers()[0]?.personId || 'm1';
  if (ui.view === 'plan' && !store.getDay(ui.dayId)) ui.dayId = store.getDays()[0]?.id || null;
  // v1.8.0: 플로팅 검색 입력창에 포커스가 있으면 innerHTML 재렌더 뒤에도 포커스·커서를 유지한다
  const searchFocus = captureSearchFocus();
  renderTopbar();
  renderNav();
  renderView();
  renderSheet();
  renderModal();
  if (ui.view === 'plan') afterRenderPlan();
  else if (ui.view === 'today') afterRenderToday();
  else cleanupTodayRouteMap();
  if (searchFocus) restoreSearchFocus(searchFocus);
}

function renderTopbar() {
  const el = document.getElementById('topbar');
  if (!el) return;
  const trip = store.getTrip();
  const members = activeMembers();
  const themeIcon = ui.theme === 'auto' ? '🌓' : ui.theme === 'dark' ? '🌙' : '☀️';
  const glassOn = ui.skin === SKIN_GLASS;
  el.innerHTML = `
    <div class="brand"><span class="brand-mark">🧭</span><span class="brand-name">대위의 공유 여행 플래너</span></div>
    <button class="trip-title-btn trip-chip" data-action="open-trips" title="여행 목록 — 전환 · 새 여행 · 복제 · 이름 수정 · 삭제">✈️ ${esc(trip.title || '여행')} ▾</button>
    <nav class="top-tabs" aria-label="주요 화면">
      ${VIEWS.map((v) => `<button class="top-tab${ui.view === v.id ? ' is-active' : ''}" data-action="nav-view" data-view="${v.id}">${v.label}</button>`).join('')}
    </nav>
    <div class="top-spacer"></div>
    <div class="top-actions">
      <span class="pill ${isOnline() ? 'pill-ok' : 'pill-warn'}" title="Phase 1은 기기 로컬 저장만 사용합니다">${isOnline() ? '● 온라인' : '◌ 오프라인'}</span>
      <button class="icon-btn top-member-btn" data-action="open-members" title="멤버 관리 (추가 · 이름 수정 · 삭제)" aria-label="멤버 관리">👥</button>
      <select class="top-select" data-change="set-me" title="나(기록자) 선택">
        ${members.map((m) => `<option value="${esc(m.personId)}"${m.personId === ui.me ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}
      </select>
      <button class="icon-btn" data-action="undo" ${store.canUndo() ? '' : 'disabled'} title="${store.canUndo() ? `되돌리기: ${esc(store.undoLabel())}` : '되돌릴 변경 없음'}">↶ ${store.undoDepth()}</button>
      <button class="icon-btn skin-toggle${glassOn ? ' is-active' : ''}" data-action="toggle-skin" aria-pressed="${glassOn}" title="화면 테마: ${skinLabel(ui.skin)} — 누르면 ${glassOn ? '클래식 라이트' : '다크 글래스'}(으)로 전환" aria-label="화면 테마 전환 (다크 글래스 ↔ 클래식 라이트)">${skinIcon(ui.skin)}<span class="skin-toggle-label">${skinLabel(ui.skin)}</span></button>
      <button class="icon-btn legacy-theme-btn" data-action="cycle-theme" title="테마: 자동/라이트/다크 (호환)">${themeIcon}</button>
    </div>`;
}

function renderNav() {
  const el = document.getElementById('bottom-nav');
  if (!el) return;
  el.innerHTML = VIEWS.map((v) => `
    <button class="nav-item${ui.view === v.id ? ' is-active' : ''}" data-action="nav-view" data-view="${v.id}">
      <span class="nav-ico" aria-hidden="true">${v.icon}</span><span>${v.label}</span>
    </button>`).join('');
}

function renderView() {
  const root = document.getElementById('view-root');
  if (!root) return;
  let html = '';
  switch (ui.view) {
    case 'today': html = renderTodayView(); break;
    case 'plan': html = renderPlanView(); break;
    case 'wishlist': html = renderWishlistView(); break;
    case 'check': html = renderCheckView(); break;
    case 'budget': html = renderBudgetView(); break;
    case 'share': html = renderShareView(); break;
    default: html = renderTodayView();
  }
  root.innerHTML = html;
}

// ---------- v1.6.0: 날씨 표시 도우미 (Open-Meteo · 좌표별 3시간 캐시) ----------

function firstValidCoordStop(stops) {
  return (stops || []).find((s) => s && s.type !== 'note' && isValidLat(s.lat) && isValidLng(s.lng)) || null;
}

function weatherFetchOnce(coord) {
  if (!isOnline()) return;
  if (typeof fetch !== 'function') return;
  const key = WeatherApi.coordCacheKey(coord.lat, coord.lng);
  if (weatherPending.has(key)) return;
  weatherPending.add(key);
  WeatherApi.ensureWeather({ lat: coord.lat, lng: coord.lng, fetchImpl: fetch })
    .then((r) => { if (r && r.fetched && !locked) scheduleRender(); })
    .catch(() => {})
    .finally(() => weatherPending.delete(key));
}

/** 좌표가 있는 특정 장소 기준 날씨 정보(동기) + 필요하면 백그라운드 조회 */
function weatherInfoForStop(day, stop) {
  if (!stop || !isValidLat(stop.lat) || !isValidLng(stop.lng)) return { state: 'no-coord', line: '이 날은 좌표가 있는 장소가 없어 날씨를 표시할 수 없어요.' };
  weatherFetchOnce(stop);
  const res = WeatherApi.lookupForecastSync({ lat: stop.lat, lng: stop.lng, date: day.date });
  if (res.status === 'ok') {
    const d = WeatherApi.describeForecast(res.forecast);
    return { state: 'ok', icon: d.icon, label: d.label, line: d.line, rain: d.rain, coordTitle: stop.title, fetchedAt: res.fetchedAt };
  }
  if (res.status === 'out-of-range') {
    return {
      state: 'out-of-range',
      line: res.reason === 'past' ? '지난 날짜 — 예보 없음' : WeatherApi.WEATHER_OUT_OF_RANGE_TEXT,
    };
  }
  if (!isOnline()) return { state: 'offline', line: '오프라인 — 날씨는 온라인일 때 표시됩니다.' };
  if (res.status === 'error') return { state: 'error', line: '날씨를 불러오지 못했어요 — 잠시 뒤 다시 확인합니다.' };
  return { state: 'loading', line: '날씨 불러오는 중…' };
}

/** 그날 첫 유효 좌표 장소 기준 날씨 정보(동기) + 필요하면 백그라운드 조회 */
function dayWeatherInfo(day, stops) {
  const coord = firstValidCoordStop(stops);
  if (!coord) return { state: 'no-coord', line: '이 날은 좌표가 있는 장소가 없어 날씨를 표시할 수 없어요.' };
  return weatherInfoForStop(day, coord);
}

/** v1.9.0: 오늘 대시보드 4-타일 카드 안의 날씨 타일 (기존 .weather-card 클래스 유지) */
function renderTodayWeatherCard(m) {
  const stops = adoptedContext(m.day).stops;
  const info = dayWeatherInfo(m.day, stops);
  const kicker = (m.phase === 'during' && !m.isPreview) ? '오늘 날씨' : '여행일 날씨';
  const head = `${kicker} · Day ${m.day.dayNum} ${formatDateKo(m.day.date)}`;
  if (info.state === 'ok') {
    return `<div class="glass-tile weather-card" data-weather-state="ok">
      <div class="wc-head"><span class="wc-kicker">${esc(head)}</span>${info.rain ? '<span class="pill pill-warn">🌧 비 가능 — 플랜 B 확인</span>' : ''}</div>
      <div class="wc-main"><span class="wc-icon">${esc(info.icon)}</span> <strong>${esc(info.label)}</strong></div>
      <div class="wc-line">${esc(info.line)}</div>
      <div class="hint mt-4">${esc(WeatherApi.WEATHER_ATTRIBUTION)} · 참고용, 방문 전 재확인</div>
    </div>`;
  }
  const extra = info.state === 'out-of-range' ? '<div class="hint mt-4">Open-Meteo 예보는 최대 16일이라 날짜가 가까워지면 자동으로 표시됩니다.</div>' : '';
  return `<div class="glass-tile weather-card" data-weather-state="${esc(info.state)}">
    <div class="wc-head"><span class="wc-kicker">${esc(head)}</span></div>
    <div class="wc-main"><span class="wc-line">🌦 ${esc(info.line)}</span></div>
    ${extra}
  </div>`;
}

// ---------- 오늘 화면 ----------

function renderTodayView() {
  const m = computeTodayModel();
  const trip = m.trip;
  const ready = offlineReadiness();

  let ddayLine = '';
  if (m.phase === 'before' && m.dday != null) ddayLine = `<div class="dday-badge">여행 시작까지 D-${Math.max(0, m.dday)} · ${esc(formatDateKo(trip.startDate))}</div>`;
  else if (m.phase === 'after') ddayLine = '<div class="dday-badge">여행 기간이 지났어요 — 일정은 그대로 볼 수 있습니다</div>';
  else ddayLine = `<div class="dday-badge">${m.isPreview ? '여행 기간이지만 이 날짜의 일차가 없어요' : `여행 중 · ${esc(formatDateKo(m.day?.date || m.local.date))}`}</div>`;

  const parts = [];
  parts.push('<div class="today-wrap dash">');

  if (trip.endDateStatus || trip.returnDateStatus) {
    parts.push(`<div class="notice notice-warn mb-12">🗓 귀국일 미확인: ${esc(trip.endDateStatus || trip.returnDateStatus)} · ${esc(trip.returnDateStatus || '')}</div>`);
  }

  if (!m.day) {
    parts.push('<div class="panel empty-state">일차가 없습니다. 「일정」에서 데이터를 확인하세요.</div></div>');
    return parts.join('');
  }

  const live = m.phase === 'during' && !m.isPreview && !m.nextIsTomorrow;
  const progress = computeProgress(m.rows, { nowMin: m.local.minutes, live });
  const travel = travelTotals(m.rows);
  const stopsForWeather = adoptedContext(m.day).stops;
  const wInfo = dayWeatherInfo(m.day, stopsForWeather);

  // v1.9.0 다크 글래스 대시보드 — 데스크톱 3열 그리드 / 모바일 1열 카드
  parts.push('<div class="dash-grid">');
  parts.push('<div class="dash-col dash-col-left">');
  parts.push(renderJourneyCard(m, progress, travel, wInfo, ddayLine));
  parts.push(renderTodayNextCard(m));
  parts.push(renderDashScheduleCard(m, progress, live));
  parts.push('</div>');

  parts.push('<div class="dash-col dash-col-center">');
  if (m.rows.length) parts.push(renderDashRouteCard(m, travel));
  parts.push(renderDashTiles(m, wInfo));
  parts.push(`<div class="dash-subgrid">${renderDashChecklistCard()}${renderDashCandidatesCard()}</div>`);
  parts.push('</div>');

  parts.push('<div class="dash-col dash-col-right">');
  parts.push(renderDashBudgetCard());
  parts.push(renderDashBookingCard());
  parts.push(renderDashNextDayCard(m)); // v1.9.1: 우측 열 하단 빈칸 — 다음 날 미리보기
  parts.push('</div>');
  parts.push('</div>'); // dash-grid

  // 오프라인 준비 상태
  parts.push(`
    <div class="section-label">오프라인 준비 상태</div>
    <div class="panel">
      <div class="flex flex-wrap gap-6 items-center">
        <span class="pill ${ready.online ? 'pill-ok' : 'pill-warn'}">${ready.online ? '● 온라인' : '◌ 오프라인'}</span>
        <span class="pill ${ready.swReady ? 'pill-ok' : 'pill-muted'}">${ready.swSupported ? (ready.swReady ? '앱 셸 캐시됨' : 'SW 등록 대기') : 'SW 미지원'}</span>
        <span class="pill pill-blue">일차 ${ready.stats.daysWithData}/${ready.stats.days} 저장</span>
        <span class="pill">장소 ${ready.stats.stops} · 사진 ${ready.stats.photos}</span>
        <span class="pill ${ui.lastBackupAt ? 'pill-ok' : 'pill-warn'}">${ui.lastBackupAt ? `최근 백업 ${esc(formatDateTimeInTz(ui.lastBackupAt, trip.homeTz))} KST` : '최근 백업 없음'}</span>
      </div>
      <p class="hint mt-8">지도 타일은 온라인 전용이라 오프라인에서는 순서도로 보입니다. 출발 전 최신 일정표 PDF를 따로 보관하고, 「공유·AI」에서 JSON 백업을 받아 두세요.</p>
      <div class="flex gap-8 mt-8 flex-wrap">
        <button class="btn btn-sm" data-action="nav-view" data-view="share">오프라인 준비·백업 열기 →</button>
        <button class="btn btn-sm" data-action="open-print-modal">일정표 PDF·인쇄</button>
      </div>
    </div>`);

  parts.push('</div>');
  const updated = trip.updatedAt ? formatDateTimeInTz(trip.updatedAt, trip.homeTz) : '';
  parts.push(`<div class="hint today-brand-footer dash-footer" style="text-align:center;padding:10px 0 20px">대위의 공유 여행 플래너 · v${esc(APP_VERSION)} · 화면 테마: ${esc(skinLabel(ui.skin))}${updated ? ` · 일정 마지막 변경 ${esc(updated)} KST` : ''}</div>`);
  return parts.join('');
}

/** 오늘의 여정 카드 — 원형 진행 링 · WITA/KST 이중 시계 · 다음 일정 배지 · 이동 거리/남은 일정/날씨 요약 */
function renderJourneyCard(m, progress, travel, wInfo, ddayLine) {
  const trip = m.trip;
  const localAbbr = TZ_ABBR[trip.localTz] || trip.localTz;
  const homeAbbr = TZ_ABBR[trip.homeTz] || trip.homeTz;
  const ring = buildProgressRing(progress.pct);
  const nr = m.nextRow;
  const remaining = Math.max(0, progress.total - progress.done);
  const weatherSummary = wInfo.state === 'ok' ? `${wInfo.icon} ${wInfo.label}` : '날씨 미확인';
  const distanceText = travel.knownMeters ? formatDistance(travel.meters) : '미확인';
  const nextStart = nr && nr.plannedStartMin != null ? formatTimeWithDay(nr.plannedStartMin) : null;
  const nextBadge = nr
    ? `<button class="next-badge-btn" data-action="open-stop" data-id="${nr.stop.id}" title="다음 장소 상세 보기"><span class="nb-ico" aria-hidden="true">📍</span><span class="nb-text">${esc(`${nr.number}. ${nr.stop.title}`)}${nextStart ? ` · ${esc(nextStart.text)}${nextStart.suffix ? ` ${esc(nextStart.suffix)}` : ''} ${m.inProgress ? '진행 중' : '출발'}` : ' · 시작 시각 미정'}</span></button>`
    : '<div class="next-badge-empty">예정된 장소가 없어요</div>';
  const phasePill = m.phase === 'before' ? `D-${Math.max(0, m.dday ?? 0)}` : (m.phase === 'after' ? '여행 종료' : '여행 중');
  const subTitle = m.day.label ? m.day.label : `${trip.title} · ${formatDateKo(m.day.date)}`;
  return `<section class="glass-card journey-card" aria-label="오늘의 여정">
    <div class="gc-head">
      <div class="gc-head-main">
        <div class="gc-title">오늘의 여정 · <span class="gc-day">Day ${m.day.dayNum}</span></div>
        <div class="gc-sub">${esc(subTitle)}</div>
      </div>
      <span class="pill pill-blue">${esc(phasePill)}</span>
    </div>
    <div class="gc-progress">
      <div class="progress-ring" role="img" aria-label="오늘 일정 ${progress.done}/${progress.total} 완료 · 진행률 ${progress.pct}%">
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="tpRingGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#22d3ee"/><stop offset=".5" stop-color="#818cf8"/><stop offset="1" stop-color="#fb7185"/>
            </linearGradient>
          </defs>
          <circle class="ring-track" cx="60" cy="60" r="${ring.r}" fill="none" stroke-width="${ring.stroke}"/>
          <circle class="ring-value" cx="60" cy="60" r="${ring.r}" fill="none" stroke="url(#tpRingGrad)" stroke-width="${ring.stroke}" stroke-linecap="round" stroke-dasharray="${ring.dash} ${ring.gap}" transform="rotate(-90 60 60)"/>
        </svg>
        <div class="ring-center"><strong class="ring-count">${progress.done} / ${progress.total} 완료</strong><span class="ring-pct">진행률 ${progress.pct}%</span></div>
      </div>
      <ul class="journey-legend">
        <li><span class="dot dot-done"></span><span>완료</span><strong>${progress.done}건</strong></li>
        <li><span class="dot dot-active"></span><span>진행중</span><strong>${progress.active}건</strong></li>
        <li><span class="dot dot-pending"></span><span>대기</span><strong>${progress.pending}건</strong></li>
      </ul>
    </div>
    <div class="dual-clock">
      <div class="dc-box"><span class="dc-tz">현지 시각 · ${esc(localAbbr)}</span><strong class="dc-time">${esc(m.local.time)}</strong><span class="dc-sub">${esc(trip.localTz)}</span></div>
      <div class="dc-box"><span class="dc-tz">한국 시각 ${esc(homeAbbr)}</span><strong class="dc-time">${esc(m.home.time)}</strong><span class="dc-sub">${esc(m.home.date)} ${weekdayKo(m.home.date)}요일</span></div>
    </div>
    ${ddayLine}
    ${nextBadge}
    <div class="gc-stats">
      <div class="gc-stat"><span class="gcs-label">이동 거리</span><strong class="gcs-value">${esc(distanceText)}</strong></div>
      <div class="gc-stat"><span class="gcs-label">남은 일정</span><strong class="gcs-value">${remaining}개</strong></div>
      <div class="gc-stat"><span class="gcs-label">날씨</span><strong class="gcs-value">${esc(weatherSummary)}</strong></div>
    </div>
  </section>`;
}

/** 다음 일정 카드 — 출발 시각(depart-by) · 고정 예약까지 여유(.hn-stat) · 주소 복사/길찾기 */
function renderTodayNextCard(m) {
  const trip = m.trip;
  const localAbbr = TZ_ABBR[trip.localTz] || trip.localTz;
  const nr = m.nextRow;
  if (!nr) {
    return `
      <div class="glass-card hero-next">
        <div class="hn-kicker">다음 장소</div>
        <div class="hn-title">${m.phase === 'after' ? '여행이 끝났어요' : '예정된 장소가 없어요'}</div>
        <p class="hint mt-4">「일정」 화면에서 장소를 추가하거나, 날짜가 바뀌면 이 화면이 자동으로 다음 날을 안내합니다.</p>
        <div class="hn-actions">
          <button class="btn btn-primary" data-action="go-day" data-day="${m.day.id}">일정 보기</button>
        </div>
      </div>`;
  }
  const s = nr.stop;
  const cat = CATS[s.cat] || CATS.etc;
  const startP = nr.plannedStartMin != null ? formatTimeWithDay(nr.plannedStartMin) : null;
  const arriveP = nr.arriveMin != null ? formatTimeWithDay(nr.arriveMin) : null;
  const kicker = m.inProgress ? '지금 진행 중' : m.nextIsTomorrow ? '내일 다음 장소' : m.isPreview ? '여행 전 미리보기 · 첫 장소' : '다음 장소';
  const timeLine = [
    startP ? `시작 ${startP.text}${startP.suffix ? ` ${startP.suffix}` : ''}` : '시작 시각 미정',
    s.fixed ? '고정 예약' : '유동',
    `체류 ${formatDuration(s.durationMin)}`,
    arriveP ? `종료 예상 ${arriveP.text}${arriveP.suffix ? ` ${arriveP.suffix}` : ''}` : (nr.index > 0 && nr.startMin != null ? '종료 예상 미확인' : ''),
  ].filter(Boolean).join(' · ');

  let departVal = '미확인';
  let departSub = '';
  let departCls = '';
  if (m.depart && m.depart.flight && m.depart.departMin != null) {
    // v1.9.2: 항공 도착 행 — 출발 시각은 앞 항공 일정의 출발 시각, 행의 시작 시각은 도착 시각
    const dp = formatTimeWithDay(m.depart.departMin);
    departVal = `${dp.text}${dp.suffix ? ` ${dp.suffix}` : ''}`;
    departSub = `항공편 출발 시각 · 도착 ${formatTime(nr.plannedStartMin)}${nr.travelMin != null ? ` · 비행 ${formatDuration(nr.travelMin)}` : ''}`;
    departCls = dp.dayOffset > 0 ? 'is-warn' : '';
  } else if (m.depart && !m.depart.unknown && m.depart.departMin != null) {
    const dp = formatTimeWithDay(m.depart.departMin);
    departVal = `${dp.text}${dp.suffix ? ` ${dp.suffix}` : ''}`;
    if (m.depart.firstStop) departSub = `첫 장소 시작 시각 (${localAbbr})`;
    else departSub = `이동 ${formatDuration(nr.travelMin)} + 여유 ${formatDuration(nr.bufferBefore != null ? nr.bufferBefore : (nr.stop.bufferMin || 0))} 기준`;
    departCls = dp.dayOffset > 0 ? 'is-warn' : '';
  } else if (m.depart && m.depart.unknownTravel) {
    departSub = '이동시간 미확인 — 일정 화면에서 직접 입력하세요';
    departCls = 'is-warn';
  } else if (nr.index === 0 && nr.plannedStartMin == null) {
    departSub = '시작 시각이 입력되지 않았어요';
    departCls = 'is-warn';
  }

  let slackVal = '없음';
  let slackSub = '';
  let slackCls = '';
  let slackBanner = '<div class="slack-banner slack-muted">오늘 남은 고정 예약이 없거나, 다음 고정 예약이 없습니다.</div>';
  if (m.slack) {
    const t = m.slack.target;
    const tName = `${t.number}. ${t.stop.title}`;
    // v1.8.1-local: null·undefined·NaN → '여유 null분'이 찍히던 버그 수정(값이 없으면 숫자 없이 '미확인')
    const slackMin = finiteSlackMinutes(m.slack.slack);
    if (m.slack.type === 'delay') {
      const lateMin = slackMin == null ? 0 : slackMin;
      slackVal = `${formatDuration(lateMin)} 지연`;
      slackSub = `다음 고정: ${tName} (${formatTime(t.plannedStartMin)})`;
      slackCls = 'is-danger';
      slackBanner = `<div class="slack-banner slack-danger">⚠ 다음 고정 예약 <strong>${esc(tName)} ${esc(formatTime(t.plannedStartMin))}</strong>까지 <strong>${esc(formatDuration(lateMin))} 지연</strong> 경고 — 일정 화면에서 시각을 조정하세요.</div>`;
    } else if (m.slack.type === 'tight') {
      slackVal = `여유 ${slackMin == null ? 0 : slackMin}분`;
      slackSub = `다음 고정: ${tName} (${formatTime(t.plannedStartMin)})`;
      slackCls = 'is-warn';
      slackBanner = `<div class="slack-banner slack-warn">⏳ 다음 고정 예약 <strong>${esc(tName)}</strong>까지 여유가 <strong>${slackMin == null ? 0 : slackMin}분</strong>뿐이에요.</div>`;
    } else if (m.slack.type === 'unknown' || slackMin == null) {
      slackVal = '미확인';
      slackSub = `다음 고정: ${tName} (${formatTime(t.plannedStartMin)}) · ${m.slack.type === 'unknown' ? '이동시간 미확인' : '여행 시작 후 실시간 계산'}`;
      slackCls = 'is-warn';
      slackBanner = m.slack.type === 'unknown'
        ? `<div class="slack-banner slack-warn">❔ 다음 고정 예약 <strong>${esc(tName)} ${esc(formatTime(t.plannedStartMin))}</strong>까지 여유를 계산하려면 이동시간을 입력해야 합니다.</div>`
        : `<div class="slack-banner slack-warn">❔ 다음 고정 예약 <strong>${esc(tName)} ${esc(formatTime(t.plannedStartMin))}</strong>까지 여유는 여행 기간(현지 시각)에 실시간으로 계산됩니다.</div>`;
    } else {
      slackVal = `${formatDuration(slackMin)} 남음`;
      slackSub = `다음 고정: ${tName} (${formatTime(t.plannedStartMin)})${m.slack.firstStopLive ? ' · 시작까지' : ' · 도착 예상 기준'}`;
      slackCls = 'is-ok';
      slackBanner = `<div class="slack-banner slack-ok">✅ 다음 고정 예약 <strong>${esc(tName)} ${esc(formatTime(t.plannedStartMin))}</strong>까지 여유 <strong>${esc(formatDuration(slackMin))}</strong>.</div>`;
    }
  }

  const dirTo = { lat: Number.isFinite(s.lat) ? s.lat : null, lng: Number.isFinite(s.lng) ? s.lng : null, address: s.address, title: s.title };
  const isFlightRow = !!(nr.leg && nr.leg.mode === 'flight');
  const dirUrl = isFlightRow ? '' : MapApi.googleMapsDirectionsUrl(dirTo, null, traversalModeForLeg(nr.leg));
  const copyTextVal = s.address || (Number.isFinite(s.lat) && Number.isFinite(s.lng) ? `${s.lat}, ${s.lng}` : s.title);

  return `
    <div class="glass-card hero-next">
      <div class="hn-kicker">${esc(kicker)} · Day ${m.day.dayNum} ${esc(formatDateKo(m.day.date))}${m.day.label ? ` · ${esc(m.day.label)}` : ''}</div>
      <div class="hn-main">
        <span class="num-badge num-badge-lg" style="background:${cat.color}">${nr.number}</span>
        <div class="grow">
          <div class="hn-title">${esc(s.title)}</div>
          <div class="hn-meta">${esc(timeLine)}</div>
          ${s.address ? `<div class="hn-address">📍 ${esc(s.address)}</div>` : ''}
          ${s.aiHighlights ? `<div class="card-hl">✨ ${esc(s.aiHighlights)}</div>` : ''}
          ${nr.conflict && (nr.conflict.type === 'delay' || nr.conflict.type === 'tight') ? `<div class="card-conflict conflict-${nr.conflict.type}">⚠ ${esc(nr.conflict.message)}</div>` : ''}
        </div>
      </div>
      <div class="hn-grid">
        <div class="hn-stat ${departCls}">
          <div class="st-label">출발 시각 (depart-by)</div>
          <div class="st-value">${esc(departVal)}</div>
          <div class="st-sub">${esc(departSub)}</div>
        </div>
        <div class="hn-stat ${slackCls}">
          <div class="st-label">다음 고정 예약까지 여유</div>
          <div class="st-value">${esc(slackVal)}</div>
          <div class="st-sub">${esc(slackSub)}</div>
        </div>
      </div>
      ${slackBanner}
      <div class="hn-actions">
        <button class="btn btn-primary" data-action="copy-address" data-id="${s.id}" data-text="${esc(copyTextVal)}">📋 주소 복사</button>
        ${isFlightRow || !dirUrl ? '' : `<a class="btn btn-blue" href="${esc(dirUrl)}" target="_blank" rel="noopener">🧭 길찾기 (Google Maps)</a>`}
        <button class="btn" data-action="open-stop" data-id="${s.id}">상세 보기</button>
        <button class="btn btn-ghost" data-action="go-day" data-day="${m.day.id}">이 날 일정 보기 →</button>
      </div>
    </div>`;
}

/** 시간표 카드 — 왼쪽 2줄 시간 기둥(시작/종료) + 슬림 카드 + 🔒 고정 배지 + 탭 시 시간 팝업/상세 이동 */
function renderDashScheduleCard(m, progress, live) {
  const rows = m.rows || [];
  const nr = m.nextRow;
  const head = `<div class="gc-head">
      <div class="gc-head-main">
        <div class="gc-title">시간표 · <span class="gc-day">Day ${m.day.dayNum}</span></div>
        <div class="gc-sub">${rows.length}곳 · ${esc(formatDateKo(m.day.date))}${m.nextIsTomorrow ? ' · 내일' : m.isPreview ? ' · 미리보기' : ''}</div>
      </div>
      <button class="btn btn-sm" data-action="go-day" data-day="${m.day.id}">일정 보기 →</button>
    </div>`;
  if (!rows.length) {
    return `<section class="glass-card schedule-card" aria-label="시간표">${head}<div class="empty-state">Day ${m.day.dayNum}은(는) 아직 <strong>미입력</strong>입니다. 「일정」에서 장소를 추가해 보세요.</div></section>`;
  }
  const items = rows.map((r) => {
    const s = r.stop;
    const cat = CATS[s.cat] || CATS.etc;
    const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
    const explicitEnd = explicitEndMin(s) != null;
    const endMin = computeStopEndMin(r.plannedStartMin, s);
    const endP = endMin != null ? formatTimeWithDay(endMin) : null;
    const isNext = nr && nr.stop.id === s.id;
    let state = 'pending';
    let stateLabel = '대기';
    if (live) {
      if (r.endMin != null && m.local.minutes >= r.endMin) { state = 'done'; stateLabel = '완료'; }
      else if (isNext) { state = m.inProgress ? 'active' : 'next'; stateLabel = m.inProgress ? '진행 중' : '예정'; }
    } else if (isNext) { state = 'next'; stateLabel = m.phase === 'before' ? '첫 장소' : '다음'; }
    return `<div class="tp-row${state === 'done' ? ' is-done' : ''}${isNext ? ' is-next' : ''}">
      <div class="tp-timecol${startP ? '' : ' is-tbd'}${explicitEnd ? ' is-explicit-end' : ''}" data-action="open-time-sheet" data-id="${s.id}" role="button" tabindex="0" aria-label="${esc(s.title)} 시간만 수정" title="${startP ? '눌러서 시간만 수정' : '눌러서 시작·종료 시간 입력'}">
        <span class="tp-start">${startP ? esc(startP.text) : '미정'}</span>
        <span class="tp-end${explicitEnd ? ' is-explicit' : ''}">${esc(endP ? endP.text : '')}${endP && endP.suffix ? `<small class="tc-dayoff">${esc(endP.suffix)}</small>` : ''}</span>
      </div>
      <article class="tp-card" data-action="open-stop" data-id="${s.id}" title="눌러서 상세 보기">
        <span class="tp-dot" style="background:${cat.color}" aria-hidden="true"></span>
        <div class="tp-main">
          <div class="tp-title">${state === 'done' ? '<span class="tp-check" aria-label="완료">✓</span> ' : ''}${esc(s.title)}</div>
          <div class="tp-sub">${esc(`체류 ${formatDuration(s.durationMin)} · ${cat.label}`)}${startP && startP.suffix ? ` · ${esc(startP.suffix)}` : ''}${r.conflict && (r.conflict.type === 'delay' || r.conflict.type === 'tight') ? ` · ⚠ ${esc(r.conflict.message)}` : ''}</div>
        </div>
        <div class="tp-chips">
          ${s.fixed ? '<span class="pill pill-blue">🔒 고정</span>' : ''}
          ${s.bookingStatus ? `<span class="pill ${bookingPillClass(s.bookingStatus)}">${esc(s.bookingStatus)}</span>` : `<span class="pill tp-state-${state}">${esc(stateLabel)}</span>`}
        </div>
      </article>
    </div>`;
  }).join('');
  return `<section class="glass-card schedule-card" aria-label="시간표">${head}<div class="tp-list">${items}</div>
    <div class="tp-foot hint">시간 기둥을 누르면 시간만 바꾸는 팝업이, 카드를 누르면 장소 상세가 열려요. · 완료 ${progress.done}/${progress.total}</div></section>`;
}

/** 동선 지도 카드 — Google 지도가 활성·온라인이면 실제 지도(번호 핀·동선), 아니면 SVG 프리뷰 폴백 (v1.9.1) */
function renderDashRouteCard(m, travel) {
  const cats = CAT_ORDER.filter((c) => m.rows.some((r) => (r.stop.cat || 'etc') === c));
  const distBits = [travel.knownMeters ? `총 이동 ${formatDistance(travel.meters)}` : '이동 거리 미확인'];
  if (travel.knownMinutes) distBits.push(`이동 ${formatDuration(travel.minutes)}`);
  const hasCoord = m.rows.some((r) => r && r.stop && isValidLat(r.stop.lat) && isValidLng(r.stop.lng));
  // v1.9.1: 오늘 탭 동선 지도 — Google Maps 가 준비돼 있으면 실제 지도를 마운트하고, 아니면 SVG 폴백
  const mapOn = hasGoogleMapActive() && hasCoord;
  const svg = mapOn ? '' : buildRoutePreviewSvg(m.rows, { width: 560, height: 250, title: `Day ${m.day.dayNum} 동선 미리보기` });
  let nextLegHtml = '';
  if (m.nextRow && m.nextRow.index > 0) {
    const r = m.nextRow;
    const prev = m.rows[r.index - 1];
    const dist = r.leg && Number.isFinite(r.leg.roadDistanceM) ? r.leg.roadDistanceM : r.straightM;
    nextLegHtml = `<div class="route-next-leg">
      <span class="rnl-pin" style="background:${(CATS[r.stop.cat] || CATS.etc).color}">${r.number}</span>
      <div class="rnl-main"><strong>${esc(r.stop.title)}</strong><span>${prev ? `${prev.number}. ${esc(prev.stop.title)} → ` : ''}${r.travelMin != null ? esc(formatDuration(r.travelMin)) : '이동시간 미확인'}${Number.isFinite(dist) && dist > 0 ? ` · ${esc(formatDistance(dist))}` : ''}</span></div>
      <button class="btn btn-sm btn-ghost" data-action="open-stop" data-id="${r.stop.id}" aria-label="다음 장소 상세 보기">→</button>
    </div>`;
  }
  const previewBody = mapOn
    ? '<div id="today-route-map-slot" class="today-route-map-slot" aria-label="오늘 동선 Google 지도"></div>'
    : (svg ? `<div class="route-svg">${svg}</div>` : '<div class="empty-state">좌표가 있는 장소가 없어 동선 미리보기를 그릴 수 없어요.</div>');
  const footHint = mapOn
    ? 'Google Maps 한국어 지도에 오늘 장소 번호 핀과 동선을 그렸어요 — 핀을 누르면 정보창이 열립니다.'
    : '지금은 Google 지도를 불러오지 못해 오프라인 동선 프리뷰(SVG)로 표시해요 — 연결되면 실제 지도로 바뀝니다.';
  return `<section class="glass-card route-card" aria-label="동선 지도 미리보기">
    <div class="gc-head">
      <div class="gc-head-main">
        <div class="gc-title">Day ${m.day.dayNum} 동선 지도 <span class="pill ${mapOn ? 'pill-blue' : 'pill-muted'}">${mapOn ? 'Google 지도' : '오프라인 프리뷰'}</span></div>
        <div class="gc-sub">${esc(distBits.join(' · '))}</div>
      </div>
      <div class="route-cats" aria-label="카테고리 범례">${cats.map((c) => `<span class="route-cat-chip"><span class="cat-dot" style="background:${CATS[c].color}"></span>${CATS[c].icon} ${esc(CATS[c].label)}</span>`).join('')}</div>
    </div>
    <div class="route-preview${mapOn ? ' is-map' : ''}">
      ${previewBody}
      ${nextLegHtml}
    </div>
    <div class="route-foot">
      <span class="hint">${esc(footHint)}</span>
      <button class="btn btn-sm btn-primary" data-action="go-day" data-day="${m.day.id}">🗺 지도 열기</button>
    </div>
  </section>`;
}

// ---------- v1.9.1: 환율 보기 통화 선택 도우미 ----------

/** 환율 보기 통화 선택지 — 기준 통화 KRW 제외 14종 */
function rateCurrencyChoices() {
  return CURRENCIES.filter((c) => c !== 'KRW');
}

/** 환율 보기 통화 <select> (오늘 타일 · 가계부 공용) — data-change="set-rate-cur" */
function renderRateCurrencySelect(id = '') {
  const cur = ui.rateCur;
  return `<select class="select select-sm rate-cur-select"${id ? ` id="${esc(id)}"` : ''} data-change="set-rate-cur" aria-label="환율 보기 통화 선택" title="환율을 볼 통화를 고르세요">${rateCurrencyChoices().map((c) => `<option value="${c}"${c === cur ? ' selected' : ''}>${CURRENCY_SYMBOL[c] || ''} ${c}</option>`).join('')}</select>`;
}

/** 선택한 통화 환율의 출처 문구 */
function rateSourceText(r) {
  if (!r || !Number.isFinite(Number(r.toKRW))) return '환율 미입력 — 가계부에서 입력하거나 「최신 환율 불러오기」';
  if (isAutoRateSource(r.source)) return '자동 조회';
  if (isSampleRateSource(r.source)) return '예시값 — 확인 필요';
  return r.source || '수동';
}

/** 간편 환산 결과 문구 — 선택 통화 환율(js/rates.js convertToKRW)을 실제로 적용해 계산 */
function rateConvertText(cur, rate) {
  const raw = String(ui.rateAmount == null ? '' : ui.rateAmount).trim();
  if (!raw) return `금액을 넣으면 원화로 바꿔요 — 1 ${cur} = ? KRW × 금액`;
  const krw = rate && Number.isFinite(Number(rate.toKRW)) ? convertToKRW(raw, rate.toKRW) : null;
  if (krw == null) return '숫자를 넣거나 통화 환율을 먼저 입력해 주세요.';
  return `${Number(raw).toLocaleString('ko-KR')} ${cur} = ${krw.toLocaleString('ko-KR')}원`;
}

/** 입력 중 재렌더 없이 간편 환산 결과 문구만 갱신 (포커스 유지) */
function syncRateConvertResults() {
  if (typeof document === 'undefined') return;
  const cur = ui.rateCur;
  const text = rateConvertText(cur, store.getRate(cur));
  document.querySelectorAll('[data-rate-result]').forEach((el) => { el.textContent = text; });
}

/** 현지 날씨 · 환율 · 항공 4-타일 카드 (항공편이 없으면 항공 타일은 숨김) */
function renderDashTiles(m, wInfo) {
  const stops = adoptedContext(m.day).stops;
  const firstCoord = firstValidCoordStop(stops);
  const validStops = stops.filter((s) => s && s.type !== 'note' && isValidLat(s.lat) && isValidLng(s.lng));
  const lastStop = validStops[validStops.length - 1];
  let second = null;
  if (lastStop && firstCoord && (Math.abs(lastStop.lat - firstCoord.lat) > 1e-4 || Math.abs(lastStop.lng - firstCoord.lng) > 1e-4)) {
    second = { stop: lastStop, day: m.day, label: String(lastStop.title || '').slice(0, 14) };
  } else {
    const days = store.getDays();
    const idx = days.findIndex((d) => d.id === m.day.id);
    const nextDay = idx >= 0 ? days[idx + 1] : null;
    if (nextDay) {
      const nc = firstValidCoordStop(adoptedContext(nextDay).stops);
      if (nc) second = { stop: nc, day: nextDay, label: `내일 날씨 · Day ${nextDay.dayNum}` };
    }
  }
  let weather2Html = '';
  if (second) {
    const info2 = weatherInfoForStop(second.day, second.stop);
    weather2Html = `<div class="glass-tile weather-mini" data-weather-state="${esc(info2.state)}">
      <div class="wt-head"><span class="wt-label">${esc(second.label)}</span>${info2.state === 'ok' ? `<span class="wt-icon" aria-hidden="true">${esc(info2.icon)}</span>` : ''}</div>
      ${info2.state === 'ok' ? `<div class="wt-val">${esc(info2.label)}</div><div class="wt-sub">${esc(info2.line)}</div>` : `<div class="wt-sub">${esc(info2.line)}</div>`}
    </div>`;
  }

  const cur = ui.rateCur;
  const rate = store.getRate(cur);
  const rateVal = rate && Number.isFinite(Number(rate.toKRW)) ? Number(rate.toKRW) : null;
  const rateHtml = `<div class="glass-tile rate-tile" data-rate-selected="${esc(cur)}">
      <div class="wt-head"><span class="wt-label">환율 보기 · ${esc(cur)}/KRW</span><span class="wt-icon" aria-hidden="true">💱</span></div>
      ${renderRateCurrencySelect('today-rate-cur')}
      ${rateVal != null
    ? `<div class="wt-val">1 ${esc(cur)} = ${esc(String(rateVal))}원</div><div class="wt-sub">${esc(rate.asOf || '기준일 없음')} · ${esc(rateSourceText(rate))}</div>`
    : `<div class="wt-sub">${esc(rateSourceText(rate))}</div>`}
      <div class="rate-calc">
        <input class="input input-sm" id="today-rate-amount" type="number" inputmode="decimal" min="0" step="any" data-rate-amount placeholder="${esc(cur)} 금액 → 원" value="${esc(ui.rateAmount || '')}" aria-label="환율 간편 환산 금액">
        <div class="wt-sub rate-calc-result" data-rate-result>${esc(rateConvertText(cur, rate))}</div>
      </div>
      <button class="btn btn-sm btn-ghost rate-more" data-action="nav-view" data-view="budget">가계부 환율표 · 불러오기 →</button>
    </div>`;

  const flightEntries = [];
  for (const d of store.getDays()) {
    const c = adoptedContext(d);
    for (const s of c.stops) flightEntries.push({ title: s.title, startTime: s.startTime || '', dayNum: d.dayNum, date: d.date });
  }
  const flights = extractFlights(flightEntries);
  let flightHtml = '';
  if (flights.length) {
    const f0 = flights[0];
    const fDay = store.getDays().find((d) => d.dayNum === f0.dayNum);
    flightHtml = `<button class="glass-tile flight-tile" data-action="go-day" data-day="${fDay ? fDay.id : m.day.id}" title="항공편 일정 보기">
      <div class="wt-head"><span class="wt-label">항공편 ${esc(f0.code)}</span><span class="wt-icon" aria-hidden="true">✈️</span></div>
      ${flights.slice(0, 2).map((f) => `<div class="wt-val">${esc(f.code)} · ${f.time ? esc(f.time) : '시각 미확인'}</div><div class="wt-sub">${esc(f.direction || '항공편')}${f.date ? ` · ${esc(f.date.slice(5).replace('-', '.'))}` : ''}${f.dayNum ? ` · Day ${f.dayNum}` : ''}</div>`).join('')}
    </button>`;
  }

  return `<section class="glass-card tiles-card" aria-label="현지 날씨 · 환율 · 항공">
    <div class="gc-head"><div class="gc-head-main"><div class="gc-title">현지 날씨 · 환율 · 항공</div><div class="gc-sub">Open-Meteo 캐시 날씨 · 최신 환율표 · 일정 속 항공편</div></div></div>
    <div class="dash-tiles">
      ${renderTodayWeatherCard(m)}
      ${weather2Html}
      ${rateHtml}
      ${flightHtml}
    </div>
  </section>`;
}

function renderDashChecklistCard() {
  const cp = buildChecklistProgress(store.state.checklist);
  return `<section class="glass-card compact-card checklist-card" aria-label="체크리스트 진행률">
    <div class="cc-head"><span class="cc-title">체크리스트 진행률</span><span class="cc-pct">${cp.pct}% 완료</span></div>
    <div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${cp.pct}"><span style="width:${cp.pct}%"></span></div>
    <div class="cc-foot"><span class="hint">${cp.done}/${cp.total} 항목 완료</span><button class="btn btn-sm btn-ghost" data-action="nav-view" data-view="check">체크리스트 열기 →</button></div>
  </section>`;
}

function renderDashCandidatesCard() {
  const members = activeMembers();
  const top = rankCandidates(store.state.wishlist, (id) => store.votesFor(id), members.length, 3);
  return `<section class="glass-card compact-card candidates-card" aria-label="투표 중인 후보">
    <div class="cc-head"><span class="cc-title">투표 중인 후보</span><span class="hint">${store.state.wishlist.length}개 후보</span></div>
    ${top.length ? `<ol class="cand-list">${top.map((c, i) => `<li><span class="cand-rank">${i + 1}</span><span class="cand-name">${esc(c.title)}</span><span class="cand-votes">${c.votes}/${c.total}표</span></li>`).join('')}</ol>` : '<div class="hint">아직 후보가 없어요.</div>'}
    <div class="cc-foot"><span></span><button class="btn btn-sm btn-ghost" data-action="nav-view" data-view="wishlist">후보·투표 열기 →</button></div>
  </section>`;
}

function renderDashBudgetCard() {
  const summary = buildBudgetSummary(store.state.expenses);
  const centerTop = summary.totalKRW
    ? (summary.totalKRW >= 100000 ? `${(Math.round(summary.totalKRW / 10000)).toLocaleString('ko-KR')}만` : summary.totalKRW.toLocaleString('ko-KR'))
    : '0';
  const donut = buildDonutSvg(summary.byCategory, { size: 148, thickness: 18, centerTop, centerSub: '지출(원)' });
  const cats = summary.byCategory.filter((c) => c.krw > 0);
  return `<section class="glass-card budget-card" aria-label="예산 · 가계부">
    <div class="gc-head"><div class="gc-head-main"><div class="gc-title">예산 · 가계부</div><div class="gc-sub">지출 ${summary.count}건 · 합계 ${summary.totalKRW.toLocaleString('ko-KR')}원</div></div></div>
    <div class="budget-body">
      <div class="budget-donut">${donut}</div>
      <ul class="budget-legend">
        ${cats.length ? cats.map((c) => `<li><span class="bl-dot" style="background:${c.color}"></span><span class="bl-name">${esc(c.cat)}</span><span class="bl-pct">${c.pct}%</span><strong class="bl-amt">${c.krw.toLocaleString('ko-KR')}원</strong></li>`).join('') : '<li class="hint">아직 기록된 지출이 없어요. 가계부에서 첫 지출을 추가해 보세요.</li>'}
      </ul>
    </div>
    <div class="route-foot"><span class="hint">지출 시점 환율 스냅샷 기준</span><button class="btn btn-sm" data-action="nav-view" data-view="budget">가계부 열기 →</button></div>
  </section>`;
}

function renderDashBookingCard() {
  const stops = store.state.stops || [];
  const bs = buildBookingSummary(stops, store.state.vouchers || []);
  const chips = [];
  if (bs.booked) chips.push(`<span class="pill pill-ok">예약 완료 ${bs.booked}</span>`);
  if (bs.needsCheck) chips.push(`<span class="pill pill-warn">바우처 대조 필요 ${bs.needsCheck}</span>`);
  if (bs.pending) chips.push(`<span class="pill pill-blue">예약 필요·진행 ${bs.pending}</span>`);
  if (bs.vouchers) chips.push(`<span class="pill">바우처 ${bs.vouchers}</span>`);
  return `<section class="glass-card booking-card" aria-label="예약 · 바우처 상태">
    <div class="gc-head"><div class="gc-head-main"><div class="gc-title">예약 · 바우처 상태</div><div class="gc-sub">전체 일정 기준</div></div></div>
    <div class="booking-chips">${chips.length ? chips.join('') : '<span class="hint">아직 기록된 예약 상태·바우처가 없어요.</span>'}</div>
    <div class="route-foot"><span class="hint">예약번호는 이 기기에만 저장</span><button class="btn btn-sm" data-action="nav-view" data-view="check">바우처 보관함 →</button></div>
  </section>`;
}

/** v1.9.1: 다음 날 미리보기 카드 — 데스크톱 3열 우측 열 하단 빈칸. 다음 일차 장소 미리보기 + 이동 요약 */
function renderDashNextDayCard(m) {
  const days = store.getDays();
  const idx = days.findIndex((d) => d.id === m.day.id);
  const nextDay = idx >= 0 ? days[idx + 1] : null;
  if (!nextDay) {
    return `<section class="glass-card nextday-card" aria-label="다음 날 미리보기">
    <div class="gc-head"><div class="gc-head-main"><div class="gc-title">다음 날 미리보기</div><div class="gc-sub">Day ${m.day.dayNum} 다음 일차</div></div></div>
    <div class="empty-state">마지막 일차예요 — 다음 날 일정이 없습니다.</div>
  </section>`;
  }
  const ctx = adoptedContext(nextDay);
  const summary = buildNextDaySummary(ctx.rows, { limit: 4 });
  const travelBits = [];
  if (summary.travel.knownMeters) travelBits.push(`이동 ${formatDistance(summary.travel.meters)}`);
  if (summary.travel.knownMinutes) travelBits.push(`이동 시간 ${formatDuration(summary.travel.minutes)}`);
  const head = `<div class="gc-head">
      <div class="gc-head-main">
        <div class="gc-title">다음 날 미리보기 · <span class="gc-day">Day ${nextDay.dayNum}</span></div>
        <div class="gc-sub">${esc(formatDateKo(nextDay.date))}${nextDay.label ? ` · ${esc(nextDay.label)}` : ''}</div>
      </div>
      <button class="btn btn-sm btn-ghost" data-action="go-day" data-day="${nextDay.id}">일정 보기 →</button>
    </div>`;
  if (!summary.count) {
    return `<section class="glass-card nextday-card" aria-label="다음 날 미리보기">${head}<div class="empty-state">Day ${nextDay.dayNum}은 아직 입력되지 않았어요.</div></section>`;
  }
  const items = summary.stops.map((s) => {
    const cat = CATS[s.cat] || CATS.etc;
    const timeText = s.startMin != null ? formatTime(s.startMin) : '시각 미정';
    return `<li class="nd-item">
        <span class="nd-num" style="background:${cat.color}">${s.number}</span>
        <span class="nd-main"><span class="nd-title">${esc(s.title)}</span><span class="nd-sub">${esc(timeText)} · ${esc(cat.label)}${s.fixed ? ' · 🔒 고정' : ''}</span></span>
      </li>`;
  }).join('');
  const footText = travelBits.length ? `장소 ${summary.count}곳 · ${travelBits.join(' · ')}` : `장소 ${summary.count}곳`;
  return `<section class="glass-card nextday-card" aria-label="다음 날 미리보기">
    ${head}
    <ol class="nd-list">${items}</ol>
    ${summary.more ? `<div class="hint nd-more">외 ${summary.more}곳 더 있어요</div>` : ''}
    <div class="route-foot"><span class="hint">${esc(footText)}</span></div>
  </section>`;
}

/** 일정 색 구분 범례 — js/schema.js 의 CATS 색상·라벨을 그대로 쓴다 */
function renderCatLegend() {
  return `<div class="cat-legend" aria-label="일정 색 구분">${CAT_ORDER.map((c) => {
    const cat = CATS[c];
    return `<span class="cat-legend-item" data-cat="${c}"><span class="cat-dot" style="background:${cat.color}"></span>${cat.icon} ${esc(cat.label)}</span>`;
  }).join('')}</div>`;
}

function offlineReadiness() {
  const s = store.stats();
  const trip = store.getTrip();
  const expectedDays = trip.startDate && trip.endDate ? diffDays(trip.startDate, trip.endDate) + 1 : s.days;
  const photoIds = new Set(store.state.photos.map((p) => p.id));
  let referenced = 0;
  let missing = 0;
  for (const st of store.state.stops) {
    for (const pid of (st.photoIds || [])) { referenced += 1; if (!photoIds.has(pid)) missing += 1; }
  }
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const swReady = swSupported ? !!navigator.serviceWorker.controller : false;
  return {
    stats: s, expectedDays, referencedPhotos: referenced, missingPhotos: missing,
    swSupported, swReady, online: isOnline(), lastBackupAt: ui.lastBackupAt, dataUpdatedAt: trip.updatedAt,
  };
}

// ---------- 일정 화면 ----------

function renderPlanView() {
  const ctx = dayContext(ui.dayId);
  if (!ctx) return '<div class="page empty-state">일차가 없습니다.</div>';
  const { day, variant, items, stops, rows } = ctx;
  ui.dayId = day.id;
  const days = store.getDays();
  const trip = store.getTrip();
  const edit = ui.editMode;
  const rowByStop = new Map(rows.map((r) => [r.stop.id, r]));

  const parts = [];
  parts.push('<div class="plan-layout">');
  parts.push('<section class="timeline-panel" id="timeline-panel">');

  // 여행 헤더 + Day pills (sticky)
  parts.push(`
    <div class="day-strip-wrap">
      <div class="trip-head">
        <div class="trip-head-row">
          <span class="trip-head-title">${esc(trip.title)}</span>
          ${trip.endDateStatus ? `<span class="pill pill-warn">귀국일 ${esc(trip.endDateStatus)}</span>` : ''}
        </div>
        <div class="trip-head-meta">${esc(trip.startDate)} ~ ${esc(trip.endDate)} · 시각은 현지 ${esc(TZ_ABBR[trip.localTz] || trip.localTz)}(${esc(trip.localTz)}) 기준 · 한국 ${esc(TZ_ABBR[trip.homeTz] || trip.homeTz)}(${esc(trip.homeTz)}) 병기</div>
      </div>
      <div class="day-strip" role="tablist" aria-label="일차 선택">
        ${days.map((d) => {
          const adopted = d.variants.find((v) => v.id === d.adoptedVariantId) || d.variants[0];
          const has = adopted ? store.getVariantStops(d.id, adopted.id).length > 0 : false;
          const active = d.id === day.id;
          return `<button class="day-pill${active ? ' is-active' : ''}${has ? '' : ' is-empty'}" role="tab" aria-selected="${active}" data-action="day-pill" data-day="${d.id}">
            <div class="dp-num">Day ${d.dayNum}${has ? '<span class="dp-dot"></span>' : ''}</div>
            <div class="dp-date">${esc(formatDateKo(d.date))}</div>
          </button>`;
        }).join('')}
      </div>
    </div>`);

  // Day 헤더
  const notAdopted = variant.id !== day.adoptedVariantId;
  const conflictSummary = summarizeConflicts(rows);
  const wInfo = dayWeatherInfo(day, stops);
  const weatherLine = wInfo.state === 'ok'
    ? `${wInfo.icon} ${wInfo.label} · ${wInfo.line}`
    : wInfo.line;
  parts.push(`
    <div class="day-head">
      <div class="day-head-top">
        <div>
          <div class="day-head-title">Day ${day.dayNum} <span class="day-head-date">${esc(formatDateKo(day.date))}</span></div>
          ${edit
    ? `<input class="input day-label-input mt-4" id="day-label-input" data-change="edit-day-label" data-day="${day.id}" value="${esc(day.label || '')}" placeholder="이 날 제목 (예: 우붓 도착)" maxlength="60">`
    : (day.label ? `<div class="day-head-date">${esc(day.label)}</div>` : '')}
        </div>
        <div class="day-head-actions">
          <button class="btn btn-sm" data-action="day-route-all" title="이 날 인접 장소 구간을 한 번에 조회 (Google 길찾기 → 차량 OSRM · 도보 직선 추정)">🛣 이 날 구간 전체 조회</button>
          <button class="btn btn-sm" data-action="day-time-fill" title="기준 시작 시각 + 체류 + 이동시간으로 뒤 유동 항목 시각을 미리보기로 제안 (고정·입력된 시각 보호)">🕒 시작 시각 채우기</button>
          <button class="btn btn-sm ${edit ? 'btn-primary' : ''}" data-action="toggle-edit">${edit ? '✓ 완료' : '⇅ 편집'}</button>
        </div>
      </div>
      <div class="day-weather" data-weather-state="${esc(wInfo.state)}">
        <span class="dw-main">🌦 ${esc(weatherLine)}</span>
        ${wInfo.rain ? '<span class="pill pill-warn">🌧 비 가능 — 플랜 B 확인</span>' : ''}
        ${wInfo.state === 'ok' ? `<span class="hint dw-src">${esc(WeatherApi.WEATHER_ATTRIBUTION)} · 참고용</span>` : ''}
      </div>
      <div class="variant-row">
        ${day.variants.map((v) => {
    const viewing = v.id === variant.id;
    const adopted = v.id === day.adoptedVariantId;
    return `<button class="variant-chip${viewing ? ' is-viewing' : ''}${adopted ? '' : ' is-muted'}" data-action="variant-select" data-variant="${v.id}" title="${adopted ? '채택안' : '미채택 대안 (PDF·ICS 제외)'}">${esc(v.name)}${adopted ? ' <span class="vc-adopted">● 채택</span>' : ''}</button>`;
  }).join('')}
        ${edit ? '<button class="btn btn-sm" data-action="duplicate-variant" title="지금 보고 있는 대안을 복제해 새 A/B 대안 만들기">＋ 대안 복제</button>' : ''}
        ${notAdopted ? `<button class="btn btn-sm btn-primary" data-action="adopt-variant" data-variant="${variant.id}">✓ 이 대안 채택</button>` : ''}
        ${edit && notAdopted && day.variants.length > 1 ? `<button class="btn btn-sm btn-danger" data-action="delete-variant" data-variant="${variant.id}">대안 삭제</button>` : ''}
        ${edit ? '<button class="btn btn-sm" data-action="open-transfer" title="날짜 통이동 · 맞바꾸기 (편집 모드)">⇄ 날짜 통이동·맞바꾸기</button>' : ''}
      </div>
      ${notAdopted ? '<div class="variant-note">미채택 대안을 보는 중이에요 — PDF·ICS·AI 내보내기에는 채택안만 반영됩니다.</div>' : ''}
    </div>`);

  // 카테고리 색 구분 범례 (schema.js CATS 와 100% 동일)
  parts.push(renderCatLegend());

  if (conflictSummary.length) {
    parts.push(`<div class="notice notice-${conflictSummary.some((c) => c.level === 'danger') ? 'danger' : 'warn'} day-conflict">${conflictSummary.map((c) => esc(c.text)).join('<br>')}</div>`);
  }

  // 타임라인
  parts.push('<div class="timeline">');
  if (!items.length) {
    parts.push(`<div class="empty-state">Day ${day.dayNum}은(는) 아직 <strong>미입력</strong>입니다.<br>아래 <strong>＋ 장소 추가</strong>로 첫 장소를 넣어 보세요.</div>`);
  }
  let stopIndex = 0;
  let prevStop = null;
  const stopCount = items.filter((x) => x.type !== 'note').length;
  items.forEach((it, idx) => {
    const isLastItem = idx === items.length - 1;
    if (it.type === 'note') {
      parts.push(`
        <div class="tl-row is-note${isLastItem ? ' is-last' : ''}">
          <div class="tl-rail"><span class="tl-note-dot"></span></div>
          <div>
            <div class="note-card" data-action="open-stop" data-id="${it.id}"><span class="note-label">메모</span>${esc(it.text || '(빈 메모)')}</div>
            ${edit ? `<div class="card-edit-row" style="margin-top:0;padding-top:4px;border-top:0">
              <span class="drag-handle" draggable="true" data-action="noop" title="끌어서 순서 변경">⋮⋮</span>
              <button class="btn btn-sm" data-action="move-up" data-id="${it.id}" ${idx === 0 ? 'disabled' : ''}>▲</button>
              <button class="btn btn-sm" data-action="move-down" data-id="${it.id}" ${isLastItem ? 'disabled' : ''}>▼</button>
              <button class="btn btn-sm btn-danger" data-action="delete-stop" data-id="${it.id}">삭제</button>
            </div>` : ''}
          </div>
        </div>`);
      return;
    }
    const row = rowByStop.get(it.id);
    if (!row) return;
    stopIndex += 1;

    // 앞 구간(leg) 블록
    if (prevStop) {
      parts.push(renderLegBlock(prevStop, it, row));
    }

    const s = it;
    const cat = CATS[s.cat] || CATS.etc;
    const startP = row.plannedStartMin != null ? formatTimeWithDay(row.plannedStartMin) : null;
    const arriveP = row.arriveMin != null ? formatTimeWithDay(row.arriveMin) : null;
    const zeroDup = isZeroMeterDuplicate(row);
    const photos = (s.photoIds || []).map((pid) => store.state.photos.find((p) => p.id === pid)).filter(Boolean);
    const isFirst = stopIndex === 1;
    const isLast = isLastItem;
    const rowCls = `tl-row${isFirst ? ' is-first' : ''}${isLast ? ' is-last' : ''}`;

    let conflictHtml = '';
    if (row.conflict && row.conflict.type !== 'ok') {
      const cls = row.conflict.type === 'delay' ? 'conflict-delay' : row.conflict.type === 'unknown' ? 'conflict-unknown' : row.conflict.type === 'pushed' ? 'conflict-pushed' : 'conflict-tight';
      const icon = row.conflict.type === 'delay' ? '🚨' : row.conflict.type === 'unknown' ? '❔' : '⚠';
      conflictHtml = `<div class="card-conflict ${cls}">${icon} ${esc(row.conflict.message)}</div>`;
    }

    // v1.4.2: 왼쪽 2줄 시간 기둥 — 위: 시작 시각(진하게), 아래: 종료 시각(직접 입력 endTime 이면 진하게, 자동 계산이면 연하게)
    const explicitEnd = explicitEndMin(s) != null;
    const endMin = computeStopEndMin(row.plannedStartMin, s);
    const endP = endMin != null ? formatTimeWithDay(endMin) : null;
    const timeCol = !edit ? `<div class="tl-timecol${startP ? '' : ' is-tbd'}${explicitEnd ? ' is-explicit-end' : ''}" data-action="open-time-sheet" data-id="${s.id}" role="button" tabindex="0" aria-label="${esc(s.title)} 시간만 수정" title="${startP ? '눌러서 시간만 수정 (상세 시트 아님)' : '눌러서 시작·종료 시간 입력'}">${startP
      ? `<span class="tc-start">${esc(startP.text)}</span><span class="tc-end${explicitEnd ? ' is-explicit' : ''}" title="${explicitEnd ? '직접 입력한 종료 시각' : '시작 + 체류 시간으로 자동 계산한 종료 시각'}">${esc(endP ? endP.text : '')}${endP && endP.suffix ? `<small class="tc-dayoff">${esc(endP.suffix)}</small>` : ''}</span>`
      : '<span class="tc-tbd">미정</span>'}</div>` : '';

    parts.push(`
      <div class="${rowCls}">
        <div class="tl-rail"><span class="tl-badge" style="background:${cat.color}">${row.number}</span></div>
        <div class="tl-main">
          <div class="tl-cardline">
          ${timeCol}
          ${!edit ? `<article class="card card-slim${ui.selectedStopId === s.id ? ' is-selected' : ''}" data-action="open-stop" data-id="${s.id}" title="눌러서 상세 보기 (시간·메모·연락처는 상세 시트에서 확인)">
            <div class="card-top">
              <span class="cat-dot" style="background:${cat.color}"></span>
              <div class="card-title">${esc(s.title)}</div>
              ${s.fixed ? '<span class="pill pill-blue">🔒 고정</span>' : ''}
            </div>
          </article>` : `<article class="card${ui.selectedStopId === s.id ? ' is-selected' : ''}" data-action="open-stop" data-id="${s.id}" draggable="true">
            <div class="card-top">
              <span class="cat-dot" style="background:${cat.color}"></span>
              <div class="card-title">${esc(s.title)}</div>
              ${s.fixed ? '<span class="pill pill-blue">🔒 고정</span>' : ''}
              ${s.duplicateFlag ? `<span class="pill pill-warn">${esc(s.duplicateFlag)}</span>` : ''}
              ${zeroDup ? '<span class="pill pill-warn">0m · 같은 좌표</span>' : ''}
            </div>
            <div class="card-time">
              <span>🕘 ${startP ? `${esc(startP.text)}${startP.suffix ? ` <span class="pill pill-warn">${esc(startP.suffix)}</span>` : ''}` : '시작 시각 미정'}</span>
              <span>⏱ 체류 ${esc(formatDuration(s.durationMin))}</span>
              <span class="ct-arrive">${arriveP ? `→ 도착 예상 ${esc(arriveP.text)}${arriveP.suffix ? ` ${esc(arriveP.suffix)}` : ''}` : (row.index > 0 && row.startMin != null ? '→ 도착 미확인' : '')}</span>
            </div>
            ${s.address ? `<div class="card-addr">📍 ${esc(s.address)}</div>` : ''}
            ${s.aiHighlights ? `<div class="card-hl">✨ ${esc(s.aiHighlights)}</div>` : ''}
            <div class="card-vendor">
              ${s.bookingStatus ? `<span class="pill ${bookingPillClass(s.bookingStatus)}">${esc(s.bookingStatus)}</span>` : ''}
              ${s.vendorContact ? `<span class="pill">☎ ${esc(s.vendorContact)}</span>` : ''}
              ${s.whatsappUrl ? '<span class="pill">💬 WhatsApp</span>' : ''}
              ${s.klookUrl ? '<span class="pill">🎫 Klook</span>' : ''}
              ${s.hoursNote ? `<span class="pill" title="${esc(s.hoursNote)}">🕒 영업시간</span>` : ''}
              ${s.memo ? '<span class="pill">📝 메모</span>' : ''}
              ${photos.length ? `<span class="pill">📷 ${photos.length}</span>` : ''}
            </div>
            ${conflictHtml}
            ${photos.length ? `<div class="card-thumbs">${photos.slice(0, 4).map((p) => `<img src="${p.dataUrl}" alt="사진">`).join('')}</div>` : ''}
            <div class="card-edit-row">
              <span class="drag-handle" draggable="true" data-action="noop" title="끌어서 순서 변경">⋮⋮</span>
              <button class="btn btn-sm" data-action="move-up" data-id="${s.id}" ${idx === 0 ? 'disabled' : ''} title="위로 (고정 일정은 건너뜀)">▲</button>
              <button class="btn btn-sm" data-action="move-down" data-id="${s.id}" ${isLastItem ? 'disabled' : ''} title="아래로 (고정 일정은 건너뜀)">▼</button>
              <button class="btn btn-sm ${s.fixed ? 'btn-primary' : ''}" data-action="toggle-fixed" data-id="${s.id}" title="고정 일정은 순서 이동 시 제자리를 지켜요">${s.fixed ? '🔒 고정' : '🔓 고정'}</button>
              <select class="select select-sm" data-change="move-day" data-id="${s.id}" title="다른 날짜로 이동">
                <option value="">날짜 이동…</option>
                ${days.filter((d) => d.id !== day.id).map((d) => `<option value="${d.id}">Day ${d.dayNum} · ${esc(formatDateKo(d.date))}${d.label ? ` (${esc(d.label)})` : ''}</option>`).join('')}
              </select>
              <button class="btn btn-sm btn-danger" data-action="delete-stop" data-id="${s.id}">삭제</button>
            </div>
          </article>`}
          </div>
        </div>
      </div>`);
    prevStop = it;
  });

  parts.push(`
    <div class="tl-actions">
      <button class="btn btn-sm" data-action="add-memo">＋ 메모 추가</button>
      <button class="btn btn-sm btn-primary" data-action="add-place">＋ 장소 추가</button>
      ${!edit ? '<span class="hint">장소 추가·메모 추가는 편집 모드로 전환돼요.</span>' : `<span class="hint">편집 모드 · ${stopCount}곳 · 되돌리기 ${store.undoDepth()}/${UNDO_LIMIT}</span>`}
    </div>`);
  parts.push('</div>'); // timeline
  parts.push('</section>'); // timeline-panel

  // 지도 패널 (데스크톱 좌우 분할 · 모바일은 CSS 로 숨기고 플로팅 전체 화면 지도 사용)
  parts.push(renderMapPanel(ctx));
  parts.push('</div>'); // plan-layout
  // 모바일 플로팅 🗺 지도 보기 버튼 + 전체 화면 지도 오버레이
  parts.push('<button class="btn btn-primary mobile-map-fab" data-action="mobile-map-open" title="지도를 전체 화면으로 보기">🗺 지도 보기</button>');
  if (ui.mobileMapOpen) parts.push(renderMobileMapOverlay(ctx));
  return parts.join('');
}

function summarizeConflicts(rows) {
  const out = [];
  const delays = rows.filter((r) => r.conflict && r.conflict.type === 'delay');
  const pushed = rows.filter((r) => r.conflict && r.conflict.type === 'pushed');
  const tight = rows.filter((r) => r.conflict && r.conflict.type === 'tight');
  const unknown = rows.filter((r) => r.conflict && r.conflict.type === 'unknown');
  if (delays.length) out.push({ level: 'danger', text: `🚨 ${delays.map((r) => `${r.number}. ${r.stop.title} ${r.conflict.message}`).join(' / ')}` });
  if (pushed.length) out.push({ level: 'warn', text: `⚠ ${pushed.map((r) => `${r.number}. ${r.stop.title} ${r.conflict.message}`).join(' / ')}` });
  if (tight.length) out.push({ level: 'warn', text: `⏳ ${tight.map((r) => `${r.number}. ${r.stop.title} ${r.conflict.message}`).join(' / ')}` });
  if (unknown.length) out.push({ level: 'warn', text: `❔ 이동시간 미확인 ${unknown.length}건 — 구간의 '분' 칸에 직접 입력하거나 '🛣 경로 조회'를 눌러 주세요.` });
  return out;
}

function renderLegBlock(prevStop, curStop, row) {
  const leg = row.leg;
  const mode = leg?.mode || 'car';
  const modeInfo = LEG_MODES[mode] || LEG_MODES.car;
  const isFlight = mode === 'flight';
  const travelMode = travelModeForLegMode(mode);
  const straightM = haversineMeters(prevStop.lat, prevStop.lng, curStop.lat, curStop.lng);
  const straightText = straightM == null ? '좌표 없음' : `직선 ${formatDistance(straightM)}`;
  const zero = straightM != null && straightM <= 1;
  const usable = legDurationUsable(leg, mode);
  const routeOk = usable && MapApi.isRouteLeg(leg);
  let travelBadge = '<span class="pill pill-muted">이동시간 미확인</span>';
  if (isFlight && leg && leg.durationMin != null && usable) {
    // v1.9.2: 항공 구간 — 비행시간은 직접 입력값(대권 거리 기준)
    travelBadge = `<span class="pill pill-flight">${modeInfo.icon} ${esc(modeInfo.label)} ${esc(formatDuration(leg.durationMin))} · 비행</span>`;
  } else if (routeOk) {
    travelBadge = `<span class="pill pill-blue">${esc(modeInfo.label)} ${esc(formatDuration(leg.durationMin))} · 예상 경로${leg.roadDistanceM ? ` ${esc(formatDistance(leg.roadDistanceM))}` : ''}</span>`;
  } else if (leg && leg.durationMin != null && usable) {
    const srcLabel = leg.source === 'straight-walk' ? '직선 추정' : ((leg.source === 'google-directions' || leg.source === 'osrm-driving') ? '경로 조회' : '직접 입력');
    travelBadge = `<span class="pill pill-ok">${esc(modeInfo.label)} ${esc(formatDuration(leg.durationMin))} · ${esc(srcLabel)}</span>`;
  }

  const from = prevStop.id;
  const to = curStop.id;
  const routeLink = isFlight ? '' : MapApi.googleMapsDirectionsUrl({ lat: curStop.lat, lng: curStop.lng, address: curStop.address, title: curStop.title }, { lat: prevStop.lat, lng: prevStop.lng }, travelMode);
  return `
    <div class="tl-leg">
      <div class="tl-rail"><span class="tl-leg-marker${isFlight ? ' is-flight' : ''}">${modeInfo.icon}</span></div>
      <div class="leg-card${isFlight ? ' is-flight' : ''}">
        <span class="leg-main">${modeInfo.icon} ${esc(modeInfo.label)}</span>
        <span class="leg-dist">${esc(straightText)}</span>
        ${travelBadge}
        ${zero ? '<span class="leg-zero">0m · 같은 좌표 (재방문이면 유지, 중복이면 삭제 — 자동 삭제 안 함)</span>' : ''}
        <span class="leg-edit">
          <select class="select select-sm" data-change="leg-mode" data-from="${from}" data-to="${to}" title="이동수단 (차량 / 도보 / 대중교통 / 항공)">
            ${Object.entries(LEG_MODES).map(([k, v]) => `<option value="${k}"${k === mode ? ' selected' : ''}>${v.icon} ${v.label}</option>`).join('')}
          </select>
          <input class="input input-sm" type="number" min="0" max="1440" step="1" placeholder="분" data-change="leg-time" data-from="${from}" data-to="${to}" value="${leg && leg.durationMin != null && usable ? leg.durationMin : ''}" title="이동시간 직접 입력(분)">
          ${isFlight
    ? '<span class="leg-flight-note" title="항공 구간은 도로 길찾기를 조회하지 않아요 — 비행시간을 분 칸에 직접 입력">✈️ 비행시간 직접 입력</span>'
    : `<button class="btn btn-sm" data-action="leg-route" data-from="${from}" data-to="${to}" title="이동수단에 맞춤 경로 조회 (Google 길찾기 → 차량은 대체 경로, 도보는 직선 추정)">🛣 경로 조회</button>
          <a class="btn btn-sm btn-ghost" href="${esc(routeLink)}" target="_blank" rel="noopener" title="Google Maps 길찾기 열기">🧭 길찾기</a>`}
          ${leg && leg.durationMin != null ? `<button class="btn btn-sm btn-ghost" data-action="leg-clear" data-from="${from}" data-to="${to}" title="미확인으로 되돌리기">✕</button>` : ''}
        </span>
      </div>
    </div>`;
}

// ---------- v1.5.1: Google Places 검색 결과 목록 ↔ 지도 미리보기 핀·InfoWindow 연동 ----------

function shortPlaceAddress(r) {
  const a = String((r && r.displayName) || '').trim();
  if (!a) return '';
  const parts = a.split(',').map((x) => x.trim()).filter(Boolean);
  return parts.length > 2 ? parts.slice(0, 2).join(', ') : a;
}

// ---------- v1.8.0: 지도 위 플로팅 검색창 · 카테고리 칩 · 최근 검색 기록 · 검색창 너비 드롭다운 ----------

function searchChipById(id) {
  return MapApi.CATEGORY_CHIPS.find((c) => c.id === id) || null;
}

/** 드롭다운 한 줄 — 장소명 · 별점/리뷰 · 유형 · 짧은 주소 (선택하면 미리보기 핀 + 상세 시트로 바로 연결) */
function renderSearchDropdownRowHtml(r, i) {
  const s = ui.search;
  const selected = s.selectedIndex === i;
  const metaBits = [ratingLine(r), r.primaryType].filter(Boolean).join(' · ');
  const addr = shortPlaceAddress(r);
  const chipSource = !!(s.activeChip && s.source === 'chip');
  const pin = chipSource ? String(i + 1) : '📍';
  return `<div class="sr-item sr-card mfs-item${selected ? ' is-selected' : ''}" data-action="pick-search-result" data-index="${i}" role="option" aria-selected="${selected ? 'true' : 'false'}">
    <span class="mfs-item-pin${chipSource ? '' : ' is-search'}" aria-hidden="true">${esc(pin)}</span>
    <div class="mfs-item-main">
      <div class="sr-name">${esc(r.name)}</div>
      ${metaBits ? `<div class="sr-meta">${esc(metaBits)}</div>` : ''}
      ${addr ? `<div class="sr-addr">${esc(addr)}</div>` : ''}
    </div>
  </div>`;
}

/**
 * 검색창 바로 아래 · 검색창과 정확히 같은 너비의 드롭다운 내용 — 결과 / 최근 검색 / 상태.
 * { mode, html } 을 돌려준다: mode 는 내용이 바뀌었는지 가늘게 비교하는 열쇠(입력 중에는 이 값이 바뀜 때만 DOM 을 갱신).
 */
function buildSearchDropdownInnerHtml() {
  const s = ui.search;
  const chip = s.activeChip ? searchChipById(s.activeChip) : null;
  const query = String(s.query || '').trim();
  const foot = '<div class="mfs-dd-foot hint">Google 장소 검색 (Places API New) · 결과를 누르면 지도 핀과 장소 상세(개요·리뷰·사진)가 열립니다 · 개인 주소·예약정보는 검색어에 넣지 마세요.</div>';
  let mode = '';
  let inner = '';
  if (s.loading) {
    mode = `loading:${chip ? chip.id : query}`;
    inner = `<div class="sr-item muted mfs-note">${chip ? `지금 보이는 지도 화면에서 '${esc(chip.label)}' 검색 중…` : '검색 중…'} (Google 장소 검색)</div>`;
  } else if (s.error) {
    mode = `error:${chip ? chip.id : query}:${s.error}`;
    inner = `<div class="sr-item mfs-error"><div class="sr-addr">${esc(s.error)}</div><div class="sr-actions"><a class="btn btn-sm" href="${esc(MapApi.googleMapsSearchUrl(null, null, chip ? chip.query : query))}" target="_blank" rel="noopener">Google 지도에서 직접 검색</a></div></div>`;
  } else if (chip) {
    if (s.results.length) {
      mode = `chip:${chip.id}:${s.results.length}`;
      inner = `<div class="mfs-dd-head">지금 지도 화면 · <strong>${esc(chip.label)}</strong> ${s.results.length}곳</div>${s.results.map(renderSearchDropdownRowHtml).join('')}${foot}`;
    } else {
      mode = `chipEmpty:${chip.id}`;
      inner = `<div class="sr-item muted mfs-note">지금 보이는 지도 화면에 '${esc(chip.label)}' 결과가 없어요 — 지도를 옮긴 뒤 칩을 다시 눌러 보세요.</div>${foot}`;
    }
  } else if (query.length > 0) {
    if (s.source === 'text' && s.resultsQuery === query && s.results.length) {
      mode = `results:${query}:${s.results.length}`;
      inner = `<div class="mfs-dd-head">검색 결과 ${s.results.length}곳</div>${s.results.map(renderSearchDropdownRowHtml).join('')}${foot}`;
    } else if (s.source === 'text' && s.resultsQuery === query) {
      mode = `empty:${query}`;
      inner = `<div class="sr-item muted mfs-note">검색 결과가 없어요 — 장소 이름을 바꿔 다시 검색해 보세요.</div>${foot}`;
    } else {
      mode = `hint:${query}`;
      inner = `<div class="sr-item muted mfs-note">Enter 또는 「검색」을 눌러 Google 장소 검색으로 찾아보세요.</div>${foot}`;
    }
  } else {
    // 입력값이 비어 있으면 localStorage 최근 검색 기록 최대 2개를 보여 준다 (누르면 바로 재검색)
    const recent = Array.isArray(s.recent) ? s.recent.slice(0, MapApi.RECENT_SEARCH_LIMIT) : [];
    mode = `recent:${recent.join('|')}`;
    const recentHtml = recent.length
      ? recent.map((q) => `<button class="mfs-recent-item" type="button" data-action="map-search-recent" data-query="${esc(q)}"><span class="mfs-recent-ico" aria-hidden="true">🕘</span><span class="mfs-recent-q">${esc(q)}</span><span class="mfs-recent-go" aria-hidden="true">↻</span></button>`).join('')
      : '<div class="sr-item muted mfs-note">최근 검색 기록이 없어요 — 장소 이름을 검색하거나, 위 카테고리 칩으로 지금 보이는 지도 화면에서 바로 찾아보세요.</div>';
    inner = `<div class="mfs-dd-head">최근 검색${recent.length ? ` (최대 ${MapApi.RECENT_SEARCH_LIMIT}개)` : ''}</div>${recentHtml}${foot}`;
  }
  return { mode, html: inner };
}

function renderSearchDropdownHtml() {
  const { mode, html } = buildSearchDropdownInnerHtml();
  return `<div class="mfs-dropdown" id="map-search-results" role="listbox" aria-label="검색 결과" data-mode="${esc(mode)}">${html}</div>`;
}

/**
 * 포커스가 들어올 때는 innerHTML 재렌더 없이 드롭다운만 DOM 에 끼워 넣는다 —
 * 입력창을 그대로 두므로 모바일 키보드·한글 IME 조합·커서가 끊기지 않는다.
 */
function openSearchDropdownInDom() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('map-float-search');
  if (!root) return;
  root.classList.add('is-open', 'is-active', 'is-focused');
  let dd = document.getElementById('map-search-results');
  if (!dd) {
    dd = document.createElement('div');
    dd.className = 'mfs-dropdown';
    dd.id = 'map-search-results';
    dd.setAttribute('role', 'listbox');
    dd.setAttribute('aria-label', '검색 결과');
    root.appendChild(dd);
  }
  const { mode, html } = buildSearchDropdownInnerHtml();
  dd.dataset.mode = mode;
  dd.innerHTML = html;
}

/** 검색어를 입력할 때(드롭다운이 열려 있으면) 내용 종류가 바뀐 경우에만 드롭다운 내용을 가볍게 바꿔 준다 */
function syncSearchDropdownTyping() {
  if (!ui.search.dropdownOpen || ui.pinMode) return;
  const dd = typeof document !== 'undefined' ? document.getElementById('map-search-results') : null;
  if (!dd) return;
  const { mode, html } = buildSearchDropdownInnerHtml();
  if (dd.dataset.mode === mode) return;
  dd.dataset.mode = mode;
  dd.innerHTML = html;
}

/** 지도 위에 떠 있는 둥근 플로팅 검색바 + 가로 스크롤 카테고리 칩 + (열렸을 때) 검색창 너비 드롭다운 */
function renderFloatingSearchHtml({ mobile = false } = {}) {
  const s = ui.search;
  const showDropdown = !!(s.dropdownOpen && !ui.pinMode);
  const active = !!(showDropdown || s.focused || String(s.query || '').trim());
  const activeChip = s.activeChip || '';
  const chipsHtml = MapApi.CATEGORY_CHIPS.map((c) => `<button type="button" class="mfs-chip${activeChip === c.id ? ' is-active' : ''}" data-action="map-chip" data-chip="${esc(c.id)}" aria-pressed="${activeChip === c.id ? 'true' : 'false'}" title="지금 보이는 지도 화면에서 '${esc(c.label)}' 검색 (다시 누르면 해제)"><span class="mfs-chip-ico" aria-hidden="true">${c.icon}</span><span>${esc(c.label)}</span></button>`).join('');
  return `
    <div class="map-float-search${mobile ? ' is-mobile' : ''}${showDropdown ? ' is-open' : ''}${active ? ' is-active' : ''}${s.focused ? ' is-focused' : ''}" id="map-float-search">
      <div class="mfs-bar" role="search">
        <span class="mfs-icon" aria-hidden="true">🔍</span>
        <input id="map-search-input" class="mfs-input${mobile ? ' mm-search-input' : ''}" type="search" placeholder="장소·주소 검색 (Google 장소 검색 · 버튼/Enter로만 조회)" value="${esc(s.query || '')}" data-enter="map-search" data-bind="searchQuery" autocomplete="off" enterkeyhint="search" aria-label="장소 검색">
        <button type="button" class="mfs-btn mfs-clear" data-action="map-search-clear" aria-label="검색어 지우기" title="검색어·결과 지우기">✕</button>
        <button type="button" class="mfs-btn mfs-go" data-action="map-search" aria-label="검색" title="검색">검색</button>
      </div>
      <div class="mfs-chips" id="map-cat-chips" role="group" aria-label="카테고리 칩 — 지금 보이는 지도 화면에서 검색">${chipsHtml}</div>
      ${showDropdown ? renderSearchDropdownHtml() : ''}
    </div>`;
}

/** 모바일 전체 화면 지도 오버레이 — 지도 위 플로팅 검색·카테고리 칩 · 번호 핀/동선 · 하단 POI 시트 · 일정 순서 카드 가로 스와이프 */
function renderMobileMapOverlay(ctx) {
  const day = ctx.day;
  const diagramOn = isDiagramOn();
  const googleOn = hasGoogleMapActive();
  const googleLoading = ui.mapEngine.status === 'loading';
  const enginePill = googleOn ? 'Google Maps 한국어' : googleLoading ? 'Google Maps 연결 중…' : '오프라인 순서도';
  const rows = ctx.rows;
  const cards = rows.map((r, i) => {
    const stop = r.stop;
    const cat = CATS[stop.cat] || CATS.etc;
    return `<button class="mm-card${ui.mobileMapStopId === stop.id || ui.selectedStopId === stop.id ? ' is-active' : ''}" data-action="mm-focus" data-id="${esc(stop.id)}" data-index="${i}">
      <span class="num-badge" style="background:${cat.color}">${r.number}</span>
      <span class="mm-card-main"><span class="mm-card-title">${esc(stop.title)}</span><span class="mm-card-time">${r.plannedStartMin != null ? esc(formatTime(r.plannedStartMin)) : '시각 미정'}${stop.fixed ? ' · 🔒' : ''}</span></span>
    </button>`;
  }).join('');
  return `
    <div id="mobile-map-overlay" class="mobile-map-overlay" role="dialog" aria-modal="true" aria-label="전체 화면 지도">
      <div class="mm-head">
        <button class="btn btn-sm btn-primary" data-action="mobile-map-close">← 일정 목록</button>
        <div class="mm-title">🗺 Day ${day.dayNum} 지도 · ${esc(day.label || formatDateKo(day.date))}</div>
        <span class="pill ${googleOn || googleLoading ? 'pill-blue' : 'pill-muted'}">${enginePill}</span>
      </div>
      <div class="mm-search">
        ${ui.previewPin ? `<div class="map-preview-bar"><span>📍 임시 핀: <strong>${esc(String(ui.previewPin.lat))}, ${esc(String(ui.previewPin.lng))}</strong>${ui.previewPin.title ? ` · ${esc(ui.previewPin.title)}` : ''}</span><button class="btn btn-sm btn-primary" data-action="preview-add">이 위치 추가</button><button class="btn btn-sm" data-action="preview-cancel">취소</button></div>` : ''}
        ${renderCatLegend()}
        ${!googleOn && !googleLoading && ui.mapEngine.error ? `<div class="map-tile-warning">⚠ ${esc(ui.mapEngine.error)} <button class="btn btn-sm" data-action="gmap-reconnect">🔄 Google 지도 다시 연결</button></div>` : ''}
        ${googleLoading ? `<div class="map-tile-warning">${esc(MAP_LOADING_TEXT)}</div>` : ''}
      </div>
      <div class="mm-map-wrap">
        <div id="mm-map-canvas" class="mm-map-canvas"${diagramOn ? ' hidden' : ''}></div>
        <div id="mm-diagram-slot" class="map-diagram-wrap"${diagramOn ? '' : ' hidden'}>${diagramOn ? buildDayDiagramHtml(ctx) : ''}</div>
        ${renderFloatingSearchHtml({ mobile: true })}
      </div>
      ${ui.poi ? renderPoiDetailSheetHtml({ mobile: true }) : ''}
      <div class="mm-carousel" id="mm-carousel" aria-label="일정 순서 카드 (가로 스와이프)">${cards || '<div class="hint" style="padding:12px">이 날은 장소가 없어요.</div>'}</div>
    </div>`;
}

function ratingLine(r) {
  if (!r || r.rating == null || !Number.isFinite(Number(r.rating))) return '';
  const cnt = r.userRatingCount != null ? ` · 리뷰 ${Number(r.userRatingCount).toLocaleString('ko-KR')}` : '';
  return `★ ${Number(r.rating).toFixed(1)}${cnt}`;
}

function renderMapPanel(ctx) {
  const day = ctx.day;
  const diagramOn = isDiagramOn();
  const googleOn = hasGoogleMapActive();
  const googleLoading = ui.mapEngine.status === 'loading';
  const enginePill = googleOn ? 'Google Maps 한국어' : googleLoading ? 'Google Maps 연결 중…' : '오프라인 순서도';
  const scopeLabel = ui.mapScope === 'all' ? '전체 일차' : `Day ${day.dayNum}`;
  let bodyHtml = '';
  if (diagramOn) {
    bodyHtml = ui.mapScope === 'all' ? buildAllDiagramHtml() : buildDayDiagramHtml(ctx);
  }
  // v1.7.0: PC 는 지도 왼쪽 패널(map-search-col) 안에, 모바일은 전체 화면 지도 오버레이 하단 시트에 POI 상세를 표시
  // v1.8.0: 검색은 지도 위 플로팅 검색창+드롭다운으로 옮기고, 왼쪽 패널은 상세 시트·임시 핀·경고가 있을 때만 펼친다
  const narrowScreen = typeof window !== 'undefined' && window.innerWidth < 860;
  const poiInPanel = ui.poi && !(narrowScreen && ui.mobileMapOpen);

  const previewHtml = ui.previewPin ? `
    <div class="map-preview-bar">
      <span>📍 임시 핀: <strong>${esc(String(ui.previewPin.lat))}, ${esc(String(ui.previewPin.lng))}</strong>${ui.previewPin.title ? ` · ${esc(ui.previewPin.title)}` : ''} — 지도에서 위치를 확인한 뒤 추가하세요 (자동 확정 아님).</span>
      <button class="btn btn-sm btn-primary" data-action="preview-add">이 위치 추가</button>
      <button class="btn btn-sm" data-action="preview-cancel">취소</button>
    </div>` : '';
  const warnHtml = ui.mapEngine.status === 'error' && ui.mapEngine.error
    ? `<div class="map-tile-warning">⚠ ${esc(ui.mapEngine.error)} <button class="btn btn-sm" data-action="gmap-reconnect">🔄 Google 지도 다시 연결</button></div>` : '';
  const loadingHtml = googleLoading ? `<div class="map-tile-warning">${esc(MAP_LOADING_TEXT)}</div>` : '';
  const colHtml = `${poiInPanel ? renderPoiDetailSheetHtml({ mobile: false }) : ''}${previewHtml}${warnHtml}${loadingHtml}`;

  const attribution = googleOn
    ? '지도 © Google · Google 장소 검색은 검색 버튼/Enter로만 조회 · 온라인 전용 · 점선 = 직선 연결, 실선 = 경로 조회 결과'
    : googleLoading
      ? '지도 © Google · Google 장소 검색 · 온라인 전용 · Google Maps 한국어 지도를 준비하고 있습니다'
      : '오프라인 순서도 — 일정·주소·좌표로 그린 배경 없는 지도 · Google 장소 검색은 버튼/Enter로만 조회 · 온라인이 되면 Google 지도로 표시됩니다';
  // 좁은 화면의 지도 패널은 CSS 로 숨김 — 모바일 전체 화면 지도 오버레이 쪽에만 플로팅 검색을 그려 ID 중복을 막는다
  const floatingSearchHtml = (narrowScreen || ui.mobileMapOpen) ? '' : renderFloatingSearchHtml();

  return `
    <section class="map-panel${ui.mapCollapsed ? ' is-collapsed' : ''}" id="map-panel">
      <div class="map-head">
        <div class="map-head-title">🗺 지도 <span class="pill pill-muted">${esc(scopeLabel)}</span> <span class="pill ${googleOn || googleLoading ? 'pill-blue' : 'pill-muted'}">${enginePill}</span></div>
        <button class="icon-btn map-head-collapse-btn" data-action="toggle-map">${ui.mapCollapsed ? '펼치기 ▼' : '접기 ▲'}</button>
        <button class="icon-btn${ui.mapScope === 'day' ? ' is-active' : ''}" data-action="map-scope" data-scope="day">이 일차</button>
        <button class="icon-btn${ui.mapScope === 'all' ? ' is-active' : ''}" data-action="map-scope" data-scope="all">전체</button>
        <button class="icon-btn${diagramOn ? ' is-active' : ''}" data-action="toggle-diagram" title="배경 지도 없는 순서도 (오프라인용)">순서도</button>
        <button class="icon-btn${ui.pinMode ? ' is-active' : ''}" data-action="toggle-pin-mode" title="지도를 눌러 임시 핀 찍기">📍 핀 찍기</button>
      </div>
      <div class="map-body">
        <div class="map-search-col${colHtml ? '' : ' is-empty'}" id="map-search-col">${colHtml}</div>
        <div class="map-canvas-col" id="map-canvas-col">
          <div id="map-canvas-slot" class="map-canvas-slot"${diagramOn ? ' hidden' : ''}></div>
          <div id="map-diagram-slot" class="map-diagram-wrap"${diagramOn ? '' : ' hidden'}>${bodyHtml}</div>
          ${floatingSearchHtml}
          <div class="map-attribution-note">
            ${esc(attribution)} · ${ui.pinMode ? '📍 지도를 눌러 임시 핀을 찍으세요' : googleOn ? '핀을 누르면 장소 정보창이 열립니다' : diagramOn ? '순서도에는 일정 순서와 구간 거리가 표시됩니다' : '핀을 누르면 장소 정보창이 열립니다'}
          </div>
        </div>
      </div>
    </section>`;
}

function buildDayDiagramHtml(ctx) {
  const { day, rows } = ctx;
  const stops = rows.map((r) => {
    const s = r.stop;
    const cat = CATS[s.cat] || CATS.etc;
    const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
    const conflict = r.conflict && (r.conflict.type === 'delay' || r.conflict.type === 'tight') ? `⚠ ${r.conflict.message}` : '';
    return {
      number: r.number, title: s.title, catLabel: cat.label, catColor: cat.color,
      timeText: startP ? `${startP.text}${startP.suffix ? ` ${startP.suffix}` : ''}` : '시각 미정',
      fixed: !!s.fixed, conflict,
    };
  });
  const legs = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const prev = rows[i - 1];
    const mode = LEG_MODES[r.leg?.mode || 'car'] || LEG_MODES.car;
    const osrm = MapApi.isRouteLeg(r.leg);
    const isFlight = r.leg?.mode === 'flight';
    const travelText = r.travelUnknown ? '이동시간 미확인' : (r.travelMin === 0 ? '이동 없음' : `${formatDuration(r.travelMin)} ${isFlight ? '항공' : (osrm ? `${mode.label} 경로` : (r.leg?.source === 'straight-walk' ? '직선 추정' : '직접 입력'))}`);
    legs.push({ fromNumber: prev.number, toNumber: r.number, straightText: r.straightM != null ? formatDistance(r.straightM) : '', travelText, icon: mode.icon, solid: osrm, flight: isFlight });
  }
  if (!stops.length) return '<div class="empty-state">이 날은 장소가 없어 순서도를 그릴 수 없어요.</div>';
  return MapApi.buildOrderDiagram({ stops, legs, title: `Day ${day.dayNum} 오프라인 순서도` });
}

function buildAllDiagramHtml() {
  const stops = [];
  const legs = [];
  let n = 0;
  for (const day of store.getDays()) {
    const v = day.variants.find((x) => x.id === day.adoptedVariantId) || day.variants[0];
    if (!v) continue;
    const rows = computeItinerary(store.getVariantStops(day.id, v.id), store.legLookup());
    if (!rows.length) continue;
    let prevNum = null;
    for (const r of rows) {
      n += 1;
      const s = r.stop;
      const cat = CATS[s.cat] || CATS.etc;
      const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
      stops.push({
        number: `${day.dayNum}·${r.number}`, title: s.title, catLabel: `Day ${day.dayNum} · ${cat.label}`, catColor: cat.color,
        timeText: startP ? startP.text : '시각 미정', fixed: !!s.fixed,
        conflict: r.conflict && (r.conflict.type === 'delay' || r.conflict.type === 'tight') ? `⚠ ${r.conflict.message}` : '',
      });
      if (prevNum != null) {
        const osrm = MapApi.isRouteLeg(r.leg);
        const isFlight = r.leg?.mode === 'flight';
        legs.push({
          fromNumber: prevNum, toNumber: `${day.dayNum}·${r.number}`,
          straightText: r.straightM != null ? formatDistance(r.straightM) : '',
          travelText: r.travelUnknown ? '이동시간 미확인' : `${formatDuration(r.travelMin)} ${isFlight ? '항공' : (osrm ? '경로 조회' : (r.leg?.source === 'straight-walk' ? '직선 추정' : '직접 입력'))}`,
          icon: (LEG_MODES[r.leg?.mode || 'car'] || LEG_MODES.car).icon, solid: osrm, flight: isFlight,
        });
      }
      prevNum = `${day.dayNum}·${r.number}`;
    }
  }
  if (!stops.length) return '<div class="empty-state">아직 입력된 일정이 없어 순서도를 그릴 수 없어요.</div>';
  return MapApi.buildOrderDiagram({ stops, legs, title: '전체 일차 오프라인 순서도' });
}

function ensureMapCanvasEl() {
  if (!mapCanvasEl) {
    mapCanvasEl = document.createElement('div');
    mapCanvasEl.id = 'map-canvas';
  }
  return mapCanvasEl;
}

function highlightStopCard(stopId) {
  if (!stopId) return;
  ui.selectedStopId = stopId;
  const cards = document.querySelectorAll('article.card');
  cards.forEach((c) => c.classList.toggle('is-selected', c.dataset.id === stopId));
  const el = document.querySelector(`article.card[data-id="${stopId}"]`);
  if (el && typeof el.scrollIntoView === 'function') {
    try { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
  }
}

function focusMapToStop(stopId) {
  const stop = store.getStop(stopId);
  if (!stop || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) return false;
  ui.mobileMapStopId = stopId;
  if (hasGoogleMapActive()) GMapApi.panGoogleMapTo(stop.lat, stop.lng);
  return true;
}

/** 모바일 지도 하단 일정 카드 가로 스크롤 → 가운데 카드의 핀으로 자동 이동 */
function bindMobileMapCarousel() {
  const car = document.getElementById('mm-carousel');
  if (!car || car.dataset.bound === '1') return;
  car.dataset.bound = '1';
  let timer = null;
  car.addEventListener('scroll', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const cards = Array.from(car.querySelectorAll('.mm-card'));
      if (!cards.length) return;
      const mid = car.scrollLeft + (car.clientWidth || 0) / 2;
      let best = cards[0]; let bestD = Infinity;
      for (const c of cards) {
        const center = (c.offsetLeft || 0) + (c.offsetWidth || 0) / 2;
        const d = Math.abs(center - mid);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (best && best.dataset.id && best.dataset.id !== (ui.mobileMapStopId || ui.selectedStopId)) {
        focusMapToStop(best.dataset.id);
        cards.forEach((c) => c.classList.toggle('is-active', c === best));
      }
    }, 120);
  });
}

function afterRenderPlan() {
  const overlayOpen = !!ui.mobileMapOpen;
  if (overlayOpen) bindMobileMapCarousel();
  const narrow = typeof window !== 'undefined' && window.innerWidth < 860;
  // 모바일에서는 일정 화면의 지도 패널을 숨기므로(전체 화면 지도 사용) 지도 엔진을 마운트하지 않는다
  if (narrow && !overlayOpen) {
    if (mapCanvasEl || GMapApi.getGoogleMapInstance()) destroyMapEngines();
    return;
  }
  const slot = document.getElementById(overlayOpen ? 'mm-map-canvas' : 'map-canvas-slot');
  if (!slot) return;
  const diagramOn = isDiagramOn();
  const ctx = dayContext(ui.dayId);
  if (diagramOn) {
    // 오프라인·로딩 중·연결 실패: Google 지도 캔버스를 정리하고 순서도(SVG)를 그대로 보여 준다
    if (mapCanvasEl || GMapApi.getGoogleMapInstance()) destroyMapEngines();
    return;
  }
  if (!ctx || !hasGoogleMapActive()) return;

  // 전체 화면 지도는 #mm-map-canvas 자체를, 데스크톱은 재사용 캔버스를 슬롯에 넣는다
  let canvas;
  if (overlayOpen) {
    canvas = slot;
    slot.hidden = false;
  } else {
    canvas = ensureMapCanvasEl();
    slot.hidden = false;
    if (canvas.parentNode !== slot) slot.appendChild(canvas);
  }

  const cbs = {
    onMapClick: (p) => {
      if (!ui.pinMode) return;
      // 지도를 눌러 임시 핀을 찍으면 검색 선택·미리보기 핀은 해제한다
      clearSearchSelection();
      ui.previewPin = { lat: p.lat, lng: p.lng, title: '지도에서 찍은 임시 핀' };
      ui.pinMode = false;
      toast('임시 핀을 찍었어요 — "이 위치 추가"로 장소를 등록하세요');
      render();
    },
    // Google InfoWindow — 일정 카드 연동(선택 표시·스크롤)은 다시 그리지 않고 DOM 에서만 표시
    onMarkerSelect: (stopId) => { highlightStopCard(stopId); },
    onPreviewDrag: (p) => {
      if (!ui.previewPin) return;
      ui.previewPin = { ...ui.previewPin, lat: p.lat, lng: p.lng };
      render();
    },
    // v1.7.0: 지도 위 기본 장소(POI) 아이콘 클릭 → 장소 상세 시트(개요·리뷰·사진). 핀 찍기 모드에서는 gmaps 가 이 호출을 건너뛴다.
    onPoiClick: (p) => {
      if (!p || !p.placeId) return;
      openPoiSheet({ placeId: p.placeId, lat: p.lat, lng: p.lng });
    },
    onPoiPinClick: (prev) => {
      if (!prev || !prev.placeId || ui.poi) return;
      openPoiSheet({ placeId: prev.placeId, lat: prev.lat, lng: prev.lng });
    },
    // v1.8.0: 카테고리 칩 결과 핀 클릭 → 같은 번호의 결과를 선택(미리보기 핀 + panTo + 상세 시트)
    onChipPinClick: (index) => { act(() => openSearchResult(index)); },
  };

  if (!GMapApi.isGoogleMapMountedOn(canvas)) {
    releaseOtherMapTargets(canvas); // v1.9.1: 오늘 탭 동선 지도 등 다른 캔버스에 붙었던 지도 정리
    const ok = GMapApi.mountGoogleMap(canvas, cbs);
    if (!ok) {
      // API 는 로드됐지만 지도 생성에 실패 — 원인을 함께 보여 주고 오프라인 순서도로 전환한다
      const detail = scrubKeyFromText(GMapApi.getLastMountError ? GMapApi.getLastMountError() : '');
      ui.mapEngine = {
        active: 'google', status: 'error',
        error: detail ? `${MAP_MOUNT_FALLBACK_MESSAGE} (원인: ${detail})` : MAP_MOUNT_FALLBACK_MESSAGE,
        code: 'mount-error',
      };
      GMapApi.destroyGoogleMap();
      if (mapCanvasEl && mapCanvasEl.parentNode) mapCanvasEl.parentNode.removeChild(mapCanvasEl);
      mapCanvasEl = null;
      lastMapFitKey = '';
      toast(ui.mapEngine.error, 'danger', 5000);
      scheduleRender();
      return;
    }
    lastMapFitKey = '';
  }

  const selectedId = overlayOpen ? (ui.mobileMapStopId || ui.selectedStopId) : ui.selectedStopId;
  const scope = overlayOpen ? 'day' : ui.mapScope;
  const data = scope === 'all'
    ? MapApi.buildAllDaysMapData(store, { selectedDayId: ui.dayId, selectedStopId: selectedId })
    : MapApi.buildDayMapData(store, ctx.day.id, ctx.variant.id, ctx.rows, selectedId);
  const fitKey = `google|${overlayOpen ? 'mm' : 'main'}|${ui.dayId}|${scope}|${ctx.variant.id}|${ui.mapVersion}`;
  // v1.5.1: 검색 결과를 선택하면 미리보기 핀 + panTo/줌 (일정 번호 핀·임시 핀과 분리)
  // v1.8.0: 상세 시트가 열려 있으면 InfoWindow 는 자동으로 열지 않고, 같은 장소의 장미색 핀은 미리보기 핀 하나만 그린다
  const searchInfo = buildSearchPreviewInfo();
  // v1.7.0: POI 상세 시트가 열려 있으면 장미색 미리보기 핀을 그 좌표에 유지한다 (panTo 없음)
  const poiInfo = (ui.poi && Number.isFinite(Number(ui.poi.lat)) && Number.isFinite(Number(ui.poi.lng)))
    ? { placeId: ui.poi.placeId, lat: Number(ui.poi.lat), lng: Number(ui.poi.lng), title: (poiOverviewData(ui.poi) || {}).name || ui.poi.name || '선택한 장소' }
    : null;
  const chipPins = buildChipPins();
  const tempPreview = (ui.previewPin && ui.previewPin.kind !== 'search') ? ui.previewPin : null;
  const needFit = !searchInfo && !poiInfo && (fitKey !== lastMapFitKey || !!tempPreview);
  // 명시적 좌표 찍기 모드(📍 핀 찍기)에서는 POI 클릭 대신 기존 지도 클릭 좌표 찍기로 동작
  GMapApi.setGoogleMapPoiClickEnabled(!ui.pinMode);
  GMapApi.renderGoogleMapItems({
    markers: data.markers, lines: data.lines, previewPin: tempPreview,
    searchPin: searchInfo,
    poiPin: searchInfo ? null : poiInfo,
    chipPins,
    fit: needFit, fitKey,
  });
  if (!searchInfo && !poiInfo) lastMapFitKey = fitKey;
}

// ---------- v1.9.1: 오늘 탭 동선 지도 (Google Maps) · 탭 전환 시 정리 ----------

/**
 * 다른 캔버스(일정 탭 지도 · 모바일 오버레이 · 오늘 탭 동선 지도)에 붙어 있는 지도를 정리한다.
 * gmaps 는 지도 인스턴스가 하나뿐이라 새 캔버스에 마운트하기 전에 이전 캔버스를 비워 충돌·잔상이 남지 않게 한다.
 */
function releaseOtherMapTargets(nextCanvas) {
  const mounted = typeof GMapApi.getGoogleMapMountedElement === 'function' ? GMapApi.getGoogleMapMountedElement() : null;
  if (mounted && mounted !== nextCanvas) {
    GMapApi.destroyGoogleMap();
    try { mounted.innerHTML = ''; } catch (e) { /* ignore */ }
  }
  if (mapCanvasEl && mapCanvasEl !== nextCanvas && mapCanvasEl.innerHTML) { try { mapCanvasEl.innerHTML = ''; } catch (e) { /* ignore */ } }
  if (todayMapCanvasEl && todayMapCanvasEl !== nextCanvas && todayMapCanvasEl.innerHTML) { try { todayMapCanvasEl.innerHTML = ''; } catch (e) { /* ignore */ } }
  const mmCanvas = typeof document !== 'undefined' ? document.getElementById('mm-map-canvas') : null;
  if (mmCanvas && mmCanvas !== nextCanvas && mmCanvas.innerHTML) mmCanvas.innerHTML = '';
  lastMapFitKey = '';
  lastTodayMapFitKey = '';
  lastTodayMapSig = '';
}

/** 오늘 탭 동선 지도 캔버스 (재사용 — 재렌더마다 지도를 새로 만들지 않는다) */
function ensureTodayMapCanvasEl() {
  if (!todayMapCanvasEl) {
    todayMapCanvasEl = document.createElement('div');
    todayMapCanvasEl.id = 'today-route-map-canvas';
    todayMapCanvasEl.className = 'today-route-map';
  }
  return todayMapCanvasEl;
}

/** 오늘 탭 동선 지도가 떠 있으면 정리한다 (다른 탭 이동 · 오프라인 폴백 · 일차 없음) */
function cleanupTodayRouteMap() {
  if (!todayMapCanvasEl) { lastTodayMapFitKey = ''; return; }
  if (GMapApi.isGoogleMapMountedOn(todayMapCanvasEl)) {
    GMapApi.destroyGoogleMap();
    try { todayMapCanvasEl.innerHTML = ''; } catch (e) { /* ignore */ }
  }
  if (todayMapCanvasEl.parentNode) todayMapCanvasEl.parentNode.removeChild(todayMapCanvasEl);
  lastTodayMapFitKey = '';
  lastTodayMapSig = '';
}

/**
 * 오늘 탭 동선 지도 — Google Maps 가 활성일 때만 오늘 일차의 번호 핀·동선을 실제 지도에 그린다.
 * Google Maps 가 없거나 오프라인이면 호출되지 않고(또는 정리되고), 카드에는 SVG 프리뷰가 남는다.
 */
function afterRenderToday() {
  const slot = document.getElementById('today-route-map-slot');
  if (!slot || !hasGoogleMapActive()) { cleanupTodayRouteMap(); return; }
  const m = computeTodayModel();
  if (!m.day || !m.rows || !m.rows.length) { cleanupTodayRouteMap(); return; }
  const ctx = adoptedContext(m.day);
  const canvas = ensureTodayMapCanvasEl();
  if (slot.firstChild !== canvas) { slot.innerHTML = ''; slot.appendChild(canvas); }
  if (!GMapApi.isGoogleMapMountedOn(canvas)) {
    releaseOtherMapTargets(canvas);
    const ok = GMapApi.mountGoogleMap(canvas, {
      // 오늘 탭은 핀 클릭 시 gmaps 가 여는 InfoWindow(상세 보기 · 구글 지도 열기)만 쓴다
      onMarkerSelect: () => {},
      onMapClick: () => {},
    });
    if (!ok) {
      // 지도 생성 실패 — 원인을 함께 보여 주고 오늘 카드는 SVG 프리뷰로 폴백한다
      const detail = scrubKeyFromText(GMapApi.getLastMountError ? GMapApi.getLastMountError() : '');
      ui.mapEngine = {
        active: 'google', status: 'error',
        error: detail ? `${MAP_MOUNT_FALLBACK_MESSAGE} (원인: ${detail})` : MAP_MOUNT_FALLBACK_MESSAGE,
        code: 'mount-error',
      };
      GMapApi.destroyGoogleMap();
      try { canvas.innerHTML = ''; } catch (e) { /* ignore */ }
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      lastTodayMapFitKey = '';
      toast(ui.mapEngine.error, 'danger', 5000);
      scheduleRender();
      return;
    }
    lastTodayMapFitKey = '';
    lastTodayMapSig = '';
  }
  const data = MapApi.buildDayMapData(store, ctx.day.id, ctx.variant.id, ctx.rows, null);
  const sig = [
    ctx.day.id, ctx.variant.id, ui.mapVersion,
    ctx.rows.map((r) => `${r.number}:${r.stop.id}:${r.stop.title}:${r.stop.cat}:${r.plannedStartMin != null ? r.plannedStartMin : ''}:${r.stop.fixed ? 1 : 0}`).join(','),
    data.lines.length,
  ].join('|');
  if (sig === lastTodayMapSig) return; // 같은 데이터면 다시 그리지 않는다 (30초 시계 렌더·토스트 재렌더 대비)
  const fitKey = `today|${ctx.day.id}|${ctx.variant.id}|${ui.mapVersion}`;
  const needFit = fitKey !== lastTodayMapFitKey;
  // 오늘 탭 지도는 보기용 — POI 클릭으로 상세 시트가 열리지 않게 한다 (일정 탭이 다시 켠다)
  GMapApi.setGoogleMapPoiClickEnabled(false);
  GMapApi.renderGoogleMapItems({ markers: data.markers, lines: data.lines, fit: needFit, fitKey });
  lastTodayMapFitKey = fitKey;
  lastTodayMapSig = sig;
}

// ---------- v1.8.0: 플로팅 검색 — 포커스·드롭다운·최근 검색·카테고리 칩 ----------

function currentSearchQueryValue() {
  const el = typeof document !== 'undefined' ? document.getElementById('map-search-input') : null;
  if (el) return String(el.value || '');
  return String(ui.search.query || '');
}

function captureSearchFocus() {
  if (typeof document === 'undefined') return null;
  const el = document.activeElement;
  if (!el || el.id !== 'map-search-input') return null;
  let start = null; let end = null;
  try { start = el.selectionStart; end = el.selectionEnd; } catch (e) { /* ignore */ }
  return { start, end };
}

/** 전역 innerHTML 재렌더 뒤에도 플로팅 검색 입력창의 포커스·커서 위치를 유지한다 */
function restoreSearchFocus(pos) {
  // 드롭다운이 닫혔거나 검색이 선택돼 포커스가 빠졌으면 되돌리지 않는다 (예: 결과 선택 → 드롭다운 닫힘)
  if (!ui.search.focused || !ui.search.dropdownOpen) return;
  const el = typeof document !== 'undefined' ? document.getElementById('map-search-input') : null;
  if (!el) return;
  try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* ignore */ } }
  try {
    if (pos && pos.start != null) {
      const len = String(el.value || '').length;
      const s = Math.min(pos.start, len);
      const en = Math.min(pos.end == null ? s : pos.end, len);
      el.setSelectionRange(s, en);
    }
  } catch (e) { /* ignore */ }
}

/** 드롭다운만 DOM 에서 바로 닫는다 (재렌더 없이 — 바깥 클릭이 지나가는 클릭을 가로채지 않게) */
function closeSearchDropdown() {
  if (!ui.search.dropdownOpen && !ui.search.focused) return;
  ui.search = { ...ui.search, dropdownOpen: false, focused: false };
  if (typeof document === 'undefined') return;
  const root = document.getElementById('map-float-search');
  if (root) {
    root.classList.remove('is-open', 'is-focused');
    if (!String(ui.search.query || '').trim() && !ui.search.activeChip) root.classList.remove('is-active');
  }
  const dd = document.getElementById('map-search-results');
  if (dd && dd.parentNode) dd.parentNode.removeChild(dd);
}

/** 검색창에 포커스가 들어오면 드롭다운(최근 기록 또는 직전 결과)을 연다 · 핀 찍기 중이면 해제 */
function onFocusIn(e) {
  if (locked) return;
  const input = e.target && e.target.closest ? e.target.closest('#map-search-input') : null;
  if (!input) return;
  if (ui.search.dropdownOpen && ui.search.focused) return;
  if (ui.pinMode) {
    // 핀 찍기 중 검색창을 누르면 핀 찍기를 풀고(버튼 활성 표시도 바뀜) 드롭다운을 연다
    ui.pinMode = false;
    ui.search = { ...ui.search, dropdownOpen: true, focused: true };
    render();
    return;
  }
  ui.search = { ...ui.search, dropdownOpen: true, focused: true };
  openSearchDropdownInDom();
}

/** 카테고리 칩 결과를 지도에 그릴 핀 목록으로 만든다 (칩 활성 + 칩 결과일 때만) */
function buildChipPins() {
  const s = ui.search;
  if (!s.activeChip || s.source !== 'chip' || !Array.isArray(s.results)) return null;
  const pins = [];
  s.results.forEach((r, i) => {
    const lat = Number(r && r.lat);
    const lng = Number(r && r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    pins.push({ index: i, lat, lng, label: String(i + 1), name: r.name || `검색 결과 ${i + 1}` });
  });
  return pins.length ? pins : null;
}

/** 새 검색어 실행 — 최근 기록 맨 앞에 저장(중복 제거·최대 2개) → Text Search(New) → 드롭다운 결과 */
async function runMapSearch(rawQuery) {
  const q = String(rawQuery != null ? rawQuery : (currentSearchQueryValue() || ui.search.query || '')).trim();
  if (q.length < 2) { toast('검색어를 2자 이상 입력하세요.', 'warn'); return; }
  ui.mmDetail = null;
  if (ui.poi && ui.poi.fromSearch) ui.poi = null;
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
  const recent = MapApi.pushRecentSearch(q);
  ui.search = {
    ...ui.search,
    query: q, loading: true, open: true, dropdownOpen: true, error: '', results: [], note: '', provider: 'google',
    selectedIndex: null, detail: null, sheetCollapsed: false,
    activeChip: '', source: 'text', resultsQuery: '', recent,
  };
  render();
  const res = await runPlaceSearch(q);
  // 그사이 다른 검색·칩 검색이 시작됐으면 늦게 온 결과는 버린다
  if (ui.search.source !== 'text' || ui.search.query !== q) return;
  ui.search = {
    ...ui.search, loading: false, results: res.results || [], error: res.ok ? '' : res.error,
    cached: !!res.cached, provider: res.provider || 'google', note: res.note || '', resultsQuery: q,
  };
}

/** 카테고리 칩 클릭 — 지금 보이는 지도 뷰포트(getBounds) 안에서만 즉시 검색 · 다시 누르면 해제 */
async function toggleCategoryChip(chipId) {
  const chip = searchChipById(chipId);
  if (!chip) return;
  if (ui.search.activeChip === chip.id) {
    // 다시 누르면 해제 · 칩 결과 핀 정리 (입력한 검색어·결과는 유지하지 않고 비운다)
    ui.search = {
      ...ui.search, activeChip: '', source: '', results: [], resultsQuery: '', error: '', loading: false,
      selectedIndex: null, detail: null, dropdownOpen: false, focused: false,
    };
    if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
    if (ui.poi && ui.poi.fromSearch) ui.poi = null;
    if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
    toast(`'${chip.label}' 칩 검색을 해제했어요.`);
    return;
  }
  if (!hasGoogleMapActive() || isDiagramOn()) {
    toast('카테고리 칩은 Google 지도가 표시될 때 현재 보이는 지도 화면 안에서 검색해요. 지도를 연결한 뒤 다시 눌러 주세요.', 'warn', 4200);
    return;
  }
  const bounds = GMapApi.getGoogleMapBounds();
  if (!bounds) {
    toast('지금 보이는 지도 화면 영역을 읽지 못했어요 — 지도를 살짝 움직인 뒤 다시 눌러 주세요.', 'warn', 4200);
    return;
  }
  ui.mmDetail = null;
  if (ui.poi && ui.poi.fromSearch) ui.poi = null;
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
  ui.search = {
    ...ui.search,
    activeChip: chip.id, source: 'chip', query: '', results: [], resultsQuery: '',
    loading: true, open: true, dropdownOpen: true, error: '', note: '',
    selectedIndex: null, detail: null,
  };
  render();
  const res = await GMapApi.searchPlacesGoogle(chip.query, { bounds, maxResults: 10 });
  if (ui.search.activeChip !== chip.id || ui.search.source !== 'chip') return;
  ui.search = {
    ...ui.search, loading: false,
    results: res.ok ? (res.results || []).slice(0, 10) : [],
    error: res.ok ? '' : (res.error || 'Google 장소 검색에 실패했어요.'),
    cached: !!res.cached, provider: 'google',
  };
}

/** 드롭다운 결과(또는 칩 결과 핀) 선택 → 미리보기 핀 + panTo + v1.7.0 상세 시트 바로 연결 */
async function openSearchResult(index) {
  const r = selectSearchResult(index);
  if (!r) return false;
  if (r.placeId) {
    await openPoiSheet({
      placeId: r.placeId, lat: r.lat, lng: r.lng, name: r.name, rating: r.rating, userRatingCount: r.userRatingCount,
      primaryType: r.primaryType, address: r.displayName, googleMapsURI: r.googleMapsURI, fromSearch: true,
    });
  } else {
    render();
  }
  return true;
}

// ---------- v1.5.1: 검색 결과 선택 · 상세 · 일정 추가 · 지우기 ----------

/** 검색 결과를 선택하면 지도에 그릴 미리보기 핀·InfoWindow 정보 (선택 없으면 null) */
function buildSearchPreviewInfo() {
  const s = ui.search;
  if (!ui.previewPin || ui.previewPin.kind !== 'search' || s.selectedIndex == null) return null;
  const r = (s.results || [])[s.selectedIndex];
  if (!r) return null;
  const d = (s.detail && s.detail.placeId === r.placeId) ? s.detail : null;
  return {
    index: s.selectedIndex,
    lat: r.lat, lng: r.lng,
    name: r.name, title: r.name,
    rating: r.rating, userRatingCount: r.userRatingCount,
    primaryType: r.primaryType || '',
    address: r.displayName || '',
    googleMapsURI: r.googleMapsURI || '',
    placeId: r.placeId || '',
    details: (d && d.data) || null,
    detailLoading: !!(d && d.loading),
    detailError: (d && d.error) || '',
    openInfo: !ui.poi, // v1.8.0: 상세 시트가 열려 있으면 InfoWindow 는 자동으로 열지 않는다
    focus: true,
    zoom: 16,
  };
}

function clearSearchSelection() {
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  if (ui.search.selectedIndex != null || ui.search.detail) {
    ui.search = { ...ui.search, selectedIndex: null, detail: null };
  }
}

/** 검색 결과 항목 선택 — 드롭다운 닫힘 + 미리보기 핀(장미색 #E11D48) + 지도 panTo/줌. 결과 항목을 돌려준다. */
function selectSearchResult(index) {
  const i = Number(index);
  const r = (ui.search.results || [])[i];
  if (!r) return null;
  ui.search = { ...ui.search, selectedIndex: i, detail: null, sheetCollapsed: false, dropdownOpen: false, focused: false };
  ui.previewPin = { lat: r.lat, lng: r.lng, title: r.name, kind: 'search', searchIndex: i };
  if (ui.mapScope === 'all') ui.mapScope = 'day';
  if (ui.mapCollapsed) ui.mapCollapsed = false;
  ui.mmDetail = null;
  return r;
}

/** 2단계 Place Details — 「상세 보기」를 눌렀을 때만 호출, 다시 누르면 접기 */
async function toggleSearchDetail(index) {
  const i = Number.isFinite(Number(index)) && index !== undefined && index !== null ? Number(index) : ui.search.selectedIndex;
  const r = (ui.search.results || [])[i];
  if (!r || !r.placeId) { toast('이 결과는 상세 정보를 불러올 수 없어요.', 'warn'); return; }
  if (ui.search.selectedIndex !== i || !(ui.previewPin && ui.previewPin.kind === 'search')) selectSearchResult(i);
  const cur = ui.search.detail;
  if (cur && cur.placeId === r.placeId && !cur.loading) {
    ui.search = { ...ui.search, detail: null };
    return;
  }
  ui.search = { ...ui.search, detail: { placeId: r.placeId, loading: true, error: '', data: null } };
  render();
  const res = await GMapApi.fetchPlaceDetails(r.placeId);
  if (!ui.search.detail || ui.search.detail.placeId !== r.placeId) return;
  if (!res.ok) {
    ui.search = { ...ui.search, detail: { placeId: r.placeId, loading: false, error: res.error || '상세 정보를 불러오지 못했어요.', data: null } };
    return;
  }
  r.details = res.details;
  ui.search = { ...ui.search, detail: { placeId: r.placeId, loading: false, error: '', data: res.details, cached: !!res.cached } };
}

/** v1.7.0: 검색 결과·지도 POI 공용 — 현재 일차 끝에 장소 추가(Undo 1단계) */
async function addPlaceToDay(place, d) {
  const day = store.getDay(ui.dayId) || store.getDays()[0];
  if (!day) { toast('일차가 없습니다.', 'warn'); return null; }
  const variantId = variantFor(day);
  const cat = typeof GMapApi.inferCategoryFromPlace === 'function' ? GMapApi.inferCategoryFromPlace(place) : 'spot';
  const created = await store.createStop({
    dayId: day.id, variantId, title: place.name, cat,
    lat: place.lat, lng: place.lng, address: place.displayName || '',
    googlePlaceId: place.placeId || '', googleMapsURI: (d && d.googleMapsURI) || place.googleMapsURI || '',
    phone: (d && d.phone) || '', openingHours: (d && d.openingHoursText) || '', websiteUri: (d && d.websiteUri) || '',
    googleRating: place.rating != null ? place.rating : null, googleRatingCount: place.userRatingCount != null ? place.userRatingCount : null,
    googlePhotoName: (d && d.photoName) || '',
  }, { label: '지도에서 장소 추가' });
  ui.mapVersion += 1;
  if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
  const catLabel = CATS[cat] ? CATS[cat].label : '기타';
  toast(`일정에 추가했어요: ${created.title} · Day ${day.dayNum} 끝 (${catLabel} · ↶ 되돌리기 가능)`, 'ok', 3200);
  return created;
}

/** 「＋ 이 날 일정에 추가」 — 현재 선택된 일차 끝에 즉시 추가(Undo 1단계) + 미리보기 핀·검색 선택 해제 */
async function addSearchResultToDay(index) {
  const i = Number.isFinite(Number(index)) && index !== undefined && index !== null ? Number(index) : ui.search.selectedIndex;
  const r = (ui.search.results || [])[i];
  if (!r) return false;
  const d = (ui.search.detail && ui.search.detail.placeId === r.placeId && ui.search.detail.data) ? ui.search.detail.data : (r.details || null);
  const created = await addPlaceToDay(r, d);
  if (!created) return false;
  // 미리보기 핀·검색 선택 해제 (목록은 남겨 두어 다른 결과도 이어서 추가할 수 있게)
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  ui.search = { ...ui.search, selectedIndex: null, detail: null };
  ui.mmDetail = null;
  return true;
}

/** 「✕」 — 검색어·결과·칩·미리보기 핀·드롭다운을 깔끔하게 닫기 (검색에서 연 상세 시트만 닫음) */
function clearSearchAll() {
  ui.search = {
    ...ui.search,
    query: '', results: [], error: '', loading: false, open: false, cached: false, provider: 'google', note: '',
    selectedIndex: null, detail: null, sheetCollapsed: false,
    dropdownOpen: false, focused: false, activeChip: '', source: '', resultsQuery: '',
  };
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  ui.mmDetail = null;
  if (ui.poi && ui.poi.fromSearch) ui.poi = null;
  if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
}

// ---------- v1.7.0: 지도 POI 상세 시트 (구글 지도 스타일 · 개요/리뷰/사진 지연 로딩 + 라이트박스) ----------
// 비용 절감: 개요(Enterprise)는 시트를 열 때 1회, 리뷰(Enterprise+Atmosphere)는 「리뷰」 탭을 누를 때만 1회,
// 사진 이미지는 「사진」 탭을 누를 때만 불러온다. 모든 결과는 placeId 별 메모리 캐시(gmaps.js)를 재사용한다.

const POI_TABS = [['overview', '개요'], ['reviews', '리뷰'], ['photos', '사진']];

function poiOverviewData(poi) {
  return (poi && poi.overview && poi.overview.data) || null;
}

function poiPhotoList(poi) {
  const d = poiOverviewData(poi);
  return GMapApi.buildPoiPhotoList(d && d.photos);
}

function poiAttributionHtml(attributions) {
  const list = Array.isArray(attributions) ? attributions : [];
  const parts = list.map((a) => {
    const name = esc(a.displayName || 'Google 사용자');
    const uri = safeHttpUrl(a.uri);
    return uri ? `<a href="${esc(uri)}" target="_blank" rel="noopener">${name}</a>` : name;
  }).filter(Boolean);
  if (!parts.length) return '<span class="poi-credit-none">© Google</span>';
  return `사진: ${parts.join(', ')}`;
}

function renderPoiOverviewTabHtml(poi) {
  const ov = poi.overview || {};
  if (ov.loading && !ov.data) return '<div class="poi-loading hint">장소 정보를 불러오는 중…</div>';
  if (ov.error && !ov.data) {
    return `<div class="notice notice-warn">${esc(ov.error)} <button class="btn btn-sm" data-action="poi-retry">다시 시도</button></div>`;
  }
  const d = ov.data;
  if (!d) return '';
  const tel = telHref(d.phone);
  const web = safeHttpUrl(d.websiteUri);
  const week = Array.isArray(d.weekdayDescriptions) ? d.weekdayDescriptions : [];
  const openBadge = d.openNow == null ? '' : `<span class="poi-open${d.openNow ? ' is-open' : ' is-closed'}">${d.openNow ? '● 지금 영업 중' : '● 지금 영업 종료'}</span>`;
  const rows = [];
  if (week.length || d.openNow != null) {
    rows.push(`<div class="poi-row"><span class="poi-label">영업시간</span><div class="poi-val">
      ${openBadge}
      ${d.todayHours ? `<div class="poi-today">${esc(d.todayHours)} <span class="hint">(오늘)</span></div>` : ''}
      ${week.length ? `<details class="poi-hours-details"><summary>요일별 영업시간 보기 (${week.length}일)</summary><div class="poi-week">${week.map(esc).join('<br>')}</div></details>` : ''}
    </div></div>`);
  }
  if (d.formattedAddress) {
    rows.push(`<div class="poi-row"><span class="poi-label">주소</span><div class="poi-val"><div class="wrap-any">${esc(d.formattedAddress)}</div><button class="btn btn-sm mt-4" data-action="poi-copy-address" data-text="${esc(d.formattedAddress)}">📋 주소 복사</button></div></div>`);
  }
  if (d.phone) {
    rows.push(`<div class="poi-row"><span class="poi-label">전화번호</span><div class="poi-val">${tel ? `<a href="${esc(tel)}">${esc(d.phone)}</a>` : esc(d.phone)}</div></div>`);
  }
  if (web) {
    rows.push(`<div class="poi-row"><span class="poi-label">웹사이트</span><div class="poi-val"><a href="${esc(web)}" target="_blank" rel="noopener" class="wrap-any">${esc(d.websiteUri)}</a></div></div>`);
  }
  if (d.priceLevelLabel || d.priceRangeLabel) {
    rows.push(`<div class="poi-row"><span class="poi-label">가격대</span><div class="poi-val">${esc([d.priceLevelLabel, d.priceRangeLabel].filter(Boolean).join(' · '))}</div></div>`);
  }
  if (!rows.length) return '<div class="hint">제공된 상세 정보가 없어요. 사진·리뷰 탭이나 Google 지도에서 확인해 보세요.</div>';
  return `
    ${ov.error ? `<div class="notice notice-warn mb-8">${esc(ov.error)} <button class="btn btn-sm" data-action="poi-retry">다시 시도</button></div>` : ''}
    <div class="poi-rows">${rows.join('')}</div>
    <div class="hint mt-8">Google Places에서 불러온 정보예요 — 영업시간·가격은 방문 전 한 번 더 확인하세요.</div>`;
}

function renderPoiReviewsTabHtml(poi) {
  const rv = poi.reviews || {};
  if (rv.loading) return '<div class="poi-loading hint">리뷰를 불러오는 중… (Google 리뷰)</div>';
  if (rv.error) return `<div class="notice notice-warn">${esc(rv.error)} <button class="btn btn-sm" data-action="poi-reviews-retry">다시 시도</button></div>`;
  const data = rv.data;
  if (!data) return '<div class="hint">리뷰 탭을 눌러 불러오세요.</div>';
  const d = poiOverviewData(poi);
  const googleUri = (d && d.googleMapsURI) || poi.googleMapsURI || '';
  const mapUrl = GMapApi.buildGoogleMapsPlaceUrl({ placeId: poi.placeId, googleMapsURI: googleUri, lat: poi.lat, lng: poi.lng, name: (d && d.name) || poi.name || '' });
  const list = Array.isArray(data.reviews) ? data.reviews.slice(0, GMapApi.POI_MAX_REVIEWS) : [];
  return `
    ${data.summary ? `<div class="poi-summary"><div class="poi-summary-title">✨ AI 리뷰 요약</div><div class="poi-summary-text">${esc(data.summary)}</div>${data.disclosure ? `<div class="hint mt-4">${esc(data.disclosure)}</div>` : ''}</div>` : ''}
    ${list.length ? list.map((r) => `
      <div class="poi-review">
        <div class="poi-review-head">
          <span class="poi-stars" aria-label="별점 ${r.rating}/5">${'★'.repeat(r.rating)}${'☆'.repeat(Math.max(0, 5 - r.rating))}</span>
          <span class="poi-review-author">${r.authorUri ? `<a href="${esc(r.authorUri)}" target="_blank" rel="noopener">${esc(r.authorName)}</a>` : esc(r.authorName)}</span>
          ${r.relativeTime ? `<span class="poi-review-time">${esc(r.relativeTime)}</span>` : ''}
        </div>
        ${r.text ? `<div class="poi-review-text">${esc(r.text)}</div>` : ''}
      </div>`).join('') : '<div class="hint">아직 표시할 리뷰가 없어요.</div>'}
    <div class="hint poi-reviews-note">Google API 정책상 상위 최대 5개만 표시됩니다.</div>
    <a class="btn btn-sm mt-4" href="${esc(mapUrl)}" target="_blank" rel="noopener">Google 지도에서 전체 리뷰 보기</a>`;
}

function renderPoiPhotosTabHtml(poi) {
  const ov = poi.overview || {};
  if (ov.loading && !ov.data) return '<div class="poi-loading hint">사진 목록을 불러오는 중…</div>';
  if (ov.error && !ov.data) return `<div class="notice notice-warn">${esc(ov.error)} <button class="btn btn-sm" data-action="poi-retry">다시 시도</button></div>`;
  const photos = poiPhotoList(poi);
  const name = (ov.data && ov.data.name) || poi.name || '장소';
  if (!photos.length) return '<div class="hint">이 장소는 표시할 사진이 없어요.</div>';
  return `
    <div class="hint">사진 ${photos.length}장 (최대 ${GMapApi.POI_MAX_PHOTOS}장) · 사진을 누르면 크게 볼 수 있어요.</div>
    <div class="poi-photo-grid">
      ${photos.map((ph, i) => `
        <figure class="poi-photo">
          <button class="poi-photo-btn" data-action="poi-photo-open" data-index="${i}" aria-label="${esc(name)} 사진 ${i + 1} 크게 보기">
            <img class="poi-photo-img" src="${esc(ph.url)}" alt="${esc(name)} 사진 ${i + 1}" loading="lazy">
          </button>
          <figcaption class="poi-photo-credit">${poiAttributionHtml(ph.authorAttributions)}</figcaption>
        </figure>`).join('')}
    </div>`;
}

function renderPoiLightboxHtml(poi, photos, name) {
  const n = photos.length;
  if (!n) return '';
  const i = Math.max(0, Math.min(n - 1, Number(poi.lightbox) || 0));
  const ph = photos[i];
  return `
    <div class="poi-lightbox" data-action="poi-lightbox-close" role="dialog" aria-modal="true" aria-label="${esc(name)} 사진 크게 보기">
      <button class="poi-lb-btn poi-lb-close" data-action="poi-lightbox-close" aria-label="사진 닫기" title="닫기 (ESC)">✕</button>
      <button class="poi-lb-btn poi-lb-prev" data-action="poi-lightbox-prev" aria-label="이전 사진" title="이전 사진 (←)">‹</button>
      <div class="poi-lb-stage" data-action="noop">
        <img class="poi-lb-img" src="${esc(ph.url)}" alt="${esc(name)} 사진 ${i + 1}" data-photo-index="${i}">
        <div class="poi-lb-meta">
          <span class="poi-lb-count">${i + 1} / ${n}</span>
          <span class="poi-lb-credit">${poiAttributionHtml(ph.authorAttributions)}</span>
        </div>
      </div>
      <button class="poi-lb-btn poi-lb-next" data-action="poi-lightbox-next" aria-label="다음 사진" title="다음 사진 (→)">›</button>
    </div>`;
}

/** 구글 지도 스타일 장소 상세 시트 — PC: 지도 왼쪽 패널 / 모바일: 전체 화면 지도 오버레이 하단 시트 */
function renderPoiDetailSheetHtml({ mobile = false } = {}) {
  const poi = ui.poi;
  if (!poi) return '';
  const d = poiOverviewData(poi);
  const name = (d && d.name) || poi.name || '장소';
  const typeLabel = (d && d.primaryType) || poi.primaryType || '';
  const rating = d && d.rating != null ? d.rating : poi.rating;
  const count = d && d.userRatingCount != null ? d.userRatingCount : poi.userRatingCount;
  const addr = (d && d.formattedAddress) || poi.address || '';
  const priceLevelLabel = (d && d.priceLevelLabel) || '';
  const priceRangeLabel = (d && d.priceRangeLabel) || '';
  const googleUri = (d && d.googleMapsURI) || poi.googleMapsURI || '';
  const mapUrl = GMapApi.buildGoogleMapsPlaceUrl({ placeId: poi.placeId, googleMapsURI: googleUri, lat: poi.lat, lng: poi.lng, name });
  const photos = poiPhotoList(poi);
  const tab = ['overview', 'reviews', 'photos'].includes(poi.tab) ? poi.tab : 'overview';
  const tabLabel = { overview: '개요', reviews: '리뷰', photos: photos.length ? `사진 ${photos.length}` : '사진' };
  const ratingText = ratingLine({ rating, userRatingCount: count });

  let body = '';
  if (tab === 'overview') body = renderPoiOverviewTabHtml(poi);
  else if (tab === 'reviews') body = renderPoiReviewsTabHtml(poi);
  else body = renderPoiPhotosTabHtml(poi);

  const lightbox = poi.lightbox != null ? renderPoiLightboxHtml(poi, photos, name) : '';

  return `
    <section class="poi-sheet${mobile ? ' poi-sheet-mobile' : ''}" id="poi-detail-sheet" aria-label="장소 상세 시트">
      <div class="poi-head">
        <div class="poi-head-main">
          <div class="poi-name">${esc(name)}</div>
          <div class="poi-meta">
            ${typeLabel ? `<span class="pill pill-blue poi-type">${esc(typeLabel)}</span>` : ''}
            ${ratingText ? `<span class="poi-rating">${esc(ratingText)}</span>` : ''}
            ${priceLevelLabel ? `<span class="poi-price-level" title="Google 가격대 등급">${esc(priceLevelLabel)}</span>` : ''}
            ${priceRangeLabel ? `<span class="poi-price-range" title="Google 가격 범위">${esc(priceRangeLabel)}</span>` : ''}
          </div>
          ${addr ? `<div class="poi-addr">📍 ${esc(addr)}</div>` : ''}
        </div>
        <button class="icon-btn poi-close" data-action="poi-close" aria-label="장소 상세 닫기" title="닫기">✕</button>
      </div>
      <div class="poi-actions">
        <button class="btn btn-sm btn-primary" data-action="poi-add">＋ 이 날 일정에 추가</button>
        <a class="btn btn-sm poi-gmaps-link" href="${esc(mapUrl)}" target="_blank" rel="noopener" title="숙소 등 실시간 객실 요금은 Places API가 제공하지 않아요 — Google 지도에서 요금·상세를 확인하세요">Google 지도에서 요금·상세 보기</a>
        <a class="btn btn-sm poi-klook-link" href="${esc(MapApi.klookSearchUrl(name))}" target="_blank" rel="noopener">클룩에서 찾기</a>
      </div>
      <div class="hint poi-price-note">실시간 객실·티켓 요금은 Places API에서 제공하지 않아요 — 요금은 Google 지도에서 확인하세요.</div>
      <div class="poi-tabs" role="tablist">
        ${POI_TABS.map(([k]) => `<button class="sheet-tab${tab === k ? ' is-active' : ''}" role="tab" aria-selected="${tab === k}" data-action="poi-tab" data-tab="${k}">${esc(tabLabel[k])}</button>`).join('')}
      </div>
      <div class="poi-body" role="tabpanel">${body}</div>
      ${lightbox}
    </section>`;
}

/** POI 상세 시트 열기 — 개요(Enterprise) 1회 요청 · 리뷰·사진은 해당 탭을 누를 때만 */
async function openPoiSheet(input = {}) {
  const placeId = String(input.placeId || '').trim();
  if (!placeId) { toast('장소 ID가 없어 상세 정보를 열 수 없어요.', 'warn'); return; }
  const lat = input.lat != null && Number.isFinite(Number(input.lat)) ? Number(input.lat) : null;
  const lng = input.lng != null && Number.isFinite(Number(input.lng)) ? Number(input.lng) : null;
  ui.poi = {
    placeId, lat, lng,
    name: input.name || '',
    rating: input.rating != null ? input.rating : null,
    userRatingCount: input.userRatingCount != null ? input.userRatingCount : null,
    primaryType: input.primaryType || '',
    address: input.address || '',
    googleMapsURI: input.googleMapsURI || '',
    tab: 'overview',
    lightbox: null,
    fromSearch: !!input.fromSearch, // v1.8.0: 드롭다운 검색 결과에서 바로 연 시트 — ✕/칩 해제 시 함께 닫는다
    overview: { loading: true, error: '', data: null },
    reviews: { loading: false, error: '', data: null },
  };
  if (ui.pinMode) ui.pinMode = false;
  if (ui.mapCollapsed) ui.mapCollapsed = false;
  if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
  render();
  await loadPoiOverview(placeId);
}

async function loadPoiOverview(placeId) {
  const id = String(placeId || (ui.poi && ui.poi.placeId) || '').trim();
  if (!id) return;
  if (ui.poi && ui.poi.placeId === id) {
    ui.poi.overview = { loading: !(ui.poi.overview && ui.poi.overview.data), error: '', data: (ui.poi.overview && ui.poi.overview.data) || null };
    render();
  }
  const res = await GMapApi.fetchPlaceOverview(id);
  if (!ui.poi || ui.poi.placeId !== id) return;
  if (!res.ok) {
    ui.poi.overview = { loading: false, error: res.error || '장소 정보를 불러오지 못했어요.', data: null };
  } else {
    const d = res.details || {};
    ui.poi.overview = { loading: false, error: '', data: d, cached: !!res.cached };
    if (ui.poi.lat == null && Number.isFinite(d.lat)) ui.poi.lat = d.lat;
    if (ui.poi.lng == null && Number.isFinite(d.lng)) ui.poi.lng = d.lng;
    if (!ui.poi.name && d.name) ui.poi.name = d.name;
  }
  render();
}

/** 「리뷰」 탭 — 처음 누를 때만 Enterprise+Atmosphere 요청(placeId 별 메모리 캐시 재사용) */
async function loadPoiReviews() {
  const poi = ui.poi;
  if (!poi || !poi.placeId) return;
  if (poi.reviews && poi.reviews.data) return;
  if (poi.reviews && poi.reviews.loading) return;
  const id = poi.placeId;
  ui.poi.reviews = { loading: true, error: '', data: null };
  render();
  const res = await GMapApi.fetchPlaceReviews(id);
  if (!ui.poi || ui.poi.placeId !== id) return;
  if (!res.ok) ui.poi.reviews = { loading: false, error: res.error || '리뷰를 불러오지 못했어요.', data: null };
  else ui.poi.reviews = { loading: false, error: '', data: res.data, cached: !!res.cached };
  render();
}

/** POI 시트 「＋ 이 날 일정에 추가」 — 기존 장소 추가·Undo 1단계 흐름 재사용 */
async function addPoiToDay() {
  const poi = ui.poi;
  if (!poi) return false;
  const d = poiOverviewData(poi);
  const place = {
    name: (d && d.name) || poi.name || '',
    lat: d && Number.isFinite(d.lat) ? d.lat : poi.lat,
    lng: d && Number.isFinite(d.lng) ? d.lng : poi.lng,
    displayName: (d && d.formattedAddress) || poi.address || '',
    primaryType: (d && d.primaryType) || poi.primaryType || '',
    rating: d && d.rating != null ? d.rating : poi.rating,
    userRatingCount: d && d.userRatingCount != null ? d.userRatingCount : poi.userRatingCount,
    googleMapsURI: (d && d.googleMapsURI) || poi.googleMapsURI || '',
    placeId: poi.placeId || (d && d.placeId) || '',
  };
  if (!place.name || place.lat == null || place.lng == null) { toast('장소 이름·좌표가 있어야 일정에 추가할 수 있어요.', 'warn'); return false; }
  const created = await addPlaceToDay(place, d);
  if (!created) return false;
  ui.poi = null; // 시트 닫기 + 미리보기 핀 제거
  // v1.8.0: 검색 결과 선택에서 연 경우 미리보기 핀·검색 선택도 해제 (목록은 focus 하면 다시 보인다)
  if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
  ui.search = { ...ui.search, selectedIndex: null, detail: null };
  return true;
}

function stepPoiLightbox(delta) {
  if (!ui.poi || ui.poi.lightbox == null) return;
  const photos = poiPhotoList(ui.poi);
  if (!photos.length) { ui.poi = { ...ui.poi, lightbox: null }; return; }
  const cur = Math.max(0, Math.min(photos.length - 1, Number(ui.poi.lightbox) || 0));
  const next = ((cur + delta) % photos.length + photos.length) % photos.length;
  ui.poi = { ...ui.poi, lightbox: next };
}

// ---------- 후보·투표 ----------

function renderWishlistView() {
  const members = activeMembers();
  const list = [...store.state.wishlist];
  const parts = [];
  parts.push('<div class="page">');
  parts.push('<h1 class="page-title">후보·투표</h1>');
  parts.push('<div class="page-sub">후보를 모아 두고 사람별 1표씩 투표해요. (후보+사람 조합당 1표 · Phase 1은 이 기기에서만 집계 · Phase 2에서 서버 동기화 예정)</div>');
  parts.push(`
    <div class="panel">
      <div class="panel-title">＋ 후보 추가</div>
      <div class="field-row">
        <div class="field"><label>이름</label><input class="input" id="wish-title" placeholder="예: 우붓 몽키 포레스트" maxlength="80"></div>
        <div class="field"><label>카테고리</label><select class="select" id="wish-cat">${CAT_ORDER.map((c) => `<option value="${c}">${CATS[c].icon} ${CATS[c].label}</option>`).join('')}</select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>위도 (선택)</label><input class="input" id="wish-lat" type="number" step="any" placeholder="-8.5"></div>
        <div class="field"><label>경도 (선택)</label><input class="input" id="wish-lng" type="number" step="any" placeholder="115.2"></div>
      </div>
      <div class="field"><label>메모</label><input class="input" id="wish-memo" placeholder="한 줄 메모 (개인 메모는 내보내기 기본 제외)" maxlength="300"></div>
      <button class="btn btn-primary" data-action="wish-add">후보 추가</button>
    </div>`);

  if (!list.length) {
    parts.push('<div class="panel empty-state">후보가 없습니다. 위에서 후보를 추가해 보세요.</div>');
  }
  if (list.length) {
    const ranked = rankCandidates(list, (id) => store.votesFor(id), members.length, list.length);
    parts.push('<div class="section-label">후보 카드 · 득표순</div>');
    parts.push('<div class="candidate-grid">');
    for (const rc of ranked) {
      const w = list.find((x) => x.id === rc.id);
      if (!w) continue;
      const cat = CATS[w.cat] || CATS.etc;
      const votes = store.votesFor(w.id);
      const pct = members.length ? Math.round((votes.length / members.length) * 100) : 0;
      parts.push(`
      <div class="candidate-card glass-card" data-wish-id="${w.id}">
        <div class="candidate-top">
          <span class="pill" style="background:${cat.color};color:#fff">${cat.icon} ${esc(cat.label)}</span>
          <div class="candidate-title grow">${esc(w.title)}</div>
          <span class="vote-count">${votes.length}/${members.length}표</span>
        </div>
        <div class="vote-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(w.title)} 득표율 ${pct}%"><span style="width:${pct}%"></span></div>
        ${w.memo ? `<div class="hint mt-4">${esc(w.memo)}</div>` : ''}
        ${Number.isFinite(w.lat) && Number.isFinite(w.lng) ? `<div class="hint mt-4">📍 ${w.lat}, ${w.lng}</div>` : '<div class="hint mt-4">📍 좌표 미입력</div>'}
        <div class="vote-row">
          ${members.map((m) => `<button class="vote-chip${votes.includes(m.personId) ? ' is-voted' : ''}" data-action="wish-vote" data-id="${w.id}" data-person="${esc(m.personId)}" title="${esc(m.label)} 투표" aria-pressed="${votes.includes(m.personId)}">${votes.includes(m.personId) ? '✓' : '○'} ${esc(m.label)}</button>`).join('')}
        </div>
        <div class="flex gap-8 mt-8 flex-wrap">
          <button class="btn btn-sm btn-primary" data-action="wish-promote" data-id="${w.id}">＋ 일정에 추가…</button>
          <button class="btn btn-sm btn-danger" data-action="wish-delete" data-id="${w.id}">삭제</button>
        </div>
      </div>`);
    }
    parts.push('</div>');
  }
  parts.push('</div>');
  return parts.join('');
}

// ---------- 체크·배정 ----------

function renderCheckView() {
  const members = activeMembers();
  const groups = Array.from(new Set([...CHECK_GROUPS, ...store.state.checklist.map((c) => c.group || '기타')]));
  const parts = [];
  parts.push('<div class="page">');
  parts.push('<h1 class="page-title">체크·배정</h1>');
  parts.push('<div class="page-sub">체크리스트 · 역할 배정 · 바우처 보관함(기기 로컬 전용)</div>');

  // 체크리스트
  const checkAll = buildChecklistProgress(store.state.checklist);
  parts.push(`<div class="panel"><div class="panel-title">☑ 체크리스트 <span class="pill pill-ok">완료 ${checkAll.done}</span> <span class="pill">남음 ${Math.max(0, checkAll.total - checkAll.done)}</span></div>
    <div class="check-overview"><div class="progress-bar progress-bar-lg" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${checkAll.pct}"><span style="width:${checkAll.pct}%"></span></div><span class="cc-pct">${checkAll.pct}% · ${checkAll.done}/${checkAll.total}</span></div>`);
  let anyCheck = false;
  for (const g of groups) {
    const items = store.state.checklist.filter((c) => (c.group || '기타') === g);
    if (!items.length) continue;
    anyCheck = true;
    const doneCount = items.filter((c) => c.done).length;
    const gpct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
    parts.push(`<div class="group-head"><span class="section-label" style="margin-top:8px">${esc(g)} · ${doneCount}/${items.length}</span><div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${gpct}"><span style="width:${gpct}%"></span></div></div>`);
    for (const c of items) {
      parts.push(`
        <div class="check-item${c.done ? ' is-done' : ''}">
          <input type="checkbox" data-change="check-toggle" data-id="${c.id}" ${c.done ? 'checked' : ''} aria-label="${esc(c.text)}" title="한 번 눌러 완료/해제">
          <span class="check-text">${esc(c.text)}</span>
          <span class="pill ${c.done ? 'pill-ok' : 'pill-muted'} check-meta">${c.done ? `✓ 완료${c.doneBy ? ` · ${esc(store.memberLabel(c.doneBy))}` : ''}` : '남음'}</span>
          <button class="btn btn-sm btn-ghost" data-action="check-delete" data-id="${c.id}" title="삭제">✕</button>
        </div>`);
    }
  }
  if (!anyCheck) parts.push('<div class="empty-state">체크 항목이 없습니다.</div>');
  parts.push(`
    <div class="divider"></div>
    <div class="flex gap-8 flex-wrap">
      <select class="select" id="check-group" style="max-width:150px">${groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
      <input class="input grow" id="check-text" placeholder="새 체크 항목" maxlength="120" data-enter="check-add">
      <button class="btn btn-primary" data-action="check-add">추가</button>
    </div>
    </div>`);

  // 배정
  parts.push('<div class="panel"><div class="panel-title">👥 역할·방 배정</div>');
  if (!store.state.assignments.length) parts.push('<div class="empty-state">배정 메모가 없습니다.</div>');
  for (const a of store.state.assignments) {
    parts.push(`
      <div class="list-row">
        <span class="pill pill-accent">${esc(a.role)}</span>
        <div class="grow"><strong>${esc(store.memberLabel(a.personId))}</strong>${a.detail ? `<div class="hint">${esc(a.detail)}</div>` : ''}</div>
        <button class="btn btn-sm btn-ghost" data-action="assign-delete" data-id="${a.id}" title="삭제">✕</button>
      </div>`);
  }
  parts.push(`
    <div class="divider"></div>
    <div class="field-row-3">
      <input class="input" id="assign-role" placeholder="역할 (예: 총무)" maxlength="30">
      <select class="select" id="assign-person">${members.map((m) => `<option value="${esc(m.personId)}"${m.personId === ui.me ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
      <input class="input" id="assign-detail" placeholder="메모 (선택)" maxlength="80">
    </div>
    <button class="btn btn-primary mt-8" data-action="assign-add">배정 추가</button>
    </div>`);

  // 바우처 보관함
  parts.push('<div class="panel"><div class="panel-title">🎫 바우처·예약번호 보관함 <span class="pill pill-warn">기기 로컬</span></div>');
  parts.push('<div class="notice notice-warn mb-8">예약번호는 이 기기(IndexedDB)에만 저장됩니다. PDF·AI JSON·기본 JSON 내보내기에는 포함되지 않아요. 다른 기기로 옮기려면 예약번호를 따로 옮겨 적어 주세요.</div>');
  if (!store.state.vouchers.length) parts.push('<div class="empty-state">저장된 바우처가 없습니다.</div>');
  for (const v of store.state.vouchers) {
    const shown = ui.revealVouchers ? (v.ref || '(번호 없음)') : (v.ref ? '••••••••' : '(번호 없음)');
    parts.push(`
      <div class="list-row">
        <div class="grow">
          <strong>${esc(v.title)}</strong>${v.date ? ` <span class="pill">${esc(v.date)}</span>` : ''}
          <div class="hint">예약번호/바우처: <span class="mono">${esc(shown)}</span></div>
          ${v.memo ? `<div class="hint">${esc(v.memo)}</div>` : ''}
        </div>
        <button class="btn btn-sm btn-ghost" data-action="voucher-delete" data-id="${v.id}" title="삭제">✕</button>
      </div>`);
  }
  if (store.state.vouchers.some((v) => v.ref)) {
    parts.push(`<button class="btn btn-sm mt-8" data-action="voucher-toggle-reveal">${ui.revealVouchers ? '예약번호 숨기기' : '예약번호 보기'}</button>`);
  }
  parts.push(`
    <div class="divider"></div>
    <div class="field-row">
      <div class="field"><label>바우처 이름</label><input class="input" id="voucher-title" placeholder="예: 블루 라군 스노클링 (예시)" maxlength="80"></div>
      <div class="field"><label>날짜 (선택)</label><input class="input" id="voucher-date" type="date"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>예약번호·바우처 번호</label><input class="input" id="voucher-ref" placeholder="기기 로컬에만 저장" maxlength="120" autocomplete="off"></div>
      <div class="field"><label>메모 (선택)</label><input class="input" id="voucher-memo" maxlength="120"></div>
    </div>
    <button class="btn btn-primary" data-action="voucher-add">바우처 저장</button>
  </div>`);
  parts.push('</div>');
  return parts.join('');
}

// ---------- 가계부 ----------

function renderBudgetView() {
  const trip = store.getTrip();
  const members = activeMembers();
  const rates = trip.currencyRates || [];
  const expenses = [...store.state.expenses].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const settle = computeSettlement(expenses, members);
  const parts = [];
  parts.push('<div class="page">');
  parts.push('<h1 class="page-title">가계부</h1>');
  const rateStatus = summarizeRateStatus(rates, CURRENCIES);
  const ratePillCls = rateStatus.kind === 'auto' ? 'pill-ok' : (rateStatus.kind === 'manual' ? 'pill-muted' : 'pill-warn');
  parts.push(`<div class="page-sub">다중 통화(${CURRENCIES.length}종) · 지출 시점 환율 스냅샷 · 참여자별 분담 · 자동 정산</div>`);

  // v1.9.0: 지출 요약 도넛 + 분류별 막대
  const bsum = buildBudgetSummary(expenses);
  const bCats = bsum.byCategory.filter((c) => c.krw > 0);
  const bCenter = bsum.totalKRW
    ? (bsum.totalKRW >= 100000 ? `${Math.round(bsum.totalKRW / 10000).toLocaleString('ko-KR')}만` : bsum.totalKRW.toLocaleString('ko-KR'))
    : '0';
  parts.push(`<div class="panel budget-overview">
    <div class="panel-title">📊 지출 요약 <span class="pill pill-accent">총 ${esc(bsum.totalKRW.toLocaleString('ko-KR'))}원</span></div>
    <div class="budget-body">
      <div class="budget-donut">${buildDonutSvg(bsum.byCategory, { size: 156, thickness: 20, centerTop: bCenter, centerSub: '지출(원)', ariaLabel: '가계부 분류별 지출 도넛 차트' })}</div>
      <div class="budget-bars">
        ${bCats.length ? bCats.map((c) => `<div class="budget-bar-row"><span class="bb-name">${esc(c.cat)}</span><div class="progress-bar"><span style="width:${c.pct}%;background:${c.color}"></span></div><span class="bb-pct">${c.pct}%</span><strong class="bb-amt">${c.krw.toLocaleString('ko-KR')}원</strong></div>`).join('') : '<div class="hint">아직 지출이 없어요. 지출을 추가하면 분류별 비중이 여기에 표시돼요.</div>'}
      </div>
    </div>
  </div>`);

  // 환율
  const pickedCur = ui.rateCur;
  const pickedRate = store.getRate(pickedCur);
  const pickedVal = pickedRate && Number.isFinite(Number(pickedRate.toKRW)) ? Number(pickedRate.toKRW) : null;
  parts.push(`<div class="panel">
    <div class="panel-title">💱 통화 환율 <span class="pill ${ratePillCls}" data-rate-status="${esc(rateStatus.kind)}">${esc(rateStatus.label)}</span></div>
    <div class="panel-sub">적용 환율은 지출을 저장할 때 함께 스냅샷으로 박힙니다. 나중에 환율을 바꾸거나 「최신 환율 불러오기」로 갱신해도 이미 저장한 지출의 원화 환산은 바뀌지 않아요.</div>
    <div class="rate-picker" aria-label="환율 보기 통화 선택">
      <label class="hint" for="rate-view-cur">환율 보기 통화</label>
      ${renderRateCurrencySelect('rate-view-cur')}
      <span class="rate-picker-val">${pickedVal != null ? `1 ${esc(pickedCur)} = ${esc(String(pickedVal))}원` : '환율 미입력'}</span>
      <input class="input input-sm rate-picker-amt" id="budget-rate-amount" type="number" inputmode="decimal" min="0" step="any" data-rate-amount placeholder="${esc(pickedCur)} 금액" value="${esc(ui.rateAmount || '')}" aria-label="환율 간편 환산 금액">
      <span class="hint rate-calc-result" data-rate-result>${esc(rateConvertText(pickedCur, pickedRate))}</span>
    </div>
    <div class="hint mb-8">고른 통화는 아래 환율표에서 강조되고 「지출 추가」의 통화·적용 환율에도 바로 들어갑니다.</div>
    <div class="flex gap-8 flex-wrap items-center mb-8">
      <button class="btn btn-primary" data-action="rates-fetch" title="무료·키 없는 환율 API(Frankfurter → ExchangeRate-API 보충)에서 최신 환율을 불러옵니다">🌐 최신 환율 불러오기</button>
      <span class="hint">${rateStatus.missingCount ? `미입력 ${rateStatus.missingCount}개 — 불러오기로 채우거나 직접 입력하세요.` : (rateStatus.sampleCount ? `예시값 ${rateStatus.sampleCount}개가 남아 있어요.` : '모두 자동 조회 또는 수동 입력값입니다.')}</span>
    </div>
    <div class="rate-grid">
      ${CURRENCIES.map((cur) => {
    const r = rates.find((x) => x.cur === cur) || { cur, toKRW: cur === 'KRW' ? 1 : '', asOf: '', source: '' };
    const srcLabel = cur === 'KRW' ? RATE_SOURCE_BASE : (r.source || '미입력');
    const srcCls = isSampleRateSource(r.source) ? 'hint rb-src is-sample' : (isAutoRateSource(r.source) ? 'hint rb-src is-auto' : 'hint rb-src');
    return `<div class="rate-box${cur === pickedCur ? ' is-selected' : ''}" data-rate-box="${esc(cur)}">
          <div class="rb-cur">${CURRENCY_SYMBOL[cur] || ''} ${cur}</div>
          <label class="hint">1 ${cur} = ? KRW</label>
          <input class="input input-sm mt-4" type="number" step="any" min="0" data-rate-cur="${cur}" value="${cur === 'KRW' ? 1 : (r.toKRW ?? '')}" ${cur === 'KRW' ? 'readonly' : ''}>
          <label class="hint">기준일</label>
          <input class="input input-sm mt-4" type="date" data-rate-date="${cur}" value="${esc(r.asOf || '')}" ${cur === 'KRW' ? 'readonly' : ''}>
          <div class="${srcCls}">${esc(srcLabel)}</div>
        </div>`;
  }).join('')}
    </div>
    <div class="flex gap-8 mt-8 flex-wrap items-center">
      <button class="btn btn-primary" data-action="save-rates">환율 저장</button>
      <span class="hint">자동 조회가 안 되는 통화는 직접 입력하세요. 환율표 저장은 새 지출부터 적용됩니다.</span>
    </div>
  </div>`);

  // 지출 추가 — v1.9.1: 기본 통화·적용 환율은 환율 보기에서 고른 통화(ui.rateCur)의 환율을 바로 쓴다
  parts.push(`<div class="panel">
    <div class="panel-title">＋ 지출 추가</div>
    <div class="expense-form">
      <div class="field"><label>날짜</label><input class="input" type="date" id="ex-date" value="${esc(trip.startDate || '')}"></div>
      <div class="field"><label>분류</label><select class="select" id="ex-category">${EXPENSE_CATS.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></div>
      <div class="field span-2"><label>항목</label><input class="input" id="ex-title" placeholder="예: 저녁 식사" maxlength="80"></div>
      <div class="field"><label>통화</label><select class="select" id="ex-currency" data-change="ex-currency">${CURRENCIES.map((c) => `<option value="${c}"${c === pickedCur ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>금액</label><input class="input" type="number" id="ex-amount" min="0" step="any" placeholder="0"></div>
      <div class="field"><label>결제한 사람</label><select class="select" id="ex-payer">${members.map((m) => `<option value="${esc(m.personId)}"${m.personId === ui.me ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
      <div class="field"><label>적용 환율 (1 통화 = ? KRW)</label><input class="input" type="number" id="ex-rate" step="any" min="0" value="${esc(pickedVal != null ? String(pickedVal) : '')}"></div>
      <div class="field"><label>환율 기준일</label><input class="input" type="date" id="ex-rate-date" value="${esc((pickedRate && pickedRate.asOf) || trip.startDate || '')}"></div>
      <div class="field"><label>반올림 규칙</label><input class="input" id="ex-rounding" value="${esc(DEFAULT_ROUNDING_RULE)}" readonly></div>
      <div class="field span-2">
        <label>참여자와 분담 가중치 (체크한 사람만 분담 · 기본 1:1:1:1)</label>
        ${members.map((m) => `<div class="split-row"><label class="checkbox-row"><input type="checkbox" class="ex-part" data-person="${esc(m.personId)}" checked> ${esc(m.label)}</label><input class="input input-sm ex-share" data-person="${esc(m.personId)}" type="number" min="0" step="0.5" value="1" aria-label="${esc(m.label)} 분담 가중치"></div>`).join('')}
      </div>
    </div>
    <button class="btn btn-primary mt-8" data-action="expense-add">지출 추가</button>
  </div>`);

  // 지출 목록
  parts.push('<div class="panel"><div class="panel-title">🧾 지출 내역 <span class="pill">총 ' + esc(String(expenses.length)) + '건</span></div>');
  if (!expenses.length) {
    parts.push('<div class="empty-state">아직 지출이 없습니다. 위에서 첫 지출을 추가해 보세요.</div>');
  } else {
    parts.push('<div class="table-wrap"><table class="data"><thead><tr><th>날짜</th><th>항목</th><th>결제</th><th class="num">금액</th><th class="num">환율</th><th class="num">원화</th><th>분담</th><th></th></tr></thead><tbody>');
    for (const e of expenses) {
      const krw = Math.round((Number(e.amount) || 0) * (Number(e.rateToKRW) || 0));
      parts.push(`<tr>
        <td class="nowrap">${esc(e.date || '')}</td>
        <td>${esc(e.title)}<div class="hint">${esc(e.category || '')}</div></td>
        <td class="nowrap">${esc(store.memberLabel(e.payerId))}</td>
        <td class="num">${esc(String(e.amount))} ${esc(e.currency)}</td>
        <td class="num">${esc(String(e.rateToKRW))}<div class="hint">${esc(e.rateAsOf || '')}</div></td>
        <td class="num">${esc(krw.toLocaleString('ko-KR'))}원</td>
        <td>${esc((e.splits || []).map((sp) => `${store.memberLabel(sp.personId)}(${sp.share})`).join(', '))}</td>
        <td><button class="btn btn-sm btn-ghost" data-action="expense-delete" data-id="${e.id}" title="삭제">✕</button></td>
      </tr>`);
    }
    parts.push('</tbody></table></div>');
  }
  parts.push('<div class="flex gap-8 mt-12 flex-wrap"><button class="btn" data-action="csv-export">⬇ CSV 내려받기 (Excel용 UTF-8 BOM)</button></div></div>');

  // 정산
  parts.push(`<div class="panel">
    <div class="panel-title">⚖ 정산 요약 <span class="pill pill-accent">총 ${esc(settle.totalKRW.toLocaleString('ko-KR'))}원</span></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>사람</th><th class="num">결제</th><th class="num">분담</th><th class="num">차액</th></tr></thead><tbody>
      ${settle.rows.map((r) => `<tr><td>${esc(store.memberLabel(r.personId))}</td><td class="num">${esc(r.paidKRW.toLocaleString('ko-KR'))}원</td><td class="num">${esc(r.shareKRW.toLocaleString('ko-KR'))}원</td><td class="num" style="color:${r.netKRW > 0 ? 'var(--ok)' : r.netKRW < 0 ? 'var(--danger)' : 'var(--muted)'}">${r.netKRW > 0 ? '+' : ''}${esc(r.netKRW.toLocaleString('ko-KR'))}원</td></tr>`).join('')}
    </tbody></table></div>
    <div class="section-label">정산 이체 (최소 이체)</div>
    ${settle.transfers.length ? settle.transfers.map((t) => `<div class="settle-person"><span class="pill pill-danger">${esc(store.memberLabel(t.from))}</span> → <span class="pill pill-ok">${esc(store.memberLabel(t.to))}</span> <strong class="grow right">${esc(t.amountKRW.toLocaleString('ko-KR'))}원</strong></div>`).join('') : '<div class="hint">정산할 금액이 없습니다.</div>'}
    <div class="hint mt-8">분담은 참여자 가중치 비율로 나누고 1원 단위 반올림, 반올림 잔액은 결제자 부담입니다. 부분 참여·가구별 정산·선결제/환불/송금 완료는 다음 단계에서 다룹니다.</div>
  </div>`);
  parts.push('</div>');
  return parts.join('');
}

// ---------- 공유·AI ----------

function renderShareView() {
  const trip = store.getTrip();
  const ready = offlineReadiness();
  const hist = store.historyList(40);
  const eo = ui.exportOpts;
  const parts = [];
  parts.push('<div class="page">');
  parts.push('<h1 class="page-title">공유·AI</h1>');
  parts.push('<div class="page-sub">JSON 사본 · AI 패치 diff · PDF/인쇄 · .ics · 오프라인 점검 · 변경 이력</div>');
  parts.push('<div class="notice mb-12">🔒 URL 해시 공유는 사용하지 않습니다(실명·숙소 동선·예약번호·바우처가 주소에 남을 수 있어요). Phase 1 가족 공유는 <strong>민감정보를 뺀 PDF·JSON 내보내기</strong>로만 합니다.</div>');

  // 0) v1.9.0: 화면 테마 (다크 글래스 ↔ 클래식 라이트)
  const glassOn = ui.skin === SKIN_GLASS;
  parts.push(`
    <div class="panel theme-panel" id="theme-settings">
      <div class="panel-title">🎨 화면 테마</div>
      <div class="panel-sub">다크 글래스(기본)와 클래식 라이트(v1.8.1 톤)를 바로 전환합니다. 선택은 이 기기에 저장되고 새로고침해도 유지됩니다. 지도(Google Maps)는 두 테마 모두 클래식 지도 타일/스타일을 그대로 써서 한글 지명·범례가 또렷하게 보입니다.</div>
      <div class="segmented skin-segmented" role="group" aria-label="화면 테마 선택">
        <button class="seg-btn${glassOn ? ' is-active' : ''}" data-action="set-skin" data-skin="glass" aria-pressed="${glassOn}">🌙 다크 글래스</button>
        <button class="seg-btn${!glassOn ? ' is-active' : ''}" data-action="set-skin" data-skin="classic" aria-pressed="${!glassOn}">☀️ 클래식 라이트</button>
      </div>
      <div class="hint mt-8">저장 키: <span class="mono">${esc(THEME_KEY)}</span> = <span class="mono theme-current">${esc(ui.skin)}</span> · 상단바의 테마 버튼으로도 바로 전환할 수 있어요.</div>
    </div>`);

  // 1) JSON 내보내기
  parts.push(`
    <div class="panel">
      <div class="panel-title">📦 JSON 내보내기 (사본·개인 백업)</div>
      <div class="panel-sub">기본값은 민감정보 제외(동행자·AI에게 건네도 안전한 사본)입니다. 개인 백업이면 아래를 켜세요.</div>
      <label class="checkbox-row"><input type="checkbox" data-change="set-export-opt" data-opt="includeMemos" ${eo.includeMemos ? 'checked' : ''}> 개인 메모 포함 (장소 메모·메모 항목·플랜B 메모)</label>
      <label class="checkbox-row"><input type="checkbox" data-change="set-export-opt" data-opt="includeBookingRef" ${eo.includeBookingRef ? 'checked' : ''}> 예약번호·바우처 포함 (민감)</label>
      <label class="checkbox-row"><input type="checkbox" data-change="set-export-opt" data-opt="includePhotos" ${eo.includePhotos ? 'checked' : ''}> 사진 포함 (용량 큼 · 기본은 기기 로컬에만)</label>
      <div class="flex gap-8 mt-8 flex-wrap">
        <button class="btn btn-primary" data-action="json-download">⬇ JSON 다운로드</button>
        <button class="btn" data-action="json-copy">📋 클립보드로 복사</button>
      </div>
      <div class="hint mt-8">${eo.includeBookingRef || eo.includeMemos || eo.includePhotos ? '⚠ 민감정보가 포함됩니다. 받은 파일은 안전한 곳에 보관하고, 동행자에게는 체크를 모두 끈 파일을 주세요.' : '✅ 민감정보 제외 상태 — 예약번호·바우처·개인 메모·사진이 빠집니다.'}${ui.lastBackupAt ? ` · 최근 백업 ${esc(formatDateTimeInTz(ui.lastBackupAt, trip.homeTz))} KST` : ''}</div>
    </div>`);

  // 2) JSON 가져오기
  const ir = ui.importResult;
  let irHtml = '';
  if (ir) {
    const v = ir.v;
    if (!v.ok) {
      irHtml = `<div class="notice notice-danger mt-8"><strong>가져올 수 없어요</strong><br>${v.errors.slice(0, 12).map(esc).join('<br>')}</div>`;
    } else {
      const sm = v.summary;
      const sameTrip = store.findTripById(sm.tripId);
      const sameTripHtml = sameTrip
        ? `<div class="notice notice-warn mt-8">🔁 <strong>같은 tripId</strong>의 여행이 이 기기에 이미 있어요 — 현재 revision <strong>${esc(String(sameTrip.revision ?? 0))}</strong> · 가져올 문서 revision <strong>${esc(String(sm.revision ?? 0))}</strong>.<br>「가져오기」를 누르면 <strong>기존 여행 업데이트</strong> / <strong>새 여행으로 복제(새 tripId 발급)</strong> / 취소 중에 고릅니다.</div>`
        : '';
      irHtml = `<div class="notice ${v.warnings.length ? 'notice-warn' : 'notice-ok'} mt-8">
        <strong>검증 통과 · ${esc(sm.title)}</strong> (${esc(sm.tripId)}) · revision ${esc(String(sm.revision ?? 0))}<br>
        일차 ${sm.days} · 장소 ${sm.stops} · 메모 ${sm.notes} · 채택안 ${sm.adoptedVariants} · 후보 ${sm.wishlist} · 지출 ${sm.expenses} · 사진 ${sm.photos}${sm.missingPhotos ? ` · <strong>누락 첨부 ${sm.missingPhotos}개</strong>` : ''}
        ${v.warnings.length ? `<br>⚠ ${v.warnings.map(esc).join('<br>⚠ ')}` : ''}
      </div>${sameTripHtml}
      <div class="flex gap-8 mt-8 flex-wrap">
        <button class="btn btn-primary" data-action="import-apply">${sameTrip ? '가져오기 — 업데이트/복제 선택' : '현재 데이터를 이 문서로 교체'}</button>
        <button class="btn" data-action="import-clear">미리보기 닫기</button>
      </div>`;
    }
  }
  parts.push(`
    <div class="panel">
      <div class="panel-title">📥 JSON 가져오기 · 복원</div>
      <div class="panel-sub">내보낸 JSON 파일을 불러오면 일차·장소 수와 채택안을 확인한 뒤 교체합니다. 교체 직후에는 ↶ 되돌리기 1단계로 원래대로 돌릴 수 있어요. 사진은 기기 로컬이라 다른 기기 JSON에는 없습니다(누락 첨부로 표시).</div>
      <div class="notice mt-8">🔑 <strong>tripId 규칙</strong>: <code>trp_YYYYMMDD_지역slug</code> (예: <code>trp_20270120_bali</code>). 같은 여행을 다시 보낼 때는 <strong>같은 tripId를 유지하고 revision만 +1</strong> 합니다. 이미 있는 tripId를 가져오면 <strong>기존 여행 업데이트</strong>(revision 비교 표시)와 <strong>새 여행으로 복제</strong>(새 tripId 발급) 중에 고릅니다.</div>
      <div class="field"><label>파일 선택</label><input class="input" type="file" id="import-file" accept=".json,application/json" data-change="import-file"></div>
      <div class="field"><label>또는 JSON 붙여넣기</label><textarea class="textarea code-area" id="import-text" data-bind="importText" placeholder='{"schemaVersion":"trip-planner-v1.1", ...}'>${esc(ui.importText || '')}</textarea></div>
      <button class="btn" data-action="import-validate">검증·미리보기</button>
      ${irHtml}
    </div>`);

  // 3) AI
  const ar = ui.aiResult;
  let arHtml = '';
  if (ar) {
    const sm = ar.summary || { add: [], update: [], delete: [] };
    const listHtml = [];
    for (const a of sm.add) listHtml.push(`<li class="diff-item diff-add"><span class="df-tag">＋ 추가</span>${esc(a.title)} <span class="hint">[${esc(a.store)}] ${esc(a.detail || a.id)}</span></li>`);
    for (const u of sm.update) {
      const ch = u.changes.map((c) => `<span class="df-field">· <strong>${esc(c.field)}</strong>: ${esc(displayVal(c.before))} → ${esc(displayVal(c.after))}</span>`).join('');
      listHtml.push(`<li class="diff-item diff-update"><span class="df-tag">✎ 수정</span>${esc(u.title)} <span class="hint">[${esc(u.store)}]</span>${ch}</li>`);
    }
    for (const d of sm.delete) listHtml.push(`<li class="diff-item diff-delete"><span class="df-tag">－ 삭제</span>${esc(d.title)} <span class="hint">[${esc(d.store)}] ${esc(d.detail || d.id)}</span></li>`);
    arHtml = `${ar.errors.length ? `<div class="notice notice-danger mt-8"><strong>거부됨 — 적용하지 않아요</strong><br>${ar.errors.slice(0, 15).map(esc).join('<br>')}</div>` : ''}
      ${ar.warnings.length ? `<div class="notice notice-warn mt-8">⚠ ${ar.warnings.slice(0, 10).map(esc).join('<br>⚠ ')}</div>` : ''}
      ${listHtml.length ? `<div class="section-label">변경 미리보기 — 추가 ${sm.add.length} · 수정 ${sm.update.length} · 삭제 ${sm.delete.length}</div><ul class="diff-list">${listHtml.join('')}</ul>` : ''}
      ${ar.ok ? `<div class="flex gap-8 mt-8 flex-wrap"><button class="btn btn-primary" data-action="ai-patch-apply">이 변경 적용 (승인)</button><button class="btn" data-action="ai-patch-clear">취소</button></div><div class="hint mt-4">baseRevision ${esc(String(ar.baseRevision))} 일치 확인됨 · 적용 직전에 한 번 더 확인합니다.</div>` : '<div class="hint mt-8">검증을 통과하지 못한 패치는 적용할 수 없습니다.</div>'}`;
  }
  parts.push(`
    <div class="panel">
      <div class="panel-title">🤖 AI JSON (표준 스냅샷 → 패치 diff → 승인)</div>
      <div class="panel-sub">외부 AI를 자동으로 호출하지 않습니다. 스냅샷을 복사해 AI에게 주고, 돌려받은 <strong>패치(patch)</strong>만 붙여넣어 검증·diff 확인 후 승인하세요. 스냅샷에는 예약번호·개인 메모·바우처·경비가 빠집니다.</div>
      <div class="flex gap-8 flex-wrap mb-12">
        <button class="btn" data-action="ai-snapshot-download">⬇ AI용 스냅샷 다운로드</button>
        <button class="btn" data-action="ai-snapshot-copy">📋 스냅샷 복사</button>
      </div>
      <div class="field"><label>AI가 돌려준 패치 JSON 붙여넣기</label><textarea class="textarea code-area" id="ai-patch-text" data-bind="aiText" placeholder='{"schemaVersion":"trip-planner-v1.1","tripId":"...","baseRevision":1,"patch":{"update":{"stops":[{"id":"stop_2_1","set":{"startTime":"09:10"}}]}}}'>${esc(ui.aiText || '')}</textarea></div>
      <button class="btn btn-primary" data-action="ai-patch-validate">검증 · diff 미리보기</button>
      ${arHtml}
      <div class="hint mt-8">거부 규칙: 버전·tripId·baseRevision 불일치 / 없는 id / 잘못된 좌표·시각 / 결제·권한·바우처·회원 변경은 거부하고, 누락 필드는 삭제로 해석하지 않습니다.</div>
    </div>`);

  // 4) 동행자용 단일 HTML · PDF·인쇄 / ICS / CSV
  parts.push(`
    <div class="panel">
      <div class="panel-title">📩 동행자용 단일 HTML · 🖨 일정표 PDF·인쇄 · 캘린더 · 가계부 CSV</div>
      <div class="panel-sub">📩 <strong>동행자용 단일 HTML</strong>은 파일 1개로 <strong>받은 사람 누구나 열람·전달</strong>할 수 있어요 — 비밀번호·앱 설치 없이 브라우저에서 바로 열고, 인터넷 없이도 화면은 열려요(일차별 탭·오프라인 순서도·지도/길찾기 링크 포함, 예약번호·개인 메모·바우처·사진·현지 개인 연락처 제외). 공유 시트를 지원하는 기기(안드로이드 등)는 카톡·문자로 바로 보내고, 미지원 기기는 파일로 저장합니다. PDF·인쇄는 지도 타일 없이도 만들어지며 A/B 대안은 채택안만 출력해요.</div>
      <div class="flex gap-8 flex-wrap">
        <button class="btn btn-primary" data-action="share-html" title="동행자용 단일 HTML 일정표를 공유 시트로 보내거나 파일로 저장">📩 동행자용 단일 HTML 공유/저장</button>
        <button class="btn" data-action="open-print-modal">🖨 일정표 PDF·인쇄 미리보기</button>
        <button class="btn" data-action="ics-export">📅 .ics 내보내기 (채택안만)</button>
        <button class="btn" data-action="csv-export">📊 가계부 CSV</button>
      </div>
    </div>`);

  // 4-1) 지도 엔진 설정 (Google Maps 한국어 전용 · 도메인 제한 기본 키 내장 + 기기별 덮어쓰기)
  const ge = describeMapEngine();
  const hasStoredKey = ge.keySource === 'local';
  parts.push(`
    <div class="panel" id="map-engine-settings">
      <div class="panel-title">🗺 지도 엔진 설정 (Google Maps 한국어 전용)</div>
      <div class="panel-sub">Google Maps 한국어(region=KR) 전용 지도입니다. 도메인 제한(${esc(GOOGLE_MAPS_SITE_RESTRICTION)}) 기본 키가 내장돼 있어 새로고침·다른 기기에서도 바로 연결하고, 기기별 키를 넣으면 이 기기에서만 기본 키를 덮어씁니다. 오프라인이거나 연결에 실패하면 일정·주소·좌표로 그린 오프라인 순서도(SVG)를 보여 주며, 「🔄 Google 지도 다시 연결」로 다시 시도할 수 있어요.</div>
      <div class="map-engine-status">
        <span class="pill ${ge.ready ? 'pill-ok' : ge.loading ? 'pill-blue' : ge.status === 'error' ? 'pill-warn' : 'pill-muted'}">${esc(ge.label)}</span>
        ${ge.loading ? '<span class="pill pill-blue">Google Maps 불러오는 중…</span>' : ''}
        ${ge.status === 'error' ? `<span class="pill pill-warn">${ge.code === 'no-key' ? 'API 키 없음' : '지도 연결 오류 — 오프라인 순서도'}</span>` : ''}
        ${ge.keyMasked ? `<span class="pill">${hasStoredKey ? '이 기기 키' : '내장 기본 키'} ${esc(ge.keyMasked)}</span>` : ''}
      </div>
      ${ge.status === 'error' && ge.error ? `<div class="notice notice-warn mt-8">${esc(ge.error)}</div>` : ''}
      <div class="flex gap-8 flex-wrap mt-8">
        <button class="btn btn-sm" data-action="gmap-reconnect">🔄 Google 지도 다시 연결</button>
      </div>
      <div class="notice mt-8">
        Google Cloud 콘솔에서 발급한 키를 <strong>웹사이트 제한</strong> <span class="mono">${esc(GOOGLE_MAPS_SITE_RESTRICTION)}</span> 으로 묶은 뒤 넣어 주세요.
        기기별 키는 <strong>이 기기의 localStorage에만</strong> 임시 저장되고 코드·내보내기(JSON·PDF)·AI 스냅샷·GitHub에는 들어가지 않아요. 입력칸은 <span class="mono">password</span> 가림 처리라 화면 캡처에도 남지 않고, 저장 뒤에는 끝 4자리만 보입니다.
        사용 설정은 <strong>Maps JavaScript API</strong>·<strong>Places API (New)</strong>만 하고, Google Cloud 에서 할당량·예산 알림을 걸어 두세요.
      </div>
      <div class="field mt-8"><label>Google Maps API 키 (이 기기 임시 저장 · password 가림 · 기본 키 덮어쓰기)</label>
        <div class="flex gap-6">
          <input class="input" id="gmaps-key-input" type="password" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="키를 붙여넣고 저장" aria-label="Google Maps API 키" data-enter="gmaps-key-save">
          <button class="btn btn-sm btn-primary" data-action="gmaps-key-save">저장</button>
          <button class="btn btn-sm" data-action="gmaps-key-clear" ${hasStoredKey ? '' : 'disabled'}>지우기</button>
        </div>
      </div>
      <div class="hint mt-8">우선순위: 이 기기 저장 키(localStorage) → js/maps-config.js 내장 기본 키(도메인 제한). 연결에 실패하거나 오프라인이면 오프라인 순서도로 표시하며, 「🔄 Google 지도 다시 연결」로 다시 시도합니다. 상세 정보(영업시간·전화번호·웹사이트·대표 사진)는 검색 결과의 「상세 보기」를 눌렀을 때만 요청합니다.</div>
    </div>`);

  // 5) 오프라인 준비·복원 점검
  parts.push(`
    <div class="panel">
      <div class="panel-title">📶 오프라인 준비·복원 점검</div>
      <div class="status-grid">
        <div class="status-tile"><div class="st-num">${ready.stats.daysWithData}/${ready.expectedDays}</div><div class="st-lbl">내용 있는 일차 / 여행 일수(저장 ${ready.stats.days}일)</div></div>
        <div class="status-tile"><div class="st-num">${ready.stats.stops}</div><div class="st-lbl">장소 · 메모 ${ready.stats.notes}</div></div>
        <div class="status-tile"><div class="st-num">${ready.stats.photos}</div><div class="st-lbl">기기 로컬 사진</div></div>
        <div class="status-tile"><div class="st-num" style="color:${ready.missingPhotos ? 'var(--warn)' : 'inherit'}">${ready.missingPhotos}</div><div class="st-lbl">누락 첨부 (참조 ${ready.referencedPhotos}개 중)</div></div>
      </div>
      <dl class="kv mt-12">
        <dt>연결 상태</dt><dd>${ready.online ? '● 온라인 — 지도 타일·장소 검색·경로 조회 사용 가능' : '◌ 오프라인 — 지도는 순서도로 대체, 일정·주소·PDF는 그대로 사용'}</dd>
        <dt>서비스 워커</dt><dd>${ready.swSupported ? (ready.swReady ? '앱 셸 캐시됨 (오프라인 열기 가능)' : '등록 대기 중 — HTTPS(localhost 포함)에서 새로고침하면 활성화') : '이 브라우저는 서비스 워커를 지원하지 않습니다'}</dd>
        <dt>마지막 변경</dt><dd>${esc(formatDateTimeInTz(trip.updatedAt, trip.homeTz))} KST · revision ${esc(String(trip.revision || 0))}</dd>
        <dt>최근 백업</dt><dd>${ui.lastBackupAt ? `${esc(formatDateTimeInTz(ui.lastBackupAt, trip.homeTz))} KST` : '없음 — 위 「JSON 다운로드」로 받아 두세요'}</dd>
      </dl>
      <div class="notice notice-warn mt-12">출발 전 점검: ① 최신 일정표 PDF를 별도 파일로 보관 ② JSON 개인 백업 다운로드 ③ 비행기 모드에서 앱을 완전히 닫았다 다시 열어 일정·주소가 보이는지 확인. 브라우저 저장 정리·기기 분실에 대비해 PDF와 JSON 둘 다 남겨 두세요.</div>
      <div class="flex gap-8 flex-wrap mt-8">
        <button class="btn" data-action="open-members">👥 멤버 관리 (추가 · 이름 수정 · 삭제)</button>
      </div>
      <div class="hint mt-8">누락 첨부는 다른 기기에서 내보낸 JSON을 복원했을 때 사진 파일이 기기에 없어서 생깁니다. 해당 장소 사진 탭에서 다시 올려 주세요.</div>
    </div>`);

  // 6) 변경 이력 + Undo
  parts.push(`
    <div class="panel">
      <div class="panel-title">🕘 변경 이력 · 되돌리기</div>
      <div class="flex gap-8 items-center flex-wrap mb-8">
        <button class="btn btn-sm" data-action="undo" ${store.canUndo() ? '' : 'disabled'}>↶ 내 변경 1단계 되돌리기${store.canUndo() ? ` (${esc(store.undoLabel())})` : ''}</button>
        <span class="hint">Undo는 최대 ${UNDO_LIMIT}단계 · 내 변경만 · 다른 사람/이후 revision은 보호</span>
      </div>
      ${hist.length ? hist.map((h) => `<div class="history-item"><span class="hi-time">${esc(formatDateTimeInTz(h.at, trip.homeTz).slice(5))}</span><span class="grow">${esc(h.summary || h.change || '')}</span><span class="muted nowrap">${esc(store.memberLabel(h.by))}</span></div>`).join('') : '<div class="empty-state">이력이 없습니다.</div>'}
    </div>`);

  // 7) Phase 2 안내 + 기본 일정 전환
  const tripSeedVer = trip.seedVersion || '';
  const seedOutdated = tripSeedVer ? tripSeedVer !== SEED_VERSION : trip.tripId === 'trip_bali_draft_001';
  parts.push(`
    <div class="panel">
      <div class="panel-title">🚧 Phase 2 예정 (Supabase 공동 편집) — 지금은 연결 안 됨</div>
      <div class="notice mb-8">이 앱은 Phase 1(단일 기기)입니다. 서버 연결·로그인·실시간 동기화는 없으며 어떤 키도 넣지 않았습니다. Phase 2에서 <strong>Supabase Auth + RLS + 역할(owner/editor/viewer) + 만료·취소 초대</strong>로 가족 공동 편집을 붙일 예정입니다. 검토용 SQL 초안은 <span class="mono">supabase-schema.sql</span>에 있습니다(비활성).</div>
      <div class="hint">Phase 1 현재: 항목별 revision은 기기 안에서만 관리 · 온라인 동기화 없음 · 변경 이력·Undo는 이 기기 기록입니다.</div>
    </div>
    <div class="panel">
      <div class="panel-title">🔄 기본 일정 불러오기 (발리 7일 1/20~26)</div>
      <div class="panel-sub">최신 기본 일정은 발리 7일 일정(2027-01-20 ~ 01-26 · Day 1~7 · 41곳 · 항공 BX569/BX570 · 지도에 항공 점선)입니다. <strong>「새 여행 만들기」는 지금 여행을 그대로 보존</strong>하고 새 여행으로 열어요. 「현재 여행을 교체」는 지금 데이터를 바꾸며, 교체 직후 ↶ 되돌리기 1단계로 되돌릴 수 있어요.</div>
      ${seedOutdated ? `<div class="notice notice-warn mb-8">지금 여행은 이전 기본 일정으로 저장돼 있어요. <strong>🔄 최신 기본 일정(발리 7일 1/20~26)으로 새 여행 만들기</strong>를 누르면 지금 여행(직접 수정한 내용 포함)은 그대로 두고 새 일정을 새 여행으로 열 수 있어요.</div>` : ''}
      <div class="flex gap-8 flex-wrap">
        <button class="btn btn-primary" data-action="new-seed-trip">🔄 최신 기본 일정(발리 7일 1/20~26)으로 새 여행 만들기</button>
        <button class="btn" data-action="load-seed">현재 여행을 발리 일정(1/20~26)으로 교체</button>
        <button class="btn" data-action="load-demo">가상 데모 여행 불러오기 (합성)</button>
        <button class="btn" data-action="open-trips">✈️ 여행 전환·목록</button>
      </div>
      <div class="hint mt-8">지금 여행 시드: ${esc(tripSeedVer || '기록 없음(이전 버전)')} · 최신 시드: ${esc(SEED_VERSION)}</div>
    </div>`);

  // 8) 이 기기 잠그기 (조용한 수동 재잠금)
  parts.push(`
    <div class="panel lock-panel">
      <div class="lock-row">
        <button class="btn btn-sm btn-ghost" data-action="lock-device">🔒 이 기기 잠그기</button>
        <span class="hint">다음에 열 때 비밀번호를 다시 묻습니다. 저장된 일정 데이터는 지워지지 않아요.</span>
      </div>
    </div>`);

  parts.push(`<div class="hint" style="text-align:center;padding:8px 0 20px">대위의 공유 여행 플래너 · v${esc(APP_VERSION)} · schema ${esc(SCHEMA_VERSION)}</div>`);
  parts.push('</div>');
  return parts.join('');
}

function displayVal(v) {
  if (v == null || v === '') return '(없음)';
  if (typeof v === 'object') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

// ---------- 장소 상세 시트 ----------

function renderSheet() {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  if (!ui.sheet) { root.hidden = true; root.innerHTML = ''; return; }
  root.hidden = false;

  // 여행 목록 시트 (다중 여행 전환·새 여행·복제·이름 수정·삭제)
  if (ui.sheet.type === 'trips') { root.innerHTML = renderTripsSheet(); return; }
  // 멤버 관리 시트 (추가·이름 수정·삭제)
  if (ui.sheet.type === 'members') { root.innerHTML = renderMembersSheet(); return; }
  // 시간 전용 미니 시트 (시작·종료·체류 칩·고정·뒤 유동 일정 밀기) — 상세 시트와 분리
  if (ui.sheet.type === 'time') { root.innerHTML = renderTimeSheet(); return; }

  // 새 메모
  if (ui.sheet.isNewNote) {
    root.innerHTML = `
      <div class="sheet" role="dialog" aria-modal="true" aria-label="메모 추가">
        <div class="sheet-head">
          <div class="sheet-title">📝 메모 추가</div>
          <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
        </div>
        <div class="sheet-body">
          <div class="field"><label>메모 내용 (번호·거리 계산에서 제외 · 내보내기 기본 제외)</label>
            <textarea class="textarea" id="note-text" style="min-height:140px" placeholder="예: 여권 사진 휴대폰에 저장해 두기" maxlength="2000"></textarea></div>
        </div>
        <div class="sheet-foot">
          <button class="btn btn-primary" data-action="note-save">메모 저장</button>
          <button class="btn" data-action="sheet-close">취소</button>
        </div>
      </div>`;
    return;
  }

  const stop = store.getStop(ui.sheet.stopId);
  if (!stop) { ui.sheet = null; root.hidden = true; root.innerHTML = ''; return; }

  // 메모 항목 시트
  if (stop.type === 'note') {
    root.innerHTML = `
      <div class="sheet" role="dialog" aria-modal="true" aria-label="메모">
        <div class="sheet-head">
          <div class="sheet-title">📝 메모</div>
          <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
        </div>
        <div class="sheet-body">
          <div class="field"><label>메모 내용 (번호·거리 계산 제외)</label>
            <textarea class="textarea" id="note-text" style="min-height:160px" maxlength="2000">${esc(stop.text || '')}</textarea></div>
        </div>
        <div class="sheet-foot">
          <button class="btn btn-primary" data-action="note-save" data-id="${stop.id}">메모 저장</button>
          ${ui.editMode ? `<button class="btn btn-danger" data-action="delete-stop" data-id="${stop.id}">삭제</button>` : ''}
          <button class="btn" data-action="sheet-close">닫기</button>
        </div>
      </div>`;
    return;
  }

  const tab = ui.sheet.tab || 'info';
  const day = store.getDay(stop.dayId);
  const variant = day ? (day.variants.find((v) => v.id === stop.variantId) || day.variants[0]) : null;
  let number = null;
  if (day && variant) {
    const rows = computeItinerary(store.getVariantStops(day.id, variant.id), store.legLookup());
    const r = rows.find((x) => x.stop.id === stop.id);
    number = r ? r.number : null;
  }
  const cat = CATS[stop.cat] || CATS.etc;
  const photos = (stop.photoIds || []).map((pid) => store.state.photos.find((p) => p.id === pid)).filter(Boolean);
  const edit = ui.editMode;
  const gmapUri = safeHttpUrl(stop.googleMapsURI);

  const tabs = [
    ['info', '정보'], ['memo', '메모'], ['photo', `사진 ${photos.length ? `(${photos.length})` : ''}`], ['planB', '플랜 B'],
  ];

  let body = '';
  if (tab === 'info') {
    body = edit ? renderStopInfoEdit(stop) : renderStopInfoView(stop, day);
  } else if (tab === 'memo') {
    body = `
      <div class="field"><label>개인 메모 (기기 로컬 저장 · 동행자용 PDF·AI JSON 기본 제외)</label>
        <textarea class="textarea" id="sm-memo" style="min-height:150px" maxlength="2000" placeholder="메모를 적어 주세요">${esc(stop.memo || '')}</textarea></div>
      <button class="btn btn-primary" data-action="sheet-save-memo">메모 저장</button>`;
  } else if (tab === 'photo') {
    body = `
      <div class="notice">사진은 <strong>이 기기(IndexedDB)</strong>에만 저장됩니다. 올리면 자동으로 최대 1000px · JPEG 품질 0.72로 줄여서 보관해요. JSON·PDF·AI 내보내기에 기본 포함되지 않습니다.</div>
      <div class="field mt-12"><label>사진 추가</label>
        <input class="input" type="file" id="photo-input" accept="image/*" data-change="photo-upload" ${photoBusy ? 'disabled' : ''}>
        ${photoBusy ? '<div class="hint">사진을 줄여서 저장하는 중…</div>' : ''}
      </div>
      ${photos.length ? `<div class="photo-grid">${photos.map((p) => `
        <div class="photo-item">
          <img src="${p.dataUrl}" alt="${esc(p.caption || '장소 사진')}" loading="lazy">
          <button class="photo-del" data-action="photo-delete" data-id="${p.id}" title="사진 삭제">✕</button>
          <div class="photo-cap">${esc(p.width || '?')}×${esc(p.height || '?')}${p.caption ? ` · ${esc(p.caption)}` : ''}</div>
        </div>`).join('')}</div>` : '<div class="empty-state">아직 사진이 없습니다.</div>'}`;
  } else if (tab === 'planB') {
    const pb = stop.planB || { title: '', lat: null, lng: null, memo: '' };
    body = `
      <div class="notice notice-warn">플랜 B를 저장한 뒤 아래 <strong>🔁 대안으로 변경</strong> 버튼을 누르면 현재 일정과 대안이 서로 바뀌고 앞뒤 이동시간이 다시 계산돼요. (↶ 되돌리기 가능 · 한 번 더 누르면 원래대로)</div>
      <div class="field mt-12"><label>대체 장소 이름</label><input class="input" id="pb-title" value="${esc(pb.title || '')}" maxlength="120"></div>
      <div class="field-row">
        <div class="field"><label>위도</label><input class="input" type="number" step="any" id="pb-lat" value="${pb.lat != null ? esc(String(pb.lat)) : ''}"></div>
        <div class="field"><label>경도</label><input class="input" type="number" step="any" id="pb-lng" value="${pb.lng != null ? esc(String(pb.lng)) : ''}"></div>
      </div>
      <div class="field"><label>플랜 B 메모</label><textarea class="textarea" id="pb-memo" maxlength="1000">${esc(pb.memo || '')}</textarea></div>
      <button class="btn btn-primary" data-action="sheet-save-planb">플랜 B 저장</button>
      <button class="btn" data-action="planb-switch" data-id="${stop.id}">🔁 대안으로 변경</button>`;
  }

  root.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-label="장소 상세">
      <div class="sheet-head">
        <span class="num-badge" style="background:${cat.color}">${number != null ? number : '·'}</span>
        <div class="sheet-title">${esc(stop.title)}</div>
        <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
      </div>
      <div class="sheet-tabs" role="tablist">
        ${tabs.map(([k, label]) => `<button class="sheet-tab${tab === k ? ' is-active' : ''}" role="tab" aria-selected="${tab === k}" data-action="sheet-tab" data-tab="${k}">${esc(label)}</button>`).join('')}
      </div>
      <div class="sheet-body">${body}</div>
      <div class="sheet-foot">
        ${gmapUri
    ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(gmapUri)}">구글 지도에서 보기</a>`
    : (stop.lat != null && stop.lng != null ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(MapApi.googleMapsSearchUrl(stop.lat, stop.lng, stop.title))}">구글 지도</a>` : '')}
        ${stop.lat != null && stop.lng != null ? `<a class="btn btn-sm btn-blue" target="_blank" rel="noopener" href="${esc(MapApi.googleMapsDirectionsUrl({ lat: stop.lat, lng: stop.lng }))}">길찾기</a>` : ''}
        <a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(MapApi.klookSearchUrl(stop.title))}" title="클룩에서 이 장소 검색">🔎 클룩에서 찾기</a>
        <button class="btn btn-sm ${stop.fixed ? 'btn-primary' : ''}" data-action="toggle-fixed" data-id="${stop.id}" title="고정 일정은 순서 이동 시 제자리를 지켜요">${stop.fixed ? '🔒 고정됨' : '🔓 고정'}</button>
        <button class="btn btn-sm" data-action="planb-switch" data-id="${stop.id}" title="현재 일정 ↔ 플랜 B 교체">🔁 대안으로 변경</button>
        ${(stop.address || (stop.lat != null && stop.lng != null)) ? `<button class="btn btn-sm" data-action="copy-address" data-id="${stop.id}">주소 복사</button>` : ''}
        ${!edit ? '<button class="btn btn-sm" data-action="enable-edit-from-sheet">편집 모드로 전환</button>' : `<button class="btn btn-sm btn-danger" data-action="delete-stop" data-id="${stop.id}">삭제</button>`}
      </div>
    </div>`;
}

/** 여행 목록 시트 */
function renderTripsSheet() {
  const list = ui.tripsCache || store.trips || [];
  const activeId = store.getActiveTripId();
  return `
    <div class="sheet sheet-trips" role="dialog" aria-modal="true" aria-label="여행 목록">
      <div class="sheet-head">
        <div class="sheet-title">✈️ 여행 목록</div>
        <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
      </div>
      <div class="sheet-body">
        <div class="notice mb-8">여행을 바꾸면 지금 여행은 이 기기에 자동 저장되고 선택한 여행이 열려요. (이 기기 IndexedDB에만 저장 · 여러 여행 저장 가능)</div>
        <button class="btn btn-primary btn-block" data-action="trip-new-open">＋ 새 여행 만들기</button>
        <div class="trip-list mt-12">
          ${list.map((t) => {
    const isActive = t.id === activeId;
    return `<div class="trip-item${isActive ? ' is-active' : ''}" data-trip-id="${esc(t.id)}">
              <div class="trip-item-main">
                <div class="trip-item-title">${isActive ? '✓ ' : ''}${esc(t.title || '여행')}</div>
                <div class="hint">${esc(t.startDate || '날짜 미정')}${t.endDate ? ` ~ ${esc(t.endDate)}` : ''} · Day ${esc(String(t.dayCount || 0))} · 장소 ${esc(String(t.stopCount || 0))}</div>
              </div>
              <div class="trip-item-actions">
                ${isActive ? '<span class="pill pill-ok">현재</span>' : `<button class="btn btn-sm btn-primary" data-action="trip-switch" data-id="${esc(t.id)}">전환</button>`}
                <button class="btn btn-sm" data-action="trip-rename-open" data-id="${esc(t.id)}">이름 수정</button>
                <button class="btn btn-sm" data-action="trip-duplicate" data-id="${esc(t.id)}">복제</button>
                <button class="btn btn-sm btn-danger" data-action="trip-delete" data-id="${esc(t.id)}" ${list.length <= 1 ? 'disabled' : ''}>삭제</button>
              </div>
            </div>`;
  }).join('')}
        </div>
        <div class="divider"></div>
        <div class="flex gap-8 flex-wrap">
          <button class="btn" data-action="open-trip-edit">⚙ 현재 여행 정보 수정 (제목·날짜)</button>
          <button class="btn" data-action="open-members">👥 멤버 관리</button>
        </div>
      </div>
    </div>`;
}

/** 멤버 관리 시트 */
function renderMembersSheet() {
  const trip = store.getTrip();
  const members = trip?.members || [];
  return `
    <div class="sheet sheet-members" role="dialog" aria-modal="true" aria-label="멤버 관리">
      <div class="sheet-head">
        <div class="sheet-title">👥 멤버 관리</div>
        <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
      </div>
      <div class="sheet-body">
        <div class="notice mb-8">멤버를 추가·이름 수정·삭제하면 상단바 현재 멤버, 후보·투표, 체크·배정, 가계부 결제자·분담·N분의 1 정산에 바로 반영돼요. (이 기기 IndexedDB에만 저장 · 코드에 실명 없음)</div>
        <div class="member-list">
          ${members.map((m) => `
            <div class="member-item" data-member-id="${esc(m.personId)}">
              <input class="input input-sm member-label-input" data-member-input="${esc(m.personId)}" value="${esc(m.label || '')}" maxlength="30" aria-label="멤버 이름">
              ${m.personId === ui.me ? '<span class="pill pill-accent">기록자(나)</span>' : ''}
              <button class="btn btn-sm" data-action="member-rename" data-id="${esc(m.personId)}">이름 저장</button>
              <button class="btn btn-sm btn-danger" data-action="member-delete" data-id="${esc(m.personId)}" ${members.length <= 1 ? 'disabled' : ''}>삭제</button>
            </div>`).join('')}
        </div>
        <div class="divider"></div>
        <div class="flex gap-6">
          <input class="input" id="member-new-label" placeholder="새 멤버 이름 (예: 엄마)" maxlength="30" data-enter="member-add">
          <button class="btn btn-primary" data-action="member-add">＋ 멤버 추가</button>
        </div>
        <div class="hint mt-8">최소 1명 이상의 멤버가 필요해요. 멤버를 삭제하면 그 멤버의 투표·배정은 지워지고, 지출 분담에서는 빠지며, 결제자였던 지출은 첫 번째 멤버로 바뀝니다.</div>
      </div>
    </div>`;
}

/** 시간 전용 미니 시트의 입력값을 ui.sheet.draft 로 옮긴다 (칩·토글·저장 직전에 호출) */
function syncTimeDraft(sh) {
  if (!sh || sh.type !== 'time' || !sh.draft) return;
  const s = document.getElementById('ts-start');
  const e = document.getElementById('ts-end');
  if (s) sh.draft.start = String(s.value || '').trim();
  if (e) sh.draft.end = String(e.value || '').trim();
  const p = document.getElementById('ts-push');
  if (p) sh.draft.push = !!p.checked;
}

/** 시간 전용 미니 팝업 — 시작·종료 시각, 체류 퀵 칩, 🔒 시각 고정, 뒤 유동 일정 자동 밀기 */
function renderTimeSheet() {
  const sh = ui.sheet;
  const stop = store.getStop(sh.stopId);
  if (!stop || stop.type === 'note') { ui.sheet = null; return ''; }
  const d = sh.draft || {};
  const day = store.getDay(stop.dayId);
  const tzAbbr = TZ_ABBR[store.getTrip().localTz] || '';
  const CHIPS = [30, 60, 90, 120, 180];
  const startMin = isValidTime(d.start) ? parseTime(d.start) : null;
  let previewEnd = null;
  if (startMin != null) {
    if (isValidTime(d.end)) {
      previewEnd = parseTime(d.end);
      if (previewEnd < startMin) previewEnd += 1440;
    } else {
      previewEnd = startMin + (Number(d.durationMin) || 0);
    }
  }
  const durText = startMin != null && previewEnd != null ? formatDuration(previewEnd - startMin) : formatDuration(d.durationMin);
  const endText = previewEnd != null ? `${formatTime(previewEnd)}${previewEnd >= 1440 ? ' +1일' : ''}` : '—';
  return `
    <div class="sheet sheet-time" role="dialog" aria-modal="true" aria-label="시간만 수정">
      <div class="sheet-head">
        <div class="sheet-title">⏰ 시간만 수정 <span class="hint">· ${esc(stop.title)}</span></div>
        <button class="icon-btn" data-action="sheet-close">닫기 ✕</button>
      </div>
      <div class="sheet-body">
        <div class="hint mb-8">${day ? `Day ${day.dayNum} · ${esc(formatDateKo(day.date))} · ` : ''}현지 시각(${esc(tzAbbr)}) 기준 · 이 팝업은 시간만 바꾸고, 장소 정보는 카드를 눌러 열어요.</div>
        <div class="field-row">
          <div class="field"><label for="ts-start">시작 시각</label><input class="input" type="time" id="ts-start" value="${esc(d.start || '')}" data-change="time-start"></div>
          <div class="field"><label for="ts-end">종료 시각 <span class="hint">(비우면 체류로 자동)</span></label><input class="input" type="time" id="ts-end" value="${esc(d.end || '')}" data-change="time-end"></div>
        </div>
        <div class="hint mt-4">종료 예정 <strong>${esc(endText)}</strong> · 체류 ${esc(durText)}${isValidTime(d.end) ? ' · 종료 시각 직접 입력됨' : ''}</div>
        <div class="field mt-8"><label>체류 시간 퀵 칩 (누르면 종료 시각 자동 갱신)</label>
          <div class="time-chips">
            ${CHIPS.map((m) => `<button class="time-chip${Number(d.durationMin) === m ? ' is-active' : ''}" data-action="time-chip" data-min="${m}">${m}분</button>`).join('')}
          </div>
        </div>
        <div class="field mt-8"><label>고정</label>
          <button class="chip-toggle${d.fixed ? ' is-on' : ''}" data-action="time-toggle-fixed" aria-pressed="${d.fixed ? 'true' : 'false'}">${d.fixed ? '🔒 시각 고정' : '🔓 시각 고정'}</button>
          <span class="hint">고정하면 이 시각은 뒤 일정 자동 밀기에서도 그대로 유지돼요.</span>
        </div>
        <div class="field mt-8">
          <label class="checkbox-row"><input type="checkbox" id="ts-push" data-change="time-push" ${d.push ? 'checked' : ''}> 뒤의 유동 일정 시간 자동 밀기</label>
          <div class="hint">저장하면 이 장소 종료 + 이동시간 + 여유 기준으로 뒤따르는 유동 일정의 시작 시각만 다시 맞춰요. 🔒 고정 일정은 그대로 두고, 저장 후 ↶ 되돌리기 1단계로 완래되돌릴 수 있어요.</div>
        </div>
      </div>
      <div class="sheet-foot">
        <button class="btn btn-primary" data-action="time-save">저장</button>
        <button class="btn" data-action="sheet-close">취소</button>
      </div>
    </div>`;
}

function renderStopInfoView(stop, day) {
  const pb = stop.planB || {};
  const hasPb = pb.title || pb.memo || pb.lat != null;
  const gmapUri = safeHttpUrl(stop.googleMapsURI);
  const webUri = safeHttpUrl(stop.websiteUri);
  const phoneHref = telHref(stop.phone);
  const explicitEnd = explicitEndMin(stop) != null;
  const startMin = isValidTime(stop.startTime) ? parseTime(stop.startTime) : null;
  const endMin = computeStopEndMin(startMin, stop);
  const endText = endMin != null ? `${formatTime(endMin)}${endMin >= 1440 ? ' +1일' : ''}${explicitEnd ? ' (직접 입력)' : ' (시작 + 체류 자동)'}` : '—';
  const ratingBits = stop.googleRating != null
    ? `★ ${Number(stop.googleRating).toFixed(1)}${stop.googleRatingCount != null ? ` · 리뷰 ${Number(stop.googleRatingCount).toLocaleString('ko-KR')}` : ''}`
    : '';
  return `
    <div class="info-summary">
      <span class="pill" style="background:${(CATS[stop.cat] || CATS.etc).color};color:#fff">${(CATS[stop.cat] || CATS.etc).icon} ${esc((CATS[stop.cat] || CATS.etc).label)}</span>
      ${stop.fixed ? '<span class="pill pill-blue">🔒 고정 예약</span>' : '<span class="pill pill-muted">유동</span>'}
      ${stop.bookingStatus ? `<span class="pill ${bookingPillClass(stop.bookingStatus)}">${esc(stop.bookingStatus)}</span>` : ''}
      ${hasPb ? '<span class="pill pill-accent">🔁 플랜 B 있음</span>' : ''}
    </div>
    <section class="info-card">
      <div class="info-card-title">⏱ 시간 · 일차</div>
      <dl class="kv">
        <dt>카테고리</dt><dd>${(CATS[stop.cat] || CATS.etc).icon} ${esc((CATS[stop.cat] || CATS.etc).label)}</dd>
        <dt>일차</dt><dd>${day ? `Day ${day.dayNum} · ${esc(formatDateKo(day.date))}` : '—'}</dd>
        <dt>시작 시각</dt><dd>${stop.startTime ? `${esc(stop.startTime)} (현지)` : '미정'} · ${stop.fixed ? '🔒 고정 예약' : '유동'}</dd>
        <dt>종료 시각</dt><dd>${esc(endText)}</dd>
        <dt>체류 / 여유</dt><dd>${esc(formatDuration(effectiveDurationMin(stop)))} / ${esc(formatDuration(stop.bufferMin ?? 0))}</dd>
      </dl>
    </section>
    <section class="info-card">
      <div class="info-card-title">📍 위치</div>
      <dl class="kv">
        <dt>주소</dt><dd>${stop.address ? esc(stop.address) : '—'}</dd>
        <dt>좌표</dt><dd>${stop.lat != null && stop.lng != null ? `${esc(String(stop.lat))}, ${esc(String(stop.lng))}` : '— (지도 핀·좌표 직접 입력 가능)'}</dd>
        ${gmapUri ? `<dt>구글 지도</dt><dd><a href="${esc(gmapUri)}" target="_blank" rel="noopener">구글 지도에서 보기</a></dd>` : ''}
      </dl>
    </section>
    <section class="info-card">
      <div class="info-card-title">🎫 예약 · 연락처</div>
      <dl class="kv">
        <dt>예약 상태</dt><dd>${stop.bookingStatus ? `<span class="pill ${bookingPillClass(stop.bookingStatus)}">${esc(stop.bookingStatus)}</span>` : '—'}</dd>
        <dt>예약번호</dt><dd>${stop.bookingRef ? `<span class="mono">${esc(stop.bookingRef)}</span> <span class="hint">(기기 로컬 · 내보내기 기본 제외)</span>` : '—'}</dd>
        <dt>현지 연락처</dt><dd>${stop.vendorContact ? esc(stop.vendorContact) : '—'}</dd>
        <dt>왓츠앱</dt><dd>${stop.whatsappUrl ? (safeHttpUrl(stop.whatsappUrl) ? `<a href="${esc(safeHttpUrl(stop.whatsappUrl))}" target="_blank" rel="noopener">${esc(stop.whatsappUrl)}</a>` : esc(stop.whatsappUrl)) : '—'}</dd>
        <dt>클룩</dt><dd>${stop.klookUrl ? (safeHttpUrl(stop.klookUrl) ? `<a href="${esc(safeHttpUrl(stop.klookUrl))}" target="_blank" rel="noopener">${esc(stop.klookUrl)}</a>` : esc(stop.klookUrl)) : '—'}</dd>
        ${stop.phone ? `<dt>전화번호</dt><dd>${phoneHref ? `<a href="${esc(phoneHref)}">${esc(stop.phone)}</a>` : esc(stop.phone)}</dd>` : ''}
        ${webUri ? `<dt>웹사이트</dt><dd><a href="${esc(webUri)}" target="_blank" rel="noopener">${esc(stop.websiteUri)}</a></dd>` : ''}
        ${stop.openingHours ? `<dt>영업시간 (Google)</dt><dd>${esc(stop.openingHours).replace(/\n/g, '<br>')}<div class="hint">Google Places 정보 — 방문 전 한 번 더 확인하세요</div></dd>` : ''}
        <dt>영업시간 참고</dt><dd>${stop.hoursNote ? esc(stop.hoursNote) : '—'}</dd>
      </dl>
    </section>
    <section class="info-card">
      <div class="info-card-title">✨ 특색 · 플랜 B</div>
      <dl class="kv">
        ${ratingBits ? `<dt>Google 평점</dt><dd>${esc(ratingBits)}</dd>` : ''}
        <dt>특색 (AI 조사)</dt><dd>${stop.aiHighlights ? esc(stop.aiHighlights) : '—'}${stop.aiHighlights ? '<div class="hint">AI 조사 값 — 방문 전 재확인</div>' : ''}</dd>
        <dt>플랜 B</dt><dd>${hasPb ? `<strong>${esc(pb.title || '(이름 없음)')}</strong>${pb.lat != null ? ` · ${pb.lat}, ${pb.lng}` : ''}${pb.memo ? `<div class="hint">${esc(pb.memo)}</div>` : ''}` : '—'}</dd>
      </dl>
    </section>
    ${stop.duplicateFlag ? `<div class="notice notice-warn mt-12">${esc(stop.duplicateFlag)} — 같은 위치(0m) 중복 등록은 자동 삭제하지 않습니다. 재방문이면 유지, 중복이면 삭제를 선택하세요.</div>` : ''}
    ${!ui.editMode ? '<div class="hint mt-12">정보 수정·삭제·날짜 이동·순서 변경은 <strong>편집 모드</strong>에서 할 수 있어요. 🔒 고정과 🔁 대안으로 변경은 아래 버튼으로 바로 누를 수 있어요.</div>' : ''}`;
}

function renderStopInfoEdit(stop) {
  const gmapUri = safeHttpUrl(stop.googleMapsURI);
  const googleBits = [
    stop.googleRating != null ? `Google 평점 ★ ${Number(stop.googleRating).toFixed(1)}${stop.googleRatingCount != null ? ` · 리뷰 ${Number(stop.googleRatingCount).toLocaleString('ko-KR')}` : ''}` : '',
    gmapUri ? `<a href="${esc(gmapUri)}" target="_blank" rel="noopener">구글 지도에서 보기</a>` : '',
  ].filter(Boolean).join(' · ');
  return `
    <div class="field"><label>장소 이름</label><input class="input" id="si-title" value="${esc(stop.title)}" maxlength="120"></div>
    <div class="field-row">
      <div class="field"><label>카테고리</label><select class="select" id="si-cat">${CAT_ORDER.map((c) => `<option value="${c}"${c === stop.cat ? ' selected' : ''}>${CATS[c].icon} ${CATS[c].label}</option>`).join('')}</select></div>
      <div class="field"><label>시작 시각 (현지 ${esc(TZ_ABBR[store.getTrip().localTz] || '')})</label><input class="input" type="time" id="si-start" value="${esc(stop.startTime || '')}"></div>
    </div>
    <div class="field"><label>종료 시각 (비우면 체류로 자동 계산 · 입력하면 체류 = 종료 − 시작)</label><input class="input" type="time" id="si-end" value="${esc(stop.endTime || '')}"></div>
    <div class="field-row-3">
      <div class="field"><label>체류(분)</label><input class="input" type="number" id="si-dur" min="0" max="1440" value="${esc(String(stop.durationMin ?? 30))}"></div>
      <div class="field"><label>여유(분)</label><input class="input" type="number" id="si-buf" min="0" max="1440" value="${esc(String(stop.bufferMin ?? 10))}"></div>
      <div class="field"><label>고정 예약</label><label class="checkbox-row"><input type="checkbox" id="si-fixed" ${stop.fixed ? 'checked' : ''}> 시각 고정</label></div>
    </div>
    <div class="field"><label>주소</label><textarea class="textarea" id="si-address" style="min-height:56px" maxlength="500">${esc(stop.address || '')}</textarea></div>
    <details class="adv-coords"${stop.lat != null && stop.lng != null ? '' : ''}>
      <summary>고급 설정 (좌표 직접 입력)</summary>
      <div class="hint mt-4">${stop.lat != null && stop.lng != null ? `좌표 설정됨 ✓ (${esc(String(stop.lat))}, ${esc(String(stop.lng))})` : '좌표 없음 — 검색·지도 핀·구글 맵스 링크로 자동 입력할 수 있어요'}</div>
      <div class="field-row mt-8">
        <div class="field"><label>위도 (lat)</label><input class="input" type="number" step="any" id="si-lat" value="${stop.lat != null ? esc(String(stop.lat)) : ''}" placeholder="-8.5"></div>
        <div class="field"><label>경도 (lng)</label><input class="input" type="number" step="any" id="si-lng" value="${stop.lng != null ? esc(String(stop.lng)) : ''}" placeholder="115.2"></div>
      </div>
    </details>
    <div class="field-row">
      <div class="field"><label>예약 상태</label><select class="select" id="si-bstatus">
        <option value="">(선택 안 함)</option>
        ${BOOKING_STATUS.map((b) => `<option value="${esc(b)}"${b === stop.bookingStatus ? ' selected' : ''}>${esc(b)}</option>`).join('')}
      </select></div>
      <div class="field"><label>현지 업체 연락처</label><input class="input" id="si-vendor" value="${esc(stop.vendorContact || '')}" maxlength="200" placeholder="전화·이메일·카카오 등"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>왓츠앱 링크</label><input class="input" id="si-wa" value="${esc(stop.whatsappUrl || '')}" placeholder="https://wa.me/..."></div>
      <div class="field"><label>클룩 링크</label><input class="input" id="si-klook" value="${esc(stop.klookUrl || '')}" placeholder="https://www.klook.com/..."></div>
    </div>
    <div class="field"><label>영업시간 참고 (방문 전 재확인)</label><input class="input" id="si-hours" value="${esc(stop.hoursNote || '')}" maxlength="300"></div>
    <div class="field-row">
      <div class="field"><label>전화번호 (Google 상세)</label><input class="input" id="si-phone" value="${esc(stop.phone || '')}" maxlength="60"></div>
      <div class="field"><label>웹사이트</label><input class="input" id="si-website" value="${esc(stop.websiteUri || '')}" placeholder="https://..." maxlength="300"></div>
    </div>
    <div class="field"><label>영업시간 (Google) — 방문 전 재확인</label><textarea class="textarea" id="si-opening" style="min-height:64px" maxlength="800">${esc(stop.openingHours || '')}</textarea></div>
    ${googleBits ? `<div class="notice mt-8">${googleBits}</div>` : ''}
    <div class="field"><label>특색·하이라이트 (AI 조사 필드 — 검색 결과에는 없음 · 방문 전 재확인)</label><textarea class="textarea" id="si-ai" maxlength="1000">${esc(stop.aiHighlights || '')}</textarea></div>
    <div class="field"><label>예약번호 (비공개 · 기기 로컬 · 동행자용 PDF·AI JSON 제외)</label><input class="input" id="si-ref" value="${esc(stop.bookingRef || '')}" maxlength="200" autocomplete="off"></div>
    <button class="btn btn-primary btn-block" data-action="sheet-save-info">정보 저장</button>`;
}

// ---------- 모달 ----------

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  const m = ui.modal;
  if (!m) { root.hidden = true; root.innerHTML = ''; return; }
  root.hidden = false;
  if (m.type === 'confirm') {
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">${esc(m.title || '확인')}</div><button class="icon-btn" data-action="modal-close">✕</button></div>
        <div class="modal-body"><div class="wrap-any">${esc(m.message || '').replace(/\n/g, '<br>')}</div></div>
        <div class="modal-foot">
          <button class="btn" data-action="modal-close">취소</button>
          <button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" data-action="modal-confirm">${esc(m.confirmLabel || '확인')}</button>
        </div>
      </div>`;
    return;
  }
  if (m.type === 'edit-trip') {
    const f = m.form;
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">여행 정보</div><button class="icon-btn" data-action="modal-close">✕</button></div>
        <div class="modal-body">
          <div class="field"><label>여행 제목</label><input class="input" data-form-field="title" value="${esc(f.title || '')}" maxlength="80"></div>
          <div class="field-row">
            <div class="field"><label>시작일</label><input class="input" type="date" data-form-field="startDate" value="${esc(f.startDate || '')}"></div>
            <div class="field"><label>종료일(잠정)</label><input class="input" type="date" data-form-field="endDate" value="${esc(f.endDate || '')}"></div>
          </div>
          <div class="field"><label>귀국일 상태 (확정하지 말고 미확인으로 둘 수 있어요)</label><input class="input" data-form-field="endDateStatus" value="${esc(f.endDateStatus || '')}" maxlength="120"></div>
          <div class="field"><label>귀국일 메모</label><input class="input" data-form-field="returnDateStatus" value="${esc(f.returnDateStatus || '')}" maxlength="160"></div>
          <div class="hint">현지 시간대: ${esc(store.getTrip().localTz)} · 한국 시간대: ${esc(store.getTrip().homeTz)} (고정)</div>
        </div>
        <div class="modal-foot"><button class="btn" data-action="modal-close">취소</button><button class="btn btn-primary" data-action="trip-save">저장</button></div>
      </div>`;
    return;
  }
  if (m.type === 'trip-new') {
    const f = m.form || {};
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">✈️ 새 여행 만들기</div><button class="icon-btn" data-action="modal-close">✕</button></div>
        <div class="modal-body">
          <div class="field"><label>여행 이름 *</label><input class="input" data-form-field="title" value="${esc(f.title || '')}" maxlength="80" placeholder="예: 제주 가족여행"></div>
          <div class="field-row">
            <div class="field"><label>시작일 (선택)</label><input class="input" type="date" data-form-field="startDate" value="${esc(f.startDate || '')}"></div>
            <div class="field"><label>종료일 (선택)</label><input class="input" type="date" data-form-field="endDate" value="${esc(f.endDate || '')}"></div>
          </div>
          <div class="hint">날짜를 넣으면 그 일수만큼 빈 일차(Day)가 만들어집니다. 기본 멤버 4명은 만든 뒤 「👥 멤버 관리」에서 바꿀 수 있어요. 지금 여행은 이 기기에 자동 저장됩니다.</div>
        </div>
        <div class="modal-foot"><button class="btn" data-action="modal-close">취소</button><button class="btn btn-primary" data-action="trip-create">새 여행 만들기</button></div>
      </div>`;
    return;
  }
  if (m.type === 'trip-rename') {
    const f = m.form || {};
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">✏️ 여행 이름 수정</div><button class="icon-btn" data-action="modal-close">✕</button></div>
        <div class="modal-body">
          <div class="field"><label>여행 이름 *</label><input class="input" data-form-field="title" value="${esc(f.title || '')}" maxlength="80"></div>
        </div>
        <div class="modal-foot"><button class="btn" data-action="modal-close">취소</button><button class="btn btn-primary" data-action="trip-rename-save">이름 저장</button></div>
      </div>`;
    return;
  }
  if (m.type === 'add-place') {
    root.innerHTML = renderAddPlaceModal(m);
    return;
  }
  if (m.type === 'transfer') {
    root.innerHTML = renderTransferModal(m);
    return;
  }
  if (m.type === 'print') {
    root.innerHTML = renderPrintModal(m);
    return;
  }
  if (m.type === 'time-plan') {
    root.innerHTML = renderTimePlanModal(m);
    return;
  }
  if (m.type === 'import-conflict') {
    root.innerHTML = renderImportConflictModal(m);
    return;
  }
  if (m.type === 'promote-wish') {
    const days = store.getDays();
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">후보를 일정에 추가</div><button class="icon-btn" data-action="modal-close">✕</button></div>
        <div class="modal-body">
          <div class="field"><label>어느 날짜에 추가할까요?</label>
            <select class="select" id="pw-day" data-form-field="dayId">
              ${days.map((d) => `<option value="${d.id}"${d.id === m.dayId ? ' selected' : ''}>Day ${d.dayNum} · ${esc(formatDateKo(d.date))}${d.label ? ` · ${esc(d.label)}` : ' (미입력)'}</option>`).join('')}
            </select></div>
          <div class="hint">선택한 일차의 <strong>채택안</strong> 끝에 장소로 추가됩니다. 후보는 목록에 그대로 남아요.</div>
        </div>
        <div class="modal-foot"><button class="btn" data-action="modal-close">취소</button><button class="btn btn-primary" data-action="promote-wish-confirm">일차에 추가</button></div>
      </div>`;
    return;
  }
  root.innerHTML = '';
}

function renderPlaceDetailHtml(dt) {
  if (!dt) return '';
  if (dt.loading) return '<div class="place-detail mt-8"><div class="hint">상세 정보를 불러오는 중… (영업시간·전화번호·웹사이트·대표 사진 1장)</div></div>';
  if (dt.error) return `<div class="notice notice-warn mt-8">${esc(dt.error)}</div>`;
  const d = dt.data;
  if (!d) return '';
  const photoUrl = d.photoName ? GMapApi.buildPlacePhotoUrl(d.photoName) : '';
  const hours = (d.weekdayDescriptions && d.weekdayDescriptions.length)
    ? d.weekdayDescriptions.map((x) => esc(x)).join('<br>')
    : (d.openingHoursText ? esc(d.openingHoursText).replace(/\n/g, '<br>') : '');
  const web = safeHttpUrl(d.websiteUri);
  const gmaps = safeHttpUrl(d.googleMapsURI);
  const tel = telHref(d.phone);
  return `<div class="place-detail mt-8">
    <div class="pd-head"><strong>${esc(d.name || '장소 상세')}</strong> <span class="pill pill-blue">Google 상세</span></div>
    ${photoUrl ? `<img class="place-detail-photo" src="${esc(photoUrl)}" alt="대표 사진" loading="lazy">` : ''}
    ${d.formattedAddress ? `<div class="hint mt-4">📍 ${esc(d.formattedAddress)}</div>` : ''}
    ${hours ? `<div class="pd-row"><span class="pd-label">영업시간</span><div>${hours}</div></div>` : ''}
    ${d.phone ? `<div class="pd-row"><span class="pd-label">전화번호</span><div>${tel ? `<a href="${esc(tel)}">${esc(d.phone)}</a>` : esc(d.phone)}</div></div>` : ''}
    ${web ? `<div class="pd-row"><span class="pd-label">웹사이트</span><div><a href="${esc(web)}" target="_blank" rel="noopener">${esc(d.websiteUri)}</a></div></div>` : ''}
    ${gmaps ? `<div class="pd-row"><span class="pd-label">지도</span><div><a href="${esc(gmaps)}" target="_blank" rel="noopener">구글 지도에서 보기</a></div></div>` : ''}
    <div class="hint mt-4">상세 정보는 「상세 보기」를 눌렀을 때만 요청합니다(Places API New 비용 절약). 영업시간은 방문 전 한 번 더 확인하세요.</div>
  </div>`;
}

function renderAddPlaceModal(m) {
  const f = m.form;
  const s = m.search || {};
  const day = store.getDay(m.dayId);
  const results = (s.results || []).map((r, i) => {
    const isGoogle = r.source === 'google';
    const meta = ratingLine(r);
    const busy = m.detail && m.detail.loading && m.detail.index === i;
    return `
    <div class="sr-item" data-action="add-place-pick" data-index="${i}">
      <div class="sr-name">${esc(r.name)}${isGoogle ? ' <span class="pill pill-blue">Google</span>' : ''}</div>
      ${(meta || r.primaryType) ? `<div class="sr-meta">${esc([meta, r.primaryType].filter(Boolean).join(' · '))}</div>` : ''}
      <div class="sr-addr">${esc(r.displayName)} · ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}</div>
      <div class="sr-actions">
        ${isGoogle ? `<button class="btn btn-sm" data-action="add-place-detail" data-index="${i}" ${busy ? 'disabled' : ''}>${busy ? '상세 불러오는 중…' : '상세 보기'}</button>
        <button class="btn btn-sm btn-primary" data-action="add-place-add" data-index="${i}">일정에 추가</button>` : ''}
        <a class="btn btn-sm" href="${esc(MapApi.klookSearchUrl(r.name))}" target="_blank" rel="noopener">🔎 클룩에서 찾기</a>
      </div>
    </div>`;
  }).join('');
  const searchLabel = '장소 검색 — Google 장소 검색 (Places API New · 버튼/Enter로만 · 상세는 클릭 시에만)';
  const searchHint = '버튼/Enter로만 조회해요. 결과 카드는 별점·리뷰 수·주소만 가볍게 받아오고, 영업시간·전화번호·웹사이트·대표 사진은 「상세 보기」를 눌렀을 때만 불러옵니다. 개인 주소·예약정보는 검색어에 넣지 마세요.';
  return `
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div class="modal-title">＋ 장소 추가 · ${day ? `Day ${day.dayNum} ${esc(formatDateKo(day.date))}` : ''}</div>
        <button class="icon-btn" data-action="modal-close">✕</button>
      </div>
      <div class="modal-body">
        <div class="notice mb-8">장소 추가는 편집 모드에서 저장됩니다. <strong>수동 핀·좌표 직접 입력·구글 맵스 링크</strong>가 1급 입력 방법이고, 검색은 버튼/Enter로만 조회해요. 지도·검색이 실패해도 이름과 좌표(또는 빈 좌표)만으로 등록할 수 있습니다.</div>
        <div class="field">
          <label>${esc(searchLabel)}</label>
          <div class="flex gap-6">
            <input class="input" id="ap-search" data-form-field="query" data-enter="add-place-search" value="${esc(f.query || '')}" placeholder="예: Pison Ubud" autocomplete="off" enterkeyhint="search">
            <button class="btn btn-primary" data-action="add-place-search" ${s.loading ? 'disabled' : ''}>${s.loading ? '검색 중…' : '검색'}</button>
          </div>
          <div class="hint mt-4">${esc(searchHint)}</div>
        </div>
        ${s.note ? `<div class="notice notice-warn mb-8">${esc(s.note)}</div>` : ''}
        ${s.error ? `<div class="notice notice-warn mb-8">${esc(s.error)}${s.query ? `<div class="mt-4"><a class="btn btn-sm" href="${esc(MapApi.googleMapsSearchUrl(null, null, s.query))}" target="_blank" rel="noopener">Google 지도에서 직접 검색</a></div>` : ''}</div>` : ''}
        ${results ? `<div class="notice mb-8" style="padding:0"><div class="map-search-results" style="border:0;max-height:260px">${results}</div></div>` : ''}
        ${renderPlaceDetailHtml(m.detail)}
        ${(!s.loading && s.done && !s.error && !(s.results || []).length) ? '<div class="notice notice-warn mb-8">검색 결과가 없어요 — 아래에 이름과 좌표를 직접 입력하거나 구글 맵스 링크를 붙여넣으세요.</div>' : ''}
        <div class="divider"></div>
        <div class="field">
          <label>구글 맵스 링크 또는 좌표 붙여넣기 (임시 핀으로 확인 — 자동 확정 아님)</label>
          <div class="flex gap-6">
            <input class="input" id="ap-gmaps" placeholder="https://www.google.com/maps/...@-8.51,115.26,17z 또는 -8.51, 115.26" autocomplete="off">
            <button class="btn" data-action="add-place-parse">좌표 읽기</button>
          </div>
        </div>
        <div class="field"><label>장소 이름 *</label><input class="input" id="ap-title" data-form-field="title" value="${esc(f.title || '')}" maxlength="120" placeholder="예: 피손 우붓"></div>
        <div class="field-row-3">
          <div class="field"><label>카테고리</label><select class="select" id="ap-cat" data-form-field="cat">${CAT_ORDER.map((c) => `<option value="${c}"${c === f.cat ? ' selected' : ''}>${CATS[c].icon} ${CATS[c].label}</option>`).join('')}</select></div>
          <div class="field"><label>시작 시각 (선택)</label><input class="input" type="time" id="ap-start" data-form-field="startTime" value="${esc(f.startTime || '')}"></div>
          <div class="field"><label>고정 예약</label><label class="checkbox-row"><input type="checkbox" id="ap-fixed" data-form-field="fixed" ${f.fixed ? 'checked' : ''}> 시각 고정</label></div>
        </div>
        <div class="field-row">
          <div class="field"><label>체류(분)</label><input class="input" type="number" id="ap-dur" data-form-field="durationMin" min="0" max="1440" value="${esc(String(f.durationMin ?? 60))}"></div>
          <div class="field"><label>여유(분)</label><input class="input" type="number" id="ap-buf" data-form-field="bufferMin" min="0" max="1440" value="${esc(String(f.bufferMin ?? 10))}"></div>
        </div>
        <details class="adv-coords">
          <summary>고급 설정 (좌표 직접 입력)</summary>
          <div class="hint mt-4" id="ap-coord-status">${f.lat != null && f.lng != null && String(f.lat) !== '' && String(f.lng) !== '' ? `좌표 설정됨 ✓ (${esc(String(f.lat))}, ${esc(String(f.lng))})` : '좌표 없음 — 검색 결과 선택·지도 핀 찍기·링크 붙여넣기로 자동 입력됩니다'}</div>
          <div class="field-row mt-8">
            <div class="field"><label>위도 (lat)</label><input class="input" type="number" step="any" id="ap-lat" data-form-field="lat" value="${f.lat != null ? esc(String(f.lat)) : ''}" placeholder="-8.5"></div>
            <div class="field"><label>경도 (lng)</label><input class="input" type="number" step="any" id="ap-lng" data-form-field="lng" value="${f.lng != null ? esc(String(f.lng)) : ''}" placeholder="115.2"></div>
          </div>
        </details>
        <div class="field"><label>주소 (선택)</label><input class="input" id="ap-address" data-form-field="address" value="${esc(f.address || '')}" maxlength="500"></div>
        <div class="field-row">
          <div class="field"><label>예약 상태</label><select class="select" id="ap-bstatus" data-form-field="bookingStatus"><option value="">(선택 안 함)</option>${BOOKING_STATUS.map((b) => `<option value="${esc(b)}"${b === f.bookingStatus ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
          <div class="field"><label>영업시간 참고 (선택)</label><input class="input" id="ap-hours" data-form-field="hoursNote" value="${esc(f.hoursNote || '')}" maxlength="300"></div>
        </div>
        <div class="field"><label>특색·하이라이트 (AI 조사 필드 — 선택)</label><input class="input" id="ap-ai" data-form-field="aiHighlights" value="${esc(f.aiHighlights || '')}" maxlength="500"></div>
        <div class="field"><label>메모 (개인 · 선택)</label><textarea class="textarea" id="ap-memo" data-form-field="memo" style="min-height:56px" maxlength="1000">${esc(f.memo || '')}</textarea></div>
        <div class="hint">위치를 저장하면 지도에 번호 핀이 생깁니다. 지도에서 직접 핀을 찍으려면 「일정」 화면의 📍 핀 찍기를 쓰세요(임시 핀 확인 후 추가).</div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-action="modal-close">취소</button>
        <button class="btn btn-primary" data-action="add-place-submit">이 위치 추가</button>
      </div>
    </div>`;
}

function renderTransferModal(m) {
  const days = store.getDays().filter((d) => d.id !== ui.dayId);
  const toId = m.toDayId && days.some((d) => d.id === m.toDayId) ? m.toDayId : (days[0]?.id || '');
  const preview = MapApi && toId ? store.previewDayTransfer(m.ttype, ui.dayId, toId) : null;
  const fromDay = store.getDay(ui.dayId);
  return `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">⇄ 날짜 통이동 · 맞바꾸기 (편집 모드 전용)</div><button class="icon-btn" data-action="modal-close">✕</button></div>
      <div class="modal-body">
        <div class="field"><label>방식</label>
          <div class="flex gap-12 flex-wrap">
            <label class="checkbox-row"><input type="radio" name="tt" value="swap" data-change="transfer-type" ${m.ttype === 'swap' ? 'checked' : ''}> 맞바꾸기 (두 날짜 내용을 서로 교환)</label>
            <label class="checkbox-row"><input type="radio" name="tt" value="move" data-change="transfer-type" ${m.ttype === 'move' ? 'checked' : ''}> 통째로 이동 (이 날 내용을 대상 날짜로 옮기고 이 날은 비움)</label>
          </div>
        </div>
        <div class="field-row">
          <div class="field"><label>지금 날짜</label><input class="input" value="Day ${fromDay ? fromDay.dayNum : ''} · ${esc(fromDay ? formatDateKo(fromDay.date) : '')}" readonly></div>
          <div class="field"><label>대상 날짜</label>
            <select class="select" data-change="transfer-target" data-form-field="toDayId">
              ${days.map((d) => `<option value="${d.id}"${d.id === toId ? ' selected' : ''}>Day ${d.dayNum} · ${esc(formatDateKo(d.date))}${d.label ? ` · ${esc(d.label)}` : ''}</option>`).join('')}
            </select></div>
        </div>
        ${preview ? `
          <div class="section-label">영향 미리보기</div>
          <div class="notice notice-warn">
            <strong>${esc(preview.from.date)}</strong> · 대안 ${preview.from.variants}개 · 장소 ${preview.from.stops}곳 → <strong>${esc(preview.to.date)}</strong> 로 ${m.ttype === 'swap' ? '이동(서로 교환)' : '이동(이 날은 비움)'}<br>
            <strong>${esc(preview.to.date)}</strong> · 대안 ${preview.to.variants}개 · 장소 ${preview.to.stops}곳 ${m.ttype === 'swap' ? `→ <strong>${esc(preview.from.date)}</strong> 로 이동` : `→ <span style="color:var(--danger)">덮어쓰기(삭제)</span>`}
          </div>
          <div class="section-label">영향받는 고정 예약·시각 있는 일정 (${preview.moves.length}건)</div>
          ${preview.moves.length ? preview.moves.map((f) => `<div class="list-row"><span class="pill ${f.fixed ? 'pill-blue' : ''}">${f.fixed ? '🔒 고정' : '시각'} ${esc(f.startTime || '미정')}</span><div class="grow"><strong>${esc(f.title)}</strong><div class="hint">${esc(f.variant)}${f.adopted ? ' · 채택' : ' · 미채택'} · ${esc(f.fromDate)} → <strong>${esc(f.newDate)}</strong> 로 날짜만 이동 (시각은 그대로)</div></div></div>`).join('') : '<div class="hint">영향받는 고정 예약이 없습니다.</div>'}
          ${preview.overwritten.length ? `<div class="notice notice-danger mt-8">⚠ 대상 날짜에 있던 시각 일정 ${preview.overwritten.length}건은 덮어써서 사라집니다: ${preview.overwritten.map((f) => esc(f.title)).join(', ')}</div>` : ''}
        ` : '<div class="notice">대상 날짜를 선택하세요.</div>'}
        <div class="hint mt-8">확인을 누르면 한 번에 처리되며 ↶ 되돌리기 1단계로 취소할 수 있어요. (Phase 2에서는 서버 원자적 처리 예정)</div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-action="modal-close">취소</button>
        <button class="btn btn-primary" data-action="transfer-confirm" ${preview ? '' : 'disabled'}>${m.ttype === 'swap' ? '맞바꾸기 실행' : '통이동 실행'}</button>
      </div>
    </div>`;
}

function renderPrintModal(m) {
  const opts = ui.printOpts;
  const days = store.getDays();
  const companion = opts.mode === 'companion';
  return `
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">🖨 일정표 PDF·인쇄 미리보기</div><button class="icon-btn" data-action="modal-close">✕</button></div>
      <div class="modal-body">
        <div class="field-row-3">
          <div class="field"><label>보기</label>
            <select class="select" data-change="print-opt" data-opt="mode">
              <option value="all"${opts.mode === 'all' ? ' selected' : ''}>전체</option>
              <option value="day"${opts.mode === 'day' ? ' selected' : ''}>현재 일차</option>
              <option value="companion"${opts.mode === 'companion' ? ' selected' : ''}>동행자용 (민감정보 제외)</option>
            </select></div>
          <div class="field"><label>일차 (현재 일차 선택 시)</label>
            <select class="select" data-change="print-opt" data-opt="dayId" ${opts.mode === 'day' ? '' : 'disabled'}>
              ${days.map((d) => `<option value="${d.id}"${d.id === (opts.dayId || ui.dayId) ? ' selected' : ''}>Day ${d.dayNum} · ${esc(formatDateKo(d.date))}</option>`).join('')}
            </select></div>
          <div class="field"><label>개인정보</label>
            <label class="checkbox-row"><input type="checkbox" data-change="print-opt" data-opt="includeMemos" ${opts.includeMemos && !companion ? 'checked' : ''} ${companion ? 'disabled' : ''}> 개인 메모 포함</label>
            <label class="checkbox-row"><input type="checkbox" data-change="print-opt" data-opt="includeBookingRef" ${opts.includeBookingRef && !companion ? 'checked' : ''} ${companion ? 'disabled' : ''}> 예약번호 포함</label>
          </div>
        </div>
        <div class="hint mb-8">${companion ? '동행자용은 예약번호·개인 메모·바우처가 항상 제외됩니다.' : '예약번호·개인 메모는 기본 제외입니다(필요할 때만 켜세요). A/B 대안 중 채택안만, 지도 타일 없이 인쇄됩니다.'} 인쇄 창에서 대상을 'PDF로 저장'으로 고르면 PDF 파일이 됩니다.</div>
        <div class="print-preview">${buildPrintHTML(store, opts)}</div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-action="modal-close">닫기</button>
        <button class="btn btn-primary" data-action="print-run">🖨 인쇄 / PDF로 저장</button>
      </div>
    </div>`;
}

// ---------- 동작(액션) ----------

function renderTimePlanModal(m) {
  const p = m.plan || {};
  const changes = p.changes || [];
  const prot = p.protectedItems || [];
  const conflicts = p.conflicts || [];
  const warnings = p.warnings || [];
  return `
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">🕒 시작 시각 일괄 배치 미리보기</div><button class="icon-btn" data-action="modal-close">✕</button></div>
      <div class="modal-body">
        <div class="hint mb-8">Day ${esc(String(m.dayNum ?? ''))} · 기준: <strong>${esc(p.anchor ? p.anchor.title : '')}</strong> 시작 ${esc(p.anchor ? p.anchor.startTime : '')} + 체류·이동·여유. 🔒 고정 항목과 이미 입력한 시각은 덮어쓰지 않고 보호합니다. 적용 후 ↶ 되돌리기 1단계로 취소할 수 있어요.</div>
        ${changes.length ? `<div class="section-label">채울 유동 항목 ${changes.length}곳</div>${changes.map((c) => `<div class="settle-person"><span class="grow">${esc(c.title)}</span><span class="pill pill-muted">미정</span> → <span class="pill pill-ok">${esc(c.to)}${c.dayOffset ? ` (+${c.dayOffset}일)` : ''}</span></div>`).join('')}` : '<div class="notice notice-warn">채울 유동 항목이 없어요.</div>'}
        ${prot.length ? `<div class="section-label">보호된 항목 ${prot.length}곳 — 유지</div>${prot.map((x) => `<div class="history-item"><span class="grow">${esc(x.title)}</span><span class="muted nowrap">${esc(x.reason)} · ${esc(x.startTime || '시각 미정')}</span></div>`).join('')}` : ''}
        ${conflicts.length ? `<div class="notice notice-warn mt-8">${conflicts.map((t) => `⚠ ${esc(t)}`).join('<br>')}</div>` : ''}
        ${warnings.length ? `<div class="notice mt-8">${warnings.map((t) => `• ${esc(t)}`).join('<br>')}</div>` : ''}
      </div>
      <div class="modal-foot">
        <button class="btn" data-action="modal-close">취소</button>
        <button class="btn btn-primary" data-action="time-plan-apply" ${changes.length ? '' : 'disabled'}>${changes.length}곳 시각 적용</button>
      </div>
    </div>`;
}

function renderImportConflictModal(m) {
  const i = m.info || {};
  const sm = m.summary || {};
  const cur = Number(i.currentRevision ?? 0);
  const inc = Number(i.incomingRevision ?? 0);
  const tz = store.getTrip().homeTz || 'Asia/Seoul';
  const curAt = i.currentUpdatedAt ? formatDateTimeInTz(i.currentUpdatedAt, tz) : '';
  const incAt = i.incomingUpdatedAt ? formatDateTimeInTz(i.incomingUpdatedAt, tz) : '';
  let verdict; let verdictCls;
  if (inc > cur) { verdict = `가져올 문서가 더 새로워요 (revision +${inc - cur})`; verdictCls = 'notice-ok'; }
  else if (inc === cur) { verdict = 'revision이 같아요 — 내용이 다르면 업데이트가 덮어씁니다'; verdictCls = 'notice-warn'; }
  else { verdict = `가져올 문서가 더 오래됐어요 (현재 revision이 ${cur - inc} 높음) — 덮어쓰면 최신 내용이 사라질 수 있어요`; verdictCls = 'notice-danger'; }
  const warnHtml = (m.warnings && m.warnings.length) ? `<div class="notice notice-warn mt-8">⚠ ${m.warnings.map(esc).join('<br>⚠ ')}</div>` : '';
  return `
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">
        📥 같은 tripId 감지 — 어떻게 가져올까요?
      </div><button class="icon-btn" data-action="modal-close">✕</button></div>
      <div class="modal-body">
        <div class="hint mb-8">이 기기에 <strong>${esc(i.tripId)}</strong> 여행이 이미 있어요. 가져온 문서 <strong>『${esc(sm.title || i.incomingTitle || '')}』</strong> (일차 ${esc(String(sm.days ?? '—'))} · 장소 ${esc(String(sm.stops ?? '—'))})</div>
        <div class="notice ${verdictCls}">${esc(verdict)}</div>
        <div class="settle-person"><span class="grow"><strong>기존 여행</strong>『${esc(i.currentTitle || '')}』</span><span class="pill pill-muted">revision ${cur}</span>${i.active ? '<span class="pill pill-ok">지금 보고 있는 여행</span>' : ''}</div>
        <div class="hint">${curAt ? `마지막 수정 ${esc(curAt)} (현지/한국 기준 ${esc(tz)})` : '저장된 수정 시각 없음'}</div>
        <div class="settle-person mt-8"><span class="grow"><strong>가져올 문서</strong>『${esc(sm.title || i.incomingTitle || '')}』</span><span class="pill pill-blue">revision ${inc}</span></div>
        <div class="hint">${incAt ? `문서 수정 시각 ${esc(incAt)} (${esc(tz)})` : '문서 수정 시각 없음'}</div>
        ${warnHtml}
        <div class="section-label">두 가지 방법 중 하나를 고르세요</div>
        <div class="history-item"><span class="grow"><strong>① 기존 여행 업데이트</strong> — 같은 tripId의 여행을 이 문서로 덮어씁니다 (revision ${esc(String(inc))}으로). 지금보다 오래된 문서면 최신 내용이 사라질 수 있어요.</span><button class="btn btn-primary btn-sm" data-action="import-do-update">기존 여행 업데이트</button></div>
        <div class="history-item"><span class="grow"><strong>② 새 여행으로 복제</strong> — 새 tripId <code>${esc(i.newTripId || '')}</code>를 발급해 별도의 여행으로 추가합니다. 지금 여행은 그대로 남아요. (복제한 여행은 revision 1부터 시작)</span><button class="btn btn-sm" data-action="import-do-clone">새 여행으로 복제</button></div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-action="modal-close">취소</button>
      </div>
    </div>`;
}

function openStopSheet(stopId, tab = 'info') {
  ui.sheet = { stopId, tab };
  ui.selectedStopId = stopId;
  render();
}

function openConfirm(opts) {
  ui.modal = { type: 'confirm', ...opts };
}

function openAddPlaceModal({ prefill = {}, target = {} } = {}) {
  const day = store.getDay(target.dayId || ui.dayId) || store.getDays()[0];
  if (!day) { toast('일차가 없습니다.', 'warn'); return; }
  const variantId = target.variantId || variantFor(day);
  ui.editMode = true;
  const lat = Number.isFinite(prefill.lat) ? prefill.lat : null;
  const lng = Number.isFinite(prefill.lng) ? prefill.lng : null;
  ui.modal = {
    type: 'add-place',
    dayId: day.id,
    variantId,
    search: { results: [], loading: false, done: false, error: '', query: '', provider: 'google', note: '' },
    detail: null,
    picked: null,
    form: {
      query: '', title: prefill.title || '', cat: 'spot', startTime: '', fixed: false,
      durationMin: 60, bufferMin: 10, lat, lng,
      address: prefill.address || '', bookingStatus: '', hoursNote: '', aiHighlights: '', memo: '',
    },
  };
}

// 장소 검색 공통 — Google Places API (New) 전용. 실패하면 정확한 오류를 돌려주고 app.js 가 「Google 지도에서 직접 검색」 링크를 보여 준다.
async function runPlaceSearch(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return { ok: false, error: '검색어를 2자 이상 입력하세요.', results: [], provider: 'google', note: '' };
  const g = await GMapApi.searchPlacesGoogle(q);
  if (g.ok) return { ok: true, results: g.results || [], cached: !!g.cached, provider: 'google', note: '' };
  return {
    ok: false, results: [], provider: 'google', note: '',
    error: g.error || 'Google 장소 검색에 실패했어요. 잠시 뒤 다시 시도하거나 Google 지도에서 직접 검색해 보세요.',
  };
}

async function submitAddPlace(m, extra = {}) {
  const f = m.form;
  const title = String(extra.title != null ? extra.title : (f.title || '')).trim();
  if (!title) { toast('장소 이름을 입력하세요.', 'warn'); return false; }
  let lat = null;
  let lng = null;
  if (extra.lat != null || extra.lng != null) {
    lat = Number(extra.lat);
    lng = Number(extra.lng);
    if (!isValidLat(lat) || !isValidLng(lng)) { toast('좌표 범위를 확인하세요 (위도 -90~90, 경도 -180~180).', 'warn'); return false; }
  } else {
    const latStr = String(f.lat ?? '').trim();
    const lngStr = String(f.lng ?? '').trim();
    if (latStr !== '' || lngStr !== '') {
      lat = Number(latStr); lng = Number(lngStr);
      if (latStr === '' || lngStr === '' || !isValidLat(lat) || !isValidLng(lng)) { toast('위도·경도를 함께 입력하고 범위를 확인하세요 (위도 -90~90, 경도 -180~180).', 'warn'); return false; }
    }
  }
  const startTime = String(f.startTime || '').trim();
  if (startTime && !isValidTime(startTime)) { toast('시작 시각은 HH:MM 형식이어야 합니다.', 'warn'); return false; }
  const reg = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 30; };
  const address = String(extra.address != null ? extra.address : (f.address || '')).trim();
  await store.createStop({
    dayId: m.dayId, variantId: m.variantId, title, cat: CATS[f.cat] ? f.cat : 'etc',
    fixed: !!f.fixed, startTime, durationMin: reg(f.durationMin), bufferMin: reg(f.bufferMin),
    lat, lng, address, bookingStatus: f.bookingStatus || '미예약',
    hoursNote: String(f.hoursNote || '').trim(), aiHighlights: String(f.aiHighlights || '').trim(), memo: String(f.memo || '').trim(),
    googlePlaceId: String(extra.googlePlaceId || ''), googleMapsURI: String(extra.googleMapsURI || ''),
    phone: String(extra.phone || ''), openingHours: String(extra.openingHours || ''), websiteUri: String(extra.websiteUri || ''),
    googleRating: extra.googleRating != null && Number.isFinite(Number(extra.googleRating)) ? Number(extra.googleRating) : null,
    googleRatingCount: extra.googleRatingCount != null && Number.isFinite(Number(extra.googleRatingCount)) ? Number(extra.googleRatingCount) : null,
    googlePhotoName: String(extra.googlePhotoName || ''),
  });
  ui.modal = null;
  ui.previewPin = null;
  ui.pinMode = false;
  toast(`장소를 추가했어요: ${title}${lat != null ? '' : ' (좌표 없음 — 나중에 입력 가능)'}`, 'ok');
  return true;
}

function openPrintModal() {
  if (!ui.printOpts.dayId) ui.printOpts.dayId = ui.dayId || store.getDays()[0]?.id || null;
  ui.modal = { type: 'print' };
}

const actions = {
  noop: () => {},

  'nav-view': (el) => {
    const v = el.dataset.view;
    if (!VIEWS.some((x) => x.id === v)) return;
    ui.view = v;
    if (v !== 'plan') { ui.editMode = false; ui.pinMode = false; ui.poi = null; ui.search = { ...ui.search, dropdownOpen: false, focused: false }; }
    ui.sheet = null;
    ui.modal = null;
    saveUI();
    const root = document.getElementById('view-root');
    if (root) root.scrollTop = 0;
  },

  undo: async () => {
    const res = await store.undo();
    if (res.ok) toast(`되돌렸어요: ${res.label}${res.skipped.length ? ` (보호된 항목 ${res.skipped.length}건 건너뜀)` : ''}`, 'ok');
    else toast(res.reason || '되돌릴 변경이 없습니다.', 'warn');
  },

  'cycle-theme': () => {
    ui.theme = ui.theme === 'auto' ? 'light' : ui.theme === 'light' ? 'dark' : 'auto';
    applyTheme();
    saveUI();
    toast(`테마: ${ui.theme === 'auto' ? '자동(시스템)' : ui.theme === 'light' ? '라이트' : '다크'}`);
  },

  // v1.9.0: 다크 글래스 ↔ 클래식 라이트 즉시 전환 (localStorage['trip_planner_theme_v1'])
  'toggle-skin': () => {
    setSkin(toggleSkin(ui.skin));
  },
  'set-skin': (el) => {
    const s = el.dataset.skin === SKIN_CLASSIC ? SKIN_CLASSIC : SKIN_GLASS;
    if (s === ui.skin) { applyTheme(); return; }
    setSkin(s);
  },

  'lock-device': () => {
    openConfirm({
      title: '이 기기 잠그기',
      confirmLabel: '잠그기',
      message: '이 기기에서 대위의 공유 여행 플래너를 잠그고 첫 화면(비밀번호)으로 돌아갑니다.\n저장된 일정 데이터는 지워지지 않으며, 비밀번호를 다시 입력하면 그대로 열립니다.',
      onConfirm: () => { lockDevice(); },
    });
  },

  // 지도 엔진 설정 (Google Maps 한국어 · 기기별 임시 키)
  'gmaps-key-save': () => {
    const key = String(val('#gmaps-key-input') || '').trim();
    if (!key) { toast('Google Maps API 키를 입력하세요.', 'warn'); return; }
    if (/\s/.test(key)) { toast('API 키에는 공백이 없어야 해요.', 'warn'); return; }
    if (key.length < 20) { toast('키가 너무 짧아요 — Google Cloud 콘솔에서 발급한 키 전체를 붙여넣어 주세요.', 'warn'); return; }
    setGoogleMapsApiKey(key);
    const input = $('#gmaps-key-input');
    if (input) input.value = ''; // 화면·DOM 에 키를 남기지 않는다 (바로 아래에서 다시 그려 password 칸도 비운다)
    GMapApi.resetGoogleMapsLoader(); // 같은 키로 다시 저장한 경우에도 오류 상태를 지우고 재시도
    if (hasGoogleMapActive()) destroyMapEngines();
    toast('이 기기에만 Google Maps 키를 저장했어요. 연결을 시도합니다…', 'ok');
    refreshMapEngine();
  },
  'gmaps-key-clear': () => {
    clearGoogleMapsApiKey();
    ui.mapEngine = { active: 'google', status: 'idle', error: '', code: '' };
    destroyMapEngines();
    GMapApi.resetGoogleMapsLoader();
    if (getGoogleMapsApiKey()) {
      // 기본 키가 내장돼 있으면 기기 키만 지우고 기본 키로 다시 연결한다
      toast('기기 저장 키를 지웠어요. 기본 Google Maps 키로 표시합니다.', 'ok');
      refreshMapEngine();
    } else {
      ui.mapEngine = { active: 'google', status: 'error', error: MAP_NO_KEY_MESSAGE, code: 'no-key' };
      toast('Google Maps 키를 지웠어요. 오프라인 순서도로 표시합니다.');
      scheduleRender();
    }
  },
  'gmap-reconnect': () => {
    GMapApi.resetGoogleMapsLoader();
    toast('Google 지도에 다시 연결하는 중…');
    refreshMapEngine();
  },
  'gmap-info-detail': (el) => {
    GMapApi.closeGoogleInfoWindow();
    openStopSheet(el.dataset.id, 'info');
  },

  'open-trip-edit': () => {
    const t = store.getTrip();
    ui.modal = { type: 'edit-trip', form: { title: t.title || '', startDate: t.startDate || '', endDate: t.endDate || '', endDateStatus: t.endDateStatus || '', returnDateStatus: t.returnDateStatus || '' } };
  },

  // ---------- 다중 여행 (여행 목록 시트) ----------
  'open-trips': async () => {
    ui.tripsCache = await store.listTrips();
    ui.sheet = { type: 'trips' };
    ui.modal = null;
  },
  'trip-new-open': () => {
    ui.modal = { type: 'trip-new', form: { title: '', startDate: '', endDate: '' } };
  },
  'trip-create': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'trip-new') return;
    const f = m.form || {};
    const title = String(f.title || '').trim();
    if (!title) { toast('여행 이름을 입력하세요.', 'warn'); return; }
    if (f.startDate && f.endDate && f.startDate > f.endDate) { toast('종료일은 시작일보다 빠를 수 없어요.', 'warn'); return; }
    await store.createTrip({ title, startDate: f.startDate || '', endDate: f.endDate || '' });
    ui.modal = null; ui.sheet = null; ui.tripsCache = null;
    ui.dayId = null; ui.variantView = {}; ui.selectedStopId = null; ui.editMode = false; ui.mobileMapOpen = false;
    toast(`새 여행을 만들었어요: ${title}`, 'ok');
  },
  'trip-switch': async (el) => {
    const id = el.dataset.id;
    await store.switchTrip(id);
    ui.sheet = null; ui.tripsCache = null;
    ui.dayId = null; ui.variantView = {}; ui.selectedStopId = null; ui.editMode = false; ui.mobileMapOpen = false; ui.previewPin = null;
    clearSearchSelection();
    toast(`여행을 바꿨어요: ${store.getTrip()?.title || ''}`, 'ok');
  },
  'trip-rename-open': (el) => {
    const id = el.dataset.id;
    const t = (ui.tripsCache || store.trips || []).find((x) => x.id === id) || (id === store.getActiveTripId() ? store.getTrip() : null);
    ui.modal = { type: 'trip-rename', tripId: id, form: { title: t?.title || '' } };
  },
  'trip-rename-save': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'trip-rename') return;
    const title = String(m.form?.title || '').trim();
    if (!title) { toast('여행 이름을 입력하세요.', 'warn'); return; }
    await store.renameTrip(m.tripId, title);
    ui.modal = null;
    ui.tripsCache = await store.listTrips();
    ui.sheet = { type: 'trips' };
    toast('여행 이름을 바꿨어요.', 'ok');
  },
  'trip-duplicate': async (el) => {
    await store.duplicateTrip(el.dataset.id);
    ui.sheet = null; ui.tripsCache = null;
    ui.dayId = null; ui.variantView = {}; ui.selectedStopId = null; ui.editMode = false;
    toast(`복제한 여행을 열었어요: ${store.getTrip()?.title || ''}`, 'ok');
  },
  'trip-delete': (el) => {
    const id = el.dataset.id;
    const t = (ui.tripsCache || store.trips || []).find((x) => x.id === id);
    openConfirm({
      title: '여행 삭제', confirmLabel: '삭제', danger: true,
      message: `'${t?.title || '여행'}'을(를) 삭제할까요?\n이 여행의 일정·가계부·사진 연결이 이 기기에서 지워지며, 되돌릴 수 없어요.`,
      onConfirm: async () => {
        const wasActive = id === store.getActiveTripId();
        await store.deleteTrip(id);
        ui.tripsCache = await store.listTrips();
        if (wasActive) { ui.dayId = null; ui.variantView = {}; ui.selectedStopId = null; ui.editMode = false; ui.mobileMapOpen = false; }
        ui.sheet = { type: 'trips' };
        toast('여행을 삭제했어요.', 'ok');
      },
    });
  },

  // ---------- 멤버 관리 (추가 · 이름 수정 · 삭제) ----------
  'open-members': () => {
    ui.sheet = { type: 'members' };
  },
  'member-add': async () => {
    const label = String(val('#member-new-label') || '').trim();
    if (!label) { toast('새 멤버 이름을 입력하세요.', 'warn'); return; }
    await store.addMember(label);
    ui.sheet = { type: 'members' };
    toast(`${label} 멤버를 추가했어요.`, 'ok');
  },
  'member-rename': async (el) => {
    const pid = el.dataset.id;
    const input = $(`[data-member-input="${pid}"]`);
    const label = String(input ? input.value : '').trim();
    if (!label) { toast('멤버 이름을 입력하세요.', 'warn'); return; }
    await store.renameMember(pid, label);
    ui.sheet = { type: 'members' };
    toast('멤버 이름을 바꿨어요.', 'ok');
  },
  'member-delete': (el) => {
    const pid = el.dataset.id;
    const m = store.getMember(pid);
    openConfirm({
      title: '멤버 삭제', confirmLabel: '삭제', danger: true,
      message: `'${m?.label || '멤버'}'을(를) 삭제할까요?\n이 멤버의 투표·배정은 지워지고, 지출 분담에서는 빠지며, 결제자였던 지출은 첫 번째 멤버로 바뀝니다.`,
      onConfirm: async () => {
        await store.deleteMember(pid);
        if (ui.me === pid) ui.me = (store.getTrip()?.members || [])[0]?.personId || 'm1';
        ui.sheet = { type: 'members' };
        toast('멤버를 삭제했어요. 투표·배정·가계부에 바로 반영됐어요.', 'ok');
      },
    });
  },

  // ---------- 1탭 고정 토글 / 대안(플랜 B) 전환 ----------
  'toggle-fixed': async (el) => {
    const cur = store.getStop(el.dataset.id);
    if (!cur || cur.type === 'note') return;
    const next = !cur.fixed;
    await store.patchStop(cur.id, { fixed: next }, { label: next ? '고정 설정' : '고정 해제', summary: `${next ? '고정' : '고정 해제'}: ${cur.title || ''}` });
    toast(next ? '🔒 고정으로 표시했어요 — 순서 이동 시 제자리를 지켜요.' : '고정을 해제했어요.', 'ok');
  },
  'planb-switch': async (el) => {
    const stop = store.getStop(el.dataset.id);
    if (!stop || stop.type === 'note') return;
    if (store.hasPlanB(stop)) {
      const before = stop.title;
      const saved = await store.swapPlanB(stop.id);
      toast(`대안으로 변경했어요: ${before} → ${saved.title}. 앞뒤 이동시간을 다시 계산할게요. (↶ 되돌리기 가능)`, 'ok', 3600);
      return;
    }
    openConfirm({
      title: '대안(플랜 B) 설정', confirmLabel: '지금 설정하기',
      message: '등록된 대안이 없습니다. 지금 설정할까요?',
      onConfirm: () => {
        ui.sheet = { stopId: stop.id, tab: 'planB' };
        ui.editMode = true;
        toast('대안(플랜 B)을 입력하고 저장한 뒤 「🔁 대안으로 변경」을 누르세요.');
      },
    });
  },

  'trip-save': async () => {
    const f = ui.modal.form;
    if (!f.title || !f.title.trim()) { toast('여행 제목을 입력하세요.', 'warn'); return; }
    await store.updateTrip({ title: f.title.trim(), startDate: f.startDate || '', endDate: f.endDate || '', endDateStatus: f.endDateStatus || '', returnDateStatus: f.returnDateStatus || '' }, { label: '여행 정보 수정' });
    ui.modal = null;
    toast('여행 정보를 저장했어요.', 'ok');
  },

  'day-pill': (el) => {
    ui.dayId = el.dataset.day;
    ui.selectedStopId = null;
    clearSearchSelection();
    ui.previewPin = null;
    ui.poi = null;
    ui.mapVersion += 1;
    saveUI();
  },

  'go-day': (el) => {
    ui.view = 'plan';
    ui.dayId = el.dataset.day;
    ui.selectedStopId = null;
    ui.sheet = null;
    ui.modal = null;
    clearSearchSelection();
    ui.previewPin = null;
    ui.poi = null;
    ui.mapVersion += 1;
    saveUI();
  },

  'toggle-edit': () => {
    ui.editMode = !ui.editMode;
    if (ui.editMode) toast('편집 모드 — 순서(▲▼/드래그)·날짜 이동·삭제·대안·통이동이 가능합니다.');
    else toast('편집 완료 — 실수로 바뀌지 않도록 편집 기능을 잠갔어요.');
  },

  'variant-select': (el) => {
    ui.variantView[ui.dayId] = el.dataset.variant;
    ui.selectedStopId = null;
  },

  'duplicate-variant': async () => {
    const ctx = dayContext(ui.dayId);
    if (!ctx) return;
    const newId = await store.addVariant(ctx.day.id, { fromVariantId: ctx.variant.id });
    ui.variantView[ctx.day.id] = newId;
    toast('대안을 복제했어요. 필요하면 수정한 뒤 "이 대안 채택"을 누르세요.', 'ok');
  },

  'adopt-variant': async (el) => {
    await store.adoptVariant(ui.dayId, el.dataset.variant);
    ui.variantView[ui.dayId] = el.dataset.variant;
    toast('채택안을 변경했어요. PDF·ICS·AI 내보내기에는 채택안만 반영됩니다.', 'ok');
  },

  'delete-variant': (el) => {
    const vid = el.dataset.variant;
    const ctx = dayContext(ui.dayId);
    const v = ctx.day.variants.find((x) => x.id === vid);
    openConfirm({
      title: '대안 삭제', confirmLabel: '삭제', danger: true,
      message: `'${v?.name || '대안'}'과 그 안의 장소를 삭제할까요?\n되돌리기로 복구할 수 있어요.`,
      onConfirm: async () => {
        await store.deleteVariant(ui.dayId, vid);
        delete ui.variantView[ui.dayId];
        toast('대안을 삭제했어요.', 'ok');
      },
    });
  },

  'open-transfer': () => {
    if (!ui.editMode) { toast('날짜 통이동·맞바꾸기는 편집 모드에서만 할 수 있어요.', 'warn'); return; }
    const days = store.getDays();
    if (days.length < 2) { toast('다른 일차가 없습니다.', 'warn'); return; }
    const other = days.find((d) => d.id !== ui.dayId);
    ui.modal = { type: 'transfer', ttype: 'swap', toDayId: other ? other.id : '' };
  },

  'transfer-confirm': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'transfer') return;
    const days = store.getDays().filter((d) => d.id !== ui.dayId);
    const toId = days.some((d) => d.id === m.toDayId) ? m.toDayId : null;
    if (!toId) { toast('대상 날짜를 선택하세요.', 'warn'); return; }
    await store.transferDay(m.ttype, ui.dayId, toId);
    ui.modal = null;
    ui.variantView = {};
    ui.mapVersion += 1;
    toast(m.ttype === 'swap' ? '날짜 내용을 맞바꿨어요.' : '날짜 통이동을 실행했어요.', 'ok');
  },

  'add-memo': () => {
    const ctx = dayContext(ui.dayId);
    if (!ctx) return;
    ui.editMode = true;
    ui.sheet = { isNewNote: true, dayId: ctx.day.id, variantId: ctx.variant.id };
  },

  'note-save': async (el) => {
    const text = val('#note-text');
    if (!text.trim()) { toast('메모 내용을 입력하세요.', 'warn'); return; }
    if (ui.sheet && ui.sheet.isNewNote) {
      await store.createNote(ui.sheet.dayId, ui.sheet.variantId, text);
    } else {
      const id = el.dataset.id || (ui.sheet && ui.sheet.stopId);
      const cur = store.getStop(id);
      if (cur && cur.type === 'note') await store.patchStop(id, { text }, { label: '메모 수정', summary: `메모 수정: ${text.slice(0, 24)}` });
    }
    ui.sheet = null;
    toast('메모를 저장했어요.', 'ok');
  },

  'add-place': () => {
    openAddPlaceModal({ prefill: ui.previewPin ? { lat: ui.previewPin.lat, lng: ui.previewPin.lng, title: String(ui.previewPin.title || '').startsWith('지도에서') ? '' : ui.previewPin.title, address: '' } : {} });
  },

  'add-place-search': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const q = String(m.form.query || '').trim();
    if (q.length < 2) { m.search = { results: [], loading: false, done: false, error: '검색어를 2자 이상 입력하세요.', query: q, provider: 'google', note: '' }; render(); return; }
    m.detail = null;
    m.search = { results: [], loading: true, done: false, error: '', query: q, provider: 'google', note: '' };
    render();
    const res = await runPlaceSearch(q);
    if (!ui.modal || ui.modal !== m) return;
    m.search = {
      results: res.results || [], loading: false, done: true, error: res.ok ? '' : res.error,
      cached: !!res.cached, query: q, provider: res.provider || 'google', note: res.note || '',
    };
  },

  'add-place-pick': (el) => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const r = (m.search.results || [])[Number(el.dataset.index)];
    if (!r) return;
    m.form.title = m.form.title && m.form.title.trim() ? m.form.title : r.name;
    m.form.lat = r.lat;
    m.form.lng = r.lng;
    m.form.address = r.displayName || m.form.address;
    m.picked = r;
    if (r.rating != null) m.form.aiHighlights = m.form.aiHighlights || '';
    m.search = { ...m.search, results: [], loading: false, done: false, error: '', note: '' };
    ui.previewPin = { lat: r.lat, lng: r.lng, title: r.name };
    toast('임시 핀을 지도에 표시했어요. 위치를 확인한 뒤 "이 위치 추가"를 누르세요.');
  },

  // 2단계 상세 — 사용자가 「상세 보기」를 누를 때만 Places API (New) Place Details 를 호출한다
  'add-place-detail': async (el) => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const idx = Number(el.dataset.index);
    const r = (m.search.results || [])[idx];
    if (!r || !r.placeId) { toast('이 결과는 상세 정보를 불러올 수 없어요.', 'warn'); return; }
    m.detail = { placeId: r.placeId, index: idx, loading: true, error: '', data: null };
    render();
    const res = await GMapApi.fetchPlaceDetails(r.placeId);
    if (!ui.modal || ui.modal !== m) return;
    if (!res.ok) {
      m.detail = { placeId: r.placeId, index: idx, loading: false, error: res.error || '상세 정보를 불러오지 못했어요.', data: null };
      return;
    }
    r.details = res.details;
    m.detail = { placeId: r.placeId, index: idx, loading: false, error: '', data: res.details, cached: !!res.cached };
  },

  // 검색 결과 카드의 「일정에 추가」 — 폼에 적은 시각·체류·카테고리와 Google 상세(있으면)를 함께 저장
  'add-place-add': async (el) => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const idx = Number(el.dataset.index);
    const r = (m.search.results || [])[idx];
    if (!r) return;
    const d = (m.detail && m.detail.placeId === r.placeId && m.detail.data) ? m.detail.data : (r.details || null);
    await submitAddPlace(m, {
      title: (m.form.title || '').trim() || r.name,
      lat: r.lat, lng: r.lng,
      address: r.displayName || m.form.address || '',
      googlePlaceId: r.placeId || '',
      googleMapsURI: (d && d.googleMapsURI) || r.googleMapsURI || '',
      phone: d ? (d.phone || '') : '',
      openingHours: d ? (d.openingHoursText || '') : '',
      websiteUri: d ? (d.websiteUri || '') : '',
      googleRating: r.rating != null ? r.rating : null,
      googleRatingCount: r.userRatingCount != null ? r.userRatingCount : null,
      googlePhotoName: d ? (d.photoName || '') : '',
    });
  },

  'add-place-parse': () => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const text = val('#ap-gmaps');
    const parsed = MapApi.parseCoordInput(text);
    if (!parsed) { toast('좌표를 찾지 못했어요. 구글 맵스 링크(@위도,경도 포함) 또는 "위도, 경도" 형식으로 붙여넣어 주세요.', 'warn'); return; }
    m.form.lat = parsed.lat;
    m.form.lng = parsed.lng;
    ui.previewPin = { lat: parsed.lat, lng: parsed.lng, title: '붙여넣은 좌표 임시 핀' };
    toast(`임시 핀: ${parsed.lat}, ${parsed.lng} — 지도에서 위치를 확인한 뒤 추가하세요. (좌표는 자동 확정되지 않습니다)`);
    render();
  },

  'add-place-submit': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'add-place') return;
    const f = m.form;
    const picked = m.picked || null;
    let extra = {};
    if (picked) {
      const fLat = String(f.lat ?? '').trim();
      const fLng = String(f.lng ?? '').trim();
      const coordMatches = (fLat === '' && fLng === '')
        || (Number(fLat) === Number(picked.lat) && Number(fLng) === Number(picked.lng));
      if (coordMatches) {
        const d = picked.details || null;
        extra = {
          googlePlaceId: picked.placeId || '',
          googleMapsURI: (d && d.googleMapsURI) || picked.googleMapsURI || '',
          phone: (d && d.phone) || '',
          openingHours: (d && d.openingHoursText) || '',
          websiteUri: (d && d.websiteUri) || '',
          googleRating: picked.rating != null ? picked.rating : null,
          googleRatingCount: picked.userRatingCount != null ? picked.userRatingCount : null,
          googlePhotoName: (d && d.photoName) || '',
        };
      }
    }
    await submitAddPlace(m, extra);
  },

  'open-stop': (el) => {
    openStopSheet(el.dataset.id, 'info');
  },

  // ---------- v1.4.2: 2줄 시간 기둥 → 시간 전용 미니 시트 ----------
  'open-time-sheet': (el, e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); // 카드 클릭(상세 시트)과 확실히 분리
    const stop = store.getStop(el.dataset.id);
    if (!stop || stop.type === 'note') return;
    ui.sheet = {
      type: 'time',
      stopId: stop.id,
      draft: {
        start: stop.startTime || '',
        end: stop.endTime || '',
        durationMin: Number.isFinite(Number(stop.durationMin)) ? Number(stop.durationMin) : 30,
        fixed: !!stop.fixed,
        push: true,
      },
    };
  },

  'time-chip': (el) => {
    const sh = ui.sheet;
    if (!sh || sh.type !== 'time') return;
    syncTimeDraft(sh);
    const m = Number(el.dataset.min);
    if (!Number.isFinite(m) || m <= 0) return;
    sh.draft.durationMin = m;
    if (isValidTime(sh.draft.start)) {
      sh.draft.end = formatTime(parseTime(sh.draft.start) + m);
      if (isValidTime(sh.draft.end)) toast(`${m}분 — 종료 시각을 ${sh.draft.end}로 맞췄어요.`, 'ok', 1600);
    }
  },

  'time-toggle-fixed': () => {
    const sh = ui.sheet;
    if (!sh || sh.type !== 'time') return;
    syncTimeDraft(sh);
    sh.draft.fixed = !sh.draft.fixed;
  },

  'time-save': async () => {
    const sh = ui.sheet;
    if (!sh || sh.type !== 'time') return;
    syncTimeDraft(sh);
    const cur = store.getStop(sh.stopId);
    if (!cur) return;
    const start = String(sh.draft.start || '').trim();
    const end = String(sh.draft.end || '').trim();
    if (start && !isValidTime(start)) { toast('시작 시각은 HH:MM 형식이어야 해요.', 'warn'); return; }
    if (end && !isValidTime(end)) { toast('종료 시각은 HH:MM 형식이어야 해요.', 'warn'); return; }
    if (end && !start) { toast('종료 시각을 쓰려면 시작 시각도 입력해 주세요.', 'warn'); return; }
    let durationMin = Number.isFinite(Number(sh.draft.durationMin)) ? Math.round(Number(sh.draft.durationMin)) : (Number(cur.durationMin) || 30);
    let endTime = '';
    if (start && end) {
      const sMin = parseTime(start);
      let eMin = parseTime(end);
      if (eMin < sMin) eMin += 1440;
      durationMin = eMin - sMin;
      endTime = end;
    }
    const pushFollowing = !!sh.draft.push && !!start;
    const res = await store.saveStopTime(cur.id, { startTime: start, endTime, durationMin, fixed: !!sh.draft.fixed }, {
      pushFollowing,
      label: pushFollowing ? '시간 수정 · 뒤 일정 밀기' : '시간 수정',
    });
    ui.sheet = null;
    const n = res.pushed.length;
    if (n && res.stoppedAt) toast(`시간을 저장했어요. 뒤 유동 일정 ${n}곳을 밀었고, 이동시간 미확인 구간(${res.stoppedAt}) 앞에서 멈췄어요.`, 'ok', 4200);
    else if (n) toast(`시간을 저장했어요. 뒤 유동 일정 ${n}곳을 자동으로 밀었어요.`, 'ok', 3600);
    else if (pushFollowing && res.stoppedAt) toast('시간을 저장했어요. 바로 뒤 구간의 이동시간이 미확인이라 뒤 일정은 밀지 않았어요.', 'warn', 3800);
    else toast('시간을 저장했어요.', 'ok');
  },

  'sheet-close': () => { ui.sheet = null; },

  'sheet-tab': (el) => {
    if (ui.sheet) ui.sheet.tab = el.dataset.tab;
  },

  'enable-edit-from-sheet': () => {
    ui.editMode = true;
    toast('편집 모드로 전환했어요.');
  },

  'sheet-save-info': async () => {
    if (!ui.sheet) return;
    const id = ui.sheet.stopId;
    const cur = store.getStop(id);
    if (!cur) return;
    const title = val('#si-title').trim();
    if (!title) { toast('장소 이름을 비울 수 없어요.', 'warn'); return; }
    const startTime = val('#si-start').trim();
    if (startTime && !isValidTime(startTime)) { toast('시작 시각 형식이 올바르지 않아요.', 'warn'); return; }
    const endTime = val('#si-end').trim();
    if (endTime && !isValidTime(endTime)) { toast('종료 시각 형식이 올바르지 않아요.', 'warn'); return; }
    if (endTime && !startTime) { toast('종료 시각을 쓰려면 시작 시각도 입력해 주세요.', 'warn'); return; }
    const latStr = val('#si-lat').trim();
    const lngStr = val('#si-lng').trim();
    let lat = null; let lng = null;
    if (latStr !== '' || lngStr !== '') {
      lat = Number(latStr); lng = Number(lngStr);
      if (latStr === '' || lngStr === '' || !isValidLat(lat) || !isValidLng(lng)) { toast('위도·경도는 함께 입력하고 범위를 확인하세요.', 'warn'); return; }
    }
    const wa = val('#si-wa').trim();
    const klook = val('#si-klook').trim();
    const website = val('#si-website').trim();
    const urlOk = (u) => !u || /^https?:\/\/\S+$/i.test(u);
    if (!urlOk(wa) || !urlOk(klook) || !urlOk(website)) { toast('왓츠앱·클룩·웹사이트 링크는 https:// 로 시작해야 해요.', 'warn'); return; }
    const numOr = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1440 ? Math.round(n) : d; };
    let durationMin = numOr(val('#si-dur'), cur.durationMin ?? 30);
    if (startTime && endTime) {
      const sMin = parseTime(startTime);
      let eMin = parseTime(endTime);
      if (eMin < sMin) eMin += 1440;
      durationMin = eMin - sMin;
    }
    await store.patchStop(id, {
      title, cat: val('#si-cat'), startTime, endTime: startTime ? endTime : '', fixed: checked('#si-fixed'),
      durationMin, bufferMin: numOr(val('#si-buf'), cur.bufferMin ?? 10),
      address: val('#si-address').trim(), lat, lng,
      bookingStatus: val('#si-bstatus'), vendorContact: val('#si-vendor').trim(),
      whatsappUrl: wa, klookUrl: klook, hoursNote: val('#si-hours').trim(),
      phone: val('#si-phone').trim(), websiteUri: website, openingHours: val('#si-opening').trim(),
      aiHighlights: val('#si-ai').trim(), bookingRef: val('#si-ref').trim(),
    }, { label: '장소 정보 수정' });
    toast('정보를 저장했어요.', 'ok');
  },

  'sheet-save-memo': async () => {
    if (!ui.sheet) return;
    await store.patchStop(ui.sheet.stopId, { memo: val('#sm-memo') }, { label: '메모 수정' });
    toast('메모를 저장했어요.', 'ok');
  },

  'sheet-save-planb': async () => {
    if (!ui.sheet) return;
    const latStr = val('#pb-lat').trim();
    const lngStr = val('#pb-lng').trim();
    let lat = null; let lng = null;
    if (latStr !== '' || lngStr !== '') {
      lat = Number(latStr); lng = Number(lngStr);
      if (latStr === '' || lngStr === '' || !isValidLat(lat) || !isValidLng(lng)) { toast('플랜 B 위도·경도는 함께 입력하고 범위를 확인하세요.', 'warn'); return; }
    }
    await store.patchStop(ui.sheet.stopId, { planB: { title: val('#pb-title').trim(), lat, lng, memo: val('#pb-memo').trim() } }, { label: '플랜 B 저장' });
    toast('플랜 B를 저장했어요. 「🔁 대안으로 변경」으로 지금 일정과 바꿀 수 있어요.', 'ok');
  },

  'photo-delete': (el) => {
    const pid = el.dataset.id;
    openConfirm({
      title: '사진 삭제', confirmLabel: '삭제', danger: true, message: '이 사진을 기기에서 삭제할까요? 되돌리기 1단계로 복구할 수 있어요.',
      onConfirm: async () => { await store.deletePhoto(pid); toast('사진을 삭제했어요.', 'ok'); },
    });
  },

  'delete-stop': (el) => {
    const id = el.dataset.id;
    const cur = store.getStop(id);
    if (!cur) return;
    openConfirm({
      title: cur.type === 'note' ? '메모 삭제' : '장소 삭제', confirmLabel: '삭제', danger: true,
      message: `'${cur.title || cur.text || ''}'을(를) 삭제할까요?\n연결된 사진·이동 구간도 함께 지워지며, 되돌리기로 복구할 수 있어요.`,
      onConfirm: async () => {
        await store.deleteStop(id);
        if (ui.sheet && ui.sheet.stopId === id) ui.sheet = null;
        if (ui.selectedStopId === id) ui.selectedStopId = null;
        toast('삭제했어요. 필요하면 ↶ 되돌리기로 복구할 수 있어요.', 'ok');
      },
    });
  },

  'move-up': async (el) => {
    const res = await store.reorderStop(el.dataset.id, 'up');
    if (res && res.ok === false && res.reason === 'fixed') toast('고정된 일정은 먼저 고정을 해제하세요.', 'warn');
  },
  'move-down': async (el) => {
    const res = await store.reorderStop(el.dataset.id, 'down');
    if (res && res.ok === false && res.reason === 'fixed') toast('고정된 일정은 먼저 고정을 해제하세요.', 'warn');
  },

  // ---------- 모바일 전체 화면 지도 ----------
  'mobile-map-open': () => {
    ui.mobileMapOpen = true;
    ui.mobileMapStopId = null;
    ui.mmDetail = null;
    ui.poi = null;
    ui.selectedStopId = null;
    ui.search = { ...ui.search, dropdownOpen: false, focused: false };
  },
  'mobile-map-close': () => {
    ui.mobileMapOpen = false;
    ui.mmDetail = null;
    ui.poi = null;
    ui.search = { ...ui.search, dropdownOpen: false, focused: false };
  },
  'mm-focus': (el) => {
    const id = el.dataset.id;
    focusMapToStop(id);
    const car = document.getElementById('mm-carousel');
    if (car) car.querySelectorAll('.mm-card').forEach((c) => c.classList.toggle('is-active', c.dataset.id === id));
  },

  // 지도
  'toggle-map': () => { ui.mapCollapsed = !ui.mapCollapsed; saveUI(); },
  'map-scope': (el) => { ui.mapScope = el.dataset.scope; ui.mapVersion += 1; saveUI(); },
  'toggle-diagram': () => {
    if (!hasGoogleMapActive()) {
      toast('Google 지도를 연결하지 못해 오프라인 순서도로 표시 중이에요. 「🔄 Google 지도 다시 연결」을 눌러 다시 시도하세요.', 'warn');
      return;
    }
    ui.mapMode = isDiagramOn() ? 'map' : 'diagram';
    saveUI();
  },
  'toggle-pin-mode': () => {
    if (!hasGoogleMapActive()) { toast('핀 찍기는 Google 지도가 연결됐을 때만 됩니다. 「🔄 Google 지도 다시 연결」을 눌러 다시 시도하세요.', 'warn'); return; }
    if (isDiagramOn()) { toast('핀 찍기는 Google 지도 모드에서만 됩니다. 순서도를 끄고 지도로 전환하세요.', 'warn'); return; }
    ui.pinMode = !ui.pinMode;
    if (ui.pinMode) {
      ui.poi = null;
      // v1.8.0: 핀 찍기 모드에서는 검색 드롭다운을 자동으로 접어 지도 클릭을 방해하지 않게 한다
      ui.search = { ...ui.search, dropdownOpen: false, focused: false };
      toast('지도를 눌러 임시 핀을 찍으세요. (확인 후 "이 위치 추가")');
    }
  },
  'map-search': async () => {
    await runMapSearch(currentSearchQueryValue());
  },
  'map-search-recent': async (el) => {
    await runMapSearch(el.dataset.query || '');
  },
  'map-chip': async (el) => {
    await toggleCategoryChip(el.dataset.chip || '');
  },
  'pick-search-result': async (el) => {
    await openSearchResult(Number(el.dataset.index));
  },
  'search-add-result': async (el) => { await addSearchResultToDay(Number(el.dataset.index)); },
  'search-detail-result': async (el) => { await toggleSearchDetail(Number(el.dataset.index)); },
  'search-iw-add': async (el) => {
    const i = (el.dataset.index != null && el.dataset.index !== '') ? Number(el.dataset.index) : ui.search.selectedIndex;
    await addSearchResultToDay(i);
  },
  'search-iw-detail': async (el) => {
    const i = (el.dataset.index != null && el.dataset.index !== '') ? Number(el.dataset.index) : ui.search.selectedIndex;
    await toggleSearchDetail(i);
  },
  // ---------- v1.7.0: 지도 POI 상세 시트 (개요 / 리뷰 / 사진 지연 로딩 + 라이트박스) ----------
  'search-iw-poi': async (el) => {
    const i = (el.dataset.index != null && el.dataset.index !== '') ? Number(el.dataset.index) : ui.search.selectedIndex;
    const r = (ui.search.results || [])[i];
    if (!r || !r.placeId) { toast('이 결과는 상세 시트를 열 수 없어요.', 'warn'); return; }
    // 검색 미리보기 핀은 치우고 POI 상세 시트의 장미색 핀만 남긴다 (검색 목록은 닫아도 그대로 돌아옴)
    clearSearchSelection();
    if (ui.previewPin && ui.previewPin.kind === 'search') ui.previewPin = null;
    ui.mmDetail = null;
    await openPoiSheet({
      placeId: r.placeId, lat: r.lat, lng: r.lng, name: r.name, rating: r.rating, userRatingCount: r.userRatingCount,
      primaryType: r.primaryType, address: r.displayName, googleMapsURI: r.googleMapsURI,
    });
  },
  'poi-close': () => { ui.poi = null; },
  'poi-tab': async (el) => {
    if (!ui.poi) return;
    const tab = ['overview', 'reviews', 'photos'].includes(el.dataset.tab) ? el.dataset.tab : 'overview';
    ui.poi = { ...ui.poi, tab, lightbox: null };
    if (tab === 'reviews') await loadPoiReviews();
  },
  'poi-add': async () => { await addPoiToDay(); },
  'poi-copy-address': async (el) => {
    const text = String(el.dataset.text || '').trim();
    if (!text) { toast('복사할 주소가 없어요.', 'warn'); return; }
    const ok = await copyText(text);
    toast(ok ? '주소를 복사했어요.' : '복사에 실패했어요 — 길게 눌러 직접 복사해 주세요.', ok ? 'ok' : 'warn');
  },
  'poi-retry': async () => { if (ui.poi) await loadPoiOverview(ui.poi.placeId); },
  'poi-reviews-retry': async () => {
    if (!ui.poi) return;
    ui.poi.reviews = { loading: false, error: '', data: null };
    await loadPoiReviews();
  },
  'poi-photo-open': (el) => {
    const i = Number(el.dataset.index);
    if (!ui.poi || !Number.isFinite(i)) return;
    ui.poi = { ...ui.poi, lightbox: i };
  },
  'poi-lightbox-close': () => { if (ui.poi) ui.poi = { ...ui.poi, lightbox: null }; },
  'poi-lightbox-prev': () => { stepPoiLightbox(-1); },
  'poi-lightbox-next': () => { stepPoiLightbox(1); },
  'map-search-clear': () => {
    clearSearchAll();
    toast('검색 결과와 미리보기 핀을 지웠어요.');
  },
  'preview-add': () => {
    if (!ui.previewPin) return;
    const p = ui.previewPin;
    openAddPlaceModal({ prefill: { lat: p.lat, lng: p.lng, title: String(p.title || '').startsWith('지도에서') || String(p.title || '').includes('임시 핀') ? '' : p.title, address: '' } });
  },
  'preview-cancel': () => {
    clearSearchSelection();
    ui.previewPin = null;
    ui.pinMode = false;
    if (typeof GMapApi.closeGoogleInfoWindow === 'function') GMapApi.closeGoogleInfoWindow();
  },

  // ---------- v1.6.0: 하루 구간 일괄 조회 · 시작 시각 일괄 배치 ----------
  'day-route-all': async () => {
    const ctx = dayContext(ui.dayId);
    if (!ctx) return;
    const pairs = DayPlanApi.collectRoutePairs(ctx.stops, store.legLookup());
    if (!pairs.length) { toast('좌표가 있는 인접 장소 구간이 없어요. 장소에 좌표를 넣으면 일괄 조회할 수 있어요.', 'warn', 4200); return; }
    toast(`이 날 구간 ${pairs.length}개 조회 중…`);
    const res = await DayPlanApi.runDayRouteBatch({
      pairs,
      hasGoogle: hasGoogleMapActive(),
      googleMulti: (pts, tm) => GMapApi.queryGoogleDirectionsMulti(pts, tm),
      googleSingle: (from, to, tm) => GMapApi.queryGoogleDirections(from, to, tm),
      osrm: (from, to) => MapApi.queryOSRM(from, to),
      now: () => isoNow(),
    });
    if (res.updates.length) await store.applyLegUpdates(res.updates, { label: '이 날 구간 전체 조회' });
    const s = res.stats;
    const bits = [];
    if (s.google) bits.push(`Google ${s.google}`);
    if (s.osrm) bits.push(`OSRM 차량 ${s.osrm}`);
    if (s.straight) bits.push(`직선 추정 ${s.straight}`);
    if (s.failed) bits.push(`미조회 ${s.failed}`);
    if (res.updates.length) {
      toast(`이 날 구간 ${res.updates.length}개를 조회했어요 (${bits.join(' · ')}). 「🕒 시작 시각 채우기」로 시각을 이어서 배치할 수 있어요.`, 'ok', 5200);
      if (res.failed.length) toast(`미조회 ${res.failed.length}개: ${res.failed[0].reason}`, 'warn', 5400);
    } else {
      toast(`조회한 구간이 없어요${bits.length ? ` (${bits.join(' · ')})` : ''}${res.failed[0] ? ` — ${res.failed[0].reason}` : ''}`, 'warn', 5400);
    }
  },

  'day-time-fill': () => {
    const ctx = dayContext(ui.dayId);
    if (!ctx) return;
    const plan = DayPlanApi.planStartTimes(ctx.rows);
    if (!plan.ok) { toast(plan.reason, 'warn', 4800); return; }
    if (!plan.changes.length && !plan.conflicts.length && !plan.warnings.length) {
      toast('뒤에 채울 유동 항목이 없어요 (이미 시각이 있거나 고정된 항목만 있어요).', 'warn', 4400);
      return;
    }
    ui.modal = { type: 'time-plan', plan, dayId: ctx.day.id, dayNum: ctx.day.dayNum };
  },

  'time-plan-apply': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'time-plan') return;
    const applied = await store.applyStartTimePlan(m.plan.changes, { label: '시작 시각 일괄 배치' });
    ui.modal = null;
    if (applied.length) toast(`${applied.length}곳의 시작 시각을 채웠어요. ↶ 되돌리기 1단계로 취소할 수 있어요.`, 'ok', 4400);
    else toast('적용할 항목이 없었어요.', 'warn');
  },

  'leg-route': async (el) => {
    const fromId = el.dataset.from;
    const toId = el.dataset.to;
    const fromStop = store.getStop(fromId);
    const toStop = store.getStop(toId);
    if (!fromStop || !toStop) return;
    if (![fromStop.lat, fromStop.lng, toStop.lat, toStop.lng].every((v) => Number.isFinite(v))) {
      toast('두 장소 모두 좌표가 있어야 경로를 조회할 수 있어요.', 'warn'); return;
    }
    const existing = store.getLeg(fromId, toId);
    const mode = existing?.mode || 'car';
    const modeInfo = LEG_MODES[mode] || LEG_MODES.car;
    // v1.9.2: 항공 구간은 도로 길찾기(Google Directions·OSRM)를 호출하지 않는다
    if (mode === 'flight') {
      toast('항공 구간은 경로를 조회하지 않아요 — 비행 시간을 분 칸에 직접 입력하세요.', 'warn', 4400);
      return;
    }
    const travelMode = travelModeForLegMode(mode);
    const fromPt = { lat: fromStop.lat, lng: fromStop.lng };
    const toPt = { lat: toStop.lat, lng: toStop.lng };
    // 1) Google Maps 길찾기(DirectionsService) — 키가 있고 API가 지원될 때
    if (hasGoogleMapActive()) {
      toast(`${modeInfo.label} 경로 조회 중… (Google 길찾기)`);
      const g = await GMapApi.queryGoogleDirections(fromPt, toPt, travelMode.toUpperCase());
      if (g.ok) {
        await store.updateLeg(fromStop.dayId, fromStop.variantId, fromId, toId, {
          mode, durationMin: g.durationMin, roadDistanceM: g.distanceM, source: 'google-directions', travelMode,
          status: `estimated-${travelMode}`, geometry: g.geometry || [], computedAt: isoNow(),
        }, { label: `${modeInfo.label} 경로 조회` });
        toast(`${modeInfo.label} ${formatDuration(g.durationMin)}${g.distanceM != null ? ` · ${formatDistance(g.distanceM)}` : ''} (Google 길찾기)`, 'ok');
        return;
      }
      // 실패 시 아래 대체 경로/직선 추정 + 외부 Google Maps 길찾기 링크로 폴백
    }
    // 2) 폴백 — 차량은 대체 차량 경로(OSRM), 도보는 직선 추정, 대중교통은 외부 길찾기 안내
    if (mode === 'car') {
      toast('차량 경로 조회 중… (초당 1회 제한)');
      const res = await MapApi.queryOSRM(fromPt, toPt);
      if (!res.ok) { toast(res.error, 'danger', 4200); return; }
      await store.updateLeg(fromStop.dayId, fromStop.variantId, fromId, toId, {
        mode: 'car', durationMin: res.durationMin, roadDistanceM: res.distanceM, source: 'osrm-driving', travelMode: 'driving',
        status: 'estimated-driving', geometry: res.geometry || [], computedAt: isoNow(),
      }, { label: '차량 경로 조회' });
      toast(`차량 예상 ${formatDuration(res.durationMin)} · ${formatDistance(res.distanceM)}${res.cached ? ' · 캐시' : ''}`, 'ok');
      return;
    }
    if (mode === 'walk') {
      const m = haversineMeters(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng);
      if (m == null) { toast('직선거리를 계산할 수 없어요.', 'warn'); return; }
      const mins = Math.max(1, Math.round(m / 75)); // 도보 약 4.5km/h 기준
      await store.updateLeg(fromStop.dayId, fromStop.variantId, fromId, toId, {
        mode: 'walk', durationMin: mins, roadDistanceM: null, source: 'straight-walk', travelMode: 'walking',
        status: 'estimated-walk', geometry: null, computedAt: isoNow(),
      }, { label: '도보 직선 추정' });
      toast(`도보 직선 ${formatDistance(m)} 기준 약 ${formatDuration(mins)} — 실제 도보 경로는 🧭 길찾기(Google Maps)에서 확인하세요.`, 'ok', 4200);
      return;
    }
    toast(`${modeInfo.label} 경로는 🧭 길찾기 버튼(Google Maps)으로 확인하세요.`, 'warn', 4200);
  },

  'leg-clear': async (el) => {
    const fromStop = store.getStop(el.dataset.from);
    if (!fromStop) return;
    await store.updateLeg(fromStop.dayId, fromStop.variantId, el.dataset.from, el.dataset.to, {
      durationMin: null, roadDistanceM: null, source: null, status: '미확인', geometry: null, computedAt: null,
    }, { label: '이동시간 지우기' });
    toast('이동시간을 미확인으로 되돌렸어요.');
  },

  'copy-address': async (el) => {
    const stop = el.dataset.id ? store.getStop(el.dataset.id) : null;
    const text = el.dataset.text || (stop ? (stop.address || (Number.isFinite(stop.lat) && Number.isFinite(stop.lng) ? `${stop.lat}, ${stop.lng}` : stop.title)) : '');
    if (!text) { toast('복사할 주소가 없어요.', 'warn'); return; }
    const ok = await copyText(text);
    toast(ok ? '주소를 복사했어요.' : '복사에 실패했어요 — 길게 눌러 직접 복사해 주세요.', ok ? 'ok' : 'warn');
  },

  // 모달
  'modal-close': () => {
    // 장소 추가를 취소하면 확인되지 않은 임시 핀도 함께 버린다
    if (ui.modal && ui.modal.type === 'add-place') {
      ui.previewPin = null;
      ui.search = { ...ui.search, open: false };
    }
    ui.modal = null;
  },
  'modal-confirm': async () => {
    const m = ui.modal;
    ui.modal = null;
    if (m && typeof m.onConfirm === 'function') await m.onConfirm();
  },

  // 후보·투표
  'wish-add': async () => {
    const title = val('#wish-title').trim();
    if (!title) { toast('후보 이름을 입력하세요.', 'warn'); return; }
    const latStr = val('#wish-lat').trim();
    const lngStr = val('#wish-lng').trim();
    let lat = null; let lng = null;
    if (latStr !== '' || lngStr !== '') {
      lat = Number(latStr); lng = Number(lngStr);
      if (latStr === '' || lngStr === '' || !isValidLat(lat) || !isValidLng(lng)) { toast('위도·경도는 함께 입력하고 범위를 확인하세요.', 'warn'); return; }
    }
    await store.addWish({ title, cat: val('#wish-cat'), lat, lng, memo: val('#wish-memo').trim() });
    toast('후보를 추가했어요.', 'ok');
  },
  'wish-vote': async (el) => {
    const voted = await store.toggleVote(el.dataset.id, el.dataset.person);
    toast(voted ? `${store.memberLabel(el.dataset.person)} 표를 넣었어요.` : `${store.memberLabel(el.dataset.person)} 표를 뺐어요.`);
  },
  'wish-delete': (el) => {
    const w = store.state.wishlist.find((x) => x.id === el.dataset.id);
    openConfirm({
      title: '후보 삭제', confirmLabel: '삭제', danger: true, message: `'${w?.title || ''}' 후보와 투표를 삭제할까요?`,
      onConfirm: async () => { await store.deleteWish(el.dataset.id); toast('후보를 삭제했어요.', 'ok'); },
    });
  },
  'wish-promote': (el) => {
    ui.modal = { type: 'promote-wish', candidateId: el.dataset.id, dayId: ui.dayId || store.getDays()[0]?.id };
  },
  'promote-wish-confirm': async () => {
    const m = ui.modal;
    if (!m || m.type !== 'promote-wish') return;
    const dayId = val('#pw-day');
    await store.promoteWish(m.candidateId, dayId);
    ui.modal = null;
    toast('채택안 끝에 장소로 추가했어요.', 'ok');
  },

  // 체크·배정·바우처
  'check-add': async () => {
    const text = val('#check-text').trim();
    if (!text) { toast('체크 항목을 입력하세요.', 'warn'); return; }
    await store.addCheck(val('#check-group'), text);
  },
  'check-delete': async (el) => { await store.deleteCheck(el.dataset.id); },
  'assign-add': async () => {
    const role = val('#assign-role').trim();
    if (!role) { toast('역할 이름을 입력하세요.', 'warn'); return; }
    await store.addAssignment(role, val('#assign-person'), val('#assign-detail').trim());
  },
  'assign-delete': async (el) => { await store.deleteAssignment(el.dataset.id); },
  'voucher-add': async () => {
    const title = val('#voucher-title').trim();
    if (!title) { toast('바우처 이름을 입력하세요.', 'warn'); return; }
    await store.addVoucher({ title, date: val('#voucher-date'), ref: val('#voucher-ref').trim(), memo: val('#voucher-memo').trim() });
    toast('바우처를 기기 로컬에 저장했어요.', 'ok');
  },
  'voucher-delete': (el) => {
    openConfirm({
      title: '바우처 삭제', confirmLabel: '삭제', danger: true, message: '이 바우처를 기기에서 삭제할까요?',
      onConfirm: async () => { await store.deleteVoucher(el.dataset.id); toast('바우처를 삭제했어요.', 'ok'); },
    });
  },
  'voucher-toggle-reveal': () => { ui.revealVouchers = !ui.revealVouchers; },

  // 가계부
  'save-rates': async () => {
    const trip = store.getTrip();
    const prevRates = trip.currencyRates || [];
    const next = [];
    for (const cur of CURRENCIES) {
      const prev = prevRates.find((r) => r.cur === cur) || null;
      if (cur === 'KRW') { next.push({ cur: 'KRW', toKRW: 1, asOf: (prev && prev.asOf) || '', source: RATE_SOURCE_BASE }); continue; }
      const rateEl = $(`[data-rate-cur="${cur}"]`);
      const dateEl = $(`[data-rate-date="${cur}"]`);
      const raw = rateEl ? String(rateEl.value || '').trim() : '';
      if (raw === '') {
        // v1.6.0: 15종 중 입력하지 않은 통화는 기존 값이 있으면 보존, 없으면 비워 둔다
        if (prev && Number(prev.toKRW) > 0) next.push({ ...prev, cur });
        continue;
      }
      const toKRW = Number(raw);
      if (!Number.isFinite(toKRW) || toKRW <= 0) { toast(`${cur} 환율을 0보다 크게 입력하세요.`, 'warn'); return; }
      const asOf = dateEl ? dateEl.value : ((prev && prev.asOf) || '');
      const unchanged = !!(prev && Number(prev.toKRW) === toKRW && String(prev.asOf || '') === String(asOf || ''));
      const source = (unchanged && prev.source && !isSampleRateSource(prev.source)) ? prev.source : RATE_SOURCE_MANUAL;
      next.push({ cur, toKRW, asOf, source });
    }
    await store.updateRates(next, { label: '환율 수정' });
    toast('환율을 저장했어요. 새 지출부터 새 환율이 스냅샷으로 적용됩니다.', 'ok');
  },
  'rates-fetch': async () => {
    const trip = store.getTrip();
    if (!isOnline()) { toast('오프라인 상태예요 — 환율을 불러오려면 인터넷에 연결해 주세요.', 'warn', 4200); return; }
    const fetchImpl = typeof fetch === 'function' ? fetch : null;
    toast('최신 환율 불러오는 중…');
    const res = await fetchLatestRates({ currencies: CURRENCIES, fetchImpl });
    if (!res.ok) {
      toast((res.errors && res.errors[0]) || '환율을 불러오지 못했어요 — 수동으로 입력해 주세요.', 'warn', 4600);
      return;
    }
    const next = mergeFetchedRates(trip.currencyRates || [], res, { currencies: CURRENCIES });
    await store.updateRates(next, { label: '최신 환율 불러오기' });
    const n = Object.keys(res.rates).length;
    const uns = res.unsupported || [];
    const bits = [`${n}개 통화 환율을 불러왔어요 (기준일 ${res.asOf || '-'}${res.source ? ` · ${res.source}` : ''})`];
    if (uns.length) bits.push(`${uns.join('·')} 자동 조회 미지원 — 수동 입력`);
    toast(`${bits.join(' · ')}. 새 지출부터 적용되고 이미 저장된 지출 스냅샷은 그대로예요.`, uns.length ? 'warn' : 'ok', 5600);
  },
  'expense-add': async () => {
    const title = val('#ex-title').trim();
    const amount = Number(val('#ex-amount'));
    const currency = val('#ex-currency');
    const rate = Number(val('#ex-rate'));
    if (!title) { toast('지출 항목 이름을 입력하세요.', 'warn'); return; }
    if (!Number.isFinite(amount) || amount <= 0) { toast('금액을 0보다 크게 입력하세요.', 'warn'); return; }
    if (!Number.isFinite(rate) || rate <= 0) { toast('적용 환율을 입력하세요.', 'warn'); return; }
    const splits = [];
    for (const cb of $$('.ex-part')) {
      if (!cb.checked) continue;
      const personId = cb.dataset.person;
      const shareEl = $(`.ex-share[data-person="${personId}"]`);
      const share = Number(shareEl ? shareEl.value : 1);
      splits.push({ personId, share: Number.isFinite(share) && share > 0 ? share : 1 });
    }
    if (!splits.length) { toast('참여자를 1명 이상 선택하세요.', 'warn'); return; }
    await store.addExpense({
      date: val('#ex-date'), title, category: val('#ex-category'), currency, amount, payerId: val('#ex-payer'),
      splits, rateToKRW: rate, rateAsOf: val('#ex-rate-date'), roundingRule: val('#ex-rounding') || DEFAULT_ROUNDING_RULE,
    });
    toast('지출을 추가했어요.', 'ok');
  },
  'expense-delete': (el) => {
    const e = store.state.expenses.find((x) => x.id === el.dataset.id);
    openConfirm({
      title: '지출 삭제', confirmLabel: '삭제', danger: true, message: `'${e?.title || ''}' 지출을 삭제할까요?`,
      onConfirm: async () => { await store.deleteExpense(el.dataset.id); toast('지출을 삭제했어요.', 'ok'); },
    });
  },
  'csv-export': () => {
    downloadFile(exportFilename(store, '가계부', 'csv'), buildExpenseCSV(store), 'text/csv;charset=utf-8');
    toast('가계부 CSV를 내보냈어요 (UTF-8 BOM · Excel 바로 열기).', 'ok');
  },

  // 공유·AI
  'json-download': () => {
    const doc = store.exportDoc(ui.exportOpts);
    downloadFile(exportFilename(store, '사본', 'json'), JSON.stringify(doc, null, 2), 'application/json;charset=utf-8');
    ui.lastBackupAt = isoNow();
    saveUI();
    const anySensitive = ui.exportOpts.includeMemos || ui.exportOpts.includeBookingRef || ui.exportOpts.includePhotos;
    toast(anySensitive ? 'JSON을 내보냈어요 — 민감정보가 포함되어 있어요. 안전하게 보관하세요.' : 'JSON을 내보냈어요 — 예약번호·메모·사진 제외(동행자·AI용 안전 사본).', anySensitive ? 'warn' : 'ok');
  },
  'json-copy': async () => {
    const ok = await copyText(JSON.stringify(store.exportDoc(ui.exportOpts), null, 2));
    toast(ok ? 'JSON을 클립보드에 복사했어요.' : '복사에 실패했어요.', ok ? 'ok' : 'warn');
  },
  'import-validate': () => {
    const text = ui.importText || val('#import-text') || '';
    if (!text.trim()) { toast('JSON 파일을 고르거나 텍스트를 붙여넣으세요.', 'warn'); return; }
    let raw;
    try { raw = JSON.parse(text); } catch (e) { ui.importResult = { raw: null, v: { ok: false, errors: [`JSON 문법 오류: ${e.message}`], warnings: [] } }; return; }
    ui.importResult = { raw, v: validateImportDoc(raw) };
  },
  'import-clear': () => { ui.importResult = null; ui.importText = ''; },
  'import-apply': async () => {
    const ir = ui.importResult;
    if (!ir || !ir.v || !ir.v.ok) { toast('검증을 통과한 문서가 없습니다.', 'warn'); return; }
    // v1.8.1-local: 같은 tripId가 이미 있으면 업데이트/복제/취소를 고르게 한다
    const info = await store.inspectImportTarget(ir.raw);
    if (info.exists) {
      ui.modal = { type: 'import-conflict', info, summary: ir.v.summary, warnings: ir.v.warnings || [] };
      return;
    }
    const sm = ir.v.summary;
    openConfirm({
      title: 'JSON 가져오기 — 현재 데이터 교체', confirmLabel: '교체하기', danger: true,
      message: `현재 일정을 아래 문서로 교체합니다.\n『${sm.title}』 · 일차 ${sm.days} · 장소 ${sm.stops} · 채택안 ${sm.adoptedVariants}\n${ir.v.warnings.length ? `\n⚠ ${ir.v.warnings.join('\n')}\n` : ''}\n교체 직후 ↶ 되돌리기 1단계로 원래대로 돌릴 수 있어요.`,
      onConfirm: async () => {
        const res = await store.importDoc(ir.raw, { label: 'JSON 가져오기' });
        if (res.ok) {
          ui.importResult = null; ui.importText = ''; ui.dayId = null; ui.variantView = {}; ui.sheet = null;
          toast(`가져왔어요 — 일차 ${res.summary.days} · 장소 ${res.summary.stops} · 채택안 ${res.summary.adoptedVariants}`, 'ok');
        } else {
          toast(res.errors.join(' / '), 'danger', 4500);
        }
      },
    });
  },
  'import-do-update': async () => {
    const ir = ui.importResult;
    if (!ir || !ir.v || !ir.v.ok) { toast('검증을 통과한 문서가 없습니다.', 'warn'); return; }
    const res = await store.importDoc(ir.raw, { label: 'JSON 가져오기 (기존 여행 업데이트)', mode: 'update' });
    ui.modal = null;
    if (res.ok) {
      ui.importResult = null; ui.importText = ''; ui.dayId = null; ui.variantView = {}; ui.sheet = null; ui.tripsCache = null;
      toast(`기존 여행을 업데이트했어요 — ${res.tripId} · revision ${res.summary.revision} · 일차 ${res.summary.days} · 장소 ${res.summary.stops}`, 'ok');
    } else {
      toast(res.errors.join(' / '), 'danger', 4500);
    }
  },
  'import-do-clone': async () => {
    const ir = ui.importResult;
    const m = ui.modal;
    if (!ir || !ir.v || !ir.v.ok) { toast('검증을 통과한 문서가 없습니다.', 'warn'); return; }
    const newTripId = m && m.type === 'import-conflict' && m.info ? m.info.newTripId : null;
    const res = await store.importDoc(ir.raw, { label: 'JSON 가져오기 (새 여행으로 복제)', mode: 'clone', newTripId });
    ui.modal = null;
    if (res.ok) {
      ui.importResult = null; ui.importText = ''; ui.dayId = null; ui.variantView = {}; ui.sheet = null; ui.tripsCache = null;
      toast(`새 여행으로 복제했어요 — 새 tripId ${res.tripId} · 일차 ${res.summary.days} · 장소 ${res.summary.stops}`, 'ok');
    } else {
      toast(res.errors.join(' / '), 'danger', 4500);
    }
  },
  'ai-snapshot-download': () => {
    const snap = buildAISnapshot(store);
    downloadFile(exportFilename(store, 'AI스냅샷', 'json'), JSON.stringify(snap, null, 2), 'application/json;charset=utf-8');
    toast('AI용 스냅샷을 내보냈어요 (예약번호·메모·바우처·경비·사진 제외).', 'ok');
  },
  'ai-snapshot-copy': async () => {
    const ok = await copyText(JSON.stringify(buildAISnapshot(store), null, 2));
    toast(ok ? 'AI용 스냅샷을 클립보드에 복사했어요.' : '복사에 실패했어요.', ok ? 'ok' : 'warn');
  },
  'ai-patch-validate': () => {
    const text = ui.aiText || val('#ai-patch-text') || '';
    const parsed = parsePatchText(text);
    if (!parsed.ok) { ui.aiResult = { ok: false, errors: [parsed.error], warnings: [], summary: { add: [], update: [], delete: [] }, baseRevision: null }; return; }
    ui.aiResult = validatePatch(parsed.patch, store.state);
  },
  'ai-patch-clear': () => { ui.aiResult = null; ui.aiText = ''; },
  'ai-patch-apply': async () => {
    const ar = ui.aiResult;
    if (!ar || !ar.ok) { toast('검증을 통과한 패치가 아닙니다.', 'warn'); return; }
    const res = await applyValidatedPatch(store, ar);
    if (res.ok) {
      ui.aiResult = null; ui.aiText = '';
      toast(`AI 패치 ${res.applied}건을 적용했어요. ↶ 되돌리기로 1단계 취소할 수 있어요.`, 'ok');
    } else {
      toast(res.reason || '패치를 적용하지 못했어요.', 'danger', 4200);
    }
  },
  'ics-export': () => {
    const { ics, count, skipped } = buildICS(store);
    downloadFile(exportFilename(store, '일정', 'ics'), ics, 'text/calendar;charset=utf-8');
    toast(`채택안 ${count}개 일정을 .ics로 내보냈어요${skipped ? ` (시각 미정 ${skipped}개 제외)` : ''}.`, 'ok');
  },
  'share-html': async () => {
    const trip = store.getTrip();
    const html = buildCompanionHtml(store);
    const filename = exportFilename(store, '동행자용일정표', 'html');
    const nav = (typeof navigator !== 'undefined') ? navigator : null;
    const res = await shareHtmlFile({
      html, filename,
      title: `${trip.title || '여행'} · 동행자용 일정표`,
      text: '동행자용 일정표 — 받은 사람 누구나 열람·전달할 수 있어요. 예약번호·개인 메모·바우처·사진·연락처 제외.',
      nav, download: downloadFile,
    });
    if (res.via === 'share') toast('공유 시트를 열었어요 — 카톡·문자 등으로 보내 보세요.', 'ok');
    else if (res.cancelled) toast('공유를 취소했어요.');
    else toast(`공유 시트를 지원하지 않아 파일로 저장했어요: ${filename}`, 'ok', 4800);
  },
  'open-print-modal': () => openPrintModal(),
  'print-run': () => {
    const root = document.getElementById('print-root');
    if (root) root.innerHTML = buildPrintHTML(store, ui.printOpts);
    ui.modal = null;
    render();
    setTimeout(() => { try { window.print(); } catch (e) { toast('인쇄 창을 열지 못했어요.', 'danger'); } }, 60);
  },
  'load-seed': () => {
    openConfirm({
      title: '발리 일정(7일 1/20~26)으로 현재 여행 교체', confirmLabel: '교체', danger: true,
      message: '현재 여행의 데이터를 발리 7일 일정(2027-01-20 ~ 01-26 · Day 1~7 · 41곳 · 항공 BX569/BX570)으로 교체합니다.\n지금 여행을 보존하려면 취소하고 「🔄 최신 기본 일정으로 새 여행 만들기」를 쓰세요. 되돌리기 1단계로 복구할 수 있어요.',
      onConfirm: async () => { const r = await store.importDoc(buildBaliSeed(), { label: '발리 일정 불러오기' }); ui.dayId = null; ui.variantView = {}; ui.sheet = null; toast(r.ok ? '발리 일정을 불러왔어요.' : r.errors.join(' / '), r.ok ? 'ok' : 'danger'); },
    });
  },
  'new-seed-trip': () => {
    openConfirm({
      title: '최신 기본 일정으로 새 여행 만들기', confirmLabel: '새 여행 만들기',
      message: '지금 여행은 그대로 보존되고, 발리 7일 일정(2027-01-20 ~ 01-26 · Day 1~7 · 41곳 · 항공 BX569/BX570) 최신 기본 일정을 새 여행으로 추가해 엽니다.\n기존 여행은 상단 여행 이름 칩 → 여행 목록에서 언제든 다시 전환할 수 있어요.',
      onConfirm: async () => {
        await store.createTripFromSeed(buildBaliSeed(), { label: '최신 기본 일정으로 새 여행 만들기' });
        ui.dayId = null; ui.variantView = {}; ui.sheet = null; ui.selectedStopId = null;
        ui.editMode = false; ui.mobileMapOpen = false; ui.view = 'plan';
        toast('최신 기본 일정으로 새 여행을 열었어요. 기존 여행은 여행 목록에 그대로 있어요.', 'ok', 4200);
      },
    });
  },
  'load-demo': () => {
    openConfirm({
      title: '가상 데모 여행 불러오기', confirmLabel: '불러오기', danger: true,
      message: '현재 데이터를 합성 데모 데이터(가상 3일)로 교체합니다.\n실제 가족 정보가 없는 공개 예제용 데이터입니다. 되돌리기 1단계로 복구할 수 있어요.',
      onConfirm: async () => { const r = await store.importDoc(buildDemoTrip(), { label: '가상 데모 불러오기' }); ui.dayId = null; ui.variantView = {}; ui.sheet = null; toast(r.ok ? '가상 데모 여행을 불러왔어요.' : r.errors.join(' / '), r.ok ? 'ok' : 'danger'); },
    });
  },
};

// ---------- 변경(change) 핸들러 ----------

const changeHandlers = {
  'set-me': (el) => {
    ui.me = el.value;
    store.setMe(ui.me);
    saveUI();
    toast(`기록자: ${store.memberLabel(ui.me)}`, 'ok');
  },
  // 시간 전용 시트 입력값 임시 저장 (부모 요소 재렌더 후에도 유지)
  'time-start': (el) => {
    const sh = ui.sheet;
    if (sh && sh.type === 'time' && sh.draft) sh.draft.start = String(el.value || '').trim();
  },
  'time-end': (el) => {
    const sh = ui.sheet;
    if (sh && sh.type === 'time' && sh.draft) sh.draft.end = String(el.value || '').trim();
  },
  'time-push': (el) => {
    const sh = ui.sheet;
    if (sh && sh.type === 'time' && sh.draft) sh.draft.push = !!el.checked;
  },
  'edit-day-label': async (el) => {
    await store.updateDay(el.dataset.day, { label: el.value.trim().slice(0, 60) }, { label: '일차 제목 수정' });
  },
  'move-day': async (el) => {
    const target = el.value;
    if (!target) return;
    const cur = store.getStop(el.dataset.id);
    const day = store.getDay(target);
    if (!cur || !day) return;
    el.value = '';
    await store.moveStopToDay(cur.id, target);
    toast(`'${cur.title || cur.text || ''}'을(를) Day ${day.dayNum}(${formatDateKo(day.date)})로 옮겼어요.`, 'ok');
  },
  'leg-mode': async (el) => {
    const from = store.getStop(el.dataset.from);
    const to = store.getStop(el.dataset.to);
    if (!from || !to) return;
    const leg = store.getLeg(from.id, to.id);
    const newMode = el.value;
    const patch = { mode: newMode };
    if (leg && isComputedLegSource(leg.source) && !legDurationUsable({ ...leg, mode: newMode }, newMode)) {
      patch.durationMin = null; patch.roadDistanceM = null; patch.source = null; patch.status = '미확인'; patch.geometry = null; patch.computedAt = null; patch.travelMode = null;
      toast('이동수단을 바꿔 이전 경로 조회 값을 지웠어요 — 이동수단이 다르면 경로를 다시 조회하거나 직접 입력해 주세요.', 'warn', 3800);
    }
    await store.updateLeg(from.dayId, from.variantId, from.id, to.id, patch, { label: '이동수단 변경' });
  },
  'leg-time': async (el) => {
    const from = store.getStop(el.dataset.from);
    const to = store.getStop(el.dataset.to);
    if (!from || !to) return;
    const raw = String(el.value || '').trim();
    if (raw === '') {
      await store.updateLeg(from.dayId, from.variantId, from.id, to.id, { durationMin: null, roadDistanceM: null, source: null, status: '미확인', geometry: null, computedAt: null }, { label: '이동시간 지우기' });
      return;
    }
    const mins = Number(raw);
    if (!Number.isFinite(mins) || mins < 0 || mins > 1440) { toast('이동시간은 0~1440분 사이 숫자로 입력하세요.', 'warn'); return; }
    await store.updateLeg(from.dayId, from.variantId, from.id, to.id, { durationMin: Math.round(mins), source: 'manual', status: '확인', roadDistanceM: null, geometry: null, computedAt: isoNow() }, { label: '이동시간 직접 입력' });
  },
  'check-toggle': async (el) => {
    await store.toggleCheck(el.dataset.id);
  },
  'ex-currency': (el) => {
    const cur = el.value;
    const rate = store.getRate(cur);
    const rateEl = $('#ex-rate');
    const dateEl = $('#ex-rate-date');
    if (rateEl) rateEl.value = cur === 'KRW' ? '1' : String(rate?.toKRW ?? '');
    if (dateEl && rate?.asOf) dateEl.value = rate.asOf;
  },
  // v1.9.1: 환율 보기 통화 선택 — 고른 통화의 환율을 오늘 타일·가계부 강조·간편 환산·지출 추가 폼에 적용
  'set-rate-cur': (el) => {
    const cur = String(el.value || '');
    if (CURRENCIES.includes(cur) && cur !== 'KRW') ui.rateCur = cur;
    saveUI();
  },
  'set-export-opt': (el) => {
    const opt = el.dataset.opt;
    ui.exportOpts = { ...ui.exportOpts, [opt]: el.checked };
    saveUI();
  },
  'print-opt': (el) => {
    const opt = el.dataset.opt;
    if (opt === 'mode') ui.printOpts.mode = el.value;
    else if (opt === 'dayId') ui.printOpts.dayId = el.value;
    else ui.printOpts[opt] = el.checked;
    saveUI();
  },
  'transfer-type': (el) => {
    if (ui.modal && ui.modal.type === 'transfer') ui.modal.ttype = el.value;
  },
  'transfer-target': (el) => {
    if (ui.modal && ui.modal.type === 'transfer') ui.modal.toDayId = el.value;
  },
  'photo-upload': async (el) => {
    const file = el.files && el.files[0];
    if (!file || !ui.sheet) return;
    if (photoBusy) return;
    photoBusy = true;
    render();
    try {
      const out = await compressImage(file, 1000, 0.72);
      await store.addPhoto(ui.sheet.stopId, out);
      const kb = Math.round(out.dataUrl.length * 0.75 / 1024);
      toast(`사진을 추가했어요 (${out.width}×${out.height} · 약 ${kb}KB · 이 기기에만 저장)`, 'ok');
    } catch (e) {
      toast(`사진 처리 실패: ${e.message || e}`, 'danger');
    } finally {
      photoBusy = false;
    }
  },
  'import-file': async (el) => {
    const file = el.files && el.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      ui.importText = text;
      let raw;
      try { raw = JSON.parse(text); } catch (e) { ui.importResult = { raw: null, v: { ok: false, errors: [`JSON 문법 오류: ${e.message}`], warnings: [] } }; return; }
      ui.importResult = { raw, v: validateImportDoc(raw) };
    } catch (e) {
      toast(`파일을 읽지 못했어요: ${e.message || e}`, 'danger');
    }
  },
  'select-promote-day': () => {},
};

// ---------- 사진 리사이즈 (canvas ≤1000px, JPEG 0.72) ----------

function compressImage(file, maxDim = 1000, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(url);
        resolve({ dataUrl, width: w, height: h });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없습니다.')); };
    img.src = url;
  });
}

// ---------- 이벤트 위임 ----------

let suppressClickUntil = 0;

async function act(fn) {
  ui.suppressRender = true;
  renderQueued = false;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    toast(e && e.message ? e.message : String(e), 'danger', 4200);
  } finally {
    ui.suppressRender = false;
    render();
  }
}

function onClick(e) {
  if (locked) return;
  if (Date.now() < suppressClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
  // v1.8.0: 플로팅 검색 드롭다운 — 바깥을 누르면 먼저 닫고(그 클릭은 그대로 처리), 입력창을 다시 누르면 드롭다운을 연다
  if (ui.search.dropdownOpen && !(e.target && e.target.closest && e.target.closest('#map-float-search'))) {
    closeSearchDropdown();
  }
  if (e.target && e.target.closest && e.target.closest('#map-search-input') && !ui.search.dropdownOpen) {
    if (ui.pinMode) {
      ui.pinMode = false;
      ui.search = { ...ui.search, dropdownOpen: true, focused: true };
      render();
      return;
    }
    ui.search = { ...ui.search, dropdownOpen: true, focused: true };
    openSearchDropdownInDom();
    return;
  }
  // 오버레이 배경 클릭 → 닫기
  if (e.target.classList && (e.target.classList.contains('sheet-root') || e.target.classList.contains('modal-root'))) {
    if (e.target.classList.contains('sheet-root')) ui.sheet = null; else ui.modal = null;
    render();
    return;
  }
  const el = e.target.closest('[data-action]');
  // 카드·목록 안의 버튼·선택·입력·링크 클릭은 카드 클릭(상세 열기)으로 번지지 않는다.
  // (예: 편집 모드 카드 안의 '날짜 이동' select 클릭 → 상세 시트가 열리던 버그 수정)
  const control = e.target.closest('button, select, input, textarea, a[href], label');
  if (control && control !== el) {
    e.stopPropagation();
    return;
  }
  if (!el) return;
  const name = el.dataset.action;
  const handler = actions[name];
  if (!handler) return;
  if (el.tagName === 'A' && el.getAttribute('href')) return;
  e.preventDefault();
  act(() => handler(el, e));
}

function onChange(e) {
  if (locked) return;
  const el = e.target.closest('[data-change]');
  if (!el) return;
  const name = el.dataset.change;
  const handler = changeHandlers[name];
  if (!handler) return;
  // ex-currency 는 화면 전체를 다시 그리면 입력 중인 지출 폼이 초기화되므로 지역 갱신만 한다
  if (name === 'ex-currency') { handler(el, e); return; }
  act(() => handler(el, e));
}

function onInput(e) {
  if (locked) return;
  const el = e.target.closest('[data-form-field]');
  if (el && ui.modal && ui.modal.form && ['add-place', 'edit-trip', 'trip-new', 'trip-rename'].includes(ui.modal.type)) {
    const field = el.dataset.formField;
    ui.modal.form[field] = el.type === 'checkbox' ? el.checked : el.value;
  }
  const bindEl = e.target.closest('[data-bind]');
  if (bindEl) {
    const k = bindEl.dataset.bind;
    if (k === 'aiText') ui.aiText = bindEl.value;
    else if (k === 'importText') ui.importText = bindEl.value;
    else if (k === 'searchQuery') { ui.search.query = bindEl.value; syncSearchDropdownTyping(); }
  }
  // v1.9.1: 환율 간편 환산 금액 입력 — 재렌더 없이 결과 문구만 갱신 (입력 중 포커스 유지)
  const rateAmtEl = e.target.closest ? e.target.closest('[data-rate-amount]') : null;
  if (rateAmtEl) {
    ui.rateAmount = rateAmtEl.value;
    syncRateConvertResults();
  }
}

function onKeydown(e) {
  if (locked) return;
  if (e.key !== 'Enter' || e.isComposing) return; // 한글 IME 조합 중 Enter 는 무시
  const el = e.target.closest('[data-enter]');
  if (!el) return;
  e.preventDefault();
  const name = el.dataset.enter;
  const handler = actions[name];
  if (handler) act(() => handler(el, e));
}

// 드래그 순서 변경 (편집 모드 카드)
function onDragStart(e) {
  if (locked || !ui.editMode) return;
  const card = e.target.closest ? e.target.closest('.card[data-id]') : null;
  if (!card) return;
  dragStopId = card.dataset.id;
  card.classList.add('is-dragging');
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragStopId); } catch (err) { /* ignore */ }
  }
  suppressClickUntil = Date.now() + 500;
}

function onDragOver(e) {
  if (locked || !dragStopId) return;
  const card = e.target.closest ? e.target.closest('.card[data-id]') : null;
  if (!card || card.dataset.id === dragStopId) return;
  e.preventDefault();
  $$('.card.is-drop-target').forEach((c) => c.classList.remove('is-drop-target'));
  card.classList.add('is-drop-target');
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
}

function onDragEnd() {
  dragStopId = null;
  $$('.card.is-dragging').forEach((c) => c.classList.remove('is-dragging'));
  $$('.card.is-drop-target').forEach((c) => c.classList.remove('is-drop-target'));
}

function onDrop(e) {
  if (locked || !dragStopId) return;
  const card = e.target.closest ? e.target.closest('.card[data-id]') : null;
  if (!card) return;
  e.preventDefault();
  const fromId = dragStopId;
  const toId = card.dataset.id;
  onDragEnd();
  if (fromId && toId && fromId !== toId) {
    act(async () => {
      const res = await store.moveStopRelative(fromId, toId);
      if (res && res.ok) toast('순서를 옮겼어요.', 'ok');
      else if (res && res.reason === 'fixed') toast('고정된 일정은 먼저 고정을 해제하세요.', 'warn');
    });
  }
}

// ---------- 키보드 단축키 ----------

function onGlobalKeydown(e) {
  if (locked) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (!store.canUndo()) return;
    e.preventDefault();
    act(async () => {
      const res = await store.undo();
      if (res.ok) toast(`되돌렸어요: ${res.label}${res.skipped.length ? ` (보호된 항목 ${res.skipped.length}건)` : ''}`, 'ok');
      else toast(res.reason || '되돌릴 변경이 없습니다.', 'warn');
    });
  }
  if (ui.poi && ui.poi.lightbox != null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    stepPoiLightbox(e.key === 'ArrowRight' ? 1 : -1);
    render();
    return;
  }
  if (e.key === 'Escape') {
    // 사진 라이트박스 → 모달 → 시트 → 검색 드롭다운 → POI 상세 시트 순으로 닫는다
    if (ui.poi && ui.poi.lightbox != null) { ui.poi = { ...ui.poi, lightbox: null }; render(); }
    else if (ui.modal) { ui.modal = null; render(); }
    else if (ui.sheet) { ui.sheet = null; render(); }
    else if (ui.search.dropdownOpen || ui.search.focused) { closeSearchDropdown(); }
    else if (ui.poi) { ui.poi = null; render(); }
  }
}

// ---------- 서비스 워커 ----------

function registerSW() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
  if (location.protocol !== 'https:' && !isLocal) return;
  navigator.serviceWorker.register('./sw.js').then(() => {
    // 앱 셸 캐시가 활성화되면 다음 렌더에서 상태가 갱신됨
  }).catch((e) => { console.warn('서비스 워커 등록 실패:', e); });
}

// ---------- 첫 화면 비밀번호 게이트 ----------

function clearAppDom() {
  for (const id of ['topbar', 'view-root', 'bottom-nav', 'sheet-root', 'modal-root', 'toast-root']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.innerHTML = '';
    if (id === 'sheet-root' || id === 'modal-root') el.hidden = true;
  }
  const pr = document.getElementById('print-root');
  if (pr) { pr.innerHTML = ''; pr.setAttribute('aria-hidden', 'true'); }
}

function setAppVisible(visible) {
  const appEl = document.getElementById('app');
  if (appEl) appEl.hidden = !visible;
}

/** 수동 재잠금: 잠금 해제 상태를 지우고 앱 UI 를 DOM 에서 비운 뒤 게이트 화면으로 돌아간다. */
function lockDevice() {
  clearUnlocked();
  locked = true;
  ui.sheet = null;
  ui.modal = null;
  ui.editMode = false;
  ui.pinMode = false;
  ui.previewPin = null;
  ui.suppressRender = false;
  ui.mobileMapOpen = false;
  ui.mmDetail = null;
  ui.poi = null;
  ui.search = { ...ui.search, dropdownOpen: false, focused: false };
  clearAppDom();
  setAppVisible(false);
  if (gate) gate.show();
}

/** 게이트 통과 후 앱 진입 (최초 1회만 실제 부팅, 이후에는 다시 렌더). */
async function enterApp() {
  const gateRoot = document.getElementById('gate-root');
  if (gateRoot) gateRoot.hidden = true;
  locked = false;
  if (appStarted) {
    setAppVisible(true);
    render();
    // 잠금 해제 후 재진입: Idle 상태(예: 첫 진입이 오프라인이었던 경우)면 지도 엔진 연결을 다시 시도
    if (getGoogleMapsApiKey() && !hasGoogleMapActive() && ui.mapEngine.status === 'idle') refreshMapEngine();
    return;
  }
  appStarted = true;
  await boot();
}

// ---------- 시작 ----------

async function boot() {
  loadUI();
  applyTheme();
  // v1.8.0: 최근 검색 기록(최대 2개 · localStorage) 불러오기
  ui.search = { ...ui.search, recent: MapApi.loadRecentSearches() };
  try {
    await store.init();
  } catch (e) {
    console.error(e);
    setAppVisible(true);
    document.getElementById('view-root').innerHTML = `<div class="page"><div class="notice notice-danger">앱을 시작하지 못했어요: ${esc(e.message || String(e))}<br>브라우저가 IndexedDB를 허용하는지, 프라이빗 모드가 아닌지 확인해 주세요.</div></div>`;
    return;
  }
  store.setMe(ui.me);
  if (!store.getDay(ui.dayId)) ui.dayId = store.getDays()[0]?.id || null;
  if (typeof window !== 'undefined' && window.innerWidth < 860) ui.mapCollapsed = true;
  else if (window.innerWidth >= 860) ui.mapCollapsed = false;

  store.subscribe(() => scheduleRender());

  document.addEventListener('click', onClick);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('keydown', onGlobalKeydown);
  document.addEventListener('dragstart', onDragStart);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('drop', onDrop);
  document.addEventListener('dragend', onDragEnd);
  window.addEventListener('online', () => {
    if (getGoogleMapsApiKey() && !hasGoogleMapActive()) refreshMapEngine();
    render();
  });
  window.addEventListener('offline', () => render());
  window.addEventListener('resize', () => {
    if (window.innerWidth >= 860 && ui.mapCollapsed) { ui.mapCollapsed = false; render(); }
    if (window.innerWidth >= 860 && ui.mobileMapOpen) { ui.mobileMapOpen = false; render(); }
  });

  // 지도 엔진을 첫 렌더보다 먼저 시작 — 로딩 중에도 첫 화면부터 'Google Maps 연결 중'으로 보이고(오프라인 순서도 위에 로딩 안내),
  // 준비되면 scheduleRender 로 바로 Google 지도로 바뀐다.
  initMapEngine();
  setAppVisible(true);
  render();
  registerSW();

  // 현지 시계 갱신 (30초)
  setInterval(() => {
    if (ui.view === 'today' && !ui.modal && !ui.sheet && !dragStopId) render();
  }, 30000);
}

function startApp() {
  applyTheme(); // v1.9.0: 잠금 게이트부터 저장된 테마(다크 글래스/클래식 라이트) 적용
  gate = createGate({ onUnlock: enterApp });
  if (isUnlocked()) {
    if (gate) gate.hide();
    enterApp();
  } else {
    locked = true;
    clearAppDom();
    setAppVisible(false);
    if (gate) gate.show();
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startApp);
  else startApp();
}

// 테스트(노드)에서 내부 함수를 확인할 수 있도록 일부 노출
export const __test__ = {
  ui, store, computeTodayModel, isDiagramOn, liveSlack,
  describeMapEngine, hasGoogleMapActive, refreshMapEngine,
  isLocked: () => locked,
  isAppStarted: () => appStarted,
  // 테스트용: 비밀번호 원문 없이 "이미 이 기기에서 통과한 상태"를 만들어 앱 진입 경로를 실행
  unlockForTest: async () => { markUnlocked(); await enterApp(); },
  lockDeviceForTest: () => lockDevice(),
};
