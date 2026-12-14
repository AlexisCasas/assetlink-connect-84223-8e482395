import unittest
from romax_eco00a_adapter import match_source

class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.row = dict(code="S1",name="Synthetic",unit="kg",specification="A",brand="")
        self.item = dict(id="I1",organization_id="O1",is_active=True,code="X1",name="Synthetic",default_unit_code="kg",technical_specification="A")
        self.mapping = dict(organization_id="O1",source_system="test",cost_item_id="I1",**{"source_"+k:v for k,v in self.row.items()})
    def match(self, row=None, items=None, sources=None):
        return match_source(self.row if row is None else row,[self.item] if items is None else items,[self.mapping] if sources is None else sources,"O1","test")
    def test_mapping(self):
        self.assertEqual(self.match(),("mapped_review",["I1"]))
    def test_conflict(self):
        self.assertEqual(self.match(row=dict(self.row,unit="box"))[0],"review_conflict")
    def test_other_tenant(self):
        self.assertEqual(self.match(items=[dict(self.item,organization_id="O2")],sources=[dict(self.mapping,organization_id="O2")]),("new_candidate",[]))
    def test_inactive(self):
        self.assertEqual(self.match(items=[dict(self.item,is_active=False)])[0],"review_conflict")
    def test_ambiguity(self):
        self.assertEqual(self.match(sources=[self.mapping,dict(self.mapping,cost_item_id="I2")])[0],"ambiguous")
    def test_dangling(self):
        self.assertEqual(self.match(items=[])[0],"review_conflict")
