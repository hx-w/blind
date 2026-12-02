import './collection.css';
import {loadCollection, shareCollection, type CollectionOverview, type HostCandidate, type SceneUpdate, type ShareResponse, type ScreenStroke, type CollectionLayout, type Shading, type Projection, type RenderMode} from './api';
import {MarkupCanvas} from './markup';
import {takeInitialScene} from './bootstrap';
import {installIcons} from './icons';
import {OperationError, OperationHost, type OperationEvent, type Operation} from './operations/core';
import {connectWindowOperations, publishOperations, type OperationClient} from './operations/transport';
import {registerCollectionOperations, type CollectionState, type CollectionCopyResult} from './operations/collection';
import type {AnnotationToolbarState} from './annotations/editor';
import {createAnnotationToolbar} from './annotations/toolbar';
import {annotationOperations} from './operations/annotations';
import {sectionOperations} from './operations/section';
import {viewOperations, type ViewSnapshot} from './operations/view';
import {workbenchOperations, type WorkbenchState} from './operations/workbench';

const token = location.pathname.match(/\/s\/([^/]+)$/)?.[1] ?? '';
if (!token) throw new Error('Missing collection token');
const owner = sessionStorage.getItem(`blind.owner.${token}`) ?? undefined;

const originalDock = document.querySelector<HTMLElement>('.review-dock')!;
const originalShare = originalDock.querySelector<HTMLButtonElement>('#share-view')!;
const mainDock = originalDock.querySelector<HTMLElement>('.dock-main')!;
const observeDock = originalDock.querySelector<HTMLElement>('.dock-observe')!;
const observeTrigger = originalDock.querySelector<HTMLButtonElement>('#observe-trigger')!;
const observeBack = originalDock.querySelector<HTMLButtonElement>('#observe-back')!;
const themeToggle = originalDock.querySelector<HTMLButtonElement>('#theme-toggle')!;
const shareDialog = document.querySelector<HTMLDialogElement>('#share-sheet')!;
const shareTitle = shareDialog.querySelector<HTMLElement>('#share-title')!;
const shareOptions = shareDialog.querySelector<HTMLElement>('.share-options')!;
const shareHostTrigger = shareDialog.querySelector<HTMLButtonElement>('#share-host-trigger')!;
const shareHostCurrent = shareDialog.querySelector<HTMLElement>('#share-host-current')!;
const shareHostPicker = shareDialog.querySelector<HTMLElement>('#share-host-picker')!;
const shareHostList = shareDialog.querySelector<HTMLElement>('#share-host-list')!;
const backHost = shareDialog.querySelector<HTMLButtonElement>('#back-host')!;
const copyFull = shareDialog.querySelector<HTMLButtonElement>('#copy-full')!;
const manualCopy = shareDialog.querySelector<HTMLElement>('#manual-copy')!;
const manualCopyValue = shareDialog.querySelector<HTMLTextAreaElement>('#manual-copy-value')!;
const closeShare = shareDialog.querySelector<HTMLButtonElement>('#close-share')!;
const selectCopy = shareDialog.querySelector<HTMLButtonElement>('#select-copy')!;
const backShare = shareDialog.querySelector<HTMLButtonElement>('#back-share')!;

shareDialog.classList.add('collection-share');
originalShare.setAttribute('aria-label', '分享全部场景');
shareTitle.textContent = '分享多场景';
shareDialog.querySelector<HTMLElement>('[data-copy="view"] strong')!.textContent = '全部场景视角链接';
shareDialog.querySelector<HTMLElement>('[data-copy="view"] small')!.textContent = '保留全部场景布局、视角、显隐与标记';
shareDialog.querySelector<HTMLElement>('[data-copy="image"] strong')!.textContent = '全部场景图片';
shareDialog.querySelector<HTMLElement>('[data-copy="image"] small')!.textContent = '当前集合的完整拼图 PNG';
shareDialog.querySelector<HTMLElement>('[data-copy="full"] small')!.textContent = '来源路径与两个链接';

const dockScenePill = document.createElement('span');
dockScenePill.className = 'dock-scene-pill';
dockScenePill.setAttribute('aria-hidden', 'true');
dockScenePill.innerHTML = '<i></i><span></span>';
mainDock.prepend(dockScenePill);

const shell = document.createElement('div');
shell.className = 'app-shell collection-shell';

const sceneBar = document.createElement('header');
sceneBar.className = 'collection-scene-bar';
sceneBar.hidden = true;

const sceneTabs = document.createElement('nav');
sceneTabs.className = 'collection-scene-tabs';
sceneTabs.setAttribute('role', 'tablist');
sceneTabs.setAttribute('aria-label', '场景切换');

const layoutModes = document.createElement('div');
layoutModes.className = 'collection-layout-modes';
layoutModes.setAttribute('role', 'group');
layoutModes.setAttribute('aria-label', '布局模式');

const singleModeBtn = document.createElement('button');
singleModeBtn.type = 'button';
singleModeBtn.dataset.layoutMode = 'single';
singleModeBtn.setAttribute('aria-label', '单景');
singleModeBtn.title = '单场景聚焦';
singleModeBtn.innerHTML = '<i data-lucide="square"></i><span>单景</span>';
singleModeBtn.addEventListener('click', () => ui(setCollectionLayout(undefined, true, false)));

const splitModeBtn = document.createElement('button');
splitModeBtn.type = 'button';
splitModeBtn.dataset.layoutMode = 'split';
splitModeBtn.setAttribute('aria-label', '双栏对比');
splitModeBtn.title = '双栏对比';
splitModeBtn.innerHTML = '<i data-lucide="columns-2"></i><span>双栏</span>';
splitModeBtn.addEventListener('click', () => ui(setCollectionLayout(undefined, false, false)));

const gridModeBtn = document.createElement('button');
gridModeBtn.type = 'button';
gridModeBtn.dataset.layoutMode = 'grid';
gridModeBtn.setAttribute('aria-label', '全部平铺');
gridModeBtn.title = '平铺全部场景';
gridModeBtn.innerHTML = '<i data-lucide="layout-grid"></i><span>网格</span>';
gridModeBtn.addEventListener('click', () => ui(setCollectionLayout(undefined, false, true)));

layoutModes.append(singleModeBtn, splitModeBtn, gridModeBtn);
sceneBar.append(sceneTabs, layoutModes);

const tabs = new Map<string, HTMLButtonElement>();
const expandButtons = new Map<string, HTMLButtonElement>();
const panePickers = new Map<string, HTMLSelectElement>();

sceneTabs.addEventListener('keydown', event => {
  const index = overview.scenes.findIndex(scene => scene.id === active);
  const next = event.key === 'ArrowRight' ? (index + 1) % tabs.size
    : event.key === 'ArrowLeft' ? (index + tabs.size - 1) % tabs.size
    : event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.size - 1
    : undefined;
  if (next === undefined) return;
  event.preventDefault();
  tabs.get(overview.scenes[next].id)?.focus();
});

const stage = document.createElement('main');
stage.className = 'collection-stage';
stage.setAttribute('aria-label', '多场景视图');

const splitSash = document.createElement('div');
splitSash.className = 'collection-split-sash';
splitSash.tabIndex = 0;
splitSash.hidden = true;
splitSash.setAttribute('role', 'separator');
splitSash.setAttribute('aria-orientation', 'vertical');
splitSash.setAttribute('aria-label', '调整双栏比例');
splitSash.title = '拖动调整左右分栏比例，双击恢复均分';

