import './style.css';
import sampleDxf from '../samples/sample.dxf?raw';
import { ACI } from './aci.ts';
import { clientIdConfigured, getFile, getToken, parseDriveState, pickDriveFile, signedIn, uploadNew, type DriveState } from './drive.ts';
import { decodeDxf, parseDxf } from './dxfParse.ts';
import { writeDxf } from './dxfWrite.ts';
import { boxSelect, extents, hitTest, moveEntity } from './geom.ts';
import { emptyDrawing, newId, type Drawing, type Entity, type Layer, type Pt } from './model.ts';
import { primColor, View } from './view.ts';

type Tool = 'select' | 'pan' | 'line' | 'circle';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- state ----------
let doc: Drawing = emptyDrawing();
let fileName = '';
let source: { kind: 'none' | 'local' | 'drive' | 'new'; parent?: string; userId?: string } = { kind: 'none' };
let sel = new Set<number>();
let tool: Tool = 'select';
let currentLayer = '0';
let dirty = false;
const undoStack: Pick<Drawing, 'entities' | 'layers'>[] = [];
const redoStack: Pick<Drawing, 'entities' | 'layers'>[] = [];
let driveState: DriveState | null = null;

const stage = $('stage');
const view = new View($<HTMLCanvasElement>('canvas'));

// ---------- small DOM helper (text is always set via textContent: file contents are untrusted) ----------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
}

// ---------- model changes / history ----------
function commit(next: Partial<Pick<Drawing, 'entities' | 'layers'>>) {
  undoStack.push({ entities: doc.entities, layers: doc.layers });
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
  doc = { ...doc, ...next };
  dirty = true;
  changed();
}
function undo() {
  const s = undoStack.pop();
  if (!s) return;
  redoStack.push({ entities: doc.entities, layers: doc.layers });
  doc = { ...doc, ...s };
  changed();
}
function redo() {
  const s = redoStack.pop();
  if (!s) return;
  undoStack.push({ entities: doc.entities, layers: doc.layers });
  doc = { ...doc, ...s };
  changed();
}
function changed() {
  const ids = new Set(doc.entities.map((e) => e.id));
  sel = new Set([...sel].filter((id) => ids.has(id)));
  renderLayers();
  renderProps();
  updateButtons();
  redraw();
}
const selected = () => doc.entities.filter((e) => sel.has(e.id));
function setSelection(ids: Iterable<number>) {
  sel = new Set(ids);
  renderProps();
  updateButtons();
  redraw();
}
function replaceEntities(map: (e: Entity) => Entity) {
  commit({ entities: doc.entities.map((e) => (sel.has(e.id) ? map(e) : e)) });
}

// ---------- loading ----------
function loadDrawing(d: Drawing, name: string) {
  doc = d;
  fileName = name;
  sel = new Set();
  undoStack.length = 0;
  redoStack.length = 0;
  dirty = false;
  currentLayer = d.layers.find((l) => l.name === '0') ? '0' : d.layers[0]?.name ?? '0';
  $('welcome').hidden = true;
  $('st-file').textContent = name;
  document.title = `${name} - Drive DWG Editor`;
  changed();
  view.fit(extents(doc));
  redraw();
  const hidden = d.layers.filter((l) => !l.visible).length;
  if (!d.entities.length) toast('모형 공간에 표시할 객체가 없습니다.');
  else if (hidden) toast(`${d.entities.length.toLocaleString()}개 객체를 불러왔습니다. (꺼진 레이어 ${hidden}개)`);
}

async function parseBytes(bytes: ArrayBuffer, name: string): Promise<Drawing> {
  // DWG files start with a version tag such as "AC1032"; DXF is text.
  if (/\.dwg$/i.test(name) || new TextDecoder().decode(bytes.slice(0, 3)) === 'AC1') {
    busy('DWG 변환 엔진을 불러오는 중…');
    const { parseDwg } = await import('./dwgImport.ts');
    busy('DWG 도면을 읽는 중…');
    return parseDwg(bytes);
  }
  return parseDxf(decodeDxf(new Uint8Array(bytes)));
}

function confirmDiscard() {
  return !dirty || confirm('저장하지 않은 변경 내용이 있습니다. 버리고 다른 도면을 열까요?');
}

