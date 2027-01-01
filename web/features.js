'use strict';
// Local UI for network assignments, providers, rule editing and release management.
const options=(list,chosen)=>list.map(name=>`<option ${name===chosen?'selected':''}>${esc(name)}</option>`).join('');
const field=(label,input)=>`<label class="field"><span>${label}</span>${input}</label>`;
let leases=[],policies=[],book,rulePage=0,updates={};
function networkDraft(){
  return {
    external:$('outbound').value,
    interfaces:[...document.querySelectorAll('[name=iface]:checked')].map(c=>c.value),
    dns:$('dnsMode').value,domestic:$('domestic').value.trim(),upstream:$('upstream').value.trim(),
    domains:$('domains').value.trim().split(/[\s,]+/).filter(Boolean),
    clients:[...$('clientList').children].map(row=>({ip:row.querySelector('input').value.trim(),policy:row.querySelector('select').value}))
  };
}

function addClient({ip='',policy='DIRECT'}={}){
  const row=document.createElement('div');
  row.className='assignment';
  row.innerHTML=`<input aria-label="${tr('Client IPv4','设备 IPv4')}" placeholder="192.168.1.20" value="${esc(ip)}" list="leaseIPs">
    <select aria-label="${tr('Policy','策略')}">${options([...new Set([...policies,policy])],policy)}</select>
    <button class="icon-btn danger" aria-label="${tr('Remove assignment','移除分配')}">×</button><small></small>`;
  const input=row.querySelector('input');
  input.oninput=()=>{
    const c=leases.find(x=>x.ip===input.value);
    row.querySelector('small').textContent=c?[c.name,c.mac,c.static?tr('Reserved','静态租约'):tr('Dynamic','动态租约')].filter(Boolean).join(' · '):'';
  };
  row.querySelector('button').onclick=()=>row.remove();
  $('clientList').append(row);
  input.oninput();
  return input;
}

