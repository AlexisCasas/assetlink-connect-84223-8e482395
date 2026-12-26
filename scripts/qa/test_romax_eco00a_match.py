import unittest
from romax_eco00a_match import classify

class Matching(unittest.TestCase):
    def setUp(self):
        self.row = dict(code="TEST-1", name="Synthetic item", unit="kg", specification="A", brand="", presentation="")
        self.catalog = [dict(self.row,id="1")]
    def test_exact(self):
        self.assertEqual(classify(self.row,self.catalog),("exact",["1"]))
    def test_unit_conflict(self):
        self.assertEqual(classify(dict(self.row,unit="bag"),self.catalog)[0],"review_conflict")
    def test_duplicate(self):
        self.assertEqual(classify(self.row,self.catalog+[dict(self.catalog[0],id="2")])[0],"ambiguous")
    def test_other_code(self):
        self.assertEqual(classify(dict(self.row,code="TEST-2"),self.catalog)[0],"review_identity")
    def test_missing_unit(self):
        self.assertEqual(classify(dict(self.row,unit=""),self.catalog)[0],"incomplete")
    def test_new(self):
        self.assertEqual(classify(dict(self.row,code="TEST-2",name="Another"),self.catalog)[0],"new_candidate")

if __name__ == "__main__":
    unittest.main()
