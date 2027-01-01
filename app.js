'use strict';
const $ = s => document.querySelector(s);
const TX_KEY = 'web-ledger-transactions-v1';
const BUDGET_KEY = 'web-ledger-budget-v1';
let txs = load(TX_KEY, []);
let budget = Number(localStorage.getItem(BUDGET_KEY) || 0);
let view = new Date(); view.setDate(1);

function load(k, d){ try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save(){ localStorage.setItem(TX_KEY, JSON.stringify(txs)); localStorage.setItem(BUDGET_KEY, String(budget)); }
const won = n => Math.round(n).toLocaleString('ko-KR') + '원';
const pad = n => String(n).padStart(2,'0');
const monthKey = d => d.getFullYear() + '-' + pad(d.getMonth()+1);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);

/* ---------- 카드 문자 파싱 ---------- */
const CARD_PATTERNS = [
  [/현대카드/, '현대카드'],
  [/KB국민카드|국민카드|KB카드/, 'KB국민카드'],
  [/신한카드|신한체크|신한SOL/, '신한카드'],
  [/삼성카드/, '삼성카드'],
  [/롯데카드/, '롯데카드'],
  [/하나카드/, '하나카드'],
  [/우리카드/, '우리카드'],
  [/BC카드|비씨카드/, 'BC카드'],
];
/* ---------- 카테고리 (확정 9개: 식비·교통비·만남·공과금·쇼핑·문화·업무·생필·건강) ---------- */
// 사용자 선택 목록에 노출하는 9개 (이 순서 그대로)
const CATEGORIES = ['식비', '교통비', '만남', '공과금', '쇼핑', '문화', '업무', '생필', '건강'];
// 예전에 저장된 카테고리명 → 새 9개 매핑 (저장된 값은 건드리지 않고 집계·표시할 때만 맞춰 보여줌)
const CATEGORY_ALIASES = {
  '식비': '식비', '카페': '식비',
  '교통': '교통비', '교통비': '교통비',
  '만남': '만남',
  '공과금': '공과금', '통신': '공과금', '구독': '공과금',
  '쇼핑': '쇼핑',
  '문화': '문화', '문화/여가': '문화',
  '업무': '업무',
  '생활': '생필', '생활/미용': '생필', '생필': '생필',
  '의료': '건강', '건강': '건강',
  '기타': '기타',
};
// 모르는 옛 카테고리명은 그대로 둔다(데이터 손실 없음)
function normalizeCategory(c){
  const k = String(c == null ? '' : c).trim();
  if (!k) return '기타';
  return CATEGORY_ALIASES[k] || k;
}
// 가맹점 이름으로 자동 분류 (위에서 먼저 맞는 규칙 하나)
const CATEGORY_RULES = [
  ['건강', /병원|의원|치과|한의원|약국|클리닉|검진|헬스|필라테스|요가|영양제|물리치료|한약/],
  ['교통비', /주유|GS칼텍스|SK에너지|S-OIL|오일뱅크|택시|카카오T|버스|지하철|티머니|코레일|KTX|SRT|주차|통행료|하이패스|킥보드|따릉이|공항철도/],
  ['만남', /모임|회식|술집|호프|포차|이자카야|노래방|축의금|조의금|경조사|선물|꽃집|파티|동창|동호회|와인|상견례/],
  ['문화', /영화|CGV|메가박스|롯데시네마|공연|티켓|인터파크|예스24|교보문고|서점|도서|게임|넷플릭스|유튜브|티빙|왓챠|박물관|미술관|전시|도서관/],
  ['업무', /사무|문구|오피스|프린트|인쇄|복사|택배|우체국|렌탈|강의|교육|호스팅|도메인|클라우드|어도비|Adobe|노션|Notion/],
  ['생필', /다이소|생활용품|생필|세제|휴지|청소|욕실|주방|이케아|무인양품|수건|칫솔|샴푸/],
  ['쇼핑', /쿠팡|네이버페이|무신사|올리브영|한섬|아마존|테무|알리|백화점|아울렛|의류|옷|신발|가방/],
  ['공과금', /전기요금|한국전력|가스|수도|상수도|관리비|통신|SKT|KT\b|LGU|알뜰폰|인터넷|보험|요금/],
  ['식비', /스타벅스|커피|카페|투썸|메가커피|컴포즈|이디야|할리스|빽다방|식당|음식|배달|요기요|배민|쿠팡이츠|김밥|치킨|피자|버거|마트|편의점|GS25|CU|세븐일레븐|이마트|롯데마트|홈플러스|분식|국밥/],
];
function guessCategory(m){ for (const [c,r] of CATEGORY_RULES) if (r.test(m)) return c; return '기타'; }

