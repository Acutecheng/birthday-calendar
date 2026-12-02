/*
 * 生辰日历 · 核心逻辑
 * 依赖 lunar-javascript（MIT，见 THIRD-PARTY-LICENSES/lunar-javascript.txt）
 * 浏览器中挂载为 window.BirthdayCore；Node 中可 require 用于测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./vendor/lunar.js'));
  } else {
    root.BirthdayCore = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (lib) {
  'use strict';

  var Solar = lib.Solar;
  var Lunar = lib.Lunar;
  var LunarYear = lib.LunarYear;
  var LunarMonth = lib.LunarMonth;

  if (!Solar || !Lunar || !LunarYear || !LunarMonth) {
    throw new Error('lunar-javascript 未正确加载');
  }

  var MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
  var DAY_NAMES = [
    '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'
  ];
  var WEEKDAY_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  var GROUPS = ['家人', '朋友'];
  // 公历节日只保留有纪念意义的，避免「世界住房日」「万圣节前夜」之类塞满日历
  var SOLAR_FESTIVALS = [
    '元旦节', '元旦', '情人节', '妇女节', '植树节', '劳动节', '青年节',
    '儿童节', '建党节', '建军节', '教师节', '国庆节', '平安夜', '圣诞节'
  ];
  // 法定节日按固定规则计算，不依赖官方调休表，因此任何年份都能显示
  var FIXED_FESTIVALS = {
    '1-1': '元旦节',
    '5-1': '劳动节',
    '10-1': '国庆节'
  };
  // 农历节日，键为「月-日」，闰月不重复计算
  var LUNAR_FESTIVALS = {
    '1-1': '春节',
    '5-5': '端午节',
    '8-15': '中秋节'
  };
  var QINGMING_FESTIVAL = '清明节';

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function toISO(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date, days) {
    var d = startOfDay(date);
    d.setDate(d.getDate() + days);
    return d;
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
  }

  function daysBetween(from, to) {
    return Math.round((startOfDay(to) - startOfDay(from)) / 86400000);
  }

  function daysInSolarMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  /** 处理 2 月 29 日等边界：平年按 2 月 28 日过生日 */
  function safeSolarDate(year, month, day) {
    var dim = daysInSolarMonth(year, month);
    if (month === 2 && day === 29 && dim === 28) {
      return new Date(year, 1, 28);
    }
    return new Date(year, month - 1, Math.min(day, dim));
  }

  function dayName(day) {
    return DAY_NAMES[day - 1] || String(day);
  }

  function unique(list) {
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || seen[item]) continue;
      seen[item] = true;
      out.push(item);
    }
    return out;
  }

  /** 某一天的公历、农历、节气、节日信息 */
  function lunarInfo(date) {
    var y = date.getFullYear();
    var m = date.getMonth() + 1;
    var d = date.getDate();
    var solar = Solar.fromYmd(y, m, d);
    var lunar = solar.getLunar();
    var festivals = [];
    try { festivals = festivals.concat(lunar.getFestivals() || []); } catch (e) { /* ignore */ }
    try {
      var solarFestivals = (solar.getFestivals() || []).filter(function (name) {
        return SOLAR_FESTIVALS.indexOf(name) !== -1;
      });
      festivals = festivals.concat(solarFestivals);
    } catch (e) { /* ignore */ }
    var jieQi = '';
    try { jieQi = lunar.getJieQi() || ''; } catch (e) { /* ignore */ }
    return {
      year: lunar.getYear(),
      month: lunar.getMonth(), // 闰月为负数
      day: lunar.getDay(),
      monthName: lunar.getMonthInChinese(),
      dayName: lunar.getDayInChinese(),
      yearGanzhi: lunar.getYearInGanZhi(),
      zodiac: lunar.getYearShengXiao(),
      festivals: unique(festivals),
      jieQi: jieQi,
      holiday: holidayInfo(date),
      full: lunar.getYearInGanZhi() + '年 ' + lunar.getMonthInChinese() + '月' + lunar.getDayInChinese()
    };
  }

  /** 某一天的法定节日信息：只认节日当天，不含调休与假期其它日期 */
  function festivalName(lunar, jieQi, solarMonth, solarDay) {
    // 清明是节气，按节气当天算，不按公历固定日
    if (solarMonth === 4 && jieQi === '清明') return QINGMING_FESTIVAL;
    var solarKey = solarMonth + '-' + solarDay;
    if (FIXED_FESTIVALS[solarKey]) return FIXED_FESTIVALS[solarKey];
    // 农历节日：闰月不算，只在正月中出现
    if (lunar && lunar.getMonth() > 0) {
      var lunarKey = lunar.getMonth() + '-' + lunar.getDay();
      if (LUNAR_FESTIVALS[lunarKey]) return LUNAR_FESTIVALS[lunarKey];
    }
    return '';
  }

  function holidayInfo(date) {
    var result = { name: '', festival: false };
    try {
      var solar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
      var lunar = solar.getLunar();
      var jieQi = '';
      try { jieQi = lunar.getJieQi() || ''; } catch (e) { /* ignore */ }
      result.name = festivalName(lunar, jieQi, date.getMonth() + 1, date.getDate());
      result.festival = !!result.name;
    } catch (e) { /* ignore */ }
    return result;
  }

  /** 月历格子里显示的农历／节气文字：节气优先替换农历日期 */
  function cellLunarLabel(info) {
    if (info.jieQi) return info.jieQi;
    return info.day === 1 ? info.monthName + '月' : info.dayName;
  }

  function lunarDaysInMonth(lunarYear, month) {
    try {
      var lm = LunarMonth.fromYm(lunarYear, month);
      return lm ? lm.getDayCount() : 30;
    } catch (e) {
      return 30;
    }
  }

  /** 某一农历年的月份列表，含闰月（value 为负数表示闰月） */
  function lunarMonthsForYear(lunarYear) {
    var leap = 0;
    try { leap = LunarYear.fromYear(lunarYear).getLeapMonth(); } catch (e) { leap = 0; }
    var months = [];
    for (var m = 1; m <= 12; m++) {
      months.push({ value: m, label: MONTH_NAMES[m - 1] + '月', leap: false });
      if (leap === m) {
        months.push({ value: -m, label: '闰' + MONTH_NAMES[m - 1] + '月', leap: true });
      }
    }
    return months;
  }

  /** 月视图标题里的农历月，例如「丙午年 · 九月」 */
  function monthLunarLabel(year, month) {
    var mid = new Date(year, month - 1, 15);
    var info = lunarInfo(mid);
    return info.yearGanzhi + '年 · ' + info.monthName + '月';
  }

  function shortRecordDate(record) {
    if (record.calendar === 'lunar') {
      return (record.leap ? '闰' : '') + MONTH_NAMES[record.month - 1] + '月' + dayName(record.day);
    }
    return record.month + '月' + record.day + '日';
  }

  function fullRecordDate(record) {
    if (record.calendar === 'lunar') {
      return (record.year ? record.year + '年 ' : '每年 ') +
        (record.leap ? '闰' : '') + MONTH_NAMES[record.month - 1] + '月' + dayName(record.day);
    }
    return (record.year ? record.year + '年' : '每年') + record.month + '月' + record.day + '日';
  }

  /** 农历生日在指定农历年的公历日期；闰月缺失时按平月，三十缺失时按廿九 */
  function lunarOccurrence(lunarYear, record) {
    var leapMonth = 0;
    try { leapMonth = LunarYear.fromYear(lunarYear).getLeapMonth(); } catch (e) { leapMonth = 0; }

    var month = record.month;
    var fellBack = false;
    if (record.leap) {
      if (leapMonth === record.month) {
        month = -record.month;
      } else {
        month = record.month;
        fellBack = true;
      }
    }

    var day = record.day;
    var dim = lunarDaysInMonth(lunarYear, month);
    if (day > dim) day = dim;

    var lunar;
    try {
      lunar = Lunar.fromYmd(lunarYear, month, day);
    } catch (e) {
      return null;
    }
    if (lunar.getMonth() !== month || lunar.getDay() !== day) return null;

    var solar = lunar.getSolar();
    return {
      date: new Date(solar.getYear(), solar.getMonth() - 1, solar.getDay()),
      kind: 'lunar',
      lunarYear: lunarYear,
      lunarMonth: month,
      lunarDay: day,
      fellBack: fellBack,
      adjustedDay: day !== record.day
    };
  }

  /** 农历日期转公历；无效日期返回 null */
  function lunarToSolar(lunarYear, month, day) {
    try {
      var lunar = Lunar.fromYmd(lunarYear, month, day);
      if (lunar.getMonth() !== month || lunar.getDay() !== day) return null;
      var solar = lunar.getSolar();
      return new Date(solar.getYear(), solar.getMonth() - 1, solar.getDay());
    } catch (e) {
      return null;
    }
  }

  /** 下一次生日（含今天） */
  function nextOccurrence(record, fromDate) {
    var from = startOfDay(fromDate || new Date());
    if (record.calendar === 'solar') {
      var date = safeSolarDate(from.getFullYear(), record.month, record.day);
      if (date < from) {
        date = safeSolarDate(from.getFullYear() + 1, record.month, record.day);
      }
      return {
        date: date,
        kind: 'solar',
        lunarYear: null,
        lunarMonth: null,
        lunarDay: null,
        fellBack: false,
        adjustedDay: false
      };
    }
    var fromLunar = lunarInfo(from);
    for (var ly = fromLunar.year; ly <= fromLunar.year + 2; ly++) {
      var occ = lunarOccurrence(ly, record);
      if (occ && occ.date >= from) return occ;
    }
    return null;
  }

  /** Generate a rolling schedule of local dates for Android. */
  function birthdayReminders(records, settings, fromDate) {
    if (!settings.enabled || (!settings.today && !settings.days)) return [];
    var start = startOfDay(fromDate);
    var end = addDays(start, 730);
    var lastBirthday = addDays(end, settings.days);
    var reminders = [];
    records.forEach(function (record) {
      if (record.demo) return;
      for (var occurrence = nextOccurrence(record, start);
           occurrence && occurrence.date <= lastBirthday;
           occurrence = nextOccurrence(record, addDays(occurrence.date, 1))) {
        var birthday = occurrence.date;
        function add(date, today) {
          if (date < start || date >= end) return;
          reminders.push({ date: toISO(date), name: record.name, id: record.id, today: today });
        }
        if (settings.days > 0) add(addDays(birthday, -settings.days), false);
        if (settings.today) add(birthday, true);
      }
    });
    return reminders;
  }

  /** 某一天过的所有生日 */
  function birthdaysOnDate(records, date) {
    var y = date.getFullYear();
    var m = date.getMonth() + 1;
    var d = date.getDate();
    var info = lunarInfo(date);
    var leapMonth = 0;
    try { leapMonth = LunarYear.fromYear(info.year).getLeapMonth(); } catch (e) { leapMonth = 0; }

    return records.filter(function (record) {
      if (record.calendar === 'solar') {
        if (record.month === m && record.day === d) return true;
        // 2 月 29 日在平年按 2 月 28 日过，日历上也要标出来
        return record.month === 2 && record.day === 29 &&
          m === 2 && d === 28 && daysInSolarMonth(y, 2) === 28;
      }
      if (record.month !== Math.abs(info.month)) return false;
      if (info.month < 0) {
        if (!record.leap) return false;
      } else if (record.leap && leapMonth === record.month) {
        // 今年有闰月，闰月生日不在平月里过
        return false;
      }
      if (info.day === record.day) return true;
      if (record.day === 30 && info.day === 29 && lunarDaysInMonth(info.year, info.month) === 29) {
        return true;
      }
      return false;
    }).sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name), 'zh');
    });
  }

  /** 即将到来的生日 */
  function upcoming(records, fromDate, limit) {
    var from = startOfDay(fromDate || new Date());
    var rows = records.map(function (record) {
      var occ = nextOccurrence(record, from);
      if (!occ) return null;
      return {
        record: record,
        occurrence: occ,
        days: daysBetween(from, occ.date)
      };
    }).filter(Boolean);
    rows.sort(function (a, b) {
      return a.occurrence.date - b.occurrence.date;
    });
    return rows.slice(0, limit || 6);
  }

  /** 到下一次生日时满多少岁 */
  function ageAt(record, occurrence) {
    if (!record.year || !occurrence) return null;
    var year = occurrence.kind === 'lunar' ? occurrence.lunarYear : occurrence.date.getFullYear();
    var age = year - record.year;
    if (age < 0 || age > 150) return null;
    return age;
  }

  /** 下一次生日的可读描述 */
  function formatOccurrence(occurrence) {
    if (!occurrence) return '';
    var date = occurrence.date;
    var text = date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日';
    if (occurrence.adjustedDay) text += '（按廿九）';
    if (occurrence.fellBack) text += '（闰月按平月）';
    return text;
  }

  function validateRecord(record) {
    var errors = {};
    var name = String(record.name || '').trim();
    if (!name) errors.name = '请填写姓名';
    else if (name.length > 20) errors.name = '姓名最多 20 个字';

    if (record.calendar !== 'solar' && record.calendar !== 'lunar') {
      errors.calendar = '请选择阳历或农历';
    }

    var rawYear = record.year;
    var year = (rawYear === null || rawYear === undefined || rawYear === '') ? null : Number(rawYear);
    var hasYear = year !== null;
    var yearValid = hasYear && Number.isInteger(year) && year >= 1900 && year <= 2100;
    var month = Number(record.month);
    var day = Number(record.day);
    if (hasYear && !yearValid) {
      errors.year = '年份需在 1900–2100 之间，或留空';
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      errors.month = '月份无效';
    }
    if (!errors.month) {
      if (record.calendar === 'lunar') {
        if (yearValid) {
          if (record.leap) {
            var leap = 0;
            try { leap = LunarYear.fromYear(year).getLeapMonth(); } catch (e) { leap = 0; }
            if (leap !== month) errors.month = '该年没有闰' + MONTH_NAMES[month - 1] + '月';
          }
          var dim = lunarDaysInMonth(year, record.leap ? -month : month);
          if (!Number.isInteger(day) || day < 1 || day > dim) {
            errors.day = '该月只有 ' + dim + ' 天';
          }
        } else if (!hasYear) {
          if (record.leap) errors.month = '填写年份后才能选择闰月';
          if (!Number.isInteger(day) || day < 1 || day > 30) {
            errors.day = '农历日期需在初一至三十之间';
          }
        }
      } else {
        // 没填年份时按闰年的 2 月校验，允许 2 月 29 日
        var solarDim = daysInSolarMonth(yearValid ? year : 2000, month);
        if (!Number.isInteger(day) || day < 1 || day > solarDim) {
          errors.day = '该月只有 ' + solarDim + ' 天';
        }
      }
    }
    if (record.note && String(record.note).length > 100) {
      errors.note = '备注最多 100 个字';
    }
    if (record.group && GROUPS.indexOf(record.group) === -1) {
      errors.group = '分组无效';
    }
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  function uid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return 'b-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function normalizeRecord(input) {
    input = input || {};
    var calendar = input.calendar === 'lunar' ? 'lunar' : 'solar';
    var rawYear = input.year;
    var year = (rawYear === null || rawYear === undefined || String(rawYear).trim() === '')
      ? null
      : Number(rawYear);
    return {
      id: input.id || uid(),
      name: String(input.name || '').trim(),
      calendar: calendar,
      year: year,
      month: Number(input.month),
      day: Number(input.day),
      leap: calendar === 'lunar' ? !!input.leap : false,
      note: String(input.note || '').trim(),
      group: GROUPS.indexOf(input.group) !== -1 ? input.group : '朋友',
      demo: !!input.demo,
      createdAt: input.createdAt || new Date().toISOString()
    };
  }

  return {
    MONTH_NAMES: MONTH_NAMES,
    DAY_NAMES: DAY_NAMES,
    WEEKDAY_FULL: WEEKDAY_FULL,
    GROUPS: GROUPS,
    pad2: pad2,
    toISO: toISO,
    startOfDay: startOfDay,
    addDays: addDays,
    sameDay: sameDay,
    daysBetween: daysBetween,
    daysInSolarMonth: daysInSolarMonth,
    safeSolarDate: safeSolarDate,
    dayName: dayName,
    lunarInfo: lunarInfo,
    holidayInfo: holidayInfo,
    cellLunarLabel: cellLunarLabel,
    lunarDaysInMonth: lunarDaysInMonth,
    lunarMonthsForYear: lunarMonthsForYear,
    monthLunarLabel: monthLunarLabel,
    shortRecordDate: shortRecordDate,
    fullRecordDate: fullRecordDate,
    lunarToSolar: lunarToSolar,
    nextOccurrence: nextOccurrence,
    birthdayReminders: birthdayReminders,
    birthdaysOnDate: birthdaysOnDate,
    upcoming: upcoming,
    ageAt: ageAt,
    formatOccurrence: formatOccurrence,
    validateRecord: validateRecord,
    normalizeRecord: normalizeRecord,
    uid: uid
  };
});
