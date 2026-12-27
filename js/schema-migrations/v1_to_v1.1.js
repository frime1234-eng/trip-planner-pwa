// js/schema-migrations/v1_to_v1.1.js
// v1.0 백업(schema: "trip-planner-v1", 전체 JSON 1덩어리) → v1.1 항목별 문서 변환
//
// 변환 규칙 (DEV_PLAN v1.1 §8.1)
//  - 대안 없는 Day → A안 1개 생성, stops[].order → 항목 revision 1 · updatedBy "legacy"
//  - stops 쌍 → legs 분리 (인접 구간, 미확인 상태)
//  - 문자열 members → personId 목록 (m1..)
//  - votes 숫자 → legacyVotes 로 보존 (누가 투표했는지 알 수 없으므로 재투표 전까지 참고값)
//  - 메모 항목은 type:'note' 로 유지 (번호·거리 계산 제외)

import { SCHEMA_VERSION } from '../schema.js';

const LEGACY_AT = '2026-01-01T00:00:00+09:00';

function mapCat(c) {
  const k = String(c || '').toLowerCase();
  if (['stay', 'spot', 'activity', 'food', 'move', 'etc'].includes(k)) return k;
  if (['숙소', 'hotel'].includes(k)) return 'stay';
  if (['관광', 'sight', 'tour'].includes(k)) return 'spot';
  if (['체험'].includes(k)) return 'activity';
  if (['식당', 'food', 'restaurant'].includes(k)) return 'food';
  if (['이동', 'transport'].includes(k)) return 'move';
  return 'etc';
}

export function isLegacyV1(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.schemaVersion === SCHEMA_VERSION) return false;
  return doc.schema === 'trip-planner-v1' || doc.schemaVersion === 'trip-planner-v1' || (!doc.schemaVersion && Array.isArray(doc.days));
}