function splitChunks(text){
  const clean = text.replace(/\r/g,'').trim();
  if (!clean) return [];
  // 줄 첫머리에 카드사 이름이 새로 등장하는 지점에서 분리 (여러 건 붙여넣기)
  // 줄 중간의 '토스뱅크 하나카드 Wide' 같은 문구에서는 자르지 않음
  const re = /(?=(?:^|\n)\s*(?:\[Web발신\]\s*\n)?\s*(?:현대카드|KB국민카드|국민카드|신한카드|신한체크|신한SOL|삼성카드|롯데카드|하나카드|우리카드|BC카드|비씨카드))/g;
  const parts = clean.split(re).map(s=>s.trim()).filter(Boolean);
  return parts.length ? parts : [clean];
}

function parseChunk(chunk){
  let card = '기타';
  for (const [re,name] of CARD_PATTERNS) if (re.test(chunk)) { card = name; break; }
  const isCancel = /승인취소|취소완료|결제취소/.test(chunk);
  // 금액: '누적' 줄 제외하고 첫 번째 금액
  let amount = 0;
  for (const line of chunk.split('\n')) {
    if (/누적|잔액|한도/.test(line)) continue;
    const m = line.replace(/,/g,'').match(/(\d{3,})\s*원/);
    if (m) { amount = Number(m[1]); break; }
  }
  if (!amount) return null;
  // 일시
  const now = new Date();
  let date = new Date(now);
  let m = chunk.match(/(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) date = new Date(+m[1], +m[2]-1, +m[3], +(m[4]||0), +(m[5]||0));
  else {
    m = chunk.match(/(\d{1,2})[\/.](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) {
      date = new Date(now.getFullYear(), +m[1]-1, +m[2], +(m[3]||0), +(m[4]||0));
      if (date - now > 864e5 * 180) date.setFullYear(date.getFullYear()-1);
    }
  }
  // 할부
  let installment = '일시불';
  const im = chunk.match(/(\d{1,2})\s*개월\s*할부|할부\s*(\d{1,2})\s*개월/);
  if (im) installment = '할부 ' + (im[1]||im[2]) + '개월';
  else if (/할부/.test(chunk)) installment = '할부';
  // 가맹점: 키워드 줄 제거 후 가장 그럴듯한 줄
  const skip = /Web발신|승인|취소|일시불|할부|누적|잔액|한도|님$|카드|체크|출금|입금|^\[|^\d|원$|포인트|문의|고객/;
  let merchant = '';
  const lines = chunk.split('\n').map(s=>s.trim()).filter(Boolean);
  for (const line of lines) {
    const cand = line
      .replace(/\[Web발신\]/g,'')
      .replace(/(현대카드|KB국민카드|국민카드|신한카드|신한체크|삼성카드|롯데카드|하나카드|우리카드|BC카드|비씨카드)/g,'')
      .replace(/[\d,]+\s*원/g,'')
      .replace(/\d{1,2}[\/.]\d{1,2}/g,'')
      .replace(/\d{1,2}:\d{2}/g,'')
      .replace(/일시불|할부\s*\d*\s*개월?|승인취소|승인|체크|출금/g,'')
      .replace(/[()\[\]]/g,' ')
      .replace(/\s+/g,' ').trim();
    if (cand.length >= 2 && !skip.test(cand) && !/^[가-힣]\*[가-힣]/.test(cand) && !/님$/.test(cand)) { merchant = cand; break; }
  }
  if (!merchant) merchant = card + ' 결제';
  return {
    id: uid(), type: isCancel ? 'refund' : 'expense', amount, merchant,
    date: date.toISOString(), card, category: guessCategory(merchant), installment,
    raw: chunk,
  };
}
/* ---------- 토스 앱 푸시알림 파싱 ---------- */
// 새 형식: 제목 "68,051원 결제" / 본문 "토스뱅크 하나카드 Wide | (주)한섬"
//          제목 "10,000원 출금" / 본문 "토스뱅크 통장 | 김철수"
//          제목 "50,000원 입금" / 본문 "토스뱅크 통장 | 홍길동"
// 옛 형식: 제목 "토스뱅크" / 본문 "스타벅스에서 5,600원 결제했어요"
const TOSS_TITLE_RE = /^\s*[\d,]+\s*원\s*(?:결제취소|승인취소|결제|출금|입금|송금|이체|자동이체|납부|취소|환불|보냄|보냈|받음|받았|차감)/;
// 혜택·캐시백·이벤트·광고 알림 (제목이 "금액+결제/출금/입금"이면 이 필터를 적용하지 않음)
const TOSS_BENEFIT_RE = /청구할인|캐시백|포인트\s*적립|적립\s*안내|혜택\s*(?:안내|알림|받|보기)|이벤트|쿠폰|프로모션|광고|당첨|설문|출석\s*체크|미션|리워드|추천\s*코드|할인\s*(?:안내|혜택|쿠폰|적용)/;
function tossAction(s){
  s = String(s || '');
  if (/취소|환불/.test(s)) return 'refund';
  if (/입금|받았|받음|송금받|들어왔/.test(s)) return 'income';
  if (/결제|출금|송금|이체|납부|자동이체|보냈|보냄|차감/.test(s)) return 'expense';
  return '';
}
function parseTossNotification(title, body){
  title = String(title || '').trim();
  body = String(body || '').trim();
  const text = [title, body].filter(Boolean).join('\n').trim();
  if (!text) return null;
  const tm = title.match(/([\d,]+)\s*원/);
  const titleAmount = tm ? Number(tm[1].replace(/,/g, '')) : 0;
  let type = tossAction(title);
  const strongTitle = titleAmount > 0 && !!type; // 제목이 "금액+결제/출금/입금"이면 정상 거래 알림
  // 옛 문장 형식("...원 결제했어요", "...원 보냈어요")도 거래 알림으로 인정
  const oldTxn = /[\d,]+\s*원\s*(?:결제|출금|입금|송금|이체)\s*(?:했어요|됐어요|되었어요|되었습니다|했습니다)|(?:보냈어요|받았어요|보냈습니다|받았습니다)/.test(body);
  if (!strongTitle && !oldTxn && TOSS_BENEFIT_RE.test(text)) return null; // 혜택·이벤트·광고 알림은 기록하지 않음
  if (!type) type = tossAction(body);
  if (!type) return null; // 결제·입출금 알림이 아니면 기록하지 않음
  // 금액: 제목 우선, 없으면 본문에서 '잔액/누적/한도' 제외하고 첫 금액
  let amount = titleAmount;
  if (!amount) {
    const plain = text.replace(/,/g, '');
    for (const m of plain.matchAll(/(\d{2,})\s*원/g)) {
      const before = plain.slice(Math.max(0, m.index - 6), m.index);
      if (/잔액|누적|한도/.test(before)) continue;
      amount = Number(m[1]); break;
    }
  }
  if (!amount) return null;
  // 본문이 "카드·수단 | 가맹점·상대" 형식이면 그대로 분리 (가맹점 안의 '|'도 보존)
  let card = '토스', merchant = '';
  const bar = body.indexOf('|');
  if (bar >= 0) {
    const head = body.slice(0, bar).trim();
    const tail = body.slice(bar + 1).trim();
    if (tail) { card = head || '토스'; merchant = tail; }
  }
  if (!merchant) {
    // 옛 문장 형식 가맹점/상대 추출
    const amt = '[\\d,]+\\s*원';
    const patterns = [
      new RegExp('^(.+?)에서\\s*' + amt + '\\s*(?:결제|출금)', 'm'),
      new RegExp('^(.+?)에\\s*' + amt + '\\s*(?:보냈|송금|이체)', 'm'),
      new RegExp('^(.+?)님(?:에게서|으로부터)\\s*' + amt, 'm'),
      new RegExp('^(.+?)님에게\\s*' + amt, 'm'),
      new RegExp('(?:출금|입금|결제|자동이체|납부)\\s*' + amt + '\\s+(.+)$', 'm'),
      new RegExp('^(.+?)\\s+' + amt + '\\s*(?:입금|출금|결제)', 'm'),
      new RegExp(amt + '\\s*(?:결제|출금|입금)[^\\n]*?[-·]\\s*(.+)$', 'm'),
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m && m[1]) {
        merchant = m[1].replace(/^(토스뱅크|토스)\s*/, '').replace(/님$/, '').trim();
        merchant = merchant.split(/\s*(?:잔액|현재|통장)/)[0].trim();
        if (merchant && !/^(토스뱅크|토스|결제|출금|입금)$/.test(merchant)) break;
        merchant = '';
      }
    }
  }
  if (!merchant) {
    const t = title.replace(/^[\d,]+\s*원\s*/, '').trim();
    merchant = (t && !/^토스(뱅크)?$/.test(t) && !/^(결제|출금|입금|취소|환불)$/.test(t))
      ? t.replace(/님$/, '')
      : (type === 'income' ? '토스 입금' : type === 'refund' ? '토스 취소' : '토스 결제');
  }
  return {
    id: uid(), type, amount, merchant,
    date: new Date().toISOString(), card,
    category: type === 'income' ? '기타' : guessCategory(merchant),
    installment: '일시불', raw: text,
  };
}
// 토스 알림: '토스'가 들어 있으면 카드사 이름(하나카드 등)이 있어도 토스 알림으로 봄
const isTossText = text => /토스/.test(text) ||
  (/결제했어요|보냈어요|받았어요/.test(text) && !CARD_PATTERNS.some(([re]) => re.test(text)));
function looksLikeToss(title, body){
  const t = String(title || '').trim();
  if (TOSS_TITLE_RE.test(t)) return true;
  return isTossText([t, String(body || '').trim()].filter(Boolean).join('\n'));
}
// 혜택·캐시백·이벤트·광고 알림인지 (제목이 "금액 결제"/"...원 결제했어요" 같은 정상 거래면 아님)
function isBenefitNotice(title, body){
  title = String(title || '').trim(); body = String(body || '').trim();
  if (TOSS_TITLE_RE.test(title)) return false;
  if (/[\d,]+\s*원\s*(?:결제|출금|입금|송금|이체)\s*(?:했어요|됐어요|되었어요|되었습니다|했습니다)|(?:보냈어요|받았어요)/.test(body)) return false;
  return TOSS_BENEFIT_RE.test([title, body].filter(Boolean).join('\n'));
}

function parseMessages(text){
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return [];
  // 토스 알림 한 건("N원 결제" 제목 + "카드 | 가맹점" 본문)이면 통째로 파싱
  const nl = clean.indexOf('\n');
  const firstLine = (nl >= 0 ? clean.slice(0, nl) : clean).trim();
  if (TOSS_TITLE_RE.test(firstLine)) {
    const t = parseTossNotification(firstLine, nl >= 0 ? clean.slice(nl + 1).trim() : '');
    return t ? [t] : [];
  }
  return splitChunks(clean).map(chunk =>
    looksLikeToss('', chunk) ? parseTossNotification('', chunk) : parseChunk(chunk)
  ).filter(Boolean);
}
function parseQueueDate(s){
  let m = s.match(/(\d{4})[-.\/ ]+(\d{1,2})[-.\/ ]+(\d{1,2})\.?\s*(오전|오후)?\s*(\d{1,2}):(\d{2})/);
  if (m) {
    let h = +m[5];
    if (m[4] === '오후' && h < 12) h += 12;
    if (m[4] === '오전' && h === 12) h = 0;
    return new Date(+m[1], +m[2]-1, +m[3], h, +m[6]);
  }
  const d = new Date(s);
  return isNaN(d) ? null : d;
}
// 잠금 상태 큐 파일: 한 줄에 "날짜|제목|본문" (날짜 형식 자유)
// - 본문 안의 '|'는 구분자로 쓰지 않음: 날짜=parts[0], 제목=parts[1], 본문=parts.slice(2).join('|')
// - 제목이 빈 줄("날짜||본문")은 옛 형식으로 최대한 해석, 해석 못 하면 조용히 건너뜀
function parseQueue(text){
  const out = [];
  let skipped = 0;
  const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts.length < 2) { skipped++; continue; }
    const dateText = parts[0].trim();
    const hasTitle = parts.length >= 3;
    const title = hasTitle ? parts[1].trim() : '';
    const body = parts.slice(hasTitle ? 2 : 1).join('|').trim();
    if (!body) { skipped++; continue; } // 본문이 비면 해석할 수 없음
    if (isBenefitNotice(title, body)) { skipped++; continue; } // 혜택·이벤트·광고 알림
    const t = looksLikeToss(title, body)
      ? parseTossNotification(title, body)
      : parseChunk(body);
    if (!t) { skipped++; continue; }
    const d = parseQueueDate(dateText);
    if (d) t.date = d.toISOString();
    out.push(t);
  }
  out.skipped = skipped;
  return out;
}
const dedupeKey = t => [t.type,t.amount,t.merchant,t.date.slice(0,16),t.card].join('|');
// 같은 구분·금액·가맹점·카드가 2분 안에 이미 있으면 중복으로 봄 (URL 연동 재실행 방지)
function isNearDuplicate(t){
  const time = new Date(t.date).getTime();
  return txs.some(x => x.type===t.type && x.amount===t.amount &&
    x.merchant===t.merchant && x.card===t.card &&
    Math.abs(new Date(x.date).getTime() - time) <= 120000);
}
function addTransactions(parsed){
  const existing = new Set(txs.map(dedupeKey));
  let added = 0, dup = 0;
  for (const t of parsed) {
    if (existing.has(dedupeKey(t)) || isNearDuplicate(t)) { dup++; continue; }
    existing.add(dedupeKey(t)); txs.push(t); added++;
  }
  if (added) save();
  return { added, dup };
}

