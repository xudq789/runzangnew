// 六爻问事：起卦（与工具站 bazi.runzang.top/liuyao/ 同一套引擎、同一套历法口径）
// 起卦与装卦在浏览器本地完成（liuyao.js + jieqi.json）；「卦象吉凶详解」才走 /api/analyze 由 DeepSeek 解析。
import { cast, setJieqi } from '../vendor/liuyao.js?v=1';

const POS = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const CN = ['一', '二', '三', '四', '五', '六'];
// 字面数 → 古法名目（《增删卜易》：一背为单、二背为拆、三背为重、三字为交）
const YAO_NAME = { 0: '重（老阳·动）', 1: '拆（少阴）', 2: '单（少阳）', 3: '交（老阴·动）' };
// 重=老阳（动）、单=少阳、拆=少阴、交=老阴（动）；动爻标记沿用古法 ○ ×
const YAO_VIEW = {
    0: { yang: true, mark: '○' }, 1: { yang: false, mark: '' },
    2: { yang: true, mark: '' }, 3: { yang: false, mark: '×' }
};
// 铜钱动画时长（与 styles.css 里 coin-arc/coin-spin 一致）+ 三枚错开 + 落定停顿
const COIN_DUR = 1050, COIN_STAGGER = 70, SETTLE = 260;

const $ = id => document.getElementById(id);

let _mode = 'toss';
let _tosses = [];
let _busy = false;
let _last = null;
let _onCast = null;
let _jieqiPromise = null;
let _inited = false;

function loadJieqi() {
    if (!_jieqiPromise) {
        _jieqiPromise = fetch('/js/vendor/jieqi.json?v=1').then(r => {
            if (!r.ok) throw new Error('节气表载入失败');
            return r.json();
        }).then(setJieqi).catch(e => { _jieqiPromise = null; throw e; });
    }
    return _jieqiPromise;
}

function beijingNow() {
    // 北京固定 UTC+8（与引擎同口径，不套 1986—1991 夏令时偏移）
    const u = new Date(Date.now() + 8 * 3600000);
    const p = n => String(n).padStart(2, '0');
    return `${u.getUTCFullYear()}-${p(u.getUTCMonth() + 1)}-${p(u.getUTCDate())}T${p(u.getUTCHours())}:${p(u.getUTCMinutes())}`;
}

function localStampToIso(stamp) {
    // datetime-local 视为北京时（与工具站同口径：钟表时间直用）
    const d = new Date(stamp + ':00+08:00');
    if (Number.isNaN(d.getTime())) throw new Error('起卦时间格式不正确');
    return d.toISOString();
}

function coinText(n) {
    const arr = [];
    for (let i = 0; i < 3; i++) arr.push(i < n ? '<b class="coin-zi">字</b>' : '<b class="coin-bei">背</b>');
    return arr.join(' ');
}

function renderTosses() {
    const box = $('ly-toss-out');
    if (!box) return;
    box.textContent = '';
    if (!_tosses.length) {
        const p = document.createElement('p');
        p.className = 'ly-hint';
        p.textContent = '连摇六次，初爻起、上爻止；记录与卦盘一律初爻在下、上爻在上。';
        box.appendChild(p);
        return;
    }
    // 与卦盘同序： newest（上爻方向）在上，初爻沉底
    for (let i = _tosses.length - 1; i >= 0; i--) {
        const p = document.createElement('p');
        p.className = 'toss-line coins' + (i === _tosses.length - 1 ? ' fresh' : '');
        p.innerHTML = `<b>第${CN[i]}摇 · ${POS[i]}</b>　${coinText(_tosses[i])}　→　${YAO_NAME[_tosses[i]]}`;
        box.appendChild(p);
    }
    const left = 6 - _tosses.length;
    const hint = document.createElement('p');
    hint.className = 'ly-hint';
    hint.textContent = left ? `还需摇 ${left} 次。` : '六爻已齐，可直接装卦排盘。';
    box.appendChild(hint);
}

