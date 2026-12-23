// 六爻纳甲装卦引擎（浏览器 ESM）
// 装卦规则源自 Ariakitty/liuyao-engine（MIT，见同目录 LICENSE-liuyao.txt），规则依《增删卜易》《卜筮正宗》。
// 本站改动：月建改用 jieqi.json（1900—2100 十二节交节时刻，lunar_python 1.4.8 生成，精确到秒），
// 与八字排盘「按交节时刻换月」口径一致；原引擎的 2025—2027 日粒度硬编码表已删除。
'use strict';

function rnd01() {
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return buf[0] & 1;
}

const GAN = ['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
const ZHI = ['子','丑','寅','卯','辰','巳','午','未','申','酉','戌','亥'];
const ZHI_WUXING = { 子:'水',亥:'水',寅:'木',卯:'木',巳:'火',午:'火',申:'金',酉:'金',辰:'土',戌:'土',丑:'土',未:'土' };
const GONG_WUXING = { 乾:'金',坎:'水',艮:'土',震:'木',巽:'木',离:'火',坤:'土',兑:'金' };

// 初爻到上爻：1 为阳、0 为阴。键按“下卦三爻 + 上卦三爻”。
const TRIGRAMS = {
  '111':'乾', '010':'坎', '001':'艮', '100':'震',
  '011':'巽', '101':'离', '000':'坤', '110':'兑'
};
const TRIGRAM_SYMBOL = { 乾:'天',坎:'水',艮:'山',震:'雷',巽:'风',离:'火',坤:'地',兑:'泽' };

// 八宫六十四卦表；数组位置同时决定世次。
const PALACES = {
  乾:['乾为天','天风姤','天山遁','天地否','风地观','山地剥','火地晋','火天大有'],
  坎:['坎为水','水泽节','水雷屯','水火既济','泽火革','雷火丰','地火明夷','地水师'],
  艮:['艮为山','山火贲','山天大畜','山泽损','火泽睽','天泽履','风泽中孚','风山渐'],
  震:['震为雷','雷地豫','雷水解','雷风恒','地风升','水风井','泽风大过','泽雷随'],
  巽:['巽为风','风天小畜','风火家人','风雷益','天雷无妄','火雷噬嗑','山雷颐','山风蛊'],
  离:['离为火','火山旅','火风鼎','火水未济','山水蒙','风水涣','天水讼','天火同人'],
  坤:['坤为地','地雷复','地泽临','地天泰','雷天大壮','泽天夬','水天需','水地比'],
  兑:['兑为泽','泽水困','泽地萃','泽山咸','水山蹇','地山谦','雷山小过','雷泽归妹']
};
const HEX_INFO = {};
for (const [gong, names] of Object.entries(PALACES)) {
  names.forEach((name, palaceIndex) => { HEX_INFO[name] = { gong, palaceIndex }; });
}
const SHI_BY_INDEX = [6,1,2,3,4,5,4,3];
// 八宫内的世次名，palaceIndex 直接定位；本宫（八纯卦）一般不标
const GONG_SHI = ['本宫','一世','二世','三世','四世','五世','游魂','归魂'];

// 纳甲全表，严格分内卦/外卦。
const NAJIA = {
  乾:{ inner:['甲子','甲寅','甲辰'], outer:['壬午','壬申','壬戌'] },
  坎:{ inner:['戊寅','戊辰','戊午'], outer:['戊申','戊戌','戊子'] },
  艮:{ inner:['丙辰','丙午','丙申'], outer:['丙戌','丙子','丙寅'] },
  震:{ inner:['庚子','庚寅','庚辰'], outer:['庚午','庚申','庚戌'] },
  巽:{ inner:['辛丑','辛亥','辛酉'], outer:['辛未','辛巳','辛卯'] },
  离:{ inner:['己卯','己丑','己亥'], outer:['己酉','己未','己巳'] },
  坤:{ inner:['乙未','乙巳','乙卯'], outer:['癸丑','癸亥','癸酉'] },
  兑:{ inner:['丁巳','丁卯','丁丑'], outer:['丁亥','丁酉','丁未'] }
};

const LIUSHEN = {
  甲:['青龙','朱雀','勾陈','螣蛇','白虎','玄武'], 乙:['青龙','朱雀','勾陈','螣蛇','白虎','玄武'],
  丙:['朱雀','勾陈','螣蛇','白虎','玄武','青龙'], 丁:['朱雀','勾陈','螣蛇','白虎','玄武','青龙'],
  戊:['勾陈','螣蛇','白虎','玄武','青龙','朱雀'],
  己:['螣蛇','白虎','玄武','青龙','朱雀','勾陈'],
  庚:['白虎','玄武','青龙','朱雀','勾陈','螣蛇'], 辛:['白虎','玄武','青龙','朱雀','勾陈','螣蛇'],
  壬:['玄武','青龙','朱雀','勾陈','螣蛇','白虎'], 癸:['玄武','青龙','朱雀','勾陈','螣蛇','白虎']
};

const MONTH_BRANCHES = [
  ['小寒','丑'],['立春','寅'],['惊蛰','卯'],['清明','辰'],['立夏','巳'],['芒种','午'],
  ['小暑','未'],['立秋','申'],['白露','酉'],['寒露','戌'],['立冬','亥'],['大雪','子']
];

// { "2026": { "小寒":"01-05T16:23", ... } }，由 /liuyao/jieqi.json 注入
let JIE_QI = null;

export function setJieqi(table) { JIE_QI = table; }
export function jieqiReady() { return !!JIE_QI; }

function pad2(n) { return String(n).padStart(2, '0'); }

// 本站口径：北京固定 UTC+8。不走 Intl 时区，因为 Intl 会套上中国 1986—1991 的夏令时偏移，
// 把用户填的钟表时间悄悄加一小时（跨午夜还会改日辰，连带六神与旬空）。
function beijingParts(date) {
  const u = new Date(date.getTime() + 8 * 3600000);
  return { year: u.getUTCFullYear(), month: u.getUTCMonth() + 1, day: u.getUTCDate(),
           hour: u.getUTCHours(), minute: u.getUTCMinutes(), second: u.getUTCSeconds() };
}

function parseTime(value) {
  const date = value == null ? new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('time 必须是有效 ISO 时间字符串');
  const p = beijingParts(date);
  return { date, year: p.year, month: p.month, day: p.day,
           hm: `${pad2(p.hour)}:${pad2(p.minute)}`,
           hms: `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`,
           dateKey: `${p.year}-${p.month}-${p.day}` };
}

function dayGanzhi(year, month, day) {
  // 锚点：2026-01-01 为乙亥日（香港天文台年历核验）。以 UTC 正午代表上海公历日。
  const anchor = Date.UTC(2026, 0, 1, 12);
  const target = Date.UTC(year, month - 1, day, 12);
  const days = Math.round((target - anchor) / 86400000);
  const index = ((11 + days) % 60 + 60) % 60;
  return GAN[index % 10] + ZHI[index % 12];
}

// 月建按精确交节时刻（到秒）切换：小寒前仍属上一年大雪后的子月。
function monthBranch(year, month, day, hms) {
  if (!JIE_QI) throw new Error('节气表尚未载入');
  const table = JIE_QI[String(year)];
  if (!table) throw new Error('该日期超出节气表范围（1900—2100 年）');
  const stamp = pad2(month) + '-' + pad2(day) + 'T' + hms;
  let branch = '子';
  for (const [jie, zhi] of MONTH_BRANCHES) if (stamp >= table[jie]) branch = zhi;
  return branch;
}

function hexagram(lines) {
  const inner = TRIGRAMS[lines.slice(0,3).join('')];
  const outer = TRIGRAMS[lines.slice(3,6).join('')];
  if (!inner || !outer) throw new Error('无法识别卦象');
  const prefix = inner === outer ? inner + '为' + TRIGRAM_SYMBOL[inner] : TRIGRAM_SYMBOL[outer] + TRIGRAM_SYMBOL[inner];
  const name = Object.keys(HEX_INFO).find(n => n.startsWith(prefix));
  const info = HEX_INFO[name];
  if (!info) throw new Error('八宫表缺少卦：' + name);
  return { name, inner, outer, gong:info.gong, gongWuXing:GONG_WUXING[info.gong],
           palaceIndex:info.palaceIndex, gongShi:GONG_SHI[info.palaceIndex] };
}

function liuQin(gong, element) {
  if (gong === element) return '兄弟';
  const generates = { 木:'火',火:'土',土:'金',金:'水',水:'木' };
  const overcomes = { 木:'土',土:'水',水:'火',火:'金',金:'木' };
  if (generates[gong] === element) return '子孙';
  if (generates[element] === gong) return '父母';
  if (overcomes[gong] === element) return '妻财';
  if (overcomes[element] === gong) return '官鬼';
  throw new Error('无法确定六亲');
}

function lineData(gua, refGongWuXing) {
  const gongWuXing = refGongWuXing || gua.gongWuXing;
  const ganZhi = NAJIA[gua.inner].inner.concat(NAJIA[gua.outer].outer);
  return ganZhi.map(gz => {
    const wuXing = ZHI_WUXING[gz[1]];
    return { ganZhi:gz, wuXing, liuQin:liuQin(gongWuXing, wuXing) };
  });
}

function xunKong(riChen) {
  const gi = GAN.indexOf(riChen[0]);
  const zi = ZHI.indexOf(riChen[1]);
  const start = (zi - gi + 12) % 12;
  return [ZHI[(start + 10) % 12], ZHI[(start + 11) % 12]];
}

export function cast(input) {
  if (!input || !['coins','random'].includes(input.method)) throw new Error("method 必须是 'coins' 或 'random'");
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  if (!question) throw new Error('question 必填');
  let tosses;
  if (input.method === 'random') tosses = Array.from({length:6}, () => rnd01() + rnd01() + rnd01());
  else {
    if (!Array.isArray(input.tosses) || input.tosses.length !== 6 || input.tosses.some(n => !Number.isInteger(n) || n < 0 || n > 3)) throw new Error('tosses 必须是含 6 个 0—3 整数的数组（初爻到上爻）');
    tosses = input.tosses.slice();
  }
  /* 《增删卜易》单拆重交口径（背为阳）：一背为单7、二背为拆8、三背为重9、三字为交6。
     tosses 存的是字面（正面）数，故按字数查表：0字(3背)=9、1字=8、2字=7、3字=6 */
  const values = tosses.map(n => [9,8,7,6][n]);
  const primary = values.map(v => v === 7 || v === 9 ? 1 : 0);
  const changed = primary.map((v,i) => values[i] === 6 || values[i] === 9 ? 1-v : v);
  const ben = hexagram(primary);
  const hasMoving = values.some(v => v === 6 || v === 9);
  const bian = hasMoving ? hexagram(changed) : null;
  const benLines = lineData(ben);
  // 化出之爻的六亲以本卦卦宫为「我」推（《增删卜易》例式），不按变卦自身宫
  const bianLines = bian ? lineData(bian, ben.gongWuXing) : null;
  const t = parseTime(input.time);
  const riChen = dayGanzhi(t.year,t.month,t.day);
  const shi = SHI_BY_INDEX[ben.palaceIndex];
  const ying = ((shi + 2) % 6) + 1;
  const yao = values.map((val,i) => {
    const dong = val === 6 || val === 9;
    const row = { pos:i+1, val, dong, yang:primary[i] === 1, ...benLines[i],
                  liuShen:LIUSHEN[riChen[0]][i], shiYing:i+1 === shi ? '世' : i+1 === ying ? '应' : null };
    // 变卦整列都要出（图式是两卦并排），六亲仍以本卦卦宫论；静卦无变列
    if (bian) row.bian = { ...bianLines[i], yang:changed[i] === 1 };
    return row;
  });
  const guaOut = (g, lines) => ({ name:g.name, gong:g.gong+'宫', gongWuXing:g.gongWuXing,
                                  gongShi:g.gongShi, palaceIndex:g.palaceIndex, lines });
  return {
    question, method:input.method, tosses, time:t.date.toISOString(), localTime:`${t.year}-${String(t.month).padStart(2,'0')}-${String(t.day).padStart(2,'0')} ${t.hm}`,
    yueJian:monthBranch(t.year,t.month,t.day,t.hms), riChen,
    xunKong:xunKong(riChen), benGua:guaOut(ben, benLines),
    bianGua:bian ? guaOut(bian, bianLines) : null, yao
  };
}
