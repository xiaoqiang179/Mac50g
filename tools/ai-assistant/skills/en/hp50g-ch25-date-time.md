---
name: hp50g-ch25-date-time
description: "Date and time functions, time objects, date arithmetic, TICKS and the internal clock."
whenToUse: "When the model needs to calculate dates or times or read time objects."
---
# Date and Time Functions

The HP 50g keeps a system clock that can display the current date and time. Its functions treat dates and times as numeric objects. You can read or set the system date and time, add or subtract days, find the number of days between two dates and read the system clock's tick count (TICKS). You can also add and subtract times in HH.MMSS format and convert between time formats. Typical tasks include finding the date N days after a given date, calculating the interval between dates, converting decimal time to HH.MMSS, and creating, deleting, editing or inspecting alarms.

Check `get_status` first. If `shutdown=true`, press `on` once to turn the calculator on. Before each new calculation, press `on` once to return to the main screen. After each sequence of keystrokes, check `read_display_text`. Use the calculator's actual readings from `read_display_text` or `read_stack` for the result. Use `cancel` on error. Key names in `get_capabilities().keys` are case-sensitive.

## Opening the TIME menu

- Press `rightShift` followed by `nine` to open TIME. The manual shows this alternate function of the 9 key as ‚Ó. Depending on system flag 117, the menu may appear as a numbered CHOOSE list or a SOFT menu with six soft-key labels. Both provide the same functions. Check the screen to see which is active.
- TIME has four groups of functions. Select `Browse alarms...` (option 1) to browse alarms, `Set alarm..` (option 2) to set an alarm, `Set time, date...` (option 3) to set the time and date or `Tools...` (option 4) for date and time tools and calculations. Highlight the item with `up`/`down` and press `@OK` (`soft6`) to open it.

## Setting an alarm (Set alarm)

- In TIME, select `Set alarm..` (option 2) to open the alarm form. Enter a string identifying the alarm in `Message:`, the trigger time in `Time:` and the trigger date in `Date:`. For a repeating alarm, use the date of the first occurrence.
- Press `@CHOOS` (`soft2`) to switch to the repetition options. Press `@OK` (`soft6`) to confirm and set the alarm.

## Reviewing alarms (Browse alarms)

- Select `Browse alarms...` (option 1) in TIME to list existing alarms. The four soft keys at the bottom are `EDIT` to edit the selected alarm in the alarm form, `NEW` to create an alarm, `PURG` to delete the selected alarm and `OK` to return to the normal display (`soft6`).

## Setting the time and date (Set time, date)

- Select `Set time, date...` (option 3) in TIME to open the system clock form. Enter the current hour, minute, second and date. Press `@OK` (`soft6`) to confirm. See the section on setting the time and date in Chapter 1. Check the form for field defaults and the expected input format, such as 24-hour time.

## The TIME Tools submenu (Tools)

Select `Tools...` (option 4) in TIME to open TIME Tools. The following clock, date and time functions appear as soft keys or CHOOSE items. Check the display for their positions.

- `DATE` pushes the current date onto the stack.
- The prefixed form of `DATE` (shown as `²DATE` in the manual) sets the system date to the specified value.
- `TIME` pushes the current time onto the stack in 24-hour `HH.MMSS` format.
- The prefixed form of `TIME` (`²TIME`) sets the system time to the specified value in 24-hour `HH.MMSS` format.
- `TICKS` returns the system time as a binary integer in clock ticks. One tick is 1/8192 of a second.
- `ALRM..` opens the alarm submenu described below.
- `DATE+` adds a number of days to a date or subtracts them from it.
- `DDAYS(x,y)` returns the number of days between dates x and y.
- The prefixed form of `HMS` (`²HMS`) converts decimal time to `HH.MMSS`.
- The `HMS` variant shown as `HMS²` converts `HH.MMSS` to decimal time.
- `HMS+` adds two times in `HH.MMSS` format.
- `HMS-` subtracts two times in `HH.MMSS` format.
- `TSTR(time, date)` converts the time and date to a string for output.
- `CLKADJ(x)` adds x ticks to the system time (1 tick = 1/8192 second).

The functions `²DATE`, `²TIME` and `CLKADJ` adjust the internal date and time. Check `get_capabilities().keys` and the display for the exact key names (especially the prefixed variants) and soft-key positions in TIME Tools. If unsure, check the menu first.

## Date arithmetic with DATE+, DDAYS and TICKS

