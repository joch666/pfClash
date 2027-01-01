'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shapes = {
 home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 groups:'M5 16V9a7 7 0 0 1 14 0v7 M2 13h6v7H4q-2 0-2-2z M16 13h6v5q0 2-2 2h-4z M19 20q0 2-7 2',
 profiles:'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
 connections:'M7 7h14l-4-4 M17 17H3l4 4 M21 7l-4 4 M3 17l4-4',
 rules:'M3 5h2v2H3z M10 6h11 M3 11h2v2H3z M10 12h11 M3 17h2v2H3z M10 18h11',
 logs:'M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h5',
 settings:'M3 6h6m4 0h8 M9 4h4v4H9z M3 12h12m4 0h2 M15 10h4v4h-4z M3 18h3m4 0h11 M6 16h4v4H6z',
 down:'M12 3v16m-7-7 7 7 7-7',up:'M12 21V5m-7 7 7-7 7 7',back:'M20 12H4m6-6-6 6 6 6',
 power:'M12 2v10M6 5.5a9 9 0 1 0 12 0',refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
 moon:'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
 port:'M3 5h18v14H3z M7 9v4m5-4v4m5-4v4 M9 19v-2h6v2',lan:'M9 3h6v5H9z M12 8v4m-7 4v-4h14v4M2 16h6v5H2z M16 16h6v5h-6z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',right:'M9 5l7 7-7 7',plus:'M12 4v16M4 12h16',bolt:'M13 2 4 14h7l-1 8 10-13h-8z',
 chip:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3'
};
const icon=(name,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none" aria-hidden="true"><path d="${shapes[name]}"/></svg>`;
const pages={home:'概览',groups:'代理组',profiles:'配置文件',connections:'连接',rules:'规则',logs:'日志',settings:'设置'};
const modes={rule:'规则',global:'全局',direct:'直连'};
let state,page,busy=false,polling=false,previous,samples=[],noticeTimer,editIndex,source,search='',revision=0;
const elapsed=s=>s<60?s+' 秒':s<3600?Math.floor(s/60)+' 分钟':Math.floor(s/3600)+' 小时 '+Math.floor(s%3600/60)+' 分钟';
const num=(n=0)=>{let i=0;while(n>=1024&&i<4){n/=1024;i++}return [n.toFixed(n<10&&i?1:0),['B','KB','MB','GB','TB'][i]]};
const bytes=n=>num(n).join(' ');
const empty=text=>`<div class="empty">${icon('connections',30)}${esc(text)}</div>`;
const btn=(act,text,i='',cls='')=>`<button class="${cls}" data-do="${act}" data-i="${esc(i)}">${text}</button>`;
function notify(message){
  clearTimeout(noticeTimer);$('notice').textContent=message;$('notice').hidden=false;
  noticeTimer=setTimeout(()=>$('notice').hidden=true,3400);
}
function warning(msg=''){$('warn').textContent=msg;$('warn').hidden=!msg}
async function api(action,data={}){
  const body=new FormData();
  body.set('__csrf_magic',window.csrfMagicToken||'');
  body.set('payload',JSON.stringify({action,...data}));
  const response=await fetch(location.pathname,{method:'POST',body,cache:'no-store',credentials:'same-origin'});
  let result;
  try{result=await response.json()}catch{throw Error('请刷新页面并重新登录 pfSense') }
  if(!result.ok)throw Error(result.error||'操作失败');
  return result.data;
}
function theme(dark){
  document.documentElement.classList.toggle('dark',dark);
  localStorage.setItem('pfclash-theme',dark?'dark':'light');
  $('theme').innerHTML=icon(dark?'sun':'moon')+'<span>'+(dark?'浅色模式':'深色模式')+'</span>';
  $('theme').ariaLabel=dark?'浅色模式':'深色模式';
}
function chart(channel){
  const mini=channel!==undefined;
  const w=mini?110:Math.max(240,$('plot').clientWidth),h=mini?42:$('plot').clientHeight;
  const left=mini?0:58,right=w-3,top=mini?4:9,bottom=h-(mini?3:24);
  const series=mini?[channel]:[0,1];
  const peak=Math.max(mini?1:1024,...samples.flatMap(s=>series.map(i=>s[i])));
  const step=2**Math.floor(Math.log2(peak)-2),max=Math.ceil(peak*1.06/step)*step;
  let lines='';
  if(!mini){
    for(let i=0;i<=4;i++){
      const y=top+(bottom-top)*i/4;
      lines+=`<path d="M${left} ${y}H${right}" stroke="var(--line)" stroke-dasharray="4 4"/><text x="0" y="${y+4}">${bytes(max*(4-i)/4)}/s</text>`;
      const x=left+(right-left)*i/4;
      lines+=`<text x="${x}" y="${h-2}" text-anchor="${i===4?'end':i?'middle':'start'}">${i===4?'现在':(60-i*15)+'s'}</text>`;
    }
  }
  for(const i of series){
    const color=['var(--accent)','var(--green)','var(--lav)'][i],id=(mini?'s':'g')+i;
    const span=mini?Math.max(1,samples.at(-1)[3]-samples[0][3]):60000;
    let points=samples.map(s=>[right-(right-left)*Math.min(1,(samples.at(-1)[3]-s[3])/span),bottom-(bottom-top)*s[i]/max]);
    if(!points.length)continue;
    const d=points.map(([x,y],j)=>(j?'L':'M')+x+','+y).join(' ');
    lines+=`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".2"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs><path fill="url(#${id})" d="${d} V${bottom} H${points[0][0]}Z"/><path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/><circle r="2.8" cx="${right}" cy="${points.at(-1)[1]}" fill="${color}"/>`;
  }
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" fill="var(--muted)" font-size="11">${lines}</svg>`;
}
function sample(s){
  const now=Date.now(),t=s.traffic||{},dt=previous?(now-previous.time)/1000:0;
  if(!s.traffic||previous?.since!==s.info?.since||dt>10){samples=[];previous=null}
  if(previous&&dt<.5)return;
  const rate=k=>previous?Math.max(0,t[k]-previous[k])/dt:0;
  samples=samples.filter(x=>now-x[3]<60000);
  samples.push([rate('down'),rate('up'),t.count||0,now]);
  previous={...t,time:now,since:s.info?.since};
}
function home(){
  const t=state.traffic||{},cfg=state.settings,info=state.info;
  const metrics=['下载速度','上传速度','活跃连接'].map((label,i)=>{
    const [n,u]=num(samples.at(-1)[i]);
    const value=i===2?(t.count||0):n, unit=i===2?'条':u+'/s';
    const note=i===2?'总流量 '+bytes((t.down||0)+(t.up||0)):'累计'+(i?'上传 ':'下载 ')+bytes(i?t.up:t.down);
    return `<section class="card metric"><div><span class="icon">${icon(['down','up','connections'][i],20)}</span>${label}</div><div class="value"><b>${value}</b>${unit}</div><small>${note}</small><div class="spark">${chart(i)}</div></section>`;
  }).join('');
  const fact=(ico,k,v)=>`<div class="row"><span class="inline">${icon(ico,16)}${k}</span>${v}</div>`;
  $('view').innerHTML=`<div class="grid metrics">${metrics}</div>
    <div class="grid dashboard"><section class="card chart"><div class="row"><h2>实时流量</h2><div class="keys"><span class="key">下载</span><span class="key">上传</span></div></div><div id="plot" role="img" aria-label="过去 60 秒上传和下载速率"></div></section>
    <section class="card"><div class="row"><h2>代理模式</h2><a href="#settings" class="text-btn">设置 ${icon('right',13)}</a></div>
    <div class="seg">${Object.keys(modes).map(m=>btn('mode',modes[m],m,m===cfg.mode?'on':'')).join('')}</div>
    <div class="facts">${fact('profiles','当前配置',btn('profiles','<span class="truncate">'+esc(state.profiles[state.active])+'</span>','','text-btn'))}
    ${fact('lan','LAN 分流','<b class="'+(info?.transparent?'on':'')+'">'+(info?.transparent?esc(info.lan)+' · 已接管':cfg.transparent?'启动后接管':'未启用')+'</b>')}
    ${fact('port','混合端口','<b>'+cfg.port+'</b>')}
    ${fact('chip','Mihomo','<b>'+esc(info?.version||'未运行')+'</b>')}
    ${fact('clock','运行时间','<b>'+(info?elapsed(Math.max(0,Math.floor(Date.now()/1000)-info.since)):'—')+'</b>')}</div></section></div>
    <section class="card"><div class="row"><h2>当前连接</h2><a class="text-btn" href="#connections">查看全部 ${icon('right',13)}</a></div><div id="live"></div></section>`;
  $('plot').innerHTML=chart();
}
function table(head,rows){
  return `<div class="scroller"><table><thead><tr>${head.map(t=>'<th>'+t+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`;
}
function connections(data,brief=false){
  const rows=(data.connections||[]).filter(c=>!search||brief||JSON.stringify(c).toLowerCase().includes(search)).sort((a,b)=>Date.parse(b.start)-Date.parse(a.start)).slice(0,brief?4:300).map(c=>{
    const m=c.metadata||{};
    const row=[esc((m.host||m.sniffHost||m.destinationIP||'—')+':'+m.destinationPort),esc((m.network||'').toUpperCase()),esc(c.rule),esc(c.chains?.join(' ← ')),bytes(c.download),bytes(c.upload)];
    if(!brief)row.push(btn('close','断开',c.id,'text-btn danger'));
    return row;
  });
  const head=['目标地址','协议','匹配规则','代理链','下载','上传'];
  if(!brief)head.push('操作');
  $('live').innerHTML=rows.length?table(head,rows):empty(state.running?'暂无匹配的连接':'服务已停止，启动后可查看实时连接');
}
function groups(data){
  const proxies=data.proxies||{};
  const grouped=Object.values(proxies).filter(p=>Array.isArray(p.all)&&!p.hidden);
  grouped.sort((a,b)=>(Number(b.name==='GLOBAL')-Number(a.name==='GLOBAL'))*(state.settings.mode==='global'?1:-1));
  $('view').innerHTML=grouped.map(p=>`<section class="card group"><div class="row"><div class="inline"><h2>${esc(p.name)}</h2><span class="tag">${esc(p.type)}</span></div><span class="muted">${p.all.length} 个选项</span></div>
    <div class="grid">${p.all.map(name=>{
      const node=proxies[name]||{},ms=node.history?.at(-1)?.delay;
      return `<div class="node ${name===p.now?'on':''}"><button ${p.type==='Selector'?'':'disabled'} data-do="choose" data-group="${esc(p.name)}" data-i="${esc(name)}"><div class="truncate">${name===p.now?'✓ ':''}${esc(name)}</div><small>${esc(node.type||'订阅节点')}</small></button>${['REJECT','REJECT-DROP'].includes(name)?'':btn('delay',ms?esc(ms)+' ms':icon('bolt',16)+' 测速',name,'text-btn')}</div>`;
    }).join('')}</div></section>`).join('')||empty('当前配置中没有代理组');
}
function profiles(){
  $('view').innerHTML=`<div class="row"><span class="muted">共 ${state.profiles.length} 个配置 · 支持本地 YAML 和 HTTPS 节点订阅</span>${btn('new',icon('plus')+'添加配置','','solid')}</div><div class="grid two">`+state.profiles.map((p,i)=>
    `<section class="card ${i===state.active?'selected':''}"><div class="row"><h2 class="truncate">${icon('profiles')} ${esc(p)}</h2>${i===state.active?'<span class="pill online">使用中</span>':''}</div>
    <div class="actions">${i===state.active?'':btn('activate','启用',i,'solid')}${btn('edit','编辑',i)}${btn('export','导出',i)}${i===state.active?'':btn('delete','删除',i,'danger')}</div></section>`).join('')+'</div>';
}
function settings(){
  const s=state.settings;
  const control=(name,note,field)=>`<div class="row control"><div><h3>${name}</h3><p class="muted">${note}</p></div>${field}</div>`;
  const toggle=(id,label)=>`<input aria-label="${label}" type="checkbox" id="${id}" ${s[id]?'checked':''}>`;
  $('view').innerHTML=`<section class="card">
    ${control('LAN 透明分流','接管 '+esc(state.lan||'LAN')+' 的公网 IPv4 TCP / UDP 新连接。DNS、IPv6 和内网沿用原路径。',toggle('transparent','LAN 透明分流'))}
    ${control('开机启动','pfSense 启动或重新同步软件包时运行服务。',toggle('autostart','开机启动'))}
    ${control('混合端口','仅在 127.0.0.1 上提供 HTTP 和 SOCKS5。','<input id="port" type="number" min="1024" max="65535" value="'+s.port+'" aria-label="混合端口">')}
    ${control('日志级别','调试日志可能包含访问记录。','<select id="level" aria-label="日志级别">'+['silent','error','warning','info','debug'].map(l=>'<option '+(l===s.level?'selected':'')+'>'+l+'</option>').join('')+'</select>')}
    ${control('额外绕过的目标网段','每行填写一个 IPv4 CIDR。这些目标不经过 Clash，适合内部 VPN 路由。','<textarea id="bypass" rows="3" aria-label="绕过网段" placeholder="203.0.113.0/24">'+esc(s.bypass.join('\n'))+'</textarea>')}
    <div class="actions">${btn('saveSettings','保存设置','','solid')}${state.running?btn('restart',icon('refresh')+'重启服务'):''}</div></section>
    <p class="muted">pfClash v${esc(state.manager)} · 应用网络设置会重启运行中的服务，现有连接可能中断。</p>`;
}
function rules(data){
  const rows=(data.rules||[]).filter(r=>!search||JSON.stringify(r).toLowerCase().includes(search)).slice(0,500).map(r=>[esc(r.index+1),esc(r.type),esc(r.payload||'—'),esc(r.proxy),esc(r.extra?.hitCount||0)]);
  $('live').innerHTML=rows.length?table(['顺序','类型','匹配条件','策略','命中次数'],rows):empty('没有匹配的规则');
}
async function refresh(force=false){
  if(polling&&!force)return;
  const id=++revision;
  polling=true;
  try{
    const s=await api('status');
    if(id!==revision)return;
    state=s;sample(s);
    $('health').textContent=s.traffic?'运行中':s.running?'连接内核中':'已停止';
    $('health').className='pill'+(s.traffic?' online':'');
    $('power').disabled=false;$('power').className=s.running?'danger':'solid';
    $('power').innerHTML=icon('power')+(s.running?'停止服务':'启动服务');
    $('power').dataset.do=s.running?'stop':'start';
    const stopped=!s.traffic;
    if(page==='home')home();
    if(page==='profiles'){profiles();return}
    if(page==='settings'){if(force)settings();return}
    if(page==='logs'){
      const data=await api('logs');
      if(id!==revision)return;
      if(force)$('view').innerHTML='<section class="card"><div class="row"><h2>内核运行日志</h2><label class="check"><input type="checkbox" id="follow" checked> 跟随最新</label></div><pre id="log"></pre></section>';
      if($('log')&&($('follow').checked||force)){
        $('log').textContent=data.log||'暂无日志';$('log').scrollTop=$('log').scrollHeight;
      }
      return;
    }
    if(stopped){
      if(page==='home')connections({},true);
      else $('view').innerHTML='<div class="card">'+empty('请先启动服务')+'</div>';
      return;
    }
    if(page==='groups'){const r=await api('groups');if(id===revision)groups(r);return}
    const data=page==='home'?s:await api(page);
    if(id!==revision)return;
    if(page!=='home'&&(force||!$('filter'))){
      $('view').innerHTML=`<section class="card"><div class="row"><h2>${page==='rules'?'路由规则 · 最多显示 500 条':'实时连接 · 最近 300 条'}</h2><input id="filter" placeholder="搜索" aria-label="搜索"></div><div id="live"></div></section>`;
      $('filter').value=search;
      $('filter').oninput=()=>{search=$('filter').value.toLowerCase();refresh()};
    }
    if(page==='rules')rules(data);else connections(data,page==='home');
  }catch(e){if(id===revision)warning(e.message)}
  finally{if(id===revision)polling=false}
}
function navigate(){
  const key=location.hash.slice(1);
  page=Object.hasOwn(pages,key)?key:'home';
  search='';warning();$('title').textContent=pages[page];
  $('nav').innerHTML=Object.entries(pages).map(([k,v])=>`<a class="${page===k?'on':''}" href="#${k}">${icon(k,19)}${v}</a>`).join('');
  $('view').innerHTML='<p class="muted">正在读取…</p>';refresh(true);
}
function setSource(value){
  source=value;$('yamlArea').hidden=value!=='yaml';$('urlArea').hidden=value!=='url';
  $('providerUrl').required=value==='url';$('yaml').required=value==='yaml';
  for(const b of $('sources').children)b.classList.toggle('on',b.dataset.source===source);
}
async function edit(index){
  const data=index===null?{name:'',yaml:''}:await api('profile',{index});
  editIndex=index;$('editTitle').textContent=index===null?'添加配置':'编辑配置';
  $('profileName').value=data.name;$('yaml').value=data.yaml;$('file').value='';$('providerUrl').value='';
  $('activate').checked=index===null||index===state.active;$('activate').disabled=index===state.active;
  $('sources').hidden=index!==null;$('editError').textContent='';setSource('yaml');$('editor').showModal();
}
$('file').onchange=async()=>{
  const f=$('file').files[0];if(!f)return;
  if(f.size>1048576){$('editError').textContent='文件超过 1 MiB';return}
  $('yaml').value=await f.text();if(!$('profileName').value)$('profileName').value=f.name.replace(/\.ya?ml$/i,'');
};
$('cancel').onclick=()=>$('editor').close();
$('sources').onclick=e=>{if(e.target.dataset.source)setSource(e.target.dataset.source)};
$('editForm').onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const submit=e.submitter;busy=true;submit.disabled=true;$('editError').textContent='正在校验配置…';
  try{
    let yaml=$('yaml').value;
    if(source==='url'){
      const url=new URL($('providerUrl').value);
      if(url.protocol!=='https:')throw Error('仅支持 HTTPS 地址');
      yaml='proxy-providers:\n  subscription:\n    type: http\n    url: '+JSON.stringify(url.href)+'\n    interval: 3600\nproxy-groups:\n  - name: 节点选择\n    type: select\n    use: [subscription]\nrules:\n  - MATCH,节点选择\n';
    }
    await api('save',{index:editIndex,profile:{name:$('profileName').value.trim(),yaml},activate:$('activate').checked});
    $('editor').close();notify('配置已保存');await refresh(true);
  }catch(error){$('editError').textContent=error.message}
  finally{busy=false;submit.disabled=false}
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-do]');
  if(!b||busy||!state)return;
  const {do:act,i,group}=b.dataset,index=Number(i);
  warning();busy=true;b.disabled=true;
  let waiting;
  try{
    if(act==='profiles'){location.hash='profiles';return}
    if(act==='new'||act==='edit'){await edit(act==='new'?null:index);return}
    if(act==='export'){
      const profile=await api('profile',{index}),a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([profile.yaml],{type:'application/yaml'}));a.download=profile.name+'.yaml';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;
    }
    if(act==='delete'&&!confirm('删除配置「'+state.profiles[index]+'」？'))return;
    if(act==='start'&&state.settings.transparent&&!confirm('启动后接管 LAN 公网 IPv4 TCP / UDP 新连接。PF 过滤规则看到的是转发后的本机地址，原有的目的地址或端口限制可能失效。确定已检查策略并继续？'))return;
    waiting=setTimeout(()=>notify('操作进行中…'),600);
    if(act==='mode'||act==='saveSettings'){
      const settings={...state.settings};
      if(act==='mode'){
        if(settings.mode===i)return;
        settings.mode=i;
      }else{
        Object.assign(settings,{transparent:$('transparent').checked,autostart:$('autostart').checked,port:Number($('port').value),level:$('level').value,bypass:$('bypass').value.split(/\s+/).filter(Boolean)});
      }
      await api('settings',{settings});
    }else if(act==='choose'){await api('select',{group,name:i})}
    else if(act==='delay'){const r=await api('delay',{node:i});notify(i+' · '+r.delay+' ms');await refresh(true);return}
    else if(act==='close'){await api('close',{id:i})}
    else await api(act,['activate','delete'].includes(act)?{index}:{});
    notify(({start:'服务已启动',stop:'服务已停止',restart:'服务已重启',choose:'已切换节点',activate:'已启用配置',delete:'已删除配置',close:'已断开连接'})[act]||'设置已应用');
    await refresh(true);
  }catch(error){warning(error.message);await refresh(true)}
  finally{clearTimeout(waiting);busy=false;b.disabled=false}
});
$('refresh').innerHTML=icon('refresh');$('refresh').onclick=()=>{warning();refresh(true)};
$('back').innerHTML=icon('back')+'返回 pfSense';
$('theme').onclick=()=>theme(!document.documentElement.classList.contains('dark'));
theme(localStorage.getItem('pfclash-theme')==='dark');
window.addEventListener('hashchange',navigate);
window.addEventListener('resize',()=>{if($('plot'))$('plot').innerHTML=chart()});
navigate();
setInterval(()=>{if(!document.hidden&&!busy&&!$('editor').open&&['home','logs','connections'].includes(page))refresh()},2000);
