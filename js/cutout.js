/**
 * =========================================================
 * 3D 원뿔 크리스마스 트리 전용 스마트 누끼 & 이미지 압축 모듈
 * - 외곽 4변 시작 BFS Flood Fill (트리 내부 흰 눈/장식 완벽 보존)
 * - 배경 콕 찍기 (스포이드 영역 지우기)
 * - 손가락 지우개 / 되살리기 브러시 (부드러운 선 보간)
 * - Google Sheets 1셀 50,000자 제한 방어 자동 WebP 압축 루프
 * =========================================================
 */

import { APP_CONFIG } from './config.js';

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

/**
 * 외곽 4변에서 시작하는 BFS Flood Fill로 배경만 투명화합니다.
 * 내부의 흰 눈송이/솜 장식은 연결되어 있지 않으므로 그대로 유지됩니다.
 */
export function autoFloodFillMask(imgData, tolerance = 34) {
  const { width, height, data } = imgData;
  const total = width * height;
  const mask = new Uint8Array(total);
  mask.fill(255);

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  // 4개 모서리 및 테두리 대표 배경색 샘플링
  const sampleCoords = [
    [2, 2], [width - 3, 2], [2, height - 3], [width - 3, height - 3],
    [Math.floor(width / 2), 2], [2, Math.floor(height / 2)], [width - 3, Math.floor(height / 2)],
  ];
  const refColors = sampleCoords.map(([sx, sy]) => {
    const idx = (Math.max(0, Math.min(height - 1, sy)) * width + Math.max(0, Math.min(width - 1, sx))) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  });

  const isCloseToBorderRef = (r, g, b, tol) => {
    for (let i = 0; i < refColors.length; i++) {
      if (colorDist(r, g, b, refColors[i][0], refColors[i][1], refColors[i][2]) <= tol) {
        return true;
      }
    }
    return false;
  };

  // 외곽 4변을 BFS 시작점으로 등록
  const pushBorder = (x, y) => {
    const pos = y * width + x;
    if (visited[pos]) return;
    const idx = pos * 4;
    // 이미 투명하거나 테두리 배경색과 비슷하면 제거 시작점
    if (data[idx + 3] < 20 || isCloseToBorderRef(data[idx], data[idx + 1], data[idx + 2], tolerance * 1.15)) {
      visited[pos] = 1;
      mask[pos] = 0;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < width; x++) {
    pushBorder(x, 0);
    pushBorder(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushBorder(0, y);
    pushBorder(width - 1, y);
  }

  const neighborTol = Math.max(10, tolerance * 0.45);
  const dx = [1, -1, 0, 0];
  const dy = [0, 0, 1, -1];

  while (head < tail) {
    const pos = queue[head++];
    const px = pos % width;
    const py = (pos - px) / width;
    const pIdx = pos * 4;
    const pr = data[pIdx], pg = data[pIdx + 1], pb = data[pIdx + 2];

    for (let d = 0; d < 4; d++) {
      const nx = px + dx[d];
      const ny = py + dy[d];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nPos = ny * width + nx;
      if (visited[nPos]) continue;

      const nIdx = nPos * 4;
      const nr = data[nIdx], ng = data[nIdx + 1], nb = data[nIdx + 2];
      const matchRef = isCloseToBorderRef(nr, ng, nb, tolerance);
      const matchNeighbor = colorDist(pr, pg, pb, nr, ng, nb) <= neighborTol &&
                            isCloseToBorderRef(nr, ng, nb, tolerance * 1.45);

      if (data[nIdx + 3] < 20 || matchRef || matchNeighbor) {
        visited[nPos] = 1;
        mask[nPos] = 0;
        queue[tail++] = nPos;
      }
    }
  }

  // 경계선 1px 부드러운 페더링 (거친 계단 현상 완화)
  const feathered = new Uint8Array(mask);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pos = y * width + x;
      if (mask[pos] === 255) {
        let zeroNeighbors = 0;
        if (mask[pos - 1] === 0) zeroNeighbors++;
        if (mask[pos + 1] === 0) zeroNeighbors++;
        if (mask[pos - width] === 0) zeroNeighbors++;
        if (mask[pos + width] === 0) zeroNeighbors++;
        if (zeroNeighbors >= 3) feathered[pos] = 90;
        else if (zeroNeighbors >= 1) feathered[pos] = 205;
      }
    }
  }

  return feathered;
}

/**
 * 스포이드(배경 콕 찍기): 사용자가 터치한 지점과 유사한 연결 영역을 지웁니다.
 * 3D 공작물 뒤의 책상 색이나 그림자 제거에 매우 효과적입니다.
 */