/* ---------- JSON 내보내기/가져오기 (홈 화면 웹앱 ↔ Safari 동기화) ---------- */
function exportData(){
  return { app: 'paperfrag', version: 1, exportedAt: new Date().toISOString(), budget, transactions: txs.map(t => ({ ...t })) };
}
function normalizeTx(t){
  if (!t || typeof t !== 'object') return null;
  const type = ['expense','income','refund'].includes(t.type) ? t.type : null;
  const amount = Number(t.amount);
  const d = new Date(t.date);
  if (!type || !isFinite(amount) || amount <= 0 || isNaN(d)) return null;
  const merchant = String(t.merchant || '').trim() || '가맹점';
  return {
    ...t,
    id: (typeof t.id === 'string' && t.id) ? t.id : uid(),
    type, amount, merchant,
    date: d.toISOString(),
    card: String(t.card || '기타').trim() || '기타',
    category: String(t.category || (type === 'income' ? '기타' : guessCategory(merchant))),
    installment: String(t.installment || '일시불'),
  };
}
function parseImport(text){
  let data;
  try { data = JSON.parse(String(text || '').trim()); } catch { return null; }
  const list = Array.isArray(data) ? data
    : (data && Array.isArray(data.transactions) ? data.transactions
    : (data && Array.isArray(data.txs) ? data.txs : null));
  if (!list) return null;
  const normalized = list.map(normalizeTx);
  const valid = normalized.filter(Boolean);
  return {
    transactions: valid,
    invalid: normalized.length - valid.length,
    budget: Number(data && !Array.isArray(data) ? data.budget : 0) || 0,
  };
}
// 기존 내역을 지우지 않고 중복 없이 합침 (merge)
function mergeImport(text){
  const imp = parseImport(text);
  if (!imp) return null;
  const { added, dup } = addTransactions(imp.transactions);
  let budgetChanged = false;
  if (imp.budget > 0 && budget <= 0) { budget = imp.budget; budgetChanged = true; }
  if (budgetChanged || added) { save(); render(); }
  return { added, dup, total: imp.transactions.length, invalid: imp.invalid };
}