async function openLocal(file: File) {
  if (!/\.(dwg|dxf)$/i.test(file.name)) return showBanner('error', 'DWG 또는 DXF 파일만 열 수 있습니다.');
  if (!confirmDiscard()) return;
  try {
    busy('파일을 읽는 중…');
    const d = await parseBytes(await file.arrayBuffer(), file.name);
    source = { kind: 'local', userId: source.userId };
    loadDrawing(d, file.name);
    hideBanner();
  } catch (e) {
    showBanner('error', `파일을 열지 못했습니다: ${(e as Error).message}`);
  } finally {
    busy(null);
  }
}

async function openFromDrive(st: Extract<DriveState, { action: 'open' }>) {
  const id = st.ids[0];
  try {
    busy('Google 계정 확인 중…');
    await getToken(st.userId);
    busy('Drive에서 파일을 내려받는 중…');
    const { meta, bytes } = await getFile(id, st.resourceKeys[id]);
    if (!/\.(dwg|dxf)$/i.test(meta.name) && !/dwg|dxf|acad/i.test(meta.mimeType)) {
      throw new Error(`"${meta.name}"은(는) DWG/DXF 파일이 아닙니다.`);
    }
    const d = await parseBytes(bytes, meta.name);
    source = { kind: 'drive', parent: meta.parents?.[0], userId: st.userId };
    loadDrawing(d, meta.name);
    hideBanner();
    if (st.ids.length > 1) toast(`파일 ${st.ids.length}개 중 첫 번째 파일만 열었습니다.`);
  } catch (e) {
    showBanner('error', (e as Error).message, '다시 시도', () => openFromDrive(st));
  } finally {
    busy(null);
    updateButtons();
  }
}

function startNew(parent?: string) {
  if (!confirmDiscard()) return;
  source = { kind: 'new', parent, userId: source.userId };
  loadDrawing(emptyDrawing(), '새 도면.dxf');
  view.fit({ x0: 0, y0: 0, x1: 100, y1: 70 });
  tool = 'line';
  updateTool();
}

// ---------- saving ----------
const copyName = () => fileName.replace(/\.(dwg|dxf)$/i, '') + '_편집본.dxf';

function downloadDxf() {
  const url = URL.createObjectURL(new Blob([writeDxf(doc)], { type: 'application/dxf' }));
  const a = el('a', { href: url, download: copyName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`"${copyName()}" 파일을 내려받았습니다.`);
}

async function saveToDrive() {
  try {
    busy('Google 계정 확인 중…');
    await getToken(source.userId);
    busy('Drive에 DXF 사본을 올리는 중…');
    const f = await uploadNew(copyName(), 'application/dxf', writeDxf(doc), source.parent);
    dirty = false;
    toast(`Drive에 "${f.name}" 사본을 만들었습니다. 원본은 바뀌지 않았습니다.`, f.webViewLink);
  } catch (e) {
    showBanner('error', `Drive 저장 실패: ${(e as Error).message}`);
  } finally {
    busy(null);
    updateButtons();
  }
}

// ---------- UI feedback ----------
function busy(text: string | null) {
  $('busy').hidden = text === null;
  if (text) $('busy-text').textContent = text;
}
let toastTimer = 0;
function toast(msg: string, link?: string) {
  const t = $('toast');
  t.replaceChildren(msg, ...(link ? [el('a', { href: link, target: '_blank', rel: 'noopener', textContent: 'Drive에서 보기' })] : []));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), link ? 9000 : 4000);
}
function showBanner(kind: 'error' | 'info', msg: string, action?: string, onAction?: () => void) {
  const b = $('banner');
  b.className = kind;
  b.replaceChildren(
    el('span', { className: 'msg', textContent: msg }),
    ...(action && onAction ? [el('button', { className: 'primary', textContent: action, onclick: onAction })] : []),
    el('button', { textContent: '닫기', onclick: hideBanner, ariaLabel: '알림 닫기' }),
  );
  b.hidden = false;
}
function hideBanner() { $('banner').hidden = true; }

function updateButtons() {
  const has = $('welcome').hidden;
  $<HTMLButtonElement>('btn-download').disabled = !has;
  $<HTMLButtonElement>('btn-save-drive').disabled = !has;
  $<HTMLButtonElement>('btn-fit').disabled = !has;
  $<HTMLButtonElement>('btn-delete').disabled = !sel.size;
  $<HTMLButtonElement>('btn-undo').disabled = !undoStack.length;
  $<HTMLButtonElement>('btn-redo').disabled = !redoStack.length;
  const login = $<HTMLButtonElement>('btn-login');
  login.textContent = signedIn() ? '✓ Google 연결됨' : 'Google 로그인';
  login.disabled = signedIn();
  $('st-sel').textContent = `선택: ${sel.size}개`;
}

