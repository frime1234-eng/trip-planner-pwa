// js/gate.js — 첫 화면 비밀번호 게이트 UI (index.html #gate-root)
// 잠금 해제 전에는 앱 셸(#app)을 보여주지 않는다(app.js 가 hidden 유지).
// 검증은 auth.js(해시 비교)에만 맡기고, 성공 시에만 잠금 해제 상태를 저장한다.

import { verifyPassword, markUnlocked } from './auth.js';

const MAX_LEN = 200;
const WRONG_MSG = '비밀번호가 맞지 않아요. 다시 입력해 주세요.';
const EMPTY_MSG = '비밀번호를 입력해 주세요.';

export function createGate({ onUnlock } = {}) {
  const root = document.getElementById('gate-root');
  const form = document.getElementById('gate-form');
  const input = document.getElementById('gate-password');
  const errEl = document.getElementById('gate-error');
  const submitBtn = document.getElementById('gate-submit');
  let busy = false;

  function setError(msg) {
    if (!errEl) return;
    errEl.textContent = msg || '';
    if (msg) errEl.classList.add('is-visible');
    else errEl.classList.remove('is-visible');
  }

  function setIdle() {
    busy = false;
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '열기'; }
  }

  function reset() {
    setError('');
    setIdle();
    if (input) input.value = '';
  }

  function hide() {
    if (root) root.hidden = true;
  }

  function show() {
    reset();
    if (root) root.hidden = false;
    setTimeout(() => { try { if (input) input.focus(); } catch (e) { /* ignore */ } }, 30);
  }

  async function handleSubmit(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (busy) return;
    const pw = input ? String(input.value || '') : '';
    if (!pw) {
      setError(EMPTY_MSG);
      if (input) { try { input.focus(); } catch (err) { /* ignore */ } }
      return;
    }
    if (pw.length > MAX_LEN) {
      setError(WRONG_MSG);
      if (input) input.value = '';
      return;
    }
    busy = true;
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = '확인 중…'; }
    let ok = false;
    try {
      ok = await verifyPassword(pw);
    } catch (err) {
      ok = false;
    }
    if (ok) {
      markUnlocked();
      reset();
      hide();
      if (onUnlock) await onUnlock();
      return;
    }
    setIdle();
    if (input) {
      input.value = '';
      try { input.focus(); } catch (err) { /* ignore */ }
    }
    setError(WRONG_MSG);
  }

  if (form) form.addEventListener('submit', handleSubmit);

  return { show, hide, reset, handleSubmit };
}