function networkView(cfg,clients,policyNames){
  leases=clients;
  policies=policyNames;
  const devices=Object.entries(state.interfaces);
  const exits=Object.entries(state.external_interfaces);
  const choices=devices.map(([id,name])=>`<label class="check net-chip">
      <input type="checkbox" name="iface" value="${esc(id)}" ${cfg.interfaces.includes(id)?'checked':''}>${esc(id.toUpperCase())} · ${esc(name)}</label>`).join('');
  const missing=cfg.interfaces.filter(x=>!Object.hasOwn(state.interfaces,x));
  $('view').innerHTML=`<section class="card feature">
    <div class="row"><h2>${tr('Internal interfaces','内网接口')}</h2><a href="#settings" class="text-btn">${tr('Routing settings','分流设置')} ${icon('right',13)}</a></div>
    <p class="muted">${tr('Choose enabled LAN or OPT assignments, including assigned VLANs. Confirm each is an internal network.','可选择已启用的 LAN 或 OPT，包括已分配的 VLAN。请确认每个选项都是内网。')}</p>
    <div class="wrap">${choices||tr('No eligible interfaces','没有可用接口')}</div>
    ${missing.length?`<p class="error">${tr('Unavailable','接口不可用')} · ${esc(missing.join(', '))}</p>`:''}
    <div class="routing-exit">
      ${field(tr('External interface','外网接口'),`<select id="outbound">
        <option value="">${tr('Automatic · System routing','自动 · 使用系统路由')}</option>
        ${cfg.external&&!Object.hasOwn(state.external_interfaces,cfg.external)?`<option value="${esc(cfg.external)}">${esc(cfg.external)} · ${tr('Unavailable','不可用')}</option>`:''}
        ${exits.map(([id,name])=>`<option value="${esc(id)}">${esc(id.toUpperCase())} · ${esc(name)}</option>`).join('')}</select>`)}
      <p class="muted">${tr('Bind Mihomo connections to this interface’s source address. pfSense still selects the gateway. Check system routing for multi-WAN.','Mihomo 出站连接绑定此接口的源地址。实际网关由 pfSense 决定，多 WAN 请检查系统路由。')}</p>
    </div>
    ${state.settings.transparent?'':`<p class="muted">${tr('Transparent routing is off. Enable it in Settings to redirect traffic.','透明分流已关闭，在设置中开启后才能接管流量。')}</p>`}
    </section>
    <section class="card feature">
    <h2>${tr('DNS routing','DNS 分流')}</h2>
    <p class="muted">${tr('When enabled, intercept IPv4 TCP/UDP port 53, including queries to pfSense. Local DNS overrides may stop working. DoH, DoT and IPv6 are outside this redirect.','启用后接管 IPv4 TCP/UDP 53 端口，包括发往 pfSense 的查询。原有本地域名解析可能失效。此规则不接管 DoH、DoT 或 IPv6。')}</p>
    <div class="net-fields">
      ${field(tr('DNS mode','DNS 模式'),`<select id="dnsMode"><option value="off">${tr('Off','关闭')}</option><option value="redir-host">Redir-Host</option><option value="fake-ip">Fake-IP</option></select>`)}
      ${field(tr('Domestic resolver','国内 DNS'),`<input id="domestic" value="${esc(cfg.domestic)}">`)}
      ${field(tr('Default resolver','其他域名 DNS'),`<input id="upstream" value="${esc(cfg.upstream)}">`)}
    </div>
    ${field(tr('Domestic domain patterns','国内域名匹配'),`<input id="domains" placeholder="+.cn, geosite:cn" value="${esc(cfg.domains.join(', '))}">`)}
    <p class="muted">${tr('Separate patterns with commas. +.cn covers the .cn suffix. Add geosite:cn for the China list (may require a download). Fake-IP reserves 198.18.0.0/16. Clear client DNS caches when changing modes.','多个条件用逗号分隔。+.cn 仅覆盖 .cn 后缀，可添加 geosite:cn 使用中国域名库（可能需下载）。Fake-IP 占用 198.18.0.0/16，切换模式后请清理客户端 DNS 缓存。')}</p>
    </section>
    <section class="card feature">
    <div class="row"><h2>${tr('Device policies','设备策略')}</h2><button id="addClient">${icon('plus')}${tr('Add device','添加设备')}</button></div>
    <p class="muted">${tr('Overrides the profile mode and rules for redirected traffic. Assign by IPv4 and reserve the address in DHCP. A reassigned IP inherits the policy. Unlisted clients follow the profile.','已接管流量优先使用设备策略。按 IPv4 识别，请在 DHCP 中固定地址，IP 换机后策略会随地址转移。未列出的设备遵循当前配置。')}</p>
    <datalist id="leaseIPs">${leases.map(c=>`<option value="${esc(c.ip)}">${esc(c.name)} ${esc(c.mac)}</option>`).join('')}</datalist>
    <div id="clientList"></div>
    <details><summary>${tr('DHCP leases','DHCP 租约')} · ${leases.length}</summary>
      ${leases.length?table(['IPv4',tr('Name','名称'),'MAC',tr('Interface','接口'),''],leases.map((c,i)=>[esc(c.ip),esc(c.name),esc(c.mac),esc(c.interface),`<button class="text-btn" data-client="${i}">${tr('Assign','分配策略')}</button>`])):`<p class="muted">${tr('No active leases found. Add an IPv4 address manually.','未发现可用租约，可手动输入 IPv4 地址。')}</p>`}
    </details></section><div class="row"><small>${tr('Applying changes restarts the running service.','应用变更会重启运行中的服务。')}</small>${btn('saveNetwork',tr('Apply network settings','应用网络设置'),'','solid')}</div>`;
  $('outbound').value=cfg.external;
  const internal=[...document.querySelectorAll('[name=iface]')];
  const syncInterfaces=()=>{
    const selected=new Set(internal.filter(el=>el.checked).map(el=>state.interfaces[el.value]));
    for(const o of $('outbound').options)o.disabled=!!o.value&&selected.has(state.external_interfaces[o.value]);
    const external=state.external_interfaces[$('outbound').value];
    for(const el of internal)el.disabled=!el.checked&&!!external&&state.interfaces[el.value]===external;
  };
  for(const input of [...internal,$('outbound')])input.onchange=syncInterfaces;
  syncInterfaces();
  $('dnsMode').value=cfg.dns;
  cfg.clients.forEach(addClient);
  $('addClient').onclick=()=>addClient().focus();
  for(const b of document.querySelectorAll('[data-client]'))b.onclick=()=>{
    const {ip}=leases[Number(b.dataset.client)];
    const existing=[...$('clientList').querySelectorAll('input')].find(x=>x.value===ip);
    (existing||addClient({ip})).focus();
  };
}

function providersView(items){
  const host=$('providers');
  if(!host)return;
  host.innerHTML=`<section class="card feature"><h2>${tr('Active subscriptions','当前订阅')}</h2><p class="muted">${tr('Usage and expiry depend on the information supplied by the provider.','流量和到期日以订阅提供方返回的信息为准。')}</p>
    ${items.map(p=>{
      const q=p.quota||{},used=Number(q.Upload||0)+Number(q.Download||0),total=Number(q.Total||0);
      const quota=total>0?`${bytes(Math.max(0,total-used))} ${tr('left of','剩余 / 总量')} ${bytes(total)}`:tr('Quota unknown','流量未知');
      const expiry=q.Expire>0?new Date(q.Expire*1000).toLocaleDateString(language):'—';
      return `<div class="provider"><div class="row"><strong>${esc(p.name)} · ${p.count} ${tr('proxies','节点')}</strong>${String(p.type).toLowerCase()==='http'?btn('updateProvider',icon('refresh',16)+tr('Update now','立即更新'),p.name):''}</div>
        ${total>0?`<progress value="${Math.min(total,used)}" max="${total}"></progress>`:''}
        <small>${esc(quota)} · ${tr('Expires','到期')} ${expiry} · ${tr('Updated','更新于')} ${p.updated?new Date(p.updated).toLocaleString(language):'—'}</small></div>`;
    }).join('')||tr('No proxy providers in the active profile.','当前配置没有节点订阅。')}</section>`;
}

