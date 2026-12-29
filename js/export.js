// js/export.js — 일정표 PDF·인쇄(오프라인 안전) · .ics(채택안만) · 가계부 CSV · 다운로드 도우미
//
// 인쇄 원칙 (DEV_PLAN v1.1 §10.1)
//  · 보기: 전체 / 현재 일차 / 동행자용
//  · 예약번호·개인 메모·바우처는 기본 제외 (동행자용은 항상 제외)
//  · 긴 한글 주소 줄바꿈, 현지 시각(WITA) 표시, 갱신 시각·버전 기재
//  · A/B 대안 중 채택안만 출력
//  · 지도 타일이 실패해도 인쇄 가능 (지도 이미지 없이 텍스트만 사용)

import { APP_VERSION, SCHEMA_VERSION, CATS, LEG_MODES } from './schema.js';
import {
  computeItinerary, formatDateKo, formatMonthDay, formatTimeWithDay, formatDuration,
  formatDistance, formatDateTimeInTz, nowInTz, tzAbbr, addDays, effectiveDurationMin, travelModeForLegMode,
} from './time.js';
import { computeSettlement } from './store.js';
import { buildOrderDiagram, googleMapsSearchUrl, googleMapsDirectionsUrl } from './map.js';

export const escHtml = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const nl2br = (s) => escHtml(s).replace(/\r?\n/g, '<br>');
const esc = escHtml;

export function safeFilename(s) {
  return String(s || 'trip').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'trip';
}

// ---------- 다운로드 도우미 ----------

export function downloadFile(filename, content, mime = 'application/json;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 4000);
}

