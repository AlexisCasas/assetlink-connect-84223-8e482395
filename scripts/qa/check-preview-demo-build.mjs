// Construye dos veces y comprueba que la demo de cotización asistida está SOLO en el build Preview.
// Uso: node scripts/qa/check-preview-demo-build.mjs   (sin variables de Vercel ni secretos; usa carpetas temporales)
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readdirSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const MARKERS=['proveedor-simulado.test','demo-cotizacion-asistida','DEMO solo de Preview','Cargar ejemplo'];
const walk=d=>readdirSync(d).flatMap(n=>{const p=join(d,n);return statSync(p).isDirectory()?walk(p):[p];});
const build=env=>{
 const out=mkdtempSync(join(tmpdir(),'romax-demo-'));
 const e={...process.env};delete e.VERCEL_ENV;Object.assign(e,env);
 execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',out,'--emptyOutDir'],{env:e,stdio:'ignore'});
 const text=walk(out).filter(f=>/\.(js|css|html)$/.test(f)).map(f=>readFileSync(f,'utf8')).join('\n');
 rmSync(out,{recursive:true,force:true});
 return text;
};
let bad=0;
const check=(name,env,expectDemo)=>{
 const text=build(env);
 for(const m of MARKERS){const has=text.includes(m);const ok=has===expectDemo;if(!ok)bad++;console.log((ok?'PASS':'FAIL')+' '+name+': '+(expectDemo?'incluye':'excluye')+' "'+m+'"'+(ok?'':' (hay: '+has+')'));}
};
check('production',{VERCEL_ENV:'production'},false);
check('sin VERCEL_ENV (local/CI)',{},false);
check('development',{VERCEL_ENV:'development'},false);
check('preview',{VERCEL_ENV:'preview'},true);
process.exit(bad?1:0);