/* ---------- 렌더링 ---------- */
function monthTxs(d){ const k = monthKey(d); return txs.filter(t => monthKey(new Date(t.date)) === k); }
const sum = (list,type) => list.filter(t=>t.type===type).reduce((a,t)=>a+t.amount,0);

function render(){
  $('#monthLabel').textContent = view.getFullYear() + '년 ' + (view.getMonth()+1) + '월';
  const list = monthTxs(view);
  const expense = sum(list,'expense') - sum(list,'refund');
  const income = sum(list,'income');
  const prev = new Date(view); prev.setMonth(prev.getMonth()-1);
  const prevList = monthTxs(prev);
  const prevExpense = sum(prevList,'expense') - sum(prevList,'refund');
  $('#monthTotal').textContent = won(expense);
  $('#monthIncome').textContent = won(income);
  $('#netSpend').textContent = won(expense - income);
  const cmp = $('#prevCompare');
  if (prevExpense) {
    const diff = expense - prevExpense;
    const pct = Math.round(Math.abs(diff) / prevExpense * 100);
    cmp.textContent = diff === 0
      ? '지난달과 같아요'
      : '지난달 대비 ' + (diff > 0 ? '+' : '-') + won(Math.abs(diff)) + (pct ? ' (' + pct + '%)' : '');
    cmp.className = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
  } else {
    cmp.textContent = '지난달 내역 없음';
    cmp.className = '';
  }
  // 일별 차트 (한 달 전체 폭에 맞춰 표시, 날짜 라벨은 1·5·10…·말일만)
  const lastDay = new Date(view.getFullYear(), view.getMonth()+1, 0).getDate();
  const daily = Array(lastDay).fill(0);
  for (const t of list) {
    const d = new Date(t.date).getDate()-1;
    if (t.type==='expense') daily[d] += t.amount;
    if (t.type==='refund') daily[d] -= t.amount;
  }
  const max = Math.max(1, ...daily);
  const isThisMonth = monthKey(view) === monthKey(new Date());
  const today = new Date().getDate();
  $('#dailyChart').innerHTML = daily.map((v,i)=>{
    const day = i+1;
    const label = (day === 1 || day % 5 === 0 || (day === lastDay && lastDay % 5 !== 0 && lastDay % 5 !== 1)) ? day : '';
    const cls = 'bar' + (v <= 0 ? ' zero' : '') + (isThisMonth && day === today ? ' today' : '');
    return `<div class="${cls}" title="${day}일 ${won(v)}"><i style="height:${Math.max(2, Math.max(0, v) / max * 100)}%"></i><span>${label}</span></div>`;
  }).join('');
  // 합계 목록
  const byKey = key => {
    const map = {};
    for (const t of list) {
      if (t.type==='income') continue;
      const k = key === 'category' ? normalizeCategory(t[key]) : t[key];
      map[k] = (map[k]||0) + (t.type==='refund' ? -t.amount : t.amount);
    }
    return Object.entries(map).sort((a,b)=>b[1]-a[1]);
  };
  const catEntries = byKey('category');
  const catMax = Math.max(1, ...catEntries.map(e => e[1]));
  $('#catList').innerHTML = catEntries.length
    ? catEntries.map(([k,v])=>`<li><span class="nm">${escapeHtml(k)}</span><span class="tr"><i style="width:${v > 0 ? (v/catMax*100).toFixed(1) : 0}%"></i></span><strong>${won(v)}</strong></li>`).join('')
    : '<li class="none">내역 없음</li>';
  const cardEntries = byKey('card');
  $('#cardList').innerHTML = cardEntries.length
    ? cardEntries.map(([k,v])=>`<li><span>${escapeHtml(k)}</span><strong>${won(v)}</strong></li>`).join('')
    : '<li><span>내역 없음</span></li>';
  // 내역
  const q = $('#search').value.trim().toLowerCase();
  const shown = list
    .filter(t => !q || (t.merchant+' '+t.card+' '+t.category).toLowerCase().includes(q))
    .sort((a,b)=> new Date(b.date) - new Date(a.date));
  $('#empty').hidden = shown.length > 0;
  $('#txList').innerHTML = shown.map(t => {
    const d = new Date(t.date);
    const sign = t.type==='expense' ? '-' : '+';
    return `<li class="tx">
      <div class="info"><div class="merchant">${escapeHtml(t.merchant)}</div>
      <div class="meta">${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} · ${escapeHtml(t.card)} · ${escapeHtml(t.category)} · ${escapeHtml(t.installment||'일시불')}${t.type==='refund'?' · 환불':t.type==='income'?' · 수입':''}</div></div>
      <div class="amt ${t.type}">${sign}${won(t.amount)}</div>
      <div class="actions"><button data-edit="${t.id}">수정</button><button data-del="${t.id}">삭제</button></div>
    </li>`;
  }).join('');
}
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

