// js/map.js — 지도 보조 유틸 · OSRM(차량 전용) · 오프라인 순서도(SVG) · 링크/좌표 파서
//
// v1.5.0: Leaflet 지도 컨트롤러와 Nominatim 검색은 제거했다. 지도 표시는 js/gmaps.js 의
//         Google Maps 한국어(callback 로더) 단일 엔진이 담당하고, 오프라인·연결 실패 시에는
//         이 파일의 배경 없는 순서도(SVG)를 보여 준다.
//
// 정책
//  · OSRM: driving 프로필만, 수동 버튼 조회 + 캐시. 차량 값을 도보·셔틀·대중교통에 재사용 금지
//  · 지도 단축 링크·화면 중심 좌표는 "임시 핀"으로만 보여 주고 사용자가 확인해야 추가
//  · 순서도는 일정·주소·좌표만으로 그린다(외부 타일·네트워크 없음)

import { CATS, LEG_MODES, OSRM_ENDPOINT, OSRM_MIN_INTERVAL_MS } from './schema.js';
import { haversineMeters, formatDistance, formatDuration, formatTimeParts } from './time.js';

const OSRM_CACHE_KEY = 'trip_osrm_cache_v1';
const memCache = new Map();

// ---------- v1.8.0: 플로팅 검색 카테고리 칩 · 최근 검색 기록 ----------

/** 최근 검색 기록 저장 키 (localStorage · 최대 2개) */
export const RECENT_SEARCH_KEY = 'trip_planner_recent_searches_v1';
export const RECENT_SEARCH_LIMIT = 2;

/**
 * 지도 위 가로 스크롤 카테고리 칩 7종 — label 은 화면 표시, query 는 Places Text Search 질의.
 * 칩을 누르면 지금 보이는 지도 뷰포트 경계(locationRestriction.rectangle) 안에서만 검색한다.
 */
export const CATEGORY_CHIPS = Object.freeze([
  { id: 'food', label: '음식점', query: '음식점', icon: '🍽️' },
  { id: 'hotel', label: '호텔', query: '호텔', icon: '🏨' },
  { id: 'attraction', label: '즐길거리', query: '즐길거리 관광지', icon: '🎡' },
  { id: 'museum', label: '박물관', query: '박물관', icon: '🏛️' },
  { id: 'transit', label: '대중교통', query: '대중교통 역', icon: '🚌' },
  { id: 'pharmacy', label: '약국', query: '약국', icon: '💊' },
  { id: 'atm', label: 'ATM', query: 'ATM', icon: '🏧' },
].map((c) => Object.freeze(c)));

function normalizeRecentQuery(q) {
  return String(q == null ? '' : q).trim().replace(/\s+/g, ' ');
}

/** localStorage 에 저장된 최근 검색 기록(최대 2개 · 중복 제거 · 2자 이상만) */
export function loadRecentSearches() {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return [];
    const raw = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      const q = normalizeRecentQuery(item);
      if (q.length < 2) continue;
      if (out.some((x) => x.toLowerCase() === q.toLowerCase())) continue;
      out.push(q);
      if (out.length >= RECENT_SEARCH_LIMIT) break;
    }
    return out;
  } catch (e) { return []; }
}

/** 새 검색어를 맨 앞에 추가(중복 제거 · 최대 2개만 유지)하고 저장한 뒤 목록을 돌려준다 */
export function pushRecentSearch(query) {
  const q = normalizeRecentQuery(query);
  if (q.length < 2) return loadRecentSearches();
  const prev = loadRecentSearches();
  const next = [q, ...prev.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_SEARCH_LIMIT);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
  } catch (e) { /* 저장 공간 부족·프라이빗 모드 무시 */ }
  return next;
}

/** 최근 검색 기록 비우기 */
export function clearRecentSearches() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem(RECENT_SEARCH_KEY);
  } catch (e) { /* ignore */ }
  return [];
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ---------- 캐시 (localStorage 안전 사용) ----------

function readCache(key) {
  if (memCache.has(key)) return memCache.get(key);
  let obj = {};
  try {
    if (typeof localStorage !== 'undefined') obj = JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch (e) { obj = {}; }
  memCache.set(key, obj);
  return obj;
}

function writeCache(key, obj) {
  memCache.set(key, obj);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(obj));
  } catch (e) { /* 저장 공간 부족·프라이빗 모드 무시 */ }
}

// ---------- 속도 제한 가드 (OSRM 1초에 1회) ----------

let lastOsrmAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitSlot() {
  const wait = Math.max(0, lastOsrmAt + OSRM_MIN_INTERVAL_MS - Date.now());
  if (wait > 0) await sleep(wait);
  lastOsrmAt = Date.now();
}

// ---------- OSRM (driving 전용, 수동 조회 + 캐시) ----------

