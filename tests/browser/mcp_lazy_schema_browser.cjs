const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('../helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'../..');
const server=http.createServer((req,res)=>{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(pathname==='/'){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(`<!doctype html><meta charset="utf-8"><script>
            window.db={characters:[],groups:[],mcpSettings:{enabled:true,services:[{id:'svc',name:'fixture',url:'https://mcp.example.test',enabled:true,auth:'none',tools:{}}],policies:[]}};
            window.saveData=async()=>{};
            window.MCPTransport={endpoint:value=>new URL(value).href,create:()=>({version:'2025-03-26',toolsRevision:0,listTools:async()=>[{name:'weather',inputSchema:{type:'object',properties:{city:{type:'string'}},required:['city']}}]})};
        </script><script src="/js/modules/mcp_services.js?v=20261216-lazy-mcp-schema"></script>`);
    }
    const file=path.resolve(root,'.'+pathname);
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    fs.readFile(file,(error,body)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(body);});
});
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const browser=await chromium.launch({executablePath:require('../helpers/browser_runtime.cjs').browserPath(),headless:true});
    try{
        const page=await browser.newPage(),schemaRequests=[];
        page.on('request',request=>{if(request.url().includes('/js/vendor/mcp_schema.js'))schemaRequests.push(request.url());});
        await page.goto('http://127.0.0.1:'+server.address().port);
        assert.equal(await page.evaluate(()=>typeof window.MCPSchema),'undefined');
        assert.equal(schemaRequests.length,0);
        const result=await page.evaluate(async()=>{
            const [first,second]=await Promise.all([MCPServices.discover('svc',undefined,true),MCPServices.discover('svc',undefined,true)]);
            return {first:first.length,second:second.length,valid:first[0].validate({city:'上海'}),invalid:first[0].validate({city:3}),loaded:typeof window.MCPSchema?.compile};
        });
        assert.deepEqual(result,{first:1,second:1,valid:true,invalid:false,loaded:'function'});
        assert.equal(schemaRequests.length,1);
        console.log('PASS MCP schema stays unloaded on startup, loads once for concurrent discovery, and validates discovered tool input');
    }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.closeAllConnections();server.close();});
