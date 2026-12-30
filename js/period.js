// ===== 经期预测模块 =====
// 设置存储在 localStorage（key: calendar-period-v1），与记事数据独立。
// 预测模型（可按需迭代）：
//   周期第 1 天 = 经期开始日，按"经期间隔天数"循环；
//   经期 = 第 1 ~ 经期天数；
//   排卵日 = 下次经期前 14 天（周期第 cycleDays-14 天）；
//   排卵期 = 排卵日前 4 天 ~ 后 1 天；
//   排卵期之前 = 卵泡期，之后 = 黄体期。
const Period = {
  KEY: 'calendar-period-v1',
  META_KEY: 'calendar-period-meta-v1',
  settings: { start: '', periodDays: 5, cycleDays: 28 },
  // 数据版本：与 Cloud 多端共享同步使用；dirty 表示有未同步到服务器的本地改动
  meta: { ver: '', ts: 0, dirty: false },

  init() {
    try {
      Object.assign(this.settings, JSON.parse(localStorage.getItem(this.KEY)) || {});
    } catch (e) { /* 忽略损坏数据 */ }
    this.meta = Store.readMeta(this.META_KEY);
  },

  set(start, periodDays, cycleDays) {
    this.settings = {
      start: start,
      periodDays: Math.min(10, Math.max(1, periodDays | 0)),
      cycleDays: Math.min(60, Math.max(20, cycleDays | 0))
    };
    this.save();
    this.bump();
  },

  clear() {
    this.settings.start = '';
    this.save();
    this.bump();
  },

  save() {
    localStorage.setItem(this.KEY, JSON.stringify(this.settings));
  },

  bump() {
    this.meta = Store.newMeta();
    this.meta.dirty = true; // 标记有未同步改动，推送成功后由 Cloud 清除
    localStorage.setItem(this.META_KEY, JSON.stringify(this.meta));
    Cloud.pushSoon();
  },

  // 采用服务器数据（远端 seq 前进且本地无未同步改动时由 Cloud 调用，
  // 置 dirty=false 表示与服务器一致，不再触发推送避免回环）
  adopt(data, ts) {
    if (!data || typeof data !== 'object') return;
    this.settings = {
      start: typeof data.start === 'string' ? data.start : '',
      periodDays: Math.min(10, Math.max(1, (data.periodDays | 0) || 5)),
      cycleDays: Math.min(60, Math.max(20, (data.cycleDays | 0) || 28))
    };
    this.meta = { ver: '', ts: ts, dirty: false };
    this.save();
    localStorage.setItem(this.META_KEY, JSON.stringify(this.meta));
  },

  // 返回 'jing' | 'luan' | 'pao' | 'huang' | null（未启用或日期早于开始日）
  phase(ds) {
    const st = this.settings;
    if (!st.start) return null;
    const diff = daysBetween(st.start, ds);
    if (diff < 0) return null;
    const day = diff % st.cycleDays + 1; // 周期内第几天（1 起）
    if (day <= st.periodDays) return 'jing';
    const od = st.cycleDays - 14;        // 排卵日
    const ovStart = Math.max(st.periodDays + 1, od - 4);
    const ovEnd = Math.min(st.cycleDays, od + 1);
    if (day >= ovStart && day <= ovEnd) return 'luan';
    return day < ovStart ? 'pao' : 'huang';
  },

  // 是否为排卵日当天（与排卵期 'luan' 区分：日历用更醒目的实底标记）
  ovulDay(ds) {
    const st = this.settings;
    if (!st.start) return false;
    const diff = daysBetween(st.start, ds);
    if (diff < 0) return false;
    return (diff % st.cycleDays + 1) === (st.cycleDays - 14);
  },

  // 预测摘要（设置弹层提示用）：下次经期 / 排卵日倒计时与日期、易孕期区间、今日阶段
  // 周期第 d 天（1 起）的日期 = start + (d-1) 天；排卵日 = 周期第 cycleDays-14 天
  upcoming() {
    const st = this.settings;
    if (!st.start) return null;
    const base = parseDs(st.start);
    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const diff = Math.round((todayMs - base) / 86400000);       // 今天距 start 的天数（可为负）
    if (diff < 0) return null;
    const dayNumOf = n => base + n * 86400000;                  // 周期第 n+1 天的日期时间戳
    const fmt = ms => {
      const d = new Date(ms);
      return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    };
    const k = Math.floor(diff / st.cycleDays) + 1;              // 当前所处周期轮次（下一次经期属于第 k 轮）
    const npN = k * st.cycleDays;                               // 下次经期 = 第 k 轮第 1 天
    let ovN = (k - 1) * st.cycleDays + (st.cycleDays - 14);     // 未来的排卵日（可能在本轮或下轮）
    while (ovN - 1 - diff < 0) ovN += st.cycleDays;             // 本轮排卵日已过 → 顺延到下一轮
    const od = st.cycleDays - 14;
    const ovStart = Math.max(st.periodDays + 1, od - 4);
    const ovEnd = Math.min(st.cycleDays, od + 1);
    return {
      periodIn: npN - 1 - diff,            // 距下次经期天数
      periodDate: fmt(dayNumOf(npN - 1)),
      ovulIn: ovN - 1 - diff,              // 距未来排卵日天数（>=0；当天为 0）
      ovulDate: fmt(dayNumOf(ovN - 1)),
      fertile: fmt(dayNumOf((k - 1) * st.cycleDays + ovStart - 1)) + ' ~ ' + fmt(dayNumOf((k - 1) * st.cycleDays + ovEnd - 1)),
      phase: this.phase(fmt(todayMs))
    };
  }
};

// 共享分区注册：经期设置（多端同一份，家人共用）；cal. 前缀 = 小家庭服务器命名空间
Cloud.register('cal.period', {
  read: () => ({ ver: Period.meta.ver, ts: Period.meta.ts, data: Period.settings }),
  write: (data, ts) => Period.adopt(data, ts),
  isDirty: () => Period.meta.dirty === true,
  setDirty: v => {
    Period.meta.dirty = !!v;
    localStorage.setItem(Period.META_KEY, JSON.stringify(Period.meta));
  },
  isEmpty: d => !d || !d.start
});

function parseDs(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

function daysBetween(a, b) {
  return Math.round((parseDs(b) - parseDs(a)) / 86400000);
}
