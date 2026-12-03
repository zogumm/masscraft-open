const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR } = require('../config');
const { newId } = require('./ids');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/;

// data URL을 {ext, buffer}로 디코딩한다. 여러 곳(업로드 저장, ComfyUI 참조 이미지 저장)에서 공유.
function decodeDataUrl(dataUrl) {
  const match = DATA_URL_RE.exec(dataUrl || '');
  if (!match) throw new Error('유효하지 않은 이미지 데이터입니다.');
  const ext = match[1] === 'jpg' ? 'jpeg' : match[1];
  return { ext, buffer: Buffer.from(match[2], 'base64') };
}

// dataURL을 디코딩해 data/uploads에 파일로 저장하고 "/uploads/<file>" 상대 경로를 반환
function saveDataUrlAsFile(dataUrl) {
  const { ext, buffer } = decodeDataUrl(dataUrl);
  const filename = `${newId()}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

module.exports = { saveDataUrlAsFile, decodeDataUrl };
