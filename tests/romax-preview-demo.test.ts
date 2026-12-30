// Demo de cotización asistida (solo Preview). Comprobaciones estáticas de las dos condiciones; la prueba del build real
// (producción la excluye, Preview la incluye) la hace scripts/qa/check-preview-demo-build.mjs en CI.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('la demo solo se activa con VERCEL_ENV=preview, decidido al compilar', () => {
  const cfg=read('vite.config.ts');
  assert.match(cfg,/__ROMAX_PREVIEW_DEMO__:\s*JSON\.stringify\(process\.env\.VERCEL_ENV === "preview"\)/);
  assert.equal((cfg.match(/__ROMAX_PREVIEW_DEMO__/g)??[]).length,1,'una sola definición');
  assert.doesNotMatch(cfg,/VITE_.*DEMO|loadEnv/,'no depende de variables que alguien deba configurar');
});
test('main.tsx importa la demo solo detrás de la constante y no monta la aplicación en esa ruta', () => {
  const main=read('src/main.tsx');
  assert.match(main,/if \(__ROMAX_PREVIEW_DEMO__ && window\.location\.pathname/);
  assert.match(main,/import\('\.\/demo\/AiAssistDemo'\)/);
  assert.equal((main.match(/AiAssistDemo/g)??[]).length,1,'ninguna importación estática de la demo');
  assert.match(main,/else \{\s*root\.render\(<App \/>\);/);
});
test('la demo no llama a Supabase ni a servicios externos y no guarda ni envía', () => {
  const demo=read('src/demo/AiAssistDemo.tsx');
  assert.doesNotMatch(demo,/integrations\/supabase|supabase\.(from|rpc|auth|storage|functions)/,'sin cliente Supabase');
  assert.doesNotMatch(demo,/\bXMLHttpRequest\b|sendBeacon|WebSocket|localStorage|sessionStorage/);
  assert.equal((demo.match(/\bfetch\s*\(/g)??[]).length,0,'sin llamadas fetch propias (solo el tipo typeof fetch del simulado)');
  assert.match(demo,/request:\(async\(\)=>new Response\(/,'el único "proveedor" es un simulado local');
  assert.match(demo,/proveedor-simulado\.test/);
  assert.doesNotMatch(demo,/gemini|generativelanguage|googleapis|api\.openai|anthropic\.com/i,'sin Gemini ni proveedor real');
  assert.match(demo,/invoke=\{invoke\}/,'el lanzador usa el invoke simulado, no el del servidor');
  assert.match(demo,/loaders\}\}/,'el historial sale de datos ficticios locales');
  assert.match(demo,/createAssistHandler/,'pasa por el manejador real (consentimiento, enmascarado, reglas)');
  assert.match(demo,/Nada guardado/);
});
test('el lanzador sigue usando el servidor salvo que la demo le dé otro invoke', () => {
  const l=read('src/components/provider/AiAssistLauncher.tsx');
  assert.match(l,/invoke=serverInvoke/);
  assert.match(l,/supabase\.functions\.invoke\('romax-ai-assist'/);
});
test('el flujo de CI ejecuta la comprobación del build', () => {
  const wf=read('.github/workflows/romax-preview-demo.yml');
  assert.match(wf,/check-preview-demo-build\.mjs/);
  assert.match(wf,/romax-preview-demo\.test\.ts/);
});
