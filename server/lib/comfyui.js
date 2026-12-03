const fs = require('fs');
const path = require('path');
const { COMFYUI_URL, COMFYUI_INPUT_DIR } = require('../config');
const { newId } = require('./ids');
const { decodeDataUrl } = require('./files');
const template = require('../data/comfyui-workflow-template.json');

const REF_BASE_ID = 100;
// 인페인팅(영역만 다시 그리기) 노드 id — 참조 체인(100번대)과 안 겹치게 200번대를 쓴다.
const MASK_LOAD_ID = '200';
const MASK_GROW_ID = '201';
const MASK_FEATHER_ID = '202';
const MASK_REPEAT_ID = '203';
const MASK_SET_ID = '204';

// template 위에 referenceFilenames 개수만큼 LoadImage→VAEEncode→ReferenceLatent를 체인으로 붙이고
// prompt/seed/batch_size를 채운 새 워크플로우 객체를 반환한다. template 원본은 건드리지 않는다.
// (참조별 영역 조건을 ConditioningSetMask로 거는 방식은 실측 결과 FLUX.2가 무시해서 폐기 —
//  seed 고정 후 strength 1↔3을 바꿔도 결과가 픽셀 단위로 동일했다. 참조별 영역은 워크플로우가
//  아니라 generateRender의 순차 인페인팅 패스로 처리한다.)
const SIGMA_SPLIT_ID = '205';
// FluxGuidance — ⚠ 이 모델(flux-2-klein-4b)에서는 이 값이 아무 효과가 없다. 1로 내리든 5로
// 올리든 결과가 픽셀 단위로 같다. 모델 가중치에 guidance 입력 자체가 없어서 ComfyUI가 이 값을
// 읽지 않기 때문이다(2026-08-28 진단보고서 4절 — GGUF 전체 스캔에서 'guidance' 문자열 0회).
// 〔정정 2026-09-01: 옛 주석은 "태우지 않고 프롬프트 반영을 끌어올리는 쪽"이라고 적혀 있었으나
//  거짓이었다. 보고서가 이미 거짓으로 판정했는데도 주석이 3일간 그대로 남아 있었다.〕
// 노드를 지우지 않고 남겨둔 이유: "지워도 결과가 안 바뀐다"가 위 진단의 전제인데 그 전제를
// 이 세션에서 재확인하지 못했다. 확인 없이 지우면 같은 종류의 실수를 반대 방향으로 반복한다.
const FLUX_GUIDANCE_ID = '206';
const FLUX_GUIDANCE_DEFAULT = 3.5;
// CFG는 Klein 4B 공식 권장 범위(1.0~1.5) 안에서만 올린다 — 그 밖은 증류 모델이라 바로 탄다.
const CFG_DEFAULT = 1.3;

