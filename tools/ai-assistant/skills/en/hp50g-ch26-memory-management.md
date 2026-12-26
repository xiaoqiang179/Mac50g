---
name: hp50g-ch26-memory-management
description: "Memory management, variables, directories, HOME, storage usage, cleanup, backup and restoration."
whenToUse: "When the model needs to free memory, manage directories or back up and restore variables."
---
# Managing memory

This chapter covers **memory management** on the calculator. It explains how the 2.5 MB of memory is divided, how to inspect stored objects, and how to **back up** HOME or individual objects to a memory port and **restore** them later. It also covers the SD card (port 3), the backup battery and library installation and removal. Consult it when protecting data, freeing memory, moving variables or making a backup before replacing batteries. Chapter 2 covers basic operations on variables and directories, including creation, copying and deletion. This chapter adds memory ports and the backup and restore commands.

## Memory layout

- Of the 2.5 MB total, the operating system uses 1 MB of system memory hidden from the user. The remaining 1.5 MB of user memory holds calculations and data.
- The **HOME directory and port 0 (IRAM)** share 241 KB. The more you store in HOME, the less space remains available on port 0.
- **Port 1 (ERAM)** holds up to 128 KB. Together with port 0 and HOME, it forms the **RAM** area. RAM loses its contents without power, so a CR2032 backup battery keeps it powered.
- **Port 2 (FLASH)** provides up to 1085 KB of flash ROM. It **retains data without power**, even when you remove the main batteries.
- **Port 3** is the SD card. It appears in the file manager only when a card is inserted.

## Inspecting stored objects with FILES

- Press `leftShift`+`apps` (`„¡`, FILES) to open the file manager. The screen shows the memory ports (0:IRAM, 1:ERAM, 2:FLASH) and the HOME directory tree.
- Use the arrow keys (`up`/`down`) to move through the tree. Select a directory, subdirectory or port and press the confirmation soft key (`@@OK@@`, check the displayed label) to view its contents.
- Memory ports 0/1/2 **cannot contain subdirectories**. They hold only **backup objects** or **libraries**. Store ordinary variables in HOME or its subdirectories.
- You can also reach port memory with `rightShift`+`two` (`‚á`, the LIB menu). If libraries are installed, LIB lists their names and soft keys. Press the soft key for the port you want to open.

## Backup objects

- Backup objects **reside only in port memory**. You cannot store one as a backup object in HOME, but you can copy its contents to HOME, make changes and back it up again.
- The contents of a backup object **cannot be edited in place**. Copy them to a subdirectory of HOME, edit them and back them up again.
- Each time you make a backup, the calculator computes a **CRC checksum** and stores it with the object. On restoration, it recomputes and compares the checksum. A mismatch triggers a warning that the data may be corrupt.
- One backup object can hold **a single object or an entire directory**. You **cannot** combine a selection of objects from a directory into one backup object.

## Backup and restore commands (ARCHIVE / RESTORE / STO / PURGE / RCL / EVAL)

You can type most command names with `alpha`. Enter the port and name using the `::` delimiters (`leftShift`+`decimal`, shown as `„ê`), as in `:1:HOME1`.

- **Back up the HOME directory.** Use `ARCHIVE(:1:HOME1)` in ALG or `:1:HOME1 ARCHIVE` in RPN. In RPN, press `leftShift`+`decimal` to insert `::`, fill in `1` and `HOME1` and type `ARCHIVE`. Use port 0, 1 or 2, or port 3 with an SD card.
- **Restore the HOME directory.** Use `RESTORE(:1:HOME1)` in ALG or `:1:HOME1 RESTORE` in RPN. Restoration **overwrites the current HOME** and **restarts the calculator**. History and stack contents are lost. First make sure you have backed up everything you want to keep.
- **Back up a single variable to a port.** To back up variable A as AA on port 1, use `A STO(:1:AA)` in ALG or `A :1:AA STO` in RPN. The source gives the ALG key sequence `@@@A@@@ K „ê1™~a~a` (recall A → `store` → `::` → port `1` → next field → type `aa` → evaluate).
- **Delete a port object.** Use `PURGE(:1:AA)` in ALG or `:1:AA PURGE` in RPN. You can also delete it in the file manager as you would a variable in HOME.
- **Use port data (read-only).** In ALG use `EVAL(argument, :1:AA)` or `RCL(:1:AA)`. In RPN use `argument :1:AA EVAL` or `:1:AA RCL`. The `RCL` command recalls the data to the command line. The `EVAL` command runs the backed-up program object directly.

## Libraries

- A library is a user-created **program** written in binary. Once installed in a port, it is available from any subdirectory of HOME. Two built-in libraries on port 2, numbers 226 and 227, together form the Equation Library.
- **Install a library.** Put the library variable on the stack using `leftShift`+`store` (`„©`, RCL) or the variable's soft key. Store it on port 0 or 1 with `STO(Library_variable, port_number)` in ALG or `Library_variable port_number STO` in RPN. After installation, **restart** the calculator by turning it off and back on, or press `$C` simultaneously (verify the exact combination in the menu) to attach the library to HOME.
- **Inspect libraries.** The LIB menu (`rightShift`+`two`) lists library names and the soft keys for ports 0/1/2. Each library has a three- or four-digit **number** assigned by its author. The Equation Library uses 226 and 227.
- **Remove a library.** Use `PURGE(:port:lib_number)` in ALG or `:port:lib_number PURGE` in RPN. **Warning.** Libraries 226/227 make up the Equation Library. If you will need them again, copy them to a PC with the HP 48/50 Connectivity Kit before deletion.