let cores={};
function updateCard(key){
  const fork=key==='pf',app=key==='app';
  const name=app?'pfClash':fork?'pfClash Core':tr('Mihomo core','Mihomo 内核');
  const result=updates[key],u=result?.update;
  const selected=fork?['pf','native'].includes(cores.mode):!app&&cores.mode==='core';
  const ver=app?'v'+state.manager:cores[key];
  const unsupported=fork&&!cores.supported;
  const title=app?tr('Management package','管理软件'):fork?tr('Experimental','实验版'):tr('Stable','稳定版');
  const source=app?'joch666/pfClash':fork?'joch666/pfClash-core':'MetaCubeX/mihomo';
  const check=app?tr('Check for updates','检查更新'):fork?tr('Check fork updates','检查自有内核更新'):tr('Check core updates','检查内核更新');
  const use=(mode,text)=>mode!==cores.mode?btn('selectCore',text,mode):'';
  const nextMode=!app&&ver&&!unsupported&&(fork||!selected);
  const switchButtons=fork?use('pf',tr('Use Rust bridge','使用 Rust 转发'))+use('native',tr('Use native PF','使用原生 PF')):use('core',tr('Use stable core','使用官方内核'));
  const active=cores.mode==='native'?tr('Selected · Native PF','已选用 · 原生 PF'):tr('Selected · Rust bridge','已选用 · Rust 转发');
  return `<section class="card feature upgrade-card" id="update-${key}">
    <div class="row"><div class="inline"><span class="icon">${icon(app?'updates':'chip',20)}</span><h2>${name}</h2><span class="tag">${title}</span></div>
      ${selected?`<span class="tag online">${active}</span>`:''}</div>
    <div class="row"><strong>${ver?esc(ver):fork?tr('Not installed','未安装'):tr('Version unavailable','版本不可用')}</strong>
      <a class="text-btn" href="https://github.com/${source}/releases" target="_blank" rel="noreferrer">${source} ${icon('right',13)}</a></div>
    <p class="muted">${app?tr('Includes preview releases. Replacing the package resets both cores to the bundled Mihomo setup.','包含预发布版。更新软件会移除单独安装的内核，恢复随包提供的官方 Mihomo。'):
      fork?tr('FreeBSD amd64 · Isolated tests only. Install alongside Mihomo, then choose the Rust bridge or native PF. Native PF preserves client IPs and requires transparent routing without device policies.','仅供 FreeBSD amd64 隔离测试。安装后可选 Rust 转发或原生 PF，保留官方内核。原生 PF 保留客户端真实 IP，需要开启透明分流且不使用设备策略。'):
      tr('Default core with the Rust bridge. Update independently from pfClash using the latest stable FreeBSD release.','默认使用官方内核和 Rust 转发。可单独更新至最新的 FreeBSD 稳定版。')}</p>
    ${unsupported?`<small>${tr('This platform cannot install the experimental fork.','当前平台不支持安装实验版。')}</small>`:
      `${u?`<div class="provider"><strong>${tr('Available','可用版本')} · ${esc(u.tag)}</strong>
        <small>${esc(u.file)}${u.preview?tr(' · Preview',' · 预发布版'):''}</small><small>SHA-256 · ${esc(u.sha256)}</small></div>`:
        result?`<small role="status">${tr('No newer verified package found.','没有发现可校验的新版本。')}</small>`:''}
      <div class="wrap">${btn('checkUpdate',icon('refresh',16)+check,key,key==='core'&&!u?'solid':'')}
        ${state.running?'':(u?btn('installUpdate',tr('Install ','安装 ')+esc(u.tag),key,'solid'):'')+(nextMode?switchButtons:'')}</div>
      ${state.running&&(u||nextMode)?`<small>${tr('Stop the service to install or switch.','请先停止服务，再安装或切换。')}</small>`:''}`}
    </section>`;
}

function updateView(){
  const job=state.upgrade;
  const message=job.running?tr('Installing… Keep the firewall powered on.','正在安装，请勿关闭防火墙。'):({
    success:tr('Installation succeeded. Reload after a package upgrade. A newly installed fork must be selected before use.','安装成功。升级管理软件后请刷新页面。首次安装自有内核后需手动选用。'),
    restored:tr('Update failed. The previous version was restored.','升级失败，已恢复原版本。'),
    failed:tr('Update failed before installation. Check storage and connectivity.','安装前检查失败，请检查磁盘和网络。'),
    recovery:tr('Automatic recovery failed. Check /var/run/pfclash/recovery-path from the console.','自动恢复失败。请在控制台检查 /var/run/pfclash/recovery-path。')
  })[job.result];
  $('view').innerHTML=`${message?`<div class="card" role="status">${message}</div>`:''}
    ${job.running?'':`<div class="grid two update-grid">${updateCard('core')}${updateCard('pf')}</div>
    ${updateCard('app')}
    <p class="muted">${tr('Back up profiles.json and check /var/tmp space. Stop the service before installation or switching. New connections may go directly through pfSense while stopped. Start the service manually afterward.','请备份 profiles.json 并检查 /var/tmp 空间。安装或切换前需停止服务，停服期间新连接可能直连。完成后请手动启动服务。')}</p>`}`;
}
