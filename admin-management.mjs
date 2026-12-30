const roles={superadmin:'Super Admin',scoreadmin:'Онооны админ',captain:'Багийн ахлагч',mediaadmin:'Мэдээний админ'};
const requestId=()=>crypto.randomUUID();
const activityActions={
    login:'Нэвтрэх',logout:'Гарах',matchSave:'Тоглолт хадгалах',matchTimer:'Тоглолтын цаг',
    teamSave:'Баг хадгалах',playerSave:'Тоглогч хадгалах',leagueSave:'Хуваарь хадгалах',
    settingsSave:'Вебийн тохиргоо',newsCreate:'Мэдээ үүсгэх',newsUpdate:'Мэдээ засах',
    newsPublish:'Мэдээ нийтлэх',newsDelete:'Мэдээ устгах',adminSave:'Админы эрх',
    conflictResolve:'Давхардсан хадгалалт шийдэх'
};
const outcomes={success:'Амжилттай',archived:'Архивласан'};

export function adminManagement(api,esc,notify,readState) {
    const fetchOk=async(action,body)=>{
        const response=await api(action,body);
        if(!response.ok)throw Error(response.error||'Үйлдэл амжилтгүй.');
        return response;
    };
    const options=(list,value)=>list.map(([id,label])=>`<option value="${esc(id)}"${id===value?' selected':''}>${esc(label)}</option>`).join('');
    const select=(name,list,value)=>`<select name="${name}" class="news-field">${options(list,value)}</select>`;
    const input=(name,value,type='text',readOnly=false)=>`<input name="${name}" type="${type}" class="news-field" value="${esc(value??'')}"${readOnly?' readonly':''}>`;
    const field=(label,control)=>`<label>${label}${control}</label>`;
    function run(form,handler) {
        form.addEventListener('submit',async event=>{
            event.preventDefault();
            const data=Object.fromEntries(new FormData(form)), submit=event.submitter;
            for(const button of form.querySelectorAll('button'))button.disabled=true;
            try{await handler(data,submit?.value);}catch(e){notify(e.message,'error');}
            finally{for(const button of form.querySelectorAll('button'))button.disabled=false;}
        });
    }
    function load(id,fn) {
        const root=document.getElementById(id);
        if(!root)return;
        root.setAttribute('aria-busy','true');
        fn(root).catch(e=>{root.textContent=e.message;}).finally(()=>root.removeAttribute('aria-busy'));
    }

    function accounts() {
        load('abAccounts',async root=>{
            const result=await fetchOk('abAccounts');
            const teams=[['','Сонгохгүй'],...readState().teams.map(t=>[t.id,t.name])];
            const entries=[{active:true,role:'scoreadmin'},...result.accounts];
            root.innerHTML=`<p>Одоогийн үндсэн Super Admin хамгаалагдсан. Google хаяг эхний баталгаатай нэвтрэлтээр холбогдоно.</p>
                ${entries.map((a,i)=>`<details class="news-box"${i===0?' open':''}><summary>${i===0?'Шинэ хэрэглэгч':esc(a.name+' · '+roles[a.role]+(a.active?'':' · идэвхгүй'))}</summary>
                  <form class="news-form">
                    <div class="news-form-grid">
                    ${field('Google имэйл',input('email',a.email,'email',!!a.id))}
                    ${field('Нэр',input('name',a.name))}
                    <fieldset><legend>Эрх</legend>${Object.entries(roles).map(([role,label])=>
                        `<label><input type="checkbox" name="roles" value="${role}" ${(a.roles||[a.role]).includes(role)?'checked':''}> ${label}</label>`).join('')}</fieldset>
                    ${field('Онооны админы багийн төлөөлөл',select('team',teams,a.team||''))}
                    ${field('Ахлах баг',select('captainTeam',teams,a.captainTeam||''))}
                    ${field('Төлөв',select('active',[['yes','Идэвхтэй'],['no','Идэвхгүй']],a.active?'yes':'no'))}
                    </div>
                    <p>${a.bound?'Google бүртгэл холбогдсон':'Эхний нэвтрэлтийг хүлээж байна'}</p>
                    <button class="news-button admin-save-primary" type="submit" value="save">Хадгалах</button>
                    ${a.id?'<button class="news-button" type="submit" value="revoke">Сесс цуцлах</button>':''}
                  </form></details>`).join('')}
                <details class="news-box"><summary>Эрхийн өөрчлөлтийн бүртгэл</summary>
                  <ul>${result.audit.map(e=>`<li>${esc(new Date(e.at).toLocaleString('mn'))} · ${esc(e.by)} · ${esc(e.event)} · ${esc(e.account.email)}</li>`).join('')}</ul>
                </details>`;
            root.querySelectorAll('form').forEach((form,i)=>run(form,async(input,decision)=>{
                const a=entries[i];
                const payload=decision==='revoke' ? {
                    email:a.email,name:a.name,roles:a.roles,team:a.team,captainTeam:a.captainTeam,active:a.active,revoke:true
                } : {...input,roles:new FormData(form).getAll('roles'),active:input.active==='yes'};
                if(!payload.roles.includes('captain'))payload.captainTeam='';
                if(!payload.roles.includes('scoreadmin'))payload.team='';
                await fetchOk('abAccountSave',{requestId:requestId(),account:{...payload,...(a.id?{id:a.id,version:a.version}:{})}});
                notify(decision==='revoke'?'Сесс цуцаллаа.':'Эрх хадгалагдлаа.');
                accounts();
            }));
            const staticBox=document.createElement('section');
            staticBox.className='news-box';
            staticBox.innerHTML=`<h3>Онооны админы нөөц хаягууд</h3>${result.staticAccounts.map(a=>
                `<details><summary>${esc(a.name)} · ${a.active?'Идэвхтэй':a.configured?'Идэвхгүй':'Тохируулаагүй'}</summary>
                <form class="news-form">${field('Шинэ нууц үг','<input class="news-field" name="password" type="password" autocomplete="new-password">')}
                <button class="news-button" type="submit" value="rotate">Нууц үг тохируулах</button>
                ${a.configured?`<button class="news-button" type="submit" value="${a.active?'disable':'enable'}">${a.active?'Идэвхгүй болгох':'Идэвхжүүлэх'}</button>
                <button class="news-button" type="submit" value="revoke">Сесс цуцлах</button>`:''}
                </form><ul>${a.audit.map(e=>`<li>${esc(new Date(e.at).toLocaleString('mn'))} · ${esc(e.by)} · ${esc(e.event)}</li>`).join('')}</ul></details>`).join('')}`;
            root.append(staticBox);
            staticBox.querySelectorAll('form').forEach((form,i)=>run(form,async(data,decision)=>{
                const a=result.staticAccounts[i];
                form.elements.password.value='';
                await fetchOk('abStaticSave',{name:a.name,version:a.version,decision,...(decision==='rotate'?{password:data.password}:{})});
                accounts();
            }));
        });
    }

    function roster() {
        load('abCaptainRoster',async root=>{
            const result=await fetchOk('abRoster');
            root.innerHTML=result.players.length?result.players.map(p=>`<details class="news-box"><summary>${esc(p.name)}</summary>
                <form class="news-form">${field('Овог, нэр',input('name',p.name))}
                    ${field('Алба',select('department',[['','Сонгохгүй'],...result.departments.map(x=>[x,x])],p.department||''))}
                    ${field('Дугаар',input('number',p.number))}${field('Байрлал',input('position',p.position))}
                    ${Object.hasOwn(p,'job')?field('Албан тушаал',input('job',p.job)):''}
                    <button class="news-button admin-save-primary" type="submit">Тоглогч хадгалах</button>
                </form></details>`).join(''):'Өөрийн багт бүртгэлтэй тоглогч алга.';
            root.querySelectorAll('form').forEach((form,i)=>run(form,async(changes)=>{
                const p=result.players[i];
                for(const k of Object.keys(changes))if(changes[k]===(p[k]||''))delete changes[k];
                if(!Object.keys(changes).length)return;
                await fetchOk('abRosterSave',{baseRevision:result.revision,playerId:p.id,changes});
                notify('Тоглогчийн мэдээлэл хадгалагдлаа.');roster();
            }));
        });
    }

    function updateBadge(unread) {
        const badge=document.getElementById('abConflictCount');
        badge.textContent=unread?`${unread} уншаагүй давхардсан хадгалалт`:'Шинэ давхардсан хадгалалт алга';
    }
    function summary() {
        fetchOk('abConflictSummary').then(r=>updateBadge(r.unread)).catch(()=>{});
    }
    function conflicts() {
        load('abMatchConflicts',async root=>{
            const result=await fetchOk('abConflicts');
            updateBadge(result.unread);
            root.innerHTML=result.entries.length?result.entries.slice().reverse().map(e=>{
                const describe=m=> m?{оноо:`${m.homeScore} : ${m.awayScore}`,төлөв:m.status,
                    гоол:m.goals,карт:m.cards}:null;
                const choices=[['current','Одоогийн'],['archived','Архивын']];
                return `<details class="news-box"><summary>${esc(e.matchId)} · ${esc(e.actor)} · ${esc(e.diff.join(', '))}${e.resolution?' · Шийдсэн':''}</summary>
                    <div class="news-form-grid"><div><strong>Одоогийн албан ёсны дүн</strong><pre class="ab-match-data">${esc(JSON.stringify(describe(e.live),null,2))}</pre></div>
                    <div><strong>Зөрчилтэй хүсэлт</strong><pre class="ab-match-data">${esc(JSON.stringify(describe(e.proposed),null,2))}</pre></div></div>
                    ${!e.resolution?`<form class="news-form">
                        ${field('Оноо',select('score',choices,'current'))}
                        ${field('Гоол ба ассист',select('goals',choices,'current'))}
                        ${field('Карт',select('cards',choices,'current'))}
                        <div class="news-actions">
                          <button class="news-button" type="submit" value="keep">Одоогийн дүнг хадгал</button>
                          <button class="news-button" type="submit" value="archive">Архивын дүнг ашигла</button>
                          <button class="news-button" type="submit" value="merge">Сонгосноор нэгтгэ</button>
                          ${e.unread?'<button class="news-button" type="submit" value="read">Уншсан гэж тэмдэглэх</button>':''}
                        </div></form>`:''}</details>`;
            }).join(''):'Давхардсан хадгалалт алга.';
            const pending=result.entries.slice().reverse().filter(e=>!e.resolution);
            root.querySelectorAll('form').forEach((form,i)=>run(form,async(data,decision)=>{
                const item=pending[i];
                if(decision==='read')await fetchOk('abConflictRead',{conflictId:item.id});
                else {
                    if(!item.live&&decision!=='keep')throw Error('Тоглолтын одоогийн дүн олдсонгүй.');
                    const source=key=>data[key]==='archived'?item.proposed:item.live;
                    const patch=decision==='merge'?{homeScore:source('score').homeScore,awayScore:source('score').awayScore,
                        goals:source('goals').goals,cards:source('cards').cards}:undefined;
                    await fetchOk('abConflictResolve',{conflictId:item.id,decision,revision:item.revision,requestId:requestId(),patch});
                    notify('Шийдвэр хадгалагдлаа.');
                }
                conflicts();
            }));
        });
    }

    const activity=document.getElementById('adminActivity');
    const roleFilter=document.getElementById('adminActivityRole');
    const entries=document.getElementById('adminActivityEntries');
    const status=document.getElementById('adminActivityStatus');
    const more=document.getElementById('adminActivityMore');
    let cursor=null, activityGeneration=0;

    function clearActivity() {
        activityGeneration++;
        cursor=null;
        activity.open=false;
        activity.removeAttribute('aria-busy');
        roleFilter.value='';
        entries.replaceChildren();
        status.textContent='';
        more.classList.add('hidden');
    }

    async function loadActivity(append=false) {
        const generation=++activityGeneration;
        if(!append){cursor=null;entries.replaceChildren();}
        activity.setAttribute('aria-busy','true');
        more.disabled=true;
        more.textContent='Цааш ачаалах';
        status.textContent='Ачаалж байна…';
        try {
            const result=await fetchOk('adminActivityList',{role:roleFilter.value,cursor});
            if(generation!==activityGeneration)return;
            for(const item of result.entries) {
                const row=document.createElement('li');
                row.className='news-box';
                const time=new Date(item.at).toLocaleString('mn-MN',{timeZone:'Asia/Ulaanbaatar'});
                row.textContent=[
                    time,`${item.actorName} (${item.actorId})`,item.roles.map(role=>roles[role]||role).join(', '),
                    activityActions[item.action]||item.action,item.target,outcomes[item.outcome]||item.outcome,item.summary
                ].filter(Boolean).join(' · ');
                entries.append(row);
            }
            cursor=result.nextCursor;
            more.classList.toggle('hidden',cursor===null);
            status.textContent=entries.children.length?'':'Бүртгэгдсэн үйлдэл алга.';
        } catch(e) {
            if(generation===activityGeneration) {
                status.textContent=e.message;
                more.classList.remove('hidden');
                more.textContent='Дахин оролдох';
            }
        } finally {
            if(generation===activityGeneration) {
                activity.removeAttribute('aria-busy');
                more.disabled=false;
            }
        }
    }

    const refreshActivity=()=>{if(activity.open)void loadActivity();};
    activity.addEventListener('toggle',refreshActivity);
    roleFilter.addEventListener('change',()=>void loadActivity());
    more.addEventListener('click',()=>void loadActivity(cursor!==null));
    return {accounts,roster,conflicts,summary,clearActivity,refreshActivity};
}