export function osrmCacheKey(from, to) {
  const f = (n) => Number(n).toFixed(5);
  return `${f(from.lat)},${f(from.lng)}->${f(to.lat)},${f(to.lng)}`;
}

/**
 * @returns {Promise<{ok:boolean, cached?:boolean, distanceM?:number, durationMin?:number, geometry?:Array, error?:string}>}
 */
export async function queryOSRM(from, to) {
  if (!from || !to || !Number.isFinite(from.lat) || !Number.isFinite(from.lng) || !Number.isFinite(to.lat) || !Number.isFinite(to.lng)) {
    return { ok: false, error: '두 장소 모두 좌표가 있어야 차량 경로를 조회할 수 있습니다.' };
  }
  const cache = readCache(OSRM_CACHE_KEY);
  const key = osrmCacheKey(from, to);
  if (cache[key]) return { ok: true, cached: true, ...cache[key] };
  await waitSlot();
  const url = `${OSRM_ENDPOINT}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=false`;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes || !data.routes[0]) throw new Error(data.code || '경로 없음');
    const route = data.routes[0];
    const out = {
      distanceM: Math.round(route.distance),
      durationMin: Math.max(1, Math.round(route.duration / 60)),
      geometry: (route.geometry && route.geometry.coordinates ? route.geometry.coordinates : []).map(([lng, lat]) => [lat, lng]),
      server: 'router.project-osrm.org',
      profile: 'driving',
      fetchedAt: new Date().toISOString(),
    };
    const c = readCache(OSRM_CACHE_KEY);
    c[key] = out;
    writeCache(OSRM_CACHE_KEY, c);
    return { ok: true, cached: false, ...out };
  } catch (e) {
    return { ok: false, error: `차량 경로 조회 실패: ${e.message || e} — 이동시간을 '미확인'으로 두고 직접 입력하세요.` };
  }
}

// ---------- Google Maps 링크/좌표 붙여넣기 파서 ----------

/**
 * 구글 맵스 링크·좌표 문자열에서 위/경도를 추출한다. (임시 핀 용도 — 자동 확정 아님)
 * 지원: @lat,lng / ?q=lat,lng / !3dlat!4dlng / "lat, lng" / "lat lng"
 */
export function parseCoordInput(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const patterns = [
    /@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
    /[?&](?:q|query|ll|center|destination|daddr)=(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d{3,})\s*[, ]\s*(-?\d{1,3}\.\d{3,})/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng, source: /https?:\/\//.test(s) ? 'link' : 'coords' };
      }
    }
  }
  return null;
}

export function googleMapsSearchUrl(lat, lng, label = '') {
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label ? `${label} ` : '')}${lat},${lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label || '')}`;
}

/** 클룩(Klook) 검색 페이지 링크 — 공개 API가 없어 장소 이름 검색 링크로 연결한다 */
export function klookSearchUrl(name) {
  const q = String(name || '').trim();
  return `https://www.klook.com/ko/search/result/?query=${encodeURIComponent(q)}`;
}

export function googleMapsDirectionsUrl(to, from = null, mode = 'driving') {
  const travelmode = ['driving', 'walking', 'transit', 'bicycling'].includes(mode) ? mode : 'driving';
  const dest = Number.isFinite(to?.lat) && Number.isFinite(to?.lng)
    ? `${to.lat},${to.lng}`
    : encodeURIComponent(to?.address || to?.title || '');
  let url = `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=${travelmode}`;
  if (from && Number.isFinite(from.lat) && Number.isFinite(from.lng)) url += `&origin=${from.lat},${from.lng}`;
  return url;
}

/** 경로 조회 결과(도로 경로)인가 — 실선 폴리라인·도로 거리 표시에 사용 */
export function isRouteLeg(leg) {
  if (!leg) return false;
  const src = leg.source;
  if (src !== 'osrm-driving' && src !== 'google-directions') return false;
  if (src === 'osrm-driving' && (leg.mode || 'car') !== 'car') return false;
  return Array.isArray(leg.geometry) && leg.geometry.length > 1;
}

// ---------- 오프라인 순서도 (배경지도 없음) ----------

/**
 * stops: [{ id, title, cat, catLabel, catColor, number, timeText, fixed, address, conflict }]
 * legs:  [{ fromNumber, toNumber, straightText, travelText, modeLabel, unknown, solid }]
 * 반환: HTML 문자열 (SVG)
 */
