'use strict';

const assert = require('assert');
const Core = require('../js/core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    console.error('  FAIL ' + name);
    console.error(err && err.stack || err);
    process.exitCode = 1;
  }
}

function rec(overrides) {
  return Core.normalizeRecord(Object.assign({
    name: '测试',
    calendar: 'solar',
    year: 1998,
    month: 10,
    day: 24
  }, overrides));
}

console.log('\n农历换算');
test('2024-02-10 是正月初一', () => {
  const info = Core.lunarInfo(new Date(2024, 1, 10));
  assert.strictEqual(info.year, 2024);
  assert.strictEqual(info.month, 1);
  assert.strictEqual(info.day, 1);
  assert.strictEqual(info.monthName, '正');
});

test('2026-10-21 是丙午年九月十二', () => {
  const info = Core.lunarInfo(new Date(2026, 9, 21));
  assert.strictEqual(info.yearGanzhi, '丙午');
  assert.strictEqual(info.month, 9);
  assert.strictEqual(info.day, 12);
});

test('闰月月份在列表中用负数表示', () => {
  const months = Core.lunarMonthsForYear(2023);
  const leap = months.find((m) => m.leap && m.value === -2);
  assert.ok(leap, '2023 年应有闰二月');
  assert.strictEqual(leap.label, '闰二月');
});

console.log('\n节气与法定节假日');
test('节气替换月历上的农历日期', () => {
  const info = Core.lunarInfo(new Date(2026, 11, 7));
  assert.strictEqual(info.jieQi, '大雪');
  assert.strictEqual(info.dayName, '廿九');
  assert.strictEqual(Core.cellLunarLabel(info), '大雪');
});
test('非节气日仍显示农历日期', () => {
  const info = Core.lunarInfo(new Date(2026, 11, 8));
  assert.strictEqual(info.jieQi, '');
  assert.strictEqual(Core.cellLunarLabel(info), info.dayName);
});
test('农历初一优先显示月份名', () => {
  const info = Core.lunarInfo(new Date(2026, 11, 9));
  assert.strictEqual(info.day, 1);
  assert.strictEqual(info.jieQi, '');
  assert.strictEqual(Core.cellLunarLabel(info), info.monthName + '月');
});
test('节日当天识别到国庆节', () => {
  const info = Core.holidayInfo(new Date(2026, 9, 1));
  assert.strictEqual(info.name, '国庆节');
  assert.strictEqual(info.festival, true);
});
test('假期中的其它日期不作为节日', () => {
  const info = Core.holidayInfo(new Date(2026, 9, 3));
  assert.strictEqual(info.name, '');
  assert.strictEqual(info.festival, false);
});
test('调休上班日不再标记', () => {
  const info = Core.holidayInfo(new Date(2026, 9, 10));
  assert.strictEqual(info.name, '');
  assert.strictEqual(info.festival, false);
});
test('每个法定节日只出现一天', () => {
  const names = ['元旦节', '春节', '清明节', '劳动节', '端午节', '中秋节', '国庆节'];
  names.forEach((name) => {
    let days = 0;
    for (let month = 1; month <= 12; month++) {
      for (let day = 1; day <= Core.daysInSolarMonth(2026, month); day++) {
        const info = Core.holidayInfo(new Date(2026, month - 1, day));
        if (info.name === name) days += 1;
      }
    }
    assert.strictEqual(days, 1, name + ' 应只在一天显示');
  });
});
test('2026 之后的年份同样显示节日', () => {
  [2027, 2028, 2035, 2050].forEach((year) => {
    const found = [];
    for (let month = 1; month <= 12; month++) {
      for (let day = 1; day <= Core.daysInSolarMonth(year, month); day++) {
        const info = Core.holidayInfo(new Date(year, month - 1, day));
        if (info.festival) found.push(info.name);
      }
    }
    assert.strictEqual(found.length, 7, year + ' 应显示 7 个节日');
  });
});
test('固定节日落在公历当天', () => {
  assert.strictEqual(Core.holidayInfo(new Date(2030, 0, 1)).name, '元旦节');
  assert.strictEqual(Core.holidayInfo(new Date(2030, 4, 1)).name, '劳动节');
  assert.strictEqual(Core.holidayInfo(new Date(2030, 9, 1)).name, '国庆节');
});
test('农历节日闰月不重复计算', () => {
  const leap = Core.lunarInfo(new Date(2023, 2, 22));
  assert.ok(leap.month < 0, '2023-03-22 应是闰二月');
  const info = Core.holidayInfo(new Date(2023, 2, 22));
  assert.strictEqual(info.festival, false);
});
test('普通周末不算法定节日', () => {
  const info = Core.holidayInfo(new Date(2026, 11, 12));
  assert.strictEqual(info.name, '');
  assert.strictEqual(info.festival, false);
});

