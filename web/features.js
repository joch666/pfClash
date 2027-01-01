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

function updateView(){
  const job=state.upgrade;
  const message=job.running?tr('Installing… Keep the firewall powered on.','正在安装，请勿关闭防火墙。'):({
    success:tr('Update installed. Reload this page before starting the service.','升级成功。请重新加载页面后启动服务。'),
    restored:tr('Update failed. The previous version was restored.','升级失败，已尝试恢复并重新安装原版本。'),
    failed:tr('Update failed before installation. Check storage and connectivity.','安装前检查失败，请检查磁盘和网络。'),
    recovery:tr('Automatic recovery failed. Check /var/run/pfclash/recovery-path from the console.','自动恢复失败。请在控制台检查 /var/run/pfclash/recovery-path。')
  })[job.result];
  $('view').innerHTML=`<section class="card feature"><h2>${tr('Software updates','软件升级')}</h2>
    <p class="muted">${tr('Check official GitHub releases. Stop the service before installing. Back up profiles.json, check available space in /var/tmp and keep console access. Updating pfClash includes preview releases and replaces the core with the bundled version.','检查 GitHub 官方发布文件。升级前请停服、备份 profiles.json、检查 /var/tmp 可用空间并保留控制台。pfClash 更新包括预发布版，会换成随包提供的内核。')}</p>
    ${message?`<div role="status">${message}</div>`:''}
    ${['app','core'].map(c=>{
      const result=updates[c],u=result?.update,current=result?.current||(c==='app'?'v'+state.manager:state.info?.version);
      return `<div class="provider"><div class="row"><h3>${c==='app'?'pfClash':'Mihomo'} ${esc(current)}</h3>${job.running?'':btn('checkUpdate',icon('refresh',16)+tr('Check for updates','检查更新'),c)}</div>
        ${u?`<p>${esc(u.file)} ${u.preview?tr('Preview','预发布版'):''}</p><small>SHA-256 · ${esc(u.sha256)}</small>
          <div class="actions">${state.running?tr('Stop the service to install.','请先停止服务。'):btn('installUpdate',tr('Install ','安装 ')+esc(u.tag),c,'solid')}</div>`:result?`<small>${tr('No newer verified package found.','没有发现可校验的新版本。')}</small>`:''}</div>`;
    }).join('')}</section>`;
}
