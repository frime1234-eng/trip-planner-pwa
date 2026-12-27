// js/auth-config.js — 첫 화면 비밀번호 게이트 설정 (교체 지점은 이 파일 하나뿐)
//
// ┌─ 비밀번호를 바꾸는 방법 ──────────────────────────────────────────────────────────┐
// │ 1. 새 salt: 16바이트 랜덤을 소문자 hex 32자로.  예) openssl rand -hex 16          │
// │ 2. 새 hash: SHA-256( UTF-8( salt + ":" + 새 비밀번호 ) ) 를 소문자 hex 64자로.     │
// │    node -e "const c=require('crypto');const [s,p]=process.argv.slice(1);           │
// │      console.log(c.createHash('sha256').update(s+':'+p,'utf8').digest('hex'))" \   │
// │      <salt> <새 비밀번호>                                                           │
// │    (비밀번호가 셸 기록·프로세스 목록에 남지 않는 환경에서 실행하세요.)               │
// │ 3. 아래 salt · hash 두 값을 교체하고 version 을 한 단계 올립니다 (예: 'v1' → 'v2'). │
// │ 4. 저장 후 새로고침. version 이 바뀌면 기존 잠금 해제 상태가 자동 무효화되어         │
// │    이미 통과했던 기기에서도 새 비밀번호를 다시 묻습니다.                             │
// └──────────────────────────────────────────────────────────────────────────────────┘
//
// ※ 비밀번호 원문은 소스·시드·데모·README 어디에도 남기지 않습니다. salt 와 hash 만 둡니다.
// ※ 비교식: hex(SHA-256(UTF-8(salt + ':' + password))) === hash  (js/auth.js)
// ※ 이 게이트는 화면 가리기 수준의 가벼운 잠금입니다. 한계는 README 「비밀번호 게이트」 절 참고.

export const AUTH_CONFIG = {
  salt: '9413571343a1c30f',
  hash: '28a22373695c9f1a9d78819d7ff4b839af98a38c86a8c9d53bc9f19bb64e039d',
  version: 'v1',
};