// ---------- layer panel ----------
function renderLayers() {
  const counts = new Map<string, number>();
  for (const e of doc.entities) counts.set(e.layer, (counts.get(e.layer) ?? 0) + 1);
  $('layer-count').textContent = `(${doc.layers.length})`;
  const lm = new Map(doc.layers.map((l) => [l.name, l]));
  $('layer-list').replaceChildren(...doc.layers.map((l, i) => {
    const update = (patch: Partial<Layer>) => commit({ layers: doc.layers.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    const sw = el('button', { className: 'swatch', title: `색상: ACI ${l.color} (눌러서 변경)`, ariaLabel: `${l.name} 레이어 색상 변경` });
    sw.style.background = primColor({ color: 256, layer: l.name }, lm);
    sw.onclick = () => pickAci(sw, l.color, (c) => update({ color: c, rgb: undefined }));
    return el('li', { className: l.visible ? '' : 'off', title: l.name },
      el('input', { type: 'checkbox', checked: l.visible, ariaLabel: `${l.name} 표시`, onchange: () => update({ visible: !l.visible }) }),
      sw,
      el('span', { className: 'name', textContent: l.name }),
      el('span', { className: 'count', textContent: String(counts.get(l.name) ?? 0) }),
    );
  }));
}

function pickAci(anchor: HTMLElement, current: number, done: (c: number) => void) {
  const pop = $('aci-pop');
  pop.replaceChildren(el('div', { className: 'title', textContent: `색상 선택 (현재 ACI ${current})` }),
    ...ACI.slice(1).map((css, i) => {
      const b = el('button', { title: `ACI ${i + 1}`, ariaLabel: `ACI ${i + 1}`, onclick: () => { pop.hidden = true; done(i + 1); } });
      b.style.background = css;
      if (i + 1 === current) b.style.outline = '2px solid #1a73e8';
      return b;
    }));
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.min(r.left, window.innerWidth - 380)}px`;
  pop.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 200)}px`;
  pop.hidden = false;
  setTimeout(() => document.addEventListener('pointerdown', function close(ev) {
    if (!pop.contains(ev.target as Node)) { pop.hidden = true; document.removeEventListener('pointerdown', close); }
  }), 0);
}

// ---------- property panel ----------
const TYPE_KO: Record<string, string> = {
  LINE: '선 (LINE)', CIRCLE: '원 (CIRCLE)', ARC: '호 (ARC)', ELLIPSE: '타원 (ELLIPSE)', POLYLINE: '폴리선 (POLYLINE)',
  SPLINE: '스플라인 (SPLINE)', POINT: '점 (POINT)', TEXT: '문자 (TEXT)', MTEXT: '여러 줄 문자 (MTEXT)',
  INSERT: '블록 참조 (INSERT)', HATCH: '해치 (HATCH)',
};
const fmt = (n: number) => (Math.abs(n) >= 1e6 ? n.toExponential(4) : String(Math.round(n * 10000) / 10000));
const deg = (r: number) => `${fmt((r * 180) / Math.PI)}°`;
const fmtPt = (p: Pt) => `${fmt(p.x)}, ${fmt(p.y)}`;

function row(label: string, content: Node | string) {
  return el('div', { className: 'row' }, el('label', { textContent: label }), typeof content === 'string' ? el('span', { className: 'v', textContent: content }) : content);
}
function numInput(value: number, label: string, onSet: (v: number) => void) {
  return el('input', {
    type: 'number', step: 'any', value: String(fmt(value)), ariaLabel: label,
    onchange: (ev: Event) => { const v = parseFloat((ev.target as HTMLInputElement).value); if (Number.isFinite(v)) onSet(v); },
  });
}
function ptInputs(p: Pt, label: string, onSet: (p: Pt) => void) {
  return el('div', { className: 'xy' }, numInput(p.x, `${label} X`, (x) => onSet({ ...p, x })), numInput(p.y, `${label} Y`, (y) => onSet({ ...p, y })));
}
function layerSelect(value: string, onSet: (v: string) => void, mixed = false) {
  const s = el('select', { ariaLabel: '레이어', onchange: () => onSet(s.value) });
  if (mixed) s.append(el('option', { value: '', textContent: '(여러 레이어)', selected: true, disabled: true }));
  doc.layers.forEach((l) => s.append(el('option', { value: l.name, textContent: l.name, selected: !mixed && l.name === value })));
  return s;
}
const colorText = (e: Entity) => (e.rgb !== undefined ? `RGB #${e.rgb.toString(16).padStart(6, '0')}` : e.color === 256 ? 'BYLAYER' : e.color === 0 ? 'BYBLOCK' : `ACI ${e.color}`);

function renderProps() {
  const box = $('props');
  const list = selected();
  if (!list.length) {
    box.replaceChildren(
      el('h2', { textContent: '속성' }),
      el('div', { className: 'section' },
        row('파일', fileName || '—'),
        row('객체', doc.entities.length.toLocaleString()),
        row('레이어', String(doc.layers.length)),
        row('블록 정의', String(Object.keys(doc.blocks).length)),
        row('새 객체 레이어', layerSelect(currentLayer, (v) => { currentLayer = v; }))),
      el('p', { className: 'empty', textContent: '객체를 클릭하거나 빈 곳에서 끌어 선택하세요. 왼쪽→오른쪽은 완전히 포함된 객체, 오른쪽→왼쪽은 걸친 객체까지 선택합니다. 휠로 확대/축소, 가운데·오른쪽 버튼 끌기로 화면을 이동합니다.' }),
      el('p', { className: 'empty', textContent: '저장: DWG 쓰기는 지원되지 않으므로 편집 내용은 항상 DXF(R2000) 사본으로 저장되며 원본은 바뀌지 않습니다.' }),
    );
    return;
  }
  const parts: Node[] = [el('h2', { textContent: list.length === 1 ? '속성' : `속성 — ${list.length}개 선택` })];
  const sec = el('div', { className: 'section' });
  parts.push(sec);
  const setLayer = (v: string) => replaceEntities((e) => ({ ...e, layer: v }));
  if (list.length === 1) {
    const e = list[0];
    const set = (patch: Partial<Entity>) => replaceEntities((x) => ({ ...x, ...patch }) as Entity);
    sec.append(row('종류', TYPE_KO[e.type] ?? e.type), row('레이어', layerSelect(e.layer, setLayer)), row('색상', colorText(e)));
    switch (e.type) {
      case 'LINE':
        sec.append(row('시작점', ptInputs(e.a, '시작점', (a) => set({ a }))), row('끝점', ptInputs(e.b, '끝점', (b) => set({ b }))),
          row('길이', fmt(Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y))));
        break;
      case 'CIRCLE':
        sec.append(row('중심', ptInputs(e.c, '중심', (c) => set({ c }))), row('반지름', numInput(e.r, '반지름', (r) => r > 0 && set({ r }))));
        break;
      case 'ARC': sec.append(row('중심', fmtPt(e.c)), row('반지름', fmt(e.r)), row('시작 각도', deg(e.a0)), row('끝 각도', deg(e.a1))); break;
      case 'ELLIPSE': sec.append(row('중심', fmtPt(e.c)), row('장축', fmtPt(e.major)), row('축 비율', fmt(e.ratio))); break;
      case 'POLYLINE': sec.append(row('꼭짓점', String(e.pts.length)), row('닫힘', e.closed ? '예' : '아니요'), row('첫 점', fmtPt(e.pts[0] ?? { x: 0, y: 0 }))); break;
      case 'SPLINE': sec.append(row('차수', String(e.degree)), row('제어점', String(e.ctrl.length)), row('맞춤점', String(e.fit.length))); break;
      case 'POINT': sec.append(row('위치', fmtPt(e.p))); break;
      case 'TEXT': case 'MTEXT': sec.append(row('내용', e.text), row('높이', fmt(e.h)), row('위치', fmtPt(e.p)), row('회전', deg(e.rot))); break;
      case 'INSERT': sec.append(row('블록', e.name), row('삽입점', fmtPt(e.p)), row('축척', `${fmt(e.sx)} × ${fmt(e.sy)}`), row('회전', deg(e.rot))); break;
      case 'HATCH': sec.append(row('패턴', e.solid ? 'SOLID (채움)' : e.pattern), row('경계', `${e.loops.length}개 (외곽선만 표시)`)); break;
    }
  } else {
    const types = new Map<string, number>();
    list.forEach((e) => types.set(e.type, (types.get(e.type) ?? 0) + 1));
    const layers = new Set(list.map((e) => e.layer));
    sec.append(row('종류', [...types].map(([t, n]) => `${t} ${n}`).join(', ')),
      row('레이어', layerSelect([...layers][0], setLayer, layers.size > 1)));
  }
  const dx = el('input', { type: 'number', step: 'any', value: '0', ariaLabel: 'X 이동 거리' });
  const dy = el('input', { type: 'number', step: 'any', value: '0', ariaLabel: 'Y 이동 거리' });
  parts.push(el('div', { className: 'section' },
    el('h2', { textContent: '이동' }),
    row('dX, dY', el('div', { className: 'xy' }, dx, dy)),
    el('div', { className: 'btns' },
      el('button', {
        textContent: '이동 적용', onclick: () => {
          const x = parseFloat(dx.value) || 0, y = parseFloat(dy.value) || 0;
          if (x || y) replaceEntities((e) => moveEntity(e, x, y));
        },
      }),
      el('button', { className: 'danger', textContent: '삭제', onclick: deleteSelected }))));
  box.replaceChildren(...parts);
}

