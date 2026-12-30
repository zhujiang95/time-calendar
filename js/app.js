// ===== 应用入口：状态管理、视图切换、缩放、导航、备份 =====

const main = document.getElementById('main');

const state = {
  view: 'year',        // year | month | week
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  weekAnchor: getMonday(new Date()),
  zoom: 100            // 年视图缩放百分比
};

const ZOOM_MIN = 50, ZOOM_MAX = 1000, ZOOM_STEP = 10;
const ZOOM_PRESETS = [50, 75, 100, 150, 200, 300, 400, 500, 750, 1000];

// 周期切换动画（2026-12-27 req8 跟手翻页；2026-12-30 按钮翻页换更柔和的缓动长滑入）：
// - 按钮/下拉翻页：navigate 记录方向，refresh 重渲染后按方向滑入+淡入（.42s 柔和缓动）
// - 触屏横滑：跟手翻页——touchmove 实时位移当前页并预渲染相邻周期贴边跟随，
//   松手按位移/速度判定提交（整屏滑出后换入已渲染邻页，无二次渲染无白屏）或回弹；
//   年视图内容超宽，横滑留给原生滚动（不切年，仅按钮/下拉翻年）；
//   动画/换页期间 navBusy 锁防重复触发；纵向滚动、双指缩放、弹窗点击不冲突
let lastNav = 0;
let navBusy = false; // 翻页动画或跟手过程中为 true：拦截新 navigate / 新手势

function playNavAnim() {
  if (!lastNav) return;
  const cls = lastNav > 0 ? 'anim-next' : 'anim-prev';
  lastNav = 0;
  navBusy = true;
  main.classList.remove('nav-anim', 'anim-next', 'anim-prev');
  void main.offsetWidth; // 强制 reflow：连续快速翻页也能重放动画
  main.classList.add('nav-anim', cls);
  setTimeout(() => { navBusy = false; }, 480); // 兜底：animationend 丢失时也能解锁
}

// 动画结束清理（恢复滚动条；只认容器自身动画，忽略子元素动画冒泡）
main.addEventListener('animationend', e => {
  if (e.target === main) {
    main.classList.remove('nav-anim', 'anim-next', 'anim-prev');
    navBusy = false;
  }
});

// ===== 跟手翻页引擎（触屏横滑，年/月/周通用；req8 小米日历式）=====
const SW_ENTER = 12; // 进入跟手的横向位移阈值 px
const SW_VEL = 0.5;  // 快速轻扫速度阈值 px/ms
let sw = null;             // 跟手会话
let swipeClickLock = false; // 跟手翻页后吞掉紧随的 click，防误开日期弹窗

// 与 navigate 同一套边界钳制；返回相邻周期的 state 增量或 null（越界不可翻）
function neighborState(dir) {
  if (state.view === 'year') {
    const y = state.year + dir;
    return (y >= YEAR_MIN && y <= YEAR_MAX) ? { year: y } : null;
  }
  if (state.view === 'month') {
    let m = state.month + dir, y = state.year;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    return (y >= YEAR_MIN && y <= YEAR_MAX) ? { year: y, month: m } : null;
  }
  const d = state.weekAnchor;
  const nd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * 7);
  return (nd.getFullYear() >= YEAR_MIN && nd.getFullYear() <= YEAR_MAX) ? { weekAnchor: nd } : null;
}

// 预渲染相邻周期到独立节点（临时借用 state，渲染完立即还原；不触碰当前 DOM）
function renderNeighbor(dir) {
  const ns = neighborState(dir);
  if (!ns) return null;
  const bak = { year: state.year, month: state.month, weekAnchor: state.weekAnchor };
  Object.assign(state, ns);
  const el = document.createElement('div');
  el.className = 'swipe-page';
  if (state.view === 'year') renderYear(el);
  else if (state.view === 'month') renderMonth(el);
  else renderWeek(el);
  Object.assign(state, bak);
  return el;
}

// 当前页跟手位移；邻页从对应侧贴边跟随；无邻页（越界）时位移减半示阻力
function swipeTransform(dx) {
  const w = main.clientWidth || 1;
  const d = sw.nextEl ? dx : dx / 3;
  if (sw.curEl) sw.curEl.style.transform = 'translateX(' + d + 'px)';
  if (sw.nextEl) sw.nextEl.style.transform =
    'translateX(' + (dx < 0 ? w + d : d - w) + 'px)';
  sw.dx = d;
}

function swipeStartOk(x, y) {
  if (navBusy || sw) return false;
  sw = { x0: x, y0: y, t0: Date.now(), dx: 0, dir: 0, follow: false, curEl: null, nextEl: null };
  return true;
}