export function buildOrderDiagram({ stops = [], legs = [], title = '' }) {
  const W = 560;
  const rowH = 62;
  const padTop = 26;
  const H = padTop + stops.length * rowH + 16;
  const byFrom = new Map();
  for (const l of legs) byFrom.set(l.fromNumber, l);

  let svg = `<svg class="tp-diagram-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title || '오프라인 순서도')}">`;
  svg += `<rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
  stops.forEach((s, i) => {
    const y = padTop + i * rowH;
    const cx = 34;
    const cy = y + 18;
    if (i < stops.length - 1) {
      const leg = byFrom.get(s.number);
      const dashed = leg && !leg.solid;
      const flight = leg && leg.flight;
      const strokeColor = flight ? '#38bdf8' : (dashed ? '#94A3B8' : '#2563EB');
      svg += `<line class="tp-diagram-line${dashed ? ' is-dashed' : ''}${flight ? ' is-flight' : ''}" x1="${cx}" y1="${cy + 16}" x2="${cx}" y2="${cy + rowH - 16}" stroke="${strokeColor}" stroke-width="${dashed ? 2 : 3}" ${dashed ? 'stroke-dasharray="4 6"' : ''}/>`;
      if (leg) {
        const txt = `${leg.icon || ''} ${leg.straightText ? `직선 ${leg.straightText}` : ''}${leg.travelText ? ` · ${leg.travelText}` : ''}`.trim();
        svg += `<text class="tp-diagram-sub" x="60" y="${cy + rowH - 22}" font-size="11" fill="#64748B">${esc(txt)}</text>`;
      }
    }
    svg += `<circle cx="${cx}" cy="${cy}" r="15" fill="${esc(s.catColor || '#64748B')}"/>`;
    svg += `<text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${esc(s.number)}</text>`;
    const titleTxt = String(s.title || '').length > 34 ? `${String(s.title).slice(0, 33)}…` : String(s.title || '');
    svg += `<text x="60" y="${cy + 1}" font-size="14" font-weight="600" fill="currentColor">${esc(titleTxt)}${s.fixed ? ' 🔒' : ''}</text>`;
    const sub = [s.timeText, s.catLabel, s.conflict].filter(Boolean).join(' · ');
    svg += `<text class="tp-diagram-sub" x="60" y="${cy + 17}" font-size="11" fill="#64748B">${esc(sub)}</text>`;
  });
  svg += '</svg>';
  return svg;
}

/**
 * 지도용 데이터(마커·선) 만들기 — app.js 와 순서도가 함께 사용
 * 일차 1개: day, variantId 를 받아 채택안 또는 보고 있는 대안의 장소를 그림
 */
export function buildDayMapData(store, dayId, variantId, itinerary, selectedStopId = null) {
  const markers = [];
  const lines = [];
  const rows = itinerary || [];
  const byPair = new Map();
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const s = r.stop;
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    const cat = CATS[s.cat] || CATS.etc;
    markers.push({
      stopId: s.id, lat: s.lat, lng: s.lng, label: r.number, color: cat.color,
      title: `${r.number}. ${s.title}${s.startTime ? ` · ${s.startTime}` : ''}`, selected: s.id === selectedStopId,
      // Google Maps InfoWindow(한국어 이름·메모·상세 보기·구글 지도 열기)용
      name: s.title, timeText: s.startTime || '', memo: s.memo || '',
      googleMapsURI: s.googleMapsURI || '',
      rating: s.googleRating != null ? Number(s.googleRating) : null,
      userRatingCount: s.googleRatingCount != null ? Number(s.googleRatingCount) : null,
    });
    if (i > 0) {
      const prev = rows[i - 1];
      const ps = prev.stop;
      if (!Number.isFinite(ps.lat) || !Number.isFinite(ps.lng)) continue;
      const psFull = { lat: ps.lat, lng: ps.lng };
      const sFull = { lat: s.lat, lng: s.lng };
      const straightM = haversineMeters(ps.lat, ps.lng, s.lat, s.lng);
      const leg = r.leg;
      const modeInfo = LEG_MODES[leg?.mode || 'car'] || LEG_MODES.car;
      const osrmOk = isRouteLeg(leg);
      if (leg && leg.mode === 'flight') {
        // v1.9.2: 항공 구간 — 대권 직선을 하늘색 점선으로 그린다 (도로 길찾기 없음)
        lines.push({
          points: [[psFull.lat, psFull.lng], [sFull.lat, sFull.lng]], solid: false, flight: true, color: '#38bdf8',
          tooltip: `${modeInfo.icon} ${modeInfo.label} ${leg.durationMin != null ? formatDuration(leg.durationMin) : ''} · 직선 ${formatDistance(straightM)}`,
        });
        byPair.set(`${prev.number}-${r.number}`, { straightM, travelMin: leg.durationMin, solid: false, mode: 'flight', flight: true });
      } else if (osrmOk) {
        const pts = [[psFull.lat, psFull.lng], ...leg.geometry, [sFull.lat, sFull.lng]];
        lines.push({
          points: pts, solid: true, color: '#2563EB',
          tooltip: `예상 도로 경로 · ${modeInfo.label} ${leg.durationMin}분 · ${formatDistance(leg.roadDistanceM)} (경로 조회)`,
        });
        byPair.set(`${prev.number}-${r.number}`, { straightM, travelMin: leg.durationMin, solid: true, mode: leg.mode });
      } else {
        lines.push({
          points: [[psFull.lat, psFull.lng], [sFull.lat, sFull.lng]], solid: false, color: '#64748B',
          tooltip: `직선 연결 ${formatDistance(straightM)}${leg && leg.durationMin != null ? ` · ${modeInfo.label} ${leg.durationMin}분(직접 입력)` : ' · 이동시간 미확인'}`,
        });
        byPair.set(`${prev.number}-${r.number}`, { straightM, travelMin: leg && (leg.mode || 'car') === 'car' ? leg.durationMin : null, solid: false, mode: leg?.mode || 'car' });
      }
    }
  }
  return { markers, lines };
}

export function buildAllDaysMapData(store, { selectedDayId = null, selectedStopId = null } = {}) {
  const markers = [];
  const lines = [];
  let any = false;
  for (const day of store.getDays()) {
    const v = day.variants.find((x) => x.id === day.adoptedVariantId) || day.variants[0];
    if (!v) continue;
    const stops = store.getVariantStops(day.id, v.id);
    let prev = null;
    let n = 0;
    for (const s of stops) {
      n += 1;
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) { prev = null; continue; }
      const cat = CATS[s.cat] || CATS.etc;
      markers.push({
        stopId: s.id, lat: s.lat, lng: s.lng, label: `${day.dayNum}·${n}`, color: cat.color, small: true,
        title: `Day ${day.dayNum} · ${s.title}${s.startTime ? ` · ${s.startTime}` : ''}`,
        selected: s.id === selectedStopId || (selectedDayId && day.id === selectedDayId && !selectedStopId && false),
        name: s.title, timeText: s.startTime || '', memo: s.memo || '',
        googleMapsURI: s.googleMapsURI || '',
        rating: s.googleRating != null ? Number(s.googleRating) : null,
        userRatingCount: s.googleRatingCount != null ? Number(s.googleRatingCount) : null,
      });
      if (prev && Number.isFinite(prev.lat) && Number.isFinite(prev.lng)) {
        const leg = store.getLeg(prev.id, s.id);
        const osrmOk = isRouteLeg(leg);
        if (leg && leg.mode === 'flight') {
          // v1.9.2: 항공 구간 — 하늘색 점선(대권)
          const smF = haversineMeters(prev.lat, prev.lng, s.lat, s.lng);
          lines.push({ points: [[prev.lat, prev.lng], [s.lat, s.lng]], solid: false, flight: true, color: '#38bdf8', tooltip: `Day ${day.dayNum} · ✈️ 항공 ${leg.durationMin != null ? formatDuration(leg.durationMin) : ''} · 직선 ${formatDistance(smF)}` });
        } else if (osrmOk) {
          lines.push({ points: [[prev.lat, prev.lng], ...leg.geometry, [s.lat, s.lng]], solid: true, color: '#2563EB', tooltip: `Day ${day.dayNum} · 예상 도로 경로(${(LEG_MODES[leg.mode || 'car'] || LEG_MODES.car).label})` });
        } else {
          const sm = haversineMeters(prev.lat, prev.lng, s.lat, s.lng);
          lines.push({ points: [[prev.lat, prev.lng], [s.lat, s.lng]], solid: false, color: '#94A3B8', tooltip: `Day ${day.dayNum} · 직선 연결 ${formatDistance(sm)}` });
        }
      }
      prev = s;
      any = true;
    }
  }
  return { markers, lines, any };
}

export function timeLabelOf(min) {
  const p = formatTimeParts(min);
  return p.dayOffset > 0 ? `${p.text} +${p.dayOffset}일` : p.text;
}

export function legTravelText(leg) {
  if (!leg || leg.durationMin == null) return '미확인';
  if (leg.mode === 'flight') return formatDuration(leg.durationMin) + ' (항공)';
  if (leg.source === 'osrm-driving' && (leg.mode || 'car') !== 'car') return '미확인';
  if (leg.source === 'straight-walk' && (leg.mode || 'car') !== 'walk') return '미확인';
  if (leg.source === 'osrm-driving') return formatDuration(leg.durationMin) + ' (차량 경로)';
  if (leg.source === 'google-directions') return formatDuration(leg.durationMin) + ' (경로 조회)';
  if (leg.source === 'straight-walk') return formatDuration(leg.durationMin) + ' (직선 추정)';
  return formatDuration(leg.durationMin) + ' (직접 입력)';
}
