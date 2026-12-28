// js/map.js — Leaflet 지도 · Nominatim(버튼/Enter식 검색) · OSRM(차량 전용) · 오프라인 순서도
//
// 정책 (DEV_PLAN v1.1 §2.2)
//  · OSM 타일: 온라인 전용, 출처 표시, 일괄 다운로드 없음 (오프라인은 배경 없는 순서도)
//  · Nominatim: 검색 버튼/Enter 로만 조회 (입력 중 자동완성·디바운스 호출 금지), 초당 1회 제한 가드,
//               결과 캐시, 개인 주소·예약정보 전송 금지
//  · OSRM: driving 프로필만, 수동 버튼 조회 + 캐시. 차량 값을 도보·셔틀·대중교통에 재사용 금지
//  · 지도 단축 링크·화면 중심 좌표는 "임시 핀"으로만 보여 주고 사용자가 확인해야 추가

import {
  CATS, LEG_MODES, NOMINATIM_ENDPOINT, OSRM_ENDPOINT,
  NOMINATIM_MIN_INTERVAL_MS, OSRM_MIN_INTERVAL_MS,
} from './schema.js';
import { haversineMeters, formatDistance, formatDuration, formatTimeParts } from './time.js';

const NOM_CACHE_KEY = 'trip_nominatim_cache_v1';
const OSRM_CACHE_KEY = 'trip_osrm_cache_v1';
const memCache = new Map();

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

export function clearSearchCache() {
  memCache.delete(NOM_CACHE_KEY);
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(NOM_CACHE_KEY); } catch (e) { /* ignore */ }
}

// ---------- 속도 제한 가드 (1초에 1회) ----------

let lastNominatimAt = 0;
let lastOsrmAt = 0;
let nominatimChain = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitSlot(kind) {
  const now = Date.now();
  if (kind === 'nominatim') {
    const wait = Math.max(0, lastNominatimAt + NOMINATIM_MIN_INTERVAL_MS - now);
    if (wait > 0) await sleep(wait);
    lastNominatimAt = Date.now();
  } else {
    const wait = Math.max(0, lastOsrmAt + OSRM_MIN_INTERVAL_MS - now);
    if (wait > 0) await sleep(wait);
    lastOsrmAt = Date.now();
  }
}

// ---------- Nominatim 검색 (버튼/Enter 전용) ----------

/**
 * @param {string} query
 * @returns {Promise<{ok:boolean, results?:Array, cached?:boolean, error?:string}>}
 */
