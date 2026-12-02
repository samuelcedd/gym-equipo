// Pruebas de la app del gym con jsdom: unidades, metas, calculadora de discos,
// compatibilidad con datos viejos, export/import y adaptador Supabase (mock).
import { JSDOM, VirtualConsole } from "jsdom";
import fs from "node:fs";

const APP = process.argv[2] || new URL("../index.html", import.meta.url);
const RAW = fs.readFileSync(APP, "utf8");
const results = [];
let group = "";
const ok = (name, cond, extra) => { results.push({ group, name, pass: !!cond, extra }); };
const eq = (name, a, b) => { const pa = JSON.stringify(a), pb = JSON.stringify(b); ok(name, pa === pb, pa === pb ? "" : `obtenido ${pa}, esperado ${pb}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- Supabase falso compartido entre "celulares" ----
function makeServer() {
  const rows = new Map(), subs = [], upserts = [];
  return {
    rows, upserts,
    client() {
      return {
        from() {
          return {
            upsert(row) {
              const r = JSON.parse(JSON.stringify(row));
              rows.set(r.path, r.data); upserts.push(r);
              setTimeout(() => subs.forEach(cb => cb({ eventType: "UPDATE", new: r })), 30);
              return Promise.resolve({ error: null });
            },
            select() { return { eq(_c, path) { return { maybeSingle() {
              return Promise.resolve({ data: rows.has(path) ? { data: JSON.parse(JSON.stringify(rows.get(path))) } : null, error: null });
            } }; } }; }
          };
        },
        channel() {
          const ch = { cbs: [], on(_ev, _f, cb) { this.cbs.push(cb); return this; }, subscribe() { this.cbs.forEach(cb => subs.push(cb)); return this; } };
          return ch;
        }
      };
    }
  };
}

function device({ server = null, storage = null } = {}) {
  let html = RAW;
  if (server) {
    html = html.replace(/const SB_URL="[^"]*";/, 'const SB_URL="https://mock.supabase.co";')
               .replace(/const SB_KEY="[^"]*";/, 'const SB_KEY="mock-anon-key-0123456789abcdef0123456789";');
  }
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on("error", (...a) => errors.push(a.join(" ")));
  const dom = new JSDOM(html, {
    url: "https://gym.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.matchMedia = () => ({ matches: false, addEventListener() {} });
      if (storage) Object.entries(storage).forEach(([k, v]) => w.localStorage.setItem(k, JSON.stringify(v)));
      if (server) w.supabase = { createClient: () => server.client() };
    }
  });
  const w = dom.window;
  return { w, dom, errors, ev: code => w.eval(code), $: s => w.document.querySelector(s), $$: s => [...w.document.querySelectorAll(s)] };
}

function saveSet(d, exId, p, k, val, reps) {
  const row = d.$(`.ex[data-id="${exId}"] .srow[data-p="${p}"][data-k="${k}"]`);
  if (!row) throw new Error(`no hay fila ${exId}/${p}/${k}`);
  row.querySelector(".ikg").value = val === null ? "" : String(val);
  row.querySelector(".irp").value = String(reps);
  row.querySelector(".sv").click();
}
function setUnit(d, exId, p, u) {
  d.$(`.ex[data-id="${exId}"] .useg[data-p="${p}"] button[data-u="${u}"]`).click();
}
const daysAgo = (d, n) => d.ev(`(()=>{const x=parseD(TODAY);x.setDate(x.getDate()-${n});return isoDay(x);})()`);

// =====================================================================
group = "1. Carga y modo local";
{
  const d = device();
  await sleep(50);
  eq("Sin Supabase dice 'Guardado en este celular.'", d.$("#sync").textContent, "Guardado en este celular.");
  ok("Renderiza las 5 vistas sin errores", d.errors.length === 0, d.errors.join("\n"));
  ok("Plan tiene la sección Mi gym", !!d.$("#gymBox #gSave"));
  ok("Selector kg|lb|placas en ejercicios con peso", d.$$(".useg").length > 0);
  d.ev("current='mar';renderDay()");
  ok("Rueda abdominal (peso corporal) no muestra selector", !d.$('.ex[data-id="mar-rueda"] .useg'));
}

// =====================================================================
group = "2. Guardar series en kg, lb y placas";
{
  const d = device();
  d.ev("current='lun';renderDay()");
  saveSet(d, "lun-banca", "samuel", 0, 60, 8);
  eq("Serie kg en D.s", d.ev("D.s.samuel['lun-banca'][0]"), { kg: 60, reps: 8, u: "kg" });
  eq("Historial kg sin tercer elemento (compatible)", d.ev("D.w.samuel['lun-banca'].h.slice(-1)[0].s[0]"), [60, 8]);

  setUnit(d, "lun-remo", "samuel", "lb");
  eq("Unidad lb guardada en D.w[p][id].u", d.ev("D.w.samuel['lun-remo'].u"), "lb");
  const lbRow = d.$('.ex[data-id="lun-remo"] .srow[data-p="samuel"][data-k="0"]');
  eq("Fila en lb: step 1 y etiqueta lb", [lbRow.querySelector(".ikg").getAttribute("step"), lbRow.querySelector(".u").textContent], ["1", "lb"]);
  saveSet(d, "lun-remo", "samuel", 0, 135, 8);
  eq("Historial guarda [135, 8, 'lb']", d.ev("D.w.samuel['lun-remo'].h.slice(-1)[0].s[0]"), [135, 8, "lb"]);
  eq("Peso tope con su unidad (v, vu)", d.ev("[D.w.samuel['lun-remo'].v,D.w.samuel['lun-remo'].vu]"), [135, "lb"]);

  setUnit(d, "lun-jalon", "anderson", "placas");
  const plRow = d.$('.ex[data-id="lun-jalon"] .srow[data-p="anderson"][data-k="0"]');
  eq("Fila en placas: step 1 y etiqueta placa", [plRow.querySelector(".ikg").getAttribute("step"), plRow.querySelector(".u").textContent], ["1", "placa"]);
  saveSet(d, "lun-jalon", "anderson", 0, 7, 12);
  eq("Historial guarda [7, 12, 'placas']", d.ev("D.w.anderson['lun-jalon'].h.slice(-1)[0].s[0]"), [7, 12, "placas"]);
  ok("Toast muestra 'Placa 7 × 12'", d.$("#toast").textContent.includes("Placa 7 × 12"), d.$("#toast").textContent);

  // Semana: unidad original y volumen en kg
  d.ev("weekWho='all';renderWeek()");
  const wk = d.$("#v-week").textContent;
  ok("Semana muestra '60 kg × 8'", wk.includes("60 kg × 8"));
  ok("Semana muestra '135 lb × 8'", wk.includes("135 lb × 8"));
  ok("Semana muestra 'Placa 7 × 12'", wk.includes("Placa 7 × 12"));
  const st = d.ev("weekStats('samuel',weekDates(0))");
  eq("Volumen Samuel = 60×8 + 135 lb×0,4536×8 (≈970 kg)", st.vol, Math.round(60 * 8 + 135 * 0.4536 * 8));
  const sa = d.ev("weekStats('anderson',weekDates(0))");
  eq("Placas sin equivalencia no suman volumen (Anderson)", [sa.vol, sa.npl], [0, 1]);
  ok("Nota pequeña de placas sin equivalencia", wk.includes("1 serie en placas sin equivalencia no suma al volumen"));
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "3. Metas por unidad";
{
  const d = device();
  const prev = daysAgo(d, 7);
  const setH = (p, id, sets, extra = "") => d.ev(`D.w.${p}['${id}']=Object.assign({h:[{d:'${prev}',s:${JSON.stringify(sets)}}]}${extra});`);
  const meta = (p, id, k = 0) => d.ev(`(()=>{const m=metaFor(ALLEX.find(e=>e.id==='${id}'),'${p}',${k},[]);return [m.v,m.u,m.reps,m.tag];})()`);
  const metaTxt = (p, id, k = 0) => d.ev(`(()=>{const m=metaFor(ALLEX.find(e=>e.id==='${id}'),'${p}',${k},[]);return m.txt+' '+m.cv;})()`);

  setH("samuel", "lun-banca", [[60, 8], [60, 7], [60, 6], [60, 5]]);
  eq("kg barra superior: 60×8 → 62,5 kg × 6", meta("samuel", "lun-banca", 0), [62.5, "kg", 6, "up"]);
  eq("kg: 60×7 → mismo peso × 8", meta("samuel", "lun-banca", 1), [60, "kg", 8, "same"]);
  setH("samuel", "mar-sentadilla", [[100, 8]]);
  eq("kg barra inferior: +5 kg", meta("samuel", "mar-sentadilla"), [105, "kg", 6, "up"]);
  setH("lorena", "mar-sentadilla", [[12, 12]]);
  eq("Lorena goblet (mancuerna kg, salto 2): 12 → 14", meta("lorena", "mar-sentadilla"), [14, "kg", 10, "up"]);

  setH("samuel", "lun-banca", [[135, 8, "lb"]], ",{u:'lb'}");
  eq("lb barra superior: +5 lb (135 → 140)", meta("samuel", "lun-banca"), [140, "lb", 6, "up"]);
  setH("samuel", "mar-sentadilla", [[225, 8, "lb"]], ",{u:'lb'}");
  eq("lb barra inferior: +10 lb (225 → 235)", meta("samuel", "mar-sentadilla"), [235, "lb", 6, "up"]);
  setH("anderson", "mar-rumano", [[135, 12, "lb"]], ",{u:'lb'}");
  eq("Anderson rumano lb: salto mínimo +5 lb", meta("anderson", "mar-rumano"), [140, "lb", 10, "up"]);
  setH("samuel", "mie-inclinado", [[40, 12, "lb"]], ",{u:'lb'}");
  eq("lb mancuernas: +5 lb", meta("samuel", "mie-inclinado"), [45, "lb", 8, "up"]);
  setH("samuel", "mie-remo", [[100, 12, "lb"]], ",{u:'lb'}");
  eq("lb máquina sin configurar: +10 lb", meta("samuel", "mie-remo"), [110, "lb", 10, "up"]);
  setH("lorena", "mie-remo", [[100, 12, "lb"]], ",{u:'lb'}");
  eq("Lorena lb máquina: salto mínimo +5 lb", meta("lorena", "mie-remo"), [105, "lb", 10, "up"]);
  setH("lorena", "jue-hip", [[95, 12, "lb"]], ",{u:'lb'}");
  eq("Lorena lb barra: salto mínimo +5 lb (2 × 2,5)", meta("lorena", "jue-hip"), [100, "lb", 10, "up"]);

  setH("samuel", "mie-peck", [[7, 15, "placas"]], ",{u:'placas'}");
  eq("placas: +1 placa", meta("samuel", "mie-peck"), [8, "placas", 12, "up"]);
  setH("lorena", "mie-peck", [[5, 15, "placas"]], ",{u:'placas'}");
  eq("Lorena placas: +1 placa", meta("lorena", "mie-peck"), [6, "placas", 12, "up"]);

  // Cambio de unidad con historial
  setH("samuel", "lun-banca", [[100, 6]], ",{u:'lb'}");
  eq("kg→lb: 100 kg ≈ 220 lb (carga real con barra 45 y discos lb)", meta("samuel", "lun-banca"), [220, "lb", 7, "same"]);
  ok("kg→lb: avisa la conversión", metaTxt("samuel", "lun-banca").includes("Convertido: 100 kg ≈ 220 lb"), metaTxt("samuel", "lun-banca"));
  setH("samuel", "lun-banca", [[135, 8, "lb"]], ",{u:'kg'}");
  eq("lb→kg: 135 lb ≈ 60 kg real, luego +2,5 → 62,5", meta("samuel", "lun-banca"), [62.5, "kg", 6, "up"]);
  setH("samuel", "mar-ext", [[40, 12]], ",{u:'placas'}");
  eq("kg→placas sin equivalencia: meta nueva", meta("samuel", "mar-ext"), [null, "placas", 15, "new"]);
  ok("Mensaje de meta nueva en placas", metaTxt("samuel", "mar-ext").includes("Meta nueva en placas"));
  d.ev("setCfg({mach:{'mar-ext':{w:5,u:'kg',b:5}}})");
  eq("kg→placas con placa de 5 kg: 40 kg = placa 8", meta("samuel", "mar-ext"), [8, "placas", 13, "same"]);
  setH("samuel", "mar-ext", [[8, 15, "placas"]], ",{u:'kg'}");
  eq("placas→kg con equivalencia: placa 8 = 40 kg, +1 placa = 45", meta("samuel", "mar-ext"), [45, "kg", 12, "up"]);
  d.ev("setCfg({})");
  setH("samuel", "mar-ext", [[8, 15, "placas"]], ",{u:'kg'}");
  eq("placas→kg sin equivalencia: meta nueva en kg", meta("samuel", "mar-ext"), [null, "kg", 15, "new"]);

  // La meta siempre es una carga real
  d.ev("setCfg({plates:{kg:[20,10,5]}})");
  setH("samuel", "lun-banca", [[60, 8]], ",{u:'kg'}");
  eq("Sin discos pequeños: 60 → 70 kg (salto mínimo real = 2 × 5)", meta("samuel", "lun-banca"), [70, "kg", 6, "up"]);
  d.ev("setCfg({db:{kg:{min:2.5,max:40,step:2.5}}})");
  setH("samuel", "mie-inclinado", [[20, 12]], ",{u:'kg'}");
  eq("Mancuernas de 2,5 en 2,5: 20 → 22,5", meta("samuel", "mie-inclinado"), [22.5, "kg", 8, "up"]);
  d.ev("setCfg({})");

  // Pref de la persona como unidad por defecto
  d.ev("setCfg({pref:{anderson:'lb'}})");
  eq("Unidad por defecto = preferida (Anderson lb)", d.ev("unitOf(ALLEX.find(e=>e.id==='lun-banca'),'anderson')"), "lb");
  eq("Sin preferida: kg", d.ev("unitOf(ALLEX.find(e=>e.id==='lun-banca'),'lorena')"), "kg");
  d.ev("setCfg({})");

  // Render de la tarjeta con la meta y la calculadora
  setH("samuel", "lun-banca", [[60, 8]], ",{u:'kg'}");
  d.ev("current='lun';renderDay()");
  const row = d.$('.ex[data-id="lun-banca"] .srow[data-p="samuel"][data-k="0"]');
  ok("Tarjeta: 'Meta: 62,5 kg × 6'", row.querySelector(".mset").textContent.includes("Meta: 62,5 kg × 6"), row.querySelector(".mset").textContent);
  eq("Tarjeta: 'Por lado: 20 + 1,25' bajo la meta", row.querySelector(".pc").textContent, "Por lado: 20 + 1,25");
  row.querySelector(".ikg").value = "61";
  row.querySelector(".ikg").dispatchEvent(new d.w.Event("input", { bubbles: true }));
  ok("Calculadora en vivo avisa si no se arma exacto", row.querySelector(".pc").textContent.includes("no se arma exacto"), row.querySelector(".pc").textContent);
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "4. Calculadora de discos";
{
  const d = device();
  const pc = (p, id, u, v) => d.ev(`(()=>{const c=plateCalc(ALLEX.find(e=>e.id==='${id}'),'${p}','${u}',${v});return c&&[c.txt,c.exact,c.tot];})()`);
  eq("60 kg con barra de 20 → 'Por lado: 20'", pc("samuel", "lun-banca", "kg", 60), ["Por lado: 20", true, 60]);
  eq("135 lb con barra de 45 → 'Por lado: 45'", pc("samuel", "lun-banca", "lb", 135), ["Por lado: 45", true, 135]);
  eq("62,5 kg → 'Por lado: 20 + 1,25'", pc("samuel", "lun-banca", "kg", 62.5), ["Por lado: 20 + 1,25", true, 62.5]);
  eq("100 kg → 'Por lado: 25 + 15'", pc("samuel", "mar-sentadilla", "kg", 100), ["Por lado: 25 + 15", true, 100]);
  eq("225 lb → 'Por lado: 45 + 45'", pc("samuel", "mar-sentadilla", "lb", 225), ["Por lado: 45 + 45", true, 225]);
  eq("20 kg → solo la barra", pc("samuel", "lun-banca", "kg", 20), ["Solo la barra (20 kg)", true, 20]);
  eq("61 kg no exacto → la más cercana 60", pc("samuel", "lun-banca", "kg", 61), ["Por lado: 20", false, 60]);
  ok("Aviso de no exacto con texto claro", d.ev("plateCalc(ALLEX.find(e=>e.id==='lun-banca'),'samuel','kg',61).warn").includes("lo más cercano: 60 kg"));
  eq("Curl con barra EZ de 10 kg: 30 kg → 'Por lado: 10'", pc("samuel", "lun-curl", "kg", 30), ["Por lado: 10", true, 30]);
  eq("Lorena en press banca usa máquina: sin calculadora", pc("lorena", "lun-banca", "kg", 60), null);
  eq("Mancuernas: sin calculadora", pc("samuel", "mie-inclinado", "kg", 20), null);
  d.ev("setCfg({bar:{kg:15},plates:{kg:[20,10,5,2.5]}})");
  eq("Barra de 15 sin disco de 15: 52,5 no exacto → 50 = '10 + 5 + 2,5'", pc("samuel", "lun-banca", "kg", 52.5), ["Por lado: 10 + 5 + 2,5", false, 50]);
}

// =====================================================================
group = "5. Datos viejos sin unidad";
{
  const tmp = device();
  const prev = daysAgo(tmp, 7), prev2 = daysAgo(tmp, 14);
  const old = {
    "lun-banca": { v: 70, d: prev, f: 60, fd: prev2, h: [{ d: prev2, s: [[60, 8], [60, 8]] }, { d: prev, s: [[70, 8], [70, 6]] }] },
    "mar-rueda": { h: [{ d: prev, s: [[null, 10]] }] }
  };
  const d = device({ storage: { "w2:samuel": old, "me": "samuel" } });
  await sleep(30);
  eq("Unidad de datos viejos = kg", d.ev("unitOf(ALLEX.find(e=>e.id==='lun-banca'),'samuel')"), "kg");
  eq("Meta con datos viejos: 70×8 → 72,5 kg", d.ev("metaFor(ALLEX.find(e=>e.id==='lun-banca'),'samuel',0,[]).v"), 72.5);
  d.ev("current='lun';renderDay()");
  ok("Tarjeta muestra 'Último' con kg", d.$('.ex[data-id="lun-banca"] .prow.me .last').textContent.includes("70 kg × 8 · 70 kg × 6"));
  d.ev("progDay='lun';renderProgress()");
  const pg = d.$("#v-prog").textContent;
  ok("Progreso: celda '70 kg × 8'", pg.includes("70 kg × 8"));
  ok("Progreso: total '+10 kg'", pg.includes("+10 kg"));
  ok("Ejercicios principales: '60 kg → 70 kg +17%'", pg.includes("60 kg → 70 kg +17%"));
  ok("Rueda (peso corporal) sigue funcionando", d.ev("metaFor(ALLEX.find(e=>e.id==='mar-rueda'),'samuel',0,[]).reps") === 12);
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "6. Progreso con unidades mezcladas";
{
  const d = device();
  const p2 = daysAgo(d, 14), p1 = daysAgo(d, 7);
  d.ev(`D.w.samuel['lun-banca']={f:60,fd:'${p2}',v:140,vu:'lb',d:'${p1}',h:[{d:'${p2}',s:[[60,8]]},{d:'${p1}',s:[[140,8,'lb']]}]}`);
  d.ev(`D.w.anderson['lun-banca']={f:100,fu:'lb',fd:'${p2}',v:120,vu:'lb',d:'${p1}',h:[{d:'${p2}',s:[[100,8,'lb']]},{d:'${p1}',s:[[120,8,'lb']]}]}`);
  d.ev(`D.w.lorena['lun-banca']={f:5,fu:'placas',fd:'${p2}',v:7,vu:'placas',d:'${p1}',h:[{d:'${p2}',s:[[5,12,'placas']]},{d:'${p1}',s:[[7,12,'placas']]}]}`);
  d.ev("progDay='lun';renderProgress()");
  const pg = d.$("#v-prog").textContent;
  ok("Mismo ejercicio kg→lb: diferencia convertida a kg (+3,5 kg)", pg.includes("+3,5 kg"), pg.match(/Press banca[^]*?Anderson/)?.[0]);
  ok("lb→lb: '+20 lb'", pg.includes("+20 lb"));
  ok("Placas: 'Placa 7 × 12' y '+2 placas'", pg.includes("Placa 7 × 12") && pg.includes("+2 placas"));
  const g = d.ev("gainOf(ALLEX.find(e=>e.id==='lun-banca'),D.w.samuel['lun-banca'])");
  ok("% mejora convertido a kg: 60 kg → 140 lb = +5,8%", Math.abs(g - (140 * 0.4536 - 60) / 60 * 100) < 0.01, g);
  ok("Principales muestran '60 kg → 140 lb'", pg.includes("60 kg → 140 lb"));
  ok("Principales muestran 'Placa 5 → Placa 7'", pg.includes("Placa 5 → Placa 7"));
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "7. Mi gym (UI)";
{
  const d = device();
  const box = d.$("#gymBox");
  box.querySelector('#gPref .seg[data-p="anderson"] button[data-u="lb"]').click();
  box.querySelector("#gBarKg").value = "15";
  box.querySelector("#gPlKg").value = "20, 10, 5 2,5;1,25";
  box.querySelector("#gDbLbStep").value = "2.5";
  const mrow = box.querySelector('.mrow[data-id="mar-ext"]');
  mrow.querySelector(".mw").value = "10"; mrow.querySelector(".mu").value = "lb"; mrow.querySelector(".mb").value = "15";
  box.querySelector("#gSave").click();
  eq("Preferida guardada", d.ev("D.g.pref.anderson"), "lb");
  eq("Barra olímpica 15 kg", d.ev("D.g.bar.kg"), 15);
  eq("Discos kg parseados (comas decimales)", d.ev("D.g.plates.kg"), [20, 10, 5, 2.5, 1.25]);
  eq("Salto mancuernas lb", d.ev("D.g.db.lb.step"), 2.5);
  eq("Máquina: placa de 10 lb, placa 1 = 15 lb", d.ev("D.g.mach['mar-ext']"), { w: 10, u: "lb", b: 15 });
  eq("Placa 3 de esa máquina = 35 lb ≈ 15,876 kg", d.ev("Math.round(toKg(3,'placas',ALLEX.find(e=>e.id==='mar-ext'))*1000)/1000"), 15.876);
  eq("Guardado local en g2", JSON.parse(d.w.localStorage.getItem("g2")).bar.kg, 15);
  ok("Lista de máquinas no incluye cardio", !box.querySelector('.mrow[data-id="mie-cardio"]'));
  ok("Lista incluye press banca por la máquina de Lorena", !!d.$('#gymBox .mrow[data-id="lun-banca"]'));
  // El formulario sin guardar sobrevive a un re-render
  d.$("#gymBox #gBarLb").value = "35"; d.$("#gymBox").dispatchEvent(new d.w.Event("input", { bubbles: true }));
  d.ev("renderAll()");
  eq("Cambios sin guardar se conservan al re-renderizar", d.$("#gymBox #gBarLb").value, "35");
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "8. Export → import";
{
  const a = device();
  a.ev("current='lun';renderDay()");
  setUnit(a, "lun-remo", "samuel", "lb");
  saveSet(a, "lun-remo", "samuel", 0, 135, 8);
  setUnit(a, "lun-jalon", "lorena", "placas");
  a.ev("setCfg({pref:{lorena:'lb'},bar:{kg:15},mach:{'lun-jalon':{w:5,u:'kg',b:5}},at:new Date().toISOString()});persist('g')");
  const html = a.ev("buildExport()");
  ok("El archivo exportado lleva la config (g) en el seed", /"g":\{"pref":\{"lorena":"lb"\}/.test(html));
  ok("El archivo exportado no lleva el script de Supabase CDN", !html.includes("cdn.jsdelivr.net/npm/@supabase"));
  const b = device();
  const n = b.ev(`mergeIn(readSeed(${JSON.stringify(html)}))`);
  ok("Import combina datos", n > 0, n);
  eq("Import conserva serie en lb", b.ev("D.w.samuel['lun-remo'].h.slice(-1)[0].s[0]"), [135, 8, "lb"]);
  eq("Import conserva unidad elegida y peso tope", b.ev("[D.w.samuel['lun-remo'].u,D.w.samuel['lun-remo'].v,D.w.samuel['lun-remo'].vu]"), ["lb", 135, "lb"]);
  eq("Import conserva unidad sin historial (Lorena placas)", b.ev("D.w.lorena['lun-jalon'].u"), "placas");
  eq("Import conserva configuración", b.ev("[D.g.pref.lorena,D.g.bar.kg,D.g.mach['lun-jalon'].w]"), ["lb", 15, 5]);
  // Abrir el archivo exportado como app: el seed se aplica solo
  const c = device(); c.dom.window.close();
  const opened = new JSDOM(html, { url: "https://otro.test/", runScripts: "dangerously", beforeParse(w) { w.HTMLElement.prototype.scrollIntoView = () => {}; } });
  await sleep(30);
  eq("Archivo exportado abierto: aplica seed con unidades", opened.window.eval("[D.w.samuel['lun-remo'].u,D.g.bar.kg]"), ["lb", 15]);
  // Import de un archivo viejo (v1, sin unidades ni g)
  const old = { v: 1, at: "2026-01-01T00:00:00Z", w: { samuel: { "lun-banca": { v: 50, d: "2026-01-01", f: 50, fd: "2026-01-01", h: [{ d: "2026-01-01", s: [[50, 8]] }] } } }, c: {} };
  const d2 = device();
  d2.ev(`mergeIn(${JSON.stringify(old)})`);
  eq("Archivo v1 sin unidades se importa como kg", d2.ev("[D.w.samuel['lun-banca'].v,D.w.samuel['lun-banca'].vu||'kg',unitOf(ALLEX.find(e=>e.id==='lun-banca'),'samuel')]"), [50, "kg", "kg"]);
  eq("Archivo v1 no toca la configuración", d2.ev("D.g.bar.kg"), 20);
  ok("Sin errores de consola", a.errors.length + b.errors.length + d2.errors.length === 0, [...a.errors, ...b.errors, ...d2.errors].join("\n"));
}

// =====================================================================
group = "9. Adaptador Supabase (mock: upsert + realtime)";
{
  const server = makeServer();
  const A = device({ server }), B = device({ server });
  await sleep(80);
  eq("Dice 'Progreso compartido: se guarda para el equipo.'", A.$("#sync").textContent, "Progreso compartido: se guarda para el equipo.");
  A.ev("current='lun';renderDay()"); B.ev("current='lun';renderDay()");
  setUnit(A, "lun-banca", "samuel", "lb");
  saveSet(A, "lun-banca", "samuel", 0, 135, 8);
  await sleep(60);
  const today = A.ev("TODAY");
  const sDoc = server.rows.get(`s/${today}~samuel`), wDoc = server.rows.get("w/samuel");
  eq("Upsert s/<fecha>~samuel con unidad", sDoc && sDoc["lun-banca"][0], { kg: 135, reps: 8, u: "lb" });
  eq("Upsert w/samuel con [135, 8, 'lb'] y u", wDoc && [wDoc["lun-banca"].u, wDoc["lun-banca"].h.slice(-1)[0].s[0]], ["lb", [135, 8, "lb"]]);
  ok("Upsert incluye updated_at", server.upserts.every(r => typeof r.updated_at === "string"));
  await sleep(2000); // softRender espera 1,5 s sin toques
  eq("Realtime: el otro celular recibe la serie", B.ev("D.s.samuel['lun-banca'][0]"), { kg: 135, reps: 8, u: "lb" });
  const bRow = B.$('.ex[data-id="lun-banca"] .srow[data-p="samuel"][data-k="0"]');
  ok("Realtime: la fila aparece guardada sola en el otro celular", bRow && bRow.classList.contains("done") && bRow.querySelector(".ikg").value === "135", bRow && bRow.outerHTML.slice(0, 200));
  ok("Realtime: el selector del otro celular pasa a lb", B.$('.ex[data-id="lun-banca"] .useg[data-p="samuel"] [aria-pressed="true"]').dataset.u === "lb");
  // Config compartida
  const box = A.$("#gymBox"); box.querySelector("#gBarLb").value = "35"; box.querySelector("#gSave").click();
  await sleep(60);
  eq("Upsert cfg/gym", server.rows.get("cfg/gym") && server.rows.get("cfg/gym").bar.lb, 35);
  await sleep(2000);
  eq("Realtime: config llega al otro celular", B.ev("D.g.bar.lb"), 35);
  // Un celular nuevo lee todo al abrir
  const C = device({ server });
  await sleep(120);
  eq("Celular nuevo carga w, s y cfg desde Supabase", C.ev("[D.w.samuel['lun-banca'].u,D.s.samuel['lun-banca'][0].kg,D.g.bar.lb]"), ["lb", 135, 35]);
  // Eco de una escritura propia vieja no pisa una más nueva
  saveSet(A, "lun-banca", "samuel", 1, 135, 7);
  saveSet(A, "lun-banca", "samuel", 2, 135, 6);
  await sleep(2200);
  eq("Ecos no borran series recientes", A.ev("D.s.samuel['lun-banca'].filter(Boolean).length"), 3);
  ok("Sin errores de consola en ningún celular", A.errors.length + B.errors.length + C.errors.length === 0, [...A.errors, ...B.errors, ...C.errors].join("\n"));
}

// =====================================================================
group = "10. Registrar series de días pasados";
{
  const server = makeServer();
  const d = device({ server });
  await sleep(80);
  const today = d.ev("TODAY"), w1 = daysAgo(d, 7), w2 = daysAgo(d, 14);
  const dayKey = d.ev(`jsDayToKey[parseD('${w1}').getDay()]`);
  const exId = d.ev(`DAYS.find(x=>x.key==='${dayKey}').ex?.find(e=>!e.cardio)?.id||null`);
  ok("Barra 'Registrar para' visible con la fecha de hoy", d.$("#recDate") && d.$("#recDate").value === today && d.$("#recDate").max === today);
  const pick = v => { const i = d.$("#recDate"); i.value = v; i.dispatchEvent(new d.w.Event("change", { bubbles: true })); };
  pick(w1);
  eq("Al elegir una fecha pasada se muestra la rutina de ese día", d.ev("current"), dayKey);
  ok("Aviso visible del día que se está anotando", d.$("#recBar").classList.contains("past") && d.$("#recBar").textContent.includes("Estás anotando el"));
  if (exId) {
    const before = server.upserts.length;
    saveSet(d, exId, "samuel", 0, 20, 12);
    await sleep(60);
    eq("La serie queda en el historial con la fecha pasada", d.ev(`D.w.samuel['${exId}'].h.find(h=>h.d==='${w1}').s[0]`), [20, 12]);
    eq("No toca las series de hoy (D.s)", d.ev(`D.s.samuel['${exId}']||null`), null);
    const paths = server.upserts.slice(before).map(r => r.path);
    ok("Sube w/samuel y no el doc del día de hoy", paths.includes("w/samuel") && !paths.some(x => x.startsWith("s/")), paths.join(","));
    ok("El toast dice para qué día se guardó", d.$("#toast").textContent.includes("guardada para el"));
    ok("En fecha pasada no arranca el descanso", d.$("#timer").hidden);
    ok("La fila queda marcada como hecha", d.$(`.ex[data-id="${exId}"] .srow[data-p="samuel"][data-k="0"]`).classList.contains("done"));
    // Fecha aún más vieja: se vuelve el peso de inicio, el actual no cambia
    pick(w2);
    saveSet(d, exId, "samuel", 0, 16, 10);
    eq("Historial ordenado por fecha", d.ev(`D.w.samuel['${exId}'].h.map(h=>h.d)`), [w2, w1]);
    eq("Inicio = la sesión más antigua; actual = la más reciente", d.ev(`[D.w.samuel['${exId}'].f,D.w.samuel['${exId}'].fd,D.w.samuel['${exId}'].v,D.w.samuel['${exId}'].d]`), [16, w2, 20, w1]);
    // Volver a hoy: la meta usa la semana anterior
    d.$("#recToday").click();
    eq("Volver a hoy", [d.ev("REC"), d.ev("current")], [today, d.ev("todayKey")]);
    d.ev(`current='${dayKey}';renderDay()`);
    const m = d.ev(`(()=>{const m=metaFor(ALLEX.find(e=>e.id==='${exId}'),'samuel',0,[]);return [m.v,m.tag];})()`);
    ok("La meta de hoy se basa en lo anotado la semana anterior (sube)", m[1] === "up" && m[0] > 20, JSON.stringify(m));
    // Semana anterior en la vista Semana
    d.ev("weekWho='samuel';weekOff=-1;renderWeek()");
    ok("La semana pasada muestra la serie anotada", d.$("#v-week").textContent.includes("20 kg × 12"));
    // Desmarcar una serie pasada la quita del historial
    pick(w2);
    d.$(`.ex[data-id="${exId}"] .srow[data-p="samuel"][data-k="0"] .sv`).click();
    eq("Desmarcar en fecha pasada la borra del historial", d.ev(`D.w.samuel['${exId}'].h.map(h=>h.d)`), [w1]);
  }
  pick("2999-01-01");
  eq("Una fecha futura se corrige a hoy", d.ev("REC"), today);
  d.ev(`REC='${w1}';current='mie';renderDay()`);
  ok("El cardio en fecha pasada no se puede marcar", d.$('.ex[data-id="mie-cardio"]').textContent.includes("El cardio se marca el mismo día"));
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "11. Unidad por confirmar y peso propio de máquinas";
{
  const d = device();
  const prev = daysAgo(d, 7);
  d.ev(`D.w.samuel['mie-peck']={u:'lb',uConfirm:false,ut:'2026-01-01',v:130,vu:'lb',d:'${prev}',f:130,fu:'lb',fd:'${prev}',h:[{d:'${prev}',s:[[130,10,'lb'],[100,10,'lb']]}]}`);
  d.ev(`D.w.samuel['mie-face']={u:'lb',uConfirm:false,ut:'2026-01-01',v:49,vu:'lb',d:'${prev}',f:49,fu:'lb',fd:'${prev}',h:[{d:'${prev}',s:[[49,15,'lb']]}]}`);
  d.ev(`D.w.samuel['sab-rueda']={uConfirm:false,ut:'2026-01-01',h:[{d:'${prev}',s:[[null,8]]}]}`);
  d.ev("current='mie';renderDay()");
  const conf = id => d.$(`.ex[data-id="${id}"] .prow[data-x], .ex[data-id="${id}"] .uconf`);
  ok("Aviso 'Confirma la unidad en el gym' en la tarjeta", d.$('.ex[data-id="mie-peck"] .uconf')?.textContent.includes("Confirma la unidad en el gym: kg / lb / placas"));
  setUnit(d, "mie-peck", "samuel", "lb");
  ok("Tocar la misma unidad la confirma y quita el aviso", d.ev("D.w.samuel['mie-peck'].uConfirm") === undefined && !d.$('.ex[data-id="mie-peck"] .uconf'));
  eq("Confirmar no cambia el registro", d.ev("D.w.samuel['mie-peck'].h[0].s[0]"), [130, 10, "lb"]);
  setUnit(d, "mie-face", "samuel", "kg");
  eq("Unidad por confirmar y tocar otra: corrige la etiqueta sin convertir", d.ev("[D.w.samuel['mie-face'].h[0].s[0],D.w.samuel['mie-face'].u,D.w.samuel['mie-face'].vu||'kg',D.w.samuel['mie-face'].uConfirm]"), [[49, 15], "kg", "kg", undefined]);
  ok("Ya confirmada: cambiar de unidad otra vez sí convierte la meta", (() => { setUnit(d, "mie-face", "samuel", "lb"); return d.ev("D.w.samuel['mie-face'].h[0].s[0][0]") === 49 && d.ev("metaFor(ALLEX.find(e=>e.id==='mie-face'),'samuel',0,[]).cv").includes("49 kg"); })());
  d.ev("current='sab';renderDay()");
  ok("Core por confirmar muestra botón 'Está bien'", !!d.$('.ex[data-id="sab-rueda"] .uok'));
  d.$('.ex[data-id="sab-rueda"] .uok').click();
  ok("'Está bien' confirma el registro", d.ev("D.w.samuel['sab-rueda'].uConfirm") === undefined && !d.$('.ex[data-id="sab-rueda"] .uconf'));
  // Mi gym: peso propio de máquinas de discos
  const box = d.$("#gymBox");
  ok("Mi gym tiene la sección de máquinas de carga con discos", !!box.querySelector('#gOwn .mrow[data-id="mar-prensa"]'));
  ok("Prensa ya no aparece entre las máquinas de pila", !box.querySelector('#gMach .mrow[data-id="mar-prensa"]'));
  box.querySelector('#gOwn .mrow[data-id="mar-prensa"] .ow').value = "60";
  box.querySelector("#gSave").click();
  eq("Peso propio guardado en la config", d.ev("D.g.own['mar-prensa']"), 60);
  d.ev("current='mar';renderDay()");
  ok("La tarjeta de prensa dice que se anotan solo los discos", d.$('.ex[data-id="mar-prensa"]').textContent.includes("Anota solo los discos, sin el peso de la máquina (la máquina pesa 60 kg)"));
  const html = d.ev("buildExport()"), b = device();
  b.ev(`mergeIn(readSeed(${JSON.stringify(html)}))`);
  eq("Export/import conserva peso propio", b.ev("D.g.own['mar-prensa']"), 60);
  ok("Sin errores de consola", d.errors.length + b.errors.length === 0, [...d.errors, ...b.errors].join("\n"));
}

// =====================================================================
group = "12. Color por persona y frase del día";
{
  // Contraste AA de los tokens tal como están en el CSS (claro y los dos bloques oscuros)
  const css = RAW.match(/<style>([\s\S]*?)<\/style>/)[1];
  const block = re => (css.match(re) || [, ""])[1];
  const tok = (b, n) => (b.match(new RegExp("--" + n + ":\\s*(#[0-9A-Fa-f]{6})")) || [])[1];
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const light = block(/:root\{([\s\S]*?)\n\}/), darkMq = block(/:root:not\(\[data-theme="light"\]\)\{([\s\S]*?)\}/), darkAttr = block(/:root\[data-theme="dark"\]\{([\s\S]*?)\}/);
  const EXP = { samuel: ["#1F5FAD", "#6BA2E8"], anderson: ["#C2410C", "#FF8A4C"], lorena: ["#7B3FA0", "#C39BE0"], nayaira: ["#0F766E", "#4FD1C5"], alejandro: ["#9F1239", "#FB7185"], paula: ["#4D7C0F", "#A3E635"] };
  for (const [p, [cl, cd]] of Object.entries(EXP)) {
    eq(`Token ${p} en claro y en los dos bloques oscuros`, [tok(light, "c-" + p), tok(darkMq, "c-" + p), tok(darkAttr, "c-" + p)].map(x => x && x.toUpperCase()), [cl, cd, cd]);
    const rl = ratio(tok(light, "me-ink") || "#FFFFFF", cl), rd = ratio(tok(darkMq, "me-ink"), cd), ra = ratio(tok(darkAttr, "me-ink"), cd);
    ok(`Contraste AA ${p}: claro ${rl.toFixed(2)}, oscuro ${rd.toFixed(2)}`, rl >= 4.5 && rd >= 4.5 && ra >= 4.5);
  }
  ok("--me se anima 200 ms y respeta reduced-motion", /transition:--me \.2s/.test(css) && /@property --me/.test(css) && /prefers-reduced-motion:reduce\)\{\*\{transition:none!important\}/.test(css));
  ok("Los discos de los días no usan --me", !/\.disc\{[^}]*--me/.test(css) && RAW.includes('c:"var(--p-red)"'));

  const d = device();
  eq("Al cargar, data-me = persona guardada", d.w.document.documentElement.getAttribute("data-me"), "samuel");
  for (const p of ["anderson", "lorena", "nayaira", "alejandro", "paula", "samuel"]) {
    d.$(`#who button[data-p="${p}"]`).click();
    ok(`Cambiar a ${p}: data-me y saludo`, d.w.document.documentElement.getAttribute("data-me") === p && d.$("#toast").textContent === d.ev(`MOTIVA.${p}.hola`), d.$("#toast").textContent);
  }
  ok("Hero de Comida, Progreso y Plan con el color de la persona", ["#v-food", "#v-prog", "#v-plan"].every(s => d.$(s + " .hero").classList.contains("mine")));
  d.ev("weekWho='all';renderWeek()");
  eq("Semana 'Todos': un punto de color por persona en el resumen", d.$$("#v-week .wsum .dot").map(x => x.getAttribute("style")), ["--dc:var(--c-samuel)", "--dc:var(--c-anderson)", "--dc:var(--c-lorena)", "--dc:var(--c-nayaira)", "--dc:var(--c-alejandro)", "--dc:var(--c-paula)"]);
  ok("Progreso: puntos de color junto a cada nombre", d.$$("#v-prog .dot").length >= 9);
  ok("La fila (tú) y el botón Guardar usan la clase de la persona activa", !!d.$(".prow.me .sv"));

  // Frase determinista por fecha y persona
  d.ev("current='mie';renderDay()");
  const f1 = d.$("#frase .fq").textContent, d2 = device();
  d2.ev("current='mie';renderDay()");
  eq("Misma frase al recargar (mismo día y persona)", d2.$("#frase .fq").textContent, f1);
  const pick = (p, date) => d.ev(`(()=>{const L=MOTIVA.${p}.frases;return hashN('${date}|${p}')%L.length;})()`);
  const week = ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"];
  ok("La frase cambia según el día", new Set(week.map(x => pick("samuel", x))).size >= 3);
  ok("La frase cambia según la persona", new Set(["samuel", "anderson", "lorena"].map(p => d.ev(`fraseHoy('${p}').t`))).size === 3);
  let prevT = d.$("#frase .fq").textContent, rep = 0, seenScene = null;
  for (let i = 0; i < 12; i++) {
    d.$('#frase [data-f="otra"]').click();
    const t = d.$("#frase .fq").textContent; if (t === prevT) rep++; prevT = t;
    const a = d.$("#frase .fb a"); if (a && !seenScene) seenScene = a.getAttribute("href");
  }
  eq("'Otra frase' no repite seguidas", rep, 0);
  let prevJ = null, repJ = 0;
  for (let i = 0; i < 10; i++) { d.$('#frase [data-f="chiste"]').click(); const j = d.$("#frase .fj").textContent; if (j === prevJ) repJ++; prevJ = j; }
  ok("'Un chiste' muestra el chiste con emoji y no repite seguidos", repJ === 0 && prevJ.startsWith("😄 "));
  ok("'Ver escena' es una búsqueda de YouTube bien codificada", !!seenScene && seenScene.startsWith("https://www.youtube.com/results?search_query=") && d.ev(`MOTIVA.samuel.frases.some(f=>f.s&&'${seenScene}'.endsWith(encodeURIComponent(f.s)))`), seenScene);
  ok("Las frases sin escena no muestran el botón", d.ev("MOTIVA.samuel.frases.filter(f=>!f.s).length") > 0 && (() => { for (let i = 0; i < 6; i++) { if (!d.ev("fraseHoy('samuel').s")) return !d.$("#frase .fb a"); d.$('#frase [data-f="otra"]').click(); } return false; })());
  ok("Ningún link de escena tiene IDs de video", !/youtube\.com\/watch|youtu\.be\//.test(RAW));

  // Modo post-turno de Lorena: solo frases post-turno
  d.$('#who button[data-p="lorena"]').click();
  d.ev("D.s.lorena=Object.assign({},D.s.lorena,{_post:true});renderDay()");
  const post = d.ev("MOTIVA.lorena.post.map(f=>f.t)");
  let allPost = true;
  for (let i = 0; i < 5; i++) { if (!post.includes(d.$("#frase .fq").textContent)) allPost = false; d.$('#frase [data-f="otra"]').click(); }
  ok("Post-turno: solo frases de la lista post-turno", allPost && d.$("#frase .fw").textContent.startsWith("Post-turno"));
  d.ev("D.s.lorena=Object.assign({},D.s.lorena,{_post:false});renderDay()");
  ok("Sin post-turno vuelven las frases normales", d.ev("MOTIVA.lorena.frases.map(f=>f.t)").includes(d.$("#frase .fq").textContent));

  // Sesión completa: toast una sola vez
  const s = device();
  s.ev("current='lun';renderDay()");
  s.ev(`DAYS.find(x=>x.key==='lun').ex.forEach(e=>{const n=setsOf(e,'samuel');D.s.samuel[e.id]=Array.from({length:n},()=>({kg:10,reps:10,u:'kg'}));});D.s.samuel['lun-tricep'][2]=null;renderDay()`);
  saveSet(s, "lun-tricep", "samuel", 2, 30, 10);
  const fin = s.ev("MOTIVA.samuel.fin");
  ok("Al completar todas las series sale el toast de sesión completa", fin.some(x => s.$("#toast").textContent === "Samuel: " + x), s.$("#toast").textContent);
  s.$('.ex[data-id="lun-tricep"] .srow[data-p="samuel"][data-k="2"] .sv').click();
  saveSet(s, "lun-tricep", "samuel", 2, 30, 10);
  ok("Desmarcar y volver a completar no lo repite", s.$("#toast").textContent.includes("guardada"), s.$("#toast").textContent);
  ok("Sin errores de consola", d.errors.length + d2.errors.length + s.errors.length === 0, [...d.errors, ...d2.errors, ...s.errors].join("\n"));
}

// =====================================================================
group = "13. Nayaira: rutina propia, nivel principiante y extras";
{
  const d = device();
  eq("PEOPLE incluye a Nayaira", d.ev("PEOPLE.slice(0,4)"), ["samuel", "anderson", "lorena", "nayaira"]);
  eq("Docs de Supabase de Nayaira", d.ev("[docPath('w','nayaira'),docPath('c','nayaira'),docPath('s','nayaira')]"), ["w/nayaira", "c/nayaira", "s/" + d.ev("TODAY") + "~nayaira"]);
  eq("Nivel por defecto en cfg", d.ev("D.g.nivel"), { samuel: "intermedio", anderson: "intermedio", lorena: "principiante", nayaira: "principiante", paula: "principiante" });
  eq("Botón de tema solo con ícono y con nombre accesible", [d.$("#themeBtn").textContent, !!d.$("#themeBtn").getAttribute("aria-label")], ["◐", true]);
  ok("Selector de nombre con scroll horizontal si no cabe", /\.who-switch\{[^}]*overflow-x:auto/.test(RAW));

  // Su rutina: martes a sábado, lunes y domingo de descanso
  eq("routineOf: Nayaira tiene rutina propia", d.ev("[routineOf('nayaira')===DAYS_NAYAIRA,rkey('nayaira')]"), [true, "nayaira"]);
  const nayIds = d.ev("DAYS_NAYAIRA.flatMap(x=>(x.ex||[]).map(e=>e.id))");
  ok("Ids con prefijo nay-, sin repetir, con fase y tipo", nayIds.length === 30 && nayIds.every(i => i.startsWith("nay-")) && new Set(nayIds).size === nayIds.length && d.ev("DAYS_NAYAIRA.flatMap(x=>x.ex||[]).every(e=>PH[e.id]&&ITYPE[e.id]&&e.steps.length>=3&&e.steps.length<=5)"), nayIds.join(","));
  d.$('#who button[data-p="nayaira"]').click();
  ok("Cambiar a Nayaira: data-me, botón activo y saludo", d.w.document.documentElement.getAttribute("data-me") === "nayaira" && d.$('#who button[data-p="nayaira"]').getAttribute("aria-pressed") === "true" && d.$("#toast").textContent === "¡Vamos, Nayaira! 💚");
  eq("Discos de días con SU rutina", d.$$("#plates .plate").map(b => b.getAttribute("aria-label")), ["Lunes: Descanso", "Martes: Glúteo + pierna A", "Miércoles: Pecho + bíceps", "Jueves: ABS + Core", "Viernes: Glúteo + pierna B", "Sábado: Espalda + tríceps + hombros", "Domingo: Descanso"]);
  d.ev("current='mar';REC=TODAY;renderDay()");
  eq("Martes: los 6 ejercicios de la tabla", d.$$("#dayView .ex h3").map(h => h.textContent), ["Hip thrust", "Sentadilla búlgara", "Prensa horizontal", "Flexión de rodilla sentada", "Máquina abductora", "Elevación de talones / tibial"]);
  ok("En cada tarjeta solo aparece su fila y va marcada (tú)", d.$$("#dayView .srow").every(r => r.dataset.p === "nayaira") && d.$('.ex[data-id="nay-hip"] .prow').classList.contains("me") && d.$('.ex[data-id="nay-hip"] .prow .pname').textContent.includes("Nayaira (tú)"));
  ok("Clases grupales del martes", d.$("#dayView .clases").textContent.includes("Glúteo XP · 6:00 a. m.") && d.$("#dayView .clases").textContent.includes("Cyclingtech · 7:00 a. m."));
  ok("Reutiliza pasos y video del equipo (hip thrust)", d.ev("ALLEX.find(e=>e.id==='nay-hip').steps===TEAMEX['jue-hip'].steps") && d.ev("vidUrl(ALLEX.find(e=>e.id==='nay-hip'))").endsWith(encodeURIComponent("Hip thrust técnica correcta")));
  ok("No comparte la máquina del equipo en Mi gym", d.ev("mkey('nay-pressmaq')") === "nay-pressmaq" && !!d.$('#gymBox .mrow[data-id="nay-pressmaq"]') && d.$('#gymBox .mrow[data-id="nay-pressmaq"] .nm').textContent === "Press de pecho sentado (Nayaira)");
  const clsOf = k => d.ev(`(routineOf('nayaira').find(x=>x.key==='${k}').cls||[]).join(' | ')`);
  eq("Clases de cada día", ["mie", "jue", "vie", "sab"].map(clsOf), ["Crossfit / Functional · 6:00 a. m. | Rumba · 8:00 a. m.", "Pilates · 7:00 a. m. | Stretching / Bridge · 7:00 a. m.", "Glúteo · 6:00 p. m.", "Danzika · 9:00 a. m."]);
  d.ev("current='jue';renderDay()");
  eq("Jueves: core con los 5 de la tabla", d.$$("#dayView .ex h3").map(h => h.textContent), ["Dead bug", "Plancha", "Bicicleta", "Crunch", "Elevaciones laterales de piernas"]);
  ok("Jueves: todo peso corporal, sin selector de unidad", !d.$("#dayView .useg"));
  d.ev("current='sab';renderDay()");
  ok("Sábado: push down y fondos por separado", d.$$("#dayView .ex h3").map(h => h.textContent).join("|") === "Jalón al pecho|Remo sentado en máquina|Press de hombro agarre abierto|Face pull|Elevaciones laterales|Push down con polea|Fondos en banco");
  d.ev("current='lun';renderDay()");
  ok("Lunes: descanso", d.$("#dayView .card h3").textContent === "Hoy recuperas" && !d.$("#dayView .ex"));

  // Principiante (en la rutina del equipo, con Lorena): variantes de BEGINNER
  d.$('#who button[data-p="lorena"]').click();
  d.ev("current='lun';REC=TODAY;renderDay()");
  ok("BEGINNER reemplaza a LOR", d.ev("typeof BEGINNER==='object'&&typeof LOR==='undefined'"));
  const prow = (id, p) => d.$$(`.ex[data-id="${id}"] .prow`).find(r => r.querySelector(`.srow[data-p="${p}"]`));
  eq("Principiante: press banca → 3 × 10–12", prow("lun-banca", "lorena").querySelector(".preps").textContent, "3 × 10–12");
  ok("Principiante: nota con la variante en máquina", prow("lun-banca", "lorena").querySelector(".pnote").textContent.includes("Press de pecho en máquina"));
  eq("Principiante: banca en máquina, sin calculadora de discos", d.ev("[typeOf(ALLEX.find(e=>e.id==='lun-banca'),'lorena'),plateCalc(ALLEX.find(e=>e.id==='lun-banca'),'lorena','kg',60)]"), ["mach", null]);
  saveSet(d, "lun-banca", "lorena", 0, 30, 12);
  eq("Serie guardada en kg", d.ev("D.s.lorena['lun-banca'][0]"), { kg: 30, reps: 12, u: "kg" });
  const box = d.$("#gymBox");
  ok("Mi gym tiene la sección Nivel con los 5 adultos", box.querySelectorAll("#gNivel .seg").length === 5);
  box.querySelector('#gNivel .seg[data-p="lorena"] button[data-n="intermedio"]').click();
  box.querySelector("#gSave").click();
  eq("Nivel guardado en cfg", d.ev("D.g.nivel.lorena"), "intermedio");
  eq("cfg local guarda el nivel", JSON.parse(d.w.localStorage.getItem("g2")).nivel.lorena, "intermedio");
  eq("Intermedio: press banca → 4 × 6–8", prow("lun-banca", "lorena").querySelector(".preps").textContent, "4 × 6–8");
  ok("Intermedio: sin nota de variante", !prow("lun-banca", "lorena").querySelector(".pnote"));
  eq("Intermedio: barra con calculadora de discos", d.ev("plateCalc(ALLEX.find(e=>e.id==='lun-banca'),'lorena','kg',62.5).txt"), "Por lado: 20 + 1,25");
  eq("Cambiar de nivel no borra el historial", d.ev("D.w.lorena['lun-banca'].h.slice(-1)[0].s[0]"), [30, 12]);
  d.ev("setCfg(Object.assign({},D.g,{nivel:Object.assign({},D.g.nivel,{lorena:'principiante'}),at:new Date().toISOString()}));renderAll()");
  eq("De vuelta a principiante: 3 × 10–12", prow("lun-banca", "lorena").querySelector(".preps").textContent, "3 × 10–12");

  // Incremento máximo para principiantes
  const prev = daysAgo(d, 7);
  const setH = (p, id, sets, extra = "") => d.ev(`D.w.${p}['${id}']=Object.assign({h:[{d:'${prev}',s:${JSON.stringify(sets)}}]}${extra});`);
  const meta = (p, id, k = 0) => d.ev(`(()=>{const m=metaFor(ALLEX.find(e=>e.id==='${id}'),'${p}',${k},[]);return [m.v,m.u,m.reps,m.tag];})()`);
  setH("nayaira", "nay-hip", [[40, 12]]);
  eq("Principiante barra kg: +2,5 kg (no +5)", meta("nayaira", "nay-hip"), [42.5, "kg", 10, "up"]);
  setH("nayaira", "nay-hip", [[95, 12, "lb"]], ",{u:'lb'}");
  eq("Principiante barra lb: +5 lb", meta("nayaira", "nay-hip"), [100, "lb", 10, "up"]);
  setH("nayaira", "nay-vuelos", [[5, 15, "placas"]], ",{u:'placas'}");
  eq("Principiante placas: +1 placa", meta("nayaira", "nay-vuelos"), [6, "placas", 12, "up"]);
  setH("lorena", "mar-sentadilla", [[12, 12]]);
  eq("Principiante goblet (mancuerna, salto 2): 12 → 14", meta("lorena", "mar-sentadilla"), [14, "kg", 10, "up"]);
  d.ev("setCfg(Object.assign({},D.g,{mach:{'nay-vuelos':{w:5,u:'kg',b:5}}}))");
  setH("nayaira", "nay-vuelos", [[20, 15]]);
  eq("Principiante máquina con placas de 5 kg: +1 placa (5 kg)", meta("nayaira", "nay-vuelos"), [25, "kg", 12, "up"]);
  setH("samuel", "jue-hip", [[40, 12]]);
  eq("Intermedio en la misma barra: +5 kg", meta("samuel", "jue-hip"), [45, "kg", 8, "up"]);
  setH("nayaira", "nay-hip", [[40, 12]]);
  d.$('#who button[data-p="nayaira"]').click();
  d.ev("current='mar';renderDay()");
  ok("Regla de la tarjeta dice +2,5 kg para principiante", prow("nay-hip", "nayaira").textContent.includes("sube +2,5 kg"), prow("nay-hip", "nayaira").querySelector(".rule:last-of-type")?.textContent);

  // Guardar en lb y placas desde la tarjeta
  d.ev(`D.w.nayaira={};current='sab';renderDay()`);
  setUnit(d, "nay-remo", "nayaira", "lb");
  saveSet(d, "nay-remo", "nayaira", 0, 60, 12);
  eq("Nayaira lb: historial [60, 12, 'lb']", d.ev("D.w.nayaira['nay-remo'].h.slice(-1)[0].s[0]"), [60, 12, "lb"]);
  ok("La serie recién guardada rebota (clase just)", !!d.$('.ex[data-id="nay-remo"] .srow.just[data-k="0"]'));
  setUnit(d, "nay-laterales", "nayaira", "placas");
  saveSet(d, "nay-laterales", "nayaira", 0, 2, 15);
  eq("Nayaira placas: historial [2, 15, 'placas']", d.ev("D.w.nayaira['nay-laterales'].h.slice(-1)[0].s[0]"), [2, 15, "placas"]);
  const m2 = d.$('.ex[data-id="nay-remo"] .srow[data-p="nayaira"][data-k="1"] .mset').textContent;
  ok("Meta de la serie 2 sigue la serie 1 en lb", m2.includes("60 lb"), m2);

  // Extras con only
  d.$('#who button[data-p="samuel"]').click();
  d.ev("current='sab';renderDay()");
  const whoIn = id => d.$$(`.ex[data-id="${id}"] .srow[data-k="0"]`).map(r => r.dataset.p).sort();
  eq("sab-abd: solo Lorena", whoIn("sab-abd"), ["lorena"]);
  eq("sab-pecho: solo Anderson", whoIn("sab-pecho"), ["anderson"]);
  eq("peopleOf acepta arreglo y string", d.ev("[peopleOf(Object.assign({},ALLEX.find(e=>e.id==='sab-abd'),{only:['lorena','samuel']})),peopleOf(ALLEX.find(e=>e.id==='sab-pecho'))]"), [["samuel", "lorena"], ["anderson"]]);
  ok("sab-abd con nota de glúteo para Lorena", ((prow("sab-abd", "lorena").querySelector(".pnote") || {}).textContent || "").includes("glúteo medio"));
  ok("Nayaira ya no aparece en las tarjetas del equipo", !d.$('#dayView .srow[data-p="nayaira"]') && !d.$("#prog-nayaira"));

  // Otra hora: textos individuales y sin post-turno
  d.$('#who button[data-p="nayaira"]').click();
  d.ev("current='mar';renderDay()");
  const why = () => d.$$("#dayView .phase-why").map(x => x.textContent).join(" | ");
  ok("Nayaira: sin textos de turnos de grupo", !/turnos de tres|háganlos|Sigan/.test(why()), why());
  ok("Nayaira: textos individuales de fase", why().includes("Respeta el descanso completo entre series"));
  ok("Nayaira: sin casilla de post-turno", !d.$("#postT"));
  eq("Barras de progreso: solo la suya", d.$$("#dayView .progress .bar").length, 1);
  ok("Barra resaltada (tú) es la de Nayaira", !!d.$("#dayView .progress .row.me #prog-nayaira") && d.$("#prog-nayaira").textContent.startsWith("Nayaira (tú)"));
  d.$('#who button[data-p="samuel"]').click();
  d.ev("current='lun';renderDay()");
  ok("Samuel: siguen los turnos de grupo y el post-turno", why().includes("turnos de tres") && !!d.$("#postT"));
  eq("Equipo: 3 barras (Samuel, Anderson y Lorena)", d.$$("#dayView .progress .bar").length, 3);
  d.ev("D.s.lorena=Object.assign({},D.s.lorena,{_post:true});renderDay()");
  eq("Post-turno no recorta a Nayaira", d.ev("[setsOf(ALLEX.find(e=>e.id==='nay-curl'),'nayaira'),skipped(ALLEX.find(e=>e.id==='nay-curl'),'nayaira'),frasesDe('nayaira')===MOTIVA.nayaira.frases]"), [3, false, true]);
  ok("Post-turno sí recorta a Lorena", d.ev("skipped(ALLEX.find(e=>e.id==='lun-curl'),'lorena')"));
  d.ev("D.s.lorena=Object.assign({},D.s.lorena,{_post:false});renderDay()");

  // Comida y Plan en construcción
  d.$('#who button[data-p="nayaira"]').click();
  const wip = d.$("#v-food .wip");
  ok("Comida de Nayaira: en construcción", !!wip && wip.querySelector("h3").textContent === "Plan personalizado en construcción");
  eq("Lista de datos que faltan", wip && wip.querySelectorAll("li").length, 11);
  ok("Lista incluye intolerancias y horario de entreno; remite a su rutina", !!wip && /Intolerancias/.test(wip.textContent) && /Horario de entreno/.test(wip.textContent) && /entrena con tu rutina/.test(wip.textContent));
  ok("Plan de Nayaira: en construcción, con su semana y con Mi gym", !!d.$("#v-plan .wip") && !!d.$("#v-plan #gymBox #gSave") && !d.$("#v-plan .macros") && d.$("#v-plan").textContent.includes("Glúteo + pierna A") && d.$("#v-plan .hero .sub").textContent.includes("Su rutina ya está lista"));
  ok("FOOD.nayaira y PLAN.nayaira listos para llenar", d.ev("['kcal','lead','macros','meals','swaps','extraTitle','extra','market'].every(k=>k in FOOD.nayaira)&&['diag','tips','adjust'].every(k=>k in PLAN.nayaira)"));
  d.ev("FOOD.nayaira.kcal='1.700';FOOD.nayaira.meals=[{t:'7:00',h:'Desayuno',i:['2 huevos']}];PLAN.nayaira.diag=[['Objetivo','1.700 kcal']];renderFood();renderPlan()");
  ok("Al llenar FOOD/PLAN se muestran sin tocar el render", !d.$("#v-food .wip") && d.$("#v-food h1").textContent === "1.700 kcal" && !d.$("#v-plan .wip") && !!d.$("#v-plan .macros"));
  d.ev("FOOD.nayaira.kcal='';FOOD.nayaira.meals=[];PLAN.nayaira.diag=[];renderAll()");
  d.$('#who button[data-p="samuel"]').click();
  ok("Samuel conserva su comida y plan", !d.$("#v-food .wip") && !d.$("#v-plan .wip"));

  // Frases y chistes
  eq("MOTIVA.nayaira: 5 frases (3 con escena) y 3 chistes", d.ev("[MOTIVA.nayaira.frases.length,MOTIVA.nayaira.frases.filter(f=>f.s).length,MOTIVA.nayaira.chistes.length]"), [5, 3, 3]);
  ok("Chistes con sus días nuevos", d.ev("MOTIVA.nayaira.chistes.join(' ')").includes("Martes de hip thrust") && !d.ev("MOTIVA.nayaira.chistes.join(' ')").includes("sábados"));
  d.$('#who button[data-p="nayaira"]').click();
  d.ev("current='mar';renderDay()");
  ok("Frase del día de Nayaira", d.$("#frase .fw").textContent === "Frase del día · Nayaira" && d.ev("MOTIVA.nayaira.frases.map(f=>f.t)").includes(d.$("#frase .fq").textContent));
  let scene = null;
  for (let i = 0; i < 6 && !scene; i++) { const a = d.$("#frase .fb a"); if (a) scene = a.href; else d.$('#frase [data-f="otra"]').click(); }
  ok("Escena de Nayaira es búsqueda de YouTube", !!scene && scene.startsWith("https://www.youtube.com/results?search_query=") && d.ev(`MOTIVA.nayaira.frases.some(f=>f.s&&'${scene}'.endsWith(encodeURIComponent(f.s)))`), scene);
  d.$('#frase [data-f="chiste"]').click();
  ok("Chiste de Nayaira", d.ev("MOTIVA.nayaira.chistes").some(c => d.$("#frase .fj").textContent === "😄 " + c));

  // Semana y Progreso
  d.ev("weekWho='all';renderWeek()");
  eq("Semana: botón 'Todos' + nombres", d.$$("#v-week .seg button").map(b => b.textContent), ["Todos", "Samuel", "Anderson", "Lorena", "Nayaira", "Alejandro", "Paula"]);
  ok("Semana 'Todos' incluye a Nayaira", d.$$("#v-week .wsum .macro b").some(b => b.textContent.includes("Nayaira")));
  d.ev("renderProgress()");
  eq("Progreso: ranking con 6 tarjetas en 2 columnas", [d.$$("#v-prog .duo")[0].children.length, d.$$("#v-prog .duo")[0].style.gridTemplateColumns.replace(/\s/g, "")], [6, "repeat(2,1fr)"]);
  eq("Progreso: días de SU rutina", d.$$("#gDays button").map(b => b.textContent), ["Mar", "Mié", "Jue", "Vie", "Sáb"]);
  d.ev(`progDay='sab';renderProgress()`);
  ok("Nayaira en 'Cuánto subimos en cada serie'", d.$$("#v-prog .gwho").some(x => x.textContent.startsWith("Nayaira")));
  d.ev(`D.w.nayaira={};D.w.nayaira['nay-hip']={f:20,fd:'${prev}',v:25,d:'${prev}',h:[{d:'${prev}',s:[[25,10]]}]};renderProgress()`);
  ok("Sin peso corporal: no muestra Infinity ni NaN", !/Infinity|NaN/.test(d.$("#v-prog").textContent));
  ok("Nayaira entra al ranking de % de mejora", d.$$("#v-prog .duo")[0].textContent.includes("+25.0%"), d.$$("#v-prog .duo")[0].textContent);

  // Sesión completa
  d.ev(`D.w.nayaira={};D.s.nayaira={};current='mar';renderDay();routineOf('nayaira').find(x=>x.key==='mar').ex.forEach(e=>{const n=setsOf(e,'nayaira');D.s.nayaira[e.id]=Array.from({length:n},()=>({kg:10,reps:12,u:'kg'}));});D.s.nayaira['nay-talon'][2]=null;renderDay()`);
  saveSet(d, "nay-talon", "nayaira", 2, 15, 15);
  eq("Toast de sesión completa de Nayaira", d.$("#toast").textContent, "Nayaira: Sesión cerrada. Rapunzel ya salió de la torre. 💚");
  ok("Confeti al cerrar la sesión", !!d.$(".confetti") && d.$$(".confetti i").length === 36);
  ok("Texto visible sin 'los tres'", !/los tres/i.test(d.w.document.body.textContent));

  // cfg viejo sin nivel o con nivel inválido
  eq("cfg sin nivel → por defecto", d.ev("normCfg({bar:{kg:20}}).nivel.nayaira"), "principiante");
  eq("cfg con nivel inválido → por defecto", d.ev("normCfg({nivel:{nayaira:'pro',samuel:'principiante'}}).nivel"), { samuel: "principiante", anderson: "intermedio", lorena: "principiante", nayaira: "principiante", paula: "principiante" });
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "14. Nayaira en export/import y Supabase";
{
  const a = device();
  a.$('#who button[data-p="nayaira"]').click();
  a.ev("current='mar';renderDay()");
  setUnit(a, "nay-prensa", "nayaira", "lb");
  saveSet(a, "nay-prensa", "nayaira", 0, 90, 12);
  a.ev(`D.c.nayaira={e:[{d:TODAY,p:58.5,c:70}]};persist('c','nayaira')`);
  a.ev("setCfg(Object.assign({},D.g,{nivel:Object.assign({},D.g.nivel,{nayaira:'intermedio'}),at:new Date().toISOString()}));persist('g')");
  const html = a.ev("buildExport()");
  ok("Export lleva a Nayaira (w, c y nivel)", /"nayaira":\{"nay-prensa"/.test(html) && /"nayaira":\{"e":\[/.test(html) && /"nivel":\{[^}]*"nayaira":"intermedio"/.test(html));
  const b = device();
  b.ev(`mergeIn(readSeed(${JSON.stringify(html)}))`);
  eq("Import: series de Nayaira en lb", b.ev("D.w.nayaira['nay-prensa'].h.slice(-1)[0].s[0]"), [90, 12, "lb"]);
  eq("Import: mediciones y nivel de Nayaira", b.ev("[D.c.nayaira.e[0].p,D.g.nivel.nayaira]"), [58.5, "intermedio"]);
  eq("Import guarda local w2:nayaira", JSON.parse(b.w.localStorage.getItem("w2:nayaira"))["nay-prensa"].u, "lb");
  // Archivo viejo de 3 personas
  const old = { v: 2, at: "2026-01-01T00:00:00Z", w: { samuel: { "lun-banca": { v: 50, d: "2026-01-01", f: 50, fd: "2026-01-01", h: [{ d: "2026-01-01", s: [[50, 8]] }] } } }, c: { samuel: { e: [] } } };
  const c = device();
  c.ev(`mergeIn(${JSON.stringify(old)})`);
  eq("Archivo viejo de 3 personas: Nayaira y Paula quedan vacías sin error", c.ev("[Object.keys(D.w.nayaira).length,D.c.nayaira.e.length,Object.keys(D.w.paula).length,D.w.samuel['lun-banca'].v]"), [0, 0, 0, 50]);

  const server = makeServer();
  const A = device({ server }), B = device({ server });
  await sleep(80);
  A.$('#who button[data-p="nayaira"]').click(); B.$('#who button[data-p="nayaira"]').click();
  A.ev("current='mar';renderDay()"); B.ev("current='mar';renderDay()");
  saveSet(A, "nay-hip", "nayaira", 0, 30, 12);
  await sleep(60);
  const today = A.ev("TODAY");
  eq("Upsert s/<fecha>~nayaira", server.rows.get(`s/${today}~nayaira`) && server.rows.get(`s/${today}~nayaira`)["nay-hip"][0], { kg: 30, reps: 12, u: "kg" });
  eq("Upsert w/nayaira", server.rows.get("w/nayaira") && server.rows.get("w/nayaira")["nay-hip"].h.slice(-1)[0].s[0], [30, 12]);
  A.ev("renderProgress()");
  A.$("#cPeso").value = "58"; A.$("#cSave").click();
  await sleep(60);
  eq("Upsert c/nayaira", server.rows.get("c/nayaira") && server.rows.get("c/nayaira").e[0].p, 58);
  await sleep(2000);
  eq("Realtime: el otro celular recibe la serie de Nayaira", B.ev("D.s.nayaira['nay-hip'][0]"), { kg: 30, reps: 12, u: "kg" });
  ok("Realtime: la fila de Nayaira aparece guardada", !!B.$('.ex[data-id="nay-hip"] .srow.done[data-p="nayaira"][data-k="0"]'));
  eq("Realtime: medición de Nayaira", B.ev("D.c.nayaira.e[0].p"), 58);
  const C = device({ server });
  await sleep(120);
  eq("Celular nuevo carga a Nayaira", C.ev("[D.w.nayaira['nay-hip'].h.length,D.s.nayaira['nay-hip'][0].kg,D.c.nayaira.e[0].p]"), [1, 30, 58]);
  ok("Sin errores de consola", a.errors.length + b.errors.length + c.errors.length + A.errors.length + B.errors.length + C.errors.length === 0, [...a.errors, ...b.errors, ...c.errors, ...A.errors, ...B.errors, ...C.errors].join("\n"));
}

// =====================================================================
group = "15. Alejandro: rutina juvenil propia";
{
  const d = device();
  const ex = id => `ALLEX.find(e=>e.id==='${id}')`;
  eq("PEOPLE: Alejandro es el 5º", d.ev("PEOPLE.slice(0,5)"), ["samuel", "anderson", "lorena", "nayaira", "alejandro"]);
  eq("Docs de Supabase de Alejandro", d.ev("[docPath('w','alejandro'),docPath('c','alejandro'),docPath('s','alejandro')]"), ["w/alejandro", "c/alejandro", "s/" + d.ev("TODAY") + "~alejandro"]);
  eq("cfg/gym: junior por defecto solo Alejandro", d.ev("[D.g.junior,isJunior('samuel'),isJunior('alejandro')]"), [{ alejandro: true }, false, true]);
  eq("cfg viejo sin junior → Alejandro junior", d.ev("normCfg({bar:{kg:20}}).junior.alejandro"), true);
  eq("routineOf: equipo para el grupo, propia para Alejandro", d.ev("[routineOf('samuel')===DAYS,routineOf('lorena')===DAYS,routineOf('alejandro')===DAYS_ALEJANDRO,rkey('lorena'),rkey('alejandro')]"), [true, true, true, "equipo", "alejandro"]);
  const aleIds = d.ev("DAYS_ALEJANDRO.flatMap(x=>(x.ex||[]).map(e=>e.id))");
  ok("Todos los ids con prefijo ale- y sin repetir", aleIds.length === 21 && aleIds.every(i => i.startsWith("ale-")) && new Set(aleIds).size === aleIds.length, aleIds.join(","));
  ok("PH e ITYPE definidos para sus ids (ITYPE salvo cardio)", d.ev(`DAYS_ALEJANDRO.flatMap(x=>x.ex||[]).every(e=>PH[e.id]&&(e.cardio||ITYPE[e.id]))`));
  eq("Fases según la tabla", d.ev("['ale-pressmaq','ale-inclinado','ale-cruces','ale-crunchpolea','ale-cardio','ale-rumano','ale-prensa'].map(i=>PH[i])"), ["P", "S", "A", "C", "K", "P", "S"]);
  eq("Tipos según la tabla", d.ev("['ale-pressmaq','ale-inclinado','ale-cruces','ale-curl','ale-colgado','ale-prensa','ale-crunchmaq'].map(i=>ITYPE[i])"), ["mach", "db", "cable", "db_small", "bw", "mach_big", "mach"]);
  ok("Reutiliza pasos del equipo (press en máquina = sab-pecho)", d.ev("ALLEX.find(e=>e.id==='ale-pressmaq').steps===TEAMEX['sab-pecho'].steps&&ALLEX.find(e=>e.id==='ale-prensa').steps===TEAMEX['mar-prensa'].steps"));
  ok("Pasos propios de 3–4 líneas cuando no existe", d.ev("DAYS_ALEJANDRO.flatMap(x=>x.ex||[]).every(e=>e.steps.length>=3&&e.steps.length<=4)"));
  ok("Video del ejercicio del equipo cuando es el mismo", d.ev(`vidUrl(${ex("ale-pressmaq")})`).endsWith(encodeURIComponent("press de pecho en máquina técnica correcta")));
  eq("Opcionales: face pull, rumano y tríceps", d.ev("DAYS_ALEJANDRO.flatMap(x=>x.ex||[]).filter(e=>e.opt).map(e=>e.id)"), ["ale-face", "ale-rumano", "ale-tricep"]);

  // Cambiar a Alejandro
  d.$('#who button[data-p="alejandro"]').click();
  ok("Cambiar a Alejandro: data-me y saludo", d.w.document.documentElement.getAttribute("data-me") === "alejandro" && d.$("#toast").textContent === "¡Vamos, Patrón! ⚔️");
  eq("Discos de días con SU rutina", d.$$("#plates .plate").map(b => b.getAttribute("aria-label")), ["Lunes: Pecho y bíceps", "Martes: Core y cardio", "Miércoles: Espalda y hombros", "Jueves: Descanso activo", "Viernes: Pierna", "Sábado: Torso general y abdomen", "Domingo: Descanso"]);
  d.ev("current='lun';REC=TODAY;renderDay()");
  eq("Hero con su día", d.$("#dayView .hero h1").textContent, "Pecho y bíceps");
  eq("Apodo debajo del nombre en su hero", d.$("#dayView .hero .nick").textContent, "Alejandro · “El Patrón”");
  ok("Nivel de poder y barra de XP en su hero", d.$("#dayView .hero .power").textContent.startsWith("Nivel de poder: 1 ⚔️") && !!d.$("#dayView .hero .xbar i"));
  eq("Tarjetas: solo su rutina", d.$$("#dayView .ex").map(c => c.dataset.id), ["ale-pressmaq", "ale-inclinado", "ale-cruces", "ale-curl"]);
  ok("En cada tarjeta solo aparece su fila", d.$$("#dayView .srow").every(r => r.dataset.p === "alejandro") && d.$$("#dayView .ex").every(c => c.querySelectorAll(".prow").length === 1));
  ok("Banner de adulto visible", d.$("#dayView .jr").textContent.includes("Entrena siempre con un adulto cerca. Técnica perfecta antes de subir peso."));
  eq("Calentamiento de hombro el lunes", d.$$("#dayView .sec-title").map(x => x.textContent)[2], "Paso 2: Calentamiento de hombro");
  ok("Calentamiento de hombro con bici y banda (sin registro de pesos)", /5 minutos de bicicleta suave/.test(d.$$("#dayView .warm")[2].textContent) && /Dislocaciones con banda: 2 × 12/.test(d.$$("#dayView .warm")[2].textContent) && !d.$$("#dayView .warm")[2].querySelector("input"));
  const why = () => d.$$("#dayView .phase-why").map(x => x.textContent).join(" | ");
  ok("Textos de fase individuales, sin turnos de grupo ni post-turno", !/turnos de tres|háganlos|Sigan/.test(why()) && !d.$("#postT"));
  ok("Antes de llegar: con un adulto y sin suplementos", /adulto/.test(d.$("#dayView").textContent) && !/creatina|suplement|kcal|déficit/i.test(d.$("#dayView").textContent));
  eq("Barras de progreso: solo la suya", d.$$("#dayView .progress .bar").length, 1);
  ok("Notas de la tabla visibles en su fila", d.$('.ex[data-id="ale-curl"] .pnote').textContent.includes("Bajada lenta de 3 segundos."));
  for (const [k, warm] of [["mar", false], ["mie", true], ["vie", false], ["sab", true]]) {
    d.ev(`current='${k}';renderDay()`);
    ok(`Calentamiento de hombro ${warm ? "sí" : "no"} el ${k}`, d.$$("#dayView .sec-title").some(x => x.textContent.includes("Calentamiento de hombro")) === warm);
  }
  d.ev("current='jue';renderDay()");
  ok("Jueves: descanso activo, core opcional y sin banner", d.$("#dayView .card").textContent.includes("Hoy juegas, caminas o haces deporte suave. Core opcional.") && !!d.$("#core") && !d.$("#dayView .jr"));
  d.ev("current='dom';renderDay()");
  ok("Domingo: descanso", d.$("#dayView .card").textContent.includes("Recuperar también es entrenar: duerme bien, come rico y diviértete."));

  // Volver a Samuel: todo igual que antes
  d.$('#who button[data-p="samuel"]').click();
  d.ev("current='lun';renderDay()");
  ok("Samuel ve la rutina del equipo", d.$("#dayView .hero h1").textContent === "Torso A" && d.$$("#plates .plate")[0].getAttribute("aria-label") === "Lunes: Torso A");
  ok("Alejandro no aparece en las tarjetas del equipo", !d.$('#dayView .srow[data-p="alejandro"]') && !d.$('#dayView [id="prog-alejandro"]'));
  ok("Equipo: 3 barras, sin core ni banner ni XP", d.$$("#dayView .progress .bar").length === 3 && !d.$("#core") && !d.$("#dayView .jr") && !d.$("#dayView .power"));
  ok("Equipo: siguen los turnos de grupo", why().includes("turnos de tres"));

  // Opcionales
  d.$('#who button[data-p="alejandro"]').click();
  d.ev("current='mie';renderDay()");
  const face = d.$('.ex[data-id="ale-face"]');
  ok("Opcional: borde punteado, etiqueta y botón Ocultar", face.classList.contains("opt") && face.querySelector(".optlbl").textContent === "Opcional recomendado" && face.querySelector(".optbtn").textContent === "Ocultar");
  eq("Con el opcional visible: 11 series", d.$("#prog-alejandro").textContent, "Alejandro (tú): 0 de 11 series");
  face.querySelector(".optbtn").click();
  eq("Ocultar guarda en cfg/gym → hide", d.ev("D.g.hide"), { alejandro: ["ale-face"] });
  ok("Oculto: tarjeta compacta con Mostrar", d.$('.ex[data-id="ale-face"]').classList.contains("hid") && d.$('.ex[data-id="ale-face"] .optbtn').textContent === "Mostrar" && !d.$('.ex[data-id="ale-face"] .srow'));
  eq("Oculto: no cuenta en el progreso", d.$("#prog-alejandro").textContent, "Alejandro (tú): 0 de 9 series");
  ok("Oculto: no sale en el orden de la sesión", !d.$$("#dayView .warm")[0].textContent.includes("Face pull"));
  d.ev(`['ale-remo','ale-jalon','ale-laterales'].forEach(id=>{D.s.alejandro[id]=[1,2,3].map(()=>({kg:10,reps:12,u:'kg'}));});renderDay()`);
  ok("Sesión completa sin el opcional oculto", d.ev("sesionCompleta(routineOf('alejandro').find(x=>x.key==='mie'),'alejandro')"));
  d.$('.ex[data-id="ale-face"] .optbtn').click();
  ok("Mostrar lo devuelve y vuelve a contar", !d.$('.ex[data-id="ale-face"]').classList.contains("hid") && d.$("#prog-alejandro").textContent.includes("9 de 11"));
  d.ev("D.s.alejandro={};renderDay()");

  // Reglas junior en metaFor
  const prev = daysAgo(d, 7);
  const setH = (id, sets, extra = "") => d.ev(`D.w.alejandro['${id}']=Object.assign({h:[{d:'${prev}',s:${JSON.stringify(sets)}}]}${extra});`);
  const meta = (id, k = 0, done = "[]") => d.ev(`(()=>{const m=metaFor(${ex(id)},'alejandro',${k},${done});return [m.v,m.u,m.reps,m.tag];})()`);
  const metaTxt = (id, k = 0) => d.ev(`metaFor(${ex(id)},'alejandro',${k},[]).txt`);
  setH("ale-pressmaq", [[30, 12], [30, 12], [30, 11]]);
  eq("No sube si no TODAS las series llegaron al tope", meta("ale-pressmaq", 0), [30, "kg", 12, "same"]);
  ok("Meta con 'deja 2 repeticiones en reserva'", /deja 2 repeticiones en reserva/i.test(metaTxt("ale-pressmaq", 0)), metaTxt("ale-pressmaq", 0));
  setH("ale-pressmaq", [[30, 12], [30, 12], [30, 12]]);
  eq("Todas al tope: sube máximo +2,5 kg en máquina", meta("ale-pressmaq", 0), [32.5, "kg", 10, "up"]);
  ok("Texto de subida con reserva", /Todas tus series .* llegaron a 12/.test(metaTxt("ale-pressmaq", 0)) && /deja 2 repeticiones en reserva/i.test(metaTxt("ale-pressmaq", 0)));
  setH("ale-prensa", [[100, 15], [100, 15], [100, 15]]);
  eq("Prensa (normal +5): junior +2,5 kg", meta("ale-prensa", 0), [102.5, "kg", 12, "up"]);
  setH("ale-inclinado", [[12, 12], [12, 12], [12, 12]]);
  eq("Mancuernas: el par siguiente (salto 2)", meta("ale-inclinado", 0), [14, "kg", 10, "up"]);
  d.ev("setCfg(Object.assign({},D.g,{db:{kg:{min:1,max:40,step:1},lb:D.g.db.lb}}))");
  eq("Mancuernas con salto de 1 kg: +1 kg", meta("ale-inclinado", 0), [13, "kg", 10, "up"]);
  d.ev("setCfg(Object.assign({},D.g,{db:{kg:{min:2,max:50,step:2},lb:D.g.db.lb}}))");
  setH("ale-remo", [[100, 12, "lb"], [100, 12, "lb"], [100, 12, "lb"]], ",{u:'lb'}");
  eq("lb: máximo +5 lb", meta("ale-remo", 0), [105, "lb", 10, "up"]);
  setH("ale-cruces", [[5, 15, "placas"], [5, 15, "placas"], [5, 15, "placas"]], ",{u:'placas'}");
  eq("placas: +1 placa", meta("ale-cruces", 0), [6, "placas", 12, "up"]);
  d.ev("delete D.w.alejandro['ale-jalon']");
  eq("En la sesión: serie muy liviana no sube de golpe", meta("ale-jalon", 1, "[{kg:30,reps:20,u:'kg'}]"), [30, "kg", 12, "same"]);
  eq("En la sesión: serie pesada sí puede bajar", meta("ale-jalon", 1, "[{kg:30,reps:6,u:'kg'}]")[3], "down");
  d.ev("current='lun';renderDay()");
  ok("Regla de la tarjeta: cuando TODAS lleguen al tope", d.$('.ex[data-id="ale-pressmaq"] .prow').textContent.includes("cuando todas las series lleguen a 12 reps con técnica perfecta, la próxima vez suben +2,5 kg"));
  eq("Intermedio del equipo sigue con su salto normal", d.ev(`incOf(${ex("mar-prensa")},'samuel','kg').v`), 5);

  // Máquinas compartidas con el equipo, calculadora y Mi gym
  d.ev("setCfg(Object.assign({},D.g,{mach:{'sab-pecho':{w:5,u:'kg',b:5}}}))");
  eq("Press en máquina usa la config de la máquina del equipo", d.ev(`toKg(3,'placas',${ex("ale-pressmaq")})`), 15);
  eq("Calculadora de discos: no aplica a sus máquinas; el equipo sigue igual", d.ev(`[plateCalc(${ex("ale-pressmaq")},'alejandro','kg',30),plateCalc(${ex("lun-banca")},'samuel','kg',60).txt]`), [null, "Por lado: 20"]);
  ok("Prensa: anota solo los discos (máquina cargada)", d.ev(`isLoaded(${ex("ale-prensa")})`));
  const gym = d.$("#gymBox");
  ok("Mi gym: sin duplicar sus máquinas compartidas, con las propias marcadas", !gym.querySelector('.mrow[data-id="ale-pressmaq"]') && gym.querySelector('.mrow[data-id="ale-crunchmaq"] .nm').textContent === "Crunch en máquina (Alejandro)");
  eq("Mi gym: nivel solo para los adultos", gym.querySelectorAll("#gNivel .seg").length, 5);
  d.ev("setCfg(Object.assign({},D.g,{hide:{alejandro:['ale-rumano']}}));renderAll()");
  d.$("#gymBox #gSave").click();
  eq("Guardar Mi gym conserva junior y opcionales ocultos", d.ev("[D.g.junior.alejandro,D.g.hide.alejandro]"), [true, ["ale-rumano"]]);
  d.ev("setCfg(Object.assign({},D.g,{hide:{},mach:{}}));renderAll()");

  // Guardar en kg, lb y placas desde la tarjeta + XP
  d.ev("D.w.alejandro={};D.s.alejandro={};current='lun';renderDay()");
  saveSet(d, "ale-pressmaq", "alejandro", 0, 30, 12);
  eq("kg: historial [30, 12]", d.ev("D.w.alejandro['ale-pressmaq'].h.slice(-1)[0].s[0]"), [30, 12]);
  eq("XP: serie dentro del rango = +10", d.ev("[D.w.alejandro._xp.t,xpTotal('alejandro')]"), [10, 10]);
  saveSet(d, "ale-pressmaq", "alejandro", 1, 30, 20);
  eq("XP: serie fuera del rango no suma", d.ev("D.w.alejandro._xp.t"), 10);
  setUnit(d, "ale-inclinado", "alejandro", "lb");
  saveSet(d, "ale-inclinado", "alejandro", 0, 25, 10);
  eq("lb: historial [25, 10, 'lb']", d.ev("D.w.alejandro['ale-inclinado'].h.slice(-1)[0].s[0]"), [25, 10, "lb"]);
  setUnit(d, "ale-cruces", "alejandro", "placas");
  saveSet(d, "ale-cruces", "alejandro", 0, 3, 15);
  eq("placas: historial [3, 15, 'placas']", d.ev("D.w.alejandro['ale-cruces'].h.slice(-1)[0].s[0]"), [3, 15, "placas"]);
  ok("Meta de la serie 2 sigue la serie 1 en placas", d.$('.ex[data-id="ale-cruces"] .srow[data-p="alejandro"][data-k="1"] .mset').textContent.includes("Placa 3"));
  eq("XP acumulado: 3 series dentro del rango", d.ev("D.w.alejandro._xp.t"), 30);
  d.$('.ex[data-id="ale-pressmaq"] .srow[data-p="alejandro"][data-k="0"] .sv').click();
  eq("Desmarcar una serie descuenta su XP", d.ev("D.w.alejandro._xp.t"), 20);
  // Sesión completa: +50 XP y toast
  d.ev("D.w.alejandro={};D.s.alejandro={};renderDay()");
  const lun = d.ev("routineOf('alejandro').find(x=>x.key==='lun').ex.map(e=>e.id)");
  for (const id of lun) for (let k = 0; k < 3; k++) if (!(id === "ale-curl" && k === 2)) saveSet(d, id, "alejandro", k, 10, 12);
  eq("Antes de cerrar: 11 series × 10 XP", d.ev("D.w.alejandro._xp.t"), 110);
  saveSet(d, "ale-curl", "alejandro", 2, 10, 12);
  eq("Sesión completa: +10 y +50 XP", d.ev("D.w.alejandro._xp.t"), 170);
  eq("Toast de misión cumplida", d.$("#toast").textContent, "Alejandro: ¡Misión cumplida! +50 XP ⚔️");
  // Subir de nivel
  d.ev(`D.w.alejandro._xp={t:495,d:{'2026-01-05':495}};D.w.alejandro['ale-curl']={};D.s.alejandro['ale-curl']=[];renderDay()`);
  ok("Hero: nivel 1 con 495 XP", d.$("#dayView .power").textContent.startsWith("Nivel de poder: 1 ⚔️") && d.$("#dayView .power small").textContent === "495 / 500 XP");
  saveSet(d, "ale-curl", "alejandro", 0, 8, 12);
  eq("Toast especial al subir de nivel", d.$("#toast").textContent, "¡Subiste de nivel! Ahora eres nivel 2 ⚔️");
  ok("Hero: nivel 2", d.$("#dayView .power").textContent.startsWith("Nivel de poder: 2 ⚔️"));
  d.ev("delete D.w.alejandro._xp");
  eq("Sin _xp: se recalcula desde el historial (10 series, sesión sin cerrar)", d.ev("xpTotal('alejandro')"), 100);
  eq("Niveles cada 500 XP", d.ev("[lvlOf(0),lvlOf(499),lvlOf(500),lvlOf(3000)]"), [1, 1, 2, 7]);
  ok("Solo junior gana XP", d.ev("xpUpdate('samuel',TODAY,0)") === 0 && d.ev("D.w.samuel._xp") === undefined);

  // Activación de core
  d.ev("D.w.alejandro={};D.s.alejandro={};coreOpen=true;current='mar';renderDay()");
  const core = d.$("#core");
  ok("Core: tarjeta colapsable con 3 ejercicios", core.tagName === "DETAILS" && core.querySelectorAll(".ci").length === 3 && /Vacío abdominal en 4 puntos: 3 × 10–15 s/.test(core.textContent) && /Dead bug: 2 × 8 por lado/.test(core.textContent) && /Plancha: 2 × 20–30 s/.test(core.textContent));
  ok("Core: opcional y no en ayunas", /no en ayunas/.test(core.textContent) && /opcional/i.test(core.querySelector("summary").textContent));
  eq("Core: racha 0", d.$("#core summary > small").textContent, "Racha de core: 0 días");
  d.$('#core [data-t="2"]').click();
  ok("Core: temporizador de la plancha", !d.$("#timer").hidden && d.$("#tLabel").textContent === "Core: Plancha" && d.$("#tTime").textContent === "0:30");
  d.$("#tSkip").click();
  const tick = i => { const c = d.$(`#core [data-c="${i}"]`); c.checked = true; c.dispatchEvent(new d.w.Event("change")); };
  tick(0); tick(1);
  eq("Core: guarda el checklist en s/<fecha>~alejandro → _core", d.ev("D.s.alejandro._core"), [true, true, false]);
  eq("Core incompleto: sin XP ni día de racha", d.ev("[xpTotal('alejandro'),coreDays('alejandro').length]"), [0, 0]);
  tick(2);
  eq("Core completo: +5 XP y día guardado", d.ev("[D.w.alejandro._xp.t,coreDays('alejandro')]"), [5, [d.ev("TODAY")]]);
  eq("Racha de core: 1 día", d.$("#core summary > small").textContent, "Racha de core: 1 día");
  d.ev(`D.w.alejandro._core={d:[${JSON.stringify(daysAgo(d, 2))},${JSON.stringify(daysAgo(d, 1))},TODAY]};renderDay()`);
  eq("Racha de core: 3 días seguidos", d.$("#core summary > small").textContent, "Racha de core: 3 días");
  d.ev(`D.w.alejandro._core={d:[${JSON.stringify(daysAgo(d, 3))},${JSON.stringify(daysAgo(d, 1))}]};D.s.alejandro._core=[];renderDay()`);
  eq("La racha sigue si hoy aún no lo hace, y se corta con un día sin core", d.$("#core summary > small").textContent, "Racha de core: 1 día");

  // Semana y Progreso
  d.ev("D.w.alejandro={};D.s.alejandro={};current='lun';renderDay()");
  saveSet(d, "ale-pressmaq", "alejandro", 0, 30, 12);
  d.ev("weekWho='all';weekOff=0;renderWeek()");
  ok("Semana 'Todos' incluye a Alejandro con sus ejercicios", d.$$("#v-week .wday .who").some(x => x.textContent === "Alejandro") && d.$("#v-week").textContent.includes("Press de pecho en máquina"));
  ok("Semana: sin fila de peso corporal para él", !d.$('#v-week .bw[data-p="alejandro"]') && !!d.$('#v-week .bw[data-p="samuel"]'));
  ok("Semana: su resumen sin peso promedio", !d.$$("#v-week .wsum .macro").find(m => m.textContent.includes("Alejandro")).textContent.includes("Peso promedio"));
  d.ev("weekWho='alejandro';renderWeek()");
  ok("Semana solo de él: sin texto de pesarse", !/Pésense|peso corporal/.test(d.$("#v-week .phase-why").textContent));
  d.ev(`D.w.alejandro['ale-pressmaq']=Object.assign({},D.w.alejandro['ale-pressmaq'],{f:20,fd:'${prev}'});progDay='lun';renderProgress()`);
  ok("Progreso: sin cintura, mediciones ni peso corporal", !d.$("#cSave") && !/cintura|Mediciones de|peso corporal/i.test(d.$("#v-prog").textContent));
  eq("Progreso: días de SU rutina", d.$$("#gDays button").map(b => b.textContent), ["Lun", "Mar", "Mié", "Vie", "Sáb"]);
  ok("Progreso: 'Cuánto subimos' con sus ejercicios", d.$$("#v-prog .lift h3").some(h => h.textContent === "Press de pecho en máquina") && d.$$("#v-prog .gwho").every(x => x.textContent.startsWith("Alejandro")));
  ok("Progreso: está en el ranking por % de fuerza", d.$$("#v-prog .duo")[0].children.length === 6 && d.$$("#v-prog .duo")[0].textContent.includes("+50.0%Alejandro: mejora de fuerza"));
  d.$('#who button[data-p="samuel"]').click();
  ok("Equipo: Alejandro no aparece en cintura ni en ejercicios principales", !d.$$("#v-prog .duo")[1].textContent.includes("Alejandro") && !d.$$("#v-prog .lift .r").some(r => r.textContent.includes("Alejandro")));
  ok("Equipo: ranking también lo muestra por % de fuerza", d.$$("#v-prog .duo")[0].textContent.includes("Alejandro: mejora de fuerza"));
  eq("Equipo: días de la rutina del equipo", d.$$("#gDays button").map(b => b.textContent), ["Lun", "Mar", "Mié", "Jue", "Sáb"]);

  // Comida y Plan
  d.$('#who button[data-p="alejandro"]').click();
  eq("Comida: 'Comer para crecer y rendir'", d.$("#v-food h1").textContent, "Comer para crecer y rendir");
  eq("Comida: 6 pautas", d.$$("#v-food li").length, 6);
  ok("Comida: sin calorías ni dietas; suplementos solo para prohibirlos", !/kcal|calor|déficit|macros/i.test(d.$("#v-food").textContent) && d.$("#v-food").textContent.includes("Sin proteína en polvo, creatina, quemadores ni ningún suplemento, salvo que lo indique un pediatra."));
  eq("Plan: 'Reglas del gym junior' con 5 reglas", [d.$$("#v-plan .sec-title")[0].textContent, d.$$("#v-plan .card")[0].querySelectorAll("li").length], ["Reglas del gym junior", 5]);
  ok("Plan: duerme 9 horas y nunca con dolor", /Duerme 9 horas/.test(d.$("#v-plan").textContent) && /Nunca entrenes con dolor/.test(d.$("#v-plan").textContent));
  ok("Plan: sin calorías, déficit ni suplementos; con Mi gym", !/kcal|déficit|creatina|suplement/i.test(d.$("#v-plan").textContent.replace(d.$("#gymBox").textContent, "")) && !!d.$("#v-plan #gSave"));
  ok("Plan y Comida con apodo", d.$("#v-plan .hero .nick").textContent.includes("El Patrón") && d.$("#v-food .hero .nick").textContent.includes("El Patrón"));
  ok("Plan del equipo sigue igual", (() => { d.$('#who button[data-p="samuel"]').click(); const t = d.$("#v-plan").textContent; d.$('#who button[data-p="alejandro"]').click(); return t.includes("Cómo entrenar juntos") && t.includes("Torso A"); })());

  // Frases y chistes
  eq("MOTIVA.alejandro: 5 frases (4 con escena), 4 chistes y cierre", d.ev("[MOTIVA.alejandro.frases.length,MOTIVA.alejandro.frases.filter(f=>f.s).length,MOTIVA.alejandro.chistes.length,MOTIVA.alejandro.fin[0]]"), [5, 4, 4, "¡Misión cumplida! +50 XP ⚔️"]);
  d.ev("current='lun';renderDay()");
  ok("Frase del día de Alejandro", d.$("#frase .fw").textContent === "Frase del día · Alejandro" && d.ev("MOTIVA.alejandro.frases.map(f=>f.t)").includes(d.$("#frase .fq").textContent));
  let scene = null;
  for (let i = 0; i < 6 && !scene; i++) { const a = d.$("#frase .fb a"); if (a) scene = a.href; else d.$('#frase [data-f="otra"]').click(); }
  ok("Escena: búsqueda de YouTube", !!scene && scene.startsWith("https://www.youtube.com/results?search_query=") && d.ev(`MOTIVA.alejandro.frases.some(f=>f.s&&'${scene}'.endsWith(encodeURIComponent(f.s)))`), scene);
  d.$('#frase [data-f="chiste"]').click();
  ok("Chiste de Alejandro", d.ev("MOTIVA.alejandro.chistes").some(c => d.$("#frase .fj").textContent === "😄 " + c));

  // Contraste de su color
  const css = RAW.match(/<style>([\s\S]*?)<\/style>/)[1];
  ok("Selector de nombres con scroll horizontal y 6 botones", /\.who-switch\{[^}]*overflow-x:auto/.test(css) && d.$$("#who button").length === 6);
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// =====================================================================
group = "16. Alejandro en export/import y Supabase";
{
  const a = device();
  a.$('#who button[data-p="alejandro"]').click();
  a.ev("current='vie';renderDay()");
  saveSet(a, "ale-sentadilla", "alejandro", 0, 12, 12);
  a.ev(`D.w.alejandro._core={d:['2026-10-01',TODAY]};persist('w','alejandro')`);
  a.$('.ex[data-id="ale-rumano"] .optbtn').click();
  const html = a.ev("buildExport()");
  ok("Export lleva sus series, XP, core, junior y ocultos", /"alejandro":\{"ale-sentadilla"/.test(html) && /"_xp":\{"t":\d+/.test(html) && /"_core":\{"d":\["2026-10-01"/.test(html) && /"junior":\{"alejandro":true\}/.test(html) && /"hide":\{"alejandro":\["ale-rumano"\]\}/.test(html));
  const b = device();
  b.ev(`D.w.alejandro={_xp:{t:40,d:{'2026-09-01':40}},_core:{d:['2026-09-01']}}`);
  b.ev(`mergeIn(readSeed(${JSON.stringify(html)}))`);
  eq("Import: series de Alejandro", b.ev("D.w.alejandro['ale-sentadilla'].h.slice(-1)[0].s[0]"), [12, 12]);
  eq("Import: une los días de core", b.ev("D.w.alejandro._core.d"), ["2026-09-01", "2026-10-01", b.ev("TODAY")]);
  eq("Import: une el XP por fecha y recalcula el total", b.ev("[D.w.alejandro._xp.d['2026-09-01'],D.w.alejandro._xp.t]"), [40, 40 + a.ev("D.w.alejandro._xp.t")]);
  eq("Import: cfg con junior y ocultos", b.ev("[D.g.junior.alejandro,D.g.hide.alejandro]"), [true, ["ale-rumano"]]);
  const old = { v: 2, at: "2026-01-01T00:00:00Z", w: { samuel: { "lun-banca": { v: 50, d: "2026-01-01", f: 50, fd: "2026-01-01", h: [{ d: "2026-01-01", s: [[50, 8]] }] } } } };
  const c = device();
  c.ev(`mergeIn(${JSON.stringify(old)})`);
  eq("Archivo viejo sin Alejandro: queda vacío sin error", c.ev("[Object.keys(D.w.alejandro).length,xpTotal('alejandro')]"), [0, 0]);

  const server = makeServer();
  const A = device({ server }), B = device({ server });
  await sleep(80);
  A.$('#who button[data-p="alejandro"]').click(); B.$('#who button[data-p="alejandro"]').click();
  A.ev("current='lun';coreOpen=true;renderDay()"); B.ev("current='lun';renderDay()");
  saveSet(A, "ale-pressmaq", "alejandro", 0, 30, 12);
  for (const i of [0, 1, 2]) { const ch = A.$(`#core [data-c="${i}"]`); ch.checked = true; ch.dispatchEvent(new A.w.Event("change")); }
  await sleep(80);
  const today = A.ev("TODAY");
  eq("Upsert s/<fecha>~alejandro con serie y core", server.rows.get(`s/${today}~alejandro`) && [server.rows.get(`s/${today}~alejandro`)["ale-pressmaq"][0], server.rows.get(`s/${today}~alejandro`)._core], [{ kg: 30, reps: 12, u: "kg" }, [true, true, true]]);
  eq("Upsert w/alejandro con historial, _xp y _core", server.rows.get("w/alejandro") && [server.rows.get("w/alejandro")["ale-pressmaq"].h.slice(-1)[0].s[0], server.rows.get("w/alejandro")._xp.t, server.rows.get("w/alejandro")._core.d], [[30, 12], 15, [today]]);
  await sleep(2000);
  eq("Realtime: el otro celular recibe serie, XP y core", B.ev("[D.s.alejandro['ale-pressmaq'][0].kg,D.w.alejandro._xp.t,D.s.alejandro._core]"), [30, 15, [true, true, true]]);
  ok("Realtime: su fila aparece guardada y el nivel en el hero", !!B.$('.ex[data-id="ale-pressmaq"] .srow.done[data-p="alejandro"][data-k="0"]') && B.$("#dayView .power small").textContent === "15 / 500 XP");
  const C = device({ server });
  await sleep(120);
  eq("Celular nuevo carga a Alejandro", C.ev("[D.w.alejandro['ale-pressmaq'].h.length,D.s.alejandro._core.length,coreDays('alejandro').length]"), [1, 3, 1]);
  ok("Sin errores de consola", a.errors.length + b.errors.length + c.errors.length + A.errors.length + B.errors.length + C.errors.length === 0, [...a.errors, ...b.errors, ...c.errors, ...A.errors, ...B.errors, ...C.errors].join("\n"));
}

// =====================================================================
group = "17. Paula: rutina propia de recomposición, comida y plan";
{
  const d = device();
  eq("PEOPLE con 6 personas", d.ev("PEOPLE"), ["samuel", "anderson", "lorena", "nayaira", "alejandro", "paula"]);
  eq("Docs de Supabase de Paula", d.ev("[docPath('w','paula'),docPath('c','paula'),docPath('s','paula')]"), ["w/paula", "c/paula", "s/" + d.ev("TODAY") + "~paula"]);
  eq("Datos base: 60 kg, entrena a otra hora, principiante, no junior", d.ev("[BASE.paula.peso,solo('paula'),D.g.nivel.paula,isJunior('paula'),rkey('paula')]"), [60, true, "principiante", false, "paula"]);
  const ids = d.ev("DAYS_PAULA.flatMap(x=>(x.ex||[]).map(e=>e.id))");
  ok("Ids con prefijo pau-, sin repetir, con fase, tipo y pasos", ids.every(i => i.startsWith("pau-")) && new Set(ids).size === ids.length && d.ev("DAYS_PAULA.flatMap(x=>x.ex||[]).every(e=>PH[e.id]&&(e.cardio||ITYPE[e.id])&&e.steps.length>=3)"), ids.join(","));
  d.$('#who button[data-p="paula"]').click();
  ok("Cambiar a Paula: data-me y saludo", d.w.document.documentElement.getAttribute("data-me") === "paula" && d.$("#toast").textContent === "¡Vamos, Paula! ✨");
  eq("Lunes a viernes de gym; sábado activo y domingo libre", d.$$("#plates .plate").map(b => b.getAttribute("aria-label")), ["Lunes: Glúteo y femoral", "Martes: Torso y abdomen", "Miércoles: Cuádriceps y glúteo", "Jueves: Torso B y abdomen", "Viernes: Glúteo y cardio", "Sábado: Descanso activo", "Domingo: Descanso"]);
  ok("Glúteo 3 días por semana con hip thrust 2 veces", d.ev("DAYS_PAULA.filter(x=>(x.ex||[]).some(e=>/glúteo|Hip thrust|Puente/i.test(e.n))).length") >= 3 && d.ev("DAYS_PAULA.flatMap(x=>x.ex||[]).filter(e=>e.like==='jue-hip').length") === 2);
  ok("Core 3 días por semana", d.ev("DAYS_PAULA.filter(x=>(x.ex||[]).some(e=>['C','CP'].includes(PH[e.id]))).length") === 3);
  const durs = [];
  for (const k of ["lun", "mar", "mie", "jue", "vie"]) {
    d.ev(`current='${k}';REC=TODAY;renderDay()`);
    durs.push(+d.$$("#dayView .warm .tip").map(x => x.textContent).find(t => t.startsWith("Duración"))?.match(/\d+/)[0]);
  }
  ok("Cada sesión cabe en 90 minutos (con calentamiento y cardio)", durs.every(m => m >= 55 && m <= 90), durs.join(", "));
  d.ev("current='lun';renderDay()");
  ok("Solo su fila, sin turnos de grupo ni post-turno", d.$$("#dayView .srow").every(r => r.dataset.p === "paula") && !d.$("#postT") && !/turnos de tres/.test(d.$("#dayView").textContent));
  eq("Barra de progreso: solo la suya", d.$$("#dayView .progress .bar").length, 1);
  ok("Principiante: sube máximo 2,5 kg en hip thrust", d.$('.ex[data-id="pau-hip"] .prow').textContent.includes("sube +2,5 kg"));
  ok("Nota de prioridad en hip thrust", d.$('.ex[data-id="pau-hip"] .pnote').textContent.includes("volumen del glúteo"));
  saveSet(d, "pau-hip", "paula", 0, 40, 12);
  eq("Serie de Paula guardada", d.ev("D.w.paula['pau-hip'].h.slice(-1)[0].s[0]"), [40, 12]);

  // Comida y plan
  eq("Comida: 1.750 kcal, 4 macros y 3 comidas", [d.$("#v-food h1").textContent, d.$$("#v-food .macro").length, d.$$("#v-food .meal").length], ["1.750 kcal", 4, 3]);
  ok("Comida: proteína 115 g y nota de pre-entreno", d.$("#v-food").textContent.includes("115 g") && d.$("#v-food").textContent.includes("45 minutos antes"));
  ok("Comida: abdomen plano sin promesas de quemar grasa localizada", d.$("#v-food").textContent.includes("no se quema con abdominales"));
  ok("Plan: recomposición con su propia rutina, 4 datos y hábitos", d.$("#v-plan h1").textContent === "Recomposición" && d.$("#v-plan .hero .sub").textContent.includes("propia rutina") && d.$$("#v-plan .macros .macro").length === 4 && d.$("#v-plan").textContent.includes("Hábitos de Paula"));
  ok("Plan: inicio 60 kg · 1,57 m", d.$("#v-plan .macros").textContent.includes("60 kg · 1,57 m"));
  eq("MOTIVA.paula: 5 frases (3 con escena), 3 chistes y cierre", d.ev("[MOTIVA.paula.frases.length,MOTIVA.paula.frases.filter(f=>f.s).length,MOTIVA.paula.chistes.length,MOTIVA.paula.fin.length]"), [5, 3, 3, 1]);
  ok("Frase del día de Paula", d.$("#frase .fw").textContent === "Frase del día · Paula");

  // Supabase
  const server = makeServer();
  const A = device({ server });
  await sleep(80);
  A.$('#who button[data-p="paula"]').click();
  A.ev("current='mie';renderDay()");
  saveSet(A, "pau-sentadilla", "paula", 0, 12, 12);
  await sleep(60);
  eq("Upsert w/paula", server.rows.get("w/paula") && server.rows.get("w/paula")["pau-sentadilla"].h.slice(-1)[0].s[0], [12, 12]);
  ok("Sin errores de consola", d.errors.length + A.errors.length === 0, [...d.errors, ...A.errors].join("\n"));
}

// =====================================================================
group = "18. Seguridad con cargas altas, peso corporal y diseño";
{
  const d = device();
  const prev = daysAgo(d, 7);
  const ex = id => `ALLEX.find(e=>e.id==='${id}')`;
  const setH = (p, id, sets, extra = "") => d.ev(`D.w.${p}['${id}']=Object.assign({h:[{d:'${prev}',s:${JSON.stringify(sets)}}]}${extra});`);
  const gear = (p, id) => d.ev(`(()=>{const g=gearOf(${ex(id)},'${p}',[]);return g?g.l.join(' | '):'';})()`);
  setH("samuel", "mar-sentadilla", [[80, 8]]);
  ok("Sentadilla de Samuel a ~1× su peso: cinturón y rack", /Cinturón/.test(gear("samuel", "mar-sentadilla")) && /rack/.test(gear("samuel", "mar-sentadilla")), gear("samuel", "mar-sentadilla"));
  setH("samuel", "mar-sentadilla", [[40, 8]]);
  eq("Sentadilla liviana: sin aviso", gear("samuel", "mar-sentadilla"), "");
  setH("anderson", "lun-banca", [[70, 7]]);
  ok("Banca de Anderson a 0,8×: muñequeras y apoyo", /Muñequeras/.test(gear("anderson", "lun-banca")) && /apoyo/.test(gear("anderson", "lun-banca")));
  setH("lorena", "mar-sentadilla", [[24, 11]]);
  ok("Principiante en goblet pesada: recomienda pasar a barra", /pasa a sentadilla con barra/.test(gear("lorena", "mar-sentadilla")));
  setH("paula", "pau-hip", [[35, 11]]);
  ok("Hip thrust de Paula desde la mitad de su peso: protector", /Protector/.test(gear("paula", "pau-hip")) && !/Cinturón/.test(gear("paula", "pau-hip")));
  setH("paula", "pau-hip", [[95, 11]]);
  ok("Hip thrust a 1,5×: cinturón opcional y ayuda con la barra", /Cinturón opcional/.test(gear("paula", "pau-hip")) && /Pide ayuda/.test(gear("paula", "pau-hip")));
  setH("nayaira", "nay-prensa", [[200, 13], [200, 13], [200, 13]]);
  ok("Prensa muy pesada: seguros y sin cinturón", /no necesita cinturón/.test(gear("nayaira", "nay-prensa")));
  // Tarjeta con el aviso
  d.$('#who button[data-p="paula"]').click();
  d.ev("current='lun';REC=TODAY;renderDay()");
  const g = d.$('.ex[data-id="pau-hip"] .gear');
  ok("La tarjeta muestra el aviso 🛡️ con la relación al peso y el antes de la serie", !!g && /≈1,6× tu peso corporal/.test(g.textContent) && /Antes de la primera serie/.test(g.textContent), g && g.textContent);
  ok("Ejercicios sin perfil de seguridad no muestran aviso", !d.$('.ex[data-id="pau-femoral"] .gear'));
  // Junior
  setH("alejandro", "ale-sentadilla", [[24, 12], [24, 12], [24, 12]]);
  d.$('#who button[data-p="alejandro"]').click();
  d.ev("current='vie';renderDay()");
  ok("Junior: en vez de equipo, bajar el peso y avisar a un adulto", d.$('.ex[data-id="ale-sentadilla"] .gear').textContent.includes("Peso alto para tu edad") && d.$('.ex[data-id="ale-sentadilla"] .gear').textContent.includes("avisa a un adulto"));

  // Peso corporal: siguiente nivel
  const meta = (p, id) => d.ev(`(()=>{const m=metaFor(${ex(id)},'${p}',0,[]);return [m.reps,m.tag,m.txt];})()`);
  setH("nayaira", "nay-plancha", [[null, 40], [null, 40], [null, 40]]);
  eq("Plancha a 40 s: +5 s", meta("nayaira", "nay-plancha").slice(0, 2), [45, "up"]);
  setH("nayaira", "nay-plancha", [[null, 60], [null, 55], [null, 50]]);
  const m = meta("nayaira", "nay-plancha");
  ok("Plancha a 60 s: meta ⇪ con la variante más difícil", m[0] === 60 && m[1] === "lvl" && m[2].includes("Plancha con disco"), JSON.stringify(m));
  d.$('#who button[data-p="nayaira"]').click();
  d.ev("current='jue';renderDay()");
  const card = d.$('.ex[data-id="nay-plancha"]');
  ok("Tarjeta: aviso de subir de nivel con video", card.querySelector(".lvlup").textContent.includes("Sube de nivel") && card.querySelector(".lvlup a").getAttribute("href").startsWith("https://www.youtube.com/results?search_query="));
  ok("Tarjeta: la regla y el paso a paso dicen cuál es el siguiente nivel", card.querySelector(".prow").textContent.includes("al llegar a 60 s, sube de nivel") && card.querySelector(".howto .nxt").textContent.includes("Plancha con disco"));
  ok("Etiqueta ⇪ en la meta", card.querySelector(".mset .tg.lvl").textContent === "⇪");
  ok("Todos los ejercicios de peso corporal de Nayaira y Paula tienen siguiente nivel", d.ev("[...DAYS_NAYAIRA,...DAYS_PAULA].flatMap(x=>x.ex||[]).filter(e=>ITYPE[e.id]==='bw').every(e=>e.nx&&e.nx.cap&&e.nx.n)"));
  ok("También los del equipo", d.ev("DAYS.flatMap(x=>x.ex||[]).filter(e=>ITYPE[e.id]==='bw').every(e=>e.nx)"));
  setH("lorena", "mar-rueda", [[null, 60]]);
  ok("Principiante con plancha en vez de rueda: su siguiente nivel es la rueda", meta("lorena", "mar-rueda")[2].includes("Rueda abdominal"));

  // Plan
  d.$('#who button[data-p="samuel"]').click();
  ok("Plan: secciones de seguridad y de ejercicios sin peso", d.$$("#v-plan .sec-title").some(x => x.textContent === "Seguridad con cargas altas") && d.$$("#v-plan .sec-title").some(x => x.textContent === "Ejercicios sin peso") && d.$("#v-plan").textContent.includes("Muñequeras"));
  d.$('#who button[data-p="alejandro"]').click();
  ok("Plan junior sin la sección de cinturones", !d.$("#v-plan").textContent.includes("Seguridad con cargas altas"));

  // Diseño: HTML5 semántico y CSS moderno
  const css = RAW.match(/<style>([\s\S]*?)<\/style>/)[1];
  ok("Encabezado y contenido semánticos", !!d.$("main.wrap > header.top #who") && !!d.$("nav.nav"));
  ok("CSS moderno: :has, @starting-style, container queries, backdrop-filter, scroll-driven y view transitions", [/:has\(/, /@starting-style/, /container-type:inline-size/, /@container/, /backdrop-filter/, /animation-timeline:view\(\)/, /::view-transition-old/, /color-mix\(in oklab/].every(r => r.test(css)));
  ok("Las animaciones también respetan reduced-motion", /prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation:none!important/.test(css));
  d.ev("startTimer(60,'Prueba')");
  ok("Temporizador con barra de avance", /%$/.test(d.$("#timer .timer-in").style.getPropertyValue("--tp")));
  d.$("#tSkip").click();
  ok("Sin errores de consola", d.errors.length === 0, d.errors.join("\n"));
}

// ---- Resumen ----
const groups = [...new Set(results.map(r => r.group))];
let fails = 0;
for (const g of groups) {
  const rs = results.filter(r => r.group === g), p = rs.filter(r => r.pass).length;
  console.log(`\n${p === rs.length ? "✔" : "✘"} ${g}  (${p}/${rs.length})`);
  rs.forEach(r => { if (!r.pass) { fails++; console.log(`   ✘ ${r.name}${r.extra ? "\n      " + r.extra : ""}`); } else console.log(`   ✔ ${r.name}`); });
}
console.log(`\nTOTAL: ${results.length - fails}/${results.length} pruebas OK`);
process.exit(fails ? 1 : 0);