function renderPan() {
    const box = $('ly-pan-preview');
    if (!box) return;
    box.textContent = '';
    const cap = document.createElement('p');
    cap.className = 'pan-cap';
    cap.textContent = '成卦过程（初爻起、自下而上）';
    box.appendChild(cap);
    for (let i = 5; i >= 0; i--) {
        const row = document.createElement('div');
        const got = i < _tosses.length;
        row.className = 'pm-row' + (got ? '' : ' empty') + (i === _tosses.length - 1 ? ' fresh' : '');
        const name = document.createElement('span');
        name.className = 'pm-name';
        name.textContent = POS[i];
        row.appendChild(name);
        if (got) {
            const v = YAO_VIEW[_tosses[i]];
            const y = document.createElement('span');
            y.className = 'yao ' + (v.yang ? 'yang' : 'yin');
            y.innerHTML = '<i></i><i></i>';
            row.appendChild(y);
            const mark = document.createElement('span');
            mark.className = 'pm-dong';
            mark.textContent = v.mark;
            row.appendChild(mark);
        } else {
            const blank = document.createElement('span');
            blank.className = 'pm-blank';
            blank.textContent = '——';
            row.appendChild(blank);
        }
        box.appendChild(row);
    }
}

// 三枚铜钱：字面刻「乾隆通宝」四字（上乾下隆右通左寶），背面作两道满文起笔
function coinEl(isZi, slot, i) {
    const c = document.createElement('span');
    c.className = 'coin';
    c.style.setProperty('--sx', (-46 + i * 46) + 'px');
    c.style.setProperty('--x', slot[0] + 'px');
    c.style.setProperty('--y', slot[1] + 'px');
    c.style.setProperty('--r', slot[2] + 'deg');
    // 整圈停字面、半圈停背面，空中转三圈再落
    c.style.setProperty('--land', isZi ? '1080deg' : '1260deg');
    c.style.animationDelay = (i * COIN_STAGGER) + 'ms';
    const f = document.createElement('span');
    f.className = 'cf';
    f.style.animationDelay = (i * COIN_STAGGER) + 'ms';
    f.innerHTML = '<span class="face f-zi"><span class="c-t">乾</span><span class="c-b">隆</span>'
        + '<span class="c-r">通</span><span class="c-l">寶</span></span>'
        + '<span class="face f-bei"><i class="m-l"></i><i class="m-r"></i></span>';
    c.appendChild(f);
    return c;
}

function dropCoins(faces, done) {
    const tray = $('ly-tray');
    if (!tray) { done(); return; }
    tray.textContent = '';
    const slots = [[-74, 6, -14], [4, -8, 9], [78, 10, -7]];
    faces.forEach((isZi, i) => tray.appendChild(coinEl(isZi, slots[i], i)));
    setTimeout(done, COIN_DUR + 2 * COIN_STAGGER + SETTLE);
}

function trayChip(zi) {
    const tray = $('ly-tray');
    if (!tray) return;
    [...tray.querySelectorAll('.tray-res,.tray-hint')].forEach(n => n.remove());
    const p = document.createElement('p');
    p.className = 'tray-res';
    p.textContent = `${zi} 字 ${3 - zi} 背 · ${YAO_NAME[zi]}`;
    tray.appendChild(p);
}

function renderManual() {
    const box = $('ly-manual-rows');
    if (!box) return;
    box.textContent = '';
    POS.slice().reverse().forEach(name => {
        const row = document.createElement('div');
        row.className = 'manual-row';
        const label = document.createElement('span');
        label.textContent = name;
        const sel = document.createElement('select');
        sel.dataset.pos = name;
        [['', '请选择'], ['2', '单（少阳·静）'], ['1', '拆（少阴·静）'], ['0', '重（老阳·动）'], ['3', '交（老阴·动）']]
            .forEach(([v, t]) => {
                const o = document.createElement('option');
                o.value = v;
                o.textContent = t;
                sel.appendChild(o);
            });
        row.appendChild(label);
        row.appendChild(sel);
        box.appendChild(row);
    });
}

function collectTosses() {
    if (_mode === 'toss') {
        if (_tosses.length !== 6) throw new Error('请先摇满六次，或改用手工记卦');
        return _tosses.slice();
    }
    const rows = [...document.querySelectorAll('#ly-manual-rows select')];
    if (!rows.length) throw new Error('手工记卦未就绪，请刷新页面重试');
    if (rows.some(s => s.value === '')) throw new Error('手工记卦需六爻全部选满（初爻在最下一行）');
    // 页面初爻沉底，收集时按爻位还原为初爻至上爻的顺序交给引擎
    const byPos = {};
    rows.forEach(s => { byPos[POS.indexOf(s.dataset.pos)] = Number(s.value); });
    return POS.map((_, i) => byPos[i]);
}

function setMode(next) {
    _mode = next === 'manual' ? 'manual' : 'toss';
    const sw = $('ly-mode-switch');
    if (sw) sw.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.lymode === _mode));
    const pt = $('ly-pane-toss');
    const pm = $('ly-pane-manual');
    if (pt) pt.style.display = _mode === 'toss' ? '' : 'none';
    if (pm) pm.style.display = _mode === 'manual' ? '' : 'none';
}