export async function copyText(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

// ---------- 일정표 인쇄 HTML ----------

export function collectPrintModel(store, { mode = 'all', dayId = null, includeMemos = false, includeBookingRef = false } = {}) {
  const trip = store.getTrip();
  const companion = mode === 'companion';
  const memoOn = companion ? false : !!includeMemos;
  const refOn = companion ? false : !!includeBookingRef;
  let days = store.getDays();
  if (mode === 'day') days = days.filter((d) => d.id === dayId);
  const sections = [];
  for (const day of days) {
    const variant = day.variants.find((v) => v.id === day.adoptedVariantId) || day.variants[0];
    const items = variant ? store.getVariantItems(day.id, variant.id) : [];
    const stops = items.filter((x) => x.type !== 'note');
    const notes = items.filter((x) => x.type === 'note');
    const rows = computeItinerary(stops, store.legLookup());
    if (companion && rows.length === 0) continue;
    sections.push({
      day, variant, rows, notes,
    });
  }
  return { trip, companion, memoOn, refOn, sections, mode, generatedAt: new Date() };
}

export function buildPrintHTML(store, opts = {}) {
  const model = collectPrintModel(store, opts);
  const { trip, companion, memoOn, refOn, sections } = model;
  const localTz = trip.localTz || 'Asia/Makassar';
  const homeTz = trip.homeTz || 'Asia/Seoul';
  const localAbbr = tzAbbr(localTz);
  const genLocal = nowInTz(localTz, model.generatedAt);
  const genHome = nowInTz(homeTz, model.generatedAt);
  const updatedText = formatDateTimeInTz(trip.updatedAt, localTz, true);
  const scopeLabel = opts.mode === 'day' ? '현재 일차' : companion ? '동행자용' : '전체';

  const parts = [];
  parts.push('<article class="print-doc">');
  parts.push(`<header class="print-head">
    <div class="print-kicker">대위의 공유 여행 플래너 · 일정표 · ${escHtml(scopeLabel)}${companion ? ' · 예약번호·개인 메모 제외' : ''}</div>
    <h1 class="print-title">${escHtml(trip.title || '여행')}</h1>
    <div class="print-meta">${escHtml(trip.startDate || '')} ~ ${escHtml(trip.endDate || '')} · 현지 ${escHtml(localAbbr)}(${escHtml(localTz)}) / 한국 ${escHtml(tzAbbr(homeTz))}(${escHtml(homeTz)})</div>
    ${trip.endDateStatus ? `<div class="print-meta print-warn">귀국일: ${escHtml(trip.endDateStatus)}</div>` : ''}
    <div class="print-meta">일정 갱신 ${escHtml(updatedText)} · 데이터 버전 ${escHtml(SCHEMA_VERSION)} · 출력 ${escHtml(genLocal.date + ' ' + genLocal.time)} ${escHtml(localAbbr)} (한국 ${escHtml(genHome.date + ' ' + genHome.time)} KST) · 채택안만 출력</div>
  </header>`);

  if (!sections.length) {
    parts.push('<p class="print-empty">출력할 일정이 없습니다.</p>');
  }

  for (const sec of sections) {
    const { day, variant, rows, notes } = sec;
    parts.push('<section class="print-day">');
    parts.push(`<h2 class="print-day-title">Day ${escHtml(day.dayNum)} · ${escHtml(formatDateKo(day.date))}${day.label ? ` · ${escHtml(day.label)}` : ''}</h2>`);
    if (!rows.length && !notes.length) {
      parts.push('<p class="print-empty">미입력</p>');
    }
    if (rows.length) {
      parts.push('<ol class="print-stops">');
      for (const r of rows) {
        const s = r.stop;
        const cat = CATS[s.cat] || CATS.etc;
        const modeInfo = LEG_MODES[r.leg?.mode || 'car'] || LEG_MODES.car;
        const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
        const arriveP = r.arriveMin != null ? formatTimeWithDay(r.arriveMin) : null;
        const travelText = r.index === 0 ? '' : r.travelUnknown ? '이동시간 미확인' : (r.travelMin === 0 ? '이동 없음' : formatDuration(r.travelMin));
        parts.push('<li class="print-stop">');
        parts.push(`<div class="print-stop-head">
          <span class="print-num" style="background:${cat.color}">${r.number}</span>
          <span class="print-stop-title">${escHtml(s.title)}</span>
          ${s.fixed ? '<span class="print-tag print-tag-fixed">고정</span>' : ''}
          ${cat ? `<span class="print-tag">${escHtml(cat.label)}</span>` : ''}
          ${s.duplicateFlag ? `<span class="print-tag print-tag-warn">${escHtml(s.duplicateFlag)}</span>` : ''}
        </div>`);
        const timeBits = [];
        if (startP) timeBits.push(`시작 ${startP.text}${startP.suffix ? ` ${startP.suffix}` : ''} ${localAbbr}`);
        else timeBits.push('시작 시각 미정');
        if (s.durationMin != null) timeBits.push(`체류 ${formatDuration(effectiveDurationMin(s))}`);
        if (arriveP) timeBits.push(`도착 예상 ${arriveP.text}${arriveP.suffix ? ` ${arriveP.suffix}` : ''}`);
        else if (r.startMin != null) timeBits.push('도착 예상 미확인(이동시간)');
        if (r.conflict && (r.conflict.type === 'delay' || r.conflict.type === 'tight')) timeBits.push(`⚠ ${r.conflict.message}`);
        parts.push(`<div class="print-stop-time">${escHtml(timeBits.join(' · '))}</div>`);
        if (r.index > 0) {
          const bits = [`이동 ${modeInfo.label}`, travelText];
          if (r.straightM != null) bits.push(`직선 ${formatDistance(r.straightM)}`);
          if (r.leg && (r.leg.source === 'osrm-driving' || r.leg.source === 'google-directions')) bits.push(`도로 ${formatDistance(r.leg.roadDistanceM)} (경로 조회)`);
          parts.push(`<div class="print-stop-leg">↳ ${escHtml(bits.join(' · '))}${r.stop.startTime ? '' : ''}</div>`);
        }
        if (s.address) parts.push(`<div class="print-addr">주소: ${nl2br(s.address)}</div>`);
        if (s.hoursNote) parts.push(`<div class="print-line">영업시간 참고: ${escHtml(s.hoursNote)}</div>`);
        if (s.aiHighlights) parts.push(`<div class="print-line">특색(AI 조사 · 방문 전 재확인): ${nl2br(s.aiHighlights)}</div>`);
        const vendorBits = [];
        if (s.bookingStatus) vendorBits.push(`예약 상태: ${s.bookingStatus}`);
        if (s.vendorContact) vendorBits.push(`현지 연락처: ${s.vendorContact}`);
        if (s.whatsappUrl) vendorBits.push(`왓츠앱: ${s.whatsappUrl}`);
        if (s.klookUrl) vendorBits.push(`클룩: ${s.klookUrl}`);
        if (vendorBits.length) parts.push(`<div class="print-line print-vendor">${escHtml(vendorBits.join(' · '))}</div>`);
        if (s.lat != null && s.lng != null) parts.push(`<div class="print-coords">좌표: ${s.lat}, ${s.lng}</div>`);
        if (memoOn && s.memo) parts.push(`<div class="print-memo">메모: ${nl2br(s.memo)}</div>`);
        if (refOn && s.bookingRef) parts.push(`<div class="print-ref">예약번호(개인용): ${escHtml(s.bookingRef)}</div>`);
        parts.push('</li>');
      }
      parts.push('</ol>');
    }
    if (memoOn && notes.length) {
      parts.push('<div class="print-notes">');
      for (const n of notes) parts.push(`<div class="print-note-item">메모: ${nl2br(n.text)}</div>`);
      parts.push('</div>');
    }
    parts.push('</section>');
  }
  parts.push(`<footer class="print-foot">
    <div>이 일정표는 대위의 공유 여행 플래너(Phase 1)에서 오프라인으로 생성했습니다. 채택안만 출력되며, 예약번호·개인 메모·바우처·경비는 ${companion || (!memoOn && !refOn) ? '제외' : '선택 포함'}되었습니다.</div>
    <div>지도·검색 결과에는 특색·사진·영업시간이 포함되지 않으며, 영업시간·셔틀 조건·귀국일은 예약 바우처로 최종 대조가 필요합니다.</div>
  </footer>`);
  parts.push('</article>');
  return parts.join('\n');
}

// ---------- v1.6.0: 동행자용 단일 HTML 일정표 ----------
// 외부 CSS/JS/이미지 의존성이 없는 파일 1개. 일차 탭은 라디오+CSS 로 동작해 스크립트 없이도 열린다.
// 동행자용 PDF 와 같은 보안 기준: 예약번호·개인 메모·메모 항목·바우처·사진·현지 개인 연락처는 구조적으로 제외.

function companionSourceLabel(leg) {
  if (!leg || !leg.source) return '';
  if (leg.mode === 'flight') return '항공 · 직접 입력';
  if (leg.source === 'google-directions') return 'Google 길찾기';
  if (leg.source === 'osrm-driving') return '차량 경로(OSRM)';
  if (leg.source === 'straight-walk') return '직선 추정';
  if (leg.source === 'manual') return '직접 입력';
  return '';
}

function companionDiagramForDay(day, rows) {
  const stops = rows.map((r) => {
    const s = r.stop;
    const cat = CATS[s.cat] || CATS.etc;
    const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
    return {
      id: s.id, number: r.number, title: s.title, catLabel: cat.label, catColor: cat.color,
      timeText: startP ? startP.text : '시각 미정', fixed: !!s.fixed, conflict: '',
    };
  });
  const legs = rows.map((r, i) => {
    if (i === 0) return null;
    const prev = rows[i - 1];
    const modeInfo = LEG_MODES[r.leg?.mode || 'car'] || LEG_MODES.car;
    return {
      fromNumber: prev.number,
      icon: modeInfo.icon,
      straightText: r.straightM != null ? formatDistance(r.straightM) : '',
      travelText: r.travelUnknown ? '이동시간 미확인' : (r.travelMin === 0 ? '이동 없음' : formatDuration(r.travelMin)),
      modeLabel: modeInfo.label,
      solid: r.leg && (r.leg.source === 'google-directions' || r.leg.source === 'osrm-driving') && Array.isArray(r.leg.geometry) && r.leg.geometry.length > 1,
      flight: r.leg?.mode === 'flight',
    };
  }).filter(Boolean);
  return buildOrderDiagram({ stops, legs, title: `Day ${day.dayNum} 오프라인 순서도` });
}

function buildCompanionCss(dayCount) {
  const tabRules = [];
  for (let i = 0; i < dayCount; i += 1) {
    tabRules.push(`#tp-tab-${i}:checked ~ .tabs label[for="tp-tab-${i}"] { background: #0f766e; color: #fff; border-color: #0f766e; }`);
    tabRules.push(`#tp-tab-${i}:checked ~ .days #tp-day-${i} { display: block; }`);
  }
  return `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; background: #f5f7f7; color: #172222; line-height: 1.5; -webkit-text-size-adjust: 100%; }
.hero, .tabs, .days, footer { max-width: 760px; margin: 0 auto; }
.hero { padding: 18px 16px 8px; }
.kicker { font-size: 12px; font-weight: 800; color: #0f766e; letter-spacing: .02em; }
h1 { font-size: 22px; margin: 4px 0 6px; letter-spacing: -.02em; }
.meta { font-size: 12.5px; color: #5b6b6b; }
.notice { margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: #e6f4f1; color: #144a44; font-size: 13px; }
.tabsel { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
.tabs { display: flex; gap: 6px; overflow-x: auto; padding: 10px 16px 8px; position: sticky; top: 0; background: rgba(245, 247, 247, .95); z-index: 5; }
.tabs label { flex: 0 0 auto; padding: 8px 11px; border: 1px solid #c8d4d2; border-radius: 999px; background: #fff; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.days { padding: 0 16px; }
.day { display: none; padding-bottom: 12px; }
.day h2 { font-size: 17px; margin: 8px 0 6px; }
.diagram { background: #fff; border: 1px solid #dde5e4; border-radius: 12px; padding: 8px; margin-bottom: 10px; overflow-x: auto; }
.tp-diagram-svg { width: 100%; height: auto; max-width: 560px; display: block; color: #172222; }
.stop { background: #fff; border: 1px solid #dde5e4; border-radius: 12px; padding: 11px 12px; margin-bottom: 8px; }
.stop-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.num { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 999px; color: #fff; font-size: 12px; font-weight: 800; }
.stop-title { font-weight: 800; font-size: 15.5px; }
.tag { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: #eef2f2; color: #4b5c5c; font-weight: 700; }
.tag-fixed { background: #e0ecff; color: #1d4ed8; }
.stop-time { font-size: 13px; color: #3f5252; margin-top: 3px; }
.stop-leg { font-size: 12.5px; color: #566868; margin-top: 3px; }
.addr-row { display: flex; align-items: flex-start; gap: 8px; margin-top: 5px; font-size: 13px; }
.addr { flex: 1; white-space: pre-line; user-select: all; -webkit-user-select: all; }
.copy { flex: 0 0 auto; border: 1px solid #c8d4d2; background: #fff; color: #0f766e; border-radius: 8px; padding: 4px 8px; font-size: 12px; font-weight: 700; cursor: pointer; }
.links { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 7px; }
.links a { display: inline-block; padding: 6px 10px; border-radius: 8px; background: #0f766e; color: #fff; text-decoration: none; font-size: 12.5px; font-weight: 700; }
.links a + a { background: #1d4ed8; }
.attribution { font-size: 11px; color: #6b7c7c; margin-top: 8px; }
footer { padding: 10px 16px 28px; font-size: 11.5px; color: #5b6b6b; }
${tabRules.join('\n')}
@media (prefers-color-scheme: dark) {
  body { background: #0f1717; color: #e6eeee; }
  .meta, .stop-time, .stop-leg, .attribution, footer { color: #a9b9b9; }
  .notice { background: #12302c; color: #c9efe8; }
  .tabs { background: rgba(15, 23, 23, .95); }
  .tabs label, .stop, .diagram { background: #172222; border-color: #2c3d3d; color: #e6eeee; }
  .tag { background: #243333; color: #c2d2d2; }
  .tag-fixed { background: #1b2f55; color: #bcd4ff; }
  .copy { background: #172222; color: #7ed9cc; border-color: #2c3d3d; }
}
`;
}

export function buildCompanionHtml(store, { generatedAt = new Date() } = {}) {
  const model = collectPrintModel(store, { mode: 'companion' });
  const { trip, sections } = model;
  const localTz = trip.localTz || 'Asia/Makassar';
  const homeTz = trip.homeTz || 'Asia/Seoul';
  const localAbbr = tzAbbr(localTz);
  const genLocal = nowInTz(localTz, generatedAt);
  const updatedText = formatDateTimeInTz(trip.updatedAt, localTz, true);

  const radios = [];
  const tabs = [];
  const dayBlocks = [];
  sections.forEach((sec, idx) => {
    const { day, rows } = sec;
    radios.push(`<input class="tabsel" type="radio" name="tp-day" id="tp-tab-${idx}"${idx === 0 ? ' checked' : ''}>`);
    tabs.push(`<label for="tp-tab-${idx}">Day ${esc(day.dayNum)} · ${esc(formatDateKo(day.date))}</label>`);
    const stopHtml = [];
    rows.forEach((r, i) => {
      const s = r.stop;
      const cat = CATS[s.cat] || CATS.etc;
      const modeInfo = LEG_MODES[r.leg?.mode || 'car'] || LEG_MODES.car;
      const startP = r.plannedStartMin != null ? formatTimeWithDay(r.plannedStartMin) : null;
      const endP = r.arriveMin != null ? formatTimeWithDay(r.arriveMin) : null;
      const timeBits = [];
      timeBits.push(startP ? `시작 ${startP.text}${startP.suffix ? ` ${startP.suffix}` : ''} ${localAbbr}` : '시작 시각 미정');
      if (endP) timeBits.push(`종료 ${endP.text}${endP.suffix ? ` ${endP.suffix}` : ''}`);
      timeBits.push(`체류 ${formatDuration(effectiveDurationMin(s))}`);
      let legHtml = '';
      if (i > 0) {
        const src = companionSourceLabel(r.leg);
        let t = r.travelUnknown ? `이동 ${modeInfo.label} · 이동시간 미확인` : (r.travelMin === 0 ? '이동 없음' : `${modeInfo.icon} ${modeInfo.label} ${formatDuration(r.travelMin)}${src ? ` (${src})` : ''}`);
        if (r.straightM != null) t += ` · 직선 ${formatDistance(r.straightM)}`;
        legHtml = `<div class="stop-leg">↳ ${esc(t)}</div>`;
      }
      const hasCoord = Number.isFinite(s.lat) && Number.isFinite(s.lng);
      const mapUrl = hasCoord ? googleMapsSearchUrl(s.lat, s.lng, s.title) : (s.address ? googleMapsSearchUrl(null, null, `${s.title} ${s.address}`) : '');
      let dirUrl = '';
      if (hasCoord && r.leg?.mode !== 'flight') {
        const prev = i > 0 ? rows[i - 1].stop : null;
        const from = prev && Number.isFinite(prev.lat) && Number.isFinite(prev.lng) ? { lat: prev.lat, lng: prev.lng } : null;
        dirUrl = googleMapsDirectionsUrl({ lat: s.lat, lng: s.lng, address: s.address, title: s.title }, from, travelModeForLegMode(r.leg?.mode || 'car'));
      }
      const links = [];
      if (mapUrl) links.push(`<a href="${esc(mapUrl)}" target="_blank" rel="noopener">🗺 Google 지도에서 보기</a>`);
      if (dirUrl) links.push(`<a href="${esc(dirUrl)}" target="_blank" rel="noopener">🧭 길찾기</a>`);
      stopHtml.push(`
        <article class="stop">
          <div class="stop-head">
            <span class="num" style="background:${cat.color}">${r.number}</span>
            <span class="stop-title">${esc(s.title)}</span>
            ${s.fixed ? '<span class="tag tag-fixed">🔒 고정</span>' : ''}
            <span class="tag">${esc(cat.label)}</span>
          </div>
          <div class="stop-time">${esc(timeBits.join(' · '))}</div>
          ${legHtml}
          ${s.address ? `<div class="addr-row"><span class="addr">${esc(s.address)}</span><button class="copy" type="button" data-copy="${esc(s.address)}">주소 복사</button></div>` : ''}
          ${links.length ? `<div class="links">${links.join('')}</div>` : ''}
        </article>`);
    });
    if (!stopHtml.length) stopHtml.push('<p class="stop-time">아직 정해진 장소가 없어요.</p>');
    const diagram = rows.length ? `<div class="diagram">${companionDiagramForDay(day, rows)}</div>` : '';
    dayBlocks.push(`
      <section class="day" id="tp-day-${idx}" aria-label="Day ${esc(day.dayNum)}">
        <h2>Day ${esc(day.dayNum)} · ${esc(formatDateKo(day.date))}${day.label ? ` · ${esc(day.label)}` : ''}</h2>
        ${diagram}
        ${stopHtml.join('')}
      </section>`);
  });

  const bodyInner = sections.length
    ? `${radios.join('\n')}\n<nav class="tabs" aria-label="일차 선택">${tabs.join('')}</nav>\n<main class="days">${dayBlocks.join('\n')}</main>`
    : '<main class="days"><p class="stop-time" style="padding:16px">표시할 일정이 없습니다.</p></main>';

  const script = `<script>
(function () {
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-copy]') : null;
    if (!b) return;
    var text = b.getAttribute('data-copy') || '';
    if (!text) return;
    var done = function () { var t = b.textContent; b.textContent = '복사됨'; setTimeout(function () { b.textContent = t; }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () {}); return; }
    var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (err) {}
    ta.remove();
  });
})();
</script>`;

  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(trip.title || '여행')} · 동행자용 일정표</title>
<style>${buildCompanionCss(sections.length)}</style>
</head>
<body>
<header class="hero">
  <div class="kicker">대위의 공유 여행 플래너 · 동행자용 일정표</div>
  <h1>${esc(trip.title || '여행')}</h1>
  <div class="meta">${esc(trip.startDate || '')} ~ ${esc(trip.endDate || '')} · 현지 ${esc(localAbbr)}(${esc(localTz)}) / 한국 ${esc(tzAbbr(homeTz))}(${esc(homeTz)})</div>
  <div class="meta">일정 갱신 ${esc(updatedText)} · 데이터 버전 ${esc(SCHEMA_VERSION)} · 생성 ${esc(genLocal.date + ' ' + genLocal.time)} ${esc(localAbbr)} · 채택안만</div>
  <div class="notice">🔓 이 파일은 <strong>받은 사람 누구나 열람·전달</strong>할 수 있어요. 비밀번호·앱 설치 없이 브라우저에서 바로 열리고, 인터넷 없이도 화면은 열립니다(지도 링크만 온라인).<br>예약번호·개인 메모·바우처·사진·현지 개인 연락처는 들어 있지 않아요.</div>
</header>
${bodyInner}
<footer>
  <div>대위의 공유 여행 플래너 v${esc(APP_VERSION)} 이 오프라인에서 생성한 동행자용 단일 HTML 일정표입니다. A/B 대안 중 채택안만 담았습니다.</div>
  <div class="attribution">지도 링크는 Google Maps 로 열리며 온라인 연결이 필요합니다. 영업시간·셔틀 조건은 방문 전에 다시 확인해 주세요.</div>
</footer>
${script}
</body>
</html>
`;
  return html;
}

// ---------- v1.6.0: Web Share API 공유(파일) + 다운로드 폴백 ----------

export function makeHtmlFile(html, filename, FileCtor) {
  const F = FileCtor || (typeof File !== 'undefined' ? File : null);
  if (!F) return null;
  try { return new F([html], filename, { type: 'text/html' }); } catch (e) { return null; }
}

export function canShareHtmlFile(nav, file) {
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function' || !file) return false;
  try { return !!nav.canShare({ files: [file] }); } catch (e) { return false; }
}

export async function shareHtmlFile({ html, filename, title = '', text = '', nav, download = downloadFile, FileCtor } = {}) {
  const file = makeHtmlFile(html, filename, FileCtor);
  if (file && canShareHtmlFile(nav, file)) {
    try {
      await nav.share({ files: [file], title, text });
      return { ok: true, via: 'share' };
    } catch (e) {
      if (e && e.name === 'AbortError') return { ok: false, via: 'cancelled', cancelled: true };
      download(filename, html, 'text/html;charset=utf-8');
      return { ok: true, via: 'download', shareError: e && e.message ? e.message : String(e) };
    }
  }
  download(filename, html, 'text/html;charset=utf-8');
  return { ok: true, via: 'download' };
}

// ---------- .ics 캘린더 (채택안만) ----------

function icsEscape(s) {
  return String(s == null ? '' : s)
    .replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;').replace(/,/g, '\\,');
}

function icsFold(line) {
  // RFC 5545: 75 octets 기준 접기 (간단히 문자 수 기준으로 구현)
  const out = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

function icsDateTime(dateStr, minutes) {
  const dayShift = Math.floor(minutes / 1440);
  const d = addDays(dateStr, dayShift);
  const m = ((minutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${d.replace(/-/g, '')}T${hh}${mm}00`;
}

