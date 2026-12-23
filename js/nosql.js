/* ============ AUTH + PERSISTENCE ============ */
const MODULE_SLUG = "nosql";
let appConfig = {googleClientId:"", teacherDashboardPath:"teacher.html"};
let authUser = null;
let saveTimer = null;
let saveInFlight = false;

function createEmptyPersistedState(){
  return {
    completedKeys:{},
    responses:{
      scenarios:{},
      matches:{},
      widgets:{},
      code:{},
      quiz:{mcq:{},short:{}},
      challenge:{
        started:false,
        timerMode:null,
        submitted:false,
        sectionA:{},
        sectionBTexts:{},
        schemeChecks:{},
        sectionC:{code:"", marks:null, crit:null, teachUsed:false},
        score:null,
        pct:null,
        sectionAScore:null,
        sectionBScore:null,
        grade:null
      }
    }
  };
}

function sanitizePersistedState(raw){
  const empty = createEmptyPersistedState();
  const safe = raw && typeof raw==="object" ? raw : {};
  const responses = safe.responses && typeof safe.responses==="object" ? safe.responses : {};
  empty.completedKeys = safe.completedKeys && typeof safe.completedKeys==="object" ? safe.completedKeys : {};
  empty.responses.scenarios = responses.scenarios && typeof responses.scenarios==="object" ? responses.scenarios : {};
  empty.responses.matches = responses.matches && typeof responses.matches==="object" ? responses.matches : {};
  empty.responses.widgets = responses.widgets && typeof responses.widgets==="object" ? responses.widgets : {};
  empty.responses.code = responses.code && typeof responses.code==="object" ? responses.code : {};
  const quiz = responses.quiz && typeof responses.quiz==="object" ? responses.quiz : {};
  empty.responses.quiz.mcq = quiz.mcq && typeof quiz.mcq==="object" ? quiz.mcq : {};
  empty.responses.quiz.short = quiz.short && typeof quiz.short==="object" ? quiz.short : {};
  const challenge = responses.challenge && typeof responses.challenge==="object" ? responses.challenge : {};
  empty.responses.challenge.started = Boolean(challenge.started);
  empty.responses.challenge.timerMode = challenge.timerMode || null;
  empty.responses.challenge.submitted = Boolean(challenge.submitted);
  empty.responses.challenge.sectionA = challenge.sectionA && typeof challenge.sectionA==="object" ? challenge.sectionA : {};
  empty.responses.challenge.sectionBTexts = challenge.sectionBTexts && typeof challenge.sectionBTexts==="object" ? challenge.sectionBTexts : {};
  empty.responses.challenge.schemeChecks = challenge.schemeChecks && typeof challenge.schemeChecks==="object" ? challenge.schemeChecks : {};
  const secC = challenge.sectionC && typeof challenge.sectionC==="object" ? challenge.sectionC : {};
  empty.responses.challenge.sectionC = {
    code: typeof secC.code==="string" ? secC.code : "",
    marks: Number.isFinite(secC.marks) ? secC.marks : null,
    crit: Array.isArray(secC.crit) ? secC.crit : null,
    teachUsed: Boolean(secC.teachUsed)
  };
  empty.responses.challenge.score = Number.isFinite(challenge.score) ? challenge.score : null;
  empty.responses.challenge.pct = Number.isFinite(challenge.pct) ? challenge.pct : null;
  empty.responses.challenge.sectionAScore = Number.isFinite(challenge.sectionAScore) ? challenge.sectionAScore : null;
  empty.responses.challenge.sectionBScore = Number.isFinite(challenge.sectionBScore) ? challenge.sectionBScore : null;
  empty.responses.challenge.grade = challenge.grade || null;
  return empty;
}

let persistedState = createEmptyPersistedState();

function setAuthLock(locked){
  document.body.classList.toggle('auth-locked', locked);
}

function setAuthNote(message, status){
  const note = document.getElementById('authNote');
  const dotClass = status==="ok" ? "status-dot ok" : status==="bad" ? "status-dot bad" : "status-dot";
  note.innerHTML = '<span class="'+dotClass+'"></span>'+message;
}

function updateAuthUI(){
  const title = document.getElementById('authTitle');
  const text = document.getElementById('authText');
  const signOutBtn = document.getElementById('signOutBtn');
  const teacherLink = document.getElementById('teacherLink');
  if(authUser){
    title.textContent = 'Signed in as '+authUser.name;
    text.textContent = 'Responses are saved to the server for self-review and teacher review.';
    signOutBtn.classList.remove('hidden');
    document.getElementById('googleSignIn').classList.add('hidden');
    teacherLink.href = (appConfig && appConfig.teacherDashboardPath) || 'teacher.html';
    teacherLink.classList.toggle('hidden', authUser.role !== 'teacher');
    setAuthNote('Your work is being saved automatically.', 'ok');
  } else {
    title.textContent = 'Sign in to save your progress';
    text.textContent = 'Use your Google account to unlock activities and save responses for self-review and teacher review.';
    signOutBtn.classList.add('hidden');
    document.getElementById('googleSignIn').classList.remove('hidden');
    teacherLink.classList.add('hidden');
    setAuthNote('Interactive work is locked until you sign in.', '');
  }
}

