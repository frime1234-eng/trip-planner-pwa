// js/ai-patch.js — AI JSON 스냅샷 내보내기 · 패치 검증 · diff 미리보기 · 적용
//
// 원칙 (DEV_PLAN v1.1 §8.6)
//  1. AI 응답은 전체 교체가 아니라 "변경 목록(patch)"만 받는다.
//  2. schemaVersion · tripId · baseRevision 을 확인하고, 현재보다 오래된 응답은 거부한다.
//  3. 누락된 필드는 삭제로 해석하지 않는다 (삭제는 오직 patch.delete 에 명시된 id만).
//  4. 존재하지 않는 id, 잘못된 좌표·시각, 허용 범위 밖 결제·권한·바우처 변경은 거부한다.
//  5. 승인 전 diff(추가/수정/삭제)를 보여 주고, 사용자가 확인해야만 반영한다.

import { SCHEMA_VERSION, CAT_ORDER, LEG_MODES, BOOKING_STATUS } from './schema.js';
import { isValidTime, isValidLat, isValidLng, isValidDateStr, isComputedLegSource, legDurationUsable } from './time.js';
import { applyPatchOps, defaultStopFields, defaultLegFields } from './store.js';

export const ALLOWED_TOP_KEYS = ['schemaVersion', 'tripId', 'baseRevision', 'generatedBy', 'note', 'createdAt', 'patch'];
export const PATCH_SECTIONS = ['add', 'update', 'delete'];
export const ADDABLE_ENTITIES = ['stops', 'days', 'wishlist'];
export const UPDATABLE_ENTITIES = ['stops', 'days', 'legs', 'wishlist'];
export const DELETABLE_ENTITIES = ['stops', 'wishlist'];

export const FORBIDDEN_ENTITIES = [
  'expenses', 'vouchers', 'members', 'permissions', 'roles', 'payments', 'trip',
  'currencyRates', 'assignments', 'checklist', 'votes', 'photos', 'meta', 'history', 'auditLog',
];

export const STOP_FIELDS = [
  'title', 'cat', 'fixed', 'startTime', 'endTime', 'durationMin', 'bufferMin', 'lat', 'lng', 'address',
  'memo', 'vendorContact', 'whatsappUrl', 'klookUrl', 'bookingStatus', 'aiHighlights', 'hoursNote',
  'planB', 'order', 'dayId', 'variantId',
];
export const NOTE_FIELDS = ['text', 'order', 'dayId', 'variantId'];
export const DAY_FIELDS = ['label', 'date', 'adoptedVariantId'];
export const LEG_FIELDS = ['mode', 'durationMin'];
export const WISH_FIELDS = ['title', 'cat', 'lat', 'lng', 'memo'];
// 민감·시스템 필드 — 어떤 경우에도 AI 패치로 바꿀 수 없음
export const PROTECTED_FIELDS = ['id', 'revision', 'updatedBy', 'updatedAt', 'schemaVersion', 'bookingRef', 'photoIds', 'type'];

const ID_RE = /^[A-Za-z0-9_\-.:]{2,80}$/;
const URL_RE = /^https?:\/\/\S+$/i;

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => typeof v === 'string' && v.length <= max;
const display = (v) => {
  if (v == null || v === '') return '(없음)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** AI 스냅샷(개인정보 제외) 생성 — store 인스턴스 또는 exportDoc 결과를 받는다 */
export function buildAISnapshot(storeOrDoc) {
  const doc = storeOrDoc && typeof storeOrDoc.exportDoc === 'function'
    ? storeOrDoc.exportDoc({ includeSensitive: false, includeMemos: false, includePhotos: false })
    : storeOrDoc;
  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    tripId: doc.tripId,
    baseRevision: doc.revision,
    updatedAt: doc.updatedAt,
    exportedAt: doc.exportedAt || doc.updatedAt,
    privacy: {
      bookingRefIncluded: false,
      memosIncluded: false,
      vouchersIncluded: false,
      photosIncluded: false,
      expensesIncluded: false,
    },
    instructions: '이 문서를 읽고 일정을 고칠 때는 전체 문서를 다시 쓰지 말고 patch(추가/수정/삭제 목록)만 JSON으로 답하세요. schemaVersion·tripId·baseRevision은 이 문서의 값을 그대로 넣으세요. 누락 필드는 삭제가 아니라 "변경 없음"으로 해석됩니다. 규칙: README-AI-SCHEMA.md',
    trip: {
      title: doc.trip.title,
      startDate: doc.trip.startDate,
      endDate: doc.trip.endDate,
      endDateStatus: doc.trip.endDateStatus,
      returnDateStatus: doc.trip.returnDateStatus,
      homeTz: doc.trip.homeTz,
      localTz: doc.trip.localTz,
      members: (doc.trip.members || []).map((m) => ({ personId: m.personId, label: m.label, role: m.role })),
    },
    days: doc.days,
    stops: doc.stops,
    legs: doc.legs,
    wishlist: doc.wishlist,
    votes: doc.votes,
    patchExample: {
      schemaVersion: SCHEMA_VERSION,
      tripId: doc.tripId,
      baseRevision: doc.revision,
      generatedBy: 'AI 이름(선택)',
      note: '한 줄 설명(선택)',
      patch: {
        add: {
          stops: [{
            id: 'stop_ai_001', dayId: doc.days[0]?.id || 'day_1', variantId: doc.days[0]?.adoptedVariantId || 'var_1a',
            title: '새 장소 제목', cat: 'food', startTime: '12:30', durationMin: 60, bufferMin: 10,
            lat: -8.5, lng: 115.2, address: '', memo: '', aiHighlights: '',
          }],
        },
        update: {
          stops: [{ id: doc.stops.find((s) => s.type !== 'note')?.id || 'stop_id', set: { startTime: '09:10' } }],
        },
        delete: { stops: ['삭제할_stop_id'] },
      },
    },
  };
  return snapshot;
}

