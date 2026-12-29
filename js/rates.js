// js/rates.js — 무료 환율 자동 조회 (키 없음 · 가입 없음)
//
// v1.6.0
//  · 1순위 Frankfurter(ECB 기준환율) https://api.frankfurter.dev/v1/latest?base=KRW
//      → 1 KRW = ? 통화 배열을 돌려주므로, 앱의 "1 통화 = ? KRW" 로는 1 / rate 로 뒤집어 쓴다.
//      → ECB 통화만 있어 VND·TWD 는 없다(2026-12-28 실응답 확인).
//  · Frankfurter 에 없는 통화는 ExchangeRate-API Open Access(https://open.er-api.com/v6/latest/KRW)로 보충.
//      → 역시 1 KRW = ? 통화 배열, USD·VND·TWD 등 160여 통화 지원. 실패하면 "자동 조회 미지원 — 수동 입력"으로 남긴다.
//  · 이 모듈은 환율표(trip.currencyRates)만 갱신한다. 이미 저장된 지출의 rateToKRW·rateAsOf 스냅샷은 건드리지 않는다.
//  · 서비스 워커는 두 호스트를 모두 캐시하지 않는다(NO_CACHE_HOSTS).

import { CURRENCIES } from './schema.js';

export const FRANKFURTER_URL = 'https://api.frankfurter.dev/v1/latest';
export const ER_API_URL = 'https://open.er-api.com/v6/latest/KRW';
export const RATES_NO_CACHE_HOSTS = Object.freeze(['api.frankfurter.dev', 'open.er-api.com']);

export const RATE_SOURCE_BASE = '기준';
export const RATE_SOURCE_SAMPLE = '예시값 — 사용 전 수정';
export const RATE_SOURCE_MANUAL = '수동 입력';
export const RATE_SOURCE_FRANKFURTER = 'Frankfurter(ECB) 자동';
export const RATE_SOURCE_ER_API = 'ExchangeRate-API 자동';

export function isAutoRateSource(source) {
  const s = String(source || '');
  return s.includes('자동') && !s.includes('미지원');
}

export function isSampleRateSource(source) {
  return String(source || '').includes('예시값');
}

/** 1 통화 = ? KRW 반올림 (큰 값은 소수 2자리, 1 이상은 4자리, 그 미만은 6자리) */
export function roundRate(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 100) return Math.round(n * 100) / 100;
  if (n >= 1) return Math.round(n * 10000) / 10000;
  return Math.round(n * 1e6) / 1e6;
}

/** 1 base = rate[통화] (예: 1 KRW = 13.8072 IDR) → 1 통화 = ? KRW */
export function invertPerBase(perBase) {
  const n = Number(perBase);
  if (!Number.isFinite(n) || n <= 0) return null;
  return roundRate(1 / n);
}

/**
 * v1.9.1: 환율 보기 통화 선택 → 간편 환산 (1 통화 = ? KRW).
 * 금액·환율이 0 이하이거나 숫자가 아니면 null. 원 단위 반올림.
 */
export function convertToKRW(amount, toKRW) {
  const a = Number(amount);
  const r = Number(toKRW);
  if (!Number.isFinite(a) || !Number.isFinite(r) || a <= 0 || r <= 0) return null;
  return Math.round(a * r);
}

const isoDate = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '');

/** Frankfurter latest 응답(기준 KRW) 파싱 */
export function parseFrankfurterLatest(json, currencies = CURRENCIES) {
  const targets = (currencies || []).filter((c) => c !== 'KRW');
  const out = { asOf: isoDate(json && json.date), rates: {}, supported: [], unsupported: [...targets] };
  if (!json || !json.rates || typeof json.rates !== 'object') return out;
  if (String(json.base || '').toUpperCase() !== 'KRW') return out;
  for (const cur of targets) {
    const perBase = json.rates[cur];
    if (perBase == null) continue;
    const toKRW = invertPerBase(perBase);
    if (toKRW == null) continue;
    out.rates[cur] = { toKRW, asOf: out.asOf, source: RATE_SOURCE_FRANKFURTER };
    out.supported.push(cur);
  }
  out.unsupported = targets.filter((c) => !out.supported.includes(c));
  return out;
}

/** ExchangeRate-API Open Access latest/KRW 응답 파싱 */
export function parseErApiLatest(json, currencies = CURRENCIES) {
  const targets = (currencies || []).filter((c) => c !== 'KRW');
  const out = { asOf: '', rates: {}, supported: [], unsupported: [...targets] };
  if (!json || json.result !== 'success' || !json.rates || typeof json.rates !== 'object') return out;
  if (String(json.base_code || '').toUpperCase() !== 'KRW') return out;
  const d = json.time_last_update_utc ? new Date(json.time_last_update_utc) : null;
  out.asOf = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
  for (const cur of targets) {
    const perBase = json.rates[cur];
    if (perBase == null) continue;
    const toKRW = invertPerBase(perBase);
    if (toKRW == null) continue;
    out.rates[cur] = { toKRW, asOf: out.asOf, source: RATE_SOURCE_ER_API };
    out.supported.push(cur);
  }
  out.unsupported = targets.filter((c) => !out.supported.includes(c));
  return out;
}