console.log('\n生日提醒');
test('跨年提前提醒和当天提醒各安排一次', () => {
  const record = rec({ month: 1, day: 2 });
  const schedule = Core.birthdayReminders([record], { enabled: true, days: 3, today: true }, new Date(2026, 11, 29));
  assert.deepStrictEqual(schedule.slice(0, 2), [
    { date: '2026-12-30', name: record.name, id: record.id, today: false },
    { date: '2027-01-02', name: record.name, id: record.id, today: true }
  ]);
});
test('农历生日换算正确，示例不通知，0 天只发当天提醒', () => {
  const record = rec({ calendar: 'lunar', month: 9, day: 16 });
  const demo = rec({ demo: true });
  const schedule = Core.birthdayReminders([demo, record], { enabled: true, days: 0, today: true }, new Date(2026, 9, 21));
  assert.ok(schedule.length >= 2);
  assert.strictEqual(schedule[0].date, '2026-10-25');
  assert.ok(schedule.every(item => item.today && item.id === record.id));
});
test('提前提醒可单独开启，总开关关闭后清空', () => {
  const records = [rec({ month: 2, day: 29 })];
  const from = new Date(2026, 1, 20);
  const schedule = Core.birthdayReminders(records, { enabled: true, days: 5, today: false }, from);
  assert.strictEqual(schedule[0].date, '2026-02-23');
  assert.ok(schedule.every(item => !item.today));
  assert.deepStrictEqual(Core.birthdayReminders(records, { enabled: false, days: 5, today: true }, from), []);
});

console.log('\n下一次生日');
test('阳历 10-24，从 2026-10-21 算是 3 天后', () => {
  const occ = Core.nextOccurrence(rec({ month: 10, day: 24 }), new Date(2026, 9, 21));
  assert.strictEqual(Core.toISO(occ.date), '2026-10-24');
  assert.strictEqual(Core.daysBetween(new Date(2026, 9, 21), occ.date), 3);
});

test('阳历生日已过，顺延到明年', () => {
  const occ = Core.nextOccurrence(rec({ year: 1968, month: 3, day: 8 }), new Date(2026, 9, 21));
  assert.strictEqual(Core.toISO(occ.date), '2027-03-08');
});

test('农历 2001-09-16，2026 年落在 10-25', () => {
  const occ = Core.nextOccurrence(rec({
    calendar: 'lunar', year: 2001, month: 9, day: 16, leap: false
  }), new Date(2026, 9, 21));
  assert.strictEqual(Core.toISO(occ.date), '2026-10-25');
  assert.strictEqual(occ.lunarYear, 2026);
});

test('闰月生日在无闰月的年份按平月过', () => {
  const r = rec({ calendar: 'lunar', year: 2023, month: 2, day: 1, leap: true });
  const occ = Core.nextOccurrence(r, new Date(2026, 0, 1));
  assert.strictEqual(occ.fellBack, true);
  assert.strictEqual(occ.lunarMonth, 2);
  assert.strictEqual(occ.lunarYear, 2026);
});

test('闰月生日在有闰月的年份落在闰月', () => {
  const r = rec({ calendar: 'lunar', year: 2023, month: 2, day: 1, leap: true });
  const occ = Core.nextOccurrence(r, new Date(2023, 0, 1));
  assert.strictEqual(Core.toISO(occ.date), '2023-03-22');
  assert.strictEqual(occ.fellBack, false);
  assert.strictEqual(occ.lunarMonth, -2);
});

test('2 月 29 日在平年按 2 月 28 日过', () => {
  const occ = Core.nextOccurrence(rec({ year: 2000, month: 2, day: 29 }), new Date(2026, 1, 1));
  assert.strictEqual(Core.toISO(occ.date), '2026-02-28');
});

test('2 月 29 日在平年的日历上也标在 2 月 28 日', () => {
  const r = rec({ year: 2000, month: 2, day: 29 });
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2026, 1, 28)).length, 1);
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2026, 1, 27)).length, 0);
});

test('农历三十在小月按廿九过', () => {
  // 2026 年农历八月只有 29 天
  const r = rec({ calendar: 'lunar', year: 1990, month: 8, day: 30, leap: false });
  const occ = Core.nextOccurrence(r, new Date(2026, 8, 1));
  assert.strictEqual(occ.adjustedDay, true);
  assert.strictEqual(occ.lunarDay, 29);
  assert.strictEqual(occ.lunarMonth, 8);
});

