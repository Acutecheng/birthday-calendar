/* 生辰日历 · 界面逻辑 */
(function () {
  'use strict';

  var C = window.BirthdayCore;
  var STORAGE_KEY = 'shengchen.calendar.v1';
  var THEME_KEY = 'shengchen.calendar.theme.v1';
  var UI_KEY = 'shengchen.calendar.ui.v1';
  var THEME_PRESETS = {
    paper: 'linear-gradient(135deg, #f8f0e3 0%, #ecdfce 100%)',
    ivory: 'linear-gradient(135deg, #fdfbf6 0%, #efe7da 100%)',
    celadon: 'linear-gradient(135deg, #f0f6f3 0%, #dae8e2 100%)',
    lotus: 'linear-gradient(135deg, #fbf1ee 0%, #efd9d5 100%)',
    mist: 'linear-gradient(135deg, #f0f4fa 0%, #dce6f2 100%)',
    straw: 'linear-gradient(135deg, #f7f1e3 0%, #e7d9bf 100%)'
  };
  var DEFAULT_THEME = { bg: THEME_PRESETS.paper, photo: '' };
  var els = {};
  var toastTimer = null;

  var state = {
    records: [],
    seeded: false,
    view: { year: 0, month: 0 },
    selected: C.startOfDay(new Date()),
    filter: 'all',
    bookGroup: 'all',
    pickerYear: new Date().getFullYear(),
    form: { cal: 'solar', group: '家人', editingId: null },
    theme: { bg: DEFAULT_THEME.bg, photo: '' },
    collapsed: { upcoming: true, book: true }
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    cacheEls();
    var android = window.ShengchenAndroid;
    if (android && typeof android.getWindowInsets === 'function') {
      function applyWindowInsets() {
        var insets = JSON.parse(android.getWindowInsets());
        ['top', 'right', 'bottom', 'left'].forEach(function (edge, index) {
          document.documentElement.style.setProperty('--system-' + edge, insets[index] + 'px');
        });
      }
      window.addEventListener('shengchen-window-insets', applyWindowInsets);
      applyWindowInsets();
    }
    load();
    loadTheme();
    loadUI();
    applyTheme();
    state.view = {
      year: state.selected.getFullYear(),
      month: state.selected.getMonth() + 1
    };
    buildMonthSelect();
    bindBirthdayPicker();
    bind();
    applyCollapse();
    renderAll();
    var page = document.getElementById('calendar-page');
    page.dataset.ready = 'true';
    window.startupMinimum.then(function () {
      page.hidden = false;
      document.getElementById('startup').hidden = true;
    });
    initReminders();
  }

  function cacheEls() {
    [
      'grid', 'month-title', 'month-lunar', 'cal-summary',
      'sel-day', 'sel-month', 'sel-weekday', 'sel-lunar', 'sel-zodiac',
      'sel-festivals', 'sel-birthdays', 'sel-gap',
      'upcoming-list', 'upcoming-count',
      'book-list', 'book-count', 'book-filter', 'book-group-filter',
      'demo-note', 'demo-text',
      'record-dialog', 'record-form', 'dialog-title',
      'f-name', 'f-note', 's-year', 's-month', 's-day',
      'l-year', 'l-month', 'l-day',
      'solar-fields', 'lunar-fields', 'date-preview',
      'btn-toggle-year',
      'err-name', 'err-date', 'err-note',
      'btn-delete', 'btn-save', 'btn-month-title',
      'month-picker', 'pick-year', 'pick-months',
      'data-menu', 'btn-data', 'file-input', 'toast',
      'appearance-pop', 'btn-appearance', 'bg-swatches',
      'theme-bg-color', 'photo-input',
      'btn-photo-pick', 'btn-photo-remove', 'photo-preview', 'btn-theme-reset',
      'confirm-dialog', 'confirm-title', 'confirm-text', 'confirm-mark', 'confirm-note',
      'btn-confirm-cancel', 'btn-confirm-accept'
    ].forEach(function (id) {
      els[id] = document.getElementById(id);
    });
  }

  /* ---------------- 数据 ---------------- */

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { raw = null; }

    if (raw) {
      try {
        var data = JSON.parse(raw);
        if (data && Array.isArray(data.records)) {
          state.records = data.records
            .map(C.normalizeRecord)
            .filter(function (record) { return C.validateRecord(record).ok; });
          state.seeded = !!data.seeded;
          if (!state.seeded) {
            state.seeded = true;
            save();
          }
          return;
        }
      } catch (e) { /* 损坏时回到示例数据 */ }
    }
    seedDemo();
  }

  function seedDemo() {
    state.seeded = true;
    state.records = [
      C.normalizeRecord({
        name: '阿哲', calendar: 'solar', year: 1998, month: 10, day: 24,
        group: '朋友', note: '周六一起吃火锅', demo: true
      }),
      C.normalizeRecord({
        name: '林师妹', calendar: 'lunar', year: 2001, month: 9, day: 16,
        group: '朋友', note: '今年落在十月二十五', demo: true
      }),
      C.normalizeRecord({
        name: '妈妈', calendar: 'solar', year: 1968, month: 3, day: 8,
        group: '家人', note: '记得订一束康乃馨', demo: true
      }),
      C.normalizeRecord({
        name: '爸爸', calendar: 'lunar', year: 1965, month: 8, day: 15,
        group: '家人', note: '中秋前后，爱吃五仁', demo: true
      }),
      C.normalizeRecord({
        name: '小满', calendar: 'lunar', year: 2000, month: 4, day: 18,
        group: '朋友', note: '喜欢桂花糕', demo: true
      })
    ];
    save();
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        seeded: state.seeded,
        records: state.records
      }));
    } catch (e) {
      toast('本地保存失败，请先导出备份');
      return;
    }
    if (!syncBirthdayReminders()) toast('生日提醒同步失败，请重新打开应用');
  }

  /* ---------------- 生日提醒 ---------------- */

  function reminderBridge() {
    var bridge = window.ShengchenAndroid;
    return bridge && typeof bridge.getReminderSettings === 'function' ? bridge : null;
  }

  function syncBirthdayReminders() {
    var bridge = reminderBridge();
    if (!bridge) return true;
    try {
      var settings = JSON.parse(bridge.getReminderSettings());
      return bridge.syncReminders(JSON.stringify(C.birthdayReminders(state.records, settings, new Date())));
    } catch (e) {
      return false;
    }
  }

  function initReminders() {
    var bridge = reminderBridge();
    if (!bridge) return;
    var get = function (id) { return document.getElementById(id); };
    var button = get('btn-reminder-settings');
    var dialog = get('reminder-dialog');
    var enabled = get('reminder-enabled');
    var options = get('reminder-options');
    var days = get('reminder-days');
    var today = get('reminder-today');
    var status = get('reminder-permission');
    function refreshPermission(settings) {
      status.classList.toggle('hidden', settings.permission);
    }
    function sync() {
      if (!syncBirthdayReminders()) toast('生日提醒同步失败，请重新打开应用');
      if (dialog.open) refreshPermission(JSON.parse(bridge.getReminderSettings()));
    }
    button.classList.remove('hidden');
    button.addEventListener('click', function () {
      closeMenu();
      var settings = JSON.parse(bridge.getReminderSettings());
      enabled.checked = settings.enabled;
      options.disabled = !settings.enabled;
      days.value = settings.days;
      today.checked = settings.today;
      refreshPermission(settings);
      dialog.showModal();
    });
    enabled.addEventListener('change', function () { options.disabled = !enabled.checked; });
    get('btn-reminder-cancel').addEventListener('click', function () { dialog.close(); });
    get('btn-reminder-permission').addEventListener('click', function () { bridge.openReminderNotificationSettings(); });
    get('reminder-form').addEventListener('submit', function (event) {
      event.preventDefault();
      if (!bridge.setReminderSettings(enabled.checked, Number(days.value) || 0, today.checked) || !syncBirthdayReminders()) {
        toast('生日提醒保存失败，请重试');
        return;
      }
      dialog.close();
      toast('生日提醒设置已保存');
    });
    window.addEventListener('shengchen-reminder-status', sync);
    sync();
  }

  /* ---------------- 外观与背景 ---------------- */

  function isHex(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  }

  function isGradient(value) {
    return typeof value === 'string' && /^linear-gradient\(/i.test(value);
  }

  function isBackground(value) {
    return isHex(value) || isGradient(value);
  }

  function backgroundBase(value) {
    if (isHex(value)) return value.toLowerCase();
    var match = /#([0-9a-f]{6})/i.exec(String(value));
    return match ? '#' + match[1].toLowerCase() : '#f3eee4';
  }

  function isPhotoData(value) {
    return typeof value === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(value);
  }

  function loadTheme() {
    var raw = null;
    try { raw = localStorage.getItem(THEME_KEY); } catch (e) { raw = null; }
    if (!raw) return;
    try {
      var data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (isBackground(data.bg)) state.theme.bg = isHex(data.bg) ? data.bg.toLowerCase() : data.bg;
      if (isPhotoData(data.photo)) state.theme.photo = data.photo;
    } catch (e) { /* 外观损坏时回到默认 */ }
  }

  function hexToRgb(hex) {
    var match = /^#?([0-9a-f]{6})$/i.exec(String(hex));
    var n = match ? parseInt(match[1], 16) : 0xf3eee4;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function isDarkColor(hex) {
    var rgb = hexToRgb(hex);
    return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000 < 128;
  }

  function rgbToHex(rgb) {
    var to = function (value) {
      var text = Math.max(0, Math.min(255, Math.round(value))).toString(16);
      return text.length === 1 ? '0' + text : text;
    };
    return '#' + to(rgb.r) + to(rgb.g) + to(rgb.b);
  }

  function mixColor(from, to, ratio) {
    var a = hexToRgb(from);
    var b = hexToRgb(to);
    return rgbToHex({
      r: a.r + (b.r - a.r) * ratio,
      g: a.g + (b.g - a.g) * ratio,
      b: a.b + (b.b - a.b) * ratio
    });
  }

  function applyTheme() {
    var root = document.documentElement;
    var bg = state.theme.bg;
    var base = backgroundBase(bg);
    var noGlow = isGradient(bg) || base === '#000000' || base === '#ffffff';
    root.style.setProperty('--bg', bg);
    root.style.setProperty('--bg-glow-1', noGlow ? 'rgba(0,0,0,0)' : mixColor(base, '#ffffff', 0.65));
    root.style.setProperty('--bg-glow-2', noGlow ? 'rgba(0,0,0,0)' : mixColor(base, '#fff6e8', 0.5));
    root.style.removeProperty('--red');
    root.style.removeProperty('--red-deep');
    root.style.removeProperty('--red-soft');

    var body = document.body;
    body.classList.toggle('on-dark', isDarkColor(base));
    body.classList.toggle('has-background-photo', Boolean(state.theme.photo));
    if (state.theme.photo) {
      var rgb = hexToRgb(base);
      var veil = 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',.28)';
      body.style.backgroundImage = 'linear-gradient(' + veil + ',' + veil + '), url("' + state.theme.photo + '")';
      body.style.backgroundSize = 'cover';
      body.style.backgroundPosition = 'center';
      body.style.backgroundAttachment = 'fixed';
      body.style.backgroundColor = base;
    } else {
      body.style.backgroundImage = '';
      body.style.backgroundSize = '';
      body.style.backgroundPosition = '';
      body.style.backgroundAttachment = '';
      body.style.backgroundColor = '';
    }
    renderAppearanceControls();
  }

  function renderAppearanceControls() {
    els['theme-bg-color'].value = backgroundBase(state.theme.bg);

    els['bg-swatches'].querySelectorAll('[data-preset]').forEach(function (button) {
      var preset = THEME_PRESETS[button.dataset.preset];
      button.style.background = preset || '';
      button.classList.toggle('active', preset === state.theme.bg);
    });

    var hasPhoto = !!state.theme.photo;
    els['photo-preview'].classList.toggle('hidden', !hasPhoto);
    els['btn-photo-remove'].classList.toggle('hidden', !hasPhoto);
    els['photo-preview'].style.backgroundImage = hasPhoto ? 'url("' + state.theme.photo + '")' : '';
  }

  function saveTheme() {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(state.theme));
      return true;
    } catch (e) {
      toast('外观已应用，但保存失败（图片可能过大）');
      return false;
    }
  }

  function setTheme(patch, persist) {
    Object.keys(patch).forEach(function (key) {
      state.theme[key] = patch[key];
    });
    applyTheme();
    if (persist !== false) return saveTheme();
    return true;
  }

  function resetTheme() {
    state.theme = { bg: DEFAULT_THEME.bg, photo: '' };
    applyTheme();
    if (saveTheme()) toast('已恢复默认外观');
  }

  /* ---------------- 右侧卡片收纳 ---------------- */

  function loadUI() {
    var raw = null;
    try { raw = localStorage.getItem(UI_KEY); } catch (e) { raw = null; }
    if (!raw) return;
    try {
      var data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        state.collapsed.upcoming = !!data.upcoming;
        state.collapsed.book = !!data.book;
      }
    } catch (e) { /* 忽略损坏的界面状态 */ }
  }

  function saveUI() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(state.collapsed));
    } catch (e) { /* 收纳状态不值得打断用户 */ }
  }

  function applyCollapse() {
    [
      { key: 'upcoming', card: 'upcoming-card', body: 'upcoming-body', button: 'btn-collapse-upcoming', label: '即将到来' },
      { key: 'book', card: 'book-card', body: 'book-body', button: 'btn-collapse-book', label: '生日簿' }
    ].forEach(function (item) {
      var card = document.getElementById(item.card);
      var body = document.getElementById(item.body);
      var button = document.getElementById(item.button);
      if (!card || !body || !button) return;
      var compact = !!state.collapsed[item.key];
      card.classList.toggle('compact', compact);
      body.hidden = false;
      button.textContent = compact ? '展开全部' : '收起';
      button.setAttribute('aria-expanded', String(!compact));
      button.setAttribute('aria-label', (compact ? '展开全部' : '收起') + item.label);
    });
  }

  function toggleCollapse(key) {
    if (key !== 'upcoming' && key !== 'book') return;
    state.collapsed[key] = !state.collapsed[key];
    applyCollapse();
    saveUI();
  }

  function handlePhotoFile() {
    var file = els['photo-input'].files && els['photo-input'].files[0];
    if (!file) return;
    if (String(file.type).indexOf('image/') !== 0) {
      toast('请选择图片文件');
      els['photo-input'].value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast('图片请控制在 2MB 以内');
      els['photo-input'].value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var url = String(reader.result || '');
      if (!isPhotoData(url)) {
        toast('图片读取失败');
        return;
      }
      if (setTheme({ photo: url })) toast('背景图片已更新');
    };
    reader.onerror = function () { toast('图片读取失败'); };
    reader.readAsDataURL(file);
    els['photo-input'].value = '';
  }

  function findRecord(id) {
    for (var i = 0; i < state.records.length; i++) {
      if (state.records[i].id === id) return state.records[i];
    }
    return null;
  }

  /* ---------------- 渲染 ---------------- */

  function renderAll() {
    renderHeader();
    renderCalendar();
    renderDayCard();
    renderUpcoming();
    renderBook();
    renderDemoNote();
  }

  function renderHeader() {
    var year = state.view.year;
    var month = state.view.month;
    els['month-title'].textContent = year + '年 ' + month + '月';
    els['month-lunar'].textContent = C.monthLunarLabel(year, month);

    var todayCount = C.birthdaysOnDate(state.records, new Date()).length;
    var monthCount = countMonthBirthdays(year, month);
    var parts = [];
    if (todayCount) {
      parts.push('<span class="pulse"></span>今天 ' + todayCount + ' 个生日');
    }
    parts.push('本月 ' + monthCount + ' 个生日');
    els['cal-summary'].innerHTML = parts.join('<span class="sep">·</span>');
  }

  function countMonthBirthdays(year, month) {
    var total = 0;
    var dim = C.daysInSolarMonth(year, month);
    for (var day = 1; day <= dim; day++) {
      total += C.birthdaysOnDate(state.records, new Date(year, month - 1, day)).length;
    }
    return total;
  }

  function renderCalendar() {
    els['grid'].innerHTML = calendarMarkup(state.view.year, state.view.month);
  }

  function calendarMarkup(year, month) {
    var first = new Date(year, month - 1, 1);
    var offset = (first.getDay() + 6) % 7; // 周一为一周开始
    var start = C.addDays(first, -offset);
    var today = new Date();
    var html = '';

    for (var i = 0; i < 42; i++) {
      var date = C.addDays(start, i);
      var info = C.lunarInfo(date);
      var records = C.birthdaysOnDate(state.records, date);
      var inMonth = date.getMonth() + 1 === month;
      var isToday = C.sameDay(date, today);
      var isSelected = C.sameDay(date, state.selected);
      var weekend = date.getDay() === 0 || date.getDay() === 6;

      var classes = ['day'];
      if (!inMonth) classes.push('other-month');
      if (weekend) classes.push('weekend');
      if (isToday) classes.push('today');
      if (isSelected) classes.push('selected');

      var holiday = info.holiday;
      var holidayLabel = holiday && holiday.festival ? holiday.name : '';
      // 清明等节日与节气同一天：节气已占农历位置，标红即可，不再重复一行
      var jieqiIsFestival = false;
      if (holidayLabel && info.jieQi &&
          holidayLabel.replace(/节$/, '') === info.jieQi) {
        jieqiIsFestival = true;
        holidayLabel = '';
      }
      var festival = info.festivals[0] || '';
      if (festival && holidayLabel && festival === holidayLabel) festival = '';
      var lunarLabel = C.cellLunarLabel(info);
      var marks = records.slice(0, 1).map(function (record) {
        return '<span class="mark ' + record.calendar + '">' + esc(record.name) + '</span>';
      }).join('');
      if (records.length > 1) {
        marks += '<span class="mark more">+' + (records.length - 1) + '</span>';
      }

      html += '<button type="button" class="' + classes.join(' ') + '"' +
        ' data-date="' + C.toISO(date) + '"' +
        (holiday && holiday.festival ? ' data-festival="' + esc(holiday.name) + '"' : '') +
        ' role="gridcell" aria-selected="' + (isSelected ? 'true' : 'false') + '"' +
        ' tabindex="' + (isSelected ? '0' : '-1') + '"' +
        ' aria-label="' + esc(ariaLabel(date, info, records)) + '">' +
        '<span class="day-top"><span class="dnum">' + date.getDate() + '</span>' +
        (festival ? '<span class="fest">' + esc(festival) + '</span>' : '') +
        '</span>' +
        '<span class="lunar' + (info.jieQi ? ' is-jieqi' : '') +
          (jieqiIsFestival ? ' is-festival' : '') + '">' + esc(lunarLabel) + '</span>' +
        '<span class="holiday">' + esc(holidayLabel) + '</span>' +
        '<span class="marks">' + marks + '</span>' +
        '</button>';
    }

    return html;
  }

  function ariaLabel(date, info, records) {
    var parts = [
      date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日',
      C.WEEKDAY_FULL[date.getDay()],
      '农历' + info.full
    ];
    if (info.jieQi) parts.push('节气：' + info.jieQi);
    if (info.holiday && info.holiday.festival) parts.push('法定节日：' + info.holiday.name);
    if (records.length) {
      parts.push('生日：' + records.map(function (r) { return r.name; }).join('、'));
    }
    return parts.join('，');
  }

  function renderDayCard() {
    var date = state.selected;
    var info = C.lunarInfo(date);

    els['sel-day'].textContent = date.getDate();
    els['sel-month'].textContent = date.getFullYear() + '年' + (date.getMonth() + 1) + '月';
    els['sel-weekday'].textContent = C.WEEKDAY_FULL[date.getDay()];
    els['sel-lunar'].textContent = info.full;
    els['sel-zodiac'].textContent = info.zodiac + '年';

    var gap = C.daysBetween(C.startOfDay(new Date()), date);
    if (gap === 0) {
      els['sel-gap'].classList.add('hidden');
      els['sel-gap'].textContent = '';
    } else {
      els['sel-gap'].classList.remove('hidden');
      els['sel-gap'].textContent = '间隔 ' + Math.abs(gap) + ' 天 · ' + (gap > 0 ? '之后' : '之前');
    }

    var tags = info.festivals.slice();
    if (info.jieQi) tags.push(info.jieQi);
    var holidayTags = '';
    if (info.holiday && info.holiday.festival) {
      holidayTags = '<span class="tag holiday-off">' + esc(info.holiday.name) + ' · 法定节日</span>';
    }
    els['sel-festivals'].innerHTML = holidayTags + tags.map(function (tag) {
      return '<span class="tag">' + esc(tag) + '</span>';
    }).join('');

    var records = C.birthdaysOnDate(state.records, date);
    if (!records.length) {
      els['sel-birthdays'].innerHTML = '<p class="empty-day">这一天还没有生日记录。</p>';
    } else {
      els['sel-birthdays'].innerHTML = records.map(function (record) {
        var occurrence = C.nextOccurrence(record, date);
        var age = C.ageAt(record, occurrence);
        var meta = (record.calendar === 'lunar' ? '农历' : '阳历') + ' · ' +
          C.fullRecordDate(record) + (age !== null ? ' · 满 ' + age + ' 岁' : '');
        return '<div class="bday-item">' +
          '<span class="avatar ' + record.calendar + '">' + esc(record.name.slice(0, 1)) + '</span>' +
          '<div class="bday-info">' +
            '<div class="bday-name">' + esc(record.name) +
              '<span class="badge ' + record.calendar + '">' +
                (record.calendar === 'lunar' ? '农历' : '阳历') +
              '</span>' +
            '</div>' +
            '<div class="bday-meta">' + esc(meta) + '</div>' +
            (record.note ? '<div class="bday-note">' + esc(record.note) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="edit-mini" data-edit="' + record.id + '"' +
            ' title="编辑" aria-label="编辑 ' + esc(record.name) + '">' +
            '<svg class="icon"><use href="#i-edit"/></svg>' +
          '</button>' +
        '</div>';
      }).join('');
    }

  }

  function renderUpcoming() {
    var rows = C.upcoming(state.records, new Date(), 6);
    els['upcoming-count'].textContent = rows.length ? rows.length + ' 个' : '';

    if (!rows.length) {
      els['upcoming-list'].innerHTML = '<div class="empty-state">' +
        '<svg class="icon"><use href="#i-cake"/></svg>' +
        '<p>还没有生日记录。<br>添加后，这里会按日期提醒你。</p></div>';
      return;
    }

    els['upcoming-list'].innerHTML = rows.map(function (row) {
      var record = row.record;
      var occurrence = row.occurrence;
      var date = occurrence.date;
      var age = C.ageAt(record, occurrence);
      var dayText = row.days === 0 ? '<strong>今天</strong>' :
        row.days === 1 ? '明天' :
        row.days + '<small>天后</small>';
      var meta = (record.calendar === 'lunar' ? '农历' : '阳历') + ' ' +
        C.shortRecordDate(record) + ' · ' + C.WEEKDAY_FULL[date.getDay()] +
        (occurrence.fellBack ? ' · 闰月按平月' : '') +
        (occurrence.adjustedDay ? ' · 按廿九' : '');

      return '<button type="button" class="up-row" data-date="' + C.toISO(date) + '"' +
        ' title="查看 ' + esc(C.formatOccurrence(occurrence)) + '">' +
        '<span class="up-date"><span class="m">' + (date.getMonth() + 1) + '月</span>' +
          '<span class="d">' + C.pad2(date.getDate()) + '</span></span>' +
        '<span class="up-main">' +
          '<span class="up-name">' + esc(record.name) +
            '<span class="badge ' + record.calendar + '">' +
              (record.calendar === 'lunar' ? '农历' : '阳历') +
            '</span>' +
          '</span>' +
          '<span class="up-meta">' + esc(meta) + '</span>' +
        '</span>' +
        '<span class="up-days">' + dayText +
          (age !== null ? '<br><small>' + age + ' 岁</small>' : '') +
        '</span>' +
      '</button>';
    }).join('');
  }

  function renderBook() {
    var filtered = state.records.filter(function (record) {
      return (state.filter === 'all' || record.calendar === state.filter) &&
        (state.bookGroup === 'all' || record.group === state.bookGroup);
    });
    els['book-count'].textContent = filtered.length + ' 位';

    if (!filtered.length) {
      els['book-list'].innerHTML = '<div class="empty-state">' +
        '<svg class="icon"><use href="#i-calendar"/></svg>' +
        '<p>' + (state.records.length ? '这个分类下还没有生日。' : '生日簿还是空的。<br>记下第一个重要的人吧。') + '</p>' +
        (state.records.length ? '' : '<button type="button" data-add="1">添加第一个生日</button>') +
        '</div>';
      return;
    }

    var today = new Date();
    var rows = filtered.map(function (record) {
      return { record: record, occurrence: C.nextOccurrence(record, today) };
    }).filter(function (row) { return row.occurrence; });

    rows.sort(function (a, b) {
      return a.occurrence.date - b.occurrence.date;
    });

    els['book-list'].innerHTML = rows.map(function (row) {
      var record = row.record;
      var date = row.occurrence.date;
      var label = (record.calendar === 'lunar' ? '农历' : '阳历') + ' · ' + C.shortRecordDate(record);
      var sub = date.getFullYear() !== today.getFullYear() ? date.getFullYear() + '年' : '下次';

      return '<div class="book-row" data-date="' + C.toISO(date) + '">' +
        '<span class="book-dot ' + record.calendar + '"></span>' +
        '<div class="book-main">' +
          '<div class="book-name">' + esc(record.name) +
            (record.demo ? '<span class="badge">示例</span>' : '') +
          '</div>' +
          '<div class="book-meta">' + esc(label) +
            (record.note ? ' · ' + esc(record.note) : '') +
          '</div>' +
        '</div>' +
        '<div class="book-next">' + (date.getMonth() + 1) + '月' + date.getDate() + '日' +
          '<em>' + sub + '</em></div>' +
        '<button type="button" class="book-edit" data-edit="' + record.id + '"' +
          ' title="编辑" aria-label="编辑 ' + esc(record.name) + '">' +
          '<svg class="icon"><use href="#i-edit"/></svg>' +
        '</button>' +
      '</div>';
    }).join('');
  }

  function renderDemoNote() {
    var demos = state.records.filter(function (record) { return record.demo; });
    els['demo-note'].classList.toggle('hidden', demos.length === 0);
    if (demos.length) {
      els['demo-text'].textContent = '包含 ' + demos.length + ' 条示例生日，方便先看看效果。';
    }
  }

  /* ---------------- 交互 ---------------- */

  function selectDate(date, options) {
    state.selected = C.startOfDay(date);
    state.view = {
      year: state.selected.getFullYear(),
      month: state.selected.getMonth() + 1
    };
    renderHeader();
    renderCalendar();
    renderDayCard();
    if (options && options.focus) {
      var btn = els['grid'].querySelector('.day[data-date="' + C.toISO(state.selected) + '"]');
      if (btn) btn.focus();
    }
  }

  function gotoMonth(year, month) {
    var total = year * 12 + (month - 1);
    total = Math.max(1900 * 12, Math.min(2100 * 12 + 11, total));
    state.view = {
      year: Math.floor(total / 12),
      month: (total % 12) + 1
    };
    renderHeader();
    renderCalendar();
    closePicker();
  }

  function bind() {
    document.getElementById('btn-prev-year').addEventListener('click', function () {
      gotoMonth(state.view.year - 1, state.view.month);
    });
    document.getElementById('btn-prev-month').addEventListener('click', function () {
      gotoMonth(state.view.year, state.view.month - 1);
    });
    document.getElementById('btn-next-month').addEventListener('click', function () {
      gotoMonth(state.view.year, state.view.month + 1);
    });
    document.getElementById('btn-next-year').addEventListener('click', function () {
      gotoMonth(state.view.year + 1, state.view.month);
    });
    document.getElementById('btn-today').addEventListener('click', function () {
      selectDate(new Date());
    });

    els['btn-month-title'].addEventListener('click', function (event) {
      event.stopPropagation();
      togglePicker();
    });
    document.getElementById('pick-prev').addEventListener('click', function () {
      state.pickerYear = Math.max(1900, state.pickerYear - 1);
      renderPicker();
    });
    document.getElementById('pick-next').addEventListener('click', function () {
      state.pickerYear = Math.min(2100, state.pickerYear + 1);
      renderPicker();
    });
    els['pick-months'].addEventListener('click', function (event) {
      var btn = event.target.closest('[data-month]');
      if (!btn) return;
      gotoMonth(state.pickerYear, Number(btn.dataset.month));
    });

    els['btn-data'].addEventListener('click', function (event) {
      event.stopPropagation();
      toggleMenu();
    });
    document.getElementById('btn-export').addEventListener('click', exportData);
    document.getElementById('btn-import').addEventListener('click', function () {
      closeMenu();
      els['file-input'].click();
    });
    document.getElementById('btn-clear-all').addEventListener('click', clearAll);
    els['file-input'].addEventListener('change', function () {
      var file = els['file-input'].files && els['file-input'].files[0];
      if (file) importData(file);
      els['file-input'].value = '';
    });

    document.getElementById('btn-add').addEventListener('click', function () {
      openDialog(null, state.selected);
    });

    els['btn-appearance'].addEventListener('click', function (event) {
      event.stopPropagation();
      toggleAppearance();
    });
    els['bg-swatches'].addEventListener('click', function (event) {
      var button = event.target.closest('[data-preset]');
      if (button && THEME_PRESETS[button.dataset.preset]) {
        setTheme({ bg: THEME_PRESETS[button.dataset.preset] });
      }
    });
    els['theme-bg-color'].addEventListener('input', function () {
      if (isHex(this.value)) setTheme({ bg: this.value.toLowerCase() }, false);
    });
    els['theme-bg-color'].addEventListener('change', saveTheme);
    els['btn-photo-pick'].addEventListener('click', function () {
      els['photo-input'].click();
    });
    els['photo-input'].addEventListener('change', handlePhotoFile);
    els['btn-photo-remove'].addEventListener('click', function () {
      setTheme({ photo: '' });
      toast('已移除背景图片');
    });
    els['btn-theme-reset'].addEventListener('click', resetTheme);

    var lastDayClick = { key: '', at: 0, wasSelected: false };
    var lastAddOpen = { key: 0, at: 0 };

    function openAddForDate(date) {
      var key = date.getTime();
      var now = Date.now();
      if (lastAddOpen.key === key && now - lastAddOpen.at < 500) return;
      lastAddOpen = { key: key, at: now };
      openDialog(null, date);
    }

    els['grid'].addEventListener('click', function (event) {
      var btn = event.target.closest('.day');
      if (!btn) return;
      var date = parseISO(btn.dataset.date);
      var key = btn.dataset.date;
      var now = Date.now();
      var wasSelected = C.sameDay(state.selected, date);
      if (lastDayClick.key === key && now - lastDayClick.at < 450) {
        if (lastDayClick.wasSelected) openAddForDate(date);
        lastDayClick = { key: '', at: 0, wasSelected: false };
        return;
      }
      lastDayClick = { key: key, at: now, wasSelected: wasSelected };
      selectDate(date);
    });
    els['grid'].addEventListener('keydown', onGridKeydown);

    var track = els['grid'].parentElement;
    var viewport = track.parentElement;
    var swipe = null;
    var settling = false;
    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function translate(x) {
      return 'translate3d(' + x + 'px,0,0)';
    }

    function moveSwipe(drag, dx) {
      var direction = dx < 0 ? 1 : -1;
      var adjacent = new Date(drag.view.year, drag.view.month - 1 + direction, 1);
      var year = adjacent.getFullYear();
      var month = adjacent.getMonth() + 1;
      var available = year >= 1900 && year <= 2100;
      if (drag.direction !== direction) {
        drag.direction = direction;
        drag.target = available ? { year: year, month: month } : null;
        drag.preview.className = 'grid calendar-preview ' + (direction === 1 ? 'next' : 'previous');
        drag.preview.innerHTML = available ? calendarMarkup(year, month) : '';
        // The preview is visual only, including on WebViews without inert support.
        var selected = drag.preview.querySelector('[tabindex="0"]');
        if (selected) selected.tabIndex = -1;
      }
      drag.offset = Math.max(-drag.width, Math.min(drag.width, available ? dx : dx * 0.2));
      if (!reducedMotion.matches) track.style.transform = translate(drag.offset);
    }

    function finishSwipe(commit) {
      var drag = swipe;
      swipe = null;
      if (!drag || !drag.preview) return;
      var target = commit ? drag.target : null;
      var destination = target ? -drag.direction * drag.width : 0;
      function complete() {
        if (target && state.view === drag.view) gotoMonth(target.year, target.month);
        drag.preview.remove();
        track.style.transform = '';
        settling = false;
      }
      if (reducedMotion.matches || drag.offset === destination || !track.animate) {
        complete();
        return;
      }
      settling = true;
      track.animate([
        { transform: translate(drag.offset) },
        { transform: translate(destination) }
      ], { duration: 220, easing: 'ease-out' }).finished.then(complete, complete);
    }

    viewport.addEventListener('touchstart', function (event) {
      if (event.touches.length !== 1) {
        finishSwipe(false);
        return;
      }
      if (settling) return;
      var touch = event.touches[0];
      swipe = { start: touch, view: state.view, width: viewport.clientWidth, offset: 0 };
    }, { passive: true });
    viewport.addEventListener('touchmove', function (event) {
      if (!swipe || event.touches.length !== 1) return;
      var touch = event.touches[0];
      var dx = touch.clientX - swipe.start.clientX;
      var dy = touch.clientY - swipe.start.clientY;
      if (!swipe.preview) {
        if (Math.abs(dy) >= 10 && Math.abs(dx) < Math.abs(dy) * 1.5) {
          swipe = null;
          return;
        }
        if (Math.abs(dx) < 10) return;
        swipe.preview = document.createElement('div');
        swipe.preview.setAttribute('aria-hidden', 'true');
        swipe.preview.setAttribute('inert', '');
        track.appendChild(swipe.preview);
        lastDayClick = { key: '', at: 0, wasSelected: false };
      }
      moveSwipe(swipe, dx);
    }, { passive: true });
    viewport.addEventListener('touchcancel', function () {
      finishSwipe(false);
    }, { passive: true });
    viewport.addEventListener('touchend', function (event) {
      if (settling && event.cancelable) event.preventDefault();
      if (!swipe || !swipe.preview) {
        swipe = null;
        return;
      }
      if (event.cancelable) event.preventDefault();
      finishSwipe(Math.abs(swipe.offset) >= 48);
    }, { passive: false });

    document.getElementById('btn-collapse-upcoming').addEventListener('click', function () {
      toggleCollapse('upcoming');
    });
    document.getElementById('btn-collapse-book').addEventListener('click', function () {
      toggleCollapse('book');
    });

    els['upcoming-list'].addEventListener('click', function (event) {
      var row = event.target.closest('.up-row');
      if (row) selectDate(parseISO(row.dataset.date));
    });

    els['book-filter'].addEventListener('click', function (event) {
      var btn = event.target.closest('[data-filter]');
      if (!btn) return;
      state.filter = btn.dataset.filter;
      els['book-filter'].querySelectorAll('.chip').forEach(function (chip) {
        var active = chip.dataset.filter === state.filter;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderBook();
    });

    els['book-group-filter'].addEventListener('click', function (event) {
      var btn = event.target.closest('[data-group]');
      if (!btn) return;
      state.bookGroup = btn.dataset.group;
      els['book-group-filter'].querySelectorAll('.chip').forEach(function (chip) {
        var active = chip.dataset.group === state.bookGroup;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderBook();
    });

    els['book-list'].addEventListener('click', function (event) {
      var edit = event.target.closest('[data-edit]');
      if (edit) {
        var record = findRecord(edit.dataset.edit);
        if (record) openDialog(record);
        return;
      }
      var add = event.target.closest('[data-add]');
      if (add) {
        openDialog(null, state.selected);
        return;
      }
      var row = event.target.closest('.book-row[data-date]');
      if (row) selectDate(parseISO(row.dataset.date));
    });

    els['sel-birthdays'].addEventListener('click', function (event) {
      var edit = event.target.closest('[data-edit]');
      if (!edit) return;
      var record = findRecord(edit.dataset.edit);
      if (record) openDialog(record);
    });

    document.getElementById('btn-clear-demo').addEventListener('click', clearDemo);

    document.getElementById('btn-close').addEventListener('click', closeDialog);
    document.getElementById('btn-cancel').addEventListener('click', closeDialog);
    document.getElementById('btn-delete').addEventListener('click', deleteRecord);
    els['record-form'].addEventListener('submit', submitForm);
    document.getElementById('btn-toggle-year').addEventListener('click', toggleYear);

    els['record-dialog'].addEventListener('click', function (event) {
      if (event.target === els['record-dialog']) closeDialog();
    });
    els['record-dialog'].addEventListener('close', function () {
      document.body.style.overflow = '';
      state.form.editingId = null;
    });
    els['confirm-dialog'].addEventListener('click', function (event) {
      if (event.target === els['confirm-dialog']) els['confirm-dialog'].close('cancel');
    });

    document.getElementById('cal-seg').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-cal]');
      if (!btn) return;
      chooseCal(btn.dataset.cal);
    });

    document.getElementById('group-seg').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-group]');
      if (!btn) return;
      setGroup(btn.dataset.group);
    });

    ['s-year', 's-month', 's-day'].forEach(function (id) {
      els[id].addEventListener('change', function () {
        if (id === 's-year' || id === 's-month') buildSolarDays();
        updatePreview();
      });
    });
    ['l-year', 'l-month', 'l-day'].forEach(function (id) {
      els[id].addEventListener('change', function () {
        if (id === 'l-year') {
          buildLunarMonths();
          buildLunarDays();
        } else if (id === 'l-month') {
          buildLunarDays();
        }
        updatePreview();
      });
    });
    els['f-name'].addEventListener('input', function () {
      hideError('err-name');
    });
    els['f-note'].addEventListener('input', function () {
      hideError('err-note');
    });

    document.addEventListener('click', function (event) {
      if (!event.target.closest('#data-menu') && !event.target.closest('#btn-data')) closeMenu();
      if (!event.target.closest('#appearance-pop') && !event.target.closest('#btn-appearance')) closeAppearance();
      if (!event.target.closest('.month-picker-wrap')) closePicker();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        closeMenu();
        closeAppearance();
        closePicker();
      }
    });
  }

  function onGridKeydown(event) {
    var delta = null;
    if (event.key === 'ArrowLeft') delta = -1;
    else if (event.key === 'ArrowRight') delta = 1;
    else if (event.key === 'ArrowUp') delta = -7;
    else if (event.key === 'ArrowDown') delta = 7;
    else if (event.key === 'Home') delta = -((state.selected.getDay() + 6) % 7);
    else if (event.key === 'End') delta = 6 - ((state.selected.getDay() + 6) % 7);
    if (delta === null) return;
    event.preventDefault();
    selectDate(C.addDays(state.selected, delta), { focus: true });
  }

  function toggleMenu() {
    var open = els['data-menu'].classList.contains('hidden');
    closePicker();
    closeAppearance();
    els['data-menu'].classList.toggle('hidden', !open);
    els['btn-data'].setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function closeMenu() {
    els['data-menu'].classList.add('hidden');
    els['btn-data'].setAttribute('aria-expanded', 'false');
  }

  function toggleAppearance() {
    var open = els['appearance-pop'].classList.contains('hidden');
    closeMenu();
    closePicker();
    els['appearance-pop'].classList.toggle('hidden', !open);
    els['btn-appearance'].setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function closeAppearance() {
    els['appearance-pop'].classList.add('hidden');
    els['btn-appearance'].setAttribute('aria-expanded', 'false');
  }

  function togglePicker() {
    var open = els['month-picker'].classList.contains('hidden');
    closeMenu();
    closeAppearance();
    if (open) {
      state.pickerYear = state.view.year;
      renderPicker();
    }
    els['month-picker'].classList.toggle('hidden', !open);
    els['btn-month-title'].setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function closePicker() {
    els['month-picker'].classList.add('hidden');
    els['btn-month-title'].setAttribute('aria-expanded', 'false');
  }

  function renderPicker() {
    els['pick-year'].textContent = state.pickerYear;
    var html = '';
    for (var month = 1; month <= 12; month++) {
      var active = state.view.year === state.pickerYear && state.view.month === month;
      html += '<button type="button" class="picker-month' + (active ? ' active' : '') +
        '" data-month="' + month + '">' + month + '月</button>';
    }
    els['pick-months'].innerHTML = html;
  }

  /* ---------------- 弹窗表单 ---------------- */

  function bindBirthdayPicker() {
    var dialog = els['record-dialog'];
    var panel = document.getElementById('birth-picker');
    var title = document.getElementById('birth-picker-title');
    var options = document.getElementById('birth-picker-options');
    var active = null;
    var fields = ['s-month', 's-day', 'l-month', 'l-day'].map(function (id) {
      var select = els[id];
      var button = document.createElement('button');
      var month = id.endsWith('-month');
      var caption = month ? '选择月份' : '选择日期';
      button.type = 'button';
      button.className = 'birth-picker-trigger';
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-expanded', 'false');
      select.classList.add('hidden');
      select.before(button);
      select.parentElement.after(select);
      var field = { select: select, button: button, caption: caption };
      button.addEventListener('click', function () {
        if (active === field) {
          close(false);
          return;
        }
        close(false);
        active = field;
        button.setAttribute('aria-expanded', 'true');
        title.textContent = caption;
        options.classList.toggle('is-month', month);
        renderOptions();
        panel.classList.remove('hidden');
        panel.scrollIntoView({ block: 'nearest' });
        var selected = options.querySelector('[aria-pressed="true"]') || options.firstElementChild;
        if (selected) selected.focus({ preventScroll: true });
      });
      return field;
    });

    function close(restoreFocus) {
      if (!active) return;
      active.button.setAttribute('aria-expanded', 'false');
      panel.classList.add('hidden');
      var trigger = active.button;
      active = null;
      if (restoreFocus) trigger.focus();
    }

    function renderOptions() {
      options.textContent = '';
      Array.prototype.forEach.call(active.select.options, function (option) {
        var button = document.createElement('button');
        button.type = 'button';
        button.textContent = option.textContent;
        button.dataset.value = option.value;
        button.setAttribute('aria-pressed', String(option.selected));
        options.appendChild(button);
      });
    }

    options.addEventListener('click', function (event) {
      var button = event.target.closest('[data-value]');
      if (!button || !active) return;
      var select = active.select;
      select.value = button.dataset.value;
      close(true);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    document.getElementById('birth-picker-close').addEventListener('click', function () { close(true); });
    dialog.addEventListener('close', function () { close(false); });
    dialog.addEventListener('click', function (event) {
      if (!event.target.closest('.birth-picker, .birth-picker-trigger')) close(false);
    });
    dialog.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !active) return;
      event.preventDefault();
      close(true);
    });
    dialog.addEventListener('birthday-fields-updated', function () {
      fields.forEach(function (field) {
        var option = field.select.options[field.select.selectedIndex];
        var text = option ? option.textContent : field.caption;
        field.button.textContent = text;
        field.button.setAttribute('aria-label', field.caption + '，' + text);
      });
      if (active) renderOptions();
    });
  }

  function openDialog(record, date) {
    state.form.editingId = record ? record.id : null;
    clearErrors();
    els['f-name'].value = record ? record.name : '';
    els['f-note'].value = record ? record.note : '';
    setGroup(record ? record.group : '家人');

    if (record) {
      if (!record.year) {
        if (record.calendar === 'solar') {
          fillSolarFields(null, record.month, record.day);
          fillLunarFields(null, 1, 1);
          applyCalUI('solar');
        } else {
          fillLunarFields(null, record.leap ? -record.month : record.month, record.day);
          fillSolarFields(null, 1, 1);
          applyCalUI('lunar');
        }
      } else if (record.calendar === 'solar') {
        fillSolarFields(record.year, record.month, record.day);
        var info = C.lunarInfo(new Date(record.year, record.month - 1, record.day));
        fillLunarFields(info.year, info.month, info.day);
        applyCalUI('solar');
      } else {
        var monthValue = record.leap ? -record.month : record.month;
        fillLunarFields(record.year, monthValue, record.day);
        var solar = C.lunarToSolar(record.year, monthValue, record.day) || new Date();
        fillSolarFields(solar.getFullYear(), solar.getMonth() + 1, solar.getDate());
        applyCalUI('lunar');
      }
    } else {
      var base = date ? C.startOfDay(date) : state.selected;
      fillSolarFields(null, base.getMonth() + 1, base.getDate());
      var lunar = C.lunarInfo(base);
      fillLunarFields(null, lunar.month, lunar.day);
      applyCalUI('solar');
    }

    setYearVisible(record ? !!record.year : false, false);
    els['dialog-title'].textContent = record ? '编辑生日' : '添加生日';
    els['btn-delete'].classList.toggle('hidden', !record);
    els['btn-save'].textContent = record ? '保存修改' : '保存';
    updatePreview();

    document.body.style.overflow = 'hidden';
    if (!els['record-dialog'].open) els['record-dialog'].showModal();
    setTimeout(function () {
      els['f-name'].focus();
      if (record) els['f-name'].select();
    }, 30);
  }

  function closeDialog() {
    if (els['record-dialog'].open) els['record-dialog'].close();
    document.body.style.overflow = '';
  }

  function applyCalUI(cal) {
    state.form.cal = cal;
    document.querySelectorAll('#cal-seg [data-cal]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.cal === cal);
    });
    els['solar-fields'].classList.toggle('hidden', cal !== 'solar');
    els['lunar-fields'].classList.toggle('hidden', cal !== 'lunar');
  }

  function setYearVisible(show, focus) {
    els['solar-fields'].classList.toggle('show-year', show);
    els['lunar-fields'].classList.toggle('show-year', show);
    els['btn-toggle-year'].textContent = show ? '－ 移除年份' : '＋ 添加年份';
    els['btn-toggle-year'].setAttribute('aria-expanded', show ? 'true' : 'false');
    if (!show) {
      els['s-year'].value = '';
      els['l-year'].value = '';
      buildSolarDays();
      buildLunarMonths();
      buildLunarDays();
    } else if (focus) {
      var target = state.form.cal === 'lunar' ? els['l-year'] : els['s-year'];
      setTimeout(function () { target.focus(); }, 30);
    }
    updatePreview();
  }

  function toggleYear() {
    setYearVisible(!els['solar-fields'].classList.contains('show-year'), true);
  }

  function chooseCal(cal) {
    if (cal === state.form.cal) return;
    applyCalUI(cal);
    if (cal === 'lunar') {
      var y = Number(els['s-year'].value);
      var m = Number(els['s-month'].value);
      var d = Number(els['s-day'].value);
      if (isValidSolar(y, m, d)) {
        var info = C.lunarInfo(new Date(y, m - 1, d));
        fillLunarFields(info.year, info.month, info.day);
      } else {
        els['l-year'].value = '';
        buildLunarMonths();
        buildLunarDays();
      }
    } else {
      if (els['l-year'].value.trim() === '') {
        els['s-year'].value = '';
        buildSolarDays();
      } else {
        var solar = C.lunarToSolar(
          Number(els['l-year'].value),
          Number(els['l-month'].value),
          Number(els['l-day'].value)
        );
        if (solar) fillSolarFields(solar.getFullYear(), solar.getMonth() + 1, solar.getDate());
      }
    }
    updatePreview();
  }

  function setGroup(group) {
    state.form.group = group;
    document.querySelectorAll('#group-seg [data-group]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.group === group);
    });
  }

  function buildMonthSelect() {
    var html = '';
    for (var month = 1; month <= 12; month++) {
      html += '<option value="' + month + '">' + month + '月</option>';
    }
    els['s-month'].innerHTML = html;
  }

  function fillSolarFields(year, month, day) {
    els['s-year'].value = (year === null || year === undefined || year === '') ? '' : String(year);
    els['s-month'].value = String(month);
    buildSolarDays();
    var dim = C.daysInSolarMonth(year || 2000, month);
    els['s-day'].value = String(Math.min(day, dim));
  }

  function buildSolarDays() {
    var year = Number(els['s-year'].value) || 2000;
    var month = Number(els['s-month'].value) || 1;
    var dim = C.daysInSolarMonth(year, month);
    var previous = Number(els['s-day'].value) || 1;
    var html = '';
    for (var day = 1; day <= dim; day++) {
      html += '<option value="' + day + '">' + day + '</option>';
    }
    els['s-day'].innerHTML = html;
    els['s-day'].value = String(Math.min(previous, dim));
  }

  function fillLunarFields(year, monthValue, day) {
    els['l-year'].value = (year === null || year === undefined || year === '') ? '' : String(year);
    buildLunarMonths(monthValue);
    buildLunarDays(day);
  }

  function buildLunarMonths(preferred) {
    var year = Number(els['l-year'].value);
    var months;
    if (Number.isInteger(year) && year >= 1900 && year <= 2100) {
      months = C.lunarMonthsForYear(year);
    } else {
      months = [];
      for (var m = 1; m <= 12; m++) {
        months.push({ value: m, label: C.MONTH_NAMES[m - 1] + '月' });
      }
    }
    var previous = preferred !== undefined ? Number(preferred) : Number(els['l-month'].value);
    var valid = months.some(function (item) { return item.value === previous; });
    var html = '';
    months.forEach(function (item) {
      html += '<option value="' + item.value + '">' + item.label + '</option>';
    });
    els['l-month'].innerHTML = html;
    els['l-month'].value = String(valid ? previous : months[0].value);
  }

  function buildLunarDays(preferred) {
    var year = Number(els['l-year'].value);
    var monthValue = Number(els['l-month'].value) || 1;
    var dim = (Number.isInteger(year) && year >= 1900 && year <= 2100)
      ? C.lunarDaysInMonth(year, monthValue)
      : 30;
    var previous = preferred !== undefined ? Number(preferred) : Number(els['l-day'].value);
    var html = '';
    for (var day = 1; day <= dim; day++) {
      html += '<option value="' + day + '">' + C.dayName(day) + '</option>';
    }
    els['l-day'].innerHTML = html;
    els['l-day'].value = String(Math.min(previous || 1, dim));
  }

  function isValidSolar(year, month, day) {
    return Number.isInteger(year) && year >= 1900 && year <= 2100 &&
      Number.isInteger(month) && month >= 1 && month <= 12 &&
      Number.isInteger(day) && day >= 1 && day <= C.daysInSolarMonth(year, month);
  }

  function updatePreview() {
    els['record-dialog'].dispatchEvent(new Event('birthday-fields-updated'));
    var preview = els['date-preview'];
    if (state.form.cal === 'solar') {
      var yRaw = els['s-year'].value.trim();
      var y = yRaw === '' ? null : Number(yRaw);
      var m = Number(els['s-month'].value);
      var d = Number(els['s-day'].value);
      var maxDay = C.daysInSolarMonth(y || 2000, m);
      if (!Number.isInteger(m) || m < 1 || m > 12 ||
          !Number.isInteger(d) || d < 1 || d > maxDay) {
        preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>请选择有效的公历日期。</span>';
        return;
      }
      if (y === null) {
        preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>每年 <strong>' +
          m + '月' + d + '日</strong>' +
          (m === 2 && d === 29 ? ' · 平年按 2 月 28 日' : '') +
          ' · 未填出生年份，农历日期随年份变化。</span>';
        return;
      }
      var date = new Date(y, m - 1, d);
      var info = C.lunarInfo(date);
      preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>对应农历：<strong>' +
        esc(info.full) + '</strong> · ' + C.WEEKDAY_FULL[date.getDay()] + '</span>';
    } else {
      var lyRaw = els['l-year'].value.trim();
      var lunarYear = lyRaw === '' ? null : Number(lyRaw);
      var monthValue = Number(els['l-month'].value);
      var lunarDay = Number(els['l-day'].value);
      if (!Number.isInteger(monthValue) || Math.abs(monthValue) < 1 || Math.abs(monthValue) > 12 ||
          (monthValue < 0 && lunarYear === null) || !Number.isInteger(lunarDay) || lunarDay < 1 || lunarDay > 30) {
        preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>请选择有效的农历日期。</span>';
        return;
      }
      if (lunarYear === null) {
        preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>每年农历 <strong>' +
          C.MONTH_NAMES[monthValue - 1] + '月' + C.dayName(lunarDay) + '</strong>' +
          (lunarDay === 30 ? ' · 小月按廿九' : '') +
          ' · 未填出生年份。</span>';
        return;
      }
      var solar = C.lunarToSolar(lunarYear, monthValue, lunarDay);
      if (!solar) {
        preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>这个农历日期不存在，请调整月份或日期。</span>';
        return;
      }
      preview.innerHTML = '<svg class="icon"><use href="#i-calendar"/></svg><span>对应公历：<strong>' +
        solar.getFullYear() + '年' + (solar.getMonth() + 1) + '月' + solar.getDate() + '日</strong> · ' +
        C.WEEKDAY_FULL[solar.getDay()] + '</span>';
    }
  }

  function readForm() {
    var record = {
      name: els['f-name'].value,
      note: els['f-note'].value,
      group: state.form.group,
      calendar: state.form.cal,
      leap: false
    };
    if (state.form.cal === 'solar') {
      record.year = els['s-year'].value.trim() === '' ? null : Number(els['s-year'].value);
      record.month = Number(els['s-month'].value);
      record.day = Number(els['s-day'].value);
    } else {
      var monthValue = Number(els['l-month'].value);
      record.year = els['l-year'].value.trim() === '' ? null : Number(els['l-year'].value);
      record.month = Math.abs(monthValue);
      record.day = Number(els['l-day'].value);
      record.leap = monthValue < 0;
    }
    return record;
  }

  function submitForm(event) {
    event.preventDefault();
    clearErrors();
    var input = readForm();
    var result = C.validateRecord(input);
    if (!result.ok) {
      if (result.errors.name) showError('err-name', result.errors.name);
      var dateErrors = [result.errors.year, result.errors.month, result.errors.day, result.errors.calendar]
        .filter(Boolean);
      if (dateErrors.length) showError('err-date', dateErrors.join('；'));
      if (result.errors.note) showError('err-note', result.errors.note);

      if (result.errors.name) els['f-name'].focus();
      else if (dateErrors.length) {
        (state.form.cal === 'lunar' ? els['l-year'] : els['s-year']).focus();
      }
      return;
    }

    var record = C.normalizeRecord(input);
    var editing = state.form.editingId;
    if (editing) {
      var original = findRecord(editing);
      if (original) {
        record.id = original.id;
        record.createdAt = original.createdAt;
        // 用户改过的示例记录视为自己的数据，不再被「清空示例」误删
        record.demo = false;
        state.records = state.records.map(function (item) {
          return item.id === original.id ? record : item;
        });
      } else {
        state.records.push(record);
      }
      toast('已更新「' + record.name + '」的生日');
    } else {
      state.records.push(record);
      toast('已记录「' + record.name + '」的生日');
    }

    save();
    closeDialog();

    var occurrence = C.nextOccurrence(record, new Date());
    if (occurrence) {
      state.selected = occurrence.date;
      state.view = {
        year: occurrence.date.getFullYear(),
        month: occurrence.date.getMonth() + 1
      };
    }
    renderAll();
  }

  function deleteRecord() {
    var record = findRecord(state.form.editingId);
    if (!record) return;
    confirmAsk({
      title: '删除生日记录',
      text: '确定删除「' + record.name + '」的生日记录？',
      note: '此操作无法撤销，如需保留可先导出备份。',
      accept: '删除'
    }).then(function (ok) {
      if (!ok) return;
      var target = findRecord(record.id);
      if (!target) return;
      state.records = state.records.filter(function (item) { return item.id !== target.id; });
      save();
      closeDialog();
      renderAll();
      toast('已删除「' + target.name + '」的生日');
    });
  }

  function clearErrors() {
    ['err-name', 'err-date', 'err-note'].forEach(hideError);
  }

  function hideError(id) {
    els[id].textContent = '';
    els[id].classList.remove('show');
  }

  function showError(id, message) {
    els[id].textContent = message;
    els[id].classList.add('show');
  }

  /* ---------------- 数据导入导出 ---------------- */

  function exportData() {
    closeMenu();
    var payload = {
      app: '生辰日历',
      version: 1,
      exportedAt: new Date().toISOString(),
      records: state.records
    };
    var json = JSON.stringify(payload, null, 2);
    var fileName = '生辰日历备份-' + C.toISO(new Date()) + '.json';
    if (window.ShengchenAndroid && typeof window.ShengchenAndroid.saveBackup === 'function') {
      window.ShengchenAndroid.saveBackup(fileName, json);
      return;
    }
    var blob = new Blob([json], {
      type: 'application/json;charset=utf-8'
    });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast('备份已导出');
  }

  function importData(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var list = Array.isArray(data) ? data : (data && data.records);
        if (!Array.isArray(list)) throw new Error('invalid');
        var added = 0;
        var skipped = 0;
        var existing = {};
        state.records.forEach(function (record) { existing[dedupeKey(record)] = true; });

        list.forEach(function (item) {
          var record = C.normalizeRecord(item);
          // 导入时重新生成 id，避免和现有记录或备份里的 id 冲突
          record.id = C.uid();
          if (!C.validateRecord(record).ok) { skipped++; return; }
          var key = dedupeKey(record);
          if (existing[key]) { skipped++; return; }
          existing[key] = true;
          state.records.push(record);
          added++;
        });

        state.seeded = true;
        save();
        renderAll();
        toast('导入 ' + added + ' 条，跳过 ' + skipped + ' 条');
      } catch (error) {
        toast('导入失败：文件不是有效的生辰日历备份');
      }
    };
    reader.readAsText(file);
  }

  function dedupeKey(record) {
    return [record.name, record.calendar, record.year, record.month, record.day, record.leap ? 1 : 0].join('|');
  }

  function clearAll() {
    closeMenu();
    if (!state.records.length) {
      toast('当前没有记录');
      return;
    }
    var count = state.records.length;
    confirmAsk({
      title: '清空全部记录',
      text: '将删除全部 ' + count + ' 条生日记录，且无法撤销。',
      note: '建议先导出备份再继续。',
      accept: '全部删除'
    }).then(function (ok) {
      if (!ok) return;
      state.records = [];
      save();
      renderAll();
      toast('已清空全部记录');
    });
  }

  function confirmAsk(options) {
    var dialog = els['confirm-dialog'];
    if (!dialog) return Promise.resolve(false);
    if (dialog.open) dialog.close('cancel');
    els['confirm-title'].textContent = options.title;
    els['confirm-text'].textContent = options.text;
    var note = els['confirm-note'];
    note.textContent = options.note || '';
    note.classList.toggle('hidden', !options.note);
    els['btn-confirm-accept'].textContent = options.accept || '确定';
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    setTimeout(function () { els['btn-confirm-cancel'].focus(); }, 20);
    return new Promise(function (resolve) {
      function settle(result) {
        dialog.removeEventListener('close', onClose);
        els['btn-confirm-accept'].removeEventListener('click', onAccept);
        els['btn-confirm-cancel'].removeEventListener('click', onCancel);
        document.body.style.overflow = els['record-dialog'].open ? 'hidden' : '';
        resolve(result);
      }
      function onClose() {
        settle(dialog.returnValue === 'accept');
      }
      function onAccept() {
        dialog.close('accept');
      }
      function onCancel() {
        dialog.close('cancel');
      }
      dialog.addEventListener('close', onClose);
      els['btn-confirm-accept'].addEventListener('click', onAccept);
      els['btn-confirm-cancel'].addEventListener('click', onCancel);
    });
  }

  function clearDemo() {
    state.records = state.records.filter(function (record) { return !record.demo; });
    save();
    renderAll();
    toast('已清空示例数据');
  }

  /* ---------------- 小工具 ---------------- */

  function parseISO(value) {
    var parts = value.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function toast(message) {
    clearTimeout(toastTimer);
    els['toast'].textContent = message;
    els['toast'].classList.add('show');
    toastTimer = setTimeout(function () {
      els['toast'].classList.remove('show');
    }, 2600);
  }
})();
