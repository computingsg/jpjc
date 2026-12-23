    const MODULE_ORDER = ["technology-and-ethics", "socket-programming", "nosql"];
    const REGISTRY = window.MODULE_REGISTRY || {};
    let currentSlug = "technology-and-ethics";
    const MODS = () => REGISTRY[currentSlug].MODULES;
    const CHAL = () => REGISTRY[currentSlug].CHALLENGE;
    const teacherStatus = document.getElementById("teacherStatus");
    const errorBox = document.getElementById("errorBox");
    const emptyBox = document.getElementById("emptyBox");
    const refreshBtn = document.getElementById("refreshBtn");
    const overviewView = document.getElementById("overviewView");
    const detailView = document.getElementById("detailView");

    function showError(m){ errorBox.hidden=false; errorBox.textContent=m; }
    function clearError(){ errorBox.hidden=true; errorBox.textContent=""; }
    function escapeHtml(v){
      return String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
    }
    const schemeSum = q => q.scheme.reduce((x,s)=>x+s.m,0);
    const totalActivities = () => MODS().reduce((n,m)=>n+(m.activities||[]).length+((m.quiz&&m.quiz.length)?1:0),0) + 1;
    const chTotal = () => CHAL().sectionA.length + CHAL().sectionB.reduce((x,q)=>x+schemeSum(q),0) + (CHAL().sectionC?CHAL().sectionC.marks:0);
    const codeTotal = () => MODS().reduce((n,m)=>n+(m.activities||[]).filter(a=>a.type==='code').length,0);
    function pickLetter(i){ return String.fromCharCode(65+i); }
    function pct(n,d){ return d? Math.round(n/d*100) : 0; }

    // ---- module tabs ----
    function renderTabs(){
      document.getElementById('modTabs').innerHTML = MODULE_ORDER.map(slug=>
        '<button type="button" data-slug="'+slug+'" class="'+(slug===currentSlug?'active':'')+'">'+escapeHtml(REGISTRY[slug].label)+'</button>').join('');
      document.getElementById('backToModule').href = REGISTRY[currentSlug].page;
      document.querySelectorAll('#modTabs button').forEach(b=>{
        b.addEventListener('click', ()=>{ location.hash = '#module='+b.dataset.slug; });
      });
    }

    function attemptsOf(saved){
      if(!saved) return 0;
      if(Number.isFinite(saved.attempts)) return saved.attempts;
      const wrongs = Array.isArray(saved.wrongIndices)?saved.wrongIndices.length:(saved.correct===false?1:0);
      return wrongs + (saved.correct?1:0);
    }
    function attemptBadge(saved){
      const att = attemptsOf(saved) || 1;
      if(saved.correct){
        return '<span class="badge ok">'+(att<=1?'Correct (first try)':'Correct (attempt '+att+')')+'</span>';
      }
      return '<span class="badge no">Not yet correct ('+att+' attempt'+(att===1?'':'s')+')</span>';
    }

    function hasWork(state){
      if(!state) return false;
      if(state.completedKeys && Object.values(state.completedKeys).some(Boolean)) return true;
      const r=state.responses||{};
      if(Object.keys(r.scenarios||{}).length) return true;
      if(Object.keys(r.matches||{}).length) return true;
      if(Object.keys(r.widgets||{}).length) return true;
      if(Object.values(r.code||{}).some(c=>c && (c.code||'').trim())) return true;
      const q=r.quiz||{};
      if(Object.keys(q.mcq||{}).length || Object.keys(q.short||{}).length) return true;
      if((r.challenge||{}).started) return true;
      return false;
    }

    function studentMetrics(state){
      const done = Object.values((state&&state.completedKeys)||{}).filter(Boolean).length;
      const r=(state&&state.responses)||{};
      const mcqStore=(r.quiz||{}).mcq||{};
      let mcqFirst=0, mcqEven=0, mcqTried=0;
      MODS().forEach(m=>(m.quiz||[]).forEach((q,qi)=>{
        if(q.type!=='mcq')return;
        const s=mcqStore[m.id+'-quiz:q'+qi];
        if(!s || attemptsOf(s)===0) return;
        mcqTried++;
        if(s.correct){ mcqEven++; if(attemptsOf(s)<=1) mcqFirst++; }
      }));
      let codeTried=0, codePassed=0, teachUses=0;
      MODS().forEach(m=>(m.activities||[]).forEach((act,ai)=>{
        if(act.type!=='code') return;
        const c=(r.code||{})[m.id+'-act'+ai];
        if(!c) return;
        if((c.code||'').trim()) codeTried++;
        if(c.passed) codePassed++;
        if(c.teachUsed) teachUses++;
      }));
      const ch=r.challenge||{};
      const sc=ch.sectionC||{};
      if(sc.teachUsed) teachUses++;
      return {
        done, donePct:pct(done,totalActivities()),
        mcqTried, mcqFirst, mcqEven,
        codeTried, codePassed, teachUses,
        chSubmitted:Boolean(ch.submitted),
        chScore:Number.isFinite(ch.score)?ch.score:null
      };
    }

    // ---- item definitions for question analysis ----
    function buildItemDefs(){
      const items=[]; let order=0;
      MODS().forEach(m=>{
        (m.activities||[]).forEach((act,ai)=>{
          const actKey=m.id+'-act'+ai;
          if(act.type==='scenario'){
            act.cards.forEach((card,ci)=>{
              items.push({order:order++, label:'T'+m.num+' Scenario', text:card.stem, kind:'choice',
                extract:s=>{ const v=(((s||{}).responses||{}).scenarios||{})[actKey+':card'+ci];
                  if(!v||attemptsOf(v)===0) return null;
                  return {first:Boolean(v.correct&&attemptsOf(v)<=1), even:v.correct?1:0}; }});
            });
          } else if(act.type==='match'){
            const total=act.targets.length;
            items.push({order:order++, label:'T'+m.num+' Matching', text:act.title, kind:'match',
              extract:s=>{ const v=(((s||{}).responses||{}).matches||{})[actKey];
                if(!v||!v.placement||!Object.keys(v.placement).length) return null;
                const frac=v.checked&&Number.isFinite(v.correctCount)?v.correctCount/total:null;
                return {first:null, even:frac}; }});
          } else if(act.type==='steps'||act.type==='order'||act.type==='bytes'){
            const kindLabel = act.type==='steps'?'Walkthrough':act.type==='order'?'Builder':'Lab';
            items.push({order:order++, label:'T'+m.num+' '+kindLabel, text:act.title, kind:'widget',
              extract:s=>{ const done=Boolean((((s||{}).completedKeys)||{})[actKey]);
                const w=((((s||{}).responses)||{}).widgets||{})[actKey];
                if(!w && !done) return null;
                return {first:null, even:done?1:0}; }});
          } else if(act.type==='code'){
            items.push({order:order++, label:'T'+m.num+' Code', text:act.title, kind:'code',
              extract:s=>{ const c=((((s||{}).responses)||{}).code||{})[actKey];
                if(!c || !((c.code||'').trim())) return null;
                return {first:null, even:c.passed?1:0, teach:c.teachUsed?1:0}; }});
          }
        });
        (m.quiz||[]).forEach((q,qi)=>{
          if(q.type!=='mcq') return;
          items.push({order:order++, label:'T'+m.num+' Quiz', text:q.q, kind:'choice',
            extract:s=>{ const v=((((s||{}).responses||{}).quiz||{}).mcq||{})[m.id+'-quiz:q'+qi];
              if(!v||attemptsOf(v)===0) return null;
              return {first:Boolean(v.correct&&attemptsOf(v)<=1), even:v.correct?1:0}; }});
        });
      });
      CHAL().sectionA.forEach((q,i)=>{
        items.push({order:order++, label:'Check A'+(i+1), text:q.q, kind:'oneshot',
          extract:s=>{ const ch=((s||{}).responses||{}).challenge||{};
            if(!ch.submitted) return null;
            const sel=(ch.sectionA||{})[i] ?? (ch.sectionA||{})[String(i)];
            if(!Number.isInteger(sel)) return null;
            const ok=sel===q.ans?1:0;
            return {first:Boolean(ok), even:ok}; }});
      });
      if(CHAL().sectionC){
        const cMax = CHAL().sectionC.marks;
        items.push({order:order++, label:'Check C', text:CHAL().sectionC.q, kind:'code',
          extract:s=>{ const sc=(((s||{}).responses||{}).challenge||{}).sectionC||{};
            if(!Number.isFinite(sc.marks) && !((sc.code||'').trim())) return null;
            return {first:null, even:Number.isFinite(sc.marks)? sc.marks/cMax : 0, teach:sc.teachUsed?1:0}; }});
      }
      return items;
    }
    const itemDefsCache = {};
    function ITEM_DEFS(){
      if(!itemDefsCache[currentSlug]) itemDefsCache[currentSlug] = buildItemDefs();
      return itemDefsCache[currentSlug];
    }

    // ---- state ----
    let allRows = [];
    let studentSort = {key:'updated', dir:-1};
    let itemSort = {key:'order', dir:1};

    function includedRows(){
      const incl = document.getElementById('inclTeachers').checked;
      return allRows.filter(r=>incl || r.user.role!=='teacher');
    }

    function analyseItems(rows){
      return ITEM_DEFS().map(def=>{
        let attempted=0, first=0, evenSum=0, evenN=0, teachN=0;
        rows.forEach(r=>{
          const x=def.extract(r.state);
          if(!x) return;
          attempted++;
          if(x.first) first++;
          if(x.teach) teachN++;
          if(x.even!==null && x.even!==undefined){ evenSum+=x.even; evenN++; }
        });
        return {def, attempted, teachN,
          firstPct: (def.kind==='match'||def.kind==='widget'||def.kind==='code') ? null : (attempted?pct(first,attempted):null),
          evenPct: evenN?Math.round(evenSum/evenN*100):null};
      });
    }

    function renderTiles(rows){
      const attempted = rows.filter(r=>hasWork(r.state));
      const notAtt = rows.filter(r=>!hasWork(r.state));
      const avgProg = attempted.length? Math.round(attempted.reduce((x,r)=>x+r.m.donePct,0)/attempted.length) : 0;
      const triedMcq = attempted.filter(r=>r.m.mcqTried>0);
      const avgFirst = triedMcq.length? Math.round(triedMcq.reduce((x,r)=>x+pct(r.m.mcqFirst,r.m.mcqTried),0)/triedMcq.length) : null;
      const subs = rows.filter(r=>r.m.chSubmitted);
      const avgScore = subs.length? (subs.reduce((x,r)=>x+(r.m.chScore||0),0)/subs.length).toFixed(1) : null;
      const completed = rows.filter(r=>r.m.done>=totalActivities()).length;
      const tiles = [
        [''+rows.length,'Signed in'],
        [''+attempted.length,'Attempted'],
        [''+notAtt.length,'Not attempted'],
        [avgProg+'%','Avg progress (of attempters)'],
        [avgFirst===null?'-':avgFirst+'%','Avg quiz first-try'],
        [subs.length+(avgScore!==null?' ('+avgScore+'/'+chTotal()+' avg)':''),'Check submissions'],
        [''+completed,'Finished everything']
      ];
      if(codeTotal()>0){
        const teachUsers = rows.filter(r=>r.m.teachUses>0).length;
        tiles.push([''+teachUsers,'Used Teach me']);
      }
      document.getElementById('tiles').innerHTML = tiles
        .map(([v,l])=>'<div class="tile"><div class="v">'+v+'</div><div class="l">'+l+'</div></div>').join('');

      const wrapEl=document.getElementById('notAttemptedWrap');
      wrapEl.classList.toggle('hidden', notAtt.length===0);
      document.getElementById('notAttempted').innerHTML =
        notAtt.map(r=>'<div class="chip">'+escapeHtml(r.user.name||r.user.email)+' &middot; '+escapeHtml(r.user.email)+'</div>').join('');
    }

    function renderExtremes(stats){
      const rated = stats.filter(s=>s.attempted>0 && s.evenPct!==null);
      if(rated.length<2){ document.getElementById('extremes').innerHTML=''; return; }
      const sorted=[...rated].sort((a,b)=>a.evenPct-b.evenPct);
      const hard=sorted.slice(0,3), easy=sorted.slice(-3).reverse();
      const chip=(s,cls)=>'<div class="chip '+cls+'"><b>'+s.evenPct+'%</b>&nbsp;'+s.def.label+': '+escapeHtml(s.def.text.slice(0,70))+(s.def.text.length>70?'...':'')+'</div>';
      document.getElementById('extremes').innerHTML =
        '<div class="qtext">Most missed</div><div class="chiplist">'+hard.map(s=>chip(s,'bad')).join('')+'</div>'+
        '<div class="qtext" style="margin-top:10px">Best answered</div><div class="chiplist">'+easy.map(s=>chip(s,'good')).join('')+'</div>';
    }

    function renderItemTable(stats){
      const {key,dir}=itemSort;
      const sorted=[...stats].sort((a,b)=>{
        const av = key==='order'?a.def.order : (a[key]===null?-1:a[key]);
        const bv = key==='order'?b.def.order : (b[key]===null?-1:b[key]);
        return (av-bv)*dir;
      });
      document.querySelector('#itemTable tbody').innerHTML = sorted.map(s=>
        '<tr><td class="itemlabel">'+s.def.label+'</td>'+
        '<td class="qtext">'+escapeHtml(s.def.text.replace(/<[^>]*>/g,'').slice(0,90))+(s.def.text.length>90?'...':'')+
          (s.def.kind==='code'&&s.teachN?' <span class="badge info">&#128161; Teach me &times; '+s.teachN+'</span>':'')+'</td>'+
        '<td class="num">'+s.attempted+'</td>'+
        '<td class="num">'+(s.firstPct===null?'-':s.firstPct+'%')+'</td>'+
        '<td class="num">'+(s.evenPct===null?'-':s.evenPct+'%')+'</td></tr>').join('');
      updateArrows('itemTable', itemSort);
    }

    function renderStudentTable(rows){
      const q=(document.getElementById('searchBox').value||'').toLowerCase();
      let list=rows.filter(r=>!q || (r.user.name||'').toLowerCase().includes(q) || (r.user.email||'').toLowerCase().includes(q));
      const {key,dir}=studentSort;
      const val=r=>{
        if(key==='name') return (r.user.name||r.user.email||'').toLowerCase();
        if(key==='done') return r.m.done;
        if(key==='mcqFirst') return r.m.mcqTried? r.m.mcqFirst/r.m.mcqTried : -1;
        if(key==='code') return r.m.codeTried? r.m.codePassed : -1;
        if(key==='chScore') return r.m.chScore===null? -1 : r.m.chScore;
        if(key==='updated') return r.updatedAt? Date.parse(r.updatedAt):0;
        return 0;
      };
      list.sort((a,b)=>{ const av=val(a),bv=val(b); return (av<bv?-1:av>bv?1:0)*dir; });
      const studentHash = id => '#module='+currentSlug+'&student='+id;
      document.querySelector('#studentTable tbody').innerHTML = list.map(r=>{
        const roleTag = r.user.role==='teacher' ? ' <span class="badge info">teacher</span>' : '';
        const prog = hasWork(r.state)
          ? '<div class="pcell"><div class="minibar"><div style="width:'+r.m.donePct+'%"></div></div>'+r.m.done+'/'+totalActivities()+'</div>'
          : '<span class="badge no">Not attempted</span>';
        const codeCell = codeTotal()===0 ? '-' :
          (r.m.codeTried? r.m.codePassed+'/'+codeTotal()+(r.m.teachUses?' &#128161;':'') : '-');
        return '<tr class="rowlink">'+
          '<td><a href="'+studentHash(r.user.id)+'" style="text-decoration:none;color:var(--txt)"><b>'+escapeHtml(r.user.name||r.user.email)+'</b></a>'+roleTag+
            '<div class="qtext">'+escapeHtml(r.user.email)+'</div></td>'+
          '<td class="num">'+prog+'</td>'+
          '<td class="num">'+(r.m.mcqTried? r.m.mcqFirst+'/'+r.m.mcqTried : '-')+'</td>'+
          '<td class="num">'+codeCell+'</td>'+
          '<td class="num">'+(r.m.chScore===null?'-':r.m.chScore+'/'+chTotal())+'</td>'+
          '<td>'+(r.updatedAt? new Date(r.updatedAt).toLocaleString() : '-')+'</td>'+
          '<td><a href="'+studentHash(r.user.id)+'">View &rarr;</a></td></tr>';
      }).join('');
      updateArrows('studentTable', studentSort);
    }

    function updateArrows(tableId, sort){
      document.querySelectorAll('#'+tableId+' th.sortable').forEach(th=>{
        th.querySelector('.arrow').innerHTML = th.dataset.key===sort.key ? (sort.dir===1?'&#9650;':'&#9660;') : '';
      });
    }

    function renderOverview(){
      const rows=includedRows();
      emptyBox.hidden = allRows.length!==0;
      renderTiles(rows);
      const stats=analyseItems(rows);
      renderExtremes(stats);
      renderItemTable(stats);
      renderStudentTable(rows);
    }

    // ---- per-student detail (reused renderer) ----
    function renderStudentDetail(state){
      const r = (state && state.responses) || {};
      const scen = r.scenarios || {}, matches = r.matches || {};
      const widgets = r.widgets || {}, codeStore = r.code || {};
      const quiz = r.quiz || {}; const mcq = quiz.mcq || {}, short = quiz.short || {};
      const ch = r.challenge || {};
      const completed = (state&&state.completedKeys) || {};
      let html = '';
      const done = Object.values(completed).filter(Boolean).length;
      const p = pct(done,totalActivities());
      html += '<div class="progress-line"><div class="pbar"><div style="width:'+p+'%"></div></div>'+
              '<span class="plabel">'+done+' / '+totalActivities()+' activities ('+p+'%)</span></div>';
      MODS().forEach(m=>{
        let block = '';
        (m.activities||[]).forEach((act,ai)=>{
          const actKey = m.id+'-act'+ai;
          if(act.type==='scenario'){
            act.cards.forEach((card,ci)=>{
              const saved = scen[actKey+':card'+ci];
              if(!saved || !Number.isInteger(saved.selectedIndex)) return;
              const choice = card.choices[saved.selectedIndex];
              block += '<div class="ans"><div class="q">Scenario: '+card.stem+'</div>'+
                '<div class="a"><span>'+pickLetter(saved.selectedIndex)+'. '+(choice?choice.t:'?')+'</span>'+
                attemptBadge(saved)+'</div></div>';
            });
          } else if(act.type==='match'){
            const saved = matches[actKey];
            if(!saved || !saved.placement || !Object.keys(saved.placement).length) return;
            const total = act.targets.length;
            let rows='';
            act.targets.forEach(tg=>{
              const tid = saved.placement[tg.id];
              if(!tid) return;
              const tok = act.tokens.find(t=>t.id===tid);
              const ok = tid===tg.accept;
              rows += '<div class="match-row"><span><b>'+tg.title+'</b> <span class="t">&larr; '+(tok?tok.text:'?')+'</span></span>'+
                      '<span class="badge '+(ok?'ok':'no')+'">'+(ok?'&#10003;':'&#10007;')+'</span></div>';
            });
            const headBadge = saved.checked
              ? '<span class="badge '+(saved.correctCount===total?'ok':'info')+'">'+escapeHtml(saved.correctCount??'?')+' / '+total+' correct</span>'
              : '<span class="badge info">Not checked yet</span>';
            block += '<div class="ans"><div class="q">Matching: '+act.title+'</div>'+
                     '<div class="a"><span></span>'+headBadge+'</div>'+rows+'</div>';
          } else if(act.type==='steps'||act.type==='order'||act.type==='bytes'){
            const w = widgets[actKey];
            const doneW = Boolean(completed[actKey]);
            if(!w && !doneW) return;
            const kindLabel = act.type==='steps'?'Walkthrough':act.type==='order'?'Program builder':'Encoding lab';
            let extra='';
            if(act.type==='order' && w) extra = (w.placed??'?')+' line'+((w.placed===1)?'':'s')+' placed'+(Number.isFinite(w.mistakes)&&w.mistakes>0?', '+w.mistakes+' wrong tap'+(w.mistakes>1?'s':''):'');
            if(act.type==='steps' && w) extra = 'reached step '+((w.step??0)+1);
            block += '<div class="ans"><div class="q">'+kindLabel+': '+act.title+'</div>'+
              '<div class="a"><span>'+escapeHtml(extra)+'</span>'+
              '<span class="badge '+(doneW?'ok':'info')+'">'+(doneW?'Completed':'In progress')+'</span></div></div>';
          } else if(act.type==='code'){
            const c = codeStore[actKey];
            if(!c || (!((c.code||'').trim()) && !c.passed)) return;
            const badges = (c.passed?'<span class="badge ok">Checks passed</span>':'<span class="badge no">Not passed yet</span>')+
              (c.teachUsed?' <span class="badge info">&#128161; Teach me used</span>':'');
            block += '<div class="ans"><div class="q">Code exercise: '+act.title+'</div>'+
              '<div class="a"><span></span><span>'+badges+'</span></div>'+
              ((c.code||'').trim()? '<pre class="code-text">'+escapeHtml(c.code)+'</pre>' : '<div class="nothing">No code saved.</div>')+
              '</div>';
          }
        });
        (m.quiz||[]).forEach((qq,qi)=>{
          const qKey = m.id+'-quiz:q'+qi;
          if(qq.type==='mcq'){
            const saved = mcq[qKey];
            if(!saved || !Number.isInteger(saved.selectedIndex)) return;
            block += '<div class="ans"><div class="q">Quiz: '+qq.q+'</div>'+
              '<div class="a"><span>'+pickLetter(saved.selectedIndex)+'. '+(qq.opts[saved.selectedIndex]||'?')+'</span>'+
              attemptBadge(saved)+'</div></div>';
          } else {
            const saved = short[qKey];
            if(!saved || (!saved.text && !saved.revealed && !saved.assessment)) return;
            const status = saved.assessment==='covered' ? '<span class="badge ok">Self-assessed: covered key points</span>'
                        : saved.assessment==='review' ? '<span class="badge info">Self-assessed: needs review</span>'
                        : saved.revealed ? '<span class="badge info">Viewed model answer</span>'
                        : '<span class="badge info">Draft</span>';
            block += '<div class="ans"><div class="q">Short answer: '+qq.q+'</div>'+
              '<div class="a"><span></span>'+status+'</div>'+
              (saved.text ? '<div class="student-text">'+escapeHtml(saved.text)+'</div>' : '<div class="nothing">No written answer.</div>')+
              '</div>';
          }
        });
        if(block) html += '<div class="topic"><h3>Topic '+m.num+': '+m.title+'</h3>'+block+'</div>';
      });
      if(ch.started || ch.submitted){
        let block = '';
        if(ch.submitted){
          block += '<div class="score-line">'+escapeHtml(ch.score??'?')+' / '+chTotal()+' marks'+
                   (Number.isFinite(ch.pct)?' &middot; '+ch.pct+'%':'')+
                   (ch.grade?'<span class="grade">Grade '+escapeHtml(ch.grade)+'</span>':'')+'</div>';
          if(Number.isFinite(ch.sectionAScore)||Number.isFinite(ch.sectionBScore)){
            const scPart = CHAL().sectionC && Number.isFinite((ch.sectionC||{}).marks)
              ? ' &middot; Section C (auto-marked): '+ch.sectionC.marks+' / '+CHAL().sectionC.marks : '';
            block += '<div class="ans"><div class="a"><span>Section A: '+escapeHtml(ch.sectionAScore??'?')+' / '+CHAL().sectionA.length+
                     ' &middot; Section B (self-marked): '+escapeHtml(ch.sectionBScore??'?')+' / '+CHAL().sectionB.reduce((x,q)=>x+schemeSum(q),0)+scPart+'</span></div></div>';
          }
        } else {
          block += '<div class="ans"><div class="a"><span>Started ('+(ch.timerMode==='timed'?'timed mode':'practice mode')+'), not yet submitted.</span>'+
                   '<span class="badge info">In progress</span></div></div>';
        }
        const sectionA = ch.sectionA || {};
        CHAL().sectionA.forEach((q,i)=>{
          const sel = sectionA[i] ?? sectionA[String(i)];
          if(!Number.isInteger(sel)) return;
          const ok = sel===q.ans;
          block += '<div class="ans"><div class="q">'+(i+1)+'. ['+q.topic+'] '+q.q+'</div>'+
            '<div class="a"><span>'+pickLetter(sel)+'. '+(q.opts[sel]||'?')+'</span>'+
            '<span class="badge '+(ok?'ok':'no')+'">'+(ok?'Correct':'Incorrect')+'</span></div></div>';
        });
        const texts = ch.sectionBTexts || {}; const checks = ch.schemeChecks || {};
        CHAL().sectionB.forEach((q,i)=>{
          const text = texts[i] ?? texts[String(i)];
          const ticked = checks[i] ?? checks[String(i)] ?? [];
          if(!text && !(Array.isArray(ticked)&&ticked.length)) return;
          const marks = Array.isArray(ticked) ? ticked.reduce((x,idx)=>x+((q.scheme[idx]||{}).m||0),0) : 0;
          block += '<div class="ans"><div class="q">'+(i+CHAL().sectionA.length+1)+'. ['+q.topic+'] '+q.q+'</div>'+
            '<div class="a"><span></span><span class="badge '+(marks>0?'ok':'info')+'">Self-marked: '+marks+' / '+schemeSum(q)+'</span></div>'+
            (text ? '<div class="student-text">'+escapeHtml(text)+'</div>' : '<div class="nothing">No written answer.</div>')+
            '</div>';
        });
        if(CHAL().sectionC){
          const sc = ch.sectionC || {};
          if(Number.isFinite(sc.marks) || ((sc.code||'').trim())){
            const cMax = CHAL().sectionC.marks;
            let critRows='';
            (Array.isArray(sc.crit)?sc.crit:[]).forEach(c=>{
              const full=c[1]>=c[2], none=c[1]<=0;
              critRows += '<div class="critline"><span class="t">'+escapeHtml(c[0])+'</span>'+
                '<span class="badge '+(full?'ok':(none?'no':'info'))+'">'+escapeHtml(c[1])+' / '+escapeHtml(c[2])+'</span></div>';
            });
            block += '<div class="ans"><div class="q">Section C (programming task): '+CHAL().sectionC.q+'</div>'+
              '<div class="a"><span></span><span>'+
              (Number.isFinite(sc.marks)?'<span class="badge '+(sc.marks>=cMax?'ok':(sc.marks>0?'info':'no'))+'">Auto-marked: '+sc.marks+' / '+cMax+'</span>':'<span class="badge info">Not run</span>')+
              (sc.teachUsed?' <span class="badge info">&#128161; Teach me used</span>':'')+
              '</span></div>'+critRows+
              (((sc.code||'').trim())? '<pre class="code-text">'+escapeHtml(sc.code)+'</pre>' : '<div class="nothing">No code saved.</div>')+
              '</div>';
          }
        }
        html += '<div class="topic"><h3>Knowledge and Understanding Check</h3>'+block+'</div>';
      }
      if(html.indexOf('class="topic"')===-1){
        html += '<p class="nothing">Signed in, but no activity responses saved yet.</p>';
      }
      return html;
    }

    function renderDetail(userId){
      const r = allRows.find(x=>x.user.id===userId);
      const content = document.getElementById('detailContent');
      if(!r){ content.innerHTML='<p class="nothing">No such student in the current data. Refresh and try again.</p>'; return; }
      const updated = r.updatedAt? new Date(r.updatedAt).toLocaleString() : 'never';
      content.innerHTML =
        '<h2 style="margin:0;font-size:1.25rem">'+escapeHtml(r.user.name||r.user.email)+'</h2>'+
        '<div class="meta"><span>'+escapeHtml(r.user.email)+'</span><span>'+escapeHtml(r.user.role)+'</span><span>Last saved: '+escapeHtml(updated)+'</span></div>'+
        renderStudentDetail(r.state||{})+
        '<details class="raw"><summary>Raw saved data (JSON)</summary><pre>'+escapeHtml(JSON.stringify(r.state,null,2))+'</pre></details>';
    }

    // ---- routing (module-aware: #module=<slug>&student=<id>) ----
    function parseHash(){
      const params = new URLSearchParams(location.hash.slice(1));
      return { module: params.get('module'), student: params.get('student') };
    }
    async function route(){
      const h = parseHash();
      if(h.module && REGISTRY[h.module] && h.module!==currentSlug){
        currentSlug = h.module;
      }
      renderTabs();
      if(!cache[currentSlug]){
        try{ await loadResponses(); }
        catch(err){ showError(err.message); return; }
      }
      allRows = cache[currentSlug];
      if(h.student && allRows.length){
        overviewView.classList.add('hidden');
        detailView.classList.remove('hidden');
        renderDetail(Number(h.student));
      } else {
        detailView.classList.add('hidden');
        overviewView.classList.remove('hidden');
        if(allRows.length) renderOverview();
      }
    }
    window.addEventListener('hashchange', route);
    document.getElementById('backLink').addEventListener('click', e=>{ e.preventDefault(); location.hash='#module='+currentSlug; });

    // ---- sorting + filters ----
    document.querySelectorAll('#studentTable th.sortable').forEach(th=>{
      th.addEventListener('click', ()=>{
        const k=th.dataset.key;
        studentSort = studentSort.key===k ? {key:k, dir:-studentSort.dir} : {key:k, dir: k==='name'?1:-1};
        renderStudentTable(includedRows());
      });
    });
    document.querySelectorAll('#itemTable th.sortable').forEach(th=>{
      th.addEventListener('click', ()=>{
        const k=th.dataset.key;
        itemSort = itemSort.key===k ? {key:k, dir:-itemSort.dir} : {key:k, dir: k==='order'?1:-1};
        renderItemTable(analyseItems(includedRows()));
      });
    });
    document.getElementById('searchBox').addEventListener('input', ()=>renderStudentTable(includedRows()));
    document.getElementById('inclTeachers').addEventListener('change', renderOverview);

    // ---- data loading (cached per module) ----
    const cache = {};
    async function loadResponses(){
      clearError();
      teacherStatus.textContent = "Loading teacher view...";
      const meResp = await fetch("/api/me", { credentials: "include" });
      const meData = await meResp.json();
      if(!meData.authenticated){
        throw new Error("Please sign in through the module page first.");
      }
      if(!meData.user || meData.user.role !== "teacher"){
        throw new Error("This dashboard is only available to allowlisted teacher accounts.");
      }
      teacherStatus.textContent = `Signed in as ${meData.user.name} (${meData.user.email})`;
      const resp = await fetch(`/api/teacher/responses?module=${encodeURIComponent(currentSlug)}`, { credentials: "include" });
      const data = await resp.json();
      if(!resp.ok){
        throw new Error(data.error || "Unable to load teacher responses.");
      }
      cache[currentSlug] = (data.responses||[]).map(item=>{
        // Students send this data, so it can have any shape. One record that can't be read must not stop the whole page.
        let state = item.state||null;
        try{
          hasWork(state); studentMetrics(state);
          ITEM_DEFS().forEach(def=>def.extract(state));
        }catch(err){ state = null; }
        return {user:item.user, state, updatedAt:item.updatedAt||null, m:studentMetrics(state)};
      });
    }
    refreshBtn.addEventListener("click", ()=>{ delete cache[currentSlug]; route(); });
    route();
