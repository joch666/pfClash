// Exercise the packaged UI with a real Rust manager and a local Mihomo process.
// Only the pfSense session and interface helpers are stubbed for this Windows lab.
const {chromium}=require('playwright');
const {spawn,execFileSync}=require('child_process');
const fs=require('fs'), path=require('path'), assert=require('assert/strict'),net=require('net');
const lab=fs.mkdtempSync(path.resolve('.work/ui-'));
const manager=path.resolve('target/debug/pfclash.exe');
const env={...process.env,PFCLASH_LAB:lab};
fs.copyFileSync('.work/core-win/mihomo-windows-amd64-v1.exe',lab+'/mihomo.exe');
fs.copyFileSync('pfsense/pfclash.inc',lab+'/pfclash.inc');
const read=p=>fs.readFileSync(p,'utf8');
const html=read('web/index.html').replace('/* STYLE */',()=>read('web/style.css')).replace('/* SCRIPT */',()=>['features','rules','databases','app'].map(f=>read('web/'+f+'.js')).join('\n'));
fs.writeFileSync(lab+'/index.html',html.replace('<head>','<head><script>var csrfMagicToken="test-only";</script>'));
fs.writeFileSync(lab+'/pfclash.php', read('pfsense/pfclash.php').replace('/usr/local/pkg/pfclash.inc','pfclash.inc')
  .replace('/usr/local/libexec/pfclash/pfclash',manager.replaceAll('\\','/')).replace('/usr/local/share/pfSense-pkg-Clash/index.html','index.html').replace('/dev/null','NUL'));