export function eyedropperEraseMask(imgData, mask, startX, startY, tolerance = 30) {
  const { width, height, data } = imgData;
  const sx = Math.max(0, Math.min(width - 1, Math.round(startX)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(startY)));
  const startPos = sy * width + sx;
  const sIdx = startPos * 4;
  const sr = data[sIdx], sg = data[sIdx + 1], sb = data[sIdx + 2];

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;

  visited[startPos] = 1;
  mask[startPos] = 0;
  queue[tail++] = startPos;

  const dx = [1, -1, 0, 0];
  const dy = [0, 0, 1, -1];

  while (head < tail) {
    const pos = queue[head++];
    const px = pos % width;
    const py = (pos - px) / width;

    for (let d = 0; d < 4; d++) {
      const nx = px + dx[d];
      const ny = py + dy[d];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nPos = ny * width + nx;
      if (visited[nPos]) continue;

      const nIdx = nPos * 4;
      if (colorDist(sr, sg, sb, data[nIdx], data[nIdx + 1], data[nIdx + 2]) <= tolerance) {
        visited[nPos] = 1;
        mask[nPos] = 0;
        queue[tail++] = nPos;
      }
    }
  }
  return mask;
}

/**
 * 손가락 지우개 / 되살리기 브러시 (두 점 사이를 부드럽게 보간)
 */
export function applyBrushToMask(mask, width, height, x0, y0, x1, y1, radius = 16, mode = 'erase') {
  const value = mode === 'restore' ? 255 : 0;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(2, radius * 0.35)));
  const r2 = radius * radius;

  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = Math.round(x0 + (x1 - x0) * t);
    const cy = Math.round(y0 + (y1 - y0) * t);

    const minX = Math.max(0, cx - radius);
    const maxX = Math.min(width - 1, cx + radius);
    const minY = Math.max(0, cy - radius);
    const maxY = Math.min(height - 1, cy + radius);

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          mask[y * width + x] = value;
        }
      }
    }
  }
}

/**
 * 원본 ImageData + mask를 출력 캔버스에 합성합니다.
 */
export function renderMaskedImage(srcImgData, mask, targetCanvas) {
  const { width, height, data } = srcImgData;
  if (targetCanvas.width !== width) targetCanvas.width = width;
  if (targetCanvas.height !== height) targetCanvas.height = height;

  const ctx = targetCanvas.getContext('2d');
  const out = ctx.createImageData(width, height);
  const od = out.data;

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    od[i] = data[i];
    od[i + 1] = data[i + 1];
    od[i + 2] = data[i + 2];
    od[i + 3] = Math.round((data[i + 3] * mask[p]) / 255);
  }
  ctx.putImageData(out, 0, 0);
}

/**
 * 투명 여백을 자동 크롭하고 Google Sheets 1셀(50,000자) 한도 이하로 WebP 압축합니다.
 */
export function trimAndCompressTree(
  sourceCanvas,
  maxPx = APP_CONFIG.IMAGE_LIMITS.treeMaxPx,
  maxChars = APP_CONFIG.IMAGE_LIMITS.treeMaxChars
) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  const data = ctx.getImageData(0, 0, w, h).data;

  let minX = w, minY = h, maxX = 0, maxY = 0;
  let found = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 25) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        found = true;
      }
    }
  }

  if (!found) {
    minX = 0; minY = 0; maxX = w - 1; maxY = h - 1;
  }

  const pad = 6;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad);
  maxY = Math.min(h - 1, maxY + pad);

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);

  // WebP 지원 여부 확인
  const testCanvas = document.createElement('canvas');
  testCanvas.width = 4; testCanvas.height = 4;
  const supportsWebp = testCanvas.toDataURL('image/webp').startsWith('data:image/webp');

  let targetMax = supportsWebp ? maxPx : 256;
  const qualities = supportsWebp ? [0.85, 0.78, 0.70, 0.62, 0.52] : [1.0];

  const outCanvas = document.createElement('canvas');
  let bestUrl = '';

  for (let attempt = 0; attempt < 4; attempt++) {
    const scale = Math.min(1, targetMax / Math.max(cropW, cropH));
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext('2d');
    octx.clearRect(0, 0, outW, outH);
    octx.drawImage(sourceCanvas, minX, minY, cropW, cropH, 0, 0, outW, outH);

    for (const q of qualities) {
      bestUrl = supportsWebp
        ? outCanvas.toDataURL('image/webp', q)
        : outCanvas.toDataURL('image/png');
      if (bestUrl.length <= maxChars) {
        return { dataUrl: bestUrl, width: outW, height: outH, chars: bestUrl.length };
      }
    }
    targetMax = Math.round(targetMax * 0.82);
  }

  return { dataUrl: bestUrl, width: outCanvas.width, height: outCanvas.height, chars: bestUrl.length };
}

/**
 * 교사용 커스텀 배경 이미지를 Full HD(1920x1080) WebP로 압축합니다.
 */
