"""ROMAX pricing rules as written in the workbook formulas. Pure functions, no I/O.

Workbook rules mirrored here:
  FII standard = VLOOKUP(ROUND(cost, 2), tiers) ; blank when cost is blank or < 0.01
  applied FII  = exceptional FII when present, otherwise standard
  price + IGV  = ROUND(cost_with_igv * (1 + applied), 2)
  price - IGV  = ROUND(price_with_igv / (1 + IGV), 2)
The cost already includes IGV, so IGV is never added again: it is only removed.
FII is a markup on cost, not a margin on the sale price.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

IGV = Decimal("0.18")
TIERS = ((Decimal("0"), Decimal("0.30")), (Decimal("100"), Decimal("0.30")),
         (Decimal("500"), Decimal("0.20")), (Decimal("1000"), Decimal("0.15")))
DEFAULT_VALIDITY_DAYS = 180
EXPIRY_ALERT_DAYS = 30
VARIATION_ALERT = Decimal("0.10")
PENDING_PRICE = "Precio pendiente de validación"
CENT = Decimal("0.01")


def dec(value):
    """Exact decimal for a spreadsheet number; None for blank."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise ValueError("boolean is not an amount")
    return Decimal(repr(value)) if isinstance(value, float) else Decimal(str(value))


def money(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def valid_cost(value):
    """Zero, blank and negative values are not costs."""
    amount = dec(value)
    return amount is not None and amount >= CENT


def standard_fii(cost):
    if not valid_cost(cost):
        return None
    rounded = money(dec(cost))
    rate = None
    for floor, candidate in TIERS:
        if rounded >= floor:
            rate = candidate
    return rate


@dataclass(frozen=True)
class Price:
    fii_standard: Decimal
    fii_applied: Decimal
    with_igv: Decimal
    without_igv: Decimal


def sale_price(cost, exceptional=None):
    """Returns None when there is no valid cost (show PENDING_PRICE)."""
    standard = standard_fii(cost)
    if standard is None:
        return None
    extra = dec(exceptional)
    if extra is not None and extra < 0:
        raise ValueError("negative exceptional FII")
    applied = standard if extra is None else extra
    with_igv = money(dec(cost) * (1 + applied))
    return Price(standard, applied, with_igv, money(with_igv / (1 + IGV)))


def valid_until(consulted, days=None):
    return consulted + timedelta(days=DEFAULT_VALIDITY_DAYS if days in (None, "") else int(days))


def validity_status(consulted, days, today):
    """Same order of tests as column 'Estado de vigencia'."""
    if consulted is None:
        return "Actualizar"
    end = valid_until(consulted, days)
    if today > end:
        return "Actualizar"
    if today + timedelta(days=EXPIRY_ALERT_DAYS) >= end:
        return "Próximo a vencer"
    return "Vigente"


def variation(previous, current):
    """(relative change, alert). The alert fires only above the threshold."""
    if not valid_cost(previous) or not valid_cost(current):
        return None, False
    change = dec(current) / dec(previous) - 1
    return change, abs(change) > VARIATION_ALERT
