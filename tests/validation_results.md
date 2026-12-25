# Validation results

64/64 checks passed: 280,320 daily infection counts identical to PREVAIL in R (dust2), 8 fitted runs (AFG_diphtheria_w162, AFG_diphtheria_w162_r0x1.4, GBR_measles_w92, GBR_measles_w92_r0x1.4, PSE_measles_w63, PSE_measles_w63_r0x0.7, SDN_pertussis_w77, SDN_pertussis_w77_r0x0.7), both the Skadi build and the served build, from the parameters R ran and the site's own.

| model | reference | scenario | parameters | identical daily infections | S within 1e-6 | deterministic max rel diff | pass |
|---|---|---|---|---|---|---|---|
| Skadi build (model.json) | AFG_diphtheria_w162 | RI maintained | R parameters | true | true | 9.7e-16 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162 | RI maintained | site scenario builder | true | true | 9.7e-16 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162 | RI stopped | R parameters | true | true | 1.2e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162 | RI stopped | site scenario builder | true | true | 1.2e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162_r0x1.4 | RI maintained | R parameters | true | true | 1.3e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162_r0x1.4 | RI maintained | site scenario builder | true | true | 1.3e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162_r0x1.4 | RI stopped | R parameters | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w162_r0x1.4 | RI stopped | site scenario builder | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92 | RI maintained | R parameters | true | true | 5.6e-16 | yes |
| Skadi build (model.json) | GBR_measles_w92 | RI maintained | site scenario builder | true | true | 5.6e-16 | yes |
| Skadi build (model.json) | GBR_measles_w92 | RI stopped | R parameters | true | true | 2.2e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92 | RI stopped | site scenario builder | true | true | 2.2e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92_r0x1.4 | RI maintained | R parameters | true | true | 1.0e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92_r0x1.4 | RI maintained | site scenario builder | true | true | 1.0e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92_r0x1.4 | RI stopped | R parameters | true | true | 1.0e-15 | yes |
| Skadi build (model.json) | GBR_measles_w92_r0x1.4 | RI stopped | site scenario builder | true | true | 1.0e-15 | yes |
| Skadi build (model.json) | PSE_measles_w63 | RI maintained | R parameters | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63 | RI maintained | site scenario builder | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63 | RI stopped | R parameters | true | true | 8.0e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63 | RI stopped | site scenario builder | true | true | 8.0e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63_r0x0.7 | RI maintained | R parameters | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63_r0x0.7 | RI maintained | site scenario builder | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63_r0x0.7 | RI stopped | R parameters | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w63_r0x0.7 | RI stopped | site scenario builder | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | SDN_pertussis_w77 | RI maintained | R parameters | true | true | 1.8e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77 | RI maintained | site scenario builder | true | true | 1.8e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77_r0x0.7 | RI maintained | R parameters | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77_r0x0.7 | RI maintained | site scenario builder | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77_r0x0.7 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w77_r0x0.7 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162 | RI maintained | R parameters | true | true | 9.7e-16 | yes |
| served build (hoisted) | AFG_diphtheria_w162 | RI maintained | site scenario builder | true | true | 9.7e-16 | yes |
| served build (hoisted) | AFG_diphtheria_w162 | RI stopped | R parameters | true | true | 1.2e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162 | RI stopped | site scenario builder | true | true | 1.2e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162_r0x1.4 | RI maintained | R parameters | true | true | 1.3e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162_r0x1.4 | RI maintained | site scenario builder | true | true | 1.3e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162_r0x1.4 | RI stopped | R parameters | true | true | 1.5e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w162_r0x1.4 | RI stopped | site scenario builder | true | true | 1.5e-15 | yes |
| served build (hoisted) | GBR_measles_w92 | RI maintained | R parameters | true | true | 5.6e-16 | yes |
| served build (hoisted) | GBR_measles_w92 | RI maintained | site scenario builder | true | true | 5.6e-16 | yes |
| served build (hoisted) | GBR_measles_w92 | RI stopped | R parameters | true | true | 2.2e-15 | yes |
| served build (hoisted) | GBR_measles_w92 | RI stopped | site scenario builder | true | true | 2.2e-15 | yes |
| served build (hoisted) | GBR_measles_w92_r0x1.4 | RI maintained | R parameters | true | true | 1.0e-15 | yes |
| served build (hoisted) | GBR_measles_w92_r0x1.4 | RI maintained | site scenario builder | true | true | 1.0e-15 | yes |
| served build (hoisted) | GBR_measles_w92_r0x1.4 | RI stopped | R parameters | true | true | 1.0e-15 | yes |
| served build (hoisted) | GBR_measles_w92_r0x1.4 | RI stopped | site scenario builder | true | true | 1.0e-15 | yes |
| served build (hoisted) | PSE_measles_w63 | RI maintained | R parameters | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w63 | RI maintained | site scenario builder | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w63 | RI stopped | R parameters | true | true | 8.0e-16 | yes |
| served build (hoisted) | PSE_measles_w63 | RI stopped | site scenario builder | true | true | 8.0e-16 | yes |
| served build (hoisted) | PSE_measles_w63_r0x0.7 | RI maintained | R parameters | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w63_r0x0.7 | RI maintained | site scenario builder | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w63_r0x0.7 | RI stopped | R parameters | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w63_r0x0.7 | RI stopped | site scenario builder | true | true | 3.3e-16 | yes |
| served build (hoisted) | SDN_pertussis_w77 | RI maintained | R parameters | true | true | 1.8e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77 | RI maintained | site scenario builder | true | true | 1.8e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77_r0x0.7 | RI maintained | R parameters | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77_r0x0.7 | RI maintained | site scenario builder | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77_r0x0.7 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| served build (hoisted) | SDN_pertussis_w77_r0x0.7 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |

Generated by `node tests/validate.mjs` on 2026-12-25.