export function searchPlaces(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return Promise.resolve({ ok: false, error: '검색어를 2자 이상 입력하세요.', results: [] });
  const cache = readCache(NOM_CACHE_KEY);
  const key = q.toLowerCase().replace(/\s+/g, ' ');
  if (cache[key]) return Promise.resolve({ ok: true, results: cache[key], cached: true });

  // 연속 조회 방지: 체인으로 직렬화 + 초당 1회 간격
  const run = nominatimChain.then(async () => {
    await waitSlot('nominatim');
    const url = `${NOMINATIM_ENDPOINT}?format=jsonv2&q=${encodeURIComponent(q)}&limit=5&addressdetails=0&accept-language=ko`;
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const results = (Array.isArray(data) ? data : []).map((r) => ({
        placeId: r.place_id,
        name: r.name || String(r.display_name || '').split(',')[0] || q,
        displayName: r.display_name || '',
        lat: Number(r.lat),
        lng: Number(r.lon),
        type: r.type || '',
        category: r.category || '',
      })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      const c = readCache(NOM_CACHE_KEY);
      c[key] = results;
      writeCache(NOM_CACHE_KEY, c);
      return { ok: true, results, cached: false };
    } catch (e) {
      return { ok: false, error: `검색 실패: ${e.message || e} — 지도에서 핀 찍기, 좌표 직접 입력, 구글 맵스 링크 붙여넣기로 등록할 수 있어요.`, results: [] };
    }
  });
  nominatimChain = run.catch(() => {});
  return run;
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
  await waitSlot('osrm');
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

// ---------- Leaflet 지도 컨트롤러 ----------

let map = null;
let mountedEl = null;
let tileLayer = null;
let markerLayer = null;
let lineLayer = null;
let previewMarker = null;
let callbacks = {};
let tileStats = { loaded: 0, errors: 0 };

export function isLeafletAvailable() {
  return typeof window !== 'undefined' && !!window.L;
}

export function isMountedOn(el) {
  return !!map && mountedEl === el;
}

export function destroyMap() {
  if (map) {
    try { map.remove(); } catch (e) { /* ignore */ }
  }
  map = null; mountedEl = null; tileLayer = null; markerLayer = null; lineLayer = null; previewMarker = null;
}

/**
 * 지도 생성. el 은 매 렌더마다 새로 만들어질 수 있으므로 isMountedOn(el) 로 확인 후 재사용.
 */
export function mountMap(el, cbs = {}) {
  if (!isLeafletAvailable()) return false;
  destroyMap();
  const L = window.L;
  callbacks = cbs || {};
  map = L.map(el, {
    zoomControl: true,
    attributionControl: true,
    tap: true,
  }).setView([-8.55, 115.3], 9);
  tileStats = { loaded: 0, errors: 0 };
  tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    crossOrigin: true,
  });
  tileLayer.on('tileload', () => { tileStats.loaded += 1; });
  tileLayer.on('tileerror', () => {
    tileStats.errors += 1;
    if (tileStats.loaded === 0 && tileStats.errors >= 3 && typeof callbacks.onTilesFail === 'function') callbacks.onTilesFail();
  });
  tileLayer.addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  lineLayer = L.layerGroup().addTo(map);
  map.on('click', (e) => {
    if (typeof callbacks.onMapClick === 'function') callbacks.onMapClick({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) });
  });
  mountedEl = el;
  return true;
}

