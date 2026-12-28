// js/theme.js — v1.9.0 듀얼 테마 도우미 (다크 글래스 ↔ 클래식 라이트)
//
// · 저장 키: localStorage['trip_planner_theme_v1'] = 'glass' | 'classic'
//   - 값이 없거나 알 수 없는 값이면 기본값은 'glass'(다크 글래스).
//   - 'classic'은 v1.8.1의 밝은 톤(클래식 라이트)을 그대로 쓴다.
// · 이 모듈은 순수 함수만 둔다(DOM 조작은 app.js의 applyTheme 담당 · 노드 테스트 가능).
// · 기존 ui.theme(auto/light/dark) 순환은 호환용으로 남아 있고,
//   다크 글래스가 켜져 있으면 data-skin="glass" 변수가 항상 우선한다.

export const THEME_KEY = 'trip_planner_theme_v1';
export const SKIN_GLASS = 'glass';
export const SKIN_CLASSIC = 'classic';
export const SKIN_DEFAULT = SKIN_GLASS;

/** 알 수 없는 값은 모두 기본값(다크 글래스)으로 정규화 */
export function normalizeSkin(value) {
  return value === SKIN_CLASSIC ? SKIN_CLASSIC : SKIN_GLASS;
}

/** 저장된 테마 읽기 (기본: 다크 글래스) */
export function loadSkin(storage) {
  try {
    const st = storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!st || typeof st.getItem !== 'function') return SKIN_DEFAULT;
    return normalizeSkin(st.getItem(THEME_KEY));
  } catch (e) {
    return SKIN_DEFAULT;
  }
}

/** 테마 저장 — 정규화된 값을 돌려준다 */
export function saveSkin(value, storage) {
  const skin = normalizeSkin(value);
  try {
    const st = storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (st && typeof st.setItem === 'function') st.setItem(THEME_KEY, skin);
  } catch (e) { /* 저장 공간 부족·프라이빗 모드 무시 */ }
  return skin;
}

/** 즉시 전환: 다크 글래스 ↔ 클래식 라이트 */
export function toggleSkin(skin) {
  return normalizeSkin(skin) === SKIN_GLASS ? SKIN_CLASSIC : SKIN_GLASS;
}

export function skinLabel(skin) {
  return normalizeSkin(skin) === SKIN_GLASS ? '다크 글래스' : '클래식 라이트';
}

export function skinIcon(skin) {
  return normalizeSkin(skin) === SKIN_GLASS ? '🌙' : '☀️';
}

/** PWA 브라우저 UI 색 (theme-color 메타) */
export function skinThemeColor(skin) {
  return normalizeSkin(skin) === SKIN_GLASS ? '#070b17' : '#0f766e';
}

/**
 * html 요소에 적용할 dataset 값.
 * · 다크 글래스: data-skin="glass", data-theme는 기존 자동/라이트/다크 값을 그대로(자동이면 없음)
 *   → CSS에서 :root[data-skin="glass"] 변수가 항상 우선한다.
 * · 클래식 라이트: data-skin="classic", data-theme="light" 강제.
 */
export function resolveRootTheme(skin, legacyTheme = 'auto') {
  const s = normalizeSkin(skin);
  if (s === SKIN_GLASS) {
    const theme = legacyTheme && legacyTheme !== 'auto' ? legacyTheme : undefined;
    return { skin: s, theme };
  }
  return { skin: s, theme: 'light' };
}
