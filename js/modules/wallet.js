(() => {
    'use strict';
    const ledger = globalThis.UvUWalletLedger;
    const store = globalThis.UvUWalletStorage;
    const byId = id => document.getElementById(id);
    const backdrop = byId('wallet-entry-prompt'), pinSheet = byId('wallet-pin-prompt');
    let staged = null, pinResolve = null, busy = false, selectedCard = 0, flipped = new Set();
    const billFilters = { month: '', direction: 'all', category: 'all', role: 'all' };
    let homeFocus = null;
    const activeWalletChat = () => {
        if (!currentChatId || !['private','group'].includes(currentChatType)) return null;
        const target = captureChatSendTarget();
        return target && { ...target, target };
    };
    const currentState = () => store.state();
    const pageFor = id => document.querySelector(id);
    function money(n) { return ledger.money(n); }
    function safe(text) { const node = document.createElement('span'); node.textContent = String(text ?? ''); return node.innerHTML; }
    function closeScreen() {
        document.querySelectorAll('.wallet-screen').forEach(node => node.classList.remove('active'));
        const focus = homeFocus; homeFocus = null; focus?.focus?.();
    }
    function openScreen(id) {
        closeScreen();
        homeFocus = document.activeElement;
        const page = pageFor(id);
        page?.classList.add('active');
        page?.querySelector('h1')?.focus?.({ preventScroll:true });
        if (id === '#wallet-screen') renderHome();
        if (id === '#wallet-cards-screen') renderCards();
        if (id === '#wallet-family-screen') renderFamily();
        if (id === '#wallet-bills-screen') renderBills();
    }
    function setSheet(element, open) { element.hidden = !open; if (open) element.querySelector('[data-wallet-close]')?.focus(); }
    function entry(title, fields, onConfirm) {
        staged = { title, onConfirm };
        byId('wallet-entry-title').textContent = title;
        const body = byId('wallet-entry-body'); body.replaceChildren();
        for (const field of fields) {
            const label = document.createElement('label'); label.htmlFor = 'wallet-input-' + field.id; label.textContent = field.label;
            const control = field.options ? document.createElement('select') : document.createElement('input');
            control.id = 'wallet-input-' + field.id; control.name = field.id;
            if (field.options) {
                for (const option of field.options) { const node = document.createElement('option'); node.value = option.value; node.textContent = option.label; control.append(node); }
            } else {
                control.type = field.type || 'text'; control.autocomplete = 'off'; control.inputMode = field.type === 'number' ? 'decimal' : 'text';
                control.maxLength = field.maxLength || 60;
                if (field.type === 'number') { control.min = '0.01'; control.step = '0.01'; }
                if (field.placeholder) control.placeholder = field.placeholder;
            }
            body.append(label, control);
        }
        setSheet(backdrop,true);
        byId('wallet-input-' + fields[0].id)?.focus();
    }
    function promptPin(purpose) {
        if (pinResolve) return Promise.resolve(false);
        return new Promise(resolve => {
            pinResolve = resolve;
            delete pinSheet.dataset.firstPin;
            byId('wallet-pin-purpose').textContent = purpose;
            byId('wallet-pin-error').textContent = '';
            byId('wallet-pin-dots').replaceChildren(...Array.from({length:6},()=>{const d=document.createElement('span');return d;}));
            const keypad=byId('wallet-pin-keypad');keypad.replaceChildren();
            const keys=['1','2','3','4','5','6','7','8','9','','0','⌫'];
            keys.forEach(key=>{const button=document.createElement('button');button.type='button';button.textContent=key;button.disabled=!key;button.dataset.key=key;keypad.append(button);});
            setSheet(pinSheet,true);
        });
    }
    function finishPin(ok) {
        if (!pinResolve) return;
        const resolve=pinResolve;pinResolve=null;setSheet(pinSheet,false);resolve(ok);
    }
    async function getPin() {
        if (!currentState().pin) {
            const chosen=await promptPin('先设置 6 位支付密码');
            if (!chosen) return null;
            try {
                const record=await ledger.createPin(chosen);
                await store.commit({kind:'pin',pin:record});
                return chosen;
            } catch(error) { byId('wallet-pin-error').textContent=error.message; return null; }
        }
        for(let attempts=0;attempts<3;attempts++){
            const typed=await promptPin('用于确认这笔 OωO 虚拟账务');
            if (!typed) return null;
            try { if(await ledger.verifyPin(typed,currentState().pin))return typed; }
            catch(error) { showToast(error.message); return null; }
            if(attempts<2)showToast('密码不正确，请重试');
        }
        showToast('密码连续错误，请稍后重试');return null;
    }
    function amountField(value='') { return {id:'amount',label:'金额（元）',type:'number',placeholder:value || '0.00'}; }
    function noteField() { return {id:'note',label:'备注（选填）',placeholder:'写点说明',maxLength:120}; }
    function sourceOptions(state, purpose) {
        const options=[];
        if (purpose !== 'recharge') options.push({value:'balance',label:'零钱 · ¥ '+money(state.balance)});
        state.cards.forEach(card=>options.push({value:card.id,label:card.name+' ···· '+card.tail+' · ¥ '+money(card.balance)}));
        return options;
    }
    async function pay(op, proof, prepare) {
        if (busy) return false;
        busy=true;
        try { await store.commit(op,proof,prepare);renderAll();return true; }
        catch(error){showToast(error.message || '钱包操作未完成，请重试');return false;}
        finally{busy=false;}
    }
    function renderRows(target, rows, limit=Infinity, detailed=false) {
        target.replaceChildren();
        const visible=rows.slice().sort((a,b)=>b.time-a.time).slice(0,limit);
        if (!visible.length) { const empty=document.createElement('div');empty.className='wallet-muted';empty.textContent='暂无账单';target.append(empty);return; }
        visible.forEach(row=>{
            const item=document.createElement('article');item.className='wallet-row';
            const icon=document.createElement('span');icon.className='wallet-row-icon';icon.textContent=row.amount<0?'↗':'↙';
            const main=document.createElement('div');main.className='wallet-row-main';
            const title=document.createElement('div');title.className='wallet-row-title';title.textContent=row.title;
            const time=document.createElement('div');time.className='wallet-row-time';
            time.textContent=new Date(row.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+(detailed?' · '+(row.category||legacyCategory(row))+(row.note?' · '+row.note:''):'');
            main.append(title,time);
            const value=document.createElement('div');value.className='wallet-row-amount'+(row.amount>0?' is-credit':'');
            value.textContent=(row.amount>0?'+ ':'− ')+'¥ '+money(Math.abs(row.amount));
            item.append(icon,main,value);target.append(item);
        });
    }
    function syncCardFace(article,card,active) {
        const isBack=active&&flipped.has(card.id);
        article.classList.toggle('is-flipped',isBack);
        article.setAttribute('aria-pressed',String(isBack));
        article.querySelector('.wallet-metal-front').setAttribute('aria-hidden',String(isBack));
        article.querySelector('.wallet-metal-back').setAttribute('aria-hidden',String(!isBack));
    }
    function flipCard(article,card,direction=1) {
        if(flipped.has(card.id)) flipped.delete(card.id);
        else {
            article.style.setProperty('--wallet-flip-turn',direction<0?'-180deg':'180deg');
            flipped.add(card.id);
        }
        syncCardFace(article,card,true);
    }
    function cardNode(card,index,layer) {
        const article=document.createElement('article');article.className='wallet-metal-card';article.setAttribute('role','button');
        article.tabIndex=0;
        article.setAttribute('aria-label',card.name+'，虚拟银行卡末四位 '+card.tail+(layer===0?'，翻面':'，选中此卡'));
        article.dataset.layer=String(layer);article.classList.toggle('is-active',layer===0);
        const front=document.createElement('div');front.className='wallet-metal-face wallet-metal-front';
        const name=document.createElement('div');name.className='wallet-card-name';name.textContent=card.name;
        const tail=document.createElement('div');tail.className='wallet-card-tail';tail.textContent='••••  ••••  ••••  '+card.tail;
        const brand=document.createElement('div');brand.className='wallet-card-brand';brand.textContent='OωO WALLET';
        const logo=document.createElement('div');logo.className='wallet-card-logo';logo.textContent='OωO';const signature=document.createElement('small');signature.textContent='Signature';logo.append(signature);
        front.append(name,tail,brand,logo);
        const back=document.createElement('div');back.className='wallet-metal-face wallet-metal-back';
        const stripe=document.createElement('div');stripe.className='wallet-magstripe';
        const backLabel=document.createElement('div');backLabel.className='wallet-card-name';backLabel.textContent='OωO 虚拟银行卡';
        const balance=document.createElement('div');balance.className='wallet-card-tail';balance.textContent='可用零钱  ¥ '+money(card.balance);
        const sign=document.createElement('div');sign.className='wallet-signature';
        const number=document.createElement('div');number.className='wallet-card-back-number';number.textContent='••••  ••••  ••••  '+card.tail;
        const expiry=document.createElement('div');expiry.className='wallet-card-back-expiry';expiry.textContent='VALID  **/**';
        const cvc=document.createElement('div');cvc.className='wallet-card-back-cvc';cvc.textContent='CVV  •••';
        back.append(stripe,backLabel,balance,sign,number,expiry,cvc);article.append(front,back);
        syncCardFace(article,card,layer===0);
        const activate=()=>{
            if(article.classList.contains('is-active')) return flipCard(article,card);
            const target=article.parentElement;
            selectedCard=index;
            deck(target,currentState());
            target.querySelector('.is-active')?.focus({preventScroll:true});
        };
        article.addEventListener('click',activate);
        article.addEventListener('keydown',event=>{
            if(event.key==='Enter'||event.key===' '){event.preventDefault();if(!event.repeat)activate();}
        });
        return article;
    }
    function deck(target,state,direction=0) {
        const restoreFocus=target.contains(document.activeElement);
        target.replaceChildren();
        const count=state.cards.length;
        target.toggleAttribute('data-stacked',count>1);
        if(!count){selectedCard=0;const empty=document.createElement('p');empty.className='wallet-muted';empty.textContent='还没有虚拟银行卡';target.append(empty);return;}
        selectedCard=Math.min(selectedCard,count-1);
        for(let layer=0;layer<Math.min(count,3);layer++){
            const index=(selectedCard+layer)%count;
            const article=cardNode(state.cards[index],index,layer);
            if(!layer&&direction)article.dataset.slide=direction>0?'next':'previous';
            target.append(article);
        }
        if(restoreFocus)target.firstElementChild.focus({preventScroll:true});
    }
    function setupCardDeck(target) {
        let gesture=null, suppressClick=false;
        const turn=direction=>{
            const state=currentState(),active=target.querySelector('.is-active');
            if(!state.cards.length||!active)return;
            if(state.cards.length===1)return flipCard(active,state.cards[0],direction);
            selectedCard=(selectedCard+direction+state.cards.length)%state.cards.length;
            deck(target,state,direction);
        };
        target.addEventListener('pointerdown',event=>{
            if(!event.isPrimary||event.button!==0)return;
            suppressClick=false;
            const card=event.target.closest('.wallet-metal-card');
            if(card)gesture={id:event.pointerId,x:event.clientX,y:event.clientY};
        });
        target.addEventListener('pointermove',event=>{
            if(gesture?.id!==event.pointerId)return;
            const x=Math.abs(event.clientX-gesture.x),y=Math.abs(event.clientY-gesture.y);
            if(x>10&&x>y*1.25&&!target.hasPointerCapture(event.pointerId)){
                target.setPointerCapture(event.pointerId);
            }
        });
        target.addEventListener('pointerup',event=>{
            if(gesture?.id!==event.pointerId)return;
            const x=event.clientX-gesture.x,y=event.clientY-gesture.y;
            gesture=null;
            suppressClick=Math.max(Math.abs(x),Math.abs(y))>10;
            if(Math.abs(x)>36&&Math.abs(x)>Math.abs(y)*1.25)turn(x<0?1:-1);
        });
        const cancel=event=>{if(gesture?.id===event.pointerId&&(event.type==='pointercancel'||event.target===target))gesture=null;};
        target.addEventListener('pointercancel',cancel);
        target.addEventListener('lostpointercapture',cancel);
        target.addEventListener('click',event=>{
            if(suppressClick&&event.detail>0){suppressClick=false;event.stopPropagation();}
        },true);
        target.addEventListener('keydown',event=>{
            if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
            event.preventDefault();
            if(!event.repeat)turn(event.key==='ArrowRight'?1:-1);
        });
    }
    function renderHome(){
        try{const state=currentState();byId('wallet-balance').textContent='¥ '+money(state.balance);
            deck(byId('wallet-home-deck'),state);renderRows(byId('wallet-home-rows'),state.rows,3);
        }catch(error){showToast(error.message);}
    }
    function renderCards(){
        try{const state=currentState();deck(byId('wallet-card-deck'),state);const list=byId('wallet-card-list');list.replaceChildren();
            state.cards.forEach(card=>{const row=document.createElement('div');row.className='wallet-list-item';const icon=document.createElement('span');icon.className='wallet-card-mini';icon.textContent='OωO';const meta=document.createElement('div');meta.className='wallet-list-meta';const name=document.createElement('div');name.className='wallet-list-title';name.textContent=card.name;const tail=document.createElement('div');tail.className='wallet-list-sub';tail.textContent='OωO 虚拟卡  ···· '+card.tail+' · ¥ '+money(card.balance);meta.append(name,tail);const controls=document.createElement('div');controls.className='wallet-card-controls';for(const [label,kind] of [['存入','withdraw'],['转回','recharge']]){const button=document.createElement('button');button.type='button';button.textContent=label;button.addEventListener('click',()=>cardOperation(kind,card.id));controls.append(button);}row.append(icon,meta,controls);list.append(row);});
        }catch(error){showToast(error.message);}
    }
    function renderFamily(){
        const state=currentState(),list=byId('wallet-family-list');list.replaceChildren();
        state.family.forEach(card=>{const row=document.createElement('div');row.className='wallet-list-item';const icon=document.createElement('span');icon.className='wallet-row-icon';icon.textContent='♡';const meta=document.createElement('div');meta.className='wallet-list-meta';const name=document.createElement('div');name.className='wallet-list-title';name.textContent=card.name;const sub=document.createElement('div');sub.className='wallet-list-sub';sub.textContent=(card.active?'可用额度 ¥ '+money(card.limit-card.used):'已停用');meta.append(name,sub);row.append(icon,meta);if(card.active){const controls=document.createElement('div');controls.className='wallet-card-controls';const spend=document.createElement('button');spend.type='button';spend.textContent='记消费';spend.addEventListener('click',()=>entry('记录亲属卡消费',[amountField(),noteField()],async values=>{const amount=ledger.cents(values.amount);if(!amount)return showToast('请输入有效金额，最多两位小数');const pin=await getPin();if(pin&&await pay({kind:'family-spend',cardId:card.id,amount,note:values.note,id:ledger.id()},currentState().pin))setSheet(backdrop,false);}));const stop=document.createElement('button');stop.type='button';stop.textContent='停用';stop.addEventListener('click',async()=>{const pin=await getPin();if(pin)await pay({kind:'close-family',cardId:card.id,id:ledger.id()},currentState().pin);});controls.append(spend,stop);row.append(controls);}list.append(row);});
        if(!state.family.length){const empty=document.createElement('p');empty.className='wallet-muted';empty.textContent='还没有亲属卡';list.append(empty);}
    }
    function recordEntry() {
        const choices = values => values.map(value => ({value,label:value}));
        entry('记一笔 · 同步增减模拟零钱', [amountField(),{id:'flow',label:'收支',options:choices(['支出','收入'])},
            noteField(), {id:'category',label:'分类（可改）',options:choices(['其他',...ledger.categories.filter(v=>v!=='其他')])}], async values=>{
            const amount=ledger.cents(values.amount);
            if(!amount || pending) return showToast(pending?'请先按等号完成计算':'请输入有效金额，最多两位小数');
            const pin=await getPin(); if(!pin)return;
            const expense=values.flow==='支出';
            if(await pay({kind:expense?'pay':'receive',id:ledger.id(),source:'balance',links:[],amount,
                title:'手记'+values.flow,category:values.category,note:values.note},currentState().pin))setSheet(backdrop,false);
        });
        const amount=byId('wallet-input-amount'), category=byId('wallet-input-category');
        let manual=false,pending=null;
        category.onchange=()=>{manual=true;};
        byId('wallet-input-note').oninput=e=>{
            if(manual)return;
            const rules=[['餐饮',/早餐|午餐|晚餐|咖啡|外卖|奶茶|吃饭/],['交通',/车票|打车|地铁|公交|加油/],
                ['购物',/超市|购物|衣服|日用/],['娱乐',/电影|游戏|演唱会/],['礼物',/礼物|鲜花/]];
            category.value=rules.find(([,pattern])=>pattern.test(e.target.value))?.[0]||'其他';
        };
        const pad=document.createElement('div'), expression=document.createElement('output');
        pad.className='wallet-book-actions'; pad.append(expression);
        for(const op of ['+','−','=','清空']){
            const key=document.createElement('button');key.type='button';key.textContent=op;
            key.onclick=()=>{
                if(op==='清空'){pending=null;amount.value='';expression.textContent='';amount.focus();return;}
                const right=ledger.cents(amount.value);
                if(!right)return showToast('请输入有效金额');
                const total=pending?pending.left+(pending.op==='+'?right:-right):right;
                const value=(total/100).toFixed(2);
                if(!Number.isSafeInteger(total)||ledger.cents(value)!==total||total<=0)return showToast('结果须为钱包范围内的正数');
                pending=op==='='?null:{left:total,op};
                expression.textContent=pending?value+' '+op:'';
                amount.value=pending?'':value;amount.focus();
            };
            pad.append(key);
        }
        amount.after(pad);
    }

    function exportBills(rows) {
        if(!rows.length)return showToast('当前筛选没有账单');
        const quote=value=>{
            let s=String(value??'');
            if(typeof value==='string' && /^\s*[=+@-]/.test(s)) s="'"+s;
            return '"'+s.replaceAll('"','""')+'"';
        };
        const csv=[['时间','标题','分类','金额（元）','备注'],...rows.map(r=>[
            new Date(r.time).toLocaleString('zh-CN'),r.title,legacyCategory(r),(r.amount/100).toFixed(2),r.note
        ])].map(row=>row.map((v,i)=>i===3&&/^-?[0-9]+[.][0-9]{2}$/.test(v)?v:quote(v)).join(',')).join('\r\n');
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
        a.download='OωO-账单.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }

    function monthKey(time) {
        const date = new Date(time);
        return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
    }
    function legacyCategory(row) {
        if (row.category) return row.category;
        if (/红包/.test(row.title)) return '红包';
        if (/亲属卡/.test(row.title)) return '亲属卡';
        if (/银行卡/.test(row.title)) return '银行卡';
        if (/转账/.test(row.title)) return '转账';
        return row.amount > 0 ? '收款' : '其他';
    }
    function legacyFlow(row) {
        if (row.flow) return row.flow;
        if (/存入虚拟银行卡|转回零钱/.test(row.title)) return 'transfer';
        if (/开通亲属卡|亲属卡停用/.test(row.title)) return 'adjustment';
        return row.amount > 0 ? 'income' : 'expense';
    }
    function populateBillSelect(id, options, selected) {
        const select=byId(id);select.replaceChildren();
        options.forEach(option=>{const node=document.createElement('option');node.value=option.value;node.textContent=option.label;select.append(node);});
        if(options.some(option=>option.value===selected))select.value=selected;
        else select.value=options[0]?.value||'all';
    }
    function renderBills() {
        const rows=currentState().rows, months=[...new Set(rows.map(row=>monthKey(row.time)))].sort().reverse();
        populateBillSelect('wallet-bill-month',[{value:'all',label:'全部月份'},...months.map(value=>({value,label:value}))],billFilters.month||months[0]||'all');
        billFilters.month=byId('wallet-bill-month').value;
        populateBillSelect('wallet-bill-direction',[{value:'all',label:'全部收支'},{value:'expense',label:'支出'},{value:'income',label:'收入'}],billFilters.direction);
        populateBillSelect('wallet-bill-category',[{value:'all',label:'全部分类'},...ledger.categories.map(value=>({value,label:value}))],billFilters.category);
        const roleOptions=[{value:'all',label:'全部角色'}];
        const roleNames=new Map();
        (db.characters||[]).forEach(chat=>{if(chat?.id)roleNames.set(chat.id,chat.remarkName||chat.realName||'角色');});
        rows.forEach(row=>{if(row.roleId&&!roleNames.has(row.roleId))roleNames.set(row.roleId,'角色');});
        [...roleNames].forEach(([value,label])=>roleOptions.push({value,label}));
        populateBillSelect('wallet-bill-role',roleOptions,billFilters.role);
        const filtered=rows.filter(row=>(billFilters.month==='all'||monthKey(row.time)===billFilters.month)&&
            (billFilters.direction==='all'||legacyFlow(row)===billFilters.direction)&&
            (billFilters.category==='all'||legacyCategory(row)===billFilters.category)&&
            (billFilters.role==='all'||row.roleId===billFilters.role));
        const counted=filtered.filter(row=>['income','expense'].includes(legacyFlow(row)));
        const income=counted.reduce((sum,row)=>sum+(legacyFlow(row)==='income'?Math.max(0,row.amount):0),0);
        const expense=counted.reduce((sum,row)=>sum+(legacyFlow(row)==='expense'?Math.max(0,-row.amount):0),0);
        const summary=byId('wallet-bills-summary');summary.replaceChildren();
        const totals=document.createElement('div');totals.className='wallet-bill-totals';
        for(const [label,value,className] of [['收入',income,'income'],['支出',expense,'expense'],['结余',income-expense,'net']]){
            const cell=document.createElement('div');cell.className='wallet-bill-total '+className;
            const caption=document.createElement('span');caption.textContent=label;
            const amount=document.createElement('strong');amount.textContent='¥ '+money(Math.abs(value));
            if(label==='结余'&&value<0)amount.textContent='− ¥ '+money(Math.abs(value));
            cell.append(caption,amount);totals.append(cell);
        }
        const chart=document.createElement('div');chart.className='wallet-bill-bars';chart.setAttribute('aria-label','收入与支出对比');
        const max=Math.max(income,expense,1);
        for(const [label,value,className] of [['收入',income,'income'],['支出',expense,'expense']]){
            const line=document.createElement('div');line.className='wallet-bill-bar-row';
            const caption=document.createElement('span');caption.textContent=label;
            const track=document.createElement('div');track.className='wallet-bill-bar-track';
            const bar=document.createElement('i');bar.className=className;bar.style.width=`${Math.max(value?3:0,value/max*100)}%`;track.append(bar);
            line.append(caption,track);chart.append(line);
        }
        summary.append(totals,chart);
        byId('wallet-record').onclick=recordEntry;
        byId('wallet-csv').onclick=()=>exportBills(filtered);
        renderRows(byId('wallet-bills-list'),filtered,Infinity,true);
    }
    function renderAll(){if(pageFor('#wallet-screen')?.classList.contains('active'))renderHome();if(pageFor('#wallet-cards-screen')?.classList.contains('active'))renderCards();if(pageFor('#wallet-family-screen')?.classList.contains('active'))renderFamily();if(pageFor('#wallet-bills-screen')?.classList.contains('active'))renderBills();}
    async function action(type){
        const target=activeWalletChat();
        if(type==='transfer'&&!target)return showToast('请先打开要转账的聊天');
        if(type==='transfer'&&target.type==='private'){
            if(typeof relationshipCanSend==='function'&& !relationshipCanSend(target.chat))return;
            const form=byId('send-transfer-form'),modal=byId('send-transfer-modal');
            form.reset();modal.classList.add('visible');closeScreen();switchScreen('chat-room-screen');showPanel('none');return;
        }
        const state=currentState();
        if(type==='transfer'&&target.type==='group'){
            if(typeof currentGroupAction!=='undefined')currentGroupAction.type='transfer';closeScreen();switchScreen('chat-room-screen');renderGroupRecipientSelectionList('转账给');byId('group-recipient-selection-modal').classList.add('visible');return;
        }
        if(type==='receive')return entry('收款', [amountField(),noteField()], async values=>{
            const amount=ledger.cents(values.amount);if(!amount)return showToast('请输入有效金额，最多两位小数');
            const pin=await getPin();if(!pin)return;
            if(await pay({kind:'receive',amount,id:ledger.id(),title:'模拟收款',note:values.note},currentState().pin))setSheet(backdrop,false);
        });
        if(type==='recharge'||type==='withdraw')return entry(type==='withdraw'?'存入虚拟银行卡':'转回零钱',[amountField(),{id:'source',label:'选择虚拟卡',options:type==='withdraw'?sourceOptions(state,type).filter(item=>item.value!=='balance'):sourceOptions(state,type)}],async values=>{
            const amount=ledger.cents(values.amount);if(!amount)return showToast('请输入有效金额，最多两位小数');
            const pin=await getPin();if(!pin)return;
            if(await pay({kind:type,amount,id:ledger.id(),source:values.source},currentState().pin))setSheet(backdrop,false);
        });
    }
    async function cardOperation(kind, cardId){
        const state=currentState();if(!state.cards.some(card=>card.id===cardId))return showToast('这张虚拟卡已不存在');
        const name=kind==='withdraw'?'存入虚拟银行卡':'转回零钱';
        entry(name,[amountField(),{id:'source',label:'账户',options:[{value:kind==='withdraw'?'balance':cardId,label:kind==='withdraw'?'零钱 · ¥ '+money(state.balance):'银行卡 ···· '+state.cards.find(card=>card.id===cardId).tail+' · ¥ '+money(state.cards.find(card=>card.id===cardId).balance)}]}],async values=>{
            const amount=ledger.cents(values.amount);if(!amount)return showToast('请输入有效金额，最多两位小数');
            const pin=await getPin();if(!pin)return;
            if(await pay({kind,amount,id:ledger.id(),source:cardId},currentState().pin))setSheet(backdrop,false);
        });
    }
    function setupActions(){
        const root=byId('wallet-screen');root.addEventListener('click',event=>{const view=event.target.closest('[data-wallet-view]');if(view){openScreen('#wallet-'+view.dataset.walletView+'-screen');return;}const button=event.target.closest('[data-wallet-action]');if(button)action(button.dataset.walletAction);});
        document.querySelectorAll('.wallet-screen [data-wallet-back]').forEach(button=>button.addEventListener('click',()=>openScreen('#wallet-screen')));
        document.querySelectorAll('.wallet-screen [data-target="more-screen"]').forEach(button=>button.addEventListener('click',()=>{closeScreen();switchScreen('more-screen');}));
        byId('wallet-ledger-all').addEventListener('click',()=>openScreen('#wallet-bills-screen'));
        for(const [id,key] of [['wallet-bill-month','month'],['wallet-bill-direction','direction'],['wallet-bill-category','category'],['wallet-bill-role','role']]){
            byId(id).addEventListener('change',event=>{billFilters[key]=event.target.value;renderBills();});
        }
        byId('wallet-add-card').addEventListener('click',()=>entry('添加虚拟银行卡',[{id:'name',label:'卡片名称',placeholder:'日常储蓄卡'}],async values=>{
            if(!values.name.trim())return showToast('请输入卡片名称');const pin=await getPin();if(!pin)return;
            if(await pay({kind:'add-card',id:ledger.id(),name:values.name},currentState().pin))setSheet(backdrop,false);
        }));
        byId('wallet-card-list').addEventListener('click',event=>{const button=event.target.closest('[data-wallet-card-action]');if(button)cardOperation(button.dataset.walletCardAction,button.dataset.walletCardId);});
        byId('wallet-add-family').addEventListener('click',()=>{
            const choices=db.characters.filter(chat=>chat?.id&&chat.realName).map(chat=>({value:chat.id,label:chat.remarkName||chat.realName}));
            if(!choices.length)return showToast('请先添加角色');
            entry('开通亲属卡',[{id:'recipient',label:'使用人',options:choices},{id:'limit',label:'总额度（元）',type:'number',placeholder:'0.00'}],async values=>{
                const amount=ledger.cents(values.limit);if(!amount)return showToast('请输入有效金额，最多两位小数');
                const character=db.characters.find(chat=>chat.id===values.recipient);const pin=await getPin();if(!pin||!character)return;
                if(await pay({kind:'open-family',id:ledger.id(),recipientId:character.id,name:character.remarkName||character.realName,amount},currentState().pin))setSheet(backdrop,false);
            });
        });
        backdrop.addEventListener('click',event=>{if(event.target===backdrop||event.target.closest('[data-wallet-close],[data-wallet-cancel]'))setSheet(backdrop,false);if(event.target.closest('[data-wallet-continue]')&&staged){const body=byId('wallet-entry-body');const values=Object.fromEntries(Array.from(body.querySelectorAll('input,select')).map(input=>[input.name,input.value]));void staged.onConfirm(values);}});
        pinSheet.addEventListener('click',async event=>{
            if(event.target===pinSheet||event.target.closest('[data-wallet-close]')){finishPin(null);return;}
            const key=event.target.closest('[data-key]')?.dataset.key;if(!key||busy)return;
            const dots=byId('wallet-pin-dots');
            if(key==='⌫'){dots.lastElementChild.textContent='';return;}
            const next=Array.from(dots.children).find(node=>!node.textContent);
            if(next)next.textContent=key;
            if(Array.from(dots.children).every(node=>node.textContent)){
                const value=Array.from(dots.children).map(node=>node.textContent).join('');
                if(!/^\d{6}$/.test(value)){byId('wallet-pin-error').textContent='请输入 6 位数字';return;}
                // Setup is confirmed with the same entry twice; neither value is retained after this event.
                if(!currentState().pin && !pinSheet.dataset.firstPin){
                    const first=value;dots.replaceChildren(...Array.from({length:6},()=>{const d=document.createElement('span');return d;}));
                    byId('wallet-pin-purpose').textContent='请再次输入支付密码';
                    pinSheet.dataset.firstPin=first;return;
                }
                if(pinSheet.dataset.firstPin){
                    const first=pinSheet.dataset.firstPin;delete pinSheet.dataset.firstPin;
                    if(first!==value){dots.replaceChildren(...Array.from({length:6},()=>{const d=document.createElement('span');return d;}));byId('wallet-pin-error').textContent='两次输入不一致，请重试';return;}
                    finishPin(value);return;
                }
                finishPin(value);
            }
        });
        document.addEventListener('keydown',event=>{if(event.key==='Escape'){if(!pinSheet.hidden)finishPin(null);if(!backdrop.hidden)setSheet(backdrop,false);}});
    }
    function openWallet(){
        if(!document.body.contains(byId('wallet-screen')))return showToast('钱包页面尚未加载');
        switchScreen('wallet-screen');closeScreen();openScreen('#wallet-screen');showPanel('none');
    }
    function installMenu(){
        const grid=document.querySelector('.menu-grid');
        if(!grid)return;
        grid.addEventListener('click',event=>{if(event.target.closest('[data-action="wallet"]'))openWallet();});
        grid.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.closest('[data-action="wallet"]'))openWallet();});
        const entryNode=document.createElement('div');entryNode.className='menu-item';entryNode.dataset.action='wallet';entryNode.setAttribute('role','button');entryNode.tabIndex=0;
        entryNode.innerHTML='<div class="menu-icon-wrapper"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18"/><circle cx="17" cy="14" r="1"/></svg></div><span class="menu-item-label">钱包</span>';
        const drawing=grid.querySelector('[data-action="drawing-workshop"]');if(drawing)grid.insertBefore(entryNode,drawing);else grid.append(entryNode);
    }
    function transferEntry(title, sources, target, buildPayment) {
        // The PIN sheet closes before verification finishes. Lock this confirmation through commit.
        let confirming = false;
        entry(title, [{ id: 'source', label: '付款方式', options: sources }], async ({ source }) => {
            if (confirming || backdrop.hidden) return;
            const sheet = staged;
            confirming = true;
            try {
                if (!await getPin() || staged !== sheet || backdrop.hidden) return;
                const { op, messages } = buildPayment(source);
                const ok = await pay(op, currentState().pin, () => store.stageChat(target, messages));
                if (!ok) return;
                if (staged === sheet) setSheet(backdrop, false);
                finishTransfer(target, messages);
            } finally {
                confirming = false;
            }
        });
    }

    function finishTransfer(target, messages) {
        // Only display committed transfers. A room reopened during payment may already show them.
        if (isChatTargetVisible(target)) {
            const [first] = messages;
            if (messages.length === 1 && target.history[target.history.length - 1] === first) {
                if (!findRenderedMessageWrapper(messageArea, first.id)) {
                    addMessageBubble(first, target.chatId, target.type);
                }
            } else {
                // The incremental renderer assumes one new tail message. Preserve batch order and timestamps.
                renderMessages(false, true, true);
            }
        }
        renderChatList();
    }

    const settling = new WeakSet();
    async function settleIncomingTransfer(actionName) {
        const target=activeWalletChat();
        const message=target?.chat?.history?.find(item=>item.id===globalThis.currentTransferMessageId);
        if (settling.has(message)) return;
        if(!target||target.type!=='private'||!message||message.role!=='assistant'||message.transferStatus!=='pending')return showToast('这笔转账已变化，请重新打开');
        if(typeof relationshipCanChat==='function'&&!relationshipCanChat(target.chat))return showToast('请先恢复好友关系，再处理转账');
        const match=message.content.match(/的转账[：:]\s*(\d{1,9}(?:\.\d{1,2})?)元；备注：/);
        const amount=match?ledger.cents(match[1]):0;
        const noteMatch=message.content.match(/备注：([^\]]*)/);
        if(!amount)return showToast('这笔转账金额无效，无法记入钱包');
        // Incoming acceptance credits the local wallet; returning only changes transfer status.
        // Neither action spends the user's balance, so do not request or create a payment PIN.
        const state=currentState();
        const chat=target.chat, contextText=actionName==='received'?'['+chat.myName+'接收'+chat.realName+'的转账]':'['+chat.myName+'退回'+chat.realName+'的转账]';
        const context={id:'msg_'+ledger.id(),role:'user',content:contextText,parts:[{type:'text',text:contextText}],timestamp:Date.now()};
        const source=message.content,op=actionName==='received'?{kind:'receive',amount,id:'incoming:'+message.id,title:'收到 '+(chat.remarkName||chat.realName)+' 的转账',note:noteMatch?.[1],roleId:chat.id}:null;
        settling.add(message);
        try {
            await store.commit(op, state.pin, () => store.stageChat(target, [context], {
                message, content: source, status: actionName
            }));
        } catch (error) {
            showToast(error.message || '处理转账失败，请重试');
            return;
        } finally {
            settling.delete(message);
        }
        if (isChatTargetVisible(target)) {
            const card = findRenderedMessageWrapper(messageArea, message.id)?.querySelector('.transfer-card');
            if (card) {
                card.classList.remove('received', 'returned');
                card.classList.add(actionName);
                card.style.cursor = 'default';
                const status = card.querySelector('.transfer-status');
                if (status) status.textContent = actionName === 'received' ? '已收款' : '已退回';
            }
        }
        if (globalThis.currentTransferMessageId === message.id) {
            byId('receive-transfer-actionsheet')?.classList.remove('visible');
            globalThis.currentTransferMessageId = null;
        }
        renderChatList();renderAll();
    }
    function setup(){
        installMenu();setupActions();
        const chatWallet=byId('wallet-btn');if(chatWallet)chatWallet.addEventListener('click',()=>{
            if(currentChatType==='private'){byId('send-transfer-form').reset();byId('send-transfer-modal').classList.add('visible');}
            else if(currentChatType==='group'){if(typeof currentGroupAction!=='undefined')currentGroupAction.type='transfer';renderGroupRecipientSelectionList('转账给');byId('group-recipient-selection-modal').classList.add('visible');}
        });
        for(const [buttonId,actionName] of [['accept-transfer-btn','received'],['return-transfer-btn','returned']])byId(buttonId)?.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();void settleIncomingTransfer(actionName);},true);
        if(byId('send-transfer-form'))byId('send-transfer-form').addEventListener('submit',async event=>{
            if(currentChatType==='group'){
                event.preventDefault();event.stopImmediatePropagation();
                const target=activeWalletChat(),ids=[...(globalThis.currentGroupAction?.recipients||[])];
                const recipients=ids.map(id=>target?.chat.members?.find(member=>member.id===id)).filter(Boolean);
                if(!target||target.type!=='group'||!recipients.length)return showToast('请先选择转账对象');
                const amount=ledger.cents(byId('transfer-amount-input').value);if(!amount)return showToast('请输入有效金额，最多两位小数');
                const remark=byId('transfer-remark-input').value.trim().slice(0,120),state=currentState();
                const sources=[{value:'balance',label:'零钱 · ¥ '+money(state.balance)},...state.cards.map(card=>({value:card.id,label:card.name+' ···· '+card.tail+' · ¥ '+money(card.balance)}))];
                byId('send-transfer-modal').classList.remove('visible');
                transferEntry('确认群转账', sources, target, source => {
                    const messages=recipients.map(recipient=>{const paymentId=ledger.id(),content='['+target.chat.me.nickname+' 向 '+recipient.realName+' 转账：'+money(amount)+'元；备注：'+remark+']';return {message:{id:'msg_'+paymentId,role:'user',content,parts:[{type:'text',text:content}],timestamp:Date.now(),senderId:'user_me',walletPaymentId:paymentId},link:{id:paymentId,chatId:target.chatId,recipientId:recipient.id,archiveId:target.archiveId||null,messageId:'msg_'+paymentId,kind:'transfer'}};});
                    return {
                        op: { kind: 'pay-batch', amount, source, title: '群转账', note: remark, links: messages.map(item => item.link) },
                        messages: messages.map(item => item.message)
                    };
                });
                return;
            }
            event.preventDefault();event.stopImmediatePropagation();
            const target=activeWalletChat();if(!target||target.type!=='private')return showToast('当前聊天不可转账');
            const amount=ledger.cents(byId('transfer-amount-input').value);if(!amount)return showToast('请输入有效金额，最多两位小数');
            const remark=byId('transfer-remark-input').value.trim().slice(0,120);
            const state=currentState();const sources=[{value:'balance',label:'零钱 · ¥ '+money(state.balance)},...state.cards.map(card=>({value:card.id,label:card.name+' ···· '+card.tail+' · ¥ '+money(card.balance)}))];
            byId('send-transfer-modal').classList.remove('visible');closeScreen();
            transferEntry('确认转账', sources, target, source => {
                const id=ledger.id(), content='['+target.chat.myName+'给你转账：'+money(amount)+'元；备注：'+remark+']';
                const message={id:'msg_'+id,role:'user',content,parts:[{type:'text',text:content}],timestamp:Date.now(),transferStatus:'pending',walletPaymentId:id};
                const link = { chatId: target.chatId, archiveId: target.archiveId || null, messageId: message.id, kind: 'transfer' };
                return {
                    op: { kind: 'pay', id, amount, source, title: '转账给 ' + target.chat.remarkName, note: remark, roleId: target.chatId, links: [link] },
                    messages: [message]
                };
            });
        },true);
        if(byId('send-red-packet-form'))byId('send-red-packet-form').addEventListener('submit',async event=>{
            event.preventDefault();event.stopImmediatePropagation();
            if(currentChatType!=='group')return showToast('红包功能仅限群聊使用');
            const target=activeWalletChat();if(!target)return;
            const amount=ledger.cents(byId('red-packet-amount-input').value),count=Number(byId('red-packet-count-input').value);
            if(!amount)return showToast('请输入有效金额，最多两位小数');
            if(!Number.isSafeInteger(count)||count<1||count>10000||amount<count)return showToast('红包数量须为正整数，且每份至少 0.01 元');
            const remark=byId('red-packet-remark-input').value.trim().slice(0,120)||'恭喜发财，大吉大利';
            const state=currentState();const sources=[{value:'balance',label:'零钱 · ¥ '+money(state.balance)},...state.cards.map(card=>({value:card.id,label:card.name+' ···· '+card.tail+' · ¥ '+money(card.balance)}))];
            byId('send-red-packet-modal').classList.remove('visible');
            entry('发出群红包',[{id:'source',label:'付款方式',options:sources}],async values=>{
                const pin=await getPin();if(!pin)return;
                const amountNumber=amount/100,pool=distributeRedPacket(amountNumber,count);const id=ledger.id();
                const content='['+target.chat.me.nickname+'发出了一个拼手气红包：'+money(amount)+'元；个数：'+count+'个；留言：'+remark+']';
                const message={id:'msg_'+id,role:'user',type:'red-packet',content,totalAmount:amountNumber,count,remark,pool,distributions:{},isRevealed:false,timestamp:Date.now(),senderId:'user_me',walletPaymentId:id};
                const ok=await pay({kind:'pay',id,amount,source:values.source,title:'发出群红包',category:'红包',note:remark,links:[{chatId:target.chatId,archiveId:target.archiveId||null,messageId:message.id,kind:'packet'}]},currentState().pin,()=>{
                    if(!isChatSendTargetValid(target))throw new Error('群聊已切换，请重试');
                    target.history.push(message);
                    if(isChatTargetVisible(target))addMessageBubble(message,target.chatId,'group');
                    return ()=>{const index=target.history.indexOf(message);if(index>=0)target.history.splice(index,1);if(target.chat.history===target.history)syncChatActiveArchive(target.chat);};
                });
                if(ok){setSheet(backdrop,false);byId('send-red-packet-form').reset();if(isChatTargetVisible(target))renderChatList();}
            });
        },true);
        setupCardDeck(byId('wallet-home-deck'));
        setupCardDeck(byId('wallet-card-deck'));
        if(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')store.reconcile().catch(error=>console.warn('Wallet pending settlement:',error));
    }
    globalThis.setupWalletSystem=setup;
})();
