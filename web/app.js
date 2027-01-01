'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shapes = {
 globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M2 12h20 M12 2Q3 12 12 22Q21 12 12 2',
 databases:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
 network:'M2 4h8v6H2z M14 14h8v6h-8z M6 10v7h8 M18 14V7h-8',updates:'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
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
let language,pages,modes;
const tr=(en,zh)=>language==='zh-CN'?zh:en;
const labels=[...document.querySelectorAll('[data-zh]')].map(el=>[el,el.textContent]);
const hints=[...document.querySelectorAll('[data-zh-placeholder]')].map(el=>[el,el.placeholder]);
const aria=[...document.querySelectorAll('[data-zh-label]')].map(el=>[el,el.getAttribute('aria-label')]);

function setLanguage(locale){
  language=locale;
  document.documentElement.lang=language;
  for(const [el,en] of labels)el.textContent=tr(en,el.dataset.zh);
  for(const [el,en] of hints)el.placeholder=tr(en,el.dataset.zhPlaceholder);
  for(const [el,en] of aria)el.setAttribute('aria-label',tr(en,el.dataset.zhLabel));
  pages={home:tr('Overview','概览'),groups:tr('Proxies','代理组'),profiles:tr('Profiles','配置文件'),connections:tr('Connections','连接'),rules:tr('Rules','规则'),logs:tr('Logs','日志'),network:tr('Network','网络'),databases:tr('Databases','策略库'),settings:tr('Settings','设置'),updates:tr('Updates','升级')};
  modes={rule:tr('Rule','规则'),global:tr('Global','全局'),direct:tr('Direct','直连')};
  $('language').lang=tr('zh-CN','en');
  $('language').innerHTML=icon('globe')+tr('简体中文','English');
  $('back').innerHTML=icon('back')+tr('Back to pfSense','返回 pfSense');
  theme(localStorage.getItem('pfclash-theme')==='dark');
}
let state,page,busy=false,polling=false,previous,samples=[],noticeTimer,editIndex,source,search='',revision=0;
const elapsed=s=>s<60?s+tr(' s',' 秒'):s<3600?Math.floor(s/60)+tr(' min',' 分钟'):Math.floor(s/3600)+tr(' h ',' 小时 ')+Math.floor(s%3600/60)+tr(' min',' 分钟');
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
  body.set('language',language);
  body.set('payload',JSON.stringify({action,...data}));
  const response=await fetch(location.pathname,{method:'POST',body,cache:'no-store',credentials:'same-origin'});
  let result;
  try{result=await response.json()}catch{throw Error(tr('Refresh the page and sign back in to pfSense.','请刷新页面并重新登录 pfSense')) }
  if(!result.ok)throw Error(result.error||tr('Operation failed','操作失败'));
  return result.data;
}
function theme(dark){
  document.documentElement.classList.toggle('dark',dark);
  localStorage.setItem('pfclash-theme',dark?'dark':'light');
  $('theme').innerHTML=icon(dark?'sun':'moon')+'<span>'+(dark?tr('Light mode','浅色模式'):tr('Dark mode','深色模式'))+'</span>';
  $('theme').ariaLabel=dark?tr('Light mode','浅色模式'):tr('Dark mode','深色模式');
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
      lines+=`<text x="${x}" y="${h-2}" text-anchor="${i===4?'end':i?'middle':'start'}">${i===4?tr('Now','现在'):(60-i*15)+'s'}</text>`;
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
  const metrics=[tr('Download','下载速度'),tr('Upload','上传速度'),tr('Connections','活跃连接')].map((label,i)=>{
    const [n,u]=num(samples.at(-1)[i]);
    const value=i===2?(t.count||0):n, unit=i===2?tr('','条'):u+'/s';
    const note=i===2?tr('Total ','总流量 ')+bytes((t.down||0)+(t.up||0)):(i?tr('Uploaded ','累计上传 '):tr('Downloaded ','累计下载 '))+bytes(i?t.up:t.down);
    return `<section class="card metric"><div><span class="icon">${icon(['down','up','connections'][i],20)}</span>${label}</div><div class="value"><b>${value}</b>${unit}</div><small>${note}</small><div class="spark">${chart(i)}</div></section>`;
  }).join('');
  const fact=(ico,k,v)=>`<div class="row"><span class="inline">${icon(ico,16)}${k}</span>${v}</div>`;
  $('view').innerHTML=`<div class="grid metrics">${metrics}</div>
    <div class="grid dashboard"><section class="card chart"><div class="row"><h2>${tr('Live traffic','实时流量')}</h2><div class="keys"><span class="key">${tr('Download','下载')}</span><span class="key">${tr('Upload','上传')}</span></div></div><div id="plot" role="img" aria-label="${tr('Download and upload rates over the past 60 seconds','过去 60 秒上传和下载速率')}"></div></section>
    <section class="card"><div class="row"><h2>${tr('Proxy mode','代理模式')}</h2><a href="#settings" class="text-btn">${tr('Settings','设置')} ${icon('right',13)}</a></div>
    <div class="seg">${Object.keys(modes).map(m=>btn('mode',modes[m],m,m===cfg.mode?'on':'')).join('')}</div>
    <div class="facts">${fact('profiles',tr('Profile','当前配置'),btn('profiles','<span class="truncate">'+esc(state.profiles[state.active])+'</span>','','text-btn'))}
    ${fact('lan',tr('LAN routing','LAN 分流'),'<b class="'+(info?.transparent?'on':'')+'">'+(info?.transparent?esc(info.lan)+tr(' · Active',' · 已接管'):cfg.transparent?tr('On when running','启动后接管'):tr('Disabled','未启用'))+'</b>')}
    ${fact('up',tr('Outbound','外网出口'),'<b>'+esc(info?.external||state.external_interfaces[cfg.network.external]||(cfg.network.external?tr('Unavailable','不可用'):tr('System routing','系统路由')))+'</b>')}
    ${fact('port',tr('Mixed port','混合端口'),'<b>'+cfg.port+'</b>')}
    ${fact('chip',info?.native?tr('Native PF','原生 PF'):info?.core_mode==='pf'?'pfClash Core':tr('Mihomo core','Mihomo 内核'),'<a class="text-btn" href="#updates">'+esc(info?.version||tr('Manage cores','管理内核'))+' '+icon('right',13)+'</a>')}
    ${fact('clock',tr('Uptime','运行时间'),'<b>'+(info?elapsed(Math.max(0,Math.floor(Date.now()/1000)-info.since)):'—')+'</b>')}</div></section></div>
    <section class="card"><div class="row"><h2>${tr('Recent connections','当前连接')}</h2><a class="text-btn" href="#connections">${tr('View all','查看全部')} ${icon('right',13)}</a></div><div id="live"></div></section>`;
  $('plot').innerHTML=chart();
}
function table(head,rows){
  return `<div class="scroller"><table><thead><tr>${head.map(t=>'<th>'+t+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`;
}
function connections(data,brief=false){
  const rows=(data.connections||[]).filter(c=>!search||brief||JSON.stringify(c).toLowerCase().includes(search)).sort((a,b)=>Date.parse(b.start)-Date.parse(a.start)).slice(0,brief?4:300).map(c=>{
    const m=c.metadata||{};
    const row=[esc((m.host||m.sniffHost||m.destinationIP||'—')+':'+m.destinationPort),esc((m.network||'').toUpperCase()),esc(c.rule),esc(c.chains?.join(' ← ')),bytes(c.download),bytes(c.upload)];
    if(!brief)row.push(btn('close',tr('Disconnect','断开'),c.id,'text-btn danger'));
    return row;
  });
  const head=[tr('Destination','目标地址'),tr('Protocol','协议'),tr('Rule','匹配规则'),tr('Proxy chain','代理链'),tr('Download','下载'),tr('Upload','上传')];
  if(!brief)head.push(tr('Actions','操作'));
  $('live').innerHTML=rows.length?table(head,rows):empty(state.running?tr('No matching connections','暂无匹配的连接'):tr('Start the service to see live connections.','服务已停止，启动后可查看实时连接'));
}
function groups(data){
  const proxies=data.proxies||{};
  const grouped=Object.values(proxies).filter(p=>Array.isArray(p.all)&&!p.hidden);
  grouped.sort((a,b)=>(Number(b.name==='GLOBAL')-Number(a.name==='GLOBAL'))*(state.settings.mode==='global'?1:-1));
  $('view').innerHTML=grouped.map(p=>`<section class="card group"><div class="row"><div class="inline"><h2>${esc(p.name)}</h2><span class="tag">${esc(p.type)}</span></div><span class="muted">${p.all.length} ${tr(p.all.length===1?'option':'options','个选项')}</span></div>
    <div class="grid">${p.all.map(name=>{
      const node=proxies[name]||{},ms=node.history?.at(-1)?.delay;
      return `<div class="node ${name===p.now?'on':''}"><button ${p.type==='Selector'?'':'disabled'} data-do="choose" data-group="${esc(p.name)}" data-i="${esc(name)}"><div class="truncate">${name===p.now?'✓ ':''}${esc(name)}</div><small>${esc(node.type||tr('Provider proxy','订阅节点'))}</small></button>${['REJECT','REJECT-DROP'].includes(name)?'':btn('delay',ms?esc(ms)+' ms':icon('bolt',16)+tr(' Test',' 测速'),name,'text-btn')}</div>`;
    }).join('')}</div></section>`).join('')||empty(tr('This profile has no proxy groups.','当前配置中没有代理组'));
}
function profiles(){
  $('view').innerHTML=`<div class="row"><span class="muted">${tr(`${state.profiles.length} ${state.profiles.length===1?'profile':'profiles'} · YAML or HTTPS subscription`,`共 ${state.profiles.length} 个配置 · 支持本地 YAML 和 HTTPS 节点订阅`)}</span>${btn('new',icon('plus')+tr('Add profile','添加配置'),'','solid')}</div><div class="grid two">`+state.profiles.map((p,i)=>
    `<section class="card ${i===state.active?'selected':''}"><div class="row"><h2 class="truncate">${icon('profiles')} ${esc(p)}</h2>${i===state.active?'<span class="pill online">'+tr('Active','使用中')+'</span>':''}</div>
    <div class="actions">${i===state.active?'':btn('activate',tr('Activate','启用'),i,'solid')}${btn('edit',tr('Edit','编辑'),i)}${btn('editRules',tr('Edit rules','编辑规则'),i)}${btn('export',tr('Export','导出'),i)}${i===state.active?'':btn('delete',tr('Delete','删除'),i,'danger')}</div></section>`).join('')+'</div>';
}
function settings(s=state.settings){
  const lan=esc(state.lan||'LAN');
  const control=(name,note,field)=>`<div class="row control"><div><h3>${name}</h3><p class="muted">${note}</p></div>${field}</div>`;
  const toggle=(id,label)=>`<input aria-label="${label}" type="checkbox" id="${id}" ${s[id]?'checked':''}>`;
  $('view').innerHTML=`<section class="card">
    ${control(tr('Transparent LAN routing','LAN 透明分流'),tr(`Route new TCP and UDP connections from ${lan} to public IPv4 addresses through Mihomo. IPv6 and private networks bypass it. Configure DNS on the Network page.`,`接管 ${lan} 的公网 IPv4 TCP / UDP 新连接。IPv6 和内网沿用原路径。DNS 策略在网络页面配置。`),toggle('transparent',tr('Transparent LAN routing','LAN 透明分流')))}
    ${control(tr('Start on boot','开机启动'),tr('Start the service when pfSense boots or resyncs packages.','pfSense 启动或重新同步软件包时运行服务。'),toggle('autostart',tr('Start on boot','开机启动')))}
    ${control(tr('Mixed port','混合端口'),tr('Listen for HTTP and SOCKS5 on 127.0.0.1 only.','仅在 127.0.0.1 上提供 HTTP 和 SOCKS5。'),'<input id="port" type="number" min="1024" max="65535" value="'+s.port+'" aria-label="'+tr('Mixed port','混合端口')+'">')}
    ${control(tr('Log level','日志级别'),tr('Debug logs may include browsing activity.','调试日志可能包含访问记录。'),'<select id="level" aria-label="'+tr('Log level','日志级别')+'">'+['silent','error','warning','info','debug'].map(l=>'<option '+(l===s.level?'selected':'')+'>'+l+'</option>').join('')+'</select>')}
    ${control(tr('Additional bypass networks','额外绕过的目标网段'),tr('Enter one IPv4 CIDR per line. Traffic to these networks bypasses Clash. Use this for internal VPN routes.','每行填写一个 IPv4 CIDR。这些目标不经过 Clash，适合内部 VPN 路由。'),'<textarea id="bypass" rows="3" aria-label="'+tr('Bypass networks','绕过网段')+'" placeholder="203.0.113.0/24">'+esc(s.bypass.join('\n'))+'</textarea>')}
    <div class="actions">${btn('saveSettings',tr('Save settings','保存设置'),'','solid')}${state.running?btn('restart',icon('refresh')+tr('Restart service','重启服务')):''}</div></section>
    <p class="muted">pfClash v${esc(state.manager)} · ${tr('Changing network settings restarts the service if running and may interrupt connections.','应用网络设置会重启运行中的服务，现有连接可能中断。')}</p>`;
}
function rules(data){
  const rows=(data.rules||[]).filter(r=>!search||JSON.stringify(r).toLowerCase().includes(search)).slice(0,500).map(r=>[esc(r.index+1),esc(r.type),esc(r.payload||'—'),esc(r.proxy),esc(r.extra?.hitCount||0)]);
  $('live').innerHTML=rows.length?table([tr('Order','顺序'),tr('Type','类型'),tr('Pattern','匹配条件'),tr('Policy','策略'),tr('Hits','命中次数')],rows):empty(tr('No matching rules','没有匹配的规则'));
}
async function refresh(force=false,draft){
  if(polling&&!force)return;
  const id=++revision;
  polling=true;
  try{
    const s=await api('status');
    if(id!==revision)return;
    state=s;sample(s);
    $('health').textContent=s.traffic?tr('Running','运行中'):s.running?tr('Starting','连接内核中'):tr('Stopped','已停止');
    $('health').className='pill'+(s.traffic?' online':'');
    $('power').disabled=$('language').disabled||s.upgrade.running;$('power').className=s.running?'danger':'solid';
    $('power').innerHTML=icon('power')+(s.running?tr('Stop service','停止服务'):tr('Start service','启动服务'));
    $('power').dataset.do=s.running?'stop':'start';
    const stopped=!s.traffic;
    if(page==='home')home();
    if(page==='profiles'){
      profiles();
      if(!stopped){
        $('view').insertAdjacentHTML('beforeend','<div id="providers"></div>');
        const providers=await api('providers');
        if(id===revision)providersView(providers);
      }
      return;
    }
    if(page==='network'){
      const [clients,book]=await Promise.all([api('clients'),api('rule_book',{index:s.active})]);
      if(id===revision)networkView(draft||s.settings.network,clients,book.choices);
      return;
    }
    if(page==='databases'){
      const data=await api('databases');
      if(id!==revision)return;
      if(force||!$('dbFiles'))databaseView(draft||s.settings.databases);
      databaseFiles(data);
      if(force&&s.traffic){
        const providers=await api('rule_providers');
        if(id===revision)ruleProvidersView(providers);
      }
      return;
    }
    if(page==='updates'){
      if(s.upgrade.running){updates={};updateView();return}
      const inventory=await api('core_info');
      if(id!==revision)return;
      cores=inventory;
      for(const key of ['core','pf']){
        if(updates[key]&&updates[key].current!==(cores[key]||''))delete updates[key];
      }
      updateView();return;
    }
    if(page==='rules'&&stopped){
      $('view').innerHTML=`<section class="card feature">${btn('editRules',tr('Edit rules','编辑规则'),s.active,'solid')}<small>${tr('Start the service to see live hits.','启动服务后可查看实时命中记录。')}</small></section>`;
      return;
    }
    if(page==='settings'){if(force)settings(draft);return}
    if(page==='logs'){
      const data=await api('logs');
      if(id!==revision)return;
      if(force)$('view').innerHTML='<section class="card"><div class="row"><h2>'+tr('Mihomo logs','内核运行日志')+'</h2><label class="check"><input type="checkbox" id="follow" checked> '+tr('Auto-scroll','跟随最新')+'</label></div><pre id="log"></pre></section>';
      if($('log')&&($('follow').checked||force)){
        $('log').textContent=data.log||tr('No logs yet','暂无日志');$('log').scrollTop=$('log').scrollHeight;
      }
      return;
    }
    if(stopped){
      if(page==='home')connections({},true);
      else $('view').innerHTML='<div class="card">'+empty(tr('Start the service to view this page.','请先启动服务'))+'</div>';
      return;
    }
    if(page==='groups'){const r=await api('groups');if(id===revision)groups(r);return}
    const data=page==='home'?s:await api(page);
    if(id!==revision)return;
    if(page!=='home'&&(force||!$('filter'))){
      $('view').innerHTML=`<section class="card"><div class="row"><h2>${page==='rules'?tr('Routing rules · Up to 500','路由规则 · 最多显示 500 条'):tr('Connections · Latest 300','实时连接 · 最近 300 条')}</h2>${page==='rules'?btn('editRules',tr('Edit rules','编辑规则'),s.active,'solid'):''}<input id="filter" placeholder="${tr('Search','搜索')}" aria-label="${tr('Search','搜索')}"></div><div id="live"></div></section>`;
      $('filter').value=search;
      $('filter').oninput=()=>{search=$('filter').value.toLowerCase();refresh()};
    }
    if(page==='rules')rules(data);else connections(data,page==='home');
  }catch(e){if(id===revision)warning(e.message)}
  finally{if(id===revision)polling=false}
}
function navigate(draft){
  const key=location.hash.slice(1);
  page=Object.hasOwn(pages,key)?key:'home';
  warning();$('title').textContent=pages[page];
  $('nav').innerHTML=Object.entries(pages).map(([k,v])=>`<a class="${page===k?'on':''}" href="#${k}">${icon(k,19)}${v}</a>`).join('');
  $('view').innerHTML='<p class="muted">'+tr('Loading…','正在读取…')+'</p>';refresh(true,draft);
}
function setSource(value){
  source=value;$('yamlArea').hidden=value!=='yaml';$('urlArea').hidden=value!=='url';
  $('providerUrl').required=value==='url';$('yaml').required=value==='yaml';
  for(const b of $('sources').children)b.classList.toggle('on',b.dataset.source===source);
}
async function edit(index){
  const data=index===null?{name:'',yaml:''}:await api('profile',{index});
  editIndex=index;$('editTitle').textContent=index===null?tr('Add profile','添加配置'):tr('Edit profile','编辑配置');
  $('profileName').value=data.name;$('yaml').value=data.yaml;$('file').value='';$('providerUrl').value='';
  $('activate').checked=index===null||index===state.active;$('activate').disabled=index===state.active;
  $('sources').hidden=index!==null;$('editError').textContent='';setSource('yaml');$('editor').showModal();
}
$('file').onchange=async()=>{
  const f=$('file').files[0];if(!f)return;
  if(f.size>1048576){$('editError').textContent=tr('File exceeds 1 MiB','文件超过 1 MiB');return}
  $('yaml').value=await f.text();if(!$('profileName').value)$('profileName').value=f.name.replace(/\.ya?ml$/i,'');
};
$('cancel').onclick=()=>$('editor').close();
$('sources').onclick=e=>{if(e.target.dataset.source)setSource(e.target.dataset.source)};
$('editForm').onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const submit=e.submitter;busy=true;submit.disabled=true;$('editError').textContent=tr('Validating profile…','正在校验配置…');
  try{
    let yaml=$('yaml').value;
    if(source==='url'){
      const url=new URL($('providerUrl').value);
      if(url.protocol!=='https:')throw Error(tr('Only HTTPS URLs are supported.','仅支持 HTTPS 地址'));
      const group=tr('Proxy','节点选择');
      yaml='proxy-providers:\n  subscription:\n    type: http\n    url: '+JSON.stringify(url.href)+'\n    interval: 3600\nproxy-groups:\n  - name: '+group+'\n    type: select\n    use: [subscription]\nrules:\n  - MATCH,'+group+'\n';
    }
    await api('save',{index:editIndex,profile:{name:$('profileName').value.trim(),yaml},activate:$('activate').checked});
    $('editor').close();notify(tr('Profile saved','配置已保存'));await refresh(true);
  }catch(error){$('editError').textContent=error.message}
  finally{busy=false;submit.disabled=false}
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-do]');
  if(!b||busy||!state)return;
  const {do:act,i,group}=b.dataset,index=Number(i);
  warning();busy=true;b.disabled=true;$('language').disabled=true;$('power').disabled=true;
  let waiting;
  try{
    if(act==='editRules'){await editRules(index);return}
    if(act==='profiles'){location.hash='profiles';return}
    if(act==='new'||act==='edit'){await edit(act==='new'?null:index);return}
    if(act==='export'){
      const profile=await api('profile',{index}),a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([profile.yaml],{type:'application/yaml'}));a.download=profile.name+'.yaml';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;
    }
    if(act==='delete'&&!confirm(tr(`Delete profile “${state.profiles[index]}”?`,`删除配置「${state.profiles[index]}」？`)))return;
    if(act==='start'&&state.settings.transparent&&!confirm(tr('Starting the service redirects new TCP and UDP connections to public IPv4 addresses on selected networks. DNS interception also redirects port 53 if enabled. PF filters see the local redirect address, so existing destination IP or port restrictions may stop working. Have you reviewed your rules and want to continue?','启动后接管所选内网到公网的 IPv4 TCP / UDP 新连接。开启 DNS 接管还会重定向 53 端口。PF 过滤规则看到的是转发后的本机地址，原有的目的地址或端口限制可能失效。确定已检查策略并继续？')))return;
    waiting=setTimeout(()=>notify(tr('Working…','操作进行中…')),600);
    if(['refreshGeo','restoreGeo','refreshRules','refreshRule','saveData'].includes(act)){
      await databaseAction(act,i);
      return;
    }
    if(act==='saveNetwork'){
      const network=networkDraft();
      if(!network.interfaces.length)throw Error(tr('Select at least one interface.','请至少选择一个接口。'));
      if(state.running&&state.settings.transparent&&!confirm(tr('Apply these redirects and restart? Check PF restrictions on every selected interface, including port 1053 for DNS.','确认修改接管规则并重启？请先检查所有已选接口的 PF 限制，包括 DNS 的 1053 端口。')))return;
      await api('settings',{settings:{...state.settings,network}});
    }else if(act==='updateProvider'){
      await api('update_provider',{name:i});await refresh(true);notify(tr('Provider updated','订阅已更新'));return;
    }else if(act==='checkUpdate'){
      delete updates[i];
      updates[i]=await api('check_update',{component:i});
      if(page==='updates')updateView();
      return;
    }else if(act==='selectCore'){
      const message=i==='native'?tr('Use experimental native PF on this isolated test firewall? It gives the fork a read-only PF lookup descriptor. Device policies require the Rust bridge.','仅限隔离测试。启用实验性原生 PF 后，自有内核会获得受限只读 PF 查询权限。设备策略需要 Rust 转发。确认切换？'):
        tr('Switch to ','确认切换到 ')+(i==='pf'?'pfClash Core':'Mihomo')+tr(' with the Rust bridge?',' 并使用 Rust 转发？');
      if(!confirm(message))return;
      await api('select_core',{target:i});
      await refresh(true);notify(tr('Core selected. Start the service when ready.','已切换内核，请手动启动服务。'));return;
    }else if(act==='installUpdate'){
      const {tag,sha256}=updates[i].update;
      if(!confirm(tr('Install ','确定安装 ')+({app:'pfClash',core:'Mihomo',pf:'pfClash Core'})[i]+' '+tag+'?'+(i==='pf'?tr(' For isolated tests only.',' 仅限隔离测试。'):'')))return;
      await api('install_update',{component:i,tag,sha256});updates={};await refresh(true);return;
    }else if(act==='mode'||act==='saveSettings'){
      const settings={...state.settings};
      if(act==='mode'){
        if(settings.mode===i)return;
        settings.mode=i;
      }else{
        if(state.running&&!settings.transparent&&$('transparent').checked&&!confirm(tr('Enable PF redirects now? Review destination restrictions for the selected networks first.','将立即启用 PF 重定向，请确认已检查所选内网的目标限制。')))return;
        Object.assign(settings,{transparent:$('transparent').checked,autostart:$('autostart').checked,port:Number($('port').value),level:$('level').value,bypass:$('bypass').value.split(/\s+/).filter(Boolean)});
      }
      await api('settings',{settings});
    }else if(act==='choose'){await api('select',{group,name:i})}
    else if(act==='delay'){const r=await api('delay',{node:i});notify(i+' · '+r.delay+' ms');await refresh(true);return}
    else if(act==='close'){await api('close',{id:i})}
    else await api(act,['activate','delete'].includes(act)?{index}:{});
    await refresh(true);
    notify(({start:tr('Service started','服务已启动'),stop:tr('Service stopped','服务已停止'),restart:tr('Service restarted','服务已重启'),choose:tr('Proxy changed','已切换节点'),activate:tr('Profile activated','已启用配置'),delete:tr('Profile deleted','已删除配置'),close:tr('Connection closed','已断开连接')})[act]||tr('Settings applied','设置已应用'));
  }catch(error){if(!['saveNetwork','saveSettings','checkUpdate','saveData','refreshGeo','restoreGeo','refreshRules','refreshRule'].includes(act))await refresh(true);warning(error.message)}
  finally{clearTimeout(waiting);busy=false;b.disabled=false;$('language').disabled=false;$('power').disabled=!!state.upgrade.running}
});
$('refresh').innerHTML=icon('refresh');$('refresh').onclick=()=>{warning();refresh(true)};
$('theme').onclick=()=>theme(!document.documentElement.classList.contains('dark'));
$('language').onclick=()=>{
  if(busy)return;
  const draft=page==='databases'&&$('geoHours')?databaseDraft():page==='network'&&$('dnsMode')?networkDraft():page==='settings'&&$('port')?{
    port:$('port').value, level:$('level').value, bypass:$('bypass').value.split('\n'),
    transparent:$('transparent').checked, autostart:$('autostart').checked
  }:undefined;
  $('notice').hidden=true;
  setLanguage(tr('zh-CN','en'));
  localStorage.setItem('pfclash-language',language);
  navigate(draft);
};
const preferred=localStorage.getItem('pfclash-language');
setLanguage(['en','zh-CN'].includes(preferred)?preferred:/^zh(?:-|$)/i.test(navigator.language)?'zh-CN':'en');
window.addEventListener('hashchange',()=>{search='';navigate()});
window.addEventListener('resize',()=>{if($('plot'))$('plot').innerHTML=chart()});
navigate();
setInterval(()=>{if(!document.hidden&&!busy&&!$('editor').open&&!$('ruleEditor').open&&(['home','logs','connections'].includes(page)||(page==='updates'&&state?.upgrade?.running)||(page==='databases'&&geoBusy)))refresh()},2000);