/* ---------- 이벤트 ---------- */
$('#prevMonth').onclick = () => { view.setMonth(view.getMonth()-1); render(); };
$('#nextMonth').onclick = () => { view.setMonth(view.getMonth()+1); render(); };
$('#search').oninput = render;

$('#parseBtn').onclick = () => {
  const parsed = parseMessages($('#pasteBox').value);
  if (!parsed.length) { $('#parseResult').textContent = '인식된 결제 내역이 없어요. 문자 형식을 확인하세요.'; return; }
  const { added, dup } = addTransactions(parsed);
  render();
  $('#parseResult').textContent = added + '건 기록했어요.' + (dup ? ' 중복 ' + dup + '건은 제외했어요.' : '');
  if (added) $('#pasteBox').value = '';
};
$('#queueBtn').onclick = () => $('#queueFile').click();
$('#queueFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const parsed = parseQueue(await f.text());
  if (!parsed.length) {
    $('#parseResult').textContent = '큐 파일에서 인식된 내역이 없어요.' + (parsed.skipped ? ' (' + parsed.skipped + '줄 건너뜀)' : '');
    e.target.value = ''; return;
  }
  const { added, dup } = addTransactions(parsed);
  render();
  $('#parseResult').textContent = '잠금 중 쌓인 내역 ' + added + '건 기록했어요.'
    + (dup ? ' 중복 ' + dup + '건 제외.' : '')
    + (parsed.skipped ? ' 인식 못한 줄 ' + parsed.skipped + '건 건너뜀.' : '');
  e.target.value = '';
};
$('#pasteBtn').onclick = async () => {
  try { $('#pasteBox').value = await navigator.clipboard.readText(); }
  catch { $('#parseResult').textContent = '클립보드를 읽을 수 없어요. 직접 붙여넣어 주세요.'; }
};

