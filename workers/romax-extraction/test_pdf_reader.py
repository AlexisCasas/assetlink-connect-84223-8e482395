import json
import os
import subprocess
import unittest
from broker import Failure,_run_container
from pipeline_fixtures import Ports
from secure_pipeline import PDF,container_runner
from pdf_contract import checked
from pdf_fixtures import document,stream

def encode(x): return json.dumps(x,ensure_ascii=True).encode()

class PdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.image=os.environ["ROMAX_QA_PDF_IMAGE_ID"]
    def run_pdf(self,data):
        return checked(_run_container(self.image,data,60))
    def test_classified_tdr_and_provenance(self):
        r=self.run_pdf(document())
        self.assertEqual(r["status"],"succeeded",r)
        self.assertEqual([x["kind"] for x in r["candidates"]],["requested_service","scope","scope","technical_requirement","risk","exclusion","deliverable","missing_information"])
        self.assertEqual(r["evidence"][-1]["location"],{"page":2,"block":2})
        for c in r["candidates"]:
            self.assertEqual(c["proposal"]["description"],r["evidence"][c["evidence_ordinal"]-1]["excerpt"])
            self.assertNotIn("quantity",c["proposal"])
    def test_compressed_and_deterministic(self):
        self.assertEqual(self.run_pdf(document(compressed=True)),self.run_pdf(document()))
    def test_accent_and_numbered_heading(self):
        r=self.run_pdf(document([["1. Especificaciones técnicas: Inspección ficticia","2. Exclusiones: Sin pintura"]]))
        self.assertEqual(r["status"],"succeeded",r)
        self.assertEqual([c["kind"] for c in r["candidates"]],["technical_requirement","exclusion"])
        self.assertIn("Inspección",r["evidence"][0]["excerpt"])
    def test_unknown_and_table_literal_only(self):
        r=self.run_pdf(document([["Titulo sin clasificar","Alcance: Trabajos","Partida | Und | Metrado | Precio","Inspeccion | und | 12 | 99"]]))
        self.assertEqual(r["status"],"partial",r)
        self.assertEqual(len(r["evidence"]),4)
        self.assertEqual(len(r["candidates"]),1)
    def test_unknown_heading_breaks_classification(self):
        r=self.run_pdf(document([["Alcance: Trabajo ficticio","Precios: Condiciones comerciales","No clasificar esto","Entregables: Informe"]]))
        self.assertEqual(r["status"],"partial",r)
        self.assertEqual([c["kind"] for c in r["candidates"]],["scope","deliverable"])
        self.assertEqual(len(r["evidence"]),4)
    def test_table_breaks_classification_until_known_heading(self):
        r=self.run_pdf(document([["Alcance: Trabajo ficticio","Partida | Und | Metrado | Precio","Fila sin separadores","Seguridad: Usar proteccion"]]))
        self.assertEqual(r["status"],"partial",r)
        self.assertEqual([c["kind"] for c in r["candidates"]],["scope","risk"])
        self.assertEqual(len(r["evidence"]),4)
    def test_image_only_ocr(self):
        r=self.run_pdf(document([[]],image=True))
        self.assertEqual(r,{"status":"unsupported","reason":"no_text","evidence":[],"candidates":[]})
    def test_mixed_pages_partial_no_fake_text(self):
        r=self.run_pdf(document([["Alcance: Texto ficticio"],[]],image=True))
        self.assertEqual(r["status"],"partial",r)
        self.assertEqual(r["reason"],"no_text")
        self.assertEqual(len(r["evidence"]),1)
    def test_active_catalog_and_unreachable_objects_rejected(self):
        for data in (document(root_extra=b"/OpenAction << /S /JavaScript /JS (synthetic) >>"),
                     document(extra_objects=(b"<< /Type /Action /S /Launch >>",)),
                     document(root_extra=b"/Names << /EmbeddedFiles << /Names [] >> >>"),
                     document(page_extra=b"/Annots [<< /Type /Annot /Subtype /Text /Rect [1 1 2 2] >>]"),
                     document(root_extra=b"/AcroForm << /Fields [] >>")):
            with self.subTest(): self.assertEqual(self.run_pdf(data)["reason"],"unsafe_structure")
    def test_stream_expansion(self):
        self.assertEqual(self.run_pdf(document(raw_stream=b"x"*1000000,compressed=True))["reason"],"limit")
    def test_wrong_signature_or_trailing_content(self):
        self.assertEqual(self.run_pdf(b"PK\x03\x04fake")["reason"],"unsupported_format")
        self.assertEqual(self.run_pdf(document()+b"trailing")["reason"],"unsafe_structure")
    def test_page_limit(self):
        self.assertEqual(self.run_pdf(document([["Alcance: Texto"]]*101))["reason"],"limit")
    def test_candidate_limit(self):
        r=self.run_pdf(document([["Alcance: Trabajos"]+["Actividad ficticia "+str(i) for i in range(501)]]))
        self.assertEqual(r["status"],"partial",r["reason"])
        self.assertEqual(r["reason"],"limit")
        self.assertEqual(len(r["candidates"]),500)
    def test_contract_rejects_fake_evidence_and_quantity(self):
        r=self.run_pdf(document())
        r["candidates"][0]["proposal"]["description"]="Inventado"
        with self.assertRaises(Failure): checked(encode(r))
        r=self.run_pdf(document());r["candidates"][0]["proposal"]["quantity"]="10"
        with self.assertRaises(Failure): checked(encode(r))
        r=self.run_pdf(document());r["evidence"][0]["location"]["page"]=101
        with self.assertRaises(Failure): checked(encode(r))
    def test_real_route_through_the_container(self):
        data=document(extra_objects=(stream(b"x"*70000),))
        self.assertGreater(len(data),65536)
        ports=Ports(data,PDF)
        outcome=ports.run_route(container_runner({PDF:self.image}))
        self.assertEqual(outcome["status"],"succeeded",outcome)
        self.assertEqual(ports.saved,[self.run_pdf(data)])
    def test_disabled_and_unapproved_digest(self):
        ports=Ports(document(),PDF)
        for override in ({"enabled":False},{"allowed_hashes":frozenset()}):
            with self.assertRaises(Failure): ports.run_route(container_runner({PDF:self.image}),**override)
        self.assertEqual((ports.calls,ports.reads),([],0))
    def test_no_orphan(self):
        self.assertEqual(subprocess.check_output(["docker","ps","-aq","--filter","name=romax-qa-"],text=True).strip(),"")

if __name__=="__main__":
    unittest.main(verbosity=2)
