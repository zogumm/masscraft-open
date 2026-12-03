// 2단계: 카메라 앵글 · 렌더링 스타일 · 시간대/계절 선택
window.MC = window.MC || {};

(function () {
  MC.state.cameraPreset = 'aerial45';
  MC.state.style = '포토리얼리스틱';
  MC.state.hour = 14;
  MC.state.season = '여름';

  const STYLE_FILTERS = {
    '포토리얼리스틱': 'none',
    '건축 스케치': 'grayscale(0.75) contrast(1.25) brightness(1.1)',
    '건축 모형': 'saturate(0.35) contrast(0.92) sepia(0.12)',
    '라인 드로잉': 'grayscale(1) contrast(2.1) brightness(1.35)'
  };

  const PRESETS = {
    eyelevel: { heading: 0, pitch: -8, rangeFn: h => Math.max(35, h * 1.2) },
    front: { heading: 0, pitch: -15, rangeFn: h => Math.max(55, h * 1.8) },
    aerial45: { heading: 40, pitch: -28, rangeFn: h => h * 3 + 70 },
    topdown: { heading: 0, pitch: -89, rangeFn: h => h * 3 + 110 }
  };

  function applyCameraPreset(name) {
    const preset = PRESETS[name];
    if (!preset) return;
    MC.state.cameraPreset = name;

    const viewer = MC.engine.getViewer();
    const massEntity = MC.engine.getMassEntity();
    const height = Math.max(MC.engine.getMassHeight() || 15, 8);
    const range = preset.rangeFn(height);

    if (massEntity) {
      viewer.flyTo(massEntity, {
        offset: new Cesium.HeadingPitchRange(
          Cesium.Math.toRadians(preset.heading), Cesium.Math.toRadians(preset.pitch), range
        ),
        duration: 1.4
      });
    } else {
      const center = MC.engine.getMassCenter();
      if (!center) return;
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(center[0], center[1], range),
        orientation: {
          heading: Cesium.Math.toRadians(preset.heading),
          pitch: Cesium.Math.toRadians(preset.pitch), roll: 0
        },
        duration: 1.4
      });
    }
  }

  function applyStyle(style) {
    MC.state.style = style;
    const viewer = MC.engine.getViewer();
    if (viewer) viewer.canvas.style.filter = STYLE_FILTERS[style] || 'none';
  }

  function applyTimeOfDay(hour) {
    MC.state.hour = hour;
    const viewer = MC.engine.getViewer();
    if (!viewer) return;
    viewer.scene.globe.enableLighting = true;
    const now = new Date();
    now.setHours(hour, 0, 0, 0);
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(now);
  }

  function timeLabel(hour) {
    if (hour >= 5 && hour < 10) return '아침';
    if (hour >= 10 && hour < 16) return '낮';
    if (hour >= 16 && hour < 19) return '노을';
    return '밤';
  }

  function wireUI() {
    document.querySelectorAll('#cameraPresets .chip-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#cameraPresets .chip-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        applyCameraPreset(btn.dataset.preset);
      });
    });

    document.querySelectorAll('#stylePicker .chip-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#stylePicker .chip-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        applyStyle(btn.dataset.style);
      });
    });

    const slider = document.getElementById('timeSlider');
    slider.addEventListener('input', () => {
      const hour = parseInt(slider.value, 10);
      document.getElementById('timeLabel').textContent = `${hour}시 (${timeLabel(hour)})`;
      applyTimeOfDay(hour);
    });

    document.getElementById('seasonSelect').addEventListener('change', e => {
      MC.state.season = e.target.value;
    });
  }

  MC.view2 = { applyCameraPreset, applyStyle, applyTimeOfDay, timeLabel, wireUI };
})();
