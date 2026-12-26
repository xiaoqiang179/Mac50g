---
name: hp50g-ch18-statistics
description: "Entering one- and two-variable data, constructing statistical tables, computing sample statistics, and performing regression analysis."
whenToUse: "For data entry, descriptive statistics, and regression analysis"
---
# Statistical Applications

## Scope and applications

The calculator's built-in **statistics applications** compute single-variable statistics for a sample (mean, standard deviation, variance, total, and extremes), group data
into frequency distributions (frequency tables and histograms), and fit a function y=f(x) to (x,y) data. Available fits include linear, logarithmic, exponential, power, multiple,
and polynomial models, with methods for comparing goodness of fit. The calculator also supports interval estimation (confidence intervals) and hypothesis testing. Use the statistics applications and STAT soft
menu to enter data → compute statistics or fit a model → read the results.

Access the statistics functions through the STAT key combination (`‚Ù` in the manual), a shifted function of the **number 5 key**.
Press `leftShift`+`five`. Most statistics applications require the data to be stored as **column vectors** in the variable `ΣDAT`, so this chapter explains data
entry before the individual applications. Check `get_status` first. If `shutdown=true`, press `on` to turn the calculator on. Before each new calculation,
press `on` once to return to the main screen. Check `read_display_text` after each sequence of keystrokes and use the calculator's readback as the result.

## Entering data into ΣDAT

- **Matrix Writer.** Use the `rightShift` combination for MATRIX WRITER (`„²` in the manual, with key names from
  `get_capabilities().keys`) to enter the data one column at a time. Use `STOΣ` to store the column vector in `ΣDAT`. Find `STOΣ` in the command catalog
  using `leftShift`+`N`. In ALG mode, for example, use `STOΣ(ANS(1))`. This can be laborious for large data sets.
- **List conversion.** Enter the data as a list (Chapter 8) and store the program `« OBJ→ 1 2 →LIST →ARRY »` in `LXC`.
  You can then convert the list to a column vector with one key. See Chapters 1 and 10 for `OBJ→`/`→LIST`/`→ARRY`.
- **Direct entry in a statistics application.** The simplest method is to start Single-var, Frequencies, or Summary stats and press the `EDIT` softkey
  to open Matrix Writer. Enter the data and exit to **store them automatically in ΣDAT**. The data can have **multiple columns**. Put x in the first column and
  y in the second. Scatter plots and fitting require at least two columns.

## Single-variable statistics (1. Single-var)

Press `leftShift`+`five` to open STAT and `enter` (the OK softkey) to select **1. Single-var**. The SINGLE-VARIABLE
STATISTICS input form displays the data as a vector. The `Col` field selects the column (1 for a single column), and `Type` specifies whether to use sample or
population statistics (default Sample). Use `down` to move to the fields for Mean/Std Dev/Variance/Total/Maximum/Minimum. Press the
`CHK` softkey to select the required statistics, then press OK to read them. Choosing Population in `Type` changes the denominator in the variance and standard deviation calculations from (n-1) to n.

## Frequency distributions (2. Frequencies)

Press `leftShift`+`five` `down` `enter` (`‚Ù˜OK`) to choose **2. Frequencies**. The input form includes `ΣDAT` (the data matrix),
`Col` (the column to use), `X-Min` (the lower boundary of the first class, default -6.5), `Bin Count` (the number of classes, default 13), and `Bin Width` (the class width,
default 1). The last three settings divide the interval into bins of equal width. Press OK. In RPN mode, **stack level 2 holds the column vector of frequencies** and
**level 1 holds a two-element row vector** [number of outliers below X-Min, number above the upper boundary]. Press `backspace` (ƒ) to drop the outlier vector.
The frequency distribution remains on the stack. Apply the stored program `CFREQ` to the frequency column to obtain a cumulative frequency vector.

## Histograms (Histogram)

With the raw data in ΣDAT, open PLOT SETUP with a `rightShift` combination (`„ô` in the manual, check `get_capabilities().keys`
first). Set `Type` to Histogram, confirm `Col: 1`, and press OK. Use a `rightShift` combination to open PLOT WINDOW–HISTOGRAM
(`„ò` in the manual, again check the key names first). Set `H-View`, `V-View`, and `Bar Width`. Press the softkeys `ERASE` `DRAW` to plot.
Press `CANCEL` to return to the previous screen, change parameters, and redraw. Alternatively, store the **frequency column vector** computed above in ΣDAT and set `Type` to Barplot.
Plotting frequency against class midpoint gives a frequency polygon. Plotting cumulative frequency against upper class boundary gives an ogive. Put the corresponding data into two columns of ΣDAT and set
`Type` to SCATTER to approximate either graph.

