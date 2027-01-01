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
const html=read('web/index.html').replace('/* STYLE */',()=>read('web/style.css')).replace('/* SCRIPT */',()=>read('web/app.js'));
fs.writeFileSync(lab+'/index.html',html.replace('<head>','<head><script>var csrfMagicToken="test-only";</script>'));
fs.writeFileSync(lab+'/pfclash.php', read('pfsense/pfclash.php').replace('/usr/local/pkg/pfclash.inc','pfclash.inc')
  .replace('/usr/local/libexec/pfclash/pfclash',manager.replaceAll('\\','/')).replace('/usr/local/share/pfSense-pkg-Clash/index.html','index.html').replace('/dev/null','NUL'));
fs.writeFileSync(lab+'/guiconfig.inc',`<?php
$_SESSION['Username']='fixture';
function getUserEntry($u){return ['item'=>[]];}
function isAdminUID($u){return true;}
function userHasPrivilege($u,$p){return false;}
function config_path_enabled($path){return true;}
function get_real_interface($if){return $if==='lan'?'igb1':'igb0';}
if($_SERVER['REQUEST_METHOD']==='POST'&&($_POST['__csrf_magic']??'')!=='test-only'){http_response_code(403);exit;}`);
const cli=(action,data={})=>JSON.parse(execFileSync(manager,['request','igb1'],{env,input:JSON.stringify({action,...data}),encoding:'utf8'})).data;
const settings={...cli('status').settings,transparent:false,port:17890};
cli('settings',{settings});
const php=spawn(path.resolve('.work/php/php.exe'),['-S','127.0.0.1:18783','-t',lab],{env,cwd:lab,windowsHide:true,stdio:['ignore','ignore','pipe']});
php.stderr.on('data',b=>fs.appendFileSync(lab+'/php.log',b));
const server=net.createServer(socket=>{
  socket.on('error',()=>{});socket.on('data',()=>{});
  let i=0;const timer=setInterval(()=>{
    if(socket.destroyed)return clearInterval(timer);
    socket.write(Buffer.alloc(13000+Math.round(10000*Math.sin(++i/22))));
  },100);
});
let browser,proxy;
(async()=>{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||undefined});
  const url='http://127.0.0.1:18783/pfclash.php';
  const chinese=await browser.newPage({locale:'zh-CN'});
  await chinese.goto(url);
  await chinese.getByText('已停止',{exact:true}).waitFor();
  assert.equal(await chinese.locator('html').getAttribute('lang'),'zh-CN');
  await chinese.close();
  const page=await browser.newPage({locale:'en-US',viewport:{width:1440,height:930}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7500);
  const click=title=>page.getByRole('button',{name:title,exact:true}).first().click();
  const nav=title=>page.locator('nav').getByText(title,{exact:true}).click();
  page.on('dialog',d=>d.accept());
  await page.goto(url);
  await page.getByText('Stopped',{exact:true}).first().waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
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
  for(const [label,selector] of [['Profiles','.selected'],['Proxies','.node'],['Rules','td'],['Logs','#log'],['Settings','#port'],['Connections','td']]){
    await nav(label);await page.locator(selector).first().waitFor();
    assert(!/\p{Script=Han}/u.test(await page.locator('main').innerText()),label);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),label);
  }
  await click('Disconnect');
  await page.getByText('No matching connections').waitFor();
  await click('Stop service');await page.getByText('Stopped',{exact:true}).first().waitFor();
  assert.equal(cli('status').running,false);
  assert.equal(cli('status').settings.autostart,true);
  assert.deepEqual(errors,[]);console.log('Browser and core integration passed',lab);
})().catch(e=>{console.error(lab,e);process.exitCode=1}).finally(async()=>{
  proxy?.destroy();server.close();await browser?.close();php.kill();cli('stop');
});