/** 붙여넣은 텍스트 → 객체 */
export function parsePatchText(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '패치 JSON을 붙여넣어 주세요.', patch: null };
  let raw = text.trim();
  // 코드 블록(```json ... ```)으로 감싸 붙여넣은 경우 제거
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) raw = fence[1].trim();
  try {
    const patch = JSON.parse(raw);
    return { ok: true, error: '', patch };
  } catch (e) {
    return { ok: false, error: `JSON 문법 오류: ${e.message}`, patch: null };
  }
}

function checkUrl(v, field, errors, idLabel) {
  if (v === '' || v == null) return '';
  if (!str(v, 500) || !URL_RE.test(v)) {
    errors.push(`${idLabel}: ${field}는 http(s):// 로 시작하는 URL이어야 합니다.`);
    return '';
  }
  return v;
}

function checkLatLng(lat, lng, errors, idLabel) {
  const latOk = lat == null || isValidLat(lat);
  const lngOk = lng == null || isValidLng(lng);
  if (!latOk) errors.push(`${idLabel}: 위도(lat)가 범위를 벗어났습니다 (${display(lat)})`);
  if (!lngOk) errors.push(`${idLabel}: 경도(lng)가 범위를 벗어났습니다 (${display(lng)})`);
  if ((lat == null) !== (lng == null)) errors.push(`${idLabel}: 위도·경도는 함께 넣거나 함께 비워야 합니다.`);
  if (lat == null || lng == null) return { lat: null, lng: null };
  if (!latOk || !lngOk) return null;
  return { lat, lng };
}

function checkPlanB(planB, errors, idLabel) {
  if (planB == null) return { title: '', lat: null, lng: null, memo: '' };
  if (!isObj(planB)) { errors.push(`${idLabel}: planB는 객체여야 합니다.`); return null; }
  const out = { title: '', lat: null, lng: null, memo: '' };
  for (const k of Object.keys(planB)) {
    if (!['title', 'lat', 'lng', 'memo'].includes(k)) { errors.push(`${idLabel}: planB.${k}는 허용되지 않은 필드입니다.`); return null; }
  }
  if (planB.title != null) {
    if (!str(planB.title, 200)) { errors.push(`${idLabel}: planB.title은 200자 이하 문자열이어야 합니다.`); return null; }
    out.title = planB.title;
  }
  if (planB.memo != null) {
    if (!str(planB.memo, 1000)) { errors.push(`${idLabel}: planB.memo는 1000자 이하 문자열이어야 합니다.`); return null; }
    out.memo = planB.memo;
  }
  if (planB.lat !== undefined || planB.lng !== undefined) {
    const ll = checkLatLng(planB.lat ?? null, planB.lng ?? null, errors, `${idLabel} planB`);
    if (!ll) return null;
    out.lat = ll.lat; out.lng = ll.lng;
  }
  return out;
}