async function fetchJson(url, options){
  const response = await fetch(url, options);
  const data = await response.json().catch(()=>({}));
  if(!response.ok){
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

function syncCompletionFromPersisted(){
  Object.keys(state).forEach(k=>delete state[k]);
  Object.entries(persistedState.completedKeys || {}).forEach(([k,v])=>{ if(v) state[k]=true; });
}

function attemptEntry(store, key){
  const entry = store[key] || {wrongIndices:[], attempts:0};
  if(!Array.isArray(entry.wrongIndices)){
    entry.wrongIndices = (entry.correct===false && Number.isInteger(entry.selectedIndex)) ? [entry.selectedIndex] : [];
  }
  if(!Number.isFinite(entry.attempts)){
    entry.attempts = entry.wrongIndices.length + (entry.correct?1:0);
  }
  return entry;
}

function recordAttempt(store, key, selectedIndex, correct){
  const entry = attemptEntry(store, key);
  entry.attempts++;
  entry.selectedIndex = selectedIndex;
  entry.correct = correct;
  if(!correct && !entry.wrongIndices.includes(selectedIndex)) entry.wrongIndices.push(selectedIndex);
  store[key] = entry;
  return entry;
}

function savedWrongIndices(saved){
  if(!saved) return [];
  if(Array.isArray(saved.wrongIndices)) return saved.wrongIndices;
  if(saved.correct===false && Number.isInteger(saved.selectedIndex)) return [saved.selectedIndex];
  return [];
}

function rememberMatch(key, placement, checked, correctCount){
  persistedState.responses.matches[key] = {
    placement:{...placement},
    checked:Boolean(checked),
    correctCount: correctCount ?? null
  };
}

function rememberQuizShort(key, patch){
  const current = persistedState.responses.quiz.short[key] || {text:"", revealed:false, assessment:null};
  persistedState.responses.quiz.short[key] = {...current, ...patch};
}

function rememberChallenge(){
  return persistedState.responses.challenge;
}

function rememberCode(key, patch){
  const current = persistedState.responses.code[key] || {code:"", passed:false};
  persistedState.responses.code[key] = {...current, ...patch};
}

async function saveStateNow(){
  if(!authUser || saveInFlight) return;
  saveInFlight = true;
  try{
    await fetchJson('/api/student/state', {
      method:'PUT',
      credentials:'include',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({module:MODULE_SLUG, state:persistedState})
    });
    setAuthNote('Your work is being saved automatically.', 'ok');
  }catch(err){
    setAuthNote('Save failed: '+err.message, 'bad');
  }finally{
    saveInFlight = false;
  }
}

function queueSave(){
  if(!authUser) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(()=>{ saveStateNow(); }, 700);
}

function clearLocalProgress(){
  persistedState = createEmptyPersistedState();
  syncCompletionFromPersisted();
}

async function loadServerState(){
  if(!authUser){
    clearLocalProgress();
    return;
  }
  const data = await fetchJson('/api/student/state?module='+encodeURIComponent(MODULE_SLUG), {
    credentials:'include'
  });
  persistedState = sanitizePersistedState(data.state);
  syncCompletionFromPersisted();
}

function renderGoogleButton(retry){
  if(!appConfig.googleClientId){
    setAuthNote('Missing GOOGLE_CLIENT_ID configuration.', 'bad');
    return;
  }
  if(!(window.google && google.accounts && google.accounts.id)){
    if(retry < 20){
      setTimeout(()=>renderGoogleButton(retry+1), 250);
    }
    return;
  }
  google.accounts.id.initialize({
    client_id: appConfig.googleClientId,
    callback: handleGoogleCredential
  });
  const host = document.getElementById('googleSignIn');
  host.innerHTML = '';
  google.accounts.id.renderButton(host, {
    theme:'outline',
    size:'large',
    shape:'pill',
    text:'signin_with',
    width:250
  });
}

async function handleGoogleCredential(response){
  try{
    const data = await fetchJson('/api/auth/google', {
      method:'POST',
      credentials:'include',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({credential: response.credential})
    });
    authUser = data.user;
    await loadServerState();
    updateAuthUI();
    setAuthLock(false);
    rerenderApp();
  }catch(err){
    setAuthNote('Sign-in failed: '+err.message, 'bad');
  }
}

async function loadSession(){
  const data = await fetchJson('/api/me', {credentials:'include'});
  authUser = data.user;
}

async function bootstrap(){
  try{
    appConfig = await fetchJson('/api/config');
  }catch(err){
    setAuthNote('API configuration error: '+err.message, 'bad');
  }
  try{
    await loadSession();
    if(authUser){
      await loadServerState();
      setAuthLock(false);
    }else{
      clearLocalProgress();
      setAuthLock(true);
    }
  }catch(err){
    clearLocalProgress();
    setAuthLock(true);
    setAuthNote('Unable to load session: '+err.message, 'bad');
  }
  updateAuthUI();
  renderGoogleButton(0);
  rerenderApp();
}

async function signOut(){
  await fetchJson('/api/auth/logout', {
    method:'POST',
    credentials:'include'
  });
  authUser = null;
  clearLocalProgress();
  updateAuthUI();
  setAuthLock(true);
  rerenderApp();
}

function rerenderApp(){
  document.getElementById('main').innerHTML='';
  document.getElementById('navinner').innerHTML='';
  totalActivities = 0;
  render();
  initScrollSpy();
}

/* ============ PROGRESS TRACKING (in-memory only) ============ */
const state = {};          // activityKey -> true when completed
let totalActivities = 0;

function key(m,i){return m.id+"-"+i;}
function markDone(k){
  if(!state[k]){
    state[k]=true;
    persistedState.completedKeys[k] = true;
    refreshProgress();
    queueSave();
  }
}

function refreshProgress(){
  const done = Object.keys(state).filter(k=>state[k]).length;
  const pctVal = totalActivities? Math.round(done/totalActivities*100):0;
  document.getElementById('pct').textContent = pctVal+"%";
  document.getElementById('topfill').style.width = pctVal+"%";
  const ring = document.getElementById('ring');
  ring.style.setProperty('--p', pctVal);
  document.getElementById('ringpct').textContent = pctVal+"%";
  // per-module nav dots
  MODULES.forEach(m=>{
    const acts = moduleActivityKeys(m);
    const allDone = acts.length>0 && acts.every(k=>state[k]);
    const btn = document.querySelector('[data-nav="'+m.id+'"]');
    if(btn) btn.classList.toggle('done', allDone);
    const pill = document.querySelector('[data-pill="'+m.id+'"]');
    if(pill) pill.classList.toggle('show', allDone);
  });
}

function moduleActivityKeys(m){
  const keys=[];
  (m.activities||[]).forEach((a,i)=>keys.push(key(m,'act'+i)));
  if(m.quiz&&m.quiz.length) keys.push(key(m,'quiz'));
  return keys;
}

/* ============ BUILDERS ============ */
function el(tag,cls,html){const e=document.createElement(tag);if(cls)e.className=cls;if(html!=null)e.innerHTML=html;return e;}

function buildScenario(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag scenario','◆ '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🧭</span>'+act.title));
  const k = key(m,'act'+actIdx);
  let answered = 0;
  const total = act.cards.length;
  const retryRow = el('div','scenrow retry-row hidden');
  const retryBtn = el('button','btn ghost','&#8635; Try this activity again');
  retryBtn.onclick=()=>resetAndRerender(()=>{
    act.cards.forEach((_,ci)=>{ delete persistedState.responses.scenarios[k+':card'+ci]; });
    clearCompletion(k);
  });
  retryRow.appendChild(el('span',null,''));
  retryRow.appendChild(retryBtn);
  act.cards.forEach((card,cardIdx)=>{
    const c = el('div','scenario-card');c.style.marginTop='14px';
    c.appendChild(el('p','stem',card.stem));
    c.appendChild(el('div','role',card.role));
    const ch = el('div','choices');
    const fb = el('div','fb');
    const responseKey = k+':card'+cardIdx;
    function showCorrectState(selectedIndex){
      c.dataset.locked='1';
      ch.querySelectorAll('.choice').forEach(x=>x.classList.add('locked'));
      const cb = ch.children[selectedIndex];
      if(cb) cb.classList.add('correct');
      fb.className='fb show ok';
      fb.innerHTML='<b>Correct. </b>'+card.ok;
      answered++;
      if(answered>=total){ markDone(k); retryRow.classList.remove('hidden'); }
    }
    function showWrongNudge(selectedIndex){
      const opt = Number.isInteger(selectedIndex) ? card.choices[selectedIndex] : null;
      const why = opt && opt.whyNot ? opt.whyNot+' ' : '';
      fb.className='fb show no';
      fb.innerHTML='<b>Not quite. </b>'+why+'Rule this option out and try again.';
    }
    function applyChoice(selectedIndex){
      if(c.dataset.locked) return;
      const b = ch.children[selectedIndex];
      if(b.classList.contains('wrong')) return;
      const opt = card.choices[selectedIndex];
      recordAttempt(persistedState.responses.scenarios, responseKey, selectedIndex, opt.correct);
      if(opt.correct){
        showCorrectState(selectedIndex);
      } else {
        b.classList.add('wrong');
        showWrongNudge(selectedIndex);
      }
      queueSave();
    }
    card.choices.forEach((opt,oi)=>{
      const b = el('button','choice');
      b.innerHTML='<span class="mk">'+String.fromCharCode(65+oi)+'</span><span>'+opt.t+'</span>';
      b.onclick=()=>applyChoice(oi);
      ch.appendChild(b);
    });
    c.appendChild(ch);c.appendChild(fb);
    wrap.appendChild(c);
    const saved = persistedState.responses.scenarios[responseKey];
    if(saved){
      savedWrongIndices(saved).forEach(i=>{ const wb=ch.children[i]; if(wb) wb.classList.add('wrong'); });
      if(saved.correct && Number.isInteger(saved.selectedIndex)){
        showCorrectState(saved.selectedIndex);
      } else if(savedWrongIndices(saved).length){
        showWrongNudge(Number.isInteger(saved.selectedIndex) ? saved.selectedIndex : savedWrongIndices(saved).slice(-1)[0]);
      }
    }
  });
  wrap.appendChild(retryRow);
  return wrap;
}

function buildMatch(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag match','⇄ '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🧩</span>'+act.title));
  wrap.appendChild(el('p','qmeta',act.instr));
  wrap.appendChild(el('p','match-hint','💡 Drag each card onto a box, or tap a card, then tap its box (works on phones and tablets).'));
  const k = key(m,'act'+actIdx);
  const savedMatch = persistedState.responses.matches[k] || {};
  const grid = el('div','match-grid');
  const poolWrap = el('div',null);
  poolWrap.appendChild(el('div','col-label','Drag these'));
  const pool = el('div','pool');
  const targetsWrap = el('div',null);
  targetsWrap.appendChild(el('div','col-label','Onto the right box'));
  const targets = el('div','targets');

  // shuffle tokens deterministically-ish by reversing
  const toks = act.tokens.slice().reverse();
  const placement = savedMatch.placement && typeof savedMatch.placement==="object" ? {...savedMatch.placement} : {};
  let selectedTok = null; // tap-to-place selection (touch devices)

  function setSelected(tid){
    selectedTok = tid;
    pool.querySelectorAll('.token').forEach(tk=>tk.classList.toggle('seltoken', tk.dataset.tid===tid));
    targets.querySelectorAll('.drop').forEach(d=>d.classList.toggle('armed', !!tid));
  }

  toks.forEach(t=>{
    const tk = el('div','token',t.text);
    tk.draggable=true; tk.dataset.tid=t.id;
    tk.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain',t.id);tk.classList.add('dragging');setSelected(null);});
    tk.addEventListener('dragend',()=>tk.classList.remove('dragging'));
    tk.addEventListener('click',()=>{
      if(tk.classList.contains('placed')) return;
      setSelected(selectedTok===t.id ? null : t.id);
    });
    pool.appendChild(tk);
  });

  act.targets.forEach(tg=>{
    const d = el('div','drop');
    d.dataset.did=tg.id; d.dataset.accept=tg.accept;
    d.innerHTML='<div class="dtitle">'+tg.title+'</div><div class="dhint">'+tg.hint+'</div>';
    d.addEventListener('dragover',e=>{e.preventDefault();d.classList.add('over');});
    d.addEventListener('dragleave',()=>d.classList.remove('over'));
    d.addEventListener('drop',e=>{
      e.preventDefault();d.classList.remove('over');
      const tid = e.dataTransfer.getData('text/plain');
      placeToken(tid,tg.id);
    });
    d.addEventListener('click',()=>{
      if(selectedTok){ const tid=selectedTok; setSelected(null); placeToken(tid,tg.id); }
    });
    targets.appendChild(d);
  });

  function placeToken(tid,did){
    // remove token from any previous slot
    for(const dd in placement){ if(placement[dd]===tid) delete placement[dd]; }
    // if target already had a token, return it to pool
    placement[did]=tid;
    rememberMatch(k, placement, false, null);
    queueSave();
    renderSlots();
  }
  function returnToken(tid){
    for(const dd in placement){ if(placement[dd]===tid) delete placement[dd]; }
    rememberMatch(k, placement, false, null);
    queueSave();
    renderSlots();
  }
  function renderSlots(){
    // reset drops
    act.targets.forEach(tg=>{
      const d = targets.querySelector('[data-did="'+tg.id+'"]');
      d.classList.remove('filled','correct','wrong');
      const old = d.querySelector('.slot'); if(old) old.remove();
      const tid = placement[tg.id];
      if(tid){
        d.classList.add('filled');
        const tk = act.tokens.find(x=>x.id===tid);
        const slot = el('div','slot','<span>'+tk.text+'</span>');
        const x = el('span','x','×'); x.title='Remove'; x.onclick=(e)=>{e.stopPropagation();returnToken(tid);};
        slot.appendChild(x); d.appendChild(slot);
      }
    });
    // tokens in pool: mark placed
    const used = Object.values(placement);
    pool.querySelectorAll('.token').forEach(tk=>{
      tk.classList.toggle('placed', used.includes(tk.dataset.tid));
      tk.draggable = !used.includes(tk.dataset.tid);
    });
    const allPlaced = act.targets.every(tg=>placement[tg.id]);
    checkBtn.disabled = !allPlaced;
  }

  grid.appendChild(poolWrap);poolWrap.appendChild(pool);
  grid.appendChild(targetsWrap);targetsWrap.appendChild(targets);
  wrap.appendChild(grid);

  const row = el('div','scenrow');
  const checkBtn = el('button','btn','Check answers'); checkBtn.disabled=true;
  const msg = el('span',null,'');
  function checkAnswers(store){
    let correct=0;
    act.targets.forEach(tg=>{
      const d = targets.querySelector('[data-did="'+tg.id+'"]');
      const ok = placement[tg.id]===tg.accept;
      d.classList.add(ok?'correct':'wrong');
      if(ok) correct++;
    });
    msg.innerHTML = correct===act.targets.length
      ? '<span style="color:var(--good)">All '+correct+' correct! ✔</span>'
      : '<span style="color:var(--warn)">'+correct+' / '+act.targets.length+' correct. Fix the red boxes.</span>';
    if(store){
      rememberMatch(k, placement, true, correct);
      queueSave();
    }
    if(correct===act.targets.length) markDone(k);
  }
  checkBtn.onclick=()=>checkAnswers(true);
  row.appendChild(msg);row.appendChild(checkBtn);
  wrap.appendChild(row);
  renderSlots();
  if(savedMatch.checked) checkAnswers(false);
  return wrap;
}