## Fitting data (3. Fit data)

Press `leftShift`+`five` `down` `down` `enter` (`‚Ù˜˜OK`) to select **3. Fit data**. This requires **at least two columns** in ΣDAT (column 1
for x and column 2 for y). The form shows the loaded ΣDAT. Set the desired parameters, for example for a linear fit, and press OK. In RPN mode, the results occupy
three stack levels. **Level 3** holds the fitted equation, such as `'0.195238095238 + 2.00857142857*X'`. **Level 2** holds the correlation coefficient
`Correlation` (the sample correlation r ranges from -1 to 1, with values closer to ±1 indicating a better fit). **Level 1** holds `Covariance` (the sample
covariance sxy).

The models in `Fit data` can be expressed in linear form. The linear model is `y=a+bx`, the logarithmic model is `y=a+b·ln(x)`, the exponential model is `y=a·e^(bx)` (linear in x,ln(y)),
and the power model is `y=a·x^b` (linear in ln(x),ln(y)). Use `BESTFIT` to select the best fit automatically. The exponential example gives
`3.99504833324*EXP(-.579206831203*X)`.

## Summary statistics (4. Summary stats)

Press `leftShift`+`five` `down` `down` `down` `enter` (`‚Ù˜˜˜OK`) to choose **4. Summary stats**. The form includes
`ΣDAT` (the data matrix), `X-Col` and `Y-Col` (select the x and y columns if ΣDAT has more than two columns, with defaults 1=x and 2=y),
and a selection of summary statistics `_ΣX_ ΣY…`. Move with `down`, mark the desired quantities with `CHK`, and press OK. An example result is `ΣX: 24.2,
ΣY: 11.72, ΣX2: 148.54, ΣY2: 26.6246, ΣXY: 12.602, NΣ: 8`. This application complements 3. Fit data by directly providing
`ΣX`/`ΣY`/`ΣX²`/`ΣY²`/`ΣXY`/`NΣ` for the two variables.

## Interval estimation (6. Conf Interval)

In STAT, use the down/right arrows to reach **6. Conf Interval** (`‚Ù—OK` in the manual). Press OK to select it. There are six options,
the first 4 using Z and the last 2 using T. They are **Z-INT: 1 μ** (one population mean with known variance or a large sample), **Z-INT: μ1−μ2**, **Z-INT:
1 p** (population proportion for a large sample), **Z-INT: p1−p2**, **T-INT: 1 μ** (one population mean with unknown variance and a small sample), and **T-INT: μ1−μ2**.
Use `down`+`enter` to select the interval. Enter the mean, standard deviation, and sample size (or the number of successes and trials) and α (the significance
level). Press OK to obtain the confidence interval. Use `HELP` for instructions, `GRAPH` for a plot showing ±zα/2 or ±tα/2, the mean, and the lower and upper bounds, and `TEXT` to return
to the results. For the differences in options 2, 4, and 6, check `_pooled` to use pooled or equal variances.

## Hypothesis tests (5. Hypoth tests)

In STAT, use the down/right arrows to reach **5. Hypoth tests** (`‚Ù——OK` in the manual), then press OK. The six test options are
**Z-Test: 1 μ** / **Z-Test: μ1−μ2** / **Z-Test: 1 p** / **Z-Test: p1−p2** / **T-Test: 1 μ** / **T-Test:
μ1−μ2**. Use `down`+`enter` to select a test. Enter μ0, the mean, the standard deviation, the sample size, and α. Press OK and **choose the alternative hypothesis**, for example
`μ ≠150` for a two-tailed test or `μ >150` for a one-tailed test. Press OK again. The results include the statistic z0 or t0, the P-value, the critical value ±zα/2 or
±tα/2, and the critical region. **Reject H0 if P-value < α**. Use `GRAPH` for a plot. For a small sample with unknown σ, use t
(ν=n−1). With known σ or a large sample, use z. For two-population variance/F tests and tests of linear regression coefficients, use the probability functions `UTPN`/`UTPT`/`UTPC`/`UTPF`.

## STAT soft menu