function deleteSelected() {
  if (!sel.size) return;
  commit({ entities: doc.entities.filter((e) => !sel.has(e.id)) });
}

// ---------- tools & canvas interaction ----------
const HINTS: Record<Tool, string> = {
  select: '클릭: 선택 · Shift+클릭: 추가/해제 · 빈 곳 끌기: 영역 선택 · 선택한 객체 끌기: 이동 · Delete: 삭제',
  pan: '끌어서 화면 이동 · 휠/두 손가락으로 확대·축소',
  line: '첫 점을 클릭한 뒤 끝점을 클릭하세요 (Esc: 취소)',
  circle: '중심을 클릭한 뒤 반지름 위치를 클릭하세요 (Esc: 취소)',
};
function updateTool() {
  stage.dataset.tool = tool;
  document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  $('st-hint').textContent = HINTS[tool];
  draft = null;
  redraw();
}

let draft: Pt | null = null; // first click of the line/circle tools
let cursor: Pt | null = null; // screen coords
let drag:
  | { kind: 'pan'; last: Pt }
  | { kind: 'box'; start: Pt; now: Pt }
  | { kind: 'move'; start: Pt; now: Pt }
  | null = null;
const pointers = new Map<number, Pt>();
let pinch: { dist: number; mid: Pt } | null = null;