function buildWorkflow({ template, promptText, referenceFilenames, seed, batchSize, width, height, maskFilename, partialDenoiseStep }) {
  const workflow = JSON.parse(JSON.stringify(template));

  workflow['4'].inputs.text = promptText;
  workflow['63'].inputs.noise_seed = seed;
  workflow['64'].inputs.batch_size = batchSize;
  // 화면비/해상도 컨트롤에서 넘어온다 — 안 넘어오면(구 호출부, 테스트) 템플릿 기본 1024x1024 그대로 둔다.
  if (width && height) {
    workflow['61'].inputs.width = width;
    workflow['61'].inputs.height = height;
    workflow['64'].inputs.width = width;
    workflow['64'].inputs.height = height;
  }

  let previousRefLatentNode = null;

  referenceFilenames.forEach((filename, i) => {
    const loadId = String(REF_BASE_ID + 3 * i);
    const encodeId = String(REF_BASE_ID + 3 * i + 1);
    const refLatentId = String(REF_BASE_ID + 3 * i + 2);

    workflow[loadId] = { class_type: 'LoadImage', inputs: { image: filename } };
    workflow[encodeId] = { class_type: 'VAEEncode', inputs: { pixels: [loadId, 0], vae: ['3', 0] } };
    workflow[refLatentId] = {
      class_type: 'ReferenceLatent',
      inputs: {
        conditioning: previousRefLatentNode ? [previousRefLatentNode, 0] : ['4', 0],
        latent: [encodeId, 0]
      }
    };
    previousRefLatentNode = refLatentId;
  });

  // FluxGuidance를 참조 체인 끝과 CFGGuider 사이에 끼운다. 이 모델에서는 무효 노드다(위 22행 참고) —
  // 프롬프트가 더 세게 반영되지 않는다. 〔정정 2026-09-01: 옛 주석이 그렇게 적고 있었으나 거짓〕
  workflow[FLUX_GUIDANCE_ID] = { class_type: 'FluxGuidance', inputs: { conditioning: [previousRefLatentNode, 0], guidance: FLUX_GUIDANCE_DEFAULT } };
  workflow['62'].inputs.positive = [FLUX_GUIDANCE_ID, 0];
  workflow['62'].inputs.cfg = CFG_DEFAULT;

  // 마스크가 있으면 "빈 화면에서 새로 그리기"가 아니라 "원본 위에서 흰 영역만 다시 그리기"로
  // 바꾼다. 원본 이미지는 이미 referenceFilenames[0]으로 들어와 VAEEncode까지 돼 있으므로
  // (노드 101) 그 latent를 그대로 재사용한다.
  if (maskFilename) {
    const baseLatentId = String(REF_BASE_ID + 1); // referenceFilenames[0](원본)의 VAEEncode
    workflow[MASK_LOAD_ID] = { class_type: 'LoadImageMask', inputs: { image: maskFilename, channel: 'red' } };
    // 마스크를 조금 넓히고(GrowMask) 가장자리를 흐리게(FeatherMask) 해야 잘라 붙인 자국이
    // 안 생긴다. 딱 맞게 자르면 경계선이 그대로 보인다.
    workflow[MASK_GROW_ID] = { class_type: 'GrowMask', inputs: { mask: [MASK_LOAD_ID, 0], expand: 20, tapered_corners: true } };
    workflow[MASK_FEATHER_ID] = {
      class_type: 'FeatherMask',
      inputs: { mask: [MASK_GROW_ID, 0], left: 12, top: 12, right: 12, bottom: 12 }
    };
    // 원본 latent 1장을 생성 장수만큼 복제해야 여러 장을 한 번에 뽑을 수 있다.
    workflow[MASK_REPEAT_ID] = { class_type: 'RepeatLatentBatch', inputs: { samples: [baseLatentId, 0], amount: batchSize } };
    workflow[MASK_SET_ID] = {
      class_type: 'SetLatentNoiseMask',
      inputs: { samples: [MASK_REPEAT_ID, 0], mask: [MASK_FEATHER_ID, 0] }
    };
    workflow['65'].inputs.latent_image = [MASK_SET_ID, 0];
    delete workflow['64']; // 빈 latent는 더 이상 안 쓴다 — 남겨두면 ComfyUI가 헛돈다
    // 영역만 다시 그릴 땐 원본(초록 매스) latent에서 출발하므로 4단계로는 원본 색을 못 벗어나는
    // 경우가 잦다(초록 껍데기가 남는 실측 사례). 8·14·20·26단계로 실측 비교한 결과 20이
    // 적정선이었다 — 26에서는 원본 매스 박스 윤곽을 무시하고 아예 다른 건물 두 채로
    // 새로 그려버렸다(형태 유지 지시를 넘어서는 과도한 변화). 20에서는 요철·재질이
    // 뚜렷하면서도 박스 윤곽은 유지됐다.
    workflow['61'].inputs.steps = 20;
    // 밑그림에 재질을 미리 발라 보낸 패스는 노이즈를 끝까지 넣지 않고 중간부터 시작한다
    // (SplitSigmas의 뒷부분만 사용 = 20단계 중 앞 몇 단계를 건너뜀). 끝까지 넣으면 미리 바른
    // 색·무늬가 다 날아가서 참조와 다른 벽돌이 나오는 실측 문제로 돌아간다.
    // 실측(2026-08-26): 재질(타일 무늬)은 7·4 건너뜀 → 벽돌 벽지가 날것 그대로 남고 창문·입체감이
    // 안 생김. 2로 낮춤(거의 새로 그리되 색·무늬의 씨앗만 남긴다).
    // 새 건물 통째로 넣기(fit)는 반대다 — 이미 완성된 사진이라 많이 되돌리면(=적게 건너뛰면)
    // 사진 자체가 다른 건물로 재해석돼 버린다. 6을 써서 원본 사진 구도를 더 많이 지키고
    // 빛·그림자만 다듬게 한다.
    // ponytail: 2(재질)/6(새 건물) 고정 — 결과가 날것이면 숫자를 낮추고, 참조에서 멀어지면 높인다.
    if (typeof partialDenoiseStep === 'number') {
      workflow[SIGMA_SPLIT_ID] = { class_type: 'SplitSigmas', inputs: { sigmas: ['61', 0], step: partialDenoiseStep } };
      workflow['65'].inputs.sigmas = [SIGMA_SPLIT_ID, 1];
    }
  }

  return workflow;
}