- Use `DATE+` and `DDAYS` for date calculations. The function `DDAYS(x,y)` takes two dates in a format such as `mm.ddyyyy` and returns the number of days between them. Use `DATE+` to add or subtract days and obtain a new date.
- `TICKS` takes no arguments. It reads the current system clock count directly as a binary integer. The count changes in real time, making it useful for measuring elapsed time, seeding a generator or timing an operation.

## Time arithmetic in HH.MMSS format

- The `HMS` family operates on time values in `HH.MMSS` format. The same rules apply to angles in degrees, minutes and seconds (DMS), so these functions work for both time and angular calculations.
- `²HMS` converts decimal time to `HH.MMSS` and `HMS²` converts it back. Use `HMS+`/`HMS-` to add or subtract two `HH.MMSS` values. Watch how minutes and seconds carry in both angles and times. Verify the result on the calculator.

## Alarm functions (TIME/Tools…/ALRM)

The `ALRM..` submenu in TIME Tools provides the following alarm functions, mainly for use in programs. For routine interactive tasks, you can still use TIME.

- `ACK` acknowledges one alarm that has come due.
- `ACKALL` acknowledges all alarms that have come due.
- `STOALARM(x)` stores alarm x in the system alarm list. The list x contains a date reference (`mm.ddyyyy`), a 24-hour time (`hh.mm`), the alarm message string and a repeat count. An example is `{6.092003,18.25,"Test",0}`.
- `RCLALARM(x)` recalls the specified alarm x from the system alarm list.
- `DELALARM(x)` deletes alarm x from the system alarm list.
- `FINDALARM(x)` returns the first alarm due after the specified time.

For functions other than `STOALARM`, the notes describe x as a positive integer identifying the alarm to recall, delete or find.

## Worked example (RPN) — Count the days between two dates with DDAYS

Confirm RPN mode and press `on` once to return to the main screen. If `shutdown=true`, first press `on` once to turn the calculator on.

```
rightShift nine                       # Open the TIME menu
# Open Tools... with its soft key in SOFT. In CHOOSE, highlight Tools... with up/down and press @OK(soft6).
# Find DDAYS in TIME Tools using up/down or its soft key. Press Enter or the soft key to load the function.
six decimal zero nine two zero zero three enter   # Push 6.092003 (2003-06-09)
six decimal one six two zero zero three enter     # Push 6.162003 (2003-06-16), moving the first date to level 2
ddays                                             # Find the number of days between the dates on levels 2 and 1
```

Verify each sequence of keystrokes with `read_display_text`.

- After the first date and Enter, level 1 should show `6.092003`. After the second date and Enter, level 1 should show `6.162003` and level 2 should show `6.092003`.
- After `DDAYS`, the value from `read_stack`(level=1) should be a number of days. Expect about 7 days in this example. Use the calculator's reading for the exact value.
- To check the current system date or time, use `DATE` or `TIME` in TIME/Tools to push it onto the stack, then check the displayed value with `read_display_text`. Report the calculator's readings without substituting mental calculations.

## Notes and common pitfalls

- The numbering of TIME options (1 Browse, 2 Set alarm, 3 Set time/date, 4 Tools) and the soft-key positions depend on CHOOSE/SOFT mode. Check the locations of functions in `Tools` and the `ALRM..` submenu against `get_capabilities().keys` and the screen. If unsure, verify the entries individually in the menu. Never invent menu names or soft keys.
- Distinguish `DATE` from `²DATE` and `TIME` from `²TIME`. The plain commands read the current values onto the stack. The prefixed forms (`²`) set the system date or time to the given value. The `CLKADJ` command adds x ticks to the current system time. All three write operations change the internal clock. Confirm that you intend to override the existing setting before proceeding.
- `TICKS` counts ticks of 1/8192 second each. When using the value for timing or as a seed, remember that it is a binary integer that increases continuously as the clock runs.
- `HH.MMSS` represents hours, minutes and seconds in separate fields. The `HMS+`/`HMS-` functions carry in base 60. Ordinary decimal addition and subtraction can give incorrect results. The same format also works for angles in DMS.
- A date such as `mm.ddyyyy` represents month.dayyear, with two digits each for month and day and four for the year. Use the digit keys and `decimal` (the decimal point). Check the display or form prompts for the required date and time formats.
- Key names are case-sensitive. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error and press `on` once before a new calculation to return to the main screen.