function swipeMoveTo(x, y, e) {
  if (!sw) return;
  const dx = x - sw.x0, dy = y - sw.y0;
  if (!sw.follow) {
    if (Math.abs(dx) < SW_ENTER) return;
    if (Math.abs(dy) > Math.abs(dx)) { sw = null; return; } // 纵向意图 → 交还滚动
    if (state.view === 'year') { sw = null; return; } // 年视图内容超宽：横滑留给原生滚动，不切年
    sw.follow = true;
    sw.dir = dx < 0 ? 1 : -1;
    main.classList.add('swiping');
    sw.curEl = main.firstElementChild;
    if (sw.curEl) sw.curEl.classList.add('swipe-cur');
    sw.nextEl = renderNeighbor(sw.dir);
    if (sw.nextEl) main.appendChild(sw.nextEl);
  }
  swipeTransform(dx);
  if (e && e.cancelable) e.preventDefault(); // 跟手期间拦截滚动（move 监听非 passive）
}

function swipeFinish(x, y) {
  if (!sw) return;
  const s = sw;
  sw = null;
  if (!s.follow) return;
  const dt = Date.now() - s.t0;
  const vel = s.dx / Math.max(1, dt);
  const w = main.clientWidth || 1;
  // 提交条件：位移超过阈值（约 15% 宽，且不低于 70px）或快速轻扫
  const commit = s.nextEl &&
    (Math.abs(s.dx) > Math.max(70, w * 0.15) || Math.abs(vel) > SW_VEL);
  main.classList.remove('swiping');
  if (commit) {
    navBusy = true;
    swipeClickLock = true;
    const target = s.dir === 1 ? -w : w;
    if (s.curEl) {
      s.curEl.style.transition = 'transform .18s ease-out';
      s.curEl.style.transform = 'translateX(' + target + 'px)';
    }
    s.nextEl.style.transition = 'transform .18s ease-out';
    s.nextEl.style.transform = 'translateX(0)';
    setTimeout(() => swipeCommit(s.nextEl, s.dir), 190);
  } else {
    // 回弹：位移不足或速度不够，回到当前页
    swipeClickLock = Math.abs(s.dx) > SW_ENTER;
    const ease = 'transform .22s cubic-bezier(.25,.8,.35,1)';
    if (s.curEl) {
      s.curEl.style.transition = ease;
      s.curEl.style.transform = 'translateX(0)';
    }
    if (s.nextEl) {
      const back = s.dir === 1 ? w : -w;
      s.nextEl.style.transition = ease;
      s.nextEl.style.transform = 'translateX(' + back + 'px)';
      setTimeout(() => s.nextEl.remove(), 240);
    }
    setTimeout(() => {
      if (s.curEl) { s.curEl.style.transition = ''; s.curEl.classList.remove('swipe-cur'); }
    }, 240);
  }
}

// 提交换页：state 切到邻页、直接换入已渲染节点（不二次渲染，无闪烁无白屏）；
// 换页后保持选中状态与筛选（周期锚点即状态，筛选存 Store 不受翻页影响）
function swipeCommit(nextEl, dir) {
  const ns = neighborState(dir);
  if (ns) Object.assign(state, ns);
  main.classList.remove('nav-anim', 'anim-next', 'anim-prev');
  main.innerHTML = '';
  nextEl.classList.remove('swipe-page');
  nextEl.style.transform = '';
  main.appendChild(nextEl);
  main.scrollTop = 0;
  navBusy = false;
  updateTitle();
  applyZoom();
  localStorage.setItem('calendar-view-state', JSON.stringify({
    view: state.view, year: state.year, month: state.month, zoom: state.zoom
  }));
}

// 取消跟手（第二根手指落下/系统打断/外部刷新）：立即复位不留残影
function swipeAbort() {
  if (!sw) return;
  const s = sw;
  sw = null;
  main.classList.remove('swiping');
  if (s.curEl) { s.curEl.style.transform = ''; s.curEl.classList.remove('swipe-cur'); }
  if (s.nextEl) s.nextEl.remove();
}

// ===== 渲染调度 =====
function refresh() {
  if (sw && sw.follow) swipeAbort(); // 外部触发的刷新打断跟手：先复位再重渲染
  switch (state.view) {
    case 'year': renderYear(main); break;
    case 'month': renderMonth(main); break;
    case 'week': renderWeek(main); break;
  }
  playNavAnim();
  updateTitle();
  applyZoom(); // 切视图时同步缩放状态（月/周视图不缩放）
  localStorage.setItem('calendar-view-state', JSON.stringify({
    view: state.view, year: state.year, month: state.month, zoom: state.zoom
  }));
}

