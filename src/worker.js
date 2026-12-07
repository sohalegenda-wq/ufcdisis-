const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers:{"content-type":"application/json; charset=utf-8","access-control-allow-origin":"*","access-control-allow-headers":"content-type","access-control-allow-methods":"GET,POST,OPTIONS"}});
const id = () => crypto.randomUUID();
const clamp = (n,min,max) => Math.max(min,Math.min(max,n));

async function verifyTelegram(initData, token) {
  if (!initData || !token) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join("\n");
  const enc = new TextEncoder();
  const secretKey = await crypto.subtle.importKey("raw", enc.encode("WebAppData"), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", secretKey, enc.encode(token));
  const key = await crypto.subtle.importKey("raw", secret, {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(check)))].map(b=>b.toString(16).padStart(2,"0")).join("");
  if (sig !== hash) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || authDate > Date.now()/1000 + 60 || Date.now()/1000-authDate > 86400) return null;
  try { return JSON.parse(params.get("user") || "null"); } catch { return null; }
}

async function currentUser(req, env) {
  const initData = req.headers.get("x-telegram-init-data") || "";
  const tg = await verifyTelegram(initData, env.BOT_TOKEN);
  if (!tg?.id) return null;
  const telegramId = String(tg.id);
  const admins = (env.ADMIN_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
  const role = admins.includes(telegramId) ? "owner" : "player";
  await env.DB.prepare("INSERT INTO users(telegram_id,username,first_name,role) VALUES(?,?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET username=excluded.username,first_name=excluded.first_name,role=CASE WHEN users.role='simulator' THEN 'simulator' ELSE excluded.role END")
    .bind(telegramId,tg.username || null,tg.first_name || "Player",role).run();
  const user = await env.DB.prepare("SELECT * FROM users WHERE telegram_id=?").bind(telegramId).first();
  return user?.banned ? null : user;
}
const isAdmin = u => u && (u.role === "owner" || u.role === "simulator");
const log = (env,u,action,details="") => env.DB.prepare("INSERT INTO admin_logs(id,actor_id,action,details) VALUES(?,?,?,?)").bind(id(),u.telegram_id,action,details).run();

async function telegram(env, chatId, text, reply_markup) {
  if (!env.BOT_TOKEN || !chatId) return;
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text,parse_mode:"HTML",reply_markup})});
}
async function handleApi(req, env, url) {
  if (req.method === "OPTIONS") return new Response(null,{headers:{"access-control-allow-origin":"*","access-control-allow-headers":"content-type,x-telegram-init-data","access-control-allow-methods":"GET,POST,OPTIONS"}});
  if (url.pathname === "/api/health") return json({ok:true,service:"VFC Manager",time:new Date().toISOString()});
  const user = await currentUser(req,env);
  if (!user) return json({error:"Откройте приложение через Telegram. Авторизация не пройдена."},401);
  if (url.pathname === "/api/me") {
    const fighter = user.fighter_id ? await env.DB.prepare("SELECT * FROM fighters WHERE id=?").bind(user.fighter_id).first() : null;
    const train = await env.DB.prepare("SELECT progress FROM training WHERE telegram_id=?").bind(user.telegram_id).first();
    return json({user,fighter,training:train?.progress || 0});
  }
  if (url.pathname === "/api/fighters") {
    const division=url.searchParams.get("division");
    const rows = division ? await env.DB.prepare("SELECT * FROM fighters WHERE is_legend=0 AND division=? ORDER BY rating DESC").bind(division).all() : await env.DB.prepare("SELECT * FROM fighters WHERE is_legend=0 ORDER BY division,rating DESC").all();
    return json(rows.results);
  }
  if (url.pathname === "/api/tournaments") {
    const rows=await env.DB.prepare("SELECT * FROM tournaments WHERE status!='archived' ORDER BY starts_at DESC").all();
    return json(rows.results);
  }
  if (url.pathname === "/api/bouts") {
    const rows=await env.DB.prepare("SELECT b.*,t.title tournament_title,rf.name red_name,bf.name blue_name FROM bouts b JOIN tournaments t ON t.id=b.tournament_id JOIN fighters rf ON rf.id=b.red_fighter_id JOIN fighters bf ON bf.id=b.blue_fighter_id WHERE b.red_user_id=? OR b.blue_user_id=? OR b.status='approved' ORDER BY t.starts_at DESC").bind(user.telegram_id,user.telegram_id).all();
    return json(rows.results);
  }
  if (url.pathname === "/api/submit" && req.method==="POST") {
    const body=await req.json();
    const {boutId,kind,style,text}=body;
    if (!["strategy","cut_plan"].includes(kind) || typeof text!=="string") return json({error:"Некорректная форма"},400);
    const bout=await env.DB.prepare("SELECT b.*,t.deadline FROM bouts b JOIN tournaments t ON t.id=b.tournament_id WHERE b.id=? AND (b.red_user_id=? OR b.blue_user_id=?)").bind(boutId,user.telegram_id,user.telegram_id).first();
    if (!bout) return json({error:"Бой не найден"},404);
    if (bout.deadline && new Date(bout.deadline).getTime() < Date.now()) return json({error:"Дедлайн прошёл"},409);
    const limit=kind==="cut_plan"?16384:Number((await env.DB.prepare("SELECT value FROM settings WHERE key='strategy_limit'").first())?.value || 2000);
    const clipped=text.length>limit ? text.slice(0,limit).replace(/\s+\S*$/,"") : text;
    await env.DB.prepare("INSERT INTO submissions(id,bout_id,telegram_id,kind,style,original_text,delivered_text,truncated) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(bout_id,telegram_id,kind) DO UPDATE SET style=excluded.style,original_text=excluded.original_text,delivered_text=excluded.delivered_text,truncated=excluded.truncated,submitted_at=CURRENT_TIMESTAMP")
      .bind(id(),boutId,user.telegram_id,kind,style || null,text,clipped,text.length>limit?1:0).run();
    const target = user.telegram_id===bout.red_user_id ? bout.red_simulator_id : bout.blue_simulator_id;
    if (target) await telegram(env,target,`<b>VFC • Новая заявка</b>\nБой: ${bout.id}\nТип: ${kind==="strategy"?"Тактика":"План весогонки"}\nИгрок: ${user.first_name}\n\n${clipped.slice(0,3500)}`);
    return json({ok:true,truncated:text.length>limit,message:text.length>limit?"Текст сохранён целиком, админам отправлена версия в пределах лимита.":"Отправлено."});
  }
  if (url.pathname === "/api/choose-fighter" && req.method==="POST") {
    const {fighterId}=await req.json();
    const f=await env.DB.prepare("SELECT * FROM fighters WHERE id=? AND is_legend=0").bind(fighterId).first();
    if (!f || f.status!=="available") return json({error:"Боец уже занят или недоступен"},409);
    if (user.fighter_id) return json({error:"Смена бойца отключена организатором"},403);
    await env.DB.batch([
      env.DB.prepare("UPDATE fighters SET status='assigned' WHERE id=? AND status='available'").bind(fighterId),
      env.DB.prepare("UPDATE users SET fighter_id=? WHERE telegram_id=?").bind(fighterId,user.telegram_id),
      env.DB.prepare("INSERT OR IGNORE INTO training(telegram_id) VALUES(?)").bind(user.telegram_id)
    ]);
    return json({ok:true});
  }
  if (url.pathname === "/api/train" && req.method==="POST") {
    const {amount}=await req.json();
    const n=clamp(Math.floor(Number(amount)||0),1,100);
    const rate=Number((await env.DB.prepare("SELECT value FROM settings WHERE key='training_rate'").first())?.value||1);
    const cost=Math.ceil(n*rate);
    const train=await env.DB.prepare("SELECT progress FROM training WHERE telegram_id=?").bind(user.telegram_id).first();
    const progress=train?.progress||0;
    if (!user.fighter_id || progress>=100 || user.balance<cost) return json({error:"Недостаточно валюты или тренировка недоступна"},409);
    const add=Math.min(n,100-progress);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET balance=balance-? WHERE telegram_id=?").bind(Math.ceil(add*rate),user.telegram_id),
      env.DB.prepare("INSERT INTO training(telegram_id,progress) VALUES(?,?) ON CONFLICT(telegram_id) DO UPDATE SET progress=MIN(100,progress+?),updated_at=CURRENT_TIMESTAMP").bind(user.telegram_id,add,add)
    ]);
    return json({ok:true,progress:progress+add});
  }
  if (url.pathname === "/api/daily" && req.method==="POST") {
    const since=new Date(Date.now()-86400000).toISOString();
    const claim=await env.DB.prepare("SELECT id FROM game_claims WHERE telegram_id=? AND game='daily' AND claimed_at>?").bind(user.telegram_id,since).first();
    if (claim) return json({error:"Бонус уже получен"},409);
    const reward=Number((await env.DB.prepare("SELECT value FROM settings WHERE key='daily_reward'").first())?.value||50);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO game_claims(id,telegram_id,game,reward) VALUES(?,?,?,?)").bind(id(),user.telegram_id,"daily",reward),
      env.DB.prepare("UPDATE users SET balance=balance+? WHERE telegram_id=?").bind(reward,user.telegram_id)
    ]);
    return json({ok:true,reward});
  }
  if (url.pathname.startsWith("/api/admin/")) {
    if (!isAdmin(user)) return json({error:"Недостаточно прав"},403);
    if (url.pathname==="/api/admin/overview") {
      const [players,bouts,submissions,fighters,tournaments]=await Promise.all([
        env.DB.prepare("SELECT COUNT(*) n FROM users").first(),env.DB.prepare("SELECT COUNT(*) n FROM bouts").first(),
        env.DB.prepare("SELECT COUNT(*) n FROM submissions").first(),env.DB.prepare("SELECT COUNT(*) n FROM fighters").first(),
        env.DB.prepare("SELECT * FROM tournaments ORDER BY created_at DESC").all()
      ]);
      return json({players:players.n,bouts:bouts.n,submissions:submissions.n,fighters:fighters.n,tournaments:tournaments.results});
    }
    if (url.pathname==="/api/admin/inbox") {
      const rows=await env.DB.prepare("SELECT s.*,u.first_name,u.username,f.name fighter_name,b.red_simulator_id,b.blue_simulator_id FROM submissions s JOIN users u ON u.telegram_id=s.telegram_id JOIN bouts b ON b.id=s.bout_id LEFT JOIN fighters f ON f.id=CASE WHEN b.red_user_id=s.telegram_id THEN b.red_fighter_id ELSE b.blue_fighter_id END ORDER BY s.submitted_at DESC").all();
      return json(user.role==="owner"?rows.results:rows.results.filter(x=>x.red_simulator_id===user.telegram_id||x.blue_simulator_id===user.telegram_id));
    }
    if (user.role!=="owner") return json({error:"Только владелец может менять настройки лиги"},403);
    const body=await req.json().catch(()=>({}));
    if (url.pathname==="/api/admin/fighters" && req.method==="POST") {
      await env.DB.prepare("INSERT INTO fighters(id,name,division,image_url,rating,cost,strength,stamina,speed,wrestling,grappling) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id(),body.name,body.division,body.image_url||null,body.rating||1000,body.cost||0,body.strength||50,body.stamina||50,body.speed||50,body.wrestling||50,body.grappling||50).run();
      await log(env,user,"fighter.create",body.name); return json({ok:true});
    }
    if (url.pathname==="/api/admin/tournaments" && req.method==="POST") {
      await env.DB.prepare("INSERT INTO tournaments(id,title,starts_at,deadline,status,channel_id) VALUES(?,?,?,?,?,?)")
        .bind(id(),body.title,body.starts_at||null,body.deadline||null,"scheduled",body.channel_id||null).run();
      await log(env,user,"tournament.create",body.title); return json({ok:true});
    }
    if (url.pathname==="/api/admin/bouts" && req.method==="POST") {
      await env.DB.prepare("INSERT INTO bouts(id,tournament_id,red_fighter_id,blue_fighter_id,red_user_id,blue_user_id,red_simulator_id,blue_simulator_id) VALUES(?,?,?,?,?,?,?,?)")
        .bind(id(),body.tournament_id,body.red_fighter_id,body.blue_fighter_id,body.red_user_id||null,body.blue_user_id||null,body.red_simulator_id||user.telegram_id,body.blue_simulator_id||user.telegram_id).run();
      await log(env,user,"bout.create",body.tournament_id); return json({ok:true});
    }
    if (url.pathname==="/api/admin/role" && req.method==="POST") {
      await env.DB.prepare("UPDATE users SET role=? WHERE telegram_id=? AND role!='owner'").bind(body.role,body.telegram_id).run();
      await log(env,user,"user.role",body.telegram_id+":"+body.role); return json({ok:true});
    }
    if (url.pathname==="/api/admin/approve" && req.method==="POST") {
      const bout=await env.DB.prepare("SELECT * FROM bouts WHERE id=?").bind(body.bout_id).first();
      if (!bout) return json({error:"Бой не найден"},404);
      if (user.role!=="owner" && bout.red_simulator_id!==user.telegram_id && bout.blue_simulator_id!==user.telegram_id) return json({error:"Этот бой вам не назначен"},403);
      if (![bout.red_fighter_id,bout.blue_fighter_id].includes(body.winner_fighter_id)) return json({error:"Победитель должен быть одним из участников боя"},400);
      if (!["decision_unanimous","decision_majority","ko","submission"].includes(body.method)) return json({error:"Некорректный метод завершения"},400);
      if (body.manual_override && (typeof body.override_reason!=="string" || body.override_reason.trim().length<8)) return json({error:"Для ручной корректировки укажите причину (минимум 8 символов)"},400);
      if (bout.status==="approved") return json({error:"Результат уже утверждён"},409);
      const loser=body.winner_fighter_id===bout.red_fighter_id?bout.blue_fighter_id:bout.red_fighter_id;
      await env.DB.batch([
        env.DB.prepare("UPDATE bouts SET status='approved',winner_fighter_id=?,method=?,round_no=?,time_text=?,result_note=? WHERE id=?").bind(body.winner_fighter_id,body.method,body.round_no,body.time_text,body.result_note||"",body.bout_id),
        env.DB.prepare("UPDATE fighters SET wins=wins+1,rating=rating+25 WHERE id=?").bind(body.winner_fighter_id),
        env.DB.prepare("UPDATE fighters SET losses=losses+1,rating=MAX(0,rating-20) WHERE id=?").bind(loser)
      ]);
      await log(env,user,body.manual_override?"bout.manual_override":"bout.approve",body.bout_id+(body.manual_override?": "+body.override_reason:""));
      const winnerName=await env.DB.prepare("SELECT name FROM fighters WHERE id=?").bind(body.winner_fighter_id).first();
      for (const uid of [bout.red_user_id,bout.blue_user_id].filter(Boolean)) await telegram(env,uid,`<b>VFC • Результат боя</b>\nПобедитель: ${winnerName?.name||"Участник"}\n${body.manual_override?"Результат скорректирован организатором.":""}`);
      return json({ok:true});
    }
    if (url.pathname==="/api/admin/adjust-balance" && req.method==="POST") {
      const delta=Math.trunc(Number(body.delta)||0);
      await env.DB.prepare("UPDATE users SET balance=MAX(0,balance+?) WHERE telegram_id=?").bind(delta,body.telegram_id).run();
      await log(env,user,"balance.adjust",body.telegram_id+":"+delta); return json({ok:true});
    }
  }
  return json({error:"Маршрут не найден"},404);
}

async function telegramWebhook(req,env) {
  const update=await req.json();
  if (update.message?.text==="/start") {
    const chat=update.message.chat.id;
    await telegram(env,chat,"<b>VFC • Virtual Fighting Championship</b>\nОткройте игровую арену кнопкой ниже. Все действия с аккаунтом доступны только через Telegram.",{inline_keyboard:[[{text:"Открыть VFC Arena",web_app:{url:env.MINI_APP_URL||"https://example.com"}}]]});
  }
  return json({ok:true});
}

export default {
 async fetch(req,env) {
  const url=new URL(req.url);
  try {
   if(url.pathname==="/telegram/webhook" && req.method==="POST") { if (env.WEBHOOK_SECRET && req.headers.get("x-telegram-bot-api-secret-token")!==env.WEBHOOK_SECRET) return json({error:"Forbidden"},403); return await telegramWebhook(req,env); }
   if(url.pathname.startsWith("/api/")) return await handleApi(req,env,url);
   if (env.ASSETS) return env.ASSETS.fetch(req);
   return new Response("VFC Manager Worker is running. API: /api/health", {headers:{"content-type":"text/plain; charset=utf-8"}});
  } catch(e) { console.error(e); return json({error:"Внутренняя ошибка сервера"},500); }
 }
};