## SD cards (port 3)

- **Insertion and removal.** The SD slot is at the bottom of the calculator below the number keys. Insert the card **face down**. It should slide freely most of the way. Press a little more firmly at the end until it sits nearly flush with the case. For **removal**, first turn off the calculator. Gently press the exposed edge inward. The card springs out slightly so you can pull it free.
- **Formatting.** The calculator recognizes only FAT16/FAT32. Use a PC or the calculator. On the calculator, hold `on`+`D`, release D, then release `on` to enter the system menu. Press `0` to select FORMAT. When it finishes, hold `on`+`C` to exit the system menu. **Formatting erases the entire card** and requires reasonably fresh batteries. Alternatively, after inserting the card, select `FORMA` (or `!FORMA!`) in the file manager to reformat the whole card and delete all objects. Check the actual menu and soft-key labels on the screen.
- **Store, recall, evaluate and delete.** SD objects work much like objects on ports 0/1/2, but the file manager is the **only** place to browse and manage them. They do not appear in LIB. STO/RCL/PURGE support long names and DOS 8.3 names. In ALG, store with `object store :3:VR1` and recall with `RCL(:3:VR1)`. In RPN use `:3:VR1 store`/`:3:VR1 RCL`. To evaluate, insert `::`, enter `3` and the name, then use `evaluate`. Delete with `PURGE(:3:VR1)` or, in RPN, `:3:VR1 PURGE`.
- **Specify a subdirectory.** Use the `next` (`™`) key to enter a name at the root. For an object in a subdirectory, enclose the path using `…Õ`. For example, to store PROG1 in PROGS, enter `::3:“PROGS/PROG1”` (use `~…/` to type the slash). Missing directories are created automatically. The path `::3:“DIR1/DIR2/DIR3/NAME”` specifies three nested subdirectories. Check `get_capabilities().keys` for exact key names.

## Backup battery

A **CR2032** backup battery in the upper compartment on the back of the calculator powers volatile memory to preserve data while you replace the main batteries. The recommended replacement interval is **every 5 years**. The display prompts you when replacement is needed.

## Worked example (RPN) — Inspect the memory layout and check libraries with LIB

1. Press `on`. If `get_status().shutdown=true`, first press `on` to turn the calculator on, then press `on` to return to the main screen. Confirm RPN mode.
2. Use `press_keys(["leftShift","apps"])` to open the **file manager (FILES)**. Check `read_display_text()` for the HOME directory tree and the memory ports 0:IRAM, 1:ERAM and 2:FLASH.
3. Press `on` to return to the main screen, then use `press_keys(["rightShift","two"])` to open the **LIB menu**. Check `read_display_text()` for installed libraries (such as the HP49D demo or Equation Library 226/227) and the port soft keys.
4. Report the calculator's actual readings. Never substitute a mental calculation.

```text
press_keys(["on"])                        # Power on or return to the main screen
press_keys(["leftShift", "apps"])         # Open the file manager with FILES
read_display_text()                       # Check the HOME directory tree and port 0/1/2 labels
press_keys(["on"])                        # Leave the file manager and return to the main screen
press_keys(["rightShift", "two"])         # Open the LIB menu
read_display_text()                       # Check the library list and port soft keys
```

## Notes and common pitfalls

- Key names are **case-sensitive**. Use `get_capabilities().keys`. After each sequence of keystrokes, check the screen with `read_display_text()` before continuing. Report the calculator's actual readings and use `cancel` on error. Press `on` once before each new calculation to return to the main screen. If the calculator is off (`get_status().shutdown=true`), first press `on` to turn it on.
- **RESTORE overwrites HOME and restarts the calculator.** Unbacked data is permanently lost, making this the most hazardous command in this chapter. Confirm that you have backed up everything you want to keep. Before using ARCHIVE, also check available port space.
- Backup objects **cannot be edited directly** or **stored as backup objects in HOME**. The `::` delimiters (`leftShift`+`decimal`) specify a port and name. Keep this form distinct from ordinary references.
- Ports 0/1/2 **cannot** contain subdirectories. They hold only backup objects or libraries. Ordinary variables belong in HOME and its subdirectories.
- Formatting an SD card **erases the entire card**. The calculator recognizes only FAT16/FAT32. Manage SD objects **only** in the file manager. They do not appear in the LIB menu.
- The author assigns the library **number**. Use that number to delete a library by ID. Libraries 226/227 form the Equation Library. Copy them to a PC before deleting them.
- The file manager's confirmation soft key, the `FORMA` menu item and library port soft keys may have different names on different firmware versions. If unsure, check the menu before assuming a fixed shortcut.