function updateTitle() {
  const t = document.getElementById('viewTitle');
  if (state.view === 'year') {
    t.textContent = `时光日历 ${state.year}`;
  } else if (state.view === 'month') {
    t.textContent = `${state.year}年${state.month}月`;
  } else {
    const end = new Date(state.weekAnchor.getFullYear(), state.weekAnchor.getMonth(), state.weekAnchor.getDate() + 6);
    t.textContent = `${state.weekAnchor.getMonth() + 1}月${state.weekAnchor.getDate()}日 - ${end.getMonth() + 1}月${end.getDate()}日`;
  }
  // 同步年份下拉框
  document.getElementById('yearSelect').value = state.year;
  // 数据版本号
  document.getElementById('dataVer').textContent = Store.meta.ver || '';
  // 缩放控件只在年视图下显示
  document.getElementById('zoomCtrl').style.display =
    state.view === 'year' ? 'inline-flex' : 'none';
}

function getMonday(dt) {
  const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const diff = (d.getDay() + 6) % 7; // 周一为起点
  d.setDate(d.getDate() - diff);
  return d;
}

function changeZoom(delta) {
  setZoom(state.zoom + delta);
}

function setZoom(z) {
  state.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  applyZoom();
  syncZoomSelect();
}

// 网页整体等比缩放：文字/角标/格子全部跟着放大，矢量渲染不模糊。
// 缩放作用在视图根元素上，滚动容器（#main）不缩放，滚动条保持贴视口底部
function applyZoom() {
  const view = main.firstElementChild;
  if (!view) return;
  if (state.view === 'year') {
    view.style.zoom = state.zoom / 100;
  } else {
    view.style.zoom = '';
  }
  syncZoomSelect();
}

// 缩放下拉框：含快捷档位，当前比例不在档位内时插入临时项
function syncZoomSelect() {
  const sel = document.getElementById('zoomPreset');
  if (!sel) return;
  sel.innerHTML = '';
  const list = ZOOM_PRESETS.slice();
  if (!list.includes(state.zoom)) list.push(state.zoom);
  list.sort((a, b) => a - b);
  for (const v of list) {
    sel.add(new Option(v + '%', v));
  }
  sel.value = String(state.zoom);
}

// ===== 事件绑定 =====
function bindEvents() {
  // 视图切换
  document.getElementById('viewSwitch').addEventListener('click', e => {
    const btn = e.target.closest('button[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    document.querySelectorAll('#viewSwitch button').forEach(b =>
      b.classList.toggle('active', b === btn));
    refresh();
  });

  // 前进 / 后退 / 今天
  document.getElementById('prevBtn').addEventListener('click', () => navigate(-1));
  document.getElementById('nextBtn').addEventListener('click', () => navigate(1));
  document.getElementById('todayBtn').addEventListener('click', () => {
    const now = new Date();
    state.year = now.getFullYear();
    state.month = now.getMonth() + 1;
    state.weekAnchor = getMonday(now);
    refresh();
  });

  // 年份下拉框：切换后各视图跟随
  document.getElementById('yearSelect').addEventListener('change', e => {
    const y = Number(e.target.value);
    if (y < YEAR_MIN || y > YEAR_MAX) return;
    state.year = y;
    if (state.view === 'week') {
      // 周视图：锚点跳到该年"今天对应月日"所在周（2/29 等不存在时自动顺延）
      const now = new Date();
      state.weekAnchor = getMonday(new Date(y, now.getMonth(), now.getDate()));
    }
    refresh();
  });

  // 缩放：± 微调 + 下拉快捷档位
  document.getElementById('zoomIn').addEventListener('click', () => changeZoom(ZOOM_STEP));
  document.getElementById('zoomOut').addEventListener('click', () => changeZoom(-ZOOM_STEP));
  document.getElementById('zoomPreset').addEventListener('change', e => {
    setZoom(Number(e.target.value));
  });

  // 年视图：Ctrl + 滚轮缩放
  main.addEventListener('wheel', e => {
    if (state.view !== 'year' || !e.ctrlKey) return;
    e.preventDefault();
    changeZoom(e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
  }, { passive: false });

  // 年视图：触屏双指捏合缩放（APK 触屏操作）
  let pinchDist = 0;
  const touchDist = t => {
    const dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
    return Math.hypot(dx, dy);
  };
  main.addEventListener('touchstart', e => {
    if (state.view === 'year' && e.touches.length === 2) {
      pinchDist = touchDist(e.touches);
    }
  }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (state.view !== 'year' || e.touches.length !== 2 || pinchDist <= 0) return;
    e.preventDefault(); // 阻止页面原生缩放/滚动干扰
    const d = touchDist(e.touches);
    const ratio = d / pinchDist;
    if (Math.abs(ratio - 1) > 0.05) {
      setZoom(Math.round(state.zoom * ratio / 5) * 5);
      pinchDist = d;
    }
  }, { passive: false });
  main.addEventListener('touchend', () => { pinchDist = 0; });

  // 左右滑动切换周期（跟手翻页 req8）：横向意图明确后进入跟手，松手按位移/速度提交或回弹；
  // 纵向滚动/双指缩放不冲突（纵向位移大或第二根手指落下即中止跟手）
  main.addEventListener('touchstart', e => {
    if (e.touches.length === 1) {
      swipeStartOk(e.touches[0].clientX, e.touches[0].clientY);
      return;
    }
    if (sw && sw.follow) swipeAbort(); // 双指（缩放）落下 → 中止跟手
    sw = null;
  }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (!sw || e.touches.length !== 1) return;
    swipeMoveTo(e.touches[0].clientX, e.touches[0].clientY, e);
  }, { passive: false });
  main.addEventListener('touchend', e => {
    if (!sw) return;
    const t = e.changedTouches[0];
    swipeFinish(t.clientX, t.clientY);
  }, { passive: true });
  main.addEventListener('touchcancel', () => {
    if (sw && sw.follow) swipeAbort();
    sw = null;
  });

  // 日期点击 → 弹窗；月头点击 → 跳转月视图
  main.addEventListener('click', e => {
    if (swipeClickLock) { swipeClickLock = false; return; } // 跟手翻页后的合成点击不触发弹窗
    const head = e.target.closest('.month-head');
    if (head) {
      state.view = 'month';
      state.month = Number(head.dataset.jump);
      syncViewSwitch();
      refresh();
      return;
    }
    const cell = e.target.closest('.day-cell[data-date], .week-col[data-date]');
    if (cell) openDayModal(cell.dataset.date);
  });

  // 备份导出 / 导入 / 打印 PDF
  document.getElementById('exportBtn').addEventListener('click',
    () => Store.export({ period: Period.settings, birthday: Birthday.list, anniversary: Anniversary.list })); // 备份含全部共享数据
  document.getElementById('printBtn').addEventListener('click', exportYearPdf);
  const fileInput = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (Store.import(reader.result)) {
        alert('导入成功');
        refresh();
      } else {
        alert('导入失败：文件格式不正确');
      }
    };
    reader.readAsText(file);
    fileInput.value = '';
  });
}