function icsUtcNow(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

export function buildICS(store, { includeMemos = false, now = new Date() } = {}) {
  const trip = store.getTrip();
  const tzid = trip.localTz || 'Asia/Makassar';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shared Trip Planner PWA//Phase1//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(trip.title || '여행 일정')}`,
    `X-WR-TIMEZONE:${tzid}`,
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:WITA',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
  let count = 0;
  let skipped = 0;
  for (const day of store.getDays()) {
    const variant = day.variants.find((v) => v.id === day.adoptedVariantId) || day.variants[0];
    if (!variant) continue;
    const stops = store.getVariantStops(day.id, variant.id);
    const rows = computeItinerary(stops, store.legLookup());
    for (const r of rows) {
      const s = r.stop;
      if (r.plannedStartMin == null) { skipped += 1; continue; }
      const dur = effectiveDurationMin(s) > 0 ? effectiveDurationMin(s) : 30;
      const startStr = icsDateTime(day.date, r.plannedStartMin);
      const endStr = icsDateTime(day.date, r.plannedStartMin + dur);
      const descParts = [];
      if (s.address) descParts.push(s.address);
      if (s.aiHighlights) descParts.push(`특색(재확인): ${s.aiHighlights}`);
      if (s.bookingStatus) descParts.push(`예약 상태: ${s.bookingStatus}`);
      if (includeMemos && s.memo) descParts.push(`메모: ${s.memo}`);
      descParts.push('채택안 기준 · 대위의 공유 여행 플래너');
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${icsEscape(s.id)}@trip-planner-pwa`);
      lines.push(`DTSTAMP:${icsUtcNow(now)}`);
      lines.push(`DTSTART;TZID=${tzid}:${startStr}`);
      lines.push(`DTEND;TZID=${tzid}:${endStr}`);
      lines.push(icsFold(`SUMMARY:${icsEscape(`${r.number}. ${s.title}${s.fixed ? ' (고정)' : ''}`)}`));
      if (s.address) lines.push(icsFold(`LOCATION:${icsEscape(s.address)}`));
      lines.push(icsFold(`DESCRIPTION:${icsEscape(descParts.join('\n'))}`));
      lines.push('END:VEVENT');
      count += 1;
    }
  }
  lines.push('END:VCALENDAR');
  return { ics: lines.map(icsFold).join('\r\n') + '\r\n', count, skipped };
}

// ---------- 가계부 CSV (UTF-8 BOM) ----------

function csvCell(v) {
  const s = String(v == null ? '' : v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildExpenseCSV(store) {
  const trip = store.getTrip();
  const header = ['날짜', '항목', '분류', '통화', '금액', '결제자', '참여자(분담 가중치)', '적용환율(KRW)', '환율 기준일', '원화환산', '반올림 규칙', '선결제', '환불', '송금완료'];
  const rows = [header];
  for (const e of [...store.state.expenses].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    const krw = Math.round((Number(e.amount) || 0) * (Number(e.rateToKRW) || 0));
    rows.push([
      e.date || '', e.title || '', e.category || '', e.currency || '', e.amount ?? '',
      store.memberLabel(e.payerId),
      (e.splits || []).map((s) => `${store.memberLabel(s.personId)}(${s.share})`).join(' / '),
      e.rateToKRW ?? '', e.rateAsOf || '', krw, e.roundingRule || '',
      e.settlement?.prepaid ? 'Y' : 'N', e.settlement?.refunded ? 'Y' : 'N', e.settlement?.transferred ? 'Y' : 'N',
    ]);
  }
  // 정산 요약 블록
  const st = computeSettlement(store.state.expenses, trip.members || []);
  rows.push([]);
  rows.push(['정산 요약(원화)']);
  rows.push(['사람', '결제', '분담', '차액(받을+/줄-)']);
  for (const r of st.rows) rows.push([store.memberLabel(r.personId), r.paidKRW, r.shareKRW, r.netKRW]);
  rows.push([]);
  rows.push(['정산 이체']);
  rows.push(['보낼 사람', '받을 사람', '금액(KRW)']);
  for (const t of st.transfers) rows.push([store.memberLabel(t.from), store.memberLabel(t.to), t.amountKRW]);
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------- 파일 이름 도우미 ----------

export function stampForFile(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

export function exportFilename(store, kind, ext) {
  const trip = store.getTrip();
  return `${safeFilename(trip?.title || 'trip')}_${kind}_${stampForFile()}.${ext}`;
}

export { formatMonthDay };