/** stop 필드 검증 → 정규화된 필드 객체 (오류 시 errors에 추가하고 null) */
function validateStopFields(fields, { isNote = false, errors, label }) {
  const out = {};
  const allowed = isNote ? NOTE_FIELDS : STOP_FIELDS;
  for (const k of Object.keys(fields)) {
    if (PROTECTED_FIELDS.includes(k)) {
      errors.push(`${label}: '${k}' 필드는 AI 패치로 바꿀 수 없습니다.`);
      continue;
    }
    if (!allowed.includes(k)) {
      errors.push(`${label}: 허용되지 않은 필드 '${k}'`);
      continue;
    }
    const v = fields[k];
    if (isNote) {
      if (k === 'text') {
        if (!str(v, 2000) || !String(v).trim()) errors.push(`${label}: 메모 text는 1~2000자 문자열이어야 합니다.`);
        else out.text = v;
      } else if (k === 'order') {
        if (!Number.isFinite(Number(v)) || Number(v) < 1) errors.push(`${label}: order는 1 이상의 숫자여야 합니다.`);
        else out.order = Math.floor(Number(v));
      } else if (k === 'dayId' || k === 'variantId') {
        if (typeof v !== 'string') errors.push(`${label}: ${k}는 문자열이어야 합니다.`);
        else out[k] = v;
      }
      continue;
    }
    switch (k) {
      case 'title':
        if (!str(v, 200) || !v.trim()) errors.push(`${label}: title은 1~200자 문자열이어야 합니다.`);
        else out.title = v.trim();
        break;
      case 'cat':
        if (!CAT_ORDER.includes(v)) errors.push(`${label}: cat은 ${CAT_ORDER.join('/')} 중 하나여야 합니다.`);
        else out.cat = v;
        break;
      case 'fixed':
        if (typeof v !== 'boolean') errors.push(`${label}: fixed는 true/false여야 합니다.`);
        else out.fixed = v;
        break;
      case 'startTime':
        if (v === '' || v == null) out.startTime = '';
        else if (!isValidTime(v)) errors.push(`${label}: startTime은 'HH:MM'(00:00~23:59) 형식이어야 합니다 (${display(v)})`);
        else out.startTime = v;
        break;
      case 'endTime':
        if (v === '' || v == null) out.endTime = '';
        else if (!isValidTime(v)) errors.push(`${label}: endTime은 'HH:MM'(00:00~23:59) 형식이어야 합니다 (${display(v)})`);
        else out.endTime = v;
        break;
      case 'durationMin':
      case 'bufferMin':
        if (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 1440) errors.push(`${label}: ${k}는 0~1440 사이 숫자여야 합니다.`);
        else out[k] = Math.round(Number(v));
        break;
      case 'lat':
      case 'lng':
        out[k] = v; // lat/lng 쌍 검사는 아래에서
        break;
      case 'address':
        if (!str(v, 500)) errors.push(`${label}: address는 500자 이하 문자열이어야 합니다.`);
        else out.address = v;
        break;
      case 'memo':
        if (!str(v, 2000)) errors.push(`${label}: memo는 2000자 이하 문자열이어야 합니다.`);
        else out.memo = v;
        break;
      case 'vendorContact':
        if (!str(v, 200)) errors.push(`${label}: vendorContact는 200자 이하 문자열이어야 합니다.`);
        else out.vendorContact = v;
        break;
      case 'whatsappUrl':
      case 'klookUrl':
        out[k] = checkUrl(v, k, errors, label);
        break;
      case 'bookingStatus':
        if ((v === '' || v == null) || BOOKING_STATUS.includes(v)) out.bookingStatus = v || '';
        else errors.push(`${label}: bookingStatus는 다음 중 하나여야 합니다: ${BOOKING_STATUS.join(' / ')}`);
        break;
      case 'aiHighlights':
        if (!str(v, 1000)) errors.push(`${label}: aiHighlights는 1000자 이하 문자열이어야 합니다.`);
        else out.aiHighlights = v;
        break;
      case 'hoursNote':
        if (!str(v, 300)) errors.push(`${label}: hoursNote는 300자 이하 문자열이어야 합니다.`);
        else out.hoursNote = v;
        break;
      case 'planB': {
        const p = checkPlanB(v, errors, label);
        if (p) out.planB = p;
        break;
      }
      case 'order':
        if (!Number.isFinite(Number(v)) || Number(v) < 1) errors.push(`${label}: order는 1 이상의 숫자여야 합니다.`);
        else out.order = Math.floor(Number(v));
        break;
      case 'dayId':
      case 'variantId':
        if (typeof v !== 'string' || !v) errors.push(`${label}: ${k}는 문자열이어야 합니다.`);
        else out[k] = v;
        break;
      default:
        break;
    }
  }
  if (!isNote && (('lat' in out) || ('lng' in out))) {
    const ll = checkLatLng(out.lat ?? null, out.lng ?? null, errors, label);
    if (ll) { out.lat = ll.lat; out.lng = ll.lng; } else { delete out.lat; delete out.lng; }
  }
  return out;
}

/**
 * 패치 검증
 * @param {object} input  파싱된 패치 객체 (또는 문자열)
 * @param {object} state  store.state (trip, days, stops, legs, wishlist 포함)
 */
