// Report the HP 50g ROM 2.15 BUSCC handlers used by the SD-card interface.
//@category Mac50g

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;

public class HP50gSDSelectorReport extends GhidraScript {
    private static final long BUSCC_TABLE = 0x00041440L;
    private static final int[] SELECTORS = {
        0x57, 0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66
    };

    private DecompInterface decompiler;

    @Override
    public void run() throws Exception {
        decompiler = new DecompInterface();
        decompiler.toggleCCode(true);
        decompiler.toggleSyntaxTree(true);
        decompiler.setSimplificationStyle("decompile");
        if (!decompiler.openProgram(currentProgram)) {
            printerr("Cannot open the decompiler: " + decompiler.getLastMessage());
            return;
        }

        try {
            println("HP 50g ROM 2.15 BUSCC SD selector dispatch table");
            println(String.format("table = 0x%08x", BUSCC_TABLE));

            for (int selector : SELECTORS) {
                Address slot = toAddr(BUSCC_TABLE + selector * 4L);
                long handlerValue =
                    Integer.toUnsignedLong(currentProgram.getMemory().getInt(slot));
                Address handler = toAddr(handlerValue);
                Function function =
                    currentProgram.getFunctionManager().getFunctionAt(handler);
                if (function == null) {
                    disassemble(handler);
                    function = createFunction(handler, null);
                }

                println(String.format(
                    "\nselector 0x%02x -> slot %s -> handler %s",
                    selector,
                    slot,
                    handler
                ));
                if (function == null) {
                    printerr("Cannot create the handler function at " + handler);
                    continue;
                }

                DecompileResults results =
                    decompiler.decompileFunction(function, 60, monitor);
                if (results.decompileCompleted() &&
                    results.getDecompiledFunction() != null) {
                    println(results.getDecompiledFunction().getC());
                } else {
                    printerr(String.format(
                        "Decompilation of selector 0x%02x failed: %s",
                        selector,
                        results.getErrorMessage()
                    ));
                }
            }
        } finally {
            decompiler.dispose();
        }
    }
}