const inkCanvas = document.createElement('canvas');
inkCanvas.className = 'markup-canvas collection-markup';
inkCanvas.setAttribute('aria-label', '全部场景屏幕画笔');

const inkBadges = document.createElement('div');
inkBadges.className = 'collection-ink-badges';

stage.append(splitSash, inkCanvas, inkBadges);

const toast = document.createElement('div');
toast.className = 'toast';
toast.setAttribute('role', 'status');
toast.setAttribute('aria-live', 'polite');

shell.append(sceneBar, stage, originalDock, shareDialog, toast);
document.body.replaceChildren(shell);
installIcons(shell);

let overview: CollectionOverview;
let active = new URLSearchParams(location.search).get('scene') ?? '';
let mode: 'split' | 'single' = 'single';
let maximized = false;
let showAll = false;
let splitRatio = 0.5;
let splitDrag: {id: number; width: number; left: number} | undefined;
let compared: string[] = [];
const cards = new Map<string, HTMLElement>();
const frames = new Map<string, HTMLIFrameElement>();
const ready = new Set<string>();
const clients = new Map<string, OperationClient>();
let copySequence = 0;
let shareLinks: ShareResponse | undefined;
let toastTimer = 0;
let layoutFrame = 0;
let activated: string | undefined;
const observeStates = new Map<string, {open: boolean; category: string | null}>();
const annotationStates = new Map<string, AnnotationToolbarState>();
const viewStates = new Map<string, ViewSnapshot>();
const host = new OperationHost({sceneId: `collection:${token}`, ready: () => !!overview});
const disposePage = publishOperations(host);
let toolbar: HTMLElement | undefined;
type AnnotationMode = 'select' | 'point' | 'line' | 'screen';
let annotationMode: AnnotationMode | null = null;
let observeOpen = false;
let activeObserveCategory: string | null = null;
let color = '#ff6b5e';
let selectedStroke: string | undefined;
let strokeBefore: ScreenStroke[] | undefined;
let strokeLayout: CollectionLayout | undefined;
let parkedViewChanged = false;
const strokeHistory: ScreenStroke[][] = [];
const strokeFuture: ScreenStroke[][] = [];

const markup = new MarkupCanvas(inkCanvas);
markup.onStrokeStart = () => { strokeBefore = markup.exportStrokes(); selectedStroke = undefined; };
markup.onStrokeEnd = () => {
  if (strokeBefore && markup.exportStrokes().length > strokeBefore.length) {
    strokeHistory.push(strokeBefore);
    if (strokeHistory.length > 40) strokeHistory.shift();
    strokeFuture.length = 0;
    selectedStroke = markup.exportStrokes().at(-1)?.id;
    strokeLayout = captureLayout();
  }
  strokeBefore = undefined;
  syncToolbar();
  host.notify('annotation', annotationState());
};
markup.onChange = () => { shareLinks = undefined; renderInkBadges(); syncToolbar(); };

function setSplitRatio(next: number): void {
  const clamped = Math.round(Math.min(0.75, Math.max(0.25, next)) * 1000) / 1000;
  if (Math.abs(clamped - splitRatio) < 0.001) return;
  splitRatio = clamped;
  if (fullComposition()) invalidateCollectionInk();
  layout();
}

splitSash.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || splitDrag) return;
  event.preventDefault();
  event.stopPropagation();
  const bounds = stage.getBoundingClientRect();
  splitDrag = {id: event.pointerId, width: Math.max(bounds.width, 1), left: bounds.left};
  splitSash.classList.add('dragging');
  splitSash.focus({preventScroll: true});
  splitSash.setPointerCapture(event.pointerId);
});
splitSash.addEventListener('pointermove', event => {
  if (!splitDrag || event.pointerId !== splitDrag.id) return;
  event.preventDefault();
  setSplitRatio((event.clientX - splitDrag.left) / splitDrag.width);
});
const endSplitDrag = (event: PointerEvent) => {
  if (!splitDrag || event.pointerId !== splitDrag.id) return;
  splitDrag = undefined;
  splitSash.classList.remove('dragging');
  if (splitSash.hasPointerCapture(event.pointerId)) splitSash.releasePointerCapture(event.pointerId);
};
splitSash.addEventListener('pointerup', endSplitDrag);
splitSash.addEventListener('pointercancel', endSplitDrag);
splitSash.addEventListener('lostpointercapture', endSplitDrag);
splitSash.addEventListener('dblclick', () => setSplitRatio(0.5));
splitSash.addEventListener('keydown', event => {
  const step = event.shiftKey ? 0.1 : 0.04;
  const next = event.key === 'ArrowLeft' ? splitRatio - step
    : event.key === 'ArrowRight' ? splitRatio + step
    : event.key === 'Home' ? 0.25
    : event.key === 'End' ? 0.75
    : event.key === 'Enter' || event.key === '0' ? 0.5
    : undefined;
  if (next === undefined) return;
  event.preventDefault();
  setSplitRatio(next);
});

function sceneClient(id: string): OperationClient {
  if (!cards.has(id)) throw new OperationError('INVALID_ARGUMENT', 'Unknown collection scene', {field: 'sceneId', target: id});
  const client = clients.get(id);
  if (!client || !ready.has(id)) throw new OperationError('NOT_READY', 'Scene is not ready', {target: id, retryable: true});
  return client;
}
async function runScene<P, R>(id: string, operation: Operation<P, R>, params: P): Promise<R> {
  return await sceneClient(id).run(operation, params);
}
function report(error: unknown): void { notify(error instanceof Error ? error.message : String(error)); }
function ui(action: Promise<unknown>): void { void action.catch(report); }
async function sendScope(id: string): Promise<void> {
  await runScene(id, workbenchOperations.screenScope, {scope: fullComposition() ? 'collection' : 'scene'});
}
async function refreshSceneState(id: string): Promise<void> {
  const [annotation, view] = await Promise.all([
    runScene(id, annotationOperations.get, {}), runScene(id, viewOperations.get, {}),
  ]);
  annotationStates.set(id, annotation);
  viewStates.set(id, view);
  if (id === active) { applyAnnotationState(); syncObserveMode(); }
}

