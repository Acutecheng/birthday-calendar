'use strict';

/*
 * UI 冒烟测试：通过 Edge DevTools Protocol 驱动真实页面。
 * 运行前先启动：
 *   msedge --headless=new --remote-debugging-port=9333 --user-data-dir=... about:blank
 * 然后：node test/ui.test.cjs
 */

const fs = require('fs');
const path = require('path');

const PORT = process.env.CDP_PORT || 9333;
const APP_URL = 'file:///D:/dsh/birthday-calendar/index.html';
const OUT_DIR = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const exceptions = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
    console.log('  ok  ' + name);
  } else {
    failed++;
    console.error('  FAIL ' + name + (detail ? ' — ' + detail : ''));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((item) => item.type === 'page');
  if (!page) throw new Error('没有找到可用的页面目标');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let sequence = 0;
  const pending = new Map();

  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      exceptions.push(detail.exception && detail.exception.description || detail.text);
    }
  };

  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }

  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails;
      throw new Error(detail.exception && detail.exception.description || detail.text);
    }
    return result.result.value;
  }

  async function waitFor(expression, timeout) {
    const deadline = Date.now() + (timeout || 5000);
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return true;
      await sleep(100);
    }
    return false;
  }

  async function screenshot(name) {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(result.data, 'base64'));
    return name;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false
  });

  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*/js/app.js'] });
  await send('Page.navigate', { url: APP_URL });
  check('初始化失败时保留启动页，隐藏空月历并显示重试入口', await waitFor(`
    document.readyState === 'complete' && document.getElementById('startup-retry')
    && !document.getElementById('startup-retry').hidden
    && getComputedStyle(document.getElementById('startup')).display !== 'none'
    && getComputedStyle(document.getElementById('calendar-page')).display === 'none'
  `, 8000));
  await send('Network.setBlockedURLs', { urls: [] });
  await evaluate("document.getElementById('startup-retry').click(); true");
  const calendarVisible = "document.readyState === 'complete' && document.getElementById('calendar-page') && !document.getElementById('calendar-page').hidden";
  const loaded = await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  check('页面加载并渲染 42 个日期格', loaded);
  check('启动页至少展示一秒后再显示主页面', await evaluate(`
    performance.now() >= 1000
    && getComputedStyle(document.getElementById('startup')).display === 'none'
  `));
  check('初始化成功后显示主页面并隐藏启动页', await evaluate(`
    getComputedStyle(document.getElementById('startup')).display === 'none'
    && getComputedStyle(document.getElementById('calendar-page')).display !== 'none'
  `));

  // 重置为干净的示例数据
  await evaluate("localStorage.removeItem('shengchen.calendar.v1'); localStorage.removeItem('shengchen.calendar.theme.v1'); localStorage.removeItem('shengchen.calendar.ui.v1')");
  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  await sleep(300);

  check('示例数据载入 5 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 5);
  check('即将到来列出 5 条', (await evaluate("document.querySelectorAll('.up-row').length")) === 5);
  check('即将到来显示人数提示', (await evaluate("document.querySelector('.upcoming-card .head-note').textContent")).indexOf('6 人') >= 0);
  check('选中日不再显示添加按钮', (await evaluate("document.getElementById('btn-add-day') === null")) === true);
  check('默认只显示最近 3 条',
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.up-row'), function (el) { return el.offsetParent !== null; }).length")) === 3 &&
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.book-row'), function (el) { return el.offsetParent !== null; }).length")) === 3 &&
    (await evaluate("document.getElementById('btn-collapse-upcoming').textContent")) === '展开全部' &&
    (await evaluate("document.getElementById('btn-collapse-book').textContent")) === '展开全部');
  check('收纳按钮默认是收起态',
    (await evaluate("document.getElementById('btn-collapse-upcoming').getAttribute('aria-expanded')")) === 'false' &&
    (await evaluate("document.getElementById('btn-collapse-book').getAttribute('aria-expanded')")) === 'false');
  check('收起时仍显示关系筛选',
    (await evaluate("document.getElementById('book-group-filter').offsetParent !== null")) === true &&
    (await evaluate("document.getElementById('book-filter').offsetParent === null")) === true);

  await evaluate("document.getElementById('btn-collapse-upcoming').click()");
  await sleep(100);
  check('即将到来可展开全部',
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.up-row'), function (el) { return el.offsetParent !== null; }).length")) === 5 &&
    (await evaluate("document.getElementById('btn-collapse-upcoming').textContent")) === '收起' &&
    (await evaluate("document.getElementById('upcoming-count').textContent")) === '5 个');
  check('生日簿不受影响', (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.book-row'), function (el) { return el.offsetParent !== null; }).length")) === 3);

  await evaluate("document.getElementById('btn-collapse-book').click()");
  await sleep(100);
  check('生日簿可展开全部',
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.book-row'), function (el) { return el.offsetParent !== null; }).length")) === 5 &&
    (await evaluate("document.getElementById('btn-collapse-book').textContent")) === '收起' &&
    (await evaluate("document.getElementById('book-count').textContent")) === '5 位');
  check('三栏总高与日历同高',
    (await evaluate("Math.abs(document.querySelector('.side').getBoundingClientRect().height - document.querySelector('.calendar-card').getBoundingClientRect().height) <= 1")) === true);
  check('三栏不撑出页面',
    (await evaluate("document.querySelector('.side').getBoundingClientRect().bottom <= window.innerHeight + 1")) === true);

  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  await sleep(250);
  check('收纳状态刷新后保留',
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.up-row'), function (el) { return el.offsetParent !== null; }).length")) === 5 &&
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.book-row'), function (el) { return el.offsetParent !== null; }).length")) === 5 &&
    (await evaluate("document.getElementById('btn-collapse-book').textContent")) === '收起');

  await evaluate("document.getElementById('btn-collapse-upcoming').click(); document.getElementById('btn-collapse-book').click()");
  await sleep(120);
  check('收纳后只保留最近 3 条',
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.up-row'), function (el) { return el.offsetParent !== null; }).length")) === 3 &&
    (await evaluate("Array.prototype.filter.call(document.querySelectorAll('.book-row'), function (el) { return el.offsetParent !== null; }).length")) === 3 &&
    (await evaluate("document.getElementById('btn-collapse-upcoming').textContent")) === '展开全部' &&
    (await evaluate("document.getElementById('btn-collapse-book').textContent")) === '展开全部');
  await evaluate("document.getElementById('btn-month-title').click()");
  await sleep(100);
  await evaluate("document.querySelector('#pick-months [data-month=\"10\"]').click()");
  await sleep(150);
  check('日历能显示生日标记', (await evaluate("document.querySelectorAll('#grid .mark').length")) >= 2);

  // 节气与法定节假日
  const goMonth = `(function (year, month) {
    document.getElementById('btn-month-title').click();
    var label = document.getElementById('pick-year');
    var guard = 0;
    while (Number(label.textContent) !== year && guard++ < 60) {
      document.getElementById(Number(label.textContent) > year ? 'pick-prev' : 'pick-next').click();
    }
    document.querySelector('#pick-months [data-month="' + month + '"]').click();
    return document.getElementById('month-title').textContent;
  })`;
  const decTitle = await evaluate(`${goMonth}(2026, 12)`);
  await sleep(150);
  const cellOf = `document.querySelector('#grid .day[data-date="`;
  check('节气替换当日农历日期', await evaluate(
    `(function () { var el = ${cellOf}2026-12-07"]'); return el && el.querySelector('.lunar').textContent === '大雪'; })()`
  ), decTitle);
  check('节气当日农历文字使用节气样式', await evaluate(
    `${cellOf}2026-12-07"]').querySelector('.lunar').classList.contains('is-jieqi')`
  ));
  check('节气日后仍显示农历日期', await evaluate(
    `${cellOf}2026-12-08"]').querySelector('.lunar').textContent !== '大雪'`
  ));
  check('法定节日显示在农历下方', await evaluate(
    `(function () { var el = ${cellOf}2026-12-25"]'); if (!el) return true;
      var h = el.querySelector('.holiday'); var l = el.querySelector('.lunar');
      return !!h && !!l && (l.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0; })()`
  ));
  await evaluate(`${goMonth}(2026, 10)`);
  await sleep(150);
  check('国庆当天格子显示国庆节', await evaluate(
    `(function () { var el = ${cellOf}2026-10-01"]'); return !!el && el.dataset.festival === '国庆节'; })()`
  ));
  check('清明当天只显示节气不重复', await evaluate(`(function () {
    ${goMonth}(2026, 4);
    var el = ${cellOf}2026-04-05"]');
    return !!el && el.dataset.festival === '清明节'
      && el.querySelector('.lunar').textContent === '清明'
      && el.querySelector('.holiday').textContent === '';
  })()`));
  await evaluate(`${goMonth}(2026, 10)`);
  await sleep(150);
  check('假期中的其它日期不显示节日', await evaluate(
    `${cellOf}2026-10-03"]').querySelector('.holiday').textContent === ''`
  ));
  check('调休上班日不显示班字', await evaluate(
    `${cellOf}2026-10-10"]').querySelector('.holiday').textContent === ''`
  ));
  check('全年每个节日只占一天', await evaluate(`(function () {
    var days = 0;
    for (var m = 1; m <= 12; m++) {
      ${goMonth}(2026, m);
      Array.prototype.forEach.call(document.querySelectorAll('#grid .day'), function (el) {
        if (!el.classList.contains('other-month') && el.dataset.festival) days++;
      });
    }
    return days;
  })()`) === 7);
  check('2027 及以后年份也显示节日', await evaluate(`(function () {
    var results = [];
    [2027, 2030, 2040].forEach(function (year) {
      var days = 0;
      for (var m = 1; m <= 12; m++) {
        ${goMonth}(year, m);
        Array.prototype.forEach.call(document.querySelectorAll('#grid .day'), function (el) {
          if (!el.classList.contains('other-month') && el.dataset.festival) days++;
        });
      }
      results.push(days);
    });
    return results.join(',');
  })()`) === '7,7,7');
  await evaluate(`${goMonth}(2026, 10)`);
  await sleep(150);
  check('无节假日的日子留空', await evaluate(
    `${cellOf}2026-10-14"]').querySelector('.holiday').textContent === ''`
  ));
  check('法定节日写入选中的日期卡片', await evaluate(`(function () {
    ${cellOf}2026-10-01"]').click();
    return document.getElementById('sel-festivals').textContent.indexOf('法定节日') >= 0;
  })()`));
  check('调休日不写入日期卡片', await evaluate(`(function () {
    ${cellOf}2026-10-10"]').click();
    return document.getElementById('sel-festivals').textContent.indexOf('调休') < 0;
  })()`));
  await evaluate("document.getElementById('btn-today').click()");
  await sleep(120);
  check('月标题为当前年月', /年 \d+月$/.test(await evaluate("document.getElementById('month-title').textContent")));
  check('无横向溢出（桌面）', (await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')));

  await evaluate("(function(){var d=new Date();var iso=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');var cells=Array.prototype.slice.call(document.querySelectorAll('#grid .day'));var cell=cells.filter(function(el){return !el.classList.contains('other-month') && el.dataset.date!==iso;})[0];if(cell)cell.click();return !!cell;})()");
  await sleep(100);
  check('非本日显示间隔天数', await evaluate("(function(){var el=document.getElementById('sel-gap');return !el.classList.contains('hidden') && el.textContent.indexOf('间隔 ')===0 && el.textContent.indexOf(' 天 · ')>0;})()"));
  await evaluate("document.getElementById('btn-today').click()");
  await sleep(100);
  check('本日不显示间隔天数', await evaluate("document.getElementById('sel-gap').classList.contains('hidden') && document.getElementById('sel-gap').textContent === ''"));

  // 月份选择器
  await evaluate("document.getElementById('btn-month-title').click()");
  await sleep(120);
  check('月份选择器打开', await evaluate("!document.getElementById('month-picker').classList.contains('hidden')"));
  await evaluate("document.querySelector('#pick-months [data-month=\"12\"]').click()");
  await sleep(150);
  check('选择月份后标题更新', (await evaluate("document.getElementById('month-title').textContent")).includes('12月'));
  await evaluate("document.getElementById('btn-today').click()");
  await sleep(150);
  check('回到今天', /年 \d+月$/.test(await evaluate("document.getElementById('month-title').textContent")));

  // 生日簿筛选
  await evaluate("document.querySelector('#book-filter [data-filter=\"lunar\"]').click()");
  await sleep(120);
  check('农历筛选 3 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 3);
  await evaluate("document.querySelector('#book-filter [data-filter=\"solar\"]').click()");
  await sleep(120);
  check('阳历筛选 2 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 2);
  await evaluate("document.querySelector('#book-filter [data-filter=\"all\"]').click()");
  await sleep(120);
  check('全部筛选 5 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 5);

  // 生日簿关系筛选（可与历法筛选组合）
  await evaluate("document.querySelector('#book-group-filter [data-group=\"家人\"]').click()");
  await sleep(120);
  check('家人筛选 2 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 2);
  await evaluate("document.querySelector('#book-group-filter [data-group=\"朋友\"]').click()");
  await sleep(120);
  check('朋友筛选 3 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 3);
  await evaluate("document.querySelector('#book-filter [data-filter=\"solar\"]').click()");
  await sleep(120);
  check('朋友 + 阳历筛选 1 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 1);
  await evaluate("document.querySelector('#book-filter [data-filter=\"all\"]').click(); document.querySelector('#book-group-filter [data-group=\"all\"]').click()");
  await sleep(150);
  check('清除关系筛选后 5 条', (await evaluate("document.querySelectorAll('.book-row').length")) === 5);

  // 截图统一停在有示例生日的十月，避免当前月份没有生日时画面太空
  await evaluate("document.getElementById('btn-month-title').click()");
  await sleep(80);
  await evaluate("document.querySelector('#pick-months [data-month=\"10\"]').click()");
  await sleep(150);
  await evaluate("document.querySelector('#grid .day .mark').closest('.day').click()");
  await sleep(100);
  await screenshot('screenshot.png');

  // 弹窗视觉截图（干净示例数据）
  await evaluate("document.getElementById('btn-add').click()");
  await sleep(120);
  await evaluate(`
    (function () {
      document.querySelector('#cal-seg [data-cal="lunar"]').click();
      var set = function (id, value) {
        var el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      document.getElementById('f-name').value = '林晚';
      document.getElementById('f-note').value = '喜欢桂花和旧书';
      document.querySelector('#group-seg [data-group="朋友"]').click();
      set('l-month', '8');
      set('l-day', '12');
      return true;
    })()
  `);
  await sleep(200);
  await screenshot('screenshot-modal.png');
  await evaluate("document.getElementById('btn-cancel').click()");
  await sleep(100);

  // 移动端布局（干净示例数据）
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true
  });
  await sleep(300);
  check('移动端无横向溢出', (await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')));
  check('移动端单列布局', (await evaluate("getComputedStyle(document.querySelector('.layout')).gridTemplateColumns.split(' ').length")) === 1);
  await screenshot('screenshot-mobile.png');

  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const monthTitle = () => evaluate("document.getElementById('month-title').textContent");
  const swipe = async (x, y, dx, dy, beforeRelease) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 5; step++) {
      await send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: x + dx * step / 5, y: y + dy * step / 5 }]
      });
    }
    if (beforeRelease) await beforeRelease();
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await waitFor("!document.querySelector('.calendar-preview')", 2000);
  };
  await evaluate('window.scrollTo(0, 0)');
  const swipeY = await evaluate("Math.round(document.getElementById('grid').getBoundingClientRect().top + 120)");
  const startMonth = await monthTitle();
  await evaluate("document.getElementById('btn-next-month').click()");
  const nextMonth = await monthTitle();
  await evaluate("document.getElementById('btn-prev-month').click()");
  await swipe(295, swipeY, -165, 0, async () => {
    const follows = await evaluate(`(() => {
      const track = document.querySelector('.calendar-track');
      const preview = track.querySelector('.calendar-preview.next');
      return new DOMMatrix(getComputedStyle(track).transform).m41 < -50
        && preview && preview.querySelectorAll('.day').length === 42
        && preview.getBoundingClientRect().left < track.parentElement.getBoundingClientRect().right;
    })()`);
    check('拖动中已露出相邻月份', follows && await monthTitle() === startMonth);
  });
  check('月历左滑切到下个月', await monthTitle() === nextMonth);
  await swipe(100, swipeY, 165, 0);
  check('月历右滑切回上个月', await monthTitle() === startMonth);
  await swipe(210, swipeY, -30, 0);
  check('短距离滑动回弹到原月', await monthTitle() === startMonth && await evaluate("getComputedStyle(document.querySelector('.calendar-track')).transform === 'none'"));
  await swipe(210, swipeY, 4, -125);
  await sleep(200);
  check('月历纵向滑动滚动页面且不切换月份', await evaluate('window.scrollY > 0') && await monthTitle() === startMonth);
  check('滑动不会触发添加生日', await evaluate("!document.getElementById('record-dialog').open"));
  await evaluate('window.scrollTo(0, 0)');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // Verify the open panel, since negative overflow can leave scrollWidth unchanged.
  for (const width of [390, 320, 768]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height: 844, deviceScaleFactor: 2, mobile: true
    });
    await evaluate("document.getElementById('btn-appearance').click()");
    await sleep(140);
    const fits = await evaluate(`(() => {
      const panel = document.getElementById('appearance-pop').getBoundingClientRect();
      const button = document.getElementById('btn-appearance').getBoundingClientRect();
      return panel.width > 0 && panel.left >= 0 && panel.right <= document.documentElement.clientWidth
        && panel.top >= button.bottom && panel.bottom <= window.innerHeight;
    })()`);
    check('外观面板完整显示（' + width + 'px）', fits);
    await evaluate("document.getElementById('btn-appearance').click()");
  }

  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false
  });
  await sleep(200);

  // 外观与背景
  await evaluate("document.getElementById('btn-appearance').click()");
  await sleep(120);
  check('外观提示文案面向设备而非浏览器', await evaluate(`(function () {
    var hint = document.querySelector('#appearance-pop .appearance-hint');
    var text = hint ? hint.textContent : '';
    return text.indexOf('设备') >= 0 && text.indexOf('电脑') < 0 && text.indexOf('浏览器') < 0;
  })()`));
  check('页面无明显网页版措辞', await evaluate(`(function () {
    var text = document.body.innerText;
    return text.indexOf('这台电脑') < 0 && text.indexOf('浏览器') < 0;
  })()`));
  check('外观面板打开', await evaluate("!document.getElementById('appearance-pop').classList.contains('hidden')"));

  check('底色预设 6 个且均为渐变', await evaluate("(function(){var buttons=Array.prototype.slice.call(document.querySelectorAll('#bg-swatches [data-preset]'));if(buttons.length!==6)return false;return buttons.every(function(button){return getComputedStyle(button).backgroundImage.indexOf('gradient')>=0;});})()"));
  await evaluate("document.querySelector('#bg-swatches [data-preset=\"celadon\"]').click()");
  await sleep(120);
  const bgValue = await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()");
  check('页面底色变量生效', bgValue === 'linear-gradient(135deg, #f0f6f3 0%, #dae8e2 100%)', bgValue);
  check('底色写入主题存储', await evaluate("(function(){try{return JSON.parse(localStorage.getItem('shengchen.calendar.theme.v1')).bg==='linear-gradient(135deg, #f0f6f3 0%, #dae8e2 100%)';}catch(e){return false;}})()"));

  await evaluate("(function(){var el=document.getElementById('theme-bg-color'); el.value='#f0e0d0'; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()");
  await sleep(150);
  check('自定义底色生效', (await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) === '#f0e0d0');
  check('自定义底色写入主题存储', await evaluate("(function(){try{return JSON.parse(localStorage.getItem('shengchen.calendar.theme.v1')).bg==='#f0e0d0';}catch(e){return false;}})()"));
  await evaluate("document.querySelector('#bg-swatches [data-preset=\"celadon\"]').click()");
  await sleep(100);
  await evaluate("(function(){var el=document.getElementById('theme-bg-color'); el.value='#101010'; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()");
  await sleep(150);
  check('自定义深色底色自动转浅', (await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) === '#101010' && (await evaluate("document.body.classList.contains('on-dark')")));
  await evaluate("document.querySelector('#bg-swatches [data-preset=\"celadon\"]').click()");
  await sleep(100);
  check('主色设置已移除', await evaluate("!document.getElementById('accent-swatches') && !document.getElementById('theme-accent-color')"));
  await screenshot('screenshot-theme.png');

  // 自定义背景图片
  await send('DOM.enable');
  const documentNode = await send('DOM.getDocument', { depth: 1 });
  const photoNode = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '#photo-input' });
  await send('DOM.setFileInputFiles', { files: [path.join(__dirname, 'fixture-photo.png')], nodeId: photoNode.nodeId });
  await evaluate("document.getElementById('photo-input').dispatchEvent(new Event('change', { bubbles: true }))");
  const photoVisible = await waitFor("!document.getElementById('photo-preview').classList.contains('hidden')", 3000);
  check('背景图片预览显示', photoVisible);
  check('背景图片写入主题存储', await evaluate("(function(){try{return JSON.parse(localStorage.getItem('shengchen.calendar.theme.v1')).photo.indexOf('data:image/')===0;}catch(e){return false;}})()"));
  check('body 应用背景图片', await evaluate("document.body.style.backgroundImage.indexOf('data:image/') >= 0"));
  check('背景图下四张卡片半透明，内容保持不透明', await evaluate(`(() => {
    const cards = document.querySelectorAll('.calendar-card, .side > .card');
    return cards.length === 4 && Array.from(cards).every(card => {
      const style = getComputedStyle(card);
      return style.backgroundColor === 'rgba(255, 253, 248, 0.68)' && style.opacity === '1';
    });
  })()`));
  await screenshot('screenshot-photo.png');

  await evaluate("document.getElementById('btn-photo-remove').click()");
  await sleep(150);
  check('移除背景图片', await evaluate("document.getElementById('photo-preview').classList.contains('hidden') && !JSON.parse(localStorage.getItem('shengchen.calendar.theme.v1')).photo"));

  check('移除图片后卡片恢复原样', await evaluate(`(() => {
    const calendar = getComputedStyle(document.querySelector('.calendar-card'));
    const book = getComputedStyle(document.querySelector('.book-card'));
    return calendar.backgroundImage.startsWith('linear-gradient') && book.backgroundColor === 'rgb(255, 253, 248)';
  })()`));

  // 刷新后主题仍保留
  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  await sleep(200);
  check('刷新后底色仍保留', (await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) === 'linear-gradient(135deg, #f0f6f3 0%, #dae8e2 100%)');

  await evaluate("document.getElementById('btn-appearance').click()");
  await sleep(100);
  check('刷新后外观面板可再次打开', await evaluate("!document.getElementById('appearance-pop').classList.contains('hidden')"));
  await evaluate("document.getElementById('btn-theme-reset').click()");
  await sleep(150);
  check('恢复默认底色', (await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) === 'linear-gradient(135deg, #f8f0e3 0%, #ecdfce 100%)');
  check('恢复默认后无背景图片', await evaluate("!JSON.parse(localStorage.getItem('shengchen.calendar.theme.v1')).photo"));
  await evaluate("document.getElementById('btn-appearance').click()");
  await sleep(100);

  // 打开添加弹窗，切到农历
  await evaluate("document.getElementById('btn-add').click()");
  await sleep(150);
  check('添加弹窗打开', await evaluate("document.getElementById('record-dialog').open === true"));
  check('关系只有家人和朋友',
    (await evaluate("Array.prototype.map.call(document.querySelectorAll('#group-seg [data-group]'), function (b) { return b.dataset.group; }).join(',')")) === '家人,朋友');
  check('默认阳历字段可见', await evaluate("!document.getElementById('solar-fields').classList.contains('hidden')"));
  check('默认不显示年份输入', await evaluate("!document.getElementById('solar-fields').classList.contains('show-year')"));
  check('显示添加年份按钮', await evaluate("document.getElementById('btn-toggle-year').textContent.indexOf('添加年份') >= 0"));

  check('阳历月份和日期使用表单内网格，二月日期自动限制', await evaluate(`
    (function () {
      var panel = document.getElementById('birth-picker');
      var month = document.querySelector('#solar-fields .birth-picker-trigger');
      month.click();
      if (panel.classList.contains('hidden') || panel.querySelectorAll('[data-value]').length !== 12
          || !panel.querySelector('[aria-pressed="true"]')) return false;
      panel.querySelector('[data-value="2"]').click();
      var day = document.querySelectorAll('#solar-fields .birth-picker-trigger')[1];
      day.click();
      if (panel.querySelectorAll('[data-value]').length !== 29) return false;
      panel.querySelector('[data-value="29"]').click();
      return panel.classList.contains('hidden') && month.textContent === '2月' && day.textContent === '29'
        && document.getElementById('date-preview').textContent.includes('2月29日');
    })()
  `));

  await evaluate("document.getElementById('btn-toggle-year').click()");
  await sleep(100);
  check('点击后显示年份', await evaluate("document.getElementById('solar-fields').classList.contains('show-year')"));
  check('按钮变为移除年份', await evaluate("document.getElementById('btn-toggle-year').textContent.indexOf('移除年份') >= 0"));
  await evaluate("document.getElementById('btn-toggle-year').click()");
  await sleep(100);
  check('再次点击隐藏并清空年份', await evaluate("!document.getElementById('solar-fields').classList.contains('show-year') && document.getElementById('s-year').value === ''"));
  await evaluate("document.getElementById('btn-toggle-year').click()");
  await sleep(80);

  await evaluate(`
    (function () {
      document.querySelector('#cal-seg [data-cal="lunar"]').click();
      var set = function (id, value) {
        var el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      document.getElementById('f-name').value = '测试生日';
      document.getElementById('f-note').value = '从界面测试添加';
      document.querySelector('#group-seg [data-group="朋友"]').click();
      set('l-year', '1990');
      set('l-month', '5');
      set('l-day', '5');
      return true;
    })()
  `);
  await sleep(150);

  const preview = await evaluate("document.getElementById('date-preview').textContent");
  check('农历预览换算正确', preview.includes('1990年5月28日'), preview);

  await evaluate("document.getElementById('btn-save').click()");
  await sleep(500);

  check('保存后弹窗关闭', await evaluate("document.getElementById('record-dialog').open === false"));
  check('记录数变为 6', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 6);
  check('保存后跳到下一次生日月份', (await evaluate("document.getElementById('month-title').textContent")).replace(/\s/g, '') === '2027年6月');
  check('保存后选中六月九日', (await evaluate("document.getElementById('sel-day').textContent")) === '9');
  check('生日簿包含新记录', (await evaluate("document.getElementById('book-list').textContent")).includes('测试生日'));

  // 刷新后仍能读回
  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  await sleep(200);
  check('刷新后记录仍为 6', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 6);
  check('刷新后生日簿仍有新记录', (await evaluate("document.getElementById('book-list').textContent")).includes('测试生日'));

  // 编辑刚添加的记录
  const newId = await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.filter(function (r) { return r.name === '测试生日'; })[0].id");
  await evaluate('document.querySelector(\'[data-edit="' + newId + '"]\').click()');
  await sleep(200);
  check('编辑弹窗标题正确', (await evaluate("document.getElementById('dialog-title').textContent")) === '编辑生日');
  check('编辑时回填姓名', (await evaluate("document.getElementById('f-name').value")) === '测试生日');
  check('有年份记录编辑时显示年份', await evaluate("document.getElementById('lunar-fields').classList.contains('show-year') && document.getElementById('l-year').value === '1990'"));
  await evaluate("document.getElementById('f-note').value = '改过的备注'");
  await evaluate("document.getElementById('btn-save').click()");
  await sleep(300);
  check('编辑保存成功', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.filter(function (r) { return r.name === '测试生日'; })[0].note")) === '改过的备注');
  check('生日簿显示新备注', (await evaluate("document.getElementById('book-list').textContent")).includes('改过的备注'));

  // 删除刚编辑的记录
  await evaluate('document.querySelector(\'[data-edit="' + newId + '"]\').click()');
  await sleep(150);
  check('删除前能打开编辑弹窗', await evaluate("document.getElementById('record-dialog').open === true"));
  await evaluate("document.getElementById('btn-delete').click()");
  await sleep(200);
  check('删除后改用应用内确认弹窗', await evaluate("document.getElementById('confirm-dialog').open === true"));
  check('确认弹窗不含系统网址提示',
    !(await evaluate("document.getElementById('confirm-dialog').textContent")).includes('网址为'));
  check('确认弹窗标题说明操作', (await evaluate("document.getElementById('confirm-title').textContent")) === '删除生日记录');
  check('确认弹窗说明无法撤销',
    (await evaluate("document.getElementById('confirm-note').textContent")).includes('无法撤销'));
  await evaluate("document.getElementById('btn-confirm-cancel').click()");
  await sleep(200);
  check('取消确认后记录仍在', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 6);
  check('取消确认后编辑弹窗保持打开', await evaluate("document.getElementById('record-dialog').open === true"));
  await evaluate("document.getElementById('btn-delete').click()");
  await sleep(200);
  await evaluate("document.getElementById('btn-confirm-accept').click()");
  await sleep(250);
  check('删除后记录数回到 5', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 5);
  check('删除后弹窗关闭', await evaluate("document.getElementById('record-dialog').open === false"));
  check('确认弹窗删除后也关闭', await evaluate("document.getElementById('confirm-dialog').open === false"));

  // 出生年份可留空
  await evaluate("document.getElementById('btn-add').click()");
  await sleep(120);
  check('新建默认隐藏年份', await evaluate("!document.getElementById('solar-fields').classList.contains('show-year')"));
  await evaluate(`
    (function () {
      document.getElementById('f-name').value = '无年份';
      var y = document.getElementById('s-year');
      y.value = '';
      y.dispatchEvent(new Event('change', { bubbles: true }));
      var m = document.getElementById('s-month');
      m.value = '2';
      m.dispatchEvent(new Event('change', { bubbles: true }));
      var d = document.getElementById('s-day');
      d.value = '29';
      d.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()
  `);
  await sleep(150);
  check('年份留空时预览提示未填年份',
    (await evaluate("document.getElementById('date-preview').textContent")).includes('未填出生年份'));
  await evaluate("document.getElementById('btn-save').click()");
  await sleep(450);
  const noYear = await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.filter(function (r) { return r.name === '无年份'; })[0]");
  check('年份留空也能保存', (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 6);
  check('保存的年份为 null', noYear && noYear.year === null);

  await evaluate('document.querySelector(\'[data-edit="' + noYear.id + '"]\').click()');
  await sleep(200);
  check('编辑时可回填空年份', (await evaluate("document.getElementById('s-year').value")) === '');
  check('无年份记录编辑时年份收起', await evaluate("!document.getElementById('solar-fields').classList.contains('show-year') && document.getElementById('btn-toggle-year').textContent.indexOf('添加年份') >= 0"));
  await evaluate("document.getElementById('btn-delete').click()");
  await sleep(200);
  await evaluate("document.getElementById('btn-confirm-accept').click()");
  await sleep(250);

  // 校验错误
  await evaluate("document.getElementById('btn-add').click()");
  await sleep(120);
  await evaluate("document.getElementById('f-name').value = ''");
  await evaluate("document.getElementById('btn-save').click()");
  await sleep(150);
  check('空姓名显示校验错误', await evaluate("document.getElementById('err-name').classList.contains('show')"));
  check('校验失败时弹窗保持打开', await evaluate("document.getElementById('record-dialog').open === true"));

  await evaluate("document.getElementById('btn-toggle-year').click()");
  await sleep(80);
  await evaluate(`
    (function () {
      document.getElementById('f-name').value = '临时';
      var el = document.getElementById('s-year');
      el.value = '1800';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()
  `);
  await evaluate("document.getElementById('btn-save').click()");
  await sleep(150);
  check('非法年份显示日期错误', await evaluate("document.getElementById('err-date').classList.contains('show')"));
  await evaluate("document.getElementById('btn-cancel').click()");
  await sleep(150);
  check('取消后弹窗关闭', await evaluate("document.getElementById('record-dialog').open === false"));

  const testDate = await evaluate(`
    (function () {
      var el = document.querySelector('#grid .day:not(.outside):not(.selected)');
      var date = el.dataset.date;
      el.click();
      return date;
    })()
  `);
  await sleep(80);
  await evaluate("document.querySelector('#grid .day[data-date=\"" + testDate + "\"]').click()");
  await sleep(120);
  check('未预先选中时双击只选中日期',
    (await evaluate("document.getElementById('record-dialog').open")) === false &&
    (await evaluate("document.querySelector('#grid .day[data-date=\"" + testDate + "\"]').classList.contains('selected')")) === true);

  await evaluate("document.querySelector('#grid .day[data-date=\"" + testDate + "\"]').click()");
  await sleep(80);
  await evaluate("document.querySelector('#grid .day[data-date=\"" + testDate + "\"]').click()");
  await sleep(150);
  check('选中日期后双击打开添加弹窗',
    (await evaluate("document.getElementById('record-dialog').open")) === true &&
    (await evaluate("document.getElementById('dialog-title').textContent")) === '添加生日');
  await evaluate("document.getElementById('record-dialog').close()");
  await sleep(100);

  check('网页版隐藏安卓提醒入口', await evaluate("document.querySelector('#btn-reminder-settings').classList.contains('hidden')"));
  await evaluate(`(() => {
    const key = 'shengchen.calendar.v1';
    const stored = JSON.parse(localStorage.getItem(key));
    stored.records.push({ id: 'reminder-test', name: '提醒测试', calendar: 'solar', month: 6, day: 9, group: '朋友' });
    localStorage.setItem(key, JSON.stringify(stored));
  })()`);
  const androidMock = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.reminderSettings = { enabled: false, days: 3, today: true, permission: false };
    window.ShengchenAndroid = {
      getReminderSettings: () => JSON.stringify(window.reminderSettings),
      setReminderSettings: (enabled, days, today) => {
        Object.assign(window.reminderSettings, { enabled, days, today });
        return true;
      },
      syncReminders: json => { window.reminderSchedule = JSON.parse(json); return true; },
      openReminderNotificationSettings: () => { window.settingsOpened = true; }
    };
  ` });
  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && Array.isArray(window.reminderSchedule)", 8000);
  await evaluate("document.querySelector('#btn-data').click(); document.querySelector('#btn-reminder-settings').click()");
  check('安卓设置默认关闭、提前 3 天并显示系统授权入口', await evaluate(`
    document.querySelector('#reminder-dialog').open && !document.querySelector('#reminder-enabled').checked
    && document.querySelector('#reminder-days').value === '3' && document.querySelector('#reminder-options').disabled
    && !document.querySelector('#reminder-permission').classList.contains('hidden')`));
  await evaluate(`document.querySelector('#btn-reminder-permission').click();
    window.reminderSettings.permission = true;
    window.dispatchEvent(new Event('shengchen-reminder-status'));`);
  check('系统授权后刷新提醒状态', await evaluate("settingsOpened && document.querySelector('#reminder-permission').classList.contains('hidden')"));
  await evaluate(`document.querySelector('#reminder-enabled').click();
    document.querySelector('#reminder-days').value = 5;
    document.querySelector('#reminder-today').click();
    document.querySelector('#reminder-form').requestSubmit();`);
  check('保存提前天数和独立的当天开关并同步提醒', await evaluate(`
    !document.querySelector('#reminder-dialog').open && reminderSettings.enabled && reminderSettings.days === 5
    && !reminderSettings.today && reminderSchedule.length > 0 && reminderSchedule.every(item => !item.today)`));
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: androidMock.identifier });

  // 清空全部记录也使用应用内确认弹窗
  await evaluate("document.querySelector('#btn-data').click()");
  await sleep(100);
  await evaluate("document.querySelector('#btn-clear-all').click()");
  await sleep(200);
  check('清空全部改用应用内确认弹窗', await evaluate("document.getElementById('confirm-dialog').open === true"));
  check('清空确认说明记录数量',
    /条生日记录/.test(await evaluate("document.getElementById('confirm-text').textContent")));
  const beforeClear = await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length");
  await evaluate("document.getElementById('btn-confirm-cancel').click()");
  await sleep(200);
  check('取消清空后记录未变',
    (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === beforeClear);
  await evaluate("document.querySelector('#btn-data').click()");
  await sleep(100);
  await evaluate("document.querySelector('#btn-clear-all').click()");
  await sleep(200);
  await evaluate("document.getElementById('btn-confirm-accept').click()");
  await sleep(250);
  check('确认清空后记录为空',
    (await evaluate("JSON.parse(localStorage.getItem('shengchen.calendar.v1')).records.length")) === 0);
  check('清空后确认弹窗关闭', await evaluate("document.getElementById('confirm-dialog').open === false"));

  // 清理测试数据，恢复干净的示例状态
  await evaluate("localStorage.removeItem('shengchen.calendar.v1'); localStorage.removeItem('shengchen.calendar.theme.v1')");
  await send('Page.reload', { ignoreCache: true });
  await waitFor(calendarVisible + " && document.querySelectorAll('#grid .day').length === 42", 8000);
  await sleep(200);

  check('无未捕获异常', exceptions.length === 0, exceptions.join(' | '));

  console.log('\n' + passed + ' 项通过，' + failed + ' 项失败');
  ws.close();
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exit(1);
});
