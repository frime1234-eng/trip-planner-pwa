// js/store.js — IndexedDB 항목별 저장소 · revision · 변경 이력 · 내 변경만 Undo · 내보내기/가져오기
//
// DB: trip_planner_v1 (IndexedDB)
//  - 항목별 엔티티: meta(trip), days, stops, legs, wishlist, votes, vouchers, assignments,
//    checklist, expenses, photos, history
//  - 모든 항목에 id · revision · updatedBy · updatedAt · schemaVersion
//  - localStorage 는 UI 설정 전용 (이 모듈은 localStorage 를 쓰지 않음)
//  - Undo: 최대 15단계, "내 변경만" 역적용 (다른 사람/이후 변경 revision 은 보호)

import {
  SCHEMA_VERSION, DB_NAME, DB_VERSION, ENTITY_STORES, DEFAULT_ROUNDING_RULE, CURRENCIES, TRIP_STORE,
} from './schema.js';
import { isoNow, isValidTime, isValidLat, isValidLng, isValidDateStr, addDays, parseTime, effectiveDurationMin, legDurationUsable, formatTime } from './time.js';
import { buildBaliSeed, VERIFIED_COORDS } from './seed.js';
import { isLegacyV1, migrateV1ToV11 } from './schema-migrations/v1_to_v1.1.js';

export const UNDO_LIMIT = 15;
export const LEGACY_AT = '2026-01-01T00:00:00+09:00';

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

