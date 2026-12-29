// js/seed.js — 초기 초안 데이터 (실명·예약번호 없음, 검증된 공개 좌표만 사용)
//
// · 발리 7일 일정(v1.9.2): 승인된 7일표(2027-01-20 ~ 2027-01-26 · Day 1~7 · 41곳)
//   Day 1 사천→김해→발리(BX569), Day 2 동부 스노클링·우붓, Day 3 바뚜르 일출·우붓 핵심,
//   Day 4 우붓 체크아웃→스미냑, Day 5 사누르·스미냑, Day 6 남부 투어→공항, Day 7 BX570→김해→함안휴게소→사천.
//   NOL 일정 PDF 7장(2027-01-20 ~ 01-25)의 장소·메모를 원문 그대로 보존하고, 시각·거리·이동수단은
//   TMAP·Google Maps 실측으로 채웠다. 구간(legs) 34개 — 항공 2구간(mode:'flight') 포함.
// · 회원은 personId(m1~m4) + 일반 라벨만 사용
// · 가상 데모 여행(제주 3일, 전부 합성) 별도 제공 — 공개 예제·화면 시연용

import { SCHEMA_VERSION, DEFAULT_ROUNDING_RULE } from './schema.js';

const SEED_AT = '2026-12-28T00:00:00+09:00';

/** 시드 버전 — 기본 일정 내용이 바뀌면 올린다. 기존 기기 여행은 덮어쓰지 않고 "새 여행 만들기" 안내에만 쓴다. */
export const SEED_VERSION = 'bali-2027-01-20~26-7day-flight-v1';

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

// 검증 좌표 — 2026-12-29 `maps geocode`(Google Maps)로 다시 확인한 값 + 기존 검증값
export const VERIFIED_COORDS = Object.freeze({
  // --- 한국 (2026-12-29 maps geocode) ---
  SACHEON_CITY_HALL: { lat: 35.0035686, lng: 128.0637981 }, // 사천시청 (경남 사천시 시청로 77)
  AIRPORT_PUS: { lat: 35.1728688, lng: 128.9471783 },      // 김해국제공항 (PUS)
  PUS_MEAL: { lat: 35.1729058, lng: 128.9462838 },         // 명가의 뜰 김해국제공항 국제선 (국제선 3층)
  HAMAN_REST_AREA: { lat: 35.2947825, lng: 128.3448339 },  // 함안휴게소(순천방향)
  // --- 발리 ---
  AIRPORT_DPS: { lat: -8.7469933, lng: 115.1681655 },      // 응우라라이 국제공항 (Google Maps 2026-12-29)
  KAJANE_MUA: { lat: -8.5125191, lng: 115.2608563 },       // 카자네 무아 빌라 (KajaNe Mua)
  PISON_UBUD: { lat: -8.5182581, lng: 115.2636643 },       // 피손 우붓 점 (Pison)
  VILLA_AURAYA: { lat: -8.674466, lng: 115.1602987 },      // Villa Auraya (스미냑)
  SEMINYAK_BEACH: { lat: -8.692012, lng: 115.157884 },     // 스미냑 해변 (참고 좌표)
  MONKEY_FOREST: { lat: -8.5193727, lng: 115.2606299 },    // Sacred Monkey Forest Sanctuary
  UBUD_PALACE: { lat: -8.5065977, lng: 115.2625884 },      // 우붓 왕궁 (Ubud Palace)
  UBUD_MARKET: { lat: -8.507224, lng: 115.2627889 },       // 우붓 시장 (Ubud Art Market)
  ARTE_UBUD: { lat: -8.5076425, lng: 115.2650839 },        // ARTE Italian Restaurant | Ubud
  BALI_BIRD_PARK: { lat: -8.5996431, lng: 115.2520569 },   // 발리 새 공원 (Bali Bird Park)
  WARUNG_BU_RUS: { lat: -8.5050264, lng: 115.2629868 },    // 와룽 마칸 부 루스 (Warung Makan Bu Rus)
  KELIA_SPA: { lat: -8.6741276, lng: 115.1564598 },        // Kelia Spa (Seminyak)
  WARUNG_NIA: { lat: -8.686033, lng: 115.1566185 },        // 와룽 니아 (Warung Nia Balinese Food & Pork Ribs)
  JASMINE_SPA_KUTA: { lat: -8.737237, lng: 115.180015 },   // Jasmine Aromatic House (Jl. Bypass Ngurah Rai, Tuban) — "재스민 스파" 매칭 추정
  // --- 2026-12-29 신규 검증 (Day 2~6 일정) ---
  BLUE_LAGOON: { lat: -8.5298508, lng: 115.5131026 },      // Blue Lagoon Beach (Padangbai) — 블루 라군 스노클링
  GOA_LAWAH: { lat: -8.5521413, lng: 115.4677635 },        // 고아 라와 사원 (Goa Lawah Temple)
  GOA_GAJAH: { lat: -8.5234378, lng: 115.2871568 },        // 고아 가자 (Goa Gajah)
  MOUNT_BATUR: { lat: -8.2401299, lng: 115.3774944 },      // 바뚜르 산 (Mt Batur, Kintamani)
  BATUR_HOT_SPRING: { lat: -8.25131, lng: 115.4002702 },   // 바뚜르 온천 (Batur Natural Hot Spring, Toya Bungkah)
  TIRTA_EMPUL: { lat: -8.4156589, lng: 115.3153284 },      // 띠르따 음뿔 사원 (Tirta Empul Temple)
  TEGALLALANG: { lat: -8.4317112, lng: 115.279303 },       // 뜨갈랄랑 계단식 논 (Tegallalang Rice Terrace)
  SANUR_BEACH: { lat: -8.7071782, lng: 115.2626236 },      // 사누르 비치 (Sanur Beach)
  ULUWATU_TEMPLE: { lat: -8.8291432, lng: 115.0849069 },   // 울루와뚜 사원 (Uluwatu Temple)
  POPPIES_LANE_2: { lat: -8.7170731, lng: 115.169795 },    // 뽀삐스 거리 2 (Jl. Poppies Lane II, Kuta)
  KUTA_NIGHT_MARKET: { lat: -8.7249158, lng: 115.1782113 }, // 꾸따 야시장 (Blambangan Senggol Night Market)
});

