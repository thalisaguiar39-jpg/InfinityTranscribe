// InfinityTranscribe — transcrição de vídeos do YouTube com Gemini (via Firebase AI Logic)
import {initializeApp} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-app.js";
import {initializeAppCheck,ReCaptchaEnterpriseProvider,ReCaptchaV3Provider,getToken} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-app-check.js";
import {getAuth,onAuthStateChanged,createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,sendPasswordResetEmail,GoogleAuthProvider,signInWithPopup} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-auth.js";
import {getFirestore,collection,doc,setDoc,deleteDoc,onSnapshot,query,orderBy,limit} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-firestore.js";
import {getAI,getGenerativeModel,GoogleAIBackend} from "https://www.gstatic.com/firebasejs/12.17.0/firebase-ai.js";
import * as CFG from "./firebase-config.js";

/* ====== Ajustes (você pode mexer aqui) ====== */
const MODELOS_T=['gemini-3.8-flash','gemini-4-hydrogen','gemini-3.5-flash-lite']; // transcrição (tenta na ordem)
const MODELOS_R=['gemini-3.8-flash','gemini-3.5-flash-lite'];                      // resumo
const SEG=10*60;      // tamanho de cada parte enviada ao Gemini (segundos)
const MAXP=24;        // máximo de partes por vídeo (24 x 10 min = 4 horas)
const JSPDF='https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
/* ============================================ */

const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DBG=/[?&]debug/.test(location.search);
const INF='M60 30C48 12 34 8 22 14 8 21 8 39 22 46c12 6 26 2 38-16 12-18 26-22 38-16 14 7 14 25 0 32-12 6-26 2-38-16Z';
const cfg=CFG.firebaseConfig,RECAPTCHA=CFG.recaptchaKey&&!/COLE/.test(CFG.recaptchaKey)?CFG.recaptchaKey:'';
const configurado=cfg&&cfg.apiKey&&!/COLE/.test(cfg.apiKey);

let auth,db,ai,appCheck;
if(configurado){
  const fb=initializeApp(cfg);
  if(RECAPTCHA){try{appCheck=initializeAppCheck(fb,{provider:CFG.recaptchaTipo==='v3'?new ReCaptchaV3Provider(RECAPTCHA):new ReCaptchaEnterpriseProvider(RECAPTCHA),isTokenAutoRefreshEnabled:true})}catch(e){console.error('App Check',e)}}
  else console.warn('App Check não configurado: a IA do Gemini será bloqueada pelo Firebase.');
  auth=getAuth(fb);db=getFirestore(fb);ai=getAI(fb,{backend:new GoogleAIBackend()});
}

/* ---------- estado ---------- */
const v=$('#v');
const S={id:null,tab:'t',tempos:true,ok:false,msg:{},resumindo:new Set(),aviso:true};
let U=null,D={},unsub=null;const ativos=new Set();let metaOk=true;

/* ---------- utilidades ---------- */
const fmt=s=>{s=Math.max(0,Math.round(s));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h?`${h}:${String(m).padStart(2,'0')}:${String(x).padStart(2,'0')}`:`${m}:${String(x).padStart(2,'0')}`};
const dataBr=t=>new Date(t).toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric'});
const espera=ms=>new Promise(r=>setTimeout(r,ms));
let tt;function toast(t){const e=$('#toast');e.textContent=t;e.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>e.classList.remove('on'),2400)}
async function copia(t){try{await navigator.clipboard.writeText(t)}catch(e){const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();document.execCommand('copy');a.remove()}toast('Copiado!')}
function ytId(u){u=(u||'').trim();try{const x=new URL(u),h=x.hostname.replace(/^www\.|^m\.|^music\./,'');
  if(h==='youtu.be')return x.pathname.slice(1).split('/')[0]||null;
  if(/(^|\.)youtube(-nocookie)?\.com$/.test(h)){if(x.pathname==='/watch')return x.searchParams.get('v');const m=x.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{11})/);if(m)return m[2]}}catch(e){}
  return /^[\w-]{11}$/.test(u)?u:null}
const carrega=src=>new Promise((ok,no)=>{if($(`script[src="${src}"]`))return ok();const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.appendChild(s)});