function captureLayout(): CollectionLayout {
  const rect = stage.getBoundingClientRect();
  if (!fullComposition()) {
    const columns = Math.ceil(Math.sqrt(overview.scenes.length));
    const rows = Math.ceil(overview.scenes.length / columns);
    let tileWidth = Math.round(mode === 'split' ? (rect.width - 1) / 2 : rect.width);
    let tileHeight = Math.round(rect.height);
    const extent = (width: number, height: number) => ({width: columns * width + columns - 1, height: rows * height + rows - 1});
    const full = extent(tileWidth, tileHeight);
    const scale = Math.min(1, 4096 / full.width, 4096 / full.height, Math.sqrt(16_000_000 / (full.width * full.height)));
    tileWidth = Math.max(160, Math.floor(tileWidth * scale));
    tileHeight = Math.max(135, Math.floor(tileHeight * scale));
    return {columns, ...extent(tileWidth, tileHeight)};
  }
  return {width: Math.round(rect.width), height: Math.round(rect.height), columns: getComputedStyle(stage).gridTemplateColumns.split(' ').length};
}
function rememberStrokes(): void {
  strokeHistory.push(markup.exportStrokes());
  if (strokeHistory.length > 40) strokeHistory.shift();
  strokeFuture.length = 0;
}
function invalidateCollectionInk(): void {
  if (!markup.hasStrokes && !strokeHistory.length && !strokeFuture.length && !strokeBefore) return;
  selectedStroke = undefined; strokeBefore = undefined; strokeLayout = undefined;
  parkedViewChanged = false;
  strokeHistory.length = 0; strokeFuture.length = 0; shareLinks = undefined;
  markup.clear(); syncToolbar();
  notify('视角已改变，批注已隐藏');
  host.notify('annotation', annotationState());
}
function exitAnnotation(): void {
  markup.finishActive(); markup.setEnabled(false); annotationMode = null;
  shell.classList.remove('annotation-mode');
  if (toolbar) toolbar.hidden = true;
  mainDock.append(originalShare);
}
function setObserveToolbar(open: boolean, keyboard = false): void {
  if (observeOpen === open) return;
  observeOpen = open;
  if (keyboard) originalDock.classList.add('dock-no-motion');
  originalDock.classList.toggle('is-observing', open);
  mainDock.classList.toggle('is-current', !open);
  observeDock.classList.toggle('is-current', open);
  mainDock.inert = open; observeDock.inert = !open;
  mainDock.setAttribute('aria-hidden', String(open));
  observeDock.setAttribute('aria-hidden', String(!open));
  observeTrigger.setAttribute('aria-expanded', String(open));
  if (keyboard) requestAnimationFrame(() => originalDock.classList.remove('dock-no-motion'));
  host.notify('ui', {observe: {open: observeOpen, category: activeObserveCategory}});
}
observeTrigger.addEventListener('click', event => { setObserveToolbar(true, event.detail === 0); observeBack.focus({preventScroll: true}); });
observeBack.addEventListener('click', event => { setObserveToolbar(false, event.detail === 0); observeTrigger.focus({preventScroll: true}); });
themeToggle.addEventListener('click', () => {
  const view = viewStates.get(active);
  const next = view?.settings.background === 'light' ? 'dark' : 'light';
  ui(runScene(active, viewOperations.settings, {background: next}));
});

function setObserveCategory(category: string | null): void {
  activeObserveCategory = activeObserveCategory === category ? null : category;
  for (const button of originalDock.querySelectorAll<HTMLButtonElement>('[data-observe-category]')) {
    const selected = button.dataset.observeCategory === activeObserveCategory;
    button.classList.toggle('active', selected); button.setAttribute('aria-expanded', String(selected));
  }
  for (const detail of originalDock.querySelectorAll<HTMLElement>('.observe-detail')) {
    detail.hidden = detail.id !== `observe-${activeObserveCategory}` && !(activeObserveCategory === 'scene' && detail.id === 'render-controls');
  }
  originalDock.classList.toggle('detail-open', !!activeObserveCategory);
  host.notify('ui', {observe: {open: observeOpen, category: activeObserveCategory}});
  syncObserveMode();
}
for (const button of originalDock.querySelectorAll<HTMLButtonElement>('[data-observe-category]')) {
  button.addEventListener('click', () => setObserveCategory(button.dataset.observeCategory ?? null));
}
for (const button of originalDock.querySelectorAll<HTMLButtonElement>('[data-observe-mode]')) {
  button.addEventListener('click', () => {
    ui(runScene(active, viewOperations.settings, {render_mode: button.dataset.observeMode as RenderMode}));
  });
}
originalDock.querySelector('#section-trigger')?.addEventListener('click', () => {
  if (activeObserveCategory) setObserveCategory(null);
  ui(runScene(active, sectionOperations.open, {}));
});
for (const kind of ['shading', 'projection'] as const) {
  for (const button of originalDock.querySelectorAll<HTMLButtonElement>(`[data-${kind}]`)) {
    button.addEventListener('click', () => {
      ui(runScene(active, viewOperations.settings, kind === 'shading' ? {shading: button.dataset.shading as Shading} : {projection: button.dataset.projection as Projection}));
    });
  }
}
for (const [id, kind] of [['axes-toggle', 'axes'], ['light-toggle', 'background']] as const) {
  originalDock.querySelector<HTMLInputElement>(`#${id}`)?.addEventListener('change', event => {
    const checked = (event.target as HTMLInputElement).checked;
    ui(runScene(active, viewOperations.settings, kind === 'background' ? {background: checked ? 'light' : 'dark'} : {axes: checked}));
  });
}
for (const control of ['azimuth', 'elevation', 'intensity'] as const) {
  originalDock.querySelector<HTMLInputElement>(`#light-${control}`)?.addEventListener('input', event => {
    const value = Number((event.target as HTMLInputElement).value);
    const id = active, view = viewStates.get(id), light = view?.kind === 'spatial' ? view.settings.light : undefined;
    if (light) ui(runScene(id, viewOperations.settings, {light: {...light, [control]: control === 'intensity' ? value / 100 : value}}));
    originalDock.querySelector(`#light-${control}-value`)!.textContent = `${value}${control === 'intensity' ? '%' : '°'}`;
  });
}
function syncObserveMode(): void {
  const view = viewStates.get(active), settings = view?.kind === 'spatial' ? view.settings : undefined, renderMode = settings?.render_mode;
  const background = view?.settings.background ?? 'dark';
  shell.dataset.viewport = view?.kind ?? 'spatial';
  document.documentElement.dataset.theme = background;
  themeToggle.setAttribute('aria-pressed', String(background === 'light'));
  themeToggle.setAttribute('aria-label', background === 'light' ? '切换深色背景' : '切换浅色背景');
  themeToggle.title = background === 'light' ? '切换深色背景' : '切换浅色背景';
  for (const button of originalDock.querySelectorAll<HTMLButtonElement>('[data-observe-mode]')) {
    const selected = button.dataset.observeMode === renderMode;
    button.classList.toggle('active', selected); button.setAttribute('aria-pressed', String(selected));
    button.disabled = view?.kind !== 'spatial';
  }
  originalDock.classList.toggle('observe-raking', renderMode === 'raking' && activeObserveCategory === 'light');
  originalDock.querySelector<HTMLElement>('#light-controls')!.hidden = renderMode !== 'raking' || activeObserveCategory !== 'light';
  for (const kind of ['shading', 'projection'] as const) {
    for (const button of originalDock.querySelectorAll<HTMLButtonElement>(`[data-${kind}]`)) {
      button.classList.toggle('active', button.dataset[kind] === settings?.[kind]);
      button.disabled = view?.kind !== 'spatial';
    }
  }
  for (const [id, checked] of [['axes-toggle', settings?.axes ?? false], ['light-toggle', background === 'light']] as const) {
    const input = originalDock.querySelector<HTMLInputElement>(`#${id}`);
    if (input) { input.checked = checked; input.disabled = id === 'axes-toggle' && view?.kind !== 'spatial'; }
  }
  for (const control of ['azimuth', 'elevation', 'intensity'] as const) {
    const input = originalDock.querySelector<HTMLInputElement>(`#light-${control}`), setting = settings?.light?.[control];
    const value = setting === undefined ? undefined : control === 'intensity' ? Math.round(setting * 100) : setting;
    if (input && value !== undefined) input.value = String(value);
    if (value !== undefined) originalDock.querySelector(`#light-${control}-value`)!.textContent = `${value}${control === 'intensity' ? '%' : '°'}`;
  }
  const section = originalDock.querySelector<HTMLButtonElement>('#section-trigger');
  if (section) section.disabled = view?.kind !== 'spatial';
}