const local = (ev: PointerEvent | WheelEvent | MouseEvent): Pt => {
  const r = view.canvas.getBoundingClientRect();
  return { x: ev.clientX - r.left, y: ev.clientY - r.top };
};

let frame = 0;
function redraw() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const moveBy = drag?.kind === 'move' ? sub(view.toWorld(drag.now.x, drag.now.y), view.toWorld(drag.start.x, drag.start.y)) : null;
    view.render(doc, selected(), moveBy, drawOverlay);
  });
}
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });

function drawOverlay(ctx: CanvasRenderingContext2D) {
  if (drag?.kind === 'box') {
    const { start: a, now: b } = drag;
    const crossing = b.x < a.x;
    ctx.fillStyle = crossing ? 'rgba(60,200,120,0.12)' : 'rgba(61,155,255,0.12)';
    ctx.strokeStyle = crossing ? '#3cc878' : '#3d9bff';
    ctx.setLineDash(crossing ? [5, 4] : []);
    ctx.lineWidth = 1;
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
    ctx.setLineDash([]);
  }
  if (draft && cursor) {
    const a = view.toScreen(draft);
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (tool === 'line') { ctx.moveTo(a.x, a.y); ctx.lineTo(cursor.x, cursor.y); }
    else ctx.arc(a.x, a.y, Math.hypot(cursor.x - a.x, cursor.y - a.y), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (cursor && (tool === 'line' || tool === 'circle')) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cursor.x - 8, cursor.y); ctx.lineTo(cursor.x + 8, cursor.y);
    ctx.moveTo(cursor.x, cursor.y - 8); ctx.lineTo(cursor.x, cursor.y + 8);
    ctx.stroke();
  }
}

function addEntity(e: Entity) {
  if (!doc.layers.some((l) => l.name === e.layer)) e = { ...e, layer: doc.layers[0]?.name ?? '0' };
  commit({ entities: [...doc.entities, e] });
  setSelection([e.id]);
}

