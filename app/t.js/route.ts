// The website snippet: <script src="https://portal.digitalryze.com/t.js" data-c="<key>" async></script>
// Remembers where the visitor first came from (Google Ads click, Facebook, organic Google, another
// site, direct), then sends every form they submit on the site to the client's lead address.
// Skips password and card fields. Says hello once a day so Lead sources can show it's installed.
export const dynamic = "force-static";

const SCRIPT = `(function(){
  var s=document.currentScript||document.querySelector('script[data-c][src*="/t.js"]');if(!s)return;
  var key=s.getAttribute("data-c");if(!key)return;
  var base=s.src.replace(/\\/t\\.js.*$/,"");var url=base+"/api/leads/in/"+encodeURIComponent(key);
  var K="ryzeiq_attr",P=["utm_source","utm_medium","utm_campaign","utm_term","utm_content","gclid","gbraid","wbraid","fbclid","msclkid"];
  function get(){try{return JSON.parse(localStorage.getItem(K)||"null")}catch(e){return null}}
  function put(v){try{localStorage.setItem(K,JSON.stringify(v))}catch(e){}}
  var q=new URLSearchParams(location.search),now={},has=false;
  P.forEach(function(p){var v=q.get(p);if(v){now[p]=v;has=true}});
  var ref=document.referrer||"",refHost="";try{refHost=ref?new URL(ref).hostname:""}catch(e){}
  var a=get();
  // A new ad click or campaign link wins; otherwise keep the first visit (30 days).
  if(has||!a||(Date.now()-(a.at||0))>2592e6){if(has||refHost!==location.hostname){now.referrer=refHost!==location.hostname?ref:"";now.landing=location.href.slice(0,300);now.at=Date.now();a=now;put(a)}}
  a=a||{};
  function send(o){var b=JSON.stringify(o);try{if(navigator.sendBeacon&&navigator.sendBeacon(url,new Blob([b],{type:"text/plain"})))return}catch(e){}
    try{fetch(url,{method:"POST",body:b,headers:{"Content-Type":"text/plain"},keepalive:true,mode:"cors"})}catch(e){}}
  try{var d=new Date().toDateString();if(localStorage.getItem("ryzeiq_ping")!==d){localStorage.setItem("ryzeiq_ping",d);send({t:"ping",url:location.href})}}catch(e){send({t:"ping",url:location.href})}
  var SKIP=/pass|card|cvv|cvc|ssn|iban|account.?number|routing/i,last=0;
  function grab(form){
    var f={},n=0;
    for(var i=0;i<form.elements.length&&n<40;i++){var el=form.elements[i];
      if(!el.name&&!el.id)continue;var t=(el.type||"").toLowerCase();
      if(t==="password"||t==="file"||t==="submit"||t==="button"||t==="hidden"&&/nonce|token|captcha/i.test(el.name))continue;
      if((t==="checkbox"||t==="radio")&&!el.checked)continue;
      var k=el.name||el.id;if(SKIP.test(k)||SKIP.test(el.autocomplete||""))continue;
      var label="";if(el.labels&&el.labels[0])label=el.labels[0].innerText.trim();
      var key2=(label&&label.length<40&&!/^[\\[\\]\\w-]+$/.test(k)?label:k)||label;
      var v=el.value;if(v==null||String(v).trim()==="")continue;
      f[key2.slice(0,60)]=f[key2.slice(0,60)]?f[key2.slice(0,60)]+", "+String(v).slice(0,1000):String(v).slice(0,1000);n++}
    return f}
  function onSubmit(e){var form=e.target;if(!form||form.tagName!=="FORM")return;
    if(form.getAttribute("data-ryzeiq")==="off")return;
    var f=grab(form);if(!Object.keys(f).length)return;
    var sig=JSON.stringify(f);if(sig===last)return;last=sig;
    send({t:"form",fields:f,attr:a,url:location.href.slice(0,500),landing:a.landing||""})}
  document.addEventListener("submit",onSubmit,true);
})();`;

export function GET() {
  return new Response(SCRIPT, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } });
}