function renderInkBadges(): void {
  inkBadges.replaceChildren();
  markup.exportStrokes().forEach((stroke, index) => {
    const points = markup.displayPoints(index);
    const point = points[Math.floor(points.length / 2)];
    if (!point) return;
    const bounds = stage.getBoundingClientRect();
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = stroke.label || `画笔 ${index + 1}`;
    button.style.left = `${point[0] - bounds.left}px`;
    button.style.top = `${point[1] - bounds.top}px`;
    button.style.setProperty('--ink', stroke.color);
    button.classList.toggle('selected', selectedStroke === stroke.id);
    button.addEventListener('click', () => ui(selectAnnotation('screen', stroke.id)));
    inkBadges.append(button);
  });
}

function ensureToolbar(): void {
  if (toolbar) return;
  toolbar = createAnnotationToolbar(true);
  shell.append(toolbar);
  toolbar.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (button.dataset.surfaceMode) { ui(setAnnotationTool(button.dataset.surfaceMode as AnnotationMode)); return; }
    if (button.dataset.surfaceColor) { ui(setAnnotationColor(button.dataset.surfaceColor)); return; }
    const state = annotationState();
    switch (button.id) {
      case 'surface-done': ui(closeAnnotation()); break;
      case 'surface-undo': ui(annotationHistory('undo')); break;
      case 'surface-redo': ui(annotationHistory('redo')); break;
      case 'surface-delete': if (state.selection) ui(removeAnnotation(state.selection.kind, state.selection.id)); break;
      case 'surface-end': ui(finishAnnotation()); break;
      case 'surface-close': if (state.selection) ui(runScene(active, annotationOperations.setClosed, {id: state.selection.id, closed: !state.closed})); break;
    }
  });
  toolbar.querySelector<HTMLInputElement>('#surface-name')!.addEventListener('change', event => {
    const value = (event.target as HTMLInputElement).value.trim(), selection = annotationState().selection;
    if (selection?.kind === 'screen') ui(editScreen(selection.id, value));
    else if (selection) ui(runScene(active, annotationOperations.editSurface, {id: selection.id, label: value}));
  });
}

function fullComposition(): boolean { return mode === 'split' && (showAll || overview.scenes.length <= 2); }
function isGlobalInk(): boolean { return fullComposition() && annotationMode === 'screen'; }
function annotationState(): AnnotationToolbarState {
  const child = annotationStates.get(active);
  if (isGlobalInk()) {
    const stroke = markup.exportStrokes().find(value => value.id === selectedStroke);
    return {active: annotationMode !== null, mode: 'screen', color: stroke?.color ?? color, selection: stroke ? {kind: 'screen', id: stroke.id} : null, label: stroke?.label ?? '', canUndo: !!strokeHistory.length, canRedo: !!strokeFuture.length, canClose: false, closed: false, canFinishLine: false, busy: false, status: '全部场景画笔 · 可跨场景划线', supportsSurface: child?.supportsSurface ?? false};
  }
  return child ?? {active: false, mode: 'select', color, selection: null, label: '', canUndo: false, canRedo: false, canClose: false, closed: false, canFinishLine: false, busy: false, status: '', supportsSurface: false};
}
function applyAnnotationState(): void {
  const state = annotationStates.get(active);
  if (state?.active) {
    ensureToolbar(); annotationMode = state.mode; color = state.color; markup.setColor(color);
    shell.classList.add('annotation-mode'); toolbar!.querySelector('.surface-actions')!.append(originalShare);
    markup.setEnabled(isGlobalInk());
  } else if (annotationMode) exitAnnotation();
  syncToolbar();
}
function syncToolbar(): void {
  if (!toolbar) return;
  toolbar.hidden = annotationMode === null; if (annotationMode === null) return;
  const state = annotationState();
  for (const button of toolbar.querySelectorAll<HTMLButtonElement>('[data-surface-mode]')) {
    button.hidden = !state.supportsSurface && ['point', 'line'].includes(button.dataset.surfaceMode!);
    const on = button.dataset.surfaceMode === annotationMode;
    button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on));
    button.disabled = state.busy || (!state.supportsSurface && ['point', 'line'].includes(button.dataset.surfaceMode!));
  }
  for (const button of toolbar.querySelectorAll<HTMLButtonElement>('[data-surface-color]')) {
    button.setAttribute('aria-pressed', String(button.dataset.surfaceColor === state.color));
  }
  toolbar.querySelector<HTMLElement>('.surface-selection')!.hidden = !state.selection;
  const input = toolbar.querySelector<HTMLInputElement>('#surface-name')!;
  if (document.activeElement !== input) input.value = state.label;
  toolbar.querySelector<HTMLButtonElement>('#surface-undo')!.disabled = !state.canUndo;
  toolbar.querySelector<HTMLButtonElement>('#surface-redo')!.disabled = !state.canRedo;
  toolbar.querySelector<HTMLButtonElement>('#surface-close')!.hidden = !state.canClose;
  toolbar.querySelector<HTMLButtonElement>('#surface-close')!.textContent = state.closed ? '打开' : '闭合';
  toolbar.querySelector<HTMLButtonElement>('#surface-end')!.hidden = !state.canFinishLine;
  toolbar.querySelector<HTMLButtonElement>('#surface-delete')!.disabled = !state.selection || state.busy;
  toolbar.querySelector<HTMLElement>('#surface-hint')!.textContent = state.status;
  markup.setSelection(markup.exportStrokes().findIndex(stroke => stroke.id === selectedStroke));
  renderInkBadges();
}

