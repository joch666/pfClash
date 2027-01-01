'use strict';
let geoBusy=false,remoteRules=[];
const dbNames={mmdb:'GeoIP · MetaDB',geoip:'GeoIP · DAT',geosite:'GeoSite',asn:'ASN · MMDB'};
const displayDate=value=>value&&new Date(value).getFullYear()>1970?new Date(value).toLocaleString(language):'—';
const dbButton=(action,label,key,disabled=false)=>`<button data-do="${action}" data-i="${esc(key)}" ${disabled?'disabled':''}>${label}</button>`;

function databaseDraft(){
  return {use_dat:$('geoFormat').value==='dat',automatic:$('geoAuto').checked,
    hours:Number($('geoHours').value),rule_hours:Number($('ruleHours').value)};
}

function databaseView(prefs){
  remoteRules=[];
  $('view').innerHTML=`<section class="card feature">
    <div class="row"><h2>${tr('Geographic databases','地理与网络数据库')}</h2><div id="geoActions" class="wrap"></div></div>
    <p class="muted">${tr('Manual updates download to a temporary folder, validate the database and keep one previous copy. Restart the service to load the new files.','手动更新会先在临时目录下载和验证，并保留上一个版本。更新或恢复后请重启服务以加载新文件。')}</p>
    <div id="dbProgress" role="status"></div><div id="dbFiles" class="grid two"></div></section>
    <section class="card feature">
      <div class="row"><h2>${tr('Rule providers','规则提供者')}</h2><div id="providerActions"></div></div>
      <div id="ruleSources">${state.traffic?tr('Loading…','正在读取…'):tr('Start the service to list providers in the active profile.','请启动服务以查看当前配置中的规则库。')}</div>
      <p class="muted">${tr('Remote rule sets refresh in place. Inline rules are maintained in the profile.','远程规则库刷新后立即生效。内联规则请在配置文件内维护。')}</p>
    </section>
    <section class="card feature">
      <div class="row"><h2>${tr('Automatic updates','自动更新')}</h2>
        <label class="check"><input id="geoAuto" type="checkbox" ${prefs.automatic?'checked':''}>${tr('Update active Geo databases','自动更新正在使用的地理库')}</label></div>
      <div class="net-fields">
        ${field(tr('GeoIP format','GeoIP 格式'),`<select id="geoFormat"><option value="mmdb">MetaDB / MMDB</option><option value="dat">GeoIP.dat</option></select>`)}
        ${field(tr('Geo interval (hours)','地理库周期（小时）'),`<input type="number" id="geoHours" min="1" max="720" required value="${esc(prefs.hours)}">`)}
        ${field(tr('Remote rule interval (hours)','远程规则周期（小时）'),`<input type="number" id="ruleHours" min="0" max="720" required value="${esc(prefs.rule_hours)}">`)}
      </div>
      <p class="muted">${tr('Mihomo schedules updates while running for the geographic data it uses. Set the remote rule interval to 0 to keep each provider’s own schedule. Applying changes restarts a running service.','Mihomo 运行期间按周期更新当前用到的地理库。远程规则周期设为 0 时沿用各自配置。应用变更会重启运行中的服务。')}</p>
      <div class="row">${btn('saveData',tr('Apply settings','应用设置'),'','solid')}</div>
    </section>`;
  $('geoFormat').value=prefs.use_dat?'dat':'mmdb';
}

function databaseFiles(data){
  geoBusy=data.running;
  const job=data.job, current=dbNames[job.current]||tr('All databases','全部基础库');
  $('dbProgress').textContent=geoBusy?tr(`Updating ${current}…`,`正在更新 ${current}…`):
    job.current?tr('Update interrupted. Retry the update.','更新中断，请重试。'):
    job.started?tr(`Last manual update · ${displayDate(job.started*1000)}`,`上次手动更新 · ${displayDate(job.started*1000)}`):'';
  $('dbProgress').hidden=!$('dbProgress').textContent;
  $('geoActions').innerHTML=dbButton('refreshGeo',icon('refresh',16)+tr('Update all four','更新全部基础库'),'all',geoBusy)+
    (state.running?dbButton('restart',tr('Restart service','重启服务'),'',geoBusy):'');
  $('dbFiles').innerHTML=data.files.map(f=>{
    const updated=job.updated.includes(f.key),failed=job.failed.includes(f.key);
    const selected=f.key===(state.settings.databases.use_dat?'geoip':'mmdb');
    return `<div class="db-file">
      <div class="row"><strong>${dbNames[f.key]}</strong>${selected?`<span class="tag">${tr('Selected format','当前格式')}</span>`:''}</div>
      <small>${esc(f.file)} · ${f.size?bytes(f.size):tr('Not downloaded','未下载')}</small>
      <small>${tr('File modified','文件时间')} · ${displayDate(f.modified*1000)}</small>
      ${failed?`<p class="error">${tr('Download or validation failed. Check network and storage.','下载或校验失败，请检查网络和磁盘。')}</p>`:''}
      <div class="row"><div class="wrap">${dbButton('refreshGeo',tr('Update','更新'),f.key,geoBusy)}${f.backup?dbButton('restoreGeo',tr('Restore','恢复'),f.key,geoBusy):''}</div>
        ${updated?`<small class="db-ok">✓ ${tr('Updated','已更新')}</small>`:''}</div>
      </div>`;
  }).join('');
}

function ruleProvidersView(items){
  remoteRules=items.filter(p=>String(p.type).toLowerCase()==='http').map(p=>p.name);
  $('providerActions').innerHTML=remoteRules.length?btn('refreshRules',tr('Refresh remote rules','刷新全部远程规则')):'';
  $('ruleSources').innerHTML=items.length?items.map(p=>`<div class="provider">
    <div class="row"><strong>${esc(p.name)}</strong>${remoteRules.includes(p.name)?btn('refreshRule',tr('Refresh','刷新'),p.name):`<span class="tag">${esc(p.type)}</span>`}</div>
    <small>${esc([p.behavior,p.format].filter(Boolean).join(' · '))} · ${esc(p.count)} ${tr(p.count===1?'rule':'rules','条规则')} · ${displayDate(p.updated)}</small>
    </div>`).join(''):tr('No rule providers in this profile.','当前配置没有规则提供者。');
}

async function databaseAction(action,key){
  if(action==='saveData'){
    if(!$('geoHours').reportValidity()||!$('ruleHours').reportValidity())return;
    await api('settings',{settings:{...state.settings,databases:databaseDraft()}});
    await refresh(true);notify(tr('Settings applied','设置已应用'));return;
  }
  if(action==='refreshGeo'||action==='restoreGeo'){
    if(action==='restoreGeo'&&!confirm(tr('Restore the previous copy of ','恢复上一个版本的 ')+dbNames[key]+'?'))return;
    await api(action==='refreshGeo'?'refresh_database':'restore_database',{database:key});
    const data=await api('databases');
    if(page==='databases'&&$('dbFiles'))databaseFiles(data);
    if(action==='restoreGeo')notify(tr('Restored. Restart to apply.','已恢复，请重启服务生效。'));
    return;
  }
  const names=action==='refreshRules'?[...remoteRules]:[key],failed=[];
  for(const name of names){
    try{await api('update_rule_provider',{name})}catch{failed.push(name)}
  }
  if(page==='databases'&&$('ruleSources'))ruleProvidersView(await api('rule_providers'));
  if(failed.length)throw Error(tr('Failed to update ','更新失败 ')+failed.join(', '));
  notify(tr('Rule providers updated','已更新规则提供者'));
}
