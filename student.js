// 单词学习系统 · 学生端：本周学习、测验、错词本、拼图地图
const Stu = (() => {
  let D = null, tab = 'study';
  let queue = [], flipped = false, again = new Set(), mode = 'new';   // mode: new 本周还没练的＋今天要再练的 / all 再过一遍 / rev 今天的复习 / round 回顾周复习本轮
  let qWk = null;   // 第 3 版（B1）：现在这一队卡（本周词单的两种学习方式）是按哪一周的词单排的——排队列时记下，评分时带给服务器核对（页面的数据后来换没换都不影响）
  // 12-02（学考分开，数据库第 43 步）：XT()＝学生页读取里的 xt（学新词周、数据库到了第 43 步才是对象；没有就一律按老规矩，新说法、新按钮都不出现）；
  //   allTests()＝这一周所有的卷：原来的场次（D.tests，按计划一场一行，没开考的那一行没有卷号）＋追加测（xt.tests，每张都有卷号）。
  //   「找某一张卷」「有没有没交的卷」都用它，已有卷号的一律按卷号找；必考进度、顺序、「测验 x/y」仍只数 D.tests
  const XT = (d = D) => (d && d.xt && typeof d.xt === 'object' ? d.xt : null);
  const allTests = (d = D) => ((d && d.tests) || []).concat((XT(d) && XT(d).tests) || []);
  const byTid = (id, d = D) => (id ? allTests(d).find(y => y.id === id) : null) || null;
  // 登记卷号：追加测、已经有卷号的卷严格按卷号；普通场次第一次拿到卷号时，只登记到「同一场次、还没有卷号」的那一行
  const rowFor = r => { if (!r) return null; const x = byTid(r.id); if (x || r.kind === 'extra') return x; return (D.tests || []).find(y => y.kind === r.kind && !y.id) || null; };
  const openOther = x => allTests().find(y => y.started && !y.done && y !== x) || null;   // 除了 x 以外，这一周还有没有开了没交的卷
  // 12-03（学考分开第 2 版）：S43()＝数据库到了第 43 步（学生页读取里有 s43）。它和 xt 分开：xt 只在学新词周有（这一周有没有追加功能），
  //   s43 是「库认识追加测、接着考不受顺序限制」——回顾周也用它。没有 s43 时页面上不出现任何「追加测」的说法
  const S43 = (d = D) => !!(d && d.s43 === true);
  // 12-03（第 2 版，决定 1）：范围选项（xt.opts）和「现在能考几个」可能过期了——开卷、交卷、再来一组、第一次学会一个词以后置上（optAt＝当时的顺序号）；
  //   读到在那之后才发出的学生页读取（它的顺序号 _sq 更大）才清掉。还置着的时候：测验页新开卷的按钮写「正在核对……」、不写旧题数；
  //   万一点到了「开始」也先重读（tstart）。新网页在第 43 步的库上新开含周测的卷一律带范围，不带范围的卷只会来自旧网页
  let optAt = 0, evSeq = 0, optBusy = null;
  const optTouch = () => { if (XT()) optAt = ++evSeq; };
  function optSeen(d) { if (optAt && d && Number(d._sq) > optAt) optAt = 0; }
  const optWait = () => !!(XT() && optAt);
  // 12-03（第 3 版，复查第 2 轮决定 1）：测验页上只要有灰的「正在核对……」，要么真的有一次核对正在路上（optFlying），要么页面上看得到「重新读取」。
  //   · 用来解除灰按钮的读取（optSync、交卷成功后的读取、再来一组成功后的读取、这时点的「重新读取」）都走 optLoad：最多等 OPT_TMO，到时间按「网络太慢」的错处理；
  //   · 没有核对在路上、顶上也没有「重新读取」的提示（stale）时，灰按钮旁边直接画一个「重新读取」（optRetry，不靠 stale）；
  //   · 自动再核对只由明确的事件触发：进测验页、从答题／练习退回测验页、恢复联网、点「重新读取」——画页面本身不触发
  const OPT_TMO = 15000;
  let optFly = 0;
  const optFlying = () => !!optBusy || optFly > 0;
  const optRetry = () => optWait() && !optFlying() && !stale ? ' <button type="button" class="gbtn" data-act="reload" data-optretry="1">重新读取</button>' : '';
  let cntAt = 0;    // 第 3 版（A5）：这一页刚学出新词（第一次学的词）的时刻：从那以后回顾／季度／年测「现在能出几题」可能变了，读到更晚的数据才算数（0＝没有待更新的）
  // 复习本轮（回顾周）：点按钮时才单独读取（学生页打开时不读）；评分只在这次复习里起作用，不写学习记录，第一次评分时给今天打卡
  // RD = {week 哪一周, lo、hi 第几周到第几周, cards 卡片}；roundReq：取卡的请求编号（学生转去做别的时作废旧请求）；roundNone：哪一周取到 0 张卡
  let RD = null, roundBusy = false, roundReq = 0, roundNone = null, revStale = false;
  // 复习本轮的打卡：每次评分记下「哪一周、哪一天」要打卡，每一条单独存进这个浏览器（名字＝学生摘要＋周＋日，不存钥匙），
  // 服务器确认记上了那一天才删掉那一条；每次用时都重新扫一遍（另一个标签页存的也算）。存不进浏览器的只记在页面里（memMk），并提醒先别关页。
  // 关页重开、再复习一遍、下一次评分都会接着补。每一天单独发、单独确认（过了半夜两天各记各的）
  const khash = s => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  // 第 41 步（第 2 版）：PMK、PRD、PSEEN、PSEEN1 先按钥匙的摘要（和以前一样）；学生页读到学生的稳定标识（stu_load 的 me.id）以后换成按学生归组（grpUse），
  //   改了专属文字（自己改、老师代改）以后待补的打卡、复习进度、「看过」照样补发
  let PMK = 'vocab_rmark_' + khash(KEY) + '_';
  const memMk = new Map(), mkSending = new Set(), mkDone = new Set();   // 存不进浏览器的；正在发的；服务器已经确认的（周|日）
  let mkErr = '';
  // 第 39 步：复习本轮的进度（数据库跑过第 39 步才有：取卡的回复带 goal）。这一轮第一次复习某个词时记下「哪一周、哪一天、哪个词」，
  // 每个词单独一条存进这个浏览器（名字＝前缀＋周＋日＋词号，不存钥匙；另一个标签页存的也算、只删自己确认的那一条），
  // 按「周＋日」一起发给服务器（act＝done，顺带给那天打卡，和 mark 一样）；服务器确认了才删。存不进浏览器的只记在页面里（memRd）
  let PRD = 'vocab_rdone_' + PMK.slice(12);
  const memRd = new Map(), rdSending = new Set();
  // rdOk：这个页面里服务器确认过的「哪一周|哪个词 → 第一次复习的那天」（每次记进度的回复都并进来、取最早的那天）。
  //   只用来判断评分时这个词还要不要逐词记（rvOk）；页面上显示的「已经复习」只看 D.rg.done（见 rgPick、rgNow）
  const rdOk = new Map();
  let rdErr = '', rdOff = false;   // rdOff：服务器不认 done（数据库还没跑第 39 步）：这个页面里只打卡，和以前一样
  let revDone = new Map();   // 今天复习过的：词 → 评分时页面上的「今天」（第 39 步改成按日子记：换日时只清以前日子的，见 revPrune）
  let listView = false, pin = null;                                    // 「看本周全部词」列表；pin = 从列表里点的那张卡（排在最前面）
  // 11-28 方案甲第二批：cardView＝学习页签（study）这时显示卡片（专心模式，true）还是今天页（false）。只是显示方式：
  //   学习状态（mode、queue、again、pin、flipped、RD…）照旧在内存里，点 ×／Esc 回今天页、再点「接着…」还是原来那张、原来那一面
  let cardView = false;
  // qSeen：现在这一队列学生进卡片看过（只是显示用）。页面一打开就按 todo 排好了队列，可学生还没开始——这时今天页写「开始」不写「接着练」；
  //   进过卡片以后点 × 回来才算「现成的卡」（写「接着练（还剩 N 张）」、做完了才有「这一轮的小结」）；队列重建（resetQueue，含后台读取）就清掉，回到「开始」
  let qSeen = false;
  let rdRej = null;   // 复习本轮补记进度被服务器拒了（回复 rec＝false）的那一周：只用来显示「重新取卡」（startRound 重新取卡成功后清掉）
  let saving = false, starting = false, submitting = false, syncing = false, stored = true, canStore = true, stale = null, lastSync = Date.now();
  let T = null, ans = [], qi = 0;                                      // 进行中的测验
  // 进行中的练习（练本次错题、再练一遍错的、组后小练）：不算成绩、不改错词本。PR = {id, items, res 每题的结果, qi, sel, busy, title, back 练完回哪个页签}
  let PR = null, prStarting = false, prSeq = 0, prPend = null;
  // 刷题页（第 36 步）：DS = {opts 服务器给的能选什么, err 没读到, scope 刷哪些词, lv/t/st 再筛（Set，空＝不筛）, n 选的题数, custom 自己填的, cnt 符合条件有几题}
  // dSeq：读取能选什么的请求编号；dcSeq：数「符合条件有几题」的请求编号（后发的才算数）
  let DS = null, dSeq = 0, dcSeq = 0, dcTimer = 0, dLoading = false;
  // 第 37 步：dPre＝从词表「带去刷题」带过来的范围和档（刷题页读到能选什么以后套上）
  let dPre = null;
  // 全部词表（第 37 步，在「进度」页里点进去，tab＝words）：WL = {lv、st 筛选（Set）, q 搜索, sort 排序, off 第几个起, mask 遮住哪几样, open 点开的格子, res 服务器给的一页, err, busy}
  // wlSeq：读词表的请求编号（后发的才算数；离开词表页就作废还没回来的）；wlTimer：打字搜索时等一会儿再读
  let WL = null, wlSeq = 0, wlTimer = 0, cardBusy = false;
  // 题型表现（「进度」页）：TY = {r 服务器给的, err}；tyAll：看「全部」还是「最近几天」；测验页每场按题型：TT = {open 展开的场次, res 场次 → 结果, busy 正在读的}
  // 错词来源（错词本）：ES = {words 词 → 来源, err}；ESF 来源、题型筛选
  let TY = null, tySeq = 0, tyAll = false, ES = null, esSeq = 0;
  const TT = { open: new Set(), res: new Map(), busy: new Set() }, ESF = { src: new Set(), t: new Set() };
  // 当场判对错：res 服务器给的结果；srv 服务器上已经记下的题；pend 没收到确认的题 → 当时选的选项（网络断了、回复丢了，不知道记没记下）；
  // answering / fetching：正在等回复的那一次请求（带请求编号，旧请求回来时先核对，免得打乱后来的请求）
  let instant = false, res = [], srv = new Set(), pend = new Map(), answering = null, fetching = null, fetchBad = new Set(), reqNo = 0, checking = false, syncBad = false;
  const WAIT = 15000;                                                  // 判一题最多等 15 秒；等不到当作回复丢了（不知道记没记下）
  const memAns = new Map();                                            // 答案在这个页面里也留一份（浏览器存不了时还能接着考）
  const memRes = new Map();                                            // 当场判过的结果在这个页面里留一份（回看、接着考时不用再取）
  // 错词本页签上的数：服务器给的错词本＋这次打开后服务器确认「已经记进错词本」（判题回复 inbook）的词 → 确认的时间。
  // 重新读取回来时用服务器的列表校准：列表里已经有的、或者在读取发出之前就确认的（服务器说不在本里）都去掉，只留读取发出后才确认的
  const errNew = new Map();
  let ebRef = null, ebIds = new Set();
  const errN = () => {
    if (D.errbook !== ebRef) { ebRef = D.errbook; ebIds = new Set((D.errbook || []).map(c => c.id)); }
    let n = ebIds.size; for (const id of errNew.keys()) if (!ebIds.has(id)) n++; return n;
  };
  const unsaved = new Map();                                           // 答案没能存进浏览器的试卷 → 属于哪一周（关页面前要提醒）
  let loadSeq = 0, loadOk = 0;                                         // 读取的请求编号：先发后到的旧回复不用
  // ── 12-04 第二批「学新词和周测的节奏」（规格 §0）：下面这些只是显示用的内存状态，不上传、不接管返回键 ──
  // nStop：学新词的停顿页（null／{k:'grp', ids 这一组的词, x 出停顿那一刻今天学了几个}／{k:'goal'} 今天的目标完成了）
  // dayPend：已经读到服务器的新日子、可学生在卡片上所以先没换（存那个新日子）；在的时候新词照常存，但不数、不停
  let nStop = null, dayPend = null;
  // 周测：adv＝「马上到下一题」的倒计时凭据 {tid, i, stay, ms, at}，advT 它唯一的计时器；advGuard＝倒计时引起的那次前进的时刻（之后 400 毫秒内往前的动作不理）；
  //   stay＝「这一次停留」的编号（每到一道题、每出一次节点页加 1）；qNode＝每 20 题的节点页（null 或边界题号 20、40……）
  let adv = null, advT = 0, advGuard = 0, stay = 0, qNode = null;
  const ADV_OK = 800, ADV_PICK = 500, ADV_GUARD = 400;
  let freshTry = 0;   // 12-04（E2）：checkFresh 上次真的发出读取的时刻

  const cards = () => D.cards || [];
  // 12-01（全面检查 A6）：revBack＝每日复习这一遍里评了「不会」「不太确定」、放回队列的卡（词 → 卡）。服务器在评分的当下就把它排到明天了，
  //   同一天重新读到的 D.review 里不再有它——卡片内容留在这里，放回来再出时照样找得到；同一天的重新读取也不清掉它（见 newer）。换一遍（resetQueue）才清
  const revBack = new Map();
  const revPool = () => { const a = D.review || []; if (!revBack.size) return a; const has = new Set(a.map(c => c.id)); return a.concat([...revBack.values()].filter(c => !has.has(c.id))); };
  // 12-01（A10）：cardLate＝同一天重新读到了这张卡的新内容（老师改了释义、例句、提示），可学生正看着它的背面：先记着，离开这一面再换（见 lateFlush）
  const cardLate = new Map();
  const pool = () => mode === 'rev' ? revPool() : mode === 'round' ? (RD ? RD.cards : []) : cards();
  const revLeft = () => (D.review || []).filter(c => !revDone.has(c.id));
  const todo = () => cards().filter(c => !c.done).concat(cards().filter(c => c.done && c.again));
  const doneN = () => cards().filter(c => c.done).length;
  const unlearned = () => cards().filter(c => c.st === 'assigned');
  // ── 11-28 方案甲第二批：今天页＋专心模式（只是显示方式）──
  // cardOK：现在能不能显示卡片（和原来学习页的分流一样）：等待开课不能；每日复习（rev）在学新词周、回顾周都能（含「复习做完了」那张）；
  //   复习本轮（round）只在这一轮属于当前周时（含本轮完成卡、「今天的目标完成了」那一页）；本周词单（new／all）只在有本周词的学新词周
  const cardOK = () => {
    const w = D.week; if (!w || w.waiting || w.today < w.start) return false;
    if (mode === 'rev') return true;
    if (mode === 'round') return !!RD && RD.week === w.id;
    return w.kind === 'L' && cards().length > 0;
  };
  // 专心模式是哪一种：练习（PR）／正式测验（T，在测验页签）／卡片。正文、顶栏底栏收不收都按它，不会一边是专心栏一边是今天页
  const focusKind = () => PR ? 'prac' : (T && tab === 'test') ? 'quiz' : (tab === 'study' && cardView && cardOK()) ? 'card' : null;
  const onBack = () => focusKind() === 'card' && flipped;   // 学生正看着卡片背面（后台读取、打卡状态变了时不整页重画，免得打断读音）
  // 任何「改选画面」的动作先作废还没回来的出题、取卡（和点页签一样），免得晚到的回复把人拉进练习、卡片
  const leaveNow = () => { prStop(); dropRound(); };
  // 这一组点过「不会」「不太确定」、还在词单里的词（最多 40 个）：完成卡、今天页步骤、点「只练…」共用
  const groupIds = () => [...again].filter(id => pool().some(c => c.id === id) || cards().some(c => c.id === id)).slice(0, 40);
  const wdOf = d => '日一二三四五六'[new Date(d + 'T00:00:00').getDay()];
  const wide = () => window.innerWidth >= 960;
  const lsKey = id => 'vocab_ans_' + id;
  try { localStorage.setItem('vocab_probe', '1'); localStorage.removeItem('vocab_probe'); } catch (e) { canStore = false; }
  const save = () => {
    if (!T || tGone === T.id) return;   // 第 2 版：这张卷可能已经在另一个窗口交了（正在核对）：不往浏览器里写草稿
    memAns.set(T.id, ans.slice());
    try { localStorage.setItem(lsKey(T.id), JSON.stringify(ans)); stored = true; unsaved.delete(T.id); }
    catch (e) { stored = false; if (!instant) unsaved.set(T.id, T.week || D.week.id); }   // 当场判对错时答案记在服务器上，存不进浏览器也不会丢
  };
  // 恢复答到一半的答案：数量、选项都要对得上，不对的当没答
  const check = (a, items) => Array.isArray(a) && a.length === items.length ? a.map((x, i) => Number.isInteger(x) && x >= 0 && x < items[i].o.length ? x : null) : null;
  // 12-01（A4）：浏览器里存的那份是最新的（另一个窗口也往里存）：先用它，它没有的题再用这个页面里留的那份补
  const lsAns = (id, items) => { try { return check(JSON.parse(localStorage.getItem(lsKey(id)) || 'null'), items); } catch (e) { return null; } };
  //   第 3 版（复查第 2 轮建议 2）：这张卷还有没存进浏览器的答案（unsaved：存盘失败过、之后没有存成功）时反过来——页面里留的那份是新的，
  //   先用它（和答题过程中 draftPull 的优先级一致：不拿旧存盘值盖掉改过的题），它没答的题再用浏览器里那份补（别的窗口后来填的空题照样补进来）
  const restore = (id, items) => {
    const m = check(memAns.get(id), items), a = lsAns(id, items);
    if (a && m && unsaved.has(id)) return m.map((x, i) => x !== null ? x : a[i]);
    return a && m ? a.map((x, i) => x !== null ? x : m[i]) : (a || m);
  };
  // 12-01（A4）：交卷后看对错的卷，答案草稿只存在这个浏览器里。同一张卷开了两个窗口（标签页）时，各存各的会互相盖掉——
  //   每次存之前、窗口回到前台时、另一个窗口刚存过时（storage 事件）、交卷之前，都先把浏览器里最新的那份读回来（按题合并：浏览器里有答案的题以它为准）
  function draftPull() {
    if (!T || instant) return false;
    const a = lsAns(T.id, T.items); if (!a) return false;
    // 第 2 版：浏览器存不进草稿时（屏幕上刚选的没能存上，存着的是旧的）：存着的那份只用来补还没答的题，不盖掉屏幕上已经选的
    const keep = !stored || !canStore;
    let ch = false; a.forEach((v, i) => { if (v !== null && v !== ans[i] && !(keep && ans[i] !== null)) { ans[i] = v; ch = true; } });
    if (ch) memAns.set(T.id, ans.slice());
    return ch;
  }
  // 12-04（代码复查第 1 轮 8）：要重画的时候，「马上到下一题」的倒计时已经不成立了（比如另一个窗口把最后一道空题补上了）：先停掉——
  //   不然界面已经是普通按钮，按右方向键第一下却只是在消费那个倒计时。不重画时（草稿核对还没回来等）不动它
  const draftSync = () => { if (T && !instant && !submitting && draftPull() && tab === 'test' && !PR && !document.querySelector('.modal')) { if (adv && !advOk()) advStop(); render(); } };
  // 第 2 版：另一个窗口把这张卷的草稿删掉了＝那边交了卷（或者这张卷过期作废了）。这一页先不让再选、不再存草稿（不然一选就把已经交了的卷的草稿又写回浏览器），
  //   马上和服务器核对：已经交了→ newer 退出这张卷、清掉这一页留的答案、画出成绩；核对下来其实没交（草稿是被别的原因清掉的）→ 放开、把草稿存回去
  let tGone = null;
  async function draftCheck() {
    const st = await checkFresh(true);
    if (!T || tGone !== T.id) return;
    if (st === 'ok') { tGone = null; save(); if (tab === 'test' && !PR && !document.querySelector('.modal')) render(); }
    else if (st === 'fail') toast('这张卷可能已经在另一个窗口交了，现在没连上网、核对不了；连上以后再点一下选项', 5000);
  }
  window.addEventListener('storage', e => {
    if (!T || e.key !== lsKey(T.id)) return;
    if (e.newValue === null && e.oldValue !== null) { if (!instant) tGone = T.id; draftCheck(); return; }
    draftSync();
  });
  window.addEventListener('focus', draftSync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') draftSync(); });
  const forget = id => { memAns.delete(id); memRes.delete(id); unsaved.delete(id); if (tGone === id) tGone = null; try { localStorage.removeItem(lsKey(id)); } catch (e) {} };

  // 第 39 步：换了日子，只清以前日子评过的「今天复习过的」（后台读到新的一天以后、学生在新的一天已经评过的留着，做完回来不会再出）
  function revPrune(day) { for (const [id, d] of revDone) if (d !== day) revDone.delete(id); }
  // 换上新数据：日期变了就清掉「今天复习过的」；换周了就清掉已经过期的那些卷子的答案和关页提醒
  function apply(d) {
    if (D && D.week && d.week && d.week.today !== D.week.today) { revPrune(d.week.today); if (mode === 'rev') mode = 'new'; }
    applyData(d, false);
  }
  // 第 3 版（A5）：各场测验「现在能出几题」（tests 里的 cnt）换成了这一份数据里的：这一份是在「刚学出新词」之后才发出去读的，就不用再等更新了
  function cntSeen(d) { if (cntAt && d && Number(d._sent) > cntAt) cntAt = 0; }
  // 第 39 步：只换数据（quiet：后台重新读取落地时学生已经换了页签、学习方式或者翻了卡）——不动现在的学习方式、队列、正反面、不重画；
  //   换了日子要清的「今天复习过的」，等下一次换学习方式（resetQueue）时再清
  function applyData(d, quiet) {
    if (quiet && D && D.week && d.week && d.week.today !== D.week.today) revStale = true;
    if (D && D.week && d.week && d.week.id !== D.week.id) for (const [tid, wid] of [...unsaved]) if (wid !== d.week.id) { unsaved.delete(tid); memAns.delete(tid); }
    d.rg = rgFull(d.rg, d._rq, d.week && d.week.id);   // 第 39 步：回顾周的目标（学生页读取是「完整读取」，见 rgFull、rgPick）
    const dayCh = !!(D && D.week && d.week && d.week.today !== D.week.today);
    D = d; lastSync = Date.now();
    cntSeen(d); optSeen(d);
    if (dayPend && d.week && d.week.today >= dayPend) dayPend = null;   // 12-04（§2.1）：新的一天换到页面上了：之后学的新词照常数
    if (!(optWait() && stale)) stale = null;   // 12-03（第 3 版）：这一份数据没能解除「正在核对……」（它比标记还早发出）时，顶上的「重新读取」先留着，不冲掉
    if (dayCh) dDayReset();   // 第 2 版（B4）：换了一天：刷题页记着的「今天发了几题」是昨天的，清掉并重取（刷满的页面开着过夜，不会一直写「今天刷满了」）
    cardLate.clear();   // 12-01（A10）：整份换了，先记着的新内容不用了
    dueArm();           // 12-01（B1）：按新读到的这一周重新定「到点自动重读」的时刻
    exSetKinds(d.ex || null);   // 拓展例句哪几类开着（第 34 步起学生页读取会给）：所有卡片同步
  }
  // 第 39 步：回顾周「已经复习了几个」只有一个来源——D.rg.done：服务器确认过的、属于本轮词单（rk，服务器按本轮的词号算的指纹）的「词 → 第一次复习的那天」。
  // 新到一份目标（学生页读取、点「复习本轮」取卡、记进度、跨天重新取卡的回复都带）时：
  //   · 换了周（start 不同）：用新的。
  //   · 本轮词单变了（rk 不同，比如老师停用了词、改了学法）：不比时刻，只认「完整读取」（full：学生页读取、点「复习本轮」取卡，见 rgFull）——用它那份、丢掉旧词单的累积；
  //     记进度的回复里词单不一样：一律不改显示（只用来确认浏览器里没确认的记录），也不自动重新读取，只提示一句，等下一次完整读取。
  //   · 同一份词单：按词号累积（同一个词取最早的那天），只增不减（服务器上的进度本来就只增不减）；天数、每天几个这些设置取 ts 较晚的那份。
  function rgPick(old, nw, full) {
    const obj = g => !!g && typeof g === 'object', t = g => Number.isFinite(g.ts) ? g.ts : -1;
    if (!obj(nw)) return full ? nw : old;
    if (!obj(old) || old.start !== nw.start) return nw;
    if (old.rk !== nw.rk || !obj(old.done) || !obj(nw.done)) return full ? nw : old;
    const done = Object.assign({}, old.done);
    for (const id in nw.done) { const d = nw.done[id]; if (typeof d === 'string' && d && (!done[id] || d < done[id])) done[id] = d; }
    return Object.assign({}, t(nw) < t(old) ? old : nw, { done });
  }
  // 请求编号（rgSent：学生页读取、点「复习本轮」取卡、记进度，发出时各拿一个，越晚发的越大）；rgSeen：用过的最晚发出的完整读取。
  // 完整读取（学生页读取、取卡）带回的目标：比用过的那次晚发出的才算数（换词单、换设置都按它）；早发出、晚回来的只并同一份词单的进度（rgPick 的规则）。
  //   取到过 0 张卡（roundNone）以后，晚发出的完整读取明确本轮有词：清掉 0 张的标记，「复习本轮」照常能进
  let rgSent = 0, rgSeen = 0, rgDiff = false, roundNoneRq = 0;
  function rgFull(g, rq, wk) {
    const old = D ? D.rg : undefined;
    if (!Number.isFinite(rq) || rq < rgSeen) return rgDone(old, g);   // 较早发出的：只并同一份词单的逐词进度，天数这些设置不换
    rgSeen = rq; rgDiff = false;
    if (roundNone && roundNone === wk && rq > roundNoneRq && g && typeof g === 'object' && num(g.n) > 0) roundNone = null;
    return rgPick(old, g, true);
  }
  // 只并逐词进度：同一周、同一份词单才把 nw 的 done 并进 old（同一个词取最早的那天），其余都按 old
  function rgDone(old, nw) {
    const obj = g => !!g && typeof g === 'object';
    if (!obj(old)) return nw;   // 手上还没有：先用它
    if (!obj(nw) || old.start !== nw.start || old.rk !== nw.rk || !obj(old.done) || !obj(nw.done)) return old;
    return Object.assign({}, old, { done: rgPick(old, nw, false).done });
  }
  // 记进度的回复带的目标（不是完整读取）：同一份词单就并进来；词单指纹和手上的不一样、而且这次记进度是在用过的完整读取之后发出的（老师在这之后改了本轮的词）：
  //   不改显示、不自动重新读取，只在目标那一行提示「本轮的词有变化」（rgDiff），等学生去「进度」页、点「复习本轮」这类正常的完整读取
  function rgTake(g, rq) {
    const old = D.rg;
    D.rg = rgPick(old, g, false);
    if (old && typeof old === 'object' && old.start === g.start && old.rk !== g.rk && rq > rgSeen) rgDiff = true;
  }
  // 第 41 步（第 2 版）：待补记录按学生归组。G＝学生标识的摘要（前面加「u-」，和按钥匙算的摘要分开）。
  //   这台设备上记下「钥匙摘要 → 学生标识」（vocab_kmap，最多 30 条）；每次打开时，把属于这个学生的各把钥匙（这一把、以前在这台设备上用过的）名下
  //   还没补的打卡（vocab_rmark_）、复习进度（vocab_rdone_）、「看过」（vocab_seen1_）并到学生组里，再补发。数据库还没跑第 41 步（没有 me.id）时照旧按钥匙
  // 第 3 版：
  //   · 学生组直接用完整的 me.id（不再缩成短摘要，免得两个学生碰巧算成同一组）；vocab_kmap 的键前面加字母「h」（纯数字的键会被排到最前面，超过 30 条时会先被删）
  //   · 随身听、快刷的个人设置（vocab_lsset_、vocab_qfset_）、快刷续刷的位置（vocab_qfpos_）、会／不会小标（vocab_qfmk_）也跟着学生走：
  //     这四个存储名在这里（拿到学生标识以后）才定下来，按同一套映射把以前按钥匙存的并过来（学生组里已经有的优先，位置按时间取新的）
  const KMAP = 'vocab_kmap';
  function lsMove(from, to) {
    try {
      const ks = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(from)) ks.push(k); }
      for (const k of ks) { const v = localStorage.getItem(k); if (v !== null) localStorage.setItem(to + k.slice(from.length), v); localStorage.removeItem(k); }
    } catch (e) {}
  }
  // 一整份存的（随身听、快刷的设置、位置、小标）：from 的并进 to（to 已经有的项留着；pos＝快刷位置，同一组词取时间新的那条），然后删掉 from
  function lsMerge(from, to, pos) {
    try {
      const rd = k => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch (e) { return null; } };
      const a = rd(from); if (a === null) { localStorage.removeItem(from); return; }
      const b = rd(to) || {}, out = Object.assign({}, a);
      for (const k of Object.keys(b)) { if (!pos || !out[k] || !b[k] || num(b[k].at) >= num(out[k].at)) { delete out[k]; out[k] = b[k]; } }   // 学生组里的排在后面（快刷小标超过 3000 个时先删旧的）
      localStorage.setItem(to, JSON.stringify(out)); localStorage.removeItem(from);
    } catch (e) {}
  }
  function grpUse(d) {
    const sid = d && d.me && typeof d.me.id === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(d.me.id) ? d.me.id : ''; if (!sid) return;
    const G = 'u-' + sid;
    if (PMK === 'vocab_rmark_' + G + '_') return;   // 已经换过
    seenLS();   // 第 36 步网页存的「看过」整份列表：先按钥匙的组拆成每题一条，再一起并过去
    let map = {}; try { const v = JSON.parse(localStorage.getItem(KMAP) || 'null'); if (v && typeof v === 'object' && !Array.isArray(v)) map = v; } catch (e) {}
    for (const k of Object.keys(map)) if (!/^h/.test(k) || typeof map[k] !== 'string') delete map[k];
    // 第 4 版：这把钥匙的摘要已经归给了另一个学生（两把不同的钥匙算出同一个摘要）：分不清那个桶里的旧数据是谁的——
    //   标成「说不清」（!），谁都不自动合并，旧数据原样留着；以后也不再归给任何人
    const H = 'h' + khash(KEY), own = H in map && map[H] !== sid ? '!' : sid; delete map[H]; map[H] = own;   // 最近用的排在最后
    // 第 5 版：裁到 30 条时，标成「说不清」（!）的碰撞标记留着（旧数据还在原处，丢了标记以后可能被人认领）；这一条也不删
    const ks = Object.keys(map); if (ks.length > 30) ks.filter(k => map[k] !== '!' && k !== H).slice(0, ks.length - 30).forEach(k => { delete map[k]; });
    try { localStorage.setItem(KMAP, JSON.stringify(map)); } catch (e) {}
    for (const hk of Object.keys(map)) if (map[hk] === sid) {
      const h = hk.slice(1);
      for (const pre of ['vocab_rmark_', 'vocab_rdone_', 'vocab_seen1_']) lsMove(pre + h + '_', pre + G + '_');
      for (const pre of ['vocab_lsset_', 'vocab_qfset_', 'vocab_qfmk_', 'vocab_qfpos_', 'vocab_cardui_']) lsMerge(pre + h + '_', pre + G + '_', pre === 'vocab_qfpos_');   // 12-04：卡片的两个偏好（同汉字的词开着没有、慢速）也跟着学生走；当天记录（vocab_today_）不合并
    }
    PMK = 'vocab_rmark_' + G + '_'; PRD = 'vocab_rdone_' + G + '_'; PSEEN = 'vocab_seenq_' + G; PSEEN1 = 'vocab_seen1_' + G + '_';
    K_LS = 'vocab_lsset_' + G + '_'; K_QF = 'vocab_qfset_' + G + '_'; K_POS = 'vocab_qfpos_' + G + '_'; K_MK = 'vocab_qfmk_' + G + '_';
    K_UI = 'vocab_cardui_' + G + '_'; K_DAY = 'vocab_today_' + G + '_';
  }
  function start(d) { grpUse(d); $('app').dataset.role = 'stu'; document.documentElement.classList.add('stu-app'); if (!Number.isFinite(d._rq)) d._rq = ++rgSent; apply(d); resetQueue(); render(); flushMarks(); flushRound(); seenRetry(); rkResume(); }   // 上次没确认的打卡、复习本轮的进度、没报上的「看过」：打开页面就补；11-27：标上学生页（手机宽度时页签放到最下面）；第 41 步（第 3 版）：没确认的改文字接着核对
  // 读取一次：比后面发出的请求还晚回来的、比页面上已经显示的日期或周还旧的，都不用（返回 null）
  const behind = d => !!(D && D.week && d.week && (d.week.today < D.week.today || (d.week.today === D.week.today && d.week.no < D.week.no)));
  async function load(tmo) {   // tmo：最多等多少毫秒（只有解除「正在核对……」的读取才给，见 optLoad；别的读取不限）
    const my = ++loadSeq, sent = Date.now(), rq = ++rgSent, sq = ++evSeq;   // rq：第 39 步回顾周目标用的请求编号（和取卡、记进度共用，见 rgFull）；sq：这一次读取发出时的顺序号（见 optSeen）
    const d = await rpc('stu_load', { cv: CV }, tmo ? { obj: true, timeout: tmo } : { obj: true });
    if (my < loadOk || behind(d)) return null;
    loadOk = my; d._rq = rq; d._sent = sent; d._sq = sq;   // _sent：这一份是什么时候发出去读的（第 3 版 A5：判断它是不是比「刚学出新词」更晚，见 cntSeen）
    const ids = new Set((d.errbook || []).map(c => c.id));
    for (const [id, at] of errNew) if (ids.has(id) || at < sent) errNew.delete(id);
    return d;
  }
  // 重新读取；失败时保留现在的词单，页面上给一个「重新读取」
  // bg：回复触发的后台重新读取（服务器已经是新的一天、补记了以前的打卡等）——落地那一刻学生已经换了页签、学习方式、翻了卡、换了一张卡：只换数据，不重画、不动队列；
  //   页面没变：和从后台回来时的核对一样（newer：换日、换周照常更新，同一天只更新数据、正在学的这一轮不打乱）；读不到也不打扰
  const view = () => [tab, mode, RD ? RD.sess : 0, flipped, queue[0] || '', listView, cardView, T ? T.id : '', PR ? PR.id : ''].join('|');   // 11-28 第二批：加上卡片／今天页
  // 12-03（第 3 版）：optLoad＝解除「正在核对……」用的读取：有等待上限，在路上时记着（optFly）。reload 的第三个参数 opt＝这一次是这种读取
  async function optLoad() { optFly++; try { return await load(OPT_TMO); } finally { optFly--; } }
  async function reload(failMsg, bg, opt) {
    const v0 = bg ? view() : null, my0 = loadSeq + 1;   // 12-04（§6.1）：my0＝这一次读取的编号（load 一进去就同步地 ++loadSeq）
    try {
      const d = await (opt ? optLoad() : load());
      if (d) { if (!bg) { apply(d); resetQueue(); render(); } else if (view() !== v0) applyData(d, true); else newer(d); }
      else if (opt && optWait() && tab === 'test' && !T && !PR) render();   // 读回来的不能用（被更晚的读取顶掉、比页面旧）而按钮还灰着：重画，灰按钮旁边会有「重新读取」（optRetry）
      return true;
    }
    catch (e) {
      if (bg) return false;
      // 12-04（§6.1，学考分开留下的第 1 条）：这次有等待上限的读取超时了，可比它晚发出的读取已经落地、灰按钮也已经解除——不挂「…重新读取词单没成功」
      if (opt && loadOk > my0 && !optWait()) { if (tab === 'test' && !T && !PR) render(); return true; }
      stale = (failMsg || '重新读取没成功') + '（' + e.message + '）'; render(); return false;
    }
  }
  function resetQueue() {
    if (revStale) { revStale = false; revPrune(D.week.today); }   // 第 39 步：后台读到了新的一天（只换了数据）：换学习方式时才清以前日子的「今天复习过的」（新的一天已经评过的留着）
    // 复习本轮进行中：重新读取、换日都不打断（还是这一周就接着复习）；换周了就退出
    if (mode === 'round') { if (RD && D && D.week && RD.week === D.week.id) return; mode = 'new'; RD = null; }
    queue = (mode === 'rev' ? revLeft() : mode === 'all' ? cards() : todo()).map(c => c.id); flipped = false; again = new Set();
    qWk = D && D.week ? D.week.id : null;   // 第 3 版（B1）：这一队卡是哪一周的（评分时带给服务器核对，见 rate）
    revBack.clear();   // 12-01（A6）：换了一遍，上一遍放回来的卡不留
    qSeen = false;   // 11-28 第二批：队列重排了，今天页回到「开始」（只是显示）
    nStop = null;    // 12-04：队列重排了，停顿页不留
  }
  // 12-01（A10）：离开那张卡的背面以后，把先记着的新内容换上（学习状态那四项不动：它们另有更新的路）
  function lateFlush() {
    if (!cardLate.size) return;
    for (const [id, n] of [...cardLate]) {
      if (onBack() && queue[0] === id) continue;
      const c = cards().find(x => x.id === id);
      if (c) { const { st, done, again: ag, wrong, ...rest } = n; Object.assign(c, rest); }
      cardLate.delete(id);
    }
  }
  // 换到进度/错词本时，只更新这两页用到的数据；正在学的这一轮不动
  async function refreshSide(want) {
    let d; try { d = await load(); } catch (e) { fail(e); return; }
    if (!d) return;
    newer(d);   // 和其它读取走同一套：换周、换日、同一天各自处理（词单变了也会更新，不会被这次局部刷新挡掉）
  }
  // 12-03（第 2 版，决定 1）：把过期的范围选项重读回来（同时只跑一个）。读到了比标记更新的数据→true。
  //   走 newer（和别的读取一套：换周、换日、正在学的卡都照顾到）；没读到时，学生还停在测验页就在页面上挂「重新读取」（新开卷的按钮这时都是「正在核对……」）
  function optSync() {
    if (!optBusy) optBusy = (async () => {
      try { const d = await optLoad(); if (d && newer(d) !== 'defer' && stale && !optAt) { stale = null; if (!T && !onBack()) render(); } }   /* 读到了：上一次「没核对上」的提示收掉 */
      catch (e) { if (tab === 'test' && !T && !PR) stale = '题数没核对上（' + e.message + '）'; else fail(e); }
      finally { optBusy = null; }
      // 12-03（第 3 版）：核对结束了按钮还灰着（没读到、读回来的不能用、数据先没换上）：学生停在测验页就重画一次——
      //   顶上有「重新读取」的提示（stale），或者灰按钮旁边有「重新读取」（optRetry）。在练习、答题里不重画，退出来时会再核对（见 pexit、退出答题）
      if (optAt && tab === 'test' && !T && !PR) render();
      return !optAt;
    })();
    return optBusy;
  }
  // 拿到更新的数据：换周、换日、同一天（别的设备学过）分别处理
  function newer(d) {
    // 第 2 版（A4）：正在答的这张卷，服务器说已经交过了（另一个窗口、另一台设备交的）：退出这张卷、清掉这一页留的答案，下面照新数据画出成绩
    if (T && !submitting) { const x = byTid(T.id, d); /* 12-02：追加测也在里面找（allTests） */ if (x && x.done) { forget(T.id); T = null; toast('这场测验已经交过了（在另一个窗口或另一台设备上交的），成绩在测验页'); } }
    const weekChanged = d.week.id !== D.week.id || d.week.no !== D.week.no || d.week.waiting !== D.week.waiting;
    const dayChanged = d.week.today !== D.week.today;
    // 第 2 版（B1）：换日、换周的数据落地时再看一眼学生现在在干什么（发请求以后他可能进了卡片、点了评分）：
    //   · 评分正在保存：先不动，过一会儿再读；
    //   · 换周、学生在卡片上：回今天页并提示（不原地换成另一周的卡）；
    //   · 只是换日（还是这一周）、学生在每日复习／本周词单的卡片上（正面、背面都算）：这一页先不动（评分照常能存），等他退出卡片再重新读一次。
    //     复习本轮（回顾周）换日不换卡，照原来的马上更新、提示「点这里接着复习」
    // 12-04（§2.1）：新的一天先没换到页面上（dayPend）：在这期间学的新词照常存，但不算进「今天」、不出停顿页和目标页
    if ((weekChanged || dayChanged) && saving) { if (dayChanged) dayPend = d.week.today; dueLater(15000); return 'defer'; }
    if (weekChanged) {
      if (T && T.week !== d.week.id) {
        // 第 3 版：服务器已经确认换周了，手上这张卷是上一周的——
        //   （建议 5）先看它是不是其实已经交了（宽限里另一个窗口、另一台设备交的：交了卷马上换周，卷在「以前的成绩」里）：交了就不说「没有记成绩」；
        //   （建议 7）丢掉这张卷之前把它留在这个浏览器里的答案草稿也清掉（卷已经不能再答、再交了）。只在这里（确认换周以后）清，还没确认时不动
        const sub = (d.history || []).some(y => y.id === T.id);
        forget(T.id); T = null;
        toast(sub ? '这场测验已经交过了，现在是第 ' + d.week.no + ' 周（成绩在「以前的成绩」里）' : '上一周的测验已经结束（没交的没有记成绩），现在是第 ' + d.week.no + ' 周', 5000);
      }
      else if (!d.week.waiting) toast('已经到第 ' + d.week.no + ' 周了' + (focusKind() === 'card' ? '，刚才那张是上一周的卡，先回到今天页' : ''), focusKind() === 'card' ? 5000 : undefined);
      if (focusKind() === 'card') cardView = false;
      mode = 'new'; RD = null; revDone = new Map(); apply(d); resetQueue(); render(); return;
    }
    if (dayChanged) {
      if (focusKind() === 'card' && mode !== 'round') { dayPend = d.week.today; dueLater(60000); return 'defer'; }
      apply(d); if (!T) { resetQueue(); render(); }
      toast('新的一天，今天的复习和任务已经更新');
      if (mode === 'round' && RD && RD.week === d.week.id && RD.v39 && RD.sday !== d.week.today) { RD.newDay = true; if (!T && !onBack()) render(); }   // 第 39 步：这一轮的卡是以前的日子取的：复习本轮上面提示「点这里接着复习」（学生点了才重新取卡）
      return;
    }
    // 同一天：别的设备可能学过。词单没变就只更新每张卡的状态，正在学的这一轮顺序不打乱
    const ids = x => (x.cards || []).map(c => c.id).join();
    if (ids(d) !== ids(D) || mode === 'rev') {
      if (T || (tab === 'study' && flipped)) { ['map', 'errbook', 'stats', 'history', 'tests', 'xt', 'myplan', 'plans', 'req', 'ex', 'drill', 'wl', 'lq', 'me', 'adj'].forEach(k => D[k] = d[k]); /* 12-02：补 xt（读回来没有就照没有换上） */ D.s43 = d.s43; D.rg = rgFull(d.rg, d._rq, d.week.id); exSetKinds(d.ex || null); lastSync = Date.now(); cntSeen(d); optSeen(d);   // 12-01（A10）：补上 me（名字）、adj（老师调量的说明）；（B3）不再有同班同学 class
        if (!T && tab === 'study' && !cardView) render();   // 11-28 第二批：翻过背面、点 × 回到今天页（或词单）时，看得见的那一页照这一份重画（卡片、正反面不动）
        return; }   // tday 和 review 是同一次读到的，要换一起换（这里不换 review，tday 也不换）
      // 12-01（A6）：每日复习做到一半、队列里还有这一遍放回来的卡（评了「不会」「不太确定」，服务器已经把它排到明天）：
      //   同一天重新读到数据时不整队重排——放回来的卡留在原位，其余按服务器新的清单（别的设备评掉的去掉、新到期的接在后面）；again、小结照旧
      if (mode === 'rev' && queue.some(id => revBack.has(id))) {
        const q0 = queue.slice();
        apply(d);
        const fresh = revLeft().map(c => c.id), ok = new Set(fresh);
        queue = q0.filter(id => ok.has(id) || revBack.has(id)).concat(fresh.filter(id => !q0.includes(id)));
        if (queue[0] !== q0[0]) flipped = false;
        render(); return;
      }
      apply(d); resetQueue(); render(); return;
    }
    // 12-01（A10）：同一个词的释义、例句、提示也跟着换（老师在词库里改过）；学生正看着背面的那一张先只换学习状态，内容等离开这一面再换（lateFlush）
    const by = Object.fromEntries(d.cards.map(c => [c.id, c]));
    cards().forEach(c => { const n = by[c.id]; if (!n) return; if (onBack() && queue[0] === c.id) { Object.assign(c, { st: n.st, done: n.done, again: n.again, wrong: n.wrong }); cardLate.set(c.id, n); } else { cardLate.delete(c.id); Object.assign(c, n); } });
    ['map', 'errbook', 'stats', 'history', 'tests', 'xt', 'review', 'week', 'myplan', 'plans', 'req', 'ex', 'drill', 'wl', 'lq', 'tday', 'me', 'adj'].forEach(k => D[k] = d[k]);
    D.rg = rgFull(d.rg, d._rq, d.week.id);   // 第 39 步：回顾周的目标（学生页读取是「完整读取」）
    exSetKinds(d.ex || null);   // 同一天的局部重读也带上新的开关状态
    D.s43 = d.s43; lastSync = Date.now(); cntSeen(d); optSeen(d);
    // 从列表里点过来、排在最前面的那张卡（可能已经练过）留在最前面
    if (mode === 'new' && !flipped) { const need = todo().map(c => c.id), set = new Set(need), keep = pin && queue[0] === pin ? pin : null; queue = queue.filter(id => set.has(id) || id === keep).concat(need.filter(id => !queue.includes(id))); }
    if (!T && !onBack()) render();
  }
  // 从后台回到这个页面（微信里隔天打开等）：日期变了、或者隔了 5 分钟以上，就和服务器核对一次
  // 返回：'skip' 这次没读（正忙、或者不用读）／'fail' 没读到（断网）／'defer' 读到了、但学生正在卡片上先没换（见 newer）／'ok'
  async function checkFresh(force) {
    if (!D || syncing || submitting || saving || starting || document.querySelector('.modal')) return 'skip';
    // 第 3 版（复查第 2 轮建议 3）：宽限里、这台设备的时刻已经过了宽限最晚的时刻（宽限结束那一刻东京日期不变）：不按「5 分钟内读过就不读」跳过
    //   （锁屏、切到别的应用两三分钟正好跨过宽限结束，切回来马上核对；不用等闹钟）
    const gOver = !!(D.week && D.week.grace && D.week.gend) && Date.now() >= Date.parse(D.week.gend);
    if (!force && !gOver && tokyoToday() === D.week.today && Date.now() - lastSync < 5 * 60 * 1000) return 'skip';
    // 12-04（E2）：设备的钟比服务器快、又在宽限末段时，gOver 一直为真：每次切回前台都会读一次——这条免跳过的路 30 秒内只读一次（闹钟 dueTry 是 force，不受影响）
    if (!force && gOver && Date.now() - freshTry < 30000) return 'skip';
    freshTry = Date.now();
    syncing = true;
    let d; try { d = await load(); } catch (e) { syncing = false; return 'fail'; }
    syncing = false; return d && newer(d) === 'defer' ? 'defer' : 'ok';
  }
  // 12-01（全面检查 B1）：页面一直开在前台跨过换日／换周的时刻（东京零点；在中国是 23:00）：到点自己重读一次，不用等学生切出去再回来。
  //   宽限里（截止前开考的卷还没交）再加一个时刻：宽限结束。正翻着卡背、正在存评分、正在交卷、开着弹窗时先不换，等这一步做完再来（每 15 秒看一次；评分存好也马上看）；
  //   正在答卷不算打断（newer 本来就不动正在答的卷，换周了才收掉它）
  let dueTimer = 0, duePend = false;
  function dueNext() {
    const now = Date.now(), mid = (Math.floor((now + 9 * 3600000) / 86400000) + 1) * 86400000 - 9 * 3600000;
    const ge = D && D.week && D.week.grace && D.week.gend ? Date.parse(D.week.gend) : NaN;
    return Number.isFinite(ge) && ge > now && ge < mid ? ge : mid;
  }
  function dueArm() {
    clearTimeout(dueTimer); duePend = false; dueHold = false;
    if (!D || $('app').dataset.role !== 'stu') return;
    dueTimer = setTimeout(() => { duePend = true; dueTry(); }, Math.min(2147000000, Math.max(1000, dueNext() - Date.now() + 2500)));
  }
  // 第 2 版：先记下「到点该重读」，过 ms 毫秒再试；dueHold＝因为学生在卡片上才等着的（退出卡片时 render 会马上叫它，见 render 末尾）
  let dueRetry = 0, dueHold = false;
  function dueLater(ms) { duePend = true; dueHold = true; clearTimeout(dueTimer); dueTimer = setTimeout(dueTry, ms); }
  async function dueTry() {
    if (!duePend || !D) return;
    clearTimeout(dueTimer);
    if (saving || submitting || starting || syncing || document.querySelector('.modal')) { dueTimer = setTimeout(dueTry, 15000); return; }
    dueHold = false;
    const st = await checkFresh(true);
    if (st === 'defer') return;   // 学生在卡片上：newer 已经记下、定好了下一次（退出卡片时马上再读）
    // 第 2 版：这一次没读成（断网、正好在忙）——过 20 秒再读；读成了、可读回来的还是「没到点」的样子（这台设备的钟比服务器快：还是前一天，或者宽限该结束了
    //   服务器还说在宽限里）——也过 20 秒再读。一共最多再试 30 次（约 10 分钟），不会一直试，也不会一次不成就排到第二天
    const td = tokyoToday(), ge = D && D.week && D.week.grace && D.week.gend ? Date.parse(D.week.gend) : NaN;
    const early = !!(td && D && D.week && td > D.week.today) || (Number.isFinite(ge) && Date.now() >= ge);
    if ((st !== 'ok' || early) && dueRetry < 30) { dueRetry++; clearTimeout(dueTimer); duePend = true; dueTimer = setTimeout(dueTry, 20000); return; }
    dueRetry = 0; dueArm();
  }
  // 今天页「本周还剩 X 小时 X 分」（离截止不到 3 小时才写）：每半分钟只换这一行；刚进 3 小时、或者已经过点（等自动重读）时把今天页重画一次
  const WK_SOON = 3 * 3600000;
  function leftNote() {
    const w = D && D.week; if (!w || w.waiting || w.grace || w.today < w.start) return '';
    const lf = weekDlMs(w.end) - Date.now(); if (!(lf > 0 && lf <= WK_SOON)) return '';
    const open = (D.tests || []).some(x => !x.done && !tSkip(x));   // 12-04（E5）：「正在核对」的那一场也算
    return '<div class="note wkleft" id="wkleft">本周还剩 <b>' + leftTxt(lf) + '</b>：' + dlTxt(w.end) + ' 截止' + (open ? '，这周的测验要在这之前开考' : '') + '。</div>';
  }
  setInterval(() => {
    if (!D || $('app').dataset.role !== 'stu' || tab !== 'study' || PR || focusKind() || listView || document.querySelector('.modal')) return;
    const el = $('wkleft'), h = leftNote();
    if (el && h) { if (el.outerHTML !== h) el.outerHTML = h; } else if (!!el !== !!h) render();
  }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('app').dataset.role !== 'adm') checkFresh(); });
  window.addEventListener('pageshow', e => { if (e.persisted && $('app').dataset.role !== 'adm') checkFresh(); });
  window.addEventListener('focus', () => { if ($('app').dataset.role !== 'adm') checkFresh(); });

  // 11-28 方案甲：页签显示「今天」「我的」（内部 key 照旧 study、map）；顶上一行＝头像圆（名字第一个字）＋名字＋第几周（日期范围放在 hdate 里，手机上用样式藏起来，文字不变）＋连续天数橙色胶囊＋配色圆点（手机上胶囊放在第二行「第几周」的右边，给名字留出一行）
  const FLAME = '<svg class="fl" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.5 3-1.8 4.6-3.3 6.4C7.3 10.6 6 12.4 6 15a6 6 0 0 0 12 0c0-2.4-1.1-4.2-2.2-5.5-.3 1.3-1 2.3-2 2.7.4-3.6-.5-7.2-1.8-9.7z" fill="currentColor"/></svg>';
  function header() {
    const w = D.week, L = w.kind === 'L', en = errN();
    const tabs = [['study', '今天'], ['test', '测验'], ...(drillOn() || tab === 'drill' ? [['drill', '刷题']] : []), ['err', '错词本'], ['map', '我的']];
    return '<header class="top"><div class="wrap">' +
      '<div class="row"><div class="brand"><span class="brand-mark" aria-hidden="true">' + esc([...String(D.me.name || '')][0] || '言') + '</span><div class="brand-txt"><b>' + esc(D.me.name) + '</b><span>第 ' + w.no + ' 周 · ' + (L ? '学新词' : '回顾周') + '<span class="hdate"> · ' + md(w.start) + '～' + md(w.end) + '</span>' + (w.extended ? '（已延长）' : '') + '</span></div></div><div class="hdr-right">' + (D.stats ? '<span class="chip streak' + (D.stats.streak ? ' ok' : '') + '">' + FLAME + '连续 ' + D.stats.streak + ' 天</span>' : '') + themeBarHTML() + '</div></div>' +
      '<div class="seg nav-main" role="group" aria-label="切换">' + tabs.map(([k, n]) => '<button type="button" data-tab="' + k + '" aria-pressed="' + (tab === k || (k === 'map' && (tab === 'words' || tab === 'listen' || tab === 'flash'))) + '">' + navIcon(k) + '<span class="nl">' + n + '</span>' + (k === 'err' && en ? '<span class="nb"> ' + en + '</span>' : '') + '</button>').join('') + '</div>' +   // 全部词表、随身听、快刷在「我的」（原「进度」）里面；11-27：手机上这一排固定在屏幕最下面（错词本的数是角上的小红点，文字照旧「错词本 5」）
      '</div></header>';   // 11-28 第二批：「本周练过 x / y」那条进度去掉（今天页的大圈写这个数）
  }

  // 第 38 步：只有画面换到别的东西（换页签、换一题、换一张卡、翻面）时才停掉正在播的声音；同一题、同一张卡重画（判完对错、后台刷新）不打断。
  // 随身听那一页自己管播放（离开时停）
  let lastAk = null, lqQuiet = false;
  // 11-28 第二批：加上卡片／今天页（cardView）和专心模式是哪一种：点 × 的当下就停读音；再进原来那张卡的背面不自动重播（只有翻面 flip 才播）
  const audKey = () => [tab, PR ? PR.id + ':' + PR.qi : '', T ? T.id + ':' + qi : '', tab === 'study' ? mode + ':' + (queue[0] || '') + ':' + flipped + ':' + listView + ':' + cardView : '',
    focusKind() || '', LQ && tab === 'flash' ? LQ.i + ':' + LQ.flip : ''].join('|');
  function render() {
    if (lqQuiet && (tab === 'listen' || tab === 'flash')) return;   // 第 38 步：随身听、快刷后台核对时只换数据（见 lqCheck）
    const ak = audKey(); if (ak !== lastAk) { lastAk = ak; if (tab !== 'listen') stopAudio(); }
    lateFlush();   // 12-01（A10）：已经离开那张卡的背面了：把先记着的新内容换上
    let body = '';
    if (PR) body = pracHTML();
    else if (tab === 'study') {
      // 11-28 第二批：学习页签＝今天页／本周全部词／卡片（专心模式）。先校准：等待开课、回顾周、本周没有词时不显示本周全部词；
      //   卡片显示着、可后台读取换了周（等待周、回顾周、没有词）现在不能显示卡片了：回今天页（正文、顶栏底栏都按 cardOK，不会不一致）
      const w = D.week, wait = !!(w.waiting || w.today < w.start);
      if (listView && !(w.kind === 'L' && cards().length > 0 && !wait)) listView = false;
      if (cardView && !cardOK()) cardView = false;
      body = wait ? todayHTML() : cardView ? cardFocusHTML() : listView ? listHTML() : todayHTML();
    }
    else if (tab === 'test') body = testHTML();
    else if (tab === 'drill') body = drillHTML();
    else if (tab === 'err') body = errHTML();
    else if (tab === 'words') body = wordsHTML();
    else if (tab === 'listen' || tab === 'flash') body = lqHTML();
    else body = mapHTML();
    const fk = focusKind();
    if (nStop && !(fk === 'card' && mode === 'new')) nStop = null;   // 12-04：已经不在本周词单的卡片上（离开卡片的各条路）：停顿页不留
    // 这一队列进卡片看过了（今天页之后写「接着…」）。11-28 第三批（第二批复查第 2 轮建议 1）：每日复习只在确实显示一张词卡时才算——
    //   后台重读先到、本机停在正面时队列重排成空，画的是空队列的完成卡，不能把 qSeen 置真（不然点 × 回今天页会多出「这一轮的小结」）；本机评完最后一张时沿用已有标记
    if (fk === 'card' && (mode !== 'rev' || queue.length > 0)) qSeen = true;
    document.documentElement.classList.toggle('focus-on', !!fk);   // 专心模式：顶上一行和底栏收起（样式表），main 最上面是 × 和进度
    const nb2 = fk && body.includes('<div class="bar one nbar">') ? ' nb2' : '';   // 12-04：卡外两个按钮上下叠（停顿页、目标页、本周学完、节点页）：手机上正文底部按两行按钮留白
    $('app').innerHTML = header() + '<main class="wrap' + nb2 + '"' + uiAttrs(fk) + '>' + (fk ? fbarHTML(fk) : '') + (stale ? '<div class="warnbox">' + esc(stale) + ' <button class="gbtn" data-act="reload">重新读取</button></div>' : '') + body + '</main>';
    if (tab === 'test' && T && instant) needRes();
    if (!TY && !tyBusy && $('tybox') && tyHere()) tyLoad();   // 11-28：测验页画出了各题型正确率，可手上一次都没读过、也没在读：读一次（读失败时 TY 里留着出错的说明，不会一直重读）
    if (PR) prSeen();
    if (tab === 'words' && !PR) wlPaint();
    acAuto();
    sheetSync();
    fitFront();
    // 第 2 版（B1）：换日的数据因为学生在卡片上先没换（dueHold）：现在已经不在卡片上了（点了 ×、回了今天页、去了别的页签）——马上重新读一次
    if (dueHold && duePend && !saving && !(fk === 'card' && mode !== 'round')) { dueHold = false; clearTimeout(dueTimer); dueTimer = setTimeout(dueTry, 300); }
  }
  // 11-28 第二批：写在 main 上的测试用标记（一律 data-ui- 开头，点击分派里没有任何选择器会命中它们）：专心模式是哪一种、学习方式、现在这张卡、正反面（done＝完成卡，goal＝今天的目标完成了那一页）、
  //   正式测验的卷子和第几题、练习的编号和第几题
  function uiAttrs(fk) {
    const a = [];
    if (fk) a.push(['fk', fk]);
    // 12-04：rest＝学新词每 5 个停一下的那一页；goal 也包括学新词「今天的目标完成了」那一页
    //   left＝这一队还剩几张（12-04：卡片底下那条「还剩几个」去掉了，复习本轮右上角在目标没到时写「今天还差」，测试从这里读队列还剩几张）
    if (fk === 'card') a.push(['mode', mode], ['wid', queue[0] || ''], ['face', !queue.length ? 'done' : goalStop() ? 'goal' : nStop ? (nStop.k === 'grp' ? 'rest' : 'goal') : flipped ? 'back' : 'front'], ['left', queue.length]);
    if (fk === 'quiz') { a.push(['tid', T.id], ['qi', qi]); if (qNode !== null) a.push(['node', qNode]); if (adv && advOk()) a.push(['adv', '1']); }   // 12-04：节点页、「马上到下一题…」倒计时
    if (fk === 'prac') a.push(['pid', PR.id], ['pqi', PR.qi]);
    return a.map(([k, v]) => ' data-ui-' + k + '="' + esc(String(v)) + '"').join('');
  }
  // 专心模式最上面那一条：×（回到今天／退出测验／结束这组练习）、细进度条（0～100 的整数：队列空了才 100，还有卡最多 99）、文字、电脑上的键位说明
  function fbarHTML(fk) {
    let lab = '', cnt = '', p = 0, xl = '', keys = '', full = false, tk = [];   // 12-04：full＝进度条变绿；tk＝刻度的位置（百分比）
    const pc = (left, all) => !queue.length ? 100 : Math.max(0, Math.min(99, Math.floor((1 - left / Math.max(1, all)) * 100)));
    if (fk === 'card') {
      xl = '回到今天'; keys = '<kbd>空格</kbd> 翻面 · <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> 评分 · <kbd>Esc</kbd> 回今天';
      if (mode === 'rev') { lab = '今天复习'; cnt = '还剩 ' + queue.length; p = pc(queue.length, Math.max(queue.length, (D.review || []).length)); }
      else if (mode === 'round') {
        const g = RD && RD.v39 ? rgNow() : null;
        lab = '复习本轮'; cnt = g && g.target > 0 && g.today < g.target ? '今天还差 ' + (g.target - g.today) : '还剩 ' + queue.length;
        p = pc(queue.length, Math.max(queue.length, RD ? RD.cards.length : 0));
      } else if (mode === 'all') { lab = '再过一遍'; cnt = '还剩 ' + queue.length; p = pc(queue.length, cards().length); }
      else {
        // 12-04（§2.1）：本周词单写「今天 X / Y」（X＝这台设备今天第一次学的新词个数，Y＝X＋今天还差的，不小于 0），按 5 个一格画刻度；
        //   队列空了（完成卡）写「练过 / 总数」、绿条；只剩要再练的照旧「还剩 N」；今天开始前已经超过目标（Y＝0）只写「今天学了 X 个」
        const tc = todayCalc(); lab = '本周词单';
        if (!queue.length) { cnt = tc.done + ' / ' + tc.tot; p = 100; full = true; }
        else if (tc.notYet === 0) { cnt = '还剩 ' + queue.length; p = pc(todo().length, tc.tot); }
        else {
          const X = dayX(), Y = dayY(tc);
          if (Y > 0) { cnt = '今天 ' + X + ' / ' + Y; p = Math.min(100, Math.floor(X * 100 / Y)); full = X >= Y; const G = Math.ceil(Y / 5); if (G >= 2 && G <= 12) for (let i = 1; i < G; i++) tk.push(i * 500 / Y); }
          else { cnt = '今天学了 ' + X + ' 个'; p = 100; }
        }
      }
    } else if (fk === 'quiz') {
      const n = T.items.length, x = byTid(T.id) || (T.kind !== 'extra' ? (D.tests || []).find(y => y.kind === T.kind) : null);   // 12-02：先按卷号；追加测只按卷号
      xl = '退出测验'; keys = '<kbd>1–4</kbd> 选 · <kbd>←</kbd> <kbd>→</kbd> 换题 · <kbd>Esc</kbd> 退出';
      // 12-04（§5.6）：进度＝答过的题（qDone）÷ 题数；40 题以上（最多 12 段）每 20 题一格刻度
      lab = x ? tName(x) : (KN[T.kind] || '测验'); cnt = (qi + 1) + ' / ' + n; p = Math.round(answeredN() * 100 / n);
      if (n >= 40 && Math.ceil(n / 20) <= 12) for (let b = 20; b < n; b += 20) tk.push(b * 100 / n);
    } else {
      const n = PR.items.length;
      xl = '结束这组练习'; keys = '<kbd>1–4</kbd> 选 · <kbd>Esc</kbd> 结束';
      lab = PR.title; cnt = Math.min(PR.qi + 1, n) + ' / ' + n; p = Math.round(PR.res.filter(Boolean).length * 100 / n);
    }
    return '<div class="fbar"><button type="button" class="fx" data-act="fx" aria-label="' + xl + '">×</button>' +
      '<div class="fprog' + (full ? ' full' : '') + '" role="progressbar" aria-label="进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p + '"><i style="width:' + p + '%"></i>' + tk.map(x => '<span class="ftk" style="left:' + (+x.toFixed(2)) + '%"></span>').join('') + '</div>' +
      '<div class="fcount"><small>' + esc(lab) + '</small> <b>' + esc(cnt) + '</b></div><div class="fkeys" aria-hidden="true">' + keys + '</div></div>';
  }
  // 11-27：手机宽度时学习卡正面的高度跟着屏幕走：页面在最上面时，卡片下边停在「翻面看答案」那一条上面（最矮 150、最高 296 像素；词长、内容多时卡片自然变高），
  // 卡片里的词一打开就看得见，不会被下面的按钮条、页签挡住。电脑宽屏不动（照旧 296）。
  // 什么时候挪页面（都按词和按钮条的实际位置判断）：
  //   换到一张新卡（页面在最上面）：词被挡住就往下挪，刚好露出词（屏幕太矮、上面几块又多时）；
  //   同一张卡，屏幕尺寸变了（横竖屏、窗口变矮、浏览器工具条）、字体晚到、上面几块重画变高：原来正看得见词、变了以后被挡住，才挪到刚好露出词；
  //   学生自己往上滑看任务（词本来就没在看）、自己点开「本周任务」：不挪。
  //   复查第 2 轮：尺寸变了到真正挪之前，只要学生自己动了页面（摸屏、拖、滚轮、翻页键方向键，或者页面已经往上走了），这一次就不挪，只重算卡片高度——宁可少挪，不和学生抢页面。
  let fitKey = '', fitSeen = false, fitSize = '', fitY = 0, fitPend = null;   // fitY：上一次「稳定」时（没在变尺寸）页面滚到哪；fitPend：尺寸刚变、还没挪 { user 学生动过 }
  // 11-28 第二批：专心模式里最上面吸着 × 和进度那一条（.fbar）：词的上沿要在它的下沿下面才算看得见（ft＝它的下沿，没有就 0）；.bar 仍紧挨 #front
  const fitGeo = () => {
    const f = $('front'), w = f && f.querySelector('.big, .qfm'), bar = f && f.nextElementSibling; if (!w || !bar || !bar.classList.contains('bar')) return null;
    const fb = document.querySelector('main > .fbar');
    const a = w.getBoundingClientRect(), b = bar.getBoundingClientRect(), c = f.getBoundingClientRect(); return { wt: a.top, wb: a.bottom, bt: b.top, cb: c.bottom, ft: fb ? fb.getBoundingClientRect().bottom : 0 };
  };
  const fitVis = g => { if (!g) return false; const topGap = g.wt - g.ft; return topGap >= -1 && g.wb <= g.bt + 1; };
  function fitShow(all) {   // 往下挪到刚好露出词（all：新的一张卡，挪到整张卡都露出来）；放不下时以词为准（词的上沿留在屏幕里，词比空间还高时露出上沿）
    const g = fitGeo(); if (!g || (fitVis(g) && (!all || g.cb <= g.bt + 1))) return;
    const topGap = g.wt - g.ft;   // 词的上沿离吸顶那一条的下沿多远（判断和两个移动量都用它）
    const d = topGap < -1 ? topGap - 8 : Math.min((all ? Math.max(g.cb, g.wb) : g.wb) - g.bt + 10, topGap - 8);
    if (d) window.scrollBy(0, d);
  }
  const fitSz = () => window.innerWidth + 'x' + window.innerHeight;
  function fitMark() { fitSeen = fitVis(fitGeo()); fitSize = fitSz(); fitY = window.scrollY; }
  function fitFront(why) {
    const f = $('front'); if (!f) { fitKey = ''; fitSeen = false; fitPend = null; return; }
    const was = fitSeen && fitSize !== '', pend = why === 'size' ? fitPend : null;
    f.style.minHeight = '';
    if (window.innerWidth >= 960) { fitPend = null; fitMark(); return; }
    // 11-28 第二批：卡片只在专心模式里显示，底栏收起（nh＝0）；卡片下边停在翻面条上面，不再设 296 的上限（屏幕多高卡片就多高，最矮 150）
    const bar = f.nextElementSibling, nh = 0;
    const bh = bar && bar.classList.contains('bar') ? bar.getBoundingClientRect().height : 0;
    const top = f.getBoundingClientRect().top + window.scrollY, room = Math.floor(window.innerHeight - nh - bh - top - 12);
    f.style.minHeight = Math.max(150, room) + 'px';
    const key = mode + '|' + (queue[0] || ''), fresh = key !== fitKey;
    fitKey = key;
    requestAnimationFrame(() => {   // 等「评分后回到页面最上面」那一下之后再量、再挪
      if (pend && pend === fitPend) fitPend = null;
      if ($('front') !== f) return;
      const mine = pend && (pend.user || window.scrollY < fitY - 2);   // 尺寸变的这段时间学生自己动过页面、或者页面往上走了：这次不挪
      if (fresh ? window.scrollY < 4 : was && !mine) fitShow(fresh);
      fitMark();
    });
  }
  let fitT = 0, fitR = 0;
  window.addEventListener('resize', () => { if (!fitPend) fitPend = { user: false }; clearTimeout(fitT); fitT = setTimeout(() => fitFront('size'), 120); });
  // 11-28 第二批：宽度跨过 960（转屏、改窗口）：今天页一栏／两栏、卡片背面一栏／左右两半不一样，重画；开着的任务明细弹层按 sheetSync 关掉
  let wideNow = wide();
  window.addEventListener('resize', () => {
    const w = wide(); if (w === wideNow) return; wideNow = w;
    if (!D || $('app').dataset.role !== 'stu') return;
    if (tab === 'study' && !PR && (!focusKind() || onBack())) render(); else sheetSync();
  });
  const fitUser = () => { if (fitPend) fitPend.user = true; };
  ['touchstart', 'touchmove', 'wheel'].forEach(ev => window.addEventListener(ev, fitUser, { passive: true }));
  window.addEventListener('keydown', e => { if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ', 'Spacebar'].includes(e.key)) fitUser(); });
  // 学生自己滑动：记下现在看不看得见词、滚到哪（屏幕尺寸正在变的那一下不算，免得把「本来在看卡」冲掉）；尺寸刚变时页面往上走了＝学生自己往上滑
  window.addEventListener('scroll', () => {
    if (fitPend && window.scrollY < fitY - 2) fitPend.user = true;
    if (fitR || !$('front')) return;
    fitR = requestAnimationFrame(() => { fitR = 0; if (fitSz() === fitSize && !fitPend) { fitSeen = fitVis(fitGeo()); fitY = window.scrollY; } });
  }, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitFront('font')).catch(() => {});   // 字体晚到、上面几块变高：再量一次
  // 11-27：手机上在输入框里打字（键盘真的弹出来）时先收起底栏；键盘收起（哪怕光标还在框里）、离开输入框就放回来。
  // 复查第 2 轮：键盘开没开看「实际看得见的高度」（visualViewport）：比基准（没在打字时、或者窗口宽度一变就重记的窗口高度）矮了四分之一以上才算开着；浏览器没有 visualViewport 就不藏。
  // 复查第 3 轮：页面被放大（缩放不是 1）一律不算键盘；转屏、改窗口宽度时基准重记成现在的高度（不沿用竖屏的数）。拿不准就让底栏照常显示。
  // 复查第 4 轮：只做「藏底栏」这一件事，而且只藏不挪：按钮条、弹窗、页面留白都不跟着键盘动（按下按钮时输入框失焦、底栏回来，按钮也不会跳走）；取不到 visualViewport 时一律不藏
  const KB_SEL = 'input:not([type]), input[type="text"], input[type="search"], input[type="number"], input[type="email"], input[type="tel"], input[type="url"], input[type="password"], textarea';
  const VV = window.visualViewport || null;
  let kbBase = window.innerHeight, kbW = window.innerWidth;
  const typingNow = () => { const a = document.activeElement; return $('app').dataset.role === 'stu' && !!(a && a.matches && a.matches(KB_SEL)); };
  function kbCheck() {
    const typing = typingNow(), h = document.documentElement;
    if (!typing || Math.abs(window.innerWidth - kbW) > 40) { kbBase = window.innerHeight; kbW = window.innerWidth; }   // 没在打字、或者宽度明显变了（转屏、改窗口宽）：基准重记
    const zoomed = !!VV && Math.abs((VV.scale || 1) - 1) > 0.05;
    const on = typing && !!VV && !zoomed && VV.height < kbBase * 0.75;
    h.classList.toggle('kb-on', on);
  }
  document.addEventListener('focusin', () => kbCheck());
  document.addEventListener('focusout', () => setTimeout(kbCheck, 0));
  window.addEventListener('resize', kbCheck);
  if (VV) { VV.addEventListener('resize', kbCheck); VV.addEventListener('scroll', kbCheck); }
  // 练习、刷题翻到第 i 题：告诉服务器「学生看过这道题了」（周测优先出没见过的题型）。第 1 题服务器出题时已经记了；
  // 没报上（断网）的下次显示这一题时再报；不算作答、不进刷题统计
  // 没报上的记在 seenQ（练习编号|题号），网络恢复、下次画页面时补报；按练习编号＋题号去重。
  // 发送以前就先存进这个浏览器（名字按学生链接算的摘要，不存钥匙；只存练习编号＋题号，最多 200 条）：网卡住时马上关掉页面也不会漏，再打开会接着补报。
  // 第 37 步起每道题单独一个浏览器条目（名字＝前缀＋练习编号_题号，值＝存的时间）：同一个学生开着几个标签页同时存、同时删，也只动自己那一条，
  // 不会像以前一份列表那样被另一页写回去盖掉。报上了、或者服务器明确拒绝了，只删这一条。存不进浏览器就只记在页面里。
  // 以前（第 36 步网页）存的一份列表：读到就拆成每题一条再删掉
  let PSEEN = 'vocab_seenq_' + PMK.slice(12), PSEEN1 = 'vocab_seen1_' + PMK.slice(12);   // 第 41 步（第 2 版）：grpUse 会换成按学生归组
  const seenQ = new Map(), seenOk = new Set(), seenTry = new Set();
  const seenKeys = () => { const ks = []; try { for (let j = 0; j < localStorage.length; j++) { const k = localStorage.key(j); if (k && k.startsWith(PSEEN1)) ks.push(k); } } catch (e) {} return ks; };
  const seenLS = () => {
    try {
      const old = localStorage.getItem(PSEEN);
      if (old !== null) {
        let v = []; try { v = JSON.parse(old); } catch (e) {}
        if (Array.isArray(v)) v.forEach(x => { if (Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && x[1] >= 0) localStorage.setItem(PSEEN1 + x[0] + '_' + x[1], String(Date.now())); });
        localStorage.removeItem(PSEEN);
      }
    } catch (e) {}
    const out = [];
    for (const k of seenKeys()) { const m = k.slice(PSEEN1.length).match(/^(.+)_(\d+)$/); if (m) out.push([m[1], +m[2]]); }
    return out;
  };
  const seenPut = (pid, i) => {
    try {
      localStorage.setItem(PSEEN1 + pid + '_' + i, String(Date.now()));
      const ks = seenKeys();
      if (ks.length > 200) ks.map(k => [k, Number(localStorage.getItem(k)) || 0]).sort((a, b) => a[1] - b[1]).slice(0, ks.length - 200).forEach(([k]) => localStorage.removeItem(k));   // 最多留 200 条：删最早的
    } catch (e) {}
  };
  const seenDel = (pid, i) => { try { localStorage.removeItem(PSEEN1 + pid + '_' + i); } catch (e) {} };
  const seenWait = new Map();   // 服务器说「太忙了、过一会儿再来」（429 等）的题 → 那一次的时间：10 秒以内不再补报
  function seenSend(pid, i) {
    const key = pid + '|' + i;
    if (seenOk.has(key) || seenTry.has(key)) return;
    seenTry.add(key); seenQ.set(key, [pid, i]); seenPut(pid, i);   // 先记下（页面里＋浏览器里），报上了再删
    if (seenWait.has(key) && Date.now() - seenWait.get(key) < 10000) { seenTry.delete(key); return; }
    rpc('stu_practice', { act: 'seen', a: { pid, i } }, { obj: true, timeout: 15000 })
      .then(r => { seenWait.delete(key); if (r && (r.state === 'ok' || r.state === 'off')) { seenOk.add(key); seenQ.delete(key); seenDel(pid, i); } },
            e => {
              if (e && [408, 425, 429].includes(e.status)) seenWait.set(key, Date.now());   // 太忙了：留着，过一会儿再补
              else if (e && e.status >= 400 && e.status < 500 && /找不到这次练习|没有这道题|参数不对/.test(e.message || '')) { seenQ.delete(key); seenDel(pid, i); }   // 服务器明确说这次练习没了、题号不对：以后也报不上，删掉
              else if (e && e.status >= 400 && e.status < 500) seenWait.set(key, Date.now());   // 别的拒绝（一时说不清能不能成）：留着，隔一会儿再补
            })   // 其他（断网、超时、服务器出错）留着下次补
      .finally(() => seenTry.delete(key));
  }
  // 补报：页面里记的＋浏览器里存的（可能是别的标签页、或者上次关掉的页面留下的）
  function seenRetry() { for (const [pid, i] of seenLS()) seenQ.set(pid + '|' + i, [pid, i]); for (const [pid, i] of [...seenQ.values()]) seenSend(pid, i); }
  function prSeen() {
    if (PR && !PR.ended && PR.qi > 0 && PR.qi < PR.items.length) seenSend(PR.id, PR.qi);
    seenRetry();
  }
  window.addEventListener('online', () => { if ($('app').dataset.role !== 'adm') { seenRetry(); if (D && tab === 'test' && !T && !PR && optWait() && !optFlying()) { optSync(); render(); } } });   // 12-03（第 3 版）：恢复联网时测验页的按钮还灰着「正在核对……」、又没有核对在路上：再核对一次

  // ── 学习 ──
  // ══ 11-28 方案甲第二批：今天页（学习页签没在看卡片、也没开本周全部词时）══
  // 今天页只读：不发请求、不改学习状态。显示的是当前内存里的快照（后台读取走到 newer 的部分更新时不换 cards／review／tday，和原来的学习页一样）
  // 单独一场回顾测、本轮没有可复习的词（也就没有题）：不算待完成、今天页不画（按当前周取）
  const noRev = x => D.week.kind !== 'L' && noRound() && !x.started && !x.done && (x.parts || [x.kind]).length === 1 && (x.parts || [x.kind])[0] === 'review';
  // 12-01（全面检查 A5）：这一场测验有没有可考的词。数据库第 42 步起，学生页读取给每场没开考的测验 cnt（现在开考会出几题）；没有 cnt（旧数据库）照原来的办法估。
  //   tNone＝这一场没有可考的词、不用考（周测：本周词单一个词都没有；回顾／季度／年测：学过的词里一个能考的都没有）：
  //     今天页不挂这一步、测验页写「这次没有可考的词，不用考」不给「开始」、分开考时也不挡后面的场次；
  //   tYet＝现在还不能考（本周的词一个都没学过，而设置是「没学的词这次不考」）：先去学
  const tParts = x => x.parts || [x.kind];
  const wkTestN = () => cards().length - (D.cfg.untaught === 'next' ? unlearned().length : 0);   // 周测现在开考能考几个词
  function tNone(x) {
    if (!x || x.started || x.done) return false;
    const ps = tParts(x), hasW = ps.includes('week'), other = ps.some(p => p !== 'week');
    if (hasW && cards().length > 0) return false;
    if (!other) return hasW;
    return Number.isInteger(x.cnt) ? x.cnt === 0 : noRev(x);
  }
  const tYet = x => !!x && !x.started && !x.done && !tNone(x) && tN(x).n === 0;
  // 第 3 版（A5）：这一场按手上的数是「没有可考的词」（cnt＝0），可这一页刚学出了新词、题数还没重取（cntAt）——先不下「不用考」的结论：
  //   进测验页时重取一次（见点页签那里），取回来以前测验页写「正在核对……」
  const tWait = x => !!cntAt && tNone(x) && Number.isInteger(x.cnt) && tParts(x).some(p => p !== 'week');
  // 12-04（E5）：真正不用考（没有可考的词、也不在「正在核对」）。和 tWait 互斥：别处写「不用考」、不画、不算必考，都用它
  const tSkip = x => tNone(x) && !tWait(x);
  // 12-01（B1）：这一周已经到点（服务器的今天已经过了这一周的最后一天）：只有宽限里才会看到——截止前开了考的那一场可以答完交卷，别的不能再开考
  const wkPast = () => !!(D && D.week && !D.week.waiting && D.week.today > D.week.end);
  // 12-01（A12）→ 第 2 版：带过来的词统一叫「上周带来」（和老师端一个叫法、一个数）。带来的原因有好几种——上周答错、上周没考周测、没学所以没考、
  //   以前错过但上周没考到——页面上分不清是哪一种，所以不再分「上周错词／上周没考的」；真的错过的词卡片上另有「错过的词」、错词本里也有
  const CARRY = '上周带来';
  // 「再来一组」：老师开了追加，周测（含合成一场的）还没开考、也没交卷——今天页「练本周词单」那一步和新词完成卡共用这一个条件
  // 12-02（学考分开）：数据库到了第 43 步（有 xt）以后不再看周测考没考——没到点、没到 300、没有没交的卷就行；「本周的词都练过」由用它的地方另外看。
  //   没有 xt（数据库还是第 42 步）照原来的条件。moreWhy()＝按钮不出现时写给学生的原因（只写最先碰到的一条；老师关了、回顾周不写）
  const canMore = () => XT() ? !!D.cfg.addOn && !wkPast() && num(XT().capLeft) > 0 && !examOpen()
    : !!D.cfg.addOn && !(D.tests || []).some(x => (x.started || x.done) && (x.parts || [x.kind]).includes('week'));
  const moreN = () => XT() ? Math.min(num(D.cfg.addN, 20), num(XT().capLeft)) : num(D.cfg.addN, 20);
  function moreWhy(notYet) {
    if (!XT() || !D.cfg.addOn || D.week.kind !== 'L') return '';
    if (wkPast()) return '本周已经截止，不能再追加了';
    if (num(XT().capLeft) <= 0) return '这一周已经追加了 300 个，本周不能再追加了';
    if (examOpen()) return '先交完正在考的卷';
    if (notYet > 0) return '还有 ' + notYet + ' 个词没练过，练完就能追加';
    return '';
  }
  // 12-03（第 2 版，决定 2）：今天页「练本周词单」那一步——还有没练过的词、别的条件都够（老师开了追加、没到点、没到 300、没有没交的卷）时，
  //   在这一步现有的那行小字后面接一句短话「练完能再来一组」（所有屏一样；不另起一行：矮屏上三步的按钮要一屏看得到）。只在有 xt 时接；没有 xt 小字照原话
  const moreSoon = () => !!XT() && !!D.cfg.addOn && D.week.kind === 'L' && !wkPast() && num(XT().capLeft) > 0 && !examOpen();
  const rdCur = () => !!RD && RD.week === D.week.id;   // 手上这一轮属于当前周
  // 「重新取卡」：提示和按钮共用这一个条件（都要正在复习本轮、这一轮属于当前周）——
  //   记进度时发现词单变了（rgDiff）；完整读取清了 rgDiff、可手上的卡还是旧词单（rk 不同）；补记进度被拒（rdRej）；队列空了、服务器说还有没第一次复习的词
  const rrShow = () => mode === 'round' && rdCur() && (rgDiff
    || (!!RD.rk && !!D.rg && typeof D.rg === 'object' && !!D.rg.rk && RD.rk !== D.rg.rk)
    || rdRej === D.week.id
    || (!queue.length && !!rgNow() && (rgNow().n - rgNow().before - rgNow().today) > 0));
  // 今天页用到的数都在这里算一次（大圈、三个数、步骤、任务明细同一份）。口径：
  //   「练过」＝所有 done（含要再练的）；本周全部词三格互斥：还没练（!done）、今天要再练（done＆again）、练过（done＆!again）；
  //   每日复习：有 tday.rev 时总数＝今天做过的＋清单里的，已做＝总数－还剩；没有 tday 就只报剩余
  function todayCalc() {
    const w = D.week, L = w.kind === 'L', cs = cards(), wait = !!(w.waiting || w.today < w.start);
    const isC = c => c.src === 'carry', isE = c => c.src === 'extra', isN = c => !isC(c) && !isE(c);
    const grp = f => [cs.filter(f).length, cs.filter(c => f(c) && c.done).length];
    const [nn, nd] = grp(isN), [cn, cd] = grp(isC), [en, ed] = grp(isE);
    const tot = cs.length, done = doneN(), notYet = cs.filter(c => !c.done).length, againN = cs.filter(c => c.done && c.again).length, okN = done - againN;
    // 12-04（代码复查第 2 轮 1）：「练过」分成两个数，各管各的——
    //   gdone：只给「今天的目标」用（今天还差几个 left、右上角的分母、目标过线、今天页「今天目标」那一行、绿条里「今天的量做完了」那一半）：
    //     这一页知道的本周已练的词 ∪ 当天记录里（这台设备今天学的，另一个标签页刚学的也在）属于本周词单的词，同一个词只算一次（第 1 轮第 1 条）；
    //   done、notYet、各组「练过」……：本周的数只看这一页知道的（另一个标签页刚学的词，这一页不知道它要不要再练，重新读取一次才算进来）。
    //   unk：另一个标签页练过、这一页还不知道结果的词（今天页绿条用：见 todayDone）
    const rid = new Set(dayRec().ids), gdone = cs.filter(c => c.done || rid.has(c.id)).length, unk = cs.filter(c => !c.done && rid.has(c.id)).length;
    // 12-01（B2）：周四以后自己注册的第 1 周（已经延长到下周日）：每天的目标从注册那天起算（week.from），不从周一算
    const d0 = typeof w.from === 'string' && w.from > w.start && w.from <= w.today ? w.from : w.start;
    const days = Math.max(1, num(D.cfg.days, 5)), per = Math.ceil(tot / days), di = Math.min(days, Math.max(1, dayN(d0, w.today) + 1));
    const goal = Math.min(tot, per * di), left = Math.max(0, goal - gdone);   // 12-04（代码复查第 2 轮 1）：今天还差几个按 gdone 算
    const g = !L && !wait ? rgNow() : null, gLeft = g ? Math.max(0, g.n - g.before - g.today) : 0, r0 = !L && !wait && noRound();
    const srs = !!D.cfg.srsOn;
    const dz = D.tday && Number.isInteger(D.tday.rev) ? D.tday.rev : null, rl = (D.review || []).length, rvLeft = revLeft().length;
    const total = dz === null ? null : dz + rl, doneRv = dz === null ? null : dz + rl - rvLeft;
    const ck = (D.tday && Number.isInteger(D.tday.chk) ? D.tday.chk : 0) + (D.review || []).filter(c => c.chk).length;
    const ckLeft = revLeft().filter(c => c.chk).length;
    const exam = allTests().find(y => y.started && !y.done) || null;   // 第一场考到一半的（examOpen 只给真假）；12-02：没交的追加测也算
    return { w, L, wait, nn, nd, cn, cd, en, ed, tot, done, gdone, unk, notYet, againN, okN, per, di, goal, left, g, gLeft, r0,
             srs, dz, rl, rvLeft, total, doneRv, ck, ckLeft, canMore: canMore(), exam, errN: errN() };
  }
  // 周型：wait 还没开始／L 学新词／L0 学新词周但没有词／R0 回顾周本轮没有词／Rx 回顾周没有目标（数据库还没跑第 39 步）／Rn 不分天／Rt 有每天的目标
  const wkType = TC => TC.wait ? 'wait' : TC.L ? (TC.tot === 0 ? 'L0' : 'L') : TC.r0 ? 'R0' : TC.g === null ? 'Rx' : TC.g.target === null ? 'Rn' : 'Rt';
  // 任务明细（手机上的弹层、电脑右栏）：行和文字照原来学习页顶上「本周任务」那一块（含最后「测验 已完成/总场数」那句，照旧不算没有题的那场回顾测）
  function taskRows(TC) {
    const w = TC.w, rows = [];
    let sum = '';
    if (TC.L) {
      rows.push(['本周新词', TC.nn + ' 个', '练过 ' + TC.nd]);
      if (TC.cn) rows.push([CARRY + '的词', TC.cn + ' 个', '练过 ' + TC.cd]);   // 第 2 版（A12）：统一叫「上周带来」
      if (TC.en) rows.push(['追加的词', TC.en + ' 个', '练过 ' + TC.ed]);
      rows.push(['今天目标', TC.done >= TC.tot && TC.tot ? '本周的词都练过了' : TC.left ? '还差 <b>' + TC.left + '</b> 个' : '已经完成', TC.tot ? '每个学习日约 ' + TC.per + ' 个，今天累计练到 ' + TC.goal + ' 个' : '']);
      sum = !TC.tot ? '这周没有新词' : TC.done >= TC.tot ? '本周的词都练过了' : TC.left ? '今天还差 ' + TC.left + ' 个' : '今天的目标完成了';
      sum += ' · 练过 ' + TC.done + '/' + TC.tot;
    } else if (noRound()) {
      // 已经知道本轮没有可复习的词：只说这一句（单独一场回顾测没有题，不叫学生去考；和季度测、年测合成一场的照实际安排）
      rows.push(['复习本轮', '本轮没有可复习的词', '']);
      sum = '本轮没有可复习的词';
    } else {
      // 第 39 步：数据库跑过第 39 步时有每天的目标（学生页读取时给 rg）：今天的目标 N 个、已完成 M 个
      const g = TC.g, left = TC.gLeft;
      if (g && g.target !== null) {
        rows.push(['复习本轮', (!left ? '本轮的词都复习过了' : g.target > 0 ? '今天的目标 <b>' + g.target + '</b> 个，已完成 <b>' + g.today + '</b> 个' + (g.today >= g.target ? '（完成了）' : '') : '今天的目标已经提前完成了（已完成 <b>' + g.today + '</b> 个）') + rgTail(g),
          '本轮 ' + g.n + ' 个分 ' + g.days + ' 天，每天约 ' + g.per + ' 个；已经复习 ' + (g.n - left) + ' / ' + g.n + '。只是目标，做完可以接着往后复习']);
        sum = !left ? '本轮都复习过了' : g.target > 0 && g.today < g.target ? '复习本轮：今天 ' + g.today + '/' + g.target : '今天的复习本轮目标完成了';
      } else if (g) {
        rows.push(['复习本轮', '本轮 ' + g.n + ' 个，已经复习 ' + (g.n - left) + ' 个', '不分天，什么时候复习都行']);
        sum = '复习本轮 ' + (g.n - left) + '/' + g.n;
      } else {
        rows.push(['复习本轮', '这一轮学过的词', '点今天页「复习本轮」那一步']);
        sum = '复习本轮，再考回顾测';
      }
      if (num(w.ncarry)) rows.push(['带过来的错词', num(w.ncarry) + ' 个', '回顾测一起考']);
    }
    if (TC.srs) {
      // 第 39 步：一个月后抽查的词算在「今天复习」里：做了几个（服务器记的）＋还剩几个
      const ckTxt = TC.ck ? '（含抽查 ' + TC.ck + ' 个）' : '';
      if (TC.dz === null) rows.push(['今天复习', TC.rvLeft ? '还剩 ' + TC.rvLeft + ' 个' : '今天没有要复习的了', ckTxt]);
      else rows.push(['今天复习', TC.total ? TC.total + ' 个' + ckTxt : '今天没有要复习的', TC.total ? '做了 ' + TC.doneRv + (TC.rvLeft ? '，还剩 ' + TC.rvLeft : '') : '']);
    }
    (D.tests || []).forEach(x => {
      // 12-04（E5）：刚学出新词、这一场正在核对：不写「不用考」（和今天页步骤那一行同一句）
      if (tWait(x) && !wkPast()) { rows.push([tName(x), '正在核对……', '刚学了新词，点「去测验」核对这一场现在有没有可考的词']); return; }
      if (tSkip(x)) { rows.push([tName(x), noRev(x) ? '本轮没有可复习的词，不用考' : '这次没有可考的词，不用考', '']); return; }   // 12-01（A5）：没有题的那一场（含学新词周一个词都没有）
      const st = x.done ? '已交卷：' + num(x.score) + '/' + num(x.total) + ' ' + (x.passed ? '及格' : x.manual ? '老师放行' : '没及格' + failGap(x)) : x.started ? '考到一半，还没交卷' : '还没开考';
      rows.push([tName(x), st, x.at ? md(x.at) + ' 开考' + (x.sub ? '，' + md(x.sub) + ' 交卷' : '') : wkPast() ? '本周已经截止，这一场不能再开考' : dlTxt(w.end) + ' 前考完（到点自动进入下一周）']);   // 12-01（B1）：截止写这台设备当地的时刻
    });
    // 12-02（学考分开）：追加测、没考过的追加词各列一行；下面「测验 x/y」仍只数原来的场次
    if (XT() && TC.L) {
      const xt = XT(), L = num(xt.left), C = num(xt.can);
      (xt.tests || []).forEach(x => rows.push([tName(x), x.done ? '已交卷：' + num(x.score) + '/' + num(x.total) + ' ' + (x.passed ? '及格' : x.manual ? '老师放行' : '没及格') : '考到一半，还没交卷', x.at ? md(x.at) + ' 开考' + (x.sub ? '，' + md(x.sub) + ' 交卷' : '') : '']));
      if (!(xt.tests || []).some(x => !x.done) && L > 0 && !wkPast()) rows.push(['追加的词', L + ' 个还没考' + (L > C ? '（其中 ' + (L - C) + ' 个还没学）' : ''), '学过但到截止还没考的，会排进后面的词单']);
    }
    const tl = (D.tests || []).filter(x => !tSkip(x));   // 12-04（E5）：「正在核对」的那一场也算
    if (tl.length) { const nd = tl.filter(x => x.done).length; sum += ' · 测验 ' + (nd === tl.length ? '都考完了' : nd + '/' + tl.length); }
    return { title: TC.L ? '本周任务明细' : '回顾周任务明细', sum,
      html: '<div class="tsum">' + sum + '</div><div class="tk">' + rows.map(([a, b, c]) => '<div class="tkr"><span class="tka">' + esc(a) + '</span><span class="tkb">' + b + '</span>' + (c ? '<span class="tkc">' + esc(c) + '</span>' : '') + '</div>').join('') + '</div>' };
  }
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  // 今天的步骤：①先复习 →②练本周词单（学新词周）／复习本轮（回顾周）→③每场测验（只导航到「测验」页签）。不满足条件的不画，编号＝画出来的序号；
  //   做完的画绿勾（可以还有按钮）；第一个没做完、有按钮的那一步是「现在这一步」，它的第一个按钮是主按钮。
  //   三个判断分开：是不是这种学习方式（mode）、这一轮属不属于当前周（rdCur）、还有没有卡（queue）——「接着…」只切显示，原词、原面、原顺序都在
  function stepRows(TC, wk) {
    const rows = [], hasQ = queue.length > 0, b = (a, t, m, x) => ({ a, t, m: m || '', x: x || '' });
    const grpB = () => { const n = groupIds().length; return n ? [b('pgroup', '只练不太确定/不会的词（' + n + ' 个）')] : []; };
    // ① 先复习
    if (TC.srs && (mode === 'rev' || (TC.dz === null ? TC.rl > 0 : TC.total > 0))) {
      if (mode === 'rev' && hasQ) rows.push({ id: 'st-rev', done: false, title: '先复习', sub: '这一遍还剩 ' + queue.length + ' 张（含「不会」「不太确定」放回来的）；' + (TC.rvLeft ? '今天到期还有 ' + TC.rvLeft + ' 个没评' : '今天到期的都评过了'), btns: [b('show', '接着复习', 'rev')] });
      else if (TC.rvLeft > 0) rows.push({ id: 'st-rev', done: false, title: '先复习 ' + TC.rvLeft + ' 个', sub: '学过的词按遗忘曲线回来了' + (TC.ckLeft ? '；其中 ' + TC.ckLeft + ' 个是「抽查」' : '') + (TC.doneRv > 0 ? '；今天已做 ' + TC.doneRv + ' 个' : ''), btns: [b('rev', '开始', 'rev')] });
      else rows.push({ id: 'st-rev', done: true, title: TC.total !== null ? '先复习 ' + TC.total + ' 个' : '今天该复习的都复习完了',
        sub: TC.total !== null ? '做完了 ·「不会」「不太确定」的明天再来' + (TC.ck ? '（含抽查 ' + TC.ck + ' 个）' : '') : '「不会」「不太确定」的明天再来',
        btns: mode === 'rev' && !hasQ && qSeen ? [b('show', '这一轮的小结', 'rev')].concat(grpB()) : [] });   // 小结只给这一页自己做完的这一轮（后台重排过队列就只报当天做完了）
    }
    // ② 练本周词单（学新词周、有词）
    if (wk === 'L') {
      // hasNA：本周词单有现成的卡（这一队列进过卡片、还有卡）。页面刚打开时队列是按 todo 排好的、学生还没开始：不算（写「开始」）
      const nw = (mode === 'new' || mode === 'all') && qSeen, hasNA = nw && hasQ, own = hasNA && mode === 'new', bs = [];
      if (hasNA) bs.push(b('show', (mode === 'all' ? '接着这一遍（还剩 ' : '接着练（还剩 ') + queue.length + ' 张）', mode));
      let r;
      // 12-02（学考分开）：都练过、只是有「要再练的」时也给「再来一组」（和完成卡、服务器一致；数据库到了第 43 步才这样）
      if (TC.notYet === 0 && TC.againN > 0) { r = { done: false, title: '把要再练的 ' + TC.againN + ' 个练一遍', sub: '本周的 ' + TC.tot + ' 个词都练过了' }; if (!own) bs.push(b('go', '练要再练的', 'new')); if (XT() && TC.canMore) bs.push(b('more', '追加 ' + moreN() + ' 个新词')); }
      else if (TC.notYet === 0) { r = { done: true, title: '练本周词单 · 都练过了', sub: '本周的 ' + TC.tot + ' 个词都练过了' }; bs.push(b('all', '再过一遍', 'all')); if (TC.canMore) bs.push(b('more', '追加 ' + moreN() + ' 个新词')); }
      else if (TC.left > 0) { r = { done: false, title: '练本周词单 · 今天还差 ' + TC.left + ' 个', sub: moreSoon() ? '没练 ' + TC.notYet + (TC.againN ? '·再练 ' + TC.againN : '') + '，练完能追加' : '还没练过 ' + TC.notYet + ' 个' + (TC.againN ? ' · 要再练 ' + TC.againN + ' 个' : '') }; if (!own) bs.push(b('go', '开始', 'new')); }   /* 12-03（第 3 版，复查第 2 轮决定 2）：练完就能追加时这行小字换成短话——「没练 18，练完能追加」「没练 18·再练 1，练完能追加」（还没练过几个、要再练几个、练完能追加三样都在）。实测 390、360 宽都只占一行（第 1 版的原话也是一行），320 宽不多于第 1 版；没有 xt 或者现在不能追加时照原话 */
      else { r = { done: true, title: '练本周词单 · 今天的目标完成了', sub: moreSoon() ? '再练 ' + TC.notYet + ' 个就能追加' : '还没练过 ' + TC.notYet + ' 个，可以接着往后练' }; if (!own) bs.push(b('go', '接着往后练', 'new')); }   /* 12-03（决定 2）：这一行右边的按钮宽，短话要一行放得下 */
      if (nw && !hasQ) bs.push(b('show', '这一轮的小结', mode), ...grpB());
      // 12-02：「再来一组」不出现时写一句为什么（单独一行 .smore）。12-03（决定 2）：「还有 N 个没练过」这一条不再另起一行，并进上面那行小字（moreSoon）；
      //   已截止、到 300、先交卷这几条照旧单独一行
      rows.push(Object.assign({ id: 'st-new', btns: bs, why: TC.canMore && TC.notYet === 0 ? '' : moreWhy(0) }, r));
    }
    // ② 复习本轮（回顾周；本轮没有词的 R0 不画）
    if (wk === 'Rt' || wk === 'Rn' || wk === 'Rx') {
      const g = TC.g, gl = TC.gLeft, cur = mode === 'round' && rdCur(), tail = g ? rgTail(g) : '';   // 没有目标（G0）不接 rgTail
      let r;
      if (!g) r = { st: 'G0', done: false, title: '复习本轮学过的词', sub: '这一轮学过的词翻卡复习一遍；不算成绩，回顾测才算' };
      else if (gl === 0) r = { st: 'G1', done: true, title: '复习本轮 · 都复习过了', sub: '本轮 ' + g.n + ' 个都复习过了，可以再复习一遍' + tail };
      else if (g.target === null) r = { st: 'G2', done: false, title: '复习本轮 · 已复习 ' + (g.n - gl) + ' / ' + g.n, sub: '不分天，什么时候复习都行；本轮还有 ' + gl + ' 个没复习' + tail };
      else if (g.target === 0) r = { st: 'G3', done: true, title: '复习本轮 · 今天的目标已经提前完成了', sub: '本轮还有 ' + gl + ' 个没复习，可以接着往后复习' + tail };
      else if (g.today >= g.target) r = { st: 'G4', done: true, title: '复习本轮 · 今天的目标完成了', sub: '本轮还有 ' + gl + ' 个没复习，可以接着往后复习' + tail };
      else r = { st: 'G5', done: false, title: '复习本轮 · 今天还差 ' + (g.target - g.today) + ' 个', sub: '只是目标，做完可以接着往后复习；本轮还有 ' + gl + ' 个没复习' + tail };
      const bs = [];
      if (cur && hasQ) bs.push(b('show', '接着复习', 'round'));   // 含「今天的目标完成了」那一页；不取卡
      else if (r.st === 'G1') bs.push(b('round', '再复习一遍本轮', 'round', ' data-all="1"'));
      else if (r.st === 'G0' || ((r.st === 'G2' || r.st === 'G5') && g.before + g.today === 0)) bs.push(b('round', '开始', 'round'));
      else if (r.st === 'G3' || r.st === 'G4') bs.push(b('round', '接着往后复习', 'round'));
      else bs.push(b('round', '接着复习', 'round'));
      if (cur && !hasQ) bs.push(b('show', '这一轮的小结', 'round'), ...grpB());
      if (rrShow()) bs.push(b('rrefetch', '重新取卡', 'round'));
      rows.push(Object.assign({ id: 'st-round', btns: bs }, r));
    }
    // ③ 每场测验：只导航到「测验」页签（开考只在测验页按原场次、原顺序）
    const un = unlearned().length;
    (D.tests || []).forEach((x, i, a) => {
      if (tSkip(x)) return;   // 12-01（A5）：没有可考的词的那一场不画（含学新词周一个词都没有的「周测 · 0 题」）；12-04（E5）：「正在核对」的照画（见下）
      const parts = x.parts || [x.kind], pre = a.slice(0, i).find(y => !y.done && !tSkip(y)) || null;   // 前面没有题的场次不算「没考完」
      const preTxt = pre ? '；先考完「' + tName(pre) + '」' : '';
      // 12-04（§3.2）：每一行带上这一场（tx），今天页按它判断「去测验」蓝不蓝
      const bs = [{ tab: 'test', t: '去测验' }], id = 'st-t-' + x.kind;
      if (x.done) rows.push({ id, tx: x, done: true, title: tName(x) + ' · 考完了', sub: num(x.score) + '/' + num(x.total) + ' ' + (x.passed ? '及格' : x.manual ? '老师放行' : '没及格' + failGap(x)) + (x.sub ? ' · ' + md(x.sub) + '交卷' : ''), btns: bs });
      else if (x.started) rows.push({ id, tx: x, done: false, title: tName(x) + ' · 考到一半', sub: '还没交卷；去「测验」点「接着考」' + (S43() ? '' : preTxt), btns: bs });   // 12-02：开了没交的卷随时能接着考，不写「先考完……」；12-03：按「库到了第 43 步」判断（回顾周没有 xt 也一样），和测验页同一个条件
      else if (wkPast()) rows.push({ id, tx: x, done: false, title: tName(x) + ' · 本周已经截止', sub: '这一场没有开考，不能再考了', btns: [] });   // 12-01（B1）：宽限里
      // 12-04（E5）：刚学出新词、这一场正在核对：不当「不用考」不画，写清点「去测验」核对
      else if (tWait(x)) rows.push({ id, tx: x, done: false, title: tName(x) + ' · 正在核对', sub: '刚学了新词，点「去测验」核对这一场现在有没有可考的词', btns: bs });
      else if (tYet(x)) rows.push({ id, tx: x, done: false, title: tName(x) + ' · 学过的词才考', sub: '本周的词还没学：先学，学过的这次才考 · ' + dlTxt(TC.w.end) + ' 前考完' + preTxt, btns: bs });
      else {
        // 12-02（学考分开）：追加过、开考时要选范围的那一场不写死全量题数；没学的词分开说（「挪到下周」只说原来的词）
        const sp = XT() && parts.includes('week') && num(XT().extra) > 0 ? unSplit() : null;
        const unTxt = !parts.includes('week') ? '' : sp ? (sp.b ? ' · 还有 ' + sp.b + ' 个没学的词，' + (D.cfg.untaught === 'next' ? '这次不考，挪到下周' : '这次也会考') : '') + (sp.x && D.cfg.untaught === 'next' ? ' · 还有 ' + sp.x + ' 个追加的词没学，这次不考' : '')
          : un ? ' · 还有 ' + un + ' 个没学的词，' + (D.cfg.untaught === 'next' ? '这次不考，挪到下周' : '这次也会考') : '';
        rows.push({ id, tx: x, done: false, title: tName(x) + ' · ' + (canPick(x) ? '开考时选范围' : tCount(x)),
          sub: (parts.includes('review') ? '考这一轮学过的词 · ' : '') + '及格线 ' + num(x.pass, 95) + '% · ' + (D.cfg.instant === true ? '当场判对错' : '交卷后看对错') + ' · ' + dlTxt(TC.w.end) + ' 前考完' + unTxt + preTxt, btns: bs });
      }
    });
    // 12-02（学考分开）：追加的词——可选的一行（不算欠账、不参与「现在这一步」的高亮、不计入「测验 x/y」）。有没交的追加测：去接着考；
    //   还有没考过的追加词、本周没到点：能考就给「去测验」，都还没学就只说一句
    const xt = XT();
    if (xt && wk === 'L') {
      const xo = (xt.tests || []).find(y => !y.done), L = num(xt.left), C = num(xt.can);
      if (xo) rows.push({ id: 'st-t-extra', opt: true, done: false, title: tName(xo) + ' · 考到一半', sub: '还没交卷；去「测验」点「接着考」', btns: [{ tab: 'test', t: '去测验' }] });
      else if (!wkPast() && L > 0) rows.push({ id: 'st-t-extra', opt: true, done: false,
        title: C > 0 ? '追加的 ' + L + ' 个还没考' + (L > C ? '（其中 ' + (L - C) + ' 个还没学）' : '') : '追加的 ' + L + ' 个还没学',
        sub: C > 0 ? '想考就去测验。学过但到 ' + dlTxt(TC.w.end) + ' 还没考的，会排进后面的词单' + (L > C ? '；还没学的学完才能考' : '') : '学完才能考',
        btns: C > 0 ? [{ tab: 'test', t: '去测验' }] : [] });
    }
    return rows;
  }
  // 圆圈：本周练过／本轮复习过（读屏念「本周练过 6 / 20 个」）
  function ringHTML(lab, n, tot) {
    const C = 2 * Math.PI * 52, p = tot ? Math.max(0, Math.min(1, n / tot)) : 0;
    return '<div class="ring" role="img" aria-label="' + lab + ' ' + n + ' / ' + tot + ' 个"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="rt" cx="60" cy="60" r="52"/>' +
      (p > 0 ? '<circle class="rf" cx="60" cy="60" r="52" stroke-dasharray="' + (p * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 60 60)"/>' : '') +
      '</svg><div class="mid" aria-hidden="true"><small>' + lab + '</small><b>' + n + '</b><span>/ ' + tot + ' 个</span></div></div>';
  }
  // 这一周 7 个点：本周第一天起 7 天；本周已经过了 7 天（延长周）就显示最近 7 天、今天在最右。亮＝那天打过卡（学过卡、复习过或考过试），今天描边（可以同时亮）
  function weekDots(w) {
    if (!D.stats) return '';
    const on = new Set(D.stats.last30 || []), d0 = dayN(w.start, w.today) <= 6 ? w.start : addDays(w.today, -6);
    let n = 0, h = '';
    for (let i = 0; i < 7; i++) {
      const d = addDays(d0, i), lit = on.has(d), td = d === w.today, fut = d > w.today; if (lit) n++;
      h += '<div class="wd' + (lit ? ' on' : '') + (td ? ' is-today' : '') + (fut ? ' fut' : '') + '" data-d="' + d + '" title="' + md(d) + '"><i>' + (lit ? CHECK : '') + '</i><span>' + (td ? '今天' : wdOf(d)) + (lit ? '<span class="sr">（打过卡）</span>' : '') + '</span></div>';
    }
    return '<section class="box wkd"><div class="wkh"><h2>这一周</h2><span>打卡 ' + n + ' 天 · 学过卡、复习过或考过试就亮</span></div><div class="wk7">' + h + '</div></section>';
  }
  // 本周全部词里的一个格子：只显示写法和状态（不显示读音、意思，免得变成看答案）；点一个词就从这张卡开始练
  const wcell = c => {
    const s = !c.done ? ['', '还没练'] : c.again ? ['bad', '今天要再练'] : ['ok', '练过'];
    const from = c.src === 'carry' ? '<span class="chip warn">' + CARRY + '</span>' : c.src === 'extra' ? '<span class="chip">追加</span>' : '';
    return '<button type="button" class="wc' + (s[0] ? ' ' + s[0] : '') + '" data-wid="' + esc(c.id) + '" aria-label="' + esc(c.w) + '，' + s[1] + '，点一下从这个词开始练"><b lang="ja">' + esc(c.w) + '</b><span class="tags"><span class="chip' + (s[0] ? ' ' + s[0] : '') + '">' + s[1] + '</span>' + from + '</span></button>';
  };
  // ── 12-04（第二批节奏 §3）：今天页的绿条「今天的任务做完了」、测验那一行按钮的颜色 ──
  // 周末＝离服务器截止日不超过 1 天（延长的第 1 周只算最后那个周末；宽限里也为真，那时只有能交卷的入口）
  const wkLate = () => !!(D && D.week && !D.week.waiting && dayN(D.week.today, D.week.end) <= 1);
  // 「去测验」什么时候蓝：本周的词全学完（还有要再练的不算）／本轮都复习过了，或者到了周末；L0、R0、Rx 照原来的推荐方式（蓝）
  const testBlue = (TC, wk) => wk === 'L' ? (TC.notYet === 0 && TC.againN === 0) || wkLate() : wk === 'Rt' || wk === 'Rn' ? TC.gLeft === 0 || wkLate() : true;
  // 绿条：只用 todayCalc 已有的数。返回 null（不出）或 {all 全都做完了, txt 那一行小字}
  function todayDone(TC, wk) {
    if (wk !== 'L' && wk !== 'Rt' && wk !== 'Rn') return null;
    if (TC.srs && TC.rvLeft !== 0) return null;                       // 今天到期的复习没做完
    const L = wk === 'L';
    // 12-04（代码复查第 2 轮 1）：这一页「还没练」的词其实都在另一个标签页练过了，可这一页不知道它们要不要再练（要再练就不算做完）：
    //   先不说「做完了」，等读回来（离开卡片、回到前台照旧会读）再说
    if (L && TC.unk > 0 && TC.unk === TC.notYet) return null;
    const goal = L ? TC.left === 0 && !(TC.notYet === 0 && TC.againN > 0)   // 都练过一遍、还有要再练的：那一步没打勾，不算
      : wk === 'Rt' ? TC.gLeft === 0 || TC.g.target === 0 || TC.g.today >= TC.g.target : TC.gLeft === 0;
    if (!goal || TC.exam) return null;                                // 有开了没交的卷（含追加测）：顶上照旧有「去测验」提示条
    const must = (D.tests || []).filter(x => !tSkip(x)), open = must.filter(x => !x.done);   // 必考场次（可选的追加测不算）；不用 revT()
    if (wkLate() && open.length) return null;                         // 周末：必考的都考完才算
    const words = L ? TC.notYet === 0 && TC.againN === 0 : TC.gLeft === 0, all = words && !open.length;
    const S = D.stats ? '，连续打卡 ' + num(D.stats.streak) + ' 天' : '', X = L ? dayX() : 0;
    let txt;
    if (!words) txt = L ? (X > 0 ? '学了 ' + X + ' 个新词' + S : '今天的目标完成了' + S) + '。可以收工，明天见。' : '今天的复习本轮目标完成了' + S + '。可以收工，明天见。';
    else {
      const res = x => num(x.score) + '/' + num(x.total) + ' ' + (x.passed ? '及格' : x.manual ? '老师放行' : '没及格');
      txt = (L ? '本周的词都学过了' : '本轮的词都复习过了') + (open.length ? (open.length === 1 ? '。' + tName(open[0]) + '在 ' + dlTxt(TC.w.end) + ' 前考完就行。' : '。还有 ' + open.length + ' 场测验，' + dlTxt(TC.w.end) + ' 前考完就行。')
        : must.length === 1 ? '，' + tName(must[0]) + '也考完了（' + res(must[0]) + '）。' : must.length > 1 ? '，这周的 ' + must.length + ' 场测验也考完了。' : '。');
    }
    return { all, txt };
  }
  function todayHTML() {
    const TC = todayCalc(), w = TC.w;
    if (TC.wait) return '<div class="today" data-wk="wait"><div class="box"><h2 tabindex="-1">还没开始</h2><div class="muted">第 1 周从 ' + md(w.start) + ' 开始，到时候再来。</div></div></div>';
    const wk = wkType(TC), g = TC.g, W = wide(), rows = stepRows(TC, wk);
    const has = id => rows.some(r => r.id === id && r.btns.length);
    // 三个数：能点的是按钮（要复习、还没练过＝点那一步的第一个按钮；错词＝去错词本；回顾周前两个只把焦点移到「复习本轮」那一步的按钮）
    const tn = (k, n, lab, em, cls, can) => (can ? '<button type="button" class="tn ' + cls + '" data-act="trio" data-k="' + k + '">' : '<div class="tn ' + cls + '">') +
      '<b>' + n + '</b><span class="tl">' + lab + '</span><em>' + em + '</em>' + (can ? '</button>' : '</div>');
    const tErr = tn('err', TC.errN, '错词', '错词本', 'c-r', TC.errN > 0);
    const tRev = TC.srs ? tn('rev', TC.rvLeft, '要复习', '今天到期', 'c-g', TC.rvLeft > 0 && has('st-rev')) : '';
    let ring = '', trio = '', foot = '';
    const taskB = W ? '' : '<button type="button" class="btn" data-act="task">任务明细</button>';
    if (wk === 'L') {
      ring = ringHTML('本周练过', TC.done, TC.tot);
      trio = tRev + tn('new', TC.notYet, '还没练过', '本周词单', 'c-a', TC.notYet > 0 && has('st-new')) + tErr;
      foot = '<div class="hf-t">本周词单 <b>' + TC.tot + '</b> 个：新词 ' + TC.nn + (TC.cn ? ' · ' + CARRY + ' ' + TC.cn : '') +(TC.en ? ' · 追加 ' + TC.en : '') + '</div>' +
        (W ? '' : '<div class="hf-b"><button type="button" class="btn tint" data-act="list">看本周全部词</button>' + taskB + '</div>');
    } else if (wk === 'Rt' || wk === 'Rn') {
      const can = has('st-round');
      ring = ringHTML('本轮复习过', g.n - TC.gLeft, g.n);
      trio = (wk === 'Rt' ? tn('round', g.target, '今天目标', g.target === 0 ? '已提前完成' : '复习本轮', 'c-a', can) + tn('round', g.today, '已完成', '今天', 'c-g', can)
        : tn('round', g.n - TC.gLeft, '已复习', '本轮', 'c-a', can) + tn('round', TC.gLeft, '还剩', '没复习', 'c-g', can)) + tErr;
      foot = '<div class="hf-t">这周不学新词。</div><div class="rgl">' + rgLine(g) + '</div><div class="hf-t">复习本轮不算成绩，回顾测才算。' + (num(w.ncarry) ? '带过来的 ' + num(w.ncarry) + ' 个错词，回顾测一起考。' : '') + '</div>' +
        (W ? '' : '<div class="hf-b">' + taskB + '</div>');
    } else {
      ring = '<div class="hero-msg">' + (wk === 'L0' ? (rangeEmpty() ? '你的学习范围（' + esc(rangeLv().join('、')) + '）还没有放进词库，老师放进去以后，打开这个页面就会自动发词。' : '可能是这个范围的词已经全部学完了，或者老师给你暂停了一周。')
        : wk === 'Rx' ? '这周不学新词。先把这一轮学过的词翻卡复习一遍，再去「测验」做' + revTxt() + '。复习本轮不算成绩，回顾测才算。'
        : '这周不学新词。本轮没有可复习的词。' + revGuide()) + '</div>';
      trio = (wk === 'L0' ? tRev : '') + tErr;
      foot = W ? '' : '<div class="hf-b">' + taskB + '</div>';
    }
    const now = rows.findIndex(r => !r.done && r.btns.length && !r.opt);   // 12-02：追加词那一行是可选的，不当「现在这一步」
    // 12-04（§3.2）：推荐顺序（now、.now 样式）照旧；测验那一行的「去测验」单独判——考到一半，或者该蓝（testBlue）而且现在开得了考（!tYet），才是蓝的；
    //   全做完（td.all）一律灰。别的行：没有绿条照旧（现在这一步的第一个蓝、其余第一个 tint），有绿条一律灰。追加那一行（opt）永远不蓝
    const td = todayDone(TC, wk), tb = testBlue(TC, wk);
    // 12-04（代码复查第 1 轮 7）：先找考到一半的必考场次（蓝）；没有的话——而且没有别的开了没交的卷（比如追加测）——只看排在最前面、还没完成的那一场必考测验：
    //   它该蓝（testBlue）而且点进去开得了考（不是「学过的才考」、不是「正在核对」）才蓝。排在后面、被「先考完上面那场」挡着的不蓝（点进去能考才蓝）
    const isT = r => r.id.startsWith('st-t-') && !r.opt && !r.done && !!r.tx;
    let tRow = -1;
    if (!(td && td.all)) {
      tRow = rows.findIndex(r => isT(r) && r.btns.length && r.tx.started);
      // （代码复查第 2 轮 3）：那一场正在核对（tWait）时也不蓝——照样能点进去核对、照样挡着后面的场次；读回来、能开考了再按上面的规矩染色
      if (tRow < 0 && !TC.exam) { const k = rows.findIndex(isT); if (k >= 0 && rows[k].btns.length && tb && !tYet(rows[k].tx) && !tWait(rows[k].tx)) tRow = k; }
    }
    const btnH = (x, i, j) => x.tab ? '<button type="button" class="btn' + (i === tRow && j === 0 ? ' main' : '') + '" data-tab="' + x.tab + '">' + x.t + '</button>'
      : '<button type="button" class="btn' + (td ? '' : i === now && j === 0 ? ' main' : j === 0 ? ' tint' : '') + '" data-act="' + x.a + '"' + (x.m ? ' data-m="' + x.m + '"' : '') + x.x + '>' + x.t + '</button>';
    const steps = rows.map((r, i) => '<li id="' + r.id + '" class="stp' + (r.done ? ' done' : '') + (i === now ? ' now' : '') + (r.opt ? ' xopt' : '')   /* 12-03（决定 8）：可选的一行叫 xopt（原来叫 opt，和答题选项的样式撞名） */ + (r.btns.length === 1 && r.btns[0].t.length <= 6 ? ' r1' : '') + '">' +
      '<span class="node" aria-hidden="true">' + (r.done ? CHECK : r.opt ? '＋' : i + 1) + '</span><div class="sx"><div class="st">' + (r.done ? '<span class="sr">（做完了）</span>' : '') + r.title + '</div>' + (r.sub ? '<div class="ss">' + r.sub + '</div>' : '') + (r.why ? '<div class="smore">' + r.why + '</div>' : '') + '</div>' +
      (r.btns.length ? '<div class="sb">' + r.btns.map((x, j) => btnH(x, i, j)).join('') + '</div>' : '') + '</li>').join('');
    const tdBox = td ? '<section class="box tdone"><span class="tdi">' + CHECK + '</span><div><b>今天的任务做完了</b><span>' + esc(td.txt) + '</span></div></section>' : '';
    // 12-01（B1）：宽限里（这一周已经到点，截止前开考的卷还没交）：写清最晚几点前交卷；交了卷就换周
    const gEnd = w.grace && w.gend && Number.isFinite(Date.parse(w.gend)) ? hm(new Date(Date.parse(w.gend))) : '';
    const ex = TC.exam && w.grace ? '<div class="note exam-pin grace" id="gracenote"><span class="gtxt">本周已经在 ' + dlTxt(w.end) + ' 截止。「' + tName(TC.exam) + '」是截止前开考的，还可以接着答：<b>' + (gEnd ? gEnd + ' 前' : '尽快') + '交卷</b>才算成绩，到时候没交就不记成绩。交了卷就进入下一周。</span><button type="button" class="btn main" data-tab="test">去交卷</button></div>'   // 第 2 版：文字包成一个整体（这个条是弹性排版，散着放会被排成三段）
      : TC.exam ? '<div class="note exam-pin">「' + tName(TC.exam) + '」考到一半，还没交卷。词表、随身听、快刷、打印、刷题先停用，交卷后恢复。<button type="button" class="btn main" data-tab="test">去测验</button></div>' : '';
    const nd = mode === 'round' && rdCur() && RD.newDay ? newDayNote() : '';   // 和「点这里接着复习」（rnew）能执行的是同一个条件；退出本轮以后 RD 留在内存里也不再出现
    let right = '';
    if (W) {
      const tr = taskRows(TC);
      right = '<div class="today-r"><section class="box trt"><h2 tabindex="-1">任务明细</h2>' + tr.html + '</section>' +
        (wk === 'L' ? '<section class="box wlr"><div class="wlrh"><h2>本周全部词 <small>' + TC.tot + ' 个</small></h2><span class="muted">点一个词就从它开始练</span><button type="button" class="gbtn" data-act="prweek">打印</button></div><div class="wl">' + cards().map(wcell).join('') + '</div></section>' : '') + '</div>';
    }
    return '<div class="today" data-wk="' + wk + '"' + (TC.exam ? ' data-exam="1"' : '') + '>' +
      '<div class="tdh"><h1>今天</h1><span>' + md(w.today) + ' 星期' + wdOf(w.today) + '</span></div>' + ex + leftNote() + nd + markNote() +
      '<div class="today-l">' + tdBox + '<section class="box hero"><div class="hero-top' + (ring.startsWith('<div class="ring"') ? '' : ' msg') + '">' + ring + '<div class="trio">' + trio + '</div></div>' + (foot ? '<div class="hero-foot">' + foot + '</div>' : '') + '</section>' +
      (rows.length ? '<h2 class="sec-h">今天的步骤 <span>' + (td ? (td.all ? '都做完了' : '想多学一点再点') : '做完一步变绿勾') + '</span></h2><ol class="box steps">' + steps + '</ol>' : '') + weekDots(w) + '</div>' + right + '</div>';
  }
  // ── 本周全部词（A4）：上面「‹ 今天」「打印」，三个数（还没练／练过／今天要再练，互斥），格子（只露写法和状态）──
  function listHTML() {
    const TC = todayCalc(), cs = cards();
    return '<div class="wklist"><div class="subnav"><button type="button" class="link back" data-act="unlist">‹ 今天</button><button type="button" class="gbtn" data-act="prweek">打印</button></div>' +   // 第 40 步：打印
      '<h1 class="lh">本周全部词 <small>' + cs.length + ' 个</small></h1>' +
      '<div class="wlcnt"><span class="chip">还没练 ' + TC.notYet + '</span> <span class="chip ok">练过 ' + TC.okN + '</span> <span class="chip bad">今天要再练 ' + TC.againN + '</span></div>' +
      '<div class="muted">不露读音和意思。点一个词，就从它开始练。</div>' +
      '<div class="wl">' + cs.map(wcell).join('') + '</div></div>';
  }
  // 从列表点一个词：先作废还没回来的出题、取卡；不在本周词单的学习方式（每日复习、复习本轮）先照「继续学本周的词」换回本周词单；
  //   这张卡排到最前面（在队列里就挪过来，不在的——比如已经练过的——就插到最前面），直接进卡片
  function jumpTo(id) {
    if (!cards().some(c => c.id === id)) return;
    leaveNow();
    if (mode !== 'new' && mode !== 'all') { mode = 'new'; resetQueue(); }
    else if (qWk !== D.week.id) resetQueue();   // 第 3 版（B1）：手上这一队还是另一周排的（数据在后台换过）：照现在这一周重排，再把点的这张放最前
    queue = [id].concat(queue.filter(x => x !== id));
    pin = id; flipped = false; listView = false; cardView = true; nStop = null; render(); window.scrollTo({ top: 0 });
  }
  // 任务明细弹层（手机；电脑在右栏直接摊开）：和所有弹窗一样不碰历史，上面始终有 ×；Esc、点遮罩、× 都能关；
  //   学生端的点击处理不管弹窗里面（见 click 开头）：底部「看本周全部词」自己绑定
  function taskSheet() {
    const tc = todayCalc(), r = taskRows(tc), wk0 = tc.wait ? 'wait' : tc.L ? 'L' : 'R', w0 = wide();
    const m = modal('<h2>' + r.title + '</h2><button type="button" class="xbtn" data-close aria-label="关掉">×</button><div class="tsbody">' + r.html + '</div>' +
      '<button type="button" class="btn tint blockbtn" id="tslist"' + (tc.L && tc.tot ? '' : ' hidden') + '>看本周全部词</button>', { onClose: sheetClosed });
    m.classList.add('sheet'); m.dataset.k = 'task'; m.dataset.wk = wk0; m.dataset.w = w0 ? '1' : '';
    m.querySelector('#tslist').addEventListener('click', () => {
      const t = todayCalc(); m.close(); if (!(t.L && t.tot && !t.wait)) return;
      leaveNow(); listView = true; cardView = false; render(); window.scrollTo({ top: 0 });
    });
  }
  let sheetQuiet = false;   // 重画时发现今天页已经不在屏幕上（进了卡片、列表、别的页签、练习）：关掉弹层，不再重画、不挪焦点
  function sheetClosed() {   // 关掉以后焦点落到还在的地方：「任务明细」按钮／电脑右栏的标题／等待卡的标题
    if (sheetQuiet) return;
    render();
    const b = document.querySelector('.today [data-act="task"]') || document.querySelector('.today-r h2') || document.querySelector('.today h2[tabindex]');
    if (b) try { b.focus({ preventScroll: true }); } catch (e) {}
  }
  // 每次重画以后：弹层开着就核对一次——今天页不在屏幕上了：关掉（不会盖在卡片上）；周型（学新词／回顾／还没开始）变了、宽度跨过 960：关掉；
  //   否则原地更新标题和内容（里面没有能聚焦的东西），底部按钮保留同一个节点、只切 hidden（它正有焦点又要藏起来时，先把焦点给 ×）
  function sheetSync() {
    const m = document.querySelector('.modal.sheet[data-k="task"]'); if (!m) return;
    if (!document.querySelector('#app main .today')) { sheetQuiet = true; try { m.close(); } finally { sheetQuiet = false; } return; }
    const tc = todayCalc(), wk = tc.wait ? 'wait' : tc.L ? 'L' : 'R';
    if (wk !== m.dataset.wk || (wide() ? '1' : '') !== m.dataset.w) { m.close(); return; }
    const r = taskRows(tc), h = m.querySelector('h2'), body = m.querySelector('.tsbody'), lb = m.querySelector('#tslist'), hide = !(tc.L && tc.tot);
    if (h) h.textContent = r.title;
    if (body) body.innerHTML = r.html;
    if (lb && lb.hidden !== hide) { if (hide && document.activeElement === lb) { const x = m.querySelector('.xbtn'); if (x) try { x.focus({ preventScroll: true }); } catch (e) {} } lb.hidden = hide; }
  }
  // ── 专心模式里的卡片（原来学习页下半截）：render 已经用 cardOK 挡掉等待周、回顾周的 new／all、没有词的学新词周 ──
  function revDoneHTML() {
    return '<div class="card"><h2>今天的复习做完了</h2><div class="muted">「会了」的词会隔得越来越久再出现；「不会」「不太确定」的明天再来。</div><div class="form"><button class="btn main" data-act="back">' + (D.week.kind === 'L' && todo().length ? '继续学本周的词' : '好的') + '</button>' + groupBtn() + '</div></div>';
  }
  function newDoneHTML() {
    const tested = (D.tests || []).some(x => x.done && (x.parts || []).includes('week'));
    // 12-02（学考分开；数据库到了第 43 步才走这一支，没有 xt 时下面照原来的原话）：
    //   周测没考→去周测；周测考了、别的必考场次没考→「周测已完成，还有季度测」；都考完、还有现在能考的追加词→「去测验」；都考完→「本周的测验都考完了」
    // 12-04（第二批节奏 §2.4）：标题、说明那句两支都照现行；按钮挪到卡外（bar one nbar）：只留「今天先到这里」和测验按钮（周末测验按钮在上、蓝）；
    //   别的练法（再过一遍、追加、看全部词、只练没记牢的）和「为什么不能追加」那一行原样收进「更多练法」（现有的折叠块记开合）
    let h2, msg, testT = '', moreOk, why = '';
    if (XT()) {
      const xt = XT(), must = (D.tests || []).filter(x => !tSkip(x)), nextT = must.find(x => !x.done), C = num(xt.can), xo = (xt.tests || []).some(y => !y.done);
      const canX = (C > 0 && !wkPast()) || xo, allPr = !cards().some(c => !c.done);
      msg = '<div class="muted" id="ndmsg">' + (!tested && nextT ? '学完记得去做周测，及格线 ' + num(D.cfg.pass, 95) + '%。' : nextT ? '周测已完成，还有' + tName(nextT) + '。' : xo ? '追加测考到一半，还没交卷。' : canX ? '追加的词练完了，可以去测验。' : '本周的测验都考完了。') + '</div>';
      if (nextT || canX) testT = !tested && nextT ? '去周测' : '去测验';
      moreOk = canMore() && allPr;
      if (!moreOk) { const w = moreWhy(cards().filter(c => !c.done).length); if (w) why = '<div class="smore">' + w + '</div>'; }
    } else {
      msg = '<div class="muted">' + (tested ? '周测已经考完了。' : '学完记得去做周测：本周词单里的词全部都考，及格线 ' + num(D.cfg.pass, 95) + '%。') + '</div>';
      if (!tested) testT = '去周测';
      moreOk = canMore();   // 和今天页「练本周词单」那一步同一个条件
    }
    h2 = mode === 'all' ? '这一遍过完了' : '本周的 ' + cards().length + ' 个词都练过了';
    const gn = groupIds().length, mN = XT() ? moreN() : num(D.cfg.addN, 20);
    const names = ['再过一遍'].concat(moreOk ? ['追加 ' + mN + ' 个'] : [], ['看全部词'], gn ? ['只练没记牢的'] : []);
    const more = '<details class="nmore"' + foldAttr('stu_nmore', false) + '><summary>更多练法：' + names.join(' · ') + ' <span aria-hidden="true">▾</span></summary><div class="form">' +
      '<button class="btn" data-act="all">从头再过一遍</button>' +
      (moreOk ? '<button class="btn" data-act="more">追加 ' + mN + ' 个新词</button>' : '') +
      '<button class="btn" data-act="list">看本周全部词，挑一个再练</button>' + groupBtn() + why + '</div></details>';
    const late = wkLate() && !!testT, tBtn = testT ? '<button type="button" class="btn ' + (late ? 'main' : 'tint') + '" data-tab="test">' + testT + '</button>' : '';
    const stop = '<button type="button" class="btn' + (late ? ' ghost' : ' main') + '" data-act="tdone">今天先到这里</button>';
    return '<div class="card nrest ngoal ndone"><span class="nic">' + CHECK + '</span><h2>' + h2 + '</h2>' + msg + more + '</div>' +
      '<div class="bar one nbar">' + (late ? tBtn + stop : stop + tBtn) + '</div>';
  }
  // 12-04（§2.2、§2.3）：停顿页（这一组学完了）、今天的目标完成了：整页换掉，卡外两个按钮上下叠
  const nDots = (on, n) => '<div class="ndots" aria-hidden="true">' + Array.from({ length: n }, (_, i) => '<i' + (i < on ? ' class="on"' : '') + '></i>').join('') + '</div>';
  function nStopHTML() {
    const TC = todayCalc(), Y = dayY(TC), G = Math.ceil(Y / 5), dOk = Y > 0 && G >= 2 && G <= 12;
    if (nStop.k === 'goal') {
      const X = dayX();
      return '<div class="card nrest ngoal"><span class="nic">' + CHECK + '</span><h2>今天的目标完成了</h2>' +
        '<div class="nsub">今天学了 <b>' + X + '</b> 个新词' + (D.stats ? ' · 连续打卡 <b>' + num(D.stats.streak) + '</b> 天' : '') + '</div>' + (dOk ? nDots(G, G) : '') +
        '<div class="nsub2">本周还有 ' + TC.notYet + ' 个没学，明天接着来就行。</div></div>' +
        '<div class="bar one nbar"><button type="button" class="btn main" data-act="tdone">今天先到这里</button><button type="button" class="btn ghost" data-act="ngo">接着往后学</button></div>';
    }
    const x = nStop.x, inY = x > 0 && x <= Y;   // x＝出停顿那一刻的 X（另一个标签页之后又学了词也不现算）
    const ws = nStop.ids.map(id => cards().find(c => c.id === id)).filter(Boolean);   // 老师刚换掉、停用的词不画
    const ag = c => (again.has(c.id) || c.again) && queue.includes(c.id), k = ws.filter(ag).length;
    return '<div class="card nrest"><span class="ntag">' + (inY ? '第 ' + (x / 5) + ' 组 · 今天共 ' + G + ' 组' : '今天第 ' + (x / 5) + ' 组') + '</span>' + (inY && dOk ? nDots(x / 5, G) : '') +
      '<h2>这一组学完了</h2><div class="nsub">' + (inY ? '今天的 ' + Y + ' 个新词，已经学了 <b>' + x + '</b> 个' : '今天学了 <b>' + x + '</b> 个新词') + '</div>' +
      (ws.length ? '<div class="nwords">' + ws.map(c => '<span lang="ja"' + (ag(c) ? ' class="ag"' : '') + '>' + esc(c.w) + (ag(c) ? ' ↻' : '') + '</span>').join('') + '</div>' : '') +
      (k ? '<div class="nsub2">带 ↻ 的 ' + k + ' 个刚才没记牢，等一下还会再出现。</div>' : '') + '</div>' +
      '<div class="bar one nbar"><button type="button" class="btn main" data-act="ngo">接着学下一组</button><button type="button" class="btn ghost" data-act="tdone">今天先到这里</button></div>';
  }
  function cardFocusHTML() {
    if (mode === 'rev') {
      if (!queue.length) return revDoneHTML();
      const rc = pool().find(x => x.id === queue[0]);
      return cardHTML(rc, rc && rc.chk ? '抽查' : '复习');   // 第 39 步：一个月后抽查的词标「抽查」
    }
    if (mode === 'round') return roundHTML();
    if (!queue.length) { nStop = null; return newDoneHTML(); }   // 12-04：队列空了先清停顿页再画完成卡
    if (nStop && mode === 'new') return nStopHTML();   // 12-04：停顿页之后「接着」出当时的队首（后台重排过队列也照新的走）
    return cardHTML(cards().find(x => x.id === queue[0]), '');
  }
  // 复习本轮：上面一行写清范围、不算成绩；复习完了给「去回顾测」「再复习一遍」
  function roundHTML() {
    const n = RD.cards.length, a = RD.lo, z = RD.hi - 1, rng = a < z ? '第 ' + a + '～' + z + ' 周' : a === z ? '第 ' + a + ' 周' : '这一轮';
    const g = RD.v39 ? rgNow() : null;   // 第 39 步：今天的目标（数据库跑过第 39 步才有）
    if (!queue.length) {
      const tested = (D.tests || []).some(x => x.done && (x.parts || []).includes('review'));
      return '<div class="card"><h2>本轮的 ' + n + ' 个词' + (g && !RD.all ? '都复习过了' : '复习完了') + '</h2><div class="muted">复习本轮不算成绩，回顾测才算。' + (tested ? '回顾测已经考完了。' : '准备好了就去「测验」做' + revTxt() + '。') + '</div>' + markNote() + newDayNote() +
        '<div class="form">' + (tested ? '' : '<button class="btn main" data-tab="test">' + revBtn() + '</button>') + '<button class="btn" data-act="round" data-all="1">再复习一遍</button>' + groupBtn() +
        (rrShow() ? '<button class="btn" data-act="rrefetch">重新取卡</button>' : '') + '<button class="btn" data-act="back">返回</button></div></div>';   // 11-28 第二批：本轮的词有变化／有没记上的进度：重新取卡（和今天页那一步同一个条件）
    }
    // 第 39 步：这一次复习里做到了今天的目标：停一下，告诉学生做完了（只是目标，可以接着往后复习）；同一天只停一次
    if (goalStop()) {
      const pend = rdPend(RD.week), left = RD.cards.filter(c => !(c.rv || pend.get(c.id))).length;
      // 12-04（§2.5）：和学新词的目标页一个样子（文字照旧）；主按钮「今天先到这里」（照旧 back：回顾周回今天页），次「接着往后复习」；空格、回车照旧＝接着往后复习
      return '<div class="card nrest ngoal"><span class="nic">' + CHECK + '</span><h2>今天的目标完成了</h2><div class="muted">今天复习了 ' + g.today + ' 个（今天的目标 ' + g.target + ' 个）。' +
        (left ? '本轮还有 ' + left + ' 个没复习，可以接着往后复习，也可以明天再来。' : '本轮的词都复习过了。') + '复习本轮不算成绩，回顾测才算。</div>' + markNote() + newDayNote() + '</div>' +
        '<div class="bar one nbar"><button type="button" class="btn main" data-act="back">今天先到这里</button><button type="button" class="btn ghost" data-act="rgo">接着往后复习</button></div>';
    }
    return (flipped ? '' : '<div class="wkline"><span class="muted">复习本轮：' + rng + '学过的 ' + n + ' 个词 · ' + (g ? rgLine(g, true) + ' · ' : '') + '不算成绩，回顾测才算</span>' + (rrShow() ? '<button type="button" class="gbtn" data-act="rrefetch">重新取卡</button>' : '') + '<button type="button" class="gbtn" data-act="back">结束复习</button></div>' + newDayNote()) +
      cardHTML(RD.cards.find(x => x.id === queue[0]), '复习本轮') + markNote();
  }
  // 第 39 步：复习本轮的页面开着跨了一天：提示学生点一下接着复习（重新取一次本轮的卡：服务器记下今天取过卡，今天复习的进度断网后隔天补发才有依据）
  const newDayNote = () => RD && RD.newDay ? '<div class="note" id="rnewnote">已经是新的一天了：<button type="button" class="gbtn" data-act="rnew">点这里接着复习</button>（重新取一次本轮的卡，位置不变；现在没连上网的话，最好今天连上网再点）</div>' : '';
  // ── 第 39 步：回顾周每天的目标（和数据库 app.round_goal 同一个算法）──
  // 复习本轮停在「今天的目标完成了」那一页：做到了今天的目标、今天还没点过「接着往后复习」、还有卡、卡在正面。
  // 停在这一页时不翻面（翻面、空格、回车都不会露出下一张卡的背面）；空格、回车＝点「接着往后复习」
  function goalStop() {
    if (mode !== 'round' || !RD || !RD.v39 || flipped || !queue.length || !D || !D.week) return false;
    const g = rgNow(), today = tokyoToday() || D.week.today;
    return !!(g && g.target > 0 && g.today >= g.target && RD.goalDay !== today);
  }
  function goalGo() { if (mode === 'round' && RD) { RD.goalDay = tokyoToday() || D.week.today; render(); window.scrollTo({ top: 0 }); } }
  // 每天约 ⌈本轮总数 ÷ 分几天⌉ 个，第 N 天累计到 N 倍（最多到本轮总数，第「分几天」天以后＝全部）；今天的目标＝今天累计该到的 − 今天以前复习过的（不小于 0）
  function rgCalc(n, days, start, today, before, tdone) {
    if (!days) return { n, days: 0, before, today: tdone, target: null };
    const di = Math.min(days, Math.max(1, dayN(start, today) + 1)), per = Math.ceil(n / days);
    return { n, days, di, per, before, today: tdone, target: Math.max(0, Math.min(n, per * di) - before) };
  }
  // 这一周还没确认的「复习过了」：词 → 那天
  const rdPend = wid => { const m = new Map(); for (const x of rdList()) if (x.w === wid && (!m.has(x.id) || x.d < m.get(x.id))) m.set(x.id, x.d); return m; };   // 同一个词存了几天（几个标签页、跨天）：取最早的那天
  // 这一轮里某个词服务器已经确认过的第一次复习的那天（取到的卡上的 rv、这一页确认过的、目标里的 done）：评分时查一个词用。
  // 只有还没确认的（浏览器里存着、还没发出去或者还没回复）不算：那一条可能因为那天没有取卡依据被拒，今天这次评分要照样存一条（同一个词同一天只存一条，服务器取最早的有效日子）
  const rvOk = id => {
    if (!RD) return null;
    const c = RD.cards.find(x => x.id === id), g = D.rg && typeof D.rg === 'object' && D.rg.done && typeof D.rg.done === 'object' ? D.rg.done[id] : null;
    return (c && c.rv) || rdOk.get(RD.week + '|' + id) || (typeof g === 'string' && g) || null;
  };
  // 现在的目标：「已经复习」＝D.rg.done（见 rgPick，服务器确认过的、属于本轮词单的），按今天的日子分「以前／今天」；
  // 再加上浏览器里还没确认的（断网、回复还没到）——只算这一页手上本轮的卡里的（点「复习本轮」时和目标是同一份词单 rk 取到的）、服务器还没确认的词；
  // 别的（取卡以后词单变了、这一页还没取过卡）不算进去，只提示「另有 N 个待确认」（wait），交给服务器裁定。
  // （服务器已经记上、回复丢了的词：已经在 done 里，就不再算浏览器里那一条，同一个词只算一次）
  // 万一只有汇总数（没有逐词的 done，旧数据库）：照旧用汇总数，没确认的只提示
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function rgNow() {
    const w = D.week, g = D.rg; if (!w || w.kind !== 'R' || w.waiting || !g || typeof g !== 'object' || !Number.isFinite(Number(g.n))) return null;
    const today = tokyoToday() || w.today, pend = rdPend(w.id);
    let b = num(g.before), t = num(g.today), wait = 0;
    if (g.done && typeof g.done === 'object') {
      b = 0; t = 0;
      for (const id in g.done) { const d = g.done[id]; if (typeof d !== 'string' || !d) continue; if (d < today) b++; else t++; }
      const ids = RD && RD.week === w.id && RD.ids && RD.rk === g.rk ? RD.ids : null;
      for (const [id, d] of pend) { if (hasOwn(g.done, id)) continue; if (ids && ids.has(id)) { if (d < today) b++; else t++; } else wait++; }
    } else {
      if (today > w.today) { b += t; t = 0; }
      wait = pend.size;
    }
    return Object.assign(rgCalc(num(g.n), num(g.days), g.start || w.start, today, b, t), { wait });
  }
  // 目标后面的小字：浏览器里还有没确认的（交给服务器裁定）；记进度时发现本轮的词有变化（等下一次完整读取）
  // 11-28 第二批：能「重新取卡」时（rrShow，和按钮同一个条件）就指向那个按钮；只是词单变了、还没在复习本轮：点「复习本轮」那一步的按钮取卡时会更新
  const rgTail = g => (g.wait ? '（另有 ' + g.wait + ' 个待确认）' : '') + (rrShow() ? '（本轮的词有变化或有没记上的进度，点「重新取卡」更新）' : rgDiff ? '（本轮的词有变化，点「复习本轮」那一步的按钮取卡时会更新）' : '');
  // 一句话：今天的目标 N 个、已完成 M 个（short：复习本轮上面那一行用）
  function rgLine(g, short) {
    const all = g.before + g.today, left = Math.max(0, g.n - all), wt = rgTail(g);
    if (g.target === null) return '本轮 ' + g.n + ' 个，已经复习 ' + all + ' 个' + wt + (short ? '' : '（不分天，什么时候复习都行）');
    if (!left) return '本轮的词都复习过了' + wt + (short ? '' : '（' + g.n + ' 个），可以再复习一遍');
    const head = (g.target > 0 ? '今天的目标 <b>' + g.target + '</b> 个，已完成 <b>' + g.today + '</b> 个' + (g.today >= g.target ? '（完成了）' : '') : '今天的目标已经提前完成了（已完成 <b>' + g.today + '</b> 个）') + wt;
    return head + (short ? '' : '<div class="small muted">本轮 ' + g.n + ' 个分 ' + g.days + ' 天，每天约 ' + g.per + ' 个；已经复习 ' + all + ' / ' + g.n + '。只是目标，不锁：做完了可以接着往后复习</div>');
  }
  // 本轮没有可复习的词：点过「复习本轮」取到 0 张，或者学生页读到本轮 0 个（第 39 步起有）
  const noRound = () => !!(D && D.week && (roundNone === D.week.id || (D.week.kind === 'R' && D.rg && typeof D.rg === 'object' && num(D.rg.n, -1) === 0)));
  // 这周回顾测的那一场（可能和季度测、年测合成一场）：名称、及格线和「测验」页一样
  const revT = () => (D.tests || []).find(x => (x.parts || [x.kind]).includes('review'));
  const revMerged = () => { const x = revT(); return !!x && (x.parts || []).length > 1; };
  function revTxt() { const x = revT(); return x ? '「' + tName(x) + '」（从学过的词里抽题，答对 ' + num(x.pass, 95) + '% 及格）' : '回顾测（安排见「测验」）'; }
  const revBtn = () => revMerged() ? '去测验' : '去回顾测';
  const revGuide = () => revMerged() ? '这周的回顾测和' + revT().parts.filter(p => p !== 'review').map(p => KN[p]).join('、') + '合成一场，去「测验」看安排。' : '';
  // 复习本轮的打卡：还有没确认的打卡时显示（正在记／没记上＋重试打卡）
  function markNote() {
    if (!D || !D.week) return '';
    // 第 39 步：复习本轮的进度（还没确认的）也在这里说：按「周＋日」算一条，和打卡合在一起
    const p = mkList(), q = new Map(); for (const x of rdList()) q.set(x.w + '|' + x.d, x);
    if (!p.length && !q.size) return '';
    const what = q.size ? '复习进度和打卡' : '打卡';
    if (memMk.size || memRd.size) return '<div id="mkst" class="warnbox">这条' + what + '还没保存在浏览器，先别关页，联网后点重试<button type="button" class="gbtn" data-act="remark">重试打卡</button></div>';
    if (p.every(x => mkSending.has(mkId(x))) && [...q.keys()].every(g => rdSending.has(g))) return p.length ? '<div id="mkst" class="muted small center">正在记打卡…</div>' : '';   // 复习进度每评一个就发一次：正在发的时候不显示（免得每张卡下面闪一下），没记上才提示
    const ds = [...new Set(p.map(x => x.d).concat([...q.values()].map(x => x.d)))].sort(), days = ds.map(d => d === D.week.today ? '今天' : md(d)).join('、'), er = mkErr || rdErr;
    return '<div id="mkst" class="warnbox">' + esc(days) + '的' + what + '还没记上' + (er ? '（' + esc(er) + '）' : '') + '<button type="button" class="gbtn" data-act="remark">重试打卡</button></div>';
  }
  // 打卡状态变了：卡片正面直接重画；翻到背面时只换掉那一行（不打断正在播的读音）
  function markShow() {
    if (tab !== 'study' || T) return;
    if (!onBack()) { render(); return; }   // 11-28 第二批：只有正看着卡片背面时才只换那一行（今天页、正面照旧整页重画）
    const el = $('mkst'), h = markNote();
    if (el) el.outerHTML = h; else if (h) { const m = document.querySelector('main'); if (m) m.insertAdjacentHTML('beforeend', h); }
  }
  function cardHTML(c, tag) {
    if (!c) { resetQueue(); return '<div class="box"><h2>这张卡找不到了</h2><div><button class="btn" data-act="reload">重新读取</button></div></div>'; }
    if (!flipped) {
      // 12-04（§4.1）：卡片底下那条「还剩几个」（.fleft）和按钮下面「点卡片任何地方也能翻」（.fh）去掉：进度看右上角
      return '<div class="card front" id="front" tabindex="0" role="button" aria-label="翻面看答案"><div class="chips"><span class="chip" data-lv="' + esc(c.lvl) + '">' + esc(c.lvl) + '</span>' +
        (tag ? '<span class="chip ok">' + tag + '</span>' : '') + (again.has(c.id) || c.again ? '<span class="chip bad">' + (mode === 'round' ? '再看一次' : '今天再练一次') + '</span>' : '') +
        (c.src === 'carry' ? '<span class="chip warn">' + CARRY + '</span>' : c.wrong > 0 ? '<span class="chip warn">错过的词</span>' : '') + '</div>' +
        '<div class="big" lang="ja">' + esc(c.w) + '</div><div class="hint">先想一想意思，再点一下翻面</div></div>' +
        '<div class="bar one"><button class="btn main" data-act="flip">翻面看答案 <span class="k">空格</span></button></div>';
    }
    // 12-04（§4.2～4.6）：新背面（意思 → 例句 → 小提示 → 同汉字的词（收成一行）→ 拓展例句；声音按钮 5 个）；两个偏好从这台设备读
    const sub = rateSub(c), sp = wide(), pf = uiPref();   // 11-28 第二批：电脑宽屏背面分左右两半
    return '<div class="card' + (sp ? ' cb2' : '') + '">' + cardBack(c, { chip: c.lvl ? '<span class="chip" data-lv="' + esc(c.lvl) + '">' + esc(c.lvl) + '</span>' : '', split: sp, v2: true, relOpen: pf.relOpen, slow: pf.slow }) + '</div>' +
      '<div class="bar"><button class="btn no rate-btn" data-rate="no"><span class="rt">不会 <span class="k">1</span></span><small class="rate-sub">' + sub[0] + '</small></button>' +
      '<button class="btn mid rate-btn" data-rate="mid"><span class="rt">不太确定 <span class="k">2</span></span><small class="rate-sub">' + sub[1] + '</small></button>' +
      '<button class="btn ok rate-btn" data-rate="ok"><span class="rt">会了 <span class="k">3</span></span><small class="rate-sub">' + sub[2] + '</small></button></div>' +
      // 12-04（§4.5）：按钮下面重复的那行灰字（.rnote）去掉；只有「抽查卡、今天还没评过」保留抽查那一句原话
      (mode === 'rev' && c.chk && !revDone.has(c.id) ? '<div class="small muted center rchk">抽查：「会了」下次间隔翻倍（达到上限后保持）；「不会」「不太确定」就回到每天复习，从第 1 次重新来</div>' : '');
  }
  // 11-28 方案甲：评分按钮下面的小字，按模式只写真的会发生的事（和 rate() 里放回队列的规则、服务器的排期一致）：
  //   本周词单（new／all）：「不会」放回去约隔 2 张再来、「不太确定」约隔 5 张，「会了」这张先过
  //   每日复习（rev）第一次评分（记到服务器）：不会／不太确定＝明天还会再来；会了＝隔得更久再来——
  //     复查第 1 轮：已经复习「会了」4 次（卡上的 step＝4）的，这次「会了」就复习毕业（数据库第 39 步 rev_step 到 5、不再排每日复习）：写「完成每日复习」；
  //     抽查的词：会了＝延长间隔，直到上限（到了上限保持原来的间隔，不写天数），不会／不太确定＝回到每天复习
  //     今天已经评过、被放回来的这张（revDone 里有）：只在这次复习里重排、不再记服务器，所以和本周词单一样写
  //   复习本轮（round）：第一次「不会」「不太确定」这次复习里再出一次；已经放回来过一次（again 里有）的，再评就过去了（本次不再出现）
  // 12-04（§4.5）：每日复习第一次评分（非抽查）照实际规则写（数据库 39 步 stu_review：间隔 1、2、4、7、15 天；会了＝下一档，第 5 次毕业；不太确定＝明天、不倒退；不会＝明天、从头来）。
  //   前两个写成两段（「·」前面可以折行，两段各自不折）；两段中间放一个 <wbr>：两段都不折时浏览器在两段的交界处不给折行的机会，没有它 360 宽会溢出
  function rateSub(c) {
    if (mode === 'rev' && !revDone.has(c.id)) return c.chk ? ['回到每天复习', '回到每天复习', '延长间隔，直到上限'] : ['<span>明天再来</span><wbr><span> · 从头来</span>', '<span>明天再来</span><wbr><span> · 不倒退</span>', num(c.step) >= 4 ? '完成每日复习' : '隔 ' + [2, 4, 7, 15][Math.max(0, num(c.step))] + ' 天再来'];
    if (mode === 'round') return again.has(c.id) ? ['本次不再出现', '本次不再出现', '这张先过'] : ['这次复习里再出一次', '这次复习里再出一次', '这张先过'];
    return ['约隔 2 张再来', '约隔 5 张再来', '这张先过'];
  }
  function flip() { if (!queue.length || flipped || listView || focusKind() !== 'card' || goalStop() || nStop) return; flipped = true; render(); play(aud(queue[0])); }   // 第 39 步：停在「今天的目标完成了」时不翻面；11-28 第二批：只在卡片显示着（专心模式）时翻面；12-04：停在停顿页、目标页时也不翻面
  // 先存好再翻到下一张：没存上就留在这张，可以再点一次
  async function rate(a) {
    if (!flipped || !queue.length || saving) return;
    const id = queue[0], m0 = mode, D0 = D, c = pool().find(x => x.id === id);
    // 12-04（§2.1）：发请求以前记下：哪一天、哪一周、这是不是这张卡这周第一次学（本周词单的两种学法）、学新词时今天还差几个
    //   td0＝这台设备发请求时的东京日期（回执到的时候再看一次：评分在路上的时候跨过了零点，见下面）
    const day0 = D.week.today, wk0 = D.week.id, td0 = tokyoToday(), firstNew = m0 !== 'rev' && m0 !== 'round' && !!c && !c.done, left0 = m0 === 'new' ? todayCalc().left : 0;
    let counted = false, edge = null, late = false;   // late：这一次评分在路上跨过了设备的零点（见下面，代码复查第 2 轮 2）
    // 复习本轮不存评分。第 37 步起本周词单的卡每次评分都存（「从头再过一遍」、从列表点回来的练过的卡点「会了」也存），服务器记下最近一次学这个词的时间；
    // 服务器只在这张卡这周第一次练时打卡，页面上的连续天数也只在那时加
    const need = mode === 'rev' ? !revDone.has(id) : mode === 'round' ? false : !!c, first = mode === 'rev' || (!!c && !c.done);
    if (need) {
      saving = true; document.querySelectorAll('[data-rate]').forEach(b => b.disabled = true);
      // 第 3 版（复查第 2 轮必须改 1）：本周词单的评分带上这张卡所属的周编号（写成「评分@周编号」）——服务器发现已经换周就不记（不会把上一周的卡记成新一周练过、打卡）。
      //   数据库还没到第 42 步（学生页读取的 week 里没有 grace）时不带，照原来的发；万一带了而数据库不认（回「不认识这个选项」），不带周编号再发一次。每日复习按天记，不带
      const ra = mode !== 'rev' && qWk && D.week && 'grace' in D.week ? a + '@' + qWk : a;
      try {
        if (mode === 'rev') await rpc('stu_review', { wid: id, rating: a });
        else { try { await rpc('stu_rate', { wid: id, rating: ra }); } catch (e0) { if (ra !== a && /不认识这个选项/.test(e0.message)) await rpc('stu_rate', { wid: id, rating: a }); else throw e0; } }
      }
      catch (e) {
        saving = false; document.querySelectorAll('[data-rate]').forEach(b => b.disabled = false);
        // 已经换周了（这张是上一周的卡，服务器没有记）：提示、回今天页、重新读取——和开考、到点自动重读是同一套说法，不落到「没存上，再点一次」
        if (/已经换周了/.test(e.message)) { toast(e.message, 5000); cardView = false; flipped = false; render(); reload(); return; }
        if (/不在本周的词单|还没开始|停用|换掉|做满了/.test(e.message)) { toast(e.message); reload(); return; }   // 第 39 步：抽查停用了、今天的复习或抽查做满了（另一台设备做的）也重新读取
        toast('没存上：' + e.message + '。再点一次试试'); return;
      }
      saving = false;
      // 12-04（代码复查第 2 轮 2，改掉第 1 轮第 2 条的做法）：评分在路上的时候跨过了这台设备的东京零点（发请求时和回执到时设备的东京日期不一样），
      //   而且回执到时设备的日期比页面上的日子晚——只有这一次评分照存、不数、不出停顿页和目标页；之后的评分照常。不设 dayPend（设备的钟可能快、可能慢，
      //   用它猜出来的「明天」会把计数卡住）；新的一天照原来的由服务器确认（到点重读、离开卡片时读；那里的 dayPend 规矩不变）
      { const td1 = tokyoToday(); late = !!(td0 && td1 && td1 !== td0 && td1 > day0); }
      // 12-04（§2.1）：数这个词——这张卡这周第一次学、存成功、请求没跨过换日、新的一天没在等着换上（dayPend）：现读最新的当天记录（另一个标签页刚写的也在），
      //   并进这个词号再写回（同一个词只算一次：另一个标签页已经记过就不算这一次）。并进去以后正好是 5 的倍数＝五词边界，这一组＝最后 5 个
      //   （代码复查第 1 轮 6）：还要是发请求时的那一周（等回执的时候别的读取已经把页面换到下一周了，就不记进新一周）
      if (firstNew && !late && !dayPend && D && D.week && D.week.today === day0 && D.week.id === wk0) {
        const r = dayFresh();
        if (!r.ids.includes(id)) { r.ids.push(id); sput(K_DAY, r); counted = true; if (r.ids.length % 5 === 0) edge = { ids: r.ids.slice(-5), x: r.ids.length }; }
      }
      // 第 3 版（A5）：第一次学会一个词（服务器刚记上）：回顾／季度／年测能出的题可能多了——记下这个时刻，进测验页时重取（见 tWait；读到这之后才发出的数据才算数）
      if (m0 !== 'rev' && c && c.st === 'assigned') {
        cntAt = Date.now(); optTouch();   // 12-03（决定 1）：范围选项、题数也可能变了，进测验页时重读（见 optAt）
        // 12-02（学考分开）：刚学会的是追加的词、设置是「没学的不考」：现在能考的追加词多了一个——本地先跟着加（完成卡、今天页马上能看到「去测验」；
        //   准确的选项和题数进测验页时会重取）。这个词原来没学过，不可能被考到过，所以加 1 是准的
        if (D0 === D && XT() && c.src === 'extra' && D.cfg.untaught === 'next') XT().can = Math.min(num(XT().left), num(XT().can) + 1);
      }
      // 等回复的时候页面数据已经换过了（重新读取、换日、换周）：新数据里已经是服务器的状态，什么都不改
      if (D !== D0) { render(); return; }
      if (m0 === 'rev') revDone.set(id, D.week.today);
      else if (c) { if (c.st === 'assigned') c.st = 'learned'; if (!c.done) { c.done = true; D.week.done = num(D.week.done) + 1; } c.again = a !== 'ok'; }
      if (first) bumpStreak();
      // 换了学习方式、或者队首已经不是这张：只记下结果，不动现在的队列
      if (mode !== m0 || queue[0] !== id) { render(); return; }
    }
    if (mode === 'round') {   // 评分的这一天要打卡：服务器已经有这一天的记录（学生页读到的、或者确认过的）就不用
      const day = tokyoToday() || D.week.today;
      if (RD.v39 && !rdOff && day !== RD.cday) RD.newDay = true;   // 第 39 步：页面开着跨了一天：复习本轮上面提示「点这里接着复习」（学生点了才重新取一次卡，这一天才有取卡的依据）
      // 第 39 步：这一轮第一次复习的词，记下「哪天复习过了」（服务器顺带给那天打卡）；复习过的、数据库还没跑第 39 步的，照旧只打卡
      if (RD.v39 && !rdOff && !rvOk(id)) { rdAdd(RD.week, day, id); flushRound(); }
      else if (!(day === D.week.today && D.stats && (D.stats.last30 || []).includes(day))) mkAdd(RD.week, day);
      flushMarks();   // 还有没确认的（以前的、别的标签页的）也一起补发
    }
    stopAudio();
    queue.shift(); if (pin === id) pin = null;
    // 「不会」「不太确定」放回队列稍后再出现；复习本轮里同一个词只放回一次（第二次评分后就过去了）
    if (a !== 'ok' && !(mode === 'round' && again.has(id))) { again.add(id); if (mode === 'rev' && c) revBack.set(id, c); queue.splice(Math.min(a === 'no' ? 2 : 5, queue.length), 0, id); if (queue.length === 1) toast('只剩这一个词了，再来一次'); }   // 12-01（A6）：每日复习放回来的卡，内容留一份（见 revBack）
    // 12-04（§2.2、§2.3）：出不出停顿页（和上面数词分开）：只在学新词、还在卡片上、还是这一周、新的一天没在等着、评完还有卡而且还有没学的词时。
    //   这一评让今天的目标达成、今天还没出过目标页→目标页（目标页抢先时不重置五词边界）；否则是五词边界→这一组学完了
    if ((counted || left0 > 0) && tab === 'study' && cardView && mode === 'new' && D.week.id === wk0 && !dayPend && !late && queue.length > 0 && todayCalc().notYet > 0) {
      const gr = left0 > 0 && todayCalc().left === 0 ? dayFresh() : null;   // （代码复查第 1 轮 5）取当天记录时连同存满期间别的标签页记下的一起看
      if (gr && !gr.goal) { gr.goal = true; sput(K_DAY, gr); nStop = { k: 'goal' }; }
      else if (edge) nStop = { k: 'grp', ids: edge.ids, x: edge.x };
    }
    flipped = false; render(); window.scrollTo({ top: 0 });
    // 12-01（B1，第 2 版）：页面一直开着跨过了东京零点（服务器已经是新的一天、这一页还不知道）：核对一次。
    //   还在卡片上时不在这里换卡——newer 只记下「该重读」，等退出卡片再换（已经记下了就不重复核对）
    if (!duePend) { const td = tokyoToday(); if (td && D && D.week && td > D.week.today && Date.now() - lastSync > 20000) checkFresh(); }
  }
  // 学习范围（逐级、只学某几档时）在词库里有没有词
  function rangeLv() { const c = D.cfg; return c.mode === 'only' ? (c.only || []) : c.mode === 'step' ? LV.slice(Math.max(0, LV.indexOf(c.start))) : LV; }
  function rangeEmpty() { return rangeLv().every(l => !D.map[l]); }
  // 今天第一次学，顶部的连续天数马上加 1（服务器那边已经记了打卡）
  function bumpStreak() {
    const s = D.stats; if (!s) return;
    s.last30 = s.last30 || [];
    if (!s.last30.includes(D.week.today)) { s.last30.push(D.week.today); s.streak++; s.days = (s.days || 0) + 1; }
  }
  // 复习本轮：点按钮时才读这一轮学过的词（范围和回顾测一样）；读不到、已经不是回顾周就提示
  // 取卡最多等 15 秒；等的时候学生转去做别的（换页签、复习、再过一遍……）这次请求就作废，回来的结果不用
  // 第 39 步：数据库跑过第 39 步时（取卡的回复带 goal）从这一轮还没复习过的词接着来；all＝再复习一遍（全部）。都复习过了就直接显示「都复习过了」
  // 第 39 步：keep＝复习本轮跨了一天、学生点「点这里接着复习」：走同样的取卡，只更新这一轮的卡复习过没有、今天的目标，现在的顺序和位置不动
  //   （服务器记下今天取过卡）；学生在回复回来以前转去做别的（换页签、换学习方式）：这次请求作废（dropRound），回复什么都不改
  async function startRound(btn, all, keep) {
    if (roundBusy) return;
    const my = ++roundReq, rq = ++rgSent, rd0 = keep ? RD : null; roundBusy = true; busy(btn, true);
    let r;
    try { r = await rpc('stu_round', { act: 'load' }, { obj: true, timeout: WAIT }); }
    catch (e) {
      if (my !== roundReq) return;
      roundBusy = false; busy(btn, false);
      if (/不是回顾周|还没开始|过完了|换了/.test(e.message)) { toast(e.message); reload(); }
      else if (keep) toast('没连上网（' + e.message + '）：今天复习的进度最好今天连上网再点一次「接着复习」（隔天再补可能记不上）', 5000);
      else fail(e);
      return;
    }
    if (my !== roundReq) return;
    roundBusy = false;
    if (!D.week || r.week !== D.week.id) { reload(); return; }   // 读的时候已经换周了：重新读取学生页
    if (keep) {
      if (mode !== 'round' || RD !== rd0 || !Array.isArray(r.cards)) return;
      const by = new Map(r.cards.map(c => [c.id, c.rv]));
      RD.cards.forEach(c => { const v = by.get(c.id); if (typeof v === 'string' && (!c.rv || v < c.rv)) c.rv = v; });
      RD.ids = new Set(r.cards.map(c => c.id)); RD.rk = r.goal && typeof r.goal === 'object' ? r.goal.rk : RD.rk; RD.cday = tokyoToday() || r.day; RD.sday = r.day; RD.newDay = false;
      if (r.today) mkDone.add(r.week + '|' + r.day);
      if (r.goal && typeof r.goal === 'object' && r.day === D.week.today) D.rg = rgFull(r.goal, rq, r.week);
      render();
      if (r.day !== D.week.today) reload(null, true);   // 服务器已经是新的一天：后台重新读取（落地时学生换了页面就只换数据）
      flushMarks(); flushRound();
      return;
    }
    if (!Array.isArray(r.cards) || !r.cards.length) {
      // 这次请求以后发出的完整读取已经确认本轮有词（这份 0 张是旧的）：不封入口，请学生再点一次
      if (rq < rgSeen && D.rg && typeof D.rg === 'object' && num(D.rg.n) > 0) { render(); toast('本轮的词刚有变化，再点一次「复习本轮」'); return; }
      roundNone = D.week.id; roundNoneRq = rq;
      if (r.goal && typeof r.goal === 'object' && r.day === D.week.today) D.rg = rgFull(r.goal, rq, r.week);
      render(); toast('本轮没有可复习的词'); return;
    }
    roundNone = null;
    const v39 = !!(r.goal && typeof r.goal === 'object');
    RD = { week: r.week, lo: num(r.lo), hi: num(r.hi), cards: r.cards, v39, all: !!all || !v39, goalDay: null, cday: tokyoToday() || r.day, sday: r.day, newDay: false,   // cday、sday：手机上、服务器上取卡的那天；newDay：发现跨了一天（提示「点这里接着复习」）
      ids: new Set(r.cards.map(c => c.id)), rk: v39 ? r.goal.rk : undefined, sess: ++roundSess };   // ids、rk：这一页手上本轮的卡是哪份词单（rgNow 用）；sess：这一次进入复习本轮的编号（离开、重新进入就换）
    if (r.today) mkDone.add(r.week + '|' + r.day);
    if (v39 && r.day === D.week.today) D.rg = rgFull(r.goal, rq, r.week);   // 服务器刚算的进度和目标（点「复习本轮」取卡也是「完整读取」）
    const g = v39 ? rgNow() : null, today = tokyoToday() || D.week.today;
    if (g && g.target !== null && g.today >= g.target) RD.goalDay = today;   // 进来以前就已经做到了今天的目标：这一次不再停下来提示
    mode = 'round'; listView = false; pin = null; flipped = false; again = new Set();
    const pend = rdPend(RD.week);   // 浏览器里没确认的只扫一遍
    queue = RD.all ? RD.cards.map(c => c.id) : RD.cards.filter(c => !(c.rv || pend.get(c.id))).map(c => c.id);   // 直接看这张卡的 rv（不用每张卡再从头找一遍）
    rdRej = null; cardView = true;   // 11-28 第二批：按服务器状态重新取好了（补记被拒的标记清掉）；取卡成功就进卡片（0 张、失败、作废都不改）
    render(); window.scrollTo({ top: 0 });
    if (r.day !== D.week.today) reload(null, true);   // 服务器已经是新的一天：后台按服务器的日期重新读取（复习接着进行；落地时学生换了页面就只换数据）
    flushMarks(); flushRound();              // 上一轮没确认的打卡、复习进度接着补
  }
  const dropRound = () => { if (roundBusy) { roundReq++; roundBusy = false; } };
  let roundSess = 0;   // 第 39 步：每次点「复习本轮」进入时加 1（RD.sess），后台重新读取落地时用来判断学生还在不在这一次的复习本轮
  const mkId = x => x.w + '|' + x.d;
  // 这个学生所有没确认的打卡：浏览器里存的（每次重新扫，别的标签页存的也算）＋只记在页面里的
  function mkList() {
    const out = new Map();
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), m = k && k.startsWith(PMK) ? k.slice(PMK.length).match(/^(.+)_(\d{4}-\d{2}-\d{2})$/) : null; if (m) out.set(m[1] + '|' + m[2], { w: m[1], d: m[2] }); } } catch (e) {}
    for (const [id, x] of memMk) out.set(id, x);
    return [...out.values()];
  }
  function mkAdd(w, d) {
    const id = w + '|' + d; if (mkDone.has(id)) return;
    try { localStorage.setItem(PMK + w + '_' + d, '1'); memMk.delete(id); } catch (e) { memMk.set(id, { w, d }); }   // 存不进浏览器：只记在页面里
  }
  function mkDrop(x) { memMk.delete(mkId(x)); try { localStorage.removeItem(PMK + x.w + '_' + x.d); } catch (e) {} }   // 只删这一条
  // 把没确认的打卡逐条发出去（每一条：哪一周、评分的哪一天；同一条同时只发一次）。只打卡，不记学习记录；服务器同一天只记一次，可以放心重试。
  // 确认了才删掉那一条；没连上、15 秒没回复就留着，显示「重试打卡」，下一次评分、重开页面、再复习一遍都会再发。
  // 那一周已经过完、日期不在那个回顾周里：补不上了，删掉并提示。服务器的今天和页面上的不一样（过了半夜）就重新读取
  function flushMarks() {
    if (!D || !D.week || $('app').dataset.role === 'adm') return;
    const p = mkList();
    for (const x of p) {
      const id = mkId(x); if (mkSending.has(id)) continue;
      mkSending.add(id); mkErr = '';
      rpc('stu_round', { act: 'mark', wk: x.w, rd: x.d }, { obj: true, timeout: WAIT }).then(r => {
        mkSending.delete(id); mkDrop(x);
        if (r.ok === false) { toast(md(x.d) + (r.why ? '：' + r.why : '的打卡没法补记')); markShow(); return; }   // 没有依据的以前的日子：服务器不记，删掉这一条
        mkDone.add(x.w + '|' + r.day);
        if (r.today !== D.week.today) { reload(null, true); return; }   // 第 39 步改：后台重新读取（落地时学生换了页面就只换数据）
        if (r.day === D.week.today) bumpStreak(); else reload(null, true);   // 补记的是前几天：重新读一下连续天数
        markShow();
      }, e => {
        mkSending.delete(id);
        if (/不在这个回顾周|已经换了|过完了|不是回顾周|还没开始/.test(e.message)) {
          mkDrop(x); toast(md(x.d) + '的打卡没能补上：' + e.message);
          if (mode === 'round' && /已经换了|过完了|不是回顾周/.test(e.message)) { reload(); return; }
        } else mkErr = e.message;
        markShow();
      });
    }
    if (p.length) markShow();
  }
  // ── 第 39 步：复习本轮的进度（「哪一周、哪一天、复习过哪个词」）：每个词一条存进浏览器，按「周＋日」一起发（act＝done），确认了才删那几条 ──
  function rdList() {
    const out = new Map();
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), m = k && k.startsWith(PRD) ? k.slice(PRD.length).match(/^(.+?)_(\d{4}-\d{2}-\d{2})_(.+)$/) : null; if (m) out.set(m[1] + '|' + m[2] + '|' + m[3], { w: m[1], d: m[2], id: m[3] }); } } catch (e) {}
    for (const [k, x] of memRd) out.set(k, x);
    return [...out.values()];
  }
  function rdAdd(w, d, id) { const k = w + '|' + d + '|' + id; try { localStorage.setItem(PRD + w + '_' + d + '_' + id, '1'); memRd.delete(k); } catch (e) { memRd.set(k, { w, d, id }); } }
  function rdDrop(x) { memRd.delete(x.w + '|' + x.d + '|' + x.id); try { localStorage.removeItem(PRD + x.w + '_' + x.d + '_' + x.id); } catch (e) {} }
  // 一组（同一周、同一天）同时只发一次，一次最多 200 个；发的时候又复习了的，回来以后接着发。服务器同一个词只记第一次的那天，可以放心重试。
  // 服务器不认 done（数据库还没跑第 39 步）：这个页面里只打卡（和以前一样）。周过完了、换周了：删掉并提示（和打卡一样）
  function flushRound() {
    if (!D || !D.week || $('app').dataset.role === 'adm') return;
    const groups = new Map();
    for (const x of rdList()) { const g = x.w + '|' + x.d; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
    for (const [g, xs] of groups) {
      if (rdSending.has(g)) continue;
      const part = xs.slice(0, 200), w = part[0].w, d = part[0].d;
      rdSending.add(g); rdErr = ''; const rq = ++rgSent;
      rpc('stu_round', { act: 'done', wk: w, rd: d, a: { ids: part.map(x => x.id) } }, { obj: true, timeout: WAIT }).then(r => {
        rdSending.delete(g); part.forEach(rdDrop);
        // 服务器记的「第一次复习的那天」（同一个词几次补发、几台设备取最早的那天）：已经有的也按服务器的更正（取早的）
        if (r.rv && typeof r.rv === 'object') for (const id in r.rv) { const v = r.rv[id], k = w + '|' + id; if (typeof v === 'string' && (!rdOk.has(k) || v < rdOk.get(k))) rdOk.set(k, v); }
        if (RD && RD.week === w && r.rv && typeof r.rv === 'object') RD.cards.forEach(c => { const v = r.rv[c.id]; if (typeof v === 'string' && (!c.rv || v < c.rv)) c.rv = v; });
        if (D.week && D.week.id === w && r.goal && typeof r.goal === 'object' && r.today === D.week.today) rgTake(r.goal, rq);   // 同一份词单的进度并进来（词单不一样的不改显示，见 rgTake）
        // 以前的日子服务器没有那天取卡的记录：这一批按那天一个都没记（进度和目标原样），这几条删掉不再发；
        // 其中别的时候（别的设备、别的日子）已经记上的词照样保留（回复的 rv 里有），没记上的下次复习本轮还会出来
        if (r.rec === false) rdRej = w;   // 11-28 第二批：补记被拒：今天页、复习本轮里出「重新取卡」（只是显示用的标记）
        if (r.rec === false) toast(md(d) + '的复习进度没法补记（服务器上没有那天复习本轮的记录），已经记上的词仍保留' + (r.ok === false ? '；那天的打卡也没法补记' : ''), 5000);
        else if (r.ok === false) toast(md(d) + (r.why ? '：' + r.why : '的打卡没法补记'));
        else { mkDone.add(w + '|' + r.day); mkDrop({ w, d }); }   // 那一天的打卡也记上了
        if (r.today !== D.week.today) { reload(null, true); return; }   // 服务器已经是新的一天：后台重新读取（落地时学生换了页面就只换数据）
        if (r.ok !== false) { if (r.day === D.week.today) bumpStreak(); else reload(null, true); }
        if (xs.length > part.length || rdList().some(x => x.w + '|' + x.d === g)) flushRound();   // 发的时候又复习了的：接着发
        markShow();
      }, e => {
        rdSending.delete(g);
        if (/不认识这个操作|格式不对/.test(e.message)) { rdOff = true; part.forEach(rdDrop); mkAdd(w, d); flushMarks(); markShow(); return; }   // 数据库还没跑第 39 步：只打卡
        if (/不在这个回顾周|已经换了|过完了|不是回顾周|还没开始/.test(e.message)) {
          part.forEach(rdDrop); toast(md(d) + '的复习进度没能记上：' + e.message);
          if (mode === 'round' && /已经换了|过完了|不是回顾周/.test(e.message)) { reload(); return; }
        } else rdErr = e.message;
        markShow();
      });
    }
    if (groups.size) markShow();
  }
  async function more(btn) {
    busy(btn, true);
    let r;
    // 12-03（「再来一组」改叫「追加」）：数据库拒绝时回的话里还叫「再来一组」（数据库这次没动），提示给学生时换成「追加」
    try { r = await rpc('stu_more', {}, { obj: true }); } catch (e) { if (e && typeof e.message === 'string' && e.message.includes('再来一组')) e.message = e.message.replace('不能再来一组', '不能追加').replace('，再来一组', '，再追加'); fail(e); busy(btn, false); return; }
    toast('加了 ' + num(r.added) + ' 个新词'); mode = 'new'; optTouch();   // 12-03：追加成功，范围选项过期
    await reload('已经加了 ' + num(r.added) + ' 个新词，但重新读取词单没成功', false, optWait());   // 12-03（第 3 版）：有等待上限；12-04（§6.2）：按 optWait()（optTouch 之后算）
  }

  // ── 测验 ──
  const KN = { week: '周测', review: '回顾测', quarter: '季度测', year: '年测', extra: '追加测' };
  // 追加测的名字：这一周只有 1 张写「追加测」，2 张以上写「追加测（第 N 次）」（第几张由数据库给：只数追加测，按开考先后）
  const xName = x => '追加测' + (num(x.of) > 1 && num(x.nth) ? '（第 ' + num(x.nth) + ' 次）' : '');
  const tName = x => x.kind === 'extra' ? xName(x) : (x.parts && x.parts.length > 1) ? x.parts.map(p => KN[p]).join('＋') + '（合成一场）' : (KN[x.kind] || '测验');
  // 这一场大约几题（测验页的说明、今天页测验那一步共用）：开了考的按卷子；没开考的按本周词单（没学的挪到下周时不算）和回顾、季度、年测的抽题数
  // 12-01（A5）：回顾测、季度测、年测不再照设置里的抽题数写（学过的词不够时实际只出那么多：写「约 100 题」实际 12 题）——
  //   数据库第 42 步起用学生页读取给的 cnt（现在开考会出几题，和开考同一个选词函数）；学新词周里这个数还会随着这一周接着学变一点，所以写「约」。旧数据库没有 cnt，照原来的估法
  function tN(x) {
    const c = D.cfg, parts = x.parts || [x.kind], hasW = parts.includes('week'), other = parts.some(p => p !== 'week');
    if (x.n) return { n: x.n, about: false };
    const n = hasW ? wkTestN() : 0;
    if (!other) return { n, about: false };
    if (Number.isInteger(x.cnt)) return { n: Math.max(n, x.cnt), about: D.week.kind === 'L' };
    const big = Math.max(parts.includes('review') ? num(c.revN, 100) : 0, parts.includes('quarter') ? num(c.qN, 150) : 0, parts.includes('year') ? num(c.yN, 300) : 0);
    return { n: Math.max(n, big), about: true };
  }
  // 12-01（D5）：没及格差几题。及格要答对 ⌈及格线 × 题数 ÷ 100⌉ 题（和服务器判及格同一个算法：答对的题数 × 100 ≥ 及格线 × 题数）
  const needN = (tot, pass) => Math.ceil(num(pass, 95) * num(tot) / 100);
  const failGap = x => { const g = needN(x.total, x.pass) - num(x.score); return num(x.total) && g > 0 ? '（差 ' + g + ' 题）' : ''; };
  // 没及格以后会怎样（照现行规则写，一两句话）：不卡进度——到点照常进入下一周、新词照发；
  //   周测错的词带不带到下一周看这一周的设置（没及格时带：cfg.carryFail，数据库第 42 步起才给；没给就不说带不带）；错的词都在错词本里；老师那边会看到这次没及格（待处理），可能帮学生调下一周的量
  function failNote(parts, nWrong) {
    const wk = (parts || []).includes('week'), cf = D.cfg ? D.cfg.carryFail : undefined, n = nWrong ? ' ' + nWrong + ' 个' : '';
    // 第 2 版：合成一场的卷（周测＋季度测／年测）错的词里只有本周词单的那些按周测的设置带到下一周，季度／年测那部分只进错词本——不能说「错的都带」
    //   第 3 版（复查第 2 轮建议 5）：不写「下一周会带着」——要带的词是「排进后面的词单」：下一周是「总数不变」的学新词周时超过名额的留到再下一周，
    //   下一周是回顾周时是放进回顾测一起考。合卷、纯周测两句都改成不承诺「下一周」「全部」的说法
    // 12-02（学考分开）：追加测没及格——先说周测那边不受影响（周测考过：「周测分数保留」；还没考：「这次成绩单独保存，周测还没考」），
    //   带不带照这张卷的结果和设置写；不写「老师会看到……调整下一周的量」（追加测是自愿考的，老师端不贴小标、不进待处理）
    if ((parts || []).includes('extra')) {
      return (XT() && XT().baseDone === false ? '这次成绩单独保存，周测还没考。' : '周测分数保留。') +
        (cf === true ? '这次错的' + n + '词会按计划再练，或者在回顾测里再考。' : cf === false ? '这次错的' + n + '词在错词本里，下一周不重发，可以随时练。' : '这次错的' + n + '词都在错词本里。');   // 12-04（E6）：带的时候不说「排进后面的词单」
    }
    const mix = wk && (parts || []).length > 1;
    return '不影响进度：到点照常进入下一周。' +
      (mix && cf === true ? '本周词单里错的词会按计划再练，或者在回顾测里再考，其余的都在错词本里。' : wk && cf === true ? '这次错的' + n + '词会按计划再练，或者在回顾测里再考。' : wk && cf === false ? '这次错的' + n + '词在错词本里，下一周不重发，可以随时练。' : '这次错的' + n + '词都在错词本里，之后还会再练到。') +
      '老师会看到这次成绩，可能帮你调整下一周的量。';
  }
  const tCount = x => { const t = tN(x); return (t.about ? '约 ' : '') + t.n + ' 题'; };
  // ── 12-02（学考分开）：范围选择用的几个小函数（都只在数据库到了第 43 步、有 xt 时用到）──
  // 这一场（含周测、还没开考）开考时要不要先选范围：服务器给了这一场的范围选项才要
  const canPick = x => !!XT() && !!x && !x.started && !x.done && (XT().opts || []).some(o => o.kd === x.kind && (o.scope === 'base' || o.scope === 'all'));
  // 没学过的词：原来的几个、追加的几个
  const unSplit = () => { const u = unlearned(); return { b: u.filter(c => c.src !== 'extra').length, x: u.filter(c => c.src === 'extra').length }; };
  // 选项上的字：单独的周测写「只考原来的 100 个」「原来的和追加的一起考（140 个）」；合成一场的卷写清周测部分几个、整卷几题
  function scopeLab(x, o) {
    const merged = (x.parts || []).length > 1, wn = num(o.wn), n = num(o.n);
    if (o.scope === 'base') return !merged ? '只考原来的 ' + wn + ' 个' : wn ? '周测部分只考原来的 ' + wn + ' 个（整卷共 ' + n + ' 题）' : '只考原来的（本周部分 0 个，整卷 ' + n + ' 题）';
    return !merged ? '原来的和追加的一起考（' + wn + ' 个）' : '周测部分和追加的一起考 ' + wn + ' 个（整卷共 ' + n + ' 题）';
  }
  // 选择窗里的说明：没有「一起考」这一项时说为什么；追加的词有一部分已经考过时提醒会再考一遍
  function scopeNote(x, ob, oa) {
    const xt = XT(), L = num(xt.left), C = num(xt.can), E = num(xt.extra), out = [];
    if (!oa) out.push(L > 0 && C === 0 ? '追加的 ' + L + ' 个还没学，这次周测只考原来的' + (ob && num(ob.wn) ? ' ' + num(ob.wn) + ' 个' : '') + '。'   /* 12-03（决定 10）：合卷本周部分 0 个时不写「0 个」 */ : '追加的词现在没有能考的，这次周测只考原来的。');
    else if (L < E) out.push('追加的词里考过的也会再考一遍，按这次的结果算。');
    if (oa && L > C) out.push('追加的词里还有 ' + (L - C) + ' 个没学，一起考也不会考到。');
    return out.map(t => '<div>' + t + '</div>').join('');
  }
  function tDesc(x) {
    const c = D.cfg, un = unlearned().length, parts = x.parts || [x.kind], lines = [];
    const t = tN(x), pick = canPick(x);   // 12-02：追加过、还没开考、数据库到了第 43 步：开考时选范围，这里不写死全量题数
    const cnt = !x.started && !x.done && optWait() ? '题数正在核对……' : pick ? '题数看开考时选的范围' : x.started && x.n ? '本次 ' + x.n + ' 题' : (t.about ? '本次约 ' : '本次 ') + t.n + ' 题';
    lines.push('<b>' + cnt + '｜答对 ' + num(x.pass, 95) + '% 及格</b>');
    if (parts.includes('week') && XT() && num(XT().extra) > 0) {
      // 12-02：原来的词、追加的词分开说；「挪到下周」只说原来的词（没学的追加词不带到下周）
      const u = unSplit();
      lines.push((x.started ? (x.scope === 'base' ? '这一场只考本周原来的词' : '这一场原来的和追加的一起考') : '本周原来的词（含上周带来的）全部都考；追加的词点「开始」时选要不要一起考') +
        (u.b ? (c.untaught === 'next' ? '；还有 ' + u.b + ' 个没学的词，这次不考，挪到下周' : '；还有 ' + u.b + ' 个没学的词，这次也会考，最好先学完') : '') +
        (u.x ? (c.untaught === 'next' ? '；还有 ' + u.x + ' 个追加的词没学，这次不考' : '；还有 ' + u.x + ' 个追加的词没学，一起考的话也会考') : '') + '。');
    } else if (parts.includes('week') && XT()) {
      // 12-03（决定 9）：数据库到了第 43 步、这一周没有追加的词：不写「含追加的」
      lines.push('本周原来的词（含上周带来的）全部都考' + (un ? (c.untaught === 'next' ? '；还有 ' + un + ' 个没学的词，这次不考，挪到下周' : '；还有 ' + un + ' 个没学的词，这次也会考，最好先学完') : '') + '。');
    } else
    if (parts.includes('week')) lines.push('本周词单里的词全部都考（含上周带来的、追加的）' + (un ? (c.untaught === 'next' ? '；还有 ' + un + ' 个没学的词，这次不考，挪到下周' : '；还有 ' + un + ' 个没学的词，这次也会考，最好先学完') : '') + '。');
    if (parts.includes('review')) lines.push('从前几周学过的词里抽题' + (c.revMust === false ? '' : '，前几周错过的一定会抽到') + (D.week.kind === 'R' && D.week.ncarry ? '，带过来的 ' + D.week.ncarry + ' 个错词也一起考' : '') + '。');
    if (parts.includes('quarter')) lines.push('季度测：从最近这段时间学过的词里抽题。');
    if (parts.includes('year')) lines.push('年测：从这一年学过的词里抽题。');
    if (c.instant === true) {
      const wy = JN.filter(([t]) => (c.whyT || {})[t]).map(([, nm]) => nm);
      lines.push('每题选了<b>马上告诉你对不对</b>，选了就不能改' + (wy.length ? '；' + wy.join('、') + '题还会显示解析' : '') + '。答错的词马上放进错词本。');
      lines.push('开始后可以中途退出，回来点「接着考」：答过的题都记下了（换手机也在）。');
    } else lines.push(canStore ? '开始后可以中途退出，用<b>同一部手机、同一个浏览器</b>回来点「接着考」；交卷后不能再改。' : '<span class="bad">这个浏览器不能保存答案</span>：开始后请一次答完再离开，中途关掉页面答案会丢。');
    return lines.map(l => '<div>' + l + '</div>').join('');
  }
  const JN = [['yomi', '漢字読み'], ['hyoki', '表記'], ['bunmyaku', '文脈規定'], ['iikae', '言い換え'], ['yoho', '用法']];
  // 11-28 方案甲：各题型正确率（tyHTML）从「我的」（原「进度」）页挪到这里，放在测验页最下面：
  //   等待开课时不显示（还没有成绩，进页也不读）；正在考（T）、在练习／刷题（PR，render 走 pracHTML）时不显示；本周没有测验时照样显示（看以前的）
  function testHTML() {
    const w = D.week, list = D.tests || [];
    if (w.waiting || w.today < w.start) return '<div class="box"><h2>还没开始</h2><div class="muted">第 1 周从 ' + md(w.start) + ' 开始。</div></div>';
    if (T) return quizHTML();
    if (!list.length) return '<div class="box"><h2>这周没有测验</h2></div>' + tyHTML();
    let h = list.length > 1 ? '<div class="muted">这周有 ' + list.length + ' 场测验，按顺序一场一场考。</div>' : '';
    // 考完了的那张卡（原来的场次、追加测共用）
    const doneCard = x => '<div class="card' + (x.kind === 'extra' ? ' xcard' : '') + '"' + (x.kind === 'extra' ? ' data-xt="done"' : '') + '><h2>' + tName(x) + ' 考完了</h2><div class="stats">' +
          '<div class="stat"><b>' + num(x.score) + ' / ' + num(x.total) + '</b><span>答对</span></div>' +
          '<div class="stat"><b>' + (x.total ? Math.floor(x.score * 100 / x.total) : 0) + '%</b><span>正确率</span></div>' +
          '<div class="stat"><b>' + (x.passed ? '及格' : x.manual ? '老师放行' : '没及格') + '</b><span>结果</span></div></div>' +
          (has37() && x.id ? '<div class="small">' + ttBtn(x.id) + (TT.open.has(x.id) ? '<div class="ttbox" data-ttbox="' + esc(x.id) + '">' + ttHTML(x.id) + '</div>' : '') + '</div>' : '') +
          (!(x.passed || x.manual) && num(x.total) ? '<div class="failn">差 <b>' + Math.max(0, needN(x.total, x.pass) - num(x.score)) + '</b> 题及格（及格线 ' + num(x.pass, 95) + '%，要答对 ' + needN(x.total, x.pass) + ' 题）。' + failNote(x.parts || [x.kind], num(x.total) - num(x.score)) + '</div>' : '') +   // 12-01（D5）：差几题、及格线、接下来会怎样
          (x.id && num(x.total) > num(x.score) ? '<div><button class="btn" data-act="ptest" data-tid="' + esc(x.id) + '">练本次错题（' + (num(x.total) - num(x.score)) + ' 题）</button> <span class="small muted">不算成绩</span></div>' : '') +
          (x.id && x.redo ? '<div><button class="btn" data-act="pretest" data-tid="' + esc(x.id) + '">整卷再做一遍（' + num(x.total) + ' 题）</button> <span class="small muted">原题再做，不算成绩</span></div>' : '') + '</div>';
    const graceLine = x => x.started && D.week.grace && D.week.gend ? '<div class="small muted">本周已经截止：这一场是截止前开考的，' + hm(new Date(Date.parse(D.week.gend))) + ' 前交卷才算成绩。</div>' : '';
    list.forEach((x, i) => {
      // 12-04（代码复查第 1 轮 4）：宽限里（本周已经截止）没开考、又在「正在核对」的那一场：先说截止（和今天页一样，走下面普通那一张的「已经截止」），
      //   不写「正在核对」、不给「重新读取」（这时候核对出来有题也不能开考）
      const cut = wkPast() && !x.started && tWait(x);
      if (x.done) {
        h += doneCard(x);
      } else if (tWait(x) && !cut) {
        // 第 3 版（A5）：刚学出了新词，这一场现在能出几题还没重取：先不写「不用考」，等重取回来再定（没连上网时可以点「重新读取」）
        h += '<div class="card twait" data-kd="' + esc(x.kind) + '"><h2>' + tName(x) + '</h2><div class="muted">刚学了新词，正在核对这一场现在有没有可考的词…… <button type="button" class="gbtn" data-act="reload">重新读取</button></div></div>';
      } else if (tNone(x) && !cut) {
        // 12-01（A5）：这一场没有可考的词：不给「开始」（点了只会报错），也不挡后面的场次
        h += '<div class="card tnone" data-kd="' + esc(x.kind) + '"><h2>' + tName(x) + '</h2><div class="muted">这次没有可考的词，不用考。</div></div>';
      } else {
        const before = list.slice(0, i).some(y => !y.done && !tSkip(y));   // 12-04（E5）：「正在核对」的那一场也挡后面的
        // 12-01（B1）：这一周已经到点（宽限里）：没开考的不能再开；开了考的照常「接着考」。（A5）本周的词还一个都没学、而没学的这次不考：先去学
        // 12-02（学考分开）：已经开了没交的卷，「接着考」不受场次顺序、别的卷没交的限制（这两条只拦新开的「开始」）——
        //   不然升级前只有后一场开着的学生，两边都点不了。别的卷没交时不能新开（数据库第 43 步起服务器也拦；没有 xt 时照原来的不拦）
        // 12-03（第 2 版）：「接着考不受顺序限制」「别的卷没交不能新开」按库到没到第 43 步判断（S43；回顾周没有 xt 也一样），今天页用同一个条件；没到第 43 步照原来的（按顺序）。
        //   wait：范围选项可能过期（刚交卷、刚学了词……）——新开的按钮先写「正在核对……」，读到新的再给点（见 optSync）
        const oth = S43() && !x.started ? openOther(x) : null;
        const past = wkPast() && !x.started, yet = !past && tYet(x), off = S43() ? !x.started && (before || past || yet || !!oth) : before || past || yet;
        const wait = !off && !x.started && optWait();
        h += '<div class="card"><h2>' + tName(x) + '</h2>' + (past ? '' : '<div class="muted tdesc">' + tDesc(x) + '</div>') +
          '<div><button class="btn main" data-act="tstart" data-kd="' + esc(x.kind) + '"' + (off || wait ? ' disabled' : '') + (wait ? ' data-wait="1"' : '') + '>' + (x.started ? '接着考' : wait ? '正在核对……' : '开始') + '</button>' + (wait ? optRetry() : '') +
          (x.started ? '' : past ? ' <span class="muted">本周已经截止，这一场没有开考，不能再考了</span>' : oth ? ' <span class="muted">先交完' + (oth.kind === 'extra' ? '追加测' : '「' + tName(oth) + '」') + '</span>' : before ? ' <span class="muted">先考完上面那场</span>' : yet ? ' <span class="muted">本周的词还没学：先去学，学过的才考</span>' : '') + '</div>' +
          graceLine(x) + '</div>';
      }
    });
    // 12-02（学考分开）：追加测——交了的各一张成绩卡；开了没交的一张「接着考」（宽限里也一直留着）；还有没考过的追加词、本周没到点时一张「追加的词」
    const xt = XT();
    if (xt && w.kind === 'L') {
      const xs = xt.tests || [], xo = xs.find(y => !y.done);
      xs.filter(y => y.done).forEach(x => { h += doneCard(x); });
      if (xo) h += '<div class="card xcard" data-xt="open"><h2>' + tName(xo) + ' · 考到一半</h2><div class="muted">' + (xo.scope === 'all' ? '追加的和之前的一起考' : '只考追加的词') + '，' + num(xo.n) + ' 题。</div>' +
        '<div><button class="btn main" data-act="tstart" data-kd="extra" data-tid="' + esc(xo.id) + '">接着考</button></div>' + graceLine(xo) + '</div>';
      else if (!wkPast() && num(xt.left) > 0) {
        const L = num(xt.left), C = num(xt.can), oth = openOther(null), on = (xt.opts || []).find(o => o.kd === 'extra' && o.scope === 'new'), oa = (xt.opts || []).find(o => o.kd === 'extra' && o.scope === 'all');
        const nNew = on ? num(on.n) : C, showAll = !!oa || (xt.baseDone && C > 0);
        // 12-03（第 3 版，决定 3）：核对期间（optWait）这张卡的正文、按钮都不写可能过期的数（有别的卷没交、按钮本来就禁用时也一样）；
        //   灰按钮旁边在没有核对正在路上时有「重新读取」（optRetry）
        if (optWait()) h += '<div class="card xcard" data-xt="new" data-wait="1"><h2>追加的词</h2><div class="muted">追加的词：正在核对还有几个没考、现在能考几个……</div>' +
          '<div class="xbtns"><button class="btn main" disabled data-wait="1">正在核对……</button>' + optRetry() + (oth ? ' <span class="muted">先交完' + (oth.kind === 'extra' ? '追加测' : '「' + tName(oth) + '」') + '</span>' : '') + '</div>' +
          '<div class="small muted">学过但到 ' + dlTxt(w.end) + ' 还没考的，会排进后面的词单；没学的不带。</div></div>';
        else
        h += '<div class="card xcard" data-xt="new"><h2>追加的词</h2><div class="muted">' +
          (C > 0 ? '追加的 ' + L + ' 个还没考' + (L > C ? '，其中 ' + (L - C) + ' 个还没学，学完才能考' : '') + '。考不考都行。' : '追加的 ' + L + ' 个还没学，学完才能考。') +
          '</div>' +
          // 12-03（决定 1）：选项可能过期时不写旧题数、不给点：一个灰的「正在核对……」，读到新的再画两个按钮
          (C > 0 ? '<div class="xbtns"><button class="btn main" data-act="tstart" data-kd="extra" data-sc="new"' + (oth ? ' disabled' : '') + '>只考追加的 ' + nNew + ' 个</button>' +
            (showAll ? ' <button class="btn" data-act="tstart" data-kd="extra" data-sc="all"' + (oth ? ' disabled' : '') + '>和之前的一起考' + (oa ? '（' + num(oa.n) + ' 个）' : '') + '</button>' : '') +
            (oth ? ' <span class="muted">先交完' + (oth.kind === 'extra' ? '追加测' : '「' + tName(oth) + '」') + '</span>' : '') + '</div>' +
            (showAll ? '<div class="small muted">「和之前的一起考」：以前的分数保留。原来的词会再考一遍，带不带看这次结果。</div>' : '') : '') +
          '<div class="small muted">学过但到 ' + dlTxt(w.end) + ' 还没考的，会排进后面的词单；没学的不带。</div></div>';
      }
    }
    if (list.length && list.some(x => x.done) && list.every(x => x.done || tSkip(x))) h += '<div class="muted">' + dlTxt(w.end) + ' 自动进入下一周。' + (D.errbook.length ? ' <button class="link" data-tab="err">看错词本</button>' : '') + '</div>';
    if ((D.history || []).length) {
      // 11-28 方案甲：以前的成绩从表格改成一行一场（第几周 · 类型、成绩、结果；下面一排「练错题」「整卷再做」「按题型」），出现条件照旧（prac/redo/id/total）
      h += '<div class="box histb"><h2>以前的成绩</h2><div class="hist">' +
        D.history.map(x => {
          const btns = (x.prac && x.id && num(x.total) > num(x.score) ? '<button type="button" class="link" data-act="ptest" data-tid="' + esc(x.id) + '">练错题</button>' : '') +
            (x.redo && x.id && num(x.total) ? '<button type="button" class="link" data-act="pretest" data-tid="' + esc(x.id) + '">整卷再做</button>' : '') +
            (x.id && num(x.total) ? ttBtn(x.id, '按题型') : '');
          return '<div class="hrow"><div class="hl1"><b>第 ' + num(x.no) + ' 周 · ' + esc(x.kind === 'extra' ? xName(x) : KN[x.kind] || x.kind) + '</b><span class="sc">' + (x.total ? num(x.score) + ' / ' + num(x.total) : '没考') + '</span>' +
            (x.total ? (x.passed ? '<span class="chip ok">及格</span>' : x.manual ? '<span class="chip">放行</span>' : '<span class="chip bad">没及格</span>') : '<span class="muted">—</span>') + '</div>' +
            (btns ? '<div class="hl2">' + btns + '</div>' : '') +
            (x.id && TT.open.has(x.id) ? '<div class="ttbox" data-ttbox="' + esc(x.id) + '">' + ttHTML(x.id) + '</div>' : '') + '</div>';
        }).join('') + '</div>' +
        '<div class="small muted">「练错题」：拿那场错的词换一道题再练（最近交卷的 5 场可以练）。' + (D.drill && num(D.drill.retest) ? '「整卷再做」：整张卷子原题再做一遍（最近交卷的 ' + num(D.drill.retest) + ' 场可以做）。' : '') + '都不算成绩、不改错词本。' + (has37() ? '「按题型」：这场每种题型对了几题。' : '') + '</div></div>';
    }
    return h + tyHTML();
  }
  async function tstart(btn) {
    if (starting) return;
    // 12-01（B1）：离这一周截止不到 60 分钟才开考（新开的一场）：先说清楚还剩多久、到点以后怎么办，学生自己决定
    // 第 3 版（复查第 2 轮建议 1）：点「开始」的这一刻就把「哪一周、几点截止、哪一场」定下来（wk0／end0／kd0）——提醒窗开着的时候页面的数据可能被后台读取换成下一周，
    //   后面核对截止、发请求都只用这一刻定下的，不用后来才换上的那一周
    // 12-02（学考分开）：按钮上的 kd＝场次（追加测是 extra），sc＝范围（新开追加测：new／all），tid＝接着考哪一张追加测。
    //   这次是不是「新开一张」（fresh）：追加测看有没有 tid；普通场次看那一行开没开考。选范围、不到 60 分钟的提醒只对新开的出
    const wantTid = btn.dataset.tid || null;
    let kd0 = btn.dataset.kd || null, sc = btn.dataset.sc || null, asked = false;
    const isFresh = () => kd0 === 'extra' ? !wantTid : (y => !!y && !y.started)((D.tests || []).find(y => y.kind === kd0));
    // 12-03（第 2 版，决定 1-a）：要新开一张卷、而范围选项可能过期（刚交卷、刚开过卷、刚追加、刚学了词）：先重读，读到新的再往下；
    //   没读到→不发开考请求（页面上有「重新读取」）。正常情况下这时按钮是灰的「正在核对……」，这里是兜底
    if (XT() && optAt && isFresh()) {
      starting = true; const got = await optSync(); starting = false;
      if (!got) { toast('题数还没核对好，这一场先没有开考；连上网以后点「重新读取」', 5000); if (tab === 'test' && !T && !PR) render();   /* 12-03（第 3 版）：这时页面上一定有「重新读取」（顶上的提示或者灰按钮旁边） */ return; }
      if (tab !== 'test' || T || PR || !D || !D.week) return;
      // 重读以后这个按钮说的那一项可能已经没有了（比如追加的词已经在别处考过）：追加测照新的选项核对一遍，没有就不发
      if (kd0 === 'extra' && !wantTid && !((XT() && XT().opts) || []).some(o => o.kd === 'extra' && o.scope === sc)) { toast('页面已经更新，请照现在的按钮再点一次'); render(); return; }
      if (!isFresh() && kd0 !== 'extra') { render(); return; }   // 这一场已经在别处开考了：页面已经换成「接着考」
    }
    const wk0 = D.week.id, end0 = D.week.end, v42 = 'grace' in D.week, xt = XT();
    const x0 = kd0 === 'extra' ? null : (D.tests || []).find(y => y.kind === kd0), dl = weekDlMs(end0);
    const fresh = isFresh();
    starting = true;   // 选范围、提醒的窗开着的时候一直占着（连点两下不会问两次）
    // ① 这一场含周测、追加过、还没开考（数据库到了第 43 步才会给选项）：先选考哪一堆。选项和题数都是服务器算好的（xt.opts）
    // 12-03（第 2 版，决定 1-b、c）：数据库到了第 43 步（有 xt），新开含周测的卷一律带范围——
    //   这一周有追加的词：必须从服务器给的选项里选；拿不到这一场的选项（到点了、有卷没交、整卷 0 题）就不发请求，提示并重读；
    //   没有追加的词：不问，直接按「只考原来的」发（万一另一台设备刚追加过，这张卷也不会把没学的追加词标要带）
    if (xt && fresh && kd0 !== 'extra' && tParts(x0).includes('week')) {
      const ops = (xt.opts || []).filter(o => o.kd === kd0), ob = ops.find(o => o.scope === 'base'), oa = ops.find(o => o.scope === 'all');
      const on = (xt.opts || []).find(o => o.kd === 'extra' && o.scope === 'new');
      if (num(xt.extra) <= 0) sc = 'base';
      else if (!(ob || oa)) { starting = false; toast('这一场现在开不了，正在重新读取'); reload(); return; }
      else {
        asked = true;
        const v = await ask('这次考哪些词？', scopeNote(x0, ob, oa),
          [ob && ['base', scopeLab(x0, ob), true], oa && ['all', scopeLab(x0, oa)], on && ['new', '只考追加的 ' + num(on.n) + ' 个（' + tName(x0).replace('（合成一场）', '') + '先不考）'], ['no', '先不考']].filter(Boolean));
        if (v !== 'base' && v !== 'all' && v !== 'new') { starting = false; return; }
        if (v === 'new') { kd0 = 'extra'; sc = 'new'; } else sc = v;
      }
    }
    // ② 离截止不到 60 分钟才新开一场（追加测也一样；接着考不问）
    const lf = dl - Date.now();
    if (fresh && Number.isFinite(lf) && lf > 0 && lf < 3600000) {
      asked = true;
      const v = await ask('离截止只剩 ' + leftTxt(lf), '这一周 ' + dlTxt(end0) + ' 截止。' +
        (v42 ? '现在开考的话，到点以后还可以接着答，最晚 <b>' + hm(new Date(dl + 2 * 3600000)) + '</b> 前交卷才算成绩；到时候没交卷就不记成绩。' : '到点还没交卷的话，这场就不记成绩。时间不够就先别开考。'),
        [['no', '先不考'], ['go', '现在开考', true]]);
      if (v !== 'go') { starting = false; return; }
    }
    starting = false;
    if (asked) {
      if (tab !== 'test' || T || PR) return;
      // 窗开着的时候页面已经换到另一周（后台读取刚好回来）：这一场是上一周的，取消、不发请求（页面已经是新的一周了）
      if (!D || !D.week || D.week.id !== wk0) { toast('已经换周了' + (D && D.week && D.week.no ? '：现在是第 ' + D.week.no + ' 周' : '') + '，刚才那一场是上一周的，没有开考', 5000); render(); return; }
      // 第 2 版（复查第 1 轮必须改 1）：窗开着的时候可能已经过了截止：发请求前再查一次，过了就不开考、重新读取
      if (dl - Date.now() <= 0) { toast('这一周刚刚截止了，这一场没有开考', 5000); reload(null, false); return; }
    }
    starting = true; document.querySelectorAll('[data-act="tstart"]').forEach(b => b.disabled = true);
    // 第 2 版：开考时带上页面上看到的这一周（写成「场次@周编号」）：服务器发现已经换周了就不建卷（不会把上一周页面上的「开始」开成下一周的卷）。
    //   数据库还没到第 42 步（学生页读取的 week 里没有 grace）时不带，照原来的发；万一带了而数据库不认（回「这周的测验都考完了」），不带周编号再发一次
    // 12-02：带范围的写成「场次@范围@周编号」，接着考追加测写成「extra@周编号」。这两种（strict）绝不走「去掉周编号再发一次」的退路；
    //   被服务器明确拒绝就提示并重新读取，原请求只发这一次
    const strict = !!sc || kd0 === 'extra';
    const kd1 = strict ? kd0 + (sc ? '@' + sc : '') + '@' + wk0 : kd0 && wk0 && v42 ? kd0 + '@' + wk0 : kd0;
    try {
      let r;
      try { r = await rpc('stu_test_start', { kd: kd1, cv: CV }, { obj: true }); }
      catch (e0) { if (!strict && kd1 !== kd0 && /这周的测验都考完了/.test(e0.message)) r = await rpc('stu_test_start', { kd: kd0, cv: CV }, { obj: true }); else throw e0; }
      if (!r.id || !Array.isArray(r.items) || !r.items.length || !r.items.every(i => i && Array.isArray(i.o) && i.o.length >= 2)) throw new Error('试卷没有读出来，请刷新页面再试');
      // 12-02：点的是某一张追加测的「接着考」，回来的却不是这张（那张已经在别处交了、又开了新的一张）：不进答题页、不写草稿，提示并重新读取
      if (wantTid && r.id !== wantTid) { starting = false; toast('刚才那张已经交了', 5000); reload(); return; }
      // 12-03（第 2 版，决定 4）：回来的卷不是页面现在这一周的（等回复的时候页面已经读到了下一周，或者回复里的周和请求的不一样）：
      //   不登记、不进答题页、不写草稿，重新读取（卷在服务器上是上一周的，到点自己作废）。数据库没到第 42 步时请求不带周编号，照原来的
      if (v42 && ((r.week_id && r.week_id !== wk0) || !D || !D.week || D.week.id !== wk0)) {
        starting = false; toast('已经换周了' + (D && D.week && D.week.no ? '：现在是第 ' + D.week.no + ' 周' : '') + '，刚才那一场是上一周的', 5000);
        if (focusKind() === 'card') reload(null, true); else reload(); return;
      }
      optTouch();   // 开卷成功：别的新开选项都过期了（见 optAt）
      // 12-02：把卷号登记到本地——追加测、已有卷号的严格按卷号；普通场次第一次拿到卷号时登记到「同一场次、还没有卷号」的那一行；新开的追加测加一行
      let row = rowFor(r);
      if (row) { row.started = true; row.id = r.id; row.n = r.items.length; if (r.scope !== undefined) row.scope = r.scope; }
      else if (r.kind === 'extra' && XT()) { const ts = XT().tests || (XT().tests = []); ts.push(row = { id: r.id, kind: 'extra', parts: ['extra'], scope: r.scope, started: true, done: false, n: r.items.length, pass: r.pass, nth: ts.length + 1 }); ts.forEach(z => z.of = ts.length); }
      if (XT() && fresh) XT().opts = [];   // 有卷没交时不能再开别的（服务器这时也不给选项）；交卷后重新读取会给新的
      // 12-01（A9）：等回复的时候学生已经切到别的页签、或者进了练习：卷子服务器已经开好了，只把这一场标成「考到一半」，不在后台留一张看不见的考卷
      //   （留着的话，打印、词表、随身听、快刷、刷题这些按钮会因为「正在考」悄悄不理人）；回到测验页点「接着考」就是这张卷
      if (tab !== 'test' || PR) {
        starting = false;
        syncStar(r);
        if (!PR && !onBack()) render();
        toast('测验已经开考了，回「测验」页点「接着考」');
        return;
      }
      advStop(); qNode = null;   // 12-04：开卷：倒计时、节点页都从头来；这次打开出过的节点记在卷上（T.nodes）
      T = r; T.week = r.week_id || D.week.id; T.nodes = new Set();   // 这张卷属于哪一周（页面还停在上周时，以卷为准）
      tGone = null;   // 第 3 版（A4）：服务器刚确认这张卷还能答：上一次留下的「可能已经在别处交了」不算数了（不然第一下选不上、草稿也不写回）
      syncStar(r);
      // 12-02：回来的卷的范围和选的不一样（另一个窗口先开了、或者旧网页开的不带范围的卷）：照卷上的说一句
      if (sc && XT() && num(XT().extra) > 0 && (r.scope || 'all') !== sc) toast(   /* 12-03：这一周没有追加的词时不说「只考原来的／一起考」这类话 */'这一场已经开考了，考的是：' + (r.kind === 'extra' ? (r.scope === 'new' ? '只考追加的' : '追加的和之前的一起考') : (r.scope === 'base' ? '只考原来的' : '原来的和追加的一起考')) + '（' + r.items.length + ' 题）', 5000);
      const n = T.items.length;
      instant = r.instant === true;
      ans = restore(T.id, T.items) || new Array(n).fill(null);
      // 当场判对错：服务器上已经记下的题以服务器为准（换了手机、浏览器也接得上）；判过的结果这个页面里有就直接用，没有的看到时再取
      srv = new Set(); pend = new Map(); fetchBad = new Set(); answering = null; fetching = null; syncBad = false;   // 旧请求回来时会核对编号，不会动这些
      if (instant && Array.isArray(r.picks) && r.picks.length === n)
        r.picks.forEach((v, i) => { if (Number.isInteger(v) && v >= 0 && v < T.items[i].o.length) { ans[i] = v; srv.add(i); } });
      const old = memRes.get(T.id) || [];
      res = Array.from({ length: n }, (_, i) => srv.has(i) && old[i] && old[i].mine === ans[i] ? old[i] : null);
      memRes.set(T.id, res);
      { let s = -1; for (let i = 0; i < n; i++) if (!qDone(i)) { s = i; break; } goQ(s < 0 ? n - 1 : s); }   // 12-04（§5.0）：从第一道还没答过（qDone）的题接着考；都答过取最后一题
      stored = true; save();
      starting = false; render(); window.scrollTo({ top: 0 });
      if (T.week !== D.week.id) reload();   // 页面还停在上一周：卷是本周的，把页面也换到本周（卷不动）
    } catch (e) {   // 12-01（A9）：切到别处正看着卡背时不重画；（B1）服务器说已经截止、已经换周了：重新读取（学生在卡片上时走后台那条路，不打断）
      starting = false; T = null; fail(e);
      // 12-02：服务器明确拒绝（范围不对、有别的卷没交、已经交了、都考过了、还没学……）：重新读取，页面照最新的样子画；重读失败时页面上有「重新读取」
      // 12-03（第 2 版，决定 5）：带范围的、接着考追加测的请求（strict）只要是服务器的业务拒绝（4xx：不是断网、超时、服务器出错）就重读，不再逐句对原话；
      //   普通场次「已经考完了」「没有可以考的词」也重读
      if (/已经截止|已经换周了|还没交|正在考|考完了|没有可以考的词/.test(e.message) || (strict && e.status >= 400 && e.status < 500)) { if (focusKind() === 'card') reload(null, true); else reload(); }
      else if (!onBack()) render();
    }
  }
  // 题型：问法、题干、选项的样子
  const QT = {
    jc: '这个词是什么意思？', cj: '哪个日语词是这个意思？', kr: '这个词怎么读？',
    yomi: '画线的词怎么读？', hyoki: '画线的词用汉字怎么写？', bunmyaku: '（　）里放哪个最合适？',
    iikae: '哪个和画线部分的意思最接近？', yoho: '这个词用得对的是哪一句？',
    ac: '听读音，选出它的中文意思（点喇叭可以重播）',
  };
  const qText = it => it.s ? (it.t === 'kr' ? '画线的词在这句里怎么读？' : '画线的词在这句里是什么意思？') : (QT[it.t] || '');
  const isJ = t => ['yomi', 'hyoki', 'bunmyaku', 'iikae', 'yoho'].includes(t);
  const sentHTML = (q, cls) => '<div class="qs' + (cls || '') + '" lang="ja">' + rb(q).replace(/（　）/g, '<span class="blank">（　　）</span>') + '</div>';
  // 第 38 步：听音选意思——题面不写这个词，只有一个大喇叭（出题时自动播一次，点了重播）和「慢速再听」；答完才显示写法、读音、意思
  const acStem = it => '<div class="acq"><button type="button" class="say acbig" data-audio="' + esc(aud(it.id)) + '" aria-label="听读音（点一下重播）">' + SPK + '</button>' +
    '<button type="button" class="gbtn" data-audio="' + esc(aud(it.id)) + '" data-spd="' + SLOW + '">慢速再听</button></div>';
  const acCard = (it, rs) => it && it.t === 'ac' && rs && rs.card && rs.card.w ? '<div class="acw"><div class="head"><span class="w" lang="ja">' + esc(rs.card.w) + '</span>' + (rs.card.r && rs.card.r !== rs.card.w ? '<span class="r" lang="ja">' + esc(rs.card.r) + '</span>' : '') +
    sayBtn(aud(it.id), '再听一遍') + slowBtn(aud(it.id), '慢速再听一遍') + '</div><div class="acm">' + esc(rs.card.m) + '</div></div>' : '';
  const stemHTML = it => it.t === 'ac' ? acStem(it) : it.s ? sentHTML(it.s) : isJ(it.t) && it.t !== 'yoho' ? sentHTML(it.q)
    : '<div class="q' + (it.t === 'cj' ? ' zhq' : '') + '" lang="' + (it.t === 'cj' ? 'zh' : 'ja') + '">' + esc(it.q) + '</div>';
  // 11-28 方案甲：选项里的注音浮在字上方（fr：注音绝对定位在字的上面，不把字撑开，从字的左边起、不往左探出）；
  // 用法题（整句当选项）照旧用普通注音，长句能一行行换行
  const rbf = s => esc(s).replace(KANJI, (m, a, b, c, d) => '<span class="fr">' + (a || c) + '<i>' + (b || d) + '</i></span>').replace(/«/g, '<mark>').replace(/»/g, '</mark>');
  const optHTML = (it, o) => isJ(it.t) ? (it.t === 'yoho' ? rb(o) : rbf(o)) : esc(o);
  const jpOpt = t => t !== 'jc' && t !== 'ac';
  // 听音题第一次显示（还没答）时自动播一次读音；同一题重画不再播（手机浏览器不让自动播时会提示点喇叭）。听音题只在练习、刷题里有（正式测验不出）
  let lastAuto = '';
  function acAuto() {
    let it = null, key = '';
    if (PR && tab === PR.back && !PR.ended && PR.qi < PR.items.length) { it = PR.items[PR.qi]; if (it && it.t === 'ac' && !PR.res[PR.qi] && !(PR.skip && PR.skip.has(PR.qi))) key = 'p' + PR.id + ':' + PR.qi; }
    if (!key || key === lastAuto) return;
    lastAuto = key; play(aud(it.id));
  }
  // rs：当场判过的结果（选的标红/绿、正确的标绿）；lock：这题的选项不能再点
  // 题目上方的「N3 ★★★★」（第 36 步：测验、练习、刷题都有；老师关了「显示档和难度星级」就不显示——服务器那时根本不给档和星；旧数据库没给就不显示）
  const starOn = () => !(D && D.drill && D.drill.star === false);
  const syncStar = r => { if (r && typeof r.star === 'boolean' && D && D.drill) D.drill.star = r.star; };   // 出题、开考、刷题页的回复带着现在的设置
  function badge(it) {
    if (!it || !it.lv || !LV.includes(it.lv) || !starOn()) return '';
    const s = Number.isInteger(it.st) && it.st >= 1 && it.st <= 5 ? it.st : 0;
    return '<div class="qlv"><span class="lvb" data-lv="' + esc(it.lv) + '">' + esc(it.lv) + '</span>' + (s ? '<span class="stars" role="img" aria-label="难度 ' + s + ' 星（满 5 星，同一档里比）">' + '★'.repeat(s) + '<span class="off">' + '★'.repeat(5 - s) + '</span></span>' : '') + '</div>';
  }
  // 11-28 方案甲：题型、等级、难度星放一行（qhd：题型小标签＋原来的 badge）；判过对错（rs＝服务器给的结果）以后，
  //   选项右边写看得见的「正确答案」「你选的」（答对时那一项写「你选对了」；没答的只标正确答案）——读屏照旧念 .sr 里的那句，看得见的这几个字不重复念
  //   没有结果（还没答、正在判、超时没确认、已经记下但结果还没取回）时不标，不提前露出答案
  // 12-04（§5.3）：fold（第 5 个参数，默认不收）＝答错以后只画「你选的」「正确答案」两项，另外的收成一行小字（只有正式测验当场判对错、答错、不是用法题时传真；
  //   练习、刷题不传——闭包里的 instant 可能是上一张正式卷的，不能在这里自己判）。按钮的 data-opt 仍是原来的编号
  function qBody(it, sel, rs, lock, fold) {
    const keep = j => !fold || !rs || j === rs.a || j === rs.mine, rest = fold && rs ? it.o.filter((o, j) => !keep(j)) : [];
    return '<div class="qhd"><span class="chip qtype"' + (isJ(it.t) ? ' lang="ja"' : '') + '>' + esc(tName2(it.t)) + '</span>' + badge(it) + '</div>' + '<div class="muted">' + qText(it) + '</div>' + stemHTML(it) +
      '<div class="opts' + (it.t === 'yoho' ? ' long' : '') + (rs ? ' judged' : '') + (rest.length ? ' folded' : '') + '" role="group" aria-label="选项">' + it.o.map((o, j) => {
        if (!keep(j)) return '';
        let cls = 'opt' + (jpOpt(it.t) ? ' jpo' : ''), no = String(j + 1), say = '', tag = '';
        if (rs) { if (j === rs.a) { cls += ' right'; no = '✓'; say = '（正确答案）'; tag = j === rs.mine ? '你选对了' : '正确答案'; } else if (j === rs.mine) { cls += ' wrong'; no = '✗'; say = '（你选的，错了）'; tag = '你选的'; } }
        else if (sel === j) cls += ' sel';
        return '<button type="button" class="' + cls + '" data-opt="' + j + '" aria-pressed="' + (sel === j) + '"' + (lock ? ' disabled' : '') + (jpOpt(it.t) ? ' lang="ja"' : '') + '><span class="no">' + no + '</span><span class="ot">' + optHTML(it, o) + (say ? '<span class="sr">' + say + '</span>' : '') + '</span>' +
          (tag ? '<span class="ost" lang="zh" aria-hidden="true">' + tag + '</span>' : '') + '</button>';
      }).join('') + '</div>' +
      (rest.length ? '<div class="qrest">另外' + (['', '一', '两', '三', '四', '五'][rest.length] || rest.length) + '个选项：' + rest.map(o => '<span' + (jpOpt(it.t) ? ' lang="ja"' : '') + '>' + esc(plain(o)) + '</span>').join('、') + '</div>' : '');
  }
  // 当场判对错的这一题下面显示什么：结果和解析 / 正在判 / 正在取回 / 没取回来
  // 11-28 方案甲：答错时多写一句「已经记进错词本」——只在服务器的判题回执里明确说已经记进去了（inbook === true）才写；没有这个字段（旧服务器）、拿不到回执都不写。
  //   这里只用于正式测验当场判对错（练习、刷题不进错词本，走自己的那一行）
  // 12-04（§5.1、§5.3）：答错写「答错了，正确答案是「…」」（用法题照旧「第 N 个」），和「已经记进错词本」放一行；最后那句默认的提示去掉（第 1 题上面有 .qfirst）
  function verdictHTML(it, rs) {
    if (rs) return (rs.ok ? '<div class="vd ok" role="status">答对了</div>'
      : '<div class="vrow"><div class="vd bad" role="status">' + (it.t === 'yoho' ? '答错了，正确答案是第 ' + (rs.a + 1) + ' 个' : '答错了，正确答案是「' + esc(plain(it.o[rs.a])) + '」') + '</div>' + (rs.inbook === true ? '<div class="ibk">已经记进错词本</div>' : '') + '</div>') +
      (rs.why ? '<div class="why">' + esc(rs.why) + '</div>' : '');
    if (answering && answering.i === qi) return '<div class="vd muted" role="status">正在记答案……</div>';
    if (pend.has(qi)) return '<div class="vd warn" role="status">还没确认是否记下（网络不稳定）。刚才选的是第 ' + (pend.get(qi) + 1) + ' 个，点「再试一次」用同一个答案再记一次 <button type="button" class="gbtn" data-act="retry">再试一次</button></div>';
    if (srv.has(qi)) return fetchBad.has(qi) ? '<div class="vd muted" role="status">这题已经记下了，结果没取回来 <button type="button" class="gbtn" data-act="refetch">再取一次</button></div>' : '<div class="vd muted" role="status">正在取回这题的结果……</div>';
    if (ans[qi] !== null) return '<div class="small muted">上次选的这个还没判对错，点一个选项就判（选了就不能改）</div>';
    return '';
  }
  // ── 12-04（第二批节奏 §5）：周测的「答过」、自动跳到下一题、每 20 题的节点页 ──
  // 答过（§5.0）：当场判对错＝服务器确认过；交卷后看对错＝选了一个合法的选项。进度条、右边按钮、自动跳、节点、接着考从哪题起都用它
  const qDone = i => !!T && (instant ? srv.has(i) : Number.isInteger(ans[i]) && ans[i] >= 0 && ans[i] < T.items[i].o.length);
  const answeredN = () => { let k = 0; if (T) for (let i = 0; i < T.items.length; i++) if (qDone(i)) k++; return k; };
  // 一个计时器：advStop 清掉；goQ＝所有改题号的地方都走它（清倒计时、清节点、这一次停留换号）
  function advStop() { clearTimeout(advT); advT = 0; adv = null; }
  function goQ(i) { advStop(); qNode = null; qi = i; stay++; }
  // 排「马上到下一题」：绑定这张卷＋这一题＋这一次停留；后台（页面看不见）不排
  function advArm(ms) {
    advStop();
    if (!T || document.visibilityState !== 'visible') { render(); return; }
    const tok = { tid: T.id, i: qi, stay, ms, at: Date.now() };
    adv = tok; advT = setTimeout(() => { if (adv === tok) qFwd('auto'); }, ms);
    render();
  }
  // 倒计时还有没有效（只这一处判断）
  function advOk() {
    if (!adv || !T) return false;
    const n = T.items.length;
    return T.id === adv.tid && qi === adv.i && stay === adv.stay && qNode === null && qDone(qi) && answeredN() < n && qi < n - 1 &&
      !submitting && !checking && !starting && !document.querySelector('.modal') && tGone !== T.id && tab === 'test' && !PR && document.visibilityState === 'visible';
  }
  // 「往前一题」只有这一个入口。src：adv（点倒计时按钮、倒计时显示着时按右方向键）、auto（到点）＝消费倒计时；btn（下一题／跳过）、key（右方向键）、node（节点页的「接着做」和快捷键）＝普通往前
  function qFwd(src) {
    if (!T) { advStop(); return; }
    if (Date.now() - advGuard < ADV_GUARD) return;   // 刚由倒计时前进过：400 毫秒内往前的动作都不理（顺手多点的一下不会跳两题）
    const consume = src === 'adv' || src === 'auto';
    if (qNode !== null) { if (consume) return; goQ(qNode); render(); window.scrollTo({ top: 0 }); return; }
    if (consume) {
      if (!advOk()) { advStop(); render(); return; }   // 失效了（换了题、另一个窗口填满了、开了弹窗……）：只把按钮恢复成普通的样子，不前进
      advStop(); advGuard = Date.now();
    } else { advStop(); if (submitting) { render(); return; } }
    const n = T.items.length, b = qi + 1;
    if (b >= n) { render(); return; }
    if (n >= 40 && b % 20 === 0 && b < n && !T.nodes.has(b)) { T.nodes.add(b); qNode = b; stay++; }   // 每做完 20 题停一下（这次打开同一个边界只出一次）
    else goQ(b);
    render(); window.scrollTo({ top: 0 });
  }
  // 切到后台：倒计时取消，答题页马上重画一次，把倒计时的样子撤掉（回前台是普通的「下一题」）
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' && adv) { advStop(); if (T && tab === 'test' && !PR) render(); } });
  // 每 20 题的节点页（§5.5）
  function nodeHTML() {
    const n = T.items.length, b = qNode, segs = Math.ceil(n / 20);
    let un = 0; for (let i = 0; i < b; i++) if (!qDone(i)) un++;
    let first = -1; for (let i = 0; i < n; i++) if (!qDone(i)) { first = i; break; }
    const busy = instant ? !!answering || pend.size > 0 : !(stored && canStore);
    const line = instant ? (answering ? '正在记第 ' + (answering.i + 1) + ' 题的答案……' : pend.size ? '有 ' + pend.size + ' 题还没确认记下，回去点「再试一次」。' : '答案都存好了，可以歇一下。')
      : stored && canStore ? '答案都存在这个浏览器里了，可以歇一下。' : '答案没能存到这个浏览器：先别退出，答完交卷。';
    const small = un ? '其中 ' + un + ' 题还没答，交卷前可以回去做。' : busy ? '' : first >= 0 ? '现在退出也没关系，回来从第 ' + (first + 1) + ' 题接着考。' : '全部题都答过了，交卷前可以再检查一遍。';
    return '<div class="card nrest qnode"><span class="ntag">第 ' + (b / 20) + ' 段 · 共 ' + segs + ' 段</span>' + (segs <= 12 ? nDots(b / 20, segs) : '') +
      '<h2>' + (un ? '前 ' + b + ' 题过了一遍' : '做完 ' + b + ' 题了') + '</h2><div class="nsub">' + line + '</div>' + (small ? '<div class="nsub2">' + small + '</div>' : '') + '</div>' +
      '<div class="bar one nbar"><button type="button" class="btn main" data-act="next">接着做</button><button type="button" class="btn ghost" data-act="quit">先退出，等会儿再考</button></div>';
  }
  function quizHTML() {
    if (qNode !== null) return nodeHTML();
    const it = T.items[qi], n = T.items.length, answered = answeredN(), last = qi === n - 1;
    const rs = instant ? res[qi] : null, lock = instant && (srv.has(qi) || !!answering || pend.has(qi));
    const sel = pend.has(qi) ? pend.get(qi) : answering && answering.i === qi ? answering.choice : ans[qi];   // 还没确认的选择也标出来
    const prev = '<button class="btn" data-act="prev"' + (qi === 0 ? ' disabled' : '') + '>上一题</button>';
    // 12-04（§5.1）：右边的按钮——倒计时（单独一个动作 adv）／全答完：不是末题「上一题｜下一题｜交卷」、末题「上一题｜交卷」／末题「交卷」／答过「下一题」／没答「跳过」。绝不自动交卷
    let bar;
    if (adv && advOk()) { const el = Math.max(0, Date.now() - adv.at); bar = '<div class="bar two">' + prev + '<button class="btn main nadv" data-act="adv"><i style="animation-duration:' + adv.ms + 'ms;animation-delay:-' + el + 'ms"></i><span>马上到下一题…</span></button></div>'; }
    else if (answered === n && !last) bar = '<div class="bar">' + prev + '<button class="btn" data-act="next">下一题</button><button class="btn main" data-act="submit">交卷</button></div>';
    else if (last) bar = '<div class="bar two">' + prev + '<button class="btn main" data-act="submit">交卷</button></div>';
    else bar = '<div class="bar two">' + prev + (qDone(qi) ? '<button class="btn main" data-act="next">下一题</button>' : '<button class="btn" data-act="next">跳过</button>') + '</div>';
    return (!instant && (!stored || !canStore) ? '<div class="warnbox"><b>答案没能存到这个浏览器</b>（浏览器不允许保存或空间满了）。请先留在这里答完、交卷；关掉或刷新页面，答过的题会丢。</div>' : '') +
      (syncBad ? '<div class="vd warn" role="status">没能核对另一台设备的答题情况（网络不稳定），先别交卷。<button type="button" class="gbtn" data-act="resync">再试一次</button></div>' : '') +
      (qi === 0 && !qDone(0) ? '<div class="qfirst">' + (instant ? '选了不能改' : '交卷前都能改') + ' · 想歇一下点左上角 ×，回来接着考</div>' : '') +   // 提醒只在第 1 题、还没答出结果时
      '<div class="card">' + qBody(it, sel, rs, lock, instant && !!rs && !rs.ok && it.t !== 'yoho') + (instant ? verdictHTML(it, rs) : '') +
      (!instant && sel !== null ? '<div class="small muted qchg">选好了。交卷前都可以点「上一题」回来改。</div>' : '') + '</div>' + bar;   // 11-28 第二批：第几题、已答几题写在专心模式上面那一条（× 旁边）
  }
  // 选了就标出来，不自动跳题（点「下一题」才往下走，不会一下跳过两题）
  // 当场判对错时：先问服务器（等回复时选项不能点），回来了才标红绿，不在本地先判。
  //   服务器明确拒绝（4xx）：这次没记下，可以重新选；网络断了、回复丢了、回复不对：不知道记没记下 → 保留这次选择，用同一个选项再试，
  //   最后以服务器返回的 mine 为准（服务器已经记下的话会原样返回第一次的）
  const goodRes = (r, i) => !!r && r.i === i && Number.isInteger(r.mine) && Number.isInteger(r.a) && typeof r.ok === 'boolean'
    && r.mine >= 0 && r.mine < T.items[i].o.length && r.a >= 0 && r.a < T.items[i].o.length;
  const gone = e => /交过|过期|找不到这次测验/.test(e.message);
  const sure = e => !e.net && e.status >= 400 && e.status < 500;
  // 拿到服务器的结果（第一次判、重试、取回旧结果都走这里）：服务器说这题已经记进错词本（inbook），页签上的数就算上
  const take = (i, r) => { res[i] = r; srv.add(i); ans[i] = r.mine; pend.delete(i); fetchBad.delete(i); save(); if (r.inbook === true && !errNew.has(T.items[i].id)) errNew.set(T.items[i].id, Date.now()); };
  function pick(j) {
    if (!T || submitting || checking) return;
    if (qNode !== null) return;                                  // 12-04：节点页上不选题（兜底：节点页不画选项、数字键也截断了）
    if (Date.now() - advGuard < ADV_GUARD) return;               // 12-04：刚自动跳过来 400 毫秒内的点选不算
    if (!instant && tGone === T.id) { toast('这张卷可能已经在另一个窗口交了，正在核对……'); draftCheck(); return; }   // 第 2 版：核对完以前不让再选
    if (!instant) {   // 12-01（A4）：存之前先读回浏览器里最新的那份（另一个窗口答的题不会被这次存盖掉）
      draftPull(); ans[qi] = j; save();
      // 12-04（§5.2）：交卷后看对错——选好停半秒自己到下一题（同一题再点＝重新排）；末题、全答完不排
      if (answeredN() < T.items.length && qi < T.items.length - 1 && tGone !== T.id) advArm(ADV_PICK); else { advStop(); render(); }
      return;
    }
    if (srv.has(qi) || answering || pend.has(qi)) return;
    send(qi, j);
  }
  async function send(i, j) {
    const retry = pend.has(i);                  // 这题之前没收到确认：第一次可能已经存上了
    const my = { req: ++reqNo, tid: T.id, i, choice: j }, stay0 = stay;   // 12-04：stay0＝发出时的这一次停留（回复到的时候还在不在原卷、原题、原停留）
    answering = my; render();
    let r = null, err = null;
    try { r = await rpc('stu_test_answer', { tid: my.tid, i, choice: j }, { obj: true, timeout: WAIT }); } catch (e) { err = e; }
    // 旧请求（这期间重新进过测验、换过卷）：不动现在的状态；只有同一张卷、服务器明确给了结果时记下来
    if (answering !== my) { if (!err && T && T.id === my.tid && goodRes(r, i)) { take(i, r); if (tab === 'test') render(); } return; }
    answering = null;
    if (!T || T.id !== my.tid) return;
    const here = () => !!T && T.id === my.tid && qi === i && stay === stay0;   // 12-04：还在原卷、原题、这一次停留（中途走开又回来的不算）
    if (!err && goodRes(r, i)) {
      take(i, r);
      // 12-04（§5.2）：服务器明确判了「答对」、这时页面看得见：不到 1 秒自己到下一题（答错停住；末题、全答完不跳）
      if (here() && r.ok === true && qDone(qi) && answeredN() < T.items.length && qi < T.items.length - 1) advArm(ADV_OK); else render();
      return;
    }
    if (err && gone(err)) { forget(my.tid); T = null; toast(err.message); await reload(); return; }
    // 第一次发送就被服务器明确拒绝：这次肯定没记下，可以重新选
    if (err && sure(err) && !retry) {
      pend.delete(i);
      if (/交卷以后再看对错/.test(err.message)) {
        instant = false; ans[i] = j; save(); toast('这周的设置是交卷以后再看对错');
        if (here() && qDone(qi) && answeredN() < T.items.length && qi < T.items.length - 1) advArm(ADV_PICK); else render();   // 12-04：按交卷后看对错的规矩（也先比原卷、原题、原停留）
        return;
      }
      toast('没记上：' + err.message); render(); return;
    }
    // 回复丢了、超时、回复不对、待确认题的重试被拒（第一次可能已经存上了）：保留这次选择和离开提醒，拿到服务器返回的 mine 才算确认
    pend.set(i, j); render();
    const why = err && sure(err) && !/^操作没成功/.test(err.message) ? '（' + err.message + '）' : '';   // 只带上服务器自己写的原因，不带「请刷新」这类通用话
    toast(err && err.timeout ? '网络太慢，这题还没确认是否记下' : retry && err && sure(err) ? '还是没确认是否记下' + why + '，过一会儿再点「再试一次」' : '网络不稳定，这题还没确认是否记下');
  }
  // 服务器上已经记下、但这个页面里没有结果的题（接着考、换了手机）：看到这一题时取回结果（服务器原样返回，不会改答案）
  function needRes() { if (srv.has(qi) && !res[qi] && !fetchBad.has(qi) && !fetching && !answering) fetchRes(qi); }
  async function fetchRes(i) {
    const my = { req: ++reqNo, tid: T.id, i };
    fetching = my;
    let r = null, err = null;
    try { r = await rpc('stu_test_answer', { tid: my.tid, i, choice: ans[i] }, { obj: true, timeout: WAIT }); } catch (e) { err = e; }
    if (fetching !== my) { if (!err && T && T.id === my.tid && goodRes(r, i)) { take(i, r); if (tab === 'test') render(); } return; }
    fetching = null;
    if (!T || T.id !== my.tid) return;
    if (!err && goodRes(r, i)) take(i, r);
    else if (err && gone(err)) { forget(my.tid); T = null; toast(err.message); await reload(); return; }
    else fetchBad.add(i);
    if (tab === 'test') render();
  }
  // 交卷前和服务器核对一次（另一台手机上可能答过、交过）：服务器上已经记下的题补进来
  async function syncPicks() {
    const T0 = T;
    let d; try { d = await load(); } catch (e) { return 'skip'; }
    if (!d || T !== T0) return 'skip';
    newer(d);                                   // 换周了会结束这张卷（和平时一样提示）
    if (T !== T0) return 'gone';
    const x = byTid(T0.id, d);   // 12-02：追加测也在里面找（原来只在原来的场次里找，追加测永远找不到、交不了卷）
    if (!x) return 'skip';
    if (x.done) return 'done';
    if (Array.isArray(x.picks) && x.picks.length === T0.items.length)
      x.picks.forEach((v, i) => { if (Number.isInteger(v) && v >= 0 && v < T0.items[i].o.length && !srv.has(i)) { ans[i] = v; srv.add(i); res[i] = null; pend.delete(i); } });
    save(); return 'ok';
  }
  // 离开测验前：答案没存上就先问一声，不会悄悄丢掉。当场判对错时：正在记答案就先别走；有没确认记下的题，先请他回去再试一次
  async function leaveQuiz() {
    if (!T) return true;
    if (instant && answering) { toast('正在记这一题的答案，等一下再离开'); return false; }
    if (instant && pend.size) {
      const T0 = T, first = Math.min(...pend.keys());
      const v = await ask('有 ' + pend.size + ' 题还没确认是否记下', '网络不稳定，刚才选的答案还没确认记上。请先回去点「再试一次」。如果现在离开，回来接着考时只算已经记下的题，没记上的要重新选。',
        [['stay', '回去再试一次', true], ['leave', '仍要离开']]);
      if (T !== T0) return true;
      if (v !== 'leave') { goQ(first); render(); return false; }   // 12-04：回去再试一次——先清节点页再显示那一题（弹窗确认离开之前节点页留着）
    }
    if (!instant && (!stored || !canStore)) {
      const v = await ask('答案没能存到这个浏览器', '现在离开的话，答过的题只记在这个页面里；关掉或刷新页面就没了。', [['stay', '留在测验', true], ['leave', '仍要离开']]);
      if (v !== 'leave') return false;
    }
    if (T && tGone === T.id) tGone = null;   // 第 3 版（A4）：退出这张卷：「可能已经在别处交了」的标记不留（回来点「接着考」时由服务器说了算）
    T = null; return true;
  }
  async function submit() {
    if (!T || submitting || checking) return;
    advStop();   // 12-04：交卷前先停掉「马上到下一题」
    if (answering) { toast('正在记这一题的答案，等一下再交卷'); return; }
    if (pend.size) { goQ(Math.min(...pend.keys())); render(); toast('有 ' + pend.size + ' 题还没确认是否记下，先点「再试一次」'); return; }
    if (instant) {
      const T0 = T;
      checking = true; const st = await syncPicks(); checking = false;
      if (T !== T0 || submitting) return;
      if (st === 'done') { forget(T0.id); T = null; toast('这场测验已经交过了（可能是在另一台手机上交的）'); await reload(); return; }
      if (st !== 'ok') { syncBad = true; render(); window.scrollTo({ top: 0 }); toast('没能核对另一台设备的答题情况，点「再试一次」'); return; }
      syncBad = false; render();
    }
    if (draftPull()) render();   // 12-01（A4）：交卷前把另一个窗口答的题并进来
    const left = ans.filter(a => a === null).length;
    if (left) {
      const v = await ask('还有 ' + left + ' 题没答', '没答的题算错。', [['go', '去第一道没答的题', true], ['send', '仍然交卷']]);
      if (!T || submitting) return;
      // 12-04（代码复查第 1 轮 3）：确认窗开着的时候另一个窗口可能把空题补上了：回来时再读一次、再找一次；一道空题都没有了就留在这一题（重画出「交卷」），告诉学生
      if (v === 'go') { draftPull(); const k = ans.findIndex(a => a === null); if (k >= 0) goQ(k); else toast('题都答完了，可以交卷'); render(); return; }
      if (v !== 'send') return;
      draftPull();   // 第 2 版（A4）：确认窗开着的时候另一个窗口可能又答了几题：打包答案前再读回一次
    }
    submitting = true; document.querySelectorAll('.opt,[data-act]').forEach(b => b.disabled = true);
    const tid = T.id, twk = T.week, sent = ans.map(a => a === null ? -1 : a);   // twk：这张卷是哪一周的（12-03 决定 4：回复只登记到这一周）
    let r;
    try { r = await rpc('stu_test_submit', { tid, ans: sent }, { obj: true }); }
    catch (e) {
      submitting = false;
      if (/已经交过/.test(e.message) || /过期/.test(e.message)) { forget(tid); T = null; toast(e.message); await reload(); return; }
      fail(e); render(); return;
    }
    forget(tid);
    // 12-03（决定 4）：等回复的时候页面已经换到另一周：不往现在这一周的场次上登记（成绩在「以前的成绩」里，下面的重新读取会带回来）
    const x = D && D.week && D.week.id === twk ? rowFor({ id: tid, kind: r.kind }) : null;   // 12-02：按卷号；普通场次那一行还没有卷号时才按场次登记；追加测只按卷号
    if (x && !x.id) x.id = tid;
    if (x) Object.assign(x, { done: true, started: true, score: r.score, total: r.total, passed: r.passed });
    if (XT() && x && (x.parts || [x.kind]).includes('week')) XT().baseDone = true;   // 含周测的卷交了：原来的词算考过了（下面马上会重新读取；重读失败时页面也不会再给「只考原来的」）
    optTouch();   // 12-03（决定 1）：交卷成功：范围选项、能考几个都要重读以后才算数（下面的重新读取回来以前，新开卷的按钮写「正在核对……」）
    T = null; submitting = false;
    const rl = reload('成绩已经交上了，但页面刷新没成功', false, optWait());   // 12-03（第 3 版）：这次读取有等待上限（一直不回→到时间出「重新读取」）；先发出去再画页面。12-04（§6.2）：只在真有「正在核对」时限时（没有 xt、回顾周不限时）
    render();   // 12-01（A9）：先把页面换成交卷后的样子（测验页的场次列表），再弹成绩窗——弱网时重新读取还没回来就关了成绩窗，后面也不是那张按钮全灰的答题屏
    resultModal(r, tid);
    await rl;
    if (tyHere()) tyLoad();   // 11-28：各题型正确率在测验页上，交了卷成绩变了，重新读一次
  }
  // 交卷后的错题解析：题目、正确答案、自己选的、为什么
  function reviewHTML(r) {
    const card = {}; (r.wrong || []).forEach(c => card[c.id] = c);
    const rows = (r.review || []).length ? r.review : (r.wrong || []).map(c => ({ id: c.id }));
    return '<div class="rvs">' + rows.map(x => {
      const c = card[x.id] || {};
      let h = '<div class="rv"><div class="rvh"><span class="nm" lang="ja">' + esc(c.w || '') + '</span><span class="muted" lang="ja">' + esc(c.r && c.r !== c.w ? c.r : '') + '</span><span class="sub">' + esc(c.m || '') + '</span></div>';
      if (Array.isArray(x.o)) {
        h += '<div class="small muted">' + qText(x) + '</div>' + (x.s ? sentHTML(x.s, ' sm') : isJ(x.t) && x.t !== 'yoho' ? sentHTML(x.q, ' sm') : '<div class="rvq" lang="' + (x.t === 'cj' ? 'zh' : 'ja') + '">' + esc(x.q) + '</div>');
        // 11-28 方案甲：交卷后的回看也写「正确答案」「你选的」（没答的题只标正确答案）
        h += '<div class="rvo">' + x.o.map((o, j) => '<div' + (j === x.a ? ' class="ok"' : j === x.mine ? ' class="bad"' : '') + (jpOpt(x.t) ? ' lang="ja"' : '') + '><i>' + (j === x.a ? '✓' : j === x.mine ? '✗' : (j + 1)) + '</i>' + optHTML(x, o) +
          (j === x.a ? '<span class="ost" lang="zh">' + (j === x.mine ? '你选对了' : '正确答案') + '</span>' : j === x.mine ? '<span class="ost" lang="zh">你选的</span>' : '') + '</div>').join('') + '</div>';
        if (x.mine < 0) h += '<div class="small muted">这题没有作答</div>';
        if (x.why) h += '<div class="why">' + esc(x.why) + '</div>';
      }
      return h + '</div>';
    }).join('') + '</div>';
  }
  function resultModal(r, tid) {
    const tot = num(r.total), sc = num(r.score), pct = tot ? Math.floor(sc * 100 / tot) : 0, wr = r.wrong || [];
    // 12-01（D5）：没及格时写清差几题、及格线要对几题、接下来会怎样（failNote 照现行规则写）
    const need = needN(tot, r.pass), tx = rowFor({ id: tid, kind: r.kind }), fparts = Array.isArray(r.parts) && r.parts.length ? r.parts : tx ? (tx.parts || [tx.kind]) : [r.kind];   // 12-02：先用交卷回复里的 parts（第 43 步起有）；找那一行按卷号
    const fl = !r.passed && tot ? '<div class="failn" id="failn">差 <b>' + Math.max(1, need - sc) + '</b> 题及格（及格线 ' + num(r.pass, 95) + '%，' + tot + ' 题要答对 ' + need + ' 题）。' + failNote(fparts, wr.length) + '</div>' : '';
    const m = modal('<h2>' + (r.passed ? '及格了！' : '这次没及格') + '</h2><div class="stats"><div class="stat"><b>' + sc + ' / ' + tot + '</b><span>答对</span></div><div class="stat"><b>' + pct + '%</b><span>正确率</span></div><div class="stat"><b>' + num(r.pass, 95) + '%</b><span>及格线</span></div></div>' + fl +
      (wr.length && tid ? '<div class="form"><button class="btn main" id="rpr">练本次错题（' + wr.length + ' 个）</button><span class="small muted">换一道题再练，当场判对错；不算成绩、不改错词本</span></div>' : '') +
      (tid && D.drill && num(D.drill.retest) ? '<div class="form"><button class="btn" id="rrt">整卷再做一遍（' + tot + ' 题）</button><span class="small muted">整张卷子原题再做，当场判对错、有解析；不算成绩</span></div>' : '') +
      (wr.length ? '<div class="lab">答错的 ' + wr.length + ' 个（已放进错词本），下面是每道错题的解析</div>' + reviewHTML(r) : '<div class="muted">全部答对了。</div>') +
      '<button class="btn' + (wr.length && tid ? '' : ' main') + '" data-close>好的</button>');
    const b = m.querySelector('#rpr'); if (b) b.addEventListener('click', () => { m.close(); pStart({ tid }, '练本次错题', 'test'); });
    const b2 = m.querySelector('#rrt'); if (b2) b2.addEventListener('click', () => { m.close(); pStart({ rid: tid }, '整卷再做一遍', 'test'); });
  }

  // ── 练习（练本次错题、再练一遍错的、组后小练）：当场判对错、显示解析；不算成绩、不改错词本、不改本周练过数 ──
  // 学完一组（翻完本周的词、复习完）以后：这次点了「不会」「不太确定」的词可以只练这些
  function groupBtn() {
    const ids = groupIds();
    return ids.length ? '<button class="btn" data-act="pgroup">只练不太确定/不会的词（' + ids.length + ' 个）</button>' : '';
  }
  // 请求编号：网络没回复时再点一次，服务器认出是同一个请求，给回同一份练习（不多存一份）
  const uid = () => {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  };
  const prStop = () => { PR = null; prSeq++; prStarting = false; };   // 退出、切页：还没回来的出题回复作废
  async function pStart(a, title, back) {
    if (prStarting) return;
    const key = JSON.stringify(a), req = prPend && prPend.key === key ? prPend.req : uid(), my = ++prSeq;
    prPend = { key, req }; prStarting = true; unlockAudio();
    let r; try { r = await rpc('stu_practice', { act: 'start', a: Object.assign({ req, cv: CV }, a) }, { obj: true }); }   // 第 38 步：带上网页版本（20 以上才出听音题）
    catch (e) { if (my !== prSeq) return; prStarting = false; if (e.status >= 400 && e.status < 500) prPend = null; fail(e); return; }   // 服务器明确拒绝才换新编号；网络断了、服务器出错（不知道建没建）下次沿用同一个编号
    if (my !== prSeq) return;                        // 等的时候已经切到别的页签或退出了：不再拉回练习
    prStarting = false; prPend = null; syncStar(r);
    if (r && r.state === 'exam') { toast(r.msg || '先交卷，再继续练习'); return; }
    if (!r || r.state !== 'ok' || !Array.isArray(r.items) || !r.items.length) { toast((r && r.msg) || '没有要练的词'); return; }
    PR = { id: r.id, items: r.items, res: new Array(r.items.length).fill(null), qi: 0, sel: null, busy: false, title, back: back || tab,
           tid: a.tid, rid: a.rid, part: num(r.part), more: num(r.more) };
    tab = PR.back; render(); window.scrollTo({ top: 0 });
  }
  function pracHTML() {
    const n = PR.items.length;
    if (PR.kind === 'drill') return drillRunHTML();
    if (PR.qi >= n) {
      const done = PR.res.filter(Boolean).length, right = PR.res.filter(x => x && x.ok).length;
      return '<div class="card"><h2>练完了</h2><div class="stats"><div class="stat"><b>' + done + '</b><span>这次练了</span></div><div class="stat"><b>' + right + '</b><span>答对</span></div></div>' +
        '<div class="muted">练习不算成绩，也不改错词本的次数。</div><div class="form">' +
        (done > right ? '<button class="btn main" data-act="pagain">再练一遍错的（' + (done - right) + ' 个）</button>' : '') +
        (PR.more ? '<button class="btn' + (done > right ? '' : ' main') + '" data-act="pmore">' + (PR.rid ? '接着做下一组（还有 ' + PR.more + ' 题）' : '接着练下一组（还有 ' + PR.more + ' 个）') + '</button>' : '') +
        '<button class="btn' + (done > right || PR.more ? '' : ' main') + '" data-act="pexit">返回</button></div></div>';
    }
    const it = PR.items[PR.qi], rs = PR.res[PR.qi], sk = skipped();
    const vd = rs ? '<div class="vd ' + (rs.ok ? 'ok' : 'bad') + '" role="status">' + (rs.ok ? '答对了' : '答错了，正确答案是第 ' + (rs.a + 1) + ' 个') + '</div>' + (rs.why ? '<div class="why">' + esc(rs.why) + '</div>' : '') + acCard(it, rs)
      : sk ? '<div class="vd warn" role="status">老师暂时关掉了「听音选意思」，这题不判了，点「下一题」跳过</div>'
      : PR.busy ? '<div class="vd muted" role="status">正在判……</div>' : '<div class="small muted">选了马上告诉你对不对</div>';
    return '<div class="wkline"><span class="muted">' + esc(PR.title) + (PR.more || PR.part ? '（第 ' + (PR.part + 1) + ' 组）' : '') + ' · 第 ' + (PR.qi + 1) + ' / ' + n + ' 题 · 不算成绩</span><button type="button" class="gbtn" data-act="pexit">结束练习</button></div>' +
      (PR.more && PR.qi === 0 ? '<div class="small muted">' + (PR.rid ? '这张卷题比较多：这一组 ' + n + ' 题，还有 ' + PR.more + ' 题，做完可以接着做下一组。' : '错的词比较多：本次 ' + n + ' 个，还有 ' + PR.more + ' 个，练完可以接着练下一组。') + '</div>' : '') +
      '<div class="card">' + qBody(it, PR.sel, rs, !!rs || PR.busy || sk) + vd + '</div>' +
      '<div class="bar two"><button class="btn" data-act="pprev"' + (PR.qi === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn' + (rs || sk ? ' main' : '') + '" data-act="pnext"' + (rs || sk ? '' : ' disabled') + '>' + (PR.qi === n - 1 ? '看结果' : '下一题') + '</button></div>';
  }
  const skipped = () => !!(PR && PR.skip && PR.skip.has(PR.qi));   // 第 38 步：老师关了听音选意思、不再判的那道听音题
  async function pAnswer(j) {
    if (!PR || PR.busy || PR.ended || PR.qi >= PR.items.length || PR.res[PR.qi] || skipped()) return;   // 12-01（A3）：刷题点了「结束」（汇总页）、已经到结果页：不再记答案
    const my = PR, i = PR.qi;
    PR.busy = true; PR.sel = j; render();
    let r = null, err = null;
    try { r = await rpc('stu_practice', { act: 'answer', a: { pid: my.id, i, choice: j } }, { obj: true }); } catch (e) { err = e; }
    if (PR !== my) return;                         // 等的时候已经退出或换了一次练习
    PR.busy = false;
    if (!err && r && r.state === 'off' && r.ac) { PR.sel = null; (PR.skip = PR.skip || new Set()).add(i); toast(r.msg || '老师暂时关掉了「听音选意思」，这道题跳过'); }   // 第 38 步：只是这道听音题不判了，可以跳过
    else if (!err && r && (r.state === 'exam' || r.state === 'off')) { PR.sel = null; toast(r.msg || '先交卷，再继续练习'); }
    else if (!err && r && r.i === i && Number.isInteger(r.a)) { PR.res[i] = r; PR.sel = r.mine; }
    else { PR.sel = null; toast('没判上：' + (err ? err.message : '回复不对') + '，再点一次'); }   // 服务器已经记下的话，再点会回第一次的结果
    if (tab === PR.back) render();
  }

  // ── 刷题（第 36 步）：自己选刷哪些词、再筛档/题型/难度、这次做多少；当场判对错、显示解析。不算成绩、不进错词本、不算打卡 ──
  const drillOn = () => !!(D && D.drill && D.drill.on);
  const SCN = { learned: ['学过的词', '学习记录里学过的'], err: ['错词本里的词', '测验答错过的'], dwrong: ['我刷题时错过的', '刷题时最近一次做错的'], week: ['本周的词', '这一周词单里的'], all: ['全部', '学习范围里所有的词（含没学过的）＋学过的词＋本周词单'] };
  const NSET = [10, 20, 50, 100];
  const ORD = [['fresh', '优先没做过的', '先出你没见过的题'], ['done', '只出做过的题', '只从你答过的题里出，复习用'], ['rand', '全部随机', '不管做没做过']];
  // 读「能选什么」：每次进刷题页读一次（各范围的词数会变）；后发的请求才算数，切走了也照样记下（不会把页面拉回来）
  async function dLoad() {
    const my = ++dSeq; dLoading = true;
    if (tab === 'drill' && !PR) render();
    let r = null, err = null;
    try { r = await rpc('stu_drill', { act: 'opts', a: {} }, { obj: true }); } catch (e) { err = e; }
    if (my !== dSeq) return;
    dLoading = false;
    syncStar(r);
    if (err) { DS = Object.assign(DS || {}, { err: err.message }); }
    else {
      const old = DS || {}, sc = (r.scopes || []).filter(x => x && SCN[x.k]);
      const okSc = k => sc.some(x => x.k === k && x.on && num(x.n) > 0);
      // 档（第 39 步按复查重写）：学生选的全部档（lvWant：从词表带过来的、或者学生自己点的）单独存着，只有学生自己改档、点「改成全部档」才换掉；
      // 每次读取都按这份完整选择重新算：现在能刷的＝lv（出题只带这些）、暂时刷不了的＝lvGone（提示用，能刷了自动带上）；
      // 选的档一个都刷不了＝lvBad：先停住等学生重新选（不会悄悄变成「不限档」刷到别的档）
      const okLv = l => (r.lv || []).includes(l);
      const lvWant = Array.isArray(old.lvWant) ? old.lvWant.slice() : LV.filter(l => (old.lv && old.lv.has(l)) || (old.lvBad || []).includes(l) || (old.lvGone || []).includes(l));
      const lvKeep = lvWant.filter(okLv), lvGone = lvWant.filter(l => !okLv(l)), lvBad = lvWant.length && !lvKeep.length ? lvWant.slice() : null;
      // 范围：从词表带过来、但现在不能刷的范围（scopeWant）也一直等着：那个范围恢复了就用它，不然不自动换成别的范围，等学生自己选
      const scopeWant = old.scopeWant && !okSc(old.scopeWant) ? old.scopeWant : null;
      const scope0 = old.scopeWant ? (okSc(old.scopeWant) ? old.scopeWant : null) : okSc(old.scope) ? old.scope : (['learned', 'week', 'err', 'dwrong', 'all'].find(okSc) || null);
      DS = { opts: r, err: null, day: r.day || null, scope: scope0, scopeWant, lvWant, lvBad, lvGone: lvKeep.length && lvGone.length ? lvGone : null,   // day：12-01（B4）今天刷题发了几题、每天上限
             lv: new Set(lvKeep), t: new Set([...(old.t || [])].filter(t => JN.some(([k]) => k === t) || (t === 'ac' && (acAvail(r) || r.state !== 'ok')))),
             acGone: r.state === 'ok' && !acAvail(r) && ((old.t && old.t.has('ac')) || !!old.acGone),   // 第 38 步：选过听音选意思、老师刚关掉了（学生自己再点题型以前一直提示）
             st: new Set(r.star === false ? [] : (old.st || [])),   // 老师关了「显示档和难度星级」：之前选的星级条件清掉（页面上也不显示这个筛选）
             n: old.n || null, custom: old.custom || '', cnt: null,
             order: old.order && r.orders && r.orders[old.order] ? old.order : (r.order || 'fresh') };   // 出题方式：上次选的还开着就接着用，不然用老师设的默认
      const mx = num(r.max, 100), ns = NSET.filter(x => x <= mx);   // 默认 20 题；上限比 20 小就用能选的最大的那个（都没有就用上限）
      if (!DS.n || DS.n > mx) DS.n = ns.includes(20) ? 20 : ns.length ? ns[ns.length - 1] : mx;
      // 第 37 步：从词表「带去刷题」：档和范围分开核对（题型、难度清掉，免得看不见的条件把题筛没了）。
      //   档：照词表选的带过来；一档都刷不了就停住等学生重新选档（不会变成「不限档」）。
      //   范围：老师没开放、或者现在没有能刷的词，就不选任何范围、等学生自己选（档照样保住，不会因为范围不能用就丢掉）。
      // 刷题暂停（开考没交卷）、老师暂时关了刷题：先不带，等能刷的时候再核对
      if (dPre && r.state === 'ok') {
        const p = dPre, x = sc.find(y => y.k === p.scope); dPre = null;
        DS.t = new Set(); DS.st = new Set();
        const want = p.lv || [], lvs = want.filter(l => (r.lv || []).includes(l)), gone = want.filter(l => !lvs.includes(l));
        DS.lvWant = LV.filter(l => want.includes(l));   // 学生在词表选的全部档（以后每次读取都按这份重算能刷、暂时刷不了的）
        DS.lv = new Set(lvs); DS.lvBad = want.length && !lvs.length ? want.slice() : null; DS.lvGone = lvs.length && gone.length ? gone : null;   // lvGone：带过来、但暂时刷不了的那几档（提示用）
        const scOk = !!x && x.on && num(x.n) > 0;
        DS.scope = scOk ? p.scope : null; DS.scopeWant = scOk ? null : p.scope;
        const lvTxt = lvs.length ? '、' + lvs.join('、') + (gone.length ? '（' + gone.join('、') + ' 暂时刷不了）' : '') : '';
        // 范围不能用：分别写清哪些档保留了、哪些档暂时刷不了（只有一部分能刷时，不说「全部保留」）
        const keepTxt = !want.length ? '' : lvs.length ? '（你选的档里 ' + lvs.join('、') + ' 已经保留' + (gone.length ? '，' + gone.join('、') + ' 暂时刷不了' : '') + '）' : '（你选的 ' + want.join('、') + ' 暂时都刷不了，档也请重新选）';
        if (!scOk) toast('「' + SCN[p.scope][0] + '」' + (!x || !x.on ? '老师现在没有开放' : '现在没有能刷的词') + '：请在上面选一个范围' + keepTxt);
        else if (DS.lvBad) toast('你在词表选的 ' + want.join('、') + ' 现在没有能刷的题，请在「档」里重新选');
        else toast('已按词表的筛选选好：「' + SCN[p.scope][0] + '」' + lvTxt);
      }
      if (r.state === 'ok') dCount();
    }
    if (tab === 'drill' && !PR) render();
  }
  const dWant = () => { if (!DS) return null; if (DS.custom !== '') { const v = Number(DS.custom); return Number.isInteger(v) && v >= 1 && v <= num(DS.opts && DS.opts.max, 100) ? v : null; } return DS.n; };
  // 第 38 步：服务器说这个学生能选「听音选意思」（老师开着、数据库跑过第 38 步）
  const acAvail = o => !!(o && Array.isArray(o.types) && o.types.includes('ac'));
  const dArgs = () => Object.assign({ scope: DS.scope, lv: [...DS.lv], t: [...DS.t], order: DS.order || 'fresh' }, DS.opts && DS.opts.star === false ? {} : { st: [...DS.st].sort() });
  // 数「符合条件有几题」：选项一变就等 250 毫秒再数（后发的才算数）
  function dCount() {
    clearTimeout(dcTimer);
    if (!DS || !DS.scope) return;
    const my = ++dcSeq; DS.cnt = null; dPaint();
    dcTimer = setTimeout(async () => {
      let r = null; try { r = await rpc('stu_drill', { act: 'count', a: Object.assign({ cv: CV }, dArgs()) }, { obj: true }); } catch (e) { r = { err: e.message }; }   // 第 38 步：带上网页版本
      if (my !== dcSeq || !DS) return;
      DS.cnt = r; dDaySet(r); dPaint();
    }, 250);
  }
  // 只更新「符合条件」那一行和开始按钮（自己填数字时不重画整页，输入框不会跳）
  function dPaint() {
    const c = $('dcnt'), b = $('dgo'); if (!c || !b || !DS) return;
    const want = dWant(), cnt = DS.cnt, mx = num(DS.opts && DS.opts.max, 100);
    let t = '';
    if (dPre) {   // 从词表「带去刷题」：服务器还没回、或者没读到——这时页面上的范围和档还是旧的，不能开始
      c.innerHTML = DS.err ? '<span class="bad">没读到（' + esc(DS.err) + '），词表的筛选还没带过来</span> <button type="button" class="gbtn" data-act="dreload">再试一次</button>' : '正在按词表的筛选选好范围和档……';
      b.disabled = true; b.textContent = '稍等，正在选好'; return;
    }
    if (DS.lvBad) {   // 选的档（从词表带过来的、或者以前选的）现在都刷不了：不开始，等学生重新选档（或者点「改成全部档」）
      c.innerHTML = '<span class="bad">你选的 ' + esc(DS.lvBad.join('、')) + ' 现在没有能刷的题。</span>请在上面「档」里重新选 <button type="button" class="gbtn" data-act="dlvall">改成全部档</button>';
      b.disabled = true; b.textContent = '先重新选档'; return;
    }
    if (!DS.scope && DS.scopeWant) {   // 从词表带过来的范围现在不能刷：档已经保住，等学生自己选一个范围
      c.innerHTML = '<span class="bad">从词表带过来的「' + esc(SCN[DS.scopeWant] ? SCN[DS.scopeWant][0] : DS.scopeWant) + '」现在不能刷（老师没开放、或者没有能刷的词）。</span>请在上面「刷哪些词」里选一个' +
        (DS.lv.size ? '，你选的档里 ' + esc([...DS.lv].join('、')) + ' 已经保留' : '') + (DS.lvGone && DS.lvGone.length ? '，' + esc(DS.lvGone.join('、')) + ' 暂时刷不了' : '');
      b.disabled = true; b.textContent = '先选刷哪些词'; return;
    }
    // 12-01（B4）：每天（东京日期）刷题最多发 cap 题（数据库第 42 步起给 day：今天已经发了几题）。到了上限：不给开始；剩下的不够这一组：只发剩下的数
    const day = dDay(), dleft = day ? Math.max(0, day.cap - day.n) : null;
    if (day && dleft === 0) {
      c.innerHTML = '<span class="bad" id="dcap">今天刷题已经 ' + day.cap + ' 题了，明天再来（想多练可以告诉老师）。</span>';
      b.disabled = true; b.textContent = '今天刷满了'; return;
    }
    // 12-01（A12）：数题的回复说现在刷不了（开了考还没交卷、老师刚关了刷题）：按钮不能点（以前会亮着写「开始刷题（0 题）」）
    if (cnt && !cnt.err && cnt.state && cnt.state !== 'ok') {
      c.innerHTML = '<span class="bad">' + esc(cnt.msg || '现在不能刷题') + '</span> <button type="button" class="gbtn" data-act="dreload">再看看</button>';
      b.disabled = true; b.textContent = cnt.state === 'exam' ? '先交卷' : '现在不能刷题'; return;
    }
    if (!DS.scope) t = '先选上面「刷哪些词」';
    else if (!cnt) t = '正在数符合条件的题……';
    else if (cnt.err) t = '没数出来（' + esc(cnt.err) + '），可以直接点开始';
    else if (cnt.state && cnt.state !== 'ok') t = esc(cnt.msg || '');
    else t = '符合条件：<b>' + num(cnt.n) + '</b> 题（' + num(cnt.words) + ' 个词，同一个词这次最多 ' + num(cnt.per, 1) + ' 题）' + (want && num(cnt.n) < want && num(cnt.n) > 0 ? '。只有 ' + num(cnt.n) + ' 题，就做这 ' + num(cnt.n) + ' 题' : '')
      + (num(cnt.n) === 0 && cnt.order === 'done' ? '。「只出做过的题」只从你答过的题里出，这个范围里你还没答过题' + (DS.opts && DS.opts.orders && (DS.opts.orders.fresh || DS.opts.orders.rand) ? '，可以换个范围或者换出题方式' : '，可以换个范围') : '');
    if (DS.custom !== '' && !want) t += '<br><span class="bad">自己填的题数要在 1～' + mx + ' 之间</span>';
    if (DS.t.has('ac') && DS.st.size) t += '<br><span class="small">「听音选意思」没有难度星级：选了难度，就只出 JLPT 题型</span>';   // 第 38 步
    if (DS.acGone) t += '<br><span class="small">老师暂时关掉了「听音选意思」，题型里已经去掉了</span>';
    if (DS.lvGone && DS.lvGone.length && DS.lv.size) t += '<br><span class="small">你选的档里 ' + esc(DS.lvGone.join('、')) + ' 暂时刷不了，这次只刷 ' + esc([...DS.lv].join('、')) + '（之后能刷了，再进刷题页会自动带上）</span>';   // 第 39 步
    const zero = cnt && !cnt.err && cnt.state === 'ok' && num(cnt.n) === 0;
    const realN = want ? Math.min(want, cnt && !cnt.err ? num(cnt.n) : want, dleft === null ? want : dleft) : 0;   // 这次实际会发几题
    if (day && want && !zero && dleft < Math.min(want, cnt && !cnt.err ? num(cnt.n) : want)) t += '<br><span class="small" id="dcapleft">今天已经刷了 ' + day.n + ' 题，每天最多 ' + day.cap + ' 题：这次只发剩下的 ' + dleft + ' 题</span>';
    c.innerHTML = t;
    b.disabled = prStarting || !DS.scope || !want || zero;
    b.textContent = prStarting ? '正在出题……' : zero ? '没有符合条件的题' : '开始刷题' + (want ? '（' + realN + ' 题）' : '');
  }
  // 今天刷题发了几题、每天上限（最新的一次回复里的；数据库还没到第 42 步就没有）
  const dDay = () => { const d = DS && DS.day; return d && Number.isFinite(Number(d.n)) && Number(d.cap) > 0 ? { n: Number(d.n), cap: Number(d.cap) } : null; };
  const dDaySet = r => { if (DS && r && r.day && typeof r.day === 'object') DS.day = r.day; };
  // 换了一天（东京日期）：昨天的额度不算数了。正开着刷题设置页就马上重取；不在这一页的，下次进刷题页本来就会重取
  function dDayReset() { if (!DS) return; DS.day = null; if (tab === 'drill' && !PR) dLoad(); }
  function drillHTML() {
    if (!drillOn()) return '<div class="box"><h2>刷题</h2><div class="muted">老师暂时没有开放刷题。</div></div>';
    if (!DS || (!DS.opts && !DS.err)) { if (!dLoading) setTimeout(dLoad, 0); return '<div class="box"><h2>刷题</h2><div class="muted">正在读取……</div></div>'; }
    if (!DS.opts) return '<div class="box"><h2>刷题</h2><div class="warnbox">没读到：' + esc(DS.err) + ' <button type="button" class="gbtn" data-act="dreload">重新读取</button></div></div>';
    const o = DS.opts;
    if (o.state === 'exam') return '<div class="box"><h2>刷题</h2><div class="warnbox">' + esc(o.msg || '先交卷，再继续刷题') + '</div><div><button type="button" class="btn main" data-tab="test">去测验</button> <button type="button" class="gbtn" data-act="dreload">交完了，再看看</button></div></div>';
    if (o.state !== 'ok') return '<div class="box"><h2>刷题</h2><div class="muted">' + esc(o.msg || '老师暂时没有开放刷题') + '</div></div>';
    const mx = num(o.max, 100), mine = o.mine || {}, sc = (o.scopes || []).filter(x => x && SCN[x.k] && x.on);
    let h = '<div class="note dnote">刷题<b>不算成绩、不进错词本、不算打卡</b>（本周练过数也不变）。答错的只记在刷题记录里，可以在「我刷题时错过的」里再刷。' +
      (num(mine.n) ? '你一共刷了 ' + num(mine.n) + ' 题，答对 ' + Math.round(num(mine.right) * 100 / num(mine.n)) + '%。' : '') + '</div>';
    h += '<div class="box drill"><h2>刷哪些词</h2><div class="dscs" role="group" aria-label="刷哪些词">' + (sc.length ? sc.map(x => '<button type="button" class="dsc" data-dsc="' + x.k + '" aria-pressed="' + (DS.scope === x.k) + '"' + (num(x.n) ? '' : ' disabled') + '><span><b>' + SCN[x.k][0] + '</b><small>' + SCN[x.k][1] + '</small></span><span class="n">' + num(x.n) + ' 个词</span></button>').join('') : '<div class="muted">老师没有开放可以选的范围。</div>') + '</div>';
    const ords = ORD.filter(([k]) => !o.orders || o.orders[k]);
    if (ords.length > 1) h += '<h2>出题方式</h2><div class="dords" role="group" aria-label="出题方式">' + ords.map(([k, nm, sub]) => '<button type="button" class="ck dord" data-dord="' + k + '" aria-pressed="' + (DS.order === k) + '"><b>' + nm + '</b><small>' + sub + '</small></button>').join('') + '</div>';
    else if (ords.length === 1) h += '<div class="small muted dord1">出题方式：<b>' + ords[0][1] + '</b>（老师设的：' + ords[0][2] + '）</div>';
    h += '<h2>再筛 <small>可以不选＝都要</small></h2>' +
      '<div class="dfl"><span class="lab">档</span><div class="checks">' + (o.lv || []).map(l => '<button type="button" class="ck" data-dlv="' + l + '" aria-pressed="' + DS.lv.has(l) + '">' + l + '</button>').join('') + '</div></div>' +
      '<div class="dfl"><span class="lab">题型' + (acAvail(o) ? ' <small>不选＝5 种 JLPT 题型都要；「听音选意思」要听读音，想刷就点上它</small>' : '') + '</span><div class="checks">' + JN.map(([k, nm]) => '<button type="button" class="ck" data-dt="' + k + '" aria-pressed="' + DS.t.has(k) + '" lang="ja">' + nm + '</button>').join('') +
        (acAvail(o) ? '<button type="button" class="ck dac" data-dt="ac" aria-pressed="' + DS.t.has('ac') + '">听音选意思</button>' : '') + '</div></div>' +   // 第 38 步
      (o.star !== false ? '<div class="dfl"><span class="lab">难度 <small>同一档里比，1 星最容易</small></span><div class="checks">' + [1, 2, 3, 4, 5].map(s => '<button type="button" class="ck dst" data-dst="' + s + '" aria-pressed="' + DS.st.has(s) + '" aria-label="' + s + ' 星">' + '★'.repeat(s) + '</button>').join('') + '</div></div>' : '');
    h += '<h2>这次做多少 <small>最多 ' + mx + ' 题，题目随机</small></h2><div class="dnum">' + NSET.filter(x => x <= mx).map(x => '<button type="button" class="ck" data-dn="' + x + '" aria-pressed="' + (DS.custom === '' && DS.n === x) + '">' + x + ' 题</button>').join('') +
      '<label class="dcus">自己填<input id="dcustom" type="number" inputmode="numeric" min="1" max="' + mx + '" value="' + esc(DS.custom) + '" placeholder="1～' + mx + '" aria-label="自己填这次做多少题"></label></div>' +
      '<div class="dbar"><div class="small muted" id="dcnt" role="status" aria-live="polite"></div>' +
      '<button type="button" class="btn main dgo" id="dgo" data-act="dstart" disabled>开始刷题</button></div></div>';   // 「符合条件」和开始按钮贴在屏幕底下（手机上不用滚到最下面）
    setTimeout(dPaint, 0);
    return h;
  }
  // 出一份刷题：带请求编号（网络没回复再点，服务器给回同一份）；等的时候切走了就不再拉回来
  async function dStart(a, title) {
    if (prStarting) return;
    const key = 'drill|' + JSON.stringify(a), req = prPend && prPend.key === key ? prPend.req : uid(), my = ++prSeq;
    prPend = { key, req }; prStarting = true; dPaint(); unlockAudio();
    let r; try { r = await rpc('stu_drill', { act: 'start', a: Object.assign({ req, cv: CV }, a) }, { obj: true }); }   // 第 38 步：带上网页版本（20 以上才出听音题）
    catch (e) { if (my !== prSeq) return; prStarting = false; if (e.status >= 400 && e.status < 500) prPend = null; fail(e); dPaint(); return; }
    if (my !== prSeq) return;
    prStarting = false; prPend = null; syncStar(r); dDaySet(r);
    if (r && (r.state === 'exam' || r.state === 'off')) { toast(r.msg || '先交卷，再继续刷题'); DS = Object.assign(DS || {}, { opts: r }); if (tab === 'drill' && !PR) render(); return; }
    if (r && r.state === 'cap') { toast(r.msg || '今天刷题已经到上限了，明天再来', 5000); if (tab === 'drill') { if (PR) render(); else dPaint(); } return; }   // 12-01（B4）：今天发满了
    if (!r || r.state !== 'ok' || !Array.isArray(r.items) || !r.items.length) { toast((r && r.msg) || '没有符合条件的题'); dPaint(); return; }
    PR = { id: r.id, items: r.items, res: new Array(r.items.length).fill(null), qi: 0, sel: null, busy: false, title, back: 'drill', kind: 'drill', capcut: r.capcut === true,
           asked: num(r.asked, r.items.length), avail: num(r.avail, r.items.length), args: a.pid ? null : a, again: !!a.pid, all: !!a.all, ended: false };
    tab = 'drill'; render(); window.scrollTo({ top: 0 });
  }
  function drillRunHTML() {
    const n = PR.items.length, done = PR.res.filter(Boolean).length;
    if (PR.qi >= n || PR.ended) {
      const right = PR.res.filter(x => x && x.ok).length, by = {};
      PR.items.forEach((it, i) => { const r = PR.res[i]; if (!r) return; const b = by[it.t] || (by[it.t] = [0, 0]); b[0]++; if (r.ok) b[1]++; });
      const rows = TN.filter(([k]) => by[k]).map(([k, nm]) => '<tr><td' + (isJ(k) ? ' lang="ja"' : '') + '>' + nm + '</td><td>' + by[k][1] + ' / ' + by[k][0] + '</td><td>' + Math.round(by[k][1] * 100 / by[k][0]) + '%</td></tr>').join('');   // 第 38 步：听音选意思也按名字写
      const other = Object.keys(by).filter(k => !TN.some(([j]) => j === k));
      return '<div class="card"><h2>' + (PR.ended && done < n ? '这次刷到这里' : '刷完了') + '</h2><div class="stats"><div class="stat"><b>' + done + '</b><span>这次做了' + (done < n ? '（共 ' + n + ' 题）' : '') + '</span></div><div class="stat"><b>' + right + '</b><span>答对</span></div><div class="stat"><b>' + (done ? Math.round(right * 100 / done) : 0) + '%</b><span>正确率</span></div></div>' +
        (rows || other.length ? '<div class="scroll"><table class="t"><tr><th>题型</th><th>答对</th><th>正确率</th></tr>' + rows + other.map(k => '<tr><td>其他</td><td>' + by[k][1] + ' / ' + by[k][0] + '</td><td>' + Math.round(by[k][1] * 100 / by[k][0]) + '%</td></tr>').join('') + '</table></div>' : '') +
        '<div class="muted">刷题不算成绩、不进错词本、不算打卡' + (done < n ? '；没做的题不算' : '') + '。</div><div class="form">' +
        (done > right ? '<button class="btn main" data-act="dagain">再刷一遍做错的（' + (done - right) + ' 题）</button>' : '') +
        '<button class="btn' + (done > right ? '' : ' main') + '" data-act="dall">再刷一遍这组（' + n + ' 题）</button>' +
        (PR.args ? '<button class="btn" data-act="dmore">同样的条件再刷一组</button>' : '') +
        '<button class="btn" data-act="pexit">返回刷题设置</button></div></div>';
    }
    const it = PR.items[PR.qi], rs = PR.res[PR.qi], sk = skipped();
    const vd = rs ? '<div class="vd ' + (rs.ok ? 'ok' : 'bad') + '" role="status">' + (rs.ok ? '答对了' : '答错了，正确答案是第 ' + (rs.a + 1) + ' 个') + '</div>' + (rs.why ? '<div class="why">' + esc(rs.why) + '</div>' : '') + acCard(it, rs)
      : sk ? '<div class="vd warn" role="status">老师暂时关掉了「听音选意思」，这题不判了，点「下一题」跳过</div>'
      : PR.busy ? '<div class="vd muted" role="status">正在判……</div>' : '<div class="small muted">选了马上告诉你对不对</div>';
    return '<div class="wkline"><span class="muted">' + esc(PR.title) + ' · 第 ' + (PR.qi + 1) + ' / ' + n + ' 题 · 已做 ' + done + ' · 不算成绩</span><button type="button" class="gbtn" data-act="dend"' + (PR.busy ? ' disabled' : '') + '>结束</button></div>' +
      (PR.qi === 0 && PR.capcut ? '<div class="note" id="dcapcut">今天刷题快到每天的上限了，这次只发了 ' + n + ' 题。</div>'   // 12-01（B4）
        : PR.qi === 0 && PR.avail < PR.asked ? '<div class="note">' + (PR.again ? '上一组' + (PR.all ? '一共 ' : '做错 ') + PR.asked + ' 题，老师改了设置以后现在还能刷 ' + PR.avail + ' 题' : '符合条件的只有 ' + PR.avail + ' 题') + '，这次就做这 ' + n + ' 题。</div>'
        : PR.qi === 0 && n < Math.min(PR.avail, PR.asked) ? '<div class="note">老师设的每次最多 ' + n + ' 题，这次先做这 ' + n + ' 题。</div>' : '') +
      '<div class="card">' + qBody(it, PR.sel, rs, !!rs || PR.busy || sk) + vd + '</div>' +
      '<div class="bar two"><button class="btn" data-act="pprev"' + (PR.qi === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn' + (rs || sk ? ' main' : '') + '" data-act="pnext"' + (rs || sk ? '' : ' disabled') + '>' + (PR.qi === n - 1 ? '看结果' : '下一题') + '</button></div>';
  }

  // ── 第 37 步：数据库跑过第 37 步才有（学生页读取会给 wl）；没有就不显示词表、题型表现、错词来源（新网页先上线时照常能用）──
  const has37 = () => !!(D && D.wl && typeof D.wl === 'object');
  const wlOn = () => has37() && D.wl.on !== false;
  // 题型的中文名（测验、刷题都用）：前 5 种是 JLPT 题型，后 3 种是简单题
  const TN = [['yomi', '漢字読み'], ['hyoki', '表記'], ['bunmyaku', '文脈規定'], ['iikae', '言い換え'], ['yoho', '用法'], ['jc', '看日语选中文'], ['cj', '看中文选日语'], ['kr', '看汉字选读音'], ['ac', '听音选意思']];
  const tName2 = t => (TN.find(([k]) => k === t) || [, '其他'])[1];
  const pct = (a, b) => num(b) ? Math.round(num(a) * 100 / num(b)) + '%' : '—';
  const partsName = pp => String(pp || '').split('+').filter(Boolean).map(p => KN[p] || p).join('＋') || '测验';

  // ── 全部词表：进「进度」页点「全部词表」才读（学生页打开时不读）；只读：看卡不改学习记录、不算练过 ──
  const WST = [['new', '没学过'], ['week', '本周在学'], ['rev', '学过（复习中）'], ['done', '已掌握'], ['wrong', '在错词本']];
  const WSORT = [['ord', '学习顺序'], ['lv', '档'], ['recent', '最近学过']];
  const WMASK = [['w', '遮住写法'], ['r', '遮住读音'], ['m', '遮住中文']];
  const WMK = 'vocab_wlmask';   // 遮挡开关记在这个浏览器（只是方便，存不了也照常用）
  function wlInit() {
    if (WL) return;
    let mk = { w: false, r: false, m: false };
    try { const v = JSON.parse(localStorage.getItem(WMK) || 'null'); if (v && typeof v === 'object') mk = { w: v.w === true, r: v.r === true, m: v.m === true }; } catch (e) {}
    WL = { lv: new Set(), st: new Set(), q: '', sort: 'ord', off: 0, mask: mk, open: new Set(), res: null, err: null, busy: false };
  }
  const wlArgs = () => ({ lv: [...WL.lv], st: [...WL.st], q: WL.q, sort: WL.sort, off: WL.off });
  // 读一页：后发的才算数；离开词表页时作废（wlDrop），回来再读
  function wlLoad(delay) {
    wlInit(); clearTimeout(wlTimer);
    const my = ++wlSeq; WL.busy = true;
    lqSeq++; lqLoading = false;   // 第 38 步：换了筛选、排序、重新核对：还在读的「随身听／快刷这些词」那一批作废，并且马上放开它占着的按钮（旧批次晚到的回复直接丢掉，不再动按钮）
    const go = async () => {
      if (my !== wlSeq) return;
      let r = null, err = null;
      try { r = await rpc('stu_info', { act: 'list', a: wlArgs() }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
      if (my !== wlSeq || !WL) return;
      WL.busy = false;
      let seeNew = false;
      if (err) { WL.err = err.message; WL.res = null; }   // 没读到：旧的一页也不留（可能已经开考、或者老师改了范围）
      else if (r.state === 'ok' && !Array.isArray(r.rows)) { WL.err = '没有读到内容，请再试一次'; WL.res = null; }
      else if (r.state === 'ok' && !r.rows.length && num(r.off) > 0 && num(r.total) > 0) { WL.off = Math.floor((num(r.total) - 1) / num(r.size, 100)) * num(r.size, 100); wlLoad(); return; }   // 翻到的那一页已经没有了（词变少了）：回到最后一页
      else {
        WL.err = null; WL.res = r;
        // 开没开以服务器这一次的回复为准：关了就记关；老师又开放了、这次读到了词，就恢复（不会一直记着「关闭」）
        if (r.state === 'off' && D.wl) D.wl.on = false;
        if (r.state === 'ok' && D.wl && D.wl.on === false) { D.wl.on = true; seeNew = true; }
        // 服务器这次按的范围（老师刚改了「没学过的词能不能看」）和页面上的不一样：说明、「没学过」筛选跟着这次的范围重画
        if (r.state === 'ok' && D.wl && (r.see === 'all' || r.see === 'learned') && D.wl.see !== r.see) { D.wl.see = r.see; seeNew = true; }
      }
      if (r && r.state !== 'ok') document.querySelectorAll('.modal.wcm').forEach(m => m.close ? m.close() : m.remove());   // 开考了、关掉了：开着的卡也收起
      // 现在显示的是「没有开放」「先交卷」那种整页提示（没有列表区）、或者开关／范围变了：整页重画（读取失败时按钮也恢复、写上没读到）；不然只换列表区
      if (tab === 'words' && !PR) { if ((r && r.state !== 'ok') || seeNew || !$('wlres')) render(); else wlPaint(); }
    };
    if (delay) wlTimer = setTimeout(go, delay); else go();
    if (tab === 'words' && !PR) wlPaint();
  }
  const wlDrop = () => { wlSeq++; clearTimeout(wlTimer); if (WL) WL.busy = false; cardBusy = false; lqSeq++; lqLoading = false; };   // 第 38 步：还没读完的「随身听／快刷这些词」也作废
  // 重新核对：进词表、从别的标签页／别的应用回到这一页时，先清掉上次的整页（筛选、遮挡开关留着），等服务器这次说能看再画
  // （中间可能开了考、老师改了范围或关了词表）
  function wlRecheck() {
    if (tab !== 'words' || !WL || PR) return;
    WL.res = null; WL.err = null; WL.open.clear(); WL.busy = true;
    document.querySelectorAll('.modal.wcm').forEach(m => m.close ? m.close() : m.remove());
    render(); wlLoad();
  }
  // 离开这一页（切到别的标签页、别的应用）时记下「回来要重新核对」；回来时第一次就清页、收卡、重新读（不管离开多久）。
  // 一次回来浏览器会连着发「看得见了」「拿到焦点」两个事件：第一个已经核对过，第二个就不再发请求
  let wlStale = false;
  const wlAway = () => { if (tab === 'words') wlStale = true; };
  const wlBack = () => { if (document.visibilityState !== 'visible' || !wlStale) return; wlStale = false; if (tab === 'words') wlRecheck(); };
  document.addEventListener('visibilitychange', () => { if ($('app').dataset.role === 'adm') return; if (document.visibilityState === 'hidden') wlAway(); else wlBack(); });
  window.addEventListener('blur', () => { if ($('app').dataset.role !== 'adm') wlAway(); });
  window.addEventListener('focus', () => { if ($('app').dataset.role !== 'adm') wlBack(); });
  // 一个格子：遮住时点一下显示、再点一下遮回
  function wlCell(id, k, txt, cls) {
    const key = id + '|' + k, lj = k === 'm' ? '' : ' lang="ja"';
    if (!WL.mask[k]) return k === 'w' ? '<button type="button" class="ww' + (cls || '') + '" data-wcard="' + esc(id) + '"' + lj + ' aria-label="看「' + esc(txt) + '」这张卡">' + esc(txt) + '</button>' : '<span class="w' + k + (cls || '') + '"' + lj + '>' + esc(txt) + '</span>';
    const open = WL.open.has(key), nm = { w: '写法', r: '读音', m: '中文' }[k];
    return '<button type="button" class="wmask w' + k + (open ? ' shown' : '') + '" data-wrev="' + esc(key) + '"' + (open ? lj : '') + ' aria-label="' + (open ? '再点一下遮回' + nm : '点一下显示' + nm) + '">' + (open ? esc(txt) : '点一下显示') + '</button>';
  }
  const stChip = s => ({ week: '<span class="chip">本周在学</span>', rev: '<span class="chip wst">复习中</span>', done: '<span class="chip ok">已掌握</span>', new: '<span class="chip wst">没学过</span>' }[s] || '');
  function wlRow(x) {
    return '<div class="wrow"><div class="wr1">' + wlCell(x.id, 'w', x.w) + (x.r && x.r !== x.w ? wlCell(x.id, 'r', x.r) : '') +    /* 写法就是假名的词不另写读音 */'<span class="wtags"><span class="chip wst" data-lv="' + esc(x.lvl) + '">' + esc(x.lvl) + '</span>' + stChip(x.s) +
      (num(x.e) ? '<span class="chip warn">错 ' + num(x.e) + ' 次</span>' : '') + (x.off ? '<span class="chip">已停用</span>' : '') + '</span></div>' +
      '<div class="wr2">' + wlCell(x.id, 'm', x.m) + '<button type="button" class="gbtn wcard" data-wcard="' + esc(x.id) + '">看卡</button></div></div>';
  }
  // 带去刷题：只能按刷题现有的范围＋档带过去（全部／错词本里的词／本周的词）；带不过去时写明原因
  function wlDrill() {
    if (!drillOn()) return null;
    if (WL.q) return { why: '搜索出来的词不能直接带去刷题（刷题只能按范围和档选）' };
    const st = [...WL.st], see = WL.res && WL.res.see;
    const sc = !st.length ? (see === 'learned' ? null : 'all') : st.length === 1 && st[0] === 'wrong' ? 'err' : st.length === 1 && st[0] === 'week' ? 'week' : null;
    if (!sc) return { why: !st.length ? '老师设了词表只看学过的词，「全部」带不过去；可以只选「在错词本」或「本周在学」再带' : '刷题只能按「全部」「错词本里的词」「本周的词」加档来选：状态不选、或者只选「在错词本」「本周在学」其中一项，就能带过去' };
    return { scope: sc, lv: [...WL.lv] };
  }
  function wordsHTML() {
    wlInit();
    if (!has37()) return '<div class="box"><h2>全部词表</h2><div class="muted">要等数据库更新以后才能用。</div><div><button type="button" class="btn" data-tab="map">返回我的</button></div></div>';
    const r = WL.res;
    // 「没有开放」：点「再看看」时按钮先灰、写正在看；没读到（断网、超时）就恢复按钮、写没读到，可以原地再点
    if (!wlOn() || (r && r.state === 'off')) return '<div class="box"><h2>全部词表</h2><div class="muted">' + esc((r && r.msg) || '老师暂时没有开放词表') + (WL.busy ? '（正在重新看一下……）' : '') + '</div>' +
      (WL.err && !WL.busy ? '<div class="warnbox">没读到（' + esc(WL.err) + '），请再点一次「再看看」</div>' : '') +
      '<div class="form"><button type="button" class="btn" data-act="wreload"' + (WL.busy ? ' disabled' : '') + '>再看看</button><button type="button" class="btn" data-tab="map">返回我的</button></div></div>';
    if (r && r.state === 'exam') return '<div class="box"><h2>全部词表</h2><div class="warnbox">' + esc(r.msg || '先交卷，再看词表') + '</div><div class="form"><button type="button" class="btn main" data-tab="test">去测验</button><button type="button" class="btn" data-act="wreload">交完了，再看看</button><button type="button" class="btn" data-tab="map">返回我的</button></div></div>';
    return '<div class="box wl37"><div class="row"><h2 class="lh">全部词表</h2><button type="button" class="gbtn" data-tab="map">返回我的</button></div>' +
      '<div class="small muted">看卡、遮住自测都不算学习记录。' + (D.wl.see === 'learned' ? '老师设了只看学过的和本周的词。' : '学习范围里还没学的词也列出来了。') + '</div>' +
      '<input id="wq" class="wq" type="search" maxlength="30" placeholder="搜索：写法、读音、中文都行" value="' + esc(WL.q) + '" aria-label="搜索词表" autocomplete="off" spellcheck="false">' +
      '<div class="wmk" id="wlmask"><span class="lab">遮住自测</span>' + WMASK.map(([k, n]) => '<button type="button" class="ck" data-wm="' + k + '" aria-pressed="' + !!WL.mask[k] + '">' + n + '</button>').join('') + '</div>' +
      '<details class="wlf" id="wlf"' + (WL.fopen ? ' open' : '') + '><summary><span class="lab">筛选、排序</span><span class="small muted" id="wlfs"></span></summary>' +
      '<div class="wfr"><span class="lab">档</span><div class="checks" id="wllv"></div></div>' +
      '<div class="wfr"><span class="lab">状态<br><small>可多选</small></span><div class="checks" id="wlst"></div></div>' +
      '<div class="wfr"><span class="lab">排序</span><div class="seg wsort" role="group" aria-label="排序">' + WSORT.map(([k, n]) => '<button type="button" data-wsort="' + k + '" aria-pressed="' + (WL.sort === k) + '">' + n + '</button>').join('') + '</div></div></details>' +
      '<div class="small muted">遮住的格子点一下显示，再点一下遮回。</div>' +
      '<div id="wlres"></div></div>';
  }
  // 只换掉会变的部分（搜索框不动：打字时不会跳）
  function wlPaint() {
    if (tab !== 'words' || !WL || !$('wlres')) return;
    const r = WL.res && WL.res.state === 'ok' ? WL.res : null, cn = r ? r.counts || {} : {}, lvs = r ? r.lvs || {} : {};
    const lvList = LV.filter(l => lvs[l] || WL.lv.has(l));
    $('wllv').innerHTML = (lvList.length ? lvList : LV).map(l => '<button type="button" class="ck" data-wlv="' + l + '" aria-pressed="' + WL.lv.has(l) + '">' + l + (lvs[l] ? '<small> ' + num(lvs[l]) + '</small>' : '') + '</button>').join('');
    $('wlst').innerHTML = WST.filter(([k]) => !(k === 'new' && D.wl.see === 'learned' && !WL.st.has('new'))).map(([k, n]) => '<button type="button" class="ck" data-wst="' + k + '" aria-pressed="' + WL.st.has(k) + '">' + n + (r ? '<small> ' + num(cn[k]) + '</small>' : '') + '</button>').join('');
    document.querySelectorAll('[data-wsort]').forEach(b => b.setAttribute('aria-pressed', String(WL.sort === b.dataset.wsort)));
    const fs = $('wlfs'); if (fs) fs.textContent = (WL.lv.size ? LV.filter(l => WL.lv.has(l)).join('、') : '全部档') + ' · ' + (WL.st.size ? WST.filter(([k]) => WL.st.has(k)).map(([, n]) => n).join('、') : '全部状态') + ' · ' + (WSORT.find(([k]) => k === WL.sort) || [, ''])[1];
    document.querySelectorAll('[data-wm]').forEach(b => b.setAttribute('aria-pressed', String(!!WL.mask[b.dataset.wm])));
    let h = '';
    if (WL.err) h += '<div class="warnbox">没读到：' + esc(WL.err) + ' <button type="button" class="gbtn" data-act="wreload">再试一次</button></div>';
    if (!r) { $('wlres').innerHTML = h + (WL.err ? '' : '<div class="muted">正在读取……</div>'); return; }
    const tot = num(r.total), off = num(r.off), size = num(r.size, 100), rows = r.rows || [];
    const pager = tot > size ? '<div class="row wpg"><button type="button" class="gbtn" data-wpg="' + Math.max(0, off - size) + '"' + (off > 0 && !WL.busy ? '' : ' disabled') + '>上一页</button><span class="small muted">第 ' + (off + 1) + '～' + Math.min(tot, off + size) + ' 个</span><button type="button" class="gbtn" data-wpg="' + (off + size) + '"' + (off + size < tot && !WL.busy ? '' : ' disabled') + '>下一页</button></div>' : '';
    const dr = wlDrill();
    h += '<div class="row wsum"><span class="small muted" role="status">' + (WL.busy ? '正在读取…… ' : '') + '符合条件 <b>' + tot + '</b> 个（词表一共 ' + num(r.all) + ' 个）</span>' +
      (dr ? '<button type="button" class="gbtn" data-act="wdrill"' + (dr.scope && tot ? '' : ' disabled') + '>带去刷题</button>' : '') +
      (has38() && tot ? (lsOn() ? '<button type="button" class="gbtn" data-wlq="listen"' + (lqLoading || WL.busy ? ' disabled' : '') + '>随身听</button>' : '') + (qfOn() ? '<button type="button" class="gbtn" data-wlq="flash"' + (lqLoading || WL.busy ? ' disabled' : '') + '>快刷</button>' : '') : '') +   // 第 38 步：筛选还在读的时候先灰着
      (tot ? '<button type="button" class="gbtn" data-act="wprint"' + (lqLoading || WL.busy ? ' disabled' : '') + '>打印</button>' : '') + '</div>' +   // 第 40 步：打印筛出来的词（同样先灰着）
      (has38() && tot > LQMAX && (lsOn() || qfOn()) ? '<div class="small muted">从词表带去随身听、快刷一次最多带前 ' + LQMAX + ' 个（按现在的排序）；想听后面的，换个排序或多筛几个条件。</div>' : '') +
      (tot > PRMAX ? '<div class="small muted">' + (has38() && tot > LQMAX && (lsOn() || qfOn()) ? '打印也一样，一次最多印前 ' : '打印一次最多印前 ') + PRMAX + ' 个（按现在的排序）。</div>' : '') +   // 第 40 步
      (dr && dr.why ? '<div class="small muted">' + esc(dr.why) + '</div>' : '') +
      (WL.sort === 'recent' ? '<div class="small muted">「最近学过」按最近一次在学习页练、每天复习这个词的时间排；以前的记录没记时间的排在后面。</div>' : '') + pager +
      (rows.length ? '<div class="wlist">' + rows.map(wlRow).join('') + '</div>' : '<div class="muted">没有符合条件的词。' + (WL.q || WL.lv.size || WL.st.size ? '少选几个条件试试。' : '') + '</div>') + pager;
    $('wlres').innerHTML = h;
  }
  // 看一张卡（和学习页同样的卡面）；只看，不改学习记录、不算练过。等的时候离开了词表页就不弹
  async function wlCard(id) {
    if (cardBusy) return;
    cardBusy = true; const my = wlSeq;
    let r = null, err = null;
    try { r = await rpc('stu_info', { act: 'card', a: { id } }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
    cardBusy = false;
    if (my !== wlSeq || tab !== 'words' || PR) return;
    if (err) { fail(err); return; }
    if (!r || r.state !== 'ok' || !r.card) { if (r && (r.state === 'exam' || r.state === 'off')) { WL.res = r; render(); } toast((r && r.msg) || '没读到这张卡'); return; }
    const c = r.card, pf = uiPref();   // 12-04（§4.6）：全部词表看卡也用新背面、同一份偏好（弹窗里的开合、慢速开关见点击处理最前面）
    quiet();
    const m = modal('<div class="row"><h2>' + esc(c.w) + ' <small class="muted">' + esc(c.lvl) + '</small></h2><button type="button" class="gbtn" data-close>关闭</button></div>' +
      '<div class="card wcardm">' + cardBack(c, { v2: true, relOpen: pf.relOpen, slow: pf.slow, noEx: true, chip: stChip(c.s) + (num(c.wrong) ? ' <span class="chip warn">错过 ' + num(c.wrong) + ' 次</span>' : '') + (c.off ? ' <span class="chip">已停用</span>' : '') }) + '</div>' +
      '<div class="small muted">只是看看，不算学习记录、不算练过。拓展例句在学习页、错词本的卡片上点。</div>');
    m.classList.add('wcm');
  }
  const quiet = () => { const el = $('toast'); if (el) { el.hidden = true; clearTimeout(toast.h); } };

  // ── 各题型正确率（正式测验、刷题分开；最近几天／全部）：11-28 方案甲起在「测验」页（原来在「进度」页）。
  //   什么时候读（用 tySeq 只认最后发出的那次）：点进「测验」页签（等待开课时不读）；交卷以后（成绩变了）；点「再试一次」；
  //   测验页画出这一块时手上还一次都没读过、也没在读（比如在考试中点进测验页，退出考试回来）——见 render()。
  //   答题（T）、练习／刷题（PR）时页面上没有这一块，回复到了只记下，回到测验页再显示。tyBusy：最后发出的那次还没回来
  const tyHere = () => has37() && tab === 'test' && !T && !PR && !!D && !!D.week && !(D.week.waiting || D.week.today < D.week.start);
  let tyBusy = false;
  async function tyLoad() {
    if (!has37()) return;
    const my = ++tySeq; tyBusy = true;
    let r = null, err = null;
    try { r = await rpc('stu_info', { act: 'types', a: {} }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
    if (my !== tySeq) return;
    tyBusy = false;
    TY = err ? { r: TY && TY.r, err: err.message } : { r, err: null };
    tyPaint();
  }
  const tyPaint = () => { const el = $('tybox'); if (el && tyHere()) el.outerHTML = tyHTML(); };   // 只换这一块（不重画整页）
  function tyHTML() {
    if (!has37()) return '';
    const R = TY && TY.r, days = num(R ? R.days : D.wl.days, 30), mn = num(R ? R.min : D.wl.min, 10);
    let h = '<div class="box" id="tybox"><div class="row"><h2 class="lh">各题型正确率</h2><div class="seg" role="group" aria-label="看哪段时间"><button type="button" data-tyall="0" aria-pressed="' + !tyAll + '">最近 ' + days + ' 天</button><button type="button" data-tyall="1" aria-pressed="' + tyAll + '">全部</button></div></div>';
    if (!R) return h + (TY && TY.err ? '<div class="warnbox">没读到：' + esc(TY.err) + ' <button type="button" class="gbtn" data-act="tyre">再试一次</button></div>' : '<div class="muted">正在读取……</div>') + '</div>';
    // 复查第 1 轮：以前读到过、这次重新读没成功——照样显示上次的结果，但在上面写明「更新失败」，给「再试一次」（免得把交卷以前的正确率当成最新的）
    if (TY && TY.err) h += '<div class="warnbox tystale">更新失败，当前显示上次结果（' + esc(TY.err) + '） <button type="button" class="gbtn" data-act="tyre">再试一次</button></div>';
    else if (TY && TY.upd) h += '<div class="note tyupd">正在更新，当前显示上次结果</div>';   // 复查第 2 轮：点了「再试一次」、新结果还没回来
    const k = tyAll ? 'all' : 'recent', A = (R.test || {})[k] || {}, B = (R.drill || {})[k] || {};
    const ks = TN.map(([t]) => t).concat(Object.keys(A).concat(Object.keys(B)).filter(t => !TN.some(([x]) => x === t))).filter((t, i, a) => a.indexOf(t) === i && (A[t] || B[t]));
    const cell = x => x && num(x.n) ? '<b>' + pct(x.right, x.n) + '</b><span class="small muted"> ' + num(x.right) + '/' + num(x.n) + '</span>' + (num(x.n) < mn ? '<br><span class="chip warn tyfew">题少，仅供参考</span>' : '') : '<span class="muted">—</span>';
    if (!ks.length) h += '<div class="muted">' + (tyAll ? '还没有交过卷、也没刷过题。' : '最近 ' + days + ' 天没有交过卷、也没刷过题。') + '</div>';
    else h += '<div class="scroll"><table class="t tyt"><tr><th>题型</th><th>正式测验</th><th>刷题</th></tr>' + ks.map(t => '<tr><td lang="ja">' + esc(tName2(t)) + '</td><td>' + cell(A[t]) + '</td><td>' + cell(B[t]) + '</td></tr>').join('') + '</table></div>';
    return h + '<div class="small muted">正式测验：交了卷的周测、' + (S43() ? '追加测、' : '') + '回顾测、季度测、年测（' + (tyAll ? '一共 ' + num(R.test && R.test.tests) : '最近 ' + days + ' 天 ' + num(R.test && R.test.rtests)) + ' 场，没答的题算错，和成绩一样）；刷题：只算答了的题。一种题型少于 ' + mn + ' 题时标「题少，仅供参考」。</div></div>';
  }
  // 「我的」页工具「全部词表」那一行展开后的内容（11-28 方案甲：标题在工具行上，这里只放说明和按钮）
  function wlEntry() {
    if (!wlOn()) return '';
    return '<div class="tbox"><div class="small muted">学过的、要学的词都在这里：可以筛选、搜索，遮住读音或中文自测，点一个词看卡片（不算学习记录）。</div><div><button type="button" class="btn main" data-act="words">打开词表</button></div></div>';
  }

  // ── 测验页：一场测验按题型的对错（点了才读；交了卷的成绩不会再变，读过就留着）──
  async function ttLoad(tid) {
    if (!tid || TT.busy.has(tid)) return;
    TT.busy.add(tid); ttPaint(tid);
    let r = null, err = null;
    try { r = await rpc('stu_info', { act: 'test', a: { tid } }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
    TT.busy.delete(tid);
    if (err) TT.res.set(tid, { err: err.message }); else TT.res.set(tid, r);
    if (tab === 'test' && !T && !PR) ttPaint(tid);
  }
  function ttHTML(tid) {
    const x = TT.res.get(tid);
    if (TT.busy.has(tid)) return '<span class="muted">正在读取……</span>';
    if (!x) return '';
    if (x.err) return '<span class="bad">没读到（' + esc(x.err) + '）</span> <button type="button" class="link" data-act="ttre" data-tid="' + esc(tid) + '">再试一次</button>';
    const ty = x.types || {}, ks = TN.map(([t]) => t).concat(Object.keys(ty).filter(t => !TN.some(([k]) => k === t))).filter((t, i, a) => a.indexOf(t) === i && ty[t]);
    return ks.length ? '<span class="ttl">' + ks.map(t => '<span class="tti"><span lang="ja">' + esc(tName2(t)) + '</span> <b>' + num(ty[t].right) + '/' + num(ty[t].n) + '</b></span>').join('') + '</span>' : '<span class="muted">这场没有题</span>';
  }
  const ttPaint = tid => document.querySelectorAll('[data-ttbox="' + CSS.escape(tid) + '"]').forEach(el => { el.innerHTML = ttHTML(tid); });
  const ttBtn = (tid, txt) => has37() && tid ? ' <button type="button" class="link" data-act="ttypes" data-tid="' + esc(tid) + '" aria-expanded="' + TT.open.has(tid) + '">' + (TT.open.has(tid) ? '收起题型' : txt || '按题型看') + '</button>' : '';

  // ── 错词本：每个词第一次错在哪、错过几次、最近一次哪天、错在什么题型（进错词本页签时读）──
  async function esLoad() {
    if (!has37()) return;
    const my = ++esSeq;
    let r = null, err = null;
    try { r = await rpc('stu_info', { act: 'err', a: {} }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
    if (my !== esSeq) return;
    ES = err ? { words: ES && ES.words, err: err.message } : { words: (r && r.words) || {}, err: null };
    if (tab === 'err' && !PR) esPaint();
  }
  // 读到以后：先用这份新的「错在哪」重新筛一遍（和计数、摘要、打印同一份结果 esPass）。
  //   页面上的卡正好就是筛出来的这些（词号、顺序都一样）：只换掉筛选那一块、摘要那一行和每张卡上「错在哪」那一行（不重画整页：正在播的读音不会停）；
  //   不一样（复查第 1 轮：先选了筛选、离开再回来、另一台设备多记了错词，明细晚到）：整页重画，按钮上的数、摘要、看得到的卡、「打印筛出来的」都按这一份
  //   复查第 2 轮：先取消已经不存在的筛选项（esPrune），再统一算
  //   11-28 第二批（第一批复查第 3 轮小问题 1）：自动取消了已经不存在的筛选项以后，也照样先比词号和顺序——一样就只换筛选那一块、摘要（含「筛选已更新」）和来源说明，
  //   不重画整页（卡片上的按钮还在，键盘焦点不丢）；不一样才整页重画
  function esPaint() {
    const f = $('esf'); if (!f) return;
    esPrune();
    const list = D.errbook.filter(esPass), want = list.map(c => c.id).join('\n');
    const have = [...document.querySelectorAll('main > .card[data-eid]')].map(e => e.dataset.eid).join('\n');
    if (want !== have) { render(); return; }
    f.outerHTML = esFilter();
    const top = document.querySelector('main > .errtop'); if (top) top.outerHTML = errTop(list);
    document.querySelectorAll('[data-es]').forEach(el => { const c = D.errbook.find(x => x.id === el.dataset.es); if (c) el.outerHTML = esLine(c); });
  }
  // 11-28 方案甲：每个筛选按钮后面写词数＝整本错词本里有几个词属于这一项（按不同的词号、用 esOf 算；不受另一组筛选影响；
  //   同一个词可能在几种测验、几种题型里都错过，所以各项加起来可以比总数大）。错在哪还没读到时整块不显示（不会显示成 0），读失败照旧有「再试一次」
  function esFilter() {
    let h = '';
    if (ES && ES.words) {
      const uniq = [...new Map(D.errbook.map(c => [c.id, c])).values()];
      const inT = (c, t) => { const s = esOf(c); return !!s && s.types.includes(t); };
      const srcs = esSrcs(), tys = esTypes();
      const cnt = n => ' <small class="ckn">' + n + '</small>';
      // 复查第 1 轮：以前读到过、这次重新读没成功——照样用上次的「错在哪」，但写明「更新失败」，给「再试一次」；
      // 复查第 2 轮：点了「再试一次」、新结果还没回来——照样用上次的，写明「正在更新」
      if (ES.err) h += '<div class="warnbox esstale">错在哪更新失败，当前显示上次结果（' + esc(ES.err) + '） <button type="button" class="gbtn" data-act="esre">再试一次</button></div>';
      else if (ES.upd) h += '<div class="note esupd">错在哪正在更新，当前显示上次结果</div>';
      h += '<div class="box esf"><div class="dfl"><span class="lab">在哪错过 <small>不选＝都要；后面的数＝整本里有几个词属于这一项</small></span><div class="checks">' + srcs.map(([k, n]) => '<button type="button" class="ck" data-esrc="' + k + '" aria-pressed="' + ESF.src.has(k) + '">' + n + cnt(uniq.filter(c => esInSrc(c, k)).length) + '</button>').join('') + '</div></div>' +
        (tys.length ? '<div class="dfl"><span class="lab">错在什么题型 <small>同一个词可能在几种题型里都错过</small></span><div class="checks">' + tys.map(([t, n]) => '<button type="button" class="ck" data-est="' + t + '" aria-pressed="' + ESF.t.has(t) + '"><span' + (isJ(t) ? ' lang="ja"' : '') + '>' + n + '</span>' + cnt(uniq.filter(c => inT(c, t)).length) + '</button>').join('') + '</div></div>' : '') + '</div>';
    } else if (ES && ES.err) h += '<div class="warnbox">错在哪没读到：' + esc(ES.err) + ' <button type="button" class="gbtn" data-act="esre">再试一次</button></div>';
    return '<div id="esf">' + h + '</div>';
  }
  // 一个词的来源整理好：first 第一次错在哪（早期记录时是 null）、old 来源不明的次数、last 最近一次（那一场）、types 错在什么题型、kinds 在哪几种测验错过
  // 服务器给的每一次：[第几周, 哪几场, 题型, 当场答错 1/0, 交了卷 1/0, 开考那天, 交卷那天]（早的在前）
  function esOf(c) {
    const x = ES && ES.words ? ES.words[c.id] : null; if (!x) return null;
    const occ = Array.isArray(x.occ) ? x.occ.filter(Array.isArray) : [], n = Math.max(num(x.n), num(c.wrong)), old = Math.max(0, n - occ.length);
    const types = [...new Set(occ.map(o => o[2]).filter(Boolean))], kinds = [...new Set(occ.flatMap(o => String(o[1] || '').split('+')).filter(Boolean))];
    return { first: old ? null : occ[0], old, last: occ.length ? occ[occ.length - 1] : null, types, kinds, n };
  }
  // 那一次是哪天：只写试卷上能核实的——交卷时判错的写交卷那天；当场答错的只知道在开考和交卷之间（同一天就是那天）；没交卷的只知道开考以后
  function occDay(o) {
    if (o[1] === 'chk') return (o[5] ? md(o[5]) : '') + '一个月后抽查时没想起来';   // 第 39 步
    const d1 = o[5], d2 = o[6];
    if (!o[3]) return d2 ? md(d2) + '交卷时判错' : '具体答错日期不明';
    if (!o[4]) return d1 ? md(d1) + '开考以后当场答错（没交卷）' : '当场答错（没交卷），具体日期不明';
    if (d1 && d2) return d1 === d2 ? md(d1) + '当场答错' : md(d1) + '～' + md(d2) + '之间当场答错';
    return '当场答错，具体日期不明';
  }
  // 第 39 步：一个月后抽查时没想起来、记进了错词本的那一次：[第几周, chk, 空, 1, 1, 那天, 那天]
  const occTxt = o => o[1] === 'chk' ? '第 ' + num(o[0]) + ' 周 · ' + occDay(o) : '第 ' + num(o[0]) + ' 周 ' + partsName(o[1]) + ' · ' + occDay(o) + (o[2] ? ' · ' + tName2(o[2]) : '');
  function esLine(c) {
    if (!has37()) return '';
    const at = ' data-es="' + esc(c.id) + '"';
    if (!ES || !ES.words) return ES && ES.err ? '<div' + at + ' hidden></div>' : '<div class="esrc muted"' + at + '>正在读取错在哪……</div>';
    const s = esOf(c);
    if (!s) return '<div class="esrc muted"' + at + '>早期记录，来源和日子都不明</div>';
    return '<div class="esrc"' + at + '><div><span class="muted">第一次错：</span>' + (s.first ? esc(occTxt(s.first)) : '早期记录，来源和日子都不明') + '</div>' +
      '<div class="muted">共错 ' + s.n + ' 次' + (s.old && s.n > s.old ? '（其中 ' + s.old + ' 次是早期记录，来源和日子都不明）' : '') +
      ' · 最近一次：' + (s.last ? esc(occDay(s.last)) : '具体日期不明') + (s.types.length ? ' · 错在 ' + s.types.map(tName2).join('、') : '') + '</div></div>';
  }
  const ESRC = [['week', '周测'], ['extra', '追加测'], ['review', '回顾测'], ['quarter', '季度测'], ['year', '年测'], ['chk', '一个月后抽查'], ['old', '早期记录']];   // 第 39 步：抽查
  // 现在有没有在筛：选了来源或题型、而且「错在哪」读到了（筛选那一块看得见）才算——打印「筛出来的」、摘要「筛出来几个」都按这个判断（复查第 2 轮：不再拿筛出来的个数和整本比）
  const esFiltered = () => !!(ES && ES.words) && (ESF.src.size > 0 || ESF.t.size > 0);
  function esPass(c) {
    if (!esFiltered()) return true;   // 「错在哪」没读到时筛选那一块不显示：也不按看不见的筛选去筛
    const s = esOf(c); if (!s) return ESF.src.has('old') && !ESF.t.size;
    const srcOk = !ESF.src.size || s.kinds.some(k => ESF.src.has(k)) || (ESF.src.has('old') && s.old > 0);
    const tOk = !ESF.t.size || s.types.some(t => ESF.t.has(t));
    return srcOk && tOk;
  }
  // 现在能选的来源、题型（筛选按钮就按这两份画）：整本错词本里至少有一个词属于它
  const esInSrc = (c, k) => { const s = esOf(c); return k === 'old' ? !s || s.old > 0 : !!s && s.kinds.includes(k); };   // 和 esPass 的来源判断一样
  const esSrcs = () => ESRC.filter(([k]) => D.errbook.some(c => esInSrc(c, k)));
  const esTypes = () => { const ts = new Set(D.errbook.flatMap(c => { const s = esOf(c); return s ? s.types : []; })); return TN.filter(([t]) => ts.has(t)); };
  // 复查第 2 轮：新的「错在哪」、新的错词本到了以后，已经选着、但现在没有了的筛选项（比如慢网时临时出现的「早期记录」，明细到了以后这个词归到了周测）：
  //   取消掉（不然按钮没了、筛选还在，学生取消不了，一直 0 张），记下取消了哪几个，摘要旁边写「筛选已更新」；然后按钮、摘要、词卡、打印都按剩下的筛选算
  let esGone = [];
  function esPrune() {
    if (!(ES && ES.words)) return;
    const sk = new Set(esSrcs().map(([k]) => k)), tk = new Set(esTypes().map(([t]) => t));
    for (const k of [...ESF.src]) if (!sk.has(k)) { ESF.src.delete(k); esGone.push((ESRC.find(([x]) => x === k) || [, k])[1]); }
    for (const t of [...ESF.t]) if (!tk.has(t)) { ESF.t.delete(t); esGone.push(tName2(t)); }
  }

  // 两个日子相差几天（今天页「今天是第几个学习日」、这一周 7 个点用）。11-28 第二批：原来学习页顶上的「本周任务」改成今天页的任务明细（taskRows）
  const dayN = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

  // ── 第 38 步：随身听、快刷 ──
  // 只在网页上做：用学生页已经读到的本周词单、错词本，或者词表筛出来的词（最多 300 个）；不写学习记录、不算练过、不打卡。
  // 数据库跑过第 38 步才有（学生页读取会给 lq：开没开、老师设的默认怎么播）；没有就不显示入口
  const has38 = () => !!(D && D.lq && typeof D.lq === 'object');
  const lsOn = () => has38() && !!D.lq.ls && D.lq.ls.on !== false;
  const qfOn = () => has38() && !!D.lq.qf && D.lq.qf.on !== false;
  const examOpen = () => allTests().some(x => x.started && !x.done);   // 这周有开了考、还没交卷的测验：和刷题、词表一样先停
  const LQMAX = 300;   // 从词表带去随身听、快刷一次最多几个（本周的词、错词本不限）
  // 存在这个浏览器里（名字按学生链接算的摘要，不存钥匙）：随身听、快刷自己改过的设置；快刷刷到第几个；会／不会小标。存不进浏览器的只记在页面里
  // 第 41 步（第 3 版）：先按钥匙的摘要；学生页读到学生标识以后由 grpUse 换成按学生归组（改了专属文字也不丢）
  let K_LS = 'vocab_lsset_' + PMK.slice(12), K_QF = 'vocab_qfset_' + PMK.slice(12), K_POS = 'vocab_qfpos_' + PMK.slice(12), K_MK = 'vocab_qfmk_' + PMK.slice(12);
  // 12-04（第二批节奏 §1）：K_UI＝卡片的两个偏好 {rel 同汉字的词开着, slow 例句慢速}；K_DAY＝这台设备今天第一次学的新词 {d 日子, w 周, ids 词号（按学的先后）, goal 今天出过目标页没有}。
  //   也由 grpUse 换成按学生归组
  let K_UI = 'vocab_cardui_' + PMK.slice(12), K_DAY = 'vocab_today_' + PMK.slice(12);
  const MEM = {};
  const jget = k => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (e) {} return MEM[k] || null; };
  const jput = (k, v) => { MEM[k] = v; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  // 12-04（§1.1）：这两个新键只用 sget／sput（jget／jput 是公用的，别的功能照旧）：写盘失败时页面里留一份（SM），在那以后先读页面里这份（不读回磁盘上的旧值）；
  //   之后哪一次写成功了就删掉页面里这份。隐私模式（一直写不进）：一直用页面里的，关页就没了，不提示
  const SM = {};
  const sput = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); delete SM[k]; } catch (e) { SM[k] = v; } };
  const sget = k => { if (k in SM) return SM[k]; try { const v = JSON.parse(localStorage.getItem(k) || 'null'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (e) {} return null; };
  // 卡片偏好（每次现读：另一个标签页刚改的也算）
  const uiPref = () => { const v = sget(K_UI) || {}; return { relOpen: v.rel === true, slow: v.slow === true }; };
  // 今天的记录（§1.2）：每次现读；日子、周都对得上才用（日子按服务器的今天 D.week.today，老师同一天调了周次时旧周的不带进新周）
  const dayRec = () => { const v = sget(K_DAY); return v && v.d === D.week.today && v.w === D.week.id && Array.isArray(v.ids) ? v : { d: D.week.today, w: D.week.id, ids: [], goal: false }; };
  // 12-04（代码复查第 1 轮 5）：要写当天记录时用它取。以前存满过（这一页手上是内存里那份）：先把浏览器里那份（同一个学生的键、同一天、同一周——
  //   存满那段时间另一个标签页写进去的）并进来：词号按先后去重（内存那份在前、浏览器里多出来的接在后面），goal 两份有一份是真就是真。
  //   写成功以后就只用浏览器里那份（sput 清掉内存那份）；不另外排队（两个标签页正好同时写的情况很少，只影响这台设备上停一下的节奏）
  const dayFresh = () => {
    const r = dayRec();
    if (!(K_DAY in SM)) return r;
    let v = null; try { v = JSON.parse(localStorage.getItem(K_DAY) || 'null'); } catch (e) {}
    if (!v || v.d !== r.d || v.w !== r.w || !Array.isArray(v.ids)) return r;
    return { d: r.d, w: r.w, ids: [...new Set(r.ids.concat(v.ids))], goal: !!(r.goal || v.goal) };
  };
  const dayX = () => dayRec().ids.length;
  const dayY = tc => Math.max(0, dayX() + tc.goal - tc.gdone);   // 今天的量：今天学了的＋今天还差的（不用夹过 0 的 left）
  // 设置＝老师设的默认（三层设置，学生页读取时给）＋学生在这个浏览器里自己改过的项（只存改过的；老师以后改默认，没改过的项跟着变）
  const LSDEF = { rep: 1, gap: 1.5, ex: true, order: 'seq', slow: false, hideM: false };
  const LSOK = { rep: v => Number.isInteger(v) && v >= 1 && v <= 5, gap: v => typeof v === 'number' && v >= 0 && v <= 10, ex: v => typeof v === 'boolean', order: v => v === 'seq' || v === 'rand', slow: v => typeof v === 'boolean', hideM: v => typeof v === 'boolean' };
  const QFDEF = { front: 'w', order: 'seq', say: true };
  const QFOK = { front: v => v === 'w' || v === 'm', order: v => v === 'seq' || v === 'rand', say: v => typeof v === 'boolean' };
  const TEACH = { ls: ['rep', 'gap', 'ex', 'order'], qf: ['front', 'order'] };   // 老师能设默认的几项（其余是学生自己的：慢速、遮住中文、翻面读单词）
  function cfgOf(def, ok, teach, key) {
    const mine = jget(key) || {}, out = { own: [] };
    for (const k in def) { if (ok[k](mine[k])) { out[k] = mine[k]; out.own.push(k); } else out[k] = teach && ok[k](teach[k]) ? teach[k] : def[k]; }
    return out;
  }
  const lsCfg = () => cfgOf(LSDEF, LSOK, D.lq && D.lq.ls, K_LS);
  const qfCfg = () => cfgOf(QFDEF, QFOK, D.lq && D.lq.qf, K_QF);
  const cfgPut = (key, ok, k, v) => { if (!ok[k] || !ok[k](v)) return false; const m = jget(key) || {}; m[k] = v; jput(key, m); return true; };
  // 打乱：按一个数打乱（同一个数打乱出来的顺序一样，快刷下次接着刷时顺序不变）
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const shuffled = (a, seed) => { const r = rng(seed), b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  // LQ：正在用的随身听或快刷 = {kind listen 随身听／flash 快刷, src week 本周的词／err 错词本／wl 词表筛的, title, from 结束后回哪一页, sig 这一组词的记号（快刷记位置用）,
  //   base 原来的顺序, list 现在的顺序, order, seed, i 第几个词, st 这个词播到第几条, playing 正在播, tok 播放编号（换词、暂停时作废旧的等待）, timer, gen,
  //   wait 两条之间正在停, flip 快刷翻面了没有, done 播完／刷完, showM 遮住中文时这个词点开看了}
  let LQ = null, LQSRC = null, lqSeq = 0, lqLoading = false, qfSwipeAt = 0, qfDown = null, wake = null, qfMarkAt = 0, lqChecking = false;
  // 第 40 步：停用的词不带（错词本里停用的词照常列着、标「已停用」，但不进随身听、快刷）
  const lqWords = src => (src === 'week' ? cards() : src === 'err' ? (D.errbook || []) : []).filter(c => !c.off).map(c => ({ id: c.id, w: c.w, r: c.r, m: c.m, lvl: c.lvl, ex: Array.isArray(c.ex) ? c.ex : [], off: !!c.off }));
  const lqName = k => k === 'listen' ? '随身听' : '快刷';
  // 现在不能用的原因（开了考还没交卷、老师关了）；能用＝空
  const lqBlockMsg = kind => examOpen() ? '这周的测验开了考还没交卷：先交卷，再用' + lqName(kind) + '（和刷题、词表一样）'
    : kind === 'listen' && !lsOn() ? '老师暂时没有开放随身听' : kind === 'flash' && !qfOn() ? '老师暂时没有开放快刷' : '';
  function lqOpen(kind, src, list, title, from, sig) {
    if (!list.length) { toast('这里没有词'); return; }
    const bm = lqBlockMsg(kind); if (bm) { toast(bm); return; }
    lqLeave();
    const order = kind === 'listen' ? lsCfg().order : qfCfg().order;
    LQ = { kind, src, title, from, sig, base: list, order, seed: (Math.random() * 2147483647) | 0, list: null, i: 0, st: 0, playing: false, tok: 0, timer: 0, gen: 0, wait: false, flip: false, done: false, showM: false, miss: 0 };
    lqArrange();
    if (kind === 'flash') qfResume();
    prStop(); dropRound(); listView = false;
    tab = kind; window.scrollTo({ top: 0 });
    render();
    if (kind === 'listen') lsPlay();
    else if (LQ.resumed) toast('接着上次刷到的第 ' + (LQ.resumed + 1) + ' 个（记在这个浏览器里）');
    lqCheck();
  }
  // 和服务器再核对一次（别的设备刚开了考、老师刚关了随身听或快刷）：读回来交给平时的更新处理；
  // 同一周、同一天、能不能用也没变时，只换数据不重画（正在点的按钮、翻开的卡都不动）；变成不能用了才重画（停播、遮住词）
  async function lqCheck() {
    if (!LQ || lqChecking || syncing) return;
    lqChecking = true;
    let d = null; try { d = await load(); } catch (e) {}
    lqChecking = false;
    if (!d || !D) return;
    if (!d.week || !D.week || d.week.id !== D.week.id || d.week.today !== D.week.today || d.week.waiting !== D.week.waiting) { newer(d); return; }
    const was = LQ ? lqBlockMsg(LQ.kind) : '';
    lqQuiet = true; try { newer(d); } finally { lqQuiet = false; }
    if (LQ && tab === LQ.kind && lqBlockMsg(LQ.kind) !== was) render();
  }
  function lqArrange(keepId) {
    LQ.list = LQ.order === 'rand' ? shuffled(LQ.base, LQ.seed) : LQ.base.slice();
    if (keepId) { const j = LQ.list.findIndex(w => w.id === keepId); if (j >= 0) LQ.i = j; }
  }
  // 离开随身听、快刷（换页签、点「结束」、开别的一组）：停播、放开屏幕常亮、快刷记下刷到哪里
  function lqLeave() {
    if (!LQ) return;
    if (LQ.kind === 'listen') lsHalt(); else qfSave();
    lsMedia(false);
    LQ = null;
  }
  // ── 随身听：一个词＝单词 →（播例句时）例句 1 → 例句 2，连着播「几遍」；一个词里两条之间停 0.6 秒，词与词之间停设置的秒数 ──
  const lsSteps = w => { const c = lsCfg(), ex = c.ex ? (w.ex.length ? w.ex.map((e, j) => j + 1) : w.nex ? [1, 2] : []) : [], out = []; for (let k = 0; k < c.rep; k++) [0].concat(ex).forEach(p => out.push({ p, k })); return out; };
  function lsPlay() {
    if (!LQ || LQ.kind !== 'listen' || tab !== 'listen') return;
    if (!lqCan()) return;
    if (LQ.done) { LQ.i = 0; LQ.st = 0; LQ.done = false; }
    stopAudio(); LQ.gen = audioGen(); LQ.playing = true; LQ.blocked = false;
    wakeOn(); lsMedia(true); lsRun();
  }
  // 停下（不重画）：作废还在等的下一条、停掉声音、放开屏幕常亮
  function lsHalt() { if (!LQ) return; LQ.playing = false; LQ.tok++; clearTimeout(LQ.timer); LQ.wait = false; stopAudio(); LQ.gen = audioGen(); wakeOff(); }
  function lsPause() { if (!LQ || LQ.kind !== 'listen') return; lsHalt(); lsMediaState(); lsPaint(); }
  function lsRun() {
    if (!LQ || LQ.kind !== 'listen' || !LQ.playing) return;
    clearTimeout(LQ.timer); LQ.wait = false;
    if (audioGen() !== LQ.gen) { LQ.playing = false; wakeOff(); lsMediaState(); lsPaint(); return; }   // 中间点了别的喇叭：先停住，点「继续」接着播
    const w = LQ.list[LQ.i]; if (!w) { lsEnd(); return; }
    const steps = lsSteps(w); if (LQ.st >= steps.length) LQ.st = steps.length - 1;
    const s = steps[LQ.st], my = ++LQ.tok, c = lsCfg();
    if (LQ.st === 0 && s.k === 0) LQ.showM = false;
    LQ.now = s; lsPaint(); lsMediaMeta();
    playStep(aud(w.id, s.p || 0), { rate: c.slow ? SLOW : 1, quiet: true }).then(res => {
      if (!LQ || LQ.tok !== my || !LQ.playing) return;
      if (res === 'stop' || res === 'block') { LQ.playing = false; LQ.blocked = res === 'block'; wakeOff(); lsMediaState(); lsPaint(); return; }   // 被打断、手机不让自动播：先停住
      if (res === 'err') LQ.miss++;                                    // 这条读音没有：跳过，接着播
      const last = LQ.st + 1 >= steps.length;
      LQ.wait = true;
      LQ.timer = setTimeout(() => {
        if (!LQ || LQ.tok !== my || !LQ.playing) return;
        LQ.wait = false;
        if (last) { LQ.st = 0; LQ.i++; if (LQ.i >= LQ.list.length) { LQ.i = LQ.list.length - 1; lsEnd(); return; } } else LQ.st++;
        lsRun();
      }, last ? Math.round(lsCfg().gap * 1000) : 600);
    });
  }
  function lsEnd() { if (!LQ) return; lsHalt(); LQ.done = true; lsMediaState(); if (tab === 'listen') render(); }
  // 上一个／下一个：从那个词的单词读音开始；正在播就接着播
  function lsJump(d) {
    if (!LQ || LQ.kind !== 'listen' || !lqCan()) return;
    LQ.i = Math.max(0, Math.min(LQ.list.length - 1, LQ.i + d)); LQ.st = 0; LQ.done = false; LQ.showM = false;
    if (LQ.playing) { LQ.tok++; clearTimeout(LQ.timer); stopAudio(); LQ.gen = audioGen(); lsRun(); } else { LQ.now = null; render(); }
  }
  // 锁屏界面、耳机按键的「播放／暂停／上一个／下一个」（手机支持的话）
  function lsMedia(on) {
    try {
      if (!('mediaSession' in navigator)) return;
      const ms = navigator.mediaSession, h = (a, f) => { try { ms.setActionHandler(a, on ? f : null); } catch (e) {} };
      h('play', () => lsPlay()); h('pause', () => lsPause()); h('nexttrack', () => lsJump(1)); h('previoustrack', () => lsJump(-1));
      if (!on) { ms.metadata = null; ms.playbackState = 'none'; }
    } catch (e) {}
  }
  function lsMediaMeta() { try { const w = LQ && LQ.list[LQ.i]; if (w && 'mediaSession' in navigator && typeof MediaMetadata === 'function') navigator.mediaSession.metadata = new MediaMetadata({ title: w.w + (w.r && w.r !== w.w ? '（' + w.r + '）' : ''), artist: '随身听', album: LQ.title }); lsMediaState(); } catch (e) {} }
  function lsMediaState() { try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = LQ && LQ.playing ? 'playing' : 'paused'; } catch (e) {} }
  // 播放时尽量让屏幕不熄灭（手机支持的话；切到别的页面时浏览器会自动放开，回来再要）
  async function wakeOn() { try { if (!wake && navigator.wakeLock && document.visibilityState === 'visible') { const w = await navigator.wakeLock.request('screen'); if (LQ && LQ.playing) { wake = w; w.addEventListener('release', () => { if (wake === w) wake = null; }); } else w.release(); } } catch (e) {} }
  function wakeOff() { const w = wake; wake = null; try { if (w) w.release(); } catch (e) {} }
  document.addEventListener('visibilitychange', () => {
    if ($('app').dataset.role === 'adm' || document.visibilityState !== 'visible' || !LQ || tab !== LQ.kind) return;
    lqCheck();                                                         // 回到随身听、快刷：和服务器再核对一次
    if (LQ.kind !== 'listen' || !LQ.playing) return;
    wakeOn();
    if (!LQ.wait && player.paused && audioGen() === LQ.gen) lsRun();   // 回到这一页：声音被系统停了、又没收到通知的，从这一条重新播
  });
  const lsNowTxt = () => { const s = LQ.now; if (LQ.done) return '播完了'; if (!s) return LQ.playing ? '' : '已暂停'; const c = lsCfg(); return (LQ.playing ? '正在播：' : '停在：') + (s.p ? '例句 ' + s.p : '单词') + (c.rep > 1 ? '（第 ' + (s.k + 1) + ' / ' + c.rep + ' 遍）' : ''); };
  function lsNowHTML() {
    const w = LQ.list[LQ.i], c = lsCfg(), n = LQ.list.length, s = LQ.now, ex = s && s.p && w.ex[s.p - 1], hasEx = c.ex && (w.ex.length || w.nex);
    let h = '<div class="card lsnow" id="lsnow"><div class="row"><span class="chip" data-lv="' + esc(w.lvl || '') + '">' + esc(w.lvl || '') + '</span><span class="small muted" role="status">第 ' + (LQ.i + 1) + ' / ' + n + ' 个 · ' + esc(lsNowTxt()) + '</span></div>' +
      (hasEx ? '<div class="ls-stages" aria-hidden="true"><i class="' + (s && !s.p ? 'on' : '') + '">单词</i><i class="' + (s && s.p === 1 ? 'on' : '') + '">例句 1</i><i class="' + (s && s.p === 2 ? 'on' : '') + '">例句 2</i></div>' : '') +
      '<div class="lsw"><span class="big" lang="ja">' + esc(w.w) + '</span>' + (w.r && w.r !== w.w ? '<span class="r" lang="ja">' + esc(w.r) + '</span>' : '') + (w.off ? '<span class="chip">已停用</span>' : '') + '</div>' +
      (c.hideM && !LQ.showM ? '<button type="button" class="wmask lsm" data-act="lsshowm" aria-label="点一下看中文">中文遮住了，点一下看</button>' : '<div class="mean lsm">' + esc(w.m) + '</div>');
    if (ex) h += '<div class="lsex"><div class="jp" lang="ja">' + rb(ex[0]) + '</div>' + (c.hideM && !LQ.showM ? '' : '<div class="zh">' + esc(ex[1]) + '</div>') + '</div>';
    if (LQ.blocked) h += '<div class="vd warn" role="status">手机不让网页自己出声：点下面「继续」就能接着播（也看看手机音量）</div>';
    if (LQ.miss) h += '<div class="small muted">有 ' + LQ.miss + ' 条读音没找到，跳过了</div>';
    if (LQ.done) h += '<div class="form"><div class="muted">这 ' + n + ' 个词播完了。</div><button type="button" class="btn main" data-act="lsagain">从头再播</button><button type="button" class="btn" data-act="lqback">返回</button></div>';
    return h + '</div>';
  }
  const lsCtlHTML = () => '<div class="bar lsbar" id="lsctl"><button type="button" class="btn" data-act="lsprev"' + (LQ.i === 0 ? ' disabled' : '') + '>上一个</button>' +
    '<button type="button" class="btn main" data-act="lstoggle" aria-pressed="' + LQ.playing + '">' + (LQ.playing ? '暂停' : LQ.done ? '从头再播' : '继续') + '</button>' +
    '<button type="button" class="btn" data-act="lsnext"' + (LQ.i >= LQ.list.length - 1 ? ' disabled' : '') + '>下一个</button></div>';
  // 只换掉上面这个词和下面的按钮（播的时候每一条都会换；设置那一块不动，不会跳）
  function lsPaint() {
    if (tab !== 'listen' || !LQ || LQ.kind !== 'listen' || PR) return;
    const a = $('lsnow'), b = $('lsctl'); if (!a || !b) { render(); return; }
    a.outerHTML = lsNowHTML(); b.outerHTML = lsCtlHTML();
  }
  const stepBtn = (k, d, lab) => '<button type="button" data-lsk="' + k + '" data-lsd="' + d + '" aria-label="' + lab + '">' + (d > 0 ? '+' : '−') + '</button>';
  const segH = (k, cur, opts, attr) => '<div class="seg" role="group">' + opts.map(([v, n]) => '<button type="button" ' + attr + '="' + k + ':' + v + '" aria-pressed="' + (String(cur) === String(v)) + '">' + n + '</button>').join('') + '</div>';
  function lsSetHTML() {
    const c = lsCfg(), t = (D.lq && D.lq.ls) || {}, own = c.own.filter(k => TEACH.ls.includes(k));
    return '<details class="lqset" id="lqset"' + (LQ.setOpen ? ' open' : '') + '><summary><span class="lab">播放设置</span><span class="small muted">' + c.rep + ' 遍 · 停 ' + c.gap + ' 秒 · ' + (c.ex ? '播例句' : '只播单词') + ' · ' + (c.order === 'rand' ? '打乱' : '按顺序') + (c.slow ? ' · 慢速' : '') + '</span></summary>' +
      '<div class="lqf"><span class="lab">每个词连着播</span><div class="step">' + stepBtn('rep', -1, '少播一遍') + '<span class="v">' + c.rep + ' 遍</span>' + stepBtn('rep', 1, '多播一遍') + '</div></div>' +
      '<div class="lqf"><span class="lab">词与词之间停</span><div class="step">' + stepBtn('gap', -1, '少停半秒') + '<span class="v">' + c.gap + ' 秒</span>' + stepBtn('gap', 1, '多停半秒') + '</div></div>' +
      '<div class="lqf"><span class="lab">例句</span>' + segH('ex', c.ex, [[true, '播例句'], [false, '只播单词']], 'data-lsv') + '</div>' +
      '<div class="lqf"><span class="lab">顺序</span>' + segH('order', c.order, [['seq', '按顺序'], ['rand', '打乱']], 'data-lsv') + '</div>' +
      '<div class="lqf"><span class="lab">语速</span>' + segH('slow', c.slow, [[false, '正常'], [true, '慢（0.75 倍）']], 'data-lsv') + '</div>' +
      '<div class="lqf"><span class="lab">中文</span>' + segH('hideM', c.hideM, [[false, '显示'], [true, '遮住']], 'data-lsv') + '</div>' +
      '<div class="small muted">老师设的默认：每个词 ' + num(t.rep, 1) + ' 遍、停 ' + num(t.gap, 1.5) + ' 秒、' + (t.ex === false ? '只播单词' : '播例句') + '、' + (t.order === 'rand' ? '打乱' : '按顺序') + '。你改的只存在这个浏览器里。' +
      (own.length ? ' <button type="button" class="link" data-act="lsreset">恢复老师设的默认</button>' : '') + '</div></details>';
  }
  function lsHTML() {
    return '<div class="wkline"><span class="muted">随身听 · ' + esc(LQ.title) + ' · 不算学习记录</span><button type="button" class="gbtn" data-act="lqback">结束</button></div>' +
      lsNowHTML() + lsSetHTML() +
      '<div class="small muted">锁屏或切到别的应用后，手机可能会停播；回到这一页点「继续」接着播。播放时会尽量让屏幕不熄灭。</div>' + lsCtlHTML();
  }
  // ── 快刷：一词一屏；先看写法（或中文），点一下翻面看读音和中文；左右滑或按下面的按钮换词；会／不会只是这个浏览器里的小标 ──
  const qfMarks = () => jget(K_MK) || {};
  function qfMark(id, v) { const m = qfMarks(); delete m[id]; m[id] = v; const ks = Object.keys(m); if (ks.length > 3000) ks.slice(0, ks.length - 3000).forEach(k => delete m[k]); jput(K_MK, m); }
  // 刷到第几个：按「这一组词」记（本周的词按这一周、错词本、词表按筛选条件）；最多记 20 组；顺序是打乱的，连打乱用的数一起记（下次顺序一样）
  function qfSave() {
    if (!LQ || LQ.kind !== 'flash') return;
    const all = jget(K_POS) || {}, w = LQ.list[Math.min(LQ.i, LQ.list.length - 1)];
    if (LQ.done) delete all[LQ.sig];   // 刷完了：不记位置，下次从头开始
    else all[LQ.sig] = { order: LQ.order, seed: LQ.seed, id: w ? w.id : null, i: LQ.i, at: Date.now() };
    Object.keys(all).sort((a, b) => num(all[b].at) - num(all[a].at)).slice(20).forEach(k => delete all[k]);
    jput(K_POS, all);
  }
  function qfResume() {
    const p = (jget(K_POS) || {})[LQ.sig]; if (!p || typeof p !== 'object') return;
    if (p.order === LQ.order && Number.isInteger(p.seed)) { LQ.seed = p.seed; lqArrange(); }
    let j = p.id ? LQ.list.findIndex(w => w.id === p.id) : -1;
    if (j < 0 && Number.isInteger(p.i)) j = Math.min(p.i, LQ.list.length - 1);
    if (j > 0) { LQ.i = j; LQ.resumed = j; }
  }
  // 现在能不能动（开了考、老师关了：翻面、换词、标记、键盘、随身听的播放都不动，停掉声音）
  const lqCan = () => { if (!LQ || !lqBlockMsg(LQ.kind)) return !!LQ; if (LQ.kind === 'listen') lsHalt(); else stopAudio(); if (tab === LQ.kind) render(); return false; };
  function qfMove(d) {
    if (!LQ || LQ.kind !== 'flash' || !lqCan()) return;
    if (LQ.done) { if (d < 0) { LQ.done = false; LQ.i = LQ.list.length - 1; } }
    else { const j = LQ.i + d; if (j < 0) return; if (j >= LQ.list.length) LQ.done = true; else LQ.i = j; }
    LQ.flip = false; qfSave(); render();
  }
  function qfFlip() {
    if (!LQ || LQ.kind !== 'flash' || LQ.done || !lqCan()) return;
    LQ.flip = !LQ.flip; render();
    if (LQ.flip && qfCfg().say) play(aud(LQ.list[LQ.i].id));
  }
  function qfHTML() {
    const n = LQ.list.length, mk = qfMarks(), c = qfCfg();
    const head = '<div class="wkline"><span class="muted">快刷 · ' + esc(LQ.title) + ' · ' + (LQ.done ? '刷完了' : '第 ' + (LQ.i + 1) + ' / ' + n + ' 个') + ' · 不算学习记录</span><button type="button" class="gbtn" data-act="lqback">结束</button></div>';
    const note = '<div class="small muted">「会」「不会」只是给自己看的小标（存在这个浏览器里），不改学习记录、不进错词本；刷到第几个也只记在这个浏览器（换手机、换浏览器不同步）。</div>';
    if (LQ.done) {
      const k = LQ.list.filter(w => mk[w.id] === 'k').length, b = LQ.list.filter(w => mk[w.id] === 'n').length;
      return head + '<div class="card"><h2>这 ' + n + ' 个刷完了</h2><div class="stats"><div class="stat"><b>' + k + '</b><span>标了会</span></div><div class="stat"><b>' + b + '</b><span>标了不会</span></div><div class="stat"><b>' + (n - k - b) + '</b><span>没标</span></div></div>' +
        '<div class="form">' + (b ? '<button type="button" class="btn main" data-act="qfbad">只刷标了「不会」的（' + b + ' 个）</button>' : '') + '<button type="button" class="btn' + (b ? '' : ' main') + '" data-act="qfagain">从头再刷</button><button type="button" class="btn" data-act="lqback">返回</button></div></div>' + note;
    }
    const w = LQ.list[LQ.i], m = mk[w.id];
    const chips = '<div class="chips"><span class="chip" data-lv="' + esc(w.lvl || '') + '">' + esc(w.lvl || '') + '</span>' + (m === 'k' ? '<span class="chip ok">会</span>' : m === 'n' ? '<span class="chip bad">不会</span>' : '') + (w.off ? '<span class="chip">已停用</span>' : '') + '</div>';
    const face = !LQ.flip
      ? (c.front === 'm' ? '<div class="qfm">' + esc(w.m) + '</div>' : '<div class="big" lang="ja">' + esc(w.w) + '</div>') + '<div class="hint">点一下翻面 · 左右滑换词</div>'
      : '<div class="head qfh"><span class="w" lang="ja">' + esc(w.w) + '</span>' + (w.r && w.r !== w.w ? '<span class="r" lang="ja">' + esc(w.r) + '</span>' : '') + sayBtn(aud(w.id), '听单词发音') + slowBtn(aud(w.id), '慢速听单词') + '</div><div class="mean">' + esc(w.m) + '</div><div class="hint">再点一下翻回去 · 左右滑换词</div>';
    return head + '<div class="card front qfcard' + (LQ.flip ? ' back' : '') + '" id="qfcard" tabindex="0" role="button" aria-label="' + (LQ.flip ? '翻回去' : '翻面看读音和中文') + '">' + chips + face + '</div>' +
      '<details class="lqset" id="lqset"' + (LQ.setOpen ? ' open' : '') + '><summary><span class="lab">快刷设置</span><span class="small muted">先看' + (c.front === 'm' ? '中文' : '写法') + ' · ' + (c.order === 'rand' ? '打乱' : '按顺序') + ' · 翻面' + (c.say ? '读' : '不读') + '单词</span></summary>' +
      '<div class="lqf"><span class="lab">先看</span>' + segH('front', c.front, [['w', '写法'], ['m', '中文']], 'data-qfv') + '</div>' +
      '<div class="lqf"><span class="lab">顺序</span>' + segH('order', c.order, [['seq', '按顺序'], ['rand', '打乱']], 'data-qfv') + '</div>' +
      '<div class="lqf"><span class="lab">翻面时</span>' + segH('say', c.say, [[true, '读单词'], [false, '不读']], 'data-qfv') + '</div>' +
      '<div class="small muted">老师设的默认：先看' + (D.lq && D.lq.qf && D.lq.qf.front === 'm' ? '中文' : '写法') + '、' + (D.lq && D.lq.qf && D.lq.qf.order === 'rand' ? '打乱' : '按顺序') + '。你改的只存在这个浏览器里。' +
      (c.own.some(k => TEACH.qf.includes(k)) ? ' <button type="button" class="link" data-act="qfreset">恢复老师设的默认</button>' : '') + '</div></details>' + note +
      '<div class="bar qfbar"><button type="button" class="btn" data-act="qfprev"' + (LQ.i === 0 ? ' disabled' : '') + ' aria-label="上一个">‹<span class="qft"> 上一个</span></button><button type="button" class="btn no" data-qfm="n">不会</button><button type="button" class="btn ok" data-qfm="k">会</button><button type="button" class="btn" data-act="qfnext" aria-label="下一个"><span class="qft">下一个 </span>›</button></div>';
  }
  function lqHTML() {
    if (!LQ || LQ.kind !== tab) return '<div class="box"><h2>' + lqName(tab) + '</h2><div class="muted">没有在用的词了。</div><div><button type="button" class="btn" data-tab="map">返回我的</button></div></div>';
    const bm = lqBlockMsg(LQ.kind);
    if (bm) {   // 开了考、老师关了：停播，不显示词
      if (LQ.kind === 'listen') { lsHalt(); lsMediaState(); } else stopAudio();
      return '<div class="box"><h2>' + lqName(LQ.kind) + '</h2><div class="warnbox">' + esc(bm) + '</div><div class="form">' + (examOpen() ? '<button type="button" class="btn main" data-tab="test">去测验</button>' : '') + '<button type="button" class="btn" data-act="lqback">返回</button></div></div>';
    }
    return LQ.kind === 'listen' ? lsHTML() : qfHTML();
  }
  // 复查第 1、2 轮：现在真能选的词源——本周的词（这周有词单）、错词本（eb：有能用的错词）、词表筛选（老师开着全部词表）。
  //   工具行上的摘要（toolsHTML）和展开后的说明（srcHint）都用这一个判断，不推荐用不了的入口
  const srcAvail = eb => ({ week: cards().length > 0, err: !!eb, wl: wlOn() });
  // 展开后那一句说明：回顾周没有本周词单时，只写现在能用的（错词本 ec、全部词表 wc）；一样都没有就写「现在没有能用的词」（不是回顾周、本周有词时不写）
  function srcHint(eb, ec, wc) {
    const a = srcAvail(eb); if (a.week) return '';
    const s = [a.err ? ec : '', a.wl ? wc : ''].filter(Boolean);
    if (D.week.kind === 'R') return '<div class="small muted srchint">回顾周没有本周词单，' + (s.length ? s.join('，或者') + '。' : '现在没有能用的词。') + '</div>';
    return s.length ? '' : '<div class="small muted srchint">现在没有能用的词。</div>';
  }
  // 「我的」页的入口：选用哪些词（本周的词／错词本；词表里筛的从「全部词表」进去），再点随身听或快刷。
  // 11-28 方案甲：「随身听」「快刷」在工具列表里各占一行，点哪一行就展开这一块（kind＝listen／flash：说明和按钮只写这一样；用哪些词两行共用 LQSRC）
  function lqEntry(kind) {
    if (!has38() || (!lsOn() && !qfOn())) return '';
    const nw = cards().length, ne = (D.errbook || []).filter(c => !c.off).length;   // 第 40 步：停用的词不算
    if (!LQSRC || (LQSRC === 'week' && !nw) || (LQSRC === 'err' && !ne)) LQSRC = nw ? 'week' : ne ? 'err' : null;
    const ex = examOpen(), n = LQSRC === 'week' ? nw : LQSRC === 'err' ? ne : 0, dis = ex || !n ? ' disabled' : '';
    return '<div class="tbox" id="lqbox">' +
      '<div class="small muted">' + (kind === 'listen' ? '随身听：连着播单词和例句的读音，可以边走边听。' : '快刷：一词一屏，点一下翻面，左右滑换词。') + '不算学习记录、不算打卡。</div>' +
      (ex ? '<div class="warnbox">这周的测验开了考还没交卷：先交卷，再用随身听、快刷</div>' : '') +   // 页面知道开了考就停；进随身听、快刷和从别的应用切回来时会再和服务器核对一次
      '<div class="checks lqsrc" role="group" aria-label="用哪些词">' + [['week', '本周的词', nw], ['err', '错词本', ne]].map(([k, nm, c]) => '<button type="button" class="ck" data-lqsrc="' + k + '" aria-pressed="' + (LQSRC === k) + '"' + (c ? '' : ' disabled') + '>' + nm + ' <small>' + c + '</small></button>').join('') +
      (wlOn() ? '<button type="button" class="ck" data-act="words">从全部词表里筛…</button>' : '') + '</div>' +
      srcHint(ne > 0, '可以用错词本', '在全部词表里筛') +   // 复查第 2 轮：和工具行上的摘要用同一个判断，只提现在能用的
      '<div class="lqgo">' + (kind === 'listen' && lsOn() ? '<button type="button" class="btn main" data-lq="listen"' + dis + '>随身听' + (n ? '（' + n + ' 个）' : '') + '</button>' : '') +
      (kind === 'flash' && qfOn() ? '<button type="button" class="btn main" data-lq="flash"' + dis + '>快刷' + (n ? '（' + n + ' 个）' : '') + '</button>' : '') + '</div></div>';
  }
  // 从词表「随身听」「快刷」：按现在的筛选，从第一页起一页一页读（最多 300 个）。总数用这一次读到的第一页的（不用页面上可能还没更新的旧数）；
  // 筛选还在读的时候按钮是灰的；读的时候换了筛选、排序、重新核对（词表又读了一次）、离开了词表页，这一批就作废，不打开
  async function wlLq(kind, btn) {
    if (!WL || tab !== 'words' || lqLoading || WL.busy || !WL.res || WL.res.state !== 'ok') return;
    const bm = lqBlockMsg(kind); if (bm) { toast(bm); return; }
    unlockAudio();
    const args = wlArgs(), my = ++lqSeq, ws = wlSeq, rows = [], seen = new Set();
    lqLoading = true; busy(btn, true); toast('正在读这些词……');
    const stale = () => my !== lqSeq || ws !== wlSeq || tab !== 'words';
    let err = null, bad = null, want = LQMAX;
    for (let off = 0; off < want; off += 100) {
      let r = null;
      try { r = await rpc('stu_info', { act: 'list', a: Object.assign({}, args, { off }) }, { obj: true, timeout: 20000 }); } catch (e) { err = e; break; }
      if (stale()) { if (my === lqSeq) lqLoading = false; return; }
      if (!r || r.state !== 'ok' || !Array.isArray(r.rows)) { bad = r || {}; break; }
      if (off === 0) want = Math.min(num(r.total), LQMAX);   // 这一批的总数：第一页回来时定下
      for (const x of r.rows) if (x && x.id && !seen.has(x.id) && rows.length < want) { seen.add(x.id); rows.push(x); }
      if (r.rows.length < num(r.size, 100)) break;
    }
    if (stale()) { if (my === lqSeq) lqLoading = false; return; }
    lqLoading = false; quiet();
    if (tab !== 'words') return;
    if (err) { busy(btn, false); fail(err); return; }
    if (bad) { WL.res = bad.state ? bad : null; render(); toast(bad.msg || '没读到词表'); return; }   // 开考了、老师关了词表：和词表页一样停
    if (!rows.length) { busy(btn, false); toast('这个筛选现在没有词了'); wlLoad(); return; }
    const list = rows.filter(x => !x.off).map(x => ({ id: x.id, w: x.w, r: x.r, m: x.m, lvl: x.lvl, ex: [], nex: 2, off: !!x.off }));   // 第 40 步：停用的词不带
    if (!list.length) { busy(btn, false); toast('筛出来的词都已经停用了'); return; }
    wlDrop();
    lqOpen(kind, 'wl', list, '词表筛出来的 ' + list.length + ' 个', 'words', 'wl:' + JSON.stringify({ lv: args.lv.slice().sort(), st: args.st.slice().sort(), q: args.q, sort: args.sort }));
  }
  // 结束随身听、快刷：回到进来的那一页（词表要重新核对一次）
  function lqBack() {
    const from = LQ ? LQ.from : 'map';
    lqLeave(); tab = from === 'words' && wlOn() ? 'words' : 'map'; window.scrollTo({ top: 0 });
    if (tab === 'words') { wlInit(); wlRecheck(); return; }
    render(); refreshSide('map');   // 11-28：各题型正确率挪到「测验」页了，回「我的」不再读它；工具展开的那一行（toolOpen）照旧开着
  }

  // ── 第 40 步：打印词单（本周的词、错词本、词表筛出来的）：浏览器打印（app.js 的 printDialog），不改学习记录、不算练过、不打卡。
  // 复查第 1 轮后：学生真的要打印时都和服务器核对（stu_info print：不改学习记录、成绩、词库、周，只会照全站规则更新访问时间；这周开了考还没交卷就不给；本周的词、错词本也用服务器这时给的词）——
  //   别的设备刚开了考，这个旧页面也印不出带答案的默写纸。打印对话框、预览开着时离开这一页又回来、点「打印预览」「打印」时也各核对一次（见 app.js）。
  //   不在学生页首页轮询。数据库还没跑第 40 步（没有 print）时照以前：用学生页已经读到的内容、只看页面知道的开考状态。
  // 词表筛出来的按现在的筛选一页一页读（最多 300 个，和随身听、快刷一样），再一次取 100 个的词性和例句（这两种读取服务器也会核对开考）。停用的词不印（写明几个没印）
  let PRSRC = null, prBusy = false;
  const PRMAX = 300;   // 从词表打印一次最多几个（按现在的排序取前 300 个）
  const prOk = c => !!c && !c.off;
  const prOf = c => ({ id: c.id, w: c.w, r: c.r, p: c.p, m: c.m, ex: Array.isArray(c.ex) ? c.ex : [] });
  const prBlockMsg = () => examOpen() ? '这周的测验开了考还没交卷：先交卷，再打印（和词表一样）' : '';
  const prOld = e => /不认识的操作/.test((e && e.message) || '');   // 数据库还没跑第 40 步
  // 打印前核对（给 printDialog 的 check）：src week／err／wl。核对不过：{ok:false, msg}
  async function prCheck(src) {
    let r;
    try { r = await rpc('stu_info', { act: 'print', a: { src, check: true } }, { obj: true, timeout: 20000 }); }
    catch (e) {
      if (!prOld(e)) throw e;
      if (src !== 'wl') return prBlockMsg() ? { ok: false, msg: prBlockMsg() } : { ok: true };
      r = await rpc('stu_info', { act: 'list', a: { off: 100000 } }, { obj: true, timeout: 20000 });   // 旧数据库：词表的读取照样核对开考、老师关没关词表
    }
    return r && r.state === 'ok' ? { ok: true } : { ok: false, msg: (r && r.msg) || '现在不能打印' };
  }
  // 核对出来开了考（或者老师关了词表）：重新读一次学生页（页面上也写开考了）
  const prBlocked = () => { if (tab === 'map' || tab === 'err') refreshSide(tab); else reload('', true); };
  // src：week 本周的词／err 错词本（全部）／errf 错词本页现在筛出来的
  async function prOpen(src, btn) {
    if (prBusy) return;
    const bm = prBlockMsg(); if (bm) { toast(bm); return; }
    prBusy = true; busy(btn, true);
    const ss = src === 'errf' ? 'err' : src;
    // 复查第 2 轮：错词本页在筛（选了来源或题型）时，点「打印筛出来的」这一刻先记下页面上筛出来的是哪些词；服务器核对回来以后只印这一批里还能印的。
    //   没在筛：照原来整本打印（按服务器这时给的错词本）
    const vis = src === 'errf' && esFiltered() ? D.errbook.filter(esPass) : null;
    let r = null, err = null;
    try { r = await rpc('stu_info', { act: 'print', a: { src: ss } }, { obj: true, timeout: 20000 }); } catch (e) { err = e; }
    prBusy = false; busy(btn, false);
    if (err && !prOld(err)) { fail(err); return; }
    const info = { who: D.me.name, exOk: true, check: () => prCheck(ss), onBlock: prBlocked };
    let ws, off;
    if (r) {
      if (r.state === 'exam' || r.state === 'off') { toast(r.msg || '现在不能打印'); prBlocked(); return; }
      if (r.state !== 'ok') { toast(r.msg || '现在没有可以打印的词'); return; }
      ws = Array.isArray(r.words) ? r.words.map(prOf) : []; off = num(r.off);
      if (src === 'week') info.title = '本周的词（第 ' + num(r.week && r.week.no) + ' 周）';
    } else {   // 旧数据库：用学生页已经读到的
      ws = (src === 'week' ? cards() : D.errbook || []).filter(prOk).map(prOf); off = src === 'week' ? 0 : (D.errbook || []).filter(c => !prOk(c)).length;
      if (src === 'week') info.title = '本周的词（第 ' + D.week.no + ' 周）';
    }
    let gone = 0;
    if (src !== 'week') {
      // 错词本页筛出来的：只印点打印时看得到的那些（服务器多给的、这一批以外的都不印）。
      // 11-28 第二批（第一批复查第 3 轮建议 1）：不能印的数＝点打印时选中的词号－服务器这次给的能印的词号（核对时老师又停用了的也算进去；筛选以外的停用词不算）
      if (vis) { const keep = new Set(vis.map(c => c.id)); ws = ws.filter(x => keep.has(x.id)); gone = keep.size - new Set(ws.map(x => x.id)).size; }
      info.title = '错词本' + (vis ? '（筛出来的 ' + ws.length + ' 个）' : '');
    }
    info.words = ws; info.note = vis ? (gone ? '所选词中有 ' + gone + ' 个当前不能打印' : '') : off ? '已停用的 ' + off + ' 个不印' : '';
    printDialog(info);
  }
  // 「我的」页的入口：选打印哪些词（本周的词／错词本；词表里筛的从「全部词表」进去，筛好点「打印」）
  // 11-28 方案甲：标题在工具行上（「打印词单」），点开这一行才显示这一块
  const prAny = () => cards().length > 0 || (D.errbook || []).some(prOk) || wlOn();
  function prEntry() {
    const nw = cards().length, ne = (D.errbook || []).filter(prOk).length;
    if (!nw && !ne && !wlOn()) return '';
    if (!PRSRC || (PRSRC === 'week' && !nw) || (PRSRC === 'err' && !ne)) PRSRC = nw ? 'week' : ne ? 'err' : null;
    const ex = examOpen(), n = PRSRC === 'week' ? nw : PRSRC === 'err' ? ne : 0;
    return '<div class="tbox" id="prbox">' +
      '<div class="small muted">默写纸（印中文，写法、读音两栏空着）后面自动附答案页；也可以印成日文表。用手机、电脑的浏览器打印（A4 纸）。不算学习记录。</div>' +
      (ex ? '<div class="warnbox">这周的测验开了考还没交卷：先交卷，再打印</div>' : '') +
      '<div class="checks lqsrc" role="group" aria-label="打印哪些词">' + [['week', '本周的词', nw], ['err', '错词本', ne]].map(([k, nm, c]) => '<button type="button" class="ck" data-prsrc="' + k + '" aria-pressed="' + (PRSRC === k) + '"' + (c ? '' : ' disabled') + '>' + nm + ' <small>' + c + '</small></button>').join('') +
      (wlOn() ? '<button type="button" class="ck" data-act="words">从全部词表里筛…</button>' : '') + '</div>' +
      srcHint(ne > 0, '可以打印错词本', '在全部词表里筛好以后点「打印」') +   // 复查第 2 轮：和工具行上的摘要用同一个判断，只提现在能用的
      '<div class="lqgo"><button type="button" class="btn" data-act="prgo"' + (ex || !n ? ' disabled' : '') + '>打印…' + (n ? '（' + n + ' 个）' : '') + '</button></div></div>';
  }
  // 从词表「打印」：按现在的筛选从第一页起读（最多 300 个），再取词性和例句（数据库跑过第 40 步才有这种取法；没有就只印写法、读音、中文）。
  // 和「随身听／快刷这些词」共用同一个批次编号（lqSeq）：读的时候换了筛选、重新核对、离开了词表页，这一批就作废，不弹打印
  async function wlPrint(btn) {
    if (!WL || tab !== 'words' || lqLoading || WL.busy || !WL.res || WL.res.state !== 'ok') return;
    const bm = prBlockMsg(); if (bm) { toast(bm); return; }
    const args = wlArgs(), my = ++lqSeq, ws = wlSeq, rows = [], seen = new Set();
    lqLoading = true; busy(btn, true); toast('正在读这些词……');
    const stale = () => my !== lqSeq || ws !== wlSeq || tab !== 'words';
    const quit = () => { if (my === lqSeq) { lqLoading = false; if (tab === 'words' && !PR) wlPaint(); } };
    let err = null, bad = null, want = PRMAX, exWhy = '';
    for (let off = 0; off < want; off += 100) {
      let r = null;
      try { r = await rpc('stu_info', { act: 'list', a: Object.assign({}, args, { off }) }, { obj: true, timeout: 20000 }); } catch (e) { err = e; break; }
      if (stale()) { quit(); return; }
      if (!r || r.state !== 'ok' || !Array.isArray(r.rows)) { bad = r || {}; break; }
      if (off === 0) want = Math.min(num(r.total), PRMAX);   // 这一批的总数：第一页回来时定下
      for (const x of r.rows) if (x && x.id && !seen.has(x.id) && rows.length < want) { seen.add(x.id); rows.push(x); }
      if (r.rows.length < num(r.size, 100)) break;
    }
    const ids = rows.filter(prOk).map(x => x.id), full = new Map();
    for (let i = 0; i < ids.length && !err && !bad; i += 100) {
      let r = null;
      try { r = await rpc('stu_info', { act: 'cards', a: { ids: ids.slice(i, i + 100) } }, { obj: true, timeout: 20000 }); }
      catch (e) { if (/不认识的操作/.test(e.message)) { exWhy = '数据库更新以后，从词表打印才能带例句和词性。'; break; } err = e; break; }
      if (stale()) { quit(); return; }
      if (!r || r.state !== 'ok' || !Array.isArray(r.cards)) { bad = r || {}; break; }
      for (const c of r.cards) if (c && c.id) full.set(c.id, c);
    }
    if (stale()) { quit(); return; }
    lqLoading = false; quiet();
    if (err) { fail(err); wlPaint(); return; }
    if (bad) { WL.res = bad.state ? bad : null; render(); toast(bad.msg || '没读到词表'); return; }   // 开考了、老师关了词表：和词表页一样停
    wlPaint();
    // 停用的：第一次读的列表里已经停用的＋取词性例句时（第二次读）才停用的（复查第 1 轮建议：按第二次取到的再过滤一遍）
    const offNow = ids.filter(id => full.has(id) && !prOk(full.get(id))).length, off = rows.length - ids.length + offNow;
    const words = rows.filter(x => prOk(x) && (exWhy || (full.has(x.id) && prOk(full.get(x.id))))).map(x => full.has(x.id) ? prOf(full.get(x.id)) : { id: x.id, w: x.w, r: x.r, m: x.m, ex: [] });
    const miss = ids.length - offNow - words.length;   // 读第一页以后老师改了范围：这几个已经不在词表里，不印
    if (!words.length) { toast(rows.length ? '筛出来的词现在没有可以打印的（停用了，或者已经不在你的词表里）' : '这个筛选现在没有词了'); return; }
    const desc = [args.lv.length ? LV.filter(l => args.lv.includes(l)).join('、') : '', args.st.length ? WST.filter(([k]) => args.st.includes(k)).map(([, n]) => n).join('、') : '', args.q ? '搜「' + args.q + '」' : ''].filter(Boolean).join(' · ');
    printDialog({ title: '词表' + (desc ? '（' + desc + '）' : '（全部）'), who: D.me.name, words, exOk: !exWhy, exWhy, check: () => prCheck('wl'), onBlock: () => { if (tab === 'words') wlRecheck(); },
      note: [off ? '已停用的 ' + off + ' 个不印' : '', miss ? miss + ' 个刚刚不在你的词表里了，没印' : ''].filter(Boolean).join('；') });
  }

  // ── 错词本 ──
  let errCompact = false;
  // 摘要那一行：一共几个、筛出来几个；紧凑／完整切换；打印（筛出来的；停用的不印）。list＝按现在的筛选筛出来的（和下面的卡、打印同一份）
  //   复查第 2 轮：有没有在筛按「选了来源或题型」判断（esFiltered），不拿个数比；取消过已经不存在的筛选项时，后面写「筛选已更新」
  const errTop = list => '<div class="row errtop"><span class="muted">一共 ' + D.errbook.length + ' 个' + (esFiltered() ? '，筛出来 ' + list.length + ' 个' : '') + '，最近一周错的排在前面。' +
    (esGone.length ? '<span class="esgone">筛选已更新：「' + esc([...new Set(esGone)].join('」「')) + '」现在没有词了，已经取消。</span>' : '') + '</span>' +
    '<span class="copyrow"><button type="button" class="gbtn" data-act="errview" aria-pressed="' + errCompact + '">' + (errCompact ? '完整卡片' : '紧凑列表') + '</button>' +
    (list.some(prOk) ? '<button type="button" class="gbtn" data-act="prerr">打印' + (esFiltered() ? '筛出来的' : '') + '</button>' : '') + '</span></div>';   // 第 40 步：打印（停用的不印）
  function errHTML() {
    if (!D.errbook.length) return '<div class="box"><h2>错词本是空的</h2><div class="muted">测验答错的词会放到这里。</div></div>';
    esPrune();   // 复查第 2 轮：错词本换了（另一台设备记了错词、老师停用了词）也先取消已经不存在的筛选项
    let h = has37() ? esFilter() : '';
    const list = D.errbook.filter(esPass), pf = uiPref();   // 12-04（§4.6）：错词本也用新背面、同一份偏好
    h += errTop(list);
    // 每张卡记下词号（data-eid）：「错在哪」晚到时用来核对看得到的卡是不是正好筛出来的这些（见 esPaint）
    return h + list.map(c => '<div class="card' + (errCompact ? ' err-compact' : '') + '" data-eid="' + esc(c.id) + '">' + cardBack(c, { v2: true, relOpen: pf.relOpen, slow: pf.slow, noEx: !!c.off, chip: (c.lvl ? '<span class="chip" data-lv="' + esc(c.lvl) + '">' + esc(c.lvl) + '</span> ' : '') + '<span class="chip warn">错过 ' + num(c.wrong) + ' 次</span>' + (c.st === 'correct' ? ' <span class="chip ok">后来答对了</span>' : '') + (c.pok ? ' <span class="chip ok">练习答对过</span>' : '') + (c.off ? ' <span class="chip">已停用</span>' : '') }).replace('</div>', '</div>' + esLine(c)) + '</div>').join('');   // 错在哪：放在词的下面一行
  }

  // ── 拼图地图 ──
  const BADGES = [
    ['streak', 3, '连续 3 天'], ['streak', 7, '连续 7 天'], ['streak', 30, '连续 30 天'], ['streak', 100, '连续 100 天'],
    ['learned', 100, '学过 100 个'], ['learned', 500, '学过 500 个'], ['learned', 1000, '学过 1000 个'], ['learned', 3000, '学过 3000 个'],
    ['correct', 100, '答对 100 个'], ['correct', 700, '答对 700 个'], ['passed', 1, '第一次及格'], ['passed', 10, '及格 10 次'],
  ];
  // ── 我的学法：现在的方案、别的方案、申请换方案（老师审批） ──
  function planHTML() {
    const mp = D.myplan; if (!mp) return '';
    const rq = D.req, pend = !!rq && rq.status === 'pending', others = (D.plans || []).filter(x => x.key !== mp.key);
    let h = '<div class="box" id="myplan"><h2>我的学法</h2><div><b>' + esc(mp.name) + '</b>：' + esc(lvText(mp.lv, { weekly: num(mp.weekly) })) + '</div>' +
      '<div class="small muted">下一张新生成的周词单起按这个（已经发的这一周照旧）。</div>' + adjHTML();
    const curP = (D.plans || []).find(x => x.key === mp.key);   // 老师单独调过、而且实际学法和方案本来的说法不一样时才提（逐级时单独的比例用不上，不提）
    if (mp.own && (!curP || lvText(curP.lv) !== lvText(mp.lv))) h += '<div class="small muted">老师给你单独调过学法，以老师调的为准' + (curP ? '（方案「' + esc(mp.name) + '」本来是：' + esc(lvText(curP.lv)) + '）' : '') + '。</div>';
    if (rq && pend) h += '<div class="note">已申请换成「<b>' + esc(rq.tname) + '</b>」，等老师审批。' + (rq.reason ? '理由：' + esc(rq.reason) : '') + ' <button type="button" class="gbtn" data-act="pcancel">撤回申请</button></div>';
    else if (rq && rq.status === 'approved') h += '<div class="note pok">老师已同意，从下一张新的周词单起换成「<b>' + esc(rq.tname) + '</b>」。' + (rq.note ? '老师说：' + esc(rq.note) : '') + ' <button type="button" class="gbtn" data-act="pseen">知道了</button></div>';
    else if (rq && rq.status === 'rejected') h += '<div class="note pno">老师没有同意换成「<b>' + esc(rq.tname) + '</b>」。' + (rq.note ? '老师说：' + esc(rq.note) : '') + ' <button type="button" class="gbtn" data-act="pseen">知道了</button></div>';
    if (others.length) {
      h += '<div class="lab muted">别的学法</div><div class="list">' + others.map(x => '<div class="it"><div class="main"><div class="nm">' + esc(x.name) + '</div><div class="sub">' + esc(lvText(x.mine || x.lv)) + '</div>' + ownNote(x) + '</div>' +
        '<button type="button" class="gbtn" data-preq="' + esc(x.key) + '"' + (pend ? ' disabled' : '') + '>申请换成这个</button></div>').join('') + '</div>' +
        '<div class="small muted">' + (pend ? '先撤回现在的申请，才能申请别的。' : '申请后由老师审批；同意了从下一张新的周词单起换，已经发的这一周照旧。') + '</div>';
    }
    return h + '</div>';
  }
  // 老师调过新词量：第几周调成多少、哪一周恢复（或者从哪一周起每周多少）
  function adjHTML() {
    const a = D.adj; if (!a) return '';
    const per = x => x && x.rule === 'B' ? '每周总数 ' + num(x.total) + ' 个' : '每周新词 ' + num(x && x.new) + ' 个';
    let t = '';
    if (a.cut) t = '老师已将第 ' + num(a.cut.no) + ' 周（' + md(a.cut.start) + ' 开始）新词调整为 ' + num(a.cut.n) + ' 个' + (num(a.cut.n) === 0 ? '（这一周暂停新词）' : '') +
      (a.cut.then_no ? '，第 ' + num(a.cut.then_no) + ' 周' + (a.long ? '起' : '恢复') + per(a.cut.then) : '') + '。第 ' + num(a.cut.no) + ' 周照常带上之前的全部错词';
    else if (a.long) {
      const pw = a.long.rule === 'B' ? '每周总数 ' + num(a.long.n) + ' 个' : '每周新词 ' + num(a.long.n) + ' 个';
      t = (a.long.from_no ? '老师已将新词调整为从第 ' + num(a.long.from_no) + ' 周起' + pw : '老师给你单独设了' + pw) +
        (a.long.rule === 'B' ? '（总数不变：错词先占位，多出的错词往后排）' : '。上周的错词照常全部带上');
    }
    return t ? '<div class="note adjn">' + t + '。</div>' : '';
  }
  // 申请换方案：可以写一句理由（不写也行，最多 100 字）
  function reqModal(pk) {
    const x = (D.plans || []).find(y => y.key === pk); if (!x) return;
    const m = modal('<h2>申请换成「' + esc(x.name) + '」</h2><div class="muted">换过去后：' + esc(lvText(x.mine || x.lv)) + '</div>' + ownNote(x) +
      '<form class="form" id="rqf"><label>想换的理由（可以不写，最多 100 字）<textarea id="rqr" rows="3" maxlength="100"></textarea></label>' +
      '<div class="row"><button type="button" class="btn" data-close>取消</button><button class="btn main" id="rqs">提交申请</button></div></form>');
    m.querySelector('#rqf').addEventListener('submit', async e => {
      e.preventDefault(); const b = m.querySelector('#rqs'); if (b.disabled) return; busy(b, true);
      let r; try { r = await rpc('stu_plan_request', { act: 'apply', pk, reason: m.querySelector('#rqr').value.trim() }, { obj: true }); }
      catch (er) { fail(er); busy(b, false); if (/已经有一个|现在用的方案|找不到这个方案/.test(er.message)) { m.close(); refreshSide('map'); } return; }
      D.req = r.req || null; m.close(); toast('已申请，等老师审批'); if (tab === 'map') render();
    });
  }
  // 撤回申请 / 关掉老师处理结果的提示：都带上页面上这一条的编号（不会撤回、关掉别的那条）。
  // 这一条的状态已经变了（老师刚处理完、已经撤回过、上次回复丢了）：服务器什么都不改，按它说的现在的样子显示
  async function planAct(btn, want) {
    const rq = D.req; if (!rq) return;
    busy(btn, true);
    let r; try { r = await rpc('stu_plan_request', { act: want, rid: rq.id }, { obj: true }); }
    catch (er) { fail(er); busy(btn, false); refreshSide('map'); return; }
    const w = r.was || {};
    if (r.act === 'cancelled' || (want === 'cancel' && w.status === 'cancelled')) toast('已撤回申请');
    else if (want === 'cancel' && w.status === 'approved') toast('老师刚刚已经同意了：从下一张新的周词单起换成「' + w.tname + '」');
    else if (want === 'cancel' && w.status === 'rejected') toast('老师刚刚已经处理了：没有同意' + (w.note ? '（' + w.note + '）' : ''));
    D.req = r.req || null;
    if (want === 'cancel' && w.status === 'approved') { refreshSide('map'); return; }   // 方案刚换了：重新读取一次
    if (tab === 'map') render();
  }
  // ── 第 41 步：「我的」页的专属链接：现在的专属文字、复制链接、改专属链接（数据库还没升级到第 41 步时不显示：学生页读取的 ex 里没有 stuOn） ──
  const has41 = () => !!(D && D.ex && typeof D.ex === 'object' && 'stuOn' in D.ex);
  function keyHTML() {
    if (!has41()) return '';
    const rnd = /^[0-9a-f]{64}$/.test(KEY);
    return '<div class="box" id="mykey"><h2>我的专属链接</h2>' +
      '<div class="kcur"><span class="muted">专属文字</span><b>' + (rnd ? '老师发的随机文字' : esc(KEY)) + '</b></div><div class="klink">' + esc(location.origin + '/' + KEY) + '</div>' +
      '<div class="row kbtns"><button type="button" class="gbtn" data-act="kcopy">复制链接</button><button type="button" class="gbtn" data-act="rekey">改专属链接</button></div>' +
      '<div class="small muted">谁知道这个链接谁就能进你的页面，不要发到群里。' + (rnd ? '可以改成自己好记的文字。' : '') + '</div></div>';
  }
  // 改专属链接：输新文字（规则提示和注册时一样，不实时查重）→ 确认 → 改好就整页换到新链接（旧的马上打不开）。
  // 第 2 版：带操作编号。rkPend＝网络断了、不知道改好了没有的那一次 {op, nk, v}：输入框锁住，按钮变「再试一次」，用同一个编号再发（不会改两次、不会多算次数）；
  //   这时不叫学生去首页，旧页面（旧入口）先留着；关了窗再打开也接着用这一次。确认是这一次改成功了才进新链接
  // 第 3 版：rkPend 在第一次发请求之前就记下（也存进这个标签页的 sessionStorage：刷新后旧链接还能打开，就在学生页这里接着核对；打不开了，在首页核对）；
  //   rkBusy＝正在发：这时关掉窗再打开，显示「正在改……」、输入框锁住，不能换文字另发；rkUI＝开着的那个窗（发完了按结果更新它；窗关着就用黑色提示说）
  let rkPend = null, rkBusy = false, rkUI = null;
  const RK_UNSURE = '网络不太稳定（或者服务器正忙），没收到回复，不知道改好了没有。这个页面先别关；请稍后点「再试一次」（还是这一次，不会重复改，也不多算次数）';
  // 按现在的状态画「改专属链接」窗：在途＝锁住、按钮转圈；没确认＝锁住、「再试一次」；都没有＝放开
  function rkPaint(msg, bad) {
    const u = rkUI; if (!u || !u.m.isConnected) return false;
    if (rkPend) { u.inp.value = rkPend.nk; u.paint(); }
    u.inp.readOnly = !!rkPend; busy(u.b, rkBusy);
    u.b.textContent = rkPend && !rkBusy ? '再试一次' : '改好了';
    if (msg !== undefined) u.say(msg, bad);
    return true;
  }
  async function rkSend(P, how) {
    if (rkBusy) return;
    if (!pendFresh(P)) {   // 第 5 版：手动「再试一次」也看 2 天期限（按第一次发出的时间）：过了就不再重发旧操作
      rkPend = null; pendDel('rk', P);
      if (!rkPaint(PEND_OLD.rk, true)) toast(PEND_OLD.rk, 6000);   // 窗开着：写在窗里（输入框放开）；关着：黑色提示
      return;
    }
    rkPend = P; pendPut('rk', P); rkBusy = true;
    rkPaint(how === 'check' ? '上次改专属链接没收到回复，正在核对……' : how ? '正在重试……' : '正在改……', false);
    const x = await sendOp('stu_reg', { act: 'rekey', a: { k: P.k, nk: P.nk, op: P.op } });
    rkBusy = false;
    if (x.unsure) { if (!rkPaint(RK_UNSURE, true)) toast('改专属链接：网络不太稳定，还不知道改好了没有。请在「我的」→「改专属链接」点「再试一次」', 6000); return; }
    rkPend = null; pendDel('rk', P);   // 第 4 版：只清这把旧钥匙的这一笔
    const r = x.e ? null : x.r;
    if (r && r.ok && r.key) { if (!rkPaint('改好了，正在打开新链接……', false)) toast('专属链接已经改好了，正在打开新链接……'); location.replace('/' + encodeURIComponent(r.key)); return; }
    const t = x.e ? x.e.message : r.msg || '没成功，请再试一次';
    if (!rkPaint(t, true)) { toast((how === 'check' ? '上次改专属链接没有改成：' : '改专属链接没成功：') + t, 6000); return; }
    if (r && (r.state === 'notfound' || r.state === 'inactive')) { rkUI.m.querySelector('#rkm').insertAdjacentHTML('beforeend', ' <a href="/">去首页</a>'); }
  }
  // 学生页打开时：这个标签页里有这把钥匙没确认的改文字（刷新前两次都没收到回复）：用原编号、原内容核对一次
  // 第 4 版：先清掉已经落地的（以这把钥匙为目标的注册、改文字待办：已经用它进来了）；待办按旧钥匙分开存，只取这把钥匙的那一笔
  function rkResume() {
    pendLanded(KEY);
    const P = pendGet('rk', KEY);
    if (P) rkSend(P, 'check');
  }
  function rekeyModal() {
    const nm = (D.me && D.me.name) || '';
    const m = modal('<h2>改专属链接</h2><form class="form" id="rkf" novalidate><label for="rkk">新的专属文字</label><input id="rkk" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false">' +
      '<small class="khint">像密码一样，别用自己的名字；推荐字母＋数字，发微信不容易断开；汉字、假名也可以</small>' +
      '<ul class="krules" id="rkr" aria-label="专属文字的规则"></ul><div class="kprev" id="rkp"></div><div class="hmsg" id="rkm" role="status"></div>' +
      '<div class="row"><button type="button" class="btn" data-close>取消</button><button class="btn main" id="rks">改好了</button></div>' +
      '<div class="small muted">每天最多改 5 次。改了以后，旧链接和以前的收藏马上打不开。</div></form>');
    const inp = m.querySelector('#rkk'), b = m.querySelector('#rks'), say = (t, bad) => { const el = m.querySelector('#rkm'); el.textContent = t || ''; el.classList.toggle('bad', !!bad); };
    const paint = () => keyHint(m.querySelector('#rkr'), m.querySelector('#rkp'), inp.value, nm);
    rkUI = { m, inp, b, say, paint };
    inp.addEventListener('input', () => { say(''); paint(); }); paint();   // 改了输入：上一次的提示收起来
    if (rkBusy) rkPaint('正在改……', false);                                // 上一次还在发：锁住，不能换文字另发
    else if (rkPend) rkPaint(RK_UNSURE, true);                             // 上一次还没确认：接着用那一次
    m.querySelector('#rkf').addEventListener('submit', async e => {
      e.preventDefault();
      if (b.disabled || rkBusy) return;
      if (rkPend) { rkSend(rkPend, true); return; }
      const r0 = paint();
      if (r0.v && r0.v === KEY) { say('现在用的就是这个', true); return; }
      if (r0.bad) { say(r0.bad, true); inp.focus(); return; }
      const v = await ask('确定改专属链接？', '改完以后，旧链接和以前的收藏马上打不开；新链接：<br><b>' + esc(location.origin + '/' + r0.v) + '</b><br>打开新页面后，在微信右上角 ⋯ 重新点一次「收藏」。', [['no', '先不改'], ['yes', '确定改', true]], { escOk: true });
      if (v !== 'yes' || !m.isConnected || rkBusy || rkPend) return;
      rkSend({ op: opId(), k: KEY, nk: inp.value, v: r0.v, at: Date.now() });   // 第 5 版：记下第一次发出的时间（2 天期限按它算）
    });
  }

  // 候选方案：上面写的是换过去后这个学生实际的学法（默认＋方案＋他自己单独的设置）；老师给他单独调过、和方案本来的说法不一样时，写明方案本来是什么
  const ownNote = x => x.mine && lvText(x.mine) !== lvText(x.lv) ? '<div class="sub ownl">老师给你单独调过学法，上面是换过去后你实际的学法；这个方案本来是：' + esc(lvText(x.lv)) + '</div>' : '';

  const FUJI_STAGE = { N5: '第一阶 · 河口湖山麓', N4: '第二阶 · 浅间鸟居', N3: '第三阶 · 云海五合目', N2: '第四阶 · 星野八合目', N1: '第五阶 · 富士雪顶' };
  // ── 「我的」（原「进度」）页 ──
  // 11-28 方案甲：顺序＝三个大数 → 工具（一行一个，点一行在下面展开原来那块：全部词表／随身听／快刷／打印词单）→ 最近 30 天 → 成就 → 我的学法 → 我的专属链接 → 富士山五阶（12-01：同班同学那张卡去掉了）。
  // toolOpen：展开着的那一行（一次只开一行；只记在这一页里，重画、从随身听／快刷／词表回来都照旧开着）。
  // fujiOpen：富士山哪一档的词格展开着（学生自己点过的记在这一页里；没点过的：正在学的那一档——第一个要学、还没全亮的档——默认展开）
  let toolOpen = null;
  const fujiOpen = new Map();
  const TICON = {
    wl: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="17.5" r="1.1" fill="currentColor" stroke="none"/>',
    ls: '<path d="M4 15.5v-3.5a8 8 0 0 1 16 0v3.5"/><rect x="3.5" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16" y="14" width="4.5" height="6.5" rx="1.8"/>',
    qf: '<rect x="7" y="3.5" width="12" height="16" rx="2.5"/><path d="M4.5 7v10.5a3 3 0 0 0 3 3h7"/>',
    pr: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><rect x="7" y="14" width="10" height="6.5" rx="1"/>',
  };
  function toolsHTML() {
    // 复查第 1 轮：行上只写现在真能选的词源（回顾周没有本周词单、错词本空着、老师关了全部词表时就不写那一样）；考试锁的提示照旧
    const lock = examOpen() ? ' · 测验开了考还没交卷，先交卷' : '';
    const pick = eb => { const a = srcAvail(eb), s = [a.week ? '本周的词' : '', a.err ? '错词本' : '', a.wl ? '词表筛选' : ''].filter(Boolean); return s.length ? ' · 先选：' + s.join(' / ') : ' · 现在没有能用的词'; };
    const rows = [];
    if (wlOn()) rows.push(['wl', '全部词表', '筛选、搜索、遮住读音或中文自测' + lock]);
    if (lsOn()) rows.push(['ls', '随身听', '连着播单词和例句' + pick((D.errbook || []).some(c => !c.off)) + lock]);
    if (qfOn()) rows.push(['qf', '快刷', '一词一屏，左右滑' + pick((D.errbook || []).some(c => !c.off)) + lock]);
    if (prAny()) rows.push(['pr', '打印词单', '默写纸＋答案页，也能印日文表' + pick((D.errbook || []).some(prOk)) + lock]);
    if (!rows.length) return '';
    if (!rows.some(([k]) => k === toolOpen)) toolOpen = null;   // 展开着的那一样关掉了（老师关了随身听等）：收起
    return '<div class="sech"><span>工具</span><small>都不算学习记录、不算打卡</small></div><div class="grp tools">' + rows.map(([k, nm, sub]) => {
      const on = toolOpen === k, body = on ? (k === 'wl' ? wlEntry() : k === 'pr' ? prEntry() : lqEntry(k === 'ls' ? 'listen' : 'flash')) : '';
      return '<div class="tool' + (on ? ' open' : '') + '"><button type="button" class="trow" data-tool="' + k + '" aria-expanded="' + on + '"><span class="tic tic-' + k + '" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' + TICON[k] + '</svg></span>' +
        '<span class="tt"><b>' + nm + '</b><span>' + sub + '</span></span><span class="chev" aria-hidden="true"></span></button>' + body + '</div>';
    }).join('') + '</div>';
  }
  function mapHTML() {
    const c = D.cfg, si = LV.indexOf(c.start), s = D.stats || { streak: 0, learned: 0, correct: 0, passed: 0, days: 0, last30: [] };
    // 12-01（A12）：「逐级」时起点以前的档＝已掌握（不用学，整档点亮）；「只学某几档」时没选的档只是不在学习范围——不写「已掌握」、不点亮，照实际学过的显示
    //   （以前两种都写「已掌握」：只学 N5 的入门学生会看到 N4～N1 全是「已掌握」）
    const skipped = l => c.mode === 'step' ? LV.indexOf(l) < si : false;
    const outR = l => c.mode === 'only' && !(c.only || []).includes(l);
    let h = '<div class="grp stats3"><div><b class="co">' + num(s.streak) + ' 天</b><span>连续打卡</span></div><div><b class="ca">' + num(s.learned) + '</b><span>学过的词（累计）</span></div><div><b class="cg">' + num(s.correct) + '</b><span>现在全亮的词</span></div></div>';
    h += toolsHTML();   // 第 37、38、40 步：全部词表、随身听、快刷、打印词单
    const on = new Set(s.last30 || []);
    let cal = ''; for (let i = 29; i >= 0; i--) { const k = addDays(D.week.today, -i), [, mm, dd] = k.split('-'); cal += '<i class="' + (on.has(k) ? 'f' : '') + (i === 0 ? ' t' : '') + '" title="' + (+mm) + '月' + (+dd) + '日"></i>'; }
    h += '<div class="sech"><span>最近 30 天</span><small>学过卡、复习过或考过试就亮</small></div><div class="grp calg"><div class="cal">' + cal + '</div><div class="calf"><span>' + md(addDays(D.week.today, -29)) + '</span><span>今天</span></div></div>';
    h += '<div class="sech"><span>成就</span></div><div class="grp badges">' + BADGES.map(([k, n, name]) => '<span class="badge' + ((k === 'streak' ? Math.max(num(s.streak), num(s.best)) : num(s[k])) >= n ? ' got' : '') + '">' + name + '</span>').join('') + '</div>';
    h += planHTML();
    h += keyHTML();   // 第 41 步：我的专属链接（复制、改专属链接）
    // 12-01（全面检查 B3）：学生端不再显示同班同学（名字、打卡、连续天数、本周练过几个都不给学生看；数据库第 42 步起也不再发）。老师端的班级照旧
    // 富士山五阶：每档一行（贴纸、第几阶、全亮／半亮／共几个、进度条），点一行看这一档的全部词格
    const cur = LV.find(l => { const m = D.map[l]; return m && !skipped(l) && !outR(l) && new Set(m.full).size < num(m.total); }) || LV.find(l => D.map[l]);
    h += '<div class="sech"><span>富士山五阶词库</span><small>从 N5 山麓到 N1 雪顶，学过的词先半亮，测验答对了全亮</small></div><div class="grp fujis">';
    for (const l of LV) {
      const m = D.map[l], stg = FUJI_STAGE[l] || '';
      if (!m) { h += '<div class="fuji-box" data-stage="' + esc(stg) + '"><div class="fl1"><span class="chip" data-lv="' + l + '">' + l + '</span><b>' + esc(stg) + '</b><small>还没有放进词库</small></div></div>'; continue; }
      const half = new Set(m.half), full = new Set(m.full), sk = skipped(l), tot = Math.max(1, num(m.total));
      const pf = sk ? 100 : (full.size * 100 / tot).toFixed(1), ph = sk ? 0 : (half.size * 100 / tot).toFixed(1);
      const op = fujiOpen.has(l) ? fujiOpen.get(l) : l === cur;
      let cells = ''; if (op) for (let i = 1; i <= m.total; i++) cells += '<i' + (full.has(i) ? ' class="f"' : half.has(i) ? ' class="h"' : '') + '></i>';
      h += '<div class="fuji-box' + (op ? ' open' : '') + (outR(l) ? ' out' : '') + '" data-stage="' + esc(stg) + '"><button type="button" class="fl1" data-fuji="' + l + '" aria-expanded="' + op + '"><span class="chip" data-lv="' + l + '">' + l + '</span><b>' + esc(stg) + '</b><small>' + (sk ? '已掌握（不用学）' : outR(l) ? '不在你的学习范围' + (full.size + half.size ? ' · 全亮 ' + full.size + ' · 半亮 ' + half.size : '') : '全亮 ' + full.size + ' · 半亮 ' + half.size + ' · 共 ' + num(m.total)) + '</small><span class="chev" aria-hidden="true"></span></button>' +
        '<div class="lv-bar" aria-hidden="true"><i class="bf" style="width:' + pf + '%"></i><i class="bh" style="width:' + ph + '%"></i></div>' +
        (op ? '<div class="map' + (sk ? ' done' : '') + '" aria-label="' + l + ' 共 ' + num(m.total) + ' 个词，全亮 ' + full.size + ' 个">' + cells + '</div>' : '') + '</div>';
    }
    return h + '</div>';
  }

  document.addEventListener('click', async e => {
    if (!D || $('app').dataset.role === 'adm') return;
    // 12-04（§4.3、§4.4）：卡片背面的两个偏好——放在「弹窗里的不管」之前（全部词表的看卡弹窗里也能用）
    //   同汉字的词：就在这一次点击里算出点了以后要变成的状态（浏览器这时还没开合）存下（保留 slow），不拦，浏览器照常原生开合；键盘激活 summary 也走这里
    const rs0 = e.target.closest && e.target.closest('details.relbox > summary');
    if (rs0) { sput(K_UI, Object.assign({}, sget(K_UI) || {}, { rel: !rs0.parentElement.open })); return; }
    //   慢速开关：只改 slow（保留 rel）；不重画，页面上（含弹窗）所有例句喇叭、连播按钮一起改速度，从下一次播放起生效（正在播的不重启）
    const xs0 = e.target.closest && e.target.closest('[data-exslow]');
    if (xs0) {
      const cur = sget(K_UI) || {}, on = !(cur.slow === true);
      sput(K_UI, Object.assign({}, cur, { slow: on }));
      document.querySelectorAll('.exslow').forEach(b => b.setAttribute('aria-pressed', String(on)));
      document.querySelectorAll('.exg2 [data-audio], .exg2 [data-seq]').forEach(b => { if (on) b.dataset.spd = String(SLOW); else delete b.dataset.spd; });
      return;
    }
    if (e.target.closest('.modal')) return;
    const t = e.target;
    // 拓展例句：只显示，不评分、不打卡、不翻卡。上面两个按钮＝看这一类（已经有了就直接切过去）；句子下面的「换一句」＝再要一句
    const xk = t.closest('[data-exk]'); if (xk) { if (!xk.disabled) exGen(xk.dataset.wid, xk.dataset.exk, KEY, !!xk.closest('.xs')); return; }
    const xr = t.closest('[data-exrep]'); if (xr) { exReport(xr.dataset.exrep); return; }
    // 11-28 第二批：今天页、专心模式新加的几个动作（接着…、开始、重新取卡、只练…、三个数、×）也等评分存好；选词只认本周全部词的格子（.wc）
    if (saving && t.closest('[data-tab],[data-act="all"],[data-act="rev"],[data-act="back"],[data-act="more"],[data-act="list"],[data-act="unlist"],[data-act="round"],[data-act="go"],[data-act="show"],[data-act="rrefetch"],[data-act="pgroup"],[data-act="trio"],[data-act="fx"],.wc[data-wid]')) { toast('正在保存，等一下'); return; }
    const po = t.closest('[data-opt]'); if (po && PR) { if (!po.disabled) pAnswer(+po.dataset.opt); return; }
    const tb = t.closest('[data-tab]'); if (tb) {
      if (submitting) { toast('正在交卷，等一下'); return; }
      prStop();                                    // 换页签：结束练习（每题的对错已经记下了；还没回来的出题回复作废）
      if (T && tb.dataset.tab !== 'test' && !(await leaveQuiz())) return;
      dropRound();
      if (tab === 'words') wlDrop();                // 离开词表页：还没回来的读取作废（回来再读）
      if (tab === 'listen' || tab === 'flash') lqLeave();   // 第 38 步：离开随身听、快刷：停播、记下快刷刷到哪里
      tab = tb.dataset.tab; listView = false; cardView = false; nStop = null; window.scrollTo({ top: 0 });   // 11-28 第二批：点任何页签（含「今天」）都回到今天页，学习状态照旧留在内存里；12-04：停顿页不留
      if (tab === 'err') esGone = [];   // 复查第 2 轮：「筛选已更新」只说这一次进来以后取消掉的
      const optGo = tab === 'test' && !T && optWait();
      if (optGo) optSync();   // 12-03（第 3 版）：先把核对发出去再画页面（画的时候已经「在路上」，灰按钮旁边不出「重新读取」）
      render();
      if (tab === 'map' || tab === 'err') refreshSide(tab);
      else if (optGo) { /* 上面已经发出去了 */ }   // 12-03（决定 1）：范围选项可能过期（刚学了词、刚交卷……）：重读，读到以前新开卷的按钮写「正在核对……」
      else if (tab === 'test' && !T && (D.tests || []).some(tWait)) refreshSide(tab);   // 12-02：刚学了追加的词：重取范围选项和题数   // 第 3 版（A5）：刚学出新词、有一场的题数还是「0 题」：重取一次再决定写不写「不用考」
      if (tyHere() && !tyBusy) tyLoad();            // 第 37 步：各题型正确率；11-28 起进「测验」页读一次（原来是进「进度」页；等待开课、正在考时不读；上面 render 刚发出第一次读取的不再重复读）
      if (tab === 'err') esLoad();                  // 第 37 步：进错词本读一次错在哪
      if (tab === 'drill') dLoad();                 // 每次进刷题页读一次（各范围的词数会变）
      return;
    }
    // ── 第 37 步：全部词表（筛选一变就重新读第一页；后发的才算数）、题型表现、错词来源筛选 ──
    const wlv = t.closest('[data-wlv],[data-wst]'); if (wlv) {
      if (!WL || tab !== 'words') return;
      const [set, v] = wlv.dataset.wlv ? [WL.lv, wlv.dataset.wlv] : [WL.st, wlv.dataset.wst];
      if (set.has(v)) set.delete(v); else set.add(v);
      WL.off = 0; wlLoad(); return;
    }
    const wso = t.closest('[data-wsort]'); if (wso) { if (WL && tab === 'words' && WL.sort !== wso.dataset.wsort) { WL.sort = wso.dataset.wsort; WL.off = 0; wlLoad(); } return; }
    const wm = t.closest('[data-wm]'); if (wm) {   // 遮住：开关只管这一样，点开过的这一样重新遮上；切换筛选、翻页时开关不变
      if (!WL || tab !== 'words') return;
      const k = wm.dataset.wm; WL.mask[k] = !WL.mask[k];
      for (const x of [...WL.open]) if (x.endsWith('|' + k)) WL.open.delete(x);
      try { localStorage.setItem(WMK, JSON.stringify(WL.mask)); } catch (er) {}
      wlPaint(); return;
    }
    const wrv = t.closest('[data-wrev]'); if (wrv) { if (WL) { const k = wrv.dataset.wrev; if (WL.open.has(k)) WL.open.delete(k); else WL.open.add(k); wlPaint(); } return; }
    const wpg = t.closest('[data-wpg]'); if (wpg) { if (WL && !wpg.disabled && !WL.busy) { WL.off = num(wpg.dataset.wpg); wlLoad(); const el = $('wlres'); if (el) el.scrollIntoView({ block: 'start' }); } return; }
    const wcd = t.closest('[data-wcard]'); if (wcd) { if (tab === 'words') wlCard(wcd.dataset.wcard); return; }
    // 11-28 方案甲：「我的」页的工具行（点一下展开、再点收起；一次只开一行）、富士山每一档（点一下看词格）。只是换显示，不读东西
    const tl = t.closest('[data-tool]'); if (tl) { if (tab === 'map') { toolOpen = toolOpen === tl.dataset.tool ? null : tl.dataset.tool; render(); const b = document.querySelector('[data-tool="' + tl.dataset.tool + '"]'); if (b) try { b.focus({ preventScroll: true }); } catch (er) {} } return; }
    const fj = t.closest('[data-fuji]'); if (fj) { if (tab === 'map') { const l = fj.dataset.fuji; fujiOpen.set(l, fj.getAttribute('aria-expanded') !== 'true'); render(); const b = document.querySelector('[data-fuji="' + l + '"]'); if (b) try { b.focus({ preventScroll: true }); } catch (er) {} } return; }
    const tya = t.closest('[data-tyall]'); if (tya) { tyAll = tya.dataset.tyall === '1'; tyPaint(); return; }
    const esb = t.closest('[data-esrc],[data-est]'); if (esb) {
      esGone = [];   // 学生自己又选了：「筛选已更新」那句不用再写
      const [set, v] = esb.dataset.esrc ? [ESF.src, esb.dataset.esrc] : [ESF.t, esb.dataset.est];
      if (set.has(v)) set.delete(v); else set.add(v);
      render(); return;
    }
    if (t.closest('#front')) { flip(); return; }
    const r = t.closest('[data-rate]'); if (r) { rate(r.dataset.rate); return; }
    const o = t.closest('[data-opt]'); if (o && T) { if (!o.disabled) pick(+o.dataset.opt); return; }
    const wc = t.closest('.wc[data-wid]'); if (wc) { jumpTo(wc.dataset.wid); return; }   // 11-28 第二批：只认本周全部词的格子（手机列表、电脑右栏都是 .wc）
    const pq = t.closest('[data-preq]'); if (pq) { if (!pq.disabled) reqModal(pq.dataset.preq); return; }
    // ── 第 38 步：随身听、快刷 ──
    const lqs = t.closest('[data-lqsrc]'); if (lqs) { if (!lqs.disabled && tab === 'map') { LQSRC = lqs.dataset.lqsrc; render(); } return; }
    const lqg = t.closest('[data-lq]'); if (lqg) { if (!lqg.disabled && tab === 'map' && !T && LQSRC) { unlockAudio(); const k = lqg.dataset.lq; lqOpen(k, LQSRC, lqWords(LQSRC), LQSRC === 'week' ? '本周的词' : '错词本', 'map', LQSRC === 'week' ? 'week:' + D.week.id : 'err'); } return; }
    const wq = t.closest('[data-wlq]'); if (wq) { if (!wq.disabled && tab === 'words') wlLq(wq.dataset.wlq, wq); return; }
    const prs = t.closest('[data-prsrc]'); if (prs) { if (!prs.disabled && tab === 'map') { PRSRC = prs.dataset.prsrc; render(); } return; }   // 第 40 步：打印哪些词
    const lsk = t.closest('[data-lsk]'); if (lsk) {
      if (!LQ || LQ.kind !== 'listen') return;
      const c = lsCfg(), k = lsk.dataset.lsk, d = +lsk.dataset.lsd;
      if (k === 'rep') cfgPut(K_LS, LSOK, 'rep', Math.max(1, Math.min(5, c.rep + d)));
      else cfgPut(K_LS, LSOK, 'gap', Math.max(0, Math.min(10, Math.round((c.gap + d * 0.5) * 10) / 10)));
      LQ.setOpen = true; render(); return;
    }
    const lsv = t.closest('[data-lsv],[data-qfv]'); if (lsv) {
      if (!LQ) return;
      const isLs = !!lsv.dataset.lsv, [k, raw] = (lsv.dataset.lsv || lsv.dataset.qfv).split(':'), v = raw === 'true' ? true : raw === 'false' ? false : raw;
      const cur = isLs ? lsCfg() : qfCfg();
      if (cur[k] === v) return;
      cfgPut(isLs ? K_LS : K_QF, isLs ? LSOK : QFOK, k, v);
      if (k === 'order') { const w = LQ.list[LQ.i]; LQ.order = v; LQ.seed = (Math.random() * 2147483647) | 0; lqArrange(w && w.id); if (!isLs) qfSave(); }   // 换顺序：现在这个词还是现在这个
      if (k === 'hideM') LQ.showM = false;
      LQ.setOpen = true; render(); return;
    }
    const qm = t.closest('[data-qfm]'); if (qm) { if (LQ && LQ.kind === 'flash' && !LQ.done && Date.now() - qfMarkAt > 500 && lqCan()) { qfMarkAt = Date.now(); qfMark(LQ.list[LQ.i].id, qm.dataset.qfm); qfMove(1); } return; }   // 防连点：0.5 秒内的第二下不算
    if (t.closest('#qfcard')) { if (t.closest('button')) return; if (Date.now() - qfSwipeAt > 500) qfFlip(); return; }
    // 刷题页：选范围、再筛（再点一次取消）、选题数；选项一变就重新数符合条件的题
    const dsc = t.closest('[data-dsc]'); if (dsc) { if (!dsc.disabled && DS && !PR) { DS.scope = dsc.dataset.dsc; DS.scopeWant = null; render(); dCount(); } return; }   // 学生自己选了范围：不再等词表带过来的那个
    const dfl = t.closest('[data-dlv],[data-dt],[data-dst]'); if (dfl) {
      if (!DS || PR) return;
      const [set, v] = dfl.dataset.dlv ? [DS.lv, dfl.dataset.dlv] : dfl.dataset.dt ? [DS.t, dfl.dataset.dt] : [DS.st, +dfl.dataset.dst];
      if (set.has(v)) set.delete(v); else set.add(v);
      if (dfl.dataset.dlv) { DS.lvBad = null; DS.lvGone = null; DS.lvWant = LV.filter(l => DS.lv.has(l)); }   // 学生自己重新选了档：以后按这次选的算
      if (dfl.dataset.dt) DS.acGone = false;
      render(); dCount(); return;
    }
    const dn = t.closest('[data-dn]'); if (dn) { if (DS && !PR) { DS.n = +dn.dataset.dn; DS.custom = ''; render(); } return; }
    const dor = t.closest('[data-dord]'); if (dor) { if (DS && !PR && DS.order !== dor.dataset.dord) { DS.order = dor.dataset.dord; render(); dCount(); } return; }
    const a = t.closest('[data-act]'); if (!a || a.disabled) return;
    const act = a.dataset.act;
    // 第 38 步：随身听、快刷的按钮
    if (act === 'lstoggle') { if (LQ && LQ.kind === 'listen') { if (LQ.playing) lsPause(); else { unlockAudio(); lsPlay(); } } return; }
    if (act === 'lsprev' || act === 'lsnext') { lsJump(act === 'lsnext' ? 1 : -1); return; }
    if (act === 'lsagain') { if (LQ && LQ.kind === 'listen') { LQ.done = true; lsPlay(); } return; }
    if (act === 'lsshowm') { if (LQ) { LQ.showM = true; lsPaint(); } return; }
    if (act === 'lsreset' || act === 'qfreset') {
      const isLs = act === 'lsreset', key = isLs ? K_LS : K_QF, m = jget(key) || {};
      (isLs ? TEACH.ls : TEACH.qf).forEach(k => delete m[k]); jput(key, m);
      if (LQ) { const c = isLs ? lsCfg() : qfCfg(), w = LQ.list[LQ.i]; if (c.order !== LQ.order) { LQ.order = c.order; LQ.seed = (Math.random() * 2147483647) | 0; lqArrange(w && w.id); } LQ.setOpen = true; }
      render(); toast('已经恢复成老师设的默认'); return;
    }
    if (act === 'qfprev' || act === 'qfnext') { qfMove(act === 'qfnext' ? 1 : -1); return; }
    if (act === 'qfagain') { if (LQ && LQ.kind === 'flash') { LQ.done = false; LQ.i = 0; LQ.flip = false; qfSave(); render(); window.scrollTo({ top: 0 }); } return; }
    if (act === 'qfbad') { if (LQ && LQ.kind === 'flash') { const mk = qfMarks(), L = LQ.list.filter(w => mk[w.id] === 'n'); if (L.length) { const o = LQ; lqOpen('flash', o.src, L, '标了「不会」的 ' + L.length + ' 个', o.from, o.sig + ':n'); } } return; }
    if (act === 'lqback') { lqBack(); return; }
    // 第 40 步：打印（只打开打印的对话框；不改学习记录）
    if (act === 'errview') { errCompact = !errCompact; render(); return; }
    if (act === 'kcopy') { copyText(keyCopyText(KEY)); return; }   // 第 41 步：「我的」页复制专属链接、改专属链接
    if (act === 'rekey') { if (tab === 'map') rekeyModal(); return; }
    if (act === 'prgo') { if (tab === 'map' && !T && PRSRC) prOpen(PRSRC, a); return; }
    if (act === 'prweek') { if (!T) prOpen('week', a); return; }
    if (act === 'prerr') { if (tab === 'err' && !T) prOpen('errf', a); return; }
    if (act === 'wprint') { if (tab === 'words') wlPrint(a); return; }
    if (act === 'dlvall') { if (DS && !PR) { DS.lvBad = null; DS.lvGone = null; DS.lvWant = []; DS.lv = new Set(); render(); dCount(); } return; }   // 第 37 步：学生确认改成全部档
    if (act === 'dstart') { if (!DS || PR || T) return; if (dPre) { toast('正在按词表的筛选选好，稍等'); return; } if (DS.lvBad) { toast('先在「档」里重新选'); return; } const want = dWant(); if (!want || !DS.scope) { toast('先选好刷哪些词和题数'); return; } dStart(Object.assign(dArgs(), { n: want }), '刷题'); return; }
    if (act === 'dagain') { if (PR && PR.kind === 'drill' && !PR.busy) dStart({ pid: PR.id }, '再刷一遍做错的'); return; }
    if (act === 'dall') { if (PR && PR.kind === 'drill' && !PR.busy) dStart({ pid: PR.id, all: true }, '再刷一遍这组'); return; }
    if (act === 'dmore') { if (PR && PR.kind === 'drill' && PR.args && !PR.busy) dStart(PR.args, '刷题'); return; }
    if (act === 'dend') { if (!PR || PR.kind !== 'drill' || PR.busy) return; if (PR.res.some(Boolean)) { PR.ended = true; render(); window.scrollTo({ top: 0 }); } else { prStop(); render(); dLoad(); } return; }   // 中途结束：只算做了的
    if (act === 'dreload') { busy(a, true); dLoad(); return; }
    // 第 37 步
    if (act === 'words') { if (!wlOn() || T) return; prStop(); dropRound(); tab = 'words'; listView = false; wlInit(); window.scrollTo({ top: 0 }); wlRecheck(); return; }   // 每次进来都先清掉上次的整页，等这次的回复
    if (act === 'wreload') { if (tab === 'words') wlRecheck(); return; }
    if (act === 'wdrill') {
      if (tab !== 'words' || !WL) return;
      const dr = wlDrill(); if (!dr || !dr.scope) { if (dr && dr.why) toast(dr.why); return; }
      wlDrop(); dPre = dr; tab = 'drill'; window.scrollTo({ top: 0 }); render(); dLoad(); return;
    }
    if (act === 'ttypes') { const tid = a.dataset.tid; if (TT.open.has(tid)) TT.open.delete(tid); else { TT.open.add(tid); if (!TT.res.has(tid) || TT.res.get(tid).err) { TT.res.delete(tid); ttLoad(tid); } } render(); return; }
    if (act === 'ttre') { const tid = a.dataset.tid; TT.res.delete(tid); ttLoad(tid); return; }
    // 再试一次：以前读到过的结果先留着，写「正在更新，当前显示上次结果」（upd），新的回来再换；又失败了照旧写「更新失败」、按钮回来；以前一次都没读到过就显示「正在读取」
    if (act === 'tyre') { TY = TY && TY.r ? { r: TY.r, err: null, upd: true } : null; tyPaint(); tyLoad(); return; }
    if (act === 'esre') { ES = ES && ES.words ? { words: ES.words, err: null, upd: true } : null; render(); esLoad(); return; }
    if (['all', 'rev', 'back', 'list', 'more', 'tstart'].includes(act)) dropRound();   // 转去做别的：还没回来的取卡请求作废
    if (act === 'ptest') { if (T) return; pStart({ tid: a.dataset.tid }, '练本次错题', 'test'); return; }
    if (act === 'pretest') { if (T) return; pStart({ rid: a.dataset.tid }, '整卷再做一遍', 'test'); return; }
    // 11-28 第二批：开始小练先作废还没回来的取卡；同一组小练正在出题（慢网连点两下）时第二下直接不理（不能先清掉出题的防重，不然会发两次出题请求）
    if (act === 'pgroup') { if (prStarting) return; const ids = groupIds(); dropRound(); pStart({ ids }, '只练不太确定/不会的词', 'study'); return; }
    if (act === 'pagain') { if (PR) pStart({ pid: PR.id }, '再练一遍错的', PR.back); return; }
    if (act === 'pexit') { prExit(); return; }   // 11-28 第二批：练习结束回来源页（学习页签回今天页）；12-04（§6.3）：和 ×、Esc 共用 prExit
    // ── 11-28 第二批：今天页、专心模式 ──
    if (act === 'fx') { fxDo(); return; }   // ×：回今天页／退出测验（和「先退出，等会儿再考」一样）／结束这组练习
    if (act === 'task') { taskSheet(); return; }
    if (act === 'trio') {   // 今天页的三个数
      const k = a.dataset.k;
      if (k === 'err') { const n = document.querySelector('#app > header.top [data-tab="err"]'); if (n) n.click(); return; }   // 和点「错词本」页签同一段代码
      const b = document.querySelector(k === 'rev' ? '#st-rev .sb button' : k === 'new' ? '#st-new .sb button' : '#st-round .sb button');
      if (!b) return;
      if (k === 'round') { b.scrollIntoView({ block: 'center' }); try { b.focus({ preventScroll: true }); } catch (er) {} return; }   // 回顾周：只把焦点移到「复习本轮」那一步的按钮，不取卡
      b.click(); return;   // 要复习、还没练过＝点那一步的第一个按钮
    }
    // 12-04（E1）：后台换了周、手上这一队还是上一周排的（本周词单的两种学法）：先回到本周词单、照这一周重排（不把新一周排成「再过一遍」）
    const wkFix = () => { if ((mode === 'new' || mode === 'all') && qWk !== D.week.id) { mode = 'new'; resetQueue(); } };
    if (act === 'show') { leaveNow(); wkFix(); if (cardOK()) { cardView = true; render(); window.scrollTo({ top: 0 }); } return; }   // 接着…、这一轮的小结：学习状态不动，只切到卡片
    // 12-04（§2.2）：停顿页、目标页的两个按钮。接着＝清掉停顿、出当时的队首；今天先到这里＝和 × 回今天页一样（正在保存就提示）
    if (act === 'ngo') { nStop = null; render(); window.scrollTo({ top: 0 }); return; }
    if (act === 'tdone') { cardLeave(); return; }
    if (act === 'go') {   // 练本周词单「开始／练要再练的／接着往后练」：不是本周词单就照「继续学本周的词」换回来（队列空了、可还有要练的词也重排一次）
      leaveNow(); wkFix();
      if (mode !== 'new' || (!queue.length && todo().length)) { mode = 'new'; resetQueue(); }
      listView = false;
      if (queue.length && cardOK()) { cardView = true; render(); window.scrollTo({ top: 0 }); } else { render(); toast('本周的词都练过了'); }
      return;
    }
    if (act === 'rrefetch') { leaveNow(); startRound(a, false); return; }   // 重新取卡：按服务器状态重建这一轮（没记上的词回来，已记上的不全部重来）
    if (['rev', 'all', 'round', 'list'].includes(act)) leaveNow();   // 改选画面：先作废还没回来的出题、取卡
    if (act === 'pmore') { if (PR && (PR.tid || PR.rid) && PR.more) pStart(PR.rid ? { rid: PR.rid, part: PR.part + 1 } : { tid: PR.tid, part: PR.part + 1 }, PR.title, PR.back); return; }
    if (act === 'pprev') { if (PR && PR.qi > 0 && !PR.busy) { PR.qi--; PR.sel = PR.res[PR.qi] ? PR.res[PR.qi].mine : null; render(); } return; }
    if (act === 'pnext') { if (PR && (PR.res[PR.qi] || skipped()) && !PR.busy) { PR.qi++; PR.sel = PR.qi < PR.items.length && PR.res[PR.qi] ? PR.res[PR.qi].mine : null; render(); window.scrollTo({ top: 0 }); } return; }
    if (act === 'flip') flip();
    else if (act === 'all') { mode = 'all'; listView = false; resetQueue(); cardView = true; render(); window.scrollTo({ top: 0 }); }
    else if (act === 'rev') {   // 11-28 第二批：有卡就进卡片；今天没有要复习的就留在今天页提示一句
      mode = 'rev'; listView = false; resetQueue();
      if (queue.length) { cardView = true; render(); window.scrollTo({ top: 0 }); } else { render(); toast('今天该复习的词都复习完了'); }
    }
    else if (act === 'back') { mode = 'new'; listView = false; resetQueue(); cardView = cardOK() && queue.length > 0; render(); window.scrollTo({ top: 0 }); }   // 学新词周还有词就显示新卡（「继续学本周的词」），否则回今天页
    else if (act === 'list') { listView = true; cardView = false; render(); window.scrollTo({ top: 0 }); }   // 11-28 第二批：今天页、完成卡都能开（不动学习状态）
    else if (act === 'unlist') { listView = false; render(); window.scrollTo({ top: 0 }); }
    else if (act === 'refetch') { if (!T) return; fetchBad.delete(qi); render(); }
    else if (act === 'pcancel') planAct(a, 'cancel');
    else if (act === 'pseen') planAct(a, 'seen');
    else if (act === 'resync') { if (T && !checking && !submitting) submit(); }
    else if (act === 'retry') { if (T && instant && pend.has(qi) && !answering && !submitting) send(qi, pend.get(qi)); }
    else if (act === 'more') more(a);
    else if (act === 'round') startRound(a, a.dataset.all === '1');   // 第 39 步：data-all＝再复习一遍（全部）
    else if (act === 'rgo') goalGo();   // 第 39 步：做完今天的目标，接着往后复习
    else if (act === 'rnew') { if (mode === 'round' && RD) startRound(a, RD.all, true); }   // 第 39 步：跨了一天，接着复习（重新取一次本轮的卡，位置不动）
    else if (act === 'remark') { flushMarks(); flushRound(); }
    else if (act === 'reload') { busy(a, true); reload(null, false, optWait()); }   // 12-03（第 3 版）：按钮灰着「正在核对……」时点的重新读取也有等待上限
    else if (act === 'tstart') tstart(a);
    else if (act === 'prev') { if (!T || submitting) return; goQ(Math.max(0, qi - 1)); render(); }
    else if (act === 'next') qFwd('btn');   // 12-04：下一题、跳过、全答完的「下一题」、节点页「接着做」都走一个入口
    else if (act === 'adv') qFwd('adv');    // 12-04：「马上到下一题…」（倒计时失效了只恢复按钮、不前进）
    else if (act === 'quit') { if (Date.now() - advGuard < ADV_GUARD) return; quitQuiz(); }   // 12-04：只剩节点页上有；自动跳进节点页那一刻顺手多点的一下不算
    else if (act === 'submit') { if (Date.now() - advGuard < ADV_GUARD) return; submit(); }
  });
  // 先退出测验（「先退出，等会儿再考」和专心模式的 × 共用）：存不进浏览器、有没确认的题会先问（leaveQuiz）；留下就留在答题，离开就回测验页的场次列表
  async function quitQuiz() {
    if (submitting || checking) return;
    if (adv) { advStop(); if (T && tab === 'test' && !PR) render(); }   // 12-04：倒计时里点 ×、按 Esc：先停掉，不会在问话的时候跳题
    const was = stored && canStore, inst = instant, unsure = pend.size > 0;
    if (await leaveQuiz()) { if (tab === 'test' && !T && !PR && optWait() && !optFlying()) optSync();   /* 12-03（第 3 版）：从答题退回测验页（开卷时置过「选项可能过期」）：核对一次 */ render(); if (inst) toast(unsure ? '已经记下的题都在；没确认的题，回来接着考时再看一下' : '答过的题都记下了，回来点「接着考」'); else if (was) toast('答过的题记在这个浏览器里了，用同一个浏览器回来点「接着考」'); }
  }
  // 11-28 第二批：专心模式的 × 和 Esc（全部是现有逻辑）：
  //   卡片：评分正在保存就提示、不离开；否则作废还没回来的请求，回今天页——学习状态原样留在内存里（再点「接着…」还是那张、那一面）
  //   正式测验：和「先退出，等会儿再考」一样；练习、刷题：这一组结束（和「结束练习」「返回刷题设置」一样）
  async function fxDo() {
    const k = focusKind();
    if (k === 'card') { cardLeave(); return; }
    if (k === 'quiz') { await quitQuiz(); return; }
    if (k === 'prac') prExit();   // 12-04（§6.3）：和「结束练习」「返回」共用一段（测验页灰着又没核对在路上时也再核对）
  }
  // 卡片回今天页（×、Esc、停顿页／目标页／本周学完的「今天先到这里」）：评分正在保存就提示、不离开；学习状态原样留在内存里，停顿页不留
  function cardLeave() { if (saving) { toast('正在保存，等一下'); return; } leaveNow(); cardView = false; nStop = null; render(); window.scrollTo({ top: 0 }); }
  // 12-04（§6.3）：练习的两条退出路（「结束练习／返回」pexit、× 和 Esc）共用：从练习退回测验页，按钮还灰着「正在核对……」又没有核对在路上：再核对一次
  function prExit() { const wasDrill = !!(PR && PR.kind === 'drill'); prStop(); cardView = false; if (tab === 'test' && !T && optWait() && !optFlying()) optSync(); render(); window.scrollTo({ top: 0 }); if (wasDrill) dLoad(); }
  // 刷题页「自己填」题数：只更新按钮和那一行（不重画整页，输入框不跳）
  // 词表搜索：打字停一下（300 毫秒）再读第一页；只换下面的列表，搜索框不动
  document.addEventListener('input', e => {
    if (!D || $('app').dataset.role === 'adm' || !e.target || e.target.id !== 'wq' || !WL || tab !== 'words') return;
    const v = e.target.value.trim().slice(0, 30);
    if (v === WL.q) return;
    WL.q = v; WL.off = 0; wlLoad(300);
  });
  // 第 38 步：快刷的卡片左右滑换词（横着滑 60 像素以上、比竖着多才算；滑完紧接着的「点一下」不翻面）
  document.addEventListener('pointerdown', e => { const c = e.target && e.target.closest && e.target.closest('#qfcard'); qfDown = c && LQ && tab === 'flash' ? { x: e.clientX, y: e.clientY, i: LQ.i } : null; });
  document.addEventListener('pointerup', e => {
    const d = qfDown; qfDown = null; if (!d || !LQ || tab !== 'flash' || LQ.i !== d.i) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { qfSwipeAt = Date.now(); qfMove(dx < 0 ? 1 : -1); }
  });
  document.addEventListener('pointercancel', () => { qfDown = null; });
  document.addEventListener('toggle', e => { if (e.target && e.target.id === 'lqset' && LQ) LQ.setOpen = e.target.open; }, true);
  // 「本周任务」点开、收起：记住（重画页面时照样）
  document.addEventListener('toggle', e => { if (e.target && e.target.id === 'wlf' && WL) WL.fopen = e.target.open; }, true);   // 11-28 第二批：「本周任务」折叠块没了（换成今天页的任务明细弹层）
  document.addEventListener('input', e => {
    if (!D || $('app').dataset.role === 'adm' || !e.target || e.target.id !== 'dcustom' || !DS) return;
    DS.custom = e.target.value.trim();
    document.querySelectorAll('[data-dn]').forEach(b => b.setAttribute('aria-pressed', DS.custom === '' && DS.n === +b.dataset.dn ? 'true' : 'false'));
    dPaint();
  });
  document.addEventListener('keydown', e => {
    if (!D || $('app').dataset.role === 'adm' || document.querySelector('.modal')) return;
    // 12-01（A2）：带 Ctrl／Cmd／Alt 的按键是浏览器、系统的快捷键（Ctrl+1～4 切标签页、Alt+← 后退……）：一律不当成答题、评分、翻面、换题
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && e.target.id === 'dcustom') { if (e.key === 'Enter') { const b = $('dgo'); if (b && !b.disabled) b.click(); } return; }
    if (e.target && e.target.matches && e.target.matches(KB_SEL)) return;   // 11-28 第二批：在输入框里打字时不处理
    const fk = focusKind();
    if (e.key === 'Escape' && fk) { e.preventDefault(); fxDo(); return; }   // 11-28 第二批：专心模式里 Esc＝点 ×（放在练习的数字键前面，练习中也生效）
    if (PR) { if (!PR.ended && PR.qi < PR.items.length && ['1', '2', '3', '4'].includes(e.key) && PR.items[PR.qi].o[+e.key - 1] !== undefined) pAnswer(+e.key - 1); return; }   // 12-01（A3）：刷题点了「结束」以后的汇总页不认数字键
    if (!fk && LQ && tab === LQ.kind && !(e.target && e.target.closest && e.target.closest('button,input,summary'))) {   // 第 38 步
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const d = e.key === 'ArrowRight' ? 1 : -1; if (LQ.kind === 'flash') qfMove(d); else lsJump(d); return; }
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (LQ.kind === 'flash') qfFlip(); else if (LQ.playing) lsPause(); else lsPlay(); return; }
    }
    // 11-28 第二批：翻面、评分只在卡片显示着时（今天页上按 1／2／3、空格、回车不会评分、翻面）；测验的选项、换题只在答题画面
    // 12-04（§5.5）：节点页开着：普通答题的键盘分派整个截断（数字键在任何焦点下都不选题）。右方向键＝接着做；左方向键＝回到第 b 题；
    //   空格／回车：焦点在按钮上时让浏览器原生激活那个按钮，不在按钮上时＝接着做。往前的都受 400 毫秒保护（见 qFwd）
    if (fk === 'quiz' && qNode !== null) {
      if (e.key === 'ArrowRight') { e.preventDefault(); qFwd('node'); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goQ(qi); render(); }
      else if ((e.key === ' ' || e.key === 'Enter') && !(e.target && e.target.closest && e.target.closest('button'))) { e.preventDefault(); qFwd('node'); }
      return;
    }
    if (fk === 'card' && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('button') && goalStop()) { e.preventDefault(); goalGo(); }   // 第 39 步：停在「今天的目标完成了」：空格、回车＝接着往后复习（不翻面）
    else if (fk === 'card' && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('button') && nStop) { e.preventDefault(); nStop = null; render(); window.scrollTo({ top: 0 }); }   // 12-04：停顿页、目标页：空格、回车＝接着（不翻面）
    else if (fk === 'card' && !flipped && !listView && (e.key === ' ' || e.key === 'Enter') && queue.length && !e.target.closest('button')) { e.preventDefault(); flip(); }
    else if (fk === 'card' && flipped && ['1', '2', '3'].includes(e.key)) rate({ 1: 'no', 2: 'mid', 3: 'ok' }[e.key]);
    else if (fk === 'quiz' && ['1', '2', '3', '4'].includes(e.key) && T.items[qi].o[+e.key - 1] !== undefined) pick(+e.key - 1);
    else if (fk === 'quiz' && !submitting && e.key === 'ArrowRight' && (adv || qi < T.items.length - 1)) qFwd(adv ? 'adv' : 'key');   // 12-04：看有没有倒计时（不看它还有没有效）
    else if (fk === 'quiz' && !submitting && e.key === 'ArrowLeft' && qi > 0) { goQ(qi - 1); render(); }
  });
  window.addEventListener('beforeunload', e => { if (unsaved.size || (T && !instant && (!stored || !canStore)) || (T && instant && (answering || pend.size))) { e.preventDefault(); e.returnValue = ''; } });
  return { start };
})();
