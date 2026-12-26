---
name: hp50g-ch17-probability
description: "Probability applications, including combinations and permutations, common distributions, expected values, and probability calculations."
whenToUse: "For counting combinations, working with distributions, finding expected values, and calculating probabilities"
---
# Probability Applications

## Scope of this chapter

This chapter shows how to use the calculator's built-in functions to work with **probability distributions**. It covers three areas. First, the **MTH/PROBABILITY**
submenu provides functions for combinations, permutations, factorials, and random numbers (COMB, PERM, !, RAND, RDZ). Second, use **DEFINE**
to create probability mass functions (pmf), probability density functions (pdf), and cumulative distribution functions (cdf) for **discrete distributions** (binomial and Poisson)
and **continuous distributions** (gamma, exponential, beta, and Weibull). Third, for **statistical inference**, use the normal density and upper-tail functions for the normal, t, chi-square, and F distributions
(NDIST, UTPN, UTPT, UTPC, UTPF) to find probabilities and **inverse cumulative distributions** (find x such that P(X<x)=p).

Use these methods to count combinations or permutations, generate and reproduce random numbers, calculate probabilities for a distribution, or find critical values from probabilities in statistical inference.
The exercises assume familiarity with RPN/ALG modes, menus, softkeys, and CHOOSE boxes.

## MTH / PROBABILITY submenu

Open MTH with `leftShift` and the corresponding key (`„´` in the manual). When system flag 117 selects CHOOSE boxes, MTH lists
several options. **Item 7, PROBABILITY…**, contains the functions covered here. Check the option number and softkeys with `read_display_text`.

- The first group contains `COMB`, `PERM`, `!` (factorial), `RAND`, and `RDZ`.
- The second group provides `NDIST`, `UTPN`, `UTPT`, `UTPC`, and `UTPF` for statistical inference.

When flag 117 selects SOFT menus, navigate with `soft1`–`soft6` at the bottom. Use `leftShift` and the corresponding key or `L` to change pages.

## Combinations, permutations, and factorials

- `COMB(n,r)` counts the **combinations** of r items chosen from n, C(n,r) = n!/[r!(n−r)!].
- `PERM(n,r)` counts the **permutations** of r items chosen from n, P(n,r) = n!/(n−r)!.
- `n!` gives the factorial of a nonnegative integer. For a noninteger x it returns Γ(x+1). You can also enter the factorial symbol directly with `alpha`+`rightShift`+`two`
  (`~‚2` in the manual).

All of these can be used in formulas. Combine them with powers, division, and other operations to form probability expressions.

## Random numbers

- `RAND` generates a pseudorandom real number uniformly distributed on (0,1). If you pass a list to RAND, the result is the original list
  with one random number appended.
- `RDZ(n)` sets the generator's **seed** to n. Calling RDZ again with the same seed reproduces the same sequence. For example,
  after `RDZ(0.25)`, the first three values from `RAND()` are 0.75285…, 0.51109…, and 0.085429… in that order. Repeat `RDZ(0.25)` and
  call `RAND()` three more times to get exactly the same sequence.
- In ALG mode, `SEQ(RAND(),j,1,5,1)` generates 5 random numbers. In RPN mode, store the program
  `« n « 1 n FOR j RND NEXT n »LIST »` in a variable such as `RLST` to generate a list of random numbers.
- `RNDM(n,m)` generates an n×m matrix of random integers between −1 and 1 (Chapter 10).

## Discrete distributions using custom pmf/cdf functions

In the recommended `HOME\STATS\DFUN` subdirectory, use `DEFINE` (`leftShift` and the corresponding key, `„à` in the manual) to define the following functions.

- The binomial pmf is `pmfb(n,p,x)=COMB(n,x)*p^x*(1-p)^(n-x)` and the cdf is `cdfb(n,p,x)=Σ(k=0,x,pmfb(n,p,k))`.
- The Poisson pmf is `pmfp(λ,x)=EXP(-λ)*λ^x/x!` and the cdf is `cdfp(λ,x)=Σ(k=0,x,pmfp(λ,x))`.

In these names, `b` denotes binomial, `p` denotes Poisson, `m` indicates a probability mass function, and `cdf` indicates a cumulative distribution function. Follow the calculator's
Equation Writer conventions for entering the Σ sum. Check the menu as needed.

## Continuous distributions using custom pdf/cdf functions

Create a `CFUN` (Continuous FUNctions) subdirectory. **Switch to Approx mode first**, then use `DEFINE` to define the following functions.

- The gamma pdf is `gpdf(x)=x^(α-1)*EXP(-x/β)/(β^α*GAMMA(α))` and the cdf is `gcdf(x)=∫(0,x,gpdf(t),t)`.
- The beta pdf is `βpdf(x)=GAMMA(α+β)*x^(α-1)*(1-x)^(β-1)/(GAMMA(α)*GAMMA(β))` and the cdf is `βcdf(x)=∫(0,x,βpdf(t),t)`.
- The exponential pdf is `epdf(x)=EXP(-x/β)/β` and the cdf is `ecdf(x)=1-EXP(-x/β)`.
- The Weibull pdf is `Wpdf(x)=α*β*x^(β-1)*EXP(-α*x^β)` and the cdf is `Wcdf(x)=1-EXP(-α*x^β)`.