function showMergeResult(r){
  if (!r) { $('#syncResult').textContent = '가계부 JSON이 아니에요.'; return; }
  const extra = (r.dup ? ' 중복 ' + r.dup + '건 제외.' : '') + (r.invalid ? ' 잘못된 항목 ' + r.invalid + '건 건너뜀.' : '');
  $('#syncResult').textContent = r.added
    ? r.added + '건 합쳤어요.' + extra
    : (r.total ? '새로 합칠 내역이 없어요.' + extra : '가져올 내역이 없어요.' + extra);
}
$('#exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  const now = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = 'paperfrag-가계부-' + now.getFullYear() + '-' + pad(now.getMonth()+1) + '-' + pad(now.getDate()) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('#syncResult').textContent = '내역 ' + txs.length + '건을 JSON 파일로 내보냈어요.';
};
$('#copyJsonBtn').onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(exportData()));
    $('#syncResult').textContent = '내역 ' + txs.length + '건을 복사했어요. 다른 쪽에서 JSON 붙여넣기를 누르세요.';
  } catch {
    $('#syncResult').textContent = '클립보드에 복사할 수 없어요. JSON 내보내기를 쓰세요.';
  }
};
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = mergeImport(await f.text());
  showMergeResult(r);
  e.target.value = '';
};
$('#pasteJsonBtn').onclick = async () => {
  let text = '';
  try { text = await navigator.clipboard.readText(); }
  catch { $('#syncResult').textContent = '클립보드를 읽을 수 없어요.'; return; }
  showMergeResult(mergeImport(text));
};

