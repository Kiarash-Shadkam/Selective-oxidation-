# SiOx-PINN: Physics-Informed Neural & PDE Workbench for Laser Selective Oxidation of Silicon

A physics-grounded simulation, moving-laser 3D/2D scanning, literature validation, and Physics-Informed Neural Network (`Kirchhoff-PINN`) modeling suite for localized laser-induced thermal & photonic selective oxidation of crystalline and polycrystalline (`TOPCon`) silicon.

## Core Physics & Numerical Architecture

- **Kirchhoff-Transformed Heat Conduction + Nonlinear Silicon Properties (`src/physics/siliconPhysics.ts`, `pytorch_pinn/physics_models.py`)**:
  - NIST Shomate $C_p(T)$ and Glassbrenner–Slack lattice thermal conductivity $k(T)$.
  - Temperature-dependent optical reflectivity $R(T)$ including Drude free-carrier absorption at $\lambda = 10.6\,\mu\text{m}$ ($\text{CO}_2$) and $\text{Si–O–Si}$ $1070\,\text{cm}^{-1}$ oxide phonon feedback.
  - Latent-heat enthalpy mushy-zone melt guard ($T_{\text{melt}} = 1687\,\text{K}$) and interfacial thermoelastic shear stress estimator $\sigma_{\text{th}}$.
- **Oxidation Kinetics & Non-Equilibrium Extensions**:
  - Deal–Grove + Massoud thin-oxide exponential kinetics, Ho–Plummer poly-Si grain-boundary doping enhancement, Young–Tiller / Boyd–Micheli supra-bandgap photonic boost ($h\nu > 3.15\,\text{eV}$), cleanroom parallel $\text{H}_2\text{O}$ oxidant pathway, and Duhamel–Jensen nanosecond intra-pulse peak temperature integrator.
- **Solvers & Adaptive PINN (`src/physics/pdeReferenceSolver.ts`, `src/physics/pinnEngine.ts`, `src/physics/laserScanSolver.ts`)**:
  - Implicit 2D axisymmetric $(r,z,t)$ ADI reference PDE solver with explicit time-step convergence diagnostics.
  - 3D moving-beam laser scanning solver (`line`, `raster`, `l_bend`, `ring`, `custom`) producing wafer topology maps $x_{\text{ox}}(x,y)$ and subsurface cross-sections $T(x,z)$.
  - Real Kirchhoff-coordinate MLP PINN with temporal causality weights, LRA adaptive boundary balancing, and optical homotopy continuation for $10.6\,\mu\text{m}$ thermal runaway regimes.
- **PyTorch Reference Implementation (`pytorch_pinn/`)**:
  - Standalone Python/PyTorch PINN, adaptive weights, physical models, and validation benchmarks.

## Three Main Operating Regimes (`results/three_main_regimes/`)

Generated directly from the coupled PDE + 3D scan + Kirchhoff-PINN solver (`npx tsx scripts/exportThreeRegimesResults.ts`) without empirical curve fitting:

1. **`N1` — Flagship UV 355 nm Pulsed Cleanroom Multi-Pass Scan on `poly-Si (TOPCon)`**:
   - Combines $25\,\text{ns}$ @ $80\,\text{kHz}$ Duhamel–Jensen pulse heating, cleanroom $p_{\text{H}_2\text{O}} = 0.03\,\text{atm}$, Ho–Plummer poly-Si kinetics, supra-bandgap photoemission, and 2-pass $4.0\,\text{mm/s}$ moving scan.
2. **`N2` — Visible 514 nm 90° L-Bend Corner Thermal Accumulation Control**:
   - Sub-melt 2-pass L-bend moving scan ($4.10\,\text{W}$, $0.85\,\text{mm/s}$, $p_{\text{H}_2\text{O}} = 0.02\,\text{atm}$) characterizing $90^\circ$ corner heat accumulation, lateral FWHM, and oxide uniformity.
3. **`N3` — $\text{CO}_2$ 10.6 µm Phonon-Feedback & Optical-Homotopy PINN Scan**:
   - Preheated $923.15\,\text{K}$ wafer with Drude $R(T)$, $\text{Si–O–Si}$ phonon absorption, and energy-conserving PINN homotopy (transitioning to pure PDE at epoch 53+).

Each regime directory under `results/three_main_regimes/` includes `regime_parameters.json`, radial & stress CSVs, transient kinetics & incubation lag CSVs, $31\times 31$ surface topology grids (oxide thickness & temperature), $2\text{D}$ $(x,z)$ depth cross-section matrices, along/cross-track profiles, PINN convergence logs, vector SVG figures, LaTeX booktabs tables, and a formatted Word case-study report, alongside a 5-stage ablation study (`04_Ablation_Innovation_Contribution_Study/`).

## Running Locally

```bash
npm install
npm run dev
```

To verify unit tests (18 physics, PINN, solver, and novel-regime tests) and regenerate the `results/three_main_regimes/` bundle:

```bash
npx tsx --test src/physics/siliconPhysics.test.ts
npx tsx scripts/exportThreeRegimesResults.ts
```
