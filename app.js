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
const CATEGORY_RULES = [
  ['카페', /스타벅스|커피|카페|투썸|메가커피|컴포즈|이디야|할리스|빽다방/],
  ['식비', /식당|음식|배달|요기요|배민|쿠팡이츠|김밥|치킨|피자|버거|마트|편의점|GS25|CU|세븐일레븐|이마트|롯데마트|홈플러스/],
  ['교통', /주유|택시|버스|지하철|카카오T|주차|통행료|충전|GS칼텍스|SK에너지|S-OIL/],
  ['의료', /병원|의원|약국|치과|한의원/],
  ['통신', /통신|SKT|KT|LGU|알뜰폰/],
  ['문화/여가', /영화|CGV|메가박스|공연|티켓|넷플릭스|유튜브|게임/],
  ['쇼핑', /쿠팡|네이버페이|무신사|올리브영|다이소|아마존|테무|알리/],
  ['생활', /전기|가스|수도|관리비|보험/],
];
function guessCategory(m){ for (const [c,r] of CATEGORY_RULES) if (r.test(m)) return c; return '기타'; }

function splitChunks(text){
  const clean = text.replace(/\r/g,'').trim();
  if (!clean) return [];
  // 카드사 이름이 새로 등장하는 지점에서 분리 (여러 건 붙여넣기)
  const re = /(?=(?:\[Web발신\]\s*)?(?:현대카드|KB국민카드|국민카드|신한카드|신한체크|삼성카드|롯데카드|하나카드|우리카드|BC카드|비씨카드))/g;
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
// 예: 제목 "토스뱅크" / 본문 "스타벅스에서 5,600원 결제했어요"
//     "출금 5,600원 GS25", "홍길동님에게 10,000원 보냈어요", "김철수님에게서 50,000원 받았어요"
function parseTossNotification(title, body){
  const text = [title, body].filter(Boolean).join('\n').trim();
  if (!text) return null;
  // 금액: '잔액' 뒤 금액은 제외하고 첫 금액
  let amount = 0;
  for (const m of text.replace(/,/g,'').matchAll(/(\d{2,})\s*원/g)) {
    const before = text.replace(/,/g,'').slice(Math.max(0, m.index - 6), m.index);
    if (/잔액|누적|한도/.test(before)) continue;
    amount = Number(m[1]); break;
  }
  if (!amount) return null;
  if (/청구할인|할인받아|할인받았|혜택 안내/.test(text)) return null;
  // 구분: 취소/환불 > 입금/받음 > 출금/결제/보냄
  let type = 'expense';
  if (/결제취소|취소됐|취소되었|환불/.test(text)) type = 'refund';
  else if (/입금|받았|송금받|들어왔/.test(text)) type = 'income';
  else if (/출금|결제|보냈|송금|이체|자동이체|납부|차감/.test(text)) type = 'expense';
  else return null; // 결제/입출금 알림이 아니면 기록하지 않음
  // 가맹점/상대 추출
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
  let merchant = '';
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      merchant = m[1].replace(/^(토스뱅크|토스)\s*/,'').replace(/님$/,'').trim();
      // 잔액 안내 등 뒷부분 제거
      merchant = merchant.split(/\s*(?:잔액|현재|통장)/)[0].trim();
      if (merchant && !/^(토스뱅크|토스|결제|출금|입금)$/.test(merchant)) break;
      merchant = '';
    }
  }
  if (!merchant) {
    // 제목이 토스가 아니면 제목을 상대/가맹점으로 사용
    const t = (title || '').trim();
    merchant = (t && !/^토스(뱅크)?$/.test(t)) ? t.replace(/님$/,'')
      : (type === 'income' ? '토스 입금' : '토스 결제');
  }
  return {
    id: uid(), type, amount, merchant,
    date: new Date().toISOString(), card: '토스',
    category: type === 'income' ? '기타' : guessCategory(merchant),
    installment: '일시불', raw: text,
  };
}
const isTossText = text => /토스|결제했어요|보냈어요|받았어요/.test(text) &&
  !CARD_PATTERNS.some(([re]) => re.test(text));

