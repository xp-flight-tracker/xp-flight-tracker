/* XP Flight Tracker · Charts & Briefing workspace
 * Adds a compact chart cockpit, worldwide airport search, runway context,
 * live METAR/TAF refresh, SimBrief route briefing and honest source coverage.
 * Airport/runway data: OurAirports. Weather: Datamask Aviation / NOAA-NWS.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeText = (value, fallback='—') => (value == null || value === '' ? fallback : String(value));
  const AIRPORTS_URLS = ['https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv','https://cdn.jsdelivr.net/gh/davidmegginson/ourairports-data@main/airports.csv','https://ourairports.com/data/airports.csv','https://davidmegginson.github.io/ourairports-data/airports.csv'];
  const RUNWAYS_URLS = ['https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/runways.csv','https://cdn.jsdelivr.net/gh/davidmegginson/ourairports-data@main/runways.csv','https://ourairports.com/data/runways.csv','https://davidmegginson.github.io/ourairports-data/runways.csv'];
  async function fetchCsv(urls, cache='force-cache') { let lastError=null; for (const url of urls) { try { const response=await fetch(url,{cache}); if(!response.ok)throw new Error('HTTP '+response.status); return await response.text(); } catch(error) { lastError=error; } } throw new Error('OurAirports feed unavailable: '+(lastError&&lastError.message||'network error')); }
  const WEATHER_BASE = 'https://datamask.org/api/v1';
  const FAA_NOTAM_URL = 'https://notams.aim.faa.gov/notamSearch/';
  const FAA_DTPP_URL = 'https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/search/';
  // FAA d-TPP uses 28-day cycles effective at 0901Z. Anchor verified against cycle 2701 (21 Jan 2027).
  function faaCycleCode(now=Date.now()) {
    const cycleMs=28*24*60*60*1000;
    const anchorUtc=Date.UTC(2027,0,21,9,1,0);
    const index=Math.floor((now-anchorUtc)/cycleMs);
    const yearShift=Math.floor(index/13);
    const year=2027+yearShift;
    const cycle=index-yearShift*13+1;
    return String(year%100).padStart(2,'0')+String(cycle).padStart(2,'0');
  }
  function faaAirportUrl(icao) {
    const code=String(icao||'').trim().toUpperCase();
    if(!/^[A-Z0-9]{4}$/.test(code))return FAA_DTPP_URL;
    return FAA_DTPP_URL+'results/?cycle='+faaCycleCode()+'&ident='+encodeURIComponent(code);
  }
  const CHARTFOX_URL = 'https://chartfox.org/';
  const CAI_RUSSIA_INDEX_URL = 'https://www.caica.ru/ProcedureList/book/eng/index.html';
  let STATIC_CHARTS_INDEX=[];
  let CHART_PROVIDER_STATUS=[];
  let staticChartsIndexPromise=null;
  async function loadStaticChartsIndex(){
    if(STATIC_CHARTS_INDEX.length)return STATIC_CHARTS_INDEX;
    if(staticChartsIndexPromise)return staticChartsIndexPromise;
    staticChartsIndexPromise=fetch('./data/charts-index.json',{cache:'force-cache'}).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.json();}).then(data=>{
      if(!data||data.schemaVersion!==1||!Array.isArray(data.airports))throw new Error('Invalid charts-index schema');
      const categoryAliases={airport:'aerodrome',ground:'taxi',aerodrome:'aerodrome',taxi:'taxi',sid:'sid',star:'star',approach:'approach'};
      STATIC_CHARTS_INDEX=data.airports.filter(a=>a&&/^[A-Z0-9]{4}$/.test(String(a.icao||''))&&Array.isArray(a.charts)).map(a=>({...a,charts:a.charts.map(c=>({...c,type:categoryAliases[String(c.type||'').toLowerCase()]||'approach'}))}));
      CHART_PROVIDER_STATUS=Array.isArray(data.providers)?data.providers:[];
      return STATIC_CHARTS_INDEX;
    }).catch(error=>{console.warn('[XPFT charts] charts-index unavailable:',error);return STATIC_CHARTS_INDEX;}).finally(()=>{staticChartsIndexPromise=null;});
    return staticChartsIndexPromise;
  }  const COUNTRY_NAMES = {RU:'Россия',US:'США',GB:'Великобритания',DE:'Германия',FR:'Франция',ES:'Испания',IT:'Италия',NL:'Нидерланды',BE:'Бельгия',CH:'Швейцария',AT:'Австрия',TR:'Турция',AE:'ОАЭ',TH:'Таиланд',JP:'Япония',CN:'Китай',IN:'Индия',CA:'Канада',AU:'Австралия',NZ:'Новая Зеландия',BR:'Бразилия',MX:'Мексика',ZA:'ЮАР',SG:'Сингапур',HK:'Гонконг',QA:'Катар',SA:'Саудовская Аравия',EG:'Египет',GR:'Греция',PL:'Польша',CZ:'Чехия',SE:'Швеция',NO:'Норвегия',FI:'Финляндия',DK:'Дания',IE:'Ирландия',PT:'Португалия',KR:'Южная Корея'};
  const TYPE_NAMES = {large_airport:'Крупный аэропорт',medium_airport:'Средний аэропорт',small_airport:'Малый аэродром',heliport:'Вертодром',seaplane_base:'Гидроаэродром',balloonport:'Аэростатная площадка'};
  const AIRPORT_ALIASES = {
    UUEE:['шереметьево','москва шереметьево'],UUDD:['домодедово','москва домодедово'],UUWW:['внуково','москва внуково'],ULLI:['пулково','санкт-петербург','петербург'],
    USSS:['кольцово','екатеринбург','колцово'],UNNT:['толмачево','новосибирск'],USTR:['рощино','тюмень'],USPP:['большое савино','пермь'],UWUU:['уфа','уфа аэропорт'],
    USCC:['баландино','челябинск'],UHWW:['владивосток','кневичи'],UHHH:['хабаровск','новый хабаровск'],URSS:['сочи аэропорт','сочи'],URKK:['краснодар аэропорт','краснодар'],
    URMM:['минеральные воды','минводы'],URML:['махачкала','уйташ'],EFHK:['хельсинки','вантаа'],KJFK:['нью-йорк','нью йорк','кеннеди'],KLAX:['лос-анджелес'],
    EGLL:['лондон хитроу','хитроу'],LFPG:['париж шарль де голль','шарль де голль'],EDDF:['франкфурт'],OMDB:['дубай','дубай интернешнл'],VTSP:['пхукет']
  };
  // Offline safety net: exact ICAO lookup remains usable if external CSV feeds are blocked.
  const AIRPORT_FALLBACKS = [
    ['UUEE','Шереметьево','Москва','RU'],['UUDD','Домодедово','Москва','RU'],['UUWW','Внуково','Москва','RU'],
    ['ULLI','Пулково','Санкт-Петербург','RU'],['USSS','Кольцово','Екатеринбург','RU'],['UNNT','Толмачёво','Новосибирск','RU'],
    ['USTR','Рощино','Тюмень','RU'],['USPP','Большое Савино','Пермь','RU'],['UWUU','Уфа','Уфа','RU'],
    ['USCC','Баландино','Челябинск','RU'],['UHWW','Владивосток','Владивосток','RU'],['URSS','Сочи','Сочи','RU'],
    ['EFHK','Helsinki-Vantaa','Хельсинки','FI'],['KJFK','John F. Kennedy International','New York','US'],
    ['KLAX','Los Angeles International','Los Angeles','US'],['EGLL','Heathrow','London','GB'],
    ['LFPG','Charles de Gaulle','Paris','FR'],['EDDF','Frankfurt Airport','Frankfurt','DE'],
    ['OMDB','Dubai International','Dubai','AE'],['VTSP','Phuket International','Phuket','TH'],
    ['RJTT','Tokyo Haneda','Tokyo','JP'],['YSSY','Sydney Kingsford Smith','Sydney','AU']
  ].map(([icao,name,city,country])=>({icao,icaoCode:icao,ident:icao,name,city,country,countryName:COUNTRY_NAMES[country]||country,type:'large_airport',names:[name.toLowerCase(),city.toLowerCase()],charts:[],catalog:true,offlineFallback:true}));
  let airportIndex = null;
  let airportIndexPromise = null;
  let runwayIndex = null;
  let runwayIndexPromise = null;
  let selectedAirport = null;
  let liveNetworkUnsubscribe = null;
  let briefingRequestId = 0;
  let selectedWeather = null;
  let weatherTimer = null;
  let searchTimer = null;
  let searchRequestId = 0;
  let routeRefreshTimer = null;
  let selectedChart = null;
  let chartFilter = 'all';
  let lastBriefKey = '';

  function csvRow(line) {
    if (typeof window.xpftCsvRow === 'function') return window.xpftCsvRow(line);
    const out=[]; let v='', quoted=false;
    for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){v+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){out.push(v);v='';}else v+=c;}
    out.push(v); return out;
  }
  async function loadAirportIndex() {
    if (airportIndex) return airportIndex;
    if (airportIndexPromise) return airportIndexPromise;
    airportIndexPromise = fetchCsv(AIRPORTS_URLS, 'force-cache').then((csv) => {
      const lines=csv.split(/\r?\n/), headers=csvRow(lines.shift()).map(x=>x.trim()), idx=Object.fromEntries(headers.map((h,i)=>[h,i]));
      const val=(row,key)=>(row[idx[key]]||'').trim(); const rows=[];
      for(const line of lines){
        if(!line)continue;
        const row=csvRow(line),type=val(row,'type');
        if(type==='closed_airport'||!['large_airport','medium_airport','small_airport','heliport','seaplane_base','balloonport'].includes(type))continue;
        const ident=val(row,'ident').toUpperCase(),icao=val(row,'icao_code').toUpperCase(),name=val(row,'name');
        if(!name||(!ident&&!icao))continue;
        rows.push({icao:icao||ident,ident,icaoCode:icao,iata:val(row,'iata_code').toUpperCase(),localCode:val(row,'local_code').toUpperCase(),gpsCode:val(row,'gps_code').toUpperCase(),name,city:val(row,'municipality'),country:val(row,'iso_country'),countryName:COUNTRY_NAMES[val(row,'iso_country')]||val(row,'iso_country'),type,latitude:Number(val(row,'latitude_deg')),longitude:Number(val(row,'longitude_deg')),elevation:Number(val(row,'elevation_ft')),keywords:val(row,'keywords').toLowerCase(),names:[name.toLowerCase(),val(row,'municipality').toLowerCase(),val(row,'keywords').toLowerCase()].filter(Boolean),charts:[],catalog:true});
      }
      if(!rows.length)throw new Error('Мировой каталог вернул пустой список аэропортов');
      airportIndex=rows;return rows;
    }).finally(()=>{airportIndexPromise=null;});
    return airportIndexPromise;
  }
  function airportCode(a) { return String((a && (a.icaoCode || (a.icao && a.icao.length===4 ? a.icao : '') || a.ident || a.icao)) || '').toUpperCase(); }
  function weatherAirportCode(a) { const code=String(a&&(a.icaoCode||(!a.catalog?a.icao:''))||'').toUpperCase();return /^[A-Z]{4}$/.test(code)?code:''; }
  function airportMatches(a,q) {
    const fields=[a.icao,a.icaoCode,a.ident,a.iata,a.localCode,a.gpsCode,a.name,a.city,a.country,a.countryName,a.keywords,...(Array.isArray(a.names)?a.names:[])].filter(Boolean).map(x=>String(x).toLowerCase());
    return fields.some(x=>x===q) || fields.some(x=>x.includes(q));
  }
  async function searchAirports(query, forceSelect) {
    const input=$('xpftAirportSearch'), results=$('xpftAirportResults'), chartArea=$('xpftAirportChartArea');
    const q=String(query == null ? (input && input.value || '') : query).trim().toLowerCase();
    if(!results)return;
    const requestId=++searchRequestId;
    if(q.length<2){results.innerHTML='<div class="chartsEmpty">Введи минимум 2 символа: ICAO или название аэропорта.</div>';return;}
    results.innerHTML='<div class="chartsEmpty">Ищу аэропорт…</div>';
    try {
      const [globalRows,localRows]=await Promise.all([loadAirportIndex().catch(error=>{console.warn('[XPFT charts] online airport index unavailable; using offline fallback',error);return AIRPORT_FALLBACKS;}),loadStaticChartsIndex()]);
      if(requestId!==searchRequestId)return;
      const usingFallback=globalRows===AIRPORT_FALLBACKS;
      const rows=[...localRows,...globalRows.filter(g=>!localRows.some(a=>String(a.icao||'').toUpperCase()===String(g.icao||'').toUpperCase()))];
      rows.forEach(a=>{const code=airportCode(a);if(AIRPORT_ALIASES[code])a.names=[...(Array.isArray(a.names)?a.names:[]),...AIRPORT_ALIASES[code]];if(!a.countryName)a.countryName=COUNTRY_NAMES[a.country]||a.country;});
      const exact=rows.filter(a=>[a.icao,a.icaoCode,a.ident,a.iata,a.localCode,a.gpsCode].some(x=>String(x||'').toLowerCase()===q));
      const rest=rows.filter(a=>!exact.includes(a)&&airportMatches(a,q));
      const ordered=[...exact,...rest];
      if(!ordered.length){results.innerHTML='<div class="chartsEmpty">В мировом каталоге не найдено совпадений. Попробуй ICAO, IATA или полное название.</div>';if(chartArea)chartArea.hidden=true;return;}
      let shown=50;
      const renderResults=()=>{
        const found=ordered.slice(0,shown);
        results.innerHTML=found.map((a,i)=>{
          const code=airportCode(a)||a.ident||'Без ICAO';
          const place=[a.city,a.countryName||COUNTRY_NAMES[a.country]||a.country].filter(Boolean).join(' · ');
          return '<button type="button" class="chartsItem xpftAirportResult" data-xpft-airport-index="'+i+'"><span><b>'+esc(code)+' · '+esc(a.name)+'</b><small>'+esc(place)+' · '+esc(TYPE_NAMES[a.type]||a.type||'Аэродром')+'</small></span><span class="xpftResultTag">'+(a.charts&&a.charts.length?esc(a.charts.length+' схем'):'Каталог')+'</span></button>';
        }).join('')+'<div class="xpftSearchCount">Найдено: '+ordered.length.toLocaleString('ru-RU')+' · показано: '+found.length+(usingFallback?' · резервный каталог':' · источник: OurAirports')+'</div>'+(ordered.length>shown?'<button type="button" class="settingAction xpftShowMoreAirports">Показать ещё 50</button>':'');
        results.querySelectorAll('[data-xpft-airport-index]').forEach((button)=>button.addEventListener('click',()=>selectAirport(found[Number(button.dataset.xpftAirportIndex)])));
        const more=results.querySelector('.xpftShowMoreAirports');
        if(more)more.addEventListener('click',()=>{shown+=50;renderResults();});
      };
      renderResults();
      if(forceSelect && (exact.length===1||ordered.length===1)) selectAirport(exact[0]||ordered[0]);
    } catch(error) {
      if(requestId===searchRequestId)results.innerHTML='<div class="chartsEmpty">Поиск временно недоступен. Попробуй ещё раз через несколько секунд. ('+esc(error.message||error)+')</div>';
    }
  }
  function getStore(key, fallback) { try { const raw=localStorage.getItem(key);return raw?JSON.parse(raw):fallback; } catch(e){return fallback;} }
  function setStore(key,value) { try { localStorage.setItem(key,JSON.stringify(value)); } catch(e){} }
  function rememberAirport(a) {
    const code=airportCode(a)||a.ident||a.icao; if(!code)return;
    let recent=getStore('xpft_chart_recent',[]).filter(x=>x.code!==code);
    recent.unshift({code,name:a.name,city:a.city,country:a.countryName||COUNTRY_NAMES[a.country]||a.country});
    setStore('xpft_chart_recent',recent.slice(0,8)); renderQuickAirports();
  }
  function renderQuickAirports() {
    const host=$('xpftChartQuickAirports'); if(!host)return;
    const fav=getStore('xpft_chart_favourites',[]),recent=getStore('xpft_chart_recent',[]);
    const favHtml=fav.map(x=>'<button type="button" class="xpftQuickAirport" data-code="'+esc(x.code)+'" title="Избранное">★ '+esc(x.code)+'</button>').join('');
    const recentHtml=recent.filter(x=>!fav.some(f=>f.code===x.code)).slice(0,5).map(x=>'<button type="button" class="xpftQuickAirport" data-code="'+esc(x.code)+'" title="Недавний аэропорт">↻ '+esc(x.code)+'</button>').join('');
    host.innerHTML=(favHtml||recentHtml)?'<div class="xpftQuickLine"><span>Быстрый доступ</span>'+favHtml+recentHtml+'</div>':'';
    host.querySelectorAll('[data-code]').forEach(b=>b.addEventListener('click',()=>{const inp=$('xpftAirportSearch');inp.value=b.dataset.code;searchAirports(b.dataset.code,true);}));
  }
  function toggleFavourite(a) {
    const code=airportCode(a)||a.ident||a.icao; if(!code)return;
    let fav=getStore('xpft_chart_favourites',[]);
    if(fav.some(x=>x.code===code))fav=fav.filter(x=>x.code!==code);else fav.unshift({code,name:a.name,city:a.city,country:a.countryName||COUNTRY_NAMES[a.country]||a.country});
    setStore('xpft_chart_favourites',fav.slice(0,20)); renderQuickAirports(); updateFavouriteButton();
  }
  function updateFavouriteButton() {
    const button=$('xpftChartFavourite'); if(!button||!selectedAirport)return;
    const code=airportCode(selectedAirport)||selectedAirport.ident||selectedAirport.icao;
    const yes=getStore('xpft_chart_favourites',[]).some(x=>x.code===code);
    button.textContent=yes?'★ В избранном':'☆ В избранное'; button.classList.toggle('active',yes);
  }
  async function loadRunways() {
    if(runwayIndex)return runwayIndex;
    if(runwayIndexPromise)return runwayIndexPromise;
    runwayIndexPromise=fetchCsv(RUNWAYS_URLS).then(csv=>{
      const lines=csv.split(/\r?\n/),headers=csvRow(lines.shift()).map(x=>x.trim()),idx=Object.fromEntries(headers.map((h,i)=>[h,i]));
      const val=(row,key)=>(row[idx[key]]||'').trim(); const map=new Map();
      for(const line of lines){if(!line)continue;const r=csvRow(line);if(val(r,'closed')==='1')continue;const code=val(r,'airport_ident').toUpperCase();if(!code)continue;
        const item={airport:code,lengthFt:Number(val(r,'length_ft'))||0,widthFt:Number(val(r,'width_ft'))||0,surface:val(r,'surface')||'UNK',lighted:val(r,'lighted')==='1',low:val(r,'le_ident'),high:val(r,'he_ident'),lowHeading:val(r,'le_heading_degT')===''?NaN:Number(val(r,'le_heading_degT')),highHeading:val(r,'he_heading_degT')===''?NaN:Number(val(r,'he_heading_degT')),lowElevation:val(r,'le_elevation_ft')===''?NaN:Number(val(r,'le_elevation_ft')),highElevation:val(r,'he_elevation_ft')===''?NaN:Number(val(r,'he_elevation_ft'))};
        if(!map.has(code))map.set(code,[]);map.get(code).push(item);
      }
      runwayIndex=map;return map;
    }).finally(()=>{runwayIndexPromise=null;});
    return runwayIndexPromise;
  }
  const m=(ft)=>ft*0.3048;
  const fmt=(n,d=0)=>Number.isFinite(Number(n))?Number(n).toLocaleString('ru-RU',{maximumFractionDigits:d}):'—';
  function bestWindRunway(runways,wind) {
    if(!runways.length||!wind||wind.direction==null||wind.direction==='VRB'||wind.speedKt==null||!Number.isFinite(Number(wind.direction))||!Number.isFinite(Number(wind.speedKt)))return null;
    let best=null;
    for(const r of runways){for(const end of [{id:r.low,hdg:r.lowHeading},{id:r.high,hdg:r.highHeading}]){
      if(!Number.isFinite(end.hdg))continue;
      const diff=((Number(wind.direction)-end.hdg+540)%360)-180;
      const cross=Math.abs(Number(wind.speedKt)*Math.sin(diff*Math.PI/180));
      const head=Number(wind.speedKt)*Math.cos(diff*Math.PI/180);
      if(!best||cross<best.cross)best={id:end.id,heading:end.hdg,cross,head};
    }}
    return best;
  }
  function scoreAirport(a,runways,weather,chartCount) {
    const factors=[];let score=0,available=0;
    const d=weather&&weather.decoded;
    if(!d)return {score:null,available:0,factors:[['Актуальный декодированный METAR не получен','оценка недоступна']],status:'no-weather'};
    const observed=Date.parse(weather.observedAt||'');
    const ageMinutes=Number.isFinite(observed)?(Date.now()-observed)/60000:null;
    if(ageMinutes!==null&&(ageMinutes>120||ageMinutes< -10))return {score:null,available:0,factors:[['METAR устарел или имеет некорректное время наблюдения','оценка недоступна']],status:'stale'};
    available++;
    const cat=String(d.flightCategory||'').toUpperCase();
    if(cat==='LIFR'){score+=5;factors.push(['Текущая категория LIFR','+5']);}
    else if(cat==='IFR'){score+=4;factors.push(['Текущая категория IFR','+4']);}
    else if(cat==='MVFR'){score+=2;factors.push(['Текущая категория MVFR','+2']);}
    else if(cat==='VFR'){factors.push(['Текущая категория VFR','0']);}
    else factors.push(['Категория полёта не определена в METAR','не оценено']);
    const vis=d.visibility&&Number(d.visibility.meters);
    if(Number.isFinite(vis)){
      if(vis<800){score+=3;factors.push(['Фактическая видимость менее 800 м','+3']);}
      else if(vis<1500){score+=2;factors.push(['Фактическая видимость 800–1 499 м','+2']);}
      else if(vis<5000){score+=1;factors.push(['Фактическая видимость 1 500–4 999 м','+1']);}
    }
    const clouds=Array.isArray(d.clouds)?d.clouds:[];
    const ceilingLayers=clouds.filter(c=>['BKN','OVC','VV'].includes(String(c.quantity||'').toUpperCase())&&Number.isFinite(Number(c.heightFt)));
    if(ceilingLayers.length){
      const ceiling=Math.min(...ceilingLayers.map(c=>Number(c.heightFt)));
      if(ceiling<500){score+=3;factors.push(['Фактический потолок ниже 500 ft','+3']);}
      else if(ceiling<1000){score+=2;factors.push(['Фактический потолок 500–999 ft','+2']);}
      else if(ceiling<3000){score+=1;factors.push(['Фактический потолок 1 000–2 999 ft','+1']);}
    }
    const wind=d.wind||{};
    const speed=Number(wind.speedKt),gust=Number(wind.gustKt);
    const effectiveSpeed=Number.isFinite(gust)&&gust>0?gust:speed;
    const best=bestWindRunway(runways,{...wind,speedKt:effectiveSpeed});
    if(best){
      if(best.cross>=25){score+=3;factors.push(['Расчётный боковой ветер с учётом порывов ≥ 25 kt','+3']);}
      else if(best.cross>=20){score+=2;factors.push(['Расчётный боковой ветер с учётом порывов 20–24 kt','+2']);}
      else if(best.cross>=15){score+=1;factors.push(['Расчётный боковой ветер с учётом порывов 15–19 kt','+1']);}
      if(best.head<0)factors.push(['Ветер с попутной составляющей на выбранном направлении','внимание']);
    } else if(Number.isFinite(speed)&&speed>=20)factors.push(['Сильный ветер; направление или данные ВПП недостаточны для расчёта боковой составляющей','проверить']);
    if(Number.isFinite(gust)&&Number.isFinite(speed)&&gust-speed>=10){score+=1;factors.push(['Порывы превышают устойчивый ветер на 10 kt и более','+1']);}
    const raw=String(weather.raw||'').toUpperCase();
    if(/\b(TS|TSRA|SHRA|FZRA|FZDZ|SN|SG|GR|GS|PL|FC|SQ)\b/.test(raw)){score+=1;factors.push(['В METAR указаны осадки или опасные явления погоды','+1']);}
    if(chartCount>0){const approaches=(selectedAirport&&selectedAirport.charts||[]).filter(c=>c.type==='approach');if(approaches.some(c=>/RNP.*AR|AR\)/i.test(c.title)))factors.push(['В каталоге есть RNP AR-процедура: возможны специальные требования к допуску','инфо']);}
    return {score:Math.min(10,score),available,factors,status:'live',ageMinutes};
  }
  async function fetchWeather(icao,force) {
    if(!/^[A-Z0-9]{4}$/.test(icao))return null;
    const cached=getStore('xpft_brief_wx_'+icao,null);
    if(!force&&cached&&Date.now()-cached.cachedAt<120000)return cached.data;
    const pair=await Promise.allSettled([
      fetch(WEATHER_BASE+'/metar/'+encodeURIComponent(icao),{headers:{Accept:'application/json'},cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('METAR HTTP '+r.status);return r.json();}),
      fetch(WEATHER_BASE+'/taf/'+encodeURIComponent(icao),{headers:{Accept:'application/json'},cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('TAF HTTP '+r.status);return r.json();})
    ]);
    const metar=pair[0].status==='fulfilled'?pair[0].value:null;
    const taf=pair[1].status==='fulfilled'?pair[1].value:null;
    const data={metar,taf,errors:pair.filter(x=>x.status==='rejected').map(x=>x.reason&&x.reason.message||'feed unavailable'),fetchedAt:Date.now()};
    setStore('xpft_brief_wx_'+icao,{cachedAt:Date.now(),data});return data;
  }
  function weatherLabel(raw) {
    const d=raw&&raw.decoded||{};const cat=String(d.flightCategory||'').toUpperCase();
    const labels={VFR:'VFR · визуальные условия',MVFR:'MVFR · умеренно ограниченные условия',IFR:'IFR · приборные метеоусловия',LIFR:'LIFR · очень низкие метеоусловия'};
    const wind=d.wind||{};const clouds=(d.clouds||[]).map(c=>[c.quantity, c.heightFt!=null?fmt(c.heightFt)+' ft':''].filter(Boolean).join(' ')).join(', ');
    const windText=wind.direction==null?'—':(wind.direction==='VRB'?'VRB':fmt(wind.direction)+'°')+' / '+fmt(wind.speedKt)+' kt'+(wind.gustKt?' G'+fmt(wind.gustKt):'');
    const vis=d.visibility&&d.visibility.meters!=null?fmt(d.visibility.meters)+' m':'—';
    return {cat,catLabel:labels[cat]||'Категория не определена',windText,vis,clouds:clouds||'Нет данных по облачности',qnh:d.qnh&&d.qnh.hpa!=null?fmt(d.qnh.hpa)+' hPa':'—',temp:d.temperature&&d.temperature.temp!=null?fmt(d.temperature.temp)+' °C':'—',observed:raw&&raw.observedAt||'время не передано'};
  }
  function renderNotamBlock(a) {
    const code=airportCode(a);const us=(a.country||'').toUpperCase()==='US';
    if(us)return '<div class="xpftNotamBlock"><div><b>NOTAM · FAA</b><small>Официальный поиск FAA. Автоматическая сводка в сайте не подключена: доступ к API нового FAA NOTAM Management Service выдаётся по запросу.</small></div><a class="settingAction" href="'+FAA_NOTAM_URL+'" target="_blank" rel="noopener">Открыть FAA NOTAM Search ↗</a><a class="settingAction" href="https://nms.aim.faa.gov/" target="_blank" rel="noopener">FAA NMS / API access ↗</a><button class="settingAction xpftCopyCode" data-copy="'+esc(code)+'">Скопировать '+esc(code)+'</button></div>';
    return '<div class="xpftNotamBlock"><div><b>NOTAM · проверка публикаций государства</b><small>Автоматическая NOTAM-лента в сайт не подключена. EUROCONTROL EAD Basic даёт бесплатный, но ограниченный публичный просмотр после регистрации; доступность национальных серий зависит от государства.</small></div><a class="settingAction" href="https://www.eurocontrol.int/service/european-ais-database" target="_blank" rel="noopener">EUROCONTROL EAD / EAD Basic ↗</a></div>';
  }
  function renderBriefing(a,runways,weatherData) {
    const host=$('xpftApproachBrief');if(!host)return;
    const code=airportCode(a);const liveClient=window.XPFTLiveNetworkClient;const liveStatus=liveClient?liveClient.getStatus():null;const liveServices=liveClient?liveClient.getAirportServices(code):{controllers:[],atis:[]};const metar=weatherData&&weatherData.metar;const taf=weatherData&&weatherData.taf;const info=weatherLabel(metar);const score=scoreAirport(a,runways,metar,(a.charts||[]).length);const best=bestWindRunway(runways,metar&&metar.decoded&&metar.decoded.wind||{});
    const badge=score.status==='stale'?'METAR устарел':score.status!=='live'?'Нет актуальной погоды':score.score>=7?'Сложные погодные условия':score.score>=4?'Повышенное внимание':score.score>=2?'Умеренные ограничения':'Благоприятнее по текущему METAR';
    const scoreColor=score.status!=='live'?'neutral':score.score>=7?'high':score.score>=4?'mid':score.score>=2?'mid':'low';
    const runwayHtml=runways.length?runways.slice().sort((x,y)=>y.lengthFt-x.lengthFt).map(r=>'<div class="xpftRunwayRow"><b>'+esc([r.low,r.high].filter(Boolean).join(' / ')||'ВПП')+'</b><span>'+fmt(m(r.lengthFt))+' × '+fmt(m(r.widthFt))+' м</span><small>'+esc(r.surface)+' · '+(r.lighted?'светосистема указана':'без отметки о светосистеме')+'</small></div>').join(''):'<div class="hint">Сведения о ВПП для этого кода не найдены в текущем наборе OurAirports.</div>';
    const factorHtml=score.factors.length?score.factors.map(f=>'<div class="xpftFactor"><span>'+esc(f[0])+'</span><b>'+esc(f[1])+'</b></div>').join(''):'<div class="hint">По имеющимся данным выраженные факторы сложности не выявлены. Это не означает, что заход простой или безопасный.</div>';
    const metarHtml=metar?'<div class="xpftWxTile"><b>'+esc(info.catLabel)+'</b><span>METAR '+esc(info.observed)+'</span><div>Ветер: '+esc(info.windText)+' · Видимость: '+esc(info.vis)+'</div><div>Облака: '+esc(info.clouds)+' · QNH: '+esc(info.qnh)+' · T: '+esc(info.temp)+'</div><code>'+esc(metar.raw||'')+'</code></div>':'<div class="hint">METAR сейчас недоступен для этого аэропорта. Это не равно отсутствию погодных ограничений.</div>';
    const tafHtml=taf?'<details class="xpftTaf"><summary>TAF · прогноз <span>'+(taf.issuedAt?'Выпущен '+esc(taf.issuedAt):'')+'</span></summary><code>'+esc(taf.raw||'')+'</code></details>':'<div class="hint">TAF не опубликован или feed временно недоступен.</div>';
    const elevation=Number.isFinite(Number(a.elevation))?fmt(a.elevation)+' ft MSL':'—';
    const bestHtml=best?'<div class="xpftFactor"><span>Направление с наименьшей расчётной составляющей бокового ветра</span><b>'+esc(best.id||'ВПП')+' · '+fmt(best.heading)+'°T · '+fmt(best.cross)+' kt</b></div><div class="hint">Это геометрический расчёт по направлениям ВПП. Фактическая ВПП в использовании и ограничения конкретного самолёта неизвестны.</div>':'';
    const charts=(a.charts||[]);const countApproach=charts.filter(c=>c.type==='approach').length;
    host.innerHTML='<details class="xpftBriefDisclosure"><summary><span><b>Брифинг · '+esc(code)+'</b><small>'+esc(a.name)+' · '+esc(info.catLabel)+'</small></span><span class="xpftBriefDisclosureArrow">⌄</span></summary><div class="xpftBriefDisclosureBody"><div class="xpftBriefTop"><div><span class="xpftEyebrow">AIRPORT APPROACH BRIEFING</span><h3>'+esc(a.name)+' · '+esc(code)+'</h3><small>'+esc([a.city,a.countryName||COUNTRY_NAMES[a.country]||a.country].filter(Boolean).join(', '))+' · Elevation '+esc(elevation)+'</small></div><div class="xpftScore '+scoreColor+'"><b>'+ (score.status!=='live'?'—':score.score+'/10') +'</b><span>'+esc(badge)+'</span></div><button class="settingAction xpftWeatherRefresh" type="button" data-xpft-refresh>↻ Обновить METAR/TAF</button></div><div class="xpftBriefGrid"><section class="xpftBriefSection"><h4>RUNWAYS · OurAirports</h4>'+runwayHtml+bestHtml+'</section><section class="xpftBriefSection"><h4>WEATHER · LIVE</h4>'+metarHtml+tafHtml+'<div class="xpftWxSource">Источник: Datamask Aviation · NOAA/NWS. METAR/TAF обновляются по запросу; последнее получение: '+new Date(weatherData&&weatherData.fetchedAt||Date.now()).toLocaleTimeString('ru-RU')+'.</div></section><section class="xpftBriefSection"><h4>APPROACH COMPLEXITY · EDUCATIONAL</h4><div class="xpftFactors">'+factorHtml+'</div><div class="hint">Оценка '+(score.status!=='live'?'не выставлена: нет свежего METAR':'основана на текущем METAR, видимости, потолке облаков, ветре и порывах')+'. Это погодный индикатор, а не утверждение о пригодности захода. Не учитывает рельеф, препятствия, действующий NOTAM, фактическую конфигурацию ВПП, характеристики самолёта и опубликованные минимумы, если они не проверены по официальным картам.</div></section><section class="xpftBriefSection xpftOnlineAtc" data-xpft-live-network><h4>ОНЛАЙН УВД И ATIS</h4><label class="xpftNetworkPicker">Сеть <select data-xpft-network-mode><option value="OFFLINE">Офлайн</option><option value="VATSIM">VATSIM</option><option value="IVAO">IVAO</option></select></label><div class="xpftOnlineState">'+(!liveStatus||liveStatus.network==='OFFLINE'?'Онлайн-сеть выключена':liveStatus.error?'Ошибка сети: '+esc(liveStatus.error):liveStatus.stale?'Данные устарели · ожидание обновления':liveStatus.degraded?'Часть данных недоступна: '+esc(liveStatus.degradedReason||'вспомогательный фид'):'Подключено · '+esc(liveStatus.network))+'</div><div class="xpftOnlineServices"><b>Диспетчеры</b>'+ (liveServices.controllers.length?liveServices.controllers.map(x=>'<div class="xpftFactor"><span>'+esc(x.callsign)+'</span><b>'+esc(x.frequency||'частота не передана')+'</b></div>').join(''):'<div class="hint">Нет опубликованных позиций УВД для '+esc(code)+'.</div>')+'<b style="display:block;margin-top:9px">ATIS</b>'+ (liveServices.atis.length?liveServices.atis.map(x=>'<div class="xpftAtis"><b>'+esc(x.callsign)+' · '+esc(x.frequency||'')+'</b><div>'+esc(x.text||'Текст ATIS не передан')+'</div></div>').join(''):'<div class="hint">ATIS не найден в текущем фиде.</div>')+'</div></section></div><details class="xpftBriefMore"><summary>NOTAM и примечания</summary>'+renderNotamBlock(a)+'<div class="xpftBriefDisclaimer">Учебная сводка для Microsoft Flight Simulator / X-Plane. Не использовать как источник оперативных решений в реальной авиации. Перед полётом сверяй действующие AIP, NOTAM и METAR/TAF.</div></details></div></details>';
    host.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',()=>{if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(b.dataset.copy).then(()=>{b.textContent='Скопировано';}).catch(()=>{});}));
    const modeSelect=host.querySelector('[data-xpft-network-mode]');if(modeSelect&&liveClient){modeSelect.value=liveClient.getStatus().network||'OFFLINE';modeSelect.addEventListener('change',()=>liveClient.setNetwork(modeSelect.value));}
    if(liveNetworkUnsubscribe){liveNetworkUnsubscribe();liveNetworkUnsubscribe=null;}
    if(liveClient){
      liveNetworkUnsubscribe=liveClient.subscribe(function(status){
        if(selectedAirport!==a)return;
        const section=host.querySelector('[data-xpft-live-network]');if(!section)return;
        const state=section.querySelector('.xpftOnlineState');
        if(state)state.textContent=status.error?'Ошибка сети: '+status.error:status.stale?'Данные устарели · ожидание обновления':status.degraded?'Часть данных недоступна: '+(status.degradedReason||'вспомогательный фид'):status.network==='OFFLINE'?'Онлайн-сеть выключена':'Подключено · '+status.network;
        const picker=section.querySelector('[data-xpft-network-mode]');if(picker)picker.value=status.network||'OFFLINE';
        const services=liveClient.getAirportServices(code),list=section.querySelector('.xpftOnlineServices');
        if(list)list.innerHTML='<b>Диспетчеры</b>'+(services.controllers.length?services.controllers.map(x=>'<div class="xpftFactor"><span>'+esc(x.callsign)+'</span><b>'+esc(x.frequency||'частота не передана')+'</b></div>').join(''):'<div class="hint">Нет опубликованных позиций УВД для '+esc(code)+'.</div>')+'<b style="display:block;margin-top:9px">ATIS</b>'+(services.atis.length?services.atis.map(x=>'<div class="xpftAtis"><b>'+esc(x.callsign)+' · '+esc(x.frequency||'')+'</b><div>'+esc(x.text||'Текст ATIS не передан')+'</div></div>').join(''):'<div class="hint">ATIS не найден в текущем фиде.</div>');
      });
    }
    const wxRefresh=host.querySelector('[data-xpft-refresh]');if(wxRefresh)wxRefresh.addEventListener('click',()=>refreshAirportBrief(a,true));
  }
  async function refreshAirportBrief(a,forceWeather) {
    const requestId=++briefingRequestId;selectedAirport=a;const code=weatherAirportCode(a);if(!code){renderBriefing(a,[],null);return;}
    const host=$('xpftApproachBrief');if(host)host.innerHTML='<div class="chartsEmpty">Загружаю данные ВПП и погодную сводку…</div>';
    const [runwayResult,weatherResult]=await Promise.allSettled([loadRunways(),fetchWeather(code,!!forceWeather)]);
    const map=runwayResult.status==='fulfilled'?runwayResult.value:null;
    const runways=map?(map.get(String(a.ident||a.icao||code).toUpperCase())||map.get(code)||[]):[];
    const wx=weatherResult.status==='fulfilled'?weatherResult.value:null;if(requestId!==briefingRequestId||selectedAirport!==a)return;selectedWeather=wx;
    renderBriefing(a,runways,wx);
    if(weatherResult.status==='rejected'&&host)host.insertAdjacentHTML('beforeend','<div class="hint">Погодный feed недоступен: '+esc(weatherResult.reason&&weatherResult.reason.message||'ошибка сети')+'</div>');
  }
  function ensureAirportCharts(a) {
    const code=airportCode(a);
    const curated=STATIC_CHARTS_INDEX.find(x=>x.icao===code);
    if(curated){a.charts=curated.charts;a.cycle=curated.cycle;a.effective=curated.effective;a.source=curated.source;a.providerId=curated.providerId;return;}
    // CAI publishes airport-specific RNAV procedure-coding pages. Link out only:
    // its licence prohibits copying, storing, or redistributing the product without written permission.
    if(String(a.country||'').toUpperCase()==='RU'&&/^[A-Z]{4}$/.test(code)){
      a.providerId='caica-russia';
      a.source=CAI_RUSSIA_INDEX_URL;
      a.charts=[{ref:code+' · CAI RNAV data',title:'RNAV · официальные таблицы кодирования процедур',type:'airport',url:'https://www.caica.ru/ProcedureList/book/eng/'+code.toLowerCase()+'.html',externalPage:true,externalKind:'procedure-data'}];
      a.cycle='CAI · актуальность отдельных процедур сверять по AIRAC';
      a.effective='24 DEC 2026 · дата продукта';
      return;
    }
    if(code==='EFHK'&&!a.charts.length){
      const base='https://www.ais.fi/eaip/006-2026_2026_11_26/eAIP/';
      a.charts=[
        {ref:'EFHK AD 2.4 · ADC',title:'Аэродромная схема · ADC',type:'airport',url:base+'EF-AD%202%20EFHK%20-%20HELSINKI-VANTAA%204-fi-FI.html',externalPage:true},
        {ref:'EFHK AD 2.5 · APDC',title:'Стоянки и перроны · APDC',type:'ground',url:base+'EF-AD%202%20EFHK%20-%20HELSINKI-VANTAA%205-fi-FI.html',externalPage:true},
        {ref:'EFHK AD 2.10 · SID',title:'Схемы вылета · SID',type:'sid',url:base+'EF-AD%202%20EFHK%20-%20HELSINKI-VANTAA%2010-fi-FI.html',externalPage:true},
        {ref:'EFHK AD 2.12 · STAR',title:'Схемы прибытия · STAR',type:'star',url:base+'EF-AD%202%20EFHK%20-%20HELSINKI-VANTAA%2012-fi-FI.html',externalPage:true},
        {ref:'EFHK AD 2.13 · IAC',title:'Схемы захода · ILS / RNP / VOR',type:'approach',url:base+'EF-AD%202%20EFHK%20-%20HELSINKI-VANTAA%2013-fi-FI.html',externalPage:true}
      ];
      a.cycle='AIP Finland AIRAC 006/2026';a.effective='26 NOV 2026';
    }
  }
  function renderCharts() {
    const list=$('xpftAirportChartList');if(!list||!selectedAirport)return;
    const charts=Array.isArray(selectedAirport.charts)?selectedAirport.charts:[];
    const filterAliases={all:'all',airport:'aerodrome',ground:'taxi',aerodrome:'aerodrome',taxi:'taxi',sid:'sid',star:'star',approach:'approach'};const wanted=filterAliases[chartFilter]||chartFilter;const visible=charts.filter(c=>wanted==='all'||c.type===wanted);
    list.innerHTML=visible.length?visible.map(c=>'<button type="button" class="chartsItem'+(selectedChart===c?' active':'')+'" data-chart-ref="'+esc(c.ref)+'"><span><b>'+esc(c.title)+'</b><small>'+esc(c.ref)+'</small></span><span>'+(c.externalPage?'AIP':'PDF')+'</span></button>').join(''):'<div class="chartsEmpty">Для этой категории схемы пока не подключены.</div>';
  }
  function openChart(ref) {
    const chart=(selectedAirport&&selectedAirport.charts||[]).find(c=>c.ref===ref);if(!chart)return;
    selectedChart=chart;
    const viewer=$('xpftChartPdfViewer'),head=$('xpftSelectedChartTitle'),meta=$('xpftSelectedChartMeta');
    if(viewer){viewer.hidden=false;const frame=viewer.closest('.xpftViewerFrame');if(frame)frame.hidden=false;renderPdfDocument(chart.url,!!chart.externalPage);}
    if(head)head.textContent=chart.title;
    if(meta)meta.textContent=chart.ref+' · '+(chart.externalPage?'страница официального eAIP':'PDF из официального источника')+'. Проверяй действующий AIRAC и NOTAM.';
    renderCharts();
  }
  function selectAirport(a) {
    if(!a)return;
    selectedAirport=a;selectedChart=null;ensureAirportCharts(a);
    const code=airportCode(a),area=$('xpftAirportChartArea'),heading=$('xpftAirportHeading'),note=$('xpftChartSourceNote'),viewer=$('xpftChartPdfViewer');
    if(area)area.hidden=false;
    if(heading)heading.textContent=(a.name||code)+' · '+code;
    const provider=CHART_PROVIDER_STATUS.find(p=>p.id===a.providerId);
    if(note)note.textContent=a.providerId==='caica-russia'?'Найден официальный внешний источник CAI: таблицы кодирования RNAV, не PDF-карты. '+(a.effective||'')+'. CAI запрещает копирование и распространение продукта без письменного разрешения; XP Flight Tracker открывает оригинальную страницу источника. Обязательно сверяй действующий AIP и NOTAM.':a.charts&&a.charts.length?'Найдено схем: '+a.charts.length+'. '+(a.cycle||'Официальный источник')+(a.effective?' · дата выпуска '+a.effective:'')+'. '+(provider&&provider.status==='cycle-review-required'?'ВНИМАНИЕ: цикл требует проверки актуальности. ':'')+'Перед использованием сверяй действующий AIP и NOTAM.':'Аэропорт найден в OurAirports, но проверенный каталог официальных схем для него пока не подключён.';
    if(viewer){viewer.hidden=true;viewer.innerHTML='<div class="xpftPdfEmpty">Выбери схему из списка.</div>';viewer.classList.remove('night');const frame=viewer.closest('.xpftViewerFrame');if(frame)frame.hidden=true;}
    chartFilter='all';
    document.querySelectorAll('#xpftChartFilters [data-chart-filter]').forEach(b=>b.classList.toggle('active',b.dataset.chartFilter==='all'));
    renderCharts();rememberAirport(a);updateFavouriteButton();refreshAirportBrief(a);
    // Never auto-open a remote PDF: show the list first and wait for an explicit chart choice.
    const selectedTitle=$('xpftSelectedChartTitle'),selectedMeta=$('xpftSelectedChartMeta');
    if(selectedTitle)selectedTitle.textContent='Выбери схему';
    if(selectedMeta)selectedMeta.textContent='Предпросмотр откроется здесь после выбора документа.';
  }
  function bindChartControls() {
    const filters=$('xpftChartFilters'),list=$('xpftAirportChartList');
    if(filters&&!filters.dataset.xpftBound){filters.dataset.xpftBound='1';filters.addEventListener('click',event=>{const button=event.target.closest('[data-chart-filter]');if(!button)return;chartFilter=button.dataset.chartFilter;filters.querySelectorAll('[data-chart-filter]').forEach(b=>b.classList.toggle('active',b===button));renderCharts();});}
    if(list&&!list.dataset.xpftBound){list.dataset.xpftBound='1';list.addEventListener('click',event=>{const button=event.target.closest('[data-chart-ref]');if(button)openChart(button.dataset.chartRef);});}
  }
  function installLayout() {
    const tab=$('tab-charts');if(!tab||tab.dataset.xpftCockpit==='1')return;
    const card=tab.querySelector('.chartsHub');if(!card)return;tab.dataset.xpftCockpit='1';
    const searchHead=card.querySelector('.chartsSearchHead'),searchRow=card.querySelector('.chartsSearchRow'),results=$('xpftAirportResults'),area=$('xpftAirportChartArea');
    const heading=$('xpftAirportHeading'),filters=$('xpftChartFilters'),list=$('xpftAirportChartList'),note=$('xpftChartSourceNote'),viewerHead=card.querySelector('.chartsViewerHead'),viewer=$('xpftChartPdfViewer');
    const intro=card.querySelector('.chartsSearchHead');
    const workspace=document.createElement('div');workspace.className='xpftChartsWorkspace';
    const library=document.createElement('aside');library.className='xpftChartsLibrary';
    const preview=document.createElement('section');preview.className='xpftChartsPreview';
    const quick=document.createElement('div');quick.id='xpftChartQuickAirports';
    const fav=document.createElement('button');fav.type='button';fav.id='xpftChartFavourite';fav.className='settingAction xpftFavourite';fav.textContent='☆ В избранное';fav.disabled=true;
    const libraryTop=document.createElement('div');libraryTop.className='xpftLibraryTop';
    if(searchHead)libraryTop.append(searchHead);
    if(searchRow)libraryTop.append(searchRow);
    libraryTop.append(quick,fav);
    if(results)library.append(libraryTop,results);
    const areaHead=document.createElement('div');areaHead.className='xpftLibraryAirport';
    if(heading)areaHead.append(heading);
    if(filters)areaHead.append(filters);
    if(list)areaHead.append(list);
    if(note)areaHead.append(note);
    if(area){area.hidden=true;area.classList.add('xpftAirportArea');area.append(areaHead);library.append(area);}
    const viewerFrame=document.createElement('div');viewerFrame.className='xpftViewerFrame';viewerFrame.hidden=true;
    if(viewerHead)viewerFrame.append(viewerHead);
    const viewerToolbar=document.createElement('div');viewerToolbar.className='xpftViewerToolbar';
    const pageLabel=document.createElement('span');pageLabel.id='xpftPdfPageLabel';pageLabel.className='xpftPdfPageLabel';pageLabel.textContent='PDF · —';
    const zoomOut=document.createElement('button');zoomOut.type='button';zoomOut.className='settingAction';zoomOut.textContent='−';zoomOut.title='Уменьшить';
    const zoomIn=document.createElement('button');zoomIn.type='button';zoomIn.className='settingAction';zoomIn.textContent='+';zoomIn.title='Увеличить';
    const rotate=document.createElement('button');rotate.type='button';rotate.className='settingAction';rotate.textContent='↻';rotate.title='Повернуть на 90°';
    const fitPage=document.createElement('button');fitPage.type='button';fitPage.className='settingAction';fitPage.textContent='Вписать';fitPage.title='Показать всю страницу';
    const fitWidth=document.createElement('button');fitWidth.type='button';fitWidth.className='settingAction';fitWidth.textContent='По ширине';fitWidth.title='Подогнать по ширине';
    const fullscreen=document.createElement('button');fullscreen.type='button';fullscreen.className='settingAction';fullscreen.textContent='⛶';fullscreen.title='На весь экран';
    const dark=document.createElement('button');dark.type='button';dark.className='settingAction';dark.textContent='☾';dark.title='Ночной режим';
    viewerToolbar.append(pageLabel,fitPage,fitWidth,zoomOut,zoomIn,rotate,fullscreen,dark);
    zoomOut.addEventListener('click',()=>changePdfView({scale:-0.15}));
    zoomIn.addEventListener('click',()=>changePdfView({scale:0.15}));
    rotate.addEventListener('click',()=>changePdfView({rotation:90}));
    fitPage.addEventListener('click',()=>fitPdfPage('page'));
    fitWidth.addEventListener('click',()=>fitPdfPage('width'));
    fullscreen.addEventListener('click',async()=>{
      try{
        if(document.fullscreenElement===viewerFrame){await document.exitFullscreen();}
        else if(viewerFrame.requestFullscreen){await viewerFrame.requestFullscreen();}
        else{viewerFrame.classList.toggle('xpftViewerFullscreen');}
        setTimeout(()=>fitPdfPage('page'),120);
      }catch(error){viewerFrame.classList.toggle('xpftViewerFullscreen');setTimeout(()=>fitPdfPage('page'),120);}
    });
    dark.addEventListener('click',()=>changePdfView({dark:true}));
    viewerFrame.addEventListener('wheel',event=>{
      if(!pdfDocument||(!event.ctrlKey&&!event.metaKey))return;
      event.preventDefault();
      changePdfView({scale:event.deltaY<0?.15:-.15});
    },{passive:false});
    document.addEventListener('fullscreenchange',()=>{if(document.fullscreenElement===viewerFrame)setTimeout(()=>fitPdfPage('page'),120);});
    viewerFrame.append(viewerToolbar);
    if(viewer)viewerFrame.append(viewer);
    const briefing=document.createElement('div');briefing.id='xpftApproachBrief';briefing.className='xpftApproachBrief';briefing.innerHTML='<div class="chartsEmpty">Выбери аэропорт, чтобы открыть схемы и подготовить брифинг.</div>';
    preview.append(viewerFrame,briefing);
    workspace.append(library,preview);
    card.prepend(workspace);
    fav.disabled=false;fav.addEventListener('click',()=>selectedAirport&&toggleFavourite(selectedAirport));
    renderQuickAirports();
  }
  function bindSearch() {
    const input=$('xpftAirportSearch'),button=$('xpftAirportSearchBtn');if(!input||input.dataset.xpftEnhanced==='1')return;
    input.dataset.xpftEnhanced='1';
    input.placeholder='ICAO · IATA · город · аэропорт · код страны';
    input.addEventListener('input',()=>{clearTimeout(searchTimer);const q=input.value.trim();if(q.length<2){searchAirports(q,false);return;}searchTimer=setTimeout(()=>searchAirports(q,false),260);});
    input.addEventListener('keydown',(event)=>{if(event.key==='Enter'){event.preventDefault();event.stopImmediatePropagation();clearTimeout(searchTimer);searchAirports(input.value,true);}} ,true);
    if(button){button.textContent='Найти';button.addEventListener('click',(event)=>{event.preventDefault();event.stopImmediatePropagation();clearTimeout(searchTimer);searchAirports(input.value,true);},true);}
  }
  let pdfDocument=null,pdfPageNumber=1,pdfScale=1,pdfRotation=0,pdfDark=false,pdfRenderTask=null,pdfJsPromise=null;
  function loadPdfJs(){
    if(window.pdfjsLib)return Promise.resolve(window.pdfjsLib);
    if(pdfJsPromise)return pdfJsPromise;
    pdfJsPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';script.async=true;
      script.onload=()=>{if(!window.pdfjsLib){reject(new Error('PDF.js не загрузился'));return;}window.pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';resolve(window.pdfjsLib);};
      script.onerror=()=>reject(new Error('Не удалось загрузить PDF.js'));document.head.appendChild(script);
    }).catch(error=>{pdfJsPromise=null;throw error;});
    return pdfJsPromise;
  }
  function chartCacheDb(){
    return new Promise((resolve,reject)=>{
      if(!window.indexedDB){resolve(null);return;}
      const req=indexedDB.open('xpft-chart-cache',1);
      req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('pdfs'))req.result.createObjectStore('pdfs');};
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
  }
  async function chartCacheGet(key){
    try{const db=await chartCacheDb();if(!db)return null;return await new Promise(resolve=>{const r=db.transaction('pdfs','readonly').objectStore('pdfs').get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>resolve(null);});}catch(e){return null;}
  }
  async function chartCachePut(key,bytes){
    try{const db=await chartCacheDb();if(!db)return;await new Promise(resolve=>{const tx=db.transaction('pdfs','readwrite');tx.objectStore('pdfs').put(bytes,key);tx.oncomplete=tx.onerror=()=>resolve();});}catch(e){}
  }
  let activePdfAbortController=null;
  function isValidPdfBytes(buffer){
    if(!buffer||buffer.byteLength<5)return false;
    const bytes=new Uint8Array(buffer,0,5);
    return bytes[0]===0x25&&bytes[1]===0x50&&bytes[2]===0x44&&bytes[3]===0x46&&bytes[4]===0x2d;
  }
  async function fetchPdfBuffer(url,timeoutMs,outerSignal){
    const controller=new AbortController();
    const abortOuter=()=>controller.abort();
    if(outerSignal){if(outerSignal.aborted)throw new DOMException('Aborted','AbortError');outerSignal.addEventListener('abort',abortOuter,{once:true});}
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
    try{
      const response=await fetch(url,{mode:'cors',credentials:'omit',cache:'no-store',signal:controller.signal});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const buffer=await response.arrayBuffer();
      if(!isValidPdfBytes(buffer))throw new Error('Получен HTML или повреждённый файл вместо PDF (%PDF- не найден)');
      return buffer;
    }catch(error){
      if(outerSignal&&outerSignal.aborted)throw new DOMException('Загрузка отменена','AbortError');
      if(timedOut)throw new Error('Таймаут прямой загрузки PDF: '+timeoutMs+' мс');
      throw error;
    }finally{
      clearTimeout(timer);
      if(outerSignal)outerSignal.removeEventListener('abort',abortOuter);
    }
  }
  // Set this to the deployed Cloudflare Worker URL (for example, https://xpft-aip-proxy.<account>.workers.dev).
  // Keep empty until the Worker is deployed; direct CORS loading remains the fallback.
  const XPFT_AIP_PROXY_URL = String(window.XPFT_AIP_PROXY_URL || '').trim();
  function proxiedPdfUrl(pdfUrl){
    if(!XPFT_AIP_PROXY_URL)return '';
    try{
      const endpoint=new URL(XPFT_AIP_PROXY_URL);
      if(endpoint.protocol!=='https:')return '';
      endpoint.searchParams.set('url',pdfUrl);
      return endpoint.toString();
    }catch(e){return '';}
  }
  async function loadChartPdfCascade(pdfUrl){
    if(activePdfAbortController)activePdfAbortController.abort();
    const master=new AbortController();activePdfAbortController=master;
    const failures=[];
    const proxyUrl=proxiedPdfUrl(pdfUrl);
    if(proxyUrl){
      try{
        const buffer=await fetchPdfBuffer(proxyUrl,30000,master.signal);
        return {buffer,transport:'Cloudflare PDF Proxy'};
      }catch(error){
        if(error&&error.name==='AbortError'&&master.signal.aborted)throw error;
        failures.push('Cloudflare Worker: '+(error&&error.message||'ошибка'));
      }
    }
    try{
      const buffer=await fetchPdfBuffer(pdfUrl,20000,master.signal);
      return {buffer,transport:'Прямое подключение'};
    }catch(error){
      if(error&&error.name==='AbortError'&&master.signal.aborted)throw error;
      failures.push('Прямое подключение: '+(error&&error.message||'ошибка'));
      const failure=new Error('Не удалось загрузить PDF ни через прокси, ни напрямую.');
      failure.details=failures;
      failure.sourceUrl=pdfUrl;
      throw failure;
    }
  }
  function originalPdfLink(url,label){
    try{const parsed=new URL(url,location.href);if(!['https:','http:'].includes(parsed.protocol))return '';return '<p><a class="settingAction" href="'+esc(parsed.href)+'" target="_blank" rel="noopener noreferrer">'+esc(label||'Открыть оригинал')+' ↗</a></p>';}catch(e){return '';}
  }
  async function renderPdfDocument(url,externalPage=false){
    if(activePdfAbortController)activePdfAbortController.abort();
    const root=$('xpftChartPdfViewer');if(!root)return;
    root.hidden=false;
    if(externalPage){
      const isProcedureData=String(url||'').includes('/ProcedureList/');
      root.innerHTML='<div class="xpftPdfEmpty"><b>'+(isProcedureData?'Это официальная веб-страница таблиц RNAV, а не графическая карта PDF.':'Это страница eAIP, а не PDF-файл.')+'</b><p>'+(isProcedureData?'CAI публикует данные кодирования процедур отдельно от графических карт. Открывается оригинальная страница источника; содержимое не копируется в XP Flight Tracker.':'Для встроенного просмотра нужен прямой PDF-документ.')+'</p>'+originalPdfLink(url,isProcedureData?'Открыть официальный источник CAI':'Открыть официальный eAIP')+'</div>';
      return;
    }
    root.innerHTML='<div class="xpftPdfEmpty">Загружаю PDF…</div>';
    try{
      const pdfjs=await loadPdfJs();
      let bytes=await chartCacheGet(url),doc;
      if(bytes){
        if(!isValidPdfBytes(bytes))bytes=null;
      }
      if(bytes)doc=await pdfjs.getDocument({data:bytes}).promise;
      else{
        const result=await loadChartPdfCascade(url);
        bytes=result.buffer;doc=await pdfjs.getDocument({data:bytes}).promise;
        if(bytes.byteLength<45*1024*1024)await chartCachePut(url,bytes);
        const meta=$('xpftSelectedChartMeta');if(meta)meta.textContent+=' · '+result.transport;
      }
      pdfDocument=doc;pdfPageNumber=1;pdfScale=1;pdfRotation=0;pdfDark=false;
      root.innerHTML='<div class="xpftPdfCanvasWrap"><canvas id="xpftPdfCanvas"></canvas></div>';
      await drawPdfPage();
      fitPdfPage('page');
    }catch(error){
      if(error&&error.name==='AbortError')return;
      const details=error&&Array.isArray(error.details)?'<ul>'+error.details.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul>':'';
      let fallbackUrl='';
      try{const parsed=new URL(url,location.href);if(parsed.protocol==='https:'||parsed.protocol==='http:')fallbackUrl=parsed.href;}catch(e){}
      if(fallbackUrl){
        root.innerHTML='<div class="xpftPdfEmpty" style="min-height:0;padding:10px 14px;margin-bottom:8px"><b>Открыт резервный просмотрщик браузера.</b><p>Если документ не появился ниже, открой официальный PDF отдельно.</p>'+originalPdfLink(fallbackUrl,'Открыть оригинал')+'</div><iframe class="xpftAipFrame" src="'+esc(fallbackUrl)+'" title="Официальная схема аэропорта" referrerpolicy="strict-origin-when-cross-origin"></iframe>';
      }else{
        root.innerHTML='<div class="xpftPdfEmpty xpftPdfError"><b>Не удалось загрузить PDF-чарт.</b><p>'+esc(error&&error.message||error)+'</p>'+details+'<p>Скачай официальный PDF и перетащи его в эту область — он откроется во встроенном просмотрщике.</p></div>';
      }
    }
  }
  async function drawPdfPage(){
    if(!pdfDocument)return;
    const page=await pdfDocument.getPage(pdfPageNumber),viewport=page.getViewport({scale:pdfScale,rotation:pdfRotation});
    const canvas=$('xpftPdfCanvas');if(!canvas)return;
    const ratio=window.devicePixelRatio||1;canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
    canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';
    const context=canvas.getContext('2d');context.setTransform(ratio,0,0,ratio,0,0);
    if(pdfRenderTask)try{pdfRenderTask.cancel();}catch(e){}
    pdfRenderTask=page.render({canvasContext:context,viewport});
    try{await pdfRenderTask.promise;}catch(e){if(e&&e.name!=='RenderingCancelledException')throw e;}
    const label=$('xpftPdfPageLabel');if(label)label.textContent='PDF · '+pdfPageNumber+' / '+pdfDocument.numPages;
    const root=$('xpftChartPdfViewer');if(root)root.classList.toggle('night',pdfDark);
  }
  function changePdfView(change){
    if(!pdfDocument)return;
    if(change.scale)pdfScale=Math.max(.3,Math.min(6,pdfScale+change.scale));
    if(change.rotation)pdfRotation=(pdfRotation+change.rotation)%360;
    if(change.dark!==undefined)pdfDark=!pdfDark;
    drawPdfPage().catch(error=>console.warn('[XPFT charts] PDF render failed',error));
  }
  async function fitPdfPage(mode='page'){
    if(!pdfDocument)return;
    const root=$('xpftChartPdfViewer'),wrap=root&&root.querySelector('.xpftPdfCanvasWrap');
    if(!wrap)return;
    const page=await pdfDocument.getPage(pdfPageNumber);
    const base=page.getViewport({scale:1,rotation:pdfRotation});
    const availableWidth=Math.max(240,wrap.clientWidth-32);
    const availableHeight=Math.max(240,wrap.clientHeight-32);
    const widthScale=availableWidth/base.width;
    const pageScale=Math.min(widthScale,availableHeight/base.height);
    pdfScale=Math.max(.3,Math.min(6,mode==='width'?widthScale:pageScale));
    await drawPdfPage();
  }
  let localChartObjectUrl=null;
  function bindLocalPdfUpload() {
    const input=$('xpftChartPdf'),viewer=$('xpftChartPdfViewer');
    if(!input||!viewer||input.dataset.xpftBound==='1')return;
    input.dataset.xpftBound='1';
    const openFile=async(file)=>{
      if(!file)return;
      if(file.size>25*1024*1024){viewer.innerHTML='<div class="xpftPdfEmpty xpftPdfError">Локальный PDF превышает лимит 25 МБ.</div>';return;}
      if(!/application\/pdf/i.test(file.type)&&!/\.pdf$/i.test(file.name)){viewer.innerHTML='<div class="xpftPdfEmpty xpftPdfError">Нужен файл PDF.</div>';return;}
      const buffer=await file.arrayBuffer();
      if(!isValidPdfBytes(buffer)){viewer.innerHTML='<div class="xpftPdfEmpty xpftPdfError">Файл не прошёл проверку сигнатуры %PDF-.</div>';return;}
      if(activePdfAbortController)activePdfAbortController.abort();
      if(localChartObjectUrl)URL.revokeObjectURL(localChartObjectUrl);
      const pdfjs=await loadPdfJs();
      pdfDocument=await pdfjs.getDocument({data:buffer}).promise;
      pdfPageNumber=1;pdfScale=1;pdfRotation=0;pdfDark=false;
      viewer.innerHTML='<div class="xpftPdfCanvasWrap"><canvas id="xpftPdfCanvas"></canvas></div>';
      viewer.hidden=false;await drawPdfPage();fitPdfPage('page');
      const frame=viewer.closest('.xpftViewerFrame');if(frame)frame.hidden=false;
      const title=$('xpftSelectedChartTitle'),meta=$('xpftSelectedChartMeta'),name=$('xpftChartPdfName');
      if(title)title.textContent=file.name;
      if(meta)meta.textContent='Локальный PDF · '+(file.size/1048576).toFixed(1)+' МБ';
      if(name)name.textContent=file.name+' · '+(file.size/1048576).toFixed(1)+' МБ';
      selectedChart=null;renderCharts();
    };
    input.addEventListener('change',()=>openFile(input.files&&input.files[0]).catch(error=>{viewer.innerHTML='<div class="xpftPdfEmpty xpftPdfError">'+esc(error.message||error)+'</div>';}));
    viewer.addEventListener('dragover',event=>{event.preventDefault();viewer.classList.add('xpftPdfDropActive');viewer.style.outline='2px dashed var(--accent, #6aa9ff)';viewer.style.outlineOffset='-5px';});
    viewer.addEventListener('dragleave',event=>{if(!viewer.contains(event.relatedTarget)){viewer.classList.remove('xpftPdfDropActive');viewer.style.outline='';viewer.style.outlineOffset='';}});
    viewer.addEventListener('drop',event=>{
      event.preventDefault();viewer.classList.remove('xpftPdfDropActive');viewer.style.outline='';viewer.style.outlineOffset='';
      const file=event.dataTransfer&&event.dataTransfer.files&&event.dataTransfer.files[0];
      openFile(file).catch(error=>{viewer.innerHTML='<div class="xpftPdfEmpty xpftPdfError">'+esc(error.message||error)+'</div>';});
    });
  }
  function readPlan() { try{return JSON.parse(localStorage.getItem('xpft_simbrief_plan')||'null');}catch(e){return null;} }
  async function renderRouteAirportSummary(code,node) {
    if(!code||!node)return;
    node.innerHTML='<span class="hint">Загружаю METAR/TAF и ВПП…</span>';
    try {
      const [rows,runways,wx]=await Promise.all([loadAirportIndex(),loadRunways(),fetchWeather(code)]);
      const local=typeof xpftAirportData!=='undefined'?xpftAirportData:[];
      const all=[...local,...rows.filter(g=>!local.some(a=>String(a.icao||'').toUpperCase()===String(g.icao||'').toUpperCase()))];
      const a=all.find(x=>[x.icao,x.icaoCode,x.ident,x.iata].some(v=>String(v||'').toUpperCase()===code));
      const r=a?(runways.get(String(a.ident||a.icao||code).toUpperCase())||runways.get(code)||[]):[];
      const longest=r.length?Math.max(...r.map(x=>m(x.lengthFt))):0;
      const w=wx&&wx.metar?weatherLabel(wx.metar):null;
      node.innerHTML='<b>'+(w?esc(w.catLabel):'METAR нет в feed')+'</b><span>'+(w?'Ветер '+esc(w.windText)+' · видимость '+esc(w.vis):'')+'</span><span>ВПП: '+(longest?esc(fmt(longest))+' м · ':'')+(wx&&wx.taf?'TAF опубликован':'TAF не найден')+'</span>';
    } catch(e) {node.innerHTML='<span class="hint">Не удалось собрать сводку: '+esc(e.message||e)+'</span>';}
  }
  function renderRouteBrief() {
    const host=$('xpftRouteBrief');const plan=readPlan();if(!host)return;
    const key=plan?JSON.stringify([plan.dep,plan.arr,plan.aircraft,plan.flightNumber,plan.route]):'';
    if(key===lastBriefKey)return;lastBriefKey=key;
    if(!plan||(!plan.dep&&!plan.arr)){host.innerHTML='<div class="hint">Загрузи OFP в SimBrief — здесь появится брифинг вылета и прилёта.</div>';return;}
    const dep=String(plan.dep||'').toUpperCase(),arr=String(plan.arr||'').toUpperCase();
    host.innerHTML='<div class="xpftRouteBriefHead"><b>SIMBRIEF · ROUTE BRIEFING</b><span>'+esc(plan.aircraft||'Aircraft not specified')+' · '+esc(plan.flightNumber||'')+'</span></div><div class="xpftRoutePair"><button type="button" data-route-code="'+esc(dep)+'"><small>DEPARTURE</small><b>'+esc(dep||'----')+'</b><span>Открыть вылет</span></button><i>✈</i><button type="button" data-route-code="'+esc(arr)+'"><small>ARRIVAL</small><b>'+esc(arr||'----')+'</b><span>Открыть прилёт</span></button></div><div class="xpftRouteSummaries"><div data-route-summary="dep"></div><div data-route-summary="arr"></div></div><div class="hint">'+esc(plan.route||'Маршрут не указан')+'</div>';
    renderRouteAirportSummary(dep,host.querySelector('[data-route-summary="dep"]'));
    renderRouteAirportSummary(arr,host.querySelector('[data-route-summary="arr"]'));
    host.querySelectorAll('[data-route-code]').forEach(button=>button.addEventListener('click',()=>{const code=button.dataset.routeCode;const input=$('xpftAirportSearch');if(input)input.value=code;searchAirports(code,true);}));
  }
  function insertRouteBrief() {
    const tab=$('tab-charts');if(!tab||$('xpftRouteBrief'))return;
    const pageTop=tab.querySelector('.pageTop');const host=document.createElement('div');host.id='xpftRouteBrief';host.className='xpftRouteBrief';host.innerHTML='<div class="hint">Загрузи OFP в SimBrief — здесь появится брифинг вылета и прилёта.</div>';
    if(pageTop)pageTop.insertAdjacentElement('afterend',host);else tab.prepend(host);renderRouteBrief();
    const details=$('sbDetails');if(details&&window.MutationObserver){new MutationObserver(()=>{lastBriefKey='';renderRouteBrief();}).observe(details,{subtree:true,childList:true,attributes:true,characterData:true});}
    window.addEventListener('storage',()=>{lastBriefKey='';renderRouteBrief();});
    routeRefreshTimer=setInterval(()=>{renderRouteBrief();},5000);
  }
  function bindNavigation() {
    const chartsButton=document.querySelector('nav button[data-tab="charts"]');
    if(chartsButton)chartsButton.addEventListener('click',()=>{setTimeout(()=>{renderRouteBrief();if(selectedAirport&&$('xpftAirportChartArea')&&!$('xpftAirportChartArea').hidden)refreshAirportBrief(selectedAirport);},180);});
  }
  function addStyles() {
    if($('xpftChartsBriefingCss'))return;
    const style=document.createElement('style');style.id='xpftChartsBriefingCss';style.textContent=`
      #tab-charts .xpftBriefDisclosure{border:1px solid var(--line);border-radius:12px;background:var(--panel);overflow:hidden}
      #tab-charts .xpftBriefDisclosure>summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 15px;cursor:pointer;list-style:none}
      #tab-charts .xpftBriefDisclosure>summary::-webkit-details-marker{display:none}
      #tab-charts .xpftBriefDisclosure>summary b{display:block;font-size:13px}
      #tab-charts .xpftBriefDisclosure>summary small{display:block;margin-top:3px;color:var(--muted);font-size:11px}
      #tab-charts .xpftBriefDisclosureArrow{font-size:20px;color:var(--accent);transition:transform .18s}
      #tab-charts .xpftBriefDisclosure[open] .xpftBriefDisclosureArrow{transform:rotate(180deg)}
      #tab-charts .xpftBriefDisclosureBody{padding:0 12px 12px}
      #tab-charts .xpftBriefTop{gap:10px;padding:10px 2px}
      #tab-charts .xpftBriefTop h3{font-size:15px;margin:3px 0}
      #tab-charts .xpftBriefGrid{gap:9px}
      #tab-charts .xpftBriefSection{padding:11px}
      #tab-charts .xpftBriefSection h4{font-size:10px;letter-spacing:.8px;margin:0 0 8px}
      #tab-charts .xpftBriefMore{margin-top:10px;border-top:1px solid var(--line);padding-top:8px}
      #tab-charts .xpftBriefMore>summary{cursor:pointer;color:var(--muted);font-size:11px}
      #tab-charts .xpftBriefDisclaimer{font-size:10px;margin-top:8px;color:var(--muted)}
      #tab-charts .xpftChartsWorkspace{display:grid;grid-template-columns:minmax(290px,350px) minmax(0,1fr);gap:14px;align-items:start;min-height:calc(100vh - 220px)}
      #tab-charts .xpftChartsLibrary,#tab-charts .xpftChartsPreview{min-width:0;border:1px solid var(--line);border-radius:14px;background:var(--panel);padding:13px}
      #tab-charts .xpftChartsLibrary{position:sticky;top:0;max-height:calc(100vh - 185px);overflow:auto;scrollbar-width:thin}
      #tab-charts .chartsSearchRow input{max-width:none;width:100%;height:42px}
      #tab-charts .chartsSearchRow{display:grid;grid-template-columns:1fr auto}
      #tab-charts .chartsSearchRow button{min-width:72px}
      #tab-charts .chartsAirportResults{display:flex;flex-direction:column;gap:7px;max-height:260px;overflow:auto;margin-top:10px;scrollbar-width:thin}
      #tab-charts .xpftAirportResult{padding:10px;min-width:0}
      #tab-charts .xpftAirportResult b{font-size:12px;line-height:1.35;display:block}
      #tab-charts .xpftAirportResult small{font-size:10px;line-height:1.35}
      #tab-charts .xpftResultTag{font-size:10px;white-space:nowrap;color:var(--accent)}
      #tab-charts .xpftSearchCount{font-size:10px;color:var(--muted);padding:4px}
      #tab-charts .xpftQuickLine{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:11px 0}
      #tab-charts .xpftQuickLine>span{font-size:10px;color:var(--muted);width:100%;text-transform:uppercase;letter-spacing:.08em}
      #tab-charts .xpftQuickAirport{border:1px solid var(--line);background:var(--card);color:var(--text);padding:6px 8px;font-size:10px;border-radius:7px;cursor:pointer}
      #tab-charts .xpftFavourite{width:100%;margin:7px 0 12px}
      #tab-charts .xpftFavourite.active{color:#f4c95d;border-color:#9f8230}
      #tab-charts .xpftAirportArea{display:block!important}
      #tab-charts .xpftLibraryAirport{display:flex;flex-direction:column;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
      #tab-charts #xpftAirportChartArea[hidden]{display:none!important}
      #tab-charts .chartsAirportHeading{margin:0 0 2px;font-size:14px}
      #tab-charts .chartsFilterRow{gap:5px;margin:5px 0}
      #tab-charts .chartsFilterRow button{padding:7px 9px;font-size:10px}
      #tab-charts .chartsList{grid-template-columns:1fr;gap:6px;max-height:36vh;overflow:auto;padding-right:2px;scrollbar-width:thin}
      #tab-charts .chartsItem{padding:9px;gap:8px}
      #tab-charts .chartsItem b{font-size:11px;line-height:1.3}
      #tab-charts .chartsItem small{font-size:10px}
      #tab-charts .chartsCoverageNote{font-size:10px;padding:9px;margin-top:4px}
      #tab-charts .xpftGlobalCoverage{font-size:11px;line-height:1.5;padding:10px 12px}
      #tab-charts .xpftChartsPreview{display:flex;flex-direction:column;gap:12px;min-height:650px}
      #tab-charts .chartsViewerHead{margin:0 0 5px}
      #tab-charts .chartsViewerHead b{font-size:15px}
      #tab-charts .chartsPdfViewer{height:calc(100vh - 330px);min-height:440px;max-height:850px;margin:0;border-radius:10px}
      #tab-charts .xpftViewerToolbar{display:flex;justify-content:flex-end;margin-bottom:8px}
      #tab-charts .xpftViewerToolbar{gap:6px;flex-wrap:wrap;align-items:center}
      #tab-charts .xpftViewerFrame:fullscreen{position:fixed;inset:0;z-index:2147483000;background:#0b111a;padding:12px;display:flex;flex-direction:column;overflow:hidden}
      #tab-charts .xpftViewerFrame:fullscreen #xpftChartPdfViewer{height:auto;max-height:none;min-height:0;flex:1}
      #tab-charts .xpftViewerFrame:fullscreen .xpftPdfCanvasWrap{height:100%;min-height:0}
      #tab-charts .xpftViewerFrame.xpftViewerFullscreen{position:fixed;inset:0;z-index:2147483000;background:#0b111a;padding:12px;display:flex;flex-direction:column;overflow:auto}
      #tab-charts .xpftViewerFrame.xpftViewerFullscreen #xpftChartPdfViewer{height:calc(100vh - 76px);max-height:none}
      #tab-charts .xpftViewerToolbar a{font-size:11px;padding:7px 10px}
      #tab-charts .xpftApproachBrief{border:1px solid var(--line);border-radius:12px;background:var(--bg);padding:14px}
      #tab-charts .xpftBriefTop{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
      #tab-charts .xpftBriefTop h3{font-size:15px;margin:4px 0}
      #tab-charts .xpftBriefTop small{color:var(--muted)}
      #tab-charts .xpftEyebrow{font-size:9px;letter-spacing:.12em;font-weight:800;color:var(--accent)}
      #tab-charts .xpftScore{border:1px solid var(--line);border-radius:10px;padding:8px 11px;display:flex;flex-direction:column;min-width:110px;text-align:center}
      #tab-charts .xpftScore b{font-size:20px}
      #tab-charts .xpftScore span{font-size:9px;color:var(--muted)}
      #tab-charts .xpftScore.high{border-color:#c66d5e;background:rgba(198,109,94,.08)}
      #tab-charts .xpftScore.mid{border-color:#b38b3d;background:rgba(179,139,61,.08)}
      #tab-charts .xpftScore.low{border-color:#438c70;background:rgba(67,140,112,.08)}
      #tab-charts .xpftScore.neutral{opacity:.8}
      #tab-charts .xpftWeatherRefresh{font-size:10px;padding:7px 9px;white-space:nowrap}
      #tab-charts .xpftBriefGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      #tab-charts .xpftBriefSection{border:1px solid var(--line);border-radius:10px;padding:10px;min-width:0}
      #tab-charts .xpftNetworkPicker{display:flex;align-items:center;gap:8px;margin:6px 0 10px;color:var(--muted);font-size:11px}
      #tab-charts .xpftNetworkPicker select{min-width:110px;padding:6px 8px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--text)}
      #tab-charts .xpftOnlineState{font-size:10px;color:var(--muted);line-height:1.5;margin-bottom:8px}
      #tab-charts .xpftAtis{padding:8px 0;border-top:1px solid var(--line);font-size:10px;line-height:1.5;overflow-wrap:anywhere}
      #tab-charts .xpftAtis b{display:block;color:var(--accent);margin-bottom:4px}

      #tab-charts .xpftBriefSection h4{margin:0 0 8px;color:var(--accent);font-size:10px;letter-spacing:.08em}
      #tab-charts .xpftRunwayRow{display:grid;grid-template-columns:auto 1fr;gap:3px 8px;padding:7px 0;border-bottom:1px solid var(--line);font-size:11px}
      #tab-charts .xpftRunwayRow span{text-align:right}
      #tab-charts .xpftRunwayRow small{grid-column:1/-1;color:var(--muted)}
      #tab-charts .xpftWxTile{font-size:11px;line-height:1.5}
      #tab-charts .xpftWxTile>b{display:block;color:var(--accent);margin-bottom:4px}
      #tab-charts .xpftWxTile>span{display:block;color:var(--muted);font-size:10px;margin-bottom:5px}
      #tab-charts .xpftWxTile code,#tab-charts .xpftTaf code{display:block;white-space:normal;overflow-wrap:anywhere;font-size:10px;margin-top:7px;color:var(--muted)}
      #tab-charts .xpftWxSource,#tab-charts .xpftBriefDisclaimer{font-size:9px;color:var(--muted);line-height:1.45;margin-top:8px}
      #tab-charts .xpftTaf{margin-top:9px;border-top:1px solid var(--line);padding-top:7px;font-size:11px}
      #tab-charts .xpftTaf summary{cursor:pointer;color:var(--text)}
      #tab-charts .xpftTaf summary span{font-size:10px;color:var(--muted);margin-left:6px}
      #tab-charts .xpftFactor{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);font-size:10px}
      #tab-charts .xpftFactor b{text-align:right;white-space:nowrap}
      #tab-charts .xpftNotamBlock{margin-top:10px;padding:11px;border:1px solid var(--line);border-radius:10px;display:flex;gap:9px;align-items:center;flex-wrap:wrap}
      #tab-charts .xpftNotamBlock>div{flex:1;min-width:180px}
      #tab-charts .xpftNotamBlock b,#tab-charts .xpftNotamBlock small{display:block}
      #tab-charts .xpftNotamBlock small{font-size:10px;color:var(--muted);line-height:1.45;margin-top:4px}
      #tab-charts .xpftNotamBlock a,#tab-charts .xpftNotamBlock button{font-size:10px;padding:7px 9px}
      #tab-charts .xpftRouteSummaries{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}
      #tab-charts .xpftRouteSummaries>div{padding:8px;border:1px solid var(--line);border-radius:8px;font-size:10px;line-height:1.45}
      #tab-charts .xpftRouteSummaries b,#tab-charts .xpftRouteSummaries span{display:block}
      #tab-charts .xpftRouteSummaries span{color:var(--muted)}
      #tab-charts .xpftRouteBrief{padding:12px 14px;margin:0 0 12px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
      #tab-charts .xpftRouteBriefHead{display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap;font-size:10px;color:var(--muted);margin-bottom:8px}
      #tab-charts .xpftRoutePair{display:flex;gap:12px;align-items:center;max-width:420px;margin-bottom:8px}
      #tab-charts .xpftRoutePair button{flex:1;display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:8px;border:1px solid var(--line);border-radius:9px;background:var(--card);color:var(--text)}
      #tab-charts .xpftRoutePair button small{font-size:9px;color:var(--muted)}
      #tab-charts .xpftRoutePair button b{font-size:18px}
      #tab-charts .xpftRoutePair button span{font-size:9px;color:var(--accent)}
      #tab-charts .xpftAipFrame{display:block;width:100%;height:100%;min-height:430px;border:0;background:#fff}
      #tab-charts .xpftPdfCanvasWrap{width:100%;height:100%;min-height:430px;overflow:auto;display:flex;justify-content:center;align-items:flex-start;padding:12px;background:#111820}
      #tab-charts #xpftPdfCanvas{display:block;max-width:none;background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.35)}
      #tab-charts #xpftChartPdfViewer.night #xpftPdfCanvas{filter:invert(1) hue-rotate(180deg)}
      #tab-charts .xpftPdfEmpty{min-height:380px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:24px;color:var(--muted)}
      #tab-charts .xpftPdfEmpty p{max-width:620px;line-height:1.5}
      #tab-charts .xpftPdfPageLabel{font-size:10px;color:var(--muted);margin-right:auto}
      #tab-charts .xpftFaaChartFrame{display:block;width:100%;height:620px;border:1px solid var(--line);border-radius:10px;background:#fff;margin-top:9px}\n      @media(max-width:980px){#tab-charts .xpftChartsWorkspace{grid-template-columns:minmax(250px,310px) minmax(0,1fr)}#tab-charts .xpftBriefGrid{grid-template-columns:1fr}}
      @media(max-width:720px){#tab-charts .xpftRouteSummaries{grid-template-columns:1fr}#tab-charts .xpftChartsWorkspace{grid-template-columns:1fr}#tab-charts .xpftChartsLibrary{position:static;max-height:none}#tab-charts .chartsAirportResults{max-height:190px}#tab-charts .chartsPdfViewer{height:62vh;min-height:380px}}
      body.light #tab-charts .xpftChartsLibrary,body.light #tab-charts .xpftChartsPreview,body.light #tab-charts .xpftApproachBrief{background:var(--card)}
          #tab-charts .xpftPdfEmpty{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:9px;min-height:240px;padding:clamp(18px,4vw,38px);background:#111a27;color:#e6edf7;border:1px solid #29394d;border-radius:10px;font-size:13px;line-height:1.6}
      #tab-charts .xpftPdfEmpty p{margin:0;color:#aebdd0}
      #tab-charts .xpftPdfEmpty a{display:inline-flex;color:#dcecff;text-decoration:none;border:1px solid #49617c;padding:8px 11px;border-radius:8px}
      #tab-charts .xpftPdfError{border-color:#775b3b}
`;
    document.head.appendChild(style);
  }
  function init() {
    if(!document.body||!$('tab-charts'))return;
    if(window.__XPFT_CHARTS_MANAGED!==true)return;
    addStyles();installLayout();bindSearch();bindChartControls();insertRouteBrief();bindNavigation();
    const original=$('xpftAirportHeading');
    if(original&&window.MutationObserver)new MutationObserver(()=>{if(selectedAirport)updateFavouriteButton();}).observe(original,{childList:true,subtree:true,characterData:true});
    renderQuickAirports();renderRouteBrief();bindLocalPdfUpload();
    if(weatherTimer)clearInterval(weatherTimer);
    weatherTimer=setInterval(()=>{const tab=$('tab-charts'),current=selectedAirport;if(tab&&tab.classList.contains('active')&&current){const code=weatherAirportCode(current);if(!code)return;fetchWeather(code).then(wx=>{if(selectedAirport!==current)return;selectedWeather=wx;loadRunways().then(map=>{if(selectedAirport!==current)return;renderBriefing(current,map.get(String(current.ident||current.icao||code).toUpperCase())||map.get(code)||[],wx);});}).catch(()=>{});}},5*60*1000);
    loadAirportIndex().catch(()=>{});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();