function buildQuiz(m){
  const wrap = el('div','activity quiz');
  wrap.appendChild(el('div','acttag q','✎ Quiz: check your understanding'));
  wrap.appendChild(el('h3',null,'<span class="ic">📝</span>Test yourself'));
  const k = key(m,'quiz');
  const card = el('div','card');card.style.marginTop='8px';
  let mcqTotal=0, mcqCorrect=0, mcqAnswered=0, shortConfirmed=0, shortTotal=0;
  const res = el('div','result');
  m.quiz.forEach((qq,qi)=>{
    const qKey = k+':q'+qi;
    const block = el('div',null);block.style.marginBottom='22px';
    block.appendChild(el('div','q',(qi+1)+'. '+qq.q));
    if(qq.type==='mcq'){
      mcqTotal++;
      block.appendChild(el('div','qmeta','Multiple choice: pick one'));
      const ch = el('div','choices');
      const fb = el('div','fb');
      function showMcqCorrect(selectedIndex, firstTry){
        block.dataset.locked='1';
        ch.querySelectorAll('.choice').forEach(x=>x.classList.add('locked'));
        const cb = ch.children[selectedIndex];
        if(cb) cb.classList.add('correct');
        fb.className='fb show ok';
        fb.innerHTML='<b>Correct. </b>'+qq.why;
        if(firstTry) mcqCorrect++;
        mcqAnswered++;
      }
      function showMcqNudge(selectedIndex){
        const why = (qq.wrongWhy && qq.wrongWhy[selectedIndex]) ? qq.wrongWhy[selectedIndex]+' ' : '';
        fb.className='fb show no';
        fb.innerHTML='<b>Not quite. </b>'+why+'Rule this option out and try again.';
      }
      function applyMcq(selectedIndex){
        if(block.dataset.locked)return;
        const b = ch.children[selectedIndex];
        if(b.classList.contains('wrong')) return;
        const ok = selectedIndex===qq.ans;
        const entry = recordAttempt(persistedState.responses.quiz.mcq, qKey, selectedIndex, ok);
        if(ok){
          showMcqCorrect(selectedIndex, entry.attempts===1);
          queueSave(); tally();
        } else {
          b.classList.add('wrong');
          showMcqNudge(selectedIndex);
          queueSave();
        }
      }
      qq.opts.forEach((opt,oi)=>{
        const b=el('button','choice','<span class="mk">'+String.fromCharCode(65+oi)+'</span><span>'+opt+'</span>');
        b.onclick=()=>applyMcq(oi);
        ch.appendChild(b);
      });
      block.appendChild(ch);block.appendChild(fb);
      const savedMcq = persistedState.responses.quiz.mcq[qKey];
      if(savedMcq){
        savedWrongIndices(savedMcq).forEach(i=>{ const wb=ch.children[i]; if(wb) wb.classList.add('wrong'); });
        if(savedMcq.correct && Number.isInteger(savedMcq.selectedIndex)){
          showMcqCorrect(savedMcq.selectedIndex, (savedMcq.attempts||1)===1);
        } else if(savedWrongIndices(savedMcq).length){
          showMcqNudge(Number.isInteger(savedMcq.selectedIndex) ? savedMcq.selectedIndex : savedWrongIndices(savedMcq).slice(-1)[0]);
        }
      }
    } else {
      shortTotal++;
      block.appendChild(el('div','qmeta','Short answer: write, then compare with the model answer'));
      const ta = el('textarea','short-in');ta.placeholder='Type your answer here...';
      const model = el('div','model','<div class="mh">Model answer</div>'+qq.model);
      const sc = el('div','self-check');
      const showBtn = el('button','btn ghost','Reveal model answer');
      const savedShort = persistedState.responses.quiz.short[qKey] || {text:"", revealed:false, assessment:null};
      function applyShortAssessment(value, fromRestore){
        if(sc.dataset.done) return;
        sc.dataset.done='1';
        shortConfirmed++;
        sc.classList.add('hidden');
        if(value==='covered') model.style.borderColor='var(--good)';
        rememberQuizShort(qKey, {assessment:value, revealed:true});
        if(!fromRestore){ queueSave(); tally(); }
      }
      showBtn.onclick=()=>{
        model.classList.add('show');
        showBtn.classList.add('hidden');
        sc.classList.remove('hidden');
        rememberQuizShort(qKey, {text:ta.value, revealed:true});
        queueSave();
      };
      const gotIt = el('button','btn','I covered the key points');
      const review = el('button','btn ghost','I missed some points');
      sc.classList.add('hidden');
      gotIt.onclick=()=>applyShortAssessment('covered',false);
      review.onclick=()=>applyShortAssessment('review',false);
      sc.appendChild(gotIt);sc.appendChild(review);
      block.appendChild(ta);block.appendChild(showBtn);block.appendChild(sc);block.appendChild(model);
      ta.value = savedShort.text || '';
      ta.addEventListener('input',()=>{
        rememberQuizShort(qKey, {text:ta.value});
        queueSave();
      });
      if(savedShort.revealed || savedShort.assessment){
        model.classList.add('show');
        showBtn.classList.add('hidden');
      }
      if(savedShort.assessment){
        applyShortAssessment(savedShort.assessment,true);
      }else if(savedShort.revealed){
        sc.classList.remove('hidden');
      }
    }
    card.appendChild(block);
  });
  card.appendChild(res);
  function tally(){
    const mcqDone = mcqAnswered>=mcqTotal;
    const shortDone = shortConfirmed>=shortTotal;
    if(mcqDone && shortDone){
      res.classList.add('show');
      let msg = '<div class="score">'+mcqCorrect+' / '+mcqTotal+'</div><div>multiple-choice correct on the first try</div>';
      if(shortTotal>0) msg+='<div style="margin-top:8px;color:var(--mut)">Short-answer questions reviewed against the model answers. ✔</div>';
      res.innerHTML = msg;
      const again = el('button','btn ghost','&#8635; Try this quiz again');
      again.style.marginTop='12px';
      again.onclick=()=>resetAndRerender(()=>{
        Object.keys(persistedState.responses.quiz.mcq).forEach(q=>{ if(q.indexOf(k+':q')===0) delete persistedState.responses.quiz.mcq[q]; });
        Object.keys(persistedState.responses.quiz.short).forEach(q=>{ if(q.indexOf(k+':q')===0) delete persistedState.responses.quiz.short[q]; });
        clearCompletion(k);
      });
      res.appendChild(again);
      markDone(k);
    }
  }
  tally();
  wrap.appendChild(card);
  return wrap;
}



/* ---- Steps walkthrough (connection lifecycle) ---- */
function buildSteps(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag','&#9654; '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🔌</span>'+act.title));
  wrap.appendChild(el('p','qmeta',act.instr));
  const k = key(m,'act'+actIdx);
  const saved = persistedState.responses.widgets[k] || {};
  let idx = Number.isInteger(saved.step) ? Math.min(Math.max(saved.step,0), act.steps.length-1) : 0;

  const box = el('div','stepper');
  const machines = el('div','machines');
  const srv = el('div','machine');
  srv.innerHTML='<div class="mtitle">'+(act.left||'Server')+'</div><div class="mstate" data-role="s"></div>';
  const pipe = el('div','pipezone');
  const pipeLabel = el('div','pipelabel');
  pipe.appendChild(pipeLabel);
  const cli = el('div','machine');
  cli.innerHTML='<div class="mtitle">'+(act.right||'Client')+'</div><div class="mstate" data-role="c"></div>';
  machines.appendChild(srv);machines.appendChild(pipe);machines.appendChild(cli);
  box.appendChild(machines);
  const desc = el('div','stepdesc');
  box.appendChild(desc);
  const row = el('div','steprow');
  const backBtn = el('button','btn ghost','&#8592; Back');
  const dots = el('div','dots');
  act.steps.forEach(()=>dots.appendChild(el('span')));
  const nextBtn = el('button','btn','Next &#8594;');
  row.appendChild(backBtn);row.appendChild(dots);row.appendChild(nextBtn);
  box.appendChild(row);
  wrap.appendChild(box);

  function paint(){
    const st = act.steps[idx];
    srv.querySelector('[data-role="s"]').textContent = st.s;
    cli.querySelector('[data-role="c"]').textContent = st.c;
    pipeLabel.innerHTML = st.pipe || '&nbsp;';
    desc.innerHTML = '<b>Step '+(idx+1)+' of '+act.steps.length+': '+st.t+'.</b> '+st.d;
    srv.classList.toggle('active', /server|mongod/i.test(st.t) || idx===act.steps.length-1);
    cli.classList.toggle('active', /client|bytes|close|program|reach|write|read|wrong/i.test(st.t));
    dots.querySelectorAll('span').forEach((d,i)=>{
      d.className = i<idx ? 'past' : (i===idx ? 'on' : '');
    });
    backBtn.disabled = idx===0;
    const last = idx===act.steps.length-1;
    nextBtn.disabled = last;
    nextBtn.innerHTML = last ? 'Complete &#10003;' : 'Next &#8594;';
  }
  function persist(){
    persistedState.responses.widgets[k] = {step:idx, done: idx===act.steps.length-1 || Boolean((persistedState.responses.widgets[k]||{}).done)};
    queueSave();
    if(idx===act.steps.length-1) markDone(k);
  }
  backBtn.onclick=()=>{ if(idx>0){ idx--; paint(); persist(); } };
  nextBtn.onclick=()=>{ if(idx<act.steps.length-1){ idx++; paint(); persist(); } };
  paint();
  if(idx===act.steps.length-1) markDone(k);
  return wrap;
}