// 按钮随摇卦次数推进：每一摇成一爻，自初爻起，六摇满盘
function updateTossButton() {
    const b = $('ly-btn-toss');
    if (!b) return;
    if (_tosses.length >= 6) {
        b.disabled = true;
        b.textContent = '六爻已齐';
        return;
    }
    b.disabled = false;
    b.textContent = `摇第${CN[_tosses.length]}次（三枚铜钱）· 得${POS[_tosses.length]}`;
}

// 全程动效不可跳：三枚铜钱落定成一爻后，才把这一爻记进盘里
function doToss() {
    if (_busy || _tosses.length >= 6) return;
    // 三枚铜钱，逐枚取密码学级随机位；1 记为「字」
    const buf = new Uint8Array(3);
    crypto.getRandomValues(buf);
    const faces = [buf[0] & 1, buf[1] & 1, buf[2] & 1];
    _busy = true;
    const b = $('ly-btn-toss');
    if (b) { b.disabled = true; b.textContent = '摇卦中…'; }
    dropCoins(faces, () => {
        const zi = faces.reduce((a, x) => a + x, 0);
        _tosses.push(zi);
        trayChip(zi);
        renderTosses();
        renderPan();
        _busy = false;
        updateTossButton();
        const rb = $('ly-btn-reset');
        if (rb) rb.style.display = _tosses.length < 6 ? 'none' : '';
    });
}

function resetTosses() {
    if (_busy) return;
    _tosses = [];
    updateTossButton();
    const rb = $('ly-btn-reset');
    if (rb) rb.style.display = 'none';
    renderTosses();
    renderPan();
    const tray = $('ly-tray');
    if (tray) {
        tray.textContent = '';
        const hint = document.createElement('p');
        hint.className = 'tray-hint';
        hint.textContent = '点「摇卦」，三枚铜钱落定成一爻';
        tray.appendChild(hint);
    }
}

// ---------- 卦盘渲染（与工具站 /liuyao/ 同一套古法并排式） ----------
function yaoBar(yang) {
    const s = document.createElement('span');
    s.className = 'yao ' + (yang ? 'yang' : 'yin');
    s.appendChild(document.createElement('i'));
    if (!yang) s.appendChild(document.createElement('i'));
    return s;
}

function cell(txt, cls) {
    const td = document.createElement('td');
    td.textContent = txt || '';
    if (cls) td.className = cls;
    return td;
}

function headCell(text, span, cls) {
    const th = document.createElement('th');
    th.textContent = text;
    th.colSpan = span;
    if (cls) th.className = cls;
    return th;
}

// 卦名表头：本宫（八纯卦）不标世次，余者标一世…五世/游魂/归魂
function guaLabel(g) {
    return g.name + '（' + g.gong + '）' + (g.palaceIndex ? '·' + g.gongShi : '');
}