export function migrateV1ToV11(legacy) {
  const src = legacy && typeof legacy === 'object' ? legacy : {};
  const tripIn = src.trip || src.meta || {};
  const rawMembers = tripIn.members || src.members || [];
  const members = rawMembers.map((m, i) => {
    if (typeof m === 'string') return { personId: `m${i + 1}`, label: m, role: i === 0 ? 'owner' : 'editor' };
    return {
      personId: m.personId || `m${i + 1}`,
      label: m.label || `멤버 ${i + 1}`,
      role: m.role || (i === 0 ? 'owner' : 'editor'),
    };
  });
  if (!members.length) {
    members.push({ personId: 'm1', label: '멤버 1', role: 'owner' }, { personId: 'm2', label: '멤버 2', role: 'editor' });
  }

  const tripId = src.tripId || tripIn.tripId || 'trip_legacy_001';
  const daysIn = Array.isArray(src.days) ? src.days : [];
  const stopsIn = Array.isArray(src.stops) ? src.stops : [];
  const legs = [];
  const stops = [];
  const days = [];
  const wishlist = [];
  const votes = [];

  // stops가 day 안에 중첩된 경우도 지원
  const flatStops = [];
  daysIn.forEach((d, di) => {
    if (Array.isArray(d.stops)) {
      d.stops.forEach((s) => flatStops.push({ ...s, dayId: s.dayId || d.id || `day_${di + 1}`, variantId: s.variantId || null }));
    }
  });
  flatStops.forEach((s) => stopsIn.push(s));

  daysIn.forEach((d, di) => {
    const dayId = d.id || `day_${di + 1}`;
    const dayNum = d.dayNum || di + 1;
    const variantId = d.adoptedVariantId || `var_${dayNum}a`;
    const dayStops = stopsIn
      .filter((s) => (s.dayId || dayId) === dayId && (s.type || 'stop') === 'stop')
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const dayNotes = stopsIn.filter((s) => (s.dayId || dayId) === dayId && s.type === 'note');

    let order = 0;
    let prevStop = null;
    dayStops.forEach((s, si) => {
      order += 1;
      const id = s.id || `stop_${dayNum}_${si + 1}`;
      const st = {
        id,
        type: 'stop',
        revision: 1,
        updatedBy: 'legacy',
        updatedAt: LEGACY_AT,
        dayId,
        variantId,
        order,
        title: s.title || s.name || '이름 없는 장소',
        cat: mapCat(s.cat || s.category),
        fixed: !!s.fixed,
        startTime: s.startTime || s.time || '',
        durationMin: Number.isFinite(Number(s.durationMin)) ? Number(s.durationMin) : 30,
        bufferMin: Number.isFinite(Number(s.bufferMin)) ? Number(s.bufferMin) : 10,
        lat: Number.isFinite(Number(s.lat)) && s.lat !== null && s.lat !== '' ? Number(s.lat) : null,
        lng: Number.isFinite(Number(s.lng)) && s.lng !== null && s.lng !== '' ? Number(s.lng) : null,
        address: s.address || '',
        bookingRef: s.bookingRef || '',
        memo: s.memo || s.note || '',
        photoIds: Array.isArray(s.photoIds) ? s.photoIds : [],
        vendorContact: s.vendorContact || '',
        whatsappUrl: s.whatsappUrl || '',
        klookUrl: s.klookUrl || '',
        bookingStatus: s.bookingStatus || '',
        aiHighlights: s.aiHighlights || '',
        hoursNote: s.hoursNote || '',
        planB: s.planB && typeof s.planB === 'object' ? s.planB : { title: '', lat: null, lng: null, memo: '' },
      };
      stops.push(st);
      if (prevStop) {
        legs.push({
          id: `leg_${prevStop.id}_${id}`,
          revision: 1,
          updatedBy: 'legacy',
          updatedAt: LEGACY_AT,
          dayId,
          variantId,
          fromStopId: prevStop.id,
          toStopId: id,
          mode: s.mode || 'car',
          durationMin: null,
          roadDistanceM: null,
          source: null,
          status: '미확인',
          geometry: null,
          computedAt: null,
        });
      }
      prevStop = st;
    });

    dayNotes.forEach((n, ni) => {
      order += 1;
      stops.push({
        id: n.id || `note_${dayNum}_${ni + 1}`,
        type: 'note',
        revision: 1,
        updatedBy: 'legacy',
        updatedAt: LEGACY_AT,
        dayId,
        variantId,
        order,
        text: n.text || n.memo || '',
      });
    });

    days.push({
      id: dayId,
      revision: 1,
      updatedBy: 'legacy',
      updatedAt: LEGACY_AT,
      dayNum,
      date: d.date || '',
      label: d.label || d.title || '',
      adoptedVariantId: variantId,
      variants: [{ id: variantId, name: d.variantName || 'A안' }],
    });
  });

  const wishSrc = Array.isArray(src.wishlist) ? src.wishlist : Array.isArray(src.candidates) ? src.candidates : [];
  wishSrc.forEach((w, i) => {
    const item = {
      id: w.id || `w_${i + 1}`,
      revision: 1,
      updatedBy: 'legacy',
      updatedAt: LEGACY_AT,
      title: w.title || w.name || '후보',
      cat: mapCat(w.cat),
      lat: Number.isFinite(Number(w.lat)) && w.lat !== null && w.lat !== '' ? Number(w.lat) : null,
      lng: Number.isFinite(Number(w.lng)) && w.lng !== null && w.lng !== '' ? Number(w.lng) : null,
      memo: w.memo || '',
    };
    if (typeof w.votes === 'number') item.legacyVotes = w.votes;
    wishlist.push(item);
  });

  // votes: {candidateId, personId} 배열이 이미 있으면 유지
  if (Array.isArray(src.votes)) {
    src.votes.forEach((v, i) => {
      if (v && v.candidateId && v.personId) votes.push({ id: `${v.candidateId}__${v.personId}`, candidateId: v.candidateId, personId: v.personId, at: v.at || LEGACY_AT, revision: 1, updatedBy: 'legacy', updatedAt: LEGACY_AT });
    });
  }

  const rates = Array.isArray(tripIn.currencyRates) && tripIn.currencyRates.length
    ? tripIn.currencyRates
    : [
        { cur: 'KRW', toKRW: 1, asOf: '', source: '기준' },
        { cur: 'IDR', toKRW: 0.088, asOf: '', source: '예시값 — 사용 전 수정' },
      ];

  return {
    schemaVersion: SCHEMA_VERSION,
    tripId,
    revision: 1,
    updatedAt: LEGACY_AT,
    migratedFrom: 'trip-planner-v1',
    trip: {
      title: tripIn.title || src.title || '가져온 여행',
      startDate: tripIn.startDate || '',
      endDate: tripIn.endDate || '',
      endDateStatus: tripIn.endDateStatus || '미확인',
      returnDateStatus: tripIn.returnDateStatus || '',
      homeTz: tripIn.homeTz || 'Asia/Seoul',
      localTz: tripIn.localTz || 'Asia/Makassar',
      members,
      currencyRates: rates,
    },
    days,
    stops,
    legs,
    wishlist,
    votes,
    vouchers: [],
    assignments: Array.isArray(src.assignments) ? src.assignments : [],
    checklist: Array.isArray(src.checklist) ? src.checklist.map((c, i) => ({ id: c.id || `c_${i + 1}`, group: c.group || '짐', text: c.text || '', done: !!c.done, doneBy: c.doneBy || null, revision: 1, updatedBy: 'legacy', updatedAt: LEGACY_AT })) : [],
    expenses: Array.isArray(src.expenses) ? src.expenses : [],
    auditLog: [{ id: 'chg_migrate_v1', entityType: 'trip', entityId: tripId, change: 'migrate', by: 'legacy', at: LEGACY_AT, summary: 'v1.0 백업을 v1.1로 변환' }],
    photos: [],
  };
}