These continuous functions **omit the parameters** α/β from their argument lists, so you do not enter the parameters on the display for each calculation. Before defining the functions,
**store α and β as variables** (for example, `one K ~‚a enter` and `two K ~‚b enter`). The gamma and beta cdfs involve integrals.
Edit each program created by DEFINE to include `NUM` (for example, `« x 'NUM(∫(0,x,gpdf(t),t))' »`) and store it back in the corresponding variable.
After defining the functions, arrange the menu labels with `ORDER({'α','β','gpdf',…,'Wcdf'})`. Numerical integration of a cdf may create a variable named `IERR`.
This is normal.

## Continuous distributions for statistical inference (MTH/PROBABILITY)

MTH/PROBABILITY provides the normal density and functions for the normal, t, chi-square, and F distributions. All UTP functions give **upper-tail** probabilities P(X>x).

- `NDIST(μ,σ²,x)` gives the normal pdf value f(μ,σ²,x). For example, `NDIST(1.0,0.5,2.0)=0.20755374`.
- `UTPN(μ,σ²,x)` gives the normal upper-tail probability P(X>x). The second argument is the **variance σ²**. Square the standard deviation before using it here. For example, `UTPN(1.0,0.5,0.75)=0.638163`.
- `UTPT(ν,t)` gives the t upper-tail probability with ν degrees of freedom. For example, `UTPT(5,2.5)=2.7245…E-02`.
- `UTPC(ν,x)` gives the chi-square upper-tail probability. For example, `UTPC(5,2.5)=0.776495…`.
- `UTPF(νN,νD,F)` gives the F upper-tail probability. The numerator has νN degrees of freedom and the denominator has νD. F is the value of the statistic. For example, `UTPF(10,5,2.5)=0.161834…`.

Use upper-tail probabilities to obtain other probabilities. The identities are P(X<a)=1−UTP(…,a), P(a<X<b)=UTP(…,a)−UTP(…,b), and P(X>c)=UTP(…,c).

## Inverse cumulative distributions and finding x from a probability

For the exponential and Weibull distributions, the cdfs have closed forms. Solve the formulas directly for x. For the **normal, t, chi-square, and F distributions**, store
`p=1-UTPN(μ,σ²,x)`, `p=1-UTPT(ν,t)`, `p=1-UTPC(ν,x)`, and `p=1-UTPF(νN,νD,F)` in variables such as
`EQNA/EQTA/EQCA/EQFA`. Use the numerical solver (see ch06) to solve for x, or put the equation in the EQ field and solve it there. For the gamma and beta distributions,
the cdfs involve integrals and have no closed-form inverse here. The numerical solver cannot handle these equations in this setup. Use **graphical root finding** (see ch12) to locate a zero. Before plotting, set the CAS to
Approx and store α, β, and p.

## Worked example of C(5,2) in RPN mode

The goal is to calculate the combination count C(5,2)=10. Check the key names against `get_capabilities().keys`.

1. Press `on` to return to the main screen. If `get_status().shutdown=true`, first press `on` to turn the calculator on. Confirm RPN mode.
2. Press `leftShift` and the corresponding key (`„´` in the manual) to open MTH. Verify the CHOOSE box with `read_display_text`.
3. Select item 7 (PROBABILITY…) and check the function list with `read_display_text`. Select `COMB` using the softkey label on the display.
4. Push the arguments with `five enter two` (n=5, r=2), then press `enter` to execute COMB.
5. Check that `read_stack(level=1)` returns `10`. Use `read_display_text` to confirm the expression and result on the screen.

```text
press_keys(["on"])
press_keys(["leftShift", <MTH key>])              # Open MTH (the manual's „´)
read_display_text()                              # Check the options
press_keys(["seven"])                            # Select 7 = PROBABILITY…
read_display_text()                              # Check the function list
press_keys(["soft6"])                            # Select COMB. Check the softkey with read_display_text
press_keys(["five","enter","two"])               # Push n=5 and r=2
press_keys(["enter"])                            # Execute COMB
read_stack(level=1)                              # Read back 10
read_display_text()                              # Check the display
```

If the result appears on a different stack level than expected, rely on `read_display_text`/`read_stack`. Use `cancel` to release the keys if necessary.

## Precautions and common pitfalls

- Key names are **case-sensitive**. Use `get_capabilities().keys` as the reference. After each sequence of keystrokes, check `read_display_text`
  before proceeding. Press `cancel` on error and `on` once before each new calculation to return to the main screen.
- **All UTP functions give upper-tail probabilities.** For P(X<…), use 1−UTP(…). Taking UTP directly gives the opposite tail.
- The second argument of `UTPN` is the **variance σ²**. Passing the standard deviation σ produces an incorrect probability.
- **The lowercase Greek letter ν (nu) is unavailable** on the calculator. Use γ (gamma) as a substitute. Open the character set with `rightShift` and the ± key (`‚±` in the manual).
- For continuous distributions, **switch to Approx mode first**. When a cdf involves an integral, include `NUM` in the definition. It is normal for numerical integration to record `IERR`.
- Continuous function definitions omit α/β from the arguments. **Store α and β as variables first** or the functions cannot be evaluated. You can place them on the menu with `ORDER`.
- The inverse gamma and beta cdfs have no closed form here. **The numerical solver cannot handle them in this setup.** Find a root graphically (see ch12). Store α, β, and p before plotting.
- `RAND` is **pseudorandom**. Using `RDZ` with the same seed reproduces the entire sequence. Otherwise the sequence repeats after a long period.
- Defining functions and storing variables creates objects in the directory. Use `PURGE` to remove them when finished (Chapters 24 and 26).

---
*This summary is based solely on Chapter 17 of the HP 50g User's Guide and paraphrases the source. Verify key and menu names against the calculator's display and
`get_capabilities().keys`.*