/**
 * 최신 환율 조회 — Frankfurter 우선, 빠진 통화(VND·TWD 등)는 open.er-api.com 으로 보충.
 * @returns {Promise<{ok:boolean, asOf:string, source:string, rates:Object<string,{toKRW:number,asOf:string,source:string}>, unsupported:string[], errors:string[]}>}
 */
export async function fetchLatestRates({ currencies = CURRENCIES, fetchImpl } = {}) {
  const targets = (currencies || []).filter((c) => c !== 'KRW');
  const fetchFn = fetchImpl !== undefined ? fetchImpl : (typeof fetch === 'function' ? fetch : null);
  const result = { ok: false, asOf: '', source: '', rates: {}, unsupported: [...targets], errors: [] };
  if (typeof fetchFn !== 'function') {
    result.errors.push('이 환경에서는 네트워크를 사용할 수 없어요.');
    return result;
  }

  // 1) Frankfurter (ECB)
  try {
    const res = await fetchFn(`${FRANKFURTER_URL}?base=KRW`, { headers: { Accept: 'application/json' } });
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`);
    const parsed = parseFrankfurterLatest(await res.json(), targets);
    for (const cur of parsed.supported) result.rates[cur] = parsed.rates[cur];
    if (parsed.asOf) { result.asOf = parsed.asOf; result.source = RATE_SOURCE_FRANKFURTER; }
  } catch (e) {
    result.errors.push(`Frankfurter: ${e && e.message ? e.message : e}`);
  }

  // 2) 빠진 통화 보충 — ExchangeRate-API Open Access
  const missing = targets.filter((c) => !result.rates[c]);
  if (missing.length) {
    try {
      const res = await fetchFn(ER_API_URL, { headers: { Accept: 'application/json' } });
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`);
      const parsed = parseErApiLatest(await res.json(), missing);
      for (const cur of parsed.supported) result.rates[cur] = parsed.rates[cur];
      if (!result.asOf && parsed.asOf) { result.asOf = parsed.asOf; result.source = RATE_SOURCE_ER_API; }
    } catch (e) {
      result.errors.push(`ExchangeRate-API: ${e && e.message ? e.message : e}`);
    }
  }

  result.unsupported = targets.filter((c) => !result.rates[c]);
  result.ok = Object.keys(result.rates).length > 0;
  return result;
}

/** 환율표를 UI 배지 문구로 요약 */
export function summarizeRateStatus(rates = [], currencies = CURRENCIES) {
  const targets = (currencies || []).filter((c) => c !== 'KRW');
  const find = (cur) => (rates || []).find((r) => r && r.cur === cur) || null;
  let sampleCount = 0;
  let autoCount = 0;
  let manualCount = 0;
  let missingCount = 0;
  const autoDates = [];
  for (const cur of targets) {
    const r = find(cur);
    const val = r ? Number(r.toKRW) : NaN;
    if (!r || !Number.isFinite(val) || val <= 0) { missingCount += 1; continue; }
    if (isSampleRateSource(r.source)) sampleCount += 1;
    else if (isAutoRateSource(r.source)) {
      autoCount += 1;
      if (isoDate(r.asOf)) autoDates.push(r.asOf);
    } else manualCount += 1;
  }
  autoDates.sort();
  const latestAutoAsOf = autoDates.length ? autoDates[autoDates.length - 1] : '';
  let kind = 'empty';
  let label = '환율 미입력 — 불러오기 또는 수동 입력';
  if (sampleCount > 0) {
    kind = 'sample';
    label = `예시값 ${sampleCount}개 — 사용 전 수정`;
  } else if (autoCount > 0) {
    kind = 'auto';
    label = `자동 조회됨${latestAutoAsOf ? ` (${latestAutoAsOf})` : ''}`;
  } else if (manualCount > 0) {
    kind = 'manual';
    label = '수동 입력';
  }
  return { kind, label, sampleCount, autoCount, manualCount, missingCount, latestAutoAsOf };
}

/** 환율표 갱신용: 기존 항목을 보존하며 조회 결과를 덮어쓴다 */
export function mergeFetchedRates(prevRates = [], fetched = null, { currencies = CURRENCIES } = {}) {
  const next = [];
  const prevFind = (cur) => (prevRates || []).find((r) => r && r.cur === cur) || null;
  const baseAsOf = fetched && fetched.asOf ? fetched.asOf : '';
  for (const cur of currencies) {
    const prev = prevFind(cur);
    if (cur === 'KRW') {
      next.push({ cur: 'KRW', toKRW: 1, asOf: baseAsOf || (prev && prev.asOf) || '', source: RATE_SOURCE_BASE });
      continue;
    }
    if (fetched && fetched.rates && fetched.rates[cur]) {
      const f = fetched.rates[cur];
      next.push({ cur, toKRW: f.toKRW, asOf: f.asOf || baseAsOf || '', source: f.source });
      continue;
    }
    if (prev && Number(prev.toKRW) > 0) next.push({ ...prev, cur });
  }
  return next;
}