console.log('\n按日匹配');
test('2026-10-25 能匹配农历九月十六的生日', () => {
  const r = rec({ name: '林师妹', calendar: 'lunar', year: 2001, month: 9, day: 16 });
  const found = Core.birthdaysOnDate([r], new Date(2026, 9, 25));
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0].name, '林师妹');
});

test('2026-10-24 能匹配阳历 10-24 的生日', () => {
  const r = rec({ name: '阿哲', month: 10, day: 24 });
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2026, 9, 24)).length, 1);
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2026, 9, 23)).length, 0);
});

test('闰月生日在有闰月的年份不会在平月重复出现', () => {
  const r = rec({ calendar: 'lunar', year: 2023, month: 2, day: 1, leap: true });
  // 2023 年闰二月初一 = 2023-03-22；平年二月初一 = 2023-02-20
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2023, 2, 22)).length, 1);
  assert.strictEqual(Core.birthdaysOnDate([r], new Date(2023, 1, 20)).length, 0);
});

test('即将到来按日期排序并计算天数', () => {
  const records = [
    rec({ name: 'A', month: 11, day: 2 }),
    rec({ name: 'B', calendar: 'lunar', year: 2001, month: 9, day: 16 }),
    rec({ name: 'C', month: 10, day: 24 })
  ];
  const rows = Core.upcoming(records, new Date(2026, 9, 21), 6);
  assert.strictEqual(rows[0].record.name, 'C');
  assert.strictEqual(rows[1].record.name, 'B');
  assert.strictEqual(rows[0].days, 3);
  assert.strictEqual(rows[1].days, 4);
});

console.log('\n校验');
test('拒绝不存在的闰月', () => {
  const r = rec({ calendar: 'lunar', year: 2026, month: 2, day: 1, leap: true });
  const result = Core.validateRecord(r);
  assert.strictEqual(result.ok, false);
  assert.ok(result.errors.month);
});

test('拒绝 2 月 30 日', () => {
  const r = rec({ year: 2025, month: 2, day: 30 });
  const result = Core.validateRecord(r);
  assert.strictEqual(result.ok, false);
  assert.ok(result.errors.day);
});

test('接受合法的农历日期', () => {
  const r = rec({ calendar: 'lunar', year: 2023, month: 2, day: 1, leap: true });
  const result = Core.validateRecord(r);
  assert.strictEqual(result.ok, true);
});

test('空姓名被拒绝', () => {
  const r = rec({ name: '   ' });
  assert.strictEqual(Core.validateRecord(r).ok, false);
});

test('年份可留空：阳历 2 月 29 日', () => {
  const r = rec({ year: null, month: 2, day: 29 });
  assert.strictEqual(Core.validateRecord(r).ok, true);
  assert.strictEqual(Core.fullRecordDate(r), '每年2月29日');
  const occ = Core.nextOccurrence(r, new Date(2026, 2, 1));
  assert.strictEqual(occ.date.getFullYear(), 2027);
  assert.strictEqual(occ.date.getMonth(), 1);
  assert.strictEqual(occ.date.getDate(), 28);
});

test('年份可留空：农历', () => {
  const r = rec({ calendar: 'lunar', year: null, month: 8, day: 12 });
  assert.strictEqual(Core.validateRecord(r).ok, true);
  assert.strictEqual(Core.fullRecordDate(r), '每年 八月十二');
  const occ = Core.nextOccurrence(r, new Date(2026, 9, 21));
  assert.ok(occ && occ.date instanceof Date);
});

test('年份可留空，但非法农历日期仍被拒绝', () => {
  const r = rec({ calendar: 'lunar', year: null, month: 8, day: 31 });
  assert.strictEqual(Core.validateRecord(r).ok, false);
});

console.log('\n年龄与展示');
test('年龄按农历年计算', () => {
  const r = rec({ calendar: 'lunar', year: 2001, month: 9, day: 16 });
  const occ = Core.nextOccurrence(r, new Date(2026, 9, 21));
  assert.strictEqual(Core.ageAt(r, occ), 25);
});

test('生日描述包含闰月说明', () => {
  const r = rec({ calendar: 'lunar', year: 2023, month: 2, day: 1, leap: true });
  assert.strictEqual(Core.fullRecordDate(r), '2023年 闰二月初一');
});

console.log('\n关系分组');
test('旧分组「同事」「其他」迁移为朋友', () => {
  assert.strictEqual(Core.normalizeRecord({ name: 'A', month: 1, day: 1, group: '同事' }).group, '朋友');
  assert.strictEqual(Core.normalizeRecord({ name: 'B', month: 1, day: 1, group: '其他' }).group, '朋友');
  assert.deepStrictEqual(Core.GROUPS, ['家人', '朋友']);
});

console.log('\n' + passed + ' 项通过');