function setCategorySelect(v){
  const sel = $('#fCategory');
  // 이전에 편집하면서 임시로 넣은 옛 카테고리 옵션은 지워 사용자 선택 목록을 9개로 유지
  [...sel.querySelectorAll('option[data-legacy]')].forEach(o => o.remove());
  const val = v == null ? CATEGORIES[0] : normalizeCategory(v);
  if (![...sel.options].some(o => o.value === val)) {
    const o = new Option(val, val); o.dataset.legacy = '1'; sel.add(o);
  }
  sel.value = val;
}
function setFormDate(){ const n=new Date(); $('#fDate').value = n.getFullYear()+'-'+pad(n.getMonth()+1)+'-'+pad(n.getDate())+'T'+pad(n.getHours())+':'+pad(n.getMinutes()); }
setFormDate();
$('#txForm').onsubmit = e => {
  e.preventDefault();
  const id = $('#fId').value;
  const data = {
    type: $('#fType').value, amount: Number($('#fAmount').value),
    merchant: $('#fMerchant').value.trim() || '직접 입력',
    date: new Date($('#fDate').value).toISOString(),
    card: $('#fCard').value, category: $('#fCategory').value,
    installment: $('#fInstallment').value,
  };
  if (id) { const t = txs.find(x=>x.id===id); if (t) Object.assign(t, data); }
  else txs.push({ id: uid(), ...data });
  save(); render(); resetForm();
};
function resetForm(){
  $('#txForm').reset(); $('#fId').value=''; $('#formTitle').textContent='직접 입력';
  $('#cancelEdit').hidden = true; setCategorySelect(); setFormDate();
}
$('#cancelEdit').onclick = resetForm;
$('#txList').onclick = e => {
  const editId = e.target.dataset.edit, delId = e.target.dataset.del;
  if (delId && confirm('이 내역을 삭제할까요?')) { txs = txs.filter(t=>t.id!==delId); save(); render(); }
  if (editId) {
    const t = txs.find(x=>x.id===editId); if (!t) return;
    $('#fId').value=t.id; $('#fType').value=t.type; $('#fAmount').value=t.amount;
    $('#fMerchant').value=t.merchant;
    const cardSel = $('#fCard');
    if (![...cardSel.options].some(o => o.value === t.card)) cardSel.add(new Option(t.card, t.card));
    cardSel.value=t.card; setCategorySelect(t.category);
    $('#fInstallment').value = (t.installment||'').startsWith('할부') ? '할부' : '일시불';
    const d=new Date(t.date);
    $('#fDate').value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
    $('#formTitle').textContent='내역 수정'; $('#cancelEdit').hidden=false;
    $('#txForm').scrollIntoView({behavior:'smooth'});
  }
};
/* ---------- URL 파라미터 연동 (토스 알림 단축어) ---------- */
// ?add=<알림 본문>&title=<알림 제목> 로 열리면 자동 기록하고 주소에서 파라미터를 지움
(function handleUrlAdd(){
  const params = new URLSearchParams(location.search);
  const add = params.get('add');
  if (!add) return;
  const title = params.get('title') || '';
  history.replaceState(null, '', location.pathname); // 새로고침 중복 방지
  let parsed;
  if (looksLikeToss(title, add)) parsed = [parseTossNotification(title, add)].filter(Boolean);
  else parsed = parseMessages((title ? title + '\n' : '') + add);
  if (!parsed.length) {
    $('#parseResult').textContent = looksLikeToss(title, add)
      ? '결제·입출금 알림이 아니라 기록하지 않았어요.'
      : '알림 내용을 인식하지 못했어요: ' + add;
    return;
  }
  const { added } = addTransactions(parsed);
  const t = parsed[0];
  render();
  $('#parseResult').textContent = added
    ? '토스 알림으로 ' + t.merchant + ' ' + won(t.amount) + ' 기록했어요.'
    : '이미 기록된 내역이라 중복으로 제외했어요.';
})();
/* ---------- 당겨서 새로고침 (Pull-to-Refresh) ---------- */
// 페이지 최상단에서 아래로 당기면(임계치 70px) 놓았을 때 location.reload()로 새로고침.
// iPhone Safari와 홈 화면 웹앱(standalone) 모두에서 동작한다.
(function initPullToRefresh(){
  const THRESHOLD = 70;  // 이만큼(px) 당기면 놓았을 때 새로고침
  const MAX_PULL = 110;  // 최대 늘어남 (임계치 넘는 부분은 강하게 저항)
  const ind = document.getElementById('ptrIndicator');
  const label = document.getElementById('ptrLabel');
  if (!ind || !label) return;

  let touchId = null, startX = 0, startY = 0, pulling = false, ready = false, busy = false, hiddenY = -48;

  const isField = el => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  // 가로 스크롤이 있는 내부 요소(예: 일별 지출 차트)에서 시작한 터치는 무시
  const inHScroll = el => {
    for (let n = el; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const ox = getComputedStyle(n).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 1) return true;
    }
    return false;
  };
  const distance = dy => dy <= THRESHOLD ? dy : Math.min(MAX_PULL, THRESHOLD + (dy - THRESHOLD) * 0.35);

  function paint(pull){
    ready = pull >= THRESHOLD;
    ind.classList.toggle('ready', ready);
    label.textContent = ready ? '놓으면 새로고침' : '당겨서 새로고침';
    ind.style.setProperty('--ptr-y', (hiddenY * (1 - Math.min(1, pull / THRESHOLD))).toFixed(1) + 'px');
  }
  function cleanup(){
    touchId = null; pulling = false; ready = false;
    document.removeEventListener('touchmove', onMove);
    document.removeEventListener('touchend', onEnd);
    document.removeEventListener('touchcancel', onCancel);
  }
  function collapse(){
    ind.classList.remove('dragging', 'ready');
    ind.style.removeProperty('--ptr-y');
    ind.classList.remove('show');
    label.textContent = '당겨서 새로고침';
    ind.setAttribute('aria-hidden', 'true');
    cleanup();
  }
  function onStart(e){
    if (busy) return;
    if (e.touches.length !== 1) return;
    if (window.scrollY > 0 || document.documentElement.scrollTop > 0) return;
    if (isField(e.target) || inHScroll(e.target)) return;
    const t = e.touches[0];
    touchId = t.identifier; startX = t.clientX; startY = t.clientY;
    pulling = false; ready = false;
    // 후보일 때만 non-passive touchmove를 붙여, 평상시 스크롤에는 간섭하지 않음
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onCancel, { passive: true });
  }
  function findTouch(list){
    for (let i = 0; i < list.length; i++) if (list[i].identifier === touchId) return list[i];
    return null;
  }
  function onMove(e){
    if (busy || touchId === null) return;
    const t = findTouch(e.touches);
    if (!t) return;
    const dy = t.clientY - startY, dx = t.clientX - startX;
    if (!pulling) {
      // 첫 움직임에서 바로 방향 판단: 아래로 당기는 중이 아니면(위로 밀기·가로 스와이프·스크롤됨) 양보
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || window.scrollY > 0) { cleanup(); return; }
      pulling = true;
      // 상단 바 바로 아래에서부터 내려오도록 위치를 맞춤(스크롤 최상단일 때만 시작하므로 바 높이를 그대로 씀)
      const topBar = document.querySelector('.top');
      ind.style.top = (Math.round(topBar ? topBar.getBoundingClientRect().bottom : 0) + 8) + 'px';
      hiddenY = -(ind.offsetHeight + 16);
      ind.classList.add('show', 'dragging');
      ind.setAttribute('aria-hidden', 'false');
    }
    if (e.cancelable) e.preventDefault(); // 첫 touchmove부터 막아 iOS Safari 바운스·자체 새로고침 차단
    paint(distance(dy));
  }
  function finish(){
    if (busy) return;
    if (pulling && ready) {
      busy = true;
      ind.classList.remove('dragging', 'ready');
      ind.classList.add('busy', 'show');
      ind.style.setProperty('--ptr-y', '0px');
      label.textContent = '새로고침 중…';
      cleanup();
      setTimeout(() => location.reload(), 320);
      return;
    }
    collapse();
  }
  function onEnd(e){
    if (touchId === null) return;
    if (e.touches && e.touches.length && findTouch(e.touches)) return; // 다른 손가락이 남아 있음
    finish();
  }
  function onCancel(){
    if (busy) return;
    collapse();
  }
  document.addEventListener('touchstart', onStart, { passive: true });
  // 뒤로 가기로 bfcache 복원된 경우 '새로고침 중…' 상태가 남지 않게
  window.addEventListener('pageshow', e => { if (e.persisted) { busy = false; collapse(); } });
})();
render();
// 테스트/디버깅용
window.__ledger = {
  parseMessages, parseTossNotification, parseChunk, parseQueue, addTransactions,
  exportData, parseImport, mergeImport, normalizeTx, normalizeCategory, guessCategory, CATEGORIES, CATEGORY_ALIASES,
  get txs(){return txs;}, get budget(){return budget;},
};
