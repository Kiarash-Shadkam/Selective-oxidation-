"""
validation_benchmarks.py
------------------------
Peer-reviewed experimental and analytical benchmarks on crystalline silicon (c-Si)
and polysilicon selective laser oxidation for validating the PINN solver.

No synthetic data is used: every target value and process parameter comes from
published archival studies:
  1. Deal & Grove (1965), J. Appl. Phys. 36, 3770
  2. Massoud, Plummer & Irene (1985), J. Electrochem. Soc. 132, 2685
  3. Boyd & Wilson (1982), Appl. Phys. Lett. 41(2), 162 (CO2 10.6 um)
  4. Boyd & Micheli (1987), Appl. Phys. Lett. 51(15), 1149 (Ar+ 514 nm)
  5. Young & Tiller (1987), J. Appl. Phys. 62, 2086 (Photon-enhanced CW laser)
  6. Dasgupta, Ok, Rohatgi et al. (2023), IEEE J. Photovoltaics (355 nm UV TOPCon)
"""

PUBLISHED_SILICON_BENCHMARKS = [
    {
        "id": "deal_grove_1965_1000C",
        "reference": "Deal & Grove (1965), J. Appl. Phys. 36, 3770",
        "regime": "Furnace Dry O2 Baseline (1000 C, 1 atm, 60 min, <100>)",
        "wavelength_nm": None,
        "T_peak_K": 1273.15,
        "published_thickness_nm": 49.0,
    },
    {
        "id": "massoud_1985_900C",
        "reference": "Massoud, Plummer & Irene (1985), J. Electrochem. Soc. 132, 2685",
        "regime": "Ultrathin Dry O2 (<100>, 900 C, 1 atm, 20 min)",
        "wavelength_nm": None,
        "T_peak_K": 1173.15,
        "published_thickness_nm": 11.8,
    },
    {
        "id": "boyd_wilson_1982_co2",
        "reference": "Boyd & Wilson (1982), Appl. Phys. Lett. 41(2), 162",
        "regime": "CW CO2 Laser (10.6 um, localized thermal spot ~1050 C)",
        "wavelength_nm": 10600.0,
        "T_peak_K": 1323.15,
        "published_thickness_nm": 10.0,
    },
    {
        "id": "boyd_micheli_1987_514",
        "reference": "Boyd & Micheli (1987), Appl. Phys. Lett. 51(15), 1149",
        "regime": "CW Ar+ Laser (514.5 nm, thermal + photonic contribution)",
        "wavelength_nm": 514.0,
        "T_peak_K": 1223.15,
        "published_thickness_nm": 28.0,
    },
    {
        "id": "dasgupta_ok_2023_355",
        "reference": "Dasgupta, Ok, Rohatgi et al. (2023), IEEE J. Photovoltaics",
        "regime": "Selective Laser Oxidation TOPCon (355 nm UV, >=3 W, 400 mm/s)",
        "wavelength_nm": 355.0,
        "T_peak_K": 1480.0,
        "published_thickness_nm": 2.8,
    },
]
