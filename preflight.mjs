import { pathToFileURL } from 'node:url';

export async function checkPilot({token,hook,request=fetch}) {
  if (typeof token!=='string'||!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error('Bot token missing or invalid');
  let target;
  try {target=new URL(hook);} catch {throw new Error('HTTPS webhook required');}
  if (target.protocol!=='https:'||target.username||target.password||target.pathname!=='/telegram/webhook'||target.search||target.hash) throw new Error('HTTPS webhook required');
  const read=async method=>{
    try {
      const res=await request('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',signal:AbortSignal.timeout(7000)});
      const data=await res.json();
      if (res.ok && data?.ok===true && data.result) return data.result;
    } catch {}
    throw new Error('Telegram check failed: '+method);
  };
  const bot=await read('getMe');
  if (bot.is_bot!==true||bot.username?.toLowerCase()!=='payment7xbot') throw new Error('Wrong bot');
  const config=await read('getWebhookInfo');
  if (typeof config.url!=='string') throw new Error('Missing webhook state');
  if (config.url && config.url!==target.href) throw new Error('Existing different webhook left untouched');
  return config.url ? 'Bot identity verified; expected webhook is set' : 'Bot identity verified; no webhook configured';
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    console.log(await checkPilot({token:process.env.PAYMENT7X_BOT_TOKEN,hook:process.env.PAYMENT7X_EXPECTED_WEBHOOK}));
  } catch(error) {
    console.error(error.message);process.exitCode=1;
  }
}
