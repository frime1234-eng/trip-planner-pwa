// js/schema.js — 앱 전역 상수 · 스키마 버전 · 카테고리/모드 정의
// (공유 여행 플래너 PWA · Phase 1 MVP · schemaVersion trip-planner-v1.1)

export const APP_VERSION = '1.9.2';
export const SCHEMA_VERSION = 'trip-planner-v1.1';
export const DB_NAME = 'trip_planner_v1';
// v2: 다중 여행 스냅샷 저장소('trips') 추가 (기존 단일 여행 데이터는 자동 마이그레이션)
export const DB_VERSION = 2;
export const TRIP_STORE = 'trips';

// 항목별 엔티티 저장소 (IndexedDB object store 이름 = 이 키)
// meta는 keyPath 'key', 나머지는 keyPath 'id'
export const ENTITY_STORES = [
  'meta', 'days', 'stops', 'legs', 'wishlist', 'votes',
  'vouchers', 'assignments', 'checklist', 'expenses', 'photos', 'history',
];

// 카테고리 색 (DEV_PLAN v1.1 §4 고정값)
export const CATS = Object.freeze({
  stay:     { label: '숙소', color: '#14B8A6', icon: '🏨' },
  spot:     { label: '관광', color: '#8B5CF6', icon: '📸' },
  activity: { label: '체험', color: '#7C3AED', icon: '🤿' },
  food:     { label: '식당', color: '#F43F5E', icon: '🍽️' },
  move:     { label: '이동', color: '#2563EB', icon: '🚐' },
  etc:      { label: '기타', color: '#64748B', icon: '📌' },
});
export const CAT_ORDER = ['stay', 'spot', 'activity', 'food', 'move', 'etc'];

// 이동수단 — 차량·도보·대중교통별로 경로 조회(Google 길찾기 → 폴백) 또는 직접 입력.
// v1.9.2: 항공(flight) 추가 — 도로 길찾기 없이 지도에 하늘색 점선(대권)으로 그린다. 비행시간은 직접 입력.
export const LEG_MODES = Object.freeze({
  car:     { label: '차량', icon: '🚗' },
  taxi:    { label: '택시·Grab', icon: '🚕' },
  walk:    { label: '도보', icon: '🚶' },
  shuttle: { label: '셔틀', icon: '🚐' },
  transit: { label: '대중교통', icon: '🚌' },
  flight:  { label: '항공', icon: '✈️' },
});
// 이동수단 → 길찾기 조회 모드 (driving / walking / transit). 항공은 도로 길찾기를 조회하지 않는다(flight).
export const LEG_TRAVEL_MODES = Object.freeze({
  car: 'driving', taxi: 'driving', shuttle: 'driving', walk: 'walking', transit: 'transit', flight: 'flight',
});

export const BOOKING_STATUS = [
  '미예약',
  '예약 필요',
  '예약 진행 중',
  '예약 완료',
  '바우처 대조 필요(미확인)',
  '취소',
];

// v1.6.0: 주요 여행 통화 15종 (가계부 통화 선택·환율표·자동 환율 조회 공통)
export const CURRENCIES = [
  'KRW', 'IDR', 'USD', 'JPY', 'EUR', 'THB', 'VND', 'GBP',
  'CNY', 'TWD', 'SGD', 'AUD', 'HKD', 'PHP', 'MYR',
];
export const CURRENCY_SYMBOL = Object.freeze({
  KRW: '₩', IDR: 'Rp', USD: '$', JPY: '¥', EUR: '€', THB: '฿', VND: '₫', GBP: '£',
  CNY: '¥', TWD: 'NT$', SGD: 'S$', AUD: 'A$', HKD: 'HK$', PHP: '₱', MYR: 'RM',
});

export const DEFAULT_TZS = Object.freeze({ home: 'Asia/Seoul', local: 'Asia/Makassar' });

export const CHECK_GROUPS = ['서류·예약', '짐', '출발 당일'];
export const EXPENSE_CATS = ['식비', '교통', '숙소', '체험·투어', '쇼핑', '기타'];

export const MEMBER_ROLES = Object.freeze({
  owner: '소유자',
  editor: '편집자',
  viewer: '열람자',
});
// Phase 1은 단일 기기이므로 로컬에서 편집 가능한 역할 (Phase 2에서 서버 RLS로 강제)
export const EDITABLE_ROLES = ['owner', 'editor'];

export const DEFAULT_ROUNDING_RULE = '1원 단위 반올림, 잔액은 결제자 부담';

// OSRM(차량 대체 경로) 정책 관련 상수 — v1.5.0: Nominatim·OSM 타일·Leaflet CDN 제거
export const OSRM_ENDPOINT = 'https://router.project-osrm.org/route/v1/driving';

// v1.6.0 외부 무료 API (키 없음 · 교차 출처라 SW 캐시 대상에서도 제외)
export const WEATHER_API_HOST = 'api.open-meteo.com';
export const RATES_API_HOSTS = ['api.frankfurter.dev', 'open.er-api.com'];
export const OSRM_MIN_INTERVAL_MS = 1000;

// 서비스 워커가 절대 캐시하지 않는 외부 호스트
// (OSRM 경로 · Google Maps JS API · Places API · Open-Meteo 날씨 · 무료 환율 API)
export const NO_CACHE_HOSTS = [
  'router.project-osrm.org',
  'maps.googleapis.com',
  'places.googleapis.com',
  'maps.gstatic.com',
  'api.open-meteo.com',
  'api.frankfurter.dev',
  'open.er-api.com',
];