In RPN mode, use `96 MENU` to activate the STAT soft menu (or store `« 96 MENU »` as `@STATm` for one-key access). Press a softkey to enter a submenu.
In **DATA**, `Σ+` appends the row on level 1 to ΣDATA, `Σ-` removes the last row and returns it to level 1, `CLΣ` clears the data, `ΣDAT` recalls them to level 1,
and `„ΣDAT` stores the matrix on level 1 in ΣDATA. In **ΣPAR**, use `XCOL`/`YCOL` to select the x/y columns, `ΣPAR`/`INFO` to inspect the parameters,
and `RESET` to reset them. The **MODL** submenu offers `LINFIT`/`LOGFIT`/`EXPFIT`/`PWRFIT`/`BESTFIT`. **1VAR** includes `TOT` `MEAN`
`SDEV` `MAXΣ` `MINΣ` `VAR` `PSDEV` (denominator n) `PVAR` `BINS`. **PLOT** includes `BARPL` `HISTP` `SCATR` (the fitted
equation goes in `EQ`). **FIT** includes `ΣLINE` `LR` `PREDX` `PREDY` `CORR` `COV` `PCOV`. **SUMS** includes `ΣX` `ΣY` `ΣX²` `ΣY²`
`ΣX*Y` `NΣ`.

Store the matrix with `@)`DATA `„ΣDAT`. Use `@)` `STAT @)1VAR @TOT` for the sum of each column and `@)` `STAT @)SUMS @ΣX` for the sum of the x column. To plot,
use `@)` `STAT @PLOT @SCATR` and then `@STATL` to draw the fitted line. Use `@)` `STAT @)FIT @ΣLINE` to obtain the equation and `3 @PREDX` to find x from y=3.
Use `@)` `STAT` to return to the STAT menu and press `J` to return to the variables menu.

## Worked example

In RPN mode, use single-variable statistics to find the mean and standard deviation of the sample `{2.1 1.2 3.1 4.5 2.3}`.

```
on                                  # Return to the main screen. If shutdown=true, first press on to power up
leftShift five                      # Open STAT („Ù)
enter                               # Press OK for 1. Single-var. Check that “1. Single-var” is highlighted
rightShift <Matrix Writer key>      # Open Matrix Writer and enter the data. First confirm the key name in get_capabilities().keys
   2.1  1.2  3.1  4.5  2.3 ...         # Enter one cell at a time. Return to the form with the softkey to store ΣDAT automatically
down                                # Move to the Mean/Std Dev/Variance row
[soft ]                             # Use read_display_text to locate CHK on soft1..soft6 and mark the desired statistics
enter                               # Press OK to calculate
read_display_text()                 # Check Mean/Std Dev/Variance/Total/Max/Min
read_stack(level=1)                 # Read the statistic at the top of the stack
```

Before sending keys, use `get_capabilities().keys` to check the data entry keys, the OK/EDIT/CHK softkeys, and the arrow and confirmation keys in Matrix Writer.
Check F1–F6 against the screen using `read_display_text`. In a CHOOSE box, navigate with `down`/`right` and confirm with `enter`.

## Precautions and common pitfalls

- Most statistics applications require data in `ΣDAT` as column vectors. Omitting `STOΣ` can cause the calculation to fail or use old data.
- The variance and standard deviation differ between `Type: Sample` (denominator n−1) and `Type: Population` (denominator n). Decide whether the data represent a sample or a population
  before calculating.
- `Fit data` requires at least two columns in ΣDAT (x and y). A single column is missing y, so the fit is meaningless.
- The settings `X-Min`/`Bin Count`/`Bin Width` jointly determine the classes of a frequency distribution. The defaults are `X-Min=-6.5`, `Bin Count=13`,
  and `Bin Width=1`. Change all three for a specific interval, for example (10,90) divided into 8 classes of width 10.
- In RPN mode, **level 1 holds the vector of outlier counts**. The frequency column is on level 2. Keep these two results distinct.
- Judge the fit by `Correlation` (closer to ±1 is better) and `BESTFIT`. For polynomial or multiple regression, also consider SSE and residual plots.
- Key names are case-sensitive. Use `get_capabilities().keys` as the reference. Check `read_display_text` after each sequence of keystrokes.
  Use `cancel` on error and press `on` once before each new calculation. If menu or softkey names are uncertain, check the display or qualify the description. Do not invent labels.
