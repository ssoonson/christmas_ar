/**
 * =========================================================
 * 앱 진입점 (교사 / 학생 모드 자동 라우팅)
 * =========================================================
 */

import { loadRuntimeSettings } from './config.js';
import { TeacherView } from './teacherView.js';
import { StudentView } from './studentView.js';

let currentView = null;

function mountApp() {
  const root = document.getElementById('app');
  if (currentView) {
    currentView.destroy();
    currentView = null;
  }

  const settings = loadRuntimeSettings();
  if (settings.mode === 'student') {
    currentView = new StudentView(root, settings);
  } else {
    currentView = new TeacherView(root, settings, () => mountApp());
  }
}

window.addEventListener('DOMContentLoaded', mountApp);
