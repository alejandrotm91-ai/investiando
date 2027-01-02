# Memoria de Cálculo — DCF (Discounted Cash Flow)
**Plataforma de referencia:** investiando.app  
**Lo que aplica la app está en §11** (tasas, fases y valor terminal actuales).  
**Propósito:** Instrucción estructurada para que un LLM calcule el valor intrínseco por acción usando DCF con los campos exactos disponibles en la terminal y el Excel exportado de investiando.

---

## 0. Lógica del modelo DCF

El DCF responde: **¿cuánto vale hoy el derecho a recibir todos los flujos de caja futuros del negocio?**

```
Equity Value por acción = (Σ PV de FCF proyectados + PV del Valor Terminal − Net Debt) / Shares
```

Cuatro pasos en orden estricto:

```
Paso 1 → FCF base y proyección (numerador del modelo)
Paso 2 → WACC (tasa de descuento)
Paso 3 → Valor Terminal (valor del negocio después del año N)
Paso 4 → Equity bridge (de Enterprise Value a precio por acción)
```

---

## 1. Inputs — campos exactos en investiando.app

### 1.1 Del panel HEALTH & LIQUIDITY (terminal)

| Variable DCF | Campo en terminal | Nota |
|---|---|---|
| FCF base `FCF₀` | **Free Cash Flow** | FCF TTM — punto de partida del modelo |
| Caja total `CASH` | **Total Cash** | Suma de Cash & Equivalents + Short-term investments si aplica |
| Deuda total `DEBT` | **Total Debt** | Deuda financiera bruta (no operativa) |

### 1.2 Del panel VALUATION MULTIPLES (terminal)

| Variable DCF | Campo en terminal | Nota |
|---|---|---|
| Market Cap `MKTCAP` | **Market Cap** | Para calcular WACC (weight of equity) |
| EV/EBITDA | **EV / EBITDA** | Sanity check del modelo al final |

### 1.3 Del panel PROFITABILITY & MARGINS (terminal)

| Variable DCF | Campo en terminal | Nota |
|---|---|---|
| Margen operativo | **Operating Margin** | Referencia para proyectar FCF por margen |
| Margen neto | **Net Profit Margin** | Sanity check de conversión a FCF |

### 1.4 Del panel DIVIDENDS & TRADING (terminal)

| Variable DCF | Campo en terminal | Nota |
|---|---|---|
| Beta `β` | **Beta (5Y Vol)** | Input clave para calcular costo de equity (CAPM) |

### 1.5 Del Excel exportado — sheet `income statement`

| Variable DCF | Fila en Excel | Columna a usar |
|---|---|---|
| Revenue base `REV₀` | **Total Revenue** | Valor más reciente (primera columna de datos) |
| Revenue CAGR histórico | **Total Revenue** | Columna **CAGR** (precalculada) |
| EBITDA base | **EBITDA** | Valor más reciente |
| EBITDA CAGR | **EBITDA** | Columna **CAGR** |
| D&A (Depreciación) | **Reconciled Depreciation** | Valor más reciente |
| Tax rate | **Tax Rate for Calculations** | Valor más reciente (decimal, ej. 0.17 = 17%) |
| Operating Income base | **Operating Income** | Valor más reciente |
| Operating Income CAGR | **Operating Income** | Columna **CAGR** |

### 1.6 Del Excel exportado — sheet `cash flow`

| Variable DCF | Fila en Excel | Nota |
|---|---|---|
| FCF base verificado | **Free Cash Flow** | Confirma el dato de la terminal |
| FCF CAGR histórico | **Free Cash Flow** | Columna **CAGR** (precalculada) — usar como referencia de proyección |
| Operating Cash Flow `OCF` | **Operating Cash Flow** | Para calcular FCF si Free Cash Flow no está disponible |
| Capex `CAPEX` | **Capital Expenditure** | Valor negativo en Excel → usar valor absoluto |
| D&A confirmado | **Depreciation & Amortization** | Debe coincidir con income statement |

> **Fórmula verificación FCF:**  
> `FCF = Operating Cash Flow − |Capital Expenditure|`  
> Si difiere del campo **Free Cash Flow** de la terminal en >5%, usar el calculado manualmente.

### 1.7 Del Excel exportado — sheet `balance sheet`

| Variable DCF | Fila en Excel | Nota |
|---|---|---|
| Shares diluted `SHARES` | **Ordinary Shares Number** | Valor más reciente |
| Deuda total confirmada | **Total Debt** | Confirma dato de la terminal |
| Caja confirmada | **Cash & Equivalents** | Confirma dato de la terminal |
| Stockholders Equity | **Stockholders Equity** | Para calcular WACC (weight of equity) |

---

## 2. Paso 1 — FCF base y proyección

### 2.1 FCF base

```
FCF₀ = Free Cash Flow (terminal, Health & Liquidity)

Verificar con Excel:
FCF₀_verificado = Operating Cash Flow − |Capital Expenditure|
                   [sheet cash flow, valores más recientes]

Si |FCF₀ − FCF₀_verificado| / FCF₀ > 5% → usar FCF₀_verificado y documentar diferencia
```

### 2.2 Margen FCF histórico (para anclar proyecciones)

```
Margen_FCF = FCF₀ / REV₀
           = Free Cash Flow / Total Revenue   [ambos del periodo más reciente]
```

Este margen es el ancla de las proyecciones. Si el margen es estable históricamente, proyectar FCF por margen. Si es volátil, proyectar por tasa de crecimiento directa.

### 2.3 Tasa de crecimiento FCF — definición por fases

**Fase 1 (años 1–5): crecimiento alto**

```
FCF_CAGR_hist  = columna CAGR de "Free Cash Flow" en sheet cash flow
REV_CAGR_hist  = columna CAGR de "Total Revenue" en sheet income statement
OPINC_CAGR_hist = columna CAGR de "Operating Income" en sheet income statement

g_fase1 = promedio(FCF_CAGR_hist, REV_CAGR_hist, OPINC_CAGR_hist)
          [aplicar haircut de 20-30% si algún CAGR > 40% por base baja]
```

**Fase 2 (años 6–10): desaceleración gradual**

```
g_fase2_inicio = g_fase1 × 0.60    [60% de la tasa de fase 1]
g_fase2_final  = g_fase1 × 0.30    [30% de la tasa de fase 1, en año 10]
                 [interpolar linealmente entre años 6 y 10]
```

**Regla de desaceleración máxima:**  
Si `g_fase1 > 25%` → `g_fase2` no puede superar `g_fase1 × 0.5` en año 6.  
Si `g_fase1 < 10%` → usar `g_fase2` flat igual a `g_fase1` (negocio maduro estable).

### 2.4 Proyección año a año

```
Para año t en [1..10]:
  Si t ≤ 5:  FCF_t = FCF_{t-1} × (1 + g_fase1)
  Si t > 5:  g_t   = g_fase2_inicio − (t−6) × (g_fase2_inicio − g_fase2_final) / 4
             FCF_t = FCF_{t-1} × (1 + g_t)
```

### 2.5 Alternativa — proyección por margen FCF sobre Revenue

Usar cuando el margen FCF es más estable que el crecimiento absoluto:

```
REV_t  = REV₀ × (1 + g_revenue)^t       [g_revenue = REV_CAGR_hist con haircut]
FCF_t  = REV_t × Margen_FCF_proyectado   [mantener o comprimir levemente en fase 2]
```

---

## 3. Paso 2 — WACC

### 3.1 Costo de equity (CAPM)

```
Ke = Rf + β × ERP

Donde:
  Rf  = tasa libre de riesgo (US 10Y Treasury — fuente externa, típicamente 4.0–4.5%)
  β   = Beta (5Y Vol)   [panel DIVIDENDS & TRADING de la terminal]
  ERP = equity risk premium (usar 5.5% como estándar; ajustar a 6% para mercados emergentes)
```

### 3.2 Costo de deuda

```
Kd_bruto = Interest Expense / Total Debt
         = [sheet income statement, fila "Interest Expense", valor más reciente]
           / [sheet balance sheet, fila "Total Debt", valor más reciente]

Kd_neto  = Kd_bruto × (1 − Tax Rate)
         = Kd_bruto × (1 − Tax Rate for Calculations)   [sheet income statement]
```

### 3.3 Pesos de capital (weights)

```
E  = Market Cap                            [panel VALUATION MULTIPLES]
D  = Total Debt                            [panel HEALTH & LIQUIDITY]
V  = E + D

We = E / V    [peso del equity]
Wd = D / V    [peso de la deuda]
```

### 3.4 WACC final

```
WACC = (We × Ke) + (Wd × Kd_neto)
```

**Rangos de referencia por tipo de negocio:**

| Tipo de negocio | Beta típico | WACC típico |
|---|---|---|
| Red de pagos (MA, V) | 0.75–0.90 | 7.5–9.0% |
| Tecnología de consumo | 1.10–1.40 | 9.0–11.0% |
| Semiconductores / AI | 1.80–2.30 | 11.0–14.0% |
| Utilities / consumo básico | 0.40–0.70 | 6.0–8.0% |

> Si el WACC calculado cae fuera del rango típico para el sector, revisar el Beta. Un Beta anómalo (p.ej. >2.5 o <0.3) puede requerir ajuste manual o uso del beta desapalancado del sector.

---

## 4. Paso 3 — Valor Terminal

### 4.1 Método Gordon Growth (perpetuidad con crecimiento)

```
VT_bruto = FCF_10 × (1 + g_terminal) / (WACC − g_terminal)

Donde:
  FCF_10     = FCF proyectado en el año 10 (último año de Fase 2)
  g_terminal = tasa de crecimiento perpetua (ver tabla abajo)
```

**Selección de `g_terminal` según perfil del negocio:**

| Perfil | g_terminal | Criterio |
|---|---|---|
| Negocio maduro, mercado desarrollado | 2.0–2.5% | PIB nominal largo plazo |
| Negocio con crecimiento secular moderado | 2.5–3.5% | PIB + penetración de mercado |
| Negocio con ventaja competitiva fuerte y TAM amplio | 3.5–4.5% | Expansión global confirmada |
| Tecnología en hiper-crecimiento (AI, cloud) | NO usar >4.5% | Riesgo de disruption demasiado alto |

> **Regla dura:** `g_terminal < WACC − 3%`. Si no se cumple, el denominador colapsa y el modelo es inválido.

### 4.2 PV del Valor Terminal

```
PV_VT = VT_bruto / (1 + WACC)^10
```

### 4.3 Sanity check del Valor Terminal

```
% VT sobre EV total = PV_VT / (Σ PV_FCF + PV_VT)

Rango saludable: 55–75%
Si % VT > 80% → el modelo depende demasiado del terminal; revisar g_fase2 o extender a 15 años
Si % VT < 40% → inusual; verificar que FCF fase 1 no está sobreestimado
```

---

## 5. Paso 4 — Equity Bridge → precio por acción

### 5.1 De FCF descontados a Enterprise Value

```
PV_FCF_t = FCF_t / (1 + WACC)^t        [para t = 1..10]

EV = Σ PV_FCF_t (t=1..10) + PV_VT
```

