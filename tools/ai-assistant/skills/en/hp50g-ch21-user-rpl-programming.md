---
name: hp50g-ch21-user-rpl-programming
description: "User RPL programming with program objects, global and local variables, conditionals, loops, stack operations, libraries and subroutines."
whenToUse: "When the model needs to write or run a User RPL program, branch, loop or manipulate the stack."
---

# Programming in User RPL language

## What this chapter covers

User RPL is the most common programming language for the HP 50g. Enclose a sequence of instructions in `« »` to make a program object. Compose it in the line editor, press `enter` to put it on the stack and use STO to save it in a variable for reuse. This chapter explains how to open and close program delimiters, assemble instructions, store and recall programs, and distinguish the scope of global and local variables. To add lists element by element in a program, use `ADD` instead of the plus sign `+`. The PRG (programming) menu has submenus for stack operations, memory and directories, branching, loops, tests, type conversions, lists, modes, input/output, error handling and debugging. The chapter covers sequential programs built as functions with DEFINE or as sequences of stack operations. It also covers input strings, forms and choice boxes, tagged results, message boxes, relational and logical operators, IF/CASE branches, START/FOR/DO/WHILE loops, error trapping and programming in ALG mode with `RPL>`.

Set system flag 117 to SOFT menus first (Chapter 2) to enter programming commands directly from the soft-key labels in the line editor. Most examples were written and debugged in RPN. The programs themselves can run in both RPN and ALG.

Check `get_status` first. If `shutdown=true`, the calculator is off. Press `on` once to turn it on. Before a new calculation, press `on` once to return to the main screen. Verify each sequence of keystrokes with `read_display_text`. Use the calculator's readings from `read_display_text` or `read_stack` for the result. On error, use `cancel` to release the keys.

## Entering, storing and recalling program objects

- **Open the program delimiters.** The right-shifted key combination shown as `‚å` in the manual inserts `« »` as a pair. The cursor sits just after `«`. Enter the instructions between the delimiters and press `enter` to place the program object on stack level 1.
- **Store the program.** Enter `[']`, the variable name and `K` (STO). To store the program as `g`, use `['] ~ g K`. Press `J` to restore the variable menu. The variable name appears on a soft key at the bottom of the screen.
- **Recall the program.** Use `‚` plus the variable name (RCL). For example, `‚`+`g` displays `« … »`. To edit the program, put its name on the stack with `³`, the variable name and `enter`. Use `„˜` to open the line editor, the arrow keys `š™—˜` to move and `ƒ` (backspace) to delete characters. Press `enter` to save the edited program back to the variable.
- Program delimiters come in pairs. If a subroutine requires a different number of opening and closing `« »` delimiters at the insertion point, use `‚å` to insert the pair and `ƒ` to delete the extra delimiter.

## Global and local variables

- **Global variables.** Store a value with `'x' STO`. The variable appears alongside other stored variables in the variable menu while the program runs. Use `'x' PURGE` at the end to remove it from the menu. If a variable named `x` already exists, the program uses that name and then deletes the variable. A global variable is visible in its directory and subdirectories unless a subdirectory defines the same name again.
- **Local variables.** Use `→ x` (the right-shifted combination shown as `‚é`) to assign stack level 1 to a local variable `x` that exists only in the program or subroutine. It occupies no slot in the variable menu. An example is `« → x « x SINH 1 x SQ ADD / » »`. The notes associate the first name after `→` with stack level 1, the second with level 2 and so on.
- **Scope.** A global variable is visible throughout the directory tree below its definition, including the defining directory. A global defined in HOME is visible throughout the tree unless a nearer definition shadows it. At run time the calculator uses the nearest definition visible from the calling directory. A local variable exists only in its own subroutine. A FOR loop index is a typical example.

## Adding lists element by element with ADD

The plus sign `+` concatenates lists. For elementwise addition, use `ADD` from MTH/LIST or the function catalog (`Catalog`). In `« 'x' STO x SINH 1 x SQ ADD / 'x' PURGE »`, the program stores x in a global variable, combines `SINH(x)`, `1` and `x²` with `ADD` to calculate `SINH(x)/(1+x²)`, then uses `PURGE` to remove x.

## The PRG menu („°)

Use the left-shifted combination `„°` to open PRG. Press `L` for the next group of submenus. Press the corresponding soft key to open a submenu. To return, use `L` until the parent submenu or PRG appears. The main submenus are listed below.