export function validatePatch(input, state) {
  const errors = [];
  const warnings = [];
  const ops = [];
  const summary = { add: [], update: [], delete: [] };

  let raw = input;
  if (typeof input === 'string') {
    const p = parsePatchText(input);
    if (!p.ok) return { ok: false, errors: [p.error], warnings, ops, summary, baseRevision: null };
    raw = p.patch;
  }
  if (!isObj(raw)) {
    return { ok: false, errors: ['패치 JSON의 최상위가 객체가 아닙니다.'], warnings, ops, summary, baseRevision: null };
  }
  const trip = state.trip || {};
  const curRevision = trip.revision || 0;

  for (const k of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.includes(k)) errors.push(`허용되지 않은 최상위 키: '${k}'`);
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`schemaVersion 불일치: 받은 값 '${display(raw.schemaVersion)}', 필요 '${SCHEMA_VERSION}'`);
  }
  if (raw.tripId !== trip.tripId) {
    errors.push(`tripId 불일치: 받은 값 '${display(raw.tripId)}', 현재 여행 '${trip.tripId}' — 다른 여행의 패치는 적용할 수 없습니다.`);
  }
  if (!Number.isInteger(raw.baseRevision)) {
    errors.push('baseRevision(정수)이 없습니다. 스냅샷을 받은 시점의 baseRevision을 그대로 넣어야 합니다.');
  } else if (raw.baseRevision < curRevision) {
    errors.push(`현재 revision(${curRevision})보다 오래된 응답입니다(baseRevision ${raw.baseRevision}). 최신 스냅샷을 다시 내보내 비교하세요.`);
  } else if (raw.baseRevision > curRevision) {
    errors.push(`baseRevision(${raw.baseRevision})이 현재 revision(${curRevision})보다 큽니다. 스냅샷과 현재 데이터가 일치하지 않습니다.`);
  }

  const patch = raw.patch;
  if (!isObj(patch)) {
    errors.push("patch 객체가 없습니다. { \"patch\": { \"update\": { \"stops\": [...] } } } 형식이어야 합니다.");
    if (errors.length) return { ok: false, errors, warnings, ops, summary, baseRevision: raw.baseRevision ?? null };
  }

  const days = state.days || [];
  const stops = state.stops || [];
  const legs = state.legs || [];
  const wishlist = state.wishlist || [];
  const findDay = (id) => days.find((d) => d.id === id) || null;
  const variantExists = (day, vid) => !!day && day.variants.some((v) => v.id === vid);
  const findRecord = (storeName, id) => {
    if (storeName === 'stops') return stops.find((s) => s.id === id) || null;
    if (storeName === 'days') return days.find((d) => d.id === id) || null;
    if (storeName === 'legs') return legs.find((l) => l.id === id) || null;
    if (storeName === 'wishlist') return wishlist.find((w) => w.id === id) || null;
    return null;
  };
  const pendingAdds = { stops: new Set(), days: new Set(), wishlist: new Set() };
  const touched = new Set();

  for (const section of Object.keys(patch)) {
    if (!PATCH_SECTIONS.includes(section)) {
      errors.push(`patch에 허용되지 않은 구역: '${section}' (허용: add / update / delete)`);
      continue;
    }
    const sec = patch[section];
    if (sec == null) continue;
    if (!isObj(sec)) { errors.push(`patch.${section}는 객체여야 합니다.`); continue; }

    for (const entity of Object.keys(sec)) {
      if (FORBIDDEN_ENTITIES.includes(entity)) {
        errors.push(`'${entity}' 변경은 허용되지 않습니다 — 결제·권한·바우처·여행 설정은 AI 패치로 바꿀 수 없습니다.`);
        continue;
      }
      const allowedList = section === 'add' ? ADDABLE_ENTITIES : section === 'update' ? UPDATABLE_ENTITIES : DELETABLE_ENTITIES;
      if (!allowedList.includes(entity)) {
        errors.push(`patch.${section}.${entity} 는 허용되지 않습니다 (허용: ${allowedList.join(', ')})`);
        continue;
      }
      const list = sec[entity];
      if (!Array.isArray(list)) { errors.push(`patch.${section}.${entity} 는 배열이어야 합니다.`); continue; }

      // ---------- ADD ----------
      if (section === 'add') {
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          const label = `add.${entity}[${i}]`;
          if (!isObj(item)) { errors.push(`${label}: 객체가 아닙니다.`); continue; }
          if (typeof item.id !== 'string' || !ID_RE.test(item.id)) { errors.push(`${label}: id는 영문·숫자·_-.: 조합 2~80자여야 합니다.`); continue; }
          if (findRecord(entity, item.id) || pendingAdds[entity].has(item.id)) { errors.push(`${label}: 이미 존재하는 id '${item.id}' — 추가에는 새 id가 필요합니다.`); continue; }

          if (entity === 'stops') {
            const type = item.type || 'stop';
            if (!['stop', 'note'].includes(type)) { errors.push(`${label}: type은 stop 또는 note만 가능합니다.`); continue; }
            const day = findDay(item.dayId);
            if (!day) { errors.push(`${label}: 존재하지 않는 dayId '${display(item.dayId)}'`); continue; }
            const usePendingDay = pendingAdds.days.has(item.dayId);
            if (!usePendingDay) {
              const vid = item.variantId || day.adoptedVariantId;
              if (!variantExists(day, vid)) { errors.push(`${label}: ${day.id}에 없는 variantId '${display(item.variantId)}'`); continue; }
            }
            const fields = { ...item };
            delete fields.id; delete fields.type;
            if (!fields.variantId && !usePendingDay) fields.variantId = day.adoptedVariantId;
            const validated = validateStopFields(fields, { isNote: type === 'note', errors, label });
            if (type !== 'note' && !validated.title) errors.push(`${label}: title이 필요합니다.`);
            if (type === 'note' && !validated.text) errors.push(`${label}: 메모에는 text가 필요합니다.`);
            let order = validated.order;
            if (order == null) {
              // 같은 variant 안의 최대 order + 1 (패치 안에서 추가되는 항목도 반영)
              const vid = fields.variantId || day.adoptedVariantId;
              let maxOrder = stops.filter((s) => s.dayId === day.id && s.variantId === vid).reduce((m, s) => Math.max(m, Number(s.order) || 0), 0);
              for (const o of ops) {
                if (o.store === 'stops' && o.op === 'add' && o.after.dayId === day.id && o.after.variantId === vid) maxOrder = Math.max(maxOrder, Number(o.after.order) || 0);
              }
              order = maxOrder + 1;
            }
            const after = type === 'note'
              ? { id: item.id, type: 'note', dayId: day.id, variantId: fields.variantId || day.adoptedVariantId, order, text: validated.text || '' }
              : { ...defaultStopFields(), ...validated, id: item.id, type: 'stop', dayId: day.id, variantId: fields.variantId || day.adoptedVariantId, order };
            ops.push({ store: 'stops', op: 'add', id: item.id, after, entityType: type === 'note' ? 'note' : 'stop', label });
            pendingAdds.stops.add(item.id);
            summary.add.push({ store: 'stops', id: item.id, title: after.title || after.text || item.id, detail: `${day.date || day.id} · ${after.cat ? after.cat : '메모'} · ${after.startTime || '시각 미정'}${after.fixed ? ' · 고정' : ''}` });
          } else if (entity === 'days') {
            if (item.date != null && item.date !== '' && !isValidDateStr(item.date)) { errors.push(`${label}: date는 YYYY-MM-DD 형식이어야 합니다.`); continue; }
            if (item.label != null && !str(item.label, 100)) { errors.push(`${label}: label은 100자 이하 문자열이어야 합니다.`); continue; }
            const vars = Array.isArray(item.variants) && item.variants.length ? item.variants : null;
            if (!vars) { errors.push(`${label}: variants 배열(대안 1개 이상)이 필요합니다.`); continue; }
            let varOk = true;
            for (const v of vars) {
              if (!isObj(v) || typeof v.id !== 'string' || !ID_RE.test(v.id) || (v.name != null && !str(v.name, 40))) { errors.push(`${label}: variants 각 항목은 {id, name} 형식이어야 합니다.`); varOk = false; break; }
            }
            if (!varOk) continue;
            const adopted = item.adoptedVariantId || vars[0].id;
            if (!vars.some((v) => v.id === adopted)) { errors.push(`${label}: adoptedVariantId가 variants에 없습니다.`); continue; }
            const dayNum = Number.isFinite(Number(item.dayNum)) ? Math.floor(Number(item.dayNum)) : days.length + 1;
            const after = { id: item.id, dayNum, date: item.date || '', label: item.label || '', adoptedVariantId: adopted, variants: vars.map((v) => ({ id: v.id, name: v.name || 'A안' })) };
            ops.push({ store: 'days', op: 'add', id: item.id, after, entityType: 'day', label });
            pendingAdds.days.add(item.id);
            summary.add.push({ store: 'days', id: item.id, title: `Day ${dayNum} ${after.label || ''}`.trim(), detail: after.date || '날짜 미정' });
          } else if (entity === 'wishlist') {
            const fields = { ...item };
            delete fields.id;
            const validated = validateWish(fields, errors, label);
            if (!validated.title) errors.push(`${label}: title이 필요합니다.`);
            const after = { id: item.id, ...validated };
            ops.push({ store: 'wishlist', op: 'add', id: item.id, after, entityType: 'wishlist', label });
            pendingAdds.wishlist.add(item.id);
            summary.add.push({ store: 'wishlist', id: item.id, title: after.title || item.id, detail: `후보 · ${after.cat}` });
          }
        }
        continue;
      }

      // ---------- UPDATE ----------
      if (section === 'update') {
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          const label = `update.${entity}[${i}]`;
          if (!isObj(item)) { errors.push(`${label}: 객체가 아닙니다.`); continue; }
          if (typeof item.id !== 'string' || !item.id) { errors.push(`${label}: id가 필요합니다.`); continue; }
          const cur = findRecord(entity, item.id);
          if (!cur) {
            errors.push(`${label}: 존재하지 않는 id '${item.id}' — 수정 대상을 찾을 수 없습니다.`);
            continue;
          }
          if (touched.has(`${entity}:${item.id}`)) { errors.push(`${label}: 같은 패치에서 '${item.id}'를 두 번 이상 변경했습니다.`); continue; }
          let fields = item.set;
          if (fields == null) {
            fields = { ...item };
            delete fields.id;
          } else if (!isObj(fields)) { errors.push(`${label}: set은 객체여야 합니다.`); continue; }
          // flat 형식과 set 이 함께 있으면 set 우선
          if (item.set != null) {
            const flat = { ...item }; delete flat.id; delete flat.set;
            fields = { ...flat, ...item.set };
          }
          if (!Object.keys(fields).length) { warnings.push(`${label}: 변경할 필드가 없어 건너뜁니다.`); continue; }

          if (entity === 'stops') {
            const isNote = cur.type === 'note';
            if (!isNote && ('text' in fields)) { errors.push(`${label}: 장소에는 text 필드를 쓸 수 없습니다 (메모는 별도 note 항목).`); continue; }
            if (isNote && Object.keys(fields).some((k) => ['title', 'cat', 'startTime', 'fixed', 'lat', 'lng'].includes(k))) { errors.push(`${label}: 메모 항목에는 장소 필드를 쓸 수 없습니다.`); continue; }
            const validated = validateStopFields(fields, { isNote, errors, label });
            if (validated.title != null && !validated.title) errors.push(`${label}: title은 비울 수 없습니다.`);

            // 날짜/대안 이동 검증
            if (validated.dayId != null || validated.variantId != null) {
              const effDayId = validated.dayId != null ? validated.dayId : cur.dayId;
              const effDay = findDay(effDayId);
              if (!effDay) { errors.push(`${label}: 존재하지 않는 dayId '${effDayId}'`); continue; }
              if (validated.variantId != null) {
                if (!variantExists(effDay, validated.variantId)) { errors.push(`${label}: ${effDay.id}에 없는 variantId '${validated.variantId}'`); continue; }
              } else if (validated.dayId != null) {
                validated.variantId = effDay.adoptedVariantId;
              }
              if (validated.order == null && validated.dayId != null) {
                const vid = validated.variantId || cur.variantId;
                validated.order = stops.filter((s) => s.dayId === effDay.id && s.variantId === vid).reduce((m, s) => Math.max(m, Number(s.order) || 0), 0) + 1;
              }
            }
            if (validated.planB) validated.planB = { ...(cur.planB || {}), ...validated.planB };
            const changedFields = [];
            for (const k of Object.keys(validated)) {
              if (JSON.stringify(validated[k]) !== JSON.stringify(cur[k])) changedFields.push(k);
            }
            if (!changedFields.length) { warnings.push(`${label}: '${cur.title || cur.text || cur.id}' 변경 내용이 현재와 같아 건너뜁니다.`); continue; }
            const after = {};
            for (const k of changedFields) after[k] = validated[k];
            const changes = changedFields.map((k) => ({ field: k, before: cur[k], after: validated[k] }));
            ops.push({ store: 'stops', op: 'update', id: item.id, before: cur, after, changedFields, entityType: isNote ? 'note' : 'stop', label });
            touched.add(`${entity}:${item.id}`);
            summary.update.push({ store: 'stops', id: item.id, title: cur.title || cur.text || item.id, changes });
          } else if (entity === 'days') {
            for (const k of Object.keys(fields)) {
              if (PROTECTED_FIELDS.includes(k) || k === 'variants' || k === 'dayNum') { errors.push(`${label}: '${k}' 필드는 AI 패치로 바꿀 수 없습니다.`); continue; }
              if (!DAY_FIELDS.includes(k)) { errors.push(`${label}: 허용되지 않은 필드 '${k}'`); continue; }
            }
            const validated = {};
            if ('label' in fields) { if (!str(fields.label, 100)) errors.push(`${label}: label은 100자 이하 문자열이어야 합니다.`); else validated.label = fields.label; }
            if ('date' in fields) { if (!isValidDateStr(fields.date)) errors.push(`${label}: date는 YYYY-MM-DD 형식이어야 합니다.`); else validated.date = fields.date; }
            if ('adoptedVariantId' in fields) {
              const stillValid = variantExists(cur, fields.adoptedVariantId) || (ops.some((o) => o.store === 'days' && o.op === 'add' && o.id === cur.id));
              if (!stillValid && !pendingAdds.days.has(cur.id)) errors.push(`${label}: adoptedVariantId '${fields.adoptedVariantId}'가 ${cur.id}의 variants에 없습니다.`);
              else validated.adoptedVariantId = fields.adoptedVariantId;
            }
            const changedFields = Object.keys(validated).filter((k) => JSON.stringify(validated[k]) !== JSON.stringify(cur[k]));
            if (!changedFields.length) { warnings.push(`${label}: '${cur.date || cur.id}' 변경 내용이 현재와 같아 건너뜁니다.`); continue; }
            const after = {}; for (const k of changedFields) after[k] = validated[k];
            const changes = changedFields.map((k) => ({ field: k, before: cur[k], after: validated[k] }));
            ops.push({ store: 'days', op: 'update', id: item.id, before: cur, after, changedFields, entityType: 'day', label });
            touched.add(`${entity}:${item.id}`);
            summary.update.push({ store: 'days', id: item.id, title: `Day ${cur.dayNum || ''} ${cur.label || ''}`.trim(), changes });
          } else if (entity === 'legs') {
            for (const k of Object.keys(fields)) {
              if (PROTECTED_FIELDS.includes(k)) { errors.push(`${label}: '${k}' 필드는 AI 패치로 바꿀 수 없습니다.`); continue; }
              if (!LEG_FIELDS.includes(k)) { errors.push(`${label}: 허용되지 않은 필드 '${k}' (허용: mode, durationMin)`); continue; }
            }
            const validated = {};
            if ('mode' in fields) { if (!Object.keys(LEG_MODES).includes(fields.mode)) errors.push(`${label}: mode는 ${Object.keys(LEG_MODES).join('/')} 중 하나여야 합니다.`); else validated.mode = fields.mode; }
            if ('durationMin' in fields) {
              if (fields.durationMin === null) validated.durationMin = null;
              else if (!Number.isFinite(Number(fields.durationMin)) || Number(fields.durationMin) < 0 || Number(fields.durationMin) > 1440) errors.push(`${label}: durationMin은 0~1440 사이 숫자 또는 null이어야 합니다.`);
              else validated.durationMin = Math.round(Number(fields.durationMin));
            }
            // 차량(OSRM) 값을 다른 이동수단에 재사용하지 않도록, AI가 값을 넣으면 수동 입력으로 표시
            if ('durationMin' in validated) {
              validated.status = validated.durationMin == null ? '미확인' : '확인';
              validated.source = validated.durationMin == null ? null : 'manual';
              validated.geometry = null;
            }
            if ('mode' in validated && isComputedLegSource(cur.source) && !legDurationUsable({ ...cur, mode: validated.mode }, validated.mode)) {
              validated.durationMin = null; validated.status = '미확인'; validated.source = null; validated.geometry = null; validated.travelMode = null;
              warnings.push(`${label}: 이동수단을 '${validated.mode}'(으)로 바꿔 이전 경로 조회 값을 지웠습니다. 직접 입력이나 경로 조회가 필요합니다.`);
            }
            const changedFields = Object.keys(validated).filter((k) => JSON.stringify(validated[k]) !== JSON.stringify(cur[k]));
            if (!changedFields.length) { warnings.push(`${label}: 구간 '${cur.id}' 변경 내용이 현재와 같아 건너뜁니다.`); continue; }
            const after = {}; for (const k of changedFields) after[k] = validated[k];
            const changes = changedFields.map((k) => ({ field: k, before: cur[k], after: validated[k] }));
            ops.push({ store: 'legs', op: 'update', id: item.id, before: cur, after, changedFields, entityType: 'leg', label });
            touched.add(`${entity}:${item.id}`);
            summary.update.push({ store: 'legs', id: item.id, title: `구간 ${cur.fromStopId} → ${cur.toStopId}`, changes });
          } else if (entity === 'wishlist') {
            const validated = validateWish(fields, errors, label);
            if (validated.title != null && !validated.title) errors.push(`${label}: title은 비울 수 없습니다.`);
            const changedFields = Object.keys(validated).filter((k) => JSON.stringify(validated[k]) !== JSON.stringify(cur[k]));
            if (!changedFields.length) { warnings.push(`${label}: 후보 '${cur.title}' 변경 내용이 현재와 같아 건너뜁니다.`); continue; }
            const after = {}; for (const k of changedFields) after[k] = validated[k];
            const changes = changedFields.map((k) => ({ field: k, before: cur[k], after: validated[k] }));
            ops.push({ store: 'wishlist', op: 'update', id: item.id, before: cur, after, changedFields, entityType: 'wishlist', label });
            touched.add(`${entity}:${item.id}`);
            summary.update.push({ store: 'wishlist', id: item.id, title: cur.title || item.id, changes });
          }
        }
        continue;
      }

      // ---------- DELETE ----------
      if (section === 'delete') {
        for (let i = 0; i < list.length; i += 1) {
          const entry = list[i];
          const id = typeof entry === 'string' ? entry : (isObj(entry) ? entry.id : null);
          const label = `delete.${entity}[${i}]`;
          if (!id) { errors.push(`${label}: 삭제할 id 문자열이 필요합니다.`); continue; }
          const cur = findRecord(entity, id);
          if (!cur) { errors.push(`${label}: 존재하지 않는 id '${id}' — 삭제 대상을 찾을 수 없습니다.`); continue; }
          if (touched.has(`${entity}:${id}`)) { errors.push(`${label}: 같은 패치에서 '${id}'를 수정과 삭제로 동시에 지정했습니다.`); continue; }
          touched.add(`${entity}:${id}`);
          ops.push({ store: entity, op: 'delete', id, before: cur, entityType: entity === 'wishlist' ? 'wishlist' : (cur.type === 'note' ? 'note' : 'stop'), label });
          summary.delete.push({ store: entity, id, title: cur.title || cur.text || id, detail: entity === 'stops' ? (cur.startTime ? `시각 ${cur.startTime}` : '시각 미정') : '후보' });
        }
      }
    }
  }

  // 추가한 id 를 수정/삭제 대상으로 쓴 경우
  for (const kind of ['update', 'delete']) {
    const bad = ops.filter((o) => o.op === kind && pendingAdds[o.store]?.has(o.id));
    for (const o of bad) errors.push(`${kind}.${o.store}: '${o.id}' 는 같은 패치에서 새로 추가한 id입니다 — 추가 후 별도 패치로 수정하세요.`);
  }
  if (ops.length === 0 && errors.length === 0) {
    warnings.push('패치에 반영할 변경이 없습니다.');
  }

  return { ok: errors.length === 0 && ops.length > 0, errors, warnings, ops, summary, baseRevision: raw.baseRevision ?? null, generatedBy: raw.generatedBy || '', note: raw.note || '' };
}