### 5.2 De Enterprise Value a Equity Value

```
Net_Debt = Total Debt − Total Cash
         = [balance sheet "Total Debt"] − [balance sheet "Cash & Equivalents"]

Equity_Value = EV − Net_Debt

Nota: si Net_Debt es negativo (más caja que deuda) → SUMAR al EV (es net cash positivo)
```

### 5.3 Precio por acción

```
Fair_Value_por_acción = Equity_Value / Ordinary Shares Number
                        [sheet balance sheet, valor más reciente]
```

---

## 6. Tabla de salida estándar DCF

```
DCF — [TICKER]  |  Precio actual: $___  |  Fecha: ___
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

INPUTS BASE (investiando.app)
  Free Cash Flow (TTM):           $___     ← Health & Liquidity
  Operating Cash Flow:            $___     ← cash flow sheet
  Capital Expenditure:            $___     ← cash flow sheet (valor absoluto)
  FCF verificado (OCF − Capex):   $___     ← calculado
  Total Revenue:                  $___     ← income statement sheet
  Margen FCF:                      ___%    ← FCF / Revenue
  Total Cash:                     $___     ← Health & Liquidity
  Total Debt:                     $___     ← Health & Liquidity
  Net Debt:                       $___     ← calculado (Debt − Cash)
  Ordinary Shares Number:          ___     ← balance sheet sheet
  Beta (5Y Vol):                   ___     ← Dividends & Trading
  Tax Rate:                        ___%    ← income statement sheet

WACC
  Rf (10Y Treasury):               ___%    ← fuente externa
  Beta:                            ___
  ERP:                            5.5%    ← estándar
  Ke (costo equity):               ___%    ← CAPM
  Kd_bruto (Int.Exp / Debt):       ___%    ← calculado
  Kd_neto (post-tax):              ___%    ← Kd × (1 − Tax Rate)
  Weight equity / deuda:           ___% / ___%
  WACC:                            ___%

PROYECCIÓN FCF
  FCF CAGR hist. (Excel):          ___%    ← CAGR col., cash flow sheet
  Revenue CAGR hist.:              ___%    ← CAGR col., income statement
  g_fase1 (años 1–5):              ___%
  g_fase2 (años 6–10):          ___% → ___%  [declinando]

  Año  FCF_proyectado   Factor_desc   PV_FCF
   1   $___             ___           $___
   2   $___             ___           $___
   3   $___             ___           $___
   4   $___             ___           $___
   5   $___             ___           $___
   6   $___             ___           $___
   7   $___             ___           $___
   8   $___             ___           $___
   9   $___             ___           $___
  10   $___             ___           $___
  Σ PV FCF (10 años):               $___

VALOR TERMINAL
  FCF año 10:                      $___
  g_terminal:                      ___%
  WACC − g:                        ___%
  VT bruto:                        $___
  PV del VT:                       $___
  % VT sobre EV:                    ___%   ← sanity check

EQUITY BRIDGE
  Σ PV FCF:                        $___
  + PV Valor Terminal:             $___
  = Enterprise Value:              $___
  − Net Debt:                      $___
  = Equity Value:                  $___
  ÷ Shares:                         ___
  = Fair Value por acción:         $___

ESCENARIOS
                     Bajista       Base       Alcista
  g_fase1:            ___%         ___%        ___%
  g_terminal:         ___%         ___%        ___%
  WACC:               ___%         ___%        ___%
  Fair Value:         $___         $___        $___
  vs. precio actual:  ____%        ____%       ____%

SANITY CHECKS
  EV/EBITDA implícito del modelo:  ___×   vs. terminal: ___×  [panel Valuation Multiples]
  FCF yield implícito (FCF/MKTCAP): ___%
  Margen de seguridad (base):       ___%
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

---

## 7. Ejemplo numérico verificado — Nvidia (NVDA)

Usando datos reales del Excel de investiando exportado (Apr 2026):

```
─── INPUTS BASE ─────────────────────────────────────────────────────────
Free Cash Flow (terminal):       $46.34B    ← Health & Liquidity
Operating Cash Flow (Excel):     $50.34B    ← cash flow sheet, Apr 2026
Capital Expenditure (Excel):     $1.76B     ← cash flow sheet, Apr 2026 (absoluto)
FCF verificado:                  $50.34B − $1.76B = $48.58B
  → Diferencia vs. terminal: (48.58 − 46.34) / 46.34 = 4.8% < 5% ✓ usar terminal
Total Revenue (Excel):           $81.62B    ← income statement, Apr 2026
Margen FCF:                      $46.34B / $81.62B = 56.8%
Total Cash:                      $53.17B    ← Health & Liquidity
Total Debt:                      $12.81B    ← Health & Liquidity
Net Debt:                        $12.81B − $53.17B = −$40.36B  (net CASH positivo)
Ordinary Shares Number:          24.22B     ← balance sheet, Apr 2026
Beta (5Y Vol):                   2.22       ← Dividends & Trading
Tax Rate (Excel):                17%        ← income statement, Apr 2026

─── WACC ────────────────────────────────────────────────────────────────
Rf  = 4.3%  (10Y UST, ago 2026 — fuente externa)
β   = 2.22
ERP = 5.5%
Ke  = 4.3% + 2.22 × 5.5% = 4.3% + 12.21% = 16.51%

Interest Expense (Excel):    $102M
Total Debt (Excel):          $12.35B
Kd_bruto = 0.102 / 12.35 = 0.83%
Kd_neto  = 0.83% × (1 − 0.17) = 0.69%

Market Cap = $5.45T → E = 5,450B
Total Debt = 12.35B → D = 12.35B
V = 5,462.35B
We = 5,450 / 5,462 = 99.8%
Wd = 12.35 / 5,462 = 0.2%

WACC = (0.998 × 16.51%) + (0.002 × 0.69%) = 16.49% ≈ 16.5%
  → Ajuste: WACC calculado es muy alto por beta 2.22.
  → Usar WACC 10% (normalizado a beta sectorial de largo plazo ~1.4)
  → Documentar: WACC sensible entre 9.5% y 13% para análisis de sensibilidad

─── PROYECCIÓN FCF ──────────────────────────────────────────────────────
FCF_CAGR_hist (Excel, col CAGR):   16.7%  ← cash flow, Free Cash Flow CAGR
REV_CAGR_hist (Excel, col CAGR):   16.7%  ← income statement, Total Revenue CAGR
OPINC_CAGR_hist (Excel):           25.4%  ← income statement, Operating Income CAGR

  → CAGRs históricos del Excel reflejan 4 periodos (Ene 2025 – Apr 2026)
  → g_fase1 base: usar 35% (forward consensus, dado Blackwell ramp)
  → Con haircut conservador: 25%

FCF₀ = $46.34B
Fase 1 (g=25%):  Año1=$57.9B  Año2=$72.4B  Año3=$90.5B  Año4=$113.2B  Año5=$141.5B
Fase 2 (25%→8%): Año6=$163.8B Año7=$183.5B Año8=$198.2B Año9=$209.1B  Año10=$215.4B

─── WACC = 10%, FACTOR DESCUENTO ────────────────────────────────────────
PV_FCF:
  Año1: 57.9/1.10¹  = $52.6B     Año6:  163.8/1.10⁶  = $92.4B
  Año2: 72.4/1.10²  = $59.8B     Año7:  183.5/1.10⁷  = $94.1B
  Año3: 90.5/1.10³  = $68.0B     Año8:  198.2/1.10⁸  = $92.5B
  Año4: 113.2/1.10⁴ = $77.3B     Año9:  209.1/1.10⁹  = $88.6B
  Año5: 141.5/1.10⁵ = $87.9B     Año10: 215.4/1.10¹⁰ = $83.1B

Σ PV FCF = $796.3B

─── VALOR TERMINAL ──────────────────────────────────────────────────────
g_terminal = 3.5%
VT_bruto   = $215.4B × 1.035 / (0.10 − 0.035) = $215.4B × 1.035 / 0.065 = $3,430B
PV_VT      = $3,430B / 1.10¹⁰ = $1,323B

% VT sobre EV = 1,323 / (796 + 1,323) = 62.4% ✓ (dentro de rango 55–75%)

─── EQUITY BRIDGE ───────────────────────────────────────────────────────
EV           = $796.3B + $1,323B = $2,119B
− Net Debt   = − (−$40.36B) = + $40.36B  [es net cash → SUMA]
Equity Value = $2,119B + $40.36B = $2,160B
÷ Shares     = 24.22B
Fair Value   = $2,160B / 24.22B = $89.2 por acción

  → Nota: precio actual ~$224 → modelo base implica OVERVALUED a WACC 10%, g=25% fase1
  → Escenario alcista (WACC 9%, g=40% fase1, g_term=4%): Fair Value ≈ $196
  → Conclusión: precio actual descuenta escenario muy optimista de crecimiento

─── SANITY CHECKS ───────────────────────────────────────────────────────
EV/EBITDA implícito: EV $2,119B / EBITDA $71B = 29.8×
  vs. terminal EV/EBITDA: 32.68× ← panel Valuation Multiples → coherente ✓
FCF yield implícito: $46.34B / $5,450B MKTCAP = 0.85%
  → Yield muy bajo confirma que el mercado paga por crecimiento futuro, no FCF actual
```

---

## 8. Análisis de sensibilidad — tabla estándar

Siempre calcular la siguiente matriz WACC × g_terminal:

```
Fair Value por acción ($)
             g_terminal
WACC     2.0%    2.5%    3.0%    3.5%    4.0%    4.5%
─────────────────────────────────────────────────────
 8.0%    $___    $___    $___    $___    $___    $___
 8.5%    $___    $___    $___    $___    $___    $___
 9.0%    $___    $___    $___    $___    $___    $___
 9.5%    $___    $___    $___    $___    $___    $___
