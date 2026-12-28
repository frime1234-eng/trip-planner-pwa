// js/seed.js — 초기 초안 데이터 (실명·예약번호 없음, 검증된 공개 좌표만 사용)
//
// · 발리 초안: 7일 틀(2027-01-20 ~ 2027-01-26) + Day 1·2·4·6 초안 (Day 3·5·7 은 미입력)
// · 회원은 personId(m1~m4) + 일반 라벨만 사용
// · 귀국일은 확정하지 않음: endDateStatus / returnDateStatus 로 "미확인" 표시
// · 가상 데모 여행(제주 3일, 전부 합성) 별도 제공 — 공개 예제·화면 시연용

import { SCHEMA_VERSION, DEFAULT_ROUNDING_RULE } from './schema.js';

const SEED_AT = '2026-12-28T00:00:00+09:00';

function stop(id, over) {
  return {
    id,
    type: 'stop',
    revision: 1,
    updatedBy: 'seed',
    updatedAt: SEED_AT,
    dayId: null,
    variantId: null,
    order: 1,
    title: '',
    cat: 'etc',
    fixed: false,
    startTime: '',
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
    planB: { title: '', lat: null, lng: null, memo: '' },
    ...over,
  };
}

function note(id, dayId, variantId, order, text) {
  return { id, type: 'note', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, dayId, variantId, order, text };
}

function day(id, dayNum, date, label, variantId = `var_${dayNum}a`, extraVariants = []) {
  return {
    id,
    revision: 1,
    updatedBy: 'seed',
    updatedAt: SEED_AT,
    dayNum,
    date,
    label,
    adoptedVariantId: variantId,
    variants: [{ id: variantId, name: 'A안' }, ...extraVariants],
  };
}

// 검증 좌표 (DEV_PLAN v1.1 §11 — Google Maps 조회 기준)
export const VERIFIED_COORDS = Object.freeze({
  AIRPORT_DPS: { lat: -8.748061, lng: 115.1675 }, // 응우라라이 국제공항 (위키백과 좌표 08°44′53″S 115°10′03″E)
  KAJANE_MUA: { lat: -8.512519, lng: 115.260856 },
  BLUE_LAGOON: { lat: -8.529851, lng: 115.513103 },
  GOA_LAWAH: { lat: -8.552141, lng: 115.467763 },
  GOA_GAJAH: { lat: -8.523438, lng: 115.287157 },
  PISON_UBUD: { lat: -8.518258, lng: 115.263664 },
  VILLA_AURAYA: { lat: -8.674466, lng: 115.160299 },
  SEMINYAK_BEACH: { lat: -8.692012, lng: 115.157884 },
});

const MEMBERS = [
  { personId: 'm1', label: '멤버 1 / 총무', role: 'owner' },
  { personId: 'm2', label: '멤버 2', role: 'editor' },
  { personId: 'm3', label: '멤버 3', role: 'editor' },
  { personId: 'm4', label: '멤버 4', role: 'viewer' },
];