async function beginAnnotation(): Promise<void> {
  const id = active; sceneClient(id); ensureToolbar();
  await sendScope(id); await runScene(id, workbenchOperations.annotationOpen, {target: 'screen'}); await refreshSceneState(id);
}
async function closeAnnotation(): Promise<void> {
  const id = active; markup.finishActive(); await runScene(id, workbenchOperations.annotationClose, {});
  if (id === active) exitAnnotation();
  await refreshSceneState(id);
}
async function setAnnotationTool(value: AnnotationMode): Promise<void> {
  const id = active;
  markup.finishActive(); selectedStroke = undefined;
  await runScene(id, annotationOperations.setTool, {mode: value});
  if (id !== active) return;
  annotationMode = value; markup.setEnabled(isGlobalInk());
  await refreshSceneState(id); host.notify('annotation', annotationState());
}
async function setAnnotationColor(value: string): Promise<void> {
  const id = active, global = isGlobalInk(), selection = selectedStroke;
  if (global && selection) editGlobalScreen(selection, undefined, value);
  else await runScene(id, annotationOperations.setColor, {color: value});
  if (id === active) { color = value; markup.setColor(value); }
  await refreshSceneState(id); host.notify('annotation', annotationState());
}
function globalStroke(id: string): {strokes: ScreenStroke[]; index: number} {
  const strokes = markup.exportStrokes(), index = strokes.findIndex(stroke => stroke.id === id);
  if (index < 0) throw new OperationError('INVALID_ARGUMENT', 'Unknown collection screen annotation', {field: 'id', target: id});
  return {strokes, index};
}
function editGlobalScreen(id: string, label?: string, value?: string): void {
  const {strokes, index} = globalStroke(id); rememberStrokes();
  if (label !== undefined) strokes[index].label = label || undefined;
  if (value !== undefined) strokes[index].color = value;
  markup.load(strokes); host.notify('annotation', annotationState());
}
async function selectAnnotation(kind: 'screen' | 'surface', id: string): Promise<void> {
  if (kind === 'screen' && markup.exportStrokes().some(stroke => stroke.id === id)) {
    if (!fullComposition()) throw new OperationError('CONFLICT', 'Collection ink is parked outside its full composition');
    const sceneId = active;
    if (!annotationMode) await beginAnnotation();
    if (active !== sceneId) throw new OperationError('CONFLICT', 'Active scene changed while opening annotation tools', {target: sceneId});
    await setAnnotationTool('screen');
    if (active !== sceneId) throw new OperationError('CONFLICT', 'Active scene changed while selecting collection ink', {target: sceneId});
    selectedStroke = id; syncToolbar(); host.notify('annotation', annotationState());
  } else {
    const sceneId = active;
    await runScene(sceneId, annotationOperations.select, {kind, id});
    await refreshSceneState(sceneId);
  }
}
async function editScreen(id: string, label?: string, value?: string): Promise<void> {
  if (markup.exportStrokes().some(stroke => stroke.id === id)) editGlobalScreen(id, label, value);
  else {
    const sceneId = active;
    await runScene(sceneId, annotationOperations.editScreen, {id, ...(label !== undefined ? {label} : {}), ...(value !== undefined ? {color: value} : {})});
    await refreshSceneState(sceneId);
  }
}
async function removeAnnotation(kind: 'screen' | 'surface', id: string): Promise<void> {
  if (kind === 'screen' && markup.exportStrokes().some(stroke => stroke.id === id)) {
    const {strokes, index} = globalStroke(id); rememberStrokes(); strokes.splice(index, 1); selectedStroke = undefined;
    markup.load(strokes); host.notify('annotation', annotationState());
  } else {
    const sceneId = active;
    await runScene(sceneId, annotationOperations.remove, {kind, id});
    await refreshSceneState(sceneId);
  }
}
async function annotationHistory(action: 'undo' | 'redo'): Promise<void> {
  if (isGlobalInk()) {
    markup.finishActive();
    const from = action === 'undo' ? strokeHistory : strokeFuture, to = action === 'undo' ? strokeFuture : strokeHistory;
    if (!from.length) throw new OperationError('CONFLICT', `No annotation ${action} available`);
    to.push(markup.exportStrokes()); markup.load(from.pop()!); selectedStroke = undefined;
    syncToolbar(); host.notify('annotation', annotationState());
  } else {
    const id = active;
    await runScene(id, action === 'undo' ? annotationOperations.undo : annotationOperations.redo, {});
    await refreshSceneState(id);
  }
}
async function finishAnnotation(): Promise<void> {
  if (isGlobalInk()) { markup.finishActive(); host.notify('annotation', annotationState()); }
  else { const id = active; await runScene(id, annotationOperations.finish, {}); await refreshSceneState(id); }
}
async function cancelAnnotation(): Promise<void> {
  if (isGlobalInk()) { markup.cancelActive(); strokeBefore = undefined; host.notify('annotation', annotationState()); }
  else { const id = active; await runScene(id, annotationOperations.cancel, {}); await refreshSceneState(id); }
}

function notify(message: string): void {
  toast.textContent = message; toast.classList.add('visible');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 2500);
}

function mount(id: string): void {
  if (frames.has(id)) return;
  const card = cards.get(id)!;
  const frame = document.createElement('iframe');
  frame.className = 'collection-frame';
  frame.title = `${overview.scenes.find(scene => scene.id === id)!.title} 场景`;
  frame.src = `${location.pathname}?scene=${encodeURIComponent(id)}&embedded=1`;
  card.querySelector('.collection-viewport')!.append(frame);
  frames.set(id, frame);
  if (!frame.contentWindow) throw new OperationError('RESOURCE_UNAVAILABLE', 'Scene window unavailable', {target: id});
  let client = connectWindowOperations(frame.contentWindow, id);
  clients.set(id, client);
  client.subscribe(event => receiveSceneEvent(id, event));
  let loaded = false;
  frame.addEventListener('load', () => {
    if (loaded) {
      client.dispose(); ready.delete(id); annotationStates.delete(id); viewStates.delete(id);
      client = connectWindowOperations(frame.contentWindow!, id);
      clients.set(id, client); client.subscribe(event => receiveSceneEvent(id, event));
    }
    loaded = true;
    const connection = client;
    void connection.run(workbenchOperations.get, {}).then(value => {
      if (clients.get(id) !== connection) return;
      ready.add(id); acceptUIState(id, value); updateFocus(); ui(sendScope(id));
      if (id !== active) ui(runScene(id, workbenchOperations.activate, {active: false}));
      host.notify('collection', collectionState());
    }).catch(error => { if (!(error instanceof OperationError && ['NOT_READY', 'DISPOSED'].includes(error.code))) report(error); });
  });
}

async function snapshot(id: string, prepare = false): Promise<SceneUpdate> {
  return await runScene(id, prepare ? workbenchOperations.prepareSnapshot : workbenchOperations.snapshot, {});
}

function fitGrid(all = showAll): number | null {
  const count = all ? overview.scenes.length : Math.min(2, overview.scenes.length);
  const width = stage.clientWidth, height = stage.clientHeight;
  const minW = all ? 340 : 420, minH = all ? 250 : 320;
  const candidates = Array.from({length: count}, (_, i) => i + 1).filter(columns => {
    const rows = Math.ceil(count / columns);
    return (width - columns + 1) / columns >= minW && (height - rows + 1) / rows >= minH;
  });
  const score = (columns: number) => {
    const rows = Math.ceil(count / columns);
    const paneWidth = (width - columns + 1) / columns, paneHeight = (height - rows + 1) / rows;
    const aspect = Math.min(paneWidth / paneHeight, paneHeight / paneWidth);
    const waste = (columns * rows - count) / (columns * rows);
    return aspect - waste * 1.5;
  };
  if (!all) return candidates.includes(count) ? count : null;
  return candidates.sort((a, b) => score(b) - score(a))[0] ?? null;
}

function assignSlot(slotIndex: number, targetId: string): void {
  const otherIndex = slotIndex === 0 ? 1 : 0;
  if (compared[otherIndex] === targetId) {
    compared[otherIndex] = compared[slotIndex];
  }
  compared[slotIndex] = targetId;
  focus(targetId);
}

