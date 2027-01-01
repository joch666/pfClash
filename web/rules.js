'use strict';
const PAGE_SIZE=30;

function ruleList(){
  const start=rulePage*PAGE_SIZE,rules=book.rules;
  $('ruleList').innerHTML=rules.slice(start,start+PAGE_SIZE).map((r,n)=>{
    const i=n+start;
    return `<div class="rule-row"><span>${i+1}</span><input data-rule="${i}" value="${esc(r)}" aria-label="${tr('Rule','规则')} ${i+1}">
      <button data-shift="-1" aria-label="${tr('Move up','上移')}" ${i?'':'disabled'}>↑</button>
      <button data-shift="1" aria-label="${tr('Move down','下移')}" ${i+1===rules.length?'disabled':''}>↓</button>
      <button data-shift="0" class="danger" aria-label="${tr('Remove rule','删除规则')}">×</button></div>`;
  }).join('');
  $('ruleCount').textContent=`${rulePage+1} / ${Math.max(1,Math.ceil(rules.length/PAGE_SIZE))} · ${rules.length} ${tr('rules','条规则')}`;
  $('prevRule').disabled=!start;
  $('nextRule').disabled=start+PAGE_SIZE>=rules.length;
}

async function editRules(index){
  const data=await api('rule_book',{index});
  book={...data,index};rulePage=0;
  const dialog=$('ruleEditor');
  const types=['DOMAIN-SUFFIX','DOMAIN','DOMAIN-KEYWORD','IP-CIDR','DST-PORT','GEOIP','GEOSITE','RULE-SET','MATCH'];
  dialog.innerHTML=`<div class="row"><h2>${tr('Edit rules','编辑规则')} · ${esc(state.profiles[index])}</h2>
    <button class="icon-btn" id="ruleCancel" aria-label="${tr('Close','关闭')}">×</button></div>
    <p class="muted">${tr('Rules run top to bottom. Keep MATCH last. Saving rewrites YAML formatting and removes comments. Export the original first if needed.','按从上到下匹配，MATCH 请放在最后。保存会重新排版 YAML 并移除注释，建议先导出原文件。')}</p>
    <form id="buildRule" class="wrap">
      <select id="ruleType" aria-label="${tr('Type','类型')}">${options(types,types[0])}</select>
      <input id="rulePattern" placeholder="example.org" required aria-label="${tr('Pattern','匹配条件')}">
      <select id="rulePolicy" aria-label="${tr('Policy','策略')}">${options(data.choices,'DIRECT')}</select>
      <button type="submit">${icon('plus',16)}${tr('Add rule','添加规则')}</button>
    </form>
    <div id="ruleList"></div>
    <div class="row"><button id="prevRule">‹</button><small id="ruleCount"></small><button id="nextRule">›</button></div>
    <p role="alert" class="error" id="ruleError"></p>
    <div class="actions"><button id="ruleSave" class="solid">${tr('Validate and apply','校验并应用')}</button><small>${tr('Saving the active profile restarts the service if running.','修改生效中的配置会重启运行中的服务。')}</small></div>`;
  $('ruleCancel').onclick=()=>dialog.close();
  $('ruleType').onchange=()=>{$('rulePattern').disabled=$('ruleType').value==='MATCH'};
  $('prevRule').onclick=()=>{rulePage--;ruleList()};
  $('nextRule').onclick=()=>{rulePage++;ruleList()};
  $('ruleList').oninput=e=>{if(e.target.matches('input'))book.rules[e.target.dataset.rule]=e.target.value};
  $('ruleList').onclick=e=>{
    if(!e.target.matches('button'))return;
    const i=Number(e.target.parentNode.querySelector('input').dataset.rule);
    const delta=Number(e.target.dataset.shift);
    const moved=book.rules.splice(i,1)[0];
    if(delta)book.rules.splice(i+delta,0,moved);
    rulePage=Math.max(0,Math.floor(Math.min(i+delta,book.rules.length-1)/PAGE_SIZE));
    ruleList();
  };
  $('buildRule').onsubmit=e=>{
    e.preventDefault();
    const type=$('ruleType').value,value=$('rulePattern').value.trim(),policy=$('rulePolicy').value;
    let i=type==='MATCH'?-1:book.rules.findIndex(r=>/^MATCH\s*,/i.test(r.trim()));
    if(i<0)i=book.rules.length;
    book.rules.splice(i,0,type==='MATCH'?`MATCH,${policy}`:`${type},${value},${policy}`);
    rulePage=Math.floor(i/PAGE_SIZE);
    ruleList();$('rulePattern').value='';
    $('ruleList').querySelector(`[data-rule="${i}"]`).scrollIntoView({block:'nearest'});
  };
  $('ruleSave').onclick=async()=>{
    if(busy)return;
    busy=true;dialog.querySelectorAll('button,input,select').forEach(x=>x.disabled=true);
    $('ruleError').textContent=tr('Validating…','校验中…');
    try{
      await api('save_rules',{index,revision:book.revision,rules:book.rules});
      dialog.close();notify(tr('Rules updated','规则已更新'));await refresh(true);
    }catch(e){
      $('ruleError').textContent=e.message;
      dialog.querySelectorAll('button,input,select').forEach(x=>x.disabled=false);
      $('ruleType').onchange();ruleList();
    }finally{busy=false}
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  ruleList();dialog.showModal();
}