function validateWish(fields, errors, label) {
  const out = {};
  for (const k of Object.keys(fields)) {
    if (PROTECTED_FIELDS.includes(k)) { errors.push(`${label}: '${k}' 필드는 AI 패치로 바꿀 수 없습니다.`); continue; }
    if (!WISH_FIELDS.includes(k)) { errors.push(`${label}: 허용되지 않은 필드 '${k}'`); continue; }
    const v = fields[k];
    if (k === 'title') { if (!str(v, 200)) errors.push(`${label}: title은 200자 이하 문자열이어야 합니다.`); else out.title = v.trim(); }
    else if (k === 'cat') { if (!CAT_ORDER.includes(v)) errors.push(`${label}: cat은 ${CAT_ORDER.join('/')} 중 하나여야 합니다.`); else out.cat = v; }
    else if (k === 'memo') { if (!str(v, 1000)) errors.push(`${label}: memo는 1000자 이하 문자열이어야 합니다.`); else out.memo = v; }
    else if (k === 'lat' || k === 'lng') { out[k] = v; }
  }
  if (('lat' in out) || ('lng' in out)) {
    const ll = checkLatLng(out.lat ?? null, out.lng ?? null, errors, label);
    if (ll) { out.lat = ll.lat; out.lng = ll.lng; }
  }
  return out;
}