/* ---------- login ---------- */
let modo='entrar';
const ERR={'auth/invalid-credential':'E-mail ou senha incorretos.','auth/wrong-password':'E-mail ou senha incorretos.','auth/user-not-found':'E-mail ou senha incorretos.','auth/email-already-in-use':'Este e-mail já tem conta. Use Entrar.','auth/weak-password':'A senha precisa ter pelo menos 6 caracteres.','auth/invalid-email':'E-mail inválido.','auth/too-many-requests':'Muitas tentativas. Aguarde um pouco e tente de novo.','auth/popup-closed-by-user':'Login cancelado.','auth/unauthorized-domain':'Este endereço não está autorizado no Firebase (Authentication > Configurações > Domínios autorizados).','auth/operation-not-allowed':'Este método de login não está ativado no Firebase (Authentication > Método de login).'};
const erro=e=>{$('#err').textContent=ERR[e.code]||('Não foi possível entrar. '+(DBG?e.message:'Tente novamente.'))};
function livre(){$('#sw').textContent=modo==='entrar'?'Criar conta':'Já tenho conta';$('#go').textContent=modo==='entrar'?'Entrar':'Criar minha conta';$('#err').textContent=''}
if(!configurado){$('#err').textContent='Falta colar o firebaseConfig no arquivo firebase-config.js.'}
$('#sw').onclick=()=>{modo=modo==='entrar'?'criar':'entrar';livre()};
$('#go').onclick=async()=>{if(!auth)return;const e=$('#em').value.trim(),p=$('#pw').value;if(!e||!p)return $('#err').textContent='Informe e-mail e senha.';$('#err').textContent='';
  try{modo==='entrar'?await signInWithEmailAndPassword(auth,e,p):await createUserWithEmailAndPassword(auth,e,p)}catch(x){erro(x)}};
$('#pw').onkeydown=e=>{if(e.key==='Enter')$('#go').click()};
$('#gg').onclick=async()=>{if(!auth)return;try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(x){erro(x)}};
$('#rs').onclick=async()=>{const e=$('#em').value.trim();if(!e)return $('#err').textContent='Digite seu e-mail acima e toque em "Esqueci a senha".';try{await sendPasswordResetEmail(auth,e);$('#err').style.color='var(--ok)';$('#err').textContent='Enviamos um e-mail para redefinir a senha.'}catch(x){erro(x)}};
$('#av').onclick=e=>{e.stopPropagation();$('#mn').hidden=!$('#mn').hidden};
document.addEventListener('click',()=>{$('#mn').hidden=true});
$('#out').onclick=()=>signOut(auth);

if(auth)onAuthStateChanged(auth,u=>{
  U=u;if(unsub){unsub();unsub=null}
  $('#auth').hidden=!!u;$('#app').hidden=!u;
  if(!u){D={};S.ok=false;return}
  $('#av').textContent=(u.displayName||u.email||'?')[0].toUpperCase();$('#me').textContent=u.email||u.displayName||'';
  unsub=onSnapshot(query(collection(db,'usuarios',u.uid,'transcricoes'),orderBy('criadoEm','desc'),limit(200)),s=>{
    D={};s.docs.forEach(x=>D[x.id]={id:x.id,...x.data()});S.ok=true;
    if(S.id)detalhe(false);else lista(false)},e=>{console.error(e);S.ok=true;toast('Não foi possível carregar o histórico.')});
  rota();
});


/* ---------- diagnóstico (menu da conta > Testar conexão com a IA) ---------- */
async function diagnostico(){
  const box=$('#dg'),out=$('#dgt');out.textContent='Testando...\n';box.showModal();
  const L=[];const mostra=()=>{out.textContent=L.join('\n')};const ok=t=>{L.push('[OK]      '+t);mostra()},no=t=>{L.push('[FALHOU]  '+t);mostra()},info=t=>{L.push('          '+t);mostra()};
  try{
    ok('firebase-config.js preenchido (projeto: '+cfg.projectId+')');
    info('Endereço deste site: '+location.hostname+'  (precisa ser o mesmo informado no reCAPTCHA e em Domínios autorizados)');
    ok('Você está logada(o) como '+(U&&U.email));
    if(!RECAPTCHA){no('Chave do reCAPTCHA não preenchida em firebase-config.js (recaptchaKey).');info('Sem ela o Firebase bloqueia a IA. Veja o PASSO 5 do guia.');return}
    ok('Chave do reCAPTCHA encontrada ('+(CFG.recaptchaTipo==='v3'?'v3':'Enterprise')+')');
    if(!appCheck){no('O App Check não iniciou. Abra o Console (F12) e veja o erro vermelho.');return}
    try{const tk=await getToken(appCheck,false);if(tk&&tk.token)ok('App Check gerou o token de segurança');else no('App Check não gerou token')}
    catch(e){no('App Check recusou: '+(e.code||'')+' '+String(e.message||e).slice(0,160));info('Causas comuns: o app Web não foi registrado em Firebase > App Check > Apps; o domínio '+location.hostname+' não está na chave do reCAPTCHA; chave colada errada; bloqueador de anúncios ativo.');return}
    try{const m=getGenerativeModel(ai,{model:MODELOS_R[0]});const r=await m.generateContent('Responda apenas com a palavra: ok');ok('A IA respondeu: "'+r.response.text().trim().slice(0,40)+'"');info('Tudo certo! Pode transcrever.')}
    catch(e){no('A IA recusou: '+String(e.message||e).slice(0,380));info('Significado: '+humano(e).replace(/ \[.*\]$/,''))}
  }catch(e){no('Erro inesperado: '+String(e.message||e).slice(0,200))}
}
$('#dgx').onclick=()=>$('#dg').close();
$('#dgc').onclick=()=>copia($('#dgt').textContent);
$('#dgo').onclick=()=>{$('#mn').hidden=true;diagnostico()};