const MEMBERS = [
  { personId: 'm1', label: '멤버 1 / 총무', role: 'owner' },
  { personId: 'm2', label: '멤버 2', role: 'editor' },
  { personId: 'm3', label: '멤버 3', role: 'editor' },
  { personId: 'm4', label: '멤버 4', role: 'viewer' },
];

const KAJANE_ADDR = 'Jl. Monkey Forest No.20, Ubud, Gianyar, Bali';
const VILLA_AURAYA_ADDR = 'Gg. Kuku Anyar B No.18, Kerobokan Kelod, Kuta Utara, Badung, Bali';
const PUS_ADDR = 'Gimhae International Airport (PUS), 108 Gonghangjinip-ro, Gangseo-gu, Busan';
const DPS_ADDR = 'Ngurah Rai International Airport (DPS), Badung, Bali';
const SACHEON_ADDR = '경상남도 사천시 시청로 77 (사천시청)';

function leg(id, dayId, variantId, fromStopId, toStopId, mode, durationMin, roadDistanceM = null) {
  return {
    id,
    type: 'leg',
    revision: 1,
    updatedBy: 'seed',
    updatedAt: SEED_AT,
    dayId,
    variantId,
    fromStopId,
    toStopId,
    mode,
    durationMin,
    roadDistanceM,
    source: 'manual',
    status: '확인',
    geometry: null,
    computedAt: null,
  };
}

/**
 * 발리 7일 일정 전체 문서 (v1.1 스키마 · 2027-01-20 ~ 2027-01-26 · Day 1~7 · 41곳 + 메모 2)
 *  · v1.9.2: 승인된 7일표 그대로 — 사천↔김해·함안휴게소 아침·BX569/BX570 항공(flight) 구간·공항/한국 좌표 포함.
 *  · 이동 시간: TMAP(한국)·Google Maps(발리) 실측. 대부분의 구간은 승인표 시각이 딱 맞도록 반영하고,
 *    승인표의 시각과 실측 이동시간이 서로 겹치는 곳(예: 6일차 울루와뚜 13:00 종료 + 50분 → 13:30)만
 *    이전 일정의 종료 시각을 앞당겨(12:40) 시각표가 경고 없이 이어지게 했다.
 *  · 시차: Day 1은 한국(KST) 출발 → 발리(WITA, -1시간) 도착, Day 7은 발리 출발 → 한국 도착.
 *    앱의 시각 계산은 두 나라 시계 그대로의 '벽시계 시각'을 쓰고, 항공 구간의 실제 비행시간
 *    (BX569 6시간 40분 · BX570 6시간 55분)을 leg.durationMin 에 담는다.
 */