- `STACK` provides stack operations including `DUP`, `SWAP`, `DROP`, `OVER`, `ROT`, `UNROT`, `ROLL`, `ROLLD`, `PICK`, `DEPTH` and `DROPN`. To exchange stack levels in a program, use `SWAP`. In interactive calculations the equivalent is the right-shifted `™`.
- `MEM`/`DIR` provides `PURGE`, `RCL`, `STO`, `PATH`, `CRDIR`, `PGDIR`, `VARS` and `ORDER`. Use `CRDIR` to create a directory.
- `BRCH` contains the branching and looping submenus `IF`, `CASE`, `START`, `FOR`, `DO` and `WHILE`.
- `TEST` includes relational operators (`==`, `≠`, `<`, `>`, `≥`, `≤`), logical operators (`AND`, `OR`, `XOR`, `NOT`, `SAME`) and flag operations (`SF`, `CF`, `FS?`, `FC?`, `FS?C`, `FC?C`).
- `TYPE` includes `OBJ→`, `→ARRY`, `→LIST`, `→STR`, `→TAG`, `NUM`, `CHR`, `TYPE` and `DTAG`.
- `LIST` contains the `ELEM` submenu (`GET`, `PUT`, `GETI`, `PUTI`, `SIZE`, `HEAD`, `TAIL`, `POS`) and the `PROC` submenu (`REVLIST`, `SORT`, `SEQ`). It also includes `DOLIST`, `STREAM` and other commands.
- `MODES` contains `FMT` (STD/FIX/SCI/ENG), `ANGLE` (DEG/RAD/GRAD), `FLAG`, `KEYS`, `MENU` and `MISC` (BEEP, CLK and others).
- `IN`/`OUT` groups `INFORM`, `INPUT`, `CHOOSE`, `KEY` and `WAIT` under `IN`, and `PVIEW`, `TEXT`, `CLLCD`, `DISP` and `MSGBOX` under `OUT`.
- `TIME` includes `ALRM`. The `ERROR` menu includes `IFERR`. The `RUN` menu contains `DBUG`, `SST`, `SST↓`, `NEXT`, `HALT` and `KILL`.

For the following common key sequences, open PRG with `„°` and use the corresponding soft keys. The symbol `L` means to advance one page.

```
„° STACK: DUP / SWAP / DROP
„° MEM DIR: / PURGE / ORDER
„° BRCH IF: / IF / THEN / ELSE / END
„° BRCH FOR: / FOR / NEXT / STEP
„° BRCH DO: / DO / UNTIL / END
„° BRCH WHILE: / WHILE / REPEAT / END
„° TEST: / == (or keyboard ‚Å), L AND / OR / XOR / NOT / SAME
„° TYPE: OBJ→ / →STR / →TAG, L NUM / CHR / TYPE / DTAG
„° LIST ELEM: GET / PUT / SIZE / HEAD / TAIL
```

In BRCH, press `„` plus a submenu key to insert the corresponding template. Fill in the condition or statements at the cursor. Press `‚` plus a submenu key for a variant with a step size or ELSE. For example, `„`+IF produces `IF ‥ THEN END` and `‚`+IF produces `IF ‥ THEN ELSE END`. Some commands have other entry points. The relational operators are on the keyboard, and the input functions under `H` provide access to most MODES commands. Use `STO`/`RCL` via `K` and `„©` respectively. The `RCL`/`PURGE` commands are also in the `I` (TOOL) menu.

## Relational and logical operators

Join two objects with a relational operator to form a logical expression. Press `enter` to put the quoted expression on the stack, then use EVAL to evaluate it. True returns `1.` and false returns `0.`. If there is no unique result, the expression comes back unchanged. For example, `'2<10'` gives `1.`, `'2>10'` gives `0.` and, with m unassigned, `'2==m'` gives `'2==m'`. The logical operators `AND`/`OR`/`XOR`/`NOT`/`SAME` (under `„°` TEST, with `L` to advance a page) apply truth tables to Boolean values. The `SAME` command tests whether two objects are **strictly identical**. Although `'SQ(2)'` and `4` both evaluate to 4, `SAME` returns `0.`. To enter `==`, use the right-shifted combination `‚Å` twice in succession.

## Branching with IF and CASE

