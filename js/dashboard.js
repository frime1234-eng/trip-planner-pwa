// js/dashboard.js — v1.9.0 오늘 대시보드 · SVG 차트 도우미 (순수 함수 · DOM 없음)
//
// 오늘 화면(대시보드)의 계산과 SVG 조각을 이 파일에 모은다.
// · computeProgress / travelTotals — 일정 진행 링 · 이동 거리·시간 합계
// · buildBudgetSummary / buildDonutSvg / expenseCatColor — 예산·가계부 도넛
// · buildChecklistProgress / rankCandidates / buildBookingSummary — 하단 컴팩트 카드
// · extractFlights — 일정(장소) 제목에서 항공편(BX569 등) 찾기 (없으면 [])
// · buildRoutePreviewSvg — 좌표를 배경 없는 다크 동선 프리뷰 SVG로 그림 (지도 API 호출 없음)
// · buildNextDaySummary — v1.9.1 다음 날 미리보기 카드(장소 수·첫 장소·이동 합계·상위 목록)
// · buildProgressRing / ringGeometry — 원형 진행 링

import { CATS, EXPENSE_CATS } from './schema.js';

/** 가계부 분류 색 (다크 글래스 팔레트) */
export const EXPENSE_CAT_COLORS = Object.freeze({
  '식비': '#fb7185',
  '교통': '#60a5fa',
  '숙소': '#a78bfa',
  '체험·투어': '#2dd4bf',
  '쇼핑': '#fbbf24',
  '기타': '#94a3b8',
});

export function expenseCatColor(cat) {
  return EXPENSE_CAT_COLORS[cat] || '#94a3b8';
}

const xesc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** v1.9.2: 항공 구간(flight) 여부 — 지도에 하늘색 점선으로 그려지고 도로 길찾기를 조회하지 않는 구간 */
export function isFlightLeg(leg) {
  return !!leg && leg.mode === 'flight';
}

// ---------- 진행률 · 이동 합계 ----------

/**
 * 오늘 일정 진행(완료/진행중/대기).
 * live=true(여행 중 · 오늘)이고 nowMin(현지 분)이 있을 때만 완료·진행중을 계산한다.
 * 여행 전 미리보기에는 아무 것도 완료로 치지 않는다(0/전체).
 */