export function buildBaliSeed() {
  const C = VERIFIED_COORDS;

  const days = [
    day('day_1', 1, '2027-01-20', '사천 → 김해 → 발리 (KST→WITA -1시간)'),
    day('day_2', 2, '2027-01-21', '동부 스노클링 · 우붓'),
    day('day_3', 3, '2027-01-22', '바뚜르 일출 · 우붓 핵심'),
    day('day_4', 4, '2027-01-23', '우붓 체크아웃 → 스미냑'),
    day('day_5', 5, '2027-01-24', '사누르 · 스미냑 여유'),
    day('day_6', 6, '2027-01-25', '남부 투어 → 공항'),
    day('day_7', 7, '2027-01-26', '발리 → 김해 → 휴게소 아침 → 사천 (KST)'),
  ];

  const stops = [
    // ================= Day 1 · 1/20(수) · 사천 → 김해 → 발리 =================
    stop('stop_1_1', {
      dayId: 'day_1', variantId: 'var_1a', order: 1,
      title: '사천시청 출발', cat: 'move', fixed: false, startTime: '12:15', endTime: '',
      durationMin: 0, bufferMin: 7,
      lat: C.SACHEON_CITY_HALL.lat, lng: C.SACHEON_CITY_HALL.lng,
      address: SACHEON_ADDR,
      memo: '12:15 사천시청 출발 → 14:00 김해 국제공항 도착 목표. TMAP 실측 98분 · 120km (출발 준비 여유 7분 포함).',
    }),
    stop('stop_1_2', {
      dayId: 'day_1', variantId: 'var_1a', order: 2,
      title: '김해 국제공항 (체크인·수하물·출국수속)', cat: 'move', fixed: false, startTime: '14:00', endTime: '',
      durationMin: 48, bufferMin: 0,
      lat: C.AIRPORT_PUS.lat, lng: C.AIRPORT_PUS.lng,
      address: PUS_ADDR,
      memo: '14:00 도착 목표 · 체크인·수하물·출국수속 → 14:50 공항 저녁 식사. NOL 일정표 Day 1 메모: "14시까지 도착 / 출발 전 식사하…".',
    }),
    stop('stop_1_3', {
      dayId: 'day_1', variantId: 'var_1a', order: 3,
      title: '공항 저녁 식사 (김해공항 국제선 3층)', cat: 'food', fixed: false, startTime: '14:50', endTime: '15:50',
      durationMin: 60, bufferMin: 0,
      lat: C.PUS_MEAL.lat, lng: C.PUS_MEAL.lng,
      address: '부산광역시 강서구 공항진입로 108 김해국제공항 국제선 3층 식당가',
      hoursNote: '국제선 3층 식당가 — 명가의 뜰 김해국제공항 국제선 기준 좌표 (터미널 내 다른 식당도 가능)',
      memo: '14:50~15:50 공항 저녁 식사 (출발 전). 식사 후 15:50 탑승구로 이동.',
    }),
    stop('stop_1_4', {
      dayId: 'day_1', variantId: 'var_1a', order: 4,
      title: 'BX569 에어부산 출국 (김해 PUS 17:05 → 응우라라이 DPS 22:45)', cat: 'move', fixed: true, startTime: '17:05', endTime: '22:45',
      durationMin: 340, bufferMin: 0,
      lat: C.AIRPORT_PUS.lat, lng: C.AIRPORT_PUS.lng,
      address: '김해국제공항 국제선 (PUS) 출발 → 응우라라이 국제공항 (DPS) 도착',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '에어부산 BX569 · 2027-01-20(수) 17:05 김해(PUS) 출발 → 22:45 응우라라이(DPS) 도착. 실제 비행 6시간 40분 (KST→WITA -1시간 시차). 앱 시각 계산은 두 나라 시계 그대로 17:05~22:45(5시간 40분)로 표시하고, 항공 구간 이동시간은 6시간 40분으로 입력돼 있어요. 🔒 고정. e-티켓 시각·탑승구는 출발 전 재확인.',
    }),
    stop('stop_1_5', {
      dayId: 'day_1', variantId: 'var_1a', order: 5,
      title: '입국수속·수하물·공항 셔틀 미팅', cat: 'move', fixed: false, startTime: '22:45', endTime: '00:00',
      durationMin: 75, bufferMin: 0,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: DPS_ADDR,
      memo: '22:45 응우라라이 공항 도착 → 00:00 입국수속·수하물·공항 셔틀 미팅 (약 75분 추정). NOL 일정표 Day 1 메모: "올인도네시아 입국2일전 비자.입국 신청", "공항 셔틀 예약하기".',
    }),
    stop('stop_1_6', {
      dayId: 'day_1', variantId: 'var_1a', order: 6,
      title: '카자네 무아 빌라 (심야 도착)', cat: 'stay', fixed: false, startTime: '', endTime: '',
      durationMin: 95, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      hoursNote: '조식·에프터눈티 02:00~12:00 (NOL 메모 "조식.에프터눈티.2~12시") · 심야 체크인 사전 연락 필요',
      memo: '00:00 응우라라이 공항 출발 → 01:35 카자네 무아 빌라 도착 예정 (Google 실측 94분 · 40.7km). 심야 체크인 사전 연락 필요! NOL 일정표 ③ 메모: "조식.에프터눈티.2~12시". Day 2 ① 메모: "우붓시내어디든 호텔셔틀 무료…". 도착 시각(01:34 +1일)은 앞 일정에서 자동 계산됩니다.',
    }),
    note('note_1_1', 'day_1', 'var_1a', 7,
      'NOL 일정표 Day 1 메모: "12월 6일~20일 여권 확인 및 발급, 숙소 예약 확인, 항공권 확인, 차량 업체 견적 요청…"'),

    // ================= Day 2 · 1/21(목) · 동부 스노클링·우붓 =================
    stop('stop_2_1', {
      dayId: 'day_2', variantId: 'var_2a', order: 1,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '08:30', endTime: '',
      durationMin: 30, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      hoursNote: '조식·에프터눈티 02:00~12:00 (NOL 메모)',
      memo: 'NOL 일정표 Day 2 ① 숙소 — 08:30 조식 후 출발. NOL 메모: "우붓시내어디든 호텔셔틀 무료…". 블루 라군까지 Google 실측 78분 · 38.4km.',
    }),
    stop('stop_2_2', {
      dayId: 'day_2', variantId: 'var_2a', order: 2,
      title: '블루 라군 스노클링', cat: 'activity', fixed: true, startTime: '10:30', endTime: '12:30',
      durationMin: 120, bufferMin: 0,
      lat: C.BLUE_LAGOON.lat, lng: C.BLUE_LAGOON.lng,
      address: 'Blue Lagoon Beach, Jl. Bloo Lagoon, Padangbai, Kec. Manggis, Karangasem, Bali',
      memo: 'NOL 일정표 Day 2 ② 테마/체험 · 우붓 — 블루 라군 스노클링 (NOL 고정 🔒 10:30~12:30). Google 지도 이름: Blue Lagoon Beach (Padangbai). 카자네 무아에서 Google 실측 78분 · 38.4km.',
    }),
    stop('stop_2_3', {
      dayId: 'day_2', variantId: 'var_2a', order: 3,
      title: '고아 라와 사원', cat: 'spot', fixed: false, startTime: '12:45', endTime: '13:45',
      durationMin: 60, bufferMin: 0,
      lat: C.GOA_LAWAH.lat, lng: C.GOA_LAWAH.lng,
      address: 'Jl. Raya Goa Lawah, Pesinggahan, Kec. Dawan, Klungkung, Bali',
      memo: 'NOL 일정표 Day 2 ③ 관광명소 — 고아 라와 사원 (Goa Lawah Temple). 블루 라군에서 5km · 약 15분. 12:45~13:45.',
    }),
    stop('stop_2_4', {
      dayId: 'day_2', variantId: 'var_2a', order: 4,
      title: '고아 가자', cat: 'spot', fixed: false, startTime: '15:00', endTime: '16:00',
      durationMin: 60, bufferMin: 0,
      lat: C.GOA_GAJAH.lat, lng: C.GOA_GAJAH.lng,
      address: 'Bedulu, Blahbatuh, Gianyar, Bali',
      memo: 'NOL 일정표 Day 2 ④ 관광명소 · 우붓 — 고아 가자 (Goa Gajah). 고아 라와에서 20.2km · 약 45분. 13:45~15:00 점심·이동 여유.',
    }),
    stop('stop_2_5', {
      dayId: 'day_2', variantId: 'var_2a', order: 5,
      title: '피손 우붓 점', cat: 'food', fixed: false, startTime: '16:15', endTime: '17:30',
      durationMin: 75, bufferMin: 0,
      lat: C.PISON_UBUD.lat, lng: C.PISON_UBUD.lng,
      address: 'Jl. Hanoman No.10X, Ubud, Gianyar, Bali',
      hoursNote: '매일 07:00~23:00 (Google 조회 시점 기준 · 방문 당일 재확인)',
      aiHighlights: '루왁커피·트러플스테이크·라떼 (AI 조사/방문 전 재확인)',
      memo: 'NOL 일정표 Day 2 ⑤ 음식점 · 우붓 — 피손 우붓 점. NOL 메모: "라떼.롱블랙커피.트러플스테이…". 고아 가자에서 2.7km · 약 15분.',
    }),
    stop('stop_2_6', {
      dayId: 'day_2', variantId: 'var_2a', order: 6,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '17:45', endTime: '',
      durationMin: 30, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 Day 2 ⑥ 숙소 · 우붓 — 카자네 무아 빌라 복귀. 피손에서 706m · 도보 약 15분. 17:45 도착.',
    }),

    // ================= Day 3 · 1/22(금) · 바뚜르 일출·우붓 핵심 =================
    stop('stop_3_1', {
      dayId: 'day_3', variantId: 'var_3a', order: 1,
      title: '카자네 무아 빌라 출발', cat: 'stay', fixed: true, startTime: '03:00', endTime: '',
      durationMin: 12, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 Day 3 ① 숙소 — 03:00 카자네 무아 빌라 출발 (🔒 고정). 바뚜르 산까지 Google 실측 78분 · 41km.',
    }),
    stop('stop_3_2', {
      dayId: 'day_3', variantId: 'var_3a', order: 2,
      title: '바뚜르 산 일출', cat: 'spot', fixed: false, startTime: '04:30', endTime: '07:00',
      durationMin: 150, bufferMin: 0,
      lat: C.MOUNT_BATUR.lat, lng: C.MOUNT_BATUR.lng,
      address: 'Mt Batur, South Batur, Kintamani, Bangli, Bali',
      memo: 'NOL 일정표 Day 3 ② 관광명소 — 바뚜르 산 (Mt Batur, Kintamani) 일출. 04:30~07:00. 카자네 무아에서 Google 실측 78분 · 41km.',
    }),
    stop('stop_3_3', {
      dayId: 'day_3', variantId: 'var_3a', order: 3,
      title: '바뚜르 온천', cat: 'activity', fixed: false, startTime: '07:15', endTime: '09:15',
      durationMin: 120, bufferMin: 0,
      lat: C.BATUR_HOT_SPRING.lat, lng: C.BATUR_HOT_SPRING.lng,
      address: 'Batur Natural Hot Spring, Toya Bungkah, Kintamani, Bangli, Bali',
      memo: 'NOL 일정표 Day 3 ③ 테마/체험 — 바뚜르 온천 (Google 지도: Batur Natural Hot Spring · Toya Bungkah). 바뚜르 산에서 2.6km · 약 15분. 07:15~09:15 일출 후 온천·아침 휴식.',
    }),
    stop('stop_3_4', {
      dayId: 'day_3', variantId: 'var_3a', order: 4,
      title: '띠르따 음뿔 사원', cat: 'spot', fixed: true, startTime: '11:00', endTime: '12:30',
      durationMin: 90, bufferMin: 0,
      lat: C.TIRTA_EMPUL.lat, lng: C.TIRTA_EMPUL.lng,
      address: 'Tampaksiring, Gianyar, Bali',
      memo: 'NOL 일정표 Day 3 ④ 관광명소 — 띠르따 음뿔 사원 (Tirta Empul Temple · Tampaksiring) (NOL 고정 🔒). 11:00~12:30. 바뚜르 온천에서 20.6km · 약 60분 (09:15~11:00 이동·휴식 여유).',
    }),
    stop('stop_3_5', {
      dayId: 'day_3', variantId: 'var_3a', order: 5,
      title: '뜨갈랄랑 계단식 논', cat: 'spot', fixed: true, startTime: '14:00', endTime: '15:30',
      durationMin: 90, bufferMin: 0,
      lat: C.TEGALLALANG.lat, lng: C.TEGALLALANG.lng,
      address: 'Jl. Raya Tegallalang, Tegallalang, Gianyar, Bali',
      memo: 'NOL 일정표 Day 3 ⑤ 관광명소 · 우붓 — 뜨갈랄랑 계단식 논 (Tegallalang Rice Terrace) (NOL 고정 🔒). 14:00~15:30. 띠르따 음뿔에서 4.3km · 약 20분 + 점심 (12:30~14:00).',
    }),
    stop('stop_3_6', {
      dayId: 'day_3', variantId: 'var_3a', order: 6,
      title: '카자네 무아 빌라', cat: 'stay', fixed: false, startTime: '16:00', endTime: '17:30',
      durationMin: 90, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      memo: 'NOL 일정표 Day 3 ⑥ 숙소 — 카자네 무아 빌라 복귀·휴식. 뜨갈랄랑에서 9.2km · 약 30분. 16:00~17:30 휴식.',
    }),
    stop('stop_3_7', {
      dayId: 'day_3', variantId: 'var_3a', order: 7,
      title: '와룽 마칸 부 루스', cat: 'food', fixed: false, startTime: '18:00', endTime: '',
      durationMin: 85, bufferMin: 0,
      lat: C.WARUNG_BU_RUS.lat, lng: C.WARUNG_BU_RUS.lng,
      address: 'Jl. Suweta No.9, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 Day 3 ⑦ 음식점 · 우붓 — 와룽 마칸 부 루스 (Warung Makan Bu Rus). 카자네 무아에서 870m · 약 10분. 18:00~19:25 저녁 (19:30 우붓 시장 도보 5분).',
    }),
    stop('stop_3_8', {
      dayId: 'day_3', variantId: 'var_3a', order: 8,
      title: '우붓 시장', cat: 'etc', fixed: false, startTime: '19:30', endTime: '20:30',
      durationMin: 60, bufferMin: 0,
      lat: C.UBUD_MARKET.lat, lng: C.UBUD_MARKET.lng,
      address: 'Jl. Raya Ubud No.35, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 Day 3 ⑧ 쇼핑 · 우붓 — 우붓 시장 (Ubud Art Market). 와룽 마칸 부 루스에서 236m · 도보 약 5분. 19:30~20:30.',
    }),

    // ================= Day 4 · 1/23(토) · 우붓 체크아웃 → 스미냑 =================
    stop('stop_4_1', {
      dayId: 'day_4', variantId: 'var_4a', order: 1,
      title: '카자네 무아 빌라 (체크아웃·수영)', cat: 'stay', fixed: false, startTime: '08:30', endTime: '11:45',
      durationMin: 195, bufferMin: 0,
      lat: C.KAJANE_MUA.lat, lng: C.KAJANE_MUA.lng,
      address: KAJANE_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      hoursNote: '체크아웃 12:00 — 12시 퇴실, 그전까지 수영 (NOL 메모)',
      memo: 'NOL 일정표 Day 4 ① 숙소 — NOL 메모: "12시퇴실. 그전까지 수영하고 …". 08:30~11:45 수영·체크아웃 준비. ARTE까지 721m · 도보 약 15분.',
    }),
    stop('stop_4_2', {
      dayId: 'day_4', variantId: 'var_4a', order: 2,
      title: 'ARTE Italian Restaurant | Ubud', cat: 'food', fixed: false, startTime: '12:00', endTime: '13:00',
      durationMin: 60, bufferMin: 0,
      lat: C.ARTE_UBUD.lat, lng: C.ARTE_UBUD.lng,
      address: 'Jl. Sri Wedari No.4, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 Day 4 ② 맛집 · 나만의 장소 — ARTE Italian Restaurant | Ubud. NOL 메모: "화덕피자맛집.포장가능". 카자네 무아에서 721m · 도보 약 15분.',
    }),
    stop('stop_4_3', {
      dayId: 'day_4', variantId: 'var_4a', order: 3,
      title: '우붓 왕궁', cat: 'spot', fixed: false, startTime: '13:10', endTime: '14:00',
      durationMin: 50, bufferMin: 0,
      lat: C.UBUD_PALACE.lat, lng: C.UBUD_PALACE.lng,
      address: 'Jl. Raya Ubud No.8, Ubud, Gianyar, Bali',
      memo: 'NOL 일정표 Day 4 ③ 관광명소 · 우붓 — 우붓 왕궁 (Ubud Palace). ARTE에서 298m · 도보 약 10분.',
    }),
    stop('stop_4_4', {
      dayId: 'day_4', variantId: 'var_4a', order: 4,
      title: '몽키 포레스트', cat: 'spot', fixed: false, startTime: '14:15', endTime: '15:30',
      durationMin: 75, bufferMin: 0,
      lat: C.MONKEY_FOREST.lat, lng: C.MONKEY_FOREST.lng,
      address: 'Jl. Monkey Forest, Ubud, Gianyar, Bali',
      hoursNote: '매일 09:00~17:00 (월요일 09:00~16:30) — Google 조회 시점 기준 · 방문 당일 재확인',
      memo: 'NOL 일정표 Day 4 ④ 관광명소 · 우붓 — 몽키 포레스트 (Sacred Monkey Forest Sanctuary). 우붓 왕궁에서 1.4km · 도보 약 15분.',
    }),
    stop('stop_4_5', {
      dayId: 'day_4', variantId: 'var_4a', order: 5,
      title: '발리 새 공원', cat: 'spot', fixed: false, startTime: '16:00', endTime: '17:30',
      durationMin: 90, bufferMin: 10,
      lat: C.BALI_BIRD_PARK.lat, lng: C.BALI_BIRD_PARK.lng,
      address: 'Jl. Serma Cok Ngurah Gambir, Singapadu, Sukawati, Gianyar, Bali',
      memo: 'NOL 일정표 Day 4 ⑤ 관광명소 — 발리 새 공원 (Bali Bird Park). NOL 메모: "클룩전날예약하기". 몽키 포레스트에서 Google 실측 31분 · 11.3km (시각표는 30분으로 맞춤). 16:00~17:30.',
    }),
    stop('stop_4_6', {
      dayId: 'day_4', variantId: 'var_4a', order: 6,
      title: 'Villa Auraya (스미냑)', cat: 'stay', fixed: false, startTime: '18:40', endTime: '',
      durationMin: 30, bufferMin: 0,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: VILLA_AURAYA_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      hoursNote: '체크인 15:00~23:00 (NOL 메모 "3~11")',
      memo: 'NOL 일정표 Day 4 ⑥ 숙소 · 나만의 장소 — Villa Auraya (스미냑). NOL 메모: "3~11" (체크인 3~11시). 발리 새 공원에서 Google 실측 60분 · 18.8km (17:30 출발 → 18:40 도착).',
    }),
    stop('stop_4_7', {
      dayId: 'day_4', variantId: 'var_4a', order: 7,
      title: 'Kelia Spa', cat: 'activity', fixed: false, startTime: '19:30', endTime: '21:00',
      durationMin: 90, bufferMin: 0,
      lat: C.KELIA_SPA.lat, lng: C.KELIA_SPA.lng,
      address: 'Jl. Cendrawasih, Kerobokan Kelod, Kuta Utara, Badung, Bali',
      memo: 'NOL 일정표 Day 4 ⑦ 나만의 장소 — Kelia Spa (스미냑). Villa Auraya에서 424m · 도보 약 5분. 19:30~21:00.',
    }),

    // ================= Day 5 · 1/24(일) · 사누르·스미냑 여유 =================
    stop('stop_5_1', {
      dayId: 'day_5', variantId: 'var_5a', order: 1,
      title: 'Villa Auraya 출발', cat: 'stay', fixed: false, startTime: '09:30', endTime: '',
      durationMin: 0, bufferMin: 4,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: VILLA_AURAYA_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'Villa Auraya 출발 (09:30) → 사누르 비치까지 Google 실측 46분 · 17.9km. 10:20 도착 목표 (출발 준비 여유 4분 포함).',
    }),
    stop('stop_5_2', {
      dayId: 'day_5', variantId: 'var_5a', order: 2,
      title: '사누르 비치', cat: 'spot', fixed: false, startTime: '10:20', endTime: '14:00',
      durationMin: 220, bufferMin: 0,
      lat: C.SANUR_BEACH.lat, lng: C.SANUR_BEACH.lng,
      address: 'Sanur Beach, Sanur, Denpasar Selatan, Bali',
      memo: 'NOL 일정표 Day 5 ② 관광명소 · 사누르 — 사누르 비치 (Sanur Beach). 10:20~14:00 산책·점심·카페. Villa Auraya에서 Google 실측 46분 · 17.9km.',
    }),
    stop('stop_5_3', {
      dayId: 'day_5', variantId: 'var_5a', order: 3,
      title: 'Villa Auraya 복귀·휴식', cat: 'stay', fixed: false, startTime: '15:00', endTime: '17:30',
      durationMin: 150, bufferMin: 0,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: VILLA_AURAYA_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'NOL 일정표 Day 5 ① 숙소 — Villa Auraya 복귀·휴식 (15:00~17:30 수영·휴식). 사누르 비치에서 11.9km · 약 45분 (NOL 거리).',
    }),
    stop('stop_5_4', {
      dayId: 'day_5', variantId: 'var_5a', order: 4,
      title: '와룽 니아', cat: 'food', fixed: false, startTime: '18:00', endTime: '19:30',
      durationMin: 90, bufferMin: 0,
      lat: C.WARUNG_NIA.lat, lng: C.WARUNG_NIA.lng,
      address: 'Jl. Kayu Aya No.19-21, Seminyak, Badung, Bali',
      memo: 'NOL 일정표 Day 5 ③ 음식점 · 스미냑 — 와룽 니아 (Warung Nia Balinese Food & Pork Ribs). NOL 메모: "치킨사테.세트말고 폭립.사테 단품". Villa Auraya에서 약 1.4km · 약 10분. 18:00~19:30 저녁.',
    }),

    // ================= Day 6 · 1/25(월) · 남부 투어 → 공항 =================
    stop('stop_6_1', {
      dayId: 'day_6', variantId: 'var_6a', order: 1,
      title: 'Villa Auraya 출발', cat: 'stay', fixed: false, startTime: '09:30', endTime: '',
      durationMin: 0, bufferMin: 0,
      lat: C.VILLA_AURAYA.lat, lng: C.VILLA_AURAYA.lng,
      address: VILLA_AURAYA_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'Villa Auraya 출발 (09:30) → 울루와뚜 사원까지 Google 실측 79분 · 29.8km (10:49 도착 예정, 11:00 일정 시작).',
    }),
    stop('stop_6_2', {
      dayId: 'day_6', variantId: 'var_6a', order: 2,
      title: '울루와뚜 사원', cat: 'spot', fixed: false, startTime: '11:00', endTime: '12:40',
      durationMin: 100, bufferMin: 0,
      lat: C.ULUWATU_TEMPLE.lat, lng: C.ULUWATU_TEMPLE.lng,
      address: 'Pecatu, South Kuta, Badung, Bali',
      memo: 'NOL 일정표 Day 6 ② 관광명소 — 울루와뚜 사원 (Uluwatu Temple). 11:00~12:40 (사원 + 점심). Villa Auraya에서 Google 실측 79분 · 29.8km. ※ 승인표는 13:00 종료였지만 13:30 뽀삐스 거리 2 도착과 맞도록 12:40 출발로 조정.',
    }),
    stop('stop_6_3', {
      dayId: 'day_6', variantId: 'var_6a', order: 3,
      title: '뽀삐스 거리 2', cat: 'spot', fixed: false, startTime: '13:30', endTime: '15:00',
      durationMin: 90, bufferMin: 0,
      lat: C.POPPIES_LANE_2.lat, lng: C.POPPIES_LANE_2.lng,
      address: 'Jl. Poppies Lane II, Kuta, Badung, Bali',
      memo: 'NOL 일정표 Day 6 ③ 관광명소 · 꾸따 — 뽀삐스 거리 2 (Jl. Poppies Lane II). 울루와뚜 사원에서 15.7km · 약 50분. 13:30~15:00.',
    }),
    stop('stop_6_4', {
      dayId: 'day_6', variantId: 'var_6a', order: 4,
      title: '꾸따 야시장', cat: 'etc', fixed: false, startTime: '15:30', endTime: '17:00',
      durationMin: 90, bufferMin: 0,
      lat: C.KUTA_NIGHT_MARKET.lat, lng: C.KUTA_NIGHT_MARKET.lng,
      address: 'Blambangan Senggol Night Market, Jl. Blambangan, Kuta, Badung, Bali',
      memo: 'NOL 일정표 Day 6 ④ 쇼핑 · 꾸따 — 꾸따 야시장 (Google 지도: Blambangan Senggol Night Market · Jl. Blambangan). 뽀삐스 거리 2에서 848m · 약 9분. 15:30~17:00.',
    }),
    stop('stop_6_5', {
      dayId: 'day_6', variantId: 'var_6a', order: 5,
      title: '재스민 스파', cat: 'activity', fixed: false, startTime: '17:30', endTime: '19:30',
      durationMin: 120, bufferMin: 0,
      lat: C.JASMINE_SPA_KUTA.lat, lng: C.JASMINE_SPA_KUTA.lng,
      address: 'Jl. Bypass Ngurah Rai, Tuban, Kuta, Badung, Bali',
      memo: 'NOL 일정표 Day 6 ⑤ 테마/체험 · 꾸따 — 재스민 스파 (Google 지도 검색: Jasmine Aromatic House · Jl. Bypass Ngurah Rai, Tuban — 같은 곳으로 추정, 방문 전 확인). 꾸따 야시장에서 1.6km · 약 9분. 17:30~19:30 샤워·짐 정리.',
    }),
    stop('stop_6_6', {
      dayId: 'day_6', variantId: 'var_6a', order: 6,
      title: '응우라라이 공항 (출국수속)', cat: 'move', fixed: false, startTime: '20:00', endTime: '20:30',
      durationMin: 30, bufferMin: 0,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: DPS_ADDR,
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: 'NOL 일정표 Day 6 ⑥ 관광명소 — 응우라라이 공항 (DPS). 재스민 스파에서 1.7km · 약 7분. 20:00~20:30 출국수속 → 00:05 BX570 탑승 (4시간 여유).',
    }),
    note('note_6_1', 'day_6', 'var_6a', 7,
      'NOL 일정표 Day 6 하단 미지정 메모: "남부투어.띠르따..." — 날짜·장소가 지정되지 않은 메모라 원문 그대로 보존합니다.'),

    // ================= Day 7 · 1/26(화) · 발리 → 김해 → 휴게소 아침 → 사천 (KST) =================
    stop('stop_7_1', {
      dayId: 'day_7', variantId: 'var_7a', order: 1,
      title: 'BX570 에어부산 귀국 (응우라라이 DPS 00:05 → 김해 PUS 08:00)', cat: 'move', fixed: true, startTime: '00:05', endTime: '08:00',
      durationMin: 475, bufferMin: 0,
      lat: C.AIRPORT_DPS.lat, lng: C.AIRPORT_DPS.lng,
      address: '응우라라이 국제공항 (DPS) 출발 → 김해국제공항 (PUS) 도착',
      bookingStatus: '바우처 대조 필요(미확인)',
      memo: '에어부산 BX570 · 2027-01-26(화) 00:05 응우라라이(DPS) 출발 → 08:00 김해(PUS) 도착. 실제 비행 6시간 55분 (WITA→KST +1시간 시차). 앱 시각 계산은 두 나라 시계 그대로 00:05~08:00(7시간 55분)로 표시하고, 항공 구간 이동시간은 6시간 55분으로 입력돼 있어요. 🔒 고정. e-티켓 시각·탑승구는 출발 전 재확인.',
    }),
    stop('stop_7_2', {
      dayId: 'day_7', variantId: 'var_7a', order: 2,
      title: '김해 국제공항 (08:00 도착 · 입국수속 · 08:40 출발)', cat: 'move', fixed: false, startTime: '08:00', endTime: '08:40',
      durationMin: 40, bufferMin: 0,
      lat: C.AIRPORT_PUS.lat, lng: C.AIRPORT_PUS.lng,
      address: PUS_ADDR,
      memo: '08:00 김해 도착 → 입국수속·수하물·차량 픽업 → 08:40 출발. 함안휴게소(순천방향)까지 TMAP 실측 65분 · 69.5km.',
    }),
    stop('stop_7_3', {
      dayId: 'day_7', variantId: 'var_7a', order: 3,
      title: '함안휴게소(순천방향) 아침 식사·휴식', cat: 'food', fixed: false, startTime: '09:45', endTime: '10:30',
      durationMin: 45, bufferMin: 0,
      lat: C.HAMAN_REST_AREA.lat, lng: C.HAMAN_REST_AREA.lng,
      address: '경상남도 함안군 군북면 유현리 990-2 (함안휴게소 순천방향)',
      memo: '09:45~10:30 함안휴게소(순천방향) 아침 식사·휴식. 김해공항에서 TMAP 실측 65분 · 69.5km.',
    }),
    stop('stop_7_4', {
      dayId: 'day_7', variantId: 'var_7a', order: 4,
      title: '사천시청 도착', cat: 'move', fixed: false, startTime: '11:15', endTime: '',
      durationMin: 0, bufferMin: 0,
      lat: C.SACHEON_CITY_HALL.lat, lng: C.SACHEON_CITY_HALL.lng,
      address: SACHEON_ADDR,
      memo: '함안휴게소에서 사천시청까지 TMAP 실측 46분 · 48.8km (시각표는 45분으로 맞춰 11:15 도착). 전체 김해공항 → 사천시청 약 2시간 15분.',
    }),
  ];

  // 구간(leg) — 승인표의 이동수단·실측 시간/거리. 항공(flight)은 지도에 하늘색 점선으로 그려지고 도로 길찾기를 조회하지 않는다.
  const legs = [
    // Day 1
    leg('leg_1_1_1_2', 'day_1', 'var_1a', 'stop_1_1', 'stop_1_2', 'car', 98, 120000),
    leg('leg_1_2_1_3', 'day_1', 'var_1a', 'stop_1_2', 'stop_1_3', 'walk', 2, null),
    leg('leg_1_3_1_4', 'day_1', 'var_1a', 'stop_1_3', 'stop_1_4', 'walk', 2, null),
    leg('leg_1_4_1_5', 'day_1', 'var_1a', 'stop_1_4', 'stop_1_5', 'flight', 400, null), // BX569 비행 6시간 40분
    leg('leg_1_5_1_6', 'day_1', 'var_1a', 'stop_1_5', 'stop_1_6', 'car', 94, 40700),
    // Day 2
    leg('leg_2_1_2_2', 'day_2', 'var_2a', 'stop_2_1', 'stop_2_2', 'car', 78, 38400),
    leg('leg_2_2_2_3', 'day_2', 'var_2a', 'stop_2_2', 'stop_2_3', 'car', 15, 5000),
    leg('leg_2_3_2_4', 'day_2', 'var_2a', 'stop_2_3', 'stop_2_4', 'car', 45, 20200),
    leg('leg_2_4_2_5', 'day_2', 'var_2a', 'stop_2_4', 'stop_2_5', 'car', 15, 2700),
    leg('leg_2_5_2_6', 'day_2', 'var_2a', 'stop_2_5', 'stop_2_6', 'walk', 15, null),
    // Day 3
    leg('leg_3_1_3_2', 'day_3', 'var_3a', 'stop_3_1', 'stop_3_2', 'car', 78, 41000),
    leg('leg_3_2_3_3', 'day_3', 'var_3a', 'stop_3_2', 'stop_3_3', 'car', 15, 2600),
    leg('leg_3_3_3_4', 'day_3', 'var_3a', 'stop_3_3', 'stop_3_4', 'car', 60, 20600),
    leg('leg_3_4_3_5', 'day_3', 'var_3a', 'stop_3_4', 'stop_3_5', 'car', 20, 4300),
    leg('leg_3_5_3_6', 'day_3', 'var_3a', 'stop_3_5', 'stop_3_6', 'car', 30, 9200),
    leg('leg_3_6_3_7', 'day_3', 'var_3a', 'stop_3_6', 'stop_3_7', 'car', 10, 870),
    leg('leg_3_7_3_8', 'day_3', 'var_3a', 'stop_3_7', 'stop_3_8', 'walk', 5, null),
    // Day 4
    leg('leg_4_1_4_2', 'day_4', 'var_4a', 'stop_4_1', 'stop_4_2', 'walk', 15, null),
    leg('leg_4_2_4_3', 'day_4', 'var_4a', 'stop_4_2', 'stop_4_3', 'walk', 10, null),
    leg('leg_4_3_4_4', 'day_4', 'var_4a', 'stop_4_3', 'stop_4_4', 'walk', 15, null),
    leg('leg_4_4_4_5', 'day_4', 'var_4a', 'stop_4_4', 'stop_4_5', 'car', 30, 11300),
    leg('leg_4_5_4_6', 'day_4', 'var_4a', 'stop_4_5', 'stop_4_6', 'car', 60, 18800),
    leg('leg_4_6_4_7', 'day_4', 'var_4a', 'stop_4_6', 'stop_4_7', 'walk', 5, null),
    // Day 5
    leg('leg_5_1_5_2', 'day_5', 'var_5a', 'stop_5_1', 'stop_5_2', 'car', 46, 17900),
    leg('leg_5_2_5_3', 'day_5', 'var_5a', 'stop_5_2', 'stop_5_3', 'car', 45, 11900),
    leg('leg_5_3_5_4', 'day_5', 'var_5a', 'stop_5_3', 'stop_5_4', 'car', 10, null),
    // Day 6
    leg('leg_6_1_6_2', 'day_6', 'var_6a', 'stop_6_1', 'stop_6_2', 'car', 79, 29800),
    leg('leg_6_2_6_3', 'day_6', 'var_6a', 'stop_6_2', 'stop_6_3', 'car', 50, 15700),
    leg('leg_6_3_6_4', 'day_6', 'var_6a', 'stop_6_3', 'stop_6_4', 'car', 9, 848),
    leg('leg_6_4_6_5', 'day_6', 'var_6a', 'stop_6_4', 'stop_6_5', 'car', 9, 1600),
    leg('leg_6_5_6_6', 'day_6', 'var_6a', 'stop_6_5', 'stop_6_6', 'car', 7, 1700),
    // Day 7
    leg('leg_7_1_7_2', 'day_7', 'var_7a', 'stop_7_1', 'stop_7_2', 'flight', 415, null), // BX570 비행 6시간 55분
    leg('leg_7_2_7_3', 'day_7', 'var_7a', 'stop_7_2', 'stop_7_3', 'car', 65, 69500),
    leg('leg_7_3_7_4', 'day_7', 'var_7a', 'stop_7_3', 'stop_7_4', 'car', 45, 48800),
  ];

  const wishlist = [
    { id: 'w_1', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '우붓 스윙 (후보)', cat: 'spot', lat: null, lng: null, memo: 'NOL 일정표 지도 영역에 보이던 주변 후보 — 좌표·영업시간 미입력, 후보 단계' },
    { id: 'w_2', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '짐바란 비치 선셋 (후보)', cat: 'spot', lat: null, lng: null, memo: '좌표·영업시간 미입력 — 후보 단계' },
    { id: 'w_3', revision: 1, updatedBy: 'seed', updatedAt: SEED_AT, title: '꾸따 비치 산책 (후보)', cat: 'spot', lat: null, lng: null, memo: 'Day 6 뽀삐스 거리 2·꾸따 야시장 동선과 함께 판단' },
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
    ['c_4', '서류·예약', '귀국 항공편 BX570 · 2027-01-26(화) 00:05 DPS 출발 → 08:00 PUS 도착 — e-티켓 시각 재확인'],
    ['c_5', '짐', '상비약·모기 기피제'],
    ['c_6', '짐', '충전기·멀티어댑터'],
    ['c_7', '짐', '스파·풀 이용용 여벌 옷·수영복'],
    ['c_8', '짐', '방수팩·자외선 차단제'],
    ['c_9', '출발 당일', '여권·지갑·휴대폰 최종 확인'],
    ['c_10', '출발 당일', 'BX569 17:05 PUS 출발 — 사천시청 12:15 출발 · 14:00 공항 도착 목표'],
    ['c_11', '서류·예약', '최신 일정표 PDF 별도 파일로 보관'],
    ['c_12', '서류·예약', '올인도네시아(All Indonesia) 입국 2일 전 비자·입국 신청 (Day 1 메모)'],
    ['c_13', '서류·예약', '응우라라이 공항 → 우붓 공항 셔틀 예약하기 (Day 1 메모)'],
    ['c_14', '서류·예약', '카자네 무아 빌라 심야 체크인(00:00~01:35 도착) 사전 연락'],
    ['c_15', '서류·예약', '발리 새 공원 클룩 전날 예약하기 (Day 4 메모)'],
  ].map(([id, group, text]) => ({ id, group, text, done: false, doneBy: null, revision: 1, updatedBy: 'seed', updatedAt: SEED_AT }));

  return {
    schemaVersion: SCHEMA_VERSION,
    seedVersion: SEED_VERSION,
    tripId: 'trip_bali_draft_001',
    revision: 1,
    updatedAt: SEED_AT,
    trip: {
      title: '발리 가족여행 (2027-01-20 ~ 01-26 · 7일)',
      startDate: '2027-01-20',
      endDate: '2027-01-26',
      endDateStatus: '',
      returnDateStatus: '',
      homeTz: 'Asia/Seoul',
      localTz: 'Asia/Makassar',
      members: MEMBERS.map((m) => ({ ...m })),
      currencyRates: [
        { cur: 'KRW', toKRW: 1, asOf: '2026-12-29', source: '기준' },
        { cur: 'IDR', toKRW: 0.088, asOf: '2026-12-29', source: '예시값 — 사용 전 수정' },
        { cur: 'USD', toKRW: 1450, asOf: '2026-12-29', source: '예시값 — 사용 전 수정' },
        { cur: 'JPY', toKRW: 9.6, asOf: '2026-12-29', source: '예시값 — 사용 전 수정' },
      ],
    },
    days,
    stops,
    legs,
    wishlist,
    votes,
    vouchers: [],
    assignments,
    checklist,
    expenses: [],
    photos: [],
    auditLog: [{
      id: 'chg_seed', entityType: 'trip', entityId: 'trip_bali_draft_001', change: 'seed',
      by: 'seed', at: SEED_AT, summary: '발리 7일 일정(2027-01-20 ~ 01-26) — Day 1~7 · 41곳 · 메모 2 · 구간 34개(항공 BX569/BX570 포함)',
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
