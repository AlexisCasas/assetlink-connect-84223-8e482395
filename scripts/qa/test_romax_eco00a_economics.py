"""Synthetic amounts only."""
import unittest
from datetime import date, timedelta
from decimal import Decimal as D

import romax_eco00a_economics as eco


class EconomicsTest(unittest.TestCase):
    def test_tier_boundaries(self):
        cases = {0.01: "0.30", 99.99: "0.30", 100: "0.30", 499.99: "0.30", 499.994: "0.30",
                 499.995: "0.20", 500: "0.20", 999.99: "0.20", 999.995: "0.15", 1000: "0.15"}
        for cost, rate in cases.items():
            self.assertEqual(eco.standard_fii(cost), D(rate), cost)

    def test_zero_blank_and_small_values_are_not_costs(self):
        for cost in (None, "", 0, 0.0, 0.009, -5):
            self.assertIsNone(eco.sale_price(cost), cost)

    def test_igv_is_removed_once_and_never_added(self):
        price = eco.sale_price(118)
        self.assertEqual((price.with_igv, price.without_igv), (D("153.40"), D("130.00")))

    def test_rounding_is_half_up_like_the_spreadsheet(self):
        self.assertEqual(eco.sale_price(1.15, 1.5).with_igv, D("2.88"))

    def test_exceptional_rate_wins_including_zero(self):
        self.assertEqual(eco.sale_price(1000, 1.5).fii_applied, D("1.5"))
        self.assertEqual(eco.sale_price(10, 0).with_igv, D("10.00"))
        self.assertRaises(ValueError, eco.sale_price, 10, -0.1)

    def test_validity_and_expiry_alert(self):
        start = date(2030, 1, 1)
        end = start + timedelta(days=180)
        self.assertEqual(eco.valid_until(start), end)
        self.assertEqual(eco.valid_until(start, 120), start + timedelta(days=120))
        for today, expected in ((end - timedelta(31), "Vigente"), (end - timedelta(30), "Próximo a vencer"),
                                (end, "Próximo a vencer"), (end + timedelta(1), "Actualizar")):
            self.assertEqual(eco.validity_status(start, None, today), expected)
        self.assertEqual(eco.validity_status(None, 120, start), "Actualizar")

    def test_variation_alert_is_above_ten_percent(self):
        self.assertFalse(eco.variation(100, 110)[1])
        self.assertTrue(eco.variation(100, 110.01)[1])
        self.assertTrue(eco.variation(100, 89)[1])
        self.assertEqual(eco.variation(0, 5), (None, False))


if __name__ == "__main__":
    unittest.main()
