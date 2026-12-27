// js/auth.js — 첫 화면 비밀번호 게이트 코어 (해시 비교 · 잠금 해제 상태 저장)
//
// · 비밀번호 원문은 저장하지 않는다. js/auth-config.js 의 salt/hash 와 비교만 한다.
// · 비교식: hex(SHA-256(UTF-8(salt + ':' + password))) === hash (소문자 hex)
//   - HTTPS·localhost: Web Crypto `crypto.subtle.digest('SHA-256', …)` 사용
//   - 평문 HTTP(LAN IP 등 보안 컨텍스트가 아닌 곳)에서만 순수 JS SHA-256 폴백
// · 잠금 해제 상태는 localStorage 에만 저장한다(서비스 워커 캐시에는 넣지 않음).
//   저장값에는 비밀번호·해시 원문이 아니라 지문(cred)만 들어가며,
//   auth-config.js 의 version/salt/hash 가 바뀌면 지문이 달라져 자동으로 다시 잠긴다.

import { AUTH_CONFIG } from './auth-config.js';

export const UNLOCK_KEY = 'trip_planner_lock_state_v1';

// ---------- 순수 JS SHA-256 (보안 컨텍스트가 아닐 때의 폴백) ----------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

/** 순수 JS SHA-256 → 소문자 hex 64자 (UTF-8 입력) */
export function sha256HexPure(text) {
  const bytes = new TextEncoder().encode(String(text));
  const len = bytes.length;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLenHi = Math.floor((len * 8) / 0x100000000) >>> 0;
  const bitLenLo = (len * 8) >>> 0;
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) W[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0]; let b = H[1]; let c = H[2]; let d = H[3];
    let e = H[4]; let f = H[5]; let g = H[6]; let h = H[7];
    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 8; i += 1) out += H[i].toString(16).padStart(8, '0');
  return out;
}

// ---------- SHA-256 (Web Crypto 우선, 실패 시 순수 JS) ----------

export async function sha256Hex(text) {
  const subtle = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) || null;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const data = new TextEncoder().encode(String(text));
      const digest = await subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      // 보안 컨텍스트가 아니거나 subtle 이 막힌 경우 → 아래 폴백
    }
  }
  return sha256HexPure(text);
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 후보 비밀번호 검증. 설정의 salt/hash 와 비교한다. */
export async function verifyPassword(candidate, cfg = AUTH_CONFIG) {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 200) return false;
  if (!cfg || typeof cfg.salt !== 'string' || typeof cfg.hash !== 'string' || cfg.hash.length !== 64) return false;
  const actual = await sha256Hex(`${cfg.salt}:${candidate}`);
  return safeEqualHex(actual, cfg.hash.toLowerCase());
}

// ---------- 잠금 해제 상태 (localStorage 전용) ----------

/** 설정 지문 — version·salt·hash 중 하나라도 바뀌면 달라진다. */
export function credentialId(cfg = AUTH_CONFIG) {
  const hash = String(cfg.hash || '');
  return `${cfg.version || 'v0'}:${hash.slice(0, 16)}`;
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (e) {
    return null;
  }
}

/** 이 기기가 잠금 해제되어 있는지 (현재 설정 지문과 일치할 때만 true). */
export function isUnlocked(cfg = AUTH_CONFIG, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    const rec = JSON.parse(storage.getItem(UNLOCK_KEY) || 'null');
    return !!(rec && rec.v === 1 && rec.unlocked === true && rec.cred === credentialId(cfg));
  } catch (e) {
    return false;
  }
}

/** 잠금 해제 상태 저장 — 통과 직후에만 호출한다. */
export function markUnlocked(cfg = AUTH_CONFIG, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(UNLOCK_KEY, JSON.stringify({
      v: 1, unlocked: true, cred: credentialId(cfg), at: new Date().toISOString(),
    }));
    return true;
  } catch (e) {
    return false;
  }
}

/** 수동 재잠금 · 설정 변경 시 사용. */
export function clearUnlocked(storage = defaultStorage()) {
  if (!storage) return;
  try { storage.removeItem(UNLOCK_KEY); } catch (e) { /* ignore */ }
}
