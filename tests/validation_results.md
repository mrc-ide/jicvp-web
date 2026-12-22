# Validation results

64/64 checks passed: 280,320 daily infection counts identical to PREVAIL in R (dust2), 8 fitted runs (AFG_diphtheria_w155, AFG_diphtheria_w155_r0x1.4, GBR_measles_w27, GBR_measles_w27_r0x1.4, PSE_measles_w37, PSE_measles_w37_r0x0.7, SDN_pertussis_w151, SDN_pertussis_w151_r0x0.7), both the Skadi build and the served build, from the parameters R ran and the site's own.

| model | reference | scenario | parameters | identical daily infections | S within 1e-6 | deterministic max rel diff | pass |
|---|---|---|---|---|---|---|---|
| Skadi build (model.json) | AFG_diphtheria_w155 | RI maintained | R parameters | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155 | RI maintained | site scenario builder | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155 | RI stopped | R parameters | true | true | 1.6e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155 | RI stopped | site scenario builder | true | true | 1.6e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155_r0x1.4 | RI maintained | R parameters | true | true | 1.3e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155_r0x1.4 | RI maintained | site scenario builder | true | true | 1.3e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155_r0x1.4 | RI stopped | R parameters | true | true | 1.2e-15 | yes |
| Skadi build (model.json) | AFG_diphtheria_w155_r0x1.4 | RI stopped | site scenario builder | true | true | 1.2e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27 | RI maintained | R parameters | true | true | 3.9e-16 | yes |
| Skadi build (model.json) | GBR_measles_w27 | RI maintained | site scenario builder | true | true | 3.9e-16 | yes |
| Skadi build (model.json) | GBR_measles_w27 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27_r0x1.4 | RI maintained | R parameters | true | true | 2.1e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27_r0x1.4 | RI maintained | site scenario builder | true | true | 2.1e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27_r0x1.4 | RI stopped | R parameters | true | true | 3.4e-15 | yes |
| Skadi build (model.json) | GBR_measles_w27_r0x1.4 | RI stopped | site scenario builder | true | true | 3.4e-15 | yes |
| Skadi build (model.json) | PSE_measles_w37 | RI maintained | R parameters | true | true | 6.7e-16 | yes |
| Skadi build (model.json) | PSE_measles_w37 | RI maintained | site scenario builder | true | true | 6.7e-16 | yes |
| Skadi build (model.json) | PSE_measles_w37 | RI stopped | R parameters | true | true | 2.3e-15 | yes |
| Skadi build (model.json) | PSE_measles_w37 | RI stopped | site scenario builder | true | true | 2.3e-15 | yes |
| Skadi build (model.json) | PSE_measles_w37_r0x0.7 | RI maintained | R parameters | true | true | 6.7e-16 | yes |
| Skadi build (model.json) | PSE_measles_w37_r0x0.7 | RI maintained | site scenario builder | true | true | 6.7e-16 | yes |
| Skadi build (model.json) | PSE_measles_w37_r0x0.7 | RI stopped | R parameters | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | PSE_measles_w37_r0x0.7 | RI stopped | site scenario builder | true | true | 3.3e-16 | yes |
| Skadi build (model.json) | SDN_pertussis_w151 | RI maintained | R parameters | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151 | RI maintained | site scenario builder | true | true | 1.4e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151 | RI stopped | R parameters | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151 | RI stopped | site scenario builder | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151_r0x0.7 | RI maintained | R parameters | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151_r0x0.7 | RI maintained | site scenario builder | true | true | 1.5e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151_r0x0.7 | RI stopped | R parameters | true | true | 1.7e-15 | yes |
| Skadi build (model.json) | SDN_pertussis_w151_r0x0.7 | RI stopped | site scenario builder | true | true | 1.7e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155 | RI maintained | R parameters | true | true | 1.4e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155 | RI maintained | site scenario builder | true | true | 1.4e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155 | RI stopped | R parameters | true | true | 1.6e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155 | RI stopped | site scenario builder | true | true | 1.6e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155_r0x1.4 | RI maintained | R parameters | true | true | 1.3e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155_r0x1.4 | RI maintained | site scenario builder | true | true | 1.3e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155_r0x1.4 | RI stopped | R parameters | true | true | 1.2e-15 | yes |
| served build (hoisted) | AFG_diphtheria_w155_r0x1.4 | RI stopped | site scenario builder | true | true | 1.2e-15 | yes |
| served build (hoisted) | GBR_measles_w27 | RI maintained | R parameters | true | true | 3.9e-16 | yes |
| served build (hoisted) | GBR_measles_w27 | RI maintained | site scenario builder | true | true | 3.9e-16 | yes |
| served build (hoisted) | GBR_measles_w27 | RI stopped | R parameters | true | true | 1.4e-15 | yes |
| served build (hoisted) | GBR_measles_w27 | RI stopped | site scenario builder | true | true | 1.4e-15 | yes |
| served build (hoisted) | GBR_measles_w27_r0x1.4 | RI maintained | R parameters | true | true | 2.1e-15 | yes |
| served build (hoisted) | GBR_measles_w27_r0x1.4 | RI maintained | site scenario builder | true | true | 2.1e-15 | yes |
| served build (hoisted) | GBR_measles_w27_r0x1.4 | RI stopped | R parameters | true | true | 3.4e-15 | yes |
| served build (hoisted) | GBR_measles_w27_r0x1.4 | RI stopped | site scenario builder | true | true | 3.4e-15 | yes |
| served build (hoisted) | PSE_measles_w37 | RI maintained | R parameters | true | true | 6.7e-16 | yes |
| served build (hoisted) | PSE_measles_w37 | RI maintained | site scenario builder | true | true | 6.7e-16 | yes |
| served build (hoisted) | PSE_measles_w37 | RI stopped | R parameters | true | true | 2.3e-15 | yes |
| served build (hoisted) | PSE_measles_w37 | RI stopped | site scenario builder | true | true | 2.3e-15 | yes |
| served build (hoisted) | PSE_measles_w37_r0x0.7 | RI maintained | R parameters | true | true | 6.7e-16 | yes |
| served build (hoisted) | PSE_measles_w37_r0x0.7 | RI maintained | site scenario builder | true | true | 6.7e-16 | yes |
| served build (hoisted) | PSE_measles_w37_r0x0.7 | RI stopped | R parameters | true | true | 3.3e-16 | yes |
| served build (hoisted) | PSE_measles_w37_r0x0.7 | RI stopped | site scenario builder | true | true | 3.3e-16 | yes |
| served build (hoisted) | SDN_pertussis_w151 | RI maintained | R parameters | true | true | 1.4e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151 | RI maintained | site scenario builder | true | true | 1.4e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151 | RI stopped | R parameters | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151 | RI stopped | site scenario builder | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151_r0x0.7 | RI maintained | R parameters | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151_r0x0.7 | RI maintained | site scenario builder | true | true | 1.5e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151_r0x0.7 | RI stopped | R parameters | true | true | 1.7e-15 | yes |
| served build (hoisted) | SDN_pertussis_w151_r0x0.7 | RI stopped | site scenario builder | true | true | 1.7e-15 | yes |

Generated by `node tests/validate.mjs` on 2026-12-22.