fs.writeFileSync(lab+'/guiconfig.inc',`<?php
$_SESSION['Username']='fixture';
function getUserEntry($u){return ['item'=>[]];}
function isAdminUID($u){return true;}
function userHasPrivilege($u,$p){return false;}
function config_path_enabled($path){return true;}
function get_real_interface($if){return ['lan'=>'igb1','opt1'=>'igb1.20','opt2'=>'igb0','opt3'=>'igb2','wan'=>'igb0'][$if];}
function config_get_path($path,$default){return $path==='interfaces'?['lan'=>[],'opt1'=>[],'opt2'=>[],'opt3'=>['gateway'=>'GW2'],'wan'=>[]]:$default;}
if(!function_exists('gettext')){function gettext($s){return $s;}}
function system_get_dhcpleases(){return ['lease'=>[['ip'=>'192.168.7.12','mac'=>'02:00:00:00:00:01','hostname'=>'Studio','act'=>'active','if'=>'lan']]];}
if($_SERVER['REQUEST_METHOD']==='POST'&&($_POST['__csrf_magic']??'')!=='test-only'){http_response_code(403);exit;}`);
const cli=(action,data={})=>JSON.parse(execFileSync(manager,['request','igb1'],{env,input:JSON.stringify({action,...data}),encoding:'utf8'})).data;
const settings={...cli('status').settings,transparent:false,port:17890};
cli('settings',{settings});
if(process.env.PFCLASH_TEST_GEO==='1')fs.cpSync('.work/geotest',lab+'/cache',{recursive:true});
const php=spawn(path.resolve('.work/php/php.exe'),['-S','127.0.0.1:18783','-t',lab],{env,cwd:lab,windowsHide:true,stdio:['ignore','ignore','pipe']});
php.stderr.on('data',b=>fs.appendFileSync(lab+'/php.log',b));
const server=net.createServer(socket=>{
  socket.on('error',()=>{});socket.on('data',()=>{});
  let i=0;const timer=setInterval(()=>{
    if(socket.destroyed)return clearInterval(timer);
    socket.write(Buffer.alloc(13000+Math.round(10000*Math.sin(++i/22))));
  },100);
});
let browser,proxy,fetches=0,ruleFetches=0;
const provider=require('http').createServer((req,res)=>{
  if(req.url==='/rules'){
    ruleFetches++;
    return res.end("payload:\n  - '+.example.org'\n  - '+.example.net'\n");
  }
  fetches++;
  res.setHeader('subscription-userinfo','upload=1024; download=1024; total=1048576; expire=2100000000');
  res.end('proxies:\n  - {name: local-only, type: http, server: 127.0.0.1, port: 18788}\n');
});
(async()=>{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||undefined});
  const url='http://127.0.0.1:18783/pfclash.php';
  const chinese=await browser.newPage({locale:'zh-CN'});
  await chinese.goto(url);
  await chinese.getByText('已停止',{exact:true}).waitFor();
  assert.equal(await chinese.locator('html').getAttribute('lang'),'zh-CN');
  await chinese.close();
  const page=await browser.newPage({locale:'en-US',viewport:{width:1440,height:930}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
  const click=title=>page.getByRole('button',{name:title,exact:true}).first().click();
  const nav=title=>page.locator('nav').getByText(title,{exact:true}).click();
  page.on('dialog',d=>d.accept());
  await page.goto(url);
  await page.getByText('Stopped',{exact:true}).first().waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.locator('.facts a[href="#updates"]').click();
  await page.locator('#update-core').filter({hasText:'v1.19.36'}).waitFor();
  await page.getByText('This platform cannot install the experimental fork.').waitFor();
  await click('Check core updates');
  await page.locator('#warn').filter({hasText:'FreeBSD'}).waitFor();
  // Model the FreeBSD-only cards here. The VM tests run the real updater and PF listener.
  let installed=false,mode='core';
  const tag='pf-1.19.36-alpha.1',sha256='87ac04d6fd2afd9bfb7c551fa454550e3a8c78dceadc97d7e59b2f04e91b1234';
  await page.route(url,async route=>{
    const payload=route.request().postData()?.match(/\{"action":.*\}/);
    if(!payload)return route.continue();
    const req=JSON.parse(payload[0]);
    let data={};
    if(req.action==='core_info')data={mode,core:'v1.19.36',pf:installed?tag:null,supported:true};
    else if(req.action==='check_update'&&req.component==='pf')data={current:'',update:{tag,sha256,preview:true,file:'pfclash-core-1.19.36-alpha.1-freebsd-amd64.tar.gz'}};
    else if(req.action==='install_update'){
      assert.deepEqual(req,{action:'install_update',component:'pf',tag,sha256});installed=true;
    }else if(req.action==='select_core')mode=req.target;
    else return route.continue();
    await route.fulfill({json:{ok:true,data}});
  });
  await nav('Overview');await page.locator('.facts a[href="#updates"]').click();
  await click('Check fork updates');await page.getByText('SHA-256 · '+sha256).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.setViewportSize({width:1440,height:930});
  await click('Install '+tag);
  await page.getByRole('button',{name:'Use native PF'}).waitFor();
  assert.equal(mode,'core');
  await page.screenshot({path:'.work/cores-en.png',fullPage:true});
  await click('简体中文');await page.getByRole('button',{name:'使用原生 PF'}).waitFor();
  await page.screenshot({path:'.work/cores-zh.png',fullPage:true});
  await click('使用原生 PF');await page.getByText('已选用 · 原生 PF').waitFor();
  assert.equal(mode,'native');
  await click('使用 Rust 转发');await page.locator('#update-pf .online').filter({hasText:'Rust'}).waitFor();
  assert.equal(mode,'pf');
  await click('使用官方内核');await page.locator('#update-core .online').waitFor();
  assert.equal(mode,'core');
  await page.unroute(url);
  await click('English');await page.getByText('This platform cannot install the experimental fork.').waitFor();
  await nav('Profiles');await click('Add profile');await click('Subscription');
  await page.getByLabel('HTTPS subscription URL').fill('http://example.com/');
  await page.fill('#profileName','Home LAN');await click('Validate and save');
  await page.getByText('Only HTTPS URLs are supported.').waitFor();await click('Close');
  await nav('Settings');await page.fill('#port','19090');await click('Save settings');
  await page.locator('#warn').filter({hasText:'Mixed port'}).waitFor();
  await page.fill('#port','12345');await click('简体中文');
  await page.getByLabel('混合端口').waitFor();
  assert.equal(await page.inputValue('#port'),'12345');
  await nav('概览');await page.reload();
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  await page.getByText('已停止',{exact:true}).waitFor();
  await click('启动服务');await page.getByText('运行中',{exact:true}).waitFor();
  const firstStart=cli('status').info.since;
  for(const [label,mode] of [['直连','direct'],['全局','global'],['规则','rule']]){
    await click(label);
    await page.locator('.seg .on').filter({hasText:label}).waitFor();
    const status=cli('status');assert.equal(status.settings.mode,mode);assert.equal(status.info.since,firstStart);
  }
  await nav('配置文件');await click('添加配置');await page.fill('#profileName','Home LAN');
  await page.fill('#yaml','rules: [');await click('校验并保存');await page.locator('#editError').filter({hasText:'YAML'}).waitFor();
  await page.fill('#yaml','proxy-groups:\n  - name: Network policy\n    type: select\n    proxies: [DIRECT, REJECT]\nrules:\n  - MATCH,Network policy\n');
  await click('校验并保存');await page.getByText('Home LAN',{exact:true}).waitFor();
  await nav('代理组');await page.locator('.node button').filter({hasText:'REJECT'}).first().click();
  await page.locator('.node.on').filter({hasText:'REJECT'}).first().waitFor();
  await page.locator('.node button').filter({hasText:'DIRECT'}).first().click();
  await page.locator('.node.on').filter({hasText:'DIRECT'}).first().waitFor();
  await nav('规则');await page.locator('td').filter({hasText:'Network policy'}).waitFor();
  await click('编辑规则');
  await page.fill('#rulePattern','example.org');
  await page.selectOption('#rulePolicy','REJECT');await click('添加规则');
  await click('下移');await page.locator('[aria-label=上移]').nth(1).click();
  await page.fill('#rulePattern','delete.example');await click('添加规则');
  await page.locator('[aria-label=删除规则]').nth(1).click();
  await click('校验并应用');await page.locator('#ruleEditor').waitFor({state:'hidden'});
  await page.getByText('example.org',{exact:true}).waitFor();
  const edited=cli('rule_book',{index:1});assert.deepEqual(edited.rules,['DOMAIN-SUFFIX,example.org,REJECT','MATCH,Network policy']);
  await nav('网络');
  await page.locator('#dnsMode').waitFor();
  assert.equal(await page.locator('[name=iface]').count(),2);
  assert.deepEqual(await page.locator('#outbound option').evaluateAll(list=>list.map(x=>x.value)),['','opt1','opt3','wan']);
  await page.selectOption('#outbound','opt1');
  assert(await page.locator('[name=iface][value=opt1]').isDisabled());
  await page.selectOption('#outbound','wan');
  await page.check('[name=iface][value=opt1]');
  assert(await page.locator('#outbound option[value=opt1]').evaluate(el=>el.disabled));
  await page.selectOption('#dnsMode','fake-ip');
  await page.locator('summary').click();await click('分配策略');
  await page.selectOption('.assignment select','Network policy');
  await click('English');await page.locator('#dnsMode').waitFor();
  assert.equal(await page.inputValue('#dnsMode'),'fake-ip');
  assert.equal(await page.inputValue('#outbound'),'wan');
  await page.screenshot({path:'.work/network-en.png',fullPage:true});
  await click('Apply network settings');
  await page.getByText('Settings applied',{exact:true}).waitFor();
  assert.deepEqual(cli('status').settings.network.clients,[{ip:'192.168.7.12',policy:'Network policy'}]);
  await click('简体中文');await page.locator('#dnsMode').waitFor();
  await page.screenshot({path:'.work/network-zh.png',fullPage:true});
  assert.equal(cli('status').settings.network.external,'wan');
  assert.equal(cli('status').info.external,'igb0');
  await page.selectOption('#outbound','');await click('应用网络设置');
  await page.getByText('设置已应用',{exact:true}).waitFor();
  await nav('策略库');await page.locator('#geoHours').waitFor();
  assert.equal(await page.locator('.db-file').count(),4);
  await page.selectOption('#geoFormat','dat');await page.check('#geoAuto');
  await page.fill('#geoHours','48');await page.fill('#ruleHours','12');
  await click('应用设置');await page.getByText('设置已应用',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.getElementById('power').disabled===false);
  assert.deepEqual(cli('status').settings.databases,{use_dat:true,automatic:true,hours:48,rule_hours:12});
  if(process.env.PFCLASH_TEST_GEO==='1'){
    await click('更新全部基础库');
    await page.locator('.db-ok').nth(3).waitFor({timeout:250000});
    await page.screenshot({path:'.work/databases-updated.png',fullPage:true});
    await click('恢复');await page.getByText('已恢复，请重启服务生效。',{exact:true}).waitFor();
  }
  await nav('升级');await click('检查更新');
  await page.locator('#warn').filter({hasText:'FreeBSD'}).waitFor();
  await nav('日志');await page.locator('#log').filter({hasText:'configuration'}).waitFor();
  await nav('设置');await page.fill('#port','19090');await click('保存设置');
  await page.locator('#warn').filter({hasText:'混合端口'}).waitFor();
  // The PHP lab already owns this port. An attempted restart must restore the previous service.
  await page.fill('#port','18783');await click('保存设置');
  await page.locator('#warn').filter({hasText:'已恢复原配置'}).waitFor();
  assert.equal(cli('status').settings.port,17890);
  assert.equal(cli('status').running,true);
  await page.fill('#port','17890');await page.check('#autostart');await click('保存设置');
  await page.getByText('设置已应用',{exact:true}).waitFor();
  await click('English');
  await nav('Overview');await page.locator('#plot').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.getByText('Home LAN',{exact:true}).waitFor();
  await new Promise(resolve=>server.listen(18784,'127.0.0.1',resolve));
  proxy=net.connect(17890,'127.0.0.1',()=>proxy.write('CONNECT 127.0.0.1:18784 HTTP/1.1\r\nHost: 127.0.0.1:18784\r\n\r\n'));
  let frame=0;
  proxy.on('data',()=>proxy.write(Buffer.alloc(3500+Math.round(2500*Math.cos(++frame/15)))));proxy.on('error',()=>{});
  await page.getByText('127.0.0.1:18784',{exact:true}).waitFor();
  await page.waitForTimeout(Number(process.env.CHART_WAIT||10500));
  await page.screenshot({path:'.work/overview.png'});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'.work/mobile.png',fullPage:true});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  assert(await page.locator('nav').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await click('简体中文');await page.locator('#plot').waitFor();
  await page.screenshot({path:'.work/mobile-zh.png',fullPage:true});
  await page.setViewportSize({width:1440,height:930});
  await page.screenshot({path:'.work/overview-zh.png'});
  await click('English');await page.locator('#plot').waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const [label,selector] of [['Profiles','.selected'],['Proxies','.node'],['Rules','td'],['Logs','#log'],['Settings','#port'],['Network','#dnsMode'],['Databases','.db-file'],['Updates','#update-core'],['Connections','td']]){
    await nav(label);await page.locator(selector).first().waitFor();
    assert(!/\p{Script=Han}/u.test(await page.locator('main').innerText()),label);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),label);
  }
  await click('Disconnect');
  await page.getByText('No matching connections').waitFor();
  // Supply a local HTTP fixture directly to the temporary test core. Production imports require HTTPS.
  await new Promise(resolve=>provider.listen(18787,'127.0.0.1',resolve));
  const secret=read(lab+'/run/secret');
  const fixture={'mixed-port':17890,'external-controller':'127.0.0.1:19090',secret,
    'rule-providers':{'rule feed':{type:'http',behavior:'domain',format:'yaml',url:'http://127.0.0.1:18787/rules',interval:3600},
       embedded:{type:'inline',behavior:'domain',payload:['+.example.com']}},
    'proxy-providers':{fixture:{type:'http',url:'http://127.0.0.1:18787/test',interval:3600}},
    'proxy-groups':[{type:'select',name:'test-group',use:['fixture']}],rules:['MATCH,DIRECT']};
  const loaded=await fetch('http://127.0.0.1:19090/configs?force=true',{method:'PUT',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+secret},
    body:JSON.stringify({payload:JSON.stringify(fixture)})});
  assert.equal(loaded.status,204);
  await page.setViewportSize({width:1440,height:1060});
  await nav('Databases');await page.locator('#ruleSources').filter({hasText:'rule feed'}).waitFor();
  assert.equal(await page.locator('#ruleSources button').count(),1);
  await page.locator('#notice').waitFor({state:'hidden'});
  await page.screenshot({path:'.work/databases-en.png',fullPage:true});
  await click('简体中文');await page.locator('#ruleSources').filter({hasText:'rule feed'}).waitFor();
  await page.screenshot({path:'.work/databases-zh.png',fullPage:true});
  await click('English');await page.locator('#ruleSources').filter({hasText:'rule feed'}).waitFor();
  const previousRequests=ruleFetches;assert(previousRequests>0);
  await page.locator('#ruleSources button').click();
  await page.getByText('Rule providers updated',{exact:true}).waitFor();
  await click('Refresh remote rules');
  await page.waitForFunction(()=>document.getElementById('power').disabled===false);
  assert(ruleFetches>=previousRequests+2);
  await nav('Profiles');await page.locator('#providers').filter({hasText:'left of'}).waitFor();
  const count=fetches;assert(count>=1);await click('Update now');
  await page.getByText('Provider updated',{exact:true}).waitFor();assert(fetches>count);
  await click('Stop service');await page.getByText('Stopped',{exact:true}).first().waitFor();
  assert.equal(cli('status').running,false);
  assert.equal(cli('status').settings.autostart,true);
  assert.deepEqual(errors,[]);console.log('Browser and core integration passed',lab);
})().catch(e=>{console.error(lab,e);process.exitCode=1}).finally(async()=>{
  proxy?.destroy();provider.close();server.close();await browser?.close();php.kill();cli('stop');
});
