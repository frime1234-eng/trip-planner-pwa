// js/seed.js — 초기 초안 데이터 (실명·예약번호 없음, 검증된 공개 좌표만 사용)
//
// · 발리 일정: NOL(야놀자) 여행 일정 PDF(2027.01.20 ~ 01.25, 5박 6일) 기준 Day 1~6 28곳
//   (Day 1은 기존 공항 도착 → 숙소 동선 유지 + 항공편 BX569 17:05 출국, Day 6 끝에 귀국편 BX570 2027-01-26(화) 00:05 출발 고정 추가)
//   (Day 6 하단 미지정 메모 "남부투어.띠르따..."는 메모로 보존)
// · 회원은 personId(m1~m4) + 일반 라벨만 사용
// · 시각은 PDF에 없어 대부분 미정('') — 사용자가 시간 기둥/시간 팝업에서 채운다
// · 가상 데모 여행(제주 3일, 전부 합성) 별도 제공 — 공개 예제·화면 시연용

import { SCHEMA_VERSION, DEFAULT_ROUNDING_RULE } from './schema.js';

const SEED_AT = '2026-12-28T00:00:00+09:00';

/** 시드 버전 — 기본 일정 내용이 바뀌면 올린다. 기존 기기 여행은 덮어쓰지 않고 "새 여행 만들기" 안내에만 쓴다. */
export const SEED_VERSION = 'bali-2027-01-20~25-nol-v1';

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

// 검증 좌표 (기존 DEV_PLAN v1.1 §11 검증값 유지 + 2026-12-28 Google Maps 장소 조회로 확인한 신규 장소)
export const VERIFIED_COORDS = Object.freeze({
  AIRPORT_DPS: { lat: -8.748061, lng: 115.1675 }, // 응우라라이 국제공항 (위키백과 좌표 08°44′53″S 115°10′03″E)
  KAJANE_MUA: { lat: -8.512519, lng: 115.260856 },
  PISON_UBUD: { lat: -8.518258, lng: 115.263664 },
  VILLA_AURAYA: { lat: -8.674466, lng: 115.160299 },
  SEMINYAK_BEACH: { lat: -8.692012, lng: 115.157884 },
  // --- NOL 일정표(1/20~25) 신규 확인 ---
  MONKEY_FOREST: { lat: -8.5193727, lng: 115.2606299 },   // Sacred Monkey Forest Sanctuary
  COCO_SUPERMARKET: { lat: -8.5180189, lng: 115.2638369 }, // Coco Supermarket (Jl. Hanoman)
  UBUD_PALACE: { lat: -8.5065977, lng: 115.2625884 },      // 우붓 왕궁 (Ubud Palace)
  UBUD_MARKET: { lat: -8.507224, lng: 115.2627889 },       // Ubud Art Market
  ARTE_UBUD: { lat: -8.5076425, lng: 115.2650839 },        // ARTE Italian Restaurant | Ubud
  BALI_BIRD_PARK: { lat: -8.5996431, lng: 115.2520569 },   // 발리 새 공원 (Bali Bird Park)
  PUTRI_UBUD_SPA3: { lat: -8.5141548, lng: 115.2572321 },  // Putri Ubud Spa 3
  WARUNG_BU_RUS: { lat: -8.5050264, lng: 115.2629868 },    // 와룽 마칸 부 루스 (Warung Makan Bu Rus)
  KELIA_SPA: { lat: -8.6741276, lng: 115.1564598 },        // Kelia Spa (Seminyak)
  SANUR_MEDICAL: { lat: -8.6959956, lng: 115.2589237 },    // Sanur Medical Clinic
  WARUNG_NIA: { lat: -8.686033, lng: 115.1566185 },        // Warung Nia Balinese Food & Pork Ribs
  SEMINYAK_VILLAGE: { lat: -8.6833565, lng: 115.157134 },  // 스미냑 빌리지 (Seminyak Village)
  BINTANG_SEMINYAK: { lat: -8.6941644, lng: 115.1677442 }, // Bintang Supermarket Seminyak
  JASMINE_SPA_KUTA: { lat: -8.737237, lng: 115.180015 },   // Jasmine Aromatic House (Jl. Bypass Ngurah Rai, Tuban) — "재스민 스파" 매칭 추정
  // --- 이전 시드(블루 라군 동선) 잔여 검증값 — 일정에는 더 이상 쓰지 않음 ---
  BLUE_LAGOON: { lat: -8.529851, lng: 115.513103 },
  GOA_LAWAH: { lat: -8.552141, lng: 115.467763 },
  GOA_GAJAH: { lat: -8.523438, lng: 115.287157 },
});

