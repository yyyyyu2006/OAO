const assert=require('node:assert/strict'), path=require('node:path');
const {fullApp}=require('./helpers/full_app_browser.cjs');
(async()=>{
    const app=await fullApp();
    try {
        const {page,errors}=await app.page({hasTouch:false});
        page.setDefaultTimeout(7000);
        let requests=0;
        page.on('request',r=>{if(r.url().includes('/t2a'))requests++;});
        await page.evaluate(()=>switchScreen('api-settings-screen'));
        const title=page.getByText('PCM 本地试验',{exact:true});
        await title.click();
        for(const ms of [80,120,200]){
            await page.getByLabel('预缓冲',{exact:true}).selectOption(String(ms));
            await page.getByText('播放测试音',{exact:true}).click();
            const report=page.getByText(/首包到播放约/);
            await report.waitFor();console.log(ms,await report.textContent());
        }
        await page.getByText('播放测试音',{exact:true}).click();
        await page.getByText(/开始播放 ·/).waitFor();
        await page.getByText('停止测试',{exact:true}).click();
        await page.getByText('已停止',{exact:true}).waitFor();
        assert.equal(requests,0);
        if(process.env.UVU_BROWSER_OUTPUT_DIR)await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'pcm.png')});
        assert.deepEqual(errors,[]);
    }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
