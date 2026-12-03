const express = require('express');
const db = require('../db');
const { newId } = require('../lib/ids');
const { saveDataUrlAsFile } = require('../lib/files');
const requireAuth = require('../middleware/requireAuth');
const requireApproved = require('../middleware/requireApproved');

const router = express.Router();
router.use(requireAuth, requireApproved);

const insertCapture = db.prepare(`
  INSERT INTO captures (
    id, user_id, title, address, zone_name, parcel_area, bcr, far, floors, height, gfa,
    camera_preset, style, time_of_day, season, prompt_text, screenshot_path, render_image_path
  ) VALUES (
    @id, @user_id, @title, @address, @zone_name, @parcel_area, @bcr, @far, @floors, @height, @gfa,
    @camera_preset, @style, @time_of_day, @season, @prompt_text, @screenshot_path, @render_image_path
  )
`);
const getCapture = db.prepare('SELECT * FROM captures WHERE id = ?');
const listMine = db.prepare('SELECT * FROM captures WHERE user_id = ? AND is_deleted = 0 ORDER BY created_at DESC');

router.post('/', (req, res) => {
  const b = req.body || {};
  if (!b.prompt_text || !b.screenshot_base64) {
    return res.status(400).json({ error: 'prompt_text와 screenshot_base64는 필수입니다.' });
  }

  const screenshot_path = saveDataUrlAsFile(b.screenshot_base64);
  const render_image_path = b.render_image_base64 ? saveDataUrlAsFile(b.render_image_base64) : null;

  const id = newId();
  insertCapture.run({
    id,
    user_id: req.user.id,
    title: b.title || null,
    address: b.address || null,
    zone_name: b.zone_name || null,
    parcel_area: b.parcel_area ?? null,
    bcr: b.bcr ?? null,
    far: b.far ?? null,
    floors: b.floors ?? null,
    height: b.height ?? null,
    gfa: b.gfa ?? null,
    camera_preset: b.camera_preset || null,
    style: b.style || null,
    time_of_day: b.time_of_day || null,
    season: b.season || null,
    prompt_text: b.prompt_text,
    screenshot_path,
    render_image_path
  });

  res.status(201).json({ capture: getCapture.get(id) });
});

router.get('/mine', (req, res) => {
  res.json({ captures: listMine.all(req.user.id) });
});

router.get('/:id', (req, res) => {
  const capture = getCapture.get(req.params.id);
  if (!capture || capture.user_id !== req.user.id) {
    return res.status(404).json({ error: '캡처를 찾을 수 없습니다.' });
  }
  res.json({ capture });
});

router.post('/:id/fork', (req, res) => {
  const source = getCapture.get(req.params.id);
  if (!source || source.user_id !== req.user.id) {
    return res.status(404).json({ error: '캡처를 찾을 수 없습니다.' });
  }

  const b = req.body || {};
  if (!b.prompt_text || !b.render_image_base64) {
    return res.status(400).json({ error: 'prompt_text와 render_image_base64는 필수입니다.' });
  }

  const render_image_path = saveDataUrlAsFile(b.render_image_base64);
  const id = newId();
  insertCapture.run({
    id,
    user_id: req.user.id,
    title: source.title,
    address: source.address,
    zone_name: source.zone_name,
    parcel_area: source.parcel_area,
    bcr: source.bcr,
    far: source.far,
    floors: source.floors,
    height: source.height,
    gfa: source.gfa,
    camera_preset: source.camera_preset,
    style: source.style,
    time_of_day: source.time_of_day,
    season: source.season,
    prompt_text: b.prompt_text,
    screenshot_path: source.screenshot_path,
    render_image_path
  });

  res.status(201).json({ capture: getCapture.get(id) });
});

router.patch('/:id', (req, res) => {
  const capture = getCapture.get(req.params.id);
  if (!capture || capture.user_id !== req.user.id) {
    return res.status(404).json({ error: '캡처를 찾을 수 없습니다.' });
  }

  const b = req.body || {};
  const next = {
    title: b.title !== undefined ? b.title : capture.title,
    is_public: b.is_public !== undefined ? (b.is_public ? 1 : 0) : capture.is_public,
    render_image_path: b.render_image_base64 ? saveDataUrlAsFile(b.render_image_base64) : capture.render_image_path
  };

  db.prepare(`
    UPDATE captures SET title = @title, is_public = @is_public, render_image_path = @render_image_path,
      updated_at = datetime('now') WHERE id = @id
  `).run({ ...next, id: capture.id });

  res.json({ capture: getCapture.get(capture.id) });
});

router.delete('/:id', (req, res) => {
  const capture = getCapture.get(req.params.id);
  if (!capture || capture.user_id !== req.user.id) {
    return res.status(404).json({ error: '캡처를 찾을 수 없습니다.' });
  }
  db.prepare(`UPDATE captures SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).run(capture.id);
  res.json({ ok: true });
});

module.exports = router;
