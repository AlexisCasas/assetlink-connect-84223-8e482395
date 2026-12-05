import {useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
// The tables use existing per-organization RLS and column-scoped INSERT grants.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;

type Kind='client'|'site'|'contact';
type Field='business_name'|'legal_name'|'tax_id'|'commercial_code'|'site_name'|'site_code'|'region'|'city'|'district'|'address'|'full_name'|'job_title'|'email'|'phone'|'notes';
const specs:Record<Kind,{table:string;label:string;required:Field;fields:[Field,string,number][]}>={
 client:{table:'commercial_clients',label:'cliente',required:'business_name',fields:[['business_name','Nombre comercial',200],['legal_name','Razón social',200],['tax_id','RUC / identificación fiscal',32],['commercial_code','Código comercial',80],['notes','Observaciones',1000]]},
 site:{table:'commercial_client_sites',label:'sede',required:'site_name',fields:[['site_name','Nombre de sede',200],['site_code','Código de sede',80],['region','Región / departamento',120],['city','Ciudad / provincia',120],['district','Distrito',120],['address','Dirección',500],['notes','Observaciones',1000]]},
 contact:{table:'commercial_client_contacts',label:'contacto',required:'full_name',fields:[['full_name','Nombre completo',200],['job_title','Cargo',120],['email','Correo electrónico',254],['phone','Teléfono',60],['notes','Observaciones',1000]]}
};
const normalize=(value:string)=>value.trim().toLocaleLowerCase('es-PE');
export default function CommercialMasterCreate({kind,organizationId,clientId,siteId,existing,onCreated}:{
 kind:Kind;organizationId:string;clientId?:string|null;siteId?:string|null;
 existing:{name:string;email?:string|null;siteId?:string|null}[];onCreated:(id:string)=>Promise<void>;
}){
 const [open,setOpen]=useState(false);
 const [values,setValues]=useState<Partial<Record<Field,string>>>({});
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const spec=specs[kind];
 const close=()=>{if(saving)return;setOpen(false);setValues({});setError('');};
 const save=async()=>{
  if(saving)return;
  const required=(values[spec.required]??'').trim();
  if(!required){setError('Completa el campo obligatorio.');return;}
  if((kind==='site'||kind==='contact')&&!clientId){setError('Selecciona primero un cliente.');return;}
  const email=(values.email??'').trim();
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setError('El correo electrónico no es válido.');return;}
  if((kind!=='contact'||!email)&&existing.some(item=>normalize(item.name)===normalize(required)&&(kind!=='contact'||(item.siteId||null)===(siteId||null)))){setError('Ya existe un registro con ese nombre. Selecciónalo en la lista.');return;}
  if(kind==='contact'&&email&&existing.some(item=>item.email&&normalize(item.email)===normalize(email))){setError('Ese correo ya está registrado para este cliente.');return;}
  setSaving(true);setError('');
  try{
   const payload:Record<string,string|null>= {organization_id:organizationId};
   if(kind!=='client')payload.commercial_client_id=clientId!;
   if(kind==='contact')payload.commercial_site_id=siteId||null;
   if(kind==='site')payload.country_code='PE';
   for(const [key,,max] of spec.fields){
    const value=(values[key]??'').trim();
    if(value.length>max)throw new Error('El campo supera el máximo permitido.');
    if(value)payload[key]=value;
   }
   const {data,error:insertError}=await db.from(spec.table).insert(payload).select('id').single();
   if(insertError)throw new Error(insertError.code==='23505'?'Ya existe un registro similar; actualiza la lista.':insertError.code==='42501'?'Tu rol no tiene permisos para crear este registro.':'No se pudo registrar. Comprueba los datos y los permisos.');
   if(!data?.id)throw new Error('No se confirmó el registro creado.');
   await onCreated(data.id);
   setOpen(false);setValues({});
  }catch(e){setError(e instanceof Error?e.message:'No se pudo completar el registro.');}
  finally{setSaving(false);}
 };
 return <>
  <Button type="button" variant="outline" size="sm" disabled={(kind==='site'||kind==='contact')&&!clientId} onClick={()=>{setOpen(true);setError('');}}>+ Crear {spec.label}</Button>
  <Dialog open={open} onOpenChange={value=>{if(!value)close();}}>
   <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
    <DialogHeader><DialogTitle>Registrar {spec.label} manualmente</DialogTitle><DialogDescription>Se guardará en el catálogo comercial de esta organización. Antes de crear, verifica que no exista un registro equivalente.</DialogDescription></DialogHeader>
    <div className="grid gap-3">
     {spec.fields.map(([key,label,max])=><label key={key} className="grid gap-1 text-sm">{label}{key===spec.required?' *':''}{key==='notes'?<Textarea maxLength={max} value={values[key]??''} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/>:<Input maxLength={max} value={values[key]??''} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/>}</label>)}
     {kind==='contact'&&<p className="text-xs text-muted-foreground">Se vinculará al cliente seleccionado y, si corresponde, a la sede actual.</p>}
     {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
     <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button><Button type="button" disabled={saving} onClick={()=>void save()}>{saving?'Guardando…':'Guardar y seleccionar'}</Button></div>
    </div>
   </DialogContent>
  </Dialog>
 </>;
}
