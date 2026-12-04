import hashlib
import json
import os
import subprocess
import unittest
import uuid
import zipfile
from broker import Failure, Scope, _run_container
from text_reader import extract,DOCX,TXT
from text_contract import checked
from text_broker import TextQABroker,PROFILES
from text_fixtures import document,para,table
def encoded(x): return json.dumps(x,ensure_ascii=True).encode()
def fixture(data,mime):
    ids=[str(uuid.uuid4()) for _ in range(6)]
    scope=Scope(*ids[:4])
    source={"attempt":ids[4],"path":"/".join(("quarantine",scope.org,scope.opportunity,scope.document,ids[4])),"hash":hashlib.sha256(data).hexdigest(),"size":len(data),"mime":mime}
    parser,config=PROFILES[mime]
    claim={"status":"running","job_id":scope.job,"lease":ids[5],"parser":parser,"config":config,"source":source}
    class Control:
        calls=[]
        def claim(self,s):
            assert s==scope
            self.calls.append("claim");return claim
        def finish(self,s,l,h,r):
            assert s==scope and l==ids[5] and h==source["hash"]
            self.calls.append(r);return r
    class Storage:
        calls=[]
        def chunks(self,bucket,path,deadline):
            assert bucket=="romax-request-attachments" and path==source["path"]
            self.calls.append(path)
            for i in range(0,len(data),1024): yield data[i:i+1024]
    return scope,claim,Control(),Storage()

class ReaderTests(unittest.TestCase):
    def test_docx_provenance(self):
        r=extract(document(),DOCX)
        self.assertEqual(r["status"],"succeeded",r)
        self.assertEqual([c["kind"] for c in r["candidates"]],["requested_service","scope","scope","technical_requirement","deliverable"])
        self.assertEqual(r["evidence"][-1]["location"],{"paragraph":5})
        self.assertEqual(checked(encoded(r),DOCX),r)
    def test_docx_table_evidence_only(self):
        r=extract(document(para("Alcance: Inspección")+table(("Partida","Metrado"),("Trabajo","12"))+para("Texto sin sección")+para("Entregables: Informe")),DOCX)
        self.assertEqual(r["status"],"partial",r)
        self.assertEqual(len(r["candidates"]),2)
        self.assertEqual(r["evidence"][4]["location"],{"table":1,"row":2,"cell":2,"paragraph":1})
        self.assertEqual(r["evidence"][4]["excerpt"],"12")
        self.assertEqual(checked(encoded(r),DOCX),r)
    def test_docx_empty_paragraph_indices(self):
        r=extract(document(para("")+para("Alcance: Inspección")),DOCX)
        self.assertEqual(r["evidence"][0]["location"],{"paragraph":2})
    def test_docx_active_parts(self):
        for name in ("word/vbaProject.bin","word/embeddings/oleObject1.bin","../evil.xml","word/media/image1.png"):
            self.assertEqual(extract(document(mutate=lambda p:p.update({name:"fake"})),DOCX)["reason"],"unsafe_structure")
    def test_docx_fields_and_links(self):
        for body in ('<w:p><w:r><w:instrText>FIELD</w:instrText></w:r></w:p>','<w:p><w:hyperlink r:id="rId2"><w:r><w:t>Link</w:t></w:r></w:hyperlink></w:p>','<w:p><w:ins><w:r><w:t>Edit</w:t></w:r></w:ins></w:p>'):
            self.assertEqual(extract(document(body),DOCX)["reason"],"unsafe_structure")
    def test_docx_external_relationship(self):
        def mutate(p):
            p["word/_rels/document.xml.rels"]='<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" TargetMode="External" Target="https://example.invalid/x"/></Relationships>'
        self.assertEqual(extract(document(mutate=mutate),DOCX)["reason"],"unsafe_structure")
    def test_docx_dtd_utf16(self):
        def mutate(p):
            p["word/document.xml"]=('<?xml version="1.0"?><!DOCTYPE document [<!ENTITY x "fake">]>'+p["word/document.xml"]).encode("utf-16")
        self.assertEqual(extract(document(mutate=mutate),DOCX)["reason"],"unsafe_structure")
    def test_docx_expansion_limit(self):
        self.assertEqual(extract(document(mutate=lambda p:p.update({"word/styles.xml":"x"*1000000})),DOCX)["reason"],"limit")
    def test_docx_nested_table_rejected(self):
        body="<w:tbl><w:tr><w:tc>"+table(("nested",))+"</w:tc></w:tr></w:tbl>"
        self.assertEqual(extract(document(body),DOCX)["reason"],"unsupported_format")
    def test_txt_encoding_and_line_numbers(self):
        text="Alcance: Inspección\r\n\r\nVerificar soportes\rEntregables: Informe\n"
        for enc in ("utf-8","utf-8-sig","utf-16"):
            r=extract(text.encode(enc),TXT)
            self.assertEqual(r["status"],"succeeded",r)
            self.assertEqual([x["location"]["line"] for x in r["evidence"]],[1,3,4])
            self.assertEqual(checked(encoded(r),TXT),r)
    def test_txt_invalid_binary_or_controls(self):
        for data in (b"PK\x03\x04",b"%PDF-1.4",b"\x00hello",b"\xffbad", "Alcance:\u202efoo".encode()):
            self.assertEqual(extract(data,TXT)["status"],"unsupported")
    def test_txt_unknown_boundary_and_tables(self):
        r=extract(b"Alcance: Work\nPrecios: 99\nDo not classify\nPartida | Und | Metrado\nEntregables: Report",TXT)
        self.assertEqual(r["status"],"partial")
        self.assertEqual([x["kind"] for x in r["candidates"]],["scope","deliverable"])
    def test_empty_and_limits(self):
        self.assertEqual(extract(b"\n \t",TXT)["reason"],"no_text")
        r=extract(("Alcance: Work\n"+"Activity\n"*501).encode(),TXT)
        self.assertEqual(r["status"],"partial")
        self.assertEqual(r["reason"],"limit")
        self.assertEqual(len(r["candidates"]),500)
    def test_contract_denies_wrong_location_and_invented_fields(self):
        r=extract(document(),DOCX)
        r["evidence"][0]["location"]={"page":1,"block":1}
        with self.assertRaises(Failure): checked(encoded(r),DOCX)
        r=extract(document(),DOCX);r["candidates"][0]["proposal"]["description"]="Inventado"
        with self.assertRaises(Failure): checked(encoded(r),DOCX)
        r=extract(b"Alcance: Work",TXT);r["candidates"][0]["proposal"]["quantity"]="10"
        with self.assertRaises(Failure): checked(encoded(r),TXT)
    def test_contract_table_cannot_be_candidate(self):
        r=extract(document(table(("Metrado",))),DOCX)
        r["candidates"]=[{"kind":"scope","evidence_ordinal":1,"proposal":{"description":"Metrado","flags":[]}}]
        with self.assertRaises(Failure): checked(encoded(r),DOCX)

class DockerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.images={DOCX:os.environ["ROMAX_QA_DOCX_IMAGE_ID"],TXT:os.environ["ROMAX_QA_TXT_IMAGE_ID"]}
    def test_real_broker_both_formats(self):
        for mime,data in ((DOCX,document(mutate=lambda p:p.update({"docProps/core.xml":"<core>"+"x"*70000+"</core>"}),compression=zipfile.ZIP_STORED)),(TXT,b"Alcance: Work\nEntregables: Report")):
            scope,claim,control,storage=fixture(data,mime)
            r=TextQABroker(control,storage,self.images[mime],[claim["source"]["hash"]],mime).execute(scope,enabled=True)
            self.assertEqual(r,extract(data,mime))
            self.assertEqual(r["status"],"succeeded")
            self.assertEqual(len(control.calls),2)
    def test_actual_container_rejects_unsafe(self):
        for mime,data in ((DOCX,document(mutate=lambda p:p.update({"word/vbaProject.bin":"fake"}))),(TXT,b"\x00bad")):
            r=checked(_run_container(self.images[mime],data,60),mime)
            self.assertEqual(r["status"],"unsupported")
    def test_digest_and_disabled_gate(self):
        data=document();scope,claim,control,storage=fixture(data,DOCX)
        b=TextQABroker(control,storage,self.images[DOCX],[],DOCX)
        with self.assertRaises(Failure): b.execute(scope)
        self.assertEqual(control.calls,[])
        with self.assertRaises(Failure): b.execute(scope,enabled=True)
        self.assertEqual(storage.calls,[])
    def test_no_orphans(self):
        self.assertEqual(subprocess.check_output(["docker","ps","-aq","--filter","name=romax-qa-"],text=True).strip(),"")
if __name__=="__main__":
    unittest.main(verbosity=2)