/* ---------- rotas ---------- */
function rota(){const m=location.hash.match(/^#\/t\/([\w-]+)/);scrollTo(0,0);if(m){S.id=m[1];S.tab='t';detalhe(true)}else{S.id=null;home()}}
addEventListener('hashchange',()=>{if(U)rota()});
addEventListener('beforeunload',e=>{if(ativos.size){e.preventDefault();e.returnValue=''}});

/* ---------- home ---------- */
function home(){
  v.innerHTML=`<section>
  <div class="hero">
    <svg class="mark big" viewBox="0 0 120 60" aria-hidden="true"><path class="base" pathLength="1" d="${INF}"/><path class="comet" pathLength="1" d="${INF}"/></svg>
    <h1>Cole um link do YouTube e receba o texto.</h1>
    <p class="lead">Transcrição com tempos, resumo em tópicos e PDF, tudo guardado na sua conta.</p>
    <form class="go" id="f"><input id="lk" type="text" inputmode="url" placeholder="https://www.youtube.com/watch?v=..." aria-label="Link do vídeo do YouTube" autocomplete="off"><button class="pri" id="tr">Transcrever</button></form>
    <div class="opts">
      <label class="sw"><input type="checkbox" id="o-r" checked><i></i>Resumo automático</label>
      <label class="sw"><input type="checkbox" id="o-f"><i></i>Identificar falantes</label>
      <label class="sw"><input type="checkbox" id="o-l" checked><i></i>Limpar hesitações</label>
      <select id="o-i" aria-label="Idioma do áudio"><option value="">Idioma: automático</option><option value="português">Português</option><option value="inglês">Inglês</option><option value="espanhol">Espanhol</option><option value="francês">Francês</option><option value="alemão">Alemão</option><option value="italiano">Italiano</option></select>
    </div>
    ${RECAPTCHA||!configurado?'':'<div class="note">Falta configurar o App Check (chave do reCAPTCHA em firebase-config.js). Sem isso o Firebase bloqueia a IA.</div>'}
  </div>
  <div class="hh"><h2>Suas transcrições</h2><input id="bq" type="search" placeholder="Buscar" aria-label="Buscar nas transcrições"></div>
  <div id="ls"></div></section>`;
  $('#f').onsubmit=e=>{e.preventDefault();iniciar($('#lk').value)};
  $('#bq').oninput=()=>lista(false);
  lista(true);
}
const st=d=>d.status==='processando'&&!ativos.has(d.id)?'parou':d.status==='concluido'?'ok':d.status==='erro'?'erro':'run';
const prog=d=>d.total?Math.min(1,(d.ate||0)/d.total):null;
function lista(anim){
  const el=$('#ls');if(!el)return;
  const q=($('#bq')?.value||'').toLowerCase(),L=Object.values(D).filter(d=>!q||(d.titulo+' '+(d.canal||'')).toLowerCase().includes(q));
  if(!S.ok){el.innerHTML='<p class="vazio">Carregando…</p>';return}
  if(!L.length){el.innerHTML=Object.keys(D).length?'<p class="vazio">Nada encontrado para essa busca.</p>':'<div class="vazio"><b>Nenhuma transcrição ainda.</b>Cole um link acima para começar.</div>';return}
  el.className=anim?'anim':'';
  el.innerHTML=L.map((d,i)=>{const s=st(d),p=prog(d),rot={run:p!=null?`Transcrevendo ${Math.round(p*100)}%`:'Transcrevendo',parou:'Interrompida',erro:'Com erro',ok:'Concluída'}[s];
    return `<a class="row" href="#/t/${d.id}" style="--i:${Math.min(i,8)}"><div class="ct"><img loading="lazy" src="https://i.ytimg.com/vi/${esc(d.vid)}/mqdefault.jpg" alt=""></div><div><h3>${esc(d.titulo)}</h3><small>${esc(d.canal||'')}</small></div><div class="rt"><span class="st ${s==='ok'?'':s}">${rot}</span><span>${dataBr(d.criadoEm)}</span></div></a>`}).join('')}

/* ---------- criar transcrição ---------- */
async function iniciar(url){
  const id=ytId(url);if(!id)return toast('Cole um link válido do YouTube.');
  const opts={resumo:$('#o-r').checked,falantes:$('#o-f').checked,limpo:$('#o-l').checked,idioma:$('#o-i').value};
  const ref=doc(collection(db,'usuarios',U.uid,'transcricoes'));
  await setDoc(ref,{vid:id,url:'https://www.youtube.com/watch?v='+id,titulo:'YouTube '+id,canal:'',status:'processando',ate:0,total:0,texto:'',resumo:'',opts,criadoEm:Date.now(),atualizadoEm:Date.now()});
  location.hash='#/t/'+ref.id;
  roda(ref.id);
}
const upd=(id,o)=>setDoc(doc(db,'usuarios',U.uid,'transcricoes',id),{...o,atualizadoEm:Date.now()},{merge:true});
function setMsg(id,t){S.msg[id]=t;if(S.id===id){const e=$('#stx');if(e)e.textContent=t}}

async function meta(vid){try{const r=await fetch('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+vid));if(!r.ok)return null;const j=await r.json();return{titulo:j.title,canal:j.author_name}}catch(e){return null}}
let ytP=null;
const ytApi=()=>ytP||(ytP=new Promise(res=>{if(window.YT&&YT.Player)return res();const s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';window.onYouTubeIframeAPIReady=res;s.onerror=()=>res();document.head.appendChild(s);setTimeout(res,6000)}));
async function duracao(vid){
  await ytApi();if(!(window.YT&&YT.Player))return 0;
  return new Promise(res=>{const box=document.createElement('div');box.style.cssText='position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden';const el=document.createElement('div');box.appendChild(el);document.body.appendChild(box);let p,feito=false;
    const fim=n=>{if(feito)return;feito=true;try{p&&p.destroy()}catch(e){}box.remove();res(n)};setTimeout(()=>fim(0),8000);
    p=new YT.Player(el,{videoId:vid,events:{onReady:e=>{const d=e.target.getDuration();if(d>0)fim(Math.round(d));else{try{e.target.mute();e.target.playVideo()}catch(x){}}},onStateChange:e=>{const d=e.target.getDuration();if(d>0)fim(Math.round(d))},onError:()=>fim(0)}})})}

/* ---------- IA: transcrição ---------- */
const SYS_T=`Você é um transcritor profissional de áudio, extremamente preciso. Você receberá um vídeo do YouTube (ou um trecho dele) e deve transcrever TODA a fala.
Regras:
1. Transcreva fielmente, palavra por palavra, no idioma original do áudio. Nunca resuma, traduza, omita trechos nem invente palavras.
2. Use pontuação, maiúsculas e acentuação corretas. Cuide de nomes próprios, termos técnicos e números.
3. Organize em parágrafos curtos (cerca de 20 a 40 segundos de fala cada).
4. Comece CADA parágrafo com o tempo de início entre colchetes, no formato [m:ss] (ou [h:mm:ss] depois de uma hora), seguido de um espaço e do texto. Os tempos devem ser precisos e crescentes.
5. Ignore trechos sem fala (só música ou silêncio). Use [inaudível] para trechos incompreensíveis.
6. Responda APENAS com a transcrição: sem introdução, comentários, títulos ou markdown.
7. Se o trecho pedido estiver depois do fim do vídeo ou não tiver nenhuma fala, responda exatamente: [FIM]`;
const pedido=(o,ini,fim,meta)=>[
  meta?'Transcreva a fala deste trecho do vídeo. O trecho enviado começa em [0:00]: use tempos relativos ao início do trecho.':`Transcreva a fala do vídeo somente do tempo ${fmt(ini)} até ${fmt(fim)}. Use os tempos reais do vídeo.`,
  o.idioma?`O áudio está em ${o.idioma}.`:'',
  o.falantes?'Identifique os falantes ("Falante 1:", "Falante 2:"...) e comece um novo parágrafo com tempo a cada troca de falante.':'Não é necessário identificar falantes.',
  o.limpo?'Remova hesitações e repetições sem significado (como "é...", "hum", "né" em excesso) sem alterar o sentido.':'Mantenha a fala literal, incluindo hesitações.'
].filter(Boolean).join('\n');

async function gera(parts,sys,modelos,cfgG,msg){
  let ultimo;
  for(const nm of modelos){
    for(let t=0;t<4;t++){
      try{const m=getGenerativeModel(ai,{model:nm,systemInstruction:sys,generationConfig:cfgG});const r=await m.generateContent(parts);return r.response.text()}
      catch(e){ultimo=e;console.error('Gemini',nm,e);const s=String(e&&e.message||e);
        if(/429|quota|RESOURCE_EXHAUSTED|rate/i.test(s)&&t<3){for(let k=20*(t+1);k>0;k--){msg&&msg(`Limite do Gemini atingido. Retomando em ${k}s…`);await espera(1000)}continue}
        break}}}
  throw ultimo}

function parse(out,off){
  const L=[];let cur=null;
  for(const raw of String(out).replace(/\*\*|^```\w*|```$/gm,'').split(/\n+/)){const s=raw.trim();if(!s||/^\[FIM\]$/i.test(s))continue;
    const m=s.match(/^\[(?:(\d+):)?(\d{1,2}):(\d{2})\]\s*(.*)$/);
    if(m){cur={t:(+m[1]||0)*3600+ +m[2]*60+ +m[3],x:m[4]};L.push(cur)}
    else if(cur)cur.x+=' '+s;else{cur={t:0,x:s};L.push(cur)}}
  if(L.length&&off>0&&L[0].t<off-30)L.forEach(l=>l.t+=off);   // tempos relativos ao trecho -> absolutos
  return L.filter(l=>l.x)}

async function trecho(vid,ini,fim,o,msg){
  const uri='https://www.youtube.com/watch?v='+vid,cg={temperature:.1,maxOutputTokens:32768};
  const mk=m=>[{fileData:{mimeType:'video/mp4',fileUri:uri},...(m?{videoMetadata:{startOffset:ini+'s',endOffset:fim+'s'}}:{})},{text:pedido(o,ini,fim,m)}];
  let out;
  try{out=await gera(mk(metaOk),SYS_T,MODELOS_T,cg,msg)}
  catch(e){const s=String(e&&e.message||e);
    if(metaOk&&/400|INVALID|metadata|offset|Unknown name/i.test(s)&&!/429|quota|App Check|PERMISSION|403/i.test(s)){metaOk=false;out=await gera(mk(false),SYS_T,MODELOS_T,cg,msg)}else throw e}
  return parse(out,metaOk?ini:0)}

function humano(e){const s=String(e&&e.message||e);let m;
  if(/App Check|appcheck/i.test(s))m='O Firebase bloqueou a IA porque o App Check não está configurado. Siga o passo do reCAPTCHA.';
  else if(/genai config|404.*config/i.test(s))m='A IA ainda não foi ativada no Firebase (Firebase AI Logic > Gemini Developer API).';
  else if(/429|quota|RESOURCE_EXHAUSTED/i.test(s))m='Limite gratuito do Gemini atingido. Tente de novo mais tarde.';
  else if(/not found|404|no longer available/i.test(s))m='O modelo de IA configurado não está disponível. Atualize os nomes em MODELOS_T no app.js.';
  else if(/unavailable|private|inaccessible|cannot access|could not|failed to (fetch|process)|permission/i.test(s))m='Não foi possível acessar este vídeo. Ele precisa ser público ou não listado.';
  else m='Não foi possível concluir a transcrição.';
  return DBG?m+' ['+s.slice(0,300)+']':m}

async function roda(id){
  if(ativos.has(id))return;ativos.add(id);
  const d0=D[id]||{};let texto=d0.texto||'',ini=d0.ate||0,total=d0.total||0;const msg=t=>setMsg(id,t);
  try{
    await upd(id,{status:'processando',erro:''});
    if(!d0.canal){const m=await meta(d0.vid);if(m)await upd(id,m)}
    if(!total){msg('Lendo informações do vídeo…');total=await duracao(d0.vid);if(total)await upd(id,{total})}
    let acabou=false;
    for(let n=0;n<MAXP&&!acabou;n++){
      if(total&&ini>=total-3)break;
      const fim=ini+SEG;msg(`Ouvindo de ${fmt(ini)} até ${fmt(total?Math.min(fim,total):fim)}…`);
      const L=await trecho(d0.vid,ini,fim,d0.opts||{},msg);
      if(!L.length){if(!total)break;ini=fim;await upd(id,{ate:Math.min(ini,total)});continue}
      texto+=(texto?'\n\n':'')+L.map(l=>`[${fmt(l.t)}] ${l.x}`).join('\n\n');
      if(texto.length>900000){await upd(id,{texto,ate:fim,status:'erro',erro:'limite',msg:'A transcrição ficou grande demais para um único registro.'});throw new Error('Texto muito grande')}
      if(!total&&L[L.length-1].t<fim-120)acabou=true;
      ini=total?Math.min(fim,total):fim;
      await upd(id,{texto,ate:ini});
    }
    await upd(id,{status:'concluido',ate:total||ini,erro:''});setMsg(id,'');
    ativos.delete(id);if(S.id===id)detalhe(false);
    if(d0.opts?.resumo&&texto)resumir(id);
  }catch(e){
    console.error(e);const h=humano(e);setMsg(id,h);
    await upd(id,{status:'erro',erro:String(e&&e.message||e).slice(0,500)}).catch(()=>{});
  }finally{ativos.delete(id);if(S.id===id)detalhe(false)}
}

/* ---------- IA: resumo ---------- */
const SYS_R=`Você resume transcrições de vídeos para ajudar alguém a conversar sobre o vídeo depois. Escreva em português do Brasil, de forma clara e direta, fiel ao conteúdo (não invente nada). Use exatamente esta estrutura:
## Em uma frase
(uma frase)
## Resumo
(um parágrafo curto de 3 a 5 frases)
## Tópicos principais
- **[m:ss] Título curto:** explicação em 1 ou 2 frases
(de 6 a 12 tópicos, em ordem cronológica, usando os tempos da transcrição)
## Para comentar sobre o vídeo
- (de 4 a 6 pontos ou frases prontas para a pessoa falar do vídeo: ideias centrais, dados marcantes, opiniões, perguntas para discussão)
## Palavras-chave
(de 5 a 10 palavras separadas por vírgula)
Não escreva nada fora dessa estrutura e não use emojis.`;
async function resumir(id){
  const d=D[id];if(!d||!d.texto)return toast('Ainda não há texto para resumir.');
  if(S.resumindo.has(id))return;S.resumindo.add(id);if(S.id===id)detalhe(false);
  try{const out=await gera([{text:`Título do vídeo: ${d.titulo}\n\nTranscrição:\n${d.texto}`}],SYS_R,MODELOS_R,{temperature:.3,maxOutputTokens:8192});
    await upd(id,{resumo:out.trim()});if(S.id===id&&S.tab!=='r'){S.tab='r'}}
  catch(e){console.error(e);toast(humano(e).slice(0,140))}
  finally{S.resumindo.delete(id);if(S.id===id)detalhe(false)}}

/* ---------- detalhe ---------- */
const parseTx=t=>(t||'').split(/\n\n+/).map(b=>{const m=b.match(/^\[(?:(\d+):)?(\d{1,2}):(\d{2})\]\s*([\s\S]*)$/);return m?{t:(+m[1]||0)*3600+ +m[2]*60+ +m[3],x:m[4]}:{t:0,x:b}}).filter(p=>p.x);
function md(s,vid){let h='',ul=false;const fe=()=>{if(ul){h+='</ul>';ul=false}};
  const inl=t=>esc(t).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\[(?:(\d+):)?(\d{1,2}):(\d{2})\]/g,(m,a,b,c)=>`<a class="ts" href="https://youtu.be/${esc(vid)}?t=${(+a||0)*3600+ +b*60+ +c}" target="_blank" rel="noopener">${m.slice(1,-1)}</a>`);
  for(const l of String(s).split('\n')){const t=l.trim();if(!t){fe();continue}
    if(/^##\s+/.test(t)){fe();h+=`<h3>${inl(t.replace(/^##\s+/,''))}</h3>`}
    else if(/^[-*]\s+/.test(t)){if(!ul){h+='<ul>';ul=true}h+=`<li>${inl(t.replace(/^[-*]\s+/,''))}</li>`}
    else{fe();h+=`<p>${inl(t)}</p>`}}
  fe();return h}
const txtPlano=(d,tempos)=>parseTx(d.texto).map(p=>(tempos?`[${fmt(p.t)}] `:'')+p.x).join('\n\n');
const resPlano=s=>String(s||'').replace(/\*\*/g,'').replace(/^##\s+/gm,'').replace(/^[-*]\s+/gm,'- ');

function detalhe(anim){
  const d=D[S.id];if(!d){v.innerHTML=`<section class="${anim?'':'sem'}"><a class="back" href="#/">Voltar</a><p class="vazio">${S.ok?'<b>Transcrição não encontrada.</b>Ela pode ter sido excluída.':'Carregando…'}</p></section>`;return}
  const s=st(d),p=prog(d),run=s==='run',ps=parseTx(d.texto),rz=S.resumindo.has(d.id);
  const bloco=s==='ok'?'':`<div class="prog ${run?'':'idle'}"><svg class="mark" viewBox="0 0 120 60" aria-hidden="true"><path class="tr" d="${INF}"/><path class="pg ${run&&p==null?'ind':''}" pathLength="1" d="${INF}" style="stroke-dashoffset:${run&&p==null?1:1-(p||0)}"/></svg><div><b>${run?(p==null?'Transcrevendo…':Math.round(p*100)+'%'):s==='parou'?'Transcrição interrompida':'Algo deu errado'}</b><p id="stx">${esc(S.msg[d.id]||'')}</p>${run?'':`<button class="pri sm" id="cont">${d.ate?'Continuar de '+fmt(d.ate):'Tentar de novo'}</button>`}</div></div>`;
  const aba=S.tab==='t'?
    (ps.length?`<div class="tx ${S.tempos?'':'nt'}">${ps.map(x=>`<div class="p"><a class="t" href="https://youtu.be/${esc(d.vid)}?t=${x.t}" target="_blank" rel="noopener">${fmt(x.t)}</a><span>${esc(x.x)}</span></div>`).join('')}</div>`:(run?'<div class="sk"><i></i><i></i><i></i><i></i><i></i><i></i></div>':'<p class="vazio">Nenhum texto ainda.</p>')):
    (rz?'<div class="sk"><i></i><i></i><i></i><i></i><i></i><i></i></div>':d.resumo?`<div class="rs">${md(d.resumo,d.vid)}</div>`:`<div class="vazio"><b>Resumo em tópicos</b>${ps.length?'Gere um resumo com tópicos, tempos e pontos para comentar sobre o vídeo.<br><button class="pri sm" id="gr2">Gerar resumo</button>':'O resumo fica disponível depois da transcrição.'}</div>`);
  v.innerHTML=`<section class="${anim?'':'sem'}">
   <a class="back" href="#/">Voltar</a>
   <div class="vh"><img src="https://i.ytimg.com/vi/${esc(d.vid)}/hqdefault.jpg" alt=""><div><h1 class="ti" id="ren" title="Clique para renomear">${esc(d.titulo)}</h1><div class="meta">${d.canal?`<span>${esc(d.canal)}</span>`:''}${d.total?`<span>${fmt(d.total)}</span>`:''}<span>${dataBr(d.criadoEm)}</span><a href="${esc(d.url)}" target="_blank" rel="noopener">Abrir no YouTube</a></div></div></div>
   ${bloco}
   <div class="tools"><div class="tabs" style="--tab:${S.tab==='t'?0:1}"><button data-tab="t" class="${S.tab==='t'?'on':''}">Transcrição</button><button data-tab="r" class="${S.tab==='r'?'on':''}">Resumo</button><i></i></div>
   <div class="acts">${S.tab==='t'?`<label class="sw"><input type="checkbox" id="tp" ${S.tempos?'checked':''}><i></i>Tempos</label><button class="gh" id="cp">Copiar texto</button>`:`<button class="gh" id="cr">Copiar resumo</button><button class="gh" id="gr" ${rz||!ps.length?'disabled':''}>${d.resumo?'Gerar de novo':'Gerar resumo'}</button>`}<button class="gh" id="pf">Baixar PDF</button><button class="gh rm" id="ex">Excluir</button></div></div>
   ${aba}</section>`;
}
v.addEventListener('click',e=>{
  const t=e.target,d=D[S.id],b=id=>t.closest('#'+id);
  const tb=t.closest('[data-tab]');if(tb){S.tab=tb.dataset.tab;return detalhe(false)}
  if(!d)return;
  if(b('cp'))return copia(txtPlano(d,S.tempos));
  if(b('cr'))return d.resumo?copia(resPlano(d.resumo)):toast('Ainda não há resumo.');
  if(b('gr')||b('gr2'))return resumir(d.id);
  if(b('cont'))return roda(d.id);
  if(b('pf'))return pdf(d);
  if(b('ren')){const n=prompt('Novo nome da transcrição:',d.titulo);if(n&&n.trim())upd(d.id,{titulo:n.trim().slice(0,200)});return}
  if(b('ex')){if(confirm('Excluir esta transcrição? Essa ação não pode ser desfeita.')){deleteDoc(doc(db,'usuarios',U.uid,'transcricoes',d.id));location.hash='#/'}}
});
v.addEventListener('change',e=>{if(e.target.id==='tp'){S.tempos=e.target.checked;detalhe(false)}});

/* ---------- PDF ---------- */
function imprime(d){
  const w=window.open('','_blank');if(!w)return toast('Libere os pop-ups para gerar o PDF.');
  const corpo=parseTx(d.texto).map(p=>`<p><b>[${fmt(p.t)}]</b> ${esc(p.x)}</p>`).join('');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(d.titulo)}</title><style>body{font:15px/1.65 Georgia,serif;max-width:720px;margin:40px auto;padding:0 22px;color:#222}h1{font-size:26px;border-bottom:3px solid #c15f3c;padding-bottom:10px}h2,h3{color:#c15f3c}p{margin:0 0 12px}b{color:#c15f3c;font:600 12px sans-serif}small{color:#777}ul{padding-left:20px}</style><h1>${esc(d.titulo)}</h1><small>${esc(d.canal||'')} - ${esc(d.url)}</small>${d.resumo?'<h2>Resumo</h2>'+md(d.resumo,d.vid):''}<h2>Transcrição</h2>${corpo}`);
  w.document.close();setTimeout(()=>w.print(),500)}
async function pdf(d){
  const todo=[d.titulo,d.canal,d.resumo,d.texto].join(' ');
  if(/[^\u0000-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u2022]/.test(todo))return imprime(d);
  try{await carrega(JSPDF)}catch(e){return imprime(d)}
  const {jsPDF}=window.jspdf,p=new jsPDF({unit:'pt',format:'a4'}),W=595,H=842,M=56,CW=W-2*M;let y=M+6;
  const L=s=>String(s||'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/\u2026/g,'...').replace(/\u2022/g,'-').replace(/\u00a0/g,' ');
  const txt=(s,sz,es,cor,lh,gap=0,x=M)=>{p.setFont('helvetica',es);p.setFontSize(sz);p.setTextColor(...cor);for(const ln of p.splitTextToSize(L(s),CW-(x-M))){if(y+lh>H-M){p.addPage();y=M}p.text(ln,x,y);y+=lh}y+=gap};
  const INK=[34,33,31],OR=[193,95,60],GR=[130,127,118];
  p.setFillColor(...OR);p.rect(M,M-18,44,3,'F');
  txt(d.titulo,20,'bold',INK,26,6);
  txt([d.canal,d.total?fmt(d.total):'',dataBr(d.criadoEm)].filter(Boolean).join('   |   '),9.5,'normal',GR,14);
  txt(d.url,9,'normal',GR,13,18);
  if(d.resumo){txt('Resumo',14,'bold',OR,20,4);
    for(const l of String(d.resumo).split('\n')){const t=l.trim();if(!t)continue;
      if(/^##\s+/.test(t))txt(t.replace(/^##\s+/,''),11.5,'bold',INK,17,2);
      else if(/^[-*]\s+/.test(t))txt('- '+t.replace(/^[-*]\s+/,'').replace(/\*\*/g,''),10.5,'normal',INK,15,3,M+8);
      else txt(t.replace(/\*\*/g,''),10.5,'normal',INK,15,5)}
    y+=12}
  txt('Transcrição',14,'bold',OR,20,6);
  for(const x of parseTx(d.texto))txt(`[${fmt(x.t)}]  ${x.x}`,10.5,'normal',INK,15,8);
  const n=p.getNumberOfPages();for(let i=1;i<=n;i++){p.setPage(i);p.setFontSize(8.5);p.setTextColor(...GR);p.text('InfinityTranscribe',M,H-28);p.text(`${i} / ${n}`,W-M,H-28,{align:'right'})}
  p.save((d.titulo||'transcricao').replace(/[^\w\u00c0-\u00ff -]+/g,'').trim().slice(0,60).replace(/\s+/g,'-')+'.pdf');
}