function parseMessages(text){
  return splitChunks(text).map(chunk =>
    isTossText(chunk) ? parseTossNotification('', chunk) : parseChunk(chunk)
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
function parseQueue(text){
  const out = [];
  for (const line of text.replace(/\r/g,'').split('\n')) {
    const parts = line.split('|');
    if (parts.length < 2) continue;
    const dateText = parts[0].trim();
    const title = parts.length >= 3 ? parts[1] : '';
    const body = parts.slice(parts.length >= 3 ? 2 : 1).join('|');
    const t = parseTossNotification(title, body) || parseChunk(body);
    if (!t) continue;
    const d = parseQueueDate(dateText);
    if (d) t.date = d.toISOString();
    out.push(t);
  }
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
  $('#netInfo').textContent = '순지출 ' + won(expense - income);
  $('#prevCompare').textContent = prevExpense
    ? '지난달 ' + won(prevExpense) + ' 대비 ' + (expense >= prevExpense ? '+' : '-') + won(Math.abs(expense-prevExpense))
    : '지난달 내역 없음';
  $('#budgetInput').value = budget || '';
  if (budget > 0) {
    const left = budget - expense;
    $('#budgetLeft').textContent = won(left);
    $('#budgetInfo').textContent = '예산 ' + won(budget) + ' 중 ' + Math.round(expense/budget*100) + '% 사용';
    const now = new Date();
    const isThisMonth = monthKey(view) === monthKey(now);
    const lastDay = new Date(view.getFullYear(), view.getMonth()+1, 0).getDate();
    const remainDays = isThisMonth ? Math.max(1, lastDay - now.getDate() + 1) : lastDay;
    $('#dailyAllowance').textContent = won(Math.max(0,left) / remainDays);
  } else {
    $('#budgetLeft').textContent = '-'; $('#budgetInfo').textContent = '예산을 설정하세요';
    $('#dailyAllowance').textContent = '-';
  }
  // 일별 차트
  const lastDay = new Date(view.getFullYear(), view.getMonth()+1, 0).getDate();
  const daily = Array(lastDay).fill(0);
  for (const t of list) {
    const d = new Date(t.date).getDate()-1;
    if (t.type==='expense') daily[d] += t.amount;
    if (t.type==='refund') daily[d] -= t.amount;
  }
  const max = Math.max(1, ...daily);
  $('#dailyChart').innerHTML = daily.map((v,i)=>
    `<div class="bar" title="${i+1}일 ${won(v)}"><i style="height:${Math.max(2, v/max*100)}%"></i><span>${i+1}</span></div>`).join('');
  // 합계 목록
  const byKey = key => {
    const map = {};
    for (const t of list) {
      if (t.type==='income') continue;
      map[t[key]] = (map[t[key]]||0) + (t.type==='refund' ? -t.amount : t.amount);
    }
    return Object.entries(map).sort((a,b)=>b[1]-a[1]);
  };
  const sumHtml = entries => entries.length
    ? entries.map(([k,v])=>`<li><span>${escapeHtml(k)}</span><strong>${won(v)}</strong></li>`).join('')
    : '<li><span>내역 없음</span></li>';
  $('#catList').innerHTML = sumHtml(byKey('category'));
  $('#cardList').innerHTML = sumHtml(byKey('card'));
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
$('#saveBudget').onclick = () => { budget = Number($('#budgetInput').value || 0); save(); render(); };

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
  if (!parsed.length) { $('#parseResult').textContent = '큐 파일에서 인식된 내역이 없어요.'; return; }
  const { added, dup } = addTransactions(parsed);
  render();
  $('#parseResult').textContent = '잠금 중 쌓인 내역 ' + added + '건 기록했어요.' + (dup ? ' 중복 ' + dup + '건 제외.' : '');
  e.target.value = '';
};
$('#pasteBtn').onclick = async () => {
  try { $('#pasteBox').value = await navigator.clipboard.readText(); }
  catch { $('#parseResult').textContent = '클립보드를 읽을 수 없어요. 직접 붙여넣어 주세요.'; }
};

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
  $('#cancelEdit').hidden = true; setFormDate();
}
$('#cancelEdit').onclick = resetForm;
$('#txList').onclick = e => {
  const editId = e.target.dataset.edit, delId = e.target.dataset.del;
  if (delId && confirm('이 내역을 삭제할까요?')) { txs = txs.filter(t=>t.id!==delId); save(); render(); }
  if (editId) {
    const t = txs.find(x=>x.id===editId); if (!t) return;
    $('#fId').value=t.id; $('#fType').value=t.type; $('#fAmount').value=t.amount;
    $('#fMerchant').value=t.merchant; $('#fCard').value=t.card; $('#fCategory').value=t.category;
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
  const parsed = isTossText(title + '\n' + add)
    ? [parseTossNotification(title, add)].filter(Boolean)
    : parseMessages((title ? title + '\n' : '') + add);
  if (!parsed.length) {
    $('#parseResult').textContent = '알림 내용을 인식하지 못했어요: ' + add;
    return;
  }
  const { added, dup } = addTransactions(parsed);
  const t = parsed[0];
  $('#parseResult').textContent = added
    ? '토스 알림으로 ' + t.merchant + ' ' + won(t.amount) + ' 기록했어요.'
    : '이미 기록된 내역이라 중복으로 제외했어요.';
})();
render();
// 테스트/디버깅용
window.__ledger = { parseMessages, parseTossNotification, get txs(){return txs;} };