export function compressBackgroundImage(imgEl) {
  const { bgMaxWidth, bgMaxHeight, bgChunkSize, bgMaxChunks } = APP_CONFIG.IMAGE_LIMITS;
  const maxTotal = bgChunkSize * bgMaxChunks;

  const scale = Math.min(1, bgMaxWidth / imgEl.naturalWidth, bgMaxHeight / imgEl.naturalHeight);
  let w = Math.round(imgEl.naturalWidth * scale);
  let h = Math.round(imgEl.naturalHeight * scale);

  const canvas = document.createElement('canvas');
  const qualities = [0.84, 0.76, 0.68, 0.58, 0.48];
  let result = '';

  for (let pass = 0; pass < 3; pass++) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imgEl, 0, 0, w, h);

    for (const q of qualities) {
      result = canvas.toDataURL('image/webp', q);
      if (result.length <= maxTotal) return result;
    }
    w = Math.round(w * 0.8);
    h = Math.round(h * 0.8);
  }
  return result;
}

/**
 * 테스트 및 데모 모드용 3D 원뿔형 크리스마스 트리 공작물 샘플 생성기
 * @param {number} variant 0(초록 클래식), 1(민트 눈꽃), 2(골드 리본)
 * @param {boolean} withBackdrop true면 책상+흰 도화지 배경 포함(누끼 연습용)
 */
export function generateSample3DConeTree(variant = 0, withBackdrop = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 560;
  const ctx = canvas.getContext('2d');

  if (withBackdrop) {
    // 흰 도화지 배경 + 약간의 교실 조명 그라데이션
    const bgGrad = ctx.createLinearGradient(0, 0, 480, 420);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(1, '#e6ebf2');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 480, 430);

    // 밝은 원목 교실 책상
    const deskGrad = ctx.createLinearGradient(0, 425, 0, 560);
    deskGrad.addColorStop(0, '#e5cfb0');
    deskGrad.addColorStop(1, '#d3b58c');
    ctx.fillStyle = deskGrad;
    ctx.fillRect(0, 425, 480, 135);

    // 공작물 바닥 그림자
    ctx.fillStyle = 'rgba(110, 82, 52, 0.22)';
    ctx.beginPath();
    ctx.ellipse(255, 472, 138, 28, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const palettes = [
    { left: '#2f8f4e', mid: '#1e6e38', right: '#134c26', ribbon: '#ef4444', balls: ['#fde047', '#ef4444', '#ffffff', '#38bdf8'] },
    { left: '#34a889', mid: '#1f7c66', right: '#135344', ribbon: '#f472b6', balls: ['#ffffff', '#fef08a', '#f472b6', '#c4b5fd'] },
    { left: '#3b8256', mid: '#235c3b', right: '#153c25', ribbon: '#fbbf24', balls: ['#fbbf24', '#fb7185', '#fef3c7', '#60a5fa'] },
  ];
  const pal = palettes[variant % palettes.length];

  // 원뿔 본체 (입체 그라데이션)
  const apexX = 240, apexY = 95, baseY = 468, baseRx = 132, baseRy = 26;
  const coneGrad = ctx.createLinearGradient(apexX - baseRx, 300, apexX + baseRx, 300);
  coneGrad.addColorStop(0, pal.left);
  coneGrad.addColorStop(0.45, pal.mid);
  coneGrad.addColorStop(1, pal.right);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(apexX + baseRx, baseY);
  ctx.ellipse(apexX, baseY, baseRx, baseRy, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fillStyle = coneGrad;
  ctx.fill();

  // 종이 질감 은은한 세로 하이라이트
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(apexX - 55, baseY + 30);
  ctx.lineTo(apexX - 15, baseY + 30);
  ctx.closePath();
  ctx.fill();

  // 나선형 색종이/모루 가랜드 리본
  ctx.strokeStyle = pal.ribbon;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  const turns = [
    [195, 195, 290, 215],
    [168, 275, 325, 305],
    [140, 365, 358, 398],
  ];
  turns.forEach(([x1, y1, x2, y2]) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(apexX, (y1 + y2) / 2 + 26, x2, y2);
    ctx.stroke();
  });

  // 폼폼볼 & 스티커 장식 (내부 흰 눈 포함 — Flood Fill 보존 테스트!)
  const ornaments = [
    [225, 175, 10], [260, 200, 9], [202, 240, 12], [250, 255, 11],
    [288, 275, 10], [185, 318, 12], [238, 330, 13], [302, 345, 11],
    [165, 405, 13], [218, 412, 12], [274, 415, 13], [326, 408, 11],
    [242, 448, 11], [190, 445, 10], [298, 448, 10],
  ];
  ornaments.forEach(([ox, oy, r], i) => {
    const col = pal.balls[i % pal.balls.length];
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(ox, oy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.arc(ox - r * 0.3, oy - r * 0.3, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // 꼭대기 황금 별
  ctx.save();
  ctx.translate(apexX, apexY - 8);
  ctx.fillStyle = '#facc15';
  ctx.strokeStyle = '#ca8a04';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? 34 : 15;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  return canvas;
}