/** 검증 결과를 실제 스토어에 적용 (그룹 1회 Undo) */
export async function applyValidatedPatch(store, validated, { label = 'AI 패치 적용' } = {}) {
  if (!validated || !validated.ok) return { ok: false, reason: '검증을 통과한 패치가 아닙니다.' };
  // 적용 직전에 revision 재확인 (승인 직전 재확인 규칙)
  if (validated.baseRevision !== store.getRevision()) {
    return { ok: false, reason: `승인 직전 데이터가 바뀌었습니다(revision ${store.getRevision()} ≠ baseRevision ${validated.baseRevision}). 다시 검증해 주세요.` };
  }
  return applyPatchOps(store, validated.ops, { label, by: 'ai' });
}

/** diff 요약을 사람이 읽는 문자열 배열로 (테스트·보고용) */
export function describeDiff(summary) {
  const lines = [];
  for (const a of summary.add) lines.push(`+ 추가 [${a.store}] ${a.title} (${a.detail || a.id})`);
  for (const u of summary.update) {
    const ch = u.changes.map((c) => `${c.field}: ${display(c.before)} → ${display(c.after)}`).join('; ');
    lines.push(`~ 수정 [${u.store}] ${u.title} — ${ch}`);
  }
  for (const d of summary.delete) lines.push(`- 삭제 [${d.store}] ${d.title} (${d.detail || d.id})`);
  return lines;
}

export { applyPatchOps };