// data URL을 ComfyUI의 input 폴더에 파일로 써서 LoadImage가 읽을 수 있게 한다.
// (ComfyUI의 LoadImage는 파일 전체경로나 URL을 못 받고, input/ 안의 파일명만 받는다 — readme 확인됨)
async function writeReferenceImage(dataUrl) {
  // UPLOAD_DIR과 달리 여기서 mkdirSync는 하지 않는다 — 없다는 건 ComfyUI 자체가 이 경로에 설치되어 있지
  // 않다는 뜻이라, 빈 폴더를 대신 만들어봤자 나중에 더 헷갈리는 실패로 이어질 뿐이다.
  if (!fs.existsSync(COMFYUI_INPUT_DIR)) {
    throw new Error(`ComfyUI input 폴더를 찾을 수 없습니다: ${COMFYUI_INPUT_DIR}`);
  }
  const { ext, buffer } = decodeDataUrl(dataUrl);
  const filename = `${newId()}.${ext}`;
  fs.writeFileSync(path.join(COMFYUI_INPUT_DIR, filename), buffer);
  return filename;
}

// PNG 헤더(IHDR)에서 가로·세로를 읽는다. 마스크는 항상 우리가 만든 PNG라 이걸로 충분하고,
// 이미지 라이브러리를 하나 더 들이지 않으려고 직접 읽는다. PNG가 아니면 null.
function readPngSize(buffer) {
  const PNG_SIGNATURE = '89504e470d0a1a0a';
  if (!buffer || buffer.length < 24) return null;
  if (buffer.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function submitPrompt(workflow) {
  const res = await fetch(`${COMFYUI_URL}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow })
  });
  if (!res.ok) throw new Error(`ComfyUI 제출 실패 (${res.status})`);
  const data = await res.json();
  return data.prompt_id;
}

async function waitForResult(promptId, { timeoutMs = 600000, pollIntervalMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${COMFYUI_URL}/history/${promptId}`);
    const data = await res.json();
    const entry = data[promptId];
    if (entry && entry.status) {
      if (entry.status.completed) {
        return entry.outputs['67'].images;
      }
      if (entry.status.status_str === 'error') {
        const errorMsg = (entry.status.messages || []).find(([type]) => type === 'execution_error');
        const detail = errorMsg ? errorMsg[1].exception_message : '알 수 없는 오류';
        throw new Error(`ComfyUI 실행 오류: ${detail}`);
      }
    }
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }
  await cancelPrompt(promptId);
  throw new Error('ComfyUI 생성 시간 초과 — 남은 작업은 취소했습니다');
}

// 점검 16번(11-13): 시간 초과로 우리가 포기해도 ComfyUI는 그 작업을 계속 돌려 그래픽카드를 붙잡고,
// 다음 사람 작업이 그 뒤에 줄 섰다. 대기 중이면 대기열에서 빼고, 지금 도는 게 바로 이 작업일 때만 멈춘다
// (다른 사람 작업을 멈추지 않게 /queue로 먼저 확인).
async function cancelPrompt(promptId) {
  try {
    const q = await (await fetch(`${COMFYUI_URL}/queue`)).json();
    const has = list => (list || []).some(item => item[1] === promptId);
    if (has(q.queue_pending)) {
      await fetch(`${COMFYUI_URL}/queue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delete: [promptId] }) });
    } else if (has(q.queue_running)) {
      await fetch(`${COMFYUI_URL}/interrupt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt_id: promptId }) });
    }
  } catch { /* ComfyUI가 이미 꺼졌으면 취소할 것도 없다 */ }
}

// pyav 라이브러리의 일시적 디코드 오류(avcodec_send_packet 등)를 한 번 재시도한다.
// 재시도는 1회만 수행하고, 다른 종류의 오류나 재시도 후 실패는 그대로 전파한다.
async function submitAndWait(workflow, { timeoutMs = 600000, pollIntervalMs = 2000 } = {}) {
  try {
    const promptId = await submitPrompt(workflow);
    return await waitForResult(promptId, { timeoutMs, pollIntervalMs });
  } catch (err) {
    if (/avcodec_send_packet|Generic error in an external library/.test(err.message)) {
      const promptId = await submitPrompt(workflow);
      return await waitForResult(promptId, { timeoutMs, pollIntervalMs });
    }
    throw err;
  }
}