/** 현재 지도 인스턴스에 핀·동선·임시 핀을 그린다 */
export function renderMapItems({ markers = [], lines = [], previewPin = null, fit = true, fitKey = '' }) {
  if (!map || !window.L) return;
  const L = window.L;
  markerLayer.clearLayers();
  lineLayer.clearLayers();
  const bounds = [];

  for (const ln of lines) {
    if (!ln.points || ln.points.length < 2) continue;
    const line = L.polyline(ln.points, {
      color: ln.color || '#64748B',
      weight: ln.solid ? 4 : 2,
      opacity: ln.solid ? 0.85 : 0.8,
      dashArray: ln.solid ? null : '6 8',
      lineCap: 'round',
    });
    if (ln.tooltip) line.bindTooltip(ln.tooltip, { sticky: true });
    line.addTo(lineLayer);
  }

  for (const m of markers) {
    const color = m.color || '#64748B';
    const html = `<div class="tp-pin${m.selected ? ' is-selected' : ''}${m.small ? ' is-small' : ''}" style="background:${color}">${esc(m.label)}</div>`;
    const icon = L.divIcon({ className: 'tp-pin-wrap', html, iconSize: m.small ? [24, 24] : [30, 30], iconAnchor: [m.small ? 12 : 15, m.small ? 12 : 15] });
    const mk = L.marker([m.lat, m.lng], { icon, keyboard: false, title: m.title || '' });
    if (m.title) mk.bindTooltip(esc(m.title), { direction: 'top', offset: [0, -12] });
    if (m.stopId && typeof callbacks.onMarkerClick === 'function') mk.on('click', () => callbacks.onMarkerClick(m.stopId));
    mk.addTo(markerLayer);
    bounds.push([m.lat, m.lng]);
  }

  if (previewMarker) { try { previewMarker.remove(); } catch (e) { /* ignore */ } previewMarker = null; }
  if (previewPin && Number.isFinite(previewPin.lat) && Number.isFinite(previewPin.lng)) {
    const html = `<div class="tp-pin is-preview">${esc(previewPin.label || '?')}</div>`;
    const icon = L.divIcon({ className: 'tp-pin-wrap', html, iconSize: [34, 34], iconAnchor: [17, 17] });
    previewMarker = L.marker([previewPin.lat, previewPin.lng], { icon, draggable: true, keyboard: false, title: previewPin.title || '임시 핀' }).addTo(map);
    previewMarker.bindTooltip(esc(previewPin.title || '임시 핀 — 확인 후 추가하세요'), { direction: 'top', offset: [0, -14] });
    if (typeof callbacks.onPreviewDrag === 'function') {
      previewMarker.on('dragend', (e) => {
        const p = e.target.getLatLng();
        callbacks.onPreviewDrag({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
      });
    }
    if (fit) bounds.push([previewPin.lat, previewPin.lng]);
    else map.panTo([previewPin.lat, previewPin.lng]);
  }

  if (fit && bounds.length) {
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }
  // 컨테이너 크기 재계산 (탭 전환·모바일 펼침 대응)
  setTimeout(() => { if (map) { try { map.invalidateSize(); } catch (e) { /* ignore */ } } }, 60);
}

export function panToPreview(lat, lng) {
  if (map) map.setView([lat, lng], Math.max(map.getZoom(), 15));
}

/** 모바일 전체 화면 지도 — 해당 좌표로 이동 */
export function focusLatLng(lat, lng) {
  if (map && Number.isFinite(lat) && Number.isFinite(lng)) map.setView([lat, lng], Math.max(map.getZoom(), 15));
}

/** 경로 조회 결과(도로 경로)인가 — 실선 폴리라인·도로 거리 표시에 사용 */
export function isRouteLeg(leg) {
  if (!leg) return false;
  const src = leg.source;
  if (src !== 'osrm-driving' && src !== 'google-directions') return false;
  if (src === 'osrm-driving' && (leg.mode || 'car') !== 'car') return false;
  return Array.isArray(leg.geometry) && leg.geometry.length > 1;
}

export function tileStatus() {
  return { ...tileStats };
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
      svg += `<line x1="${cx}" y1="${cy + 16}" x2="${cx}" y2="${cy + rowH - 16}" stroke="${dashed ? '#94A3B8' : '#2563EB'}" stroke-width="${dashed ? 2 : 3}" ${dashed ? 'stroke-dasharray="4 6"' : ''}/>`;
      if (leg) {
        const txt = `${leg.icon || ''} ${leg.straightText ? `직선 ${leg.straightText}` : ''}${leg.travelText ? ` · ${leg.travelText}` : ''}`.trim();
        svg += `<text x="60" y="${cy + rowH - 22}" font-size="11" fill="#64748B">${esc(txt)}</text>`;
      }
    }
    svg += `<circle cx="${cx}" cy="${cy}" r="15" fill="${esc(s.catColor || '#64748B')}"/>`;
    svg += `<text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${esc(s.number)}</text>`;
    const titleTxt = String(s.title || '').length > 34 ? `${String(s.title).slice(0, 33)}…` : String(s.title || '');
    svg += `<text x="60" y="${cy + 1}" font-size="14" font-weight="600" fill="currentColor">${esc(titleTxt)}${s.fixed ? ' 🔒' : ''}</text>`;
    const sub = [s.timeText, s.catLabel, s.conflict].filter(Boolean).join(' · ');
    svg += `<text x="60" y="${cy + 17}" font-size="11" fill="#64748B">${esc(sub)}</text>`;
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
      // Google Maps InfoWindow(한국어 이름·메모·상세 보기·구글 지도 열기)용 — Leaflet 에서는 무시됨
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
      if (osrmOk) {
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
        if (osrmOk) {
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
  if (leg.source === 'osrm-driving' && (leg.mode || 'car') !== 'car') return '미확인';
  if (leg.source === 'straight-walk' && (leg.mode || 'car') !== 'walk') return '미확인';
  if (leg.source === 'osrm-driving') return formatDuration(leg.durationMin) + ' (차량 경로)';
  if (leg.source === 'google-directions') return formatDuration(leg.durationMin) + ' (경로 조회)';
  if (leg.source === 'straight-walk') return formatDuration(leg.durationMin) + ' (직선 추정)';
  return formatDuration(leg.durationMin) + ' (직접 입력)';
}
