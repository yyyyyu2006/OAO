const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const file=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(error,body)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream')+'; charset=utf-8');res.end(body);});});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>{const url=route.request().url();if(libs.has(url))return route.fulfill({path:libs.get(url),contentType:'application/javascript'});return url.startsWith('http://127.0.0.1:')||url.startsWith('data:')||url.startsWith('blob:')?route.continue():route.abort();});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
  await page.evaluate(()=>switchScreen('uvu-story-bridge-screen'));
  await page.locator('#uvu-story-bridge-screen').waitFor({state:'visible'});
  const surfaces=await page.locator('#uvu-story-bridge-screen').evaluate(root=>({screen:getComputedStyle(root).backgroundColor,page:getComputedStyle(root.querySelector('.uvu-bridge-page')).backgroundColor}));
  assert.deepEqual(surfaces,{screen:'rgb(255, 255, 255)',page:'rgb(255, 255, 255)'});
  await page.evaluate(()=>document.documentElement.setAttribute('data-uvu-derived-color','theme'));
  const themedSurfaces=await page.locator('#uvu-story-bridge-screen').evaluate(root=>({screen:getComputedStyle(root).backgroundColor,page:getComputedStyle(root.querySelector('.uvu-bridge-page')).backgroundColor}));
  assert.deepEqual(themedSurfaces,{screen:'rgb(255, 255, 255)',page:'rgb(255, 255, 255)'});
  await fs.promises.mkdir(path.join(root,'outputs'),{recursive:true});
  await page.locator('#uvu-story-bridge-screen').screenshot({path:path.join(root,'outputs/tavern-white-background.png'),animations:'disabled'});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({surfaces,themedSurfaces,errors}));
 }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.closeAllConnections();server.close();process.exitCode=1;});