export function renderLiuyaoChart(box, r) {
    if (!box) return;
    box.textContent = '';
    if (!r || !Array.isArray(r.yao) || !r.yao.length) {
        const p = document.createElement('p');
        p.className = 'ly-hint';
        p.textContent = '暂无卦象数据';
        box.appendChild(p);
        return;
    }

    const title = document.createElement('div');
    title.className = 'ly-title';
    title.textContent = r.benGua.name + (r.bianGua ? ' 之 ' + r.bianGua.name : '（六爻安静）');
    box.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'ly-meta';
    meta.textContent = `占问：${r.question || ''}　|　起卦 ${r.localTime || ''}（北京时）`
        + `　|　月建 ${r.yueJian || ''}月　日辰 ${r.riChen || ''}　旬空 ${(r.xunKong || []).join('')}`;
    box.appendChild(meta);

    const hasBian = !!r.bianGua;
    const table = document.createElement('table');
    table.className = 'ly-tab';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    hr.appendChild(headCell('六神', 1, 'ly-h-shen'));
    hr.appendChild(headCell(guaLabel(r.benGua), 3, 'ly-h-gua'));
    if (hasBian) hr.appendChild(headCell(guaLabel(r.bianGua), 2, 'ly-h-gua ly-h-bian'));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    [...r.yao].reverse().forEach(y => {
        const tr = document.createElement('tr');
        tr.appendChild(cell(y.liuShen, 'ly-shen'));
        tr.appendChild(cell(y.liuQin + y.ganZhi + y.wuXing, 'ly-qin'));
        const tdBar = document.createElement('td');
        tdBar.appendChild(yaoBar(y.yang));
        tr.appendChild(tdBar);
        const tdMark = document.createElement('td');
        tdMark.className = 'ly-mark';
        if (y.shiYing) {
            const sp = document.createElement('span');
            sp.className = 'shi-ying';
            sp.textContent = y.shiYing;
            tdMark.appendChild(sp);
        }
        if (y.dong) {
            const sp = document.createElement('span');
            sp.className = 'yao-dong';
            sp.textContent = y.val === 9 ? '○' : '×';
            tdMark.appendChild(sp);
        }
        tr.appendChild(tdMark);
        if (hasBian) {
            tr.appendChild(cell(y.bian.liuQin + y.bian.ganZhi + y.bian.wuXing, 'ly-qin ly-bian'));
            const tdB = document.createElement('td');
            tdB.appendChild(yaoBar(y.bian.yang));
            tr.appendChild(tdB);
        }
        tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    const wrap = document.createElement('div');
    wrap.appendChild(table);
    const note = document.createElement('p');
    note.className = 'ly-hint';
    note.textContent = '上爻居首行、初爻居末行。一长横为阳爻，断成两短横为阴爻；'
        + '○ 为老阳动（阳变阴），× 为老阴动（阴变阳），动爻变出之爻列在右侧变卦一栏。'
        + '变卦六亲仍以本卦卦宫五行为「我」推。'
        + (hasBian ? '' : '此卦六爻皆静，故无变卦。');
    wrap.appendChild(note);
    box.appendChild(wrap);
}

async function doCast() {
    const errBox = $('ly-error');
    if (errBox) errBox.textContent = '';
    try {
        const qEl = $('ly-question');
        const question = ((qEl && qEl.value) || '').trim();
        if (!question) throw new Error('请先填写占问之事');
        const tEl = $('ly-cast-time');
        const time = localStampToIso((tEl && tEl.value) || beijingNow());
        const tosses = collectTosses();
        await loadJieqi();
        const r = cast({ method: 'coins', tosses, question, time });
        _last = r;
        if (typeof _onCast === 'function') _onCast(r);
        return r;
    } catch (e) {
        if (errBox) errBox.textContent = e.message || '起卦失败';
        return null;
    }
}

export function initLiuyaoForm(opts) {
    _onCast = opts && opts.onCast;
    if (_inited) return;
    _inited = true;

    const t = $('ly-cast-time');
    if (t && !t.value) t.value = beijingNow();
    renderManual();
    renderTosses();
    renderPan();
    updateTossButton();
    setMode('toss');
    const rbInit = $('ly-btn-reset');
    if (rbInit) rbInit.style.display = 'none';

    const btnToss = $('ly-btn-toss');
    if (btnToss) btnToss.addEventListener('click', doToss);
    const btnReset = $('ly-btn-reset');
    if (btnReset) btnReset.addEventListener('click', resetTosses);
    const sw = $('ly-mode-switch');
    if (sw) sw.querySelectorAll('.mode-btn').forEach(b => {
        b.addEventListener('click', () => setMode(b.dataset.lymode));
    });
    const btnCast = $('ly-cast-btn');
    if (btnCast) btnCast.addEventListener('click', doCast);

    loadJieqi().catch(e => {
        const errBox = $('ly-error');
        if (errBox) errBox.textContent = e.message || '节气表载入失败';
    });
}

export function getLiuyaoLast() {
    return _last;
}

// 工具站带参跳转（from=liuyao&lq=&lt=&ls=）：把参数回填到六爻问事表单
export function applyLiuyaoPrefill(params) {
    const question = (params.get('lq') || '').trim().slice(0, 40);
    const time = (params.get('lt') || '').trim();
    const ls = (params.get('ls') || '').trim();
    if (!question || !/^[0-3]{6}$/.test(ls)) return null;
    const qEl = $('ly-question');
    if (qEl) qEl.value = question;
    const tEl = $('ly-cast-time');
    if (tEl && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(time)) tEl.value = time;
    _tosses = ls.split('').map(Number);
    setMode('toss');
    renderTosses();
    renderPan();
    updateTossButton();
    const rb = $('ly-btn-reset');
    if (rb) rb.style.display = _tosses.length < 6 ? 'none' : '';
    return { question, time: time || beijingNow(), tosses: _tosses.slice() };
}

// 带参落地：回填、起卦、返回卦象（由调用方接着去跑「卦象吉凶详解」）
export async function castFromPrefill(params) {
    const info = applyLiuyaoPrefill(params);
    if (!info) return null;
    return await doCast();
}