let idCounter = 0;
export function genId(prefix = 'id') {
  idCounter = (idCounter + 1) % 1e6;
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${t}${idCounter.toString(36)}${r}`;
}

/**
 * 여행(tripId) 규칙 — `trp_YYYYMMDD_지역slug`
 *   · YYYYMMDD = 여행 시작일(startDate), 없으면 오늘(KST)
 *   · 지역slug = 영문 소문자·숫자 (예: trp_20270120_bali). 제목에 영문 지역어가 없으면 원본 tripId의 지역 토막을 재사용한다.
 *   · 같은 여행을 다시 보내는 JSON은 tripId를 유지하고 revision만 +1 한다.
 *   · 같은 tripId를 다시 가져올 때는 「기존 여행 업데이트」 또는 「새 여행으로 복제(새 tripId 발급)」를 고른다.
 */
export function kstTodayYmd(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 10).replace(/-/g, '');
}

export function slugifyTripRegion(text = '') {
  const ascii = String(text || '').normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!ascii) return '';
  return ascii.split('-')[0].slice(0, 20);
}

export function regionSlugFromTripId(tripId = '') {
  const parts = String(tripId || '').toLowerCase().split(/[_\-\s]+/).filter(Boolean)
    .filter((p) => !['trip', 'trp', 'draft', 'copy'].includes(p) && !/^\d+$/.test(p));
  return parts.length ? parts[0].slice(0, 20) : '';
}

export function makeTripId({ startDate = '', title = '', sourceTripId = '', taken = [] } = {}) {
  const ymd = isValidDateStr(startDate) ? String(startDate).replace(/-/g, '') : kstTodayYmd();
  const src = String(sourceTripId || '').trim();
  const m = src.match(/^trp_\d{8}_([a-z0-9][a-z0-9-]*)$/i);
  let slug = '';
  if (m) slug = m[1].replace(/-\d+$/, '').slice(0, 20);
  if (!slug) slug = regionSlugFromTripId(src);
  if (!slug) slug = slugifyTripRegion(title);
  if (!slug) slug = 'trip';
  const takenSet = new Set((taken || []).map(String));
  let id = `trp_${ymd}_${slug}`;
  let n = 2;
  while (takenSet.has(id)) { id = `trp_${ymd}_${slug}-${n}`; n += 1; }
  return id;
}

export function defaultStopFields() {
  return {
    type: 'stop',
    dayId: null,
    variantId: null,
    order: 1,
    title: '',
    cat: 'etc',
    fixed: false,
    startTime: '',
    endTime: '',
    durationMin: 30,
    bufferMin: 10,
    lat: null,
    lng: null,
    address: '',
    bookingRef: '',
    memo: '',
    photoIds: [],
    vendorContact: '',
    whatsappUrl: '',
    klookUrl: '',
    bookingStatus: '미예약',
    aiHighlights: '',
    hoursNote: '',
    // Google Maps / Places API (New) 상세 — 사용자가 「상세 보기」/「일정에 추가」를 눌렀을 때만 채워진다
    googlePlaceId: '',
    googleMapsURI: '',
    phone: '',
    openingHours: '',
    websiteUri: '',
    googleRating: null,
    googleRatingCount: null,
    googlePhotoName: '',
    planB: { title: '', lat: null, lng: null, memo: '' },
  };
}

export function defaultLegFields() {
  return {
    dayId: null,
    variantId: null,
    fromStopId: null,
    toStopId: null,
    mode: 'car',
    durationMin: null,
    roadDistanceM: null,
    source: null,
    status: '미확인',
    geometry: null,
    computedAt: null,
  };
}

/** 새 여행(다중 여행) 기본 문서 — 4명 기본 멤버 · 빈 일차(날짜 범위가 있으면 날짜만큼) */
export function buildNewTripDoc({ title = '새 여행', startDate = '', endDate = '', id = genId('trip') } = {}) {
  const now = isoNow();
  const days = [];
  if (isValidDateStr(startDate) && isValidDateStr(endDate) && startDate <= endDate) {
    const n = Math.min(60, Math.max(1, Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1));
    for (let i = 0; i < n; i += 1) {
      const vid = `var_${i + 1}a`;
      days.push({
        id: `day_${i + 1}`, revision: 1, updatedBy: 'seed', updatedAt: now,
        dayNum: i + 1, date: addDays(startDate, i), label: '', adoptedVariantId: vid,
        variants: [{ id: vid, name: 'A안' }],
      });
    }
  } else {
    days.push({
      id: 'day_1', revision: 1, updatedBy: 'seed', updatedAt: now,
      dayNum: 1, date: isValidDateStr(startDate) ? startDate : '', label: '', adoptedVariantId: 'var_1a',
      variants: [{ id: 'var_1a', name: 'A안' }],
    });
  }
  const asOf = now.slice(0, 10);
  return {
    schemaVersion: SCHEMA_VERSION,
    tripId: id,
    revision: 1,
    updatedAt: now,
    trip: {
      title,
      startDate: isValidDateStr(startDate) ? startDate : '',
      endDate: isValidDateStr(endDate) ? endDate : (isValidDateStr(startDate) ? startDate : ''),
      endDateStatus: '', returnDateStatus: '',
      homeTz: 'Asia/Seoul', localTz: 'Asia/Makassar',
      members: [
        { personId: 'm1', label: '멤버 1 / 총무', role: 'owner' },
        { personId: 'm2', label: '멤버 2', role: 'editor' },
        { personId: 'm3', label: '멤버 3', role: 'editor' },
        { personId: 'm4', label: '멤버 4', role: 'viewer' },
      ],
      currencyRates: [
        { cur: 'KRW', toKRW: 1, asOf, source: '기준' },
        { cur: 'IDR', toKRW: 0.088, asOf, source: '예시값 — 사용 전 수정' },
        { cur: 'USD', toKRW: 1450, asOf, source: '예시값 — 사용 전 수정' },
        { cur: 'JPY', toKRW: 9.6, asOf, source: '예시값 — 사용 전 수정' },
      ],
    },
    days, stops: [], legs: [], wishlist: [], votes: [], vouchers: [], assignments: [], checklist: [], expenses: [], photos: [],
    auditLog: [{ id: genId('chg'), entityType: 'trip', entityId: id, change: 'new-trip', at: now, summary: `새 여행 생성: ${title}` }],
  };
}

// ---------- 정산 (가계부) ----------

/**
 * 지출 목록 → 사람별 결제/분담/순액 + 최소 이체(정산) 계산
 * 규칙: 각 지출은 저장된 rateToKRW 스냅샷으로 원화 환산(1원 단위 반올림),
 *       분담은 share(가중치) 비율로 나누고 1원 단위 반올림, 반올림 잔액은 결제자 부담.
 */
export function computeSettlement(expenses, members) {
  const people = (members || []).map((m) => m.personId);
  const paid = {};
  const share = {};
  for (const p of people) { paid[p] = 0; share[p] = 0; }
  let totalKRW = 0;

  for (const e of expenses || []) {
    const payer = e.payerId;
    if (payer && paid[payer] == null) { paid[payer] = 0; share[payer] = 0; }
    const rate = Number(e.rateToKRW) || 0;
    const amountKRW = Math.round((Number(e.amount) || 0) * rate);
    totalKRW += amountKRW;
    if (payer) paid[payer] += amountKRW;
    const splits = (e.splits || []).filter((s) => s && s.personId && Number(s.share) > 0);
    if (!splits.length) continue;
    const totalW = splits.reduce((a, s) => a + Number(s.share), 0);
    let allocated = 0;
    const rounded = splits.map((s) => {
      const v = Math.round((amountKRW * Number(s.share)) / totalW);
      allocated += v;
      return { personId: s.personId, v };
    });
    const diff = amountKRW - allocated;
    const payerRow = rounded.find((r) => r.personId === payer) || rounded[0];
    payerRow.v += diff;
    for (const r of rounded) {
      if (share[r.personId] == null) { share[r.personId] = 0; paid[r.personId] = paid[r.personId] || 0; }
      share[r.personId] += r.v;
    }
  }

  const ids = Array.from(new Set([...people, ...Object.keys(paid)]));
  const rows = ids.map((personId) => ({
    personId,
    paidKRW: paid[personId] || 0,
    shareKRW: share[personId] || 0,
    netKRW: (paid[personId] || 0) - (share[personId] || 0),
  }));

  // 최소 이체: 많이 낸 사람(채권자) ↔ 적게 낸 사람(채무자)
  const creditors = rows.filter((r) => r.netKRW > 0).map((r) => ({ personId: r.personId, amt: r.netKRW })).sort((a, b) => b.amt - a.amt);
  const debtors = rows.filter((r) => r.netKRW < 0).map((r) => ({ personId: r.personId, amt: -r.netKRW })).sort((a, b) => b.amt - a.amt);
  const transfers = [];
  let i = 0; let j = 0;
  while (i < creditors.length && j < debtors.length) {
    const amount = Math.min(creditors[i].amt, debtors[j].amt);
    if (amount > 0) transfers.push({ from: debtors[j].personId, to: creditors[i].personId, amountKRW: amount });
    creditors[i].amt -= amount;
    debtors[j].amt -= amount;
    if (creditors[i].amt === 0) i += 1;
    if (debtors[j].amt === 0) j += 1;
  }
  return { rows, transfers, totalKRW };
}

// ---------- 가져오기 검증 ----------

export function validateImportDoc(rawDoc) {
  const errors = [];
  const warnings = [];
  if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) {
    return { ok: false, errors: ['JSON 최상위가 객체가 아닙니다.'], warnings, doc: null, summary: null };
  }
  let doc = rawDoc;
  if (isLegacyV1(doc)) {
    doc = migrateV1ToV11(doc);
    warnings.push('v1.0 백업을 자동 변환했습니다(v1.1). 항목별 revision과 대안(A안)이 새로 부여되었습니다.');
  }
  if (doc.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`지원하지 않는 schemaVersion입니다: ${String(doc.schemaVersion)} (필요: ${SCHEMA_VERSION})`);
  }
  const trip = doc.trip;
  if (!trip || typeof trip !== 'object') errors.push('trip 정보가 없습니다.');
  if (!doc.tripId) errors.push('tripId가 없습니다.');
  if (trip) {
    if (!Array.isArray(trip.members) || !trip.members.length) errors.push('trip.members가 비어 있습니다.');
    if (!Array.isArray(trip.currencyRates)) errors.push('trip.currencyRates 배열이 없습니다.');
    if (trip.startDate && !isValidDateStr(trip.startDate)) errors.push('trip.startDate 형식 오류');
    if (trip.endDate && !isValidDateStr(trip.endDate)) errors.push('trip.endDate 형식 오류');
  }
  const days = Array.isArray(doc.days) ? doc.days : [];
  if (!Array.isArray(doc.days)) errors.push('days 배열이 없습니다.');
  const dayIds = new Set();
  const variantIds = new Set();
  days.forEach((d, i) => {
    if (!d || !d.id) { errors.push(`days[${i}]에 id가 없습니다.`); return; }
    if (dayIds.has(d.id)) errors.push(`중복된 day id: ${d.id}`);
    dayIds.add(d.id);
    if (d.date && !isValidDateStr(d.date)) errors.push(`${d.id} 날짜 형식 오류: ${d.date}`);
    const vars = Array.isArray(d.variants) ? d.variants : [];
    if (!vars.length) errors.push(`${d.id}에 대안(variants)이 없습니다.`);
    vars.forEach((v) => { if (v && v.id) variantIds.add(`${d.id}::${v.id}`); });
    if (!vars.some((v) => v.id === d.adoptedVariantId)) errors.push(`${d.id}의 채택안(adoptedVariantId)이 variants에 없습니다.`);
  });

  const stops = Array.isArray(doc.stops) ? doc.stops : [];
  if (!Array.isArray(doc.stops)) errors.push('stops 배열이 없습니다.');
  const stopIds = new Set();
  stops.forEach((s, i) => {
    if (!s || !s.id) { errors.push(`stops[${i}]에 id가 없습니다.`); return; }
    if (stopIds.has(s.id)) errors.push(`중복된 stop id: ${s.id}`);
    stopIds.add(s.id);
    if (!dayIds.has(s.dayId)) errors.push(`${s.id}: 존재하지 않는 dayId ${s.dayId}`);
    if (s.dayId && s.variantId && !variantIds.has(`${s.dayId}::${s.variantId}`)) errors.push(`${s.id}: ${s.dayId}에 없는 variantId ${s.variantId}`);
    if (s.type !== 'note') {
      if (s.startTime && !isValidTime(s.startTime)) errors.push(`${s.id}: startTime 형식 오류 (${s.startTime})`);
      if (s.endTime && !isValidTime(s.endTime)) errors.push(`${s.id}: endTime 형식 오류 (${s.endTime})`);
      if (s.lat != null && !isValidLat(s.lat)) errors.push(`${s.id}: lat 범위 오류 (${s.lat})`);
      if (s.lng != null && !isValidLng(s.lng)) errors.push(`${s.id}: lng 범위 오류 (${s.lng})`);
    }
  });

  // 첨부(사진) 누락 점검 — 사진은 기본 미포함(기기 로컬)
  const photos = Array.isArray(doc.photos) ? doc.photos : [];
  const photoIds = new Set(photos.map((p) => p && p.id).filter(Boolean));
  let referenced = 0;
  let missing = 0;
  stops.forEach((s) => {
    (Array.isArray(s.photoIds) ? s.photoIds : []).forEach((pid) => { referenced += 1; if (!photoIds.has(pid)) missing += 1; });
  });
  if (missing > 0) warnings.push(`누락된 첨부 ${missing}개 — 사진은 기기 로컬(IndexedDB)에만 저장되므로 다른 기기 JSON에는 포함되지 않습니다.`);

  const summary = {
    tripId: doc.tripId || '',
    title: (trip && trip.title) || '',
    revision: Number(doc.revision) || 0,
    updatedAt: doc.updatedAt || '',
    startDate: (trip && trip.startDate) || '',
    endDate: (trip && trip.endDate) || '',
    days: days.length,
    stops: stops.filter((s) => s.type !== 'note').length,
    notes: stops.filter((s) => s.type === 'note').length,
    adoptedVariants: days.filter((d) => d.adoptedVariantId).length,
    wishlist: (doc.wishlist || []).length,
    expenses: (doc.expenses || []).length,
    photos: photos.length,
    missingPhotos: missing,
  };

  return { ok: errors.length === 0, errors, warnings, doc, summary };
}

// ---------- TripStore ----------

export class TripStore {
  constructor({ dbName = DB_NAME, me = 'm1' } = {}) {
    this.dbName = dbName;
    this.me = me;
    this.db = null;
    this.state = this._emptyState();
    this._undoStack = [];
    this._group = null;
    this._listeners = new Set();
    this._currentLabel = null;
    this.trips = [];        // 여행 목록(레지스트리) — [{ id, title, startDate, endDate, updatedAt, dayCount, stopCount, revision }]
    this.activeTripId = ''; // 현재 여행 id
  }

  _emptyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      trip: null,
      days: [], stops: [], legs: [], wishlist: [], votes: [],
      vouchers: [], assignments: [], checklist: [], expenses: [], photos: [], history: [],
    };
  }

  // ----- IndexedDB -----

  _idbFactory() {
    const idb = typeof indexedDB !== 'undefined' ? indexedDB : (typeof globalThis !== 'undefined' ? globalThis.indexedDB : null);
    if (!idb) throw new Error('IndexedDB를 사용할 수 없는 환경입니다.');
    return idb;
  }

  _openDB() {
    if (this.db) return Promise.resolve(this.db);
    const idb = this._idbFactory();
    return new Promise((resolve, reject) => {
      const req = idb.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ENTITY_STORES) {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' });
        }
        // v2: 다중 여행 스냅샷 저장소
        if (!db.objectStoreNames.contains(TRIP_STORE)) db.createObjectStore(TRIP_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => { this.db = req.result; resolve(this.db); };
      req.onerror = () => reject(req.error || new Error('IndexedDB 열기 실패'));
      req.onblocked = () => reject(new Error('IndexedDB가 다른 탭에서 사용 중입니다.'));
    });
  }

  _txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 트랜잭션 오류'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 트랜잭션 중단'));
    });
  }

  async _idbPut(storeName, value) {
    const db = await this._openDB();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await this._txDone(tx);
  }

  async _idbDelete(storeName, key) {
    const db = await this._openDB();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await this._txDone(tx);
  }

  async _idbGetAll(storeName) {
    const db = await this._openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async _idbGet(storeName, key) {
    const db = await this._openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async _idbClear(storeNames) {
    const db = await this._openDB();
    const tx = db.transaction(storeNames, 'readwrite');
    for (const s of storeNames) tx.objectStore(s).clear();
    await this._txDone(tx);
  }

  // ----- 초기화 -----

  async init({ seedIfEmpty = true } = {}) {
    await this._openDB();
    const st = this._emptyState();
    const meta = await this._idbGetAll('meta');
    st.trip = meta.find((m) => m && m.key === 'trip') || null;
    for (const s of ENTITY_STORES) {
      if (s === 'meta') continue;
      st[s] = await this._idbGetAll(s);
    }
    st.schemaVersion = st.trip ? (st.trip.schemaVersion || st.trip.schema || '') : SCHEMA_VERSION;
    this.state = st;

    if (!this.state.trip) {
      if (seedIfEmpty) await this._loadDocInternal(buildBaliSeed(), { source: 'seed', clearPhotos: true });
    } else if (this.state.schemaVersion !== SCHEMA_VERSION) {
      // 저장된 데이터 마이그레이션 (v1.0 전체 JSON 1덩어리 형식 → v1.1)
      const legacy = {
        schema: 'trip-planner-v1',
        tripId: this.state.trip.tripId,
        trip: this.state.trip,
        days: this.state.days,
        stops: this.state.stops,
        wishlist: this.state.wishlist,
        assignments: this.state.assignments,
        checklist: this.state.checklist,
        expenses: this.state.expenses,
      };
      const migrated = migrateV1ToV11(legacy);
      const v = validateImportDoc(migrated);
      if (v.ok) await this._loadDocInternal(v.doc, { source: 'migrate', preservePhotos: true });
    }
    await this._initTripsRegistry();
    await this._repairSeedCoords();
    this._notify('init');
    return this.state;
  }

  // ----- 다중 여행 (trips[] + activeTripId) -----

  _tripEntryFromState() {
    const trip = this.state.trip;
    return {
      id: this.activeTripId || trip.tripId,
      title: trip.title || '이름 없는 여행',
      startDate: trip.startDate || '',
      endDate: trip.endDate || '',
      updatedAt: trip.updatedAt || isoNow(),
      dayCount: this.state.days.length,
      stopCount: this.state.stops.filter((s) => s.type !== 'note').length,
      revision: trip.revision || 0,
    };
  }

  /** 현재 여행을 통째로 스냅샷 문서로 (다른 여행으로 전환할 때 저장) */
  _snapshotDoc() {
    const trip = this.state.trip;
    return {
      schemaVersion: SCHEMA_VERSION,
      tripId: trip.tripId,
      revision: trip.revision || 0,
      updatedAt: trip.updatedAt || isoNow(),
      trip: {
        title: trip.title, startDate: trip.startDate, endDate: trip.endDate,
        endDateStatus: trip.endDateStatus || '', returnDateStatus: trip.returnDateStatus || '',
        homeTz: trip.homeTz, localTz: trip.localTz,
        seedVersion: trip.seedVersion || '',
        members: clone(trip.members || []), currencyRates: clone(trip.currencyRates || []),
      },
      days: clone(this.state.days),
      stops: clone(this.state.stops),
      legs: clone(this.state.legs),
      wishlist: clone(this.state.wishlist),
      votes: clone(this.state.votes),
      vouchers: clone(this.state.vouchers),
      assignments: clone(this.state.assignments),
      checklist: clone(this.state.checklist),
      expenses: clone(this.state.expenses),
      auditLog: clone(this.state.history.slice(-200)),
    };
  }

  async _persistRegistry() {
    const rec = { key: 'trips', activeTripId: this.activeTripId, list: clone(this.trips), updatedAt: isoNow() };
    await this._idbPut('meta', rec);
  }

  /** 현재 여행 스냅샷을 trips 저장소 + 레지스트리에 반영 */
  async _saveActiveSnapshot() {
    if (!this.state.trip) return;
    if (!this.activeTripId) this.activeTripId = String(this.state.trip.tripId || '') || genId('trip');
    if (!this.state.trip.tripId) this.state.trip.tripId = this.activeTripId;
    const entry = this._tripEntryFromState();
    const idx = this.trips.findIndex((e) => e.id === entry.id);
    if (idx >= 0) this.trips[idx] = { ...this.trips[idx], ...entry }; else this.trips.push(entry);
    const doc = this._snapshotDoc();
    await this._idbPut(TRIP_STORE, { id: entry.id, title: entry.title, updatedAt: entry.updatedAt, doc: clone(doc) });
    await this._persistRegistry();
  }

  /**
   * 여행 목록 초기화.
   *  · 기존 단일 여행 데이터(레지스트리 없음) → 현재 데이터를 그대로 첫 여행으로 감싸 자동 마이그레이션 (유실 0)
   *  · 레지스트리가 있으면 activeTripId 와 엔티티 저장소의 현재 여행을 맞춘다
   */
  async _initTripsRegistry() {
    if (!this.state.trip) return;
    const meta = await this._idbGetAll('meta');
    const reg = meta.find((m) => m && m.key === 'trips') || null;
    const snapshots = await this._idbGetAll(TRIP_STORE);
    const snapIds = new Set(snapshots.map((s) => s && s.id));
    let list = reg && Array.isArray(reg.list) ? reg.list.filter((x) => x && x.id && snapIds.has(x.id)) : [];
    const trip = this.state.trip;
    const currentId = String(trip.tripId || '').trim() || genId('trip');
    if (!trip.tripId) trip.tripId = currentId;
    if (!list.length) {
      // 첫 실행(시드) 또는 기존 단일 여행 데이터 → 지금 데이터를 첫 여행으로 등록
      this.activeTripId = currentId;
      this.trips = [];
      await this._saveActiveSnapshot();
      return;
    }
    let active = list.find((e) => e.id === reg.activeTripId) || list.find((e) => e.id === currentId) || list[0];
    if (active.id !== currentId) {
      // 엔티티 저장소의 현재 여행이 레지스트리의 활성 여행과 다르면 활성 여행 스냅샷을 읽어 맞춘다
      const snap = snapshots.find((s) => s.id === active.id);
      const v = snap && snap.doc ? validateImportDoc(snap.doc) : { ok: false };
      if (v.ok) await this._loadDocInternal(v.doc, { source: 'switch', preservePhotos: true });
    }
    this.trips = list;
    this.activeTripId = active.id;
    if (this.state.trip) this.state.trip.tripId = active.id;
    await this._saveActiveSnapshot();
  }

  /** 1일차 공항 핀 누락 보완 — 시드 stop_1_1 에 좌표가 없던 예전 저장 데이터에 공항 좌표를 채운다 */
  async _repairSeedCoords() {
    const airport = this.state.stops.find((s) => s && s.id === 'stop_1_1' && s.type === 'stop'
      && (s.lat == null || s.lng == null) && String(s.title || '').includes('응우라라이 공항'));
    if (!airport) return false;
    const c = VERIFIED_COORDS.AIRPORT_DPS;
    airport.lat = c.lat; airport.lng = c.lng;
    airport.revision = (airport.revision || 0) + 1;
    airport.updatedAt = isoNow();
    await this._idbPut('stops', clone(airport));
    await this._addHistory({ entityType: 'stop', entityId: airport.id, change: 'update', summary: '시드 좌표 보완: 응우라라이 공항(1번 핀)' });
    await this._saveActiveSnapshot();
    return true;
  }

  /** 여행 목록(최신 메타 반영) */
  async listTrips() {
    await this._saveActiveSnapshot();
    return clone(this.trips);
  }

  getActiveTripId() { return this.activeTripId; }

  async switchTrip(id) {
    if (!id || id === this.activeTripId) return false;
    const target = await this._idbGet(TRIP_STORE, id);
    if (!target || !target.doc) throw new Error('여행을 찾을 수 없어요.');
    await this._saveActiveSnapshot();
    const v = validateImportDoc(target.doc);
    if (!v.ok) throw new Error(`여행 데이터를 읽을 수 없어요: ${v.errors[0]}`);
    this.activeTripId = id;
    await this._loadDocInternal(v.doc, { source: 'switch', preservePhotos: true });
    this._undoStack = [];
    await this._saveActiveSnapshot();
    this._notify('trip-switch');
    return true;
  }

  async createTrip({ title, startDate = '', endDate = '' } = {}) {
    const name = String(title || '').trim().slice(0, 80);
    if (!name) throw new Error('여행 이름을 입력하세요.');
    await this._saveActiveSnapshot();
    const doc = buildNewTripDoc({ title: name, startDate, endDate, id: genId('trip') });
    const v = validateImportDoc(doc);
    if (!v.ok) throw new Error(v.errors[0]);
    this.trips.push({ id: doc.tripId, title: name, startDate: doc.trip.startDate, endDate: doc.trip.endDate, updatedAt: doc.updatedAt, dayCount: doc.days.length, stopCount: 0, revision: 1 });
    this.activeTripId = doc.tripId;
    await this._loadDocInternal(doc, { source: 'new-trip', preservePhotos: true });
    this._undoStack = [];
    await this._saveActiveSnapshot();
    this._notify('trip-switch');
    return doc.tripId;
  }

  /**
   * 기본 시드 문서를 "새 여행"으로 추가하고 연다 — 지금 보고 있는 여행은 그대로 보존된다.
   * (기존 기기의 옛 시드를 덮어쓰지 않고, 최신 기본 일정을 별도 여행으로 엽니다)
   */
  async createTripFromSeed(seedDoc, { label = '최신 기본 일정으로 새 여행 만들기' } = {}) {
    if (!seedDoc) throw new Error('시드 문서가 없습니다.');
    await this._saveActiveSnapshot();
    const doc = clone(seedDoc);
    const id = genId('trip');
    doc.tripId = id;
    doc.revision = 1;
    doc.updatedAt = isoNow();
    const v = validateImportDoc(doc);
    if (!v.ok) throw new Error(v.errors[0]);
    const stopCount = doc.stops.filter((s) => s.type !== 'note').length;
    this.trips.push({
      id, title: doc.trip.title, startDate: doc.trip.startDate, endDate: doc.trip.endDate,
      updatedAt: doc.updatedAt, dayCount: doc.days.length, stopCount, revision: 1,
    });
    this.activeTripId = id;
    await this._loadDocInternal(doc, { source: 'seed', preservePhotos: true });
    this._undoStack = [];
    await this._saveActiveSnapshot();
    this._notify('trip-switch');
    return id;
  }

  async duplicateTrip(id = null) {
    const sid = id || this.activeTripId;
    // 다른 여행을 복제하더라도 지금 보는 여행의 최신 상태를 먼저 저장해 둔다 (유실 방지)
    await this._saveActiveSnapshot();
    const snap = await this._idbGet(TRIP_STORE, sid);
    if (!snap || !snap.doc) throw new Error('복제할 여행을 찾을 수 없어요.');
    const doc = clone(snap.doc);
    doc.tripId = genId('trip');
    doc.trip.title = `${doc.trip.title || '여행'} (복제)`.slice(0, 80);
    doc.revision = 1;
    doc.updatedAt = isoNow();
    doc.auditLog = [{ id: genId('chg'), entityType: 'trip', entityId: doc.tripId, change: 'duplicate', at: doc.updatedAt, summary: `여행 복제: ${doc.trip.title}` }];
    const v = validateImportDoc(doc);
    if (!v.ok) throw new Error(v.errors[0]);
    this.trips.push({ id: doc.tripId, title: doc.trip.title, startDate: doc.trip.startDate, endDate: doc.trip.endDate, updatedAt: doc.updatedAt, dayCount: doc.days.length, stopCount: doc.stops.filter((s) => s.type !== 'note').length, revision: 1 });
    this.activeTripId = doc.tripId;
    await this._loadDocInternal(doc, { source: 'duplicate', preservePhotos: true });
    this._undoStack = [];
    await this._saveActiveSnapshot();
    this._notify('trip-switch');
    return doc.tripId;
  }

  async renameTrip(id, title) {
    const name = String(title || '').trim().slice(0, 80);
    if (!name) throw new Error('여행 이름을 입력하세요.');
    if (id === this.activeTripId) {
      await this.updateTrip({ title: name }, { label: '여행 이름 수정', summary: `여행 이름: ${name}` });
      await this._saveActiveSnapshot();
      return true;
    }
    const snap = await this._idbGet(TRIP_STORE, id);
    if (!snap || !snap.doc) throw new Error('여행을 찾을 수 없어요.');
    snap.doc.trip.title = name;
    snap.doc.updatedAt = isoNow();
    snap.title = name;
    snap.updatedAt = snap.doc.updatedAt;
    await this._idbPut(TRIP_STORE, snap);
    const idx = this.trips.findIndex((e) => e.id === id);
    if (idx >= 0) this.trips[idx] = { ...this.trips[idx], title: name, updatedAt: snap.doc.updatedAt };
    await this._persistRegistry();
    this._notify('trips');
    return true;
  }

  async deleteTrip(id) {
    if (this.trips.length <= 1) throw new Error('마지막 여행은 삭제할 수 없어요. 최소 1개의 여행이 필요합니다.');
    if (!this.trips.some((e) => e.id === id)) throw new Error('여행을 찾을 수 없어요.');
    if (id === this.activeTripId) {
      const other = this.trips.find((e) => e.id !== id);
      const snap = await this._idbGet(TRIP_STORE, other.id);
      if (!snap || !snap.doc) throw new Error('다른 여행 데이터를 찾을 수 없어요.');
      const v = validateImportDoc(snap.doc);
      if (!v.ok) throw new Error(v.errors[0]);
      await this._idbDelete(TRIP_STORE, id);
      this.trips = this.trips.filter((e) => e.id !== id);
      this.activeTripId = other.id;
      await this._loadDocInternal(v.doc, { source: 'switch', preservePhotos: true });
      this._undoStack = [];
      await this._saveActiveSnapshot();
      this._notify('trip-switch');
      return true;
    }
    await this._idbDelete(TRIP_STORE, id);
    this.trips = this.trips.filter((e) => e.id !== id);
    await this._persistRegistry();
    this._notify('trips');
    return true;
  }

  // ----- 구독 -----

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify(reason = 'change') {
    for (const fn of Array.from(this._listeners)) {
      try { fn(this.state, reason); } catch (e) { /* 구독자 오류는 무시 */ }
    }
  }

  // ----- 읽기 -----

  getTrip() { return this.state.trip; }
  getRevision() { return this.state.trip ? this.state.trip.revision || 0 : 0; }
  getDays() { return [...this.state.days].sort((a, b) => (a.dayNum || 0) - (b.dayNum || 0)); }
  getDay(id) { return this.state.days.find((d) => d.id === id) || null; }
  getStop(id) { return this.state.stops.find((s) => s.id === id) || null; }
  getMember(personId) { return (this.state.trip?.members || []).find((m) => m.personId === personId) || null; }
  memberLabel(personId) {
    if (personId === 'seed') return '초기 데이터';
    if (personId === 'ai') return 'AI 패치';
    if (personId === 'legacy') return 'v1.0 백업';
    if (personId === 'system') return '시스템';
    const m = this.getMember(personId);
    return m ? m.label : (personId || '알 수 없음');
  }

  /** day·variant의 항목(장소 + 메모)을 order 순으로 */
  getVariantItems(dayId, variantId) {
    return this.state.stops
      .filter((s) => s.dayId === dayId && s.variantId === variantId)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id)));
  }

  getVariantStops(dayId, variantId) {
    return this.getVariantItems(dayId, variantId).filter((s) => s.type !== 'note');
  }

  getAdoptedVariant(dayId) {
    const day = this.getDay(dayId);
    if (!day) return null;
    return day.variants.find((v) => v.id === day.adoptedVariantId) || day.variants[0] || null;
  }

  getLeg(fromStopId, toStopId) {
    return this.state.legs.find((l) => l.fromStopId === fromStopId && l.toStopId === toStopId) || null;
  }

  legLookup() {
    return (fromId, toId) => this.getLeg(fromId, toId);
  }

  getRate(cur) {
    return (this.state.trip?.currencyRates || []).find((r) => r.cur === cur) || null;
  }

  nextOrder(dayId, variantId) {
    const items = this.state.stops.filter((s) => s.dayId === dayId && s.variantId === variantId);
    return items.reduce((m, s) => Math.max(m, Number(s.order) || 0), 0) + 1;
  }

  historyList(limit = 50) {
    return [...this.state.history].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
  }

  stats() {
    const s = this.state;
    const daysWithData = this.getDays().filter((d) => d.variants.some((v) => this.getVariantStops(d.id, v.id).length > 0)).length;
    return {
      days: s.days.length,
      daysWithData,
      stops: s.stops.filter((x) => x.type !== 'note').length,
      notes: s.stops.filter((x) => x.type === 'note').length,
      legs: s.legs.length,
      wishlist: s.wishlist.length,
      votes: s.votes.length,
      vouchers: s.vouchers.length,
      checklist: s.checklist.length,
      expenses: s.expenses.length,
      photos: s.photos.length,
      history: s.history.length,
      revision: this.getRevision(),
    };
  }

  // ----- 내부 쓰기 -----

  async _bumpTrip() {
    const t = this.state.trip;
    if (!t) return;
    t.revision = (t.revision || 0) + 1;
    t.updatedAt = isoNow();
    t.updatedBy = this.me;
    t.schemaVersion = SCHEMA_VERSION;
    await this._idbPut('meta', clone(t));
  }

  async _addHistory(entry) {
    const rec = {
      id: genId('chg'),
      revision: 1,
      updatedBy: entry.by || this.me,
      updatedAt: entry.at || isoNow(),
      schemaVersion: SCHEMA_VERSION,
      ...entry,
    };
    this.state.history.push(rec);
    await this._idbPut('history', clone(rec));
    return rec;
  }

  async _withGroup(label, fn) {
    if (this._group) return fn();
    this._group = { label, at: isoNow(), by: this.me, ops: [] };
    try {
      const result = await fn();
      const g = this._group;
      this._group = null;
      if (g.ops.length) {
        this._undoStack.push(g);
        if (this._undoStack.length > UNDO_LIMIT) this._undoStack.shift();
      }
      return result;
    } catch (e) {
      this._group = null;
      throw e;
    }
  }

  /**
   * 항목 1건 쓰기(추가/수정/삭제). next === null 이면 삭제.
   * revision 자동 증가 · updatedBy/updatedAt · history · Undo op 기록
   */
  async _write(storeName, id, next, { label = '변경', change, summary = '', entityType } = {}) {
    const arr = this.state[storeName];
    const idx = arr.findIndex((x) => x.id === id);
    const before = idx >= 0 ? clone(arr[idx]) : null;
    const now = isoNow();
    let after = null;
    if (next !== null && next !== undefined) {
      after = {
        ...next,
        id,
        revision: (before?.revision || 0) + 1,
        updatedBy: this.me,
        updatedAt: now,
        schemaVersion: SCHEMA_VERSION,
      };
    }

    if (after) {
      if (idx >= 0) arr[idx] = after; else arr.push(after);
      await this._idbPut(storeName, clone(after));
    } else if (idx >= 0) {
      arr.splice(idx, 1);
      await this._idbDelete(storeName, id);
    }

    const op = { store: storeName, id, before, after };
    if (this._group) {
      this._group.ops.push(op);
    } else {
      this._undoStack.push({ label: this._currentLabel || label, at: now, by: this.me, ops: [op] });
      if (this._undoStack.length > UNDO_LIMIT) this._undoStack.shift();
    }

    if (change !== false) {
      const kind = change || (before ? (after ? 'update' : 'delete') : 'add');
      await this._addHistory({
        entityType: entityType || storeName,
        entityId: id,
        change: kind,
        beforeRevision: before?.revision ?? null,
        afterRevision: after?.revision ?? null,
        summary: summary || `${label}`,
      });
    }
    await this._bumpTrip();
    this._notify(storeName);
    return after;
  }

  // ----- 여행 정보 -----

  async updateTrip(patch, { label = '여행 정보 수정', summary = '' } = {}) {
    return this._withGroup(label, async () => {
      const before = clone(this.state.trip);
      const next = { ...before, ...patch };
      const prevLabel = this._currentLabel;
      this._currentLabel = label;
      // meta 는 id 가 아니라 key='trip'
      const after = { ...next, revision: (before.revision || 0), updatedBy: this.me, updatedAt: isoNow(), schemaVersion: SCHEMA_VERSION };
      this.state.trip = after;
      await this._idbPut('meta', clone(after));
      const op = { store: 'meta', key: 'trip', id: 'trip', before, after: clone(after) };
      if (this._group) this._group.ops.push(op); else this._undoStack.push({ label, at: isoNow(), by: this.me, ops: [op] });
      await this._bumpTrip(); // revision = before+1
      op.after.revision = this.state.trip.revision; // Undo 시 현재 revision 과 비교할 값
      await this._addHistory({ entityType: 'trip', entityId: 'trip', change: 'update', beforeRevision: before.revision || null, afterRevision: op.after.revision, summary: summary || label });
      this._currentLabel = prevLabel;
      this._notify('trip');
      return this.state.trip;
    });
  }

  async setMe(personId) {
    if (!this.getMember(personId)) return false;
    this.me = personId;
    return true;
  }

  // ----- 멤버 관리 (추가 · 이름 수정 · 삭제) -----

  async addMember(label) {
    const name = String(label || '').trim().slice(0, 30);
    if (!name) throw new Error('멤버 이름을 입력하세요.');
    const members = [...(this.state.trip?.members || [])];
    const personId = genId('m');
    members.push({ personId, label: name, role: members.length ? 'editor' : 'owner' });
    await this.updateTrip({ members }, { label: '멤버 추가', summary: `멤버 추가: ${name}` });
    return personId;
  }

  async renameMember(personId, label) {
    const name = String(label || '').trim().slice(0, 30);
    if (!name) throw new Error('멤버 이름을 입력하세요.');
    const members = [...(this.state.trip?.members || [])];
    const idx = members.findIndex((m) => m.personId === personId);
    if (idx < 0) throw new Error('멤버를 찾을 수 없습니다.');
    const before = members[idx].label;
    members[idx] = { ...members[idx], label: name };
    await this.updateTrip({ members }, { label: '멤버 이름 수정', summary: `멤버 이름: ${before} → ${name}` });
    return true;
  }

  /** 멤버 삭제 — 최소 1명 유지. 투표·배정·지출 분담/결제자에서도 함께 정리한다. */
  async deleteMember(personId) {
    const members = [...(this.state.trip?.members || [])];
    if (members.length <= 1) throw new Error('멤버는 최소 1명 이상 있어야 해요.');
    const target = members.find((m) => m.personId === personId);
    if (!target) throw new Error('멤버를 찾을 수 없습니다.');
    await this._withGroup('멤버 삭제', async () => {
      const nextMembers = members.filter((m) => m.personId !== personId);
      await this.updateTrip({ members: nextMembers }, { label: '멤버 삭제', summary: `멤버 삭제: ${target.label}` });
      const votes = this.state.votes.filter((v) => v.personId === personId).map((v) => v.id);
      for (const vid of votes) await this._write('votes', vid, null, { change: false });
      const assigns = this.state.assignments.filter((a) => a.personId === personId).map((a) => a.id);
      for (const aid of assigns) await this._write('assignments', aid, null, { change: false });
      const fallbackPayer = nextMembers[0].personId;
      for (const e of [...this.state.expenses]) {
        const splits = (e.splits || []).filter((s) => s.personId !== personId);
        const payerId = e.payerId === personId ? fallbackPayer : e.payerId;
        if (payerId !== e.payerId || splits.length !== (e.splits || []).length) {
          await this._write('expenses', e.id, { ...e, payerId, splits }, { label: '멤버 삭제 정리', summary: `지출 정리: ${e.title}` });
        }
      }
      if (this.me === personId) this.me = fallbackPayer;
    });
    return true;
  }

  // ----- Day / Variant -----

  async updateDay(dayId, patch, { label = '일차 수정', summary = '' } = {}) {
    return this._withGroup(label, async () => {
      const before = this.getDay(dayId);
      if (!before) throw new Error('일차를 찾을 수 없습니다.');
      return this._write('days', dayId, { ...before, ...patch }, { label, summary: summary || label, entityType: 'day' });
    });
  }

  async addVariant(dayId, { fromVariantId, name } = {}) {
    return this._withGroup('대안 복제', async () => {
      const day = this.getDay(dayId);
      if (!day) throw new Error('일차를 찾을 수 없습니다.');
      const srcVariantId = fromVariantId || day.adoptedVariantId;
      const usedNames = new Set(day.variants.map((v) => v.name));
      let autoName = name;
      if (!autoName) {
        const letters = ['A안', 'B안', 'C안', 'D안', 'E안'];
        autoName = letters.find((l) => !usedNames.has(l)) || `대안 ${day.variants.length + 1}`;
      }
      const newVariantId = genId('var');
      const srcItems = this.getVariantItems(dayId, srcVariantId);
      const idMap = new Map();
      for (const it of srcItems) idMap.set(it.id, genId(it.type === 'note' ? 'note' : 'stop'));
      // 새 variant 등록
      await this._write('days', dayId, { ...day, variants: [...day.variants, { id: newVariantId, name: autoName }] }, { label: '대안 복제', summary: `${day.date} ${autoName} 복제(원본 ${srcVariantId})`, entityType: 'day' });
      for (const it of srcItems) {
        const copy = { ...clone(it), id: idMap.get(it.id), variantId: newVariantId };
        await this._write('stops', copy.id, copy, { label: '대안 복제', summary: `${autoName}에 장소 복제: ${it.title || it.text || it.id}`, entityType: 'stop' });
      }
      const srcLegs = this.state.legs.filter((l) => l.dayId === dayId && l.variantId === srcVariantId);
      for (const leg of srcLegs) {
        if (!idMap.has(leg.fromStopId) || !idMap.has(leg.toStopId)) continue;
        const nl = { ...clone(leg), id: genId('leg'), variantId: newVariantId, fromStopId: idMap.get(leg.fromStopId), toStopId: idMap.get(leg.toStopId) };
        await this._write('legs', nl.id, nl, { change: false });
      }
      return newVariantId;
    });
  }

  async adoptVariant(dayId, variantId) {
    return this._withGroup('대안 채택', async () => {
      const day = this.getDay(dayId);
      if (!day || !day.variants.some((v) => v.id === variantId)) throw new Error('대안을 찾을 수 없습니다.');
      const v = day.variants.find((x) => x.id === variantId);
      return this._write('days', dayId, { ...day, adoptedVariantId: variantId }, { label: '대안 채택', summary: `${day.date} 채택안을 '${v.name}'(으)로 변경`, entityType: 'day' });
    });
  }

  async deleteVariant(dayId, variantId) {
    return this._withGroup('대안 삭제', async () => {
      const day = this.getDay(dayId);
      if (!day) throw new Error('일차를 찾을 수 없습니다.');
      if (day.adoptedVariantId === variantId) throw new Error('채택안은 삭제할 수 없습니다. 먼저 다른 대안을 채택하세요.');
      if (day.variants.length <= 1) throw new Error('마지막 대안은 삭제할 수 없습니다.');
      const v = day.variants.find((x) => x.id === variantId);
      const items = this.getVariantItems(dayId, variantId);
      for (const it of items) await this._write('stops', it.id, null, { change: false });
      const legs = this.state.legs.filter((l) => l.dayId === dayId && l.variantId === variantId);
      for (const leg of legs) await this._write('legs', leg.id, null, { change: false });
      return this._write('days', dayId, { ...day, variants: day.variants.filter((x) => x.id !== variantId) }, { label: '대안 삭제', summary: `${day.date} '${v?.name || variantId}' 삭제`, entityType: 'day' });
    });
  }

  /**
   * 날짜 통이동/맞바꾸기 미리보기 (쓰기 없음)
   *  swap: dayA ↔ dayB 내용(대안·장소·메모·구간)을 맞바꿈
   *  move: from 내용을 to 로 통째로 이동 (to 의 기존 내용은 덮어쓰기)
   */
  previewDayTransfer(type, fromDayId, toDayId) {
    const a = this.getDay(fromDayId);
    const b = this.getDay(toDayId);
    if (!a || !b || a.id === b.id) return null;
    const listFixed = (dayId) => {
      const out = [];
      const d = this.getDay(dayId);
      if (!d) return out;
      for (const v of d.variants) {
        for (const s of this.getVariantStops(dayId, v.id)) {
          if (s.fixed || s.startTime) out.push({ id: s.id, title: s.title, startTime: s.startTime, fixed: !!s.fixed, variant: v.name, adopted: v.id === d.adoptedVariantId });
        }
      }
      return out;
    };
    const countStops = (dayId) => {
      const d = this.getDay(dayId);
      if (!d) return 0;
      return d.variants.reduce((n, v) => n + this.getVariantStops(dayId, v.id).length, 0);
    };
    const fromFixed = listFixed(fromDayId).map((f) => ({ ...f, fromDate: a.date, toDate: b.date }));
    const toFixed = listFixed(toDayId).map((f) => ({ ...f, fromDate: b.date, toDate: a.date }));
    return {
      type,
      from: { id: a.id, date: a.date, label: a.label, variants: a.variants.length, stops: countStops(a.id), fixed: fromFixed },
      to: { id: b.id, date: b.date, label: b.label, variants: b.variants.length, stops: countStops(b.id), fixed: toFixed },
      moves: type === 'swap'
        ? [...fromFixed.map((f) => ({ ...f, newDate: b.date })), ...toFixed.map((f) => ({ ...f, newDate: a.date }))]
        : fromFixed.map((f) => ({ ...f, newDate: b.date })),
      overwritten: type === 'move' ? toFixed.map((f) => ({ ...f, fromDate: b.date })) : [],
    };
  }

  async transferDay(type, fromDayId, toDayId) {
    return this._withGroup(type === 'swap' ? '날짜 맞바꾸기' : '날짜 통이동', async () => {
      const a = this.getDay(fromDayId);
      const b = this.getDay(toDayId);
      if (!a || !b || a.id === b.id) throw new Error('대상 일차가 올바르지 않습니다.');
      if (type === 'swap') {
        const aStops = this.state.stops.filter((s) => s.dayId === a.id).map(clone);
        const bStops = this.state.stops.filter((s) => s.dayId === b.id).map(clone);
        const aLegs = this.state.legs.filter((l) => l.dayId === a.id).map(clone);
        const bLegs = this.state.legs.filter((l) => l.dayId === b.id).map(clone);
        await this._write('days', a.id, { ...a, variants: b.variants, adoptedVariantId: b.adoptedVariantId }, { label: '날짜 맞바꾸기', summary: `${a.date} ↔ ${b.date} 내용 맞바꾸기`, entityType: 'day' });
        await this._write('days', b.id, { ...b, variants: a.variants, adoptedVariantId: a.adoptedVariantId }, { label: '날짜 맞바꾸기', summary: `${b.date} ↔ ${a.date} 내용 맞바꾸기`, entityType: 'day' });
        for (const s of aStops) await this._write('stops', s.id, { ...s, dayId: b.id }, { change: false });
        for (const s of bStops) await this._write('stops', s.id, { ...s, dayId: a.id }, { change: false });
        for (const l of aLegs) await this._write('legs', l.id, { ...l, dayId: b.id }, { change: false });
        for (const l of bLegs) await this._write('legs', l.id, { ...l, dayId: a.id }, { change: false });
        return { ok: true, type: 'swap' };
      }
      // move: from → to (to 기존 내용 삭제)
      const toStops = this.state.stops.filter((s) => s.dayId === b.id).map((s) => s.id);
      for (const id of toStops) await this._write('stops', id, null, { change: false });
      const toLegs = this.state.legs.filter((l) => l.dayId === b.id).map((l) => l.id);
      for (const id of toLegs) await this._write('legs', id, null, { change: false });
      const fromStops = this.state.stops.filter((s) => s.dayId === a.id).map(clone);
      for (const s of fromStops) await this._write('stops', s.id, { ...s, dayId: b.id }, { change: false });
      const fromLegs = this.state.legs.filter((l) => l.dayId === a.id).map(clone);
      for (const l of fromLegs) await this._write('legs', l.id, { ...l, dayId: b.id }, { change: false });
      const emptyVariant = { id: genId('var'), name: 'A안' };
      await this._write('days', a.id, { ...a, variants: [emptyVariant], adoptedVariantId: emptyVariant.id }, { label: '날짜 통이동', summary: `${a.date} 내용을 ${b.date}(으)로 이동 (${a.date}는 비움)`, entityType: 'day' });
      await this._write('days', b.id, { ...b, variants: a.variants, adoptedVariantId: a.adoptedVariantId }, { label: '날짜 통이동', summary: `${b.date} 내용을 ${a.date} 내용으로 교체`, entityType: 'day' });
      return { ok: true, type: 'move' };
    });
  }

  // ----- Stops / Notes -----

  async createStop(input, { label = '장소 추가' } = {}) {
    return this._withGroup(label, async () => {
      const day = this.getDay(input.dayId);
      if (!day) throw new Error('일차를 선택하세요.');
      const variantId = input.variantId || day.adoptedVariantId;
      if (!day.variants.some((v) => v.id === variantId)) throw new Error('대안을 찾을 수 없습니다.');
      const id = input.id || genId('stop');
      const order = input.order != null ? input.order : this.nextOrder(day.id, variantId);
      const rec = {
        ...defaultStopFields(),
        ...input,
        id, type: 'stop', dayId: day.id, variantId, order,
        title: String(input.title || '').trim() || '이름 없는 장소',
      };
      return this._write('stops', id, rec, { label, summary: `장소 추가: ${rec.title}`, entityType: 'stop' });
    });
  }

  async patchStop(id, patch, { label = '장소 수정', summary = '' } = {}) {
    return this._withGroup(label, async () => {
      const cur = this.getStop(id);
      if (!cur) throw new Error('장소를 찾을 수 없습니다.');
      const merged = { ...cur, ...patch };
      if (patch.planB && typeof patch.planB === 'object') merged.planB = { ...(cur.planB || {}), ...patch.planB };
      return this._write('stops', id, merged, { label, summary: summary || `${label}: ${cur.title || cur.text || id}`, entityType: cur.type === 'note' ? 'note' : 'stop' });
    });
  }

  /**
   * 시간 전용 팝업 저장 — 시작/종료 시각·체류·고정 여부를 한 번에 수정하고,
   * pushFollowing 이면 뒤따르는 "유동(고정 아님)" 일정의 시작 시각만 자동으로 밀어 준다.
   *  · 🔒 고정(fixed) 일정의 시작 시각은 절대 바꾸지 않는다 (그 뒤 유동 일정은 고정 일정 종료 기준으로 계산)
   *  · 앞 종료 + 이동시간 + 앞 여유(bufferMin) 기준. 이동시간이 미확인인 구간을 만나면 그 뒤는 건드리지 않고 멈춘다.
   *  · 모든 변경은 한 Undo 단계로 묶는다.
   * @returns {{saved: object, pushed: Array<{id,title,startTime}>, stoppedAt: string|null}}
   */
  async saveStopTime(id, patch, { pushFollowing = false, label = '시간 수정' } = {}) {
    return this._withGroup(label, async () => {
      const cur = this.getStop(id);
      if (!cur || cur.type === 'note') throw new Error('장소를 찾을 수 없습니다.');
      const next = { ...cur, ...patch };
      const saved = await this._write('stops', id, next, {
        label,
        summary: `${label}: ${cur.title || cur.id} ${next.startTime || '미정'}${next.endTime ? `~${next.endTime}` : ''}`,
        entityType: 'stop',
      });
      const pushed = [];
      let stoppedAt = null;
      if (pushFollowing && isValidTime(next.startTime)) {
        const stops = this.getVariantStops(cur.dayId, cur.variantId);
        const startIdx = stops.findIndex((s) => s.id === id);
        let prevEnd = parseTime(next.startTime) + effectiveDurationMin(next);
        let prevStop = this.getStop(id);
        for (let i = startIdx + 1; i < stops.length; i += 1) {
          const t = this.getStop(stops[i].id);
          if (!t) break;
          const leg = this.getLeg(prevStop.id, t.id);
          if (!legDurationUsable(leg, leg?.mode || 'car')) { stoppedAt = t.title || t.id; break; }
          // v1.9.2: 항공 구간은 비행시간이 앞의 항공 일정(출발~도착) 안에 들어 있어 다시 더하지 않는다
          const travel = leg?.mode === 'flight' ? 0 : (Number(leg.durationMin) || 0);
          const buffer = Number(prevStop.bufferMin) || 0;
          const arrive = prevEnd + travel + buffer;
          if (t.fixed) {
            // 고정 일정은 시작 시각을 건드리지 않는다 — 이미 늦었으면 실제 시작은 도착 시각
            const fixedStart = isValidTime(t.startTime) ? parseTime(t.startTime) : null;
            const actualStart = fixedStart != null ? Math.max(fixedStart, arrive) : arrive;
            prevEnd = actualStart + effectiveDurationMin(t);
          } else {
            const hhmm = formatTime(((arrive % 1440) + 1440) % 1440);
            const stay = effectiveDurationMin(t);
            // 직접 입력한 종료 시각(endTime)이 있으면 체류가 그대로 유지되도록 종료 시각도 같이 옮긴다
            const newEnd = isValidTime(t.endTime) ? formatTime((((arrive + stay) % 1440) + 1440) % 1440) : '';
            if (t.startTime !== hhmm || (newEnd && t.endTime !== newEnd)) {
              const nextT = { ...t, startTime: hhmm };
              if (newEnd) nextT.endTime = newEnd;
              await this._write('stops', t.id, nextT, {
                label,
                summary: `뒤 유동 일정 자동 밀기: ${t.title || t.id} → ${hhmm}${newEnd ? `~${newEnd}` : ''}`,
                entityType: 'stop',
              });
              pushed.push({ id: t.id, title: t.title, startTime: hhmm, ...(newEnd ? { endTime: newEnd } : {}) });
            }
            prevEnd = arrive + stay;
          }
          prevStop = t;
        }
      }
      return { saved, pushed, stoppedAt };
    });
  }

  /** 플랜 B 가 등록돼 있는지 (이름·메모·좌표 중 하나라도 있으면) */
  hasPlanB(stop) {
    const pb = stop && stop.planB;
    if (!pb) return false;
    return !!(String(pb.title || '').trim() || String(pb.memo || '').trim() || (isValidLat(pb.lat) && isValidLng(pb.lng)));
  }

  /**
   * 대안(플랜 B)으로 변경 — 현재 일정 ↔ 대안을 스왑하고 앞뒤 구간의 경로값을 비워 재계산되게 한다.
   * 스왑이므로 한 번 더 누르면 원래대로 돌아오고, Undo 1단계로도 복귀된다.
   */
  async swapPlanB(id) {
    return this._withGroup('대안(플랜 B)으로 변경', async () => {
      const cur = this.getStop(id);
      if (!cur || cur.type === 'note') throw new Error('장소를 찾을 수 없습니다.');
      if (!this.hasPlanB(cur)) throw new Error('등록된 대안이 없습니다.');
      const pb = cur.planB || {};
      const pbLat = isValidLat(pb.lat) ? pb.lat : null;
      const pbLng = isValidLng(pb.lng) ? pb.lng : null;
      const nextPlanB = { title: cur.title || '', lat: cur.lat ?? null, lng: cur.lng ?? null, memo: cur.memo || '' };
      const next = {
        ...cur,
        title: String(pb.title || '').trim() || cur.title,
        lat: pbLat,
        lng: pbLng,
        memo: pb.memo || '',
        planB: nextPlanB,
      };
      const saved = await this._write('stops', id, next, {
        label: '대안(플랜 B)으로 변경',
        summary: `플랜 B 전환: ${cur.title} → ${next.title}`,
        entityType: 'stop',
      });
      // 앞뒤 이동 구간의 경로 조회 값은 새 위치 기준으로 다시 계산되도록 비운다 (이동수단은 유지)
      const legs = this.state.legs.filter((l) => l.fromStopId === id || l.toStopId === id).map(clone);
      for (const leg of legs) {
        if (leg.durationMin == null && leg.source == null && leg.geometry == null) continue;
        await this._write('legs', leg.id, {
          ...leg, durationMin: null, roadDistanceM: null, source: null, status: '미확인', geometry: null, computedAt: null,
        }, { change: false });
      }
      return saved;
    });
  }

  async deleteStop(id, { label = '장소 삭제' } = {}) {
    return this._withGroup(label, async () => {
      const cur = this.getStop(id);
      if (!cur) return null;
      const legs = this.state.legs.filter((l) => l.fromStopId === id || l.toStopId === id).map((l) => l.id);
      for (const lid of legs) await this._write('legs', lid, null, { change: false });
      // 연결된 사진도 함께 삭제 (기기 로컬)
      const photos = this.state.photos.filter((p) => p.stopId === id).map((p) => p.id);
      for (const pid of photos) await this._write('photos', pid, null, { change: false });
      return this._write('stops', id, null, { label, summary: `${cur.type === 'note' ? '메모' : '장소'} 삭제: ${cur.title || cur.text || id}`, entityType: cur.type === 'note' ? 'note' : 'stop' });
    });
  }

  /** 같은 대안 안에서 순서를 위/아래로 한 칸 이동 (장소+메모 공통 순서). 고정 일정은 제자리 고정 */
  async reorderStop(id, dir) {
    return this._withGroup('순서 변경', async () => {
      const cur = this.getStop(id);
      if (!cur) throw new Error('장소를 찾을 수 없습니다.');
      if (cur.fixed) return { ok: false, reason: 'fixed' };
      const items = this.getVariantItems(cur.dayId, cur.variantId);
      // 유동 항목이 들어갈 수 있는 슬롯 — 고정 일정의 인덱스는 건너뛴다
      const movableSlots = [];
      items.forEach((it, i) => { if (!it.fixed) movableSlots.push(i); });
      const myPos = movableSlots.findIndex((i) => items[i].id === id);
      const swapPos = myPos + (dir === 'up' ? -1 : 1);
      if (myPos < 0 || swapPos < 0 || swapPos >= movableSlots.length) return { ok: false, reason: 'edge' };
      const reordered = [...items];
      const a = movableSlots[myPos];
      const b = movableSlots[swapPos];
      [reordered[a], reordered[b]] = [reordered[b], reordered[a]];
      for (let i = 0; i < reordered.length; i += 1) {
        const it = reordered[i];
        if ((it.order ?? 0) !== i + 1) {
          await this._write('stops', it.id, { ...it, order: i + 1 }, { label: '순서 변경', summary: `순서 변경: ${cur.title || cur.text || id} ${dir === 'up' ? '위로' : '아래로'}`, entityType: 'stop' });
        }
      }
      return { ok: true };
    });
  }

  /** 드래그: id 를 targetId 자리로 이동 (같은 일차·대안 안에서만). 고정 일정은 제자리 지킨다 */
  async moveStopRelative(id, targetId) {
    return this._withGroup('순서 변경', async () => {
      const cur = this.getStop(id);
      const tgt = this.getStop(targetId);
      if (!cur || !tgt || cur.dayId !== tgt.dayId || cur.variantId !== tgt.variantId || id === targetId) return { ok: false, reason: 'invalid' };
      if (cur.fixed) return { ok: false, reason: 'fixed' };
      const items = this.getVariantItems(cur.dayId, cur.variantId);
      const from = items.findIndex((x) => x.id === id);
      const to = items.findIndex((x) => x.id === targetId);
      if (from < 0 || to < 0) return { ok: false, reason: 'invalid' };
      const movableSlots = [];
      items.forEach((it, i) => { if (!it.fixed) movableSlots.push(i); });
      const movable = items.filter((it) => !it.fixed && it.id !== id);
      let slotFullIdx = null;
      if (from < to) slotFullIdx = movableSlots.find((i) => i >= to);
      else slotFullIdx = [...movableSlots].reverse().find((i) => i <= to);
      if (slotFullIdx == null || slotFullIdx === undefined) return { ok: false, reason: 'edge' };
      const insertAt = movableSlots.filter((i) => i < slotFullIdx).length;
      movable.splice(insertAt, 0, cur);
      const reordered = [...items];
      movableSlots.forEach((slot, k) => { reordered[slot] = movable[k]; });
      for (let i = 0; i < reordered.length; i += 1) {
        const it = reordered[i];
        if ((it.order ?? 0) !== i + 1) {
          await this._write('stops', it.id, { ...it, order: i + 1 }, { label: '순서 변경', summary: `순서 변경: ${cur.title || cur.text || id}`, entityType: 'stop' });
        }
      }
      return { ok: true };
    });
  }

  async moveStopToDay(id, targetDayId, { variantId } = {}) {
    return this._withGroup('날짜 이동', async () => {
      const cur = this.getStop(id);
      const day = this.getDay(targetDayId);
      if (!cur || !day) throw new Error('대상 일차를 찾을 수 없습니다.');
      const vid = variantId || day.adoptedVariantId;
      const order = this.nextOrder(day.id, vid);
      return this._write('stops', id, { ...cur, dayId: day.id, variantId: vid, order }, { label: '날짜 이동', summary: `날짜 이동: ${cur.title || '메모'} → ${day.date}`, entityType: 'stop' });
    });
  }

  async createNote(dayId, variantId, text, { label = '메모 추가' } = {}) {
    return this._withGroup(label, async () => {
      const day = this.getDay(dayId);
      if (!day) throw new Error('일차를 선택하세요.');
      const vid = variantId || day.adoptedVariantId;
      const id = genId('note');
      const rec = { id, type: 'note', dayId: day.id, variantId: vid, order: this.nextOrder(day.id, vid), text: String(text || '').trim() };
      return this._write('stops', id, rec, { label, summary: `메모 추가: ${rec.text.slice(0, 24)}`, entityType: 'note' });
    });
  }

  // ----- Legs -----

  /** 구간 leg 반환 (없으면 생성해서 저장) */
  async ensureLeg(dayId, variantId, fromStopId, toStopId) {
    const existing = this.getLeg(fromStopId, toStopId);
    if (existing) return existing;
    const rec = { ...defaultLegFields(), id: genId('leg'), dayId, variantId, fromStopId, toStopId };
    return this._write('legs', rec.id, rec, { change: false });
  }

  async updateLeg(dayId, variantId, fromStopId, toStopId, patch, { label = '이동 구간 수정' } = {}) {
    return this._withGroup(label, async () => {
      let leg = this.getLeg(fromStopId, toStopId);
      if (!leg) {
        leg = { ...defaultLegFields(), id: genId('leg'), dayId, variantId, fromStopId, toStopId };
      }
      const merged = { ...leg, ...patch };
      const fromStop = this.getStop(fromStopId);
      const toStop = this.getStop(toStopId);
      return this._write('legs', leg.id, merged, { label, summary: `${label}: ${fromStop?.title || fromStopId} → ${toStop?.title || toStopId}`, entityType: 'leg' });
    });
  }

  /**
   * 하루 일괄 조회 결과를 한 번에 저장한다 (한 Undo 단계로 묶음).
   * updates: [{ fromId, toId, mode, durationMin, roadDistanceM, source, travelMode, status, geometry, computedAt }]
   */
  async applyLegUpdates(updates, { label = '이 날 구간 전체 조회' } = {}) {
    return this._withGroup(label, async () => {
      const saved = [];
      for (const u of updates || []) {
        const fromStop = this.getStop(u.fromId);
        const toStop = this.getStop(u.toId);
        if (!fromStop || !toStop) continue;
        let leg = this.getLeg(u.fromId, u.toId);
        if (!leg) {
          leg = { ...defaultLegFields(), id: genId('leg'), dayId: fromStop.dayId, variantId: fromStop.variantId, fromStopId: u.fromId, toStopId: u.toId, mode: u.mode || 'car' };
        }
        const merged = {
          ...leg,
          mode: u.mode || leg.mode || 'car',
          durationMin: u.durationMin,
          roadDistanceM: u.roadDistanceM != null ? u.roadDistanceM : null,
          source: u.source || null,
          travelMode: u.travelMode || leg.travelMode || null,
          status: u.status || '확인',
          geometry: u.geometry || null,
          computedAt: u.computedAt || isoNow(),
        };
        const rec = await this._write('legs', leg.id, merged, {
          label,
          summary: `${label}: ${fromStop.title || fromStop.id} → ${toStop.title || toStop.id}`,
          entityType: 'leg',
        });
        saved.push(rec);
      }
      return saved;
    });
  }

  /**
   * 시작 시각 일괄 배치 적용 (한 Undo 단계).
   * 🔒 고정(fixed) 항목과 이미 시작 시각이 입력된 항목은 이중으로 보호해 절대 덮어쓰지 않는다.
   * changes: [{ id, to, dayOffset?, endTime? }]
   */
  async applyStartTimePlan(changes, { label = '시작 시각 일괄 배치' } = {}) {
    return this._withGroup(label, async () => {
      const applied = [];
      for (const ch of changes || []) {
        const cur = this.getStop(ch.id);
        if (!cur || cur.type === 'note') continue;
        if (cur.fixed) continue;
        if (isValidTime(cur.startTime)) continue;
        if (!isValidTime(ch.to)) continue;
        const next = { ...cur, startTime: ch.to };
        if (ch.endTime && isValidTime(ch.endTime) && isValidTime(cur.endTime)) next.endTime = ch.endTime;
        const rec = await this._write('stops', ch.id, next, {
          label,
          summary: `${label}: ${cur.title || cur.id} → ${ch.to}${ch.dayOffset ? ` (+${ch.dayOffset}일)` : ''}`,
          entityType: 'stop',
        });
        applied.push(rec);
      }
      return applied;
    });
  }

  // ----- Wishlist / Votes -----

  async addWish(input) {
    return this._withGroup('후보 추가', async () => {
      const rec = {
        id: genId('w'),
        title: String(input.title || '').trim() || '이름 없는 후보',
        cat: input.cat || 'etc',
        lat: isValidLat(input.lat) ? input.lat : null,
        lng: isValidLng(input.lng) ? input.lng : null,
        memo: input.memo || '',
      };
      return this._write('wishlist', rec.id, rec, { label: '후보 추가', summary: `후보 추가: ${rec.title}`, entityType: 'wishlist' });
    });
  }

  async updateWish(id, patch, { label = '후보 수정' } = {}) {
    return this._withGroup(label, async () => {
      const cur = this.state.wishlist.find((w) => w.id === id);
      if (!cur) throw new Error('후보를 찾을 수 없습니다.');
      return this._write('wishlist', id, { ...cur, ...patch }, { label, summary: `${label}: ${cur.title}`, entityType: 'wishlist' });
    });
  }

  async deleteWish(id) {
    return this._withGroup('후보 삭제', async () => {
      const cur = this.state.wishlist.find((w) => w.id === id);
      if (!cur) return null;
      const votes = this.state.votes.filter((v) => v.candidateId === id);
      for (const v of votes) await this._write('votes', v.id, null, { change: false });
      return this._write('wishlist', id, null, { label: '후보 삭제', summary: `후보 삭제: ${cur.title}`, entityType: 'wishlist' });
    });
  }

  /** 후보 × personId 조합당 1표 토글 */
  async toggleVote(candidateId, personId) {
    return this._withGroup('투표', async () => {
      const id = `${candidateId}__${personId}`;
      const existing = this.state.votes.find((v) => v.id === id);
      if (existing) {
        await this._write('votes', id, null, { label: '투표 취소', summary: `투표 취소: ${candidateId} · ${this.memberLabel(personId)}`, entityType: 'vote' });
        return false;
      }
      const rec = { id, candidateId, personId, at: isoNow() };
      await this._write('votes', id, rec, { label: '투표', summary: `투표: ${candidateId} · ${this.memberLabel(personId)}`, entityType: 'vote' });
      return true;
    });
  }

  votesFor(candidateId) {
    return this.state.votes.filter((v) => v.candidateId === candidateId).map((v) => v.personId);
  }

  async promoteWish(candidateId, dayId, variantId) {
    const w = this.state.wishlist.find((x) => x.id === candidateId);
    if (!w) throw new Error('후보를 찾을 수 없습니다.');
    const day = this.getDay(dayId);
    return this.createStop({
      dayId: day.id, variantId: variantId || day.adoptedVariantId,
      title: w.title, cat: w.cat, lat: w.lat, lng: w.lng, address: '', memo: w.memo || '',
    }, { label: '후보 → 일정 추가' });
  }

  // ----- Checklist / Assignments / Vouchers -----

  async addCheck(group, text) {
    return this._withGroup('체크 항목 추가', async () => {
      const rec = { id: genId('c'), group: group || '짐', text: String(text || '').trim(), done: false, doneBy: null };
      return this._write('checklist', rec.id, rec, { label: '체크 항목 추가', summary: `체크리스트: ${rec.text.slice(0, 24)}`, entityType: 'checklist' });
    });
  }

  async toggleCheck(id) {
    return this._withGroup('체크', async () => {
      const cur = this.state.checklist.find((c) => c.id === id);
      if (!cur) throw new Error('항목을 찾을 수 없습니다.');
      const done = !cur.done;
      return this._write('checklist', id, { ...cur, done, doneBy: done ? this.me : null, doneAt: done ? isoNow() : null }, { label: done ? '체크 완료' : '체크 해제', summary: `${done ? '완료' : '해제'}: ${cur.text.slice(0, 24)}`, entityType: 'checklist' });
    });
  }

  async deleteCheck(id) {
    return this._withGroup('체크 항목 삭제', async () => {
      const cur = this.state.checklist.find((c) => c.id === id);
      if (!cur) return null;
      return this._write('checklist', id, null, { label: '체크 항목 삭제', summary: `체크 삭제: ${cur.text.slice(0, 24)}`, entityType: 'checklist' });
    });
  }

  async addAssignment(role, personId, detail = '') {
    return this._withGroup('배정 추가', async () => {
      const rec = { id: genId('a'), role: String(role || '').trim() || '역할', personId: personId || this.me, detail: detail || '' };
      return this._write('assignments', rec.id, rec, { label: '배정 추가', summary: `배정: ${rec.role} · ${this.memberLabel(rec.personId)}`, entityType: 'assignment' });
    });
  }

  async updateAssignment(id, patch) {
    return this._withGroup('배정 수정', async () => {
      const cur = this.state.assignments.find((a) => a.id === id);
      if (!cur) throw new Error('배정을 찾을 수 없습니다.');
      return this._write('assignments', id, { ...cur, ...patch }, { label: '배정 수정', summary: `배정 수정: ${cur.role}`, entityType: 'assignment' });
    });
  }

  async deleteAssignment(id) {
    return this._withGroup('배정 삭제', async () => {
      const cur = this.state.assignments.find((a) => a.id === id);
      if (!cur) return null;
      return this._write('assignments', id, null, { label: '배정 삭제', summary: `배정 삭제: ${cur.role}`, entityType: 'assignment' });
    });
  }

  /** 바우처·예약번호 보관함 — 기기 로컬(IndexedDB) 전용, 내보내기 기본 제외 */
  async addVoucher(input) {
    return this._withGroup('바우처 추가', async () => {
      const rec = {
        id: genId('v'),
        title: String(input.title || '').trim() || '이름 없는 바우처',
        ref: input.ref || '',
        date: input.date || '',
        fileKey: input.fileKey || '',
        memo: input.memo || '',
      };
      return this._write('vouchers', rec.id, rec, { label: '바우처 추가', summary: `바우처 추가: ${rec.title}`, entityType: 'voucher' });
    });
  }

  async deleteVoucher(id) {
    return this._withGroup('바우처 삭제', async () => {
      const cur = this.state.vouchers.find((v) => v.id === id);
      if (!cur) return null;
      return this._write('vouchers', id, null, { label: '바우처 삭제', summary: `바우처 삭제: ${cur.title}`, entityType: 'voucher' });
    });
  }

  // ----- Expenses / Rates -----

  async updateRates(rates, { label = '환율 수정' } = {}) {
    const trip = this.state.trip;
    return this.updateTrip({ currencyRates: rates }, { label, summary: `${label} (기준일 포함 스냅샷)` });
  }

  async addExpense(input) {
    return this._withGroup('지출 추가', async () => {
      const rec = {
        id: genId('e'),
        date: input.date || '',
        title: String(input.title || '').trim() || '지출',
        currency: input.currency || 'KRW',
        amount: Number(input.amount) || 0,
        payerId: input.payerId || this.me,
        category: input.category || '기타',
        splits: Array.isArray(input.splits) ? input.splits : [],
        rateToKRW: Number(input.rateToKRW) || 0,
        rateAsOf: input.rateAsOf || '',
        roundingRule: input.roundingRule || DEFAULT_ROUNDING_RULE,
        settlement: input.settlement || { prepaid: false, refunded: false, transferred: false },
      };
      return this._write('expenses', rec.id, rec, { label: '지출 추가', summary: `지출: ${rec.title} ${rec.amount} ${rec.currency}`, entityType: 'expense' });
    });
  }

  async deleteExpense(id) {
    return this._withGroup('지출 삭제', async () => {
      const cur = this.state.expenses.find((e) => e.id === id);
      if (!cur) return null;
      return this._write('expenses', id, null, { label: '지출 삭제', summary: `지출 삭제: ${cur.title}`, entityType: 'expense' });
    });
  }

  // ----- Photos (기기 로컬) -----

  async addPhoto(stopId, { dataUrl, width, height, caption = '' }) {
    return this._withGroup('사진 추가', async () => {
      const stop = this.getStop(stopId);
      if (!stop) throw new Error('장소를 찾을 수 없습니다.');
      const rec = { id: genId('photo'), stopId, dataUrl, width: width || null, height: height || null, caption, createdAt: isoNow() };
      const saved = await this._write('photos', rec.id, rec, { label: '사진 추가', summary: `사진 추가: ${stop.title || stop.id}`, entityType: 'photo' });
      const photoIds = [...(stop.photoIds || []), rec.id];
      await this._write('stops', stopId, { ...stop, photoIds }, { label: '사진 추가', summary: `사진 연결: ${stop.title || stop.id}`, entityType: 'stop' });
      return saved;
    });
  }

  async deletePhoto(photoId) {
    return this._withGroup('사진 삭제', async () => {
      const photo = this.state.photos.find((p) => p.id === photoId);
      if (!photo) return null;
      const stop = this.getStop(photo.stopId);
      if (stop) {
        await this._write('stops', photo.stopId, { ...stop, photoIds: (stop.photoIds || []).filter((x) => x !== photoId) }, { label: '사진 삭제', summary: `사진 제거: ${stop.title || stop.id}`, entityType: 'stop' });
      }
      return this._write('photos', photoId, null, { label: '사진 삭제', summary: '사진 삭제', entityType: 'photo' });
    });
  }

  // ----- Undo (내 변경만) -----

  canUndo() { return this._undoStack.length > 0; }
  undoDepth() { return this._undoStack.length; }
  undoLabel() { return this._undoStack.length ? this._undoStack[this._undoStack.length - 1].label : ''; }

  async undo() {
    const entry = this._undoStack[this._undoStack.length - 1];
    if (!entry) return { ok: false, reason: '되돌릴 변경이 없습니다.', applied: 0, skipped: [] };
    // Undo는 "현재 사용자의 변경만" 역적용한다. 다른 사람이 만든 변경은 건너뛰고 그대로 둔다.
    if (entry.by && entry.by !== this.me) {
      return { ok: false, reason: `다른 사람(${this.memberLabel(entry.by)})의 변경은 되돌릴 수 없어요 — 내 변경만 Undo할 수 있습니다.`, applied: 0, skipped: [{ store: '*', id: entry.label, reason: '다른 사용자의 변경' }] };
    }
    this._undoStack.pop();
    if (entry.snapshot) {
      const v = validateImportDoc(entry.snapshot);
      if (!v.ok) return { ok: false, reason: '백업 스냅샷을 복원할 수 없습니다.', applied: 0, skipped: [] };
      await this._loadDocInternal(v.doc, { source: 'undo', preservePhotos: true });
      await this._saveActiveSnapshot();
      this._notify('undo');
      return { ok: true, applied: 1, skipped: [], label: entry.label };
    }
    const skipped = [];
    let applied = 0;
    const now = isoNow();
    for (const op of [...entry.ops].reverse()) {
      if (op.store === 'meta') {
        // trip meta 되돌리기
        const cur = this.state.trip;
        if (!cur || !op.after || cur.revision !== op.after.revision) { skipped.push({ store: 'meta', id: 'trip', reason: '이후 변경으로 보호' }); continue; }
        const restored = { ...clone(op.before), revision: cur.revision + 1, updatedBy: this.me, updatedAt: now, schemaVersion: SCHEMA_VERSION };
        this.state.trip = restored;
        await this._idbPut('meta', clone(restored));
        applied += 1;
        continue;
      }
      const arr = this.state[op.store];
      if (!arr) { skipped.push({ store: op.store, id: op.id, reason: '알 수 없는 저장소' }); continue; }
      const idx = arr.findIndex((x) => x.id === op.id);
      const cur = idx >= 0 ? arr[idx] : null;

      if (op.before === null) {
        // 추가였음 → 삭제
        if (!cur) { applied += 1; continue; }
        if (cur.revision !== op.after.revision || cur.updatedBy !== op.after.updatedBy) {
          skipped.push({ store: op.store, id: op.id, reason: '이후/다른 사용자 변경이 있어 보호' });
          continue;
        }
        arr.splice(idx, 1);
        await this._idbDelete(op.store, op.id);
        applied += 1;
      } else if (op.after === null) {
        // 삭제였음 → 복원
        if (cur) { skipped.push({ store: op.store, id: op.id, reason: '같은 id가 다시 생겨 보호' }); continue; }
        const restored = { ...clone(op.before), revision: (op.before.revision || 0) + 1, updatedBy: this.me, updatedAt: now, schemaVersion: SCHEMA_VERSION };
        arr.push(restored);
        await this._idbPut(op.store, clone(restored));
        applied += 1;
      } else {
        // 수정이었음 → 되돌리기
        if (!cur) { skipped.push({ store: op.store, id: op.id, reason: '항목이 사라져 보호' }); continue; }
        if (cur.revision !== op.after.revision || cur.updatedBy !== op.after.updatedBy) {
          skipped.push({ store: op.store, id: op.id, reason: '다른 사용자의 더 새로운 변경이 있어 보호' });
          continue;
        }
        const restored = { ...clone(op.before), revision: cur.revision + 1, updatedBy: this.me, updatedAt: now, schemaVersion: SCHEMA_VERSION };
        arr[idx] = restored;
        await this._idbPut(op.store, clone(restored));
        applied += 1;
      }
    }
    if (applied > 0) {
      await this._addHistory({
        entityType: 'undo', entityId: 'undo', change: 'undo',
        summary: `되돌리기: ${entry.label}${skipped.length ? ` (보호된 항목 ${skipped.length}건 건너뜀)` : ''}`,
      });
      await this._bumpTrip();
      this._notify('undo');
      return { ok: true, applied, skipped, label: entry.label };
    }
    return { ok: false, reason: '다른 사용자의 최신 변경이 있어 되돌리지 않았습니다.', applied: 0, skipped, label: entry.label };
  }

  // ----- 내보내기 -----

  /**
   * v1.1 문서로 내보내기
   * @param {{includeSensitive?:boolean, includeMemos?:boolean, includePhotos?:boolean}} opts
   *   기본값은 모두 false (동행자용·AI용 안전 기본값)
   */
  exportDoc({ includeSensitive = false, includeMemos = false, includePhotos = false } = {}) {
    const trip = this.state.trip;
    if (!trip) throw new Error('여행 데이터가 없습니다.');
    const days = this.getDays().map((d) => ({
      id: d.id, revision: d.revision, updatedBy: d.updatedBy, updatedAt: d.updatedAt,
      dayNum: d.dayNum, date: d.date, label: d.label, adoptedVariantId: d.adoptedVariantId,
      variants: d.variants.map((v) => ({
        id: v.id, name: v.name,
        stopIds: this.getVariantStops(d.id, v.id).map((s) => s.id),
      })),
    }));
    const stops = [...this.state.stops]
      .sort((a, b) => String(a.dayId).localeCompare(String(b.dayId)) || (a.order ?? 0) - (b.order ?? 0))
      .map((s) => {
        if (s.type === 'note') {
          return { id: s.id, revision: s.revision, updatedBy: s.updatedBy, updatedAt: s.updatedAt, type: 'note', dayId: s.dayId, variantId: s.variantId, order: s.order, text: includeMemos ? s.text : '' };
        }
        const out = {
          id: s.id, revision: s.revision, updatedBy: s.updatedBy, updatedAt: s.updatedAt,
          type: 'stop', dayId: s.dayId, variantId: s.variantId, order: s.order,
          title: s.title, cat: s.cat, fixed: !!s.fixed, startTime: s.startTime || '',
          durationMin: s.durationMin, bufferMin: s.bufferMin,
          lat: s.lat ?? null, lng: s.lng ?? null, address: s.address || '',
          vendorContact: s.vendorContact || '', whatsappUrl: s.whatsappUrl || '', klookUrl: s.klookUrl || '',
          bookingStatus: s.bookingStatus || '', aiHighlights: s.aiHighlights || '', hoursNote: s.hoursNote || '',
          planB: { title: s.planB?.title || '', lat: s.planB?.lat ?? null, lng: s.planB?.lng ?? null, memo: includeMemos ? (s.planB?.memo || '') : '' },
        };
        if (s.duplicateFlag) out.duplicateFlag = s.duplicateFlag;
        if (s.endTime) out.endTime = s.endTime;
        // Google Places 상세(선택) — 값이 있을 때만 내보낸다(기존 내보내기 모양 유지)
        if (s.googleMapsURI) out.googleMapsURI = s.googleMapsURI;
        if (s.googlePlaceId) out.googlePlaceId = s.googlePlaceId;
        if (s.phone) out.phone = s.phone;
        if (s.openingHours) out.openingHours = s.openingHours;
        if (s.websiteUri) out.websiteUri = s.websiteUri;
        if (s.googleRating != null) out.googleRating = s.googleRating;
        if (s.googleRatingCount != null) out.googleRatingCount = s.googleRatingCount;
        if (s.googlePhotoName) out.googlePhotoName = s.googlePhotoName;
        if (includeMemos) out.memo = s.memo || '';
        if (includeSensitive) out.bookingRef = s.bookingRef || '';
        if (includePhotos) out.photoIds = s.photoIds || [];
        return out;
      });
    const legs = this.state.legs.map((l) => ({
      id: l.id, revision: l.revision, updatedBy: l.updatedBy, updatedAt: l.updatedAt,
      dayId: l.dayId, variantId: l.variantId, fromStopId: l.fromStopId, toStopId: l.toStopId,
      mode: l.mode, distanceM: l.roadDistanceM ?? null, durationMin: l.durationMin ?? null,
      source: l.source || null, status: l.status || '미확인', geometry: l.geometry || null, computedAt: l.computedAt || null,
    }));
    const doc = {
      schemaVersion: SCHEMA_VERSION,
      tripId: trip.tripId || 'trip_local_001',
      revision: trip.revision || 0,
      updatedAt: trip.updatedAt || isoNow(),
      exportedAt: isoNow(),
      privacy: {
        bookingRefIncluded: !!includeSensitive,
        vouchersIncluded: !!includeSensitive,
        memosIncluded: !!includeMemos,
        photosIncluded: !!includePhotos,
        note: '사진·바우처는 기기 로컬(IndexedDB)이 기본입니다. JSON에는 위 설정에 따라 포함됩니다.',
      },
      trip: {
        title: trip.title, startDate: trip.startDate, endDate: trip.endDate,
        endDateStatus: trip.endDateStatus || '', returnDateStatus: trip.returnDateStatus || '',
        homeTz: trip.homeTz, localTz: trip.localTz,
        seedVersion: trip.seedVersion || '',
        members: clone(trip.members || []),
        currencyRates: clone(trip.currencyRates || []),
      },
      days, stops, legs,
      wishlist: clone(this.state.wishlist),
      votes: clone(this.state.votes),
      assignments: clone(this.state.assignments),
      checklist: clone(this.state.checklist),
      expenses: clone(this.state.expenses),
      auditLog: clone(this.state.history.slice(-200)),
    };
    if (includeSensitive) doc.vouchers = clone(this.state.vouchers);
    if (includePhotos) {
      doc.photos = clone(this.state.photos.map((p) => ({ id: p.id, stopId: p.stopId, dataUrl: p.dataUrl, width: p.width, height: p.height, caption: p.caption || '', createdAt: p.createdAt })));
    }
    return doc;
  }

  exportJSON(opts) {
    return JSON.stringify(this.exportDoc(opts), null, 2);
  }

  // ----- 가져오기 -----

  /** 로컬 여행 목록에서 같은 tripId를 찾는다 (없으면 null) */
  findTripById(tripId) {
    const id = String(tripId || '');
    if (!id) return null;
    return (this.trips || []).find((e) => e.id === id) || null;
  }

  /**
   * 가져오기 전 진단 — 같은 tripId가 이 기기에 있는지 + revision 비교 재료 + 복제용 새 tripId 제안.
   * 있으면 UI가 「기존 여행 업데이트 / 새 여행으로 복제 / 취소」를 고르게 한다.
   */
  async inspectImportTarget(rawDoc) {
    await this._saveActiveSnapshot();
    const doc = rawDoc || {};
    const tripId = String(doc.tripId || '');
    const existing = this.findTripById(tripId);
    const active = !!existing && this.activeTripId === tripId;
    const live = active && this.state.trip ? (Number(this.state.trip.revision) || existing.revision) : null;
    const newTripId = makeTripId({
      startDate: (doc.trip && doc.trip.startDate) || '',
      title: (doc.trip && doc.trip.title) || '',
      sourceTripId: tripId,
      taken: (this.trips || []).map((e) => e.id).concat([tripId]),
    });
    return {
      exists: !!existing,
      tripId,
      active,
      currentRevision: existing ? (live != null ? live : (Number(existing.revision) || 0)) : null,
      currentTitle: existing ? existing.title || '' : '',
      currentUpdatedAt: existing ? existing.updatedAt || '' : '',
      incomingRevision: Number(doc.revision) || 0,
      incomingUpdatedAt: doc.updatedAt || '',
      incomingTitle: (doc.trip && doc.trip.title) || '',
      newTripId,
    };
  }

  /**
   * JSON 문서 적재.
   *  · mode='update'(기본): 같은 tripId의 여행이 이 기기에 있으면 그 여행 자리로(있으면 그 여행으로 전환), 없으면 지금 보고 있는 여행 자리를 채운다.
   *  · mode='clone': 새 tripId(trp_YYYYMMDD_지역slug)를 발급해 「새 여행」으로 복제하고 그 여행을 연다.
   */
  async importDoc(rawDoc, { label = 'JSON 가져오기', mode = 'update', newTripId = null } = {}) {
    const v = validateImportDoc(rawDoc);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings, summary: null };
    const incomingId = String(v.doc.tripId || '');

    if (mode === 'clone') {
      await this._saveActiveSnapshot();
      const doc = clone(v.doc);
      const id = String(newTripId || '').trim() || makeTripId({
        startDate: (doc.trip && doc.trip.startDate) || '', title: (doc.trip && doc.trip.title) || '',
        sourceTripId: incomingId, taken: (this.trips || []).map((e) => e.id),
      });
      if (this.findTripById(id)) return { ok: false, errors: [`이미 쓰고 있는 tripId입니다: ${id}`], warnings: [], summary: null };
      doc.tripId = id;
      doc.revision = 1;
      doc.updatedAt = isoNow();
      if (doc.trip) doc.trip.title = `${doc.trip.title || '여행'} (복제)`.slice(0, 80);
      doc.auditLog = [{ id: genId('chg'), entityType: 'trip', entityId: id, change: 'import-clone', at: doc.updatedAt, summary: `JSON 가져오기로 새 여행 복제 (원본 ${incomingId})` }];
      const v2 = validateImportDoc(doc);
      if (!v2.ok) return { ok: false, errors: v2.errors, warnings: v2.warnings, summary: null };
      this.trips.push({
        id, title: doc.trip.title, startDate: doc.trip.startDate, endDate: doc.trip.endDate,
        updatedAt: doc.updatedAt, dayCount: doc.days.length,
        stopCount: doc.stops.filter((s) => s.type !== 'note').length, revision: 1,
      });
      this.activeTripId = id;
      await this._loadDocInternal(doc, { source: 'import-clone', preservePhotos: true });
      this._undoStack = [];
      await this._saveActiveSnapshot();
      this._notify('trip-switch');
      return { ok: true, errors: [], warnings: v2.warnings, summary: v2.summary, mode: 'clone', tripId: id };
    }

    // 같은 tripId의 여행이 다른 자리에 있으면 그 여행으로 전환한 뒤 그 자리에 적재한다
    const existing = this.findTripById(incomingId);
    if (existing && existing.id !== this.activeTripId) {
      await this.switchTrip(existing.id);
    }
    const snapshot = this.exportDoc({ includeSensitive: true, includeMemos: true, includePhotos: true });
    await this._loadDocInternal(v.doc, { source: 'import', preservePhotos: true });
    // 다중 여행: 가져온 문서는 지금 보고 있는 여행 자리를 그대로 채운다 (활성 여행 id 유지)
    if (this.activeTripId) {
      this.state.trip.tripId = this.activeTripId;
      await this._idbPut('meta', clone(this.state.trip));
      await this._saveActiveSnapshot();
    }
    // 전체 교체는 전체 스냅샷 Undo 로 보관
    this._undoStack.push({ label, at: isoNow(), by: this.me, ops: [], snapshot });
    if (this._undoStack.length > UNDO_LIMIT) this._undoStack.shift();
    this._notify('import');
    return { ok: true, errors: [], warnings: v.warnings, summary: v.summary, mode: 'update', tripId: this.activeTripId };
  }

  /** 문서를 스토어 + IndexedDB 에 통째로 적재 (revision/updatedBy 등 정규화) */
  async _loadDocInternal(doc, { source = 'import', clearPhotos = false, preservePhotos = false } = {}) {
    const now = isoNow();
    const tripIn = doc.trip || {};
    const trip = {
      key: 'trip',
      schemaVersion: SCHEMA_VERSION,
      tripId: doc.tripId || tripIn.tripId || 'trip_local_001',
      revision: doc.revision || 1,
      updatedBy: source === 'seed' ? 'seed' : this.me,
      updatedAt: doc.updatedAt || now,
      createdAt: tripIn.createdAt || now,
      title: tripIn.title || '이름 없는 여행',
      startDate: tripIn.startDate || '',
      endDate: tripIn.endDate || '',
      endDateStatus: tripIn.endDateStatus || '',
      returnDateStatus: tripIn.returnDateStatus || '',
      seedVersion: tripIn.seedVersion || doc.seedVersion || '',
      homeTz: tripIn.homeTz || 'Asia/Seoul',
      localTz: tripIn.localTz || 'Asia/Makassar',
      members: clone(tripIn.members || []),
      currencyRates: clone(tripIn.currencyRates || []),
    };
    if (source === 'seed') { trip.revision = 1; }

    const norm = (rec, prefix) => ({
      ...clone(rec),
      id: rec.id || genId(prefix),
      revision: rec.revision || 1,
      updatedBy: rec.updatedBy || (source === 'seed' ? 'seed' : this.me),
      updatedAt: rec.updatedAt || now,
      schemaVersion: SCHEMA_VERSION,
    });

    const state = this._emptyState();
    state.trip = trip;
    state.days = (doc.days || []).map((d) => ({
      ...norm(d, 'day'),
      variants: (d.variants && d.variants.length ? d.variants : [{ id: genId('var'), name: 'A안' }]).map((v) => ({ id: v.id, name: v.name || 'A안' })),
      adoptedVariantId: d.adoptedVariantId || (d.variants && d.variants[0] && d.variants[0].id) || null,
    }));
    // adoptedVariantId 보정
    for (const d of state.days) {
      if (!d.variants.some((v) => v.id === d.adoptedVariantId)) d.adoptedVariantId = d.variants[0].id;
    }
    state.stops = (doc.stops || []).map((s) => {
      const base = s.type === 'note'
        ? { id: s.id, type: 'note', dayId: s.dayId, variantId: s.variantId, order: s.order ?? 1, text: s.text || '' }
        : { ...defaultStopFields(), ...s };
      const n = norm(base, s.type === 'note' ? 'note' : 'stop');
      n.order = Number(n.order) || 1;
      if (n.type !== 'note') {
        n.planB = { title: '', lat: null, lng: null, memo: '', ...(n.planB || {}) };
        n.photoIds = Array.isArray(n.photoIds) ? n.photoIds : [];
        n.fixed = !!n.fixed;
        n.durationMin = Number.isFinite(Number(n.durationMin)) ? Number(n.durationMin) : 30;
        n.bufferMin = Number.isFinite(Number(n.bufferMin)) ? Number(n.bufferMin) : 10;
        n.lat = isValidLat(n.lat) ? n.lat : null;
        n.lng = isValidLng(n.lng) ? n.lng : null;
        n.startTime = isValidTime(n.startTime) ? n.startTime : '';
        n.endTime = isValidTime(n.endTime) ? n.endTime : '';
      }
      return n;
    });
    state.legs = (doc.legs || []).map((l) => ({ ...defaultLegFields(), ...norm(l, 'leg') }));
    state.wishlist = (doc.wishlist || []).map((w) => norm(w, 'w'));
    state.votes = (doc.votes || []).map((v) => norm({ ...v, id: v.id || `${v.candidateId}__${v.personId}` }, 'vote'));
    state.vouchers = (doc.vouchers || []).map((v) => norm(v, 'v'));
    state.assignments = (doc.assignments || []).map((a) => norm(a, 'a'));
    state.checklist = (doc.checklist || []).map((c) => norm(c, 'c'));
    state.expenses = (doc.expenses || []).map((e) => norm(e, 'e'));
    state.history = (doc.auditLog || []).map((h) => norm({ ...h, id: h.id || genId('chg') }, 'chg'));

    const keepPhotos = preservePhotos && !(Array.isArray(doc.photos) && doc.photos.length);
    const photosFromDoc = Array.isArray(doc.photos) ? doc.photos : [];
    state.photos = keepPhotos
      ? clone(this.state.photos)
      : photosFromDoc.map((p) => norm(p, 'photo'));

    // IndexedDB 기록 (meta + 엔티티 전체 교체)
    const clearList = ENTITY_STORES.filter((s) => !(s === 'photos' && keepPhotos));
    await this._idbClear(clearList);
    const txList = ENTITY_STORES.filter((s) => !(s === 'photos' && keepPhotos));
    const db = await this._openDB();
    const tx = db.transaction(txList, 'readwrite');
    tx.objectStore('meta').put(clone(state.trip));
    for (const s of ['days', 'stops', 'legs', 'wishlist', 'votes', 'vouchers', 'assignments', 'checklist', 'expenses', 'history']) {
      const os = tx.objectStore(s);
      for (const rec of state[s]) os.put(clone(rec));
    }
    if (!keepPhotos) {
      for (const p of state.photos) tx.objectStore('photos').put(clone(p));
    }
    await this._txDone(tx);

    if (!state.history.length) {
      const rec = { id: genId('chg'), entityType: 'trip', entityId: trip.tripId, change: source, beforeRevision: null, afterRevision: trip.revision, summary: `데이터 적재 (${source})`, revision: 1, updatedBy: this.me, updatedAt: now, schemaVersion: SCHEMA_VERSION };
      state.history.push(rec);
      await this._idbPut('history', clone(rec));
    }
    if (clearPhotos) await this._idbClear(['photos']).catch(() => {});

    this.state = state;
    // _idbClear 가 meta 의 'trips' 레지스트리까지 지우므로, 여행 목록이 있으면 즉시 다시 기록한다
    if (this.trips && this.trips.length && this.activeTripId) await this._persistRegistry();
    return state;
  }
}

// ---------- AI 패치 적용 (ai-patch.js 에서 호출) ----------

/**
 * 검증된 ops를 스토어에 적용 (그룹 1개 Undo 단위)
 * ops: [{ store:'stops'|'days'|'legs'|'wishlist', op:'add'|'update'|'delete', id, before?, after? , label? }]
 */
export async function applyPatchOps(store, ops, { label = 'AI 패치 적용', by = 'ai' } = {}) {
  if (!ops || !ops.length) return { ok: false, reason: '적용할 변경이 없습니다.' };
  const prevMe = store.me;
  store.me = by;
  try {
    await store._withGroup(label, async () => {
      for (const o of ops) {
        if (o.op === 'add') {
          await store._write(o.store, o.after.id, o.after, { label, summary: `AI 추가: ${o.store}/${o.after.id}${o.after.title ? ` (${o.after.title})` : ''}`, entityType: o.entityType || o.store, change: 'add' });
        } else if (o.op === 'update') {
          const cur = store.state[o.store].find((x) => x.id === o.id);
          if (!cur) throw new Error(`수정 대상 없음: ${o.store}/${o.id}`);
          await store._write(o.store, o.id, { ...cur, ...o.after }, { label, summary: `AI 수정: ${o.store}/${o.id} (${o.changedFields.join(', ')})`, entityType: o.entityType || o.store, change: 'update' });
        } else if (o.op === 'delete') {
          const cur = store.state[o.store].find((x) => x.id === o.id);
          if (!cur) continue;
          if (o.store === 'stops') {
            const legs = store.state.legs.filter((l) => l.fromStopId === o.id || l.toStopId === o.id).map((l) => l.id);
            for (const lid of legs) await store._write('legs', lid, null, { change: false });
          }
          if (o.store === 'wishlist') {
            const votes = store.state.votes.filter((v) => v.candidateId === o.id).map((v) => v.id);
            for (const vid of votes) await store._write('votes', vid, null, { change: false });
          }
          await store._write(o.store, o.id, null, { label, summary: `AI 삭제: ${o.store}/${o.id}${cur.title ? ` (${cur.title})` : ''}`, entityType: o.entityType || o.store, change: 'delete' });
        }
      }
    });
    // AI 패치는 사람이 승인해 적용한 것이므로, 현재 사용자(prevMe)의 Undo 로 되돌릴 수 있게 소유자를 옮긴다
    for (const e of store._undoStack) {
      if (e.by === by && e.label === label) e.by = prevMe;
    }
    return { ok: true, applied: ops.length };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  } finally {
    store.me = prevMe;
  }
}

export function isSupportedCurrency(cur) {
  return CURRENCIES.includes(cur);
}
