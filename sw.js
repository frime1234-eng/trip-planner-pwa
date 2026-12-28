// sw.js — 서비스 워커 (Phase 1: 앱 셸만 캐시)
//
// 캐시 대상: 이 앱의 정적 파일(앱 셸)만. 첫 화면 비밀번호 게이트(index.html·js/auth*.js·js/gate.js)도
// 앱 셸의 일부라 오프라인에서도 게이트 화면이 뜬다.
// 절대 캐시하지 않음: OSRM 경로, Google Maps JS API(maps.googleapis.com),
//                    Places API (New)(places.googleapis.com), Open-Meteo 날씨(api.open-meteo.com),
//                    무료 환율 API(api.frankfurter.dev · open.er-api.com) 및 그 밖의 모든 교차 출처 요청.
//  → 지도·검색·날씨·환율은 온라인 전용이며 일괄 다운로드·오프라인 저장을 하지 않는다.
//  → 외부 Google Maps·Places·날씨·환율 응답은 SW 캐시에 절대 넣지 않는다.
//  → 오프라인·연결 실패 시에는 일정·주소·좌표 + 배경 없는 순서도(SVG)를 사용한다.
// 첫 화면 비밀번호 게이트 관련 캐시 규칙:
//  · 비밀번호 원문은 어떤 파일에도 없다(js/auth-config.js 에 salt·hash 만).
//  · 잠금 해제 상태(localStorage)는 캐시에 넣지 않는다.
//  · APP_SHELL 에 나열된 이 앱의 정적 파일만 캐시에 쓴다(그 밖의 같은 출처 응답은 캐시하지 않음).
//    → 게이트 우회용 가짜 응답이나 입력값이 Cache Storage 에 남지 않는다.

const CACHE_VERSION = 'v1.9.0';
const CACHE_NAME = `trip-planner-shell-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './js/app.js',
  './js/auth.js',
  './js/auth-config.js',
  './js/gate.js',
  './js/store.js',
  './js/time.js',
  './js/map.js',
  './js/maps-config.js',
  './js/gmaps.js',
  './js/ai-patch.js',
  './js/export.js',
  './js/weather.js',
  './js/rates.js',
  './js/dayroutes.js',
  './js/seed.js',
  './js/schema.js',
  './js/theme.js',
  './js/dashboard.js',
  './js/schema-migrations/v1_to_v1.1.js',
  './icon-192.png',
  './icon-512.png',
];

// 이 앱 셸 목록에 있는 URL 만 캐시에 쓴다 (게이트 우회·임의 응답 캐시 방지)
const SHELL_URLS = new Set(APP_SHELL.map((p) => new URL(p, self.location.href).href));
const isShellUrl = (u) => SHELL_URLS.has(u.origin + u.pathname);

// 정책상 캐시 금지 호스트 (교차 출처라서 이미 건너뛰지만 명시적으로도 차단)
const NO_CACHE_HOSTS = [
  'router.project-osrm.org',
  'maps.googleapis.com',
  'places.googleapis.com',
  'maps.gstatic.com',
  'api.open-meteo.com',
  'api.frankfurter.dev',
  'open.er-api.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  // 1) 교차 출처(Google Maps·Places·OSRM)와 정책상 금지 호스트는 서비스 워커가 관여하지 않는다
  if (url.origin !== self.location.origin) return;
  if (NO_CACHE_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) return;

  // 2) 페이지 이동(navigation): 네트워크 우선, 오프라인이면 캐시된 index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./'))),
    );
    return;
  }

  // 3) 앱 셸 정적 파일: 캐시 우선 + 백그라운드 갱신(stale-while-revalidate)
  //    네트워크 응답을 캐시에 쓰는 것은 APP_SHELL 목록의 URL 일 때만
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic' && isShellUrl(url)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
