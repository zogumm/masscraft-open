// 공개판: 참조 이미지 역할을 설명하는 실제 프롬프트 문장은 빼 두었다. 직접 채워 쓸 것.
const ROLE_LABELS = { material: '', light: '', environment: '', furniture: '', shape: '' };

// basePromptText 뒤에 "몇 번째 이미지는 무슨 역할"인지 알려 주는 문장을 붙이는 자리.
// 공개판은 문장을 붙이지 않고 basePromptText만 돌려준다. 알 수 없는 역할 검사는 그대로 둔다.
function buildRolePrompt({ basePromptText, roles }) {
  roles.forEach(role => {
    if (/^extra\d*$/.test(role)) return;
    if (!(role in ROLE_LABELS) && !(role.replace(/\d+$/, '') in ROLE_LABELS)) {
      throw new Error(`알 수 없는 참조 역할입니다: ${role}`);
    }
  });
  return basePromptText;
}

module.exports = { buildRolePrompt, ROLE_LABELS };
