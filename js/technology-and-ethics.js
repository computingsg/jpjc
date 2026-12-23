/* ============ AUTH + PERSISTENCE ============ */
const MODULE_SLUG = "technology-and-ethics";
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
      quiz:{mcq:{},short:{}},
      challenge:{
        started:false,
        timerMode:null,
        submitted:false,
        sectionA:{},
        sectionBTexts:{},
        schemeChecks:{},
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
      if(answered>=total) markDone(k);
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
      markDone(k);
    }
  }
  tally();
  wrap.appendChild(card);
  return wrap;
}



function gradeBand(pct){
  if(pct>=80) return {g:"A", c:"var(--good)", bg:"rgba(63,185,80,.15)", msg:"Distinction: exam-ready mastery of Technology & Ethics."};
  if(pct>=70) return {g:"B", c:"#7ee787", bg:"rgba(63,185,80,.1)", msg:"Strong: a few refinements and you are there."};
  if(pct>=60) return {g:"C", c:"var(--accent)", bg:"rgba(77,208,225,.12)", msg:"Solid grasp: revisit the topics you dropped marks on."};
  if(pct>=50) return {g:"D", c:"var(--warn)", bg:"rgba(227,179,65,.12)", msg:"Passing: review the mark schemes and try again."};
  if(pct>=40) return {g:"E", c:"#ffab70", bg:"rgba(255,158,100,.12)", msg:"Borderline: re-read the topic notes, then retake."};
  return {g:"U", c:"var(--bad)", bg:"rgba(248,98,77,.12)", msg:"Keep going: work through each module, then return here."};
}

function schemeSum(q){ return q.scheme.reduce((x,s)=>x+s.m,0); }
const AMARKS = CHALLENGE.sectionA.length;
const BMARKS = CHALLENGE.sectionB.reduce((x,q)=>x+schemeSum(q),0);
const TMARKS = AMARKS + BMARKS;

function buildChallenge(){
  const CKEY = "challenge-final";
  const savedChallenge = rememberChallenge();
  const sec = el('section','challenge');sec.id='challenge';
  const w = el('div',null);
  w.appendChild(el('div','trophy','🏆 Final challenge · all five topics'));
  w.appendChild(el('h2',null,'Knowledge and Understanding Check'));
  w.appendChild(el('div','lo','Pulls from LO 3.3.9, 3.3.10, 3.3.13, 3.4.1, 3.4.2, 3.4.3, all five topics brought together in one check.'));

  const intro = el('div','exam-intro');
  intro.innerHTML='<h3 style="font-size:1.1rem;margin-bottom:6px">📄 Before you start</h3>'+
    '<p style="color:var(--mut)">Section A is '+AMARKS+' multiple-choice questions (1 mark each). Section B is '+CHALLENGE.sectionB.length+' structured questions ('+BMARKS+' marks). Answer everything, then submit to auto-mark Section A and self-mark Section B against the official-style mark scheme.</p>'+
    '<div class="facts"><span><b>'+TMARKS+'</b> marks</span><span><b>'+(AMARKS+CHALLENGE.sectionB.length)+'</b> questions</span><span>Suggested <b>'+CHALLENGE.timerMins+' min</b></span><span>All <b>5</b> topics</span></div>';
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

  // actions
  const actions = el('div','exam-actions');
  const submitBtn = el('button','btn','Submit &amp; mark');
  actions.appendChild(submitBtn);
  const note = el('div','hint-note','Section A is marked automatically. For Section B, tick the mark-scheme points your written answer genuinely covered; this mirrors how examiners award marks.');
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
    const total = a+b;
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
      '<div class="brk">Section A: '+a+'/'+AMARKS+' &nbsp;·&nbsp; Section B: '+b+'/'+BMARKS+'</div>'+
      '<div class="brk" style="color:'+band.c+'">'+band.msg+'</div>';
    return {a,b,total,pct,band};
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
    submitBtn.disabled=true; submitBtn.textContent='Submitted';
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
    if(Object.keys(savedChallenge.schemeChecks || {}).length) updateScore();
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