const canvas = view.canvas;
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
canvas.addEventListener('pointerdown', (ev) => {
  canvas.setPointerCapture(ev.pointerId);
  const p = local(ev);
  pointers.set(ev.pointerId, p);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    drag = null;
    redraw();
    return;
  }
  if (pointers.size > 2) return;
  if (ev.button === 1 || ev.button === 2 || tool === 'pan' || (ev.pointerType === 'touch' && tool === 'select' && !doc.entities.length)) {
    drag = { kind: 'pan', last: p };
    return;
  }
  if (ev.button !== 0) return;
  const w = view.toWorld(p.x, p.y);
  if (tool === 'line' || tool === 'circle') {
    if (!draft) { draft = w; redraw(); return; }
    const base = { id: newId(), layer: currentLayer, color: 256 };
    if (tool === 'line' && (w.x !== draft.x || w.y !== draft.y)) addEntity({ ...base, type: 'LINE', a: draft, b: w });
    const r = Math.hypot(w.x - draft.x, w.y - draft.y);
    if (tool === 'circle' && r > 0) addEntity({ ...base, type: 'CIRCLE', c: draft, r });
    draft = null;
    redraw();
    return;
  }
  // select tool
  const hit = hitTest(doc, w, 6 / view.scale);
  if (hit) {
    if (ev.shiftKey) {
      const next = new Set(sel);
      if (next.has(hit.id)) next.delete(hit.id); else next.add(hit.id);
      setSelection(next);
      return;
    }
    if (!sel.has(hit.id)) setSelection([hit.id]);
    drag = { kind: 'move', start: p, now: p };
  } else {
    drag = { kind: 'box', start: p, now: p };
  }
});

canvas.addEventListener('pointermove', (ev) => {
  const p = local(ev);
  cursor = p;
  const w = view.toWorld(p.x, p.y);
  $('st-xy').textContent = `X: ${fmt(w.x)}  Y: ${fmt(w.y)}`;
  if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, p);
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    view.pan(mid.x - pinch.mid.x, mid.y - pinch.mid.y);
    if (pinch.dist > 0) view.zoomAt(mid.x, mid.y, dist / pinch.dist);
    pinch = { dist, mid };
  } else if (drag?.kind === 'pan') {
    view.pan(p.x - drag.last.x, p.y - drag.last.y);
    drag.last = p;
  } else if (drag) {
    drag.now = p;
  }
  redraw();
});

function endPointer(ev: PointerEvent) {
  pointers.delete(ev.pointerId);
  if (pinch) { if (pointers.size < 2) pinch = null; return; }
  const d = drag;
  drag = null;
  if (!d) return;
  const moved = d.kind !== 'pan' && Math.hypot(d.now.x - d.start.x, d.now.y - d.start.y) > 3;
  if (d.kind === 'move' && moved) {
    const off = sub(view.toWorld(d.now.x, d.now.y), view.toWorld(d.start.x, d.start.y));
    replaceEntities((e) => moveEntity(e, off.x, off.y));
  } else if (d.kind === 'box') {
    if (moved) {
      const a = view.toWorld(d.start.x, d.start.y), b = view.toWorld(d.now.x, d.now.y);
      const found = boxSelect(doc, { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }, d.now.x < d.start.x);
      setSelection(ev.shiftKey ? [...sel, ...found.map((e) => e.id)] : found.map((e) => e.id));
    } else if (!ev.shiftKey) setSelection([]);
  }
  redraw();
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { cursor = null; redraw(); });
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const p = local(ev);
  const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
  view.zoomAt(p.x, p.y, Math.exp(-dy * (ev.ctrlKey ? 0.01 : 0.0015))); // ctrlKey = trackpad pinch
  redraw();
}, { passive: false });

new ResizeObserver(() => { view.resize(); redraw(); }).observe(stage);