/** 발리 7일 초안 전체 문서 (v1.1 스키마) */
export function buildBaliSeed() {
  const C = VERIFIED_COORDS;

  const days = [
    day('day_1', 1, '2027-01-20', '우붓 도착'),
    day('day_2', 2, '2027-01-21', '블루 라군 · 고아 라와 · 우붓'),
    day('day_3', 3, '2027-01-22', ''),
    day('day_4', 4, '2027-01-23', '스미냑 이동'),
    day('day_5', 5, '2027-01-24', ''),
    day('day_6', 6, '2027-01-25', '스미냑 해변'),
    day('day_7', 7, '2027-01-26', ''),
  ];

  const stops = [
    // ---------- Day 1 · 1.20(수) ----------
    stop('stop_1_1', {
      dayId: 'day_1', variantId: 'var_1a', order: 1,
      title: '응우라라이 공항 도착', cat: 'move', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 30,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: 'Ngurah Rai International Airport, Badung, Bali',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '항공편 도착 시각과 입국 소요 시간은 예약 바우처 대조 필요(미확인). 도착 시각을 입력하면 뒤 일정 계산이 정확해집니다.',
    }),
    stop('stop_1_2', {
      dayId: 'day_1', variantId: 'var_1a', order: 2,
      title: '카자네 무아 (숙소)', cat: 'stay', fixed: true, startTime: '14:00',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: 'Ubud, Gianyar, Bali (상세 주소는 바우처 대조 필요)',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '호텔 셔틀 무료(메모) — 셔틀 조건(무료 구간·시간대)과 체크인 시각은 예약 바우처 대조 필요(미확인).',
      hoursNote: '체크인 14:00 기준(가정) · 24시간 프런트 여부 미확인',
      aiHighlights: '',
    }),

    // ---------- Day 2 · 1.21(목) ----------
    stop('stop_2_1', {
      dayId: 'day_2', variantId: 'var_2a', order: 1,
      title: '카자네 무아 출발', cat: 'stay', fixed: false, startTime: '09:00',
      durationMin: 10, bufferMin: 10,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: 'Ubud, Gianyar, Bali (상세 주소는 바우처 대조 필요)',
      memo: '출발 시각은 임시 가정 — 아래 이동시간(차량 경로 조회 또는 직접 입력)을 넣으면 충돌 경고가 계산됩니다.',
    }),
    stop('stop_2_2', {
      dayId: 'day_2', variantId: 'var_2a', order: 2,
      title: '블루 라군 비치 (스노클링)', cat: 'activity', fixed: true, startTime: '10:30',
      durationMin: 120, bufferMin: 15,
      lat: C.BLUE_LAGOON.lat, lng: C.BLUE_LAGOON.lng,
      address: 'Desa Padangbai, Manggis, Karangasem, Bali',
      bookingStatus: '바우처 대조 필요(미확인)',
      hoursNote: '매일 06:00~18:00 (조회 시점 기준 · 방문 당일 재확인)',
      memo: '스노클링 투어 예약 시각·집합 장소·장비 포함 여부는 예약 바우처 대조 필요(미확인). 현지 업체 직접 컨택을 기본으로 함.',
    }),
    stop('stop_2_3', {
      dayId: 'day_2', variantId: 'var_2a', order: 3,
      title: '고아 라와 사원', cat: 'spot', fixed: false, startTime: '',
      durationMin: 45, bufferMin: 10,
      lat: C.GOA_LAWAH.lat, lng: C.GOA_LAWAH.lng,
      address: 'Desa Pesinggahan, Dawan, Klungkung, Bali',
      hoursNote: '24시간 (조회 시점 기준 · 방문 당일 재확인)',
      aiHighlights: '',
      duplicateFlag: '확인 필요(자동 삭제 금지)',
      memo: 'NOL 캡처상 0m 중복 등록분은 자동 삭제하지 않고 확인 대상으로 메모 — 우선 1건만 유지 중. 재방문이면 그대로 두고, 중복이면 사용자가 삭제를 선택하세요.',
    }),
    stop('stop_2_4', {
      dayId: 'day_2', variantId: 'var_2a', order: 4,
      title: '고아 가자', cat: 'spot', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.GOA_GAJAH.lat, lng: C.GOA_GAJAH.lng,
      address: 'Desa Bedulu, Blahbatuh, Gianyar, Bali',
      hoursNote: '매일 08:00~18:00 (조회 시점 기준 · 방문 당일 재확인)',
      memo: '마지막 입장 시각은 방문 당일 재확인.',
    }),
    stop('stop_2_5', {
      dayId: 'day_2', variantId: 'var_2a', order: 5,
      title: '피손 우붓', cat: 'food', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.PISON_UBUD.lat, lng: C.PISON_UBUD.lng,
      address: 'Ubud, Gianyar, Bali',
      hoursNote: '매일 07:00~23:00 (조회 시점 기준 · 방문 당일 재확인)',
      aiHighlights: '루왁커피·트러플스테이크·라떼 (AI 조사/방문 전 재확인)',
      memo: '특색 정보는 AI 조사 필드로 분리한 참고값 — 방문 전 재확인 필요.',
    }),
    stop('stop_2_6', {
      dayId: 'day_2', variantId: 'var_2a', order: 6,
      title: '카자네 무아 복귀', cat: 'stay', fixed: false, startTime: '',
      durationMin: 20, bufferMin: 10,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: 'Ubud, Gianyar, Bali (상세 주소는 바우처 대조 필요)',
    }),
    note('note_2_1', 'day_2', 'var_2a', 7,
      '확인 필요: 고아 라와 사원은 NOL 캡처에 같은 위치(0m)로 2번 등록되어 있었음. 자동 삭제하지 않고 1건만 두었으니 중복이면 삭제, 재방문이면 유지로 결정해 주세요. (같은 좌표 연속 일정은 0m 배지로 표시됩니다.)'),

    // ---------- Day 4 · 1.23(토) ----------
    stop('stop_4_1', {
      dayId: 'day_4', variantId: 'var_4a', order: 1,
      title: '카자네 무아 체크아웃', cat: 'stay', fixed: false, startTime: '11:00',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: 'Ubud, Gianyar, Bali (상세 주소는 바우처 대조 필요)',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '체크아웃 시각·우붓→스미냑 이동 수단(셔틀/차량)은 예약 바우처 대조 필요(미확인).',
    }),
    stop('stop_4_2', {
      dayId: 'day_4', variantId: 'var_4a', order: 2,
      title: '빌라 아우라야 (스미냑)', cat: 'stay', fixed: true, startTime: '15:00',
      durationMin: 30, bufferMin: 15,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: 'Seminyak, Badung, Bali (상세 주소는 바우처 대조 필요)',
      bookingStatus: '바우처 대조 필요(미확인)',
      hoursNote: '24시간 (조회 시점 기준)',
      memo: '체크인 시각은 예약 바우처 대조 필요(미확인).',
    }),

    // ---------- Day 6 · 1.25(월) ----------
    stop('stop_6_1', {
      dayId: 'day_6', variantId: 'var_6a', order: 1,
      title: '빌라 아우라야 출발', cat: 'stay', fixed: false, startTime: '16:00',
      durationMin: 10, bufferMin: 10,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: 'Seminyak, Badung, Bali (상세 주소는 바우처 대조 필요)',
    }),
    stop('stop_6_2', {
      dayId: 'day_6', variantId: 'var_6a', order: 2,
      title: '스미냑 비치', cat: 'spot', fixed: false, startTime: '16:30',
      durationMin: 120, bufferMin: 15,
      lat: C.SEMINYAK_BEACH.lat, lng: C.SEMINYAK_BEACH.lng,
      address: 'Seminyak Beach, Badung, Bali',
      memo: '일몰 산책 후보. 관광(spot)으로 분류해 둠 — 해변·식당 분류는 취향대로 바꿔도 됩니다. 귀국일이 1/25로 확정되면 이 날 일정은 조정 필요.',
    }),
    note('note_6_1', 'day_6', 'var_6a', 3,
      '귀국일 미확정(2027-01-25 또는 01-26) — 예약 바우처 대조 필요(미확인). 확정 전까지 어느 한쪽으로 단정하지 않습니다.'),
  ];

  const wishlist = [
    { id: 'w_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '우붓 몽키 포레스트 (후보)', cat: 'spot', lat: null, lng: null, memo: '좌표·영업시간 미입력 — 후보 단계' },
    { id: 'w_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '뜨갈랄랑 계단식 논 (후보)', cat: 'spot', lat: null, lng: null, memo: '좌표·영업시간 미입력 — 후보 단계' },
    { id: 'w_3', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '사누르 해변 (후보)', cat: 'spot', lat: null, lng: null, memo: '귀국일 확정 후 동선 보고 판단' },
  ];

  const votes = [
    { id: 'w_1__m1', candidateId: 'w_1', personId: 'm1', at: SEED_AT, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
    { id: 'w_1__m2', candidateId: 'w_1', personId: 'm2', at: SEED_AT, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
    { id: 'w_2__m1', candidateId: 'w_2', personId: 'm1', at: SEED_AT, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
  ];

  const assignments = [
    { id: 'a_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, role: '총무', personId: 'm1', detail: '예약·일정 총괄' },
    { id: 'a_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, role: '이동·차량', personId: 'm2', detail: '기사·셔틀 컨택' },
    { id: 'a_3', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, role: '지도·좌표', personId: 'm3', detail: '오프라인 지도·좌표 확인' },
    { id: 'a_4', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, role: '경비·정산', personId: 'm4', detail: '가계부 입력·정산' },
  ];

  const checklist = [
    ['c_1', '서류·예약', '여권 유효기간 6개월 이상 확인'],
    ['c_2', '서류·예약', '전자티켓·예약 바우처 PDF 오프라인 보관'],
    ['c_3', '서류·예약', '호텔 셔틀 조건(무료 구간·시간대) 바우처로 확인'],
    ['c_4', '서류·예약', '귀국일(1/25 vs 1/26) 바우처 대조'],
    ['c_5', '짐', '상비약·모기 기피제'],
    ['c_6', '짐', '충전기·멀티어댑터'],
    ['c_7', '짐', '스노클링 장비(대여 예약 여부 확인)'],
    ['c_8', '짐', '방수팩·자외선 차단제'],
    ['c_9', '출발 당일', '여권·지갑·휴대폰 최종 확인'],
    ['c_10', '출발 당일', '공항 도착 2시간 전 출발'],
    ['c_11', '출발 당일', '최신 일정표 PDF 별도 파일로 보관'],
  ].map(([id, group, text]) => ({ id, group, text, done: false, doneBy: null, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT }));

  return {
    schemaVersion: SCHEMA_VERSION,
    tripId: 'trip_bali_draft_001',
    revision: 1,
    updatedAt: SEED_AT,
    trip: {
      title: '발리 가족여행 초안',
      startDate: '2027-01-20',
      endDate: '2027-01-26',
      endDateStatus: '미확정 (2027-01-25 또는 01-26 확인 필요)',
      returnDateStatus: '예약 바우처 대조 필요(미확인) · 1/25 vs 1/26',
      homeTz: 'Asia/Seoul',
      localTz: 'Asia/Makassar',
      members: MEMBERS.map((m) => ({ ...m })),
      currencyRates: [
        { cur: 'KRW', toKRW: 1, asOf: '2026-12-28', source: '기준' },
        { cur: 'IDR', toKRW: 0.088, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
        { cur: 'USD', toKRW: 1450, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
        { cur: 'JPY', toKRW: 9.6, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
      ],
    },
    days,
    stops,
    legs: [],
    wishlist,
    votes,
    vouchers: [],
    assignments,
    checklist,
    expenses: [],
    photos: [],
    auditLog: [{
      id: 'chg_seed', entityType: 'trip', entityId: 'trip_bali_draft_001', change: 'seed',
      by: 'seed', at: SEED_AT, summary: '초기 초안 생성 — 7일 틀 + Day 1·2·4·6 (Day 3·5·7 미입력)',
    }],
  };
}

/** 가상(합성) 데모 여행 — 공개 예제·시연 전용, 실제 정보 없음 */
export function buildDemoTrip() {
  const days = [
    day('d_day_1', 1, '2027-03-01', '가상 1일차'),
    day('d_day_2', 2, '2027-03-02', '가상 2일차'),
    day('d_day_3', 3, '2027-03-03', ''),
  ];
  const stops = [
    stop('d_s_1_1', { dayId: 'd_day_1', variantId: 'var_1a', order: 1, title: '가상 공항 도착', cat: 'move', startTime: '10:00', durationMin: 40, bufferMin: 20, lat: 33.5113, lng: 126.4928, address: '가상 제주 공항 터미널 (합성)', memo: '합성 데모 데이터' }),
    stop('d_s_1_2', { dayId: 'd_day_1', variantId: 'var_1a', order: 2, title: '가상 숙소 A', cat: 'stay', fixed: true, startTime: '14:00', durationMin: 30, bufferMin: 15, lat: 33.4996, lng: 126.5312, address: '가상시 가상로 10 (합성 주소)', bookingStatus: '예약 완료', memo: '합성 데모 데이터' }),
    stop('d_s_2_1', { dayId: 'd_day_2', variantId: 'var_2a', order: 1, title: '가상 관광지 B', cat: 'spot', startTime: '09:30', durationMin: 90, bufferMin: 15, lat: 33.4580, lng: 126.9430, address: '가상군 가상면 1 (합성 주소)', aiHighlights: '가상 하이라이트 (AI 조사 예시)' }),
    stop('d_s_2_2', { dayId: 'd_day_2', variantId: 'var_2a', order: 2, title: '가상 식당 C', cat: 'food', startTime: '12:30', durationMin: 60, bufferMin: 10, lat: 33.4890, lng: 126.9100, address: '가상군 가상읍 2 (합성 주소)', aiHighlights: '가상 대표 메뉴 (AI 조사 예시)' }),
    note('d_note_2_1', 'd_day_2', 'var_2a', 3, '합성 메모: 이동시간을 직접 입력해 보세요.'),
    stop('d_s_3_1', { dayId: 'd_day_3', variantId: 'var_3a', order: 1, title: '가상 산책 코스 D', cat: 'etc', startTime: '10:00', durationMin: 60, bufferMin: 10, lat: 33.5000, lng: 126.5400, address: '가상시 해안로 (합성 주소)' }),
  ];
  const wishlist = [
    { id: 'd_w_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '가상 후보 E', cat: 'activity', lat: null, lng: null, memo: '합성 후보' },
    { id: 'd_w_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '가상 후보 F', cat: 'food', lat: null, lng: null, memo: '합성 후보' },
  ];
  const votes = [
    { id: 'd_w_1__m1', candidateId: 'd_w_1', personId: 'm1', at: SEED_AT, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
    { id: 'd_w_1__m2', candidateId: 'd_w_1', personId: 'm2', at: SEED_AT, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
  ];
  const assignments = [
    { id: 'd_a_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, role: '총무', personId: 'm1', detail: '가상 배정' },
  ];
  const checklist = [
    { id: 'd_c_1', group: '서류·예약', text: '가상 준비물 1', done: false, doneBy: null, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
    { id: 'd_c_2', group: '짐', text: '가상 준비물 2', done: true, doneBy: 'm2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT },
  ];
  const expenses = [
    { id: 'd_e_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, date: '2027-03-01', title: '가상 렌터카', currency: 'KRW', amount: 120000, payerId: 'm1', category: '교통', splits: [{ personId: 'm1', share: 1 }, { personId: 'm2', share: 1 }, { personId: 'm3', share: 1 }, { personId: 'm4', share: 1 }], rateToKRW: 1, rateAsOf: '2026-12-28', roundingRule: DEFAULT_ROUNDING_RULE, settlement: { prepaid: false, refunded: false, transferred: false } },
    { id: 'd_e_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, date: '2027-03-02', title: '가상 점심', currency: 'IDR', amount: 450000, payerId: 'm2', category: '식비', splits: [{ personId: 'm1', share: 1 }, { personId: 'm2', share: 1 }], rateToKRW: 0.088, rateAsOf: '2026-12-28', roundingRule: DEFAULT_ROUNDING_RULE, settlement: { prepaid: false, refunded: false, transferred: false } },
  ];

  return {
    schemaVersion: SCHEMA_VERSION,
    tripId: 'trip_demo_001',
    revision: 1,
    updatedAt: SEED_AT,
    trip: {
      title: '가상 데모 여행 (합성 3일)',
      startDate: '2027-03-01',
      endDate: '2027-03-03',
      endDateStatus: '합성 데모',
      returnDateStatus: '',
      homeTz: 'Asia/Seoul',
      localTz: 'Asia/Makassar',
      members: [
        { personId: 'm1', label: '가상 멤버 1', role: 'owner' },
        { personId: 'm2', label: '가상 멤버 2', role: 'editor' },
        { personId: 'm3', label: '가상 멤버 3', role: 'editor' },
        { personId: 'm4', label: '가상 멤버 4', role: 'viewer' },
      ],
      currencyRates: [
        { cur: 'KRW', toKRW: 1, asOf: '2026-12-28', source: '기준' },
        { cur: 'IDR', toKRW: 0.088, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
        { cur: 'USD', toKRW: 1450, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
        { cur: 'JPY', toKRW: 9.6, asOf: '2026-12-28', source: '예시값 — 사용 전 수정' },
      ],
    },
    days, stops, legs: [], wishlist, votes, vouchers: [], assignments, checklist, expenses, photos: [],
    auditLog: [{ id: 'chg_demo_seed', entityType: 'trip', entityId: 'trip_demo_001', change: 'seed', by: 'seed', at: SEED_AT, summary: '가상 데모 데이터 생성' }],
  };
}