10.0%    $___    $___    $___    $___    $___    $___
10.5%    $___    $___    $___    $___    $___    $___
11.0%    $___    $___    $___    $___    $___    $___
─────────────────────────────────────────────────────
Celda sombreada = combinación base
```

Fórmula para cada celda:

```
PV_FCF_acumulado(g_f1, g_f2, WACC)  +  [FCF_10 × (1+g_t) / (WACC − g_t)] / (1+WACC)^10
− Net_Debt
÷ Shares
```

---

## 9. Flags de alerta — específicos para DCF

| Condición | Flag | Acción |
|---|---|---|
| `WACC calculado > 15%` | ⚠️ Beta anómalo o empresa sin deuda | Usar WACC sectorial de referencia; documentar diferencia |
| `% VT > 80%` | ⚠️ Modelo dependiente del terminal | Extender horizonte a 15 años o reducir g_fase2 |
| `g_terminal ≥ WACC − 2%` | 🚫 Modelo matemáticamente inestable | g_terminal nunca puede exceder WACC; reducir g_terminal |
| `FCF negativo en algún año histórico` | ⚠️ Negocio en transición | Usar Operating Income × (1 − Tax) en vez de FCF como base |
| `FCF verificado difiere >5% del terminal` | ⚠️ Timing o one-offs | Usar FCF calculado (OCF − Capex) y documentar |
| `Margen FCF > 50%` | ✅ Negocio tipo red / software | Normal; no ajustar a la baja salvo competencia estructural |
| `Net Debt negativo` (net cash) | ✅ Sumar al EV en el bridge | No restar; es valor adicional para el accionista |
| `EV/EBITDA implícito difiere >30% del terminal` | ⚠️ Modelo fuera de mercado | Revisar g_fase1 o WACC; el mercado puede tener razón |

---

## 10. Diferencias clave DCF vs. Bogle — recordatorio

| Dimensión | DCF | Bogle |
|---|---|---|
| Pregunta que responde | ¿Cuánto vale el negocio? | ¿Qué retorno obtengo si compro hoy? |
| Tasa de descuento | WACC del negocio | Hurdle rate personal del inversor |
| Qué descuenta | Flujos de caja libres (FCF) | Precio de salida (EPS × P/E) |
| Sensibilidad crítica | WACC y g_terminal | P/E de salida y EPS CAGR |
| Fair value más alto cuando | WACC bajo, g alto | P/E salida > P/E actual y EPS crece rápido |
| Fuente de datos primaria | Excel (cash flow + income statement) | Terminal (panel Dividends & Trading) |
| Requiere fuente externa | WACC (Rf, ERP) | P/E histórico 5Y/10Y |

---

## 11. Implementación en la terminal (`src/utils/threeStatementModel.ts`)

**Manda esta sección.** Las §0–§10 son la memoria original (teoría general del DCF); donde no coincidan con esta tabla (tasas, fases, valor terminal, descuento), vale lo de aquí. Revisado el 25-12-2026 con las 420 empresas de la referencia y un repaso histórico 2019-2025.

El **valor intrínseco** que muestra la app es la media de varios métodos (§11.7, `intrinsicValue()`), en Stock Explorer, Análisis, Posiciones (vista Valoración y ficha) y el informe con IA. El DCF es uno de ellos: `runDcf(annual, quarterly, quote, escenario, propio?)` → `DcfModel`.

| Paso | Regla implementada |
|---|---|
| Fuente | Estados de la SEC (`src/worker/sec/`); Yahoo rellena huecos y da precio, beta y capitalización. Beneficio operativo: el publicado o, si no lo hay (J&J, Exxon, IBM, Nike), antes de impuestos + intereses. Capex = inmovilizado + software + intangibles, sin compras de intangibles que en realidad son adquisiciones (> 2× el resto y > 10 % de ventas: Synopsys con Ansys) |
| Ancla | 12 meses = 4 últimos trimestres; una partida que falta en los trimestres sale del último ejercicio |
| A quién no se valora (`block`) | Inmobiliarias (`reit`), cuentas en otra moneda que no se han podido pasar a dólares (`foreign`, §11.10), sin datos o sin acciones: no hay DCF. Financieras: §11.6; sin beneficio o sin acciones, `financial`; si crecer pide más capital del que ganan, `burns_capital`. Sin beneficio operativo (`no_profit`; `past_losses` si hoy lo hay pero su margen normal es negativo: SanDisk), sin capex publicado (`no_capex`) o con deuda mayor que el negocio (`debt_exceeds`): sin cifra, pero el usuario puede poner sus supuestos |
| Crecimiento años 1–5 | Media de: anual medio de los ejercicios, últimos 12 meses y último trimestre interanual. Entre −10 % y 25 %. **Por encima del 40 %** (Bloom Energy, NVIDIA, Reddit): un tercio de ese ritmo, entre el 25 y el 30 % de media anual, y repartido como de verdad ocurre (`fastGrowthShape`, `growthPath()`): el primer año el 60 % de su ritmo (máx. 60 %) y, cada año, lo que pasa del 20 % se queda en un tercio (Bloom: 54, 32, 24, 22 y 21 %). El supuesto que se ve y se puede cambiar es la media; los años 6-10 frenan desde el quinto. Compra reciente (fondo de comercio e intangibles suben > 10 % del activo en dos años): el de los ejercicios cerrados, si es menor (≥ 2 %). Cíclicas: el de los ejercicios, entre 0 % y 5 %. **Empresas que se separaron de parte del negocio** (`comparableYears`: ≥ 2 trimestres rehechos > 10 % por debajo de lo publicado y un ejercicio cuyas ventas caen 0,6-1,7 veces lo mismo, en logaritmos): solo cuentan los ejercicios comparables; con menos de 4, únicamente los 12 meses y el último trimestre (Becton Dickinson); cíclicas con menos de 5, el de los comparables entre 0 % y 2,5 % (GE, Western Digital). Si la empresa se separó de parte del negocio hace menos de dos años, los últimos 12 meses se comparan solo con los trimestres comparables que tienen el de un año antes (`comparableQuarters`, `src/utils/perimeter.ts`); si aún no ha rehecho ningún ejercicio, la historia anual no cuenta ni en el crecimiento ni en el margen. |
| Margen operativo | De hoy al punto medio entre hoy y la mediana de 3 ejercicios, en 5 años. **Con pérdidas en alguno de esos 3 ejercicios** y ventas al alza (`recentLosses`; no cíclicas), si hoy gana más de lo que daría el punto medio, se queda en el de hoy: aquellos años no son lo habitual. Si además sigue mejorando (el trimestre y los 12 meses, frente a hace un año), se suma la mitad de lo que subió el margen del último trimestre (máx. 10 puntos de subida, sin pasar del margen de ese trimestre; `marginGain`): GE Vernova, 6,4 → 10,1 %. Con un cargo puntual se parte del trimestre mediano. Cíclicas: mediana de todos los ejercicios (medio ciclo). Tras separarse de parte del negocio, solo los comparables (`comparableYears`): GE pasa del 6,5 % al 13,8 %. Tampoco cuentan para decidir si es cíclica (`companyKind`): las pérdidas del conglomerado lo hacían con GE. Western Digital lo es por lista (`KNOWN_CYCLICAL`) |
| Capex y amortizaciones | Capex: punto medio entre hoy y la media de 4 ejercicios. La amortización de intangibles comprados no exige reposición; el resto converge al 75 % del capex |
| Flujo descontado | FCFF = EBIT·(1−t) + amortizaciones − capex − Δcirculante. El pago en acciones cuenta como gasto. Impuestos: tipo efectivo de 3 años, 15–30 % |
| Circulante | Clientes + existencias − proveedores crecen con las ventas, pero de su caja solo sale la parte `nwcCashShare` = circulante completo del último ejercicio (activo − pasivo corrientes, sin caja ni deuda) ÷ el comercial, entre 0 y 1. El resto lo adelantan sus clientes y va a otros pasivos corrientes, así el balance cuadra. Quien cobra por adelantado (GE Vernova, Live Nation) no gasta caja por crecer |
| Años 6–10 | El crecimiento baja en línea recta hasta el terminal y la reinversión, hasta la que exige ese crecimiento |
| Valor desde el año 11 | NOPAT₁₁ × (1 − g/RONIC) ÷ (WACC − g). RONIC = rentabilidad sobre el capital sin fondo de comercio, acotada. Crecer siempre cuesta: sin esto, más crecimiento podía dar menos valor |
| g terminal | 2 % a 3 % según el crecimiento, siempre ≤ WACC − 3 |
| Tasa exigida (WACC) | CAPM con beta de Blume (0,67·β + 0,33), **bono de EE. UU. a 10 años del día** (`treasury10y()` en `spark.ts`, campo `riskFreeRate` de `/api/stock`; 5,0 % si falla) y prima de mercado 4,6 % (entre Kroll, 5,0 %, y Damodaran, ≈ 4,2 %). Deuda: al menos bono + 0,8 %. Entre 7 % y 14 % |
| Descuento | A mitad de año: la caja entra a lo largo del ejercicio |
| Del negocio a la acción | − deuda financiera del balance de la SEC (sin alquileres operativos, ya pagados en el beneficio) + caja e inversiones a corto − minoritarios, ÷ acciones diluidas de **todas las clases** (Alphabet, Meta). Aseguradoras médicas: la caja no se suma, es de los asegurados |
| Escenarios | Alcista: crecimiento +25 % (≥ +2 pp, tope 30 %; 37,5 % si crece a más del 40 %) y margen +10 %. Bajista: crecimiento −40 % (≥ −2 pp) y margen −15 %. La tasa exigida no cambia |
| Qué descuenta el precio | `impliedGrowth(modelo, precio)`: crecimiento de ventas a 5 años con el que el valor es igual al precio (bisección) |
| Avisos | `flags` con código y cifras; los textos están en `src/components/dcf/dcfText.ts` |

Tres estados: el balance proyectado cuadra por construcción (caja = previa + operaciones − capex − reparto ± deuda). La vista trimestral proyecta con estacionalidad; el DCF sale siempre de la anual.

**Validación** (307 empresas valoradas): valor ÷ precio mediano 0,87 en el escenario base (percentiles 25–75: 0,49–1,20), 0,57 en el bajista y 1,14 en el alcista; con el método anterior, 0,45 y un 10 % de empresas en 0 $. Coca-Cola a mano = motor = centro de la tabla de sensibilidad. El crecimiento implícito devuelve el precio en todas las que lo tienen. **No es una señal a corto plazo**: entre 2019 y 2025 la correlación de rango con el exceso de rentabilidad fue 0,018 a 12 meses y 0,045 a 24 (−0,006 y 0,004 antes).

**Empresas que crecen a más del 40 % o acaban de dejar las pérdidas** (30-12-2026, estados de la SEC de ~450 empresas desde 2016, medianas): las que crecían a más del 60 % subieron sus ventas un 49, 30, 26, 23 y 21 % en los cinco años siguientes (27 % anual; percentiles 25-75: 5-42 %); las del 40-60 %, un 33, 24, 25, 23 y 15 % (24 %). La forma nueva baja el error de las ventas del primer año del 17 al 12 % y casi no cambia el del quinto (51 → 48 %). En las que cumplen `recentLosses` (59 empresas), mantener el margen de hoy se equivoca menos que el punto medio al año (4,2 frente a 6,8 puntos), a tres (8,4 y 11,3) y a cinco (8,9 y 11,0). Con una ventana de 5 ejercicios ya no mejora a tres y cinco años, por eso es de 3. Son empresas grandes de hoy: las que fracasaron no están y las cifras pecan de optimistas. Cambia el valor de 20 de 426 (más de 0,5 puntos); la mediana valor ÷ precio y el repaso histórico quedan igual. SanDisk es cíclica por lista (`KNOWN_CYCLICAL`): sus cuentas empiezan en 2023, en plena caída, y daba 4,7 veces su precio.

**GE Vernova y empresas parecidas** (30-12-2026). Valía 364 $ con solo dos métodos: los motores la trataban como cíclica por su industria de Yahoo y partían de la media de sus años de división de GE; ahora 467 $, con cuatro. Reglas generales, comprobadas con los estados de la SEC (medianas): *margen* (218 casos, 45 empresas, con trimestres de 11 años), error a 1, 2, 3 y 5 años de 2,7, 4,3, 5,5 y 5,1 puntos frente a 3,3, 4,6, 5,8 y 5,9 manteniendo el de hoy; *circulante* (993 casos, 273 empresas, ventas +20 % en 4 años sin grandes compras), caja absorbida real, −0,8 % del aumento de ventas; error de 11,9 puntos frente a 15,2. Quitar los años con crédito fiscal del tipo de impuestos no mejora (7,7 frente a 7,0) y no se hace. Cambian más de un 5 % 18 de 426 empresas; la mediana valor ÷ precio, 1,007 → 1,003. Límite: el crecimiento tras una compra (Prolec) sale de los ejercicios anteriores (8,7 %), sin contar la cartera de pedidos.

**Límites**: financieras de marca (Ford, GM, Deere, Caterpillar) salen bajas porque su deuda financia a clientes; las inversiones a largo plazo (Apple, ~2 % del valor) no están en la caja; más de la mitad del valor suele venir del año 11 en adelante. Los motores de Bogle (§12) siguen con 4,3 % y 5,5 % en su tasa exigida.

### 11.6 Bancos, aseguradoras y demás financieras (`src/utils/equityDcf.ts`)

El dinero de los clientes pasa por su balance: ni la deuda ni la caja libre significan lo mismo. Se descuenta **lo que pueden repartir a sus accionistas** (dividendos y recompras posibles), al coste del capital propio y sin restar deuda: su coste ya está en el beneficio. `DcfModel.equity` no es nulo; `opMargin…` es la rentabilidad del capital y `wacc`, el coste del capital propio.

| Paso | Regla |
|---|---|
| Reparto | Beneficio neto − crecimiento × capital. Capital = patrimonio de los accionistas comunes sin fondo de comercio ni intangibles |
| Rentabilidad del capital | De la de hoy, en 5 años, al punto medio entre hoy y la mediana de hasta 6 ejercicios. Aseguradoras que hoy ganan más de lo habitual: hasta esa mediana (su ciclo de precios se da la vuelta) |
| Crecimiento años 1–5 | Media del crecimiento de los ingresos y del capital, entre 0 y 15 % y sin pasar de la rentabilidad del capital |
| Descuento | CAPM, entre 8 % y 14 %, a mitad de año |
| Años 6–10 y después | Igual que §11; en la perpetuidad retiene g ÷ RONIC, con RONIC = punto medio entre el descuento y la rentabilidad (máx. 25 %) |
| Negocios ligeros (`light`: Visa, Moody's…) | Patrimonio tangible ≤ 0 o rentabilidad habitual > 40 %: capital = beneficio ÷ 0,40 |

A mano = motor = centro de la tabla de sensibilidad en JPMorgan (359,35 $: gana 64.500 M con 319.700 M de capital; crece 8 %; 20,2 → 19,0 % de rentabilidad; descuento 9,7 %), Progressive y BlackRock.

### 11.7 Valor intrínseco: media de los métodos (`src/utils/intrinsicValue.ts`)

Media simple de los métodos que sirven para la empresa. Las reglas para incluir uno se fijan de antemano (nunca por la cifra que da). Solo `engines` usa el precio actual de la propia empresa, a través del PER de salida. Hacen falta dos (`MIN_METHODS`); con uno se enseña su cifra, pero no hay valor.

| Método | Cálculo | No cuenta si |
|---|---|---|
| `dcf` | §11 o §11.6 | `block` |
| `history` | BPA de 12 meses × su PER mediano de 10 años (máx. 40). Inmobiliarias: caja operativa por acción × su múltiplo mediano | Sin beneficio, BPA casi nulo frente al previsto o sin historia |
| `book` (solo bancos y aseguradoras) | Valor contable por acción × su precio/valor contable mediano de 10 años | Sin historia |
| `peers` | BPA previsto × punto medio de los PER previstos medianos de su subsector y su sector (≥ 5 empresas, máx. 40; referencia del score). Inmobiliarias: EV/EBITDA − deuda | Sin previsión positiva o sin comparables |
| `engines` | Precio justo de los motores de retorno (§12) en su escenario: BPA dentro de 5 años × PER de salida (a medio camino entre el de hoy y el habitual, máx. 30) + dividendos, a la tasa exigida de §12. Cíclicas en un buen momento: BPA de un año normal; financieras: crecimiento máx. 12 % | Como `history`, también sin su propio PER histórico; inmobiliarias |
| `dividends` | Dividendos en dos fases, al coste del capital propio | Reparte < 40 % o > 100 % de lo que gana |

- **Cíclicas**: el BPA se lleva a un año normal con la misma proporción de márgenes que el DCF (Micron: 63 $ previstos ya ajustados).
- **Escenarios**: crecimiento −40 % / +25 % (mín. 2 pp) y múltiplos ±15 %. Los tres promedian los métodos que sirven en el base; un DCF que en el bajista no cubre la deuda cuenta como 0. Los controles del DCF y los de los motores mueven cada uno su método y, a través de él, la media.
- Los comparables salen de la referencia del score: quien llame a `intrinsicValue` en el navegador necesita `useScoreBenchmarks` y su versión en las dependencias.

**Validación** (426 empresas): 374 con valor; valor ÷ precio mediano 1,01 (percentiles 10-90: 0,59-1,57), 0,80 en el bajista y 1,18 en el alcista; financieras 1,07, inmobiliarias 0,89.

**Repaso histórico 2019-2025** (14 fechas, sin `peers`: no hay previsiones guardadas de entonces). Correlación de rango con el exceso de rentabilidad a 12 y 24 meses, sobre las mismas empresas:

| | DCF solo | Media |
|---|---|---|
| Todas | 0,034 / 0,073 | 0,024 / 0,067 |
| Financieras | 0,019 / 0,070 | 0,097 / 0,193 |

La media no predice mejor en general; en financieras sí. Reduce los valores extremos de un solo método, no convierte el valor en una señal de compra. `history`, `peers` y `engines` comparten el BPA: si el beneficio de hoy no es representativo, los tres fallan a la vez. El antiguo método `earnings` (beneficio a 5 años) se quitó: era casi la misma cuenta que `engines` (correlación 0,92) y contaba dos veces el crecimiento previsto.

### 11.8 ETF y fondos de acciones (`src/utils/fundValue.ts`)

`valor = precio del fondo × (1 + Σ peso × (valor intrínseco de la empresa ÷ su precio − 1))`, en los tres escenarios. El valor de cada empresa es el de §11.7, el mismo que da su propia página.

- **Qué empresas entran**: las que pesan ≥ 0,75 %, 30 como mucho. La distancia mediana entre valor y precio es del 23 % (420 empresas), así que una más pequeña mueve el fondo menos de un 0,2 %.
- **El resto cuenta a su precio de mercado**: las que no se miran y las que no se pueden valorar (cuentas en otra moneda sin convertir, menos de dos métodos). No se extrapola: el recorrido de las grandes no representa al fondo (VOO con sus 15 mayores extrapoladas daba ~+23 %; valorando toda la cartera, +10 %).
- **Sin cifra**: fondos apalancados o inversos, sin cartera de acciones (oro, cripto), con menos del 50 % en acciones, sin ninguna empresa ≥ 0,75 % (RSP) o con menos del 30 % de la cartera valorada.

Comprobación (carteras N-PORT de septiembre-octubre de 2026; valor ÷ precio con el corte y valorando toda la cartera): VOO 1,111 / 1,102 (18 empresas elegidas); VTI 1,095 / 1,087; QQQ 1,084 / 1,077; SMH 1,228 / 1,228; IGV 0,974 / 0,974; ITA 0,874 / 0,874; SCHD 1,043 / 1,047; VIG 0,977 / 0,980; XLE igual; MOAT 1,057 / 1,081 (54 empresas de peso parecido, corta el tope de 30). Mide que el corte no cambia el resultado, no que el valor acierte.

Los pesos son los del último N-PORT (1-3 meses de retraso). Si más de la mitad de la diferencia viene de una sola empresa, la pantalla lo dice y da la cifra sin ella (en VOO, NVIDIA).

### 11.9 Valor intrínseco de la cartera (`src/utils/usePortfolioValue.ts`)

`valor = valor de mercado de la cartera + Σ valor de mercado de la posición × (valor intrínseco ÷ precio − 1)`, en los tres escenarios. Cada acción lleva el valor de §11.7 y cada fondo el de §11.8. El efectivo y lo que no se puede valorar cuentan por lo que valen hoy; el préstamo del margen no se resta. Con menos del 30 % de la cartera valorada no hay cifra. Si más de la mitad de la diferencia viene de una sola posición, se dice y se da la cifra sin ella.

### 11.10 Empresas con cuentas en otra moneda (`src/worker/foreignUsd.ts`, `src/worker/fx.ts`)

TSMC, ASML, Alibaba, SAP, Novo… El servidor pasa sus cuentas a **dólares por título de EE. UU. (ADR)** y desde ahí se valoran con las mismas reglas que las demás.

| Paso | Regla |
|---|---|
| Cambio | Todas las cifras, también las de años anteriores, **al cambio de hoy**: crecimientos y márgenes quedan como los publica la empresa. Lo que se compara con un precio de otra fecha (PER histórico, series de múltiplos) usa el cambio de esa fecha |
| Acciones por ADR | Acciones de la empresa ÷ (capitalización ÷ precio del ADR). Tiene que dar un número redondo (±6 %): TSMC 5, Alibaba 8, SK Hynix 1/10. Si no, no hay cifras por acción ni valor. Coca-Cola FEMSA: Yahoo no da capitalización, `ADR_SHARES` |
| Cuentas | Ejercicios del 20-F/40-F (hasta 11) en las de `LOCAL_CURRENCY`, de Yahoo (4) en las demás; trimestres de Yahoo (~5), solo si no hay huecos y cubren 12 meses |
| BPA de 12 meses | El de esas cuentas, no el de Yahoo (Aeroméxico salía con 10 $ en vez de 1) |
| Arrendamientos | Fuera de la deuda, como en las de EE. UU. Si pesan más del 40 % de las ventas y son más de la mitad de la deuda (aerolíneas con normas internacionales), cuentan como deuda y la amortización no pasa de la inversión: el alquiler es un gasto |
| Beneficio puntual | Para cualquier empresa: si su DCF no sirve por pérdidas y pierde dinero en los dos últimos trimestres, el BPA de 12 meses no se usa (`one_off_eps`, Lakefront) |

**Límites**: no hay prima por riesgo de país ni de moneda (se avisa en pantalla), los comparables son empresas de EE. UU. y las que solo salen de Yahoo tienen cuatro ejercicios. El 30-12-2026: TSMC 487 $ (precio 347), ASML 1.451 $ (1.382); Alibaba y PDD salen muy por encima de su precio, en parte por ese riesgo. Las 426 empresas de EE. UU. no cambiaron. El Dip Finder y las carteras con IA siguen sin usar estas cuentas.

---

### 11.11 Previsiones de los analistas (`src/worker/estimates.ts`, `src/utils/forecast.ts`)

**Ningún cálculo las usa.** Se enseñan en dos sitios: Finanzas → Análisis ("Lo que esperan los analistas", junto a los periodos publicados) y dentro del DCF ("Nuestro crecimiento y el de los analistas"). Los motores de retorno ya usaban, y siguen usando, el BPA previsto de la ficha de Yahoo como una de sus tres lecturas (§12).

- **Qué son:** ventas y BPA de este ejercicio y el siguiente, y de este trimestre y el siguiente, con media, extremos, número de analistas, la cifra de un año antes y la media de hace 90 días. Del año 3 en adelante no hay previsiones gratuitas: el DCF las calcula siempre.
- **BPA:** Yahoo da dos. El contable (`gaap`) es el que se pone junto a las cuentas de la SEC; revisado el 31-12-2026, su cifra del año anterior coincide con la de la SEC (NVDA, PFE, KR, GEV, INTC, JPM, XOM, F…). El ajustado (`adj`), sin partidas puntuales, va en una nota y solo ocupa las barras si el contable tiene menos de 3 analistas (Berkshire).
- **Crecimiento:** siempre frente a la cifra de un año antes de los propios analistas, nunca frente a la barra publicada: Ford cuenta 174.000 M$ (sin su financiera) y las cuentas 187.300. Si difieren más de un 5 %, la tarjeta lo dice.
- **Lo ya publicado del ejercicio en curso** (`yearToDate`): suma de sus trimestres publicados, como relleno de la barra prevista, con lo que falta para llegar a la media. Solo si miden lo mismo: no se pone si las ventas de los analistas y las cuentas difieren (> 5 %) ni con el BPA ajustado.
- **Separación de parte del negocio** (`keptSales`): la cifra de hace un año de los analistas cuenta aún lo que ya no está; el crecimiento va frente a las ventas del negocio que queda. S&P Global sin Mobility: +8,0 % en 2026 y no −4,3 %.
- **Otra moneda:** Yahoo indica la moneda de cada cifra (TSMC: ventas en TWD, BPA en USD por ADR) y se pasa al cambio de hoy.
- **Comparación con el DCF (`compareGrowth`):** el DCF parte de los últimos 12 meses y los analistas estiman ejercicios: se avanza por `growthPath` hasta el cierre de cada ejercicio (la parte de año con exponente fraccionario). Se comparan importes si la cifra del año anterior coincide (±3 %); si no, solo crecimientos. En financieras, el crecimiento del negocio frente al de sus ingresos.
- **Pendiente de comprobar:** si usar sus ventas en los años 1 y 2 acierta más que `growthPath`. Yahoo no da previsiones pasadas, así que cada foto se guarda con su fecha en `analyst_estimates` (desde el 31-12-2026, una por semana y empresa). Con un ejercicio cerrado de por medio (primavera de 2028 para el horizonte de un año completo; primavera de 2027 para una primera lectura) se comparan ambos errores contra las ventas publicadas. No cambiar el DCF antes.

## 12. Modelo Bogle de 3 motores (`src/utils/bogleEngine.ts`)

```
Retorno total ≈ Motor 1 (crecimiento del BPA) + Motor 2 (dividendo) + Motor 3 (cambio del PER)
```

| Elemento | Regla |
|---|---|
| Motor 1 (general) | Mediana de: CAGR histórico robusto del BPA diluido (hasta 10 ejercicios de la SEC, entre la mediana de los 3 primeros y la de los 3 últimos, para que un año atípico —COVID, un cargo puntual— no lo distorsione; con < 5 ejercicios, entre el primero y el último positivos), consenso a 1 año (BPA forward / BPA TTM − 1, descartado si > 40 % porque compara BPA ajustado con contable) y ancla fundamental (crecimiento de ventas + recompras). Misma normalización que §2.3 |
| Motor 1 (cíclicas) | Energía, materiales, maquinaria, automóvil, aerolíneas, construcción residencial, acero, transporte (`companyProfile`): crecimiento = CAGR de ventas a 10 años + recompras, acotado a 0-8 % |
| Tipo de empresa | Si para el DCF es general (`companyKind`), aquí tampoco es cíclica (Eaton, GE Vernova, Generac) |
| Partidas que no se repiten | `recurringShare`, en no cíclicas ni financieras: quita del BPA de 12 meses y del último ejercicio la plusvalía o pérdida ajena al negocio (lo que se aparta de su mediana de 3 periodos, o entera si unos años gana y otros pierde, si pasa del 25 % del beneficio) y el crédito fiscal de quien pagaba ≥ 10 % (pasa al 21 %; eléctricas no). Solo si la cifra cambia más de 1,5 veces. GE Vernova 38,09 → 14,13 $; Alphabet 19,4 → 12,6. Para prever el BPA del año siguiente, con créditos así el error baja del 77 al 38 % (44 casos) y con pérdidas puntuales, del 67 al 52 % (30). Si sin eso no gana dinero (Bio-Rad y sus acciones de Sartorius), su PER y los motores no cuentan (`one_off_eps`) |
| BPA de partida | General: BPA de 12 meses; si se aparta > 30 % del último ejercicio (partidas extraordinarias), la mediana de los dos y del previsto. Cíclicas: media de los últimos 5 ejercicios (BPA normalizado). Se muestra un aviso en ambos casos |
| REIT | Mismo método general con aviso: el BPA contable incluye amortizaciones y plusvalías por venta de inmuebles; su medida sería el FFO |
| Motor 2 | Solo dividendo. Las recompras ya suben el BPA por acción: sumarlas también sería contarlas dos veces |
| Motor 3 | (PER salida / PER actual)^(1/H) − 1, con PER actual = precio / BPA de partida |
| PER tras una escisión | Yahoo rebaja los precios anteriores por el valor de la parte separada, pero el BPA publicado es el de la empresa entera. El BPA de antes se divide por la misma proporción (`spinDivisor`, `worker/sec/merge.ts`): sale el PER que se pagó (GE, 34 en vez de 30). Igual en `/api/valuation` y en el PER del Dip Finder; los demás múltiplos no se ajustan |
| PER histórico | Mediana a 10 años del PER mensual: cierre mensual / BPA diluido de los últimos 4 trimestres de la SEC, cada uno desde la fecha de su informe, sin valores > 80× (`peMedian10Y` de `/api/portfolio/financials`). Cíclicas: mediana de cierre mensual / BPA medio de los 5 últimos ejercicios publicados (`peNormMedian10Y`, como el CAPE), para comparar lo mismo que su PER actual normalizado. Sin datos, mediana de los cierres de ejercicio |
| PER de salida | Base: punto medio entre PER actual y mediana histórica (cíclicas: la mediana), máximo 30×. Alcista: el mayor, máximo 40×. Bajista: −20 % sobre el menor, mínimo 8× |
| Retorno total | TIR de: −precio hoy, dividendos que crecen con el BPA, y venta a BPA_H × PER de salida |
| Valor justo | Los mismos flujos descontados a la tasa exigida ⇒ valor justo ≥ precio ⇔ TIR ≥ tasa exigida |
| Tasa exigida | Por defecto, coste del capital por CAPM con beta ajustada, mínimo 8 % |
| Dónde se ve | Dentro del valor intrínseco (`IntrinsicValue.engines`), en el agregado de la cartera, en la Proyección de Posiciones y en Simulación |
| Ajustes de valoración | `engineInputs()` (`intrinsicValue.ts`), los mismos en todas las vistas: cíclicas según el DCF en un buen momento, BPA × (margen de medio ciclo ÷ margen de hoy) y crecimiento de sus ventas de varios años (`peakGrowth`: entre la mediana de los 3 primeros ejercicios y la de los 3 últimos) + recompras, acotado a 0-8 %, porque ni el histórico ni el consenso ni el último año descuentan el pico que se quitó del BPA; si se separó de parte del negocio (GE, Western Digital) y quedan menos de 5 ejercicios comparables, el de los comparables sin pasar del 4 %; financieras, crecimiento máx. 12 % |
| Deuda neta | No se resta: un PER ya valora solo las acciones |
| Datos | Sin precio, sin BPA positivo o con datos de mercado de respaldo, el modelo no se calcula |

---

## 13. Score de salud (Holdings → Health, Scorecard, Watchlist, Stock Explorer)

Mide si el negocio es bueno, estable y crece, comparado con las empresas de su sector. **La valoración es una nota aparte** y no entra en la salud: una acción barata no es una empresa sana.

**Salud = Quality 40 % + Stability 40 % + Growth 20 %** (`HEALTH_WEIGHTS` en `src/utils/engine.ts`; en el código sigue llamándose `scores.balanced`). Hacen falta al menos dos factores.

**Comparables**: su sector GICS (`gicsSector`) entre las 300 empresas del universo (`peer` en la referencia); con menos de 6, todo el mercado. Financials se divide en dos grupos: los que prestan o aseguran (`balanceSheetFin`: bancos, aseguradoras, gestoras con balance de aseguradora como KKR y Apollo) y el resto (pagos, bolsas y datos, corredurías, gestoras).

**Extranjeras con cuentas en otra moneda** (TSMC, ASML, Alibaba… lista cerrada `LOCAL_CURRENCY_SCORE`): sus ejercicios del 20-F/40-F en su moneda, sin trimestres (los márgenes, el ROIC y la deuda son del último ejercicio, no de 12 meses). Crecimiento en su moneda. Valoración: PER y PER previsto de Yahoo; EV/EBITDA y flujo libre con la capitalización pasada a la moneda de las cuentas. Se puntúan contra las mismas comparables y no sirven de comparable. Cálculo en `src/worker/sec/scoreAccounts.ts`.

**Referencia** (`GET /api/scores/benchmarks`, `src/worker/scores.ts`): todas las empresas con estados de la SEC en D1 (~420; sin GOOG ni BRK-A), con precio, capitalización y PER de Yahoo y beta de 5 años mensual frente al SPY. Cada 6 h, guardada en `quote_cache` (`SCOREBENCH3`; al cambiar las métricas hay que cambiar la clave). Una empresa de la referencia tiene el mismo score en todas las vistas; una de fuera se mide con sus estados y la misma fórmula (`completeFeatures`). Lo desconocido queda vacío y no cuenta.

**Métricas** (`src/utils/scoreMetrics.ts`; TTM con 4 trimestres seguidos, si no el último ejercicio):

| Factor | Métrica (peso) | Definición |
|---|---|---|
| Growth | Ventas (0,35) | CAGR a 3 años |
| | BPA (0,40) | CAGR a 3 años del BPA diluido ajustado por splits, entre la mediana de 3 ejercicios de cada extremo (con ≥ 6 ejercicios) |
| | Flujo libre (0,25) | Igual que el BPA, con el flujo de caja libre |
| Quality | ROIC (0,40) | EBIT × (1 − tipo efectivo, 0-35 %, 21 % por defecto) ÷ (patrimonio + deuda − caja) |
| | Margen operativo (0,30), de flujo libre (0,20) y bruto (0,10) | TTM, sobre ventas |
| Stability | Beta (0,30) | 5 años mensual frente al SPY |
| | Caídas de ventas (0,25) y de margen operativo (0,25) | Media cuadrática de las variaciones anuales negativas (las positivas cuentan como 0), hasta 10 ejercicios. Tras separarse de parte del negocio (`comparableYears`): solo los comparables si son 4 o más y ninguno con pérdidas operativas (GE: salud de 53 a 70); si no, todos menos el salto |
| | Cobertura de intereses (0,20) | EBIT ÷ intereses |
| Valuation (aparte) | PER (0,25), PER previsto (0,25), EV/EBITDA (0,30), rentabilidad del flujo libre (0,20) | Más alto = más barata |

- Cada métrica se pasa a 0-100 con su **percentil** dentro del grupo (rango medio en los empates); la empresa del medio sale en 50.
- El desglose que ve el usuario ("¿Por qué esta nota?", `explainScore`) usa las mismas comparables y pesos: a cuántas empresas supera cada cifra, la mediana del grupo y lo que cuenta.
- **Pérdidas** (BPA, flujo libre, EBITDA o PER negativos): la métrica no tiene cifra pero cuenta como la peor del grupo (`flags.worst`).
- **Freno por deuda** (`debtBrakeOf`): el score no pasa de 49 si la deuda neta supera 5× el EBITDA o el EBIT cubre los intereses menos de 2×. Utilities: 7,5× y 1,5×. Real Estate: 8× y sin límite de cobertura (la amortización de los edificios hunde el EBIT). No se aplica a los que prestan o aseguran; la cobertura no cuenta con caja neta.
- **Deuda**: `totalDebt` o, si falta, `debtOther` (pagarés, bonos sénior, convertibles, líneas de crédito…). Sin ninguna de las dos es cero solo si el pasivo es < 50 % del activo y apenas hay intereses; si no, desconocida, y quedan vacíos ROIC, EV/EBITDA y deuda neta (GM, Ford).
- **Intereses**: `interestExpense`; si falta, `interestExpenseOther`, `interestPaid` o el neto negativo (`interestIncomeNet`). Cobertura 100 solo si la deuda es < 2 % del activo; con deuda y sin intereses publicados, vacía.
- EBIT = beneficio operativo o, si la empresa no publica esa línea (ExxonMobil), beneficio antes de impuestos + intereses.
- Bancos, aseguradoras y similares: ROE en lugar de ROIC y margen antes de impuestos; sin flujo libre, cobertura ni EV/EBITDA.
- Splits en `splitFactors`: solo saltos de acciones ≥ 1,8× a menos del 12 % de un número entero (la emisión de Apollo por Athene, 2,47×, no lo es).
- **Escala única** (`src/utils/scoreScale.ts`, sobre el score redondeado): verde ≥ 65 (A, Fuerte), azul ≥ 50 (B, Bien), ámbar ≥ 35 (C, Vigilar), rojo por debajo (D, Débil).
- Validación (2019-2025, 1.942 observaciones de empresas del universo actual, así que con sesgo de supervivencia y sin PER previsto): del peor al mejor quintil de salud, el EBIT cayó > 30 % en los 12 meses siguientes en el 16 / 10 / 12 / 12 / 8 % y la acción cayó > 35 % en el 11 / 6 / 5 / 5 / 5 %. Con la valoración sola, las más baratas tuvieron más caídas del EBIT (24 % frente al 7 %). El score no predice rentabilidad.
- **Tipo de empresa** (`determineType`): por sector (Financials, Utilities/Real Estate, Energy/Materials = cíclica) y por crecimiento real, no por el score de Growth (que es relativo al sector): hipercrecimiento con ventas ≥ 20 % anual; compounder de crecimiento con ventas ≥ 8 % o BPA ≥ 12 % y Quality ≥ 50 (o ventas ≥ 5 % y Quality ≥ 40); compounder maduro con Quality y Stability ≥ 60.

---

## 14. Dip Score (botón Dip del Stock Screener)

> La pantalla «Dip Finder» se quitó en diciembre de 2026: ahora es el botón Dip del Stock Screener (§19), con la misma nota y las mismas reglas. En el código, `dipFinder.ts` y `/api/dipfinder` conservan el nombre.

Ordena las empresas que han caído y cotizan por debajo de lo habitual en ellas, separando los dips sanos de las posibles trampas de valor. Cálculo en `scoreDip` (`src/worker/dipCore.ts`); la explicación que ve el usuario, en `src/components/DipScoreWhy.tsx`.

Tras una separación de parte del negocio, las ventas, el flujo por acción y los márgenes de hace 1, 3 y 5 años solo se comparan si esos trimestres tienen el negocio de hoy (`comparableQuarters`); si no, el dato falta en lugar de parecer una caída.

**Dip Score = Precio 45 % + Salud del negocio 35 % + Expectativas 20 % − riesgo de trampa (0-45)**, entre 0 y 100 (`DIP_WEIGHTS`, `RISK_POINTS`). Un pilar sin dato cuenta como neutral (50). Colores: la escala de §13 (65 / 50 / 35).

**En dip** (`isDip`): ≥ 10 % bajo su máximo de 52 semanas y ≥ 10 % de recorrido hasta su valoración habitual, con dos múltiplos o más que la den.

| Pilar | Cálculo |
|---|---|
| Precio, frente a su historia (60 %) | Para PER, P/FCF, EV/EBITDA y P/Ventas (financieras: PER, P/Ventas y P/VC), precio a la mediana de 5 años del múltiplo (≥ 24 meses); `fairPrice` = mediana de esos precios, `recorrido = fairPrice ÷ precio − 1`. Nota = 50 + min(recorrido, 35 %) × 140. Sin beneficios, máximo 70 |
| Precio, frente a su sector (40 %) | Factor Valuation de §13 |
| Salud | Score de salud de §13, con su freno por deuda |
| Expectativas | 50 + (crecimiento histórico − implícito) × 300. Histórico = mediana de los CAGR de ventas a 3 y 5 años y del BPA a 5, entre −20 % y 25 %. Implícito = DCF inverso a 10 años (9 %, 2,5 % terminal) sobre FCF − SBC por acción (BPA en financieras o sin FCF). Si el margen neto supera 1,2× su mediana de 5 años, la caja de partida se multiplica por 1,2 ÷ esa proporción |

**Señales de trampa** (`flags`): 1 resta 8; 2, 20; 3, 35; 4 o más, 45.

| Señal | Condición | Desplomes* |
|---|---|---|
| `revenue_falling` | Ventas del trimestre < −3 % interanual | 42 % |
| `earnings_falling` | BPA del trimestre < −15 % interanual | 37 % |
| `peak_earnings` | BPA de 12 meses > +60 % (si hace un año hubo una pérdida puntual, frente a 4 × la media de los otros tres trimestres), margen neto > 1,5× su mediana de 5 años o margen operativo > 12 puntos sobre el de hace 3 años | 33 % |
| `very_low_pe` | PER < 9 (no financieras) | 53 % |
| `falling_knife` | > 15 % bajo la media de 200 sesiones | 41 % |
| `cyclical` | `isCyclical`: energía salvo oleoductos, materiales salvo gases industriales, semiconductores, automóvil, vivienda, aerolíneas y transporte por carretera | 42 % |
| `low_fcf_conversion` | FCF ÷ beneficio neto entre 0 y 0,5 (no financieras) | 44 % |
| `extreme_discount` | Recorrido > 50 % | 40 % |

\* De los dips con esa señal, en cuántos el EBIT cayó > 30 % en los 12 meses siguientes (media de los dips, 28 %; de todas las empresas, 14 %).

**Informativas, no cambian la nota**: compras de superinversores (13F, con más de un mes de retraso; no se pueden validar aquí) y resto de `positives`; `notes` (deuda alta, flujo libre negativo, mucho pago en acciones, sobreventa, PER mínimo, sin beneficios).

**Validación**: 14.316 observaciones trimestrales (feb. 2019 - ago. 2026; 547 empresas) con las empresas que estaban en el S&P 500 en cada fecha y solo con datos publicados hasta entonces. Resultado: caída del EBIT > 30 % a 12 meses.

| | Peor quintil → mejor | 8 mejores de cada fecha |
|---|---|---|
| Fórmula anterior | 26 / 23 / 18 / 19 / 25 % | 29 % |
| Fórmula actual | 41 / 34 / 25 / 22 / 18 % | 23 % |

- Por nº de señales (0, 1, 2, 3, 4+): 14 / 19 / 27 / 39 / 59 %, con el mismo orden en 2019-2022 y 2022-2025. Por nota (< 35, 35-50, 50-65, ≥ 65): 41 / 29 / 20 / 19 %.
- La fórmula anterior (valoración 35, impulso 20, calidad 15, expectativas 15, caída 15) premiaba la caída: a más caída, más desplomes del EBIT (42 % con −40 % o más, 6 % con menos del 5 %) y más caídas posteriores. Tampoco funcionaba el descuento del PER solo: con más de un 35 % bajo su mediana, el BPA cayó un 26 % (mediana) al año siguiente y solo el 4 % de las acciones llegó al precio "a PER medio".
- **Límites**: los pesos y umbrales se eligieron mirando estos mismos datos, así que fuera de ellos el resultado será algo peor. No predice rentabilidad: en todas las bandas la mitad de los dips, más o menos, bate a su sector a 12 meses. `fairPrice` no es un objetivo: con más de un 33 % de descuento, el 9 % estaba en ese precio un año después (37 % con un descuento del 10-20 %).

### Crecimientos que no se leen como un % (`src/utils/growth.ts`)

Para el BPA y el beneficio neto del trimestre y el BPA y el flujo libre por acción de 12 meses (campo `g` de cada fila; sin entrada, el % vale). Kroger, nov. 2026: de −2,02 a 1,11 $ daba "+155 %"; sin partidas puntuales, +17 %.

| Código | Condición | Se muestra |
|---|---|---|
| `to_profit` / `less_loss` / `more_loss` | Hace un año, cero o pérdidas | Lo que ha pasado, sin % |
| `to_loss` | De beneficios a pérdidas | Igual; en el mapa se queda a la izquierda |
| `low_base` | Hace un año, menos del 30 % de lo normal (mediana de \|cifra\| de los otros trimestres; ×4 en 12 meses) y ahora más del doble | "Base muy baja" |
| `one_loss` | 12 meses: un solo trimestre del año anterior con pérdidas, de al menos la mitad de la media de los otros tres, y que este año no se repite | "Pérdida puntual" y el cambio si ese trimestre hubiera sido como los otros |
| `jump` | Más del doble con las ventas creciendo < 20 % | El % con asterisco: puede haber una partida puntual (Kimberly-Clark) |

- `accelerating` no sale si alguno de los dos trimestres que compara tiene uno de estos códigos; `multiple_compression` y el tipo "compresión", tampoco con `less_loss`.
- En el mapa (y en la Stock Matrix), los que no tienen % van en una columna aparte a la derecha, solo con su variación de precio.
- Quitar `peak_earnings` en `one_loss` corrige el texto (no son beneficios en máximos), no porque esas empresas sean más seguras: en el backtest se desplomaron igual que el resto de las que tenían la señal (32 %). La separación por señales y por nota no cambia. En `to_profit` se mantiene: 44 % de desplomes.

### Grupos según las cuentas (`src/utils/businessProfile.ts`)

Cada empresa del Dip Finder está en un solo grupo, sacado del análisis de §15 (12 meses frente a los 12 anteriores; el último trimestre si acaba de separarse de parte del negocio). Describe el negocio, no el precio, y no entra en el Dip Score. "Margen" es el operativo, o el de antes de impuestos en financieras; sube o baja con el umbral del titular (más de 0,5 puntos y del 4 % del margen). Por orden:

| Grupo | Regla | Universo (30-12-2026) |
|---|---|---|
| `recovery` | Hace un año perdía con su negocio y ya gana, o pierde bastante menos por venta | 11 |
| `less` / `worse` | Pierde dinero igual, más o por primera vez: `less` si vende más, `worse` si no | |
| `hyper` | Ventas ≥ +25 % y ≥ 20 % al año en 3 ejercicios, margen que no baja; sin cíclicas, eléctricas ni inmobiliarias | 10 |
| `compounder` | Ventas ≥ +5 % y ≥ 6 % al año en 3 ejercicios; margen que no baja en 12 meses y ≥ 90 % del de hace 3 ejercicios; beneficio neto positivo en los 4 últimos; ROIC ≥ 15 % hoy y ≥ 10 % hace 3 ejercicios (financieras, ROE ≥ 12 %; sin beneficio operativo, beneficio neto ÷ fondos propios y deuda neta ≥ 15 %; con fondos propios negativos por recompras no se exige); caja ≥ 50 % del beneficio o lo que falta se va en inversión; deuda e intereses sin alarma. Sin cíclicas, eléctricas ni inmobiliarias | 48 |
| `more` / `same` / `less` | Ventas > +2 % y margen que sube, se mantiene o baja | 99 / 44 / 59 |
| `steady` / `worse` | Ventas que no crecen y margen que aguanta o baja | 15 / 11 |

## 15. Análisis de las cuentas (`src/utils/statementAnalysis.ts`)

Reglas fijas, sin IA: la misma empresa con las mismas cuentas da siempre el mismo análisis. El motor devuelve códigos y cifras; las frases están en `src/components/financials/analysisText.ts`.

- **Periodos**: 12 meses frente a los 12 anteriores (por defecto; si no hay ocho trimestres comparables, ejercicio frente a ejercicio), último trimestre frente al mismo de hace un año, y 3 años (o 2), con crecimiento anualizado. Solo periodos del mismo negocio (`comparableQuarters`, `comparableYears`); si la empresa se separó de una parte y no hay periodos comparables, esa vista no aparece.
- **Tipo de empresa** (`companyKind` y la clasificación GICS): productos o servicios, software, cíclica, eléctrica o de servicios públicos, inmobiliaria, banco, aseguradora, gestora y empresa en fase temprana. El tipo decide qué gastos se separan, qué señales se miran y con qué umbrales.
- **Gastos**: los que publica la empresa. Uno solo entra si la suma no pasa del total de gastos (ventas − beneficio operativo); lo que falta va en "Otros gastos". Así, las líneas de "De cada $100" suman siempre $100 (bancos y aseguradoras: hasta el beneficio antes de impuestos). Un gasto en rojo crece más que las ventas.
- **Señales** (solo si hay dato; las que no cambian se nombran en una línea):
  - Ritmo de las ventas frente al año anterior; compras de empresas (fondo de comercio); momento del ciclo (percentil de su margen en sus ejercicios, seis como mínimo: ≥ 80 % alto, ≤ 20 % bajo; sin 2020); beneficio que no se repite (`recurringTtm`, el mismo ajuste que los motores).
  - Caja frente a beneficio: ≥ 160 % "más que su beneficio"; si es baja, solo se culpa a la inversión cuando explica al menos la mitad de la diferencia. Quema de caja: años que dura el efectivo (≥ 3 holgado, < 1,5 corto).
  - Gráfico de la deuda cuando sobra efectivo o no hay EBITDA: efectivo menos deuda, hacia arriba en verde si sobra y hacia abajo en rojo si debe. En las señales, las barras bajo cero de una sola serie van siempre en rojo (`signed` de `Chart.tsx`).
  - Deuda neta ÷ EBITDA: 2 / 3,5 / 5; eléctricas 4,5 / 6 / 7,5; inmobiliarias 5,5 / 7,5 / 9,5. Cobertura de intereses: 1,5 / 3 / 6; en esas dos, 1,5 / 2,2 / 3.
  - Rentabilidad de lo invertido: 8 % y 15 %. Bancos y aseguradoras: rentabilidad de los fondos propios, 8 % y 12 %, eficiencia, provisiones, préstamos y depósitos, siniestralidad y capital.
  - Cobros, existencias y cobros por adelantado frente a las ventas; inversión; número de acciones; pago en acciones; dividendos y recompras frente a la caja libre (o al beneficio en financieras).
- **Separación de parte del negocio** (señal `split`): si lo que publicó en su día supera en más de un 6 % a las ventas rehechas del mismo periodo y el activo ha bajado, se avisa y no se comparan cobros, existencias ni adelantos: el balance de entonces es el de la empresa entera, igual que el beneficio neto y la caja.
- **Validación** (diciembre de 2026): 426 empresas, los tres periodos y los dos idiomas (unos 41.000 textos): ninguna suma distinta de $100 y ningún texto con cifras vacías.
- **Estados financieros** (`src/components/financials/statementRows.ts`): cada bloque suma de arriba abajo; los costes van en negativo y lo que no cuadra con las partidas publicadas va en una línea de "otros", que solo sale si pasa del 0,5 % de las ventas (o del activo). Columna de 12 meses: cuatro trimestres seguidos (250-310 días entre el primero y el último) del mismo negocio. Crecimiento frente al mismo periodo de un año antes; no se da entre negocios distintos (salvo beneficio neto, BPA, acciones, dividendos y recompras, que son de la empresa entera), con cambio de signo ni en los "otros". Tendencia al año: crecimiento compuesto entre el primer y el último ejercicio cerrado que se ven. Si la empresa no publica comerciales y administración juntos (Microsoft), se suman.
- **Límites**: los umbrales son convenciones, no predicciones; "Va bien" habla de las cuentas y no del precio. Las causas (por qué sube un coste) no están en las cuentas, y no se inventan.

## 16. Análisis de los KPIs (`src/utils/businessAnalysis.ts`)

Mismas ideas que §15: reglas fijas y sin IA al abrirlo, el motor da códigos y cifras y las frases están en `src/components/kpis/kpiText.ts`. Las ventas por negocio salen del XBRL de la SEC; las cifras propias, de los comunicados (leídos en su día con IA y validados con la SEC).

- **Periodos de los negocios**: 12 meses frente a los 12 anteriores (sin ocho trimestres seguidos, el ejercicio frente al anterior: "Último año"), trimestre frente al de hace un año, y 3 años (o 2) con crecimiento anualizado. Dos periodos solo se comparan si las líneas comunes cubren al menos el 75 % de cada uno; si no, la empresa cambió de divisiones y esa vista no sale.
- **División**: segmentos; si al menos el 60 % de los segmentos son países o regiones (Apple, Coca-Cola), primero productos. Se cambia con el interruptor. Como mucho 8 líneas; el resto se agrupa.
- **De dónde sale el cambio**: la suma de las líneas más "Ventas internas y otras partidas" da siempre el cambio del total. Se dibuja solo el cambio.
- **Titular**: del total de subidas, quien pone ≥ 80 % es "casi todo" y ≥ 50 % "más de la mitad"; por debajo, "repartido". En caídas, ≥ 50 %. Entre −1,5 % y +1,5 %, "casi lo mismo". Gana o pierde peso: 1,5 puntos. El beneficio "sale sobre todo de" un negocio si su parte del beneficio supera a la de las ventas en 10 puntos.
- **Quién gana el dinero**: parte de cada negocio sobre la suma de los que ganan. El margen no se da si el negocio pesa menos del 2 % o pierde más de lo que vende.
- **Señales de los negocios**: pérdidas (rojo si se come ≥ 15 % de lo que ganan los demás; informativo si pierde menos que antes); margen ±2 puntos en negocios que pesan ≥ 8 % (rojo desde −6); caída ≥ 4 % en los que pesan ≥ 5 % (rojo desde 15 %); dependencia ≥ 70 % de las ventas; China ≥ 8 %.
- **Cifras propias**: el último trimestre frente al de hace 340-390 días. Cuenta como cambio un 2 % en cantidades, entre 0,1 y 1 punto en ratios (5 % de su nivel) y 0,03 en book-to-bill. Un crecimiento ya publicado en % es bueno desde +1 y malo desde −0,5; pasa a "A vigilar" si se frena a la mitad y al menos 6 puntos. Rojo: −15 % o pasar a negativo. En impagos, bajas, siniestros o costes por unidad, menos es mejor (`LOWER`); inversión, plantilla, CET1 o existencias no se juzgan (`NEUTRAL`).
- **Cantidad y precio** (`MIX`, solo empresas de la lista): con los dos crecimientos que publica la empresa o, si solo da unidades, ingresos ÷ unidades.
- **Previsión**: ingresos frente al punto medio que dio tres meses antes; "sin cambios" entre −0,5 % y +0,5 %.
- **Validación** (diciembre de 2026): 439 empresas con desglose y 301 con cifras propias, los tres periodos, las tres divisiones y los dos idiomas (unos 77.000 textos en pantalla): todos los cambios suman y ningún texto con cifras vacías.
- **Límites**: el beneficio por negocio usa la medida de cada empresa (antes de gastos comunes; EBITDA ajustado en Uber), así que no se compara entre empresas. Los nombres de los negocios llegan en inglés. 25 empresas no publican ni una cosa ni la otra.

---

*Memoria de Cálculo DCF — investiando.app. Generada por Claude (Anthropic) — agosto 2026. No constituye asesoría de inversión.*

## 17. Divergencias entre precio y RSI (`src/worker/divergence.ts`)

Lectura del gráfico de precio de Stock Explorer. **No es una señal y no entra en ninguna nota**: ver la prueba.

**Reglas** (siempre con cierres diarios y RSI de 14 sesiones de Wilder):
- Suelo = cierre más bajo de las 5 sesiones anteriores y las 5 siguientes; se confirma 5 sesiones después. Techo = lo contrario.
- Cada suelo se compara con el cierre más bajo de los suelos anteriores separados entre 10 y 60 sesiones.
- Alcista: el segundo cierra como mucho un 2 % por encima del primero (y no más de un 20 % por debajo), el RSI del primero era ≤ 40 y el del segundo es al menos 3 puntos mayor. Bajista: simétrica (RSI del primero ≥ 60 y el segundo al menos 3 puntos menor).
- Varias seguidas contra el mismo primer suelo son una sola: vale la última.
- El volumen (media de 3 sesiones alrededor de cada suelo) se muestra, pero no decide.

**Prueba** (diciembre de 2026; 300 empresas del universo, 10 años; rentabilidad frente a la media de las 300 desde la confirmación):

| Caso | Nº | 5 sesiones | 20 sesiones | 60 sesiones | Rompe el suelo/techo en 40 |
|---|---|---|---|---|---|
| Alcista | 4.788 | −0,0 % | +0,2 % (t 1,3) | −0,0 % | 56 % |
| Dos caídas sin divergencia | 4.432 | −0,0 % | +0,2 % (t 1,0) | +0,3 % | 55 % |
| Bajista | 9.049 | −0,0 % | −0,2 % (t −1,2) | −0,5 % (t −1,8) | 73 % |
| Dos subidas sin divergencia | 7.644 | −0,0 % | −0,2 % (t −1,5) | −0,6 % (t −2,6) | 72 % |

Exigir menos volumen no la mejora, ni usar mínimos y máximos del día u otras ventanas (3 u 8 sesiones, 40 o 90 de separación, 8 puntos de RSI). Límite: son las empresas de hoy (sesgo de supervivencia, que favorece a las alcistas). La vista muestra estas cifras (`HISTORY` en `DivergenceNote.tsx`): si cambian las reglas, rehacer la prueba con el mismo módulo.

## 18. Auditor de las cuentas (`src/worker/sec/audit.ts`)

Busca en los estados guardados cifras que no pueden ser. Se pasa cada vez que se recarga una empresa y no cambia ninguna cifra: lo que encuentra se ve en Mi Cuenta → Auditor de las cuentas (solo admin). Mira los últimos ejercicios y trimestres guardados (`YEARS`, `QUARTERS`).

| Regla | Qué es un aviso |
|---|---|
| `sign` | un gasto, las amortizaciones o un saldo en negativo (o el capex en positivo) |
| `sum` | los cuatro trimestres no suman el ejercicio (más de un 5 %) |
| `q4` | el T4, que se calcula por diferencia, lejos de los otros tres |
| `parts` | amortizaciones menores que depreciación + intangibles, publicados aparte |
| `partial` | la empresa publica una cifra mucho mayor de la misma partida |
| `balance` / `gross` / `eps` / `cash` | activo ≠ pasivo + patrimonio; ventas − coste ≠ beneficio bruto; BPA × acciones ≠ beneficio; los tres flujos no explican la caja |
| `hole` / `missing` / `quarter` / `stale` | falta en medio, falta en el último trimestre, falta un trimestre entero, último trimestre con más de 150 días |
| `debt` | la deuda es mayor que todo el pasivo, o salta de un trimestre a otro sin que el pasivo se mueva (falta o sobra una parte). No se mira en bancos |
| `yahoo` | las ventas de hace un año no son las que da Yahoo en sus previsiones (`analyst_estimates`) |

**Gravedad**: 3 = no puede ser y es de los dos últimos años (cambia los modelos); 2 = no puede ser, más antigua; 1 = rara pero posible, o demasiado pequeña para importar.

**Correcciones de `normalize.ts` que salieron de la primera pasada** (diciembre de 2026, 439 empresas; con aviso de gravedad 3, de 140 a menos de 50, casi todas por informes que `companyfacts` no trae):
- Amortizaciones (`withFullAmortization`): por ejercicio se elige el total o depreciación + intangibles, y los trimestres usan la misma receta. Faltaban los intangibles comprados en AbbVie, Broadcom, IBM, Abbott, Merck, Thermo, AMD… y su DCF salía bajo (AbbVie, un 45 % más con la cifra completa).
- Gastos publicados en negativo: valor absoluto (`EXPENSES`; intereses de Disney).
- Etiqueta coherente entre año y trimestres (`coherentTag`) en coste, I+D, intereses y acciones a empleados: la del año cuyos 9 meses dejan un T4 posible (I+D de Johnson & Johnson).
- SG&A = comercial + administración si los 10-Q los separan (`withFullSga`, Applied Materials); capex con las mismas partidas en el año y en los trimestres (`alignCapex`); BPA del T4 con pérdidas (`fillFourthEps`); coste de ventas parcial rehecho con el beneficio bruto (Centene); activo total = pasivo + patrimonio si no coinciden.

- Deuda (regla `debt`): Oracle y Fermi publican la deuda a largo en `LongTermNotesAndLoans` (Oracle salía con una pequeña parte de sus 134.851 M$), y solo se usa si no hay `LongTermDebtNoncurrent` y es mayor que el total publicado: en Equinix es una partida pequeña. Pagarés a corto en `NotesPayableCurrent`. La misma cifra publicada a la vez como parte corriente y como deuda a corto se cuenta una vez (Lumentum), y una deuda a corto igual al total no se suma.

**Repaso de los avisos graves** (enero de 2027, 17 empresas). Errores nuestros, corregidos en `normalize.ts` (439 empresas comparadas antes y después):
- Amortizaciones que van dentro del coste de ventas (`COST_DA`, `FLEET_DA`): United Rentals (2025: de 438 a 3.108 M$) y Hertz (de 117 a 2.044 M$) no contaban su flota de alquiler; Home Depot (de 3.514 a 4.059 M$), MPLX y PSEG. Coherent publica los intangibles con otra etiqueta (`ALIAS_DA`) y una cifra multiplicada por mil (`wrongScale`).
- Deuda que solo se publica junto con los arrendamientos (`debtWithLeases`): Hertz, LKQ, CNH, MetLife, Aflac.
- Acciones: una reexpresión solo se descarta por coincidir con otro trimestre si ese otro ya estaba publicado, y un 10-Q/A del semestre corrige también el T1 (`withAmendedShares`, SHAZ).
- Resultado operativo que el 10-K no etiqueta = ventas − gastos, si en los 10-Q es siempre eso (`withOperatingIncome`, Public Storage). Un coste de ventas cuyo acumulado baja no es el coste de ventas (`notCumulative`, MPT). BPA por clase de Carvana (`CLASS_EPS`) y BPA del T4 sobre el beneficio con minoritarios (Restaurant Brands).
- Extranjeras: el recorte del 6-K busca los tres estados juntos (Alcon), las fechas leídas con IA se ajustan a las del balance (`alignPeriods`, STMicro), un ejercicio sin inversión es la suma de sus trimestres (`fillYears`), la inversión en dos líneas se suma (`capex_other`, DHT), se lee el XBRL de los 6-K que `companyfacts` no trae y, al pasar de IFRS a us-gaap, lo antiguo no se mezcla con lo rehecho (`gaapSwitch`, Bitdeer).

Cifras raras pero ciertas, que ya no avisan: inversión neta en positivo (Hertz vendió más coches de los que compró en el T3 2026, `netCapex`), papel comercial de ADP, BPA diluido de Okta (convertibles; el básico cuadra), T4 negativo de MPT (la empresa repite igual los nueve meses un año después) y huecos en partidas insignificantes. Quedan como dudosas (1) las que la empresa no publica: FedEx solo da el flujo de caja de junio a septiembre de 2026 juntos, el 10-KT de Ferguson no trae el de agosto a diciembre de 2024, el acumulado de Roivant baja de un trimestre al siguiente y Bitdeer no dio algunos balances.

**Límites**: no ve una cifra equivocada pero coherente con todas las demás; para eso está el contraste con Yahoo, que solo cubre las ventas. Si una empresa hace una compra grande o publica una partida de otra forma, puede avisar sin que haya error: se marca "No es un error" y vuelve si sale un periodo nuevo.

**Pruebas** (`npm test`, `tests/accounts.test.ts`): cada error corregido queda con su cifra buena sobre las cuentas originales de la SEC guardadas en `tests/fixtures`. Al corregir otro, añadir su caso.

## 19. Stock Screener (`src/utils/screener.ts`)

Filtra las empresas que la app puntúa por cualquiera de sus cifras. No calcula nada nuevo: cada cifra es la que ya se ve en el resto de la app.

**De dónde sale cada cifra** (`buildRow`): referencia del score (§13: salud, factores, tipo, ROIC, márgenes, deuda, dilución, dividendo, PER), Dip Finder (§14: crecimientos, múltiplos, descuento frente a los habituales, crecimiento que descuenta el precio, precio y RSI, perfil según las cuentas, Dip Score y señales de trampa) y previsiones (§11.11: ventas y BPA del ejercicio siguiente).

**Reglas**:
- Filtros distintos se suman (hay que cumplirlos todos). Dentro de una lista (tipo, perfil, sector, subsector) vale cualquiera de los marcados; en Señales hacen falta todas.
- Una empresa sin el dato de un filtro no sale. La ventana de cada filtro dice cuántas lo tienen. Sin dividendo es un 0 %, no un dato que falta; con pérdidas no hay PER.
- Un crecimiento que no se puede leer (hace un año perdía dinero o casi no ganaba, `growth.ts`) no tiene cifra: en la tabla sale el motivo y el filtro no lo cuenta. El que lleva asterisco sí cuenta.
- El número de cada opción es cuántas empresas quedarían con ella y los demás filtros puestos (`matches` con `skip`).
- En la gráfica, los extremos (el 3 % de abajo y el 4 % de arriba) se juntan en la primera y la última barra; los tamaños van en escala logarítmica.
- Búsquedas de partida (`PRESETS`): juegos de filtros corrientes, sin validación histórica. Son un punto de partida, no una recomendación. Si se cambian, comprobar que dan entre 5 y 40 empresas.

**Botón Dip**: deja las empresas con `isDip` (§14) y se combina con cualquier otro filtro o búsqueda de partida, cuyas cuentas pasan a ser "de las que están en dip". Ordena por Dip Score. Debajo de la matriz, una tabla dice por qué está cada una: partes de la nota, descuento frente a sus múltiplos, trimestre, expectativas y señales. "Poco riesgo de trampa" = una señal como mucho. Incluye todas las empresas con base calculada, no solo las 300 mayores.

**Brecha** (`gap`): crecimiento anual logrado menos el que descuenta el precio, en puntos. **Grupo o ETF**: MAG 7 o estar entre las 60 mayores posiciones de un ETF según su última cartera.

**Matriz** (vista por defecto): los mismos resultados con una cifra del negocio en horizontal y la variación del precio en vertical (1M, 3M, 6M o 1 año), con las reglas del mapa de §14. Con más de 80 empresas (36 en el teléfono) se ven las primeras según el orden elegido, y se dice. Las que no tienen el dato se nombran debajo.

**Rentabilidad por dividendo**: el dividendo anunciado (`dividendYieldPct`, `foreignUsd.ts`). La de 12 meses de Yahoo divide el dividendo en la moneda de las cuentas entre el precio en dólares (Coca-Cola FEMSA salía con un 70 % en lugar de 3,9 %).

**Límites**: solo las empresas que la app ya tiene (unas 440: las 300 mayores del S&P 500 y las consultadas), no todo el mercado. Las extranjeras con cuentas en otra moneda no tienen cifras del Dip Finder.