function navigate(dir) {
  if (navBusy) return; // 翻页动画/跟手过程中禁止重复触发
  if (state.view === 'year') {
    state.year = Math.min(YEAR_MAX, Math.max(YEAR_MIN, state.year + dir));
  } else if (state.view === 'month') {
    let m = state.month + dir, y = state.year;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    // 年份边界内钳制
    if (y >= YEAR_MIN && y <= YEAR_MAX) {
      state.year = y;
      state.month = m;
    }
  } else {
    const d = state.weekAnchor;
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * 7);
    // 周视图限制在可选年份范围内
    if (next.getFullYear() >= YEAR_MIN && next.getFullYear() <= YEAR_MAX) {
      state.weekAnchor = next;
    }
  }
  lastNav = dir; // 供 refresh 渲染后播放方向过渡动画
  refresh();
}

function syncViewSwitch() {
  document.querySelectorAll('#viewSwitch button').forEach(b =>
    b.classList.toggle('active', b.dataset.view === state.view));
}

// ===== 启动 =====
Store.init();
Cloud.onChange = refresh; // 多端共享：服务器任一分区数据更新时重渲染
Cloud.init();
Period.init();
Birthday.init();
Anniversary.init();
// 宿主小家庭环境（../../js/host.js 提供的 window.XJ）才显示「返回主页」按钮
if (typeof window.XJ !== 'undefined') {
  const homeBtn = document.getElementById('homeBtn');
  homeBtn.style.display = '';
  homeBtn.addEventListener('click', () => { location.href = '../../index.html'; });
}
bindModalEvents();
bindPhotoViewer();
bindPeriodModal();
bindBirthdayModal();
bindSyncModal();
bindEvents();

// 填充年份下拉框（2023-2123 固定 100 年），选项带干支年+生肖，如"2026（丙午年<马>）"
const yearSelect = document.getElementById('yearSelect');
for (let y = YEAR_MIN; y <= YEAR_MAX; y++) {
  const p = lunarYearParts(y);
  const text = p ? `${y}（${p.gz}年<${p.sx}>）` : String(y);
  yearSelect.add(new Option(text, y));
}

// 恢复上次浏览位置（不恢复周锚点，简单回到今天所在周期）
try {
  const saved = JSON.parse(localStorage.getItem('calendar-view-state'));
  if (saved) {
    state.view = saved.view || 'year';
    state.year = Math.min(YEAR_MAX, Math.max(YEAR_MIN, saved.year || state.year));
    state.month = saved.month || state.month;
    state.zoom = saved.zoom || 100;
  }
} catch (e) { /* 忽略损坏的本地状态 */ }

applyZoom();
syncViewSwitch();
refresh();
