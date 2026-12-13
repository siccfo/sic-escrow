// MIT. Selectors and ABI correspond to src/SICEscrow.sol v0.3.0.
const contract = '0x6a156bb17046cb941b79ac7691b242163f98a472';
const explorer = 'https://basescan.org/address/' + contract;
const posted = '0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96';
const statuses = ['None','Open','Assigned','Submitted','Disputed','Accepted','Refunded','Resolved','Cancelled'];
const $ = selector => document.querySelector(selector);
const hex = n => '0x' + n.toString(16);
const word = n => n.toString(16).padStart(64,'0');
const money = n => (n / 1000000n) + '.' + (n % 1000000n).toString().padStart(6,'0').replace(/0{1,4}$/,'');
const call = (data, block) => ['eth_call', [{to:contract,data},block]];
const utc = seconds => new Date(seconds*1000).toISOString().replace('T',' ').replace('.000Z',' UTC');

async function batch(url, requests) {
  const body = requests.map(([method,params],id) => ({jsonrpc:'2.0',id,method,params}));
  const response = await fetch(url,{method:'POST',body:JSON.stringify(body),
    headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error('HTTP '+response.status);
  const rows = await response.json();
  const results = new Map(rows.map(r => [r.id,r.result]));
  return body.map(({id}) => {
    if (results.get(id) == null) throw Error('Incomplete RPC response');
    return results.get(id);
  });
}

function decode(id, raw) {
  if (!/^0x[0-9a-f]{704}$/i.test(raw)) throw Error('Unexpected task data');
  const values = raw.slice(2).match(/.{64}/g).map(s => '0x'+s);
  const address = i => '0x'+values[i].slice(-40);
  const status = statuses[Number(values[7])];
  if (!status || status === 'None') throw Error('Unknown status');
  return {id,poster:address(0),worker:BigInt(values[1]) ? address(1) : 'Unassigned',
    balance:BigInt(values[2]), deadline:Number(values[3]), created:Number(values[4]),
    status,spec:values[8]};
}

async function read(url) {
  const [chain,head] = await batch(url,[['eth_chainId',[]],['eth_getBlockByNumber',['latest',false]]]);
  if (Number(chain)!==8453) throw Error('Expected Base mainnet');
  const block = head.number;
  const [next,version] = await batch(url,[call('0xfdc3d8d7',block),call('0xffa1ad74',block)]);
  if (!version.toLowerCase().includes('534943457363726f772d302e332e30')) throw Error('Wrong contract version');
  const count = Number(next)-1;
  if (!Number.isSafeInteger(count) || count<0 || count>10000) throw Error('Unexpected task count');
  const tasks = [];
  for(let id=1;id<=count;id+=20) {
    const requests = Array.from({length:Math.min(20,count-id+1)},(_,i)=>call('0x1d65e77e'+word(id+i),block));
    const rows = await batch(url,requests);
    tasks.push(...rows.map((raw,i)=>decode(id+i,raw)));
  }
  // Settlement clears amount. Recover the original amount only from a matching
  // TaskPosted log. Estimate cadence instead of assuming a fixed block time.
  const closed = tasks.filter(t=>t.balance===0n);
  if (closed.length) {
    try {
      const [prior]=await batch(url,[['eth_getBlockByNumber',[hex(Number(block)-500),false]]]);
      const rate=500/(Number(head.timestamp)-Number(prior.timestamp));
      if (!Number.isFinite(rate) || rate<=0) throw Error('Invalid cadence');
      await recoverAmounts(url,closed,head,rate);
    } catch { /* Optional historical data may be unavailable. */ }
  }
  return {tasks,block};
}

async function recoverAmounts(url,closed,head,rate) {
  const block=Number(head.number);
  for(let start=0;start<closed.length;start+=10) {
    const group = closed.slice(start,start+10);
    const requests = group.map(t=>{
      const at = Math.round(block-(Number(head.timestamp)-t.created)*rate);
      return ['eth_getLogs',[{address:contract,fromBlock:hex(Math.max(0,at-12)),toBlock:hex(Math.min(block,at+12)),topics:[posted,'0x'+word(t.id)]}]];
    });
    try {
      const fallback='https://base-rpc.publicnode.com';
      const logs = await batch(url,requests).catch(error=>{
        if(url===fallback) throw error;
        return batch(fallback,requests);
      });
      logs.forEach(([log],i)=>{
        if (log && log.data.slice(130,194)===group[i].spec.slice(2)) {
          group[i].original=BigInt(log.data.slice(0,66));
          group[i].tx=log.transactionHash;
        }
      });
    } catch { /* Archival logs are optional. Never present cleared amounts as rewards. */ }
  }
}

function add(parent,tag,text) {
  const el=document.createElement(tag);
  el.textContent=text;
  parent.append(el);
  return el;
}
function relative(deadline) {
  const delta=deadline-Date.now()/1000;
  const [unit,size]=Math.abs(delta)>=86400 ? ['day',86400] : Math.abs(delta)>=3600 ? ['hour',3600] : ['minute',60];
  return new Intl.RelativeTimeFormat('en').format(Math.round(delta/size),unit);
}
let data=[];
function render() {
  const main=$('main');
  main.replaceChildren();
  const visible=data.filter(t=>!$('#filter').value || t.status===$('#filter').value);
  if (!visible.length) add(main,'p','No tasks match this filter.');
  for(const t of visible) {
    const card=add(main,'article','');
    if(t.status==='Open') card.className='open';
    const top=add(card,'section','');
    const link=add(top,'a','Task #'+t.id+' ↗');
    link.href=t.tx ? 'https://basescan.org/tx/'+t.tx : explorer+'#readContract';
    add(top,'span',t.status);
    const amount=t.original ?? (t.balance || null);
    add(card,'h2',amount===null?'Posted amount unavailable':money(amount)+' USDC');
    add(card,'small','In escrow now · '+money(t.balance)+' USDC');
    const list=add(card,'dl','');
    for(const [key,value] of [['Deadline',utc(t.deadline)+' · '+relative(t.deadline)],['Poster',t.poster],['Worker',t.worker],['specHash',t.spec]]) {
      add(list,'dt',key);
      add(list,'dd',value);
    }
  }
}
async function refresh() {
  if ($('#refresh').disabled) return;
  const custom=$('input').value.trim();
  if (!/^https:\/\//i.test(custom)) { $('#notice').textContent='Use an HTTPS endpoint.'; return; }
  $('button').disabled=$('form button').disabled=true;
  $('#notice').textContent='Reading Base…';
  try {
    for(const url of new Set([custom,'https://mainnet.base.org','https://base-rpc.publicnode.com'])) {
      try {
        const {tasks,block}=await read(url);
        data=tasks;
        render();
        $('#snapshot').textContent=tasks.length+' tasks · '+tasks.filter(t=>t.status==='Open').length+' open · Block '+Number(block).toLocaleString('en')+' · '+new URL(url).hostname;
        $('#notice').textContent=url===custom?'':'Using fallback RPC. Selected endpoint unavailable.';
        return;
      } catch (error) { console.warn('Base read failed:',error.message); }
    }
    $('#notice').textContent='Could not update from Base. Any displayed data is stale. Retry or change RPC.';
    if (!data.length) $('#snapshot').textContent='Offline';
  } finally { $('#refresh').disabled=$('form button').disabled=false; }
}
$('#contract').href=explorer;
$('#contract').textContent=contract;
statuses.slice(1).forEach(s=>add($('#filter'),'option',s));
$('#filter').onchange=render;
$('#refresh').onclick=refresh;
$('form').onsubmit=e=>{e.preventDefault();refresh();};
refresh();