async function fetchResultImage({ filename, subfolder, type }) {
  const params = new URLSearchParams({ filename, subfolder: subfolder || '', type: type || 'output' });
  const res = await fetch(`${COMFYUI_URL}/view?${params}`);
  if (!res.ok) throw new Error(`결과 이미지 조회 실패 (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

// 한 번의 ComfyUI 제출(패스). screenshotBase64(형태, 항상 1장) + references(업로드)를 받아
// 완료를 기다린 뒤 결과 이미지들을 data URL 배열로 반환한다.
async function generateOnce({ screenshotBase64, references, promptText, seed, batchSize, width, height, maskBase64, partialDenoiseStep }) {
  const referenceFilenames = [];
  // 마스크는 참조 체인에 들어가면 안 되지만(들어가면 흑백 그림이 참조 이미지로 잘못 쓰인다)
  // 끝나고 지우기는 해야 해서, 지울 파일 목록은 따로 관리한다. 쓰기가 중간에 실패해도
  // 그때까지 써진 건 지워지도록 파일을 쓰는 즉시 이 목록에 넣는다.
  const writtenFiles = [];
  const writeAndTrack = async dataUrl => {
    const filename = await writeReferenceImage(dataUrl);
    writtenFiles.push(filename);
    return filename;
  };
  try {
    referenceFilenames.push(await writeAndTrack(screenshotBase64));
    for (const ref of references) {
      referenceFilenames.push(await writeAndTrack(ref.base64));
    }

    let maskFilename = null;
    let outWidth = width, outHeight = height;
    if (maskBase64) {
      maskFilename = await writeAndTrack(maskBase64);
      // 영역만 다시 그릴 땐 결과 크기가 원본 크기로 고정된다(원본 latent를 그대로 쓰므로).
      // 사용자가 고른 해상도/화면비는 이때 의미가 없으므로 마스크 크기에 맞춘다.
      const dims = readPngSize(decodeDataUrl(maskBase64).buffer);
      if (dims) { outWidth = dims.width; outHeight = dims.height; }
    }

    const workflow = buildWorkflow({
      template,
      promptText,
      referenceFilenames,
      seed: seed ?? Math.floor(Math.random() * 1e9),
      batchSize: batchSize ?? 2,
      width: outWidth,
      height: outHeight,
      maskFilename,
      partialDenoiseStep
    });

    const images = await submitAndWait(workflow);
    const buffers = await Promise.all(images.map(fetchResultImage));
    return buffers.map(buf => `data:image/png;base64,${buf.toString('base64')}`);
  } finally {
    // ComfyUI의 LoadImage 드롭다운이 쌓인 참조 이미지로 못 쓰게 되지 않도록 성공/실패 상관없이 정리.
    // writtenFiles는 실패 시점까지 실제로 써진 파일만 담고 있으므로, 쓰기 단계 실패도 여기서 함께 정리된다.
    for (const filename of writtenFiles) {
      fs.unlink(path.join(COMFYUI_INPUT_DIR, filename), () => {});
    }
  }
}

// 영역을 그린 참조(maskBase64 있음)마다 인페인팅 패스를 하나씩 계획한다.
// - 영역 참조가 없으면: 기존 그대로 단일 패스(합본 마스크가 있으면 그걸로).
// - 있으면: 패스 i = (전체 적용 참조들 + 영역 참조 i)를 영역 i 마스크로 인페인팅.
//   앞 패스의 결과가 다음 패스의 원본이 되므로, 한 번의 요청으로 "A영역엔 A참조,
//   B영역엔 B참조"가 순서대로 쌓인다. 영역 밖 픽셀은 각 패스에서 원본이 유지된다.
// (한 워크플로우 안에서 참조별 영역 조건을 거는 ConditioningSetMask는 FLUX.2가 무시함 — 실측)
function planPasses(references, unionMaskBase64) {
  const globals = references.filter(r => !r.maskBase64).map(({ label, base64 }) => ({ label, base64 }));
  const regionals = references.filter(r => r.maskBase64);
  if (!regionals.length) return [{ references: globals, maskBase64: unionMaskBase64 || null }];
  return regionals.map(r => ({
    references: [...globals, { label: r.label, base64: r.base64 }],
    maskBase64: r.maskBase64,
    // 밑그림에 재질/사진이 미리 발라진 패스는 일부만 다시 그린다 — 키는 있을 때만 붙인다.
    ...(typeof r.seedStep === 'number' ? { partialDenoiseStep: r.seedStep } : {})
  }));
}

// 공개 진입점 — 영역 참조가 여럿이면 내부적으로 패스를 나눠 연속 실행한다(사용자는 한 번 누름).
// ponytail: promptText는 전 패스에 같은 문장을 그대로 쓴다("이미지 N번" 번호가 패스 구성과 어긋날
// 수 있음) — 패스별 문장 재조립이 필요해지면 그때 추가.
async function generateRender(opts) {
  const passes = planPasses(opts.references || [], opts.maskBase64);
  let base = opts.screenshotBase64;
  let images = null;
  for (let i = 0; i < passes.length; i++) {
    const last = i === passes.length - 1;
    images = await generateOnce({
      ...opts,
      screenshotBase64: base,
      references: passes[i].references,
      maskBase64: passes[i].maskBase64,
      partialDenoiseStep: passes[i].partialDenoiseStep,
      // 중간 패스는 다음 패스의 밑그림 1장만 있으면 된다 — 여러 장은 마지막에만 뽑는다.
      batchSize: last ? opts.batchSize : 1
    });
    if (!last) base = images[0];
  }
  return images;
}

module.exports = { buildWorkflow, writeReferenceImage, readPngSize, submitPrompt, waitForResult, submitAndWait, fetchResultImage, planPasses, generateRender };