function layout(): void {
  for (const card of cards.values()) if (!card.hidden) {
    const bounds = card.getBoundingClientRect();
    card.style.setProperty('--park-width', `${bounds.width || stage.clientWidth}px`);
    card.style.setProperty('--park-height', `${bounds.height || stage.clientHeight}px`);
  }
  const canSplit = fitGrid(false) !== null;
  const canGrid = fitGrid(true) !== null;
  const columns = maximized ? null : (showAll ? fitGrid(true) : fitGrid(false));
  const nextMode = columns ? 'split' : 'single';
  mode = nextMode;
  const twoPane = mode === 'split' && !showAll && overview.scenes.length >= 2;
  const paged = overview.scenes.length > 2;
  shell.classList.toggle('collection-split', mode === 'split');
  shell.classList.toggle('collection-single', mode === 'single');
  shell.classList.toggle('collection-maximized', maximized);
  shell.classList.toggle('collection-paged', paged);
  shell.classList.toggle('collection-complete', fullComposition());

  sceneBar.hidden = overview.scenes.length < 2;
  gridModeBtn.hidden = !paged;
  singleModeBtn.setAttribute('aria-pressed', String(mode === 'single'));
  splitModeBtn.setAttribute('aria-pressed', String(twoPane));
  splitModeBtn.disabled = !canSplit;
  splitModeBtn.title = canSplit ? (maximized && !paged ? '还原分屏' : '双栏对比') : '窗口空间不足，无法双栏对比';
  gridModeBtn.setAttribute('aria-pressed', String(mode === 'split' && showAll));
  gridModeBtn.disabled = !showAll && !canGrid;
  gridModeBtn.title = gridModeBtn.disabled ? '窗口空间不足，请扩大窗口后平铺全部场景' : '平铺全部场景';

  splitSash.hidden = !twoPane;
  if (twoPane) {
    stage.style.gridTemplateColumns = `minmax(0, ${splitRatio}fr) minmax(0, ${1 - splitRatio}fr)`;
    stage.style.gridTemplateRows = 'minmax(0, 1fr)';
    splitSash.style.left = `${splitRatio * 100}%`;
    splitSash.setAttribute('aria-valuenow', String(Math.round(splitRatio * 100)));
  } else {
    const rows = mode === 'split' && showAll ? Math.ceil(overview.scenes.length / columns!) : 1;
    stage.style.gridTemplateColumns = `repeat(${columns ?? 1}, minmax(0, 1fr))`;
    stage.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  }

  for (const scene of overview.scenes) {
    const card = cards.get(scene.id)!;
    // Park, rather than destroy, inactive frames at their last viewport size.
    card.hidden = mode === 'single' ? scene.id !== active : !showAll && !compared.includes(scene.id);
    card.style.order = String(showAll ? overview.scenes.indexOf(scene) : Math.max(0, compared.indexOf(scene.id)));
    card.inert = card.hidden;
    if (!frames.has(scene.id)) {
      const cols = columns ?? 1;
      const rows = mode === 'split' && showAll ? Math.ceil(overview.scenes.length / cols) : 1;
      card.style.setProperty('--park-width', `${(stage.clientWidth - cols + 1) / cols}px`);
      card.style.setProperty('--park-height', `${(stage.clientHeight - rows + 1) / rows}px`);
    }
    const picker = panePickers.get(scene.id);
    const label = card.querySelector<HTMLElement>('.collection-scene-label');
    const usePicker = twoPane && paged;
    if (picker) {
      picker.hidden = !usePicker;
      if (picker.value !== scene.id) picker.value = scene.id;
    }
    if (label) label.hidden = usePicker;

    const expand = expandButtons.get(scene.id);
    if (expand) {
      expand.setAttribute('aria-label', `放大 ${scene.title}`);
      expand.title = '聚焦该场景';
    }
    mount(scene.id);
    if (ready.has(scene.id)) ui(sendScope(scene.id));
  }

  if (fullComposition() && parkedViewChanged) invalidateCollectionInk();
  if (fullComposition() && strokeLayout) {
    const current = captureLayout();
    if (current.width !== strokeLayout.width || current.height !== strokeLayout.height || current.columns !== strokeLayout.columns) {
      invalidateCollectionInk();
    }
  }
  markup.setEnabled(isGlobalInk());
  updateFocus();
  renderInkBadges();
  syncToolbar();
  host.notify('collection', collectionState());
}

function scheduleLayout(): void {
  if (layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; layout(); });
}

function updateFocus(): void {
  for (const [id, card] of cards) {
    card.classList.toggle('active', id === active);
    card.querySelector('.collection-scene-label')?.setAttribute('aria-pressed', String(id === active));
    const tab = tabs.get(id);
    if (tab) {
      tab.setAttribute('aria-selected', String(id === active));
      tab.tabIndex = id === active ? 0 : -1;
      tab.dataset.visible = String(!card.hidden);
    }
  }
  if (!sceneBar.hidden) tabs.get(active)?.scrollIntoView({block: 'nearest', inline: 'nearest'});
  const title = overview.scenes.find(scene => scene.id === active)?.title ?? '';
  dockScenePill.querySelector('span')!.textContent = title;
  originalDock.setAttribute('aria-label', `${title} 场景查看工具`);
  toolbar?.setAttribute('aria-label', `${title} 场景标注工具`);
  if (activated !== active) {
    if (activated) ui(runScene(activated, workbenchOperations.activate, {active: false}));
    activated = undefined;
    if (ready.has(active)) { activated = active; ui(runScene(active, workbenchOperations.activate, {active: true})); }
  }
}

function focus(id: string): void {
  if (!cards.has(id)) throw new OperationError('INVALID_ARGUMENT', 'Unknown collection scene', {field: 'sceneId', target: id});
  if (id === active) return;
  observeStates.set(active, {open: observeOpen, category: activeObserveCategory});
  exitAnnotation();
  if (!compared.includes(id)) {
    const slot = compared.indexOf(active);
    compared[slot >= 0 ? slot : 1] = id;
  }
  active = id; shareLinks = undefined;
  const state = observeStates.get(id);
  setObserveToolbar(state?.open ?? false, true);
  activeObserveCategory = null; setObserveCategory(state?.category ?? null);
  syncObserveMode();
  layout();
  host.notify('collection', collectionState());
}

async function setCollectionLayout(id: string | undefined, value: boolean, all?: boolean): Promise<void> {
  if (all === true && !value && fitGrid(true) === null) {
    throw new OperationError('CONFLICT', 'The window is too small to tile every scene');
  }
  if (id !== undefined) focus(id);
  if (annotationMode && ready.has(active)) ui(runScene(active, workbenchOperations.annotationClose, {}));
  exitAnnotation();
  maximized = value;
  if (all !== undefined) showAll = all;
  if (!value && !showAll && !compared.includes(active)) {
    compared[1] = active;
  }
  shareLinks = undefined;
  layout();
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await Promise.all([...ready].map(sceneId => runScene(sceneId, workbenchOperations.get, {})));
}

function acceptUIState(id: string, value: unknown): void {
  const state = value as WorkbenchState;
  annotationStates.set(id, state.annotation); viewStates.set(id, state.view);
  if (id === active) { applyAnnotationState(); syncObserveMode(); }
}