const MEMBERS = [
  { personId: 'm1', label: '멤버 1 / 총무', role: 'owner' },
  { personId: 'm2', label: '멤버 2', role: 'editor' },
  { personId: 'm3', label: '멤버 3', role: 'editor' },
  { personId: 'm4', label: '멤버 4', role: 'viewer' },
];

const KAJANE_ADDR = 'Jl. Monkey Forest No.20, Ubud, Gianyar, Bali';

/** 발리 6일 일정 전체 문서 (v1.1 스키마 · NOL 일정표 2027-01-20 ~ 01-25) */
export function buildBaliSeed() {
  const C = VERIFIED_COORDS;

  const days = [
    day('day_1', 1, '2027-01-20', '우붓 도착 · BX569 17:05 출국'),
    day('day_2', 2, '2027-01-21', '몽키 포레스트 · 우붓 왕궁 · 시장'),
    day('day_3', 3, '2027-01-22', '발리 새 공원 · 우붓 스파'),
    day('day_4', 4, '2027-01-23', '스미냑 이동 · Kelia Spa · Sanur Medical'),
    day('day_5', 5, '2027-01-24', '와룽 니아 · 스미냑 빌리지'),
    day('day_6', 6, '2027-01-25', '재스민 스파 · 공항 · BX570 00:05 귀국'),
  ];

  const stops = [
    // ---------- Day 1 · 1.20(수) · 항공편 BX569 출국 → 공항 도착 → 숙소 ----------
    stop('stop_1_0', {
      dayId: 'day_1', variantId: 'var_1a', order: 1,
      title: 'BX569 에어부산 출국 (17:05 출발)', cat: 'move', fixed: true, startTime: '17:05',
      durationMin: 60, bufferMin: 30,
      lat: null, lng: null,
      address: '',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '에어부산 BX569 · 2027-01-20(수) 17:05 출발 — 사용자가 준 항공권 정보 그대로. 출발지 공항·도착 시각은 아직 확인되지 않아 비워 둠(추측하지 않음). 체류 60분은 임시값 — 도착 시각을 확인하면 조정하세요.',
    }),
    stop('stop_1_1', {
      dayId: 'day_1', variantId: 'var_1a', order: 2,
      title: '응우라라이 공항 도착', cat: 'move', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 30,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: 'Ngurah Rai International Airport, Badung, Bali',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '항공편 도착 시각과 입국 소요 시간은 예약 바우처 대조 필요(미확인). 도착 시각을 입력하면 뒤 일정 계산이 정확해집니다.',
    }),
    stop('stop_1_2', {
      dayId: 'day_1', variantId: 'var_1a', order: 3,
      title: '카자네 무아 (숙소)', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '호텔 셔틀 무료(메모) — 셔틀 조건(무료 구간·시간대)과 체크인 시각은 예약 바우처 대조 필요(미확인). BX569가 17:05 출발이라 발리 도착·체크인은 늦은 밤이 될 수 있음(도착 시각 미확인).',
      hoursNote: '체크인 시각 미정 — 항공편 도착 후 바우처 대조 필요 · 24시간 프런트 여부 미확인',
      aiHighlights: '',
    }),

    // ---------- Day 2 · 1.21(목) · NOL 일정표 1~8 ----------
    stop('stop_2_1', {
      dayId: 'day_2', variantId: 'var_2a', order: 1,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 Day 2 ①(숙소). 출발 시각은 미정 — 시간 기둥을 눌러 입력하세요.',
    }),
    stop('stop_2_2', {
      dayId: 'day_2', variantId: 'var_2a', order: 2,
      title: '몽키 포레스트', cat: 'spot', fixed: false, startTime: '',
      durationMin: 90, bufferMin: 15,
      lat: C.MONKEY_FOREST.lat, lng: C.MONKEY_FOREST.lng,
      address: 'Jl. Monkey Forest, Ubud, Gianyar, Bali',
      hoursNote: '매일 09:00~17:00 (월요일 09:00~16:30) — Google 조회 시점 기준 · 방문 당일 재확인',
      memo: 'NOL 일정표 ②(관광명소 · 우붓) — Google 지도 이름: Sacred Monkey Forest Sanctuary',
    }),
    stop('stop_2_3', {
      dayId: 'day_2', variantId: 'var_2a', order: 3,
      title: '피손 우붓 점', cat: 'food', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.PISON_UBUD.lat, lng: C.PISON_UBUD.lng,
      address: 'Jl. Hanoman No.10X, Ubud, Gianyar, Bali',
      hoursNote: '매일 07:00~23:00 (Google 조회 시점 기준 · 방문 당일 재확인)',
      aiHighlights: '루왁커피·트러플스테이크·라떼 (AI 조사/방문 전 재확인)',
      memo: 'NOL 일정표 ③(음식점 · 우붓) — 특색 정보는 AI 조사 필드로 분리한 참고값, 방문 전 재확인 필요.',
    }),
    stop('stop_2_4', {
      dayId: 'day_2', variantId: 'var_2a', order: 4,
      title: '코코 슈퍼마켓 우붓', cat: 'etc', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 10,
      lat: C.COCO_SUPERMARKET.lat, lng: C.COCO_SUPERMARKET.lng,
      address: 'Jl. Hanoman, Ubud, Gianyar, Bali',
      hoursNote: '매일 07:00~23:00 (Google 조회 시점 기준 · 방문 당일 재확인)',
      memo: 'NOL 일정표 ④(쇼핑 · 우붓 · 표기 "코코 슈퍼마켓 우…") — Google 지도 이름: Coco Supermarket',
    }),
    stop('stop_2_5', {
      dayId: 'day_2', variantId: 'var_2a', order: 5,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 ⑤(숙소) — 숙소 복귀.',
    }),
    stop('stop_2_6', {
      dayId: 'day_2', variantId: 'var_2a', order: 6,
      title: '우붓 왕궁', cat: 'spot', fixed: false, startTime: '',
      durationMin: 45, bufferMin: 10,
      lat: C.UBUD_PALACE.lat, lng: C.UBUD_PALACE.lng,
      address: 'Jl. Raya Ubud No.8, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 ⑥(관광명소 · 우붓) — Google 지도 이름: 우붓 왕궁 (Ubud Palace)',
    }),
    stop('stop_2_7', {
      dayId: 'day_2', variantId: 'var_2a', order: 7,
      title: '우붓 시장', cat: 'etc', fixed: false, startTime: '',
      durationMin: 45, bufferMin: 10,
      lat: C.UBUD_MARKET.lat, lng: C.UBUD_MARKET.lng,
      address: 'Jl. Raya Ubud No.35, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 ⑦(쇼핑 · 우붓) — Google 지도 이름: Ubud Art Market',
    }),
    stop('stop_2_8', {
      dayId: 'day_2', variantId: 'var_2a', order: 8,
      title: 'ARTE Italian Restaurant', cat: 'food', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.ARTE_UBUD.lat, lng: C.ARTE_UBUD.lng,
      address: 'Jl. Sri Wedari No.4, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 ⑧(맛집 · 표기 "ARTE Italian R…") — Google 지도 이름: ARTE Italian Restaurant | Ubud',
    }),

    // ---------- Day 3 · 1.22(금) · NOL 일정표 1~5 ----------
    stop('stop_3_1', {
      dayId: 'day_3', variantId: 'var_3a', order: 1,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 Day 3 ①(숙소). 출발 시각은 미정.',
    }),
    stop('stop_3_2', {
      dayId: 'day_3', variantId: 'var_3a', order: 2,
      title: '발리 새 공원', cat: 'spot', fixed: false, startTime: '',
      durationMin: 90, bufferMin: 15,
      lat: C.BALI_BIRD_PARK.lat, lng: C.BALI_BIRD_PARK.lng,
      address: 'Jl. Serma Cok Ngurah Gambir, Singapadu, Sukawati, Gianyar, Bali',
      memo: 'NOL 일정표 ②(관광명소) — Google 지도 이름: 발리 새 공원 (Bali Bird Park)',
    }),
    stop('stop_3_3', {
      dayId: 'day_3', variantId: 'var_3a', order: 3,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 ③(숙소) — 숙소 복귀.',
    }),
    stop('stop_3_4', {
      dayId: 'day_3', variantId: 'var_3a', order: 4,
      title: '푸트리 우붓 스파 3', cat: 'activity', fixed: false, startTime: '',
      durationMin: 90, bufferMin: 10,
      lat: C.PUTRI_UBUD_SPA3.lat, lng: C.PUTRI_UBUD_SPA3.lng,
      address: 'Jl. Bisma, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 ④(테마/체험 · 우붓) — Google 지도 이름: Putri Ubud Spa 3',
    }),
    stop('stop_3_5', {
      dayId: 'day_3', variantId: 'var_3a', order: 5,
      title: '와룽 마칸 부 루스', cat: 'food', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.WARUNG_BU_RUS.lat, lng: C.WARUNG_BU_RUS.lng,
      address: 'Jl. Suweta No.9, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 ⑤(음식점 · 우붓) — Google 지도 이름: 와룽 마칸 부 루스 (Warung Makan Bu Rus)',
    }),

    // ---------- Day 4 · 1.23(토) · NOL 일정표 1~4 ----------
    stop('stop_4_1', {
      dayId: 'day_4', variantId: 'var_4a', order: 1,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'NOL 일정표 Day 4 ①(숙소) — 체크아웃·우붓→스미냑 이동 수단(셔틀/차량)은 예약 바우처 대조 필요(미확인).',
    }),
    stop('stop_4_2', {
      dayId: 'day_4', variantId: 'var_4a', order: 2,
      title: 'Villa Auraya', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: 'Gg. Kuku Anyar B No.18, Kerobokan Kelod, Kuta Utara, Badung, Bali',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'NOL 일정표 ②(숙소 · 나만의 장소) — 체크인 시각은 예약 바우처 대조 필요(미확인).',
    }),
    stop('stop_4_3', {
      dayId: 'day_4', variantId: 'var_4a', order: 3,
      title: 'Kelia Spa', cat: 'activity', fixed: false, startTime: '',
      durationMin: 90, bufferMin: 10,
      lat: C.KELIA_SPA.lat, lng: C.KELIA_SPA.lng,
      address: 'Jl. Cendrawasih, Kerobokan Kelod, Kuta Utara, Badung, Bali',
      memo: 'NOL 일정표 ③(나만의 장소) — Google 지도 이름: Kelia Spa (스미냑)',
    }),
    stop('stop_4_4', {
      dayId: 'day_4', variantId: 'var_4a', order: 4,
      title: 'Sanur Medical Clinic', cat: 'etc', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.SANUR_MEDICAL.lat, lng: C.SANUR_MEDICAL.lng,
      address: 'Jl. Bypass Ngurah Rai No.243, Sanur, Denpasar Selatan, Bali',
      memo: 'NOL 일정표 ④(나만의 장소 · 표기 "Sanur Medical…"). Google 지도 검색 결과 "Sanur Medical Clinic"(Jl. Bypass Ngurah Rai No.243, Sanur)으로 매칭 — 방문 전 확인 필요.',
    }),

    // ---------- Day 5 · 1.24(일) · NOL 일정표 1~4 (PDF 5와 5-2는 같은 Day 5 중복) ----------
    stop('stop_5_1', {
      dayId: 'day_5', variantId: 'var_5a', order: 1,
      title: 'Villa Auraya', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: 'Gg. Kuku Anyar B No.18, Kerobokan Kelod, Kuta Utara, Badung, Bali',
      memo: 'NOL 일정표 Day 5 ①(숙소). 출발 시각은 미정.',
    }),
    stop('stop_5_2', {
      dayId: 'day_5', variantId: 'var_5a', order: 2,
      title: '와룽 니아', cat: 'food', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.WARUNG_NIA.lat, lng: C.WARUNG_NIA.lng,
      address: 'Jl. Kayu Aya No.19-21, Seminyak, Badung, Bali',
      memo: 'NOL 일정표 ②(음식점 · 스미냑) — Google 지도 이름: Warung Nia Balinese Food & Pork Ribs',
    }),
    stop('stop_5_3', {
      dayId: 'day_5', variantId: 'var_5a', order: 3,
      title: '스미냑 빌리지', cat: 'etc', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 10,
      lat: C.SEMINYAK_VILLAGE.lat, lng: C.SEMINYAK_VILLAGE.lng,
      address: 'Jl. Kayu Cendana No.8, Seminyak, Badung, Bali',
      memo: 'NOL 일정표 ③(쇼핑 · 스미냑) — Google 지도 이름: 스미냑 빌리지 (Seminyak Village)',
    }),
    stop('stop_5_4', {
      dayId: 'day_5', variantId: 'var_5a', order: 4,
      title: '빈땅 슈퍼마켓 스미냑', cat: 'etc', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 10,
      lat: C.BINTANG_SEMINYAK.lat, lng: C.BINTANG_SEMINYAK.lng,
      address: 'Jl. Raya Seminyak No.17, Seminyak, Badung, Bali',
      memo: 'NOL 일정표 ④(쇼핑 · 스미냑 · 표기 "빈땅 슈퍼마켓 스…") — Google 지도 이름: Bintang Supermarket Seminyak',
    }),

    // ---------- Day 6 · 1.25(월) · NOL 일정표 1~3 + 하단 미지정 메모 ----------
    stop('stop_6_1', {
      dayId: 'day_6', variantId: 'var_6a', order: 1,
      title: 'Villa Auraya', cat: 'stay', fixed: false, startTime: '',
      durationMin: 30, bufferMin: 15,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: 'Gg. Kuku Anyar B No.18, Kerobokan Kelod, Kuta Utara, Badung, Bali',
      memo: 'NOL 일정표 Day 6 ①(숙소) — 체크아웃 시각은 미정.',
    }),
    stop('stop_6_2', {
      dayId: 'day_6', variantId: 'var_6a', order: 2,
      title: '재스민 스파', cat: 'activity', fixed: false, startTime: '',
      durationMin: 90, bufferMin: 10,
      lat: C.JASMINE_SPA_KUTA.lat, lng: C.JASMINE_SPA_KUTA.lng,
      address: 'Jl. Bypass Ngurah Rai, Tuban, Kuta, Badung, Bali',
      memo: 'NOL 일정표 ②(테마/체험 · 꾸따). Google 지도 검색 결과 이름은 "Jasmine Aromatic House(자스민 아로마틱 하우스 · Jl. Bypass Ngurah Rai, Tuban)" — 같은 곳으로 추정, 방문 전 확인 필요.',
    }),
    stop('stop_6_3', {
      dayId: 'day_6', variantId: 'var_6a', order: 3,
      title: '응우라라이 공항', cat: 'move', fixed: false, startTime: '',
      durationMin: 60, bufferMin: 30,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: 'Ngurah Rai International Airport, Badung, Bali',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'NOL 일정표 ③(관광명소) — 귀국 항공편 시각·공항 도착 목표 시각은 예약 바우처 대조 필요(미확인).',
    }),
    stop('stop_6_4', {
      dayId: 'day_6', variantId: 'var_6a', order: 4,
      title: 'BX570 에어부산 귀국 (2027-01-26 00:05 출발)', cat: 'move', fixed: true, startTime: '',
      durationMin: 60, bufferMin: 30,
      lat: null, lng: null,
      address: 'Ngurah Rai International Airport, Badung, Bali (출발)',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '에어부산 BX570 · 2027-01-26(화) 00:05 현지 출발(자정 넘김). Day 6(1/25) 밤 응우라라이 공항으로 이동해 수속한 뒤 1/26 00:05 탑승 — 그래서 NOL 일정표는 1/20~25, 캘린더는 1/26 으로 표기됩니다. 시작 시각 칸은 1/25 안의 시각만 담아 00:05(다음 날)를 넣을 수 없어 비워 두었어요(시각 고정 🔒). 도착 시각·도착 공항은 항공권 확인 필요.',
    }),
    note('note_6_1', 'day_6', 'var_6a', 5,
      'NOL 일정표 하단 미지정 메모: "남부투어.띠르따..." — 날짜·장소가 지정되지 않은 메모라 원문 그대로 보존합니다(일정에는 넣지 않음).'),
  ];

  const wishlist = [
    { id: 'w_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '우붓 스윙 (후보)', cat: 'spot', lat: null, lng: null, memo: 'NOL 일정표 지도 영역에 보이던 주변 후보 — 좌표·영업시간 미입력, 후보 단계' },
    { id: 'w_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '뜨갈랄랑 계단식 논 (후보)', cat: 'spot', lat: null, lng: null, memo: '좌표·영업시간 미입력 — 후보 단계' },
    { id: 'w_3', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '사누르 해변 (후보)', cat: 'spot', lat: null, lng: null, memo: 'Day 4 Sanur Medical 동선과 함께 판단' },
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
    ['c_4', '서류·예약', '귀국 항공편 BX570 · 2027-01-26(화) 00:05 출발 — 공항 도착 목표 시각·탑승 수속 바우처 대조'],
    ['c_5', '짐', '상비약·모기 기피제'],
    ['c_6', '짐', '충전기·멀티어댑터'],
    ['c_7', '짐', '스파·풀 이용용 여벌 옷·수영복'],
    ['c_8', '짐', '방수팩·자외선 차단제'],
    ['c_9', '출발 당일', '여권·지갑·휴대폰 최종 확인'],
    ['c_10', '출발 당일', 'BX569 17:05 출발 — 공항 도착 2시간 전 출발 (출발 공항 확인)'],
    ['c_11', '출발 당일', '최신 일정표 PDF 별도 파일로 보관'],
  ].map(([id, group, text]) => ({ id, group, text, done: false, doneBy: null, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT }));

  return {
    schemaVersion: SCHEMA_VERSION,
    seedVersion: SEED_VERSION,
    tripId: 'trip_bali_draft_001',
    revision: 1,
    updatedAt: SEED_AT,
    trip: {
      title: '발리 가족여행 (NOL 일정 1/20~25)',
      startDate: '2027-01-20',
      endDate: '2027-01-25',
      endDateStatus: '',
      returnDateStatus: '',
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
      by: 'seed', at: SEED_AT, summary: 'NOL 발리 일정표(2027-01-20 ~ 01-25) 기준 초기 초안 — Day 1~6 · 28곳 · 메모 1 · 항공편 BX569/BX570',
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
