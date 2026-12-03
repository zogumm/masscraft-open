// 로그인 비밀번호(점검 24번, 2026-11-26 그멩님 승인). 원문은 저장하지 않고 scrypt로 바꾼 값만 둔다.
// Node 기본 crypto만 쓴다 — 새 패키지 없음. 저장 형식: "scrypt$<salt hex>$<hash hex>".
const crypto = require('crypto');

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(plain), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(plain, stored) {
  const [kind, saltHex, hashHex] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(plain), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword };

if (require.main === module) {
  const assert = require('assert');
  const h = hashPassword('맞는비번1');
  assert.ok(verifyPassword('맞는비번1', h), '맞는 비밀번호가 통과해야 한다');
  assert.ok(!verifyPassword('틀린비번', h), '틀린 비밀번호는 막혀야 한다');
  assert.ok(!verifyPassword('맞는비번1', null), '저장값이 없으면 막혀야 한다');
  assert.notStrictEqual(hashPassword('같은값'), hashPassword('같은값'), '같은 비밀번호도 매번 다른 값으로 저장돼야 한다');
  console.log('OK: 비밀번호 검사 4개 통과');
}