// ---------- keyboard ----------
let spacePan: Tool | null = null;
document.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest('input, select, textarea')) return;
  const mod = ev.ctrlKey || ev.metaKey;
  const k = ev.key.toLowerCase();
  if (mod && k === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
  else if (mod && k === 'y') { ev.preventDefault(); redo(); }
  else if (mod) return;
  else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelected(); }
  else if (ev.key === 'Escape') { if (draft) { draft = null; redraw(); } else if (tool !== 'select') { tool = 'select'; updateTool(); } else setSelection([]); }
  else if (k === 'f') fitAll();
  else if (k === 'v') { tool = 'select'; updateTool(); }
  else if (k === 'h') { tool = 'pan'; updateTool(); }
  else if (k === 'l') { tool = 'line'; updateTool(); }
  else if (k === 'c') { tool = 'circle'; updateTool(); }
  else if (ev.key === ' ' && !spacePan && t === document.body) { ev.preventDefault(); spacePan = tool; tool = 'pan'; updateTool(); }
});
document.addEventListener('keyup', (ev) => {
  if (ev.key === ' ' && spacePan) { tool = spacePan; spacePan = null; updateTool(); }
});

function fitAll() { view.fit(extents(doc)); redraw(); }

// ---------- buttons, file input, drag & drop ----------
const fileInput = $<HTMLInputElement>('file-input');
fileInput.onchange = () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) openLocal(f); };
$('btn-open-local').onclick = $('w-open').onclick = () => fileInput.click();
$('btn-open').onclick = async () => {
  if (!confirmDiscard()) return;
  try {
    const f = await pickDriveFile();
    if (f) await openFromDrive({ action: 'open', ids: [f.id], resourceKeys: f.resourceKey ? { [f.id]: f.resourceKey } : {} });
  } catch (e) { showBanner('error', (e as Error).message); }
  updateButtons();
};
$('w-sample').onclick = () => { if (!confirmDiscard()) return; source = { kind: 'local' }; loadDrawing(parseDxf(sampleDxf), 'sample.dxf'); };
$('w-new').onclick = () => startNew();
$('btn-download').onclick = downloadDxf;
$('btn-save-drive').onclick = saveToDrive;
$('btn-login').onclick = async () => {
  try { await getToken(source.userId); toast('Google 계정에 연결되었습니다.'); }
  catch (e) { showBanner('error', (e as Error).message); }
  updateButtons();
  if (driveState?.action === 'open' && source.kind !== 'drive') openFromDrive(driveState);
};
$('btn-fit').onclick = fitAll;
$('btn-delete').onclick = deleteSelected;
$('btn-undo').onclick = undo;
$('btn-redo').onclick = redo;
document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => (b.onclick = () => { tool = b.dataset.tool as Tool; updateTool(); }));
$('btn-all-on').onclick = () => commit({ layers: doc.layers.map((l) => ({ ...l, visible: true })) });
$('btn-all-off').onclick = () => commit({ layers: doc.layers.map((l) => ({ ...l, visible: l.name === currentLayer })) });

let dragDepth = 0;
stage.addEventListener('dragenter', (ev) => { ev.preventDefault(); dragDepth++; $('drop').hidden = false; });
stage.addEventListener('dragover', (ev) => ev.preventDefault());
stage.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
stage.addEventListener('drop', (ev) => {
  ev.preventDefault();
  dragDepth = 0;
  $('drop').hidden = true;
  const f = ev.dataTransfer?.files?.[0];
  if (f) openLocal(f);
});
window.addEventListener('beforeunload', (ev) => { if (dirty) ev.preventDefault(); });

// ---------- start-up: Drive "Open with" / "New" ----------
view.resize();
updateTool();
changed();
updateButtons();
const parsed = parseDriveState(location.search);
if (parsed && 'error' in parsed) {
  showBanner('error', `${parsed.error} Google Drive에서 다시 열거나 아래에서 로컬 파일을 여세요.`);
} else if (parsed) {
  driveState = parsed.state;
  source = { kind: 'none', userId: parsed.state.userId };
  if (!clientIdConfigured()) {
    showBanner('error', 'Drive에서 열린 요청이지만 OAuth 클라이언트 ID가 아직 설정되지 않았습니다. SETUP.md의 안내대로 config 파일을 수정한 뒤 다시 배포하세요.');
  } else if (parsed.state.action === 'create') {
    const folder = parsed.state.folderId;
    startNew(folder);
    showBanner('info', '새 도면을 만들었습니다. "Drive에 DXF 사본 저장"을 누르면 선택한 Drive 폴더에 저장됩니다.');
  } else {
    const st = parsed.state;
    // A popup needs a user click, so ask before signing in.
    showBanner('info', 'Google Drive에서 도면을 열려면 Google 계정 접근을 허용해야 합니다.', 'Google 계정으로 열기', () => openFromDrive(st));
  }
}