/* ---- Order (build the program, tap the next line) ---- */
function buildOrder(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag q','&#9639; '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🧱</span>'+act.title));
  wrap.appendChild(el('p','qmeta',act.instr));
  const k = key(m,'act'+actIdx);
  const saved = persistedState.responses.widgets[k] || {};
  let placed = Number.isInteger(saved.placed) ? Math.min(Math.max(saved.placed,0), act.lines.length) : 0;
  let mistakes = Number.isFinite(saved.mistakes) ? saved.mistakes : 0;

  const box = el('div','orderbox');
  const built = el('div','built');
  box.appendChild(built);
  const cands = el('div','cands');
  box.appendChild(cands);
  const row = el('div','orow');
  const msg = el('span',null,'');
  const rebuildBtn = el('button','btn ghost hidden','&#8635; Build it again');
  rebuildBtn.onclick=()=>resetAndRerender(()=>{
    delete persistedState.responses.widgets[k];
    clearCompletion(k);
  });
  row.appendChild(msg);
  row.appendChild(rebuildBtn);
  box.appendChild(row);
  wrap.appendChild(box);

  // deterministic scramble: same order every load
  const order = act.lines.map((_,i)=>i).sort((a,b)=>((3*a+1)%act.lines.length)-((3*b+1)%act.lines.length));
  const candEls = {};
  order.forEach(li=>{
    const c = el('button','cand',escapeCode(act.lines[li]));
    c.onclick=()=>tap(li);
    candEls[li]=c;
    cands.appendChild(c);
  });

  function escapeCode(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function persist(){
    persistedState.responses.widgets[k] = {placed:placed, mistakes:mistakes, done: placed>=act.lines.length};
    queueSave();
  }
  function paintBuilt(){
    built.innerHTML='';
    for(let i=0;i<placed;i++){
      built.insertAdjacentHTML('beforeend','<span class="bl"><span class="ln">'+String(i+1).padStart(2,' ')+'</span>'+escapeCode(act.lines[i])+'</span>');
      if(candEls[i]) candEls[i].classList.add('used');
    }
    if(placed===0) built.innerHTML='<span class="bl" style="color:var(--mut)">Your program appears here, line by line...</span>';
    if(placed>=act.lines.length){
      msg.innerHTML='<span style="color:var(--good)">Complete! All '+act.lines.length+' lines in order'+(mistakes?', with '+mistakes+' wrong tap'+(mistakes>1?'s':'')+' along the way.':' with no wrong taps. Flawless.')+'</span>';
      markDone(k);
      rebuildBtn.classList.remove('hidden');
    } else {
      msg.textContent = placed+' / '+act.lines.length+' lines placed'+(mistakes? ' · '+mistakes+' wrong tap'+(mistakes>1?'s':''):'');
    }
  }
  function tap(li){
    if(placed>=act.lines.length) return;
    if(li===placed){
      placed++;
      persist();
      paintBuilt();
    } else {
      mistakes++;
      persist();
      const c = candEls[li];
      c.classList.add('shake');
      setTimeout(()=>c.classList.remove('shake'), 350);
      paintBuilt();
    }
  }
  paintBuilt();
  return wrap;
}

/* ---- Bytes lab (encode explorer) ---- */
function buildBytes(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag match','&#9737; '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🔤</span>'+act.title));
  wrap.appendChild(el('p','qmeta',act.instr));
  const k = key(m,'act'+actIdx);
  const saved = persistedState.responses.widgets[k] || {};

  const box = el('div','byteslab');
  const inp = el('input');
  inp.type='text'; inp.maxLength=40; inp.placeholder="Type text here, e.g. Hello";
  box.appendChild(inp);
  const chips = el('div','chips');
  (act.samples||[]).forEach(s=>{
    const b = el('button','chipbtn',s);
    b.onclick=()=>{ inp.value=s; update(); };
    chips.appendChild(b);
  });
  box.appendChild(chips);
  const out = el('div','labout');
  const cellA = el('div','labcell','<div class="lt">len(text) &middot; code points</div><div class="lv" data-v="cp">0</div>');
  const cellB = el('div','labcell','<div class="lt">len(text.encode()) &middot; UTF-8 bytes</div><div class="lv" data-v="by">0</div>');
  out.appendChild(cellA);out.appendChild(cellB);
  box.appendChild(out);
  const hex = el('div','hexrow','Bytes appear here...');
  box.appendChild(hex);
  const labmsg = el('div','labmsg','Mission: make the byte count exceed the character count. One character from the samples can do it on its own.');
  box.appendChild(labmsg);
  wrap.appendChild(box);

  const enc = new TextEncoder();
  function update(){
    const val = inp.value;
    const chars = Array.from(val);
    const cpLen = chars.length;
    const byLen = enc.encode(val).length;
    const cpEl = cellA.querySelector('[data-v="cp"]');
    const byEl = cellB.querySelector('[data-v="by"]');
    cpEl.textContent = cpLen;
    byEl.textContent = byLen;
    byEl.classList.toggle('diff', byLen>cpLen);
    if(cpLen===0){ hex.textContent='Bytes appear here...'; return; }
    let html='';
    let maxPerChar=0;
    chars.forEach(ch=>{
      const bs = enc.encode(ch);
      maxPerChar = Math.max(maxPerChar, bs.length);
      bs.forEach(b=>{
        html+='<span class="hb'+(bs.length>1?' multi':'')+'">'+b.toString(16).padStart(2,'0')+'</span>';
      });
    });
    hex.innerHTML=html;
    if(maxPerChar>=3){
      labmsg.className='labmsg win';
      labmsg.innerHTML='Mission complete: a single character in there needs '+maxPerChar+' bytes in UTF-8, yet len() counts it as one code point. That is exactly why len(\'\\u4e2d\') is 1 but len(\'\\u4e2d\'.encode()) is 3.';
      persistedState.responses.widgets[k] = {done:true};
      markDone(k);
      queueSave();
    }
  }
  inp.addEventListener('input',update);
  if(saved.done || state[k]){
    labmsg.className='labmsg win';
    labmsg.textContent='Mission complete. Keep experimenting: try mixing plain letters with multi-byte characters.';
  }
  return wrap;
}

/* ---- Python code exercises (Pyodide in a Web Worker, simulated socket module) ---- */
const PYODIDE_URL = window.PYODIDE_BASE || 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';

const PY_MOCK = String.raw`
import sys as _sysmod, types as _typesmod
import copy as _copymod

_DATABASES = {}
_CLIENTS = []

class ServerSelectionTimeoutError(Exception):
    pass

class _InsertOneResult:
    def __init__(self, _id):
        self.inserted_id = _id
        self.acknowledged = True

class _InsertManyResult:
    def __init__(self, ids):
        self.inserted_ids = ids
        self.acknowledged = True

class _UpdateResult:
    def __init__(self, matched, modified):
        self.matched_count = matched
        self.modified_count = modified
        self.acknowledged = True

class _DeleteResult:
    def __init__(self, n):
        self.deleted_count = n
        self.acknowledged = True

_OPS = ("$gt", "$gte", "$lt", "$lte", "$ne", "$in")

def _match_value(val, cond):
    for op, ref in cond.items():
        if op not in _OPS:
            raise ValueError("unsupported operator " + repr(op) + ": this simulation supports " + ", ".join(_OPS))
        if op == "$gt":
            if not (val > ref): return False
        elif op == "$gte":
            if not (val >= ref): return False
        elif op == "$lt":
            if not (val < ref): return False
        elif op == "$lte":
            if not (val <= ref): return False
        elif op == "$ne":
            if not (val != ref): return False
        elif op == "$in":
            if not isinstance(ref, (list, tuple)):
                raise TypeError("$in needs a list of allowed values, e.g. {'$in': ['red', 'blue']}")
            if val not in ref: return False
    return True

def _match(doc, query):
    if query is None:
        return True
    if not isinstance(query, dict):
        raise TypeError("a filter must be a dict, e.g. {'score': {'$gt': 80}}, got " + type(query).__name__)
    for k, cond in query.items():
        if isinstance(k, str) and k.startswith("$"):
            raise ValueError("unsupported top-level operator " + repr(k) + ": put operators inside a field, e.g. {'score': {'$gt': 80}}")
        if isinstance(cond, dict):
            if k not in doc: return False
            if not _match_value(doc[k], cond): return False
        else:
            if doc.get(k) != cond: return False
    return True

def _project(doc, projection):
    if projection is None:
        return _copymod.deepcopy(doc)
    if not isinstance(projection, dict):
        raise TypeError("a projection must be a dict, e.g. {'name': 1, '_id': 0}")
    include = [k for k, v in projection.items() if v in (1, True) and k != "_id"]
    exclude = [k for k, v in projection.items() if v in (0, False) and k != "_id"]
    if include:
        out = {}
        if projection.get("_id", 1) not in (0, False) and "_id" in doc:
            out["_id"] = doc["_id"]
        for k in include:
            if k in doc: out[k] = _copymod.deepcopy(doc[k])
        return out
    out = {k: _copymod.deepcopy(v) for k, v in doc.items() if k not in exclude}
    if projection.get("_id", 1) in (0, False):
        out.pop("_id", None)
    return out

class _Cursor:
    def __init__(self, docs, projection):
        self._docs = docs
        self._projection = projection
    def sort(self, key_or_list, direction=1):
        spec = [(key_or_list, direction)] if isinstance(key_or_list, str) else list(key_or_list)
        for k, d in reversed(spec):
            self._docs.sort(key=lambda doc: doc.get(k, 0), reverse=(d == -1))
        return self
    def limit(self, n):
        self._docs = self._docs[:n]
        return self
    def __iter__(self):
        return iter([_project(d, self._projection) for d in self._docs])

class _Collection:
    def __init__(self, dbname, name):
        self.dbname = dbname
        self.name = name
        self._docs = []
        self._next_id = 1
        self.oplog = []
    def insert_one(self, doc):
        if not isinstance(doc, dict):
            raise TypeError("insert_one() needs a dict document, e.g. {'name': 'Mei', 'score': 88}, got " + type(doc).__name__)
        d = _copymod.deepcopy(doc)
        if "_id" not in d:
            while any(x["_id"] == self._next_id for x in self._docs):
                self._next_id += 1
            d["_id"] = self._next_id
            self._next_id += 1
        elif any(x["_id"] == d["_id"] for x in self._docs):
            raise ValueError("duplicate _id " + repr(d["_id"]) + ": _id must be unique within the collection")
        self._docs.append(d)
        self.oplog.append(("insert_one", d["_id"]))
        return _InsertOneResult(d["_id"])
    def insert_many(self, docs):
        if not isinstance(docs, (list, tuple)):
            raise TypeError("insert_many() needs a list of dict documents")
        ids = []
        for doc in docs:
            ids.append(self.insert_one(doc).inserted_id)
            self.oplog.pop()
        self.oplog.append(("insert_many", len(ids)))
        return _InsertManyResult(ids)
    def find(self, query=None, projection=None):
        self.oplog.append(("find", _copymod.deepcopy(query)))
        return _Cursor([_copymod.deepcopy(d) for d in self._docs if _match(d, query)], projection)
    def find_one(self, query=None, projection=None):
        self.oplog.append(("find_one", _copymod.deepcopy(query)))
        for d in self._docs:
            if _match(d, query):
                return _project(d, projection)
        return None
    def count_documents(self, query):
        self.oplog.append(("count", _copymod.deepcopy(query)))
        return len([d for d in self._docs if _match(d, query)])
    def _apply_update(self, doc, update):
        if not isinstance(update, dict) or not update or not all(k in ("$set", "$inc") for k in update):
            raise ValueError("updates need update operators, e.g. {'$set': {'price': 5.0}}; this simulation supports $set and $inc")
        changed = False
        for k, v in update.get("$set", {}).items():
            if doc.get(k) != v:
                doc[k] = _copymod.deepcopy(v)
                changed = True
        for k, v in update.get("$inc", {}).items():
            if not isinstance(v, (int, float)):
                raise TypeError("$inc needs a number to add, got " + type(v).__name__)
            doc[k] = doc.get(k, 0) + v
            changed = True
        return changed
    def update_one(self, query, update):
        for d in self._docs:
            if _match(d, query):
                changed = self._apply_update(d, update)
                self.oplog.append(("update_one", _copymod.deepcopy(query), _copymod.deepcopy(update), 1, 1 if changed else 0))
                return _UpdateResult(1, 1 if changed else 0)
        self.oplog.append(("update_one", _copymod.deepcopy(query), _copymod.deepcopy(update), 0, 0))
        return _UpdateResult(0, 0)
    def update_many(self, query, update):
        matched = modified = 0
        for d in self._docs:
            if _match(d, query):
                matched += 1
                if self._apply_update(d, update): modified += 1
        self.oplog.append(("update_many", _copymod.deepcopy(query), _copymod.deepcopy(update), matched, modified))
        return _UpdateResult(matched, modified)
    def delete_one(self, query):
        for i, d in enumerate(self._docs):
            if _match(d, query):
                del self._docs[i]
                self.oplog.append(("delete_one", _copymod.deepcopy(query), 1))
                return _DeleteResult(1)
        self.oplog.append(("delete_one", _copymod.deepcopy(query), 0))
        return _DeleteResult(0)
    def delete_many(self, query):
        keep = [d for d in self._docs if not _match(d, query)]
        n = len(self._docs) - len(keep)
        self._docs[:] = keep
        self.oplog.append(("delete_many", _copymod.deepcopy(query), n))
        return _DeleteResult(n)
    def drop(self):
        self._docs.clear()
        self.oplog.append(("drop", None))

class _Database:
    def __init__(self, name):
        self.name = name
        self._cols = {}
    def __getitem__(self, name):
        if name not in self._cols:
            self._cols[name] = _Collection(self.name, name)
        return self._cols[name]
    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]
    def list_collection_names(self):
        return [c.name for c in self._cols.values() if c._docs]

def _get_db(name):
    if name not in _DATABASES:
        _DATABASES[name] = _Database(name)
    return _DATABASES[name]

class MongoClient:
    def __init__(self, host="localhost", port=27017, *args, **kwargs):
        h = host if isinstance(host, str) else "localhost"
        p = port
        if h.startswith("mongodb://"):
            rest = h[10:].strip("/")
            if ":" in rest:
                hp = rest.split(":")
                h = hp[0]
                try:
                    p = int(hp[1])
                except ValueError:
                    p = -1
            else:
                h = rest
        if h not in ("localhost", "127.0.0.1") or p != 27017:
            raise ServerSelectionTimeoutError("[simulated] no MongoDB server is reachable at " + repr(host) + " port " + repr(port) + ": mongod listens on localhost port 27017")
        _CLIENTS.append(self)
    def __getitem__(self, name):
        return _get_db(name)
    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return _get_db(name)
    def close(self):
        pass

def _install_pymongo():
    mod = _typesmod.ModuleType("pymongo")
    mod.MongoClient = MongoClient
    err = _typesmod.ModuleType("pymongo.errors")
    err.ServerSelectionTimeoutError = ServerSelectionTimeoutError
    mod.errors = err
    _sysmod.modules["pymongo"] = mod
    _sysmod.modules["pymongo.errors"] = err

_install_pymongo()

def input(prompt=""):
    raise RuntimeError("input() is not available in this exercise: write the values directly in your code")

def _seed(dbname, colname, docs):
    col = _get_db(dbname)[colname]
    for d in docs:
        col.insert_one(_copymod.deepcopy(d))
    col.oplog.clear()

def _col(dbname, colname):
    return _get_db(dbname)[colname]
`;

const PyRunner = {
  worker:null, ready:false, busy:false, seq:0, pending:new Map(),
  _make(){
    const src = "importScripts('"+PYODIDE_URL+"pyodide.js');\n"+
      "let ready = loadPyodide({indexURL:'"+PYODIDE_URL+"'});\n"+
      "self.onmessage = async (e)=>{\n"+
      "  const {id, script, warm} = e.data;\n"+
      "  try{\n"+
      "    const py = await ready;\n"+
      "    if(warm){ self.postMessage({id, warmed:true}); return; }\n"+
      "    let out='';\n"+
      "    py.setStdout({batched:s=>{out+=s+'\\n';}});\n"+
      "    py.setStderr({batched:s=>{out+=s+'\\n';}});\n"+
      "    const res = await py.runPythonAsync(script);\n"+
      "    self.postMessage({id, ok:true, stdout:out, verdict: res?JSON.parse(res):null});\n"+
      "  }catch(err){\n"+
      "    self.postMessage({id, ok:false, error:String((err && err.message) || err)});\n"+
      "  }\n"+
      "};";
    this.worker = new Worker(URL.createObjectURL(new Blob([src], {type:'text/javascript'})));
    this.worker.onmessage = (e)=>{
      const p = this.pending.get(e.data.id);
      if(p){ this.pending.delete(e.data.id); clearTimeout(p.timer); p.resolve(e.data); }
    };
    this.worker.onerror = ()=>{ this.kill(); };
  },
  _send(msg, timeoutMs, timeoutValue){
    if(!this.worker) this._make();
    const id = ++this.seq;
    msg.id = id;
    return new Promise((resolve)=>{
      const timer = setTimeout(()=>{
        this.pending.delete(id);
        this.kill();
        resolve(timeoutValue);
      }, timeoutMs);
      this.pending.set(id, {resolve, timer});
      this.worker.postMessage(msg);
    });
  },
  warm(){ return this._send({warm:true}, 240000, {warmed:false}); },
  run(script){ return this._send({script:script}, 15000, {ok:false, timeout:true}); },
  kill(){
    if(this.worker){ this.worker.terminate(); this.worker=null; }
    this.ready=false;
    this.pending.forEach(p=>{ clearTimeout(p.timer); p.resolve({ok:false, killed:true}); });
    this.pending.clear();
  }
};

function composeHarness(act, code){
  const checkBody = (act.check||'__result["passed"] = True').split('\n').map(l=>'    '+l).join('\n');
  return [
    'import json as __json, traceback as __tb',
    PY_MOCK,
    act.setup || '',
    '__student_src = ' + JSON.stringify(code),
    '__result = {"passed": False, "feedback": "", "error": ""}',
    '__g = globals()',
    'def __check():',
    checkBody,
    'try:',
    '    exec(compile(__student_src, "your_code.py", "exec"), __g)',
    'except BaseException:',
    '    __result["error"] = __tb.format_exc()',
    (act.checkOnError ? 'if True:' : 'if not __result["error"]:'),
    '    try:',
    '        __check()',
    '    except BaseException:',
    '        __result["error"] = "Checker error: " + __tb.format_exc()',
    '__json.dumps(__result)'
  ].join('\n');
}

function pyShortError(tb){
  const lines = String(tb).replace(/\r/g,'').split('\n').filter(l=>l!=='');
  const idx = lines.findIndex(l=>l.includes('your_code.py'));
  const kept = idx>=0 ? lines.slice(idx) : lines.slice(-4);
  return kept.join('\n');
}

function escText(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}

/* ---- Teach me: reveal a suggested solution line by line ---- */
function buildTeach(solution, onFirstOpen){
  const teachBtn = el('button','btn ghost','💡 Teach me');
  const panel = el('div','teach');
  panel.appendChild(el('div','th','Suggested solution, revealed line by line'));
  const codeEl = el('pre','tcode');
  const noteEl = el('div','tnote');
  const trow = el('div','trow');
  const prevB = el('button','btn ghost','&#8592; Previous');
  const prog = el('span','tprog','');
  const nextB = el('button','btn','Next line &#8594;');
  const hideB = el('button','btn ghost','Hide');
  trow.appendChild(prevB);trow.appendChild(prog);trow.appendChild(nextB);trow.appendChild(hideB);
  panel.appendChild(codeEl);panel.appendChild(noteEl);panel.appendChild(trow);
  let idx = 0, opened = false;
  function paint(){
    codeEl.innerHTML = solution.slice(0, idx+1).map((L,i)=>'<span'+(i===idx?' class="cur"':'')+'>'+escText(L.c)+'</span>').join('\n');
    noteEl.innerHTML = '<b>Line '+(idx+1)+':</b> '+(solution[idx].n||'');
    prog.textContent = 'Line '+(idx+1)+' of '+solution.length;
    prevB.disabled = idx===0;
    nextB.disabled = idx===solution.length-1;
    nextB.innerHTML = idx===solution.length-1 ? 'All lines shown &#10003;' : 'Next line &#8594;';
  }
  teachBtn.onclick=()=>{
    panel.classList.add('show');
    teachBtn.classList.add('hidden');
    if(!opened){ opened = true; if(onFirstOpen) onFirstOpen(); }
    paint();
  };
  hideB.onclick=()=>{ panel.classList.remove('show'); teachBtn.classList.remove('hidden'); };
  prevB.onclick=()=>{ if(idx>0){ idx--; paint(); } };
  nextB.onclick=()=>{ if(idx<solution.length-1){ idx++; paint(); } };
  return {btn:teachBtn, panel};
}

/* ---- Retry: clear an activity's saved work and rebuild the page ---- */
function resetAndRerender(clearFn){
  const y = window.scrollY;
  clearFn();
  queueSave();
  rerenderApp();
  window.scrollTo(0, y);
}
function clearCompletion(k){
  delete state[k];
  delete persistedState.completedKeys[k];
}

function buildCode(m, act, actIdx){
  const wrap = el('div','activity');
  wrap.appendChild(el('div','acttag q','&#9655; '+act.tag));
  wrap.appendChild(el('h3',null,'<span class="ic">🐍</span>'+act.title));
  const k = key(m,'act'+actIdx);
  const saved = persistedState.responses.code[k] || {};

  const box = el('div','codeact');
  box.appendChild(el('div','task',act.task));
  const ed = el('textarea','pyed');
  ed.spellcheck = false;
  ed.value = (typeof saved.code==='string' && saved.code) ? saved.code : act.starter;
  ed.addEventListener('keydown',e=>{
    if(e.key==='Tab'){
      e.preventDefault();
      const s=ed.selectionStart, epos=ed.selectionEnd;
      ed.value=ed.value.slice(0,s)+'    '+ed.value.slice(epos);
      ed.selectionStart=ed.selectionEnd=s+4;
    }
  });
  ed.addEventListener('input',()=>{ rememberCode(k,{code:ed.value}); queueSave(); });
  box.appendChild(ed);

  const row = el('div','crow');
  const runBtn = el('button','btn','&#9654; Run code');
  const resetBtn = el('button','btn ghost','Reset code');
  const status = el('span','cstatus','Runs Python in your browser; nothing to install.');
  row.appendChild(runBtn);row.appendChild(resetBtn);
  let teach = null;
  if(act.solution){
    teach = buildTeach(act.solution, ()=>{ rememberCode(k,{teachUsed:true}); queueSave(); });
    row.appendChild(teach.btn);
  }
  row.appendChild(status);
  box.appendChild(row);
  const out = el('pre','pyout');
  box.appendChild(out);
  const fb = el('div','fb');
  box.appendChild(fb);
  if(teach) box.appendChild(teach.panel);
  wrap.appendChild(box);

  function setStatus(txt, cls){ status.textContent=txt; status.className='cstatus'+(cls?' '+cls:''); }
  function showPass(msg){ fb.className='fb show ok'; fb.innerHTML='<b>Passed. </b>'+(msg||'All checks passed.'); markDone(k); }
  function showFail(msg){ fb.className='fb show no'; fb.innerHTML='<b>Not yet. </b>'+msg; }

  resetBtn.onclick=()=>{
    ed.value=act.starter;
    rememberCode(k,{code:act.starter});
    queueSave();
    fb.className='fb'; out.className='pyout';
    setStatus('Code reset to the starter.','');
  };

  runBtn.onclick=async ()=>{
    if(PyRunner.busy) return;
    PyRunner.busy = true; runBtn.disabled = true;
    fb.className='fb'; out.className='pyout'; out.textContent='';
    try{
      if(!PyRunner.ready){
        setStatus('Loading the Python runtime (about 10 MB, first run only)...','run');
        const w = await PyRunner.warm();
        if(!w || !w.warmed){ setStatus('Could not load the Python runtime. Check your connection and run again.','bad'); return; }
        PyRunner.ready = true;
      }
      setStatus('Running your code...','run');
      const res = await PyRunner.run(composeHarness(act, ed.value));
      if(res.timeout || res.killed){
        setStatus('Stopped after 15 seconds.','bad');
        showFail('Your program ran forever, so it was stopped. A loop never ended: check its condition. If you are looping on recv(), stop once the end marker is inside your accumulated data.');
        rememberCode(k,{code:ed.value, passed:false}); queueSave();
        return;
      }
      if(!res.ok){ setStatus('Something went wrong while running.','bad'); showFail(escText(res.error||'Unknown error. Run again.')); return; }
      const v = res.verdict || {};
      let outHtml = res.stdout && res.stdout.trim() ? escText(res.stdout) : '';
      if(v.error){
        outHtml += (outHtml?'\n':'')+'<span class="perr">'+escText(pyShortError(v.error))+'</span>';
        setStatus('Your code raised an error.','bad');
        showFail('Read the message above: the last line names the problem, and the your_code.py line number shows where it happened.');
        rememberCode(k,{code:ed.value, passed:false}); queueSave();
      } else if(v.passed){
        setStatus('All checks passed.','ok');
        showPass(v.feedback);
        rememberCode(k,{code:ed.value, passed:true}); queueSave();
      } else {
        setStatus('Ran without errors, but not all checks passed.','bad');
        showFail(v.feedback || 'Check the task requirements again.');
        rememberCode(k,{code:ed.value, passed:false}); queueSave();
      }
      if(outHtml){ out.innerHTML=outHtml; out.className='pyout show'; }
    } finally {
      PyRunner.busy = false; runBtn.disabled = false;
    }
  };

  if(saved.passed || state[k]){
    fb.className='fb show ok';
    fb.innerHTML='<b>Passed earlier. </b>Your accepted code is loaded above; feel free to keep experimenting.';
  }
  return wrap;
}

function gradeBand(pct){
  if(pct>=80) return {g:"A", c:"var(--good)", bg:"rgba(63,185,80,.15)", msg:"Distinction: exam-ready mastery of NoSQL databases."};
  if(pct>=70) return {g:"B", c:"#7ee787", bg:"rgba(63,185,80,.1)", msg:"Strong: a few refinements and you are there."};
  if(pct>=60) return {g:"C", c:"var(--accent)", bg:"rgba(77,208,225,.12)", msg:"Solid grasp: revisit the topics you dropped marks on."};
  if(pct>=50) return {g:"D", c:"var(--warn)", bg:"rgba(227,179,65,.12)", msg:"Passing: review the mark schemes and try again."};
  if(pct>=40) return {g:"E", c:"#ffab70", bg:"rgba(255,158,100,.12)", msg:"Borderline: re-read the topic notes, then retake."};
  return {g:"U", c:"var(--bad)", bg:"rgba(248,98,77,.12)", msg:"Keep going: work through each module, then return here."};
}

function schemeSum(q){ return q.scheme.reduce((x,s)=>x+s.m,0); }
const AMARKS = CHALLENGE.sectionA.length;
const BMARKS = CHALLENGE.sectionB.reduce((x,q)=>x+schemeSum(q),0);
const CMARKS = CHALLENGE.sectionC ? CHALLENGE.sectionC.marks : 0;
const TMARKS = AMARKS + BMARKS + CMARKS;

function buildChallenge(){
  const CKEY = "challenge-final";
  const savedChallenge = rememberChallenge();
  const sec = el('section','challenge');sec.id='challenge';
  const w = el('div',null);
  w.appendChild(el('div','trophy','🏆 Final challenge · all six topics'));
  w.appendChild(el('h2',null,'Knowledge and Understanding Check'));
  w.appendChild(el('div','lo','Pulls from LO 3.3.6, 3.3.7 and 3.3.8, all six topics brought together in one check.'));

  const intro = el('div','exam-intro');
  intro.innerHTML='<h3 style="font-size:1.1rem;margin-bottom:6px">📄 Before you start</h3>'+
    '<p style="color:var(--mut)">Section A is '+AMARKS+' multiple-choice questions (1 mark each). Section B is '+CHALLENGE.sectionB.length+' structured questions ('+BMARKS+' marks). Section C is one programming task ('+CMARKS+' marks), auto-marked in your browser each time you run it, with partial credit per criterion. Run Section C before submitting: unrun code scores zero. Then submit to auto-mark Section A and self-mark Section B against the mark scheme.</p>'+
    '<div class="facts"><span><b>'+TMARKS+'</b> marks</span><span><b>'+(AMARKS+CHALLENGE.sectionB.length+1)+'</b> questions</span><span>Suggested <b>'+CHALLENGE.timerMins+' min</b></span><span>All <b>6</b> topics</span></div>';
  const startWrap = el('div',null);
  const startBtn = el('button','btn','Start the challenge');
  const noTimer = el('button','btn ghost','Practice without timer');
  startWrap.style.display='flex';startWrap.style.gap='12px';startWrap.style.flexWrap='wrap';
  startWrap.appendChild(startBtn);startWrap.appendChild(noTimer);
  intro.appendChild(startWrap);
  w.appendChild(intro);

  // timer bar
  const timerbar = el('div','timerbar');
  const tLabel = el('span',null,'Time remaining');tLabel.style.color='var(--mut)';tLabel.style.fontSize='.85rem';
  const tVal = el('span','t','25:00');
  timerbar.appendChild(tLabel);timerbar.appendChild(tVal);
  w.appendChild(timerbar);

  // exam body
  const body = el('div','exam-body');
  const selected = savedChallenge.sectionA ? {...savedChallenge.sectionA} : {};   // A-index -> chosen option
  const schemeMarks = {}; // B-index -> marks awarded

  body.appendChild(el('div','sec-head','Section A: Multiple choice ('+AMARKS+' marks)'));
  CHALLENGE.sectionA.forEach((q,i)=>{
    const c = el('div','eq');
    const head = el('div','qhead');
    head.appendChild(el('div','qtext',(i+1)+'. '+q.q));
    head.appendChild(el('span','marks','1 mark'));
    c.appendChild(head);
    c.appendChild(el('div','topic-tag',q.topic));
    q.opts.forEach((opt,oi)=>{
      const b = el('button','opt','<span class="rk">'+String.fromCharCode(65+oi)+'</span><span>'+opt+'</span>');
      b.onclick=()=>{
        if(body.dataset.submitted) return;
        selected[i]=oi;
        savedChallenge.sectionA[i]=oi;
        savedChallenge.started = true;
        c.querySelectorAll('.opt').forEach(x=>x.classList.remove('sel'));
        b.classList.add('sel');
        queueSave();
      };
      if(Number(selected[i])===oi) b.classList.add('sel');
      c.appendChild(b);
    });
    const fb = el('div','eq-fb');
    c.appendChild(fb);
    c._fb=fb; c._q=q; c._idx=i;
    body.appendChild(c);
  });

  body.appendChild(el('div','sec-head','Section B: Structured questions ('+BMARKS+' marks)'));
  CHALLENGE.sectionB.forEach((q,i)=>{
    const c = el('div','eq');
    const head = el('div','qhead');
    head.appendChild(el('div','qtext',(i+6)+'. '+q.q));
    head.appendChild(el('span','marks',schemeSum(q)+' marks'));
    c.appendChild(head);
    c.appendChild(el('div','topic-tag',q.topic));
    const ta = el('textarea','short-in');ta.placeholder='Write your answer...';ta.style.marginTop='10px';
    ta.value = savedChallenge.sectionBTexts && savedChallenge.sectionBTexts[i] ? savedChallenge.sectionBTexts[i] : '';
    ta.addEventListener('input',()=>{
      savedChallenge.sectionBTexts[i]=ta.value;
      savedChallenge.started = true;
      queueSave();
    });
    c.appendChild(ta);
    const scheme = el('div','scheme');
    scheme.appendChild(el('div','sh','Mark scheme: tick each point you covered'));
    q.scheme.forEach((s,si)=>{
      const lab = el('label','spt');
      lab.innerHTML='<input type="checkbox"><span>'+s.pt+'</span><span class="m">'+s.m+' mk</span>';
      const input = lab.querySelector('input');
      input.checked = Array.isArray(savedChallenge.schemeChecks && savedChallenge.schemeChecks[i]) && savedChallenge.schemeChecks[i].includes(si);
      input.onchange=()=>{
        recomputeScheme(i,q,scheme);
        savedChallenge.started = true;
        updateScore();
        queueSave();
      };
      scheme.appendChild(lab);
    });
    c.appendChild(scheme);
    c._scheme=scheme;
    body.appendChild(c);
  });

  // Section C: programming task (auto-marked via Pyodide)
  const CQ = CHALLENGE.sectionC;
  let cEd=null, cRun=null, cStatus=null, cOut=null, cBrk=null;
  const savedC = savedChallenge.sectionC || (savedChallenge.sectionC = {code:"", marks:null, crit:null});
  if(CQ){
    body.appendChild(el('div','sec-head','Section C: Programming task ('+CMARKS+' marks)'));
    const cEq = el('div','eq');
    const cHead = el('div','qhead');
    cHead.appendChild(el('div','qtext',(AMARKS+CHALLENGE.sectionB.length+1)+'. '+CQ.q));
    cHead.appendChild(el('span','marks',CMARKS+' marks'));
    cEq.appendChild(cHead);
    cEq.appendChild(el('div','topic-tag',CQ.topic));
    const cTask = el('div','task',CQ.task);
    cTask.style.margin='10px 0 6px';
    cTask.style.fontSize='.9rem';
    cEq.appendChild(cTask);
    cEd = el('textarea','pyed');
    cEd.spellcheck=false;
    cEd.style.minHeight='240px';
    cEd.value = savedC.code || CQ.starter;
    cEd.addEventListener('keydown',e=>{
      if(e.key==='Tab'){
        e.preventDefault();
        const s=cEd.selectionStart, epos=cEd.selectionEnd;
        cEd.value=cEd.value.slice(0,s)+'    '+cEd.value.slice(epos);
        cEd.selectionStart=cEd.selectionEnd=s+4;
      }
    });
    cEd.addEventListener('input',()=>{ savedC.code=cEd.value; savedChallenge.started=true; queueSave(); });
    cEq.appendChild(cEd);
    const cRow = el('div','crow');
    cRow.style.display='flex';cRow.style.gap='10px';cRow.style.alignItems='center';cRow.style.marginTop='10px';cRow.style.flexWrap='wrap';
    cRun = el('button','btn','&#9654; Run &amp; mark Section C');
    cStatus = el('span','cstatus','Auto-marked each time you run it.');
    cRow.appendChild(cRun);
    if(CQ.solution){
      const cTeach = buildTeach(CQ.solution, ()=>{ savedC.teachUsed = true; savedChallenge.started = true; queueSave(); });
      cRow.appendChild(cTeach.btn);
      cEq.appendChild(cRow);
      cOut = el('pre','pyout');
      cEq.appendChild(cOut);
      cEq.appendChild(cTeach.panel);
    } else {
      cEq.appendChild(cRow);
      cOut = el('pre','pyout');
      cEq.appendChild(cOut);
    }
    cRow.appendChild(cStatus);
    cBrk = el('div','scheme');
    cEq.appendChild(cBrk);
    body.appendChild(cEq);

    const renderCrit = ()=>{
      cBrk.innerHTML='';
      if(!Array.isArray(savedC.crit)){ cBrk.classList.remove('show'); return; }
      cBrk.classList.add('show');
      cBrk.appendChild(el('div','sh','Auto-marked: '+savedC.marks+' / '+CMARKS+' marks'));
      savedC.crit.forEach(c=>{
        const full = c[1]>=c[2], none = c[1]<=0;
        const row = el('div','spt');
        row.innerHTML='<span style="font-weight:700;color:'+(full?'var(--good)':(none?'var(--bad)':'var(--warn)'))+'">'+(full?'✓':(none?'✗':'◐'))+'</span><span>'+c[0]+'</span><span class="m">'+c[1]+' / '+c[2]+' mk</span>';
        cBrk.appendChild(row);
      });
    };
    renderCrit();

    cRun.onclick = async ()=>{
      if(body.dataset.submitted || PyRunner.busy) return;
      PyRunner.busy = true; cRun.disabled = true;
      cOut.className='pyout'; cOut.textContent='';
      try{
        if(!PyRunner.ready){
          cStatus.textContent='Loading the Python runtime (about 10 MB, first run only)...'; cStatus.className='cstatus run';
          const w = await PyRunner.warm();
          if(!w || !w.warmed){ cStatus.textContent='Could not load the Python runtime. Check your connection and run again.'; cStatus.className='cstatus bad'; return; }
          PyRunner.ready = true;
        }
        cStatus.textContent='Running and marking...'; cStatus.className='cstatus run';
        const res = await PyRunner.run(composeHarness(CQ, cEd.value));
        if(res.timeout || res.killed){
          cStatus.textContent='Stopped after 15 seconds: a loop never ended.'; cStatus.className='cstatus bad';
          cOut.textContent='The program ran forever, so it was stopped and no marks were awarded for this run. Check every loop condition: the message loop must end at b\'quit\\n\', and each recv() loop must stop once the marker is inside the data.';
          cOut.className='pyout show';
          return;
        }
        if(!res.ok){ cStatus.textContent='Something went wrong while running.'; cStatus.className='cstatus bad'; return; }
        const v = res.verdict || {};
        savedC.marks = Number.isFinite(v.marks) ? v.marks : 0;
        savedC.crit = Array.isArray(v.crit) ? v.crit : null;
        savedC.code = cEd.value;
        savedChallenge.started = true;
        let outHtml = res.stdout && res.stdout.trim() ? escText(res.stdout) : '';
        if(v.error) outHtml += (outHtml?'\n':'')+'<span class="perr">'+escText(pyShortError(v.error))+'</span>';
        if(v.feedback) outHtml += (outHtml?'\n':'')+escText(v.feedback);
        if(outHtml){ cOut.innerHTML=outHtml; cOut.className='pyout show'; }
        cStatus.textContent = savedC.marks+' / '+CMARKS+' marks'+(savedC.marks===CMARKS?': full marks.':'.');
        cStatus.className = 'cstatus '+(savedC.marks===CMARKS?'ok':(savedC.marks>0?'run':'bad'));
        renderCrit();
        updateScore();
        queueSave();
      } finally {
        PyRunner.busy=false;
        cRun.disabled = !!body.dataset.submitted;
      }
    };
  }

  // actions
  const actions = el('div','exam-actions');
  const submitBtn = el('button','btn','Submit &amp; mark');
  actions.appendChild(submitBtn);
  const retakeBtn = el('button','btn ghost hidden','&#8635; Retake the challenge (clears this attempt)');
  retakeBtn.onclick=()=>resetAndRerender(()=>{
    persistedState.responses.challenge = createEmptyPersistedState().responses.challenge;
    clearCompletion(CKEY);
  });
  actions.appendChild(retakeBtn);
  const note = el('div','hint-note','Section A is marked automatically. For Section B, tick the mark-scheme points your written answer genuinely covered; this mirrors how examiners award marks. Section C counts the marks from your most recent run.');
  body.appendChild(actions);
  body.appendChild(note);

  // scoreboard
  const board = el('div','scoreboard');
  body.appendChild(board);
  w.appendChild(body);

  const pill = el('div','done-pill','✔ Final challenge completed');
  pill.dataset.pill='challenge';
  w.appendChild(pill);

  sec.appendChild(w);

  function recomputeScheme(i,q,scheme){
    let m=0;
    const checkedIndexes = [];
    scheme.querySelectorAll('.spt').forEach((row,ri)=>{
      if(row.querySelector('input').checked){
        m+=q.scheme[ri].m;
        checkedIndexes.push(ri);
      }
    });
    schemeMarks[i]=m;
    savedChallenge.schemeChecks[i]=checkedIndexes;
  }
  function sectionAScore(){
    let s=0; CHALLENGE.sectionA.forEach((q,i)=>{ if(selected[i]===q.ans) s++; }); return s;
  }
  function updateScore(){
    const a = sectionAScore();
    const b = Object.values(schemeMarks).reduce((x,y)=>x+y,0);
    const c = (savedC && Number.isFinite(savedC.marks)) ? savedC.marks : 0;
    const total = a+b+c;
    const pct = Math.round(total/TMARKS*100);
    const band = gradeBand(pct);
    savedChallenge.score = total;
    savedChallenge.pct = pct;
    savedChallenge.sectionAScore = a;
    savedChallenge.sectionBScore = b;
    savedChallenge.grade = band.g;
    board.classList.add('show');
    board.innerHTML='<div class="big">'+total+' / '+TMARKS+'</div>'+
      '<div>marks · '+pct+'%</div>'+
      '<div class="grade" style="color:'+band.c+';background:'+band.bg+'">Grade '+band.g+'</div>'+
      '<div class="brk">Section A: '+a+'/'+AMARKS+' &nbsp;·&nbsp; Section B: '+b+'/'+BMARKS+(CQ?' &nbsp;·&nbsp; Section C: '+c+'/'+CMARKS:'')+'</div>'+
      '<div class="brk" style="color:'+band.c+'">'+band.msg+'</div>';
    return {a,b,c,total,pct,band};
  }

  let timerId=null;
  function begin(withTimer){
    intro.style.display='none';
    body.classList.add('show');
    savedChallenge.started = true;
    savedChallenge.timerMode = withTimer ? 'timed' : 'practice';
    queueSave();
    if(withTimer){
      timerbar.classList.add('show');
      let left = CHALLENGE.timerMins*60;
      const tick=()=>{
        const mm=String(Math.floor(left/60)).padStart(2,'0');
        const ss=String(left%60).padStart(2,'0');
        tVal.textContent=mm+':'+ss;
        tVal.classList.toggle('low', left<=60);
        if(left<=0){ clearInterval(timerId); tVal.textContent="Time's up"; tVal.classList.add('low'); }
        left--;
      };
      tick(); timerId=setInterval(tick,1000);
    }
    body.scrollIntoView({behavior:'smooth',block:'start'});
  }
  startBtn.onclick=()=>begin(true);
  noTimer.onclick=()=>begin(false);

  function finalizeSubmission(persist){
    body.dataset.submitted='1';
    if(timerId) clearInterval(timerId);
    // mark Section A
    body.querySelectorAll('.eq').forEach(c=>{
      if(c._q){
        const q=c._q, idx=c._idx;
        c.querySelectorAll('.opt').forEach((opt,oi)=>{
          opt.classList.add('locked');
          if(oi===q.ans) opt.classList.add(selected[idx]===oi?'correct':'missed');
          else if(selected[idx]===oi) opt.classList.add('wrong');
        });
        const ok=selected[idx]===q.ans;
        c._fb.className='eq-fb show';
        c._fb.innerHTML='<b>'+(ok?'Correct (+1). ':(selected[idx]==null?'Not answered. ':'Incorrect. '))+'</b>'+q.why;
      }
      if(c._scheme) c._scheme.classList.add('show');
    });
    if(cEd){ cEd.readOnly = true; }
    if(cRun){ cRun.disabled = true; }
    if(cStatus && !Number.isFinite(savedC.marks)){ cStatus.textContent='Not run before submission: 0 marks.'; cStatus.className='cstatus bad'; }
    submitBtn.disabled=true; submitBtn.textContent='Submitted';
    retakeBtn.classList.remove('hidden');
    updateScore();
    savedChallenge.submitted = true;
    markDone(CKEY);
    const nb=document.querySelector('[data-nav="challenge"]'); if(nb) nb.classList.add('done');
    const pill=sec.querySelector('[data-pill="challenge"]'); if(pill) pill.classList.add('show');
    if(persist){
      board.scrollIntoView({behavior:'smooth',block:'center'});
      queueSave();
    }
  }
  submitBtn.onclick=()=>finalizeSubmission(true);

  CHALLENGE.sectionB.forEach((q,i)=>{
    const eq = body.querySelectorAll('.eq')[CHALLENGE.sectionA.length + i];
    recomputeScheme(i,q,eq._scheme);
  });
  if(savedChallenge.started){
    intro.style.display='none';
    body.classList.add('show');
    if(savedChallenge.timerMode==='timed'){
      timerbar.classList.add('show');
      tVal.textContent='Saved session';
    }
    if(Object.keys(savedChallenge.schemeChecks || {}).length || Number.isFinite(savedC.marks)) updateScore();
  }
  if(savedChallenge.submitted){
    finalizeSubmission(false);
  }

  return sec;
}

/* ============ RENDER ============ */
function render(){
  const main = document.getElementById('main');
  const nav = document.getElementById('navinner');
  MODULES.forEach(m=>{
    // nav button
    const nb = el('button',null,'<span class="dot"></span>'+m.num+'. '+m.title.replace('&amp;','&'));
    nb.dataset.nav=m.id;
    nb.onclick=()=>document.getElementById(m.id).scrollIntoView({behavior:'smooth',block:'start'});
    nav.appendChild(nb);

    const sec = el('section','module');sec.id=m.id;
    const w = el('div',null);
    w.appendChild(el('div','eyebrow','<span class="num">'+m.num+'</span> Topic '+m.num));
    w.appendChild(el('h2',null,m.title));
    w.appendChild(el('div','lo',m.lo));

    // learn card
    const learn = el('div','card learn');
    learn.appendChild(el('h3',null,'<span class="ic">📖</span>Learn the essentials'));
    learn.insertAdjacentHTML('beforeend',m.learn);
    (m.expanders||[]).forEach(ex=>{
      const d=el('details','exp');
      d.innerHTML='<summary>'+ex.t+'</summary><div class="body">'+ex.b+'</div>';
      learn.appendChild(d);
    });
    w.appendChild(learn);

    // activities
    (m.activities||[]).forEach((act,ai)=>{
      totalActivities++;
      if(act.type==='scenario') w.appendChild(buildScenario(m,act,ai));
      else if(act.type==='match') w.appendChild(buildMatch(m,act,ai));
      else if(act.type==='steps') w.appendChild(buildSteps(m,act,ai));
      else if(act.type==='order') w.appendChild(buildOrder(m,act,ai));
      else if(act.type==='bytes') w.appendChild(buildBytes(m,act,ai));
      else if(act.type==='code') w.appendChild(buildCode(m,act,ai));
    });
    // quiz
    if(m.quiz&&m.quiz.length){ totalActivities++; w.appendChild(buildQuiz(m)); }

    // done pill
    const pill = el('div','done-pill','✔ Topic '+m.num+' complete');
    pill.dataset.pill=m.id;
    w.appendChild(pill);

    sec.appendChild(w);
    main.appendChild(sec);
  });

  // final challenge nav + section
  const cb = el('button',null,'<span class="dot"></span>🏆 Final Challenge');
  cb.dataset.nav='challenge';
  cb.onclick=()=>document.getElementById('challenge').scrollIntoView({behavior:'smooth',block:'start'});
  nav.appendChild(cb);
  totalActivities++;
  main.appendChild(buildChallenge());

  refreshProgress();
}

/* nav active highlight on scroll */
function initScrollSpy(){
  const opts={rootMargin:'-30% 0px -60% 0px'};
  const obs=new IntersectionObserver(entries=>{
    entries.forEach(e=>{
      if(e.isIntersecting){
        document.querySelectorAll('#modnav button').forEach(b=>b.classList.remove('active'));
        const btn=document.querySelector('[data-nav="'+e.target.id+'"]');
        if(btn)btn.classList.add('active');
      }
    });
  },opts);
  MODULES.forEach(m=>{const s=document.getElementById(m.id);if(s)obs.observe(s);});
  const ch=document.getElementById('challenge');if(ch)obs.observe(ch);
}

document.getElementById('signOutBtn').onclick=()=>{
  signOut().catch(err=>setAuthNote('Sign-out failed: '+err.message, 'bad'));
};

document.getElementById('resetBtn').onclick=async ()=>{
  clearLocalProgress();
  if(authUser){
    try{
      await fetchJson('/api/student/state?module='+encodeURIComponent(MODULE_SLUG), {
        method:'DELETE',
        credentials:'include'
      });
      setAuthNote('Saved progress cleared.', 'ok');
    }catch(err){
      setAuthNote('Reset failed: '+err.message, 'bad');
    }
  }
  rerenderApp();
  window.scrollTo({top:0,behavior:'smooth'});
};

bootstrap();