export function computeProgress(rows, { nowMin = null, live = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  let done = 0;
  let active = 0;
  if (live && Number.isFinite(nowMin)) {
    for (const r of list) {
      const start = r.startMin != null ? r.startMin : r.plannedStartMin;
      const end = r.endMin != null ? r.endMin : null;
      if (end != null && nowMin >= end) { done += 1; continue; }
      if (active === 0 && start != null && nowMin >= start) { active = 1; }
    }
  }
  const total = list.length;
  const pending = Math.max(0, total - done - active);
  const pct = total ? Math.round((done / total) * 100) : 0;
  return { total, done, active, pending, pct };
}

/** 원형 진행 링 SVG 원(circle)의 stroke-dasharray 계산 */
export function buildProgressRing(pct, { r = 46, stroke = 10 } = {}) {
  const p = clamp(Number(pct) || 0, 0, 100);
  const c = 2 * Math.PI * r;
  const filled = (c * p) / 100;
  return {
    r, stroke, pct: p,
    circumference: Number(c.toFixed(2)),
    dash: Number(filled.toFixed(2)),
    gap: Number((c - filled).toFixed(2)),
  };
}

/** 하루 구간의 이동 거리(도로 거리 우선, 없으면 직선) · 이동 시간 합계 */
export function travelTotals(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  let meters = 0;
  let minutes = 0;
  let knownMeters = false;
  let knownMinutes = false;
  for (let i = 1; i < list.length; i += 1) {
    const r = list[i] || {};
    // 항공 구간은 도로 거리(roadDistanceM) 없이 직선(대권) 거리로 합산된다
    const road = r.leg && !isFlightLeg(r.leg) && Number.isFinite(r.leg.roadDistanceM) ? Number(r.leg.roadDistanceM) : null;
    if (road != null) { meters += road; knownMeters = true; }
    else if (Number.isFinite(r.straightM) && r.straightM > 0) { meters += r.straightM; knownMeters = true; }
    if (Number.isFinite(r.travelMin)) { minutes += Number(r.travelMin); knownMinutes = true; }
  }
  return { meters: Math.round(meters), minutes, knownMeters, knownMinutes };
}

// ---------- 예산 · 가계부 ----------

/** 지출 배열 → 합계·분류별 비중 */
export function buildBudgetSummary(expenses = []) {
  const list = Array.isArray(expenses) ? expenses : [];
  const byCat = new Map();
  let totalKRW = 0;
  for (const e of list) {
    const krw = Math.round((Number(e.amount) || 0) * (Number(e.rateToKRW) || 0));
    const cat = e.category || '기타';
    byCat.set(cat, (byCat.get(cat) || 0) + krw);
    totalKRW += krw;
  }
  const order = [...EXPENSE_CATS, ...Array.from(byCat.keys()).filter((c) => !EXPENSE_CATS.includes(c))];
  const byCategory = order.map((cat) => {
    const krw = byCat.get(cat) || 0;
    return {
      cat, krw,
      pct: totalKRW ? Math.round((krw / totalKRW) * 100) : 0,
      color: expenseCatColor(cat),
    };
  });
  return { totalKRW, count: list.length, byCategory };
}

/** 순수 SVG 도넛 차트 — segments: [{ cat, krw, color }] */
export function buildDonutSvg(segments = [], { size = 148, thickness = 18, centerTop = '', centerSub = '', ariaLabel = '분류별 비중 도넛 차트' } = {}) {
  const list = (Array.isArray(segments) ? segments : []).filter((s) => (Number(s.krw) || 0) > 0);
  const sum = list.reduce((a, s) => a + (Number(s.krw) || 0), 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const cx = size / 2;
  const cy = size / 2;
  const parts = [];
  parts.push(`<svg class="donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${xesc(ariaLabel)}">`);
  parts.push(`<circle class="donut-track" cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke-width="${thickness}"/>`);
  let offset = 0;
  for (const seg of list) {
    const v = Number(seg.krw) || 0;
    const len = sum > 0 ? (v / sum) * c : 0;
    if (len <= 0) continue;
    const color = seg.color || expenseCatColor(seg.cat);
    const dash = Math.max(len - 2, 0.5);
    parts.push(`<circle class="donut-seg" data-cat="${xesc(seg.cat)}" cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${xesc(color)}" stroke-width="${thickness}" stroke-dasharray="${dash.toFixed(2)} ${(c - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`);
    offset += len;
  }
  if (centerTop) {
    parts.push(`<text x="${cx}" y="${cy + (centerSub ? 1 : 5)}" text-anchor="middle" font-size="${Math.round(size * 0.14)}" font-weight="800" fill="currentColor">${xesc(centerTop)}</text>`);
  }
  if (centerSub) {
    parts.push(`<text x="${cx}" y="${cy + Math.round(size * 0.15)}" text-anchor="middle" font-size="${Math.round(size * 0.08)}" font-weight="600" fill="currentColor" opacity=".68">${xesc(centerSub)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

// ---------- 체크리스트 · 후보 · 예약 상태 ----------

export function buildChecklistProgress(checklist = []) {
  const list = Array.isArray(checklist) ? checklist : [];
  const total = list.length;
  const done = list.filter((c) => c && c.done).length;
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
}

/** 득표순 상위 후보 (동률이면 원래 순서) */
export function rankCandidates(wishlist = [], votesForFn = null, memberCount = 0, limit = 3) {
  const list = Array.isArray(wishlist) ? wishlist : [];
  return list.map((w, i) => ({
    id: w.id, title: w.title || '', cat: w.cat || 'etc', index: i,
    votes: typeof votesForFn === 'function' ? (votesForFn(w.id) || []).length : 0,
    total: memberCount,
  })).sort((a, b) => (b.votes - a.votes) || (a.index - b.index)).slice(0, limit);
}

export function buildBookingSummary(stops = [], vouchers = []) {
  const out = { booked: 0, needsCheck: 0, pending: 0, vouchers: Array.isArray(vouchers) ? vouchers.length : 0 };
  for (const s of (Array.isArray(stops) ? stops : [])) {
    const st = String((s && s.bookingStatus) || '');
    if (!st) continue;
    if (st.includes('완료') && !st.includes('대조')) out.booked += 1;
    else if (st.includes('대조')) out.needsCheck += 1;
    else if (st.includes('필요') || st.includes('진행')) out.pending += 1;
  }
  return out;
}

/**
 * 일정 장소 제목에서 항공편을 찾는다 (예: 'BX569 에어부산 출국 (17:05 출발)').
 * 항공편이 없으면 빈 배열 — 대시보드는 타일을 숨긴다.
 */
export function extractFlights(entries = []) {
  const out = [];
  for (const en of (Array.isArray(entries) ? entries : [])) {
    const title = String((en && en.title) || '');
    const m = title.match(/\b([A-Z]{2}\s?\d{2,4})\b/);
    if (!m) continue;
    if (!/항공|출국|귀국|에어|flight/i.test(title)) continue;
    const code = m[1].replace(/\s+/g, '');
    if (out.some((x) => x.code === code)) continue;
    let time = /^\d{2}:\d{2}$/.test(String(en.startTime || '')) ? String(en.startTime) : '';
    if (!time) {
      const tm = title.match(/(\d{1,2}):(\d{2})/);
      if (tm) time = `${tm[1].padStart(2, '0')}:${tm[2]}`;
    }
    out.push({
      code, time, title,
      dayNum: en.dayNum != null ? en.dayNum : null,
      date: en.date || '',
      direction: /귀국/.test(title) ? '귀국' : (/출국/.test(title) ? '출국' : ''),
    });
  }
  return out.slice(0, 4);
}

// ---------- 동선 프리뷰 (배경 없는 SVG · 지도 API 호출 없음) ----------

/**
 * rows(computeItinerary 결과)의 좌표를 정규화해 번호 핀 + 점선 동선 SVG로 그린다.
 * 좌표가 있는 장소가 없으면 '' 반환.
 */
export function buildRoutePreviewSvg(rows = [], { width = 560, height = 250, pad = 42, title = '동선 미리보기' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const pts = [];
  for (const r of list) {
    const s = (r && r.stop) || {};
    if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
      const cat = CATS[s.cat] || CATS.etc;
      pts.push({
        lat: s.lat, lng: s.lng, number: r.number || (pts.length + 1),
        color: cat.color, title: s.title || '', fixed: !!s.fixed,
      });
    }
  }
  if (!pts.length) return '';

  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats); const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs); const maxLng = Math.max(...lngs);
  let spanLat = maxLat - minLat;
  let spanLng = maxLng - minLng;
  let loLat = minLat; let hiLat = maxLat; let loLng = minLng; let hiLng = maxLng;
  if (spanLat < 1e-6) { loLat = minLat - 0.0005; hiLat = maxLat + 0.0005; spanLat = hiLat - loLat; }
  if (spanLng < 1e-6) { loLng = minLng - 0.0005; hiLng = maxLng + 0.0005; spanLng = hiLng - loLng; }
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const coords = pts.map((p) => ({
    ...p,
    x: pad + ((p.lng - loLng) / spanLng) * innerW,
    y: pad + ((hiLat - p.lat) / spanLat) * innerH,
  }));

  const pieces = [];
  pieces.push(`<svg class="route-svg-svg" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${xesc(title)}">`);
  pieces.push('<defs>');
  pieces.push('<linearGradient id="tpRouteStroke" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset=".55" stop-color="#818cf8"/><stop offset="1" stop-color="#fb7185"/></linearGradient>');
  pieces.push('<filter id="tpRouteGlow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>');
  pieces.push('</defs>');
  // 은은한 격자 (장식 · aria-hidden)
  pieces.push(`<g class="route-grid" aria-hidden="true" opacity=".5">`);
  for (let i = 1; i < 4; i += 1) {
    const gx = pad + (innerW * i) / 4;
    const gy = pad + (innerH * i) / 4;
    pieces.push(`<line x1="${gx.toFixed(1)}" y1="${pad}" x2="${gx.toFixed(1)}" y2="${(height - pad).toFixed(1)}" stroke="rgba(148,163,184,.12)" stroke-width="1"/>`);
    pieces.push(`<line x1="${pad}" y1="${gy.toFixed(1)}" x2="${(width - pad).toFixed(1)}" y2="${gy.toFixed(1)}" stroke="rgba(148,163,184,.12)" stroke-width="1"/>`);
  }
  pieces.push('</g>');
  if (coords.length > 1) {
    const d = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    pieces.push(`<path class="route-path" d="${d}" fill="none" stroke="url(#tpRouteStroke)" stroke-width="2.6" stroke-dasharray="6 7" stroke-linecap="round" filter="url(#tpRouteGlow)"/>`);
  }
  for (const p of coords) {
    pieces.push(`<g class="route-pin" data-stop-title="${xesc(p.title)}"><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="14" fill="${xesc(p.color)}" stroke="rgba(255,255,255,.88)" stroke-width="2"/><text x="${p.x.toFixed(1)}" y="${(p.y + 4.4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" fill="#ffffff">${xesc(p.number)}</text></g>`);
  }
  pieces.push('</svg>');
  return pieces.join('');
}

// ---------- v1.9.1: 다음 날 미리보기 ----------

/**
 * 다음 일차의 미리보기 요약 — computeItinerary 결과(rows)를 받아 장소 수·이동 합계·상위 목록을 돌려준다.
 * rows 가 비면 count 0 · stops [] · more 0.
 */
export function buildNextDaySummary(rows = [], { limit = 4 } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const travel = travelTotals(list);
  const stops = [];
  for (const r of list) {
    const s = (r && r.stop) || null;
    if (!s) continue;
    stops.push({
      number: r.number || stops.length + 1,
      id: s.id || '',
      title: s.title || '',
      cat: s.cat || 'etc',
      startMin: r.plannedStartMin != null ? r.plannedStartMin : null,
      fixed: !!s.fixed,
    });
  }
  const lim = Math.max(0, Number(limit) || 4);
  return { count: stops.length, travel, stops: stops.slice(0, lim), more: Math.max(0, stops.length - lim) };
}