- **IF…THEN…END** takes the form `IF condition THEN statements END`. The statements run if the condition is true and are skipped otherwise. Select the three keywords individually from `„°` BRCH IF or insert the template with `„`+IF.
- **IF…THEN…ELSE…END** takes the THEN branch when the condition is true and ELSE when it is false. In `« → x « IF 'x<3' THEN 'x^2' ELSE '1-x' END EVAL » »`, the input `1.2` takes the `x²` branch and gives 1.44. The input `3.5` takes the `1-x` branch and gives -2.5. For more branches, nest IF statements or use CASE.
- **CASE** takes the form `CASE condition1 THEN statements1 END condition2 THEN statements2 END … default statements END`. Test conditions in order until one is true, execute its statements and continue after the final END. If none is true, run the optional default statements. Use `„°` BRCH CASE to select CASE/THEN/END individually. Press `„`+CASE for the template `CASE ‥ THEN END END` or `‚`+CASE to add a `THEN ‥ END` line. CASE is often easier to write than nested IF statements for multiple branches.

## Loops with START, FOR, DO and WHILE

- **START…NEXT** executes the body once, increments the index by 1 and repeats while the new index is at most the end value. The `start<end` restriction in the source is unnecessary. The **program cannot read the index**, so maintain a separate counter if needed. START…STEP accepts a custom increment in the form `… START statements increment STEP`.
- **FOR…NEXT / FOR…STEP** gives the index a name, such as `k`. The program can read the index and the loop updates it automatically. The NEXT form is `… start end FOR k statements NEXT`. The STEP form is `… FOR k statements increment STEP` and allows positive or negative increments. With `increment>0`, the loop continues while the index is ≤ end. With `increment<0`, it continues while the index is ≥ end.
- **DO…UNTIL…END** runs the statements before testing the condition. It repeats on false (zero) and exits on **true** (nonzero). The source reverses the exit condition. Update the loop index in the body so the condition can change. This structure suits a loop that must run at least once. For example, `« 0 DO DUP 1 DISP 1 + UNTIL KEY END DROP »` implements a counter interrupted by a keypress.
- **WHILE…REPEAT…END** tests the condition first. If true, execute the statements and return to the test. If the first test is false, the body never runs. Update the index in the body.
- To calculate `S = Σ k² (k=0..n)` with FOR, use `« 0 → n S « 0 n FOR k k SQ S + 'S' STO NEXT S "S" →TAG » »`. For n=3 the result is `S:14`. Other versions use DO or WHILE (S3 and S4), or START (S1, with a manually maintained k). For list generation, see GLIST/GLIS2/GLIS3/GLIS4.

## Input and output with tags, message boxes and forms

- **Tag a result.** Put the number on stack level 2 and the tag string on level 1. Use `→TAG` (`„°` TYPE). For example, to produce `B:5.`, enter `5 enter "B" →TAG`. Use `OBJ→` to separate the value on level 2 from the tag on level 1. Press `ƒ` to drop the tag and keep the value, or use `DTAG` to extract the object directly.
- **Input strings and INPUT.** The program `« "Enter a: " {":a: {2 0} V} INPUT OBJ→ »` prompts for input and places it on level 1. In the string, `:` marks a tag and `‥` (carriage return) starts a new line. The value obtained through an input string is **already tagged**.
- **Prompt for function input.** Use `« "Enter a: " {":a: {2 0} V} INPUT OBJ→ → a « '2*a^2+3' →NUM » »`. If you use `EVAL` in place of `→NUM`, an expression such as `2a²+3` may fail to produce a number. Follow the algebraic expression with `→NUM` (or `EVAL`) to obtain a numerical value.
- **INFORM input forms.** Supply five arguments in order. These are the title, a list of field definitions, the field format (column count and tab stops), a list of reset values and a list of initial values. Cancellation returns `0`. Otherwise level 2 contains the list of entered values and level 1 contains `1`. Use `IF THEN … ELSE … MSGBOX END` to test for cancellation.
- **CHOOSE dialog boxes.** Supply three arguments. The first is the prompt, the second is a list of choices (each a pair `{displayObject returnObject}` or a single object) and the third is the default selection position (0 for no default). Cancellation returns `0`. A selection leaves the selected item on level 2 and `1` on level 1.
- **MSGBOX message boxes.** Place the display string on stack level 1. Use `MSGBOX` (`„°L` OUT) to show the message box and `@OK` to close it. To display a number, you can first use `→TAG` and then convert it to a string with `→STR` (`„°` TYPE).

## Errors and debugging