function receiveSceneEvent(id: string, event: OperationEvent): void {
  if (event.sceneId !== id) return;
  shareLinks = undefined;
  if (event.domain === 'ui') { if (event.data) acceptUIState(id, event.data); else ui(refreshSceneState(id)); }
  else if (event.domain === 'annotation') ui(refreshSceneState(id));
  else if (event.domain === 'view') {
    if (event.data) viewStates.set(id, event.data as ViewSnapshot);
    if (id === active) syncObserveMode();
  } else if (event.domain === 'view:invalidated') {
    if (!fullComposition()) {
      if (markup.hasStrokes || strokeHistory.length || strokeFuture.length || strokeBefore) parkedViewChanged = true;
    } else invalidateCollectionInk();
  } else if (event.domain === 'lifecycle') {
    const data = event.data as {ready?: boolean; disposed?: boolean; focus?: boolean; shortcut?: 'view' | 'image'; error?: string};
    if (data.ready) {
      ready.add(id); ui(sendScope(id)); ui(refreshSceneState(id));
      if (id === active) updateFocus(); else ui(runScene(id, workbenchOperations.activate, {active: false}));
    }
    if (data.focus) focus(id);
    if (data.shortcut && id === active) ui(copyLink(data.shortcut));
    if (data.error || data.disposed) {
      ready.delete(id); annotationStates.delete(id); viewStates.delete(id);
      if (activated === id) activated = undefined;
      if (data.error) notify(`${overview.scenes.find(scene => scene.id === id)?.title}：${data.error}`);
      clients.get(id)?.dispose();
    }
  }
  host.notify('collection:scene', {sceneId: id, revision: event.revision, domain: event.domain});
}

function collectionState(): CollectionState {
  return {
    activeSceneId: active, layout: captureLayout(), mode, maximized, allScenes: showAll,
    scenes: overview.scenes.map(scene => ({...scene, ready: ready.has(scene.id), parked: !!cards.get(scene.id)?.hidden})),
    strokes: markup.exportStrokes(), selection: selectedStroke ?? null,
    canUndo: !!strokeHistory.length, canRedo: !!strokeFuture.length,
  };
}

async function refreshLinks(origin?: string): Promise<ShareResponse> {
  const activeSceneId = active;
  markup.finishActive();
  const sceneUpdates: Record<string, SceneUpdate> = {};
  for (const scene of overview.scenes) sceneUpdates[scene.id] = await snapshot(scene.id, true);
  if (parkedViewChanged) invalidateCollectionInk();
  const composition = !fullComposition() && markup.hasStrokes && strokeLayout ? strokeLayout : captureLayout();
  const links = await shareCollection(token, activeSceneId, sceneUpdates, markup.exportStrokes(), composition, owner, origin);
  shareLinks = links; host.notify('share', {activeSceneId}); return links;
}

function showManualCopy(value: string): void {
  shareTitle.textContent = '手动复制';
  backHost.hidden = true;
  shareOptions.hidden = true;
  shareHostPicker.hidden = true;
  manualCopy.hidden = false;
  manualCopyValue.value = value;
  if (!shareDialog.open) shareDialog.showModal();
  manualCopyValue.focus();
  manualCopyValue.select();
}

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    shareDialog.close();
    notify('链接已复制');
  } catch {
    showManualCopy(value);
  }
}

async function copyLink(kind: 'view' | 'image'): Promise<CollectionCopyResult> {
  const sequence = ++copySequence;
  const pending = refreshLinks(shareLinks?.origin).then(links => kind === 'view' ? links.viewer_url : links.image_url);
  let writeResult: Promise<boolean> | undefined;
  if (window.isSecureContext && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      const item = new ClipboardItem({'text/plain': pending.then(value => new Blob([value], {type: 'text/plain'}))});
      writeResult = navigator.clipboard.write([item]).then(() => true, () => false);
    } catch { /* Fall back to plain text copy. */ }
  }
  const value = await pending;
  if (sequence !== copySequence) throw new OperationError('CANCELLED', 'A newer copy request superseded this one');
  let copied = writeResult ? await writeResult : false;
  if (!writeResult && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); copied = true; } catch { /* Fall back to manual copy sheet. */ }
  }
  if (sequence !== copySequence) throw new OperationError('CANCELLED', 'A newer copy request superseded this one');
  if (copied) notify('链接已复制');
  else showManualCopy(value);
  return {status: copied ? 'copied' : 'manual'};
}

function hostScopeLabel(candidate: HostCandidate): string {
  if (candidate.scope === 'configured') return '已配置地址';
  if (candidate.scope === 'current') return '当前访问地址';
  if (candidate.scope === 'private') return candidate.interface ? `局域网 · ${candidate.interface}` : '局域网地址';
  if (candidate.scope === 'global') return candidate.interface ? `公网 · ${candidate.interface}` : '公网地址';
  return '本机地址';
}

function setShareMode(view: 'main' | 'hosts'): void {
  manualCopy.hidden = true;
  shareOptions.hidden = view !== 'main';
  shareHostPicker.hidden = view !== 'hosts';
  backHost.hidden = view !== 'hosts';
  shareTitle.textContent = view === 'hosts' ? '链接地址' : '分享多场景';
  shareHostTrigger.setAttribute('aria-expanded', String(view === 'hosts'));
}

function renderShareHosts(links: ShareResponse): void {
  const multi = links.hosts.length > 1;
  shareHostTrigger.hidden = !multi;
  const current = links.hosts.find(item => item.origin === links.origin) ?? links.hosts[0];
  shareHostCurrent.textContent = current?.address ?? links.origin;
  shareHostList.replaceChildren();
  for (const item of links.hosts) {
    const row = document.createElement('button');
    row.type = 'button'; row.className = 'share-host-row'; row.setAttribute('role', 'radio');
    row.setAttribute('aria-checked', String(item.origin === links.origin));
    const meta = document.createElement('span');
    const scope = document.createElement('small'); scope.textContent = hostScopeLabel(item);
    const addr = document.createElement('code'); addr.textContent = item.address;
    meta.append(scope, addr);
    row.append(meta);
    const check = document.createElement('i'); check.dataset.lucide = 'check'; check.setAttribute('aria-hidden', 'true');
    row.append(check);
    row.addEventListener('click', async () => {
      try { showShare(await refreshLinks(item.origin)); }
      catch (error) { notify(error instanceof Error ? error.message : '无法切换分享地址'); }
    });
    shareHostList.append(row);
  }
  installIcons(shareHostList);
}

function showShare(links: ShareResponse): void {
  shareLinks = links;
  copyFull.hidden = !overview.owner || !links.full_text;
  renderShareHosts(links);
  setShareMode('main');
  if (!shareDialog.open) shareDialog.showModal();
}

shareHostTrigger.addEventListener('click', () => setShareMode('hosts'));
backHost.addEventListener('click', () => setShareMode('main'));
backShare.addEventListener('click', () => setShareMode('main'));
closeShare.addEventListener('click', () => shareDialog.close());
selectCopy.addEventListener('click', () => { manualCopyValue.focus(); manualCopyValue.select(); });
shareDialog.addEventListener('click', event => { if (event.target === shareDialog) shareDialog.close(); });
for (const button of shareDialog.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', async () => {
    if (!shareLinks) return;
    const kind = button.dataset.copy;
    const value = kind === 'view' ? shareLinks.viewer_url : kind === 'image' ? shareLinks.image_url : shareLinks.full_text;
    if (value) await copy(value);
  });
}

originalShare.addEventListener('click', async () => {
  originalShare.disabled = true; originalShare.classList.add('working');
  try { showShare(await refreshLinks()); }
  catch (error) { notify(error instanceof Error ? error.message : '无法分享场景'); }
  finally { originalShare.disabled = false; originalShare.classList.remove('working'); }
});