The `„°LL` ERROR menu provides `DOERR` (raise a user error), `ERRN` (last error number), `ERRM` (error message string), `ERR0` (clear the error number) and `LASTARG` (arguments of the last command). Use `IFERR…THEN…END` to catch execution errors. If the trap clause fails, execute the error clause. Otherwise execute the normal clause. For example, `« → A b « IFERR A b / THEN LSQ END » »` switches to LSQ when matrix division fails.

The `„°LL` RUN menu provides `DBUG` (start the debugger), `SST` (single-step over subroutines), `SST↓` (single-step into subroutines), `HALT` and `KILL`. Place the program name on level 1 with `³`, the variable name and `enter`, then start with `DBUG`. Each press of `SST↓` shows the current step in the upper left. To inspect a subroutine's local variable, step into the subroutine and use `~`, the variable name and `enter`. To finish debugging, press `KILL` and wait for `Interrupted`. Press `$` to restore the normal display.

## Writing programs in ALG mode

In ALG mode, wrap the program in the function `RPL>` from the command catalog (`‚N`), then store it in a variable. Press `enter` to evaluate the program in ALG. Some RPL constructs produce an error if entered directly on the screen. Wrapping them in `RPL>` usually works.

## Worked example

In RPN, build a velocity head program named `hv`. The program `« * SQ * 2 * SWAP SQ SWAP / »` implements `hv = Q²/(2g(by)²)`. Enter the inputs in the order Q, g, b, y with y at the top of the stack. Press `on` once to return to the main screen, then follow these steps.

1. Open the program delimiters (shown as `‚å` in the manual). The calculator inserts `« »` as a pair. Enter the instructions and close the program.
   ```
   multiply     # y*b
   [SQ]         # (b*y)² = SQ (shown as „º in the manual)
   multiply     # *g
   two multiply # *2
   [SWAP]       # Use SWAP from „° STACK inside the program. Do not use the right-shifted ™.
   [SQ]         # Q² („º)
   [SWAP]       # Select SWAP from „° STACK
   divide       # /
   [enter]      # Place the program « * SQ * 2 * SWAP SQ SWAP / » on level 1
   ```
2. Store it in the variable `hv` with `['] ~ h ~ v K` (STO).
3. For Q=23, g=32.2, b=3 and y=2, push the values in reverse stack order and run `two three enter three two decimal two enter three enter two enter [soft]hv`.
4. Check `read_display_text`. On entry, the stack should show `« * SQ * 2 * SWAP SQ SWAP / »`. After you store it as `hv`, the variable menu should show `hv`. The level 1 value from `read_stack` should be `0.228174…`. For Q=0.5, g=9.806, b=1.5 and y=0.5, the expected value is `2.26618623518×10⁻²`.

Before entering the program, confirm the exact key names for the program delimiters, `„º` (SQ), `SWAP` and `„°` (PRG) with `get_capabilities().keys`. Read the result from the calculator before continuing. Never present a mental calculation as device output.

## Notes and common pitfalls

- The plus sign `+` performs **concatenation** on lists. Use `ADD` for elementwise addition to obtain the intended result.
- After using `'x' STO`, remove x with `PURGE`. Otherwise x stays in the variable menu, and the assignment may have overwritten a variable of the same name. A local variable `→ x` avoids this problem.
- In a program, select `SWAP` from the `„°` STACK submenu. The right-shifted `™` used in interactive calculations is not equivalent inside a program.
- With NEXT, both START and FOR run once even if `start < end` is false. For instance, `« 0 4 4 START 1 + NEXT »` returns 1. START hides its index, so maintain a separate counter if needed. FOR makes its index directly available.
- DO…UNTIL runs at least once. In `« 0 DO 1 + UNTIL DUP 1 - END »` the first test returns zero, so the loop runs again and exits with 2 on the stack. WHILE…REPEAT skips its body if the first test is false. Update the loop index inside either loop.
- Values obtained through input strings are **tagged**. Arithmetic strips the tag automatically and uses just the value. Use `→TAG` if the output needs a tag.
- If a function containing an algebraic expression such as `'2*a^2+3'` fails to return a number, follow the expression with `→NUM` (or `EVAL`).
- When `INFORM`/`CHOOSE` returns `0`, the user has canceled. Handle this with `IF THEN ELSE … MSGBOX END`.
- Program delimiters `« »` come in pairs. Use `‚å` and delete the extra delimiter to match the nesting depth of the subroutines.
- Key names are case-sensitive. Check `get_capabilities().keys`, verify the screen with `read_display_text` after each sequence of keystrokes and use `cancel` on error. Press `on` once before a new calculation. If the calculator is off, press `on` first to turn it on.