window.addEventListener('keydown', event => {
  const editing = event.target instanceof HTMLElement && !!event.target.closest('input,textarea,select,[contenteditable]');
  if (annotationMode && !shareDialog.open && !editing) {
    if (event.key === 'Escape') { event.preventDefault(); ui(closeAnnotation()); return; }
    if (annotationMode === 'screen') {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault(); ui(annotationHistory(event.shiftKey ? 'redo' : 'undo')); return;
      }
      const selection = annotationState().selection;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection) {
        event.preventDefault(); ui(removeAnnotation(selection.kind, selection.id)); return;
      }
    }
  }
  if (!editing && !shareDialog.open && !event.metaKey && !event.ctrlKey && !event.altKey && /^[1-9]$/.test(event.key) && overview) {
    const target = overview.scenes[Number(event.key) - 1];
    if (target) { event.preventDefault(); focus(target.id); return; }
  }
  const macOS = /Macintosh|Mac OS X/.test(navigator.userAgent);
  const modifier = macOS ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modifier || event.altKey || event.repeat || event.key.toLowerCase() !== 'c' || shareDialog.open) return;
  if (window.getSelection()?.toString() || event.composedPath().some(node => node instanceof HTMLElement &&
    (node.isContentEditable || node.matches('input, textarea, select, [role="textbox"]')))) return;
  event.preventDefault();
  ui(copyLink(event.shiftKey ? 'view' : 'image'));
});

for (const [selector, action] of [['#fit-view', 'fit'], ['#brush-tool', 'annotate']] as const) {
  originalDock.querySelector(selector)?.addEventListener('click', () =>
    action === 'annotate' ? (setObserveToolbar(false), ui(beginAnnotation())) : ui(runScene(active, viewOperations.fit, {})));
}

registerCollectionOperations(host, {
  state: collectionState, select: focus, layout: setCollectionLayout,
  uiState: () => ({observe: {open: observeOpen, category: activeObserveCategory}, annotation: annotationState(), view: viewStates.get(active) ?? null}),
  catalog: id => sceneClient(id).catalog(),
  execute: (id, operation, params) => sceneClient(id).execute(operation, params),
  snapshot, share: refreshLinks,
  copy: kind => {
    if (!navigator.userActivation?.isActive) throw new OperationError('USER_ACTIVATION_REQUIRED', 'Copy requires a user gesture; use share:create to retrieve links');
    return copyLink(kind);
  },
  observe: (open, category) => {
    if (open !== undefined) setObserveToolbar(open);
    if (category !== undefined && category !== activeObserveCategory) setObserveCategory(category);
  },
  annotationOpen: beginAnnotation, annotationClose: closeAnnotation, annotationGet: annotationState,
  annotationTool: setAnnotationTool, annotationColor: setAnnotationColor, annotationSelect: selectAnnotation,
  annotationEdit: editScreen, annotationRemove: removeAnnotation, annotationHistory,
  annotationFinish: finishAnnotation, annotationCancel: cancelAnnotation,
  annotationClosed: async (id, closed) => { const sceneId = active; await runScene(sceneId, annotationOperations.setClosed, {id, closed}); await refreshSceneState(sceneId); },
  screenCreate: value => {
    if (!fullComposition()) throw new OperationError('CONFLICT', 'Global ink requires all scenes tiled; use collection:set-layout with allScenes true');
    markup.finishActive();
    const strokes = markup.exportStrokes();
    if (strokes.length >= 64 || strokes.reduce((total, stroke) => total + stroke.points.length, value.points.length) > 4096) {
      throw new OperationError('CONFLICT', 'Collection screen annotation capacity reached');
    }
    rememberStrokes();
    const stroke = {...value, id: crypto.randomUUID()}; strokes.push(stroke); markup.load(strokes);
    strokeLayout = captureLayout(); selectedStroke = stroke.id; host.notify('annotation', annotationState()); return stroke;
  },
  screenClear: () => { markup.finishActive(); rememberStrokes(); selectedStroke = undefined; markup.clear(); host.notify('annotation', annotationState()); },
});

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  for (const client of clients.values()) client.dispose();
  disposePage(); host.dispose();
});

try {
  overview = takeInitialScene<CollectionOverview>() ?? await loadCollection(token, owner);
  strokeLayout = overview.layout ?? undefined;
  markup.load(overview.strokes ?? []);
  if (!overview.scenes.some(scene => scene.id === active)) active = overview.active_scene_id;
  compared = overview.scenes.slice(0, 2).map(scene => scene.id);
  if (!compared.includes(active)) compared[1] = active;
  // Two-scene collections open side-by-side for immediate comparison; 3+ scenes open focused at full width.
  maximized = overview.scenes.length > 2;
  document.title = `${overview.title} · Blind`;
  stage.setAttribute('aria-label', `${overview.title} 多场景视图`);

  for (const scene of overview.scenes) {
    const card = document.createElement('section');
    card.className = 'collection-card';
    card.dataset.scene = scene.id;
    card.setAttribute('aria-label', scene.title);
    card.id = `collection-scene-${scene.id}`;

    const head = document.createElement('div');
    head.className = 'collection-pane-head';
    const dot = document.createElement('i');
    dot.className = 'collection-pane-dot';
    dot.setAttribute('aria-hidden', 'true');
    head.append(dot);

    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'collection-scene-label';
    label.title = scene.title;
    const name = document.createElement('span');
    name.textContent = scene.title;
    label.append(name);
    label.addEventListener('click', () => focus(scene.id));
    label.addEventListener('focus', () => focus(scene.id));

    head.append(label);

    if (overview.scenes.length > 2) {
      const picker = document.createElement('select');
      picker.className = 'collection-pane-picker';
      picker.setAttribute('aria-label', `切换 ${scene.title} 窗格场景`);
      picker.hidden = true;
      for (const optionScene of overview.scenes) {
        const option = document.createElement('option');
        option.value = optionScene.id;
        option.textContent = optionScene.title;
        picker.append(option);
      }
      picker.value = scene.id;
      picker.addEventListener('change', () => {
        const slot = compared.indexOf(scene.id);
        if (slot >= 0) assignSlot(slot, picker.value);
      });
      head.append(picker);
      panePickers.set(scene.id, picker);
    }

    const spacer = document.createElement('span');
    spacer.className = 'collection-pane-spacer';
    head.append(spacer);

    if (overview.scenes.length > 1) {
      const expand = document.createElement('button');
      expand.type = 'button';
      expand.className = 'collection-scene-expand';
      expand.setAttribute('aria-controls', card.id);
      expand.innerHTML = '<i data-lucide="maximize-2"></i>';
      expand.addEventListener('click', () => ui(setCollectionLayout(scene.id, true, false)));
      head.append(expand);
      expandButtons.set(scene.id, expand);

      const tab = document.createElement('button');
      tab.type = 'button';
      tab.title = scene.title;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', card.id);
      const tabText = document.createElement('span');
      tabText.textContent = scene.title;
      tab.append(tabText);
      tab.addEventListener('click', () => focus(scene.id));
      tab.addEventListener('focus', () => focus(scene.id));
      sceneTabs.append(tab);
      tabs.set(scene.id, tab);
    }

    card.addEventListener('pointerdown', () => focus(scene.id));
    const viewport = document.createElement('div');
    viewport.className = 'collection-viewport';
    card.append(head, viewport);
    stage.append(card);
    cards.set(scene.id, card);
  }
  installIcons(stage);
  scheduleLayout();
  new ResizeObserver(() => { scheduleLayout(); renderInkBadges(); }).observe(stage);
  originalDock.hidden = false;
} catch (error) {
  notify(error instanceof Error ? error.message : '无法打开多场景');
}
